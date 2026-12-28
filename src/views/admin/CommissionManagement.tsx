import React, { useEffect, useRef, useState } from 'react';
import { formatMoney, formatNumber } from '../../utils/format';
import {
  Award,
  Plus,
  CheckCircle,
  XCircle,
  Trash2,
  Edit2,
  Download,
  DollarSign,
  Calendar,
  Sparkles,
  AlertCircle,
  X,
  Image as ImageIcon,
  Camera,
  Clock,
  User,
  Upload,
} from 'lucide-react';
import type { HoaHong, NhanVien, LoaiKhoanThuNhap, TrangThaiHoaHong } from '../../types';
import { ConfirmationModal } from '../../components/ConfirmationModal';
import { MoneyInput } from '../../components/MoneyInput';
import { api } from '../../api';
import { useOptimisticList } from '../../utils/optimistic';
import { formatMonthKeyLabel, todayKey } from '../../utils/month';
import { calcIncome, type IncomeRule } from '../../utils/incomeRules';
import { useIncomeRules } from '../../utils/useIncomeRules';

interface CommissionManagementProps {
  commissionList: HoaHong[];
  /** Tháng đang xem (YYYY-MM), dùng chung với bảng lương. */
  month: string;
  staffList: NhanVien[];
  onRefresh: () => void;
  /** Light refresh of payroll only, after an approval changed a payslip. */
  onPayrollChanged?: () => void;
}

