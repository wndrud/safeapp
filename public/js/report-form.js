import exifr from '/vendor/exifr/full.esm.js';
import { ACCIDENT_TYPES, MAX_DESCRIPTION, MAX_PHOTO_MB, MAX_PHOTOS, MAX_TOTAL_MB } from './constants.js';
import { $, api, apiJson, h, isIos, NETWORK_ERROR, sendJson, showError } from './dom.js';
import { combineMeta, readPhotoMeta } from './photo-meta.js';

let photos = []; // { file, url, meta, view, tile }
let submissionKey = newKey();

// crypto.randomUUID는 HTTPS에서만 동작하므로 getRandomValues를 쓴다
function newKey() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
}

$('type').append(...ACCIDENT_TYPES.map((type) => h('option', { value: type }, type)));
$('type').addEventListener('change', () => { if ($('type').value) showError($('type-error')); });

/* ---------- 사진 ---------- */

for (const id of ['pick', 'add']) $(id).addEventListener('click', () => $('photo').click());
$('photo').addEventListener('change', (event) => {
  const files = [...event.target.files];
  event.target.value = ''; // 같은 사진을 다시 골라도 change가 발생하도록
  if (files.length) addPhotos(files);
});

function addPhotos(files) {
  const problems = new Set();
  for (const file of files) {
    const problem = checkFile(file);
    if (problem) problems.add(problem);
    else addPhoto(file);
  }
  showError($('photo-error'), [...problems].join(' '));
  refreshPhotos();
}

function checkFile(file) {
  const same = (p) => p.file.name === file.name && p.file.size === file.size && p.file.lastModified === file.lastModified;
  const isImage = file.type.startsWith('image/') || /\.(jpe?g|png|webp|hei[cf])$/i.test(file.name);
  const total = photos.reduce((sum, p) => sum + p.file.size, file.size);
  if (!isImage) return 'JPG, PNG, WEBP, HEIC 형식의 사진만 첨부할 수 있습니다.';
  if (photos.some(same)) return '이미 추가한 사진은 뺐습니다.';
  if (photos.length >= MAX_PHOTOS) return `사진은 최대 ${MAX_PHOTOS}장까지 첨부할 수 있습니다.`;
  if (file.size > MAX_PHOTO_MB * 1024 * 1024) return `사진 용량은 ${MAX_PHOTO_MB}MB 이하여야 합니다.`;
  if (total > MAX_TOTAL_MB * 1024 * 1024) return `사진을 모두 합쳐 ${MAX_TOTAL_MB}MB 이하여야 합니다.`;
  return null;
}

function addPhoto(file) {
  const photo = { file, url: URL.createObjectURL(file), meta: null, view: h('div', {}), tile: null };
  photo.tile = h('div', { class: 'photo-tile' }, photo.view,
    h('button', { type: 'button', onclick: () => { removePhoto(photo); showError($('photo-error')); (photos.length ? $('add') : $('pick')).focus(); } }));
  photo.tile.lastChild.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true"><path d="M5 5l14 14M19 5 5 19"/></svg>';
  photos.push(photo);
  $('add').before(photo.tile);
  showPreview(photo);
  readMeta(photo);
}

function removePhoto(photo) {
  if (!photos.includes(photo)) return;
  photos = photos.filter((p) => p !== photo);
  URL.revokeObjectURL(photo.url);
  photo.tile.remove();
  refreshPhotos();
}

function clearPhotos() {
  photos.forEach(removePhoto);
}

function refreshPhotos() {
  $('pick').hidden = photos.length > 0;
  $('photo-area').hidden = photos.length === 0;
  $('add').hidden = photos.length >= MAX_PHOTOS;
  $('photo-count').textContent = `사진 ${photos.length} / ${MAX_PHOTOS}장`;
  photos.forEach((p, i) => p.tile.lastChild.setAttribute('aria-label', `${i + 1}번째 사진 삭제`));
  refreshMeta();
}

async function readMeta(photo) {
  const bytes = new Uint8Array(await photo.file.arrayBuffer().catch(() => new ArrayBuffer(0)));
  if (!photos.includes(photo)) return;
  if (!bytes.length) return rejectPhoto(photo, '사진 파일을 읽을 수 없습니다. 다른 사진을 선택해 주세요.');
  photo.meta = await readPhotoMeta(exifr, bytes);
  refreshMeta();
}

function rejectPhoto(photo, message) {
  removePhoto(photo);
  showError($('photo-error'), message);
}

const addresses = new Map(); // 좌표별 주소. null = 확인 중, '' = 변환 실패

function refreshMeta() {
  if (!photos.length) return $('photo-info').replaceChildren();
  if (photos.some((p) => !p.meta)) {
    return $('photo-info').replaceChildren(h('p', { class: 'hint' }, '사진 정보를 확인하고 있습니다…'));
  }
  const meta = combineMeta(photos.map((p) => p.meta));
  const { latitude, longitude } = meta;
  const key = `${latitude},${longitude}`;
  if (latitude !== null && !addresses.has(key)) {
    addresses.set(key, null);
    apiJson('/api/geocode', sendJson('POST', { latitude, longitude })).catch(() => ({ address: null })).then(({ address }) => {
      addresses.set(key, address ?? '');
      refreshMeta();
    });
  }
  renderMeta(meta, addresses.get(key) ?? null);
}

const previewImage = (photo) => h('img', { src: photo.url, alt: '선택한 현장 사진' });

