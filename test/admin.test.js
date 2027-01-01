import assert from 'node:assert/strict';
import test from 'node:test';
import ExcelJS from 'exceljs';
import { insertReport } from '../server/reports.js';
import { ADMIN, login, photo, SEOUL, startServer, submit } from './helpers.js';

const seed = (db, at, fields = {}, meta = {}) => insertReport(db, {
  submissionKey: `seed-${Math.random().toString(36).slice(2).padEnd(12, '0')}`,
  accidentType: '시설물 파손', description: '설명', ...fields,
}, [{
  imagePath: 'uploads/x.jpg', viewPath: 'uploads/x.jpg', thumbPath: 'uploads/x.thumb.jpg',
  meta: { takenDate: null, takenTime: null, latitude: null, longitude: null, ...meta },
}], null, new Date(at));

function saveAction(admin, id, content, files = [], keep = '') {
  const body = new FormData();
  body.append('content', content);
  body.append('keep', keep);
  for (const file of files) body.append('photo', new Blob([file]), 'after.jpg');
  return admin.get(`/api/admin/reports/${id}/action`, { method: 'PUT', body });
}

test('조치 내용과 사진을 남겨야 처리 완료가 되고, 고치거나 지울 수 있다', async (t) => {
  const { base, uploads } = await startServer(t);
  await submit(base, await photo());
  const admin = await login(base);
  const { id } = (await admin.json('/api/admin/reports')).items[0];
  const url = `/api/admin/reports/${id}`;
  const patch = (status) => admin.get(url, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) });
  assert.equal((await patch('처리 완료')).status, 400);
  assert.equal((await saveAction(admin, id, '  ')).status, 400);
  assert.equal((await saveAction(admin, id, '가'.repeat(501))).status, 400);
  assert.equal((await saveAction(admin, 'none', '내용', [await photo()])).status, 404);
  assert.equal((await fetch(`${base}${url}/action`, { method: 'PUT' })).status, 401);
  assert.equal((await admin.json(url)).action, null);
  assert.equal(uploads().length, 2);

  const files = [await photo(), await photo({ format: 'png' })];
  const saved = await (await saveAction(admin, id, '난간을 새로 설치', files)).json();
  assert.deepEqual([saved.status, saved.action.content, saved.action.by, saved.action.photos.length], ['처리 완료', '난간을 새로 설치', 'tester', 2]);
  const [first, second] = saved.action.photos;
  assert.deepEqual(Buffer.from(await (await admin.get(`${url}/action-photos/${second}/original`)).arrayBuffer()), files[1]);
  assert.equal((await fetch(`${base}${url}/action-photos/${first}/view`)).status, 401);
  for (const bad of [`${first}/constructor`, '999/view']) assert.equal((await admin.get(`${url}/action-photos/${bad}`)).status, 404);
  assert.equal((await admin.json(`/api/admin/reports?${new URLSearchParams({ q: '새로 설치' })}`)).total, 1);

  // 사진 한 장을 빼고 글을 고쳐도 처음 처리한 일시는 그대로다
  const edited = await (await saveAction(admin, id, '난간 교체', [], String(second))).json();
  assert.deepEqual(edited.action.photos, [second]);
  assert.equal(edited.action.time, saved.action.time);
  assert.equal(uploads().length, 4);
  assert.equal((await saveAction(admin, id, '너무 많음', Array(5).fill(files[0]), String(second))).status, 400);
  assert.equal((await saveAction(admin, id, '잘못된 사진', [Buffer.from('사진이 아닌 파일입니다')], String(second))).status, 415);
  assert.equal((await admin.json(url)).action.content, '난간 교체');
  assert.equal(uploads().length, 4);

  // 상태를 되돌려도 조치 내용은 남고, 신고를 지우면 조치 사진도 지운다
  assert.equal((await (await patch('확인 중')).json()).action.content, '난간 교체');
  assert.equal((await patch('처리 완료')).status, 200);
  await admin.get(url, { method: 'DELETE' });
  assert.equal(uploads().length, 0);
});

test('로그인하지 않으면 관리자 기능을 모두 막는다', async (t) => {
  const { base, db } = await startServer(t);
  await submit(base, await photo());
  const { id } = db.prepare('SELECT id FROM reports').get();
  const paths = ['/stats', '/reports', `/reports/${id}`, `/reports/${id}/photo/view`, `/reports/${id}/photo/thumb`, '/export.xlsx'];
  for (const p of paths) assert.equal((await fetch(`${base}/api/admin${p}`)).status, 401, p);
  assert.equal((await fetch(`${base}/api/admin/reports/${id}`, { method: 'DELETE' })).status, 401);
  assert.equal((await fetch(`${base}/api/admin/reports/${id}`, { method: 'PATCH' })).status, 401);
  assert.equal((await fetch(`${base}/api/admin/reports`, { headers: { cookie: 'sid=forged' } })).status, 401);
  const page = await fetch(`${base}/admin`, { redirect: 'manual' });
  assert.equal(page.headers.get('location'), '/admin/login');
});

