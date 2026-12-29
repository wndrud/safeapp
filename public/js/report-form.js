import exifr from '/vendor/exifr/full.esm.js';
import { ACCIDENT_TYPES, MAX_DESCRIPTION, MAX_PHOTO_MB } from './constants.js';
import { $, api, apiJson, h, isIos, NETWORK_ERROR, sendJson, showError } from './dom.js';
import { readPhotoMeta } from './photo-meta.js';

let photo = null;
let previewUrl = null;
let submissionKey = newKey();
let selection = 0; // 사진을 빠르게 바꿨을 때 이전 사진의 분석 결과를 버리기 위한 번호

// crypto.randomUUID는 HTTPS에서만 동작하므로 getRandomValues를 쓴다
function newKey() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
}

$('type').append(...ACCIDENT_TYPES.map((type) => h('option', { value: type }, type)));
$('type').addEventListener('change', () => { if ($('type').value) showError($('type-error')); });

/* ---------- 사진 ---------- */

for (const id of ['pick', 'change']) $(id).addEventListener('click', () => $('photo').click());
$('photo').addEventListener('change', (event) => {
  const [file] = event.target.files;
  event.target.value = ''; // 같은 사진을 다시 골라도 change가 발생하도록
  if (file) selectPhoto(file);
});
$('remove').addEventListener('click', () => { clearPhoto(); $('pick').focus(); });

function clearPhoto() {
  selection += 1;
  photo = null;
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = null;
  $('preview').replaceChildren();
  $('photo-info').replaceChildren();
  $('photo-area').hidden = true;
  $('pick').hidden = false;
}

async function selectPhoto(file) {
  const isImage = file.type.startsWith('image/') || /\.(jpe?g|png|webp|hei[cf])$/i.test(file.name);
  if (!isImage) return showError($('photo-error'), 'JPG, PNG, WEBP, HEIC 형식의 사진만 첨부할 수 있습니다.');
  if (file.size > MAX_PHOTO_MB * 1024 * 1024) return showError($('photo-error'), `사진 용량은 ${MAX_PHOTO_MB}MB 이하여야 합니다.`);

  clearPhoto();
  const current = selection;
  photo = file;
  showError($('photo-error'));
  $('pick').hidden = true;
  $('photo-area').hidden = false;
  $('photo-info').replaceChildren(h('p', { class: 'hint' }, '사진 정보를 확인하고 있습니다…'));
  showPreview(file, current);

  const bytes = new Uint8Array(await file.arrayBuffer().catch(() => new ArrayBuffer(0)));
  if (current !== selection) return;
  if (!bytes.length) {
    clearPhoto();
    return showError($('photo-error'), '사진 파일을 읽을 수 없습니다. 다른 사진을 선택해 주세요.');
  }
  const meta = await readPhotoMeta(exifr, bytes);
  if (current !== selection) return;
  renderMeta(meta, null);
  if (meta.latitude === null) return;

  const { address } = await apiJson('/api/geocode', sendJson('POST', { latitude: meta.latitude, longitude: meta.longitude }))
    .catch(() => ({ address: null }));
  if (current !== selection) return;
  renderMeta(meta, address ?? '');
}

function showPreview(file, current) {
  previewUrl = URL.createObjectURL(file);
  const img = h('img', { src: previewUrl, alt: '선택한 현장 사진' });
  img.addEventListener('error', async () => {
    // HEIC를 표시하지 못하는 브라우저: 서버에서 JPEG로 바꿔 보여준다
    $('preview').replaceChildren(h('p', {}, '미리보기를 준비하고 있습니다…'));
    const body = new FormData();
    body.append('photo', file);
    try {
      const blob = await (await api('/api/photo-preview', { method: 'POST', body })).blob();
      if (current !== selection) return;
      URL.revokeObjectURL(previewUrl);
      previewUrl = URL.createObjectURL(blob);
      $('preview').replaceChildren(h('img', { src: previewUrl, alt: '선택한 현장 사진' }));
    } catch (err) {
      if (current !== selection) return;
      if (err.message === NETWORK_ERROR) return $('preview').replaceChildren(h('p', {}, '미리보기를 표시할 수 없습니다.'));
      clearPhoto();
      showError($('photo-error'), err.message);
    }
  }, { once: true });
  $('preview').replaceChildren(img);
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
  showError($('photo-error'), photo ? null : '현장 사진을 첨부해 주세요.');
  showError($('type-error'), type ? null : '사고 유형을 선택해 주세요.');
  showError($('description-error'), description ? null : '위험 상황에 대한 설명을 입력해 주세요.');
  showError($('submit-error'));
  const firstProblem = !photo ? 'step-photo' : !type ? 'step-type' : !description ? 'step-description' : null;
  if (firstProblem) return $(firstProblem).scrollIntoView({ block: 'center' });

  const body = new FormData();
  body.append('submissionKey', submissionKey);
  body.append('accidentType', type);
  body.append('description', description);
  body.append('photo', photo);

  sending = true;
  $('submit').disabled = true;
  try {
    const { receiptNo } = await upload(body, (text) => { $('submit').textContent = text; });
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
function upload(body, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/reports');
    xhr.responseType = 'json';
    xhr.timeout = 120_000;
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
  clearPhoto();
  $('counter').textContent = `0 / ${MAX_DESCRIPTION}자`;
  submissionKey = newKey();
  window.scrollTo(0, 0);
});
