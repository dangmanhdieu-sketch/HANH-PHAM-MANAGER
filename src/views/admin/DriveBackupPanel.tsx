import React, { useEffect, useState } from 'react';
import { CloudUpload, Eye, RefreshCw } from 'lucide-react';
import { api, type DriveBackupFile, type DriveBackupPreview } from '../../api';

const KIND_LABEL: Record<DriveBackupFile['kind'], string> = {
  daily: 'Tự động hằng ngày',
  manual: 'Sao lưu thủ công',
  beforeRestore: 'Trước khi khôi phục',
  old: 'Kiểu cũ, không có kho váy',
};

const COUNT_LABEL: Array<[keyof DriveBackupPreview['counts'], string]> = [
  ['inventory', 'Sản phẩm trong kho'],
  ['inventoryEvents', 'Lịch sử kho'],
  ['employees', 'Nhân viên'],
  ['attendance', 'Chấm công'],
  ['payroll', 'Phiếu lương'],
  ['advances', 'Tạm ứng'],
  ['commissions', 'Hoa hồng'],
  ['contractsAndOperations', 'Hợp đồng, thu chi, công việc'],
];

const formatTime = (iso: string) => new Date(iso).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' });
const formatSize = (bytes: number) => bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
const imageNote = (missing: number) => missing ? ` Có ${missing} ảnh không lấy lại được từ thùng rác Google Drive, cần chụp lại.` : '';

const buttonClass = 'inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg font-semibold transition disabled:opacity-50 disabled:cursor-not-allowed';

