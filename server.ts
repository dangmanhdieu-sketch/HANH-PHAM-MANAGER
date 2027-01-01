import express from 'express';
import { GoogleGenAI } from '@google/genai';
import type { Request, Response, NextFunction } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import bcrypt from 'bcryptjs';
import { gzipSync } from 'node:zlib';
import dotenv from 'dotenv';
import { dbService } from './server/db.ts';
import { inventoryService } from './server/inventory.ts';
import { createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { uploadInventoryImage, trashInventoryImage, uploadAttendancePhoto, getAttendancePhotoDataUrl, createGoogleDriveAuthorizationUrl, exchangeGoogleDriveCode } from './server/drive.ts';
import { isPayrollMonthClosed } from './server/payrollAttendance.ts';
import { automationManager } from './server/automation.ts';
import { createManualBackup, isRestoreRunning, listDriveBackups, previewDriveBackup, restoreFullFromDrive, restoreFullFromFile, restoreMissingItems, startDailyDriveBackup } from './server/driveBackup.ts';
import type { NhanVien, QuanLyModule, QuanLyRecord } from './src/types.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
/** Phiên bản mẫu lịch cưới; lịch mang phiên bản thấp hơn được lưu trữ khi khởi động. */
const WEDDING_SCHEDULE_TEMPLATE_VERSION = 2;
const STATUSES_TASK = ['Chờ phân công', 'Đã giao', 'Đã xác nhận', 'Đang thực hiện', 'Hoàn thành', 'Đã hủy'];

// Always derive the attendance day in the studio timezone, never UTC.
// This prevents the dashboard from showing yesterday's unfinished session
// after midnight in Vietnam and blocking today's check-in button.
function getAppTodayDate(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: process.env.APP_TIMEZONE || 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((part) => part.type === type)?.value || '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

// Render terminates TLS in front of the app; trust one proxy hop so req.ip
// is the real client address (used by login throttling and audit logs).
app.set('trust proxy', 1);
app.disable('x-powered-by');

// Baseline security headers for every response.
app.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), geolocation=(self), microphone=()');
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
  }
  next();
});

// Request body limits. Only full-backup restore may be very large; everyday
// requests (including base64 camera photos) stay at 25 MB so one oversized
// request cannot exhaust server memory.
const RESTORE_BODY_LIMIT = '200mb';
const DEFAULT_BODY_LIMIT = '25mb';
const restoreJsonParser = express.json({ limit: RESTORE_BODY_LIMIT });
const defaultJsonParser = express.json({ limit: DEFAULT_BODY_LIMIT });
app.use((req: Request, res: Response, next: NextFunction) => {
  if (req.path === '/api/backup/restore') return restoreJsonParser(req, res, next);
  return defaultJsonParser(req, res, next);
});
app.use(express.urlencoded({ extended: true, limit: DEFAULT_BODY_LIMIT }));

// Health check for Render. Reports healthy only once Firestore data is loaded.
app.get('/api/health', async (_req: Request, res: Response) => {
  const timeout = new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), 5000));
  try {
    const result = await Promise.race([dbService.waitUntilReady().then(() => 'ready' as const), timeout]);
    res.setHeader('Cache-Control', 'no-store');
    if (result !== 'ready') return res.status(503).json({ status: 'starting' });
    return res.json({ status: 'ok', uptimeSeconds: Math.round(process.uptime()) });
  } catch {
    return res.status(503).json({ status: 'error' });
  }
});

// Compress large JSON API responses for faster loading on mobile networks.
// Node's built-in gzip avoids an extra runtime dependency. Mutations are still
// persisted/verified by the middleware below before the compressed response is sent.
app.use((req: Request, res: Response, next: NextFunction) => {
  const acceptsGzip = /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
  if (!acceptsGzip || req.method === 'HEAD') return next();

  const originalSend = res.send.bind(res);
  res.send = ((body?: any) => {
    const contentType = String(res.getHeader('Content-Type') || '');
    const alreadyEncoded = Boolean(res.getHeader('Content-Encoding'));
    if (
      alreadyEncoded ||
      !contentType.includes('application/json') ||
      res.statusCode === 204 ||
      res.statusCode === 304 ||
      body === undefined ||
      body === null
    ) {
      return originalSend(body);
    }

    const payload = Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8');
    if (payload.length < 1024) return originalSend(body);

    try {
      const compressed = gzipSync(payload, { level: 1 });
      res.setHeader('Content-Encoding', 'gzip');
      res.vary('Accept-Encoding');
      res.removeHeader('Content-Length');
      return originalSend(compressed);
    } catch (error) {
      console.error('[HTTP] JSON gzip compression failed; sending uncompressed response:', error);
      return originalSend(body);
    }
  }) as Response['send'];

  next();
});


// Firebase/Firestore startup gate: wait until dbService has loaded the
// persistent database from Firestore before any API route reads or writes data.
app.use('/api', async (_req: Request, _res: Response, next: NextFunction) => {
  try {
    await dbService.waitUntilReady();
    next();
  } catch (error) {
    next(error);
  }
});

// Retry only transient Firestore/backend failures. Persistence operations use stable IDs,
// so bounded retries do not create duplicate records.
function isTransientPersistenceError(error: any): boolean {
  const code = String(error?.code || error?.message || '').toLowerCase();
  return /unavailable|deadline-exceeded|deadline exceeded|timeout|timed out|aborted|resource-exhausted|connection reset|econnreset|etimedout|temporarily unavailable/.test(code);
}

async function persistMutationWithRetry(): Promise<void> {
  const delays = [250, 750];
  for (let attempt = 1; ; attempt += 1) {
    try {
      await dbService.saveAndVerify();
      if (attempt > 1) console.info('[API] Firestore persistence recovered after retry:', { attempt });
      return;
    } catch (error: any) {
      const transient = isTransientPersistenceError(error);
      if (attempt >= 3 || !transient) {
        console.error('[API] Firestore persistence retry stopped:', { attempt, transient, error: error?.message || error });
        throw error;
      }
      const delayMs = delays[attempt - 1] || 750;
      console.warn('[API] Transient Firestore persistence error; retrying:', { attempt, delayMs, error: error?.message || error });
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

// Persistence barrier for every API mutation.
// Routes may update in-memory data and call save() without awaiting Firestore.
// Delay every successful mutation response until all Firestore tables have been
// written and read back successfully. This prevents false "saved" confirmations.
app.use('/api', (req: Request, res: Response, next: NextFunction) => {
  // Login is an authentication request, not a business-data mutation. Do not
  // turn a successful credential check into a failed login because an audit
  // write is temporarily unavailable. The login audit is queued separately.
  if (req.method === 'POST' && req.path === '/auth/login') return next();
  if (isRestoreRunning() && req.method !== 'GET' && req.method !== 'HEAD') {
    return res.status(503).json({ error: 'Hệ thống đang khôi phục dữ liệu. Vui lòng thử lại sau ít phút.' });
  }
  // Full backup restore already performs its own staged Firestore persistence
  // and durability barrier inside restoreDatabase. Running the generic mutation
  // barrier a second time would rewrite the restored tables again and can keep
  // a large mobile restore request open long enough to be dropped.
  if (req.method === 'POST' && (req.path === '/backup/restore' || /^\/backup\/drive\/[^/]+\/restore-full$/.test(req.path))) return next();
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();

  const originalSend = res.send.bind(res);
  const mutationStartedAt = Date.now();
  let persistenceStarted = false;

  res.send = ((body?: any) => {
    if (persistenceStarted || res.statusCode < 200 || res.statusCode >= 300) {
      return originalSend(body);
    }

    persistenceStarted = true;
    void persistMutationWithRetry()
      .then(() => {
        console.info('[PERF] api-mutation-response', {
          method: req.method,
          path: req.path,
          persistenceAndResponseMs: Date.now() - mutationStartedAt,
          status: res.statusCode,
        });
        return originalSend(body);
      })
      .catch((error: any) => {
        console.error('[API] Mutation blocked because Firestore persistence was not verified:', {
          method: req.method,
          path: req.path,
          error: error?.message || error,
          failedAfterMs: Date.now() - mutationStartedAt,
        });
        if (!res.headersSent) {
          res.statusCode = 503;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
        }
        // Never send raw infrastructure errors, credentials, or provider response
        // bodies to employee browsers. Keep diagnostics in protected server logs.
        return originalSend(JSON.stringify({
          error: 'Máy chủ chưa xác nhận lưu dữ liệu lên Firebase. Vui lòng thử lại sau ít phút hoặc báo Admin kiểm tra nhật ký Render.',
          code: 'FIRESTORE_SAVE_NOT_VERIFIED',
        }));
      });

    return res;
  }) as Response['send'];

  next();
});

// Session tokens are HMAC-SHA256 signed so a client cannot forge or alter
// its identity/role. The signing key comes from SESSION_SECRET when set;
// otherwise it is derived (HKDF) from the Firebase service-account private key,
// which is already a server-only secret on Render. Changing either key logs
// everyone out, which is the intended way to revoke all sessions.
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
let sessionSigningKey: Buffer | null = null;
function getSessionSigningKey(): Buffer {
  if (sessionSigningKey) return sessionSigningKey;
  const explicit = String(process.env.SESSION_SECRET || '');
  if (explicit.length >= 32) {
    sessionSigningKey = Buffer.from(explicit, 'utf8');
    return sessionSigningKey;
  }
  let material = '';
  try {
    material = String(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '{}')?.private_key || '');
  } catch {
    material = '';
  }
  if (material.length >= 32) {
    sessionSigningKey = Buffer.from(hkdfSync('sha256', material, 'hanh-pham-manager', 'session-token-v2', 32));
    return sessionSigningKey;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Thiếu SESSION_SECRET (>= 32 ký tự) hoặc FIREBASE_SERVICE_ACCOUNT_JSON để ký phiên đăng nhập.');
  }
  console.warn('[AUTH] No SESSION_SECRET configured; using an ephemeral development signing key.');
  sessionSigningKey = randomBytes(32);
  return sessionSigningKey;
}

function signSessionPayload(encodedPayload: string): string {
  return createHmac('sha256', getSessionSigningKey()).update(`v2.${encodedPayload}`).digest('base64url');
}

function createToken(user: NhanVien): string {
  const payload = {
    id: user.NhanVienID,
    username: user.TenDangNhap,
    email: user.Email,
    role: user.Quyen,
    exp: Date.now() + SESSION_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return `v2.${encoded}.${signSessionPayload(encoded)}`;
}

function parseToken(tokenStr: string): { id: string; username?: string; email: string; role: string; exp: number } | null {
  try {
    const parts = String(tokenStr || '').split('.');
    // Legacy unsigned tokens (plain base64 JSON) are rejected on purpose.
    if (parts.length !== 3 || parts[0] !== 'v2') return null;
    const [, encoded, signature] = parts;
    const expected = Buffer.from(signSessionPayload(encoded), 'utf8');
    const provided = Buffer.from(signature, 'utf8');
    if (expected.length !== provided.length || !timingSafeEqual(expected, provided)) return null;
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!parsed?.id || !parsed?.username) return null;
    if (typeof parsed.exp !== 'number' || parsed.exp <= Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

// Auth Middleware
interface AuthRequest extends Request {
  user?: NhanVien;
}

function authenticateToken(req: AuthRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({ error: 'Chưa đăng nhập. Vui lòng cung cấp token xác thực.' });
  }

  const payload = parseToken(token);
  if (!payload) {
    return res.status(401).json({ error: 'Phiên đăng nhập đã hết hạn hoặc không hợp lệ.' });
  }

  // Resolve the authenticated account by its unique login name first.
  // Looking up by NhanVienID alone can select another employee if legacy data
  // contains duplicated IDs, causing check-in and commission records to be
  // attributed to the first matching employee in the array.
  const user = dbService.findNhanVienByUsername(payload.username!);
  const matchingEmployeeIds = dbService.getNhanVienList()
    .filter((employee) => employee.NhanVienID === payload.id).length;

  // A token must resolve to exactly one employee record. Otherwise two people
  // sharing one legacy ID could write attendance/commission under the same ID.
  if (!user || user.NhanVienID !== payload.id || matchingEmployeeIds !== 1) {
    console.error('[AUTH] Token identity does not match the employee record:', {
      tokenId: payload.id,
      tokenUsername: payload.username || null,
      matchedId: user?.NhanVienID || null,
    });
    return res.status(401).json({
      error: 'Thông tin nhân viên của phiên đăng nhập không còn khớp dữ liệu hệ thống. Vui lòng đăng xuất và đăng nhập lại.',
    });
  }

  if (user.BiKhoa) {
    return res.status(403).json({ error: 'Tài khoản của bạn đã bị khóa. Vui lòng liên hệ Admin.' });
  }

  req.user = user;
  next();
}

function requireAdmin(req: AuthRequest, res: Response, next: NextFunction) {
  if (!req.user || req.user.Quyen !== 'Admin') {
    return res.status(403).json({ error: 'Từ chối truy cập: Thao tác này chỉ dành cho Admin.' });
  }
  next();
}
// 1. AUTHENTICATION ROUTES
// ==========================================

// Brute-force protection: after LOGIN_MAX_FAILURES wrong passwords for the
// same account from the same IP within LOGIN_WINDOW_MS, block that pair for
// LOGIN_LOCK_MS. Kept in memory (single Render instance).
const LOGIN_MAX_FAILURES = 5;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_LOCK_MS = 15 * 60 * 1000;
const loginFailures = new Map<string, { count: number; firstAt: number; lockedUntil: number }>();
function loginThrottleKey(req: Request, username: string): string {
  return `${req.ip || 'unknown'}|${username.toLowerCase()}`;
}
function getLoginLockRemainingMs(key: string): number {
  const entry = loginFailures.get(key);
  if (!entry) return 0;
  const now = Date.now();
  if (entry.lockedUntil > now) return entry.lockedUntil - now;
  if (now - entry.firstAt > LOGIN_WINDOW_MS) loginFailures.delete(key);
  return 0;
}
function recordLoginFailure(key: string): void {
  const now = Date.now();
  const entry = loginFailures.get(key);
  if (!entry || now - entry.firstAt > LOGIN_WINDOW_MS) {
    loginFailures.set(key, { count: 1, firstAt: now, lockedUntil: 0 });
  } else {
    entry.count += 1;
    if (entry.count >= LOGIN_MAX_FAILURES) entry.lockedUntil = now + LOGIN_LOCK_MS;
  }
  if (loginFailures.size > 5000) {
    for (const [k, v] of loginFailures) if (v.lockedUntil < now && now - v.firstAt > LOGIN_WINDOW_MS) loginFailures.delete(k);
  }
}

app.post('/api/auth/login', (req: Request, res: Response) => {
  try {
    // Hỗ trợ username là chính; email chỉ giữ tương thích với client cũ.
    const username = String(req.body?.username || req.body?.email || '').trim();
    const password = String(req.body?.password || '');
    const throttleKey = loginThrottleKey(req, username);
    const lockRemainingMs = getLoginLockRemainingMs(throttleKey);
    if (lockRemainingMs > 0) {
      res.setHeader('Retry-After', String(Math.ceil(lockRemainingMs / 1000)));
      return res.status(429).json({
        error: `Bạn đã nhập sai quá nhiều lần. Vui lòng thử lại sau ${Math.ceil(lockRemainingMs / 60000)} phút.`,
      });
    }

    if (!username || !password) {
      return res.status(400).json({
        error: 'Vui lòng nhập đầy đủ Tên đăng nhập và Mật khẩu.',
      });
    }

    let user = dbService.findNhanVienByUsername(username);

    // Tạm thời cho phép Email đăng nhập để tương thích app cũ.
    if (!user && username.includes('@')) {
      user = dbService.findNhanVienByEmail(username);
    }

    if (!user) {
      recordLoginFailure(throttleKey);
      return res.status(401).json({
        error: 'Tên đăng nhập hoặc mật khẩu không chính xác.',
      });
    }

    if (user.BiKhoa) {
      return res.status(403).json({
        error: 'Tài khoản của bạn đã bị khóa.',
      });
    }

    // Chỉ xác thực bằng mật khẩu đã hash trong database.
    // Không còn mật khẩu hard-code như admin123 / 211811868 / 123456.
    const isMatch = !!user.MatKhau && bcrypt.compareSync(password, user.MatKhau);

    if (!isMatch) {
      recordLoginFailure(throttleKey);
      return res.status(401).json({
        error: 'Tên đăng nhập hoặc mật khẩu không chính xác.',
      });
    }

    loginFailures.delete(throttleKey);
    const token = createToken(user);
    const { MatKhau: _, ...userSafe } = user;

    dbService.logAudit(
      user.HoTen,
      user.Email,
      'Đăng nhập hệ thống',
      `Đăng nhập thành công với username: ${user.TenDangNhap}`,
      req.ip
    );

    // Persist login audit asynchronously. Authentication must remain available
    // even if Firestore is briefly unavailable; failures remain visible in logs.
    void dbService.saveAndVerify().catch((error: any) => {
      console.error('[AUTH] Login succeeded but audit log sync failed:', error?.message || error);
    });

    return res.json({
      user: userSafe,
      token,
      message: 'Đăng nhập thành công',
    });
  } catch (err: any) {
    console.error('Login error:', err);
    return res.status(500).json({
      error: err.message || 'Lỗi server',
    });
  }
});

app.get('/api/auth/me', authenticateToken, (req: AuthRequest, res: Response) => {
  const { MatKhau: _, ...userSafe } = req.user!;
  res.json({ user: userSafe });
});

app.post('/api/auth/change-password', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    const { oldPassword, newPassword } = req.body;
    if (!newPassword || newPassword.length < 6) {
      return res.status(400).json({ error: 'Mật khẩu mới phải có ít nhất 6 ký tự.' });
    }

    const user = req.user!;
    if (user.MatKhau && !bcrypt.compareSync(oldPassword, user.MatKhau)) {
      return res.status(400).json({ error: 'Mật khẩu hiện tại không đúng.' });
    }

    dbService.updateNhanVien(user.NhanVienID, { MatKhau: newPassword }, { HoTen: user.HoTen, Email: user.Email });
    return res.json({ message: 'Đổi mật khẩu thành công.' });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// ==========================================
// 2. NHANVIEN (STAFF) ROUTES
// ==========================================

app.get('/api/nhanvien', authenticateToken, (req: AuthRequest, res: Response) => {
  const user = req.user!;
  // Non-admin can only see their own profile or public staff directory list (without salary)
  if (user.Quyen === 'Admin') {
    const list = dbService.getNhanVienList().map(({ MatKhau, MatKhauHienThi, ...safe }) => safe);
    return res.json(list);
  } else {
    // Return staff directory list with public info + bank info for all staff
    const list = dbService.getNhanVienList().map((nv) => {
      if (nv.NhanVienID === user.NhanVienID) {
        const { MatKhau, MatKhauHienThi, ...safe } = nv;
        return safe;
      }
      return {
        NhanVienID: nv.NhanVienID,
        HoTen: nv.HoTen,
        ChucVu: nv.ChucVu,
        AnhNhanVien: nv.AnhNhanVien,
        TrangThai: nv.TrangThai,
        SDT: nv.SDT,
        Email: nv.Email,
        NgayVaoLam: nv.NgayVaoLam,
        // Bank details and financial/authentication fields are private and
        // should not be exposed in the general staff directory.
        LuongCoBan: 0,
        Quyen: nv.Quyen,
      };
    });
    return res.json(list);
  }
});

app.get('/api/nhanvien/:id', authenticateToken, (req: AuthRequest, res: Response) => {
  const user = req.user!;
  const targetId = req.params.id;

  if (user.Quyen !== 'Admin' && user.NhanVienID !== targetId) {
    return res.status(403).json({ error: 'Bạn không có quyền xem thông tin nhân viên khác.' });
  }

  const nv = dbService.findNhanVienById(targetId);
  if (!nv) {
    return res.status(404).json({ error: 'Không tìm thấy nhân viên.' });
  }

  const { MatKhau: _, MatKhauHienThi: __, ...safe } = nv;
  return res.json(safe);
});

app.post('/api/nhanvien', authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const created = dbService.createNhanVien(req.body, {
      HoTen: req.user!.HoTen,
      Email: req.user!.Email,
    });
    const { MatKhau: _, ...safe } = created;
    return res.status(201).json(safe);
  } catch (err: any) {
    console.error('[API] Create employee failed:', err);
    return res.status(400).json({ error: err.message || 'Không thể tạo nhân viên.' });
  }
});

app.put('/api/nhanvien/:id', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    const user = req.user!;
    const targetId = req.params.id;

    // Security Check: Non-admins cannot alter sensitive fields
    if (user.Quyen !== 'Admin') {
      if (user.NhanVienID !== targetId) {
        return res.status(403).json({ error: 'Không thể chỉnh sửa hồ sơ người khác.' });
      }
      // Non-admin can only update their own phone, avatar and bank account info
      const allowedSelfUpdates = {
        SDT: req.body.SDT,
        AnhNhanVien: req.body.AnhNhanVien,
        SoTaiKhoan: req.body.SoTaiKhoan,
        NganHang: req.body.NganHang,
        TenChuTaiKhoan: req.body.TenChuTaiKhoan,
        ChiNhanhNganHang: req.body.ChiNhanhNganHang,
      };
      const updated = dbService.updateNhanVien(targetId, allowedSelfUpdates, {
        HoTen: user.HoTen,
        Email: user.Email,
      });
      const { MatKhau: _, MatKhauHienThi: __, ...safe } = updated;
      return res.json(safe);
    }

    // Admin updates
    const updated = dbService.updateNhanVien(targetId, req.body, {
      HoTen: user.HoTen,
      Email: user.Email,
    });
    const { MatKhau: _, MatKhauHienThi: __, ...safe } = updated;
    return res.json(safe);
  } catch (err: any) {
    return res.status(400).json({ error: err.message });
  }
});

app.delete('/api/nhanvien/:id', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    dbService.deleteNhanVien(req.params.id, {
      HoTen: req.user!.HoTen,
      Email: req.user!.Email,
    });
    return res.json({ message: 'Xóa nhân viên thành công.' });
  } catch (err: any) {
    return res.status(400).json({ error: err.message });
  }
});

