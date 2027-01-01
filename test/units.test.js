import assert from 'node:assert/strict';
import test from 'node:test';
import exifr from 'exifr';
import sharp from 'sharp';
import { createGeocoder, formatNominatim } from '../server/geocode.js';
import { sniffType } from '../server/photo.js';
import { buildTrend, PERIODS, today } from '../public/js/period.js';
import { parseExifDate, parseGps, readPhotoMeta } from '../public/js/photo-meta.js';
import { photo, SEOUL } from './helpers.js';

test('잘못된 촬영 날짜는 정보 없음으로 처리한다', () => {
  assert.deepEqual(parseExifDate('2025:03:04 09:08:07'), { date: '2025-03-04', time: '09:08:07' });
  for (const bad of ['0000:00:00 00:00:00', '2025:02:30 10:00:00', '2025:03:04 25:00:00', '2999:01:01 00:00:00', '1970:01:01 00:00:00', '', null, '    :  :     :  :  ']) {
    assert.equal(parseExifDate(bad), null, String(bad));
  }
});

test('잘못된 좌표는 정보 없음으로 처리한다', () => {
  const tags = (lat, latRef, lng, lngRef) => ({ GPSLatitude: lat, GPSLatitudeRef: latRef, GPSLongitude: lng, GPSLongitudeRef: lngRef });
  assert.deepEqual(parseGps(tags([33, 30, 0], 'S', [70, 30, 0], 'W')), { latitude: -33.5, longitude: -70.5 });
  assert.equal(parseGps(tags([0, 0, 0], 'N', [0, 0, 0], 'E')), null);
  assert.equal(parseGps(tags([NaN, NaN, NaN], 'N', [127, 0, 0], 'E')), null);
  assert.equal(parseGps(tags([91, 0, 0], 'N', [127, 0, 0], 'E')), null);
  assert.equal(parseGps(tags([37, 0, 0], undefined, [127, 0, 0], 'E')), null);
  assert.equal(parseGps(null), null);
});

test('파일 형식은 내용으로 판별한다', () => {
  assert.equal(sniffType(Buffer.from('\0\0\0\x18ftypheic\0\0\0\0', 'latin1')), 'heic');
  assert.equal(sniffType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg">')), null);
  assert.equal(sniffType(Buffer.from('GIF89a..........')), null);
});

test('조회 기간은 한국 날짜 기준이다', () => {
  const t = today(Date.parse('2026-03-01T15:30:00Z'));
  assert.equal(t, '2026-03-02');
  assert.deepEqual(PERIODS.week.range(t), ['2026-02-24', '2026-03-02']);
  assert.deepEqual(PERIODS.month.range(t), ['2026-02-01', '2026-03-02']);
  assert.deepEqual(PERIODS.thisMonth.range(t), ['2026-03-01', '2026-03-02']);
});

test('추이는 빈 날짜를 채우고 긴 기간은 월별로 묶는다', () => {
  const days = [{ key: '2025-12-30', count: 1 }, { key: '2026-01-02', count: 2 }];
  assert.deepEqual(buildTrend(days, null, null).items.map((i) => i.count), [1, 0, 0, 2]);
  const long = buildTrend(days, '2025-11-01', '2026-02-01');
  assert.equal(long.unit, 'month');
  assert.deepEqual(long.items, [{ key: '2025-11', count: 0 }, { key: '2025-12', count: 1 }, { key: '2026-01', count: 2 }, { key: '2026-02', count: 0 }]);
  assert.deepEqual(buildTrend([], null, null).items, []);
});

test('OpenStreetMap 주소를 한국식 순서로 바꾼다', () => {
  assert.equal(formatNominatim({
    display_name: '110, 세종대로, 태평로1가, 중구, 서울특별시, 04524, 대한민국', address: { country: '대한민국', postcode: '04524' },
  }), '서울특별시 중구 태평로1가 세종대로 110');
  assert.equal(formatNominatim({ error: 'Unable to geocode' }), null);
});

test('HEIC 안의 EXIF를 읽는다', async () => {
  const { exif } = await sharp(await photo({ date: '2025:03:04 09:08:07', gps: SEOUL })).metadata();
  const heic = Buffer.concat([Buffer.from('\0\0\0\x18ftypheic\0\0\0\0mif1heic', 'latin1'), Buffer.from('E..Exif..E'), exif, Buffer.alloc(500, 0x45)]);
  const meta = await readPhotoMeta(exifr, new Uint8Array(heic));
  assert.equal(meta.takenDate, '2025-03-04');
  assert.ok(Math.abs(meta.latitude - 37.5663) < 1e-4);
});

test('주소 요청이 밀리면 오래 기다리지 않고 주소 없이 진행한다', async (t) => {
  t.mock.method(console, 'warn', () => {});
  t.mock.method(globalThis, 'fetch', async () => Response.json({ display_name: '중구, 서울특별시', address: {} }));
  const geocode = createGeocoder({});
  const started = Date.now();
  const all = Array.from({ length: 30 }, (_, i) => geocode(37 + i / 100, 127));
  assert.equal(await all[0], '서울특별시 중구');
  assert.equal(await all[29], null);
  assert.ok(Date.now() - started < 1000);
  await Promise.all(all);
});