export const CommissionManagement: React.FC<CommissionManagementProps> = ({
  commissionList,
  month: selectedMonth,
  staffList,
  onRefresh,
  onPayrollChanged,
}) => {
  const [selectedStaffId, setSelectedStaffId] = useState<string>('');
  const [selectedBranch, setSelectedBranch] = useState<string>('ALL');
  const [selectedStatus, setSelectedStatus] = useState<string>('ALL');
  const [showPendingQueue, setShowPendingQueue] = useState(false);
  const [editingCommission, setEditingCommission] = useState<HoaHong | null>(null);
  const [selectedType, setSelectedType] = useState<string>('ALL');
  const [modalOpen, setModalOpen] = useState(false);
  const [customShowTask, setCustomShowTask] = useState(false);
  const [deleteConfirmHH, setDeleteConfirmHH] = useState<HoaHong | null>(null);
  const [approveConfirmHH, setApproveConfirmHH] = useState<{ hh: HoaHong; dongY: boolean } | null>(null);
  const [approveError, setApproveError] = useState<string | null>(null);
  // Reflect a completed server-side review locally; avoid a full app-wide reload
  // (which can freeze the mobile screen when the commission ledger is large).
  // Approve/reject shows the new status instantly and rolls back on failure.
  const { list: currentCommissionList, run: runCommissionAction } = useOptimisticList<HoaHong>(commissionList, (item) => item.HoaHongID);
  const [previewImage, setPreviewImage] = useState<string | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);

  const stopCamera = () => {
    cameraStreamRef.current?.getTracks().forEach((track) => track.stop());
    cameraStreamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  };

  const openCamera = async () => {
    setCameraError(null);
    setCameraOpen(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 1280 } },
        audio: false,
      });
      cameraStreamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
    } catch {
      setCameraError('Không thể mở camera. Hãy cấp quyền Camera cho trình duyệt rồi thử lại.');
    }
  };

  const captureProofPhoto = () => {
    const video = videoRef.current;
    if (!video || video.readyState < 2 || video.videoWidth === 0) {
      setCameraError('Camera chưa sẵn sàng. Vui lòng chờ 1–2 giây rồi chụp lại.');
      return;
    }
    const canvas = document.createElement('canvas');
    // Keep proof photos readable while limiting Base64 payload size. Smaller
    // images reduce Firestore serialization, network transfer and mobile load time.
    // Existing stored photos are untouched; this applies only to new captures.
    const maxSize = 960;
    const scale = Math.min(1, maxSize / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.62);
    setFormData((prev) => ({ ...prev, AnhChungTu: dataUrl }));
    stopCamera();
    setCameraOpen(false);
  };

  useEffect(() => () => stopCamera(), []);

  // Form state
  const [formData, setFormData] = useState({
    NhanVienID: staffList[0]?.NhanVienID || 'NV002',
    ChiNhanh: 'HP_DONG_XOAI',
    Ngay: todayKey(),
    NoiDung: '',
    LoaiKhoan: 'Hoa Hồng' as LoaiKhoanThuNhap,
    DoanhThu: 20000000,
    TyLeHoaHong: 5,
    SoTienHoaHong: 1000000,
    CongViecID: '',
    AnhChungTu: '',
    GhiChu: '',
    TrangThaiThanhToan: 'Chưa thanh toán' as 'Đã thanh toán' | 'Chưa thanh toán',
    PhuongThucThanhToan: '' as '' | 'Chuyển khoản' | 'Tiền mặt',
  });

  // Bảng giá & công thức chỉnh ở tab "Giá & công thức"
  const { rules, error: rulesError, retry: retryRules } = useIncomeRules(modalOpen);
  const usableRules = (kind: LoaiKhoanThuNhap) => (rules || []).filter((rule) => rule.kind === kind && (rule.active || rule.id === formData.CongViecID));
  const ruleOf = (id: string) => (rules || []).find((rule) => rule.id === id);
  const calcFor = (rule: IncomeRule, data: typeof formData) => {
    try {
      return calcIncome(rule, { chiNhanh: data.ChiNhanh, ngay: data.Ngay, nhom: staffList.find((nv) => nv.NhanVienID === data.NhanVienID)?.Quyen, doanhThu: data.DoanhThu });
    } catch {
      return null;
    }
  };
  const activeRule = ruleOf(formData.CongViecID);
  const activeResult = activeRule ? calcFor(activeRule, formData) : null;
  /** Đổi form và tính lại tiền, trừ khi Admin đã tự sửa khác công thức (hoặc phiếu cũ theo giá cũ). */
  const changeForm = (patch: Partial<typeof formData>, force = false) => setFormData((prev) => {
    const next = { ...prev, ...patch };
    const rule = ruleOf(next.CongViecID);
    // Loại đã bị xóa khỏi bảng: chuyển sang tự nhập để số tiền vẫn theo doanh thu mới.
    if (!rule) return force && rules ? { ...next, CongViecID: '' } : next;
    const followsRule = calcFor(rule, prev)?.amount === prev.SoTienHoaHong;
    return force || followsRule ? { ...next, SoTienHoaHong: calcFor(rule, next)?.amount || 0 } : next;
  });

  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Filtered list

  const filteredList = currentCommissionList.filter((hh) => {
    // Pending review queue is global: never hide an employee's request
    // because the current month, staff, branch or category filters differ.
    const matchStaff = showPendingQueue || !selectedStaffId || hh.NhanVienID === selectedStaffId;
    const matchBranch = showPendingQueue || selectedBranch === 'ALL' || hh.ChiNhanh === selectedBranch;
    const matchStatus = showPendingQueue ? hh.TrangThai === 'Chờ duyệt' : (selectedStatus === 'ALL' || hh.TrangThai === selectedStatus);
    const matchMonth = showPendingQueue || (hh.Ngay || '').startsWith(selectedMonth);
    const isShow = hh.LoaiKhoan === 'Tiền Show' || hh.NoiDung.includes('Tiền Show');
    const matchType =
      showPendingQueue ||
      selectedType === 'ALL' ||
      (selectedType === 'Tiền Show' && isShow) ||
      (selectedType === 'Hoa Hồng' && !isShow);

    return matchStaff && matchBranch && matchStatus && matchType && matchMonth;
  });

  // Calculate metrics
  const pendingList = currentCommissionList.filter((hh) => hh.TrangThai === 'Chờ duyệt');
  const totalPendingMoney = pendingList.reduce((sum, hh) => sum + hh.SoTienHoaHong, 0);

  // Monthly commission summary by employee, independent of the detail-table filters.
  const monthlyCommissionRecords = currentCommissionList.filter((hh) =>
    (hh.Ngay || '').startsWith(selectedMonth) &&
    (selectedBranch === 'ALL' || hh.ChiNhanh === selectedBranch)
  );
  const commissionStats = staffList.map((staff) => {
    const records = monthlyCommissionRecords.filter((hh) => hh.NhanVienID === staff.NhanVienID);
    const approved = records.filter((hh) => hh.TrangThai === 'Đã duyệt');
    const pending = records.filter((hh) => hh.TrangThai === 'Chờ duyệt');
    const showRecords = records.filter((hh) => hh.LoaiKhoan === 'Tiền Show' || hh.NoiDung.includes('Tiền Show'));
    const hoaHongRecords = records.filter((hh) => hh.LoaiKhoan !== 'Tiền Show' && !hh.NoiDung.includes('Tiền Show'));
    const sum = (items: HoaHong[]) => items.reduce((total, item) => total + Number(item.SoTienHoaHong || 0), 0);
    return {
      id: staff.NhanVienID,
      name: staff.HoTen,
      count: records.length,
      show: sum(showRecords),
      hoaHong: sum(hoaHongRecords),
      approved: sum(approved),
      pending: sum(pending),
      total: sum(records),
    };
  }).filter((item) => item.count > 0);
  const commissionStatsTotal = commissionStats.reduce((acc, item) => ({
    count: acc.count + item.count,
    show: acc.show + item.show,
    hoaHong: acc.hoaHong + item.hoaHong,
    approved: acc.approved + item.approved,
    pending: acc.pending + item.pending,
    total: acc.total + item.total,
  }), { count: 0, show: 0, hoaHong: 0, approved: 0, pending: 0, total: 0 });

  // Computed amount for form preview
  const computedAmount =
    formData.LoaiKhoan === 'Tiền Show' || formData.CongViecID
      ? formData.SoTienHoaHong
      : (Number(formData.TyLeHoaHong) > 0 ? Math.round((Number(formData.DoanhThu) * Number(formData.TyLeHoaHong)) / 100) : Number(formData.SoTienHoaHong || 0));

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.NoiDung.trim()) {
      setFormError('Vui lòng nhập nội dung hợp đồng hoặc dịch vụ.');
      return;
    }
    setSaving(true);
    setFormError(null);

    try {
      if (!['HP_DONG_XOAI', 'HP_BINH_LONG'].includes(formData.ChiNhanh)) throw new Error('Vui lòng chọn chi nhánh.');
      if (!(computedAmount > 0)) throw new Error('Số tiền ghi nhận phải lớn hơn 0.');
      if (editingCommission) {
        await api.commission.update(editingCommission.HoaHongID, {
          NhanVienID: formData.NhanVienID, Ngay: formData.Ngay, NoiDung: formData.NoiDung, ChiNhanh: formData.ChiNhanh as 'HP_DONG_XOAI' | 'HP_BINH_LONG',
          LoaiKhoan: formData.LoaiKhoan, DoanhThu: formData.DoanhThu,
          TyLeHoaHong: formData.TyLeHoaHong, SoTienHoaHong: computedAmount, CongViecID: formData.CongViecID, GhiChu: formData.GhiChu,
          TrangThaiThanhToan: formData.TrangThaiThanhToan, PhuongThucThanhToan: formData.PhuongThucThanhToan,
        });
      } else {
        await api.commission.create({ ...formData, SoTienHoaHong: computedAmount });
      }
      setModalOpen(false);
      setEditingCommission(null);
      onRefresh();
    } catch (err: any) {
      setFormError(err.message || (editingCommission ? 'Lỗi khi sửa hoa hồng' : 'Lỗi khi tạo hoa hồng'));
    } finally {
      setSaving(false);
    }
  };

  const openEditCommission = (hh: HoaHong) => {
    setEditingCommission(hh);
    setCustomShowTask(hh.LoaiKhoan === 'Tiền Show' && !hh.CongViecID);
    setFormData({ NhanVienID: hh.NhanVienID, ChiNhanh: hh.ChiNhanh || 'HP_DONG_XOAI', Ngay: hh.Ngay, NoiDung: hh.NoiDung, LoaiKhoan: hh.LoaiKhoan || 'Hoa Hồng', DoanhThu: Number(hh.DoanhThu || 0), TyLeHoaHong: Number(hh.TyLeHoaHong || 0), SoTienHoaHong: Number(hh.SoTienHoaHong || 0), CongViecID: hh.CongViecID || '', AnhChungTu: hh.AnhChungTu || '', GhiChu: hh.GhiChu || '', TrangThaiThanhToan: hh.TrangThaiThanhToan || 'Chưa thanh toán', PhuongThucThanhToan: hh.PhuongThucThanhToan || '' });
    setFormError(null);
    setModalOpen(true);
  };

  const handleApproveAction = async () => {
    if (!approveConfirmHH) return;
    const { hh, dongY } = approveConfirmHH;
    const nextStatus: TrangThaiHoaHong = dongY ? 'Đã duyệt' : 'Từ chối';
    // Close the confirmation and show the new status immediately. The server
    // still syncs the payslip; if it fails the row rolls back with an error.
    setApproveConfirmHH(null);
    setApproveError(null);
    try {
      await runCommissionAction(
        hh.HoaHongID,
        { TrangThai: nextStatus, NgayDuyet: new Date().toISOString() },
        () => api.commission.approve(hh.HoaHongID, dongY),
        (result) => result?.hoahong
      );
      onPayrollChanged?.();
    } catch (err: any) {
      console.error('[Commission] Approval failed:', err);
      alert(`Chưa ${dongY ? 'duyệt' : 'từ chối'} được khoản "${hh.NoiDung}" của ${hh.HoTen}: ${err?.message || 'Không thể kết nối máy chủ.'}`);
    }
  };

  const handleDelete = async () => {
    if (!deleteConfirmHH) return;
    try {
      await api.commission.delete(deleteConfirmHH.HoaHongID);
      setDeleteConfirmHH(null);
      onRefresh();
    } catch (err: any) {
      alert(err.message || 'Không thể xóa hoa hồng');
    }
  };

  return (
    <div className="space-y-6 animate-fade-in pb-12 font-sans">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-4 sm:p-5 rounded-2xl border border-[#E7DFD5] shadow-sm">
        <div>
          <h1 className="text-xl font-bold font-bridal text-stone-900 flex items-center gap-2">
            <Award className="w-5 h-5 text-[#bf954f]" />
            Hoa hồng & Show
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href={api.system.getExportUrl('hoahong')}
            download
            className="flex items-center gap-2 px-4 py-2 border border-[#E7DFD5] text-stone-700 hover:bg-[#FAF8F5] rounded-xl text-xs font-semibold transition"
          >
            <Download className="w-3.5 h-3.5 text-[#bf954f]" />
            <span>Xuất CSV</span>
          </a>

          <button
            type="button"
            onClick={() => {
              setEditingCommission(null);
              setCustomShowTask(false);
              setFormData({
                ChiNhanh: '',
                NhanVienID: staffList[0]?.NhanVienID || 'NV002',
                Ngay: todayKey(),
                NoiDung: '',
                LoaiKhoan: 'Tiền Show',
                DoanhThu: 20000000,
                TyLeHoaHong: 5,
                SoTienHoaHong: 0,
                CongViecID: '',
                AnhChungTu: '',
                GhiChu: '',
                TrangThaiThanhToan: 'Chưa thanh toán',
                PhuongThucThanhToan: '',
              });
              setFormError(null);
              setModalOpen(true);
            }}
            className="flex items-center gap-2 px-5 py-2.5 bg-stone-900 hover:bg-stone-800 text-white rounded-xl text-xs font-bold uppercase tracking-wider shadow-md hover:shadow-lg transition border border-[#c5a059]/40"
          >
            <Plus className="w-4 h-4 text-[#c5a059]" />
            <span>THÊM TIỀN SHOW / HOA HỒNG</span>
          </button>
        </div>
      </div>

      {/* PENDING NOTIFICATION STRIP FOR ADMIN */}
      {pendingList.length > 0 && (
        <div className="p-4 bg-gradient-to-r from-amber-500/10 via-amber-500/5 to-transparent border border-amber-300 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-amber-500 text-white shadow-sm animate-pulse">
              <Clock className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs font-bold text-amber-900 uppercase tracking-wide">
                Có {pendingList.length} phiếu kê khai đang chờ Admin phê duyệt!
              </p>
              <p className="text-xs text-amber-700 mt-0.5">
                Tổng số tiền chờ duyệt: <strong>{formatNumber(totalPendingMoney)} VNĐ</strong>. Duyệt xong sẽ tự cộng vào lương, trừ khoản đã trả riêng.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => { setShowPendingQueue(true); setSelectedStatus('Chờ duyệt'); setSelectedStaffId(''); }}
            className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold uppercase tracking-wider transition shadow-sm whitespace-nowrap"
          >
            Xem phiếu chờ duyệt
          </button>
        </div>
      )}

      {/* Overall commission summary for all employees */}
      <section className="overflow-hidden rounded-2xl border border-[#E7DFD5] bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E7DFD5] px-4 py-3">
          <div>
            <h2 className="font-bold text-stone-900">Tổng hợp hoa hồng toàn studio</h2>
            <p className="text-[11px] text-stone-500">Số liệu cộng gộp tất cả nhân viên trong tháng đang chọn</p>
          </div>
          <span className="text-xs font-semibold text-stone-600">{formatMonthKeyLabel(selectedMonth)}</span>
        </div>
        <div className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-3 xl:grid-cols-5">
          <div className="rounded-xl bg-[#FAF8F5] p-3">
            <p className="text-[10px] font-semibold uppercase text-stone-500">Tổng số phiếu</p>
            <p className="mt-1 text-xl font-bold tabular-nums text-stone-900">{commissionStatsTotal.count}</p>
          </div>
          <div className="rounded-xl bg-[#FAF8F5] p-3">
            <p className="text-[10px] font-semibold uppercase text-stone-500">Tiền show</p>
            <p className="mt-1 text-lg font-bold tabular-nums text-stone-900">{formatNumber(commissionStatsTotal.show)} đ</p>
          </div>
          <div className="rounded-xl bg-[#FAF8F5] p-3">
            <p className="text-[10px] font-semibold uppercase text-stone-500">Hoa hồng hợp đồng</p>
            <p className="mt-1 text-lg font-bold tabular-nums text-stone-900">{formatNumber(commissionStatsTotal.hoaHong)} đ</p>
          </div>
          <div className="rounded-xl bg-emerald-50 p-3">
            <p className="text-[10px] font-semibold uppercase text-emerald-700">Đã duyệt</p>
            <p className="mt-1 text-lg font-bold tabular-nums text-emerald-800">{formatNumber(commissionStatsTotal.approved)} đ</p>
          </div>
          <div className="rounded-xl bg-amber-50 p-3">
            <p className="text-[10px] font-semibold uppercase text-amber-700">Chờ duyệt</p>
            <p className="mt-1 text-lg font-bold tabular-nums text-amber-800">{formatNumber(commissionStatsTotal.pending)} đ</p>
          </div>
          <div className="col-span-2 rounded-xl border border-[#E7DFD5] bg-white p-3 sm:col-span-1">
            <p className="text-[10px] font-semibold uppercase text-stone-500">Tổng đề nghị</p>
            <p className="mt-1 text-xl font-bold tabular-nums text-stone-900">{formatNumber(commissionStatsTotal.total)} đ</p>
          </div>
        </div>
      </section>

      {/* Filters: employee, status and type; the month comes from the payroll screen */}
      <div className="bg-white p-4 rounded-xl border border-[#E7DFD5] shadow-sm flex flex-col gap-3 text-xs">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <label className="font-semibold text-stone-600">Nhân viên
            <select value={selectedStaffId} onChange={(e) => { setSelectedStaffId(e.target.value); setShowPendingQueue(false); }} className="mt-1 w-full px-3 py-2 border border-stone-200 rounded-lg bg-white font-normal">
              <option value="">Tất cả nhân viên</option>
              {staffList.map((staff) => <option key={staff.NhanVienID} value={staff.NhanVienID}>{staff.HoTen}</option>)}
            </select>
          </label>
          <label className="font-semibold text-stone-600">Trạng thái
            <select value={selectedStatus} onChange={(e) => setSelectedStatus(e.target.value)} className="mt-1 w-full px-3 py-2 border border-stone-200 rounded-lg bg-white font-normal">
              <option value="ALL">Tất cả</option><option value="Chờ duyệt">Chờ duyệt ({pendingList.length})</option><option value="Đã duyệt">Đã duyệt</option><option value="Từ chối">Từ chối</option>
            </select>
          </label>
          <label className="font-semibold text-stone-600">Loại khoản
            <select value={selectedType} onChange={(e) => setSelectedType(e.target.value)} className="mt-1 w-full px-3 py-2 border border-stone-200 rounded-lg bg-white font-normal">
              <option value="ALL">Tất cả</option><option value="Tiền Show">Tiền Show</option><option value="Hoa Hồng">Hoa Hồng</option>
            </select>
          </label>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] text-stone-500">{showPendingQueue ? 'Danh sách tất cả phiếu đang chờ duyệt (mọi tháng) để không bỏ sót phiếu cũ chưa duyệt.' : 'Khoản ghi "Đã thanh toán" là đã trả riêng, không cộng vào lương.'}</p>
          {showPendingQueue && <button type="button" onClick={() => { setShowPendingQueue(false); setSelectedStaffId(''); setSelectedStatus('ALL'); }} className="rounded-lg bg-stone-900 px-3 py-2 text-xs font-semibold text-white">Quay lại theo nhân viên</button>}
        </div>
      </div>

      {/* Commission Table */}
      <div className="bg-white rounded-2xl border border-[#E7DFD5] shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#FAF8F5] text-stone-500 uppercase tracking-wider border-b border-[#E7DFD5]">
              <tr>
                <th className="px-5 py-3.5 font-semibold">Nhân viên</th>
                <th className="px-5 py-3.5 font-semibold">Ngày</th>
                <th className="px-5 py-3.5 font-semibold">Phân Loại</th>
                <th className="px-5 py-3.5 font-semibold">Nội Dung Chi Tiết</th>
                <th className="px-5 py-3.5 font-semibold">Số Tiền Đề Nghị</th>
                <th className="px-5 py-3.5 font-semibold">Ảnh Chứng Từ</th>
                <th className="px-5 py-3.5 font-semibold">Trạng Thái</th>
                <th className="px-5 py-3.5 font-semibold text-right">Phê Duyệt</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E7DFD5]">
              {filteredList.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-5 py-10 text-center text-stone-400">
                    Chưa có bản ghi tiền show hoặc hoa hồng nào phù hợp.
                  </td>
                </tr>
              ) : (
                filteredList.map((hh) => {
                  const isShow = hh.LoaiKhoan === 'Tiền Show' || hh.NoiDung.includes('Tiền Show');
                  return (
                    <tr key={hh.HoaHongID} className="hover:bg-[#FAF8F5] transition">
                      <td className="px-5 py-4">
                        <p className="font-bold text-stone-900">{hh.HoTen}</p>
                        <p className="text-[10px] text-stone-400 font-mono">{hh.NhanVienID}</p>
                      </td>
                      <td className="px-5 py-4 font-mono text-stone-700 whitespace-nowrap">
                        {new Date(hh.Ngay).toLocaleDateString('vi-VN')}
                      </td>
                      <td className="px-5 py-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider ${
                            isShow
                              ? 'bg-purple-100 text-purple-800 border border-purple-200'
                              : 'bg-[#FAF8F5] text-[#a97d3e] border border-[#ebdcc3]'
                          }`}
                        >
                          {isShow ? 'Tiền Show' : 'Hoa Hồng'}
                        </span>
                      </td>
                      <td className="px-5 py-4 max-w-[260px]">
                        <p className="font-medium text-stone-900">{hh.NoiDung}</p>
                        {hh.DienGiai && <p className="mt-0.5 text-[10px] text-stone-500">{hh.DienGiai}</p>}
                        <div className="flex items-center gap-2 mt-0.5">
                          {hh.TaoBoi === 'Nhân viên' && (
                            <span className="text-[9px] px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 font-medium border border-amber-200">
                              Kê khai bởi Nhân viên
                            </span>
                          )}
                          {hh.TrangThaiThanhToan === 'Đã thanh toán' && (
                            <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[9px] font-medium text-emerald-700">Đã trả riêng</span>
                          )}
                          {hh.GhiChu && <span className="text-[10px] text-stone-400 italic truncate">{hh.GhiChu}</span>}
                        </div>
                      </td>
                      <td className="px-5 py-4 font-mono font-bold text-[#a97d3e] text-sm whitespace-nowrap">
                        +{formatNumber(hh.SoTienHoaHong)} đ
                      </td>
                      <td className="px-5 py-4 whitespace-nowrap">
                        {hh.AnhChungTu ? (
                          <button
                            type="button"
                            onClick={() => setPreviewImage(hh.AnhChungTu!)}
                            className="p-1 rounded-lg border border-stone-200 hover:border-[#bf954f] flex items-center gap-1 text-[11px] text-stone-600 hover:text-stone-900 transition"
                            title="Bấm để xem ảnh chứng từ"
                          >
                            <ImageIcon className="w-3.5 h-3.5 text-[#bf954f]" />
                            <span>Xem ảnh</span>
                          </button>
                        ) : (
                          <span className="text-stone-300">--</span>
                        )}
                      </td>
                      <td className="px-5 py-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                            hh.TrangThai === 'Đã duyệt'
                              ? 'bg-emerald-100 text-emerald-800'
                              : hh.TrangThai === 'Chờ duyệt'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-rose-100 text-rose-800'
                          }`}
                        >
                          {hh.TrangThai}
                        </span>
                      </td>
                      <td className="px-5 py-4 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1.5">
                          {hh.TrangThai === 'Chờ duyệt' && (
                            <>
                              <button
                                type="button"
                                onClick={() => setApproveConfirmHH({ hh, dongY: true })}
                                className="px-3 py-1 bg-stone-900 hover:bg-stone-800 text-[#dfc79f] rounded-lg font-bold text-[10px] uppercase transition border border-[#c5a059]/60 shadow-sm"
                              >
                                {hh.TrangThaiThanhToan === 'Đã thanh toán' ? 'DUYỆT' : 'DUYỆT & CỘNG LƯƠNG'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setApproveConfirmHH({ hh, dongY: false })}
                                className="px-2.5 py-1 bg-stone-100 hover:bg-stone-200 text-stone-700 rounded-lg font-bold text-[10px] uppercase transition"
                              >
                                Từ chối
                              </button>
                            </>
                          )}
                          <button type="button" onClick={() => openEditCommission(hh)} className="p-1.5 text-stone-500 hover:text-[#a97d3e] rounded-lg transition" title="Sửa phiếu"><Edit2 className="w-3.5 h-3.5" /></button>
                          <button
                            type="button"
                            onClick={() => setDeleteConfirmHH(hh)}
                            className="p-1.5 text-stone-400 hover:text-rose-600 rounded-lg transition"
                            title="Xóa bản ghi"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal: Admin creates Show Fee or Commission */}
      {modalOpen && (
        <div className="fixed inset-0 z-[150] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-fade-in">
          <div className="w-full max-w-lg bg-white rounded-2xl shadow-2xl border border-[#E7DFD5] overflow-hidden flex flex-col max-h-[92vh]">
            <div className="flex items-center justify-between px-6 py-4 border-b border-[#E7DFD5] bg-[#FAF8F5]">
              <h3 className="text-base font-bold font-bridal text-stone-900 uppercase">
                {editingCommission ? 'CHỈNH SỬA PHIẾU HOA HỒNG' : 'GHI NHẬN TIỀN SHOW / HOA HỒNG MỚI (ADMIN)'}
              </h3>
              <button
                type="button"
                onClick={() => { setModalOpen(false); setEditingCommission(null); }}
                className="p-1.5 text-stone-400 hover:text-stone-700 rounded-full"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-6 overflow-y-auto space-y-4 text-xs">
              {formError && (
                <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl">
                  {formError}
                </div>
              )}

              <section className="rounded-xl border-2 border-amber-500 bg-amber-50 p-4">
                <label className="block text-sm font-bold text-stone-900 mb-2">CHI NHÁNH GHI NHẬN HOA HỒNG *</label>
                <select required value={formData.ChiNhanh} onChange={(e) => changeForm({ ChiNhanh: e.target.value })} className="w-full px-3 py-3 text-base border-2 border-stone-400 rounded-lg bg-white">
                  <option value="">-- Chọn chi nhánh --</option>
                  <option value="HP_DONG_XOAI">HP Đồng Xoài</option>
                  <option value="HP_BINH_LONG">HP Bình Long</option>
                </select>
              </section>
              {/* LoaiKhoan selection */}
              <div>
                <label className="block font-semibold text-stone-700 mb-1">Loại khoản</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => { setCustomShowTask(false); setFormData({ ...formData, LoaiKhoan: 'Tiền Show', NoiDung: '', CongViecID: '', SoTienHoaHong: 0 }); }}
                    className={`py-2 px-3 rounded-lg border text-center font-bold ${
                      formData.LoaiKhoan === 'Tiền Show'
                        ? 'bg-stone-900 text-white border-stone-900'
                        : 'bg-stone-50 border-stone-200 text-stone-700'
                    }`}
                  >
                    Tiền Đi Show
                  </button>
                  <button
                    type="button"
                    onClick={() => { setCustomShowTask(false); changeForm({ LoaiKhoan: 'Hoa Hồng', ...(formData.LoaiKhoan === 'Tiền Show' && formData.CongViecID ? { NoiDung: '' } : {}), CongViecID: usableRules('Hoa Hồng')[0]?.id || '' }, true); }}
                    className={`py-2 px-3 rounded-lg border text-center font-bold ${
                      formData.LoaiKhoan === 'Hoa Hồng'
                        ? 'bg-stone-900 text-white border-stone-900'
                        : 'bg-stone-50 border-stone-200 text-stone-700'
                    }`}
                  >
                    Hoa Hồng Hợp Đồng
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="col-span-2">
                  <label className="block font-semibold text-stone-700 mb-1">
                    Nhân viên thụ hưởng <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={formData.NhanVienID}
                    onChange={(e) => changeForm({ NhanVienID: e.target.value })}
                    className="w-full px-3 py-2 border border-stone-200 rounded-lg focus:ring-1 focus:ring-[#bf954f] bg-white"
                  >
                    {staffList.map((s) => (
                      <option key={s.NhanVienID} value={s.NhanVienID}>
                        {s.HoTen} - {s.ChucVu} ({s.NhanVienID})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="col-span-2">
                  <label className="block font-semibold text-stone-700 mb-1">Nội dung công việc / Tên show cưới <span className="text-rose-500">*</span></label>
                  {formData.LoaiKhoan === 'Tiền Show' ? <>
                    <select required={!customShowTask} disabled={!rules} value={customShowTask ? 'Khác' : formData.CongViecID} onChange={(e) => {
                      const id = e.target.value;
                      const rule = ruleOf(id);
                      setCustomShowTask(id === 'Khác');
                      changeForm({ CongViecID: rule?.id || '', NoiDung: rule?.label || '', SoTienHoaHong: 0 }, true);
                    }} className="w-full px-3 py-2 border border-stone-200 rounded-lg bg-white">
                      <option value="">{rules ? '-- Chọn công việc --' : 'Đang tải bảng giá...'}</option>
                      {rules && formData.CongViecID && !activeRule && <option value={formData.CongViecID}>Công việc đã xóa khỏi bảng</option>}
                      {usableRules('Tiền Show').map((rule) => (
                        <option key={rule.id} value={rule.id}>{rule.label}{rule.price > 0 ? ` — ${formatNumber(rule.price)}đ` : ''}</option>
                      ))}
                      <option value="Khác">Khác (tự nhập)</option>
                    </select>
                    {(customShowTask || (editingCommission && formData.CongViecID)) && <input type="text" required value={formData.NoiDung} onChange={e=>setFormData(prev=>({...prev,NoiDung:e.target.value}))} placeholder="Nhập nội dung công việc" className="mt-2 w-full px-3 py-2 border border-stone-200 rounded-lg" />}
                  </> : <input type="text" required value={formData.NoiDung} onChange={e=>setFormData({...formData,NoiDung:e.target.value})} placeholder="VD: Tên hợp đồng / khách hàng" className="w-full px-3 py-2 border border-stone-200 rounded-lg" />}
                  {!rules && rulesError && <p className="mt-2 text-rose-700">{rulesError} <button type="button" onClick={retryRules} className="font-bold underline">Tải lại</button></p>}
                </div>

                {formData.LoaiKhoan === 'Hoa Hồng' && (
                  <div className="col-span-2">
                    <label className="block font-semibold text-stone-700 mb-1">Cách tính hoa hồng</label>
                    <select value={formData.CongViecID} disabled={!rules} onChange={(e) => changeForm({ CongViecID: e.target.value }, true)} className="w-full px-3 py-2 border border-stone-200 rounded-lg bg-white">
                      {rules && formData.CongViecID && !activeRule && <option value={formData.CongViecID}>Loại đã xóa khỏi bảng</option>}
                      {usableRules('Hoa Hồng').map((rule) => <option key={rule.id} value={rule.id}>{rule.label}</option>)}
                      <option value="">Khác (tự nhập tỷ lệ)</option>
                    </select>
                  </div>
                )}

                <div>
                  <label className="block font-semibold text-stone-700 mb-1">Ngày thực hiện</label>
                  <input
                    type="date"
                    value={formData.Ngay}
                    onChange={(e) => changeForm({ Ngay: e.target.value })}
                    className="w-full px-3 py-2 border border-stone-200 rounded-lg focus:ring-1 focus:ring-[#bf954f]"
                  />
                </div>

                {formData.LoaiKhoan === 'Tiền Show' ? (
                  <div>
                    <label className="block font-semibold text-stone-700 mb-1">Số tiền show (VNĐ)</label>
                    <MoneyInput
                      value={Number(formData.SoTienHoaHong) || 0}
                      onValueChange={(value) => setFormData((prev) => ({ ...prev, SoTienHoaHong: value }))}
                      placeholder="VD: 1.500.000"
                      className="w-full px-3 py-2 border border-stone-200 rounded-lg focus:ring-1 focus:ring-[#bf954f] font-mono font-bold"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="block font-semibold text-stone-700 mb-1">Tỷ Lệ Hoa Hồng (%)</label>
                    <input
                      type="number"
                      disabled={!!formData.CongViecID}
                      min="0"
                      max="100"
                      step="0.5"
                      value={formData.CongViecID && formData.DoanhThu > 0 ? Math.round((formData.SoTienHoaHong / formData.DoanhThu) * 10000) / 100 : formData.TyLeHoaHong}
                      onChange={(e) => setFormData({ ...formData, TyLeHoaHong: Number(e.target.value) })}
                      className="w-full px-3 py-2 border border-stone-200 rounded-lg focus:ring-1 focus:ring-[#bf954f]"
                    />
                  </div>
                )}

                {formData.LoaiKhoan === 'Hoa Hồng' && (
                  <div className="col-span-2">
                    <label className="block font-semibold text-stone-700 mb-1">Doanh Thu Hợp Đồng (VNĐ)</label>
                    <MoneyInput
                      value={Number(formData.DoanhThu) || 0}
                      onValueChange={(value) => changeForm({ DoanhThu: value }, true)}
                      placeholder="VD: 20.000.000"
                      className="w-full px-3 py-2 border border-stone-200 rounded-lg focus:ring-1 focus:ring-[#bf954f]"
                    />
                  </div>
                )}

                <div className="col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl border border-stone-200 p-3">
                  <div><label className="block font-semibold text-stone-700 mb-1">Đã trả riêng cho nhân viên chưa?</label><select value={formData.TrangThaiThanhToan} onChange={e=>setFormData(prev=>({...prev,TrangThaiThanhToan:e.target.value as 'Đã thanh toán'|'Chưa thanh toán',PhuongThucThanhToan:e.target.value==='Chưa thanh toán'?'':prev.PhuongThucThanhToan}))} className="w-full px-3 py-2 border border-stone-200 rounded-lg bg-white"><option value="Chưa thanh toán">Chưa, cộng vào lương</option><option value="Đã thanh toán">Đã thanh toán, không cộng vào lương</option></select></div>
                  {formData.TrangThaiThanhToan==='Đã thanh toán' && <div><label className="block font-semibold text-stone-700 mb-1">Phương thức thanh toán</label><select required value={formData.PhuongThucThanhToan} onChange={e=>setFormData(prev=>({...prev,PhuongThucThanhToan:e.target.value as 'Chuyển khoản'|'Tiền mặt'|''}))} className="w-full px-3 py-2 border border-stone-200 rounded-lg bg-white"><option value="">-- Chọn phương thức --</option><option value="Chuyển khoản">Chuyển khoản</option><option value="Tiền mặt">Tiền mặt</option></select></div>}
                </div>
                <div className="col-span-2">
                  <label className="block font-semibold text-stone-700 mb-1">Ảnh Chứng Từ / Nghiệm Thu</label>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={openCamera}
                      className="flex items-center gap-2 px-4 py-2.5 bg-stone-900 hover:bg-stone-800 text-white rounded-xl font-bold text-xs"
                    >
                      <Camera className="w-4 h-4 text-[#dfc79f]" />
                      Chụp ảnh trực tiếp
                    </button>
                    <label className="flex items-center gap-2 px-4 py-2.5 bg-white border border-stone-200 hover:bg-stone-50 rounded-xl font-bold text-xs cursor-pointer">
                      <Upload className="w-4 h-4 text-[#bf954f]" />
                      Chọn ảnh từ máy
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          const input = e.currentTarget;
                          if (!file.type.startsWith('image/')) {
                            setFormError('Vui lòng chọn tệp hình ảnh hợp lệ.');
                            input.value = '';
                            return;
                          }
                          const reader = new FileReader();
                          reader.onload = () => {
                            const image = new Image();
                            image.onload = () => {
                              // Resize both camera captures and uploaded files so
                              // new Base64 proofs remain lightweight for Firestore.
                              const maxSize = 960;
                              const scale = Math.min(1, maxSize / Math.max(image.width, image.height));
                              const canvas = document.createElement('canvas');
                              canvas.width = Math.max(1, Math.round(image.width * scale));
                              canvas.height = Math.max(1, Math.round(image.height * scale));
                              const context = canvas.getContext('2d');
                              if (!context) {
                                setFormError('Không thể xử lý ảnh. Vui lòng chọn ảnh khác.');
                                return;
                              }
                              context.drawImage(image, 0, 0, canvas.width, canvas.height);
                              setFormData((prev) => ({
                                ...prev,
                                AnhChungTu: canvas.toDataURL('image/jpeg', 0.62),
                              }));
                              setFormError(null);
                            };
                            image.onerror = () => setFormError('Không thể đọc ảnh. Vui lòng chọn ảnh khác.');
                            image.src = String(reader.result || '');
                          };
                          reader.onerror = () => setFormError('Không thể tải ảnh lên. Vui lòng thử lại.');
                          reader.readAsDataURL(file);
                          input.value = '';
                        }}
                      />
                    </label>
                  </div>
                  {formData.AnhChungTu && (
                    <div className="mt-3 flex items-center gap-3">
                      <img src={formData.AnhChungTu} alt="Ảnh chứng từ" className="w-20 h-20 object-cover rounded-xl border border-stone-200" />
                      <button type="button" onClick={() => setFormData((prev) => ({ ...prev, AnhChungTu: '' }))} className="text-xs text-rose-600 hover:underline">
                        Xóa ảnh
                      </button>
                    </div>
                  )}
                </div>

                <div className="col-span-2">
                  <label className="block font-semibold text-stone-700 mb-1">Ghi chú thêm</label>
                  <input
                    type="text"
                    value={formData.GhiChu}
                    onChange={(e) => setFormData({ ...formData, GhiChu: e.target.value })}
                    className="w-full px-3 py-2 border border-stone-200 rounded-lg focus:ring-1 focus:ring-[#bf954f]"
                  />
                </div>
              </div>

              {/* Amount preview */}
              <div className="p-3 bg-[#FAF8F5] rounded-xl border border-[#E7DFD5] flex items-center justify-between gap-3">
                <span className="text-stone-600 font-medium">
                  Số tiền ghi nhận:
                  {activeRule && (
                    <span className="block text-[11px] font-normal text-stone-500">
                      {activeResult?.amount === computedAmount ? activeResult.explain : 'Khác công thức hiện tại'}
                    </span>
                  )}
                </span>
                <span className="text-base font-bold font-mono text-[#a97d3e]">
                  {formatNumber(computedAmount)} VNĐ
                </span>
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#E7DFD5]">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 font-medium text-stone-600 hover:text-stone-900"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-6 py-2.5 bg-stone-900 hover:bg-stone-800 text-white rounded-xl font-bold uppercase tracking-wider shadow-md"
                >
                  {saving ? 'Đang lưu...' : editingCommission ? 'Lưu thay đổi' : 'Lưu Bản Ghi'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Proof Image Modal */}
      {previewImage && (
        <div
          className="fixed inset-0 z-[150] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-fade-in"
          onClick={() => setPreviewImage(null)}
        >
          <div className="relative max-w-md w-full bg-white rounded-2xl overflow-hidden shadow-2xl p-2 border border-[#c5a059]">
            <img src={previewImage} alt="Proof" className="w-full h-auto rounded-xl object-cover" />
            <p className="text-center text-xs text-stone-500 mt-2 font-mono">
              Ảnh chứng từ / phiếu nghiệm thu
            </p>
          </div>
        </div>
      )}
      {/* Camera capture modal */}
      {cameraOpen && (
        <div className="fixed inset-0 z-[160] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="w-full max-w-xl bg-white rounded-2xl overflow-hidden shadow-2xl">
            <div className="flex items-center justify-between px-5 py-4 border-b border-stone-200">
              <h3 className="font-bold text-stone-900">CHỤP ẢNH CHỨNG TỪ</h3>
              <button type="button" onClick={() => { stopCamera(); setCameraOpen(false); }} className="p-1.5 text-stone-400 hover:text-stone-700 rounded-lg">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4">
              <div className="relative bg-black rounded-xl overflow-hidden aspect-video">
                <video ref={videoRef} autoPlay playsInline muted className="w-full h-full object-contain" />
                {cameraError && <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-white bg-black/60">{cameraError}</div>}
              </div>
              <div className="flex justify-center gap-2 mt-4">
                <button type="button" onClick={captureProofPhoto} className="flex items-center gap-2 px-6 py-3 bg-stone-900 text-white rounded-xl font-bold text-xs">
                  <Camera className="w-4 h-4 text-[#dfc79f]" />
                  CHỤP ẢNH
                </button>
                <button type="button" onClick={() => { stopCamera(); setCameraOpen(false); }} className="px-5 py-3 bg-stone-100 text-stone-700 rounded-xl font-bold text-xs">
                  HỦY
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal for Delete */}
      <ConfirmationModal
        isOpen={Boolean(deleteConfirmHH)}
        onClose={() => setDeleteConfirmHH(null)}
        onConfirm={handleDelete}
        title="XÁC NHẬN XÓA"
        message={`Bạn có chắc chắn muốn xóa bản ghi "${deleteConfirmHH?.NoiDung}" (${deleteConfirmHH ? formatNumber(deleteConfirmHH.SoTienHoaHong) : "0"} đ) của ${deleteConfirmHH?.HoTen}?`}
        confirmText="XÓA"
        type="danger"
      />

      {/* Confirmation Modal for Approve / Reject */}
      <ConfirmationModal
        isOpen={Boolean(approveConfirmHH)}
        onClose={() => {
          setApproveError(null);
          setApproveConfirmHH(null);
        }}
        onConfirm={handleApproveAction}
        errorMessage={approveError}
        title={approveConfirmHH?.dongY ? 'PHÊ DUYỆT THU NHẬP' : 'TỪ CHỐI'}
        message={
          approveConfirmHH?.dongY
            ? `Phê duyệt khoản thu nhập ${approveConfirmHH ? formatNumber(approveConfirmHH.hh.SoTienHoaHong) : "0"} VNĐ cho ${approveConfirmHH?.hh.HoTen}? Khoản này sẽ được cộng trực tiếp vào bảng lương tháng ${approveConfirmHH?.hh.Ngay.split('-')[1]}/${approveConfirmHH?.hh.Ngay.split('-')[0]}.`
            : `Từ chối khoản thu nhập "${approveConfirmHH?.hh.NoiDung}" của ${approveConfirmHH?.hh.HoTen}?`
        }
        confirmText={approveConfirmHH?.dongY ? 'DUYỆT & CỘNG LƯƠNG' : 'TỪ CHỐI'}
        type={approveConfirmHH?.dongY ? 'success' : 'warning'}
        fullScreen
      />
    </div>
  );
};
