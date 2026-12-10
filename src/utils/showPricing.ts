// Bảng giá công việc show dùng chung cho form kê khai của nhân viên và máy chủ.
// Khi nhân viên chọn một hạng mục có sẵn, giá được khóa theo bảng này; chỉ
// mục "Khác" mới cho phép tự nhập số tiền.
export const SHOW_TASK_PRICES: ReadonlyArray<{ label: string; fee: number }> = [
  { label: 'MK đám hỏi, rước dâu, nhà thờ', fee: 800000 },
  { label: 'MK cô dâu Đám cưới', fee: 1000000 },
  { label: 'MK chụp cổng 1c', fee: 300000 },
  { label: 'MK chụp cổng 2c', fee: 500000 },
  { label: 'MK tiệc tại tiệm', fee: 300000 },
  { label: 'MK tiệc tại nhà khách', fee: 300000 },
  { label: 'MK bà sui', fee: 500000 },
  { label: 'Chụp TT Máy lẻ', fee: 1200000 },
  { label: 'Chụp TT máy Tặng', fee: 500000 },
  { label: 'Chụp PS máy Lẻ', fee: 2000000 },
  { label: 'Chụp PS Kèm Máy TT', fee: 1500000 },
  { label: 'Quay PS', fee: 3500000 },
  { label: 'Quay TT', fee: 2500000 },
];

// Ba hạng mục này chỉ nhận 70% mức tiền show.
export const SHOW_70_PERCENT_TASKS: ReadonlyArray<string> = ['MK tiệc tại tiệm', 'MK tiệc tại nhà khách', 'MK bà sui'];

export const getShowTaskPreset = (label: string) => {
  const normalized = String(label || '').trim().toLowerCase();
  return SHOW_TASK_PRICES.find((item) => item.label.toLowerCase() === normalized);
};

export const calcShowPayout = (label: string, fee: number) =>
  Math.round(fee * (SHOW_70_PERCENT_TASKS.includes(label) ? 0.7 : 1));

// Lấy tên hạng mục từ NoiDung dạng "[Tiền Show] <hạng mục>" hoặc
// "[Tiền Show] <hạng mục> - Khách: <tên khách>".
export const findPresetInShowDescription = (noiDung: string) => {
  let rest = String(noiDung || '').trim();
  const prefix = '[Tiền Show]';
  if (rest.startsWith(prefix)) rest = rest.slice(prefix.length).trim();
  const customerIdx = rest.indexOf(' - Khách:');
  const task = (customerIdx >= 0 ? rest.slice(0, customerIdx) : rest).trim();
  return getShowTaskPreset(task);
};
