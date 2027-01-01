import test from 'node:test';
import assert from 'node:assert/strict';
import { assertRestorableDatabase, mergeCounters, packBackup, parseInventorySnapshot, unpackBackup } from './backupFormat.ts';

const KEY = 'khoa-chi-dung-de-kiem-tra-123';
const database = { NHANVIEN: [{ NhanVienID: 'NV001', HoTen: 'Hạnh', Quyen: 'Admin' }] };
const inventory = {
  items: [{ id: 'HP-VAY-0001', data: { id: 'a', name: 'VAY-0001', description: 'Váy đuôi cá' } }],
  events: [{ id: 'e1', data: { itemId: 'a' } }],
  counters: [{ id: 'inventory_VAY', data: { value: 1 } }],
  legacyItems: [],
};

test('đóng gói rồi mở lại giữ nguyên dữ liệu và kho váy', () => {
  const opened = unpackBackup(packBackup({ backupFormat: 'v2', createdAt: 'x', database, inventory }, KEY), KEY);
  assert.deepEqual(opened, { backupFormat: 'v2', createdAt: 'x', database, inventory });
});

test('tệp kiểu cũ vẫn mở được và báo không có kho váy', () => {
  const opened = unpackBackup(packBackup({ backupFormat: 'v1', createdAt: 'x', database, bridalInventory: [] }, KEY), KEY);
  assert.equal(opened.inventory, null);
});

test('sai khoá, tệp bị sửa hoặc tệp lạ đều bị từ chối', () => {
  const file = packBackup({ database }, KEY);
  assert.throws(() => unpackBackup(file, KEY + 'x'), /Không mở được/);
  const broken = Buffer.from(file);
  broken[broken.length - 1] ^= 1;
  assert.throws(() => unpackBackup(broken, KEY), /Không mở được/);
  assert.throws(() => unpackBackup(Buffer.from('xin chao'), KEY), /không phải bản sao lưu/);
});

test('kho váy hỏng bị từ chối trước khi ghi', () => {
  assert.throws(() => parseInventorySnapshot({ ...inventory, events: undefined }));
  assert.throws(() => parseInventorySnapshot({ ...inventory, items: [{ id: 'a/b', data: {} }] }));
  assert.throws(() => parseInventorySnapshot({ ...inventory, items: [inventory.items[0], inventory.items[0]] }));
});

test('không khôi phục bản thiếu Admin', () => {
  assert.doesNotThrow(() => assertRestorableDatabase(database));
  assert.throws(() => assertRestorableDatabase({ NHANVIEN: [{ Quyen: 'Nhân viên' }] }));
  assert.throws(() => assertRestorableDatabase({ NHANVIEN: [{ Quyen: 'Admin', BiKhoa: true }] }));
});

test('số đếm mã váy không bao giờ lùi', () => {
  const merged = mergeCounters(
    [{ id: 'inventory_VAY', data: { value: 9 } }],
    [{ id: 'inventory_VAY', data: { value: 5 } }, { id: 'inventory_PK', data: { value: 2 } }],
    ['HP-PK-0007', 'HP-VAY-0003', 'ma-la'],
  );
  assert.deepEqual([...merged].sort(), [['inventory_PK', 7], ['inventory_VAY', 9]]);
});
