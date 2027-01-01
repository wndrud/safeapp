import { randomUUID } from 'node:crypto';
import { ACCIDENT_TYPES, MAX_ACTION, MAX_DESCRIPTION, MAX_PHOTOS, STATUSES } from '../public/js/constants.js';
import { combineMeta } from '../public/js/photo-meta.js';
import { transaction } from './db.js';
import { UserError } from './errors.js';

// 한국은 서머타임이 없어 UTC+9 고정으로 계산한다
const KST_MS = 9 * 60 * 60 * 1000;
const KST_SQL = "'+9 hours'";
const DAY_MS = 86_400_000;

export function toKst(iso) {
  const text = new Date(Date.parse(iso) + KST_MS).toISOString();
  return { date: text.slice(0, 10), time: text.slice(11, 19) };
}

/* ---------- 신고 접수 ---------- */

export function parseSubmission(body) {
  const submissionKey = String(body?.submissionKey ?? '');
  const accidentType = String(body?.accidentType ?? '');
  const description = String(body?.description ?? '').replace(/\r\n/g, '\n').trim();
  if (!/^[A-Za-z0-9-]{16,64}$/.test(submissionKey)) throw new UserError(400, '잘못된 접수 요청입니다. 화면을 새로고침해 주세요.');
  if (!ACCIDENT_TYPES.includes(accidentType)) throw new UserError(400, '사고 유형을 선택해 주세요.');
  if (!description) throw new UserError(400, '위험 상황에 대한 설명을 입력해 주세요.');
  if (description.length > MAX_DESCRIPTION) throw new UserError(400, `설명은 최대 ${MAX_DESCRIPTION}자까지 입력할 수 있습니다.`);
  return { submissionKey, accidentType, description };
}

export function findBySubmissionKey(db, key) {
  return db.prepare('SELECT receipt_no FROM reports WHERE submission_key = ?').get(key)?.receipt_no ?? null;
}

