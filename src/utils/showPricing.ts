// Bảng giá công việc show dùng chung cho form kê khai của nhân viên, màn hình
// Admin và máy chủ. Admin chỉnh bảng giá trong Setting > "Bảng giá tiền show";
// danh sách dưới đây chỉ là bảng giá mặc định khi chưa từng chỉnh.
// Khi nhân viên chọn một hạng mục có sẵn, giá được khóa theo bảng này; chỉ
// mục "Khác" mới cho phép tự nhập số tiền.
export type ShowTaskPrice = {
  label: string;
  fee: number;
  // Phần trăm tiền show nhân viên thực nhận (VD: 70 cho MK tiệc, 100 cho các mục khác).
  percent: number;
};

export const DEFAULT_SHOW_TASK_PRICES: ReadonlyArray<ShowTaskPrice> = [
  { label: 'MK đám hỏi, rước dâu, nhà thờ', fee: 800000, percent: 100 },
  { label: 'MK cô dâu Đám cưới', fee: 1000000, percent: 100 },
  { label: 'MK chụp cổng 1c', fee: 300000, percent: 100 },
  { label: 'MK chụp cổng 2c', fee: 500000, percent: 100 },
  { label: 'MK tiệc tại tiệm', fee: 300000, percent: 70 },
  { label: 'MK tiệc tại nhà khách', fee: 300000, percent: 70 },
  { label: 'MK bà sui', fee: 500000, percent: 70 },
  { label: 'Chụp TT Máy lẻ', fee: 1200000, percent: 100 },
  { label: 'Chụp TT máy Tặng', fee: 500000, percent: 100 },
  { label: 'Chụp PS máy Lẻ', fee: 2000000, percent: 100 },
  { label: 'Chụp PS Kèm Máy TT', fee: 1500000, percent: 100 },
  { label: 'Quay PS', fee: 3500000, percent: 100 },
  { label: 'Quay TT', fee: 2500000, percent: 100 },
];

// Kiểm tra và chuẩn hóa bảng giá do Admin gửi lên. Ném lỗi tiếng Việt nếu dữ liệu sai.
export const normalizeShowTaskPrices = (input: unknown): ShowTaskPrice[] => {
  if (!Array.isArray(input)) throw new Error('Bảng giá tiền show không hợp lệ.');
  const seen = new Set<string>();
  const result: ShowTaskPrice[] = [];
  for (const raw of input) {
    const item = (raw || {}) as Record<string, unknown>;
    const label = String(item.label ?? '').replace(/\s+/g, ' ').trim();
    if (!label) throw new Error('Tên công việc không được để trống.');
    if (label.length > 120) throw new Error(`Tên công việc "${label.slice(0, 30)}..." quá dài.`);
    if (label.toLowerCase() === 'khác') throw new Error('Không dùng tên "Khác" vì đã dành cho mục tự nhập.');
    const key = label.toLowerCase();
    if (seen.has(key)) throw new Error(`Công việc "${label}" bị trùng tên.`);
    seen.add(key);
    const fee = Math.round(Number(item.fee));
    if (!Number.isFinite(fee) || fee <= 0) throw new Error(`Giá của "${label}" phải lớn hơn 0.`);
    const percent = item.percent === undefined || item.percent === null || item.percent === '' ? 100 : Number(item.percent);
    if (!Number.isFinite(percent) || percent <= 0 || percent > 100) {
      throw new Error(`Tỷ lệ nhận của "${label}" phải từ 1 đến 100%.`);
    }
    result.push({ label, fee, percent });
  }
  return result;
};

export const getShowTaskPreset = (prices: ReadonlyArray<ShowTaskPrice>, label: string) => {
  const normalized = String(label || '').trim().toLowerCase();
  return prices.find((item) => item.label.toLowerCase() === normalized);
};

export const calcShowPayout = (preset: ShowTaskPrice) =>
  Math.round((preset.fee * (preset.percent ?? 100)) / 100);

// Lấy tên hạng mục từ NoiDung dạng "[Tiền Show] <hạng mục>" hoặc
// "[Tiền Show] <hạng mục> - Khách: <tên khách>".
export const findPresetInShowDescription = (prices: ReadonlyArray<ShowTaskPrice>, noiDung: string) => {
  let rest = String(noiDung || '').trim();
  const prefix = '[Tiền Show]';
  if (rest.startsWith(prefix)) rest = rest.slice(prefix.length).trim();
  const customerIdx = rest.indexOf(' - Khách:');
  const task = (customerIdx >= 0 ? rest.slice(0, customerIdx) : rest).trim();
  return getShowTaskPreset(prices, task);
};