app.post('/api/nhanvien/:id/toggle-lock', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const nv = dbService.findNhanVienById(req.params.id);
    if (!nv) return res.status(404).json({ error: 'Nhân viên không tồn tại' });
    if (nv.NhanVienID === req.user!.NhanVienID) {
      return res.status(400).json({ error: 'Bạn không thể tự khóa tài khoản của chính mình.' });
    }

    const newLockState = !nv.BiKhoa;
    const updated = dbService.updateNhanVien(nv.NhanVienID, { BiKhoa: newLockState }, {
      HoTen: req.user!.HoTen,
      Email: req.user!.Email,
    });

    dbService.logAudit(
      req.user!.HoTen,
      req.user!.Email,
      newLockState ? 'Khóa tài khoản' : 'Mở khóa tài khoản',
      `${newLockState ? 'Khóa' : 'Mở khóa'} tài khoản ${updated.HoTen} (${updated.NhanVienID})`
    );

    const { MatKhau: _, ...safe } = updated;
    return res.json(safe);
  } catch (err: any) {
    return res.status(400).json({ error: err.message });
  }
});

// ==========================================
// 3. CHAMCONG (ATTENDANCE) ROUTES
// ==========================================

app.get('/api/chamcong', authenticateToken, (req: AuthRequest, res: Response) => {
  const user = req.user!;
  const { date, month, trangThai, nhanVienId } = req.query as Record<string, string>;

  // Security Check: If non-admin, strictly enforce nhanVienId = user.NhanVienID
  const targetNhanVienId = user.Quyen === 'Admin' ? nhanVienId : user.NhanVienID;

  const records = dbService.getChamCongList({
    date,
    month,
    nhanVienId: targetNhanVienId,
    trangThai,
  });

  // Keep large base64 photos out of list responses; fetch them only when opened.
  return res.json(records.map(({ AnhCheckIn, AnhCheckOut, ...record }) => ({
    ...record,
    HasCheckInPhoto: Boolean(AnhCheckIn),
    HasCheckOutPhoto: Boolean(AnhCheckOut),
  })));
});

// Bảng chấm công chi tiết tháng để tải về đối chiếu. Nhân viên chỉ lấy được của chính mình.
app.get('/api/chamcong/bang-cong', authenticateToken, (req: AuthRequest, res: Response) => {
  const user = req.user!;
  const { month, nhanVienId } = req.query as Record<string, string>;
  if (!/^(0[1-9]|1[0-2])\/20\d{2}$/.test(String(month || ''))) {
    return res.status(400).json({ error: 'Tháng không hợp lệ. Định dạng đúng là MM/YYYY.' });
  }
  const target = user.Quyen === 'Admin' ? nhanVienId : user.NhanVienID;
  const sheets = dbService.getBangCongThang(month, target || undefined);
  if (target && !sheets.length) return res.status(404).json({ error: 'Không tìm thấy nhân viên.' });
  return res.json(sheets);
});

app.get('/api/chamcong/:id/photos', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const user = req.user!;
    const record = dbService.getChamCongPhotos(req.params.id);
    if (!record) return res.status(404).json({ error: 'Không tìm thấy bản ghi chấm công.' });
    const attendance = dbService.getChamCongList().find((item) => item.ChamCongID === req.params.id);
    if (!attendance) return res.status(404).json({ error: 'Không tìm thấy bản ghi chấm công.' });
    if (user.Quyen !== 'Admin' && attendance.NhanVienID !== user.NhanVienID) {
      return res.status(403).json({ error: 'Không có quyền xem ảnh chấm công này.' });
    }
    const [AnhCheckIn, AnhCheckOut] = await Promise.all([
      getAttendancePhotoDataUrl(record.AnhCheckIn || ''),
      getAttendancePhotoDataUrl(record.AnhCheckOut || ''),
    ]);
    res.setHeader('Cache-Control', 'private, no-store');
    return res.json({ AnhCheckIn, AnhCheckOut });
  } catch (error: any) {
    console.error('[ATTENDANCE] Photo read failed:', error);
    return res.status(502).json({ error: error.message || 'Không tải được ảnh chấm công.' });
  }
});

app.post('/api/chamcong/migrate-photos', authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const records = dbService.getChamCongList({ date: req.body?.date, month: req.body?.month });
    const limit = Math.min(Math.max(Number(req.body?.limit) || 10, 1), 20);
    let scanned = 0;
    let migrated = 0;
    let failed = 0;
    const errors: Array<{ id: string; field: string; error: string }> = [];
    for (const item of records) {
      if (migrated >= limit) break;
      const photos = dbService.getChamCongPhotos(item.ChamCongID);
      if (!photos) continue;
      for (const field of ['AnhCheckIn', 'AnhCheckOut'] as const) {
        const value = photos[field] || '';
        if (!value.startsWith('data:image/')) continue;
        scanned++;
        try {
          const date = String(item.Ngay || new Date().toISOString().slice(0, 10));
          const uploaded = await uploadAttendancePhoto(value, `${date}-${field.toLowerCase()}-${item.NhanVienID}-${item.ChamCongID}.jpg`, date, item.NhanVienID, item.HoTen);
          const updated = dbService.updateChamCongPhotos(item.ChamCongID, { [field]: uploaded.photoRef });
          if (!updated) throw new Error('Không tìm thấy bản ghi chấm công sau khi upload.');
          await dbService.saveAndVerify();
          migrated++;
          photos[field] = uploaded.photoRef;
        } catch (error: any) {
          failed++;
          errors.push({ id: item.ChamCongID, field, error: error?.message || String(error) });
          console.error('[ATTENDANCE] Legacy photo migration failed:', item.ChamCongID, field, error);
        }
      }
      if (migrated >= limit) break;
    }
    return res.json({ scanned, migrated, failed, remainingInSelection: records.reduce((count, item) => {
      const p = dbService.getChamCongPhotos(item.ChamCongID);
      return count + Number(Boolean(p?.AnhCheckIn?.startsWith('data:image/'))) + Number(Boolean(p?.AnhCheckOut?.startsWith('data:image/')));
    }, 0), errors });
  } catch (error: any) {
    console.error('[ATTENDANCE] Legacy photo migration batch failed:', error);
    return res.status(500).json({ error: error?.message || 'Không thể chuyển ảnh chấm công cũ.' });
  }
});

app.delete('/api/chamcong/:id', authenticateToken, (req: AuthRequest, res: Response) => {
  if (req.user!.Quyen !== 'Admin') {
    return res.status(403).json({ error: 'Chỉ Admin mới có quyền xóa chấm công.' });
  }
  try {
    const deleted = dbService.deleteChamCong(req.params.id);
    if (!deleted) return res.status(404).json({ error: 'Không tìm thấy bản ghi chấm công.' });
    return res.json({ message: 'Đã xóa bản ghi chấm công.' });
  } catch (err: any) {
    return res.status(400).json({ error: err.message || 'Không thể xóa bản ghi chấm công.' });
  }
});

app.put('/api/chamcong/:id/review-explanation', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const decision = req.body?.decision;
    if (!['Chấp nhận', 'Không chấp nhận'].includes(decision)) {
      return res.status(400).json({ error: 'Kết quả xét duyệt không hợp lệ.' });
    }
    const record = dbService.reviewChamCong(req.params.id, decision, String(req.body?.note || '').slice(0, 1000), req.user!);
    if (!record) return res.status(404).json({ error: 'Không tìm thấy bản ghi chấm công.' });
    return res.json({ message: 'Đã lưu kết quả xét duyệt giải trình.', record });
  } catch (err: any) {
    return res.status(400).json({ error: err.message || 'Không thể duyệt giải trình.' });
  }
});

app.get('/api/chamcong/today', authenticateToken, (req: AuthRequest, res: Response) => {
  const user = req.user!;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: process.env.APP_TIMEZONE || 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((p) => p.type === type)?.value || '';
  const todayStr = `${get('year')}-${get('month')}-${get('day')}`;

  if (user.Quyen === 'Admin') {
    const records = dbService.getChamCongList({ date: todayStr });
    return res.json(records);
  } else {
    const records = dbService.getChamCongList({ date: todayStr, nhanVienId: user.NhanVienID });
    return res.json(records[0] || null);
  }
});

