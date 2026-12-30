import path from 'node:path';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import multer from 'multer';
import { APP_NAME, MAX_PHOTO_MB } from '../public/js/constants.js';
import { createAuth, changeSignupCode, getSignupCode } from './auth.js';
import { root } from './config.js';
import { UserError } from './errors.js';
import { buildWorkbook } from './export.js';
import { previewPhoto, removePhoto, storePhoto } from './photo.js';
import { listAdmins } from './profile.js';
import * as reports from './reports.js';

const PAGE_SIZE = 20;
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const CSP = [
  "default-src 'self'",
  "img-src 'self' blob: data: https://tile.openstreetmap.org",
  "style-src 'self' 'unsafe-inline'",
  "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
].join('; ');

export function createApp({ db, dataDir, geocode, trustProxy = 'loopback', limits = {} }) {
  const app = express();
  const auth = createAuth(db);
  app.set('trust proxy', trustProxy);
  app.disable('x-powered-by');

  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy': CSP,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin', // 지도 타일 서버가 Referer를 요구한다
    });
    next();
  });

  const limiter = (minutes, limit, message, extra) => rateLimit({
    windowMs: minutes * 60_000, limit, standardHeaders: 'draft-8', legacyHeaders: false, message: { error: message }, ...extra,
  });
  const busy = '짧은 시간에 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.';
  const submitLimit = limiter(10, limits.submit ?? 30, busy);
  const helperLimit = limiter(10, limits.helper ?? 60, busy);
  const loginLimit = limiter(15, limits.login ?? 10, '로그인 시도가 너무 많습니다. 15분 후 다시 시도해 주세요.', { skipSuccessfulRequests: true });

  const signupLimit = limiter(15, limits.signup ?? 10, '가입 시도가 너무 많습니다. 15분 후 다시 시도해 주세요.');

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_PHOTO_MB * 1024 * 1024, files: 1, fields: 10, fieldSize: 10_000 },
  }).single('photo');
  const json = express.json({ limit: '10kb' });

  /* ---------- 화면 ---------- */
  const page = (name) => (req, res) => res.set('Cache-Control', 'no-cache').sendFile(name, { root: path.join(root, 'views') });
  const adminPage = (name) => (req, res, next) => (auth.currentAdmin(req) ? page(name)(req, res, next) : res.redirect('/admin/login'));

  app.get('/', page('index.html'));
  const guestPage = (name) => (req, res, next) => (auth.currentAdmin(req) ? res.redirect('/admin') : page(name)(req, res, next));
  app.get('/admin/login', guestPage('login.html'));
  app.get('/admin/signup', guestPage('signup.html'));
  app.get('/admin', adminPage('admin.html'));
  app.get('/admin/reports/:id', adminPage('report.html'));
  app.use(express.static(path.join(root, 'public')));
  app.use('/vendor/exifr', express.static(path.join(root, 'node_modules/exifr/dist')));
  app.use('/vendor/leaflet', express.static(path.join(root, 'node_modules/leaflet/dist')));

  /* ---------- 일반 사용자 ---------- */
  // 첫 화면에 로그인한 관리자 이름을 보여주기 위한 것. 로그인하지 않았으면 null
  app.get('/api/session', (req, res) => {
    const admin = auth.currentAdmin(req);
    res.set('Cache-Control', 'private, no-store').json({ name: admin && (admin.name || admin.username) });
  });

  app.post('/api/geocode', helperLimit, json, async (req, res) => {
    const { latitude, longitude } = req.body ?? {};
    const valid = Number.isFinite(latitude) && Number.isFinite(longitude) && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180;
    if (!valid) throw new UserError(400, 'GPS 좌표가 올바르지 않습니다.');
    res.json({ address: await geocode(latitude, longitude) });
  });

  app.post('/api/photo-preview', helperLimit, upload, async (req, res) => {
    if (!req.file) throw new UserError(400, '사진을 첨부해 주세요.');
    res.type('jpg').send(await previewPhoto(req.file.buffer));
  });

  app.post('/api/reports', submitLimit, upload, async (req, res) => {
    const submission = reports.parseSubmission(req.body);
    const existing = reports.findBySubmissionKey(db, submission.submissionKey);
    if (existing) return res.json({ receiptNo: existing });
    if (!req.file) throw new UserError(400, '현장 사진을 첨부해 주세요.');

    const photo = await storePhoto(dataDir, req.file.buffer);
    const { imagePath, viewPath, thumbPath, meta } = photo;
    const discard = () => removePhoto(dataDir, [imagePath, viewPath, thumbPath]);
    try {
      // 발생 위치는 사진의 GPS로만 정한다
      const address = meta.latitude === null ? null : await geocode(meta.latitude, meta.longitude);
      const { receiptNo, duplicate } = reports.insertReport(db, submission, photo, address);
      if (duplicate) await discard();
      res.status(duplicate ? 200 : 201).json({ receiptNo });
    } catch (err) {
      await discard();
      throw err;
    }
  });

  /* ---------- 관리자 ---------- */
  app.post('/api/admin/login', loginLimit, json, auth.login);
  app.post('/api/admin/logout', auth.logout);
  app.get('/api/admin/signup', (req, res) => res.set('Cache-Control', 'no-store').json({ needsCode: auth.needsCode() }));
  app.post('/api/admin/signup', signupLimit, json, auth.signup);

  const admin = express.Router();
  admin.use(auth.requireAdmin);
  admin.post('/signup-code', (req, res) => res.json({ code: changeSignupCode(db) }));
  admin.get('/signup-code', (req, res) => res.json({ code: getSignupCode(db), admins: listAdmins(db) }));
  admin.get('/stats', (req, res) => res.json(reports.getStats(db, reports.parseFilters(req.query))));
  admin.get('/reports', (req, res) => {
    const offset = Math.max(0, Number.parseInt(req.query.offset, 10) || 0);
    res.json(reports.listReports(db, reports.parseFilters(req.query), { limit: PAGE_SIZE, offset }));
  });
  admin.get('/reports/:id', (req, res) => res.json(reports.getReport(db, req.params.id)));
  admin.patch('/reports/:id', json, (req, res) => res.json(reports.updateStatus(db, req.params.id, req.body?.status)));
  admin.delete('/reports/:id', async (req, res) => {
    await removePhoto(dataDir, reports.deleteReport(db, req.params.id));
    res.json({ ok: true });
  });
  admin.get('/reports/:id/photo/:size', (req, res) => {
    const paths = reports.getPhotoPaths(db, req.params.id);
    if (!Object.hasOwn(paths, req.params.size)) throw new UserError(404, '사진을 찾을 수 없습니다.');
    res.sendFile(paths[req.params.size], { root: dataDir, cacheControl: false });
  });
  admin.get('/export.xlsx', async (req, res) => {
    const { total, items } = reports.listReports(db, reports.parseFilters(req.query));
    if (!total) throw new UserError(404, '조건에 맞는 신고가 없어 엑셀 파일을 만들지 않았습니다.');
    const { date, time } = reports.toKst(new Date().toISOString());
    const stamp = `${date.replaceAll('-', '')}_${time.slice(0, 5).replace(':', '')}`;
    const buffer = await buildWorkbook(items);
    res.attachment(`${APP_NAME}_신고내역_${stamp}.xlsx`).type(XLSX).set('X-Report-Count', String(total)).send(buffer);
  });
  app.use('/api/admin', admin);

  /* ---------- 오류 처리 ---------- */
  app.use('/api', () => { throw new UserError(404, '요청한 기능을 찾을 수 없습니다.'); });
  app.use((req, res) => res.redirect('/'));
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err instanceof UserError) return res.status(err.status).json({ error: err.message });
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: `사진 용량은 ${MAX_PHOTO_MB}MB 이하여야 합니다.` });
    }
    if (err instanceof multer.MulterError || (err.status >= 400 && err.status < 500)) {
      return res.status(err.status ?? 400).json({ error: '잘못된 요청입니다.' });
    }
    console.error(err);
    res.status(500).json({ error: '서버에서 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.' });
  });
  return app;
}
