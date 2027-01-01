import { createHash } from 'node:crypto';
import { dbService } from './db.ts';
import { untrashInventoryImage } from './drive.ts';
import { inventoryService } from './inventory.ts';
import { assertRestorableDatabase, packBackup, parseInventorySnapshot, unpackBackup, type BackupPayload, type InventorySnapshot } from './backupFormat.ts';
import type { InventoryItem } from '../src/types.ts';

const ROOT_FOLDER_ID = process.env.GOOGLE_DRIVE_FOLDER_ID || '1YL_HvA_D_FGPn2dwqolkWhuQPwF918qX';
const BACKUP_FOLDER_NAME = '00 - SAO LUU DU LIEU';
const TIME_ZONE = process.env.APP_TIMEZONE || 'Asia/Ho_Chi_Minh';
const DAILY_HOUR = 2;
const DAILY_MINUTE = 15;
const FILE_PREFIX = 'HANH_PHAM_MANAGER_';
// Tên khác với tệp kiểu cũ (HANH_PHAM_MANAGER_<ngày>), nên bản đầy đủ đầu tiên
// được tạo ngay khi cập nhật app, kể cả khi hôm đó đã có tệp kiểu cũ.
const KIND_PREFIX = { daily: 'DAY_DU_', manual: 'THU_CONG_', beforeRestore: 'TRUOC_KHOI_PHUC_' } as const;
type BackupKind = keyof typeof KIND_PREFIX;
const RESUMABLE_FROM_BYTES = 5 * 1024 * 1024;

