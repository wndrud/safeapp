import { networkInterfaces } from 'node:os';
import { createApp } from './app.js';
import { startBackups } from './backup.js';
import { config } from './config.js';
import { openDb } from './db.js';
import { createGeocoder } from './geocode.js';

const db = openDb(config.dataDir);
const app = createApp({ db, dataDir: config.dataDir, geocode: createGeocoder(config), trustProxy: config.trustProxy });

let stopBackups = async () => {};
const server = app.listen(config.port, (err) => {
  if (err) {
    console.error(err.code === 'EADDRINUSE'
      ? `포트 ${config.port}이(가) 이미 사용 중입니다. .env 파일에서 PORT를 바꿔 주세요.`
      : err);
    process.exit(1);
  }
  console.log('\n안전신문고 서버가 시작되었습니다.');
  console.log(`  이 PC:       http://localhost:${config.port}`);
  for (const nets of Object.values(networkInterfaces())) {
    for (const net of nets) {
      if (net.family === 'IPv4' && !net.internal) console.log(`  같은 Wi-Fi:  http://${net.address}:${config.port}`);
    }
  }
  if (!db.prepare('SELECT 1 FROM admins').get()) {
    console.log('\n아직 관리자가 없습니다. 관리자 로그인 > 관리자 회원가입에서 첫 계정을 만들어 주세요.');
  }
  stopBackups = startBackups({ db, dataDir: config.dataDir, backupDir: config.backupDir });
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(async () => { await stopBackups(); db.close(); process.exit(0); });
    server.closeAllConnections();
  });
}
