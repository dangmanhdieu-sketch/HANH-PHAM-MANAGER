import fs from 'fs';
import path from 'path';
import { randomUUID } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import bcrypt from 'bcryptjs';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import type {
  NhanVien,
  ChamCong,
  Luong,
  TamUng,
  HoaHong,
  ThongKeKPI,
  AuditLog,
  ThongBao,
  SystemConfig,
  AppDesignTheme,
  QuanLyRecord,
  QuanLyModule,
  VayCuoiItem,
  LoaiSanPhamKho,
  TrangThaiSanPhamKho,
  BangCongThang,
} from '../src/types.ts';
import {
  DEFAULT_INCOME_RULES,
  calcIncome,
  describeCondition,
  findShowRuleInDescription,
  normalizeRules,
  type IncomeRule,
  type IncomeRuleTable,
} from '../src/utils/incomeRules.ts';
import { computeAttendancePayroll, isPayrollMonthClosed, parseThang, DEFAULT_ATTENDANCE_POLICY, type ApprovedLeave } from './payrollAttendance.ts';
import { nextThang, previousThang, sameJson, thangKey, thangOfDate, PAYROLL_AUTO_FROM, PAYROLL_CARRY_FROM, PAYROLL_SYNC_FROM } from './payrollPeriod.ts';

export const DEFAULT_THEME: AppDesignTheme = {
  brandName: 'HẠNH PHẠM MANAGER',
  brandSubtitle: '',
  tagline: '',
  logoType: 'monogram_crest',
  customLogoUrl: '',
  logoSize: 'md',
  primaryColor: '#c5a059',
  primaryHoverColor: '#a97d3e',
  accentColor: '#dfc79f',
  navbarBgColor: '#0c0a09',
  navbarTextColor: '#ffffff',
  appBgColor: '#FAF8F5',
  cardBorderRadius: '2xl',
  fontFamily: 'serif',
  buttonStyle: 'rounded',
  showBackgroundGlow: true,
  cardShadow: 'md',
  footerText: '© 2026 HẠNH PHẠM MANAGER. All rights reserved.',
};

interface DatabaseSchema {
  NHANVIEN: NhanVien[];
  CHAMCONG: ChamCong[];
  LUONG: Luong[];
  TAM_UNG: TamUng[];
  HOAHONG: HoaHong[];
  THONGKE: ThongKeKPI[];
  AUDIT_LOG: AuditLog[];
  NOTIFICATIONS: ThongBao[];
  QUAN_LY: QuanLyRecord[];
  SYSTEM_CONFIG: SystemConfig;
  THEME?: AppDesignTheme;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_FILE = path.resolve(DATA_DIR, 'database.json');
const BACKUP_DIR = path.resolve(DATA_DIR, 'backups');

const DEFAULT_APP_TIMEZONE = process.env.APP_TIMEZONE || 'Asia/Ho_Chi_Minh';

function getZonedParts(date: Date, timeZone: string = DEFAULT_APP_TIMEZONE) {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(date);
    const get = (type: string) => parts.find((p) => p.type === type)?.value || '';
    return {
      date: `${get('year')}-${get('month')}-${get('day')}`,
      time: `${get('hour')}:${get('minute')}:${get('second')}`,
      hour: Number(get('hour') || 0),
      minute: Number(get('minute') || 0),
      second: Number(get('second') || 0),
    };
  } catch {
    const fallback = new Date(date);
    return {
      date: fallback.toISOString().split('T')[0],
      time: fallback.toTimeString().split(' ')[0],
      hour: fallback.getHours(),
      minute: fallback.getMinutes(),
      second: fallback.getSeconds(),
    };
  }
}


// Studio address: shared official address for all app modules and printed documents.
const DEFAULT_CONFIG: SystemConfig = {
  TenStudio: 'HANH PHAM BRIDAL',
  DiaChi: '321 Lê Quý Đôn, Tân Xuân, Bình Phước, Đồng Nai',
  Hotline: '0988 123 456',
  ViDoStudio: 10.7769,
  KinhDoStudio: 106.6953,
  BanKinhChoPhepMet: 200,
  GioVaoCaChuan: '08:30',
  GioTanCaChuan: '17:30',
  TuDongTaoLuongNgay: 1,
  TuDongTaoLuongGio: '00:05',
  AutomationEnabled: true,
  LanChayCuoi: new Date().toISOString(),
};

function ensureDirs() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(BACKUP_DIR)) {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
  }
}

function getInitialData(): DatabaseSchema {
  // Local-development fallback only: keep the legacy Admin account available,
  // but never seed sample staff, attendance, payroll, commissions or demo records.
  const salt = bcrypt.genSaltSync(10);
  const admin: NhanVien = {
    NhanVienID: 'NV001',
    TenDangNhap: 'admin',
    HoTen: 'Hạnh Phạm',
    Email: 'admin@hanhphambridal.vn',
    SDT: '0903888999',
    ChucVu: 'Giám Đốc Studio',
    LuongCoBan: 35000000,
    NgayVaoLam: '2024-01-01',
    TrangThai: 'Đang Làm',
    AnhNhanVien: '',
    Quyen: 'Admin',
    MatKhau: bcrypt.hashSync('admin123', salt),
    SoTaiKhoan: '0071000888999',
    NganHang: 'Vietcombank',
    TenChuTaiKhoan: 'PHAM THI HANH',
    ChiNhanhNganHang: 'TP. Hồ Chí Minh',
    BiKhoa: false,
    TaoLuc: '2024-01-01T08:00:00Z',
  };

  return {
    NHANVIEN: [admin],
    CHAMCONG: [],
    LUONG: [],
    TAM_UNG: [],
    HOAHONG: [],
    THONGKE: [],
    AUDIT_LOG: [],
    NOTIFICATIONS: [],
    QUAN_LY: [],
    SYSTEM_CONFIG: { ...DEFAULT_CONFIG },
    THEME: { ...DEFAULT_THEME },
  };
}

function getFreshEmptyData(): DatabaseSchema {
  const username = String(process.env.INITIAL_ADMIN_USERNAME || 'admin').trim().toLowerCase();
  const password = String(process.env.INITIAL_ADMIN_PASSWORD || '');
  if (!password || password.length < 12) {
    throw new Error('[Firebase] INITIAL_ADMIN_PASSWORD must be configured with at least 12 characters before initializing a new database.');
  }
  const admin: NhanVien = {
    NhanVienID: 'NV001',
    TenDangNhap: username,
    HoTen: process.env.INITIAL_ADMIN_NAME || 'Quản trị viên',
    Email: process.env.INITIAL_ADMIN_EMAIL || 'admin@hanhphambridal.vn',
    SDT: '',
    ChucVu: 'Quản trị hệ thống',
    LuongCoBan: 0,
    NgayVaoLam: new Date().toISOString().slice(0, 10),
    TrangThai: 'Đang Làm',
    AnhNhanVien: '',
    Quyen: 'Admin',
    MatKhau: bcrypt.hashSync(password, 12),
    BiKhoa: false,
    TaoLuc: new Date().toISOString(),
  };
  return {
    NHANVIEN: [admin],
    CHAMCONG: [],
    LUONG: [],
    TAM_UNG: [],
    HOAHONG: [],
    THONGKE: [],
    AUDIT_LOG: [],
    NOTIFICATIONS: [],
    QUAN_LY: [],
    SYSTEM_CONFIG: { ...DEFAULT_CONFIG },
    THEME: { ...DEFAULT_THEME },
  };
}

/**
 * Firestore arrays cannot contain arrays directly. Preserve nested-array data
 * losslessly by wrapping only an array item that is itself an array in a
 * reserved map field. The decoder below restores the original JS array shape.
 * Undefined object properties are omitted; undefined array slots become null.
 */
const FIRESTORE_NESTED_ARRAY_MARKER = 'hanhPhamFirestoreArrayMarkerV1';
const LEGACY_FIRESTORE_NESTED_ARRAY_MARKER = '__HANH_PHAM_FIRESTORE_NESTED_ARRAY_V1__';

/**
 * Firestore rejects arrays nested directly inside arrays. Encode every JS array
 * as a uniquely marked map whose "items" value is an array. Any array appearing
 * inside that array is itself encoded as a map, so Firestore never receives an
 * array as an array element. Decoding restores the exact original JS structure.
 * Undefined object properties are omitted and undefined array slots become null.
 */
function sanitizeFirestoreValue(value: any): any {
  if (value === undefined) return undefined;

  if (Array.isArray(value)) {
    return {
      [FIRESTORE_NESTED_ARRAY_MARKER]: value.map((item) =>
        item === undefined ? null : sanitizeFirestoreValue(item)
      ),
    };
  }

  if (value && typeof value === 'object' && !(value instanceof Date)) {
    const result: Record<string, any> = {};
    for (const [key, nestedValue] of Object.entries(value)) {
      if (nestedValue === undefined) continue;
      result[key] = sanitizeFirestoreValue(nestedValue);
    }
    return result;
  }

  return value;
}

/** Restore arrays encoded by sanitizeFirestoreValue after Firestore reads. */
function restoreFirestoreValue(value: any): any {
  if (Array.isArray(value)) return value.map((item) => restoreFirestoreValue(item));
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    const keys = Object.keys(value);
    if (keys.length === 1) {
      const marker = Object.prototype.hasOwnProperty.call(value, FIRESTORE_NESTED_ARRAY_MARKER)
        ? FIRESTORE_NESTED_ARRAY_MARKER
        : Object.prototype.hasOwnProperty.call(value, LEGACY_FIRESTORE_NESTED_ARRAY_MARKER)
          ? LEGACY_FIRESTORE_NESTED_ARRAY_MARKER
          : null;
      if (marker && Array.isArray(value[marker])) {
        return value[marker].map((item: any) => restoreFirestoreValue(item));
      }
    }
    const result: Record<string, any> = {};
    for (const [key, nestedValue] of Object.entries(value)) {
      result[key] = restoreFirestoreValue(nestedValue);
    }
    return result;
  }
  return value;
}

type FirestoreTableName = 'NHANVIEN' | 'CHAMCONG' | 'LUONG' | 'TAM_UNG' | 'HOAHONG' | 'THONGKE' | 'AUDIT_LOG' | 'NOTIFICATIONS' | 'QUAN_LY' | 'SYSTEM_CONFIG' | 'THEME';

/** Tỷ lệ ghi trên phiếu: tiền show luôn 100, hoa hồng là phần trăm thực nhận trên doanh thu. */
const effectiveRate = (rule: IncomeRule, amount: number, doanhThu: number) =>
  rule.kind === 'Tiền Show' ? 100 : doanhThu > 0 ? Math.round((amount / doanhThu) * 10000) / 100 : 0;

class DatabaseService {
  private db: DatabaseSchema;
  private firestoreSaveQueue: Promise<void> = Promise.resolve();
  // Each Render process gets a unique writer identity. A newly deployed process
  // claims the Firestore lease; older overlapping instances can no longer write
  // their stale in-memory database over the new instance's data.
  private readonly firestoreWriterId = randomUUID();
  // Compact per-table fingerprints of the last committed Firestore state.
  // Mutations only rewrite tables whose content actually changed.
  private firestorePersistedSnapshots: Partial<Record<(typeof this.firestoreTables)[number], string>> = {};
  // HOAHONG uses record-level Firestore documents so approving one item never
  // rewrites/recompresses the entire commission history.
  private hoaHongPersistedSnapshots = new Map<string, string>();
  // Record-level dirty tracking avoids serializing the entire commission
  // history for every approval/create/delete operation.
  private hoaHongDirtyIds = new Set<string>();
  private hoaHongDeletedIds = new Set<string>();
  // Append/update-only records are persisted separately so a small approval never rewrites multi-megabyte tables.
  private auditDirtyIds = new Set<string>();
  private chamCongDirtyIds = new Set<string>();
  private chamCongDeletedIds = new Set<string>();
  private quanLyDirtyIds = new Set<string>();
  private quanLyDeletedIds = new Set<string>();
  private hoaHongRecordStorageEnabled = false;
  private firestoreDeltaCheckpoints: Partial<Record<'HOAHONG' | 'QUAN_LY' | 'CHAMCONG', string>> = {};
  private firestore: Firestore | null = null;
  private firestoreEnabled = false;
  private readonly firestoreCollection = process.env.FIREBASE_COLLECTION || 'hanh_pham_manager';
  private readonly firestoreDocument = process.env.FIREBASE_DOCUMENT || 'database';
  private readonly firestoreTables = [
    'NHANVIEN',
    'CHAMCONG',
    'LUONG',
    'TAM_UNG',
    'HOAHONG',
    'THONGKE',
    'AUDIT_LOG',
    'NOTIFICATIONS',
    'QUAN_LY',
    'SYSTEM_CONFIG',
    'THEME',
  ] as const;
  private readyPromise: Promise<void>;

  constructor() {
    ensureDirs();

    // Local file is retained only as a fallback/cache. Firestore is the
    // authoritative persistent database when FIREBASE_SERVICE_ACCOUNT_JSON exists.
    if (fs.existsSync(DB_FILE)) {
      try {
        const raw = fs.readFileSync(DB_FILE, 'utf-8');
        this.db = JSON.parse(raw);
      } catch (err) {
        console.error('Failed reading database.json, initializing defaults:', err);
        this.db = getInitialData();
      }
    } else {
      this.db = getInitialData();
    }

    this.initializeFirestore();

    if (this.firestoreEnabled) {
      // In production, Firestore is the source of truth. Never write local
      // demo/default data before the cloud database has been loaded.
      this.readyPromise = this.loadFromFirestore();
    } else if (process.env.NODE_ENV === 'production') {
      this.readyPromise = Promise.reject(
        new Error('[Firebase] Firestore is required in production. Refusing to start with demo/local data.')
      );
    } else {
      this.applyMigrations();
      if (!Array.isArray(this.db.QUAN_LY)) this.db.QUAN_LY = [];
      this.refreshKPIs();
      this.saveSync();
      this.readyPromise = Promise.resolve();
    }
  }

  private applyMigrations(): boolean {
    let hasMigration = false;

    // Migration: repair duplicate employee IDs only when related records can
    // be attributed safely by a distinct employee name. If names are ambiguous,
    // leave the records untouched; update APIs will refuse to edit by that ID.
    if (Array.isArray(this.db.NHANVIEN)) {
      const groups = new Map<string, NhanVien[]>();
      for (const staff of this.db.NHANVIEN) {
        const id = String(staff.NhanVienID || '').trim();
        if (!id) continue;
        const group = groups.get(id) || [];
        group.push(staff);
        groups.set(id, group);
      }
      const usedIds = new Set(this.db.NHANVIEN.map((staff) => String(staff.NhanVienID || '').trim()));
      const numericIds = this.db.NHANVIEN.map((staff) => {
        const match = String(staff.NhanVienID || '').match(/\d+/);
        return match ? Number(match[0]) : 0;
      });
      let nextId = Math.max(0, ...numericIds) + 1;

      for (const [duplicateId, group] of groups) {
        if (group.length < 2) continue;
        const normalizedNames = group.map((staff) => String(staff.HoTen || '').trim().toLowerCase());
        const namesAreDistinct = normalizedNames.every(Boolean) &&
          new Set(normalizedNames).size === normalizedNames.length;
        if (!namesAreDistinct) {
          console.error('[DATA INTEGRITY] Duplicate employee ID needs manual review because names are ambiguous:', duplicateId);
          continue;
        }

        // The first entry keeps its original ID. Reassign later entries and
        // move their linked attendance/payroll/commission/advance rows by name.
        for (let index = 1; index < group.length; index += 1) {
          const staff = group[index];
          let newId = `NV${String(nextId++).padStart(3, '0')}`;
          while (usedIds.has(newId)) newId = `NV${String(nextId++).padStart(3, '0')}`;
          const employeeName = String(staff.HoTen).trim().toLowerCase();

          for (const tableName of this.firestoreTables) {
            if (tableName === 'NHANVIEN' || tableName === 'NOTIFICATIONS') continue;
            const records = (this.db as any)[tableName];
            if (!Array.isArray(records)) continue;
            for (const record of records) {
              if (
                String(record?.NhanVienID || '') === duplicateId &&
                String(record?.HoTen || '').trim().toLowerCase() === employeeName
              ) {
                record.NhanVienID = newId;
              }
            }
          }

          staff.NhanVienID = newId;
          usedIds.add(newId);
          hasMigration = true;
          console.warn('[DATA INTEGRITY] Reassigned duplicate employee ID', duplicateId, 'to', newId, 'for', staff.HoTen);
        }
      }
    }

    // Migration: guarantee unique, normalized usernames. Older imports could
    // contain duplicate/blank usernames; leaving them in place makes login
    // resolve to the first employee and can attribute actions to the wrong person.
    if (this.db.NHANVIEN && Array.isArray(this.db.NHANVIEN)) {
      const usedUsernames = new Set<string>();

      this.db.NHANVIEN.forEach((nv, index) => {
        const original = String(nv.TenDangNhap || '').trim().toLowerCase();
        const base = original || (nv.NhanVienID === 'NV001'
          ? 'admin'
          : String(nv.NhanVienID || `nv${index + 1}`).trim().toLowerCase());
        let username = base;
        let suffix = 2;
        while (usedUsernames.has(username)) {
          username = `${base}-${suffix++}`;
        }

        if (nv.TenDangNhap !== username) {
          nv.TenDangNhap = username;
          hasMigration = true;
        }
        usedUsernames.add(username);
      });
    }

    // Migration: Ensure all staff have bank account & credential fields.
    const defaultBanks = [
      { stk: '0071000888999', bank: 'Vietcombank', name: 'PHAM THI HANH', branch: 'TP. Hồ Chí Minh' },
      { stk: '19036888666011', bank: 'Techcombank', name: 'DO MAI LINH', branch: 'Bến Nghé, Q.1' },
    ];

    if (this.db.NHANVIEN && Array.isArray(this.db.NHANVIEN)) {
      this.db.NHANVIEN.forEach((nv, idx) => {
        const def = defaultBanks[idx % defaultBanks.length];
        if (!nv.SoTaiKhoan) {
          nv.SoTaiKhoan = def.stk;
          hasMigration = true;
        }
        if (!nv.NganHang) {
          nv.NganHang = def.bank;
          hasMigration = true;
        }
        if (!nv.TenChuTaiKhoan) {
          nv.TenChuTaiKhoan = nv.HoTen ? nv.HoTen.toUpperCase() : def.name;
          hasMigration = true;
        }
        if (!nv.ChiNhanhNganHang) {
          nv.ChiNhanhNganHang = def.branch;
          hasMigration = true;
        }
        // Security migration: never keep plaintext passwords. Only the bcrypt
        // hash in MatKhau is needed to log in.
        if ((nv as any).MatKhauHienThi !== undefined) {
          delete (nv as any).MatKhauHienThi;
          hasMigration = true;
        }
      });
    }

    // Migration: move legacy TamUng amounts from payroll into the TAM_UNG ledger.
    if (!Array.isArray(this.db.TAM_UNG)) {
      this.db.TAM_UNG = [];
      hasMigration = true;
    }
    if (this.db.TAM_UNG.length === 0 && Array.isArray(this.db.LUONG)) {
      this.db.LUONG.forEach((luong) => {
        const amount = Number(luong.TamUng || 0);
        if (amount > 0) {
          const parts = String(luong.Thang || '').split('/');
          const ngay = parts.length === 2 ? `${parts[1]}-${parts[0].padStart(2, '0')}-01` : new Date().toISOString().split('T')[0];
          this.db.TAM_UNG.push({
            TamUngID: `TU-MIG-${luong.LuongID}`,
            NhanVienID: luong.NhanVienID,
            HoTen: luong.HoTen,
            Ngay: ngay,
            Thang: luong.Thang,
            SoTien: amount,
            LyDo: 'Tạm ứng cũ chuyển sang hệ thống mới',
            TaoLuc: luong.NgayTao || new Date().toISOString(),
            TaoBoi: 'SYSTEM-MIGRATION',
          });
          hasMigration = true;
        }
      });
    }

    // Non-sensitive startup integrity check for the employee currently reported
    // by the studio. This helps distinguish a bad NV004 identity from a global
    // Firestore write failure without exposing passwords or bank details.
    const targetStaff = this.db.NHANVIEN.filter((staff) =>
      String(staff.NhanVienID || '').trim().toUpperCase() === 'NV004' ||
      String(staff.HoTen || '').trim().toLocaleLowerCase('vi') === 'hồ thị bích nguyệt'
    );
    if (targetStaff.length > 0) {
      console.info('[DATA INTEGRITY] NV004 employee diagnostic:', targetStaff.map((staff) => {
        const id = String(staff.NhanVienID || '');
        const username = String(staff.TenDangNhap || '').trim().toLowerCase();
        const countById = this.db.NHANVIEN.filter((item) => item.NhanVienID === id).length;
        const countByUsername = this.db.NHANVIEN.filter(
          (item) => String(item.TenDangNhap || '').trim().toLowerCase() === username
        ).length;
        const countRefs = (rows: any[]) => rows.filter((row) => row.NhanVienID === id).length;
        return {
          employeeId: id,
          name: staff.HoTen,
          usernameUnique: Boolean(username) && countByUsername === 1,
          employeeIdUnique: countById === 1,
          isLocked: Boolean(staff.BiKhoa),
          role: staff.Quyen,
          status: staff.TrangThai,
          attendanceRecords: countRefs(this.db.CHAMCONG || []),
          payrollRecords: countRefs(this.db.LUONG || []),
          advanceRecords: countRefs(this.db.TAM_UNG || []),
          commissionRecords: countRefs(this.db.HOAHONG || []),
        };
      }));
    } else {
      console.warn('[DATA INTEGRITY] NV004 / Hồ Thị Bích Nguyệt not found in loaded employee data.');
    }

    return hasMigration;
  }

