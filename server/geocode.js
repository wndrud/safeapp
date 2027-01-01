// GPS 좌표 -> 주소. 카카오 키가 있으면 카카오, 없으면 OpenStreetMap(Nominatim)을 쓴다.
// 실패하면 null을 돌려주고, 신고 접수는 주소 없이도 계속된다.
const TIMEOUT_MS = 5000;
const CACHE_LIMIT = 500;
const QUEUE_LIMIT = 10; // 이보다 밀리면 신고가 오래 기다리지 않게 주소 없이 좌표로 접수한다

export function createGeocoder({ kakaoKey }) {
  const cache = new Map();
  let queue = Promise.resolve();
  let lastCall = 0;
  let waiting = 0;

  // Nominatim 이용 정책: 초당 1회 이하
  function throttled(fn) {
    if (waiting >= QUEUE_LIMIT) throw new Error('주소 요청이 밀려 있습니다.');
    waiting += 1;
    const run = queue.then(async () => {
      const wait = lastCall + 1100 - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      lastCall = Date.now();
      return fn();
    });
    queue = run.catch(() => {}).finally(() => { waiting -= 1; });
    return run;
  }

  return async function geocode(latitude, longitude) {
    const key = `${latitude.toFixed(5)},${longitude.toFixed(5)}`;
    if (cache.has(key)) return cache.get(key);
    try {
      const address = kakaoKey
        ? await fromKakao(latitude, longitude, kakaoKey)
        : await throttled(() => fromNominatim(latitude, longitude));
      if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value);
      cache.set(key, address);
      return address;
    } catch (err) {
      console.warn(`주소 변환 실패: ${err.message}`);
      return null;
    }
  };
}

async function getJson(url, headers) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function fromKakao(lat, lng, key) {
  const data = await getJson(
    `https://dapi.kakao.com/v2/local/geo/coord2address.json?x=${lng}&y=${lat}`,
    { Authorization: `KakaoAK ${key}` },
  );
  const doc = data.documents?.[0];
  return doc?.road_address?.address_name ?? doc?.address?.address_name ?? null;
}

async function fromNominatim(lat, lng) {
  const data = await getJson(
    `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&accept-language=ko`,
    { 'User-Agent': 'safety-report-webapp/1.0' },
  );
  return formatNominatim(data);
}

// "110, 세종대로, 중구, 서울특별시, 04524, 대한민국" -> "서울특별시 중구 세종대로 110"
export function formatNominatim(data) {
  if (!data?.display_name) return null;
  const { country, postcode } = data.address ?? {};
  return data.display_name.split(', ')
    .filter((part) => part !== country && part !== postcode)
    .reverse().join(' ') || null;
}
