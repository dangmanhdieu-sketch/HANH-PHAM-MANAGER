import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Award,
  Sparkles,
  Camera,
  Calendar,
  DollarSign,
  Upload,
  CheckCircle,
  AlertTriangle,
  X,
  FileText,
  User,
} from 'lucide-react';
import type { LoaiKhoanThuNhap, NhanVien } from '../types';
import { readImageFileCompressed } from '../utils/image';
import { calcIncome, findRuleByLabel, type IncomeResult } from '../utils/incomeRules';
import { useIncomeRules } from '../utils/useIncomeRules';
import { todayKey } from '../utils/month';
import { MoneyInput } from './MoneyInput';

interface DailyShowCommissionModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentUser: NhanVien;
  onSubmit: (data: {
    NhanVienID: string;
    ChiNhanh: string;
    Ngay: string;
    NoiDung: string;
    LoaiKhoan: LoaiKhoanThuNhap;
    DoanhThu: number;
    TyLeHoaHong: number;
    SoTienHoaHong: number;
    CongViecID?: string;
    AnhChungTu?: string;
    GhiChu?: string;
    TrangThaiThanhToan: 'Đã thanh toán' | 'Chưa thanh toán';
    PhuongThucThanhToan?: 'Chuyển khoản' | 'Tiền mặt' | '';
  }) => Promise<unknown>;
}