app.post('/api/chamcong/checkin', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const { anh, gps, ghiChu, deviceTime, deviceTimeZone } = req.body;
    if (!anh) {
      return res.status(400).json({ error: 'Yêu cầu chụp ảnh chân dung khi Check-in.' });
    }
    if (!gps) {
      return res.status(400).json({ error: 'Yêu cầu vị trí GPS khi Check-in.' });
    }

    const attendanceDate = deviceTime && !Number.isNaN(new Date(deviceTime).getTime())
      ? new Intl.DateTimeFormat('en-CA', { timeZone: deviceTimeZone || process.env.APP_TIMEZONE || 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(deviceTime))
      : new Intl.DateTimeFormat('en-CA', { timeZone: process.env.APP_TIMEZONE || 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const storedPhoto = await uploadAttendancePhoto(String(anh), `${attendanceDate}-checkin-${req.user!.NhanVienID}.jpg`, attendanceDate, req.user!.NhanVienID, req.user!.HoTen);
    const record = dbService.checkIn(req.user!, {
      anh: storedPhoto.photoRef,
      gps,
      ghiChu,
      deviceTime,
      deviceTimeZone,
    });

    return res.json({
      message: 'Check-in thành công!',
      record,
    });
  } catch (err: any) {
    return res.status(400).json({ error: err.message });
  }
});

app.post('/api/chamcong/checkout', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const { anh, gps, ghiChu, deviceTime, deviceTimeZone } = req.body;
    if (!anh) {
      return res.status(400).json({ error: 'Yêu cầu chụp ảnh chân dung khi Check-out.' });
    }
    if (!gps) {
      return res.status(400).json({ error: 'Yêu cầu vị trí GPS khi Check-out.' });
    }

    const attendanceDate = deviceTime && !Number.isNaN(new Date(deviceTime).getTime())
      ? new Intl.DateTimeFormat('en-CA', { timeZone: deviceTimeZone || process.env.APP_TIMEZONE || 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(deviceTime))
      : new Intl.DateTimeFormat('en-CA', { timeZone: process.env.APP_TIMEZONE || 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const storedPhoto = await uploadAttendancePhoto(String(anh), `${attendanceDate}-checkout-${req.user!.NhanVienID}.jpg`, attendanceDate, req.user!.NhanVienID, req.user!.HoTen);
    const record = dbService.checkOut(req.user!, {
      anh: storedPhoto.photoRef,
      gps,
      ghiChu,
      deviceTime,
      deviceTimeZone,
    });

    return res.json({
      message: 'Check-out thành công!',
      record,
    });
  } catch (err: any) {
    return res.status(400).json({ error: err.message });
  }
});

// ==========================================
// QUẢN LÝ NGHIỆP VỤ LIÊN KẾT
// ==========================================
// Lightweight report payload: omit receipt photos and unrelated fields so the
// analytics screen does not download large base64 images for every receipt.
app.get('/api/reports/contracts-revenue', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  const startedAt = Date.now();
  const records = dbService.getQuanLyRecords();
  const contractRecords = records.filter((record) => record.Module === 'HOP_DONG');
  const contractCodes = new Set<string>();
  const contractIds = new Set<string>();

  const contracts = contractRecords.map((record) => {
    const data = record.DuLieu || {};
    const code = String(data.MaHopDong || record.QuanLyID || '');
    contractIds.add(String(record.QuanLyID));
    if (code) contractCodes.add(code);
    return {
      QuanLyID: record.QuanLyID,
      Module: record.Module,
      TaoLuc: record.TaoLuc,
      DuLieu: {
        MaHopDong: data.MaHopDong,
        KhachHang: data.KhachHang,
        GoiDichVu: data.GoiDichVu,
        TenGoi: data.TenGoi,
        NgayKy: data.NgayKy,
        NgayTao: data.NgayTao,
        TongGiaTri: data.TongGiaTri,
        GiaGoiBanDau: data.GiaGoiBanDau,
        TrangThai: data.TrangThai,
      },
    };
  });

  // Only send receipts linked to one of the contracts in this report.
  const receipts = records
    .filter((record) => record.Module === 'THU_CHI')
    .filter((record) => {
      const data = record.DuLieu || {};
      if (String(data.Loai || '').toUpperCase() !== 'THU') return false;
      const contractCode = String(data.HopDongID || data.MaHopDong || '');
      const linkedContractId = String(data.HopDongQuanLyID || '');
      return (contractCode && contractCodes.has(contractCode)) ||
        (linkedContractId && contractIds.has(linkedContractId));
    })
    .map((record) => {
      const data = record.DuLieu || {};
      return {
        QuanLyID: record.QuanLyID,
        Module: record.Module,
        TaoLuc: record.TaoLuc,
        DuLieu: {
          Loai: data.Loai,
          TrangThaiDuyet: data.TrangThaiDuyet,
          HopDongID: data.HopDongID,
          MaHopDong: data.MaHopDong,
          HopDongQuanLyID: data.HopDongQuanLyID,
          SoTien: data.SoTien,
          Ngay: data.Ngay,
        },
      };
    });

  const elapsedMs = Date.now() - startedAt;
  console.info('[REPORTS] contracts-revenue', JSON.stringify({
    elapsedMs,
    totalRecordsScanned: records.length,
    contractCount: contracts.length,
    matchedReceiptCount: receipts.length,
  }));
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Server-Timing', `report;dur=${elapsedMs}`);
  return res.json({ contracts, receipts });
});

app.post('/api/inventory/upload-image', authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const result = await uploadInventoryImage(String(req.body?.dataUrl || ''), String(req.body?.fileName || 'bridal-image.jpg'), String(req.body?.folderKey || 'dresses'));
    return res.status(201).json(result);
  } catch (error: any) {
    console.error('[INVENTORY] Google Drive upload failed:', error);
    return res.status(400).json({ error: error.message || 'Không thể tải ảnh lên Google Drive.' });
  }
});

// Move a product image that no product uses any more to the Drive trash.
// Best effort: a Drive failure never blocks the inventory change itself.
async function trashUnusedInventoryImage(imageUrl: string, exceptQrCode = '') {
  const url = String(imageUrl || '').trim();
  if (!url) return { trashed: false, reason: 'no-image' };
  try {
    if (await inventoryService.isImageReferenced(url, exceptQrCode)) return { trashed: false, reason: 'still-used' };
    const result = await trashInventoryImage(url);
    console.log('[INVENTORY] Drive image cleanup:', { url, ...result });
    return result;
  } catch (error: any) {
    console.error('[INVENTORY] Drive image cleanup failed:', { url, error: error?.message || error });
    return { trashed: false, reason: 'drive-error' };
  }
}

app.post('/api/inventory/discard-image', authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
  const result = await trashUnusedInventoryImage(String(req.body?.imageUrl || ''));
  return res.json(result);
});

// Isolated bridal inventory API. Inventory records are stored in their own Firestore collections.
app.get('/api/inventory/items', authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const result = await inventoryService.list({
      limit: Number(req.query.limit) || 25,
      cursor: String(req.query.cursor || ''),
      category: String(req.query.category || ''),
      status: String(req.query.status || ''),
      q: String(req.query.q || ''),
    });
    res.setHeader('Cache-Control', 'private, no-store');
    return res.json(result);
  } catch (error: any) {
    console.error('[INVENTORY] List failed:', error);
    return res.status(500).json({ error: error.message || 'Không thể tải danh sách kho.' });
  }
});

app.get('/api/inventory/items/:qrCode', authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const item = await inventoryService.get(String(req.params.qrCode || '').toUpperCase());
    if (!item) return res.status(404).json({ error: 'Không tìm thấy sản phẩm.' });
    return res.json(item);
  } catch (error: any) {
    console.error('[INVENTORY] Detail failed:', error);
    return res.status(500).json({ error: 'Không thể tải hồ sơ sản phẩm.' });
  }
});

app.get('/api/inventory/items/:qrCode/history', authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const item = await inventoryService.get(String(req.params.qrCode || '').toUpperCase());
    if (!item) return res.status(404).json({ error: 'Không tìm thấy sản phẩm.' });
    return res.json(await inventoryService.history(item.id));
  } catch (error: any) {
    console.error('[INVENTORY] History failed:', error);
    return res.status(500).json({ error: 'Không thể tải lịch sử sản phẩm.' });
  }
});

app.post('/api/inventory/items', authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const item = await inventoryService.create(req.body || {}, req.user!.HoTen);
    return res.status(201).json(item);
  } catch (error: any) {
    console.error('[INVENTORY] Create failed:', error);
    return res.status(400).json({ error: error.message || 'Không thể tạo sản phẩm.' });
  }
});

app.put('/api/inventory/items/:qrCode', authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const qrCode = String(req.params.qrCode || '').toUpperCase();
    const previousImageUrl = String((await inventoryService.get(qrCode))?.imageUrl || '');
    const item = await inventoryService.update(qrCode, req.body || {}, req.user!.HoTen);
    // Replaced or removed image: trash the old Drive file in the background.
    if (previousImageUrl && previousImageUrl !== item.imageUrl) void trashUnusedInventoryImage(previousImageUrl);
    return res.json(item);
  } catch (error: any) {
    console.error('[INVENTORY] Update failed:', error);
    return res.status(400).json({ error: error.message || 'Không thể cập nhật sản phẩm.' });
  }
});

app.delete('/api/inventory/items/:qrCode', authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const qrCode = String(req.params.qrCode || '').toUpperCase();
    const result = await inventoryService.delete(qrCode, req.user!.HoTen);
    const drive = await trashUnusedInventoryImage(result.imageUrl, qrCode);
    return res.json({ success: true, driveImageTrashed: drive.trashed });
  } catch (error: any) {
    console.error('[INVENTORY] Delete failed:', error);
    return res.status(400).json({ error: error.message || 'Không thể xóa sản phẩm.' });
  }
});

// ==========================================
// BRIDAL INVENTORY (ISOLATED FIRESTORE COLLECTION)
// ==========================================
app.get('/api/vay-cuoi', authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const limit = Number(req.query.limit || 30);
    const cursor = String(req.query.cursor || '');
    const result = await dbService.listVayCuoiItems(limit, cursor || undefined);
    res.setHeader('Cache-Control', 'private, no-store');
    return res.json(result);
  } catch (err: any) {
    return res.status(503).json({ error: err.message || 'Không thể tải kho sản phẩm.' });
  }
});

app.get('/api/vay-cuoi/qr/:maQR', authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const item = await dbService.getVayCuoiItemByQr(String(req.params.maQR || ''));
    if (!item) return res.status(404).json({ error: 'Không tìm thấy mã QR sản phẩm.' });
    res.setHeader('Cache-Control', 'private, no-store');
    return res.json(item);
  } catch (err: any) {
    return res.status(503).json({ error: err.message || 'Không thể tra cứu mã QR.' });
  }
});

app.post('/api/vay-cuoi', authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const payload = { ...(req.body || {}) };
    if (payload.AnhUrl && !/^https?:\/\//i.test(String(payload.AnhUrl))) {
      return res.status(400).json({ error: 'Đường dẫn ảnh phải bắt đầu bằng http:// hoặc https://.' });
    }
    const item = await dbService.createVayCuoiItem(payload, req.user!.HoTen);
    return res.status(201).json(item);
  } catch (err: any) {
    return res.status(400).json({ error: err.message || 'Không thể thêm sản phẩm vào kho.' });
  }
});

app.put('/api/vay-cuoi/:id', authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const payload = { ...(req.body || {}) };
    if (payload.AnhUrl && !/^https?:\/\//i.test(String(payload.AnhUrl))) {
      return res.status(400).json({ error: 'Đường dẫn ảnh phải bắt đầu bằng http:// hoặc https://.' });
    }
    const item = await dbService.updateVayCuoiItem(String(req.params.id || ''), payload, req.user!.HoTen);
    return res.json(item);
  } catch (err: any) {
    return res.status(400).json({ error: err.message || 'Không thể cập nhật sản phẩm.' });
  }
});

/** Lịch cưới còn hiệu lực: bỏ qua lịch cũ đã được lưu trữ khi chuyển sang mẫu lịch mới. */
const activeWeddingSchedules = () => dbService.getQuanLyRecords('LICH_CUOI').filter((record) => record.DuLieu?.LuuTru !== true);

const validateWeddingSchedule = (payload: any, excludeId?: string): string | null => {
  const service = String(payload.DichVu || '').trim();
  if (!service || service.length > 120) return 'Vui lòng nhập tên dịch vụ hợp lệ (tối đa 120 ký tự).';
  const status = String(payload.TrangThai || 'Chờ xác nhận');
  const hasDate = /^\d{4}-\d{2}-\d{2}$/.test(String(payload.Ngay || ''));
  const hasTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(String(payload.Gio || ''));
  if ((!hasDate || !hasTime) && status !== 'Chờ xác định ngày') return 'Vui lòng chọn ngày và giờ hợp lệ, hoặc để trạng thái Chờ xác định ngày.';
  if (!String(payload.KhachHang || '').trim()) return 'Vui lòng nhập tên khách hàng.';
  if (!['Chờ xác định ngày', 'Chờ xác nhận', 'Đã xác nhận', 'Đang thực hiện', 'Hoàn thành', 'Đã hủy'].includes(status)) return 'Trạng thái lịch không hợp lệ.';

  const roleIds = [payload.ThoChupID, payload.MakeupID, payload.ThoQuayID].filter(Boolean).map(String);
  if (new Set(roleIds).size !== roleIds.length) return 'Một nhân viên không thể vừa chụp, makeup hoặc quay phim trong cùng công việc.';
  const staffIds = Array.from(new Set([...roleIds, payload.NguoiPhuTrachID].filter(Boolean).map(String)));
  for (const staffId of staffIds) {
    const staff = dbService.findNhanVienById(staffId);
    if (!staff || staff.TrangThai !== 'Đang Làm') return 'Nhân viên được phân công không tồn tại hoặc không ở trạng thái đang làm.';
  }

  if (String(payload.TrangThai) === 'Đã xác nhận') {
    const lowerService = service.toLocaleLowerCase('vi');
    if (!staffIds.length) return 'Cần phân công ít nhất một nhân viên hoặc thợ trước khi xác nhận lịch.';
    if ((lowerService.includes('chụp') || lowerService.includes('ảnh')) && !payload.ThoChupID) return 'Dịch vụ chụp ảnh cần có thợ chụp trước khi xác nhận.';
    if (lowerService.includes('makeup') && !payload.MakeupID) return 'Dịch vụ makeup cần có nhân viên makeup trước khi xác nhận.';
    if (lowerService.includes('quay phim') && !payload.ThoQuayID) return 'Dịch vụ quay phim cần có thợ quay trước khi xác nhận.';
    if (lowerService.includes('trọn gói') && (!payload.ThoChupID || !payload.MakeupID)) return 'Gói cưới cần phân công cả thợ chụp và makeup trước khi xác nhận.';
  }

  const duration = Math.max(30, Math.min(1440, Number(payload.ThoiLuong || 180)));
  if (!hasDate || !hasTime) return null;
  const startAt = Date.parse(String(payload.Ngay) + 'T' + String(payload.Gio) + ':00+07:00');
  if (!Number.isFinite(startAt)) return 'Ngày hoặc giờ thực hiện không hợp lệ.';
  const endAt = startAt + duration * 60 * 1000;
  const normalizePlace = (value: any) => String(value || '').trim().toLocaleLowerCase('vi');
  const assigned = new Set(staffIds);
  const conflict = activeWeddingSchedules().find((record: any) => {
    if (record.QuanLyID === excludeId || ['Đã hủy', 'Hủy'].includes(String(record.DuLieu?.TrangThai || ''))) return false;
    const otherIds = [record.DuLieu?.ThoChupID, record.DuLieu?.MakeupID, record.DuLieu?.ThoQuayID, record.DuLieu?.NguoiPhuTrachID].filter(Boolean).map(String);
    if (!otherIds.some((id: string) => assigned.has(id))) return false;
    const otherStart = Date.parse(String(record.DuLieu?.Ngay || '') + 'T' + String(record.DuLieu?.Gio || '00:00') + ':00+07:00');
    if (!Number.isFinite(otherStart)) return false;
    const otherEnd = otherStart + Math.max(30, Number(record.DuLieu?.ThoiLuong || 180)) * 60 * 1000;
    const samePlace = normalizePlace(payload.DiaDiem) && normalizePlace(payload.DiaDiem) === normalizePlace(record.DuLieu?.DiaDiem);
    const travelBuffer = samePlace ? 0 : 60 * 60 * 1000;
    return startAt < otherEnd + travelBuffer && otherStart < endAt + travelBuffer;
  });
  if (conflict) return 'Nhân viên đã có lịch "' + conflict.DuLieu?.DichVu + '" lúc ' + conflict.DuLieu?.Gio + ' ngày ' + conflict.DuLieu?.Ngay + ' tại ' + (conflict.DuLieu?.DiaDiem || 'địa điểm chưa rõ') + '. Cần chừa tối thiểu 60 phút di chuyển khi khác địa điểm.';
  return null;
};

const weddingStaffIds = (data: any): string[] => Array.from(new Set([data?.ThoChupID, data?.MakeupID, data?.ThoQuayID, data?.NguoiPhuTrachID].filter(Boolean).map(String)));
const isCancelledStatus = (status: unknown) => ['Đã hủy', 'Hủy'].includes(String(status || ''));
/** Lịch chưa bắt đầu làm: còn đổi ngày hoặc hủy theo hợp đồng được. */
const PENDING_WEDDING_STATUSES = ['Chờ xác định ngày', 'Chờ xác nhận', 'Chờ phân công', 'Đã xác nhận'];
const isUpcomingSchedule = (data: any) => !data?.Ngay || String(data.Ngay) >= getAppTodayDate();

