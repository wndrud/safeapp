// 지금 바로 백업:  npm run backup  (서버가 켜져 있어도 된다)
import { createBackup } from '../server/backup.js';
import { config } from '../server/config.js';
import { openDb } from '../server/db.js';

const db = openDb(config.dataDir);
try {
  const { target, photos, missing } = await createBackup({ db, dataDir: config.dataDir, backupDir: config.backupDir });
  console.log(`백업했습니다: ${target} (사진 파일 ${photos}개${missing ? `, 원본이 없어 빠진 파일 ${missing}개` : ''})`);
} catch (err) {
  console.error(`백업하지 못했습니다: ${err.message}`);
  process.exitCode = 1;
} finally {
  db.close();
}
