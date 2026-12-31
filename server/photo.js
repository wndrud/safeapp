import { randomUUID } from 'node:crypto';
import { rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import exifr from 'exifr';
import heicConvert from 'heic-convert';
import sharp from 'sharp';
import { readPhotoMeta } from '../public/js/photo-meta.js';
import { UserError } from './errors.js';

const HEIC_BRANDS = ['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1'];
const SHARP = { limitInputPixels: 220_000_000, failOn: 'error' };

// 확장자나 브라우저가 보낸 형식은 믿지 않고 파일 내용으로 판별한다
export function sniffType(buf) {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  if (buf.toString('latin1', 4, 8) === 'ftyp' && HEIC_BRANDS.includes(buf.toString('latin1', 8, 12))) return 'heic';
  return null;
}

const broken = () => new UserError(400, '사진 파일을 읽을 수 없습니다. 다른 사진을 선택해 주세요.');

async function decode(buf) {
  const type = sniffType(buf);
  if (!type) throw new UserError(415, 'JPG, PNG, WEBP, HEIC 형식의 사진만 첨부할 수 있습니다.');
  if (type !== 'heic') return { type, view: buf };
  try {
    return { type, view: Buffer.from(await heicConvert({ buffer: buf, format: 'JPEG', quality: 0.9 })) };
  } catch {
    throw broken();
  }
}

async function resize(buf, options) {
  try {
    return await sharp(buf, SHARP).rotate().resize(options).jpeg({ quality: 80 }).toBuffer();
  } catch {
    throw broken();
  }
}

// HEIC를 표시하지 못하는 브라우저를 위한 미리보기 (저장하지 않음)
export async function previewPhoto(buf) {
  const { view } = await decode(buf);
  return resize(view, { width: 1200, withoutEnlargement: true });
}

export async function storePhoto(dataDir, buf) {
  const { type, view } = await decode(buf);
  const thumb = await resize(view, { width: 320, height: 320, fit: 'cover' });
  const meta = await readPhotoMeta(exifr, new Uint8Array(buf));

  const id = randomUUID();
  const imagePath = `uploads/${id}.${type}`;
  const viewPath = type === 'heic' ? `uploads/${id}.view.jpg` : imagePath;
  const thumbPath = `uploads/${id}.thumb.jpg`;
  const paths = { imagePath, viewPath, thumbPath };
  try {
    await writeFile(path.join(dataDir, imagePath), buf);
    if (viewPath !== imagePath) await writeFile(path.join(dataDir, viewPath), view);
    await writeFile(path.join(dataDir, thumbPath), thumb);
  } catch (err) {
    await removePhoto(dataDir, Object.values(paths));
    throw err;
  }
  return { ...paths, meta };
}

// 여러 장을 차례로 저장한다. 한 장이라도 실패하면 앞서 저장한 사진도 지운다.
export async function storePhotos(dataDir, buffers) {
  const photos = [];
  for (const [i, buf] of buffers.entries()) {
    try {
      photos.push(await storePhoto(dataDir, buf));
    } catch (err) {
      await removePhotos(dataDir, photos);
      if (err instanceof UserError && buffers.length > 1) throw new UserError(err.status, `${i + 1}번째 사진: ${err.message}`);
      throw err;
    }
  }
  return photos;
}

export const removePhotos = (dataDir, photos) => removePhoto(dataDir, photos.flatMap((p) => [p.imagePath, p.viewPath, p.thumbPath]));

export async function removePhoto(dataDir, paths) {
  await Promise.all(paths.map((p) => rm(path.join(dataDir, p), { force: true })));
}
