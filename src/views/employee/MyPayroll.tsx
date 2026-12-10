import React, { useEffect, useState } from 'react';
import { DollarSign, Printer, CheckCircle, Clock, Sparkles, X, Shield, Download } from 'lucide-react';
import type { Luong, NhanVien, TamUng } from '../../types';
import { api } from '../../api';
import { currentPayrollMonth, todayKey } from '../../utils/month';

interface MyPayrollProps {
  currentUser: NhanVien;
  payrollList: Luong[];
  isFreelancer?: boolean;
  onOpenDailyClaim?: () => void;
}

export const MyPayroll: React.FC<MyPayrollProps> = ({ currentUser, payrollList, isFreelancer = false, onOpenDailyClaim }) => {
  // Open the current month's payslip by default; older months are picked from the list.
  const pickDefaultPayslip = (list: Luong[]) => list.find((l) => l.Thang === currentPayrollMonth()) || list[0] || null;
  const [selectedPayslip, setSelectedPayslip] = useState<Luong | null>(() => pickDefaultPayslip(payrollList));
  const [showAdvanceForm, setShowAdvanceForm] = useState(false);
  const [advanceAmount, setAdvanceAmount] = useState('');
  const [advanceReason, setAdvanceReason] = useState('');
  const [advanceSaving, setAdvanceSaving] = useState(false);
  const [advances, setAdvances] = useState<TamUng[]>([]);
  const [advanceLoading, setAdvanceLoading] = useState(false);
  const [pdfLoading, setPdfLoading] = useState(false);

  const downloadPayslipPdf = async () => {
    if (!selectedPayslip) return;
    const el = document.getElementById('employee-payslip-area');
    if (!el) return;
    setPdfLoading(true);
    try {
      const html2canvas = (await import('html2canvas-pro')).default;
      const { jsPDF } = await import('jspdf');
      const canvas = await html2canvas(el, { scale: 2, useCORS: true, backgroundColor: '#ffffff' });
      const imgData = canvas.toDataURL('image/png');
      const imgAspect = canvas.height / canvas.width;
      const pageW = 210;
      const pageH = 297;
      const usableW = pageW - 16;
      const usableH = pageH - 16;
      const imgRenderedH = usableW * imgAspect;
      const pdf = imgRenderedH > usableH
        ? new jsPDF({ orientation: 'portrait', unit: 'mm', format: [pageW, 16 + imgRenderedH] })
        : new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      pdf.addImage(imgData, 'PNG', 8, 8, usableW, usableW * imgAspect);
      pdf.save(`phieu-luong-${selectedPayslip.HoTen.replace(/\s+/g, '-')}-${selectedPayslip.Thang}.pdf`);
    } catch (err) {
      console.error('PDF export error:', err);
      alert('Không thể tạo PDF. Vui lòng thử lại.');
    } finally {
      setPdfLoading(false);
    }
  };

  const loadAdvances = async () => {
    setAdvanceLoading(true);
    try { setAdvances(await api.tamUng.getAll()); } catch (error) { console.error('Không tải được lịch sử ứng lương', error); }
    finally { setAdvanceLoading(false); }
  };
  useEffect(() => {
    void loadAdvances();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    // Payroll data can arrive after the first render.
    if (!selectedPayslip || !payrollList.some((l) => l.LuongID === selectedPayslip.LuongID)) {
      setSelectedPayslip(pickDefaultPayslip(payrollList));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payrollList]);
  // Advance history follows the month being viewed (default: current month).
  const advanceMonth = selectedPayslip?.Thang || currentPayrollMonth();
  const monthAdvances = advances.filter((item) => (item.Thang || (item.Ngay ? `${item.Ngay.slice(5, 7)}/${item.Ngay.slice(0, 4)}` : '')) === advanceMonth);
  const submitAdvance = async (e: React.FormEvent) => {
    e.preventDefault();
    const amount = Number(advanceAmount.replace(/[^0-9]/g, ''));
    if (!amount || amount <= 0) return alert('Vui lòng nhập số tiền ứng hợp lệ.');
    if (!advanceReason.trim()) return alert('Vui lòng nhập lý do ứng lương.');
    setAdvanceSaving(true);
    try {
      await api.tamUng.request({ Ngay: todayKey(), SoTien: amount, LyDo: advanceReason.trim() });
      alert('Đã gửi yêu cầu ứng lương. Khoản ứng chỉ được khấu trừ sau khi Admin duyệt.');
      setShowAdvanceForm(false); setAdvanceAmount(''); setAdvanceReason('');
      await loadAdvances();
    } catch (error: any) { alert(error.message || 'Không gửi được yêu cầu ứng lương.'); }
    finally { setAdvanceSaving(false); }
  };

  return (
    <div className="space-y-6 animate-fade-in pb-12">
      {isFreelancer && (
        <div className="bg-gradient-to-r from-stone-900 via-stone-800 to-stone-900 text-white p-5 rounded-2xl border border-[#c5a059]/50 shadow-md flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="p-3 rounded-xl bg-[#c5a059]/20 border border-[#c5a059]/40 text-[#dfc79f]"><Sparkles className="w-6 h-6"/></div>
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-[#dfc79f]">Kê khai thu nhập hằng ngày</p>
              <p className="text-sm font-semibold mt-1">Gửi tiền show và hoa hồng để Admin duyệt</p>
            </div>
          </div>
          <button type="button" onClick={onOpenDailyClaim} className="px-5 py-3 bg-[#bf954f] hover:bg-[#a97d3e] rounded-xl text-white text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-2"><Sparkles className="w-4 h-4"/> Kê khai ngay</button>
        </div>
      )}
      {/* Header */}
      <div className="bg-white p-4 sm:p-5 rounded-2xl border border-[#E7DFD5] shadow-sm flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold font-bridal text-stone-900 flex items-center gap-2">
            <DollarSign className="w-5 h-5 text-[#bf954f]" />
            Lương của tôi
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button type="button" onClick={() => { setShowAdvanceForm(true); void loadAdvances(); }} className="px-4 py-2.5 bg-[#a97d3e] hover:bg-[#8f682f] text-white rounded-xl text-xs font-bold uppercase tracking-wider flex items-center gap-2"><DollarSign className="w-4 h-4" /> Ứng lương</button>
          <span className="font-semibold text-stone-600">Chọn kỳ lương:</span>
          <select
            value={selectedPayslip?.LuongID || ''}
            onChange={(e) => {
              const found = payrollList.find((l) => l.LuongID === e.target.value);
              if (found) setSelectedPayslip(found);
            }}
            className="px-3 py-2 border border-stone-200 rounded-lg focus:ring-1 focus:ring-[#bf954f] bg-white text-xs font-semibold"
          >
            {payrollList.map((l) => (
              <option key={l.LuongID} value={l.LuongID}>
                Tháng {l.Thang} ({l.TrangThai} - {l.ThucLanh.toLocaleString('vi-VN')} đ)
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="bg-white p-4 rounded-2xl border border-[#E7DFD5] shadow-sm">
        <div className="flex items-center justify-between gap-3 mb-3"><h2 className="text-sm font-bold text-stone-800">Lịch sử ứng lương tháng {advanceMonth}</h2><button type="button" onClick={() => void loadAdvances()} className="text-xs text-[#a97d3e] font-semibold">Làm mới</button></div>
        {advanceLoading ? <p className="text-xs text-stone-400">Đang tải...</p> : monthAdvances.length === 0 ? <p className="text-xs text-stone-400">Chưa có yêu cầu ứng lương trong tháng {advanceMonth}.</p> : <div className="space-y-2">{monthAdvances.map(item => <div key={item.TamUngID} className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 pb-2 text-xs"><div><p className="font-semibold text-stone-800">{item.Ngay} · {item.LyDo || 'Ứng lương'}</p><p className="text-stone-400">{item.TrangThai || 'Đã duyệt'}{item.LyDoTuChoi ? ' · '+item.LyDoTuChoi : ''}</p></div><span className="font-mono font-bold text-orange-700">{Number(item.SoTien).toLocaleString('vi-VN')} đ</span></div>)}</div>}
      </div>
      {showAdvanceForm && <div className="fixed inset-0 z-[150] flex items-center justify-center bg-black/50 p-4"><form onSubmit={submitAdvance} className="w-full max-w-md bg-white rounded-2xl p-6 space-y-4 shadow-2xl"><div className="flex justify-between items-center"><h2 className="text-lg font-bold text-stone-900">Yêu cầu ứng lương</h2><button type="button" onClick={() => setShowAdvanceForm(false)}><X className="w-5 h-5" /></button></div><p className="text-xs text-stone-500">Yêu cầu sẽ chờ Admin duyệt. Chỉ khoản được duyệt mới khấu trừ vào tổng lương và hoa hồng khi tính thực lãnh.</p><div><label className="block text-xs font-semibold mb-1">Số tiền muốn ứng (VNĐ)</label><input required inputMode="numeric" value={advanceAmount} onChange={e => setAdvanceAmount(e.target.value)} placeholder="VD: 2.000.000" className="w-full px-3 py-2 border rounded-lg" /></div><div><label className="block text-xs font-semibold mb-1">Lý do ứng lương</label><textarea required value={advanceReason} onChange={e => setAdvanceReason(e.target.value)} placeholder="Nhập lý do..." className="w-full px-3 py-2 border rounded-lg" rows={3} /></div><div className="flex justify-end gap-2"><button type="button" onClick={() => setShowAdvanceForm(false)} className="px-4 py-2 border rounded-lg">Hủy</button><button disabled={advanceSaving} type="submit" className="px-4 py-2 bg-stone-900 text-white rounded-lg font-bold">{advanceSaving ? 'ĐANG GỬI...' : 'GỬI YÊU CẦU'}</button></div></form></div>}
      {payrollList.length === 0 ? (
        <div className="bg-white p-12 rounded-2xl border border-[#E7DFD5] text-center space-y-3">
          <DollarSign className="w-12 h-12 mx-auto text-stone-300" />
          <h3 className="text-lg font-bold font-bridal text-stone-700">Chưa Có Phiếu Lương</h3>
          <p className="text-xs text-stone-500 max-w-sm mx-auto">
            Bảng lương của bạn đang được phòng quản trị tổng hợp hoặc sẽ được tạo tự động vào ngày 1 hàng tháng.
          </p>
        </div>
      ) : selectedPayslip ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Main Payslip Card */}
          <div id="employee-payslip-area" className="lg:col-span-2 bg-white rounded-3xl border border-[#E7DFD5] shadow-lg overflow-hidden p-6 sm:p-8 space-y-6">
            {/* Bridal Banner Header */}
            <div className="flex items-center justify-between pb-6 border-b border-stone-200">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-widest text-[#a97d3e]">
                  Hanh Pham Bridal • Studio Cao Cấp
                </span>
                <h2 className="text-2xl font-bold font-bridal text-stone-900 mt-0.5">
                  PHIẾU BÁO LƯƠNG THÁNG {selectedPayslip.Thang}
                </h2>
                <p className="text-xs text-stone-400 font-mono">Mã phiếu: {selectedPayslip.LuongID}</p>
              </div>

              <div className="flex flex-col items-end gap-1">
                <span
                  className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider ${
                    selectedPayslip.TrangThai === 'Đã thanh toán'
                      ? 'bg-emerald-100 text-emerald-800'
                      : selectedPayslip.TrangThai === 'Đã duyệt'
                      ? 'bg-blue-100 text-blue-800'
                      : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {selectedPayslip.TrangThai === 'Đã thanh toán' ? (
                    <CheckCircle className="w-3.5 h-3.5" />
                  ) : (
                    <Clock className="w-3.5 h-3.5" />
                  )}
                  {selectedPayslip.TrangThai}
                </span>
                <button
                  type="button"
                  onClick={() => void downloadPayslipPdf()}
                  disabled={pdfLoading}
                  className="flex items-center gap-1.5 mt-1 px-3 py-1.5 bg-stone-900 hover:bg-stone-800 disabled:opacity-60 text-white rounded-lg text-[11px] font-semibold transition"
                >
                  {pdfLoading ? (
                    <span className="animate-spin w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  <span>{pdfLoading ? 'Đang tạo...' : 'Tải PDF'}</span>
                </button>
              </div>
            </div>

            {/* Employee Quick Info Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 p-4 bg-[#FAF8F5] rounded-2xl border border-[#E7DFD5] text-xs">
              <div>
                <span className="text-stone-400">Nhân viên:</span>
                <p className="font-bold text-stone-900 mt-0.5">{selectedPayslip.HoTen}</p>
              </div>
              <div>
                <span className="text-stone-400">Chức vụ:</span>
                <p className="font-medium text-stone-800 mt-0.5">{currentUser.ChucVu}</p>
              </div>
              <div>
                <span className="text-stone-400">Công & Giờ làm việc:</span>
                <p className="font-bold font-mono text-stone-800 mt-0.5">
                  {selectedPayslip.SoNgayCong}{selectedPayslip.NgayCongChuan ? ` / ${selectedPayslip.NgayCongChuan}` : ''} công ({selectedPayslip.SoGioLam} giờ)
                </p>
              </div>
            </div>

            {/* Income Breakdown */}
            <div className="space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-stone-500">
                Chi tiết thu nhập & khấu trừ
              </h3>

              <div className="divide-y divide-stone-100 text-xs">
                <div className="flex justify-between py-2.5">
                  <span className="text-stone-600">1. Lương cơ bản theo hợp đồng</span>
                  <span className="font-mono font-semibold text-stone-900">
                    {selectedPayslip.LuongCoBan.toLocaleString('vi-VN')} đ
                  </span>
                </div>

                <div className="flex justify-between py-2.5">
                  <span className="text-stone-600">2. Phụ cấp công việc (Ăn trưa, xăng xe)</span>
                  <span className="font-mono font-semibold text-emerald-700">
                    +{selectedPayslip.PhuCap.toLocaleString('vi-VN')} đ
                  </span>
                </div>

                <div className="flex justify-between py-2.5">
                  <span className="text-stone-600">3. Thưởng thành tích & KPI</span>
                  <span className="font-mono font-semibold text-emerald-700">
                    +{selectedPayslip.Thuong.toLocaleString('vi-VN')} đ
                  </span>
                </div>

                <div className="flex justify-between py-2.5 bg-[#FAF8F5]/60 px-2 rounded-lg">
                  <span className="font-semibold text-stone-800 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-[#bf954f]" />
                    4. Hoa hồng hợp đồng váy cưới / makeup đã duyệt
                  </span>
                  <span className="font-mono font-bold text-[#a97d3e]">
                    +{selectedPayslip.HoaHong.toLocaleString('vi-VN')} đ
                  </span>
                </div>

                <div className="flex justify-between gap-3 py-2.5">
                  <span className="text-stone-600">
                    5. Khấu trừ theo chấm công
                    {selectedPayslip.DienGiaiChamCong && (
                      <span className="mt-0.5 block text-[10px] leading-snug text-stone-400">{selectedPayslip.DienGiaiChamCong}</span>
                    )}
                  </span>
                  <span className="font-mono text-rose-600 shrink-0">
                    -{Number(selectedPayslip.KhauTruChamCong || 0).toLocaleString('vi-VN')} đ
                  </span>
                </div>

                <div className="flex justify-between py-2.5">
                  <span className="text-stone-600">6. Phạt vi phạm nội quy khác</span>
                  <span className="font-mono text-rose-600">
                    -{selectedPayslip.Phat.toLocaleString('vi-VN')} đ
                  </span>
                </div>

                <div className="flex justify-between py-2.5">
                  <span className="text-stone-600">7. Tạm ứng lương trong kỳ</span>
                  <span className="font-mono text-rose-600">
                    -{selectedPayslip.TamUng.toLocaleString('vi-VN')} đ
                  </span>
                </div>
              </div>
            </div>

            {/* Total Net Pay */}
            <div className="p-5 bg-gradient-to-r from-stone-900 to-stone-800 text-white rounded-2xl flex items-center justify-between shadow-md">
              <div>
                <span className="text-[10px] uppercase font-bold tracking-widest text-[#dfc79f]">
                  THỰC LÃNH VỀ TÀI KHOẢN (NET)
                </span>
                <p className="text-2xl sm:text-3xl font-bold font-mono text-white mt-0.5">
                  {selectedPayslip.ThucLanh.toLocaleString('vi-VN')} VNĐ
                </p>
              </div>
              <div className="text-right text-xs text-stone-300">
                <p>Trạng thái: <span className="font-bold text-[#dfc79f]">{selectedPayslip.TrangThai}</span></p>
                {selectedPayslip.NgayThanhToan && (
                  <p className="text-[10px] text-stone-400 mt-1">
                    Đã chuyển khoản: {new Date(selectedPayslip.NgayThanhToan).toLocaleDateString('vi-VN')}
                  </p>
                )}
              </div>
            </div>

            {selectedPayslip.GhiChu && (
              <p className="text-xs text-stone-500 italic bg-stone-50 p-3 rounded-xl border border-stone-200">
                Ghi chú từ quản trị viên: {selectedPayslip.GhiChu}
              </p>
            )}
          </div>

          {/* Side History List */}
          <div className="space-y-4">
            <h3 className="text-sm font-bold font-bridal text-stone-900 uppercase tracking-wider">
              LỊCH SỬ CÁC THÁNG
            </h3>

            <div className="space-y-2">
              {payrollList.map((l) => (
                <button
                  key={l.LuongID}
                  type="button"
                  onClick={() => setSelectedPayslip(l)}
                  className={`w-full p-4 rounded-2xl border text-left transition flex items-center justify-between ${
                    selectedPayslip?.LuongID === l.LuongID
                      ? 'bg-stone-900 text-white border-stone-900 shadow-md'
                      : 'bg-white hover:bg-stone-50 border-[#E7DFD5] text-stone-800'
                  }`}
                >
                  <div>
                    <span className="text-xs font-bold uppercase tracking-wider">
                      Tháng {l.Thang}
                    </span>
                    <p
                      className={`text-sm font-bold font-mono mt-0.5 ${
                        selectedPayslip?.LuongID === l.LuongID ? 'text-[#dfc79f]' : 'text-stone-900'
                      }`}
                    >
                      {l.ThucLanh.toLocaleString('vi-VN')} đ
                    </p>
                  </div>
                  <span
                    className={`text-[10px] px-2 py-0.5 rounded-full font-bold uppercase ${
                      l.TrangThai === 'Đã thanh toán'
                        ? 'bg-emerald-100 text-emerald-800'
                        : l.TrangThai === 'Đã duyệt'
                        ? 'bg-blue-100 text-blue-800'
                        : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {l.TrangThai}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
};