test('로그인, 세션, 로그아웃', async (t) => {
  const { base, db } = await startServer(t);
  assert.equal((await login(base, { ...ADMIN, password: 'wrong' })).res.status, 401);
  assert.equal((await login(base, { username: 'nobody', password: 'wrong' })).res.status, 401);
  const admin = await login(base);
  assert.equal(admin.res.status, 200);
  assert.match(admin.setCookie, /HttpOnly/);
  assert.match(admin.setCookie, /SameSite=Strict/);
  assert.ok(!db.prepare('SELECT password_hash AS h FROM admins').get().h.includes(ADMIN.password));
  assert.equal((await admin.get('/admin')).status, 200);
  assert.equal((await admin.get('/api/admin/reports')).status, 200);
  await admin.get('/api/admin/logout', { method: 'POST' });
  assert.equal((await admin.get('/api/admin/reports')).status, 401);

  const expired = await login(base);
  db.prepare('UPDATE sessions SET expires_at = ?').run('2020-01-01T00:00:00.000Z');
  assert.equal((await expired.get('/api/admin/reports')).status, 401);
});

test('로그인 연속 실패를 제한한다', async (t) => {
  const { base } = await startServer(t, { limits: { login: 2 } });
  const bad = { ...ADMIN, password: 'wrong' };
  const statuses = [];
  for (let i = 0; i < 3; i += 1) statuses.push((await login(base, bad)).res.status);
  assert.deepEqual(statuses, [401, 401, 429]);
});

test('통계와 조회 조건은 한국 시간으로 계산한다', async (t) => {
  const { base, db } = await startServer(t);
  seed(db, '2026-05-01T14:59:59Z'); //               5/1 23:59 KST
  seed(db, '2026-05-01T15:00:00Z'); //               5/2 00:00 KST
  seed(db, '2026-05-02T00:30:00Z', { accidentType: '화재 및 폭발 위험', description: '100% 과열' }); // 5/2 09:30 KST
  seed(db, '2026-05-03T00:10:00Z'); //               5/3 09:10 KST
  const { json, get } = await login(base);

  const all = await json('/api/admin/stats');
  assert.equal(all.total, 4);
  assert.deepEqual(all.days, [{ key: '2026-05-01', count: 1 }, { key: '2026-05-02', count: 2 }, { key: '2026-05-03', count: 1 }]);
  assert.deepEqual(all.hours.filter((h) => h.count), [{ key: 0, count: 1 }, { key: 9, count: 2 }, { key: 23, count: 1 }]);
  assert.equal(all.types.length, 8);

  const total = async (q) => (await json(`/api/admin/reports?${new URLSearchParams(q)}`)).total;
  assert.equal(await total({ from: '2026-05-02', to: '2026-05-02' }), 2);
  assert.equal(await total({ hour: '9' }), 2);
  assert.equal(await total({ type: '화재 및 폭발 위험' }), 1);
  assert.equal(await total({ status: '처리 완료' }), 0);
  assert.equal(await total({ q: '100%' }), 1);
  assert.equal(await total({ q: '%' }), 1); // 와일드카드가 아닌 글자로 검색
  assert.equal(await total({ q: 'SR-20260502' }), 2);

  const filtered = await json(`/api/admin/stats?${new URLSearchParams({ type: '화재 및 폭발 위험' })}`);
  assert.equal(filtered.total, 1);
  assert.equal(filtered.types.reduce((n, x) => n + x.count, 0), 4);

  const { items } = await json('/api/admin/reports');
  assert.equal(items[0].receivedDate, '2026-05-03');
  for (const q of ['from=2026-02-30', 'from=2026-05-03&to=2026-05-01', 'hour=24', 'type=x', 'status=x']) {
    assert.equal((await get(`/api/admin/reports?${q}`)).status, 400, q);
  }
});

test('사진 여러 장을 순서대로 보여주고 신고를 지우면 모두 지운다', async (t) => {
  const { base, db, uploads } = await startServer(t);
  const files = await Promise.all(['jpeg', 'png', 'webp'].map((format) => photo({ format })));
  await submit(base, files);
  await submit(base, files[0]);
  const { json, get } = await login(base);
  const { items } = await json('/api/admin/reports');
  assert.deepEqual(items.map((r) => r.photoCount), [1, 3]);
  const url = `/api/admin/reports/${items[1].id}`;
  assert.equal((await json(url)).photoCount, 3);
  for (const [i, file] of files.entries()) {
    assert.deepEqual(Buffer.from(await (await get(`${url}/photo/original/${i}`)).arrayBuffer()), file);
    assert.equal((await get(`${url}/photo/thumb/${i}`)).status, 200);
  }
  for (const bad of ['view/3', 'view/-1', 'view/length', 'constructor/0']) assert.equal((await get(`${url}/photo/${bad}`)).status, 404, bad);
  assert.equal((await fetch(`${base}${url}/photo/view/1`)).status, 401);

  assert.equal((await get(url, { method: 'DELETE' })).status, 200);
  assert.equal(uploads().length, 2); // 다른 신고의 사진은 남는다
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM report_photos').get().n, 0);
});

