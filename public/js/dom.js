export const $ = (id) => document.getElementById(id);

// 값은 항상 textContent/속성으로 넣으므로 신고 내용에 HTML이 있어도 실행되지 않는다
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'style') Object.assign(el.style, value);
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

export function showError(el, message) {
  el.textContent = message ?? '';
  el.hidden = !message;
}

export const NETWORK_ERROR = '서버에 연결할 수 없습니다. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.';

export async function api(url, options = {}) {
  let res;
  try {
    res = await fetch(url, options);
  } catch {
    throw new Error(NETWORK_ERROR);
  }
  if (res.ok) return res;
  if (res.status === 401 && location.pathname.startsWith('/admin') && !['/admin/login', '/admin/signup'].includes(location.pathname)) {
    location.replace('/admin/login');
  }
  const body = await res.json().catch(() => null);
  throw new Error(body?.error ?? '요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.');
}

export const apiJson = async (url, options) => (await api(url, options)).json();

export const sendJson = (method, body) => ({
  method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

let toastTimer;
export function toast(message, isError = false) {
  document.querySelector('.toast')?.remove();
  clearTimeout(toastTimer);
  const el = h('div', { class: `toast${isError ? ' is-error' : ''}`, role: 'status' }, message);
  document.body.append(el);
  toastTimer = setTimeout(() => el.remove(), 3500);
}

const ua = navigator.userAgent;
export const isAndroid = /Android/i.test(ua);
export const isIos = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
export const isInAppBrowser = /KAKAOTALK|NAVER\(inapp|Line\/|Instagram|FBAN|FBAV/i.test(ua);
