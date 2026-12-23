import React, { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { NhanVien, TamUng } from '../../types';
import { ConfirmationModal } from '../../components/ConfirmationModal';
import { api } from '../../api';
import { formatMoney, formatMoneyInput, parseMoneyInput } from '../../utils/format';
import { todayKey } from '../../utils/month';

interface AdvanceManagementProps {
  /** Kỳ lương đang xem, MM/YYYY. */
  thang: string;
  advances: TamUng[];
  loading: boolean;
  staffList: NhanVien[];
  runAction: (id: string, patch: Partial<TamUng>, request: () => Promise<{ tamUng: TamUng }>, confirmed: (result: { tamUng: TamUng }) => TamUng) => Promise<unknown>;
  /** Tải lại sổ tạm ứng và bảng lương sau khi có thay đổi. */
  onChanged: () => void;
}

export const AdvanceManagement: React.FC<AdvanceManagementProps> = ({ thang, advances, loading, staffList, runAction, onChanged }) => {
  const [form, setForm] = useState({ NhanVienID: '', Ngay: todayKey(), SoTien: 0, LyDo: '', GhiChu: '' });
  const [saving, setSaving] = useState(false);
  const [reviewing, setReviewing] = useState<{ item: TamUng; approve: boolean } | null>(null);
  const [deleting, setDeleting] = useState<TamUng | null>(null);

  // Yêu cầu chờ duyệt của tháng khác vẫn hiện để không bị sót.
  const rows = advances.filter((item) => item.Thang === thang || item.TrangThai === 'Chờ duyệt');
  const approvedTotal = advances
    .filter((item) => item.Thang === thang && (!item.TrangThai || item.TrangThai === 'Đã duyệt'))
    .reduce((sum, item) => sum + Number(item.SoTien || 0), 0);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.NhanVienID) return alert('Vui lòng chọn nhân viên.');
    if (Number(form.SoTien) <= 0) return alert('Số tiền tạm ứng phải lớn hơn 0.');
    setSaving(true);
    try {
      const created = await api.tamUng.create(form);
      setForm((prev) => ({ ...prev, SoTien: 0, LyDo: '', GhiChu: '' }));
      if (created.Thang !== thang) alert(`Khoản ứng được trừ vào lương tháng ${created.Thang}.`);
      onChanged();
    } catch (err: any) {
      alert(err.message || 'Không thể tạo khoản tạm ứng');
    } finally {
      setSaving(false);
    }
  };

  const confirmReview = async () => {
    if (!reviewing) return;
    const { item, approve } = reviewing;
    setReviewing(null);
    try {
      await runAction(
        item.TamUngID,
        { TrangThai: approve ? 'Đã duyệt' : 'Từ chối', NgayDuyet: new Date().toISOString() },
        () => api.tamUng.review(item.TamUngID, approve),
        (result) => result.tamUng
      );
      onChanged();
    } catch (err: any) {
      alert(`Chưa ${approve ? 'duyệt' : 'từ chối'} được ứng lương của ${item.HoTen}: ${err.message || 'Lỗi máy chủ.'}`);
    }
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    const item = deleting;
    setDeleting(null);
    try {
      await api.tamUng.delete(item.TamUngID);
      onChanged();
    } catch (err: any) {
      alert(err.message || 'Không thể xóa khoản tạm ứng');
    }
  };

  return (
    <section className="space-y-4">
              <form onSubmit={handleCreate} className="grid grid-cols-1 md:grid-cols-2 gap-3 p-4 bg-white rounded-xl border border-[#E7DFD5]">
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">Nhân viên</label>
                  <select value={form.NhanVienID} onChange={(e) => setForm({ ...form, NhanVienID: e.target.value })} className="w-full px-3 py-2 border border-stone-200 rounded-lg bg-white text-sm">
                    <option value="">-- Chọn nhân viên --</option>
                    {staffList.map((staff) => <option key={staff.NhanVienID} value={staff.NhanVienID}>{staff.HoTen} ({staff.NhanVienID})</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">Ngày tạm ứng</label>
                  <input type="date" value={form.Ngay} onChange={(e) => setForm({ ...form, Ngay: e.target.value })} className="w-full px-3 py-2 border border-stone-200 rounded-lg bg-white text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">Số tiền tạm ứng</label>
                  <input inputMode="numeric" value={formatMoneyInput(form.SoTien || '')} onChange={(e) => setForm({ ...form, SoTien: parseMoneyInput(e.target.value) })} placeholder="VD: 2.000.000" className="w-full px-3 py-2 border border-stone-200 rounded-lg bg-white text-sm font-mono" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">Lý do</label>
                  <input type="text" value={form.LyDo} onChange={(e) => setForm({ ...form, LyDo: e.target.value })} placeholder="VD: Tạm ứng chi phí cá nhân" className="w-full px-3 py-2 border border-stone-200 rounded-lg bg-white text-sm" />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-semibold text-stone-700 mb-1">Ghi chú</label>
                  <input type="text" value={form.GhiChu} onChange={(e) => setForm({ ...form, GhiChu: e.target.value })} placeholder="Ghi chú thêm nếu cần" className="w-full px-3 py-2 border border-stone-200 rounded-lg bg-white text-sm" />
                </div>
                <div className="md:col-span-2 flex justify-end">
                  <button type="submit" disabled={saving} className="flex items-center gap-2 px-5 py-2.5 bg-stone-900 hover:bg-stone-800 text-white rounded-xl text-xs font-bold uppercase tracking-wider">
                    <Plus className="w-4 h-4" /> {saving ? 'ĐANG LƯU...' : 'THÊM KHOẢN TẠM ỨNG'}
                  </button>
                </div>
              </form>
      <div className="overflow-hidden rounded-2xl border border-[#E7DFD5] bg-white">
        <div className="flex items-center justify-between border-b border-[#E7DFD5] px-4 py-3">
          <h2 className="font-bold text-stone-900">Tạm ứng trừ vào lương {thang}</h2>
          <span className="text-sm font-bold text-orange-700">{formatMoney(approvedTotal)}</span>
        </div>
        {loading ? <p className="p-8 text-center text-sm text-stone-400">Đang tải...</p>
          : rows.length === 0 ? <p className="p-8 text-center text-sm text-stone-400">Chưa có khoản tạm ứng nào.</p>
          : <div className="divide-y divide-stone-100">
            {rows.map((item) => (
              <div key={item.TamUngID} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
                <div className="min-w-0">
                  <p className="text-sm font-bold text-stone-900">{item.HoTen}</p>
                  <p className="text-stone-500">{item.Ngay} · {item.LyDo || 'Ứng lương'} · {item.TrangThai || 'Đã duyệt'}{item.Thang !== thang ? ` · tháng ${item.Thang}` : ''}</p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-orange-700">{formatMoney(item.SoTien)}</span>
                  {item.TrangThai === 'Chờ duyệt' ? (
                    <>
                      <button type="button" onClick={() => setReviewing({ item, approve: true })} className="rounded-lg bg-stone-900 px-3 py-2 font-bold text-white">Duyệt</button>
                      <button type="button" onClick={() => setReviewing({ item, approve: false })} className="rounded-lg border border-stone-200 px-3 py-2 font-semibold text-stone-700">Từ chối</button>
                    </>
                  ) : (
                    <button type="button" onClick={() => setDeleting(item)} className="rounded-lg p-2 text-rose-500 hover:bg-rose-50" title="Xóa khoản tạm ứng" aria-label="Xóa khoản tạm ứng"><Trash2 className="h-4 w-4" /></button>
                  )}
                </div>
              </div>
            ))}
          </div>}
      </div>

      <ConfirmationModal
        isOpen={!!reviewing}
        onClose={() => setReviewing(null)}
        onConfirm={() => void confirmReview()}
        title={reviewing?.approve ? 'DUYỆT TẠM ỨNG' : 'TỪ CHỐI TẠM ỨNG'}
        message={reviewing ? `${reviewing.approve ? 'Duyệt' : 'Từ chối'} khoản ứng ${formatMoney(reviewing.item.SoTien)} của ${reviewing.item.HoTen}?` : ''}
        confirmText={reviewing?.approve ? 'DUYỆT' : 'TỪ CHỐI'}
        type={reviewing?.approve ? 'success' : 'warning'}
      />
      <ConfirmationModal
        isOpen={!!deleting}
        onClose={() => setDeleting(null)}
        onConfirm={() => void confirmDelete()}
        title="XÓA TẠM ỨNG"
        message={deleting ? `Xóa khoản ứng ${formatMoney(deleting.SoTien)} của ${deleting.HoTen} ngày ${deleting.Ngay}?` : ''}
        confirmText="XÓA"
        type="danger"
      />
    </section>
  );
};
