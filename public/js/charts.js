import { h } from './dom.js';

const PLOT = 150;

function niceMax(max) {
  if (max <= 4) return Math.max(max, 1);
  const step = 10 ** Math.floor(Math.log10(max));
  return [1, 2, 5, 10].map((n) => n * step).find((n) => n >= max);
}

function dataTable(head, items, format) {
  return h('details', { class: 'table' }, h('summary', {}, '표로 보기'),
    h('table', {},
      h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, head), h('th', { scope: 'col', style: { textAlign: 'right' } }, '신고 건수'))),
      h('tbody', {}, items.map((it) => h('tr', {}, h('th', { scope: 'row' }, format(it.key)), h('td', {}, `${it.count}건`))))));
}

// 세로 막대. 막대를 누르거나 가리키면 차트 위 한 줄에 값을 보여준다.
export function columnChart({ title, head, items, format, tick, selected, action }) {
  const total = items.reduce((sum, it) => sum + it.count, 0);
  const top = Math.max(0, ...items.map((it) => it.count));
  const max = niceMax(top);
  const peaks = items.filter((it) => top && it.count === top);
  const peakText = peaks.length > 2 ? `${format(peaks[0].key)} 등 ${peaks.length}개 구간, 각 ${top}건` : `${peaks.map((it) => format(it.key)).join(', ')} ${peaks.length > 1 ? '각 ' : ''}${top}건`;
  const readout = h('p', { class: 'chart-readout', 'aria-live': 'polite' });
  let pinned = items.find((it) => it.key === selected) ?? null;

  const show = (item) => {
    if (!item) {
      readout.replaceChildren(top ? h('span', {}, '가장 많은 때 ', h('strong', {}, peakText)) : '이 조건에 해당하는 신고가 없습니다.');
      return;
    }
    readout.replaceChildren(h('span', {}, `${format(item.key)} `, h('strong', {}, `${item.count}건`)),
      ...(action && item === pinned && (item.count || item.key === selected)
        ? [h('button', { class: 'link-btn', onclick: () => action.run(item.key) }, action.label(item.key))] : []));
  };
  const columns = items.map((item) => h('button', {
    class: 'column', 'aria-label': `${format(item.key)} ${item.count}건`, 'aria-pressed': String(item === pinned),
    onpointerenter: (e) => { if (e.pointerType === 'mouse') show(item); },
    onpointerleave: (e) => { if (e.pointerType === 'mouse') show(pinned); },
    onclick: () => {
      pinned = pinned === item ? null : item;
      columns.forEach((c, i) => c.setAttribute('aria-pressed', String(items[i] === pinned)));
      show(pinned);
    },
  }, item.count ? h('i', { style: { height: `${Math.max(3, (item.count / max) * PLOT)}px` } }) : null));
  show(pinned);

  const ticks = [...new Set([max, max % 2 === 0 ? max / 2 : max, 0])];
  const labels = items.map((it, i) => [tick(it.key, i, items.length), i]).filter(([text]) => text);
  return h('section', { class: 'chart' }, h('h2', {}, title), readout,
    total ? h('div', { class: 'columns' },
      h('div', { class: 'columns-axis', 'aria-hidden': 'true' }, ticks.map((t) => h('span', { style: { bottom: `${(t / max) * PLOT}px` } }, String(t)))),
      h('div', { class: 'columns-plot' }, ticks.filter(Boolean).map((t) => h('div', { class: 'columns-grid', style: { bottom: `${(t / max) * PLOT}px` } })), columns),
      h('div', { class: 'columns-labels', 'aria-hidden': 'true' }, labels.map(([text, i]) => h('span', { style: { left: `${((i + 0.5) / items.length) * 100}%` } }, text)))) : null,
    total ? dataTable(head, items, format) : null);
}

// 가로 막대. 줄 전체가 버튼이며, 값은 항상 오른쪽에 표시된다.
export function rowChart({ title, hint, items, selected, onSelect }) {
  const max = Math.max(1, ...items.map((it) => it.count));
  return h('section', { class: 'chart' }, h('h2', {}, title), h('p', { class: 'hint' }, hint),
    h('div', { class: 'rows' }, items.map((it) => h('button', {
      'aria-pressed': String(it.key === selected), onclick: () => onSelect(it.key),
    }, h('span', {}, it.key), h('b', {}, `${it.count}건`), h('i', { class: it.count ? '' : 'zero', style: { width: `${(it.count / max) * 100}%` } })))));
}
