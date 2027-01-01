import React, { useEffect, useRef, useState } from 'react';
import { Bluetooth, Download, Share2, X } from 'lucide-react';
import {
  GAP_COMMANDS, LABEL_PRESETS, DEFAULT_LAYOUT, testGapCommand, type LabelItem, type LabelLayout, type PrinterSettings,
  canShareFiles, cancelPrinting, clampLayout, downloadFiles, labelFiles, shareFiles, connectedPrinterName, layoutOf, loadPrinterSettings, presetOf, printLabelsBluetooth,
  renderLabelCanvas, savePrinterSettings, supportsBluetoothPrint,
} from '../utils/labelPrinter';

interface Props { items: LabelItem[]; onClose: () => void; }

export const PrintLabelsModal: React.FC<Props> = ({ items, onClose }) => {
  const [settings, setSettings] = useState<PrinterSettings>(loadPrinterSettings);
  const [preview, setPreview] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [printerName, setPrinterName] = useState(connectedPrinterName());
  const [showBluetooth, setShowBluetooth] = useState(false);
  // Dò lệnh căn khe: thử lần lượt từng lệnh, người dùng xác nhận giấy có dừng đúng khe không.
  const [probeIndex, setProbeIndex] = useState<number | null>(null);
  const [probeSent, setProbeSent] = useState(false);
  const bluetooth = supportsBluetoothPrint();
  const preset = presetOf(settings);
  const layout = layoutOf(settings);
  const shift = settings.pendingShiftMm || 0;
  const left = settings.offsetLeftMm || 0;
  const putyMode = settings.btMode !== 'raw';

  useEffect(() => { savePrinterSettings(settings); }, [settings]);
  // Xem trước ảnh gốc; kéo/phóng hiển thị bằng CSS cho mượt, khi in mới vẽ lại theo đúng số đó.
  useEffect(() => {
    let active = true;
    if (!items.length) return;
    renderLabelCanvas(items[0], preset).then(canvas => { if (active) setPreview(canvas.toDataURL('image/png')); }).catch(() => { if (active) setPreview(''); });
    return () => { active = false; };
  }, [items, preset]);

  // Tạo sẵn ảnh tem (sau khi ngừng kéo/phóng 0,3 giây) để lúc bấm in mở bảng chia sẻ được ngay.
  const [files, setFiles] = useState<File[]>([]);
  const layoutKey = `${settings.presetId}|${layout.scale}|${layout.dx}|${layout.dy}`;
  useEffect(() => {
    let active = true;
    setFiles([]);
    const timer = window.setTimeout(() => {
      labelFiles(items, settings).then(result => { if (active) setFiles(result); }).catch(e => { if (active) setError(e?.message || 'Không tạo được ảnh tem.'); });
    }, 300);
    return () => { active = false; window.clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, layoutKey]);
  const shareSupported = canShareFiles(files);

  const setLayout = (next: LabelLayout) => setSettings(current => ({ ...current, layouts: { ...(current.layouts || {}), [current.presetId]: clampLayout(next) } }));

  // Kéo bằng 1 ngón để dịch, chụm/mở 2 ngón để thu nhỏ/phóng to.
  const boxRef = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ layout: LabelLayout; startDist: number; startMid: { x: number; y: number } } | null>(null);
  const snapshot = () => {
    const pts = [...pointers.current.values()];
    const mid = { x: pts.reduce((a, p) => a + p.x, 0) / pts.length, y: pts.reduce((a, p) => a + p.y, 0) / pts.length };
    const dist = pts.length > 1 ? Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) : 0;
    return { mid, dist };
  };
  const startGesture = () => { const { mid, dist } = snapshot(); gesture.current = { layout, startDist: dist, startMid: mid }; };
  const onPointerDown = (e: React.PointerEvent) => {
    if (busy) return;
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    startGesture();
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId) || !gesture.current || !boxRef.current) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const { mid, dist } = snapshot();
    const g = gesture.current;
    const mmPerPx = preset.widthMm / boxRef.current.clientWidth;
    const scale = g.startDist && dist ? g.layout.scale * (dist / g.startDist) : g.layout.scale;
    setLayout({ scale, dx: g.layout.dx + (mid.x - g.startMid.x) * mmPerPx, dy: g.layout.dy + (mid.y - g.startMid.y) * mmPerPx });
  };
  const onPointerUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size) startGesture(); else gesture.current = null;
  };

  const changePreset = (presetId: string) => {
    const next = LABEL_PRESETS.find(p => p.id === presetId) || LABEL_PRESETS[0];
    setSettings({ ...settings, presetId: next.id, protocol: next.protocol });
  };

  const share = () => {
    setError(''); setMessage('');
    if (!files.length) { setMessage('Đang tạo ảnh tem, bấm lại sau 1 giây.'); return; }
    if (!shareSupported) { setError('Trình duyệt này không chia sẻ ảnh sang app khác được. Hãy mở app Hạnh Phạm bằng Chrome, hoặc bấm "Lưu ảnh tem" rồi mở ảnh trong app Puty.'); return; }
    // Gọi chia sẻ ngay trong cú bấm, không có bước chờ nào trước đó.
    shareFiles(files)
      .then(result => { if (result === 'shared') setMessage('Đã gửi ảnh sang app được chọn. Lần sau app Puty sẽ nằm đầu danh sách chia sẻ.'); })
      .catch(e => setError(e?.message || 'Không chia sẻ được ảnh tem.'));
  };
  const save = () => {
    setError('');
    if (!files.length) { setMessage('Đang tạo ảnh tem, bấm lại sau 1 giây.'); return; }
    downloadFiles(files);
    setMessage('Đã lưu ảnh tem vào máy. Mở app Puty, vào in ảnh, chọn ảnh tem vừa lưu.');
  };

  const nudge = (dx: number, dy: number) => setSettings(current => ({
    ...current,
    offsetLeftMm: Math.min(10, Math.max(-10, (current.offsetLeftMm || 0) + dx)),
    pendingShiftMm: Math.min(40, Math.max(-40, (current.pendingShiftMm || 0) + dy)),
  }));

  const gapCommand = GAP_COMMANDS.find(c => c.id === settings.gapCmd);
  const sendProbe = async (index: number) => {
    setBusy(true); setError(''); setMessage(`Đang gửi ${GAP_COMMANDS[index].label}...`);
    setProbeIndex(index); setProbeSent(false);
    try {
      await testGapCommand(GAP_COMMANDS[index].id);
      setPrinterName(connectedPrinterName());
      setProbeSent(true);
      setMessage('Xem máy in: giấy có chạy rồi dừng ngay tại khe giữa hai tem không?');
    } catch (e: any) { setMessage(''); setError(e?.message || 'Không gửi được lệnh.'); }
    finally { setBusy(false); }
  };
  const answerProbe = (ok: boolean) => {
    if (probeIndex === null) return;
    if (ok) {
      setSettings(current => ({ ...current, gapCmd: GAP_COMMANDS[probeIndex].id, pendingShiftMm: 0 }));
      setProbeIndex(null); setProbeSent(false);
      setMessage(`Đã nhớ ${GAP_COMMANDS[probeIndex].label}. Từ giờ app tự căn khe khi in qua Bluetooth. Bấm in thử 1 tem.`);
      return;
    }
    const next = probeIndex + 1;
    if (next >= GAP_COMMANDS.length) {
      setProbeIndex(null); setProbeSent(false);
      setMessage('Máy không nhận lệnh căn khe nào trong 3 lệnh đã biết. In Bluetooth vẫn dùng được, căn bằng mũi tên; hoặc in qua app Puty để tự căn.');
      return;
    }
    void sendProbe(next);
  };

  const printBluetooth = async (chooseDevice: boolean, onlyFirst = false) => {
    setBusy(true); setError(''); setMessage('Đang kết nối máy in...');
    try {
      const count = await printLabelsBluetooth(onlyFirst ? items.slice(0, 1) : items, settings, {
        chooseDevice,
        onProgress: (done, total) => setMessage(`Đang in tem ${done}/${total}...`),
      });
      setPrinterName(connectedPrinterName());
      if (shift) setSettings(current => ({ ...current, pendingShiftMm: 0 }));
      setMessage(`Đã gửi ${count} tem tới máy in.`);
    } catch (e: any) {
      setMessage('');
      setError(e?.message || 'Không in được qua Bluetooth.');
    } finally { setBusy(false); }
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

        <p className="text-xs font-semibold text-stone-600">Khổ giấy</p>
        <div className="mt-1 grid grid-cols-2 gap-2">
          {LABEL_PRESETS.map(p => <button key={p.id} type="button" disabled={busy} onClick={() => changePreset(p.id)} className={`rounded-lg border p-3 text-sm font-bold disabled:opacity-50 ${p.id === settings.presetId ? 'border-[#A97D3E] bg-amber-50 text-[#805B2B]' : 'border-stone-200 text-stone-700'}`}>{p.widthMm} × {p.heightMm}mm</button>)}
        </div>

        {preview && <div className="mt-3 rounded-xl bg-stone-100 p-4">
          <div ref={boxRef} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
            className="relative mx-auto w-full max-w-[300px] cursor-grab touch-none select-none overflow-hidden rounded-lg border-2 border-dashed border-stone-400 bg-white"
            style={{ aspectRatio: `${preset.widthMm} / ${preset.heightMm}` }}>
            <img src={preview} alt="Xem trước tem" draggable={false} className="pointer-events-none absolute inset-0 h-full w-full"
              style={{ imageRendering: 'pixelated', transform: `translate(${(layout.dx / preset.widthMm) * 100}%, ${(layout.dy / preset.heightMm) * 100}%) scale(${layout.scale})` }} />
          </div>
          <p className="mt-2 text-center text-[11px] text-stone-500">Kéo để dịch nội dung, chụm hoặc mở 2 ngón để thu nhỏ, phóng to. Khung nét đứt là mép tem.</p>
          <div className="mt-2 flex items-center gap-2">
            <span className="text-xs text-stone-500">Cỡ</span>
            <input type="range" min={50} max={160} step={1} value={Math.round(layout.scale * 100)} disabled={busy} onChange={e => setLayout({ ...layout, scale: Number(e.target.value) / 100 })} className="flex-1" />
            <span className="w-10 text-right text-xs font-semibold">{Math.round(layout.scale * 100)}%</span>
            <button type="button" disabled={busy} onClick={() => setLayout(DEFAULT_LAYOUT)} className="rounded-lg border px-2 py-1 text-xs text-stone-600 disabled:opacity-50">Mặc định</button>
          </div>
        </div>}

        {bluetooth && <div className="mt-4 space-y-2">
          <button type="button" disabled={busy} onClick={() => void printBluetooth(false, items.length > 1)} className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#805B2B] px-3 py-3 text-sm font-bold text-white disabled:opacity-50">
            <Bluetooth size={16} /> {items.length > 1 ? 'In thử 1 tem qua Bluetooth' : printerName ? `In qua ${printerName}` : 'In thẳng qua Bluetooth'}
          </button>
          {items.length > 1 && <button type="button" disabled={busy} onClick={() => void printBluetooth(false)} className="w-full rounded-lg border border-[#805B2B] px-3 py-2 text-sm font-bold text-[#805B2B] disabled:opacity-50">In cả {items.length} tem qua Bluetooth</button>}
          {busy && <button type="button" onClick={() => cancelPrinting()} className="w-full rounded-lg bg-rose-600 px-3 py-3 text-sm font-bold text-white">Dừng in</button>}
          <p className="text-[11px] text-stone-500">{putyMode ? 'Gửi tem theo cách của app Puty: máy tự tìm khe, in xong tự dừng đúng đầu tem kế tiếp.' : 'Đang dùng cách in cũ (căn tay).'} Lần đầu chọn máy PUTY trong danh sách hiện ra.</p>
        </div>}

        <button type="button" disabled={busy || !files.length} onClick={share} className={`mt-4 inline-flex w-full items-center justify-center gap-2 rounded-lg px-3 py-3 text-sm font-bold disabled:opacity-50 ${bluetooth ? 'border border-stone-300 text-stone-700' : 'bg-stone-900 text-white'}`}>
          <Share2 size={16} /> {files.length ? 'In bằng app Puty (tự căn tem)' : 'Đang tạo ảnh tem...'}
        </button>
        <button type="button" disabled={busy || !files.length} onClick={save} className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold text-stone-600 disabled:opacity-50">
          <Download size={14} /> Lưu ảnh tem vào máy
        </button>
        <div className="mt-2 space-y-1 text-xs text-stone-500">
          <p>1. Bấm nút "In bằng app Puty", bảng chia sẻ hiện ra, chọn app <b>Puty</b>. App web không mở thẳng app Puty được, nhưng từ lần sau Puty sẽ nằm đầu danh sách.</p>
          <p>2. Trong app Puty chọn khổ {preset.widthMm} × {preset.heightMm}mm. Ảnh tem đã đúng tỉ lệ nên chỉ cần bấm in.</p>
          {items.length > 1 && <p>Sẽ tạo {items.length} ảnh tem, mỗi sản phẩm một ảnh.</p>}
        </div>

        {message && <p className="mt-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}
        {error && <p className="mt-3 rounded-lg bg-rose-50 p-3 text-sm font-semibold text-rose-700">{error}</p>}

        {bluetooth && <div className="mt-4 border-t pt-3">
          <button type="button" onClick={() => setShowBluetooth(v => !v)} className="text-xs font-semibold text-stone-500 underline">
            {showBluetooth ? 'Ẩn' : 'Hiện'} chỉnh in Bluetooth
          </button>
          {showBluetooth && <div className="mt-3 space-y-2">
            <p className="text-xs font-semibold text-stone-600">Lệch ngang thì bấm mũi tên ngược hướng lệch, mỗi lần 1mm. {left ? `Đang dịch ${left > 0 ? 'phải' : 'trái'} ${Math.abs(left)}mm.` : 'Đang sát mép phải.'}</p>
            <div className="grid grid-cols-3 gap-2">
              <button type="button" disabled={busy} onClick={() => nudge(-1, 0)} className="rounded-lg border px-2 py-2 text-sm font-bold disabled:opacity-50">◀ Trái</button>
              <button type="button" disabled={busy} onClick={() => setSettings({ ...settings, offsetLeftMm: 0 })} className="rounded-lg border px-2 py-2 text-xs text-stone-500 disabled:opacity-50">Mặc định</button>
              <button type="button" disabled={busy} onClick={() => nudge(1, 0)} className="rounded-lg border px-2 py-2 text-sm font-bold disabled:opacity-50">Phải ▶</button>
            </div>
            <button type="button" disabled={busy} onClick={() => setSettings({ ...settings, btMode: putyMode ? 'raw' : 'puty' })} className="w-full rounded-lg border px-3 py-2 text-xs text-stone-600 disabled:opacity-50">
              {putyMode ? 'Máy không nhận? Dùng cách in cũ (căn tay)' : 'Quay lại cách in tự căn khe (như app Puty)'}
            </button>
            {!putyMode && <>
            <div className="rounded-lg border border-[#E7DFD5] p-3">
              <p className="text-xs font-bold text-stone-700">Tự căn khe tem: {gapCommand ? <span className="text-emerald-700">đang dùng {gapCommand.label}</span> : <span className="text-stone-500">chưa dò</span>}</p>
              {probeIndex === null
                ? <>
                    <p className="mt-1 text-[11px] text-stone-500">Kẹp giấy sát mép phải, bật máy. Bấm nút dưới: app gửi lệnh đẩy giấy (không in gì), anh/chị nhìn máy rồi bấm Đúng hoặc Không. Mỗi lần thử tốn nhiều nhất 1 tem trắng.</p>
                    <button type="button" disabled={busy} onClick={() => void sendProbe(0)} className="mt-2 w-full rounded-lg bg-stone-900 px-3 py-2 text-sm font-bold text-white disabled:opacity-50">{gapCommand ? 'Dò lại lệnh căn khe' : 'Dò lệnh căn khe'}</button>
                    {gapCommand && <button type="button" disabled={busy} onClick={() => setSettings({ ...settings, gapCmd: undefined })} className="mt-2 w-full rounded-lg border px-3 py-2 text-xs text-stone-600 disabled:opacity-50">Tắt tự căn khe, căn bằng mũi tên</button>}
                  </>
                : <>
                    <p className="mt-1 text-[11px] text-stone-600">Đang thử {GAP_COMMANDS[probeIndex].label} ({probeIndex + 1}/{GAP_COMMANDS.length}). Giấy có chạy rồi <b>dừng ngay tại khe</b> giữa hai tem không?</p>
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <button type="button" disabled={busy || !probeSent} onClick={() => answerProbe(true)} className="rounded-lg bg-emerald-600 px-3 py-2 text-sm font-bold text-white disabled:opacity-50">Đúng, dừng ở khe</button>
                      <button type="button" disabled={busy || !probeSent} onClick={() => answerProbe(false)} className="rounded-lg border border-rose-300 px-3 py-2 text-sm font-bold text-rose-700 disabled:opacity-50">Không</button>
                    </div>
                    <button type="button" disabled={busy || !probeSent} onClick={() => void sendProbe(probeIndex)} className="mt-2 w-full rounded-lg border px-3 py-2 text-xs text-stone-600 disabled:opacity-50">Gửi lại lệnh này để xem lần nữa</button>
                  </>}
            </div>
            {!gapCommand && <p className="text-[11px] text-stone-500">Chưa dò được lệnh thì căn tay: chọn Auto Calibration trên máy, lệch thì bấm mũi tên ngược hướng lệch, mỗi lần 1mm.</p>}
            {!gapCommand && <div className="grid grid-cols-3 gap-2">
              <span />
              <button type="button" disabled={busy} onClick={() => nudge(0, -1)} className="rounded-lg border px-2 py-2 text-sm font-bold disabled:opacity-50">▲ Lên</button>
              <span />
              <button type="button" disabled={busy} onClick={() => nudge(-1, 0)} className="rounded-lg border px-2 py-2 text-sm font-bold disabled:opacity-50">◀ Trái</button>
              <button type="button" disabled={busy} onClick={() => setSettings({ ...settings, pendingShiftMm: 0, offsetLeftMm: 0 })} className="rounded-lg border px-2 py-2 text-xs text-stone-500 disabled:opacity-50">Mặc định</button>
              <button type="button" disabled={busy} onClick={() => nudge(1, 0)} className="rounded-lg border px-2 py-2 text-sm font-bold disabled:opacity-50">Phải ▶</button>
              <span />
              <button type="button" disabled={busy} onClick={() => nudge(0, 1)} className="rounded-lg border px-2 py-2 text-sm font-bold disabled:opacity-50">▼ Xuống</button>
              <span />
            </div>}
            <p className="text-[11px] text-stone-500">
              {shift < 0 ? `Lần in tới dịch lên ${-shift}mm (chỉ một lần).` : shift > 0 ? `Lần in tới dịch xuống ${shift}mm (chỉ một lần).` : 'Dọc: giữ nguyên.'}
              {' '}{left ? `Ngang: dịch ${left > 0 ? 'phải' : 'trái'} ${Math.abs(left)}mm.` : 'Ngang: sát mép phải.'}
            </p>
            </>}
            {printerName && <button type="button" disabled={busy} onClick={() => void printBluetooth(true, true)} className="w-full rounded-lg border px-3 py-2 text-xs font-semibold text-stone-600 disabled:opacity-50">Chọn máy in khác</button>}
          </div>}
        </div>}
      </div>
    </div>
  );
};
