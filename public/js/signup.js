import { RANKS } from './constants.js';
import { $, api, apiJson, h, sendJson, showError } from './dom.js';

const CUSTOM = '__custom__';
let divisions = [];
const option = (value, label = value) => h('option', { value }, label);
const fill = (id, placeholder, options) => {
  $(id).replaceChildren(option('', placeholder), ...options);
  $(id).disabled = !options.length;
};

$('rank').append(...RANKS.map((rank) => option(rank)));
apiJson('/data/kepco-org.json').then((org) => {
  divisions = org.divisions;
  $('division').append(...divisions.map((d) => option(d.name)));
}, (err) => showError($('error'), err.message));

const offices = () => divisions.find((d) => d.name === $('division').value)?.offices ?? [];

$('division').addEventListener('change', () => {
  fill('office', offices().length ? '선택하세요' : '본사·지역본부를 먼저 선택하세요', offices().map((o) => option(o.name)));
  $('office').dispatchEvent(new Event('change'));
});
$('office').addEventListener('change', () => {
  const office = offices().find((o) => o.name === $('office').value);
  fill('department', office ? '선택하세요' : '처·사업소를 먼저 선택하세요',
    office ? [...office.departments.map((d) => option(d)), option(CUSTOM, '목록에 없음 (직접 입력)')] : []);
  if (office && !office.departments.length) $('department').value = CUSTOM;
  $('department').dispatchEvent(new Event('change'));
});
$('department').addEventListener('change', () => {
  const custom = $('department').value === CUSTOM;
  $('department-text').hidden = !custom;
  $('department-text').required = custom;
});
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
      department: $('department').value === CUSTOM ? $('department-text').value : $('department').value,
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
