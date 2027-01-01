import { gunzipSync, gzipSync } from 'node:zlib';
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';

/**
 * Định dạng tệp sao lưu trên Google Drive (không phụ thuộc mạng hay Firebase):
 * "HPB1" | salt 16 | iv 12 | tag 16 | dữ liệu gzip đã mã hoá AES-256-GCM.
 */
const BACKUP_MAGIC = Buffer.from('HPB1');
const HEADER_BYTES = BACKUP_MAGIC.length + 16 + 12 + 16;
const MAX_UNPACKED_BYTES = 512 * 1024 * 1024;

/** Một tài liệu Firestore của kho: giữ nguyên mã tài liệu để khôi phục đúng chỗ. */
export type StoredDoc = { id: string; data: Record<string, any> };

/** Toàn bộ kho váy: sản phẩm, lịch sử kho, số đếm cấp mã và danh mục kiểu cũ. */
export type InventorySnapshot = {
  items: StoredDoc[];
  events: StoredDoc[];
  counters: StoredDoc[];
  legacyItems: StoredDoc[];
};

export type BackupPayload = {
  backupFormat: string;
  createdAt: string;
  database: Record<string, any>;
  /** null: tệp kiểu cũ, chưa có kho váy hiện tại. */
  inventory: InventorySnapshot | null;
};

function assertPassphrase(passphrase: string) {
  if (passphrase.length < 24) throw new Error('GOOGLE_DRIVE_BACKUP_ENCRYPTION_KEY phải có ít nhất 24 ký tự.');
}

export function packBackup(payload: unknown, passphrase: string): Buffer {
  assertPassphrase(passphrase);
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', scryptSync(passphrase, salt, 32), iv);
  const compressed = gzipSync(Buffer.from(JSON.stringify(payload), 'utf8'), { level: 6 });
  const ciphertext = Buffer.concat([cipher.update(compressed), cipher.final()]);
  return Buffer.concat([BACKUP_MAGIC, salt, iv, cipher.getAuthTag(), ciphertext]);
}

export function unpackBackup(file: Buffer, passphrase: string): BackupPayload {
  assertPassphrase(passphrase);
  if (file.length <= HEADER_BYTES || !file.subarray(0, 4).equals(BACKUP_MAGIC)) {
    throw new Error('Tệp này không phải bản sao lưu của HẠNH PHẠM MANAGER hoặc đã bị hỏng.');
  }
  const decipher = createDecipheriv('aes-256-gcm', scryptSync(passphrase, file.subarray(4, 20), 32), file.subarray(20, 32));
  decipher.setAuthTag(file.subarray(32, 48));
  let compressed: Buffer;
  try {
    compressed = Buffer.concat([decipher.update(file.subarray(48)), decipher.final()]);
  } catch {
    throw new Error('Không mở được bản sao lưu: tệp bị hỏng, hoặc khoá GOOGLE_DRIVE_BACKUP_ENCRYPTION_KEY đã bị đổi sau khi tạo tệp.');
  }
  const raw = JSON.parse(gunzipSync(compressed, { maxOutputLength: MAX_UNPACKED_BYTES }).toString('utf8'));
  if (!raw || typeof raw !== 'object' || !raw.database || typeof raw.database !== 'object') {
    throw new Error('Bản sao lưu thiếu phần dữ liệu chính.');
  }
  return {
    backupFormat: String(raw.backupFormat || ''),
    createdAt: String(raw.createdAt || ''),
    database: raw.database,
    inventory: raw.inventory === undefined || raw.inventory === null ? null : parseInventorySnapshot(raw.inventory),
  };
}

/** Kiểm tra chặt trước khi ghi: thà từ chối cả tệp còn hơn ghi nửa chừng dữ liệu hỏng. */
export function parseInventorySnapshot(raw: any): InventorySnapshot {
  const list = (key: string): StoredDoc[] => {
    const rows = raw?.[key];
    if (!Array.isArray(rows)) throw new Error(`Phần kho váy trong bản sao lưu không hợp lệ (${key}).`);
    const seen = new Set<string>();
    for (const row of rows) {
      const id = row?.id;
      if (typeof id !== 'string' || !id || id.includes('/') || seen.has(id) || !row.data || typeof row.data !== 'object' || Array.isArray(row.data)) {
        throw new Error(`Phần kho váy trong bản sao lưu có bản ghi không hợp lệ (${key}).`);
      }
      seen.add(id);
    }
    return rows;
  };
  return { items: list('items'), events: list('events'), counters: list('counters'), legacyItems: list('legacyItems') };
}

/** Bản sao lưu phải còn ít nhất một Admin đăng nhập được, nếu không sẽ tự khoá cả studio. */
export function assertRestorableDatabase(database: any) {
  if (!Array.isArray(database?.NHANVIEN)) throw new Error('Dữ liệu phục hồi không hợp lệ: thiếu bảng NHANVIEN');
  if (!database.NHANVIEN.some((nv: any) => nv?.Quyen === 'Admin' && !nv?.BiKhoa)) {
    throw new Error('Bản sao lưu không có tài khoản Admin nào đang hoạt động nên không thể khôi phục.');
  }
}

/**
 * Số đếm cấp mã không bao giờ được lùi: nếu lùi, váy mới sẽ nhận lại mã QR đã in
 * trên tem của váy khác. Lấy số lớn nhất giữa hiện tại, bản sao lưu và mã váy thực có.
 */
export function mergeCounters(current: StoredDoc[], backup: StoredDoc[], itemCodes: string[]): Map<string, number> {
  const result = new Map<string, number>();
  const raise = (id: string, value: number) => {
    if (Number.isFinite(value) && value > (result.get(id) || 0)) result.set(id, value);
  };
  for (const counter of [...current, ...backup]) raise(counter.id, Number(counter.data.value));
  for (const code of itemCodes) {
    const match = /^HP-([A-Z]+)-(\d+)$/.exec(code);
    if (match) raise('inventory_' + match[1], Number(match[2]));
  }
  return result;
}
