import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Banknote,
  BarChart3,
  Building2,
  CheckCircle2,
  ClipboardList,
  Download,
  FileSpreadsheet,
  FileText,
  FolderCog,
  GitCompareArrows,
  Landmark,
  Layers,
  Lock,
  Pencil,
  Plus,
  Printer,
  Scale,
  Search,
  Tags,
  Trash2,
  TrendingDown,
  TrendingUp,
  Upload,
  Wallet,
  X,
} from 'lucide-react';
import { Tilt3DCard } from './Tilt3DCard';
import {
  AppSettings,
  AttendanceRecord,
  Employee,
  FeatureAccessSnapshot,
  FinanceAccount,
  FinanceAccountKind,
  FinanceCategory,
  FinanceDatabaseState,
  FinanceObosEntry,
  FinanceObosEntryType,
  FinancePaymentMethod,
  FinanceTransaction,
  FinanceTransactionType,
  FinanceTransfer,
  FinanceWorkspaceAccess,
  FinanceWorkspaceId,
  formatIndonesianDate,
  formatIndonesianMonth,
  formatShortDateLabel,
  getCurrentYearMonth,
  getDaysInMonth,
  getTodayDateStr,
  isSubFeatureLocked,
  LateSettlement,
  LockableFeatureKey,
  normalizeFinanceWorkspaces,
  PayrollDatabaseState,
} from '../types';
import {
  AdminModeUnauthorizedError,
  createFinanceAccount,
  createFinanceCategory,
  createFinanceObosEntry,
  createFinanceTransaction,
  createFinanceTransfer,
  deleteFinanceAccount,
  deleteFinanceCategory,
  deleteFinanceObosEntry,
  deleteFinanceTransaction,
  deleteFinanceTransfer,
  downloadFinanceBackupJson,
  fetchFinancePayrollOverview,
  fetchFinanceState,
  payEmployeeKasbonFromFinance,
  payEmployeeSalaryFromFinance,
  restoreFinanceBackup,
  updateFinanceAccount,
  updateFinanceCategory,
  updateFinanceObosEntry,
  updateFinanceTransaction,
} from '../services/financeService';
import { subscribeRealtimeScopes } from '../services/realtimeService';
import { recordClientActivity, recordExportPrintActivity } from '../services/activityLogService';
import {
  calculateEmployeePayroll,
  EmployeePayrollCalculation,
  formatRupiah,
} from '../utils/payrollCalculator';
import { exportFinanceToExcel } from '../utils/excelFinanceExport';
import { exportFinanceToPdf } from '../utils/pdfFinanceExport';

interface FinanceViewProps {
  adminToken: string;
  settings: AppSettings;
  employees?: Employee[];
  attendanceRecords?: AttendanceRecord[];
  lateSettlements?: LateSettlement[];
  financeWorkspaceAccess?: FinanceWorkspaceAccess;
  isSuperuser?: boolean;
  featureAccess?: FeatureAccessSnapshot | null;
  nowTick?: number;
  onRequestFeatureUnlock?: (key: LockableFeatureKey) => void;
  onExitAdminMode: () => void;
}

type MainLedgerTab =
  | 'dashboard'
  | 'per-kategori'
  | 'kronologis'
  | 'perpindahan'
  | 'rekapan-obos'
  | 'selisih';
type ManageModalTab = 'rekening' | 'kategori-pengeluaran' | 'kategori-pendapatan';
type TransferPreset = 'cash-to-bank' | 'bank-to-cash' | 'bank-to-bank';
type ChartGranularity = 'harian' | 'bulanan';
type TxDiffFilter = 'all_diff' | 'only_1' | 'only_2' | 'value_diff' | 'all';

function normalizeCompareKey(value?: string): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function formatSignedRupiah(amount: number): string {
  if (amount < 0) return `-${formatRupiah(Math.abs(amount))}`;
  return formatRupiah(amount);
}

function formatCompactRupiah(amount: number): string {
  const abs = Math.abs(amount);
  const sign = amount < 0 ? '-' : '';
  if (abs >= 1_000_000_000) {
    return `${sign}Rp ${(abs / 1_000_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  }
  if (abs >= 1_000_000) {
    return `${sign}Rp ${(abs / 1_000_000).toFixed(1).replace(/\.0$/, '')}jt`;
  }
  if (abs >= 1_000) {
    return `${sign}Rp ${Math.round(abs / 1_000)}rb`;
  }
  return `${sign}Rp ${abs}`;
}

function buildTrailingYearMonths(anchorMonth: string, count: number): string[] {
  const parts = anchorMonth.split('-').map(Number);
  const baseYear = parts[0] || new Date().getFullYear();
  const baseMonth = parts[1] || new Date().getMonth() + 1;
  const baseIndex = baseYear * 12 + (baseMonth - 1);
  const result: string[] = [];
  for (let offset = count - 1; offset >= 0; offset--) {
    const idx = baseIndex - offset;
    const y = Math.floor(idx / 12);
    const m = (idx % 12) + 1;
    result.push(`${y}-${String(m).padStart(2, '0')}`);
  }
  return result;
}

function formatShortMonthLabel(yearMonth: string): string {
  const parts = yearMonth.split('-').map(Number);
  if (parts.length !== 2 || parts.some(isNaN)) return yearMonth;
  const dt = new Date(parts[0], parts[1] - 1, 1);
  return dt.toLocaleDateString('id-ID', { month: 'short', year: '2-digit' });
}

function formatShortDdMm(dateStr: string): string {
  const parts = dateStr.split('-');
  if (parts.length !== 3) return dateStr;
  return `${Number(parts[2])}/${Number(parts[1])}`;
}

function shiftDateDays(dateStr: string, deltaDays: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return dateStr;
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  const ny = dt.getUTCFullYear();
  const nm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const nd = String(dt.getUTCDate()).padStart(2, '0');
  return `${ny}-${nm}-${nd}`;
}

function enumerateDateRange(startDate: string, endDate: string, maxDays = 93): string[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
    return [];
  }
  const [sy, sm, sd] = startDate.split('-').map(Number);
  const [ey, em, ed] = endDate.split('-').map(Number);
  const cur = new Date(Date.UTC(sy, sm - 1, sd));
  const end = new Date(Date.UTC(ey, em - 1, ed));
  const result: string[] = [];
  while (cur.getTime() <= end.getTime() && result.length < maxDays) {
    const y = cur.getUTCFullYear();
    const m = String(cur.getUTCMonth() + 1).padStart(2, '0');
    const d = String(cur.getUTCDate()).padStart(2, '0');
    result.push(`${y}-${m}-${d}`);
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return result;
}

function enumerateMonthRange(startYm: string, endYm: string, maxMonths = 36): string[] {
  if (!/^\d{4}-\d{2}$/.test(startYm) || !/^\d{4}-\d{2}$/.test(endYm)) {
    return [];
  }
  const [sy, sm] = startYm.split('-').map(Number);
  const [ey, em] = endYm.split('-').map(Number);
  let idx = sy * 12 + (sm - 1);
  const endIdx = ey * 12 + (em - 1);
  const result: string[] = [];
  while (idx <= endIdx && result.length < maxMonths) {
    const y = Math.floor(idx / 12);
    const m = (idx % 12) + 1;
    result.push(`${y}-${String(m).padStart(2, '0')}`);
    idx += 1;
  }
  return result;
}

function isLoanOrKasbonTx(tx: FinanceTransaction): boolean {
  const text = `${tx.categoryId} ${tx.categoryName} ${tx.title} ${tx.notes}`.toLowerCase();
  if (text.includes('kasbon') && text.includes('karyawan') && !/obos|owner/.test(text)) {
    return false;
  }
  return /pinjam|obos|cicil|angsuran|kasbon|piutang|hutang/.test(text);
}

function isInstallmentTx(tx: FinanceTransaction): boolean {
  const text = `${tx.categoryName} ${tx.title} ${tx.notes}`.toLowerCase();
  return /cicil|angsuran|kredit|leasing/.test(text);
}

export const FinanceView: React.FC<FinanceViewProps> = ({
  adminToken,
  settings,
  employees = [],
  attendanceRecords = [],
  lateSettlements = [],
  financeWorkspaceAccess = 'akun_1',
  isSuperuser = false,
  featureAccess = null,
  nowTick,
  onRequestFeatureUnlock,
  onExitAdminMode,
}) => {
  const isFinTxLocked = isSubFeatureLocked(
    'keuangan-transaksi',
    featureAccess,
    isSuperuser,
    nowTick
  );
  const isFinTransferLocked = isSubFeatureLocked(
    'keuangan-transfer',
    featureAccess,
    isSuperuser,
    nowTick
  );
  const isFinObosLocked = isSubFeatureLocked(
    'keuangan-obos',
    featureAccess,
    isSuperuser,
    nowTick
  );
  const isFinAcctCatLocked = isSubFeatureLocked(
    'keuangan-akun-kategori',
    featureAccess,
    isSuperuser,
    nowTick
  );
  const isFinExportLocked = isSubFeatureLocked(
    'keuangan-ekspor',
    featureAccess,
    isSuperuser,
    nowTick
  );

  const wsConfigs = useMemo(
    () => normalizeFinanceWorkspaces(settings.financeWorkspaces),
    [settings.financeWorkspaces]
  );
  const ws1Config = wsConfigs.find((w) => w.id === 'akun_1') ?? wsConfigs[0];
  const ws2Config = wsConfigs.find((w) => w.id === 'akun_2') ?? wsConfigs[1];
  const fin2Enabled = ws2Config ? ws2Config.enabled : true;

  const lockedWorkspace: FinanceWorkspaceId =
    financeWorkspaceAccess === 'akun_2' && fin2Enabled ? 'akun_2' : 'akun_1';

  const [selectedWorkspace, setSelectedWorkspace] = useState<FinanceWorkspaceAccess>(
    () => (isSuperuser ? 'akun_1' : lockedWorkspace)
  );
  const [targetMutationWorkspace, setTargetMutationWorkspace] =
    useState<FinanceWorkspaceId>('akun_1');

  useEffect(() => {
    if (!isSuperuser) {
      setSelectedWorkspace(lockedWorkspace);
      setTargetMutationWorkspace(lockedWorkspace);
      return;
    }
    if (selectedWorkspace !== 'all') {
      setTargetMutationWorkspace(selectedWorkspace);
    }
  }, [isSuperuser, lockedWorkspace, selectedWorkspace]);

  const effectiveWorkspace: FinanceWorkspaceAccess = isSuperuser
    ? selectedWorkspace
    : lockedWorkspace;
  const effectiveMutationWorkspace: FinanceWorkspaceId =
    effectiveWorkspace === 'all' ? targetMutationWorkspace : effectiveWorkspace;

  const getWorkspaceLabel = useCallback(
    (wsId?: FinanceWorkspaceId) => {
      if (wsId === 'akun_2') return ws2Config?.name || 'Akun Keuangan 2';
      return ws1Config?.name || 'Akun Keuangan 1';
    },
    [ws1Config, ws2Config]
  );

  const [financeData, setFinanceData] = useState<FinanceDatabaseState | null>(null);
  const [payrollOverview, setPayrollOverview] = useState<PayrollDatabaseState | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [bannerMessage, setBannerMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const fetchSeqRef = useRef<number>(0);

  // Filter states
  const [periodMode, setPeriodMode] = useState<'month' | 'range' | 'all'>('month');
  const [selectedMonth, setSelectedMonth] = useState<string>(getCurrentYearMonth());
  const [startDateFilter, setStartDateFilter] = useState<string>(
    () => `${getCurrentYearMonth()}-01`
  );
  const [endDateFilter, setEndDateFilter] = useState<string>(() => getTodayDateStr());
  const [typeFilter, setTypeFilter] = useState<'all' | FinanceTransactionType>('all');
  const [methodFilter, setMethodFilter] = useState<'all' | FinancePaymentMethod>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [accountFilter, setAccountFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [ledgerTab, setLedgerTab] = useState<MainLedgerTab>('dashboard');
  const [diffOnlyMode, setDiffOnlyMode] = useState<boolean>(true);
  const [txDiffFilter, setTxDiffFilter] = useState<TxDiffFilter>('all_diff');
  const [chartGranularity, setChartGranularity] = useState<ChartGranularity>('harian');
  const [chartMonthRange, setChartMonthRange] = useState<6 | 12>(6);
  const [focusedMovementKey, setFocusedMovementKey] = useState<string | null>(null);
  const [exportingExcel, setExportingExcel] = useState<boolean>(false);
  const [exportingPdf, setExportingPdf] = useState<boolean>(false);

  useEffect(() => {
    if (ledgerTab === 'selisih' && (!isSuperuser || effectiveWorkspace !== 'all')) {
      setLedgerTab('dashboard');
    }
  }, [ledgerTab, isSuperuser, effectiveWorkspace]);

  // Transaction Form Modal
  const [txModalOpen, setTxModalOpen] = useState<boolean>(false);
  const [editingTx, setEditingTx] = useState<FinanceTransaction | null>(null);
  const [txModalMode, setTxModalMode] = useState<'pendapatan' | 'pengeluaran' | 'kasbon' | 'obos' | 'gaji'>('pengeluaran');
  const [txType, setTxType] = useState<FinanceTransactionType>('pengeluaran');
  const [txMethod, setTxMethod] = useState<FinancePaymentMethod>('cash');
  const [txDate, setTxDate] = useState<string>(getTodayDateStr());
  const [txCategoryId, setTxCategoryId] = useState<string>('');
  const [txAccountId, setTxAccountId] = useState<string>('');
  const [txTitle, setTxTitle] = useState<string>('');
  const [txTitleDirty, setTxTitleDirty] = useState<boolean>(false);
  const [txCounterparty, setTxCounterparty] = useState<string>('');
  const [txReferenceNo, setTxReferenceNo] = useState<string>('');
  const [txAmount, setTxAmount] = useState<number>(0);
  const [txNotes, setTxNotes] = useState<string>('');
  const [kasbonDirection, setKasbonDirection] = useState<'cairkan' | 'pelunasan'>('cairkan');
  const [kasbonEmpId, setKasbonEmpId] = useState<string>('');
  const [kasbonPayrollMonth, setKasbonPayrollMonth] = useState<string>(getCurrentYearMonth());
  const [kasbonSyncPayroll, setKasbonSyncPayroll] = useState<boolean>(true);
  const [txModalError, setTxModalError] = useState<string | null>(null);
  const [savingTx, setSavingTx] = useState<boolean>(false);

  // Internal Transfer Modal (Cash <-> Rekening / Antar Rekening)
  const [transferModalOpen, setTransferModalOpen] = useState<boolean>(false);
  const [transferPreset, setTransferPreset] = useState<TransferPreset>('cash-to-bank');
  const [trDate, setTrDate] = useState<string>(getTodayDateStr());
  const [trFromAccountId, setTrFromAccountId] = useState<string>('');
  const [trToAccountId, setTrToAccountId] = useState<string>('');
  const [trAmount, setTrAmount] = useState<number>(0);
  const [trRefNo, setTrRefNo] = useState<string>('');
  const [trNotes, setTrNotes] = useState<string>('');
  const [savingTransfer, setSavingTransfer] = useState<boolean>(false);
  const [transferModalError, setTransferModalError] = useState<string | null>(null);

  // Delete Confirmation Modal (Transaction, Transfer, or Obos Entry)
  const [deletingTxTarget, setDeletingTxTarget] = useState<FinanceTransaction | null>(null);
  const [deletingTransferTarget, setDeletingTransferTarget] = useState<FinanceTransfer | null>(
    null
  );
  const [deletingObosTarget, setDeletingObosTarget] = useState<FinanceObosEntry | null>(null);
  const [deletingItem, setDeletingItem] = useState<boolean>(false);

  // Rekapan Obos / Owner State & Filter (input/edit integrated in Catat Transaksi Keuangan modal)
  const [obosFilterType, setObosFilterType] = useState<'all' | FinanceObosEntryType>('all');
  const [editingObos, setEditingObos] = useState<FinanceObosEntry | null>(null);
  const [obosEntryType, setObosEntryType] = useState<FinanceObosEntryType>('masuk');
  const [obosRecordInLedger, setObosRecordInLedger] = useState<boolean>(false);
  const [obosLedgerTxType, setObosLedgerTxType] = useState<FinanceTransactionType>('pendapatan');
  const [obosCategoryId, setObosCategoryId] = useState<string>('');

  // Manage Accounts & Categories Modal
  const [manageModalOpen, setManageModalOpen] = useState<boolean>(false);
  const [manageTab, setManageTab] = useState<ManageModalTab>('rekening');
  const [manageError, setManageError] = useState<string | null>(null);

  // Category CRUD inside Manage Modal
  const [newCatName, setNewCatName] = useState<string>('');
  const [newCatDesc, setNewCatDesc] = useState<string>('');
  const [savingCat, setSavingCat] = useState<boolean>(false);
  const [editingCatId, setEditingCatId] = useState<string | null>(null);
  const [editCatName, setEditCatName] = useState<string>('');
  const [editCatDesc, setEditCatDesc] = useState<string>('');
  const [confirmDeleteCatId, setConfirmDeleteCatId] = useState<string | null>(null);
  const [deletingCatId, setDeletingCatId] = useState<string | null>(null);

  // Account CRUD inside Manage Modal
  const [newAccKind, setNewAccKind] = useState<FinanceAccountKind>('rekening');
  const [newAccBankName, setNewAccBankName] = useState<string>('BRI');
  const [newAccName, setNewAccName] = useState<string>('');
  const [newAccNumber, setNewAccNumber] = useState<string>('');
  const [newAccHolder, setNewAccHolder] = useState<string>('');
  const [newAccOpening, setNewAccOpening] = useState<number>(0);
  const [savingAcc, setSavingAcc] = useState<boolean>(false);
  const [editingAccId, setEditingAccId] = useState<string | null>(null);
  const [editAccName, setEditAccName] = useState<string>('');
  const [editAccBankName, setEditAccBankName] = useState<string>('');
  const [editAccNumber, setEditAccNumber] = useState<string>('');
  const [editAccHolder, setEditAccHolder] = useState<string>('');
  const [editAccOpening, setEditAccOpening] = useState<number>(0);
  const [confirmDeleteAccId, setConfirmDeleteAccId] = useState<string | null>(null);
  const [deletingAccId, setDeletingAccId] = useState<string | null>(null);

  // Backup / Restore Modal
  const [backupModalOpen, setBackupModalOpen] = useState<boolean>(false);
  const [restoring, setRestoring] = useState<boolean>(false);
  const restoreInputRef = useRef<HTMLInputElement | null>(null);

  // Integrated Bayar Gaji Karyawan state (inside Catat Transaksi Keuangan modal)
  const [salaryYearMonth, setSalaryYearMonth] = useState<string>(getCurrentYearMonth());
  const [salaryEmpId, setSalaryEmpId] = useState<string>('');
  const [salaryMarkPaid, setSalaryMarkPaid] = useState<boolean>(true);

  const handleApiError = useCallback(
    (err: unknown, fallback: string) => {
      if (err instanceof AdminModeUnauthorizedError) {
        onExitAdminMode();
        return;
      }
      setErrorMessage(err instanceof Error ? err.message : fallback);
    },
    [onExitAdminMode]
  );

  const loadPayrollOverview = useCallback(async () => {
    try {
      const pData = await fetchFinancePayrollOverview(adminToken);
      setPayrollOverview(pData);
    } catch (err) {
      if (err instanceof AdminModeUnauthorizedError) {
        onExitAdminMode();
      }
    }
  }, [adminToken, onExitAdminMode]);

  const loadFinanceData = useCallback(
    async (options?: { silent?: boolean }) => {
      const seq = ++fetchSeqRef.current;
      if (!options?.silent) {
        setLoading(true);
        setErrorMessage(null);
      }
      try {
        const [data, pData] = await Promise.all([
          fetchFinanceState(adminToken, effectiveWorkspace),
          fetchFinancePayrollOverview(adminToken).catch((err) => {
            if (err instanceof AdminModeUnauthorizedError) throw err;
            return null;
          }),
        ]);
        if (fetchSeqRef.current !== seq) return;
        setFinanceData(data);
        if (pData) setPayrollOverview(pData);
        if (options?.silent) {
          setErrorMessage(null);
        }
      } catch (err) {
        if (fetchSeqRef.current !== seq) return;
        if (err instanceof AdminModeUnauthorizedError || !options?.silent) {
          handleApiError(err, 'Gagal memuat data keuangan perusahaan.');
        }
      } finally {
        if (fetchSeqRef.current === seq && !options?.silent) {
          setLoading(false);
        }
      }
    },
    [adminToken, effectiveWorkspace, handleApiError]
  );

  useEffect(() => {
    void loadFinanceData();
  }, [loadFinanceData]);

  useEffect(() => {
    const unsub = subscribeRealtimeScopes(
      ['finance', 'payroll'],
      (evt) => {
        if (evt.scope === 'finance') {
          void loadFinanceData({ silent: true });
        } else {
          void loadPayrollOverview();
        }
      },
      { ignoreImmediateLocalEcho: true }
    );
    return () => unsub();
  }, [loadFinanceData, loadPayrollOverview]);

  const handleSelectWorkspace = (
    nextWs: FinanceWorkspaceAccess,
    options?: { openSelisih?: boolean }
  ) => {
    if (!isSuperuser) return;
    setSelectedWorkspace(nextWs);
    if (nextWs !== 'all') {
      setTargetMutationWorkspace(nextWs);
      if (ledgerTab === 'selisih') {
        setLedgerTab('dashboard');
      }
    } else if (options?.openSelisih) {
      setLedgerTab('selisih');
    }
    setAccountFilter('all');
    setCategoryFilter('all');
    setFocusedMovementKey(null);
    setBannerMessage(null);
  };

  const accounts = useMemo(() => financeData?.accounts ?? [], [financeData]);
  const categories = useMemo(() => financeData?.categories ?? [], [financeData]);
  const allTransactions = useMemo(() => financeData?.transactions ?? [], [financeData]);
  const allTransfers = useMemo(() => financeData?.transfers ?? [], [financeData]);
  const allObosEntries = useMemo(() => financeData?.obosEntries ?? [], [financeData]);

  const cashAccounts = useMemo(
    () => accounts.filter((a) => a.kind === 'cash'),
    [accounts]
  );
  const bankAccounts = useMemo(
    () => accounts.filter((a) => a.kind === 'rekening'),
    [accounts]
  );
  const expenseCategories = useMemo(
    () => categories.filter((c) => c.type === 'pengeluaran'),
    [categories]
  );

  // Scoped accounts & categories for active mutation workspace (guarantees isolation even in consolidated view)
  const scopedMutationWorkspace: FinanceWorkspaceId = editingTx
    ? editingTx.workspaceId || effectiveMutationWorkspace
    : effectiveMutationWorkspace;

  const mutationAccounts = useMemo(() => {
    if (effectiveWorkspace !== 'all') return accounts;
    return accounts.filter((a) => (a.workspaceId || 'akun_1') === scopedMutationWorkspace);
  }, [accounts, effectiveWorkspace, scopedMutationWorkspace]);

  const mutationCashAccounts = useMemo(
    () => mutationAccounts.filter((a) => a.kind === 'cash'),
    [mutationAccounts]
  );
  const mutationBankAccounts = useMemo(
    () => mutationAccounts.filter((a) => a.kind === 'rekening'),
    [mutationAccounts]
  );
  const mutationCategories = useMemo(() => {
    if (effectiveWorkspace !== 'all') return categories;
    return categories.filter((c) => (c.workspaceId || 'akun_1') === scopedMutationWorkspace);
  }, [categories, effectiveWorkspace, scopedMutationWorkspace]);
  const mutationExpenseCategories = useMemo(
    () => mutationCategories.filter((c) => c.type === 'pengeluaran'),
    [mutationCategories]
  );

  const activeEmployees = useMemo(
    () =>
      employees
        .filter((e) => e.active)
        .sort((a, b) => a.employeeCode.localeCompare(b.employeeCode)),
    [employees]
  );

  const computeSalaryMapForMonth = useCallback(
    (ym: string) => {
      const map = new Map<string, EmployeePayrollCalculation>();
      const pSettings = payrollOverview?.settings ?? {
        defaultOvertimeHourlyRate: 25000,
        defaultAlphaDeductionPerDay: 150000,
        defaultIzinDeductionPerDay: 0,
        autoDeductRemainingLate: true,
        bpjsKesehatanPct: 1,
        bpjsKetenagakerjaanPct: 2,
        paydayDayOfMonth: 25,
      };
      const profiles = payrollOverview?.profiles ?? [];
      const adjustments = payrollOverview?.adjustments ?? [];
      const salaryRaises = payrollOverview?.salaryRaises ?? [];
      const statuses = payrollOverview?.statuses ?? [];

      for (const emp of activeEmployees) {
        const prof = profiles.find((p) => p.employeeId === emp.id);
        const monthlyStatus = statuses.find(
          (s) => s.employeeId === emp.id && s.yearMonth === ym
        );
        const calc = calculateEmployeePayroll({
          employee: emp,
          attendanceRecords,
          lateSettlements,
          shifts: settings.shifts ?? [],
          lateDeductionPerMinute: settings.lateDeductionPerMinute ?? 1000,
          payrollSettings: pSettings,
          salaryProfile: prof,
          adjustments,
          salaryRaises,
          monthlyStatus,
          yearMonth: ym,
        });
        map.set(emp.id, calc);
      }
      return map;
    },
    [activeEmployees, attendanceRecords, lateSettlements, payrollOverview, settings]
  );

  const salaryCalcMap = useMemo(
    () => computeSalaryMapForMonth(salaryYearMonth),
    [computeSalaryMapForMonth, salaryYearMonth]
  );

  const selectedSalaryCalc = useMemo(
    () => (salaryEmpId ? salaryCalcMap.get(salaryEmpId) ?? null : null),
    [salaryCalcMap, salaryEmpId]
  );

  const salaryPaidSummary = useMemo(() => {
    let paid = 0;
    let unpaid = 0;
    for (const calc of salaryCalcMap.values()) {
      if (calc.status === 'dibayar') paid += 1;
      else unpaid += 1;
    }
    return { paid, unpaid };
  }, [salaryCalcMap]);

  // Live Account Balances (Opening + All Income - All Expense + Transfers In - Transfers Out)
  const accountBalances = useMemo(() => {
    return accounts.map((acc) => {
      let totalIn = 0;
      let totalOut = 0;
      let txCount = 0;
      for (const tx of allTransactions) {
        if (tx.accountId === acc.id) {
          txCount += 1;
          if (tx.type === 'pendapatan') totalIn += tx.amount;
          else totalOut += tx.amount;
        }
      }
      let transferIn = 0;
      let transferOut = 0;
      let trCount = 0;
      for (const tr of allTransfers) {
        if (tr.toAccountId === acc.id) {
          transferIn += tr.amount;
          trCount += 1;
        }
        if (tr.fromAccountId === acc.id) {
          transferOut += tr.amount;
          trCount += 1;
        }
      }
      const netTransfer = transferIn - transferOut;
      const balance = (acc.openingBalance || 0) + totalIn - totalOut + netTransfer;
      return {
        account: acc,
        totalIn,
        totalOut,
        transferIn,
        transferOut,
        netTransfer,
        balance,
        usageCount: txCount + trCount,
      };
    });
  }, [accounts, allTransactions, allTransfers]);

  const accountBalanceMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of accountBalances) {
      map.set(item.account.id, item.balance);
    }
    return map;
  }, [accountBalances]);

  const totalCashBalance = useMemo(
    () =>
      accountBalances
        .filter((b) => b.account.kind === 'cash')
        .reduce((acc, b) => acc + b.balance, 0),
    [accountBalances]
  );

  const totalBankBalance = useMemo(
    () =>
      accountBalances
        .filter((b) => b.account.kind === 'rekening')
        .reduce((acc, b) => acc + b.balance, 0),
    [accountBalances]
  );

  // Reset category filter if type filter hides selected category
  const availableFilterCategories = useMemo(() => {
    if (typeFilter === 'all') return categories;
    return categories.filter((c) => c.type === typeFilter);
  }, [categories, typeFilter]);

  useEffect(() => {
    if (
      categoryFilter !== 'all' &&
      !availableFilterCategories.some((c) => c.id === categoryFilter)
    ) {
      setCategoryFilter('all');
    }
  }, [availableFilterCategories, categoryFilter]);

  const activeDateRange = useMemo(() => {
    if (periodMode !== 'range') return null;
    const rawStart = startDateFilter.trim();
    const rawEnd = endDateFilter.trim();
    if (rawStart && rawEnd && rawStart > rawEnd) {
      return { start: rawEnd, end: rawStart };
    }
    return { start: rawStart, end: rawEnd };
  }, [periodMode, startDateFilter, endDateFilter]);

  const isDateInActivePeriod = useCallback(
    (dateStr: string): boolean => {
      if (periodMode === 'all') return true;
      if (periodMode === 'range') {
        const s = activeDateRange?.start || '';
        const e = activeDateRange?.end || '';
        if (s && dateStr < s) return false;
        if (e && dateStr > e) return false;
        return true;
      }
      return dateStr.startsWith(selectedMonth);
    },
    [periodMode, selectedMonth, activeDateRange]
  );

  // Period-scoped transactions & transfers
  const periodTransactions = useMemo(() => {
    if (periodMode === 'all') return allTransactions;
    return allTransactions.filter((tx) => isDateInActivePeriod(tx.date));
  }, [allTransactions, periodMode, isDateInActivePeriod]);

  const periodTransfers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return [...allTransfers]
      .filter((tr) => isDateInActivePeriod(tr.date))
      .filter((tr) =>
        accountFilter === 'all'
          ? true
          : tr.fromAccountId === accountFilter || tr.toAccountId === accountFilter
      )
      .filter((tr) => {
        if (!q) return true;
        return (
          tr.fromAccountName.toLowerCase().includes(q) ||
          tr.toAccountName.toLowerCase().includes(q) ||
          tr.referenceNo.toLowerCase().includes(q) ||
          tr.notes.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const d = b.date.localeCompare(a.date);
        if (d !== 0) return d;
        return (b.createdAt || '').localeCompare(a.createdAt || '');
      });
  }, [allTransfers, isDateInActivePeriod, accountFilter, searchQuery]);

  // Fully filtered transactions
  const filteredTransactions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return [...periodTransactions]
      .filter((tx) => (typeFilter === 'all' ? true : tx.type === typeFilter))
      .filter((tx) => (methodFilter === 'all' ? true : tx.method === methodFilter))
      .filter((tx) => (categoryFilter === 'all' ? true : tx.categoryId === categoryFilter))
      .filter((tx) => (accountFilter === 'all' ? true : tx.accountId === accountFilter))
      .filter((tx) => {
        if (!q) return true;
        return (
          tx.title.toLowerCase().includes(q) ||
          tx.categoryName.toLowerCase().includes(q) ||
          tx.counterparty.toLowerCase().includes(q) ||
          tx.bankAccount.toLowerCase().includes(q) ||
          tx.referenceNo.toLowerCase().includes(q) ||
          tx.notes.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const d = b.date.localeCompare(a.date);
        if (d !== 0) return d;
        return (b.createdAt || '').localeCompare(a.createdAt || '');
      });
  }, [
    periodTransactions,
    typeFilter,
    methodFilter,
    categoryFilter,
    accountFilter,
    searchQuery,
  ]);

  // Period KPI totals
  const periodMetrics = useMemo(() => {
    let incomeCash = 0;
    let incomeTransfer = 0;
    let expenseCash = 0;
    let expenseTransfer = 0;

    for (const tx of periodTransactions) {
      if (tx.type === 'pendapatan') {
        if (tx.method === 'cash') incomeCash += tx.amount;
        else incomeTransfer += tx.amount;
      } else {
        if (tx.method === 'cash') expenseCash += tx.amount;
        else expenseTransfer += tx.amount;
      }
    }

    const totalIncome = incomeCash + incomeTransfer;
    const totalExpense = expenseCash + expenseTransfer;
    const netBalance = totalIncome - totalExpense;

    return {
      incomeCash,
      incomeTransfer,
      totalIncome,
      expenseCash,
      expenseTransfer,
      totalExpense,
      netBalance,
      totalCount: periodTransactions.length,
    };
  }, [periodTransactions]);

  // Filtered table totals
  const filteredMetrics = useMemo(() => {
    let incomeCash = 0;
    let incomeTransfer = 0;
    let expenseCash = 0;
    let expenseTransfer = 0;
    for (const tx of filteredTransactions) {
      if (tx.type === 'pendapatan') {
        if (tx.method === 'cash') incomeCash += tx.amount;
        else incomeTransfer += tx.amount;
      } else {
        if (tx.method === 'cash') expenseCash += tx.amount;
        else expenseTransfer += tx.amount;
      }
    }
    return {
      incomeCash,
      incomeTransfer,
      totalIncome: incomeCash + incomeTransfer,
      expenseCash,
      expenseTransfer,
      totalExpense: expenseCash + expenseTransfer,
      net: incomeCash + incomeTransfer - (expenseCash + expenseTransfer),
    };
  }, [filteredTransactions]);

  // Category Breakdowns (Period-level)
  const buildCategorySummary = useCallback(
    (kind: FinanceTransactionType, baseAmount: number) => {
      const cats = categories.filter((c) => c.type === kind);
      const map = new Map<
        string,
        {
          id: string;
          name: string;
          description: string;
          cash: number;
          transfer: number;
          count: number;
        }
      >();
      for (const c of cats) {
        map.set(c.id, {
          id: c.id,
          name: c.name,
          description: c.description,
          cash: 0,
          transfer: 0,
          count: 0,
        });
      }
      for (const tx of periodTransactions) {
        if (tx.type !== kind) continue;
        const entry = map.get(tx.categoryId) || {
          id: tx.categoryId,
          name: tx.categoryName,
          description: '',
          cash: 0,
          transfer: 0,
          count: 0,
        };
        if (tx.method === 'cash') entry.cash += tx.amount;
        else entry.transfer += tx.amount;
        entry.count += 1;
        map.set(tx.categoryId, entry);
      }
      return Array.from(map.values())
        .map((item) => ({
          ...item,
          total: item.cash + item.transfer,
          pct:
            baseAmount > 0
              ? Math.round(((item.cash + item.transfer) / baseAmount) * 1000) / 10
              : 0,
        }))
        .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
    },
    [categories, periodTransactions]
  );

  const incomeCategoryBreakdown = useMemo(
    () => buildCategorySummary('pendapatan', periodMetrics.totalIncome),
    [buildCategorySummary, periodMetrics.totalIncome]
  );

  const expenseCategoryBreakdown = useMemo(
    () => buildCategorySummary('pengeluaran', periodMetrics.totalExpense),
    [buildCategorySummary, periodMetrics.totalExpense]
  );

  // Grouped Transactions by Type -> Category (for clean "Dikelompokkan per Kategori" view)
  const groupedTransactions = useMemo(() => {
    const descByCatId = new Map<string, string>();
    for (const c of categories) {
      descByCatId.set(c.id, c.description || '');
    }

    const buildGroups = (kind: FinanceTransactionType) => {
      const map = new Map<
        string,
        {
          categoryId: string;
          categoryName: string;
          description: string;
          cashTotal: number;
          transferTotal: number;
          total: number;
          items: FinanceTransaction[];
        }
      >();

      for (const tx of filteredTransactions) {
        if (tx.type !== kind) continue;
        const existing = map.get(tx.categoryId) || {
          categoryId: tx.categoryId,
          categoryName: tx.categoryName,
          description: descByCatId.get(tx.categoryId) || '',
          cashTotal: 0,
          transferTotal: 0,
          total: 0,
          items: [],
        };
        if (tx.method === 'cash') existing.cashTotal += tx.amount;
        else existing.transferTotal += tx.amount;
        existing.total += tx.amount;
        existing.items.push(tx);
        map.set(tx.categoryId, existing);
      }

      return Array.from(map.values()).sort(
        (a, b) => b.total - a.total || a.categoryName.localeCompare(b.categoryName)
      );
    };

    return {
      pendapatan: buildGroups('pendapatan'),
      pengeluaran: buildGroups('pengeluaran'),
    };
  }, [categories, filteredTransactions]);

  // Usage counts for category delete protection
  const categoryUsageCountMap = useMemo(() => {
    const counts = new Map<string, number>();
    for (const tx of allTransactions) {
      counts.set(tx.categoryId, (counts.get(tx.categoryId) ?? 0) + 1);
    }
    return counts;
  }, [allTransactions]);

  const periodLabel = useMemo(() => {
    if (periodMode === 'all') return 'Semua Periode';
    if (periodMode === 'range') {
      const s = activeDateRange?.start || '';
      const e = activeDateRange?.end || '';
      if (s && e) {
        return s === e
          ? formatIndonesianDate(s)
          : `${formatIndonesianDate(s)} – ${formatIndonesianDate(e)}`;
      }
      if (s) return `Sejak ${formatIndonesianDate(s)}`;
      if (e) return `Sampai ${formatIndonesianDate(e)}`;
      return 'Rentang Tanggal';
    }
    return formatIndonesianMonth(selectedMonth);
  }, [periodMode, selectedMonth, activeDateRange]);

  const periodFileSlug = useMemo(() => {
    if (periodMode === 'all') return 'Semua-Periode';
    if (periodMode === 'range') {
      const s = activeDateRange?.start || 'awal';
      const e = activeDateRange?.end || 'akhir';
      return `${s}_sd_${e}`;
    }
    return selectedMonth;
  }, [periodMode, selectedMonth, activeDateRange]);

  // Dashboard Keuangan: Filtered non-period transactions & transfers for consistent chart analytics
  const chartScopedTransactions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allTransactions
      .filter((tx) => (typeFilter === 'all' ? true : tx.type === typeFilter))
      .filter((tx) => (methodFilter === 'all' ? true : tx.method === methodFilter))
      .filter((tx) => (categoryFilter === 'all' ? true : tx.categoryId === categoryFilter))
      .filter((tx) => (accountFilter === 'all' ? true : tx.accountId === accountFilter))
      .filter((tx) => {
        if (!q) return true;
        return (
          tx.title.toLowerCase().includes(q) ||
          tx.categoryName.toLowerCase().includes(q) ||
          tx.counterparty.toLowerCase().includes(q) ||
          tx.bankAccount.toLowerCase().includes(q) ||
          tx.referenceNo.toLowerCase().includes(q) ||
          tx.notes.toLowerCase().includes(q)
        );
      });
  }, [
    allTransactions,
    typeFilter,
    methodFilter,
    categoryFilter,
    accountFilter,
    searchQuery,
  ]);

  const chartScopedTransfers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allTransfers
      .filter((tr) =>
        accountFilter === 'all'
          ? true
          : tr.fromAccountId === accountFilter || tr.toAccountId === accountFilter
      )
      .filter((tr) => {
        if (!q) return true;
        return (
          tr.fromAccountName.toLowerCase().includes(q) ||
          tr.toAccountName.toLowerCase().includes(q) ||
          tr.referenceNo.toLowerCase().includes(q) ||
          tr.notes.toLowerCase().includes(q)
        );
      });
  }, [allTransfers, accountFilter, searchQuery]);

  const movementAnchorMonth = useMemo(() => {
    if (periodMode === 'month') return selectedMonth;
    if (periodMode === 'range' && activeDateRange?.end && /^\d{4}-\d{2}/.test(activeDateRange.end)) {
      return activeDateRange.end.slice(0, 7);
    }
    const latestTx = allTransactions.reduce(
      (max, tx) => (tx.date.slice(0, 7) > max ? tx.date.slice(0, 7) : max),
      ''
    );
    const latestTr = allTransfers.reduce(
      (max, tr) => (tr.date.slice(0, 7) > max ? tr.date.slice(0, 7) : max),
      ''
    );
    const currentYm = getCurrentYearMonth();
    const candidates = [latestTx, latestTr, currentYm].filter(Boolean).sort();
    return candidates[candidates.length - 1] || currentYm;
  }, [periodMode, selectedMonth, activeDateRange, allTransactions, allTransfers]);

  const movementSeries = useMemo(() => {
    let bucketMode: 'harian' | 'bulanan' = chartGranularity;
    let keys: string[] = [];

    if (periodMode === 'range') {
      const allDates = [
        ...chartScopedTransactions.map((t) => t.date),
        ...chartScopedTransfers.map((tr) => tr.date),
      ]
        .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
        .sort();
      const s = activeDateRange?.start || allDates[0] || `${movementAnchorMonth}-01`;
      const e = activeDateRange?.end || allDates[allDates.length - 1] || s;

      if (chartGranularity === 'harian') {
        const rangeDays = enumerateDateRange(s, e, 94);
        if (rangeDays.length > 0 && rangeDays.length <= 93) {
          keys = rangeDays;
          bucketMode = 'harian';
        } else {
          keys = enumerateMonthRange(s.slice(0, 7), e.slice(0, 7));
          bucketMode = 'bulanan';
        }
      } else {
        keys = enumerateMonthRange(s.slice(0, 7), e.slice(0, 7));
        bucketMode = 'bulanan';
      }
      if (keys.length === 0) {
        keys = getDaysInMonth(movementAnchorMonth);
        bucketMode = 'harian';
      }
    } else {
      keys =
        chartGranularity === 'harian'
          ? getDaysInMonth(selectedMonth)
          : buildTrailingYearMonths(movementAnchorMonth, chartMonthRange);
    }

    const seriesTransactions =
      periodMode === 'range'
        ? chartScopedTransactions.filter((tx) => isDateInActivePeriod(tx.date))
        : chartScopedTransactions;
    const seriesTransfers =
      periodMode === 'range'
        ? chartScopedTransfers.filter((tr) => isDateInActivePeriod(tr.date))
        : chartScopedTransfers;

    let runningNet = 0;
    const points = keys.map((key) => {
      let incomeCash = 0;
      let incomeTransfer = 0;
      let expenseCash = 0;
      let expenseTransfer = 0;
      let txCount = 0;

      for (const tx of seriesTransactions) {
        const match = bucketMode === 'harian' ? tx.date === key : tx.date.startsWith(key);
        if (!match) continue;
        txCount += 1;
        if (tx.type === 'pendapatan') {
          if (tx.method === 'cash') incomeCash += tx.amount;
          else incomeTransfer += tx.amount;
        } else {
          if (tx.method === 'cash') expenseCash += tx.amount;
          else expenseTransfer += tx.amount;
        }
      }

      let transferVolume = 0;
      let transferCount = 0;
      for (const tr of seriesTransfers) {
        const match = bucketMode === 'harian' ? tr.date === key : tr.date.startsWith(key);
        if (!match) continue;
        transferVolume += tr.amount;
        transferCount += 1;
      }

      const totalIncome = incomeCash + incomeTransfer;
      const totalExpense = expenseCash + expenseTransfer;
      const net = totalIncome - totalExpense;
      runningNet += net;

      return {
        key,
        shortLabel:
          bucketMode === 'harian'
            ? periodMode === 'range'
              ? formatShortDdMm(key)
              : key.slice(8, 10)
            : formatShortMonthLabel(key),
        fullLabel:
          bucketMode === 'harian'
            ? `${formatShortDateLabel(key)} · ${formatIndonesianDate(key)}`
            : formatIndonesianMonth(key),
        incomeCash,
        incomeTransfer,
        totalIncome,
        expenseCash,
        expenseTransfer,
        totalExpense,
        net,
        cumulativeNet: runningNet,
        transferVolume,
        txCount,
        transferCount,
      };
    });

    const maxFlow = Math.max(
      1,
      ...points.map((p) => Math.max(p.totalIncome, p.totalExpense))
    );
    const hasFlow = points.some(
      (p) => p.totalIncome > 0 || p.totalExpense > 0 || p.transferVolume > 0
    );
    const minCum = Math.min(0, ...points.map((p) => p.cumulativeNet));
    const maxCum = Math.max(0, ...points.map((p) => p.cumulativeNet));
    const cumSpan = Math.max(1, maxCum - minCum);

    const totalSeriesIncome = points.reduce((s, p) => s + p.totalIncome, 0);
    const totalSeriesExpense = points.reduce((s, p) => s + p.totalExpense, 0);
    const totalSeriesTransferVol = points.reduce((s, p) => s + p.transferVolume, 0);
    const activeBuckets = points.filter((p) => p.txCount > 0 || p.transferCount > 0).length;

    return {
      points,
      maxFlow,
      hasFlow,
      minCum,
      maxCum,
      cumSpan,
      totalSeriesIncome,
      totalSeriesExpense,
      totalSeriesNet: totalSeriesIncome - totalSeriesExpense,
      totalSeriesTransferVol,
      activeBuckets,
    };
  }, [
    chartGranularity,
    periodMode,
    activeDateRange,
    isDateInActivePeriod,
    selectedMonth,
    movementAnchorMonth,
    chartMonthRange,
    chartScopedTransactions,
    chartScopedTransfers,
  ]);

  const activeMovementPoint = useMemo(() => {
    if (movementSeries.points.length === 0) return null;
    if (focusedMovementKey) {
      const found = movementSeries.points.find((p) => p.key === focusedMovementKey);
      if (found) return found;
    }
    const todayStr = getTodayDateStr();
    const todayKey =
      chartGranularity === 'harian' ? todayStr : todayStr.slice(0, 7);
    const todayMatch = movementSeries.points.find((p) => p.key === todayKey);
    if (todayMatch && (todayMatch.txCount > 0 || todayMatch.transferCount > 0)) {
      return todayMatch;
    }
    for (let i = movementSeries.points.length - 1; i >= 0; i--) {
      if (
        movementSeries.points[i].txCount > 0 ||
        movementSeries.points[i].transferCount > 0
      ) {
        return movementSeries.points[i];
      }
    }
    return movementSeries.points[movementSeries.points.length - 1];
  }, [movementSeries.points, focusedMovementKey, chartGranularity]);

  // Account-level Period Movement Summary (for Dashboard)
  const accountPeriodMovements = useMemo(() => {
    return accountBalances.map(({ account, balance }) => {
      let periodIn = 0;
      let periodOut = 0;
      let periodTransferIn = 0;
      let periodTransferOut = 0;

      for (const tx of periodTransactions) {
        if (tx.accountId !== account.id) continue;
        if (tx.type === 'pendapatan') periodIn += tx.amount;
        else periodOut += tx.amount;
      }

      for (const tr of allTransfers) {
        if (!isDateInActivePeriod(tr.date)) continue;
        if (tr.toAccountId === account.id) periodTransferIn += tr.amount;
        if (tr.fromAccountId === account.id) periodTransferOut += tr.amount;
      }

      return {
        account,
        periodIn,
        periodOut,
        periodNetTransfer: periodTransferIn - periodTransferOut,
        periodNet: periodIn - periodOut + (periodTransferIn - periodTransferOut),
        liveBalance: balance,
      };
    });
  }, [accountBalances, periodTransactions, allTransfers, isDateInActivePeriod]);

  // Transfer Direction Breakdown (Cash -> Bank, Bank -> Cash, Bank -> Bank)
  const transferDirectionSummary = useMemo(() => {
    const accKindMap = new Map<string, FinanceAccountKind>();
    for (const acc of accounts) {
      accKindMap.set(acc.id, acc.kind);
    }

    let cashToBank = 0;
    let bankToCash = 0;
    let bankToBank = 0;
    let count = 0;

    for (const tr of periodTransfers) {
      count += 1;
      const fromKind = accKindMap.get(tr.fromAccountId) ?? 'rekening';
      const toKind = accKindMap.get(tr.toAccountId) ?? 'rekening';
      if (fromKind === 'cash' && toKind === 'rekening') cashToBank += tr.amount;
      else if (fromKind === 'rekening' && toKind === 'cash') bankToCash += tr.amount;
      else bankToBank += tr.amount;
    }

    return {
      cashToBank,
      bankToCash,
      bankToBank,
      totalVolume: cashToBank + bankToCash + bankToBank,
      count,
    };
  }, [accounts, periodTransfers]);

  // Unified Recent Movements Feed (Transactions + Internal Transfers)
  const recentCombinedMovements = useMemo(() => {
    type MovementFeedItem =
      | {
          kind: 'transaction';
          id: string;
          date: string;
          sortKey: string;
          tx: FinanceTransaction;
        }
      | {
          kind: 'transfer';
          id: string;
          date: string;
          sortKey: string;
          tr: FinanceTransfer;
        };

    const items: MovementFeedItem[] = [];
    for (const tx of filteredTransactions) {
      items.push({
        kind: 'transaction',
        id: `tx-${tx.id}`,
        date: tx.date,
        sortKey: `${tx.date}_${tx.createdAt || ''}`,
        tx,
      });
    }
    if (typeFilter === 'all' && categoryFilter === 'all' && methodFilter === 'all') {
      for (const tr of periodTransfers) {
        items.push({
          kind: 'transfer',
          id: `tr-${tr.id}`,
          date: tr.date,
          sortKey: `${tr.date}_${tr.createdAt || ''}`,
          tr,
        });
      }
    }

    return items
      .sort((a, b) => b.sortKey.localeCompare(a.sortKey))
      .slice(0, 10);
  }, [
    filteredTransactions,
    periodTransfers,
    typeFilter,
    categoryFilter,
    methodFilter,
  ]);

  // Superuser Variance / Comparison Engine (Akun 1 vs Akun 2)
  const workspaceComparison = useMemo(() => {
    if (!isSuperuser || effectiveWorkspace !== 'all' || !financeData) {
      return null;
    }

    const buildWsStats = (wsId: FinanceWorkspaceId) => {
      const wsBalItems = accountBalances.filter(
        (b) => (b.account.workspaceId || 'akun_1') === wsId
      );
      const cashBalance = wsBalItems
        .filter((b) => b.account.kind === 'cash')
        .reduce((sum, b) => sum + b.balance, 0);
      const bankBalance = wsBalItems
        .filter((b) => b.account.kind === 'rekening')
        .reduce((sum, b) => sum + b.balance, 0);
      const openingBalance = wsBalItems.reduce(
        (sum, b) => sum + (b.account.openingBalance || 0),
        0
      );
      const wsCats = categories.filter((c) => (c.workspaceId || 'akun_1') === wsId);
      const wsPeriodTxs = periodTransactions.filter(
        (tx) => (tx.workspaceId || 'akun_1') === wsId
      );
      const wsPeriodTransfers = periodTransfers.filter(
        (tr) => (tr.workspaceId || 'akun_1') === wsId
      );

      let incomeCash = 0;
      let incomeTransfer = 0;
      let expenseCash = 0;
      let expenseTransfer = 0;
      for (const tx of wsPeriodTxs) {
        if (tx.type === 'pendapatan') {
          if (tx.method === 'cash') incomeCash += tx.amount;
          else incomeTransfer += tx.amount;
        } else {
          if (tx.method === 'cash') expenseCash += tx.amount;
          else expenseTransfer += tx.amount;
        }
      }
      const totalIncome = incomeCash + incomeTransfer;
      const totalExpense = expenseCash + expenseTransfer;
      const netOperational = totalIncome - totalExpense;
      const transferVolume = wsPeriodTransfers.reduce((sum, tr) => sum + tr.amount, 0);

      const wsObos = allObosEntries.filter(
        (o) => (o.workspaceId || 'akun_1') === wsId
      );
      const linkedTxIds = new Set(
        wsObos.map((o) => o.linkedTransactionId).filter(Boolean) as string[]
      );
      const wsAllTxs = allTransactions.filter(
        (tx) => (tx.workspaceId || 'akun_1') === wsId
      );
      const obosPinjamanTotal =
        wsObos
          .filter((o) => o.entryType === 'pinjaman')
          .reduce((sum, o) => sum + o.amount, 0) +
        wsAllTxs
          .filter(
            (tx) =>
              !linkedTxIds.has(tx.id) &&
              tx.type === 'pengeluaran' &&
              isLoanOrKasbonTx(tx) &&
              !isInstallmentTx(tx)
          )
          .reduce((sum, tx) => sum + tx.amount, 0);
      const obosMasukTotal =
        wsObos
          .filter((o) => o.entryType === 'masuk')
          .reduce((sum, o) => sum + o.amount, 0) +
        wsAllTxs
          .filter(
            (tx) =>
              !linkedTxIds.has(tx.id) &&
              tx.type === 'pendapatan' &&
              isLoanOrKasbonTx(tx)
          )
          .reduce((sum, tx) => sum + tx.amount, 0);
      const obosSisaPinjaman = obosPinjamanTotal - obosMasukTotal;
      const obosCicilanTotal =
        wsObos
          .filter(
            (o) => o.entryType === 'cicilan' && isDateInActivePeriod(o.date)
          )
          .reduce((sum, o) => sum + o.amount, 0) +
        wsPeriodTxs
          .filter(
            (tx) =>
              !linkedTxIds.has(tx.id) &&
              tx.type === 'pengeluaran' &&
              isInstallmentTx(tx)
          )
          .reduce((sum, tx) => sum + tx.amount, 0);

      return {
        workspaceId: wsId,
        cashBalance,
        bankBalance,
        totalBalance: cashBalance + bankBalance,
        openingBalance,
        accountCount: wsBalItems.length,
        categoryCount: wsCats.length,
        incomeCash,
        incomeTransfer,
        totalIncome,
        expenseCash,
        expenseTransfer,
        totalExpense,
        netOperational,
        txCount: wsPeriodTxs.length,
        transferVolume,
        transferCount: wsPeriodTransfers.length,
        obosPinjamanTotal,
        obosMasukTotal,
        obosSisaPinjaman,
        obosCicilanTotal,
      };
    };

    const ws1Stats = buildWsStats('akun_1');
    const ws2Stats = buildWsStats('akun_2');

    const metricRows = [
      {
        key: 'totalBalance',
        label: 'Total Saldo Saat Ini (Kas + Rekening)',
        val1: ws1Stats.totalBalance,
        val2: ws2Stats.totalBalance,
        diff: ws1Stats.totalBalance - ws2Stats.totalBalance,
        kind: 'currency' as const,
      },
      {
        key: 'cashBalance',
        label: 'Saldo Kas Tunai (Live)',
        val1: ws1Stats.cashBalance,
        val2: ws2Stats.cashBalance,
        diff: ws1Stats.cashBalance - ws2Stats.cashBalance,
        kind: 'currency' as const,
      },
      {
        key: 'bankBalance',
        label: 'Saldo Rekening Bank (Live)',
        val1: ws1Stats.bankBalance,
        val2: ws2Stats.bankBalance,
        diff: ws1Stats.bankBalance - ws2Stats.bankBalance,
        kind: 'currency' as const,
      },
      {
        key: 'openingBalance',
        label: 'Total Saldo Awal Rekening & Kas',
        val1: ws1Stats.openingBalance,
        val2: ws2Stats.openingBalance,
        diff: ws1Stats.openingBalance - ws2Stats.openingBalance,
        kind: 'currency' as const,
      },
      {
        key: 'totalIncome',
        label: `Pendapatan (${periodLabel})`,
        val1: ws1Stats.totalIncome,
        val2: ws2Stats.totalIncome,
        diff: ws1Stats.totalIncome - ws2Stats.totalIncome,
        kind: 'currency' as const,
      },
      {
        key: 'incomeCash',
        label: `Pendapatan Cash (${periodLabel})`,
        val1: ws1Stats.incomeCash,
        val2: ws2Stats.incomeCash,
        diff: ws1Stats.incomeCash - ws2Stats.incomeCash,
        kind: 'currency' as const,
      },
      {
        key: 'incomeTransfer',
        label: `Pendapatan Transfer (${periodLabel})`,
        val1: ws1Stats.incomeTransfer,
        val2: ws2Stats.incomeTransfer,
        diff: ws1Stats.incomeTransfer - ws2Stats.incomeTransfer,
        kind: 'currency' as const,
      },
      {
        key: 'totalExpense',
        label: `Pengeluaran (${periodLabel})`,
        val1: ws1Stats.totalExpense,
        val2: ws2Stats.totalExpense,
        diff: ws1Stats.totalExpense - ws2Stats.totalExpense,
        kind: 'currency' as const,
      },
      {
        key: 'expenseCash',
        label: `Pengeluaran Cash (${periodLabel})`,
        val1: ws1Stats.expenseCash,
        val2: ws2Stats.expenseCash,
        diff: ws1Stats.expenseCash - ws2Stats.expenseCash,
        kind: 'currency' as const,
      },
      {
        key: 'expenseTransfer',
        label: `Pengeluaran Transfer (${periodLabel})`,
        val1: ws1Stats.expenseTransfer,
        val2: ws2Stats.expenseTransfer,
        diff: ws1Stats.expenseTransfer - ws2Stats.expenseTransfer,
        kind: 'currency' as const,
      },
      {
        key: 'netOperational',
        label: `Surplus / Defisit Operasional (${periodLabel})`,
        val1: ws1Stats.netOperational,
        val2: ws2Stats.netOperational,
        diff: ws1Stats.netOperational - ws2Stats.netOperational,
        kind: 'currency' as const,
      },
      {
        key: 'transferVolume',
        label: `Volume Mutasi Internal (${periodLabel})`,
        val1: ws1Stats.transferVolume,
        val2: ws2Stats.transferVolume,
        diff: ws1Stats.transferVolume - ws2Stats.transferVolume,
        kind: 'currency' as const,
      },
      {
        key: 'txCount',
        label: `Jumlah Transaksi (${periodLabel})`,
        val1: ws1Stats.txCount,
        val2: ws2Stats.txCount,
        diff: ws1Stats.txCount - ws2Stats.txCount,
        kind: 'count' as const,
      },
      {
        key: 'accountCount',
        label: 'Jumlah Kas & Rekening Terdaftar',
        val1: ws1Stats.accountCount,
        val2: ws2Stats.accountCount,
        diff: ws1Stats.accountCount - ws2Stats.accountCount,
        kind: 'count' as const,
      },
      {
        key: 'categoryCount',
        label: 'Jumlah Kategori Keuangan',
        val1: ws1Stats.categoryCount,
        val2: ws2Stats.categoryCount,
        diff: ws1Stats.categoryCount - ws2Stats.categoryCount,
        kind: 'count' as const,
      },
      {
        key: 'obosPinjamanTotal',
        label: 'Rekapan Obos — Total Pinjaman Pokok',
        val1: ws1Stats.obosPinjamanTotal,
        val2: ws2Stats.obosPinjamanTotal,
        diff: ws1Stats.obosPinjamanTotal - ws2Stats.obosPinjamanTotal,
        kind: 'currency' as const,
      },
      {
        key: 'obosMasukTotal',
        label: 'Rekapan Obos — Total Pembayaran Masuk',
        val1: ws1Stats.obosMasukTotal,
        val2: ws2Stats.obosMasukTotal,
        diff: ws1Stats.obosMasukTotal - ws2Stats.obosMasukTotal,
        kind: 'currency' as const,
      },
      {
        key: 'obosSisaPinjaman',
        label: 'Rekapan Obos — Sisa Pinjaman Obos',
        val1: ws1Stats.obosSisaPinjaman,
        val2: ws2Stats.obosSisaPinjaman,
        diff: ws1Stats.obosSisaPinjaman - ws2Stats.obosSisaPinjaman,
        kind: 'currency' as const,
      },
      {
        key: 'obosCicilanTotal',
        label: `Rekapan Obos — Cicilan / Angsuran (${periodLabel})`,
        val1: ws1Stats.obosCicilanTotal,
        val2: ws2Stats.obosCicilanTotal,
        diff: ws1Stats.obosCicilanTotal - ws2Stats.obosCicilanTotal,
        kind: 'currency' as const,
      },
    ];

    const q = searchQuery.trim().toLowerCase();

    // 1. Account / Bank Differences (matched by kind + normalized name)
    type AccBucketItem = (typeof accountBalances)[number];
    const accMap = new Map<
      string,
      {
        key: string;
        kind: FinanceAccountKind;
        name: string;
        ws1?: AccBucketItem;
        ws2?: AccBucketItem;
      }
    >();
    for (const item of accountBalances) {
      const wsId = (item.account.workspaceId || 'akun_1') as FinanceWorkspaceId;
      const key = `${item.account.kind}::${normalizeCompareKey(item.account.name)}`;
      const existing = accMap.get(key) || {
        key,
        kind: item.account.kind,
        name: item.account.name,
      };
      if (wsId === 'akun_1' && !existing.ws1) existing.ws1 = item;
      else if (wsId === 'akun_2' && !existing.ws2) existing.ws2 = item;
      accMap.set(key, existing);
    }

    const accountDiffs = Array.from(accMap.values())
      .map((entry) => {
        const b1 = entry.ws1?.balance ?? 0;
        const b2 = entry.ws2?.balance ?? 0;
        const open1 = entry.ws1?.account.openingBalance ?? 0;
        const open2 = entry.ws2?.account.openingBalance ?? 0;
        const in1 = entry.ws1?.totalIn ?? 0;
        const in2 = entry.ws2?.totalIn ?? 0;
        const out1 = entry.ws1?.totalOut ?? 0;
        const out2 = entry.ws2?.totalOut ?? 0;

        let status: 'only_1' | 'only_2' | 'balance_diff' | 'same' = 'same';
        const diffReasons: string[] = [];

        if (entry.ws1 && !entry.ws2) {
          status = 'only_1';
          diffReasons.push('Hanya terdaftar di Akun 1');
        } else if (!entry.ws1 && entry.ws2) {
          status = 'only_2';
          diffReasons.push('Hanya terdaftar di Akun 2');
        } else if (entry.ws1 && entry.ws2) {
          if (b1 !== b2) {
            status = 'balance_diff';
            diffReasons.push(`Selisih saldo akhir ${formatSignedRupiah(b1 - b2)}`);
          }
          if (open1 !== open2) {
            status = 'balance_diff';
            diffReasons.push(`Saldo awal berbeda (${formatRupiah(open1)} vs ${formatRupiah(open2)})`);
          }
          if (in1 !== in2 || out1 !== out2) {
            status = 'balance_diff';
            diffReasons.push('Mutasi masuk/keluar berbeda');
          }
          if (
            normalizeCompareKey(entry.ws1.account.bankName) !==
            normalizeCompareKey(entry.ws2.account.bankName)
          ) {
            status = 'balance_diff';
            diffReasons.push(
              `Nama bank berbeda (${entry.ws1.account.bankName} vs ${entry.ws2.account.bankName})`
            );
          }
          if (
            normalizeCompareKey(entry.ws1.account.accountNumber) !==
            normalizeCompareKey(entry.ws2.account.accountNumber)
          ) {
            status = 'balance_diff';
            diffReasons.push(
              `No. rekening berbeda (${entry.ws1.account.accountNumber || '—'} vs ${
                entry.ws2.account.accountNumber || '—'
              })`
            );
          }
        }

        return {
          ...entry,
          balance1: b1,
          balance2: b2,
          balanceDiff: b1 - b2,
          opening1: open1,
          opening2: open2,
          status,
          diffReasons,
        };
      })
      .filter((row) => {
        if (!q) return true;
        return (
          row.name.toLowerCase().includes(q) ||
          (row.ws1?.account.bankName || '').toLowerCase().includes(q) ||
          (row.ws2?.account.bankName || '').toLowerCase().includes(q) ||
          (row.ws1?.account.accountNumber || '').toLowerCase().includes(q) ||
          (row.ws2?.account.accountNumber || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => Math.abs(b.balanceDiff) - Math.abs(a.balanceDiff) || a.name.localeCompare(b.name));

    // 2. Category Differences (matched by type + normalized name)
    type CatSlot = {
      id: string;
      name: string;
      cash: number;
      transfer: number;
      total: number;
      count: number;
    };
    const catMap = new Map<
      string,
      {
        key: string;
        type: FinanceTransactionType;
        name: string;
        ws1?: CatSlot;
        ws2?: CatSlot;
      }
    >();

    for (const c of categories) {
      const wsId = (c.workspaceId || 'akun_1') as FinanceWorkspaceId;
      const key = `${c.type}::${normalizeCompareKey(c.name)}`;
      const entry = catMap.get(key) || { key, type: c.type, name: c.name };
      const slot: CatSlot = { id: c.id, name: c.name, cash: 0, transfer: 0, total: 0, count: 0 };
      if (wsId === 'akun_1' && !entry.ws1) entry.ws1 = slot;
      else if (wsId === 'akun_2' && !entry.ws2) entry.ws2 = slot;
      catMap.set(key, entry);
    }

    for (const tx of periodTransactions) {
      const wsId = (tx.workspaceId || 'akun_1') as FinanceWorkspaceId;
      const key = `${tx.type}::${normalizeCompareKey(tx.categoryName)}`;
      const entry = catMap.get(key) || { key, type: tx.type, name: tx.categoryName };
      const slot =
        (wsId === 'akun_1' ? entry.ws1 : entry.ws2) || {
          id: tx.categoryId,
          name: tx.categoryName,
          cash: 0,
          transfer: 0,
          total: 0,
          count: 0,
        };
      if (tx.method === 'cash') slot.cash += tx.amount;
      else slot.transfer += tx.amount;
      slot.total += tx.amount;
      slot.count += 1;
      if (wsId === 'akun_1') entry.ws1 = slot;
      else entry.ws2 = slot;
      catMap.set(key, entry);
    }

    const categoryDiffs = Array.from(catMap.values())
      .filter((item) => (typeFilter === 'all' ? true : item.type === typeFilter))
      .map((item) => {
        const total1 = item.ws1?.total ?? 0;
        const total2 = item.ws2?.total ?? 0;
        const count1 = item.ws1?.count ?? 0;
        const count2 = item.ws2?.count ?? 0;
        const diff = total1 - total2;
        let status: 'only_1' | 'only_2' | 'amount_diff' | 'same' = 'same';
        if (item.ws1 && !item.ws2) status = 'only_1';
        else if (!item.ws1 && item.ws2) status = 'only_2';
        else if (diff !== 0 || count1 !== count2) status = 'amount_diff';
        return {
          ...item,
          total1,
          total2,
          count1,
          count2,
          diff,
          status,
        };
      })
      .filter((row) => (!q ? true : row.name.toLowerCase().includes(q)))
      .sort(
        (a, b) =>
          Math.abs(b.diff) - Math.abs(a.diff) ||
          a.type.localeCompare(b.type) ||
          a.name.localeCompare(b.name)
      );

    // 3. Transaction Pairing & Differences (Period-scoped, respecting type/method/search filters)
    const scopedComparisonTxs = periodTransactions
      .filter((tx) => (typeFilter === 'all' ? true : tx.type === typeFilter))
      .filter((tx) => (methodFilter === 'all' ? true : tx.method === methodFilter))
      .filter((tx) => {
        if (!q) return true;
        return (
          tx.title.toLowerCase().includes(q) ||
          tx.categoryName.toLowerCase().includes(q) ||
          tx.counterparty.toLowerCase().includes(q) ||
          tx.bankAccount.toLowerCase().includes(q) ||
          tx.referenceNo.toLowerCase().includes(q) ||
          tx.notes.toLowerCase().includes(q)
        );
      });

    const txList1 = scopedComparisonTxs.filter(
      (tx) => (tx.workspaceId || 'akun_1') === 'akun_1'
    );
    const txList2 = scopedComparisonTxs.filter((tx) => tx.workspaceId === 'akun_2');

    const used1 = new Set<string>();
    const used2 = new Set<string>();

    interface TxDiffRow {
      key: string;
      status: 'only_1' | 'only_2' | 'value_diff' | 'same';
      date: string;
      type: FinanceTransactionType;
      title: string;
      tx1?: FinanceTransaction;
      tx2?: FinanceTransaction;
      amount1: number;
      amount2: number;
      diff: number;
      diffReasons: string[];
    }

    const txDiffRows: TxDiffRow[] = [];

    // Index list2 for Pass 1 (Exact match: date + type + normalized title + amount + method)
    const exactBuckets2 = new Map<string, FinanceTransaction[]>();
    for (const tx2 of txList2) {
      const exactKey = `${tx2.date}::${tx2.type}::${normalizeCompareKey(tx2.title)}::${tx2.amount}::${tx2.method}`;
      const list = exactBuckets2.get(exactKey) || [];
      list.push(tx2);
      exactBuckets2.set(exactKey, list);
    }

    for (const tx1 of txList1) {
      const exactKey = `${tx1.date}::${tx1.type}::${normalizeCompareKey(tx1.title)}::${tx1.amount}::${tx1.method}`;
      const candidates = exactBuckets2.get(exactKey);
      if (candidates) {
        const matchIdx = candidates.findIndex((c) => !used2.has(c.id));
        if (matchIdx >= 0) {
          const tx2 = candidates[matchIdx];
          used1.add(tx1.id);
          used2.add(tx2.id);

          const detailNotes: string[] = [];
          if (
            normalizeCompareKey(tx1.categoryName) !== normalizeCompareKey(tx2.categoryName)
          ) {
            detailNotes.push(`Kategori beda (${tx1.categoryName} vs ${tx2.categoryName})`);
          }
          if (
            normalizeCompareKey(tx1.bankAccount) !== normalizeCompareKey(tx2.bankAccount)
          ) {
            detailNotes.push(
              `Kas/Rekening beda (${tx1.bankAccount || '—'} vs ${tx2.bankAccount || '—'})`
            );
          }

          txDiffRows.push({
            key: `pair-${tx1.id}-${tx2.id}`,
            status: detailNotes.length > 0 ? 'value_diff' : 'same',
            date: tx1.date,
            type: tx1.type,
            title: tx1.title,
            tx1,
            tx2,
            amount1: tx1.amount,
            amount2: tx2.amount,
            diff: 0,
            diffReasons:
              detailNotes.length > 0 ? detailNotes : ['Nominal, tanggal & metode identik'],
          });
        }
      }
    }

    // Pass 2: Same date + type + normalized title, differing amount or method/details
    const softBuckets2 = new Map<string, FinanceTransaction[]>();
    for (const tx2 of txList2) {
      if (used2.has(tx2.id)) continue;
      const softKey = `${tx2.date}::${tx2.type}::${normalizeCompareKey(tx2.title)}`;
      const list = softBuckets2.get(softKey) || [];
      list.push(tx2);
      softBuckets2.set(softKey, list);
    }

    for (const tx1 of txList1) {
      if (used1.has(tx1.id)) continue;
      const softKey = `${tx1.date}::${tx1.type}::${normalizeCompareKey(tx1.title)}`;
      const candidates = (softBuckets2.get(softKey) || []).filter((c) => !used2.has(c.id));
      if (candidates.length > 0) {
        candidates.sort(
          (a, b) => Math.abs(a.amount - tx1.amount) - Math.abs(b.amount - tx1.amount)
        );
        const tx2 = candidates[0];
        used1.add(tx1.id);
        used2.add(tx2.id);

        const diffReasons: string[] = [];
        if (tx1.amount !== tx2.amount) {
          diffReasons.push(`Nominal selisih ${formatSignedRupiah(tx1.amount - tx2.amount)}`);
        }
        if (tx1.method !== tx2.method) {
          diffReasons.push(
            `Metode beda (${tx1.method === 'cash' ? 'Cash' : 'Transfer'} vs ${
              tx2.method === 'cash' ? 'Cash' : 'Transfer'
            })`
          );
        }
        if (
          normalizeCompareKey(tx1.categoryName) !== normalizeCompareKey(tx2.categoryName)
        ) {
          diffReasons.push(`Kategori beda (${tx1.categoryName} vs ${tx2.categoryName})`);
        }
        if (
          normalizeCompareKey(tx1.bankAccount) !== normalizeCompareKey(tx2.bankAccount)
        ) {
          diffReasons.push(
            `Rekening beda (${tx1.bankAccount || '—'} vs ${tx2.bankAccount || '—'})`
          );
        }
        if (
          normalizeCompareKey(tx1.counterparty) !== normalizeCompareKey(tx2.counterparty)
        ) {
          diffReasons.push('Pihak terkait berbeda');
        }

        txDiffRows.push({
          key: `soft-${tx1.id}-${tx2.id}`,
          status: 'value_diff',
          date: tx1.date,
          type: tx1.type,
          title: tx1.title,
          tx1,
          tx2,
          amount1: tx1.amount,
          amount2: tx2.amount,
          diff: tx1.amount - tx2.amount,
          diffReasons:
            diffReasons.length > 0 ? diffReasons : ['Detail transaksi berbeda'],
        });
      }
    }

    // Pass 3: Unpaired remainder
    for (const tx1 of txList1) {
      if (used1.has(tx1.id)) continue;
      txDiffRows.push({
        key: `only1-${tx1.id}`,
        status: 'only_1',
        date: tx1.date,
        type: tx1.type,
        title: tx1.title,
        tx1,
        amount1: tx1.amount,
        amount2: 0,
        diff: tx1.amount,
        diffReasons: ['Hanya tercatat di Akun 1 (tidak ada pasangan di Akun 2)'],
      });
    }

    for (const tx2 of txList2) {
      if (used2.has(tx2.id)) continue;
      txDiffRows.push({
        key: `only2-${tx2.id}`,
        status: 'only_2',
        date: tx2.date,
        type: tx2.type,
        title: tx2.title,
        tx2,
        amount1: 0,
        amount2: tx2.amount,
        diff: -tx2.amount,
        diffReasons: ['Hanya tercatat di Akun 2 (tidak ada pasangan di Akun 1)'],
      });
    }

    txDiffRows.sort(
      (a, b) =>
        b.date.localeCompare(a.date) ||
        Math.abs(b.diff) - Math.abs(a.diff) ||
        a.title.localeCompare(b.title)
    );

    // 4. Internal Transfer Pairing & Differences
    const trList1 = periodTransfers.filter(
      (tr) => (tr.workspaceId || 'akun_1') === 'akun_1'
    );
    const trList2 = periodTransfers.filter((tr) => tr.workspaceId === 'akun_2');
    const trUsed1 = new Set<string>();
    const trUsed2 = new Set<string>();

    interface TransferDiffRow {
      key: string;
      status: 'only_1' | 'only_2' | 'value_diff' | 'same';
      date: string;
      routeLabel: string;
      tr1?: FinanceTransfer;
      tr2?: FinanceTransfer;
      amount1: number;
      amount2: number;
      diff: number;
      reason: string;
    }

    const transferDiffs: TransferDiffRow[] = [];
    for (const tr1 of trList1) {
      const exactMatch = trList2.find(
        (tr2) =>
          !trUsed2.has(tr2.id) &&
          tr2.date === tr1.date &&
          normalizeCompareKey(tr2.fromAccountName) === normalizeCompareKey(tr1.fromAccountName) &&
          normalizeCompareKey(tr2.toAccountName) === normalizeCompareKey(tr1.toAccountName) &&
          tr2.amount === tr1.amount
      );
      if (exactMatch) {
        trUsed1.add(tr1.id);
        trUsed2.add(exactMatch.id);
        transferDiffs.push({
          key: `tr-exact-${tr1.id}-${exactMatch.id}`,
          status: 'same',
          date: tr1.date,
          routeLabel: `${tr1.fromAccountName} → ${tr1.toAccountName}`,
          tr1,
          tr2: exactMatch,
          amount1: tr1.amount,
          amount2: exactMatch.amount,
          diff: 0,
          reason: 'Mutasi tanggal, jalur & nominal sama',
        });
      }
    }

    for (const tr1 of trList1) {
      if (trUsed1.has(tr1.id)) continue;
      const routeMatch = trList2.find(
        (tr2) =>
          !trUsed2.has(tr2.id) &&
          tr2.date === tr1.date &&
          normalizeCompareKey(tr2.fromAccountName) === normalizeCompareKey(tr1.fromAccountName) &&
          normalizeCompareKey(tr2.toAccountName) === normalizeCompareKey(tr1.toAccountName)
      );
      if (routeMatch) {
        trUsed1.add(tr1.id);
        trUsed2.add(routeMatch.id);
        transferDiffs.push({
          key: `tr-diff-${tr1.id}-${routeMatch.id}`,
          status: 'value_diff',
          date: tr1.date,
          routeLabel: `${tr1.fromAccountName} → ${tr1.toAccountName}`,
          tr1,
          tr2: routeMatch,
          amount1: tr1.amount,
          amount2: routeMatch.amount,
          diff: tr1.amount - routeMatch.amount,
          reason: `Nominal mutasi berbeda (${formatSignedRupiah(tr1.amount - routeMatch.amount)})`,
        });
      }
    }

    for (const tr1 of trList1) {
      if (trUsed1.has(tr1.id)) continue;
      transferDiffs.push({
        key: `tr-only1-${tr1.id}`,
        status: 'only_1',
        date: tr1.date,
        routeLabel: `${tr1.fromAccountName} → ${tr1.toAccountName}`,
        tr1,
        amount1: tr1.amount,
        amount2: 0,
        diff: tr1.amount,
        reason: 'Hanya tercatat di Akun 1',
      });
    }

    for (const tr2 of trList2) {
      if (trUsed2.has(tr2.id)) continue;
      transferDiffs.push({
        key: `tr-only2-${tr2.id}`,
        status: 'only_2',
        date: tr2.date,
        routeLabel: `${tr2.fromAccountName} → ${tr2.toAccountName}`,
        tr2,
        amount1: 0,
        amount2: tr2.amount,
        diff: -tr2.amount,
        reason: 'Hanya tercatat di Akun 2',
      });
    }

    transferDiffs.sort((a, b) => b.date.localeCompare(a.date) || Math.abs(b.diff) - Math.abs(a.diff));

    const only1TxCount = txDiffRows.filter((r) => r.status === 'only_1').length;
    const only2TxCount = txDiffRows.filter((r) => r.status === 'only_2').length;
    const valueDiffTxCount = txDiffRows.filter((r) => r.status === 'value_diff').length;
    const sameTxCount = txDiffRows.filter((r) => r.status === 'same').length;
    const txDiffCount = only1TxCount + only2TxCount + valueDiffTxCount;
    const accountDiffCount = accountDiffs.filter((r) => r.status !== 'same').length;
    const categoryDiffCount = categoryDiffs.filter((r) => r.status !== 'same').length;
    const transferDiffCount = transferDiffs.filter((r) => r.status !== 'same').length;
    const metricDiffCount = metricRows.filter((r) => r.diff !== 0).length;

    return {
      ws1Stats,
      ws2Stats,
      metricRows,
      accountDiffs,
      categoryDiffs,
      txDiffRows,
      transferDiffs,
      summaryCounts: {
        only1TxCount,
        only2TxCount,
        valueDiffTxCount,
        sameTxCount,
        txDiffCount,
        accountDiffCount,
        categoryDiffCount,
        transferDiffCount,
        metricDiffCount,
        totalDifferencesCount:
          txDiffCount + accountDiffCount + categoryDiffCount + transferDiffCount,
      },
    };
  }, [
    isSuperuser,
    effectiveWorkspace,
    financeData,
    accountBalances,
    categories,
    allTransactions,
    allObosEntries,
    periodTransactions,
    periodTransfers,
    periodMode,
    selectedMonth,
    isDateInActivePeriod,
    periodLabel,
    searchQuery,
    typeFilter,
    methodFilter,
  ]);

  const resolveKasbonCategoryId = useCallback(
    (dir: 'cairkan' | 'pelunasan', wsCats: FinanceCategory[]) => {
      const targetType: FinanceTransactionType =
        dir === 'pelunasan' ? 'pendapatan' : 'pengeluaran';
      const defaultIds =
        dir === 'pelunasan'
          ? ['fcat_inc_kasbon', 'ak2_fcat_inc_kasbon']
          : ['fcat_exp_kasbon', 'ak2_fcat_exp_kasbon'];
      const matched = wsCats.find(
        (c) =>
          c.type === targetType &&
          (defaultIds.includes(c.id) || c.name.toLowerCase().includes('kasbon'))
      );
      return matched?.id || '__auto_kasbon__';
    },
    []
  );

  const buildKasbonDefaultTitle = (dir: 'cairkan' | 'pelunasan', empName: string) =>
    dir === 'pelunasan'
      ? `Pelunasan Kasbon — ${empName}`
      : `Kasbon Karyawan — ${empName}`;

  // Transaction Modal Helpers
  const openCreateTxModal = (
    defaultType: FinanceTransactionType,
    presetMethod?: FinancePaymentMethod,
    presetCategoryId?: string
  ) => {
    if (isFinTxLocked) {
      onRequestFeatureUnlock?.('keuangan-transaksi');
      return;
    }
    const wsTarget: FinanceWorkspaceId = effectiveMutationWorkspace;
    const wsCats =
      effectiveWorkspace === 'all'
        ? categories.filter((c) => (c.workspaceId || 'akun_1') === wsTarget)
        : categories;
    const wsAccs =
      effectiveWorkspace === 'all'
        ? accounts.filter((a) => (a.workspaceId || 'akun_1') === wsTarget)
        : accounts;
    const matchingCats = wsCats.filter((c) => c.type === defaultType);
    const chosenMethod: FinancePaymentMethod =
      presetMethod ?? (defaultType === 'pendapatan' ? 'transfer' : 'cash');
    const matchingAccounts = wsAccs.filter((a) =>
      chosenMethod === 'cash' ? a.kind === 'cash' : a.kind === 'rekening'
    );

    if (!payrollOverview) {
      void loadPayrollOverview();
    }

    setEditingTx(null);
    setEditingObos(null);
    setTxModalMode(defaultType);
    setTxType(defaultType);
    setTxMethod(chosenMethod);
    setTxDate(getTodayDateStr());
    setTxCategoryId(
      presetCategoryId && matchingCats.some((c) => c.id === presetCategoryId)
        ? presetCategoryId
        : matchingCats[0]?.id || ''
    );
    setTxAccountId(matchingAccounts[0]?.id || '');
    setTxTitle('');
    setTxTitleDirty(false);
    setTxCounterparty('');
    setTxReferenceNo('');
    setTxAmount(0);
    setTxNotes('');
    setKasbonDirection('cairkan');
    setKasbonEmpId(activeEmployees[0]?.id || '');
    setKasbonPayrollMonth(periodMode === 'month' ? selectedMonth : getCurrentYearMonth());
    setKasbonSyncPayroll(true);
    setObosEntryType('masuk');
    setObosRecordInLedger(false);
    setObosLedgerTxType('pendapatan');
    setObosCategoryId('');
    setTxModalError(null);
    setTxModalOpen(true);
  };

  const openEditTxModal = (tx: FinanceTransaction) => {
    if (isFinTxLocked) {
      onRequestFeatureUnlock?.('keuangan-transaksi');
      return;
    }
    const wsTarget: FinanceWorkspaceId = tx.workspaceId || effectiveMutationWorkspace;
    if (effectiveWorkspace === 'all') {
      setTargetMutationWorkspace(wsTarget);
    }
    const wsAccs =
      effectiveWorkspace === 'all'
        ? accounts.filter((a) => (a.workspaceId || 'akun_1') === wsTarget)
        : accounts;
    const matchingAccounts = wsAccs.filter((a) =>
      tx.method === 'cash' ? a.kind === 'cash' : a.kind === 'rekening'
    );
    setEditingTx(tx);
    setEditingObos(null);
    setTxModalMode(tx.type);
    setTxType(tx.type);
    setTxMethod(tx.method);
    setTxDate(tx.date);
    setTxCategoryId(tx.categoryId);
    setTxAccountId(tx.accountId || matchingAccounts[0]?.id || '');
    setTxTitle(tx.title);
    setTxTitleDirty(true);
    setTxCounterparty(tx.counterparty);
    setTxReferenceNo(tx.referenceNo);
    setTxAmount(tx.amount);
    setTxNotes(tx.notes);
    setTxModalError(null);
    setTxModalOpen(true);
  };

  const handleTxModeSwitch = (
    nextMode: 'pendapatan' | 'pengeluaran' | 'kasbon' | 'obos' | 'gaji'
  ) => {
    setTxModalError(null);
    if (nextMode === 'gaji') {
      if (!payrollOverview) {
        void loadPayrollOverview();
      }
      const defaultYm =
        salaryYearMonth || (periodMode === 'month' ? selectedMonth : getCurrentYearMonth());
      const calcMap = computeSalaryMapForMonth(defaultYm);
      const chosenEmpId =
        salaryEmpId && activeEmployees.some((e) => e.id === salaryEmpId)
          ? salaryEmpId
          : activeEmployees.find((e) => calcMap.get(e.id)?.status !== 'dibayar')?.id ||
            activeEmployees[0]?.id ||
            '';
      const matchedSalaryCat = mutationExpenseCategories.find(
        (c) => c.id === 'fcat_exp_gaji' || c.name.toLowerCase().includes('gaji')
      );
      setTxModalMode('gaji');
      setTxType('pengeluaran');
      setSalaryYearMonth(defaultYm);
      setSalaryEmpId(chosenEmpId);
      setTxCategoryId(matchedSalaryCat?.id || '__auto_gaji__');
      setSalaryMarkPaid(true);
      applySalaryDefaults(chosenEmpId, defaultYm, calcMap);
      return;
    }

    if (nextMode === 'kasbon') {
      if (!payrollOverview) {
        void loadPayrollOverview();
      }
      const nextType: FinanceTransactionType =
        kasbonDirection === 'pelunasan' ? 'pendapatan' : 'pengeluaran';
      const chosenEmpId = kasbonEmpId || activeEmployees[0]?.id || '';
      const emp = activeEmployees.find((e) => e.id === chosenEmpId);
      setTxModalMode('kasbon');
      setTxType(nextType);
      setKasbonEmpId(chosenEmpId);
      setTxCategoryId(resolveKasbonCategoryId(kasbonDirection, mutationCategories));
      if (!txTitleDirty || !txTitle.trim() || txModalMode === 'gaji') {
        setTxTitle(emp ? buildKasbonDefaultTitle(kasbonDirection, emp.name) : '');
        setTxTitleDirty(false);
      }
      return;
    }

    if (nextMode === 'obos') {
      if (isFinObosLocked) {
        onRequestFeatureUnlock?.('keuangan-obos');
        return;
      }
      setTxModalMode('obos');
      const nextDefaultLedgerType: FinanceTransactionType =
        obosEntryType === 'masuk' ? 'pendapatan' : 'pengeluaran';
      setObosLedgerTxType(nextDefaultLedgerType);
      const matchingCats = mutationCategories.filter((c) => c.type === nextDefaultLedgerType);
      const preferredCat = matchingCats.find((c) => {
        const lower = c.name.toLowerCase();
        if (obosEntryType === 'cicilan') return /cicil|angsuran|kredit|operasional/.test(lower);
        return /pinjam|obos|kasbon|piutang|hutang|lainnya/.test(lower);
      });
      setObosCategoryId(preferredCat?.id || matchingCats[0]?.id || '');
      if (!txAccountId) {
        const chosenMethod: FinancePaymentMethod =
          mutationBankAccounts.length > 0 ? 'transfer' : 'cash';
        setTxMethod(chosenMethod);
        setTxAccountId(
          (chosenMethod === 'cash'
            ? mutationCashAccounts[0]?.id
            : mutationBankAccounts[0]?.id) ||
            mutationAccounts[0]?.id ||
            ''
        );
      }
      if (!txTitleDirty) {
        setTxTitle('');
      }
      return;
    }

    const wasSpecialAutoMode = txModalMode === 'gaji' || txModalMode === 'kasbon';
    setTxModalMode(nextMode);
    setTxType(nextMode);
    const matching = mutationCategories.filter((c) => c.type === nextMode);
    if (
      txCategoryId === '__auto_kasbon__' ||
      txCategoryId === '__auto_gaji__' ||
      !matching.some((c) => c.id === txCategoryId)
    ) {
      setTxCategoryId(matching[0]?.id || '');
    }
    if (!txTitleDirty || wasSpecialAutoMode) {
      if (!txTitleDirty) {
        setTxTitle('');
      }
    }
  };

  const handleKasbonDirectionSwitch = (nextDir: 'cairkan' | 'pelunasan') => {
    setKasbonDirection(nextDir);
    setTxModalError(null);
    const nextType: FinanceTransactionType =
      nextDir === 'pelunasan' ? 'pendapatan' : 'pengeluaran';
    setTxType(nextType);
    setTxCategoryId(resolveKasbonCategoryId(nextDir, mutationCategories));
    if (!txTitleDirty) {
      const emp = activeEmployees.find((e) => e.id === kasbonEmpId);
      setTxTitle(emp ? buildKasbonDefaultTitle(nextDir, emp.name) : '');
    }
  };

  const handleKasbonEmployeeChange = (nextEmpId: string) => {
    setKasbonEmpId(nextEmpId);
    setTxModalError(null);
    if (!txTitleDirty) {
      const emp = activeEmployees.find((e) => e.id === nextEmpId);
      setTxTitle(emp ? buildKasbonDefaultTitle(kasbonDirection, emp.name) : '');
    }
  };

  const handleTxMethodSwitch = (nextMethod: FinancePaymentMethod) => {
    setTxMethod(nextMethod);
    setTxModalError(null);
    const list = nextMethod === 'cash' ? mutationCashAccounts : mutationBankAccounts;
    if (!list.some((a) => a.id === txAccountId)) {
      setTxAccountId(list[0]?.id || '');
    }
  };

  const handleSwitchTargetWorkspaceInModal = (nextWs: FinanceWorkspaceId) => {
    setTargetMutationWorkspace(nextWs);
    const wsCats =
      effectiveWorkspace === 'all'
        ? categories.filter((c) => (c.workspaceId || 'akun_1') === nextWs)
        : categories;
    const wsAccs =
      effectiveWorkspace === 'all'
        ? accounts.filter((a) => (a.workspaceId || 'akun_1') === nextWs)
        : accounts;
    if (txModalOpen) {
      if (!editingTx && !editingObos && txModalMode === 'kasbon') {
        setTxCategoryId(resolveKasbonCategoryId(kasbonDirection, wsCats));
      } else if (!editingTx && !editingObos && txModalMode === 'gaji') {
        const expCats = wsCats.filter((c) => c.type === 'pengeluaran');
        const matchedSalaryCat = expCats.find(
          (c) => c.id === 'fcat_exp_gaji' || c.name.toLowerCase().includes('gaji')
        );
        setTxCategoryId(matchedSalaryCat?.id || '__auto_gaji__');
      } else if (!editingTx && (editingObos || txModalMode === 'obos')) {
        const obosCats = wsCats.filter((c) => c.type === obosLedgerTxType);
        setObosCategoryId(obosCats[0]?.id || '');
      } else {
        const cats = wsCats.filter((c) => c.type === txType);
        setTxCategoryId(cats[0]?.id || '');
      }
      const accs = wsAccs.filter((a) =>
        txMethod === 'cash' ? a.kind === 'cash' : a.kind === 'rekening'
      );
      setTxAccountId(accs[0]?.id || wsAccs[0]?.id || '');
    }
    if (transferModalOpen) {
      const cashList = wsAccs.filter((a) => a.kind === 'cash');
      const bankList = wsAccs.filter((a) => a.kind === 'rekening');
      if (transferPreset === 'cash-to-bank') {
        setTrFromAccountId(cashList[0]?.id || wsAccs[0]?.id || '');
        setTrToAccountId(bankList[0]?.id || wsAccs[1]?.id || '');
      } else if (transferPreset === 'bank-to-cash') {
        setTrFromAccountId(bankList[0]?.id || wsAccs[0]?.id || '');
        setTrToAccountId(cashList[0]?.id || wsAccs[1]?.id || '');
      } else {
        setTrFromAccountId(bankList[0]?.id || wsAccs[0]?.id || '');
        setTrToAccountId(bankList[1]?.id || bankList[0]?.id || '');
      }
    }
  };

  // Rekapan Obos computed summary (matches Excel sheet "rekapan obos" 1:1 without double-counting)
  const obosSummary = useMemo(() => {
    const linkedTxIds = new Set(
      allObosEntries.map((o) => o.linkedTransactionId).filter(Boolean) as string[]
    );
    const q = searchQuery.trim().toLowerCase();

    type ObosCombinedItem = {
      id: string;
      source: 'obos' | 'jurnal';
      entryType: FinanceObosEntryType;
      date: string;
      title: string;
      amount: number;
      notes: string;
      workspaceId: FinanceWorkspaceId;
      linkedTransactionId?: string;
      sortKey: string;
      rawObos?: FinanceObosEntry;
      rawTx?: FinanceTransaction;
    };

    const directItems: ObosCombinedItem[] = allObosEntries.map((o) => ({
      id: o.id,
      source: 'obos',
      entryType: o.entryType,
      date: o.date,
      title: o.title,
      amount: o.amount,
      notes: o.notes,
      workspaceId: o.workspaceId || 'akun_1',
      linkedTransactionId: o.linkedTransactionId,
      sortKey: `${o.date}_${o.createdAt || o.id}`,
      rawObos: o,
    }));

    const legacyPinjamanItems: ObosCombinedItem[] = allTransactions
      .filter(
        (tx) =>
          !linkedTxIds.has(tx.id) &&
          tx.type === 'pengeluaran' &&
          isLoanOrKasbonTx(tx) &&
          !isInstallmentTx(tx)
      )
      .map((tx) => ({
        id: `tx_${tx.id}`,
        source: 'jurnal',
        entryType: 'pinjaman',
        date: tx.date,
        title: tx.title,
        amount: tx.amount,
        notes: tx.notes,
        workspaceId: tx.workspaceId || 'akun_1',
        sortKey: `${tx.date}_${tx.createdAt || tx.id}`,
        rawTx: tx,
      }));

    const legacyMasukItems: ObosCombinedItem[] = allTransactions
      .filter(
        (tx) =>
          !linkedTxIds.has(tx.id) &&
          tx.type === 'pendapatan' &&
          isLoanOrKasbonTx(tx)
      )
      .map((tx) => ({
        id: `tx_${tx.id}`,
        source: 'jurnal',
        entryType: 'masuk',
        date: tx.date,
        title: tx.title,
        amount: tx.amount,
        notes: tx.notes,
        workspaceId: tx.workspaceId || 'akun_1',
        sortKey: `${tx.date}_${tx.createdAt || tx.id}`,
        rawTx: tx,
      }));

    const legacyCicilanPeriodItems: ObosCombinedItem[] = periodTransactions
      .filter(
        (tx) =>
          !linkedTxIds.has(tx.id) &&
          tx.type === 'pengeluaran' &&
          isInstallmentTx(tx)
      )
      .map((tx) => ({
        id: `tx_${tx.id}`,
        source: 'jurnal',
        entryType: 'cicilan',
        date: tx.date,
        title: tx.title,
        amount: tx.amount,
        notes: tx.notes,
        workspaceId: tx.workspaceId || 'akun_1',
        sortKey: `${tx.date}_${tx.createdAt || tx.id}`,
        rawTx: tx,
      }));

    const pinjamanItems = [
      ...directItems.filter((i) => i.entryType === 'pinjaman'),
      ...legacyPinjamanItems,
    ].sort((a, b) => a.sortKey.localeCompare(b.sortKey));

    const masukItems = [
      ...directItems.filter((i) => i.entryType === 'masuk'),
      ...legacyMasukItems,
    ].sort((a, b) => a.sortKey.localeCompare(b.sortKey));

    const cicilanPeriodItems = [
      ...directItems.filter(
        (i) => i.entryType === 'cicilan' && isDateInActivePeriod(i.date)
      ),
      ...legacyCicilanPeriodItems,
    ].sort((a, b) => a.sortKey.localeCompare(b.sortKey));

    const totalPinjaman = pinjamanItems.reduce((sum, item) => sum + item.amount, 0);
    const totalMasuk = masukItems.reduce((sum, item) => sum + item.amount, 0);
    const sisaPinjaman = totalPinjaman - totalMasuk;
    const totalCicilan = cicilanPeriodItems.reduce((sum, item) => sum + item.amount, 0);

    const rowCount = Math.max(10, masukItems.length);
    let runningRemaining = totalPinjaman;
    const sheetMasukRows: Array<{
      no: number;
      item: ObosCombinedItem | null;
      remainingAfter: number;
    }> = [];
    for (let i = 0; i < rowCount; i++) {
      const rep = masukItems[i] ?? null;
      if (rep) {
        runningRemaining -= rep.amount;
      }
      sheetMasukRows.push({
        no: i + 1,
        item: rep,
        remainingAfter: runningRemaining,
      });
    }

    const legacyAllCicilanItems: ObosCombinedItem[] = allTransactions
      .filter(
        (tx) =>
          !linkedTxIds.has(tx.id) &&
          tx.type === 'pengeluaran' &&
          isInstallmentTx(tx)
      )
      .map((tx) => ({
        id: `tx_${tx.id}`,
        source: 'jurnal',
        entryType: 'cicilan',
        date: tx.date,
        title: tx.title,
        amount: tx.amount,
        notes: tx.notes,
        workspaceId: tx.workspaceId || 'akun_1',
        sortKey: `${tx.date}_${tx.createdAt || tx.id}`,
        rawTx: tx,
      }));

    const manageableItems = [
      ...pinjamanItems,
      ...masukItems,
      ...directItems.filter((i) => i.entryType === 'cicilan'),
      ...legacyAllCicilanItems,
    ]
      .filter((item) => (obosFilterType === 'all' ? true : item.entryType === obosFilterType))
      .filter((item) => {
        if (!q) return true;
        return (
          item.title.toLowerCase().includes(q) ||
          item.notes.toLowerCase().includes(q) ||
          item.date.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.sortKey.localeCompare(a.sortKey));

    return {
      pinjamanItems,
      masukItems,
      cicilanPeriodItems,
      totalPinjaman,
      totalMasuk,
      sisaPinjaman,
      totalCicilan,
      sheetMasukRows,
      manageableItems,
      totalEntryCount:
        pinjamanItems.length +
        masukItems.length +
        directItems.filter((i) => i.entryType === 'cicilan').length +
        legacyAllCicilanItems.length,
    };
  }, [
    allObosEntries,
    allTransactions,
    periodTransactions,
    isDateInActivePeriod,
    searchQuery,
    obosFilterType,
  ]);

  const applyObosTypeDefaults = useCallback(
    (nextType: FinanceObosEntryType, wsTarget: FinanceWorkspaceId) => {
      const defaultTxType: FinanceTransactionType =
        nextType === 'masuk' ? 'pendapatan' : 'pengeluaran';
      setObosLedgerTxType(defaultTxType);
      const wsCats =
        effectiveWorkspace === 'all'
          ? categories.filter((c) => (c.workspaceId || 'akun_1') === wsTarget)
          : categories;
      const wsAccs =
        effectiveWorkspace === 'all'
          ? accounts.filter((a) => (a.workspaceId || 'akun_1') === wsTarget)
          : accounts;
      const matchingCats = wsCats.filter((c) => c.type === defaultTxType);
      const preferredCat = matchingCats.find((c) => {
        const lower = c.name.toLowerCase();
        if (nextType === 'cicilan') return /cicil|angsuran|kredit|operasional/.test(lower);
        return /pinjam|obos|kasbon|piutang|hutang|lainnya/.test(lower);
      });
      setObosCategoryId(preferredCat?.id || matchingCats[0]?.id || '');
      const bankList = wsAccs.filter((a) => a.kind === 'rekening');
      const cashList = wsAccs.filter((a) => a.kind === 'cash');
      const chosenMethod: FinancePaymentMethod = bankList.length > 0 ? 'transfer' : 'cash';
      setTxMethod(chosenMethod);
      setTxAccountId((chosenMethod === 'cash' ? cashList[0]?.id : bankList[0]?.id) || wsAccs[0]?.id || '');
    },
    [accounts, categories, effectiveWorkspace]
  );

  const openCreateObosModal = (presetType: FinanceObosEntryType = 'masuk') => {
    if (isFinObosLocked) {
      onRequestFeatureUnlock?.('keuangan-obos');
      return;
    }
    const wsTarget: FinanceWorkspaceId = effectiveMutationWorkspace;
    setEditingTx(null);
    setEditingObos(null);
    setTxModalMode('obos');
    setObosEntryType(presetType);
    setTxDate(getTodayDateStr());
    setTxTitle('');
    setTxTitleDirty(false);
    setTxAmount(0);
    setTxNotes('');
    setObosRecordInLedger(false);
    setTxReferenceNo('');
    setTxModalError(null);
    applyObosTypeDefaults(presetType, wsTarget);
    setTxModalOpen(true);
  };

  const openEditObosModal = (entry: FinanceObosEntry) => {
    if (isFinObosLocked) {
      onRequestFeatureUnlock?.('keuangan-obos');
      return;
    }
    const wsTarget: FinanceWorkspaceId = entry.workspaceId || effectiveMutationWorkspace;
    if (effectiveWorkspace === 'all') {
      setTargetMutationWorkspace(wsTarget);
    }
    setEditingTx(null);
    setEditingObos(entry);
    setTxModalMode('obos');
    setObosEntryType(entry.entryType);
    setTxDate(entry.date);
    setTxTitle(entry.title);
    setTxTitleDirty(true);
    setTxAmount(entry.amount);
    setTxNotes(entry.notes);
    setObosRecordInLedger(false);
    setTxReferenceNo('');
    setTxModalError(null);
    applyObosTypeDefaults(entry.entryType, wsTarget);
    setTxModalOpen(true);
  };

  const handleSaveTransaction = async (e: React.FormEvent) => {
    e.preventDefault();
    const isObosMode = Boolean(editingObos) || (!editingTx && txModalMode === 'obos');
    const isKasbonMode = !editingTx && !editingObos && txModalMode === 'kasbon';
    const isGajiMode = !editingTx && !editingObos && txModalMode === 'gaji';
    setTxModalError(null);

    if (isGajiMode) {
      if (!salaryEmpId) {
        const msg = 'Pilih karyawan yang akan dibayarkan gajinya.';
        setTxModalError(msg);
        setErrorMessage(msg);
        return;
      }
      if (!txAccountId) {
        const msg = 'Pilih sumber Kas Tunai atau Rekening Bank perusahaan.';
        setTxModalError(msg);
        setErrorMessage(msg);
        return;
      }
      if (!txAmount || txAmount <= 0) {
        const msg = 'Nominal gaji yang dibayarkan harus lebih dari Rp 0.';
        setTxModalError(msg);
        setErrorMessage(msg);
        return;
      }

      setSavingTx(true);
      setErrorMessage(null);
      setBannerMessage(null);
      try {
        const result = await payEmployeeSalaryFromFinance(adminToken, {
          employeeId: salaryEmpId,
          yearMonth: salaryYearMonth,
          date: txDate,
          method: txMethod,
          accountId: txAccountId,
          categoryId:
            txCategoryId && txCategoryId !== '__auto_gaji__' ? txCategoryId : undefined,
          title: txTitle.trim() || undefined,
          referenceNo: txReferenceNo.trim() || undefined,
          amount: Math.round(txAmount),
          notes: txNotes.trim() || undefined,
          markPayrollPaid: salaryMarkPaid,
          workspaceId: effectiveMutationWorkspace,
        });

        setFinanceData((prev) =>
          prev
            ? {
                ...prev,
                categories: result.categoryCreated
                  ? [...prev.categories, result.categoryCreated]
                  : prev.categories,
                transactions: [...prev.transactions, result.transaction],
              }
            : prev
        );
        if (effectiveWorkspace === 'all') {
          void loadFinanceData({ silent: true });
        }

        if (result.payrollStatus) {
          const updatedStatus = result.payrollStatus;
          setPayrollOverview((prev) => {
            if (!prev) return prev;
            const idx = prev.statuses.findIndex(
              (s) =>
                s.employeeId === updatedStatus.employeeId &&
                s.yearMonth === updatedStatus.yearMonth
            );
            const nextStatuses = [...prev.statuses];
            if (idx >= 0) nextStatuses[idx] = updatedStatus;
            else nextStatuses.push(updatedStatus);
            return { ...prev, statuses: nextStatuses };
          });
        }

        const empName =
          activeEmployees.find((emp) => emp.id === salaryEmpId)?.name || 'Karyawan';
        setBannerMessage(
          `Pembayaran gaji ${empName} (${formatIndonesianMonth(
            salaryYearMonth
          )}) sebesar ${formatRupiah(result.transaction.amount)} tercatat di Pengeluaran${
            result.payrollStatus ? ' & status Rekap Gaji ditandai Dibayar' : ''
          }.`
        );
        setTxModalOpen(false);
      } catch (err) {
        if (err instanceof AdminModeUnauthorizedError) {
          onExitAdminMode();
          return;
        }
        const msg =
          err instanceof Error ? err.message : 'Gagal menyimpan pembayaran gaji karyawan.';
        setTxModalError(msg);
        setErrorMessage(msg);
      } finally {
        setSavingTx(false);
      }
      return;
    }

    if (isObosMode) {
      if (!txTitle.trim() || txAmount <= 0) {
        const msg = 'Keterangan dan nominal lebih dari Rp 0 wajib diisi.';
        setTxModalError(msg);
        setErrorMessage(msg);
        return;
      }
      if (!editingObos && obosRecordInLedger && !txAccountId) {
        const msg = 'Pilih Kas Tunai atau Rekening Bank jika ikut dicatat ke Buku Kas.';
        setTxModalError(msg);
        setErrorMessage(msg);
        return;
      }
      setSavingTx(true);
      setErrorMessage(null);
      setBannerMessage(null);
      const targetWs: FinanceWorkspaceId = editingObos
        ? editingObos.workspaceId || effectiveMutationWorkspace
        : effectiveMutationWorkspace;

      try {
        if (editingObos) {
          const updated = await updateFinanceObosEntry(adminToken, editingObos.id, {
            entryType: obosEntryType,
            date: txDate,
            title: txTitle.trim(),
            amount: Math.round(txAmount),
            notes: txNotes.trim(),
            workspaceId: targetWs,
          });
          setFinanceData((prev) =>
            prev
              ? {
                  ...prev,
                  obosEntries: (prev.obosEntries ?? []).map((item) =>
                    item.id === updated.id ? updated : item
                  ),
                }
              : prev
          );
          setBannerMessage(`Entri rekapan obos "${updated.title}" berhasil diperbarui.`);
        } else {
          const result = await createFinanceObosEntry(adminToken, {
            entryType: obosEntryType,
            date: txDate,
            title: txTitle.trim(),
            amount: Math.round(txAmount),
            notes: txNotes.trim(),
            recordInLedger: obosRecordInLedger,
            ledgerTxType: obosRecordInLedger ? obosLedgerTxType : undefined,
            method: obosRecordInLedger ? txMethod : undefined,
            accountId: obosRecordInLedger ? txAccountId : undefined,
            categoryId: obosRecordInLedger && obosCategoryId ? obosCategoryId : undefined,
            referenceNo: obosRecordInLedger ? txReferenceNo.trim() : undefined,
            workspaceId: targetWs,
          });
          setFinanceData((prev) =>
            prev
              ? {
                  ...prev,
                  categories: result.categoryCreated
                    ? [...prev.categories, result.categoryCreated]
                    : prev.categories,
                  transactions: result.transaction
                    ? [...prev.transactions, result.transaction]
                    : prev.transactions,
                  obosEntries: [...(prev.obosEntries ?? []), result.entry],
                }
              : prev
          );
          setBannerMessage(
            `Rekapan Obos "${result.entry.title}" (${formatRupiah(result.entry.amount)}) berhasil disimpan${
              result.transaction ? ` & tercatat di ${result.transaction.bankAccount}` : ''
            }.`
          );
        }
        if (effectiveWorkspace === 'all') {
          void loadFinanceData({ silent: true });
        }
        setLedgerTab('rekapan-obos');
        setTxModalOpen(false);
      } catch (err) {
        if (err instanceof AdminModeUnauthorizedError) {
          onExitAdminMode();
          return;
        }
        const msg = err instanceof Error ? err.message : 'Gagal menyimpan entri rekapan obos.';
        setTxModalError(msg);
        setErrorMessage(msg);
      } finally {
        setSavingTx(false);
      }
      return;
    }

    if (isKasbonMode) {
      if (!kasbonEmpId) {
        const msg = 'Pilih karyawan untuk mencatat transaksi kasbon.';
        setTxModalError(msg);
        setErrorMessage(msg);
        return;
      }
      if (!txAccountId || txAmount <= 0) {
        const msg = 'Sumber/tujuan Kas atau Rekening dan nominal lebih dari Rp 0 wajib diisi.';
        setTxModalError(msg);
        setErrorMessage(msg);
        return;
      }
      setSavingTx(true);
      setErrorMessage(null);
      setBannerMessage(null);
      const targetWs: FinanceWorkspaceId = effectiveMutationWorkspace;
      try {
        const result = await payEmployeeKasbonFromFinance(adminToken, {
          employeeId: kasbonEmpId,
          direction: kasbonDirection,
          yearMonth: kasbonPayrollMonth || txDate.slice(0, 7),
          date: txDate,
          method: txMethod,
          accountId: txAccountId,
          categoryId:
            txCategoryId && txCategoryId !== '__auto_kasbon__' ? txCategoryId : undefined,
          title: txTitle.trim() || undefined,
          referenceNo: txReferenceNo.trim() || undefined,
          amount: Math.round(txAmount),
          notes: txNotes.trim() || undefined,
          syncToPayrollDeduction:
            kasbonDirection === 'cairkan' ? kasbonSyncPayroll : false,
          workspaceId: targetWs,
        });

        setFinanceData((prev) =>
          prev
            ? {
                ...prev,
                categories: result.categoryCreated
                  ? [...prev.categories, result.categoryCreated]
                  : prev.categories,
                transactions: [...prev.transactions, result.transaction],
              }
            : prev
        );
        if (result.payrollAdjustment) {
          const addedAdj = result.payrollAdjustment;
          setPayrollOverview((prev) =>
            prev
              ? {
                  ...prev,
                  adjustments: [...prev.adjustments, addedAdj],
                }
              : prev
          );
        }
        const empName =
          activeEmployees.find((emp) => emp.id === kasbonEmpId)?.name || 'Karyawan';
        const effectiveYm = kasbonPayrollMonth || txDate.slice(0, 7);
        setBannerMessage(
          kasbonDirection === 'pelunasan'
            ? `Pelunasan kasbon ${empName} sebesar ${formatRupiah(
                result.transaction.amount
              )} tercatat masuk ke ${result.transaction.bankAccount}.`
            : `Kasbon karyawan ${empName} sebesar ${formatRupiah(
                result.transaction.amount
              )} tercatat dari ${result.transaction.bankAccount}${
                result.payrollAdjustment
                  ? ` & masuk potongan Rekap Gaji ${formatIndonesianMonth(effectiveYm)}`
                  : ''
              }.`
        );
        if (effectiveWorkspace === 'all') {
          void loadFinanceData({ silent: true });
        }
        setTxModalOpen(false);
      } catch (err) {
        if (err instanceof AdminModeUnauthorizedError) {
          onExitAdminMode();
          return;
        }
        const msg = err instanceof Error ? err.message : 'Gagal menyimpan transaksi kasbon karyawan.';
        setTxModalError(msg);
        setErrorMessage(msg);
      } finally {
        setSavingTx(false);
      }
      return;
    }

    if (!txTitle.trim() || !txCategoryId || !txAccountId || txAmount <= 0) {
      const msg =
        'Keterangan transaksi, kategori, kas/rekening tujuan, dan nominal lebih dari Rp 0 wajib diisi.';
      setTxModalError(msg);
      setErrorMessage(msg);
      return;
    }
    setSavingTx(true);
    setErrorMessage(null);
    setBannerMessage(null);
    const targetWs: FinanceWorkspaceId = editingTx
      ? editingTx.workspaceId || effectiveMutationWorkspace
      : effectiveMutationWorkspace;
    try {
      if (editingTx) {
        const updated = await updateFinanceTransaction(adminToken, editingTx.id, {
          date: txDate,
          type: txType,
          method: txMethod,
          categoryId: txCategoryId,
          accountId: txAccountId,
          title: txTitle.trim(),
          counterparty: txCounterparty.trim(),
          referenceNo: txReferenceNo.trim(),
          amount: Math.round(txAmount),
          notes: txNotes.trim(),
          workspaceId: targetWs,
        });
        setFinanceData((prev) =>
          prev
            ? {
                ...prev,
                transactions: prev.transactions.map((t) =>
                  t.id === updated.id ? updated : t
                ),
              }
            : prev
        );
        setBannerMessage(`Transaksi "${updated.title}" berhasil diperbarui.`);
      } else {
        const created = await createFinanceTransaction(adminToken, {
          date: txDate,
          type: txType,
          method: txMethod,
          categoryId: txCategoryId,
          accountId: txAccountId,
          title: txTitle.trim(),
          counterparty: txCounterparty.trim(),
          referenceNo: txReferenceNo.trim(),
          amount: Math.round(txAmount),
          notes: txNotes.trim(),
          workspaceId: targetWs,
        });
        setFinanceData((prev) =>
          prev
            ? {
                ...prev,
                transactions: [...prev.transactions, created],
              }
            : prev
        );
        setBannerMessage(
          `${created.type === 'pendapatan' ? 'Pendapatan' : 'Pengeluaran'} via ${
            created.bankAccount
          } sebesar ${formatRupiah(created.amount)} berhasil dicatat.`
        );
      }
      if (effectiveWorkspace === 'all') {
        void loadFinanceData({ silent: true });
      }
      setTxModalOpen(false);
    } catch (err) {
      if (err instanceof AdminModeUnauthorizedError) {
        onExitAdminMode();
        return;
      }
      const msg = err instanceof Error ? err.message : 'Gagal menyimpan transaksi keuangan.';
      setTxModalError(msg);
      setErrorMessage(msg);
    } finally {
      setSavingTx(false);
    }
  };

  // Integrated Bayar Gaji Karyawan Helpers (inside Catat Transaksi Keuangan)
  const applySalaryDefaults = useCallback(
    (empId: string, ym: string, calcMap: Map<string, EmployeePayrollCalculation>) => {
      const emp = activeEmployees.find((e) => e.id === empId);
      const calc = calcMap.get(empId);
      const preferredMethod: FinancePaymentMethod =
        calc?.profile.paymentMethod === 'tunai' && mutationCashAccounts.length > 0
          ? 'cash'
          : mutationBankAccounts.length > 0
          ? 'transfer'
          : 'cash';
      const accList =
        preferredMethod === 'cash' ? mutationCashAccounts : mutationBankAccounts;
      setTxMethod(preferredMethod);
      setTxAccountId(accList[0]?.id || mutationAccounts[0]?.id || '');
      setTxAmount(calc?.netSalary ?? 0);
      setTxTitle(
        emp ? `Pembayaran Gaji ${formatIndonesianMonth(ym)} — ${emp.name}` : ''
      );
      setTxTitleDirty(false);
      if (calc?.profile.paymentMethod === 'transfer' && calc.profile.bankName) {
        const destInfo = [
          calc.profile.bankName,
          calc.profile.bankAccountNumber,
          calc.profile.bankAccountHolder ? `a/n ${calc.profile.bankAccountHolder}` : '',
        ]
          .filter(Boolean)
          .join(' ');
        setTxNotes(`Transfer gaji ke ${destInfo}`);
      } else {
        setTxNotes(
          emp ? `Pembayaran gaji ${emp.name} periode ${formatIndonesianMonth(ym)}` : ''
        );
      }
    },
    [activeEmployees, mutationAccounts, mutationBankAccounts, mutationCashAccounts]
  );

  const handleSalaryEmployeeOrMonthChange = (nextEmpId: string, nextYm: string) => {
    const calcMap = computeSalaryMapForMonth(nextYm);
    setSalaryEmpId(nextEmpId);
    setSalaryYearMonth(nextYm);
    setTxModalError(null);
    applySalaryDefaults(nextEmpId, nextYm, calcMap);
  };

  // Internal Transfer Modal Helpers
  const applyTransferPreset = (preset: TransferPreset) => {
    setTransferPreset(preset);
    setTransferModalError(null);
    if (preset === 'cash-to-bank') {
      setTrFromAccountId(mutationCashAccounts[0]?.id || mutationAccounts[0]?.id || '');
      setTrToAccountId(mutationBankAccounts[0]?.id || mutationAccounts[1]?.id || '');
    } else if (preset === 'bank-to-cash') {
      setTrFromAccountId(mutationBankAccounts[0]?.id || mutationAccounts[0]?.id || '');
      setTrToAccountId(mutationCashAccounts[0]?.id || mutationAccounts[1]?.id || '');
    } else {
      setTrFromAccountId(mutationBankAccounts[0]?.id || mutationAccounts[0]?.id || '');
      setTrToAccountId(
        mutationBankAccounts[1]?.id || mutationBankAccounts[0]?.id || ''
      );
    }
  };

  const openTransferModal = (preset: TransferPreset = 'cash-to-bank') => {
    if (isFinTransferLocked) {
      onRequestFeatureUnlock?.('keuangan-transfer');
      return;
    }
    setTrDate(getTodayDateStr());
    setTrAmount(0);
    setTrRefNo('');
    setTrNotes('');
    applyTransferPreset(preset);
    setTransferModalOpen(true);
  };

  const handleSaveTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trFromAccountId || !trToAccountId) {
      setTransferModalError('Akun sumber dan akun tujuan wajib dipilih.');
      return;
    }
    if (trFromAccountId === trToAccountId) {
      setTransferModalError('Akun sumber dan akun tujuan tidak boleh sama.');
      return;
    }
    if (trAmount <= 0) {
      setTransferModalError('Nominal perpindahan dana harus lebih dari Rp 0.');
      return;
    }
    setSavingTransfer(true);
    setTransferModalError(null);
    try {
      const created = await createFinanceTransfer(adminToken, {
        date: trDate,
        fromAccountId: trFromAccountId,
        toAccountId: trToAccountId,
        amount: Math.round(trAmount),
        referenceNo: trRefNo.trim(),
        notes: trNotes.trim(),
        workspaceId: effectiveMutationWorkspace,
      });
      setFinanceData((prev) =>
        prev ? { ...prev, transfers: [...prev.transfers, created] } : prev
      );
      if (effectiveWorkspace === 'all') {
        void loadFinanceData({ silent: true });
      }
      setTransferModalOpen(false);
      setLedgerTab('perpindahan');
      setBannerMessage(
        `Perpindahan dana ${formatRupiah(created.amount)} dari ${created.fromAccountName} ke ${created.toAccountName} berhasil dicatat.`
      );
    } catch (err) {
      if (err instanceof AdminModeUnauthorizedError) {
        onExitAdminMode();
        return;
      }
      setTransferModalError(
        err instanceof Error ? err.message : 'Gagal mencatat perpindahan dana.'
      );
    } finally {
      setSavingTransfer(false);
    }
  };

  const requestDeleteTx = (tx: FinanceTransaction) => {
    if (isFinTxLocked) {
      onRequestFeatureUnlock?.('keuangan-transaksi');
      return;
    }
    setDeletingTxTarget(tx);
  };

  const requestDeleteTransfer = (tr: FinanceTransfer) => {
    if (isFinTransferLocked) {
      onRequestFeatureUnlock?.('keuangan-transfer');
      return;
    }
    setDeletingTransferTarget(tr);
  };

  const requestDeleteObos = (entry: FinanceObosEntry) => {
    if (isFinObosLocked) {
      onRequestFeatureUnlock?.('keuangan-obos');
      return;
    }
    setDeletingObosTarget(entry);
  };

  const handleConfirmDelete = async () => {
    setDeletingItem(true);
    setErrorMessage(null);
    try {
      if (deletingTxTarget) {
        if (isFinTxLocked) {
          onRequestFeatureUnlock?.('keuangan-transaksi');
          return;
        }
        await deleteFinanceTransaction(
          adminToken,
          deletingTxTarget.id,
          deletingTxTarget.workspaceId || effectiveMutationWorkspace
        );
        setFinanceData((prev) =>
          prev
            ? {
                ...prev,
                transactions: prev.transactions.filter(
                  (t) => t.id !== deletingTxTarget.id
                ),
              }
            : prev
        );
        if (effectiveWorkspace === 'all') {
          void loadFinanceData({ silent: true });
        }
        setBannerMessage(`Transaksi "${deletingTxTarget.title}" telah dihapus.`);
        setDeletingTxTarget(null);
      } else if (deletingTransferTarget) {
        if (isFinTransferLocked) {
          onRequestFeatureUnlock?.('keuangan-transfer');
          return;
        }
        await deleteFinanceTransfer(
          adminToken,
          deletingTransferTarget.id,
          deletingTransferTarget.workspaceId || effectiveMutationWorkspace
        );
        setFinanceData((prev) =>
          prev
            ? {
                ...prev,
                transfers: prev.transfers.filter(
                  (tr) => tr.id !== deletingTransferTarget.id
                ),
              }
            : prev
        );
        if (effectiveWorkspace === 'all') {
          void loadFinanceData({ silent: true });
        }
        setBannerMessage(
          `Catatan perpindahan dana ${formatRupiah(deletingTransferTarget.amount)} telah dihapus.`
        );
        setDeletingTransferTarget(null);
      } else if (deletingObosTarget) {
        if (isFinObosLocked) {
          onRequestFeatureUnlock?.('keuangan-obos');
          return;
        }
        await deleteFinanceObosEntry(
          adminToken,
          deletingObosTarget.id,
          deletingObosTarget.workspaceId || effectiveMutationWorkspace
        );
        setFinanceData((prev) =>
          prev
            ? {
                ...prev,
                obosEntries: (prev.obosEntries ?? []).filter(
                  (o) => o.id !== deletingObosTarget.id
                ),
              }
            : prev
        );
        if (effectiveWorkspace === 'all') {
          void loadFinanceData({ silent: true });
        }
        setBannerMessage(
          `Entri rekapan obos "${deletingObosTarget.title}" telah dihapus.`
        );
        setDeletingObosTarget(null);
      }
    } catch (err) {
      handleApiError(err, 'Gagal menghapus data.');
    } finally {
      setDeletingItem(false);
    }
  };

  // Manage Accounts & Categories Modal Helpers
  const openManageModal = (initialTab: ManageModalTab = 'rekening') => {
    if (isFinAcctCatLocked) {
      onRequestFeatureUnlock?.('keuangan-akun-kategori');
      return;
    }
    setManageTab(initialTab);
    setManageError(null);
    setNewCatName('');
    setNewCatDesc('');
    setEditingCatId(null);
    setConfirmDeleteCatId(null);
    setNewAccKind('rekening');
    setNewAccBankName('BRI');
    setNewAccName('');
    setNewAccNumber('');
    setNewAccHolder('');
    setNewAccOpening(0);
    setEditingAccId(null);
    setConfirmDeleteAccId(null);
    setManageModalOpen(true);
  };

  const activeCategoryType: FinanceTransactionType =
    manageTab === 'kategori-pendapatan' ? 'pendapatan' : 'pengeluaran';

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCatName.trim()) {
      setManageError('Nama kategori wajib diisi.');
      return;
    }
    setSavingCat(true);
    setManageError(null);
    try {
      const created = await createFinanceCategory(adminToken, {
        name: newCatName.trim(),
        type: activeCategoryType,
        description: newCatDesc.trim(),
        workspaceId: effectiveMutationWorkspace,
      });
      setFinanceData((prev) =>
        prev ? { ...prev, categories: [...prev.categories, created] } : prev
      );
      setNewCatName('');
      setNewCatDesc('');
      setBannerMessage(`Kategori ${activeCategoryType} "${created.name}" ditambahkan.`);
      if (txModalOpen && txType === created.type) {
        setTxCategoryId(created.id);
      }
    } catch (err) {
      if (err instanceof AdminModeUnauthorizedError) {
        onExitAdminMode();
        return;
      }
      setManageError(err instanceof Error ? err.message : 'Gagal menambah kategori.');
    } finally {
      setSavingCat(false);
    }
  };

  const handleSaveEditCategory = async (catId: string, catWs?: FinanceWorkspaceId) => {
    if (!editCatName.trim()) {
      setManageError('Nama kategori tidak boleh kosong.');
      return;
    }
    setSavingCat(true);
    setManageError(null);
    try {
      const updated = await updateFinanceCategory(adminToken, catId, {
        name: editCatName.trim(),
        description: editCatDesc.trim(),
        workspaceId: catWs || effectiveMutationWorkspace,
      });
      setFinanceData((prev) =>
        prev
          ? {
              ...prev,
              categories: prev.categories.map((c) => (c.id === updated.id ? updated : c)),
              transactions: prev.transactions.map((t) =>
                t.categoryId === updated.id ? { ...t, categoryName: updated.name } : t
              ),
            }
          : prev
      );
      setEditingCatId(null);
      setBannerMessage(`Kategori "${updated.name}" berhasil diperbarui.`);
    } catch (err) {
      if (err instanceof AdminModeUnauthorizedError) {
        onExitAdminMode();
        return;
      }
      setManageError(err instanceof Error ? err.message : 'Gagal mengubah kategori.');
    } finally {
      setSavingCat(false);
    }
  };

  const handleDeleteCategory = async (catId: string, catWs?: FinanceWorkspaceId) => {
    setDeletingCatId(catId);
    setManageError(null);
    try {
      await deleteFinanceCategory(
        adminToken,
        catId,
        catWs || effectiveMutationWorkspace
      );
      setFinanceData((prev) =>
        prev
          ? { ...prev, categories: prev.categories.filter((c) => c.id !== catId) }
          : prev
      );
      setConfirmDeleteCatId(null);
      setBannerMessage('Kategori keuangan berhasil dihapus.');
    } catch (err) {
      if (err instanceof AdminModeUnauthorizedError) {
        onExitAdminMode();
        return;
      }
      setManageError(err instanceof Error ? err.message : 'Gagal menghapus kategori.');
    } finally {
      setDeletingCatId(null);
    }
  };

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAccName.trim()) {
      setManageError('Nama rekening atau kas wajib diisi.');
      return;
    }
    setSavingAcc(true);
    setManageError(null);
    try {
      const created = await createFinanceAccount(adminToken, {
        name: newAccName.trim(),
        kind: newAccKind,
        bankName: newAccKind === 'cash' ? 'Kas Tunai' : newAccBankName.trim() || 'Bank',
        accountNumber: newAccKind === 'cash' ? '-' : newAccNumber.trim(),
        holderName: newAccHolder.trim(),
        openingBalance: Math.max(0, Math.round(newAccOpening || 0)),
        workspaceId: effectiveMutationWorkspace,
      });
      setFinanceData((prev) =>
        prev ? { ...prev, accounts: [...prev.accounts, created] } : prev
      );
      setNewAccName('');
      setNewAccNumber('');
      setNewAccHolder('');
      setNewAccOpening(0);
      setBannerMessage(`Akun "${created.name}" berhasil ditambahkan.`);
      if (
        txModalOpen &&
        ((txMethod === 'cash' && created.kind === 'cash') ||
          (txMethod === 'transfer' && created.kind === 'rekening'))
      ) {
        setTxAccountId(created.id);
      }
    } catch (err) {
      if (err instanceof AdminModeUnauthorizedError) {
        onExitAdminMode();
        return;
      }
      setManageError(err instanceof Error ? err.message : 'Gagal menambah rekening/kas.');
    } finally {
      setSavingAcc(false);
    }
  };

  const startEditAccount = (acc: FinanceAccount) => {
    setEditingAccId(acc.id);
    setEditAccName(acc.name);
    setEditAccBankName(acc.bankName);
    setEditAccNumber(acc.accountNumber === '-' ? '' : acc.accountNumber);
    setEditAccHolder(acc.holderName);
    setEditAccOpening(acc.openingBalance || 0);
    setConfirmDeleteAccId(null);
    setManageError(null);
  };

  const handleSaveEditAccount = async (accId: string, accWs?: FinanceWorkspaceId) => {
    if (!editAccName.trim()) {
      setManageError('Nama rekening atau kas tidak boleh kosong.');
      return;
    }
    setSavingAcc(true);
    setManageError(null);
    try {
      const updated = await updateFinanceAccount(adminToken, accId, {
        name: editAccName.trim(),
        bankName: editAccBankName.trim(),
        accountNumber: editAccNumber.trim(),
        holderName: editAccHolder.trim(),
        openingBalance: Math.max(0, Math.round(editAccOpening || 0)),
        workspaceId: accWs || effectiveMutationWorkspace,
      });
      await loadFinanceData();
      setEditingAccId(null);
      setBannerMessage(`Akun "${updated.name}" berhasil diperbarui.`);
    } catch (err) {
      if (err instanceof AdminModeUnauthorizedError) {
        onExitAdminMode();
        return;
      }
      setManageError(err instanceof Error ? err.message : 'Gagal memperbarui akun.');
    } finally {
      setSavingAcc(false);
    }
  };

  const handleDeleteAccount = async (accId: string, accWs?: FinanceWorkspaceId) => {
    setDeletingAccId(accId);
    setManageError(null);
    try {
      await deleteFinanceAccount(
        adminToken,
        accId,
        accWs || effectiveMutationWorkspace
      );
      setFinanceData((prev) =>
        prev ? { ...prev, accounts: prev.accounts.filter((a) => a.id !== accId) } : prev
      );
      setConfirmDeleteAccId(null);
      setBannerMessage('Rekening / kas berhasil dihapus.');
    } catch (err) {
      if (err instanceof AdminModeUnauthorizedError) {
        onExitAdminMode();
        return;
      }
      setManageError(err instanceof Error ? err.message : 'Gagal menghapus akun.');
    } finally {
      setDeletingAccId(null);
    }
  };

  const handleExportExcel = async () => {
    if (isFinExportLocked) {
      onRequestFeatureUnlock?.('keuangan-ekspor');
      return;
    }
    setExportingExcel(true);
    setErrorMessage(null);
    try {
      await exportFinanceToExcel({
        transactions: filteredTransactions,
        allTransactions,
        categories,
        accounts,
        transfers: allTransfers,
        obosEntries: allObosEntries,
        employees,
        selectedMonth,
        periodMode,
        startDate: activeDateRange?.start,
        endDate: activeDateRange?.end,
        periodLabel,
        fileSlug: `${effectiveWorkspace === 'all' ? 'Gabungan' : effectiveWorkspace}-${periodFileSlug}`,
        companyName: settings.companyName,
        companyProfile: settings.companyProfile,
      });
      recordExportPrintActivity({
        action: 'export_finance_excel',
        summary: `Mengekspor laporan keuangan Excel (.xlsx) ${
          effectiveWorkspace === 'all'
            ? 'Gabungan Akun 1 + Akun 2'
            : getWorkspaceLabel(effectiveWorkspace)
        } periode ${periodLabel}.`,
        entityType: 'finance_export',
        entityLabel: periodLabel,
        ...(effectiveWorkspace !== 'all' ? { financeWorkspaceId: effectiveWorkspace } : {}),
        metadata: {
          workspace: effectiveWorkspace,
          periodLabel,
          transactionCount: filteredTransactions.length,
        },
      });
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Gagal mengekspor data keuangan ke Excel.'
      );
    } finally {
      setExportingExcel(false);
    }
  };

  const handleExportPdf = async () => {
    if (isFinExportLocked) {
      onRequestFeatureUnlock?.('keuangan-ekspor');
      return;
    }
    setExportingPdf(true);
    setErrorMessage(null);
    try {
      const wsLabel =
        effectiveWorkspace === 'all'
          ? 'Gabungan Akun 1 + Akun 2'
          : getWorkspaceLabel(effectiveWorkspace);
      const activeFilters: string[] = [];
      if (typeFilter !== 'all') {
        activeFilters.push(`Jenis: ${typeFilter === 'pendapatan' ? 'Pendapatan' : 'Pengeluaran'}`);
      }
      if (methodFilter !== 'all') {
        activeFilters.push(`Metode: ${methodFilter === 'cash' ? 'Cash' : 'Transfer'}`);
      }
      if (categoryFilter !== 'all') {
        const catObj = categories.find((c) => c.id === categoryFilter);
        if (catObj) activeFilters.push(`Kategori: ${catObj.name}`);
      }
      if (accountFilter !== 'all') {
        const accObj = accounts.find((a) => a.id === accountFilter);
        if (accObj) activeFilters.push(`Akun: ${accObj.name}`);
      }
      if (searchQuery.trim()) {
        activeFilters.push(`Pencarian: "${searchQuery.trim()}"`);
      }

      await exportFinanceToPdf({
        companyName: settings.companyName,
        companyProfile: settings.companyProfile,
        workspaceLabel: wsLabel,
        includeWorkspaceColumn: effectiveWorkspace === 'all',
        getWorkspaceLabel,
        periodLabel,
        fileSlug: `${effectiveWorkspace === 'all' ? 'Gabungan' : effectiveWorkspace}-${periodFileSlug}`,
        filterSummary: activeFilters.length > 0 ? activeFilters.join(' · ') : undefined,
        metrics: {
          incomeCash: periodMetrics.incomeCash,
          incomeTransfer: periodMetrics.incomeTransfer,
          totalIncome: periodMetrics.totalIncome,
          expenseCash: periodMetrics.expenseCash,
          expenseTransfer: periodMetrics.expenseTransfer,
          totalExpense: periodMetrics.totalExpense,
          netBalance: periodMetrics.netBalance,
          totalCashBalance,
          totalBankBalance,
        },
        categories,
        incomeCategories: incomeCategoryBreakdown,
        expenseCategories: expenseCategoryBreakdown,
        transactions: filteredTransactions,
      });

      recordExportPrintActivity({
        action: 'export_finance_pdf',
        summary: `Mengekspor laporan keuangan PDF (.pdf) ${wsLabel} periode ${periodLabel}.`,
        entityType: 'finance_export',
        entityLabel: periodLabel,
        ...(effectiveWorkspace !== 'all' ? { financeWorkspaceId: effectiveWorkspace } : {}),
        metadata: {
          workspace: effectiveWorkspace,
          periodLabel,
          transactionCount: filteredTransactions.length,
        },
      });
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Gagal mengekspor laporan keuangan ke PDF.'
      );
    } finally {
      setExportingPdf(false);
    }
  };

  const handleExportCsv = () => {
    if (isFinExportLocked) {
      onRequestFeatureUnlock?.('keuangan-ekspor');
      return;
    }
    const includeWorkspaceCol = effectiveWorkspace === 'all';
    const header = [
      'No',
      ...(includeWorkspaceCol ? ['Buku Akun'] : []),
      'Tanggal',
      'Jenis',
      'Metode',
      'Kategori',
      'Keterangan',
      'Sumber/Penerima',
      'Kas/Rekening Bank',
      'No Bukti',
      'Nominal',
      'Catatan',
    ];
    const sortedByCat = [...filteredTransactions].sort((a, b) => {
      if (a.type !== b.type) return a.type === 'pendapatan' ? -1 : 1;
      const catCmp = a.categoryName.localeCompare(b.categoryName);
      if (catCmp !== 0) return catCmp;
      return b.date.localeCompare(a.date);
    });
    const rows = sortedByCat.map((tx, idx) => [
      idx + 1,
      ...(includeWorkspaceCol
        ? [getWorkspaceLabel(tx.workspaceId || 'akun_1')]
        : []),
      tx.date,
      tx.type === 'pendapatan' ? 'Pendapatan' : 'Pengeluaran',
      tx.method === 'cash' ? 'Cash' : 'Transfer',
      tx.categoryName,
      tx.title,
      tx.counterparty,
      tx.bankAccount,
      tx.referenceNo,
      tx.amount,
      tx.notes,
    ]);
    const csvLines = [header, ...rows]
      .map((r) =>
        r.map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(',')
      )
      .join('\n');
    const blob = new Blob([`\uFEFF${csvLines}`], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Keuangan-${effectiveWorkspace}-${periodFileSlug}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    recordExportPrintActivity({
      action: 'export_finance_csv',
      summary: `Mengekspor laporan keuangan CSV (${
        effectiveWorkspace === 'all'
          ? 'Gabungan Akun 1 + Akun 2'
          : getWorkspaceLabel(effectiveWorkspace)
      }) periode ${periodLabel}.`,
      entityType: 'finance_export',
      entityLabel: periodLabel,
      ...(effectiveWorkspace !== 'all' ? { financeWorkspaceId: effectiveWorkspace } : {}),
      metadata: {
        workspace: effectiveWorkspace,
        periodLabel,
        transactionCount: filteredTransactions.length,
      },
    });
  };

  const handleExportComparisonCsv = () => {
    if (isFinExportLocked) {
      onRequestFeatureUnlock?.('keuangan-ekspor');
      return;
    }
    if (!workspaceComparison) return;
    const ws1Name = getWorkspaceLabel('akun_1');
    const ws2Name = getWorkspaceLabel('akun_2');
    const rows: (string | number)[][] = [
      ['Bagian', 'Item / Keterangan', ws1Name, ws2Name, 'Selisih (Akun 1 - Akun 2)', 'Status / Dimana Berbeda'],
      ...workspaceComparison.metricRows.map((m) => [
        'Ringkasan Metrik',
        m.label,
        m.val1,
        m.val2,
        m.diff,
        m.diff === 0 ? 'Sama' : 'Berbeda',
      ]),
      ...workspaceComparison.accountDiffs.map((a) => [
        'Kas & Rekening Bank',
        `${a.kind === 'cash' ? 'Kas' : 'Rekening'}: ${a.name}`,
        a.balance1,
        a.balance2,
        a.balanceDiff,
        a.diffReasons.length > 0 ? a.diffReasons.join('; ') : 'Sama',
      ]),
      ...workspaceComparison.categoryDiffs.map((c) => [
        'Kategori Keuangan',
        `[${c.type === 'pendapatan' ? 'Pendapatan' : 'Pengeluaran'}] ${c.name}`,
        c.total1,
        c.total2,
        c.diff,
        c.status === 'only_1'
          ? 'Hanya di Akun 1'
          : c.status === 'only_2'
          ? 'Hanya di Akun 2'
          : c.status === 'amount_diff'
          ? `Selisih nominal (${c.count1} vs ${c.count2} tx)`
          : 'Sama',
      ]),
      ...workspaceComparison.txDiffRows.map((t) => [
        'Transaksi Periode',
        `${t.date} · ${t.type === 'pendapatan' ? 'Pendapatan' : 'Pengeluaran'} · ${t.title}`,
        t.amount1,
        t.amount2,
        t.diff,
        t.diffReasons.join('; '),
      ]),
      ...workspaceComparison.transferDiffs.map((tr) => [
        'Mutasi Internal',
        `${tr.date} · ${tr.routeLabel}`,
        tr.amount1,
        tr.amount2,
        tr.diff,
        tr.reason,
      ]),
    ];

    const csvLines = rows
      .map((r) =>
        r.map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(',')
      )
      .join('\n');
    const blob = new Blob([`\uFEFF${csvLines}`], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Selisih-Keuangan-Akun1-vs-Akun2-${periodFileSlug}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    recordExportPrintActivity({
      action: 'export_finance_csv',
      summary: `Mengekspor laporan selisih keuangan Akun 1 vs Akun 2 periode ${periodLabel}.`,
      entityType: 'finance_comparison_export',
      entityLabel: periodLabel,
      metadata: {
        mode: 'comparison',
        periodLabel,
        differencesCount: workspaceComparison.summaryCounts.totalDifferencesCount,
      },
    });
  };

  const handleRestoreFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (isFinExportLocked) {
      onRequestFeatureUnlock?.('keuangan-ekspor');
      if (restoreInputRef.current) restoreInputRef.current.value = '';
      return;
    }
    const file = e.target.files?.[0];
    if (!file) return;
    setRestoring(true);
    setErrorMessage(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const restored = await restoreFinanceBackup(
        adminToken,
        parsed,
        effectiveMutationWorkspace
      );
      if (effectiveWorkspace === 'all') {
        await loadFinanceData();
      } else {
        setFinanceData(restored);
      }
      setBannerMessage(
        `Data keuangan ${getWorkspaceLabel(
          effectiveMutationWorkspace
        )} berhasil dipulihkan dari file backup.`
      );
      setBackupModalOpen(false);
    } catch (err) {
      handleApiError(err, 'File backup keuangan tidak valid atau gagal dipulihkan.');
    } finally {
      setRestoring(false);
      if (restoreInputRef.current) restoreInputRef.current.value = '';
    }
  };

  const effectiveTxModalType: FinanceTransactionType =
    !editingTx && txModalMode === 'kasbon'
      ? kasbonDirection === 'pelunasan'
        ? 'pendapatan'
        : 'pengeluaran'
      : !editingTx && txModalMode === 'gaji'
      ? 'pengeluaran'
      : txType;
  const modalCategories = useMemo(
    () => mutationCategories.filter((c) => c.type === effectiveTxModalType),
    [mutationCategories, effectiveTxModalType]
  );
  const modalAccounts = useMemo(
    () => (txMethod === 'cash' ? mutationCashAccounts : mutationBankAccounts),
    [txMethod, mutationCashAccounts, mutationBankAccounts]
  );
  const kasbonMonthCalcMap = useMemo(
    () => computeSalaryMapForMonth(kasbonPayrollMonth || txDate.slice(0, 7) || getCurrentYearMonth()),
    [computeSalaryMapForMonth, kasbonPayrollMonth, txDate]
  );
  const selectedKasbonEmployee = useMemo(
    () => activeEmployees.find((e) => e.id === kasbonEmpId) ?? null,
    [activeEmployees, kasbonEmpId]
  );
  const selectedKasbonCalc = useMemo(
    () => (kasbonEmpId ? kasbonMonthCalcMap.get(kasbonEmpId) ?? null : null),
    [kasbonMonthCalcMap, kasbonEmpId]
  );
  const manageTabCategories = useMemo(
    () => mutationCategories.filter((c) => c.type === activeCategoryType),
    [mutationCategories, activeCategoryType]
  );
  const manageAccountBalances = useMemo(() => {
    if (effectiveWorkspace !== 'all') return accountBalances;
    return accountBalances.filter(
      (b) => (b.account.workspaceId || 'akun_1') === effectiveMutationWorkspace
    );
  }, [accountBalances, effectiveWorkspace, effectiveMutationWorkspace]);

  // Category tabs data for "Tab Kategori"
  const categoryTabItems = useMemo(() => {
    const inc = incomeCategoryBreakdown.map((c) => ({
      ...c,
      type: 'pendapatan' as FinanceTransactionType,
    }));
    const exp = expenseCategoryBreakdown.map((c) => ({
      ...c,
      type: 'pengeluaran' as FinanceTransactionType,
    }));
    if (typeFilter === 'pendapatan') return inc;
    if (typeFilter === 'pengeluaran') return exp;
    return [...inc, ...exp];
  }, [incomeCategoryBreakdown, expenseCategoryBreakdown, typeFilter]);

  const focusedCategoryDetail = useMemo(() => {
    if (categoryFilter === 'all') return null;
    return categoryTabItems.find((c) => c.id === categoryFilter) ?? null;
  }, [categoryFilter, categoryTabItems]);

  const renderTransactionActions = (tx: FinanceTransaction) => (
    <div className="inline-flex items-center gap-1">
      <button
        type="button"
        onClick={() => openEditTxModal(tx)}
        title="Edit transaksi"
        className="p-1.5 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded-md cursor-pointer"
      >
        <Pencil className="w-3.5 h-3.5" />
      </button>
      <button
        type="button"
        onClick={() => requestDeleteTx(tx)}
        title="Hapus transaksi"
        className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded-md cursor-pointer"
      >
        <Trash2 className="w-3.5 h-3.5" />
      </button>
    </div>
  );

  return (
    <div className="space-y-3.5 sm:space-y-6">
      {/* 1. Executive Finance 3D Command Banner */}
      <div className="surface-3d-dark rounded-2xl p-3.5 sm:p-5 text-white relative overflow-hidden no-print">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -right-20 w-72 h-72 rounded-full bg-emerald-500/15 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-24 -left-16 w-64 h-64 rounded-full bg-blue-500/10 blur-3xl"
        />

        <div className="relative space-y-3 sm:space-y-3.5">
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 sm:gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className="icon-cube-3d w-9 h-9 sm:w-11 sm:h-11 rounded-xl bg-gradient-to-br from-emerald-500 to-teal-700 text-white flex items-center justify-center shrink-0">
                <Landmark className="w-4 h-4 sm:w-5 sm:h-5" />
              </div>
              <div className="space-y-0.5 min-w-0">
                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 text-[11px] sm:text-xs font-medium text-slate-300">
                  <span className="text-emerald-300 font-semibold">
                    {effectiveWorkspace === 'all'
                      ? 'Gabungan Akun 1 + 2'
                      : getWorkspaceLabel(effectiveWorkspace)}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{periodLabel}</span>
                  <span className="hidden sm:inline" aria-hidden="true">·</span>
                  <span className="hidden sm:inline font-mono tabular-nums text-sky-300">
                    {accounts.length} kas/rekening · {categories.length} kategori
                  </span>
                </div>
                <h2 className="font-display text-sm sm:text-xl font-bold text-white tracking-tight truncate">
                  {effectiveWorkspace === 'all'
                    ? 'Keuangan Perusahaan (Semua Akun)'
                    : effectiveWorkspace === 'akun_2'
                      ? `Keuangan — ${ws2Config.name}`
                      : `Keuangan — ${ws1Config.name}`}
                </h2>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5 sm:gap-2 w-full xl:w-auto shrink-0">
              <button
                type="button"
                onClick={() => openCreateTxModal('pendapatan', 'transfer')}
                className="px-2.5 sm:px-3.5 py-2 text-xs font-semibold text-white bg-gradient-to-b from-emerald-600 to-emerald-700 hover:from-emerald-500 hover:to-emerald-600 shadow-[0_2px_0_#065f46,0_6px_12px_-4px_rgba(5,150,105,0.4)] rounded-xl inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-all"
              >
                {isFinTxLocked ? (
                  <Lock className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                ) : (
                  <Plus className="w-3.5 h-3.5 shrink-0" />
                )}
                <span className="truncate">Pendapatan</span>
              </button>

              <button
                type="button"
                onClick={() => openCreateTxModal('pengeluaran', 'cash')}
                className="px-2.5 sm:px-3.5 py-2 text-xs font-semibold text-white bg-gradient-to-b from-rose-600 to-rose-700 hover:from-rose-500 hover:to-rose-600 shadow-[0_2px_0_#9f1239,0_6px_12px_-4px_rgba(225,29,72,0.4)] rounded-xl inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-all"
              >
                {isFinTxLocked ? (
                  <Lock className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                ) : (
                  <Plus className="w-3.5 h-3.5 shrink-0" />
                )}
                <span className="truncate">Pengeluaran</span>
              </button>

              <button
                type="button"
                onClick={() => openTransferModal('cash-to-bank')}
                className="btn-3d-primary px-2.5 sm:px-3.5 py-2 text-xs font-semibold text-white rounded-xl inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isFinTransferLocked ? (
                  <Lock className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                ) : (
                  <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" />
                )}
                <span className="truncate">Pindah Dana</span>
              </button>

              <button
                type="button"
                onClick={() => openManageModal('rekening')}
                className="px-2.5 sm:px-3.5 py-2 text-xs font-semibold text-slate-100 bg-slate-800/90 hover:bg-slate-700 border border-slate-700/80 shadow-[0_2px_0_#020617] rounded-xl inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-all"
              >
                {isFinAcctCatLocked ? (
                  <Lock className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                ) : (
                  <FolderCog className="w-3.5 h-3.5 shrink-0" />
                )}
                <span className="truncate">Rekening</span>
              </button>
            </div>
          </div>

          {isSuperuser && (
            <div className="pt-2.5 sm:pt-3 border-t border-slate-800/80 flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2">
              <div className="grid grid-cols-2 sm:inline-flex items-center gap-1 p-1 rounded-xl bg-slate-900/90 border border-slate-700/80 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => handleSelectWorkspace('akun_1')}
                  className={`px-2.5 sm:px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors truncate cursor-pointer ${
                    effectiveWorkspace === 'akun_1'
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'text-slate-300 hover:text-white hover:bg-slate-800'
                  }`}
                >
                  {ws1Config.name}
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectWorkspace('akun_2')}
                  className={`px-2.5 sm:px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors inline-flex items-center justify-center gap-1.5 truncate cursor-pointer ${
                    effectiveWorkspace === 'akun_2'
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'text-slate-300 hover:text-white hover:bg-slate-800'
                  }`}
                >
                  <span className="truncate">{ws2Config.name}</span>
                  {!fin2Enabled && (
                    <span className="px-1 py-0.5 text-[9px] rounded bg-slate-800 text-amber-300 border border-amber-500/30">
                      Off
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectWorkspace('all')}
                  className={`px-2.5 sm:px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors truncate cursor-pointer ${
                    effectiveWorkspace === 'all' && ledgerTab !== 'selisih'
                      ? 'bg-amber-500 text-slate-950 shadow-xs'
                      : 'text-slate-300 hover:text-white hover:bg-slate-800'
                  }`}
                >
                  Gabungan 1+2
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectWorkspace('all', { openSelisih: true })}
                  className={`px-2.5 sm:px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors inline-flex items-center justify-center gap-1.5 truncate cursor-pointer ${
                    effectiveWorkspace === 'all' && ledgerTab === 'selisih'
                      ? 'bg-sky-500 text-slate-950 shadow-xs'
                      : 'text-sky-300 hover:text-white hover:bg-slate-800'
                  }`}
                >
                  <Scale className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">Selisih 1 vs 2</span>
                </button>
              </div>
              <span className="hidden sm:inline text-[11px] text-slate-400">
                {effectiveWorkspace === 'all'
                  ? ledgerTab === 'selisih'
                    ? 'Membandingkan seluruh saldo, kategori, kas/rekening & transaksi yang berbeda antara Akun 1 dan Akun 2'
                    : 'Menampilkan konsolidasi saldo & transaksi dari kedua buku keuangan'
                  : `Buku keuangan aktif: ${getWorkspaceLabel(effectiveWorkspace)}`}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Print Header */}
      <div className="hidden print:block border-b border-slate-300 pb-4 mb-4">
        <h1 className="text-xl font-bold text-slate-900">
          {(settings.companyProfile?.legalName || settings.companyName).toUpperCase()} — LAPORAN KEUANGAN (
          {effectiveWorkspace === 'all'
            ? ledgerTab === 'selisih'
              ? 'PERBANDINGAN & SELISIH AKUN 1 VS AKUN 2'
              : 'GABUNGAN AKUN 1 + AKUN 2'
            : getWorkspaceLabel(effectiveWorkspace).toUpperCase()}
          )
        </h1>
        <p className="text-xs text-slate-600 mt-1">
          Periode: {periodLabel} · Dicetak pada {formatIndonesianDate(getTodayDateStr())}
        </p>
      </div>

      {/* Superuser Consolidated 3-Column Comparison Strip (Akun 1 | Akun 2 | Selisih) */}
      {isSuperuser && effectiveWorkspace === 'all' && workspaceComparison && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 no-print">
          {[workspaceComparison.ws1Stats, workspaceComparison.ws2Stats].map((wsStat) => {
            const isAkun2 = wsStat.workspaceId === 'akun_2';
            const wsLabel = getWorkspaceLabel(wsStat.workspaceId);
            return (
              <div
                key={wsStat.workspaceId}
                className="surface-3d rounded-2xl p-4 border border-slate-200 flex flex-col justify-between gap-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`px-2 py-0.5 text-[11px] font-bold rounded border shrink-0 ${
                        isAkun2
                          ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                          : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      }`}
                    >
                      {isAkun2 ? 'AKUN 2' : 'AKUN 1'}
                    </span>
                    <span className="text-sm font-bold text-slate-900 truncate">
                      {wsLabel}
                    </span>
                    {isAkun2 && !fin2Enabled && (
                      <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-amber-50 text-amber-800 border border-amber-200 shrink-0">
                        Nonaktif
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => handleSelectWorkspace(wsStat.workspaceId)}
                    className="text-xs font-semibold text-blue-700 hover:underline whitespace-nowrap cursor-pointer shrink-0"
                  >
                    Fokus Akun →
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                  <div>
                    <div className="text-[11px] text-slate-500">Total Saldo Live</div>
                    <div className="font-mono font-bold text-slate-900 tabular-nums mt-0.5">
                      {formatSignedRupiah(wsStat.totalBalance)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Aktivitas ({periodLabel})</div>
                    <div className="font-mono font-semibold text-slate-700 tabular-nums mt-0.5">
                      {wsStat.txCount} tx · {wsStat.accountCount} rek
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Pendapatan ({periodLabel})</div>
                    <div className="font-mono font-semibold text-emerald-700 tabular-nums mt-0.5">
                      {formatRupiah(wsStat.totalIncome)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Pengeluaran ({periodLabel})</div>
                    <div className="font-mono font-semibold text-red-700 tabular-nums mt-0.5">
                      {formatRupiah(wsStat.totalExpense)}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}

          {/* Column 3: Selisih (Akun 1 - Akun 2) */}
          {(() => {
            const balDiff =
              workspaceComparison.ws1Stats.totalBalance -
              workspaceComparison.ws2Stats.totalBalance;
            const incDiff =
              workspaceComparison.ws1Stats.totalIncome -
              workspaceComparison.ws2Stats.totalIncome;
            const expDiff =
              workspaceComparison.ws1Stats.totalExpense -
              workspaceComparison.ws2Stats.totalExpense;
            const diffCount = workspaceComparison.summaryCounts.totalDifferencesCount;
            return (
              <div className="surface-3d rounded-2xl p-4 border border-sky-200 bg-gradient-to-br from-sky-50/70 via-white to-amber-50/40 flex flex-col justify-between gap-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="px-2 py-0.5 text-[11px] font-bold rounded border bg-sky-100 text-sky-900 border-sky-300 shrink-0">
                      SELISIH
                    </span>
                    <span className="text-sm font-bold text-slate-900 truncate">
                      Akun 1 − Akun 2
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setLedgerTab('selisih')}
                    className="text-xs font-semibold text-sky-800 hover:underline whitespace-nowrap cursor-pointer shrink-0"
                  >
                    Lihat Dimana Berbeda →
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                  <div>
                    <div className="text-[11px] text-slate-500">Selisih Saldo Live</div>
                    <div
                      className={`font-mono font-bold tabular-nums mt-0.5 ${
                        balDiff === 0
                          ? 'text-slate-600'
                          : balDiff > 0
                          ? 'text-emerald-700'
                          : 'text-rose-700'
                      }`}
                    >
                      {balDiff > 0 ? `+${formatRupiah(balDiff)}` : formatSignedRupiah(balDiff)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Item Berbeda</div>
                    <div className="font-mono font-bold text-amber-800 tabular-nums mt-0.5">
                      {diffCount === 0 ? 'Identik (0)' : `${diffCount} perbedaan`}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Selisih Pendapatan</div>
                    <div
                      className={`font-mono font-semibold tabular-nums mt-0.5 ${
                        incDiff === 0
                          ? 'text-slate-600'
                          : incDiff > 0
                          ? 'text-emerald-700'
                          : 'text-rose-700'
                      }`}
                    >
                      {incDiff > 0 ? `+${formatRupiah(incDiff)}` : formatSignedRupiah(incDiff)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Selisih Pengeluaran</div>
                    <div
                      className={`font-mono font-semibold tabular-nums mt-0.5 ${
                        expDiff === 0
                          ? 'text-slate-600'
                          : expDiff > 0
                          ? 'text-amber-700'
                          : 'text-emerald-700'
                      }`}
                    >
                      {expDiff > 0 ? `+${formatRupiah(expDiff)}` : formatSignedRupiah(expDiff)}
                    </div>
                  </div>
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* Status Banners */}
      {bannerMessage && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl text-xs font-medium text-emerald-800 flex items-center justify-between gap-3 no-print">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700" />
            <span>{bannerMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setBannerMessage(null)}
            className="text-emerald-700 hover:text-emerald-900 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {errorMessage && (
        <div className="p-3.5 bg-red-50 border border-red-200 rounded-xl text-xs font-medium text-red-800 flex items-center justify-between gap-3 no-print">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-red-700" />
            <span>{errorMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorMessage(null)}
            className="text-red-700 hover:text-red-900 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {loading && !financeData ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
            {[1, 2, 3, 4].map((idx) => (
              <div
                key={idx}
                className="bg-white border border-slate-200 rounded-xl p-5 h-32 animate-pulse"
              >
                <div className="h-3 w-28 bg-slate-200 rounded mb-4" />
                <div className="h-7 w-44 bg-slate-200 rounded mb-3" />
                <div className="h-3 w-36 bg-slate-100 rounded" />
              </div>
            ))}
          </div>
          <div className="bg-white border border-slate-200 rounded-xl h-72 animate-pulse" />
        </div>
      ) : (
        <>
          {/* 2. 4-Column 3D KPI Summary Strip (Swipeable Snap Deck on Mobile) */}
          <div className="flex overflow-x-auto snap-x snap-mandatory md:grid md:grid-cols-2 xl:grid-cols-4 gap-2.5 sm:gap-4 -mx-3 px-3 md:mx-0 md:px-0 pb-1 md:pb-0 no-scrollbar">
            <Tilt3DCard className="surface-3d rounded-2xl p-4 sm:p-5 space-y-2.5 min-w-[260px] sm:min-w-[280px] md:min-w-0 snap-start shrink-0">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                <span>Pendapatan ({periodLabel})</span>
                <span className="icon-cube-3d w-8 h-8 rounded-lg bg-gradient-to-br from-emerald-500 to-teal-700 text-white flex items-center justify-center shrink-0">
                  <ArrowDownLeft className="w-4 h-4" />
                </span>
              </div>
              <div className="font-mono text-xl sm:text-2xl font-bold text-emerald-700 tabular-nums">
                {formatRupiah(periodMetrics.totalIncome)}
              </div>
              <div className="pt-2 border-t border-slate-100 grid grid-cols-2 gap-2 text-xs">
                <div>
                  <div className="text-slate-500">Cash (Tunai)</div>
                  <div className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                    {formatRupiah(periodMetrics.incomeCash)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Transfer Rekening</div>
                  <div className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                    {formatRupiah(periodMetrics.incomeTransfer)}
                  </div>
                </div>
              </div>
            </Tilt3DCard>

            <Tilt3DCard className="surface-3d rounded-2xl p-4 sm:p-5 space-y-2.5 min-w-[260px] sm:min-w-[280px] md:min-w-0 snap-start shrink-0">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                <span>Pengeluaran ({periodLabel})</span>
                <span className="icon-cube-3d w-8 h-8 rounded-lg bg-gradient-to-br from-rose-500 to-red-700 text-white flex items-center justify-center shrink-0">
                  <ArrowUpRight className="w-4 h-4" />
                </span>
              </div>
              <div className="font-mono text-xl sm:text-2xl font-bold text-red-700 tabular-nums">
                {formatRupiah(periodMetrics.totalExpense)}
              </div>
              <div className="pt-2 border-t border-slate-100 grid grid-cols-2 gap-2 text-xs">
                <div>
                  <div className="text-slate-500">Cash (Tunai)</div>
                  <div className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                    {formatRupiah(periodMetrics.expenseCash)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Transfer Rekening</div>
                  <div className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                    {formatRupiah(periodMetrics.expenseTransfer)}
                  </div>
                </div>
              </div>
            </Tilt3DCard>

            <Tilt3DCard className="surface-3d rounded-2xl p-4 sm:p-5 space-y-2.5 min-w-[260px] sm:min-w-[280px] md:min-w-0 snap-start shrink-0">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                <span>
                  {periodMetrics.netBalance >= 0
                    ? 'Surplus Operasional'
                    : 'Defisit Operasional'}
                </span>
                <span
                  className={`icon-cube-3d w-8 h-8 rounded-lg text-white flex items-center justify-center shrink-0 ${
                    periodMetrics.netBalance >= 0
                      ? 'bg-gradient-to-br from-blue-500 to-indigo-700'
                      : 'bg-gradient-to-br from-red-500 to-rose-700'
                  }`}
                >
                  <Wallet className="w-4 h-4" />
                </span>
              </div>
              <div
                className={`font-mono text-xl sm:text-2xl font-bold tabular-nums ${
                  periodMetrics.netBalance >= 0 ? 'text-blue-700' : 'text-red-700'
                }`}
              >
                {formatSignedRupiah(periodMetrics.netBalance)}
              </div>
              <div className="pt-2 border-t border-slate-100 text-xs text-slate-500">
                Selisih Pendapatan &amp; Pengeluaran pada {periodLabel} (tidak termasuk mutasi internal).
              </div>
            </Tilt3DCard>

            <Tilt3DCard className="surface-3d rounded-2xl p-4 sm:p-5 space-y-2.5 min-w-[260px] sm:min-w-[280px] md:min-w-0 snap-start shrink-0">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                <span>Total Saldo Kas &amp; Rekening</span>
                <span className="icon-cube-3d w-8 h-8 rounded-lg bg-gradient-to-br from-slate-700 to-slate-900 text-white flex items-center justify-center shrink-0">
                  <Building2 className="w-4 h-4" />
                </span>
              </div>
              <div className="font-mono text-xl sm:text-2xl font-bold text-slate-900 tabular-nums">
                {formatSignedRupiah(totalCashBalance + totalBankBalance)}
              </div>
              <div className="pt-2 border-t border-slate-100 grid grid-cols-2 gap-2 text-xs">
                <div>
                  <div className="text-slate-500">Saldo Kas Tunai</div>
                  <div className="font-mono font-semibold text-amber-700 tabular-nums mt-0.5">
                    {formatSignedRupiah(totalCashBalance)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Saldo Rekening Bank</div>
                  <div className="font-mono font-semibold text-blue-700 tabular-nums mt-0.5">
                    {formatSignedRupiah(totalBankBalance)}
                  </div>
                </div>
              </div>
            </Tilt3DCard>
          </div>

          {/* 3. Global Period & Export Control Strip */}
          <div className="surface-3d rounded-2xl px-4 py-3 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 no-print">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => {
                    setPeriodMode('month');
                    setChartGranularity('harian');
                    setFocusedMovementKey(null);
                  }}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    periodMode === 'month'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Per Bulan
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (periodMode !== 'range') {
                      const days = getDaysInMonth(selectedMonth);
                      const today = getTodayDateStr();
                      if (days.length > 0) {
                        setStartDateFilter(days[0]);
                        setEndDateFilter(
                          selectedMonth === getCurrentYearMonth() ? today : days[days.length - 1]
                        );
                      }
                    }
                    setPeriodMode('range');
                    setFocusedMovementKey(null);
                  }}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    periodMode === 'range'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Rentang Tanggal
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPeriodMode('all');
                    setChartGranularity('bulanan');
                    setFocusedMovementKey(null);
                  }}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    periodMode === 'all'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Semua Periode
                </button>
              </div>

              {periodMode === 'month' && (
                <input
                  type="month"
                  aria-label="Pilih bulan laporan keuangan"
                  value={selectedMonth}
                  onChange={(e) => setSelectedMonth(e.target.value)}
                  className="px-3 py-1.5 text-xs font-mono border border-slate-200 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              )}

              {periodMode === 'range' && (
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] font-medium text-slate-500">Dari</span>
                    <input
                      type="date"
                      aria-label="Tanggal mulai filter keuangan"
                      value={startDateFilter}
                      onChange={(e) => {
                        setStartDateFilter(e.target.value);
                        setFocusedMovementKey(null);
                      }}
                      className="px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                    />
                  </div>
                  <span className="text-xs text-slate-400">s/d</span>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] font-medium text-slate-500">Sampai</span>
                    <input
                      type="date"
                      aria-label="Tanggal akhir filter keuangan"
                      value={endDateFilter}
                      onChange={(e) => {
                        setEndDateFilter(e.target.value);
                        setFocusedMovementKey(null);
                      }}
                      className="px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                    />
                  </div>
                  <div className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        const today = getTodayDateStr();
                        setStartDateFilter(shiftDateDays(today, -6));
                        setEndDateFilter(today);
                        setFocusedMovementKey(null);
                      }}
                      className="px-2 py-1 text-[11px] font-semibold text-slate-600 bg-white border border-slate-200 hover:bg-slate-50 rounded-md cursor-pointer whitespace-nowrap"
                    >
                      7 Hari
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const today = getTodayDateStr();
                        setStartDateFilter(shiftDateDays(today, -29));
                        setEndDateFilter(today);
                        setFocusedMovementKey(null);
                      }}
                      className="px-2 py-1 text-[11px] font-semibold text-slate-600 bg-white border border-slate-200 hover:bg-slate-50 rounded-md cursor-pointer whitespace-nowrap"
                    >
                      30 Hari
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const today = getTodayDateStr();
                        setStartDateFilter(`${getCurrentYearMonth()}-01`);
                        setEndDateFilter(today);
                        setFocusedMovementKey(null);
                      }}
                      className="px-2 py-1 text-[11px] font-semibold text-slate-600 bg-white border border-slate-200 hover:bg-slate-50 rounded-md cursor-pointer whitespace-nowrap"
                    >
                      Bulan Ini
                    </button>
                  </div>
                </div>
              )}

              {(accountFilter !== 'all' ||
                categoryFilter !== 'all' ||
                typeFilter !== 'all' ||
                methodFilter !== 'all' ||
                searchQuery !== '') && (
                <button
                  type="button"
                  onClick={() => {
                    setTypeFilter('all');
                    setMethodFilter('all');
                    setCategoryFilter('all');
                    setAccountFilter('all');
                    setSearchQuery('');
                    setFocusedMovementKey(null);
                  }}
                  className="px-2.5 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Reset Filter Aktif
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 w-full lg:w-auto shrink-0">
              <button
                type="button"
                onClick={handleExportExcel}
                disabled={exportingExcel}
                className="px-3 py-2 sm:py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-lg inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                {isFinExportLocked ? (
                  <Lock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                ) : (
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                )}
                <span>{exportingExcel ? 'Menyiapkan...' : 'Excel (.xlsx)'}</span>
              </button>

              <button
                type="button"
                onClick={handleExportPdf}
                disabled={exportingPdf}
                className="px-3 py-2 sm:py-1.5 text-xs font-semibold text-red-800 bg-red-50 border border-red-200 hover:bg-red-100 rounded-lg inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors disabled:opacity-60"
              >
                {isFinExportLocked ? (
                  <Lock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                ) : (
                  <FileText className="w-3.5 h-3.5" />
                )}
                <span>{exportingPdf ? 'Menyiapkan...' : 'PDF (.pdf)'}</span>
              </button>

              <button
                type="button"
                onClick={handleExportCsv}
                className="px-3 py-2 sm:py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                {isFinExportLocked && (
                  <Lock className="w-3 h-3 text-amber-600 shrink-0" />
                )}
                <span>CSV</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  if (isFinExportLocked) {
                    onRequestFeatureUnlock?.('keuangan-ekspor');
                    return;
                  }
                  setBackupModalOpen(true);
                }}
                className="px-3 py-2 sm:py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                {isFinExportLocked ? (
                  <Lock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span>Backup</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  if (isFinExportLocked) {
                    onRequestFeatureUnlock?.('keuangan-ekspor');
                    return;
                  }
                  recordExportPrintActivity({
                    action: 'print_finance_report',
                    summary: `Mencetak laporan keuangan (${
                      effectiveWorkspace === 'all'
                        ? 'Gabungan Akun 1 + Akun 2'
                        : getWorkspaceLabel(effectiveWorkspace)
                    }) periode ${periodLabel}.`,
                    entityType: 'finance_report',
                    entityLabel: periodLabel,
                    ...(effectiveWorkspace !== 'all'
                      ? { financeWorkspaceId: effectiveWorkspace }
                      : {}),
                    metadata: { workspace: effectiveWorkspace, periodLabel },
                  });
                  window.print();
                }}
                className="px-3 py-2 sm:py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                {isFinExportLocked ? (
                  <Lock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                ) : (
                  <Printer className="w-3.5 h-3.5" />
                )}
                <span>Cetak</span>
              </button>
            </div>
          </div>

          {/* 4. Workspace Section: Dashboard Keuangan / Tab Kategori / Jurnal Transaksi / Kas, Rekening & Mutasi */}
          <section className="surface-3d rounded-2xl overflow-hidden">
            <div className="px-3 sm:px-5 py-3 sm:py-4 border-b border-slate-200 flex flex-col xl:flex-row xl:items-center justify-between gap-2.5 sm:gap-3">
              <div className="flex overflow-x-auto no-scrollbar sm:inline-flex items-center gap-1 p-1 bg-slate-100 rounded-xl border border-slate-200/70 w-full xl:w-auto no-print">
                <button
                  type="button"
                  onClick={() => setLedgerTab('dashboard')}
                  className={`min-h-[38px] sm:min-h-0 px-3 py-1.5 text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    ledgerTab === 'dashboard'
                      ? 'bg-white text-blue-800 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <BarChart3 className="w-3.5 h-3.5 shrink-0" />
                  <span>Dashboard</span>
                </button>
                <button
                  type="button"
                  onClick={() => setLedgerTab('per-kategori')}
                  className={`min-h-[38px] sm:min-h-0 px-3 py-1.5 text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    ledgerTab === 'per-kategori'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5 shrink-0" />
                  <span>Kategori ({categories.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setLedgerTab('kronologis')}
                  className={`min-h-[38px] sm:min-h-0 px-3 py-1.5 text-xs font-semibold rounded-lg inline-flex items-center justify-center whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    ledgerTab === 'kronologis'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <span>Jurnal ({filteredTransactions.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setLedgerTab('perpindahan')}
                  className={`min-h-[38px] sm:min-h-0 px-3 py-1.5 text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    ledgerTab === 'perpindahan'
                      ? 'bg-white text-blue-800 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" />
                  <span>Kas &amp; Mutasi ({periodTransfers.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (isFinObosLocked) {
                      onRequestFeatureUnlock?.('keuangan-obos');
                      return;
                    }
                    setLedgerTab('rekapan-obos');
                  }}
                  className={`min-h-[38px] sm:min-h-0 px-3 py-1.5 text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    ledgerTab === 'rekapan-obos'
                      ? 'bg-amber-400 text-slate-950 shadow-xs'
                      : 'text-amber-800 bg-amber-50 hover:bg-amber-100'
                  }`}
                >
                  {isFinObosLocked ? (
                    <Lock className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                  ) : (
                    <ClipboardList className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>Rekapan Obos ({obosSummary.totalEntryCount})</span>
                </button>
                {isSuperuser && effectiveWorkspace === 'all' && workspaceComparison && (
                  <button
                    type="button"
                    onClick={() => setLedgerTab('selisih')}
                    className={`min-h-[38px] sm:min-h-0 px-3 py-1.5 text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      ledgerTab === 'selisih'
                        ? 'bg-sky-700 text-white shadow-xs'
                        : 'text-sky-800 bg-sky-50 hover:bg-sky-100'
                    }`}
                  >
                    <Scale className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      Selisih Akun 1 vs 2 ({workspaceComparison.summaryCounts.totalDifferencesCount})
                    </span>
                  </button>
                )}
              </div>

              <div className="text-[11px] sm:text-xs text-slate-500 flex flex-wrap items-center gap-2 sm:gap-3 font-mono tabular-nums">
                <span className="text-emerald-700">
                  Masuk: {formatRupiah(filteredMetrics.totalIncome)}
                </span>
                <span aria-hidden="true">·</span>
                <span className="text-red-700">
                  Keluar: {formatRupiah(filteredMetrics.totalExpense)}
                </span>
                <span aria-hidden="true">·</span>
                <span
                  className={`font-semibold ${
                    filteredMetrics.net >= 0 ? 'text-blue-800' : 'text-red-700'
                  }`}
                >
                  Bersih: {formatSignedRupiah(filteredMetrics.net)}
                </span>
              </div>
            </div>

            {/* TAB 0: DASHBOARD KHUSUS KEUANGAN (PERGERAKAN KEUANGAN) */}
            {ledgerTab === 'dashboard' && (
              <div className="p-3 sm:p-5 space-y-4 sm:space-y-6">
                {/* A. Grafik Pergerakan Arus Kas & Saldo Kumulatif */}
                <div className="border border-slate-200 rounded-xl p-3.5 sm:p-5 bg-slate-50/40 space-y-3 sm:space-y-4">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 sm:gap-3 pb-3 border-b border-slate-200">
                    <div>
                      <div className="flex items-center gap-2">
                        <Activity className="w-4 h-4 text-blue-700" />
                        <h3 className="font-display text-sm font-bold text-slate-900">
                          Grafik Arus Kas{' '}
                          {periodMode === 'range'
                            ? `(${periodLabel})`
                            : chartGranularity === 'harian'
                              ? `(${formatIndonesianMonth(selectedMonth)})`
                              : `(${chartMonthRange} Bln)`}
                        </h3>
                      </div>
                      <p className="hidden sm:block text-xs text-slate-500 mt-0.5">
                        Pantau naik-turunnya pendapatan, pengeluaran, serta kurva saldo pergerakan kumulatif. Arahkan kursor atau klik batang tanggal/bulan untuk rincian detail.
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 no-print">
                      <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
                        <button
                          type="button"
                          onClick={() => {
                            setChartGranularity('harian');
                            setFocusedMovementKey(null);
                          }}
                          className={`px-2.5 py-1 text-xs font-semibold rounded-md cursor-pointer transition-colors ${
                            chartGranularity === 'harian'
                              ? 'bg-white text-slate-900 shadow-sm'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Harian
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setChartGranularity('bulanan');
                            setFocusedMovementKey(null);
                          }}
                          className={`px-2.5 py-1 text-xs font-semibold rounded-md cursor-pointer transition-colors ${
                            chartGranularity === 'bulanan'
                              ? 'bg-white text-slate-900 shadow-sm'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Bulanan
                        </button>
                      </div>

                      {chartGranularity === 'bulanan' && (
                        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
                          {([6, 12] as const).map((months) => (
                            <button
                              key={months}
                              type="button"
                              onClick={() => {
                                setChartMonthRange(months);
                                setFocusedMovementKey(null);
                              }}
                              className={`px-2.5 py-1 text-xs font-semibold rounded-md cursor-pointer transition-colors ${
                                chartMonthRange === months
                                  ? 'bg-white text-blue-800 shadow-sm'
                                  : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              {months} Bulan
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Legend & Summary Totals for Active Chart Window */}
                  <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="flex flex-wrap items-center gap-4 text-slate-600">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-xs bg-emerald-600 inline-block" />
                        Pendapatan
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-xs bg-red-600 inline-block" />
                        Pengeluaran
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-3 h-0.5 bg-blue-700 inline-block" />
                        Kurva Saldo Kumulatif
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-xs bg-amber-500 inline-block" />
                        Ada Mutasi Cash ↔ Rekening
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums text-xs">
                      <span className="text-emerald-700 font-semibold">
                        +{formatCompactRupiah(movementSeries.totalSeriesIncome)}
                      </span>
                      <span aria-hidden="true" className="text-slate-300">
                        ·
                      </span>
                      <span className="text-red-700 font-semibold">
                        -{formatCompactRupiah(movementSeries.totalSeriesExpense)}
                      </span>
                      <span aria-hidden="true" className="text-slate-300">
                        ·
                      </span>
                      <span
                        className={`font-bold ${
                          movementSeries.totalSeriesNet >= 0
                            ? 'text-blue-800'
                            : 'text-red-700'
                        }`}
                      >
                        Bersih: {formatSignedRupiah(movementSeries.totalSeriesNet)}
                      </span>
                    </div>
                  </div>

                  {/* Interactive Dual-Bar + Synchronized Cumulative Curve */}
                  <div className="bg-white border border-slate-200 rounded-xl p-4 overflow-x-auto">
                    <div
                      className={
                        chartGranularity === 'harian' ? 'min-w-[680px]' : 'min-w-[460px]'
                      }
                    >
                      {/* Y-axis Top Reference + Dual Bars */}
                      <div className="flex items-center justify-between text-[11px] font-mono text-slate-400 tabular-nums mb-2">
                        <span>Skala Puncak: {formatRupiah(movementSeries.maxFlow)}</span>
                        <span>
                          {movementSeries.activeBuckets} titik waktu aktif
                          {accountFilter !== 'all' && ' · Filter akun aktif'}
                        </span>
                      </div>

                      <div
                        className="grid gap-1 items-end h-44 border-b border-slate-200 pb-1 relative"
                        style={{
                          gridTemplateColumns: `repeat(${movementSeries.points.length}, minmax(0, 1fr))`,
                        }}
                      >
                        {/* Mid reference line */}
                        <div
                          className="absolute inset-x-0 top-1/2 border-t border-dashed border-slate-100 pointer-events-none"
                          aria-hidden="true"
                        />

                        {movementSeries.points.map((pt) => {
                          const isFocused = activeMovementPoint?.key === pt.key;
                          const incPct =
                            pt.totalIncome > 0
                              ? Math.max(4, Math.round((pt.totalIncome / movementSeries.maxFlow) * 100))
                              : 0;
                          const expPct =
                            pt.totalExpense > 0
                              ? Math.max(4, Math.round((pt.totalExpense / movementSeries.maxFlow) * 100))
                              : 0;
                          return (
                            <button
                              key={pt.key}
                              type="button"
                              onMouseEnter={() => setFocusedMovementKey(pt.key)}
                              onFocus={() => setFocusedMovementKey(pt.key)}
                              onClick={() => setFocusedMovementKey(pt.key)}
                              title={`${pt.fullLabel}\nPendapatan: ${formatRupiah(
                                pt.totalIncome
                              )}\nPengeluaran: ${formatRupiah(pt.totalExpense)}`}
                              className={`h-full flex flex-col justify-end items-center rounded-md px-0.5 pt-2 transition-colors cursor-pointer relative ${
                                isFocused
                                  ? 'bg-blue-50/80 ring-1 ring-blue-200'
                                  : 'hover:bg-slate-50'
                              }`}
                            >
                              {pt.transferCount > 0 && (
                                <span
                                  className="w-1.5 h-1.5 rounded-xs bg-amber-500 absolute top-1"
                                  title={`${pt.transferCount} mutasi dana (${formatRupiah(
                                    pt.transferVolume
                                  )})`}
                                />
                              )}
                              <div className="w-full h-36 flex items-end justify-center gap-0.5">
                                <div
                                  className={`rounded-t-xs transition-all duration-200 ${
                                    chartGranularity === 'harian' ? 'w-2' : 'w-4'
                                  } ${
                                    pt.totalIncome > 0 ? 'bg-emerald-600' : 'bg-slate-100'
                                  }`}
                                  style={{
                                    height: pt.totalIncome > 0 ? `${incPct}%` : '2px',
                                  }}
                                />
                                <div
                                  className={`rounded-t-xs transition-all duration-200 ${
                                    chartGranularity === 'harian' ? 'w-2' : 'w-4'
                                  } ${
                                    pt.totalExpense > 0 ? 'bg-red-600' : 'bg-slate-100'
                                  }`}
                                  style={{
                                    height: pt.totalExpense > 0 ? `${expPct}%` : '2px',
                                  }}
                                />
                              </div>
                            </button>
                          );
                        })}
                      </div>

                      {/* Synchronized Cumulative Cashflow Curve */}
                      <div className="mt-3">
                        <div className="flex items-center justify-between text-[11px] font-mono text-slate-400 tabular-nums mb-1">
                          <span>Pergerakan Arus Kas Kumulatif</span>
                          <span>
                            Rentang: {formatCompactRupiah(movementSeries.minCum)} s.d.{' '}
                            {formatCompactRupiah(movementSeries.maxCum)}
                          </span>
                        </div>
                        <div className="relative h-20 w-full border border-slate-100 rounded-lg bg-slate-50/50 overflow-hidden">
                          {(() => {
                            const pts = movementSeries.points;
                            const n = pts.length || 1;
                            const zeroTopPct =
                              ((movementSeries.maxCum - 0) / movementSeries.cumSpan) * 80 + 10;
                            const polylinePoints = pts
                              .map((p, idx) => {
                                const x = ((idx + 0.5) / n) * 1000;
                                const y =
                                  ((movementSeries.maxCum - p.cumulativeNet) /
                                    movementSeries.cumSpan) *
                                    80 +
                                  10;
                                return `${x.toFixed(1)},${y.toFixed(1)}`;
                              })
                              .join(' ');
                            const areaPoints =
                              n > 0
                                ? `${(0.5 / n) * 1000},${zeroTopPct.toFixed(
                                    1
                                  )} ${polylinePoints} ${((n - 0.5) / n) * 1000},${zeroTopPct.toFixed(
                                    1
                                  )}`
                                : '';

                            return (
                              <>
                                <div
                                  className="absolute inset-x-0 border-t border-dashed border-slate-300 pointer-events-none"
                                  style={{ top: `${zeroTopPct}%` }}
                                />
                                <svg
                                  viewBox="0 0 1000 100"
                                  preserveAspectRatio="none"
                                  className="w-full h-full block"
                                >
                                  {areaPoints && (
                                    <polygon
                                      points={areaPoints}
                                      fill="rgba(29, 78, 216, 0.08)"
                                    />
                                  )}
                                  {polylinePoints && (
                                    <polyline
                                      fill="none"
                                      stroke="#1d4ed8"
                                      strokeWidth="2.2"
                                      vectorEffect="non-scaling-stroke"
                                      points={polylinePoints}
                                    />
                                  )}
                                </svg>
                                {pts.map((p, idx) => {
                                  const leftPct = ((idx + 0.5) / n) * 100;
                                  const topPct =
                                    ((movementSeries.maxCum - p.cumulativeNet) /
                                      movementSeries.cumSpan) *
                                      80 +
                                    10;
                                  const isFocused = activeMovementPoint?.key === p.key;
                                  return (
                                    <button
                                      key={p.key}
                                      type="button"
                                      aria-label={`Kumulatif ${p.fullLabel}`}
                                      onMouseEnter={() => setFocusedMovementKey(p.key)}
                                      onClick={() => setFocusedMovementKey(p.key)}
                                      style={{
                                        left: `${leftPct}%`,
                                        top: `${topPct}%`,
                                      }}
                                      className={`absolute -translate-x-1/2 -translate-y-1/2 rounded-full cursor-pointer transition-transform ${
                                        isFocused
                                          ? 'w-3 h-3 bg-blue-700 ring-2 ring-white shadow-sm scale-110 z-10'
                                          : 'w-1.5 h-1.5 bg-blue-600/70 hover:scale-150'
                                      }`}
                                    />
                                  );
                                })}
                              </>
                            );
                          })()}
                        </div>

                        {/* X-Axis Labels */}
                        <div
                          className="grid gap-1 mt-1.5"
                          style={{
                            gridTemplateColumns: `repeat(${movementSeries.points.length}, minmax(0, 1fr))`,
                          }}
                        >
                          {movementSeries.points.map((pt) => {
                            const isFocused = activeMovementPoint?.key === pt.key;
                            return (
                              <button
                                key={pt.key}
                                type="button"
                                onClick={() => setFocusedMovementKey(pt.key)}
                                className={`text-center font-mono text-[10px] tabular-nums truncate cursor-pointer ${
                                  isFocused
                                    ? 'font-bold text-blue-700'
                                    : 'text-slate-500 hover:text-slate-800'
                                }`}
                              >
                                {pt.shortLabel}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Interactive Point Inspector Bar */}
                  {activeMovementPoint && (
                    <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
                      <div>
                        <div className="text-xs font-bold text-slate-900">
                          Inspektor Pergerakan: {activeMovementPoint.fullLabel}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {activeMovementPoint.txCount} transaksi operasional ·{' '}
                          {activeMovementPoint.transferCount} mutasi Cash ↔ Rekening
                          {!movementSeries.hasFlow &&
                            ' · Belum ada transaksi tercatat pada rentang waktu ini.'}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs font-mono tabular-nums">
                        <div>
                          <div className="font-sans text-[11px] text-slate-500">
                            Pendapatan
                          </div>
                          <div className="font-bold text-emerald-700">
                            +{formatRupiah(activeMovementPoint.totalIncome)}
                          </div>
                          <div className="font-sans text-[10px] text-slate-500">
                            C: {formatCompactRupiah(activeMovementPoint.incomeCash)} · T:{' '}
                            {formatCompactRupiah(activeMovementPoint.incomeTransfer)}
                          </div>
                        </div>
                        <div>
                          <div className="font-sans text-[11px] text-slate-500">
                            Pengeluaran
                          </div>
                          <div className="font-bold text-red-700">
                            -{formatRupiah(activeMovementPoint.totalExpense)}
                          </div>
                          <div className="font-sans text-[10px] text-slate-500">
                            C: {formatCompactRupiah(activeMovementPoint.expenseCash)} · T:{' '}
                            {formatCompactRupiah(activeMovementPoint.expenseTransfer)}
                          </div>
                        </div>
                        <div>
                          <div className="font-sans text-[11px] text-slate-500">
                            Arus Kas Bersih
                          </div>
                          <div
                            className={`font-bold ${
                              activeMovementPoint.net >= 0
                                ? 'text-blue-800'
                                : 'text-red-700'
                            }`}
                          >
                            {formatSignedRupiah(activeMovementPoint.net)}
                          </div>
                        </div>
                        <div>
                          <div className="font-sans text-[11px] text-slate-500">
                            Saldo Kumulatif
                          </div>
                          <div
                            className={`font-bold ${
                              activeMovementPoint.cumulativeNet >= 0
                                ? 'text-slate-900'
                                : 'text-red-700'
                            }`}
                          >
                            {formatSignedRupiah(activeMovementPoint.cumulativeNet)}
                          </div>
                        </div>
                        <div>
                          <div className="font-sans text-[11px] text-slate-500">
                            Mutasi Dana
                          </div>
                          <div className="font-bold text-amber-700">
                            {formatRupiah(activeMovementPoint.transferVolume)}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* B. 2-Column Movement Breakdown: Per Akun Kas/Rekening & Dinamika Cash vs Transfer */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  {/* Left: Pergerakan Saldo per Kas Tunai & Rekening Bank */}
                  <div className="lg:col-span-7 border border-slate-200 rounded-xl p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                      <div>
                        <h4 className="font-display text-sm font-bold text-slate-900">
                          Pergerakan Dana per Kas &amp; Rekening ({periodLabel})
                        </h4>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Aliran masuk, keluar, mutasi perpindahan internal, dan posisi saldo akhir setiap akun.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => openTransferModal('cash-to-bank')}
                        className="px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg inline-flex items-center gap-1.5 cursor-pointer no-print"
                      >
                        <ArrowLeftRight className="w-3.5 h-3.5" />
                        <span>Pindah Dana</span>
                      </button>
                    </div>

                    {/* Visual Liquidity Split: Kas Tunai vs Rekening Bank */}
                    {(() => {
                      const positiveCash = Math.max(0, totalCashBalance);
                      const positiveBank = Math.max(0, totalBankBalance);
                      const sumPos = positiveCash + positiveBank;
                      const cashPct = sumPos > 0 ? Math.round((positiveCash / sumPos) * 100) : 0;
                      const bankPct = sumPos > 0 ? 100 - cashPct : 0;
                      return (
                        <div className="bg-slate-50 border border-slate-200/80 rounded-lg p-3 space-y-2">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-medium text-slate-700">
                              Proporsi Likuiditas Kas Tunai vs Rekening Bank
                            </span>
                            <span className="font-mono text-[11px] text-slate-600 tabular-nums">
                              Tunai {cashPct}% · Rekening {bankPct}%
                            </span>
                          </div>
                          <div className="w-full h-2.5 bg-slate-200 rounded-full overflow-hidden flex">
                            {cashPct > 0 && (
                              <div
                                className="h-full bg-amber-500"
                                style={{ width: `${cashPct}%` }}
                              />
                            )}
                            {bankPct > 0 && (
                              <div
                                className="h-full bg-blue-700"
                                style={{ width: `${bankPct}%` }}
                              />
                            )}
                          </div>
                        </div>
                      );
                    })()}

                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                            <th className="py-2 pr-3">Kas / Rekening</th>
                            <th className="py-2 px-2 text-right whitespace-nowrap">Masuk</th>
                            <th className="py-2 px-2 text-right whitespace-nowrap">Keluar</th>
                            <th className="py-2 px-2 text-right whitespace-nowrap">Mutasi Net</th>
                            <th className="py-2 pl-2 text-right whitespace-nowrap">Saldo Akhir</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {accountPeriodMovements.map((row) => {
                            const isSelected = accountFilter === row.account.id;
                            return (
                              <tr
                                key={row.account.id}
                                onClick={() =>
                                  setAccountFilter((prev) =>
                                    prev === row.account.id ? 'all' : row.account.id
                                  )
                                }
                                className={`cursor-pointer transition-colors ${
                                  isSelected ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                                }`}
                              >
                                <td className="py-2.5 pr-3">
                                  <div className="font-semibold text-slate-900">
                                    {row.account.name}
                                  </div>
                                  <div className="text-[11px] text-slate-500">
                                    {row.account.kind === 'cash'
                                      ? 'Kas Tunai'
                                      : `${row.account.bankName}${
                                          row.account.accountNumber
                                            ? ` · ${row.account.accountNumber}`
                                            : ''
                                        }`}
                                  </div>
                                </td>
                                <td className="py-2.5 px-2 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                                  +{formatRupiah(row.periodIn)}
                                </td>
                                <td className="py-2.5 px-2 text-right font-mono tabular-nums text-red-700 whitespace-nowrap">
                                  -{formatRupiah(row.periodOut)}
                                </td>
                                <td
                                  className={`py-2.5 px-2 text-right font-mono tabular-nums whitespace-nowrap ${
                                    row.periodNetTransfer > 0
                                      ? 'text-blue-700'
                                      : row.periodNetTransfer < 0
                                      ? 'text-amber-700'
                                      : 'text-slate-400'
                                  }`}
                                >
                                  {row.periodNetTransfer === 0
                                    ? '—'
                                    : `${row.periodNetTransfer > 0 ? '+' : '-'}${formatRupiah(
                                        Math.abs(row.periodNetTransfer)
                                      )}`}
                                </td>
                                <td
                                  className={`py-2.5 pl-2 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                                    row.liveBalance >= 0 ? 'text-slate-900' : 'text-red-700'
                                  }`}
                                >
                                  {formatSignedRupiah(row.liveBalance)}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Right: Dinamika Arus Kas, Jalur Cash/Transfer & Kategori Teratas */}
                  <div className="lg:col-span-5 border border-slate-200 rounded-xl p-5 flex flex-col justify-between space-y-4">
                    <div className="space-y-4">
                      <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
                        <div>
                          <h4 className="font-display text-sm font-bold text-slate-900">
                            Dinamika Cash, Transfer &amp; Mutasi
                          </h4>
                          <p className="text-xs text-slate-500 mt-0.5">
                            Rasio serapan biaya &amp; komposisi metode ({periodLabel})
                          </p>
                        </div>
                        {periodMetrics.netBalance >= 0 ? (
                          <TrendingUp className="w-4 h-4 text-emerald-600 shrink-0" />
                        ) : (
                          <TrendingDown className="w-4 h-4 text-red-600 shrink-0" />
                        )}
                      </div>

                      {/* Expense-to-Income Burn Ratio */}
                      {(() => {
                        const ratio =
                          periodMetrics.totalIncome > 0
                            ? Math.round(
                                (periodMetrics.totalExpense / periodMetrics.totalIncome) * 100
                              )
                            : periodMetrics.totalExpense > 0
                            ? 100
                            : 0;
                        const incCashPct =
                          periodMetrics.totalIncome > 0
                            ? Math.round(
                                (periodMetrics.incomeCash / periodMetrics.totalIncome) * 100
                              )
                            : 0;
                        const expCashPct =
                          periodMetrics.totalExpense > 0
                            ? Math.round(
                                (periodMetrics.expenseCash / periodMetrics.totalExpense) * 100
                              )
                            : 0;

                        return (
                          <div className="space-y-3">
                            <div className="p-3 bg-slate-50 rounded-lg border border-slate-200/80 space-y-1.5">
                              <div className="flex items-center justify-between text-xs">
                                <span className="font-medium text-slate-700">
                                  Rasio Pengeluaran vs Pendapatan
                                </span>
                                <span
                                  className={`font-mono font-bold tabular-nums ${
                                    ratio <= 80
                                      ? 'text-emerald-700'
                                      : ratio <= 100
                                      ? 'text-amber-700'
                                      : 'text-red-700'
                                  }`}
                                >
                                  {ratio}%
                                </span>
                              </div>
                              <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                                <div
                                  className={`h-full ${
                                    ratio <= 80
                                      ? 'bg-emerald-600'
                                      : ratio <= 100
                                      ? 'bg-amber-500'
                                      : 'bg-red-600'
                                  }`}
                                  style={{ width: `${Math.min(100, ratio)}%` }}
                                />
                              </div>
                            </div>

                            <div className="grid grid-cols-2 gap-3 text-xs">
                              <div className="p-3 border border-slate-200 rounded-lg space-y-1">
                                <div className="text-[11px] text-slate-500">
                                  Pendapatan Cash vs Transfer
                                </div>
                                <div className="font-mono font-bold text-emerald-700 tabular-nums">
                                  {incCashPct}% Cash · {100 - incCashPct}% Transfer
                                </div>
                              </div>
                              <div className="p-3 border border-slate-200 rounded-lg space-y-1">
                                <div className="text-[11px] text-slate-500">
                                  Pengeluaran Cash vs Transfer
                                </div>
                                <div className="font-mono font-bold text-red-700 tabular-nums">
                                  {expCashPct}% Cash · {100 - expCashPct}% Transfer
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })()}

                      {/* Ringkasan Mutasi Internal Cash <-> Rekening */}
                      <div className="border-t border-slate-100 pt-3 space-y-2 text-xs">
                        <div className="flex items-center justify-between font-semibold text-slate-800">
                          <span>Volume Perpindahan Dana ({transferDirectionSummary.count}x)</span>
                          <span className="font-mono text-blue-800 tabular-nums">
                            {formatRupiah(transferDirectionSummary.totalVolume)}
                          </span>
                        </div>
                        <div className="grid grid-cols-3 gap-2 text-[11px]">
                          <div className="p-2 bg-slate-50 rounded-lg">
                            <div className="text-slate-500">Cash → Bank</div>
                            <div className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                              {formatCompactRupiah(transferDirectionSummary.cashToBank)}
                            </div>
                          </div>
                          <div className="p-2 bg-slate-50 rounded-lg">
                            <div className="text-slate-500">Bank → Cash</div>
                            <div className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                              {formatCompactRupiah(transferDirectionSummary.bankToCash)}
                            </div>
                          </div>
                          <div className="p-2 bg-slate-50 rounded-lg">
                            <div className="text-slate-500">Antar Bank</div>
                            <div className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                              {formatCompactRupiah(transferDirectionSummary.bankToBank)}
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Top Moving Categories Preview */}
                      <div className="border-t border-slate-100 pt-3 space-y-2 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-slate-800">
                            Kategori Pergerakan Terbesar
                          </span>
                          <button
                            type="button"
                            onClick={() => setLedgerTab('per-kategori')}
                            className="text-[11px] font-semibold text-blue-700 hover:underline cursor-pointer no-print"
                          >
                            Buka Semua Kategori →
                          </button>
                        </div>
                        <div className="space-y-1.5">
                          {incomeCategoryBreakdown
                            .filter((c) => c.total > 0)
                            .slice(0, 2)
                            .map((c) => (
                              <button
                                key={c.id}
                                type="button"
                                onClick={() => {
                                  setTypeFilter('all');
                                  setCategoryFilter(c.id);
                                  setLedgerTab('per-kategori');
                                }}
                                className="w-full flex items-center justify-between gap-2 text-xs py-1 px-1.5 -mx-1.5 rounded hover:bg-emerald-50/70 transition-colors cursor-pointer text-left"
                              >
                                <span className="min-w-0 flex-1">
                                  <span className="block text-slate-700 truncate">
                                    [Masuk] {c.name}
                                  </span>
                                  {c.description && (
                                    <span className="block text-[10px] text-slate-400 truncate">
                                      {c.description}
                                    </span>
                                  )}
                                </span>
                                <span className="font-mono font-semibold text-emerald-700 tabular-nums shrink-0">
                                  +{formatRupiah(c.total)} ({c.pct}%)
                                </span>
                              </button>
                            ))}
                          {expenseCategoryBreakdown
                            .filter((c) => c.total > 0)
                            .slice(0, 2)
                            .map((c) => (
                              <button
                                key={c.id}
                                type="button"
                                onClick={() => {
                                  setTypeFilter('all');
                                  setCategoryFilter(c.id);
                                  setLedgerTab('per-kategori');
                                }}
                                className="w-full flex items-center justify-between gap-2 text-xs py-1 px-1.5 -mx-1.5 rounded hover:bg-red-50/70 transition-colors cursor-pointer text-left"
                              >
                                <span className="min-w-0 flex-1">
                                  <span className="block text-slate-700 truncate">
                                    [Keluar] {c.name}
                                  </span>
                                  {c.description && (
                                    <span className="block text-[10px] text-slate-400 truncate">
                                      {c.description}
                                    </span>
                                  )}
                                </span>
                                <span className="font-mono font-semibold text-red-700 tabular-nums shrink-0">
                                  -{formatRupiah(c.total)} ({c.pct}%)
                                </span>
                              </button>
                            ))}
                          {incomeCategoryBreakdown.every((c) => c.total === 0) &&
                            expenseCategoryBreakdown.every((c) => c.total === 0) && (
                              <p className="text-[11px] text-slate-400">
                                Belum ada pergerakan kategori pada {periodLabel}.
                              </p>
                            )}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* C. Lini Masa Pergerakan Keuangan Terbaru (Gabungan Transaksi & Mutasi Dana) */}
                <div className="border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="font-display text-sm font-bold text-slate-900">
                        Aktivitas Pergerakan Keuangan Terbaru ({periodLabel})
                      </h4>
                      <p className="text-[11px] text-slate-500">
                        Menampilkan 10 pergerakan terakhir (Pendapatan, Pengeluaran, dan Mutasi Cash ↔ Rekening).
                      </p>
                    </div>
                    <div className="flex items-center gap-2 no-print">
                      <button
                        type="button"
                        onClick={() => setLedgerTab('kronologis')}
                        className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg cursor-pointer"
                      >
                        Lihat Urutan Tanggal
                      </button>
                      <button
                        type="button"
                        onClick={() => setLedgerTab('perpindahan')}
                        className="px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg cursor-pointer"
                      >
                        Lihat Mutasi Dana
                      </button>
                    </div>
                  </div>

                  {recentCombinedMovements.length === 0 ? (
                    <div className="py-10 px-6 text-center space-y-2">
                      <p className="text-xs font-semibold text-slate-700">
                        Belum ada pergerakan keuangan tercatat pada filter ini
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Catat pendapatan, pengeluaran, atau pindah dana untuk melihat pergerakan keuangan secara langsung.
                      </p>
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {recentCombinedMovements.map((item) => {
                        if (item.kind === 'transfer') {
                          const tr = item.tr;
                          return (
                            <div
                              key={item.id}
                              className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-slate-50/70 text-xs"
                            >
                              <div className="flex items-start gap-3 min-w-0">
                                <span className="font-mono text-slate-500 tabular-nums shrink-0 pt-0.5">
                                  {tr.date}
                                </span>
                                <div className="min-w-0">
                                  <div className="font-semibold text-blue-800 truncate">
                                    Mutasi Dana · {tr.fromAccountName} → {tr.toAccountName}
                                  </div>
                                  <div className="text-[11px] text-slate-500 truncate">
                                    {[tr.referenceNo, tr.notes].filter(Boolean).join(' · ') ||
                                      'Perpindahan saldo internal'}
                                  </div>
                                </div>
                              </div>
                              <div className="font-mono font-bold text-blue-800 tabular-nums whitespace-nowrap text-right">
                                {formatRupiah(tr.amount)}
                              </div>
                            </div>
                          );
                        }

                        const tx = item.tx;
                        const isIncome = tx.type === 'pendapatan';
                        return (
                          <div
                            key={item.id}
                            className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-slate-50/70 text-xs"
                          >
                            <div className="flex items-start gap-3 min-w-0">
                              <span className="font-mono text-slate-500 tabular-nums shrink-0 pt-0.5">
                                {tx.date}
                              </span>
                              <div className="min-w-0">
                                <div className="font-semibold text-slate-900 truncate">
                                  {tx.title}
                                </div>
                                <div className="text-[11px] text-slate-500 truncate">
                                  {isIncome ? 'Pendapatan' : 'Pengeluaran'} ·{' '}
                                  {tx.method === 'cash' ? 'Cash' : 'Transfer'} ·{' '}
                                  {tx.bankAccount} · {tx.categoryName}
                                </div>
                              </div>
                            </div>
                            <div
                              className={`font-mono font-bold tabular-nums whitespace-nowrap text-right ${
                                isIncome ? 'text-emerald-700' : 'text-red-700'
                              }`}
                            >
                              {isIncome ? '+' : '-'}
                              {formatRupiah(tx.amount)}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* TAB 1: TAB KATEGORI (NAVIGASI PER KATEGORI + DETAIL TERFOKUS) */}
            {ledgerTab === 'per-kategori' && (
              <div className="p-5 space-y-6">
                {/* Category Tab Control Bar */}
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-4 border-b border-slate-200 no-print">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                      <button
                        type="button"
                        onClick={() => setTypeFilter('all')}
                        className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          typeFilter === 'all'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Semua ({incomeCategoryBreakdown.length + expenseCategoryBreakdown.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setTypeFilter('pendapatan')}
                        className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          typeFilter === 'pendapatan'
                            ? 'bg-white text-emerald-800 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Pendapatan ({incomeCategoryBreakdown.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setTypeFilter('pengeluaran')}
                        className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          typeFilter === 'pengeluaran'
                            ? 'bg-white text-red-800 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Pengeluaran ({expenseCategoryBreakdown.length})
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Cari transaksi / pihak..."
                        className="pl-8 pr-7 py-1.5 text-xs border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 w-48 sm:w-56"
                      />
                      {searchQuery && (
                        <button
                          type="button"
                          onClick={() => setSearchQuery('')}
                          aria-label="Hapus pencarian"
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        openManageModal(
                          typeFilter === 'pendapatan'
                            ? 'kategori-pendapatan'
                            : 'kategori-pengeluaran'
                        )
                      }
                      className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Tags className="w-3.5 h-3.5 text-blue-700" />
                      <span>Kelola / Tambah Kategori</span>
                    </button>
                  </div>
                </div>

                {/* Interactive Horizontal Category Tab Strip */}
                <div className="flex flex-wrap items-center gap-2 no-print" role="tablist" aria-label="Pilih Tab Kategori Keuangan">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={categoryFilter === 'all'}
                    onClick={() => setCategoryFilter('all')}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      categoryFilter === 'all'
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    Semua Kategori ({periodTransactions.length})
                  </button>

                  {categoryTabItems.map((cat) => {
                    const isSelected = categoryFilter === cat.id;
                    const isIncomeCat = cat.type === 'pendapatan';
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        role="tab"
                        aria-selected={isSelected}
                        title={cat.description || cat.name}
                        onClick={() => setCategoryFilter(isSelected ? 'all' : cat.id)}
                        className={`px-3 py-1.5 text-xs font-medium rounded-lg border inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          isSelected
                            ? isIncomeCat
                              ? 'bg-emerald-700 text-white border-emerald-700 font-semibold'
                              : 'bg-red-700 text-white border-red-700 font-semibold'
                            : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-sm shrink-0 ${
                            isSelected
                              ? 'bg-white'
                              : isIncomeCat
                                ? 'bg-emerald-500'
                                : 'bg-red-500'
                          }`}
                        />
                        <span>{cat.name}</span>
                        <span
                          className={`font-mono text-[11px] tabular-nums ${
                            isSelected ? 'text-white/85' : 'text-slate-400'
                          }`}
                        >
                          ({cat.count})
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Focused Single Category View OR All Categories Overview */}
                {focusedCategoryDetail ? (
                  <div className="space-y-5">
                    {/* Focused Category Summary Banner */}
                    <div className="bg-slate-50/80 border border-slate-200 rounded-xl p-5 space-y-4">
                      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`px-2 py-0.5 text-[11px] font-semibold rounded border ${
                                focusedCategoryDetail.type === 'pendapatan'
                                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                  : 'bg-red-50 text-red-800 border-red-200'
                              }`}
                            >
                              {focusedCategoryDetail.type === 'pendapatan'
                                ? 'Kategori Pendapatan'
                                : 'Kategori Pengeluaran'}
                            </span>
                            <span className="text-xs font-mono text-slate-500 tabular-nums">
                              {focusedCategoryDetail.count} transaksi · {focusedCategoryDetail.pct}% porsi periode
                            </span>
                          </div>
                          <h3 className="font-display text-lg font-bold text-slate-900">
                            {focusedCategoryDetail.name}
                          </h3>
                          {focusedCategoryDetail.description && (
                            <p className="text-xs text-slate-500">
                              {focusedCategoryDetail.description}
                            </p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0 no-print">
                          <button
                            type="button"
                            onClick={() => setCategoryFilter('all')}
                            className="px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            ← Semua Kategori
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              openCreateTxModal(
                                focusedCategoryDetail.type,
                                focusedCategoryDetail.type === 'pendapatan' ? 'transfer' : 'cash',
                                focusedCategoryDetail.id
                              )
                            }
                            className={`px-3.5 py-2 text-xs font-semibold text-white rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                              focusedCategoryDetail.type === 'pendapatan'
                                ? 'bg-emerald-700 hover:bg-emerald-800'
                                : 'bg-slate-900 hover:bg-slate-800'
                            }`}
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Catat ke Kategori Ini</span>
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-slate-200">
                        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
                          <div className="text-[11px] font-medium text-slate-500">
                            Total {periodLabel}
                          </div>
                          <div
                            className={`font-mono text-lg font-bold tabular-nums mt-0.5 ${
                              focusedCategoryDetail.type === 'pendapatan'
                                ? 'text-emerald-700'
                                : 'text-red-700'
                            }`}
                          >
                            {formatRupiah(focusedCategoryDetail.total)}
                          </div>
                        </div>
                        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
                          <div className="text-[11px] font-medium text-slate-500">
                            Melalui Cash (Tunai)
                          </div>
                          <div className="font-mono text-lg font-bold text-slate-900 tabular-nums mt-0.5">
                            {formatRupiah(focusedCategoryDetail.cash)}
                          </div>
                        </div>
                        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
                          <div className="text-[11px] font-medium text-slate-500">
                            Melalui Transfer Rekening
                          </div>
                          <div className="font-mono text-lg font-bold text-slate-900 tabular-nums mt-0.5">
                            {formatRupiah(focusedCategoryDetail.transfer)}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Method & Account Quick Filter inside Focused Category */}
                    <div className="flex flex-wrap items-center justify-between gap-3 no-print">
                      <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                        <button
                          type="button"
                          onClick={() => setMethodFilter('all')}
                          className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                            methodFilter === 'all'
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Semua Metode
                        </button>
                        <button
                          type="button"
                          onClick={() => setMethodFilter('cash')}
                          className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                            methodFilter === 'cash'
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Cash
                        </button>
                        <button
                          type="button"
                          onClick={() => setMethodFilter('transfer')}
                          className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                            methodFilter === 'transfer'
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Transfer Bank
                        </button>
                      </div>

                      <select
                        value={accountFilter}
                        onChange={(e) => setAccountFilter(e.target.value)}
                        aria-label="Filter Kas atau Rekening"
                        className="px-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                      >
                        <option value="all">Semua Kas &amp; Rekening</option>
                        {accounts.map((acc) => (
                          <option key={acc.id} value={acc.id}>
                            {acc.kind === 'cash' ? 'Cash: ' : `${acc.bankName}: `}
                            {acc.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Focused Category Transactions Table */}
                    {filteredTransactions.length === 0 ? (
                      <div className="border border-slate-200 rounded-xl py-10 px-6 text-center space-y-3">
                        <p className="text-sm font-semibold text-slate-800">
                          Belum ada transaksi pada kategori &ldquo;{focusedCategoryDetail.name}&rdquo;
                        </p>
                        <p className="text-xs text-slate-500 max-w-md mx-auto">
                          Catat transaksi baru atau ubah filter metode/periode di atas.
                        </p>
                        <button
                          type="button"
                          onClick={() =>
                            openCreateTxModal(
                              focusedCategoryDetail.type,
                              focusedCategoryDetail.type === 'pendapatan' ? 'transfer' : 'cash',
                              focusedCategoryDetail.id
                            )
                          }
                          className={`px-3.5 py-2 text-xs font-semibold text-white rounded-lg cursor-pointer no-print ${
                            focusedCategoryDetail.type === 'pendapatan'
                              ? 'bg-emerald-700 hover:bg-emerald-800'
                              : 'bg-slate-900 hover:bg-slate-800'
                          }`}
                        >
                          + Catat Transaksi Pertama
                        </button>
                      </div>
                    ) : (
                      <div className="border border-slate-200 rounded-xl overflow-hidden">
                        {/* Mobile cards (< md) */}
                        <div className="md:hidden divide-y divide-slate-100">
                          {filteredTransactions.map((tx) => {
                            const isIncome = tx.type === 'pendapatan';
                            return (
                              <div key={tx.id} className="p-3.5 space-y-1.5 text-xs">
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <div className="font-semibold text-slate-900 truncate">
                                      {tx.title}
                                    </div>
                                    <div className="text-[11px] text-slate-500 mt-0.5">
                                      <span className="font-mono">{tx.date}</span> ·{' '}
                                      {tx.method === 'cash' ? 'Cash' : 'Transfer'} ·{' '}
                                      <span className="truncate">{tx.bankAccount}</span>
                                    </div>
                                  </div>
                                  <div className="text-right shrink-0">
                                    <div
                                      className={`font-mono font-bold tabular-nums ${
                                        isIncome ? 'text-emerald-700' : 'text-red-700'
                                      }`}
                                    >
                                      {isIncome ? '+' : '-'}
                                      {formatRupiah(tx.amount)}
                                    </div>
                                  </div>
                                </div>
                                {(tx.counterparty || tx.notes || tx.referenceNo) && (
                                  <div className="text-[11px] text-slate-500 flex flex-wrap items-center justify-between gap-2">
                                    <span className="truncate">
                                      {[tx.referenceNo, tx.counterparty, tx.notes]
                                        .filter(Boolean)
                                        .join(' · ')}
                                    </span>
                                    <span className="no-print shrink-0">
                                      {renderTransactionActions(tx)}
                                    </span>
                                  </div>
                                )}
                                {!tx.counterparty && !tx.notes && !tx.referenceNo && (
                                  <div className="flex justify-end no-print">
                                    {renderTransactionActions(tx)}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>

                        {/* Desktop table (md+) */}
                        <div className="hidden md:block overflow-x-auto">
                          <table className="w-full text-left border-collapse text-xs">
                            <thead>
                              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                                <th className="py-2.5 px-4 whitespace-nowrap">Tanggal</th>
                                <th className="py-2.5 px-4 whitespace-nowrap">Metode</th>
                                <th className="py-2.5 px-4">Kas / Rekening &amp; Bukti</th>
                                <th className="py-2.5 px-4">Keterangan &amp; Pihak Terkait</th>
                                <th className="py-2.5 px-4 text-right whitespace-nowrap">Nominal</th>
                                <th className="py-2.5 px-4 text-right whitespace-nowrap no-print">Aksi</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {filteredTransactions.map((tx) => {
                                const isIncome = tx.type === 'pendapatan';
                                return (
                                  <tr key={tx.id} className="hover:bg-slate-50/70">
                                    <td className="py-2.5 px-4 w-28 whitespace-nowrap font-mono tabular-nums text-slate-600">
                                      {tx.date}
                                    </td>
                                    <td className="py-2.5 px-4 w-24 whitespace-nowrap font-medium text-slate-700">
                                      {tx.method === 'cash' ? 'Cash' : 'Transfer'}
                                    </td>
                                    <td className="py-2.5 px-4 w-56 text-slate-700">
                                      <div className="truncate max-w-[220px]">
                                        {tx.bankAccount}
                                      </div>
                                      {tx.referenceNo && (
                                        <div className="text-[11px] font-mono text-slate-400">
                                          {tx.referenceNo}
                                        </div>
                                      )}
                                    </td>
                                    <td className="py-2.5 px-4">
                                      <div className="font-semibold text-slate-900">
                                        {tx.title}
                                      </div>
                                      {(tx.counterparty || tx.notes) && (
                                        <div className="text-[11px] text-slate-500">
                                          {[tx.counterparty, tx.notes].filter(Boolean).join(' · ')}
                                        </div>
                                      )}
                                    </td>
                                    <td
                                      className={`py-2.5 px-4 text-right whitespace-nowrap font-mono font-bold tabular-nums ${
                                        isIncome ? 'text-emerald-700' : 'text-red-700'
                                      }`}
                                    >
                                      {isIncome ? '+' : '-'}
                                      {formatRupiah(tx.amount)}
                                    </td>
                                    <td className="py-2.5 px-4 w-20 text-right whitespace-nowrap no-print">
                                      {renderTransactionActions(tx)}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-8">
                    {/* Ringkasan Kelompok Kategori */}
                    <div
                      className={`grid grid-cols-1 ${
                        typeFilter === 'all' ? 'lg:grid-cols-2' : ''
                      } gap-6 items-stretch`}
                    >
                      {typeFilter !== 'pengeluaran' && (
                        <section className="bg-slate-50/40 border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
                          <div>
                            <div className="flex items-center justify-between gap-3 pb-3.5 border-b border-slate-200">
                              <div>
                                <h3 className="font-display text-sm font-bold text-slate-900">
                                  Kelompok Kategori Pendapatan
                                </h3>
                                <p className="text-xs text-slate-500 mt-0.5">
                                  Klik kategori untuk membuka tab detail ({periodLabel})
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={() => openManageModal('kategori-pendapatan')}
                                className="px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 rounded-lg whitespace-nowrap shrink-0 cursor-pointer no-print"
                              >
                                Atur Kategori Masuk
                              </button>
                            </div>

                            <div className="divide-y divide-slate-100 mt-2">
                              {incomeCategoryBreakdown.map((cat) => (
                                <button
                                  key={cat.id}
                                  type="button"
                                  onClick={() => setCategoryFilter(cat.id)}
                                  className="w-full text-left py-3 px-2 -mx-2 rounded-lg hover:bg-white transition-colors cursor-pointer block"
                                >
                                  <div className="flex items-center justify-between gap-3">
                                    <div className="min-w-0">
                                      <div className="text-xs font-semibold text-slate-900 truncate">
                                        {cat.name}
                                      </div>
                                      <div
                                        className={`text-[11px] leading-snug mt-0.5 line-clamp-2 ${
                                          cat.description
                                            ? 'text-slate-600'
                                            : 'text-slate-400 italic'
                                        }`}
                                      >
                                        {cat.description || 'Tanpa keterangan'}
                                      </div>
                                      <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-1.5 mt-0.5">
                                        <span>
                                          Cash:{' '}
                                          <span className="font-mono tabular-nums text-slate-700">
                                            {formatRupiah(cat.cash)}
                                          </span>
                                        </span>
                                        <span aria-hidden="true">·</span>
                                        <span>
                                          Transfer:{' '}
                                          <span className="font-mono tabular-nums text-slate-700">
                                            {formatRupiah(cat.transfer)}
                                          </span>
                                        </span>
                                        <span aria-hidden="true">·</span>
                                        <span className="font-mono tabular-nums">
                                          {cat.count} entri
                                        </span>
                                      </div>
                                    </div>
                                    <div className="text-right shrink-0">
                                      <div className="font-mono text-xs font-bold text-emerald-700 tabular-nums">
                                        {formatRupiah(cat.total)}
                                      </div>
                                      <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                                        {cat.pct}%
                                      </div>
                                    </div>
                                  </div>
                                  <div className="w-full h-1.5 bg-slate-200/70 rounded-full overflow-hidden flex mt-2">
                                    {periodMetrics.totalIncome > 0 && cat.cash > 0 && (
                                      <div
                                        className="h-full bg-emerald-400"
                                        style={{
                                          width: `${Math.min(
                                            100,
                                            (cat.cash / periodMetrics.totalIncome) * 100
                                          )}%`,
                                        }}
                                      />
                                    )}
                                    {periodMetrics.totalIncome > 0 && cat.transfer > 0 && (
                                      <div
                                        className="h-full bg-emerald-700"
                                        style={{
                                          width: `${Math.min(
                                            100,
                                            (cat.transfer / periodMetrics.totalIncome) * 100
                                          )}%`,
                                        }}
                                      />
                                    )}
                                  </div>
                                </button>
                              ))}
                            </div>
                          </div>

                          <div className="pt-3 mt-2 border-t border-slate-200 flex items-center justify-between text-[11px] text-slate-500">
                            <div className="flex items-center gap-4">
                              <span className="inline-flex items-center gap-1.5">
                                <span className="w-2.5 h-2.5 rounded-sm bg-emerald-400 inline-block" />
                                Cash
                              </span>
                              <span className="inline-flex items-center gap-1.5">
                                <span className="w-2.5 h-2.5 rounded-sm bg-emerald-700 inline-block" />
                                Transfer Rekening
                              </span>
                            </div>
                            <span className="font-mono font-semibold text-emerald-800 tabular-nums">
                              Total: {formatRupiah(periodMetrics.totalIncome)}
                            </span>
                          </div>
                        </section>
                      )}

                      {typeFilter !== 'pendapatan' && (
                        <section className="bg-slate-50/40 border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
                          <div>
                            <div className="flex items-center justify-between gap-3 pb-3.5 border-b border-slate-200">
                              <div>
                                <h3 className="font-display text-sm font-bold text-slate-900">
                                  Kelompok Kategori Pengeluaran
                                </h3>
                                <p className="text-xs text-slate-500 mt-0.5">
                                  Klik kategori untuk membuka tab detail ({periodLabel})
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={() => openManageModal('kategori-pengeluaran')}
                                className="px-3 py-1.5 text-xs font-semibold text-red-800 bg-red-50 hover:bg-red-100 rounded-lg whitespace-nowrap shrink-0 cursor-pointer no-print"
                              >
                                Atur Kategori Keluar
                              </button>
                            </div>

                            <div className="divide-y divide-slate-100 mt-2">
                              {expenseCategoryBreakdown.map((cat) => (
                                <button
                                  key={cat.id}
                                  type="button"
                                  onClick={() => setCategoryFilter(cat.id)}
                                  className="w-full text-left py-3 px-2 -mx-2 rounded-lg hover:bg-white transition-colors cursor-pointer block"
                                >
                                  <div className="flex items-center justify-between gap-3">
                                    <div className="min-w-0">
                                      <div className="text-xs font-semibold text-slate-900 truncate">
                                        {cat.name}
                                      </div>
                                      <div
                                        className={`text-[11px] leading-snug mt-0.5 line-clamp-2 ${
                                          cat.description
                                            ? 'text-slate-600'
                                            : 'text-slate-400 italic'
                                        }`}
                                      >
                                        {cat.description || 'Tanpa keterangan'}
                                      </div>
                                      <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-1.5 mt-0.5">
                                        <span>
                                          Cash:{' '}
                                          <span className="font-mono tabular-nums text-slate-700">
                                            {formatRupiah(cat.cash)}
                                          </span>
                                        </span>
                                        <span aria-hidden="true">·</span>
                                        <span>
                                          Transfer:{' '}
                                          <span className="font-mono tabular-nums text-slate-700">
                                            {formatRupiah(cat.transfer)}
                                          </span>
                                        </span>
                                        <span aria-hidden="true">·</span>
                                        <span className="font-mono tabular-nums">
                                          {cat.count} entri
                                        </span>
                                      </div>
                                    </div>
                                    <div className="text-right shrink-0">
                                      <div className="font-mono text-xs font-bold text-red-700 tabular-nums">
                                        {formatRupiah(cat.total)}
                                      </div>
                                      <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                                        {cat.pct}%
                                      </div>
                                    </div>
                                  </div>
                                  <div className="w-full h-1.5 bg-slate-200/70 rounded-full overflow-hidden flex mt-2">
                                    {periodMetrics.totalExpense > 0 && cat.cash > 0 && (
                                      <div
                                        className="h-full bg-amber-500"
                                        style={{
                                          width: `${Math.min(
                                            100,
                                            (cat.cash / periodMetrics.totalExpense) * 100
                                          )}%`,
                                        }}
                                      />
                                    )}
                                    {periodMetrics.totalExpense > 0 && cat.transfer > 0 && (
                                      <div
                                        className="h-full bg-red-600"
                                        style={{
                                          width: `${Math.min(
                                            100,
                                            (cat.transfer / periodMetrics.totalExpense) * 100
                                          )}%`,
                                        }}
                                      />
                                    )}
                                  </div>
                                </button>
                              ))}
                            </div>
                          </div>

                          <div className="pt-3 mt-2 border-t border-slate-200 flex items-center justify-between text-[11px] text-slate-500">
                            <div className="flex items-center gap-4">
                              <span className="inline-flex items-center gap-1.5">
                                <span className="w-2.5 h-2.5 rounded-sm bg-amber-500 inline-block" />
                                Cash
                              </span>
                              <span className="inline-flex items-center gap-1.5">
                                <span className="w-2.5 h-2.5 rounded-sm bg-red-600 inline-block" />
                                Transfer Rekening
                              </span>
                            </div>
                            <span className="font-mono font-semibold text-red-800 tabular-nums">
                              Total: {formatRupiah(periodMetrics.totalExpense)}
                            </span>
                          </div>
                        </section>
                      )}
                    </div>

                    {filteredTransactions.length === 0 ? (
                      <div className="py-10 text-center space-y-3 border border-slate-200 rounded-xl">
                        <p className="text-sm font-semibold text-slate-800">
                          Belum ada transaksi keuangan pada filter ini
                        </p>
                        <p className="text-xs text-slate-500 max-w-md mx-auto">
                          Catat pendapatan masuk (Cash atau Transfer Rekening BRI/BCA/Mandiri) atau pengeluaran perusahaan agar otomatis dikelompokkan rapi per kategori.
                        </p>
                        <div className="pt-1 flex flex-wrap items-center justify-center gap-2 no-print">
                          <button
                            type="button"
                            onClick={() => openCreateTxModal('pendapatan', 'transfer')}
                            className="px-3.5 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer"
                          >
                            + Catat Pendapatan
                          </button>
                          <button
                            type="button"
                            onClick={() => openCreateTxModal('pengeluaran', 'cash')}
                            className="px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
                          >
                            + Catat Pengeluaran
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        {/* Kelompok Pendapatan per Kategori */}
                        {groupedTransactions.pendapatan.length > 0 && (
                          <div className="space-y-4">
                            <div className="flex items-center justify-between pb-2 border-b border-emerald-200">
                              <h4 className="font-display text-sm font-bold text-emerald-800">
                                A. Kelompok Pendapatan Perusahaan
                              </h4>
                              <span className="font-mono text-xs font-bold text-emerald-700 tabular-nums">
                                Subtotal: {formatRupiah(filteredMetrics.totalIncome)}
                              </span>
                            </div>

                            <div className="space-y-4">
                              {groupedTransactions.pendapatan.map((grp) => (
                                <div
                                  key={grp.categoryId}
                                  className="border border-slate-200 rounded-xl overflow-hidden"
                                >
                                  <div className="px-4 py-2.5 bg-emerald-50/60 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                                    <div className="min-w-0">
                                      <div className="flex items-center gap-2 text-xs">
                                        <button
                                          type="button"
                                          onClick={() => setCategoryFilter(grp.categoryId)}
                                          className="font-bold text-slate-900 hover:text-emerald-800 hover:underline cursor-pointer"
                                        >
                                          {grp.categoryName}
                                        </button>
                                        <span className="text-slate-500 font-mono tabular-nums">
                                          · {grp.items.length} entri
                                        </span>
                                      </div>
                                      {grp.description && (
                                        <p className="text-[11px] text-slate-600 mt-0.5">
                                          {grp.description}
                                        </p>
                                      )}
                                    </div>
                                    <div className="flex flex-wrap items-center gap-3 text-xs font-mono tabular-nums">
                                      <span className="text-slate-600">
                                        Cash: {formatRupiah(grp.cashTotal)}
                                      </span>
                                      <span className="text-slate-600">
                                        Transfer: {formatRupiah(grp.transferTotal)}
                                      </span>
                                      <span className="font-bold text-emerald-700">
                                        Total: {formatRupiah(grp.total)}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          openCreateTxModal(
                                            'pendapatan',
                                            'transfer',
                                            grp.categoryId
                                          )
                                        }
                                        className="font-sans text-[11px] font-semibold text-emerald-800 hover:underline cursor-pointer no-print"
                                      >
                                        + Tambah
                                      </button>
                                    </div>
                                  </div>

                                  {/* Mobile category item cards (< md) */}
                                  <div className="md:hidden divide-y divide-slate-100">
                                    {grp.items.map((tx) => (
                                      <div key={tx.id} className="p-3.5 space-y-1.5 text-xs">
                                        <div className="flex items-start justify-between gap-2">
                                          <div className="min-w-0">
                                            <div className="font-semibold text-slate-900 truncate">
                                              {tx.title}
                                            </div>
                                            <div className="text-[11px] text-slate-500 mt-0.5">
                                              <span className="font-mono">{tx.date}</span> ·{' '}
                                              {tx.method === 'cash' ? 'Cash' : 'Transfer'} ·{' '}
                                              <span>{tx.bankAccount}</span>
                                            </div>
                                          </div>
                                          <div className="font-mono font-bold text-emerald-700 tabular-nums whitespace-nowrap shrink-0">
                                            +{formatRupiah(tx.amount)}
                                          </div>
                                        </div>
                                        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                                          <span className="truncate">
                                            {[tx.referenceNo, tx.counterparty, tx.notes]
                                              .filter(Boolean)
                                              .join(' · ')}
                                          </span>
                                          <span className="no-print shrink-0">
                                            {renderTransactionActions(tx)}
                                          </span>
                                        </div>
                                      </div>
                                    ))}
                                  </div>

                                  <div className="hidden md:block overflow-x-auto">
                                    <table className="w-full text-left border-collapse text-xs">
                                      <tbody className="divide-y divide-slate-100">
                                        {grp.items.map((tx) => (
                                          <tr key={tx.id} className="hover:bg-slate-50/70">
                                            <td className="py-2.5 px-4 w-28 whitespace-nowrap font-mono tabular-nums text-slate-600">
                                              {tx.date}
                                            </td>
                                            <td className="py-2.5 px-4 w-24 whitespace-nowrap font-medium text-slate-700">
                                              {tx.method === 'cash' ? 'Cash' : 'Transfer'}
                                            </td>
                                            <td className="py-2.5 px-4 w-56 text-slate-700">
                                              <div className="truncate max-w-[220px]">
                                                {tx.bankAccount}
                                              </div>
                                              {tx.referenceNo && (
                                                <div className="text-[11px] font-mono text-slate-400">
                                                  {tx.referenceNo}
                                                </div>
                                              )}
                                            </td>
                                            <td className="py-2.5 px-4">
                                              <div className="font-semibold text-slate-900">
                                                {tx.title}
                                              </div>
                                              {(tx.counterparty || tx.notes) && (
                                                <div className="text-[11px] text-slate-500">
                                                  {[tx.counterparty, tx.notes]
                                                    .filter(Boolean)
                                                    .join(' · ')}
                                                </div>
                                              )}
                                            </td>
                                            <td className="py-2.5 px-4 text-right whitespace-nowrap font-mono font-bold text-emerald-700 tabular-nums">
                                              +{formatRupiah(tx.amount)}
                                            </td>
                                            <td className="py-2.5 px-4 w-20 text-right whitespace-nowrap no-print">
                                              {renderTransactionActions(tx)}
                                            </td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Kelompok Pengeluaran per Kategori */}
                        {groupedTransactions.pengeluaran.length > 0 && (
                          <div className="space-y-4">
                            <div className="flex items-center justify-between pb-2 border-b border-red-200">
                              <h4 className="font-display text-sm font-bold text-red-800">
                                {groupedTransactions.pendapatan.length > 0 ? 'B. ' : ''}
                                Kelompok Pengeluaran Perusahaan
                              </h4>
                              <span className="font-mono text-xs font-bold text-red-700 tabular-nums">
                                Subtotal: {formatRupiah(filteredMetrics.totalExpense)}
                              </span>
                            </div>

                            <div className="space-y-4">
                              {groupedTransactions.pengeluaran.map((grp) => (
                                <div
                                  key={grp.categoryId}
                                  className="border border-slate-200 rounded-xl overflow-hidden"
                                >
                                  <div className="px-4 py-2.5 bg-red-50/50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                                    <div className="min-w-0">
                                      <div className="flex items-center gap-2 text-xs">
                                        <button
                                          type="button"
                                          onClick={() => setCategoryFilter(grp.categoryId)}
                                          className="font-bold text-slate-900 hover:text-red-800 hover:underline cursor-pointer"
                                        >
                                          {grp.categoryName}
                                        </button>
                                        <span className="text-slate-500 font-mono tabular-nums">
                                          · {grp.items.length} entri
                                        </span>
                                      </div>
                                      {grp.description && (
                                        <p className="text-[11px] text-slate-600 mt-0.5">
                                          {grp.description}
                                        </p>
                                      )}
                                    </div>
                                    <div className="flex flex-wrap items-center gap-3 text-xs font-mono tabular-nums">
                                      <span className="text-slate-600">
                                        Cash: {formatRupiah(grp.cashTotal)}
                                      </span>
                                      <span className="text-slate-600">
                                        Transfer: {formatRupiah(grp.transferTotal)}
                                      </span>
                                      <span className="font-bold text-red-700">
                                        Total: {formatRupiah(grp.total)}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          openCreateTxModal(
                                            'pengeluaran',
                                            'cash',
                                            grp.categoryId
                                          )
                                        }
                                        className="font-sans text-[11px] font-semibold text-red-800 hover:underline cursor-pointer no-print"
                                      >
                                        + Tambah
                                      </button>
                                    </div>
                                  </div>

                                  {/* Mobile category item cards (< md) */}
                                  <div className="md:hidden divide-y divide-slate-100">
                                    {grp.items.map((tx) => (
                                      <div key={tx.id} className="p-3.5 space-y-1.5 text-xs">
                                        <div className="flex items-start justify-between gap-2">
                                          <div className="min-w-0">
                                            <div className="font-semibold text-slate-900 truncate">
                                              {tx.title}
                                            </div>
                                            <div className="text-[11px] text-slate-500 mt-0.5">
                                              <span className="font-mono">{tx.date}</span> ·{' '}
                                              {tx.method === 'cash' ? 'Cash' : 'Transfer'} ·{' '}
                                              <span>{tx.bankAccount}</span>
                                            </div>
                                          </div>
                                          <div className="font-mono font-bold text-red-700 tabular-nums whitespace-nowrap shrink-0">
                                            -{formatRupiah(tx.amount)}
                                          </div>
                                        </div>
                                        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                                          <span className="truncate">
                                            {[tx.referenceNo, tx.counterparty, tx.notes]
                                              .filter(Boolean)
                                              .join(' · ')}
                                          </span>
                                          <span className="no-print shrink-0">
                                            {renderTransactionActions(tx)}
                                          </span>
                                        </div>
                                      </div>
                                    ))}
                                  </div>

                                  <div className="hidden md:block overflow-x-auto">
                                    <table className="w-full text-left border-collapse text-xs">
                                      <tbody className="divide-y divide-slate-100">
                                        {grp.items.map((tx) => (
                                          <tr key={tx.id} className="hover:bg-slate-50/70">
                                            <td className="py-2.5 px-4 w-28 whitespace-nowrap font-mono tabular-nums text-slate-600">
                                              {tx.date}
                                            </td>
                                            <td className="py-2.5 px-4 w-24 whitespace-nowrap font-medium text-slate-700">
                                              {tx.method === 'cash' ? 'Cash' : 'Transfer'}
                                            </td>
                                            <td className="py-2.5 px-4 w-56 text-slate-700">
                                              <div className="truncate max-w-[220px]">
                                                {tx.bankAccount}
                                              </div>
                                              {tx.referenceNo && (
                                                <div className="text-[11px] font-mono text-slate-400">
                                                  {tx.referenceNo}
                                                </div>
                                              )}
                                            </td>
                                            <td className="py-2.5 px-4">
                                              <div className="font-semibold text-slate-900">
                                                {tx.title}
                                              </div>
                                              {(tx.counterparty || tx.notes) && (
                                                <div className="text-[11px] text-slate-500">
                                                  {[tx.counterparty, tx.notes]
                                                    .filter(Boolean)
                                                    .join(' · ')}
                                                </div>
                                              )}
                                            </td>
                                            <td className="py-2.5 px-4 text-right whitespace-nowrap font-mono font-bold text-red-700 tabular-nums">
                                              -{formatRupiah(tx.amount)}
                                            </td>
                                            <td className="py-2.5 px-4 w-20 text-right whitespace-nowrap no-print">
                                              {renderTransactionActions(tx)}
                                            </td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* TAB 2: JURNAL TRANSAKSI (URUTAN TANGGAL & FILTER LENGKAP) */}
            {ledgerTab === 'kronologis' && (
              <div>
                {/* Contextual Filter Toolbar */}
                <div className="px-5 py-3.5 bg-slate-50/70 border-b border-slate-200 flex flex-col xl:flex-row xl:items-center justify-between gap-3 no-print">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                      <button
                        type="button"
                        onClick={() => setTypeFilter('all')}
                        className={`px-2.5 py-1 text-xs font-semibold rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                          typeFilter === 'all'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Semua Jenis
                      </button>
                      <button
                        type="button"
                        onClick={() => setTypeFilter('pendapatan')}
                        className={`px-2.5 py-1 text-xs font-semibold rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                          typeFilter === 'pendapatan'
                            ? 'bg-white text-emerald-800 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Pendapatan
                      </button>
                      <button
                        type="button"
                        onClick={() => setTypeFilter('pengeluaran')}
                        className={`px-2.5 py-1 text-xs font-semibold rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                          typeFilter === 'pengeluaran'
                            ? 'bg-white text-red-800 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Pengeluaran
                      </button>
                    </div>

                    <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                      <button
                        type="button"
                        onClick={() => setMethodFilter('all')}
                        className={`px-2.5 py-1 text-xs font-semibold rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                          methodFilter === 'all'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Semua Metode
                      </button>
                      <button
                        type="button"
                        onClick={() => setMethodFilter('cash')}
                        className={`px-2.5 py-1 text-xs font-semibold rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                          methodFilter === 'cash'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Cash
                      </button>
                      <button
                        type="button"
                        onClick={() => setMethodFilter('transfer')}
                        className={`px-2.5 py-1 text-xs font-semibold rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                          methodFilter === 'transfer'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Transfer
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={categoryFilter}
                      onChange={(e) => setCategoryFilter(e.target.value)}
                      aria-label="Filter Kategori"
                      className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                    >
                      <option value="all">Semua Kategori</option>
                      {availableFilterCategories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.type === 'pendapatan' ? '[Masuk] ' : '[Keluar] '}
                          {c.name}
                        </option>
                      ))}
                    </select>

                    <select
                      value={accountFilter}
                      onChange={(e) => setAccountFilter(e.target.value)}
                      aria-label="Filter Kas atau Rekening"
                      className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                    >
                      <option value="all">Semua Kas &amp; Rekening</option>
                      {accounts.map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.kind === 'cash' ? 'Cash: ' : `${acc.bankName}: `}
                          {acc.name}
                        </option>
                      ))}
                    </select>

                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Cari uraian, bukti, pihak..."
                        className="pl-8 pr-7 py-1.5 text-xs border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 w-48"
                      />
                      {searchQuery && (
                        <button
                          type="button"
                          onClick={() => setSearchQuery('')}
                          aria-label="Hapus pencarian"
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {filteredTransactions.length === 0 ? (
                  <div className="py-12 px-6 text-center space-y-2">
                    <p className="text-sm font-semibold text-slate-800">
                      Tidak ada transaksi pada filter yang dipilih
                    </p>
                    <p className="text-xs text-slate-500">
                      Ubah filter jenis, metode, kategori, atau periode bulan di atas.
                    </p>
                  </div>
                ) : (
                  <>
                    {/* Mobile Journal Cards (< md) */}
                    <div className="md:hidden divide-y divide-slate-100">
                      {filteredTransactions.map((tx) => {
                        const isIncome = tx.type === 'pendapatan';
                        return (
                          <div key={tx.id} className="p-4 space-y-2 text-xs">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5 mb-0.5">
                                  <span
                                    className={`font-semibold ${
                                      isIncome ? 'text-emerald-700' : 'text-red-700'
                                    }`}
                                  >
                                    {isIncome ? 'Pendapatan' : 'Pengeluaran'}
                                  </span>
                                  <span className="text-slate-400">·</span>
                                  <span className="text-slate-600">
                                    {tx.method === 'cash' ? 'Cash' : 'Transfer'}
                                  </span>
                                  <span className="text-slate-400">·</span>
                                  <span className="font-mono text-slate-500">{tx.date}</span>
                                </div>
                                <div className="font-semibold text-sm text-slate-900 truncate">
                                  {tx.title}
                                </div>
                              </div>
                              <div
                                className={`font-mono font-bold text-sm tabular-nums whitespace-nowrap shrink-0 ${
                                  isIncome ? 'text-emerald-700' : 'text-red-700'
                                }`}
                              >
                                {isIncome ? '+' : '-'}
                                {formatRupiah(tx.amount)}
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                              <div className="min-w-0 truncate">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setCategoryFilter(tx.categoryId);
                                    setLedgerTab('per-kategori');
                                  }}
                                  className="font-medium text-blue-700 hover:underline cursor-pointer"
                                >
                                  {tx.categoryName}
                                </button>
                                <span> · {tx.bankAccount || '—'}</span>
                                {tx.counterparty && <span> · {tx.counterparty}</span>}
                              </div>
                              <div className="no-print shrink-0">
                                {renderTransactionActions(tx)}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <div className="hidden md:block overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                          <th className="py-2.5 px-4 whitespace-nowrap">Tanggal</th>
                          <th className="py-2.5 px-4 whitespace-nowrap">Jenis &amp; Metode</th>
                          <th className="py-2.5 px-4 whitespace-nowrap">Kategori</th>
                          <th className="py-2.5 px-4">Keterangan &amp; Pihak Terkait</th>
                          <th className="py-2.5 px-4">Kas / Rekening &amp; Bukti</th>
                          <th className="py-2.5 px-4 text-right whitespace-nowrap">Nominal</th>
                          <th className="py-2.5 px-4 text-right whitespace-nowrap no-print">Aksi</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-xs">
                        {filteredTransactions.map((tx) => {
                          const isIncome = tx.type === 'pendapatan';
                          return (
                            <tr key={tx.id} className="hover:bg-slate-50/80 align-top">
                              <td className="py-3 px-4 whitespace-nowrap font-mono tabular-nums text-slate-700">
                                {tx.date}
                              </td>
                              <td className="py-3 px-4 whitespace-nowrap">
                                <div
                                  className={`font-semibold ${
                                    isIncome ? 'text-emerald-700' : 'text-red-700'
                                  }`}
                                >
                                  {isIncome ? 'Pendapatan' : 'Pengeluaran'}
                                </div>
                                <div className="text-[11px] text-slate-500 mt-0.5">
                                  {tx.method === 'cash' ? 'Cash (Tunai)' : 'Transfer Bank'}
                                </div>
                              </td>
                              <td className="py-3 px-4 whitespace-nowrap font-medium text-slate-800">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setCategoryFilter(tx.categoryId);
                                    setLedgerTab('per-kategori');
                                  }}
                                  className="hover:text-blue-700 hover:underline cursor-pointer text-left"
                                >
                                  {tx.categoryName}
                                </button>
                              </td>
                              <td className="py-3 px-4 min-w-[220px]">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="font-semibold text-slate-900">{tx.title}</span>
                                  {effectiveWorkspace === 'all' && tx.workspaceId && (
                                    <span
                                      className={`px-1.5 py-0.5 text-[10px] font-bold rounded border ${
                                        tx.workspaceId === 'akun_2'
                                          ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                                          : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                      }`}
                                    >
                                      {getWorkspaceLabel(tx.workspaceId)}
                                    </span>
                                  )}
                                </div>
                                {(tx.counterparty || tx.notes) && (
                                  <div className="text-[11px] text-slate-500 mt-0.5">
                                    {[tx.counterparty, tx.notes].filter(Boolean).join(' · ')}
                                  </div>
                                )}
                              </td>
                              <td className="py-3 px-4 min-w-[180px]">
                                <div className="text-slate-700">{tx.bankAccount || '—'}</div>
                                {tx.referenceNo && (
                                  <div className="text-[11px] font-mono text-slate-500 tabular-nums mt-0.5">
                                    {tx.referenceNo}
                                  </div>
                                )}
                              </td>
                              <td
                                className={`py-3 px-4 text-right whitespace-nowrap font-mono font-bold tabular-nums ${
                                  isIncome ? 'text-emerald-700' : 'text-red-700'
                                }`}
                              >
                                {isIncome ? '+' : '-'}
                                {formatRupiah(tx.amount)}
                              </td>
                              <td className="py-3 px-4 text-right whitespace-nowrap no-print">
                                {renderTransactionActions(tx)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* TAB 3: KAS, REKENING BANK & MUTASI INTERNAL */}
            {ledgerTab === 'perpindahan' && (
              <div className="p-5 space-y-6">
                {/* Saldo Kas Tunai & Rekening Bank Perusahaan */}
                <div className="space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h3 className="font-display text-sm font-bold text-slate-900">
                        Saldo Kas Tunai &amp; Rekening Bank Perusahaan
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Rekap saldo real-time tiap akun (BRI, BCA, Mandiri, Kas Tunai) termasuk mutasi perpindahan dana.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0 no-print">
                      {accountFilter !== 'all' && (
                        <button
                          type="button"
                          onClick={() => setAccountFilter('all')}
                          className="px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          Reset Filter Akun
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => openManageModal('rekening')}
                        className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Landmark className="w-3.5 h-3.5 text-blue-700" />
                        <span>Kelola Rekening / Kas</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => openTransferModal('cash-to-bank')}
                        className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <ArrowLeftRight className="w-3.5 h-3.5" />
                        <span>Pindah Dana (Cash ↔ Bank)</span>
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                    {accountBalances.map((item) => {
                      const isSelected = accountFilter === item.account.id;
                      const isCash = item.account.kind === 'cash';
                      return (
                        <div
                          key={item.account.id}
                          className={`border rounded-xl p-4 transition-colors flex flex-col justify-between gap-3 ${
                            isSelected
                              ? 'border-blue-600 bg-blue-50/40'
                              : 'border-slate-200 bg-white hover:border-slate-300'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap text-[11px] font-semibold">
                                <span
                                  className={`px-2 py-0.5 rounded border ${
                                    isCash
                                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                                      : 'bg-blue-50 text-blue-800 border-blue-200'
                                  }`}
                                >
                                  {isCash ? 'Kas Tunai' : item.account.bankName}
                                </span>
                                {effectiveWorkspace === 'all' && item.account.workspaceId && (
                                  <span
                                    className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${
                                      item.account.workspaceId === 'akun_2'
                                        ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                                        : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                    }`}
                                  >
                                    {getWorkspaceLabel(item.account.workspaceId)}
                                  </span>
                                )}
                                {item.account.accountNumber &&
                                  item.account.accountNumber !== '-' && (
                                    <span className="font-mono text-slate-500 tabular-nums truncate">
                                      {item.account.accountNumber}
                                    </span>
                                  )}
                              </div>
                              <div className="text-sm font-bold text-slate-900 mt-1.5 truncate">
                                {item.account.name}
                              </div>
                              {item.account.holderName && (
                                <div className="text-[11px] text-slate-500 truncate">
                                  a.n. {item.account.holderName}
                                </div>
                              )}
                            </div>

                            <div className="text-right shrink-0">
                              <div className="text-[11px] text-slate-500">Saldo Saat Ini</div>
                              <div
                                className={`font-mono text-base font-bold tabular-nums mt-0.5 ${
                                  item.balance >= 0 ? 'text-slate-900' : 'text-red-700'
                                }`}
                              >
                                {formatSignedRupiah(item.balance)}
                              </div>
                            </div>
                          </div>

                          <div className="pt-2.5 border-t border-slate-100 grid grid-cols-3 gap-2 text-[11px] font-mono tabular-nums">
                            <div>
                              <span className="text-slate-400 font-sans block">Masuk</span>
                              <span className="text-emerald-700 font-semibold">
                                +{formatRupiah(item.totalIn)}
                              </span>
                            </div>
                            <div>
                              <span className="text-slate-400 font-sans block">Keluar</span>
                              <span className="text-red-700 font-semibold">
                                -{formatRupiah(item.totalOut)}
                              </span>
                            </div>
                            <div className="text-right">
                              <span className="text-slate-400 font-sans block">Mutasi Net</span>
                              <span
                                className={`font-semibold ${
                                  item.netTransfer >= 0 ? 'text-blue-700' : 'text-amber-700'
                                }`}
                              >
                                {formatSignedRupiah(item.netTransfer)}
                              </span>
                            </div>
                          </div>

                          <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 no-print">
                            <button
                              type="button"
                              onClick={() =>
                                setAccountFilter((prev) =>
                                  prev === item.account.id ? 'all' : item.account.id
                                )
                              }
                              className={`text-[11px] font-semibold cursor-pointer ${
                                isSelected
                                  ? 'text-blue-800 underline'
                                  : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              {isSelected ? 'Sedang Difilter (Klik Reset)' : 'Filter Mutasi Akun Ini'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setAccountFilter(item.account.id);
                                setLedgerTab('kronologis');
                              }}
                              className="text-[11px] font-semibold text-blue-700 hover:underline cursor-pointer"
                            >
                              Lihat Jurnal →
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Riwayat Perpindahan Dana (Cash <-> Rekening) */}
                <div className="border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-5 py-3.5 bg-slate-50/80 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="font-display text-sm font-bold text-slate-900">
                        Riwayat Perpindahan Dana Internal ({periodLabel})
                      </h4>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Mutasi internal Cash ke Rekening Bank, Rekening ke Cash, atau antar rekening bank (misal BCA ↔ BRI).
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => openTransferModal('cash-to-bank')}
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer no-print"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Catat Perpindahan Dana</span>
                    </button>
                  </div>

                  {periodTransfers.length === 0 ? (
                    <div className="py-12 px-6 text-center space-y-3">
                      <p className="text-sm font-semibold text-slate-800">
                        Belum ada perpindahan dana pada filter/periode ini
                      </p>
                      <p className="text-xs text-slate-500 max-w-md mx-auto">
                        Gunakan fitur Pindah Dana untuk menyetor uang kas tunai ke rekening bank (BRI, BCA, Mandiri) atau menarik tunai dari rekening ke kas perusahaan.
                      </p>
                      <button
                        type="button"
                        onClick={() => openTransferModal('cash-to-bank')}
                        className="px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer no-print"
                      >
                        + Pindah Dana Pertama
                      </button>
                    </div>
                  ) : (
                    <>
                      {/* Mobile Transfer History Cards (< md) */}
                      <div className="md:hidden divide-y divide-slate-100">
                        {periodTransfers.map((tr) => (
                          <div key={tr.id} className="p-4 space-y-2 text-xs">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="font-mono text-[11px] text-slate-500">
                                  {tr.date} {tr.referenceNo ? `· ${tr.referenceNo}` : ''}
                                </div>
                                <div className="mt-1 font-semibold text-slate-900">
                                  <span className="text-red-700">{tr.fromAccountName}</span>{' '}
                                  <span className="text-slate-400">→</span>{' '}
                                  <span className="text-emerald-700">{tr.toAccountName}</span>
                                </div>
                              </div>
                              <div className="font-mono font-bold text-blue-800 tabular-nums whitespace-nowrap shrink-0">
                                {formatRupiah(tr.amount)}
                              </div>
                            </div>
                            <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                              <span className="truncate">{tr.notes || 'Mutasi internal'}</span>
                              <button
                                type="button"
                                onClick={() => requestDeleteTransfer(tr)}
                                title="Hapus perpindahan dana"
                                className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded-md cursor-pointer no-print shrink-0"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>

                      <div className="hidden md:block overflow-x-auto">
                        <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                            <th className="py-2.5 px-4 whitespace-nowrap">Tanggal</th>
                            <th className="py-2.5 px-4">Dari Akun (Sumber)</th>
                            <th className="py-2.5 px-4">Ke Akun (Tujuan)</th>
                            <th className="py-2.5 px-4 whitespace-nowrap">No. Referensi</th>
                            <th className="py-2.5 px-4">Catatan</th>
                            <th className="py-2.5 px-4 text-right whitespace-nowrap">Nominal</th>
                            <th className="py-2.5 px-4 text-right whitespace-nowrap no-print">Aksi</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-xs">
                          {periodTransfers.map((tr) => (
                            <tr key={tr.id} className="hover:bg-slate-50/80">
                              <td className="py-3 px-4 whitespace-nowrap font-mono tabular-nums text-slate-700">
                                {tr.date}
                              </td>
                              <td className="py-3 px-4 font-medium text-red-700">
                                {tr.fromAccountName}
                              </td>
                              <td className="py-3 px-4 font-medium text-emerald-700">
                                {tr.toAccountName}
                              </td>
                              <td className="py-3 px-4 whitespace-nowrap font-mono text-slate-500">
                                {tr.referenceNo || '—'}
                              </td>
                              <td className="py-3 px-4 text-slate-600">{tr.notes || '—'}</td>
                              <td className="py-3 px-4 text-right whitespace-nowrap font-mono font-bold text-blue-800 tabular-nums">
                                {formatRupiah(tr.amount)}
                              </td>
                              <td className="py-3 px-4 text-right whitespace-nowrap no-print">
                                <button
                                  type="button"
                                  onClick={() => requestDeleteTransfer(tr)}
                                  title="Hapus perpindahan dana"
                                  className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded-md cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      </div>
                    </>
                  )}
                </div>
              </div>
            )}

            {/* TAB 3B: REKAPAN OBOS / OWNER (PINJAMAN OBOS, MASUK, SISA, CICILAN / ANGSURAN) */}
            {ledgerTab === 'rekapan-obos' && (
              <div className="p-4 sm:p-5 space-y-6">
                {/* Header & Quick Input Actions */}
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-4 border-b border-slate-200">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <ClipboardList className="w-4 h-4 text-amber-600 shrink-0" />
                      <h3 className="font-display text-sm sm:text-base font-bold text-slate-900">
                        Rekapan Obos / Owner — {effectiveWorkspace === 'all' ? 'Gabungan Akun 1 + 2' : getWorkspaceLabel(effectiveWorkspace)}
                      </h3>
                    </div>
                    <p className="text-xs text-slate-500 mt-1">
                      Input pinjaman pokok Obos, pembayaran masuk, serta cicilan/angsuran ({periodLabel}). Pratinjau &amp; file Excel tab <strong className="text-slate-700">rekapan obos</strong> terhitung otomatis tanpa duplikasi jurnal.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 no-print shrink-0">
                    <button
                      type="button"
                      onClick={() => openCreateObosModal('pinjaman')}
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Pinjaman Obos</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openCreateObosModal('masuk')}
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Pembayaran Masuk</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openCreateObosModal('cicilan')}
                      className="px-3 py-1.5 text-xs font-semibold text-slate-950 bg-amber-300 hover:bg-amber-400 border border-amber-400 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Cicilan / Angsuran</span>
                    </button>
                    <button
                      type="button"
                      disabled={exportingExcel}
                      onClick={handleExportExcel}
                      className="px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-lg inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      {isFinExportLocked ? (
                        <Lock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      ) : (
                        <FileSpreadsheet className="w-3.5 h-3.5" />
                      )}
                      <span>{exportingExcel ? 'Menyiapkan...' : 'Excel (.xlsx)'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={exportingPdf}
                      onClick={handleExportPdf}
                      className="px-3 py-1.5 text-xs font-semibold text-red-800 bg-red-50 border border-red-200 hover:bg-red-100 rounded-lg inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      {isFinExportLocked ? (
                        <Lock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      ) : (
                        <FileText className="w-3.5 h-3.5" />
                      )}
                      <span>{exportingPdf ? 'Menyiapkan...' : 'PDF (.pdf)'}</span>
                    </button>
                  </div>
                </div>

                {/* 4 KPI Summary Cards */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/80">
                    <div className="text-[11px] font-medium text-slate-500">
                      Total Pinjaman Obos (Pokok)
                    </div>
                    <div className="font-mono text-base sm:text-lg font-bold text-slate-900 tabular-nums mt-0.5">
                      {formatRupiah(obosSummary.totalPinjaman)}
                    </div>
                    <div className="text-[10px] text-slate-500 mt-0.5">
                      {obosSummary.pinjamanItems.length} catatan pokok
                    </div>
                  </div>
                  <div className="p-3.5 rounded-xl border border-emerald-200 bg-emerald-50/50">
                    <div className="text-[11px] font-medium text-emerald-700">
                      Total Pembayaran Masuk
                    </div>
                    <div className="font-mono text-base sm:text-lg font-bold text-emerald-800 tabular-nums mt-0.5">
                      {formatRupiah(obosSummary.totalMasuk)}
                    </div>
                    <div className="text-[10px] text-emerald-700/80 mt-0.5">
                      {obosSummary.masukItems.length} setoran masuk
                    </div>
                  </div>
                  <div className="p-3.5 rounded-xl border border-blue-200 bg-blue-50/50">
                    <div className="text-[11px] font-medium text-blue-700">
                      Sisa Pinjaman Obos
                    </div>
                    <div
                      className={`font-mono text-base sm:text-lg font-bold tabular-nums mt-0.5 ${
                        obosSummary.sisaPinjaman < 0 ? 'text-emerald-700' : 'text-blue-900'
                      }`}
                    >
                      {formatSignedRupiah(obosSummary.sisaPinjaman)}
                    </div>
                    <div className="text-[10px] text-blue-700/80 mt-0.5">
                      Saldo berjalan akhir tabel
                    </div>
                  </div>
                  <div className="p-3.5 rounded-xl border border-amber-300 bg-amber-50/70">
                    <div className="text-[11px] font-medium text-amber-900">
                      Cicilan / Angsuran ({periodLabel})
                    </div>
                    <div className="font-mono text-base sm:text-lg font-bold text-amber-950 tabular-nums mt-0.5">
                      {formatRupiah(obosSummary.totalCicilan)}
                    </div>
                    <div className="text-[10px] text-amber-800 mt-0.5">
                      {obosSummary.cicilanPeriodItems.length} entri pada periode ini
                    </div>
                  </div>
                </div>

                {/* Live Spreadsheet Preview matching Excel tab "rekapan obos" */}
                <div className="border border-slate-200 rounded-xl overflow-hidden bg-slate-50/60">
                  <div className="px-4 py-2.5 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <FileSpreadsheet className="w-4 h-4 text-emerald-700 shrink-0" />
                      <span className="text-xs font-bold text-slate-900">
                        Pratinjau Sheet Excel: <span className="font-mono text-emerald-700">rekapan obos</span>
                      </span>
                    </div>
                    <span className="text-[11px] text-slate-500">
                      Tata letak identik dengan sheet Excel yang diekspor
                    </span>
                  </div>

                  <div className="p-4 overflow-x-auto bg-white">
                    <div className="inline-block min-w-[560px] text-[12px] text-black font-sans">
                      {/* Top PINJAMAN OBOS table */}
                      <table className="border-collapse border border-black w-full">
                        <colgroup>
                          <col className="w-[72px]" />
                          <col className="w-[230px]" />
                          <col className="w-[130px]" />
                          <col className="w-[160px]" />
                        </colgroup>
                        <tbody>
                          <tr className="h-7 font-bold text-black">
                            <td
                              colSpan={2}
                              className="border border-black px-2 py-1 text-left align-middle"
                            >
                              PINJAMAN OBOS
                            </td>
                            <td className="border border-black px-2 py-1 text-center align-middle">
                              TOTAL
                            </td>
                            <td className="border border-black px-2 py-1 text-right align-middle tabular-nums">
                              {obosSummary.totalPinjaman.toLocaleString('en-US')}
                            </td>
                          </tr>
                          <tr className="h-6 font-bold text-black">
                            <td className="border border-black px-2 py-0.5 text-center align-middle">
                              NO
                            </td>
                            <td className="border border-black px-2 py-0.5 text-center align-middle">
                              KETERANGAN
                            </td>
                            <td className="border border-black px-2 py-0.5 text-center align-middle">
                              MASUK
                            </td>
                            <td className="border border-black px-2 py-0.5 text-center align-middle">
                              SISA PINJAMAN
                            </td>
                          </tr>
                          {obosSummary.sheetMasukRows.map((row) => (
                            <tr key={row.no} className="h-6 text-black">
                              <td className="border border-black px-2 py-0.5 text-right align-middle tabular-nums">
                                {row.no}
                              </td>
                              <td className="border border-black px-2 py-0.5 text-left align-middle">
                                {row.item
                                  ? `${row.item.title} (${formatShortDdMm(row.item.date)})`
                                  : ''}
                              </td>
                              <td className="border border-black px-2 py-0.5 text-right align-middle tabular-nums">
                                {row.item ? row.item.amount.toLocaleString('en-US') : ''}
                              </td>
                              <td className="border border-black px-2 py-0.5 text-right align-middle tabular-nums">
                                {row.remainingAfter.toLocaleString('en-US')}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>

                      {/* 3 blank spacer rows matching Excel layout */}
                      <div className="h-14" aria-hidden="true" />

                      {/* Bottom cicilan / angsuran block */}
                      <div className="font-bold text-black px-1 py-0.5">
                        cicilan / angsuran
                      </div>
                      <table className="border-collapse border border-black">
                        <colgroup>
                          <col className="w-[72px]" />
                          <col className="w-[230px]" />
                          {obosSummary.cicilanPeriodItems.length > 0 && (
                            <col className="w-[180px]" />
                          )}
                        </colgroup>
                        <tbody>
                          {obosSummary.cicilanPeriodItems.length === 0 ? (
                            <tr className="h-6 text-black">
                              <td className="border border-black px-2 py-0.5 text-center align-middle">
                                -
                              </td>
                              <td className="border border-black bg-[#ffff00] px-2 py-0.5 text-right align-middle tabular-nums">
                                0
                              </td>
                            </tr>
                          ) : (
                            obosSummary.cicilanPeriodItems.map((item) => (
                              <tr key={item.id} className="h-6 text-black">
                                <td className="border border-black px-2 py-0.5 text-center align-middle tabular-nums">
                                  {formatShortDdMm(item.date)}
                                </td>
                                <td className="border border-black bg-[#ffff00] px-2 py-0.5 text-right align-middle tabular-nums">
                                  {item.amount.toLocaleString('en-US')}
                                </td>
                                <td className="border border-black px-2 py-0.5 text-left align-middle">
                                  {item.title}
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>

                {/* CRUD Table: Daftar & Kelola Entri Rekapan Obos */}
                <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
                  <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="font-display text-sm font-bold text-slate-900">
                        Daftar Input &amp; Entri Rekapan Obos ({obosSummary.manageableItems.length})
                      </h4>
                      <p className="text-[11px] text-slate-500">
                        Entri dapat ditambahkan langsung di sini (dengan atau tanpa posting ke Jurnal Kas/Bank).
                      </p>
                    </div>
                    <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg no-print">
                      {(
                        [
                          { id: 'all', label: 'Semua' },
                          { id: 'pinjaman', label: 'Pinjaman Pokok' },
                          { id: 'masuk', label: 'Masuk' },
                          { id: 'cicilan', label: 'Cicilan / Angsuran' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setObosFilterType(opt.id)}
                          className={`px-2.5 py-1 text-[11px] font-semibold rounded-md cursor-pointer transition-colors ${
                            obosFilterType === opt.id
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {obosSummary.manageableItems.length === 0 ? (
                    <div className="p-8 text-center space-y-2">
                      <p className="text-xs font-medium text-slate-600">
                        Belum ada data pinjaman Obos, pembayaran masuk, atau cicilan / angsuran yang tercatat.
                      </p>
                      <button
                        type="button"
                        onClick={() => openCreateObosModal('pinjaman')}
                        className="px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Input Pinjaman Obos Pertama</span>
                      </button>
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                            <th className="py-2.5 px-4 whitespace-nowrap">Tanggal</th>
                            <th className="py-2.5 px-4 whitespace-nowrap">Jenis</th>
                            {effectiveWorkspace === 'all' && (
                              <th className="py-2.5 px-4 whitespace-nowrap">Akun</th>
                            )}
                            <th className="py-2.5 px-4">Keterangan</th>
                            <th className="py-2.5 px-4">Sumber / Catatan</th>
                            <th className="py-2.5 px-4 text-right whitespace-nowrap">Nominal</th>
                            <th className="py-2.5 px-4 text-right whitespace-nowrap no-print">Aksi</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {obosSummary.manageableItems.map((item) => {
                            const badgeClass =
                              item.entryType === 'pinjaman'
                                ? 'bg-slate-100 text-slate-800 border-slate-300'
                                : item.entryType === 'masuk'
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                : 'bg-amber-100 text-amber-900 border-amber-300';
                            const badgeLabel =
                              item.entryType === 'pinjaman'
                                ? 'Pinjaman Pokok'
                                : item.entryType === 'masuk'
                                ? 'Masuk'
                                : 'Cicilan / Angsuran';
                            return (
                              <tr key={item.id} className="hover:bg-slate-50/80">
                                <td className="py-2.5 px-4 whitespace-nowrap font-mono tabular-nums text-slate-700">
                                  {item.date}
                                </td>
                                <td className="py-2.5 px-4 whitespace-nowrap">
                                  <span
                                    className={`px-2 py-0.5 text-[10px] font-semibold rounded border ${badgeClass}`}
                                  >
                                    {badgeLabel}
                                  </span>
                                </td>
                                {effectiveWorkspace === 'all' && (
                                  <td className="py-2.5 px-4 whitespace-nowrap">
                                    <span
                                      className={`px-2 py-0.5 text-[10px] font-semibold rounded ${
                                        item.workspaceId === 'akun_2'
                                          ? 'bg-indigo-50 text-indigo-800 border border-indigo-200'
                                          : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                      }`}
                                    >
                                      {getWorkspaceLabel(item.workspaceId)}
                                    </span>
                                  </td>
                                )}
                                <td className="py-2.5 px-4 font-medium text-slate-900">
                                  {item.title}
                                </td>
                                <td className="py-2.5 px-4 text-slate-600">
                                  <div className="flex flex-col gap-0.5">
                                    <span className="text-[11px]">
                                      {item.source === 'jurnal'
                                        ? 'Otomatis dari Jurnal Transaksi'
                                        : item.linkedTransactionId
                                        ? 'Rekapan Obos + Terhubung Jurnal'
                                        : 'Input Khusus Rekapan Obos'}
                                    </span>
                                    {item.notes && (
                                      <span className="text-[11px] text-slate-500">
                                        {item.notes}
                                      </span>
                                    )}
                                  </div>
                                </td>
                                <td className="py-2.5 px-4 text-right whitespace-nowrap font-mono font-bold tabular-nums text-slate-900">
                                  {formatRupiah(item.amount)}
                                </td>
                                <td className="py-2.5 px-4 text-right whitespace-nowrap no-print">
                                  {item.rawObos ? (
                                    <div className="inline-flex items-center gap-1">
                                      <button
                                        type="button"
                                        onClick={() => openEditObosModal(item.rawObos!)}
                                        title="Edit entri rekapan obos"
                                        className="p-1.5 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded-md cursor-pointer"
                                      >
                                        <Pencil className="w-3.5 h-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => requestDeleteObos(item.rawObos!)}
                                        title="Hapus entri rekapan obos"
                                        className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded-md cursor-pointer"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                  ) : item.rawTx ? (
                                    <button
                                      type="button"
                                      onClick={() => openEditTxModal(item.rawTx!)}
                                      className="px-2 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-50 rounded-md cursor-pointer"
                                    >
                                      Edit Jurnal
                                    </button>
                                  ) : null}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* TAB 4: PERBANDINGAN & SELISIH AKUN 1 VS AKUN 2 (KHUSUS SUPERUSER) */}
            {ledgerTab === 'selisih' &&
              isSuperuser &&
              effectiveWorkspace === 'all' &&
              workspaceComparison && (
                <div className="p-5 space-y-6">
                  {/* Header & Global Controls */}
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-4 border-b border-slate-200">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <GitCompareArrows className="w-4 h-4 text-sky-700 shrink-0" />
                        <h3 className="font-display text-sm sm:text-base font-bold text-slate-900">
                          Audit Selisih: {getWorkspaceLabel('akun_1')} vs{' '}
                          {getWorkspaceLabel('akun_2')}
                        </h3>
                        <span className="px-2 py-0.5 text-[11px] font-semibold rounded bg-amber-50 text-amber-800 border border-amber-200 font-mono tabular-nums">
                          {workspaceComparison.summaryCounts.totalDifferencesCount} item berbeda
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 mt-1">
                        Menunjukkan secara rinci angka selisih (Akun 1 − Akun 2) serta letak perbedaan pada saldo, rekening bank, kategori, transaksi, dan mutasi internal periode {periodLabel}.
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 no-print shrink-0">
                      <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                        <button
                          type="button"
                          onClick={() => setDiffOnlyMode(true)}
                          className={`px-2.5 py-1 text-xs font-semibold rounded-md cursor-pointer transition-colors ${
                            diffOnlyMode
                              ? 'bg-white text-sky-800 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Hanya yang Berbeda
                        </button>
                        <button
                          type="button"
                          onClick={() => setDiffOnlyMode(false)}
                          className={`px-2.5 py-1 text-xs font-semibold rounded-md cursor-pointer transition-colors ${
                            !diffOnlyMode
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Semua (Termasuk Sama)
                        </button>
                      </div>

                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          placeholder="Cari rekening, kategori, transaksi..."
                          className="pl-8 pr-7 py-1.5 text-xs border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-sky-600/20 focus:border-sky-600 w-52"
                        />
                        {searchQuery && (
                          <button
                            type="button"
                            onClick={() => setSearchQuery('')}
                            aria-label="Hapus pencarian"
                            className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={handleExportComparisonCsv}
                        className="px-3 py-1.5 text-xs font-semibold text-sky-800 bg-sky-50 border border-sky-200 hover:bg-sky-100 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Ekspor CSV Selisih</span>
                      </button>
                    </div>
                  </div>

                  {/* Quick Variance Counter Strip */}
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                    <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70">
                      <div className="text-[11px] font-medium text-slate-500">
                        Kas &amp; Rekening Berbeda
                      </div>
                      <div className="font-mono text-lg font-bold text-slate-900 tabular-nums mt-0.5">
                        {workspaceComparison.summaryCounts.accountDiffCount}{' '}
                        <span className="text-xs font-sans font-normal text-slate-500">
                          dari {workspaceComparison.accountDiffs.length} item
                        </span>
                      </div>
                    </div>
                    <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70">
                      <div className="text-[11px] font-medium text-slate-500">
                        Kategori Berbeda ({periodLabel})
                      </div>
                      <div className="font-mono text-lg font-bold text-slate-900 tabular-nums mt-0.5">
                        {workspaceComparison.summaryCounts.categoryDiffCount}{' '}
                        <span className="text-xs font-sans font-normal text-slate-500">
                          dari {workspaceComparison.categoryDiffs.length} kategori
                        </span>
                      </div>
                    </div>
                    <div className="p-3.5 rounded-xl border border-amber-200 bg-amber-50/50">
                      <div className="text-[11px] font-medium text-amber-800">
                        Transaksi Berbeda ({periodLabel})
                      </div>
                      <div className="font-mono text-lg font-bold text-amber-900 tabular-nums mt-0.5">
                        {workspaceComparison.summaryCounts.txDiffCount}{' '}
                        <span className="text-xs font-sans font-normal text-amber-700">
                          ({workspaceComparison.summaryCounts.only1TxCount} di Akun 1 ·{' '}
                          {workspaceComparison.summaryCounts.only2TxCount} di Akun 2 ·{' '}
                          {workspaceComparison.summaryCounts.valueDiffTxCount} nominal/detail beda)
                        </span>
                      </div>
                    </div>
                    <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70">
                      <div className="text-[11px] font-medium text-slate-500">
                        Mutasi Internal Berbeda
                      </div>
                      <div className="font-mono text-lg font-bold text-slate-900 tabular-nums mt-0.5">
                        {workspaceComparison.summaryCounts.transferDiffCount}{' '}
                        <span className="text-xs font-sans font-normal text-slate-500">
                          dari {workspaceComparison.transferDiffs.length} mutasi
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Section 1: Ringkasan Selisih Saldo & Arus Kas */}
                  <div className="border border-slate-200 rounded-xl overflow-hidden">
                    <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h4 className="font-display text-sm font-bold text-slate-900">
                          1. Ringkasan Selisih Saldo &amp; Arus Kas ({periodLabel})
                        </h4>
                        <p className="text-[11px] text-slate-500">
                          Nilai positif (+) berarti {getWorkspaceLabel('akun_1')} lebih besar; nilai negatif (-) berarti {getWorkspaceLabel('akun_2')} lebih besar.
                        </p>
                      </div>
                      <span className="text-[11px] font-mono text-slate-600">
                        {workspaceComparison.summaryCounts.metricDiffCount} metrik berbeda
                      </span>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-slate-50/70 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                            <th className="py-2.5 px-4">Komponen Keuangan</th>
                            <th className="py-2.5 px-4 text-right whitespace-nowrap text-emerald-800">
                              {getWorkspaceLabel('akun_1')}
                            </th>
                            <th className="py-2.5 px-4 text-right whitespace-nowrap text-indigo-800">
                              {getWorkspaceLabel('akun_2')}
                            </th>
                            <th className="py-2.5 px-4 text-right whitespace-nowrap text-sky-800">
                              Selisih (Akun 1 − 2)
                            </th>
                            <th className="py-2.5 px-4 whitespace-nowrap">Keterangan</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {workspaceComparison.metricRows
                            .filter((m) => (diffOnlyMode ? m.diff !== 0 : true))
                            .map((m) => {
                              const fmt = (v: number) =>
                                m.kind === 'count' ? `${v}` : formatSignedRupiah(v);
                              const fmtDiff = (d: number) => {
                                if (d === 0) return m.kind === 'count' ? '0' : 'Rp 0';
                                if (m.kind === 'count') return d > 0 ? `+${d}` : `${d}`;
                                return d > 0
                                  ? `+${formatRupiah(d)}`
                                  : formatSignedRupiah(d);
                              };
                              return (
                                <tr key={m.key} className="hover:bg-slate-50/80">
                                  <td className="py-2.5 px-4 font-semibold text-slate-800">
                                    {m.label}
                                  </td>
                                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                                    {fmt(m.val1)}
                                  </td>
                                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                                    {fmt(m.val2)}
                                  </td>
                                  <td
                                    className={`py-2.5 px-4 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                                      m.diff === 0
                                        ? 'text-slate-400'
                                        : m.diff > 0
                                        ? 'text-emerald-700'
                                        : 'text-rose-700'
                                    }`}
                                  >
                                    {fmtDiff(m.diff)}
                                  </td>
                                  <td className="py-2.5 px-4 whitespace-nowrap">
                                    {m.diff === 0 ? (
                                      <span className="px-2 py-0.5 text-[10px] font-semibold rounded bg-slate-100 text-slate-600">
                                        Sama persis
                                      </span>
                                    ) : m.diff > 0 ? (
                                      <span className="px-2 py-0.5 text-[10px] font-semibold rounded bg-emerald-50 text-emerald-800 border border-emerald-200">
                                        Akun 1 lebih tinggi
                                      </span>
                                    ) : (
                                      <span className="px-2 py-0.5 text-[10px] font-semibold rounded bg-indigo-50 text-indigo-800 border border-indigo-200">
                                        Akun 2 lebih tinggi
                                      </span>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Section 2: Dimana Kas & Rekening Bank Berbeda */}
                  {(() => {
                    const visibleAccounts = workspaceComparison.accountDiffs.filter((row) =>
                      diffOnlyMode ? row.status !== 'same' : true
                    );
                    return (
                      <div className="border border-slate-200 rounded-xl overflow-hidden">
                        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <h4 className="font-display text-sm font-bold text-slate-900">
                              2. Dimana Kas Tunai &amp; Rekening Bank Berbeda
                            </h4>
                            <p className="text-[11px] text-slate-500">
                              Pencocokan berdasarkan jenis &amp; nama akun kas/rekening beserta perbedaan saldo awal, nomor rekening, dan saldo akhir.
                            </p>
                          </div>
                          <span className="text-[11px] font-mono text-slate-600">
                            {visibleAccounts.length} baris ditampilkan
                          </span>
                        </div>
                        {visibleAccounts.length === 0 ? (
                          <div className="py-8 px-4 text-center text-xs text-slate-500">
                            Seluruh kas &amp; rekening bank antara Akun 1 dan Akun 2 memiliki nama, nomor, dan saldo yang identik.
                          </div>
                        ) : (
                          <div className="overflow-x-auto">
                            <table className="w-full text-left border-collapse text-xs">
                              <thead>
                                <tr className="bg-slate-50/70 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                                  <th className="py-2.5 px-4">Kas / Rekening</th>
                                  <th className="py-2.5 px-4 text-right whitespace-nowrap">
                                    Saldo Akun 1
                                  </th>
                                  <th className="py-2.5 px-4 text-right whitespace-nowrap">
                                    Saldo Akun 2
                                  </th>
                                  <th className="py-2.5 px-4 text-right whitespace-nowrap">
                                    Selisih Saldo
                                  </th>
                                  <th className="py-2.5 px-4">Dimana Berbeda</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100">
                                {visibleAccounts.map((row) => (
                                  <tr key={row.key} className="hover:bg-slate-50/80 align-top">
                                    <td className="py-2.5 px-4">
                                      <div className="font-semibold text-slate-900">
                                        {row.name}
                                      </div>
                                      <div className="text-[11px] text-slate-500">
                                        {row.kind === 'cash' ? 'Kas Tunai' : 'Rekening Bank'}
                                      </div>
                                    </td>
                                    <td className="py-2.5 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                                      {row.ws1 ? (
                                        <div>
                                          <div className="font-semibold text-slate-900">
                                            {formatSignedRupiah(row.balance1)}
                                          </div>
                                          <div className="text-[10px] text-slate-500">
                                            Awal: {formatRupiah(row.opening1)}
                                          </div>
                                        </div>
                                      ) : (
                                        <span className="text-slate-400">— (Tidak ada)</span>
                                      )}
                                    </td>
                                    <td className="py-2.5 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                                      {row.ws2 ? (
                                        <div>
                                          <div className="font-semibold text-slate-900">
                                            {formatSignedRupiah(row.balance2)}
                                          </div>
                                          <div className="text-[10px] text-slate-500">
                                            Awal: {formatRupiah(row.opening2)}
                                          </div>
                                        </div>
                                      ) : (
                                        <span className="text-slate-400">— (Tidak ada)</span>
                                      )}
                                    </td>
                                    <td
                                      className={`py-2.5 px-4 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                                        row.balanceDiff === 0
                                          ? 'text-slate-400'
                                          : row.balanceDiff > 0
                                          ? 'text-emerald-700'
                                          : 'text-rose-700'
                                      }`}
                                    >
                                      {row.balanceDiff > 0
                                        ? `+${formatRupiah(row.balanceDiff)}`
                                        : formatSignedRupiah(row.balanceDiff)}
                                    </td>
                                    <td className="py-2.5 px-4">
                                      <div className="flex flex-wrap items-center gap-1">
                                        <span
                                          className={`px-2 py-0.5 text-[10px] font-bold rounded border ${
                                            row.status === 'only_1'
                                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                              : row.status === 'only_2'
                                              ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                                              : row.status === 'balance_diff'
                                              ? 'bg-amber-50 text-amber-800 border-amber-200'
                                              : 'bg-slate-100 text-slate-600 border-slate-200'
                                          }`}
                                        >
                                          {row.status === 'only_1'
                                            ? 'Hanya di Akun 1'
                                            : row.status === 'only_2'
                                            ? 'Hanya di Akun 2'
                                            : row.status === 'balance_diff'
                                            ? 'Berbeda'
                                            : 'Sama'}
                                        </span>
                                      </div>
                                      {row.diffReasons.length > 0 && (
                                        <div className="text-[11px] text-slate-600 mt-1">
                                          {row.diffReasons.join(' · ')}
                                        </div>
                                      )}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* Section 3: Dimana Kategori Berbeda */}
                  {(() => {
                    const visibleCats = workspaceComparison.categoryDiffs.filter((row) =>
                      diffOnlyMode ? row.status !== 'same' : true
                    );
                    return (
                      <div className="border border-slate-200 rounded-xl overflow-hidden">
                        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <h4 className="font-display text-sm font-bold text-slate-900">
                              3. Dimana Kategori Keuangan Berbeda ({periodLabel})
                            </h4>
                            <p className="text-[11px] text-slate-500">
                              Membandingkan total nominal &amp; jumlah entri per kategori antara kedua buku keuangan.
                            </p>
                          </div>
                          <span className="text-[11px] font-mono text-slate-600">
                            {visibleCats.length} kategori ditampilkan
                          </span>
                        </div>
                        {visibleCats.length === 0 ? (
                          <div className="py-8 px-4 text-center text-xs text-slate-500">
                            Tidak ada perbedaan kategori pada filter dan periode ini.
                          </div>
                        ) : (
                          <div className="overflow-x-auto">
                            <table className="w-full text-left border-collapse text-xs">
                              <thead>
                                <tr className="bg-slate-50/70 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                                  <th className="py-2.5 px-4">Kategori &amp; Jenis</th>
                                  <th className="py-2.5 px-4 text-right whitespace-nowrap">
                                    Akun 1
                                  </th>
                                  <th className="py-2.5 px-4 text-right whitespace-nowrap">
                                    Akun 2
                                  </th>
                                  <th className="py-2.5 px-4 text-right whitespace-nowrap">
                                    Selisih (Akun 1 − 2)
                                  </th>
                                  <th className="py-2.5 px-4">Status</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100">
                                {visibleCats.map((row) => (
                                  <tr key={row.key} className="hover:bg-slate-50/80">
                                    <td className="py-2.5 px-4">
                                      <div className="flex items-center gap-2">
                                        <span
                                          className={`px-1.5 py-0.5 text-[10px] font-semibold rounded ${
                                            row.type === 'pendapatan'
                                              ? 'bg-emerald-50 text-emerald-700'
                                              : 'bg-red-50 text-red-700'
                                          }`}
                                        >
                                          {row.type === 'pendapatan' ? 'Masuk' : 'Keluar'}
                                        </span>
                                        <span className="font-semibold text-slate-900">
                                          {row.name}
                                        </span>
                                      </div>
                                    </td>
                                    <td className="py-2.5 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                                      {row.ws1 ? (
                                        <div>
                                          <div className="font-semibold text-slate-900">
                                            {formatRupiah(row.total1)}
                                          </div>
                                          <div className="text-[10px] text-slate-500">
                                            {row.count1} transaksi
                                          </div>
                                        </div>
                                      ) : (
                                        <span className="text-slate-400">— (Tidak ada)</span>
                                      )}
                                    </td>
                                    <td className="py-2.5 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                                      {row.ws2 ? (
                                        <div>
                                          <div className="font-semibold text-slate-900">
                                            {formatRupiah(row.total2)}
                                          </div>
                                          <div className="text-[10px] text-slate-500">
                                            {row.count2} transaksi
                                          </div>
                                        </div>
                                      ) : (
                                        <span className="text-slate-400">— (Tidak ada)</span>
                                      )}
                                    </td>
                                    <td
                                      className={`py-2.5 px-4 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                                        row.diff === 0
                                          ? 'text-slate-400'
                                          : row.diff > 0
                                          ? 'text-emerald-700'
                                          : 'text-rose-700'
                                      }`}
                                    >
                                      {row.diff > 0
                                        ? `+${formatRupiah(row.diff)}`
                                        : formatSignedRupiah(row.diff)}
                                    </td>
                                    <td className="py-2.5 px-4 whitespace-nowrap">
                                      <span
                                        className={`px-2 py-0.5 text-[10px] font-bold rounded border ${
                                          row.status === 'only_1'
                                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                            : row.status === 'only_2'
                                            ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                                            : row.status === 'amount_diff'
                                            ? 'bg-amber-50 text-amber-800 border-amber-200'
                                            : 'bg-slate-100 text-slate-600 border-slate-200'
                                        }`}
                                      >
                                        {row.status === 'only_1'
                                          ? 'Hanya di Akun 1'
                                          : row.status === 'only_2'
                                          ? 'Hanya di Akun 2'
                                          : row.status === 'amount_diff'
                                          ? 'Nominal / Jml Tx Berbeda'
                                          : 'Sama'}
                                      </span>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* Section 4: Dimana Transaksi Berbeda (Perbandingan Item per Item) */}
                  {(() => {
                    const filteredDiffTxs = workspaceComparison.txDiffRows.filter((row) => {
                      if (txDiffFilter === 'all_diff') return row.status !== 'same';
                      if (txDiffFilter === 'only_1') return row.status === 'only_1';
                      if (txDiffFilter === 'only_2') return row.status === 'only_2';
                      if (txDiffFilter === 'value_diff') return row.status === 'value_diff';
                      return true;
                    });

                    return (
                      <div className="border border-slate-200 rounded-xl overflow-hidden">
                        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
                          <div>
                            <h4 className="font-display text-sm font-bold text-slate-900">
                              4. Dimana Transaksi Berbeda ({periodLabel})
                            </h4>
                            <p className="text-[11px] text-slate-500">
                              Transaksi Akun 1 dan Akun 2 dipasangkan berdasarkan tanggal, jenis, &amp; judul untuk menemukan transaksi unik atau yang nominal/metodenya berbeda.
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/60 rounded-lg no-print">
                            {(
                              [
                                {
                                  id: 'all_diff' as const,
                                  label: `Semua Perbedaan (${workspaceComparison.summaryCounts.txDiffCount})`,
                                },
                                {
                                  id: 'only_1' as const,
                                  label: `Hanya Akun 1 (${workspaceComparison.summaryCounts.only1TxCount})`,
                                },
                                {
                                  id: 'only_2' as const,
                                  label: `Hanya Akun 2 (${workspaceComparison.summaryCounts.only2TxCount})`,
                                },
                                {
                                  id: 'value_diff' as const,
                                  label: `Nominal/Detail Beda (${workspaceComparison.summaryCounts.valueDiffTxCount})`,
                                },
                                {
                                  id: 'all' as const,
                                  label: `Semua (${workspaceComparison.txDiffRows.length})`,
                                },
                              ] as const
                            ).map((pill) => (
                              <button
                                key={pill.id}
                                type="button"
                                onClick={() => setTxDiffFilter(pill.id)}
                                className={`px-2 py-1 text-[11px] font-semibold rounded-md cursor-pointer transition-colors ${
                                  txDiffFilter === pill.id
                                    ? 'bg-white text-slate-900 shadow-xs'
                                    : 'text-slate-600 hover:text-slate-900'
                                }`}
                              >
                                {pill.label}
                              </button>
                            ))}
                          </div>
                        </div>

                        {filteredDiffTxs.length === 0 ? (
                          <div className="py-10 px-4 text-center space-y-1">
                            <p className="text-sm font-semibold text-slate-800">
                              {txDiffFilter === 'all_diff'
                                ? 'Tidak ada perbedaan transaksi pada periode/filter ini'
                                : 'Tidak ada item pada kategori perbandingan ini'}
                            </p>
                            <p className="text-xs text-slate-500">
                              Pilih filter lain di kanan atas bagian ini untuk melihat transaksi yang cocok/sama.
                            </p>
                          </div>
                        ) : (
                          <>
                            {/* Mobile Cards */}
                            <div className="md:hidden divide-y divide-slate-100">
                              {filteredDiffTxs.map((row) => (
                                <div key={row.key} className="p-4 space-y-2 text-xs">
                                  <div className="flex items-start justify-between gap-2">
                                    <div className="min-w-0">
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="font-mono text-[11px] text-slate-500">
                                          {row.date}
                                        </span>
                                        <span
                                          className={`px-1.5 py-0.5 text-[10px] font-bold rounded ${
                                            row.status === 'only_1'
                                              ? 'bg-emerald-50 text-emerald-800'
                                              : row.status === 'only_2'
                                              ? 'bg-indigo-50 text-indigo-800'
                                              : row.status === 'value_diff'
                                              ? 'bg-amber-50 text-amber-800'
                                              : 'bg-slate-100 text-slate-600'
                                          }`}
                                        >
                                          {row.status === 'only_1'
                                            ? 'Hanya Akun 1'
                                            : row.status === 'only_2'
                                            ? 'Hanya Akun 2'
                                            : row.status === 'value_diff'
                                            ? 'Berbeda'
                                            : 'Sama'}
                                        </span>
                                      </div>
                                      <div className="font-semibold text-slate-900 mt-1">
                                        {row.title}
                                      </div>
                                    </div>
                                    <div
                                      className={`font-mono font-bold tabular-nums whitespace-nowrap shrink-0 ${
                                        row.diff === 0
                                          ? 'text-slate-500'
                                          : row.diff > 0
                                          ? 'text-emerald-700'
                                          : 'text-rose-700'
                                      }`}
                                    >
                                      {row.diff > 0
                                        ? `+${formatRupiah(row.diff)}`
                                        : formatSignedRupiah(row.diff)}
                                    </div>
                                  </div>
                                  <div className="grid grid-cols-2 gap-2 text-[11px] bg-slate-50 p-2 rounded-lg">
                                    <div>
                                      <div className="text-slate-400">Akun 1</div>
                                      <div className="font-mono font-semibold text-slate-800">
                                        {row.tx1 ? formatRupiah(row.amount1) : '—'}
                                      </div>
                                    </div>
                                    <div>
                                      <div className="text-slate-400">Akun 2</div>
                                      <div className="font-mono font-semibold text-slate-800">
                                        {row.tx2 ? formatRupiah(row.amount2) : '—'}
                                      </div>
                                    </div>
                                  </div>
                                  <div className="text-[11px] text-slate-600">
                                    {row.diffReasons.join(' · ')}
                                  </div>
                                </div>
                              ))}
                            </div>

                            {/* Desktop Table */}
                            <div className="hidden md:block overflow-x-auto">
                              <table className="w-full text-left border-collapse text-xs">
                                <thead>
                                  <tr className="bg-slate-50/70 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                                    <th className="py-2.5 px-4 whitespace-nowrap">Tanggal</th>
                                    <th className="py-2.5 px-4">Transaksi &amp; Jenis</th>
                                    <th className="py-2.5 px-4 text-right whitespace-nowrap">
                                      Akun 1
                                    </th>
                                    <th className="py-2.5 px-4 text-right whitespace-nowrap">
                                      Akun 2
                                    </th>
                                    <th className="py-2.5 px-4 text-right whitespace-nowrap">
                                      Selisih (1 − 2)
                                    </th>
                                    <th className="py-2.5 px-4">Dimana Berbeda</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                  {filteredDiffTxs.map((row) => (
                                    <tr key={row.key} className="hover:bg-slate-50/80 align-top">
                                      <td className="py-2.5 px-4 whitespace-nowrap font-mono tabular-nums text-slate-700">
                                        {row.date}
                                      </td>
                                      <td className="py-2.5 px-4 min-w-[200px]">
                                        <div className="font-semibold text-slate-900">
                                          {row.title}
                                        </div>
                                        <div className="text-[11px] text-slate-500 mt-0.5">
                                          <span
                                            className={
                                              row.type === 'pendapatan'
                                                ? 'text-emerald-700 font-semibold'
                                                : 'text-red-700 font-semibold'
                                            }
                                          >
                                            {row.type === 'pendapatan' ? 'Pendapatan' : 'Pengeluaran'}
                                          </span>
                                          {' · '}
                                          <span>
                                            {row.tx1?.categoryName || row.tx2?.categoryName}
                                          </span>
                                        </div>
                                      </td>
                                      <td className="py-2.5 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                                        {row.tx1 ? (
                                          <div>
                                            <div className="font-semibold text-slate-900">
                                              {formatRupiah(row.amount1)}
                                            </div>
                                            <div className="text-[10px] font-sans text-slate-500">
                                              {row.tx1.method === 'cash' ? 'Cash' : 'Transfer'} ·{' '}
                                              {row.tx1.bankAccount}
                                            </div>
                                          </div>
                                        ) : (
                                          <span className="font-sans text-slate-400">
                                            — (Tidak ada)
                                          </span>
                                        )}
                                      </td>
                                      <td className="py-2.5 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                                        {row.tx2 ? (
                                          <div>
                                            <div className="font-semibold text-slate-900">
                                              {formatRupiah(row.amount2)}
                                            </div>
                                            <div className="text-[10px] font-sans text-slate-500">
                                              {row.tx2.method === 'cash' ? 'Cash' : 'Transfer'} ·{' '}
                                              {row.tx2.bankAccount}
                                            </div>
                                          </div>
                                        ) : (
                                          <span className="font-sans text-slate-400">
                                            — (Tidak ada)
                                          </span>
                                        )}
                                      </td>
                                      <td
                                        className={`py-2.5 px-4 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                                          row.diff === 0
                                            ? 'text-slate-400'
                                            : row.diff > 0
                                            ? 'text-emerald-700'
                                            : 'text-rose-700'
                                        }`}
                                      >
                                        {row.diff > 0
                                          ? `+${formatRupiah(row.diff)}`
                                          : formatSignedRupiah(row.diff)}
                                      </td>
                                      <td className="py-2.5 px-4 min-w-[200px]">
                                        <span
                                          className={`inline-block px-2 py-0.5 text-[10px] font-bold rounded border ${
                                            row.status === 'only_1'
                                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                              : row.status === 'only_2'
                                              ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                                              : row.status === 'value_diff'
                                              ? 'bg-amber-50 text-amber-800 border-amber-200'
                                              : 'bg-slate-100 text-slate-600 border-slate-200'
                                          }`}
                                        >
                                          {row.status === 'only_1'
                                            ? 'Hanya di Akun 1'
                                            : row.status === 'only_2'
                                            ? 'Hanya di Akun 2'
                                            : row.status === 'value_diff'
                                            ? 'Nominal / Detail Beda'
                                            : 'Identik'}
                                        </span>
                                        <div className="text-[11px] text-slate-600 mt-1">
                                          {row.diffReasons.join(' · ')}
                                        </div>
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })()}

                  {/* Section 5: Dimana Mutasi Internal Berbeda */}
                  {(() => {
                    const visibleTransfers = workspaceComparison.transferDiffs.filter((row) =>
                      diffOnlyMode ? row.status !== 'same' : true
                    );
                    if (workspaceComparison.transferDiffs.length === 0) return null;
                    return (
                      <div className="border border-slate-200 rounded-xl overflow-hidden">
                        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <h4 className="font-display text-sm font-bold text-slate-900">
                              5. Dimana Mutasi Dana Internal Berbeda ({periodLabel})
                            </h4>
                            <p className="text-[11px] text-slate-500">
                              Perbandingan perpindahan dana (Cash ↔ Bank) antara Akun 1 dan Akun 2.
                            </p>
                          </div>
                          <span className="text-[11px] font-mono text-slate-600">
                            {visibleTransfers.length} mutasi ditampilkan
                          </span>
                        </div>
                        {visibleTransfers.length === 0 ? (
                          <div className="py-6 px-4 text-center text-xs text-slate-500">
                            Semua mutasi internal pada periode ini identik.
                          </div>
                        ) : (
                          <div className="overflow-x-auto">
                            <table className="w-full text-left border-collapse text-xs">
                              <thead>
                                <tr className="bg-slate-50/70 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                                  <th className="py-2.5 px-4 whitespace-nowrap">Tanggal</th>
                                  <th className="py-2.5 px-4">Jalur Mutasi</th>
                                  <th className="py-2.5 px-4 text-right whitespace-nowrap">
                                    Akun 1
                                  </th>
                                  <th className="py-2.5 px-4 text-right whitespace-nowrap">
                                    Akun 2
                                  </th>
                                  <th className="py-2.5 px-4 text-right whitespace-nowrap">
                                    Selisih
                                  </th>
                                  <th className="py-2.5 px-4">Keterangan</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100">
                                {visibleTransfers.map((tr) => (
                                  <tr key={tr.key} className="hover:bg-slate-50/80">
                                    <td className="py-2.5 px-4 whitespace-nowrap font-mono tabular-nums text-slate-700">
                                      {tr.date}
                                    </td>
                                    <td className="py-2.5 px-4 font-medium text-slate-900">
                                      {tr.routeLabel}
                                    </td>
                                    <td className="py-2.5 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                                      {tr.tr1 ? formatRupiah(tr.amount1) : '—'}
                                    </td>
                                    <td className="py-2.5 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                                      {tr.tr2 ? formatRupiah(tr.amount2) : '—'}
                                    </td>
                                    <td
                                      className={`py-2.5 px-4 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                                        tr.diff === 0
                                          ? 'text-slate-400'
                                          : tr.diff > 0
                                          ? 'text-emerald-700'
                                          : 'text-rose-700'
                                      }`}
                                    >
                                      {tr.diff > 0
                                        ? `+${formatRupiah(tr.diff)}`
                                        : formatSignedRupiah(tr.diff)}
                                    </td>
                                    <td className="py-2.5 px-4 text-slate-600">{tr.reason}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>
              )}
          </section>
        </>
      )}

      {/* =================================================================== */}
      {/* MODAL CATAT / EDIT TRANSAKSI (PENDAPATAN, PENGELUARAN, GAJI, KASBON, OBOS) */}
      {/* =================================================================== */}
      {txModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-end sm:items-center justify-center p-0 sm:p-4 no-print">
          <div
            className={`bg-white w-full ${
              !editingTx && !editingObos && (txModalMode === 'kasbon' || txModalMode === 'gaji')
                ? 'sm:max-w-xl'
                : 'sm:max-w-lg'
            } rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-xl overflow-hidden max-h-[92dvh] flex flex-col`}
          >
            <div className="bg-slate-950 px-4 sm:px-5 py-4 text-white flex items-center justify-between shrink-0">
              <div className="min-w-0 pr-2">
                <h3 className="font-display text-sm font-bold text-white">
                  {editingObos
                    ? 'Edit Entri Rekapan Obos / Owner'
                    : editingTx
                    ? 'Edit Transaksi Keuangan'
                    : txModalMode === 'gaji'
                    ? 'Catat Transaksi & Bayar Gaji'
                    : txModalMode === 'obos'
                    ? 'Catat Transaksi & Rekapan Obos'
                    : txModalMode === 'kasbon'
                    ? 'Catat Transaksi & Kasbon Karyawan'
                    : 'Catat Transaksi Keuangan'}
                </h3>
                <p className="text-[11px] text-slate-400">
                  {editingObos || (!editingTx && txModalMode === 'obos')
                    ? 'Catat pinjaman pokok Obos, pembayaran masuk, atau cicilan / angsuran'
                    : !editingTx && txModalMode === 'gaji'
                    ? 'Tercatat otomatis sebagai pengeluaran keuangan & menandai slip Rekap Gaji Dibayar'
                    : !editingTx && txModalMode === 'kasbon'
                    ? 'Catat pencairan kasbon (otomatis potong Rekap Gaji) atau penerimaan cicilan karyawan'
                    : 'Pilih metode Cash atau Transfer dan tentukan rekening tujuan (BRI, BCA, Mandiri, dll)'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTxModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-white rounded-md cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveTransaction} className="p-4 sm:p-5 space-y-4 overflow-y-auto pb-safe">
              {isSuperuser && effectiveWorkspace === 'all' && !editingTx && !editingObos && (
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                  <span className="block text-[11px] font-semibold text-slate-700">
                    Akun Buku Keuangan Tujuan
                  </span>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(['akun_1', 'akun_2'] as const).map((wsId) => (
                      <button
                        key={wsId}
                        type="button"
                        onClick={() => handleSwitchTargetWorkspaceInModal(wsId)}
                        className={`py-1.5 px-2 text-xs font-semibold rounded-lg border cursor-pointer transition-colors ${
                          targetMutationWorkspace === wsId
                            ? wsId === 'akun_2'
                              ? 'bg-indigo-700 text-white border-indigo-700'
                              : 'bg-emerald-700 text-white border-emerald-700'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {getWorkspaceLabel(wsId)}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {txModalError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{txModalError}</span>
                </div>
              )}

              {editingObos ? null : editingTx ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <span className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Jenis Transaksi
                    </span>
                    <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
                      <button
                        type="button"
                        onClick={() => handleTxModeSwitch('pendapatan')}
                        className={`py-1.5 text-xs font-semibold rounded-md cursor-pointer transition-colors ${
                          txType === 'pendapatan'
                            ? 'bg-emerald-700 text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Pendapatan
                      </button>
                      <button
                        type="button"
                        onClick={() => handleTxModeSwitch('pengeluaran')}
                        className={`py-1.5 text-xs font-semibold rounded-md cursor-pointer transition-colors ${
                          txType === 'pengeluaran'
                            ? 'bg-red-700 text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Pengeluaran
                      </button>
                    </div>
                  </div>

                  <div>
                    <span className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Metode Pembayaran
                    </span>
                    <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
                      <button
                        type="button"
                        onClick={() => handleTxMethodSwitch('cash')}
                        className={`py-1.5 text-xs font-semibold rounded-md cursor-pointer transition-colors ${
                          txMethod === 'cash'
                            ? 'bg-slate-900 text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Cash (Tunai)
                      </button>
                      <button
                        type="button"
                        onClick={() => handleTxMethodSwitch('transfer')}
                        className={`py-1.5 text-xs font-semibold rounded-md cursor-pointer transition-colors ${
                          txMethod === 'transfer'
                            ? 'bg-blue-700 text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Transfer Rekening
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div>
                    <span className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Jenis Transaksi
                    </span>
                    <div className="flex flex-wrap gap-1 p-1 bg-slate-100 rounded-lg">
                      <button
                        type="button"
                        onClick={() => handleTxModeSwitch('pendapatan')}
                        className={`flex-1 min-w-[88px] py-1.5 px-2 text-xs font-semibold rounded-md cursor-pointer transition-colors ${
                          txModalMode === 'pendapatan'
                            ? 'bg-emerald-700 text-white shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Pendapatan
                      </button>
                      <button
                        type="button"
                        onClick={() => handleTxModeSwitch('pengeluaran')}
                        className={`flex-1 min-w-[88px] py-1.5 px-2 text-xs font-semibold rounded-md cursor-pointer transition-colors ${
                          txModalMode === 'pengeluaran'
                            ? 'bg-red-700 text-white shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Pengeluaran
                      </button>
                      <button
                        type="button"
                        onClick={() => handleTxModeSwitch('gaji')}
                        className={`flex-1 min-w-[88px] py-1.5 px-2 text-xs font-semibold rounded-md cursor-pointer transition-colors ${
                          txModalMode === 'gaji'
                            ? 'bg-indigo-700 text-white shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Bayar Gaji
                      </button>
                      <button
                        type="button"
                        onClick={() => handleTxModeSwitch('kasbon')}
                        className={`flex-1 min-w-[104px] py-1.5 px-2 text-xs font-semibold rounded-md cursor-pointer transition-colors ${
                          txModalMode === 'kasbon'
                            ? 'bg-amber-600 text-white shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Kasbon Karyawan
                      </button>
                      <button
                        type="button"
                        onClick={() => handleTxModeSwitch('obos')}
                        className={`flex-1 min-w-[96px] py-1.5 px-2 text-xs font-semibold rounded-md cursor-pointer transition-colors ${
                          txModalMode === 'obos'
                            ? 'bg-slate-800 text-white shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Rekapan Obos
                      </button>
                    </div>
                  </div>

                  {txModalMode !== 'obos' && (
                    <div>
                      <span className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Metode Pembayaran
                      </span>
                      <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
                        <button
                          type="button"
                          onClick={() => handleTxMethodSwitch('cash')}
                          className={`py-1.5 text-xs font-semibold rounded-md cursor-pointer transition-colors ${
                            txMethod === 'cash'
                              ? 'bg-slate-900 text-white'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Cash (Tunai)
                        </button>
                        <button
                          type="button"
                          onClick={() => handleTxMethodSwitch('transfer')}
                          className={`py-1.5 text-xs font-semibold rounded-md cursor-pointer transition-colors ${
                            txMethod === 'transfer'
                              ? 'bg-blue-700 text-white'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Transfer Rekening
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {(Boolean(editingObos) || (!editingTx && txModalMode === 'obos')) ? (
                <>
                  <div>
                    <span className="block text-[11px] font-semibold text-slate-700 mb-1.5">
                      Jenis Catatan Rekapan Obos
                    </span>
                    <div className="grid grid-cols-3 gap-1.5 p-1 bg-slate-100 rounded-xl">
                      {(
                        [
                          { id: 'pinjaman', label: 'Pinjaman Pokok' },
                          { id: 'masuk', label: 'Pembayaran Masuk' },
                          { id: 'cicilan', label: 'Cicilan / Angsuran' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setObosEntryType(opt.id);
                            applyObosTypeDefaults(
                              opt.id,
                              editingObos?.workspaceId || effectiveMutationWorkspace
                            );
                          }}
                          className={`py-2 px-2 text-xs font-semibold rounded-lg cursor-pointer transition-colors ${
                            obosEntryType === opt.id
                              ? opt.id === 'masuk'
                                ? 'bg-emerald-700 text-white shadow-xs'
                                : opt.id === 'cicilan'
                                ? 'bg-amber-400 text-slate-950 shadow-xs'
                                : 'bg-slate-900 text-white shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                    <p className="text-[11px] text-slate-500 mt-1.5">
                      {obosEntryType === 'pinjaman'
                        ? 'Menambah total pokok PINJAMAN OBOS di pojok kanan atas (TOTAL).'
                        : obosEntryType === 'masuk'
                        ? 'Masuk ke kolom MASUK beserta tanggal (tgl/bln) dan mengurangi SISA PINJAMAN secara berurutan.'
                        : 'Masuk ke blok kuning cicilan / angsuran di bagian bawah sesuai bulan transaksi.'}
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        Tanggal
                      </label>
                      <input
                        type="date"
                        required
                        value={txDate}
                        onChange={(e) => setTxDate(e.target.value)}
                        className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-slate-50 font-mono focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        Nominal (Rp)
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        required
                        value={txAmount > 0 ? String(txAmount) : ''}
                        onChange={(e) => {
                          const digits = e.target.value.replace(/\D/g, '');
                          setTxAmount(digits ? Number(digits) : 0);
                        }}
                        placeholder="Contoh: 22800000"
                        className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-slate-50 font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                      />
                      {txAmount > 0 && (
                        <div className="text-[11px] font-mono text-slate-500 mt-1 tabular-nums">
                          {formatRupiah(txAmount)}
                        </div>
                      )}
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Keterangan (Tampil di Excel &amp; Pratinjau)
                    </label>
                    <input
                      type="text"
                      required
                      value={txTitle}
                      onChange={(e) => {
                        setTxTitle(e.target.value);
                        setTxTitleDirty(true);
                      }}
                      placeholder={
                        obosEntryType === 'pinjaman'
                          ? 'Contoh: Pinjaman Awal Obos / Modal Owner'
                          : obosEntryType === 'masuk'
                          ? 'Contoh: Setoran Obos Tahap 1'
                          : 'Contoh: cicilan bjb'
                      }
                      className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-slate-50 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Catatan Tambahan (Opsional)
                    </label>
                    <textarea
                      rows={2}
                      value={txNotes}
                      onChange={(e) => setTxNotes(e.target.value)}
                      placeholder="Catatan internal atau nomor referensi..."
                      className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-slate-50 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                    />
                  </div>

                  {!editingObos && (
                    <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 space-y-3">
                      <label className="flex items-start gap-2.5 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={obosRecordInLedger}
                          onChange={(e) => setObosRecordInLedger(e.target.checked)}
                          className="mt-0.5 rounded border-slate-300 text-blue-700 focus:ring-blue-700"
                        />
                        <span className="text-xs text-slate-700 leading-snug">
                          <strong className="text-slate-900 block">
                            Sekaligus catat ke Buku Kas / Jurnal Rekening
                          </strong>
                          <span className="text-[11px] text-slate-500">
                            Aktifkan jika uang masuk/keluarnya langsung memengaruhi saldo Kas Tunai atau Rekening Bank perusahaan. Data tetap terhitung 1× di Rekapan Obos.
                          </span>
                        </span>
                      </label>

                      {obosRecordInLedger && (
                        <div className="pt-2 border-t border-slate-200 space-y-2.5">
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                                Jenis Jurnal Kas
                              </label>
                              <select
                                value={obosLedgerTxType}
                                onChange={(e) => {
                                  const nextT = e.target.value as FinanceTransactionType;
                                  setObosLedgerTxType(nextT);
                                  const matchCats = mutationCategories.filter(
                                    (c) => c.type === nextT
                                  );
                                  setObosCategoryId(matchCats[0]?.id || '');
                                }}
                                className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
                              >
                                <option value="pendapatan">Pendapatan (+ Saldo)</option>
                                <option value="pengeluaran">Pengeluaran (− Saldo)</option>
                              </select>
                            </div>
                            <div>
                              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                                Metode Pembayaran
                              </label>
                              <select
                                value={txMethod}
                                onChange={(e) =>
                                  handleTxMethodSwitch(e.target.value as FinancePaymentMethod)
                                }
                                className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
                              >
                                <option value="transfer">Transfer Bank</option>
                                <option value="cash">Cash / Tunai</option>
                              </select>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <div>
                              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                                Akun Kas / Rekening Bank
                              </label>
                              <select
                                value={txAccountId}
                                onChange={(e) => setTxAccountId(e.target.value)}
                                className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
                              >
                                {modalAccounts.map((acc) => (
                                  <option key={acc.id} value={acc.id}>
                                    {acc.name}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div>
                              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                                Kategori Jurnal
                              </label>
                              <select
                                value={obosCategoryId}
                                onChange={(e) => setObosCategoryId(e.target.value)}
                                className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
                              >
                                <option value="">Otomatis (Rekapan Obos)</option>
                                {mutationCategories
                                  .filter((c) => c.type === obosLedgerTxType)
                                  .map((cat) => (
                                    <option key={cat.id} value={cat.id}>
                                      {cat.name}
                                    </option>
                                  ))}
                              </select>
                            </div>
                          </div>

                          <div>
                            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                              No. Bukti / Referensi (Opsional)
                            </label>
                            <input
                              type="text"
                              value={txReferenceNo}
                              onChange={(e) => setTxReferenceNo(e.target.value)}
                              placeholder="Contoh: OBOS-001"
                              className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white font-mono"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <>
                  {!editingTx && txModalMode === 'pengeluaran' && (
                    <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="text-indigo-900">
                        Ingin membayar gaji karyawan dengan nominal THP otomatis &amp; sinkron status <strong>Dibayar</strong>?
                      </span>
                      <button
                        type="button"
                        onClick={() => handleTxModeSwitch('gaji')}
                        className="px-2.5 py-1.5 text-[11px] font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Pilih Bayar Gaji →
                      </button>
                    </div>
                  )}

                  {!editingTx && txModalMode === 'gaji' && (
                    <div className="p-3.5 rounded-xl bg-indigo-50/70 border border-indigo-200 space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                        <div className="sm:col-span-4">
                          <label className="block text-xs font-semibold text-slate-700 mb-1">
                            Periode Bulan Gaji
                          </label>
                          <input
                            type="month"
                            required
                            value={salaryYearMonth}
                            onChange={(e) =>
                              handleSalaryEmployeeOrMonthChange(salaryEmpId, e.target.value)
                            }
                            className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                          />
                          <div className="mt-1 text-[11px] text-slate-500 font-mono tabular-nums">
                            {salaryPaidSummary.unpaid} belum · {salaryPaidSummary.paid} dibayar
                          </div>
                        </div>

                        <div className="sm:col-span-8">
                          <label className="block text-xs font-semibold text-slate-700 mb-1">
                            Pilih Karyawan
                          </label>
                          <select
                            required
                            value={salaryEmpId}
                            onChange={(e) =>
                              handleSalaryEmployeeOrMonthChange(e.target.value, salaryYearMonth)
                            }
                            className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                          >
                            {activeEmployees.length === 0 ? (
                              <option value="">Tidak ada karyawan aktif</option>
                            ) : (
                              activeEmployees.map((emp) => {
                                const calc = salaryCalcMap.get(emp.id);
                                const thpLabel = calc ? formatRupiah(calc.netSalary) : 'Rp 0';
                                const statusLabel =
                                  calc?.status === 'dibayar'
                                    ? 'Sudah Dibayar'
                                    : calc?.status === 'disetujui'
                                    ? 'Disetujui'
                                    : 'Belum Dibayar';
                                return (
                                  <option key={emp.id} value={emp.id}>
                                    {emp.name} ({emp.employeeCode}) — THP {thpLabel} [{statusLabel}]
                                  </option>
                                );
                              })
                            )}
                          </select>
                        </div>
                      </div>

                      {selectedSalaryCalc && (
                        <div className="p-3 rounded-lg bg-white border border-indigo-200/80 space-y-2 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <span className="font-semibold text-slate-900">
                                {selectedSalaryCalc.employee.name}
                              </span>{' '}
                              <span className="text-slate-500">
                                · {selectedSalaryCalc.employee.department} · Tgl gajian tgl{' '}
                                {selectedSalaryCalc.paydayDay}
                              </span>
                            </div>
                            <span
                              className={`px-2 py-0.5 text-[11px] font-semibold rounded border ${
                                selectedSalaryCalc.status === 'dibayar'
                                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                  : selectedSalaryCalc.status === 'disetujui'
                                  ? 'bg-blue-50 text-blue-800 border-blue-200'
                                  : 'bg-amber-50 text-amber-800 border-amber-200'
                              }`}
                            >
                              {selectedSalaryCalc.status === 'dibayar'
                                ? 'Status Slip: Sudah Dibayar'
                                : selectedSalaryCalc.status === 'disetujui'
                                ? 'Status Slip: Disetujui'
                                : 'Status Slip: Draft'}
                            </span>
                          </div>

                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-slate-200/80 text-[11px]">
                            <div>
                              <div className="text-slate-500">Gaji + Tunj.</div>
                              <div className="font-mono font-semibold text-slate-800 tabular-nums mt-0.5">
                                {formatRupiah(
                                  selectedSalaryCalc.baseSalary +
                                    selectedSalaryCalc.positionAllowance +
                                    selectedSalaryCalc.transportMealAllowance +
                                    selectedSalaryCalc.otherAllowance +
                                    selectedSalaryCalc.totalExtraAllowance
                                )}
                              </div>
                            </div>
                            <div>
                              <div className="text-slate-500">Lembur + Bonus</div>
                              <div className="font-mono font-semibold text-emerald-700 tabular-nums mt-0.5">
                                +{formatRupiah(selectedSalaryCalc.overtimePay + selectedSalaryCalc.totalBonus)}
                              </div>
                            </div>
                            <div>
                              <div className="text-slate-500">Potongan</div>
                              <div className="font-mono font-semibold text-red-700 tabular-nums mt-0.5">
                                -{formatRupiah(selectedSalaryCalc.totalDeductions)}
                              </div>
                            </div>
                            <div>
                              <div className="text-slate-500">Gaji Bersih (THP)</div>
                              <div className="font-mono font-bold text-indigo-800 tabular-nums mt-0.5">
                                {formatRupiah(selectedSalaryCalc.netSalary)}
                              </div>
                            </div>
                          </div>

                          {selectedSalaryCalc.status === 'dibayar' && (
                            <div className="p-2 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-900 flex items-start gap-2">
                              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-700" />
                              <span>
                                Gaji periode {formatIndonesianMonth(salaryYearMonth)} untuk karyawan ini sudah berstatus <strong>Dibayar</strong>. Pastikan tidak terjadi pembayaran ganda jika Anda tetap melanjutkan.
                              </span>
                            </div>
                          )}

                          {selectedSalaryCalc.netSalary === 0 && (
                            <div className="p-2 rounded-lg bg-blue-50 border border-blue-200 text-[11px] text-blue-900">
                              Profil gaji karyawan ini belum diatur atau THP Rp 0. Anda dapat langsung mengisi nominal gaji yang dibayarkan di kolom bawah.
                            </div>
                          )}
                        </div>
                      )}

                      <label className="flex items-start gap-2 text-xs text-slate-800 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={salaryMarkPaid}
                          onChange={(e) => setSalaryMarkPaid(e.target.checked)}
                          className="mt-0.5 rounded border-indigo-400 text-indigo-700 focus:ring-indigo-600"
                        />
                        <span>
                          Tandai status <strong>Rekap Gaji</strong> karyawan periode{' '}
                          <strong>{formatIndonesianMonth(salaryYearMonth)}</strong> sebagai{' '}
                          <strong className="text-emerald-700">Dibayar</strong> secara otomatis
                        </span>
                      </label>
                    </div>
                  )}

                  {!editingTx && txModalMode === 'kasbon' && (
                    <div className="p-3.5 rounded-xl bg-amber-50/70 border border-amber-200 space-y-3">
                      <div>
                        <span className="block text-[11px] font-semibold text-amber-950 mb-1.5">
                          Jenis Transaksi Kasbon
                        </span>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 p-1 bg-white/90 rounded-lg border border-amber-200/80">
                          <button
                            type="button"
                            onClick={() => handleKasbonDirectionSwitch('cairkan')}
                            className={`py-1.5 px-2.5 text-xs font-semibold rounded-md cursor-pointer transition-colors ${
                              kasbonDirection === 'cairkan'
                                ? 'bg-amber-600 text-white'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            Bayar / Cairkan Kasbon (Keluar)
                          </button>
                          <button
                            type="button"
                            onClick={() => handleKasbonDirectionSwitch('pelunasan')}
                            className={`py-1.5 px-2.5 text-xs font-semibold rounded-md cursor-pointer transition-colors ${
                              kasbonDirection === 'pelunasan'
                                ? 'bg-emerald-700 text-white'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            Terima Cicilan / Pelunasan (Masuk)
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                        <div className="sm:col-span-8">
                          <label className="block text-xs font-semibold text-slate-700 mb-1">
                            Pilih Karyawan
                          </label>
                          <select
                            required
                            value={kasbonEmpId}
                            onChange={(e) => handleKasbonEmployeeChange(e.target.value)}
                            className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-600"
                          >
                            {activeEmployees.length === 0 ? (
                              <option value="">Tidak ada karyawan aktif</option>
                            ) : (
                              activeEmployees.map((emp) => {
                                const calc = kasbonMonthCalcMap.get(emp.id);
                                return (
                                  <option key={emp.id} value={emp.id}>
                                    {emp.name} ({emp.employeeCode})
                                    {calc ? ` — THP ${formatRupiah(calc.netSalary)}` : ''}
                                  </option>
                                );
                              })
                            )}
                          </select>
                        </div>

                        <div className="sm:col-span-4">
                          <label className="block text-xs font-semibold text-slate-700 mb-1">
                            {kasbonDirection === 'cairkan' ? 'Potong Gaji Bulan' : 'Periode Terkait'}
                          </label>
                          <input
                            type="month"
                            required
                            value={kasbonPayrollMonth}
                            onChange={(e) => setKasbonPayrollMonth(e.target.value)}
                            className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-600"
                          />
                        </div>
                      </div>

                      {selectedKasbonEmployee && selectedKasbonCalc && (
                        <div className="p-2.5 rounded-lg bg-white border border-amber-200/80 space-y-1.5 text-[11px]">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-slate-800">
                              {selectedKasbonEmployee.name} · {selectedKasbonEmployee.department}
                            </span>
                            <span className="font-mono text-slate-600">
                              THP {formatIndonesianMonth(kasbonPayrollMonth)}:{' '}
                              <strong className="text-slate-900">
                                {formatRupiah(selectedKasbonCalc.netSalary)}
                              </strong>
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2 text-slate-600">
                            <span>
                              Total potongan / kasbon bulan ini:{' '}
                              <strong className="font-mono text-red-700">
                                {formatRupiah(selectedKasbonCalc.totalOtherDeduction)}
                              </strong>
                            </span>
                            {kasbonDirection === 'cairkan' &&
                              kasbonSyncPayroll &&
                              txAmount > 0 && (
                                <span className="font-mono text-amber-800">
                                  Estimasi THP setelah kasbon:{' '}
                                  <strong>
                                    {formatRupiah(
                                      Math.max(0, selectedKasbonCalc.netSalary - txAmount)
                                    )}
                                  </strong>
                                </span>
                              )}
                          </div>
                          {selectedKasbonCalc.otherDeductionItems.length > 0 && (
                            <div className="pt-1 border-t border-slate-100 text-[11px] text-slate-500">
                              Rincian potongan tercatat:{' '}
                              {selectedKasbonCalc.otherDeductionItems
                                .map((item) => `${item.title} (${formatRupiah(item.amount)})`)
                                .join(', ')}
                            </div>
                          )}
                        </div>
                      )}

                      {kasbonDirection === 'cairkan' && (
                        <label className="flex items-start gap-2 text-xs text-slate-800 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={kasbonSyncPayroll}
                            onChange={(e) => setKasbonSyncPayroll(e.target.checked)}
                            className="mt-0.5 rounded border-amber-400 text-amber-600 focus:ring-amber-500"
                          />
                          <span>
                            Otomatis potong di <strong>Rekap Gaji</strong> bulan{' '}
                            <strong>{formatIndonesianMonth(kasbonPayrollMonth)}</strong> (masuk komponen Potongan Kasbon/Lainnya)
                          </span>
                        </label>
                      )}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Tanggal Transaksi
                      </label>
                      <input
                        type="date"
                        required
                        value={txDate}
                        onChange={(e) => setTxDate(e.target.value)}
                        className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-xs font-semibold text-slate-700">
                          Kategori {effectiveTxModalType === 'pendapatan' ? 'Pendapatan' : 'Pengeluaran'}
                        </label>
                        <button
                          type="button"
                          onClick={() =>
                            openManageModal(
                              effectiveTxModalType === 'pendapatan'
                                ? 'kategori-pendapatan'
                                : 'kategori-pengeluaran'
                            )
                          }
                          className="text-[11px] font-semibold text-blue-700 hover:underline cursor-pointer"
                        >
                          + Kelola Kategori
                        </button>
                      </div>
                      <select
                        required
                        value={txCategoryId}
                        onChange={(e) => setTxCategoryId(e.target.value)}
                        className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                      >
                        {!editingTx && txModalMode === 'kasbon' && (
                          <option value="__auto_kasbon__">
                            {kasbonDirection === 'pelunasan'
                              ? 'Otomatis (Pelunasan Kasbon Karyawan)'
                              : 'Otomatis (Kasbon Karyawan)'}
                          </option>
                        )}
                        {!editingTx &&
                          txModalMode === 'gaji' &&
                          !mutationExpenseCategories.some(
                            (c) =>
                              c.id === 'fcat_exp_gaji' || c.name.toLowerCase().includes('gaji')
                          ) && (
                            <option value="__auto_gaji__">
                              Gaji &amp; Tunjangan Karyawan (Otomatis)
                            </option>
                          )}
                        {modalCategories.map((cat) => (
                          <option key={cat.id} value={cat.id}>
                            {cat.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Akun Kas / Rekening Bank Tujuan/Sumber */}
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-xs font-semibold text-slate-700">
                        {txMethod === 'cash'
                          ? effectiveTxModalType === 'pendapatan'
                            ? 'Masuk ke Kas Tunai'
                            : 'Keluar dari Kas Tunai'
                          : effectiveTxModalType === 'pendapatan'
                          ? 'Masuk ke Rekening Bank (BRI / BCA / Lainnya)'
                          : 'Keluar dari Rekening Bank'}
                      </label>
                      <button
                        type="button"
                        onClick={() => openManageModal('rekening')}
                        className="text-[11px] font-semibold text-blue-700 hover:underline cursor-pointer"
                      >
                        + Tambah Rekening
                      </button>
                    </div>
                    <select
                      required
                      value={txAccountId}
                      onChange={(e) => setTxAccountId(e.target.value)}
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                    >
                      {modalAccounts.map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.kind === 'cash'
                            ? `${acc.name} (Saldo: ${formatSignedRupiah(
                                accountBalanceMap.get(acc.id) ?? 0
                              )})`
                            : `${acc.bankName} — ${acc.name} (${acc.accountNumber}) · Saldo: ${formatSignedRupiah(
                                accountBalanceMap.get(acc.id) ?? 0
                              )}`}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Keterangan / Uraian Transaksi
                    </label>
                    <input
                      type="text"
                      required
                      value={txTitle}
                      onChange={(e) => {
                        setTxTitle(e.target.value);
                        setTxTitleDirty(true);
                      }}
                      placeholder={
                        !editingTx && txModalMode === 'gaji'
                          ? 'Contoh: Pembayaran Gaji November 2026 — Nama Karyawan'
                          : !editingTx && txModalMode === 'kasbon'
                          ? kasbonDirection === 'pelunasan'
                            ? 'Contoh: Pelunasan Kasbon — Nama Karyawan'
                            : 'Contoh: Kasbon Karyawan — Nama Karyawan'
                          : txType === 'pendapatan'
                          ? 'Contoh: Pembayaran Invoice Klien via Transfer BRI'
                          : 'Contoh: Pembelian Perlengkapan Kantor'
                      }
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                    />
                  </div>

                  <div
                    className={`grid grid-cols-1 ${
                      !editingTx && (txModalMode === 'kasbon' || txModalMode === 'gaji')
                        ? ''
                        : 'sm:grid-cols-2'
                    } gap-3`}
                  >
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="block text-xs font-semibold text-slate-700">
                          {!editingTx && txModalMode === 'gaji'
                            ? 'Nominal Gaji Dibayar (Rp)'
                            : !editingTx && txModalMode === 'kasbon'
                            ? 'Nominal Kasbon (Rp)'
                            : 'Nominal (Rp)'}
                        </label>
                        {!editingTx &&
                          txModalMode === 'gaji' &&
                          selectedSalaryCalc &&
                          selectedSalaryCalc.netSalary > 0 &&
                          txAmount !== selectedSalaryCalc.netSalary && (
                            <button
                              type="button"
                              onClick={() => setTxAmount(selectedSalaryCalc.netSalary)}
                              className="text-[11px] font-semibold text-indigo-700 hover:underline cursor-pointer"
                            >
                              Isi Sesuai THP
                            </button>
                          )}
                      </div>
                      <input
                        type="text"
                        inputMode="numeric"
                        required
                        value={txAmount > 0 ? String(txAmount) : ''}
                        onChange={(e) => {
                          const digits = e.target.value.replace(/\D/g, '');
                          setTxAmount(digits ? Number(digits) : 0);
                        }}
                        placeholder="0"
                        className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                      />
                      {txAmount > 0 && (
                        <div className="text-[11px] font-mono text-slate-500 mt-1 tabular-nums">
                          {formatRupiah(txAmount)}
                        </div>
                      )}
                    </div>

                    {(editingTx || (txModalMode !== 'kasbon' && txModalMode !== 'gaji')) && (
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          {txType === 'pendapatan' ? 'Sumber / Pelanggan' : 'Vendor / Penerima'}
                        </label>
                        <input
                          type="text"
                          value={txCounterparty}
                          onChange={(e) => setTxCounterparty(e.target.value)}
                          placeholder={
                            txType === 'pendapatan'
                              ? 'Nama klien / sumber dana'
                              : 'Nama vendor / toko / penerima'
                          }
                          className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                        />
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        {!editingTx && txModalMode === 'gaji'
                          ? 'No. Bukti / Referensi Slip'
                          : 'No. Bukti / Invoice / Kwitansi'}
                      </label>
                      <input
                        type="text"
                        value={txReferenceNo}
                        onChange={(e) => setTxReferenceNo(e.target.value)}
                        placeholder={
                          !editingTx && txModalMode === 'gaji'
                            ? `Opsional (PAY-${salaryYearMonth.replace('-', '')})`
                            : 'Opsional (INV-2026-001)'
                        }
                        className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        {!editingTx && txModalMode === 'gaji'
                          ? 'Catatan / Rekening Penerima Karyawan'
                          : 'Catatan Tambahan'}
                      </label>
                      <input
                        type="text"
                        value={txNotes}
                        onChange={(e) => setTxNotes(e.target.value)}
                        placeholder={
                          !editingTx && txModalMode === 'gaji'
                            ? 'Rekening tujuan karyawan atau catatan pembayaran'
                            : 'Opsional'
                        }
                        className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                      />
                    </div>
                  </div>
                </>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setTxModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={
                    savingTx ||
                    (!editingTx && !editingObos && txModalMode === 'gaji' && activeEmployees.length === 0)
                  }
                  className={`px-4 py-2 text-xs font-semibold text-white rounded-lg cursor-pointer disabled:bg-slate-400 inline-flex items-center gap-1.5 ${
                    editingObos || (!editingTx && txModalMode === 'obos')
                      ? 'bg-slate-800 hover:bg-slate-900'
                      : !editingTx && txModalMode === 'gaji'
                      ? 'bg-indigo-700 hover:bg-indigo-800'
                      : !editingTx && txModalMode === 'kasbon'
                      ? kasbonDirection === 'pelunasan'
                        ? 'bg-emerald-700 hover:bg-emerald-800'
                        : 'bg-amber-600 hover:bg-amber-700'
                      : txType === 'pendapatan'
                      ? 'bg-emerald-700 hover:bg-emerald-800'
                      : 'bg-slate-900 hover:bg-slate-800'
                  }`}
                >
                  {!editingTx && !editingObos && txModalMode === 'gaji' && (
                    <Banknote className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {savingTx
                      ? 'Menyimpan...'
                      : editingObos || editingTx
                      ? 'Simpan Perubahan'
                      : txModalMode === 'gaji'
                      ? 'Bayar & Catat Pengeluaran'
                      : txModalMode === 'obos'
                      ? 'Simpan Rekapan Obos'
                      : txModalMode === 'kasbon'
                      ? kasbonDirection === 'pelunasan'
                        ? 'Simpan Pelunasan Kasbon'
                        : 'Simpan & Bayar Kasbon'
                      : `Simpan ${txType === 'pendapatan' ? 'Pendapatan' : 'Pengeluaran'}`}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}



      {/* =================================================================== */}
      {/* MODAL PERPINDAHAN DANA (CASH <-> REKENING / ANTAR REKENING) */}
      {/* =================================================================== */}
      {transferModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-end sm:items-center justify-center p-0 sm:p-4 no-print">
          <div className="bg-white w-full max-w-lg rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-xl overflow-hidden max-h-[92dvh] flex flex-col">
            <div className="bg-slate-950 px-5 py-4 text-white flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-blue-600/20 border border-blue-400/30 flex items-center justify-center text-blue-300">
                  <ArrowLeftRight className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-display text-sm font-bold text-white">
                    Perpindahan Dana (Cash ↔ Rekening)
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    Setor tunai ke rekening, tarik tunai ke kas, atau pindah antar bank
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setTransferModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-white rounded-md cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveTransfer} className="p-5 space-y-4 overflow-y-auto pb-safe">
              {isSuperuser && effectiveWorkspace === 'all' && (
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                  <span className="block text-[11px] font-semibold text-slate-700">
                    Akun Buku Keuangan (Mutasi Internal)
                  </span>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(['akun_1', 'akun_2'] as const).map((wsId) => (
                      <button
                        key={wsId}
                        type="button"
                        onClick={() => handleSwitchTargetWorkspaceInModal(wsId)}
                        className={`py-1.5 px-2 text-xs font-semibold rounded-lg border cursor-pointer transition-colors ${
                          targetMutationWorkspace === wsId
                            ? wsId === 'akun_2'
                              ? 'bg-indigo-700 text-white border-indigo-700'
                              : 'bg-emerald-700 text-white border-emerald-700'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {getWorkspaceLabel(wsId)}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Quick Preset Buttons */}
              <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => applyTransferPreset('cash-to-bank')}
                  className={`py-2 px-2 text-[11px] font-semibold rounded-md cursor-pointer transition-colors ${
                    transferPreset === 'cash-to-bank'
                      ? 'bg-white text-blue-800 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Cash → Rekening
                </button>
                <button
                  type="button"
                  onClick={() => applyTransferPreset('bank-to-cash')}
                  className={`py-2 px-2 text-[11px] font-semibold rounded-md cursor-pointer transition-colors ${
                    transferPreset === 'bank-to-cash'
                      ? 'bg-white text-amber-800 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Rekening → Cash
                </button>
                <button
                  type="button"
                  onClick={() => applyTransferPreset('bank-to-bank')}
                  className={`py-2 px-2 text-[11px] font-semibold rounded-md cursor-pointer transition-colors ${
                    transferPreset === 'bank-to-bank'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Antar Rekening
                </button>
              </div>

              {transferModalError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{transferModalError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Dari Akun (Sumber Dana)
                  </label>
                  <select
                    required
                    value={trFromAccountId}
                    onChange={(e) => setTrFromAccountId(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  >
                    {mutationAccounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.kind === 'cash'
                          ? `${acc.name} (${formatSignedRupiah(
                              accountBalanceMap.get(acc.id) ?? 0
                            )})`
                          : `${acc.bankName} — ${acc.name} (${formatSignedRupiah(
                              accountBalanceMap.get(acc.id) ?? 0
                            )})`}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Ke Akun (Tujuan Dana)
                  </label>
                  <select
                    required
                    value={trToAccountId}
                    onChange={(e) => setTrToAccountId(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  >
                    {mutationAccounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.kind === 'cash'
                          ? `${acc.name} (${formatSignedRupiah(
                              accountBalanceMap.get(acc.id) ?? 0
                            )})`
                          : `${acc.bankName} — ${acc.name} (${formatSignedRupiah(
                              accountBalanceMap.get(acc.id) ?? 0
                            )})`}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Tanggal Perpindahan
                  </label>
                  <input
                    type="date"
                    required
                    value={trDate}
                    onChange={(e) => setTrDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Nominal Dipindahkan (Rp)
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    required
                    value={trAmount > 0 ? String(trAmount) : ''}
                    onChange={(e) => {
                      const digits = e.target.value.replace(/\D/g, '');
                      setTrAmount(digits ? Number(digits) : 0);
                    }}
                    placeholder="0"
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                  {trAmount > 0 && (
                    <div className="text-[11px] font-mono text-blue-700 mt-1 tabular-nums">
                      {formatRupiah(trAmount)}
                    </div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    No. Bukti / Slip Setor
                  </label>
                  <input
                    type="text"
                    value={trRefNo}
                    onChange={(e) => setTrRefNo(e.target.value)}
                    placeholder="Opsional (MUT-001)"
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Keterangan
                  </label>
                  <input
                    type="text"
                    value={trNotes}
                    onChange={(e) => setTrNotes(e.target.value)}
                    placeholder="Contoh: Setor uang kas toko ke BRI"
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setTransferModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingTransfer}
                  className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:bg-slate-400 rounded-lg cursor-pointer"
                >
                  {savingTransfer ? 'Memproses...' : 'Simpan Perpindahan Dana'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL KONFIRMASI HAPUS TRANSAKSI / PERPINDAHAN DANA / REKAPAN OBOS */}
      {/* =================================================================== */}
      {(deletingTxTarget || deletingTransferTarget || deletingObosTarget) && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4 no-print">
          <div className="bg-white w-full max-w-sm rounded-2xl border border-slate-200 shadow-xl overflow-hidden">
            <div className="p-5 space-y-3">
              <h3 className="font-display text-sm font-bold text-slate-900">
                {deletingTxTarget
                  ? 'Hapus Transaksi Keuangan?'
                  : deletingObosTarget
                  ? 'Hapus Entri Rekapan Obos?'
                  : 'Hapus Catatan Perpindahan Dana?'}
              </h3>
              {deletingTxTarget ? (
                <p className="text-xs text-slate-600 leading-relaxed">
                  Transaksi{' '}
                  <strong className="text-slate-900">{deletingTxTarget.title}</strong>{' '}
                  sebesar{' '}
                  <strong className="font-mono text-slate-900">
                    {formatRupiah(deletingTxTarget.amount)}
                  </strong>{' '}
                  ({deletingTxTarget.bankAccount}) pada tanggal{' '}
                  <span className="font-mono">{deletingTxTarget.date}</span> akan dihapus
                  permanen.
                </p>
              ) : deletingObosTarget ? (
                <p className="text-xs text-slate-600 leading-relaxed">
                  Entri{' '}
                  <strong className="text-slate-900">{deletingObosTarget.title}</strong>{' '}
                  sebesar{' '}
                  <strong className="font-mono text-slate-900">
                    {formatRupiah(deletingObosTarget.amount)}
                  </strong>{' '}
                  pada tanggal <span className="font-mono">{deletingObosTarget.date}</span>{' '}
                  akan dihapus dari Rekapan Obos.
                </p>
              ) : deletingTransferTarget ? (
                <p className="text-xs text-slate-600 leading-relaxed">
                  Perpindahan dana{' '}
                  <strong className="font-mono text-slate-900">
                    {formatRupiah(deletingTransferTarget.amount)}
                  </strong>{' '}
                  dari <strong>{deletingTransferTarget.fromAccountName}</strong> ke{' '}
                  <strong>{deletingTransferTarget.toAccountName}</strong> akan dihapus dan
                  saldo masing-masing akun akan disesuaikan kembali.
                </p>
              ) : null}
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setDeletingTxTarget(null);
                    setDeletingTransferTarget(null);
                    setDeletingObosTarget(null);
                  }}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={deletingItem}
                  onClick={handleConfirmDelete}
                  className="px-4 py-2 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 disabled:bg-slate-400 rounded-lg cursor-pointer"
                >
                  {deletingItem ? 'Menghapus...' : 'Ya, Hapus'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL KELOLA REKENING BANK & KATEGORI */}
      {/* =================================================================== */}
      {manageModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-end sm:items-center justify-center p-0 sm:p-4 no-print">
          <div className="bg-white w-full sm:max-w-2xl rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-xl overflow-hidden max-h-[92dvh] flex flex-col">
            <div className="bg-slate-950 px-4 sm:px-5 py-4 text-white flex items-center justify-between gap-2 shrink-0">
              <div className="min-w-0">
                <h3 className="font-display text-sm font-bold text-white truncate">
                  Kelola Rekening Bank, Kas &amp; Kategori Keuangan
                </h3>
                <p className="text-[11px] text-slate-400">
                  Atur daftar rekening (BRI, BCA, Mandiri, dll), kas tunai, dan kategori pos keuangan
                </p>
              </div>
              <button
                type="button"
                onClick={() => setManageModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-white rounded-md cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 sm:p-5 space-y-4 overflow-y-auto pb-safe">
              {isSuperuser && effectiveWorkspace === 'all' && (
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                  <span className="block text-[11px] font-semibold text-slate-700">
                    Kelola Data Buku Keuangan
                  </span>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(['akun_1', 'akun_2'] as const).map((wsId) => (
                      <button
                        key={wsId}
                        type="button"
                        onClick={() => handleSwitchTargetWorkspaceInModal(wsId)}
                        className={`py-1.5 px-2 text-xs font-semibold rounded-lg border cursor-pointer transition-colors ${
                          targetMutationWorkspace === wsId
                            ? wsId === 'akun_2'
                              ? 'bg-indigo-700 text-white border-indigo-700'
                              : 'bg-emerald-700 text-white border-emerald-700'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {getWorkspaceLabel(wsId)}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => {
                    setManageTab('rekening');
                    setManageError(null);
                  }}
                  className={`py-2 px-1.5 text-[11px] sm:text-xs font-semibold rounded-md cursor-pointer transition-colors ${
                    manageTab === 'rekening'
                      ? 'bg-white text-blue-800 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Rekening &amp; Kas
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setManageTab('kategori-pengeluaran');
                    setManageError(null);
                  }}
                  className={`py-2 px-1.5 text-[11px] sm:text-xs font-semibold rounded-md cursor-pointer transition-colors ${
                    manageTab === 'kategori-pengeluaran'
                      ? 'bg-white text-red-700 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Kat. Pengeluaran
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setManageTab('kategori-pendapatan');
                    setManageError(null);
                  }}
                  className={`py-2 px-1.5 text-[11px] sm:text-xs font-semibold rounded-md cursor-pointer transition-colors ${
                    manageTab === 'kategori-pendapatan'
                      ? 'bg-white text-emerald-700 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Kat. Pendapatan
                </button>
              </div>

              {manageError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{manageError}</span>
                </div>
              )}

              {/* TAB REKENING & KAS */}
              {manageTab === 'rekening' && (
                <div className="space-y-4">
                  <form
                    onSubmit={handleCreateAccount}
                    className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-800">
                        Tambah Rekening Bank atau Kas Tunai Baru
                      </span>
                      <div className="flex items-center gap-1 p-0.5 bg-slate-200/80 rounded-md">
                        <button
                          type="button"
                          onClick={() => setNewAccKind('rekening')}
                          className={`px-2.5 py-1 text-[11px] font-semibold rounded cursor-pointer ${
                            newAccKind === 'rekening'
                              ? 'bg-white text-blue-800'
                              : 'text-slate-600'
                          }`}
                        >
                          Rekening Bank
                        </button>
                        <button
                          type="button"
                          onClick={() => setNewAccKind('cash')}
                          className={`px-2.5 py-1 text-[11px] font-semibold rounded cursor-pointer ${
                            newAccKind === 'cash'
                              ? 'bg-white text-slate-900'
                              : 'text-slate-600'
                          }`}
                        >
                          Kas Tunai
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {newAccKind === 'rekening' && (
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            Nama Bank
                          </label>
                          <select
                            value={
                              ['BRI', 'BCA', 'Mandiri', 'BNI', 'BSI', 'CIMB Niaga'].includes(
                                newAccBankName
                              )
                                ? newAccBankName
                                : 'Lainnya'
                            }
                            onChange={(e) =>
                              setNewAccBankName(
                                e.target.value === 'Lainnya' ? '' : e.target.value
                              )
                            }
                            className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                          >
                            <option value="BRI">BRI</option>
                            <option value="BCA">BCA</option>
                            <option value="Mandiri">Mandiri</option>
                            <option value="BNI">BNI</option>
                            <option value="BSI">BSI</option>
                            <option value="CIMB Niaga">CIMB Niaga</option>
                            <option value="Lainnya">Bank Lainnya...</option>
                          </select>
                        </div>
                      )}

                      {newAccKind === 'rekening' &&
                        !['BRI', 'BCA', 'Mandiri', 'BNI', 'BSI', 'CIMB Niaga'].includes(
                          newAccBankName
                        ) && (
                          <div>
                            <label className="block text-[11px] font-medium text-slate-600 mb-1">
                              Ketik Nama Bank
                            </label>
                            <input
                              type="text"
                              required
                              value={newAccBankName}
                              onChange={(e) => setNewAccBankName(e.target.value)}
                              placeholder="Misal: Bank Permata / Danamon"
                              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                            />
                          </div>
                        )}

                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          {newAccKind === 'cash' ? 'Nama Kas Tunai' : 'Label Rekening'}
                        </label>
                        <input
                          type="text"
                          required
                          value={newAccName}
                          onChange={(e) => setNewAccName(e.target.value)}
                          placeholder={
                            newAccKind === 'cash'
                              ? 'Contoh: Kas Kecil Cabang'
                              : 'Contoh: BRI Operasional Cabang'
                          }
                          className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                        />
                      </div>

                      {newAccKind === 'rekening' && (
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            Nomor Rekening
                          </label>
                          <input
                            type="text"
                            value={newAccNumber}
                            onChange={(e) => setNewAccNumber(e.target.value)}
                            placeholder="Contoh: 0234-01-009821-30-5"
                            className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                          />
                        </div>
                      )}

                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Atas Nama / Pemegang Kas
                        </label>
                        <input
                          type="text"
                          value={newAccHolder}
                          onChange={(e) => setNewAccHolder(e.target.value)}
                          placeholder="PT / Penanggung jawab"
                          className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Saldo Awal (Rp)
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={newAccOpening || ''}
                          onChange={(e) => setNewAccOpening(Number(e.target.value))}
                          placeholder="0"
                          className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                        />
                      </div>
                    </div>

                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={savingAcc}
                        className="px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:bg-slate-400 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>{savingAcc ? 'Menyimpan...' : 'Tambah Akun'}</span>
                      </button>
                    </div>
                  </form>

                  <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden">
                    {manageAccountBalances.map(({ account, balance, usageCount }) => {
                      const isEditing = editingAccId === account.id;
                      const isConfirming = confirmDeleteAccId === account.id;
                      return (
                        <div key={account.id} className="p-3.5 bg-white">
                          {isEditing ? (
                            <div className="space-y-2.5">
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                <input
                                  type="text"
                                  value={editAccName}
                                  onChange={(e) => setEditAccName(e.target.value)}
                                  placeholder="Nama akun"
                                  className="px-2.5 py-1.5 text-xs font-medium border border-blue-400 rounded-lg"
                                />
                                {account.kind === 'rekening' && (
                                  <input
                                    type="text"
                                    value={editAccBankName}
                                    onChange={(e) => setEditAccBankName(e.target.value)}
                                    placeholder="Nama bank (BRI, BCA, dll)"
                                    className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                                  />
                                )}
                                {account.kind === 'rekening' && (
                                  <input
                                    type="text"
                                    value={editAccNumber}
                                    onChange={(e) => setEditAccNumber(e.target.value)}
                                    placeholder="Nomor rekening"
                                    className="px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                                  />
                                )}
                                <input
                                  type="text"
                                  value={editAccHolder}
                                  onChange={(e) => setEditAccHolder(e.target.value)}
                                  placeholder="Atas nama / penanggung jawab"
                                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                                />
                                <input
                                  type="number"
                                  min={0}
                                  value={editAccOpening}
                                  onChange={(e) =>
                                    setEditAccOpening(Number(e.target.value))
                                  }
                                  placeholder="Saldo awal"
                                  className="px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                                />
                              </div>
                              <div className="flex justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => setEditingAccId(null)}
                                  className="px-2.5 py-1 text-xs font-medium text-slate-600 bg-slate-100 rounded-md cursor-pointer"
                                >
                                  Batal
                                </button>
                                <button
                                  type="button"
                                  disabled={savingAcc}
                                  onClick={() =>
                                    handleSaveEditAccount(account.id, account.workspaceId)
                                  }
                                  className="px-2.5 py-1 text-xs font-semibold text-white bg-blue-700 rounded-md cursor-pointer"
                                >
                                  Simpan
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="flex items-center justify-between gap-3">
                              <div className="min-w-0">
                                <div className="text-xs font-semibold text-slate-900">
                                  {account.name}{' '}
                                  <span className="text-slate-500 font-normal">
                                    ·{' '}
                                    {account.kind === 'cash'
                                      ? 'Cash'
                                      : `${account.bankName} ${account.accountNumber}`}
                                  </span>
                                </div>
                                <div className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
                                  Saldo: {formatSignedRupiah(balance)} · {usageCount} aktivitas
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {isConfirming ? (
                                  <>
                                    <button
                                      type="button"
                                      disabled={deletingAccId === account.id}
                                      onClick={() =>
                                        handleDeleteAccount(account.id, account.workspaceId)
                                      }
                                      className="px-2.5 py-1 text-[11px] font-semibold text-white bg-red-700 rounded-md cursor-pointer"
                                    >
                                      Konfirmasi Hapus
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteAccId(null)}
                                      className="px-2 py-1 text-[11px] font-medium text-slate-600 bg-slate-100 rounded-md cursor-pointer"
                                    >
                                      Batal
                                    </button>
                                  </>
                                ) : (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => startEditAccount(account)}
                                      title="Edit akun"
                                      className="p-1.5 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded-md cursor-pointer"
                                    >
                                      <Pencil className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={usageCount > 0}
                                      onClick={() => setConfirmDeleteAccId(account.id)}
                                      title={
                                        usageCount > 0
                                          ? 'Akun masih dipakai transaksi atau perpindahan dana'
                                          : 'Hapus akun'
                                      }
                                      className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 disabled:opacity-35 rounded-md cursor-pointer disabled:cursor-not-allowed"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* TAB KATEGORI PENGELUARAN / PENDAPATAN */}
              {manageTab !== 'rekening' && (
                <div className="space-y-4">
                  <form
                    onSubmit={handleCreateCategory}
                    className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5"
                  >
                    <div className="text-xs font-semibold text-slate-800">
                      Tambah Kategori{' '}
                      {activeCategoryType === 'pengeluaran' ? 'Pengeluaran' : 'Pendapatan'}{' '}
                      Baru
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <input
                        type="text"
                        required
                        value={newCatName}
                        onChange={(e) => setNewCatName(e.target.value)}
                        placeholder={
                          activeCategoryType === 'pengeluaran'
                            ? 'Contoh: Biaya Pemasaran & Iklan'
                            : 'Contoh: Pendapatan Jasa Konsultasi'
                        }
                        className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                      />
                      <input
                        type="text"
                        value={newCatDesc}
                        onChange={(e) => setNewCatDesc(e.target.value)}
                        placeholder="Keterangan singkat (opsional)"
                        className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                      />
                    </div>
                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={savingCat}
                        className="px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:bg-slate-400 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>{savingCat ? 'Menambah...' : 'Tambah Kategori'}</span>
                      </button>
                    </div>
                  </form>

                  <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden">
                    {manageTabCategories.map((cat) => {
                      const usedCount = categoryUsageCountMap.get(cat.id) ?? 0;
                      const isEditing = editingCatId === cat.id;
                      const isConfirmingDelete = confirmDeleteCatId === cat.id;

                      return (
                        <div key={cat.id} className="p-3.5 bg-white">
                          {isEditing ? (
                            <div className="space-y-2">
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                <input
                                  type="text"
                                  value={editCatName}
                                  onChange={(e) => setEditCatName(e.target.value)}
                                  className="px-2.5 py-1.5 text-xs font-medium border border-blue-400 rounded-lg"
                                />
                                <input
                                  type="text"
                                  value={editCatDesc}
                                  onChange={(e) => setEditCatDesc(e.target.value)}
                                  placeholder="Keterangan singkat"
                                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                                />
                              </div>
                              <div className="flex items-center justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => setEditingCatId(null)}
                                  className="px-2.5 py-1 text-xs font-medium text-slate-600 bg-slate-100 rounded-md cursor-pointer"
                                >
                                  Batal
                                </button>
                                <button
                                  type="button"
                                  disabled={savingCat}
                                  onClick={() => handleSaveEditCategory(cat.id, cat.workspaceId)}
                                  className="px-2.5 py-1 text-xs font-semibold text-white bg-blue-700 rounded-md cursor-pointer"
                                >
                                  Simpan
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="flex items-center justify-between gap-3">
                              <div className="min-w-0">
                                <div className="text-xs font-semibold text-slate-900">
                                  {cat.name}
                                </div>
                                <div className="text-[11px] text-slate-500 mt-0.5">
                                  {cat.description || 'Tanpa keterangan'}
                                  <span aria-hidden="true"> · </span>
                                  <span className="font-mono tabular-nums">
                                    {usedCount} transaksi
                                  </span>
                                </div>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                {isConfirmingDelete ? (
                                  <>
                                    <button
                                      type="button"
                                      disabled={deletingCatId === cat.id}
                                      onClick={() => handleDeleteCategory(cat.id, cat.workspaceId)}
                                      className="px-2.5 py-1 text-[11px] font-semibold text-white bg-red-700 rounded-md cursor-pointer"
                                    >
                                      {deletingCatId === cat.id ? '...' : 'Konfirmasi Hapus'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteCatId(null)}
                                      className="px-2 py-1 text-[11px] font-medium text-slate-600 bg-slate-100 rounded-md cursor-pointer"
                                    >
                                      Batal
                                    </button>
                                  </>
                                ) : (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingCatId(cat.id);
                                        setEditCatName(cat.name);
                                        setEditCatDesc(cat.description);
                                        setConfirmDeleteCatId(null);
                                        setManageError(null);
                                      }}
                                      title="Ubah kategori"
                                      className="p-1.5 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded-md cursor-pointer"
                                    >
                                      <Pencil className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={
                                        usedCount > 0 || manageTabCategories.length <= 1
                                      }
                                      onClick={() => setConfirmDeleteCatId(cat.id)}
                                      title={
                                        usedCount > 0
                                          ? `Masih dipakai oleh ${usedCount} transaksi`
                                          : 'Hapus kategori'
                                      }
                                      className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 disabled:opacity-35 rounded-md cursor-pointer disabled:cursor-not-allowed"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL BACKUP & RESTORE DATA KEUANGAN */}
      {/* =================================================================== */}
      {backupModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-end sm:items-center justify-center p-0 sm:p-4 no-print">
          <div className="bg-white w-full max-w-md rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-xl overflow-hidden max-h-[92dvh] flex flex-col">
            <div className="bg-slate-950 px-5 py-4 text-white flex items-center justify-between shrink-0">
              <div>
                <h3 className="font-display text-sm font-bold text-white">
                  Backup &amp; Restore Keuangan
                </h3>
                <p className="text-[11px] text-slate-400">
                  {effectiveWorkspace === 'all'
                    ? 'Cadangkan gabungan atau pulihkan akun keuangan spesifik'
                    : `Cadangkan atau pulihkan data ${getWorkspaceLabel(effectiveWorkspace)}`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBackupModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-white rounded-md cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto pb-safe">
              {isSuperuser && effectiveWorkspace === 'all' && (
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                  <span className="block text-[11px] font-semibold text-slate-700">
                    Akun Target untuk Restore Backup
                  </span>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(['akun_1', 'akun_2'] as const).map((wsId) => (
                      <button
                        key={wsId}
                        type="button"
                        onClick={() => setTargetMutationWorkspace(wsId)}
                        className={`py-1.5 px-2 text-xs font-semibold rounded-lg border cursor-pointer transition-colors ${
                          targetMutationWorkspace === wsId
                            ? wsId === 'akun_2'
                              ? 'bg-indigo-700 text-white border-indigo-700'
                              : 'bg-emerald-700 text-white border-emerald-700'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {getWorkspaceLabel(wsId)}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-2">
                <div className="text-xs font-semibold text-slate-900">
                  Unduh File Backup (.json)
                </div>
                <p className="text-[11px] text-slate-600">
                  Menyimpan seluruh rekening kas/bank, kategori, transaksi, dan riwayat perpindahan dana ke file JSON lokal.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    if (isFinExportLocked) {
                      onRequestFeatureUnlock?.('keuangan-ekspor');
                      return;
                    }
                    void downloadFinanceBackupJson(adminToken, effectiveWorkspace).then(() => {
                      recordClientActivity({
                        action: 'client_backup_downloaded',
                        category: 'backup_reset',
                        actionKind: 'export',
                        summary: `Mengunduh backup JSON Keuangan (${
                          effectiveWorkspace === 'all'
                            ? 'Semua Akun'
                            : getWorkspaceLabel(effectiveWorkspace)
                        }).`,
                        entityType: 'finance_backup',
                        entityLabel: effectiveWorkspace,
                        ...(effectiveWorkspace !== 'all'
                          ? { financeWorkspaceId: effectiveWorkspace }
                          : {}),
                      });
                    });
                  }}
                  className="px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download Backup Keuangan</span>
                </button>
              </div>

              <div className="p-4 rounded-xl border border-slate-200 space-y-2">
                <div className="text-xs font-semibold text-slate-900">
                  Pulihkan ke {getWorkspaceLabel(effectiveMutationWorkspace)}
                </div>
                <p className="text-[11px] text-slate-600">
                  Mengganti data keuangan pada {getWorkspaceLabel(effectiveMutationWorkspace)} dengan isi file backup JSON sebelumnya.
                </p>
                <input
                  ref={restoreInputRef}
                  type="file"
                  accept="application/json,.json"
                  onChange={handleRestoreFileChange}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={restoring}
                  onClick={() => restoreInputRef.current?.click()}
                  className="px-3.5 py-2 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>{restoring ? 'Memulihkan...' : 'Pilih File Backup (.json)'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};
