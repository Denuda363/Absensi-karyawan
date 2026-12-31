import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  Lock,
  LogOut,
  KeyRound,
  ChevronLeft,
  ChevronRight,
  ShoppingBag,
} from 'lucide-react';
import {
  AppActiveStatusSummary,
  FeatureAccessSnapshot,
  FinanceWorkspaceAccess,
  isFeatureCurrentlyLocked,
  LockableFeatureKey,
  NavSection,
} from '../types';
import { Theme3DIcon } from './Theme3DIcon';
import { AppThemeId } from '../utils/themeRegistry';

interface SidebarProps {
  activeNav: NavSection;
  onSelectNav: (nav: NavSection) => void;
  unloggedTodayCount: number;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  companyName?: string;
  companyLogo?: string;
  isAttendanceAdmin: boolean;
  isFinanceAdmin: boolean;
  isSuperuser?: boolean;
  financeWorkspaceAccess?: FinanceWorkspaceAccess | null;
  onOpenAdminModeModal: (
    scope?: 'auto' | 'attendance' | 'finance' | 'finance_1' | 'finance_2'
  ) => void;
  onExitAdminRole: (role: 'attendance' | 'finance' | 'all') => void;
  onOpenThemeModal?: () => void;
  activeThemeName?: string;
  themeId?: AppThemeId;
  featureAccess?: FeatureAccessSnapshot | null;
  appActiveSummary?: AppActiveStatusSummary;
  onOpenSuperuserVault?: () => void;
  onOpenBuyActivation?: () => void;
}

const SIDEBAR_COLLAPSED_KEY = 'kp_sidebar_collapsed';

const NAV_GROUPS: {
  groupLabel: string;
  items: {
    id: NavSection;
    label: string;
  }[];
}[] = [
  {
    groupLabel: 'Pusat Kendali',
    items: [
      { id: 'ringkasan', label: 'Dashboard' },
      { id: 'matriks', label: 'Matriks Daftar Hadir' },
      { id: 'orderan-konsumen', label: 'Orderan Konsumen' },
    ],
  },
  {
    groupLabel: 'Jadwal & Pelaporan',
    items: [
      { id: 'jadwal-shift', label: 'Jadwal Shift' },
      { id: 'jadwal-libur', label: 'Jadwal Libur' },
      { id: 'rekap', label: 'Rekap Bulanan' },
      { id: 'surat-peringatan', label: 'Surat Peringatan (SP)' },
      { id: 'keuangan', label: 'Keuangan Perusahaan' },
      { id: 'rekap-gaji', label: 'Rekap Gaji' },
    ],
  },
  {
    groupLabel: 'Organisasi & Sistem',
    items: [
      { id: 'panduan', label: 'Panduan Pengguna' },
      { id: 'log-aktivitas', label: 'Log Aktivitas' },
      { id: 'kelola-kunci', label: 'Kelola Kunci & Kontak' },
      { id: 'pengaturan', label: 'Pengaturan' },
    ],
  },
];

