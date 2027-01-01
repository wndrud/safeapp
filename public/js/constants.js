// 서버와 브라우저가 함께 사용하는 값
export const APP_NAME = '안전신문고';

export const ACCIDENT_TYPES = [
  '추락 및 낙상 위험',
  '화재 및 폭발 위험',
  '전기 및 감전 위험',
  '시설물 파손',
  '작업장 정리정돈 불량',
  '안전장비 미착용',
  '유해물질 및 환경 위험',
  '기타 안전 위험',
];

export const STATUSES = ['접수 대기', '확인 중', '처리 완료', '반려'];

export const MAX_DESCRIPTION = 500;
export const MAX_ACTION = 500;
export const MAX_PHOTOS = 5;
export const MAX_PHOTO_MB = 25;
export const MAX_TOTAL_MB = 80; // 사진을 모두 합친 용량
