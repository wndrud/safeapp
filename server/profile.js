import { UserError } from './errors.js';

export function parseProfile(body) {
  const text = (name) => String(body?.[name] ?? '').replace(/\s+/g, ' ').trim();
  const profile = {
    division: text('division'), office: text('office'), department: text('department'),
    rank: text('rank'), employeeNo: text('employeeNo'), name: text('name'),
  };
  if (profile.division.length < 2 || profile.division.length > 40) throw new UserError(400, '본사·지역본부를 입력해 주세요.');
  // 안전재난부처럼 본부에 바로 속한 부서는 처·사업소가 없다
  if (profile.office.length > 40) throw new UserError(400, '처·사업소는 40자까지 입력할 수 있습니다.');
  if (profile.department.length < 2 || profile.department.length > 40) throw new UserError(400, '부서를 입력해 주세요.');
  if (profile.rank.length < 2 || profile.rank.length > 30) throw new UserError(400, '직급을 입력해 주세요.');
  if (!/^\d{4,12}$/.test(profile.employeeNo)) throw new UserError(400, '사번은 숫자 4~12자리로 입력해 주세요.');
  if (profile.name.length < 2 || profile.name.length > 30) throw new UserError(400, '이름을 입력해 주세요.');
  return profile;
}

export function listAdmins(db) {
  return db.prepare(`SELECT username, name, division, office, department, rank, employee_no AS employeeNo
    FROM admins ORDER BY id`).all();
}
