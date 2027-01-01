import { openActionDialog } from './action-dialog.js';
import { STATUSES } from './constants.js';
import { $, api, apiJson, h, sendJson, toast } from './dom.js';

const id = location.pathname.split('/').pop();
const url = `/api/admin/reports/${encodeURIComponent(id)}`;
const backUrl = `/admin${sessionStorage.getItem('dashboard') ?? ''}`;
$('back').href = backUrl;
$('back-button').href = backUrl;

function render(r) {
  const fact = (label, value) => h('div', {}, h('dt', {}, label), h('dd', {}, value ?? '정보 없음'));
  const badge = h('span', { class: 'badge', 'data-status': r.status }, r.status);
  const states = STATUSES.map((status) => h('button', {
    class: 'chip', 'aria-pressed': String(status === r.status), onclick: () => changeStatus(status),
  }, status));

  const editAction = () => openActionDialog(r, url, (report) => {
    render(report);
    toast('조치 내용을 저장했습니다.');
  });

  async function changeStatus(status) {
    if (status === '처리 완료') return editAction();
    if (status === r.status) return;
    states.forEach((b) => { b.disabled = true; });
    try {
      r.status = (await apiJson(url, sendJson('PATCH', { status }))).status;
      badge.textContent = r.status;
      badge.dataset.status = r.status;
      states.forEach((b, i) => b.setAttribute('aria-pressed', String(STATUSES[i] === r.status)));
      toast(`처리 상태를 '${r.status}'(으)로 변경했습니다.`);
    } catch (err) {
      toast(err.message, true);
    } finally {
      states.forEach((b) => { b.disabled = false; });
    }
  }

  // 사진이 여러 장이면 아래 작은 사진을 눌러 큰 사진을 바꾼다
  const mainImage = h('img', {});
  const mainLink = h('a', { target: '_blank', rel: 'noopener' }, mainImage);
  const original = h('a', {}, '원본 파일 저장');
  const thumbs = r.photoCount < 2 ? [] : Array.from({ length: r.photoCount }, (_, i) => h('button', {
    'aria-label': `${i + 1}번째 사진 보기`, onclick: () => showPhoto(i),
  }, h('img', { src: `${url}/photo/thumb/${i}`, alt: '' })));
  function showPhoto(index) {
    const order = r.photoCount < 2 ? '' : ` ${index + 1}/${r.photoCount}`;
    mainImage.src = `${url}/photo/view/${index}`;
    mainImage.alt = `${r.accidentType} 현장 사진${order}`;
    mainLink.href = mainImage.src;
    mainLink.setAttribute('aria-label', `사진${order} 크게 보기`);
    original.href = `${url}/photo/original/${index}`;
    original.download = r.photoCount < 2 ? r.receiptNo : `${r.receiptNo}-${index + 1}`;
    thumbs.forEach((b, i) => b.setAttribute('aria-pressed', String(i === index)));
  }
  showPhoto(0);

  const hasGps = r.latitude !== null;
  $('report').replaceChildren(
    h('div', { class: 'card-top' }, h('span', { class: 'card-no' }, r.receiptNo), badge),
    h('h1', {}, r.accidentType),
    h('div', { class: 'photo-frame' }, mainLink),
    thumbs.length ? h('div', { class: 'thumbs', role: 'group', 'aria-label': `사진 ${r.photoCount}장` }, thumbs) : '',
    h('p', { class: 'hint photo-hint' }, '사진을 누르면 원본 크기로 볼 수 있습니다. ', original),
    h('section', {}, h('h2', {}, '처리 상태 변경'), h('div', { class: 'states', role: 'group', 'aria-label': '처리 상태' }, states)),
    r.action ? h('section', { id: 'action' }, h('h2', {}, '조치 내용'),
      h('dl', { class: 'facts' },
        fact('내용', r.action.content),
        fact('조치 일시', `${r.action.date} ${r.action.time}`),
        fact('처리한 사람', r.action.by)),
      r.action.photos.length ? h('h3', { class: 'action-title' }, `조치 후 사진 ${r.action.photos.length}장`) : '',
      h('div', { class: 'action-photos' }, r.action.photos.map((photoId, i) => h('a', {
        href: `${url}/action-photos/${photoId}/view`, target: '_blank', rel: 'noopener',
      }, h('img', { src: `${url}/action-photos/${photoId}/view`, alt: `조치 후 사진 ${i + 1}`, loading: 'lazy' })))),
      h('button', { class: 'btn btn-block', onclick: editAction }, '조치 내용 수정')) : '',
    h('section', {}, h('h2', {}, '신고 내용'), h('dl', { class: 'facts' },
      fact('설명', r.description),
      fact('접수 일시', `${r.receivedDate} ${r.receivedTime}`),
      fact('촬영 일시', r.takenDate && `${r.takenDate} ${r.takenTime}`),
      fact('발생 위치', r.address),
      fact('GPS 좌표', hasGps ? `${r.latitude}, ${r.longitude}` : null))),
    hasGps ? h('section', {}, h('h2', {}, '지도'), h('div', { class: 'map', id: 'map' }),
      h('a', { class: 'btn btn-block', target: '_blank', rel: 'noopener', href: `https://map.kakao.com/link/map/${r.receiptNo},${r.latitude},${r.longitude}` }, '카카오맵에서 열기')) : '',
    h('section', {}, h('button', { class: 'btn btn-danger btn-block', onclick: () => $('confirm').showModal() }, '신고 삭제')),
  );
  if (hasGps) showMap(r.latitude, r.longitude);
}

function showMap(lat, lng) {
  const { L } = window;
  if (!L) return $('map').replaceChildren(h('p', { class: 'empty' }, '지도를 불러오지 못했습니다.'));
  const map = L.map('map', { scrollWheelZoom: false }).setView([lat, lng], 16);
  map.attributionControl.setPrefix(false);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(map);
  L.marker([lat, lng], { alt: '발생 위치' }).addTo(map);
}

$('confirm-no').addEventListener('click', () => $('confirm').close());
$('confirm-yes').addEventListener('click', async () => {
  $('confirm-yes').disabled = true;
  try {
    await api(url, { method: 'DELETE' });
    location.replace(backUrl);
  } catch (err) {
    $('confirm').close();
    toast(err.message, true);
    $('confirm-yes').disabled = false;
  }
});

apiJson(url).then(render, (err) => $('report').replaceChildren(h('p', { class: 'empty' }, err.message)));
