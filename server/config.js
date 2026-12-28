import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const { PORT, DATA_DIR, KAKAO_REST_API_KEY, TRUST_PROXY } = process.env;

export const config = {
  port: Number(PORT) || 3000,
  dataDir: path.resolve(root, DATA_DIR || 'data'),
  kakaoKey: KAKAO_REST_API_KEY || '',
  // 기본값은 같은 PC에서 도는 터널(cloudflared 등)만 신뢰한다
  trustProxy: TRUST_PROXY ? (Number(TRUST_PROXY) || TRUST_PROXY) : 'loopback',
};