/** Các hạng mục lịch mà hợp đồng cần có (rỗng khi hợp đồng đã hủy). */
function weddingItemsOfContract(contract: QuanLyRecord): Array<{ key: string; service: string; date: string; address: string }> {
  const data = contract.DuLieu || {};
  const desired: Array<{ key: string; service: string; date: string; address: string }> = [];
  if (isCancelledStatus(data.TrangThai)) return desired;
  // Hạng mục Admin đã xóa tay thì không tạo lại.
  const removedKeys = new Set(Array.isArray(data.LichDaXoa) ? data.LichDaXoa.map(String) : []);
  const add = (key: string, service: string, date = '', address = '') => {
    const fullKey = 'AUTO:' + contract.QuanLyID + ':' + key;
    if (!removedKeys.has(fullKey)) desired.push({ key: fullKey, service, date, address });
  };
  // Mẫu lịch chuẩn cho mọi hợp đồng: luôn sinh đủ 6 hạng mục để Admin phân công.
  const safeDate = (value: unknown) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) ? String(value) : '';
  const brideAddress = String(data.DiaChiNhaGai || data.DiaChi || '');
  const groomAddress = String(data.DiaChiNhaTrai || data.DiaChi || '');
  const skipGate = Array.isArray(data.ChupCong) && data.ChupCong.length > 0 && data.ChupCong.every((x: unknown) => String(x) === 'Không chụp');
  if (!skipGate) add('chup-cong', 'Chụp cổng', safeDate(data.NgayChupCong), brideAddress);
  add('thu-vay', 'Thử váy', safeDate(data.NgayThuVay), String(data.DiaChi || ''));
  add('chup-tiec', 'Chụp tiệc', safeDate(data.NgayChupTiec), groomAddress);
  add('quay-phim', 'Quay phim', safeDate(data.NgayQuayPhim), groomAddress);
  add('cuoi-nha-gai', 'Cưới nhà gái', safeDate(data.NgayCuoiNhaGai), brideAddress);
  add('cuoi-nha-trai', 'Cưới nhà trai', safeDate(data.NgayCuoiNhaTrai), groomAddress);
  return desired;
}

/** Hủy các lịch chưa làm của hợp đồng đã hủy và báo cho người được phân công. */
function cancelSchedulesOfContract(contract: QuanLyRecord, actor: { HoTen: string; Email: string }) {
  for (const row of activeWeddingSchedules()) {
    const data = row.DuLieu || {};
    const status = String(data.TrangThai || 'Chờ xác nhận');
    if (String(data.HopDongID || '') !== contract.QuanLyID || !PENDING_WEDDING_STATUSES.includes(status)) continue;
    dbService.updateQuanLyRecord(row.QuanLyID, { TrangThai: 'Đã hủy', HuyTheoHopDong: true, NgayHopDongMoi: '' }, actor);
    if (!isUpcomingSchedule(data)) continue;
    for (const staffId of weddingStaffIds(data)) {
      dbService.addNotification('Lịch cưới đã hủy', `${data.DichVu} – ${data.KhachHang}, ngày ${data.Ngay || 'chưa có'}. Khách đã hủy dịch vụ, bạn không cần thực hiện lịch này.`, 'warning', staffId, row.QuanLyID);
    }
  }
}

/** Hợp đồng được mở lại: khôi phục các lịch đã bị hủy theo hợp đồng, chờ nhân viên xác nhận lại. */
function restoreSchedulesOfContract(contract: QuanLyRecord, actor: { HoTen: string; Email: string }) {
  for (const row of activeWeddingSchedules()) {
    const data = row.DuLieu || {};
    if (String(data.HopDongID || '') !== contract.QuanLyID || data.HuyTheoHopDong !== true) continue;
    const next: Record<string, any> = { TrangThai: data.Ngay && data.Gio ? 'Chờ xác nhận' : 'Chờ xác định ngày', HuyTheoHopDong: false };
    // Trong lúc hủy, nhân viên có thể đã nhận lịch khác hoặc nghỉ việc.
    const conflict = validateWeddingSchedule({ ...data, ...next }, row.QuanLyID);
    if (conflict) Object.assign(next, { ThoChupID: '', MakeupID: '', ThoQuayID: '', NguoiPhuTrachID: '' });
    dbService.updateQuanLyRecord(row.QuanLyID, next, actor);
    if (conflict) {
      dbService.addNotification('Lịch cưới cần phân công lại', `${data.DichVu} – ${data.KhachHang} được mở lại nhưng chưa giữ được người cũ: ${conflict}`, 'warning', undefined, row.QuanLyID);
      continue;
    }
    for (const staffId of weddingStaffIds(data)) {
      dbService.addNotification('Lịch cưới được mở lại', `${data.DichVu} – ${data.KhachHang}, ngày ${data.Ngay || 'chưa có'}. Vui lòng xác nhận lại lịch.`, 'info', staffId, row.QuanLyID);
    }
  }
}

/**
 * Lịch đã phân công không tự đổi ngày theo hợp đồng vì nhân viên có thể bận ngày mới.
 * Ghi ngày mới vào NgayHopDongMoi để Admin chọn cập nhật hoặc giữ nguyên.
 */
function flagScheduleDateDrift(row: QuanLyRecord, contractDate: string, actor: { HoTen: string; Email: string }, notify: boolean) {
  const data = row.DuLieu || {};
  const drifted = Boolean(contractDate)
    && (isUpcomingSchedule(data) || contractDate >= getAppTodayDate()) // bỏ qua đám cưới đã qua
    && PENDING_WEDDING_STATUSES.includes(String(data.TrangThai || ''))
    && contractDate !== String(data.Ngay || '')
    && contractDate !== String(data.NgayHopDongDaXem || '');
  const flag = drifted ? contractDate : '';
  if (flag === String(data.NgayHopDongMoi || '')) return;
  dbService.updateQuanLyRecord(row.QuanLyID, { NgayHopDongMoi: flag }, actor);
  if (flag && notify) {
    dbService.addNotification('Lịch cưới lệch ngày hợp đồng', `${data.DichVu} – ${data.KhachHang}: hợp đồng ghi ngày ${flag}, lịch đã phân công là ${data.Ngay || 'chưa có ngày'}. Vui lòng cập nhật hoặc giữ ngày hiện tại.`, 'warning', undefined, row.QuanLyID);
  }
}

/**
 * Generate and synchronize wedding-service schedules from a contract.
 * Auto-created rows are keyed by contract + service. Contract edits update only
 * untouched, unconfirmed auto rows; completed, confirmed, assigned, or manually
 * edited schedules are preserved.
 */
function syncWeddingSchedulesFromContract(contract: QuanLyRecord, actor: { HoTen: string; Email: string }, notifyDrift = true) {
  const data = contract.DuLieu || {};
  const desired = weddingItemsOfContract(contract);
  if (!isCancelledStatus(data.TrangThai)) restoreSchedulesOfContract(contract, actor);

  const existing = activeWeddingSchedules().filter((row) => row.DuLieu?.AutoSyncKey && String(row.DuLieu?.HopDongID || '') === contract.QuanLyID);
  const byKey = new Map(existing.map(row => [String(row.DuLieu.AutoSyncKey), row]));
  const desiredKeys = new Set(desired.map(x => x.key));
  for (const item of desired) {
    const old = byKey.get(item.key);
    const status = String(old?.DuLieu?.TrangThai || '');
    const assigned = [old?.DuLieu?.ThoChupID, old?.DuLieu?.MakeupID, old?.DuLieu?.ThoQuayID, old?.DuLieu?.NguoiPhuTrachID].some(Boolean);
    const protectedRow = old && (old.DuLieu?.TuDongDongBo === false || ['Đã xác nhận', 'Đang thực hiện', 'Hoàn thành', 'Đã hủy'].includes(status) || assigned);
    if (protectedRow) {
      flagScheduleDateDrift(old, item.date, actor, notifyDrift);
      continue;
    }
    const next = {
      ...(old?.DuLieu || {}),
      AutoGenerated: true,
      TuDongDongBo: true,
      AutoSyncKey: item.key,
      MauLich: WEDDING_SCHEDULE_TEMPLATE_VERSION,
      HopDongID: contract.QuanLyID,
      MaHopDong: String(data.MaHopDong || ''),
      KhachHang: String(data.KhachHang || [data.TenCoDau, data.TenChuRe].filter(Boolean).join(' & ') || ''),
      SDT: String(data.SDT || ''),
      TenCoDau: String(data.TenCoDau || ''),
      TenChuRe: String(data.TenChuRe || ''),
      DichVu: item.service,
      Ngay: item.date,
      Gio: String(old?.DuLieu?.Gio || ''),
      ThoiLuong: Number(old?.DuLieu?.ThoiLuong || 180),
      DiaDiem: item.address,
      TrangThai: item.date && old?.DuLieu?.Gio ? 'Chờ xác nhận' : 'Chờ xác định ngày',
      GhiChu: String(data.GhiChu || ''),
      NguoiTaoID: String(data.NhanVienID || ''),
      NguoiTao: actor.HoTen,
      CapNhatBoi: actor.HoTen,
      CapNhatLuc: new Date().toISOString(),
      LichSu: old?.DuLieu?.LichSu || [{ TrangThai: item.date && old?.DuLieu?.Gio ? 'Chờ xác nhận' : 'Chờ xác định ngày', HanhDong: 'Tự động tạo từ hợp đồng ' + String(data.MaHopDong || ''), ThoiGian: new Date().toISOString(), NguoiThucHien: actor.HoTen }],
    };
    if (old) dbService.updateQuanLyRecord(old.QuanLyID, next, actor);
    else dbService.createQuanLyRecord('LICH_CUOI', next, actor);
  }

  for (const old of existing) {
    if (desiredKeys.has(String(old.DuLieu.AutoSyncKey))) continue;
    const status = String(old.DuLieu?.TrangThai || '');
    const assigned = [old.DuLieu?.ThoChupID, old.DuLieu?.MakeupID, old.DuLieu?.ThoQuayID, old.DuLieu?.NguoiPhuTrachID].some(Boolean);
    if (old.DuLieu?.TuDongDongBo !== false && !assigned && ['Chờ xác định ngày', 'Chờ xác nhận', 'Chờ phân công'].includes(status)) {
      dbService.deleteQuanLyRecord(old.QuanLyID, actor);
    }
  }
  if (isCancelledStatus(data.TrangThai)) cancelSchedulesOfContract(contract, actor);
}


/**
 * Backfill schedules for contracts that were created before automatic wedding
 * schedule synchronization was introduced. This is safe to run on every boot:
 * each generated row has a stable AutoSyncKey, so existing rows are updated
 * rather than duplicated. Wedding dates come only from the two date fields on
 * the contract; contract creation/signing timestamps are never used as dates.
 */
/**
 * Một lần khi chuyển sang mẫu lịch 6 hạng mục: lịch cũ (không mang MauLich hiện tại)
 * được LƯU TRỮ chứ không xóa — ẩn khỏi lịch và bảng phân công nhưng vẫn nằm trong
 * cơ sở dữ liệu để khôi phục khi cần. Chạy lại an toàn vì lịch mới đều có MauLich.
 */
function archiveLegacyWeddingSchedules() {
  const actor = { HoTen: 'Hệ thống đồng bộ lịch', Email: 'system@hanhpham.local' };
  let archived = 0;
  for (const record of activeWeddingSchedules()) {
    if (Number(record.DuLieu?.MauLich || 0) >= WEDDING_SCHEDULE_TEMPLATE_VERSION) continue;
    try {
      dbService.updateQuanLyRecord(record.QuanLyID, { LuuTru: true, LuuTruLuc: new Date().toISOString(), LuuTruLyDo: 'Thay bằng lịch mẫu mới tạo từ hợp đồng' }, actor);
      archived += 1;
    } catch (error: any) {
      console.error('[Wedding Schedule Archive] Failed:', record.QuanLyID, error?.message || error);
    }
  }
  console.log(`[Wedding Schedule Archive] Archived ${archived} legacy schedules.`);
}

function backfillWeddingSchedulesFromExistingContracts() {
  const actor = { HoTen: 'Hệ thống đồng bộ lịch', Email: 'system@hanhpham.local' };
  const contracts = dbService.getQuanLyRecords('HOP_DONG');
  let processed = 0;
  let failed = 0;
  for (const contract of contracts) {
    try {
      // Khi khởi động chỉ đánh dấu lịch lệch ngày trên màn hình, không gửi loạt thông báo.
      syncWeddingSchedulesFromContract(contract, actor, false);
      processed += 1;
    } catch (error: any) {
      failed += 1;
      console.error('[Wedding Schedule Backfill] Contract failed:', contract.QuanLyID, error?.message || error);
    }
  }
  console.log(`[Wedding Schedule Backfill] Processed ${processed}/${contracts.length} old and current contracts; failures: ${failed}.`);
}

app.get('/api/quan-ly', authenticateToken, (req: AuthRequest, res: Response) => {
  const module = typeof req.query.module === 'string' ? req.query.module : '';
  const allowedModules = ['CONG_VIEC', 'THU_CHI', 'HOP_DONG', 'NGHI_PHEP', 'THU_VAY', 'LICH_CUOI'];

  // Admin dashboard may fetch the combined approval inbox across modules.
  // Non-admin users must always request one explicitly permitted module.
  if (module && !allowedModules.includes(module)) {
    return res.status(400).json({ error: 'Vui lòng chọn phân hệ dữ liệu hợp lệ.' });
  }
  if (!module && req.user!.Quyen !== 'Admin') {
    return res.status(400).json({ error: 'Vui lòng chọn phân hệ dữ liệu hợp lệ.' });
  }

  const moduleFilter: QuanLyModule | undefined = module ? (module as QuanLyModule) : undefined;
  let records = module === 'LICH_CUOI' ? activeWeddingSchedules() : dbService.getQuanLyRecords(moduleFilter);
  if (req.user!.Quyen !== 'Admin') {
    if (module === 'THU_VAY') return res.status(403).json({ error: 'Chỉ Admin được xem hồ sơ thử và chọn váy.' });
    // Freelancer chỉ thấy những lịch mình được Admin phân công.
    if (module === 'LICH_CUOI' && req.user!.Quyen === 'Freelancer') {
      const me = String(req.user!.NhanVienID);
      records = records.filter((record) => [record.DuLieu?.ThoChupID, record.DuLieu?.MakeupID, record.DuLieu?.ThoQuayID, record.DuLieu?.NguoiPhuTrachID].map((x) => String(x || '')).includes(me));
    }
    if (!['CONG_VIEC', 'THU_CHI', 'HOP_DONG', 'NGHI_PHEP', 'LICH_CUOI'].includes(module)) {
      return res.status(403).json({ error: 'Bạn không có quyền xem phân hệ dữ liệu này.' });
    }
    // Công việc là bảng chung của studio: mọi nhân viên được xem toàn bộ,
    // nhưng chỉ Admin được tạo/giao/sửa nội dung công việc.
    if (module !== 'LICH_CUOI' && module !== 'CONG_VIEC') records = records.filter((record) => record.DuLieu?.NhanVienID === req.user!.NhanVienID);
  }

  return res.json(records);
});

