import React, { useState } from 'react';
import { useTheme } from '../context/ThemeContext';
import {
  Bell,
  LogOut,
  User,
  Clock,
  CalendarDays,
  DollarSign,
  Award,
  Users,
  BarChart3,
  Settings,
  Menu,
  X,
  Contact,
  FileText,
  Wallet,
  Shirt,
  CheckSquare,
} from 'lucide-react';

import type { NhanVien, ThongBao } from '../types';
import { HanhPhamLogo } from './HanhPhamLogo';

interface NavbarProps {
  currentUser: NhanVien;
  currentTab: string;
  onTabChange: (tab: string) => void;
  onOpenWorkItem: (id: string) => void;
  onLogout: () => void;
  onQuickSwitchUser: (email: string) => void;
  notifications: ThongBao[];
  onMarkReadNotifications: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  currentUser,
  currentTab,
  onTabChange,
  onOpenWorkItem,
  onLogout,
  onQuickSwitchUser,
  notifications,
  onMarkReadNotifications,
}) => {
  const { theme } = useTheme();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [notifDropdownOpen, setNotifDropdownOpen] = useState(false);
  // HẠNH PHẠM MANAGER now uses one consistent light ivory/champagne theme.
  // Force the document preference to light so old saved dark-mode settings cannot
  // reintroduce dark surfaces in individual modules.
  React.useEffect(() => {
    document.documentElement.dataset.hpMode = 'light';
    try { localStorage.setItem('hp-ui-mode', 'light'); } catch {}
  }, []);
  const modeToggle = null;
  void onQuickSwitchUser;

  const unreadCount = notifications.filter((n) => !n.DaDoc).length;
  const isAdmin = currentUser.Quyen === 'Admin';
  const isFreelancer = currentUser.Quyen === 'Freelancer';
  const isSale = currentUser.Quyen === 'Sale';

  // ============================================================
  // ADMIN TABS
  // ============================================================
  const adminTabs = [
    { id: 'dashboard', label: 'Tổng quan', shortLabel: 'Tổng quan', icon: BarChart3 },
    { id: 'chamcong', label: 'Chấm công', shortLabel: 'Chấm công', icon: Clock },
    { id: 'luong', label: 'Lương & Hoa hồng', shortLabel: 'Lương & HH', icon: DollarSign },
    { id: 'hopdong', label: 'Hợp đồng', shortLabel: 'Hợp đồng', icon: FileText },
    { id: 'congviec', label: 'Công việc', shortLabel: 'Công việc', icon: CheckSquare },
    { id: 'khovay', label: 'Kho váy & QR', shortLabel: 'Kho váy', icon: Shirt },
    { id: 'thuchi', label: 'Thu chi', shortLabel: 'Thu chi', icon: Wallet },
    { id: 'nhanvien', label: 'Nhân viên', shortLabel: 'Nhân viên', icon: Users },
    { id: 'thietlap', label: 'Setting', shortLabel: 'Setting', icon: Settings },
  ];

  // ============================================================
  // EMPLOYEE TABS
  // ============================================================
  const employeeTabs = [
    { id: 'home', label: 'Trang chủ', shortLabel: 'Trang chủ', icon: BarChart3 },
    { id: 'congviec', label: 'Công việc', shortLabel: 'Công việc', icon: CheckSquare },
    { id: 'profile_me', label: 'Thông tin cá nhân', shortLabel: 'Thông tin', icon: User },
    { id: 'chamcong_me', label: 'Chấm công', shortLabel: 'Chấm công', icon: Clock },
    { id: 'nghiphep_me', label: 'Xin nghỉ phép', shortLabel: 'Nghỉ phép', icon: FileText },
    { id: 'luong_me', label: 'Lương & Thu nhập', shortLabel: 'Lương', icon: DollarSign },
    { id: 'hoahong_me', label: 'Hoa hồng', shortLabel: 'Hoa hồng', icon: Award },
    { id: 'danhba_me', label: 'Danh bạ nhân viên', shortLabel: 'Danh bạ', icon: Contact },
    { id: 'thuchi_me', label: 'Thu chi của tôi', shortLabel: 'Thu chi', icon: Wallet },
  ];

  const saleTabs = [
    ...employeeTabs,
    { id: 'hopdong_me', label: 'Hợp đồng', shortLabel: 'Hợp đồng', icon: FileText },
  ];

  const freelancerTabs = [
    { id: 'luong_me', label: 'Lương & Thu nhập', shortLabel: 'Lương & TN', icon: DollarSign },
    { id: 'congviec', label: 'Công việc', shortLabel: 'Công việc', icon: CheckSquare },
    { id: 'danhba_me', label: 'Danh bạ nhân viên', shortLabel: 'Danh bạ', icon: Contact },
    { id: 'chamcong_me', label: 'Lịch làm việc', shortLabel: 'Lịch làm việc', icon: BarChart3 },
    { id: 'nghiphep_me', label: 'Xin nghỉ phép', shortLabel: 'Nghỉ phép', icon: FileText },
  ];

  const activeTabs = isAdmin ? adminTabs : isFreelancer ? freelancerTabs : isSale ? saleTabs : employeeTabs;

  // ============================================================
  // CHANGE TAB
  // ============================================================
  const handleTabChange = (tab: string) => {
    onTabChange(tab);
    setMobileMenuOpen(false);
    setNotifDropdownOpen(false);
  };

  // Mở đúng màn hình của thông báo. Mỗi vai trò có tên tab riêng, nên luôn chọn
  // tab mà người dùng thật sự có để không rơi vào trang trống.
  const openNotification = (n: ThongBao) => {
    setNotifDropdownOpen(false);
    setMobileMenuOpen(false);
    if (n.LienKetID) { onOpenWorkItem(n.LienKetID); return; }
    const title = n.TieuDe.toLowerCase();
    const text = `${n.TieuDe} ${n.NoiDung}`.toLowerCase();
    const candidates = /công việc|lịch cưới|phân công lịch/.test(title) ? ['congviec']
      : /thu chi|phiếu thu|phiếu chi|thu nhập/.test(text) ? ['thuchi', 'thuchi_me']
      : /hoa hồng/.test(text) ? ['luong', 'hoahong_me', 'luong_me']
      : /lương/.test(text) ? ['luong', 'luong_me']
      : /nghỉ phép|đơn nghỉ/.test(text) ? ['chamcong', 'nghiphep_me']
      : /hợp đồng/.test(text) ? ['hopdong', 'hopdong_me'] : [];
    onTabChange(candidates.find((id) => activeTabs.some((tab) => tab.id === id)) || activeTabs[0].id);
  };

  // ============================================================
  // LOGOUT
  // ============================================================
  const handleLogout = () => {
    setMobileMenuOpen(false);
    setNotifDropdownOpen(false);
    onLogout();
  };

  return (
    <header
      className="hp-navbar sticky top-0 z-50 bg-white/95 backdrop-blur-xl border-b border-[#E7DFD5] shadow-sm"
    >
      {/* ======================================================
          MOBILE
      ====================================================== */}
      <div className="hp-mobile-shell lg:hidden">

        {/* ====================================================
            MOBILE BRAND HEADER
        ==================================================== */}
        <div
          className="
            px-3 sm:px-4
            flex items-center justify-between
            gap-3
            bg-white/95
          "
          style={{
            paddingTop: 'max(10px, env(safe-area-inset-top))',
            paddingBottom: '9px',
            minHeight: 'calc(62px + env(safe-area-inset-top))',
          }}
        >
          {/* LOGO + BRAND */}
          <button
            type="button"
            onClick={() =>
              handleTabChange(isAdmin ? 'dashboard' : 'home')
            }
            className="
              flex items-center gap-2.5
              min-w-0 flex-1
              text-left
              active:opacity-70
              transition
            "
            aria-label="Trang chủ"
          >
            <div className="shrink-0">
              <HanhPhamLogo
                size={theme.logoSize}
                variant="gold"
                logoUrl={theme.customLogoUrl}
              />
            </div>

            <div className="min-w-0">
              <div
                className="
                  font-bridal
                  text-[14px]
                  sm:text-[15px]
                  leading-tight
                  font-bold
                  tracking-[0.08em]
                  text-stone-900
                  whitespace-nowrap
                "
              >
                HẠNH PHẠM
              </div>

              <div
                className="
                  text-[8px]
                  sm:text-[9px]
                  leading-tight
                  tracking-[0.22em]
                  text-[#a97d3e]
                  font-semibold
                "
              >
                MANAGER
              </div>
            </div>
          </button>

          {/* ACTIONS */}
          <div className="flex items-center gap-1 shrink-0">
            {modeToggle}

            {/* =================================================
                NOTIFICATION
            ================================================= */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotifDropdownOpen((prev) => !prev);

                  if (!notifDropdownOpen && unreadCount > 0) {
                    onMarkReadNotifications();
                  }
                }}
                className="
                  relative
                  w-10 h-10
                  flex items-center justify-center
                  rounded-xl
                  text-stone-600
                  hover:bg-[#FAF8F5]
                  active:bg-[#F4EEE7]
                "
                aria-label="Thông báo"
              >
                <Bell className="w-[19px] h-[19px]" />

                {unreadCount > 0 && (
                  <span
                    className="
                      absolute
                      top-1
                      right-1
                      min-w-[17px]
                      h-[17px]
                      px-1
                      bg-rose-500
                      text-white
                      text-[9px]
                      font-bold
                      rounded-full
                      flex items-center justify-center
                    "
                  >
                    {unreadCount > 99 ? '99+' : unreadCount}
                  </span>
                )}
              </button>

              {/* NOTIFICATION POPUP */}
              {notifDropdownOpen && (
                <div
                  className="
                    absolute
                    right-0
                    top-12
                    w-[min(88vw,340px)]
                    bg-white
                    rounded-2xl
                    shadow-2xl
                    border border-[#E7DFD5]
                    p-3
                    z-[120]
                  "
                >
                  <div className="flex items-center justify-between pb-2 border-b border-stone-100">
                    <span className="text-xs font-bold text-stone-900 uppercase tracking-wider">
                      Thông báo
                    </span>

                    <button
                      type="button"
                      onClick={onMarkReadNotifications}
                      className="text-[11px] text-[#bf954f] hover:underline"
                    >
                      Đã đọc tất cả
                    </button>
                  </div>

                  <div className="max-h-[55vh] overflow-y-auto">
                    {notifications.length === 0 ? (
                      <p className="text-xs text-stone-400 py-6 text-center">
                        Không có thông báo mới
                      </p>
                    ) : (
                      notifications.slice(0, 8).map((n) => (
                        <button
                          key={n.NotificationID}
                          type="button"
                          onClick={() => openNotification(n)}
                          className="block w-full py-3 border-b border-stone-100 last:border-0 text-left hover:bg-stone-50"
                        >
                          <p className="text-xs font-semibold text-stone-800">
                            {n.TieuDe}
                          </p>

                          <p className="text-[11px] text-stone-500 leading-relaxed mt-1">
                            {n.NoiDung}
                          </p>

                          <p className="text-[9px] text-stone-400 mt-1">
                            {new Date(
                              n.TaoLuc
                            ).toLocaleDateString('vi-VN')}
                          </p>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* ACCOUNT AVATAR — module navigation remains in bottom "Thêm" */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setAccountMenuOpen((open) => !open);
                  setNotifDropdownOpen(false);
                }}
                className="hp-account-avatar w-10 h-10 rounded-full overflow-hidden flex items-center justify-center border-2 border-[#d8bd8d] bg-[#f4ead8] text-[#8b642c] shadow-sm active:scale-95"
                aria-label="Tài khoản của tôi"
                title="Tài khoản"
              >
                {currentUser.AnhNhanVien ? (
                  <img src={currentUser.AnhNhanVien} alt="Ảnh đại diện" className="w-full h-full object-cover" />
                ) : (
                  <span className="text-sm font-bold">{(currentUser.HoTen || 'U').trim().charAt(0).toUpperCase()}</span>
                )}
              </button>
              {accountMenuOpen && (
                <div className="absolute right-0 top-12 z-[140] w-64 rounded-2xl border border-[#e7dfd5] bg-white p-3 shadow-2xl">
                  <div className="flex items-center gap-3 border-b border-stone-100 pb-3">
                    <div className="w-11 h-11 rounded-full overflow-hidden border border-[#d8bd8d] bg-[#f4ead8] flex items-center justify-center text-[#8b642c] font-bold">
                      {currentUser.AnhNhanVien ? <img src={currentUser.AnhNhanVien} alt="" className="w-full h-full object-cover"/> : (currentUser.HoTen || 'U').trim().charAt(0).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-stone-900 truncate">{currentUser.HoTen}</p>
                      <p className="text-xs text-stone-500 truncate">{currentUser.ChucVu || currentUser.Quyen}</p>
                    </div>
                  </div>
                  <button type="button" onClick={() => { setAccountMenuOpen(false); onLogout(); }} className="mt-3 w-full rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-rose-600 hover:bg-rose-50">
                    Đăng xuất
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* MOBILE BOTTOM NAV — primary shortcuts + drawer for remaining modules */}
        <div className="hp-mobile-tabbar">
          <div className="hp-mobile-bottom-inner">
            {(isAdmin
              ? ['dashboard','luong','chamcong','thuchi']
              : isFreelancer
                ? ['luong_me','chamcong_me','danhba_me']
                : ['home','chamcong_me','luong_me','thuchi_me']
            ).flatMap((id) => {
              const tab = activeTabs.find((item) => item.id === id);
              return tab ? [tab] : [];
            }).map((tab) => {
              const Icon = tab.icon;
              const active = currentTab === tab.id;
              return <button key={tab.id} type="button" onClick={() => handleTabChange(tab.id)} className={active ? 'hp-bottom-item is-active' : 'hp-bottom-item'}>
                <Icon className="w-5 h-5"/>
                <span>{tab.shortLabel}</span>
              </button>;
            })}
            <button type="button" onClick={() => { setMobileMenuOpen(true); setNotifDropdownOpen(false); }} className="hp-bottom-item">
              <Menu className="w-5 h-5"/><span>Thêm</span>
            </button>
          </div>
        </div>
      </div>

      {/* ======================================================
          DESKTOP HEADER
      ====================================================== */}
      <div className="hp-desktop-shell hidden lg:block" style={{ background: "linear-gradient(180deg,#fffdf8 0%,#f4eadb 100%)", color: "#3b2b1c", borderRight: "1px solid #e5d5bd" }}>
        <div className="hp-desktop-inner max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">

          <div className="flex items-center justify-between h-16">

            {/* LOGO */}
            <div className="flex items-center gap-3">
              <HanhPhamLogo
                size={theme.logoSize}
                variant="gold"
                logoUrl={theme.customLogoUrl}
              />

              <div className="flex items-center gap-2">
                <span className="font-bridal text-xl font-bold tracking-wider text-stone-900 uppercase">
                  HẠNH PHẠM MANAGER
                </span>

                <span
                  className={`text-[10px] font-semibold uppercase px-2 py-0.5 rounded-full tracking-wider border ${
                    isAdmin
                      ? 'bg-stone-900 text-[#dfc79f] border-[#c5a059]'
                      : 'bg-[#faf8f5] text-[#a97d3e] border-[#ebdcc3]'
                  }`}
                >
                  {currentUser.Quyen}
                </span>
              </div>
            </div>

            {/* ACTIONS */}
            <div className="flex items-center gap-2 sm:gap-4">
              {modeToggle}

              {/* DESKTOP NOTIFICATION */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setNotifDropdownOpen((prev) => !prev);

                    if (!notifDropdownOpen && unreadCount > 0) {
                      onMarkReadNotifications();
                    }
                  }}
                  className="
                    relative
                    p-2
                    text-stone-600
                    hover:text-stone-900
                    hover:bg-stone-100
                    rounded-full
                  "
                  aria-label="Thông báo"
                >
                  <Bell className="w-5 h-5" />

                  {unreadCount > 0 && (
                    <span className="absolute top-1 right-1 min-w-4 h-4 px-1 bg-rose-500 text-white text-[9px] font-bold rounded-full flex items-center justify-center">
                      {unreadCount > 99 ? '99+' : unreadCount}
                    </span>
                  )}
                </button>

                {notifDropdownOpen && (
                  <div className="fixed left-16 top-44 w-80 bg-white rounded-xl shadow-xl border border-[#e7dfd5] p-3 z-[120] max-h-96 overflow-y-auto">

                    <div className="flex items-center justify-between pb-2 border-b border-stone-100">

                      <span className="text-xs font-bold text-stone-900 uppercase tracking-wider">
                        Thông Báo Hệ Thống
                      </span>

                      <button
                        type="button"
                        onClick={onMarkReadNotifications}
                        className="text-[11px] text-[#bf954f] hover:underline"
                      >
                        Đã đọc tất cả
                      </button>

                    </div>

                    <div className="divide-y divide-stone-100 mt-2">

                      {notifications.length === 0 ? (
                        <p className="text-xs text-stone-400 py-4 text-center">
                          Không có thông báo mới
                        </p>
                      ) : (
                        notifications.slice(0, 8).map((n) => (
                          <button
                            key={n.NotificationID}
                            type="button"
                            onClick={() => openNotification(n)}
                            className="block w-full py-2.5 space-y-1 text-left hover:bg-stone-50"
                          >
                            <p className="text-xs font-semibold text-stone-800">
                              {n.TieuDe}
                            </p>

                            <p className="text-[11px] text-stone-500 leading-relaxed">
                              {n.NoiDung}
                            </p>

                            <p className="text-[9px] text-stone-400">
                              {new Date(
                                n.TaoLuc
                              ).toLocaleTimeString('vi-VN')}{' '}
                              •{' '}
                              {new Date(
                                n.TaoLuc
                              ).toLocaleDateString('vi-VN')}
                            </p>
                          </button>
                        ))
                      )}

                    </div>
                  </div>
                )}
              </div>

              {/* AVATAR */}
              <div className="flex items-center gap-2 pl-2 border-l border-stone-200">

                <img
                  src={
                    currentUser.AnhNhanVien ||
                    'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=150&q=80'
                  }
                  alt={currentUser.HoTen}
                  title={currentUser.HoTen}
                  className="w-8 h-8 rounded-full object-cover border border-[#c5a059]"
                />

                <button
                  type="button"
                  onClick={handleLogout}
                  className="p-1.5 text-stone-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg"
                  title="Đăng xuất"
                >
                  <LogOut className="w-4 h-4" />
                </button>

              </div>
            </div>
          </div>

          {/* ====================================================
              DESKTOP NAVIGATION
          ==================================================== */}
          <nav className="hp-desktop-nav flex space-x-1 border-t border-[#f4eee7] py-1.5 overflow-x-auto">

            {activeTabs.map((tab) => {
              const Icon = tab.icon;
              const isActive = currentTab === tab.id;

              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() =>
                    handleTabChange(tab.id)
                  }
                  className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium tracking-wide transition-all whitespace-nowrap ${
                    isActive
                      ? 'bg-stone-900 text-white shadow-sm font-semibold'
                      : 'text-stone-600 hover:text-stone-900 hover:bg-[#FAF8F5]'
                  }`}
                >
                  <Icon
                    className={`w-3.5 h-3.5 ${
                      isActive
                        ? 'text-[#c5a059]'
                        : 'text-stone-400'
                    }`}
                  />

                  <span>{tab.label}</span>
                </button>
              );
            })}

          </nav>
        </div>
      </div>

      {/* ======================================================
          MOBILE DRAWER
      ====================================================== */}
      {mobileMenuOpen && (
        <div className="lg:hidden fixed inset-0 z-[100]">

          {/* OVERLAY */}
          <button
            type="button"
            aria-label="Đóng menu"
            onClick={() => setMobileMenuOpen(false)}
            className="
              absolute
              inset-0
              bg-black/35
              backdrop-blur-[2px]
            "
          />

          {/* DRAWER */}
          <aside
            className="
              absolute
              top-0
              right-0
              bottom-0
              w-[88vw]
              max-w-[390px]
              bg-[#FCFBF9]
              shadow-2xl
              flex
              flex-col
            "
            style={{
              paddingTop: 'env(safe-area-inset-top)',
            }}
          >

            {/* DRAWER HEADER */}
            <div className="px-5 pt-4 pb-4 border-b border-[#E7DFD5] bg-white">

              <div className="flex items-center justify-between">

                <div className="flex items-center gap-3">

                  <HanhPhamLogo
                    size="sm"
                    variant="gold"
                    logoUrl={theme.customLogoUrl}
                  />

                  <div>
                    <p className="font-bridal text-[15px] font-bold tracking-wider text-stone-900">
                      HẠNH PHẠM
                    </p>

                    <p className="text-[9px] tracking-[0.2em] text-[#a97d3e] font-semibold">
                      MANAGER
                    </p>
                  </div>

                </div>

                <button
                  type="button"
                  onClick={() =>
                    setMobileMenuOpen(false)
                  }
                  className="
                    w-10 h-10
                    rounded-xl
                    bg-stone-100
                    flex items-center justify-center
                    text-stone-600
                  "
                  aria-label="Đóng menu"
                >
                  <X className="w-5 h-5" />
                </button>

              </div>

              {/* USER */}
              <div className="mt-4 flex items-center gap-3 p-3 rounded-2xl bg-[#F6F1E8] border border-[#E7DFD5]">

                <img
                  src={
                    currentUser.AnhNhanVien ||
                    'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=150&q=80'
                  }
                  alt={currentUser.HoTen}
                  className="w-11 h-11 rounded-full object-cover border-2 border-white shadow-sm"
                />

                <div className="min-w-0">

                  <p className="text-sm font-bold text-stone-900 truncate">
                    {currentUser.HoTen}
                  </p>

                  <div className="flex items-center gap-2 mt-0.5">

                    <span className="text-[10px] text-stone-500 truncate">
                      {currentUser.Email}
                    </span>

                    <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-stone-900 text-[#dfc79f] font-bold uppercase">
                      {currentUser.Quyen}
                    </span>

                  </div>
                </div>
              </div>
            </div>

            {/* MENU CONTENT */}
            <div className="flex-1 overflow-y-auto px-4 py-4">

              <p className="px-2 mb-2 text-[10px] uppercase tracking-[0.18em] font-bold text-stone-400">
                Điều hướng
              </p>

              <div className="space-y-1.5">

                {activeTabs.map((tab) => {
                  const Icon = tab.icon;
                  const isActive = currentTab === tab.id;

                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() =>
                        handleTabChange(tab.id)
                      }
                      className={`w-full flex items-center gap-3 px-4 py-3.5 rounded-2xl text-left transition-all ${
                        isActive
                          ? 'bg-stone-900 text-white shadow-md'
                          : 'text-stone-700 bg-white border border-[#EEE7DE] hover:bg-[#F6F1E8]'
                      }`}
                    >

                      <span
                        className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                          isActive
                            ? 'bg-white/10 text-[#dfc79f]'
                            : 'bg-[#F7F3ED] text-[#a97d3e]'
                        }`}
                      >
                        <Icon className="w-5 h-5" />
                      </span>

                      <span className="flex-1 min-w-0">

                        <span className="block text-sm font-semibold truncate">
                          {tab.label}
                        </span>

                        {isActive && (
                          <span className="block text-[10px] text-[#dfc79f] mt-0.5">
                            Đang mở
                          </span>
                        )}

                      </span>

                      <span
                        className={`text-lg ${
                          isActive
                            ? 'text-[#dfc79f]'
                            : 'text-stone-300'
                        }`}
                      >
                        ›
                      </span>

                    </button>
                  );
                })}

              </div>
            </div>

            {/* LOGOUT */}
            <div
              className="
                p-4
                border-t border-[#E7DFD5]
                bg-white
              "
              style={{
                paddingBottom:
                  'max(16px, env(safe-area-inset-bottom))',
              }}
            >
              <button
                type="button"
                onClick={handleLogout}
                className="
                  w-full
                  flex items-center justify-center gap-2
                  py-3.5
                  rounded-2xl
                  bg-rose-50
                  text-rose-600
                  border border-rose-100
                  font-bold
                  text-sm
                  hover:bg-rose-100
                  active:scale-[0.99]
                "
              >
                <LogOut className="w-4 h-4" />
                Đăng xuất
              </button>
            </div>

          </aside>
        </div>
      )}
    </header>
  );
};
