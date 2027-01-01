import QRCode from 'qrcode';

/**
 * In tem QR cho kho váy trên máy in nhiệt Bluetooth (PUTY và các máy cùng loại).
 *
 * - Android (Chrome/Edge): kết nối thẳng qua Web Bluetooth và gửi ảnh tem dạng
 *   raster theo lệnh ESC/POS (máy in giấy cuộn) hoặc TSPL (máy in tem có khe hở).
 * - iPhone/iPad: Safari không hỗ trợ Web Bluetooth, nên tem được xuất thành ảnh PNG
 *   đúng khổ giấy và mở bảng Chia sẻ để gửi sang app của máy in.
 *
 * Tem được vẽ thành ảnh (canvas) nên tiếng Việt có dấu luôn in đúng, không phụ
 * thuộc bảng mã ký tự của máy in.
 */

export type LabelItem = { qrCode: string; name: string; category?: string; size?: string };
export type PrinterProtocol = 'escpos' | 'tspl';
export type LabelPreset = { id: string; label: string; widthMm: number; heightMm: number; protocol: PrinterProtocol };

export const LABEL_PRESETS: LabelPreset[] = [
  { id: 'tag40x30', label: 'Tem dán 40 × 30mm', widthMm: 40, heightMm: 30, protocol: 'escpos' },
  { id: 'tag30x20', label: 'Tem dán 30 × 20mm', widthMm: 30, heightMm: 20, protocol: 'escpos' },
];

/**
 * offsetLeftMm: dịch nội dung sang phải (âm là sang trái), áp dụng cho mọi lần in.
 * pendingShiftMm: dịch lên (âm) / xuống (dương) một lần ở lần in tới. Máy dừng giấy đúng một
 *   bước tem sau mỗi lần in, nên chỉ cần đẩy giấy bù một lần là các lần sau đều khớp.
 */
/** Cách đặt nội dung trên tem do người dùng kéo/phóng: cỡ (1 = mặc định) và dịch (mm). */
export type LabelLayout = { scale: number; dx: number; dy: number };
export const DEFAULT_LAYOUT: LabelLayout = { scale: 1, dx: 0, dy: 0 };
export type PrinterSettings = { presetId: string; protocol: PrinterProtocol; offsetLeftMm?: number; pendingShiftMm?: number; layouts?: Record<string, LabelLayout>; gapCmd?: GapCommandId; btMode?: BluetoothMode };
/** puty: gói tem riêng của PUTY (máy tự dò khe như app Puty). raw: ESC/POS thường, căn tay. */
export type BluetoothMode = 'puty' | 'raw';
export const clampLayout = (value: any): LabelLayout => ({
  scale: Math.min(1.6, Math.max(0.5, Number(value?.scale) || 1)),
  dx: Math.min(20, Math.max(-20, Number(value?.dx) || 0)),
  dy: Math.min(20, Math.max(-20, Number(value?.dy) || 0)),
});
export const layoutOf = (settings: PrinterSettings) => clampLayout(settings.layouts?.[settings.presetId] || DEFAULT_LAYOUT);
// Theo trang hỗ trợ của PUTY: giấy tem PUTY có khe 3mm; giấy kẹp sát mép phải khay.
// PT-51DC chỉ hỗ trợ ESC/POS và không có lệnh dò khe công bố, nên app đi đúng một bước
// (cao tem + 3mm) mỗi tem để không trôi dần.
const LABEL_GAP_MM = 3;
const HEAD_DOTS = 384; // đầu in 48mm của máy khổ 58mm (PT-51DC)
const clampNum = (value: unknown, min: number, max: number) => { const n = Number(value); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : 0; };
// v2: bản v1 mặc định TSPL cho tem 30×20, máy PT-51DC không hiểu và in ra chữ lạ liên tục.
const SETTINGS_KEY = 'hp.labelPrinter.v3'; // v3: tem sát mép phải, bỏ số căn cũ theo kiểu căn giữa
const DOTS_PER_MM = 8; // 203 dpi, chuẩn của máy in nhiệt PUTY