type GoogleToken = { access_token?: string; expires_in?: number; error?: string; error_description?: string };
let cachedToken: { value: string; expiresAt: number } | null = null;
let timer: NodeJS.Timeout | null = null;
let running = false;
let lastAttemptKey = '';
let firstRunPending = true;

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Thiếu biến môi trường ${name} trên Render.`);
  return value;
}

function localParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(date);
  const get = (key: string) => parts.find((part) => part.type === key)?.value || '';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, hour: Number(get('hour')), minute: Number(get('minute')), time: `${get('hour')}${get('minute')}${get('second')}` };
}

async function getToken(): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) return cachedToken.value;
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: requiredEnv('GOOGLE_CLIENT_ID'),
      client_secret: requiredEnv('GOOGLE_CLIENT_SECRET'),
      refresh_token: requiredEnv('GOOGLE_DRIVE_REFRESH_TOKEN'),
      grant_type: 'refresh_token',
    }),
  });
  const data = await response.json() as GoogleToken;
  if (!response.ok || !data.access_token) {
    cachedToken = null;
    const tokenError = data.error || '';
    if (tokenError === 'invalid_grant') {
      throw new Error('Google Drive refresh token đã hết hạn hoặc bị thu hồi (invalid_grant). Cần kết nối lại Drive và cập nhật GOOGLE_DRIVE_REFRESH_TOKEN trên Render.');
    }
    throw new Error(data.error_description || tokenError || 'Không lấy được Google Drive access token.');
  }
  cachedToken = { value: data.access_token, expiresAt: Date.now() + (Math.max(300, data.expires_in || 3600) - 60) * 1000 };
  return data.access_token;
}

async function driveRequest(url: string, token: string, init: RequestInit = {}) {
  const response = await fetch(url, { ...init, headers: { Authorization: `Bearer ${token}`, ...(init.headers || {}) } });
  const raw = await response.text();
  let data: any = {};
  try { data = raw ? JSON.parse(raw) : {}; } catch { /* handled by status below */ }
  if (!response.ok) throw new Error(data.error?.message || `Google Drive API HTTP ${response.status}`);
  return data;
}

async function findOrCreateBackupFolder(token: string): Promise<string> {
  const escaped = BACKUP_FOLDER_NAME.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const q = `mimeType='application/vnd.google-apps.folder' and name='${escaped}' and '${ROOT_FOLDER_ID}' in parents and trashed=false`;
  const found = await driveRequest('https://www.googleapis.com/drive/v3/files?q=' + encodeURIComponent(q) + '&fields=files(id,name)&pageSize=10', token);
  if (found.files?.length) return String(found.files[0].id);
  const created = await driveRequest('https://www.googleapis.com/drive/v3/files?fields=id,name', token, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: BACKUP_FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder', parents: [ROOT_FOLDER_ID] }),
  });
  if (!created.id) throw new Error('Không tạo được thư mục sao lưu trên Google Drive.');
  return String(created.id);
}

async function alreadyUploaded(name: string, folderId: string, token: string): Promise<boolean> {
  const escaped = name.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const q = `name='${escaped}' and '${folderId}' in parents and trashed=false`;
  const found = await driveRequest('https://www.googleapis.com/drive/v3/files?q=' + encodeURIComponent(q) + '&fields=files(id,name,size)&pageSize=5', token);
  return Array.isArray(found.files) && found.files.length > 0;
}

async function uploadPrivateBackup(name: string, folderId: string, content: Buffer, token: string) {
  const metadata = { name, mimeType: 'application/octet-stream', parents: [folderId], description: 'HẠNH PHẠM MANAGER Firestore backup. Private; contains confidential business and employee records.' };
  const fields = '&fields=id,name,size,md5Checksum,createdTime';
  let result: any;
  if (content.length < RESUMABLE_FROM_BYTES) {
    const boundary = 'hp_backup_' + Date.now();
    result = await driveRequest('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart' + fields, token, {
      method: 'POST',
      headers: { 'Content-Type': 'multipart/related; boundary=' + boundary },
      body: Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`),
        content,
        Buffer.from(`\r\n--${boundary}--`),
      ]),
    });
  } else {
    // Google chỉ nhận tệp dưới 5 MB theo cách gửi một lần.
    const session = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable' + fields, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': 'application/octet-stream', 'X-Upload-Content-Length': String(content.length) },
      body: JSON.stringify(metadata),
    });
    const location = session.headers.get('location');
    if (!session.ok || !location) throw new Error(`Google Drive không mở được phiên tải lên (HTTP ${session.status}).`);
    result = await driveRequest(location, token, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: new Uint8Array(content) });
  }
  if (!result.id) throw new Error('Google Drive không xác nhận đã tạo file sao lưu.');
  if (result.md5Checksum !== createHash('md5').update(content).digest('hex')) {
    await driveRequest('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(result.id), token, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }),
    }).catch(() => undefined);
    throw new Error('Tệp trên Google Drive không khớp với dữ liệu đã gửi. Vui lòng sao lưu lại.');
  }
  return result;
}

function countRecords(database: Record<string, any>, inventory: InventorySnapshot | null) {
  const size = (key: string) => (Array.isArray(database[key]) ? database[key].length : 0);
  return {
    employees: size('NHANVIEN'),
    attendance: size('CHAMCONG'),
    payroll: size('LUONG'),
    advances: size('TAM_UNG'),
    commissions: size('HOAHONG'),
    contractsAndOperations: size('QUAN_LY'),
    inventory: inventory ? inventory.items.length : null,
    inventoryEvents: inventory ? inventory.events.length : null,
  };
}

/** Trả về null khi bản sao lưu hằng ngày của hôm nay đã có. */
async function createBackup(kind: BackupKind) {
  await dbService.waitUntilReady();
  const now = new Date();
  const local = localParts(now);
  const filename = `${FILE_PREFIX}${KIND_PREFIX[kind]}${local.date}${kind === 'daily' ? '' : '_' + local.time}.json.gz.enc`;
  const token = await getToken();
  const folderId = await findOrCreateBackupFolder(token);
  if (kind === 'daily' && await alreadyUploaded(filename, folderId, token)) {
    console.info('[Drive Backup] Bản sao lưu hôm nay đã tồn tại; bỏ qua để tránh tạo trùng:', filename);
    return null;
  }

  const inventory = await inventoryService.exportSnapshot();
  const database = dbService.getRawData();
  const counts = countRecords(database, inventory);
  const encrypted = packBackup({
    backupFormat: 'hanh-pham-manager-full-v2',
    createdAt: now.toISOString(),
    timeZone: TIME_ZONE,
    source: 'Firestore',
    database,
    inventory,
    counts,
  }, requiredEnv('GOOGLE_DRIVE_BACKUP_ENCRYPTION_KEY'));
  const uploaded = await uploadPrivateBackup(filename, folderId, encrypted, token);
  console.info('[Drive Backup] Upload verified by checksum:', { filename, fileId: uploaded.id, bytes: encrypted.length, counts });
  return { id: String(uploaded.id), name: filename, counts };
}