// { receiptNo, duplicate } 를 돌려준다. 같은 키로 다시 들어온 요청은 새로 저장하지 않는다.
export function insertReport(db, submission, photos, address, now = new Date()) {
  return transaction(db, () => {
    const existing = findBySubmissionKey(db, submission.submissionKey);
    if (existing) return { receiptNo: existing, duplicate: true };

    const receivedAt = now.toISOString();
    const day = toKst(receivedAt).date.replaceAll('-', '');
    // 신고를 삭제해도 번호가 재사용되지 않도록 별도 카운터를 쓴다
    const { last } = db.prepare(`
      INSERT INTO receipt_counters (day, last) VALUES (?, 1)
      ON CONFLICT (day) DO UPDATE SET last = last + 1 RETURNING last
    `).get(day);
    const receiptNo = `SR-${day}-${String(last).padStart(4, '0')}`;
    const id = randomUUID();
    const [first, ...rest] = photos;
    const meta = combineMeta(photos.map((p) => p.meta));
    db.prepare(`
      INSERT INTO reports (id, receipt_no, submission_key, image_path, view_path, thumb_path, accident_type,
        description, taken_date, taken_time, latitude, longitude, address, received_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, receiptNo, submission.submissionKey, first.imagePath, first.viewPath, first.thumbPath,
      submission.accidentType, submission.description, meta.takenDate, meta.takenTime,
      meta.latitude, meta.longitude, address, receivedAt);
    const addPhoto = db.prepare('INSERT INTO report_photos (report_id, position, image_path, view_path, thumb_path) VALUES (?, ?, ?, ?, ?)');
    rest.forEach((p, i) => addPhoto.run(id, i + 1, p.imagePath, p.viewPath, p.thumbPath));
    return { receiptNo, duplicate: false };
  });
}

/* ---------- 조회 조건 ---------- */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseDate(value) {
  if (!value) return null;
  const time = DATE_RE.test(value) ? Date.parse(`${value}T00:00:00Z`) : NaN;
  if (Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== value) {
    throw new UserError(400, '날짜 형식이 올바르지 않습니다.');
  }
  return value;
}

function oneOf(value, allowed, message) {
  if (!value) return null;
  if (!allowed.includes(value)) throw new UserError(400, message);
  return value;
}

export function parseFilters(query) {
  const text = (name) => (typeof query[name] === 'string' ? query[name].trim() : '');
  const from = parseDate(text('from'));
  const to = parseDate(text('to'));
  if (from && to && from > to) throw new UserError(400, '시작일이 종료일보다 늦습니다.');
  const hour = text('hour');
  if (hour && !/^(\d|1\d|2[0-3])$/.test(hour)) throw new UserError(400, '시간 조건이 올바르지 않습니다.');
  return {
    from,
    to,
    type: oneOf(text('type'), ACCIDENT_TYPES, '사고 유형 조건이 올바르지 않습니다.'),
    status: oneOf(text('status'), STATUSES, '처리 상태 조건이 올바르지 않습니다.'),
    hour: hour ? Number(hour) : null,
    q: text('q').slice(0, 100) || null,
  };
}

function where(filters, skip) {
  const clauses = [];
  const params = [];
  const add = (sql, ...values) => { clauses.push(sql); params.push(...values); };
  const kstMidnight = (date) => Date.parse(`${date}T00:00:00Z`) - KST_MS;

  if (filters.from) add('received_at >= ?', new Date(kstMidnight(filters.from)).toISOString());
  if (filters.to) add('received_at < ?', new Date(kstMidnight(filters.to) + DAY_MS).toISOString());
  if (filters.type && skip !== 'type') add('accident_type = ?', filters.type);
  if (filters.status && skip !== 'status') add('status = ?', filters.status);
  if (filters.hour !== null && skip !== 'hour') {
    add(`CAST(strftime('%H', received_at, ${KST_SQL}) AS INTEGER) = ?`, filters.hour);
  }
  if (filters.q) {
    const like = `%${filters.q.replace(/[\\%_]/g, '\\$&')}%`;
    const columns = ['receipt_no', 'accident_type', 'description', 'address', 'action_text'];
    add(`(${columns.map((c) => `${c} LIKE ? ESCAPE '\\'`).join(' OR ')})`, ...columns.map(() => like));
  }
  return { sql: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', params };
}

/* ---------- 관리자 조회 ---------- */

// 사진 수를 함께 읽는다
const SELECT = `SELECT *, 1 + (SELECT COUNT(*) FROM report_photos WHERE report_id = reports.id) AS photo_count,
  (SELECT COUNT(*) FROM action_photos WHERE report_id = reports.id) AS action_photo_count FROM reports`;

function toReport(row) {
  const received = toKst(row.received_at);
  const done = row.action_at && toKst(row.action_at);
  return {
    id: row.id,
    receiptNo: row.receipt_no,
    accidentType: row.accident_type,
    description: row.description,
    takenDate: row.taken_date,
    takenTime: row.taken_time,
    latitude: row.latitude,
    longitude: row.longitude,
    address: row.address,
    receivedDate: received.date,
    receivedTime: received.time,
    status: row.status,
    photoCount: row.photo_count,
    action: row.action_text === null ? null : {
      content: row.action_text, date: done.date, time: done.time, by: row.action_by, photoCount: row.action_photo_count,
    },
  };
}

export function listReports(db, filters, { limit = null, offset = 0 } = {}) {
  const { sql, params } = where(filters);
  const { total } = db.prepare(`SELECT COUNT(*) AS total FROM reports ${sql}`).get(...params);
  const rows = db.prepare(`${SELECT} ${sql} ORDER BY received_at DESC, receipt_no DESC LIMIT ? OFFSET ?`)
    .all(...params, limit ?? -1, offset);
  return { total, items: rows.map(toReport) };
}

// 각 집계는 자기 자신의 조건만 빼고 계산한다 (유형을 골라도 다른 유형 막대가 사라지지 않게)
export function getStats(db, filters) {
  const group = (expr, skip) => {
    const { sql, params } = where(filters, skip);
    return db.prepare(`SELECT ${expr} AS key, COUNT(*) AS n FROM reports ${sql} GROUP BY key ORDER BY key`).all(...params);
  };
  const byKey = (rows, keys) => {
    const map = new Map(rows.map((r) => [r.key, r.n]));
    return keys.map((key) => ({ key, count: map.get(key) ?? 0 }));
  };
  const statuses = byKey(group('status', 'status'), STATUSES);
  return {
    total: statuses.reduce((sum, s) => sum + s.count, 0),
    statuses,
    types: byKey(group('accident_type', 'type'), ACCIDENT_TYPES),
    hours: byKey(group(`CAST(strftime('%H', received_at, ${KST_SQL}) AS INTEGER)`, 'hour'), [...Array(24).keys()]),
    days: group(`date(received_at, ${KST_SQL})`).map((r) => ({ key: r.key, count: r.n })),
  };
}

function getRow(db, id) {
  const row = db.prepare(`${SELECT} WHERE id = ?`).get(id);
  if (!row) throw new UserError(404, '신고를 찾을 수 없습니다. 이미 삭제되었을 수 있습니다.');
  return row;
}

const actionPhotos = (db, id) => db.prepare('SELECT * FROM action_photos WHERE report_id = ? ORDER BY id').all(id);

export function getReport(db, id) {
  const report = toReport(getRow(db, id));
  if (report.action) report.action.photos = actionPhotos(db, id).map((p) => p.id);
  return report;
}

const toPaths = (row) => ({ original: row.image_path, view: row.view_path, thumb: row.thumb_path });

// 사진 순서대로 [{ original, view, thumb }]
export function getPhotoPaths(db, id) {
  const rows = [getRow(db, id), ...db.prepare('SELECT * FROM report_photos WHERE report_id = ? ORDER BY position').all(id)];
  return rows.map(toPaths);
}

export function updateStatus(db, id, status) {
  if (!STATUSES.includes(status)) throw new UserError(400, '처리 상태 값이 올바르지 않습니다.');
  const row = getRow(db, id);
  if (status === '처리 완료' && !row.action_text) throw new UserError(400, '조치 내용을 먼저 입력해 주세요.');
  db.prepare('UPDATE reports SET status = ? WHERE id = ?').run(status, id);
  return getReport(db, id);
}

/* ---------- 조치 내용 ---------- */

export function getActionPhotoPaths(db, id, photoId) {
  const row = actionPhotos(db, id).find((p) => String(p.id) === photoId);
  return row ? toPaths(row) : null;
}

export function parseAction(body) {
  const content = String(body?.content ?? '').replace(/\r\n/g, '\n').trim();
  if (!content) throw new UserError(400, '어떻게 처리했는지 입력해 주세요.');
  if (content.length > MAX_ACTION) throw new UserError(400, `조치 내용은 최대 ${MAX_ACTION}자까지 입력할 수 있습니다.`);
  return { content, keep: String(body?.keep ?? '').split(',').filter(Boolean) };
}

// 조치 내용을 저장하고 처리 완료로 바꾼다. 빠진 사진의 파일 경로를 돌려준다.
export function saveAction(db, id, { content, keep }, photos, by, now = new Date()) {
  return transaction(db, () => {
    const row = getRow(db, id);
    const removed = actionPhotos(db, id).filter((p) => !keep.includes(String(p.id)));
    if (row.action_photo_count - removed.length + photos.length > MAX_PHOTOS) {
      throw new UserError(400, `사진은 최대 ${MAX_PHOTOS}장까지 첨부할 수 있습니다.`);
    }
    for (const p of removed) db.prepare('DELETE FROM action_photos WHERE id = ?').run(p.id);
    const add = db.prepare('INSERT INTO action_photos (report_id, image_path, view_path, thumb_path) VALUES (?, ?, ?, ?)');
    for (const p of photos) add.run(id, p.imagePath, p.viewPath, p.thumbPath);
    // 처리 완료한 뒤 글만 고칠 때는 처음 처리한 일시와 사람을 그대로 둔다
    const isEdit = row.status === '처리 완료' && row.action_at;
    db.prepare("UPDATE reports SET status = '처리 완료', action_text = ?, action_at = ?, action_by = ? WHERE id = ?")
      .run(content, isEdit ? row.action_at : now.toISOString(), isEdit ? row.action_by : by, id);
    return removed.flatMap((p) => Object.values(toPaths(p)));
  });
}

export function deleteReport(db, id) {
  const paths = [...getPhotoPaths(db, id), ...actionPhotos(db, id).map(toPaths)];
  db.prepare('DELETE FROM reports WHERE id = ?').run(id);
  return paths.flatMap((p) => Object.values(p));
}
