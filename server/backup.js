import { existsSync } from 'node:fs';
import { copyFile, link, mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { toKst } from './reports.js';

const KEEP = 30; // 보관하는 날짜 수
const CHECK_MS = 60 * 60 * 1000;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

const today = (now) => toKst(now.toISOString()).date;
const listDays = async (backupDir) => (await readdir(backupDir)).filter((name) => DAY_RE.test(name)).sort();

// 하루치 폴더 하나가 data 폴더와 같은 모양이라, 그대로 복사해 넣으면 복원된다.
export async function createBackup({ db, dataDir, backupDir, now = new Date() }) {
  const day = today(now);
  const target = path.join(backupDir, day);
  const temp = path.join(backupDir, `${day}.tmp`); // 도중에 꺼져도 덜 된 백업이 정상으로 보이지 않게 한다
  await mkdir(backupDir, { recursive: true });
  await rm(temp, { recursive: true, force: true });
  await mkdir(path.join(temp, 'uploads'), { recursive: true });

  const snapshot = path.join(temp, 'safety.db');
  db.prepare('VACUUM INTO ?').run(snapshot);

  const days = await listDays(backupDir);
  const previous = days.length ? path.join(backupDir, days.at(-1)) : null;
  let photos = 0;
  let missing = 0;
  for (const file of referencedPhotos(snapshot)) {
    if (await copyPhoto(file, dataDir, previous, temp)) photos += 1;
    else missing += 1;
  }
  await rm(target, { recursive: true, force: true });
  await rename(temp, target);
  for (const old of (await listDays(backupDir)).slice(0, -KEEP)) {
    await rm(path.join(backupDir, old), { recursive: true, force: true });
  }
  return { target, photos, missing };
}

function referencedPhotos(snapshot) {
  const copy = new DatabaseSync(snapshot, { readOnly: true });
  try {
    if (copy.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') throw new Error('백업한 DB가 손상되었습니다.');
    const columns = 'image_path, view_path, thumb_path';
    const rows = copy.prepare(`SELECT ${columns} FROM reports UNION ALL SELECT ${columns} FROM report_photos UNION ALL SELECT ${columns} FROM action_photos`).all();
    return new Set(rows.flatMap((row) => Object.values(row)));
  } finally {
    copy.close();
  }
}

// 사진은 바뀌지 않으므로 어제 백업에 있으면 하드링크로 잇는다. 날짜마다 용량이 늘지 않는다.
async function copyPhoto(file, dataDir, previous, temp) {
  const source = path.join(dataDir, file);
  const target = path.join(temp, file);
  const size = (await stat(source).catch(() => null))?.size;
  if (size === undefined) return false; // 백업하는 사이에 삭제된 신고의 사진
  if (previous) {
    const old = path.join(previous, file);
    if ((await stat(old).catch(() => null))?.size === size) {
      const linked = await link(old, target).then(() => true, () => false); // 하드링크가 안 되는 디스크면 복사한다
      if (linked) return true;
    }
  }
  try {
    await copyFile(source, target);
    return true;
  } catch (err) {
    if (err.code === 'ENOENT') return false;
    throw err;
  }
}

// 서버를 켰을 때와 그 뒤 한 시간마다 확인해서, 오늘(한국 시간) 백업이 없으면 만든다
export function startBackups({ db, dataDir, backupDir }) {
  let running = null;
  const check = () => {
    if (running || existsSync(path.join(backupDir, today(new Date())))) return;
    running = createBackup({ db, dataDir, backupDir })
      .then(({ target, photos, missing }) => {
        console.log(`자동 백업을 마쳤습니다: ${target} (사진 파일 ${photos}개${missing ? `, 원본이 없어 빠진 파일 ${missing}개` : ''})`);
      })
      .catch((err) => console.error('자동 백업에 실패했습니다. 한 시간 뒤 다시 시도합니다.', err))
      .finally(() => { running = null; });
  };
  check();
  const timer = setInterval(check, CHECK_MS);
  return async () => { clearInterval(timer); await running; };
}
