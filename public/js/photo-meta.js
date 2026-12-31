// 사진 메타데이터(EXIF) 해석. 서버와 브라우저가 같은 코드를 사용한다.
// 정보가 없거나 잘못된 값이면 null을 돌려주며, 현재 시각·위치로 대신 채우지 않는다.

const PICK = [
  'DateTimeOriginal', 'CreateDate',
  'GPSLatitude', 'GPSLatitudeRef', 'GPSLongitude', 'GPSLongitudeRef',
];

export async function readPhotoMeta(exifr, bytes) {
  let tags = null;
  try {
    tags = await exifr.parse(webpExif(bytes) ?? heicExif(bytes) ?? bytes, {
      pick: PICK, reviveValues: false, translateValues: false,
    });
  } catch {
    // EXIF가 없거나 손상된 사진
  }
  const taken = parseExifDate(tags?.DateTimeOriginal) ?? parseExifDate(tags?.CreateDate);
  const gps = parseGps(tags);
  return {
    takenDate: taken?.date ?? null,
    takenTime: taken?.time ?? null,
    latitude: gps?.latitude ?? null,
    longitude: gps?.longitude ?? null,
  };
}

// 사진이 여러 장이면 촬영 일시와 위치가 모두 있는 첫 사진을 쓴다. 그런 사진이 없으면 각각 먼저 나오는 값을 쓴다.
export function combineMeta(metas) {
  const both = metas.find((m) => m.takenDate && m.latitude !== null);
  const taken = both ?? metas.find((m) => m.takenDate);
  const gps = both ?? metas.find((m) => m.latitude !== null);
  return {
    takenDate: taken?.takenDate ?? null,
    takenTime: taken?.takenTime ?? null,
    latitude: gps?.latitude ?? null,
    longitude: gps?.longitude ?? null,
  };
}

export function parseExifDate(value, now = Date.now()) {
  const m = /^(\d{4})[:\-/](\d{2})[:\-/](\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(String(value ?? ''));
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number);
  const utc = new Date(Date.UTC(y, mo - 1, d, h, mi, s));
  const real = utc.getUTCFullYear() === y && utc.getUTCMonth() === mo - 1 && utc.getUTCDate() === d
    && utc.getUTCHours() === h && utc.getUTCMinutes() === mi && utc.getUTCSeconds() === s;
  // 시간대 차이를 감안해 하루까지는 허용하고, 그보다 미래인 날짜는 잘못된 값으로 본다
  if (!real || y < 1990 || utc.getTime() > now + 86_400_000) return null;
  return { date: `${m[1]}-${m[2]}-${m[3]}`, time: `${m[4]}:${m[5]}:${m[6]}` };
}

export function parseGps(tags) {
  const latitude = toDecimal(tags?.GPSLatitude, tags?.GPSLatitudeRef, 'N', 'S', 90);
  const longitude = toDecimal(tags?.GPSLongitude, tags?.GPSLongitudeRef, 'E', 'W', 180);
  if (latitude === null || longitude === null) return null;
  if (latitude === 0 && longitude === 0) return null; // 위치가 지워진 사진에 남는 값
  return { latitude, longitude };
}

function toDecimal(dms, ref, positive, negative, limit) {
  if (!dms || dms.length !== 3) return null;
  const [d, m, s] = Array.from(dms, Number);
  const sign = { [positive]: 1, [negative]: -1 }[String(ref ?? '').charAt(0).toUpperCase()];
  const value = d + m / 60 + s / 3600;
  if (!sign || !Number.isFinite(value) || value < 0 || value > limit) return null;
  return Math.round(sign * value * 1e6) / 1e6 || 0;
}

// exifr는 WebP를 지원하지 않으므로 EXIF 청크(TIFF)만 꺼내서 넘긴다
function webpExif(bytes) {
  const ascii = (at, n) => String.fromCharCode(...bytes.subarray(at, at + n));
  if (bytes.length < 12 || ascii(0, 4) !== 'RIFF' || ascii(8, 4) !== 'WEBP') return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let at = 12; at + 8 <= bytes.length;) {
    const size = view.getUint32(at + 4, true);
    if (ascii(at, 4) === 'EXIF') {
      const start = at + 8 + (ascii(at + 8, 4) === 'Exif' ? 6 : 0);
      return bytes.slice(start, at + 8 + size);
    }
    at += 8 + size + (size % 2);
  }
  return null;
}

// exifr는 HEIC의 base_offset을 무시해서 일부 파일의 EXIF를 놓친다. "Exif" 표식 뒤의 TIFF를 직접 찾는다.
function heicExif(bytes) {
  const at = (i, ...values) => values.every((v, n) => bytes[i + n] === v);
  if (!at(4, 0x66, 0x74, 0x79, 0x70)) return null; // ftyp
  for (let i = bytes.indexOf(0x45); i !== -1; i = bytes.indexOf(0x45, i + 1)) {
    if (at(i, 0x45, 0x78, 0x69, 0x66, 0, 0) && (at(i + 6, 0x49, 0x49, 0x2a, 0) || at(i + 6, 0x4d, 0x4d, 0, 0x2a))) {
      return bytes.slice(i + 6, i + 6 + 1_000_000);
    }
  }
  return null;
}