export const DailyShowCommissionModal: React.FC<DailyShowCommissionModalProps> = ({
  isOpen,
  onClose,
  currentUser,
  onSubmit,
}) => {
  // Daily claims use the existing Tiền Show calculation; category selector removed.
  const [loaiKhoan] = useState<LoaiKhoanThuNhap>('Tiền Show');
  const [chiNhanh, setChiNhanh] = useState('');
  const [ngay, setNgay] = useState(todayKey());
  const [tenDichVu, setTenDichVu] = useState('');
  const [showTaskCustom, setShowTaskCustom] = useState(false);
  const [tenKhachHang, setTenKhachHang] = useState('');

  // Show fee states
  const [tienShow, setTienShow] = useState<number>(0);

  // Commission states
  const [doanhThu, setDoanhThu] = useState<number>(20000000);
  const [tyLe, setTyLe] = useState<number>(5);

  // Proof & notes
  const [anhChungTu, setAnhChungTu] = useState<string>('');
  const [ghiChu, setGhiChu] = useState('');
  const [trangThaiThanhToan, setTrangThaiThanhToan] = useState<'Đã thanh toán' | 'Chưa thanh toán'>('Chưa thanh toán');
  const [phuongThucThanhToan, setPhuongThucThanhToan] = useState<'Chuyển khoản' | 'Tiền mặt' | ''>('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Bảng giá & công thức do Admin chỉnh, dùng chung với máy chủ
  const { rules, error: rulesError, retry: retryRules } = useIncomeRules(isOpen);

  if (!isOpen) return null;

  const quickShowTypes = (rules || []).filter((rule) => rule.kind === 'Tiền Show' && rule.active);

  // Preset quick selections for commission contracts
  const quickCommissionTypes = [
    { label: 'Tư vấn chốt thuê Váy Cưới Haute Couture', rate: 5 },
    { label: 'Chốt gói Full Combo Váy Cưới + Makeup + Album', rate: 8 },
    { label: 'Bán phụ kiện cưới / Vương miện VIP', rate: 10 },
    { label: 'Nâng cấp gói Diamond Luxury', rate: 6 },
  ];

  // Calculated commission
  const calculatedCommission = Math.round((doanhThu * tyLe) / 100);

  // Số tiền nhận theo công thức của công việc đang chọn (chi nhánh, ngày, nhóm nhân viên)
  const selectedRule = loaiKhoan === 'Tiền Show' && !showTaskCustom ? quickShowTypes.find((rule) => rule.label === tenDichVu) : undefined;
  let ruleResult: IncomeResult | null = null;
  let ruleError: string | null = null;
  if (selectedRule) {
    try {
      ruleResult = calcIncome(selectedRule, { chiNhanh, ngay, nhom: currentUser.Quyen });
    } catch (err: any) {
      ruleError = err.message;
    }
  }
  // Giá được khóa khi chọn hạng mục có sẵn; chỉ mục "Khác" được tự nhập số tiền.
  const isPriceLocked = loaiKhoan === 'Tiền Show' && !showTaskCustom;

  const shownPrice = isPriceLocked ? selectedRule?.price || 0 : tienShow;
  // Số tiền đề nghị duyệt thực tế; mục "Khác" nhận đúng số tiền tự nhập
  const finalAmount = loaiKhoan === 'Tiền Show'
    ? (isPriceLocked ? ruleResult?.amount || 0 : tienShow)
    : calculatedCommission;

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Receipts need to stay legible, so allow a larger size than portraits.
    readImageFileCompressed(file, 1600, 0.82)
      .then(setAnhChungTu)
      .catch(() => alert('Không thể đọc ảnh. Vui lòng thử lại.'));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!['HP_DONG_XOAI', 'HP_BINH_LONG'].includes(chiNhanh)) {
      setFormError('Vui lòng chọn chi nhánh trước khi gửi kê khai.');
      return;
    }
    if (!tenDichVu.trim()) {
      setFormError('Vui lòng nhập tên dịch vụ hoặc nội dung công việc.');
      return;
    }

    if (showTaskCustom && findRuleByLabel(quickShowTypes, 'Tiền Show', tenDichVu)) {
      setFormError('Công việc này đã có giá cố định. Vui lòng chọn trong danh sách chi tiết công việc.');
      return;
    }

    if (finalAmount <= 0) {
      setFormError('Số tiền kê khai phải lớn hơn 0.');
      return;
    }

    setSubmitting(true);
    setFormError(null);

    const fullDescription = tenKhachHang.trim()
      ? `[${loaiKhoan}] ${tenDichVu.trim()} - Khách: ${tenKhachHang.trim()}`
      : `[${loaiKhoan}] ${tenDichVu.trim()}`;

    const payload = {
      NhanVienID: currentUser.NhanVienID,
      ChiNhanh: chiNhanh,
      Ngay: ngay,
      NoiDung: fullDescription,
      LoaiKhoan: loaiKhoan,
      DoanhThu: loaiKhoan === 'Tiền Show' ? shownPrice : doanhThu,
      TyLeHoaHong: loaiKhoan === 'Tiền Show' ? 100 : tyLe,
      SoTienHoaHong: finalAmount,
      CongViecID: selectedRule?.id,
      AnhChungTu: anhChungTu.trim() || undefined,
      GhiChu: ghiChu.trim() || undefined,
      TrangThaiThanhToan: trangThaiThanhToan,
      PhuongThucThanhToan: trangThaiThanhToan === 'Đã thanh toán' ? phuongThucThanhToan : '',
    };

    // Close the form immediately. The API request continues in the background;
    // the parent screen reports any eventual persistence error without keeping
    // this modal/spinner open on a slow Firestore acknowledgement.
    onClose();
    setSubmitting(false);
    void onSubmit(payload).catch((err: any) => {
      console.error('[Commission] Background claim submission failed:', err);
    });
  };

  return createPortal(<div className="hp-daily-claim-overlay fixed inset-0 z-[10000] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-fade-in font-sans" style={{ backgroundColor: "rgba(24,18,12,.58)" }}>
      <div className="hp-daily-claim-panel w-full max-w-xl bg-white rounded-3xl shadow-2xl border border-[#E7DFD5] overflow-hidden flex flex-col max-h-[92dvh] min-h-0">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#E7DFD5] bg-[#FAF8F5]">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-stone-900 text-[#dfc79f] border border-[#c5a059]/40 shadow-sm">
              <Sparkles className="w-5 h-5 text-[#c5a059]" />
            </div>
            <div>
              <h3 className="text-base font-bold font-bridal text-stone-900 uppercase">
                KÊ KHAI TIỀN SHOW & HOA HỒNG HẰNG NGÀY
              </h3>
              <p className="text-xs text-stone-500">
                Nhân viên: <strong className="text-stone-800">{currentUser.HoTen}</strong> ({currentUser.ChucVu})
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-stone-400 hover:text-stone-700 hover:bg-stone-100 rounded-full transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="hp-daily-claim-form flex min-h-0 flex-1 flex-col overflow-hidden text-xs">
          <div className="hp-daily-claim-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-6 space-y-4">
          {formError && (
            <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 flex-shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          {/* Branch is mandatory for every new daily declaration. */}
          <div>
            <label className="block text-stone-600 font-semibold mb-1.5">
              Chi nhánh <span className="text-rose-500">*</span>
            </label>
            <select
              required
              value={chiNhanh}
              onChange={(e) => setChiNhanh(e.target.value)}
              className="w-full px-3 py-2.5 border border-stone-200 rounded-lg bg-white focus:ring-1 focus:ring-[#bf954f]"
            >
              <option value="">-- Chọn chi nhánh --</option>
              <option value="HP_DONG_XOAI">HP Đồng Xoài</option>
              <option value="HP_BINH_LONG">HP Bình Long</option>
            </select>
          </div>

          {/* Date & Customer Info */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-stone-600 font-semibold mb-1">
                Ngày thực hiện <span className="text-rose-500">*</span>
              </label>
              <input
                type="date"
                required
                value={ngay}
                onChange={(e) => setNgay(e.target.value)}
                className="w-full px-3 py-2 border border-stone-200 rounded-lg focus:ring-1 focus:ring-[#bf954f]"
              />
            </div>

            <div>
              <label className="block text-stone-600 font-semibold mb-1">
                Tên Khách Hàng / Cô dâu - Chú rể
              </label>
              <input
                type="text"
                value={tenKhachHang}
                onChange={(e) => setTenKhachHang(e.target.value)}
                placeholder="VD: Cô dâu Thu Trang - Minh Quân"
                className="w-full px-3 py-2 border border-stone-200 rounded-lg focus:ring-1 focus:ring-[#bf954f]"
              />
            </div>
          </div>

          {/* Service Description & Quick Presets */}
          <div>
            <label className="block text-stone-600 font-semibold mb-1">
              Chi tiết công việc / Tên show <span className="text-rose-500">*</span>
            </label>
            {loaiKhoan === 'Tiền Show' ? (
              <>
                <select
                  required
                  disabled={!rules}
                  value={showTaskCustom ? 'Khác' : tenDichVu}
                  onChange={(e) => {
                    const selected = e.target.value;
                    const preset = quickShowTypes.find((item) => item.label === selected);
                    setShowTaskCustom(selected === 'Khác');
                    setTenDichVu(preset ? preset.label : '');
                    setTienShow(0);
                  }}
                  className="w-full px-3 py-2.5 border border-stone-200 rounded-lg bg-white focus:ring-1 focus:ring-[#bf954f]"
                >
                  <option value="">{rules ? '-- Chọn công việc và mức giá --' : rulesError ? 'Chưa tải được bảng giá' : 'Đang tải bảng giá...'}</option>
                  {quickShowTypes.map((item) => (
                    <option key={item.id} value={item.label}>
                      {item.label}{item.price > 0 ? ` — ${item.price.toLocaleString('vi-VN')}đ` : ''}
                    </option>
                  ))}
                  <option value="Khác">Khác (tự nhập nội dung)</option>
                </select>
                {!rules && rulesError && (
                  <p className="mt-2 text-rose-700">{rulesError} <button type="button" onClick={retryRules} className="font-bold underline">Tải lại</button></p>
                )}
                {showTaskCustom && (
                  <input
                    type="text"
                    required
                    value={tenDichVu}
                    onChange={(e) => setTenDichVu(e.target.value)}
                    placeholder="Nhập nội dung công việc khác"
                    className="mt-2 w-full px-3 py-2 border border-stone-200 rounded-lg focus:ring-1 focus:ring-[#bf954f]"
                  />
                )}
              </>
            ) : (
              <>
                <input
                  type="text"
                  required
                  value={tenDichVu}
                  onChange={(e) => setTenDichVu(e.target.value)}
                  placeholder="VD: Tư vấn chốt thuê váy cưới công chúa Royal Lace"
                  className="w-full px-3 py-2 border border-stone-200 rounded-lg focus:ring-1 focus:ring-[#bf954f]"
                />
                <div className="flex flex-wrap gap-1.5 mt-2">
                  <span className="text-[10px] text-stone-400 self-center">Gợi ý nhanh:</span>
                  {quickCommissionTypes.map((item) => (
                    <button key={item.label} type="button" onClick={() => { setTenDichVu(item.label); setTyLe(item.rate); }} className="px-2.5 py-1 rounded-full bg-stone-100 hover:bg-[#FAF8F5] border border-transparent text-[10px] text-stone-700 transition">
                      {item.label}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>

          {/* SPECIFIC INPUTS DEPENDING ON LOAIKHOAN */}
          {loaiKhoan === 'Tiền Show' ? (
            /* TIỀN SHOW INPUT */
            <div className="p-4 bg-[#FAF8F5] rounded-2xl border border-[#E7DFD5] space-y-3">
              {(ruleError || (ruleResult && ruleResult.amount !== selectedRule?.price)) && (
                <div className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                  {ruleError || `Cách tính: ${ruleResult!.explain}`}
                </div>
              )}
              <div className="flex items-center justify-between">
                <label className="font-bold text-stone-800 flex items-center gap-1.5">
                  <DollarSign className="w-4 h-4 text-[#bf954f]" />
                  Số tiền show yêu cầu thanh toán (VNĐ) <span className="text-rose-500">*</span>
                </label>
                <span className="font-mono text-base font-bold text-[#a97d3e]">
                  {shownPrice.toLocaleString('vi-VN')} đ
                </span>
              </div>

              <MoneyInput
                required
                value={shownPrice}
                readOnly={isPriceLocked}
                aria-readonly={isPriceLocked}
                placeholder={isPriceLocked ? 'Chọn công việc để tự điền giá' : 'VD: 1.500.000'}
                onValueChange={(value) => {
                  if (isPriceLocked) return;
                  setTienShow(value);
                }}
                className={`w-full px-3 py-2.5 border border-stone-200 rounded-xl font-mono text-sm font-semibold text-stone-900 focus:ring-1 focus:ring-[#bf954f] ${isPriceLocked ? 'bg-stone-100 cursor-not-allowed' : 'bg-white'}`}
              />
              <p className="text-[11px] text-stone-500">
                {isPriceLocked
                  ? 'Giá theo bảng giá công việc, không thể thay đổi. Chọn "Khác" nếu cần nhập số tiền riêng.'
                  : 'Công việc khác: nhập số tiền show cần thanh toán.'}
              </p>

            </div>
          ) : (
            /* HOA HỒNG INPUT */
            <div className="p-4 bg-[#FAF8F5] rounded-2xl border border-[#E7DFD5] space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-stone-700 font-semibold mb-1">
                    Doanh thu hợp đồng (VNĐ) <span className="text-rose-500">*</span>
                  </label>
                  <MoneyInput
                    required
                    value={doanhThu}
                    onValueChange={setDoanhThu}
                    className="w-full px-3 py-2 bg-white border border-stone-200 rounded-xl font-mono text-xs font-semibold focus:ring-1 focus:ring-[#bf954f]"
                  />
                </div>

                <div>
                  <label className="block text-stone-700 font-semibold mb-1">
                    Tỷ lệ hoa hồng (%) <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.5"
                    required
                    value={tyLe}
                    onChange={(e) => setTyLe(Number(e.target.value))}
                    className="w-full px-3 py-2 bg-white border border-stone-200 rounded-xl font-mono text-xs font-semibold focus:ring-1 focus:ring-[#bf954f]"
                  />
                </div>
              </div>

              {/* Real-time calculated commission */}
              <div className="p-3 bg-white rounded-xl border border-stone-200 flex items-center justify-between">
                <span className="text-stone-600 font-medium">Hoa hồng tự động tính:</span>
                <span className="font-mono text-base font-bold text-emerald-700">
                  +{calculatedCommission.toLocaleString('vi-VN')} VNĐ
                </span>
              </div>
            </div>
          )}

          {/* Payment status and method */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-xl border border-stone-200 bg-[#FAF8F5]">
            <div>
              <label className="block text-stone-600 font-semibold mb-1.5">Trạng thái thanh toán <span className="text-rose-500">*</span></label>
              <select
                value={trangThaiThanhToan}
                onChange={(e) => {
                  const value = e.target.value as 'Đã thanh toán' | 'Chưa thanh toán';
                  setTrangThaiThanhToan(value);
                  if (value === 'Chưa thanh toán') setPhuongThucThanhToan('');
                }}
                className="w-full px-3 py-2.5 border border-stone-200 rounded-lg bg-white focus:ring-1 focus:ring-[#bf954f]"
              >
                <option value="Chưa thanh toán">Chưa thanh toán (cộng vào lương)</option>
                <option value="Đã thanh toán">Đã thanh toán (đã nhận tiền, không cộng vào lương)</option>
              </select>
            </div>
            {trangThaiThanhToan === 'Đã thanh toán' && (
              <div>
                <label className="block text-stone-600 font-semibold mb-1.5">Phương thức thanh toán <span className="text-rose-500">*</span></label>
                <select
                  required
                  value={phuongThucThanhToan}
                  onChange={(e) => setPhuongThucThanhToan(e.target.value as 'Chuyển khoản' | 'Tiền mặt' | '')}
                  className="w-full px-3 py-2.5 border border-stone-200 rounded-lg bg-white focus:ring-1 focus:ring-[#bf954f]"
                >
                  <option value="">-- Chọn phương thức --</option>
                  <option value="Chuyển khoản">Chuyển khoản</option>
                  <option value="Tiền mặt">Tiền mặt</option>
                </select>
              </div>
            )}
          </div>

          {/* Proof / Image attachment */}
          <div>
            <label className="block text-stone-600 font-semibold mb-1">
              Ảnh bằng chứng / Phiếu nghiệm thu / Bill cọc (Tùy chọn)
            </label>
            <div className="flex items-center gap-3">
              {anhChungTu ? (
                <div className="relative w-16 h-16 rounded-xl overflow-hidden border border-[#c5a059] shadow-sm flex-shrink-0">
                  <img src={anhChungTu} alt="Proof" className="w-full h-full object-cover" />
                  <button
                    type="button"
                    onClick={() => setAnhChungTu('')}
                    className="absolute top-1 right-1 p-0.5 bg-black/60 text-white rounded-full hover:bg-black"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ) : (
                <label className="flex items-center justify-center gap-2 px-4 py-2.5 border border-dashed border-stone-300 hover:border-[#bf954f] rounded-xl cursor-pointer bg-stone-50 hover:bg-[#FAF8F5] transition text-stone-600">
                  <Upload className="w-4 h-4 text-[#bf954f]" />
                  <span>Chọn ảnh chứng từ / Chụp ảnh</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={handleFileUpload}
                  />
                </label>
              )}

            </div>
          </div>

          {/* Additional Notes */}
          <div>
            <label className="block text-stone-600 font-semibold mb-1">
              Ghi chú thêm gửi Admin
            </label>
            <textarea
              rows={2}
              value={ghiChu}
              onChange={(e) => setGhiChu(e.target.value)}
              placeholder="VD: Show tiệc cưới phát sinh thêm trang điểm mẹ cô dâu, khách đã chuyển cọc..."
              className="w-full px-3 py-2 border border-stone-200 rounded-lg focus:ring-1 focus:ring-[#bf954f]"
            />
          </div>

          {/* Final Summary Banner */}
          <div className="p-4 bg-gradient-to-r from-stone-900 via-stone-800 to-stone-900 text-white rounded-2xl flex items-center justify-between shadow-md">
            <div>
              <span className="text-[10px] uppercase font-bold text-[#dfc79f] tracking-widest">
                TỔNG SỐ TIỀN ĐỀ NGHỊ DUYỆT
              </span>
              <p className="text-xl sm:text-2xl font-bold font-mono text-white mt-0.5">
                {finalAmount.toLocaleString('vi-VN')} VNĐ
              </p>
            </div>
            <span className="text-[11px] text-stone-300 text-right">
              Trạng thái: <strong className="text-amber-400">Chờ Admin duyệt</strong>
              <br />
              <span className="text-[10px] text-stone-400">Sẽ cộng vào lương khi duyệt</span>
            </span>
          </div>

          </div>
          {/* Modal Actions stay visible above the iPhone safe area */}
          <div className="hp-daily-claim-actions sticky bottom-0 z-10 flex shrink-0 items-center justify-end gap-3 border-t border-[#E7DFD5] bg-white px-4 py-3 sm:px-6">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 font-medium text-stone-600 hover:text-stone-900 transition"
            >
              Hủy bỏ
            </button>
            <button
              type="submit"
              disabled={submitting || finalAmount <= 0}
              className="flex items-center gap-2 px-6 py-2.5 bg-stone-900 hover:bg-stone-800 text-white rounded-xl font-bold uppercase tracking-wider text-xs shadow-md transition disabled:opacity-50"
            >
              <CheckCircle className="w-4 h-4 text-[#c5a059]" />
              <span>{submitting ? 'Đang gửi...' : 'GỬI ADMIN DUYỆT'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>, document.body);
};