export const DriveBackupPanel: React.FC<{ onRestored: () => void | Promise<void> }> = ({ onRestored }) => {
  const [files, setFiles] = useState<DriveBackupFile[] | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [opened, setOpened] = useState<DriveBackupFile | null>(null);
  const [preview, setPreview] = useState<DriveBackupPreview | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirmText, setConfirmText] = useState('');

  const run = async (label: string, work: () => Promise<void>) => {
    setBusy(label); setError(''); setNotice('');
    try { await work(); } catch (err: any) { setError(err?.message || 'Không thực hiện được. Vui lòng thử lại.'); } finally { setBusy(''); }
  };
  const loadFiles = async () => setFiles(await api.system.listDriveBackups());

  useEffect(() => { void run('Đang tải danh sách bản sao lưu...', loadFiles); }, []);

  const backupNow = () => run('Đang sao lưu lên Google Drive...', async () => {
    const created = await api.system.createDriveBackup();
    await loadFiles();
    setNotice(`Đã sao lưu xong, gồm ${created.counts.inventory ?? 0} sản phẩm trong kho và ${created.counts.inventoryEvents ?? 0} dòng lịch sử kho.`);
  });

  const open = (file: DriveBackupFile) => run('Đang mở bản sao lưu...', async () => {
    setOpened(file); setPreview(null); setSelected(new Set()); setConfirmText('');
    setPreview(await api.system.previewDriveBackup(file.id));
  });

  const restoreItems = () => run('Đang khôi phục sản phẩm đã chọn...', async () => {
    const result = await api.system.restoreDriveItems(opened!.id, [...selected]);
    setPreview(await api.system.previewDriveBackup(opened!.id));
    setSelected(new Set());
    setNotice(`Đã khôi phục ${result.restored} sản phẩm.${imageNote(result.missingImages)}`);
    await onRestored();
  });

  const restoreFull = () => run('Đang khôi phục toàn bộ dữ liệu, vui lòng không đóng trang...', async () => {
    const result = await api.system.restoreDriveFull(opened!.id, confirmText);
    setOpened(null); setPreview(null); setConfirmText('');
    await loadFiles();
    setNotice(`Đã khôi phục toàn bộ dữ liệu.${result.inventoryRestored ? '' : ' Kho váy giữ nguyên vì bản này không có kho váy.'}${imageNote(result.missingImages)} Dữ liệu trước đó được lưu ở bản “Trước khi khôi phục” mới nhất.`);
    await onRestored();
  });

  const toggle = (qrCode: string) => setSelected(current => {
    const next = new Set(current);
    if (!next.delete(qrCode)) next.add(qrCode);
    return next;
  });

  return (
    <div className="p-4 bg-[#FAF8F5] rounded-xl border border-[#E7DFD5] space-y-3 text-xs">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h3 className="font-bold text-stone-900 flex items-center gap-2"><CloudUpload className="w-4 h-4 text-[#bf954f]" />Bản sao lưu trên Google Drive</h3>
          <p className="text-stone-600 mt-1 leading-relaxed">Tự động mỗi ngày lúc 02:15, gồm kho váy, lịch sử kho và toàn bộ dữ liệu khác.</p>
        </div>
        <div className="flex gap-2">
          <button type="button" aria-label="Tải lại danh sách" disabled={!!busy} onClick={() => run('Đang tải danh sách bản sao lưu...', loadFiles)} className={`${buttonClass} bg-white border border-stone-300 text-stone-800`}><RefreshCw className="w-3.5 h-3.5" /></button>
          <button type="button" disabled={!!busy} onClick={backupNow} className={`${buttonClass} bg-stone-900 hover:bg-stone-800 text-white`}><CloudUpload className="w-3.5 h-3.5" />Sao lưu ngay</button>
        </div>
      </div>

      <div aria-live="polite" className="space-y-2">
        {busy && <p className="p-3 rounded-lg bg-white border border-stone-200 text-stone-700">{busy}</p>}
        {error && <p className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-800">{error}</p>}
        {notice && <p className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900">{notice}</p>}
      </div>

      {files?.length === 0 && <p className="text-stone-600">Chưa có bản sao lưu nào. Hãy bấm “Sao lưu ngay”.</p>}
      {!!files?.length && (
        <ul className="divide-y divide-stone-200 bg-white rounded-lg border border-stone-200 max-h-72 overflow-y-auto">
          {files.map(file => (
            <li key={file.id} className={`flex items-center justify-between gap-3 p-3 ${opened?.id === file.id ? 'bg-amber-50' : ''}`}>
              <div>
                <p className="font-semibold text-stone-900">{formatTime(file.createdTime)}</p>
                <p className="text-stone-600">{KIND_LABEL[file.kind]} · {formatSize(file.size)}</p>
              </div>
              <button type="button" disabled={!!busy} onClick={() => open(file)} className={`${buttonClass} bg-white border border-stone-300 hover:bg-stone-100 text-stone-800`}><Eye className="w-3.5 h-3.5" />Xem</button>
            </li>
          ))}
        </ul>
      )}

      {opened && preview && (
        <div className="bg-white rounded-lg border border-stone-200 p-4 space-y-4">
          <h4 className="font-bold text-sm text-stone-900">Bản sao lưu {formatTime(preview.createdAt)}</h4>
          <div className="tabular-nums">
            <div className="grid grid-cols-[1fr_5rem_4rem] gap-2 py-1 font-semibold text-stone-600"><span>Dữ liệu</span><span className="text-right">Bản này</span><span className="text-right">Hiện tại</span></div>
            {COUNT_LABEL.map(([key, label]) => (
              <div key={key} className="grid grid-cols-[1fr_5rem_4rem] gap-2 py-1.5 border-t border-stone-100"><span>{label}</span><span className="text-right">{preview.counts[key] ?? 'Không có'}</span><span className="text-right">{preview.currentCounts[key] ?? 0}</span></div>
            ))}
          </div>

          {preview.counts.inventory !== null && (
            <section className="space-y-2">
              <h5 className="font-bold text-stone-900">Lấy lại sản phẩm đã xoá</h5>
              {preview.missingItems.length === 0 ? <p className="text-stone-600">Mọi sản phẩm trong bản này đều đang có trong kho.</p> : <>
                <p className="text-stone-600">{preview.missingItems.length} sản phẩm có trong bản này nhưng không còn trong kho. Chọn sản phẩm muốn lấy lại, các sản phẩm khác giữ nguyên.</p>
                <label className="flex items-center gap-2 font-semibold"><input type="checkbox" checked={selected.size === preview.missingItems.length} onChange={e => setSelected(new Set(e.target.checked ? preview.missingItems.map(item => item.qrCode) : []))} />Chọn tất cả</label>
                <ul className="max-h-56 overflow-y-auto border border-stone-200 rounded-lg divide-y divide-stone-100">
                  {preview.missingItems.map(item => (
                    <li key={item.qrCode}><label className="flex items-center gap-3 p-2.5 cursor-pointer"><input type="checkbox" checked={selected.has(item.qrCode)} onChange={() => toggle(item.qrCode)} /><span><strong>{item.name || item.qrCode}</strong> · {[item.category, item.size && `Size ${item.size}`, item.location].filter(Boolean).join(' · ')}</span></label></li>
                  ))}
                </ul>
                <button type="button" disabled={!!busy || selected.size === 0} onClick={restoreItems} className={`${buttonClass} bg-stone-900 hover:bg-stone-800 text-white`}>Khôi phục {selected.size} sản phẩm</button>
              </>}
            </section>
          )}

          <details className="border-t border-stone-200 pt-3">
            <summary className="font-bold text-red-800 cursor-pointer">Khôi phục toàn bộ dữ liệu về bản này</summary>
            <div className="mt-2 space-y-2">
              <p className="text-stone-700 leading-relaxed">Mọi thay đổi sau {formatTime(preview.createdAt)} sẽ bị thay thế, gồm lương, chấm công, hợp đồng và thu chi{preview.counts.inventory === null ? '. Kho váy giữ nguyên vì bản này không có kho váy' : ', kho váy'}. App tự sao lưu dữ liệu hiện tại trước khi làm.</p>
              <label className="block font-semibold text-stone-900">Gõ KHOI PHUC để xác nhận
                <input value={confirmText} onChange={e => setConfirmText(e.target.value)} autoCapitalize="characters" autoComplete="off" className="mt-1 block w-full sm:w-64 px-3 py-2 border border-stone-300 rounded-lg text-base font-normal" />
              </label>
              <button type="button" disabled={!!busy || confirmText !== 'KHOI PHUC'} onClick={restoreFull} style={{ color: '#fff' }} className={`${buttonClass} bg-red-700 hover:bg-red-800`}>Khôi phục toàn bộ</button>
            </div>
          </details>
        </div>
      )}
    </div>
  );
};
