import { readFileSync } from 'node:fs';
import { RANKS } from '../public/js/constants.js';
import { UserError } from './errors.js';

const { divisions } = JSON.parse(readFileSync(new URL('../public/data/kepco-org.json', import.meta.url), 'utf8'));

export function parseProfile(body) {
  const text = (name) => String(body?.[name] ?? '').replace(/\s+/g, ' ').trim();
  const profile = {
    division: text('division'), office: text('office'), department: text('department'),
    rank: text('rank'), employeeNo: text('employeeNo'), name: text('name'),
  };
  const offices = divisions.find((d) => d.name === profile.division)?.offices;
  if (!offices?.some((o) => o.name === profile.office)) throw new UserError(400, '처·사업소를 선택해 주세요.');
  // 홈페이지에 없는 부서는 직접 입력할 수 있으므로 목록에 있는지는 따지지 않는다
  if (profile.department.length < 2 || profile.department.length > 40) throw new UserError(400, '부서를 선택하거나 입력해 주세요.');
  if (!RANKS.includes(profile.rank)) throw new UserError(400, '직급을 선택해 주세요.');
  if (!/^\d{4,12}$/.test(profile.employeeNo)) throw new UserError(400, '사번은 숫자 4~12자리로 입력해 주세요.');
  if (profile.name.length < 2 || profile.name.length > 30) throw new UserError(400, '이름을 입력해 주세요.');
  return profile;
}

export function listAdmins(db) {
  return db.prepare(`SELECT username, name, division, office, department, rank, employee_no AS employeeNo
    FROM admins ORDER BY id`).all();
}