  private initializeFirestore() {
    const rawCredentials = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;

    if (!rawCredentials) {
      console.warn('[Firebase] FIREBASE_SERVICE_ACCOUNT_JSON chưa được cấu hình. Đang dùng database.json làm fallback.');
      return;
    }

    try {
      const serviceAccount = JSON.parse(rawCredentials);
      const expectedProjectId = process.env.FIREBASE_EXPECTED_PROJECT_ID || 'hanhpham-manager-new';
      if (serviceAccount.project_id !== expectedProjectId) {
        throw new Error(`[Firebase] Service account project_id mismatch. Expected ${expectedProjectId}, received ${serviceAccount.project_id || 'missing'}.`);
      }
      const app = getApps().length > 0
        ? getApps()[0]
        : initializeApp({ credential: cert(serviceAccount), projectId: expectedProjectId });

      this.firestore = getFirestore(app);
      this.firestoreEnabled = true;
      console.log(`[Firebase] Firestore enabled: project=${expectedProjectId}, path=${this.firestoreCollection}/${this.firestoreDocument}, writer=${this.firestoreWriterId}`);
    } catch (err) {
      this.firestore = null;
      this.firestoreEnabled = false;
      console.error('[Firebase] Không thể khởi tạo Firebase Admin SDK:', err);
    }
  }

  /** Wait until the persistent database has been loaded before handling API requests. */
  public async waitUntilReady(): Promise<void> {
    await this.readyPromise;
  }

  private async claimFirestoreWriterLease(): Promise<void> {
    if (!this.firestore) throw new Error('[Firebase] Firestore is not initialized.');
    const rootRef = this.firestore.collection(this.firestoreCollection).doc(this.firestoreDocument);
    const leaseRef = rootRef.collection('_runtime').doc('activeWriter');
    await this.firestore.runTransaction(async (transaction) => {
      transaction.set(leaseRef, {
        owner: this.firestoreWriterId,
        claimedAt: new Date().toISOString(),
      });
    });
    console.log('[Firebase] Active writer lease claimed for this server instance.');
  }

  private async assertFirestoreWriterLease(transaction: FirebaseFirestore.Transaction): Promise<void> {
    if (!this.firestore) throw new Error('[Firebase] Firestore is not initialized.');
    const rootRef = this.firestore.collection(this.firestoreCollection).doc(this.firestoreDocument);
    const leaseRef = rootRef.collection('_runtime').doc('activeWriter');
    const leaseSnap = await transaction.get(leaseRef);
    const owner = leaseSnap.data()?.owner;
    if (owner !== this.firestoreWriterId) {
      throw new Error('[Firebase] This Render instance is no longer the active writer. Refusing stale database write.');
    }
  }

  private async loadFromFirestore(): Promise<void> {
    if (!this.firestoreEnabled || !this.firestore) return;

    try {
      // Read and validate first. A replacement instance that hits a Firestore
      // quota/read failure must not fence the currently-live writer out.
      const rootRef = this.firestore.collection(this.firestoreCollection).doc(this.firestoreDocument);
      const rootSnap = await rootRef.get();

      // Existing Firestore data is always loaded as-is. New databases require the separate, explicit empty-init setting.

      if (!rootSnap.exists) {
        if (process.env.FIREBASE_ALLOW_EMPTY_INIT !== 'true') {
          throw new Error('[Firebase] New Firestore is empty. Set FIREBASE_ALLOW_EMPTY_INIT=true for the one-time empty initialization.');
        }
        this.db = getFreshEmptyData();
        await this.claimFirestoreWriterLease();
        await this.persistToFirestoreNow();
        console.log('[Firebase] Initialized new Firestore with one admin account and empty business tables.');
        return;
      }

      const rootData = rootSnap.data() || {};
      const schemaVersion = Number(rootData.__schemaVersion || 1);

      if (schemaVersion >= 2) {
        // A verified record-level commission store is authoritative. Read its
        // migration marker before fetching table payloads so we can skip the
        // legacy 28MB HOAHONG chunk set entirely on every subsequent startup.
        const hoaHongMarkerSnap = await rootRef.collection('meta').doc('HOAHONG_RECORDS').get();
        const hasVerifiedHoaHongRecords =
          hoaHongMarkerSnap.exists && hoaHongMarkerSnap.data()?.version === 1;

        const tableSnaps = await Promise.all(
          this.firestoreTables.map((table) =>
            rootRef.collection('tables').doc(table).get()
          )
        );
        // One-time compaction cut-off: mutations committed after this instant
        // remain queryable as deltas on the next boot, even if they race this snapshot.
        const deltaCompactionCutoff = new Date().toISOString();
        const deltaCheckpoints: Partial<Record<'HOAHONG' | 'QUAN_LY' | 'CHAMCONG', string>> = {
          HOAHONG: typeof tableSnaps[this.firestoreTables.indexOf('HOAHONG')]?.data()?.deltaCheckpoint === 'string'
            ? String(tableSnaps[this.firestoreTables.indexOf('HOAHONG')].data()?.deltaCheckpoint) : undefined,
          QUAN_LY: typeof tableSnaps[this.firestoreTables.indexOf('QUAN_LY')]?.data()?.deltaCheckpoint === 'string'
            ? String(tableSnaps[this.firestoreTables.indexOf('QUAN_LY')].data()?.deltaCheckpoint) : undefined,
          CHAMCONG: typeof tableSnaps[this.firestoreTables.indexOf('CHAMCONG')]?.data()?.deltaCheckpoint === 'string'
            ? String(tableSnaps[this.firestoreTables.indexOf('CHAMCONG')].data()?.deltaCheckpoint) : undefined,
        };
        this.firestoreDeltaCheckpoints = { ...deltaCheckpoints };

        // Schema v2 is only valid when every expected table document exists
        // and contains its data field. Missing documents must never be treated
        // as empty arrays: doing so can make a healthy staff list appear erased
        // after a restart and can later overwrite cloud data with empty values.
        const missingTables: string[] = [];
        const loaded: Partial<DatabaseSchema> = {};
        for (let index = 0; index < tableSnaps.length; index += 1) {
          const snap = tableSnaps[index];
          const table = this.firestoreTables[index];
          if (!snap.exists) {
            missingTables.push(table);
            continue;
          }
          const tableMeta = snap.data() || {};
          if (table === 'HOAHONG' && hasVerifiedHoaHongRecords && !deltaCheckpoints.HOAHONG) {
            // First compaction boot: load the verified record collection once,
            // then persist it as a chunked table snapshot with a delta checkpoint.
            (loaded as any).HOAHONG = [];
            continue;
          }
          // QUAN_LY contains heterogeneous business records (contracts, leave requests,
          // receipts, approvals). Store it as JSON text rather than a Firestore nested
          // entity so one unusual nested object cannot invalidate the entire write.
          // Keep backward compatibility with existing native and chunked table formats.
          if (tableMeta.storage === 'json-string') {
            if (typeof tableMeta.dataJson !== 'string') {
              missingTables.push(table);
              continue;
            }
            (loaded as any)[table] = restoreFirestoreValue(JSON.parse(tableMeta.dataJson));
            continue;
          }

          if (tableMeta.storage === 'chunked-json-base64') {
            const chunkCount = Number(tableMeta.chunkCount || 0);
            if (!Number.isInteger(chunkCount) || chunkCount < 1 || chunkCount > 500) {
              missingTables.push(table);
              continue;
            }
            const tableRef = rootRef.collection('tables').doc(table);
            const partsRef = tableMeta.revision
              ? tableRef.collection('versions').doc(String(tableMeta.revision)).collection('parts')
              : tableRef.collection('parts');
            const partSnaps = await Promise.all(
              Array.from({ length: chunkCount }, (_, partIndex) =>
                partsRef.doc(
                  tableMeta.revision
                    ? String(partIndex).padStart(6, '0')
                    : String(partIndex).padStart(4, '0')
                ).get()
              )
            );
            if (partSnaps.some((part) => !part.exists || typeof part.data()?.payload !== 'string')) {
              missingTables.push(table);
              continue;
            }
            const encoded = partSnaps.map((part) => String(part.data()?.payload || '')).join('');
            const decodedBuffer = Buffer.from(encoded, 'base64');
            const decoded = tableMeta.encoding === 'gzip-base64'
              ? gunzipSync(decodedBuffer).toString('utf8')
              : decodedBuffer.toString('utf8');
            (loaded as any)[table] = restoreFirestoreValue(JSON.parse(decoded));
            continue;
          }

          const data = tableMeta.data;
          if (data === undefined || data === null) {
            missingTables.push(table);
            continue;
          }
          (loaded as any)[table] = restoreFirestoreValue(data);
        }
        if (missingTables.length > 0) {
          throw new Error(
            '[Firebase] Schema v2 is incomplete. Missing/invalid table documents: ' +
            missingTables.join(', ') +
            '. Refusing to start with empty data; check Firestore path ' +
            this.firestoreCollection + '/' + this.firestoreDocument + '/tables.'
          );
        }

        { // All schema v2 table documents are present; now load authoritative data.
          this.db = {
            ...this.db,
            ...loaded,
            NHANVIEN: Array.isArray(loaded.NHANVIEN) ? loaded.NHANVIEN : [],
            CHAMCONG: Array.isArray(loaded.CHAMCONG) ? loaded.CHAMCONG : [],
            LUONG: Array.isArray(loaded.LUONG) ? loaded.LUONG : [],
            TAM_UNG: Array.isArray(loaded.TAM_UNG) ? loaded.TAM_UNG : [],
            HOAHONG: Array.isArray(loaded.HOAHONG) ? loaded.HOAHONG : [],
            THONGKE: Array.isArray(loaded.THONGKE) ? loaded.THONGKE : [],
            AUDIT_LOG: Array.isArray(loaded.AUDIT_LOG) ? loaded.AUDIT_LOG : [],
            NOTIFICATIONS: Array.isArray(loaded.NOTIFICATIONS) ? loaded.NOTIFICATIONS : [],
            QUAN_LY: Array.isArray(loaded.QUAN_LY) ? loaded.QUAN_LY : [],
            SYSTEM_CONFIG: loaded.SYSTEM_CONFIG || DEFAULT_CONFIG,
            THEME: loaded.THEME,
          };
          const migrated = this.applyMigrations();
          this.refreshKPIs();
          // SAFETY: keep the legacy Firestore HOAHONG table authoritative during
          // normal startup. A full hoaHongRecords collection scan can exceed
          // Firestore's 60-second RPC deadline and block every API route.
          // Record-level migration must run as a separately controlled,
          // paginated maintenance task; never make app readiness depend on it.
          this.hoaHongRecordStorageEnabled = false;
          this.hoaHongPersistedSnapshots.clear();
          this.hoaHongDirtyIds.clear();
          this.hoaHongDeletedIds.clear();
          // When the verified record-level migration marker exists, HOAHONG's
          // legacy table is intentionally skipped above. Load its authoritative
          // hoaHongRecords collection here (paged to avoid a single unbounded scan),
          // then overlay subsequent creates/updates/deletes from hoaHongMutations.
          if (hasVerifiedHoaHongRecords && !deltaCheckpoints.HOAHONG) {
            const recordsRef = rootRef.collection('hoaHongRecords');
            const loadedRecords: HoaHong[] = [];
            let lastDoc: FirebaseFirestore.QueryDocumentSnapshot | undefined;
            while (true) {
              let query: FirebaseFirestore.Query = recordsRef.orderBy('__name__').limit(400);
              if (lastDoc) query = query.startAfter(lastDoc);
              const page = await query.get();
              if (page.empty) break;
              for (const doc of page.docs) {
                const storedRecord = doc.data()?.record;
                const record = restoreFirestoreValue(typeof storedRecord === 'string' ? JSON.parse(storedRecord) : storedRecord) as HoaHong | undefined;
                if (!record || String(record.HoaHongID || '') !== doc.id) {
                  throw new Error(`[Firebase] Invalid hoaHongRecords document ${doc.id}; refusing to show incomplete commission data.`);
                }
                loadedRecords.push(record);
              }
              lastDoc = page.docs[page.docs.length - 1];
              if (page.size < 400) break;
            }
            this.db.HOAHONG = loadedRecords;
            console.info('[Firebase] Loaded verified HOAHONG records:', loadedRecords.length);
          }
          // Overlay incremental changes/deletes on top of the authoritative record set.
          await this.loadHoaHongMutationDeltas(rootRef, deltaCheckpoints.HOAHONG);
          console.info('[Firebase] Loaded incremental HOAHONG deltas.');
          this.db.AUDIT_LOG = await this.loadRecordMutationDeltas(rootRef, 'auditLogMutations', this.db.AUDIT_LOG || [], 'LogID', 800);
          this.db.QUAN_LY = await this.loadRecordMutationDeltas(rootRef, 'quanLyMutations', this.db.QUAN_LY || [], 'QuanLyID', undefined, deltaCheckpoints.QUAN_LY);
          this.db.CHAMCONG = await this.loadRecordMutationDeltas(rootRef, 'chamCongMutations', (this.db.CHAMCONG || []) as any, 'ChamCongID', undefined, deltaCheckpoints.CHAMCONG) as any;
          this.chamCongDirtyIds.clear();
          this.chamCongDeletedIds.clear();
          this.auditDirtyIds.clear();
          this.quanLyDirtyIds.clear();
          this.quanLyDeletedIds.clear();
          this.captureFirestoreSnapshots();

          // A read/quota failure above must not steal the active writer lease.
          await this.claimFirestoreWriterLease();

          // Persist a verified base snapshot for high-churn collections once.
          // Old mutation documents are retained (no destructive cleanup); future
          // boots query only updatedAt > checkpoint, reducing reads dramatically.
          const checkpointsToWrite: Partial<Record<'HOAHONG' | 'QUAN_LY' | 'CHAMCONG', string>> = {};
          for (const table of ['HOAHONG', 'QUAN_LY', 'CHAMCONG'] as const) {
            if (!deltaCheckpoints[table]) checkpointsToWrite[table] = deltaCompactionCutoff;
          }
          this.firestoreDeltaCheckpoints = { ...this.firestoreDeltaCheckpoints, ...checkpointsToWrite };
          if (Object.keys(checkpointsToWrite).length > 0) {
            await this.persistToFirestoreNow(
              Object.keys(checkpointsToWrite) as FirestoreTableName[],
              checkpointsToWrite
            );
            console.info('[Firebase] Compacted mutation deltas into verified table snapshots:', Object.keys(checkpointsToWrite));
          }

          // Upgrade any legacy table document that is already too large for
          // Firestore before the next user mutation. This migrates the current
          // employee data in place without deleting or resetting any records.
          if (migrated) {
            await this.persistToFirestoreNow();
          } else {
            // Only migrate a large table when its Firestore document is still in
            // the legacy inline format. A table already stored as chunked JSON
            // must not be rewritten on every Render restart: doing so creates a
            // fresh 100+ chunk revision and can keep the API startup gate closed
            // for minutes (especially for the HOAHONG history).
            const oversizedTables = this.firestoreTables.filter((table, index) => {
              const tableMeta = tableSnaps[index]?.data() || {};
              if (tableMeta.storage === 'chunked-json-base64' || tableMeta.storage === 'json-string') return false;
              const serialized = JSON.stringify(sanitizeFirestoreValue((this.db as any)[table]));
              return Buffer.from(serialized, 'utf8').toString('base64').length > 600000;
            });
            if (oversizedTables.length > 0) {
              console.warn('[Firebase] Migrating legacy oversized table documents to chunked storage:', oversizedTables);
              await this.persistToFirestoreNow(oversizedTables);
            }
          }
          console.log('[Firebase] Đã tải dữ liệu persistent từ Firestore.');
          console.log('[Firebase] DATA COUNTS:', JSON.stringify({
            NHANVIEN: this.db.NHANVIEN?.length || 0,
            CHAMCONG: this.db.CHAMCONG?.length || 0,
            LUONG: this.db.LUONG?.length || 0,
            TAM_UNG: this.db.TAM_UNG?.length || 0,
            HOAHONG: this.db.HOAHONG?.length || 0,
            HOPDONG: (this.db as any).HOPDONG?.length || 0,
            THU_CHI: (this.db as any).THU_CHI?.length || 0,
            QUAN_LY: this.db.QUAN_LY?.length || 0,
          }));
          return;
        }
      }

      // Legacy Firestore format: /hanh_pham_manager/database contains all tables
      // as fields. Read it once, then upgrade to split table documents so the
      // attendance photo data cannot eventually hit Firestore's 1 MiB document limit.
      const legacy: Partial<DatabaseSchema> = restoreFirestoreValue(rootData) as any;
      this.db = {
        ...this.db,
        ...legacy,
        NHANVIEN: Array.isArray(legacy.NHANVIEN) ? legacy.NHANVIEN : [],
        CHAMCONG: Array.isArray(legacy.CHAMCONG) ? legacy.CHAMCONG : [],
        LUONG: Array.isArray(legacy.LUONG) ? legacy.LUONG : [],
        TAM_UNG: Array.isArray(legacy.TAM_UNG) ? legacy.TAM_UNG : [],
        HOAHONG: Array.isArray(legacy.HOAHONG) ? legacy.HOAHONG : [],
        THONGKE: Array.isArray(legacy.THONGKE) ? legacy.THONGKE : [],
        AUDIT_LOG: Array.isArray(legacy.AUDIT_LOG) ? legacy.AUDIT_LOG : [],
        NOTIFICATIONS: Array.isArray(legacy.NOTIFICATIONS) ? legacy.NOTIFICATIONS : [],
        QUAN_LY: Array.isArray(legacy.QUAN_LY) ? legacy.QUAN_LY : [],
        SYSTEM_CONFIG: legacy.SYSTEM_CONFIG || DEFAULT_CONFIG,
        THEME: legacy.THEME,
      };
      const migrated = this.applyMigrations();
      this.refreshKPIs();
      this.saveSync();
      await this.claimFirestoreWriterLease();
      await this.persistToFirestoreNow();
      if (migrated) console.log('[Firebase] Đã áp dụng migration username/ngân hàng.');
      console.log('[Firebase] Đã đọc database Firestore cũ và nâng cấp sang schema persistent v2.');
    } catch (err) {
      console.error('[Firebase] Lỗi tải dữ liệu Firestore. Dừng xử lý để bảo vệ dữ liệu cloud; không dùng database.json fallback:', err);
      throw err;
    }
  }

  /**
   * Migrate the legacy HOAHONG array to individual documents once, then persist
   * only changed/deleted commission records. The legacy table is retained as a
   * rollback copy; the marker is written only after every record is committed.
   */
  private async initializeHoaHongRecordStorage(rootRef: FirebaseFirestore.DocumentReference): Promise<void> {
    const markerRef = rootRef.collection('meta').doc('HOAHONG_RECORDS');
    const markerSnap = await markerRef.get();
    const recordsRef = rootRef.collection('hoaHongRecords');

    const snapshot = await recordsRef.get();
    const docs = snapshot.docs;
    const ids = new Set<string>();
    const records: HoaHong[] = [];
    for (const doc of docs) {
      const record = restoreFirestoreValue(doc.data()?.record) as HoaHong | undefined;
      const id = String(record?.HoaHongID || '').trim();
      if (!record || !id || id !== doc.id || ids.has(id)) {
        throw new Error(`[Firebase] Invalid/duplicate HOAHONG record in Firestore document ${doc.id}. Refusing unsafe migration/load.`);
      }
      ids.add(id);
      records.push(record);
    }

    if (markerSnap.exists && markerSnap.data()?.version === 1) {
      const expectedCount = Number(markerSnap.data()?.recordCount);
      if (!Number.isInteger(expectedCount) || expectedCount < 0 || records.length !== expectedCount) {
        throw new Error(`[Firebase] HOAHONG record count mismatch: marker=${expectedCount}, records=${records.length}. Refusing unsafe startup.`);
      }
      this.db.HOAHONG = records;
      this.hoaHongRecordStorageEnabled = true;
      this.captureHoaHongRecordSnapshots();
      console.log('[Firebase] HOAHONG record storage loaded and verified:', records.length);
      return;
    }

    // No published marker means the legacy table remains authoritative. Refuse
    // to overwrite/delete orphaned documents from an interrupted/unknown run.
    const legacyRecords = Array.isArray(this.db.HOAHONG) ? this.db.HOAHONG : [];
    const legacyById = new Map<string, HoaHong>();
    for (const record of legacyRecords) {
      const id = String(record?.HoaHongID || '').trim();
      if (!id || legacyById.has(id)) {
        throw new Error('[Firebase] Legacy HOAHONG contains a missing or duplicate HoaHongID. Migration stopped without changing the legacy table.');
      }
      legacyById.set(id, record);
    }
    for (const id of ids) {
      if (!legacyById.has(id)) {
        throw new Error(`[Firebase] Found orphan HOAHONG record ${id} without a migration marker. No records were deleted; manual reconciliation is required.`);
      }
    }

    const batchSize = 350;
    const source = Array.from(legacyById.entries());
    for (let offset = 0; offset < source.length; offset += batchSize) {
      const slice = source.slice(offset, offset + batchSize);
      await this.firestore!.runTransaction(async (transaction) => {
        await this.assertFirestoreWriterLease(transaction);
        for (const [id, record] of slice) {
          transaction.set(recordsRef.doc(id), {
            record: JSON.stringify(sanitizeFirestoreValue(record)),
            updatedAt: new Date().toISOString(),
          }, { merge: false });
        }
      });
    }

    // Verify the exact ID set and record payloads before publishing the marker.
    const verify = await recordsRef.get();
    if (verify.size !== legacyById.size) {
      throw new Error(`[Firebase] HOAHONG migration verification failed: expected ${legacyById.size}, got ${verify.size}. Legacy table remains authoritative.`);
    }
    for (const doc of verify.docs) {
      const expected = legacyById.get(doc.id);
      const storedActual = doc.data()?.record;
      const actual = restoreFirestoreValue(typeof storedActual === 'string' ? JSON.parse(storedActual) : storedActual);
      if (!expected || JSON.stringify(actual) !== JSON.stringify(expected)) {
        throw new Error(`[Firebase] HOAHONG migration content verification failed for ${doc.id}. Legacy table remains authoritative.`);
      }
    }

    await this.firestore!.runTransaction(async (transaction) => {
      await this.assertFirestoreWriterLease(transaction);
      transaction.set(markerRef, {
        version: 1,
        recordCount: legacyById.size,
        migratedAt: new Date().toISOString(),
        legacyTableRetained: true,
        verification: 'exact-id-and-payload-match',
      }, { merge: false });
    });
    this.db.HOAHONG = legacyRecords;
    this.hoaHongRecordStorageEnabled = true;
    this.captureHoaHongRecordSnapshots();
    console.log('[Firebase] HOAHONG record migration fully verified:', legacyById.size);
  }