export const loadPrinterSettings = (): PrinterSettings => {
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
    const preset = LABEL_PRESETS.find(p => p.id === raw?.presetId) || LABEL_PRESETS[0];
    const protocol: PrinterProtocol = 'escpos'; // PT-51DC chỉ hỗ trợ ESC/POS
    return { presetId: preset.id, protocol, offsetLeftMm: clampNum(raw?.offsetLeftMm, -10, 10), pendingShiftMm: clampNum(raw?.pendingShiftMm, -40, 40),
      gapCmd: GAP_COMMANDS.some(c => c.id === raw?.gapCmd) ? raw.gapCmd : undefined,
      btMode: raw?.btMode === 'raw' ? 'raw' : 'puty',
      layouts: Object.fromEntries(LABEL_PRESETS.filter(p => raw?.layouts?.[p.id]).map(p => [p.id, clampLayout(raw.layouts[p.id])])) };
  } catch {
    return { presetId: LABEL_PRESETS[0].id, protocol: LABEL_PRESETS[0].protocol };
  }
};
export const savePrinterSettings = (settings: PrinterSettings) => {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* bộ nhớ trình duyệt bị chặn: bỏ qua */ }
};
export const presetOf = (settings: PrinterSettings) => LABEL_PRESETS.find(p => p.id === settings.presetId) || LABEL_PRESETS[0];

export const isIOSDevice = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const supportsBluetoothPrint = () => typeof navigator !== 'undefined' && !!(navigator as any).bluetooth && window.isSecureContext;

const loadImage = (src: string) => new Promise<HTMLImageElement>((resolve, reject) => {
  const image = new Image();
  image.onload = () => resolve(image);
  image.onerror = () => reject(new Error('Không tạo được ảnh mã QR.'));
  image.src = src;
});

const fitText = (ctx: CanvasRenderingContext2D, text: string, maxWidth: number) => {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let value = text;
  while (value.length > 1 && ctx.measureText(value + '…').width > maxWidth) value = value.slice(0, -1);
  return value + '…';
};

/** Vẽ một tem trắng đen đúng kích thước điểm in của máy (8 điểm/mm). */
export const renderLabelCanvas = async (item: LabelItem, preset: LabelPreset, layout: LabelLayout = DEFAULT_LAYOUT) => {
  const width = Math.round(preset.widthMm * DOTS_PER_MM);
  const height = Math.round(preset.heightMm * DOTS_PER_MM);
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Trình duyệt không hỗ trợ tạo ảnh tem.');
  ctx.fillStyle = '#FFFFFF'; ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#000000';
  ctx.imageSmoothingEnabled = false;
  const pad = 2 * DOTS_PER_MM;
  const meta = [item.category, item.size ? 'Size ' + item.size : ''].filter(Boolean).join(' · ');
  const landscape = width / height > 1.25;

  if (landscape) {
    // Tem ngang (30×20, 40×30, 50×30): QR trái, bên phải là mã chia 2 dòng chữ to.
    const m = DOTS_PER_MM;
    const qrSize = Math.round(Math.min(height - m * 3, width * 0.55));
    const qrUrl = await QRCode.toDataURL(item.qrCode, { width: qrSize, margin: 0, errorCorrectionLevel: 'M' });
    const qrTop = Math.round((height - qrSize) / 2);
    ctx.drawImage(await loadImage(qrUrl), m, qrTop, qrSize, qrSize);
    const x = m * 2 + qrSize;
    const textWidth = width - x - Math.round(m / 2);
    // Cỡ chữ gốc thiết kế cho tem 30×20 (cột chữ ~88 điểm, cao 160 điểm), phóng theo tem lớn hơn.
    const k = Math.max(1, Math.min(qrSize / 136, textWidth / 88));
    const px = (n: number) => Math.round(n * k);
    const [head, ...rest] = String(item.name || item.qrCode).split('-');
    const tail = rest.join('-');
    ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.font = `bold ${px(13)}px Arial, sans-serif`;
    ctx.fillText(fitText(ctx, 'HẠNH PHẠM', textWidth), x, qrTop);
    ctx.font = `bold ${px(22)}px Arial, sans-serif`;
    ctx.fillText(fitText(ctx, tail ? head : '', textWidth), x, qrTop + px(22));
    ctx.font = `bold ${px(34)}px Arial, sans-serif`;
    ctx.fillText(fitText(ctx, tail || head, textWidth), x, qrTop + px(48));
    const bottom = item.size ? 'Size ' + item.size : (k > 1.15 ? String(item.category || '') : '');
    if (bottom) {
      ctx.font = `bold ${px(15)}px Arial, sans-serif`;
      ctx.fillText(fitText(ctx, bottom, textWidth), x, qrTop + qrSize - px(15));
    }
  } else {
    // Tem dọc / giấy cuộn: chữ trên, QR giữa, mã dưới.
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.font = 'bold 18px Arial, sans-serif';
    ctx.fillText(fitText(ctx, 'HẠNH PHẠM LUXURY BRIDAL', width - pad * 2), width / 2, pad);
    const bottomBlock = meta ? 62 : 36;
    const qrSize = Math.min(width - pad * 2, height - pad * 2 - 28 - bottomBlock);
    const qrUrl = await QRCode.toDataURL(item.qrCode, { width: qrSize, margin: 0, errorCorrectionLevel: 'M' });
    const qrTop = pad + 26;
    ctx.drawImage(await loadImage(qrUrl), Math.round((width - qrSize) / 2), qrTop, qrSize, qrSize);
    ctx.font = 'bold 24px monospace';
    ctx.fillText(fitText(ctx, item.qrCode, width - pad * 2), width / 2, qrTop + qrSize + 6);
    if (meta) {
      ctx.font = '18px Arial, sans-serif';
      ctx.fillText(fitText(ctx, meta, width - pad * 2), width / 2, qrTop + qrSize + 36);
    }
  }
  const { scale, dx, dy } = clampLayout(layout);
  if (scale === 1 && !dx && !dy) return canvas;
  // Phóng/thu quanh tâm tem rồi dịch, giống hệt khung xem trước (CSS translate + scale).
  const out = document.createElement('canvas');
  out.width = width; out.height = height;
  const octx = out.getContext('2d')!;
  octx.fillStyle = '#FFFFFF'; octx.fillRect(0, 0, width, height);
  octx.imageSmoothingEnabled = false;
  octx.translate(width / 2 + dx * DOTS_PER_MM, height / 2 + dy * DOTS_PER_MM);
  octx.scale(scale, scale);
  octx.drawImage(canvas, -width / 2, -height / 2);
  return out;
};

