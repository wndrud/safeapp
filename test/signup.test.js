import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { changeSignupCode, getSignupCode } from '../server/auth.js';
import { openDb } from '../server/db.js';
import { ADMIN, login, startServer } from './helpers.js';

const signup = (base, body) => fetch(`${base}/api/admin/signup`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
const profile = {
  division: '대구본부', office: '전력관리처', department: '변전운영부', rank: '3직급 (차장급)', employeeNo: '12345678', name: '홍길동',
};
const first = { ...profile, username: 'first', password: 'first-password' };
const second = { ...profile, employeeNo: '87654321', username: 'second', password: 'second-password' };

test('첫 관리자는 바로 가입되고 로그인된다', async (t) => {
  const { base } = await startServer(t, { withAdmin: false });
  assert.deepEqual(await (await fetch(`${base}/api/admin/signup`)).json(), { needsCode: false });
  const res = await signup(base, first);
  assert.equal(res.status, 201);
  const cookie = res.headers.get('set-cookie').split(';')[0];
  assert.equal((await fetch(`${base}/api/admin/reports`, { headers: { cookie } })).status, 200);
  assert.equal((await login(base, first)).res.status, 200);
  assert.deepEqual(await (await fetch(`${base}/api/admin/signup`)).json(), { needsCode: true });
});

test('첫 화면용 로그인 상태는 이름만 알려주고, 로그아웃하면 사라진다', async (t) => {
  const { base } = await startServer(t);
  const guest = await fetch(`${base}/api/session`);
  assert.match(guest.headers.get('cache-control'), /no-store/);
  assert.deepEqual(await guest.json(), { name: null });

  const unnamed = await login(base); // 터미널에서 만든 계정은 이름이 없어 아이디를 보여준다
  assert.deepEqual(await unnamed.json('/api/session'), { name: ADMIN.username });
  const { code } = await unnamed.json('/api/admin/signup-code');
  await signup(base, { ...first, code });
  const named = await login(base, first);
  assert.deepEqual(await named.json('/api/session'), { name: '홍길동' });
  await named.get('/api/admin/logout', { method: 'POST' });
  assert.deepEqual(await named.json('/api/session'), { name: null });
});

test('두 번째부터는 가입 코드가 필요하고, 코드는 관리자만 볼 수 있다', async (t) => {
  const { base, db } = await startServer(t);
  assert.equal((await signup(base, second)).status, 403);
  assert.equal((await signup(base, { ...second, code: 'WRONG234' })).status, 403);
  assert.equal((await fetch(`${base}/api/admin/signup-code`)).status, 401);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM admins').get().n, 1);

  const { code } = await (await login(base)).json('/api/admin/signup-code');
  assert.match(code, /^[A-Z2-9]{8}$/);
  assert.equal((await signup(base, { ...second, code: ` ${code.toLowerCase()} ` })).status, 201);
  assert.equal((await login(base, second)).res.status, 200);
});

test('이미 있는 아이디로 가입해도 기존 비밀번호가 바뀌지 않는다', async (t) => {
  const { base } = await startServer(t);
  const { code } = await (await login(base)).json('/api/admin/signup-code');
  assert.equal((await signup(base, { ...profile, username: 'tester', password: 'hijack-password', code })).status, 409);
  assert.equal((await login(base)).res.status, 200);
  assert.equal((await signup(base, { ...profile, username: 'x', password: 'long-enough', code })).status, 400);
  assert.equal((await signup(base, { ...profile, username: 'short', password: '1234567', code })).status, 400);
});

test('동시에 첫 가입을 시도하면 한 명만 코드 없이 가입된다', async (t) => {
  const { base } = await startServer(t, { withAdmin: false });
  const statuses = (await Promise.all([signup(base, first), signup(base, second)])).map((r) => r.status).sort();
  assert.deepEqual(statuses, [201, 403]);
});

test('같은 주소에서 많이 가입해도 막히지 않는다', async (t) => {
  const { base, db } = await startServer(t);
  const code = getSignupCode(db);
  const statuses = await Promise.all(Array.from({ length: 40 }, (_, i) => signup(base, {
    ...second, username: `user-${i}`, employeeNo: String(30000000 + i), code,
  }).then((r) => r.status)));
  assert.deepEqual([...new Set(statuses)], [201]);
});

test('소속, 직급, 사번, 이름을 저장하고 잘못된 값은 거부한다', async (t) => {
  const { base, db } = await startServer(t, { withAdmin: false });
  const wrong = [{ division: '' }, { office: '가'.repeat(41) }, { department: '' }, { rank: '' },
    { employeeNo: '12a4' }, { employeeNo: '' }, { name: ' ' }];
  for (const change of wrong) assert.equal((await signup(base, { ...first, ...change })).status, 400, JSON.stringify(change));
  assert.equal((await signup(base, { ...first, department: '직접 입력한 부서' })).status, 201);
  const row = db.prepare('SELECT office, department, rank, employee_no, name FROM admins').get();
  assert.deepEqual({ ...row }, { office: '전력관리처', department: '직접 입력한 부서', rank: '3직급 (차장급)', employee_no: '12345678', name: '홍길동' });
  const { admins } = await (await login(base, first)).json('/api/admin/signup-code');
  assert.equal(admins[0].name, '홍길동');
  assert.ok(!JSON.stringify(admins).includes('hash'));
});

test('본부 직속 부서는 처·사업소 없이 가입한다', async (t) => {
  const { base, db } = await startServer(t, { withAdmin: false });
  assert.equal((await signup(base, { ...first, office: '', department: '안전재난부' })).status, 201);
  assert.deepEqual({ ...db.prepare('SELECT division, office, department FROM admins').get() }, { division: '대구본부', office: '', department: '안전재난부' });
});

test('소속 항목이 없던 기존 DB도 계정을 유지한 채 열린다', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'safety-old-'));
  const old = new DatabaseSync(path.join(dir, 'safety.db'));
  old.exec("CREATE TABLE admins (id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, created_at TEXT NOT NULL) STRICT; INSERT INTO admins VALUES (1, 'old', 'x', 'y')");
  old.close();
  const db = openDb(dir);
  assert.deepEqual({ ...db.prepare('SELECT username, name FROM admins').get() }, { username: 'old', name: null });
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('코드를 바꾸면 이전 코드는 막히고 기존 관리자는 그대로 로그인된다', async (t) => {
  const { base } = await startServer(t);
  assert.equal((await fetch(`${base}/api/admin/signup-code`, { method: 'POST' })).status, 401);
  const admin = await login(base);
  const { code: before } = await admin.json('/api/admin/signup-code');
  const { code: after } = await admin.json('/api/admin/signup-code', { method: 'POST' });
  assert.match(after, /^[A-Z2-9]{8}$/);
  assert.notEqual(after, before);
  assert.equal((await admin.json('/api/admin/signup-code')).code, after);
  assert.equal((await signup(base, { ...second, code: before })).status, 403);
  assert.equal((await signup(base, { ...second, code: after })).status, 201);
  assert.equal((await login(base)).res.status, 200);
});

