import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BellRing,
  Building2,
  CheckCircle2,
  Clock,
  Database,
  Download,
  Eye,
  EyeOff,
  FlaskConical,
  HardDrive,
  Infinity as InfinityIcon,
  KeyRound,
  Landmark,
  Layers,
  Lock,
  Mail,
  MessageCircle,
  MessageSquareMore,
  Palette,
  Plus,
  RotateCcw,
  Save,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Trash2,
  Type,
  Upload,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import {
  ActivePeriodWarningLeadUnit,
  ActivePeriodWarningSettings,
  AppSettings,
  AttendanceRecord,
  buildWhatsAppChatUrl,
  calculateDurationHours,
  DEFAULT_ACTIVE_PERIOD_WARNING_SETTINGS,
  DEFAULT_MATRIX_COLORS,
  Employee,
  evaluateActivePeriodWarning,
  FeatureAccessSnapshot,
  FinanceWorkspaceColorTheme,
  FinanceWorkspaceConfig,
  formatActivePeriodWarningLead,
  getAppActiveStatusSummary,
  getShiftMembersForWeekday,
  HARI_WEEKDAYS,
  isSubFeatureLocked,
  LateSettlement,
  LockableFeatureKey,
  MATRIX_COLOR_PRESETS,
  MatrixColorSettings,
  NavSection,
  normalizeActivePeriodWarningSettings,
  normalizeFinanceWorkspaces,
  normalizeMatrixColors,
  pickContrastTextColor,
  ResetDataMode,
  resolveDeveloperContact,
  ShiftConfig,
} from '../types';
import {
  downloadBackupJson,
  resetApplicationData,
  restoreDatabaseBackup,
  updateAppSettings,
} from '../services/attendanceService';
import { recordClientActivity } from '../services/activityLogService';
import { changeAdminModePin, resetAdminModePinToDefault } from '../services/payrollService';
import { lockDatabaseSession } from '../services/databaseService';
import { DatabaseSettingsPanel } from './DatabaseSettingsPanel';
import { CompanyProfileView } from './CompanyProfileView';
import { PinLockoutBanner, usePinCooldown } from './PinLockoutBanner';
import { FontCustomizerPanel } from './FontCustomizerPanel';
import {
  AppFontStyleId,
  DEFAULT_FONT_SIZE_PX,
  DEFAULT_FONT_STYLE_ID,
} from '../utils/fontRegistry';

export type SettingsGroup =
  | 'semua'
  | 'shift'
  | 'identitas'
  | 'profil-perusahaan'
  | 'keuangan-akun'
  | 'warna-matriks'
  | 'tampilan-font'
  | 'peringatan-masa-aktif'
  | 'backup'
  | 'reset'
  | 'keamanan'
  | 'database';

interface SettingsViewProps {
  employees: Employee[];
  attendanceRecords: AttendanceRecord[];
  lateSettlements?: LateSettlement[];
  settings: AppSettings;
  onRefresh: () => Promise<void>;
  onNavigate?: (nav: NavSection) => void;
  isAdminMode?: boolean;
  adminToken?: string | null;
  isAttendanceAdmin?: boolean;
  isFinanceAdmin?: boolean;
  attendanceToken?: string | null;
  financeToken?: string | null;
  isSuperuser?: boolean;
  onOpenAdminModeModal?: (scope?: 'auto' | 'attendance' | 'finance') => void;
  onOpenBuyActivation?: () => void;
  onOpenRedeemModal?: () => void;
  featureAccess?: FeatureAccessSnapshot | null;
  nowTick?: number;
  onRequestFeatureUnlock?: (key: LockableFeatureKey) => void;
  onTestActivePeriodWarning?: (draftWarning: ActivePeriodWarningSettings) => void;
  initialGroup?: SettingsGroup;
  onConsumeInitialGroup?: () => void;
  fontStyleId?: AppFontStyleId;
  onSelectFontStyle?: (id: AppFontStyleId) => void;
  fontSizePx?: number;
  onChangeFontSizePx?: (px: number) => void;
}