/** Chuyển canvas thành ma trận 1 bit (1 = điểm đen), mỗi hàng đệm đủ byte. */
const toMonochrome = (canvas: HTMLCanvasElement) => {
  const ctx = canvas.getContext('2d')!;
  const { width, height } = canvas;
  const pixels = ctx.getImageData(0, 0, width, height).data;
  const bytesPerRow = Math.ceil(width / 8);
  const bits = new Uint8Array(bytesPerRow * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const luminance = pixels[i] * 0.299 + pixels[i + 1] * 0.587 + pixels[i + 2] * 0.114;
      const dark = pixels[i + 3] > 128 && luminance < 160;
      if (dark) bits[y * bytesPerRow + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  return { bits, bytesPerRow, height };
};

const concat = (parts: Uint8Array[]) => {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) { out.set(part, offset); offset += part.length; }
  return out;
};
const ascii = (text: string) => new TextEncoder().encode(text);

const feedDots = (dots: number) => {
  const parts: Uint8Array[] = [];
  for (let left = Math.round(dots); left > 0; left -= 255) parts.push(new Uint8Array([0x1b, 0x4a, Math.min(255, left)]));
  return parts;
};

/** Đặt tem sát mép phải đầu in 48mm, vì giấy được kẹp sát mép phải khay (theo hướng dẫn PUTY). */
const padToHead = (canvas: HTMLCanvasElement, offsetLeftMm = 0) => {
  if (canvas.width >= HEAD_DOTS) return canvas;
  const padded = document.createElement('canvas');
  padded.width = HEAD_DOTS; padded.height = canvas.height;
  const ctx = padded.getContext('2d')!;
  ctx.fillStyle = '#FFFFFF'; ctx.fillRect(0, 0, padded.width, padded.height);
  const x = Math.round(HEAD_DOTS - canvas.width + offsetLeftMm * DOTS_PER_MM);
  ctx.drawImage(canvas, Math.min(HEAD_DOTS - canvas.width, Math.max(0, x)), 0);
  return padded;
};

/** ESC/POS: in ảnh bằng lệnh GS v 0, chia thành dải nhỏ để máy không tràn bộ đệm. */
/**
 * Các lệnh "đẩy giấy tới đầu tem kế tiếp" có trong tài liệu ESC/POS. PUTY không công bố máy
 * PT-51DC dùng lệnh nào, nên app cho người dùng dò: mỗi lần chỉ gửi một lệnh đẩy giấy, không in,
 * không lệnh nào đổi cài đặt máy. Lệnh nào làm giấy dừng đúng khe thì app nhớ lại.
 */
export type GapCommandId = 'ff' | 'fsl' | 'gsff';
export const GAP_COMMANDS: { id: GapCommandId; label: string; bytes: Uint8Array }[] = [
  // FF: ở chế độ tem của nhiều máy ESC/POS, in xong và đẩy tới đầu tem kế tiếp.
  { id: 'ff', label: 'Lệnh 1 (FF)', bytes: new Uint8Array([0x0c]) },
  // FS ( L fn=65 (Epson): đẩy tem tới vị trí bắt đầu in.
  { id: 'fsl', label: 'Lệnh 2 (FS ( L)', bytes: new Uint8Array([0x1c, 0x28, 0x4c, 0x02, 0x00, 0x41, 0x30]) },
  // GS FF (Epson): đẩy tem tới vị trí bắt đầu in của tem kế tiếp.
  { id: 'gsff', label: 'Lệnh 3 (GS FF)', bytes: new Uint8Array([0x1d, 0x0c]) },
];
const gapBytes = (id?: GapCommandId) => GAP_COMMANDS.find(c => c.id === id)?.bytes;
const GS_FF = new Uint8Array([0x1d, 0x0c]);

export const buildEscPos = (canvas: HTMLCanvasElement, options: { leadDots?: number; trailDots?: number; roll?: boolean; gapBefore?: boolean; gapAfter?: boolean } = {}) => {
  const { bits, bytesPerRow, height } = toMonochrome(canvas);
  // ESC @ (khởi tạo), FS . (tắt chế độ chữ Hán).
  const parts: Uint8Array[] = [new Uint8Array([0x1b, 0x40, 0x1c, 0x2e])];
  if (options.gapBefore) parts.push(GS_FF);
  parts.push(...feedDots(options.leadDots || 0));
  const band = height; // một khối liền để không có vạch trắng giữa các dải
  for (let y = 0; y < height; y += band) {
    const rows = Math.min(band, height - y);
    parts.push(new Uint8Array([0x1d, 0x76, 0x30, 0x00, bytesPerRow & 0xff, bytesPerRow >> 8, rows & 0xff, rows >> 8]));
    parts.push(bits.subarray(y * bytesPerRow, (y + rows) * bytesPerRow));
  }
  if (options.roll) parts.push(new Uint8Array([0x1b, 0x64, 0x04])); // giấy cuộn: đẩy 4 dòng để xé
  else if (options.gapAfter) parts.push(GS_FF);
  else parts.push(...feedDots(options.trailDots || 0));
  return concat(parts);
};

/**
 * Gói tem PUTY: cách app Puty và bộ công cụ in chính thức của PUTY (PrintsSDK, hàm printLabelEsc)
 * gửi một tem. Máy nhận biết đây là một tem, in xong thì tự đẩy tới khe của tem kế tiếp (lệnh FF
 * cuối gói), nên không cần căn tay.
 *   17 | số hàng in (2 byte) | số hàng trắng ở đầu (2 byte) | số byte mỗi hàng | 00 |
 *   tổng số tem | tem thứ mấy | độ dài dữ liệu (4 byte) | dữ liệu | 0C
 * Dữ liệu từng hàng: 16 n <n byte> (bỏ các byte trắng cuối hàng), hàng trắng ở giữa: 15 01.
 * Hàng trắng ở đầu không gửi (máy tự chạy giấy), hàng trắng ở cuối bỏ hẳn.
 */
export const buildPutyLabel = (canvas: HTMLCanvasElement, labelCount: number, labelIndex: number) => {
  const { bits, bytesPerRow, height } = toMonochrome(canvas);
  const rowBytes = Math.min(bytesPerRow, 104); // tối đa 832 điểm mỗi hàng
  const rows: Uint8Array[] = [];
  for (let y = 0; y < height; y++) {
    const row = bits.subarray(y * bytesPerRow, y * bytesPerRow + rowBytes);
    let last = row.length - 1;
    while (last >= 0 && row[last] === 0) last--;
    rows.push(last < 0 ? new Uint8Array(0) : row.slice(0, last + 1));
  }
  let top = 0;
  while (top < height && !rows[top].length) top++;
  let bottom = height - 1;
  while (bottom > top && !rows[bottom].length) bottom--;
  const body: Uint8Array[] = [];
  if (top < height) {
    for (let y = top; y <= bottom; y++) {
      const row = rows[y];
      body.push(row.length ? concat([new Uint8Array([0x16, row.length]), row]) : new Uint8Array([0x15, 0x01]));
    }
  }
  const data = concat(body);
  const printed = top < height ? bottom - top + 1 : 0;
  const len = data.length;
  const header = new Uint8Array([
    0x17, printed & 0xff, (printed >> 8) & 0xff, top & 0xff, (top >> 8) & 0xff, rowBytes, 0,
    labelCount & 0xff, labelIndex & 0xff, len & 0xff, (len >> 8) & 0xff, (len >> 16) & 0xff, (len >>> 24) & 0xff,
  ]);
  return concat([header, data, new Uint8Array([0x0c])]);
};

/** TSPL: lệnh của máy in tem có khe hở (bit 0 = điểm đen). */
export const buildTspl = (canvas: HTMLCanvasElement, preset: LabelPreset) => {
  const { bits, bytesPerRow, height } = toMonochrome(canvas);
  const inverted = bits.map(byte => byte ^ 0xff);
  return concat([
    ascii(`SIZE ${preset.widthMm} mm,${preset.heightMm} mm\r\nGAP 2 mm,0 mm\r\nDIRECTION 1\r\nCLS\r\nBITMAP 0,0,${bytesPerRow},${height},0,`),
    inverted,
    ascii('\r\nPRINT 1,1\r\n'),
  ]);
};

// Các dịch vụ BLE phổ biến của máy in nhiệt giá rẻ (PUTY, GOOJPRT, Xprinter...).
const PRINTER_SERVICES = [
  '000018f0-0000-1000-8000-00805f9b34fb',
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
  '49535343-fe7d-4ae5-8fa9-9fafd205e455',
  '0000ff00-0000-1000-8000-00805f9b34fb',
  '0000ffe0-0000-1000-8000-00805f9b34fb',
  '0000fee7-0000-1000-8000-00805f9b34fb',
  '0000ae30-0000-1000-8000-00805f9b34fb',
  '0000ff12-0000-1000-8000-00805f9b34fb',
];

let cachedDevice: any = null;
let cancelRequested = false;
const CANCELLED = 'Đã dừng in.';

/** Dừng ngay việc gửi dữ liệu và ngắt Bluetooth để máy in thôi chạy giấy. */
export const cancelPrinting = () => {
  cancelRequested = true;
  try { cachedDevice?.gatt?.disconnect(); } catch { /* đã ngắt */ }
};
let cachedCharacteristic: any = null;
let cachedNotify: any = null;
let lastNotify: Uint8Array | null = null;

const findWritableCharacteristic = async (server: any) => {
  const services = await server.getPrimaryServices();
  for (const service of services) {
    let characteristics: any[] = [];
    try { characteristics = await service.getCharacteristics(); } catch { continue; }
    const writable = characteristics.find(c => c.properties.writeWithoutResponse) || characteristics.find(c => c.properties.write);
    if (writable) return writable;
  }
  throw new Error('Đã kết nối nhưng không tìm thấy kênh in trên máy này. Hãy gửi tên mẫu máy in cho quản trị app.');
};

const connect = async (forceChoose: boolean) => {
  const bluetooth = (navigator as any).bluetooth;
  if (!bluetooth) throw new Error('Trình duyệt này không kết nối được Bluetooth. Trên Android hãy mở app bằng Chrome; trên iPhone hãy dùng nút "Chia sẻ tem".');
  if (!forceChoose && cachedDevice && cachedCharacteristic && cachedDevice.gatt?.connected) return cachedCharacteristic;
  if (forceChoose || !cachedDevice) {
    try {
      cachedDevice = await bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: PRINTER_SERVICES });
    } catch (error: any) {
      if (error?.name === 'NotFoundError') throw new Error('Chưa chọn máy in. Hãy bật máy in PUTY, bật Bluetooth và Vị trí trên điện thoại rồi thử lại.');
      throw error;
    }
  }
  const server = await cachedDevice.gatt.connect();
  cachedCharacteristic = await findWritableCharacteristic(server);
  cachedNotify = null;
  // Kênh máy in trả lời (nếu có) để biết máy in xong tem chưa, như app Puty.
  try {
    const characteristics: any[] = await cachedCharacteristic.service.getCharacteristics();
    const notify = characteristics.find(c => c.properties.notify || c.properties.indicate);
    if (notify) {
      await notify.startNotifications();
      notify.addEventListener('characteristicvaluechanged', (event: any) => {
        const view: DataView = event.target.value;
        lastNotify = new Uint8Array(view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength));
      });
      cachedNotify = notify;
    }
  } catch { cachedNotify = null; }
  return cachedCharacteristic;
};

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

