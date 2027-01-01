import type { IncomeRule, IncomeRuleTable } from './utils/incomeRules';
import type {
  NhanVien,
  BangCongThang,
  ChamCong,
  Luong,
  TamUng,
  HoaHong,
  ThongKeKPI,
  AuditLog,
  ThongBao,
  SystemConfig,
  AuthResponse,
  AppDesignTheme,
  QuanLyRecord,
  QuanLyModule,
  InventoryItem,
  InventoryEvent,
} from './types';

const TOKEN_KEY = 'hanhpham_auth_token';
const USER_KEY = 'hanhpham_auth_user';

export const authStorage = {
  getToken(): string | null {
    return localStorage.getItem(TOKEN_KEY);
  },

  getUser(): NhanVien | null {
    const raw = localStorage.getItem(USER_KEY);

    if (!raw) return null;

    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  },

  setAuth(token: string, user: NhanVien) {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(USER_KEY, JSON.stringify(user));
  },

  clear() {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
  },
};

export type DriveBackupFile = { id: string; name: string; size: number; createdTime: string; kind: 'daily' | 'manual' | 'beforeRestore' | 'old' };
export type DriveBackupCounts = Record<'employees' | 'attendance' | 'payroll' | 'advances' | 'commissions' | 'contractsAndOperations', number> & { inventory: number | null; inventoryEvents: number | null };
export type DriveBackupPreview = {
  createdAt: string;
  counts: DriveBackupCounts;
  currentCounts: DriveBackupCounts;
  missingItems: Array<{ qrCode: string; name: string; category: string; size: string; location?: string; status: string }>;
};

async function request<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const token = authStorage.getToken();

  const headers = new Headers(options.headers || {});

  if (
    !headers.has('Content-Type') &&
    !(options.body instanceof FormData)
  ) {
    headers.set('Content-Type', 'application/json');
  }

  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  let res: Response;
  try {
    res = await fetch(path, {
      ...options,
      headers,
    });
  } catch (networkError: any) {
    const message = networkError?.message || '';
    if (message === 'Load failed' || message === 'Failed to fetch' || message.includes('NetworkError')) {
      throw new Error('Không kết nối được máy chủ. Có thể mạng yếu, máy chủ đang khởi động hoặc request bị ngắt. Vui lòng thử lại khi mạng ổn định.');
    }
    throw networkError;
  }

  if (res.status === 401) {
    authStorage.clear();

    window.dispatchEvent(
      new Event('auth:unauthorized')
    );
  }

  let data: any;

  const contentType = res.headers.get('content-type');

  if (
    contentType &&
    contentType.includes('application/json')
  ) {
    data = await res.json();
  } else {
    const rawText = await res.text();
    // Non-JSON responses may contain proxy diagnostics or sensitive provider
    // output. Never display an unbounded raw response in browser alerts.
    data = res.ok
      ? rawText
      : { error: rawText.length > 500 || /<html|<!doctype/i.test(rawText)
          ? 'Máy chủ trả về lỗi không đúng định dạng. Vui lòng báo Admin kiểm tra nhật ký Render.'
          : rawText || 'Yêu cầu thất bại.' };
  }

  if (!res.ok) {
    const errorMsg = data?.error || 'Yêu cầu thất bại.';
    throw new Error(String(errorMsg).slice(0, 500));
  }

  return data as T;
}

