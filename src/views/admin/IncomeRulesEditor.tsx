import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, Copy, Plus, Trash2 } from 'lucide-react';
import type { LoaiKhoanThuNhap } from '../../types';
import { api } from '../../api';
import { MoneyInput } from '../../components/MoneyInput';
import { formatMoney } from '../../utils/format';
import { todayKey } from '../../utils/month';
import {
  BRANCH_OPTIONS,
  DAY_OPTIONS,
  DEFAULT_INCOME_RULES,
  FORMULA_VARIABLES,
  GROUP_OPTIONS,
  calcIncome,
  validateRules,
  type ConditionField,
  type IncomeCondition,
  type IncomeContext,
  type IncomeRule,
} from '../../utils/incomeRules';

const PRIMARY = 'rounded-xl bg-stone-900 px-4 py-2.5 text-xs font-bold text-white transition hover:bg-stone-800 disabled:opacity-50';
const SECONDARY = 'rounded-xl border border-[#E7DFD5] bg-white px-4 py-2.5 text-xs font-semibold text-stone-700 transition hover:bg-[#FAF8F5] disabled:opacity-50';
const FIELD = 'w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm';
const LABEL = 'mb-1 block text-xs font-semibold text-stone-600';
const ICON = 'rounded-lg p-2 text-stone-500 transition hover:bg-stone-100 disabled:opacity-30';

type Draft = { version: number; saved: IncomeRule[]; rules: IncomeRule[] };
// Giữ phần đang sửa khi Admin chuyển sang tab khác rồi quay lại.
let keptDraft: Draft | null = null;

