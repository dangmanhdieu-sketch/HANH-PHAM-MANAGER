import React, { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, BadgeDollarSign, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { api } from '../api';
import { MoneyInput } from './MoneyInput';
import { DEFAULT_SHOW_TASK_PRICES, normalizeShowTaskPrices, type ShowTaskPrice } from '../utils/showPricing';
import { setCachedShowPrices } from '../utils/useShowPrices';

type Row = ShowTaskPrice & { key: string };

let rowSeq = 0;
const toRows = (list: ReadonlyArray<ShowTaskPrice>): Row[] =>
  list.map((item) => ({ ...item, key: `row-${++rowSeq}` }));

/**
 * Bảng giá tiền show trong Setting: Admin thêm, sửa, xóa công việc và giá.
 * Giá mới chỉ áp dụng cho các phiếu kê khai tạo sau khi lưu; phiếu cũ giữ nguyên số tiền.
 */
export const ShowPriceSettings: React.FC = () => {
  const [rows, setRows] = useState<Row[]>([]);
  const [savedJson, setSavedJson] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  const snapshot = (list: ReadonlyArray<ShowTaskPrice>) =>
    JSON.stringify(list.map(({ label, fee, percent }) => ({ label: label.trim(), fee, percent })));

  useEffect(() => {
    api.system
      .getShowPrices()
      .then((list) => {
        setRows(toRows(list));
        setSavedJson(snapshot(list));
      })
      .catch((err) => setMessage({ type: 'error', text: err.message || 'Không tải được bảng giá.' }))
      .finally(() => setLoading(false));
  }, []);

  const dirty = !loading && snapshot(rows) !== savedJson;

  const update = (key: string, patch: Partial<ShowTaskPrice>) => {
    setMessage(null);
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  };

  const move = (index: number, delta: number) => {
    setRows((prev) => {
      const next = [...prev];
      const target = index + delta;
      if (target < 0 || target >= next.length) return prev;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const handleSave = async () => {
    setMessage(null);
    let cleaned: ShowTaskPrice[];
    try {
      cleaned = normalizeShowTaskPrices(rows.map(({ label, fee, percent }) => ({ label, fee, percent })));
      if (!cleaned.length) throw new Error('Bảng giá cần ít nhất một công việc.');
    } catch (err: any) {
      setMessage({ type: 'error', text: err.message });
      return;
    }
    setSaving(true);
    try {
      const saved = await api.system.updateShowPrices(cleaned);
      setRows(toRows(saved));
      setSavedJson(snapshot(saved));
      setCachedShowPrices(saved);
      setMessage({ type: 'ok', text: 'Đã lưu bảng giá. Giá mới áp dụng cho các phiếu kê khai từ bây giờ.' });
    } catch (err: any) {
      setMessage({ type: 'error', text: err.message || 'Không lưu được bảng giá.' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="bg-white rounded-2xl border border-[#E7DFD5] shadow-sm p-6 space-y-5" style={{ background: '#fffefa', color: '#302419', borderColor: '#e8dac5' }}>
      <div className="flex items-center gap-3 border-b border-stone-100 pb-4">
        <div className="p-2.5 rounded-xl bg-[#FAF8F5] border border-[#E7DFD5]"><BadgeDollarSign className="w-5 h-5 text-[#bf954f]" /></div>
        <div>
          <h2 className="font-bold text-stone-900">Bảng giá tiền show</h2>
          <p className="text-xs text-stone-500 mt-1">
            Danh sách nội dung công việc và giá hiện trong form kê khai tiền show. Đổi giá ở đây chỉ áp dụng cho phiếu kê khai mới, phiếu đã gửi giữ nguyên số tiền.
          </p>
        </div>
      </div>

      {loading ? (
        <p className="text-sm text-stone-500">Đang tải bảng giá...</p>
      ) : (
        <>
          <div className="hidden md:grid grid-cols-[1fr_160px_110px_96px] gap-2 px-1 text-[11px] font-bold uppercase tracking-wide text-stone-500">
            <span>Nội dung công việc</span>
            <span>Giá show (VNĐ)</span>
            <span>Nhân viên nhận</span>
            <span />
          </div>
          <div className="space-y-2">
            {rows.map((row, index) => (
              <div key={row.key} className="grid grid-cols-2 md:grid-cols-[1fr_160px_110px_96px] gap-2 items-center rounded-xl border border-stone-200 md:border-0 p-2 md:p-0">
                <input
                  value={row.label}
                  onChange={(e) => update(row.key, { label: e.target.value })}
                  placeholder="VD: MK cô dâu Đám cưới"
                  aria-label="Nội dung công việc"
                  className="col-span-2 md:col-span-1 w-full px-3 py-2 border border-stone-300 rounded-lg text-sm"
                />
                <MoneyInput
                  value={row.fee}
                  onValueChange={(fee) => update(row.key, { fee })}
                  placeholder="VD: 1.000.000"
                  aria-label="Giá show"
                  className="w-full px-3 py-2 border border-stone-300 rounded-lg text-sm font-mono font-bold"
                />
                <div className="flex items-center gap-1">
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={row.percent}
                    onChange={(e) => update(row.key, { percent: Number(e.target.value) })}
                    aria-label="Phần trăm nhân viên nhận"
                    className="w-full px-2 py-2 border border-stone-300 rounded-lg text-sm text-right"
                  />
                  <span className="text-sm text-stone-500">%</span>
                </div>
                <div className="col-span-2 md:col-span-1 flex justify-end gap-1">
                  <button type="button" onClick={() => move(index, -1)} disabled={index === 0} title="Đưa lên" className="p-2 rounded-lg text-stone-500 hover:bg-stone-100 disabled:opacity-30"><ArrowUp className="w-4 h-4" /></button>
                  <button type="button" onClick={() => move(index, 1)} disabled={index === rows.length - 1} title="Đưa xuống" className="p-2 rounded-lg text-stone-500 hover:bg-stone-100 disabled:opacity-30"><ArrowDown className="w-4 h-4" /></button>
                  <button type="button" onClick={() => { setMessage(null); setRows((prev) => prev.filter((r) => r.key !== row.key)); }} title="Xóa công việc" className="p-2 rounded-lg text-rose-600 hover:bg-rose-50"><Trash2 className="w-4 h-4" /></button>
                </div>
              </div>
            ))}
          </div>

          <p className="text-xs text-stone-500">
            Cột "Nhân viên nhận" là phần trăm tiền show được duyệt. Để 100% nếu nhận đủ, VD MK tiệc đang để 70%.
          </p>

          {message && (
            <div className={`text-sm rounded-lg px-3 py-2 border ${message.type === 'ok' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-700'}`}>
              {message.text}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => { setMessage(null); setRows((prev) => [...prev, ...toRows([{ label: '', fee: 0, percent: 100 }])]); }} className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-stone-300 text-xs font-bold text-stone-700 hover:bg-stone-50">
                <Plus className="w-4 h-4" /> Thêm công việc
              </button>
              <button type="button" onClick={() => { setMessage(null); setRows(toRows(DEFAULT_SHOW_TASK_PRICES)); }} className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-stone-200 text-xs font-semibold text-stone-500 hover:bg-stone-50">
                <RotateCcw className="w-4 h-4" /> Điền lại bảng giá gốc
              </button>
            </div>
            <button type="button" disabled={saving || !dirty} onClick={() => void handleSave()} className="px-5 py-2.5 rounded-xl bg-stone-900 text-[#dfc79f] text-xs font-bold disabled:opacity-50">
              {saving ? 'Đang lưu...' : dirty ? 'Lưu bảng giá' : 'Đã lưu'}
            </button>
          </div>
        </>
      )}
    </section>
  );
};