test('여러 번 바꿔도 마지막 코드 하나만 통한다', async (t) => {
  const { base, db } = await startServer(t);
  const admin = await login(base);
  const old = [getSignupCode(db)];
  for (let i = 0; i < 5; i += 1) old.push((await admin.json('/api/admin/signup-code', { method: 'POST' })).code);
  const current = old.pop();
  for (const code of old) assert.equal((await signup(base, { ...second, code })).status, 403);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM settings WHERE key = 'signup_code'").get().n, 1);
  assert.equal((await signup(base, { ...second, code: current })).status, 201);
});

test('예전에 쓴 코드와 지금 코드는 다시 나오지 않는다', async (t) => {
  const { db } = await startServer(t);
  const original = getSignupCode(db);
  assert.equal(changeSignupCode(db, () => 'AAAA2222'), 'AAAA2222');
  const candidates = [original, 'AAAA2222', original, 'BBBB3333'];
  assert.equal(changeSignupCode(db, () => candidates.shift()), 'BBBB3333');
  assert.equal(getSignupCode(db), 'BBBB3333');
});

test('가입을 처리하는 도중에 코드가 바뀌어도 이전 코드는 막힌다', async (t) => {
  const { base, db } = await startServer(t);
  const pending = signup(base, { ...second, code: getSignupCode(db) });
  await new Promise((resolve) => { setTimeout(resolve, 30); });
  changeSignupCode(db);
  assert.equal((await pending).status, 403);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM admins').get().n, 1);
});

test('아이디나 비밀번호를 잊으면 같은 이름과 사번으로 다시 가입할 수 있다', async (t) => {
  const { base, db } = await startServer(t);
  const code = getSignupCode(db);
  assert.equal((await signup(base, { ...first, code })).status, 201);
  assert.equal((await signup(base, { ...first, password: 'new-password-1', code })).status, 409); // 쓰던 아이디는 새로 만들 수 없다
  const again = { ...first, username: 'first-new', password: 'new-password-1' };
  assert.equal((await signup(base, again)).status, 403); // 다시 가입할 때도 코드가 필요하다
  assert.equal((await signup(base, { ...again, code })).status, 201);
  assert.equal((await login(base, again)).res.status, 200);
  assert.equal((await login(base, first)).res.status, 200);
});

const withdraw = (admin, password) => admin.get('/api/admin/account', {
  method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }),
});

test('탈퇴하면 본인 계정만 지워지고 모든 기기에서 로그아웃된다', async (t) => {
  const { base, db } = await startServer(t);
  const code = getSignupCode(db);
  await signup(base, { ...first, code });
  const phone = await login(base, first);
  const laptop = await login(base, first);
  assert.equal((await fetch(`${base}/api/admin/account`, { method: 'DELETE' })).status, 401);
  assert.equal((await withdraw(phone, 'wrong-password')).status, 403);
  assert.equal((await phone.get('/api/admin/reports')).status, 200);

  assert.equal((await withdraw(phone, first.password)).status, 200);
  for (const device of [phone, laptop]) assert.equal((await device.get('/api/admin/reports')).status, 401);
  assert.equal((await login(base, first)).res.status, 401);
  assert.equal((await login(base)).res.status, 200);
  assert.equal((await signup(base, { ...first, code })).status, 201); // 탈퇴한 사번은 다시 가입할 수 있다
});

test('마지막 관리자는 탈퇴할 수 없다', async (t) => {
  const { base, db } = await startServer(t);
  await signup(base, { ...first, code: getSignupCode(db) });
  const [a, b] = [await login(base), await login(base, first)];
  const statuses = (await Promise.all([withdraw(a, ADMIN.password), withdraw(b, first.password)])).map((r) => r.status).sort();
  assert.deepEqual(statuses, [200, 409]);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM admins').get().n, 1);
});

test('탈퇴 비밀번호를 계속 틀리면 제한한다', async (t) => {
  const { base } = await startServer(t, { limits: { withdraw: 2 } });
  const admin = await login(base);
  const statuses = [];
  for (let i = 0; i < 3; i += 1) statuses.push((await withdraw(admin, 'wrong-password')).status);
  assert.deepEqual(statuses, [403, 403, 429]);
});