const newId = () => `cv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
const firstValue: Record<ConditionField, string | number> = {
  chiNhanh: BRANCH_OPTIONS[0].value, cuoiTuan: DAY_OPTIONS[0].value, nhom: GROUP_OPTIONS[1].value, doanhThu: 30_000_000,
};
const FIELD_LABELS: Record<ConditionField, string> = {
  doanhThu: 'Doanh thu từ', cuoiTuan: 'Ngày làm', chiNhanh: 'Chi nhánh', nhom: 'Nhóm tài khoản',
};
const FIELD_OPTIONS = { chiNhanh: BRANCH_OPTIONS, cuoiTuan: DAY_OPTIONS, nhom: GROUP_OPTIONS };

export const IncomeRulesEditor: React.FC = () => {
  const [draft, setDraftState] = useState<Draft | null>(keptDraft);
  const [kind, setKind] = useState<LoaiKhoanThuNhap>('Tiền Show');
  const [openId, setOpenId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const setDraft = useCallback((next: Draft | null) => { keptDraft = next; setDraftState(next); }, []);
  const load = useCallback(async () => {
    try {
      const table = await api.system.getIncomeRules();
      setDraft({ version: table.version, saved: table.rules, rules: table.rules });
    } catch (err: any) {
      setMessage({ ok: false, text: err?.message || 'Không tải được bảng giá.' });
    }
  }, [setDraft]);

  // Có phần đang sửa dở thì giữ nguyên, không thì luôn lấy bản mới nhất.
  useEffect(() => {
    if (!keptDraft || JSON.stringify(keptDraft.rules) === JSON.stringify(keptDraft.saved)) void load();
  }, [load]);

  const rules = draft?.rules;
  const errors = useMemo(() => validateRules(rules || []), [rules]);
  const savedById = useMemo(() => new Map((draft?.saved || []).map((rule) => [rule.id, JSON.stringify(rule)])), [draft?.saved]);

  if (!draft || !rules) {
    return (
      <div className="rounded-2xl border border-[#E7DFD5] bg-white p-8 text-center text-sm text-stone-600">
        {message ? <>{message.text} <button type="button" onClick={() => { setMessage(null); void load(); }} className="font-bold underline">Tải lại</button></> : 'Đang tải...'}
      </div>
    );
  }

  const dirty = JSON.stringify(rules) !== JSON.stringify(draft.saved);
  const setRules = (next: IncomeRule[]) => { setMessage(null); setDraft({ ...draft, rules: next }); };
  const update = (id: string, patch: Partial<IncomeRule>) => setRules(rules.map((rule) => (rule.id === id ? { ...rule, ...patch } : rule)));
  const visible = rules.filter((rule) => rule.kind === kind);

  const move = (rule: IncomeRule, delta: number) => {
    const other = visible[visible.indexOf(rule) + delta];
    if (!other) return;
    setRules(rules.map((item) => (item.id === rule.id ? other : item.id === other.id ? rule : item)));
  };
  const add = () => {
    const isShow = kind === 'Tiền Show';
    const rule: IncomeRule = {
      id: newId(), kind, label: '', price: 0, rate: isShow ? 100 : 5,
      formula: `${isShow ? 'Giá' : 'Doanh thu'} × Tỷ lệ`, conditions: [], min: null, max: null, active: true,
    };
    setRules([...rules, rule]);
    setOpenId(rule.id);
  };
  const duplicate = (rule: IncomeRule) => {
    const copy = { ...rule, id: newId(), label: `${rule.label} (bản sao)`, conditions: rule.conditions.map((c) => ({ ...c })) };
    const next = [...rules];
    next.splice(rules.indexOf(rule) + 1, 0, copy);
    setRules(next);
    setOpenId(copy.id);
  };
  const save = async () => {
    setSaving(true);
    setMessage(null);
    try {
      const table = await api.system.updateIncomeRules(rules, draft.version);
      setDraft({ version: table.version, saved: table.rules, rules: table.rules });
      setMessage({ ok: true, text: 'Đã lưu. Áp dụng cho các khoản kê khai từ bây giờ, phiếu cũ giữ nguyên số tiền.' });
    } catch (err: any) {
      setMessage({ ok: false, text: err?.message || 'Không lưu được.' });
    } finally {
      setSaving(false);
    }
  };
  const firstBroken = rules.find((rule) => errors.has(rule.id));

  return (
    <div className="space-y-4">
      <section className="overflow-hidden rounded-2xl border border-[#E7DFD5] bg-white shadow-sm">
        <div className="flex gap-1 border-b border-[#E7DFD5] p-2">
          {(['Tiền Show', 'Hoa Hồng'] as const).map((item) => (
            <button key={item} type="button" aria-pressed={kind === item} onClick={() => { setKind(item); setOpenId(null); }}
              className={`flex-1 rounded-xl px-3 py-2.5 text-xs font-bold ${kind === item ? 'bg-[#F3EADB] text-stone-900' : 'text-stone-500 hover:bg-[#FAF8F5]'}`}>
              {item === 'Tiền Show' ? 'Tiền show' : 'Hoa hồng'} ({rules.filter((rule) => rule.kind === item).length})
            </button>
          ))}
        </div>

        {visible.length === 0 && <p className="p-8 text-center text-sm text-stone-500">Chưa có loại nào.</p>}
        <ul className="divide-y divide-[#F0EAE1]">
          {visible.map((rule, index) => (
            <li key={rule.id}>
              <RuleHeader rule={rule} open={openId === rule.id} hasError={errors.has(rule.id)} changed={savedById.get(rule.id) !== JSON.stringify(rule)}
                onToggle={() => setOpenId(openId === rule.id ? null : rule.id)} />
              {openId === rule.id && (
                <RuleForm rule={rule} errors={errors.get(rule.id) || []} onChange={(patch) => update(rule.id, patch)}>
                  <button type="button" className={ICON} disabled={index === 0} onClick={() => move(rule, -1)} aria-label="Đưa lên"><ArrowUp className="h-4 w-4" /></button>
                  <button type="button" className={ICON} disabled={index === visible.length - 1} onClick={() => move(rule, 1)} aria-label="Đưa xuống"><ArrowDown className="h-4 w-4" /></button>
                  <button type="button" className={ICON} onClick={() => duplicate(rule)} aria-label="Nhân bản"><Copy className="h-4 w-4" /></button>
                  <button type="button" onClick={() => setRules(rules.filter((item) => item.id !== rule.id))} className="ml-auto inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold text-rose-700 hover:bg-rose-50">
                    <Trash2 className="h-4 w-4" />Xóa
                  </button>
                </RuleForm>
              )}
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap gap-2 border-t border-[#E7DFD5] p-3">
          <button type="button" onClick={add} className={`${SECONDARY} inline-flex items-center gap-2`}><Plus className="h-4 w-4" />{kind === 'Tiền Show' ? 'Thêm công việc' : 'Thêm loại hoa hồng'}</button>
          <button type="button" onClick={() => { setRules([...DEFAULT_INCOME_RULES]); setOpenId(null); }} className={`${SECONDARY} ml-auto`}>Điền lại bảng gốc</button>
        </div>
      </section>

      {(dirty || message) && (
        <div className="sticky bottom-24 z-20 flex flex-wrap items-center gap-2 rounded-2xl border border-[#d9c39a] bg-white p-3 shadow-lg lg:bottom-4" role="status">
          <p className={`min-w-0 flex-1 basis-full text-xs sm:basis-48 font-medium ${message && !message.ok ? 'text-rose-700' : 'text-stone-700'}`}>
            {message ? message.text : firstBroken
              ? <button type="button" className="text-left text-rose-700 underline" onClick={() => { setKind(firstBroken.kind); setOpenId(firstBroken.id); }}>Chưa lưu được: xem lỗi ở "{firstBroken.label || 'công việc chưa có tên'}"</button>
              : 'Có thay đổi chưa lưu.'}
          </p>
          {dirty && <>
            <button type="button" disabled={saving} onClick={() => { setMessage(null); setOpenId(null); setDraft({ ...draft, rules: draft.saved }); void load(); }} className={`${SECONDARY} flex-1 sm:flex-none`}>Bỏ thay đổi</button>
            <button type="button" disabled={saving || !!firstBroken} onClick={() => void save()} className={`${PRIMARY} flex-1 sm:flex-none`}>{saving ? 'Đang lưu...' : 'Lưu'}</button>
          </>}
        </div>
      )}
    </div>
  );
};

const RuleHeader: React.FC<{ rule: IncomeRule; open: boolean; hasError: boolean; changed: boolean; onToggle: () => void }> = ({ rule, open, hasError, changed, onToggle }) => {
  let amount = '';
  if (rule.kind === 'Tiền Show') {
    // Ngày thường, chưa chọn chi nhánh hay nhóm: chỉ ra số tiền theo công thức chung.
    try { amount = formatMoney(calcIncome({ ...rule, conditions: [] }, {}).amount); } catch { amount = ''; }
  } else amount = `${rule.rate.toLocaleString('vi-VN')}%`;
  return (
    <button type="button" onClick={onToggle} aria-expanded={open} className={`flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-[#FAF8F5] ${rule.active ? '' : 'opacity-60'}`}>
      <span className="min-w-0 flex-1">
        <span className="block font-bold text-stone-900">{rule.label || 'Chưa đặt tên'}</span>
        <span className="block text-xs text-stone-500">
          {rule.formula}
          {rule.conditions.length > 0 && ` · ${rule.conditions.length} điều kiện`}
          {!rule.active && ' · đang tắt'}
        </span>
        {hasError ? <span className="block text-xs font-medium text-rose-700">Cần sửa</span> : changed && <span className="block text-xs font-medium text-amber-700">Chưa lưu</span>}
      </span>
      <span className="shrink-0 text-sm font-bold tabular-nums text-stone-900">{amount}</span>
      <ChevronDown className={`h-4 w-4 shrink-0 text-stone-400 transition ${open ? 'rotate-180' : ''}`} />
    </button>
  );
};

