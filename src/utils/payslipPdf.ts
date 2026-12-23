import type { Luong } from '../types';
import { payslipLines, payslipStatus, workdaysLabel } from './payslip';

type RGB = [number, number, number];
const GOLD: RGB = [169, 125, 62];
const INK: RGB = [41, 37, 36];
const MUTED: RGB = [120, 113, 108];

const signed = (value: number) => `${value < 0 ? '−' : ''}${Math.abs(value).toLocaleString('vi-VN')} đ`;

/** Mẫu PDF phiếu lương duy nhất, dùng cho cả admin và nhân viên. */
export const downloadPayslipPdf = async (l: Luong): Promise<void> => {
  const [{ jsPDF }, { default: autoTable }, { registerVietnameseFont }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
    import('./pdfFont'),
  ]);
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const font = await registerVietnameseFont(pdf);
  const text = (value: string, x: number, y: number, size: number, style: 'normal' | 'bold', color: RGB, align: 'left' | 'right' = 'left') => {
    pdf.setFont(font, style);
    pdf.setFontSize(size);
    pdf.setTextColor(...color);
    pdf.text(value.normalize('NFC'), x, y, { align });
  };

  pdf.setFillColor(...GOLD);
  pdf.rect(0, 0, 210, 3, 'F');
  text('HẠNH PHẠM LUXURY BRIDAL', 15, 16, 13, 'bold', INK);
  text('321 Lê Quý Đôn, Tân Xuân, Bình Phước, Đồng Nai', 15, 21.5, 8, 'normal', MUTED);
  text(`PHIẾU LƯƠNG THÁNG ${l.Thang}`, 15, 33, 15, 'bold', GOLD);
  text(payslipStatus(l), 195, 33, 10, 'bold', INK, 'right');
  text(l.HoTen, 15, 43, 12, 'bold', INK);
  text(`${l.NhanVienID}  ·  ${workdaysLabel(l)}  ·  ${l.SoGioLam} giờ`, 15, 48.5, 9, 'normal', MUTED);

  autoTable(pdf, {
    startY: 54,
    margin: { left: 15, right: 15 },
    theme: 'grid',
    head: [['Khoản', { content: 'Số tiền', styles: { halign: 'right' } }]],
    body: payslipLines(l).map((line) => [
      (line.note ? `${line.label}\n${line.note}` : line.label).normalize('NFC'),
      signed(line.amount),
    ]),
    foot: [['THỰC LÃNH', { content: signed(l.ThucLanh), styles: { halign: 'right' } }]],
    styles: { font, fontSize: 9.5, cellPadding: 2.6, textColor: INK, lineColor: [231, 223, 213], lineWidth: 0.15, valign: 'middle' },
    headStyles: { font, fontStyle: 'bold', fillColor: GOLD, textColor: 255 },
    footStyles: { font, fontStyle: 'bold', fontSize: 12, fillColor: INK, textColor: 255 },
    columnStyles: { 1: { halign: 'right', cellWidth: 45 } },
  });

  let y = (pdf as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 7;
  const note = (value: string) => {
    pdf.setFont(font, 'normal');
    pdf.setFontSize(9);
    const lines = pdf.splitTextToSize(value.normalize('NFC'), 180) as string[];
    pdf.setTextColor(...MUTED);
    pdf.text(lines, 15, y);
    y += lines.length * 4.6 + 1.5;
  };
  if (Number(l.NoChuyenSau) > 0) note(`Còn ${signed(Number(l.NoChuyenSau))} chưa trừ hết, chuyển sang tháng sau.`);
  if (l.GhiChu) note(`Ghi chú: ${l.GhiChu}`);
  if (l.NgayThanhToan) note(`Đã trả ngày ${new Date(l.NgayThanhToan).toLocaleDateString('vi-VN')}.`);

  const name = String(l.HoTen || 'NhanVien').replace(/[\\/:*?"<>|\s]+/g, '-').trim();
  pdf.save(`Phieu-luong-${name}-${l.Thang.replace('/', '-')}.pdf`);
};
