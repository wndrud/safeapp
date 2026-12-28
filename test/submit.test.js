import assert from 'node:assert/strict';
import test from 'node:test';
import { photo, SEOUL, startServer, submission, submit } from './helpers.js';

const only = (db) => db.prepare('SELECT * FROM reports').get();

test('사진의 EXIF 촬영 일시와 GPS를 서버가 읽어 저장한다', async (t) => {
  const { base, db, uploads } = await startServer(t);
  const { status, body } = await submit(base, await photo({ date: '2025:03:04 09:08:07', gps: SEOUL }));
  assert.equal(status, 201);
  assert.match(body.receiptNo, /^SR-\d{8}-0001$/);
  const row = only(db);
  assert.equal(row.taken_date, '2025-03-04');
  assert.equal(row.taken_time, '09:08:07');
  assert.ok(Math.abs(row.latitude - 37.5663) < 1e-4);
  assert.ok(Math.abs(row.longitude - 126.977967) < 1e-4);
  assert.equal(row.address, '서울특별시 중구 세종대로 110');
  assert.equal(row.status, '접수 대기');
  assert.ok(Math.abs(Date.parse(row.received_at) - Date.now()) < 10_000);
  assert.equal(uploads().length, 2);
});

test('EXIF가 없는 사진도 접수되고 촬영 정보는 비워 둔다', async (t) => {
  const { base, db, geocodeCalls } = await startServer(t);
  const { status } = await submit(base, await photo({ format: 'png' }), { address: '임의로 보낸 주소' });
  assert.equal(status, 201);
  const row = only(db);
  assert.deepEqual([row.taken_date, row.taken_time, row.latitude, row.longitude], [null, null, null, null]);
  assert.equal(row.address, null);
  assert.equal(geocodeCalls.length, 0);
});

test('WebP 사진의 EXIF도 읽는다', async (t) => {
  const { base, db } = await startServer(t);
  await submit(base, await photo({ date: '2025:03:04 09:08:07', gps: SEOUL, format: 'webp' }));
  assert.equal(only(db).taken_date, '2025-03-04');
  assert.ok(only(db).latitude > 37);
});

test('같은 접수 키는 동시에 여러 번 보내도 한 건만 저장된다', async (t) => {
  const { base, db, uploads } = await startServer(t);
  const file = await photo();
  const results = await Promise.all(Array.from({ length: 5 }, () => submit(base, file, { submissionKey: 'same-key-0000000001' })));
  assert.equal(new Set(results.map((r) => r.body.receiptNo)).size, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM reports').get().n, 1);
  assert.equal(uploads().length, 2);
});

test('잘못된 업로드와 입력을 거부하고 파일을 남기지 않는다', async (t) => {
  const { base, db, uploads } = await startServer(t);
  const good = await photo();
  assert.equal((await submit(base, Buffer.from('<script>alert(1)</script>'))).status, 415);
  assert.equal((await submit(base, good.subarray(0, 300))).status, 400);
  assert.equal((await submit(base, Buffer.alloc(26 * 1024 * 1024))).status, 413);
  assert.equal((await submit(base, null)).status, 400);
  assert.equal((await submit(base, good, { accidentType: '없는 유형' })).status, 400);
  assert.equal((await submit(base, good, { description: ' ' })).status, 400);
  assert.equal((await submit(base, good, { description: '가'.repeat(501) })).status, 400);
  assert.equal((await submit(base, good, { description: '가'.repeat(500) })).status, 201);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM reports').get().n, 1);
  assert.equal(uploads().length, 2);
});

test('주소 변환이 실패해도 접수된다', async (t) => {
  const { base, db } = await startServer(t, { geocode: async () => null });
  assert.equal((await submit(base, await photo({ gps: SEOUL }))).status, 201);
  assert.equal(only(db).address, null);
  assert.ok(only(db).latitude);
});

test('짧은 시간에 너무 많이 접수하면 제한한다', async (t) => {
  const { base } = await startServer(t, { limits: { submit: 2 } });
  const statuses = [];
  for (let i = 0; i < 3; i += 1) {
    statuses.push((await fetch(`${base}/api/reports`, { method: 'POST', body: submission(null) })).status);
  }
  assert.deepEqual(statuses, [400, 400, 429]);
});
