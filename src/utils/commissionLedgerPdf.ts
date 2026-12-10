import type { jsPDF } from 'jspdf';
import type { CellDef, RowInput, UserOptions } from 'jspdf-autotable';
import type { HoaHong, Luong, TamUng } from '../types';

type RGB = [number, number, number];
type AutoTable = (doc: jsPDF, options: UserOptions) => void;

export interface CommissionLedgerPdfInput {
  pdf: jsPDF;
  autoTable: AutoTable;
  fontName: string;
  periodLabel: string;
  /** Tên nhân viên khi xuất cho một người; bỏ trống = toàn bộ nhân viên. */
  staffName?: string;
  commissions: HoaHong[];
  advances: TamUng[];
  payrolls: Luong[];
  exportedAt?: Date;
}

const GOLD: RGB = [169, 125, 62];
const GOLD_SOFT: RGB = [246, 239, 227];
const INK: RGB = [41, 37, 36];
const MUTED: RGB = [120, 113, 108];
const LINE: RGB = [228, 220, 208];
const ZEBRA: RGB = [252, 250, 247];
const STATUS_COLORS: Record<string, RGB> = {
  'Đã duyệt': [21, 128, 61],
  'Đã thanh toán': [21, 128, 61],
  'Chờ duyệt': [180, 83, 9],
  'Từ chối': [190, 18, 60],
};

const PAGE_W = 210;
const PAGE_H = 297;
const MARGIN_X = 14;
const CONTENT_W = PAGE_W - MARGIN_X * 2;
const MARGIN_TOP = 16;
const MARGIN_BOTTOM = 18;

const nfc = (value: unknown) => String(value ?? '').normalize('NFC').trim();
const amount = (value: unknown) => Number(value || 0);
const money = (value: unknown) => amount(value).toLocaleString('vi-VN') + ' đ';
const pad = (n: number) => String(n).padStart(2, '0');
const formatDate = (value: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value || '');
  return match ? `${match[3]}/${match[2]}/${match[1]}` : nfc(value);
};
const formatDateTime = (date: Date) =>
  `${pad(date.getHours())}:${pad(date.getMinutes())} ${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}`;
const byName = (a: string, b: string) => a.localeCompare(b, 'vi', { sensitivity: 'base' });
/** Bỏ tiền tố "[Tiền Show] " vì loại khoản đã có cột riêng. */
const stripTypePrefix = (text: string) => text.replace(/^\s*\[[^\]]*\]\s*[-–:]?\s*/, '');

const statusCell = (status: string): CellDef => ({
  content: status || 'Chờ duyệt',
  styles: { textColor: STATUS_COLORS[status || 'Chờ duyệt'] ?? INK, fontStyle: 'bold' },
});

interface StaffGroup<T> {
  key: string;
  name: string;
  items: T[];
}

const groupByStaff = <T extends { NhanVienID: string; HoTen: string; Ngay?: string }>(items: T[]): StaffGroup<T>[] => {
  const groups = new Map<string, StaffGroup<T>>();
  for (const item of items) {
    const key = item.NhanVienID || nfc(item.HoTen) || '?';
    if (!groups.has(key)) groups.set(key, { key, name: nfc(item.HoTen) || 'Không rõ tên', items: [] });
    groups.get(key)!.items.push(item);
  }
  return Array.from(groups.values())
    .map((group) => ({
      ...group,
      items: [...group.items].sort((a, b) => String(a.Ngay || '').localeCompare(String(b.Ngay || ''))),
    }))
    .sort((a, b) => byName(a.name, b.name));
};

const sumBy = <T>(items: T[], pick: (item: T) => unknown, filter: (item: T) => boolean = () => true) =>
  items.filter(filter).reduce((sum, item) => sum + amount(pick(item)), 0);