export const api = {
  // =========================================================
  // AUTH
  // =========================================================

  auth: {
    async login(
      email: string,
      password: string
    ): Promise<AuthResponse> {
      const res = await request<AuthResponse>(
        '/api/auth/login',
        {
          method: 'POST',
          body: JSON.stringify({
            email,
            password,
          }),
        }
      );

      authStorage.setAuth(
        res.token,
        res.user as NhanVien
      );

      return res;
    },

    async googleLogin(
      email: string
    ): Promise<AuthResponse> {
      const res = await request<AuthResponse>(
        '/api/auth/google-login',
        {
          method: 'POST',
          body: JSON.stringify({
            email,
          }),
        }
      );

      authStorage.setAuth(
        res.token,
        res.user as NhanVien
      );

      return res;
    },

    async getMe(): Promise<{ user: NhanVien }> {
      return request<{ user: NhanVien }>(
        '/api/auth/me'
      );
    },

    async changePassword(
      oldPassword: string,
      newPassword: string
    ): Promise<{ message: string }> {
      return request(
        '/api/auth/change-password',
        {
          method: 'POST',
          body: JSON.stringify({
            oldPassword,
            newPassword,
          }),
        }
      );
    },

    logout() {
      authStorage.clear();
    },
  },

  // =========================================================
  // NHÂN VIÊN
  // =========================================================

  staff: {
    async getAll(): Promise<NhanVien[]> {
      return request<NhanVien[]>(
        '/api/nhanvien'
      );
    },

    async getById(
      id: string
    ): Promise<NhanVien> {
      return request<NhanVien>(
        `/api/nhanvien/${id}`
      );
    },

    async create(
      data: Partial<NhanVien>
    ): Promise<NhanVien> {
      return request<NhanVien>(
        '/api/nhanvien',
        {
          method: 'POST',
          body: JSON.stringify(data),
        }
      );
    },

    async update(
      id: string,
      data: Partial<NhanVien>
    ): Promise<NhanVien> {
      return request<NhanVien>(
        `/api/nhanvien/${id}`,
        {
          method: 'PUT',
          body: JSON.stringify(data),
        }
      );
    },

    async delete(
      id: string
    ): Promise<{ message: string }> {
      return request<{ message: string }>(
        `/api/nhanvien/${id}`,
        {
          method: 'DELETE',
        }
      );
    },

    async toggleLock(
      id: string
    ): Promise<NhanVien> {
      return request<NhanVien>(
        `/api/nhanvien/${id}/toggle-lock`,
        {
          method: 'POST',
        }
      );
    },
  },

  // =========================================================
  // CHẤM CÔNG
  // =========================================================

  attendance: {
    async getAll(params?: {
      date?: string;
      month?: string;
      nhanVienId?: string;
      trangThai?: string;
    }): Promise<ChamCong[]> {
      const q = new URLSearchParams();

      if (params?.date) {
        q.append('date', params.date);
      }

      if (params?.month) {
        q.append('month', params.month);
      }

      if (params?.nhanVienId) {
        q.append(
          'nhanVienId',
          params.nhanVienId
        );
      }

      if (params?.trangThai) {
        q.append(
          'trangThai',
          params.trangThai
        );
      }

      return request<ChamCong[]>(
        `/api/chamcong?${q.toString()}`
      );
    },

    /** Bảng công chi tiết tháng (MM/YYYY). Admin bỏ trống nhanVienId để lấy mọi nhân viên. */
    async getBangCong(month: string, nhanVienId?: string): Promise<BangCongThang[]> {
      const q = new URLSearchParams({ month });
      if (nhanVienId) q.append('nhanVienId', nhanVienId);
      return request<BangCongThang[]>(`/api/chamcong/bang-cong?${q.toString()}`);
    },

    async getPhotos(id: string): Promise<Pick<ChamCong, 'AnhCheckIn' | 'AnhCheckOut'>> {
      return request(`/api/chamcong/${encodeURIComponent(id)}/photos`);
    },

    async delete(id: string): Promise<{ message: string }> {
      return request<{ message: string }>(`/api/chamcong/${encodeURIComponent(id)}`, { method: 'DELETE' });
    },
    async reviewExplanation(id: string, decision: 'Chấp nhận' | 'Không chấp nhận', note?: string): Promise<{ message: string; record: ChamCong }> {
      return request(`/api/chamcong/${encodeURIComponent(id)}/review-explanation`, {
        method: 'PUT',
        body: JSON.stringify({ decision, note }),
      });
    },

    async getToday(): Promise<
      ChamCong | ChamCong[] | null
    > {
      return request(
        '/api/chamcong/today'
      );
    },

    async checkIn(payload: {
      anh: string;
      gps: string;
      ghiChu?: string;
      deviceTime?: string;
      deviceTimeZone?: string;
    }): Promise<{
      message: string;
      record: ChamCong;
    }> {
      const deviceTime =
        payload.deviceTime ||
        new Date().toISOString();

      const deviceTimeZone =
        payload.deviceTimeZone ||
        Intl.DateTimeFormat()
          .resolvedOptions()
          .timeZone ||
        'Asia/Ho_Chi_Minh';

      return request(
        '/api/chamcong/checkin',
        {
          method: 'POST',
          body: JSON.stringify({
            ...payload,
            deviceTime,
            deviceTimeZone,
          }),
        }
      );
    },

    async checkOut(payload: {
      anh: string;
      gps: string;
      ghiChu?: string;
      deviceTime?: string;
      deviceTimeZone?: string;
    }): Promise<{
      message: string;
      record: ChamCong;
    }> {
      const deviceTime =
        payload.deviceTime ||
        new Date().toISOString();

      const deviceTimeZone =
        payload.deviceTimeZone ||
        Intl.DateTimeFormat()
          .resolvedOptions()
          .timeZone ||
        'Asia/Ho_Chi_Minh';

      return request(
        '/api/chamcong/checkout',
        {
          method: 'POST',
          body: JSON.stringify({
            ...payload,
            deviceTime,
            deviceTimeZone,
          }),
        }
      );
    },
  },

  // =========================================================
  // LƯƠNG
  // =========================================================

  payroll: {
    async getAll(params?: {
      thang?: string;
      nhanVienId?: string;
      trangThai?: string;
    }): Promise<Luong[]> {
      const q = new URLSearchParams();

      if (params?.thang) {
        q.append('thang', params.thang);
      }

      if (params?.nhanVienId) {
        q.append(
          'nhanVienId',
          params.nhanVienId
        );
      }

      if (params?.trangThai) {
        q.append(
          'trangThai',
          params.trangThai
        );
      }

      return request<Luong[]>(
        `/api/luong?${q.toString()}`
      );
    },

    async getById(
      id: string
    ): Promise<Luong> {
      return request<Luong>(
        `/api/luong/${id}`
      );
    },

    async delete(id: string): Promise<{ message: string }> {
      return request(`/api/luong/${encodeURIComponent(id)}`, { method: 'DELETE' });
    },

    async updateDetail(
      id: string,
      updates: Partial<Luong>
    ): Promise<Luong> {
      return request<Luong>(
        `/api/luong/${id}`,
        {
          method: 'PUT',
          body: JSON.stringify(updates),
        }
      );
    },

    /** Duyệt hoặc xác nhận đã trả cho cả tháng. */
    async bulk(thang: string, action: 'duyet' | 'thanh-toan'): Promise<{ luong: Luong[]; errors: string[] }> {
      return request(`/api/luong/ca-thang/${action}`, { method: 'POST', body: JSON.stringify({ thang }) });
    },

    async reopen(id: string): Promise<{ message: string; luong: Luong }> {
      return request('/api/luong/' + encodeURIComponent(id) + '/mo-lai', { method: 'POST' });
    },

    async approve(
      id: string
    ): Promise<{
      message: string;
      luong: Luong;
    }> {
      return request(
        `/api/luong/${id}/duyet`,
        {
          method: 'POST',
        }
      );
    },

    async pay(
      id: string
    ): Promise<{
      message: string;
      luong: Luong;
    }> {
      return request(
        `/api/luong/${id}/thanh-toan`,
        {
          method: 'POST',
        }
      );
    },
  },

  // =========================================================
  // TẠM ỨNG LƯƠNG
  // =========================================================

  tamUng: {
    async getAll(params?: { thang?: string; nhanVienId?: string }): Promise<TamUng[]> {
      const q = new URLSearchParams();
      if (params?.thang) q.append('thang', params.thang);
      if (params?.nhanVienId) q.append('nhanVienId', params.nhanVienId);
      return request<TamUng[]>(`/api/tam-ung?${q.toString()}`);
    },
    async create(data: { NhanVienID: string; Ngay: string; SoTien: number; LyDo?: string; GhiChu?: string }): Promise<TamUng> {
      return request<TamUng>('/api/tam-ung', { method: 'POST', body: JSON.stringify(data) });
    },
    async request(data: { Ngay: string; SoTien: number; LyDo?: string; GhiChu?: string }): Promise<TamUng> {
      return request<TamUng>('/api/tam-ung/yeu-cau', { method: 'POST', body: JSON.stringify(data) });
    },
    async review(id: string, approve: boolean, LyDoTuChoi?: string): Promise<{ message: string; tamUng: TamUng }> {
      return request(`/api/tam-ung/${encodeURIComponent(id)}/duyet`, { method: 'POST', body: JSON.stringify({ approve, LyDoTuChoi }) });
    },
    async delete(id: string): Promise<{ message: string }> {
      return request(`/api/tam-ung/${id}`, { method: 'DELETE' });
    },
  },

  // =========================================================
  // HOA HỒNG
  // =========================================================

  commission: {
    async getAll(params?: {
      nhanVienId?: string;
      trangThai?: string;
      month?: string;
    }): Promise<HoaHong[]> {
      const q = new URLSearchParams();

      if (params?.nhanVienId) {
        q.append(
          'nhanVienId',
          params.nhanVienId
        );
      }

      if (params?.trangThai) {
        q.append(
          'trangThai',
          params.trangThai
        );
      }

      if (params?.month) {
        q.append(
          'month',
          params.month
        );
      }

      return request<HoaHong[]>(
        `/api/hoahong?${q.toString()}`
      );
    },

    async create(data: {
      NhanVienID: string;
      Ngay: string;
      NoiDung: string;
      LoaiKhoan?: string;
      DoanhThu?: number;
      TyLeHoaHong?: number;
      SoTienHoaHong?: number;
      CongViecID?: string;
      AnhChungTu?: string;
      GhiChu?: string;
      TaoBoi?: string;
      TrangThaiThanhToan?: 'Đã thanh toán' | 'Chưa thanh toán';
      PhuongThucThanhToan?: 'Chuyển khoản' | 'Tiền mặt' | '';
    }): Promise<HoaHong> {
      return request<HoaHong>(
        '/api/hoahong',
        {
          method: 'POST',
          body: JSON.stringify(data),
        }
      );
    },

    async update(id: string, data: { NhanVienID: string; Ngay: string; NoiDung: string; ChiNhanh?: 'HP_DONG_XOAI' | 'HP_BINH_LONG'; LoaiKhoan?: string; DoanhThu?: number; TyLeHoaHong?: number; SoTienHoaHong?: number; CongViecID?: string; GhiChu?: string; TrangThaiThanhToan?: string; PhuongThucThanhToan?: string }): Promise<{ message: string; hoahong: HoaHong }> {
      return request(`/api/hoahong/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(data) });
    },

    async approve(
      id: string,
      dongY: boolean
    ): Promise<{
      message: string;
      hoahong: HoaHong;
    }> {
      return request(
        `/api/hoahong/${id}/duyet`,
        {
          method: 'POST',
          body: JSON.stringify({
            dongY,
          }),
        }
      );
    },

    async delete(
      id: string
    ): Promise<{ message: string }> {
      return request(
        `/api/hoahong/${id}`,
        {
          method: 'DELETE',
        }
      );
    },
  },

  // =========================================================
  // QUẢN LÝ KHO QR
  // =========================================================
  inventory: {
    async uploadImage(dataUrl: string, fileName: string, folderKey = 'dresses'): Promise<{ fileId: string; imageUrl: string; webViewLink: string; folderName: string }> {
      return request('/api/inventory/upload-image', { method: 'POST', body: JSON.stringify({ dataUrl, fileName, folderKey }) });
    },
    async discardImage(imageUrl: string): Promise<{ trashed: boolean; reason?: string }> {
      return request('/api/inventory/discard-image', { method: 'POST', body: JSON.stringify({ imageUrl }) });
    },

    async list(params?: { limit?: number; cursor?: string; category?: string; status?: string; q?: string }): Promise<{ items: InventoryItem[]; nextCursor: string | null }> {
      const query = new URLSearchParams();
      if (params?.limit) query.set('limit', String(params.limit));
      if (params?.cursor) query.set('cursor', params.cursor);
      if (params?.category) query.set('category', params.category);
      if (params?.status) query.set('status', params.status);
      if (params?.q) query.set('q', params.q);
      return request(`/api/inventory/items?${query.toString()}`);
    },
    async get(qrCode: string): Promise<InventoryItem> {
      return request(`/api/inventory/items/${encodeURIComponent(qrCode)}`);
    },
    async create(data: Partial<InventoryItem>): Promise<InventoryItem> {
      return request('/api/inventory/items', { method: 'POST', body: JSON.stringify(data) });
    },
    async update(qrCode: string, data: Partial<InventoryItem>): Promise<InventoryItem> {
      return request(`/api/inventory/items/${encodeURIComponent(qrCode)}`, { method: 'PUT', body: JSON.stringify(data) });
    },
    async history(qrCode: string): Promise<InventoryEvent[]> {
      return request(`/api/inventory/items/${encodeURIComponent(qrCode)}/history`);
    },
    async delete(qrCode: string): Promise<{ success: boolean; driveImageTrashed?: boolean }> {
      return request(`/api/inventory/items/${encodeURIComponent(qrCode)}`, { method: 'DELETE' });
    },
  },

  // =========================================================
  // KHO VÁY CƯỚI / QR INVENTORY
  // =========================================================
  bridalInventory: {
    async getPage(params?: { limit?: number; cursor?: string }): Promise<{ items: import('./types').VayCuoiItem[]; nextCursor: string | null }> {
      const q = new URLSearchParams();
      q.set('limit', String(params?.limit || 30));
      if (params?.cursor) q.set('cursor', params.cursor);
      return request('/api/vay-cuoi?' + q.toString());
    },
    async getByQr(code: string): Promise<import('./types').VayCuoiItem> {
      return request('/api/vay-cuoi/qr/' + encodeURIComponent(code));
    },
    async create(data: Partial<import('./types').VayCuoiItem>): Promise<import('./types').VayCuoiItem> {
      return request('/api/vay-cuoi', { method: 'POST', body: JSON.stringify(data) });
    },
    async update(id: string, data: Partial<import('./types').VayCuoiItem>): Promise<import('./types').VayCuoiItem> {
      return request('/api/vay-cuoi/' + encodeURIComponent(id), { method: 'PUT', body: JSON.stringify(data) });
    },
  },

  // =========================================================
  // QUẢN LÝ NGHIỆP VỤ LIÊN KẾT
  // =========================================================

  contracts: {
    async recognizeHandwriting(images: string[]): Promise<{ fields: Record<string, any>; warnings: string[] }> {
      return request('/api/contracts/recognize-handwriting', { method: 'POST', body: JSON.stringify({ images }) });
    },
  },

  quanLy: {
    async getAll(module?: QuanLyModule): Promise<QuanLyRecord[]> {
      const q = module ? `?module=${encodeURIComponent(module)}` : '';
      return request<QuanLyRecord[]>(`/api/quan-ly${q}`);
    },
    async create(module: QuanLyModule, data: Record<string, any>): Promise<QuanLyRecord> {
      return request<QuanLyRecord>('/api/quan-ly', {
        method: 'POST',
        body: JSON.stringify({ module, data }),
      });
    },
    async update(id: string, data: Record<string, any>): Promise<QuanLyRecord> {
      return request<QuanLyRecord>(`/api/quan-ly/${id}`, {
        method: 'PUT',
        body: JSON.stringify({ data }),
      });
    },
    async delete(id: string): Promise<{ message: string }> {
      return request(`/api/quan-ly/${id}`, { method: 'DELETE' });
    },
  },

  // =========================================================
  // REPORTS
  // =========================================================
  reports: {
    async getContractsRevenue(): Promise<{ contracts: QuanLyRecord[]; receipts: QuanLyRecord[] }> {
      return request('/api/reports/contracts-revenue');
    },
  },

  // =========================================================
  // DASHBOARD
  // =========================================================

  dashboard: {
    async getStats(): Promise<any> {
      return request(
        '/api/thongke'
      );
    },

    async getAuditLogs(): Promise<AuditLog[]> {
      return request<AuditLog[]>(
        '/api/audit-log'
      );
    },

    async getNotifications(): Promise<ThongBao[]> {
      return request<ThongBao[]>(
        '/api/notifications'
      );
    },

    async markNotificationsRead(): Promise<{
      message: string;
    }> {
      return request(
        '/api/notifications/mark-read',
        {
          method: 'PUT',
        }
      );
    },
  },

  // =========================================================
  // AUTOMATION
  // =========================================================

  automation: {
    async getStatus(): Promise<{
      enabled: boolean;
      lastRun: string;
      nextScheduledRun: string;
      schedulePattern: string;
      status: string;
    }> {
      return request(
        '/api/automation/status'
      );
    },

    async triggerNow(
      month?: string
    ): Promise<{
      message: string;
      result: {
        createdCount: number;
        skippedCount: number;
        createdItems: string[];
        skippedItems: string[];
        month: string;
      };
    }> {
      return request(
        '/api/automation/run-now',
        {
          method: 'POST',
          body: JSON.stringify({
            month,
          }),
        }
      );
    },
  },

  // =========================================================
  // SYSTEM
  // =========================================================

  system: {
    getExportUrl(
      type:
        | 'nhanvien'
        | 'chamcong'
        | 'luong'
        | 'hoahong'
    ): string {
      return `/api/export/${type}`;
    },

    // -------------------------------------------------------
    // LẤY THÔNG TIN STUDIO
    // -------------------------------------------------------

    async getConfig(): Promise<SystemConfig> {
      return request<SystemConfig>(
        '/api/config'
      );
    },

    async getIncomeRules(): Promise<IncomeRuleTable> {
      return request<IncomeRuleTable>('/api/cong-thuc');
    },

    async updateIncomeRules(rules: IncomeRule[], version: number): Promise<IncomeRuleTable> {
      return request<IncomeRuleTable>('/api/cong-thuc', { method: 'PUT', body: JSON.stringify({ rules, version }) });
    },

    // -------------------------------------------------------
    // CẬP NHẬT THÔNG TIN STUDIO
    // -------------------------------------------------------

    async updateConfig(
      config: Partial<SystemConfig>
    ): Promise<SystemConfig> {
      return request<SystemConfig>(
        '/api/config',
        {
          method: 'PUT',
          body: JSON.stringify(config),
        }
      );
    },

    // -------------------------------------------------------
    // DOWNLOAD BACKUP
    // -------------------------------------------------------

    async downloadBackup(): Promise<void> {
      const token =
        authStorage.getToken();

      if (!token) {
        throw new Error(
          'Chưa đăng nhập. Vui lòng đăng nhập lại.'
        );
      }

      const res = await fetch(
        '/api/backup/download',
        {
          method: 'GET',
          headers: {
            Authorization:
              `Bearer ${token}`,
          },
        }
      );

      if (res.status === 401) {
        authStorage.clear();

        window.dispatchEvent(
          new Event(
            'auth:unauthorized'
          )
        );

        throw new Error(
          'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.'
        );
      }

      if (!res.ok) {
        let message =
          'Không thể tải bản sao lưu dữ liệu.';

        try {
          const data =
            await res.json();

          message =
            data?.error || message;
        } catch {
          // Giữ thông báo mặc định
        }

        throw new Error(message);
      }

      const blob =
        await res.blob();

      let filename =
        `HanhPhamBridal_Backup_${new Date()
          .toISOString()
          .slice(0, 10)}.json`;

      const disposition =
        res.headers.get(
          'content-disposition'
        );

      if (disposition) {
        const utf8Match =
          disposition.match(
            /filename\*=UTF-8''([^;]+)/i
          );

        const normalMatch =
          disposition.match(
            /filename="?([^"]+)"?/i
          );

        const rawFilename =
          utf8Match?.[1] ||
          normalMatch?.[1];

        if (rawFilename) {
          try {
            filename =
              decodeURIComponent(
                rawFilename
              );
          } catch {
            filename =
              rawFilename;
          }
        }
      }

      const url =
        window.URL.createObjectURL(
          blob
        );

      const link =
        document.createElement('a');

      link.href = url;
      link.download = filename;

      document.body.appendChild(link);

      link.click();

      link.remove();

      window.setTimeout(() => {
        window.URL.revokeObjectURL(
          url
        );
      }, 1000);
    },

    listDriveBackups: () => request<DriveBackupFile[]>('/api/backup/drive'),
    createDriveBackup: () => request<{ name: string; counts: DriveBackupCounts }>('/api/backup/drive', { method: 'POST', body: '{}' }),
    previewDriveBackup: (id: string) => request<DriveBackupPreview>(`/api/backup/drive/${encodeURIComponent(id)}/preview`),
    restoreDriveItems: (id: string, qrCodes: string[]) => request<{ restored: number; missingImages: number }>(`/api/backup/drive/${encodeURIComponent(id)}/restore-items`, { method: 'POST', body: JSON.stringify({ qrCodes }) }),
    restoreDriveFull: (id: string, confirm: string) => request<{ inventoryRestored: boolean; missingImages: number }>(`/api/backup/drive/${encodeURIComponent(id)}/restore-full`, { method: 'POST', body: JSON.stringify({ confirm }) }),

    // -------------------------------------------------------
    // RESTORE BACKUP
    // -------------------------------------------------------

    async restoreBackup(rawJson: string): Promise<{ message: string }> {
      const token = authStorage.getToken();
      if (!token) throw new Error('Chưa đăng nhập. Vui lòng đăng nhập lại.');
      let res: Response;
      try {
        res = await fetch('/api/backup/restore', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: rawJson,
        });
      } catch (error: any) {
        throw new Error('Kết nối bị ngắt khi gửi file khôi phục. Dữ liệu chưa được xác nhận khôi phục; hãy kiểm tra nhật ký máy chủ.');
      }
      if (res.status === 401) {
        authStorage.clear();
        window.dispatchEvent(new Event('auth:unauthorized'));
      }
      let data: any = {};
      try { data = await res.json(); } catch { /* handled below */ }
      if (!res.ok) throw new Error(data?.error || 'Khôi phục thất bại. Hãy kiểm tra nhật ký máy chủ.');
      return data as { message: string };
    },

    // -------------------------------------------------------
    // RESET DEMO DATA
    // -------------------------------------------------------

    async resetDemoData(): Promise<{
      success: boolean;
      message: string;
      backupFile: string;
      cloudBackupId: string;
      remainingAdmin: string;
      nhanVien: number;
      chamCong: number;
      luong: number;
      hoaHong: number;
      notifications: number;
      removed: {
        nhanVien: number;
        chamCong: number;
        luong: number;
        tamUng: number;
        hoaHong: number;
        quanLy: number;
      };
    }> {
      return request(
        '/api/admin/reset-demo-data',
        {
          method: 'POST',
        }
      );
    },
  },

  // =========================================================
  // THIẾT KẾ APP
  // =========================================================

  theme: {
    async get(): Promise<AppDesignTheme> {
      return request<AppDesignTheme>(
        '/api/theme'
      );
    },

    async update(
      theme: Partial<AppDesignTheme>
    ): Promise<AppDesignTheme> {
      return request<AppDesignTheme>(
        '/api/theme',
        {
          method: 'POST',
          body: JSON.stringify(theme),
        }
      );
    },

    async reset(): Promise<AppDesignTheme> {
      return request<AppDesignTheme>(
        '/api/theme/reset',
        {
          method: 'POST',
        }
      );
    },
  },
};
