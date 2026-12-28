import { ACCIDENT_TYPES, STATUSES } from './constants.js';
import { $, api, h, isAndroid, isInAppBrowser, isIos, showError } from './dom.js';
import { today } from './period.js';

/*
 * 휴대폰별 저장 방식
 *  - iPhone/iPad: 공유 시트(navigator.share)로 '파일에 저장', Excel로 열기, 전송을 한 번에 처리한다.
 *    공유 시트는 HTTPS에서만 열리므로 HTTP에서는 Safari 다운로드로 대신한다.
 *  - Android/PC: 다운로드 폴더에 저장한다. Android Chrome은 웹에서 xlsx 공유를 허용하지 않으므로
 *    canShare로 확인해서 가능한 브라우저에서만 공유 버튼을 보여주고, 아니면 '내 파일' 앱 공유를 안내한다.
 */
export function setupExport(trigger, dialog, { currentQuery, currentRange }) {
  let requestNo = 0;
  let objectUrl = null;
  const close = () => dialog.close();
  dialog.addEventListener('close', () => {
    requestNo += 1;
    if (objectUrl) setTimeout(URL.revokeObjectURL, 60_000, objectUrl);
    objectUrl = null;
  });
  trigger.addEventListener('click', () => { renderOptions(); dialog.showModal(); });

  function renderOptions() {
    const [from, to] = currentRange();
    const select = (id, label, values) => h('select', { class: 'input', id, 'aria-label': label }, values.map((v) => h('option', { value: v }, v)));
    const choices = [
      ['current', '현재 검색 결과', '지금 화면의 조건 그대로'],
      ['all', '전체 신고'],
      ['period', '기간별 신고', null, h('div', { class: 'range' },
        h('input', { class: 'input', type: 'date', id: 'x-from', 'aria-label': '시작일', value: from ?? today() }),
        h('input', { class: 'input', type: 'date', id: 'x-to', 'aria-label': '종료일', value: to ?? today() }))],
      ['type', '유형별 신고', null, select('x-type', '사고 유형', ACCIDENT_TYPES)],
      ['status', '처리 상태별 신고', null, select('x-status', '처리 상태', STATUSES)],
    ];
    const extras = new Map();
    const options = choices.flatMap(([value, label, note, extra]) => {
      const input = h('input', { type: 'radio', name: 'scope', value, checked: value === 'current', onchange: () => {
        for (const [key, el] of extras) el.hidden = key !== value;
      } });
      const row = h('label', { class: 'option' }, input, h('span', {}, label, note ? h('small', {}, ` (${note})`) : null));
      if (!extra) return [row];
      extras.set(value, h('div', { class: 'option-extra', hidden: true }, extra));
      return [row, extras.get(value)];
    });
    dialog.replaceChildren(
      h('h2', { id: 'export-title' }, '엑셀 다운로드'),
      isInAppBrowser ? h('p', { class: 'notice' }, '앱 안의 브라우저에서는 파일 저장이 막힐 수 있습니다. Safari 또는 Chrome에서 열어 주세요.') : '',
      h('div', { class: 'options', role: 'radiogroup', 'aria-labelledby': 'export-title' }, options),
      h('p', { class: 'error', id: 'x-error', role: 'alert', hidden: true }),
      h('div', { class: 'dialog-actions two' },
        h('button', { class: 'btn', onclick: close }, '취소'),
        h('button', { class: 'btn btn-primary', id: 'x-create', onclick: create }, '엑셀 파일 만들기')),
    );
  }

  function selectedQuery() {
    const scope = dialog.querySelector('input[name=scope]:checked').value;
    if (scope === 'current') return currentQuery();
    if (scope === 'period') return new URLSearchParams({ from: $('x-from').value, to: $('x-to').value });
    if (scope === 'type') return new URLSearchParams({ type: $('x-type').value });
    if (scope === 'status') return new URLSearchParams({ status: $('x-status').value });
    return new URLSearchParams();
  }

  async function create() {
    const current = ++requestNo;
    const url = `/api/admin/export.xlsx?${selectedQuery()}`;
    showError($('x-error'));
    $('x-create').disabled = true;
    $('x-create').textContent = '만드는 중…';
    try {
      const res = await api(url);
      const name = decodeURIComponent(/filename\*=UTF-8''([^;]+)/.exec(res.headers.get('Content-Disposition'))[1]);
      const file = new File([await res.blob()], name, { type: res.headers.get('Content-Type').split(';')[0] });
      if (current !== requestNo) return; // 만드는 동안 창을 닫음
      renderReady(file, url, res.headers.get('X-Report-Count'));
    } catch (err) {
      if (current !== requestNo) return;
      showError($('x-error'), err.message);
      $('x-create').disabled = false;
      $('x-create').textContent = '엑셀 파일 만들기';
    }
  }

  function renderReady(file, url, count) {
    const canShare = navigator.canShare?.({ files: [file] }) ?? false;
    const shareFirst = isIos && canShare;
    const title = h('h2', { id: 'export-title' }, '엑셀 파일이 준비되었습니다');
    const status = h('p', { role: 'status' }, `신고 ${Number(count).toLocaleString('ko-KR')}건을 담았습니다.`);

    const download = () => {
      // iOS 홈 화면 앱에서는 blob 주소 저장이 되지 않는 경우가 있어 서버 주소를 직접 연다
      if (!isIos) objectUrl ??= URL.createObjectURL(file);
      const link = h('a', { href: isIos ? url : objectUrl, download: file.name });
      dialog.append(link);
      link.click();
      link.remove();
      title.textContent = '엑셀 다운로드를 시작했습니다';
    };
    const share = async () => {
      try {
        await navigator.share({ files: [file] });
        title.textContent = '엑셀 파일을 내보냈습니다';
        status.textContent = '선택한 위치나 앱에서 파일을 확인해 주세요.';
      } catch (err) {
        if (err.name !== 'AbortError') status.textContent = '공유 화면을 열지 못했습니다. 다시 눌러 주세요.';
      }
    };

    const guide = shareFirst
      ? ['‘파일에 저장’을 고르면 저장 위치를 선택할 수 있습니다.', '공유 화면에서 Excel을 고르면 바로 열립니다.']
      : isIos
        ? ['Safari 주소창의 다운로드 표시를 누르면 파일을 열 수 있습니다.', '파일 앱의 ‘다운로드’에서 길게 눌러 공유하거나 Excel로 열 수 있습니다.']
        : isAndroid
          ? ['다운로드 알림을 누르면 Excel로 열 수 있습니다.', '내 파일 앱의 ‘다운로드’에서 파일을 길게 눌러 공유할 수 있습니다.']
          : ['브라우저의 다운로드 폴더에서 파일을 확인해 주세요.'];

    dialog.replaceChildren(title, status, h('p', { class: 'file-name' }, file.name),
      h('ul', { class: 'guide' }, guide.map((text) => h('li', {}, text))),
      h('div', { class: 'dialog-actions' },
        shareFirst ? h('button', { class: 'btn btn-primary', onclick: share }, '파일에 저장 또는 공유') : null,
        h('button', { class: shareFirst ? 'btn' : 'btn btn-primary', onclick: download }, isIos ? '다운로드' : '다시 저장'),
        canShare && !shareFirst ? h('button', { class: 'btn', onclick: share }, '공유하기') : null,
        h('button', { class: 'btn', onclick: close }, '닫기')));
    // iOS는 사용자가 직접 누른 순간에만 공유 시트와 저장을 허용하므로 자동 실행하지 않는다
    if (!isIos) download();
  }
}