const send = async (characteristic: any, data: Uint8Array) => {
  const chunk = 180;
  const noResponse = !!characteristic.properties.writeWithoutResponse && typeof characteristic.writeValueWithoutResponse === 'function';
  for (let offset = 0; offset < data.length; offset += chunk) {
    if (cancelRequested) throw new Error(CANCELLED);
    const slice = data.slice(offset, offset + chunk);
    if (noResponse) { await characteristic.writeValueWithoutResponse(slice); await sleep(12); }
    else await characteristic.writeValue(slice);
  }
};

/**
 * Chờ máy in xong tem: hỏi trạng thái 10 06 01 như app Puty, bit 0x08 bật là in xong.
 * Máy không trả lời thì chờ theo thời gian chạy hết một tem.
 */
const waitLabelDone = async (characteristic: any, labelMm: number) => {
  const fallback = 600 + labelMm * 45;
  if (!cachedNotify) { await sleep(fallback); return; }
  const start = Date.now();
  let answered = false;
  while (Date.now() - start < 10000) {
    if (cancelRequested) throw new Error(CANCELLED);
    lastNotify = null;
    await send(characteristic, new Uint8Array([0x10, 0x06, 0x01]));
    const asked = Date.now();
    while (!lastNotify && Date.now() - asked < 1500) await sleep(50);
    const reply = lastNotify as Uint8Array | null;
    if (reply && reply.length) {
      answered = true;
      if ((reply[0] & 0x08) === 0x08) return;
    } else if (!answered) { await sleep(Math.max(0, fallback - (Date.now() - start))); return; }
    await sleep(150);
  }
};