app.post('/api/quan-ly', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    const { module, data } = req.body || {};

    if (!['CONG_VIEC', 'THU_CHI', 'HOP_DONG', 'NGHI_PHEP', 'THU_VAY', 'LICH_CUOI'].includes(module)) {
      return res.status(400).json({ error: 'Loại dữ liệu không hợp lệ.' });
    }
    if (module === 'THU_VAY' && req.user!.Quyen !== 'Admin') return res.status(403).json({ error: 'Chỉ Admin được tạo hồ sơ thử và chọn váy.' });
    if (module === 'LICH_CUOI' && req.user!.Quyen !== 'Admin') return res.status(403).json({ error: 'Chỉ Admin được tạo và phân công lịch điều phối.' });
    if (req.user!.Quyen !== 'Admin' && !['THU_CHI', 'HOP_DONG', 'NGHI_PHEP'].includes(module)) {
      return res.status(403).json({ error: 'Bạn không có quyền tạo dữ liệu nghiệp vụ này.' });
    }

    const payload = { ...(data || {}) };

    if (module === 'CONG_VIEC') {
      const title = String(payload.TieuDe || '').trim();
      const startDate = String(payload.NgayBatDau || '');
      const dueDate = String(payload.Han || '');
      const priority = String(payload.MucDo || 'Trung bình');
      const assigneeId = String(payload.NhanVienID || '');
      if (!title) return res.status(400).json({ error: 'Vui lòng nhập tên công việc.' });
      if (startDate && !/^\d{4}-\d{2}-\d{2}$/.test(startDate)) return res.status(400).json({ error: 'Ngày bắt đầu không hợp lệ.' });
      if (dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) return res.status(400).json({ error: 'Hạn hoàn thành không hợp lệ.' });
      if (startDate && dueDate && dueDate < startDate) return res.status(400).json({ error: 'Hạn hoàn thành không được trước ngày bắt đầu.' });
      if (!['Thấp', 'Trung bình', 'Cao', 'Khẩn cấp'].includes(priority)) return res.status(400).json({ error: 'Mức độ ưu tiên không hợp lệ.' });
      if (assigneeId && !dbService.findNhanVienById(assigneeId)) return res.status(400).json({ error: 'Không tìm thấy nhân viên được phân công.' });
      payload.TieuDe = title;
      payload.MucDo = priority;
      payload.TrangThai = assigneeId ? 'Đã giao' : 'Chờ phân công';
      payload.NhanVien = assigneeId ? (dbService.findNhanVienById(assigneeId)?.HoTen || '') : '';
      payload.NguoiTaoID = req.user!.NhanVienID;
      payload.NguoiTao = req.user!.HoTen;
      payload.LichSu = [{ TrangThai: payload.TrangThai, HanhDong: assigneeId ? 'Tạo và giao công việc' : 'Tạo công việc, chờ phân công', ThoiGian: new Date().toISOString(), NguoiThucHien: req.user!.HoTen }];
    }

    if (module === 'NGHI_PHEP') {
      const from = String(payload.TuNgay || '');
      const to = String(payload.DenNgay || '');
      const reason = String(payload.LyDo || '').trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || to < from || !reason) {
        return res.status(400).json({ error: 'Vui lòng chọn ngày nghỉ hợp lệ và nhập lý do.' });
      }
      if (req.user!.Quyen !== 'Admin') {
        payload.NhanVienID = req.user!.NhanVienID;
        payload.HoTen = req.user!.HoTen;
        payload.TrangThai = 'Chờ duyệt';
      } else {
        payload.NhanVienID = payload.NhanVienID || req.user!.NhanVienID;
        payload.HoTen = payload.HoTen || req.user!.HoTen;
        payload.TrangThai = payload.TrangThai || 'Đã duyệt';
      }
      payload.NgayGui = new Date().toISOString();
      payload.LoaiNghi = String(payload.LoaiNghi || 'Nghỉ phép năm');
    }

    if (module === 'HOP_DONG') {
      payload.KhachHang = String(payload.KhachHang || [payload.TenCoDau, payload.TenChuRe].filter(Boolean).join(' & ')).trim();
      payload.SDT = String(payload.SDT || [payload.SDTCoDau, payload.SDTChuRe].filter(Boolean).join(' / ')).trim();
      if (!['HP_DONG_XOAI', 'HP_BINH_LONG', 'HP_LUMA'].includes(String(payload.ChiNhanh || ''))) return res.status(400).json({ error: 'Vui lòng chọn chi nhánh Đồng Xoài, Bình Long hoặc Luma.' });
      if (!String(payload.KhachHang || '').trim() || !String(payload.SDT || '').trim() ||
          !String(payload.GoiDichVu || '').trim() || !Number.isFinite(Number(payload.TongGiaTri)) ||
          Number(payload.TongGiaTri) <= 0) {
        return res.status(400).json({ error: 'Vui lòng nhập khách hàng, số điện thoại, gói dịch vụ và giá trị hợp đồng hợp lệ.' });
      }
      if (req.user!.Quyen !== 'Admin') {
        payload.NhanVienID = req.user!.NhanVienID;
        payload.NhanVien = req.user!.HoTen;
        payload.TrangThai = 'Chờ admin duyệt';
      } else if (!payload.TrangThai) {
        payload.TrangThai = 'Đã xác nhận';
      }
      const existingContracts = dbService.getQuanLyRecords('HOP_DONG');
      if (!payload.MaHopDong) {
        const usedCodes = new Set(existingContracts.map((x) => String(x.DuLieu?.MaHopDong || '')));
        let nextNumber = 1;
        while (usedCodes.has(`HP${String(nextNumber).padStart(3, '0')}`)) nextNumber += 1;
        payload.MaHopDong = `HP${String(nextNumber).padStart(3, '0')}`;
      }
      const duplicateContract = existingContracts.some((x) => x.DuLieu?.MaHopDong === payload.MaHopDong);
      if (duplicateContract) return res.status(409).json({ error: 'Mã hợp đồng đã tồn tại. Vui lòng thử lại.' });
      payload.NgayTao = payload.NgayTao || new Date().toISOString();
      const basePrice = Number(payload.GiaGoiBanDau ?? payload.TongGiaTri);
      const directDiscount = Number(payload.GiamGiaTrucTiep || 0);
      const discountRate = Number(payload.ChietKhauPhanTram || 0);
      const promoDiscount = Number(payload.KhuyenMaiBoSung || 0);
      const surcharge = Number(payload.PhuThuDichVu || 0);
      const percentageDiscount = Math.round(basePrice * discountRate / 100);
      if (basePrice <= 0 || directDiscount < 0 || discountRate < 0 || discountRate > 100 || promoDiscount < 0 || surcharge < 0 || directDiscount + percentageDiscount + promoDiscount > basePrice) {
        return res.status(400).json({ error: 'Các khoản giảm trừ không hợp lệ hoặc vượt giá gói ban đầu.' });
      }
      payload.GiaGoiBanDau = basePrice;
      payload.TienChietKhau = percentageDiscount;
      payload.TongGiamTru = directDiscount + percentageDiscount + promoDiscount;
      payload.TongGiaTri = basePrice - payload.TongGiamTru + surcharge;
      payload.TienDatCoc = Number(payload.TienDatCoc || 0);
      if (!Number.isFinite(payload.TienDatCoc) || payload.TienDatCoc < 0 || payload.TienDatCoc > payload.TongGiaTri) {
        return res.status(400).json({ error: 'Tiền cọc phải từ 0 đến tổng giá trị hợp đồng.' });
      }
      payload.LichThanhToan = Array.isArray(payload.LichThanhToan) ? payload.LichThanhToan.map((p: any) => ({ ...p, SoTienDuKien: Math.max(0, Number(p.SoTienDuKien || 0)) })) : [];
      payload.TrangThai = req.user!.Quyen === 'Admin' ? (payload.TrangThai || 'Đã xác nhận') : 'Chờ admin duyệt';
      payload.LichSuTrangThai = [{ TrangThai: payload.TrangThai, ThoiGian: new Date().toISOString(), NguoiThucHien: req.user!.HoTen, GhiChu: 'Tạo hợp đồng' }];
      delete payload.DaThu;
      delete payload.CongNo;
    }

    if (module === 'LICH_CUOI') {
      payload.TrangThai = payload.TrangThai || 'Chờ xác nhận';
      payload.ThoiLuong = Math.max(30, Math.min(1440, Number(payload.ThoiLuong || 180)));
      const validationError = validateWeddingSchedule(payload);
      if (validationError) return res.status(409).json({ error: validationError });
      payload.NguoiTaoID = req.user!.NhanVienID;
      payload.NguoiTao = req.user!.HoTen;
      payload.MauLich = WEDDING_SCHEDULE_TEMPLATE_VERSION;
      delete payload.LuuTru;
    }

    if (module === 'THU_CHI') {
      if (!['HP_DONG_XOAI', 'HP_BINH_LONG', 'HP_LUMA'].includes(String(payload.ChiNhanh || ''))) return res.status(400).json({ error: 'Vui lòng chọn chi nhánh Đồng Xoài, Bình Long hoặc Luma.' });
      // Người lập phiếu luôn lấy từ tài khoản đang đăng nhập, kể cả Admin.
      payload.NhanVienID = req.user!.NhanVienID;
      payload.NhanVien = req.user!.HoTen || req.user!.TenDangNhap || req.user!.NhanVienID || 'Chưa xác định';
      if (req.user!.Quyen !== 'Admin') {
        payload.TrangThaiDuyet = 'Chờ Admin duyệt';
      } else if (!payload.TrangThaiDuyet) {
        payload.TrangThaiDuyet = 'Đã duyệt';
      }

      payload.Loai = String(payload.Loai || '').toUpperCase();
      if (!['THU', 'CHI'].includes(payload.Loai)) {
        return res.status(400).json({ error: 'Phiếu phải là THU hoặc CHI.' });
      }
      if (!payload.SoTien || Number(payload.SoTien) <= 0) {
        return res.status(400).json({ error: 'Số tiền phải lớn hơn 0.' });
      }
    }

    const record = dbService.createQuanLyRecord(module, payload, {
      HoTen: req.user!.HoTen,
      Email: req.user!.Email,
    });
    if (module === 'HOP_DONG') {
      try { syncWeddingSchedulesFromContract(record, { HoTen: req.user!.HoTen, Email: req.user!.Email }); }
      catch (syncError: any) { console.error('[Wedding Schedule Sync] Contract', record.QuanLyID, syncError?.message || syncError); }
    }
    if (module === 'LICH_CUOI') {
      const assignedIds = Array.from(new Set([payload.ThoChupID, payload.MakeupID, payload.ThoQuayID, payload.NguoiPhuTrachID].filter(Boolean).map(String)));
      for (const staffId of assignedIds) dbService.addNotification('Lịch cưới mới được phân công', `${payload.DichVu} – ${payload.KhachHang}, ngày ${payload.Ngay} lúc ${payload.Gio}. Vui lòng mở Lịch cưới & Điều phối để xác nhận.`, 'info', staffId, record.QuanLyID);
      dbService.addNotification('Lịch cưới vừa được tạo', `${payload.DichVu} – ${payload.KhachHang}, ngày ${payload.Ngay} lúc ${payload.Gio}.`, 'info', undefined, record.QuanLyID);
    }
    if (module === 'CONG_VIEC' && payload.NhanVienID) {
      dbService.addNotification('Bạn được giao công việc mới', `${payload.TieuDe}. Hạn hoàn thành: ${payload.Han || 'Chưa đặt hạn'}. Vui lòng mở mục Công việc để xác nhận nhận việc.`, 'info', String(payload.NhanVienID), record.QuanLyID);
    }
    return res.status(201).json(record);
  } catch (err: any) {
    return res.status(400).json({ error: err.message || 'Không thể tạo dữ liệu.' });
  }
});

