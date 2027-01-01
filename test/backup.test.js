import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createBackup, startBackups } from '../server/backup.js';
import { login, photo, startServer, submit } from './helpers.js';

function tempDir(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'safety-backup-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('백업 폴더로 되돌리면 신고, 사진, 관리자 계정이 그대로 나온다', async (t) => {
  const backupDir = path.join(tempDir(t), 'backup');
  const files = [await photo(), await photo({ format: 'png' })];
  const { base, db, dataDir } = await startServer(t);
  const { body } = await submit(base, files);
  const before = await login(base);
  const reportId = (await before.json('/api/admin/reports')).items[0].id;
  const action = new FormData();
  action.append('content', '조치했습니다');
  action.append('photo', new Blob([files[0]]), 'after.jpg');
  assert.equal((await before.get(`/api/admin/reports/${reportId}/action`, { method: 'PUT', body: action })).status, 200);
  const { target, photos, missing } = await createBackup({ db, dataDir, backupDir });
  assert.deepEqual([photos, missing], [6, 0]);

  // 백업한 뒤 원본에서 신고를 지워도 백업에는 남아 있어야 한다
  const admin = await login(base);
  const { id } = (await admin.json('/api/admin/reports')).items[0];
  await admin.get(`/api/admin/reports/${id}`, { method: 'DELETE' });

  const restoredDir = mkdtempSync(path.join(tmpdir(), 'safety-restore-')); // startServer가 끝날 때 지운다
  cpSync(target, restoredDir, { recursive: true });
  const restored = await startServer(t, { dataDir: restoredDir, withAdmin: false });
  const again = await login(restored.base);
  assert.equal(again.res.status, 200);
  const { items } = await again.json('/api/admin/reports');
  assert.deepEqual(items.map((r) => [r.receiptNo, r.photoCount]), [[body.receiptNo, 2]]);
  const { action: kept } = await again.json(`/api/admin/reports/${id}`);
  assert.equal(kept.content, '조치했습니다');
  assert.equal((await again.get(`/api/admin/reports/${id}/action-photos/${kept.photos[0]}/view`)).status, 200);
  for (const [i, file] of files.entries()) {
    const res = await again.get(`/api/admin/reports/${id}/photo/original/${i}`);
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), file);
  }
  assert.notEqual((await submit(restored.base, files[0])).body.receiptNo, body.receiptNo);
});

test('최근 30일치만 남기고, 같은 사진은 용량을 다시 쓰지 않는다', async (t) => {
  const backupDir = path.join(tempDir(t), 'backup');
  mkdirSync(path.join(backupDir, '내 자료'), { recursive: true }); // 백업이 아닌 폴더는 건드리지 않는다
  const { base, db, dataDir } = await startServer(t);
  await submit(base, await photo());
  for (let day = 1; day <= 32; day += 1) {
    await createBackup({ db, dataDir, backupDir, now: new Date(Date.UTC(2026, 0, day, 3)) });
  }
  const names = readdirSync(backupDir).sort();
  assert.equal(names.length, 31);
  assert.deepEqual([names[0], names[29], names[30]], ['2026-01-03', '2026-02-01', '내 자료']);
  const [file] = readdirSync(path.join(backupDir, '2026-02-01/uploads'));
  assert.equal(statSync(path.join(backupDir, '2026-02-01/uploads', file)).nlink, 30);
});

test('오늘 백업이 없을 때만 만들고, 덜 된 백업은 남기지 않는다', async (t) => {
  const backupDir = path.join(tempDir(t), 'backup');
  const { base, db, dataDir } = await startServer(t);
  await startBackups({ db, dataDir, backupDir })();
  const [day, ...rest] = readdirSync(backupDir);
  assert.match(day, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(rest.length, 0);

  await submit(base, await photo());
  await startBackups({ db, dataDir, backupDir })();
  assert.equal(readdirSync(path.join(backupDir, day, 'uploads')).length, 0); // 다시 만들지 않았다
  await createBackup({ db, dataDir, backupDir }); // 직접 실행하면 오늘 것을 새로 만든다
  assert.equal(readdirSync(path.join(backupDir, day, 'uploads')).length, 2);
});
