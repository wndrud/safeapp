// 신고 화면과 조치 입력 창이 함께 쓰는 사진 고르기 부품
import { MAX_PHOTO_MB, MAX_PHOTOS, MAX_TOTAL_MB } from './constants.js';
import { api, h, NETWORK_ERROR } from './dom.js';

// 넣을 수 없는 사진이면 이유를, 괜찮으면 null을 돌려준다. saved는 서버에 이미 있는 사진 수
export function checkPhoto(file, files, saved = 0) {
  const same = (f) => f.name === file.name && f.size === file.size && f.lastModified === file.lastModified;
  const isImage = file.type.startsWith('image/') || /\.(jpe?g|png|webp|hei[cf])$/i.test(file.name);
  const total = files.reduce((sum, f) => sum + f.size, file.size);
  if (!isImage) return 'JPG, PNG, WEBP, HEIC 형식의 사진만 첨부할 수 있습니다.';
  if (files.some(same)) return '이미 추가한 사진은 뺐습니다.';
  if (files.length + saved >= MAX_PHOTOS) return `사진은 최대 ${MAX_PHOTOS}장까지 첨부할 수 있습니다.`;
  if (file.size > MAX_PHOTO_MB * 1024 * 1024) return `사진 용량은 ${MAX_PHOTO_MB}MB 이하여야 합니다.`;
  if (total > MAX_TOTAL_MB * 1024 * 1024) return `사진을 모두 합쳐 ${MAX_TOTAL_MB}MB 이하여야 합니다.`;
  return null;
}

export function photoTile(view, onRemove) {
  const remove = h('button', { type: 'button', 'aria-label': '사진 삭제', onclick: onRemove });
  remove.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true"><path d="M5 5l14 14M19 5 5 19"/></svg>';
  return h('div', { class: 'photo-tile' }, view, remove);
}

// photo: { file, url, view }. isActive는 그사이 사진을 뺐는지 확인하고, reject는 읽을 수 없는 사진을 뺀다
export function showPreview(photo, isActive, reject) {
  const image = () => h('img', { src: photo.url, alt: '선택한 사진' });
  const img = image();
  img.addEventListener('error', async () => {
    if (!isActive()) return;
    // HEIC를 표시하지 못하는 브라우저: 서버에서 JPEG로 바꿔 보여준다
    photo.view.replaceChildren(h('p', {}, '미리보기를 준비하고 있습니다…'));
    const body = new FormData();
    body.append('photo', photo.file);
    try {
      const blob = await (await api('/api/photo-preview', { method: 'POST', body })).blob();
      if (!isActive()) return;
      URL.revokeObjectURL(photo.url);
      photo.url = URL.createObjectURL(blob);
      photo.view.replaceChildren(image());
    } catch (err) {
      if (!isActive()) return;
      if (err.message === NETWORK_ERROR) return photo.view.replaceChildren(h('p', {}, '미리보기를 표시할 수 없습니다.'));
      reject(err.message);
    }
  }, { once: true });
  photo.view.replaceChildren(img);
}
