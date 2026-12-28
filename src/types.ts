// HANH PHAM BRIDAL - System Types & Interfaces
import type { IncomeRuleTable } from './utils/incomeRules';

export type TrangThaiNhanVien = 'Đang Làm' | 'Tạm nghỉ' | 'Nghỉ';
export type QuyenNguoiDung = 'Admin' | 'Nhân viên' | 'Freelancer' | 'Sale';
export type TrangThaiChamCong = 'Có mặt' | 'Đi trễ' | 'Về sớm' | 'Nghỉ' | 'Nghỉ phép';
export type TrangThaiLuong = 'Chờ duyệt' | 'Đã duyệt' | 'Đã thanh toán';
export type TrangThaiHoaHong = 'Chờ duyệt' | 'Đã duyệt' | 'Từ chối';
export type LoaiKhoanThuNhap = 'Tiền Show' | 'Hoa Hồng';

export interface NhanVien {
  NhanVienID: string;
   // Tên dùng để đăng nhập hệ thống
  TenDangNhap: string;
  HoTen: string;
  Email: string;
  SDT: string;
  ChucVu: string;
  LuongCoBan: number;
  NgayVaoLam: string;
  TrangThai: TrangThaiNhanVien;
  /** Ngày làm việc cuối cùng (YYYY-MM-DD), chỉ có khi TrangThai = 'Nghỉ'. */
  NgayNghiViec?: string;
  AnhNhanVien: string;
  Quyen: QuyenNguoiDung;
  MatKhau?: string; // Hashed password
  /** @deprecated Legacy plaintext password field. Never stored; stripped on load. */
  MatKhauHienThi?: string;
  SoTaiKhoan?: string; // Số tài khoản ngân hàng
  NganHang?: string; // Tên ngân hàng (Vietcombank, Techcombank, MB Bank...)
  TenChuTaiKhoan?: string; // Tên chủ tài khoản (in hoa không dấu)
  ChiNhanhNganHang?: string; // Chi nhánh ngân hàng
  BiKhoa?: boolean;
  GhiChu?: string;
  TaoLuc?: string;
}

export interface ChamCong {
  ChamCongID: string;
  NhanVienEmail: string;
  NhanVienID: string;
  HoTen: string;
  Ngay: string; // YYYY-MM-DD
  CheckIn?: string; // HH:mm:ss
  AnhCheckIn?: string; // base64 or URL
  GPSCheckIn?: string; // "Lat, Lng (Address)"
  CheckOut?: string; // HH:mm:ss
  AnhCheckOut?: string;
  HasCheckInPhoto?: boolean;
  HasCheckOutPhoto?: boolean;
  GPSCheckOut?: string;
  SoGioLam?: number; // Hours (e.g. 8.5)
  TrangThai: TrangThaiChamCong;
  GhiChu?: string;
  KetQuaGiaiTrinh?: 'Chấp nhận' | 'Không chấp nhận';
  GhiChuDuyet?: string;
  NguoiDuyetGiaiTrinh?: string;
  NgayDuyetGiaiTrinh?: string;
}

/** Một ngày trong bảng chấm công chi tiết tháng. */
export interface BangCongNgay {
  Ngay: string; // YYYY-MM-DD
  CheckIn?: string;
  CheckOut?: string;
  SoGioLam?: number;
  /** Kết quả xét công của ngày, cùng công thức với bảng lương. */
  Loai: string;
  Cong: number;
  TrangThai?: TrangThaiChamCong;
  GhiChu?: string;
  KetQuaGiaiTrinh?: ChamCong['KetQuaGiaiTrinh'];
  GhiChuDuyet?: string;
}

/** Bảng chấm công chi tiết một tháng của một nhân viên. Không chứa số tiền. */
export interface BangCongThang {
  NhanVienID: string;
  HoTen: string;
  ChucVu: string;
  /** Freelancer không có công chuẩn, chỉ liệt kê ngày có chấm công. */
  LaFreelancer: boolean;
  Thang: string; // MM/YYYY
  ThangDaKetThuc: boolean;
  NgayDiLam: number;
  SoNgayCong: number;
  NgayCongChuan: number;
  SoGioLam: number;
  NgayVang: number;
  NgayNghiPhepCoLuong: number;
  NgayNghiKhongLuong: number;
  SoLanTre: number;
  SoLanThieuCheckOut: number;
  NgayDuocMien: number;
  SoNgayBiTru: number;
  ChiTiet: BangCongNgay[];
}

