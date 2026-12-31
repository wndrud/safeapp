import { columnChart, rowChart } from './charts.js';
import { ACCIDENT_TYPES, STATUSES } from './constants.js';
import { $, api, apiJson, h, sendJson, showError, toast } from './dom.js';
import { setupExport } from './export-sheet.js';
import { buildTrend, PERIODS, today } from './period.js';

/* 조회 조건은 주소(URL)에 보관한다. 상세 화면에서 뒤로 오거나 새로고침해도 유지된다. */
const params = new URLSearchParams(location.search);
const state = {
  period: Object.hasOwn(PERIODS, params.get('period') ?? '') ? params.get('period') : 'all',
  from: params.get('from') ?? '',
  to: params.get('to') ?? '',
  type: params.get('type') ?? '',
  status: params.get('status') ?? '',
  hour: params.get('hour') ?? '',
  q: params.get('q') ?? '',
  tab: params.get('tab') === 'stats' ? 'stats' : 'list',
};

function range() {
  if (state.period === 'custom') return [state.from || null, state.to || null];
  return PERIODS[state.period].range(today());
}

function query() {
  const [from, to] = range();
  const { type, status, hour, q } = state;
  return new URLSearchParams(Object.entries({ from, to, type, status, hour, q }).filter(([, v]) => v));
}

function saveState() {
  const defaults = { period: 'all', tab: 'list' };
  const entries = Object.entries(state).filter(([k, v]) => v && v !== defaults[k] && (state.period === 'custom' || !['from', 'to'].includes(k)));
  const search = new URLSearchParams(entries).toString();
  history.replaceState(null, '', search ? `?${search}` : location.pathname);
  sessionStorage.setItem('dashboard', location.search);
}

/* ---------- 불러오기 ---------- */

let request = 0;
let loaded = 0;

async function load() {
  const current = ++request;
  saveState();
  renderControls();
  $('dash').classList.add('is-loading');
  try {
    const search = query();
    const [stats, list] = await Promise.all([apiJson(`/api/admin/stats?${search}`), apiJson(`/api/admin/reports?${search}`)]);
    if (current !== request) return;
    showError($('load-error'));
    renderSummary(stats);
    renderStats(stats);
    renderList(list, false);
  } catch (err) {
    if (current === request) showError($('load-error'), err.message);
  } finally {
    if (current === request) $('dash').classList.remove('is-loading');
  }
}

function update(changes) {
  Object.assign(state, changes);
  load();
}

/* ---------- 조건 ---------- */

$('periods').append(...Object.entries(PERIODS).map(([key, { label }]) => h('button', {
  class: 'chip', 'data-period': key,
  onclick: () => {
    if (key === 'custom' && state.period !== 'custom') {
      const [from, to] = range();
      update({ period: key, from: from ?? today(), to: to ?? today() });
    } else update({ period: key });
  },
}, label)));
$('type').append(h('option', { value: '' }, '모든 유형'), ...ACCIDENT_TYPES.map((t) => h('option', { value: t }, t)));
$('status').append(h('option', { value: '' }, '모든 상태'), ...STATUSES.map((s) => h('option', { value: s }, s)));

for (const id of ['from', 'to', 'type', 'status']) {
  $(id).addEventListener('change', () => update({ [id]: $(id).value }));
}
let searchTimer;
$('q').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => update({ q: $('q').value.trim() }), 300);
});
$('q').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('q').blur(); });
$('reset').addEventListener('click', () => {
  $('q').value = '';
  update({ type: '', status: '', hour: '', q: '' });
});

function renderControls() {
  for (const chip of $('periods').children) chip.setAttribute('aria-pressed', String(chip.dataset.period === state.period));
  $('range').hidden = state.period !== 'custom';
  for (const id of ['from', 'to', 'type', 'status']) $(id).value = state[id];
  if (document.activeElement !== $('q')) $('q').value = state.q;
  $('reset').hidden = !(state.type || state.status || state.hour || state.q);
  showTab(state.tab);
}

/* ---------- 탭 ---------- */

function showTab(tab) {
  for (const name of ['list', 'stats']) {
    $(`tab-${name}`).setAttribute('aria-selected', String(name === tab));
    $(`panel-${name}`).hidden = name !== tab;
  }
}
for (const name of ['list', 'stats']) {
  $(`tab-${name}`).addEventListener('click', () => { state.tab = name; saveState(); showTab(name); });
}

/* ---------- 요약, 통계 ---------- */

function renderSummary({ total, statuses }) {
  const button = (cls, status, ...children) => h('button', {
    class: cls, 'data-status': status, 'aria-pressed': String(state.status === status),
    onclick: () => update({ status: state.status === status ? '' : status, tab: 'list' }),
  }, ...children);
  $('summary').replaceChildren(
    button('summary-total', '', h('span', {}, '전체 신고 건수'), h('strong', {}, total.toLocaleString('ko-KR'))),
    h('div', { class: 'summary-parts' }, statuses.map((s) => button('', s.key, h('strong', {}, s.count.toLocaleString('ko-KR')), h('span', {}, s.key)))),
  );
}

const hourLabel = (hour) => `${String(hour).padStart(2, '0')}시`;

