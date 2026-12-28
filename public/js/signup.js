import { $, api, apiJson, sendJson, showError } from './dom.js';

$('employee-no').addEventListener('input', () => {
  $('employee-no').value = $('employee-no').value.replace(/\D/g, '');
});

apiJson('/api/admin/signup').then(({ needsCode }) => {
  $('code-field').hidden = !needsCode;
  $('code').required = needsCode;
}, (err) => showError($('error'), err.message));

$('form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if ($('password').value !== $('again').value) return showError($('error'), '비밀번호가 서로 다릅니다.');
  showError($('error'));
  $('submit').disabled = true;
  try {
    await api('/api/admin/signup', sendJson('POST', {
      division: $('division').value,
      office: $('office').value,
      department: $('department').value,
      rank: $('rank').value,
      employeeNo: $('employee-no').value,
      name: $('name').value,
      username: $('username').value, password: $('password').value, code: $('code').value,
    }));
    location.replace('/admin');
  } catch (err) {
    showError($('error'), err.message);
    $('submit').disabled = false;
  }
});