const RuleForm: React.FC<{ rule: IncomeRule; errors: string[]; onChange: (patch: Partial<IncomeRule>) => void; children: React.ReactNode }> = ({ rule, errors, onChange, children }) => {
  const isShow = rule.kind === 'Tiền Show';
  const setCondition = (index: number, patch: Partial<IncomeCondition>) =>
    onChange({ conditions: rule.conditions.map((c, i) => (i === index ? { ...c, ...patch } : c)) });
  const moveCondition = (index: number) => {
    const next = [...rule.conditions];
    [next[index - 1], next[index]] = [next[index], next[index - 1]];
    onChange({ conditions: next });
  };
  const fields: ConditionField[] = isShow ? ['cuoiTuan', 'chiNhanh', 'nhom'] : ['doanhThu', 'cuoiTuan', 'chiNhanh', 'nhom'];

  return (
    <div className="space-y-4 border-t border-[#F0EAE1] bg-[#FDFBF7] p-4">
      {errors.length > 0 && (
        <ul className="space-y-1 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          {errors.map((error) => <li key={error} className="text-rose-700">{error}</li>)}
        </ul>
      )}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <label className="col-span-2"><span className={LABEL}>{isShow ? 'Tên công việc' : 'Tên loại hoa hồng'}</span>
          <input value={rule.label} maxLength={120} onChange={(e) => onChange({ label: e.target.value })} placeholder={isShow ? 'VD: MK cô dâu Đám cưới' : 'VD: Hoa hồng gói album'} className={FIELD} />
        </label>
        {isShow && <label><span className={LABEL}>Giá (đ)</span>
          <MoneyInput value={rule.price} onValueChange={(price) => onChange({ price })} placeholder="VD: 1.000.000" className={FIELD} />
        </label>}
        <label><span className={LABEL}>Tỷ lệ (%)</span>
          <input type="number" min={0} max={100} step="any" inputMode="decimal" value={rule.rate || ''} onChange={(e) => onChange({ rate: Number(e.target.value) })} className={FIELD} />
        </label>
      </div>

      <div>
        <span className={LABEL}>Công thức tính tiền nhân viên nhận</span>
        <FormulaInput kind={rule.kind} value={rule.formula} onChange={(formula) => onChange({ formula })} label="Công thức chung" />
      </div>

      <div className="space-y-2">
        <span className={LABEL}>Trường hợp tính khác</span>
        {rule.conditions.length > 1 && <p className="text-xs text-stone-500">Xét từ trên xuống, trường hợp đúng đầu tiên được dùng.</p>}
        {rule.conditions.map((condition, index) => (
          <div key={index} className="space-y-2 rounded-xl border border-[#E7DFD5] bg-white p-3">
            <div className="flex items-center gap-2">
              <span className="shrink-0 text-xs font-bold text-stone-700">Nếu</span>
              <select aria-label="Loại điều kiện" value={condition.field} className={FIELD}
                onChange={(e) => { const field = e.target.value as ConditionField; setCondition(index, { field, value: firstValue[field] }); }}>
                {fields.map((field) => <option key={field} value={field}>{FIELD_LABELS[field]}</option>)}
              </select>
              {condition.field === 'doanhThu'
                ? <MoneyInput aria-label="Mức doanh thu" value={Number(condition.value) || 0} onValueChange={(value) => setCondition(index, { value })} className={FIELD} />
                : <select aria-label="Giá trị điều kiện" value={condition.value} onChange={(e) => setCondition(index, { value: e.target.value })} className={FIELD}>
                    {FIELD_OPTIONS[condition.field].map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                  </select>}
            </div>
            <FormulaInput kind={rule.kind} value={condition.formula} onChange={(formula) => setCondition(index, { formula })} label={`Công thức điều kiện ${index + 1}`} />
            <div className="flex justify-end gap-1">
              <button type="button" className={ICON} disabled={index === 0} onClick={() => moveCondition(index)} aria-label="Đưa điều kiện lên"><ArrowUp className="h-4 w-4" /></button>
              <button type="button" className={`${ICON} text-rose-700`} onClick={() => onChange({ conditions: rule.conditions.filter((_, i) => i !== index) })} aria-label="Xóa điều kiện"><Trash2 className="h-4 w-4" /></button>
            </div>
          </div>
        ))}
        <button type="button" disabled={rule.conditions.length >= 20} className={`${SECONDARY} inline-flex items-center gap-2`}
          onClick={() => onChange({ conditions: [...rule.conditions, { field: fields[0], value: firstValue[fields[0]], formula: rule.formula }] })}>
          <Plus className="h-4 w-4" />Thêm điều kiện
        </button>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <label><span className={LABEL}>Thấp nhất (đ)</span><MoneyInput value={rule.min || 0} onValueChange={(value) => onChange({ min: value || null })} placeholder="Không giới hạn" className={FIELD} /></label>
        <label><span className={LABEL}>Cao nhất (đ)</span><MoneyInput value={rule.max || 0} onValueChange={(value) => onChange({ max: value || null })} placeholder="Không giới hạn" className={FIELD} /></label>
      </div>

      <RuleTester rule={rule} />

      <label className="flex items-center gap-2 text-sm text-stone-700">
        <input type="checkbox" checked={rule.active} onChange={(e) => onChange({ active: e.target.checked })} className="h-4 w-4" />
        Đang dùng, hiện trong form kê khai
      </label>
      <div className="flex items-center gap-1 border-t border-[#F0EAE1] pt-2">{children}</div>
    </div>
  );
};

/** Ô công thức kèm các nút bấm để ghép công thức mà không cần gõ. */
const FormulaInput: React.FC<{ kind: LoaiKhoanThuNhap; value: string; label: string; onChange: (value: string) => void }> = ({ kind, value, label, onChange }) => {
  const ref = useRef<HTMLInputElement>(null);
  const caret = useRef<number | null>(null);
  useEffect(() => {
    if (caret.current === null || !ref.current) return;
    ref.current.focus();
    ref.current.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [value]);

  const insert = (text: string) => {
    const start = ref.current?.selectionStart ?? value.length;
    const end = ref.current?.selectionEnd ?? start;
    caret.current = start + text.length;
    onChange(value.slice(0, start) + text + value.slice(end));
  };
  const chip = 'rounded-lg border border-[#E7DFD5] bg-white px-2.5 py-1.5 text-xs font-bold text-stone-700 hover:bg-[#F3EADB]';
  return (
    <div className="space-y-2">
      <input ref={ref} value={value} maxLength={200} onChange={(e) => onChange(e.target.value)} aria-label={label} autoComplete="off" spellCheck={false} className={`${FIELD} font-semibold`} />
      <div className="flex flex-wrap gap-1.5">
        {FORMULA_VARIABLES[kind].map((name) => <button key={name} type="button" onClick={() => insert(name)} className={`${chip} bg-[#F3EADB]`}>{name}</button>)}
        {['+', '−', '×', '÷'].map((op) => <button key={op} type="button" onClick={() => insert(` ${op} `)} className={chip}>{op}</button>)}
        {['(', ')', '%'].map((op) => <button key={op} type="button" onClick={() => insert(op)} className={chip}>{op}</button>)}
        <button type="button" onClick={() => { caret.current = 0; onChange(''); }} className={chip}>Xóa hết</button>
      </div>
    </div>
  );
};

/** Thử công thức với một trường hợp cụ thể trước khi lưu. */
const RuleTester: React.FC<{ rule: IncomeRule }> = ({ rule }) => {
  const [ctx, setCtx] = useState<IncomeContext>({ chiNhanh: BRANCH_OPTIONS[0].value, ngay: todayKey(), nhom: 'Nhân viên', doanhThu: 20_000_000 });
  let result: { amount: number; explain: string } | null = null;
  let error = '';
  try { result = calcIncome(rule, ctx); } catch (err: any) { error = err.message; }
  return (
    <div className="space-y-3 rounded-xl border border-[#E7DFD5] bg-white p-3">
      <span className="block text-xs font-bold text-stone-700">Thử tính</span>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {rule.kind === 'Hoa Hồng' && <MoneyInput aria-label="Doanh thu thử" value={ctx.doanhThu || 0} onValueChange={(doanhThu) => setCtx({ ...ctx, doanhThu })} placeholder="Doanh thu" className={FIELD} />}
        <input type="date" aria-label="Ngày thử" value={ctx.ngay} onChange={(e) => setCtx({ ...ctx, ngay: e.target.value })} className={FIELD} />
        <select aria-label="Chi nhánh thử" value={ctx.chiNhanh} onChange={(e) => setCtx({ ...ctx, chiNhanh: e.target.value })} className={FIELD}>
          {BRANCH_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        <select aria-label="Nhóm thử" value={ctx.nhom} onChange={(e) => setCtx({ ...ctx, nhom: e.target.value })} className={FIELD}>
          {GROUP_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </div>
      {result
        ? <div><p className="text-lg font-bold tabular-nums text-stone-900">{formatMoney(result.amount)}</p><p className="text-xs text-stone-500">{result.explain}</p></div>
        : <p className="text-xs font-medium text-rose-700">{error}</p>}
    </div>
  );
};