function renderStats(stats) {
  const [from, to] = range();
  const trend = buildTrend(stats.days, from, to);
  const month = trend.unit === 'month';
  const every = (count) => Math.max(1, Math.ceil(count / 6));
  $('panel-stats').replaceChildren(
    columnChart({
      title: '시간대별 신고 (접수 시간 기준)', head: '시간대', items: stats.hours, format: hourLabel,
      tick: (hour) => (hour % 3 === 0 ? String(hour) : ''),
      selected: state.hour === '' ? null : Number(state.hour),
      action: {
        label: (hour) => (String(hour) === state.hour ? '시간 조건 해제' : '이 시간대만 보기'),
        run: (hour) => update(String(hour) === state.hour ? { hour: '' } : { hour: String(hour), tab: 'list' }),
      },
    }),
    columnChart({
      title: month ? '월별 신고 추이' : '날짜별 신고 추이', head: month ? '월' : '날짜', items: trend.items,
      format: (key) => (month ? key.replace('-', '년 ').replace(/ 0?(\d+)$/, ' $1월') : key),
      tick: (key, i, count) => (i % every(count) === 0 ? key.slice(month ? 2 : 5).replace('-', '.') : ''),
    }),
    rowChart({
      title: '사고 유형별 신고', hint: '유형을 누르면 해당 신고 목록만 표시합니다.', items: stats.types, selected: state.type,
      onSelect: (type) => update({ type: state.type === type ? '' : type, tab: 'list' }),
    }),
  );
}

/* ---------- 목록 ---------- */

function card(r) {
  const row = (label, value) => h('div', {}, h('dt', {}, label), h('dd', {}, value));
  return h('a', { class: 'card', href: `/admin/reports/${r.id}` },
    h('div', { class: 'card-photo' },
      h('img', { src: `/api/admin/reports/${r.id}/photo/thumb`, alt: '', loading: 'lazy', width: 88, height: 88 }),
      r.photoCount > 1 && h('span', {}, `사진 ${r.photoCount}장`)),
    h('div', {},
      h('div', { class: 'card-top' }, h('span', { class: 'card-no' }, r.receiptNo), h('span', { class: 'badge', 'data-status': r.status }, r.status)),
      h('h3', {}, r.accidentType),
      h('dl', {},
        row('접수', `${r.receivedDate} ${r.receivedTime.slice(0, 5)}`),
        row('촬영', r.takenDate ? `${r.takenDate} ${r.takenTime.slice(0, 5)}` : '정보 없음'),
        row('위치', r.address ?? '정보 없음'))));
}

function renderList({ total, items }, append) {
  if (!append) loaded = 0;
  loaded += items.length;
  const cards = items.map(card);
  if (append) $('cards').append(...cards);
  else if (cards.length) $('cards').replaceChildren(...cards);
  else $('cards').replaceChildren(h('p', { class: 'empty' }, query().size ? '조건에 맞는 신고가 없습니다.' : '아직 접수된 신고가 없습니다.'));
  $('list-count').textContent = `${total.toLocaleString('ko-KR')}건${state.hour === '' ? '' : ` · ${hourLabel(state.hour)} 접수`}`;
  $('more').hidden = loaded >= total;
}

$('more').addEventListener('click', async () => {
  const current = request;
  $('more').disabled = true;
  try {
    const search = query();
    search.set('offset', loaded);
    const list = await apiJson(`/api/admin/reports?${search}`);
    if (current === request) renderList(list, true);
  } catch (err) {
    toast(err.message, true);
  } finally {
    $('more').disabled = false;
  }
});

$('invite').addEventListener('click', async () => {
  try {
    const { code, admins } = await apiJson('/api/admin/signup-code');
    $('invite-code').textContent = code;
    $('admins').replaceChildren(...admins.map((a) => h('li', {}, h('strong', {}, a.name ?? a.username),
      h('span', {}, a.name ? [a.office.startsWith(a.division) ? '' : a.division, a.office, a.department].filter(Boolean).join(' ') : '소속 정보 없음'),
      a.name ? h('span', {}, `${a.rank} · 사번 ${a.employeeNo}`) : null)));
    $('invite-dialog').showModal();
  } catch (err) {
    toast(err.message, true);
  }
});
$('code-change').addEventListener('click', async () => {
  const button = $('code-change');
  button.disabled = true;
  try {
    $('invite-code').textContent = (await apiJson('/api/admin/signup-code', { method: 'POST' })).code;
    button.textContent = '새 코드로 바꿨습니다';
    // 연달아 눌러 방금 만든 코드가 또 바뀌지 않게 잠깐 막는다
    await new Promise((resolve) => { setTimeout(resolve, 1500); });
  } catch (err) {
    $('invite-dialog').close();
    toast(err.message, true);
  } finally {
    button.textContent = '코드 바꾸기';
    button.disabled = false;
  }
});
$('invite-close').addEventListener('click', () => $('invite-dialog').close());

$('logout').addEventListener('click', async () => {
  try {
    await api('/api/admin/logout', { method: 'POST' });
    sessionStorage.removeItem('dashboard');
    location.replace('/admin/login');
  } catch (err) {
    toast(err.message, true);
  }
});

$('withdraw').addEventListener('click', () => {
  $('withdraw-form').reset();
  showError($('withdraw-error'));
  $('withdraw-dialog').showModal();
  $('withdraw-password').focus();
});
$('withdraw-no').addEventListener('click', () => $('withdraw-dialog').close());
$('withdraw-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  showError($('withdraw-error'));
  $('withdraw-yes').disabled = true;
  try {
    await api('/api/admin/account', sendJson('DELETE', { password: $('withdraw-password').value }));
    sessionStorage.removeItem('dashboard');
    location.replace('/');
  } catch (err) {
    showError($('withdraw-error'), err.message);
    $('withdraw-yes').disabled = false;
  }
});

setupExport($('open-export'), $('export'), { currentQuery: query, currentRange: range });
// 상세 화면에서 상태를 바꾸고 뒤로 왔을 때 캐시된 화면 대신 최신 내용을 보여준다
window.addEventListener('pageshow', (event) => { if (event.persisted) load(); });
load();
