import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { newSignupCode, transaction } from './db.js';
import { UserError } from './errors.js';
import { parseProfile } from './profile.js';

const scryptAsync = promisify(scrypt);
const COOKIE = 'sid';
const SESSION_MS = 12 * 60 * 60 * 1000;
const SCRYPT = { N: 2 ** 16, r: 8, p: 1, maxmem: 128 * 1024 * 1024 };

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scryptAsync(password.normalize('NFC'), salt, 32, SCRYPT);
  return `${salt.toString('hex')}:${key.toString('hex')}`;
}

async function verifyPassword(password, stored) {
  const [salt, key] = stored.split(':').map((v) => Buffer.from(v, 'hex'));
  const actual = await scryptAsync(password.normalize('NFC'), salt, 32, SCRYPT);
  return timingSafeEqual(actual, key);
}

function validateAccount(username, password) {
  if (!/^[A-Za-z0-9_.-]{3,30}$/.test(username)) {
    throw new UserError(400, '아이디는 영문, 숫자, _ . - 로 3~30자여야 합니다.');
  }
  if (password.length < 8 || password.length > 200) {
    throw new UserError(400, '비밀번호는 8자 이상이어야 합니다.');
  }
}

const insertAdmin = (db, username, hash) => db.prepare('INSERT INTO admins (username, password_hash, created_at) VALUES (?, ?, ?)')
  .run(username, hash, new Date().toISOString()).lastInsertRowid;

// 터미널 전용: 같은 아이디가 이미 있으면 비밀번호를 바꾸고 기존 로그인을 모두 해제한다
export async function saveAdmin(db, username, password) {
  validateAccount(username, password);
  const hash = await hashPassword(password);
  const existing = db.prepare('SELECT id FROM admins WHERE username = ?').get(username);
  if (existing) {
    db.prepare('UPDATE admins SET password_hash = ? WHERE id = ?').run(hash, existing.id);
    db.prepare('DELETE FROM sessions WHERE admin_id = ?').run(existing.id);
    return 'updated';
  }
  insertAdmin(db, username, hash);
  return 'created';
}

const hasAdmin = (db) => Boolean(db.prepare('SELECT 1 FROM admins').get());
export const getSignupCode = (db) => db.prepare("SELECT value FROM settings WHERE key = 'signup_code'").get().value;

// 코드를 바꾸는 즉시 이전 코드는 지워지고 새 코드만 통한다. 한 번 쓴 코드는 다시 나오지 않는다.
// 이미 가입한 계정에는 영향이 없다. newCode는 테스트에서 중복 상황을 만들 때만 바꾼다.
export function changeSignupCode(db, newCode = newSignupCode) {
  return transaction(db, () => {
    db.prepare('INSERT OR IGNORE INTO used_signup_codes (code_hash) VALUES (?)').run(sha256(getSignupCode(db)));
    const used = db.prepare('SELECT 1 FROM used_signup_codes WHERE code_hash = ?');
    let code;
    do code = newCode(); while (used.get(sha256(code)));
    db.prepare("UPDATE settings SET value = ? WHERE key = 'signup_code'").run(code);
    return code;
  });
}

// 화면에서 하는 회원가입. 첫 관리자는 바로 가입하고, 그다음부터는 기존 관리자가 알려준 가입 코드가 필요하다.
async function signUp(db, username, password, code, body) {
  const checkCode = () => {
    if (!hasAdmin(db)) return;
    const given = createHash('sha256').update(code.trim().toUpperCase()).digest();
    const expected = createHash('sha256').update(getSignupCode(db)).digest();
    if (!timingSafeEqual(given, expected)) throw new UserError(403, '가입 코드가 올바르지 않습니다. 기존 관리자에게 확인해 주세요.');
  };
  checkCode();
  const profile = parseProfile(body);
  validateAccount(username, password);
  const hash = await hashPassword(password);
  return transaction(db, () => {
    checkCode(); // 비밀번호를 해시하는 동안 다른 사람이 첫 관리자로 가입했을 수 있다
    if (db.prepare('SELECT 1 FROM admins WHERE username = ?').get(username)) {
      throw new UserError(409, '이미 사용 중인 아이디입니다.');
    }
    if (db.prepare('SELECT 1 FROM admins WHERE employee_no = ?').get(profile.employeeNo)) {
      throw new UserError(409, '이미 가입된 관리자입니다. 관리자 로그인에서 로그인해 주세요.');
    }
    const id = insertAdmin(db, username, hash);
    db.prepare('UPDATE admins SET division = ?, office = ?, department = ?, rank = ?, employee_no = ?, name = ? WHERE id = ?')
      .run(profile.division, profile.office, profile.department, profile.rank, profile.employeeNo, profile.name, id);
    return id;
  });
}