function showPreview(photo) {
  const img = previewImage(photo);
  img.addEventListener('error', async () => {
    if (!photos.includes(photo)) return;
    // HEIC를 표시하지 못하는 브라우저: 서버에서 JPEG로 바꿔 보여준다
    photo.view.replaceChildren(h('p', {}, '미리보기를 준비하고 있습니다…'));
    const body = new FormData();
    body.append('photo', photo.file);
    try {
      const blob = await (await api('/api/photo-preview', { method: 'POST', body })).blob();
      if (!photos.includes(photo)) return;
      URL.revokeObjectURL(photo.url);
      photo.url = URL.createObjectURL(blob);
      photo.view.replaceChildren(previewImage(photo));
    } catch (err) {
      if (!photos.includes(photo)) return;
      if (err.message === NETWORK_ERROR) return photo.view.replaceChildren(h('p', {}, '미리보기를 표시할 수 없습니다.'));
      rejectPhoto(photo, err.message);
    }
  }, { once: true });
  photo.view.replaceChildren(img);
}

// address: null = 아직 확인 중, '' = 변환 실패
function renderMeta(meta, address) {
  const fact = (label, value) => h('div', {}, h('dt', {}, label), h('dd', {}, value));
  const facts = [];
  const notices = [];

  if (meta.takenDate) facts.push(fact('촬영 일시', `${meta.takenDate} ${meta.takenTime}`));
  else notices.push(h('p', { class: 'notice' }, '사진의 촬영 날짜 및 시간을 확인할 수 없습니다.'));

  if (meta.latitude !== null) {
    const place = address === null ? '주소를 확인하고 있습니다…' : address || '주소로 바꾸지 못해 GPS 좌표로 접수됩니다.';
    facts.push(fact('촬영 위치', place), fact('GPS 좌표', `${meta.latitude}, ${meta.longitude}`));
  } else {
    notices.push(h('p', { class: 'notice' }, '사진에서 위치 정보를 확인할 수 없습니다. 아래 설명에 발생 위치를 함께 적어 주세요.'));
    // 촬영 날짜는 있는데 위치만 없으면 휴대폰이 전달 과정에서 위치를 뺐을 가능성이 있다
    if (meta.takenDate && isIos) {
      notices.push(h('p', { class: 'hint photo-hint' }, 'iPhone은 사진 선택 화면의 \'옵션\'에서 \'위치\'가 꺼져 있으면 위치 정보를 빼고 전달합니다. 켠 뒤 다시 선택해 보세요.'));
    }
  }
  if (notices.length) $('photo-help').open = true;
  $('photo-info').replaceChildren(...(facts.length ? [h('dl', { class: 'facts' }, facts)] : []),
    ...(facts.length && notices.length ? [h('div', { style: { height: '10px' } })] : []), ...notices);
}

/* ---------- 설명 ---------- */

$('description').addEventListener('input', () => {
  $('counter').textContent = `${$('description').value.length} / ${MAX_DESCRIPTION}자`;
  if ($('description').value.trim()) showError($('description-error'));
});

/* ---------- 접수 ---------- */

let sending = false;
$('form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (sending) return;
  const type = $('type').value;
  const description = $('description').value.trim();
  showError($('photo-error'), photos.length ? null : '현장 사진을 첨부해 주세요.');
  showError($('type-error'), type ? null : '사고 유형을 선택해 주세요.');
  showError($('description-error'), description ? null : '위험 상황에 대한 설명을 입력해 주세요.');
  showError($('submit-error'));
  const firstProblem = !photos.length ? 'step-photo' : !type ? 'step-type' : !description ? 'step-description' : null;
  if (firstProblem) return $(firstProblem).scrollIntoView({ block: 'center' });

  const body = new FormData();
  body.append('submissionKey', submissionKey);
  body.append('accidentType', type);
  body.append('description', description);
  photos.forEach((p) => body.append('photo', p.file));
  const uploadTimeout = 120_000 + 60_000 * (photos.length - 1);

  sending = true;
  $('submit').disabled = true;
  try {
    const { receiptNo } = await upload(body, uploadTimeout, (text) => { $('submit').textContent = text; });
    $('receipt-no').textContent = receiptNo;
    $('done').showModal();
  } catch (err) {
    // 입력 내용과 접수 키를 그대로 두므로 다시 눌러도 중복 접수되지 않는다
    showError($('submit-error'), err.message);
  } finally {
    sending = false;
    $('submit').disabled = false;
    $('submit').textContent = '안전 제보 접수하기';
  }
});

// 업로드 진행률이 필요해서 fetch 대신 XMLHttpRequest를 쓴다
function upload(body, timeout, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/reports');
    xhr.responseType = 'json';
    xhr.timeout = timeout;
    onProgress('접수하는 중…');
    xhr.upload.onprogress = (e) => {
      const percent = Math.round((e.loaded / e.total) * 100);
      onProgress(percent < 100 ? `사진 전송 중 ${percent}%` : '접수하는 중…');
    };
    xhr.onload = () => (xhr.status < 300 && xhr.response?.receiptNo
      ? resolve(xhr.response)
      : reject(new Error(xhr.response?.error ?? '접수하지 못했습니다. 잠시 후 다시 시도해 주세요.')));
    xhr.onerror = () => reject(new Error(NETWORK_ERROR));
    xhr.ontimeout = () => reject(new Error('전송 시간이 초과되었습니다. 다시 시도해 주세요.'));
    xhr.send(body);
  });
}

$('done-ok').addEventListener('click', () => $('done').close());
$('done').addEventListener('close', () => {
  $('form').reset();
  clearPhotos();
  $('counter').textContent = `0 / ${MAX_DESCRIPTION}자`;
  submissionKey = newKey();
  window.scrollTo(0, 0);
});