  private captureHoaHongRecordSnapshots(): void {
    this.hoaHongPersistedSnapshots.clear();
    this.hoaHongDirtyIds.clear();
    this.hoaHongDeletedIds.clear();
    for (const record of this.db.HOAHONG || []) {
      if (record.HoaHongID) {
        this.hoaHongPersistedSnapshots.set(String(record.HoaHongID), JSON.stringify(record));
      }
    }
  }

  private async persistHoaHongRecordChanges(): Promise<void> {
    if (!this.firestore || !this.hoaHongRecordStorageEnabled) {
      throw new Error('[Firebase] HOAHONG record storage is not initialized.');
    }
    const rootRef = this.firestore.collection(this.firestoreCollection).doc(this.firestoreDocument);
    const recordsRef = rootRef.collection('hoaHongRecords');
    const writes: Array<{ id: string; record?: HoaHong }> = [];
    for (const id of this.hoaHongDirtyIds) {
      const record = this.db.HOAHONG.find((item) => String(item.HoaHongID) === id);
      if (!record) throw new Error(`[Firebase] Dirty HOAHONG record ${id} is missing; refusing partial write.`);
      writes.push({ id, record });
    }
    for (const id of this.hoaHongDeletedIds) writes.push({ id });
    if (writes.length === 0) return;

    const batchSize = 350;
    for (let offset = 0; offset < writes.length; offset += batchSize) {
      const slice = writes.slice(offset, offset + batchSize);
      await this.firestore.runTransaction(async (transaction) => {
        await this.assertFirestoreWriterLease(transaction);
        for (const item of slice) {
          const ref = recordsRef.doc(item.id);
          if (item.record) {
            transaction.set(ref, {
              record: JSON.stringify(sanitizeFirestoreValue(item.record)),
              updatedAt: new Date().toISOString(),
            }, { merge: false });
          } else {
            transaction.delete(ref);
          }
        }
      });
    }
    for (const item of writes) {
      if (item.record) this.hoaHongPersistedSnapshots.set(item.id, JSON.stringify(item.record));
      else this.hoaHongPersistedSnapshots.delete(item.id);
    }
    // Keep the migration marker's count current so the next server startup can
    // validate the live collection after creates/deletes, not just initial size.
    const markerRef = rootRef.collection('meta').doc('HOAHONG_RECORDS');
    await this.firestore.runTransaction(async (transaction) => {
      await this.assertFirestoreWriterLease(transaction);
      transaction.set(markerRef, {
        version: 1,
        recordCount: this.db.HOAHONG.length,
        countUpdatedAt: new Date().toISOString(),
        legacyTableRetained: true,
      }, { merge: true });
    });
    this.hoaHongDirtyIds.clear();
    this.hoaHongDeletedIds.clear();
    console.log('[Firebase] HOAHONG record changes committed:', writes.length);
  }

  private async loadHoaHongMutationDeltas(rootRef: FirebaseFirestore.DocumentReference, checkpoint?: string): Promise<void> {
    let query: FirebaseFirestore.Query = rootRef.collection('hoaHongMutations');
    if (checkpoint) query = query.where('updatedAt', '>', checkpoint);
    const snapshot = await query.get();
    if (snapshot.empty) return;
    const byId = new Map((this.db.HOAHONG || []).map((record) => [String(record.HoaHongID), record]));
    for (const doc of snapshot.docs) {
      const payload = doc.data() || {};
      if (payload.deleted === true) {
        byId.delete(doc.id);
        continue;
      }
      let storedRecord = payload.record;
      // A manifest left as chunkedPending means the oversized record's parts were
      // never committed (older builds wrote the placeholder but skipped the parts).
      // It carries no data, so keep the last verified record instead of refusing
      // to start; the next save of this record rewrites it with its chunks.
      if (payload.chunkedPending === true && payload.chunked !== true && storedRecord === undefined) {
        console.error(`[Firebase] HOAHONG delta ${doc.id} is an incomplete chunked write with no data; keeping the previously stored record.`, { hasBaseRecord: byId.has(doc.id) });
        continue;
      }
      // Oversized commission mutation records are stored as a manifest plus chunk documents.
      if (payload.chunked === true && Number.isInteger(payload.chunkCount) && payload.chunkCount > 0) {
        const chunkSnapshot = await rootRef.collection('hoaHongMutationChunks').doc(doc.id).collection('parts').get();
        const parts = new Map<number, string>();
        for (const chunkDoc of chunkSnapshot.docs) {
          const chunkData = chunkDoc.data() || {};
          if (typeof chunkData.data === 'string' && Number.isInteger(chunkData.index)) parts.set(chunkData.index, chunkData.data);
        }
        if (parts.size !== payload.chunkCount) throw new Error(`[Firebase] Incomplete HOAHONG chunks for ${doc.id}; refusing unsafe startup.`);
        storedRecord = Array.from({ length: payload.chunkCount }, (_, index) => {
          const part = parts.get(index);
          if (part === undefined) throw new Error(`[Firebase] Missing HOAHONG chunk ${index} for ${doc.id}.`);
          return part;
        }).join('');
      }
      const record = restoreFirestoreValue(typeof storedRecord === 'string' ? JSON.parse(storedRecord) : storedRecord) as HoaHong | undefined;
      if (!record || String(record.HoaHongID || '') !== doc.id) {
        throw new Error(`[Firebase] Invalid HOAHONG mutation delta ${doc.id}; refusing unsafe startup.`);
      }
      byId.set(doc.id, record);
    }
    this.db.HOAHONG = Array.from(byId.values());
  }

  private async persistHoaHongMutationDeltas(): Promise<void> {
    if (!this.firestore) throw new Error('[Firebase] Firestore unavailable for HOAHONG delta writes.');
    const rootRef = this.firestore.collection(this.firestoreCollection).doc(this.firestoreDocument);
    const collection = rootRef.collection('hoaHongMutations');
    const writes: Array<{ id: string; record?: HoaHong; deleted: boolean }> = [];
    for (const id of this.hoaHongDirtyIds) {
      const record = this.db.HOAHONG.find((item) => String(item.HoaHongID) === id);
      if (!record) throw new Error(`[Firebase] Dirty HOAHONG record ${id} is missing; refusing partial write.`);
      writes.push({ id, record, deleted: false });
    }
    for (const id of this.hoaHongDeletedIds) writes.push({ id, deleted: true });
    if (!writes.length) return;
    // Batch changed commission documents instead of opening one Firestore
    // transaction per record. A single approval can update the commission row
    // plus several linked rows for the same employee/month.
    const BATCH_SIZE = 400; // Leave headroom below Firestore's 500-write limit.
    for (let offset = 0; offset < writes.length; offset += BATCH_SIZE) {
      const batchItems = writes.slice(offset, offset + BATCH_SIZE);
      await this.firestore.runTransaction(async (transaction) => {
        await this.assertFirestoreWriterLease(transaction);
        const updatedAt = new Date().toISOString();
        for (const item of batchItems) {
          const ref = collection.doc(item.id);
          if (item.deleted) {
            transaction.set(ref, { deleted: true, updatedAt }, { merge: false });
          } else {
            const serialized = JSON.stringify(sanitizeFirestoreValue(item.record));
            // Firestore document limit is ~1 MiB. Keep inline payloads comfortably below it;
            // split large commission JSON across dedicated chunk documents.
            const CHUNK_SIZE = 350000;
            if (Buffer.byteLength(serialized, 'utf8') <= CHUNK_SIZE) {
              transaction.set(ref, { deleted: false, record: serialized, updatedAt }, { merge: false });
            } else {
              // Slice by characters but keep each part well under Firestore's 1 MiB
              // document limit even for 3-byte Vietnamese UTF-8 characters, and never
              // split a surrogate pair across parts.
              const PART_CHARS = 250000;
              const parts: string[] = [];
              for (let start = 0; start < serialized.length;) {
                let end = Math.min(start + PART_CHARS, serialized.length);
                const last = serialized.charCodeAt(end - 1);
                if (end < serialized.length && last >= 0xd800 && last <= 0xdbff) end -= 1;
                parts.push(serialized.slice(start, end));
                start = end;
              }
              transaction.set(ref, { deleted: false, chunkedPending: true, updatedAt }, { merge: false });
              (item as any)._parts = parts;
            }
          }
        }
      });
    }
    // Write oversized payload parts first, then publish each manifest only after all parts are committed.
    for (const item of writes as any[]) {
      const parts: string[] | undefined = item._parts;
      if (!parts) continue;
      const partsRef = rootRef.collection('hoaHongMutationChunks').doc(item.id).collection('parts');
      for (let offset = 0; offset < parts.length; offset += 400) {
        const batch = this.firestore.batch();
        for (let index = offset; index < Math.min(offset + 400, parts.length); index++) {
          batch.set(partsRef.doc(String(index)), { index, data: parts[index] });
        }
        await batch.commit();
      }
      await this.firestore.runTransaction(async (transaction) => {
        await this.assertFirestoreWriterLease(transaction);
        transaction.set(rootRef.collection('hoaHongMutations').doc(item.id), { deleted: false, chunked: true, chunkCount: parts.length, updatedAt: new Date().toISOString() }, { merge: false });
      });
    }
    for (const item of writes) {
      if (item.record) this.hoaHongPersistedSnapshots.set(item.id, JSON.stringify(item.record));
      else this.hoaHongPersistedSnapshots.delete(item.id);
    }
    this.hoaHongDirtyIds.clear();
    this.hoaHongDeletedIds.clear();
    console.info('[Firebase] HOAHONG incremental mutations committed:', writes.length);
  }

  private async loadRecordMutationDeltas<T extends Record<string, any>>(
    rootRef: FirebaseFirestore.DocumentReference,
    collectionName: string,
    baseRecords: T[],
    idField: string,
    limit?: number,
    checkpoint?: string
  ): Promise<T[]> {
    let query: FirebaseFirestore.Query = rootRef.collection(collectionName);
    if (checkpoint) query = query.where('updatedAt', '>', checkpoint);
    if (limit) query = query.orderBy('updatedAt', 'desc').limit(limit);
    const snapshot = await query.get();
    const byId = new Map(baseRecords.map((record) => [String(record[idField]), record]));
    // For limited append-only logs, apply oldest-to-newest so the final map keeps the newest state.
    const docs = limit ? [...snapshot.docs].reverse() : snapshot.docs;
    for (const doc of docs) {
      const payload = doc.data() || {};
      if (payload.deleted === true) { byId.delete(doc.id); continue; }
      let storedRecord: any = payload.record;
      // QUAN_LY can contain heterogeneous legacy/custom fields. Keep each delta
      // as JSON text in Firestore to avoid gRPC INVALID_ARGUMENT nested-entity
      // errors; older object-shaped delta documents remain readable.
      if (collectionName === 'quanLyMutations' && typeof storedRecord === 'string') {
        try { storedRecord = JSON.parse(storedRecord); }
        catch { throw new Error(`[Firebase] Invalid JSON in ${collectionName} delta ${doc.id}; refusing unsafe startup.`); }
      }
      const record = restoreFirestoreValue(storedRecord) as T | undefined;
      if (!record || String(record[idField] || '') !== doc.id) {
        throw new Error(`[Firebase] Invalid ${collectionName} mutation delta ${doc.id}; refusing unsafe startup.`);
      }
      byId.set(doc.id, record);
    }
    const merged = Array.from(byId.values());
    if (limit) {
      merged.sort((a, b) => String(b['ThoiGian'] || '').localeCompare(String(a['ThoiGian'] || '')));
      return merged.slice(0, limit);
    }
    return merged;
  }

  private async persistRecordMutationDeltas(
    collectionName: string,
    dirtyIds: Set<string>,
    deletedIds: Set<string>,
    records: Array<Record<string, any>>,
    idField: string
  ): Promise<void> {
    if (!this.firestore) throw new Error(`[Firebase] Firestore unavailable for ${collectionName} delta writes.`);
    const rootRef = this.firestore.collection(this.firestoreCollection).doc(this.firestoreDocument);
    const collection = rootRef.collection(collectionName);
    const writes: Array<{ id: string; record?: Record<string, any>; deleted: boolean }> = [];
    for (const id of dirtyIds) {
      const record = records.find((item) => String(item[idField]) === id);
      if (!record) {
        // Audit logs are a bounded rolling list and can be trimmed or restored
        // independently of delta tracking. A stale audit delta must not block
        // unrelated durable mutations (payroll approvals, restore, etc.).
        // Only prune the missing audit delta; never prune other table deltas.
        if (collectionName === 'auditLogMutations') {
          console.warn('[Firebase] Pruning stale audit-log dirty ID with no in-memory record:', id);
          dirtyIds.delete(id);
          continue;
        }
        throw new Error(`[Firebase] Dirty ${collectionName} record ${id} is missing; refusing partial write.`);
      }
      writes.push({ id, record, deleted: false });
    }
    for (const id of deletedIds) writes.push({ id, deleted: true });
    if (!writes.length) return;
    const BATCH_SIZE = 400;
    for (let offset = 0; offset < writes.length; offset += BATCH_SIZE) {
      const batchItems = writes.slice(offset, offset + BATCH_SIZE);
      await this.firestore.runTransaction(async (transaction) => {
        await this.assertFirestoreWriterLease(transaction);
        const updatedAt = new Date().toISOString();
        for (const item of batchItems) {
          const ref = collection.doc(item.id);
          let safeRecord: any = undefined;
          if (!item.deleted) {
            // Firestore's gRPC serializer can reject non-plain nested entities
            // (for example objects carrying custom prototypes). Normalize the
            // sanitized record through JSON before sending it to Firestore.
            const sanitized = sanitizeFirestoreValue(item.record);
            try {
              safeRecord = JSON.parse(JSON.stringify(sanitized));
              // Store contract/cashflow/work records as a JSON string, not a
              // nested Firestore entity. This avoids Firestore rejecting mixed
              // nested values while preserving the full JSON data losslessly.
              if (collectionName === 'quanLyMutations') {
                safeRecord = JSON.stringify(restoreFirestoreValue(safeRecord));
              }
            } catch (serializationError: any) {
              throw new Error(`[Firebase] Cannot serialize ${collectionName} record ${item.id}: ${serializationError?.message || serializationError}`);
            }
          }
          transaction.set(ref, item.deleted
            ? { deleted: true, updatedAt }
            : { deleted: false, record: safeRecord, updatedAt }, { merge: false });
        }
      });
    }
    dirtyIds.clear();
    deletedIds.clear();
    console.info(`[Firebase] ${collectionName} incremental mutations committed:`, writes.length);
  }

  private captureFirestoreSnapshots(): void {
    for (const table of this.firestoreTables) {
      this.firestorePersistedSnapshots[table] = JSON.stringify((this.db as any)[table]);
    }
  }

  private getChangedFirestoreTables(): (typeof this.firestoreTables)[number][] {
    return this.firestoreTables.filter((table) => {
      // High-churn/history tables use record-level deltas, never full-table rewrites.
      if (table === 'HOAHONG' || table === 'AUDIT_LOG' || table === 'QUAN_LY' || table === 'CHAMCONG') return false;
      const current = JSON.stringify((this.db as any)[table]);
      return current !== this.firestorePersistedSnapshots[table];
    });
  }


