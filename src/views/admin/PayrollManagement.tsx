import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Download, FileText, X } from 'lucide-react';
import type { HoaHong, Luong, NhanVien, TamUng } from '../../types';
import { ConfirmationModal } from '../../components/ConfirmationModal';
import { MoneyInput } from '../../components/MoneyInput';
import { api } from '../../api';
import { formatMoney } from '../../utils/format';
import { currentMonthKey, monthKeyToPayrollMonth, payrollMonthToMonthKey, recentMonthKeys } from '../../utils/month';
import { isRunningMonth, payslipLines, payslipStatus, payslipStatusClass, workdaysLabel } from '../../utils/payslip';
import { downloadPayslipPdf } from '../../utils/payslipPdf';
import { useOptimisticList } from '../../utils/optimistic';
import { AdvanceManagement } from './AdvanceManagement';
import { CommissionManagement } from './CommissionManagement';
import { IncomeRulesEditor } from './IncomeRulesEditor';

interface PayrollManagementProps {
  payrollList: Luong[];
  commissionList: HoaHong[];
  staffList: NhanVien[];
  onRefresh: (scope?: 'payroll') => Promise<void> | void;
}

type Tab = 'luong' | 'hoahong' | 'tamung' | 'congthuc';
type Confirming =
  | { kind: 'approve' | 'pay' | 'reopen' | 'delete'; luong: Luong }
  | { kind: 'approveAll' | 'payAll' };

const PRIMARY = 'rounded-xl bg-stone-900 px-4 py-2.5 text-xs font-bold text-white transition hover:bg-stone-800 disabled:opacity-50';
const PAY = 'rounded-xl bg-emerald-700 px-4 py-2.5 text-xs font-bold !text-white transition hover:bg-emerald-800 disabled:opacity-50';
const SECONDARY = 'rounded-xl border border-[#E7DFD5] bg-white px-4 py-2.5 text-xs font-semibold text-stone-700 transition hover:bg-[#FAF8F5] disabled:opacity-50';

/** Tháng trước nếu chưa trả xong lương, nếu không thì tháng này. */
const pickDefaultMonth = (list: Luong[]): string => {
  const previous = recentMonthKeys(2)[1];
  const unfinished = list.some((l) => payrollMonthToMonthKey(l.Thang) === previous && l.TrangThai !== 'Đã thanh toán');
  return unfinished ? previous : currentMonthKey();
};

const shiftMonth = (key: string, delta: number): string => {
  const [year, month] = key.split('-').map(Number);
  const total = year * 12 + (month - 1) + delta;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
};

