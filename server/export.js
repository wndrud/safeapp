import ExcelJS from 'exceljs';
import { APP_NAME } from '../public/js/constants.js';

const NONE = '정보 없음';
const DATE = 'yyyy-mm-dd';
const TIME = 'hh:mm:ss';

// 날짜·시간은 엑셀에서 정렬·필터·계산이 되도록 문자열이 아닌 실제 날짜 값으로 넣는다
const toDate = (date) => (date ? new Date(`${date}T00:00:00Z`) : NONE);
const toTime = (time) => {
  if (!time) return NONE;
  const [h, m, s] = time.split(':').map(Number);
  return (h * 3600 + m * 60 + s) / 86400;
};

const COLUMNS = [
  { header: '신고 접수 번호', width: 20, value: (r) => r.receiptNo },
  { header: '사고 유형', width: 24, value: (r) => r.accidentType },
  { header: '신고 내용', width: 50, value: (r) => r.description },
  { header: '사진 촬영 날짜', width: 16, format: DATE, value: (r) => toDate(r.takenDate) },
  { header: '사진 촬영 시간', width: 16, format: TIME, value: (r) => toTime(r.takenTime) },
  { header: '사고 발생 위치', width: 42, value: (r) => r.address ?? NONE },
  { header: 'GPS 위도', width: 14, format: '0.000000', value: (r) => r.latitude ?? NONE },
  { header: 'GPS 경도', width: 14, format: '0.000000', value: (r) => r.longitude ?? NONE },
  { header: '신고 접수 날짜', width: 16, format: DATE, value: (r) => toDate(r.receivedDate) },
  { header: '신고 접수 시간', width: 16, format: TIME, value: (r) => toTime(r.receivedTime) },
  { header: '처리 상태', width: 13, value: (r) => r.status },
  { header: '조치 내용', width: 50, value: (r) => r.action?.content ?? NONE },
  { header: '조치 날짜', width: 16, format: DATE, value: (r) => toDate(r.action?.date) },
  { header: '조치 시간', width: 16, format: TIME, value: (r) => toTime(r.action?.time) },
  { header: '처리한 관리자', width: 16, value: (r) => r.action?.by ?? NONE },
  { header: '조치 후 사진 수', width: 16, value: (r) => r.action?.photoCount ?? 0 },
];
const WRAPPED = ['신고 내용', '사고 발생 위치', '조치 내용'];

export async function buildWorkbook(reports) {
  const book = new ExcelJS.Workbook();
  book.creator = APP_NAME;
  const sheet = book.addWorksheet('신고 내역', {
    views: [{ state: 'frozen', ySplit: 1 }],
    pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: '1:1' },
  });
  sheet.columns = COLUMNS.map(({ header, width, format }) => ({
    header,
    width,
    style: {
      ...(format && { numFmt: format }),
      alignment: {
        vertical: 'top',
        wrapText: WRAPPED.includes(header),
        horizontal: WRAPPED.includes(header) || header === '사고 유형' ? 'left' : 'center',
      },
    },
  }));
  for (const report of reports) sheet.addRow(COLUMNS.map((c) => c.value(report)));

  const head = sheet.getRow(1);
  head.height = 24;
  head.eachCell((cell) => {
    cell.numFmt = 'General';
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF16325C' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
  });
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: reports.length + 1, column: COLUMNS.length } };
  return Buffer.from(await book.xlsx.writeBuffer());
}