  /**
   * Fast path for routine mutations (approvals, small edits): commit every
   * changed small table plus all record-level deltas in ONE lease-checked
   * Firestore transaction instead of 2-5 sequential transactions. Each
   * transaction is a lease read + commit round-trip to Firestore, so merging
   * them is what makes an approval return quickly. Document shapes are
   * identical to the sequential path, so loading is unaffected.
   *
   * Returns false (nothing written) when the mutation is too large for one
   * transaction; the caller then uses the sequential path.
   */
  private async tryPersistCombinedMutation(
    changedTables: readonly (typeof this.firestoreTables)[number][]
  ): Promise<boolean> {
    if (!this.firestore) return false;
    const rootRef = this.firestore.collection(this.firestoreCollection).doc(this.firestoreDocument);
    const PART_SIZE = 200000;
    const MAX_WRITES = 450; // Firestore allows 500 writes per transaction.
    const MAX_BYTES = 7 * 1024 * 1024; // Request limit is 10 MiB.

    type DeltaCheckpointTable = 'HOAHONG' | 'QUAN_LY' | 'CHAMCONG';
    const tableWrites: Array<{ table: FirestoreTableName; data: any; jsonString: boolean; snapshot: string }> = [];
    let totalBytes = 0;
    for (const table of changedTables) {
      const value = (this.db as any)[table];
      if (value === undefined) continue;
      const snapshot = JSON.stringify(value);
      const serialized = JSON.stringify(sanitizeFirestoreValue(value));
      const bytes = Buffer.byteLength(serialized, 'utf8');
      if (bytes > 150000) {
        // Same rule as persistToFirestoreNow: only tables that fit a single
        // document are stored inline. Chunked tables use the sequential path.
        const buffer = Buffer.from(serialized, 'utf8');
        const encodedLength = Math.min(buffer.toString('base64').length, gzipSync(buffer).toString('base64').length);
        if (encodedLength > PART_SIZE) return false;
      }
      totalBytes += bytes;
      const jsonString = table === 'QUAN_LY' && bytes <= 150000;
      tableWrites.push({ table, data: jsonString ? serialized : JSON.parse(serialized), jsonString, snapshot });
    }

    type DeltaWrite = {
      ref: FirebaseFirestore.DocumentReference;
      payload: (updatedAt: string) => Record<string, any>;
      id: string;
      deleted: boolean;
      snapshot?: string;
      dirtyIds: Set<string>;
      deletedIds: Set<string>;
      records: Array<Record<string, any>>;
      idField: string;
      hoaHong: boolean;
    };
    const deltaWrites: DeltaWrite[] = [];
    const groups = [
      { collectionName: 'hoaHongMutations', dirtyIds: this.hoaHongDirtyIds, deletedIds: this.hoaHongDeletedIds, records: this.db.HOAHONG as any[], idField: 'HoaHongID' },
      { collectionName: 'chamCongMutations', dirtyIds: this.chamCongDirtyIds, deletedIds: this.chamCongDeletedIds, records: this.db.CHAMCONG as any[], idField: 'ChamCongID' },
      { collectionName: 'auditLogMutations', dirtyIds: this.auditDirtyIds, deletedIds: new Set<string>(), records: this.db.AUDIT_LOG as any[], idField: 'LogID' },
      { collectionName: 'quanLyMutations', dirtyIds: this.quanLyDirtyIds, deletedIds: this.quanLyDeletedIds, records: this.db.QUAN_LY as any[], idField: 'QuanLyID' },
    ];
    for (const group of groups) {
      if (group.dirtyIds.size === 0 && group.deletedIds.size === 0) continue;
      const collection = rootRef.collection(group.collectionName);
      const byId = new Map(group.records.map((record) => [String(record[group.idField]), record]));
      const hoaHong = group.collectionName === 'hoaHongMutations';
      for (const id of group.dirtyIds) {
        const record = byId.get(id);
        // Missing records and oversized commissions keep the existing
        // sequential handling (pruning/erroring) unchanged.
        if (!record) return false;
        const snapshot = JSON.stringify(record);
        const sanitized = sanitizeFirestoreValue(record);
        let stored: any;
        if (hoaHong) {
          stored = JSON.stringify(sanitized);
          if (Buffer.byteLength(stored, 'utf8') > 350000) return false;
        } else {
          stored = JSON.parse(JSON.stringify(sanitized));
          if (group.collectionName === 'quanLyMutations') stored = JSON.stringify(restoreFirestoreValue(stored));
        }
        totalBytes += typeof stored === 'string' ? stored.length : snapshot.length;
        deltaWrites.push({
          ref: collection.doc(id),
          payload: (updatedAt) => ({ deleted: false, record: stored, updatedAt }),
          id, deleted: false, snapshot, hoaHong,
          dirtyIds: group.dirtyIds, deletedIds: group.deletedIds, records: group.records, idField: group.idField,
        });
      }
      for (const id of group.deletedIds) {
        deltaWrites.push({
          ref: collection.doc(id),
          payload: (updatedAt) => ({ deleted: true, updatedAt }),
          id, deleted: true, hoaHong,
          dirtyIds: group.dirtyIds, deletedIds: group.deletedIds, records: group.records, idField: group.idField,
        });
      }
    }

    if (tableWrites.length === 0 && deltaWrites.length === 0) return true;
    if (tableWrites.length + deltaWrites.length + 1 > MAX_WRITES || totalBytes > MAX_BYTES) return false;

    const committedAt = new Date().toISOString();
    await this.firestore.runTransaction(async (transaction) => {
      await this.assertFirestoreWriterLease(transaction);
      for (const item of tableWrites) {
        const checkpoint = this.firestoreDeltaCheckpoints[item.table as DeltaCheckpointTable];
        const extra = checkpoint ? { deltaCheckpoint: checkpoint } : {};
        const tableRef = rootRef.collection('tables').doc(item.table);
        transaction.set(tableRef, item.jsonString
          ? { storage: 'json-string', dataJson: item.data, updatedAt: committedAt, ...extra }
          : { data: item.data, updatedAt: committedAt, ...extra }, { merge: false });
      }
      if (tableWrites.length > 0) {
        transaction.set(rootRef, {
          __schemaVersion: 3,
          __updatedAt: committedAt,
          __storage: 'Firestore split tables',
        }, { merge: true });
      }
      for (const item of deltaWrites) transaction.set(item.ref, item.payload(committedAt), { merge: false });
    });

    // Mark only what was actually committed as clean. A record changed again
    // by a request that arrived while this transaction was in flight stays
    // dirty so the next save persists its newer content.
    for (const item of tableWrites) this.firestorePersistedSnapshots[item.table] = item.snapshot;
    for (const item of deltaWrites) {
      if (item.deleted) {
        const stillDeleted = !item.records.some((record) => String(record[item.idField]) === item.id);
        if (stillDeleted) item.deletedIds.delete(item.id);
        if (item.hoaHong) this.hoaHongPersistedSnapshots.delete(item.id);
        continue;
      }
      const current = item.records.find((record) => String(record[item.idField]) === item.id);
      if (current && JSON.stringify(current) === item.snapshot) item.dirtyIds.delete(item.id);
      if (item.hoaHong && item.snapshot) this.hoaHongPersistedSnapshots.set(item.id, item.snapshot);
    }
    return true;
  }
  private async persistToFirestoreNow(
    tablesToWrite: readonly (typeof this.firestoreTables)[number][] = this.firestoreTables,
    deltaCheckpoints: Partial<Record<'HOAHONG' | 'QUAN_LY' | 'CHAMCONG', string>> = {}
  ): Promise<void> {
    if (!this.firestoreEnabled || !this.firestore || tablesToWrite.length === 0) return;

    const rootRef = this.firestore.collection(this.firestoreCollection).doc(this.firestoreDocument);
    const committedAt = new Date().toISOString();
    const PART_SIZE = 200000;
    const smallTables: Array<{ table: FirestoreTableName; data: any; bytes: number; jsonString?: boolean }> = [];
    const largeTables: Array<{ table: FirestoreTableName; encoded: string; bytes: number; encoding: string }> = [];

    try {
      // Prepare changed tables once. Small tables are committed together in one
      // lease-checked transaction to avoid one network round-trip per table.
      for (const table of tablesToWrite) {
        const value = (this.db as any)[table];
        if (value === undefined) continue;
        const serialized = JSON.stringify(sanitizeFirestoreValue(value));
        const bytes = Buffer.byteLength(serialized, 'utf8');
        // Small tables are safely below Firestore's document limit. Do not spend
        // CPU/base64 allocations compressing them: only large tables need chunk
        // encoding. This keeps routine approval writes lighter on small Render
        // instances while preserving the exact Firestore schema and data.
        if (bytes <= 150000) {
          if (table === 'QUAN_LY') {
            // Avoid Firestore's nested-entity validation on heterogeneous records.
            // JSON text is lossless for the existing JSON-backed database model.
            smallTables.push({ table, data: serialized, bytes, jsonString: true });
          } else {
            smallTables.push({ table, data: JSON.parse(serialized), bytes });
          }
          continue;
        }

        // Compress only larger JSON tables before chunking to reduce Firestore
        // writes and network latency. Small tables retain native Firestore data.
        const buffer = Buffer.from(serialized, 'utf8');
        const rawEncoded = buffer.toString('base64');
        const compressedEncoded = gzipSync(buffer).toString('base64');
        const encoded = compressedEncoded.length < rawEncoded.length ? compressedEncoded : rawEncoded;
        const encoding = encoded === compressedEncoded ? 'gzip-base64' : 'base64';
        if (encoded.length <= PART_SIZE) {
          smallTables.push({ table, data: JSON.parse(serialized), bytes });
        } else {
          largeTables.push({ table, encoded, bytes, encoding });
        }
      }

      if (smallTables.length > 0) {
        // Each document is below 1 MiB and the aggregate is kept comfortably
        // below Firestore's 10 MiB transaction request limit.
        const aggregateBytes = smallTables.reduce((sum, item) => sum + item.bytes, 0);
        if (aggregateBytes > 7 * 1024 * 1024) {
          throw new Error(`Small Firestore table batch is too large (${aggregateBytes} bytes); refusing unsafe combined write.`);
        }
        await this.firestore.runTransaction(async (transaction) => {
          await this.assertFirestoreWriterLease(transaction);
          for (const item of smallTables) {
            const tableRef = rootRef.collection('tables').doc(item.table);
            if (item.jsonString) {
              transaction.set(tableRef, {
                storage: 'json-string',
                dataJson: item.data,
                updatedAt: committedAt,
                ...((deltaCheckpoints[item.table as 'HOAHONG' | 'QUAN_LY' | 'CHAMCONG'] || this.firestoreDeltaCheckpoints[item.table as 'HOAHONG' | 'QUAN_LY' | 'CHAMCONG'])
                  ? { deltaCheckpoint: (deltaCheckpoints[item.table as 'HOAHONG' | 'QUAN_LY' | 'CHAMCONG'] || this.firestoreDeltaCheckpoints[item.table as 'HOAHONG' | 'QUAN_LY' | 'CHAMCONG']) } : {}),
              }, { merge: false });
            } else {
              transaction.set(
                tableRef,
                {
                  data: item.data,
                  updatedAt: committedAt,
                  ...((deltaCheckpoints[item.table as 'HOAHONG' | 'QUAN_LY' | 'CHAMCONG'] || this.firestoreDeltaCheckpoints[item.table as 'HOAHONG' | 'QUAN_LY' | 'CHAMCONG'])
                    ? { deltaCheckpoint: (deltaCheckpoints[item.table as 'HOAHONG' | 'QUAN_LY' | 'CHAMCONG'] || this.firestoreDeltaCheckpoints[item.table as 'HOAHONG' | 'QUAN_LY' | 'CHAMCONG']) } : {}),
                },
                { merge: false }
              );
            }
          }
          transaction.set(rootRef, {
            __schemaVersion: 3,
            __updatedAt: committedAt,
            __storage: 'Firestore split tables',
          }, { merge: true });
        });
        for (const item of smallTables) {
          console.log('[Firebase] TABLE SAVE COMMITTED:', item.table, {
            bytes: item.bytes,
            chunks: 0,
          });
        }
      }

      // Large tables are written as immutable chunks, then atomically switched
      // by updating each table's metadata only after every chunk has committed.
      // Process at most two large tables concurrently: this avoids serial waits
      // for unrelated tables while keeping memory and Firestore transaction load bounded.
      const persistLargeTable = async (item: typeof largeTables[number]) => {
        const parts: string[] = [];
        for (let offset = 0; offset < item.encoded.length; offset += PART_SIZE) {
          parts.push(item.encoded.slice(offset, offset + PART_SIZE));
        }

        const revision = committedAt.replace(/[^0-9A-Za-z]/g, '') + '-' +
          Math.random().toString(36).slice(2, 8);
        const tableRef = rootRef.collection('tables').doc(item.table);
        const versionRef = tableRef.collection('versions').doc(revision);
        const PARTS_PER_TRANSACTION = 25;
        const chunkBatches: Array<{ offset: number; payloads: string[] }> = [];
        for (let offset = 0; offset < parts.length; offset += PARTS_PER_TRANSACTION) {
          chunkBatches.push({
            offset,
            payloads: parts.slice(offset, offset + PARTS_PER_TRANSACTION),
          });
        }

        await Promise.all(chunkBatches.map(async ({ offset, payloads }) => {
          await this.firestore!.runTransaction(async (transaction) => {
            await this.assertFirestoreWriterLease(transaction);
            payloads.forEach((payload, batchIndex) => {
              const partIndex = offset + batchIndex;
              transaction.set(
                versionRef.collection('parts').doc(String(partIndex).padStart(6, '0')),
                { payload, index: partIndex, revision, updatedAt: committedAt },
                { merge: false }
              );
            });
          });
        }));

        // Switch only this table's pointer after all of its immutable chunks
        // are durable. Do not update the shared root document here; doing so in
        // parallel creates avoidable transaction contention between tables.
        await this.firestore!.runTransaction(async (transaction) => {
          await this.assertFirestoreWriterLease(transaction);
          transaction.set(tableRef, {
            storage: 'chunked-json-base64',
            encoding: item.encoding,
            revision,
            chunkCount: parts.length,
            updatedAt: committedAt,
            ...((deltaCheckpoints[item.table as 'HOAHONG' | 'QUAN_LY' | 'CHAMCONG'] || this.firestoreDeltaCheckpoints[item.table as 'HOAHONG' | 'QUAN_LY' | 'CHAMCONG'])
              ? { deltaCheckpoint: (deltaCheckpoints[item.table as 'HOAHONG' | 'QUAN_LY' | 'CHAMCONG'] || this.firestoreDeltaCheckpoints[item.table as 'HOAHONG' | 'QUAN_LY' | 'CHAMCONG']) } : {}),
          }, { merge: false });
        });

        console.log('[Firebase] TABLE SAVE COMMITTED:', item.table, {
          bytes: item.bytes,
          chunks: parts.length,
        });
      };

      for (let offset = 0; offset < largeTables.length; offset += 2) {
        await Promise.all(largeTables.slice(offset, offset + 2).map(persistLargeTable));
      }

      if (largeTables.length > 0) {
        // Publish the root timestamp once after all large-table pointers have
        // switched successfully. Readers continue using the existing schema.
        await this.firestore.runTransaction(async (transaction) => {
          await this.assertFirestoreWriterLease(transaction);
          transaction.set(rootRef, {
            __schemaVersion: 3,
            __updatedAt: committedAt,
            __storage: 'Firestore split tables',
          }, { merge: true });
        });
      }

      for (const table of tablesToWrite) {
        this.firestorePersistedSnapshots[table] = JSON.stringify((this.db as any)[table]);
      }
    } catch (err) {
      console.error('[Firebase] Firestore save error:', err);
      throw err;
    }
  }

  private queueFirestoreSave() {
    if (!this.firestoreEnabled || !this.firestore) return;
    // Do not coalesce writes behind a shared boolean: a second edit made
    // during an in-flight Firestore batch could otherwise be skipped.
    this.firestoreSaveQueue = this.firestoreSaveQueue
      .then(() => this.persistToFirestoreNow())
      .catch((err) => {
        console.error('[Firebase] Firestore queued save error:', err);
      });
  }

  private saveSync() {
    try {
      const tempPath = `${DB_FILE}.tmp`;
      fs.writeFileSync(tempPath, JSON.stringify(this.db, null, 2), 'utf-8');
      fs.renameSync(tempPath, DB_FILE);
    } catch (e) {
      console.error('Database write error:', e);
    }
  }

  public save() {
    // In production Firestore is authoritative and every API mutation is
    // committed by the server-wide saveAndVerify barrier. Avoid synchronously
    // serializing and writing the entire database.json on every small mutation:
    // that blocks Node's event loop and makes approvals/forms feel frozen.
    // Keep the local JSON cache for development only.
    if (process.env.NODE_ENV !== 'production') this.saveSync();
  }

  /** Persist once to Firestore before an API reports a successful mutation. */
  public async saveAndVerify(): Promise<void> {
    await this.readyPromise;
    if (!this.firestoreEnabled || !this.firestore) {
      throw new Error('Firebase Firestore chưa kết nối; dữ liệu chưa được xác nhận lưu trên đám mây.');
    }
    // Firestore is the production source of truth. Do not write the full
    // local JSON cache synchronously here; the verified Firestore commit below
    // is the durability barrier before a successful API response.

    // The Firestore transaction commit is the durable-write confirmation.
    // Avoid an additional 11-document read-back on every small edit/delete:
    // it added noticeable latency without making the committed transaction safer.
    const requestStartedAt = Date.now();
    const write = this.firestoreSaveQueue
      .catch((previousError) => {
        console.error('[Firebase] Recovering after previous queued write failure:', previousError);
      })
      .then(async () => {
        const queueWaitMs = Date.now() - requestStartedAt;
        const diffStartedAt = Date.now();
        const changedTables = this.getChangedFirestoreTables();
        const diffMs = Date.now() - diffStartedAt;
        const hoaHongChanged = this.hoaHongDirtyIds.size > 0 || this.hoaHongDeletedIds.size > 0;
        const persistStartedAt = Date.now();
        // One transaction for the whole mutation when it fits; otherwise the
        // original sequential path (chunked tables, huge batches, edge cases).
        const combined = await this.tryPersistCombinedMutation(changedTables);
        if (!combined) {
          if (changedTables.length > 0) {
            await this.persistToFirestoreNow(changedTables);
          }
          if (hoaHongChanged) await this.persistHoaHongMutationDeltas();
          if (this.chamCongDirtyIds.size > 0 || this.chamCongDeletedIds.size > 0) await this.persistRecordMutationDeltas('chamCongMutations', this.chamCongDirtyIds, this.chamCongDeletedIds, this.db.CHAMCONG as any, 'ChamCongID');
          if (this.auditDirtyIds.size > 0) await this.persistRecordMutationDeltas('auditLogMutations', this.auditDirtyIds, new Set<string>(), this.db.AUDIT_LOG as any, 'LogID');
          if (this.quanLyDirtyIds.size > 0 || this.quanLyDeletedIds.size > 0) await this.persistRecordMutationDeltas('quanLyMutations', this.quanLyDirtyIds, this.quanLyDeletedIds, this.db.QUAN_LY as any, 'QuanLyID');
        }
        console.info('[PERF] firestore-mutation-save', {
          queueWaitMs,
          diffMs,
          combinedTransaction: combined,
          persistMs: Date.now() - persistStartedAt,
          totalMs: Date.now() - requestStartedAt,
          changedTables,
          changedRecordDeltas: { hoaHong: this.hoaHongDirtyIds.size + this.hoaHongDeletedIds.size, chamCong: this.chamCongDirtyIds.size + this.chamCongDeletedIds.size, audit: this.auditDirtyIds.size, quanLy: this.quanLyDirtyIds.size + this.quanLyDeletedIds.size },
          dataCounts: { nhanVien: this.db.NHANVIEN.length, chamCong: this.db.CHAMCONG.length, luong: this.db.LUONG.length, tamUng: this.db.TAM_UNG.length, hoaHong: this.db.HOAHONG.length, quanLy: this.db.QUAN_LY.length },
        });
      });
    this.firestoreSaveQueue = write.catch((err) => {
      console.error('[Firebase] Verified write failed:', err);
    });
    await write;

    console.log('[Firebase] SAVE COMMITTED: changed Firestore tables persisted; project',
      process.env.FIREBASE_EXPECTED_PROJECT_ID || 'hanhpham-manager-new');
  }

  public logAudit(nguoiThucHien: string, email: string, hanhDong: string, chiTiet: string, ip?: string) {
    const log: AuditLog = {
      LogID: `LOG-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 1000)}`,
      NguoiThucHien: nguoiThucHien,
      Email: email,
      HanhDong: hanhDong,
      ChiTiet: chiTiet,
      IP: ip || '127.0.0.1',
      ThoiGian: new Date().toISOString(),
    };
    this.db.AUDIT_LOG.unshift(log);
    this.auditDirtyIds.add(log.LogID);
    // Firestore stores each table in one document (1 MiB limit).
    // Keep the newest 800 audit entries so the audit table cannot block
    // unrelated operations such as approving payroll/commission.
    if (this.db.AUDIT_LOG.length > 800) {
      const removedLogs = this.db.AUDIT_LOG.splice(800);
      // Do not try to persist records trimmed from the in-memory rolling log.
      removedLogs.forEach((item) => this.auditDirtyIds.delete(String(item.LogID)));
    }
    this.save();
    return log;
  }

  public addNotification(tieuDe: string, noiDung: string, loai: 'info' | 'success' | 'warning' | 'alert' = 'info', nhanVienId?: string, lienKetId?: string) {
    const notif: ThongBao = {
      NotificationID: `NOTIF-${Date.now().toString(36)}`,
      NhanVienID: nhanVienId,
      ...(lienKetId ? { LienKetID: lienKetId } : {}),
      TieuDe: tieuDe,
      NoiDung: noiDung,
      Loai: loai,
      DaDoc: false,
      TaoLuc: new Date().toISOString(),
    };
    this.db.NOTIFICATIONS.unshift(notif);
    // Notifications are stored in one Firestore table document. Bound the
    // history to prevent an ever-growing document from exceeding Firestore's
    // 1 MiB document limit and blocking all subsequent writes.
    if (this.db.NOTIFICATIONS.length > 800) {
      this.db.NOTIFICATIONS.length = 800;
    }
    this.save();
    return notif;
  }

  public getTheme(): AppDesignTheme {
    if (!this.db.THEME) {
      this.db.THEME = { ...DEFAULT_THEME };
      this.save();
    }
    return this.db.THEME;
  }

  public updateTheme(updated: Partial<AppDesignTheme>): AppDesignTheme {
    this.db.THEME = { ...this.getTheme(), ...updated };
    this.save();
    return this.db.THEME;
  }

  public resetTheme(): AppDesignTheme {
    this.db.THEME = { ...DEFAULT_THEME };
    this.save();
    return this.db.THEME;
  }

  public refreshKPIs() {
    const today = getZonedParts(new Date()).date;
    const tongNhanVienDangLam = this.db.NHANVIEN.filter((nv) => nv.TrangThai === 'Đang Làm').length;
    const chamCongHomNay = this.db.CHAMCONG.filter((cc) => cc.Ngay === today && cc.CheckIn).length;
    
    const luongChoDuyet = this.db.LUONG
      .filter((l) => l.TrangThai === 'Chờ duyệt' && isPayrollMonthClosed(l.Thang, today))
      .reduce((sum, l) => sum + (l.ThucLanh || 0), 0);
      
    const daThanhToan = this.db.LUONG
      .filter((l) => l.TrangThai === 'Đã thanh toán')
      .reduce((sum, l) => sum + (l.ThucLanh || 0), 0);

    const now = new Date().toISOString();
    this.db.THONGKE = [
      {
        KPI_ID: 'NV',
        TieuDe: 'TỔNG NHÂN VIÊN',
        MoTa: 'Số nhân viên đang làm việc tại studio',
        GiaTri: tongNhanVienDangLam,
        CapNhatLuc: now,
      },
      {
        KPI_ID: 'CC',
        TieuDe: 'CHẤM CÔNG HÔM NAY',
        MoTa: 'Nhân viên đã check-in hôm nay',
        GiaTri: chamCongHomNay,
        CapNhatLuc: now,
      },
      {
        KPI_ID: 'CD',
        TieuDe: 'LƯƠNG CHỜ DUYỆT',
        MoTa: 'Tổng thực lãnh các phiếu lương chờ duyệt',
        GiaTri: luongChoDuyet,
        CapNhatLuc: now,
      },
      {
        KPI_ID: 'TT',
        TieuDe: 'ĐÃ THANH TOÁN',
        MoTa: 'Tổng số tiền lương đã thanh toán',
        GiaTri: daThanhToan,
        CapNhatLuc: now,
      },
    ];
  }

  // NHANVIEN methods
  public getNhanVienList(): NhanVien[] {
    return this.db.NHANVIEN;
  }

  public findNhanVienById(id: string): NhanVien | undefined {
    const matches = this.db.NHANVIEN.filter((nv) => String(nv.NhanVienID || '') === String(id || ''));
    // Never silently select the first person when legacy data contains duplicate IDs.
    return matches.length === 1 ? matches[0] : undefined;
  }

  public findNhanVienByEmail(email: string): NhanVien | undefined {
    const normalized = String(email || '').trim().toLowerCase();
    if (!normalized) return undefined;
    return this.db.NHANVIEN.find(
      (nv) => String(nv.Email || '').trim().toLowerCase() === normalized
    );
  }

  public findNhanVienByUsername(username: string): NhanVien | undefined {
    const normalized = String(username || '').trim().toLowerCase();
    if (!normalized) return undefined;

    return this.db.NHANVIEN.find(
      (nv) => String(nv.TenDangNhap || '').trim().toLowerCase() === normalized
    );
  }

  public createNhanVien(data: Partial<NhanVien>, adminUser: { HoTen: string; Email: string }): NhanVien {
    const employeeName = String(data.HoTen || '').trim();
    if (!employeeName) throw new Error('Vui lòng nhập họ tên nhân viên.');
    const suppliedEmail = String(data.Email || '').trim().toLowerCase();
    if (!suppliedEmail) throw new Error('Vui lòng nhập email nhân viên.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(suppliedEmail)) {
      throw new Error('Email nhân viên không đúng định dạng.');
    }
    // Generate the next unused employee ID; do not assume max+1 is free.
    const usedIds = new Set(this.db.NHANVIEN.map((nv) => String(nv.NhanVienID || '').trim()));
    const existingNumbers = this.db.NHANVIEN.map((nv) => {
      const match = String(nv.NhanVienID || '').match(/\d+/);
      return match ? parseInt(match[0], 10) : 0;
    });
    let nextNum = Math.max(0, ...existingNumbers) + 1;
    let generatedId = `NV${String(nextNum).padStart(3, '0')}`;
    while (usedIds.has(generatedId)) {
      nextNum += 1;
      generatedId = `NV${String(nextNum).padStart(3, '0')}`;
    }

    const tenDangNhap =
      String(data.TenDangNhap || '').trim().toLowerCase() ||
      generatedId.toLowerCase();

    if (!/^[a-zA-Z0-9._-]{3,50}$/.test(tenDangNhap)) {
      throw new Error(
        'Tên đăng nhập phải có ít nhất 3 ký tự và chỉ gồm chữ, số, dấu chấm, gạch dưới hoặc gạch ngang.'
      );
    }

    if (this.findNhanVienByUsername(tenDangNhap)) {
      throw new Error(`Tên đăng nhập "${tenDangNhap}" đã tồn tại trong hệ thống!`);
    }

    // Email may be missing in legacy/imported records. Only enforce uniqueness
    // when a non-empty email is supplied.
    const normalizedEmail = suppliedEmail;
    if (normalizedEmail && this.findNhanVienByEmail(normalizedEmail)) {
      throw new Error(`Email ${normalizedEmail} đã tồn tại trong hệ thống!`);
    }

    const salt = bcrypt.genSaltSync(10);
    const password = data.MatKhau || '123456';
    const hashedPassword = bcrypt.hashSync(password, salt);

    const newNhanVien: NhanVien = {
      NhanVienID: generatedId,
      TenDangNhap: tenDangNhap,
      HoTen: data.HoTen?.trim() || '',
      Email: data.Email?.trim().toLowerCase() || '',
      SDT: data.SDT?.trim() || '',
      ChucVu: data.ChucVu?.trim() || 'Nhân viên',
      LuongCoBan: Number(data.LuongCoBan) || 0,
      NgayVaoLam: data.NgayVaoLam || new Date().toISOString().split('T')[0],
      TrangThai: data.TrangThai || 'Đang Làm',
      AnhNhanVien: data.AnhNhanVien || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=400&q=80',
      Quyen: data.Quyen || 'Nhân viên',
      MatKhau: hashedPassword,
      SoTaiKhoan: data.SoTaiKhoan?.trim() || '',
      NganHang: data.NganHang?.trim() || 'Vietcombank',
      TenChuTaiKhoan: data.TenChuTaiKhoan?.trim() || (data.HoTen ? data.HoTen.toUpperCase() : ''),
      ChiNhanhNganHang: data.ChiNhanhNganHang?.trim() || '',
      BiKhoa: false,
      GhiChu: data.GhiChu || '',
      TaoLuc: new Date().toISOString(),
    };

    this.db.NHANVIEN.push(newNhanVien);
    this.refreshKPIs();
    this.save();

    this.logAudit(
      adminUser.HoTen,
      adminUser.Email,
      'Thêm nhân viên mới',
      `Tạo nhân viên ${newNhanVien.HoTen} (${newNhanVien.NhanVienID}, ${newNhanVien.ChucVu})`
    );

    return newNhanVien;
  }