app.put('/api/quan-ly/:id', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    // The frontend API client wraps update payloads as { data: {...} }.
    // Unwrap this envelope before merging into the business record; otherwise
    // approvals silently write a nested "data" field and leave TrangThaiDuyet unchanged.
    const requestBody = req.body || {};
    const changes: Record<string, any> =
      requestBody.data && typeof requestBody.data === 'object' && !Array.isArray(requestBody.data)
        ? requestBody.data
        : requestBody;
    const current = dbService.getQuanLyRecords().find((x) => x.QuanLyID === req.params.id);
    if (!current) return res.status(404).json({ error: 'Không tìm thấy dữ liệu.' });

    if (current.Module === 'CONG_VIEC') {
      const currentData = current.DuLieu || {};
      if (req.user!.Quyen === 'Admin') {
        const merged = { ...currentData, ...changes };
        const title = String(merged.TieuDe || '').trim();
        const startDate = String(merged.NgayBatDau || '');
        const dueDate = String(merged.Han || '');
        const priority = String(merged.MucDo || 'Trung bình');
        const assigneeId = String(merged.NhanVienID || '');
        if (!title) return res.status(400).json({ error: 'Vui lòng nhập tên công việc.' });
        if (startDate && !/^\d{4}-\d{2}-\d{2}$/.test(startDate)) return res.status(400).json({ error: 'Ngày bắt đầu không hợp lệ.' });
        if (dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) return res.status(400).json({ error: 'Hạn hoàn thành không hợp lệ.' });
        if (startDate && dueDate && dueDate < startDate) return res.status(400).json({ error: 'Hạn hoàn thành không được trước ngày bắt đầu.' });
        if (!['Thấp', 'Trung bình', 'Cao', 'Khẩn cấp'].includes(priority)) return res.status(400).json({ error: 'Mức độ ưu tiên không hợp lệ.' });
        const assignee = assigneeId ? dbService.findNhanVienById(assigneeId) : null;
        if (assigneeId && !assignee) return res.status(400).json({ error: 'Không tìm thấy nhân viên được phân công.' });
        changes.TieuDe = title;
        changes.MucDo = priority;
        if (changes.NhanVienID !== undefined) changes.NhanVien = assignee?.HoTen || '';
        const changedAssignment = String(currentData.NhanVienID || '') !== assigneeId;
        const nextStatus = !assigneeId ? 'Chờ phân công' : changedAssignment ? 'Đã giao' : (String(merged.TrangThai || 'Đã giao'));
        if (!STATUSES_TASK.includes(nextStatus)) return res.status(400).json({ error: 'Trạng thái công việc không hợp lệ.' });
        changes.TrangThai = nextStatus;
        const changedStatus = String(currentData.TrangThai || 'Chờ phân công') !== nextStatus;
        changes.LichSu = [
          ...(Array.isArray(currentData.LichSu) ? currentData.LichSu : []),
          { TrangThai: nextStatus, HanhDong: changedAssignment ? (assigneeId ? 'Thay đổi người được giao' : 'Gỡ phân công') : changedStatus ? 'Cập nhật trạng thái' : 'Cập nhật nội dung công việc', ThoiGian: new Date().toISOString(), NguoiThucHien: req.user!.HoTen },
        ];
        if (changedAssignment && assigneeId) dbService.addNotification('Bạn được giao công việc mới', `${title}. Hạn hoàn thành: ${dueDate || 'Chưa đặt hạn'}. Vui lòng mở mục Công việc để xác nhận nhận việc.`, 'info', assigneeId, current.QuanLyID);
      } else {
        if (String(currentData.NhanVienID || '') !== String(req.user!.NhanVienID)) return res.status(403).json({ error: 'Bạn chỉ được cập nhật công việc được giao cho mình.' });
        const allowedNext: Record<string, string> = { 'Đã giao': 'Đã xác nhận', 'Đã xác nhận': 'Đang thực hiện', 'Đang thực hiện': 'Hoàn thành' };
        const nextStatus = String(changes.TrangThai || '');
        const rawPreviousStatus = String(currentData.TrangThai || 'Đã giao');
        const previousStatus = ['Chưa làm', 'Chưa thực hiện', 'Chưa bắt đầu'].includes(rawPreviousStatus) ? 'Đã giao' : ['Đang làm', 'Đang tiến hành'].includes(rawPreviousStatus) ? 'Đang thực hiện' : rawPreviousStatus;
        const expected = allowedNext[previousStatus];
        if (!expected || nextStatus !== expected) return res.status(409).json({ error: 'Trạng thái không hợp lệ hoặc công việc đã được cập nhật. Hãy tải lại danh sách.' });
        for (const key of Object.keys(changes)) delete changes[key];
        changes.TrangThai = nextStatus;
        changes.LichSu = [
          ...(Array.isArray(currentData.LichSu) ? currentData.LichSu : []),
          { TrangThai: nextStatus, HanhDong: nextStatus === 'Đã xác nhận' ? 'Nhân viên xác nhận nhận việc' : nextStatus === 'Đang thực hiện' ? 'Bắt đầu thực hiện' : 'Báo hoàn thành', ThoiGian: new Date().toISOString(), NguoiThucHien: req.user!.HoTen },
        ];
        dbService.addNotification('Nhân viên cập nhật công việc', `${req.user!.HoTen} đã chuyển công việc "${currentData.TieuDe || 'Công việc'}" sang trạng thái ${nextStatus}.`, 'info', undefined, current.QuanLyID);
      }
    }

    if (current.Module === 'LICH_CUOI' && req.user!.Quyen !== 'Admin') {
      const currentData = current.DuLieu || {};
      const assignedIds = [currentData.ThoChupID, currentData.MakeupID, currentData.ThoQuayID, currentData.NguoiPhuTrachID].filter(Boolean).map(String);
      if (!assignedIds.includes(String(req.user!.NhanVienID))) return res.status(403).json({ error: 'Bạn không được phân công lịch này.' });
      const allowedNext: Record<string, string> = { 'Chờ xác nhận': 'Đã xác nhận', 'Đã xác nhận': 'Đang thực hiện', 'Đang thực hiện': 'Hoàn thành' };
      const nextStatus = String(changes.TrangThai || '');
      if (Object.keys(changes).some(key => key !== 'TrangThai') || allowedNext[String(currentData.TrangThai || 'Chờ xác nhận')] !== nextStatus) {
        return res.status(403).json({ error: 'Nhân viên chỉ được xác nhận hoặc cập nhật tiến độ lịch đã được phân công.' });
      }
    }

    // Admin chọn giữ ngày hiện tại của lịch dù hợp đồng ghi ngày khác.
    const keepCurrentDate = current.Module === 'LICH_CUOI' && changes.GiuNgayHienTai === true;
    if (current.Module === 'LICH_CUOI') {
      const merged = { ...current.DuLieu, ...changes };
      const duration = Math.max(30, Math.min(1440, Number(merged.ThoiLuong || 180)));
      merged.ThoiLuong = duration;
      const validationError = validateWeddingSchedule(merged, current.QuanLyID);
      if (validationError) return res.status(409).json({ error: validationError });
      changes.ThoiLuong = duration;

      // Các trường do máy chủ quản lý, không nhận giá trị cũ từ form đang mở.
      for (const key of ['GiuNgayHienTai', 'NgayHopDongMoi', 'NgayHopDongDaXem', 'HuyTheoHopDong', 'AutoSyncKey']) delete changes[key];
      if (req.user!.Quyen === 'Admin' && changes.TrangThai !== undefined && !isCancelledStatus(changes.TrangThai)) changes.HuyTheoHopDong = false;
      const dateChanged = changes.Ngay !== undefined && String(changes.Ngay || '') !== String(current.DuLieu?.Ngay || '');
      const timeChanged = changes.Gio !== undefined && String(changes.Gio || '') !== String(current.DuLieu?.Gio || '');
      if (req.user!.Quyen === 'Admin' && (keepCurrentDate || dateChanged)) {
        // Admin đã tự quyết ngày của lịch này: chỉ báo lại khi hợp đồng đổi sang ngày khác nữa.
        const contract = dbService.getQuanLyRecords('HOP_DONG').find((x) => x.QuanLyID === String(current.DuLieu?.HopDongID || ''));
        const item = contract && weddingItemsOfContract(contract).find((x) => x.key === String(current.DuLieu?.AutoSyncKey || ''));
        changes.NgayHopDongDaXem = item?.date || '';
        changes.NgayHopDongMoi = '';
      }
      // Đổi ngày giờ thì phải nhắc lại từ đầu theo lịch mới.
      if (dateChanged || timeChanged) Object.assign(changes, { Nhac7NgayDaGui: '', Nhac3NgayDaGui: '', Nhac1NgayDaGui: '', Nhac2GioDaGui: '' });
    }

    if (current.Module === 'HOP_DONG') {
      delete changes.DaThu;
      delete changes.CongNo;
      delete changes.LichDaXoa; // chỉ máy chủ ghi, tránh form cũ làm mất danh sách
      const merged = { ...current.DuLieu, ...changes };
      const basePrice = Number(merged.GiaGoiBanDau ?? merged.TongGiaTri);
      const directDiscount = Number(merged.GiamGiaTrucTiep || 0);
      const discountRate = Number(merged.ChietKhauPhanTram || 0);
      const promoDiscount = Number(merged.KhuyenMaiBoSung || 0);
      const surcharge = Number(merged.PhuThuDichVu || 0);
      const percentageDiscount = Math.round(basePrice * discountRate / 100);
      if (basePrice <= 0 || directDiscount < 0 || discountRate < 0 || discountRate > 100 || promoDiscount < 0 || surcharge < 0 || directDiscount + percentageDiscount + promoDiscount > basePrice) {
        return res.status(400).json({ error: 'Các khoản giảm trừ không hợp lệ hoặc vượt giá gói ban đầu.' });
      }
      changes.GiaGoiBanDau = basePrice;
      changes.TienChietKhau = percentageDiscount;
      changes.TongGiamTru = directDiscount + percentageDiscount + promoDiscount;
      changes.TongGiaTri = basePrice - changes.TongGiamTru + surcharge;
      const deposit = Number(merged.TienDatCoc || 0);
      if (!Number.isFinite(deposit) || deposit < 0 || deposit > changes.TongGiaTri) {
        return res.status(400).json({ error: 'Tiền cọc phải từ 0 đến tổng giá trị hợp đồng.' });
      }
      changes.TienDatCoc = deposit;
      if (changes.LichThanhToan !== undefined && (!Array.isArray(changes.LichThanhToan) || changes.LichThanhToan.some((p: any) => Number(p.SoTienDuKien || 0) < 0))) {
        return res.status(400).json({ error: 'Lịch thanh toán không hợp lệ.' });
      }
      if (changes.MaHopDong && changes.MaHopDong !== current.DuLieu?.MaHopDong) {
        return res.status(400).json({ error: 'Không được thay đổi mã hợp đồng sau khi tạo.' });
      }
      const nextStatus = changes.TrangThai;
      if (nextStatus && nextStatus !== current.DuLieu?.TrangThai) {
        const allowed = ['Nháp', 'Chờ admin duyệt', 'Đã xác nhận', 'Đang thực hiện', 'Hoàn thành', 'Đã hủy'];
        if (!allowed.includes(nextStatus)) return res.status(400).json({ error: 'Trạng thái hợp đồng không hợp lệ.' });
        if (nextStatus === 'Đã hủy' && !String(changes.LyDoHuy || current.DuLieu?.LyDoHuy || '').trim()) {
          return res.status(400).json({ error: 'Cần ghi lý do hủy hợp đồng.' });
        }
        changes.LichSuTrangThai = [
          ...(Array.isArray(current.DuLieu?.LichSuTrangThai) ? current.DuLieu.LichSuTrangThai : []),
          { TrangThai: nextStatus, ThoiGian: new Date().toISOString(), NguoiThucHien: req.user!.HoTen, GhiChu: changes.LyDoTuChoi || changes.LyDoHuy || '' },
        ];
      }
    }

    if (current.Module === 'NGHI_PHEP') {
      const status = changes.TrangThai;
      if (status && !['Chờ duyệt', 'Đã duyệt', 'Từ chối'].includes(status)) {
        return res.status(400).json({ error: 'Trạng thái đơn nghỉ phép không hợp lệ.' });
      }
      if (status && current.DuLieu?.TrangThai !== 'Chờ duyệt' && status !== current.DuLieu?.TrangThai) {
        return res.status(409).json({ error: 'Đơn nghỉ phép này đã được xử lý, không thể duyệt lại.' });
      }
      if (status && status !== current.DuLieu?.TrangThai) {
        changes.NgayXuLy = new Date().toISOString();
        changes.NguoiXuLy = req.user!.HoTen;
      }
      if (changes.GhiChuAdmin !== undefined) changes.GhiChuAdmin = String(changes.GhiChuAdmin).slice(0, 1000);
    }

    if (current.Module === 'THU_CHI' && changes.TrangThaiDuyet === 'Đã duyệt' && current.DuLieu?.TrangThaiDuyet !== 'Đã duyệt') {
      changes.NgayDuyet = new Date().toISOString();
      changes.NguoiDuyet = req.user!.HoTen;
    }

    if (current.Module === 'LICH_CUOI' && req.user!.Quyen === 'Admin') changes.TuDongDongBo = false;
    // Lưu danh sách người được phân công trước khi cập nhật để biết ai mới được giao.
    const previousIds = new Set([current.DuLieu?.ThoChupID, current.DuLieu?.MakeupID, current.DuLieu?.ThoQuayID, current.DuLieu?.NguoiPhuTrachID].filter(Boolean).map(String));
    const record = dbService.updateQuanLyRecord(req.params.id, changes, {
      HoTen: req.user!.HoTen,
      Email: req.user!.Email,
    });
    if (current.Module === 'HOP_DONG') {
      try { syncWeddingSchedulesFromContract(record, { HoTen: req.user!.HoTen, Email: req.user!.Email }); }
      catch (syncError: any) { console.error('[Wedding Schedule Sync] Contract', record.QuanLyID, syncError?.message || syncError); }
    }
    if (current.Module === 'LICH_CUOI' && !keepCurrentDate) {
      const merged = { ...current.DuLieu, ...changes };
      const assignedIds = Array.from(new Set([merged.ThoChupID, merged.MakeupID, merged.ThoQuayID, merged.NguoiPhuTrachID].filter(Boolean).map(String)));
      const when = `ngày ${merged.Ngay || 'chưa có'} lúc ${merged.Gio || 'chưa có giờ'}`;
      for (const staffId of assignedIds) {
        if (!previousIds.has(staffId)) dbService.addNotification('Bạn được phân công lịch mới', `${merged.DichVu} – ${merged.KhachHang}, ${when}${merged.DiaDiem ? ' tại ' + merged.DiaDiem : ''}. Mở Công việc → Lịch cưới & Điều phối để xác nhận.`, 'info', staffId, current.QuanLyID);
        else if (req.user!.Quyen === 'Admin') dbService.addNotification('Lịch cưới được cập nhật', `${merged.DichVu} – ${merged.KhachHang}, ${when}. Nội dung vừa được điều phối cập nhật.`, 'warning', staffId, current.QuanLyID);
      }
    }
    if (current.Module === 'NGHI_PHEP' && changes.TrangThai && changes.TrangThai !== current.DuLieu?.TrangThai) {
      const approved = changes.TrangThai === 'Đã duyệt';
      dbService.addNotification(
        approved ? 'Đơn nghỉ phép đã được duyệt' : 'Đơn nghỉ phép bị từ chối',
        approved
          ? `Đơn nghỉ phép từ ${current.DuLieu?.TuNgay} đến ${current.DuLieu?.DenNgay} đã được duyệt.`
          : `Đơn nghỉ phép từ ${current.DuLieu?.TuNgay} đến ${current.DuLieu?.DenNgay} bị từ chối. ${changes.GhiChuAdmin || ''}`,
        approved ? 'success' : 'warning',
        String(current.DuLieu?.NhanVienID || '')
      );
    }
    return res.json(record);
  } catch (err: any) {
    return res.status(400).json({ error: err.message || 'Không thể cập nhật dữ liệu.' });
  }
});

app.delete('/api/quan-ly/:id', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    // Ghi nhớ hạng mục Admin đã xóa để lần đồng bộ sau không tạo lại.
    const target = dbService.getQuanLyRecords('LICH_CUOI').find((x) => x.QuanLyID === req.params.id);
    const autoKey = String(target?.DuLieu?.AutoSyncKey || '');
    const contract = autoKey && dbService.getQuanLyRecords('HOP_DONG').find((x) => x.QuanLyID === String(target?.DuLieu?.HopDongID || ''));
    if (contract) {
      const removed = Array.isArray(contract.DuLieu?.LichDaXoa) ? contract.DuLieu.LichDaXoa.map(String) : [];
      if (!removed.includes(autoKey)) dbService.updateQuanLyRecord(contract.QuanLyID, { LichDaXoa: [...removed, autoKey] }, { HoTen: req.user!.HoTen, Email: req.user!.Email });
    }
    return res.json(dbService.deleteQuanLyRecord(req.params.id, {
      HoTen: req.user!.HoTen,
      Email: req.user!.Email,
    }));
  } catch (err: any) {
    return res.status(400).json({ error: err.message || 'Không thể xóa dữ liệu.' });
  }
});

// ==========================================
// // ==========================================
// 4 LUONG (PAYROLL) ROUTES
// ==========================================

app.get('/api/luong', authenticateToken, (req: AuthRequest, res: Response) => {
  const user = req.user!;
  const { thang, trangThai, nhanVienId } = req.query as Record<string, string>;

  // Security Check: Non-admins can only see their own salary records
  const targetNhanVienId = user.Quyen === 'Admin' ? nhanVienId : user.NhanVienID;

  // Mở bảng lương là số liệu đã khớp với chấm công, hoa hồng và tạm ứng mới nhất.
  if (user.Quyen === 'Admin' && dbService.syncPayroll()) {
    void persistMutationWithRetry().catch((error) => console.error('[Payroll] Chưa lưu được bảng lương tự tính:', error?.message || error));
  }

  const list = dbService.getLuongList({
    thang,
    trangThai,
    nhanVienId: targetNhanVienId,
  });

  return res.json(list);
});

app.get('/api/luong/:id', authenticateToken, (req: AuthRequest, res: Response) => {
  const user = req.user!;
  const luong = dbService.findLuongById(req.params.id);

  if (!luong) {
    return res.status(404).json({ error: 'Không tìm thấy bảng lương.' });
  }

  // Security Check: Non-admin can only see own payroll
  if (user.Quyen !== 'Admin' && luong.NhanVienID !== user.NhanVienID) {
    return res.status(403).json({ error: 'Bạn không có quyền xem lương của người khác.' });
  }

  return res.json(luong);
});

// TẠO BẢNG LƯƠNG THÁNG - WITH ANTI-DUPLICATE CHECK
app.post('/api/luong/tao-thang', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const { thang } = req.body;
    let targetMonth = thang;

    if (!targetMonth) {
      // Mặc định tạo lương cho tháng trước (giờ Việt Nam), tháng đã có đủ chấm công.
      const vn = new Date(Date.now() + 7 * 60 * 60 * 1000);
      const month = vn.getUTCMonth() + 1;
      const year = vn.getUTCFullYear();
      targetMonth = month === 1 ? `12/${year - 1}` : `${String(month - 1).padStart(2, '0')}/${year}`;
    }

    const result = dbService.taoBangLuongThang(targetMonth, {
      HoTen: req.user!.HoTen,
      Email: req.user!.Email,
    });

    return res.json({
      message: `Đã tạo bảng lương cho ${result.createdCount} nhân viên.${result.updatedCount > 0 ? ` Đã đối chiếu lại chấm công cho ${result.updatedCount} phiếu đang chờ duyệt.` : ''}${result.skippedCount > 0 ? ` Bỏ qua ${result.skippedCount} phiếu đã duyệt/thanh toán.` : ''}`,
      ...result,
      thang: targetMonth,
    });
  } catch (err: any) {
    return res.status(400).json({ error: err.message });
  }
});

// Delete an unpaid, unapproved salary row only; preserve approved/paid payroll history.
app.delete('/api/luong/:id', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const result = dbService.deleteLuong(req.params.id, {
      HoTen: req.user!.HoTen,
      Email: req.user!.Email,
    });
    return res.json(result);
  } catch (err: any) {
    return res.status(400).json({ error: err.message });
  }
});

// Update salary detail
app.put('/api/luong/:id', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const updated = dbService.updateLuongDetail(req.params.id, req.body, {
      HoTen: req.user!.HoTen,
      Email: req.user!.Email,
    });
    return res.json(updated);
  } catch (err: any) {
    return res.status(400).json({ error: err.message });
  }
});

// DUYỆT LƯƠNG (Chờ duyệt -> Đã duyệt)
// Duyệt hoặc xác nhận đã trả cho cả tháng
app.post('/api/luong/ca-thang/:action', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const { action } = req.params;
    if (action !== 'duyet' && action !== 'thanh-toan') return res.status(400).json({ error: 'Thao tác không hợp lệ.' });
    const result = dbService.xuLyLuongCaThang(String(req.body?.thang || ''), action, {
      HoTen: req.user!.HoTen,
      Email: req.user!.Email,
    });
    return res.json(result);
  } catch (err: any) {
    return res.status(400).json({ error: err.message });
  }
});

// Mở lại phiếu đã duyệt nhưng chưa thanh toán
app.post('/api/luong/:id/mo-lai', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const updated = dbService.moLaiLuong(req.params.id, {
      HoTen: req.user!.HoTen,
      Email: req.user!.Email,
    });
    return res.json({ message: 'Đã mở lại phiếu lương.', luong: updated });
  } catch (err: any) {
    return res.status(400).json({ error: err.message });
  }
});

