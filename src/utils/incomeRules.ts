// Bảng công việc và công thức tính tiền show / hoa hồng. Dùng chung cho form kê
// khai của nhân viên, màn hình Admin và máy chủ, nên hai bên luôn ra cùng số tiền.
// Admin chỉnh trong Lương & Hoa hồng > "Giá & công thức".
import type { LoaiKhoanThuNhap, QuyenNguoiDung } from '../types';

export type ConditionField = 'chiNhanh' | 'cuoiTuan' | 'nhom' | 'doanhThu';

export interface IncomeCondition {
  field: ConditionField;
  /** Mã chi nhánh, nhóm tài khoản, "cuoituan"/"ngaythuong", hoặc mức doanh thu tối thiểu. */
  value: string | number;
  formula: string;
}

export interface IncomeRule {
  id: string;
  kind: LoaiKhoanThuNhap;
  label: string;
  /** Giá show; công việc loại Hoa Hồng không dùng. */
  price: number;
  /** Tỷ lệ nhân viên nhận, tính theo phần trăm. */
  rate: number;
  formula: string;
  /** Xét từ trên xuống, điều kiện đúng đầu tiên thay cho công thức chung. */
  conditions: IncomeCondition[];
  min: number | null;
  max: number | null;
  active: boolean;
}

export interface IncomeRuleTable {
  version: number;
  rules: IncomeRule[];
}

export interface IncomeContext {
  chiNhanh?: string;
  /** YYYY-MM-DD */
  ngay?: string;
  nhom?: QuyenNguoiDung | string;
  doanhThu?: number;
}

export interface IncomeResult {
  amount: number;
  /** Diễn giải cách tính, VD "300.000 × 70% = 210.000đ". */
  explain: string;
}

export const BRANCH_OPTIONS = [
  { value: 'HP_DONG_XOAI', label: 'HP Đồng Xoài' },
  { value: 'HP_BINH_LONG', label: 'HP Bình Long' },
];
export const GROUP_OPTIONS = [
  { value: 'Nhân viên', label: 'Nhân viên' },
  { value: 'Freelancer', label: 'Freelancer' },
  { value: 'Sale', label: 'Sale' },
];
export const DAY_OPTIONS = [
  { value: 'cuoituan', label: 'Thứ 7, CN' },
  { value: 'ngaythuong', label: 'Thứ 2 - 6' },
];

const show = (id: string, label: string, price: number, rate = 100): IncomeRule => ({
  id, kind: 'Tiền Show', label, price, rate, formula: 'Giá × Tỷ lệ', conditions: [], min: null, max: null, active: true,
});

/** Bảng gốc, dùng khi Admin chưa từng chỉnh. */
export const DEFAULT_INCOME_RULES: ReadonlyArray<IncomeRule> = [
  show('show-mk-dam-hoi', 'MK đám hỏi, rước dâu, nhà thờ', 800000),
  show('show-mk-co-dau', 'MK cô dâu Đám cưới', 1000000),
  show('show-mk-cong-1c', 'MK chụp cổng 1c', 300000),
  show('show-mk-cong-2c', 'MK chụp cổng 2c', 500000),
  show('show-mk-tiec-tiem', 'MK tiệc tại tiệm', 300000, 70),
  show('show-mk-tiec-khach', 'MK tiệc tại nhà khách', 300000, 70),
  show('show-mk-ba-sui', 'MK bà sui', 500000, 70),
  show('show-chup-tt-le', 'Chụp TT Máy lẻ', 1200000),
  show('show-chup-tt-tang', 'Chụp TT máy Tặng', 500000),
  show('show-chup-ps-le', 'Chụp PS máy Lẻ', 2000000),
  show('show-chup-ps-kem', 'Chụp PS Kèm Máy TT', 1500000),
  show('show-quay-ps', 'Quay PS', 3500000),
  show('show-quay-tt', 'Quay TT', 2500000),
  {
    id: 'hh-hop-dong', kind: 'Hoa Hồng', label: 'Hoa hồng hợp đồng', price: 0, rate: 5,
    formula: 'Doanh thu × Tỷ lệ', conditions: [], min: null, max: null, active: true,
  },
];

