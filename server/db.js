import { randomInt } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { STATUSES } from '../public/js/constants.js';

const statusList = STATUSES.map((s) => `'${s}'`).join(', ');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS reports (
  id             TEXT PRIMARY KEY,
  receipt_no     TEXT NOT NULL UNIQUE,
  submission_key TEXT NOT NULL UNIQUE,          -- 중복 접수 방지용 키
  image_path     TEXT NOT NULL,                 -- 원본 사진
  view_path      TEXT NOT NULL,                 -- 브라우저 표시용 (HEIC만 JPEG로 변환, 그 외 원본과 동일)
  thumb_path     TEXT NOT NULL,
  accident_type  TEXT NOT NULL,
  description    TEXT NOT NULL,
  taken_date     TEXT,                          -- 사진 촬영 날짜 (EXIF)
  taken_time     TEXT,                          -- 사진 촬영 시간 (EXIF)
  latitude       REAL,
  longitude      REAL,
  address        TEXT,
  received_at    TEXT NOT NULL,                 -- 신고 접수 일시 (UTC, 서버 시각)
  status         TEXT NOT NULL DEFAULT '${STATUSES[0]}' CHECK (status IN (${statusList})),
  action_text    TEXT,                          -- 조치 내용
  action_at      TEXT,                          -- 처리 완료한 일시 (UTC)
  action_by      TEXT                           -- 처리한 관리자 이름
) STRICT;
CREATE INDEX IF NOT EXISTS reports_received ON reports (received_at DESC);

-- 두 번째 사진부터. 첫 사진은 reports에 있다
CREATE TABLE IF NOT EXISTS report_photos (
  report_id  TEXT NOT NULL REFERENCES reports (id) ON DELETE CASCADE,
  position   INTEGER NOT NULL,                  -- 1부터 (첫 사진이 0번)
  image_path TEXT NOT NULL,
  view_path  TEXT NOT NULL,
  thumb_path TEXT NOT NULL,
  PRIMARY KEY (report_id, position)
) STRICT;

-- 조치 후 사진
CREATE TABLE IF NOT EXISTS action_photos (
  id         INTEGER PRIMARY KEY,
  report_id  TEXT NOT NULL REFERENCES reports (id) ON DELETE CASCADE,
  image_path TEXT NOT NULL,
  view_path  TEXT NOT NULL,
  thumb_path TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS action_photos_report ON action_photos (report_id);

CREATE TABLE IF NOT EXISTS receipt_counters (
  day  TEXT PRIMARY KEY,
  last INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS admins (
  id            INTEGER PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at    TEXT NOT NULL,
  division      TEXT,                           -- 본사·지역본부
  office        TEXT,                           -- 사업소
  department    TEXT,
  rank          TEXT,
  employee_no   TEXT,
  name          TEXT
) STRICT;

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  admin_id   INTEGER NOT NULL REFERENCES admins (id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
) STRICT;

-- 예전에 쓴 가입 코드. 같은 코드가 다시 나오지 않게 해시만 남긴다
CREATE TABLE IF NOT EXISTS used_signup_codes (
  code_hash TEXT PRIMARY KEY
) STRICT;

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
) STRICT;
`;

// 헷갈리기 쉬운 0/O, 1/I/L은 뺀다
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const newSignupCode = () => Array.from({ length: 8 }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join('');

export function openDb(dataDir) {
  mkdirSync(path.join(dataDir, 'uploads'), { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, 'safety.db'));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  // 나중에 늘어난 항목이 없는 예전 DB도 그대로 쓸 수 있게 한다
  addColumns(db, 'admins', ['division', 'office', 'department', 'rank', 'employee_no', 'name']);
  addColumns(db, 'reports', ['action_text', 'action_at', 'action_by']);
  db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('signup_code', ?)").run(newSignupCode());
  return db;
}

function addColumns(db, table, names) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  for (const name of names) {
    if (!columns.includes(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} TEXT`);
  }
}

export function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