/** Chỉ gửi một lệnh đẩy giấy tới khe (không in gì) để người dùng xem máy có dừng đúng khe không. */
export const testGapCommand = async (id: GapCommandId, chooseDevice = false) => {
  const command = gapBytes(id);
  if (!command) throw new Error('Lệnh không hợp lệ.');
  cancelRequested = false;
  const characteristic = await connect(chooseDevice);
  await send(characteristic, concat([new Uint8Array([0x1b, 0x40]), command]));
};

export const connectedPrinterName = () => (cachedDevice?.gatt?.connected ? String(cachedDevice.name || 'Máy in Bluetooth') : '');

/** In một hoặc nhiều tem qua Bluetooth. Trả về số tem đã gửi. */
export const printLabelsBluetooth = async (items: LabelItem[], settings: PrinterSettings, options: { chooseDevice?: boolean; onProgress?: (done: number, total: number) => void } = {}) => {
  if (!items.length) return 0;
  const preset = presetOf(settings);
  cancelRequested = false;
  let characteristic = await connect(!!options.chooseDevice);
  for (let index = 0; index < items.length; index++) {
    const canvas = await renderLabelCanvas(items[index], preset, layoutOf(settings));
    if (cancelRequested) throw new Error(CANCELLED);
    let data: Uint8Array;
    const putyMode = settings.btMode !== 'raw' && settings.protocol !== 'tspl';
    if (putyMode) data = concat([index === 0 ? new Uint8Array([0x1b, 0x40]) : new Uint8Array(), buildPutyLabel(padToHead(canvas, settings.offsetLeftMm), items.length, index + 1)]);
    else if (settings.protocol === 'tspl') data = buildTspl(canvas, preset);
    else if (preset.id === 'roll58') data = buildEscPos(padToHead(canvas, settings.offsetLeftMm), { roll: true });
    else {
      const padded = padToHead(canvas, settings.offsetLeftMm);
      const gap = gapBytes(settings.gapCmd);
      if (gap) {
        // Máy tự dừng ở khe: căn trước tem đầu, và sau mỗi tem đẩy tới đầu tem kế tiếp.
        data = concat([new Uint8Array([0x1b, 0x40, 0x1c, 0x2e]), index === 0 ? gap : new Uint8Array(), buildEscPos(padded).subarray(4), gap]);
      } else {
        // Mỗi tem chiếm đúng một bước (cao tem + khe hở), nên giấy luôn dừng cùng một chỗ trên tem.
        // Dịch xuống d mm: đẩy giấy d mm trước tem đầu. Dịch lên u mm: đẩy (bước - u) mm,
        // tức bỏ phần lớn một tem, chỉ một lần duy nhất.
        const pitch = Math.round((preset.heightMm + LABEL_GAP_MM) * DOTS_PER_MM);
        const shift = Math.round((settings.pendingShiftMm || 0) * DOTS_PER_MM);
        const lead = ((shift % pitch) + pitch) % pitch;
        data = buildEscPos(padded, { leadDots: index === 0 ? lead : 0, trailDots: pitch - canvas.height });
      }
    }
    try { await send(characteristic, data); }
    catch (error: any) {
      if (cancelRequested) throw new Error(CANCELLED);
      // Máy in tự ngắt kết nối khi ngủ: nối lại một lần rồi gửi lại tem này.
      cachedCharacteristic = null;
      characteristic = await connect(false);
      await send(characteristic, data);
    }
    options.onProgress?.(index + 1, items.length);
    if (putyMode) await waitLabelDone(characteristic, preset.heightMm + LABEL_GAP_MM);
    else await sleep(300);
  }
  return items.length;
};