export interface TamUng {
  TamUngID: string;
  NhanVienID: string;
  HoTen: string;
  Ngay: string;
  Thang: string;
  SoTien: number;
  LyDo?: string;
  GhiChu?: string;
  TaoLuc: string;
  TaoBoi: string;
  TrangThai?: 'Chờ duyệt' | 'Đã duyệt' | 'Từ chối';
  NgayDuyet?: string;
  NguoiDuyet?: string;
  LyDoTuChoi?: string;
}

export interface Luong {
  LuongID: string;
  NhanVienID: string;
  HoTen: string;
  Thang: string; // MM/YYYY
  LuongCoBan: number;
  SoNgayCong: number;
  SoGioLam: number;
  PhuCap: number;
  Thuong: number;
  HoaHong: number;
  Phat: number;
  TamUng: number;
  /** Khấu trừ tự động theo chấm công (vắng, nghỉ không lương, trễ sau 09:30, thiếu check-out). */
  KhauTruChamCong?: number;
  /** Số ngày làm việc bắt buộc trong tháng theo chính sách chấm công. */
  NgayCongChuan?: number;
  NgayVangKhongPhep?: number;
  NgayNghiPhepCoLuong?: number;
  NgayNghiKhongLuong?: number;
  SoNuaNgayBiTru?: number;
  SoNgayBiTru?: number;
  /** Diễn giải công thức khấu trừ chấm công, hiển thị trên phiếu lương. */
  DienGiaiChamCong?: string;
  /** Thời điểm đối chiếu chấm công gần nhất. */
  DongBoChamCongLuc?: string;
  /** Phần hoa hồng / show của tháng trước được duyệt muộn, đã gồm trong HoaHong. */
  HoaHongKyTruoc?: number;
  /** Hoa hồng / show của tháng đã trả riêng, không cộng vào thực lãnh. */
  HoaHongDaTra?: number;
  /** Nợ (tạm ứng, khấu trừ vượt lương) chuyển từ kỳ trước sang. */
  NoKyTruoc?: number;
  /** Nợ còn lại của kỳ này, chuyển sang kỳ sau. */
  NoChuyenSau?: number;
  TongLuong: number;
  ThucLanh: number;
  TrangThai: TrangThaiLuong;
  GhiChu?: string;
  NgayTao?: string;
  NgayDuyet?: string;
  NguoiDuyet?: string;
  NgayThanhToan?: string;
  NguoiThanhToan?: string;
}

export interface HoaHong {
  HoaHongID: string;
  /** Branch for new entries; legacy records intentionally remain unset. */
  ChiNhanh?: 'HP_DONG_XOAI' | 'HP_BINH_LONG';
  NhanVienID: string;
  HoTen: string;
  Ngay: string; // YYYY-MM-DD
  NoiDung: string;
  LoaiKhoan?: LoaiKhoanThuNhap; // 'Tiền Show' | 'Hoa Hồng'
  DoanhThu: number;
  TyLeHoaHong: number; // e.g. 5 for 5%
  SoTienHoaHong: number;
  AnhChungTu?: string; // Bill cọc, hợp đồng, hoặc ảnh chụp cô dâu tại tiệc
  TrangThai: TrangThaiHoaHong;
  LuongID?: string;
  NgayDuyet?: string;
  NguoiDuyet?: string;
  GhiChu?: string;
  /** Công việc trong bảng giá & công thức đã dùng để tính; trống nếu nhập tay. */
  CongViecID?: string;
  /** Diễn giải cách tính tại thời điểm kê khai, không đổi khi bảng giá đổi. */
  DienGiai?: string;
  TaoBoi?: 'Admin' | 'Nhân viên';
  TrangThaiThanhToan?: 'Đã thanh toán' | 'Chưa thanh toán';
  PhuongThucThanhToan?: 'Chuyển khoản' | 'Tiền mặt' | '';
}

export type LoaiSanPhamKho = 'Váy cưới' | 'Vest' | 'Áo dài' | 'Phụ kiện';
export type TrangThaiSanPhamKho = 'Có sẵn' | 'Đã đặt' | 'Đang thuê' | 'Đang giặt' | 'Đang sửa' | 'Hư hỏng' | 'Thanh lý';

