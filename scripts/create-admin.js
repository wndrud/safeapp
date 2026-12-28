// 관리자 계정 생성 / 비밀번호 재설정:  npm run create-admin
import readline from 'node:readline';
import { config } from '../server/config.js';
import { openDb } from '../server/db.js';
import { saveAdmin } from '../server/auth.js';

const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
const lines = rl[Symbol.asyncIterator]();
let hidden = false;
const write = rl._writeToOutput?.bind(rl);
if (write) rl._writeToOutput = (text) => { if (!hidden) write(text); };

async function ask(label, { secret = false } = {}) {
  process.stdout.write(label);
  hidden = secret;
  const { value } = await lines.next();
  hidden = false;
  if (secret) process.stdout.write('\n');
  return value ?? '';
}

try {
  const username = (await ask('관리자 아이디 (영문/숫자 3자 이상): ')).trim();
  const password = await ask('비밀번호 (8자 이상, 입력해도 화면에 보이지 않음): ', { secret: true });
  const again = await ask('비밀번호 확인: ', { secret: true });
  if (password !== again) throw new Error('비밀번호가 서로 다릅니다. 다시 실행해 주세요.');
  const result = await saveAdmin(openDb(config.dataDir), username, password);
  console.log(result === 'created'
    ? `관리자 계정 '${username}'을(를) 만들었습니다.`
    : `기존 계정 '${username}'의 비밀번호를 변경했습니다.`);
} catch (err) {
  console.error(`오류: ${err.message}`);
  process.exitCode = 1;
} finally {
  rl.close();
}
