import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { createApp } from '../server/app.js';
import { saveAdmin } from '../server/auth.js';
import { openDb } from '../server/db.js';

export const ADMIN = { username: 'tester', password: 'test-password-1' };

export async function startServer(t, { withAdmin = true, dataDir = mkdtempSync(path.join(tmpdir(), 'safety-test-')), ...options } = {}) {
  const db = openDb(dataDir);
  if (withAdmin) await saveAdmin(db, ADMIN.username, ADMIN.password);
  const geocodeCalls = [];
  const geocode = async (...args) => { geocodeCalls.push(args); return '서울특별시 중구 세종대로 110'; };
  const app = createApp({ db, dataDir, geocode, limits: { submit: 1000, helper: 1000, login: 1000, signup: 1000 }, ...options });
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((r) => { server.close(r); });
    db.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
  return { base, db, dataDir, geocodeCalls, uploads: () => readdirSync(path.join(dataDir, 'uploads')) };
}

export async function photo({ date, gps, format = 'jpeg' } = {}) {
  let img = sharp({ create: { width: 640, height: 480, channels: 3, background: '#c96' } });
  const exif = {};
  if (date) exif.IFD2 = { DateTimeOriginal: date };
  if (gps) exif.IFD3 = { GPSLatitudeRef: gps[0], GPSLatitude: gps[1], GPSLongitudeRef: gps[2], GPSLongitude: gps[3] };
  if (date || gps) img = img.withExif(exif);
  return img.toFormat(format).toBuffer();
}
export const SEOUL = ['N', '37/1 33/1 5868/100', 'E', '126/1 58/1 4068/100'];

let counter = 0;
export function submission(file, fields = {}) {
  const body = new FormData();
  const all = {
    submissionKey: `test-key-${String(counter += 1).padStart(12, '0')}`,
    accidentType: '시설물 파손', description: '난간이 흔들립니다.', ...fields,
  };
  for (const [k, v] of Object.entries(all)) body.append(k, v);
  for (const one of [file ?? []].flat()) body.append('photo', new Blob([one]), 'photo.jpg');
  return body;
}

export async function submit(base, file, fields) {
  const res = await fetch(`${base}/api/reports`, { method: 'POST', body: submission(file, fields) });
  return { status: res.status, body: await res.json() };
}

export async function login(base, credentials = ADMIN) {
  const res = await fetch(`${base}/api/admin/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(credentials),
  });
  const setCookie = res.headers.get('set-cookie');
  const cookie = setCookie?.split(';')[0];
  const get = (url, init = {}) => fetch(base + url, { ...init, headers: { cookie, ...init.headers } });
  return { res, setCookie, cookie, get, json: async (url, init) => (await get(url, init)).json() };
}
