import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { openDb } from '../server/db.js';
import { login, startServer } from './helpers.js';

const signup = (base, body) => fetch(`${base}/api/admin/signup`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
const profile = {
  division: '대구본부', office: '대구본부 (직할)', department: '안전재난부', rank: '3직급 (차장급)', employeeNo: '12345678', name: '홍길동',
};
const first = { ...profile, username: 'first', password: 'first-password' };
const second = { ...profile, username: 'second', password: 'second-password' };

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

test('가입 시도를 제한한다', async (t) => {
  const { base } = await startServer(t, { limits: { signup: 2 } });
  const statuses = [];
  for (let i = 0; i < 3; i += 1) statuses.push((await signup(base, { ...second, code: 'WRONG234' })).status);
  assert.deepEqual(statuses, [403, 403, 429]);
});

test('소속, 직급, 사번, 이름을 저장하고 잘못된 값은 거부한다', async (t) => {
  const { base, db } = await startServer(t, { withAdmin: false });
  const wrong = [{ office: '없는 사업소' }, { division: '경북본부' }, { department: '' }, { rank: '회장' },
    { employeeNo: '12a4' }, { employeeNo: '' }, { name: ' ' }];
  for (const change of wrong) assert.equal((await signup(base, { ...first, ...change })).status, 400, JSON.stringify(change));
  assert.equal((await signup(base, { ...first, department: '직접 입력한 부서' })).status, 201);
  const row = db.prepare('SELECT office, department, rank, employee_no, name FROM admins').get();
  assert.deepEqual({ ...row }, { office: '대구본부 (직할)', department: '직접 입력한 부서', rank: '3직급 (차장급)', employee_no: '12345678', name: '홍길동' });
  const { admins } = await (await login(base, first)).json('/api/admin/signup-code');
  assert.equal(admins[0].name, '홍길동');
  assert.ok(!JSON.stringify(admins).includes('hash'));
});

test('조직 데이터에 15개 지역본부가 있고 사업소 이름이 겹치지 않는다', () => {
  const { divisions } = JSON.parse(readFileSync(new URL('../public/data/kepco-org.json', import.meta.url), 'utf8'));
  assert.equal(divisions.filter((d) => d.offices[0].name.endsWith('(직할)')).length, 15);
  for (const { name, offices } of divisions) {
    assert.equal(new Set(offices.map((o) => o.name)).size, offices.length, name);
    for (const o of offices) assert.equal(new Set(o.departments).size, o.departments.length, o.name);
  }
});

test('소속 항목이 없던 기존 DB도 계정을 유지한 채 열린다', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'safety-old-'));
  const old = new DatabaseSync(path.join(dir, 'safety.db'));
  old.exec("CREATE TABLE admins (id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, created_at TEXT NOT NULL) STRICT; INSERT INTO admins VALUES (1, 'old', 'x', 'y')");
  old.close();
  const db = openDb(dir);
  assert.deepEqual({ ...db.prepare('SELECT username, name FROM admins').get() }, { username: 'old', name: null });
  db.close();
});
