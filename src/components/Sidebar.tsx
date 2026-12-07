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
import { PWAInstallButton } from './PWAInstallControls';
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
  onOpenThemeModal,
  activeThemeName = 'Tema',
  themeId = 'executive-light',
  featureAccess = null,
  appActiveSummary,
  onOpenSuperuserVault,
  onOpenBuyActivation,
}) => {
  const hasAnyAdmin = isAttendanceAdmin || isFinanceAdmin;
  const financeRoleTitle =
    financeWorkspaceAccess === 'akun_2'
      ? 'Admin Keuangan 2 Aktif'
      : 'Admin Keuangan Aktif';
  const financeRoleSub =
    financeWorkspaceAccess === 'akun_2'
      ? 'Keuangan Akun 2 & Rekap Gaji'
      : 'Keuangan & Rekap Gaji';
  const adminStatusTitle =
    isAttendanceAdmin && isFinanceAdmin
      ? 'Admin Absensi & Keuangan'
      : isAttendanceAdmin
        ? 'Admin Absensi Aktif'
        : isFinanceAdmin
          ? financeRoleTitle
          : 'Mode Biasa';
  const adminStatusSub =
    isAttendanceAdmin && isFinanceAdmin
      ? 'Absensi, SP, Pengaturan, Keuangan & Gaji'
      : isAttendanceAdmin
        ? 'Input Absensi, SP, Shift & Pengaturan'
        : isFinanceAdmin
          ? financeRoleSub
          : 'Hanya Lihat · Operasional Harian';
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
      className={`app-sidebar-shell relative h-full flex flex-col bg-[#090F1D] text-slate-300 border-r border-slate-800/90 select-none pb-safe overflow-hidden transition-[width,border-radius] duration-200 ease-out ${
        isMobileDrawer ? 'w-72' : isCompact ? 'w-[78px]' : 'w-[264px]'
      }`}
    >
      {/* Subtle architectural top illumination */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-40 bg-[radial-gradient(ellipse_at_top,_rgba(37,99,235,0.16),_transparent_72%)]"
      />

      {/* Brand Zone */}
      <div
        className={`relative h-[68px] flex items-center border-b border-slate-800/80 shrink-0 ${
          isCompact ? 'justify-center px-3' : 'justify-between px-4'
        }`}
      >
        <div
          className={`flex items-center min-w-0 ${
            isCompact ? 'justify-center' : 'gap-3'
          }`}
          title={isCompact ? displayBrand : undefined}
        >
          {companyLogo ? (
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-blue-500 to-indigo-600 p-[1px] shrink-0 shadow-[0_4px_14px_rgba(37,99,235,0.32)]">
              <div className="w-full h-full rounded-[11px] bg-slate-950/20 flex items-center justify-center overflow-hidden text-white">
                <img
                  src={companyLogo}
                  alt={displayBrand}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain bg-white p-1 rounded-[10px]"
                />
              </div>
            </div>
          ) : (
            <Theme3DIcon name="brand" themeId={themeId} size="lg" active />
          )}

          {!isCompact && (
            <div className="min-w-0">
              <span className="block font-display text-[14.5px] font-bold tracking-tight text-white whitespace-nowrap truncate">
                {displayBrand}
              </span>
              <span className="block text-[11px] font-medium text-slate-400 tracking-wide truncate">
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
            className="lg:hidden min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center text-slate-400 hover:text-white rounded-xl hover:bg-slate-800/70 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Navigation */}
      <nav
        className={`relative flex-1 overflow-y-auto overflow-x-hidden ${
          isCompact ? 'px-2.5 py-4 space-y-3' : 'px-3 py-4 space-y-5'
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
                    className="w-7 h-px bg-slate-800/90 mx-auto mb-3"
                  />
                )
              ) : (
                <div className="px-2.5 mb-2 flex items-center gap-2">
                  <span className="text-[10.5px] font-semibold uppercase tracking-[0.09em] text-slate-500 whitespace-nowrap">
                    {group.groupLabel}
                  </span>
                  <span
                    aria-hidden="true"
                    className="h-px flex-1 bg-slate-800/75"
                  />
                </div>
              )}

              <div className={isCompact ? 'space-y-1.5' : 'space-y-1'}>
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
                        className={`relative w-11 h-11 mx-auto rounded-xl flex items-center justify-center transition-all duration-150 cursor-pointer ${
                          isActive
                            ? 'app-sidebar-active-item ring-1 ring-white/25'
                            : 'hover:bg-slate-800/45 border border-transparent hover:border-slate-700/60'
                        }`}
                      >
                        <Theme3DIcon
                          name={item.id}
                          themeId={themeId}
                          active={isActive}
                          tone={isActive ? 'vivid' : 'muted'}
                          size="md"
                        />
                        {badgeCount !== undefined && (
                          <span className="app-sidebar-badge-ring absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-amber-500 text-slate-950 font-mono text-[10px] font-bold tabular-nums flex items-center justify-center ring-2 ring-[#090F1D]">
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
                      className={`group/nav w-full min-h-[42px] lg:min-h-[38px] flex items-center justify-between gap-2 px-2.5 py-1.5 text-[13px] font-medium rounded-xl transition-all duration-150 whitespace-nowrap cursor-pointer ${
                        isActive
                          ? 'app-sidebar-active-item bg-gradient-to-r from-blue-600/25 via-blue-600/12 to-transparent text-white ring-1 ring-inset ring-blue-500/40 shadow-[0_1px_0_rgba(255,255,255,0.08)_inset,0_6px_14px_-8px_rgba(37,99,235,0.45)]'
                          : 'text-slate-300 hover:bg-slate-800/60 hover:text-white'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Theme3DIcon
                          name={item.id}
                          themeId={themeId}
                          active={isActive}
                          tone={isActive ? 'vivid' : 'muted'}
                          size="sm"
                        />
                        <span className="truncate">{item.label}</span>
                      </span>

                      <span className="flex items-center gap-1.5 shrink-0">
                        {badgeCount !== undefined && (
                          <span
                            title="Karyawan wajib masuk belum diabsen hari ini"
                            className={`font-mono text-[11px] tabular-nums font-semibold px-1.5 py-0.5 rounded-md border ${
                              isActive
                                ? 'bg-blue-500/25 text-blue-100 border-blue-400/40'
                                : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                            }`}
                          >
                            {badgeCount}
                          </span>
                        )}
                        {showLockBadge && (
                          <Lock
                            className={`w-3.5 h-3.5 shrink-0 ${
                              isActive ? 'text-blue-200' : 'text-amber-400/85'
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

      {/* Footer Zone */}
      <div
        className={`app-sidebar-footer relative border-t border-slate-800/80 shrink-0 bg-[#090F1D]/95 ${
          isCompact ? 'p-2.5 space-y-2' : 'p-3.5 space-y-2.5'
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
              className="app-sidebar-footer-card w-11 h-11 mx-auto rounded-xl border border-slate-800/80 bg-slate-900/50 flex items-center justify-center relative"
            >
              <Theme3DIcon
                name="shield"
                themeId={themeId}
                size="sm"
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
                    `Masa Aktif (${appActiveSummary.shortLabel}) · Beli / Perpanjang`
                  )
                }
                onMouseLeave={() => setTooltip(null)}
                onFocus={(e) =>
                  showFloatingTooltip(
                    e.currentTarget,
                    `Masa Aktif (${appActiveSummary.shortLabel}) · Beli / Perpanjang`
                  )
                }
                onBlur={() => setTooltip(null)}
                aria-label="Beli atau Perpanjang Kode Aktivasi"
                title={`Masa Aktif: ${appActiveSummary.shortLabel} — Klik untuk Beli / Perpanjang Kode`}
                className={`w-11 h-11 mx-auto rounded-xl border flex items-center justify-center transition-colors cursor-pointer ${
                  appActiveSummary.tone === 'locked'
                    ? 'bg-rose-500/20 border-rose-400/40 text-rose-300 hover:bg-rose-500/30'
                    : appActiveSummary.tone === 'voucher'
                      ? 'bg-amber-500/15 border-amber-400/35 text-amber-300 hover:bg-amber-500/25'
                      : 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300 hover:bg-emerald-500/25'
                }`}
              >
                <ShoppingBag className="w-4 h-4" />
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-1.5">
            <div
              onClick={(e) => {
                if (isSuperuser && e.detail >= 3 && onOpenSuperuserVault) {
                  onOpenSuperuserVault();
                  onCloseMobile();
                }
              }}
              className="app-sidebar-footer-card flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-slate-900/75 border border-slate-800/90"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <Theme3DIcon
                  name="shield"
                  themeId={themeId}
                  size="sm"
                  active={hasAnyAdmin}
                  tone={hasAnyAdmin ? 'vivid' : 'muted'}
                />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white truncate">
                    {adminStatusTitle}
                  </div>
                  <div className="text-[11px] text-slate-400 truncate">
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
                  title="Halaman Kelola Kunci & Kontak Developer (Ctrl+Shift+L)"
                  aria-label="Halaman Kelola Kunci & Kontak Developer"
                  className="w-7 h-7 rounded-lg bg-slate-800/80 hover:bg-amber-500/20 text-amber-300 border border-slate-700/80 hover:border-amber-400/50 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            {appActiveSummary && (
              <div
                title={appActiveSummary.detailLabel}
                className="px-2.5 py-2 rounded-xl bg-slate-900/65 border border-slate-800/85 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2 text-[10.5px]">
                  <span className="text-slate-400 truncate">Masa Aktif</span>
                  <span
                    className={`font-mono font-bold tabular-nums truncate ${
                      appActiveSummary.tone === 'locked'
                        ? 'text-rose-300'
                        : appActiveSummary.tone === 'voucher'
                          ? 'text-amber-300'
                          : 'text-emerald-300'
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
                    className="w-full min-h-[30px] px-2.5 py-1 rounded-lg bg-emerald-600/90 hover:bg-emerald-500 text-white text-[11px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <ShoppingBag className="w-3 h-3 shrink-0" />
                    <span className="truncate">
                      {appActiveSummary.tone === 'locked'
                        ? 'Beli Kode Aktivasi'
                        : 'Beli / Perpanjang Kode'}
                    </span>
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {onOpenThemeModal &&
          (() => {
            const themeLocked =
              !isSuperuser &&
              (isFeatureCurrentlyLocked('ganti-tema', featureAccess) ||
                isFeatureCurrentlyLocked('ganti-font', featureAccess));
            return isCompact ? (
              <button
                type="button"
                onClick={() => {
                  onOpenThemeModal();
                  onCloseMobile();
                }}
                onMouseEnter={(e) =>
                  showFloatingTooltip(e.currentTarget, `Tema & Font (${activeThemeName})`, {
                    locked: themeLocked,
                  })
                }
                onMouseLeave={() => setTooltip(null)}
                onFocus={(e) =>
                  showFloatingTooltip(e.currentTarget, `Tema & Font (${activeThemeName})`, {
                    locked: themeLocked,
                  })
                }
                onBlur={() => setTooltip(null)}
                aria-label="Ganti Tema & Font Tampilan"
                title={`Tema & Font (${activeThemeName})`}
                className="app-sidebar-theme-btn relative w-11 h-11 mx-auto flex items-center justify-center text-slate-200 bg-slate-900/90 hover:bg-slate-800 border border-slate-700/80 rounded-xl transition-colors cursor-pointer"
              >
                <Theme3DIcon name="theme" themeId={themeId} size="sm" active />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  onOpenThemeModal();
                  onCloseMobile();
                }}
                className="app-sidebar-theme-btn w-full min-h-[40px] flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs font-semibold text-slate-200 bg-slate-900/80 hover:bg-slate-800/90 border border-slate-700/80 rounded-xl transition-colors cursor-pointer"
              >
                <span className="flex items-center gap-2 min-w-0">
                  <Theme3DIcon name="theme" themeId={themeId} size="xs" active />
                  <span className="truncate">Tema &amp; Font: {activeThemeName}</span>
                </span>
                <span className="flex items-center gap-1 shrink-0">
                  {themeLocked && <Lock className="w-3 h-3 text-amber-400" />}
                  <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-white/10 text-slate-300">
                    Ganti
                  </span>
                </span>
              </button>
            );
          })()}

        <PWAInstallButton
          variant="sidebar"
          compact={isCompact}
          onAfterAction={onCloseMobile}
        />

        {hasAnyAdmin ? (
          isCompact ? (
            <div className="space-y-1.5">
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
                  className="w-11 h-11 mx-auto flex items-center justify-center text-white bg-blue-600 hover:bg-blue-500 rounded-xl shadow-[0_2px_10px_rgba(37,99,235,0.35)] transition-colors cursor-pointer"
                >
                  <KeyRound className="w-4 h-4" />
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
                className="w-11 h-11 mx-auto flex items-center justify-center text-slate-200 bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded-xl transition-colors cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <div className="space-y-1.5">
              {(!isAttendanceAdmin || !isFinanceAdmin) && (
                <button
                  type="button"
                  onClick={() => {
                    onOpenAdminModeModal(
                      !isAttendanceAdmin ? 'attendance' : 'finance'
                    );
                    onCloseMobile();
                  }}
                  className="w-full min-h-[38px] flex items-center justify-center gap-2 px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-xl shadow-[0_2px_10px_rgba(37,99,235,0.35)] transition-colors cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">
                    {!isAttendanceAdmin
                      ? 'Buka Admin Absensi'
                      : 'Buka Admin Keuangan'}
                  </span>
                </button>
              )}
              <div className="flex items-center gap-1.5">
                {isAttendanceAdmin && isFinanceAdmin ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        onExitAdminRole('attendance');
                        onCloseMobile();
                      }}
                      title="Kunci Admin Absensi & Pengaturan"
                      className="flex-1 min-h-[36px] flex items-center justify-center gap-1 px-2 py-1.5 text-[11px] font-semibold text-slate-300 bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded-xl transition-colors cursor-pointer"
                    >
                      <Lock className="w-3 h-3 shrink-0" />
                      <span className="truncate">Absensi</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onExitAdminRole('finance');
                        onCloseMobile();
                      }}
                      title="Kunci Admin Keuangan & Gaji"
                      className="flex-1 min-h-[36px] flex items-center justify-center gap-1 px-2 py-1.5 text-[11px] font-semibold text-slate-300 bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded-xl transition-colors cursor-pointer"
                    >
                      <Lock className="w-3 h-3 shrink-0" />
                      <span className="truncate">Keuangan</span>
                    </button>
                  </>
                ) : null}
                <button
                  type="button"
                  onClick={() => {
                    onExitAdminRole('all');
                    onCloseMobile();
                  }}
                  title="Keluar semua sesi Mode Admin"
                  className={`${
                    isAttendanceAdmin && isFinanceAdmin ? 'px-2.5' : 'w-full px-3'
                  } min-h-[36px] flex items-center justify-center gap-1.5 py-1.5 text-xs font-semibold text-slate-200 bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded-xl transition-colors cursor-pointer`}
                >
                  <LogOut className="w-3.5 h-3.5 shrink-0" />
                  {(!isAttendanceAdmin || !isFinanceAdmin) && (
                    <span className="truncate">Keluar Mode Admin</span>
                  )}
                </button>
              </div>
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
              showFloatingTooltip(e.currentTarget, 'Masuk Mode Admin')
            }
            onMouseLeave={() => setTooltip(null)}
            onFocus={(e) =>
              showFloatingTooltip(e.currentTarget, 'Masuk Mode Admin')
            }
            onBlur={() => setTooltip(null)}
            aria-label="Masuk Mode Admin"
            title="Masuk Mode Admin"
            className="w-11 h-11 mx-auto flex items-center justify-center text-white bg-blue-600 hover:bg-blue-500 rounded-xl shadow-[0_2px_10px_rgba(37,99,235,0.35)] transition-colors cursor-pointer"
          >
            <KeyRound className="w-4 h-4" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              onOpenAdminModeModal('auto');
              onCloseMobile();
            }}
            className="w-full min-h-[40px] lg:min-h-[38px] flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-xl shadow-[0_2px_10px_rgba(37,99,235,0.35)] transition-colors cursor-pointer"
          >
            <KeyRound className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Masuk Mode Admin</span>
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

        {/* Desktop Collapse / Expand Seam Toggle */}
        <button
          type="button"
          onClick={handleToggleCollapse}
          aria-expanded={!collapsed}
          aria-label={collapsed ? 'Perluas sidebar' : 'Ciutkan sidebar'}
          title={collapsed ? 'Perluas sidebar' : 'Ciutkan sidebar'}
          className="hidden lg:flex items-center justify-center absolute top-[24px] -right-3.5 z-40 w-7 h-7 rounded-full bg-slate-900 border border-slate-700 text-slate-300 hover:text-white hover:bg-blue-600 hover:border-blue-500 shadow-[0_4px_12px_rgba(2,6,23,0.45),0_1px_0_rgba(255,255,255,0.16)_inset] transition-colors cursor-pointer"
        >
          {collapsed ? (
            <ChevronRight className="w-3.5 h-3.5" />
          ) : (
            <ChevronLeft className="w-3.5 h-3.5" />
          )}
        </button>

        {/* Unclipped Floating Tooltip when Collapsed */}
        {collapsed && tooltip && (
          <div
            role="tooltip"
            style={{ top: `${tooltip.top}px` }}
            className="pointer-events-none absolute left-[calc(100%+12px)] -translate-y-1/2 z-50 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium border border-slate-700/90 shadow-xl whitespace-nowrap flex items-center gap-2"
          >
            <span>{tooltip.label}</span>
            {tooltip.badge !== undefined && (
              <span className="font-mono tabular-nums text-[10.5px] font-bold px-1.5 py-0.5 rounded bg-amber-500 text-slate-950">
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
            className="fixed inset-0 bg-slate-950/65 backdrop-blur-xs animate-mobile-backdrop"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="app-sidebar-drawer relative z-10 h-full animate-mobile-drawer rounded-r-2xl overflow-hidden shadow-[16px_0_40px_rgba(2,6,23,0.5)]">
            {renderSidebarBody(false, true)}
          </div>
        </div>
      )}
    </>
  );
};
