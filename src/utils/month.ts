/**
 * Month helpers in the studio timezone (Asia/Ho_Chi_Minh), never UTC.
 * `new Date().toISOString()` would still report the previous month during
 * the first 7 hours of a month in Vietnam.
 *
 * Two month formats are used in the app:
 *  - "YYYY-MM"  (month key, matches the prefix of record dates "YYYY-MM-DD")
 *  - "MM/YYYY"  (payroll period `Thang` on Luong / TamUng)
 */
export const APP_TIME_ZONE = 'Asia/Ho_Chi_Minh';

/** Today's date as YYYY-MM-DD in the studio timezone. */
export const todayKey = (date: Date = new Date()): string => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: APP_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value || '';
  return `${get('year')}-${get('month')}-${get('day')}`;
};

/** Current month as YYYY-MM in the studio timezone. */
export const currentMonthKey = (date: Date = new Date()): string => todayKey(date).slice(0, 7);

/** Current payroll period as MM/YYYY in the studio timezone. */
export const currentPayrollMonth = (date: Date = new Date()): string => monthKeyToPayrollMonth(currentMonthKey(date));

/** "2026-12" -> "12/2026" */
export const monthKeyToPayrollMonth = (key: string): string => {
  const [year, month] = String(key || '').split('-');
  return year && month ? `${month.padStart(2, '0')}/${year}` : '';
};

/** "12/2026" -> "2026-12" */
export const payrollMonthToMonthKey = (thang: string): string => {
  const [month, year] = String(thang || '').split('/');
  return year && month ? `${year}-${month.padStart(2, '0')}` : '';
};

/** True when a YYYY-MM-DD (or ISO) date string falls in the YYYY-MM month key. */
export const isInMonth = (date: string | undefined | null, monthKey: string): boolean =>
  !!monthKey && String(date || '').startsWith(`${monthKey}-`);

/** "2026-12" -> "Tháng 12/2026" */
export const formatMonthKeyLabel = (key: string): string => {
  const payroll = monthKeyToPayrollMonth(key);
  return payroll ? `Tháng ${payroll}` : '';
};

/** Last `count` months (newest first) as YYYY-MM, starting from the current month. */
export const recentMonthKeys = (count = 12, from: string = currentMonthKey()): string[] => {
  const [year, month] = from.split('-').map(Number);
  const result: string[] = [];
  for (let i = 0; i < count; i++) {
    const total = year * 12 + (month - 1) - i;
    result.push(`${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`);
  }
  return result;
};