app.post('/api/luong/:id/duyet', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const updated = dbService.duyetLuong(req.params.id, {
      HoTen: req.user!.HoTen,
      Email: req.user!.Email,
    });
    return res.json({
      message: 'Duyệt bảng lương thành công!',
      luong: updated,
    });
  } catch (err: any) {
    return res.status(400).json({ error: err.message });
  }
});

// THANH TOÁN LƯƠNG (Đã duyệt -> Đã thanh toán)
app.post('/api/luong/:id/thanh-toan', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const updated = dbService.thanhToanLuong(req.params.id, {
      HoTen: req.user!.HoTen,
      Email: req.user!.Email,
    });
    return res.json({
      message: 'Xác nhận thanh toán lương thành công!',
      luong: updated,
    });
  } catch (err: any) {
    return res.status(400).json({ error: err.message });
  }
});

// ==========================================
// 5. TAM UNG LUONG ROUTES
// ==========================================

app.get('/api/tam-ung', authenticateToken, (req: AuthRequest, res: Response) => {
  const user = req.user!;
  const { thang, nhanVienId } = req.query as Record<string, string>;
  const targetNhanVienId = user.Quyen === 'Admin' ? nhanVienId : user.NhanVienID;
  return res.json(dbService.getTamUngList({ thang, nhanVienId: targetNhanVienId }));
});

app.post('/api/tam-ung/yeu-cau', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    const user = req.user!;
    if (user.Quyen === 'Admin') return res.status(400).json({ error: 'Admin hãy tạo khoản ứng trực tiếp trong bảng lương.' });
    const created = dbService.createTamUng({ ...req.body, NhanVienID: user.NhanVienID, TrangThai: 'Chờ duyệt' }, { HoTen: user.HoTen, Email: user.Email });
    return res.status(201).json(created);
  } catch (err: any) { return res.status(400).json({ error: err.message }); }
});

app.post('/api/tam-ung/:id/duyet', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const updated = dbService.duyetTamUng(req.params.id, req.body?.approve === true, req.body?.LyDoTuChoi, { HoTen: req.user!.HoTen, Email: req.user!.Email });
    return res.json({ message: updated.TrangThai === 'Đã duyệt' ? 'Đã duyệt yêu cầu ứng lương.' : 'Đã từ chối yêu cầu ứng lương.', tamUng: updated });
  } catch (err: any) { return res.status(400).json({ error: err.message }); }
});

app.post('/api/tam-ung', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const created = dbService.createTamUng(req.body, { HoTen: req.user!.HoTen, Email: req.user!.Email });
    return res.status(201).json(created);
  } catch (err: any) {
    return res.status(400).json({ error: err.message });
  }
});

app.delete('/api/tam-ung/:id', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    dbService.deleteTamUng(req.params.id, { HoTen: req.user!.HoTen, Email: req.user!.Email });
    return res.json({ message: 'Đã xóa khoản tạm ứng.' });
  } catch (err: any) {
    return res.status(400).json({ error: err.message });
  }
});

// ==========================================
// 6. HOAHONG (COMMISSION) ROUTES
// ==========================================

app.get('/api/hoahong', authenticateToken, (req: AuthRequest, res: Response) => {
  const user = req.user!;
  const { nhanVienId, trangThai, month } = req.query as Record<string, string>;

  // Security Check: Non-admins can only see their own commissions
  const targetId = user.Quyen === 'Admin' ? nhanVienId : user.NhanVienID;

  const list = dbService.getHoaHongList({
    nhanVienId: targetId,
    trangThai,
    month,
  });

  return res.json(list);
});

app.post('/api/hoahong', authenticateToken, (req: AuthRequest, res: Response) => {
  try {
    const user = req.user!;
    const payload = { ...req.body };
    if (!['HP_DONG_XOAI', 'HP_BINH_LONG', 'HP_LUMA'].includes(String(payload.ChiNhanh || ''))) return res.status(400).json({ error: 'Vui lòng chọn chi nhánh Đồng Xoài, Bình Long hoặc Luma.' });

    // The authenticated server-side account is the only source of truth for
    // employee-submitted claims. Never trust a staff ID cached in the browser:
    // stale tabs/localStorage can otherwise attribute a claim to another person.
    if (user.Quyen !== 'Admin') {
      const submittedEmployeeId = String(payload.NhanVienID || '').trim();
      const authenticatedEmployeeId = String(user.NhanVienID || '').trim();
      if (!authenticatedEmployeeId) {
        return res.status(401).json({
          error: 'Không xác định được mã nhân viên từ phiên đăng nhập. Vui lòng đăng xuất và đăng nhập lại.',
        });
      }
      if (submittedEmployeeId && submittedEmployeeId !== authenticatedEmployeeId) {
        console.warn('[HOAHONG] Replacing stale client employee ID with authenticated identity:', {
          authenticatedEmployeeId,
          submittedEmployeeId,
        });
      }
      payload.NhanVienID = authenticatedEmployeeId;
      payload.TaoBoi = 'Nhân viên';

    } else {
      payload.TaoBoi = payload.TaoBoi || 'Admin';
    }

    const created = dbService.createHoaHong(payload, {
      HoTen: user.HoTen,
      Email: user.Email,
      Quyen: user.Quyen,
    });
    return res.status(201).json(created);
  } catch (err: any) {
    return res.status(400).json({ error: err.message });
  }
});

app.put('/api/hoahong/:id', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const updated = dbService.updateHoaHong(req.params.id, req.body, {
      HoTen: req.user!.HoTen,
      Email: req.user!.Email,
    });
    return res.json({ message: 'Cập nhật phiếu hoa hồng thành công.', hoahong: updated });
  } catch (err: any) {
    return res.status(400).json({ error: err.message });
  }
});

app.post('/api/hoahong/:id/duyet', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const { dongY } = req.body;
    const updated = dbService.duyetHoaHong(req.params.id, dongY !== false, {
      HoTen: req.user!.HoTen,
      Email: req.user!.Email,
    });
    return res.json({
      message: dongY !== false ? 'Duyệt hoa hồng thành công và đã cộng vào bảng lương.' : 'Đã từ chối hoa hồng.',
      hoahong: updated,
    });
  } catch (err: any) {
    return res.status(400).json({ error: err.message });
  }
});

app.delete('/api/hoahong/:id', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    dbService.deleteHoaHong(req.params.id, {
      HoTen: req.user!.HoTen,
      Email: req.user!.Email,
    });
    return res.json({ message: 'Xóa bản ghi hoa hồng thành công.' });
  } catch (err: any) {
    return res.status(400).json({ error: err.message });
  }
});

// ==========================================
// 6. DASHBOARD & KPIS (THONGKE) & AUDIT
// ==========================================

app.get('/api/thongke', authenticateToken, (req: AuthRequest, res: Response) => {
  dbService.refreshKPIs();
  const raw = dbService.getRawData();
  const user = req.user!;

  // Monthly figures cover the current month in the studio timezone only;
  // older months are viewed from the month pickers on each screen.
  const currentMonthPrefix = getAppTodayDate().slice(0, 8); // "YYYY-MM-"

  if (user.Quyen === 'Admin') {
    return res.json({
      kpis: raw.THONGKE,
      todayChamCong: raw.CHAMCONG.filter((cc) => cc.Ngay === getAppTodayDate()),
      // Phiếu của tháng đang chạy mới là tạm tính, chưa cần duyệt.
      pendingLuong: raw.LUONG.filter((l) => l.TrangThai === 'Chờ duyệt' && isPayrollMonthClosed(l.Thang, getAppTodayDate())),
      paidLuong: raw.LUONG.filter((l) => l.TrangThai === 'Đã thanh toán'),
      // Dashboard needs aggregate commission/payroll figures, not the full
      // commission ledger with receipt photos. Keep the 28MB ledger off the
      // initial dashboard network response.
      approvedCommissionTotal: raw.HOAHONG.reduce((sum, item) =>
        item.TrangThai === 'Đã duyệt' && String(item.Ngay || '').startsWith(currentMonthPrefix) ? sum + (Number(item.SoTienHoaHong) || 0) : sum, 0),
      pendingPayrollTotal: raw.LUONG.reduce((sum, item) =>
        item.TrangThai === 'Chờ duyệt' && isPayrollMonthClosed(item.Thang, getAppTodayDate()) ? sum + (Number(item.ThucLanh) || 0) : sum, 0),
      automation: automationManager.getStatus(),
    });
  } else {
    // Employee perspective stats
    const myAttendance = raw.CHAMCONG.filter((cc) => cc.NhanVienID === user.NhanVienID);
    const myLuong = dbService.getLuongList({ nhanVienId: user.NhanVienID });
    const myHoaHong = raw.HOAHONG.filter((hh) => hh.NhanVienID === user.NhanVienID);

    return res.json({
      tongNgayCong: myAttendance.filter((cc) => cc.CheckIn && String(cc.Ngay || '').startsWith(currentMonthPrefix)).length,
      tongHoaHong: myHoaHong.filter((hh) => hh.TrangThai === 'Đã duyệt' && String(hh.Ngay || '').startsWith(currentMonthPrefix)).reduce((sum, h) => sum + h.SoTienHoaHong, 0),
      luongGanNhat: myLuong[0] || null,
      todayRecord: myAttendance.find((cc) => cc.Ngay === getAppTodayDate()) || null,
    });
  }
});

app.get('/api/audit-log', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  const raw = dbService.getRawData();
  return res.json(raw.AUDIT_LOG);
});

app.get('/api/notifications', authenticateToken, (req: AuthRequest, res: Response) => {
  const user = req.user!;
  const raw = dbService.getRawData();
  // Admin xem toàn bộ thông báo; nhân viên chỉ xem thông báo gắn đúng NhanVienID của mình.
  const list = user.Quyen === 'Admin'
    ? raw.NOTIFICATIONS
    : raw.NOTIFICATIONS.filter((n) => Boolean(n.NhanVienID) && n.NhanVienID === user.NhanVienID);
  return res.json(list);
});

app.put('/api/notifications/mark-read', authenticateToken, (req: AuthRequest, res: Response) => {
  const user = req.user!;
  const raw = dbService.getRawData();
  raw.NOTIFICATIONS.forEach((n) => {
    // Admin đánh dấu tất cả; nhân viên chỉ đánh dấu các thông báo của chính mình.
    if (user.Quyen === 'Admin' || (Boolean(n.NhanVienID) && n.NhanVienID === user.NhanVienID)) {
      n.DaDoc = true;
    }
  });
  dbService.save();
  return res.json({ message: 'Đã đánh dấu đã đọc' });
});

// ==========================================
// 7. AUTOMATION & CONFIG ROUTES
// ==========================================

app.get('/api/automation/status', authenticateToken, requireAdmin, (_req: AuthRequest, res: Response) => {
  return res.json(automationManager.getStatus());
});

app.post('/api/automation/run-now', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const { month } = req.body;
    const result = automationManager.runManualMonthlyPayroll(month);
    return res.json({
      message: `Đã chạy automation tạo lương: Tạo mới ${result.createdCount} nhân viên, bỏ qua ${result.skippedCount} nhân viên đã có.`,
      result,
    });
  } catch (err: any) {
    return res.status(400).json({ error: err.message });
  }
});

app.get('/api/config', authenticateToken, (_req: AuthRequest, res: Response) => {
  // Bảng công thức có đường đọc riêng, chỉ trả phần mỗi người được xem.
  const { CongThucThuNhap: _rules, ...config } = dbService.getConfig();
  return res.json(config);
});

app.put('/api/config', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const updated = dbService.updateConfig(req.body, {
      HoTen: req.user!.HoTen,
      Email: req.user!.Email,
    });
    return res.json(updated);
  } catch (err: any) {
    return res.status(400).json({ error: err.message });
  }
});

// Bảng giá & công thức tiền show, hoa hồng. Nhân viên chỉ nhận các công việc
// tiền show đang dùng (form kê khai cần); chỉ Admin xem hết và sửa.
app.get('/api/cong-thuc', authenticateToken, (req: AuthRequest, res: Response) => {
  const table = dbService.getIncomeRules();
  if (req.user!.Quyen === 'Admin') return res.json(table);
  return res.json({ ...table, rules: table.rules.filter((rule) => rule.kind === 'Tiền Show' && rule.active) });
});

app.put('/api/cong-thuc', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const updated = dbService.updateIncomeRules(req.body?.rules, Number(req.body?.version), {
      HoTen: req.user!.HoTen,
      Email: req.user!.Email,
    });
    return res.json(updated);
  } catch (err: any) {
    return res.status(400).json({ error: err.message });
  }
});

// ==========================================
// 7.5 THEME & VISUAL APP DESIGN ROUTES
// ==========================================

app.get('/api/theme', (_req: Request, res: Response) => {
  return res.json(dbService.getTheme());
});

app.post('/api/theme', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const updated = dbService.updateTheme(req.body);
    dbService.logAudit(
      req.user!.HoTen,
      req.user!.Email,
      'Cập nhật giao diện thiết kế app',
      'Thay đổi nhận diện thương hiệu & màu sắc giao diện trực quan',
      req.ip
    );
    return res.json(updated);
  } catch (err: any) {
    return res.status(400).json({ error: err.message });
  }
});

app.post('/api/theme/reset', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  try {
    const reset = dbService.resetTheme();
    dbService.logAudit(
      req.user!.HoTen,
      req.user!.Email,
      'Khôi phục thiết kế mặc định',
      'Khôi phục giao diện hoàng kim champagne Hanh Pham Bridal ban đầu',
      req.ip
    );
    return res.json(reset);
  } catch (err: any) {
    return res.status(400).json({ error: err.message });
  }
});