/** Gộp các tem thành ảnh PNG (mỗi tem một ảnh) để chia sẻ sang app máy in hoặc lưu. */
export const labelFiles = async (items: LabelItem[], settings: PrinterSettings) => {
  const preset = presetOf(settings);
  const files: File[] = [];
  for (const item of items) {
    const canvas = await renderLabelCanvas(item, preset, layoutOf(settings));
    // Phóng to để app máy in co lại vẫn nét.
    const scale = canvas.width < 320 ? 4 : 2;
    const big = document.createElement('canvas');
    big.width = canvas.width * scale; big.height = canvas.height * scale;
    const ctx = big.getContext('2d')!;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(canvas, 0, 0, big.width, big.height);
    const blob = await new Promise<Blob>((resolve, reject) => big.toBlob(value => value ? resolve(value) : reject(new Error('Không xuất được ảnh tem.')), 'image/png'));
    files.push(new File([blob], 'Tem-' + item.qrCode + '.png', { type: 'image/png' }));
  }
  return files;
};

/**
 * Mở bảng Chia sẻ của điện thoại với ảnh tem (iPhone: chọn app máy in PUTY hoặc
 * "Lưu hình ảnh"). Nếu không chia sẻ được thì tải ảnh về máy.
 */
export const canShareFiles = (files: File[]) => {
  const nav = navigator as any;
  return !!(files.length && nav.share && nav.canShare && nav.canShare({ files }));
};

/**
 * Mở bảng Chia sẻ với ảnh tem đã tạo sẵn. Phải gọi ngay trong lúc bấm nút, không chờ
 * vẽ ảnh trước: Chrome chỉ cho chia sẻ khi lệnh còn gắn với cú bấm, chờ lâu là bị từ chối.
 */
export const shareFiles = async (files: File[]) => {
  try {
    await (navigator as any).share({ files });
    return 'shared' as const;
  } catch (error: any) {
    if (error?.name === 'AbortError') return 'cancelled' as const;
    throw new Error('Điện thoại không mở được bảng chia sẻ (' + (error?.name || 'lỗi') + '). Hãy mở app bằng Chrome rồi thử lại, hoặc bấm "Lưu ảnh tem".');
  }
};

export const downloadFiles = (files: File[]) => {
  for (const file of files) {
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url; link.download = file.name;
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
};
