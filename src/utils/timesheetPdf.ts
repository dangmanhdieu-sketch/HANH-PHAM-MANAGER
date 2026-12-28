import type { jsPDF } from 'jspdf';
import type { CellDef, RowInput, UserOptions } from 'jspdf-autotable';
import type { BangCongNgay, BangCongThang } from '../types';
import { todayKey } from './month';

type RGB = [number, number, number];
type AutoTable = (doc: jsPDF, options: UserOptions) => void;

const GOLD: RGB = [169, 125, 62];
const INK: RGB = [41, 37, 36];
const MUTED: RGB = [120, 113, 108];
const LINE: RGB = [228, 220, 208];
const SOFT: RGB = [252, 250, 247];
const GREEN: RGB = [21, 128, 61];
const AMBER: RGB = [180, 83, 9];
const RED: RGB = [190, 18, 60];

const WEEKDAYS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const MARGIN_X = 14;
const RIGHT = 210 - MARGIN_X;

const nfc = (value: unknown) => String(value ?? '').normalize('NFC').trim();
const num = (value: number) => value.toLocaleString('vi-VN', { maximumFractionDigits: 2 });
/** 8.75 -> "8g45" */
const hours = (value: number) => {
  const minutes = Math.round(value * 60);
  return `${Math.floor(minutes / 60)}g${String(minutes % 60).padStart(2, '0')}`;
};

const describeDay = (day: BangCongNgay, freelancer: boolean, today: string): { label: string; color: RGB } => {
  if (day.Loai === 'Chưa đến ngày') return { label: day.Ngay === today ? 'Hôm nay chưa chấm công' : '', color: MUTED };
  if (freelancer) return day.CheckIn ? { label: 'Có chấm công', color: GREEN } : { label: '', color: MUTED };
  if (day.Loai === 'Đủ công') {
    if (!day.CheckOut && day.Ngay === today) return { label: 'Đang trong ca', color: MUTED };
    if (day.KetQuaGiaiTrinh === 'Chấp nhận') return { label: 'Đủ công (đã duyệt giải trình)', color: GREEN };
    if (day.TrangThai === 'Đi trễ' || day.TrangThai === 'Về sớm') return { label: `Đủ công (${day.TrangThai.toLowerCase()})`, color: GREEN };
    return { label: day.Loai, color: GREEN };
  }
  if (day.Loai.startsWith('Vắng') || day.Loai.startsWith('Không công')) return { label: day.Loai, color: RED };
  if (day.Loai.startsWith('Nửa công') || day.Loai === 'Nghỉ không lương') return { label: day.Loai, color: AMBER };
  return { label: day.Loai, color: MUTED };
};