export const buildCommissionLedgerPdf = ({
  pdf,
  autoTable,
  fontName,
  periodLabel,
  staffName,
  commissions,
  advances,
  payrolls,
  exportedAt = new Date(),
}: CommissionLedgerPdfInput) => {
  const lastY = () => (pdf as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;
  const setText = (size: number, style: 'normal' | 'bold' = 'normal', color: RGB = INK) => {
    pdf.setFont(fontName, style);
    pdf.setFontSize(size);
    pdf.setTextColor(...color);
  };

  const isApproved = (s?: string) => s === 'Đã duyệt';
  const isPending = (s?: string) => !s || s === 'Chờ duyệt';

  const commissionGroups = groupByStaff(commissions);
  const advanceGroups = groupByStaff(advances);

  // ---------- Header ----------
  pdf.setFillColor(...GOLD);
  pdf.rect(0, 0, PAGE_W, 3, 'F');
  let y = 14;
  setText(15, 'bold');
  pdf.text('HẠNH PHẠM LUXURY BRIDAL', MARGIN_X, y);
  setText(8, 'normal', MUTED);
  pdf.text('Xuất lúc ' + formatDateTime(exportedAt), PAGE_W - MARGIN_X, y, { align: 'right' });
  y += 8;
  setText(12, 'bold', GOLD);
  pdf.text('SỔ ĐỐI CHIẾU HOA HỒNG & TẠM ỨNG', MARGIN_X, y);
  y += 6;
  const staffCount = new Set([...commissions, ...advances].map((item) => item.NhanVienID)).size;
  setText(9.5, 'normal', INK);
  pdf.text(
    'Kỳ ' + nfc(periodLabel) + '   ·   ' + (staffName ? 'Nhân viên: ' + nfc(staffName) : `Toàn bộ nhân viên (${staffCount} người)`),
    MARGIN_X,
    y,
  );
  y += 4;
  pdf.setDrawColor(...LINE);
  pdf.setLineWidth(0.3);
  pdf.line(MARGIN_X, y, PAGE_W - MARGIN_X, y);
  y += 5;

  // ---------- Thẻ tổng quan ----------
  const approvedCommission = sumBy(commissions, (i) => i.SoTienHoaHong, (i) => isApproved(i.TrangThai));
  const pendingCommission = sumBy(commissions, (i) => i.SoTienHoaHong, (i) => isPending(i.TrangThai));
  const approvedAdvance = sumBy(advances, (i) => i.SoTien, (i) => isApproved(i.TrangThai));
  const pendingAdvance = sumBy(advances, (i) => i.SoTien, (i) => isPending(i.TrangThai));
  const cards: Array<{ label: string; value: string; accent: RGB }> = [
    { label: 'Hoa hồng / show đã duyệt', value: money(approvedCommission), accent: STATUS_COLORS['Đã duyệt'] },
    { label: 'Hoa hồng / show chờ duyệt', value: money(pendingCommission), accent: STATUS_COLORS['Chờ duyệt'] },
    { label: 'Tạm ứng đã duyệt', value: money(approvedAdvance), accent: GOLD },
    { label: 'Còn lại sau tạm ứng', value: money(approvedCommission - approvedAdvance), accent: INK },
  ];
  const gap = 3;
  const cardW = (CONTENT_W - gap * (cards.length - 1)) / cards.length;
  const cardH = 17;
  cards.forEach((card, index) => {
    const x = MARGIN_X + index * (cardW + gap);
    pdf.setFillColor(...ZEBRA);
    pdf.setDrawColor(...LINE);
    pdf.roundedRect(x, y, cardW, cardH, 1.5, 1.5, 'FD');
    pdf.setFillColor(...card.accent);
    pdf.rect(x, y + 2, 0.9, cardH - 4, 'F');
    setText(7.5, 'normal', MUTED);
    pdf.text(card.label, x + 3.5, y + 6);
    setText(11, 'bold', card.accent);
    pdf.text(card.value, x + 3.5, y + 12.5);
  });
  y += cardH + 2;
  if (pendingAdvance > 0) {
    setText(7.5, 'normal', MUTED);
    pdf.text('Tạm ứng đang chờ duyệt: ' + money(pendingAdvance) + ' (chưa trừ vào số còn lại).', MARGIN_X, y + 3);
    y += 4;
  }
  y += 6;

  const baseTable: Partial<UserOptions> = {
    theme: 'grid',
    margin: { left: MARGIN_X, right: MARGIN_X, top: MARGIN_TOP, bottom: MARGIN_BOTTOM },
    styles: {
      font: fontName,
      fontSize: 8.5,
      cellPadding: { top: 1.8, bottom: 1.8, left: 2, right: 2 },
      textColor: INK,
      lineColor: LINE,
      lineWidth: 0.15,
      valign: 'middle',
      overflow: 'linebreak',
    },
    headStyles: { font: fontName, fillColor: GOLD, textColor: 255, fontStyle: 'bold', fontSize: 8.5, overflow: 'visible' },
    footStyles: { font: fontName, fillColor: INK, textColor: 255, fontStyle: 'bold', fontSize: 8.5 },
    rowPageBreak: 'avoid',
    showHead: 'everyPage',
  };

  const sectionTitle = (title: string, note?: string) => {
    if (y > PAGE_H - MARGIN_BOTTOM - 30) {
      pdf.addPage();
      y = MARGIN_TOP + 2;
    }
    setText(11, 'bold', INK);
    pdf.text(title, MARGIN_X, y);
    if (note) {
      setText(7.5, 'normal', MUTED);
      pdf.text(note, PAGE_W - MARGIN_X, y, { align: 'right' });
    }
    y += 3;
  };

  const groupHeader = (label: string, colSpan: number): RowInput => [
    { content: label, colSpan, styles: { fillColor: GOLD_SOFT, fontStyle: 'bold', textColor: INK, fontSize: 9 } },
  ];
  const subtotalRow = (label: string, value: number, labelSpan: number, trailing: number, color: RGB = INK): RowInput => [
    { content: label, colSpan: labelSpan, styles: { halign: 'right', fontStyle: 'bold', textColor: color } },
    { content: money(value), styles: { halign: 'right', fontStyle: 'bold', textColor: color } },
    ...(trailing ? [{ content: '', colSpan: trailing }] : []),
  ];
  const emptyRow = (text: string, colSpan: number): RowInput => [
    { content: text, colSpan, styles: { halign: 'center', textColor: MUTED } },
  ];

  // ---------- 1. Tổng hợp theo nhân viên ----------
  if (!staffName) {
    sectionTitle('1. Tổng hợp theo nhân viên', 'Sắp xếp theo tên · Còn lại = Đã duyệt − Tạm ứng đã duyệt');
    const staffKeys = new Map<string, string>();
    [...commissions, ...advances].forEach((item) => {
      if (!staffKeys.has(item.NhanVienID)) staffKeys.set(item.NhanVienID, nfc(item.HoTen) || 'Không rõ tên');
    });
    const summaryRows = Array.from(staffKeys.entries())
      .sort((a, b) => byName(a[1], b[1]))
      .map(([id, name], index) => {
        const own = commissions.filter((i) => i.NhanVienID === id);
        const ownAdv = advances.filter((i) => i.NhanVienID === id);
        const approved = sumBy(own, (i) => i.SoTienHoaHong, (i) => isApproved(i.TrangThai));
        const pending = sumBy(own, (i) => i.SoTienHoaHong, (i) => isPending(i.TrangThai));
        const adv = sumBy(ownAdv, (i) => i.SoTien, (i) => isApproved(i.TrangThai));
        return [
          String(index + 1),
          name,
          String(own.length),
          money(approved),
          pending ? { content: money(pending), styles: { textColor: STATUS_COLORS['Chờ duyệt'] } } : '—',
          adv ? money(adv) : '—',
          { content: money(approved - adv), styles: { fontStyle: 'bold', textColor: approved - adv < 0 ? STATUS_COLORS['Từ chối'] : INK } },
        ] as RowInput;
      });
    autoTable(pdf, {
      ...baseTable,
      startY: y,
      head: [['#', 'Nhân viên', 'Số khoản', 'Đã duyệt', 'Chờ duyệt', 'Tạm ứng', 'Còn lại']],
      body: summaryRows.length ? summaryRows : [emptyRow('Không có dữ liệu trong kỳ', 7)],
      foot: summaryRows.length
        ? [[
            { content: 'Tổng cộng', colSpan: 2 },
            String(commissions.length),
            money(approvedCommission),
            money(pendingCommission),
            money(approvedAdvance),
            money(approvedCommission - approvedAdvance),
          ]]
        : undefined,
      columnStyles: {
        0: { cellWidth: 8, halign: 'center' },
        1: { cellWidth: 'auto' },
        2: { cellWidth: 18, halign: 'center' },
        3: { cellWidth: 26, halign: 'right' },
        4: { cellWidth: 26, halign: 'right' },
        5: { cellWidth: 25, halign: 'right' },
        6: { cellWidth: 27, halign: 'right' },
      },
      alternateRowStyles: { fillColor: ZEBRA },
    });
    y = lastY() + 9;
  }

  const n = staffName ? 0 : 1;

  // ---------- 2. Chi tiết hoa hồng / tiền show ----------
  sectionTitle(`${n + 1}. Chi tiết hoa hồng / tiền show`, 'Nhóm theo nhân viên · sắp theo ngày');
  const commissionBody: RowInput[] = [];
  commissionGroups.forEach((group) => {
    const approved = sumBy(group.items, (i) => i.SoTienHoaHong, (i) => isApproved(i.TrangThai));
    const pending = sumBy(group.items, (i) => i.SoTienHoaHong, (i) => isPending(i.TrangThai));
    commissionBody.push(groupHeader(`${group.name}   ·   ${group.items.length} khoản`, 5));
    group.items.forEach((item) => {
      commissionBody.push([
        formatDate(item.Ngay),
        nfc(item.LoaiKhoan || 'Hoa Hồng'),
        stripTypePrefix(nfc(item.NoiDung)) || '—',
        { content: money(item.SoTienHoaHong), styles: item.TrangThai === 'Từ chối' ? { textColor: MUTED, fontStyle: 'normal' } : {} },
        statusCell(item.TrangThai),
      ]);
    });
    commissionBody.push(subtotalRow('Cộng đã duyệt', approved, 3, 1));
    if (pending) commissionBody.push(subtotalRow('Chờ duyệt', pending, 3, 1, STATUS_COLORS['Chờ duyệt']));
  });
  autoTable(pdf, {
    ...baseTable,
    startY: y,
    head: [['Ngày', 'Loại', 'Nội dung', 'Số tiền', 'Trạng thái']],
    body: commissionBody.length ? commissionBody : [emptyRow('Không có giao dịch trong kỳ', 5)],
    columnStyles: {
      0: { cellWidth: 22 },
      1: { cellWidth: 19 },
      2: { cellWidth: 'auto' },
      3: { cellWidth: 25, halign: 'right' },
      4: { cellWidth: 21 },
    },
  });
  y = lastY() + 9;

  // ---------- 3. Chi tiết tạm ứng ----------
  sectionTitle(`${n + 2}. Chi tiết tạm ứng`, 'Nhóm theo nhân viên · sắp theo ngày');
  const advanceBody: RowInput[] = [];
  advanceGroups.forEach((group) => {
    const approved = sumBy(group.items, (i) => i.SoTien, (i) => isApproved(i.TrangThai));
    advanceBody.push(groupHeader(`${group.name}   ·   ${group.items.length} lần`, 4));
    group.items.forEach((item) => {
      advanceBody.push([formatDate(item.Ngay), nfc(item.LyDo) || '—', { content: money(item.SoTien), styles: { halign: 'right' } }, statusCell(item.TrangThai || 'Chờ duyệt')]);
    });
    advanceBody.push(subtotalRow('Cộng đã duyệt', approved, 2, 1));
  });
  autoTable(pdf, {
    ...baseTable,
    startY: y,
    head: [['Ngày', 'Lý do', 'Số tiền', 'Trạng thái']],
    body: advanceBody.length ? advanceBody : [emptyRow('Không có tạm ứng trong kỳ', 4)],
    columnStyles: {
      0: { cellWidth: 22 },
      1: { cellWidth: 'auto' },
      2: { cellWidth: 25, halign: 'right' },
      3: { cellWidth: 21 },
    },
  });
  y = lastY() + 9;

  // ---------- 4. Đối chiếu bảng lương ----------
  sectionTitle(`${n + 3}. Đối chiếu bảng lương`);
  const sortedPayrolls = [...payrolls].sort((a, b) => byName(nfc(a.HoTen), nfc(b.HoTen)) || String(a.Thang).localeCompare(String(b.Thang)));
  autoTable(pdf, {
    ...baseTable,
    startY: y,
    head: [['Nhân viên', 'Kỳ', 'Hoa hồng', 'Tạm ứng', 'Thực lãnh', 'Trạng thái']],
    body: sortedPayrolls.length
      ? sortedPayrolls.map((item) => [
          nfc(item.HoTen),
          nfc(item.Thang),
          money(item.HoaHong),
          money(item.TamUng),
          { content: money(item.ThucLanh), styles: { fontStyle: 'bold' } },
          statusCell(nfc(item.TrangThai)),
        ])
      : [emptyRow('Chưa có bảng lương kỳ này', 6)],
    foot: sortedPayrolls.length > 1
      ? [[
          { content: 'Tổng cộng', colSpan: 2 },
          money(sumBy(sortedPayrolls, (i) => i.HoaHong)),
          money(sumBy(sortedPayrolls, (i) => i.TamUng)),
          money(sumBy(sortedPayrolls, (i) => i.ThucLanh)),
          '',
        ]]
      : undefined,
    columnStyles: {
      0: { cellWidth: 'auto' },
      1: { cellWidth: 17, halign: 'center' },
      2: { cellWidth: 26, halign: 'right' },
      3: { cellWidth: 24, halign: 'right' },
      4: { cellWidth: 27, halign: 'right' },
      5: { cellWidth: 28 },
    },
    alternateRowStyles: { fillColor: ZEBRA },
  });

  // ---------- Chân trang ----------
  const pageCount = pdf.getNumberOfPages();
  for (let page = 1; page <= pageCount; page += 1) {
    pdf.setPage(page);
    pdf.setDrawColor(...LINE);
    pdf.setLineWidth(0.2);
    pdf.line(MARGIN_X, PAGE_H - 11, PAGE_W - MARGIN_X, PAGE_H - 11);
    setText(7.5, 'normal', MUTED);
    pdf.text('Hạnh Phạm Luxury Bridal · Sổ đối chiếu hoa hồng & tạm ứng · Kỳ ' + nfc(periodLabel), MARGIN_X, PAGE_H - 7);
    pdf.text(`Trang ${page}/${pageCount}`, PAGE_W - MARGIN_X, PAGE_H - 7, { align: 'right' });
  }
  return pdf;
};