test('상태 변경, 사진 조회, 삭제', async (t) => {
  const { base, uploads } = await startServer(t);
  const file = await photo({ date: '2025:03:04 09:08:07' });
  const first = await submit(base, file);
  const { json, get } = await login(base);
  const { id } = (await json('/api/admin/reports')).items[0];
  const patch = (status) => get(`/api/admin/reports/${id}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }),
  });
  assert.equal((await patch('확인 중')).status, 200);
  assert.equal((await json(`/api/admin/reports/${id}`)).status, '확인 중');
  assert.equal((await patch('이상한 값')).status, 400);

  const original = await get(`/api/admin/reports/${id}/photo/original`);
  assert.deepEqual(Buffer.from(await original.arrayBuffer()), file);
  assert.equal((await get(`/api/admin/reports/${id}/photo/thumb`)).headers.get('content-type'), 'image/jpeg');
  assert.equal((await get(`/api/admin/reports/${id}/photo/constructor`)).status, 404);

  assert.equal((await get(`/api/admin/reports/${id}`, { method: 'DELETE' })).status, 200);
  assert.equal((await get(`/api/admin/reports/${id}`)).status, 404);
  assert.equal(uploads().length, 0);
  assert.notEqual((await submit(base, file)).body.receiptNo, first.body.receiptNo); // 번호 재사용 금지
});

test('엑셀 파일의 항목, 한글, 날짜 형식, 필터', async (t) => {
  const { base, db } = await startServer(t);
  await submit(base, await photo({ date: '2025:03:04 09:08:07', gps: SEOUL }), { description: '=1+1 한글 설명\n둘째 줄' });
  seed(db, '2026-05-01T15:00:00Z', { accidentType: '화재 및 폭발 위험' });
  const admin = await login(base);
  const { get } = admin;
  const done = (await admin.json('/api/admin/reports')).items.find((r) => r.takenDate);
  await saveAction(admin, done.id, '=2+2 난간을\n새로 설치', [await photo()]);

  const res = await get('/api/admin/export.xlsx');
  assert.equal(res.headers.get('x-report-count'), '2');
  assert.match(decodeURIComponent(res.headers.get('content-disposition')), /안전신문고_신고내역_\d{8}_\d{4}\.xlsx/);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await res.arrayBuffer());
  const sheet = book.worksheets[0];
  assert.deepEqual(sheet.getRow(1).values.slice(1), ['신고 접수 번호', '사고 유형', '신고 내용', '사진 촬영 날짜', '사진 촬영 시간',
    '사고 발생 위치', 'GPS 위도', 'GPS 경도', '신고 접수 날짜', '신고 접수 시간', '처리 상태', '조치 내용', '조치 날짜', '조치 시간', '처리한 관리자', '조치 후 사진 수']);
  assert.equal(sheet.autoFilter, 'A1:P3');
  assert.equal(sheet.views[0].ySplit, 1);

  const row = sheet.getRow(2);
  assert.equal(row.getCell(3).value, '=1+1 한글 설명\n둘째 줄'); // 수식이 아닌 글자로 저장
  assert.equal(row.getCell(4).value.toISOString(), '2025-03-04T00:00:00.000Z');
  assert.equal(row.getCell(4).numFmt, 'yyyy-mm-dd');
  assert.equal(row.getCell(5).numFmt, 'hh:mm:ss');
  assert.equal(row.getCell(5).value.toISOString().slice(11, 19), '09:08:07');
  assert.ok(row.getCell(7).value > 37);
  assert.deepEqual([11, 12, 15, 16].map((c) => row.getCell(c).value), ['처리 완료', '=2+2 난간을\n새로 설치', 'tester', 1]);
  assert.equal(row.getCell(13).numFmt, 'yyyy-mm-dd');
  assert.ok(row.getCell(13).value instanceof Date);
  const empty = sheet.getRow(3);
  assert.deepEqual([12, 13, 14, 15, 16].map((c) => empty.getCell(c).value), ['정보 없음', '정보 없음', '정보 없음', '정보 없음', 0]);
  for (const c of [4, 5, 6, 7, 8]) assert.equal(empty.getCell(c).value, '정보 없음');
  assert.equal(empty.getCell(9).value.toISOString().slice(0, 10), '2026-05-02');

  const fire = await get(`/api/admin/export.xlsx?${new URLSearchParams({ type: '화재 및 폭발 위험' })}`);
  assert.equal(fire.headers.get('x-report-count'), '1');
  assert.equal((await get(`/api/admin/export.xlsx?${new URLSearchParams({ status: '반려' })}`)).status, 404);
});