  /** Ngày làm việc cuối: tự lấy hôm nay khi chuyển sang "Nghỉ", tự xóa khi đi làm lại. */
  private resolveNgayNghiViec(current: NhanVien, updates: Partial<NhanVien>): string | undefined {
    if ((updates.TrangThai || current.TrangThai) !== 'Nghỉ') return undefined;
    const requested = String(updates.NgayNghiViec || '');
    if (requested && !/^\d{4}-\d{2}-\d{2}$/.test(requested)) throw new Error('Ngày nghỉ việc không hợp lệ.');
    if (requested) return requested;
    return current.TrangThai === 'Nghỉ' ? current.NgayNghiViec : this.getStudioToday();
  }

  public updateNhanVien(id: string, updates: Partial<NhanVien>, adminUser: { HoTen: string; Email: string }): NhanVien {
    const matchingIndexes = this.db.NHANVIEN
      .map((nv, index) => nv.NhanVienID === id ? index : -1)
      .filter((index) => index >= 0);
    if (matchingIndexes.length === 0) {
      throw new Error(`Không tìm thấy nhân viên với ID ${id}`);
    }
    if (matchingIndexes.length > 1) {
      throw new Error(`Phát hiện mã nhân viên ${id} bị trùng. Hệ thống đã chặn cập nhật để tránh sửa nhầm người; cần đối soát dữ liệu trùng mã trước.`);
    }
    const index = matchingIndexes[0];
    const current = this.db.NHANVIEN[index];

    let tenDangNhap = current.TenDangNhap || current.NhanVienID.toLowerCase();

    if (updates.TenDangNhap !== undefined) {
      tenDangNhap = String(updates.TenDangNhap || '').trim().toLowerCase();

      if (!/^[a-zA-Z0-9._-]{3,50}$/.test(tenDangNhap)) {
        throw new Error(
          'Tên đăng nhập phải có ít nhất 3 ký tự và chỉ gồm chữ, số, dấu chấm, gạch dưới hoặc gạch ngang.'
        );
      }

      const usernameOwner = this.findNhanVienByUsername(tenDangNhap);
      if (usernameOwner && usernameOwner.NhanVienID !== id) {
        throw new Error(`Tên đăng nhập "${tenDangNhap}" đã được sử dụng bởi nhân viên khác.`);
      }
    }

    // Check email uniqueness safely; empty emails are not unique identifiers.
    const nextEmail = updates.Email !== undefined
      ? String(updates.Email || '').trim().toLowerCase()
      : String(current.Email || '').trim().toLowerCase();
    const currentEmail = String(current.Email || '').trim().toLowerCase();
    if (nextEmail && nextEmail !== currentEmail) {
      const emailOwner = this.findNhanVienByEmail(nextEmail);
      if (emailOwner && emailOwner !== current) {
        throw new Error(`Email ${nextEmail} đã được sử dụng bởi nhân viên khác.`);
      }
    }

    let hashedPassword = current.MatKhau;
    if (updates.MatKhau && updates.MatKhau.trim() !== '') {
      const salt = bcrypt.genSaltSync(10);
      hashedPassword = bcrypt.hashSync(updates.MatKhau.trim(), salt);
    }

    const updated: NhanVien = {
      ...current,
      TenDangNhap: tenDangNhap,
      HoTen: updates.HoTen !== undefined ? updates.HoTen.trim() : current.HoTen,
      Email: updates.Email !== undefined ? updates.Email.trim().toLowerCase() : current.Email,
      SDT: updates.SDT !== undefined ? updates.SDT.trim() : current.SDT,
      ChucVu: updates.ChucVu !== undefined ? updates.ChucVu.trim() : current.ChucVu,
      LuongCoBan: updates.LuongCoBan !== undefined ? Number(updates.LuongCoBan) : current.LuongCoBan,
      NgayVaoLam: updates.NgayVaoLam || current.NgayVaoLam,
      TrangThai: updates.TrangThai || current.TrangThai,
      NgayNghiViec: this.resolveNgayNghiViec(current, updates),
      AnhNhanVien: updates.AnhNhanVien || current.AnhNhanVien,
      Quyen: updates.Quyen || current.Quyen,
      BiKhoa: updates.BiKhoa !== undefined ? updates.BiKhoa : current.BiKhoa,
      GhiChu: updates.GhiChu !== undefined ? updates.GhiChu : current.GhiChu,
      SoTaiKhoan: updates.SoTaiKhoan !== undefined ? updates.SoTaiKhoan.trim() : current.SoTaiKhoan,
      NganHang: updates.NganHang !== undefined ? updates.NganHang.trim() : current.NganHang,
      TenChuTaiKhoan: updates.TenChuTaiKhoan !== undefined ? updates.TenChuTaiKhoan.trim() : current.TenChuTaiKhoan,
      ChiNhanhNganHang: updates.ChiNhanhNganHang !== undefined ? updates.ChiNhanhNganHang.trim() : current.ChiNhanhNganHang,
      MatKhau: hashedPassword,
    };

    this.db.NHANVIEN[index] = updated;

    // Sync employee name to related tables when it changes.
    if (updated.HoTen !== current.HoTen) {
      this.db.CHAMCONG.forEach((cc) => {
        if (cc.NhanVienID === id) cc.HoTen = updated.HoTen;
      });
      this.db.LUONG.forEach((l) => {
        if (l.NhanVienID === id) l.HoTen = updated.HoTen;
      });
      this.db.HOAHONG.forEach((hh) => {
        if (hh.NhanVienID === id) hh.HoTen = updated.HoTen;
      });
    }

    // Salary edits must also update every unpaid payroll row, even when the employee name did not change.
    // Approved/paid rows are kept as historical records.
    if (updated.LuongCoBan !== current.LuongCoBan) {
      this.db.LUONG.forEach((l) => {
        if (l.NhanVienID === id && l.TrangThai === 'Chờ duyệt') {
          l.LuongCoBan = updated.LuongCoBan;
          if (thangKey(l.Thang) < PAYROLL_SYNC_FROM) this.recomputeLuong(l);
        }
      });
    }
    // Đổi lương, ngày vào làm hoặc ngày nghỉ việc đều ảnh hưởng phiếu chưa duyệt.
    this.recomputeStaffPayroll(id);

    this.refreshKPIs();
    this.save();

    this.logAudit(
      adminUser.HoTen,
      adminUser.Email,
      'Cập nhật nhân viên',
      `Sửa thông tin nhân viên ${updated.HoTen} (${updated.NhanVienID})`
    );

    return updated;
  }

  public deleteNhanVien(id: string, adminUser: { HoTen: string; Email: string }): boolean {
    const nv = this.findNhanVienById(id);
    if (!nv) throw new Error('Nhân viên không tồn tại');
    if (nv.Quyen === 'Admin' && nv.NhanVienID === 'NV001') {
      throw new Error('Không thể xóa tài khoản Quản trị viên tối cao');
    }

    this.db.NHANVIEN = this.db.NHANVIEN.filter((item) => item.NhanVienID !== id);
    this.refreshKPIs();
    // logAudit() persists the combined deletion + audit record; avoid queuing
    // a redundant full-database write before it.
    this.logAudit(
      adminUser.HoTen,
      adminUser.Email,
      'Xóa nhân viên',
      `Xóa nhân viên ${nv.HoTen} (${nv.NhanVienID}) khỏi hệ thống`
    );
    return true;
  }

  // Admin reviews the employee's explanation for a late arrival or early checkout.
  public reviewChamCong(id: string, decision: 'Chấp nhận' | 'Không chấp nhận', note: string, admin: NhanVien): ChamCong | null {
    const record = this.db.CHAMCONG.find((item) => item.ChamCongID === id);
    if (!record) return null;
    record.KetQuaGiaiTrinh = decision;
    record.GhiChuDuyet = note;
    record.NguoiDuyetGiaiTrinh = admin.HoTen;
    record.NgayDuyetGiaiTrinh = new Date().toISOString();
    this.chamCongDirtyIds.add(record.ChamCongID);
    this.chamCongDeletedIds.delete(record.ChamCongID);
    this.save();
    this.logAudit(admin.HoTen, admin.Email, 'Duyệt giải trình chấm công', decision + ': ' + record.HoTen + ' ngày ' + record.Ngay);
    return record;
  }

  // CHAMCONG methods
  public deleteChamCong(id: string): boolean {
    const index = this.db.CHAMCONG.findIndex((cc) => cc.ChamCongID === id);
    if (index < 0) return false;
    const deleted = this.db.CHAMCONG.splice(index, 1)[0];
    this.chamCongDirtyIds.delete(deleted.ChamCongID);
    this.chamCongDeletedIds.add(deleted.ChamCongID);
    this.refreshKPIs();
    this.save();
    this.logAudit('Admin', '', 'Xóa chấm công', 'Xóa bản ghi chấm công ' + deleted.HoTen + ' (' + deleted.NhanVienID + ') ngày ' + deleted.Ngay);
    return true;
  }

  public getChamCongList(filter?: { date?: string; month?: string; nhanVienId?: string; trangThai?: string }): ChamCong[] {
    let result = [...this.db.CHAMCONG];
    if (filter?.date) {
      result = result.filter((cc) => cc.Ngay === filter.date);
    }
    if (filter?.month) {
      // MM/YYYY matching YYYY-MM-DD
      const [m, y] = filter.month.split('/');
      if (m && y) {
        const prefix = `${y}-${m.padStart(2, '0')}`;
        result = result.filter((cc) => cc.Ngay.startsWith(prefix));
      }
    }
    if (filter?.nhanVienId) {
      result = result.filter((cc) => cc.NhanVienID === filter.nhanVienId);
    }
    if (filter?.trangThai) {
      result = result.filter((cc) => cc.TrangThai === filter.trangThai);
    }

    // Sort descending by date, then check-in time
    return result.sort((a, b) => {
      const cmpDate = b.Ngay.localeCompare(a.Ngay);
      if (cmpDate !== 0) return cmpDate;
      return (b.CheckIn || '').localeCompare(a.CheckIn || '');
    });
  }

  public getChamCongPhotos(id: string): Pick<ChamCong, 'AnhCheckIn' | 'AnhCheckOut'> | null {
    const record = this.db.CHAMCONG.find((item) => item.ChamCongID === id);
    if (!record) return null;
    return { AnhCheckIn: record.AnhCheckIn, AnhCheckOut: record.AnhCheckOut };
  }

  public updateChamCongPhotos(id: string, photos: Partial<Pick<ChamCong, 'AnhCheckIn' | 'AnhCheckOut'>>): boolean {
    const record = this.db.CHAMCONG.find((item) => item.ChamCongID === id);
    if (!record) return false;
    if (photos.AnhCheckIn !== undefined) record.AnhCheckIn = photos.AnhCheckIn;
    if (photos.AnhCheckOut !== undefined) record.AnhCheckOut = photos.AnhCheckOut;
    this.chamCongDirtyIds.add(record.ChamCongID);
    this.chamCongDeletedIds.delete(record.ChamCongID);
    this.save();
    return true;
  }

  public checkIn(
    user: NhanVien,
    data: {
      anh: string;
      gps: string;
      ghiChu?: string;
      deviceTime?: string;
      deviceTimeZone?: string;
    }
  ): ChamCong {
    const now = data.deviceTime ? new Date(data.deviceTime) : new Date();
    if (Number.isNaN(now.getTime())) throw new Error('Thời gian thiết bị không hợp lệ.');
    const zoned = getZonedParts(now, data.deviceTimeZone || DEFAULT_APP_TIMEZONE);
    const todayStr = zoned.date;
    const timeStr = zoned.time; // HH:mm:ss
    const currentMinutes = zoned.hour * 60 + zoned.minute;
    if (currentMinutes >= 8 * 60 + 30 && !String(data.ghiChu || '').trim()) {
      throw new Error('Bạn đi trễ, vui lòng nhập lý do để Admin xem xét trước khi chấm công.');
    }

    // Check if already checked in today
    let record = this.db.CHAMCONG.find(
      (cc) => cc.NhanVienID === user.NhanVienID && cc.Ngay === todayStr
    );

    if (record && record.CheckIn) {
      throw new Error(`Bạn đã Check-in hôm nay lúc ${record.CheckIn}. Không thể Check-in lại!`);
    }

    // Attendance policy: before 08:30 is on time; 08:30-09:30 is late notice only;
    // after 09:30 through 13:00 deducts half a day; strictly after 13:00 is a full absence.
    const onTimeDeadline = 8 * 60 + 30;
    const halfDayDeadline = 9 * 60 + 30;
    const fullDayAbsenceDeadline = 13 * 60;
    let trangThai: ChamCong['TrangThai'] = 'Có mặt';
    let policyNote = '';
    if (currentMinutes > fullDayAbsenceDeadline) {
      trangThai = 'Nghỉ';
      policyNote = 'Check-in sau 13:00: tính nghỉ cả ngày.';
    } else if (currentMinutes >= onTimeDeadline) {
      trangThai = 'Đi trễ';
      policyNote = currentMinutes > halfDayDeadline
        ? 'Check-in sau 09:30: khấu trừ nửa ngày lương.'
        : 'Đi trễ: ghi nhận lý do, không khấu trừ lương trong khung 08:30-09:30.';
    }
    const chamCongId = `CC-${todayStr.replace(/-/g, '')}-${user.NhanVienID}`;

    if (!record) {
      record = {
        ChamCongID: chamCongId,
        NhanVienEmail: user.Email,
        NhanVienID: user.NhanVienID,
        HoTen: user.HoTen,
        Ngay: todayStr,
        CheckIn: timeStr,
        AnhCheckIn: data.anh,
        GPSCheckIn: data.gps,
        SoGioLam: 0,
        TrangThai: trangThai,
        GhiChu: [data.ghiChu, policyNote].filter(Boolean).join(' | '),
      };
      this.db.CHAMCONG.unshift(record);
    } else {
      record.CheckIn = timeStr;
      record.AnhCheckIn = data.anh;
      record.GPSCheckIn = data.gps;
      record.TrangThai = trangThai;
      if (data.ghiChu || policyNote) record.GhiChu = [data.ghiChu, policyNote].filter(Boolean).join(' | ');
    }

    this.chamCongDirtyIds.add(record.ChamCongID);
    this.chamCongDeletedIds.delete(record.ChamCongID);
    this.refreshKPIs();
    this.save();

    this.logAudit(
      user.HoTen,
      user.Email,
      'Check-in chấm công',
      `Check-in lúc ${timeStr}, GPS: ${data.gps}, Trạng thái: ${trangThai}`
    );

    return record;
  }

  public checkOut(
    user: NhanVien,
    data: {
      anh: string;
      gps: string;
      ghiChu?: string;
      deviceTime?: string;
      deviceTimeZone?: string;
    }
  ): ChamCong {
    const now = data.deviceTime ? new Date(data.deviceTime) : new Date();
    if (Number.isNaN(now.getTime())) throw new Error('Thời gian thiết bị không hợp lệ.');
    const zoned = getZonedParts(now, data.deviceTimeZone || DEFAULT_APP_TIMEZONE);
    const todayStr = zoned.date;
    const timeStr = zoned.time;
    const currentMinutes = zoned.hour * 60 + zoned.minute;
    const standardCheckoutMinutes = 20 * 60 + 30;
    if (currentMinutes < standardCheckoutMinutes && !String(data.ghiChu || '').trim()) {
      throw new Error('Bạn về trước 20:30, vui lòng nhập lý do để Admin xem xét.');
    }

    const record = this.db.CHAMCONG.find(
      (cc) => cc.NhanVienID === user.NhanVienID && cc.Ngay === todayStr
    );

    if (!record || !record.CheckIn) {
      throw new Error('Bạn chưa Check-in hôm nay. Vui lòng Check-in trước khi Check-out!');
    }

    if (record.CheckOut) {
      throw new Error(`Bạn đã Check-out hôm nay lúc ${record.CheckOut}.`);
    }

    record.CheckOut = timeStr;
    record.AnhCheckOut = data.anh;
    record.GPSCheckOut = data.gps;
    if (data.ghiChu) record.GhiChu = (record.GhiChu ? record.GhiChu + ' | ' : '') + data.ghiChu;

    // Calculate SoGioLam
    const [inH, inM, inS] = record.CheckIn.split(':').map(Number);
    const [outH, outM, outS] = timeStr.split(':').map(Number);
    const inTotalSec = inH * 3600 + inM * 60 + (inS || 0);
    const outTotalSec = outH * 3600 + outM * 60 + (outS || 0);

    const diffHours = Math.max(0, (outTotalSec - inTotalSec) / 3600);
    record.SoGioLam = Math.round(diffHours * 100) / 100;

    this.chamCongDirtyIds.add(record.ChamCongID);
    this.chamCongDeletedIds.delete(record.ChamCongID);

    // 20:30 is the standard reference. Early checkout is recorded for Admin review
    // and does not independently create a payroll deduction.
    if (currentMinutes < standardCheckoutMinutes && record.TrangThai !== 'Nghỉ') {
      record.TrangThai = 'Về sớm';
    }

    this.refreshKPIs();
    this.save();

    this.logAudit(
      user.HoTen,
      user.Email,
      'Check-out chấm công',
      `Check-out lúc ${timeStr}, Tổng giờ làm: ${record.SoGioLam} giờ`
    );

    return record;
  }

  // TẠM ỨNG LƯƠNG methods
  public getTamUngList(filter?: { thang?: string; nhanVienId?: string }): TamUng[] {
    let result = Array.isArray(this.db.TAM_UNG) ? [...this.db.TAM_UNG] : [];
    if (filter?.thang) result = result.filter((x) => x.Thang === filter.thang);
    if (filter?.nhanVienId) result = result.filter((x) => x.NhanVienID === filter.nhanVienId);
    return result.sort((a, b) => b.Ngay.localeCompare(a.Ngay) || b.TaoLuc.localeCompare(a.TaoLuc));
  }

  public getTongTamUng(nhanVienId: string, thang: string): number {
    // Legacy records without status remain counted as approved for backward compatibility.
    return this.getTamUngList({ nhanVienId, thang }).filter((item) => !item.TrangThai || item.TrangThai === 'Đã duyệt').reduce((sum, item) => sum + (Number(item.SoTien) || 0), 0);
  }