const money = (n: number) => Math.round(n).toLocaleString('vi-VN');
const plain = (n: number) => n.toLocaleString('vi-VN', { maximumFractionDigits: 4 });

// ---------------------------------------------------------------------------
// Bộ đọc công thức: chỉ hiểu số, %, + − × ÷, ngoặc và các tên dưới đây.
// ---------------------------------------------------------------------------
type VarName = 'Giá' | 'Tỷ lệ' | 'Doanh thu';
type Token =
  | { type: 'num'; value: number }
  | { type: 'var'; name: VarName }
  | { type: 'op'; value: '+' | '-' | '*' | '/' | '(' | ')' | '%' };

export const FORMULA_VARIABLES: Record<LoaiKhoanThuNhap, VarName[]> = {
  'Tiền Show': ['Giá', 'Tỷ lệ'],
  'Hoa Hồng': ['Doanh thu', 'Tỷ lệ'],
};

const VARIABLE_SPELLINGS: Array<[string, VarName]> = [
  ['doanh thu', 'Doanh thu'], ['tỷ lệ', 'Tỷ lệ'], ['tỉ lệ', 'Tỷ lệ'], ['giá', 'Giá'],
];
const OPERATORS: Record<string, '+' | '-' | '*' | '/' | '(' | ')' | '%'> = {
  '+': '+', '-': '-', '−': '-', '–': '-', '*': '*', '×': '*', x: '*', X: '*', '/': '/', '÷': '/', ':': '/', '(': '(', ')': ')', '%': '%',
};
const OPERATOR_TEXT: Record<string, string> = { '+': ' + ', '-': ' − ', '*': ' × ', '/': ' ÷ ', '(': '(', ')': ')', '%': '%' };

const parseNumber = (text: string): number => {
  if (/^[1-9]\d{0,2}(\.\d{3})+(,\d+)?$/.test(text)) return Number(text.replace(/\./g, '').replace(',', '.'));
  if (/^\d+([.,]\d+)?$/.test(text)) return Number(text.replace(',', '.'));
  throw new Error(`Không đọc được số "${text}".`);
};

const tokenize = (formula: string): Token[] => {
  const source = String(formula || '').normalize('NFC');
  if (source.length > 200) throw new Error('Công thức quá dài.');
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const rest = source.slice(i);
    if (/^\s/.test(rest)) { i += 1; continue; }
    const number = /^\d[\d.,]*/.exec(rest);
    if (number) {
      tokens.push({ type: 'num', value: parseNumber(number[0]) });
      i += number[0].length;
      continue;
    }
    const lower = rest.toLowerCase();
    const variable = VARIABLE_SPELLINGS.find(([spelling]) => lower.startsWith(spelling));
    if (variable) {
      tokens.push({ type: 'var', name: variable[1] });
      i += variable[0].length;
      continue;
    }
    const operator = Object.hasOwn(OPERATORS, rest[0]) ? OPERATORS[rest[0]] : undefined;
    if (!operator) throw new Error(`Công thức có chỗ không hiểu: "${rest.slice(0, 12).trim()}".`);
    tokens.push({ type: 'op', value: operator });
    i += 1;
  }
  if (!tokens.length) throw new Error('Công thức đang để trống.');
  return tokens;
};

const evaluate = (tokens: Token[], vars: Record<VarName, number>): number => {
  let pos = 0;
  const peekOp = () => { const t = tokens[pos]; return t?.type === 'op' ? t.value : undefined; };
  const primary = (): number => {
    const token = tokens[pos];
    if (!token) throw new Error('Công thức bị thiếu ở cuối.');
    pos += 1;
    let value: number;
    if (token.type === 'num') value = token.value;
    else if (token.type === 'var') value = vars[token.name];
    else if (token.value === '(') {
      value = sum();
      if (peekOp() !== ')') throw new Error('Công thức thiếu dấu đóng ngoặc.');
      pos += 1;
    } else throw new Error('Công thức có dấu đặt sai chỗ.');
    while (peekOp() === '%') { value /= 100; pos += 1; }
    return value;
  };
  const product = (): number => {
    let value = primary();
    for (let op = peekOp(); op === '*' || op === '/'; op = peekOp()) {
      pos += 1;
      const right = primary();
      if (op === '/' && right === 0) throw new Error('Công thức chia cho 0.');
      value = op === '*' ? value * right : value / right;
    }
    return value;
  };
  const sum = (): number => {
    let value = product();
    for (let op = peekOp(); op === '+' || op === '-'; op = peekOp()) {
      pos += 1;
      const right = product();
      value = op === '+' ? value + right : value - right;
    }
    return value;
  };
  const result = sum();
  if (pos < tokens.length) throw new Error('Công thức thiếu dấu tính giữa hai phần, hoặc dư dấu ngoặc.');
  if (!Number.isFinite(result)) throw new Error('Công thức cho kết quả không hợp lệ.');
  return result;
};

