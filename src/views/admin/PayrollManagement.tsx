import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { formatMoney, formatMoneyInput, parseMoneyInput } from '../../utils/format';
import {
  DollarSign,
  Calendar,
  CheckCircle,
  Clock,
  Download,
  Printer,
  Edit2,
  Lock,
  Search,
  Sparkles,
  ArrowRight,
  ShieldCheck,
  X,
  FileText,
  Plus,
  Trash2,
  Wallet,
} from 'lucide-react';
import type { Luong, HoaHong, NhanVien, TamUng, SystemConfig } from '../../types';
import { ConfirmationModal } from '../../components/ConfirmationModal';
import { api } from '../../api';
import { CommissionManagement } from './CommissionManagement';

interface PayrollManagementProps {
  payrollList: Luong[];
  commissionList: HoaHong[];
  staffList: NhanVien[];
  onRefresh: (month?: string) => void;
  onCommissionMonthChange: (month: string) => void;
  onGenerateMonthlyPayroll: () => void;
  initialFilterStatus?: string;
}

export const PayrollManagement: React.FC<PayrollManagementProps> = ({
  payrollList,
  commissionList,
  staffList,
  onRefresh,
  onCommissionMonthChange,
  onGenerateMonthlyPayroll,
  initialFilterStatus = 'ALL',
}) => {
  const [selectedMonth, setSelectedMonth] = useState<string>(() => {
    const now = new Date();
    return `${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`;
  });
  const [selectedStaffId, setSelectedStaffId] = useState<string>('ALL');
  const [selectedPayrollEmployeeId, setSelectedPayrollEmployeeId] = useState<string | null>(null);
  const [commissionHistoryDate, setCommissionHistoryDate] = useState<string>('');
  const [commissionHistoryStaffId, setCommissionHistoryStaffId] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>(initialFilterStatus);

  // The commission ledger can be very large. Load only the selected payroll
  // month instead of downloading the complete history on every tab open.
  useEffect(() => {
    if (initialFilterStatus === 'ALL') onCommissionMonthChange(selectedMonth);
  }, [selectedMonth, initialFilterStatus, onCommissionMonthChange]);

  // Modals
  const [editingLuong, setEditingLuong] = useState<Luong | null>(null);
  const [approvingLuong, setApprovingLuong] = useState<Luong | null>(null);
  const [payingLuong, setPayingLuong] = useState<Luong | null>(null);
  const [previewPayslip, setPreviewPayslip] = useState<Luong | null>(null);
  const [studioConfig, setStudioConfig] = useState<SystemConfig | null>(null);

  useEffect(() => {
    api.system.getConfig().then(setStudioConfig).catch((error) => console.error('Không tải được thông tin studio:', error));
  }, []);

  const [showTamUngModal, setShowTamUngModal] = useState(false);

  // Keep the advance-management dialog attached to the viewport and prevent
  // the page behind it from scrolling while the dialog is open.
  useEffect(() => {
    if (!showTamUngModal) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [showTamUngModal]);
  const [tamUngList, setTamUngList] = useState<TamUng[]>([]);
  const [tamUngLoading, setTamUngLoading] = useState(false);
  const [savingTamUng, setSavingTamUng] = useState(false);
  const [tamUngForm, setTamUngForm] = useState({
    NhanVienID: '',
    Ngay: new Date().toISOString().split('T')[0],
    SoTien: 0,
    LyDo: '',
    GhiChu: '',
  });
  const [reviewingTamUng, setReviewingTamUng] = useState<TamUng | null>(null);
  const [reviewTamUngApprove, setReviewTamUngApprove] = useState(true);
  const [reviewingTamUngLoading, setReviewingTamUngLoading] = useState(false);
  const [reviewingTamUngError, setReviewingTamUngError] = useState<string | null>(null);

  const loadTamUng = async () => {
    setTamUngLoading(true);
    try {
      // Load advance requests across all months so a request is never hidden by the payroll month filter.
      const data = await api.tamUng.getAll();
      setTamUngList(data);
    } catch (err: any) {
      alert(err.message || 'Không thể tải danh sách tạm ứng');
    } finally {
      setTamUngLoading(false);
    }
  };

  useEffect(() => {
    void loadTamUng();
    // Load pending requests immediately when the admin opens payroll management.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openTamUngModal = (staffId?: string) => {
    setTamUngForm({
      NhanVienID: staffId || (selectedStaffId !== 'ALL' ? selectedStaffId : staffList[0]?.NhanVienID || ''),
      Ngay: new Date().toISOString().split('T')[0],
      SoTien: 0,
      LyDo: '',
      GhiChu: '',
    });
    setShowTamUngModal(true);
    void loadTamUng();
  };

  const handleCreateTamUng = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tamUngForm.NhanVienID) return alert('Vui lòng chọn nhân viên.');
    if (!tamUngForm.Ngay) return alert('Vui lòng chọn ngày tạm ứng.');
    if (Number(tamUngForm.SoTien) <= 0) return alert('Số tiền tạm ứng phải lớn hơn 0.');
    setSavingTamUng(true);
    try {
      await api.tamUng.create({ ...tamUngForm, SoTien: Number(tamUngForm.SoTien) });
      setTamUngForm((prev) => ({ ...prev, SoTien: 0, LyDo: '', GhiChu: '' }));
      await loadTamUng();
      onRefresh(selectedMonth);
    } catch (err: any) {
      alert(err.message || 'Không thể tạo khoản tạm ứng');
    } finally {
      setSavingTamUng(false);
    }
  };

  const handleReviewTamUng = (item: TamUng, approve: boolean) => {
    setReviewingTamUng(item);
    setReviewTamUngApprove(approve);
    setReviewingTamUngError(null);
  };

  const confirmReviewTamUng = async () => {
    if (!reviewingTamUng || reviewingTamUngLoading) return;
    setReviewingTamUngLoading(true);
    setReviewingTamUngError(null);
    try {
      await api.tamUng.review(reviewingTamUng.TamUngID, reviewTamUngApprove);
      await loadTamUng();
      onRefresh(selectedMonth);
      setReviewingTamUng(null);
      alert(reviewTamUngApprove
        ? 'Đã duyệt ứng lương. Khoản ứng sẽ được khấu trừ vào bảng lương kỳ tương ứng.'
        : 'Đã từ chối yêu cầu ứng lương.');
    } catch (err: any) {
      setReviewingTamUngError(err.message || 'Không thể xử lý yêu cầu ứng lương.');
    } finally {
      setReviewingTamUngLoading(false);
    }
  };

  const handleDeleteTamUng = async (item: TamUng) => {
    if (!window.confirm('Xóa khoản tạm ứng ' + item.SoTien.toLocaleString('vi-VN') + ' đ của ' + item.HoTen + ' ngày ' + item.Ngay + '?')) return;
    try {
      await api.tamUng.delete(item.TamUngID);
      await loadTamUng();
      onRefresh(selectedMonth);
    } catch (err: any) {
      alert(err.message || 'Không thể xóa khoản tạm ứng');
    }
  };
  // Edit form state
  const [editForm, setEditForm] = useState({
    LuongCoBan: 0,
    SoNgayCong: 0,
    SoGioLam: 0,
    PhuCap: 0,
    Thuong: 0,
    HoaHong: 0,
    Phat: 0,
    TamUng: 0,
    GhiChu: '',
  });
  const [savingEdit, setSavingEdit] = useState(false);

  // Filtered payroll
  const filteredList = payrollList.filter((l) => {
    const matchMonth = !selectedMonth || l.Thang === selectedMonth;
    const matchStaff = selectedStaffId === 'ALL' || l.NhanVienID === selectedStaffId;
    const matchStatus = statusFilter === 'ALL' || l.TrangThai === statusFilter;
    return matchMonth && matchStaff && matchStatus;
  });

  const employeePayrollList = payrollList.filter((l) => (!selectedMonth || l.Thang === selectedMonth) && (statusFilter === 'ALL' || l.TrangThai === statusFilter));
  const payrollEmployeeSummaries = staffList.map((staff) => {
    const records = employeePayrollList.filter((item) => item.NhanVienID === staff.NhanVienID);
    return { id: staff.NhanVienID, name: staff.HoTen, periods: records.length, totalNet: records.reduce((sum, item) => sum + Number(item.ThucLanh || 0), 0), pending: records.filter((item) => item.TrangThai === 'Chờ duyệt').length, approved: records.filter((item) => item.TrangThai === 'Đã duyệt').length, paid: records.filter((item) => item.TrangThai === 'Đã thanh toán').length };
  }).filter((item) => item.periods > 0);

  const openEditModal = (luong: Luong) => {
    setEditingLuong(luong);
    setEditForm({
      LuongCoBan: luong.LuongCoBan,
      SoNgayCong: luong.SoNgayCong,
      SoGioLam: luong.SoGioLam,
      PhuCap: luong.PhuCap,
      Thuong: luong.Thuong,
      HoaHong: luong.HoaHong,
      Phat: luong.Phat,
      TamUng: luong.TamUng,
      GhiChu: luong.GhiChu || '',
    });
  };

  const handleDeleteLuong = async (luong: Luong) => {
    if (luong.TrangThai !== 'Chờ duyệt') {
      alert('Chỉ có thể xóa bảng lương đang Chờ duyệt. Bảng lương đã duyệt hoặc đã thanh toán được giữ để bảo toàn lịch sử.');
      return;
    }
    if (!window.confirm(`Bạn có chắc muốn xóa bảng lương của ${luong.HoTen} kỳ ${luong.Thang}? Thao tác này không thể hoàn tác.`)) return;
    try {
      await api.payroll.delete(luong.LuongID);
      onRefresh(selectedMonth);
      alert('Đã xóa bảng lương.');
    } catch (err: any) {
      alert(err.message || 'Không thể xóa bảng lương.');
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingLuong) return;
    setSavingEdit(true);
    try {
      await api.payroll.updateDetail(editingLuong.LuongID, editForm);
      setEditingLuong(null);
      onRefresh(selectedMonth);
    } catch (err: any) {
      alert(err.message || 'Lỗi khi cập nhật lương');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleApprove = async () => {
    if (!approvingLuong) return;
    try {
      await api.payroll.approve(approvingLuong.LuongID);
      setApprovingLuong(null);
      onRefresh(selectedMonth);
    } catch (err: any) {
      alert(err.message || 'Không thể duyệt lương');
    }
  };

  const handlePay = async () => {
    if (!payingLuong) return;
    try {
      await api.payroll.pay(payingLuong.LuongID);
      setPayingLuong(null);
      onRefresh(selectedMonth);
    } catch (err: any) {
      alert(err.message || 'Không thể thanh toán lương');
    }
  };

  const formatMonthLabel = (month: string) => month || 'Tất cả các tháng';
  const monthCommissions = commissionList.filter((item) => {
    const [mm, yyyy] = selectedMonth.split('/');
    const monthKey = yyyy && mm ? yyyy + '-' + mm : '';
    const dateMonth = (item.Ngay || '').slice(0, 7);
    return (!monthKey || dateMonth === monthKey) &&
      (selectedStaffId === 'ALL' || item.NhanVienID === selectedStaffId);
  });
  const monthAdvances = tamUngList.filter((item) =>
    (!selectedMonth || item.Thang === selectedMonth) &&
    (selectedStaffId === 'ALL' || item.NhanVienID === selectedStaffId)
  );
  const approvedCommissionTotal = monthCommissions
    .filter((item) => item.TrangThai === 'Đã duyệt')
    .reduce((sum, item) => sum + Number(item.SoTienHoaHong || 0), 0);
  const approvedCommissionDates = Array.from(new Set(monthCommissions.filter((item) => item.TrangThai === 'Đã duyệt' && item.Ngay).map((item) => item.Ngay.slice(0, 10)))).sort((a, b) => b.localeCompare(a));
  const activeCommissionDate = approvedCommissionDates.includes(commissionHistoryDate) ? commissionHistoryDate : (approvedCommissionDates[0] || '');
  const selectedDayCommissions = monthCommissions.filter((item) => item.TrangThai === 'Đã duyệt' && (item.Ngay || '').slice(0, 10) === activeCommissionDate && (commissionHistoryStaffId === 'ALL' || item.NhanVienID === commissionHistoryStaffId));
  const pendingCommissionTotal = monthCommissions
    .filter((item) => item.TrangThai === 'Chờ duyệt')
    .reduce((sum, item) => sum + Number(item.SoTienHoaHong || 0), 0);
  const approvedAdvanceTotal = monthAdvances
    .filter((item) => item.TrangThai === 'Đã duyệt')
    .reduce((sum, item) => sum + Number(item.SoTien || 0), 0);
  const pendingAdvanceTotal = monthAdvances
    .filter((item) => item.TrangThai === 'Chờ duyệt')
    .reduce((sum, item) => sum + Number(item.SoTien || 0), 0);

  const exportMonthlyLedgerPdf = async (staffId?: string) => {
    const staff = staffId ? staffList.find((item) => item.NhanVienID === staffId) : null;
    const commissions = monthCommissions.filter((item) => !staffId || item.NhanVienID === staffId);
    const advances = monthAdvances.filter((item) => !staffId || item.NhanVienID === staffId);
    const payrolls = filteredList.filter((item) => !staffId || item.NhanVienID === staffId);
    const money = (value: number) => Number(value || 0).toLocaleString('vi-VN') + ' d';
    const approvedCommission = commissions.filter((item) => item.TrangThai === 'Đã duyệt').reduce((sum, item) => sum + Number(item.SoTienHoaHong || 0), 0);
    const pendingCommission = commissions.filter((item) => item.TrangThai === 'Chờ duyệt').reduce((sum, item) => sum + Number(item.SoTienHoaHong || 0), 0);
    const approvedAdvance = advances.filter((item) => item.TrangThai === 'Đã duyệt').reduce((sum, item) => sum + Number(item.SoTien || 0), 0);
    const pendingAdvance = advances.filter((item) => item.TrangThai === 'Chờ duyệt').reduce((sum, item) => sum + Number(item.SoTien || 0), 0);

    try {
      const { jsPDF } = await import('jspdf');
      const autoTable = (await import('jspdf-autotable')).default;
      const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const addText = (text: string, x: number, y: number, opts?: { bold?: boolean; size?: number; color?: string }) => {
        if (opts?.bold) pdf.setFont('helvetica', 'bold');
        else pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(opts?.size ?? 10);
        pdf.setTextColor(opts?.color ?? '#222222');
        pdf.text(text, x, y);
      };

      let y = 15;
      addText('HANH PHAM LUXURY BRIDAL', 15, y, { bold: true, size: 14 });
      y += 7;
      addText('SO DOI CHIEU HOA HONG & TAM UNG — Ky ' + formatMonthLabel(selectedMonth) + (staff ? ' — ' + staff.HoTen : ' — Toan bo nhan vien'), 15, y, { size: 10, color: '#76562d' });
      y += 6;
      addText('Ngay xuat: ' + new Date().toLocaleString('vi-VN'), 15, y, { size: 9, color: '#666666' });
      y += 8;

      addText('Tom tat', 15, y, { bold: true, size: 11 });
      y += 5;
      autoTable(pdf, {
        startY: y,
        head: [['Hang muc', 'So tien']],
        body: [
          ['Hoa hong da duyet', money(approvedCommission)],
          ['Hoa hong cho duyet', money(pendingCommission)],
          ['Tam ung da duyet', money(approvedAdvance)],
          ['Tam ung cho duyet', money(pendingAdvance)],
        ],
        theme: 'grid',
        headStyles: { fillColor: [199, 155, 82], textColor: 255, fontStyle: 'bold', fontSize: 9 },
        bodyStyles: { fontSize: 9 },
        columnStyles: { 1: { halign: 'right' } },
        margin: { left: 15, right: 15 },
      });
      y = (pdf as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;

      if (y > 240) { pdf.addPage(); y = 15; }
      addText('1. Chi tiet hoa hong / tien show', 15, y, { bold: true, size: 11 });
      y += 5;
      autoTable(pdf, {
        startY: y,
        head: [['Ngay', 'Nhan vien', 'Loai', 'Noi dung', 'So tien', 'Trang thai']],
        body: commissions.length
          ? commissions.map((item) => [String(item.Ngay || ''), String(item.HoTen || ''), String(item.LoaiKhoan || 'Hoa Hong'), String(item.NoiDung || ''), money(item.SoTienHoaHong), String(item.TrangThai || '')])
          : [['Khong co giao dich', '', '', '', '', '']],
        theme: 'grid',
        headStyles: { fillColor: [199, 155, 82], textColor: 255, fontStyle: 'bold', fontSize: 8 },
        bodyStyles: { fontSize: 8 },
        columnStyles: { 4: { halign: 'right' } },
        margin: { left: 15, right: 15 },
      });
      y = (pdf as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;

      if (y > 240) { pdf.addPage(); y = 15; }
      addText('2. Chi tiet tam ung', 15, y, { bold: true, size: 11 });
      y += 5;
      autoTable(pdf, {
        startY: y,
        head: [['Ngay', 'Nhan vien', 'Ly do', 'So tien', 'Trang thai']],
        body: advances.length
          ? advances.map((item) => [String(item.Ngay || ''), String(item.HoTen || ''), String(item.LyDo || ''), money(item.SoTien), String(item.TrangThai || 'Cho duyet')])
          : [['Khong co giao dich', '', '', '', '']],
        theme: 'grid',
        headStyles: { fillColor: [199, 155, 82], textColor: 255, fontStyle: 'bold', fontSize: 8 },
        bodyStyles: { fontSize: 8 },
        columnStyles: { 3: { halign: 'right' } },
        margin: { left: 15, right: 15 },
      });
      y = (pdf as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;

      if (y > 240) { pdf.addPage(); y = 15; }
      addText('3. Doi chieu bang luong', 15, y, { bold: true, size: 11 });
      y += 5;
      autoTable(pdf, {
        startY: y,
        head: [['Nhan vien', 'Ky', 'Hoa hong', 'Tam ung', 'Thuc lanh', 'Trang thai']],
        body: payrolls.length
          ? payrolls.map((item) => [String(item.HoTen || ''), String(item.Thang || ''), money(item.HoaHong), money(item.TamUng), money(item.ThucLanh), String(item.TrangThai || '')])
          : [['Chua co bang luong ky nay', '', '', '', '', '']],
        theme: 'grid',
        headStyles: { fillColor: [199, 155, 82], textColor: 255, fontStyle: 'bold', fontSize: 8 },
        bodyStyles: { fontSize: 8 },
        columnStyles: { 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' } },
        margin: { left: 15, right: 15 },
      });

      const fileName = 'SoDoiChieu-' + String(selectedMonth).replace('/', '-') + (staff ? '-' + staff.HoTen.replace(/[\\/:*?"<>| ]/g, '_') : '') + '.pdf';
      pdf.save(fileName);
    } catch (error) {
      console.error('Ledger PDF export error:', error);
      alert('Xuat PDF that bai. Vui long thu lai hoac lien he quan tri.');
    }
  };

  const printPayslip = async () => {
    const source = document.getElementById('payslip-print-area');
    if (!source || !previewPayslip) { alert('Không tìm thấy nội dung phiếu lương.'); return; }
    try {
      const { default: html2canvas } = await import('html2canvas-pro');
      const { jsPDF } = await import('jspdf');
      const clone = source.cloneNode(true) as HTMLElement;
      clone.id = 'payslip-pdf-render';
      clone.style.cssText = 'width:780px;max-width:none;background:#fff;color:#222;padding:28px;font-family:Arial,sans-serif;overflow:visible;position:static;';
      clone.querySelectorAll('*').forEach((el) => {
        const node = el as HTMLElement;
        node.style.maxWidth = 'none';
        node.style.overflow = 'visible';
      });
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;left:-10000px;top:0;width:820px;background:#fff;z-index:-1;';
      host.appendChild(clone); document.body.appendChild(host);
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const canvas = await html2canvas(clone, { scale: 2, backgroundColor: '#ffffff', useCORS: true, width: 780, windowWidth: 820 });
      document.body.removeChild(host);
      const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const pageWidth = 190, pageHeight = 277;
      const image = canvas.toDataURL('image/png');
      const imgWidth = pageWidth, imgHeight = canvas.height * imgWidth / canvas.width;
      const usablePixelHeight = Math.floor(canvas.width * pageHeight / pageWidth);
      let offset = 0;
      while (offset < canvas.height) {
        if (offset > 0) pdf.addPage();
        const sliceHeight = Math.min(usablePixelHeight, canvas.height - offset);
        const pageCanvas = document.createElement('canvas');
        pageCanvas.width = canvas.width; pageCanvas.height = sliceHeight;
        const ctx = pageCanvas.getContext('2d');
        if (!ctx) throw new Error('Không tạo được canvas để chia trang PDF');
        ctx.drawImage(canvas, 0, offset, canvas.width, sliceHeight, 0, 0, canvas.width, sliceHeight);
        const pageImage = pageCanvas.toDataURL('image/png');
        const pageImgHeight = sliceHeight * pageWidth / canvas.width;
        pdf.addImage(pageImage, 'PNG', 10, 10, pageWidth, pageImgHeight);
        offset += sliceHeight;
      }
      const clean = String(previewPayslip.HoTen || 'NhanVien').replace(/[\\/:*?"<>|]/g, '_').trim();
      pdf.save('Phieu-luong-' + clean + '-' + String(previewPayslip.Thang || '').replace('/', '-') + '.pdf');
    } catch (error) {
      console.error('PDF payslip export error:', error);
      alert('Xuất PDF thất bại. Vui lòng thử lại hoặc gửi ảnh lỗi cho quản trị.');
    }
  };

  const downloadPayslipDirect = async (l: Luong) => {
    try {
      const { jsPDF } = await import('jspdf');
      const { default: autoTable } = await import('jspdf-autotable');
      const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const gold = [181, 136, 64] as [number, number, number];
      const dark = [30, 20, 10] as [number, number, number];
      const light = [250, 248, 245] as [number, number, number];

      doc.setFillColor(...gold);
      doc.rect(0, 0, 210, 32, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFontSize(14);
      doc.setFont('helvetica', 'bold');
      doc.text('PHIEU BAO LUONG', 105, 12, { align: 'center' });
      doc.setFontSize(10);
      doc.setFont('helvetica', 'normal');
      doc.text(`Thang: ${l.Thang}`, 105, 20, { align: 'center' });
      doc.setFontSize(9);
      doc.text('HANH PHAM BRIDAL', 105, 27, { align: 'center' });

      doc.setTextColor(...dark);
      doc.setFontSize(11);
      doc.setFont('helvetica', 'bold');
      doc.text(l.HoTen, 14, 42);
      doc.setFontSize(9);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(100, 90, 80);
      doc.text(`Ma NV: ${l.NhanVienID}  |  So ngay cong: ${l.SoNgayCong}  |  Trang thai: ${l.TrangThai}`, 14, 49);

      autoTable(doc, {
        startY: 56,
        head: [['Khoan muc', 'So tien (VND)']],
        body: [
          ['Luong co ban', l.LuongCoBan.toLocaleString('vi-VN') + ' d'],
          ['Phu cap', '+' + l.PhuCap.toLocaleString('vi-VN') + ' d'],
          ['Thuong', '+' + l.Thuong.toLocaleString('vi-VN') + ' d'],
          ['Hoa hong', '+' + l.HoaHong.toLocaleString('vi-VN') + ' d'],
          ['Khau tru cham cong' + (l.NgayCongChuan ? ` (${l.SoNgayCong}/${l.NgayCongChuan} cong)` : ''), '-' + Number(l.KhauTruChamCong || 0).toLocaleString('vi-VN') + ' d'],
          ['Phat', '-' + l.Phat.toLocaleString('vi-VN') + ' d'],
          ['Tam ung', '-' + l.TamUng.toLocaleString('vi-VN') + ' d'],
        ],
        foot: [['THUC LANH', l.ThucLanh.toLocaleString('vi-VN') + ' VND']],
        headStyles: { fillColor: gold, textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 9 },
        footStyles: { fillColor: dark, textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 10 },
        bodyStyles: { fontSize: 9 },
        alternateRowStyles: { fillColor: light },
        columnStyles: { 1: { halign: 'right' } },
        margin: { left: 14, right: 14 },
      });

      const finalY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable?.finalY ?? 150;
      doc.setFontSize(8);
      doc.setTextColor(150, 130, 100);
      doc.text('Duoc tao boi he thong HANH PHAM MANAGER', 105, finalY + 12, { align: 'center' });

      const clean = String(l.HoTen || 'NhanVien').replace(/[\\/:*?"<>|]/g, '_').trim();
      doc.save(`Phieu-luong-${clean}-${String(l.Thang).replace('/', '-')}.pdf`);
    } catch (err) {
      console.error('Direct PDF export error:', err);
      alert('Không thể tạo PDF. Vui lòng thử lại.');
    }
  };

  // Preview computed ThucLanh in edit form
  const computedNet =
    Number(editForm.LuongCoBan) +
    Number(editForm.PhuCap) +
    Number(editForm.Thuong) +
    Number(editForm.HoaHong) -
    Number(editForm.Phat) -
    Number(editingLuong?.KhauTruChamCong || 0) -
    Number(editForm.TamUng);

  return (
    <div className="mx-auto w-full max-w-7xl space-y-4 overflow-x-hidden pb-8 animate-fade-in sm:space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 rounded-2xl border border-[#E7DFD5] bg-white p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between sm:p-5">
        <div>
          <h1 className="text-xl font-bold font-bridal text-stone-900 flex items-center gap-2">
            <DollarSign className="w-5 h-5 text-[#bf954f]" />
            Bảng lương
          </h1>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:flex sm:flex-wrap sm:items-center">
          <a
            href={api.system.getExportUrl('luong')}
            download
            className="flex items-center gap-2 px-4 py-2 border border-[#E7DFD5] text-stone-700 hover:bg-[#FAF8F5] rounded-xl text-xs font-semibold transition"
          >
            <Download className="w-3.5 h-3.5 text-[#bf954f]" />
            <span>Xuất CSV Bảng Lương</span>
          </a>

          <button
            type="button"
            onClick={() => void exportMonthlyLedgerPdf()}
            className="flex items-center gap-2 px-4 py-2 border border-[#E7DFD5] text-stone-700 hover:bg-[#FAF8F5] rounded-xl text-xs font-semibold transition"
          >
            <FileText className="w-3.5 h-3.5 text-[#bf954f]" />
            <span>Xuất PDF Hoa Hồng</span>
          </button>

          <button
            type="button"
            onClick={() => openTamUngModal()}
            className="flex items-center gap-2 px-4 py-2.5 bg-[#a97d3e] hover:bg-[#8f682f] text-white rounded-xl text-xs font-bold uppercase tracking-wider shadow-md transition"
          >
            <Wallet className="w-4 h-4" />
            <span>DUYỆT / QUẢN LÝ TẠM ỨNG</span>
            {tamUngList.filter((item) => item.TrangThai === 'Chờ duyệt').length > 0 && (
              <span className="ml-1 inline-flex min-w-5 h-5 items-center justify-center rounded-full bg-white text-[#8f682f] px-1.5 text-[10px] font-black">
                {tamUngList.filter((item) => item.TrangThai === 'Chờ duyệt').length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={onGenerateMonthlyPayroll}
            className="flex items-center gap-2 px-5 py-2.5 bg-stone-900 hover:bg-stone-800 text-white rounded-xl text-xs font-bold uppercase tracking-wider shadow-md hover:shadow-lg transition border border-[#c5a059]/40"
          >
            <Calendar className="w-4 h-4 text-[#c5a059]" />
            <span>TẠO BẢNG LƯƠNG THÁNG</span>
          </button>
        </div>
      </div>

      {/* Quản lý hoa hồng đặt ngay trên danh sách bảng lương */}
      {initialFilterStatus === 'ALL' && (
        <section className="space-y-3">
          <div className="flex items-center gap-2 px-1"><DollarSign className="h-4 w-4 text-[#bf954f]" /><h2 className="font-bold text-stone-900">Quản lý hoa hồng & tiền show</h2></div>
          <CommissionManagement commissionList={commissionList} staffList={staffList} onRefresh={onRefresh} />
        </section>
      )}

      {/* Historical payroll period selector */}
      <section className="rounded-2xl border border-[#E7DFD5] bg-white p-4 shadow-sm">
        <label htmlFor="payroll-history-month" className="mb-2 block text-xs font-bold uppercase tracking-wide text-stone-600">Chọn tháng bảng lương để xem / in</label>
        <select
          id="payroll-history-month"
          value={selectedMonth}
          onChange={(e) => { setSelectedMonth(e.target.value); setSelectedPayrollEmployeeId(null); setSelectedStaffId('ALL'); }}
          className="w-full rounded-xl border border-[#E7DFD5] bg-white px-3 py-3 text-sm font-semibold text-stone-800 sm:max-w-xs"
        >
          {[...new Set(payrollList.map((item) => item.Thang).filter(Boolean))]
            .sort((a, b) => {
              const [am, ay] = String(a).split('/').map(Number);
              const [bm, by] = String(b).split('/').map(Number);
              return (by * 12 + bm) - (ay * 12 + am);
            })
            .map((month) => <option key={month} value={month}>{month}</option>)}
          {!payrollList.some((item) => item.Thang === selectedMonth) && <option value={selectedMonth}>{selectedMonth} (kỳ đã chọn)</option>}
        </select>
        <p className="mt-2 text-[11px] text-stone-500">Chọn kỳ đã lưu trước đây để mở phiếu lương và in / lưu PDF, không tạo hoặc sửa dữ liệu lương.</p>
      </section>

      {/* Payroll employee list and selected employee detail */}
      <section className="overflow-hidden rounded-2xl border border-[#E7DFD5] bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E7DFD5] px-4 py-3">
          <div><h2 className="font-bold text-stone-900">{selectedPayrollEmployeeId ? 'Chi tiết bảng lương nhân viên' : 'Danh sách nhân viên'}</h2><p className="mt-0.5 text-[11px] text-stone-500">{selectedPayrollEmployeeId ? (filteredList.length + ' phiếu lương của nhân viên đã chọn') : (payrollEmployeeSummaries.length + ' nhân viên có bảng lương trong kỳ')}</p></div>
          {selectedPayrollEmployeeId && <button type="button" onClick={() => { setSelectedPayrollEmployeeId(null); setSelectedStaffId('ALL'); }} className="rounded-lg border border-stone-200 px-3 py-2 text-xs font-semibold text-stone-700 hover:bg-stone-50">← Quay lại danh sách nhân viên</button>}
        </div>
        {!selectedPayrollEmployeeId ? (
          <div className="divide-y divide-[#E7DFD5]">
            {payrollEmployeeSummaries.length === 0 ? <p className="p-8 text-center text-sm text-stone-400">Chưa có bảng lương trong kỳ đã chọn.</p> : payrollEmployeeSummaries.map((employee) => (
              <button key={employee.id} type="button" onClick={() => { setSelectedPayrollEmployeeId(employee.id); setSelectedStaffId(employee.id); }} className="flex w-full flex-col gap-3 px-4 py-4 text-left transition hover:bg-[#FAF8F5] sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-3"><div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#FAF8F5] font-bold text-[#a97d3e]">{employee.name.trim().charAt(0).toUpperCase()}</div><div><p className="font-bold text-stone-900">{employee.name}</p><p className="text-[11px] text-stone-500">{employee.id} · {employee.periods} kỳ lương</p></div></div>
                <div className="flex flex-wrap items-center gap-3 sm:gap-5"><span className="text-xs text-stone-500">Chờ duyệt: <b className="text-amber-700">{employee.pending}</b></span><span className="text-xs text-stone-500">Đã duyệt: <b className="text-blue-700">{employee.approved}</b></span><span className="text-xs text-stone-500">Đã thanh toán: <b className="text-emerald-700">{employee.paid}</b></span><span className="font-mono text-sm font-bold text-stone-900">{formatMoney(employee.totalNet)}</span><span className="text-xs font-semibold text-[#a97d3e]">Xem chi tiết →</span></div>
              </button>
            ))}
          </div>
        ) : (
          <>
          <div className="hidden md:block">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#FAF8F5] text-stone-500 uppercase tracking-wider border-b border-[#E7DFD5]">
              <tr>
                <th className="px-5 py-3.5 font-semibold">Nhân viên</th>
                <th className="px-5 py-3.5 font-semibold">Tháng</th>
                <th className="px-5 py-3.5 font-semibold">Lương Cơ Bản</th>
                <th className="px-5 py-3.5 font-semibold">Công / Giờ</th>
                <th className="px-5 py-3.5 font-semibold">Phụ Cấp</th>
                <th className="px-5 py-3.5 font-semibold">Thưởng</th>
                <th className="px-5 py-3.5 font-semibold">Hoa Hồng</th>
                <th className="px-5 py-3.5 font-semibold">Phạt</th>
                <th className="px-5 py-3.5 font-semibold">Tạm Ứng</th>
                <th className="px-5 py-3.5 font-semibold">THỰC LÃNH</th>
                <th className="px-5 py-3.5 font-semibold">Trạng Thái</th>
                <th className="px-5 py-3.5 font-semibold text-right">Thao Tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E7DFD5]">
              {filteredList.length === 0 ? (
                <tr>
                  <td colSpan={12} className="px-5 py-10 text-center text-stone-400">
                    Không tìm thấy bảng lương nào trong kỳ này.
                  </td>
                </tr>
              ) : (
                filteredList.map((l) => (
                  <tr key={l.LuongID} className="hover:bg-[#FAF8F5] transition">
                    <td className="px-5 py-4">
                      <p className="font-bold text-stone-900">{l.HoTen}</p>
                      <p className="text-[10px] text-stone-400">{l.NhanVienID}</p>
                    </td>
                    <td className="px-5 py-4 font-semibold text-stone-700">{l.Thang}</td>
                    <td className="px-5 py-4 font-mono">{l.LuongCoBan.toLocaleString('vi-VN')} đ</td>
                    <td className="px-5 py-4 font-mono text-stone-600">
                      {l.SoNgayCong}{l.NgayCongChuan ? `/${l.NgayCongChuan}` : ''} công ({l.SoGioLam}h)
                    </td>
                    <td className="px-5 py-4 font-mono text-emerald-600">
                      +{l.PhuCap.toLocaleString('vi-VN')} đ
                    </td>
                    <td className="px-5 py-4 font-mono text-emerald-600">
                      +{l.Thuong.toLocaleString('vi-VN')} đ
                    </td>
                    <td className="px-5 py-4 font-mono font-bold text-[#a97d3e]">
                      +{l.HoaHong.toLocaleString('vi-VN')} đ
                    </td>
                    <td className="px-5 py-4 font-mono text-rose-600" title={l.DienGiaiChamCong || ''}>
                      -{(l.Phat + Number(l.KhauTruChamCong || 0)).toLocaleString('vi-VN')} đ
                      {Number(l.KhauTruChamCong || 0) > 0 && (
                        <p className="text-[10px] text-rose-400">Chấm công: -{Number(l.KhauTruChamCong).toLocaleString('vi-VN')} đ</p>
                      )}
                    </td>
                    <td className="px-5 py-4 font-mono font-bold text-orange-600">
                      -{l.TamUng.toLocaleString('vi-VN')} đ
                    </td>
                    <td className="px-5 py-4 font-mono font-bold text-stone-900 text-sm">
                      {l.ThucLanh.toLocaleString('vi-VN')} đ
                    </td>
                    <td className="px-5 py-4">
                      <span
                        className={`inline-flex items-center px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                          l.TrangThai === 'Chờ duyệt'
                            ? 'bg-amber-100 text-amber-800'
                            : l.TrangThai === 'Đã duyệt'
                            ? 'bg-blue-100 text-blue-800'
                            : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        {l.TrangThai}
                      </span>
                    </td>
                    <td className="px-5 py-4 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        {/* View Payslip */}
                        <button
                          type="button"
                          onClick={() => setPreviewPayslip(l)}
                          className="p-1.5 text-stone-500 hover:text-stone-900 hover:bg-stone-100 rounded-lg transition"
                          title="Xem phiếu lương"
                        >
                          <FileText className="w-4 h-4" />
                        </button>
                        {/* Direct PDF download */}
                        <button
                          type="button"
                          onClick={() => void downloadPayslipDirect(l)}
                          className="p-1.5 text-[#a97d3e] hover:text-[#7a5a28] hover:bg-amber-50 rounded-lg transition"
                          title="Tải PDF phiếu lương"
                        >
                          <Download className="w-4 h-4" />
                        </button>

                        {/* If Chờ duyệt: Can edit & approve */}
                        {l.TrangThai === 'Chờ duyệt' && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEditModal(l)}
                              className="p-1.5 text-stone-500 hover:text-[#a97d3e] hover:bg-stone-100 rounded-lg transition"
                              title="Chỉnh sửa phụ cấp, thưởng, phạt..."
                            >
                              <Edit2 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setApprovingLuong(l)}
                              className="px-2.5 py-1.5 bg-stone-900 hover:bg-stone-800 text-[#dfc79f] rounded-lg font-bold text-[10px] uppercase tracking-wider transition border border-[#c5a059]/50"
                            >
                              DUYỆT
                            </button>
                          </>
                        )}

                        {/* If Đã duyệt: Can mark as paid */}
                        {l.TrangThai === 'Đã duyệt' && (
                          <button
                            type="button"
                            onClick={() => setPayingLuong(l)}
                            className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-bold text-[10px] uppercase tracking-wider transition shadow-sm"
                          >
                            ĐÃ THANH TOÁN
                          </button>
                        )}

                        {/* Nút chỉnh sửa luôn nằm ở từng dòng; bảng lương đã thanh toán bị khóa */}
                        {l.TrangThai !== 'Chờ duyệt' && (
                          <button
                            type="button"
                            onClick={() => openEditModal(l)}
                            disabled={l.TrangThai === 'Đã thanh toán'}
                            className="p-1.5 text-stone-500 hover:text-[#a97d3e] hover:bg-stone-100 rounded-lg transition disabled:opacity-40 disabled:cursor-not-allowed"
                            title={l.TrangThai === 'Đã thanh toán' ? 'Bảng lương đã thanh toán, không thể chỉnh sửa' : 'Chỉnh sửa bảng lương'}
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>
                        )}

                        {/* Nút xóa luôn hiển thị; chỉ xóa được kỳ chưa duyệt */}
                        <button
                          type="button"
                          onClick={() => void handleDeleteLuong(l)}
                          disabled={l.TrangThai !== 'Chờ duyệt'}
                          className="p-1.5 text-rose-500 hover:text-rose-700 hover:bg-rose-50 rounded-lg transition disabled:opacity-30 disabled:cursor-not-allowed"
                          title={l.TrangThai === 'Chờ duyệt' ? 'Xóa bảng lương này' : 'Chỉ được xóa bảng lương đang Chờ duyệt'}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>

                        {/* If Đã thanh toán: Locked */}
                        {l.TrangThai === 'Đã thanh toán' && (
                          <span
                            className="p-1.5 text-emerald-600 rounded-lg"
                            title="Lương đã thanh toán hoàn tất, thao tác đã được khóa an toàn"
                          >
                            <Lock className="w-4 h-4" />
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
      <div className="divide-y divide-stone-100 md:hidden">
        {filteredList.length === 0 ? <div className="p-6 text-center text-sm text-stone-400">Không tìm thấy bảng lương nào trong kỳ này.</div> : filteredList.map((l) => <article key={l.LuongID} className="space-y-3 p-4">
          <div className="flex items-start justify-between gap-3"><div><p className="font-bold text-stone-900">{l.HoTen}</p><p className="mt-0.5 text-[11px] text-stone-500">{l.NhanVienID} · {l.Thang} · {l.SoNgayCong}{l.NgayCongChuan ? `/${l.NgayCongChuan}` : ''} công</p></div><span className={"shrink-0 rounded-full px-2.5 py-1 text-[10px] font-bold " + (l.TrangThai === "Chờ duyệt" ? "bg-amber-50 text-amber-700" : l.TrangThai === "Đã duyệt" ? "bg-blue-50 text-blue-700" : "bg-emerald-50 text-emerald-700")}>{l.TrangThai}</span></div>
          <div className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-xl bg-stone-50 p-3 text-xs"><div><span className="text-stone-500">Lương cơ bản</span><p className="mt-0.5 font-semibold">{formatMoney(l.LuongCoBan)}</p></div><div><span className="text-stone-500">Hoa hồng</span><p className="mt-0.5 font-semibold text-[#a97d3e]">{formatMoney(l.HoaHong)}</p></div><div><span className="text-stone-500">Phụ cấp + thưởng</span><p className="mt-0.5 font-semibold text-emerald-700">{formatMoney(l.PhuCap + l.Thuong)}</p></div><div><span className="text-stone-500">Phạt + tạm ứng</span><p className="mt-0.5 font-semibold text-rose-600">{formatMoney(l.Phat + Number(l.KhauTruChamCong || 0) + l.TamUng)}</p></div></div>
          <div className="flex items-center justify-between gap-2"><div><p className="text-[10px] font-semibold uppercase text-stone-500">Thực lãnh</p><p className="text-lg font-bold text-stone-900">{formatMoney(l.ThucLanh)}</p></div><div className="flex flex-wrap justify-end gap-1.5"><button type="button" onClick={() => setPreviewPayslip(l)} className="rounded-lg border border-stone-200 p-2 text-stone-600" title="Xem phiếu lương"><FileText className="h-4 w-4"/></button><button type="button" onClick={() => void downloadPayslipDirect(l)} className="rounded-lg border border-amber-200 p-2 text-[#a97d3e]" title="Tải PDF phiếu lương"><Download className="h-4 w-4"/></button>{l.TrangThai === "Chờ duyệt" && <><button type="button" onClick={() => openEditModal(l)} className="rounded-lg border border-stone-200 p-2 text-stone-600" title="Chỉnh sửa"><Edit2 className="h-4 w-4"/></button><button type="button" onClick={() => setApprovingLuong(l)} className="rounded-lg bg-stone-900 px-3 py-2 text-xs font-bold text-white">Duyệt</button></>}{l.TrangThai === "Đã duyệt" && <button type="button" onClick={() => setPayingLuong(l)} className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white">Đã thanh toán</button>}{l.TrangThai !== "Đã thanh toán" && l.TrangThai !== "Chờ duyệt" && <button type="button" onClick={() => openEditModal(l)} className="rounded-lg border border-stone-200 p-2 text-stone-600"><Edit2 className="h-4 w-4"/></button>}<button type="button" onClick={() => void handleDeleteLuong(l)} disabled={l.TrangThai !== "Chờ duyệt"} className="rounded-lg border border-rose-100 p-2 text-rose-600 disabled:opacity-30" title="Xóa phiếu"><Trash2 className="h-4 w-4"/></button></div></div>
        </article>)}
          </div>
          </>
        )}
      </section>

      {/* Modal: Edit Luong details */}
      {editingLuong && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-fade-in">
          <div className="w-full max-w-lg bg-white rounded-2xl shadow-2xl border border-[#E7DFD5] overflow-hidden flex flex-col max-h-[92vh]">
            <div className="flex items-center justify-between px-4 sm:px-6 py-3 sm:py-4 border-b border-[#E7DFD5] bg-[#FAF8F5] shrink-0">
              <div>
                <h3 className="text-base font-bold font-bridal text-stone-900 uppercase">
                  ĐIỀU CHỈNH PHIẾU LƯƠNG: {editingLuong.HoTen}
                </h3>
                <p className="text-xs text-stone-500">
                  Tháng: {editingLuong.Thang} • Mã: {editingLuong.LuongID}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingLuong(null)}
                className="p-1.5 text-stone-400 hover:text-stone-700 rounded-full"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="p-6 overflow-y-auto space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-stone-700 mb-1">Lương Cơ Bản</label>
                  <input
                    type="number"
                    value={editForm.LuongCoBan}
                    onChange={(e) => setEditForm({ ...editForm, LuongCoBan: Number(e.target.value) })}
                    className="w-full px-3 py-2 border border-stone-200 rounded-lg focus:ring-1 focus:ring-[#bf954f]"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-stone-700 mb-1">Hoa Hồng (Hợp đồng)</label>
                  <input
                    type="number"
                    value={editForm.HoaHong}
                    onChange={(e) => setEditForm({ ...editForm, HoaHong: Number(e.target.value) })}
                    className="w-full px-3 py-2 border border-stone-200 rounded-lg focus:ring-1 focus:ring-[#bf954f]"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-stone-700 mb-1">Phụ Cấp (Xăng xe, ăn ca)</label>
                  <input
                    type="number"
                    value={editForm.PhuCap}
                    onChange={(e) => setEditForm({ ...editForm, PhuCap: Number(e.target.value) })}
                    className="w-full px-3 py-2 border border-stone-200 rounded-lg focus:ring-1 focus:ring-[#bf954f]"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-stone-700 mb-1">Thưởng Nóng / KPI</label>
                  <input
                    type="number"
                    value={editForm.Thuong}
                    onChange={(e) => setEditForm({ ...editForm, Thuong: Number(e.target.value) })}
                    className="w-full px-3 py-2 border border-stone-200 rounded-lg focus:ring-1 focus:ring-[#bf954f]"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-stone-700 mb-1">Phạt vi phạm khác (ngoài chấm công)</label>
                  <p className="mb-1 text-[10px] text-stone-400">Khấu trừ chấm công: -{Number(editingLuong.KhauTruChamCong || 0).toLocaleString('vi-VN')} đ, tự tính từ dữ liệu chấm công.</p>
                  <input
                    type="number"
                    value={editForm.Phat}
                    onChange={(e) => setEditForm({ ...editForm, Phat: Number(e.target.value) })}
                    className="w-full px-3 py-2 border border-stone-200 rounded-lg focus:ring-1 focus:ring-[#bf954f]"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-stone-700 mb-1">Tạm Ứng Trong Kỳ</label>
                  <input
                    type="number"
                    value={editForm.TamUng}
                    onChange={(e) => setEditForm({ ...editForm, TamUng: Number(e.target.value) })}
                    className="w-full px-3 py-2 border border-stone-200 rounded-lg focus:ring-1 focus:ring-[#bf954f]"
                  />
                </div>

                <div className="col-span-2">
                  <label className="block font-semibold text-stone-700 mb-1">Ghi Chú</label>
                  <input
                    type="text"
                    value={editForm.GhiChu}
                    onChange={(e) => setEditForm({ ...editForm, GhiChu: e.target.value })}
                    placeholder="VD: Đã bao gồm thưởng gói váy VIP..."
                    className="w-full px-3 py-2 border border-stone-200 rounded-lg focus:ring-1 focus:ring-[#bf954f]"
                  />
                </div>
              </div>

              {/* Dynamic Net Pay preview */}
              <div className="p-3 bg-[#FAF8F5] rounded-xl border border-[#E7DFD5] flex items-center justify-between">
                <span className="font-semibold text-stone-700">Thực Lãnh Tự Động Tính:</span>
                <span className="text-base font-bold font-mono text-stone-900">
                  {computedNet.toLocaleString('vi-VN')} VNĐ
                </span>
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#E7DFD5]">
                <button
                  type="button"
                  onClick={() => setEditingLuong(null)}
                  className="px-4 py-2 font-medium text-stone-600 hover:text-stone-900"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="px-5 py-2.5 bg-stone-900 hover:bg-stone-800 text-white rounded-xl font-bold uppercase tracking-wider"
                >
                  {savingEdit ? 'Đang lưu...' : 'Lưu Thay Đổi'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Quản lý Tạm ứng lương */}
      {showTamUngModal && createPortal(
        <div
          role="presentation"
          className="fixed inset-0 z-[10000] flex items-center justify-center overflow-y-auto bg-black/60 backdrop-blur-sm p-3 sm:p-4 overscroll-contain"
          style={{
            paddingTop: 'max(12px, env(safe-area-inset-top))',
            paddingBottom: 'max(12px, env(safe-area-inset-bottom))',
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="tam-ung-modal-title"
            className="w-full max-w-3xl bg-white rounded-2xl shadow-2xl border border-[#E7DFD5] overflow-hidden flex flex-col min-h-0"
            style={{ maxHeight: 'calc(100dvh - max(24px, env(safe-area-inset-top) + 12px) - max(24px, env(safe-area-inset-bottom) + 12px))' }}
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-[#E7DFD5] bg-[#FAF8F5]">
              <div>
                <h3 id="tam-ung-modal-title" className="text-base font-bold font-bridal text-stone-900 uppercase flex items-center gap-2">
                  <Wallet className="w-5 h-5 text-[#a97d3e]" /> QUẢN LÝ TẠM ỨNG LƯƠNG
                </h3>
                <p className="text-xs text-stone-500 mt-1">Có thể nhập nhiều khoản tạm ứng cho cùng một nhân viên trong cùng một tháng.</p>
              </div>
              <button type="button" onClick={() => setShowTamUngModal(false)} className="p-1.5 text-stone-400 hover:text-stone-700 rounded-full">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="min-h-0 p-4 sm:p-6 overflow-y-auto overscroll-contain space-y-5">
              <form onSubmit={handleCreateTamUng} className="grid grid-cols-1 md:grid-cols-2 gap-3 p-4 bg-[#FAF8F5] rounded-xl border border-[#E7DFD5]">
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">Nhân viên</label>
                  <select value={tamUngForm.NhanVienID} onChange={(e) => setTamUngForm({ ...tamUngForm, NhanVienID: e.target.value })} className="w-full px-3 py-2 border border-stone-200 rounded-lg bg-white text-sm">
                    <option value="">-- Chọn nhân viên --</option>
                    {staffList.map((staff) => <option key={staff.NhanVienID} value={staff.NhanVienID}>{staff.HoTen} ({staff.NhanVienID})</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">Ngày tạm ứng</label>
                  <input type="date" value={tamUngForm.Ngay} onChange={(e) => setTamUngForm({ ...tamUngForm, Ngay: e.target.value })} className="w-full px-3 py-2 border border-stone-200 rounded-lg bg-white text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">Số tiền tạm ứng</label>
                  <input inputMode="numeric" value={formatMoneyInput(tamUngForm.SoTien || '')} onChange={(e) => setTamUngForm({ ...tamUngForm, SoTien: parseMoneyInput(e.target.value) })} placeholder="VD: 2.000.000" className="w-full px-3 py-2 border border-stone-200 rounded-lg bg-white text-sm font-mono" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">Lý do</label>
                  <input type="text" value={tamUngForm.LyDo} onChange={(e) => setTamUngForm({ ...tamUngForm, LyDo: e.target.value })} placeholder="VD: Tạm ứng chi phí cá nhân" className="w-full px-3 py-2 border border-stone-200 rounded-lg bg-white text-sm" />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-semibold text-stone-700 mb-1">Ghi chú</label>
                  <input type="text" value={tamUngForm.GhiChu} onChange={(e) => setTamUngForm({ ...tamUngForm, GhiChu: e.target.value })} placeholder="Ghi chú thêm nếu cần" className="w-full px-3 py-2 border border-stone-200 rounded-lg bg-white text-sm" />
                </div>
                <div className="md:col-span-2 flex justify-end">
                  <button type="submit" disabled={savingTamUng} className="flex items-center gap-2 px-5 py-2.5 bg-stone-900 hover:bg-stone-800 text-white rounded-xl text-xs font-bold uppercase tracking-wider">
                    <Plus className="w-4 h-4" /> {savingTamUng ? 'ĐANG LƯU...' : 'THÊM KHOẢN TẠM ỨNG'}
                  </button>
                </div>
              </form>
              <div className="border border-[#E7DFD5] rounded-xl overflow-hidden">
                <div className="px-4 py-3 bg-[#FAF8F5] border-b border-[#E7DFD5] flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-stone-700">Tất cả yêu cầu ứng lương (mọi tháng)</span>
                  <span className="text-xs font-mono font-bold text-orange-700">
                    Đã duyệt: {tamUngList.filter(item => !item.TrangThai || item.TrangThai === 'Đã duyệt').reduce((sum, item) => sum + Number(item.SoTien || 0), 0).toLocaleString('vi-VN')} đ
                  </span>
                </div>
                <div className="max-h-64 overflow-y-auto">
                  {tamUngLoading ? (
                    <div className="p-8 text-center text-sm text-stone-400">Đang tải...</div>
                  ) : tamUngList.length === 0 ? (
                    <div className="p-8 text-center text-sm text-stone-400">Chưa có khoản tạm ứng nào trong tháng này.</div>
                  ) : (
                    <table className="w-full text-xs">
                      <thead className="bg-white sticky top-0 border-b border-stone-100">
                        <tr>
                          <th className="px-4 py-2 text-left">Ngày</th>
                          <th className="px-4 py-2 text-left">Nhân viên</th>
                          <th className="px-4 py-2 text-left">Lý do</th>
                          <th className="px-4 py-2 text-right">Số tiền</th>
                          <th className="px-4 py-2 text-left">Trạng thái</th>
                          <th className="px-4 py-2 text-right">Thao tác</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-100">
                        {tamUngList.map((item) => (
                          <tr key={item.TamUngID}>
                            <td className="px-4 py-2.5">{item.Ngay}</td>
                            <td className="px-4 py-2.5 font-semibold">{item.HoTen}</td>
                            <td className="px-4 py-2.5 text-stone-500">{item.LyDo || '—'}</td>
                            <td className="px-4 py-2.5 text-right font-mono font-bold text-orange-700">{Number(item.SoTien).toLocaleString('vi-VN')} đ</td>
                            <td className="px-4 py-2.5">{item.TrangThai || 'Đã duyệt'}</td>
                            <td className="px-4 py-2.5 text-right">
                              {item.TrangThai === 'Chờ duyệt' ? <div className="flex justify-end gap-1"><button type="button" onClick={() => handleReviewTamUng(item, true)} className="px-2 py-1 bg-emerald-600 text-white rounded-md font-bold">Duyệt</button><button type="button" onClick={() => handleReviewTamUng(item, false)} className="px-2 py-1 bg-rose-600 text-white rounded-md font-bold">Từ chối</button></div> : <button type="button" onClick={() => handleDeleteTamUng(item)} className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg" title="Xóa khoản tạm ứng"><Trash2 className="w-4 h-4" /></button>}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}
      {/* Modal: Detailed Luxury Payslip View & Print */}
      {previewPayslip && (
        <div className="fixed inset-0 z-[200] flex items-stretch justify-center bg-white animate-fade-in">
          <div className="w-full h-[100dvh] max-w-none bg-white shadow-2xl overflow-hidden flex flex-col min-h-0 rounded-none">
            <div className="flex items-center justify-between px-4 sm:px-6 py-3 sm:py-4 border-b border-[#E7DFD5] bg-[#FAF8F5] print:hidden shrink-0" style={{ paddingTop: 'max(12px, env(safe-area-inset-top))' }}>
              <span className="text-xs font-bold text-stone-600 uppercase tracking-wider">
                PHIẾU LƯƠNG NHÂN SỰ
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void printPayslip()}
                  className="flex items-center gap-1.5 px-3 py-1.5 border border-stone-300 hover:bg-white rounded-lg text-xs font-medium text-stone-700 transition"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">TẢI PDF PHIẾU LƯƠNG</span>
                  <span className="sm:hidden">Tải PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewPayslip(null)}
                  className="w-9 h-9 flex items-center justify-center rounded-lg border border-stone-200 text-stone-500 hover:bg-stone-100 transition"
                  aria-label="Đóng"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Printable Content */}
            <div id="payslip-print-area" className="p-5 sm:p-8 space-y-6 overflow-y-auto flex-1 min-h-0">
              {/* Studio Header */}
              <div className="text-center pb-4 border-b border-stone-200">
                <h2 className="text-2xl font-bold font-bridal tracking-wider text-stone-900 uppercase">
                  HANH PHAM BRIDAL
                </h2>
                <p className="text-xs text-stone-500 uppercase tracking-widest mt-0.5">
                  321 Lê Quý Đôn, Tân Xuân, Bình Phước, Đồng Nai
                </p>
                <p className="text-xs text-stone-400">Hotline: {studioConfig?.Hotline || '0988 123 456'}</p>
                <div className="inline-block mt-3 px-4 py-1 bg-[#FAF8F5] rounded-full border border-[#E7DFD5]">
                  <span className="text-xs font-bold font-bridal uppercase text-stone-800">
                    PHIẾU BÁO LƯƠNG THÁNG {previewPayslip.Thang}
                  </span>
                </div>
              </div>

              {/* Employee info */}
              <div className="grid grid-cols-2 gap-4 text-xs bg-stone-50 p-4 rounded-xl">
                <div>
                  <span className="text-stone-400">Họ và tên:</span>
                  <p className="font-bold text-stone-900 text-sm mt-0.5">{previewPayslip.HoTen}</p>
                </div>
                <div>
                  <span className="text-stone-400">Mã nhân viên:</span>
                  <p className="font-mono font-bold text-stone-800 mt-0.5">{previewPayslip.NhanVienID}</p>
                </div>
                <div>
                  <span className="text-stone-400">Số ngày công thực tế:</span>
                  <p className="font-semibold text-stone-800 mt-0.5">
                    {previewPayslip.SoNgayCong}{previewPayslip.NgayCongChuan ? ` / ${previewPayslip.NgayCongChuan}` : ''} ngày ({previewPayslip.SoGioLam} giờ)
                  </p>
                </div>
                <div>
                  <span className="text-stone-400">Trạng thái phiếu:</span>
                  <p className="font-bold text-emerald-700 mt-0.5 uppercase tracking-wide">
                    {previewPayslip.TrangThai}
                  </p>
                </div>
              </div>

              {/* Income breakdown table */}
              <table className="w-full text-xs">
                <tbody className="divide-y divide-stone-100">
                  <tr className="py-2">
                    <td className="py-2 text-stone-600">1. Lương cơ bản theo hợp đồng</td>
                    <td className="py-2 text-right font-mono font-semibold">
                      {previewPayslip.LuongCoBan.toLocaleString('vi-VN')} đ
                    </td>
                  </tr>
                  <tr className="py-2">
                    <td className="py-2 text-stone-600">2. Phụ cấp công việc (Ăn trưa, xăng xe)</td>
                    <td className="py-2 text-right font-mono font-semibold text-emerald-700">
                      +{previewPayslip.PhuCap.toLocaleString('vi-VN')} đ
                    </td>
                  </tr>
                  <tr className="py-2">
                    <td className="py-2 text-stone-600">3. Thưởng thành tích & KPI</td>
                    <td className="py-2 text-right font-mono font-semibold text-emerald-700">
                      +{previewPayslip.Thuong.toLocaleString('vi-VN')} đ
                    </td>
                  </tr>
                  <tr className="py-2">
                    <td className="py-2 text-stone-600">4. Hoa hồng hợp đồng váy cưới / makeup đã duyệt</td>
                    <td className="py-2 text-right font-mono font-bold text-[#a97d3e]">
                      +{previewPayslip.HoaHong.toLocaleString('vi-VN')} đ
                    </td>
                  </tr>
                  <tr className="py-2">
                    <td className="py-2 text-stone-600">
                      5. Khấu trừ theo chấm công
                      {previewPayslip.DienGiaiChamCong && (
                        <p className="mt-0.5 text-[10px] leading-snug text-stone-400">{previewPayslip.DienGiaiChamCong}</p>
                      )}
                    </td>
                    <td className="py-2 text-right font-mono text-rose-600 align-top">
                      -{Number(previewPayslip.KhauTruChamCong || 0).toLocaleString('vi-VN')} đ
                    </td>
                  </tr>
                  <tr className="py-2">
                    <td className="py-2 text-stone-600">6. Phạt vi phạm nội quy khác</td>
                    <td className="py-2 text-right font-mono text-rose-600">
                      -{previewPayslip.Phat.toLocaleString('vi-VN')} đ
                    </td>
                  </tr>
                  <tr className="py-2">
                    <td className="py-2 text-stone-600">7. Tạm ứng lương trong tháng</td>
                    <td className="py-2 text-right font-mono text-rose-600">
                      -{previewPayslip.TamUng.toLocaleString('vi-VN')} đ
                    </td>
                  </tr>
                  <tr className="border-t-2 border-stone-800 bg-[#FAF8F5]">
                    <td className="py-3 px-2 font-bold text-stone-900 uppercase">
                      THỰC LÃNH CHUYỂN KHOẢN
                    </td>
                    <td className="py-3 px-2 text-right font-mono text-base font-bold text-stone-900">
                      {previewPayslip.ThucLanh.toLocaleString('vi-VN')} VNĐ
                    </td>
                  </tr>
                </tbody>
              </table>

              {/* Detailed approved commission ledger for employee reconciliation */}
              {(() => {
                const payrollMonth = String(previewPayslip.Thang || '');
                const approvedDetails = commissionList.filter((item) => {
                  const date = String(item.Ngay || '');
                  const monthKey = date.length >= 7 ? date.slice(5, 7) + '/' + date.slice(0, 4) : '';
                  return String(item.NhanVienID) === String(previewPayslip.NhanVienID)
                    && monthKey === payrollMonth
                    && item.TrangThai === 'Đã duyệt';
                });
                return (
                  <section className="space-y-2">
                    <h3 className="text-sm font-bold uppercase tracking-wide text-stone-800">Chi tiết hoa hồng đã duyệt — đối chiếu</h3>
                    <table className="w-full text-xs border-collapse">
                      <thead><tr className="bg-stone-100">
                        <th className="border border-stone-200 p-2 text-left">Ngày</th>
                        <th className="border border-stone-200 p-2 text-left">Nội dung</th>
                        <th className="border border-stone-200 p-2 text-right">Tiền show</th>
                        <th className="border border-stone-200 p-2 text-right">Hoa hồng</th>
                      </tr></thead>
                      <tbody>
                        {approvedDetails.length ? approvedDetails.map((item) => (
                          <tr key={item.HoaHongID}>
                            <td className="border border-stone-200 p-2 whitespace-nowrap">{item.Ngay}</td>
                            <td className="border border-stone-200 p-2">{item.NoiDung || item.LoaiKhoan || '—'}</td>
                            <td className="border border-stone-200 p-2 text-right whitespace-nowrap">{Number(item.LoaiKhoan === 'Tiền Show' ? item.SoTienHoaHong || item.DoanhThu || 0 : 0).toLocaleString('vi-VN')} đ</td>
                            <td className="border border-stone-200 p-2 text-right whitespace-nowrap">{Number(item.LoaiKhoan !== 'Tiền Show' ? item.SoTienHoaHong || 0 : 0).toLocaleString('vi-VN')} đ</td>
                          </tr>
                        )) : <tr><td colSpan={4} className="border border-stone-200 p-2 text-center text-stone-500">Không có khoản hoa hồng đã duyệt được ghi nhận chi tiết trong kỳ này.</td></tr>}
                      </tbody>
                      <tfoot><tr className="bg-stone-50 font-bold">
                        <td colSpan={2} className="border border-stone-200 p-2">Tổng chi tiết liệt kê</td>
                        <td className="border border-stone-200 p-2 text-right">{approvedDetails.filter((item) => item.LoaiKhoan === 'Tiền Show').reduce((sum, item) => sum + Number(item.SoTienHoaHong || item.DoanhThu || 0), 0).toLocaleString('vi-VN')} đ</td>
                        <td className="border border-stone-200 p-2 text-right">{approvedDetails.filter((item) => item.LoaiKhoan !== 'Tiền Show').reduce((sum, item) => sum + Number(item.SoTienHoaHong || 0), 0).toLocaleString('vi-VN')} đ</td>
                      </tr></tfoot>
                    </table>
                    <p className="text-[10px] text-stone-500">Chi tiết chỉ liệt kê các khoản đã duyệt trong kỳ; phần tổng lương phía trên vẫn giữ nguyên số liệu bảng lương đã lưu.</p>
                  </section>
                );
              })()}

              {/* Signatures */}
              <div className="grid grid-cols-2 text-center text-xs pt-8 border-t border-dashed border-stone-200">
                <div>
                  <p className="font-semibold text-stone-700">NGƯỜI LẬP BIỂU</p>
                  <p className="text-[10px] text-stone-400 mt-0.5">(Ký và ghi rõ họ tên)</p>
                  <div className="h-14"></div>
                  <p className="font-bold text-stone-800">{previewPayslip.NguoiDuyet || 'Hạnh Phạm'}</p>
                </div>
                <div>
                  <p className="font-semibold text-stone-700">NGƯỜI NHẬN LƯƠNG</p>
                  <p className="text-[10px] text-stone-400 mt-0.5">(Xác nhận đã nhận đủ)</p>
                  <div className="h-14"></div>
                  <p className="font-bold text-stone-800">{previewPayslip.HoTen}</p>
                </div>
              </div>
            </div>
            <div className="shrink-0 border-t border-[#E7DFD5] bg-white p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] print:hidden">
              <button
                type="button"
                onClick={() => setPreviewPayslip(null)}
                className="w-full min-h-12 flex items-center justify-center gap-2 rounded-xl bg-stone-900 px-4 py-3 text-sm font-bold text-white shadow-sm active:scale-[0.99]"
              >
                <X className="w-5 h-5" />
                ĐÓNG PHIẾU LƯƠNG · QUAY LẠI
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal for Ứng Lương - rendered at viewport level */}
      <ConfirmationModal
        isOpen={Boolean(reviewingTamUng)}
        onClose={() => {
          if (!reviewingTamUngLoading) {
            setReviewingTamUng(null);
            setReviewingTamUngError(null);
          }
        }}
        onConfirm={confirmReviewTamUng}
        title={reviewTamUngApprove ? "XÁC NHẬN DUYỆT ỨNG LƯƠNG" : "XÁC NHẬN TỪ CHỐI ỨNG LƯƠNG"}
        message={reviewingTamUng
          ? `Bạn có chắc chắn muốn ${reviewTamUngApprove ? 'duyệt' : 'từ chối'} yêu cầu ứng ${Number(reviewingTamUng.SoTien || 0).toLocaleString('vi-VN')} đ của ${reviewingTamUng.HoTen}? ${reviewTamUngApprove ? 'Khoản ứng sẽ được khấu trừ vào bảng lương kỳ tương ứng sau khi duyệt.' : 'Yêu cầu này sẽ không được khấu trừ vào lương.'}`
          : ''}
        confirmText={reviewTamUngApprove ? "XÁC NHẬN DUYỆT" : "XÁC NHẬN TỪ CHỐI"}
        cancelText="QUAY LẠI"
        type={reviewTamUngApprove ? "success" : "danger"}
        loading={reviewingTamUngLoading}
        errorMessage={reviewingTamUngError}
        fullScreen
      />

      {/* Confirmation Modal for Duyệt Lương */}
      <ConfirmationModal
        isOpen={Boolean(approvingLuong)}
        onClose={() => setApprovingLuong(null)}
        onConfirm={handleApprove}
        title="XÁC NHẬN DUYỆT LƯƠNG"
        message={`Bạn có chắc chắn muốn duyệt khoản lương này cho ${approvingLuong?.HoTen} (Thực lãnh: ${approvingLuong?.ThucLanh.toLocaleString('vi-VN')} VNĐ)?`}
        confirmText="XÁC NHẬN DUYỆT"
        type="info"
      />

      {/* Confirmation Modal for Đã Thanh Toán */}
      <ConfirmationModal
        isOpen={Boolean(payingLuong)}
        onClose={() => setPayingLuong(null)}
        onConfirm={handlePay}
        title="XÁC NHẬN ĐÃ THANH TOÁN"
        message={`Bạn có chắc chắn khoản lương này (${payingLuong?.ThucLanh.toLocaleString('vi-VN')} VNĐ) của ${payingLuong?.HoTen} đã được thanh toán? Sau khi xác nhận, phiếu lương sẽ được khóa an toàn.`}
        confirmText="XÁC NHẬN ĐÃ THANH TOÁN"
        type="success"
      />
    </div>
  );
};