// ==========================================
// AI OCR for handwritten Vietnamese wedding contracts. This route only extracts fields; it never writes a contract.
app.post('/api/contracts/recognize-handwriting', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) return res.status(503).json({ error: 'Render chưa cấu hình GEMINI_API_KEY.' });
    const images = Array.isArray(req.body?.images) ? req.body.images : [];
    if (!images.length || images.length > 3) return res.status(400).json({ error: 'Chọn từ 1 đến 3 ảnh hợp đồng.' });
    const parts: any[] = [];
    for (const value of images) {
      const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(value || ''));
      if (!match) return res.status(400).json({ error: 'Ảnh phải là JPG, PNG hoặc WebP.' });
      const data = Buffer.from(match[2], 'base64');
      if (!data.length || data.length > 8 * 1024 * 1024) return res.status(400).json({ error: 'Mỗi ảnh tối đa 8 MB.' });
      parts.push({ inlineData: { mimeType: match[1], data: match[2] } });
    }
    const prompt = 'Bạn là trợ lý nhập liệu chuyên đọc mẫu HỢP ĐỒNG DỊCH VỤ HẠNH PHẠM LUXURY BRIDAL tại Việt Nam. Bố cục mẫu: đầu trang có Cô Dâu, Chú Rể, hai số điện thoại, Đám cưới ngày, Đám hỏi ngày, Địa chỉ; bảng Dịch Vụ Ngày Chụp (Album, Ảnh lớn, Tặng kèm) và Dịch Vụ Ngày Cưới (Gói ngày cưới, Vest, Váy Cưới, Trang Điểm, Hoa Tươi, Áo Dài Lễ, Áo Dài Bé Quả, Chụp Hình, Quay Phim); bên dưới có Dịch vụ phát sinh, Tặng kèm, Tổng tiền, Thanh toán lần 1, Thanh toán lần 2 và ngày ký. Đọc toàn bộ ảnh theo đúng thứ tự. Chữ viết tay Việt Nam có thể nối nét; đối chiếu ngữ cảnh của biểu mẫu và các ảnh trùng nhau để đọc đúng, không cộng trùng dữ liệu khi ảnh lặp. Trả DUY NHẤT JSON {\"fields\":{},\"warnings\":[]}. Trường fields cho phép: KhachHang (tên hiển thị, ghép tên cô dâu/chú rể nếu biểu mẫu cần), TenCoDau, TenChuRe, SDT (số liên hệ chính nếu xác định rõ), SDTCoDau, SDTChuRe, DiaChi, DiaChiNhaGai, DiaChiNhaTrai, NgayCuoiNhaTrai, NgayCuoiNhaGai, NgayCuoi, NgayKy, LoaiDichVu, GoiDichVu, GhiChu, GiaGoiBanDau, GiamGiaTrucTiep, PhuThuDichVu, TienDatCoc, LichThanhToan. Ghi rõ trong GhiChu các dịch vụ phát sinh/tặng kèm và số lượng như vest, váy, trang điểm, hoa, áo dài, chụp hình/quay phim nếu có; không bỏ mất ghi chú bên lề. Ngày âm lịch hoặc ngày chỉ ghi dạng dd/mm, có chữ AL, không được tự đổi sang ngày dương lịch hay YYYY-MM-DD; ghi nguyên văn trong GhiChu và cảnh báo để nhân viên xác nhận. Ngày dương lịch đầy đủ mới trả YYYY-MM-DD. Tiền trên hợp đồng thường ghi theo nghìn đồng (ví dụ 36.000 nghĩa là 36.000.000 VND) nhưng chỉ quy đổi khi cách ghi và ngữ cảnh đủ chắc chắn; nếu không chắc phải ghi cảnh báo và để trường tiền null. Không tự tính tổng nếu chữ/số không rõ. LichThanhToan gồm các đợt thực sự ghi trên hợp đồng với {Dot,TenDot,HanThanhToan,SoTienDuKien,GhiChu}. Nếu chỉ có Thanh toán lần 1 và lần 2 thì dùng đúng số tiền nhìn thấy. Không chắc thì để null/chuỗi rỗng và nêu rõ trường cần kiểm tra. Không tự điền ChiNhanh, MaHopDong, NhanVienID, TrangThai, TongGiaTri, DaThu. Không nhận diện CCCD hoặc giấy tờ tùy thân.';
    const ai = new GoogleGenAI({ apiKey });
    const response = await ai.models.generateContent({ model: process.env.GEMINI_OCR_MODEL || 'gemini-2.5-flash', contents: [{ role: 'user', parts: [...parts, { text: prompt }] }], config: { responseMimeType: 'application/json', temperature: 0.1 } });
    const raw = String(response.text || '').trim().replace(/^```json\s*/i, '').replace(/```\s*$/, '');
    const parsed = JSON.parse(raw);
    const allowed = new Set(['KhachHang','SDT','DiaChi','TenCoDau','TenChuRe','SDTCoDau','SDTChuRe','DiaChiNhaGai','DiaChiNhaTrai','NgayCuoiNhaTrai','NgayCuoiNhaGai','LoaiDichVu','GoiDichVu','GhiChu','GiaGoiBanDau','GiamGiaTrucTiep','PhuThuDichVu','TienDatCoc','LichThanhToan']);
    const fields: Record<string, any> = {};
    for (const [key, value] of Object.entries(parsed?.fields || {})) if (allowed.has(key)) fields[key] = value;
    return res.json({ fields, warnings: Array.isArray(parsed?.warnings) ? parsed.warnings.slice(0, 20).map((v: unknown) => String(v).slice(0, 250)) : [] });
  } catch (error: any) {
    console.error('[CONTRACT OCR] Failed:', error?.message || error);
    return res.status(502).json({ error: 'Gemini chưa đọc được ảnh. Hãy chụp rõ, đủ sáng rồi thử lại.' });
  }
});
// 8. BACKUP & EXPORT ROUTES
// ==========================================

app.get('/api/backup/download', authenticateToken, requireAdmin, async (_req: AuthRequest, res: Response) => {
  try {
    const KHO_VAY = await inventoryService.exportSnapshot();
    const backup = dbService.backupDatabase();
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="${backup.filename}"`);
    return res.send(JSON.stringify({ ...backup.data, KHO_VAY }, null, 2));
  } catch (err: any) {
    console.error('[BACKUP] download failed:', err?.message || err);
    return res.status(503).json({ error: 'Không đọc được kho váy nên chưa tạo bản sao lưu. Vui lòng thử lại.' });
  }
});

// Bản sao lưu trên Google Drive: danh sách, tạo ngay, xem bên trong và khôi phục.
const actorOf = (req: AuthRequest) => ({ HoTen: req.user!.HoTen, Email: req.user!.Email });
const driveBackupRoute = (work: (req: AuthRequest) => Promise<unknown>) => async (req: AuthRequest, res: Response) => {
  try {
    return res.json(await work(req));
  } catch (err: any) {
    console.error('[Drive Backup]', req.method, req.path, err?.message || err);
    return res.status(400).json({ error: err?.message || 'Không thực hiện được. Vui lòng thử lại.' });
  }
};

app.get('/api/backup/drive', authenticateToken, requireAdmin, driveBackupRoute(() => listDriveBackups()));

app.post('/api/backup/drive', authenticateToken, requireAdmin, driveBackupRoute(async (req) => {
  const created = await createManualBackup();
  dbService.logAudit(req.user!.HoTen, req.user!.Email, 'Sao lưu lên Drive', created.name);
  return created;
}));

app.get('/api/backup/drive/:fileId/preview', authenticateToken, requireAdmin, driveBackupRoute((req) => previewDriveBackup(req.params.fileId)));

app.post('/api/backup/drive/:fileId/restore-items', authenticateToken, requireAdmin, driveBackupRoute((req) => {
  const qrCodes = Array.isArray(req.body?.qrCodes) ? req.body.qrCodes.map(String) : [];
  if (!qrCodes.length) throw new Error('Vui lòng chọn ít nhất một sản phẩm để khôi phục.');
  return restoreMissingItems(req.params.fileId, qrCodes, actorOf(req));
}));

app.post('/api/backup/drive/:fileId/restore-full', authenticateToken, requireAdmin, driveBackupRoute((req) => {
  if (req.body?.confirm !== 'KHOI PHUC') throw new Error('Vui lòng gõ KHOI PHUC để xác nhận.');
  return restoreFullFromDrive(req.params.fileId, actorOf(req));
}));

app.post('/api/backup/restore', authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
  const startedAt = Date.now();
  const incomingData = req.body;
  const tableCounts = incomingData && typeof incomingData === 'object'
    ? Object.fromEntries(['NHANVIEN','CHAMCONG','LUONG','TAM_UNG','HOAHONG','THONGKE','AUDIT_LOG','NOTIFICATIONS','QUAN_LY'].map((key) => [key, Array.isArray(incomingData[key]) ? incomingData[key].length : (incomingData[key] == null ? 0 : 'non-array')]))
    : {};
  let payloadBytes = 0;
  try { payloadBytes = Buffer.byteLength(JSON.stringify(incomingData || {}), 'utf8'); } catch { payloadBytes = -1; }
  console.info('[RESTORE] request received', { payloadBytes, tableCounts, actor: req.user?.Email });
  try {
    const result = await restoreFullFromFile(incomingData, actorOf(req));
    console.info('[RESTORE] completed', { elapsedMs: Date.now() - startedAt, payloadBytes, tableCounts });
    return res.json({ message: 'Đã khôi phục cơ sở dữ liệu thành công.', ...result });
  } catch (err: any) {
    console.error('[RESTORE] failed', { elapsedMs: Date.now() - startedAt, payloadBytes, tableCounts, error: err?.message || String(err), stack: err?.stack });
    return res.status(500).json({ error: err.message || 'Khôi phục thất bại; kiểm tra nhật ký máy chủ.' });
  }
});

// EXPORT TO CSV WITH UTF-8 BOM
app.get('/api/export/:table', authenticateToken, requireAdmin, (req: AuthRequest, res: Response) => {
  const { table } = req.params;
  const raw = dbService.getRawData();
  const bom = '\uFEFF';
  let csv = '';
  let filename = `HanhPhamBridal_${table}_${new Date().toISOString().split('T')[0]}.csv`;

  if (table === 'nhanvien') {
    csv = ['Mã NV,Họ Tên,Email,Số ĐT,Chức Vụ,Lương Cơ Bản,Ngày Vào Làm,Trạng Thái,Quyền']
      .concat(
        raw.NHANVIEN.map(
          (nv) =>
            `"${nv.NhanVienID}","${nv.TenDangNhap}","${nv.HoTen}","${nv.Email}","${nv.SDT}","${nv.ChucVu}",${nv.LuongCoBan},"${nv.NgayVaoLam}","${nv.TrangThai}","${nv.Quyen}"`
        )
      )
      .join('\n');
  } else if (table === 'chamcong') {
    csv = ['Mã Chấm Công,Mã NV,Họ Tên,Ngày,Giờ Check-in,GPS Check-in,Giờ Check-out,GPS Check-out,Số Giờ Làm,Trạng Thái,Ghi Chú']
      .concat(
        raw.CHAMCONG.map(
          (cc) =>
            `"${cc.ChamCongID}","${cc.NhanVienID}","${cc.HoTen}","${cc.Ngay}","${cc.CheckIn || ''}","${cc.GPSCheckIn || ''}","${cc.CheckOut || ''}","${cc.GPSCheckOut || ''}",${cc.SoGioLam || 0},"${cc.TrangThai}","${cc.GhiChu || ''}"`
        )
      )
      .join('\n');
  } else if (table === 'luong') {
    csv = ['Mã Lương,Mã NV,Họ Tên,Tháng,Lương Cơ Bản,Ngày Công,Số Giờ,Phụ Cấp,Thưởng,Hoa Hồng,Khấu Trừ Chấm Công,Phạt,Tạm Ứng,Nợ Kỳ Trước,Tổng Lương,Thực Lãnh,Trạng Thái,Người Duyệt,Người Thanh Toán']
      .concat(
        raw.LUONG.map(
          (l) =>
            `"${l.LuongID}","${l.NhanVienID}","${l.HoTen}","${l.Thang}",${l.LuongCoBan},${l.SoNgayCong},${l.SoGioLam},${l.PhuCap},${l.Thuong},${l.HoaHong},${l.KhauTruChamCong || 0},${l.Phat},${l.TamUng},${l.NoKyTruoc || 0},${l.TongLuong},${l.ThucLanh},"${l.TrangThai}","${l.NguoiDuyet || ''}","${l.NguoiThanhToan || ''}"`
        )
      )
      .join('\n');
  } else if (table === 'hoahong') {
    csv = ['Mã Hoa Hồng,Mã NV,Họ Tên,Ngày,Nội Dung Hợp Đồng,Doanh Thu,Tỷ Lệ %,Số Tiền Hoa Hồng,Trạng Thái,Mã Lương']
      .concat(
        raw.HOAHONG.map(
          (hh) =>
            `"${hh.HoaHongID}","${hh.NhanVienID}","${hh.HoTen}","${hh.Ngay}","${hh.NoiDung}",${hh.DoanhThu},${hh.TyLeHoaHong},${hh.SoTienHoaHong},"${hh.TrangThai}","${hh.LuongID || ''}"`
        )
      )
      .join('\n');
  } else {
    return res.status(400).json({ error: 'Loại dữ liệu xuất không hợp lệ' });
  }

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  return res.send(bom + csv);
});

// Google Drive OAuth setup. Protect this one-time setup route with a Render secret.
const googleDriveOAuthStates = new Map<string, number>();
function safeSecretEqual(provided: string, expected: string): boolean {
  const a = Buffer.from(provided); const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
app.get('/google-drive/auth', (req: Request, res: Response) => {
  const expected = process.env.GOOGLE_OAUTH_SETUP_SECRET || '';
  if (!expected) return res.status(503).send('Render chưa cấu hình GOOGLE_OAUTH_SETUP_SECRET.');
  const header = String(req.headers.authorization || '');
  console.log('[GOOGLE DRIVE OAUTH] Setup request:', { secretConfigured: Boolean(expected), basicHeaderPresent: Boolean(header) });
  const match = /^Basic\s+(.+)$/i.exec(header);
  let password = '';
  if (match) {
    try { const decoded = Buffer.from(match[1], 'base64').toString('utf8'); const i = decoded.indexOf(':'); password = i >= 0 ? decoded.slice(i + 1) : ''; } catch { password = ''; }
  }
  if (!safeSecretEqual(password, expected)) {
    console.warn('[GOOGLE DRIVE OAUTH] Setup authentication rejected. Check GOOGLE_OAUTH_SETUP_SECRET in Render.');
    res.setHeader('WWW-Authenticate', 'Basic realm="Hanh Pham Google Drive setup", charset="UTF-8"');
    return res.status(401).send('Cần mật khẩu thiết lập OAuth để tiếp tục.');
  }
  console.log('[GOOGLE DRIVE OAUTH] Setup authentication accepted; redirecting to Google consent.');
  const now = Date.now();
  for (const [key, expiry] of googleDriveOAuthStates) if (expiry < now) googleDriveOAuthStates.delete(key);
  const state = randomBytes(32).toString('hex');
  googleDriveOAuthStates.set(state, now + 10 * 60 * 1000);
  return res.redirect(createGoogleDriveAuthorizationUrl(state));
});
app.get('/google-drive/callback', async (req: Request, res: Response) => {
  const state = String(req.query.state || '');
  const expiry = googleDriveOAuthStates.get(state);
  googleDriveOAuthStates.delete(state);
  if (!state || !expiry || expiry < Date.now()) return res.status(400).send('Phiên OAuth không hợp lệ hoặc đã hết hạn. Hãy mở lại /google-drive/auth.');
  if (req.query.error) return res.status(400).send('Bạn đã từ chối hoặc Google không cấp quyền. Hãy mở lại /google-drive/auth.');
  const code = String(req.query.code || '');
  if (!code) return res.status(400).send('Google không trả mã xác thực.');
  try {
    const refreshToken = await exchangeGoogleDriveCode(code);
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.type('html').send(`<!doctype html><html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Google Drive đã kết nối</title><body style="font:16px Arial,sans-serif;max-width:760px;margin:40px auto;padding:0 18px;line-height:1.6"><h2>Đã nhận Refresh Token từ Google</h2><p>Sao chép giá trị bên dưới và lưu vào Render Environment với tên <b>GOOGLE_DRIVE_REFRESH_TOKEN</b>.</p><textarea readonly style="width:100%;height:120px;box-sizing:border-box">${refreshToken}</textarea><p><b>Bảo mật:</b> Không gửi token này cho nhân viên, không đăng lên GitHub.</p><p>Sau khi lưu biến môi trường trên Render, chờ dịch vụ khởi động lại rồi thử tải ảnh sản phẩm.</p></body></html>`);
  } catch (error: any) {
    console.error('[GOOGLE DRIVE OAUTH] Code exchange failed:', error?.message || error);
    return res.status(400).send('Không lấy được Refresh Token. Kiểm tra cấu hình OAuth trên Render và Google Cloud, sau đó thử cấp quyền lại.');
  }
});

// Structured response for oversized backup-restore requests.
app.use((error: any, _req: Request, res: Response, next: NextFunction) => {
  if (error?.type === 'entity.too.large' || error?.name === 'PayloadTooLargeError' || error?.status === 413) {
    if (res.headersSent) return next(error);
    return res.status(413).json({ error: 'Dữ liệu gửi lên quá lớn (giới hạn 25 MB, riêng khôi phục sao lưu 200 MB). Hãy chụp lại ảnh hoặc chọn file nhỏ hơn.', code: 'PAYLOAD_TOO_LARGE' });
  }
  return next(error);
});

// ==========================================
// VITE / STATIC SERVING
// ==========================================

async function startServer() {
  // Wait for Firestore to load its authoritative data before starting the daily Drive backup worker.
  await dbService.waitUntilReady();
  // Reconcile old contracts on startup; stable keys make this idempotent.
  try { archiveLegacyWeddingSchedules(); } catch (error: any) { console.error('[Wedding Schedule Archive] Aborted:', error?.message || error); }
  backfillWeddingSchedulesFromExistingContracts();
  startDailyDriveBackup();
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    // Hashed build assets never change, so browsers may cache them for a year.
    app.use('/assets', express.static(path.resolve(__dirname, 'dist', 'assets'), { immutable: true, maxAge: '1y', fallthrough: false }));
    // index.html and other root files must always be revalidated so a new
    // deploy is picked up immediately.
    app.use(express.static(path.resolve(__dirname, 'dist'), { maxAge: 0, setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache') }));
    app.get('*', (_req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[HANH PHAM BRIDAL] Server is running on http://0.0.0.0:${PORT}`);
  });
}

if (process.env.VERCEL !== '1' && !process.env.VERCEL_ENV) {
  startServer();
}

export default app;
export { app };