const describeTokens = (tokens: Token[], rule: IncomeRule, revenue: number) =>
  tokens.map((t) => {
    if (t.type === 'num') return plain(t.value);
    if (t.type === 'op') return OPERATOR_TEXT[t.value];
    if (t.name === 'Tỷ lệ') return `${plain(rule.rate)}%`;
    return money(t.name === 'Giá' ? rule.price : revenue);
  }).join('').trim();

// ---------------------------------------------------------------------------
// Tính tiền
// ---------------------------------------------------------------------------
const isWeekend = (date?: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(date || ''));
  if (!match) return undefined;
  const day = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))).getUTCDay();
  return day === 0 || day === 6;
};

const conditionMatches = (condition: IncomeCondition, ctx: IncomeContext) => {
  switch (condition.field) {
    case 'chiNhanh': return ctx.chiNhanh === condition.value;
    case 'nhom': return ctx.nhom === condition.value;
    case 'doanhThu': return (Number(ctx.doanhThu) || 0) >= Number(condition.value);
    case 'cuoiTuan': {
      const weekend = isWeekend(ctx.ngay);
      return weekend !== undefined && weekend === (condition.value === 'cuoituan');
    }
    default: return false;
  }
};

export const describeCondition = (condition: IncomeCondition) => {
  const find = (options: Array<{ value: string; label: string }>) =>
    options.find((o) => o.value === condition.value)?.label || String(condition.value);
  switch (condition.field) {
    case 'chiNhanh': return find(BRANCH_OPTIONS);
    case 'nhom': return find(GROUP_OPTIONS);
    case 'cuoiTuan': return find(DAY_OPTIONS);
    default: return `Doanh thu từ ${money(Number(condition.value))}đ`;
  }
};

/** Tính số tiền nhân viên nhận. Ném lỗi tiếng Việt nếu công thức không ra số tiền hợp lệ. */
export const calcIncome = (rule: IncomeRule, ctx: IncomeContext): IncomeResult => {
  const condition = rule.conditions.find((c) => conditionMatches(c, ctx));
  const revenue = Math.max(0, Number(ctx.doanhThu) || 0);
  const tokens = tokenize(condition ? condition.formula : rule.formula);
  const raw = Math.round(evaluate(tokens, { 'Giá': rule.price, 'Tỷ lệ': rule.rate / 100, 'Doanh thu': revenue }));
  let amount = raw;
  let limit = '';
  if (rule.min !== null && amount < rule.min) { amount = rule.min; limit = ', lấy mức thấp nhất'; }
  if (rule.max !== null && amount > rule.max) { amount = rule.max; limit = ', lấy mức cao nhất'; }
  if (amount < 0) throw new Error(`Công thức của "${rule.label}" cho ra số tiền âm.`);
  const prefix = condition ? `${describeCondition(condition)}: ` : '';
  const steps = `${prefix}${describeTokens(tokens, rule, revenue)} = ${money(raw)}đ`;
  return { amount, explain: limit ? `${steps}${limit} ${money(amount)}đ` : steps };
};

// ---------------------------------------------------------------------------
// Ràng buộc: kiểm tra trước khi lưu
// ---------------------------------------------------------------------------
const FIELD_VALUES: Record<Exclude<ConditionField, 'doanhThu'>, string[]> = {
  chiNhanh: BRANCH_OPTIONS.map((o) => o.value),
  nhom: GROUP_OPTIONS.map((o) => o.value),
  cuoiTuan: DAY_OPTIONS.map((o) => o.value),
};