const drawSheet = (pdf: jsPDF, autoTable: AutoTable, font: string, sheet: BangCongThang, today: string) => {
  const text = (value: string, x: number, y: number, size: number, style: 'normal' | 'bold', color: RGB, align: 'left' | 'right' | 'center' = 'left') => {
    pdf.setFont(font, style);
    pdf.setFontSize(size);
    pdf.setTextColor(...color);
    pdf.text(nfc(value), x, y, { align });
  };

  pdf.setFillColor(...GOLD);
  pdf.rect(0, 0, 210, 3, 'F');
  text('HẠNH PHẠM LUXURY BRIDAL', MARGIN_X, 12, 9, 'bold', MUTED);
  text(`Số liệu đến ngày ${today.split('-').reverse().join('/')}`, RIGHT, 12, 8, 'normal', MUTED, 'right');
  text(`BẢNG CHẤM CÔNG THÁNG ${sheet.Thang}`, MARGIN_X, 20, 14, 'bold', GOLD);
  text(sheet.HoTen, MARGIN_X, 27, 12, 'bold', INK);
  text([sheet.NhanVienID, sheet.ChucVu].filter(Boolean).join('  ·  '), RIGHT, 27, 8.5, 'normal', MUTED, 'right');

  const cards: Array<[string, string, RGB]> = sheet.LaFreelancer
    ? [['Ngày đi làm', `${sheet.NgayDiLam} ngày`, INK], ['Tổng giờ làm', hours(sheet.SoGioLam), INK]]
    : [
        ['Ngày đi làm', `${sheet.NgayDiLam} ngày`, INK],
        ['Số công được tính', `${num(sheet.SoNgayCong)}/${sheet.NgayCongChuan}`, GREEN],
        ['Tổng giờ làm', hours(sheet.SoGioLam), INK],
        ['Vắng', `${sheet.NgayVang} ngày`, sheet.NgayVang ? RED : INK],
        ['Nghỉ có đơn', `${sheet.NgayNghiPhepCoLuong + sheet.NgayNghiKhongLuong} ngày`, INK],
      ];
  const gap = 2.5;
  const width = (RIGHT - MARGIN_X - gap * 4) / 5;
  cards.forEach(([label, value, color], index) => {
    const x = MARGIN_X + index * (width + gap);
    pdf.setFillColor(...SOFT);
    pdf.setDrawColor(...LINE);
    pdf.setLineWidth(0.2);
    pdf.roundedRect(x, 31, width, 13, 1.5, 1.5, 'FD');
    text(label, x + 3, 35.5, 7, 'normal', MUTED);
    text(value, x + 3, 41, 10.5, 'bold', color);
  });

  const summary = sheet.LaFreelancer ? '' : [
    `Đi trễ ${sheet.SoLanTre} lần`,
    `quên check-out ${sheet.SoLanThieuCheckOut} lần`,
    sheet.NgayDuocMien ? `được miễn trừ ${sheet.NgayDuocMien} ngày nghỉ` : '',
    `${sheet.ThangDaKetThuc ? 'số ngày bị trừ' : 'tạm tính đến nay bị trừ'}: ${num(sheet.SoNgayBiTru)}`,
  ].filter(Boolean).join('  ·  ');
  if (summary) text(summary, MARGIN_X, 49, 8, 'normal', INK);

  const days = sheet.LaFreelancer ? sheet.ChiTiet.filter((day) => day.CheckIn) : sheet.ChiTiet;
  const body: RowInput[] = days.map((day) => {
    const [year, month, date] = day.Ngay.split('-').map(Number);
    const weekday = new Date(Date.UTC(year, month - 1, date)).getUTCDay();
    const { label, color } = describeDay(day, sheet.LaFreelancer, today);
    const notes = [
      // Giờ trễ đã có ở cột Kết quả, bỏ câu quy định app tự thêm vào ghi chú.
      nfc(day.GhiChu).split(' | ').filter((part) => !/^(Check-in sau (09:30|13:00):|Đi trễ: ghi nhận lý do)/.test(part)).join(' | '),
      day.KetQuaGiaiTrinh ? `Admin: ${day.KetQuaGiaiTrinh.toLowerCase()}` : '',
      day.GhiChuDuyet ? `Phản hồi: ${day.GhiChuDuyet}` : '',
    ].filter(Boolean).join(' | ');
    const missingOut = !!day.CheckIn && !day.CheckOut && day.Ngay < today;
    const cells: CellDef[] = [
      { content: `${WEEKDAYS[weekday]}  ${String(date).padStart(2, '0')}/${String(month).padStart(2, '0')}`, styles: weekday === 0 ? { textColor: GOLD, fontStyle: 'bold' } : {} },
      { content: day.CheckIn?.slice(0, 5) || '–', styles: { fontStyle: day.CheckIn ? 'bold' : 'normal' } },
      { content: day.CheckOut?.slice(0, 5) || (missingOut ? 'thiếu' : '–'), styles: { fontStyle: day.CheckOut ? 'bold' : 'normal', textColor: missingOut ? AMBER : INK } },
      { content: day.SoGioLam ? hours(day.SoGioLam) : '–' },
      { content: sheet.LaFreelancer || day.Loai === 'Chưa đến ngày' ? '' : num(day.Cong) },
      { content: nfc(label), styles: { textColor: color } },
      { content: nfc(notes), styles: { textColor: MUTED, fontSize: 7 } },
    ];
    return cells;
  });

  if (!body.length) body.push([{ content: 'Không có ngày chấm công trong tháng', colSpan: 7, styles: { halign: 'center', textColor: MUTED } }]);

  autoTable(pdf, {
    startY: summary ? 52 : 48,
    margin: { left: MARGIN_X, right: MARGIN_X, top: 14, bottom: 14 },
    theme: 'grid',
    head: [['Ngày', 'Giờ vào', 'Giờ ra', 'Số giờ', sheet.LaFreelancer ? '' : 'Công', 'Kết quả', 'Ghi chú']],
    body,
    styles: { font, fontSize: 8, cellPadding: { top: 1.05, bottom: 1.05, left: 1.8, right: 1.8 }, textColor: INK, lineColor: LINE, lineWidth: 0.15, valign: 'middle', overflow: 'linebreak' },
    headStyles: { font, fontStyle: 'bold', fillColor: GOLD, textColor: 255 },
    alternateRowStyles: { fillColor: SOFT },
    columnStyles: {
      0: { cellWidth: 20 },
      1: { cellWidth: 16, halign: 'center' },
      2: { cellWidth: 16, halign: 'center' },
      3: { cellWidth: 16, halign: 'center' },
      4: { cellWidth: 12, halign: 'center' },
      5: { cellWidth: 50 },
      6: { cellWidth: 'auto' },
    },
    rowPageBreak: 'avoid',
  });

  let y = (pdf as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 6;
  if (y > 297 - 32) {
    pdf.addPage();
    y = 18;
  }
  text('Thấy ngày nào sai giờ hoặc thiếu công, nhân viên báo quản lý trước khi chốt lương.', MARGIN_X, y, 8, 'normal', MUTED);
  text('Nhân viên xác nhận', 55, y + 8, 9, 'bold', INK, 'center');
  text('Quản lý', 155, y + 8, 9, 'bold', INK, 'center');
};

/** Vẽ bảng công vào tài liệu, mỗi nhân viên bắt đầu ở một trang mới. */
export const buildTimesheetPdf = (pdf: jsPDF, autoTable: AutoTable, font: string, sheets: BangCongThang[], today: string = todayKey()) => {
  sheets.forEach((sheet, index) => {
    if (index) pdf.addPage();
    drawSheet(pdf, autoTable, font, sheet, today);
  });
};

/** Tên tệp không dấu để mọi điện thoại và trình duyệt lưu đúng tên. */
const fileSafe = (value: string) =>
  value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** Tải PDF bảng chấm công chi tiết của một hoặc nhiều nhân viên trong cùng tháng. */
export const downloadTimesheetPdf = async (sheets: BangCongThang[]): Promise<void> => {
  const [{ jsPDF }, { default: autoTable }, { registerVietnameseFont }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
    import('./pdfFont'),
  ]);
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const font = await registerVietnameseFont(pdf);
  buildTimesheetPdf(pdf, autoTable, font, sheets);
  const name = sheets.length === 1 ? fileSafe(sheets[0].HoTen) || sheets[0].NhanVienID : 'tat-ca-nhan-vien';
  pdf.save(`Bang-cham-cong-${name}-${sheets[0].Thang.replace('/', '-')}.pdf`);
};
