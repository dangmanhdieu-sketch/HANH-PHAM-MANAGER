import type { ChamCong } from '../src/types.ts';

/**
 * Chính sách tính lương theo chấm công.
 *
 * Mọi ngày trong kỳ (trừ ngày nghỉ cố định trong tuần, nếu có) đều là ngày làm việc
 * bắt buộc. Một ngày làm việc KHÔNG có check-in hợp lệ được coi là vắng, kể cả khi
 * không có bản ghi chấm công nào — đây là lỗ hổng cũ khiến nhân viên không chấm công
 * vẫn được lương đủ.
 */
export interface AttendancePayrollPolicy {
  /** Số ngày vắng (vắng không chấm công + nghỉ phép có lương) được miễn trừ mỗi tháng. */
  soNgayNghiMienTru: number;
  /** Đơn giá 1 ngày công = Lương cơ bản / soChiaDonGia. */
  soChiaDonGia: number;
  /** Ngày nghỉ cố định trong tuần, 0 = Chủ nhật ... 6 = Thứ bảy. Rỗng = làm mọi ngày. */
  ngayNghiCoDinhTrongTuan: number[];
  /** Mốc check-in tính trừ nửa ngày (phút trong ngày): sau 09:30. */
  mocTreNuaNgay: number;
  /** Mốc check-in tính vắng cả ngày (phút trong ngày): sau 13:00. */
  mocVangCaNgay: number;
}

export const DEFAULT_ATTENDANCE_POLICY: AttendancePayrollPolicy = {
  soNgayNghiMienTru: 2,
  soChiaDonGia: 30,
  ngayNghiCoDinhTrongTuan: [],
  mocTreNuaNgay: 9 * 60 + 30,
  mocVangCaNgay: 13 * 60,
};

export interface ApprovedLeave {
  TuNgay: string; // YYYY-MM-DD
  DenNgay: string; // YYYY-MM-DD
  LoaiNghi?: string;
}

export type LoaiNgay =
  | 'Đủ công'
  | 'Nửa công (đi trễ sau 09:30)'
  | 'Nửa công (thiếu check-out)'
  | 'Không công (đi trễ và thiếu check-out)'
  | 'Vắng không chấm công'
  | 'Vắng (check-in sau 13:00)'
  | 'Nghỉ phép có lương'
  | 'Nghỉ không lương'
  | 'Chưa vào làm'
  | 'Đã nghỉ việc'
  | 'Ngày nghỉ cố định'
  | 'Chưa đến ngày';

export interface NgayCongChiTiet {
  Ngay: string;
  Loai: LoaiNgay;
  Cong: number;
}

export interface AttendancePayrollResult {
  /** Số ngày làm việc bắt buộc trong kỳ (đã trừ ngày nghỉ cố định, chưa trừ ngày trước khi vào làm). */
  NgayCongChuan: number;
  /** Số ngày đã được tính đến (ngày tương lai trong tháng chưa kết thúc không tính). */
  NgayDaXet: number;
  SoNgayCong: number;
  SoGioLam: number;
  NgayVangKhongPhep: number;
  NgayNghiPhepCoLuong: number;
  NgayNghiKhongLuong: number;
  NgayChuaVaoLam: number;
  NgayDaNghiViec: number;
  SoNuaNgayBiTru: number;
  NgayVangDuocMien: number;
  SoNgayBiTru: number;
  DonGiaNgay: number;
  KhauTruChamCong: number;
  ThangDaKetThuc: boolean;
  ChiTiet: NgayCongChiTiet[];
  DienGiai: string;
}

const pad = (n: number) => String(n).padStart(2, '0');

const toMinutes = (time?: string): number | null => {
  if (!time) return null;
  const [h, m] = time.split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
  return h * 60 + m;
};

const isUnpaidLeave = (loaiNghi?: string) => /không\s*lương/i.test(String(loaiNghi || ''));

export function parseThang(thang: string): { month: number; year: number; prefix: string; daysInMonth: number } {
  const [m, y] = String(thang || '').split('/').map(Number);
  if (!Number.isInteger(m) || !Number.isInteger(y) || m < 1 || m > 12 || y < 2000) {
    throw new Error(`Tháng lương không hợp lệ: ${thang}. Định dạng đúng là MM/YYYY.`);
  }
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { month: m, year: y, prefix: `${y}-${pad(m)}`, daysInMonth };
}

/** true khi ngày hôm nay (giờ studio) đã sang tháng sau tháng lương. */
export function isPayrollMonthClosed(thang: string, today: string): boolean {
  const { prefix, daysInMonth } = parseThang(thang);
  return today > `${prefix}-${pad(daysInMonth)}`;
}