/** `strict`: phải ra tiền ở mọi mức thử; nếu không, chỉ cần ở mức cao nhất (VD chỉ tính phần vượt 10 triệu). */
const checkFormula = (rule: IncomeRule, formula: string, revenues: number[], strict = false) => {
  const tokens = tokenize(formula);
  const allowed = FORMULA_VARIABLES[rule.kind];
  for (const token of tokens) {
    if (token.type === 'var' && !allowed.includes(token.name)) {
      throw new Error(`Công thức ${rule.kind} không dùng được "${token.name}".`);
    }
  }
  if (rule.kind === 'Tiền Show' && rule.price <= 0 && tokens.some((t) => t.type === 'var' && t.name === 'Giá')) {
    throw new Error('Giá show phải lớn hơn 0.');
  }
  for (const revenue of revenues) {
    const value = evaluate(tokens, { 'Giá': rule.price, 'Tỷ lệ': rule.rate / 100, 'Doanh thu': revenue });
    const at = rule.kind === 'Hoa Hồng' ? ` khi doanh thu ${money(revenue)}đ` : '';
    if (Math.round(value) <= 0 && (strict || revenue === revenues[revenues.length - 1])) throw new Error(`Công thức cho ra ${money(value)}đ${at}, phải lớn hơn 0.`);
    if (rule.kind === 'Hoa Hồng' && value > revenue) throw new Error(`Hoa hồng ${money(value)}đ lớn hơn cả doanh thu${at}.`);
  }
};

/** Trả về các lỗi của một công việc; mảng rỗng là hợp lệ. */
export const validateRule = (rule: IncomeRule): string[] => {
  const errors: string[] = [];
  const attempt = (check: () => void, prefix = '') => {
    try { check(); } catch (err: any) { errors.push(`${prefix}${err.message}`); }
  };
  if (!rule.label) errors.push('Tên công việc đang để trống.');
  else if (rule.label.length > 120) errors.push('Tên công việc quá dài.');
  else if (rule.label.toLowerCase() === 'khác') errors.push('Tên "Khác" đã dành cho mục tự nhập.');
  else if (rule.label.includes(' - Khách:')) errors.push('Tên công việc không được chứa " - Khách:".');
  if (!(rule.rate > 0 && rule.rate <= 100)) errors.push('Tỷ lệ phải lớn hơn 0 và không quá 100%.');
  if (rule.min !== null && rule.max !== null && rule.min > rule.max) errors.push('Mức thấp nhất đang lớn hơn mức cao nhất.');

  const tiers = rule.conditions.filter((c) => c.field === 'doanhThu').map((c) => Number(c.value));
  const lowestTier = tiers.length ? Math.min(...tiers) : Infinity;
  // Công thức chung được thử ở các mức doanh thu mà nó thật sự áp dụng.
  const commonRevenues = [5_000_000, 20_000_000, 100_000_000].filter((r) => r < lowestTier);
  attempt(() => checkFormula(rule, rule.formula, commonRevenues.length ? commonRevenues : [lowestTier]));

  rule.conditions.forEach((condition, index) => {
    const prefix = `Điều kiện ${index + 1}: `;
    const earlier = rule.conditions.slice(0, index).filter((c) => c.field === condition.field);
    if (condition.field === 'doanhThu') {
      const value = Number(condition.value);
      if (rule.kind !== 'Hoa Hồng') errors.push(`${prefix}tiền show không có doanh thu.`);
      if (!Number.isFinite(value) || value <= 0) { errors.push(`${prefix}nhập mức doanh thu lớn hơn 0.`); return; }
      if (earlier.some((c) => Number(c.value) <= value)) {
        errors.push(`${prefix}không bao giờ được dùng vì điều kiện phía trên có mức thấp hơn hoặc bằng. Đưa mức cao lên trước.`);
      }
      attempt(() => checkFormula(rule, condition.formula, [value, value * 3], true), prefix);
      return;
    }
    if (!FIELD_VALUES[condition.field]?.includes(String(condition.value))) errors.push(`${prefix}chưa chọn giá trị.`);
    else if (earlier.some((c) => c.value === condition.value)) errors.push(`${prefix}bị trùng với điều kiện phía trên.`);
    attempt(() => checkFormula(rule, condition.formula, [5_000_000, 20_000_000, 100_000_000]), prefix);
  });
  return errors;
};

