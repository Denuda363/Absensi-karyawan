import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import {
  AlertCircle,
  BookOpen,
  CalendarRange,
  CircleDollarSign,
  Clock,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileWarning,
  KeyRound,
  Landmark,
  LayoutDashboard,
  LogOut,
  Menu,
  Palette,
  ScrollText,
  Settings,
  ShieldCheck,
  Table2,
  Wallet,
  X,
} from 'lucide-react';
import {
  AppSettings,
  AttendanceRecord,
  Employee,
  FinanceWorkspaceAccess,
  getTodayDateStr,
  isEmployeeOffDay,
  LateSettlement,
  NavSection,
  normalizeFinanceWorkspaces,
  WarningLetter,
} from './types';
import { fetchDatabaseState } from './services/attendanceService';
import {
  clearAllAdminTokens,
  setActiveFinanceWorkspace,
  setAttendanceAdminToken,
  setFinanceAdminToken,
} from './services/apiClient';
import {
  lockAdminModeSession,
  unlockAdminModeWithPin,
} from './services/payrollService';
import {
  getRealtimeStateSnapshot,
  notifyScopeRefresh,
  subscribeRealtimeScopes,
  subscribeRealtimeStatus,
} from './services/realtimeService';
import {
  subscribeFirebaseAuth,
  subscribeFirestoreRealtime,
} from './services/firebaseClient';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Sidebar } from './components/Sidebar';
import { OverviewView } from './components/OverviewView';
import { DayOffScheduleView } from './components/DayOffScheduleView';
import { ReportsView } from './components/ReportsView';
import { AttendanceMatrixView } from './components/AttendanceMatrixView';
import { SettingsView } from './components/SettingsView';
import { PayrollRecapView } from './components/PayrollRecapView';
import { FinanceView } from './components/FinanceView';
import { ShiftScheduleView } from './components/ShiftScheduleView';
import { PanduanPenggunaView } from './components/PanduanPenggunaView';
import { SuratPeringatanView } from './components/SuratPeringatanView';
import { ActivityLogView } from './components/ActivityLogView';
import { RealtimeClock } from './components/RealtimeClock';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallControls';
import {
  NotificationBellButton,
  NotificationCenterDrawer,
  NotificationToastStack,
  useNotificationCenterState,
} from './components/NotificationCenter';
import { PageTransitionStage } from './components/PageTransitionStage';
import { PinLockoutBanner, usePinCooldown } from './components/PinLockoutBanner';
import { PinVaultScanner } from './components/PinVaultScanner';
import { ThemeSwitcherModal } from './components/ThemeSwitcherModal';
import {
  AppThemeId,
  getThemeDefinition,
  loadSavedCurveMode,
  loadSavedThemeId,
  saveCurveMode,
  saveThemeId,
  SidebarCurveMode,
} from './utils/themeRegistry';

const NAV_ICONS: Record<NavSection, React.ComponentType<{ className?: string }>> = {
  ringkasan: LayoutDashboard,
  matriks: Table2,
  'jadwal-shift': Clock,
  'jadwal-libur': CalendarRange,
  rekap: FileSpreadsheet,
  'surat-peringatan': FileWarning,
  keuangan: CircleDollarSign,
  'rekap-gaji': Wallet,
  'profil-perusahaan': Landmark,
  panduan: BookOpen,
  'log-aktivitas': ScrollText,
  pengaturan: Settings,
};

const PAGE_TITLES: Record<NavSection, { title: string; subtitle: string }> = {
  ringkasan: {
    title: 'Dashboard',
    subtitle: 'Analitik kehadiran 7 hari, performa per divisi, dan kontrol absensi harian',
  },
  matriks: {
    title: 'Matriks Daftar Hadir',
    subtitle: 'Pusat pencatatan absensi, log catatan kehadiran, izin datang terlambat, dan ekspor .xlsx',
  },
  'jadwal-shift': {
    title: 'Jadwal Shift Karyawan',
    subtitle: 'Atur penugasan anggota per shift (Pagi, Siang, Reguler, Malam) beserta jadwal harian & mingguan',
  },
  'jadwal-libur': {
    title: 'Jadwal Libur Karyawan',
    subtitle: 'Atur hari libur mingguan berbeda dan kalender khusus per individu',
  },
  rekap: {
    title: 'Rekapitulasi Bulanan',
    subtitle: 'Laporan kehadiran, keterlambatan karyawan, jam kerja, dan lembur manual siap cetak & ekspor',
  },
  'surat-peringatan': {
    title: 'Surat Peringatan (SP)',
    subtitle: 'Menu khusus Admin: buat Surat Peringatan resmi kop SIPA, pilih ukuran kertas (A4/F4/lainnya), cetak & PDF',
  },
  keuangan: {
    title: 'Keuangan Perusahaan',
    subtitle: 'Pendapatan cash & transfer, pengeluaran perusahaan, serta pengaturan kategori khusus Admin Keuangan',
  },
  'rekap-gaji': {
    title: 'Rekap Gaji Karyawan',
    subtitle: 'Data penggajian rahasia dilindungi otorisasi PIN Admin Keuangan',
  },
  'profil-perusahaan': {
    title: 'Profil Perusahaan',
    subtitle: 'Identitas resmi, legalitas, struktur pimpinan, sebaran divisi, dan lokasi kantor cabang',
  },
  panduan: {
    title: 'Panduan Pengguna',
    subtitle: 'Buku panduan operasional resmi siap cetak & jilid A4 — Penyusun & Developer: Denuda',
  },
  'log-aktivitas': {
    title: 'Log Aktivitas Sistem',
    subtitle: 'Jejak audit lengkap seluruh aktivitas pengguna, admin, transaksi, dan sistem',
  },
  pengaturan: {
    title: 'Pengaturan Sistem',
    subtitle: 'Kelola jam kerja tiap shift, identitas perusahaan, PIN admin ganda, dan backup/restore data',
  },
};

