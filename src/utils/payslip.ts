import type { Luong } from '../types';
import { payrollMonthToMonthKey, currentMonthKey } from './month';

export interface PayslipLine {
  label: string;
  /** Số tiền có dấu: dương là cộng, âm là trừ. */
  amount: number;
  note?: string;
}

const num = (value: unknown) => Number(value) || 0;
const minus = (value: unknown) => 0 - num(value);

/** Tháng chưa kết thúc: số liệu mới là tạm tính, chưa duyệt được. */
export const isRunningMonth = (thang: string): boolean => payrollMonthToMonthKey(thang) >= currentMonthKey();

/** Tên trạng thái hiển thị trên phiếu lương. */
export const payslipStatus = (l: Luong): string =>
  l.TrangThai === 'Chờ duyệt' && isRunningMonth(l.Thang) ? 'Tạm tính'
    : l.TrangThai === 'Đã thanh toán' ? 'Đã trả' : l.TrangThai;

export const payslipStatusClass = (l: Luong): string => {
  switch (payslipStatus(l)) {
    case 'Đã trả': return 'bg-emerald-100 text-emerald-800';
    case 'Đã duyệt': return 'bg-blue-100 text-blue-800';
    case 'Tạm tính': return 'bg-stone-100 text-stone-600';
    default: return 'bg-amber-100 text-amber-800';
  }
};

/** Các dòng cộng / trừ của phiếu lương; dòng bằng 0 được bỏ, trừ lương cơ bản. Tổng các dòng = thực lãnh. */
export const payslipLines = (l: Luong): PayslipLine[] => {
  const carried = num(l.HoaHongKyTruoc);
  const paid = num(l.HoaHongDaTra);
  const money = (value: number) => value.toLocaleString('vi-VN') + ' đ';
  const commissionNote = [
    carried ? `gồm ${money(carried)} của tháng trước duyệt muộn` : '',
    paid ? `không gồm ${money(paid)} đã trả riêng` : '',
  ].filter(Boolean).join('; ');
  return [
    { label: 'Lương cơ bản', amount: num(l.LuongCoBan) },
    { label: 'Trừ theo chấm công', amount: minus(l.KhauTruChamCong), note: num(l.KhauTruChamCong) ? l.DienGiaiChamCong : undefined },
    { label: 'Phụ cấp', amount: num(l.PhuCap) },
    { label: 'Thưởng', amount: num(l.Thuong) },
    { label: 'Tiền show, hoa hồng', amount: num(l.HoaHong), note: commissionNote || undefined },
    { label: 'Phạt', amount: minus(l.Phat) },
    { label: 'Tạm ứng', amount: minus(l.TamUng) },
    { label: 'Nợ chuyển từ tháng trước', amount: minus(l.NoKyTruoc) },
  ].filter((line, index) => index === 0 || line.amount !== 0 || line.note);
};

export const workdaysLabel = (l: Luong): string => `${l.SoNgayCong}${l.NgayCongChuan ? `/${l.NgayCongChuan}` : ''} công`;