  public createTamUng(data: { NhanVienID: string; Ngay: string; SoTien: number; LyDo?: string; GhiChu?: string; TrangThai?: 'Chờ duyệt' | 'Đã duyệt' }, adminUser: { HoTen: string; Email: string }): TamUng {
    const nv = this.findNhanVienById(data.NhanVienID);
    if (!nv) throw new Error('Nhân viên không tồn tại');
    const amount = Number(data.SoTien);
    if (!Number.isFinite(amount) || amount <= 0) throw new Error('Số tiền tạm ứng phải lớn hơn 0.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(data.Ngay || ''))) throw new Error('Ngày tạm ứng không hợp lệ.');
    // Tháng của ngày ứng đã chốt lương thì trừ vào kỳ chưa chốt kế tiếp.
    const thang = this.getOpenPayrollMonth(nv.NhanVienID, thangOfDate(data.Ngay));
    const item: TamUng = {
      TamUngID: `TU-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 1000)}`,
      NhanVienID: nv.NhanVienID,
      HoTen: nv.HoTen,
      Ngay: data.Ngay,
      Thang: thang,
      SoTien: Math.round(amount),
      LyDo: String(data.LyDo || '').trim(),
      GhiChu: String(data.GhiChu || '').trim(),
      TaoLuc: new Date().toISOString(),
      TaoBoi: adminUser.HoTen,
      TrangThai: data.TrangThai || 'Đã duyệt',
    };
    this.db.TAM_UNG.unshift(item);
    if (item.TrangThai === 'Đã duyệt') this.recomputeStaffPayroll(nv.NhanVienID, thang);
    this.refreshKPIs();
    this.save();
    this.logAudit(adminUser.HoTen, adminUser.Email, item.TrangThai === 'Chờ duyệt' ? 'Gửi yêu cầu ứng lương' : 'Thêm tạm ứng lương', `${item.TrangThai === 'Chờ duyệt' ? 'Yêu cầu ứng' : 'Thêm tạm ứng'} ${item.SoTien.toLocaleString('vi-VN')} đ cho ${nv.HoTen} ngày ${item.Ngay}`);
    if (item.TrangThai === 'Chờ duyệt') this.addNotification('Yêu cầu ứng lương mới', `${nv.HoTen} yêu cầu ứng ${item.SoTien.toLocaleString('vi-VN')} đ. Vui lòng kiểm tra và duyệt.`, 'info');
    return item;
  }

  public duyetTamUng(id: string, approve: boolean, lyDoTuChoi: string | undefined, adminUser: { HoTen: string; Email: string }): TamUng {
    const item = this.db.TAM_UNG.find((x) => x.TamUngID === id);
    if (!item) throw new Error('Không tìm thấy yêu cầu ứng lương.');
    if (item.TrangThai !== 'Chờ duyệt') throw new Error('Yêu cầu này đã được xử lý.');
    // Kỳ lương đã chốt trong lúc yêu cầu chờ duyệt: trừ vào kỳ chưa chốt kế tiếp.
    if (approve) item.Thang = this.getOpenPayrollMonth(item.NhanVienID, item.Thang || thangOfDate(item.Ngay));
    item.TrangThai = approve ? 'Đã duyệt' : 'Từ chối';
    item.NgayDuyet = new Date().toISOString();
    item.NguoiDuyet = adminUser.HoTen;
    item.LyDoTuChoi = approve ? '' : String(lyDoTuChoi || '').trim();
    if (approve) this.recomputeStaffPayroll(item.NhanVienID, item.Thang);
    this.refreshKPIs(); this.save();
    this.logAudit(adminUser.HoTen, adminUser.Email, approve ? 'Duyệt ứng lương' : 'Từ chối ứng lương', `${approve ? 'Duyệt' : 'Từ chối'} yêu cầu ứng ${item.SoTien.toLocaleString('vi-VN')} đ của ${item.HoTen}`);
    this.addNotification(approve ? 'Yêu cầu ứng lương đã duyệt' : 'Yêu cầu ứng lương bị từ chối', approve ? `Yêu cầu ứng ${item.SoTien.toLocaleString('vi-VN')} đ đã được duyệt và sẽ khấu trừ vào bảng lương tháng ${item.Thang}.` : `Yêu cầu ứng ${item.SoTien.toLocaleString('vi-VN')} đ bị từ chối. ${item.LyDoTuChoi || ''}`, approve ? 'success' : 'warning', item.NhanVienID);
    return item;
  }

  public deleteTamUng(id: string, adminUser: { HoTen: string; Email: string }): boolean {
    const index = this.db.TAM_UNG.findIndex((x) => x.TamUngID === id);
    if (index === -1) throw new Error('Không tìm thấy khoản tạm ứng.');
    const item = this.db.TAM_UNG[index];
    const luong = this.db.LUONG.find((l) => l.NhanVienID === item.NhanVienID && l.Thang === item.Thang);
    if (luong && luong.TrangThai !== 'Chờ duyệt') throw new Error('Bảng lương tháng này đã duyệt/đã thanh toán, không thể xóa tạm ứng. Nếu phiếu mới duyệt, hãy mở lại phiếu lương trước.');
    this.db.TAM_UNG.splice(index, 1);
    this.recomputeStaffPayroll(item.NhanVienID, item.Thang);
    this.refreshKPIs();
    this.save();
    this.logAudit(adminUser.HoTen, adminUser.Email, 'Xóa tạm ứng lương', `Xóa tạm ứng ${item.SoTien.toLocaleString('vi-VN')} đ của ${item.HoTen} ngày ${item.Ngay}`);
    return true;
  }

  // LUONG methods & Anti-duplicate check
  /** Approved leave requests (module NGHI_PHEP) of one employee. */
  private getApprovedLeaves(nhanVienId: string): ApprovedLeave[] {
    return this.db.QUAN_LY
      .filter((item) => item.Module === 'NGHI_PHEP' && item.DuLieu?.NhanVienID === nhanVienId && item.DuLieu?.TrangThai === 'Đã duyệt')
      .map((item) => ({
        TuNgay: String(item.DuLieu?.TuNgay || ''),
        DenNgay: String(item.DuLieu?.DenNgay || ''),
        LoaiNghi: String(item.DuLieu?.LoaiNghi || ''),
      }));
  }

  /**
   * Bảng chấm công chi tiết từng ngày trong tháng, xét công bằng đúng công thức của bảng lương.
   * Có nhanVienId thì trả về một người; bỏ trống thì trả về mọi người cần đối chiếu trong tháng.
   */
  public getBangCongThang(thang: string, nhanVienId?: string): BangCongThang[] {
    const { prefix } = parseThang(thang);
    const today = this.getStudioToday();
    const recordsByStaff = new Map<string, ChamCong[]>();
    for (const cc of this.db.CHAMCONG) {
      if (!cc.Ngay?.startsWith(`${prefix}-`)) continue;
      const own = recordsByStaff.get(cc.NhanVienID);
      if (own) own.push(cc); else recordsByStaff.set(cc.NhanVienID, [cc]);
    }

    const staffList = nhanVienId
      ? this.db.NHANVIEN.filter((nv) => nv.NhanVienID === nhanVienId)
      : this.db.NHANVIEN.filter((nv) =>
          (recordsByStaff.get(nv.NhanVienID) || []).some((cc) => cc.CheckIn)
          || (nv.Quyen !== 'Admin' && nv.Quyen !== 'Freelancer' && this.needsLuong(nv, thang)))
        .sort((a, b) => a.HoTen.localeCompare(b.HoTen, 'vi', { sensitivity: 'base' }));

    return staffList.map((nv) => {
      const records = recordsByStaff.get(nv.NhanVienID) || [];
      const result = computeAttendancePayroll({
        thang,
        luongCoBan: 0, // bảng này chỉ đối chiếu ngày công, không tính tiền
        ngayVaoLam: nv.NgayVaoLam,
        ngayNghiViec: this.getLastWorkingDay(nv),
        chamCong: records,
        approvedLeaves: this.getApprovedLeaves(nv.NhanVienID),
        today,
        policy: DEFAULT_ATTENDANCE_POLICY,
      });
      const byDate = new Map<string, ChamCong>();
      for (const cc of records) {
        const existing = byDate.get(cc.Ngay);
        if (!existing || (!existing.CheckIn && cc.CheckIn)) byDate.set(cc.Ngay, cc);
      }
      const days = Array.from(byDate.values()).filter((cc) => cc.CheckIn);
      return {
        NhanVienID: nv.NhanVienID,
        HoTen: nv.HoTen,
        ChucVu: nv.ChucVu || '',
        LaFreelancer: nv.Quyen === 'Freelancer',
        Thang: thang,
        ThangDaKetThuc: result.ThangDaKetThuc,
        NgayDiLam: days.length,
        SoNgayCong: result.SoNgayCong,
        NgayCongChuan: result.NgayCongChuan,
        SoGioLam: result.SoGioLam,
        NgayVang: result.NgayVangKhongPhep,
        NgayNghiPhepCoLuong: result.NgayNghiPhepCoLuong,
        NgayNghiKhongLuong: result.NgayNghiKhongLuong,
        SoLanTre: days.filter((cc) => cc.TrangThai !== 'Nghỉ' && String(cc.CheckIn) >= '08:30:00').length,
        SoLanThieuCheckOut: days.filter((cc) => !cc.CheckOut && cc.Ngay < today).length,
        NgayDuocMien: result.NgayVangDuocMien,
        SoNgayBiTru: result.SoNgayBiTru,
        ChiTiet: result.ChiTiet.map((day) => {
          const cc = byDate.get(day.Ngay);
          return {
            Ngay: day.Ngay,
            CheckIn: cc?.CheckIn,
            CheckOut: cc?.CheckOut,
            SoGioLam: cc?.SoGioLam,
            Loai: day.Loai,
            Cong: day.Cong,
            TrangThai: cc?.TrangThai,
            GhiChu: cc?.GhiChu,
            KetQuaGiaiTrinh: cc?.KetQuaGiaiTrinh,
            GhiChuDuyet: cc?.GhiChuDuyet,
          };
        }),
      };
    });
  }

  private getStudioToday(): string {
    return getZonedParts(new Date(), DEFAULT_APP_TIMEZONE).date;
  }

  /**
   * Đối chiếu chấm công vào 1 phiếu lương: tính lại số ngày công và khoản khấu trừ chấm công
   * theo công thức trong server/payrollAttendance.ts. Chỉ dùng cho phiếu "Chờ duyệt".
   */
  public applyAttendanceToLuong(luong: Luong, nv?: NhanVien): Luong {
    const staff = nv || this.findNhanVienById(luong.NhanVienID);
    const result = computeAttendancePayroll({
      thang: luong.Thang,
      luongCoBan: Number(luong.LuongCoBan ?? staff?.LuongCoBan ?? 0),
      ngayVaoLam: staff?.NgayVaoLam,
      ngayNghiViec: this.getLastWorkingDay(staff),
      chamCong: this.db.CHAMCONG.filter((cc) => cc.NhanVienID === luong.NhanVienID),
      approvedLeaves: this.getApprovedLeaves(luong.NhanVienID),
      today: this.getStudioToday(),
      policy: DEFAULT_ATTENDANCE_POLICY,
    });

    // Phiếu cũ (trước khi có KhauTruChamCong) đã gộp khấu trừ chấm công vào "Phat".
    // Chuyển sang cột riêng để không trừ 2 lần; phạt thủ công cần nhập lại nếu có.
    if (luong.KhauTruChamCong === undefined && (luong.Phat || 0) > 0) {
      luong.GhiChu = `${luong.GhiChu ? luong.GhiChu + ' | ' : ''}Khoản phạt cũ ${Number(luong.Phat).toLocaleString('vi-VN')}đ (tính theo cách cũ) đã được thay bằng khấu trừ chấm công mới.`;
      luong.Phat = 0;
    }

    luong.SoNgayCong = result.SoNgayCong;
    luong.SoGioLam = result.SoGioLam;
    luong.KhauTruChamCong = result.KhauTruChamCong;
    luong.NgayCongChuan = result.NgayCongChuan;
    luong.NgayVangKhongPhep = result.NgayVangKhongPhep;
    luong.NgayNghiPhepCoLuong = result.NgayNghiPhepCoLuong;
    luong.NgayNghiKhongLuong = result.NgayNghiKhongLuong;
    luong.SoNuaNgayBiTru = result.SoNuaNgayBiTru;
    luong.SoNgayBiTru = result.SoNgayBiTru;
    luong.DienGiaiChamCong = result.DienGiai;
    luong.DongBoChamCongLuc = new Date().toISOString();
    this.recalculateLuong(luong);
    return luong;
  }

  public recalculateLuong(luong: Luong): void {
    const tong =
      (luong.LuongCoBan || 0) +
      (luong.PhuCap || 0) +
      (luong.Thuong || 0) +
      (luong.HoaHong || 0) -
      (luong.Phat || 0) -
      (luong.KhauTruChamCong || 0) -
      (luong.TamUng || 0) -
      (luong.NoKyTruoc || 0);
    luong.TongLuong = Math.max(0, tong);
    // Phần trừ vượt quá lương được ghi nợ sang kỳ sau, không bị mất.
    luong.NoChuyenSau = Math.max(0, -tong);
    luong.ThucLanh = luong.TongLuong;
  }

  public getLuongList(filter?: { thang?: string; nhanVienId?: string; trangThai?: string }): Luong[] {
    let result = [...this.db.LUONG];
    if (filter?.thang) {
      result = result.filter((l) => l.Thang === filter.thang);
    }
    if (filter?.nhanVienId) {
      result = result.filter((l) => l.NhanVienID === filter.nhanVienId);
    }
    if (filter?.trangThai) {
      result = result.filter((l) => l.TrangThai === filter.trangThai);
    }
    return result.sort((a, b) => thangKey(b.Thang).localeCompare(thangKey(a.Thang)) || a.NhanVienID.localeCompare(b.NhanVienID));
  }

  public findLuongById(id: string): Luong | undefined {
    return this.db.LUONG.find((l) => l.LuongID === id);
  }

  // ===== BẢNG LƯƠNG TỰ TÍNH =====
  // Phiếu "Chờ duyệt" luôn được tính lại từ sổ gốc (chấm công, hoa hồng, tạm ứng).
  // Phiếu "Đã duyệt" / "Đã thanh toán" bị khóa và không bao giờ bị tính lại.

  private isLuongLocked(luong?: Luong): boolean {
    return !!luong && luong.TrangThai !== 'Chờ duyệt';
  }

  private findLuong(nhanVienId: string, thang: string): Luong | undefined {
    return this.db.LUONG.find((l) => l.NhanVienID === nhanVienId && l.Thang === thang);
  }

  /** Kỳ lương đầu tiên chưa khóa của nhân viên, tính từ `thang` trở đi. */
  private getOpenPayrollMonth(nhanVienId: string, thang: string): string {
    let month = thang;
    while (this.isLuongLocked(this.findLuong(nhanVienId, month))) month = nextThang(month);
    return month;
  }

  /**
   * Khoản hoa hồng / tiền show được tính vào kỳ lương nào (null = không tính).
   * Khoản được duyệt sau khi phiếu của tháng đó đã khóa sẽ sang kỳ chưa khóa kế tiếp.
   */
  private getCommissionPayrollMonth(hh: HoaHong): string | null {
    const linked = hh.LuongID ? this.findLuongById(hh.LuongID) : undefined;
    if (linked && linked.NhanVienID === hh.NhanVienID && this.isLuongLocked(linked)) return linked.Thang;
    if (hh.TrangThai !== 'Đã duyệt' || hh.TrangThaiThanhToan === 'Đã thanh toán') return null;
    const ownMonth = thangOfDate(hh.Ngay);
    if (!ownMonth) return null;
    if (!this.isLuongLocked(this.findLuong(hh.NhanVienID, ownMonth))) return ownMonth;
    // Khoản duyệt trước khi có quy tắc này có thể đã được trả tay, nên không tự cộng lại.
    if (String(hh.NgayDuyet || '') < PAYROLL_CARRY_FROM) return ownMonth;
    return this.getOpenPayrollMonth(hh.NhanVienID, ownMonth);
  }

  /** Chặn sửa / xóa khoản đã nằm trong phiếu lương đã khóa. */
  private assertCommissionNotLocked(hh: HoaHong): void {
    const linked = hh.LuongID ? this.findLuongById(hh.LuongID) : undefined;
    if (linked && linked.NhanVienID === hh.NhanVienID && this.isLuongLocked(linked)) {
      throw new Error(
        linked.TrangThai === 'Đã duyệt'
          ? `Khoản này đã nằm trong phiếu lương ${linked.Thang} đã duyệt. Hãy bấm "Mở lại" phiếu lương trước khi sửa.`
          : `Khoản này đã được trả trong phiếu lương ${linked.Thang}, không thể thay đổi.`
      );
    }
  }

  private syncCommissionsToLuong(luong: Luong): void {
    const own = this.db.HOAHONG.filter((hh) => hh.NhanVienID === luong.NhanVienID);
    let total = 0;
    let carried = 0;
    let alreadyPaid = 0;
    for (const hh of own) {
      const amount = Number(hh.SoTienHoaHong) || 0;
      const isOwnMonth = thangOfDate(hh.Ngay) === luong.Thang;
      if (this.getCommissionPayrollMonth(hh) === luong.Thang) {
        total += amount;
        if (!isOwnMonth) carried += amount;
        if (hh.LuongID !== luong.LuongID) {
          hh.LuongID = luong.LuongID;
          this.hoaHongDirtyIds.add(hh.HoaHongID);
        }
        continue;
      }
      if (isOwnMonth && hh.TrangThai === 'Đã duyệt' && hh.TrangThaiThanhToan === 'Đã thanh toán') alreadyPaid += amount;
      if (hh.LuongID === luong.LuongID) {
        delete hh.LuongID;
        this.hoaHongDirtyIds.add(hh.HoaHongID);
      }
    }
    luong.HoaHong = total;
    luong.HoaHongKyTruoc = carried;
    luong.HoaHongDaTra = alreadyPaid;
  }

  /** Phần tạm ứng / khấu trừ vượt quá lương của kỳ liền trước, chuyển sang kỳ này. */
  private getNoKyTruoc(nhanVienId: string, thang: string): number {
    const key = thangKey(thang);
    const previous = this.db.LUONG
      .filter((l) => l.NhanVienID === nhanVienId && thangKey(l.Thang) < key && thangKey(l.Thang) >= PAYROLL_SYNC_FROM)
      .sort((a, b) => thangKey(b.Thang).localeCompare(thangKey(a.Thang)))[0];
    return Number(previous?.NoChuyenSau) || 0;
  }

  /** Tính lại 1 phiếu chờ duyệt từ sổ gốc. Trả về true nếu số liệu thay đổi. */
  private recomputeLuong(luong: Luong): boolean {
    if (this.isLuongLocked(luong)) return false;
    const { DongBoChamCongLuc: lastSync, ...before } = luong;
    const snapshot = JSON.stringify(before);
    this.applyAttendanceToLuong(luong);
    this.syncCommissionsToLuong(luong);
    luong.TamUng = this.getTongTamUng(luong.NhanVienID, luong.Thang);
    luong.NoKyTruoc = this.getNoKyTruoc(luong.NhanVienID, luong.Thang);
    this.recalculateLuong(luong);
    const { DongBoChamCongLuc: _sync, ...after } = luong;
    if (sameJson(snapshot, after)) {
      // Không đổi gì: giữ mốc đồng bộ cũ để không ghi Firestore vô ích.
      if (lastSync === undefined) delete luong.DongBoChamCongLuc;
      else luong.DongBoChamCongLuc = lastSync;
      return false;
    }
    return true;
  }

  /** Tính lại mọi phiếu chờ duyệt của 1 nhân viên, theo thứ tự tháng để nợ chuyển kỳ đúng. */
  private recomputeStaffPayroll(nhanVienId: string, ...extraMonths: string[]): boolean {
    let changed = false;
    this.db.LUONG
      .filter((l) => l.NhanVienID === nhanVienId && l.TrangThai === 'Chờ duyệt' &&
        (thangKey(l.Thang) >= PAYROLL_SYNC_FROM || extraMonths.includes(l.Thang)))
      .sort((a, b) => thangKey(a.Thang).localeCompare(thangKey(b.Thang)))
      .forEach((l) => { if (this.recomputeLuong(l)) changed = true; });
    return changed;
  }

  /** Ngày làm việc cuối cùng của nhân viên đã nghỉ việc (undefined = còn làm). */
  private getLastWorkingDay(nv?: NhanVien): string | undefined {
    if (!nv || nv.TrangThai !== 'Nghỉ') return undefined;
    if (nv.NgayNghiViec) return nv.NgayNghiViec;
    // Hồ sơ cũ chưa có ngày nghỉ việc: lấy ngày chấm công cuối cùng.
    return this.db.CHAMCONG.reduce(
      (last, cc) => cc.NhanVienID === nv.NhanVienID && cc.CheckIn && cc.Ngay > last ? cc.Ngay : last,
      '1900-01-01'
    );
  }

  /** Nhân viên có phát sinh lương trong tháng hay không. */
  private needsLuong(nv: NhanVien, thang: string): boolean {
    const monthKey = thangKey(thang);
    if (nv.NgayVaoLam && nv.NgayVaoLam.slice(0, 7) > monthKey) return false;
    const hasIncome =
      this.db.HOAHONG.some((hh) => hh.NhanVienID === nv.NhanVienID && this.getCommissionPayrollMonth(hh) === thang) ||
      this.getTongTamUng(nv.NhanVienID, thang) > 0 ||
      this.getNoKyTruoc(nv.NhanVienID, thang) > 0;
    if (hasIncome) return true;
    if (!(Number(nv.LuongCoBan) > 0)) return false;
    if (nv.TrangThai === 'Đang Làm') return true;
    const lastDay = this.getLastWorkingDay(nv);
    if (lastDay) return lastDay.slice(0, 7) >= monthKey;
    return this.db.CHAMCONG.some((cc) => cc.NhanVienID === nv.NhanVienID && cc.CheckIn && cc.Ngay.startsWith(monthKey));
  }

  private createLuong(nv: NhanVien, thang: string): Luong {
    const luong: Luong = {
      LuongID: `L-${thang.replace('/', '')}-${nv.NhanVienID}`,
      NhanVienID: nv.NhanVienID,
      HoTen: nv.HoTen,
      Thang: thang,
      LuongCoBan: Number(nv.LuongCoBan) || 0,
      SoNgayCong: 0,
      SoGioLam: 0,
      PhuCap: 0,
      Thuong: 0,
      HoaHong: 0,
      Phat: 0,
      KhauTruChamCong: 0,
      TamUng: 0,
      TongLuong: 0,
      ThucLanh: 0,
      TrangThai: 'Chờ duyệt',
      NgayTao: new Date().toISOString(),
      GhiChu: '',
    };
    this.db.LUONG.push(luong);
    this.recomputeLuong(luong);
    return luong;
  }

  /**
   * Giữ bảng lương luôn đúng với sổ gốc: tạo phiếu còn thiếu cho tháng trước và tháng này,
   * tính lại phiếu chờ duyệt. Chỉ ghi dữ liệu khi có thay đổi. Trả về true nếu có thay đổi.
   */
  public syncPayroll(): boolean {
    const thisMonth = thangOfDate(this.getStudioToday());
    const months = [previousThang(thisMonth), thisMonth].filter((m) => thangKey(m) >= PAYROLL_AUTO_FROM);
    let changed = false;
    for (const nv of this.db.NHANVIEN) {
      if (this.recomputeStaffPayroll(nv.NhanVienID)) changed = true;
      for (const thang of months) {
        if (this.findLuong(nv.NhanVienID, thang) || !this.needsLuong(nv, thang)) continue;
        this.createLuong(nv, thang);
        changed = true;
      }
    }
    if (changed) {
      this.refreshKPIs();
      this.save();
    }
    return changed;
  }

  /**
   * Admin chủ động tính lại 1 tháng (nút trong Setting). Không tạo trùng phiếu,
   * không đụng tới phiếu đã duyệt / đã thanh toán.
   */
  public taoBangLuongThang(
    thang: string, // MM/YYYY
    adminUser: { HoTen: string; Email: string }
  ): {
    createdCount: number;
    skippedCount: number;
    updatedCount: number;
    createdItems: string[];
    skippedItems: string[];
    updatedItems: string[];
  } {
    parseThang(thang);
    const createdItems: string[] = [];
    const skippedItems: string[] = [];
    const updatedItems: string[] = [];
    for (const nv of this.db.NHANVIEN) {
      const label = `${nv.HoTen} (${nv.NhanVienID})`;
      const existing = this.findLuong(nv.NhanVienID, thang);
      if (this.isLuongLocked(existing)) {
        skippedItems.push(label);
      } else if (existing) {
        this.recomputeStaffPayroll(nv.NhanVienID, thang);
        updatedItems.push(label);
      } else if (this.needsLuong(nv, thang)) {
        this.createLuong(nv, thang);
        this.recomputeStaffPayroll(nv.NhanVienID);
        createdItems.push(label);
      }
    }
    this.refreshKPIs();
    this.save();
    this.logAudit(
      adminUser.HoTen,
      adminUser.Email,
      'Tính bảng lương tháng',
      `Bảng lương ${thang}: tạo ${createdItems.length}, tính lại ${updatedItems.length} phiếu chờ duyệt, giữ nguyên ${skippedItems.length} phiếu đã duyệt/thanh toán`
    );
    return {
      createdCount: createdItems.length,
      skippedCount: skippedItems.length,
      updatedCount: updatedItems.length,
      createdItems,
      skippedItems,
      updatedItems,
    };
  }

  /** Chỉ xóa phiếu chờ duyệt của các tháng cũ; từ 12/2026 phiếu được tự tính nên không cần xóa. */
  public deleteLuong(luongId: string, adminUser: { HoTen: string; Email: string }): { message: string } {
    const index = this.db.LUONG.findIndex((item) => item.LuongID === luongId);
    if (index < 0) throw new Error('Không tìm thấy bảng lương.');
    const luong = this.db.LUONG[index];
    if (luong.TrangThai !== 'Chờ duyệt') {
      throw new Error('Chỉ được xóa bảng lương đang Chờ duyệt. Bảng lương đã duyệt hoặc đã thanh toán được giữ để bảo toàn lịch sử.');
    }
    if (thangKey(luong.Thang) >= PAYROLL_AUTO_FROM) {
      throw new Error('Phiếu lương từ tháng 12/2026 được app tự tính nên không cần xóa.');
    }
    this.db.LUONG.splice(index, 1);
    this.db.HOAHONG.forEach((hh) => {
      if (hh.LuongID === luongId) {
        delete hh.LuongID;
        this.hoaHongDirtyIds.add(hh.HoaHongID);
      }
    });
    this.recomputeStaffPayroll(luong.NhanVienID);
    this.refreshKPIs();
    this.save();
    this.logAudit(adminUser.HoTen, adminUser.Email, 'Xóa bảng lương', `Xóa bảng lương ${luong.LuongID} của ${luong.HoTen}, kỳ ${luong.Thang}`);
    return { message: 'Đã xóa bảng lương đang chờ duyệt.' };
  }

  /**
   * Admin chỉ nhập tay lương cơ bản của kỳ, phụ cấp, thưởng, phạt và ghi chú.
   * Chấm công, hoa hồng và tạm ứng luôn lấy từ sổ gốc.
   */
  public updateLuongDetail(
    luongId: string,
    updates: Partial<Luong>,
    adminUser: { HoTen: string; Email: string }
  ): Luong {
    const luong = this.findLuongById(luongId);
    if (!luong) throw new Error('Không tìm thấy bảng lương');
    if (luong.TrangThai === 'Đã thanh toán') throw new Error('Bảng lương đã thanh toán, không thể chỉnh sửa');
    if (luong.TrangThai === 'Đã duyệt') throw new Error('Phiếu lương đã duyệt nên đang khóa. Bấm "Mở lại" trước khi sửa.');

    const money = (value: unknown, label: string) => {
      const amount = Number(value);
      if (!Number.isFinite(amount) || amount < 0) throw new Error(`${label} không hợp lệ.`);
      return Math.round(amount);
    };
    const next = {
      LuongCoBan: updates.LuongCoBan !== undefined ? money(updates.LuongCoBan, 'Lương cơ bản') : luong.LuongCoBan,
      PhuCap: updates.PhuCap !== undefined ? money(updates.PhuCap, 'Phụ cấp') : luong.PhuCap,
      Thuong: updates.Thuong !== undefined ? money(updates.Thuong, 'Thưởng') : luong.Thuong,
      Phat: updates.Phat !== undefined ? money(updates.Phat, 'Phạt') : luong.Phat,
    };
    // Phiếu cũ gộp khấu trừ chấm công vào "Phạt": tách ra trước để không xóa nhầm số admin vừa nhập.
    if (luong.KhauTruChamCong === undefined) luong.KhauTruChamCong = 0;
    Object.assign(luong, next);
    if (updates.GhiChu !== undefined) luong.GhiChu = String(updates.GhiChu);

    this.recomputeStaffPayroll(luong.NhanVienID, luong.Thang);
    this.refreshKPIs();
    this.save();
    this.logAudit(
      adminUser.HoTen,
      adminUser.Email,
      'Chỉnh sửa bảng lương',
      `Sửa bảng lương ${luong.LuongID} của ${luong.HoTen}: Thực lãnh mới = ${luong.ThucLanh.toLocaleString('vi-VN')} đ`
    );
    return luong;
  }

  public duyetLuong(luongId: string, adminUser: { HoTen: string; Email: string }): Luong {
    const luong = this.findLuongById(luongId);
    if (!luong) throw new Error('Không tìm thấy bảng lương');
    if (luong.TrangThai !== 'Chờ duyệt') {
      throw new Error(`Bảng lương đang ở trạng thái "${luong.TrangThai}", không thể duyệt lại.`);
    }
    if (!isPayrollMonthClosed(luong.Thang, this.getStudioToday())) {
      throw new Error(`Tháng ${luong.Thang} chưa kết thúc nên chưa đủ dữ liệu chấm công. Chỉ duyệt lương sau ngày cuối tháng.`);
    }
    // Nợ tạm ứng chuyển từ kỳ trước chỉ chắc chắn khi kỳ trước đã chốt.
    const earlier = this.db.LUONG.find((l) =>
      l.NhanVienID === luong.NhanVienID && l.TrangThai === 'Chờ duyệt' &&
      thangKey(l.Thang) < thangKey(luong.Thang) && thangKey(l.Thang) >= PAYROLL_SYNC_FROM
    );
    if (earlier) throw new Error(`Hãy duyệt lương tháng ${earlier.Thang} của ${luong.HoTen} trước.`);
    // Luôn tính lại theo sổ gốc mới nhất ngay trước khi chốt lương.
    this.recomputeLuong(luong);

    luong.TrangThai = 'Đã duyệt';
    luong.NgayDuyet = new Date().toISOString();
    luong.NguoiDuyet = adminUser.HoTen;

    this.recomputeStaffPayroll(luong.NhanVienID);
    this.refreshKPIs();
    this.save();

    this.logAudit(
      adminUser.HoTen,
      adminUser.Email,
      'Duyệt lương',
      `Duyệt phiếu lương ${luong.LuongID} của ${luong.HoTen} (Thực lãnh: ${luong.ThucLanh.toLocaleString('vi-VN')} đ)`
    );

    this.addNotification(
      `Lương tháng ${luong.Thang} đã được duyệt`,
      `Phiếu lương của bạn đã được quản trị viên duyệt với số tiền thực lãnh là ${luong.ThucLanh.toLocaleString('vi-VN')} đ.`,
      'success',
      luong.NhanVienID
    );

    return luong;
  }

  /** Mở khóa phiếu đã duyệt nhưng chưa trả tiền để sửa lại. */
  public moLaiLuong(luongId: string, adminUser: { HoTen: string; Email: string }): Luong {
    const luong = this.findLuongById(luongId);
    if (!luong) throw new Error('Không tìm thấy bảng lương');
    if (luong.TrangThai !== 'Đã duyệt') throw new Error('Chỉ mở lại được phiếu lương đã duyệt và chưa thanh toán.');
    const later = this.db.LUONG.find((l) =>
      l.NhanVienID === luong.NhanVienID && this.isLuongLocked(l) && thangKey(l.Thang) > thangKey(luong.Thang)
    );
    if (later) throw new Error(`Lương tháng ${later.Thang} của ${luong.HoTen} đã chốt, không thể mở lại tháng ${luong.Thang}.`);

    luong.TrangThai = 'Chờ duyệt';
    delete luong.NgayDuyet;
    delete luong.NguoiDuyet;
    this.recomputeStaffPayroll(luong.NhanVienID, luong.Thang);
    this.refreshKPIs();
    this.save();
    this.logAudit(adminUser.HoTen, adminUser.Email, 'Mở lại phiếu lương', `Mở lại phiếu lương ${luong.LuongID} của ${luong.HoTen}`);
    this.addNotification(
      `Lương tháng ${luong.Thang} đang được kiểm tra lại`,
      'Quản trị viên đã mở lại phiếu lương của bạn. Bạn sẽ nhận thông báo khi phiếu được duyệt lại.',
      'info',
      luong.NhanVienID
    );
    return luong;
  }

  /** Duyệt hoặc xác nhận đã trả cho cả tháng; người bị lỗi được báo lại, những người khác vẫn xong. */
  public xuLyLuongCaThang(
    thang: string,
    action: 'duyet' | 'thanh-toan',
    adminUser: { HoTen: string; Email: string }
  ): { luong: Luong[]; errors: string[] } {
    parseThang(thang);
    const from = action === 'duyet' ? 'Chờ duyệt' : 'Đã duyệt';
    const luong: Luong[] = [];
    const errors: string[] = [];
    for (const item of this.db.LUONG.filter((l) => l.Thang === thang && l.TrangThai === from)) {
      try {
        luong.push(action === 'duyet' ? this.duyetLuong(item.LuongID, adminUser) : this.thanhToanLuong(item.LuongID, adminUser));
      } catch (err: any) {
        errors.push(`${item.HoTen}: ${err.message}`);
      }
    }
    if (luong.length === 0 && errors.length > 0) throw new Error(errors.join('\n'));
    return { luong, errors };
  }

  public thanhToanLuong(luongId: string, adminUser: { HoTen: string; Email: string }): Luong {
    const luong = this.findLuongById(luongId);
    if (!luong) throw new Error('Không tìm thấy bảng lương');
    if (luong.TrangThai !== 'Đã duyệt') {
      throw new Error('Chỉ có thể thanh toán bảng lương đã được duyệt');
    }

    luong.TrangThai = 'Đã thanh toán';
    luong.NgayThanhToan = new Date().toISOString();
    luong.NguoiThanhToan = adminUser.HoTen;

    this.refreshKPIs();
    this.save();

    this.logAudit(
      adminUser.HoTen,
      adminUser.Email,
      'Thanh toán lương',
      `Xác nhận thanh toán lương ${luong.LuongID} của ${luong.HoTen} (${luong.ThucLanh.toLocaleString('vi-VN')} đ)`
    );

    this.addNotification(
      `Đã thanh toán lương tháng ${luong.Thang}`,
      `Lương tháng ${luong.Thang} (${luong.ThucLanh.toLocaleString('vi-VN')} đ) đã được studio thanh toán thành công!`,
      'success',
      luong.NhanVienID
    );

    return luong;
  }

  /**
   * Đối chiếu một khoản với bảng giá & công thức. Nhân viên luôn bị tính lại
   * theo bảng, chỉ mục "Khác" giữ số tiền tự nhập. Admin được sửa số tiền; khi
   * đó phần diễn giải bỏ trống vì không còn đúng công thức.
   */
  private applyIncomeRule(
    data: { NoiDung: string; Ngay: string; ChiNhanh?: string; LoaiKhoan?: 'Tiền Show' | 'Hoa Hồng'; DoanhThu?: number; SoTienHoaHong?: number; CongViecID?: string },
    staff: NhanVien,
    isAdmin: boolean
  ): { rule?: IncomeRule; amount?: number; explain?: string } {
    const kind = data.LoaiKhoan || 'Hoa Hồng';
    const rules = this.getIncomeRules().rules;
    // Nội dung hiển thị quyết định công việc của nhân viên, để không thể gửi
    // tên việc này kèm mã của việc khác có giá cao hơn.
    const rule = !isAdmin && kind === 'Tiền Show'
      ? findShowRuleInDescription(rules, data.NoiDung)
      : rules.find((item) => item.id === data.CongViecID && item.kind === kind);
    if (!rule) return {};
    const result = calcIncome(rule, { chiNhanh: data.ChiNhanh, ngay: data.Ngay, nhom: staff.Quyen, doanhThu: Number(data.DoanhThu) || 0 });
    const typed = Math.round(Number(data.SoTienHoaHong) || 0);
    if (isAdmin && typed > 0 && typed !== result.amount) return { rule, amount: typed };
    if (result.amount <= 0) throw new Error(`"${rule.label}" tính ra 0đ, kiểm tra lại số tiền nhập.`);
    return { rule, amount: result.amount, explain: result.explain };
  }

  // HOAHONG methods
  public getHoaHongList(filter?: { nhanVienId?: string; trangThai?: string; month?: string }): HoaHong[] {
    let result = [...this.db.HOAHONG];
    if (filter?.nhanVienId) {
      result = result.filter((hh) => hh.NhanVienID === filter.nhanVienId);
    }
    if (filter?.trangThai) {
      result = result.filter((hh) => hh.TrangThai === filter.trangThai);
    }
    if (filter?.month) {
      const [m, y] = filter.month.split('/');
      const prefix = `${y}-${m.padStart(2, '0')}`;
      result = result.filter((hh) => hh.Ngay.startsWith(prefix));
    }
    return result.sort((a, b) => b.Ngay.localeCompare(a.Ngay));
  }

  public createHoaHong(
    data: {
      NhanVienID: string;
      Ngay: string;
      NoiDung: string;
      ChiNhanh?: 'HP_DONG_XOAI' | 'HP_BINH_LONG';
      LoaiKhoan?: 'Tiền Show' | 'Hoa Hồng';
      DoanhThu?: number;
      TyLeHoaHong?: number;
      SoTienHoaHong?: number;
      CongViecID?: string;
      AnhChungTu?: string;
      GhiChu?: string;
      TaoBoi?: 'Admin' | 'Nhân viên';
      TrangThaiThanhToan?: 'Đã thanh toán' | 'Chưa thanh toán';
      PhuongThucThanhToan?: 'Chuyển khoản' | 'Tiền mặt' | '';
    },
    user: { HoTen: string; Email: string; Quyen?: string }
  ): HoaHong {
    const nv = this.findNhanVienById(data.NhanVienID);
    if (!nv) throw new Error('Nhân viên không tồn tại');

    const loaiKhoan = data.LoaiKhoan || 'Hoa Hồng';
    const ngay = data.Ngay || new Date().toISOString().split('T')[0];
    const applied = this.applyIncomeRule({ ...data, Ngay: ngay, LoaiKhoan: loaiKhoan }, nv, user.Quyen === 'Admin');
    const doanhThu = applied.rule?.kind === 'Tiền Show' ? applied.rule.price : Number(data.DoanhThu) || 0;
    const tyLe = applied.rule ? effectiveRate(applied.rule, applied.amount!, doanhThu) : Number(data.TyLeHoaHong) || 0;

    let soTien = 0;
    if (applied.amount !== undefined) {
      soTien = applied.amount;
    } else if (loaiKhoan === 'Tiền Show') {
      soTien = data.SoTienHoaHong !== undefined && data.SoTienHoaHong > 0
        ? Number(data.SoTienHoaHong)
        : Math.round((doanhThu * (tyLe > 0 ? tyLe : 100)) / 100);
    } else {
      soTien = data.SoTienHoaHong && tyLe === 0
        ? Number(data.SoTienHoaHong)
        : Math.round((doanhThu * tyLe) / 100);
    }

    const hoaHongId = `HH-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 1000)}`;

    const newHoaHong: HoaHong = {
      HoaHongID: hoaHongId,
      NhanVienID: nv.NhanVienID,
      HoTen: nv.HoTen,
      ...(data.ChiNhanh ? { ChiNhanh: data.ChiNhanh } : {}),
      Ngay: ngay,
      NoiDung: data.NoiDung.trim(),
      LoaiKhoan: loaiKhoan,
      DoanhThu: doanhThu,
      TyLeHoaHong: tyLe,
      SoTienHoaHong: soTien,
      AnhChungTu: data.AnhChungTu,
      TrangThai: 'Chờ duyệt',
      GhiChu: data.GhiChu || '',
      ...(applied.rule ? { CongViecID: applied.rule.id, DienGiai: applied.explain || '' } : {}),
      TaoBoi: data.TaoBoi || (user.Quyen === 'Admin' ? 'Admin' : 'Nhân viên'),
      TrangThaiThanhToan: data.TrangThaiThanhToan || 'Chưa thanh toán',
      PhuongThucThanhToan: data.TrangThaiThanhToan === 'Đã thanh toán' ? (data.PhuongThucThanhToan || '') : '',
    };

    this.db.HOAHONG.unshift(newHoaHong);
    this.hoaHongDirtyIds.add(newHoaHong.HoaHongID);
    this.save();

    this.logAudit(
      user.HoTen,
      user.Email,
      `Thêm kê khai ${loaiKhoan}`,
      `Kê khai ${newHoaHong.HoaHongID} (${loaiKhoan}) cho ${nv.HoTen}: ${soTien.toLocaleString('vi-VN')} đ`
    );

    // If submitted by employee, send notification to admin
    if (newHoaHong.TaoBoi === 'Nhân viên') {
      this.addNotification(
        `Yêu cầu duyệt ${loaiKhoan} từ ${nv.HoTen}`,
        `${nv.HoTen} vừa gửi kê khai ${loaiKhoan}: "${newHoaHong.NoiDung}" với số tiền ${soTien.toLocaleString('vi-VN')} đ. Vui lòng kiểm tra và duyệt.`,
        'info'
      );
    }

    return newHoaHong;
  }

  public updateHoaHong(
    hoaHongId: string,
    data: { NhanVienID: string; Ngay: string; NoiDung: string; ChiNhanh?: 'HP_DONG_XOAI' | 'HP_BINH_LONG'; LoaiKhoan?: 'Tiền Show' | 'Hoa Hồng'; DoanhThu?: number; TyLeHoaHong?: number; SoTienHoaHong?: number; CongViecID?: string; GhiChu?: string; TrangThaiThanhToan?: 'Đã thanh toán' | 'Chưa thanh toán'; PhuongThucThanhToan?: 'Chuyển khoản' | 'Tiền mặt' | '' },
    adminUser: { HoTen: string; Email: string }
  ): HoaHong {
    const hh = this.db.HOAHONG.find((item) => item.HoaHongID === hoaHongId);
    if (!hh) throw new Error('Không tìm thấy phiếu hoa hồng.');
    this.assertCommissionNotLocked(hh);
    const staff = this.findNhanVienById(data.NhanVienID);
    if (!staff) throw new Error('Nhân viên không tồn tại.');
    if (!data.Ngay || !/^\d{4}-\d{2}-\d{2}$/.test(data.Ngay)) throw new Error('Ngày không hợp lệ.');
    if (!data.NoiDung?.trim()) throw new Error('Vui lòng nhập nội dung.');
    const oldStaffId = hh.NhanVienID;
    const oldMonth = thangOfDate(hh.Ngay);
    const loai = data.LoaiKhoan || hh.LoaiKhoan || 'Hoa Hồng';
    const doanhThu = Math.max(0, Number(data.DoanhThu) || 0);
    // Phiếu cũ giữ nguyên số tiền và diễn giải nếu Admin không đổi số tiền, kể
    // cả khi công thức đã khác hoặc công việc đã bị xóa khỏi bảng.
    const typedAmount = Math.round(Number(data.SoTienHoaHong) || 0);
    const unchanged = !!data.CongViecID && data.CongViecID === hh.CongViecID && loai === hh.LoaiKhoan && typedAmount === hh.SoTienHoaHong && typedAmount > 0;
    const applied = unchanged
      ? { amount: hh.SoTienHoaHong, explain: hh.DienGiai }
      : this.applyIncomeRule({ ...data, LoaiKhoan: loai, ChiNhanh: data.ChiNhanh || hh.ChiNhanh }, staff, true);
    const byRule = applied.amount !== undefined;
    const tyLe = 'rule' in applied && applied.rule
      ? effectiveRate(applied.rule, applied.amount!, doanhThu)
      : Math.max(0, Number(data.TyLeHoaHong) || 0);
    const amount = byRule ? applied.amount! : loai === 'Tiền Show'
      ? Math.max(0, Number(data.SoTienHoaHong) || 0)
      : (tyLe > 0 ? Math.round(doanhThu * tyLe / 100) : Math.max(0, Number(data.SoTienHoaHong) || 0));
    Object.assign(hh, {
      NhanVienID: staff.NhanVienID, HoTen: staff.HoTen, Ngay: data.Ngay,
      ...(data.ChiNhanh ? { ChiNhanh: data.ChiNhanh } : {}), NoiDung: data.NoiDung.trim(), LoaiKhoan: loai, DoanhThu: doanhThu,
      TyLeHoaHong: tyLe, SoTienHoaHong: amount, GhiChu: data.GhiChu || '',
      CongViecID: byRule ? data.CongViecID : '', DienGiai: byRule ? applied.explain || '' : '',
      ...(data.TrangThaiThanhToan ? {
        TrangThaiThanhToan: data.TrangThaiThanhToan,
        PhuongThucThanhToan: data.TrangThaiThanhToan === 'Đã thanh toán' ? (data.PhuongThucThanhToan || '') : '',
      } : {}),
    });
    this.hoaHongDirtyIds.add(hh.HoaHongID);
    if (oldStaffId !== hh.NhanVienID) {
      delete hh.LuongID;
      this.recomputeStaffPayroll(oldStaffId, oldMonth);
    }
    this.recomputeStaffPayroll(hh.NhanVienID, oldMonth, thangOfDate(hh.Ngay));
    this.refreshKPIs();
    this.save();
    this.logAudit(adminUser.HoTen, adminUser.Email, 'Sửa phiếu hoa hồng', `Cập nhật phiếu ${hh.HoaHongID} của ${hh.HoTen}: ${amount.toLocaleString('vi-VN')} đ`);
    return hh;
  }

  public duyetHoaHong(
    hoaHongId: string,
    dongY: boolean,
    adminUser: { HoTen: string; Email: string }
  ): HoaHong {
    const hh = this.db.HOAHONG.find((item) => item.HoaHongID === hoaHongId);
    if (!hh) throw new Error('Không tìm thấy bản ghi hoa hồng');

    const nextStatus = dongY ? 'Đã duyệt' : 'Từ chối';
    // Tránh ghi Firestore, tạo audit và gửi thông báo lặp khi Admin bấm duyệt nhiều lần.
    if (hh.TrangThai === nextStatus) return hh;
    this.assertCommissionNotLocked(hh);

    hh.TrangThai = nextStatus;
    hh.NgayDuyet = new Date().toISOString();
    hh.NguoiDuyet = adminUser.HoTen;
    this.hoaHongDirtyIds.add(hh.HoaHongID);

    this.recomputeStaffPayroll(hh.NhanVienID, thangOfDate(hh.Ngay));
    const kyLuong = this.getCommissionPayrollMonth(hh);
    this.refreshKPIs();
    this.save();

    this.logAudit(
      adminUser.HoTen,
      adminUser.Email,
      dongY ? 'Duyệt hoa hồng' : 'Từ chối hoa hồng',
      `${dongY ? 'Duyệt' : 'Từ chối'} hoa hồng ${hh.HoaHongID} của ${hh.HoTen} (${hh.SoTienHoaHong.toLocaleString('vi-VN')} đ)`
    );

    this.addNotification(
      dongY ? 'Hoa hồng đã được duyệt' : 'Hoa hồng bị từ chối',
      `Khoản hoa hồng "${hh.NoiDung}" (${hh.SoTienHoaHong.toLocaleString('vi-VN')} đ) đã ${dongY ? (kyLuong ? `được duyệt và cộng vào lương tháng ${kyLuong}` : 'được duyệt (đã thanh toán trước, không cộng vào lương)') : 'bị từ chối'}.`,
      dongY ? 'success' : 'warning',
      hh.NhanVienID
    );

    return hh;
  }

  public deleteHoaHong(id: string, adminUser: { HoTen: string; Email: string }): boolean {
    const hh = this.db.HOAHONG.find((h) => h.HoaHongID === id);
    if (!hh) throw new Error('Hoa hồng không tồn tại');
    this.assertCommissionNotLocked(hh);

    this.db.HOAHONG = this.db.HOAHONG.filter((h) => h.HoaHongID !== id);
    this.hoaHongDirtyIds.delete(id);
    this.hoaHongDeletedIds.add(id);
    this.recomputeStaffPayroll(hh.NhanVienID, thangOfDate(hh.Ngay));
    this.refreshKPIs();
    this.save();

    this.logAudit(
      adminUser.HoTen,
      adminUser.Email,
      'Xóa hoa hồng',
      `Xóa hoa hồng ${hh.HoaHongID} của ${hh.HoTen}`
    );
    return true;
  }

  // Backup & Restore
  public backupDatabase(): { filename: string; data: DatabaseSchema } {
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const filename = `backup_hanhphambridal_${timestamp}.json`;
    const backupPath = path.resolve(BACKUP_DIR, filename);
    fs.writeFileSync(backupPath, JSON.stringify(this.db, null, 2), 'utf-8');
    return { filename, data: this.db };
  }

  public async restoreDatabase(incoming: DatabaseSchema, adminUser: { HoTen: string; Email: string }): Promise<boolean> {
    if (!incoming.NHANVIEN || !Array.isArray(incoming.NHANVIEN)) {
      throw new Error('Dữ liệu phục hồi không hợp lệ: thiếu bảng NHANVIEN');
    }
    const restoreStartedAt = Date.now();
    const restoreCounts = Object.fromEntries(['NHANVIEN','CHAMCONG','LUONG','TAM_UNG','HOAHONG','THONGKE','AUDIT_LOG','NOTIFICATIONS','QUAN_LY'].map((key) => [key, Array.isArray((incoming as any)[key]) ? (incoming as any)[key].length : 0]));
    let restoreBytes = 0;
    try { restoreBytes = Buffer.byteLength(JSON.stringify(incoming), 'utf8'); } catch { restoreBytes = -1; }
    console.info('[RESTORE] database stage: validate passed', { restoreBytes, restoreCounts });
    // Make safety backup of current state first.
    // Keep the current live database untouched until the incoming payload passes validation.
    this.backupDatabase();
    console.info('[RESTORE] database stage: safety backup created', { elapsedMs: Date.now() - restoreStartedAt });

    const restored: DatabaseSchema = {
      ...incoming,
      NHANVIEN: incoming.NHANVIEN,
      CHAMCONG: Array.isArray(incoming.CHAMCONG) ? incoming.CHAMCONG : [],
      LUONG: Array.isArray(incoming.LUONG) ? incoming.LUONG : [],
      TAM_UNG: Array.isArray(incoming.TAM_UNG) ? incoming.TAM_UNG : [],
      HOAHONG: Array.isArray(incoming.HOAHONG) ? incoming.HOAHONG : [],
      THONGKE: Array.isArray(incoming.THONGKE) ? incoming.THONGKE : [],
      AUDIT_LOG: Array.isArray(incoming.AUDIT_LOG) ? incoming.AUDIT_LOG : [],
      NOTIFICATIONS: Array.isArray(incoming.NOTIFICATIONS) ? incoming.NOTIFICATIONS : [],
      QUAN_LY: Array.isArray(incoming.QUAN_LY) ? incoming.QUAN_LY : [],
      SYSTEM_CONFIG: incoming.SYSTEM_CONFIG || { ...DEFAULT_CONFIG },
      THEME: incoming.THEME || { ...DEFAULT_THEME },
    };

    // Stage the restore without mutating live in-memory state first.
    // Drain any queued write before replacing the source snapshot.
    await this.firestoreSaveQueue.catch((error) => {
      console.error('[Firebase] Previous queued write failed before restore:', error);
    });
    console.info('[RESTORE] database stage: prior writes drained', { elapsedMs: Date.now() - restoreStartedAt });

    const previousDatabase = this.db;
    this.db = restored;
    this.hoaHongDirtyIds.clear();
    this.hoaHongDeletedIds.clear();
    this.chamCongDirtyIds.clear();
    this.chamCongDeletedIds.clear();
    this.auditDirtyIds.clear();
    this.quanLyDirtyIds.clear();
    this.quanLyDeletedIds.clear();

    // Restore is a full snapshot, not a normal mutation. Persist every table,
    // including tables ordinarily managed through record-level deltas, and set
    // cut-off checkpoints so pre-restore deltas cannot overlay restored data.
    this.refreshKPIs();
    try {
      const restoreCheckpoint = new Date().toISOString();
      const restoreDeltaCheckpoints = {
        HOAHONG: restoreCheckpoint,
        QUAN_LY: restoreCheckpoint,
        CHAMCONG: restoreCheckpoint,
      };
      console.info('[RESTORE] database stage: Firestore snapshot write started', { tables: this.firestoreTables, restoreBytes, restoreCounts });
      await this.persistToFirestoreNow(this.firestoreTables, restoreDeltaCheckpoints);
      console.info('[RESTORE] database stage: Firestore snapshot write finished', { elapsedMs: Date.now() - restoreStartedAt });
      this.firestoreDeltaCheckpoints = { ...restoreDeltaCheckpoints };
      this.hoaHongRecordStorageEnabled = false;
      if (this.firestore) {
        const rootRef = this.firestore.collection(this.firestoreCollection).doc(this.firestoreDocument);
        await rootRef.collection('meta').doc('HOAHONG_RECORDS').delete();
        // AUDIT_LOG deltas have no checkpoint, so remove old overlay records.
        const auditRef = rootRef.collection('auditLogMutations');
        while (true) {
          const page = await auditRef.limit(400).get();
          if (page.empty) break;
          const batch = this.firestore!.batch();
          page.docs.forEach((doc) => batch.delete(doc.ref));
          await batch.commit();
        }
      }
      this.captureFirestoreSnapshots();
      this.logAudit(adminUser.HoTen, adminUser.Email, 'Khôi phục database', 'Đã khôi phục toàn bộ database từ bản backup');
      await this.saveAndVerify();
    } catch (error) {
      // Keep old in-memory state if restore fails; report the failure explicitly.
      this.db = previousDatabase;
      throw error;
    }

    return true;
  }

  public getConfig(): SystemConfig {
    const officialAddress = '321 Lê Quý Đôn, Tân Xuân, Bình Phước, Đồng Nai';
    if (this.db.SYSTEM_CONFIG.DiaChi !== officialAddress) {
      this.db.SYSTEM_CONFIG.DiaChi = officialAddress;
      this.save();
    }
    return this.db.SYSTEM_CONFIG;
  }

  public updateConfig(newConfig: Partial<SystemConfig>, adminUser: { HoTen: string; Email: string }): SystemConfig {
    // Bảng công thức chỉ đổi qua updateIncomeRules, để form cấu hình chung (có
    // thể đang giữ bản cũ) không ghi đè.
    const { CongThucThuNhap: _ignored, ...rest } = newConfig || {};
    this.db.SYSTEM_CONFIG = {
      ...this.db.SYSTEM_CONFIG,
      ...rest,
    };
    this.save();
    this.logAudit(
      adminUser.HoTen,
      adminUser.Email,
      'Cập nhật cấu hình hệ thống',
      'Thay đổi thiết lập giờ làm / studio / tự động hóa'
    );
    return this.db.SYSTEM_CONFIG;
  }

  public getIncomeRules(): IncomeRuleTable {
    const saved = this.db.SYSTEM_CONFIG?.CongThucThuNhap;
    if (saved && Array.isArray(saved.rules)) return saved;
    return { version: 0, rules: DEFAULT_INCOME_RULES.map((rule) => ({ ...rule, conditions: [] })) };
  }

  /** Lưu bảng giá & công thức. Chỉ áp dụng cho khoản kê khai sau đó; phiếu cũ giữ nguyên số tiền. */
  public updateIncomeRules(input: unknown, baseVersion: number, adminUser: { HoTen: string; Email: string }): IncomeRuleTable {
    const before = this.getIncomeRules();
    if (baseVersion !== before.version) {
      // Gửi lại đúng nội dung đã nhận (lần trước Firebase chưa xác nhận): coi như lưu xong.
      if (JSON.stringify(normalizeRules(input)) === JSON.stringify(before.rules)) return before;
      throw new Error('Bảng này vừa được sửa ở nơi khác. Bấm "Bỏ thay đổi" để tải bản mới rồi sửa lại.');
    }
    const rules = normalizeRules(input);
    const table: IncomeRuleTable = { version: before.version + 1, rules };
    this.db.SYSTEM_CONFIG = { ...this.db.SYSTEM_CONFIG, CongThucThuNhap: table };
    this.save();

    const describe = (rule: IncomeRule) => [
      rule.kind === 'Tiền Show' ? `giá ${rule.price.toLocaleString('vi-VN')}đ` : '',
      `tỷ lệ ${rule.rate}%`,
      rule.formula,
      ...rule.conditions.map((c) => `${describeCondition(c)}: ${c.formula}`),
      rule.min !== null ? `thấp nhất ${rule.min.toLocaleString('vi-VN')}đ` : '',
      rule.max !== null ? `cao nhất ${rule.max.toLocaleString('vi-VN')}đ` : '',
      rule.active ? '' : 'đang tắt',
    ].filter(Boolean).join(', ');
    const changes: string[] = [];
    for (const rule of rules) {
      const old = before.rules.find((item) => item.id === rule.id);
      if (!old) changes.push(`Thêm "${rule.label}" (${describe(rule)})`);
      else if (old.label !== rule.label || describe(old) !== describe(rule)) {
        changes.push(`Sửa "${old.label}"${old.label !== rule.label ? ` thành "${rule.label}"` : ''}: ${describe(old)} → ${describe(rule)}`);
      }
    }
    for (const old of before.rules) {
      if (!rules.some((rule) => rule.id === old.id)) changes.push(`Xóa "${old.label}" (${describe(old)})`);
    }
    this.logAudit(adminUser.HoTen, adminUser.Email, 'Cập nhật giá & công thức tiền show, hoa hồng', changes.join('; ') || 'Đổi thứ tự công việc');
    return table;
  }

  // Remove the known seeded demo employee and only records linked to that employee.
  // All unrelated user-entered data, Admin credentials, studio config and theme are preserved.

  public getQuanLyRecords(module?: QuanLyModule): QuanLyRecord[] {
    const list = this.db.QUAN_LY || [];
    return module ? list.filter((x) => x.Module === module) : [...list];
  }

  public createQuanLyRecord(module: QuanLyModule, data: Record<string, any>, adminUser: { HoTen: string; Email: string }): QuanLyRecord {
    if (!['CONG_VIEC', 'HOP_DONG', 'THU_CHI', 'NGHI_PHEP', 'LICH_CUOI'].includes(module)) {
      throw new Error('Module nghiệp vụ không hợp lệ.');
    }
    const now = new Date().toISOString();
    const record: QuanLyRecord = {
      QuanLyID: `QL-${module}-${Date.now().toString(36)}-${Math.floor(Math.random() * 1000)}`,
      Module: module,
      DuLieu: data || {},
      TaoLuc: now,
      CapNhatLuc: now,
      TaoBoi: adminUser.HoTen,
    };
    this.db.QUAN_LY.unshift(record);
    this.quanLyDirtyIds.add(record.QuanLyID);
    this.save();
    this.logAudit(adminUser.HoTen, adminUser.Email, `Tạo ${module}`, JSON.stringify(data || {}));
    return record;
  }

  public updateQuanLyRecord(id: string, data: Record<string, any>, adminUser: { HoTen: string; Email: string }): QuanLyRecord {
    const record = (this.db.QUAN_LY || []).find((x) => x.QuanLyID === id);
    if (!record) throw new Error('Không tìm thấy dữ liệu nghiệp vụ.');
    record.DuLieu = { ...record.DuLieu, ...(data || {}) };
    record.CapNhatLuc = new Date().toISOString();
    this.quanLyDirtyIds.add(record.QuanLyID);
    this.save();
    this.logAudit(adminUser.HoTen, adminUser.Email, `Cập nhật ${record.Module}`, id);
    return record;
  }

  public deleteQuanLyRecord(id: string, adminUser: { HoTen: string; Email: string }) {
    const index = (this.db.QUAN_LY || []).findIndex((x) => x.QuanLyID === id);
    if (index < 0) throw new Error('Không tìm thấy dữ liệu nghiệp vụ.');
    const [removed] = this.db.QUAN_LY.splice(index, 1);
    this.quanLyDirtyIds.delete(removed.QuanLyID);
    this.quanLyDeletedIds.add(removed.QuanLyID);
    this.save();
    this.logAudit(adminUser.HoTen, adminUser.Email, `Xóa ${removed.Module}`, id);
    return { message: 'Xóa dữ liệu thành công.' };
  }

  // Bridal inventory is stored in its own Firestore subcollection. It is
  // intentionally excluded from the legacy database table snapshots so a
  // 1,000-3,000 item catalog never gets serialized during payroll mutations.
  private getVayCuoiCollection() {
    if (!this.firestoreEnabled || !this.firestore) {
      throw new Error('Kho váy cưới chưa kết nối Firestore. Dữ liệu chưa được lưu.');
    }
    return this.firestore
      .collection(this.firestoreCollection)
      .doc(this.firestoreDocument)
      .collection('bridalInventory')
      .doc('catalog')
      .collection('items');
  }

  public async listVayCuoiItems(limit = 30, cursor?: string): Promise<{ items: VayCuoiItem[]; nextCursor: string | null }> {
    await this.waitUntilReady();
    const safeLimit = Math.min(50, Math.max(1, Math.floor(limit) || 30));
    let query = this.getVayCuoiCollection().orderBy('CapNhatLuc', 'desc').limit(safeLimit);
    if (cursor) {
      const cursorSnap = await this.getVayCuoiCollection().doc(cursor).get();
      if (!cursorSnap.exists) throw new Error('Mốc phân trang không còn tồn tại. Vui lòng tải lại danh sách.');
      query = query.startAfter(cursorSnap);
    }
    const snap = await query.get();
    const items = snap.docs.map((doc) => doc.data() as VayCuoiItem);
    return { items, nextCursor: snap.docs.length === safeLimit ? snap.docs[snap.docs.length - 1].id : null };
  }

  public async getVayCuoiItemByQr(maQR: string): Promise<VayCuoiItem | null> {
    await this.waitUntilReady();
    const normalized = String(maQR || '').trim().toUpperCase();
    if (!normalized) return null;
    const snap = await this.getVayCuoiCollection().doc(normalized).get();
    return snap.exists ? (snap.data() as VayCuoiItem) : null;
  }

  public async createVayCuoiItem(data: Partial<VayCuoiItem>, actor: string): Promise<VayCuoiItem> {
    await this.waitUntilReady();
    const name = String(data.TenSanPham || '').trim();
    const category = String(data.LoaiSanPham || '') as LoaiSanPhamKho;
    const allowedCategories: LoaiSanPhamKho[] = ['Váy cưới', 'Vest', 'Áo dài', 'Phụ kiện'];
    if (!name || !allowedCategories.includes(category)) throw new Error('Vui lòng nhập tên và loại sản phẩm hợp lệ.');
    const now = new Date().toISOString();
    const id = 'HP-' + randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase();
    const item: VayCuoiItem = {
      VayCuoiID: id,
      MaQR: id,
      TenSanPham: name.slice(0, 160),
      LoaiSanPham: category,
      BoSuuTap: String(data.BoSuuTap || '').slice(0, 100),
      Size: String(data.Size || '').slice(0, 40),
      MauSac: String(data.MauSac || '').slice(0, 60),
      GiaNhap: Math.max(0, Number(data.GiaNhap || 0)),
      GiaThue: Math.max(0, Number(data.GiaThue || 0)),
      GiaBan: Math.max(0, Number(data.GiaBan || 0)),
      AnhUrl: String(data.AnhUrl || '').trim().slice(0, 1500),
      TrangThai: 'Có sẵn',
      ViTri: String(data.ViTri || '').slice(0, 100),
      TinhTrang: String(data.TinhTrang || 'Tốt').slice(0, 100),
      GhiChu: String(data.GhiChu || '').slice(0, 1000),
      TaoLuc: now,
      CapNhatLuc: now,
      TaoBoi: actor,
      CapNhatBoi: actor,
    };
    const collection = this.getVayCuoiCollection();
    const ref = collection.doc(id);
    await this.firestore!.runTransaction(async (transaction) => {
      await this.assertFirestoreWriterLease(transaction);
      const existing = await transaction.get(ref);
      if (existing.exists) throw new Error('Mã QR bị trùng. Vui lòng tạo lại sản phẩm.');
      transaction.create(ref, item);
    });
    return item;
  }

  public async updateVayCuoiItem(id: string, data: Partial<VayCuoiItem>, actor: string): Promise<VayCuoiItem> {
    await this.waitUntilReady();
    const ref = this.getVayCuoiCollection().doc(String(id || '').trim().toUpperCase());
    const allowedCategories: LoaiSanPhamKho[] = ['Váy cưới', 'Vest', 'Áo dài', 'Phụ kiện'];
    const allowedStatuses: TrangThaiSanPhamKho[] = ['Có sẵn', 'Đã đặt', 'Đang thuê', 'Đang giặt', 'Đang sửa', 'Hư hỏng', 'Thanh lý'];
    let updated: VayCuoiItem | null = null;
    await this.firestore!.runTransaction(async (transaction) => {
      await this.assertFirestoreWriterLease(transaction);
      const snap = await transaction.get(ref);
      if (!snap.exists) throw new Error('Không tìm thấy sản phẩm trong kho.');
      const current = snap.data() as VayCuoiItem;
      const name = data.TenSanPham === undefined ? current.TenSanPham : String(data.TenSanPham).trim();
      const category = (data.LoaiSanPham === undefined ? current.LoaiSanPham : data.LoaiSanPham) as LoaiSanPhamKho;
      const status = (data.TrangThai === undefined ? current.TrangThai : data.TrangThai) as TrangThaiSanPhamKho;
      if (!name || !allowedCategories.includes(category) || !allowedStatuses.includes(status)) {
        throw new Error('Tên, loại sản phẩm hoặc tình trạng không hợp lệ.');
      }
      updated = {
        ...current,
        TenSanPham: name.slice(0, 160),
        LoaiSanPham: category,
        BoSuuTap: data.BoSuuTap === undefined ? current.BoSuuTap : String(data.BoSuuTap).slice(0, 100),
        Size: data.Size === undefined ? current.Size : String(data.Size).slice(0, 40),
        MauSac: data.MauSac === undefined ? current.MauSac : String(data.MauSac).slice(0, 60),
        GiaNhap: data.GiaNhap === undefined ? current.GiaNhap : Math.max(0, Number(data.GiaNhap || 0)),
        GiaThue: data.GiaThue === undefined ? current.GiaThue : Math.max(0, Number(data.GiaThue || 0)),
        GiaBan: data.GiaBan === undefined ? current.GiaBan : Math.max(0, Number(data.GiaBan || 0)),
        AnhUrl: data.AnhUrl === undefined ? current.AnhUrl : String(data.AnhUrl || '').trim().slice(0, 1500),
        TrangThai: status,
        ViTri: data.ViTri === undefined ? current.ViTri : String(data.ViTri).slice(0, 100),
        TinhTrang: data.TinhTrang === undefined ? current.TinhTrang : String(data.TinhTrang).slice(0, 100),
        GhiChu: data.GhiChu === undefined ? current.GhiChu : String(data.GhiChu).slice(0, 1000),
        CapNhatLuc: new Date().toISOString(),
        CapNhatBoi: actor,
      };
      transaction.set(ref, updated);
    });
    return updated!;
  }

  public getRawData(): DatabaseSchema {
    return this.db;
  }
}

export const dbService = new DatabaseService();
