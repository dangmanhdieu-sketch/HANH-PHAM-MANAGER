import { dbService } from './db.ts';

/** MM/YYYY của tháng liền trước (month: 1-12). */
function previousMonth(month: number, year: number): string {
  const m = month === 1 ? 12 : month - 1;
  const y = month === 1 ? year - 1 : year;
  return `${String(m).padStart(2, '0')}/${y}`;
}

class AutomationManager {
  private timer: NodeJS.Timeout | null = null;
  private lastSyncedHour: string = '';
  private isRunning: boolean = false;

  constructor() {
    this.startScheduler();
  }

  public startScheduler() {
    if (this.timer) {
      clearInterval(this.timer);
    }

    console.log('[Automation] Hanh Pham Bridal Automation Service initialized.');
    
    // Check every 60 seconds
    this.timer = setInterval(() => {
      this.checkScheduledJobs();
    }, 60 * 1000);

    // Initial check on server start
    this.checkScheduledJobs();
  }

  public stopScheduler() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private async checkWeddingReminders() {
    const now = Date.now();
    const reminders = [
      { key: 'Nhac7NgayDaGui', threshold: 7 * 24 * 60, window: 24 * 60, label: '7 ngày' },
      { key: 'Nhac3NgayDaGui', threshold: 3 * 24 * 60, window: 24 * 60, label: '3 ngày' },
      { key: 'Nhac1NgayDaGui', threshold: 24 * 60, window: 22 * 60, label: '1 ngày' },
      { key: 'Nhac2GioDaGui', threshold: 2 * 60, window: 2 * 60, label: '2 giờ' },
    ];
    let changed = false;
    const systemUser = { HoTen: 'Hệ thống nhắc lịch cưới', Email: 'system@hanhphambridal.vn' };

    for (const record of dbService.getQuanLyRecords('LICH_CUOI')) {
      const data = record.DuLieu || {};
      if (data.LuuTru === true) continue;
      if (['Đã hủy', 'Hủy', 'Hoàn thành'].includes(String(data.TrangThai || ''))) continue;
      const startAt = Date.parse(String(data.Ngay || '') + 'T' + String(data.Gio || '') + ':00+07:00');
      if (!Number.isFinite(startAt)) continue;
      const minutesLeft = Math.floor((startAt - now) / 60000);
      if (minutesLeft <= 0) continue;
      const reminder = reminders.find(item => !data[item.key] && minutesLeft <= item.threshold && minutesLeft > item.threshold - item.window);
      if (!reminder) continue;

      const dateText = String(data.Ngay || '') + ' lúc ' + String(data.Gio || '');
      const placeText = data.DiaDiem ? ' · Địa điểm: ' + data.DiaDiem : '';
      const message = String(data.DichVu || 'Công việc cưới') + ' – ' + String(data.KhachHang || 'Khách hàng') + ', ' + dateText + placeText + '. Còn khoảng ' + reminder.label + '. Vui lòng kiểm tra lịch và chuẩn bị.';
      dbService.updateQuanLyRecord(record.QuanLyID, { [reminder.key]: new Date().toISOString() }, systemUser);
      const assignedIds = Array.from(new Set([data.ThoChupID, data.MakeupID, data.ThoQuayID, data.NguoiPhuTrachID].filter(Boolean).map(String)));
      for (const staffId of assignedIds) dbService.addNotification('Nhắc lịch cưới trước ' + reminder.label, message, 'warning', staffId, record.QuanLyID);
      dbService.addNotification('Sắp đến lịch cưới', message, 'warning', undefined, record.QuanLyID);
      changed = true;
    }

    if (changed) await dbService.saveAndVerify();
  }

  /**
   * Check schedule in GMT+7 (Vietnam Time)
   */
  public async checkScheduledJobs() {
    if (this.isRunning) return;
    // Never compute payroll on the empty in-memory state before Firestore has loaded.
    try {
      await dbService.waitUntilReady();
    } catch {
      return;
    }
    try {
      await this.checkWeddingReminders();
    } catch (err) {
      console.error('[Automation] Wedding reminder error:', err);
    }

    if (!dbService.getConfig().AutomationEnabled) return;

    // Mỗi giờ tính lại bảng lương một lần. Không phụ thuộc đúng phút 00:05 ngày 1,
    // nên máy chủ ngủ hoặc khởi động lại cũng không bỏ lỡ tháng nào.
    const hourKey = new Date().toISOString().slice(0, 13);
    if (this.lastSyncedHour === hourKey) return;
    this.isRunning = true;
    try {
      if (dbService.syncPayroll()) {
        dbService.getConfig().LanChayCuoi = new Date().toISOString();
        // Scheduled jobs run outside HTTP middleware, so explicitly await the
        // same verified Firestore durability barrier before marking the job done.
        await dbService.saveAndVerify();
      }
      this.lastSyncedHour = hourKey;
    } catch (err) {
      console.error('[Automation] Error during scheduled job check:', err);
    } finally {
      this.isRunning = false;
    }
  }

  /**
   * Trigger automation manually (e.g. from UI button or API)
   */
  public runManualMonthlyPayroll(monthStr?: string): {
    createdCount: number;
    skippedCount: number;
    updatedCount: number;
    createdItems: string[];
    skippedItems: string[];
    updatedItems: string[];
    month: string;
  } {
    const vnTime = new Date(Date.now() + 7 * 60 * 60 * 1000);
    const defaultMonth = previousMonth(vnTime.getUTCMonth() + 1, vnTime.getUTCFullYear());
    const targetMonth = monthStr || defaultMonth;

    const result = dbService.taoBangLuongThang(targetMonth, {
      HoTen: 'Admin (Kích hoạt thủ công)',
      Email: 'admin@hanhphambridal.vn',
    });

    dbService.updateConfig({ LanChayCuoi: new Date().toISOString() }, {
      HoTen: 'Admin (Kích hoạt thủ công)',
      Email: 'admin@hanhphambridal.vn',
    });

    return {
      ...result,
      month: targetMonth,
    };
  }

  public getStatus() {
    const config = dbService.getConfig();
    return {
      enabled: config.AutomationEnabled,
      lastRun: config.LanChayCuoi || 'Chưa chạy trong phiên này',
      nextScheduledRun: 'Trong vòng 1 giờ tới',
      schedulePattern: 'Tự tính lại mỗi giờ và mỗi khi mở Bảng lương',
      status: 'Đang hoạt động (Background Worker Ready)',
    };
  }
}

export const automationManager = new AutomationManager();