interface FloatingTooltipState {
  label: string;
  top: number;
  badge?: number;
  locked?: boolean;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeNav,
  onSelectNav,
  unloggedTodayCount,
  mobileOpen,
  onCloseMobile,
  companyName,
  companyLogo,
  isAttendanceAdmin,
  isFinanceAdmin,
  isSuperuser = false,
  financeWorkspaceAccess = null,
  onOpenAdminModeModal,
  onExitAdminRole,
  themeId = 'executive-light',
  featureAccess = null,
  appActiveSummary,
  onOpenSuperuserVault,
  onOpenBuyActivation,
}) => {
  const hasAnyAdmin = isAttendanceAdmin || isFinanceAdmin;
  const financeRoleTitle =
    financeWorkspaceAccess === 'akun_2'
      ? 'Admin Keuangan 2'
      : 'Admin Keuangan';
  const financeRoleSub =
    financeWorkspaceAccess === 'akun_2'
      ? 'Keuangan Akun 2 & Gaji'
      : 'Keuangan & Rekap Gaji';
  const adminStatusTitle =
    isAttendanceAdmin && isFinanceAdmin
      ? 'Admin Penuh'
      : isAttendanceAdmin
        ? 'Admin Absensi'
        : isFinanceAdmin
          ? financeRoleTitle
          : 'Mode Biasa';
  const adminStatusSub =
    isAttendanceAdmin && isFinanceAdmin
      ? 'Absensi, SP, Keuangan & Gaji'
      : isAttendanceAdmin
        ? 'Absensi, SP, Shift & Pengaturan'
        : isFinanceAdmin
          ? financeRoleSub
          : 'Hanya lihat operasional';

  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [tooltip, setTooltip] = useState<FloatingTooltipState | null>(null);
  const asideRef = useRef<HTMLElement>(null);

  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(collapsed));
    } catch {
      // ignore storage failures in restricted contexts
    }
  }, [collapsed]);

  const handleToggleCollapse = () => {
    setTooltip(null);
    setCollapsed((prev) => !prev);
  };

  const handleNavClick = (id: NavSection) => {
    onSelectNav(id);
    onCloseMobile();
  };

  const showFloatingTooltip = (
    target: HTMLElement,
    label: string,
    options?: { badge?: number; locked?: boolean }
  ) => {
    if (!asideRef.current) return;
    const asideRect = asideRef.current.getBoundingClientRect();
    const itemRect = target.getBoundingClientRect();
    setTooltip({
      label,
      top: itemRect.top - asideRect.top + itemRect.height / 2,
      badge: options?.badge,
      locked: options?.locked,
    });
  };

  const displayBrand =
    companyName && companyName.trim() ? companyName.trim() : 'KaryaPresensi';

  const renderSidebarBody = (isCompact: boolean, isMobileDrawer: boolean) => (
    <div
      className={`app-sidebar-shell relative h-full flex flex-col bg-[#090F1D] text-slate-300 border-r border-white/[0.06] select-none pb-safe overflow-hidden transition-[width,border-radius] duration-200 ease-out ${
        isMobileDrawer ? 'w-[268px]' : isCompact ? 'w-[68px]' : 'w-[248px]'
      }`}
    >
      {/* Subtle architectural top ambient glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-32 bg-[radial-gradient(ellipse_at_top,_rgba(59,130,246,0.12),_transparent_72%)]"
      />

      {/* Brand Zone */}
      <div
        className={`relative h-[60px] flex items-center border-b border-white/[0.06] shrink-0 ${
          isCompact ? 'justify-center px-2.5' : 'justify-between px-4'
        }`}
      >
        <div
          className={`flex items-center min-w-0 ${
            isCompact ? 'justify-center' : 'gap-2.5'
          }`}
          title={isCompact ? displayBrand : undefined}
        >
          {companyLogo ? (
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-blue-500/80 to-indigo-600/80 p-[1px] shrink-0 shadow-[0_2px_10px_rgba(37,99,235,0.28)]">
              <div className="w-full h-full rounded-[7px] bg-slate-950/20 flex items-center justify-center overflow-hidden text-white">
                <img
                  src={companyLogo}
                  alt={displayBrand}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain bg-white p-0.5 rounded-[6px]"
                />
              </div>
            </div>
          ) : (
            <Theme3DIcon name="brand" themeId={themeId} size="md" active />
          )}

          {!isCompact && (
            <div className="min-w-0">
              <span className="block font-display text-[13.5px] font-bold tracking-tight text-white whitespace-nowrap truncate leading-tight">
                {displayBrand}
              </span>
              <span className="block text-[10.5px] font-medium text-slate-400 tracking-wide truncate leading-tight mt-0.5">
                Portal Kehadiran
              </span>
            </div>
          )}
        </div>

        {isMobileDrawer && (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Tutup menu"
            className="lg:hidden h-9 w-9 -mr-1 flex items-center justify-center text-slate-400 hover:text-white rounded-lg hover:bg-white/[0.06] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Navigation */}
      <nav
        className={`relative flex-1 overflow-y-auto overflow-x-hidden ${
          isCompact ? 'px-2 py-3 space-y-2.5' : 'px-2.5 py-3.5 space-y-4'
        }`}
        aria-label="Menu utama"
        onMouseLeave={() => isCompact && setTooltip(null)}
      >
        {NAV_GROUPS.map((group, groupIndex) => {
          const visibleItems = group.items.filter((item) => {
            if (item.id === 'log-aktivitas' || item.id === 'kelola-kunci') {
              return isSuperuser === true;
            }
            if (item.id === 'pengaturan' || item.id === 'surat-peringatan') {
              return isAttendanceAdmin;
            }
            if (item.id === 'keuangan' || item.id === 'rekap-gaji') {
              return isFinanceAdmin;
            }
            return true;
          });
          if (visibleItems.length === 0) return null;

          return (
            <div key={group.groupLabel}>
              {isCompact ? (
                groupIndex > 0 && (
                  <div
                    aria-hidden="true"
                    className="w-6 h-px bg-white/[0.07] mx-auto mb-2.5"
                  />
                )
              ) : (
                <div className="px-2.5 mb-1.5">
                  <span className="text-[9.5px] font-semibold uppercase tracking-[0.12em] text-slate-500 whitespace-nowrap">
                    {group.groupLabel}
                  </span>
                </div>
              )}

              <div className={isCompact ? 'space-y-1' : 'space-y-0.5'}>
                {visibleItems.map((item) => {
                  const isActive = activeNav === item.id;
                  const isAdminGated =
                    item.id === 'rekap-gaji' ||
                    item.id === 'keuangan' ||
                    item.id === 'surat-peringatan' ||
                    item.id === 'log-aktivitas' ||
                    item.id === 'kelola-kunci' ||
                    item.id === 'pengaturan';
                  const isSuperuserLocked =
                    !isSuperuser &&
                    item.id !== 'log-aktivitas' &&
                    item.id !== 'kelola-kunci' &&
                    item.id !== 'profil-perusahaan' &&
                    item.id !== 'orderan-konsumen' &&
                    isFeatureCurrentlyLocked(item.id as LockableFeatureKey, featureAccess);
                  const showLockBadge = isAdminGated || isSuperuserLocked;
                  const badgeCount =
                    item.id === 'matriks' && unloggedTodayCount > 0
                      ? unloggedTodayCount
                      : undefined;

                  if (isCompact) {
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleNavClick(item.id)}
                        onMouseEnter={(e) =>
                          showFloatingTooltip(e.currentTarget, item.label, {
                            badge: badgeCount,
                            locked: showLockBadge,
                          })
                        }
                        onFocus={(e) =>
                          showFloatingTooltip(e.currentTarget, item.label, {
                            badge: badgeCount,
                            locked: showLockBadge,
                          })
                        }
                        onBlur={() => setTooltip(null)}
                        aria-label={item.label}
                        aria-current={isActive ? 'page' : undefined}
                        className={`relative w-10 h-10 mx-auto rounded-lg flex items-center justify-center transition-all duration-150 cursor-pointer ${
                          isActive
                            ? 'app-sidebar-active-item bg-blue-500/15 ring-1 ring-inset ring-blue-400/30'
                            : 'hover:bg-white/[0.06]'
                        }`}
                      >
                        <Theme3DIcon
                          name={item.id}
                          themeId={themeId}
                          active={isActive}
                          tone={isActive ? 'vivid' : 'muted'}
                          size="sm"
                        />
                        {badgeCount !== undefined && (
                          <span className="app-sidebar-badge-ring absolute -top-0.5 -right-0.5 min-w-[16px] h-[16px] px-1 rounded-full bg-amber-400 text-slate-950 font-mono text-[9.5px] font-bold tabular-nums flex items-center justify-center ring-2 ring-[#090F1D]">
                            {badgeCount > 99 ? '99+' : badgeCount}
                          </span>
                        )}
                      </button>
                    );
                  }

                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleNavClick(item.id)}
                      aria-current={isActive ? 'page' : undefined}
                      className={`group/nav relative w-full min-h-[38px] lg:min-h-[34px] flex items-center justify-between gap-2 px-2.5 py-1.5 text-[12.5px] rounded-lg transition-all duration-150 whitespace-nowrap cursor-pointer ${
                        isActive
                          ? 'app-sidebar-active-item font-semibold bg-gradient-to-r from-blue-500/18 via-blue-500/8 to-transparent text-white ring-1 ring-inset ring-blue-400/25'
                          : 'font-medium text-slate-300 hover:bg-white/[0.05] hover:text-white'
                      }`}
                    >
                      {isActive && (
                        <span
                          aria-hidden="true"
                          className="absolute left-0 top-1/2 -translate-y-1/2 w-[3px] h-4 rounded-r-full bg-blue-400 shadow-[0_0_8px_rgba(96,165,250,0.7)]"
                        />
                      )}

                      <span className="flex items-center gap-2.5 min-w-0">
                        <span className="transition-transform duration-150 group-hover/nav:scale-105 shrink-0 flex items-center justify-center">
                          <Theme3DIcon
                            name={item.id}
                            themeId={themeId}
                            active={isActive}
                            tone={isActive ? 'vivid' : 'muted'}
                            size="xs"
                          />
                        </span>
                        <span className="truncate">{item.label}</span>
                      </span>

                      <span className="flex items-center gap-1.5 shrink-0">
                        {badgeCount !== undefined && (
                          <span
                            title="Karyawan wajib masuk belum diabsen hari ini"
                            className={`font-mono text-[10px] tabular-nums font-bold px-1.5 py-0.5 rounded-md ${
                              isActive
                                ? 'bg-blue-400/20 text-blue-100'
                                : 'bg-amber-400/15 text-amber-300'
                            }`}
                          >
                            {badgeCount}
                          </span>
                        )}
                        {showLockBadge && (
                          <Lock
                            className={`w-3 h-3 shrink-0 ${
                              isActive ? 'text-blue-200/90' : 'text-amber-400/75'
                            }`}
                          />
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>

      {/* Footer Zone — Minimalist */}
      <div
        className={`app-sidebar-footer relative border-t border-white/[0.06] shrink-0 bg-[#090F1D]/90 ${
          isCompact ? 'p-2 space-y-1.5' : 'p-3 space-y-2'
        }`}
      >
        {isCompact ? (
          <div className="space-y-1.5">
            <div
              onMouseEnter={(e) =>
                showFloatingTooltip(e.currentTarget, adminStatusTitle)
              }
              onMouseLeave={() => setTooltip(null)}
              onClick={(e) => {
                if (isSuperuser && e.detail >= 3 && onOpenSuperuserVault) {
                  onOpenSuperuserVault();
                  onCloseMobile();
                }
              }}
              title={`${adminStatusTitle} — ${adminStatusSub}`}
              className="app-sidebar-footer-card w-9 h-9 mx-auto rounded-lg border border-white/[0.07] bg-white/[0.03] flex items-center justify-center relative"
            >
              <Theme3DIcon
                name="shield"
                themeId={themeId}
                size="xs"
                active={hasAnyAdmin}
                tone={hasAnyAdmin ? 'vivid' : 'muted'}
              />
            </div>

            {appActiveSummary && onOpenBuyActivation && (
              <button
                type="button"
                onClick={() => {
                  onOpenBuyActivation();
                  onCloseMobile();
                }}
                onMouseEnter={(e) =>
                  showFloatingTooltip(
                    e.currentTarget,
                    `Masa Aktif (${appActiveSummary.shortLabel}) · Perpanjang`
                  )
                }
                onMouseLeave={() => setTooltip(null)}
                onFocus={(e) =>
                  showFloatingTooltip(
                    e.currentTarget,
                    `Masa Aktif (${appActiveSummary.shortLabel}) · Perpanjang`
                  )
                }
                onBlur={() => setTooltip(null)}
                aria-label="Beli atau Perpanjang Kode Aktivasi"
                title={`Masa Aktif: ${appActiveSummary.shortLabel}`}
                className={`w-9 h-9 mx-auto rounded-lg border flex items-center justify-center transition-all duration-150 cursor-pointer ${
                  appActiveSummary.tone === 'locked'
                    ? 'bg-rose-500/15 border-rose-400/30 text-rose-300 hover:bg-rose-500/25'
                    : appActiveSummary.tone === 'voucher'
                      ? 'bg-amber-500/12 border-amber-400/25 text-amber-300 hover:bg-amber-500/20'
                      : 'app-sidebar-action-success'
                }`}
              >
                <ShoppingBag className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-1.5">
            {/* Compact Status Row */}
            <div
              onClick={(e) => {
                if (isSuperuser && e.detail >= 3 && onOpenSuperuserVault) {
                  onOpenSuperuserVault();
                  onCloseMobile();
                }
              }}
              className="app-sidebar-footer-card flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white/[0.03] border border-white/[0.06]"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Theme3DIcon
                  name="shield"
                  themeId={themeId}
                  size="xs"
                  active={hasAnyAdmin}
                  tone={hasAnyAdmin ? 'vivid' : 'muted'}
                />
                <div className="min-w-0 leading-tight">
                  <div className="text-[11.5px] font-semibold text-white truncate">
                    {adminStatusTitle}
                  </div>
                  <div className="text-[10px] text-slate-400 truncate mt-0.5">
                    {adminStatusSub}
                  </div>
                </div>
              </div>
              {isSuperuser && onOpenSuperuserVault && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenSuperuserVault();
                    onCloseMobile();
                  }}
                  title="Kelola Kunci & Kontak (Ctrl+Shift+L)"
                  aria-label="Halaman Kelola Kunci & Kontak Developer"
                  className="w-6 h-6 rounded-md bg-amber-400/10 hover:bg-amber-400/20 text-amber-300 border border-amber-400/25 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                >
                  <KeyRound className="w-3 h-3" />
                </button>
              )}
            </div>

            {/* Compact Activation Row */}
            {appActiveSummary && (
              <div
                title={appActiveSummary.detailLabel}
                className="app-sidebar-footer-card flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white/[0.03] border border-white/[0.06]"
              >
                <div className="min-w-0 leading-tight">
                  <span className="block text-[9.5px] uppercase tracking-wider text-slate-500 font-medium">
                    Masa Aktif
                  </span>
                  <span
                    className={`block font-mono text-[10.5px] font-semibold tabular-nums truncate ${
                      appActiveSummary.tone === 'locked'
                        ? 'text-rose-400'
                        : appActiveSummary.tone === 'voucher'
                          ? 'text-amber-400'
                          : 'text-emerald-400'
                    }`}
                  >
                    {appActiveSummary.shortLabel}
                  </span>
                </div>
                {onOpenBuyActivation && (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenBuyActivation();
                      onCloseMobile();
                    }}
                    className="app-sidebar-action-success h-7 px-2.5 rounded-md text-[10.5px] font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer transition-all duration-150"
                  >
                    <ShoppingBag className="w-3 h-3 shrink-0" />
                    <span>{appActiveSummary.tone === 'locked' ? 'Beli' : 'Perpanjang'}</span>
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* Minimalist Admin Role Actions */}
        {hasAnyAdmin ? (
          isCompact ? (
            <div className="space-y-1.5 pt-0.5">
              {(!isAttendanceAdmin || !isFinanceAdmin) && (
                <button
                  type="button"
                  onClick={() => {
                    onOpenAdminModeModal(
                      !isAttendanceAdmin ? 'attendance' : 'finance'
                    );
                    onCloseMobile();
                  }}
                  onMouseEnter={(e) =>
                    showFloatingTooltip(
                      e.currentTarget,
                      !isAttendanceAdmin
                        ? 'Buka Admin Absensi'
                        : 'Buka Admin Keuangan'
                    )
                  }
                  onMouseLeave={() => setTooltip(null)}
                  onFocus={(e) =>
                    showFloatingTooltip(
                      e.currentTarget,
                      !isAttendanceAdmin
                        ? 'Buka Admin Absensi'
                        : 'Buka Admin Keuangan'
                    )
                  }
                  onBlur={() => setTooltip(null)}
                  aria-label={
                    !isAttendanceAdmin
                      ? 'Buka Admin Absensi'
                      : 'Buka Admin Keuangan'
                  }
                  className="app-sidebar-action-primary w-9 h-9 mx-auto flex items-center justify-center rounded-lg transition-all duration-150 cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  onExitAdminRole('all');
                  onCloseMobile();
                }}
                onMouseEnter={(e) =>
                  showFloatingTooltip(e.currentTarget, 'Keluar Mode Admin')
                }
                onMouseLeave={() => setTooltip(null)}
                onFocus={(e) =>
                  showFloatingTooltip(e.currentTarget, 'Keluar Mode Admin')
                }
                onBlur={() => setTooltip(null)}
                aria-label="Keluar Mode Admin"
                title="Keluar Mode Admin"
                className="app-sidebar-action-danger w-9 h-9 mx-auto flex items-center justify-center rounded-lg transition-all duration-150 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : isAttendanceAdmin && isFinanceAdmin ? (
            <div className="flex items-center gap-1.5 pt-0.5">
              <button
                type="button"
                onClick={() => {
                  onExitAdminRole('attendance');
                  onCloseMobile();
                }}
                title="Kunci Admin Absensi & Pengaturan"
                className="app-sidebar-action-ghost flex-1 h-8 flex items-center justify-center gap-1 px-2 text-[11px] font-medium rounded-lg transition-all duration-150 cursor-pointer"
              >
                <Lock className="w-3 h-3 shrink-0 opacity-75" />
                <span className="truncate">Absensi</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onExitAdminRole('finance');
                  onCloseMobile();
                }}
                title="Kunci Admin Keuangan & Gaji"
                className="app-sidebar-action-ghost flex-1 h-8 flex items-center justify-center gap-1 px-2 text-[11px] font-medium rounded-lg transition-all duration-150 cursor-pointer"
              >
                <Lock className="w-3 h-3 shrink-0 opacity-75" />
                <span className="truncate">Keuangan</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onExitAdminRole('all');
                  onCloseMobile();
                }}
                aria-label="Keluar semua mode admin"
                title="Keluar semua mode admin"
                className="app-sidebar-action-danger w-8 h-8 flex items-center justify-center rounded-lg shrink-0 transition-all duration-150 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-1.5 pt-0.5">
              <button
                type="button"
                onClick={() => {
                  onOpenAdminModeModal(
                    !isAttendanceAdmin ? 'attendance' : 'finance'
                  );
                  onCloseMobile();
                }}
                title={
                  !isAttendanceAdmin
                    ? 'Buka Admin Absensi'
                    : 'Buka Admin Keuangan'
                }
                className="app-sidebar-action-primary flex-1 h-8 flex items-center justify-center gap-1.5 px-2.5 text-[11.5px] font-semibold rounded-lg transition-all duration-150 cursor-pointer min-w-0"
              >
                <KeyRound className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">
                  {!isAttendanceAdmin ? 'Buka Absensi' : 'Buka Keuangan'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onExitAdminRole('all');
                  onCloseMobile();
                }}
                aria-label="Keluar Mode Admin"
                title="Keluar Mode Admin"
                className="app-sidebar-action-danger h-8 px-2.5 flex items-center justify-center gap-1 text-[11.5px] font-medium rounded-lg shrink-0 transition-all duration-150 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5 shrink-0" />
                <span>Keluar</span>
              </button>
            </div>
          )
        ) : isCompact ? (
          <button
            type="button"
            onClick={() => {
              onOpenAdminModeModal('auto');
              onCloseMobile();
            }}
            onMouseEnter={(e) =>
              showFloatingTooltip(e.currentTarget, 'Buka Mode Admin')
            }
            onMouseLeave={() => setTooltip(null)}
            onFocus={(e) =>
              showFloatingTooltip(e.currentTarget, 'Buka Mode Admin')
            }
            onBlur={() => setTooltip(null)}
            aria-label="Buka Mode Admin"
            title="Buka Mode Admin"
            className="app-sidebar-action-primary w-9 h-9 mx-auto flex items-center justify-center rounded-lg transition-all duration-150 cursor-pointer"
          >
            <KeyRound className="w-3.5 h-3.5" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              onOpenAdminModeModal('auto');
              onCloseMobile();
            }}
            className="app-sidebar-action-primary w-full h-8 flex items-center justify-center gap-1.5 px-3 text-[11.5px] font-semibold rounded-lg transition-all duration-150 cursor-pointer"
          >
            <KeyRound className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Buka Admin</span>
          </button>
        )}
      </div>
    </div>
  );

  return (
    <>
      <aside
        ref={asideRef}
        className="app-sidebar-aside hidden lg:block shrink-0 no-print sticky top-0 h-screen z-40"
      >
        {renderSidebarBody(collapsed, false)}

        {/* Minimalist Collapse / Expand Seam Toggle */}
        <button
          type="button"
          onClick={handleToggleCollapse}
          aria-expanded={!collapsed}
          aria-label={collapsed ? 'Perluas sidebar' : 'Ciutkan sidebar'}
          title={collapsed ? 'Perluas sidebar' : 'Ciutkan sidebar'}
          className="hidden lg:flex items-center justify-center absolute top-[18px] -right-3 z-40 w-6 h-6 rounded-full bg-slate-900 border border-slate-700/80 text-slate-400 hover:text-white hover:bg-blue-600 hover:border-blue-500 shadow-[0_3px_10px_rgba(2,6,23,0.35)] transition-all duration-150 cursor-pointer"
        >
          {collapsed ? (
            <ChevronRight className="w-3 h-3" />
          ) : (
            <ChevronLeft className="w-3 h-3" />
          )}
        </button>

        {/* Unclipped Floating Tooltip when Collapsed */}
        {collapsed && tooltip && (
          <div
            role="tooltip"
            style={{ top: `${tooltip.top}px` }}
            className="pointer-events-none absolute left-[calc(100%+10px)] -translate-y-1/2 z-50 px-2.5 py-1.5 rounded-lg bg-slate-900/95 backdrop-blur-sm text-white text-[11.5px] font-medium border border-white/10 shadow-xl whitespace-nowrap flex items-center gap-2"
          >
            <span>{tooltip.label}</span>
            {tooltip.badge !== undefined && (
              <span className="font-mono tabular-nums text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-400 text-slate-950">
                {tooltip.badge}
              </span>
            )}
            {tooltip.locked && (
              <Lock className="w-3 h-3 text-amber-400 shrink-0" />
            )}
          </div>
        )}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs animate-mobile-backdrop"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="app-sidebar-drawer relative z-10 h-full animate-mobile-drawer rounded-r-2xl overflow-hidden shadow-[16px_0_40px_rgba(2,6,23,0.45)]">
            {renderSidebarBody(false, true)}
          </div>
        </div>
      )}
    </>
  );
};