interface ParsedBackupPreview {
  fileName: string;
  exportedAt: string | null;
  employeeCount: number;
  attendanceCount: number;
  shiftCount: number;
  rawPayload: unknown;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  employees,
  attendanceRecords,
  lateSettlements = [],
  settings,
  onRefresh,
  onNavigate,
  isAdminMode = false,
  adminToken = null,
  isAttendanceAdmin = false,
  isFinanceAdmin = false,
  attendanceToken = null,
  financeToken = null,
  isSuperuser = false,
  onOpenAdminModeModal,
  onOpenBuyActivation,
  onOpenRedeemModal,
  featureAccess = null,
  nowTick,
  onRequestFeatureUnlock,
  onTestActivePeriodWarning,
  initialGroup,
  onConsumeInitialGroup,
  fontStyleId = DEFAULT_FONT_STYLE_ID,
  onSelectFontStyle,
  fontSizePx = DEFAULT_FONT_SIZE_PX,
  onChangeFontSizePx,
}) => {
  const attendanceAccessActive = isAttendanceAdmin || isAdminMode;
  const financeAccessActive = isFinanceAdmin;
  const effectiveAttendanceToken = attendanceToken || adminToken || null;
  const effectiveDatabaseAdminToken = financeToken || attendanceToken || adminToken || null;

  const isCompanyProfileLocked = isSubFeatureLocked(
    'profil-perusahaan',
    featureAccess,
    isSuperuser,
    nowTick
  );
  const isMatrixColorsLocked = isSubFeatureLocked(
    'matriks-warna',
    featureAccess,
    isSuperuser,
    nowTick
  );
  const isFontLocked = isSubFeatureLocked(
    'ganti-font',
    featureAccess,
    isSuperuser,
    nowTick
  );
  const isBackupResetLocked = isSubFeatureLocked(
    'pengaturan-backup-reset',
    featureAccess,
    isSuperuser,
    nowTick
  );
  const isSecurityPinLocked = isSubFeatureLocked(
    'pengaturan-keamanan-pin',
    featureAccess,
    isSuperuser,
    nowTick
  );
  const isDatabaseLocked = isSubFeatureLocked(
    'pengaturan-database',
    featureAccess,
    isSuperuser,
    nowTick
  );

  const [activeGroup, setActiveGroup] = useState<SettingsGroup>(initialGroup ?? 'semua');

  useEffect(() => {
    if (initialGroup) {
      setActiveGroup(initialGroup);
      onConsumeInitialGroup?.();
    }
  }, [initialGroup, onConsumeInitialGroup]);

  // Shift, lateness & meal allowance policy state
  const [shifts, setShifts] = useState<ShiftConfig[]>(settings.shifts || []);
  const [lateDeductionPerMinute, setLateDeductionPerMinute] = useState<number>(
    settings.lateDeductionPerMinute ?? 1000
  );
  const [mealAllowancePerDay, setMealAllowancePerDay] = useState<number>(
    settings.mealAllowancePerDay ?? 10000
  );
  const [savingShifts, setSavingShifts] = useState<boolean>(false);
  const [shiftNotice, setShiftNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Company identity state
  const [companyName, setCompanyName] = useState<string>(settings.companyName || 'KARYAPRESENSI');
  const [companySubtitle, setCompanySubtitle] = useState<string>(
    settings.companySubtitle || 'HRIS PERUSAHAAN'
  );
  const [savingIdentity, setSavingIdentity] = useState<boolean>(false);
  const [identityNotice, setIdentityNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Dual Finance Workspaces (Akun 1 & Akun 2) config state
  const [financeWorkspaces, setFinanceWorkspaces] = useState<FinanceWorkspaceConfig[]>(
    () => normalizeFinanceWorkspaces(settings.financeWorkspaces)
  );
  const [savingFinWs, setSavingFinWs] = useState<boolean>(false);
  const [finWsNotice, setFinWsNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Matrix Color state
  const [matrixColors, setMatrixColors] = useState<MatrixColorSettings>(() =>
    normalizeMatrixColors(settings.matrixColors)
  );
  const [savingMatrixColors, setSavingMatrixColors] = useState<boolean>(false);
  const [matrixColorsNotice, setMatrixColorsNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Active Period Warning state
  const [activePeriodWarning, setActivePeriodWarning] = useState<ActivePeriodWarningSettings>(
    () => normalizeActivePeriodWarningSettings(settings.activePeriodWarning)
  );
  const [savingWarning, setSavingWarning] = useState<boolean>(false);
  const [warningNotice, setWarningNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Backup & Restore state
  const [backingUp, setBackingUp] = useState<boolean>(false);
  const [restoring, setRestoring] = useState<boolean>(false);
  const [backupPreview, setBackupPreview] = useState<ParsedBackupPreview | null>(null);
  const [backupNotice, setBackupNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Multi-PIN Admin Mode change state (Absensi, Keuangan Akun 1, Keuangan Akun 2)
  const [currentAttPin, setCurrentAttPin] = useState<string>('');
  const [newAttPin, setNewAttPin] = useState<string>('');
  const [confirmAttPin, setConfirmAttPin] = useState<string>('');
  const [savingAttPin, setSavingAttPin] = useState<boolean>(false);
  const [attPinNotice, setAttPinNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const [currentFinPin, setCurrentFinPin] = useState<string>('');
  const [newFinPin, setNewFinPin] = useState<string>('');
  const [confirmFinPin, setConfirmFinPin] = useState<string>('');
  const [savingFinPin, setSavingFinPin] = useState<boolean>(false);
  const [finPinNotice, setFinPinNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const [currentFin2Pin, setCurrentFin2Pin] = useState<string>('');
  const [newFin2Pin, setNewFin2Pin] = useState<string>('');
  const [confirmFin2Pin, setConfirmFin2Pin] = useState<string>('');
  const [savingFin2Pin, setSavingFin2Pin] = useState<boolean>(false);
  const [fin2PinNotice, setFin2PinNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const [showPinFields, setShowPinFields] = useState<boolean>(false);
  const [resettingPinTarget, setResettingPinTarget] = useState<
    'attendance' | 'finance' | 'finance_2' | 'all' | null
  >(null);
  const [confirmResetPinTarget, setConfirmResetPinTarget] = useState<
    'attendance' | 'finance' | 'finance_2' | 'all' | null
  >(null);
  const [superPinResetNotice, setSuperPinResetNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const resetPinInputRef = useRef<HTMLInputElement | null>(null);
  const resetPinCooldown = usePinCooldown('admin_reset', {
    onCooldownFinished: () => {
      setResetModalError(null);
      window.setTimeout(() => resetPinInputRef.current?.focus(), 40);
    },
  });
  const changePinCooldown = usePinCooldown('admin_pin_change', {
    onCooldownFinished: () => {
      setAttPinNotice(null);
      setFinPinNotice(null);
      setFin2PinNotice(null);
    },
  });

  // Reset Data Sistem state
  const [resetModalMode, setResetModalMode] = useState<ResetDataMode | null>(null);
  const [resetConfirmText, setResetConfirmText] = useState<string>('');
  const [resetPinInput, setResetPinInput] = useState<string>('');
  const [showResetPin, setShowResetPin] = useState<boolean>(false);
  const [resettingData, setResettingData] = useState<boolean>(false);
  const [resetModalError, setResetModalError] = useState<string | null>(null);
  const [resetNotice, setResetNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Lifted Database PIN Session Token (persists across Settings sub-tabs, locks when exiting Settings)
  const [databaseToken, setDatabaseToken] = useState<string | null>(null);
  const databaseTokenRef = useRef<string | null>(null);

  useEffect(() => {
    databaseTokenRef.current = databaseToken;
  }, [databaseToken]);

  useEffect(() => {
    return () => {
      if (databaseTokenRef.current) {
        void lockDatabaseSession(databaseTokenRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setShifts(settings.shifts || []);
    setLateDeductionPerMinute(settings.lateDeductionPerMinute ?? 1000);
    setMealAllowancePerDay(settings.mealAllowancePerDay ?? 10000);
    setCompanyName(settings.companyName || 'KARYAPRESENSI');
    setCompanySubtitle(settings.companySubtitle || 'HRIS PERUSAHAAN');
    setFinanceWorkspaces(normalizeFinanceWorkspaces(settings.financeWorkspaces));
    setMatrixColors(normalizeMatrixColors(settings.matrixColors));
    const baseWarn = normalizeActivePeriodWarningSettings(settings.activePeriodWarning);
    const faContact = featureAccess?.developerContact;
    setActivePeriodWarning({
      ...baseWarn,
      developerEmail: baseWarn.developerEmail || faContact?.email || '',
      developerWhatsApp: baseWarn.developerWhatsApp || faContact?.whatsapp || '',
      developerContactNote: baseWarn.developerContactNote || faContact?.note || '',
    });
  }, [settings, featureAccess?.developerContact]);

  const shiftUsageCount = useMemo(() => {
    const counts = new Map<string, number>();
    const activeEmployees = employees.filter((e) => e.active);
    for (const s of shifts) {
      const uniqueIds = new Set<string>();
      for (const day of HARI_WEEKDAYS) {
        const { members } = getShiftMembersForWeekday(s, day.index, activeEmployees);
        for (const m of members) uniqueIds.add(m.id);
      }
      counts.set(s.id, uniqueIds.size);
    }
    return counts;
  }, [employees, shifts]);

  const handleAddShift = () => {
    const newShift: ShiftConfig = {
      id: `shift_${Date.now()}`,
      name: `Shift Baru ${shifts.length + 1}`,
      startTime: '08:00',
      endTime: '17:00',
      lateToleranceMinutes: 10,
    };
    setShifts([...shifts, newShift]);
    setShiftNotice(null);
  };

  const handleUpdateShiftField = (
    id: string,
    field: keyof ShiftConfig,
    value: string | number
  ) => {
    setShifts((prev) =>
      prev.map((s) => (s.id === id ? { ...s, [field]: value } : s))
    );
    setShiftNotice(null);
  };

  const handleRemoveShift = (id: string) => {
    if (shifts.length <= 1) {
      setShiftNotice({
        type: 'error',
        text: 'Minimal harus terdapat satu shift kerja aktif.',
      });
      return;
    }
    setShifts((prev) => prev.filter((s) => s.id !== id));
    setShiftNotice(null);
  };

  const handleSaveShifts = async (e: React.FormEvent) => {
    e.preventDefault();
    setShiftNotice(null);

    for (const s of shifts) {
      if (!s.name.trim()) {
        setShiftNotice({ type: 'error', text: 'Nama shift tidak boleh kosong.' });
        return;
      }
      if (!s.startTime || !s.endTime) {
        setShiftNotice({
          type: 'error',
          text: `Jam masuk dan jam keluar pada ${s.name} wajib diisi.`,
        });
        return;
      }
    }

    setSavingShifts(true);
    try {
      await updateAppSettings({
        shifts,
        lateDeductionPerMinute,
        mealAllowancePerDay,
        syncEmployees: false,
      });
      await onRefresh();
      setShiftNotice({
        type: 'success',
        text: 'Pengaturan shift, tarif potongan keterlambatan, dan uang makan karyawan berhasil disimpan.',
      });
    } catch (err) {
      setShiftNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal menyimpan pengaturan shift.',
      });
    } finally {
      setSavingShifts(false);
    }
  };

  const handleSaveIdentity = async (e: React.FormEvent) => {
    e.preventDefault();
    setIdentityNotice(null);
    if (!companyName.trim()) {
      setIdentityNotice({
        type: 'error',
        text: 'Nama perusahaan tidak boleh kosong.',
      });
      return;
    }

    setSavingIdentity(true);
    try {
      await updateAppSettings({
        companyName: companyName.trim(),
        companySubtitle: companySubtitle.trim() || 'HRIS PERUSAHAAN',
      });
      await onRefresh();
      setIdentityNotice({
        type: 'success',
        text: 'Identitas perusahaan untuk header Matriks & Excel berhasil diperbarui.',
      });
    } catch (err) {
      setIdentityNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal menyimpan identitas.',
      });
    } finally {
      setSavingIdentity(false);
    }
  };

  const handleUpdateFinanceWorkspaceField = <K extends keyof FinanceWorkspaceConfig>(
    id: 'akun_1' | 'akun_2',
    field: K,
    value: FinanceWorkspaceConfig[K]
  ) => {
    setFinanceWorkspaces((prev) =>
      prev.map((ws) => {
        if (ws.id !== id) return ws;
        if (id === 'akun_1' && field === 'enabled') {
          return { ...ws, enabled: true };
        }
        return { ...ws, [field]: value };
      })
    );
    setFinWsNotice(null);
  };

  const handleSaveFinanceWorkspaces = async (e: React.FormEvent) => {
    e.preventDefault();
    setFinWsNotice(null);
    const normalized = normalizeFinanceWorkspaces(financeWorkspaces).map((ws) => ({
      ...ws,
      name: ws.name.trim() || (ws.id === 'akun_1' ? 'Akun Keuangan 1' : 'Akun Keuangan 2'),
      subtitle: ws.subtitle.trim(),
      enabled: ws.id === 'akun_1' ? true : ws.enabled,
    }));

    setSavingFinWs(true);
    try {
      await updateAppSettings({ financeWorkspaces: normalized });
      await onRefresh();
      setFinWsNotice({
        type: 'success',
        text: 'Konfigurasi Akun Keuangan 1 & Akun Keuangan 2 berhasil disimpan.',
      });
    } catch (err) {
      setFinWsNotice({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Gagal menyimpan konfigurasi akun keuangan.',
      });
    } finally {
      setSavingFinWs(false);
    }
  };

  const matrixColorPresets = MATRIX_COLOR_PRESETS;

  const handleUpdateMatrixColor = (
    key: keyof MatrixColorSettings,
    field: 'bg' | 'text',
    hex: string,
    autoContrast = false
  ) => {
    const normalizedHex = hex.toUpperCase();
    setMatrixColors((prev) => {
      const nextPair = {
        ...prev[key],
        [field]: normalizedHex,
      };
      if (field === 'bg' && autoContrast) {
        nextPair.text = pickContrastTextColor(normalizedHex);
      }
      return {
        ...prev,
        [key]: nextPair,
      };
    });
    setMatrixColorsNotice(null);
  };

  const handleResetMatrixColors = () => {
    if (isMatrixColorsLocked) {
      onRequestFeatureUnlock?.('matriks-warna');
      return;
    }
    setMatrixColors(normalizeMatrixColors(DEFAULT_MATRIX_COLORS));
    setMatrixColorsNotice(null);
  };

  const handleSaveMatrixColors = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isMatrixColorsLocked) {
      onRequestFeatureUnlock?.('matriks-warna');
      return;
    }
    setMatrixColorsNotice(null);
    setSavingMatrixColors(true);
    try {
      const normalized = normalizeMatrixColors(matrixColors);
      await updateAppSettings({ matrixColors: normalized });
      await onRefresh();
      setMatrixColorsNotice({
        type: 'success',
        text: 'Warna matriks berhasil disimpan dan langsung diterapkan pada Matriks Daftar Hadir, cetak, dan ekspor Excel.',
      });
    } catch (err) {
      setMatrixColorsNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal menyimpan warna matriks.',
      });
    } finally {
      setSavingMatrixColors(false);
    }
  };

  const liveActiveSummary = useMemo(
    () => getAppActiveStatusSummary(featureAccess, null, nowTick ?? Date.now()),
    [featureAccess, nowTick]
  );

  const resolvedDevContact = useMemo(
    () => resolveDeveloperContact(featureAccess, activePeriodWarning),
    [featureAccess, activePeriodWarning]
  );

  const liveWarningPreview = useMemo(
    () =>
      evaluateActivePeriodWarning(
        featureAccess,
        activePeriodWarning,
        nowTick ?? Date.now()
      ),
    [featureAccess, activePeriodWarning, nowTick]
  );

  const handleUpdateWarningField = <K extends keyof ActivePeriodWarningSettings>(
    field: K,
    value: ActivePeriodWarningSettings[K]
  ) => {
    setActivePeriodWarning((prev) => ({
      ...prev,
      [field]: value,
    }));
    setWarningNotice(null);
  };

  const handleApplyWarningPreset = (
    leadValue: number,
    leadUnit: ActivePeriodWarningLeadUnit
  ) => {
    setActivePeriodWarning((prev) => ({
      ...prev,
      leadValue,
      leadUnit,
    }));
    setWarningNotice(null);
  };

  const handleResetActivePeriodWarning = () => {
    setActivePeriodWarning((prev) => ({
      ...DEFAULT_ACTIVE_PERIOD_WARNING_SETTINGS,
      developerEmail: prev.developerEmail,
      developerWhatsApp: prev.developerWhatsApp,
      developerContactNote: prev.developerContactNote,
    }));
    setWarningNotice(null);
  };

  const handleSaveActivePeriodWarning = async (e: React.FormEvent) => {
    e.preventDefault();
    setWarningNotice(null);
    setSavingWarning(true);
    try {
      const normalized = normalizeActivePeriodWarningSettings({
        ...activePeriodWarning,
        showBanner: false,
        showPopupReminder: true,
        pushToNotificationCenter: false,
      });
      const {
        developerEmail: _omitEmail,
        developerWhatsApp: _omitWa,
        developerContactNote: _omitNote,
        ...warningWithoutContacts
      } = normalized;
      await updateAppSettings({
        activePeriodWarning: warningWithoutContacts as ActivePeriodWarningSettings,
      });
      setActivePeriodWarning(normalized);
      await onRefresh();
      setWarningNotice({
        type: 'success',
        text: `Pengaturan Pop-up Peringatan Masa Aktif berhasil disimpan (Ambang batas: ${formatActivePeriodWarningLead(normalized.leadUnit, normalized.leadValue)} sebelum berakhir).`,
      });
    } catch (err) {
      setWarningNotice({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Gagal menyimpan pengaturan peringatan masa aktif.',
      });
    } finally {
      setSavingWarning(false);
    }
  };

  const handleDownloadBackup = async () => {
    if (isBackupResetLocked) {
      onRequestFeatureUnlock?.('pengaturan-backup-reset');
      return;
    }
    setBackupNotice(null);
    setBackingUp(true);
    try {
      await downloadBackupJson();
      recordClientActivity({
        action: 'client_backup_downloaded',
        category: 'backup_reset',
        actionKind: 'export',
        summary: 'Mengunduh file backup JSON database utama aplikasi.',
        entityType: 'backup',
        entityLabel: 'backup-database.json',
      });
      setBackupNotice({
        type: 'success',
        text: 'File backup (.json) berhasil diunduh.',
      });
    } catch (err) {
      setBackupNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal membuat file backup.',
      });
    } finally {
      setBackingUp(false);
    }
  };

  const handleSelectBackupFile = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    if (isBackupResetLocked) {
      onRequestFeatureUnlock?.('pengaturan-backup-reset');
      e.target.value = '';
      return;
    }
    setBackupNotice(null);
    setBackupPreview(null);
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as {
        exportedAt?: string;
        employees?: unknown[];
        attendanceRecords?: unknown[];
        settings?: { shifts?: unknown[] };
      };

      if (
        !parsed ||
        !Array.isArray(parsed.employees) ||
        !Array.isArray(parsed.attendanceRecords)
      ) {
        setBackupNotice({
          type: 'error',
          text: 'File JSON tidak valid. Pastikan file berasal dari ekspor backup KaryaPresensi.',
        });
        return;
      }

      setBackupPreview({
        fileName: file.name,
        exportedAt: parsed.exportedAt || null,
        employeeCount: parsed.employees.length,
        attendanceCount: parsed.attendanceRecords.length,
        shiftCount: Array.isArray(parsed.settings?.shifts)
          ? parsed.settings.shifts.length
          : 0,
        rawPayload: parsed,
      });
    } catch {
      setBackupNotice({
        type: 'error',
        text: 'Gagal membaca file JSON. Pastikan format file tidak rusak.',
      });
    }
  };

  const handleExecuteRestore = async () => {
    if (isBackupResetLocked) {
      onRequestFeatureUnlock?.('pengaturan-backup-reset');
      return;
    }
    if (!backupPreview) return;
    setRestoring(true);
    setBackupNotice(null);
    try {
      await restoreDatabaseBackup(backupPreview.rawPayload);
      await onRefresh();
      setBackupPreview(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
      setBackupNotice({
        type: 'success',
        text: 'Seluruh data karyawan, absensi, dan pengaturan shift berhasil dipulihkan.',
      });
    } catch (err) {
      setBackupNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal memulihkan data backup.',
      });
    } finally {
      setRestoring(false);
    }
  };

  const handleChangeAttendancePin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSecurityPinLocked) {
      onRequestFeatureUnlock?.('pengaturan-keamanan-pin');
      return;
    }
    setAttPinNotice(null);

    if (!currentAttPin.trim()) {
      setAttPinNotice({
        type: 'error',
        text: 'Masukkan PIN Admin Absensi saat ini untuk verifikasi.',
      });
      return;
    }
    const cleanNew = newAttPin.trim();
    if (cleanNew.length < 4 || cleanNew.length > 20) {
      setAttPinNotice({
        type: 'error',
        text: 'PIN Admin Absensi baru minimal 4 karakter dan maksimal 20 karakter.',
      });
      return;
    }
    if (cleanNew !== confirmAttPin.trim()) {
      setAttPinNotice({
        type: 'error',
        text: 'Konfirmasi PIN Admin Absensi baru tidak cocok.',
      });
      return;
    }

    if (changePinCooldown.isLocked) {
      return;
    }
    setSavingAttPin(true);
    try {
      await changeAdminModePin({
        target: 'attendance',
        currentPin: currentAttPin.trim(),
        newPin: cleanNew,
      });
      changePinCooldown.resetCooldown();
      setCurrentAttPin('');
      setNewAttPin('');
      setConfirmAttPin('');
      setAttPinNotice({
        type: 'success',
        text: 'PIN Admin Absensi & Pengaturan berhasil diperbarui dan langsung berlaku.',
      });
    } catch (err) {
      const msg = changePinCooldown.registerPinError(err, 'Gagal mengubah PIN Admin Absensi.');
      setAttPinNotice({
        type: 'error',
        text: msg,
      });
    } finally {
      setSavingAttPin(false);
    }
  };

  const handleChangeFinancePin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSecurityPinLocked) {
      onRequestFeatureUnlock?.('pengaturan-keamanan-pin');
      return;
    }
    setFinPinNotice(null);

    if (!currentFinPin.trim()) {
      setFinPinNotice({
        type: 'error',
        text: 'Masukkan PIN Admin Keuangan Akun 1 saat ini untuk verifikasi.',
      });
      return;
    }
    const cleanNew = newFinPin.trim();
    if (cleanNew.length < 4 || cleanNew.length > 20) {
      setFinPinNotice({
        type: 'error',
        text: 'PIN Admin Keuangan Akun 1 baru minimal 4 karakter dan maksimal 20 karakter.',
      });
      return;
    }
    if (cleanNew !== confirmFinPin.trim()) {
      setFinPinNotice({
        type: 'error',
        text: 'Konfirmasi PIN Admin Keuangan Akun 1 baru tidak cocok.',
      });
      return;
    }

    if (changePinCooldown.isLocked) {
      return;
    }
    setSavingFinPin(true);
    try {
      await changeAdminModePin({
        target: 'finance',
        currentPin: currentFinPin.trim(),
        newPin: cleanNew,
      });
      changePinCooldown.resetCooldown();
      setCurrentFinPin('');
      setNewFinPin('');
      setConfirmFinPin('');
      setFinPinNotice({
        type: 'success',
        text: 'PIN Admin Keuangan Akun 1 berhasil diperbarui dan langsung berlaku.',
      });
    } catch (err) {
      const msg = changePinCooldown.registerPinError(err, 'Gagal mengubah PIN Admin Keuangan Akun 1.');
      setFinPinNotice({
        type: 'error',
        text: msg,
      });
    } finally {
      setSavingFinPin(false);
    }
  };

  const handleChangeFinance2Pin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSecurityPinLocked) {
      onRequestFeatureUnlock?.('pengaturan-keamanan-pin');
      return;
    }
    setFin2PinNotice(null);

    if (!currentFin2Pin.trim()) {
      setFin2PinNotice({
        type: 'error',
        text: 'Masukkan PIN Admin Keuangan Akun 2 saat ini untuk verifikasi.',
      });
      return;
    }
    const cleanNew = newFin2Pin.trim();
    if (cleanNew.length < 4 || cleanNew.length > 20) {
      setFin2PinNotice({
        type: 'error',
        text: 'PIN Admin Keuangan Akun 2 baru minimal 4 karakter dan maksimal 20 karakter.',
      });
      return;
    }
    if (cleanNew !== confirmFin2Pin.trim()) {
      setFin2PinNotice({
        type: 'error',
        text: 'Konfirmasi PIN Admin Keuangan Akun 2 baru tidak cocok.',
      });
      return;
    }

    if (changePinCooldown.isLocked) {
      return;
    }
    setSavingFin2Pin(true);
    try {
      await changeAdminModePin({
        target: 'finance_2',
        currentPin: currentFin2Pin.trim(),
        newPin: cleanNew,
      });
      changePinCooldown.resetCooldown();
      setCurrentFin2Pin('');
      setNewFin2Pin('');
      setConfirmFin2Pin('');
      setFin2PinNotice({
        type: 'success',
        text: 'PIN Admin Keuangan Akun 2 berhasil diperbarui dan langsung berlaku.',
      });
    } catch (err) {
      const msg = changePinCooldown.registerPinError(err, 'Gagal mengubah PIN Admin Keuangan Akun 2.');
      setFin2PinNotice({
        type: 'error',
        text: msg,
      });
    } finally {
      setSavingFin2Pin(false);
    }
  };

  const handleSuperuserResetPinToDefault = async (
    target: 'attendance' | 'finance' | 'finance_2' | 'all'
  ) => {
    if (!isSuperuser) return;
    if (isSecurityPinLocked) {
      onRequestFeatureUnlock?.('pengaturan-keamanan-pin');
      return;
    }
    setSuperPinResetNotice(null);
    if (target === 'attendance' || target === 'all') setAttPinNotice(null);
    if (target === 'finance' || target === 'all') setFinPinNotice(null);
    if (target === 'finance_2' || target === 'all') setFin2PinNotice(null);

    setResettingPinTarget(target);
    try {
      await resetAdminModePinToDefault(target);
      changePinCooldown.resetCooldown();
      setConfirmResetPinTarget(null);
      if (target === 'attendance' || target === 'all') {
        setCurrentAttPin('');
        setNewAttPin('');
        setConfirmAttPin('');
      }
      if (target === 'finance' || target === 'all') {
        setCurrentFinPin('');
        setNewFinPin('');
        setConfirmFinPin('');
      }
      if (target === 'finance_2' || target === 'all') {
        setCurrentFin2Pin('');
        setNewFin2Pin('');
        setConfirmFin2Pin('');
      }
      const successText =
        target === 'all'
          ? 'Seluruh PIN berhasil dikembalikan ke PIN default (Absensi: 1234, Keuangan 1: 123456, Keuangan 2: 654321).'
          : target === 'attendance'
            ? 'PIN Admin Absensi berhasil dikembalikan ke PIN default (1234).'
            : target === 'finance_2'
              ? 'PIN Admin Keuangan Akun 2 berhasil dikembalikan ke PIN default (654321).'
              : 'PIN Admin Keuangan Akun 1 berhasil dikembalikan ke PIN default (123456).';
      setSuperPinResetNotice({ type: 'success', text: successText });
      if (target === 'attendance') setAttPinNotice({ type: 'success', text: successText });
      if (target === 'finance') setFinPinNotice({ type: 'success', text: successText });
      if (target === 'finance_2') setFin2PinNotice({ type: 'success', text: successText });
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Gagal mereset PIN kembali ke pengaturan default.';
      setSuperPinResetNotice({ type: 'error', text: msg });
      if (target === 'attendance') setAttPinNotice({ type: 'error', text: msg });
      if (target === 'finance') setFinPinNotice({ type: 'error', text: msg });
      if (target === 'finance_2') setFin2PinNotice({ type: 'error', text: msg });
    } finally {
      setResettingPinTarget(null);
    }
  };

  const resetOptionMeta: Record<
    ResetDataMode,
    {
      title: string;
      shortDesc: string;
      confirmPhrase: string;
      buttonLabel: string;
      deletedItems: string[];
      preservedItems: string[];
      accent: 'amber' | 'orange' | 'red';
    }
  > = {
    attendance: {
      title: 'Reset Data Absensi',
      shortDesc:
        'Hapus seluruh catatan kehadiran & log penyelesaian keterlambatan saja.',
      confirmPhrase: 'RESET ABSENSI',
      buttonLabel: 'Reset Data Absensi',
      deletedItems: [
        `Seluruh catatan absensi matriks & log kehadiran (${attendanceRecords.length} catatan)`,
        `Seluruh riwayat penyelesaian keterlambatan (${lateSettlements.length} catatan)`,
      ],
      preservedItems: [
        `Daftar karyawan (${employees.length} karyawan), jadwal shift & jadwal libur`,
        'Identitas perusahaan, pengaturan shift, data rekap gaji, dan keuangan',
      ],
      accent: 'amber',
    },
    except_employees: {
      title: 'Reset Semua Data Kecuali Nama Karyawan',
      shortDesc:
        'Kosongkan absensi, jadwal shift harian/libur, gaji, dan keuangan — daftar karyawan tetap aman.',
      confirmPhrase: 'RESET KECUALI KARYAWAN',
      buttonLabel: 'Reset Kecuali Karyawan',
      deletedItems: [
        `Seluruh catatan absensi (${attendanceRecords.length}) & penyelesaian keterlambatan (${lateSettlements.length})`,
        'Seluruh jadwal shift harian & jadwal libur individu karyawan',
        'Seluruh profil nominal gaji, bonus/potongan, riwayat kenaikan gaji & status pembayaran gaji',
        'Seluruh transaksi pendapatan/pengeluaran, mutasi transfer & saldo kas/rekening (kembali Rp 0)',
      ],
      preservedItems: [
        `Daftar nama & identitas dasar karyawan (${employees.length} karyawan)`,
        'PIN Mode Admin, PIN Database & konfigurasi koneksi database',
      ],
      accent: 'orange',
    },
    all: {
      title: 'Reset All Data',
      shortDesc:
        'Hapus total seluruh data karyawan, absensi, jadwal, gaji, keuangan, dan kembalikan ke awal kosong.',
      confirmPhrase: 'RESET SEMUA DATA',
      buttonLabel: 'Reset All Data',
      deletedItems: [
        `Seluruh data karyawan (${employees.length} karyawan)`,
        `Seluruh catatan absensi (${attendanceRecords.length}) & penyelesaian keterlambatan (${lateSettlements.length})`,
        'Seluruh jadwal shift harian, jadwal libur, dan pengaturan shift/profil ke default',
        'Seluruh data gaji (profil, penyesuaian, kenaikan gaji & status bulanan)',
        'Seluruh transaksi & transfer keuangan serta reset saldo kas/rekening menjadi Rp 0',
      ],
      preservedItems: [
        'PIN Mode Admin, PIN Database & konfigurasi koneksi database tetap aman agar admin tidak terkunci',
      ],
      accent: 'red',
    },
  };

  const openResetModal = (mode: ResetDataMode) => {
    if (isBackupResetLocked) {
      onRequestFeatureUnlock?.('pengaturan-backup-reset');
      return;
    }
    setResetModalMode(mode);
    setResetConfirmText('');
    setResetPinInput('');
    setShowResetPin(false);
    setResetModalError(null);
  };

  const closeResetModal = () => {
    if (resettingData) return;
    setResetModalMode(null);
    setResetConfirmText('');
    setResetPinInput('');
    setResetModalError(null);
  };

  const handleConfirmResetData = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isBackupResetLocked) {
      onRequestFeatureUnlock?.('pengaturan-backup-reset');
      return;
    }
    if (!resetModalMode) return;
    setResetModalError(null);

    if (!effectiveAttendanceToken) {
      setResetModalError(
        'Sesi Admin Absensi belum aktif. Silakan masuk Admin Absensi terlebih dahulu.'
      );
      return;
    }

    const meta = resetOptionMeta[resetModalMode];
    if (resetConfirmText.trim().toUpperCase() !== meta.confirmPhrase) {
      setResetModalError(
        `Ketik "${meta.confirmPhrase}" secara persis pada kolom konfirmasi.`
      );
      return;
    }

    if (!resetPinInput.trim()) {
      setResetModalError(
        resetModalMode === 'attendance'
          ? 'Masukkan PIN Admin Absensi untuk memverifikasi reset data absensi.'
          : 'Masukkan PIN Admin Keuangan untuk memverifikasi reset data menyeluruh.'
      );
      return;
    }

    if (resetPinCooldown.isLocked) {
      return;
    }

    setResettingData(true);
    try {
      const result = await resetApplicationData(effectiveAttendanceToken, {
        mode: resetModalMode,
        pin: resetPinInput.trim(),
      });
      resetPinCooldown.resetCooldown();
      await onRefresh();
      setResetModalMode(null);
      setResetConfirmText('');
      setResetPinInput('');
      setResetNotice({
        type: 'success',
        text: result.message,
      });
    } catch (err) {
      const msg = resetPinCooldown.registerPinError(
        err,
        'Gagal menjalankan reset data aplikasi.'
      );
      setResetModalError(msg);
      setResetPinInput('');
    } finally {
      setResettingData(false);
    }
  };

  const renderLockedSectionBody = (
    featureKey: LockableFeatureKey,
    title: string,
    desc: string
  ) => (
    <div className="p-5 sm:p-6 bg-amber-50/40">
      <div className="max-w-lg mx-auto rounded-xl border border-amber-200 bg-white p-5 text-center space-y-3 shadow-xs">
        <div className="w-11 h-11 rounded-xl bg-amber-100 text-amber-700 border border-amber-200 flex items-center justify-center mx-auto">
          <Lock className="w-5 h-5" />
        </div>
        <div className="space-y-1">
          <h3 className="text-sm font-bold text-slate-900">{title} Terkunci</h3>
          <p className="text-xs text-slate-600 leading-relaxed">{desc}</p>
        </div>
        {onRequestFeatureUnlock && (
          <button
            type="button"
            onClick={() => onRequestFeatureUnlock(featureKey)}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 rounded-xl cursor-pointer transition-colors"
          >
            <KeyRound className="w-3.5 h-3.5" />
            <span>Buka Dengan Kode Aktivasi</span>
          </button>
        )}
      </div>
    </div>
  );

  const navGroups: {
    id: SettingsGroup;
    label: string;
    desc: string;
    icon: React.ComponentType<{ className?: string }>;
    isLocked?: boolean;
  }[] = [
    {
      id: 'semua',
      label: 'Semua Pengaturan',
      desc: 'Tampilkan seluruh kelompok',
      icon: Layers,
    },
    {
      id: 'shift',
      label: 'Shift & Uang Makan',
      desc: 'Atur jam shift, denda telat & uang makan/hari',
      icon: Clock,
    },
    {
      id: 'identitas',
      label: 'Identitas Perusahaan',
      desc: 'Nama unit & header laporan Excel',
      icon: Building2,
    },
    {
      id: 'profil-perusahaan',
      label: 'Profil Perusahaan',
      desc: 'Logo, SIPA/NIB, alamat, pimpinan & cabang',
      icon: Landmark,
      isLocked: isCompanyProfileLocked,
    },
    {
      id: 'keuangan-akun',
      label: 'Akun Keuangan (1 & 2)',
      desc: 'Kelola 2 buku kas terpisah & status aktif',
      icon: Wallet,
    },
    {
      id: 'warna-matriks',
      label: 'Warna Matriks',
      desc: 'Atur warna status & header matriks',
      icon: Palette,
      isLocked: isMatrixColorsLocked,
    },
    {
      id: 'tampilan-font',
      label: 'Gaya & Ukuran Font',
      desc: 'Pilih jenis huruf & skala teks layar',
      icon: Type,
      isLocked: isFontLocked,
    },
    {
      id: 'peringatan-masa-aktif',
      label: 'Peringatan Masa Aktif',
      desc: 'Atur pengingat masa aktif, ambang waktu & pesan',
      icon: BellRing,
    },
    {
      id: 'backup',
      label: 'Backup & Restore',
      desc: 'Cadangkan & pulihkan database',
      icon: HardDrive,
      isLocked: isBackupResetLocked,
    },
    {
      id: 'reset',
      label: 'Reset Data Sistem',
      desc: 'Reset absensi, kecuali karyawan & all data',
      icon: RotateCcw,
      isLocked: isBackupResetLocked,
    },
    {
      id: 'keamanan',
      label: 'Keamanan & PIN Admin',
      desc: 'Atur PIN masuk Mode Admin',
      icon: KeyRound,
      isLocked: isSecurityPinLocked,
    },
    {
      id: 'database',
      label: 'Database & Tabel',
      desc: 'Cek tabel, auto-init & script SQL (PIN)',
      icon: Database,
      isLocked: isDatabaseLocked,
    },
  ];

  const showShift = activeGroup === 'semua' || activeGroup === 'shift';
  const showIdentitas = activeGroup === 'semua' || activeGroup === 'identitas';
  const showProfilPerusahaan = activeGroup === 'profil-perusahaan';
  const showProfilLauncherInAll = activeGroup === 'semua';
  const showKeuanganAkun = activeGroup === 'semua' || activeGroup === 'keuangan-akun';
  const showWarnaMatriks = activeGroup === 'semua' || activeGroup === 'warna-matriks';
  const showTampilanFont = activeGroup === 'semua' || activeGroup === 'tampilan-font';
  const showPeringatanMasaAktif =
    activeGroup === 'semua' || activeGroup === 'peringatan-masa-aktif';
  const showBackup = activeGroup === 'semua' || activeGroup === 'backup';
  const showReset = activeGroup === 'semua' || activeGroup === 'reset';
  const showKeamanan = activeGroup === 'semua' || activeGroup === 'keamanan';
  const showDatabase = activeGroup === 'semua' || activeGroup === 'database';

  return (
    <div className="space-y-3.5 sm:space-y-6">
      {/* Executive 3D Settings Command Header */}
      <div className="surface-3d-dark rounded-2xl p-3.5 sm:p-5 text-white relative overflow-hidden">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -right-20 w-72 h-72 rounded-full bg-blue-500/15 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-24 -left-16 w-64 h-64 rounded-full bg-indigo-500/15 blur-3xl"
        />

        <div className="relative flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 sm:gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="icon-cube-3d w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-gradient-to-br from-blue-500 to-indigo-700 text-white flex items-center justify-center shrink-0">
              <Layers className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-[11px] sm:text-xs text-slate-300">
                <span className="font-semibold text-sky-300">Pusat Konfigurasi</span>
                <span aria-hidden="true" className="hidden sm:inline">·</span>
                <span className="hidden sm:inline font-mono tabular-nums">
                  {shifts.length} Shift · {employees.length} Karyawan · {attendanceRecords.length} Log
                </span>
              </div>
              <h2 className="font-display text-base sm:text-xl font-bold text-white tracking-tight mt-0.5 truncate">
                Pengaturan Sistem &amp; Keamanan
              </h2>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5 sm:gap-2 shrink-0">
            <span
              className={`px-2.5 sm:px-3 py-1.5 rounded-xl text-[11px] sm:text-xs font-semibold border inline-flex items-center justify-center gap-1.5 ${
                attendanceAccessActive
                  ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300'
                  : 'bg-slate-800/90 border-slate-700/80 text-slate-300'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{attendanceAccessActive ? 'Absensi Aktif' : 'Absensi Terkunci'}</span>
            </span>
            <span
              className={`px-2.5 sm:px-3 py-1.5 rounded-xl text-[11px] sm:text-xs font-semibold border inline-flex items-center justify-center gap-1.5 ${
                financeAccessActive
                  ? 'bg-sky-500/15 border-sky-400/30 text-sky-300'
                  : 'bg-slate-800/90 border-slate-700/80 text-slate-400'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{financeAccessActive ? 'Keuangan Aktif' : 'Keuangan Terkunci'}</span>
            </span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 sm:gap-6 items-start">
        {/* Left Grouped Navigation */}
        <aside className="lg:col-span-3 surface-3d rounded-xl sm:rounded-2xl p-2 sm:p-3 lg:sticky lg:top-22">
          <div className="hidden lg:block px-2.5 py-2 border-b border-slate-100 mb-2">
            <div className="text-xs font-bold text-slate-900">
              Kelompok Pengaturan
            </div>
            <div className="text-[11px] text-slate-500">
              Pilih kategori konfigurasi sistem
            </div>
          </div>

          <nav
            className="flex overflow-x-auto no-scrollbar lg:grid lg:grid-cols-1 gap-1.5 lg:gap-1"
            aria-label="Kategori Pengaturan"
          >
            {navGroups.map((g) => {
              const Icon = g.icon;
              const isActive = activeGroup === g.id;
              return (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => setActiveGroup(g.id)}
                  className={`shrink-0 lg:shrink lg:w-full text-left px-2.5 sm:px-3 py-1.5 sm:py-2.5 rounded-xl flex items-center lg:items-start gap-2 sm:gap-2.5 transition-all cursor-pointer ${
                    isActive
                      ? 'bg-gradient-to-b from-blue-50 to-indigo-50/70 text-blue-900 border border-blue-200 shadow-xs'
                      : 'text-slate-700 hover:bg-slate-50 border border-slate-100 lg:border-transparent'
                  }`}
                >
                  <span
                    className={`w-6 h-6 sm:w-7 sm:h-7 rounded-lg flex items-center justify-center shrink-0 transition-all ${
                      isActive
                        ? 'icon-cube-3d bg-gradient-to-br from-blue-500 to-indigo-700 text-white'
                        : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-[11.5px] sm:text-xs font-semibold whitespace-nowrap lg:whitespace-normal lg:truncate">
                      <span className="truncate">{g.label}</span>
                      {g.isLocked && (
                        <Lock className="w-3 h-3 text-amber-600 shrink-0" />
                      )}
                    </div>
                    <div className="hidden lg:block text-[11px] text-slate-500 truncate">{g.desc}</div>
                  </div>
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Right Grouped Settings Cards */}
        <div className="lg:col-span-9 space-y-3.5 sm:space-y-6">
          {/* KELOMPOK 1: JAM KERJA TIAP SHIFT */}
          {showShift && (
            <section className="surface-3d rounded-2xl overflow-hidden">
              <div className="px-4 sm:px-6 py-4 bg-slate-50/70 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="icon-cube-3d w-10 h-10 rounded-xl bg-gradient-to-br from-blue-500 to-indigo-700 flex items-center justify-center text-white shrink-0">
                    <Clock className="w-4 h-4" />
                  </div>
                  <div>
                    <h2 className="font-display text-base font-semibold text-slate-900">
                      1. Pengaturan Jam Kerja Shift, Denda &amp; Uang Makan
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Tetapkan jadwal shift kerja, tarif potongan keterlambatan, dan tarif uang makan karyawan per hari hadir.
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleAddShift}
                  className="btn-3d-secondary inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-blue-700 rounded-xl whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Tambah Shift</span>
                </button>
              </div>

            <form onSubmit={handleSaveShifts} className="p-4 sm:p-6 space-y-4">
              {shiftNotice && (
                <div
                  className={`p-3 rounded-lg border text-xs flex items-center gap-2 ${
                    shiftNotice.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-red-50 border-red-200 text-red-800'
                  }`}
                >
                  {shiftNotice.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                  )}
                  <span>{shiftNotice.text}</span>
                </div>
              )}

              {/* Mobile Shift Editor Cards (< md) */}
              <div className="md:hidden space-y-3">
                {shifts.map((shift) => {
                  const duration = calculateDurationHours(
                    shift.startTime,
                    shift.endTime
                  );
                  const usedCount = shiftUsageCount.get(shift.id) || 0;

                  return (
                    <div
                      key={shift.id}
                      className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/40 space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <input
                          type="text"
                          value={shift.name}
                          onChange={(e) =>
                            handleUpdateShiftField(shift.id, 'name', e.target.value)
                          }
                          maxLength={40}
                          aria-label="Nama shift"
                          className="flex-1 min-w-0 px-2.5 py-1.5 text-sm font-semibold bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                        />
                        <button
                          type="button"
                          onClick={() => handleRemoveShift(shift.id)}
                          disabled={shifts.length <= 1}
                          aria-label={`Hapus ${shift.name}`}
                          className="p-2 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md disabled:opacity-30 cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="grid grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-500 mb-1">
                            Jam Masuk
                          </label>
                          <input
                            type="time"
                            value={shift.startTime}
                            onChange={(e) =>
                              handleUpdateShiftField(
                                shift.id,
                                'startTime',
                                e.target.value
                              )
                            }
                            className="w-full px-2.5 py-1.5 text-sm font-mono bg-white border border-slate-200 rounded-md"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-500 mb-1">
                            Jam Pulang
                          </label>
                          <input
                            type="time"
                            value={shift.endTime}
                            onChange={(e) =>
                              handleUpdateShiftField(
                                shift.id,
                                'endTime',
                                e.target.value
                              )
                            }
                            className="w-full px-2.5 py-1.5 text-sm font-mono bg-white border border-slate-200 rounded-md"
                          />
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/70 text-xs">
                        <div className="font-mono text-slate-600 tabular-nums">
                          {duration} jam · {usedCount} staf
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span className="text-[11px] text-slate-500">Tol.</span>
                          <input
                            type="number"
                            min={0}
                            max={120}
                            value={shift.lateToleranceMinutes}
                            onChange={(e) =>
                              handleUpdateShiftField(
                                shift.id,
                                'lateToleranceMinutes',
                                Math.max(0, Math.min(120, Number(e.target.value) || 0))
                              )
                            }
                            className="w-16 px-2 py-1 text-xs font-mono text-right bg-white border border-slate-200 rounded-md"
                          />
                          <span className="text-[11px] text-slate-500">mnt</span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="hidden md:block overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                      <th className="py-2.5 px-3">Nama Shift</th>
                      <th className="py-2.5 px-3">Jam Masuk</th>
                      <th className="py-2.5 px-3">Jam Pulang</th>
                      <th className="py-2.5 px-3 text-right">Durasi</th>
                      <th className="py-2.5 px-3 text-right">Toleransi (mnt)</th>
                      <th className="py-2.5 px-3 text-right">Karyawan</th>
                      <th className="py-2.5 px-3 text-right">Hapus</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {shifts.map((shift) => {
                      const duration = calculateDurationHours(
                        shift.startTime,
                        shift.endTime
                      );
                      const usedCount = shiftUsageCount.get(shift.id) || 0;

                      return (
                        <tr key={shift.id} className="hover:bg-slate-50/60">
                          <td className="py-2.5 px-3">
                            <input
                              type="text"
                              value={shift.name}
                              onChange={(e) =>
                                handleUpdateShiftField(shift.id, 'name', e.target.value)
                              }
                              maxLength={40}
                              className="w-full min-w-[130px] px-2.5 py-1.5 text-sm font-medium border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                            />
                          </td>
                          <td className="py-2.5 px-3">
                            <input
                              type="time"
                              value={shift.startTime}
                              onChange={(e) =>
                                handleUpdateShiftField(
                                  shift.id,
                                  'startTime',
                                  e.target.value
                                )
                              }
                              className="px-2.5 py-1.5 text-sm font-mono border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                            />
                          </td>
                          <td className="py-2.5 px-3">
                            <input
                              type="time"
                              value={shift.endTime}
                              onChange={(e) =>
                                handleUpdateShiftField(
                                  shift.id,
                                  'endTime',
                                  e.target.value
                                )
                              }
                              className="px-2.5 py-1.5 text-sm font-mono border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                            />
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                            {duration} jam
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <input
                              type="number"
                              min={0}
                              max={120}
                              value={shift.lateToleranceMinutes}
                              onChange={(e) =>
                                handleUpdateShiftField(
                                  shift.id,
                                  'lateToleranceMinutes',
                                  Math.max(0, Math.min(120, Number(e.target.value) || 0))
                                )
                              }
                              className="w-20 px-2 py-1.5 text-sm font-mono text-right border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                            />
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                            {usedCount} staf
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <button
                              type="button"
                              onClick={() => handleRemoveShift(shift.id)}
                              disabled={shifts.length <= 1}
                              aria-label={`Hapus ${shift.name}`}
                              className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md disabled:opacity-30 cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-2 gap-3.5">
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl flex flex-col justify-between gap-3">
                  <div>
                    <label
                      htmlFor="late-deduction-rate"
                      className="block text-xs font-semibold text-slate-900"
                    >
                      Tarif Default Potongan Gaji Keterlambatan (Rp / Menit)
                    </label>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Digunakan otomatis saat Admin memilih penyelesaian keterlambatan melalui Potongan Gaji (tetap dapat diubah manual per transaksi).
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-mono text-slate-500">Rp</span>
                    <input
                      id="late-deduction-rate"
                      type="number"
                      min={0}
                      step={500}
                      value={lateDeductionPerMinute}
                      onChange={(e) =>
                        setLateDeductionPerMinute(Math.max(0, Number(e.target.value) || 0))
                      }
                      className="w-36 px-3 py-1.5 text-sm font-mono text-right bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                    />
                    <span className="text-xs text-slate-500">/ menit</span>
                  </div>
                </div>

                <div className="p-4 bg-emerald-50/50 border border-emerald-200/90 rounded-xl flex flex-col justify-between gap-3">
                  <div>
                    <label
                      htmlFor="meal-allowance-rate"
                      className="block text-xs font-semibold text-slate-900"
                    >
                      Tarif Uang Makan Karyawan (Rp / Hari Hadir)
                    </label>
                    <p className="text-[11px] text-slate-600 mt-0.5">
                      Dihitung otomatis pada cetak Matriks Daftar Hadir &amp; ekspor Excel untuk rekapan uang makan 1 bulan berdasarkan jumlah hari hadir (H).
                    </p>
                  </div>
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-mono text-slate-600">Rp</span>
                        <input
                          id="meal-allowance-rate"
                          type="number"
                          min={0}
                          step={1000}
                          value={mealAllowancePerDay}
                          onChange={(e) =>
                            setMealAllowancePerDay(
                              Math.max(0, Math.round(Number(e.target.value) || 0))
                            )
                          }
                          className="w-36 px-3 py-1.5 text-sm font-mono text-right bg-white border border-emerald-300 rounded-md focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
                        />
                        <span className="text-xs text-slate-600">/ hari</span>
                      </div>
                      <span className="text-[11px] font-mono font-semibold text-emerald-800 bg-white border border-emerald-200 px-2 py-1 rounded-md tabular-nums">
                        Rp {mealAllowancePerDay.toLocaleString('id-ID')} / hari
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {[10000, 15000, 20000, 25000].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => {
                            setMealAllowancePerDay(preset);
                            setShiftNotice(null);
                          }}
                          className={`px-2 py-0.5 text-[10.5px] font-mono font-semibold rounded border transition-colors cursor-pointer ${
                            mealAllowancePerDay === preset
                              ? 'bg-emerald-700 text-white border-emerald-700'
                              : 'bg-white text-slate-700 border-slate-200 hover:border-emerald-400'
                          }`}
                        >
                          Rp {preset.toLocaleString('id-ID')}
                        </button>
                      ))}
                    </div>
                    <p className="text-[11px] text-slate-600 leading-relaxed">
                      Karyawan yang mendapat <strong className="text-rose-700">SP-1 / SP-2 / SP-3</strong> pada bulan berjalan otomatis mendapat pengurangan <strong>50% uang makan harian</strong>.
                    </p>
                  </div>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-2">
                <p className="text-xs text-slate-600">
                  Karyawan tidak memiliki shift default; seluruh penjadwalan mengikuti menu{' '}
                  <strong className="text-slate-800">Jadwal Shift</strong>.
                </p>

                <button
                  type="submit"
                  disabled={savingShifts}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{savingShifts ? 'Menyimpan...' : 'Simpan Pengaturan Shift'}</span>
                </button>
              </div>
            </form>
          </section>
        )}

        {/* KELOMPOK 2: IDENTITAS PERUSAHAAN & FORMAT LAPORAN */}
        {showIdentitas && (
          <section className="surface-3d rounded-2xl overflow-hidden">
            <div className="px-4 sm:px-6 py-4 bg-slate-50/70 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="icon-cube-3d w-10 h-10 rounded-xl bg-gradient-to-br from-amber-500 to-orange-600 flex items-center justify-center text-white shrink-0">
                  <Building2 className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-900">
                    2. Identitas Perusahaan &amp; Header Matriks Excel
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Teks ini ditampilkan pada kotak header kuning di halaman Matriks Daftar Hadir dan file ekspor Excel (.xlsx).
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveGroup('profil-perusahaan')}
                className="btn-3d-secondary inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-blue-700 rounded-xl whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Landmark className="w-3.5 h-3.5" />
                <span>Kelola Profil Lengkap</span>
              </button>
            </div>

            <form onSubmit={handleSaveIdentity} className="p-4 sm:p-6 space-y-4">
              {identityNotice && (
                <div
                  className={`p-3 rounded-lg border text-xs flex items-center gap-2 ${
                    identityNotice.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-red-50 border-red-200 text-red-800'
                  }`}
                >
                  {identityNotice.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                  )}
                  <span>{identityNotice.text}</span>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-center">
                <div className="md:col-span-8 grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      Nama Perusahaan / Unit
                    </label>
                    <input
                      type="text"
                      value={companyName}
                      onChange={(e) => setCompanyName(e.target.value)}
                      maxLength={60}
                      placeholder="KARYAPRESENSI"
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      Subjudul / Divisi HR
                    </label>
                    <input
                      type="text"
                      value={companySubtitle}
                      onChange={(e) => setCompanySubtitle(e.target.value)}
                      maxLength={60}
                      placeholder="HRIS PERUSAHAAN"
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                    />
                  </div>
                </div>

                {/* Live Mini Preview of Excel Brand Block */}
                <div className="md:col-span-4">
                  <div className="text-[11px] font-medium text-slate-500 mb-1">
                    Pratinjau Header Matriks:
                  </div>
                  <div className="bg-[#FFC000] border border-slate-400 px-3 py-3 text-center">
                    <div className="font-display font-bold text-xs text-slate-950 uppercase truncate">
                      {companyName || 'KARYAPRESENSI'}
                    </div>
                    <div className="text-[10px] font-bold text-slate-900 uppercase truncate mt-0.5">
                      {companySubtitle || 'HRIS PERUSAHAAN'}
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex justify-end pt-2 border-t border-slate-100">
                <button
                  type="submit"
                  disabled={savingIdentity}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 transition-colors cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{savingIdentity ? 'Menyimpan...' : 'Simpan Identitas'}</span>
                </button>
              </div>
            </form>
          </section>
        )}

        {/* RINGKASAN PROFIL PERUSAHAAN (SAAT 'SEMUA PENGATURAN') */}
        {showProfilLauncherInAll && (
          <section className="surface-3d rounded-2xl overflow-hidden">
            <div className="px-4 sm:px-6 py-4 bg-slate-50/70 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="icon-cube-3d w-10 h-10 rounded-xl bg-gradient-to-br from-sky-500 to-blue-700 flex items-center justify-center text-white shrink-0">
                  <Landmark className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-900">
                    Profil Perusahaan, SIPA/NIB &amp; Lokasi Cabang
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Kelola logo resmi, badan hukum, nomor SIPA &amp; NIB, alamat pusat, pimpinan, visi-misi, serta daftar kantor cabang perusahaan.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  isCompanyProfileLocked
                    ? onRequestFeatureUnlock?.('profil-perusahaan')
                    : setActiveGroup('profil-perusahaan')
                }
                className={`inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl whitespace-nowrap shrink-0 cursor-pointer ${
                  isCompanyProfileLocked
                    ? 'bg-amber-600 hover:bg-amber-700 text-white'
                    : 'btn-3d-primary text-white bg-gradient-to-b from-blue-600 to-blue-700 hover:from-blue-500 hover:to-blue-600'
                }`}
              >
                {isCompanyProfileLocked ? (
                  <Lock className="w-3.5 h-3.5" />
                ) : (
                  <Landmark className="w-3.5 h-3.5" />
                )}
                <span>
                  {isCompanyProfileLocked
                    ? 'Buka Profil Perusahaan (Terkunci)'
                    : 'Buka & Edit Profil Perusahaan'}
                </span>
              </button>
            </div>
            {isCompanyProfileLocked ? (
              renderLockedSectionBody(
                'profil-perusahaan',
                'Profil & Legalitas Perusahaan',
                'Akses profil resmi perusahaan, dokumen SIPA/NIB, struktur pimpinan, dan daftar lokasi cabang sedang dikunci.'
              )
            ) : (
              <div className="p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-[11px] text-slate-500">Badan Hukum / Legal</div>
                  <div className="font-semibold text-slate-900 truncate mt-0.5">
                    {settings.companyProfile?.legalName || settings.companyName || 'PT KaryaPresensi Nusantara'}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-[11px] text-slate-500">SIPA &amp; NIB</div>
                  <div className="font-mono font-semibold text-slate-900 truncate mt-0.5">
                    {settings.companyProfile?.sipa
                      ? `SIPA: ${settings.companyProfile.sipa}`
                      : settings.companyProfile?.nib
                      ? `NIB: ${settings.companyProfile.nib}`
                      : 'Belum diisi'}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-[11px] text-slate-500">Cabang Terdaftar</div>
                  <div className="font-mono font-semibold text-slate-900 mt-0.5">
                    {settings.companyProfile?.branches?.length ?? 0} Lokasi Cabang
                  </div>
                </div>
              </div>
            )}
          </section>
        )}

        {/* PROFIL PERUSAHAAN LENGKAP (DI DALAM PENGATURAN) */}
        {showProfilPerusahaan &&
          (isCompanyProfileLocked ? (
            <section className="surface-3d rounded-2xl overflow-hidden">
              <div className="px-4 sm:px-6 py-4 bg-slate-50/70 border-b border-slate-200 flex items-start gap-3">
                <div className="icon-cube-3d w-10 h-10 rounded-xl bg-gradient-to-br from-sky-500 to-blue-700 flex items-center justify-center text-white shrink-0">
                  <Landmark className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-900">
                    Profil Perusahaan, SIPA/NIB &amp; Lokasi Cabang
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Kelola logo resmi, badan hukum, nomor SIPA &amp; NIB, alamat pusat, pimpinan, serta daftar kantor cabang perusahaan.
                  </p>
                </div>
              </div>
              {renderLockedSectionBody(
                'profil-perusahaan',
                'Profil & Legalitas Perusahaan',
                'Halaman Profil Perusahaan, dokumen legalitas NIB/SIPA, dan daftar cabang sedang dikunci oleh Developer. Masukkan Kode Aktivasi untuk membuka.'
              )}
            </section>
          ) : (
            <CompanyProfileView
              employees={employees}
              settings={settings}
              loading={false}
              onRefresh={onRefresh}
              onNavigate={onNavigate ?? (() => {})}
              isAdminMode={attendanceAccessActive}
              isAttendanceAdmin={attendanceAccessActive}
              onRequestAttendanceAdmin={() => onOpenAdminModeModal?.('attendance')}
              onOpenShiftSettings={() => setActiveGroup('shift')}
            />
          ))}

        {/* KELOMPOK 2B: PENGATURAN 2 AKUN KEUANGAN TERPISAH */}
        {showKeuanganAkun && (
          <section className="surface-3d rounded-2xl overflow-hidden">
            <div className="px-4 sm:px-6 py-4 bg-slate-50/70 border-b border-slate-200 flex items-start gap-3">
              <div className="icon-cube-3d w-10 h-10 rounded-xl bg-gradient-to-br from-emerald-500 to-teal-700 flex items-center justify-center text-white shrink-0">
                <Wallet className="w-4 h-4" />
              </div>
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900">
                  Pengaturan Akun Keuangan Perusahaan (Akun 1 &amp; Akun 2)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Atur dua buku kas/keuangan dengan fitur identik namun data rekening, kategori, dan transaksi terpisah total satu sama lain.
                </p>
              </div>
            </div>

            <form onSubmit={handleSaveFinanceWorkspaces} className="p-4 sm:p-6 space-y-4">
              {finWsNotice && (
                <div
                  className={`p-3 rounded-lg border text-xs flex items-center gap-2 ${
                    finWsNotice.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-red-50 border-red-200 text-red-800'
                  }`}
                >
                  {finWsNotice.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                  )}
                  <span>{finWsNotice.text}</span>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {financeWorkspaces.map((ws) => {
                  const isSecond = ws.id === 'akun_2';
                  return (
                    <div
                      key={ws.id}
                      className={`p-4 rounded-xl border space-y-3 ${
                        ws.enabled
                          ? 'bg-white border-slate-200'
                          : 'bg-slate-50/80 border-slate-200 opacity-85'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
                        <div className="flex items-center gap-2">
                          <span
                            className={`px-2 py-0.5 text-[10.5px] font-bold rounded border ${
                              isSecond
                                ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                                : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            }`}
                          >
                            {isSecond ? 'AKUN 2' : 'AKUN 1'}
                          </span>
                          <span className="text-xs font-bold text-slate-900">
                            {isSecond ? 'Buku Keuangan Kedua' : 'Buku Keuangan Utama'}
                          </span>
                        </div>

                        {isSecond ? (
                          <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={ws.enabled}
                              onChange={(e) =>
                                handleUpdateFinanceWorkspaceField(
                                  'akun_2',
                                  'enabled',
                                  e.target.checked
                                )
                              }
                              className="rounded border-slate-300 text-indigo-700 focus:ring-indigo-600"
                            />
                            <span>{ws.enabled ? 'Aktif' : 'Nonaktif'}</span>
                          </label>
                        ) : (
                          <span className="px-2 py-0.5 text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 rounded">
                            Selalu Aktif
                          </span>
                        )}
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Nama Tampilan Akun
                        </label>
                        <input
                          type="text"
                          value={ws.name}
                          onChange={(e) =>
                            handleUpdateFinanceWorkspaceField(ws.id, 'name', e.target.value)
                          }
                          maxLength={40}
                          placeholder={
                            isSecond ? 'Akun Keuangan 2' : 'Akun Keuangan 1'
                          }
                          className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Subjudul / Deskripsi Unit
                        </label>
                        <input
                          type="text"
                          value={ws.subtitle}
                          onChange={(e) =>
                            handleUpdateFinanceWorkspaceField(
                              ws.id,
                              'subtitle',
                              e.target.value
                            )
                          }
                          maxLength={80}
                          placeholder="Contoh: Operasional Cabang / Kas Proyek"
                          className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Tema Warna Identitas
                        </label>
                        <select
                          value={ws.colorTheme}
                          onChange={(e) =>
                            handleUpdateFinanceWorkspaceField(
                              ws.id,
                              'colorTheme',
                              e.target.value as FinanceWorkspaceColorTheme
                            )
                          }
                          className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                        >
                          <option value="emerald">Emerald (Hijau Korporat)</option>
                          <option value="indigo">Indigo (Biru Nila)</option>
                          <option value="blue">Blue (Biru Utama)</option>
                          <option value="amber">Amber (Emas Hangat)</option>
                        </select>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-2 border-t border-slate-100">
                <p className="text-[11.5px] text-slate-500">
                  Masing-masing akun memiliki PIN akses terpisah yang dapat diubah pada bagian <strong>Keamanan &amp; PIN Admin</strong>.
                </p>
                <button
                  type="submit"
                  disabled={savingFinWs}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{savingFinWs ? 'Menyimpan...' : 'Simpan Pengaturan Akun Keuangan'}</span>
                </button>
              </div>
            </form>
          </section>
        )}

        {/* KELOMPOK 3: PENGATURAN WARNA MATRIKS */}
        {showWarnaMatriks && (
          <section className="surface-3d rounded-2xl overflow-hidden">
            <div className="px-4 sm:px-6 py-4 bg-slate-50/70 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="icon-cube-3d w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-500 to-violet-700 flex items-center justify-center text-white shrink-0">
                  <Palette className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-900">
                    3. Pengaturan Warna Matriks Daftar Hadir
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Sesuaikan warna sel status kehadiran (H, I, S, A, L) serta warna header tabel Matriks, tampilan cetak, dan ekspor Excel.
                  </p>
                </div>
              </div>

              {!isMatrixColorsLocked && (
                <button
                  type="button"
                  onClick={handleResetMatrixColors}
                  className="btn-3d-secondary inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 rounded-xl whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset Default</span>
                </button>
              )}
            </div>

            {isMatrixColorsLocked ? (
              renderLockedSectionBody(
                'matriks-warna',
                'Kustomisasi Warna Status Matriks',
                'Pengaturan warna status H/T/P/IT/S/I/A/L dan header Matriks Daftar Hadir sedang dikunci. Gunakan Kode Aktivasi untuk membuka fitur ini.'
              )
            ) : (
            <form onSubmit={handleSaveMatrixColors} className="p-4 sm:p-6 space-y-5">
              {matrixColorsNotice && (
                <div
                  className={`p-3 rounded-lg border text-xs flex items-center gap-2 ${
                    matrixColorsNotice.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-red-50 border-red-200 text-red-800'
                  }`}
                >
                  {matrixColorsNotice.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                  )}
                  <span>{matrixColorsNotice.text}</span>
                </div>
              )}

              {/* Quick Theme Presets */}
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                  <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                  <span>Tema Cepat</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {matrixColorPresets.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => {
                        setMatrixColors(normalizeMatrixColors(preset.colors));
                        setMatrixColorsNotice(null);
                      }}
                      className="p-2.5 rounded-lg border border-slate-200 bg-slate-50/70 hover:bg-white hover:border-blue-400 transition-colors text-left cursor-pointer"
                    >
                      <div className="text-[11px] font-semibold text-slate-800 truncate mb-1.5">
                        {preset.name}
                      </div>
                      <div className="flex items-center gap-1">
                        {(
                          [
                            { code: 'H', pair: preset.colors.hadir },
                            { code: 'I', pair: preset.colors.izin },
                            { code: 'S', pair: preset.colors.sakit },
                            { code: 'A', pair: preset.colors.alpha },
                            { code: 'L', pair: preset.colors.libur },
                          ] as const
                        ).map((sw) => (
                          <span
                            key={sw.code}
                            style={{ backgroundColor: sw.pair.bg, color: sw.pair.text }}
                            className="w-5 h-5 rounded text-[10px] font-mono font-bold inline-flex items-center justify-center border border-slate-300/80"
                          >
                            {sw.code}
                          </span>
                        ))}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Status Cell Colors */}
              <div className="space-y-2.5">
                <div className="text-xs font-semibold text-slate-800">
                  Warna Sel Status Kehadiran
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                  {(
                    [
                      { key: 'hadir', label: 'Hadir Tepat', sample: 'H' },
                      { key: 'terlambat', label: 'Terlambat', sample: 'H' },
                      { key: 'izinTerlambat', label: 'Izin Telat', sample: 'H' },
                      { key: 'pulangCepat', label: 'Pulang Cepat', sample: 'H' },
                      { key: 'izin', label: 'Izin', sample: 'I' },
                      { key: 'sakit', label: 'Sakit', sample: 'S' },
                      { key: 'alpha', label: 'Alpha', sample: 'A' },
                      { key: 'libur', label: 'Libur Karyawan', sample: 'L' },
                    ] as { key: keyof MatrixColorSettings; label: string; sample: string }[]
                  ).map((item) => {
                    const pair = matrixColors[item.key];
                    return (
                      <div
                        key={item.key}
                        className="p-3 rounded-lg border border-slate-200 bg-slate-50/50 space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-800">
                            {item.label}
                          </span>
                          <span
                            style={{ backgroundColor: pair.bg, color: pair.text }}
                            className="w-7 h-7 rounded border border-slate-400 font-mono font-bold text-xs inline-flex items-center justify-center shrink-0"
                          >
                            {item.sample}
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <label className="flex items-center justify-between gap-1.5 px-2 py-1.5 bg-white border border-slate-200 rounded-md cursor-pointer">
                            <span className="text-[11px] text-slate-600">Latar</span>
                            <div className="flex items-center gap-1.5">
                              <span className="text-[10px] font-mono text-slate-500 uppercase">
                                {pair.bg}
                              </span>
                              <input
                                type="color"
                                value={pair.bg}
                                onChange={(e) =>
                                  handleUpdateMatrixColor(item.key, 'bg', e.target.value, true)
                                }
                                aria-label={`Warna latar ${item.label}`}
                                className="w-6 h-6 p-0 border-0 rounded cursor-pointer bg-transparent"
                              />
                            </div>
                          </label>
                          <label className="flex items-center justify-between gap-1.5 px-2 py-1.5 bg-white border border-slate-200 rounded-md cursor-pointer">
                            <span className="text-[11px] text-slate-600">Teks</span>
                            <div className="flex items-center gap-1.5">
                              <span className="text-[10px] font-mono text-slate-500 uppercase">
                                {pair.text}
                              </span>
                              <input
                                type="color"
                                value={pair.text}
                                onChange={(e) =>
                                  handleUpdateMatrixColor(item.key, 'text', e.target.value)
                                }
                                aria-label={`Warna teks ${item.label}`}
                                className="w-6 h-6 p-0 border-0 rounded cursor-pointer bg-transparent"
                              />
                            </div>
                          </label>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Header Colors */}
              <div className="space-y-2.5">
                <div className="text-xs font-semibold text-slate-800">
                  Warna Header &amp; Struktur Tabel Matriks
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {(
                    [
                      { key: 'brandHeader', label: 'Kotak Brand Perusahaan', sample: 'PT' },
                      { key: 'groupHeader', label: 'Header Judul & Hari', sample: 'HDR' },
                      { key: 'tableHeader', label: 'Header Kolom & Ringkasan', sample: 'ID' },
                    ] as { key: keyof MatrixColorSettings; label: string; sample: string }[]
                  ).map((item) => {
                    const pair = matrixColors[item.key];
                    return (
                      <div
                        key={item.key}
                        className="p-3 rounded-lg border border-slate-200 bg-slate-50/50 space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-800 truncate">
                            {item.label}
                          </span>
                          <span
                            style={{ backgroundColor: pair.bg, color: pair.text }}
                            className="px-2 h-6 rounded border border-slate-400 font-mono font-bold text-[10px] inline-flex items-center justify-center shrink-0"
                          >
                            {item.sample}
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <label className="flex items-center justify-between gap-1 px-2 py-1.5 bg-white border border-slate-200 rounded-md cursor-pointer">
                            <span className="text-[11px] text-slate-600">Latar</span>
                            <div className="flex items-center gap-1">
                              <span className="text-[10px] font-mono text-slate-500 uppercase">
                                {pair.bg}
                              </span>
                              <input
                                type="color"
                                value={pair.bg}
                                onChange={(e) =>
                                  handleUpdateMatrixColor(item.key, 'bg', e.target.value, true)
                                }
                                aria-label={`Warna latar ${item.label}`}
                                className="w-6 h-6 p-0 border-0 rounded cursor-pointer bg-transparent"
                              />
                            </div>
                          </label>
                          <label className="flex items-center justify-between gap-1 px-2 py-1.5 bg-white border border-slate-200 rounded-md cursor-pointer">
                            <span className="text-[11px] text-slate-600">Teks</span>
                            <div className="flex items-center gap-1">
                              <span className="text-[10px] font-mono text-slate-500 uppercase">
                                {pair.text}
                              </span>
                              <input
                                type="color"
                                value={pair.text}
                                onChange={(e) =>
                                  handleUpdateMatrixColor(item.key, 'text', e.target.value)
                                }
                                aria-label={`Warna teks ${item.label}`}
                                className="w-6 h-6 p-0 border-0 rounded cursor-pointer bg-transparent"
                              />
                            </div>
                          </label>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Live Mini Matrix Preview */}
              <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2.5">
                <div className="text-[11px] font-semibold text-slate-600">
                  Pratinjau Langsung Matriks:
                </div>
                <div className="overflow-x-auto">
                  <div className="min-w-[520px] flex gap-2 items-stretch">
                    <div className="w-36 shrink-0 border border-slate-400 bg-white uppercase text-[10px]">
                      <div
                        style={{
                          backgroundColor: matrixColors.brandHeader.bg,
                          color: matrixColors.brandHeader.text,
                        }}
                        className="border-b border-slate-400 px-2 py-2 text-center font-bold truncate"
                      >
                        {companyName || 'KARYAPRESENSI'}
                      </div>
                      <div
                        style={{
                          backgroundColor: matrixColors.groupHeader.bg,
                          color: matrixColors.groupHeader.text,
                        }}
                        className="border-b border-slate-400 px-2 py-1 text-center font-bold"
                      >
                        KETERANGAN
                      </div>
                      <div className="p-1.5 space-y-1 text-[9px]">
                        <div className="flex items-center gap-1.5">
                          <span
                            style={{ backgroundColor: matrixColors.hadir.bg, color: matrixColors.hadir.text }}
                            className="w-4 h-4 inline-flex items-center justify-center font-mono font-bold"
                          >
                            H
                          </span>
                          <span>HADIR</span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span
                            style={{ backgroundColor: matrixColors.libur.bg, color: matrixColors.libur.text }}
                            className="w-4 h-4 inline-flex items-center justify-center font-mono font-bold border border-slate-400"
                          >
                            L
                          </span>
                          <span>LIBUR</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex-1">
                      <div
                        style={{
                          backgroundColor: matrixColors.groupHeader.bg,
                          color: matrixColors.groupHeader.text,
                        }}
                        className="border border-b-0 border-slate-400 py-1 px-2 text-center text-[10px] font-bold uppercase"
                      >
                        DAFTAR HADIR KARYAWAN
                      </div>
                      <table className="w-full border-collapse text-[10px] font-mono uppercase">
                        <thead>
                          <tr
                            style={{
                              backgroundColor: matrixColors.tableHeader.bg,
                              color: matrixColors.tableHeader.text,
                            }}
                          >
                            <th className="border border-slate-400 px-2 py-1 text-left font-sans">NAMA</th>
                            <th className="border border-slate-400 px-1 py-1 text-center">01</th>
                            <th className="border border-slate-400 px-1 py-1 text-center">02</th>
                            <th className="border border-slate-400 px-1 py-1 text-center">03</th>
                            <th className="border border-slate-400 px-1 py-1 text-center">04</th>
                            <th className="border border-slate-400 px-1 py-1 text-center">05</th>
                            <th className="border border-slate-400 px-1 py-1 text-center">06</th>
                            <th className="border border-slate-400 px-1 py-1 text-center">07</th>
                          </tr>
                        </thead>
                        <tbody>
                          <tr>
                            <td className="border border-slate-400 bg-white px-2 py-1 font-sans font-semibold text-slate-900">
                              BUDI SANTOSO
                            </td>
                            <td
                              style={{ backgroundColor: matrixColors.hadir.bg, color: matrixColors.hadir.text }}
                              className="border border-slate-400 text-center font-bold py-1"
                            >
                              H
                            </td>
                            <td
                              style={{ backgroundColor: matrixColors.terlambat.bg, color: matrixColors.terlambat.text }}
                              className="border border-slate-400 text-center font-bold py-1"
                            >
                              H
                            </td>
                            <td
                              style={{ backgroundColor: matrixColors.izinTerlambat.bg, color: matrixColors.izinTerlambat.text }}
                              className="border border-slate-400 text-center font-bold py-1"
                            >
                              H
                            </td>
                            <td
                              style={{ backgroundColor: matrixColors.pulangCepat.bg, color: matrixColors.pulangCepat.text }}
                              className="border border-slate-400 text-center font-bold py-1"
                            >
                              H
                            </td>
                            <td
                              style={{ backgroundColor: matrixColors.izin.bg, color: matrixColors.izin.text }}
                              className="border border-slate-400 text-center font-bold py-1"
                            >
                              I
                            </td>
                            <td
                              style={{ backgroundColor: matrixColors.sakit.bg, color: matrixColors.sakit.text }}
                              className="border border-slate-400 text-center font-bold py-1"
                            >
                              S
                            </td>
                            <td
                              style={{ backgroundColor: matrixColors.alpha.bg, color: matrixColors.alpha.text }}
                              className="border border-slate-400 text-center font-bold py-1"
                            >
                              A
                            </td>
                            <td
                              style={{ backgroundColor: matrixColors.libur.bg, color: matrixColors.libur.text }}
                              className="border border-slate-400 text-center font-bold py-1"
                            >
                              L
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                <span className="text-[11px] text-slate-500">
                  Tip: Saat mengubah warna latar, warna teks otomatis menyesuaikan agar tetap jelas terbaca.
                </span>
                <button
                  type="submit"
                  disabled={savingMatrixColors}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 transition-colors cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{savingMatrixColors ? 'Menyimpan...' : 'Simpan Warna Matriks'}</span>
                </button>
              </div>
            </form>
            )}
          </section>
        )}

        {/* KELOMPOK TAMBAHAN: GAYA & UKURAN FONT */}
        {showTampilanFont && (isFontLocked || (onSelectFontStyle && onChangeFontSizePx)) && (
          <section className="surface-3d rounded-2xl overflow-hidden">
            <div className="px-4 sm:px-6 py-4 bg-slate-50/70 border-b border-slate-200 flex items-start gap-3">
              <div className="icon-cube-3d w-10 h-10 rounded-xl bg-gradient-to-br from-blue-600 to-indigo-700 flex items-center justify-center text-white shrink-0">
                <Type className="w-4 h-4" />
              </div>
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900">
                  Gaya &amp; Ukuran Font Aplikasi
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Sesuaikan jenis huruf dan ukuran teks seluruh halaman aplikasi secara langsung.
                </p>
              </div>
            </div>
            {isFontLocked ? (
              renderLockedSectionBody(
                'ganti-font',
                'Kustomisasi Gaya & Ukuran Font',
                'Pengaturan jenis font dan skala ukuran teks seluruh perangkat sedang dikunci oleh Developer. Masukkan Kode Aktivasi untuk membuka.'
              )
            ) : (
              onSelectFontStyle &&
              onChangeFontSizePx && (
                <div className="p-4 sm:p-6">
                  <FontCustomizerPanel
                    fontStyleId={fontStyleId}
                    onSelectFontStyle={onSelectFontStyle}
                    fontSizePx={fontSizePx}
                    onChangeFontSizePx={onChangeFontSizePx}
                  />
                </div>
              )
            )}
          </section>
        )}

        {/* KELOMPOK 4: BACKUP & RESTORE DATA */}
        {showBackup && (
          <section className="surface-3d rounded-2xl overflow-hidden">
            <div className="px-4 sm:px-6 py-4 bg-slate-50/70 border-b border-slate-200 flex items-start gap-3">
              <div className="icon-cube-3d w-10 h-10 rounded-xl bg-gradient-to-br from-emerald-500 to-teal-700 flex items-center justify-center text-white shrink-0">
                <HardDrive className="w-4 h-4" />
              </div>
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900">
                  3. Backup &amp; Restore Data
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Cadangkan seluruh basis data absensi dalam format JSON atau pulihkan kembali dari file cadangan sebelumnya.
                </p>
              </div>
            </div>

            {isBackupResetLocked ? (
              renderLockedSectionBody(
                'pengaturan-backup-reset',
                'Backup JSON & Restore Database',
                'Fitur unduh backup JSON dan pemulihan database sedang dikunci oleh Developer. Aktifkan dengan Kode Aktivasi.'
              )
            ) : (
            <div className="p-4 sm:p-6 space-y-5">
              {backupNotice && (
                <div
                  className={`p-3 rounded-lg border text-xs flex items-center gap-2 ${
                    backupNotice.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-red-50 border-red-200 text-red-800'
                  }`}
                >
                  {backupNotice.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                  )}
                  <span>{backupNotice.text}</span>
                </div>
              )}

              {/* Current DB Summary Strip */}
              <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
                <div className="p-2.5 sm:p-3 bg-slate-50 border border-slate-200 rounded-lg">
                  <div className="text-[11px] text-slate-500 truncate">Karyawan</div>
                  <div className="font-mono text-base sm:text-lg font-bold text-slate-900 tabular-nums mt-0.5">
                    {employees.length}
                  </div>
                </div>
                <div className="p-2.5 sm:p-3 bg-slate-50 border border-slate-200 rounded-lg">
                  <div className="text-[11px] text-slate-500 truncate">Absensi</div>
                  <div className="font-mono text-base sm:text-lg font-bold text-slate-900 tabular-nums mt-0.5">
                    {attendanceRecords.length}
                  </div>
                </div>
                <div className="p-2.5 sm:p-3 bg-slate-50 border border-slate-200 rounded-lg">
                  <div className="text-[11px] text-slate-500 truncate">Shift Aktif</div>
                  <div className="font-mono text-base sm:text-lg font-bold text-slate-900 tabular-nums mt-0.5">
                    {settings.shifts.length}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {/* Left: Backup */}
                <div className="p-4 border border-slate-200 rounded-xl flex flex-col justify-between gap-4">
                  <div>
                    <div className="text-sm font-semibold text-slate-900">
                      Backup Data (.json)
                    </div>
                    <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                      Mengunduh salinan lengkap data karyawan, jadwal libur individu, riwayat catatan absensi, dan pengaturan jam kerja tiap shift ke perangkat Anda.
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={handleDownloadBackup}
                    disabled={backingUp}
                    className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    <span>{backingUp ? 'Menyiapkan File...' : 'Unduh Backup Data (.json)'}</span>
                  </button>
                </div>

                {/* Right: Restore */}
                <div className="p-4 border border-slate-200 rounded-xl flex flex-col justify-between gap-4">
                  <div>
                    <div className="text-sm font-semibold text-slate-900">
                      Restore Data dari Backup
                    </div>
                    <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                      Pilih file cadangan <code className="font-mono text-[11px]">.json</code> untuk memulihkan database. Sistem akan menampilkan pratinjau isi file sebelum menimpa data saat ini.
                    </p>
                  </div>

                  <div className="space-y-3">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".json,application/json"
                      onChange={handleSelectBackupFile}
                      className="block w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border file:border-slate-200 file:text-xs file:font-semibold file:bg-slate-50 file:text-slate-700 hover:file:bg-slate-100 cursor-pointer"
                    />

                    {backupPreview && (
                      <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg space-y-2.5 text-xs">
                        <div className="font-semibold text-amber-950">
                          Pratinjau File: {backupPreview.fileName}
                        </div>
                        <div className="grid grid-cols-3 gap-2 font-mono text-[11px] text-amber-900 tabular-nums">
                          <div>Karyawan: {backupPreview.employeeCount}</div>
                          <div>Absensi: {backupPreview.attendanceCount}</div>
                          <div>Shift: {backupPreview.shiftCount}</div>
                        </div>
                        <div className="text-[11px] text-amber-800">
                          Memulihkan backup akan menggantikan seluruh data aktif saat ini.
                        </div>
                        <div className="flex items-center gap-2 pt-1">
                          <button
                            type="button"
                            disabled={restoring}
                            onClick={handleExecuteRestore}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-amber-700 rounded-md hover:bg-amber-800 disabled:opacity-50 cursor-pointer"
                          >
                            <Upload className="w-3.5 h-3.5" />
                            <span>
                              {restoring ? 'Memulihkan...' : 'Pulihkan Data Sekarang'}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setBackupPreview(null);
                              if (fileInputRef.current) fileInputRef.current.value = '';
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Batal</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
            )}
          </section>
        )}

        {/* KELOMPOK 3B / RESET DATA SISTEM */}
        {showReset && (
          <section className="surface-3d rounded-2xl border-red-200/80 overflow-hidden">
            <div className="px-4 sm:px-6 py-4 bg-red-50/60 border-b border-red-200/80 flex items-start gap-3">
              <div className="icon-cube-3d w-10 h-10 rounded-xl bg-gradient-to-br from-rose-500 to-red-700 flex items-center justify-center text-white shrink-0">
                <ShieldAlert className="w-4 h-4" />
              </div>
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900">
                  4. Reset Data Aplikasi
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  Pilih tingkat pembersihan data sesuai kebutuhan. Reset absensi diverifikasi dengan PIN Admin Absensi, sedangkan reset menyeluruh membutuhkan PIN Admin Keuangan.
                </p>
              </div>
            </div>

            {isBackupResetLocked ? (
              renderLockedSectionBody(
                'pengaturan-backup-reset',
                'Reset Data Sistem',
                'Fitur reset absensi dan reset total aplikasi sedang dikunci oleh Developer. Aktifkan dengan Kode Aktivasi.'
              )
            ) : (
            <div className="p-4 sm:p-6 space-y-4">
              {resetNotice && (
                <div
                  className={`p-3.5 rounded-lg border text-xs flex items-center gap-2 ${
                    resetNotice.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-red-50 border-red-200 text-red-800'
                  }`}
                >
                  {resetNotice.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                  )}
                  <span>{resetNotice.text}</span>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {/* 1. Reset Data Absensi */}
                <div className="p-4 border border-amber-200 bg-amber-50/30 rounded-xl flex flex-col justify-between gap-4">
                  <div className="space-y-2">
                    <div className="inline-flex items-center gap-1.5 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-800 bg-amber-100 border border-amber-200 rounded">
                      <RotateCcw className="w-3 h-3" />
                      <span>Khusus Absensi</span>
                    </div>
                    <h3 className="text-sm font-bold text-slate-900">
                      Reset Data Absensi
                    </h3>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      Menghapus seluruh log kehadiran harian ({attendanceRecords.length} record) dan catatan penyelesaian terlambat ({lateSettlements.length}). Daftar karyawan, jadwal shift/libur, gaji, dan keuangan tetap aman.
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => openResetModal('attendance')}
                    className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-semibold text-amber-950 bg-amber-400 hover:bg-amber-500 rounded-lg transition-colors cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reset Data Absensi</span>
                  </button>
                </div>

                {/* 2. Reset Semua Data Kecuali Nama Karyawan */}
                <div className="p-4 border border-orange-200 bg-orange-50/30 rounded-xl flex flex-col justify-between gap-4">
                  <div className="space-y-2">
                    <div className="inline-flex items-center gap-1.5 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-orange-800 bg-orange-100 border border-orange-200 rounded">
                      <Users className="w-3 h-3" />
                      <span>Simpan Nama Staf</span>
                    </div>
                    <h3 className="text-sm font-bold text-slate-900">
                      Reset Semua Data Kecuali Nama Karyawan
                    </h3>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      Menghapus seluruh absensi, jadwal libur &amp; jadwal shift harian, seluruh data rekap gaji, serta seluruh transaksi keuangan — <strong className="text-slate-900">{employees.length} nama karyawan tetap dipertahankan</strong>.
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => openResetModal('except_employees')}
                    className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-semibold text-white bg-orange-600 hover:bg-orange-700 rounded-lg transition-colors cursor-pointer"
                  >
                    <Users className="w-3.5 h-3.5" />
                    <span>Reset Kecuali Nama Karyawan</span>
                  </button>
                </div>

                {/* 3. Reset All Data */}
                <div className="p-4 border border-red-200 bg-red-50/40 rounded-xl flex flex-col justify-between gap-4">
                  <div className="space-y-2">
                    <div className="inline-flex items-center gap-1.5 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-red-800 bg-red-100 border border-red-200 rounded">
                      <Trash2 className="w-3 h-3" />
                      <span>Reset Total</span>
                    </div>
                    <h3 className="text-sm font-bold text-slate-900">
                      Reset All Data
                    </h3>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      Menghapus seluruh data karyawan, absensi, jadwal, gaji, transaksi keuangan, dan mengembalikan pengaturan ke kondisi awal kosong (0 karyawan, 0 absensi, saldo Rp 0).
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => openResetModal('all')}
                    className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Reset All Data</span>
                  </button>
                </div>
              </div>
            </div>
            )}
          </section>
        )}

        {/* KELOMPOK 4: KEAMANAN & PIN AKSES TERPISAH */}
        {showKeamanan && (
          <section className="surface-3d rounded-2xl overflow-hidden">
            <div className="px-4 sm:px-6 py-4 bg-slate-50/70 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="icon-cube-3d w-10 h-10 rounded-xl bg-gradient-to-br from-slate-700 to-slate-950 text-white flex items-center justify-center shrink-0">
                  <KeyRound className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-900">
                    5. Keamanan &amp; PIN Akses Terpisah
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    PIN Absensi, PIN Keuangan Akun 1, dan PIN Keuangan Akun 2 bersifat rahasia, terpisah secara independen, dan wajib berbeda satu sama lain.
                  </p>
                </div>
              </div>

              {!isSecurityPinLocked && (
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setShowPinFields((prev) => !prev)}
                    className="btn-3d-secondary inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 cursor-pointer"
                  >
                    {showPinFields ? (
                      <>
                        <EyeOff className="w-3.5 h-3.5" />
                        <span>Sembunyikan PIN</span>
                      </>
                    ) : (
                      <>
                        <Eye className="w-3.5 h-3.5" />
                        <span>Tampilkan PIN</span>
                      </>
                    )}
                  </button>
                  {!financeAccessActive && onOpenAdminModeModal && (
                    <button
                      type="button"
                      onClick={() => onOpenAdminModeModal('finance')}
                      className="btn-3d-primary inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white rounded-xl whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>Buka Admin Keuangan</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {isSecurityPinLocked ? (
              renderLockedSectionBody(
                'pengaturan-keamanan-pin',
                'Ubah & Reset PIN Keamanan Admin',
                'Pengaturan perubahan PIN Admin Absensi, Keuangan Akun 1, Keuangan Akun 2, dan Database sedang dikunci. Gunakan Kode Aktivasi untuk membuka.'
              )
            ) : (
            <div className="p-4 sm:p-6 space-y-5">
              {/* Role Status Strip */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      Sesi Admin Absensi &amp; Pengaturan
                    </div>
                    <div className="text-xs font-bold mt-0.5 text-slate-900">
                      {attendanceAccessActive ? 'Aktif — Input & Edit Diizinkan' : 'Terkunci (Mode Biasa)'}
                    </div>
                  </div>
                  <span
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border ${
                      attendanceAccessActive
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-slate-100 text-slate-600 border-slate-200'
                    }`}
                  >
                    {attendanceAccessActive ? 'Terbuka' : 'Terkunci'}
                  </span>
                </div>

                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      Sesi Admin Keuangan &amp; Gaji
                    </div>
                    <div className="text-xs font-bold mt-0.5 text-slate-900">
                      {financeAccessActive ? 'Aktif — Keuangan & Gaji Terbuka' : 'Terkunci'}
                    </div>
                  </div>
                  <span
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border ${
                      financeAccessActive
                        ? 'bg-sky-50 text-sky-700 border-sky-200'
                        : 'bg-slate-100 text-slate-600 border-slate-200'
                    }`}
                  >
                    {financeAccessActive ? 'Terbuka' : 'Terkunci'}
                  </span>
                </div>
              </div>

              {(changePinCooldown.isLocked ||
                changePinCooldown.justUnlocked ||
                (changePinCooldown.remainingAttempts !== null &&
                  changePinCooldown.remainingAttempts < 3)) && (
                <PinLockoutBanner
                  isLocked={changePinCooldown.isLocked}
                  remainingMs={changePinCooldown.remainingMs}
                  remainingSeconds={changePinCooldown.remainingSeconds}
                  remainingAttempts={changePinCooldown.remainingAttempts}
                  errorMessage={null}
                  justUnlocked={changePinCooldown.justUnlocked}
                />
              )}

              {isSuperuser && (
                <div className="p-4 sm:p-5 rounded-xl border border-indigo-200 bg-gradient-to-br from-indigo-50 via-slate-50 to-amber-50/40 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <div className="space-y-1">
                      <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-indigo-900 text-white text-[10px] font-bold uppercase tracking-wider">
                        <ShieldCheck className="w-3 h-3 text-amber-300" />
                        <span>Kontrol Khusus Superuser</span>
                      </div>
                      <h3 className="font-display text-sm font-bold text-slate-900">
                        Reset PIN Kembali ke PIN Default
                      </h3>
                      <p className="text-xs text-slate-600">
                        Khusus akun Superuser: kembalikan PIN Absensi, PIN Admin Keuangan 1, dan PIN Admin Keuangan 2 ke kombinasi default kapan saja.
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {confirmResetPinTarget === 'all' ? (
                        <>
                          <button
                            type="button"
                            disabled={resettingPinTarget !== null}
                            onClick={() => void handleSuperuserResetPinToDefault('all')}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-xl disabled:opacity-50 cursor-pointer"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>
                              {resettingPinTarget === 'all'
                                ? 'Mereset...'
                                : 'Ya, Reset Semua PIN Default'}
                            </span>
                          </button>
                          <button
                            type="button"
                            disabled={resettingPinTarget !== null}
                            onClick={() => setConfirmResetPinTarget(null)}
                            className="inline-flex items-center px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-xl cursor-pointer"
                          >
                            Batal
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          disabled={resettingPinTarget !== null}
                          onClick={() => setConfirmResetPinTarget('all')}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-indigo-900 hover:bg-indigo-950 rounded-xl disabled:opacity-50 cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5 text-amber-300" />
                          <span>Reset Semua PIN ke Default</span>
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                    <div className="px-3 py-2 rounded-lg bg-white border border-indigo-100 flex items-center justify-between gap-2">
                      <span className="text-slate-600 font-medium">PIN Absensi Default</span>
                      <span className="font-mono font-bold text-slate-900 px-2 py-0.5 rounded bg-slate-100">
                        1234
                      </span>
                    </div>
                    <div className="px-3 py-2 rounded-lg bg-white border border-indigo-100 flex items-center justify-between gap-2">
                      <span className="text-slate-600 font-medium">PIN Keuangan 1 Default</span>
                      <span className="font-mono font-bold text-slate-900 px-2 py-0.5 rounded bg-slate-100">
                        123456
                      </span>
                    </div>
                    <div className="px-3 py-2 rounded-lg bg-white border border-indigo-100 flex items-center justify-between gap-2">
                      <span className="text-slate-600 font-medium">PIN Keuangan 2 Default</span>
                      <span className="font-mono font-bold text-slate-900 px-2 py-0.5 rounded bg-slate-100">
                        654321
                      </span>
                    </div>
                  </div>

                  {superPinResetNotice && (
                    <div
                      className={`p-3 rounded-lg border text-xs flex items-center gap-2 ${
                        superPinResetNotice.type === 'success'
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : 'bg-red-50 border-red-200 text-red-800'
                      }`}
                    >
                      {superPinResetNotice.type === 'success' ? (
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                      )}
                      <span>{superPinResetNotice.text}</span>
                    </div>
                  )}
                </div>
              )}

              {/* Three Independent PIN Change Forms */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                {/* Form 1: PIN Absensi & Pengaturan */}
                <form
                  onSubmit={handleChangeAttendancePin}
                  className="p-4 sm:p-5 rounded-xl border border-slate-200 bg-white space-y-4 lg:col-span-2"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-slate-100">
                    <div>
                      <h3 className="font-display text-sm font-bold text-slate-900">
                        PIN Admin Absensi &amp; Pengaturan
                      </h3>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Untuk input/ubah absensi, jadwal shift &amp; libur, SP, profil, dan membuka halaman Pengaturan.
                      </p>
                    </div>
                    {isSuperuser && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        {confirmResetPinTarget === 'attendance' ? (
                          <>
                            <button
                              type="button"
                              disabled={resettingPinTarget !== null}
                              onClick={() => void handleSuperuserResetPinToDefault('attendance')}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg cursor-pointer disabled:opacity-50"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>
                                {resettingPinTarget === 'attendance'
                                  ? 'Mereset...'
                                  : 'Reset ke 1234'}
                              </span>
                            </button>
                            <button
                              type="button"
                              disabled={resettingPinTarget !== null}
                              onClick={() => setConfirmResetPinTarget(null)}
                              className="px-2 py-1.5 text-[11px] font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                            >
                              Batal
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            disabled={resettingPinTarget !== null}
                            onClick={() => setConfirmResetPinTarget('attendance')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-indigo-800 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 rounded-lg cursor-pointer disabled:opacity-50"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Reset Default (1234)</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {attPinNotice && (
                    <div
                      className={`p-3 rounded-lg border text-xs flex items-center gap-2 ${
                        attPinNotice.type === 'success'
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : 'bg-red-50 border-red-200 text-red-800'
                      }`}
                    >
                      {attPinNotice.type === 'success' ? (
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                      )}
                      <span>{attPinNotice.text}</span>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        PIN Absensi Saat Ini
                      </label>
                      <input
                        type={showPinFields ? 'text' : 'password'}
                        inputMode="numeric"
                        autoComplete="off"
                        disabled={changePinCooldown.isLocked || savingAttPin}
                        value={currentAttPin}
                        onChange={(e) => setCurrentAttPin(e.target.value)}
                        placeholder={
                          changePinCooldown.isLocked
                            ? `Tunggu ${changePinCooldown.remainingSeconds} detik...`
                            : 'Masukkan PIN absensi saat ini'
                        }
                        className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        PIN Absensi Baru
                      </label>
                      <input
                        type={showPinFields ? 'text' : 'password'}
                        inputMode="numeric"
                        autoComplete="new-password"
                        disabled={changePinCooldown.isLocked || savingAttPin}
                        value={newAttPin}
                        onChange={(e) => setNewAttPin(e.target.value)}
                        placeholder="Min. 4 karakter"
                        className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Konfirmasi PIN Baru
                      </label>
                      <input
                        type={showPinFields ? 'text' : 'password'}
                        inputMode="numeric"
                        autoComplete="new-password"
                        disabled={changePinCooldown.isLocked || savingAttPin}
                        value={confirmAttPin}
                        onChange={(e) => setConfirmAttPin(e.target.value)}
                        placeholder="Ulangi PIN baru"
                        className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed"
                      />
                    </div>
                  </div>

                  <div className="flex justify-end pt-2 border-t border-slate-100">
                    <button
                      type="submit"
                      disabled={changePinCooldown.isLocked || savingAttPin}
                      className="btn-3d-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-gradient-to-b from-blue-600 to-blue-700 rounded-lg hover:from-blue-500 hover:to-blue-600 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>
                        {changePinCooldown.isLocked
                          ? `Tunggu ${changePinCooldown.remainingSeconds} dtk`
                          : savingAttPin
                            ? 'Menyimpan...'
                            : 'Simpan PIN Absensi'}
                      </span>
                    </button>
                  </div>
                </form>

                {/* Form 2: PIN Keuangan Akun 1 & Rekap Gaji */}
                <form
                  onSubmit={handleChangeFinancePin}
                  className="p-4 sm:p-5 rounded-xl border border-slate-200 bg-white space-y-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-slate-100">
                    <div>
                      <h3 className="font-display text-sm font-bold text-slate-900">
                        PIN Admin {financeWorkspaces.find((w) => w.id === 'akun_1')?.name || 'Keuangan Akun 1'}
                      </h3>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Membuka buku keuangan Akun 1 &amp; Rekap Gaji secara terpisah.
                      </p>
                    </div>
                    {isSuperuser && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        {confirmResetPinTarget === 'finance' ? (
                          <>
                            <button
                              type="button"
                              disabled={resettingPinTarget !== null}
                              onClick={() => void handleSuperuserResetPinToDefault('finance')}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg cursor-pointer disabled:opacity-50"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>
                                {resettingPinTarget === 'finance'
                                  ? 'Mereset...'
                                  : 'Reset ke 123456'}
                              </span>
                            </button>
                            <button
                              type="button"
                              disabled={resettingPinTarget !== null}
                              onClick={() => setConfirmResetPinTarget(null)}
                              className="px-2 py-1.5 text-[11px] font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                            >
                              Batal
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            disabled={resettingPinTarget !== null}
                            onClick={() => setConfirmResetPinTarget('finance')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-indigo-800 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 rounded-lg cursor-pointer disabled:opacity-50"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Reset Default (123456)</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {finPinNotice && (
                    <div
                      className={`p-3 rounded-lg border text-xs flex items-center gap-2 ${
                        finPinNotice.type === 'success'
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : 'bg-red-50 border-red-200 text-red-800'
                      }`}
                    >
                      {finPinNotice.type === 'success' ? (
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                      )}
                      <span>{finPinNotice.text}</span>
                    </div>
                  )}

                  <div className="space-y-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        PIN Keuangan Akun 1 Saat Ini
                      </label>
                      <input
                        type={showPinFields ? 'text' : 'password'}
                        inputMode="numeric"
                        autoComplete="off"
                        disabled={changePinCooldown.isLocked || savingFinPin}
                        value={currentFinPin}
                        onChange={(e) => setCurrentFinPin(e.target.value)}
                        placeholder={
                          changePinCooldown.isLocked
                            ? `Tunggu ${changePinCooldown.remainingSeconds} detik...`
                            : 'Masukkan PIN Akun 1 saat ini'
                        }
                        className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          PIN Baru
                        </label>
                        <input
                          type={showPinFields ? 'text' : 'password'}
                          inputMode="numeric"
                          autoComplete="new-password"
                          disabled={changePinCooldown.isLocked || savingFinPin}
                          value={newFinPin}
                          onChange={(e) => setNewFinPin(e.target.value)}
                          placeholder="Min. 4 karakter"
                          className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Konfirmasi PIN Baru
                        </label>
                        <input
                          type={showPinFields ? 'text' : 'password'}
                          inputMode="numeric"
                          autoComplete="new-password"
                          disabled={changePinCooldown.isLocked || savingFinPin}
                          value={confirmFinPin}
                          onChange={(e) => setConfirmFinPin(e.target.value)}
                          placeholder="Ulangi PIN baru"
                          className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="flex justify-end pt-2 border-t border-slate-100">
                    <button
                      type="submit"
                      disabled={changePinCooldown.isLocked || savingFinPin}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>
                        {changePinCooldown.isLocked
                          ? `Tunggu ${changePinCooldown.remainingSeconds} dtk`
                          : savingFinPin
                            ? 'Menyimpan...'
                            : 'Simpan PIN Akun 1'}
                      </span>
                    </button>
                  </div>
                </form>

                {/* Form 3: PIN Keuangan Akun 2 & Rekap Gaji */}
                <form
                  onSubmit={handleChangeFinance2Pin}
                  className="p-4 sm:p-5 rounded-xl border border-slate-200 bg-white space-y-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-slate-100">
                    <div>
                      <h3 className="font-display text-sm font-bold text-slate-900">
                        PIN Admin {financeWorkspaces.find((w) => w.id === 'akun_2')?.name || 'Keuangan Akun 2'}
                      </h3>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Membuka buku keuangan terpisah Akun 2 &amp; Rekap Gaji.
                      </p>
                    </div>
                    {isSuperuser && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        {confirmResetPinTarget === 'finance_2' ? (
                          <>
                            <button
                              type="button"
                              disabled={resettingPinTarget !== null}
                              onClick={() => void handleSuperuserResetPinToDefault('finance_2')}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg cursor-pointer disabled:opacity-50"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>
                                {resettingPinTarget === 'finance_2'
                                  ? 'Mereset...'
                                  : 'Reset ke 654321'}
                              </span>
                            </button>
                            <button
                              type="button"
                              disabled={resettingPinTarget !== null}
                              onClick={() => setConfirmResetPinTarget(null)}
                              className="px-2 py-1.5 text-[11px] font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                            >
                              Batal
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            disabled={resettingPinTarget !== null}
                            onClick={() => setConfirmResetPinTarget('finance_2')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-indigo-800 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 rounded-lg cursor-pointer disabled:opacity-50"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Reset Default (654321)</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {fin2PinNotice && (
                    <div
                      className={`p-3 rounded-lg border text-xs flex items-center gap-2 ${
                        fin2PinNotice.type === 'success'
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : 'bg-red-50 border-red-200 text-red-800'
                      }`}
                    >
                      {fin2PinNotice.type === 'success' ? (
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                      )}
                      <span>{fin2PinNotice.text}</span>
                    </div>
                  )}

                  <div className="space-y-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        PIN Keuangan Akun 2 Saat Ini
                      </label>
                      <input
                        type={showPinFields ? 'text' : 'password'}
                        inputMode="numeric"
                        autoComplete="off"
                        disabled={changePinCooldown.isLocked || savingFin2Pin}
                        value={currentFin2Pin}
                        onChange={(e) => setCurrentFin2Pin(e.target.value)}
                        placeholder={
                          changePinCooldown.isLocked
                            ? `Tunggu ${changePinCooldown.remainingSeconds} detik...`
                            : 'Masukkan PIN Akun 2 saat ini'
                        }
                        className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          PIN Baru
                        </label>
                        <input
                          type={showPinFields ? 'text' : 'password'}
                          inputMode="numeric"
                          autoComplete="new-password"
                          disabled={changePinCooldown.isLocked || savingFin2Pin}
                          value={newFin2Pin}
                          onChange={(e) => setNewFin2Pin(e.target.value)}
                          placeholder="Min. 4 karakter"
                          className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Konfirmasi PIN Baru
                        </label>
                        <input
                          type={showPinFields ? 'text' : 'password'}
                          inputMode="numeric"
                          autoComplete="new-password"
                          disabled={changePinCooldown.isLocked || savingFin2Pin}
                          value={confirmFin2Pin}
                          onChange={(e) => setConfirmFin2Pin(e.target.value)}
                          placeholder="Ulangi PIN baru"
                          className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="flex justify-end pt-2 border-t border-slate-100">
                    <button
                      type="submit"
                      disabled={changePinCooldown.isLocked || savingFin2Pin}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-700 rounded-lg hover:bg-indigo-800 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>
                        {changePinCooldown.isLocked
                          ? `Tunggu ${changePinCooldown.remainingSeconds} dtk`
                          : savingFin2Pin
                            ? 'Menyimpan...'
                            : 'Simpan PIN Akun 2'}
                      </span>
                    </button>
                  </div>
                </form>
              </div>
            </div>
            )}
          </section>
        )}

        {/* KELOMPOK 6: PERINGATAN MASA AKTIF APLIKASI */}
        {showPeringatanMasaAktif && (
          <section className="surface-3d rounded-2xl overflow-hidden">
            <div className="px-4 sm:px-6 py-4 bg-gradient-to-r from-amber-50/90 via-orange-50/70 to-white border-b border-amber-200/80 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="icon-cube-3d w-10 h-10 rounded-xl bg-gradient-to-br from-amber-500 to-orange-600 text-white flex items-center justify-center shrink-0">
                  <BellRing className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-900">
                    6. Peringatan Masa Aktif Aplikasi (Pop-up)
                  </h2>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Peringatan masa aktif tampil <strong>hanya berbentuk Pop-up</strong>. Atur ambang waktu dan pesan kustom yang muncul sebelum masa aktif berakhir.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {onTestActivePeriodWarning && (
                  <button
                    type="button"
                    onClick={() =>
                      onTestActivePeriodWarning(
                        normalizeActivePeriodWarningSettings(activePeriodWarning)
                      )
                    }
                    className="btn-3d-secondary inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 cursor-pointer"
                  >
                    <FlaskConical className="w-3.5 h-3.5 text-amber-600" />
                    <span>Uji Pop-up Peringatan</span>
                  </button>
                )}
              </div>
            </div>

            <form onSubmit={handleSaveActivePeriodWarning} className="p-4 sm:p-6 space-y-5">
              {/* Ringkasan Status Masa Aktif Saat Ini */}
              <div className="p-4 rounded-xl bg-slate-950 text-white flex flex-col md:flex-row md:items-center md:justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                      liveActiveSummary.tone === 'locked'
                        ? 'bg-rose-500/20 text-rose-300 border border-rose-400/30'
                        : liveActiveSummary.tone === 'voucher'
                          ? 'bg-amber-500/20 text-amber-300 border border-amber-400/30'
                          : 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30'
                    }`}
                  >
                    {liveActiveSummary.tone === 'full' ||
                    liveActiveSummary.tone === 'permanen' ? (
                      <InfinityIcon className="w-5 h-5" />
                    ) : (
                      <Clock className="w-5 h-5" />
                    )}
                  </div>
                  <div className="space-y-0.5">
                    <div className="text-[11px] uppercase tracking-wider font-semibold text-slate-400">
                      Status Masa Aktif Aplikasi Saat Ini
                    </div>
                    <div className="font-mono text-sm font-bold text-amber-300 tabular-nums">
                      {liveActiveSummary.shortLabel}
                    </div>
                    <p className="text-xs text-slate-300">{liveActiveSummary.detailLabel}</p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <span
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border ${
                      liveWarningPreview.triggered
                        ? 'bg-amber-500/20 border-amber-400/40 text-amber-200'
                        : activePeriodWarning.enabled
                          ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-200'
                          : 'bg-slate-800 border-slate-700 text-slate-400'
                    }`}
                  >
                    {liveWarningPreview.triggered
                      ? 'Peringatan Sedang Aktif'
                      : activePeriodWarning.enabled
                        ? 'Siaga Memantau'
                        : 'Peringatan Nonaktif'}
                  </span>
                  <span className="px-2.5 py-1 rounded-lg text-[11px] font-mono bg-slate-900 border border-slate-700 text-slate-200">
                    Ambang: {formatActivePeriodWarningLead(activePeriodWarning.leadUnit, activePeriodWarning.leadValue)}
                  </span>
                  {onOpenBuyActivation && (
                    <button
                      type="button"
                      onClick={onOpenBuyActivation}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <ShoppingBag className="w-3.5 h-3.5 shrink-0" />
                      <span>Beli / Perpanjang Kode</span>
                    </button>
                  )}
                  {onOpenRedeemModal && (
                    <button
                      type="button"
                      onClick={onOpenRedeemModal}
                      className="px-3 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <KeyRound className="w-3.5 h-3.5 shrink-0" />
                      <span>Masukkan Kode</span>
                    </button>
                  )}
                </div>
              </div>

              {warningNotice && (
                <div
                  className={`p-3.5 rounded-lg border text-xs flex items-center gap-2 ${
                    warningNotice.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-red-50 border-red-200 text-red-800'
                  }`}
                >
                  {warningNotice.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                  )}
                  <span>{warningNotice.text}</span>
                </div>
              )}

              {/* Master Toggle */}
              <label className="flex items-start justify-between gap-4 p-4 rounded-xl border border-slate-200 bg-slate-50/70 cursor-pointer hover:border-amber-300 transition-colors">
                <div className="space-y-1">
                  <div className="text-sm font-bold text-slate-900">
                    Aktifkan Pop-up Peringatan Masa Aktif Otomatis
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Sistem akan memantau sisa masa berlaku kode aktivasi secara real-time dan memunculkan <strong>pop-up pengingat</strong> saat mendekati batas waktu yang ditentukan.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={activePeriodWarning.enabled}
                  onChange={(e) => handleUpdateWarningField('enabled', e.target.checked)}
                  className="mt-1 h-5 w-5 rounded border-slate-300 text-amber-600 focus:ring-amber-500 cursor-pointer shrink-0"
                />
              </label>

              {/* Ambang Batas Waktu & Preset */}
              <div className="p-4 rounded-xl border border-slate-200 bg-white space-y-4">
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                    Ambang Batas Waktu Peringatan (Hitung Mundur Sebelum Berakhir)
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Pilih kapan peringatan mulai muncul sebelum masa berlaku voucher berjangka habis (mendukung detik, menit, jam, atau hari).
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="warning-lead-value"
                      className="block text-xs font-semibold text-slate-700 mb-1.5"
                    >
                      Nilai Ambang Batas
                    </label>
                    <input
                      id="warning-lead-value"
                      type="number"
                      min={1}
                      max={
                        activePeriodWarning.leadUnit === 'hari'
                          ? 365
                          : activePeriodWarning.leadUnit === 'jam'
                            ? 720
                            : 3600
                      }
                      value={activePeriodWarning.leadValue}
                      onChange={(e) => {
                        const maxVal =
                          activePeriodWarning.leadUnit === 'hari'
                            ? 365
                            : activePeriodWarning.leadUnit === 'jam'
                              ? 720
                              : 3600;
                        const num = Math.max(
                          1,
                          Math.min(maxVal, Math.round(Number(e.target.value) || 1))
                        );
                        handleUpdateWarningField('leadValue', num);
                      }}
                      className="w-full min-h-[42px] px-3.5 py-2 text-sm font-mono font-bold border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-amber-500/25 focus:border-amber-500"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="warning-lead-unit"
                      className="block text-xs font-semibold text-slate-700 mb-1.5"
                    >
                      Satuan Waktu
                    </label>
                    <select
                      id="warning-lead-unit"
                      value={activePeriodWarning.leadUnit}
                      onChange={(e) =>
                        handleUpdateWarningField(
                          'leadUnit',
                          e.target.value as ActivePeriodWarningLeadUnit
                        )
                      }
                      className="w-full min-h-[42px] px-3.5 py-2 text-sm font-semibold border border-slate-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-amber-500/25 focus:border-amber-500"
                    >
                      <option value="detik">Detik</option>
                      <option value="menit">Menit</option>
                      <option value="jam">Jam</option>
                      <option value="hari">Hari</option>
                    </select>
                  </div>
                </div>

                <div>
                  <div className="text-[11px] font-semibold text-slate-500 mb-2">
                    Preset Cepat:
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {[
                      { label: '15 Detik', value: 15, unit: 'detik' as const },
                      { label: '1 Menit', value: 1, unit: 'menit' as const },
                      { label: '5 Menit', value: 5, unit: 'menit' as const },
                      { label: '1 Jam', value: 1, unit: 'jam' as const },
                      { label: '1 Hari', value: 1, unit: 'hari' as const },
                      { label: '3 Hari', value: 3, unit: 'hari' as const },
                      { label: '7 Hari', value: 7, unit: 'hari' as const },
                    ].map((preset) => {
                      const active =
                        activePeriodWarning.leadValue === preset.value &&
                        activePeriodWarning.leadUnit === preset.unit;
                      return (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() =>
                            handleApplyWarningPreset(preset.value, preset.unit)
                          }
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                            active
                              ? 'bg-amber-500 text-slate-950 border-amber-600 shadow-xs'
                              : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-amber-50 hover:border-amber-300'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Perilaku Pop-up Peringatan */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="flex items-start gap-3 p-3.5 rounded-xl border border-amber-200 bg-amber-50/70">
                  <BellRing className="w-4 h-4 text-amber-700 mt-0.5 shrink-0" />
                  <div className="space-y-0.5">
                    <div className="text-xs font-bold text-amber-950">
                      Bentuk Tampilan: Hanya Pop-up Dialog
                    </div>
                    <p className="text-[11px] text-amber-900/90 leading-relaxed">
                      Peringatan hanya muncul sebagai pop-up modal sekali per sesi saat ambang batas tercapai — tanpa banner atas maupun notifikasi lonceng.
                    </p>
                  </div>
                </div>

                <label className="flex items-start justify-between gap-3 p-3.5 rounded-xl border border-slate-200 bg-slate-50/50 hover:border-amber-300 cursor-pointer transition-colors">
                  <div className="space-y-0.5">
                    <div className="text-xs font-bold text-slate-900">
                      Munculkan Pop-up Saat Fitur Terkunci / Habis
                    </div>
                    <p className="text-[11px] text-slate-600 leading-relaxed">
                      Tetap tampilkan pop-up peringatan bila ada fitur yang dikunci atau masa aktif voucher telah habis.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={activePeriodWarning.warnWhenLockedOrExpired}
                    onChange={(e) =>
                      handleUpdateWarningField('warnWhenLockedOrExpired', e.target.checked)
                    }
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-amber-600 focus:ring-amber-500 cursor-pointer shrink-0"
                  />
                </label>
              </div>

              {/* Pesan Kustom & Kontak Developer (Email & No. WhatsApp) */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="warning-custom-message"
                    className="block text-xs font-semibold text-slate-700 mb-1.5"
                  >
                    Pesan Peringatan Kustom di Pop-up (maks. 260 karakter)
                  </label>
                  <textarea
                    id="warning-custom-message"
                    rows={4}
                    maxLength={260}
                    value={activePeriodWarning.customMessage}
                    onChange={(e) =>
                      handleUpdateWarningField('customMessage', e.target.value)
                    }
                    placeholder="Masa aktif aplikasi akan segera berakhir. Hubungi Develover untuk mendapatkan Kode Aktivasi."
                    className="w-full px-3.5 py-2.5 text-xs sm:text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-amber-500/25 focus:border-amber-500"
                  />
                  <div className="text-[11px] text-slate-500 mt-1">
                    {activePeriodWarning.customMessage.length}/260 karakter
                  </div>
                </div>

                <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900">
                      Kontak Resmi Developer (Hanya Baca)
                    </span>
                    <span className="px-2 py-0.5 rounded bg-slate-200 text-slate-700 text-[10px] font-semibold">
                      Dikelola di Halaman Mandiri Superuser
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600 leading-relaxed">
                    Pengelolaan kunci fitur, voucher aktivasi, harga paket, serta Email &amp; No. WhatsApp Developer berada di halaman terpisah <strong>Kelola Kunci &amp; Kontak</strong> (khusus Superuser).
                  </p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    {resolvedDevContact.whatsapp ? (
                      <a
                        href={buildWhatsAppChatUrl(resolvedDevContact.whatsapp) || '#'}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        <span>WA: {resolvedDevContact.whatsapp}</span>
                      </a>
                    ) : null}
                    {resolvedDevContact.email ? (
                      <a
                        href={`mailto:${resolvedDevContact.email}`}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold"
                      >
                        <Mail className="w-3.5 h-3.5" />
                        <span>{resolvedDevContact.email}</span>
                      </a>
                    ) : null}
                    {!resolvedDevContact.whatsapp && !resolvedDevContact.email && (
                      <span className="text-[11px] text-slate-500 italic">
                        Superuser belum menambahkan Email atau No. WhatsApp Developer.
                      </span>
                    )}
                  </div>
                  {resolvedDevContact.note && (
                    <div className="text-[11px] text-slate-600">{resolvedDevContact.note}</div>
                  )}
                </div>
              </div>

              {/* Pratinjau Visual Pop-up */}
              <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 space-y-2.5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-amber-800 flex items-center gap-1.5">
                  <MessageSquareMore className="w-3.5 h-3.5" />
                  <span>Pratinjau Tampilan Pop-up Peringatan</span>
                </div>
                <div className="p-4 rounded-xl bg-white border border-amber-200 shadow-xs space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-bold text-amber-950">
                      Pop-up Peringatan Masa Aktif (
                      {formatActivePeriodWarningLead(
                        activePeriodWarning.leadUnit,
                        activePeriodWarning.leadValue
                      )}
                      )
                    </div>
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-amber-500 text-slate-950 font-bold text-[11px]">
                      <KeyRound className="w-3.5 h-3.5" />
                      <span>Masukkan Kode Aktivasi</span>
                    </span>
                  </div>
                  <p className="text-xs text-slate-700">
                    {activePeriodWarning.customMessage.trim() ||
                      DEFAULT_ACTIVE_PERIOD_WARNING_SETTINGS.customMessage}
                  </p>
                  <div className="p-2.5 rounded-lg bg-amber-50/70 border border-amber-200 space-y-1.5">
                    <div className="text-[11px] font-bold text-amber-900">
                      Hubungi Develover untuk mendapatkan Kode Aktivasi.
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      {resolvedDevContact.whatsapp ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-100 text-emerald-900 font-semibold">
                          <MessageCircle className="w-3 h-3" />
                          <span>WA: {resolvedDevContact.whatsapp}</span>
                        </span>
                      ) : null}
                      {resolvedDevContact.email ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-100 text-indigo-900 font-semibold">
                          <Mail className="w-3 h-3" />
                          <span>Email: {resolvedDevContact.email}</span>
                        </span>
                      ) : null}
                      {resolvedDevContact.note ? (
                        <span className="text-slate-600">{resolvedDevContact.note}</span>
                      ) : null}
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={handleResetActivePeriodWarning}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Kembalikan Default</span>
                </button>

                <div className="flex flex-wrap items-center gap-2">
                  {onTestActivePeriodWarning && (
                    <button
                      type="button"
                      onClick={() =>
                        onTestActivePeriodWarning(
                          normalizeActivePeriodWarningSettings(activePeriodWarning)
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-amber-950 bg-amber-100 hover:bg-amber-200 border border-amber-300 rounded-lg cursor-pointer"
                    >
                      <FlaskConical className="w-3.5 h-3.5" />
                      <span>Uji Pop-up Peringatan</span>
                    </button>
                  )}

                  <button
                    type="submit"
                    disabled={savingWarning}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 disabled:opacity-50 rounded-lg cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>
                      {savingWarning
                        ? 'Menyimpan...'
                        : 'Simpan Pengaturan Peringatan'}
                    </span>
                  </button>
                </div>
              </div>
            </form>
          </section>
        )}

        {/* KELOMPOK 5: PENGATURAN DATABASE & TABEL (DILINDUNGI PIN) */}
        {showDatabase &&
          (isDatabaseLocked ? (
            <section className="surface-3d rounded-2xl overflow-hidden">
              <div className="px-4 sm:px-6 py-4 bg-slate-50/70 border-b border-slate-200 flex items-start gap-3">
                <div className="icon-cube-3d w-10 h-10 rounded-xl bg-gradient-to-br from-slate-700 to-blue-900 flex items-center justify-center text-white shrink-0">
                  <Database className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-900">
                    6. Pengaturan Database Cloud &amp; Sinkronisasi
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Koneksi Supabase, Firestore, PostgreSQL, inisialisasi tabel, &amp; sinkronisasi lintas perangkat.
                  </p>
                </div>
              </div>
              {renderLockedSectionBody(
                'pengaturan-database',
                'Pengaturan Database & Sinkronisasi Cloud',
                'Konfigurasi database cloud, migrasi tabel, dan sinkronisasi lintas perangkat sedang dikunci. Gunakan Kode Aktivasi untuk membuka akses.'
              )}
            </section>
          ) : (
            <DatabaseSettingsPanel
              employees={employees}
              attendanceRecords={attendanceRecords}
              lateSettlements={lateSettlements}
              settings={settings}
              adminToken={effectiveDatabaseAdminToken}
              isSuperuser={isSuperuser}
              databaseToken={databaseToken}
              onDatabaseTokenChange={setDatabaseToken}
              onRefresh={onRefresh}
            />
          ))}
        </div>
      </div>

      {/* Modal Konfirmasi Reset Data */}
      {resetModalMode && (() => {
        const meta = resetOptionMeta[resetModalMode];
        const headerBg =
          meta.accent === 'red'
            ? 'bg-red-950'
            : meta.accent === 'orange'
            ? 'bg-orange-950'
            : 'bg-slate-950';
        const submitBg =
          meta.accent === 'red'
            ? 'bg-red-600 hover:bg-red-700'
            : meta.accent === 'orange'
            ? 'bg-orange-600 hover:bg-orange-700'
            : 'bg-amber-600 hover:bg-amber-700';

        return (
          <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 no-print">
            <div className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-2xl overflow-hidden max-h-[92dvh] flex flex-col pb-safe">
              <div className={`sm:hidden pt-2.5 pb-1 flex justify-center ${headerBg}`}>
                <div className="w-10 h-1 bg-white/30 rounded-full" />
              </div>
              <div className={`${headerBg} px-5 py-4 text-white flex items-center justify-between gap-3 shrink-0`}>
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-lg bg-white/10 border border-white/20 flex items-center justify-center shrink-0">
                    <ShieldAlert className="w-4 h-4 text-amber-300" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-display text-sm font-bold text-white truncate">
                      Konfirmasi {meta.title}
                    </h3>
                    <p className="text-[11px] text-white/75 truncate">
                      Tindakan ini tidak dapat dibatalkan setelah dijalankan
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={closeResetModal}
                  disabled={resettingData}
                  aria-label="Tutup konfirmasi reset"
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center text-white/75 hover:text-white rounded-lg cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form
                onSubmit={handleConfirmResetData}
                className="p-5 space-y-4 overflow-y-auto"
              >
                <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 space-y-1.5">
                  <div className="text-xs font-bold text-red-900">
                    Data yang akan dihapus / direset:
                  </div>
                  <ul className="text-xs text-red-800 space-y-1 list-disc pl-4">
                    {meta.deletedItems.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>

                <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 space-y-1.5">
                  <div className="text-xs font-bold text-emerald-900">
                    Data yang tetap dipertahankan:
                  </div>
                  <ul className="text-xs text-emerald-800 space-y-1 list-disc pl-4">
                    {meta.preservedItems.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>

                <div className="flex items-center justify-between gap-3 p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <span className="text-[11px] text-slate-600">
                    Disarankan unduh cadangan terlebih dahulu sebelum mereset data.
                  </span>
                  <button
                    type="button"
                    onClick={handleDownloadBackup}
                    disabled={backingUp}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{backingUp ? 'Mengunduh...' : 'Backup JSON'}</span>
                  </button>
                </div>

                <PinLockoutBanner
                  isLocked={resetPinCooldown.isLocked}
                  remainingMs={resetPinCooldown.remainingMs}
                  remainingSeconds={resetPinCooldown.remainingSeconds}
                  remainingAttempts={resetPinCooldown.remainingAttempts}
                  errorMessage={resetModalError}
                  justUnlocked={resetPinCooldown.justUnlocked}
                />

                <div>
                  <label
                    htmlFor="reset-confirm-phrase"
                    className="block text-xs font-semibold text-slate-700 mb-1.5"
                  >
                    Ketik <code className="px-1.5 py-0.5 rounded bg-slate-100 font-mono text-red-700">{meta.confirmPhrase}</code> untuk konfirmasi
                  </label>
                  <input
                    id="reset-confirm-phrase"
                    type="text"
                    autoComplete="off"
                    value={resetConfirmText}
                    onChange={(e) => setResetConfirmText(e.target.value)}
                    placeholder={meta.confirmPhrase}
                    className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono uppercase border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-red-600/20 focus:border-red-600"
                  />
                </div>

                <div>
                  <label
                    htmlFor="reset-admin-pin"
                    className="block text-xs font-semibold text-slate-700 mb-1.5"
                  >
                    {resetModalMode === 'attendance'
                      ? 'Verifikasi PIN Admin Absensi'
                      : 'Verifikasi PIN Admin Keuangan'}
                  </label>
                  <div className="relative">
                    <input
                      ref={resetPinInputRef}
                      id="reset-admin-pin"
                      type={showResetPin ? 'text' : 'password'}
                      inputMode="numeric"
                      autoComplete="off"
                      disabled={resetPinCooldown.isLocked || resettingData}
                      value={resetPinInput}
                      onChange={(e) => setResetPinInput(e.target.value)}
                      placeholder={
                        resetPinCooldown.isLocked
                          ? `Tunggu ${resetPinCooldown.remainingSeconds} detik...`
                          : resetModalMode === 'attendance'
                            ? 'Masukkan PIN Admin Absensi'
                            : 'Masukkan PIN Admin Keuangan'
                      }
                      className="w-full min-h-[44px] pl-3.5 pr-11 py-2 text-sm font-mono border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed"
                    />
                    <button
                      type="button"
                      disabled={resetPinCooldown.isLocked}
                      onClick={() => setShowResetPin((prev) => !prev)}
                      aria-label={showResetPin ? 'Sembunyikan PIN' : 'Tampilkan PIN'}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 min-h-[38px] min-w-[38px] flex items-center justify-center text-slate-400 hover:text-slate-700 disabled:opacity-40 cursor-pointer"
                    >
                      {showResetPin ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={closeResetModal}
                    disabled={resettingData}
                    className="w-full sm:w-auto min-h-[44px] sm:min-h-[40px] px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl sm:rounded-lg cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={resettingData || resetPinCooldown.isLocked}
                    className={`w-full sm:w-auto min-h-[44px] sm:min-h-[40px] px-4 py-2 text-xs font-semibold text-white rounded-xl sm:rounded-lg disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center justify-center gap-1.5 cursor-pointer tabular-nums ${submitBg}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>
                      {resetPinCooldown.isLocked
                        ? `Tunggu ${resetPinCooldown.remainingSeconds} dtk...`
                        : resettingData
                          ? 'Mereset Data...'
                          : `Jalankan ${meta.buttonLabel}`}
                    </span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