const sha256 = (value) => createHash('sha256').update(value).digest('hex');

function readToken(req) {
  const match = /(?:^|;\s*)sid=([^;]+)/.exec(req.headers.cookie ?? '');
  return match?.[1] ?? null;
}

const cookieOptions = (req) => ({
  httpOnly: true, sameSite: 'strict', secure: req.secure, path: '/',
});

export function createAuth(db) {
  // 없는 아이디도 같은 시간이 걸리게 하여 아이디 존재 여부가 드러나지 않도록 한다
  const dummyHash = hashPassword(randomBytes(16).toString('hex'));

  function currentAdmin(req) {
    const token = readToken(req);
    if (!token) return null;
    return db.prepare(`
      SELECT a.id, a.username, a.name FROM sessions s JOIN admins a ON a.id = s.admin_id
      WHERE s.token_hash = ? AND s.expires_at > ?
    `).get(sha256(token), new Date().toISOString()) ?? null;
  }

  async function login(req, res) {
    const username = String(req.body?.username ?? '').trim();
    const password = String(req.body?.password ?? '').slice(0, 200);
    const admin = db.prepare('SELECT id, password_hash FROM admins WHERE username = ?').get(username);
    const ok = await verifyPassword(password, admin?.password_hash ?? await dummyHash);
    if (!admin || !ok) throw new UserError(401, '아이디 또는 비밀번호가 올바르지 않습니다.');
    startSession(req, res, admin.id);
    res.json({ username });
  }

  async function signup(req, res) {
    const text = (name) => String(req.body?.[name] ?? '');
    const username = text('username').trim();
    const id = await signUp(db, username, text('password'), text('code'), req.body);
    startSession(req, res, id);
    res.status(201).json({ username });
  }

  function startSession(req, res, adminId) {
    const token = randomBytes(32).toString('base64url');
    const now = Date.now();
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(new Date(now).toISOString());
    db.prepare('INSERT INTO sessions (token_hash, admin_id, expires_at) VALUES (?, ?, ?)')
      .run(sha256(token), adminId, new Date(now + SESSION_MS).toISOString());
    res.cookie(COOKIE, token, { ...cookieOptions(req), maxAge: SESSION_MS });
  }

  function logout(req, res) {
    const token = readToken(req);
    if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
    res.clearCookie(COOKIE, cookieOptions(req));
    res.json({ ok: true });
  }

  // 본인 계정만, 비밀번호를 다시 확인한 뒤 지운다. 접수된 신고는 그대로 남는다.
  async function withdraw(req, res) {
    const { id } = currentAdmin(req);
    const { password_hash: hash } = db.prepare('SELECT password_hash FROM admins WHERE id = ?').get(id);
    if (!await verifyPassword(String(req.body?.password ?? '').slice(0, 200), hash)) {
      throw new UserError(403, '비밀번호가 올바르지 않습니다.');
    }
    transaction(db, () => {
      // 관리자가 한 명도 없으면 아무나 코드 없이 첫 관리자로 가입할 수 있게 되므로 막는다
      if (db.prepare('SELECT COUNT(*) AS n FROM admins').get().n <= 1) {
        throw new UserError(409, '마지막 관리자는 탈퇴할 수 없습니다. 다른 관리자가 가입한 뒤 다시 시도해 주세요.');
      }
      db.prepare('DELETE FROM admins WHERE id = ?').run(id); // 로그인 정보도 함께 지워진다
    });
    res.clearCookie(COOKIE, cookieOptions(req));
    res.json({ ok: true });
  }

  function requireAdmin(req, res, next) {
    if (!currentAdmin(req)) throw new UserError(401, '로그인이 필요합니다. 다시 로그인해 주세요.');
    res.set('Cache-Control', 'private, no-store');
    next();
  }

  return { currentAdmin, needsCode: () => hasAdmin(db), signup, login, logout, withdraw, requireAdmin };
}
