import React, { useEffect, useState } from 'react';
import { Bluetooth, Printer, Share2, X } from 'lucide-react';
import {
  LABEL_PRESETS, type LabelItem, type PrinterProtocol, type PrinterSettings,
  cancelPrinting, connectedPrinterName, isIOSDevice, loadPrinterSettings, presetOf, printLabelsBluetooth,
  renderLabelCanvas, savePrinterSettings, shareLabels, supportsBluetoothPrint,
} from '../utils/labelPrinter';

interface Props { items: LabelItem[]; onClose: () => void; }

export const PrintLabelsModal: React.FC<Props> = ({ items, onClose }) => {
  const [settings, setSettings] = useState<PrinterSettings>(loadPrinterSettings);
  const [preview, setPreview] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [printerName, setPrinterName] = useState(connectedPrinterName());
  const bluetooth = supportsBluetoothPrint();
  const ios = isIOSDevice();
  const preset = presetOf(settings);

  useEffect(() => { savePrinterSettings(settings); }, [settings]);
  useEffect(() => {
    let active = true;
    if (!items.length) return;
    renderLabelCanvas(items[0], preset).then(canvas => { if (active) setPreview(canvas.toDataURL('image/png')); }).catch(() => { if (active) setPreview(''); });
    return () => { active = false; };
  }, [items, preset]);

  const shift = settings.pendingShiftMm || 0;
  const left = settings.offsetLeftMm || 0;
  const nudge = (dx: number, dy: number) => setSettings(current => ({
    ...current,
    offsetLeftMm: Math.min(10, Math.max(-10, (current.offsetLeftMm || 0) + dx)),
    pendingShiftMm: Math.min(40, Math.max(-40, (current.pendingShiftMm || 0) + dy)),
  }));

  const changePreset = (presetId: string) => {
    const next = LABEL_PRESETS.find(p => p.id === presetId) || LABEL_PRESETS[0];
    setSettings({ ...settings, presetId: next.id, protocol: next.protocol });
  };

  const printBluetooth = async (chooseDevice: boolean, onlyFirst = false) => {
    setBusy(true); setError(''); setMessage('Đang kết nối máy in...');
    try {
      const count = await printLabelsBluetooth(onlyFirst ? items.slice(0, 1) : items, settings, {
        chooseDevice,
        onProgress: (done, total) => setMessage(`Đang in tem ${done}/${total}...`),
      });
      setPrinterName(connectedPrinterName());
      // Độ dịch dọc chỉ dùng một lần: giấy đã được đẩy tới chỗ mới.
      if (shift) setSettings(current => ({ ...current, pendingShiftMm: 0 }));
      setMessage(`Đã gửi ${count} tem tới máy in. Nếu máy in ra chữ lạ, bấm "Dừng in" hoặc tắt máy in, đổi "Kiểu lệnh máy in" rồi in thử 1 tem.`);
    } catch (e: any) {
      setMessage('');
      setError(e?.message || 'Không in được qua Bluetooth.');
    } finally { setBusy(false); }
  };

  const share = async () => {
    setBusy(true); setError(''); setMessage('');
    try {
      const result = await shareLabels(items, settings);
      if (result === 'shared') setMessage('Đã mở bảng Chia sẻ. Chọn app máy in PUTY để in, hoặc "Lưu hình ảnh" rồi mở ảnh trong app PUTY.');
      else if (result === 'downloaded') setMessage('Đã tải ảnh tem về máy. Mở ảnh trong app máy in PUTY để in.');
    } catch (e: any) { setError(e?.message || 'Không tạo được ảnh tem.'); }
    finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 z-[170] flex items-center justify-center bg-black/60 p-3" onClick={() => !busy && onClose()}>
      <div onClick={e => e.stopPropagation()} className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-[#a97d3e]">In tem QR</p>
            <h2 className="text-lg font-bold">{items.length === 1 ? items[0].qrCode : `${items.length} sản phẩm`}</h2>
          </div>
          <button type="button" disabled={busy} onClick={onClose}><X /></button>
        </div>

        {preview && <div className="mb-3 flex justify-center rounded-xl bg-stone-100 p-3">
          <div className="relative w-full max-w-[260px] overflow-hidden rounded-lg border-2 border-dashed border-stone-400 bg-white" style={{ aspectRatio: `${preset.widthMm} / ${preset.heightMm}` }}>
            <img src={preview} alt="Xem trước tem" className="absolute inset-0 h-full w-full transition-transform" style={{ imageRendering: 'pixelated', transform: `translate(${(left / preset.widthMm) * 100}%, ${(shift / preset.heightMm) * 100}%)` }} />
          </div>
        </div>}

        <label className="block text-xs font-semibold text-stone-600">Khổ giấy
          <select value={settings.presetId} onChange={e => changePreset(e.target.value)} className="mt-1 w-full rounded-lg border p-3 text-sm">
            {LABEL_PRESETS.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </label>
        {bluetooth && <label className="mt-3 block text-xs font-semibold text-stone-600">Kiểu lệnh máy in
          <select value={settings.protocol} onChange={e => setSettings({ ...settings, protocol: e.target.value as PrinterProtocol })} className="mt-1 w-full rounded-lg border p-3 text-sm">
            <option value="escpos">ESC/POS (PUTY PT-51DC, máy in hóa đơn)</option>
            <option value="tspl">TSPL (một số máy in tem khác)</option>
          </select>
        </label>}
        {bluetooth && settings.protocol === 'escpos' && preset.id !== 'roll58' && <div className="mt-3 rounded-xl border border-[#E7DFD5] p-3">
          <p className="text-xs font-bold text-stone-700">Căn tem</p>
          <label className="mt-2 flex items-start gap-2 text-xs text-stone-600">
            <input type="checkbox" checked={!!settings.autoGap} onChange={e => setSettings({ ...settings, autoGap: e.target.checked })} className="mt-0.5" />
            <span><b>Máy tự dò khe tem.</b> Bật lên rồi bấm "In thử 1 tem": nếu tem in vừa khít thì giữ nguyên, không phải căn nữa. Nếu máy chạy lố hoặc in lệch thì tắt đi và căn bằng các nút mũi tên bên dưới.</span>
          </label>
          {!settings.autoGap && <>
            <p className="mt-3 text-xs text-stone-600">Lần in vừa rồi, chữ bị lệch hướng nào thì bấm mũi tên <b>ngược lại</b>. Mỗi lần bấm là 1mm, khung xem trước ở trên dịch theo.</p>
            <div className="mt-2 grid grid-cols-3 gap-2">
              <span />
              <button type="button" disabled={busy} onClick={() => nudge(0, -1)} className="rounded-lg border px-2 py-2 text-sm font-bold disabled:opacity-50">▲ Lên</button>
              <span />
              <button type="button" disabled={busy} onClick={() => nudge(-1, 0)} className="rounded-lg border px-2 py-2 text-sm font-bold disabled:opacity-50">◀ Trái</button>
              <button type="button" disabled={busy} onClick={() => setSettings({ ...settings, pendingShiftMm: 0, offsetLeftMm: 0 })} className="rounded-lg border px-2 py-2 text-xs text-stone-500 disabled:opacity-50">Về giữa</button>
              <button type="button" disabled={busy} onClick={() => nudge(1, 0)} className="rounded-lg border px-2 py-2 text-sm font-bold disabled:opacity-50">Phải ▶</button>
              <span />
              <button type="button" disabled={busy} onClick={() => nudge(0, 1)} className="rounded-lg border px-2 py-2 text-sm font-bold disabled:opacity-50">▼ Xuống</button>
              <span />
            </div>
            <p className="mt-2 text-[11px] text-stone-500">
              {shift < 0 ? `Lần in tới dịch lên ${-shift}mm (máy bỏ trống 1 tem để căn, chỉ một lần).` : shift > 0 ? `Lần in tới dịch xuống ${shift}mm (chỉ một lần).` : 'Dọc: giữ nguyên.'}
              {' '}{left ? `Ngang: dịch ${left > 0 ? 'phải' : 'trái'} ${Math.abs(left)}mm, áp dụng cho mọi lần in.` : 'Ngang: giữa đầu in.'}
            </p>
          </>}
        </div>}

        <div className="mt-4 space-y-2">
          {bluetooth && <>
            <button type="button" disabled={busy} onClick={() => void printBluetooth(false)} className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-stone-900 px-3 py-3 text-sm font-bold text-white disabled:opacity-50">
              <Bluetooth size={16} /> {printerName ? `In ngay qua ${printerName}` : 'Kết nối máy in PUTY & in'}
            </button>
            {items.length > 1 && <button type="button" disabled={busy} onClick={() => void printBluetooth(false, true)} className="w-full rounded-lg border px-3 py-2 text-xs font-semibold text-stone-600 disabled:opacity-50">In thử 1 tem để căn chỉnh</button>}
            {busy && <button type="button" onClick={() => cancelPrinting()} className="w-full rounded-lg bg-rose-600 px-3 py-3 text-sm font-bold text-white">Dừng in</button>}
            {printerName && <button type="button" disabled={busy} onClick={() => void printBluetooth(true)} className="w-full rounded-lg border px-3 py-2 text-xs font-semibold text-stone-600 disabled:opacity-50">Chọn máy in khác</button>}
          </>}
          <button type="button" disabled={busy} onClick={() => void share()} className={`inline-flex w-full items-center justify-center gap-2 rounded-lg px-3 py-3 text-sm font-bold disabled:opacity-50 ${bluetooth ? 'border border-[#c5a059] bg-[#FBF7F0] text-[#7a5a28]' : 'bg-stone-900 text-white'}`}>
            {ios ? <Share2 size={16} /> : <Printer size={16} />} {ios ? 'Chia sẻ tem (lưu ảnh để in bằng app Puty)' : 'Lưu ảnh tem (in bằng app PUTY)'}
          </button>
        </div>

        {message && <p className="mt-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}
        {error && <p className="mt-3 rounded-lg bg-rose-50 p-3 text-sm font-semibold text-rose-700">{error}</p>}

        <div className="mt-4 space-y-1 text-xs text-stone-500">
          {bluetooth
            ? <p>Lần đầu: bật máy in PUTY, bật Bluetooth và Vị trí trên điện thoại, bấm nút đen rồi chọn tên máy in trong danh sách. Không cần ghép đôi trong Cài đặt trước.</p>
            : ios
              ? <>
                  <p className="font-semibold text-stone-700">Cách in trên iPhone (iPhone không cho web nối Bluetooth trực tiếp):</p>
                  <p>1. Cài app <a href="https://apps.apple.com/app/id1301128796" target="_blank" rel="noreferrer" className="font-semibold text-[#7a5a28] underline">Puty Printer</a>, mở app và kết nối máy PT-51DC ngay trong app (không ghép đôi trong Cài đặt iPhone).</p>
                  <p>2. Trong app, đặt khổ giấy {preset.widthMm} × {preset.heightMm}mm.</p>
                  <p>3. Quay lại đây bấm "Chia sẻ tem", chọn "Lưu hình ảnh" (hoặc chọn thẳng app Puty nếu có).</p>
                  <p>4. Trong app Puty chọn in ảnh, chọn ảnh tem vừa lưu, kéo ảnh vừa khung rồi in.</p>
                </>
              : <p>Trình duyệt này không hỗ trợ Bluetooth. Trên Android hãy mở app bằng Chrome để in thẳng; hoặc lưu ảnh tem rồi in bằng app PUTY.</p>}
          {items.length > 1 && <p>Sẽ in {items.length} tem liên tiếp, mỗi sản phẩm một tem.</p>}
        </div>
      </div>
    </div>
  );
};