// ---------- Danh sách, xem trước và khôi phục ----------

let restoring = false;
/** Trong lúc khôi phục, máy chủ từ chối mọi thao tác ghi khác để dữ liệu không bị trộn. */
export const isRestoreRunning = () => restoring;

async function exclusively<T>(work: () => Promise<T>): Promise<T> {
  if (restoring) throw new Error('Đang có một lần khôi phục khác chạy. Vui lòng chờ xong rồi thử lại.');
  restoring = true;
  try { return await work(); } finally { restoring = false; }
}

export async function createManualBackup() {
  return (await createBackup('manual'))!;
}

export async function listDriveBackups() {
  const token = await getToken();
  const folderId = await findOrCreateBackupFolder(token);
  const q = `'${folderId}' in parents and name contains '${FILE_PREFIX}' and trashed=false`;
  const found = await driveRequest('https://www.googleapis.com/drive/v3/files?q=' + encodeURIComponent(q) + '&orderBy=createdTime%20desc&fields=files(id,name,size,createdTime)&pageSize=60', token);
  return (found.files || []).map((file: any) => {
    const rest = String(file.name).slice(FILE_PREFIX.length);
    const kind = (Object.keys(KIND_PREFIX) as BackupKind[]).find(key => rest.startsWith(KIND_PREFIX[key]));
    return { id: String(file.id), name: String(file.name), size: Number(file.size || 0), createdTime: String(file.createdTime || ''), kind: kind || 'old' };
  });
}

async function openDriveBackup(fileId: string): Promise<BackupPayload> {
  if (!/^[A-Za-z0-9_-]{10,}$/.test(fileId)) throw new Error('Mã tệp sao lưu không hợp lệ.');
  const token = await getToken();
  const folderId = await findOrCreateBackupFolder(token);
  const url = 'https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(fileId);
  const file = await driveRequest(url + '?fields=id,parents,trashed', token);
  if (file.trashed || !(file.parents || []).includes(folderId)) throw new Error('Tệp này không nằm trong thư mục sao lưu.');
  const response = await fetch(url + '?alt=media', { headers: { Authorization: `Bearer ${token}` } });
  if (!response.ok) throw new Error(`Không tải được bản sao lưu từ Google Drive (HTTP ${response.status}).`);
  return unpackBackup(Buffer.from(await response.arrayBuffer()), requiredEnv('GOOGLE_DRIVE_BACKUP_ENCRYPTION_KEY'));
}

export async function previewDriveBackup(fileId: string) {
  const backup = await openDriveBackup(fileId);
  const currentInventory = await inventoryService.exportSnapshot();
  const existing = new Set(currentInventory.items.map(item => item.id));
  return {
    createdAt: backup.createdAt,
    counts: countRecords(backup.database, backup.inventory),
    currentCounts: countRecords(dbService.getRawData(), currentInventory),
    missingItems: (backup.inventory?.items || []).filter(item => !existing.has(item.id))
      .map(({ id, data }) => ({ qrCode: id, name: data.name, category: data.category, size: data.size, location: data.location, status: data.status })),
  };
}

async function recoverImages(items: InventoryItem[]) {
  const urls = [...new Set(items.map(item => String(item.imageUrl || '')).filter(Boolean))];
  let missing = 0;
  for (let start = 0; start < urls.length; start += 5) {
    const results = await Promise.all(urls.slice(start, start + 5).map(untrashInventoryImage));
    missing += results.filter(result => result === 'missing').length;
  }
  return missing;
}

