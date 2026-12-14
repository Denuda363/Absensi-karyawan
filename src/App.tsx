import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import {
  AlertTriangle,
  BellRing,
  Check,
  Clock,
  Copy,
  Eye,
  EyeOff,
  Infinity as InfinityIcon,
  KeyRound,
  Lock,
  LogOut,
  Mail,
  Menu,
  MessageCircle,
  MessageSquareMore,
  ShieldCheck,
  ShoppingBag,
  Wallet,
  X,
} from 'lucide-react';
import {
  ActivePeriodWarningSettings,
  ActivityLogCategory,
  AppAppearanceSettings,
  AppSettings,
  AttendanceRecord,
  buildWhatsAppChatUrl,
  DEFAULT_ACTIVE_PERIOD_WARNING_SETTINGS,
  Employee,
  evaluateActivePeriodWarning,
  FeatureAccessSnapshot,
  FinanceWorkspaceAccess,
  getAppActiveStatusSummary,
  getTodayDateStr,
  isEmployeeOffDay,
  isFeatureCurrentlyLocked,
  isUnlockGrantActive,
  LateSettlement,
  LockableFeatureKey,
  NavSection,
  normalizeActivePeriodWarningSettings,
  normalizeAppAppearanceSettings,
  normalizeFinanceWorkspaces,
  resolveDeveloperContact,
  WarningLetter,
} from './types';
import {
  fetchDatabaseState,
  updateAppearanceSettings,
} from './services/attendanceService';
import { fetchFeatureAccess } from './services/featureLockService';
import { recordClientActivity } from './services/activityLogService';
import {
  clearAllAdminTokens,
  setActiveFinanceWorkspace,
  setAttendanceAdminToken,
  setClientAuditLocation,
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
import { Theme3DIcon } from './components/Theme3DIcon';
import { SuperuserVaultView } from './components/SuperuserVaultView';
import { FeatureLockGate, VoucherRedeemModal } from './components/FeatureLockGate';
import { BuyActivationModal } from './components/BuyActivationModal';
import {
  AppThemeId,
  getThemeDefinition,
  loadSavedCurveMode,
  loadSavedThemeId,
  saveCurveMode,
  saveThemeId,
  SidebarCurveMode,
} from './utils/themeRegistry';
import {
  AppFontStyleId,
  applyFontPreferencesToDocument,
  clampFontSizePx,
  loadSavedFontSizePx,
  loadSavedFontStyleId,
  saveFontSizePx,
  saveFontStyleId,
} from './utils/fontRegistry';

function resolveFeatureKeyForNav(nav: NavSection): LockableFeatureKey | null {
  if (nav === 'log-aktivitas' || nav === 'kelola-kunci') return null;
  return nav;
}

function resolveActivityCategoryForNav(nav: NavSection): ActivityLogCategory {
  switch (nav) {
    case 'ringkasan':
    case 'matriks':
    case 'jadwal-shift':
    case 'rekap':
      return 'absensi';
    case 'jadwal-libur':
      return 'karyawan';
    case 'surat-peringatan':
      return 'surat_peringatan';
    case 'keuangan':
      return 'keuangan';
    case 'rekap-gaji':
      return 'penggajian';
    case 'log-aktivitas':
    case 'kelola-kunci':
      return 'autentikasi';
    case 'profil-perusahaan':
    case 'panduan':
    case 'pengaturan':
    default:
      return 'pengaturan';
  }
}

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
  'kelola-kunci': {
    title: 'Kelola Kunci & Kontak Developer',
    subtitle: 'Halaman mandiri Superuser untuk kunci fitur, voucher sekali pakai, harga paket, diskon promo, pesanan, & kontak resmi Developer',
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
    'profil-perusahaan' | 'peringatan-masa-aktif' | undefined
  >(undefined);
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [notificationOpen, setNotificationOpen] = useState<boolean>(false);
  const [themeId, setThemeId] = useState<AppThemeId>(() => loadSavedThemeId());
  const [sidebarCurveMode, setSidebarCurveMode] = useState<SidebarCurveMode>(() =>
    loadSavedCurveMode(loadSavedThemeId())
  );
  const [themeModalOpen, setThemeModalOpen] = useState<boolean>(false);
  const [themeModalInitialTab, setThemeModalInitialTab] = useState<'theme' | 'font'>('theme');
  const [fontStyleId, setFontStyleId] = useState<AppFontStyleId>(() => loadSavedFontStyleId());
  const [fontSizePx, setFontSizePx] = useState<number>(() => loadSavedFontSizePx());
  const activeTheme = useMemo(() => getThemeDefinition(themeId), [themeId]);
  const latestAppearanceRef = useRef<{
    themeId: AppThemeId;
    sidebarCurveMode: SidebarCurveMode;
    fontStyleId: AppFontStyleId;
    fontSizePx: number;
  }>({
    themeId,
    sidebarCurveMode,
    fontStyleId,
    fontSizePx,
  });
  const pendingAppearanceSaveAtRef = useRef<number>(0);
  const pendingAppearanceSaveTimerRef = useRef<number | null>(null);
  const lastAppliedRemoteAppearanceUpdatedAtRef = useRef<string>('');

  // Hidden Superuser Feature Lock & Timed Voucher state
  const [featureAccess, setFeatureAccess] = useState<FeatureAccessSnapshot | null>(null);
  const [nowTick, setNowTick] = useState<number>(() => Date.now());
  const [serverTimeOffsetMs, setServerTimeOffsetMs] = useState<number>(0);
  const [redeemSubFeatureKey, setRedeemSubFeatureKey] =
    useState<LockableFeatureKey | null>(null);
  const [genericRedeemModalOpen, setGenericRedeemModalOpen] = useState<boolean>(false);
  const [buyModalState, setBuyModalState] = useState<{
    open: boolean;
    preferredFeatureKey: LockableFeatureKey | null;
  }>({ open: false, preferredFeatureKey: null });
  const [copiedPopupContact, setCopiedPopupContact] = useState<'email' | 'wa' | null>(null);
  const [warningPopupModal, setWarningPopupModal] = useState<{
    open: boolean;
    isPreview: boolean;
    draftWarning: ActivePeriodWarningSettings | null;
  }>({
    open: false,
    isPreview: false,
    draftWarning: null,
  });

  useEffect(() => {
    saveThemeId(themeId);
    document.documentElement.dataset.theme = themeId;
  }, [themeId]);

  useEffect(() => {
    saveCurveMode(sidebarCurveMode);
    document.documentElement.dataset.sidebarStyle = sidebarCurveMode;
  }, [sidebarCurveMode]);

  useEffect(() => {
    saveFontStyleId(fontStyleId);
    saveFontSizePx(fontSizePx);
    applyFontPreferencesToDocument(fontStyleId, fontSizePx);
  }, [fontStyleId, fontSizePx]);

  useEffect(() => {
    return () => {
      if (pendingAppearanceSaveTimerRef.current !== null) {
        window.clearTimeout(pendingAppearanceSaveTimerRef.current);
      }
    };
  }, []);

  const applyRemoteAppearance = useCallback((rawAppearance?: AppAppearanceSettings) => {
    if (!rawAppearance || !rawAppearance.updatedAt) return;
    if (Date.now() - pendingAppearanceSaveAtRef.current < 1500) return;
    const next = normalizeAppAppearanceSettings(rawAppearance);
    const cur = latestAppearanceRef.current;
    const sameValues =
      cur.themeId === next.themeId &&
      cur.sidebarCurveMode === next.sidebarCurveMode &&
      cur.fontStyleId === next.fontStyleId &&
      cur.fontSizePx === next.fontSizePx;
    if (
      sameValues &&
      next.updatedAt &&
      next.updatedAt === lastAppliedRemoteAppearanceUpdatedAtRef.current
    ) {
      return;
    }
    lastAppliedRemoteAppearanceUpdatedAtRef.current = next.updatedAt || '';
    latestAppearanceRef.current = {
      themeId: next.themeId,
      sidebarCurveMode: next.sidebarCurveMode,
      fontStyleId: next.fontStyleId,
      fontSizePx: next.fontSizePx,
    };
    setThemeId((prev) => (prev === next.themeId ? prev : next.themeId));
    setSidebarCurveMode((prev) =>
      prev === next.sidebarCurveMode ? prev : next.sidebarCurveMode
    );
    setFontStyleId((prev) => (prev === next.fontStyleId ? prev : next.fontStyleId));
    setFontSizePx((prev) => (prev === next.fontSizePx ? prev : next.fontSizePx));
  }, []);

  const scheduleAppearanceSync = useCallback(
    (patch: Partial<Omit<AppAppearanceSettings, 'updatedAt'>>, debounceMs = 40) => {
      const merged = {
        themeId: patch.themeId ?? latestAppearanceRef.current.themeId,
        sidebarCurveMode: patch.sidebarCurveMode ?? latestAppearanceRef.current.sidebarCurveMode,
        fontStyleId: patch.fontStyleId ?? latestAppearanceRef.current.fontStyleId,
        fontSizePx:
          patch.fontSizePx !== undefined
            ? clampFontSizePx(patch.fontSizePx)
            : latestAppearanceRef.current.fontSizePx,
      };
      latestAppearanceRef.current = merged;
      if (patch.themeId !== undefined) setThemeId(merged.themeId);
      if (patch.sidebarCurveMode !== undefined) setSidebarCurveMode(merged.sidebarCurveMode);
      if (patch.fontStyleId !== undefined) setFontStyleId(merged.fontStyleId);
      if (patch.fontSizePx !== undefined) setFontSizePx(merged.fontSizePx);

      pendingAppearanceSaveAtRef.current = Date.now();
      if (pendingAppearanceSaveTimerRef.current !== null) {
        window.clearTimeout(pendingAppearanceSaveTimerRef.current);
      }
      pendingAppearanceSaveTimerRef.current = window.setTimeout(() => {
        pendingAppearanceSaveTimerRef.current = null;
        const snapshot = { ...latestAppearanceRef.current };
        pendingAppearanceSaveAtRef.current = Date.now();
        void updateAppearanceSettings(snapshot)
          .then((saved) => {
            lastAppliedRemoteAppearanceUpdatedAtRef.current = saved.updatedAt || '';
            setSettings((prev) => ({
              ...prev,
              appearance: saved,
            }));
          })
          .catch(() => undefined);
      }, debounceMs);
    },
    []
  );

  const handleSelectTheme = useCallback(
    (id: AppThemeId) => {
      scheduleAppearanceSync({ themeId: id }, 40);
    },
    [scheduleAppearanceSync]
  );

  const handleChangeCurveMode = useCallback(
    (mode: SidebarCurveMode) => {
      scheduleAppearanceSync({ sidebarCurveMode: mode }, 40);
    },
    [scheduleAppearanceSync]
  );

  const handleSelectFontStyle = useCallback(
    (id: AppFontStyleId) => {
      scheduleAppearanceSync({ fontStyleId: id }, 40);
    },
    [scheduleAppearanceSync]
  );

  const handleChangeFontSizePx = useCallback(
    (px: number) => {
      scheduleAppearanceSync({ fontSizePx: clampFontSizePx(px) }, 320);
    },
    [scheduleAppearanceSync]
  );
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
        applyRemoteAppearance(state.settings.appearance);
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
  }, [applyRemoteAppearance]);

  const applyFeatureAccessSnapshot = useCallback((snap: FeatureAccessSnapshot) => {
    setFeatureAccess(snap);
    const serverMs = Date.parse(snap.serverNow);
    if (Number.isFinite(serverMs)) {
      setServerTimeOffsetMs(Math.round(serverMs - Date.now()));
    }
    setNowTick(Date.now());
  }, []);

  const loadFeatureAccess = useCallback(async () => {
    try {
      const snap = await fetchFeatureAccess();
      applyFeatureAccessSnapshot(snap);
    } catch {
      // keep existing state when offline
    }
  }, [applyFeatureAccessSnapshot]);

  useEffect(() => {
    void loadData();
    void loadFeatureAccess();
  }, [loadData, loadFeatureAccess]);

  useEffect(() => {
    const unsubAttendance = subscribeRealtimeScopes(
      ['attendance'],
      () => {
        void loadData({ silent: true });
      },
      { ignoreImmediateLocalEcho: true }
    );
    const unsubSecurity = subscribeRealtimeScopes(
      ['security'],
      () => {
        void loadFeatureAccess();
      },
      { ignoreImmediateLocalEcho: false }
    );
    return () => {
      unsubAttendance();
      unsubSecurity();
    };
  }, [loadData, loadFeatureAccess]);

  useEffect(() => {
    const syncWhenVisible = () => {
      if (document.visibilityState === 'visible') {
        void loadFeatureAccess();
        if (Date.now() - pendingAppearanceSaveAtRef.current >= 1800) {
          void loadData({ silent: true });
        }
      }
    };
    const interval = window.setInterval(syncWhenVisible, 12_000);
    window.addEventListener('focus', syncWhenVisible);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', syncWhenVisible);
    };
  }, [loadData, loadFeatureAccess]);

  const syncedNowMs = nowTick + serverTimeOffsetMs;

  const warningSettings = useMemo(
    () => normalizeActivePeriodWarningSettings(settings.activePeriodWarning),
    [settings.activePeriodWarning]
  );

  const activeWarningEval = useMemo(
    () => evaluateActivePeriodWarning(featureAccess, warningSettings, syncedNowMs),
    [featureAccess, warningSettings, syncedNowMs]
  );

  const hasTimedActiveGrant = useMemo(() => {
    if (!featureAccess?.activeUnlocks) return false;
    return Object.values(featureAccess.activeUnlocks).some(
      (g) => g && g.unlockedUntil !== 'permanen' && isUnlockGrantActive(g, syncedNowMs)
    );
  }, [featureAccess, syncedNowMs]);

  useEffect(() => {
    const timer = window.setInterval(
      () => {
        setNowTick(Date.now());
      },
      hasTimedActiveGrant || activeWarningEval.triggered ? 1_000 : 15_000
    );
    return () => window.clearInterval(timer);
  }, [hasTimedActiveGrant, activeWarningEval.triggered]);

  useEffect(() => {
    if (!isSuperuserSession) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'l') {
        e.preventDefault();
        setActiveNav((prev) => (prev === 'kelola-kunci' ? 'ringkasan' : 'kelola-kunci'));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isSuperuserSession]);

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
        if (remoteSettings.appearance) {
          applyRemoteAppearance(remoteSettings.appearance);
        }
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
  }, [activeDbEngine, applyRemoteAppearance, fbUser]);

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
          prev === 'log-aktivitas' ||
          prev === 'kelola-kunci'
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
          prev === 'rekap-gaji' ||
          prev === 'keuangan' ||
          prev === 'log-aktivitas' ||
          prev === 'kelola-kunci'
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
        prev === 'log-aktivitas' ||
        prev === 'kelola-kunci'
          ? 'ringkasan'
          : prev
      );
      for (const tok of tokensToLock) {
        await lockAdminModeSession(tok, 'Mode Admin');
      }
    },
    [attendanceToken, financeToken]
  );

  const handleRequestFeatureUnlock = useCallback((key: LockableFeatureKey) => {
    recordClientActivity({
      action: 'client_feature_gate_blocked',
      category: 'autentikasi',
      actionKind: 'view',
      severity: 'warning',
      summary: `Akses fitur terkunci diminta: ${key}`,
      entityType: 'feature_lock',
      entityId: key,
      entityLabel: key,
    });
    setRedeemSubFeatureKey(key);
  }, []);

  const handleOpenThemeModal = useCallback(
    (initialTab: 'theme' | 'font' = 'theme') => {
      const themeLocked =
        !isSuperuserSession &&
        isFeatureCurrentlyLocked('ganti-tema', featureAccess, syncedNowMs);
      const fontLocked =
        !isSuperuserSession &&
        isFeatureCurrentlyLocked('ganti-font', featureAccess, syncedNowMs);

      if (initialTab === 'theme' && themeLocked && fontLocked) {
        handleRequestFeatureUnlock('ganti-tema');
        return;
      }
      if (initialTab === 'font' && fontLocked && themeLocked) {
        handleRequestFeatureUnlock('ganti-font');
        return;
      }
      setThemeModalInitialTab(initialTab);
      setThemeModalOpen(true);
    },
    [featureAccess, handleRequestFeatureUnlock, isSuperuserSession, syncedNowMs]
  );

  const handleGuardedNavigate = useCallback(
    (nav: NavSection) => {
      if (nav === 'log-aktivitas' || nav === 'kelola-kunci') {
        if (!isSuperuserSession) return;
        setActiveNav(nav);
        return;
      }
      const featureKey = resolveFeatureKeyForNav(nav);
      const lockedBySuperuser =
        !isSuperuserSession &&
        Boolean(featureKey) &&
        isFeatureCurrentlyLocked(featureKey as LockableFeatureKey, featureAccess, syncedNowMs);

      if (lockedBySuperuser) {
        if (nav === 'profil-perusahaan') {
          setSettingsInitialGroup('profil-perusahaan');
        }
        setActiveNav(nav);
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
    [
      featureAccess,
      handleOpenAdminModeModal,
      isAttendanceAdmin,
      isFinanceAdmin,
      isSuperuserSession,
      syncedNowMs,
    ]
  );

  const activeFeatureKey = resolveFeatureKeyForNav(activeNav);
  const activeRouteFeatureLocked =
    !isSuperuserSession &&
    Boolean(activeFeatureKey) &&
    isFeatureCurrentlyLocked(
      activeFeatureKey as LockableFeatureKey,
      featureAccess,
      syncedNowMs
    );

  const effectiveNav: NavSection =
    activeNav === 'log-aktivitas' || activeNav === 'kelola-kunci'
      ? isSuperuserSession
        ? activeNav
        : 'ringkasan'
      : activeRouteFeatureLocked
        ? activeNav
        : activeNav === 'profil-perusahaan'
          ? isAttendanceAdmin
            ? 'pengaturan'
            : 'ringkasan'
          : (activeNav === 'pengaturan' || activeNav === 'surat-peringatan') &&
              !isAttendanceAdmin
            ? 'ringkasan'
            : (activeNav === 'rekap-gaji' || activeNav === 'keuangan') &&
                !isFinanceAdmin
              ? 'ringkasan'
              : activeNav;
  const pageMeta = PAGE_TITLES[effectiveNav];
  const effectiveFeatureKey = resolveFeatureKeyForNav(effectiveNav);
  const effectiveNavLocked =
    !isSuperuserSession &&
    Boolean(effectiveFeatureKey) &&
    isFeatureCurrentlyLocked(
      effectiveFeatureKey as LockableFeatureKey,
      featureAccess,
      syncedNowMs
    );
  const isCurrentLockedForUsers =
    isSuperuserSession &&
    Boolean(effectiveFeatureKey) &&
    Boolean(featureAccess?.lockedFeatures?.[effectiveFeatureKey as LockableFeatureKey]);

  const lastAuditedNavRef = useRef<string>('');
  useEffect(() => {
    const navLabel = PAGE_TITLES[effectiveNav]?.title || effectiveNav;
    const loc = `Halaman ${navLabel} (${effectiveNav})`;
    setClientAuditLocation(loc);
    if (lastAuditedNavRef.current !== effectiveNav) {
      lastAuditedNavRef.current = effectiveNav;
      recordClientActivity({
        action: 'client_navigation_view',
        category: resolveActivityCategoryForNav(effectiveNav),
        actionKind: 'view',
        summary: `Membuka halaman ${navLabel}`,
        locationContext: loc,
        entityType: 'navigation',
        entityId: effectiveNav,
        entityLabel: navLabel,
      });
    }
  }, [effectiveNav]);

  const appActiveStatus = useMemo(
    () => getAppActiveStatusSummary(featureAccess, effectiveFeatureKey, syncedNowMs),
    [featureAccess, effectiveFeatureKey, syncedNowMs]
  );

  useEffect(() => {
    if (!activeWarningEval.triggered || effectiveNavLocked) {
      return;
    }
    try {
      const storageKey = 'kp_warn_popup_seen_v1';
      if (window.sessionStorage.getItem(storageKey) === activeWarningEval.warningKey) {
        return;
      }
      window.sessionStorage.setItem(storageKey, activeWarningEval.warningKey);
    } catch {
      // ignore storage errors
    }
    setWarningPopupModal({
      open: true,
      isPreview: false,
      draftWarning: null,
    });
  }, [
    activeWarningEval.triggered,
    activeWarningEval.warningKey,
    effectiveNavLocked,
  ]);

  const popupEffectiveSettings = useMemo(
    () =>
      normalizeActivePeriodWarningSettings(
        warningPopupModal.draftWarning ?? warningSettings
      ),
    [warningPopupModal.draftWarning, warningSettings]
  );

  const popupEval = useMemo(
    () => evaluateActivePeriodWarning(featureAccess, popupEffectiveSettings, syncedNowMs),
    [featureAccess, popupEffectiveSettings, syncedNowMs]
  );

  const popupDeveloperContact = useMemo(
    () => resolveDeveloperContact(featureAccess, popupEffectiveSettings),
    [featureAccess, popupEffectiveSettings]
  );

  const popupWhatsAppUrl = buildWhatsAppChatUrl(popupDeveloperContact.whatsapp);

  const handleCopyPopupContact = async (kind: 'email' | 'wa', value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedPopupContact(kind);
      window.setTimeout(() => {
        setCopiedPopupContact((prev) => (prev === kind ? null : prev));
      }, 1800);
    } catch {
      // ignore clipboard errors
    }
  };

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
        onOpenThemeModal={handleOpenThemeModal}
        activeThemeName={activeTheme.name}
        themeId={themeId}
        featureAccess={featureAccess}
        appActiveSummary={appActiveStatus}
        onOpenSuperuserVault={
          isSuperuserSession ? () => handleGuardedNavigate('kelola-kunci') : undefined
        }
        onOpenBuyActivation={() =>
          setBuyModalState({
            open: true,
            preferredFeatureKey: effectiveFeatureKey,
          })
        }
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
            <div className="hidden sm:flex shrink-0">
              <Theme3DIcon name={effectiveNav} themeId={themeId} size="md" active />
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
            <button
              type="button"
              onClick={() =>
                setBuyModalState({
                  open: true,
                  preferredFeatureKey: effectiveFeatureKey,
                })
              }
              title={`${appActiveStatus.detailLabel} — Klik untuk beli / perpanjang Kode Aktivasi`}
              className={`hidden md:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold tabular-nums whitespace-nowrap cursor-pointer transition-opacity hover:opacity-90 ${
                appActiveStatus.tone === 'locked'
                  ? 'bg-rose-50 border-rose-200 text-rose-800'
                  : appActiveStatus.tone === 'voucher'
                    ? 'bg-amber-50 border-amber-200 text-amber-900'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-800'
              }`}
            >
              {appActiveStatus.tone === 'full' || appActiveStatus.tone === 'permanen' ? (
                <InfinityIcon className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <Clock className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>Masa Aktif: {appActiveStatus.shortLabel}</span>
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-bold">
                <ShoppingBag className="w-2.5 h-2.5 shrink-0" />
                <span>Perpanjang</span>
              </span>
            </button>

            <div className="hidden sm:block">
              <RealtimeClock variant="compact" />
            </div>

            <div className="hidden sm:inline-flex">
              <PWAInstallButton variant="header" />
            </div>

            <button
              type="button"
              onClick={() => handleOpenThemeModal('theme')}
              aria-label={`Ganti tema & font tampilan (tema aktif: ${activeTheme.name})`}
              title={`Tema aktif: ${activeTheme.name} — Klik untuk atur tema, ikon 3D & font`}
              className="btn-3d-secondary touch-press min-h-[36px] sm:min-h-[38px] px-2 sm:px-2.5 py-1 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-xl sm:rounded-lg hover:bg-slate-50 hover:border-slate-300 whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Theme3DIcon name="theme" themeId={themeId} size="xs" active />
              <span className="hidden md:inline">Tema &amp; Font</span>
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

        {/* Compact Mobile / Small Tablet App Active Status Bar */}
        <button
          type="button"
          onClick={() =>
            setBuyModalState({
              open: true,
              preferredFeatureKey: effectiveFeatureKey,
            })
          }
          className={`w-full text-left md:hidden px-3 py-1.5 border-b text-[11px] font-semibold flex items-center justify-between gap-2 no-print cursor-pointer ${
            appActiveStatus.tone === 'locked'
              ? 'bg-rose-50/95 border-rose-200 text-rose-900'
              : appActiveStatus.tone === 'voucher'
                ? 'bg-amber-50/95 border-amber-200 text-amber-950'
                : 'bg-emerald-50/95 border-emerald-200 text-emerald-900'
          }`}
        >
          <span className="inline-flex items-center gap-1.5">
            {appActiveStatus.tone === 'full' || appActiveStatus.tone === 'permanen' ? (
              <InfinityIcon className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <Clock className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>Masa Aktif Aplikasi</span>
          </span>
          <span className="inline-flex items-center gap-1.5 min-w-0">
            <span className="font-mono font-bold tabular-nums truncate">
              {appActiveStatus.shortLabel}
            </span>
            <span className="px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-bold shrink-0">
              Beli / Perpanjang
            </span>
          </span>
        </button>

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

          {isCurrentLockedForUsers && (
            <div className="mb-4 px-3.5 py-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2 no-print">
              <span className="inline-flex items-center gap-2 font-medium">
                <Lock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span>
                  Halaman ini sedang dikunci untuk pengguna non-Superuser.
                </span>
              </span>
              <button
                type="button"
                onClick={() => handleGuardedNavigate('kelola-kunci')}
                className="px-2.5 py-1 rounded-lg bg-amber-400 hover:bg-amber-500 text-slate-950 font-bold text-[11px] cursor-pointer"
              >
                Kelola Kunci &amp; Kontak
              </button>
            </div>
          )}

          <PageTransitionStage pageKey={effectiveNav}>
            {effectiveNavLocked && effectiveFeatureKey ? (
              <FeatureLockGate
                featureKey={effectiveFeatureKey}
                featureAccess={featureAccess}
                nowTick={syncedNowMs}
                onOpenBuyModal={(key) =>
                  setBuyModalState({ open: true, preferredFeatureKey: key ?? effectiveFeatureKey })
                }
                onUnlocked={(next) => {
                  applyFeatureAccessSnapshot(next);
                  if (
                    (effectiveNav === 'pengaturan' ||
                      effectiveNav === 'surat-peringatan') &&
                    !isAttendanceAdmin
                  ) {
                    handleOpenAdminModeModal('attendance');
                  } else if (
                    (effectiveNav === 'keuangan' || effectiveNav === 'rekap-gaji') &&
                    !isFinanceAdmin
                  ) {
                    handleOpenAdminModeModal('finance');
                  }
                }}
              />
            ) : (
              <>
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
                    themeId={themeId}
                    featureAccess={featureAccess}
                    isSuperuser={isSuperuserSession}
                    nowTick={syncedNowMs}
                    onRequestFeatureUnlock={handleRequestFeatureUnlock}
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
                    featureAccess={featureAccess}
                    isSuperuser={isSuperuserSession}
                    nowTick={syncedNowMs}
                    onRequestFeatureUnlock={handleRequestFeatureUnlock}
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
                    canExportJpgWa={
                      isSuperuserSession ||
                      !isFeatureCurrentlyLocked('ekspor-jpg-wa', featureAccess, syncedNowMs)
                    }
                    onRequestExportJpgWaUnlock={() =>
                      handleRequestFeatureUnlock('ekspor-jpg-wa')
                    }
                    featureAccess={featureAccess}
                    isSuperuser={isSuperuserSession}
                    nowTick={syncedNowMs}
                    onRequestFeatureUnlock={handleRequestFeatureUnlock}
                  />
                )}

                {effectiveNav === 'jadwal-libur' && (
                  <DayOffScheduleView
                    employees={employees}
                    attendanceRecords={attendanceRecords}
                    lateSettlements={lateSettlements}
                    warningLetters={warningLetters}
                    settings={settings}
                    shifts={settings.shifts}
                    loading={loading}
                    onRefresh={loadData}
                    isAttendanceAdmin={isAttendanceAdmin}
                    onRequestAttendanceAdmin={() => handleOpenAdminModeModal('attendance')}
                    featureAccess={featureAccess}
                    isSuperuser={isSuperuserSession}
                    nowTick={syncedNowMs}
                    onRequestFeatureUnlock={handleRequestFeatureUnlock}
                  />
                )}

                {effectiveNav === 'rekap' && (
                  <ReportsView
                    employees={employees}
                    attendanceRecords={attendanceRecords}
                    lateSettlements={lateSettlements}
                    warningLetters={warningLetters}
                    settings={settings}
                    loading={loading}
                    onRefresh={loadData}
                    onNavigate={handleGuardedNavigate}
                    isAttendanceAdmin={isAttendanceAdmin}
                    onRequestAttendanceAdmin={() => handleOpenAdminModeModal('attendance')}
                    featureAccess={featureAccess}
                    isSuperuser={isSuperuserSession}
                    nowTick={syncedNowMs}
                    onRequestFeatureUnlock={handleRequestFeatureUnlock}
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
                    featureAccess={featureAccess}
                    isSuperuser={isSuperuserSession}
                    nowTick={syncedNowMs}
                    onRequestFeatureUnlock={handleRequestFeatureUnlock}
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
                    featureAccess={featureAccess}
                    nowTick={syncedNowMs}
                    onRequestFeatureUnlock={handleRequestFeatureUnlock}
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
                    featureAccess={featureAccess}
                    nowTick={syncedNowMs}
                    onRequestFeatureUnlock={handleRequestFeatureUnlock}
                  />
                )}

                {effectiveNav === 'panduan' && (
                  <PanduanPenggunaView
                    settings={settings}
                    featureAccess={featureAccess}
                    isSuperuser={isSuperuserSession}
                    nowTick={syncedNowMs}
                    onRequestFeatureUnlock={handleRequestFeatureUnlock}
                  />
                )}

                {effectiveNav === 'log-aktivitas' &&
                  isSuperuserSession &&
                  (attendanceToken || financeToken) && (
                    <ActivityLogView
                      adminToken={(attendanceToken || financeToken)!}
                      financeWorkspaces={settings.financeWorkspaces}
                    />
                  )}

                {effectiveNav === 'kelola-kunci' && isSuperuserSession && (
                  <SuperuserVaultView
                    adminToken={attendanceToken || financeToken}
                    onAccessChanged={() => {
                      void loadFeatureAccess();
                      void loadData({ silent: true });
                    }}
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
                    onOpenBuyActivation={() =>
                      setBuyModalState({
                        open: true,
                        preferredFeatureKey: effectiveFeatureKey,
                      })
                    }
                    onOpenRedeemModal={() => setGenericRedeemModalOpen(true)}
                    featureAccess={featureAccess}
                    nowTick={syncedNowMs}
                    onRequestFeatureUnlock={handleRequestFeatureUnlock}
                    onTestActivePeriodWarning={(draftWarning) =>
                      setWarningPopupModal({
                        open: true,
                        isPreview: true,
                        draftWarning,
                      })
                    }
                    initialGroup={settingsInitialGroup}
                    onConsumeInitialGroup={() => setSettingsInitialGroup(undefined)}
                    fontStyleId={fontStyleId}
                    onSelectFontStyle={handleSelectFontStyle}
                    fontSizePx={fontSizePx}
                    onChangeFontSizePx={handleChangeFontSizePx}
                  />
                )}
              </>
            )}
          </PageTransitionStage>
        </main>
      </div>

      {/* Mobile Floating Obsidian Glass Dock */}
      <nav
        aria-label="Navigasi cepat mobile"
        className="app-mobile-dock fixed bottom-2 inset-x-2.5 sm:inset-x-4 max-w-md mx-auto z-40 rounded-2xl bg-[#0B1222]/95 text-slate-400 backdrop-blur-xl border border-slate-800/90 shadow-[0_14px_32px_-8px_rgba(2,6,23,0.52),0_1px_0_rgba(255,255,255,0.08)_inset] lg:hidden pb-safe no-print animate-mobile-dock"
      >
        <div className="grid grid-cols-5 items-center h-[58px] px-1">
          {[
            {
              id: 'ringkasan' as const,
              label: 'Beranda',
              active: effectiveNav === 'ringkasan',
              onClick: () => handleGuardedNavigate('ringkasan'),
              badge: 0,
            },
            {
              id: 'matriks' as const,
              label: 'Matriks',
              active: effectiveNav === 'matriks',
              onClick: () => handleGuardedNavigate('matriks'),
              badge: unloggedTodayCount,
            },
            {
              id: 'jadwal-shift' as const,
              label: 'Shift',
              active: effectiveNav === 'jadwal-shift',
              onClick: () => handleGuardedNavigate('jadwal-shift'),
              badge: 0,
            },
            {
              id: 'rekap' as const,
              label: 'Rekap',
              active: effectiveNav === 'rekap',
              onClick: () => handleGuardedNavigate('rekap'),
              badge: 0,
            },
            {
              id: 'menu' as const,
              label: 'Menu',
              active:
                mobileMenuOpen ||
                effectiveNav === 'jadwal-libur' ||
                effectiveNav === 'surat-peringatan' ||
                effectiveNav === 'panduan' ||
                effectiveNav === 'log-aktivitas' ||
                effectiveNav === 'kelola-kunci' ||
                effectiveNav === 'keuangan' ||
                effectiveNav === 'rekap-gaji' ||
                effectiveNav === 'pengaturan',
              onClick: () => setMobileMenuOpen(true),
              badge: 0,
            },
          ].map((item) => {
            return (
              <button
                key={item.id}
                type="button"
                onClick={item.onClick}
                className={`group relative min-h-[48px] flex flex-col items-center justify-center gap-0.5 px-1 rounded-xl cursor-pointer transition-all active:scale-95 ${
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
                <span className="relative flex items-center justify-center">
                  <Theme3DIcon
                    name={item.id}
                    themeId={themeId}
                    active={item.active}
                    tone={item.active ? 'vivid' : 'muted'}
                    size="xs"
                  />
                  {item.badge > 0 && (
                    <span className="absolute -top-1 -right-1.5 min-w-[15px] h-[15px] px-1 rounded-full bg-amber-400 text-slate-950 font-mono text-[9px] font-extrabold flex items-center justify-center tabular-nums shadow-xs">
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
        onSelectTheme={handleSelectTheme}
        sidebarCurveMode={sidebarCurveMode}
        onChangeCurveMode={handleChangeCurveMode}
        fontStyleId={fontStyleId}
        onSelectFontStyle={handleSelectFontStyle}
        fontSizePx={fontSizePx}
        onChangeFontSizePx={handleChangeFontSizePx}
        initialTab={themeModalInitialTab}
        isThemeLocked={
          !isSuperuserSession &&
          isFeatureCurrentlyLocked('ganti-tema', featureAccess, syncedNowMs)
        }
        isFontLocked={
          !isSuperuserSession &&
          isFeatureCurrentlyLocked('ganti-font', featureAccess, syncedNowMs)
        }
        onRequestUnlockFeature={(key) => {
          setThemeModalOpen(false);
          handleRequestFeatureUnlock(key);
        }}
      />

      {redeemSubFeatureKey && (
        <VoucherRedeemModal
          open={Boolean(redeemSubFeatureKey)}
          featureKey={redeemSubFeatureKey}
          featureAccess={featureAccess}
          nowTick={syncedNowMs}
          onClose={() => setRedeemSubFeatureKey(null)}
          onOpenBuyModal={(key) =>
            setBuyModalState({ open: true, preferredFeatureKey: key ?? redeemSubFeatureKey })
          }
          onUnlocked={(next) => {
            const targetKey = redeemSubFeatureKey;
            applyFeatureAccessSnapshot(next);
            setRedeemSubFeatureKey(null);
            if (targetKey === 'ganti-tema') {
              setThemeModalInitialTab('theme');
              setThemeModalOpen(true);
            } else if (targetKey === 'ganti-font') {
              setThemeModalInitialTab('font');
              setThemeModalOpen(true);
            }
          }}
        />
      )}

      {genericRedeemModalOpen && (
        <VoucherRedeemModal
          open={genericRedeemModalOpen}
          featureKey={null}
          featureAccess={featureAccess}
          nowTick={syncedNowMs}
          onClose={() => setGenericRedeemModalOpen(false)}
          onOpenBuyModal={(key) =>
            setBuyModalState({ open: true, preferredFeatureKey: key ?? null })
          }
          onUnlocked={(next) => {
            applyFeatureAccessSnapshot(next);
            setGenericRedeemModalOpen(false);
          }}
        />
      )}

      {buyModalState.open && (
        <BuyActivationModal
          open={buyModalState.open}
          featureAccess={featureAccess}
          preferredFeatureKey={buyModalState.preferredFeatureKey}
          nowTick={syncedNowMs}
          onClose={() =>
            setBuyModalState({ open: false, preferredFeatureKey: null })
          }
          onSwitchToRedeem={() => setGenericRedeemModalOpen(true)}
          onFeatureAccessUpdated={(next) => {
            applyFeatureAccessSnapshot(next);
          }}
        />
      )}

      {warningPopupModal.open && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 no-print"
          onClick={() =>
            setWarningPopupModal({ open: false, isPreview: false, draftWarning: null })
          }
        >
          <div
            className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-2xl overflow-hidden pb-safe"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sm:hidden pt-2.5 pb-1 flex justify-center bg-slate-950">
              <div className="w-10 h-1 bg-slate-700 rounded-full" />
            </div>
            <div className="bg-gradient-to-r from-[#090F1D] via-[#172038] to-[#2B1B0E] px-5 py-4 text-white flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                    popupEval.severity === 'expired'
                      ? 'bg-rose-500 text-white'
                      : 'bg-amber-400 text-slate-950'
                  }`}
                >
                  {popupEval.severity === 'expired' ? (
                    <AlertTriangle className="w-5 h-5" />
                  ) : (
                    <BellRing className="w-5 h-5" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="text-[10px] font-mono uppercase tracking-widest text-amber-300 font-bold">
                    {warningPopupModal.isPreview
                      ? 'Pratinjau Uji Peringatan Masa Aktif'
                      : 'Pengingat Otomatis Masa Aktif'}
                  </div>
                  <h3 className="font-display text-sm sm:text-base font-bold text-white truncate">
                    {popupEval.severity === 'expired'
                      ? popupEval.title
                      : 'Peringatan Masa Aktif Aplikasi'}
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  setWarningPopupModal({
                    open: false,
                    isPreview: false,
                    draftWarning: null,
                  })
                }
                aria-label="Tutup jendela peringatan masa aktif"
                className="min-h-[38px] min-w-[38px] rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="p-3.5 rounded-xl bg-slate-900 text-white flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs text-slate-300">
                  <Clock className="w-4 h-4 text-amber-300 shrink-0" />
                  <span>Status / Sisa Masa Aktif:</span>
                </div>
                <span className="font-mono text-xs font-bold text-amber-300 tabular-nums text-right">
                  {popupEval.remainingLabel}
                </span>
              </div>

              <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 space-y-2 text-xs text-amber-950">
                <p className="leading-relaxed font-medium text-slate-800">
                  {popupEval.severity === 'expired'
                    ? popupEval.message
                    : popupEffectiveSettings.customMessage ||
                      DEFAULT_ACTIVE_PERIOD_WARNING_SETTINGS.customMessage}
                </p>
                <div className="pt-2 border-t border-amber-200/80 flex items-start gap-2 font-bold text-amber-950">
                  <MessageSquareMore className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  <div className="space-y-2 min-w-0 flex-1">
                    <div>Hubungi Develover untuk mendapatkan Kode Aktivasi.</div>
                    {(popupWhatsAppUrl ||
                      popupDeveloperContact.whatsapp ||
                      popupDeveloperContact.email) && (
                      <div className="flex flex-wrap items-center gap-2">
                        {popupDeveloperContact.whatsapp && (
                          <div className="inline-flex items-center rounded-lg overflow-hidden border border-emerald-600/20 bg-emerald-600 text-white">
                            {popupWhatsAppUrl ? (
                              <a
                                href={popupWhatsAppUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-bold hover:bg-emerald-700 transition-colors"
                              >
                                <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                                <span>WA: {popupDeveloperContact.whatsapp}</span>
                              </a>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-bold">
                                <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                                <span>WA: {popupDeveloperContact.whatsapp}</span>
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                void handleCopyPopupContact(
                                  'wa',
                                  popupDeveloperContact.whatsapp
                                )
                              }
                              aria-label="Salin nomor WhatsApp Develover"
                              className="px-2 py-1.5 bg-emerald-700/80 hover:bg-emerald-800 text-white cursor-pointer"
                            >
                              {copiedPopupContact === 'wa' ? (
                                <Check className="w-3.5 h-3.5" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>
                        )}

                        {popupDeveloperContact.email && (
                          <div className="inline-flex items-center rounded-lg overflow-hidden border border-indigo-600/20 bg-indigo-600 text-white">
                            <a
                              href={`mailto:${popupDeveloperContact.email}`}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-bold hover:bg-indigo-700 transition-colors"
                            >
                              <Mail className="w-3.5 h-3.5 shrink-0" />
                              <span>{popupDeveloperContact.email}</span>
                            </a>
                            <button
                              type="button"
                              onClick={() =>
                                void handleCopyPopupContact(
                                  'email',
                                  popupDeveloperContact.email
                                )
                              }
                              aria-label="Salin email Develover"
                              className="px-2 py-1.5 bg-indigo-700/80 hover:bg-indigo-800 text-white cursor-pointer"
                            >
                              {copiedPopupContact === 'email' ? (
                                <Check className="w-3.5 h-3.5" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                    {popupDeveloperContact.note && (
                      <div className="text-[11px] font-semibold text-amber-800">
                        {popupDeveloperContact.note}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {(popupEval.expiringFeatureLabels.length > 0 ||
                popupEval.lockedFeatureLabels.length > 0) && (
                <div className="text-[11px] text-slate-600 space-y-1">
                  <div className="font-bold text-slate-700">Fitur Terkait:</div>
                  <div className="flex flex-wrap gap-1.5">
                    {(popupEval.lockedFeatureLabels.length > 0
                      ? popupEval.lockedFeatureLabels
                      : popupEval.expiringFeatureLabels
                    ).map((lbl) => (
                      <span
                        key={lbl}
                        className="px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-slate-800 font-medium"
                      >
                        {lbl}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() =>
                    setWarningPopupModal({
                      open: false,
                      isPreview: false,
                      draftWarning: null,
                    })
                  }
                  className="w-full sm:w-auto min-h-[42px] px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl cursor-pointer"
                >
                  Tutup
                </button>
                {isAttendanceAdmin && !warningPopupModal.isPreview && (
                  <button
                    type="button"
                    onClick={() => {
                      setWarningPopupModal({
                        open: false,
                        isPreview: false,
                        draftWarning: null,
                      });
                      setSettingsInitialGroup('peringatan-masa-aktif');
                      setActiveNav('pengaturan');
                    }}
                    className="w-full sm:w-auto min-h-[42px] px-4 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-xl cursor-pointer"
                  >
                    Atur Peringatan
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setWarningPopupModal({
                      open: false,
                      isPreview: false,
                      draftWarning: null,
                    });
                    setBuyModalState({
                      open: true,
                      preferredFeatureKey: effectiveFeatureKey,
                    });
                  }}
                  className="w-full sm:w-auto min-h-[42px] px-4 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <ShoppingBag className="w-3.5 h-3.5" />
                  <span>Beli Kode Aktivasi</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setWarningPopupModal({
                      open: false,
                      isPreview: false,
                      draftWarning: null,
                    });
                    setGenericRedeemModalOpen(true);
                  }}
                  className="w-full sm:w-auto min-h-[42px] px-4 py-2 text-xs font-bold text-slate-950 bg-amber-400 hover:bg-amber-500 rounded-xl inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>Masukkan Kode Aktivasi</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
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