export interface VayCuoiItem {
  VayCuoiID: string;
  MaQR: string;
  TenSanPham: string;
  LoaiSanPham: LoaiSanPhamKho;
  BoSuuTap?: string;
  Size?: string;
  MauSac?: string;
  GiaNhap?: number;
  GiaThue?: number;
  GiaBan?: number;
  AnhUrl?: string;
  TrangThai: TrangThaiSanPhamKho;
  ViTri?: string;
  TinhTrang?: string;
  GhiChu?: string;
  TaoLuc: string;
  CapNhatLuc: string;
  TaoBoi: string;
  CapNhatBoi: string;
}

export type QuanLyModule = 'CONG_VIEC' | 'HOP_DONG' | 'THU_CHI' | 'NGHI_PHEP' | 'THU_VAY' | 'LICH_CUOI';

export interface QuanLyRecord {
  QuanLyID: string;
  Module: QuanLyModule;
  DuLieu: Record<string, any>;
  TaoLuc: string;
  CapNhatLuc: string;
  TaoBoi: string;
}

export interface ThongKeKPI {
  KPI_ID: string;
  TieuDe: string;
  MoTa: string;
  GiaTri: number | string;
  CapNhatLuc: string;
}

export interface AuditLog {
  LogID: string;
  NguoiThucHien: string;
  Email: string;
  HanhDong: string;
  ChiTiet: string;
  IP?: string;
  ThoiGian: string;
}

export interface ThongBao {
  NotificationID: string;
  NhanVienID?: string; // undefined = all or admin
  LienKetID?: string; // QuanLyID của công việc hoặc lịch cưới cần mở
  TieuDe: string;
  NoiDung: string;
  Loai: 'info' | 'success' | 'warning' | 'alert';
  DaDoc: boolean;
  TaoLuc: string;
}

export interface SystemConfig {
  TenStudio: string;
  DiaChi: string;
  Hotline: string;
  KinhDoStudio: number;
  ViDoStudio: number;
  BanKinhChoPhepMet: number;
  GioVaoCaChuan: string; // "08:30"
  GioTanCaChuan: string; // "17:30"
  TuDongTaoLuongNgay: number; // 1
  TuDongTaoLuongGio: string; // "00:05"
  AutomationEnabled: boolean;
  LanChayCuoi?: string;
  /** Bảng giá & công thức tiền show, hoa hồng. Chưa chỉnh thì dùng bảng gốc. */
  CongThucThuNhap?: IncomeRuleTable;
}

export interface AppDesignTheme {
  brandName: string;
  brandSubtitle: string;
  tagline: string;
  logoType: 'monogram_crest' | 'diamond_tiara' | 'wedding_rings' | 'minimalist_text' | 'custom_url';
  customLogoUrl: string;
  logoSize: 'sm' | 'md' | 'lg' | 'xl';
  primaryColor: string;
  primaryHoverColor: string;
  accentColor: string;
  navbarBgColor: string;
  navbarTextColor: string;
  appBgColor: string;
  cardBorderRadius: 'sm' | 'md' | 'lg' | 'xl' | '2xl' | '3xl';
  fontFamily: 'serif' | 'sans' | 'playfair' | 'montserrat';
  buttonStyle: 'rounded' | 'pill' | 'square';
  showBackgroundGlow: boolean;
  cardShadow: 'none' | 'sm' | 'md' | 'lg' | 'glow';
  footerText: string;
}

export interface AuthResponse {
  user: Omit<NhanVien, 'MatKhau'>;
  token: string;
}


export type InventoryCategory = 'Váy cưới' | 'Vest' | 'Áo dài' | 'Phụ kiện';
export type InventoryStatus = 'Có sẵn' | 'Đang đặt' | 'Đang thuê' | 'Đang giặt' | 'Đang sửa' | 'Hư hỏng' | 'Thanh lý';

export interface InventoryItem {
  id: string;
  qrCode: string;
  name: string;
  category: InventoryCategory;
  size: string;
  color: string;
  collection: string;
  rentalPrice: number;
  salePrice: number;
  status: InventoryStatus;
  location?: string;
  locationNote?: string;
  imageUrl: string;
  notes: string;
  description?: string;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
}

export interface InventoryEvent {
  id: string;
  itemId: string;
  action: 'Nhập kho' | 'Đặt thuê' | 'Xuất thuê' | 'Trả kho' | 'Giặt' | 'Sửa chữa' | 'Kiểm kê' | 'Cập nhật';
  note: string;
  performedBy: string;
  createdAt: string;
}