const DEFAULT_SETTINGS: AppSettings = {
  companyName: 'KARYAPRESENSI',
  companySubtitle: 'HRIS PERUSAHAAN',
  lateDeductionPerMinute: 1000,
  shifts: [],
};

function AppWorkspace() {
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [attendanceRecords, setAttendanceRecords] = useState<AttendanceRecord[]>([]);
  const [lateSettlements, setLateSettlements] = useState<LateSettlement[]>([]);
  const [warningLetters, setWarningLetters] = useState<WarningLetter[]>([]);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [activeNav, setActiveNav] = useState<NavSection>('ringkasan');
  const [settingsInitialGroup, setSettingsInitialGroup] = useState<
    'profil-perusahaan' | undefined
  >(undefined);
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [notificationOpen, setNotificationOpen] = useState<boolean>(false);
  const [themeId, setThemeId] = useState<AppThemeId>(() => loadSavedThemeId());
  const [sidebarCurveMode, setSidebarCurveMode] = useState<SidebarCurveMode>(() =>
    loadSavedCurveMode(loadSavedThemeId())
  );
  const [themeModalOpen, setThemeModalOpen] = useState<boolean>(false);
  const activeTheme = useMemo(() => getThemeDefinition(themeId), [themeId]);

  useEffect(() => {
    saveThemeId(themeId);
    document.documentElement.dataset.theme = themeId;
  }, [themeId]);

  useEffect(() => {
    saveCurveMode(sidebarCurveMode);
    document.documentElement.dataset.sidebarStyle = sidebarCurveMode;
  }, [sidebarCurveMode]);
  const {
    notifications,
    unreadCount,
    prefs: notificationPrefs,
    toasts: notificationToasts,
    permission: deviceNotificationPermission,
  } = useNotificationCenterState();

  // Mode Biasa (Hanya Lihat) vs Multi-PIN Mode Admin (Absensi & Pengaturan vs Keuangan Akun 1 & Akun 2)
  const [attendanceToken, setAttendanceToken] = useState<string | null>(null);
  const [financeToken, setFinanceToken] = useState<string | null>(null);
  const [financeWorkspaceAccess, setFinanceWorkspaceAccess] =
    useState<FinanceWorkspaceAccess | null>(null);
  const [isSuperuserSession, setIsSuperuserSession] = useState<boolean>(false);
  const isAttendanceAdmin = Boolean(attendanceToken);
  const isFinanceAdmin = Boolean(financeToken);
  const [adminModalOpen, setAdminModalOpen] = useState<boolean>(false);
  const [unlockScope, setUnlockScope] = useState<
    'auto' | 'attendance' | 'finance' | 'finance_1' | 'finance_2'
  >('auto');
  const [adminPinInput, setAdminPinInput] = useState<string>('');
  const [showAdminPin, setShowAdminPin] = useState<boolean>(false);
  const [unlockingAdmin, setUnlockingAdmin] = useState<boolean>(false);
  const [adminPinError, setAdminPinError] = useState<string | null>(null);
  const adminPinInputRef = useRef<HTMLInputElement | null>(null);
  const adminPinCooldown = usePinCooldown('admin_unlock', {
    onCooldownFinished: () => {
      setAdminPinError(null);
      window.setTimeout(() => adminPinInputRef.current?.focus(), 40);
    },
  });

  useEffect(() => {
    setAttendanceAdminToken(attendanceToken);
  }, [attendanceToken]);

  useEffect(() => {
    setFinanceAdminToken(financeToken);
  }, [financeToken]);

  useEffect(() => {
    setActiveFinanceWorkspace(financeWorkspaceAccess);
  }, [financeWorkspaceAccess]);

  const [fbUser, setFbUser] = useState<User | null>(null);
  const [activeDbEngine, setActiveDbEngine] = useState<string>(
    () => getRealtimeStateSnapshot().engine
  );

  const loadData = useCallback(async (options?: { silent?: boolean }) => {
    try {
      if (!options?.silent) {
        setLoadError(null);
      }
      const state = await fetchDatabaseState();
      setEmployees(state.employees);
      setAttendanceRecords(state.attendanceRecords);
      setLateSettlements(state.lateSettlements ?? []);
      setWarningLetters(state.warningLetters ?? []);
      if (state.settings) {
        setSettings(state.settings);
      }
      setLoadError(null);
    } catch (err) {
      if (!options?.silent) {
        setLoadError(
          err instanceof Error ? err.message : 'Gagal memuat data absensi dari server.'
        );
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    const unsub = subscribeRealtimeScopes(
      ['attendance'],
      () => {
        void loadData({ silent: true });
      },
      { ignoreImmediateLocalEcho: true }
    );
    return () => unsub();
  }, [loadData]);

  useEffect(() => {
    const unsub = subscribeFirebaseAuth((user) => {
      setFbUser(user);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    const unsub = subscribeRealtimeStatus((snap) => {
      setActiveDbEngine(snap.engine);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (activeDbEngine !== 'firestore' || !fbUser || !fbUser.emailVerified) return;
    const unsub = subscribeFirestoreRealtime({
      onAppSettings: (remoteSettings, { isInitial }) => {
        if (isInitial) return;
        setSettings((prev) => ({
          ...prev,
          ...remoteSettings,
          shifts:
            remoteSettings.shifts && remoteSettings.shifts.length > 0
              ? remoteSettings.shifts
              : prev.shifts,
        }));
        notifyScopeRefresh('database', 'firestore');
      },
      onEmployees: (remoteEmployees, { isInitial }) => {
        if (isInitial) return;
        setEmployees(
          [...remoteEmployees].sort((a, b) =>
            a.employeeCode.localeCompare(b.employeeCode)
          )
        );
        notifyScopeRefresh('database', 'firestore');
      },
      onAttendance: (remoteRecords, { isInitial }) => {
        if (isInitial) return;
        setAttendanceRecords(remoteRecords);
        notifyScopeRefresh('database', 'firestore');
      },
      onLateSettlements: (remoteSettlements, { isInitial }) => {
        if (isInitial) return;
        setLateSettlements(remoteSettlements);
        notifyScopeRefresh('database', 'firestore');
      },
      onWarningLetters: (remoteLetters, { isInitial }) => {
        if (isInitial) return;
        setWarningLetters(remoteLetters);
        notifyScopeRefresh('database', 'firestore');
      },
      onPayrollChanged: ({ isInitial }) => {
        if (isInitial) return;
        notifyScopeRefresh('payroll', 'firestore');
        notifyScopeRefresh('database', 'firestore');
      },
      onFinanceChanged: ({ isInitial }) => {
        if (isInitial) return;
        notifyScopeRefresh('finance', 'firestore');
        notifyScopeRefresh('database', 'firestore');
      },
    });
    return () => unsub();
  }, [activeDbEngine, fbUser]);

  const unloggedTodayCount = useMemo(() => {
    const today = getTodayDateStr();
    const todayRecs = attendanceRecords.filter((r) => r.date === today);
    const loggedIds = new Set(todayRecs.map((r) => r.employeeId));
    return employees.filter(
      (emp) => emp.active && !isEmployeeOffDay(emp, today).isOff && !loggedIds.has(emp.id)
    ).length;
  }, [employees, attendanceRecords]);

  const handleOpenAdminModeModal = useCallback(
    (scope: 'auto' | 'attendance' | 'finance' | 'finance_1' | 'finance_2' = 'auto') => {
      setUnlockScope(scope);
      setAdminPinInput('');
      setAdminPinError(null);
      setShowAdminPin(false);
      adminPinCooldown.syncFromStorage();
      setAdminModalOpen(true);
    },
    [adminPinCooldown]
  );

  const handleUnlockAdminMode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (adminPinCooldown.isLocked) {
      return;
    }
    if (!adminPinInput.trim()) {
      setAdminPinError('Masukkan PIN Mode Admin terlebih dahulu.');
      return;
    }
    setUnlockingAdmin(true);
    setAdminPinError(null);
    try {
      const res = await unlockAdminModeWithPin(adminPinInput.trim(), unlockScope);
      adminPinCooldown.resetCooldown();
      const nextAttToken =
        res.attendanceToken ||
        (res.role === 'attendance' || res.role === 'both' ? res.token : null);
      const nextFinToken =
        res.financeToken ||
        (res.role === 'finance' || res.role === 'both' ? res.token : null);
      if (nextAttToken) {
        setAttendanceAdminToken(nextAttToken);
        setAttendanceToken(nextAttToken);
      }
      if (nextFinToken) {
        setFinanceAdminToken(nextFinToken);
        setFinanceToken(nextFinToken);
      }
      if (res.isSuperuser) {
        setIsSuperuserSession(true);
        setFinanceWorkspaceAccess('all');
        setActiveFinanceWorkspace('all');
      } else if (res.financeWorkspaceId) {
        setFinanceWorkspaceAccess(res.financeWorkspaceId);
        setActiveFinanceWorkspace(res.financeWorkspaceId);
      } else if (nextFinToken) {
        setFinanceWorkspaceAccess('akun_1');
        setActiveFinanceWorkspace('akun_1');
      }
      setAdminPinInput('');
      setAdminModalOpen(false);
    } catch (err) {
      const errMsg = adminPinCooldown.registerPinError(err, 'PIN Mode Admin tidak valid.');
      setAdminPinError(errMsg);
      setAdminPinInput('');
    } finally {
      setUnlockingAdmin(false);
    }
  };

  const handleExitAdminRole = useCallback(
    async (role: 'attendance' | 'finance' | 'all') => {
      if (role === 'attendance') {
        const token = attendanceToken;
        setAttendanceToken(null);
        setAttendanceAdminToken(null);
        setIsSuperuserSession(false);
        setFinanceWorkspaceAccess((prev) => (prev === 'all' ? 'akun_1' : prev));
        setActiveNav((prev) =>
          prev === 'pengaturan' ||
          prev === 'surat-peringatan' ||
          prev === 'profil-perusahaan' ||
          prev === 'log-aktivitas'
            ? 'ringkasan'
            : prev
        );
        if (token && token !== financeToken) {
          await lockAdminModeSession(token, 'Mode Admin Absensi & Pengaturan');
        }
        return;
      }

      if (role === 'finance') {
        const token = financeToken;
        setFinanceToken(null);
        setFinanceAdminToken(null);
        setFinanceWorkspaceAccess(null);
        setActiveFinanceWorkspace(null);
        setIsSuperuserSession(false);
        setActiveNav((prev) =>
          prev === 'rekap-gaji' || prev === 'keuangan' || prev === 'log-aktivitas'
            ? 'ringkasan'
            : prev
        );
        if (token && token !== attendanceToken) {
          await lockAdminModeSession(token, 'Mode Admin Keuangan & Gaji');
        }
        return;
      }

      const tokensToLock = Array.from(
        new Set([attendanceToken, financeToken].filter((t): t is string => Boolean(t)))
      );
      setAttendanceToken(null);
      setFinanceToken(null);
      setFinanceWorkspaceAccess(null);
      setIsSuperuserSession(false);
      clearAllAdminTokens();
      setActiveNav((prev) =>
        prev === 'rekap-gaji' ||
        prev === 'keuangan' ||
        prev === 'pengaturan' ||
        prev === 'surat-peringatan' ||
        prev === 'profil-perusahaan' ||
        prev === 'log-aktivitas'
          ? 'ringkasan'
          : prev
      );
      for (const tok of tokensToLock) {
        await lockAdminModeSession(tok, 'Mode Admin');
      }
    },
    [attendanceToken, financeToken]
  );

  const handleGuardedNavigate = useCallback(
    (nav: NavSection) => {
      if (nav === 'log-aktivitas') {
        if (!isSuperuserSession) return;
        setActiveNav('log-aktivitas');
        return;
      }
      if (nav === 'profil-perusahaan') {
        if (!isAttendanceAdmin) {
          handleOpenAdminModeModal('attendance');
          return;
        }
        setSettingsInitialGroup('profil-perusahaan');
        setActiveNav('pengaturan');
        return;
      }
      if ((nav === 'pengaturan' || nav === 'surat-peringatan') && !isAttendanceAdmin) {
        handleOpenAdminModeModal('attendance');
        return;
      }
      if ((nav === 'rekap-gaji' || nav === 'keuangan') && !isFinanceAdmin) {
        handleOpenAdminModeModal('finance');
        return;
      }
      if (nav === 'pengaturan') {
        setSettingsInitialGroup(undefined);
      }
      setActiveNav(nav);
    },
    [handleOpenAdminModeModal, isAttendanceAdmin, isFinanceAdmin, isSuperuserSession]
  );

  const effectiveNav: NavSection =
    activeNav === 'log-aktivitas'
      ? isSuperuserSession
        ? 'log-aktivitas'
        : 'ringkasan'
      : activeNav === 'profil-perusahaan'
        ? isAttendanceAdmin
          ? 'pengaturan'
          : 'ringkasan'
        : (activeNav === 'pengaturan' || activeNav === 'surat-peringatan') && !isAttendanceAdmin
          ? 'ringkasan'
          : (activeNav === 'rekap-gaji' || activeNav === 'keuangan') && !isFinanceAdmin
            ? 'ringkasan'
            : activeNav;
  const pageMeta = PAGE_TITLES[effectiveNav];
  const ActivePageIcon = NAV_ICONS[effectiveNav];

  return (
    <div
      data-theme={themeId}
      data-sidebar-style={sidebarCurveMode}
      className="min-h-screen workspace-3d-bg flex print:block print:min-h-0 print:bg-white"
    >
      <Sidebar
        activeNav={effectiveNav}
        onSelectNav={handleGuardedNavigate}
        unloggedTodayCount={unloggedTodayCount}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        companyName={settings.companyName}
        companyLogo={settings.companyProfile?.logoDataUrl}
        isAttendanceAdmin={isAttendanceAdmin}
        isFinanceAdmin={isFinanceAdmin}
        isSuperuser={isSuperuserSession}
        financeWorkspaceAccess={financeWorkspaceAccess}
        onOpenAdminModeModal={handleOpenAdminModeModal}
        onExitAdminRole={handleExitAdminRole}
        onOpenThemeModal={() => setThemeModalOpen(true)}
        activeThemeName={activeTheme.name}
      />

      <div className="flex-1 min-w-0 flex flex-col workspace-3d-canvas">
        <OfflineIndicator />

        {/* Top Bar (sleek compact on mobile, 3D elevated on desktop) */}
        <header className="app-topbar h-12 sm:h-16 bg-white/95 sm:bg-white/85 backdrop-blur-md border-b border-slate-200/90 shadow-xs sm:shadow-[0_4px_20px_-10px_rgba(15,23,42,0.1),0_1px_0_rgba(255,255,255,0.85)_inset] px-2.5 sm:px-5 lg:px-8 flex items-center justify-between gap-2 sm:gap-4 sticky top-0 z-30 no-print">
          <div className="flex items-center gap-1.5 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Buka menu navigasi"
              className="app-topbar-menu-btn lg:hidden min-h-[44px] min-w-[44px] -ml-1.5 flex items-center justify-center text-slate-700 hover:text-slate-900 hover:bg-slate-100 active:scale-95 rounded-xl cursor-pointer transition-transform"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="hidden sm:flex icon-cube-3d w-8 h-8 rounded-xl bg-gradient-to-br from-blue-600 to-indigo-700 text-white items-center justify-center shrink-0">
              <ActivePageIcon className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <h1 className="app-topbar-title font-display text-[13.5px] sm:text-lg font-bold text-slate-900 tracking-tight truncate">
                  {pageMeta.title}
                </h1>
                <span className="app-topbar-subtitle hidden xl:inline-block text-slate-300">|</span>
                <span className="app-topbar-subtitle hidden xl:inline-block text-xs text-slate-500 truncate">
                  {pageMeta.subtitle}
                </span>
              </div>
            </div>
          </div>

          <div className="shrink-0 flex items-center gap-1.5 sm:gap-2.5">
            <div className="hidden sm:block">
              <RealtimeClock variant="compact" />
            </div>

            <div className="hidden sm:inline-flex">
              <PWAInstallButton variant="header" />
            </div>

            <button
              type="button"
              onClick={() => setThemeModalOpen(true)}
              aria-label={`Ganti tema tampilan (aktif: ${activeTheme.name})`}
              title={`Tema aktif: ${activeTheme.name} — Klik untuk pilih tema & gaya sidebar`}
              className="btn-3d-secondary touch-press min-h-[36px] sm:min-h-[38px] px-2.5 sm:px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-xl sm:rounded-lg hover:bg-slate-50 hover:border-slate-300 whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Palette className="w-4 h-4 text-blue-600 shrink-0" />
              <span className="hidden md:inline">Tema</span>
            </button>

            <NotificationBellButton
              unreadCount={unreadCount}
              deviceReady={
                deviceNotificationPermission === 'granted' &&
                notificationPrefs.systemNotificationsEnabled
              }
              onClick={() => setNotificationOpen((prev) => !prev)}
            />

            <div className="flex items-center gap-1.5">
              {isAttendanceAdmin ? (
                <button
                  type="button"
                  onClick={() => void handleExitAdminRole('attendance')}
                  title="Admin Absensi & Pengaturan aktif — klik untuk mengunci kembali"
                  className="btn-3d-secondary touch-press min-h-[36px] sm:min-h-[38px] px-2.5 sm:px-3 py-1 text-[11px] sm:text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl sm:rounded-lg hover:bg-emerald-100 whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                  <span className="sm:hidden">Admin</span>
                  <span className="hidden sm:inline">Admin Absensi</span>
                  <LogOut className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => handleOpenAdminModeModal('attendance')}
                  title="Masuk Admin Absensi untuk input absensi, ubah data & Pengaturan"
                  className="btn-3d-secondary touch-press min-h-[36px] sm:min-h-[38px] px-2.5 sm:px-3 py-1 text-[11px] sm:text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-xl sm:rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                  <span className="sm:hidden">Admin</span>
                  <span className="hidden sm:inline">Admin Absensi</span>
                </button>
              )}

              {isFinanceAdmin ? (
                <button
                  type="button"
                  onClick={() => void handleExitAdminRole('finance')}
                  title="Admin Keuangan & Gaji aktif — klik untuk mengunci kembali"
                  className="btn-3d-secondary min-h-[38px] px-2.5 sm:px-3 py-1.5 text-xs font-semibold text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span className="hidden md:inline">Admin Keuangan</span>
                  <LogOut className="w-3.5 h-3.5 text-indigo-700" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => handleOpenAdminModeModal('finance')}
                  title="Masuk Admin Keuangan untuk akses Keuangan & Rekap Gaji"
                  className="btn-3d-secondary hidden md:inline-flex min-h-[38px] px-2.5 sm:px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0 items-center gap-1.5 cursor-pointer"
                >
                  <Wallet className="w-3.5 h-3.5 text-indigo-600" />
                  <span>Admin Keuangan</span>
                </button>
              )}
            </div>

            {effectiveNav !== 'matriks' ? (
              <button
                type="button"
                onClick={() => handleGuardedNavigate('matriks')}
                className="btn-3d-primary hidden sm:inline-flex px-3.5 py-2 text-xs font-semibold text-white bg-gradient-to-b from-blue-600 to-blue-700 rounded-lg hover:from-blue-500 hover:to-blue-600 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Matriks Absensi
              </button>
            ) : (
              <button
                type="button"
                onClick={() => handleGuardedNavigate('rekap')}
                className="btn-3d-secondary hidden sm:inline-flex px-3.5 py-2 text-xs font-semibold text-slate-700 bg-slate-100 border border-slate-200 rounded-lg hover:bg-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Rekap Bulanan
              </button>
            )}
          </div>
        </header>

        {/* Main Content (includes generous safe clearance for mobile floating dock) */}
        <main className="flex-1 p-3 sm:p-5 lg:p-8 pb-[86px] lg:pb-8 max-w-[1440px] w-full mx-auto print:p-0 print:pb-0 print:max-w-none print:m-0">
          {loadError && (
            <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-xl text-sm text-red-800 flex items-center justify-between gap-4">
              <span>{loadError}</span>
              <button
                type="button"
                onClick={() => void loadData()}
                className="px-3 py-1.5 text-xs font-semibold bg-white border border-red-200 rounded-lg hover:bg-red-100 cursor-pointer"
              >
                Coba Lagi
              </button>
            </div>
          )}

          <PageTransitionStage pageKey={effectiveNav}>
            {effectiveNav === 'ringkasan' && (
              <OverviewView
                employees={employees}
                attendanceRecords={attendanceRecords}
                shifts={settings.shifts}
                settings={settings}
                loading={loading}
                onNavigate={handleGuardedNavigate}
                isAttendanceAdmin={isAttendanceAdmin}
                onRequestAttendanceAdmin={() => handleOpenAdminModeModal('attendance')}
              />
            )}

            {effectiveNav === 'matriks' && (
              <AttendanceMatrixView
                employees={employees}
                attendanceRecords={attendanceRecords}
                lateSettlements={lateSettlements}
                settings={settings}
                loading={loading}
                onRefresh={loadData}
                isAttendanceAdmin={isAttendanceAdmin}
                onRequestAttendanceAdmin={() => handleOpenAdminModeModal('attendance')}
              />
            )}

            {effectiveNav === 'jadwal-shift' && (
              <ShiftScheduleView
                employees={employees}
                attendanceRecords={attendanceRecords}
                settings={settings}
                loading={loading}
                onRefresh={loadData}
                onNavigate={handleGuardedNavigate}
                isAttendanceAdmin={isAttendanceAdmin}
                onRequestAttendanceAdmin={() => handleOpenAdminModeModal('attendance')}
              />
            )}

            {effectiveNav === 'jadwal-libur' && (
              <DayOffScheduleView
                employees={employees}
                attendanceRecords={attendanceRecords}
                shifts={settings.shifts}
                loading={loading}
                onRefresh={loadData}
                isAttendanceAdmin={isAttendanceAdmin}
                onRequestAttendanceAdmin={() => handleOpenAdminModeModal('attendance')}
              />
            )}

            {effectiveNav === 'rekap' && (
              <ReportsView
                employees={employees}
                attendanceRecords={attendanceRecords}
                lateSettlements={lateSettlements}
                settings={settings}
                loading={loading}
                onRefresh={loadData}
                onNavigate={handleGuardedNavigate}
                isAttendanceAdmin={isAttendanceAdmin}
                onRequestAttendanceAdmin={() => handleOpenAdminModeModal('attendance')}
              />
            )}

            {effectiveNav === 'surat-peringatan' && isAttendanceAdmin && (
              <SuratPeringatanView
                employees={employees}
                attendanceRecords={attendanceRecords}
                warningLetters={warningLetters}
                settings={settings}
                loading={loading}
                onRefresh={loadData}
                isAttendanceAdmin={isAttendanceAdmin}
                onRequestAttendanceAdmin={() => handleOpenAdminModeModal('attendance')}
              />
            )}

            {effectiveNav === 'keuangan' && isFinanceAdmin && financeToken && (
              <FinanceView
                adminToken={financeToken}
                settings={settings}
                employees={employees}
                attendanceRecords={attendanceRecords}
                lateSettlements={lateSettlements}
                financeWorkspaceAccess={financeWorkspaceAccess ?? undefined}
                isSuperuser={isSuperuserSession}
                onExitAdminMode={() => void handleExitAdminRole('finance')}
              />
            )}

            {effectiveNav === 'rekap-gaji' && isFinanceAdmin && (
              <PayrollRecapView
                employees={employees}
                attendanceRecords={attendanceRecords}
                lateSettlements={lateSettlements}
                settings={settings}
                adminToken={financeToken}
                isSuperuser={isSuperuserSession}
              />
            )}

            {effectiveNav === 'panduan' && (
              <PanduanPenggunaView settings={settings} />
            )}

            {effectiveNav === 'log-aktivitas' &&
              isSuperuserSession &&
              (attendanceToken || financeToken) && (
                <ActivityLogView
                  adminToken={(attendanceToken || financeToken)!}
                  financeWorkspaces={settings.financeWorkspaces}
                />
              )}

            {effectiveNav === 'pengaturan' && isAttendanceAdmin && (
              <SettingsView
                employees={employees}
                attendanceRecords={attendanceRecords}
                lateSettlements={lateSettlements}
                settings={settings}
                onRefresh={loadData}
                onNavigate={handleGuardedNavigate}
                isAdminMode={isAttendanceAdmin || isFinanceAdmin}
                adminToken={attendanceToken}
                isAttendanceAdmin={isAttendanceAdmin}
                isFinanceAdmin={isFinanceAdmin}
                attendanceToken={attendanceToken}
                financeToken={financeToken}
                isSuperuser={isSuperuserSession}
                onOpenAdminModeModal={handleOpenAdminModeModal}
                initialGroup={settingsInitialGroup}
                onConsumeInitialGroup={() => setSettingsInitialGroup(undefined)}
              />
            )}
          </PageTransitionStage>
        </main>
      </div>

      {/* Mobile Floating Obsidian Glass Dock */}
      <nav
        aria-label="Navigasi cepat mobile"
        className="app-mobile-dock fixed bottom-2 inset-x-2.5 sm:inset-x-4 max-w-md mx-auto z-40 rounded-2xl bg-[#0B1222]/95 text-slate-400 backdrop-blur-xl border border-slate-800/90 shadow-[0_14px_32px_-8px_rgba(2,6,23,0.52),0_1px_0_rgba(255,255,255,0.08)_inset] lg:hidden pb-safe no-print animate-mobile-dock"
      >
        <div className="grid grid-cols-5 items-center h-[54px] px-1">
          {[
            {
              id: 'ringkasan' as const,
              label: 'Beranda',
              icon: LayoutDashboard,
              active: effectiveNav === 'ringkasan',
              onClick: () => handleGuardedNavigate('ringkasan'),
              badge: 0,
            },
            {
              id: 'matriks' as const,
              label: 'Matriks',
              icon: Table2,
              active: effectiveNav === 'matriks',
              onClick: () => handleGuardedNavigate('matriks'),
              badge: unloggedTodayCount,
            },
            {
              id: 'jadwal-shift' as const,
              label: 'Shift',
              icon: Clock,
              active: effectiveNav === 'jadwal-shift',
              onClick: () => handleGuardedNavigate('jadwal-shift'),
              badge: 0,
            },
            {
              id: 'rekap' as const,
              label: 'Rekap',
              icon: FileSpreadsheet,
              active: effectiveNav === 'rekap',
              onClick: () => handleGuardedNavigate('rekap'),
              badge: 0,
            },
            {
              id: 'menu' as const,
              label: 'Menu',
              icon: Menu,
              active:
                mobileMenuOpen ||
                effectiveNav === 'jadwal-libur' ||
                effectiveNav === 'surat-peringatan' ||
                effectiveNav === 'panduan' ||
                effectiveNav === 'log-aktivitas' ||
                effectiveNav === 'keuangan' ||
                effectiveNav === 'rekap-gaji' ||
                effectiveNav === 'pengaturan',
              onClick: () => setMobileMenuOpen(true),
              badge: 0,
            },
          ].map((item) => {
            const NavIcon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={item.onClick}
                className={`relative min-h-[46px] flex flex-col items-center justify-center gap-0.5 px-1 rounded-xl cursor-pointer transition-all active:scale-95 ${
                  item.active
                    ? 'text-white font-semibold'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {item.active && (
                  <span
                    aria-hidden="true"
                    className="app-mobile-dock-indicator absolute top-0.5 left-1/2 -translate-x-1/2 w-5 h-[2.5px] rounded-full bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.85)]"
                  />
                )}
                <span
                  className={`relative px-2.5 py-0.5 rounded-lg transition-colors ${
                    item.active ? 'bg-blue-500/20 text-sky-300' : ''
                  }`}
                >
                  <NavIcon className="w-[17px] h-[17px]" />
                  {item.badge > 0 && (
                    <span className="absolute -top-1 -right-0.5 min-w-[15px] h-[15px] px-1 rounded-full bg-amber-400 text-slate-950 font-mono text-[9px] font-extrabold flex items-center justify-center tabular-nums shadow-xs">
                      {item.badge > 9 ? '9+' : item.badge}
                    </span>
                  )}
                </span>
                <span className="text-[10px] tracking-tight truncate leading-none">
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Modal Masuk Mode Admin */}
      {adminModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 no-print">
          <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-xl overflow-hidden pb-safe">
            <div className="sm:hidden pt-2.5 pb-1 flex justify-center bg-slate-950">
              <div className="w-10 h-1 bg-slate-700 rounded-full" />
            </div>
            <div className="bg-slate-950 px-5 py-4 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-blue-600/20 border border-blue-400/30 flex items-center justify-center text-blue-400">
                  <KeyRound className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-display text-sm font-bold text-white">
                    Masuk ke Mode Admin
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    Otorisasi PIN terpisah: Absensi & Pengaturan vs Keuangan & Gaji
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAdminModalOpen(false)}
                aria-label="Tutup modal"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-400 hover:text-white rounded-md cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleUnlockAdminMode} className="p-5 space-y-4">
              {(() => {
                const wsList = normalizeFinanceWorkspaces(settings.financeWorkspaces);
                const ws1 = wsList.find((w) => w.id === 'akun_1') ?? wsList[0];
                const ws2 = wsList.find((w) => w.id === 'akun_2');
                const fin2Enabled = ws2 ? ws2.enabled : true;
                const scopeOptions = fin2Enabled
                  ? ([
                      { id: 'auto', label: 'Otomatis' },
                      { id: 'attendance', label: 'Absensi' },
                      { id: 'finance_1', label: ws1.name || 'Keuangan 1' },
                      { id: 'finance_2', label: ws2?.name || 'Keuangan 2' },
                    ] as const)
                  : ([
                      { id: 'auto', label: 'Otomatis' },
                      { id: 'attendance', label: 'Admin Absensi' },
                      { id: 'finance_1', label: ws1.name || 'Admin Keuangan' },
                    ] as const);

                return (
                  <>
                    <div
                      className={`grid gap-1.5 p-1 rounded-xl bg-slate-100 border border-slate-200 ${
                        fin2Enabled ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'
                      }`}
                    >
                      {scopeOptions.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setUnlockScope(opt.id);
                            setAdminPinError(null);
                          }}
                          className={`min-h-[34px] px-2 py-1.5 text-[11px] font-semibold rounded-lg transition-all cursor-pointer truncate ${
                            unlockScope === opt.id ||
                            (unlockScope === 'finance' && opt.id === 'finance_1')
                              ? 'bg-white text-slate-900 shadow-xs border border-slate-200'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>

                    <PinVaultScanner
                      scope={unlockScope}
                      pinLength={adminPinInput.length}
                      isVerifying={unlockingAdmin}
                      isLocked={adminPinCooldown.isLocked}
                      remainingSeconds={adminPinCooldown.remainingSeconds}
                      hasError={Boolean(adminPinError)}
                      showPin={showAdminPin}
                    />
                  </>
                );
              })()}

              <PinLockoutBanner
                isLocked={adminPinCooldown.isLocked}
                remainingMs={adminPinCooldown.remainingMs}
                remainingSeconds={adminPinCooldown.remainingSeconds}
                remainingAttempts={adminPinCooldown.remainingAttempts}
                errorMessage={adminPinError}
                justUnlocked={adminPinCooldown.justUnlocked}
              />

              <div>
                <label
                  htmlFor="admin-mode-pin-input"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  {unlockScope === 'attendance'
                    ? 'PIN Admin Absensi & Pengaturan'
                    : unlockScope === 'finance_2'
                      ? 'PIN Admin Keuangan Akun 2 & Rekap Gaji'
                      : unlockScope === 'finance' || unlockScope === 'finance_1'
                        ? 'PIN Admin Keuangan & Rekap Gaji'
                        : 'PIN Mode Admin (Absensi / Keuangan)'}
                </label>
                <div className="relative">
                  <input
                    ref={adminPinInputRef}
                    id="admin-mode-pin-input"
                    type={showAdminPin ? 'text' : 'password'}
                    inputMode="numeric"
                    autoComplete="off"
                    autoFocus={!adminPinCooldown.isLocked}
                    disabled={adminPinCooldown.isLocked || unlockingAdmin}
                    value={adminPinInput}
                    onChange={(e) => setAdminPinInput(e.target.value)}
                    placeholder={
                      adminPinCooldown.isLocked
                        ? `Tunggu ${adminPinCooldown.remainingSeconds} detik...`
                        : unlockScope === 'attendance'
                          ? 'Masukkan PIN Absensi'
                          : unlockScope === 'finance_2'
                            ? 'Masukkan PIN Keuangan Akun 2'
                            : unlockScope === 'finance' || unlockScope === 'finance_1'
                              ? 'Masukkan PIN Keuangan'
                              : 'Masukkan PIN Absensi atau PIN Keuangan'
                    }
                    className="w-full min-h-[44px] pl-3.5 pr-11 py-2.5 text-sm font-mono tracking-widest border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed"
                  />
                  <button
                    type="button"
                    disabled={adminPinCooldown.isLocked}
                    onClick={() => setShowAdminPin((prev) => !prev)}
                    aria-label={showAdminPin ? 'Sembunyikan PIN' : 'Tampilkan PIN'}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 min-h-[38px] min-w-[38px] flex items-center justify-center text-slate-400 hover:text-slate-700 disabled:opacity-40 cursor-pointer"
                  >
                    {showAdminPin ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setAdminModalOpen(false)}
                  className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl sm:rounded-lg cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={unlockingAdmin || adminPinCooldown.isLocked}
                  className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:bg-slate-400 disabled:cursor-not-allowed rounded-xl sm:rounded-lg cursor-pointer tabular-nums"
                >
                  {adminPinCooldown.isLocked
                    ? `Tunggu ${adminPinCooldown.remainingSeconds} dtk...`
                    : unlockingAdmin
                      ? 'Memeriksa...'
                      : 'Verifikasi & Aktifkan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <NotificationToastStack
        toasts={notificationToasts}
        onOpenCenter={() => setNotificationOpen(true)}
      />

      <NotificationCenterDrawer
        open={notificationOpen}
        onClose={() => setNotificationOpen(false)}
        notifications={notifications}
        unreadCount={unreadCount}
        prefs={notificationPrefs}
        permission={deviceNotificationPermission}
        isAttendanceAdmin={isAttendanceAdmin}
        isFinanceAdmin={isFinanceAdmin}
        onNavigate={handleGuardedNavigate}
        onOpenAdminModeModal={handleOpenAdminModeModal}
      />

      <ThemeSwitcherModal
        open={themeModalOpen}
        onClose={() => setThemeModalOpen(false)}
        themeId={themeId}
        onSelectTheme={setThemeId}
        sidebarCurveMode={sidebarCurveMode}
        onChangeCurveMode={setSidebarCurveMode}
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppWorkspace />
    </ErrorBoundary>
  );
}
