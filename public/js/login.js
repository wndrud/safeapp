import { $, api, sendJson, showError } from './dom.js';

$('form').addEventListener('submit', async (event) => {
  event.preventDefault();
  showError($('error'));
  $('submit').disabled = true;
  try {
    await api('/api/admin/login', sendJson('POST', { username: $('username').value, password: $('password').value }));
    location.replace('/admin');
  } catch (err) {
    showError($('error'), err.message);
    $('submit').disabled = false;
  }
});