const cleanText = (value: unknown) => String(value ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
const cleanMoney = (value: unknown) => {
  const n = Math.round(Number(value));
  return Number.isFinite(n) && n > 0 ? n : 0;
};
const cleanLimit = (value: unknown) => cleanMoney(value) || null;

/** Lỗi theo từng công việc (theo id), gồm cả trùng tên trong cùng loại. */
export const validateRules = (rules: ReadonlyArray<IncomeRule>): Map<string, string[]> => {
  const result = new Map<string, string[]>();
  const seen = new Set<string>();
  for (const rule of rules) {
    const cleaned = { ...rule, label: cleanText(rule.label) };
    const errors = validateRule(cleaned);
    const key = `${rule.kind}|${cleaned.label.toLowerCase()}`;
    if (cleaned.label && seen.has(key)) errors.push(`Tên "${cleaned.label}" bị trùng.`);
    seen.add(key);
    if (errors.length) result.set(rule.id, errors);
  }
  return result;
};

/** Làm sạch và kiểm tra bảng do Admin gửi lên. Ném lỗi tiếng Việt nếu có công việc sai. */
export const normalizeRules = (input: unknown): IncomeRule[] => {
  if (!Array.isArray(input) || input.length > 200) throw new Error('Bảng công việc không hợp lệ.');
  const ids = new Set<string>();
  const rules = input.map((raw: any): IncomeRule => {
    const id = cleanText(raw?.id);
    if (!id || id.length > 60 || ids.has(id)) throw new Error('Bảng công việc có mã trống hoặc trùng.');
    ids.add(id);
    if (raw.kind !== 'Tiền Show' && raw.kind !== 'Hoa Hồng') throw new Error('Loại khoản không hợp lệ.');
    if (raw.conditions !== undefined && (!Array.isArray(raw.conditions) || raw.conditions.length > 20)) throw new Error('Danh sách điều kiện không hợp lệ.');
    return {
      id,
      kind: raw.kind,
      label: cleanText(raw.label),
      price: raw.kind === 'Tiền Show' ? cleanMoney(raw.price) : 0,
      rate: Number(raw.rate) || 0,
      formula: cleanText(raw.formula),
      conditions: (raw.conditions || []).map((c: any): IncomeCondition => ({
        field: c?.field,
        value: c?.field === 'doanhThu' ? cleanMoney(c.value) : cleanText(c?.value),
        formula: cleanText(c?.formula),
      })),
      min: cleanLimit(raw.min),
      max: cleanLimit(raw.max),
      active: raw.active !== false,
    };
  });
  const errors = validateRules(rules);
  for (const rule of rules) {
    const first = errors.get(rule.id)?.[0];
    if (first) throw new Error(`${rule.label || 'Công việc chưa có tên'}: ${first}`);
  }
  if (!rules.some((rule) => rule.kind === 'Tiền Show' && rule.active)) {
    throw new Error('Cần ít nhất một công việc tiền show đang dùng.');
  }
  return rules;
};

export const findRuleByLabel = (rules: ReadonlyArray<IncomeRule>, kind: LoaiKhoanThuNhap, label: string) => {
  const key = cleanText(label).toLowerCase();
  return rules.find((rule) => rule.kind === kind && rule.label.toLowerCase() === key);
};

/** Tìm công việc từ NoiDung dạng "[Tiền Show] <công việc> - Khách: <tên khách>". */
export const findShowRuleInDescription = (rules: ReadonlyArray<IncomeRule>, noiDung: string) => {
  let rest = String(noiDung || '').trim();
  const prefix = '[Tiền Show]';
  if (rest.startsWith(prefix)) rest = rest.slice(prefix.length).trim();
  const customerIdx = rest.indexOf(' - Khách:');
  return findRuleByLabel(rules, 'Tiền Show', customerIdx >= 0 ? rest.slice(0, customerIdx) : rest);
};
