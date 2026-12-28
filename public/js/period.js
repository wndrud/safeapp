// 날짜는 모두 한국 시간 기준 'YYYY-MM-DD' 문자열로 다룬다
const DAY_MS = 86_400_000;
const MAX_DAILY_COLUMNS = 62;

export const today = (now = Date.now()) => new Date(now + 9 * 3_600_000).toISOString().slice(0, 10);
export const addDays = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

export const PERIODS = {
  today: { label: '오늘', range: (t) => [t, t] },
  week: { label: '최근 7일', range: (t) => [addDays(t, -6), t] },
  month: { label: '최근 30일', range: (t) => [addDays(t, -29), t] },
  thisMonth: { label: '이번 달', range: (t) => [`${t.slice(0, 8)}01`, t] },
  all: { label: '전체 기간', range: () => [null, null] },
  custom: { label: '직접 지정', range: null },
};

// 신고가 없는 날도 0건으로 채우고, 기간이 길면 월별로 묶는다
export function buildTrend(days, from, to) {
  const start = from ?? days[0]?.key;
  const end = to ?? days.at(-1)?.key;
  if (!start || !end) return { unit: 'day', items: [] };
  const span = (Date.parse(end) - Date.parse(start)) / DAY_MS + 1;
  const counts = new Map();
  const unit = span > MAX_DAILY_COLUMNS ? 'month' : 'day';
  const bucket = (date) => (unit === 'month' ? date.slice(0, 7) : date);
  for (const { key, count } of days) counts.set(bucket(key), (counts.get(bucket(key)) ?? 0) + count);

  const items = [];
  if (unit === 'day') {
    for (let d = start; d <= end; d = addDays(d, 1)) items.push({ key: d, count: counts.get(d) ?? 0 });
  } else {
    let [y, m] = start.split('-').map(Number);
    for (let key = start.slice(0, 7); key <= end.slice(0, 7);) {
      items.push({ key, count: counts.get(key) ?? 0 });
      m += 1;
      if (m > 12) { m = 1; y += 1; }
      key = `${y}-${String(m).padStart(2, '0')}`;
    }
  }
  return { unit, items };
}
