/** Kỳ lương trong app có dạng MM/YYYY; so sánh và sắp xếp phải dùng YYYY-MM. */

/** Từ kỳ này app tự tạo phiếu lương (YYYY-MM). */
export const PAYROLL_AUTO_FROM = '2026-12';
/** Phiếu chờ duyệt từ kỳ này được tự tính lại; các kỳ cũ hơn chỉ đổi khi có người thao tác. */
export const PAYROLL_SYNC_FROM = '2026-11';
/**
 * Khoản hoa hồng duyệt từ thời điểm này (23/12/2026 giờ Việt Nam) mà tháng của nó đã chốt lương
 * thì được chuyển sang kỳ sau.
 */
export const PAYROLL_CARRY_FROM = '2026-12-22T17:00:00.000Z';

/** "12/2026" -> "2026-12" */
export const thangKey = (thang: string): string => {
  const [month, year] = String(thang || '').split('/');
  return year && month ? `${year}-${month.padStart(2, '0')}` : '';
};

/** "2026-12-05" -> "12/2026" ('' nếu ngày không hợp lệ) */
export const thangOfDate = (date: string): string => {
  const match = /^(\d{4})-(\d{2})/.exec(String(date || ''));
  return match ? `${match[2]}/${match[1]}` : '';
};

const shiftThang = (thang: string, delta: number): string => {
  const [month, year] = thang.split('/').map(Number);
  const total = year * 12 + (month - 1) + delta;
  return `${String((total % 12) + 1).padStart(2, '0')}/${Math.floor(total / 12)}`;
};

export const nextThang = (thang: string): string => shiftThang(thang, 1);
export const previousThang = (thang: string): string => shiftThang(thang, -1);

/** So sánh nội dung, bỏ qua thứ tự khóa (đối tượng tải lại từ Firestore có thể đổi thứ tự). */
export const sameJson = (beforeJson: string, after: Record<string, unknown>): boolean => {
  const before = JSON.parse(beforeJson) as Record<string, unknown>;
  const next = JSON.parse(JSON.stringify(after)) as Record<string, unknown>;
  const keys = new Set([...Object.keys(before), ...Object.keys(next)]);
  for (const key of keys) if (JSON.stringify(before[key]) !== JSON.stringify(next[key])) return false;
  return true;
};