export async function restoreMissingItems(fileId: string, qrCodes: string[], actor: { HoTen: string; Email: string }) {
  return exclusively(async () => {
    const backup = await openDriveBackup(fileId);
    if (!backup.inventory) throw new Error('Bản sao lưu kiểu cũ này không có kho váy.');
    const restored = await inventoryService.restoreMissing(backup.inventory, qrCodes);
    dbService.logAudit(actor.HoTen, actor.Email, 'Khôi phục váy', `Khôi phục ${restored.length} sản phẩm từ bản sao lưu ${backup.createdAt}: ${restored.map(item => item.qrCode).join(', ').slice(0, 2000)}`);
    return { restored: restored.length, missingImages: await recoverImages(restored) };
  });
}

/** Thứ tự cố định: kiểm tra tệp, sao lưu hiện trạng, dữ liệu chung, rồi kho váy. */
async function restoreEverything(database: any, inventory: InventorySnapshot | null, actor: { HoTen: string; Email: string }) {
  assertRestorableDatabase(database);
  const safety = (await createBackup('beforeRestore'))!;
  await dbService.restoreDatabase(database, actor);
  let missingImages = 0;
  if (inventory) {
    try {
      missingImages = await recoverImages(await inventoryService.replaceAll(inventory));
    } catch (error: any) {
      console.error('[RESTORE] inventory stage failed:', error?.message || error);
      throw new Error('Dữ liệu chung đã khôi phục nhưng kho váy chưa xong. Hãy bấm khôi phục lại cùng bản này. Bản trước khi khôi phục: ' + safety.name);
    }
  }
  return { safetyBackup: safety.name, inventoryRestored: Boolean(inventory), missingImages };
}

export async function restoreFullFromDrive(fileId: string, actor: { HoTen: string; Email: string }) {
  return exclusively(async () => {
    const backup = await openDriveBackup(fileId);
    return restoreEverything(backup.database, backup.inventory, actor);
  });
}

/** Tệp JSON tải về máy: như dữ liệu chung, kèm thêm khoá KHO_VAY. */
export async function restoreFullFromFile(incoming: any, actor: { HoTen: string; Email: string }) {
  return exclusively(async () => {
    const { KHO_VAY, ...database } = incoming && typeof incoming === 'object' ? incoming : {} as any;
    return restoreEverything(database, KHO_VAY ? parseInventorySnapshot(KHO_VAY) : null, actor);
  });
}

let consecutiveFailures = 0;
let nextRetryAt = 0;

export function startDailyDriveBackup() {
  if (timer) clearInterval(timer);
  console.info('[Drive Backup] Daily backup scheduler enabled at 02:15', TIME_ZONE);
  const check = async () => {
    if (running || restoring) return;
    const local = localParts();
    const key = local.date;
    if (!firstRunPending && (local.hour < DAILY_HOUR || (local.hour === DAILY_HOUR && local.minute < DAILY_MINUTE))) return;
    if (lastAttemptKey === key) return;
    if (Date.now() < nextRetryAt) return;
    running = true;
    lastAttemptKey = key;
    try {
      await createBackup('daily');
      firstRunPending = false;
      consecutiveFailures = 0;
      nextRetryAt = 0;
    } catch (error: any) {
      // Retry with exponential backoff (2, 4, 8 ... up to 60 minutes) so a
      // missing setting does not flood the logs every minute.
      lastAttemptKey = '';
      consecutiveFailures += 1;
      const delayMinutes = Math.min(60, 2 ** consecutiveFailures);
      nextRetryAt = Date.now() + delayMinutes * 60_000;
      console.error(`[Drive Backup] Daily backup failed (attempt ${consecutiveFailures}); next retry in ${delayMinutes} min:`, error?.message || error);
    } finally {
      running = false;
    }
  };
  void check();
  timer = setInterval(() => { void check(); }, 60_000);
}

export function stopDailyDriveBackup() {
  if (timer) clearInterval(timer);
  timer = null;
}
