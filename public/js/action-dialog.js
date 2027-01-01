// '처리 완료'로 바꿀 때 조치 내용과 조치 후 사진을 입력하는 창
import { MAX_ACTION, MAX_PHOTOS } from './constants.js';
import { $, api, h, showError } from './dom.js';
import { checkPhoto, photoTile, showPreview } from './photo-tiles.js';

let target = null; // { url, onSaved }
let saved = []; // 서버에 이미 있는 사진 번호
let added = []; // 새로 고른 사진 { file, url, view }

export function openActionDialog(report, url, onSaved) {
  target = { url, onSaved };
  saved = [...(report.action?.photos ?? [])];
  clearAdded();
  $('action-text').value = report.action?.content ?? '';
  $('action-save').textContent = report.status === '처리 완료' ? '저장하기' : '처리 완료하기';
  showError($('action-error'));
  refresh();
  count();
  $('action-dialog').showModal();
}

function clearAdded() {
  added.forEach((p) => URL.revokeObjectURL(p.url));
  added = [];
}

function refresh() {
  const savedTiles = saved.map((id) => photoTile(
    h('img', { src: `${target.url}/action-photos/${id}/thumb`, alt: '저장된 조치 사진' }),
    () => { saved = saved.filter((s) => s !== id); refresh(); },
  ));
  const addedTiles = added.map((p) => photoTile(p.view, () => remove(p)));
  $('action-photos').replaceChildren(...savedTiles, ...addedTiles, $('action-add'));
  $('action-add').hidden = saved.length + added.length >= MAX_PHOTOS;
}

function remove(photo) {
  URL.revokeObjectURL(photo.url);
  added = added.filter((p) => p !== photo);
  refresh();
}

function count() {
  $('action-counter').textContent = `${$('action-text').value.length} / ${MAX_ACTION}자`;
}

$('action-text').addEventListener('input', count);
$('action-add').addEventListener('click', () => $('action-file').click());
$('action-file').addEventListener('change', (event) => {
  const files = [...event.target.files];
  event.target.value = '';
  const problems = new Set();
  for (const file of files) {
    const problem = checkPhoto(file, added.map((p) => p.file), saved.length);
    if (problem) { problems.add(problem); continue; }
    const photo = { file, url: URL.createObjectURL(file), view: h('div', {}) };
    added.push(photo);
    showPreview(photo, () => added.includes(photo), (message) => { remove(photo); showError($('action-error'), message); });
  }
  refresh();
  showError($('action-error'), [...problems].join(' '));
});

$('action-cancel').addEventListener('click', () => $('action-dialog').close());
$('action-dialog').addEventListener('close', clearAdded);
$('action-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const content = $('action-text').value.trim();
  showError($('action-error'), content ? null : '어떻게 처리했는지 입력해 주세요.');
  if (!content) return $('action-text').focus();

  const { url, onSaved } = target;
  const body = new FormData();
  body.append('content', content);
  body.append('keep', saved.join(','));
  added.forEach((p) => body.append('photo', p.file));
  const label = $('action-save').textContent;
  $('action-save').disabled = true;
  $('action-save').textContent = '저장하는 중…';
  try {
    const report = await (await api(`${url}/action`, { method: 'PUT', body })).json();
    $('action-dialog').close();
    onSaved(report);
  } catch (err) {
    $('action-save').textContent = label;
    showError($('action-error'), err.message); // 입력한 내용은 그대로 둔다
  } finally {
    $('action-save').disabled = false;
  }
});