/**
 * Tính ngày công và khấu trừ chấm công của 1 nhân viên trong 1 tháng.
 *
 * Công thức:
 *   Đơn giá ngày = Lương cơ bản / soChiaDonGia
 *   Số ngày bị trừ = max(0, Vắng không phép + Nghỉ phép có lương − Số ngày miễn trừ)
 *                  + Nghỉ không lương + Ngày chưa vào làm + Ngày đã nghỉ việc + 0,5 × Số nửa ngày bị trừ
 *   Khấu trừ chấm công = min(Lương cơ bản, Số ngày bị trừ × Đơn giá ngày)
 */
export function computeAttendancePayroll(input: {
  thang: string; // MM/YYYY
  luongCoBan: number;
  ngayVaoLam?: string; // YYYY-MM-DD
  ngayNghiViec?: string; // YYYY-MM-DD, ngày làm việc cuối cùng
  chamCong: ChamCong[]; // records of this employee (any month)
  approvedLeaves: ApprovedLeave[];
  today: string; // YYYY-MM-DD, studio timezone
  policy?: AttendancePayrollPolicy;
}): AttendancePayrollResult {
  const policy = input.policy || DEFAULT_ATTENDANCE_POLICY;
  const { month, year, prefix, daysInMonth } = parseThang(input.thang);
  const luongCoBan = Math.max(0, Number(input.luongCoBan) || 0);
  const donGiaNgay = luongCoBan / policy.soChiaDonGia;
  const ngayVaoLam = /^\d{4}-\d{2}-\d{2}/.test(String(input.ngayVaoLam || '')) ? String(input.ngayVaoLam).slice(0, 10) : '';

  const byDate = new Map<string, ChamCong>();
  for (const cc of input.chamCong) {
    if (!cc?.Ngay?.startsWith(prefix)) continue;
    const existing = byDate.get(cc.Ngay);
    // Nếu trùng ngày, ưu tiên bản ghi có check-in.
    if (!existing || (!existing.CheckIn && cc.CheckIn)) byDate.set(cc.Ngay, cc);
  }

  const leaveByDate = new Map<string, ApprovedLeave>();
  for (const leave of input.approvedLeaves) {
    const from = String(leave.TuNgay || '');
    const to = String(leave.DenNgay || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || to < from) continue;
    const cursor = new Date(from + 'T00:00:00Z');
    const last = new Date(to + 'T00:00:00Z');
    while (cursor <= last) {
      const day = cursor.toISOString().slice(0, 10);
      if (day.startsWith(prefix)) {
        // Nếu có cả đơn có lương và không lương trùng ngày, tính có lương (có lợi cho NV).
        const prev = leaveByDate.get(day);
        if (!prev || (isUnpaidLeave(prev.LoaiNghi) && !isUnpaidLeave(leave.LoaiNghi))) leaveByDate.set(day, leave);
      }
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
  }

  const chiTiet: NgayCongChiTiet[] = [];
  let ngayCongChuan = 0;
  let ngayDaXet = 0;
  let soNgayCong = 0;
  let soGioLam = 0;
  let vangKhongPhep = 0;
  let nghiCoLuong = 0;
  let nghiKhongLuong = 0;
  let chuaVaoLam = 0;
  let daNghiViec = 0;
  let nuaNgayBiTru = 0;

  for (let d = 1; d <= daysInMonth; d++) {
    const day = `${prefix}-${pad(d)}`;
    const weekday = new Date(Date.UTC(year, month - 1, d)).getUTCDay();
    if (policy.ngayNghiCoDinhTrongTuan.includes(weekday)) {
      chiTiet.push({ Ngay: day, Loai: 'Ngày nghỉ cố định', Cong: 0 });
      continue;
    }
    ngayCongChuan++;

    const cc = byDate.get(day);
    if (cc) soGioLam += Number(cc.SoGioLam || 0);

    // Sau ngày làm việc cuối thì không có lương, kể cả những ngày chưa tới.
    if (input.ngayNghiViec && day > input.ngayNghiViec) {
      ngayDaXet++;
      daNghiViec++;
      chiTiet.push({ Ngay: day, Loai: 'Đã nghỉ việc', Cong: 0 });
      continue;
    }

    // Hôm nay và các ngày sau chưa kết thúc: chỉ tính nếu đã có check-in.
    if (day >= input.today && !cc?.CheckIn) {
      chiTiet.push({ Ngay: day, Loai: 'Chưa đến ngày', Cong: 0 });
      continue;
    }
    ngayDaXet++;

    if (ngayVaoLam && day < ngayVaoLam) {
      chuaVaoLam++;
      chiTiet.push({ Ngay: day, Loai: 'Chưa vào làm', Cong: 0 });
      continue;
    }

    const accepted = cc?.KetQuaGiaiTrinh === 'Chấp nhận';
    const checkInMin = toMinutes(cc?.CheckIn);

    if (cc?.CheckIn && checkInMin !== null) {
      const vangCaNgay = !accepted && (cc.TrangThai === 'Nghỉ' || checkInMin > policy.mocVangCaNgay);
      if (!vangCaNgay) {
        const treNuaNgay = !accepted && checkInMin > policy.mocTreNuaNgay;
        // Thiếu check-out chỉ xét khi ngày đã qua (hôm nay vẫn có thể check-out).
        const thieuCheckOut = !accepted && !cc.CheckOut && day < input.today;
        const tru = (treNuaNgay ? 0.5 : 0) + (thieuCheckOut ? 0.5 : 0);
        const cong = 1 - tru;
        soNgayCong += cong;
        nuaNgayBiTru += tru * 2;
        const loai: LoaiNgay = tru === 0 ? 'Đủ công'
          : treNuaNgay && thieuCheckOut ? 'Không công (đi trễ và thiếu check-out)'
          : treNuaNgay ? 'Nửa công (đi trễ sau 09:30)' : 'Nửa công (thiếu check-out)';
        chiTiet.push({ Ngay: day, Loai: loai, Cong: cong });
        continue;
      }
      // Check-in sau 13:00 mà không có giải trình được chấp nhận → vắng cả ngày.
      const leave = leaveByDate.get(day);
      if (leave && isUnpaidLeave(leave.LoaiNghi)) { nghiKhongLuong++; chiTiet.push({ Ngay: day, Loai: 'Nghỉ không lương', Cong: 0 }); }
      else if (leave) { nghiCoLuong++; chiTiet.push({ Ngay: day, Loai: 'Nghỉ phép có lương', Cong: 0 }); }
      else { vangKhongPhep++; chiTiet.push({ Ngay: day, Loai: 'Vắng (check-in sau 13:00)', Cong: 0 }); }
      continue;
    }

    const leave = leaveByDate.get(day);
    if (leave && isUnpaidLeave(leave.LoaiNghi)) {
      nghiKhongLuong++;
      chiTiet.push({ Ngay: day, Loai: 'Nghỉ không lương', Cong: 0 });
    } else if (leave || cc?.TrangThai === 'Nghỉ phép') {
      nghiCoLuong++;
      chiTiet.push({ Ngay: day, Loai: 'Nghỉ phép có lương', Cong: 0 });
    } else {
      vangKhongPhep++;
      chiTiet.push({ Ngay: day, Loai: 'Vắng không chấm công', Cong: 0 });
    }
  }

  const ngayVangTinhMien = vangKhongPhep + nghiCoLuong;
  const ngayDuocMien = Math.min(ngayVangTinhMien, policy.soNgayNghiMienTru);
  const soNgayBiTru = (ngayVangTinhMien - ngayDuocMien) + nghiKhongLuong + chuaVaoLam + daNghiViec + nuaNgayBiTru * 0.5;
  const khauTru = Math.min(luongCoBan, Math.round(soNgayBiTru * donGiaNgay));
  const thangDaKetThuc = isPayrollMonthClosed(input.thang, input.today);

  const fmt = (n: number) => Math.round(n).toLocaleString('vi-VN');
  const dienGiai = [
    `Làm ${soNgayCong}/${ngayCongChuan} công${thangDaKetThuc ? '' : ` (mới tính ${ngayDaXet} ngày)`}`,
    vangKhongPhep ? `vắng ${vangKhongPhep} ngày` : '',
    nghiCoLuong ? `nghỉ phép ${nghiCoLuong} ngày` : '',
    nghiKhongLuong ? `nghỉ không lương ${nghiKhongLuong} ngày` : '',
    chuaVaoLam ? `chưa vào làm ${chuaVaoLam} ngày` : '',
    daNghiViec ? `đã nghỉ việc ${daNghiViec} ngày` : '',
    nuaNgayBiTru ? `trễ hoặc quên check-out ${nuaNgayBiTru} lần nửa công` : '',
    ngayDuocMien ? `được miễn ${ngayDuocMien} ngày` : '',
    `trừ ${soNgayBiTru} ngày × ${fmt(donGiaNgay)}đ = ${fmt(khauTru)}đ`,
  ].filter(Boolean).join('; ') + '.';

  return {
    NgayCongChuan: ngayCongChuan,
    NgayDaXet: ngayDaXet,
    SoNgayCong: soNgayCong,
    SoGioLam: Math.round(soGioLam * 100) / 100,
    NgayVangKhongPhep: vangKhongPhep,
    NgayNghiPhepCoLuong: nghiCoLuong,
    NgayNghiKhongLuong: nghiKhongLuong,
    NgayChuaVaoLam: chuaVaoLam,
    NgayDaNghiViec: daNghiViec,
    SoNuaNgayBiTru: nuaNgayBiTru,
    NgayVangDuocMien: ngayDuocMien,
    SoNgayBiTru: soNgayBiTru,
    DonGiaNgay: Math.round(donGiaNgay),
    KhauTruChamCong: khauTru,
    ThangDaKetThuc: thangDaKetThuc,
    ChiTiet: chiTiet,
    DienGiai: dienGiai,
  };
}
