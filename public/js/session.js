import { $, api, apiJson, toast } from './dom.js';

// 신고 첫 화면의 오른쪽 위: 로그인한 관리자가 있으면 이름과 로그아웃을 보여준다
async function showSession() {
  const { name } = await apiJson('/api/session').catch(() => ({ name: null }));
  $('session-name').textContent = name ? `${name}님` : '';
  $('login-link').hidden = Boolean(name);
  $('session').hidden = !name;
}

$('logout').addEventListener('click', async () => {
  try {
    await api('/api/admin/logout', { method: 'POST' });
    sessionStorage.removeItem('dashboard');
    toast('로그아웃되었습니다.');
  } catch (err) {
    toast(err.message, true);
  }
  await showSession();
});

// 브라우저의 뒤로가기로 돌아오면 예전 화면이 그대로 나오므로 다시 확인한다
window.addEventListener('pageshow', (event) => { if (event.persisted) showSession(); });
showSession();