export const PayrollManagement: React.FC<PayrollManagementProps> = ({ payrollList: payrollSource, commissionList, staffList, onRefresh }) => {
  // Approvals update the row instantly; the server result replaces it when it
  // arrives, and failures roll back.
  const { list: payrollList, run: runPayrollAction } = useOptimisticList<Luong>(payrollSource, (item) => item.LuongID);
  const [advanceSource, setAdvanceSource] = useState<TamUng[]>([]);
  const { list: advances, run: runAdvanceAction } = useOptimisticList<TamUng>(advanceSource, (item) => item.TamUngID);
  const [advancesLoading, setAdvancesLoading] = useState(true);

  const [tab, setTab] = useState<Tab>('luong');
  const [pickedMonth, setPickedMonth] = useState<string | null>(null);
  const [defaultMonth, setDefaultMonth] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<Confirming | null>(null);
  const [busy, setBusy] = useState(false);

  // Chọn tháng mặc định một lần khi có dữ liệu, để màn hình không tự nhảy tháng sau khi trả xong.
  useEffect(() => {
    if (!defaultMonth && payrollSource.length > 0) setDefaultMonth(pickDefaultMonth(payrollSource));
  }, [payrollSource, defaultMonth]);
  const month = pickedMonth || defaultMonth || currentMonthKey();
  const thang = monthKeyToPayrollMonth(month);
  const running = isRunningMonth(thang);

  const loadAdvances = useCallback(async () => {
    try {
      setAdvanceSource(await api.tamUng.getAll());
    } catch (error) {
      console.error('Không tải được tạm ứng:', error);
    } finally {
      setAdvancesLoading(false);
    }
  }, []);
  useEffect(() => { void loadAdvances(); }, [loadAdvances]);

  const rows = payrollList
    .filter((l) => l.Thang === thang)
    .sort((a, b) => a.HoTen.localeCompare(b.HoTen, 'vi'));
  const waiting = rows.filter((l) => l.TrangThai === 'Chờ duyệt');
  const approved = rows.filter((l) => l.TrangThai === 'Đã duyệt');
  const paid = rows.filter((l) => l.TrangThai === 'Đã thanh toán');
  const total = (list: Luong[]) => list.reduce((sum, l) => sum + Number(l.ThucLanh || 0), 0);
  const pendingCommissions = commissionList.filter((hh) => hh.TrangThai === 'Chờ duyệt');
  const pendingAdvances = advances.filter((item) => item.TrangThai === 'Chờ duyệt');
  const opened = openId ? payrollList.find((l) => l.LuongID === openId) || null : null;

  /** Việc cần xem trước khi duyệt phiếu này. */
  const warningsOf = (l: Luong): string[] => {
    if (l.TrangThai !== 'Chờ duyệt') return Number(l.NoChuyenSau) > 0 ? [`nợ ${formatMoney(l.NoChuyenSau)} sang tháng sau`] : [];
    const shows = pendingCommissions.filter((hh) => hh.NhanVienID === l.NhanVienID && String(hh.Ngay || '').startsWith(month)).length;
    const asked = pendingAdvances.filter((item) => item.NhanVienID === l.NhanVienID && item.Thang === l.Thang).length;
    return [
      shows ? `${shows} show, hoa hồng chờ duyệt` : '',
      asked ? `${asked} tạm ứng chờ duyệt` : '',
      Number(l.NgayVangKhongPhep) > 2 ? `vắng ${l.NgayVangKhongPhep} ngày` : '',
      Number(l.NoChuyenSau) > 0 ? `nợ ${formatMoney(l.NoChuyenSau)} sang tháng sau` : '',
    ].filter(Boolean);
  };
  const warnedCount = waiting.filter((l) => warningsOf(l).length > 0).length;

  const runConfirmed = async () => {
    if (!confirming) return;
    const action = confirming;
    setConfirming(null);
    setBusy(true);
    try {
      if (!('luong' in action)) {
        const result = await api.payroll.bulk(thang, action.kind === 'approveAll' ? 'duyet' : 'thanh-toan');
        if (result.errors.length > 0) alert(`Đã xong ${result.luong.length} người. Chưa xong:\n${result.errors.join('\n')}`);
      } else {
        const { luong, kind } = action;
        if (kind === 'delete') {
          await api.payroll.delete(luong.LuongID);
          setOpenId(null);
        } else {
          const step = {
            approve: { TrangThai: 'Đã duyệt' as const, call: api.payroll.approve },
            pay: { TrangThai: 'Đã thanh toán' as const, call: api.payroll.pay },
            reopen: { TrangThai: 'Chờ duyệt' as const, call: api.payroll.reopen },
          }[kind];
          await runPayrollAction(luong.LuongID, { TrangThai: step.TrangThai }, () => step.call(luong.LuongID), (result) => result?.luong);
        }
      }
    } catch (err: any) {
      alert(err.message || 'Không thực hiện được. Vui lòng thử lại.');
    } finally {
      setBusy(false);
      void onRefresh('payroll');
    }
  };

  const confirmText = ((): { title: string; message: string; button: string; type: 'warning' | 'success' | 'danger' } => {
    if (!confirming) return { title: '', message: '', button: '', type: 'warning' };
    if (confirming.kind === 'approveAll') {
      return {
        title: `DUYỆT LƯƠNG ${thang}`,
        message: `Duyệt ${waiting.length} phiếu, tổng ${formatMoney(total(waiting))}?${warnedCount ? `\n\nCó ${warnedCount} người cần xem lại (dòng chữ cam trong danh sách). Show duyệt sau khi chốt sẽ chuyển sang tháng sau.` : ''}`,
        button: 'DUYỆT TẤT CẢ', type: 'warning',
      };
    }
    if (!('luong' in confirming)) {
      return { title: `ĐÃ TRẢ LƯƠNG ${thang}`, message: `Xác nhận đã trả ${approved.length} người, tổng ${formatMoney(total(approved))}? Không thể hoàn tác.`, button: 'ĐÃ TRẢ', type: 'success' };
    }
    const { luong, kind } = confirming;
    const amount = formatMoney(luong.ThucLanh);
    if (kind === 'approve') {
      const warnings = warningsOf(luong);
      return { title: 'DUYỆT LƯƠNG', message: `Duyệt ${amount} cho ${luong.HoTen}, tháng ${luong.Thang}?${warnings.length ? `\n\nCần xem lại: ${warnings.join(', ')}.` : ''}`, button: 'DUYỆT', type: 'warning' };
    }
    if (kind === 'pay') return { title: 'ĐÃ TRẢ LƯƠNG', message: `Xác nhận đã trả ${amount} cho ${luong.HoTen}? Không thể hoàn tác.`, button: 'ĐÃ TRẢ', type: 'success' };
    if (kind === 'reopen') return { title: 'MỞ LẠI PHIẾU LƯƠNG', message: `Mở lại phiếu của ${luong.HoTen} để sửa? Phiếu cần được duyệt lại sau đó.`, button: 'MỞ LẠI', type: 'warning' };
    return { title: 'XÓA PHIẾU LƯƠNG', message: `Xóa phiếu lương ${luong.Thang} của ${luong.HoTen}? Không thể hoàn tác.`, button: 'XÓA', type: 'danger' };
  })();

  const exportLedgerPdf = async () => {
    try {
      const [{ jsPDF }, { default: autoTable }, { registerVietnameseFont }, { buildCommissionLedgerPdf }] = await Promise.all([
        import('jspdf'),
        import('jspdf-autotable'),
        import('../../utils/pdfFont'),
        import('../../utils/commissionLedgerPdf'),
      ]);
      const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const fontName = await registerVietnameseFont(pdf);
      buildCommissionLedgerPdf({
        pdf,
        autoTable,
        fontName,
        periodLabel: thang,
        commissions: commissionList.filter((item) => String(item.Ngay || '').startsWith(month)),
        advances: advances.filter((item) => item.Thang === thang),
        payrolls: rows,
      });
      pdf.save(`SoDoiChieu-${thang.replace('/', '-')}.pdf`);
    } catch (error) {
      console.error('Ledger PDF export error:', error);
      alert('Xuất PDF thất bại. Vui lòng thử lại.');
    }
  };

  const tabs: Array<{ id: Tab; label: string; badge: number }> = [
    { id: 'luong', label: 'Bảng lương', badge: 0 },
    { id: 'hoahong', label: 'Hoa hồng & show', badge: pendingCommissions.length },
    { id: 'tamung', label: 'Tạm ứng', badge: pendingAdvances.length },
    { id: 'congthuc', label: 'Giá & công thức', badge: 0 },
  ];

  return (
    <div className="mx-auto w-full max-w-5xl space-y-4 pb-8 animate-fade-in">
      {tab !== 'congthuc' && <div className="flex items-center justify-center gap-2 rounded-2xl border border-[#E7DFD5] bg-white p-2 shadow-sm">
        <button type="button" onClick={() => setPickedMonth(shiftMonth(month, -1))} className="rounded-xl p-2.5 text-stone-600 hover:bg-[#FAF8F5]" aria-label="Tháng trước"><ChevronLeft className="h-5 w-5" /></button>
        <div className="min-w-40 text-center">
          <h1 className="text-lg font-bold text-stone-900">Tháng {thang}</h1>
          {running && <p className="text-[11px] text-stone-500">Tạm tính đến hôm nay</p>}
        </div>
        <button type="button" onClick={() => setPickedMonth(shiftMonth(month, 1))} disabled={month >= currentMonthKey()} className="rounded-xl p-2.5 text-stone-600 hover:bg-[#FAF8F5] disabled:opacity-30" aria-label="Tháng sau"><ChevronRight className="h-5 w-5" /></button>
      </div>}

      <div role="tablist" className="grid grid-cols-2 gap-1 rounded-2xl sm:grid-cols-4 border border-[#E7DFD5] bg-white p-1 shadow-sm">
        {tabs.map((item) => (
          <button key={item.id} type="button" role="tab" aria-selected={tab === item.id} onClick={() => setTab(item.id)}
            className={`flex items-center justify-center gap-1.5 rounded-xl px-1 py-2.5 text-xs font-bold transition ${tab === item.id ? 'bg-[#F3EADB] text-stone-900' : 'text-stone-500 hover:bg-[#FAF8F5]'}`}>
            {item.label}
            {item.badge > 0 && <span className="rounded-full bg-amber-200 px-1.5 text-[10px] font-bold text-amber-950">{item.badge}</span>}
          </button>
        ))}
      </div>

      {tab === 'luong' && (
        <>
          <section className="overflow-hidden rounded-2xl border border-[#E7DFD5] bg-white shadow-sm">
            <div className="flex flex-col gap-3 border-b border-[#E7DFD5] p-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-2xl font-bold tabular-nums text-stone-900">{formatMoney(total(rows))}</p>
                <p className="text-xs text-stone-500">
                  {rows.length} người{running ? '' : ` · ${waiting.length} chờ duyệt · ${approved.length} chờ trả · ${paid.length} đã trả`}
                </p>
              </div>
              {!running && (waiting.length > 0 || approved.length > 0) && (
                <div className="flex gap-2">
                  {waiting.length > 0 && <button type="button" disabled={busy} onClick={() => setConfirming({ kind: 'approveAll' })} className={`${PRIMARY} flex-1`}>Duyệt tất cả ({waiting.length})</button>}
                  {approved.length > 0 && <button type="button" disabled={busy} onClick={() => setConfirming({ kind: 'payAll' })} className={`${PAY} flex-1`}>Đã trả tất cả ({approved.length})</button>}
                </div>
              )}
            </div>
            {rows.length === 0 ? <p className="p-8 text-center text-sm text-stone-500">Không có phiếu lương trong tháng này.</p> : (
              <ul className="divide-y divide-[#F0EAE1]">
                {rows.map((l) => {
                  const warnings = warningsOf(l);
                  return (
                    <li key={l.LuongID} className="flex items-center gap-3 px-4 py-3">
                      <button type="button" onClick={() => setOpenId(l.LuongID)} className="min-w-0 flex-1 text-left">
                        <span className="block font-bold text-stone-900">{l.HoTen}</span>
                        <span className="block text-xs text-stone-500">{workdaysLabel(l)}</span>
                        {warnings.length > 0 && <span className="block text-xs font-medium text-orange-700">{warnings.join(' · ')}</span>}
                      </button>
                      <div className="flex shrink-0 flex-col items-end gap-1.5 sm:flex-row sm:items-center sm:gap-4">
                        <span className="text-sm font-bold tabular-nums text-stone-900">{formatMoney(l.ThucLanh)}</span>
                        {l.TrangThai === 'Chờ duyệt' && !running ? <button type="button" disabled={busy} onClick={() => setConfirming({ kind: 'approve', luong: l })} className={PRIMARY}>Duyệt</button>
                          : l.TrangThai === 'Đã duyệt' ? <button type="button" disabled={busy} onClick={() => setConfirming({ kind: 'pay', luong: l })} className={PAY}>Đã trả</button>
                          : <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${payslipStatusClass(l)}`}>{payslipStatus(l)}</span>}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" onClick={() => void exportLedgerPdf()} className={`${SECONDARY} inline-flex items-center gap-2`}><FileText className="h-3.5 w-3.5" />PDF đối chiếu</button>
            <a href={api.system.getExportUrl('luong')} download className={`${SECONDARY} inline-flex items-center gap-2`}><Download className="h-3.5 w-3.5" />Xuất CSV</a>
          </div>
        </>
      )}

      {tab === 'hoahong' && (
        <CommissionManagement month={month} commissionList={commissionList} staffList={staffList} onRefresh={() => void onRefresh()} onPayrollChanged={() => void onRefresh('payroll')} />
      )}

      {tab === 'tamung' && (
        <AdvanceManagement
          thang={thang}
          advances={advances}
          loading={advancesLoading}
          staffList={staffList}
          runAction={runAdvanceAction}
          onChanged={() => { void loadAdvances(); void onRefresh('payroll'); }}
        />
      )}

      {tab === 'congthuc' && <IncomeRulesEditor />}

      {opened && (
        <PayslipDetail
          key={opened.LuongID}
          luong={opened}
          staff={staffList.find((nv) => nv.NhanVienID === opened.NhanVienID)}
          warnings={warningsOf(opened)}
          busy={busy}
          onClose={() => setOpenId(null)}
          onAction={(kind) => setConfirming({ kind, luong: opened })}
          onSave={async (updates) => {
            await runPayrollAction(opened.LuongID, {}, () => api.payroll.updateDetail(opened.LuongID, updates), (result) => result);
            void onRefresh('payroll');
          }}
        />
      )}

      <ConfirmationModal
        isOpen={!!confirming}
        onClose={() => setConfirming(null)}
        onConfirm={() => void runConfirmed()}
        title={confirmText.title}
        message={confirmText.message}
        confirmText={confirmText.button}
        type={confirmText.type}
      />
    </div>
  );
};

interface PayslipDetailProps {
  luong: Luong;
  staff?: NhanVien;
  warnings: string[];
  busy: boolean;
  onClose: () => void;
  onAction: (kind: 'approve' | 'pay' | 'reopen' | 'delete') => void;
  onSave: (updates: Partial<Luong>) => Promise<void>;
}

const EDITABLE = [
  { key: 'LuongCoBan', label: 'Lương cơ bản' },
  { key: 'PhuCap', label: 'Phụ cấp' },
  { key: 'Thuong', label: 'Thưởng' },
  { key: 'Phat', label: 'Phạt' },
] as const;

const PayslipDetail: React.FC<PayslipDetailProps> = ({ luong, staff, warnings, busy, onClose, onAction, onSave }) => {
  const [form, setForm] = useState<Partial<Luong> | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const editable = luong.TrangThai === 'Chờ duyệt';
  const running = isRunningMonth(luong.Thang);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previousOverflow; };
  }, []);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    setSaving(true);
    setError(null);
    try {
      await onSave(form);
      setForm(null);
    } catch (err: any) {
      setError(err.message || 'Chưa lưu được. Vui lòng thử lại.');
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[140] flex items-end justify-center bg-black/50 sm:items-center sm:p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-labelledby="payslip-title" onClick={(e) => e.stopPropagation()} className="flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-[#E7DFD5] px-5 py-4">
          <div>
            <h2 id="payslip-title" className="text-lg font-bold text-stone-900">{luong.HoTen}</h2>
            <p className="text-xs text-stone-500">Tháng {luong.Thang} · {workdaysLabel(luong)} · {payslipStatus(luong)}</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-2 text-stone-500 hover:bg-stone-100" aria-label="Đóng"><X className="h-5 w-5" /></button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4 text-sm">
          {warnings.length > 0 && <p className="rounded-xl bg-orange-50 p-3 text-xs font-medium text-orange-800">Cần xem lại: {warnings.join(', ')}.</p>}
          {form ? (
            <form id="payslip-form" onSubmit={save} className="space-y-3">
              {EDITABLE.map(({ key, label }) => (
                <label key={key} className="block text-xs font-semibold text-stone-700">{label}
                  <MoneyInput value={Number(form[key]) || 0} onValueChange={(value) => setForm({ ...form, [key]: value })} className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2.5 text-sm font-normal" />
                </label>
              ))}
              <label className="block text-xs font-semibold text-stone-700">Ghi chú
                <input type="text" value={form.GhiChu || ''} onChange={(e) => setForm({ ...form, GhiChu: e.target.value })} className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2.5 text-sm font-normal" />
              </label>
              <p className="text-xs text-stone-500">Chấm công, hoa hồng và tạm ứng lấy từ sổ gốc nên không sửa ở đây.</p>
              {error && <p className="text-xs font-semibold text-rose-700">{error}</p>}
            </form>
          ) : (
            <>
              <dl className="divide-y divide-[#F0EAE1]">
                {payslipLines(luong).map((line) => (
                  <div key={line.label} className="flex justify-between gap-4 py-2.5">
                    <dt className="text-stone-600">{line.label}{line.note && <span className="mt-0.5 block text-[11px] leading-snug text-stone-500">{line.note}</span>}</dt>
                    <dd className={`shrink-0 font-semibold tabular-nums ${line.amount < 0 ? 'text-rose-700' : 'text-stone-900'}`}>{formatMoney(line.amount)}</dd>
                  </div>
                ))}
                <div className="flex justify-between gap-4 py-3 text-base font-bold text-stone-900"><dt>Thực lãnh</dt><dd className="tabular-nums">{formatMoney(luong.ThucLanh)}</dd></div>
              </dl>
              {luong.GhiChu && <p className="text-xs text-stone-600">Ghi chú: {luong.GhiChu}</p>}
              {luong.TrangThai === 'Đã duyệt' && staff?.SoTaiKhoan && (
                <p className="rounded-xl bg-[#FAF8F5] p-3 text-xs text-stone-700">Chuyển khoản: <b className="select-all">{staff.SoTaiKhoan}</b> · {staff.NganHang} · {staff.TenChuTaiKhoan || staff.HoTen}</p>
              )}
            </>
          )}
        </div>

        <div className="flex flex-wrap justify-end gap-2 border-t border-[#E7DFD5] px-5 py-3" style={{ paddingBottom: 'max(12px, env(safe-area-inset-bottom))' }}>
          {form ? (
            <>
              <button type="button" onClick={() => { setForm(null); setError(null); }} className={SECONDARY}>Hủy</button>
              <button type="submit" form="payslip-form" disabled={saving} className={PRIMARY}>{saving ? 'Đang lưu...' : 'Lưu'}</button>
            </>
          ) : (
            <>
              {editable && payrollMonthToMonthKey(luong.Thang) < '2026-12' && <button type="button" disabled={busy} onClick={() => onAction('delete')} className={`${SECONDARY} mr-auto text-rose-700`}>Xóa</button>}
              <button type="button" onClick={() => void downloadPayslipPdf(luong).catch((err) => { console.error('PDF payslip error:', err); alert('Không thể tạo PDF. Vui lòng thử lại.'); })} className={SECONDARY}>Tải PDF</button>
              {editable && <button type="button" onClick={() => setForm({ LuongCoBan: luong.LuongCoBan, PhuCap: luong.PhuCap, Thuong: luong.Thuong, Phat: luong.Phat, GhiChu: luong.GhiChu || '' })} className={SECONDARY}>Sửa</button>}
              {editable && !running && <button type="button" disabled={busy} onClick={() => onAction('approve')} className={PRIMARY}>Duyệt</button>}
              {luong.TrangThai === 'Đã duyệt' && <button type="button" disabled={busy} onClick={() => onAction('reopen')} className={SECONDARY}>Mở lại</button>}
              {luong.TrangThai === 'Đã duyệt' && <button type="button" disabled={busy} onClick={() => onAction('pay')} className={PAY}>Đã trả</button>}
            </>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
