import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { sanitizeProofPhotoDataUrl } from '../utils/imageCompression';
import {
  ActivationDiscountType,
  ActivationPaymentMethod,
  ActivationPriceQuote,
  ActivationPricingPlan,
  ActivationPromo,
  ActivationPurchaseOrder,
  ActivePeriodWarningSettings,
  ActivityLogActionKind,
  ActivityLogAppMode,
  ActivityLogCategory,
  ActivityLogDeviceType,
  ActivityLogEntry,
  ActivityLogFilter,
  ActivityLogListResponse,
  ActivityLogSeverity,
  AppAppearanceSettings,
  AppSettings,
  AttendanceRecord,
  AttendanceStatus,
  calculateActivationPriceQuote,
  CompanyBranch,
  CompanyProfile,
  DatabaseAutoInitResult,
  DatabaseConnectionConfig,
  DatabaseConnectionTestResult,
  DatabaseSchemaStatusResponse,
  DatabaseTableStatus,
  DEFAULT_ACTIVATION_PRICING_PLANS,
  DEFAULT_DEVELOPER_CONTACT_CONFIG,
  DeveloperContactConfig,
  Employee,
  EmployeeSalaryProfile,
  FeatureAccessSnapshot,
  FeatureUnlockGrant,
  FeatureVoucher,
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
  FinanceWorkspaceConfig,
  FinanceWorkspaceId,
  FinanceWorkspaceSummary,
  formatIdrCurrency,
  formatVoucherDurationLabel,
  LateSettlement,
  LateSettlementMethod,
  LOCKABLE_FEATURES,
  LockableFeatureKey,
  MatrixColorSettings,
  normalizeActivePeriodWarningSettings,
  normalizeAppAppearanceSettings,
  normalizeBpjsMode,
  normalizeDeveloperContactConfig,
  normalizeFinanceWorkspaces,
  normalizeMatrixColors,
  packNotesWithShift,
  packPayrollProfileNotes,
  PayrollAdjustment,
  PayrollAdjustmentType,
  PayrollDatabaseState,
  PayrollMonthlyStatus,
  PayrollRecordStatus,
  PayrollSettings,
  ResetDataMode,
  ResetDataResult,
  SalaryRaiseMethod,
  SalaryRaiseRecord,
  sanitizeFixedDeductions,
  ShiftConfig,
  SuperuserFeatureControlSnapshot,
  SupabaseSyncResult,
  SupabaseTestResult,
  TrackedActivationOrderItem,
  unpackPayrollProfileNotes,
  unpackShiftFromNotes,
  VoucherDurationUnit,
  WarningLetter,
  WarningLetterLevel,
} from '../types';
import { FIREBASE_APPLET_META, testCustomFirebaseConnection } from './firebaseClient';
import {
  detectClientAuditMeta,
  getAttendanceAdminToken,
  getClientAuditLocation,
  getFinanceAdminToken,
  HttpApiError,
} from './apiClient';
import { notifyScopeRefresh } from './realtimeService';

export interface ClientAppDatabaseState {
  employees: Employee[];
  attendanceRecords: AttendanceRecord[];
  lateSettlements: LateSettlement[];
  warningLetters: WarningLetter[];
  settings: AppSettings;
}

interface SecurityConfigStore {
  adminPinSha256: string; // PIN Keuangan Akun 1
  adminPin2Sha256: string; // PIN Keuangan Akun 2
  attendancePinSha256: string; // PIN Absensi
  databasePinSha256?: string;
  updatedAt: string;
}

interface SessionStoreMap {
  attendanceAdmin: Record<string, number>;
  admin: Record<string, number>; // Finance admin
  payroll: Record<string, number>;
  database: Record<string, number>;
}

const DEFAULT_ADMIN_PIN_SHA256 =
  '8d969eef6ecad3c29a3a629280e686cf0c3f5d5a86aff3ca12020c923adc6c92'; // 123456
const DEFAULT_FINANCE_2_PIN_SHA256 =
  '481f6cc0511143ccdd7e2d1b1b94faf0a700a8b49cd13922a70b5ae28acaa8c5'; // 654321
const LEGACY_INVALID_FINANCE_2_PIN_SHA256 =
  'c88e9c67041a74e0357befdff93f87dde090421464db228f1be7b1b32227f3e4';
const DEFAULT_ATTENDANCE_PIN_SHA256 =
  '03ac674216f3e15c761ee1a5e255f067953623c8b388b4459e13f978d7c846f4'; // 1234
const SUPERUSER_PIN_SHA256 =
  'b9196683c40dd7cecb4dfc8ffc9ed64d4bc192f126d9d771706e791726582b26';
const SESSION_TTL_MS = 2 * 60 * 60 * 1000;

const DEFAULT_SUPABASE_PROJECT_NAME = 'Absensi';
const DEFAULT_SUPABASE_PROJECT_ID = 'jeewhluiufosnourqvje';
const DEFAULT_SUPABASE_URL = 'https://jeewhluiufosnourqvje.supabase.co';
const DEFAULT_SUPABASE_PUBLISHABLE_KEY =
  'sb_publishable_y7OmGDoZSCuffUn6uJIwZQ_xXszVLT7';

const LS_ATTENDANCE_KEY = 'karyapresensi_client_db_v1';
const LS_PAYROLL_KEY = 'karyapresensi_client_payroll_v1';
const LS_FINANCE_KEY = 'karyapresensi_client_finance_v1';
const LS_FINANCE_2_KEY = 'karyapresensi_client_finance_2_v1';
const LS_ACTIVITY_LOGS_KEY = 'karyapresensi_client_activity_v1';
const LS_ACTIVITY_CLEARED_BEFORE_KEY = 'karyapresensi_client_activity_cleared_before_v1';
const LS_SECURITY_KEY = 'karyapresensi_client_security_v1';
const LS_DBCFG_KEY = 'karyapresensi_client_dbcfg_v1';
const LS_SESSIONS_KEY = 'karyapresensi_client_sessions_v1';

const memoryStorageFallback = new Map<string, string>();

function readStorageItem(key: string): string | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage.getItem(key);
    }
  } catch {
    // ignore storage access failure
  }
  return memoryStorageFallback.get(key) ?? null;
}

function writeStorageItem(key: string, value: string): void {
  memoryStorageFallback.set(key, value);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(key, value);
    }
  } catch (err) {
    // Attempt recovery when localStorage quota is hit by shrinking the bloated activity log cache
    if (typeof window !== 'undefined' && window.localStorage && key !== LS_ACTIVITY_LOGS_KEY) {
      try {
        const rawLogs = window.localStorage.getItem(LS_ACTIVITY_LOGS_KEY);
        if (rawLogs) {
          const parsedLogs = JSON.parse(rawLogs);
          if (Array.isArray(parsedLogs) && parsedLogs.length > 150) {
            window.localStorage.setItem(LS_ACTIVITY_LOGS_KEY, JSON.stringify(parsedLogs.slice(0, 150)));
          } else if (rawLogs.length > 200_000) {
            window.localStorage.removeItem(LS_ACTIVITY_LOGS_KEY);
          }
        }
        window.localStorage.setItem(key, value);
        return;
      } catch {
        // fall through to warning
      }
    }
    console.warn(`[Storage] Gagal menyimpan ${key} ke localStorage:`, err);
  }
}

function sha256PureJs(ascii: string): string {
  const bytes = new TextEncoder().encode(ascii);
  const words: number[] = [];
  for (let i = 0; i < bytes.length; i++) {
    words[i >> 2] = (words[i >> 2] || 0) | (bytes[i] << (24 - (i % 4) * 8));
  }
  const bitLen = bytes.length * 8;
  words[bitLen >> 5] = (words[bitLen >> 5] || 0) | (0x80 << (24 - (bitLen % 32)));
  const totalWords = (((bitLen + 64) >> 9) + 1) << 4;
  while (words.length < totalWords) words.push(0);
  words[totalWords - 2] = Math.floor(bitLen / 0x100000000);
  words[totalWords - 1] = bitLen >>> 0;

  const k = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  const h = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ];
  const rrot = (val: number, n: number) => (val >>> n) | (val << (32 - n));

  const w = new Array<number>(64);
  for (let i = 0; i < words.length; i += 16) {
    let [a, b, c, d, e, f, g, hh] = h;
    for (let j = 0; j < 64; j++) {
      if (j < 16) {
        w[j] = words[i + j] || 0;
      } else {
        const s0 = rrot(w[j - 15], 7) ^ rrot(w[j - 15], 18) ^ (w[j - 15] >>> 3);
        const s1 = rrot(w[j - 2], 17) ^ rrot(w[j - 2], 19) ^ (w[j - 2] >>> 10);
        w[j] = (w[j - 16] + s0 + w[j - 7] + s1) | 0;
      }
      const S1 = rrot(e, 6) ^ rrot(e, 11) ^ rrot(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (hh + S1 + ch + k[j] + w[j]) | 0;
      const S0 = rrot(a, 2) ^ rrot(a, 13) ^ rrot(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) | 0;
      hh = g;
      g = f;
      f = e;
      e = (d + temp1) | 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) | 0;
    }
    h[0] = (h[0] + a) | 0;
    h[1] = (h[1] + b) | 0;
    h[2] = (h[2] + c) | 0;
    h[3] = (h[3] + d) | 0;
    h[4] = (h[4] + e) | 0;
    h[5] = (h[5] + f) | 0;
    h[6] = (h[6] + g) | 0;
    h[7] = (h[7] + hh) | 0;
  }

  return h.map((val) => (val >>> 0).toString(16).padStart(8, '0')).join('');
}

async function sha256Hex(raw: string): Promise<string> {
  const normalized = String(raw || '').trim();
  try {
    if (typeof globalThis.crypto?.subtle?.digest === 'function') {
      const encoded = new TextEncoder().encode(normalized);
      const digest = await globalThis.crypto.subtle.digest('SHA-256', encoded);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // fallback to pure JS sha256
  }
  return sha256PureJs(normalized);
}

function generateClientToken(prefix: string): string {
  const rand =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 14)}`;
  return `${prefix}_${rand}`;
}

function formatDateLocal(dt: Date): string {
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function normalizeResignDateStrClient(val: unknown): string {
  const s = typeof val === 'string' ? val.trim().slice(0, 10) : '';
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}

function normalizeResignReasonStrClient(val: unknown): string {
  return typeof val === 'string' ? val.trim().slice(0, 200) : '';
}

function buildEmployeeResignMetaClient(
  employees: Employee[]
): Record<string, { resignedAt?: string; resignReason?: string }> {
  const map: Record<string, { resignedAt?: string; resignReason?: string }> = {};
  for (const emp of employees) {
    if (emp.active) continue;
    const resignedAt = normalizeResignDateStrClient(emp.resignedAt);
    const resignReason = normalizeResignReasonStrClient(emp.resignReason);
    if (resignedAt || resignReason) {
      map[emp.id] = {
        ...(resignedAt ? { resignedAt } : {}),
        ...(resignReason ? { resignReason } : {}),
      };
    }
  }
  return map;
}

function buildEmployeeTrainingMetaClient(
  employees: Employee[]
): Record<string, { isTraining?: boolean; trainingEndDate?: string }> {
  const map: Record<string, { isTraining?: boolean; trainingEndDate?: string }> = {};
  for (const emp of employees) {
    if (!emp.isTraining) continue;
    const trainingEndDate = normalizeResignDateStrClient(emp.trainingEndDate);
    map[emp.id] = {
      isTraining: true,
      ...(trainingEndDate ? { trainingEndDate } : {}),
    };
  }
  return map;
}

function extractEmployeeResignMetaFromSettingsRowClient(
  row: Record<string, unknown> | undefined
): Record<string, { resignedAt?: string; resignReason?: string }> {
  const rawCp =
    row?.company_profile && typeof row.company_profile === 'object'
      ? (row.company_profile as Record<string, unknown>)
      : undefined;
  const rawMeta =
    rawCp && rawCp._employeeResignMeta && typeof rawCp._employeeResignMeta === 'object'
      ? (rawCp._employeeResignMeta as Record<string, unknown>)
      : undefined;
  const out: Record<string, { resignedAt?: string; resignReason?: string }> = {};
  if (!rawMeta) return out;
  for (const [empId, val] of Object.entries(rawMeta)) {
    if (!val || typeof val !== 'object') continue;
    const obj = val as Record<string, unknown>;
    const resignedAt = normalizeResignDateStrClient(obj.resignedAt);
    const resignReason = normalizeResignReasonStrClient(obj.resignReason);
    if (resignedAt || resignReason) {
      out[empId] = {
        ...(resignedAt ? { resignedAt } : {}),
        ...(resignReason ? { resignReason } : {}),
      };
    }
  }
  return out;
}

function extractEmployeeTrainingMetaFromSettingsRowClient(
  row: Record<string, unknown> | undefined
): Record<string, { isTraining?: boolean; trainingEndDate?: string }> {
  const rawCp =
    row?.company_profile && typeof row.company_profile === 'object'
      ? (row.company_profile as Record<string, unknown>)
      : undefined;
  const rawMeta =
    rawCp && rawCp._employeeTrainingMeta && typeof rawCp._employeeTrainingMeta === 'object'
      ? (rawCp._employeeTrainingMeta as Record<string, unknown>)
      : undefined;
  const out: Record<string, { isTraining?: boolean; trainingEndDate?: string }> = {};
  if (!rawMeta) return out;
  for (const [empId, val] of Object.entries(rawMeta)) {
    if (!val || typeof val !== 'object') continue;
    const obj = val as Record<string, unknown>;
    const isTraining = Boolean(obj.isTraining);
    const trainingEndDate = normalizeResignDateStrClient(obj.trainingEndDate);
    if (isTraining) {
      out[empId] = {
        isTraining: true,
        ...(trainingEndDate ? { trainingEndDate } : {}),
      };
    }
  }
  return out;
}

function mapSupabaseEmployeeRowClient(
  e: Record<string, unknown>,
  resignMetaMap: Record<string, { resignedAt?: string; resignReason?: string }>,
  trainingMetaMap?: Record<string, { isTraining?: boolean; trainingEndDate?: string }>
): Employee {
  const id = String(e.id);
  const active = Boolean(e.active);
  const meta = resignMetaMap[id];
  const resignedAt = !active
    ? normalizeResignDateStrClient(e.resigned_at) || normalizeResignDateStrClient(meta?.resignedAt)
    : '';
  const resignReason = !active
    ? normalizeResignReasonStrClient(e.resign_reason) ||
      normalizeResignReasonStrClient(meta?.resignReason)
    : '';
  const tMeta = trainingMetaMap?.[id];
  const isTraining = e.is_training !== undefined ? Boolean(e.is_training) : Boolean(tMeta?.isTraining);
  const trainingEndDate = isTraining
    ? normalizeResignDateStrClient(e.training_end_date) ||
      normalizeResignDateStrClient(tMeta?.trainingEndDate)
    : '';
  return {
    id,
    employeeCode: String(e.employee_code || ''),
    name: String(e.name || ''),
    department: String(e.department || 'Operasional'),
    position: String(e.position || 'Staf'),
    shiftName: String(e.shift_name || 'Reguler'),
    shiftStart: String(e.shift_start || '08:00'),
    shiftEnd: String(e.shift_end || '17:00'),
    offDays: Array.isArray(e.off_days) ? (e.off_days as number[]) : [],
    customOffDates: Array.isArray(e.custom_off_dates)
      ? (e.custom_off_dates as string[])
      : [],
    active,
    ...(resignedAt ? { resignedAt } : {}),
    ...(resignReason ? { resignReason } : {}),
    ...(isTraining ? { isTraining: true } : {}),
    ...(trainingEndDate ? { trainingEndDate } : {}),
    createdAt: String(e.created_at || new Date().toISOString()),
    updatedAt: String(e.updated_at || new Date().toISOString()),
  };
}

function buildDefaultCompanyProfile(): CompanyProfile {
  return {
    legalName: 'PT KaryaPresensi Nusantara',
    industry: 'Distribusi, Ritel & Logistik Terpadu',
    taxId: '01.234.567.8-012.000',
    nib: '9120304050607',
    sipa: '',
    establishedYear: '2018',
    phone: '(021) 555-0192',
    email: 'hrd@karyapresensi.co.id',
    website: 'https://karyapresensi.co.id',
    address: 'Jl. Jenderal Sudirman Kav. 52–53, SCBD, Kebayoran Baru',
    city: 'Jakarta Selatan, DKI Jakarta',
    postalCode: '12190',
    directorName: 'Hendra Kusuma, S.E., M.M.',
    hrManagerName: 'Ratna Dewi Anggraini, S.Psi.',
    hrManagerTitle: 'Manajer Sumber Daya Manusia',
    workDaysSummary: 'Senin – Minggu (Sistem Shift & Libur Bergilir)',
    vision:
      'Menjadi perusahaan distribusi dan layanan operasional terdepan yang mengutamakan kedisiplinan kerja, keandalan rantai pasok, dan kesejahteraan sumber daya manusia.',
    mission:
      'Membangun budaya kerja yang akurat dan transparan, memberdayakan tim lintas divisi dengan standar operasional modern, serta menjaga kualitas pelayanan terbaik bagi seluruh mitra.',
    logoDataUrl: '',
    branches: [
      {
        id: 'branch_pusat',
        name: 'Kantor Pusat & Manajemen HRD',
        city: 'Jakarta Selatan',
        address: 'Jl. Jenderal Sudirman Kav. 52–53, SCBD, Kebayoran Baru',
        phone: '(021) 555-0192',
        isHeadquarters: true,
      },
      {
        id: 'branch_gudang_bekasi',
        name: 'Pusat Gudang & Logistik Timur',
        city: 'Bekasi',
        address: 'Kawasan Industri Jababeka Tahap II Blok C-14',
        phone: '(021) 8983-4410',
        isHeadquarters: false,
      },
    ],
  };
}

function buildDefaultSettings(): AppSettings {
  return {
    companyName: 'KARYAPRESENSI',
    companySubtitle: 'HRIS PERUSAHAAN',
    lateDeductionPerMinute: 1000,
    mealAllowancePerDay: 10000,
    shifts: [
      {
        id: 'shift_pagi',
        name: 'Shift Pagi',
        startTime: '07:30',
        endTime: '16:30',
        lateToleranceMinutes: 10,
      },
      {
        id: 'shift_reguler',
        name: 'Reguler',
        startTime: '08:30',
        endTime: '17:30',
        lateToleranceMinutes: 15,
      },
      {
        id: 'shift_siang',
        name: 'Shift Siang',
        startTime: '11:00',
        endTime: '20:00',
        lateToleranceMinutes: 10,
      },
      {
        id: 'shift_malam',
        name: 'Shift Malam',
        startTime: '22:00',
        endTime: '06:00',
        lateToleranceMinutes: 10,
      },
    ],
    companyProfile: buildDefaultCompanyProfile(),
    matrixColors: normalizeMatrixColors(),
    activePeriodWarning: normalizeActivePeriodWarningSettings(),
    appearance: normalizeAppAppearanceSettings(),
  };
}

function normalizeCompanyProfile(
  rawProfile: Partial<CompanyProfile> | undefined
): CompanyProfile {
  const def = buildDefaultCompanyProfile();
  if (!rawProfile || typeof rawProfile !== 'object') return def;
  const rawLogo = typeof rawProfile.logoDataUrl === 'string' ? rawProfile.logoDataUrl : '';
  const safeLogo =
    rawLogo === '' || (rawLogo.startsWith('data:image/') && rawLogo.length <= 750000)
      ? rawLogo
      : def.logoDataUrl;
  const branches: CompanyBranch[] = Array.isArray(rawProfile.branches)
    ? rawProfile.branches
        .slice(0, 30)
        .map((b, idx) => ({
          id: String(b.id || `branch_${idx + 1}`).slice(0, 50),
          name: String(b.name || 'Cabang').trim().slice(0, 80),
          city: String(b.city || '').trim().slice(0, 60),
          address: String(b.address || '').trim().slice(0, 200),
          phone: String(b.phone || '').trim().slice(0, 40),
          isHeadquarters: Boolean(b.isHeadquarters),
        }))
        .filter((b) => b.name.length > 0)
    : def.branches;

  const pickStr = (val: unknown, fallback: string, maxLen: number) =>
    val !== undefined && val !== null ? String(val).trim().slice(0, maxLen) : fallback;

  return {
    legalName: pickStr(rawProfile.legalName, def.legalName, 100),
    industry: pickStr(rawProfile.industry, def.industry, 100),
    taxId: pickStr(rawProfile.taxId, def.taxId, 40),
    nib: pickStr(rawProfile.nib, def.nib, 40),
    sipa: pickStr(rawProfile.sipa, def.sipa, 60),
    establishedYear: pickStr(rawProfile.establishedYear, def.establishedYear, 10),
    phone: pickStr(rawProfile.phone, def.phone, 40),
    email: pickStr(rawProfile.email, def.email, 80),
    website: pickStr(rawProfile.website, def.website, 100),
    address: pickStr(rawProfile.address, def.address, 250),
    city: pickStr(rawProfile.city, def.city, 80),
    postalCode: pickStr(rawProfile.postalCode, def.postalCode, 15),
    directorName: pickStr(rawProfile.directorName, def.directorName, 80),
    hrManagerName: pickStr(rawProfile.hrManagerName, def.hrManagerName, 80),
    hrManagerTitle: pickStr(rawProfile.hrManagerTitle, def.hrManagerTitle, 80),
    workDaysSummary: pickStr(rawProfile.workDaysSummary, def.workDaysSummary, 100),
    vision: pickStr(rawProfile.vision, def.vision, 500),
    mission: pickStr(rawProfile.mission, def.mission, 800),
    logoDataUrl: safeLogo,
    branches,
  };
}

function normalizeSettings(rawSettings: Partial<AppSettings> | undefined): AppSettings {
  const defaults = buildDefaultSettings();
  if (!rawSettings || typeof rawSettings !== 'object') return defaults;
  const normalizeDailyMembers = (
    rawMap: unknown
  ): Record<string, string[]> | undefined => {
    if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) return undefined;
    const out: Record<string, string[]> = {};
    let hasKeys = false;
    for (const [k, v] of Object.entries(rawMap as Record<string, unknown>)) {
      if (!/^[0-6]$/.test(k) || !Array.isArray(v)) continue;
      out[k] = Array.from(
        new Set(v.map((id) => String(id || '').trim()).filter(Boolean))
      ).slice(0, 500);
      hasKeys = true;
    }
    return hasKeys ? out : undefined;
  };

  const shifts: ShiftConfig[] =
    Array.isArray(rawSettings.shifts) && rawSettings.shifts.length > 0
      ? rawSettings.shifts.map((s, idx) => {
          const dailyMemberIds = normalizeDailyMembers(s.dailyMemberIds);
          return {
            id: String(s.id || `shift_${idx + 1}`),
            name: String(s.name || `Shift ${idx + 1}`).trim().slice(0, 40),
            startTime: String(s.startTime || '08:00'),
            endTime: String(s.endTime || '17:00'),
            lateToleranceMinutes: Math.max(0, Math.min(120, Number(s.lateToleranceMinutes ?? 10))),
            ...(dailyMemberIds ? { dailyMemberIds } : {}),
          };
        })
      : defaults.shifts;

  const embeddedColors =
    rawSettings.companyProfile &&
    typeof rawSettings.companyProfile === 'object' &&
    '_matrixColors' in (rawSettings.companyProfile as unknown as Record<string, unknown>)
      ? ((rawSettings.companyProfile as unknown as Record<string, unknown>)._matrixColors as Partial<MatrixColorSettings>)
      : undefined;

  const embeddedMealAllowance =
    rawSettings.companyProfile &&
    typeof rawSettings.companyProfile === 'object' &&
    '_mealAllowancePerDay' in (rawSettings.companyProfile as unknown as Record<string, unknown>)
      ? Number((rawSettings.companyProfile as unknown as Record<string, unknown>)._mealAllowancePerDay)
      : undefined;

  const embeddedWorkspaces =
    rawSettings.companyProfile &&
    typeof rawSettings.companyProfile === 'object' &&
    '_financeWorkspaces' in (rawSettings.companyProfile as unknown as Record<string, unknown>)
      ? ((rawSettings.companyProfile as unknown as Record<string, unknown>)._financeWorkspaces as Partial<FinanceWorkspaceConfig>[])
      : undefined;

  const embeddedActivePeriodWarning =
    rawSettings.companyProfile &&
    typeof rawSettings.companyProfile === 'object' &&
    '_activePeriodWarning' in (rawSettings.companyProfile as unknown as Record<string, unknown>)
      ? ((rawSettings.companyProfile as unknown as Record<string, unknown>)
          ._activePeriodWarning as Partial<ActivePeriodWarningSettings>)
      : undefined;

  const embeddedAppearance =
    rawSettings.companyProfile &&
    typeof rawSettings.companyProfile === 'object' &&
    '_appearance' in (rawSettings.companyProfile as unknown as Record<string, unknown>)
      ? ((rawSettings.companyProfile as unknown as Record<string, unknown>)
          ._appearance as Partial<AppAppearanceSettings>)
      : undefined;

  return {
    companyName:
      String(rawSettings.companyName || defaults.companyName).trim().slice(0, 60) ||
      defaults.companyName,
    companySubtitle:
      String(rawSettings.companySubtitle || defaults.companySubtitle).trim().slice(0, 60) ||
      defaults.companySubtitle,
    lateDeductionPerMinute: Math.max(
      0,
      Math.min(1000000, Number(rawSettings.lateDeductionPerMinute ?? defaults.lateDeductionPerMinute))
    ),
    mealAllowancePerDay: Math.max(
      0,
      Math.min(10000000, Math.round(Number(rawSettings.mealAllowancePerDay ?? embeddedMealAllowance ?? defaults.mealAllowancePerDay)))
    ),
    shifts,
    companyProfile: normalizeCompanyProfile(rawSettings.companyProfile),
    matrixColors: normalizeMatrixColors(rawSettings.matrixColors || embeddedColors),
    financeWorkspaces: normalizeFinanceWorkspaces(rawSettings.financeWorkspaces || embeddedWorkspaces),
    activePeriodWarning: normalizeActivePeriodWarningSettings(
      rawSettings.activePeriodWarning || embeddedActivePeriodWarning
    ),
    appearance: normalizeAppAppearanceSettings(rawSettings.appearance || embeddedAppearance),
  };
}

function buildSeedDatabase(): ClientAppDatabaseState {
  const now = new Date();
  const nowIso = now.toISOString();
  const employees: Employee[] = [
    {
      id: 'emp_rina_putri',
      employeeCode: 'KRY-101',
      name: 'Rina Putri Maharani',
      department: 'Layanan Pelanggan',
      position: 'Koordinator CS',
      shiftName: 'Shift Pagi',
      shiftStart: '08:00',
      shiftEnd: '17:00',
      offDays: [1],
      customOffDates: [],
      active: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'emp_dimas_pratama',
      employeeCode: 'KRY-102',
      name: 'Dimas Pratama',
      department: 'Gudang & Logistik',
      position: 'Supervisor Inventaris',
      shiftName: 'Shift Pagi',
      shiftStart: '07:30',
      shiftEnd: '16:30',
      offDays: [2],
      customOffDates: [],
      active: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'emp_sari_wijaya',
      employeeCode: 'KRY-103',
      name: 'Sari Wijaya Kusuma',
      department: 'Operasional Toko',
      position: 'Kepala Kasir',
      shiftName: 'Shift Siang',
      shiftStart: '11:00',
      shiftEnd: '20:00',
      offDays: [3],
      customOffDates: [],
      active: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'emp_bagus_santoso',
      employeeCode: 'KRY-104',
      name: 'Bagus Santoso',
      department: 'Teknologi Informasi',
      position: 'Teknisi Jaringan',
      shiftName: 'Shift Pagi',
      shiftStart: '08:30',
      shiftEnd: '17:30',
      offDays: [4],
      customOffDates: [],
      active: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'emp_nadia_rahman',
      employeeCode: 'KRY-105',
      name: 'Nadia Rahman',
      department: 'Pemasaran',
      position: 'Spesialis Konten',
      shiftName: 'Reguler',
      shiftStart: '09:00',
      shiftEnd: '18:00',
      offDays: [5],
      customOffDates: [],
      active: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'emp_hendra_wijaya',
      employeeCode: 'KRY-106',
      name: 'Hendra Wijaya',
      department: 'Gudang & Logistik',
      position: 'Staf Pengiriman',
      shiftName: 'Shift Pagi',
      shiftStart: '07:30',
      shiftEnd: '16:30',
      offDays: [6],
      customOffDates: [],
      active: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'emp_fajar_nugroho',
      employeeCode: 'KRY-107',
      name: 'Fajar Nugroho',
      department: 'Keuangan & Akuntansi',
      position: 'Staf Payroll',
      shiftName: 'Reguler',
      shiftStart: '08:30',
      shiftEnd: '17:30',
      offDays: [0, 6],
      customOffDates: [],
      active: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'emp_melati_kusuma',
      employeeCode: 'KRY-108',
      name: 'Melati Kusuma',
      department: 'Layanan Pelanggan',
      position: 'Staf Dukungan',
      shiftName: 'Shift Siang',
      shiftStart: '11:00',
      shiftEnd: '20:00',
      offDays: [0],
      customOffDates: [],
      active: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];

  const attendanceRecords: AttendanceRecord[] = [];
  let seq = 1;
  for (let offset = 6; offset >= 0; offset--) {
    const dt = new Date(now);
    dt.setDate(now.getDate() - offset);
    const dateStr = formatDateLocal(dt);
    const dow = dt.getDay();

    employees.forEach((emp, idx) => {
      const isOff = emp.offDays.includes(dow);
      if (offset === 0 && !isOff && idx >= 4) return;
      if (isOff) {
        attendanceRecords.push({
          id: `att_seed_${seq++}`,
          employeeId: emp.id,
          employeeName: emp.name,
          date: dateStr,
          status: 'libur',
          checkIn: '',
          checkOut: '',
          overtimeHours: 0,
          notes: 'Hari libur mingguan terjadwal',
          recordedBy: 'Admin HR',
          createdAt: nowIso,
          updatedAt: nowIso,
        });
        return;
      }
      const pattern = (offset + idx) % 11;
      if (pattern === 9) {
        attendanceRecords.push({
          id: `att_seed_${seq++}`,
          employeeId: emp.id,
          employeeName: emp.name,
          date: dateStr,
          status: 'izin',
          checkIn: '',
          checkOut: '',
          overtimeHours: 0,
          notes: 'Izin keperluan keluarga (input admin)',
          recordedBy: 'Admin HR',
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      } else if (pattern === 10) {
        attendanceRecords.push({
          id: `att_seed_${seq++}`,
          employeeId: emp.id,
          employeeName: emp.name,
          date: dateStr,
          status: 'sakit',
          checkIn: '',
          checkOut: '',
          overtimeHours: 0,
          notes: 'Surat keterangan istirahat 1 hari',
          recordedBy: 'Admin HR',
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      } else if (pattern === 4 || (offset === 0 && idx === 1)) {
        const [sh, sm] = emp.shiftStart.split(':').map(Number);
        const lateMin = sm + 18;
        const lh = sh + Math.floor(lateMin / 60);
        const lm = lateMin % 60;
        const lateCheckIn = `${String(lh).padStart(2, '0')}:${String(lm).padStart(2, '0')}`;
        attendanceRecords.push({
          id: `att_seed_${seq++}`,
          employeeId: emp.id,
          employeeName: emp.name,
          date: dateStr,
          status: 'terlambat',
          checkIn: lateCheckIn,
          checkOut: offset === 0 ? '' : emp.shiftEnd,
          overtimeHours: 0,
          notes: 'Terlambat masuk shift pagi',
          recordedBy: 'Admin HR',
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      } else {
        const otHours = pattern === 2 && offset > 0 ? 2 : 0;
        const [eh, em] = emp.shiftEnd.split(':').map(Number);
        const outHour = eh + otHours;
        attendanceRecords.push({
          id: `att_seed_${seq++}`,
          employeeId: emp.id,
          employeeName: emp.name,
          date: dateStr,
          status: 'hadir',
          checkIn: emp.shiftStart,
          checkOut:
            offset === 0
              ? ''
              : `${String(outHour).padStart(2, '0')}:${String(em).padStart(2, '0')}`,
          overtimeHours: otHours,
          notes:
            otHours > 0
              ? `Lembur manual ${otHours} jam (tutup buku/inventaris)`
              : 'Hadir sesuai jadwal shift',
          recordedBy: 'Admin HR',
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      }
    });
  }

  return {
    employees,
    attendanceRecords,
    lateSettlements: [],
    warningLetters: [],
    settings: buildDefaultSettings(),
  };
}

function buildDefaultPayrollSettings(): PayrollSettings {
  return {
    defaultOvertimeHourlyRate: 25000,
    defaultAlphaDeductionPerDay: 150000,
    defaultIzinDeductionPerDay: 0,
    autoDeductRemainingLate: true,
    bpjsKesehatanPct: 1,
    bpjsKetenagakerjaanPct: 2,
    paydayDayOfMonth: 25,
  };
}

function normalizePayrollSettings(
  raw: Partial<PayrollSettings> | undefined
): PayrollSettings {
  const def = buildDefaultPayrollSettings();
  if (!raw || typeof raw !== 'object') return def;
  return {
    defaultOvertimeHourlyRate: Math.max(
      0,
      Math.min(10000000, Math.round(Number(raw.defaultOvertimeHourlyRate ?? def.defaultOvertimeHourlyRate)))
    ),
    defaultAlphaDeductionPerDay: Math.max(
      0,
      Math.min(10000000, Math.round(Number(raw.defaultAlphaDeductionPerDay ?? def.defaultAlphaDeductionPerDay)))
    ),
    defaultIzinDeductionPerDay: Math.max(
      0,
      Math.min(10000000, Math.round(Number(raw.defaultIzinDeductionPerDay ?? def.defaultIzinDeductionPerDay)))
    ),
    autoDeductRemainingLate:
      raw.autoDeductRemainingLate !== undefined
        ? Boolean(raw.autoDeductRemainingLate)
        : def.autoDeductRemainingLate,
    bpjsKesehatanPct: Math.max(
      0,
      Math.min(20, Number(raw.bpjsKesehatanPct ?? def.bpjsKesehatanPct))
    ),
    bpjsKetenagakerjaanPct: Math.max(
      0,
      Math.min(20, Number(raw.bpjsKetenagakerjaanPct ?? def.bpjsKetenagakerjaanPct))
    ),
    paydayDayOfMonth: Math.max(
      1,
      Math.min(31, Math.round(Number(raw.paydayDayOfMonth ?? def.paydayDayOfMonth)))
    ),
  };
}

function buildInitialPayrollDb(employees: Employee[]): PayrollDatabaseState {
  const nowIso = new Date().toISOString();
  const profiles: EmployeeSalaryProfile[] = employees.map((emp, idx) => {
    const posLower = emp.position.toLowerCase();
    let base = 4400000;
    let posAllowance = 450000;
    if (
      posLower.includes('supervisor') ||
      posLower.includes('koordinator') ||
      posLower.includes('kepala')
    ) {
      base = 5600000;
      posAllowance = 950000;
    } else if (
      posLower.includes('teknisi') ||
      posLower.includes('payroll') ||
      posLower.includes('spesialis')
    ) {
      base = 4900000;
      posAllowance = 650000;
    }
    const banks = ['BCA', 'Mandiri', 'BNI', 'BRI'];
    const variedPaydays = [25, 28, 1, 5, 15, 25, 28, 1];
    return {
      employeeId: emp.id,
      baseSalary: base,
      positionAllowance: posAllowance,
      transportMealAllowance: 650000,
      otherAllowance: idx % 2 === 0 ? 250000 : 0,
      overtimeHourlyRate: 25000,
      paydayDay: variedPaydays[idx % variedPaydays.length],
      paymentMethod: 'transfer',
      bankName: banks[idx % banks.length],
      bankAccountNumber: `1080${String(421000 + idx * 137)}`,
      bankAccountHolder: emp.name,
      notes: 'Struktur gaji standar perusahaan',
      updatedAt: nowIso,
    };
  });

  return {
    settings: buildDefaultPayrollSettings(),
    profiles,
    adjustments: [],
    salaryRaises: [],
    statuses: [],
  };
}

function formatFinanceAccountDisplay(acc: FinanceAccount): string {
  if (acc.kind === 'cash') return acc.name;
  const parts = [
    acc.bankName,
    acc.accountNumber && acc.accountNumber !== '-' ? acc.accountNumber : '',
  ]
    .filter(Boolean)
    .join(' ');
  return parts ? `${acc.name} (${parts})` : acc.name;
}

function buildDefaultFinanceAccounts(nowIso: string): FinanceAccount[] {
  return [
    {
      id: 'acc_cash_main',
      name: 'Kas Tunai Utama',
      kind: 'cash',
      bankName: 'Kas Tunai',
      accountNumber: '-',
      holderName: 'Kasir Operasional',
      openingBalance: 0,
      createdAt: nowIso,
    },
    {
      id: 'acc_bank_bca',
      name: 'BCA Corporate',
      kind: 'rekening',
      bankName: 'BCA',
      accountNumber: '001-889-2100',
      holderName: 'PT KaryaPresensi',
      openingBalance: 0,
      createdAt: nowIso,
    },
    {
      id: 'acc_bank_bri',
      name: 'BRI Bisnis',
      kind: 'rekening',
      bankName: 'BRI',
      accountNumber: '0234-01-009821-30-5',
      holderName: 'PT KaryaPresensi',
      openingBalance: 0,
      createdAt: nowIso,
    },
    {
      id: 'acc_bank_mandiri',
      name: 'Mandiri Bisnis',
      kind: 'rekening',
      bankName: 'Mandiri',
      accountNumber: '124-000-9912',
      holderName: 'PT KaryaPresensi',
      openingBalance: 0,
      createdAt: nowIso,
    },
  ];
}

function normalizeFinanceDb(parsed: Partial<FinanceDatabaseState>): FinanceDatabaseState {
  const nowIso = new Date().toISOString();
  const accounts: FinanceAccount[] =
    Array.isArray(parsed.accounts) && parsed.accounts.length > 0
      ? parsed.accounts
      : buildDefaultFinanceAccounts(nowIso);
  const defaultCashAcc = accounts.find((a) => a.kind === 'cash') || accounts[0];
  const defaultBankAcc = accounts.find((a) => a.kind === 'rekening') || accounts[0];

  const transactions: FinanceTransaction[] = Array.isArray(parsed.transactions)
    ? parsed.transactions.map((tx) => {
        if (tx.accountId && accounts.some((a) => a.id === tx.accountId)) return tx;
        if (tx.method === 'cash') {
          return {
            ...tx,
            accountId: defaultCashAcc?.id,
            bankAccount: tx.bankAccount || defaultCashAcc?.name || 'Kas Tunai Utama',
          };
        }
        const label = String(tx.bankAccount || '').toLowerCase();
        const matchedAcc =
          accounts.find(
            (a) =>
              a.kind === 'rekening' &&
              (label.includes(a.bankName.toLowerCase()) || label.includes(a.name.toLowerCase()))
          ) || defaultBankAcc;
        return {
          ...tx,
          accountId: matchedAcc?.id,
          bankAccount:
            tx.bankAccount || (matchedAcc ? formatFinanceAccountDisplay(matchedAcc) : 'Transfer Bank'),
        };
      })
    : [];

  const obosEntries: FinanceObosEntry[] = Array.isArray(parsed.obosEntries)
    ? parsed.obosEntries
        .filter((o) => o && typeof o === 'object')
        .map((o) => ({
          id: String(o.id || `fobos_${Date.now()}`),
          ...(o.workspaceId ? { workspaceId: o.workspaceId } : {}),
          entryType:
            o.entryType === 'pinjaman' || o.entryType === 'cicilan'
              ? o.entryType
              : 'masuk',
          date: /^\d{4}-\d{2}-\d{2}$/.test(String(o.date || ''))
            ? String(o.date)
            : formatDateLocal(new Date()),
          title: String(o.title || 'Rekapan Obos').trim().slice(0, 150) || 'Rekapan Obos',
          amount: Math.max(0, Math.round(Number(o.amount || 0))),
          notes: String(o.notes || '').trim().slice(0, 300),
          ...(o.linkedTransactionId
            ? { linkedTransactionId: String(o.linkedTransactionId).trim() }
            : {}),
          recordedBy: String(o.recordedBy || 'Admin Mode').trim().slice(0, 100) || 'Admin Mode',
          createdAt: String(o.createdAt || nowIso),
          updatedAt: String(o.updatedAt || nowIso),
        }))
    : [];

  return {
    accounts,
    categories: Array.isArray(parsed.categories) ? parsed.categories : [],
    transactions,
    transfers: Array.isArray(parsed.transfers) ? parsed.transfers : [],
    obosEntries,
  };
}

function buildDefaultFinanceDb(): FinanceDatabaseState {
  const now = new Date();
  const nowIso = now.toISOString();
  const ym = formatDateLocal(now).slice(0, 7);
  const accounts = buildDefaultFinanceAccounts(nowIso);
  const categories: FinanceCategory[] = [
    {
      id: 'fcat_inc_cash',
      name: 'Penjualan Tunai & Kas Harian',
      type: 'pendapatan',
      description: 'Penerimaan penjualan tunai / kas harian operasional',
      createdAt: nowIso,
    },
    {
      id: 'fcat_inc_transfer',
      name: 'Penjualan Transfer & Invoice',
      type: 'pendapatan',
      description: 'Pembayaran invoice klien dan transfer rekening bank perusahaan',
      createdAt: nowIso,
    },
    {
      id: 'fcat_inc_other',
      name: 'Pendapatan Lain-lain',
      type: 'pendapatan',
      description: 'Pendapatan jasa tambahan, komisi, atau pengembalian dana',
      createdAt: nowIso,
    },
    {
      id: 'fcat_exp_gaji',
      name: 'Gaji & Tunjangan Karyawan',
      type: 'pengeluaran',
      description: 'Pembayaran gaji bulanan, lembur, tunjangan, dan bonus karyawan',
      createdAt: nowIso,
    },
    {
      id: 'fcat_exp_operasional',
      name: 'Operasional & ATK Kantor',
      type: 'pengeluaran',
      description: 'Kebutuhan alat tulis kantor, perlengkapan toko, dan operasional harian',
      createdAt: nowIso,
    },
    {
      id: 'fcat_exp_utilitas',
      name: 'Listrik, Air & Internet',
      type: 'pengeluaran',
      description: 'Tagihan listrik PLN, PDAM, telepon, dan jaringan internet kantor',
      createdAt: nowIso,
    },
    {
      id: 'fcat_exp_logistik',
      name: 'Logistik, BBM & Pengiriman',
      type: 'pengeluaran',
      description: 'Biaya pengiriman barang, ekspedisi, BBM kurir, dan tol',
      createdAt: nowIso,
    },
    {
      id: 'fcat_exp_stok',
      name: 'Pembelian Stok & Supplier',
      type: 'pengeluaran',
      description: 'Pengadaan barang dagang, bahan baku, dan pelunasan supplier',
      createdAt: nowIso,
    },
    {
      id: 'fcat_exp_pemeliharaan',
      name: 'Sewa & Pemeliharaan Aset',
      type: 'pengeluaran',
      description: 'Perawatan gedung, AC, kendaraan operasional, dan perangkat IT',
      createdAt: nowIso,
    },
    {
      id: 'fcat_exp_pajak',
      name: 'Pajak, Iuran & Legalitas',
      type: 'pengeluaran',
      description: 'Pembayaran pajak perusahaan, retribusi, dan biaya perizinan',
      createdAt: nowIso,
    },
  ];
  const transactions: FinanceTransaction[] = [
    {
      id: 'ftx_seed_1',
      date: `${ym}-02`,
      type: 'pendapatan',
      method: 'cash',
      categoryId: 'fcat_inc_cash',
      categoryName: 'Penjualan Tunai & Kas Harian',
      accountId: 'acc_cash_main',
      title: 'Setoran Penjualan Tunai Awal Bulan',
      counterparty: 'Kasir Operasional Toko',
      bankAccount: 'Kas Tunai Utama',
      referenceNo: 'KAS-001',
      amount: 14500000,
      notes: 'Rekap setoran penjualan tunai harian',
      recordedBy: 'Admin Mode',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'ftx_seed_2',
      date: `${ym}-05`,
      type: 'pendapatan',
      method: 'transfer',
      categoryId: 'fcat_inc_transfer',
      categoryName: 'Penjualan Transfer & Invoice',
      accountId: 'acc_bank_bca',
      title: 'Pelunasan Invoice Mitra Distribusi #INV-204',
      counterparty: 'CV Maju Bersama',
      bankAccount: 'BCA Corporate (BCA 001-889-2100)',
      referenceNo: 'INV-204',
      amount: 38750000,
      notes: 'Transfer masuk rekening BCA perusahaan',
      recordedBy: 'Admin Mode',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'ftx_seed_3',
      date: `${ym}-08`,
      type: 'pengeluaran',
      method: 'transfer',
      categoryId: 'fcat_exp_stok',
      categoryName: 'Pembelian Stok & Supplier',
      accountId: 'acc_bank_mandiri',
      title: 'Pelunasan Pengadaan Barang Gudang',
      counterparty: 'PT Sumber Makmur Logistik',
      bankAccount: 'Mandiri Bisnis (Mandiri 124-000-9912)',
      referenceNo: 'PO-118',
      amount: 18200000,
      notes: 'Pembelian stok batch bulanan',
      recordedBy: 'Admin Mode',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'ftx_seed_4',
      date: `${ym}-12`,
      type: 'pengeluaran',
      method: 'cash',
      categoryId: 'fcat_exp_logistik',
      categoryName: 'Logistik, BBM & Pengiriman',
      accountId: 'acc_cash_main',
      title: 'Biaya BBM & Parkir Armada Pengiriman',
      counterparty: 'Tim Kurir & Gudang',
      bankAccount: 'Kas Tunai Utama',
      referenceNo: 'BKK-019',
      amount: 1450000,
      notes: 'Struk BBM dan tol pengiriman area Jabodetabek',
      recordedBy: 'Admin Mode',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'ftx_seed_5',
      date: `${ym}-15`,
      type: 'pengeluaran',
      method: 'transfer',
      categoryId: 'fcat_exp_utilitas',
      categoryName: 'Listrik, Air & Internet',
      accountId: 'acc_bank_bca',
      title: 'Tagihan Listrik PLN, PDAM & Fiber Internet',
      counterparty: 'PLN & Telkom Indibiz',
      bankAccount: 'BCA Corporate (BCA 001-889-2100)',
      referenceNo: 'UTL-1126',
      amount: 3650000,
      notes: 'Pembayaran tagihan utilitas kantor pusat & gudang',
      recordedBy: 'Admin Mode',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'ftx_seed_6',
      date: formatDateLocal(now),
      type: 'pengeluaran',
      method: 'cash',
      categoryId: 'fcat_exp_operasional',
      categoryName: 'Operasional & ATK Kantor',
      accountId: 'acc_cash_main',
      title: 'Pembelian Kertas, Tinta Printer & Konsumsi Rapat',
      counterparty: 'Toko ATK Nusantara',
      bankAccount: 'Kas Tunai Utama',
      referenceNo: 'BKK-024',
      amount: 680000,
      notes: 'Pengisian ulang perlengkapan administrasi',
      recordedBy: 'Admin Mode',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];
  return { accounts, categories, transactions, transfers: [], obosEntries: [] };
}

function sanitizeClientSqlitePath(rawPath: unknown): string {
  const base = String(rawPath || 'karyapresensi.sqlite')
    .trim()
    .split(/[\\/]/)
    .pop() || 'karyapresensi.sqlite';
  const cleaned = base.replace(/[^a-zA-Z0-9_.-]/g, '').replace(/^\.+/, '').slice(0, 64);
  return cleaned || 'karyapresensi.sqlite';
}

function buildDefaultDatabaseConfig(): DatabaseConnectionConfig {
  return {
    engine: 'supabase',
    host: `db.${DEFAULT_SUPABASE_PROJECT_ID}.supabase.co`,
    port: 5432,
    databaseName: 'postgres',
    schemaName: 'public',
    tablePrefix: '',
    username: 'postgres',
    sslMode: 'require',
    sqliteFilePath: 'karyapresensi.sqlite',
    hasDatabasePassword: false,
    hasConnectionUri: false,
    autoCreateMissingTables: true,
    hasCustomDatabasePin: false,
    firestoreProjectId: FIREBASE_APPLET_META.projectId,
    firestoreDatabaseId: FIREBASE_APPLET_META.firestoreDatabaseId,
    firestoreApiKey: FIREBASE_APPLET_META.apiKey,
    firestoreAuthDomain: FIREBASE_APPLET_META.authDomain,
    firestoreAppId: FIREBASE_APPLET_META.appId,
    firestoreStorageBucket: FIREBASE_APPLET_META.storageBucket,
    firestoreMessagingSenderId: FIREBASE_APPLET_META.messagingSenderId,
    supabaseProjectName: DEFAULT_SUPABASE_PROJECT_NAME,
    supabaseProjectId: DEFAULT_SUPABASE_PROJECT_ID,
    supabaseUrl: DEFAULT_SUPABASE_URL,
    supabaseRestUrl: `${DEFAULT_SUPABASE_URL}/rest/v1/`,
    supabasePublishableKey: DEFAULT_SUPABASE_PUBLISHABLE_KEY,
    hasSupabaseSecretKey: false,
    hasSupabaseDbUrl: false,
    lastCheckedAt: null,
    lastAutoInitAt: null,
    updatedAt: new Date().toISOString(),
  };
}

function readDbConfig(): DatabaseConnectionConfig {
  const def = buildDefaultDatabaseConfig();
  const raw = readStorageItem(LS_DBCFG_KEY);
  if (!raw) {
    writeStorageItem(LS_DBCFG_KEY, JSON.stringify(def));
    return def;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<DatabaseConnectionConfig>;
    return {
      ...def,
      ...parsed,
      sqliteFilePath: sanitizeClientSqlitePath(parsed.sqliteFilePath || def.sqliteFilePath),
      supabaseUrl: (parsed.supabaseUrl || def.supabaseUrl || '').replace(/\/+$/, '').replace(/\/rest\/v1$/i, ''),
      supabaseRestUrl: `${(parsed.supabaseUrl || def.supabaseUrl || '').replace(/\/+$/, '').replace(/\/rest\/v1$/i, '')}/rest/v1/`,
      supabasePublishableKey: parsed.supabasePublishableKey || def.supabasePublishableKey,
      firestoreProjectId: parsed.firestoreProjectId || def.firestoreProjectId,
      firestoreDatabaseId: parsed.firestoreDatabaseId || def.firestoreDatabaseId,
      firestoreApiKey: parsed.firestoreApiKey || def.firestoreApiKey,
      firestoreAuthDomain: parsed.firestoreAuthDomain || def.firestoreAuthDomain,
      firestoreAppId: parsed.firestoreAppId || def.firestoreAppId,
      firestoreStorageBucket: parsed.firestoreStorageBucket || def.firestoreStorageBucket,
      firestoreMessagingSenderId:
        parsed.firestoreMessagingSenderId || def.firestoreMessagingSenderId,
    };
  } catch {
    return def;
  }
}

function writeDbConfig(cfg: DatabaseConnectionConfig): void {
  writeStorageItem(LS_DBCFG_KEY, JSON.stringify(cfg));
}

function readSecurityCfg(): SecurityConfigStore {
  const raw = readStorageItem(LS_SECURITY_KEY);
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Partial<SecurityConfigStore>;
      if (typeof parsed.adminPinSha256 === 'string' && /^[a-f0-9]{64}$/i.test(parsed.adminPinSha256)) {
        const adminHash = parsed.adminPinSha256.toLowerCase();
        const attHash =
          typeof parsed.attendancePinSha256 === 'string' &&
          /^[a-f0-9]{64}$/i.test(parsed.attendancePinSha256) &&
          parsed.attendancePinSha256.toLowerCase() !== adminHash
            ? parsed.attendancePinSha256.toLowerCase()
            : DEFAULT_ATTENDANCE_PIN_SHA256 !== adminHash
              ? DEFAULT_ATTENDANCE_PIN_SHA256
              : '5994471abb01112afcc18159f6cc74b4f511b99806da59b3caf5a9c173cacfc5';
        const rawAdmin2 =
          typeof parsed.adminPin2Sha256 === 'string' &&
          /^[a-f0-9]{64}$/i.test(parsed.adminPin2Sha256)
            ? parsed.adminPin2Sha256.toLowerCase()
            : '';
        const admin2Hash =
          rawAdmin2 &&
          rawAdmin2 !== LEGACY_INVALID_FINANCE_2_PIN_SHA256 &&
          rawAdmin2 !== adminHash &&
          rawAdmin2 !== attHash
            ? rawAdmin2
            : DEFAULT_FINANCE_2_PIN_SHA256;
        const resolvedCfg: SecurityConfigStore = {
          adminPinSha256: adminHash,
          adminPin2Sha256: admin2Hash,
          attendancePinSha256: attHash,
          databasePinSha256:
            typeof parsed.databasePinSha256 === 'string' &&
            /^[a-f0-9]{64}$/i.test(parsed.databasePinSha256)
              ? parsed.databasePinSha256.toLowerCase()
              : undefined,
          updatedAt: parsed.updatedAt || new Date().toISOString(),
        };
        if (rawAdmin2 !== admin2Hash) {
          resolvedCfg.updatedAt = new Date().toISOString();
          writeStorageItem(LS_SECURITY_KEY, JSON.stringify(resolvedCfg));
        }
        return resolvedCfg;
      }
    } catch {
      // fall through
    }
  }
  const init: SecurityConfigStore = {
    adminPinSha256: DEFAULT_ADMIN_PIN_SHA256,
    adminPin2Sha256: DEFAULT_FINANCE_2_PIN_SHA256,
    attendancePinSha256: DEFAULT_ATTENDANCE_PIN_SHA256,
    updatedAt: new Date().toISOString(),
  };
  writeStorageItem(LS_SECURITY_KEY, JSON.stringify(init));
  return init;
}

function writeSecurityCfg(cfg: SecurityConfigStore): void {
  writeStorageItem(LS_SECURITY_KEY, JSON.stringify(cfg));
  void syncSecurityToSupabaseBrowser(cfg);
}

const inMemoryClientSessions: SessionStoreMap = {
  attendanceAdmin: {},
  admin: {},
  payroll: {},
  database: {},
};
const superuserClientAdminTokens = new Set<string>();
const clientFinanceTokenWorkspaces = new Map<string, FinanceWorkspaceAccess>();

function readSessions(): SessionStoreMap {
  const now = Date.now();
  const prune = (m: Record<string, number>) => {
    for (const [k, exp] of Object.entries(m)) {
      if (typeof exp !== 'number' || exp <= now) delete m[k];
    }
    return m;
  };
  inMemoryClientSessions.attendanceAdmin = prune(inMemoryClientSessions.attendanceAdmin);
  inMemoryClientSessions.admin = prune(inMemoryClientSessions.admin);
  inMemoryClientSessions.payroll = prune(inMemoryClientSessions.payroll);
  inMemoryClientSessions.database = prune(inMemoryClientSessions.database);
  return inMemoryClientSessions;
}

function writeSessions(_s: SessionStoreMap): void {
  // Session tokens stay strictly in memory (never persisted to localStorage)
}

function issueClientSession(scope: keyof SessionStoreMap, prefix: string): {
  token: string;
  expiresAt: number;
} {
  const sessions = readSessions();
  const token = generateClientToken(prefix);
  const expiresAt = Date.now() + SESSION_TTL_MS;
  sessions[scope][token] = expiresAt;
  writeSessions(sessions);
  return { token, expiresAt };
}

function revokeClientSession(scope: keyof SessionStoreMap, token: string): void {
  if (!token) return;
  const sessions = readSessions();
  delete sessions[scope][token];
  writeSessions(sessions);
}

function requireClientSession(
  scope: keyof SessionStoreMap,
  token: string,
  missingMsg: string,
  expiredMsg: string
): void {
  if (!token) {
    throw new HttpApiError(401, missingMsg);
  }
  const sessions = readSessions();
  const exp = sessions[scope][token];
  if (!exp || exp <= Date.now()) {
    delete sessions[scope][token];
    writeSessions(sessions);
    throw new HttpApiError(401, expiredMsg);
  }
  sessions[scope][token] = Date.now() + SESSION_TTL_MS;
  writeSessions(sessions);
}

function readAttendanceDbSync(): ClientAppDatabaseState {
  const raw = readStorageItem(LS_ATTENDANCE_KEY);
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Partial<ClientAppDatabaseState>;
      if (Array.isArray(parsed.employees) && Array.isArray(parsed.attendanceRecords)) {
        return {
          employees: parsed.employees,
          attendanceRecords: parsed.attendanceRecords,
          lateSettlements: Array.isArray(parsed.lateSettlements) ? parsed.lateSettlements : [],
          warningLetters: Array.isArray(parsed.warningLetters) ? parsed.warningLetters : [],
          settings: normalizeSettings(parsed.settings),
        };
      }
    } catch {
      // fall back to seed
    }
  }
  const seed = buildSeedDatabase();
  writeStorageItem(LS_ATTENDANCE_KEY, JSON.stringify(seed));
  return seed;
}

let attendanceSyncQueue: Promise<void> = Promise.resolve();
let payrollSyncQueue: Promise<void> = Promise.resolve();
let financeSyncQueue: Promise<void> = Promise.resolve();
const lastBrowserWriteByScope: Record<'attendance' | 'payroll' | 'finance', number> = {
  attendance: 0,
  payroll: 0,
  finance: 0,
};
const browserScopeWriteGen: Record<'attendance' | 'payroll' | 'finance', number> = {
  attendance: 0,
  payroll: 0,
  finance: 0,
};
const activeBrowserSyncCount: Record<'attendance' | 'payroll' | 'finance', number> = {
  attendance: 0,
  payroll: 0,
  finance: 0,
};
const browserRetryCountByScope: Record<'attendance' | 'payroll' | 'finance', number> = {
  attendance: 0,
  payroll: 0,
  finance: 0,
};
const browserSyncedRowHashes = {
  app_settings: new Map<string, string>(),
  employees: new Map<string, string>(),
  attendance_records: new Map<string, string>(),
  late_settlements: new Map<string, string>(),
  warning_letters: new Map<string, string>(),
};
let lastBrowserActivityLogsRemoteUpdatedAt = '';
const lastBrowserPullByScope: Record<'attendance' | 'payroll' | 'finance', number> = {
  attendance: 0,
  payroll: 0,
  finance: 0,
};
const inFlightBrowserPulls: Partial<Record<'attendance' | 'payroll' | 'finance', Promise<void>>> = {};
let activeBrowserDeleteCount = 0;

function markBrowserScopeWrite(scope: 'attendance' | 'payroll' | 'finance'): void {
  lastBrowserWriteByScope[scope] = Date.now();
}

function canApplyBrowserRemotePull(
  scope: 'attendance' | 'payroll' | 'finance',
  startGen: number
): boolean {
  return (
    browserScopeWriteGen[scope] === startGen &&
    activeBrowserSyncCount[scope] === 0 &&
    activeBrowserDeleteCount === 0
  );
}

function scheduleBrowserScopeSyncRetry(scope: 'attendance' | 'payroll' | 'finance'): void {
  if (typeof window === 'undefined') return;
  const attempt = browserRetryCountByScope[scope] + 1;
  browserRetryCountByScope[scope] = attempt;
  if (attempt > 3) return;
  const delayMs = 1500 * Math.pow(2, attempt - 1);
  window.setTimeout(() => {
    if (scope === 'attendance') enqueueBrowserAttendanceSync();
    else if (scope === 'payroll') enqueueBrowserPayrollSync();
    else enqueueBrowserFinanceSync();
  }, delayMs);
}

function enqueueBrowserAttendanceSync(): void {
  activeBrowserSyncCount.attendance += 1;
  markBrowserScopeWrite('attendance');
  attendanceSyncQueue = attendanceSyncQueue
    .then(async () => {
      markBrowserScopeWrite('attendance');
      const latest = readAttendanceDbSync();
      const res = await syncAttendanceToSupabaseBrowser(latest, { onlyChanged: true });
      markBrowserScopeWrite('attendance');
      if (res.failed.length > 0) {
        console.warn('[Supabase Browser Sync] attendance failed:', res.failed);
        scheduleBrowserScopeSyncRetry('attendance');
      } else {
        browserRetryCountByScope.attendance = 0;
      }
    })
    .catch((err) => {
      console.warn('[Supabase Browser Sync] attendance error:', err);
      scheduleBrowserScopeSyncRetry('attendance');
    })
    .finally(() => {
      markBrowserScopeWrite('attendance');
      activeBrowserSyncCount.attendance = Math.max(0, activeBrowserSyncCount.attendance - 1);
    });
}

function enqueueBrowserPayrollSync(): void {
  activeBrowserSyncCount.payroll += 1;
  markBrowserScopeWrite('payroll');
  payrollSyncQueue = payrollSyncQueue
    .then(async () => {
      markBrowserScopeWrite('payroll');
      const latest = readPayrollDbSync();
      const res = await syncPayrollToSupabaseBrowser(latest);
      markBrowserScopeWrite('payroll');
      if (res.failed.length > 0) {
        console.warn('[Supabase Browser Sync] payroll failed:', res.failed);
        scheduleBrowserScopeSyncRetry('payroll');
      } else {
        browserRetryCountByScope.payroll = 0;
      }
    })
    .catch((err) => {
      console.warn('[Supabase Browser Sync] payroll error:', err);
      scheduleBrowserScopeSyncRetry('payroll');
    })
    .finally(() => {
      markBrowserScopeWrite('payroll');
      activeBrowserSyncCount.payroll = Math.max(0, activeBrowserSyncCount.payroll - 1);
    });
}

function enqueueBrowserFinanceSync(): void {
  activeBrowserSyncCount.finance += 1;
  markBrowserScopeWrite('finance');
  financeSyncQueue = financeSyncQueue
    .then(async () => {
      markBrowserScopeWrite('finance');
      const latest = readFinanceDbSync('akun_1');
      const res = await syncFinanceToSupabaseBrowser(latest);
      markBrowserScopeWrite('finance');
      if (res.failed.length > 0) {
        console.warn('[Supabase Browser Sync] finance failed:', res.failed);
        scheduleBrowserScopeSyncRetry('finance');
      } else {
        browserRetryCountByScope.finance = 0;
      }
    })
    .catch((err) => {
      console.warn('[Supabase Browser Sync] finance error:', err);
      scheduleBrowserScopeSyncRetry('finance');
    })
    .finally(() => {
      markBrowserScopeWrite('finance');
      activeBrowserSyncCount.finance = Math.max(0, activeBrowserSyncCount.finance - 1);
    });
}

function writeAttendanceDbSync(db: ClientAppDatabaseState): void {
  browserScopeWriteGen.attendance += 1;
  markBrowserScopeWrite('attendance');
  writeStorageItem(LS_ATTENDANCE_KEY, JSON.stringify(db));
  enqueueBrowserAttendanceSync();
}

function readPayrollDbSync(): PayrollDatabaseState {
  const raw = readStorageItem(LS_PAYROLL_KEY);
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Partial<PayrollDatabaseState>;
      return {
        settings: normalizePayrollSettings(parsed.settings),
        profiles: Array.isArray(parsed.profiles) ? parsed.profiles : [],
        adjustments: Array.isArray(parsed.adjustments) ? parsed.adjustments : [],
        salaryRaises: Array.isArray(parsed.salaryRaises) ? parsed.salaryRaises : [],
        statuses: Array.isArray(parsed.statuses) ? parsed.statuses : [],
      };
    } catch {
      // fall through
    }
  }
  const mainDb = readAttendanceDbSync();
  const seed = buildInitialPayrollDb(mainDb.employees);
  writeStorageItem(LS_PAYROLL_KEY, JSON.stringify(seed));
  return seed;
}

function writePayrollDbSync(db: PayrollDatabaseState): void {
  browserScopeWriteGen.payroll += 1;
  markBrowserScopeWrite('payroll');
  writeStorageItem(LS_PAYROLL_KEY, JSON.stringify(db));
  enqueueBrowserPayrollSync();
}

function prefixClientIdForWorkspace(id: string, workspace: FinanceWorkspaceId): string {
  if (workspace === 'akun_1') return id;
  return id.startsWith('ak2_') ? id : `ak2_${id}`;
}

function buildDefaultFinance2ClientDb(): FinanceDatabaseState {
  const nowIso = new Date().toISOString();
  return {
    workspaceId: 'akun_2',
    accounts: [
      {
        id: 'ak2_acc_cash_main',
        workspaceId: 'akun_2',
        name: 'Kas Tunai Akun 2',
        kind: 'cash',
        bankName: 'Kas Tunai',
        accountNumber: '-',
        holderName: 'Bendahara Unit 2',
        openingBalance: 0,
        createdAt: nowIso,
      },
      {
        id: 'ak2_acc_bank_main',
        workspaceId: 'akun_2',
        name: 'Rekening Bank Akun 2',
        kind: 'rekening',
        bankName: 'Bank Mandiri',
        accountNumber: '-',
        holderName: 'Unit Bisnis 2',
        openingBalance: 0,
        createdAt: nowIso,
      },
    ],
    categories: [
      {
        id: 'ak2_fcat_inc_main',
        workspaceId: 'akun_2',
        name: 'Pendapatan Operasional Akun 2',
        type: 'pendapatan',
        description: 'Pemasukan kas dan transfer pada Akun Keuangan 2',
        createdAt: nowIso,
      },
      {
        id: 'ak2_fcat_exp_main',
        workspaceId: 'akun_2',
        name: 'Pengeluaran Operasional Akun 2',
        type: 'pengeluaran',
        description: 'Belanja dan biaya operasional pada Akun Keuangan 2',
        createdAt: nowIso,
      },
    ],
    transactions: [],
    transfers: [],
    obosEntries: [],
  };
}

function readFinanceDbSync(workspace: FinanceWorkspaceId = 'akun_1'): FinanceDatabaseState {
  const storageKey = workspace === 'akun_2' ? LS_FINANCE_2_KEY : LS_FINANCE_KEY;
  const raw = readStorageItem(storageKey);
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Partial<FinanceDatabaseState>;
      if (Array.isArray(parsed.categories) && Array.isArray(parsed.transactions)) {
        const norm = normalizeFinanceDb(parsed);
        return {
          ...norm,
          workspaceId: workspace,
          accounts: norm.accounts.map((a) => ({ ...a, workspaceId: workspace })),
          categories: norm.categories.map((c) => ({ ...c, workspaceId: workspace })),
          transactions: norm.transactions.map((t) => ({ ...t, workspaceId: workspace })),
          transfers: norm.transfers.map((tr) => ({ ...tr, workspaceId: workspace })),
          obosEntries: (norm.obosEntries || []).map((o) => ({ ...o, workspaceId: workspace })),
        };
      }
    } catch {
      // fall through
    }
  }
  const seed = workspace === 'akun_2' ? buildDefaultFinance2ClientDb() : buildDefaultFinanceDb();
  writeStorageItem(storageKey, JSON.stringify(seed));
  return seed;
}

function writeFinanceDbSync(
  db: FinanceDatabaseState,
  workspace: FinanceWorkspaceId = 'akun_1'
): void {
  const storageKey = workspace === 'akun_2' ? LS_FINANCE_2_KEY : LS_FINANCE_KEY;
  browserScopeWriteGen.finance += 1;
  markBrowserScopeWrite('finance');
  writeStorageItem(storageKey, JSON.stringify({ ...db, workspaceId: workspace }));
  if (workspace === 'akun_1') {
    enqueueBrowserFinanceSync();
  }
}

function readConsolidatedClientFinanceDb(): FinanceDatabaseState {
  const settings = readAttendanceDbSync().settings;
  const wsCfg = normalizeFinanceWorkspaces(settings.financeWorkspaces);
  const ws1Label = wsCfg.find((w) => w.id === 'akun_1')?.name || 'Akun Keuangan 1';
  const ws2Label = wsCfg.find((w) => w.id === 'akun_2')?.name || 'Akun Keuangan 2';
  const fin1 = readFinanceDbSync('akun_1');
  const fin2 = readFinanceDbSync('akun_2');
  const summarize = (ws: FinanceWorkspaceId, fin: FinanceDatabaseState, label: string): FinanceWorkspaceSummary => {
    let totalIncome = 0;
    let totalExpense = 0;
    const bal = new Map<string, number>();
    for (const a of fin.accounts) bal.set(a.id, a.openingBalance || 0);
    for (const tx of fin.transactions) {
      if (tx.type === 'pendapatan') {
        totalIncome += tx.amount;
        if (tx.accountId && bal.has(tx.accountId)) bal.set(tx.accountId, (bal.get(tx.accountId) || 0) + tx.amount);
      } else {
        totalExpense += tx.amount;
        if (tx.accountId && bal.has(tx.accountId)) bal.set(tx.accountId, (bal.get(tx.accountId) || 0) - tx.amount);
      }
    }
    for (const tr of fin.transfers) {
      if (bal.has(tr.fromAccountId)) bal.set(tr.fromAccountId, (bal.get(tr.fromAccountId) || 0) - tr.amount);
      if (bal.has(tr.toAccountId)) bal.set(tr.toAccountId, (bal.get(tr.toAccountId) || 0) + tr.amount);
    }
    return {
      workspaceId: ws,
      label,
      totalIncome,
      totalExpense,
      netCashflow: totalIncome - totalExpense,
      totalAccountBalance: Array.from(bal.values()).reduce((s, v) => s + v, 0),
      transactionCount: fin.transactions.length,
    };
  };
  return {
    workspaceId: 'all',
    accounts: [...fin1.accounts, ...fin2.accounts],
    categories: [...fin1.categories, ...fin2.categories],
    transactions: [...fin1.transactions, ...fin2.transactions],
    transfers: [...fin1.transfers, ...fin2.transfers],
    obosEntries: [...(fin1.obosEntries || []), ...(fin2.obosEntries || [])],
    workspaceSummaries: [
      summarize('akun_1', fin1, ws1Label),
      summarize('akun_2', fin2, ws2Label),
    ],
  };
}

function getBrowserSupabaseClient(cfg?: DatabaseConnectionConfig): SupabaseClient | null {
  const activeCfg = cfg || readDbConfig();
  if (activeCfg.engine !== 'supabase' || !activeCfg.supabaseUrl || !activeCfg.supabasePublishableKey) {
    return null;
  }
  return createClient(activeCfg.supabaseUrl, activeCfg.supabasePublishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function fetchAllRowsBrowserSupabase(
  sb: SupabaseClient,
  table: string,
  pageSize = 1000
): Promise<{ data: Record<string, unknown>[]; error: { message: string } | null }> {
  const allRows: Record<string, unknown>[] = [];
  let from = 0;
  while (true) {
    const to = from + pageSize - 1;
    const { data, error } = await sb.from(table).select('*').range(from, to);
    if (error) {
      return { data: [], error: { message: error.message } };
    }
    const batch = Array.isArray(data) ? (data as Record<string, unknown>[]) : [];
    allRows.push(...batch);
    if (batch.length < pageSize) {
      break;
    }
    from += pageSize;
  }
  return { data: allRows, error: null };
}

async function upsertBrowserSupabase(
  sb: SupabaseClient,
  table: string,
  rows: Record<string, unknown>[],
  onConflict = 'id',
  batchSize = 200
): Promise<{ rowCount: number; error?: string }> {
  if (rows.length === 0) return { rowCount: 0 };
  let total = 0;
  const step = Math.max(1, batchSize);
  for (let i = 0; i < rows.length; i += step) {
    const batch = rows.slice(i, i + step);
    const { error } = await sb.from(table).upsert(batch, { onConflict });
    if (error) {
      return { rowCount: total, error: error.message };
    }
    total += batch.length;
  }
  return { rowCount: total };
}

async function deleteBrowserSupabaseRow(table: string, id: string): Promise<void> {
  const scope: 'attendance' | 'payroll' | 'finance' = table.startsWith('payroll_')
    ? 'payroll'
    : table.startsWith('finance_')
      ? 'finance'
      : 'attendance';
  browserScopeWriteGen[scope] += 1;
  activeBrowserDeleteCount += 1;
  markBrowserScopeWrite(scope);
  try {
    if (table === 'employees' || table === 'late_settlements' || table === 'warning_letters') {
      browserSyncedRowHashes[table].delete(id);
    } else if (table === 'attendance_records') {
      for (const k of Array.from(browserSyncedRowHashes.attendance_records.keys())) {
        if (k.includes(id)) browserSyncedRowHashes.attendance_records.delete(k);
      }
    }
    const sb = getBrowserSupabaseClient();
    if (!sb) return;
    const { error } = await sb.from(table).delete().eq('id', id);
    if (error) {
      console.warn(`[Supabase Browser Delete] ${table}/${id} failed:`, error.message);
    }
    markBrowserScopeWrite(scope);
  } catch (err) {
    console.warn(`[Supabase Browser Delete] ${table}/${id} error:`, err);
  } finally {
    activeBrowserDeleteCount = Math.max(0, activeBrowserDeleteCount - 1);
  }
}

async function syncAttendanceToSupabaseBrowser(
  db: ClientAppDatabaseState,
  opts?: { onlyChanged?: boolean }
): Promise<{
  synced: { tableName: string; rowCount: number }[];
  failed: { tableName: string; error: string }[];
}> {
  const sb = getBrowserSupabaseClient();
  if (!sb) return { synced: [], failed: [] };
  const nowIso = new Date().toISOString();
  const onlyChanged = Boolean(opts?.onlyChanged);
  const synced: { tableName: string; rowCount: number }[] = [];
  const failed: { tableName: string; error: string }[] = [];

  const filterChangedRows = (
    tableKey: keyof typeof browserSyncedRowHashes,
    rows: Record<string, unknown>[],
    keyFn: (r: Record<string, unknown>) => string
  ): { toPush: Record<string, unknown>[]; nextHashes: Map<string, string> } => {
    const prevMap = browserSyncedRowHashes[tableKey];
    const nextHashes = new Map<string, string>();
    const toPush: Record<string, unknown>[] = [];
    for (const r of rows) {
      const k = keyFn(r);
      const sig = JSON.stringify(r);
      nextHashes.set(k, sig);
      if (!onlyChanged || prevMap.get(k) !== sig) {
        toPush.push(r);
      }
    }
    return { toPush, nextHashes };
  };

  const commitHashes = (
    tableKey: keyof typeof browserSyncedRowHashes,
    nextHashes: Map<string, string>,
    pushedOnly: boolean
  ) => {
    if (!pushedOnly) {
      browserSyncedRowHashes[tableKey] = nextHashes;
    } else {
      for (const [k, v] of nextHashes.entries()) {
        browserSyncedRowHashes[tableKey].set(k, v);
      }
    }
  };

  try {
    const settingsPayload = [
      {
        id: 'default',
        company_name: db.settings.companyName,
        company_subtitle: db.settings.companySubtitle,
        late_deduction_per_minute: db.settings.lateDeductionPerMinute ?? 1000,
        shifts: db.settings.shifts,
        company_profile: {
          ...(db.settings.companyProfile ?? buildDefaultCompanyProfile()),
          _matrixColors: normalizeMatrixColors(db.settings.matrixColors),
          _mealAllowancePerDay: db.settings.mealAllowancePerDay ?? 10000,
          _financeWorkspaces: normalizeFinanceWorkspaces(db.settings.financeWorkspaces),
          _activePeriodWarning: normalizeActivePeriodWarningSettings(db.settings.activePeriodWarning),
          _appearance: normalizeAppAppearanceSettings(db.settings.appearance),
          _employeeResignMeta: buildEmployeeResignMetaClient(db.employees),
          _employeeTrainingMeta: buildEmployeeTrainingMetaClient(db.employees),
        },
        updated_at: nowIso,
      },
    ];
    const nextSettingsSig = JSON.stringify({ ...settingsPayload[0], updated_at: '' });
    if (!onlyChanged || browserSyncedRowHashes.app_settings.get('default') !== nextSettingsSig) {
      const r1 = await upsertBrowserSupabase(sb, 'app_settings', settingsPayload);
      if (r1.error) failed.push({ tableName: 'app_settings', error: r1.error });
      else {
        browserSyncedRowHashes.app_settings.set('default', nextSettingsSig);
        synced.push({ tableName: 'app_settings', rowCount: r1.rowCount });
      }
    } else {
      synced.push({ tableName: 'app_settings', rowCount: 0 });
    }

    const buildEmpRowsPayload = (includeResignCols: boolean, includeTrainingCols: boolean) =>
      db.employees.map((e) => {
        const base: Record<string, unknown> = {
          id: e.id,
          employee_code: e.employeeCode,
          name: e.name,
          department: e.department,
          position: e.position,
          shift_name: e.shiftName,
          shift_start: e.shiftStart,
          shift_end: e.shiftEnd,
          off_days: e.offDays || [],
          custom_off_dates: e.customOffDates || [],
          active: Boolean(e.active),
          created_at: e.createdAt || nowIso,
          updated_at: e.updatedAt || nowIso,
        };
        if (includeResignCols) {
          base.resigned_at = !e.active ? normalizeResignDateStrClient(e.resignedAt) || null : null;
          base.resign_reason = !e.active ? normalizeResignReasonStrClient(e.resignReason) || null : null;
        }
        if (includeTrainingCols) {
          base.is_training = Boolean(e.isTraining);
          base.training_end_date = e.isTraining
            ? normalizeResignDateStrClient(e.trainingEndDate) || null
            : null;
        }
        return base;
      });
    const empDiff = filterChangedRows(
      'employees',
      buildEmpRowsPayload(true, true),
      (r) => String(r.id || '')
    );
    if (empDiff.toPush.length === 0) {
      synced.push({ tableName: 'employees', rowCount: 0 });
    } else {
      const changedEmpIds = new Set(empDiff.toPush.map((r) => String(r.id || '')));
      const pickChangedEmp = (rows: Record<string, unknown>[]) =>
        onlyChanged ? rows.filter((r) => changedEmpIds.has(String(r.id || ''))) : rows;
      let r2 = await upsertBrowserSupabase(sb, 'employees', pickChangedEmp(buildEmpRowsPayload(true, true)));
      if (r2.error && /is_training|training_end_date|PGRST204|42703/i.test(r2.error)) {
        r2 = await upsertBrowserSupabase(sb, 'employees', pickChangedEmp(buildEmpRowsPayload(true, false)));
      }
      if (r2.error && /resigned_at|resign_reason|PGRST204|42703/i.test(r2.error)) {
        r2 = await upsertBrowserSupabase(sb, 'employees', pickChangedEmp(buildEmpRowsPayload(false, false)));
      }
      if (r2.error) failed.push({ tableName: 'employees', error: r2.error });
      else {
        commitHashes('employees', empDiff.nextHashes, onlyChanged);
        synced.push({ tableName: 'employees', rowCount: r2.rowCount });
      }
    }

    const attSourceByKey = new Map<string, AttendanceRecord>();
    for (const a of db.attendanceRecords) {
      const key = `${a.employeeId}__${a.date}`;
      attSourceByKey.set(key, a);
    }
    const uniqueAttList = Array.from(attSourceByKey.values());
    const buildAttRowsPayload = (opts: {
      stripSickNoteCol: boolean;
      stripLateOptionalCols: boolean;
      encodeUnsupportedStatus: boolean;
    }): Record<string, unknown>[] =>
      uniqueAttList.map((a) => {
        const shouldEncodeStatus =
          opts.encodeUnsupportedStatus &&
          (a.status === 'pulang_cepat' || a.status === 'izin_terlambat');
        const row: Record<string, unknown> = {
          id: a.id,
          employee_id: a.employeeId,
          employee_name: a.employeeName,
          attendance_date: a.date,
          status: shouldEncodeStatus ? 'hadir' : a.status,
          check_in: a.checkIn || '',
          check_out: a.checkOut || '',
          overtime_hours: Number(a.overtimeHours || 0),
          notes: packNotesWithShift(
            a.notes || '',
            a.shiftName,
            shouldEncodeStatus ? a.status : undefined
          ),
          late_permit_reason: a.latePermitReason || null,
          late_permit_estimated_arrival: a.latePermitEstimatedArrival || null,
          late_permit_approved_by: a.latePermitApprovedBy || null,
          recorded_by: a.recordedBy || 'Admin HR',
          created_at: a.createdAt || nowIso,
          updated_at: a.updatedAt || nowIso,
        };
        if (!opts.stripLateOptionalCols) {
          const isSick = a.status === 'sakit';
          const cleanSickPhoto = a.sickNotePhoto
            ? sanitizeProofPhotoDataUrl(a.sickNotePhoto) || null
            : null;
          const cleanLatePhoto = a.lateProofPhoto
            ? sanitizeProofPhotoDataUrl(a.lateProofPhoto) || null
            : null;
          row.late_reason = a.lateReason || null;
          // Fallback: if Supabase table lacks sick_note_photo column, persist sick note photo in
          // late_proof_photo (mutually exclusive: only 'sakit' uses sick notes, never late proofs).
          row.late_proof_photo =
            opts.stripSickNoteCol && isSick ? cleanSickPhoto : cleanLatePhoto;
        }
        if (!opts.stripSickNoteCol) {
          row.sick_note_photo =
            a.status === 'sakit' && a.sickNotePhoto
              ? sanitizeProofPhotoDataUrl(a.sickNotePhoto) || null
              : null;
        }
        return row;
      });

    const canonicalAttRows = buildAttRowsPayload({
      stripSickNoteCol: false,
      stripLateOptionalCols: false,
      encodeUnsupportedStatus: false,
    });
    const attDiff = filterChangedRows(
      'attendance_records',
      canonicalAttRows,
      (r) => `${String(r.employee_id || '')}__${String(r.attendance_date || '')}`
    );
    if (attDiff.toPush.length === 0) {
      synced.push({ tableName: 'attendance_records', rowCount: 0 });
    } else {
      const changedAttKeys = new Set(
        attDiff.toPush.map((r) => `${String(r.employee_id || '')}__${String(r.attendance_date || '')}`)
      );
      const hasAnyAttPhoto = attDiff.toPush.some(
        (r) => Boolean(r.late_proof_photo) || Boolean(r.sick_note_photo)
      );
      const attBatchSize = hasAnyAttPhoto ? 25 : 200;

      let stripSickNoteCol = false;
      let stripLateOptionalCols = false;
      let encodeUnsupportedStatus = false;
      let r3: { rowCount: number; error?: string } = { rowCount: 0 };
      for (let attempt = 0; attempt < 4; attempt++) {
        const candidateRows = buildAttRowsPayload({
          stripSickNoteCol,
          stripLateOptionalCols,
          encodeUnsupportedStatus,
        });
        const rowsToPush = onlyChanged
          ? candidateRows.filter((r) =>
              changedAttKeys.has(`${String(r.employee_id || '')}__${String(r.attendance_date || '')}`)
            )
          : candidateRows;
        r3 = await upsertBrowserSupabase(
          sb,
          'attendance_records',
          rowsToPush,
          'employee_id,attendance_date',
          attBatchSize
        );
        if (!r3.error) break;
        if (
          !stripSickNoteCol &&
          /(sick_note_photo|PGRST204|42703|column .* does not exist|Could not find the .* column)/i.test(
            r3.error
          )
        ) {
          stripSickNoteCol = true;
          continue;
        }
        if (
          !stripLateOptionalCols &&
          /(late_reason|late_proof_photo|PGRST204|42703|column .* does not exist|Could not find the .* column)/i.test(
            r3.error
          )
        ) {
          stripLateOptionalCols = true;
          continue;
        }
        if (
          !encodeUnsupportedStatus &&
          /(attendance_records_status_check|23514|violates check constraint)/i.test(r3.error)
        ) {
          encodeUnsupportedStatus = true;
          continue;
        }
        break;
      }
      if (r3.error) failed.push({ tableName: 'attendance_records', error: r3.error });
      else {
        commitHashes('attendance_records', attDiff.nextHashes, onlyChanged);
        synced.push({ tableName: 'attendance_records', rowCount: r3.rowCount });
      }
    }

    const lsetRowsPayload = db.lateSettlements.map((s) => ({
      id: s.id,
      employee_id: s.employeeId,
      employee_name: s.employeeName,
      year_month: s.yearMonth,
      settlement_date: s.date,
      method: s.method,
      minutes_settled: s.minutesSettled,
      extra_work_start: s.extraWorkStart || null,
      extra_work_end: s.extraWorkEnd || null,
      deduction_amount: s.deductionAmount ?? null,
      notes: s.notes || '',
      recorded_by: s.recordedBy || 'Admin HR',
      created_at: s.createdAt || nowIso,
    }));
    const lsetDiff = filterChangedRows('late_settlements', lsetRowsPayload, (r) => String(r.id || ''));
    if (lsetDiff.toPush.length === 0) {
      synced.push({ tableName: 'late_settlements', rowCount: 0 });
    } else {
      const r4 = await upsertBrowserSupabase(sb, 'late_settlements', lsetDiff.toPush);
      if (r4.error) failed.push({ tableName: 'late_settlements', error: r4.error });
      else {
        commitHashes('late_settlements', lsetDiff.nextHashes, onlyChanged);
        synced.push({ tableName: 'late_settlements', rowCount: r4.rowCount });
      }
    }

    const warningLetters = Array.isArray(db.warningLetters) ? db.warningLetters : [];
    const wlRowsPayload = warningLetters.map((w) => ({
      id: w.id,
      letter_number: w.letterNumber,
      level: w.level,
      title: w.title,
      employee_id: w.employeeId,
      employee_name: w.employeeName,
      employee_position: w.employeePosition,
      letter_date: w.letterDate || '',
      city: w.city || '',
      use_blank_date: Boolean(w.useBlankDate),
      company_header_name: w.companyHeaderName || '',
      company_header_address: w.companyHeaderAddress || '',
      company_header_license: w.companyHeaderLicense || '',
      show_logo: Boolean(w.showLogo),
      recipient_intro: w.recipientIntro || '',
      violations_intro: w.violationsIntro || '',
      violations: Array.isArray(w.violations) ? w.violations : [],
      closing_paragraph_1: w.closingParagraph1 || '',
      closing_paragraph_2: w.closingParagraph2 || '',
      recipient_sign_label: w.recipientSignLabel || 'Penerima SP',
      issuer_sign_label: w.issuerSignLabel || 'Pembuat SP',
      issuer_name: w.issuerName || 'Owner',
      notes: w.notes || '',
      recorded_by: w.recordedBy || 'Admin HR',
      created_at: w.createdAt || nowIso,
      updated_at: w.updatedAt || nowIso,
    }));
    const wlDiff = filterChangedRows('warning_letters', wlRowsPayload, (r) => String(r.id || ''));
    if (wlDiff.toPush.length === 0) {
      synced.push({ tableName: 'warning_letters', rowCount: 0 });
    } else {
      const r5 = await upsertBrowserSupabase(sb, 'warning_letters', wlDiff.toPush);
      if (r5.error) {
        if (!/(42P01|PGRST205|does not exist|Could not find the table)/i.test(r5.error)) {
          failed.push({ tableName: 'warning_letters', error: r5.error });
        }
      } else {
        commitHashes('warning_letters', wlDiff.nextHashes, onlyChanged);
        synced.push({ tableName: 'warning_letters', rowCount: r5.rowCount });
      }
    }
  } catch (err) {
    failed.push({
      tableName: 'attendance_sync',
      error: err instanceof Error ? err.message : 'Gagal sinkronisasi absensi ke Supabase.',
    });
  }

  return { synced, failed };
}

async function syncPayrollToSupabaseBrowser(payDb: PayrollDatabaseState): Promise<{
  synced: { tableName: string; rowCount: number }[];
  failed: { tableName: string; error: string }[];
}> {
  const sb = getBrowserSupabaseClient();
  if (!sb) return { synced: [], failed: [] };
  const nowIso = new Date().toISOString();
  const synced: { tableName: string; rowCount: number }[] = [];
  const failed: { tableName: string; error: string }[] = [];

  try {
    const ps = await upsertBrowserSupabase(sb, 'payroll_settings', [
      {
        id: 'default',
        default_overtime_hourly_rate: payDb.settings.defaultOvertimeHourlyRate,
        default_alpha_deduction_per_day: payDb.settings.defaultAlphaDeductionPerDay,
        default_izin_deduction_per_day: payDb.settings.defaultIzinDeductionPerDay,
        auto_deduct_remaining_late: payDb.settings.autoDeductRemainingLate,
        bpjs_kesehatan_pct: payDb.settings.bpjsKesehatanPct,
        bpjs_ketenagakerjaan_pct: payDb.settings.bpjsKetenagakerjaanPct,
        payday_day_of_month: payDb.settings.paydayDayOfMonth,
        updated_at: nowIso,
      },
    ]);
    if (ps.error) failed.push({ tableName: 'payroll_settings', error: ps.error });
    else synced.push({ tableName: 'payroll_settings', rowCount: ps.rowCount });

    const pp = await upsertBrowserSupabase(
      sb,
      'payroll_profiles',
      payDb.profiles.map((p) => ({
        employee_id: p.employeeId,
        base_salary: p.baseSalary,
        position_allowance: p.positionAllowance,
        transport_meal_allowance: p.transportMealAllowance,
        other_allowance: p.otherAllowance ?? 0,
        overtime_hourly_rate: p.overtimeHourlyRate ?? payDb.settings.defaultOvertimeHourlyRate,
        payday_day: p.paydayDay ?? payDb.settings.paydayDayOfMonth,
        payment_method: p.paymentMethod,
        bank_name: p.bankName,
        bank_account_number: p.bankAccountNumber,
        bank_account_holder: p.bankAccountHolder,
        notes: packPayrollProfileNotes(p.notes || '', {
          bpjsKesehatanMode: p.bpjsKesehatanMode,
          bpjsKesehatanValue: p.bpjsKesehatanValue,
          bpjsTkMode: p.bpjsTkMode,
          bpjsTkValue: p.bpjsTkValue,
          fixedDeductions: p.fixedDeductions,
        }),
        updated_at: p.updatedAt || nowIso,
      })),
      'employee_id'
    );
    if (pp.error) failed.push({ tableName: 'payroll_profiles', error: pp.error });
    else synced.push({ tableName: 'payroll_profiles', rowCount: pp.rowCount });

    const pa = await upsertBrowserSupabase(
      sb,
      'payroll_adjustments',
      payDb.adjustments.map((a) => ({
        id: a.id,
        employee_id: a.employeeId,
        employee_name: a.employeeName,
        year_month: a.yearMonth,
        type: a.type,
        title: a.title,
        amount: a.amount,
        adjustment_date: a.date,
        notes: a.notes || '',
        created_at: a.createdAt || nowIso,
      }))
    );
    if (pa.error) failed.push({ tableName: 'payroll_adjustments', error: pa.error });
    else synced.push({ tableName: 'payroll_adjustments', rowCount: pa.rowCount });

    const pr = await upsertBrowserSupabase(
      sb,
      'payroll_raises',
      payDb.salaryRaises.map((r) => ({
        id: r.id,
        employee_id: r.employeeId,
        employee_name: r.employeeName,
        effective_month: r.effectiveMonth,
        raise_date: r.raiseDate,
        method: r.method,
        percent_increase: r.percentIncrease ?? 0,
        previous_base_salary: r.previousBaseSalary,
        new_base_salary: r.newBaseSalary,
        previous_position_allowance: r.previousPositionAllowance,
        new_position_allowance: r.newPositionAllowance,
        previous_transport_meal_allowance: r.previousTransportMealAllowance,
        new_transport_meal_allowance: r.newTransportMealAllowance,
        previous_other_allowance: r.previousOtherAllowance,
        new_other_allowance: r.newOtherAllowance,
        reason: r.reason || '',
        notes: r.notes || '',
        applied_to_profile: r.appliedToProfile,
        created_at: r.createdAt || nowIso,
      }))
    );
    if (pr.error) failed.push({ tableName: 'payroll_raises', error: pr.error });
    else synced.push({ tableName: 'payroll_raises', rowCount: pr.rowCount });

    const pst = await upsertBrowserSupabase(
      sb,
      'payroll_statuses',
      payDb.statuses.map((s) => ({
        id: s.id,
        employee_id: s.employeeId,
        year_month: s.yearMonth,
        status: s.status,
        paid_at: s.paidAt || null,
        updated_at: s.updatedAt || nowIso,
      }))
    );
    if (pst.error) failed.push({ tableName: 'payroll_statuses', error: pst.error });
    else synced.push({ tableName: 'payroll_statuses', rowCount: pst.rowCount });
  } catch {
    // non-blocking
  }

  return { synced, failed };
}

async function syncFinanceToSupabaseBrowser(finDb: FinanceDatabaseState): Promise<{
  synced: { tableName: string; rowCount: number }[];
  failed: { tableName: string; error: string }[];
}> {
  const sb = getBrowserSupabaseClient();
  if (!sb) return { synced: [], failed: [] };
  const nowIso = new Date().toISOString();
  const synced: { tableName: string; rowCount: number }[] = [];
  const failed: { tableName: string; error: string }[] = [];

  try {
    const fa = await upsertBrowserSupabase(
      sb,
      'finance_accounts',
      finDb.accounts.map((a) => ({
        id: a.id,
        name: a.name,
        kind: a.kind,
        bank_name: a.bankName,
        account_number: a.accountNumber,
        holder_name: a.holderName,
        opening_balance: a.openingBalance,
        created_at: a.createdAt || nowIso,
      }))
    );
    if (fa.error) failed.push({ tableName: 'finance_accounts', error: fa.error });
    else synced.push({ tableName: 'finance_accounts', rowCount: fa.rowCount });

    const fc = await upsertBrowserSupabase(
      sb,
      'finance_categories',
      finDb.categories.map((c) => ({
        id: c.id,
        name: c.name,
        type: c.type,
        description: c.description || '',
        created_at: c.createdAt || nowIso,
      }))
    );
    if (fc.error) failed.push({ tableName: 'finance_categories', error: fc.error });
    else synced.push({ tableName: 'finance_categories', rowCount: fc.rowCount });

    const ft = await upsertBrowserSupabase(
      sb,
      'finance_transactions',
      finDb.transactions.map((t) => ({
        id: t.id,
        tx_date: t.date,
        type: t.type,
        method: t.method,
        category_id: t.categoryId,
        category_name: t.categoryName,
        account_id: t.accountId || null,
        title: t.title,
        counterparty: t.counterparty || '',
        bank_account: t.bankAccount || '',
        reference_no: t.referenceNo || '',
        amount: t.amount,
        notes: t.notes || '',
        recorded_by: t.recordedBy || 'Admin Mode',
        created_at: t.createdAt || nowIso,
        updated_at: t.updatedAt || nowIso,
      }))
    );
    if (ft.error) failed.push({ tableName: 'finance_transactions', error: ft.error });
    else synced.push({ tableName: 'finance_transactions', rowCount: ft.rowCount });

    const ftr = await upsertBrowserSupabase(
      sb,
      'finance_transfers',
      finDb.transfers.map((tr) => ({
        id: tr.id,
        transfer_date: tr.date,
        from_account_id: tr.fromAccountId,
        from_account_name: tr.fromAccountName,
        to_account_id: tr.toAccountId,
        to_account_name: tr.toAccountName,
        amount: tr.amount,
        reference_no: tr.referenceNo || '',
        notes: tr.notes || '',
        recorded_by: tr.recordedBy || 'Admin Mode',
        created_at: tr.createdAt || nowIso,
      }))
    );
    if (ftr.error) failed.push({ tableName: 'finance_transfers', error: ftr.error });
    else synced.push({ tableName: 'finance_transfers', rowCount: ftr.rowCount });
  } catch {
    // non-blocking
  }

  return { synced, failed };
}

async function syncSecurityToSupabaseBrowser(sec: SecurityConfigStore): Promise<{
  synced: { tableName: string; rowCount: number }[];
  failed: { tableName: string; error: string }[];
}> {
  const sb = getBrowserSupabaseClient();
  if (!sb) return { synced: [], failed: [] };
  try {
    let res = await upsertBrowserSupabase(sb, 'security_config', [
      {
        id: 'default',
        admin_pin_sha256: sec.adminPinSha256,
        admin_pin_2_sha256: sec.adminPin2Sha256,
        attendance_pin_sha256: sec.attendancePinSha256,
        database_pin_sha256: sec.databasePinSha256 || null,
        updated_at: sec.updatedAt || new Date().toISOString(),
      },
    ]);
    if (res.error && /admin_pin_2_sha256|PGRST204|42703/i.test(res.error)) {
      res = await upsertBrowserSupabase(sb, 'security_config', [
        {
          id: 'default',
          admin_pin_sha256: sec.adminPinSha256,
          attendance_pin_sha256: sec.attendancePinSha256,
          database_pin_sha256: sec.databasePinSha256 || null,
          updated_at: sec.updatedAt || new Date().toISOString(),
        },
      ]);
    }
    if (res.error && /attendance_pin_sha256|PGRST204|42703/i.test(res.error)) {
      res = await upsertBrowserSupabase(sb, 'security_config', [
        {
          id: 'default',
          admin_pin_sha256: sec.adminPinSha256,
          database_pin_sha256: sec.databasePinSha256 || null,
          updated_at: sec.updatedAt || new Date().toISOString(),
        },
      ]);
    }
    if (res.error) return { synced: [], failed: [{ tableName: 'security_config', error: res.error }] };
    return { synced: [{ tableName: 'security_config', rowCount: res.rowCount }], failed: [] };
  } catch {
    return { synced: [], failed: [] };
  }
}

async function pullAllFromSupabaseBrowser(): Promise<{
  syncedTables: { tableName: string; rowCount: number }[];
  failedTables: { tableName: string; error: string }[];
}> {
  const sb = getBrowserSupabaseClient();
  if (!sb) {
    return {
      syncedTables: [],
      failedTables: [{ tableName: 'supabase', error: 'Konfigurasi Supabase belum aktif.' }],
    };
  }

  const syncedTables: { tableName: string; rowCount: number }[] = [];
  const failedTables: { tableName: string; error: string }[] = [];

  const startGenAtt = browserScopeWriteGen.attendance;
  const startGenPay = browserScopeWriteGen.payroll;
  const startGenFin = browserScopeWriteGen.finance;

  const curAtt = readAttendanceDbSync();
  let attChanged = false;

  const { data: settingsRows, error: settingsErr } = await sb
    .from('app_settings')
    .select('*')
    .eq('id', 'default')
    .limit(1);
  if (settingsErr) failedTables.push({ tableName: 'app_settings', error: settingsErr.message });
  else {
    syncedTables.push({ tableName: 'app_settings', rowCount: settingsRows?.length || 0 });
    if (settingsRows && settingsRows.length > 0) {
      const s = settingsRows[0] as Record<string, unknown>;
      const rawCp =
        s.company_profile && typeof s.company_profile === 'object'
          ? (s.company_profile as Record<string, unknown>)
          : undefined;
      curAtt.settings = normalizeSettings({
        companyName: String(s.company_name || curAtt.settings.companyName),
        companySubtitle: String(s.company_subtitle || curAtt.settings.companySubtitle),
        lateDeductionPerMinute: Number(s.late_deduction_per_minute ?? 1000),
        mealAllowancePerDay:
          rawCp && rawCp._mealAllowancePerDay !== undefined
            ? Number(rawCp._mealAllowancePerDay)
            : curAtt.settings.mealAllowancePerDay,
        shifts: Array.isArray(s.shifts) ? (s.shifts as ShiftConfig[]) : curAtt.settings.shifts,
        companyProfile: rawCp
          ? (rawCp as unknown as CompanyProfile)
          : curAtt.settings.companyProfile,
        matrixColors:
          rawCp && rawCp._matrixColors && typeof rawCp._matrixColors === 'object'
            ? normalizeMatrixColors(rawCp._matrixColors as Partial<MatrixColorSettings>)
            : curAtt.settings.matrixColors,
        financeWorkspaces:
          rawCp && Array.isArray(rawCp._financeWorkspaces)
            ? normalizeFinanceWorkspaces(rawCp._financeWorkspaces as FinanceWorkspaceConfig[])
            : curAtt.settings.financeWorkspaces,
        activePeriodWarning:
          rawCp && rawCp._activePeriodWarning && typeof rawCp._activePeriodWarning === 'object'
            ? normalizeActivePeriodWarningSettings(
                rawCp._activePeriodWarning as Partial<ActivePeriodWarningSettings>
              )
            : curAtt.settings.activePeriodWarning,
        appearance:
          rawCp && rawCp._appearance && typeof rawCp._appearance === 'object'
            ? normalizeAppAppearanceSettings(rawCp._appearance as Partial<AppAppearanceSettings>)
            : curAtt.settings.appearance,
      });
      attChanged = true;
    }
  }

  const { data: empRows, error: empErr } = await fetchAllRowsBrowserSupabase(sb, 'employees');
  if (empErr) failedTables.push({ tableName: 'employees', error: empErr.message });
  else {
    syncedTables.push({ tableName: 'employees', rowCount: empRows?.length || 0 });
    if (empRows && empRows.length > 0) {
      const firstSettingsRow =
        !settingsErr && settingsRows && settingsRows[0]
          ? (settingsRows[0] as Record<string, unknown>)
          : undefined;
      const resignMetaMap = extractEmployeeResignMetaFromSettingsRowClient(firstSettingsRow);
      const trainingMetaMap = extractEmployeeTrainingMetaFromSettingsRowClient(firstSettingsRow);
      curAtt.employees = empRows.map((e: Record<string, unknown>) =>
        mapSupabaseEmployeeRowClient(e, resignMetaMap, trainingMetaMap)
      );
      attChanged = true;
    }
  }

  const { data: attRows, error: attErr } = await fetchAllRowsBrowserSupabase(sb, 'attendance_records');
  if (attErr) failedTables.push({ tableName: 'attendance_records', error: attErr.message });
  else {
    syncedTables.push({ tableName: 'attendance_records', rowCount: attRows?.length || 0 });
    if (attRows && attRows.length > 0) {
      curAtt.attendanceRecords = attRows.map((a: Record<string, unknown>) => {
        const unpacked = unpackShiftFromNotes(String(a.notes || ''));
        const resolvedStatus =
          unpacked.statusTag || (a.status as AttendanceStatus) || 'hadir';
        const isSick = resolvedStatus === 'sakit';
        const canCarryLateProof =
          resolvedStatus === 'terlambat' || resolvedStatus === 'pulang_cepat';
        const resolvedSickPhoto =
          (a.sick_note_photo
            ? sanitizeProofPhotoDataUrl(String(a.sick_note_photo)) || undefined
            : undefined) ||
          (isSick && a.late_proof_photo
            ? sanitizeProofPhotoDataUrl(String(a.late_proof_photo)) || undefined
            : undefined);
        const resolvedLateProofPhoto =
          canCarryLateProof && a.late_proof_photo
            ? sanitizeProofPhotoDataUrl(String(a.late_proof_photo)) || undefined
            : undefined;
        return {
          id: String(a.id),
          employeeId: String(a.employee_id),
          employeeName: String(a.employee_name || ''),
          date: String(a.attendance_date || '').slice(0, 10),
          status: resolvedStatus,
          ...(unpacked.shiftName ? { shiftName: unpacked.shiftName } : {}),
          checkIn: String(a.check_in || ''),
          checkOut: String(a.check_out || ''),
          overtimeHours: Number(a.overtime_hours || 0),
          notes: unpacked.notes,
          lateReason: a.late_reason ? String(a.late_reason) : undefined,
          lateProofPhoto: resolvedLateProofPhoto,
          sickNotePhoto: resolvedSickPhoto,
          latePermitReason: a.late_permit_reason ? String(a.late_permit_reason) : undefined,
          latePermitEstimatedArrival: a.late_permit_estimated_arrival
            ? String(a.late_permit_estimated_arrival)
            : undefined,
          latePermitApprovedBy: a.late_permit_approved_by
            ? String(a.late_permit_approved_by)
            : undefined,
          recordedBy: String(a.recorded_by || 'Admin HR'),
          createdAt: String(a.created_at || new Date().toISOString()),
          updatedAt: String(a.updated_at || new Date().toISOString()),
        };
      });
      attChanged = true;
    }
  }

  const { data: lsetRows, error: lsetErr } = await fetchAllRowsBrowserSupabase(sb, 'late_settlements');
  if (lsetErr) failedTables.push({ tableName: 'late_settlements', error: lsetErr.message });
  else {
    syncedTables.push({ tableName: 'late_settlements', rowCount: lsetRows?.length || 0 });
    if (lsetRows && lsetRows.length > 0) {
      curAtt.lateSettlements = lsetRows.map((s: Record<string, unknown>) => ({
        id: String(s.id),
        employeeId: String(s.employee_id),
        employeeName: String(s.employee_name || ''),
        yearMonth: String(s.year_month || ''),
        date: String(s.settlement_date || '').slice(0, 10),
        method: s.method === 'potongan_gaji' ? 'potongan_gaji' : 'tambahan_jam_kerja',
        minutesSettled: Number(s.minutes_settled || 0),
        extraWorkStart: s.extra_work_start ? String(s.extra_work_start) : undefined,
        extraWorkEnd: s.extra_work_end ? String(s.extra_work_end) : undefined,
        deductionAmount:
          s.deduction_amount !== null && s.deduction_amount !== undefined
            ? Number(s.deduction_amount)
            : undefined,
        notes: String(s.notes || ''),
        recordedBy: String(s.recorded_by || 'Admin HR'),
        createdAt: String(s.created_at || new Date().toISOString()),
      }));
      attChanged = true;
    }
  }

  const { data: wlRows, error: wlErr } = await fetchAllRowsBrowserSupabase(sb, 'warning_letters');
  if (wlErr) {
    if (!/(42P01|PGRST205|does not exist|Could not find the table)/i.test(wlErr.message)) {
      failedTables.push({ tableName: 'warning_letters', error: wlErr.message });
    }
  } else {
    syncedTables.push({ tableName: 'warning_letters', rowCount: wlRows?.length || 0 });
    if (wlRows && wlRows.length > 0) {
      curAtt.warningLetters = wlRows.map((w: Record<string, unknown>) => ({
        id: String(w.id),
        letterNumber: String(w.letter_number || ''),
        level:
          w.level === 'SP-2' || w.level === 'SP-3' || w.level === 'Umum'
            ? (w.level as WarningLetterLevel)
            : 'SP-1',
        title: String(w.title || 'Surat Peringatan'),
        employeeId: String(w.employee_id || ''),
        employeeName: String(w.employee_name || ''),
        employeePosition: String(w.employee_position || ''),
        letterDate: String(w.letter_date || ''),
        city: String(w.city || ''),
        useBlankDate: Boolean(w.use_blank_date),
        companyHeaderName: String(w.company_header_name || ''),
        companyHeaderAddress: String(w.company_header_address || ''),
        companyHeaderLicense: String(w.company_header_license || ''),
        showLogo: Boolean(w.show_logo),
        recipientIntro: String(w.recipient_intro || ''),
        violationsIntro: String(w.violations_intro || ''),
        violations: Array.isArray(w.violations) ? w.violations.map(String) : [],
        closingParagraph1: String(w.closing_paragraph_1 || ''),
        closingParagraph2: String(w.closing_paragraph_2 || ''),
        recipientSignLabel: String(w.recipient_sign_label || 'Penerima SP'),
        issuerSignLabel: String(w.issuer_sign_label || 'Pembuat SP'),
        issuerName: String(w.issuer_name || 'Owner'),
        notes: String(w.notes || ''),
        recordedBy: String(w.recorded_by || 'Admin HR'),
        createdAt: String(w.created_at || new Date().toISOString()),
        updatedAt: String(w.updated_at || new Date().toISOString()),
      }));
      attChanged = true;
    }
  }

  if (attChanged && canApplyBrowserRemotePull('attendance', startGenAtt)) {
    writeStorageItem(LS_ATTENDANCE_KEY, JSON.stringify(curAtt));
  }

  const curPay = readPayrollDbSync();
  let payChanged = false;

  const { data: pSetRows, error: pSetErr } = await sb
    .from('payroll_settings')
    .select('*')
    .eq('id', 'default')
    .limit(1);
  if (pSetErr) failedTables.push({ tableName: 'payroll_settings', error: pSetErr.message });
  else {
    syncedTables.push({ tableName: 'payroll_settings', rowCount: pSetRows?.length || 0 });
    if (pSetRows && pSetRows.length > 0) {
      const ps = pSetRows[0] as Record<string, unknown>;
      curPay.settings = normalizePayrollSettings({
        defaultOvertimeHourlyRate: Number(ps.default_overtime_hourly_rate ?? 25000),
        defaultAlphaDeductionPerDay: Number(ps.default_alpha_deduction_per_day ?? 150000),
        defaultIzinDeductionPerDay: Number(ps.default_izin_deduction_per_day ?? 0),
        autoDeductRemainingLate: Boolean(ps.auto_deduct_remaining_late),
        bpjsKesehatanPct: Number(ps.bpjs_kesehatan_pct ?? 1),
        bpjsKetenagakerjaanPct: Number(ps.bpjs_ketenagakerjaan_pct ?? 2),
        paydayDayOfMonth: Number(ps.payday_day_of_month ?? 25),
      });
      payChanged = true;
    }
  }

  const { data: pProfRows, error: pProfErr } = await fetchAllRowsBrowserSupabase(sb, 'payroll_profiles');
  if (pProfErr) failedTables.push({ tableName: 'payroll_profiles', error: pProfErr.message });
  else {
    syncedTables.push({ tableName: 'payroll_profiles', rowCount: pProfRows?.length || 0 });
    if (pProfRows && pProfRows.length > 0) {
      curPay.profiles = pProfRows.map((p: Record<string, unknown>) => {
        const unpacked = unpackPayrollProfileNotes(String(p.notes || ''));
        return {
          employeeId: String(p.employee_id),
          baseSalary: Number(p.base_salary || 0),
          positionAllowance: Number(p.position_allowance || 0),
          transportMealAllowance: Number(p.transport_meal_allowance || 0),
          otherAllowance: Number(p.other_allowance || 0),
          overtimeHourlyRate: Number(p.overtime_hourly_rate || 25000),
          paydayDay: Number(p.payday_day || 25),
          bpjsKesehatanMode: unpacked.bpjsKesehatanMode,
          bpjsKesehatanValue: unpacked.bpjsKesehatanValue,
          bpjsTkMode: unpacked.bpjsTkMode,
          bpjsTkValue: unpacked.bpjsTkValue,
          fixedDeductions: unpacked.fixedDeductions,
          paymentMethod: p.payment_method === 'tunai' ? 'tunai' : 'transfer',
          bankName: String(p.bank_name || ''),
          bankAccountNumber: String(p.bank_account_number || ''),
          bankAccountHolder: String(p.bank_account_holder || ''),
          notes: unpacked.notes,
          updatedAt: String(p.updated_at || new Date().toISOString()),
        };
      });
      payChanged = true;
    }
  }

  const { data: pAdjRows, error: pAdjErr } = await fetchAllRowsBrowserSupabase(sb, 'payroll_adjustments');
  if (pAdjErr) failedTables.push({ tableName: 'payroll_adjustments', error: pAdjErr.message });
  else {
    syncedTables.push({ tableName: 'payroll_adjustments', rowCount: pAdjRows?.length || 0 });
    if (pAdjRows && pAdjRows.length > 0) {
      curPay.adjustments = pAdjRows.map((a: Record<string, unknown>) => ({
        id: String(a.id),
        employeeId: String(a.employee_id),
        employeeName: String(a.employee_name || ''),
        yearMonth: String(a.year_month || ''),
        type: (a.type as PayrollAdjustmentType) || 'bonus',
        title: String(a.title || ''),
        amount: Number(a.amount || 0),
        date: String(a.adjustment_date || '').slice(0, 10),
        notes: String(a.notes || ''),
        createdAt: String(a.created_at || new Date().toISOString()),
      }));
      payChanged = true;
    }
  }

  const { data: pRaiseRows, error: pRaiseErr } = await fetchAllRowsBrowserSupabase(sb, 'payroll_raises');
  if (pRaiseErr) failedTables.push({ tableName: 'payroll_raises', error: pRaiseErr.message });
  else {
    syncedTables.push({ tableName: 'payroll_raises', rowCount: pRaiseRows?.length || 0 });
    if (pRaiseRows && pRaiseRows.length > 0) {
      curPay.salaryRaises = pRaiseRows.map((r: Record<string, unknown>) => ({
        id: String(r.id),
        employeeId: String(r.employee_id),
        employeeName: String(r.employee_name || ''),
        effectiveMonth: String(r.effective_month || ''),
        raiseDate: String(r.raise_date || '').slice(0, 10),
        method: r.method === 'persentase' ? 'persentase' : 'nominal',
        percentIncrease:
          r.percent_increase !== null && r.percent_increase !== undefined
            ? Number(r.percent_increase)
            : undefined,
        previousBaseSalary: Number(r.previous_base_salary || 0),
        newBaseSalary: Number(r.new_base_salary || 0),
        previousPositionAllowance: Number(r.previous_position_allowance || 0),
        newPositionAllowance: Number(r.new_position_allowance || 0),
        previousTransportMealAllowance: Number(r.previous_transport_meal_allowance || 0),
        newTransportMealAllowance: Number(r.new_transport_meal_allowance || 0),
        previousOtherAllowance: Number(r.previous_other_allowance || 0),
        newOtherAllowance: Number(r.new_other_allowance || 0),
        reason: String(r.reason || ''),
        notes: String(r.notes || ''),
        appliedToProfile: Boolean(r.applied_to_profile),
        createdAt: String(r.created_at || new Date().toISOString()),
      }));
      payChanged = true;
    }
  }

  const { data: pStatRows, error: pStatErr } = await fetchAllRowsBrowserSupabase(sb, 'payroll_statuses');
  if (pStatErr) failedTables.push({ tableName: 'payroll_statuses', error: pStatErr.message });
  else {
    syncedTables.push({ tableName: 'payroll_statuses', rowCount: pStatRows?.length || 0 });
    if (pStatRows && pStatRows.length > 0) {
      curPay.statuses = pStatRows.map((s: Record<string, unknown>) => ({
        id: String(s.id),
        employeeId: String(s.employee_id),
        yearMonth: String(s.year_month || ''),
        status: (s.status as PayrollRecordStatus) || 'draft',
        paidAt: s.paid_at ? String(s.paid_at) : undefined,
        updatedAt: String(s.updated_at || new Date().toISOString()),
      }));
      payChanged = true;
    }
  }

  if (payChanged && canApplyBrowserRemotePull('payroll', startGenPay)) {
    writeStorageItem(LS_PAYROLL_KEY, JSON.stringify(curPay));
  }

  const curFin = readFinanceDbSync();
  let finChanged = false;

  const { data: fAccRows, error: fAccErr } = await fetchAllRowsBrowserSupabase(sb, 'finance_accounts');
  if (fAccErr) failedTables.push({ tableName: 'finance_accounts', error: fAccErr.message });
  else {
    syncedTables.push({ tableName: 'finance_accounts', rowCount: fAccRows?.length || 0 });
    if (fAccRows && fAccRows.length > 0) {
      curFin.accounts = fAccRows.map((a: Record<string, unknown>) => ({
        id: String(a.id),
        name: String(a.name || ''),
        kind: a.kind === 'cash' ? 'cash' : 'rekening',
        bankName: String(a.bank_name || ''),
        accountNumber: String(a.account_number || ''),
        holderName: String(a.holder_name || ''),
        openingBalance: Number(a.opening_balance || 0),
        createdAt: String(a.created_at || new Date().toISOString()),
      }));
      finChanged = true;
    }
  }

  const { data: fCatRows, error: fCatErr } = await fetchAllRowsBrowserSupabase(sb, 'finance_categories');
  if (fCatErr) failedTables.push({ tableName: 'finance_categories', error: fCatErr.message });
  else {
    syncedTables.push({ tableName: 'finance_categories', rowCount: fCatRows?.length || 0 });
    if (fCatRows && fCatRows.length > 0) {
      curFin.categories = fCatRows.map((c: Record<string, unknown>) => ({
        id: String(c.id),
        name: String(c.name || ''),
        type: c.type === 'pendapatan' ? 'pendapatan' : 'pengeluaran',
        description: String(c.description || ''),
        createdAt: String(c.created_at || new Date().toISOString()),
      }));
      finChanged = true;
    }
  }

  const { data: fTxRows, error: fTxErr } = await fetchAllRowsBrowserSupabase(sb, 'finance_transactions');
  if (fTxErr) failedTables.push({ tableName: 'finance_transactions', error: fTxErr.message });
  else {
    syncedTables.push({ tableName: 'finance_transactions', rowCount: fTxRows?.length || 0 });
    if (fTxRows && fTxRows.length > 0) {
      curFin.transactions = fTxRows.map((t: Record<string, unknown>) => ({
        id: String(t.id),
        date: String(t.tx_date || '').slice(0, 10),
        type: t.type === 'pendapatan' ? 'pendapatan' : 'pengeluaran',
        method: t.method === 'cash' ? 'cash' : 'transfer',
        categoryId: String(t.category_id || ''),
        categoryName: String(t.category_name || ''),
        accountId: t.account_id ? String(t.account_id) : undefined,
        title: String(t.title || ''),
        counterparty: String(t.counterparty || ''),
        bankAccount: String(t.bank_account || ''),
        referenceNo: String(t.reference_no || ''),
        amount: Number(t.amount || 0),
        notes: String(t.notes || ''),
        recordedBy: String(t.recorded_by || 'Admin Mode'),
        createdAt: String(t.created_at || new Date().toISOString()),
        updatedAt: String(t.updated_at || new Date().toISOString()),
      }));
      finChanged = true;
    }
  }

  const { data: fTrRows, error: fTrErr } = await fetchAllRowsBrowserSupabase(sb, 'finance_transfers');
  if (fTrErr) failedTables.push({ tableName: 'finance_transfers', error: fTrErr.message });
  else {
    syncedTables.push({ tableName: 'finance_transfers', rowCount: fTrRows?.length || 0 });
    if (fTrRows && fTrRows.length > 0) {
      curFin.transfers = fTrRows.map((tr: Record<string, unknown>) => ({
        id: String(tr.id),
        date: String(tr.transfer_date || '').slice(0, 10),
        fromAccountId: String(tr.from_account_id || ''),
        fromAccountName: String(tr.from_account_name || ''),
        toAccountId: String(tr.to_account_id || ''),
        toAccountName: String(tr.to_account_name || ''),
        amount: Number(tr.amount || 0),
        referenceNo: String(tr.reference_no || ''),
        notes: String(tr.notes || ''),
        recordedBy: String(tr.recorded_by || 'Admin Mode'),
        createdAt: String(tr.created_at || new Date().toISOString()),
      }));
      finChanged = true;
    }
  }

  if (finChanged && canApplyBrowserRemotePull('finance', startGenFin)) {
    writeStorageItem(LS_FINANCE_KEY, JSON.stringify(normalizeFinanceDb(curFin)));
  }

  const { data: secRows, error: secErr } = await sb
    .from('security_config')
    .select('*')
    .eq('id', 'default')
    .limit(1);
  if (secErr) failedTables.push({ tableName: 'security_config', error: secErr.message });
  else {
    syncedTables.push({ tableName: 'security_config', rowCount: secRows?.length || 0 });
    if (secRows && secRows.length > 0) {
      const sr = secRows[0] as Record<string, unknown>;
      if (typeof sr.admin_pin_sha256 === 'string' && /^[a-f0-9]{64}$/i.test(sr.admin_pin_sha256)) {
        const curSec = readSecurityCfg();
        const remoteAdmin1 = sr.admin_pin_sha256.toLowerCase();
        const remoteAttPin =
          typeof sr.attendance_pin_sha256 === 'string' &&
          /^[a-f0-9]{64}$/i.test(sr.attendance_pin_sha256)
            ? sr.attendance_pin_sha256.toLowerCase()
            : curSec.attendancePinSha256;
        const rawRemotePin2 =
          typeof sr.admin_pin_2_sha256 === 'string' &&
          /^[a-f0-9]{64}$/i.test(sr.admin_pin_2_sha256)
            ? sr.admin_pin_2_sha256.toLowerCase()
            : curSec.adminPin2Sha256;
        const nextPin2 =
          rawRemotePin2 &&
          rawRemotePin2 !== LEGACY_INVALID_FINANCE_2_PIN_SHA256 &&
          rawRemotePin2 !== remoteAdmin1 &&
          rawRemotePin2 !== remoteAttPin
            ? rawRemotePin2
            : DEFAULT_FINANCE_2_PIN_SHA256;
        writeStorageItem(
          LS_SECURITY_KEY,
          JSON.stringify({
            adminPinSha256: remoteAdmin1,
            adminPin2Sha256: nextPin2,
            attendancePinSha256: remoteAttPin,
            databasePinSha256:
              typeof sr.database_pin_sha256 === 'string' &&
              /^[a-f0-9]{64}$/i.test(sr.database_pin_sha256)
                ? sr.database_pin_sha256.toLowerCase()
                : undefined,
            updatedAt: String(sr.updated_at || new Date().toISOString()),
          })
        );
      }
    }
  }

  try {
    const faPulled = await pullFeatureAccessFromSupabaseBrowser(false);
    if (faPulled) {
      syncedTables.push({ tableName: 'app_settings(feature_access_v1)', rowCount: 1 });
    }
  } catch {
    // non-blocking
  }

  try {
    const actPulled = await pullActivityLogsFromSupabaseBrowser(false);
    if (actPulled) {
      syncedTables.push({ tableName: 'app_settings(activity_logs_v1)', rowCount: 1 });
    }
  } catch {
    // non-blocking
  }

  return { syncedTables, failedTables };
}

function canonicalClientAttSig(db: ClientAppDatabaseState): string {
  return JSON.stringify({
    settings: db.settings,
    employees: [...db.employees].sort((a, b) => a.id.localeCompare(b.id)),
    attendanceRecords: [...db.attendanceRecords].sort((a, b) => a.id.localeCompare(b.id)),
    lateSettlements: [...db.lateSettlements].sort((a, b) => a.id.localeCompare(b.id)),
    warningLetters: [...(db.warningLetters || [])].sort((a, b) => a.id.localeCompare(b.id)),
  });
}

function canonicalClientPaySig(db: PayrollDatabaseState): string {
  return JSON.stringify({
    settings: db.settings,
    profiles: [...db.profiles].sort((a, b) => a.employeeId.localeCompare(b.employeeId)),
    adjustments: [...db.adjustments].sort((a, b) => a.id.localeCompare(b.id)),
    salaryRaises: [...db.salaryRaises].sort((a, b) => a.id.localeCompare(b.id)),
    statuses: [...db.statuses].sort((a, b) => a.id.localeCompare(b.id)),
  });
}

function canonicalClientFinSig(db: FinanceDatabaseState): string {
  return JSON.stringify({
    accounts: [...db.accounts].sort((a, b) => a.id.localeCompare(b.id)),
    categories: [...db.categories].sort((a, b) => a.id.localeCompare(b.id)),
    transactions: [...db.transactions].sort((a, b) => a.id.localeCompare(b.id)),
    transfers: [...db.transfers].sort((a, b) => a.id.localeCompare(b.id)),
  });
}

async function pullBrowserScopeFromSupabase(
  scope: 'attendance' | 'payroll' | 'finance',
  notifyOnChange = false
): Promise<boolean> {
  const sb = getBrowserSupabaseClient();
  if (!sb) return false;

  if (scope === 'attendance') {
    const startGen = browserScopeWriteGen.attendance;
    const [settingsRes, empRes, attRes, lsetRes, wlRes] = await Promise.all([
      sb.from('app_settings').select('*').eq('id', 'default').limit(1),
      fetchAllRowsBrowserSupabase(sb, 'employees'),
      fetchAllRowsBrowserSupabase(sb, 'attendance_records'),
      fetchAllRowsBrowserSupabase(sb, 'late_settlements'),
      fetchAllRowsBrowserSupabase(sb, 'warning_letters'),
    ]);
    if (settingsRes.error || empRes.error || attRes.error || lsetRes.error) return false;
    const wlMissing =
      wlRes.error &&
      /(42P01|PGRST205|does not exist|Could not find the table)/i.test(wlRes.error.message);
    if (wlRes.error && !wlMissing) return false;
    const sRows = settingsRes.data || [];
    const eRows = empRes.data || [];
    const aRows = attRes.data || [];
    const lRows = lsetRes.data || [];
    const wRows = wlRes.error ? null : wlRes.data || [];
    if (
      sRows.length === 0 &&
      eRows.length === 0 &&
      aRows.length === 0 &&
      lRows.length === 0 &&
      (!wRows || wRows.length === 0)
    ) {
      return false;
    }
    const prev = readAttendanceDbSync();
    const next: ClientAppDatabaseState = {
      settings:
        sRows.length > 0
          ? (() => {
              const row = sRows[0] as Record<string, unknown>;
              const rawCp =
                row.company_profile && typeof row.company_profile === 'object'
                  ? (row.company_profile as Record<string, unknown>)
                  : undefined;
              return normalizeSettings({
                companyName: String(row.company_name || prev.settings.companyName),
                companySubtitle: String(row.company_subtitle || prev.settings.companySubtitle),
                lateDeductionPerMinute: Number(row.late_deduction_per_minute ?? 1000),
                mealAllowancePerDay:
                  rawCp && rawCp._mealAllowancePerDay !== undefined
                    ? Number(rawCp._mealAllowancePerDay)
                    : prev.settings.mealAllowancePerDay,
                shifts: Array.isArray(row.shifts)
                  ? (row.shifts as ShiftConfig[])
                  : prev.settings.shifts,
                companyProfile: rawCp
                  ? (rawCp as unknown as CompanyProfile)
                  : prev.settings.companyProfile,
                matrixColors:
                  rawCp && rawCp._matrixColors && typeof rawCp._matrixColors === 'object'
                    ? normalizeMatrixColors(rawCp._matrixColors as Partial<MatrixColorSettings>)
                    : prev.settings.matrixColors,
                financeWorkspaces:
                  rawCp && Array.isArray(rawCp._financeWorkspaces)
                    ? normalizeFinanceWorkspaces(rawCp._financeWorkspaces as FinanceWorkspaceConfig[])
                    : prev.settings.financeWorkspaces,
                activePeriodWarning:
                  rawCp && rawCp._activePeriodWarning && typeof rawCp._activePeriodWarning === 'object'
                    ? normalizeActivePeriodWarningSettings(
                        rawCp._activePeriodWarning as Partial<ActivePeriodWarningSettings>
                      )
                    : prev.settings.activePeriodWarning,
                appearance:
                  rawCp && rawCp._appearance && typeof rawCp._appearance === 'object'
                    ? normalizeAppAppearanceSettings(
                        rawCp._appearance as Partial<AppAppearanceSettings>
                      )
                    : prev.settings.appearance,
              });
            })()
          : prev.settings,
      employees: (() => {
        const firstSettingsRow = sRows[0] as Record<string, unknown> | undefined;
        const resignMetaMap = extractEmployeeResignMetaFromSettingsRowClient(firstSettingsRow);
        const trainingMetaMap = extractEmployeeTrainingMetaFromSettingsRowClient(firstSettingsRow);
        return eRows
          .map((e: Record<string, unknown>) =>
            mapSupabaseEmployeeRowClient(e, resignMetaMap, trainingMetaMap)
          )
          .sort((a, b) => a.employeeCode.localeCompare(b.employeeCode) || a.id.localeCompare(b.id));
      })(),
      attendanceRecords: aRows
        .map((a: Record<string, unknown>) => {
          const unpacked = unpackShiftFromNotes(String(a.notes || ''));
          const resolvedStatus =
            unpacked.statusTag || (a.status as AttendanceStatus) || 'hadir';
          const isSick = resolvedStatus === 'sakit';
          const canCarryLateProof =
            resolvedStatus === 'terlambat' || resolvedStatus === 'pulang_cepat';
          const resolvedSickPhoto =
            (a.sick_note_photo
              ? sanitizeProofPhotoDataUrl(String(a.sick_note_photo)) || undefined
              : undefined) ||
            (isSick && a.late_proof_photo
              ? sanitizeProofPhotoDataUrl(String(a.late_proof_photo)) || undefined
              : undefined);
          const resolvedLateProofPhoto =
            canCarryLateProof && a.late_proof_photo
              ? sanitizeProofPhotoDataUrl(String(a.late_proof_photo)) || undefined
              : undefined;
          return {
            id: String(a.id),
            employeeId: String(a.employee_id),
            employeeName: String(a.employee_name || ''),
            date: String(a.attendance_date || '').slice(0, 10),
            status: resolvedStatus,
            ...(unpacked.shiftName ? { shiftName: unpacked.shiftName } : {}),
            checkIn: String(a.check_in || ''),
            checkOut: String(a.check_out || ''),
            overtimeHours: Number(a.overtime_hours || 0),
            notes: unpacked.notes,
            lateReason: a.late_reason ? String(a.late_reason) : undefined,
            lateProofPhoto: resolvedLateProofPhoto,
            sickNotePhoto: resolvedSickPhoto,
            latePermitReason: a.late_permit_reason ? String(a.late_permit_reason) : undefined,
            latePermitEstimatedArrival: a.late_permit_estimated_arrival
              ? String(a.late_permit_estimated_arrival)
              : undefined,
            latePermitApprovedBy: a.late_permit_approved_by
              ? String(a.late_permit_approved_by)
              : undefined,
            recordedBy: String(a.recorded_by || 'Admin HR'),
            createdAt: String(a.created_at || new Date().toISOString()),
            updatedAt: String(a.updated_at || new Date().toISOString()),
          };
        })
        .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)),
      lateSettlements: lRows
        .map((s: Record<string, unknown>) => ({
          id: String(s.id),
          employeeId: String(s.employee_id),
          employeeName: String(s.employee_name || ''),
          yearMonth: String(s.year_month || ''),
          date: String(s.settlement_date || '').slice(0, 10),
          method: s.method === 'potongan_gaji' ? ('potongan_gaji' as const) : ('tambahan_jam_kerja' as const),
          minutesSettled: Number(s.minutes_settled || 0),
          extraWorkStart: s.extra_work_start ? String(s.extra_work_start) : undefined,
          extraWorkEnd: s.extra_work_end ? String(s.extra_work_end) : undefined,
          deductionAmount:
            s.deduction_amount !== null && s.deduction_amount !== undefined
              ? Number(s.deduction_amount)
              : undefined,
          notes: String(s.notes || ''),
          recordedBy: String(s.recorded_by || 'Admin HR'),
          createdAt: String(s.created_at || new Date().toISOString()),
        }))
        .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)),
      warningLetters: wRows
        ? wRows
            .map((w: Record<string, unknown>) => ({
              id: String(w.id),
              letterNumber: String(w.letter_number || ''),
              level:
                w.level === 'SP-2' || w.level === 'SP-3' || w.level === 'Umum'
                  ? (w.level as WarningLetterLevel)
                  : ('SP-1' as const),
              title: String(w.title || 'Surat Peringatan'),
              employeeId: String(w.employee_id || ''),
              employeeName: String(w.employee_name || ''),
              employeePosition: String(w.employee_position || ''),
              letterDate: String(w.letter_date || ''),
              city: String(w.city || ''),
              useBlankDate: Boolean(w.use_blank_date),
              companyHeaderName: String(w.company_header_name || ''),
              companyHeaderAddress: String(w.company_header_address || ''),
              companyHeaderLicense: String(w.company_header_license || ''),
              showLogo: Boolean(w.show_logo),
              recipientIntro: String(w.recipient_intro || ''),
              violationsIntro: String(w.violations_intro || ''),
              violations: Array.isArray(w.violations) ? w.violations.map(String) : [],
              closingParagraph1: String(w.closing_paragraph_1 || ''),
              closingParagraph2: String(w.closing_paragraph_2 || ''),
              recipientSignLabel: String(w.recipient_sign_label || 'Penerima SP'),
              issuerSignLabel: String(w.issuer_sign_label || 'Pembuat SP'),
              issuerName: String(w.issuer_name || 'Owner'),
              notes: String(w.notes || ''),
              recordedBy: String(w.recorded_by || 'Admin HR'),
              createdAt: String(w.created_at || new Date().toISOString()),
              updatedAt: String(w.updated_at || new Date().toISOString()),
            }))
            .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
        : prev.warningLetters || [],
    };
    if (!canApplyBrowserRemotePull('attendance', startGen)) {
      return false;
    }
    if (canonicalClientAttSig(prev) !== canonicalClientAttSig(next)) {
      writeStorageItem(LS_ATTENDANCE_KEY, JSON.stringify(next));
      if (notifyOnChange) notifyScopeRefresh('attendance', 'supabase');
      return true;
    }
    return false;
  }

  if (scope === 'payroll') {
    const startGen = browserScopeWriteGen.payroll;
    const [pSetRes, pProfRes, pAdjRes, pRaiseRes, pStatRes] = await Promise.all([
      sb.from('payroll_settings').select('*').eq('id', 'default').limit(1),
      fetchAllRowsBrowserSupabase(sb, 'payroll_profiles'),
      fetchAllRowsBrowserSupabase(sb, 'payroll_adjustments'),
      fetchAllRowsBrowserSupabase(sb, 'payroll_raises'),
      fetchAllRowsBrowserSupabase(sb, 'payroll_statuses'),
    ]);
    if (pSetRes.error || pProfRes.error || pAdjRes.error || pRaiseRes.error || pStatRes.error) return false;
    const pSetRows = pSetRes.data || [];
    const pProfRows = pProfRes.data || [];
    const pAdjRows = pAdjRes.data || [];
    const pRaiseRows = pRaiseRes.data || [];
    const pStatRows = pStatRes.data || [];
    if (
      pSetRows.length === 0 &&
      pProfRows.length === 0 &&
      pAdjRows.length === 0 &&
      pRaiseRows.length === 0 &&
      pStatRows.length === 0
    ) {
      return false;
    }
    const prev = readPayrollDbSync();
    const next: PayrollDatabaseState = {
      settings:
        pSetRows.length > 0
          ? normalizePayrollSettings({
              defaultOvertimeHourlyRate: Number((pSetRows[0] as Record<string, unknown>).default_overtime_hourly_rate ?? 25000),
              defaultAlphaDeductionPerDay: Number((pSetRows[0] as Record<string, unknown>).default_alpha_deduction_per_day ?? 150000),
              defaultIzinDeductionPerDay: Number((pSetRows[0] as Record<string, unknown>).default_izin_deduction_per_day ?? 0),
              autoDeductRemainingLate: Boolean((pSetRows[0] as Record<string, unknown>).auto_deduct_remaining_late),
              bpjsKesehatanPct: Number((pSetRows[0] as Record<string, unknown>).bpjs_kesehatan_pct ?? 1),
              bpjsKetenagakerjaanPct: Number((pSetRows[0] as Record<string, unknown>).bpjs_ketenagakerjaan_pct ?? 2),
              paydayDayOfMonth: Number((pSetRows[0] as Record<string, unknown>).payday_day_of_month ?? 25),
            })
          : prev.settings,
      profiles: pProfRows
        .map((p: Record<string, unknown>) => {
          const unpacked = unpackPayrollProfileNotes(String(p.notes || ''));
          return {
            employeeId: String(p.employee_id),
            baseSalary: Number(p.base_salary || 0),
            positionAllowance: Number(p.position_allowance || 0),
            transportMealAllowance: Number(p.transport_meal_allowance || 0),
            otherAllowance: Number(p.other_allowance || 0),
            overtimeHourlyRate: Number(p.overtime_hourly_rate || 25000),
            paydayDay: Number(p.payday_day || 25),
            bpjsKesehatanMode: unpacked.bpjsKesehatanMode,
            bpjsKesehatanValue: unpacked.bpjsKesehatanValue,
            bpjsTkMode: unpacked.bpjsTkMode,
            bpjsTkValue: unpacked.bpjsTkValue,
            fixedDeductions: unpacked.fixedDeductions,
            paymentMethod: p.payment_method === 'tunai' ? ('tunai' as const) : ('transfer' as const),
            bankName: String(p.bank_name || ''),
            bankAccountNumber: String(p.bank_account_number || ''),
            bankAccountHolder: String(p.bank_account_holder || ''),
            notes: unpacked.notes,
            updatedAt: String(p.updated_at || new Date().toISOString()),
          };
        })
        .sort((a, b) => a.employeeId.localeCompare(b.employeeId)),
      adjustments: pAdjRows
        .map((a: Record<string, unknown>) => ({
          id: String(a.id),
          employeeId: String(a.employee_id),
          employeeName: String(a.employee_name || ''),
          yearMonth: String(a.year_month || ''),
          type: (a.type as PayrollAdjustmentType) || 'bonus',
          title: String(a.title || ''),
          amount: Number(a.amount || 0),
          date: String(a.adjustment_date || '').slice(0, 10),
          notes: String(a.notes || ''),
          createdAt: String(a.created_at || new Date().toISOString()),
        }))
        .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)),
      salaryRaises: pRaiseRows
        .map((r: Record<string, unknown>) => ({
          id: String(r.id),
          employeeId: String(r.employee_id),
          employeeName: String(r.employee_name || ''),
          effectiveMonth: String(r.effective_month || ''),
          raiseDate: String(r.raise_date || '').slice(0, 10),
          method: r.method === 'persentase' ? ('persentase' as const) : ('nominal' as const),
          percentIncrease:
            r.percent_increase !== null && r.percent_increase !== undefined
              ? Number(r.percent_increase)
              : undefined,
          previousBaseSalary: Number(r.previous_base_salary || 0),
          newBaseSalary: Number(r.new_base_salary || 0),
          previousPositionAllowance: Number(r.previous_position_allowance || 0),
          newPositionAllowance: Number(r.new_position_allowance || 0),
          previousTransportMealAllowance: Number(r.previous_transport_meal_allowance || 0),
          newTransportMealAllowance: Number(r.new_transport_meal_allowance || 0),
          previousOtherAllowance: Number(r.previous_other_allowance || 0),
          newOtherAllowance: Number(r.new_other_allowance || 0),
          reason: String(r.reason || ''),
          notes: String(r.notes || ''),
          appliedToProfile: Boolean(r.applied_to_profile),
          createdAt: String(r.created_at || new Date().toISOString()),
        }))
        .sort((a, b) => a.raiseDate.localeCompare(b.raiseDate) || a.id.localeCompare(b.id)),
      statuses: pStatRows
        .map((s: Record<string, unknown>) => ({
          id: String(s.id),
          employeeId: String(s.employee_id),
          yearMonth: String(s.year_month || ''),
          status: (s.status as PayrollRecordStatus) || 'draft',
          paidAt: s.paid_at ? String(s.paid_at) : undefined,
          updatedAt: String(s.updated_at || new Date().toISOString()),
        }))
        .sort((a, b) => a.id.localeCompare(b.id)),
    };
    if (!canApplyBrowserRemotePull('payroll', startGen)) {
      return false;
    }
    if (canonicalClientPaySig(prev) !== canonicalClientPaySig(next)) {
      writeStorageItem(LS_PAYROLL_KEY, JSON.stringify(next));
      if (notifyOnChange) notifyScopeRefresh('payroll', 'supabase');
      return true;
    }
    return false;
  }

  const startGenFin = browserScopeWriteGen.finance;
  const [fAccRes, fCatRes, fTxRes, fTrRes] = await Promise.all([
    fetchAllRowsBrowserSupabase(sb, 'finance_accounts'),
    fetchAllRowsBrowserSupabase(sb, 'finance_categories'),
    fetchAllRowsBrowserSupabase(sb, 'finance_transactions'),
    fetchAllRowsBrowserSupabase(sb, 'finance_transfers'),
  ]);
  if (fAccRes.error || fCatRes.error || fTxRes.error || fTrRes.error) return false;
  const fAccRows = fAccRes.data || [];
  const fCatRows = fCatRes.data || [];
  const fTxRows = fTxRes.data || [];
  const fTrRows = fTrRes.data || [];
  if (fAccRows.length === 0 && fCatRows.length === 0 && fTxRows.length === 0 && fTrRows.length === 0) {
    return false;
  }
  const prev = readFinanceDbSync();
  const next = normalizeFinanceDb({
    accounts:
      fAccRows.length > 0
        ? fAccRows
            .map((a: Record<string, unknown>) => ({
              id: String(a.id),
              name: String(a.name || ''),
              kind: a.kind === 'cash' ? ('cash' as const) : ('rekening' as const),
              bankName: String(a.bank_name || ''),
              accountNumber: String(a.account_number || ''),
              holderName: String(a.holder_name || ''),
              openingBalance: Number(a.opening_balance || 0),
              createdAt: String(a.created_at || new Date().toISOString()),
            }))
            .sort((a, b) => a.id.localeCompare(b.id))
        : prev.accounts,
    categories:
      fCatRows.length > 0
        ? fCatRows
            .map((c: Record<string, unknown>) => ({
              id: String(c.id),
              name: String(c.name || ''),
              type: c.type === 'pendapatan' ? ('pendapatan' as const) : ('pengeluaran' as const),
              description: String(c.description || ''),
              createdAt: String(c.created_at || new Date().toISOString()),
            }))
            .sort((a, b) => a.id.localeCompare(b.id))
        : prev.categories,
    transactions: fTxRows
      .map((t: Record<string, unknown>) => ({
        id: String(t.id),
        date: String(t.tx_date || '').slice(0, 10),
        type: t.type === 'pendapatan' ? ('pendapatan' as const) : ('pengeluaran' as const),
        method: t.method === 'cash' ? ('cash' as const) : ('transfer' as const),
        categoryId: String(t.category_id || ''),
        categoryName: String(t.category_name || ''),
        accountId: t.account_id ? String(t.account_id) : undefined,
        title: String(t.title || ''),
        counterparty: String(t.counterparty || ''),
        bankAccount: String(t.bank_account || ''),
        referenceNo: String(t.reference_no || ''),
        amount: Number(t.amount || 0),
        notes: String(t.notes || ''),
        recordedBy: String(t.recorded_by || 'Admin Mode'),
        createdAt: String(t.created_at || new Date().toISOString()),
        updatedAt: String(t.updated_at || new Date().toISOString()),
      }))
      .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)),
    transfers: fTrRows
      .map((tr: Record<string, unknown>) => ({
        id: String(tr.id),
        date: String(tr.transfer_date || '').slice(0, 10),
        fromAccountId: String(tr.from_account_id || ''),
        fromAccountName: String(tr.from_account_name || ''),
        toAccountId: String(tr.to_account_id || ''),
        toAccountName: String(tr.to_account_name || ''),
        amount: Number(tr.amount || 0),
        referenceNo: String(tr.reference_no || ''),
        notes: String(tr.notes || ''),
        recordedBy: String(tr.recorded_by || 'Admin Mode'),
        createdAt: String(tr.created_at || new Date().toISOString()),
      }))
      .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)),
  });
  if (!canApplyBrowserRemotePull('finance', startGenFin)) {
    return false;
  }
  if (canonicalClientFinSig(prev) !== canonicalClientFinSig(next)) {
    writeStorageItem(LS_FINANCE_KEY, JSON.stringify(next));
    if (notifyOnChange) notifyScopeRefresh('finance', 'supabase');
    return true;
  }
  return false;
}

let browserRealtimeStarted = false;
function startBrowserSupabaseRealtimeSync(): void {
  if (browserRealtimeStarted || typeof window === 'undefined') return;
  const sb = getBrowserSupabaseClient();
  if (!sb) return;
  browserRealtimeStarted = true;

  try {
    sb.channel('karyapresensi-browser-realtime')
      .on('postgres_changes', { event: '*', schema: 'public' }, (payload) => {
        const tbl = String(payload.table || '');
        const scope: 'attendance' | 'payroll' | 'finance' = tbl.startsWith('payroll_')
          ? 'payroll'
          : tbl.startsWith('finance_')
            ? 'finance'
            : 'attendance';
        if (
          activeBrowserSyncCount[scope] > 0 ||
          activeBrowserDeleteCount > 0 ||
          Date.now() - lastBrowserWriteByScope[scope] < 1800
        ) {
          return;
        }
        void pullBrowserScopeFromSupabase(scope, true).catch(() => undefined);
      })
      .subscribe();
  } catch {
    // Non-blocking fallback to poller below
  }

  window.addEventListener('online', () => {
    for (const scope of ['attendance', 'payroll', 'finance'] as const) {
      if (browserRetryCountByScope[scope] > 0) {
        browserRetryCountByScope[scope] = 0;
        if (scope === 'attendance') enqueueBrowserAttendanceSync();
        else if (scope === 'payroll') enqueueBrowserPayrollSync();
        else enqueueBrowserFinanceSync();
      }
    }
  });

  window.setInterval(() => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
    const cfg = readDbConfig();
    if (cfg.engine !== 'supabase') return;
    for (const scope of ['attendance', 'payroll', 'finance'] as const) {
      if (
        activeBrowserSyncCount[scope] === 0 &&
        activeBrowserDeleteCount === 0 &&
        Date.now() - lastBrowserWriteByScope[scope] >= 1800
      ) {
        void pullBrowserScopeFromSupabase(scope, true).catch(() => undefined);
      }
    }
    void pullFeatureAccessFromSupabaseBrowser(true).catch(() => undefined);
    void pullActivityLogsFromSupabaseBrowser(true).catch(() => undefined);
  }, 4500);
}

async function ensureBrowserScopeFreshFromSupabase(
  scope: 'attendance' | 'payroll' | 'finance'
): Promise<void> {
  startBrowserSupabaseRealtimeSync();
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;
  if (
    activeBrowserSyncCount[scope] > 0 ||
    activeBrowserDeleteCount > 0 ||
    Date.now() - lastBrowserWriteByScope[scope] < 1800
  ) {
    return;
  }
  if (Date.now() - lastBrowserPullByScope[scope] < 650) {
    return;
  }
  const existing = inFlightBrowserPulls[scope];
  if (existing) {
    await existing;
    return;
  }

  const run = (async () => {
    try {
      await Promise.race([
        (async () => {
          await pullBrowserScopeFromSupabase(scope, false);
          lastBrowserPullByScope[scope] = Date.now();
        })(),
        new Promise<void>((resolve) => setTimeout(resolve, 3000)),
      ]);
    } catch {
      // Fallback cleanly to local storage cache
    } finally {
      delete inFlightBrowserPulls[scope];
    }
  })();

  inFlightBrowserPulls[scope] = run;
  await run;
}

let initialHydrationPromise: Promise<void> | null = null;
async function ensureClientHydratedOnce(): Promise<void> {
  startBrowserSupabaseRealtimeSync();
  if (readStorageItem(LS_ATTENDANCE_KEY)) return;
  if (!initialHydrationPromise) {
    initialHydrationPromise = (async () => {
      try {
        await Promise.race([
          pullAllFromSupabaseBrowser(),
          new Promise<void>((resolve) => setTimeout(resolve, 3500)),
        ]);
      } catch {
        // fallback cleanly to seed data
      }
      readAttendanceDbSync();
    })();
  }
  await initialHydrationPromise;
}

// ============================================================================
// ATTENDANCE & HR DIRECT CLIENT OPERATIONS
// ============================================================================

export async function clientFetchDatabaseState(): Promise<ClientAppDatabaseState> {
  await ensureClientHydratedOnce();
  await ensureBrowserScopeFreshFromSupabase('attendance');
  return readAttendanceDbSync();
}

function assertAttendanceAdminSession(token?: string): void {
  const effectiveToken = token ?? getAttendanceAdminToken() ?? '';
  requireClientSession(
    'attendanceAdmin',
    effectiveToken,
    'Mode Biasa hanya dapat melihat data. Masuk Mode Admin Absensi untuk input atau mengubah data.',
    'Sesi Admin Absensi telah berakhir. Silakan masuk kembali dengan PIN Absensi.'
  );
}

export async function clientCreateEmployee(
  payload: Omit<Employee, 'id' | 'createdAt' | 'updatedAt'>
): Promise<Employee> {
  await ensureClientHydratedOnce();
  assertAttendanceAdminSession();
  const db = readAttendanceDbSync();
  const cleanCode = String(payload.employeeCode || '').trim().toUpperCase().slice(0, 20);
  const cleanName = String(payload.name || '').trim().slice(0, 100);
  if (!cleanName || !cleanCode) {
    throw new HttpApiError(400, 'Nama dan kode karyawan wajib diisi.');
  }
  if (db.employees.some((e) => e.employeeCode.toLowerCase() === cleanCode.toLowerCase())) {
    throw new HttpApiError(400, `Kode karyawan "${cleanCode}" sudah digunakan.`);
  }
  if (
    payload.resignedAt !== undefined &&
    String(payload.resignedAt).trim() !== '' &&
    !normalizeResignDateStrClient(payload.resignedAt)
  ) {
    throw new HttpApiError(400, 'Format tanggal resign tidak valid (gunakan YYYY-MM-DD).');
  }
  if (
    payload.trainingEndDate !== undefined &&
    String(payload.trainingEndDate).trim() !== '' &&
    !normalizeResignDateStrClient(payload.trainingEndDate)
  ) {
    throw new HttpApiError(400, 'Format tanggal selesai training tidak valid (gunakan YYYY-MM-DD).');
  }
  const nextActive = payload.active !== undefined ? Boolean(payload.active) : true;
  const nextResignedAt = !nextActive
    ? normalizeResignDateStrClient(payload.resignedAt) || formatDateLocal(new Date())
    : '';
  const nextResignReason = !nextActive
    ? normalizeResignReasonStrClient(payload.resignReason)
    : '';
  const nextIsTraining = Boolean(payload.isTraining);
  const nextTrainingEndDate = nextIsTraining
    ? normalizeResignDateStrClient(payload.trainingEndDate)
    : '';
  const nowIso = new Date().toISOString();
  const newEmp: Employee = {
    id: `emp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    employeeCode: cleanCode,
    name: cleanName,
    department: String(payload.department || 'Operasional').trim().slice(0, 60),
    position: String(payload.position || 'Staf').trim().slice(0, 60),
    shiftName: String(payload.shiftName || 'Reguler').trim().slice(0, 40),
    shiftStart: String(payload.shiftStart || '08:00'),
    shiftEnd: String(payload.shiftEnd || '17:00'),
    offDays: Array.isArray(payload.offDays) ? payload.offDays.slice(0, 7) : [],
    customOffDates: Array.isArray(payload.customOffDates)
      ? payload.customOffDates.slice(0, 31)
      : [],
    active: nextActive,
    ...(nextResignedAt ? { resignedAt: nextResignedAt } : {}),
    ...(nextResignReason ? { resignReason: nextResignReason } : {}),
    ...(nextIsTraining ? { isTraining: true } : {}),
    ...(nextTrainingEndDate ? { trainingEndDate: nextTrainingEndDate } : {}),
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  db.employees.push(newEmp);
  writeAttendanceDbSync(db);
  appendClientActivityLog({
    category: 'karyawan',
    action: 'employee_created',
    actionKind: 'create',
    severity: 'info',
    summary: `Menambah karyawan baru ${newEmp.name} (${newEmp.employeeCode}, ${newEmp.department})${newEmp.isTraining ? ' [Masa Training · Tanpa Uang Makan]' : ''}.`,
    entityType: 'employee',
    entityId: newEmp.id,
    entityLabel: newEmp.name,
    httpMethod: 'POST',
    endpoint: '/api/employees',
    afterSnapshot: newEmp as unknown as Record<string, unknown>,
  });
  return newEmp;
}

export async function clientUpdateEmployee(
  employeeId: string,
  payload: Partial<Omit<Employee, 'id' | 'createdAt' | 'updatedAt'>>
): Promise<Employee> {
  await ensureClientHydratedOnce();
  assertAttendanceAdminSession();
  const db = readAttendanceDbSync();
  const idx = db.employees.findIndex((e) => e.id === employeeId);
  if (idx === -1) {
    throw new HttpApiError(404, 'Karyawan tidak ditemukan.');
  }
  const existing = db.employees[idx];
  const nextCode =
    payload.employeeCode !== undefined
      ? String(payload.employeeCode).trim().toUpperCase().slice(0, 20)
      : existing.employeeCode;
  const nextName =
    payload.name !== undefined ? String(payload.name).trim().slice(0, 100) : existing.name;

  if (!nextCode || !nextName) {
    throw new HttpApiError(400, 'Nama dan kode karyawan tidak boleh kosong.');
  }
  if (
    payload.resignedAt !== undefined &&
    String(payload.resignedAt).trim() !== '' &&
    !normalizeResignDateStrClient(payload.resignedAt)
  ) {
    throw new HttpApiError(400, 'Format tanggal resign tidak valid (gunakan YYYY-MM-DD).');
  }
  if (
    payload.trainingEndDate !== undefined &&
    String(payload.trainingEndDate).trim() !== '' &&
    !normalizeResignDateStrClient(payload.trainingEndDate)
  ) {
    throw new HttpApiError(400, 'Format tanggal selesai training tidak valid (gunakan YYYY-MM-DD).');
  }
  if (
    db.employees.some(
      (e) => e.id !== employeeId && e.employeeCode.toLowerCase() === nextCode.toLowerCase()
    )
  ) {
    throw new HttpApiError(400, `Kode karyawan "${nextCode}" sudah digunakan.`);
  }

  const nextActive = payload.active !== undefined ? Boolean(payload.active) : existing.active;
  const candidateResignedAt =
    payload.resignedAt !== undefined
      ? normalizeResignDateStrClient(payload.resignedAt)
      : normalizeResignDateStrClient(existing.resignedAt);
  const nextResignedAt = !nextActive ? candidateResignedAt || formatDateLocal(new Date()) : '';
  const nextResignReason = !nextActive
    ? payload.resignReason !== undefined
      ? normalizeResignReasonStrClient(payload.resignReason)
      : normalizeResignReasonStrClient(existing.resignReason)
    : '';
  const nextIsTraining =
    payload.isTraining !== undefined ? Boolean(payload.isTraining) : Boolean(existing.isTraining);
  const candidateTrainingEndDate =
    payload.trainingEndDate !== undefined
      ? normalizeResignDateStrClient(payload.trainingEndDate)
      : normalizeResignDateStrClient(existing.trainingEndDate);
  const nextTrainingEndDate = nextIsTraining ? candidateTrainingEndDate : '';

  const updated: Employee = {
    id: existing.id,
    employeeCode: nextCode,
    name: nextName,
    department:
      payload.department !== undefined
        ? String(payload.department).trim().slice(0, 60)
        : existing.department,
    position:
      payload.position !== undefined
        ? String(payload.position).trim().slice(0, 60)
        : existing.position,
    shiftName:
      payload.shiftName !== undefined
        ? String(payload.shiftName).trim().slice(0, 40)
        : existing.shiftName,
    shiftStart:
      payload.shiftStart !== undefined ? String(payload.shiftStart) : existing.shiftStart,
    shiftEnd: payload.shiftEnd !== undefined ? String(payload.shiftEnd) : existing.shiftEnd,
    offDays: Array.isArray(payload.offDays) ? payload.offDays.slice(0, 7) : existing.offDays,
    customOffDates: Array.isArray(payload.customOffDates)
      ? payload.customOffDates.slice(0, 31)
      : existing.customOffDates,
    active: nextActive,
    ...(nextResignedAt ? { resignedAt: nextResignedAt } : {}),
    ...(nextResignReason ? { resignReason: nextResignReason } : {}),
    ...(nextIsTraining ? { isTraining: true } : {}),
    ...(nextTrainingEndDate ? { trainingEndDate: nextTrainingEndDate } : {}),
    createdAt: existing.createdAt,
    updatedAt: new Date().toISOString(),
  };
  db.employees[idx] = updated;

  if (nextName !== existing.name) {
    db.attendanceRecords = db.attendanceRecords.map((r) =>
      r.employeeId === employeeId ? { ...r, employeeName: nextName } : r
    );
    db.lateSettlements = db.lateSettlements.map((s) =>
      s.employeeId === employeeId ? { ...s, employeeName: nextName } : s
    );
    db.warningLetters = (db.warningLetters || []).map((w) =>
      w.employeeId === employeeId ? { ...w, employeeName: nextName } : w
    );
    const payDb = readPayrollDbSync();
    let payTouched = false;
    payDb.profiles = payDb.profiles.map((p) => {
      if (p.employeeId === employeeId && p.bankAccountHolder === existing.name) {
        payTouched = true;
        return { ...p, bankAccountHolder: nextName };
      }
      return p;
    });
    payDb.adjustments = payDb.adjustments.map((a) => {
      if (a.employeeId === employeeId) {
        payTouched = true;
        return { ...a, employeeName: nextName };
      }
      return a;
    });
    payDb.salaryRaises = payDb.salaryRaises.map((sr) => {
      if (sr.employeeId === employeeId) {
        payTouched = true;
        return { ...sr, employeeName: nextName };
      }
      return sr;
    });
    if (payTouched) writePayrollDbSync(payDb);
  }

  writeAttendanceDbSync(db);
  const isNewlyResigned = existing.active && !updated.active;
  const isReactivated = !existing.active && updated.active;
  const isResignDateUpdated = !updated.active && existing.resignedAt !== updated.resignedAt;
  const isNewlyTraining = !existing.isTraining && Boolean(updated.isTraining);
  const isTrainingCompleted = Boolean(existing.isTraining) && !updated.isTraining;
  appendClientActivityLog({
    category: 'karyawan',
    action: isNewlyResigned
      ? 'employee_deactivated_resign'
      : isReactivated
        ? 'employee_reactivated'
        : isNewlyTraining
          ? 'employee_training_marked'
          : isTrainingCompleted
            ? 'employee_training_completed'
            : 'employee_updated',
    actionKind: 'update',
    severity: isNewlyResigned ? 'warning' : 'info',
    summary: isNewlyResigned
      ? `Menonaktifkan karyawan (Resign per ${updated.resignedAt || formatDateLocal(new Date())}): ${updated.name} (${updated.employeeCode})${updated.resignReason ? ` · ${updated.resignReason}` : ''}.`
      : isReactivated
        ? `Mengaktifkan kembali karyawan: ${updated.name} (${updated.employeeCode}).`
        : isResignDateUpdated
          ? `Mengubah tanggal resign karyawan ${updated.name} (${updated.employeeCode}) menjadi ${updated.resignedAt}.`
          : isNewlyTraining
            ? `Menandai karyawan dalam Masa Training (belum mendapat uang makan): ${updated.name} (${updated.employeeCode})${updated.trainingEndDate ? ` · s.d. ${updated.trainingEndDate}` : ''}.`
            : isTrainingCompleted
              ? `Menyelesaikan Masa Training karyawan ${updated.name} (${updated.employeeCode}) (berhak mendapat uang makan harian).`
              : `Memperbarui profil karyawan ${updated.name} (${updated.employeeCode}).`,
    entityType: 'employee',
    entityId: updated.id,
    entityLabel: updated.name,
    httpMethod: 'PUT',
    endpoint: `/api/employees/${employeeId}`,
    beforeSnapshot: existing as unknown as Record<string, unknown>,
    afterSnapshot: updated as unknown as Record<string, unknown>,
  });
  return updated;
}

export async function clientDeleteEmployee(employeeId: string): Promise<void> {
  await ensureClientHydratedOnce();
  assertAttendanceAdminSession();
  const db = readAttendanceDbSync();
  if (!db.employees.some((e) => e.id === employeeId)) {
    throw new HttpApiError(404, 'Karyawan tidak ditemukan.');
  }
  const deletedEmp = db.employees.find((e) => e.id === employeeId);
  db.employees = db.employees.filter((e) => e.id !== employeeId);
  db.attendanceRecords = db.attendanceRecords.filter((r) => r.employeeId !== employeeId);
  db.lateSettlements = db.lateSettlements.filter((s) => s.employeeId !== employeeId);
  writeAttendanceDbSync(db);
  appendClientActivityLog({
    category: 'karyawan',
    action: 'employee_deleted',
    actionKind: 'delete',
    severity: 'warning',
    summary: `Menghapus data karyawan ${deletedEmp?.name || employeeId}.`,
    entityType: 'employee',
    entityId: employeeId,
    entityLabel: deletedEmp?.name || employeeId,
    httpMethod: 'DELETE',
    endpoint: `/api/employees/${employeeId}`,
  });

  const payDb = readPayrollDbSync();
  const hadPayroll =
    payDb.profiles.some((p) => p.employeeId === employeeId) ||
    payDb.adjustments.some((a) => a.employeeId === employeeId) ||
    payDb.salaryRaises.some((r) => r.employeeId === employeeId) ||
    payDb.statuses.some((s) => s.employeeId === employeeId);
  if (hadPayroll) {
    payDb.profiles = payDb.profiles.filter((p) => p.employeeId !== employeeId);
    payDb.adjustments = payDb.adjustments.filter((a) => a.employeeId !== employeeId);
    payDb.salaryRaises = payDb.salaryRaises.filter((r) => r.employeeId !== employeeId);
    payDb.statuses = payDb.statuses.filter((s) => s.employeeId !== employeeId);
    writePayrollDbSync(payDb);
  }
  void deleteBrowserSupabaseRow('employees', employeeId);
}

export async function clientCreateAttendanceRecord(payload: {
  employeeId: string;
  date: string;
  status: AttendanceStatus;
  shiftName?: string;
  checkIn: string;
  checkOut: string;
  overtimeHours: number;
  notes: string;
  lateReason?: string;
  lateProofPhoto?: string;
  sickNotePhoto?: string;
  latePermitReason?: string;
  latePermitEstimatedArrival?: string;
  latePermitApprovedBy?: string;
}): Promise<AttendanceRecord> {
  await ensureClientHydratedOnce();
  assertAttendanceAdminSession();
  const db = readAttendanceDbSync();
  const dateStr = String(payload.date || '').slice(0, 10);
  if (!payload.employeeId || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr) || !payload.status) {
    throw new HttpApiError(400, 'Karyawan, tanggal, dan status absensi wajib diisi.');
  }
  const emp = db.employees.find((e) => e.id === payload.employeeId);
  if (!emp) {
    throw new HttpApiError(404, 'Karyawan tidak ditemukan.');
  }
  const nowIso = new Date().toISOString();
  const isLatePermit = payload.status === 'izin_terlambat';
  const isSickStatus = payload.status === 'sakit';
  const canCarryLateProof =
    payload.status === 'terlambat' || payload.status === 'pulang_cepat';
  const needsTime =
    payload.status === 'hadir' ||
    payload.status === 'terlambat' ||
    payload.status === 'pulang_cepat' ||
    isLatePermit;
  const cleanShiftName =
    payload.shiftName !== undefined
      ? String(payload.shiftName || '').trim().slice(0, 40)
      : undefined;
  const cleanNotes = unpackShiftFromNotes(String(payload.notes || '')).notes.slice(0, 300);
  const cleanLateReason = canCarryLateProof
    ? String(payload.lateReason || '').trim().slice(0, 300) || undefined
    : undefined;
  const cleanLateProofPhoto = canCarryLateProof
    ? sanitizeProofPhotoDataUrl(payload.lateProofPhoto) || undefined
    : undefined;

  const existingIdx = db.attendanceRecords.findIndex(
    (r) => r.employeeId === emp.id && r.date === dateStr
  );
  if (existingIdx >= 0) {
    const existing = db.attendanceRecords[existingIdx];
    const nextShiftName =
      cleanShiftName !== undefined ? cleanShiftName || undefined : existing.shiftName;
    const resolvedSickNotePhoto = isSickStatus
      ? payload.sickNotePhoto !== undefined
        ? sanitizeProofPhotoDataUrl(payload.sickNotePhoto) || undefined
        : existing.sickNotePhoto
      : undefined;
    const updatedRecord: AttendanceRecord = {
      ...existing,
      employeeName: emp.name,
      status: payload.status,
      shiftName: nextShiftName,
      checkIn: needsTime ? String(payload.checkIn || '') : '',
      checkOut: needsTime ? String(payload.checkOut || '') : '',
      overtimeHours: Math.max(0, Math.min(16, Number(payload.overtimeHours || 0))),
      notes: cleanNotes,
      lateReason: cleanLateReason,
      lateProofPhoto: cleanLateProofPhoto,
      sickNotePhoto: resolvedSickNotePhoto,
      latePermitReason: isLatePermit
        ? String(payload.latePermitReason || '').trim().slice(0, 200)
        : undefined,
      latePermitEstimatedArrival: isLatePermit
        ? String(payload.latePermitEstimatedArrival || '').trim().slice(0, 5)
        : undefined,
      latePermitApprovedBy: isLatePermit
        ? String(payload.latePermitApprovedBy || 'Admin HR').trim().slice(0, 80)
        : undefined,
      recordedBy: 'Admin HR',
      updatedAt: nowIso,
    };
    db.attendanceRecords[existingIdx] = updatedRecord;
    writeAttendanceDbSync(db);
    appendClientActivityLog({
      category: 'absensi',
      action: 'attendance_updated',
      actionKind: 'update',
      severity: 'info',
      summary: `Memperbarui absensi ${updatedRecord.employeeName} tanggal ${updatedRecord.date} (${updatedRecord.status}).`,
      entityType: 'attendance',
      entityId: updatedRecord.id,
      entityLabel: `${updatedRecord.employeeName} · ${updatedRecord.date}`,
      httpMethod: 'POST',
      endpoint: '/api/attendance',
    });
    return updatedRecord;
  }

  const cleanSickNotePhoto = isSickStatus
    ? sanitizeProofPhotoDataUrl(payload.sickNotePhoto) || undefined
    : undefined;

  const record: AttendanceRecord = {
    id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    employeeId: emp.id,
    employeeName: emp.name,
    date: dateStr,
    status: payload.status,
    ...(cleanShiftName ? { shiftName: cleanShiftName } : {}),
    checkIn: needsTime ? String(payload.checkIn || '') : '',
    checkOut: needsTime ? String(payload.checkOut || '') : '',
    overtimeHours: Math.max(0, Math.min(16, Number(payload.overtimeHours || 0))),
    notes: cleanNotes,
    ...(cleanLateReason ? { lateReason: cleanLateReason } : {}),
    ...(cleanLateProofPhoto ? { lateProofPhoto: cleanLateProofPhoto } : {}),
    ...(cleanSickNotePhoto ? { sickNotePhoto: cleanSickNotePhoto } : {}),
    ...(isLatePermit
      ? {
          latePermitReason: String(payload.latePermitReason || '').trim().slice(0, 200),
          latePermitEstimatedArrival: String(payload.latePermitEstimatedArrival || '')
            .trim()
            .slice(0, 5),
          latePermitApprovedBy: String(payload.latePermitApprovedBy || 'Admin HR')
            .trim()
            .slice(0, 80),
        }
      : {}),
    recordedBy: 'Admin HR',
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  db.attendanceRecords.push(record);
  writeAttendanceDbSync(db);
  appendClientActivityLog({
    category: 'absensi',
    action: 'attendance_created',
    actionKind: 'create',
    severity: 'info',
    summary: `Mencatat absensi ${record.employeeName} tanggal ${record.date} (${record.status}).`,
    entityType: 'attendance',
    entityId: record.id,
    entityLabel: `${record.employeeName} · ${record.date}`,
    httpMethod: 'POST',
    endpoint: '/api/attendance',
  });
  return record;
}

export async function clientUpdateAttendanceRecord(
  recordId: string,
  payload: {
    status?: AttendanceStatus;
    shiftName?: string;
    checkIn?: string;
    checkOut?: string;
    overtimeHours?: number;
    notes?: string;
    lateReason?: string;
    lateProofPhoto?: string;
    sickNotePhoto?: string;
    latePermitReason?: string;
    latePermitEstimatedArrival?: string;
    latePermitApprovedBy?: string;
  }
): Promise<AttendanceRecord> {
  await ensureClientHydratedOnce();
  assertAttendanceAdminSession();
  const db = readAttendanceDbSync();
  const idx = db.attendanceRecords.findIndex((r) => r.id === recordId);
  if (idx === -1) {
    throw new HttpApiError(404, 'Data absensi tidak ditemukan.');
  }
  const existing = db.attendanceRecords[idx];
  const nextStatus = payload.status ?? existing.status;
  const isLatePermit = nextStatus === 'izin_terlambat';
  const isSickStatus = nextStatus === 'sakit';
  const canCarryLateProof =
    nextStatus === 'terlambat' || nextStatus === 'pulang_cepat';
  const needsTime =
    nextStatus === 'hadir' ||
    nextStatus === 'terlambat' ||
    nextStatus === 'pulang_cepat' ||
    isLatePermit;

  const updated: AttendanceRecord = {
    ...existing,
    status: nextStatus,
    shiftName:
      payload.shiftName !== undefined
        ? String(payload.shiftName || '').trim().slice(0, 40) || undefined
        : existing.shiftName,
    checkIn: needsTime ? (payload.checkIn !== undefined ? String(payload.checkIn) : existing.checkIn) : '',
    checkOut: needsTime
      ? payload.checkOut !== undefined
        ? String(payload.checkOut)
        : existing.checkOut
      : '',
    overtimeHours:
      payload.overtimeHours !== undefined
        ? Math.max(0, Math.min(16, Number(payload.overtimeHours)))
        : existing.overtimeHours,
    notes:
      payload.notes !== undefined
        ? unpackShiftFromNotes(String(payload.notes)).notes.slice(0, 300)
        : existing.notes,
    lateReason: canCarryLateProof
      ? payload.lateReason !== undefined
        ? String(payload.lateReason).trim().slice(0, 300) || undefined
        : existing.lateReason
      : undefined,
    lateProofPhoto: canCarryLateProof
      ? payload.lateProofPhoto !== undefined
        ? sanitizeProofPhotoDataUrl(payload.lateProofPhoto) || undefined
        : existing.lateProofPhoto
      : undefined,
    sickNotePhoto: isSickStatus
      ? payload.sickNotePhoto !== undefined
        ? sanitizeProofPhotoDataUrl(payload.sickNotePhoto) || undefined
        : existing.sickNotePhoto
      : undefined,
    latePermitReason: isLatePermit
      ? payload.latePermitReason !== undefined
        ? String(payload.latePermitReason).trim().slice(0, 200)
        : existing.latePermitReason || ''
      : undefined,
    latePermitEstimatedArrival: isLatePermit
      ? payload.latePermitEstimatedArrival !== undefined
        ? String(payload.latePermitEstimatedArrival).trim().slice(0, 5)
        : existing.latePermitEstimatedArrival || ''
      : undefined,
    latePermitApprovedBy: isLatePermit
      ? payload.latePermitApprovedBy !== undefined
        ? String(payload.latePermitApprovedBy).trim().slice(0, 80)
        : existing.latePermitApprovedBy || 'Admin HR'
      : undefined,
    recordedBy: 'Admin HR',
    updatedAt: new Date().toISOString(),
  };
  db.attendanceRecords[idx] = updated;
  writeAttendanceDbSync(db);
  appendClientActivityLog({
    category: 'absensi',
    action: 'attendance_updated',
    actionKind: 'update',
    severity: 'info',
    summary: `Mengubah absensi ${updated.employeeName} tanggal ${updated.date} (${existing.status} → ${updated.status}).`,
    entityType: 'attendance',
    entityId: updated.id,
    entityLabel: `${updated.employeeName} · ${updated.date}`,
    httpMethod: 'PUT',
    endpoint: `/api/attendance/${recordId}`,
  });
  return updated;
}

export async function clientDeleteAttendanceRecord(recordId: string): Promise<void> {
  await ensureClientHydratedOnce();
  assertAttendanceAdminSession();
  const db = readAttendanceDbSync();
  const target = db.attendanceRecords.find((r) => r.id === recordId);
  db.attendanceRecords = db.attendanceRecords.filter((r) => r.id !== recordId);
  writeAttendanceDbSync(db);
  appendClientActivityLog({
    category: 'absensi',
    action: 'attendance_deleted',
    actionKind: 'delete',
    severity: 'warning',
    summary: `Menghapus catatan absensi ${target ? `${target.employeeName} (${target.date})` : recordId}.`,
    entityType: 'attendance',
    entityId: recordId,
    entityLabel: target ? `${target.employeeName} · ${target.date}` : recordId,
    httpMethod: 'DELETE',
    endpoint: `/api/attendance/${recordId}`,
  });
  void deleteBrowserSupabaseRow('attendance_records', recordId);
  if (target) {
    void (async () => {
      try {
        const sb = getBrowserSupabaseClient();
        if (!sb) return;
        await sb
          .from('attendance_records')
          .delete()
          .eq('employee_id', target.employeeId)
          .eq('attendance_date', target.date);
      } catch {
        // non-blocking remote delete
      }
    })();
  }
}

export async function clientBulkMarkScheduledOffDays(
  date: string
): Promise<{ createdCount: number }> {
  await ensureClientHydratedOnce();
  assertAttendanceAdminSession();
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new HttpApiError(400, 'Tanggal tidak valid.');
  }
  const db = readAttendanceDbSync();
  const parts = date.split('-').map(Number);
  const dow = new Date(parts[0], parts[1] - 1, parts[2]).getDay();
  const nowIso = new Date().toISOString();
  let createdCount = 0;

  for (const emp of db.employees) {
    if (!emp.active) continue;
    const isOff = emp.offDays.includes(dow) || emp.customOffDates.includes(date);
    if (!isOff) continue;
    if (db.attendanceRecords.some((r) => r.employeeId === emp.id && r.date === date)) continue;
    db.attendanceRecords.push({
      id: `att_off_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      employeeId: emp.id,
      employeeName: emp.name,
      date,
      status: 'libur',
      checkIn: '',
      checkOut: '',
      overtimeHours: 0,
      notes: emp.customOffDates.includes(date)
        ? 'Libur khusus terjadwal (otomatis admin)'
        : 'Libur mingguan terjadwal (otomatis admin)',
      recordedBy: 'Admin HR',
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    createdCount += 1;
  }
  writeAttendanceDbSync(db);
  appendClientActivityLog({
    category: 'absensi',
    action: 'attendance_bulk_off_days',
    actionKind: 'create',
    severity: 'info',
    summary: `Menandai libur terjadwal otomatis tanggal ${date} untuk ${createdCount} karyawan.`,
    entityType: 'attendance',
    entityLabel: date,
    httpMethod: 'POST',
    endpoint: '/api/attendance/bulk-off-days',
    metadata: { date, createdCount },
  });
  return { createdCount };
}

export async function clientCreateLateSettlement(payload: {
  employeeId: string;
  yearMonth: string;
  date: string;
  method: LateSettlementMethod;
  minutesSettled: number;
  extraWorkStart?: string;
  extraWorkEnd?: string;
  deductionAmount?: number;
  notes: string;
}): Promise<LateSettlement> {
  await ensureClientHydratedOnce();
  assertAttendanceAdminSession();
  const db = readAttendanceDbSync();
  const emp = db.employees.find((e) => e.id === payload.employeeId);
  if (!emp) throw new HttpApiError(404, 'Karyawan tidak ditemukan.');
  const minutes = Math.round(Number(payload.minutesSettled || 0));
  if (!Number.isFinite(minutes) || minutes <= 0 || minutes > 10000) {
    throw new HttpApiError(400, 'Jumlah menit yang diganti harus lebih dari 0.');
  }
  const isSalary = payload.method === 'potongan_gaji';
  const settlement: LateSettlement = {
    id: `lset_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    employeeId: emp.id,
    employeeName: emp.name,
    yearMonth: String(payload.yearMonth).slice(0, 7),
    date: String(payload.date).slice(0, 10),
    method: payload.method,
    minutesSettled: minutes,
    extraWorkStart: !isSalary && payload.extraWorkStart ? String(payload.extraWorkStart).slice(0, 5) : undefined,
    extraWorkEnd: !isSalary && payload.extraWorkEnd ? String(payload.extraWorkEnd).slice(0, 5) : undefined,
    deductionAmount: isSalary
      ? Math.max(0, Math.round(Number(payload.deductionAmount || 0)))
      : undefined,
    notes: String(payload.notes || '').trim().slice(0, 300),
    recordedBy: 'Admin HR',
    createdAt: new Date().toISOString(),
  };
  db.lateSettlements.push(settlement);
  writeAttendanceDbSync(db);
  appendClientActivityLog({
    category: 'absensi',
    action: 'late_settlement_created',
    actionKind: 'create',
    severity: 'info',
    summary: `Mencatat penyelesaian terlambat ${settlement.employeeName} (${settlement.minutesSettled} menit · ${settlement.method}).`,
    entityType: 'late_settlement',
    entityId: settlement.id,
    entityLabel: settlement.employeeName,
    httpMethod: 'POST',
    endpoint: '/api/late-settlements',
  });
  return settlement;
}

export async function clientDeleteLateSettlement(settlementId: string): Promise<void> {
  await ensureClientHydratedOnce();
  assertAttendanceAdminSession();
  const db = readAttendanceDbSync();
  const target = db.lateSettlements.find((s) => s.id === settlementId);
  db.lateSettlements = db.lateSettlements.filter((s) => s.id !== settlementId);
  writeAttendanceDbSync(db);
  appendClientActivityLog({
    category: 'absensi',
    action: 'late_settlement_deleted',
    actionKind: 'delete',
    severity: 'warning',
    summary: `Menghapus penyelesaian terlambat ${target ? target.employeeName : settlementId}.`,
    entityType: 'late_settlement',
    entityId: settlementId,
    entityLabel: target?.employeeName || settlementId,
    httpMethod: 'DELETE',
    endpoint: `/api/late-settlements/${settlementId}`,
  });
  void deleteBrowserSupabaseRow('late_settlements', settlementId);
}

function normalizeWarningLetterClientInput(
  payload: Partial<WarningLetter>,
  existing?: WarningLetter
): WarningLetter {
  const nowIso = new Date().toISOString();
  const level: WarningLetterLevel =
    payload.level === 'SP-2' || payload.level === 'SP-3' || payload.level === 'Umum'
      ? payload.level
      : payload.level === 'SP-1'
        ? 'SP-1'
        : existing?.level || 'SP-1';
  const violations = Array.isArray(payload.violations)
    ? payload.violations
        .map((v) => String(v || '').trim().slice(0, 350))
        .filter(Boolean)
        .slice(0, 25)
    : existing?.violations || [];
  const employeeName = String(
    payload.employeeName !== undefined ? payload.employeeName : existing?.employeeName || ''
  )
    .trim()
    .slice(0, 100);
  const letterNumber = String(
    payload.letterNumber !== undefined ? payload.letterNumber : existing?.letterNumber || ''
  )
    .trim()
    .slice(0, 80);
  if (!employeeName) {
    throw new HttpApiError(400, 'Nama penerima Surat Peringatan wajib diisi.');
  }
  if (!letterNumber) {
    throw new HttpApiError(400, 'Nomor Surat Peringatan wajib diisi.');
  }
  if (violations.length === 0) {
    throw new HttpApiError(400, 'Minimal satu poin pelanggaran harus dicantumkan.');
  }

  return {
    id: existing?.id || `sp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    letterNumber,
    level,
    title:
      String(payload.title !== undefined ? payload.title : existing?.title || 'Surat Peringatan')
        .trim()
        .slice(0, 80) || 'Surat Peringatan',
    employeeId:
      String(payload.employeeId !== undefined ? payload.employeeId : existing?.employeeId || 'manual')
        .trim()
        .slice(0, 128) || 'manual',
    employeeName,
    employeePosition: String(
      payload.employeePosition !== undefined
        ? payload.employeePosition
        : existing?.employeePosition || ''
    )
      .trim()
      .slice(0, 100),
    letterDate: String(
      payload.letterDate !== undefined ? payload.letterDate : existing?.letterDate || ''
    )
      .trim()
      .slice(0, 10),
    city: String(payload.city !== undefined ? payload.city : existing?.city || '')
      .trim()
      .slice(0, 80),
    useBlankDate:
      payload.useBlankDate !== undefined
        ? Boolean(payload.useBlankDate)
        : Boolean(existing?.useBlankDate),
    companyHeaderName: String(
      payload.companyHeaderName !== undefined
        ? payload.companyHeaderName
        : existing?.companyHeaderName || ''
    )
      .trim()
      .slice(0, 120),
    companyHeaderAddress: String(
      payload.companyHeaderAddress !== undefined
        ? payload.companyHeaderAddress
        : existing?.companyHeaderAddress || ''
    )
      .trim()
      .slice(0, 260),
    companyHeaderLicense: String(
      payload.companyHeaderLicense !== undefined
        ? payload.companyHeaderLicense
        : existing?.companyHeaderLicense || ''
    )
      .trim()
      .slice(0, 120),
    showLogo:
      payload.showLogo !== undefined ? Boolean(payload.showLogo) : Boolean(existing?.showLogo),
    recipientIntro: String(
      payload.recipientIntro !== undefined
        ? payload.recipientIntro
        : existing?.recipientIntro || ''
    )
      .trim()
      .slice(0, 300),
    violationsIntro: String(
      payload.violationsIntro !== undefined
        ? payload.violationsIntro
        : existing?.violationsIntro || ''
    )
      .trim()
      .slice(0, 350),
    violations,
    closingParagraph1: String(
      payload.closingParagraph1 !== undefined
        ? payload.closingParagraph1
        : existing?.closingParagraph1 || ''
    )
      .trim()
      .slice(0, 700),
    closingParagraph2: String(
      payload.closingParagraph2 !== undefined
        ? payload.closingParagraph2
        : existing?.closingParagraph2 || ''
    )
      .trim()
      .slice(0, 400),
    recipientSignLabel:
      String(
        payload.recipientSignLabel !== undefined
          ? payload.recipientSignLabel
          : existing?.recipientSignLabel || 'Penerima SP'
      )
        .trim()
        .slice(0, 60) || 'Penerima SP',
    issuerSignLabel:
      String(
        payload.issuerSignLabel !== undefined
          ? payload.issuerSignLabel
          : existing?.issuerSignLabel || 'Pembuat SP'
      )
        .trim()
        .slice(0, 60) || 'Pembuat SP',
    issuerName:
      String(payload.issuerName !== undefined ? payload.issuerName : existing?.issuerName || 'Owner')
        .trim()
        .slice(0, 100) || 'Owner',
    notes: String(payload.notes !== undefined ? payload.notes : existing?.notes || '')
      .trim()
      .slice(0, 300),
    recordedBy: 'Admin HR',
    createdAt: existing?.createdAt || nowIso,
    updatedAt: nowIso,
  };
}

export async function clientCreateWarningLetter(
  payload: Omit<WarningLetter, 'id' | 'recordedBy' | 'createdAt' | 'updatedAt'>
): Promise<WarningLetter> {
  await ensureClientHydratedOnce();
  assertAttendanceAdminSession();
  const db = readAttendanceDbSync();
  const letter = normalizeWarningLetterClientInput(payload);
  db.warningLetters = [letter, ...(db.warningLetters || [])];
  writeAttendanceDbSync(db);
  appendClientActivityLog({
    category: 'surat_peringatan',
    action: 'warning_letter_created',
    actionKind: 'create',
    severity: 'warning',
    summary: `Membuat ${letter.level} (${letter.letterNumber}) untuk ${letter.employeeName}.`,
    entityType: 'warning_letter',
    entityId: letter.id,
    entityLabel: `${letter.letterNumber} · ${letter.employeeName}`,
    httpMethod: 'POST',
    endpoint: '/api/warning-letters',
  });
  return letter;
}

export async function clientUpdateWarningLetter(
  letterId: string,
  payload: Partial<Omit<WarningLetter, 'id' | 'createdAt' | 'updatedAt'>>
): Promise<WarningLetter> {
  await ensureClientHydratedOnce();
  assertAttendanceAdminSession();
  const db = readAttendanceDbSync();
  const list = db.warningLetters || [];
  const idx = list.findIndex((w) => w.id === letterId);
  if (idx === -1) {
    throw new HttpApiError(404, 'Surat Peringatan tidak ditemukan.');
  }
  const updated = normalizeWarningLetterClientInput(payload, list[idx]);
  list[idx] = updated;
  db.warningLetters = list;
  writeAttendanceDbSync(db);
  appendClientActivityLog({
    category: 'surat_peringatan',
    action: 'warning_letter_updated',
    actionKind: 'update',
    severity: 'info',
    summary: `Memperbarui ${updated.level} (${updated.letterNumber}) milik ${updated.employeeName}.`,
    entityType: 'warning_letter',
    entityId: updated.id,
    entityLabel: `${updated.letterNumber} · ${updated.employeeName}`,
    httpMethod: 'PUT',
    endpoint: `/api/warning-letters/${letterId}`,
  });
  return updated;
}

export async function clientDeleteWarningLetter(letterId: string): Promise<void> {
  await ensureClientHydratedOnce();
  assertAttendanceAdminSession();
  const db = readAttendanceDbSync();
  const target = (db.warningLetters || []).find((w) => w.id === letterId);
  db.warningLetters = (db.warningLetters || []).filter((w) => w.id !== letterId);
  writeAttendanceDbSync(db);
  appendClientActivityLog({
    category: 'surat_peringatan',
    action: 'warning_letter_deleted',
    actionKind: 'delete',
    severity: 'warning',
    summary: `Menghapus arsip ${target ? `${target.level} (${target.letterNumber}) · ${target.employeeName}` : letterId}.`,
    entityType: 'warning_letter',
    entityId: letterId,
    entityLabel: target ? target.letterNumber : letterId,
    httpMethod: 'DELETE',
    endpoint: `/api/warning-letters/${letterId}`,
  });
  void deleteBrowserSupabaseRow('warning_letters', letterId);
}

const CLIENT_MAX_ACTIVITY_LOGS = 3000;
const CLIENT_ACTIVITY_SUPABASE_ROW_ID = 'activity_logs_v1';
let clientActivitySyncTimer: number | null = null;

function readActivityLogsClearedBeforeIso(): string {
  const raw = readStorageItem(LS_ACTIVITY_CLEARED_BEFORE_KEY);
  return raw && /^\d{4}-\d{2}-\d{2}T/.test(raw) ? raw : '';
}

function writeActivityLogsClearedBeforeIso(iso: string): void {
  writeStorageItem(LS_ACTIVITY_CLEARED_BEFORE_KEY, iso || '');
}

function inferClientActionKind(
  explicitKind: ActivityLogActionKind | undefined,
  action: string,
  category: ActivityLogCategory,
  httpMethod?: string
): ActivityLogActionKind {
  if (explicitKind) return explicitKind;
  const a = String(action || '').toLowerCase();
  const m = String(httpMethod || '').toUpperCase();
  if (category === 'autentikasi' || a.includes('unlock') || a.includes('lock') || a.includes('pin')) {
    return 'auth';
  }
  if (a.startsWith('print_') || a.includes('print')) return 'print';
  if (category === 'ekspor_cetak' || a.includes('export') || a.includes('backup_exported') || a.includes('downloaded')) {
    return 'export';
  }
  if (a.includes('navigation') || a.includes('viewed') || a.includes('opened')) return 'view';
  if (m === 'DELETE' || a.includes('delete') || a.includes('revoke') || a.includes('terminate') || a.includes('cancel') || a.includes('reset') || a.includes('clear')) {
    return 'delete';
  }
  if (m === 'PUT' || m === 'PATCH' || a.includes('update') || a.includes('change') || a.includes('edit') || a.includes('save') || a.includes('redeem')) {
    return 'update';
  }
  if (m === 'POST' || a.includes('create') || a.includes('add') || a.includes('pay_') || a.includes('issue') || a.includes('bulk')) {
    return 'create';
  }
  return 'system';
}

function inferClientLocationFromEndpoint(endpoint?: string): string {
  const ep = String(endpoint || '').toLowerCase();
  if (!ep) return getClientAuditLocation();
  if (ep.includes('/superuser')) return 'Kelola Kunci & Kontak Developer';
  if (ep.includes('/activation-orders') || ep.includes('/feature-vouchers')) return 'Modal Aktivasi & Pembelian Kode';
  if (ep.includes('/activity-logs')) return 'Log Aktivitas Superuser';
  if (ep.includes('/appearance')) return 'Modal Tema & Gaya Font Global';
  if (ep.includes('/warning-letters')) return 'Surat Peringatan (SP)';
  if (ep.includes('/late-settlements')) return 'Rekap & Penyelesaian Terlambat';
  if (ep.includes('/attendance')) return 'Matriks Daftar Hadir';
  if (ep.includes('/employees')) return 'Manajemen Karyawan & Jadwal';
  if (ep.includes('/payroll')) return 'Rekap Gaji & Penggajian';
  if (ep.includes('/finance')) return 'Keuangan & Buku Kas';
  if (ep.includes('/database')) return 'Pengaturan Database';
  if (ep.includes('/admin-mode')) return 'Modal Otorisasi PIN';
  if (ep.includes('/settings') || ep.includes('/backup') || ep.includes('/restore') || ep.includes('/reset-data')) {
    return 'Pengaturan Sistem';
  }
  return getClientAuditLocation();
}

function readClientActivityLogsSync(): ActivityLogEntry[] {
  const raw = readStorageItem(LS_ACTIVITY_LOGS_KEY);
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed as ActivityLogEntry[];
    } catch {
      // ignore parse failure
    }
  }
  return [];
}

function mergeClientActivityLogLists(
  localLogs: ActivityLogEntry[],
  remoteLogs: ActivityLogEntry[],
  clearedBeforeIso: string
): ActivityLogEntry[] {
  const map = new Map<string, ActivityLogEntry>();
  const cutoffMs = clearedBeforeIso ? Date.parse(clearedBeforeIso) : 0;
  for (const list of [remoteLogs, localLogs]) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (!item || !item.id || !item.timestamp) continue;
      if (cutoffMs && item.action !== 'clear_activity_logs') {
        const ts = Date.parse(item.timestamp);
        if (Number.isFinite(ts) && ts < cutoffMs) continue;
      }
      const existing = map.get(item.id);
      if (!existing || (item.timestamp || '') >= (existing.timestamp || '')) {
        map.set(item.id, item);
      }
    }
  }
  return Array.from(map.values())
    .sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''))
    .slice(0, CLIENT_MAX_ACTIVITY_LOGS);
}

function compactClientLogsForSupabase(logs: ActivityLogEntry[]): ActivityLogEntry[] {
  return logs.slice(0, 1200).map((item) => {
    const copy = { ...item };
    delete copy.beforeSnapshot;
    delete copy.afterSnapshot;
    return copy;
  });
}

async function syncActivityLogsToSupabaseBrowser(logs?: ActivityLogEntry[]): Promise<void> {
  const sb = getBrowserSupabaseClient();
  if (!sb) return;
  const targetLogs = compactClientLogsForSupabase(logs || readClientActivityLogsSync());
  const clearedBeforeIso = readActivityLogsClearedBeforeIso();
  const nowIso = new Date().toISOString();
  try {
    const res = await upsertBrowserSupabase(sb, 'app_settings', [
      {
        id: CLIENT_ACTIVITY_SUPABASE_ROW_ID,
        company_name: 'ACTIVITY_LOGS_V1',
        company_subtitle: 'SYSTEM_ACTIVITY_LOGS',
        late_deduction_per_minute: 0,
        shifts: [],
        company_profile: {
          version: 1,
          updatedAt: nowIso,
          clearedBeforeIso,
          logs: targetLogs,
        },
        updated_at: nowIso,
      },
    ]);
    if (!res.error) {
      lastBrowserActivityLogsRemoteUpdatedAt = nowIso;
    }
  } catch {
    // non-blocking remote sync
  }
}

function queueClientActivityLogsSyncToSupabase(): void {
  if (typeof window === 'undefined') return;
  if (clientActivitySyncTimer) {
    window.clearTimeout(clientActivitySyncTimer);
  }
  clientActivitySyncTimer = window.setTimeout(() => {
    clientActivitySyncTimer = null;
    void syncActivityLogsToSupabaseBrowser();
  }, 550);
}

async function pullActivityLogsFromSupabaseBrowser(notifyOnChange = false): Promise<boolean> {
  const sb = getBrowserSupabaseClient();
  if (!sb) return false;
  try {
    const localLogs = readClientActivityLogsSync();
    // Lightweight version check first so 4.5s polling never re-downloads ~1MB unnecessarily
    const metaRes = await sb
      .from('app_settings')
      .select('id, updated_at')
      .eq('id', CLIENT_ACTIVITY_SUPABASE_ROW_ID)
      .limit(1);
    if (metaRes.error || !metaRes.data || metaRes.data.length === 0) return false;
    const remoteUpdatedAt = String((metaRes.data[0] as Record<string, unknown>).updated_at || '');
    if (
      remoteUpdatedAt &&
      remoteUpdatedAt === lastBrowserActivityLogsRemoteUpdatedAt &&
      localLogs.length > 0
    ) {
      return false;
    }

    const { data, error } = await sb
      .from('app_settings')
      .select('id, company_profile, updated_at')
      .eq('id', CLIENT_ACTIVITY_SUPABASE_ROW_ID)
      .limit(1);
    if (error || !data || data.length === 0) return false;
    if (remoteUpdatedAt) {
      lastBrowserActivityLogsRemoteUpdatedAt = remoteUpdatedAt;
    }
    const raw = (data[0] as Record<string, unknown>).company_profile as
      | { logs?: ActivityLogEntry[]; clearedBeforeIso?: string }
      | undefined;
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.logs)) return false;

    const remoteCleared =
      typeof raw.clearedBeforeIso === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(raw.clearedBeforeIso)
        ? raw.clearedBeforeIso
        : '';
    const localCleared = readActivityLogsClearedBeforeIso();
    const effectiveCleared =
      remoteCleared && (!localCleared || remoteCleared > localCleared)
        ? remoteCleared
        : localCleared;
    if (effectiveCleared !== localCleared) {
      writeActivityLogsClearedBeforeIso(effectiveCleared);
    }

    const merged = mergeClientActivityLogLists(localLogs, raw.logs, effectiveCleared);
    const prevTop = localLogs[0]?.id || '';
    const nextTop = merged[0]?.id || '';
    const changed = merged.length !== localLogs.length || prevTop !== nextTop;
    if (changed) {
      writeStorageItem(
        LS_ACTIVITY_LOGS_KEY,
        JSON.stringify(merged.slice(0, CLIENT_MAX_ACTIVITY_LOGS))
      );
      if (notifyOnChange) {
        notifyScopeRefresh('activity', 'supabase');
      }
    }
    return changed;
  } catch {
    return false;
  }
}

function writeClientActivityLogsSync(
  logs: ActivityLogEntry[],
  opts?: { skipRemoteSync?: boolean }
): void {
  writeStorageItem(
    LS_ACTIVITY_LOGS_KEY,
    JSON.stringify(logs.slice(0, CLIENT_MAX_ACTIVITY_LOGS))
  );
  notifyScopeRefresh('activity');
  if (!opts?.skipRemoteSync) {
    queueClientActivityLogsSyncToSupabase();
  }
}

function resolveClientActorContext(
  attendanceToken?: string,
  financeToken?: string
): {
  actorRole: ActivityLogEntry['actorRole'];
  actorLabel: string;
  authMethod: string;
  financeWorkspaceId?: FinanceWorkspaceId;
} {
  const tokAtt = String(attendanceToken || getAttendanceAdminToken() || '').trim();
  const tokFin = String(financeToken || getFinanceAdminToken() || '').trim();
  const sessions = readSessions();
  const now = Date.now();
  const attValid = Boolean(tokAtt && sessions.attendanceAdmin[tokAtt] && sessions.attendanceAdmin[tokAtt] > now);
  const finValid = Boolean(tokFin && sessions.admin[tokFin] && sessions.admin[tokFin] > now);

  if (
    (attValid && superuserClientAdminTokens.has(tokAtt)) ||
    (finValid && superuserClientAdminTokens.has(tokFin))
  ) {
    return {
      actorRole: 'superuser',
      actorLabel: 'Superuser',
      authMethod: 'PIN Superuser',
    };
  }
  if (finValid) {
    const ws = clientFinanceTokenWorkspaces.get(tokFin);
    const finWs: FinanceWorkspaceId = ws === 'akun_2' ? 'akun_2' : 'akun_1';
    return {
      actorRole: finWs === 'akun_2' ? 'admin_keuangan_2' : 'admin_keuangan_1',
      actorLabel: finWs === 'akun_2' ? 'Admin Keuangan (Akun 2)' : 'Admin Keuangan (Akun 1)',
      authMethod: finWs === 'akun_2' ? 'PIN Keuangan Akun 2' : 'PIN Keuangan Akun 1',
      financeWorkspaceId: finWs,
    };
  }
  if (attValid) {
    return {
      actorRole: 'admin_absensi',
      actorLabel: 'Admin Absensi & Pengaturan',
      authMethod: 'PIN Admin Absensi',
    };
  }
  return {
    actorRole: 'biasa',
    actorLabel: 'Pengguna Aplikasi',
    authMethod: 'Mode Standar',
  };
}

function appendClientActivityLog(
  entry: Omit<
    ActivityLogEntry,
    | 'id'
    | 'timestamp'
    | 'actorRole'
    | 'actorLabel'
    | 'authMethod'
    | 'ipAddress'
    | 'userAgent'
    | 'deviceSummary'
  > & {
    actorRole?: ActivityLogEntry['actorRole'];
    actorLabel?: string;
    authMethod?: string;
    ipAddress?: string;
    userAgent?: string;
    deviceSummary?: string;
    actionKind?: ActivityLogActionKind;
    deviceType?: ActivityLogDeviceType;
    osName?: string;
    browserName?: string;
    appMode?: ActivityLogAppMode;
    screenResolution?: string;
    locationContext?: string;
  }
): ActivityLogEntry {
  const ctx = resolveClientActorContext();
  const meta = detectClientAuditMeta();
  const resolvedKind = inferClientActionKind(
    entry.actionKind,
    entry.action,
    entry.category,
    entry.httpMethod
  );
  const resolvedLocation =
    (entry.locationContext && entry.locationContext.trim()) ||
    inferClientLocationFromEndpoint(entry.endpoint);

  const full: ActivityLogEntry = {
    id: `act_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
    actorRole: entry.actorRole || ctx.actorRole,
    actorLabel: entry.actorLabel || ctx.actorLabel,
    authMethod: entry.authMethod || ctx.authMethod,
    category: entry.category,
    action: entry.action,
    actionKind: resolvedKind,
    severity: entry.severity || 'info',
    summary: String(entry.summary || '').slice(0, 320),
    entityType: entry.entityType,
    entityId: entry.entityId,
    entityLabel: entry.entityLabel,
    financeWorkspaceId: entry.financeWorkspaceId ?? ctx.financeWorkspaceId,
    httpMethod: entry.httpMethod,
    endpoint: entry.endpoint,
    locationContext: resolvedLocation,
    ipAddress: entry.ipAddress || 'local-browser',
    userAgent: entry.userAgent || meta.userAgent,
    deviceSummary: entry.deviceSummary || meta.deviceSummary,
    deviceType: entry.deviceType || meta.deviceType,
    osName: entry.osName || meta.osName,
    browserName: entry.browserName || meta.browserName,
    appMode: entry.appMode || meta.appMode,
    screenResolution: entry.screenResolution || meta.screenResolution,
    changes: entry.changes,
    metadata: entry.metadata,
  };
  const prev = readClientActivityLogsSync();
  writeClientActivityLogsSync([full, ...prev].slice(0, CLIENT_MAX_ACTIVITY_LOGS));
  return full;
}

export async function clientUpdateAppSettings(payload: {
  companyName?: string;
  companySubtitle?: string;
  lateDeductionPerMinute?: number;
  mealAllowancePerDay?: number;
  shifts?: ShiftConfig[];
  companyProfile?: Partial<CompanyProfile>;
  matrixColors?: Partial<MatrixColorSettings>;
  financeWorkspaces?: FinanceWorkspaceConfig[];
  activePeriodWarning?: Partial<ActivePeriodWarningSettings>;
  appearance?: Partial<AppAppearanceSettings>;
  syncEmployees?: boolean;
}): Promise<AppSettings> {
  await ensureClientHydratedOnce();
  assertAttendanceAdminSession();
  const db = readAttendanceDbSync();
  const prevSettings = db.settings;
  const mergedProfile = payload.companyProfile
    ? { ...buildDefaultCompanyProfile(), ...db.settings.companyProfile, ...payload.companyProfile }
    : db.settings.companyProfile;
  const mergedMatrixColors = payload.matrixColors
    ? normalizeMatrixColors({ ...db.settings.matrixColors, ...payload.matrixColors })
    : db.settings.matrixColors;
  const activeAttToken = getAttendanceAdminToken() || '';
  const activeFinToken = getFinanceAdminToken() || '';
  const isSuperSession =
    (activeAttToken && superuserClientAdminTokens.has(activeAttToken)) ||
    (activeFinToken && superuserClientAdminTokens.has(activeFinToken));
  const prevWarning = normalizeActivePeriodWarningSettings(db.settings.activePeriodWarning);
  const mergedActivePeriodWarning = payload.activePeriodWarning
    ? normalizeActivePeriodWarningSettings({
        ...prevWarning,
        ...payload.activePeriodWarning,
        developerEmail: isSuperSession
          ? payload.activePeriodWarning.developerEmail ?? prevWarning.developerEmail
          : prevWarning.developerEmail,
        developerWhatsApp: isSuperSession
          ? payload.activePeriodWarning.developerWhatsApp ?? prevWarning.developerWhatsApp
          : prevWarning.developerWhatsApp,
        developerContactNote: isSuperSession
          ? payload.activePeriodWarning.developerContactNote ?? prevWarning.developerContactNote
          : prevWarning.developerContactNote,
      })
    : prevWarning;
  const nextAppearance = payload.appearance
    ? normalizeAppAppearanceSettings({
        ...db.settings.appearance,
        ...payload.appearance,
        updatedAt: new Date().toISOString(),
      })
    : normalizeAppAppearanceSettings(db.settings.appearance);
  const nextSettings = normalizeSettings({
    companyName: payload.companyName !== undefined ? payload.companyName : db.settings.companyName,
    companySubtitle:
      payload.companySubtitle !== undefined
        ? payload.companySubtitle
        : db.settings.companySubtitle,
    lateDeductionPerMinute:
      payload.lateDeductionPerMinute !== undefined
        ? payload.lateDeductionPerMinute
        : db.settings.lateDeductionPerMinute,
    mealAllowancePerDay:
      payload.mealAllowancePerDay !== undefined
        ? payload.mealAllowancePerDay
        : db.settings.mealAllowancePerDay,
    shifts: Array.isArray(payload.shifts) ? payload.shifts : db.settings.shifts,
    companyProfile: mergedProfile,
    matrixColors: mergedMatrixColors,
    financeWorkspaces: Array.isArray(payload.financeWorkspaces)
      ? payload.financeWorkspaces
      : db.settings.financeWorkspaces,
    activePeriodWarning: mergedActivePeriodWarning,
    appearance: nextAppearance,
  });
  db.settings = nextSettings;
  if (payload.syncEmployees) {
    const shiftMap = new Map<string, ShiftConfig>();
    for (const s of nextSettings.shifts) shiftMap.set(s.name.toLowerCase(), s);
    const nowIso = new Date().toISOString();
    db.employees = db.employees.map((emp) => {
      const matched = shiftMap.get(emp.shiftName.toLowerCase());
      if (!matched) return emp;
      return {
        ...emp,
        shiftName: matched.name,
        shiftStart: matched.startTime,
        shiftEnd: matched.endTime,
        updatedAt: nowIso,
      };
    });
  }
  writeAttendanceDbSync(db);
  if (isSuperSession && payload.activePeriodWarning) {
    const faStore = readClientFeatureAccessStoreSync();
    const syncedContact = normalizeDeveloperContactConfig({
      email: mergedActivePeriodWarning.developerEmail,
      whatsapp: mergedActivePeriodWarning.developerWhatsApp,
      note: mergedActivePeriodWarning.developerContactNote,
    });
    if (
      syncedContact.email !== faStore.developerContact.email ||
      syncedContact.whatsapp !== faStore.developerContact.whatsapp ||
      syncedContact.note !== faStore.developerContact.note
    ) {
      writeClientFeatureAccessStoreSync({
        ...faStore,
        developerContact: syncedContact,
        updatedAt: new Date().toISOString(),
      });
    }
  }
  appendClientActivityLog({
    category: 'pengaturan',
    action: 'update_settings',
    severity: 'info',
    summary: `Memperbarui pengaturan aplikasi (${nextSettings.companyName})`,
    entityType: 'settings',
    entityId: 'default',
    entityLabel: nextSettings.companyName,
    httpMethod: 'PUT',
    endpoint: '/api/settings',
    metadata: {
      previousCompanyName: prevSettings.companyName,
      newCompanyName: nextSettings.companyName,
      mealAllowancePerDay: nextSettings.mealAllowancePerDay,
      lateDeductionPerMinute: nextSettings.lateDeductionPerMinute,
      financeWorkspacesUpdated: Boolean(payload.financeWorkspaces),
      activePeriodWarningUpdated: Boolean(payload.activePeriodWarning),
      syncEmployees: Boolean(payload.syncEmployees),
    },
  });
  return db.settings;
}

export async function clientUpdateAppearanceSettings(
  payload: Partial<Omit<AppAppearanceSettings, 'updatedAt'>>
): Promise<AppAppearanceSettings> {
  await ensureClientHydratedOnce();
  const db = readAttendanceDbSync();
  const prevAppearance = normalizeAppAppearanceSettings(db.settings.appearance);
  const nextAppearance = normalizeAppAppearanceSettings({
    themeId: payload.themeId !== undefined ? payload.themeId : prevAppearance.themeId,
    sidebarCurveMode:
      payload.sidebarCurveMode !== undefined
        ? payload.sidebarCurveMode
        : prevAppearance.sidebarCurveMode,
    fontStyleId:
      payload.fontStyleId !== undefined ? payload.fontStyleId : prevAppearance.fontStyleId,
    fontSizePx:
      payload.fontSizePx !== undefined ? payload.fontSizePx : prevAppearance.fontSizePx,
    updatedAt: new Date().toISOString(),
  });
  const changed =
    prevAppearance.themeId !== nextAppearance.themeId ||
    prevAppearance.sidebarCurveMode !== nextAppearance.sidebarCurveMode ||
    prevAppearance.fontStyleId !== nextAppearance.fontStyleId ||
    prevAppearance.fontSizePx !== nextAppearance.fontSizePx ||
    !prevAppearance.updatedAt;
  if (changed) {
    db.settings = {
      ...db.settings,
      appearance: nextAppearance,
    };
    writeAttendanceDbSync(db);
    appendClientActivityLog({
      category: 'pengaturan',
      action: 'appearance_updated',
      severity: 'info',
      summary: `Mengubah tampilan global aplikasi (Tema: ${nextAppearance.themeId}, Font: ${nextAppearance.fontStyleId} ${nextAppearance.fontSizePx}px).`,
      entityType: 'settings',
      entityId: 'appearance',
      entityLabel: `${nextAppearance.themeId} · ${nextAppearance.fontStyleId}`,
      httpMethod: 'PUT',
      endpoint: '/api/appearance',
    });
  }
  return db.settings.appearance ?? nextAppearance;
}

export async function clientGetBackupPayload(): Promise<Record<string, unknown>> {
  await ensureClientHydratedOnce();
  assertAttendanceAdminSession();
  const db = readAttendanceDbSync();
  appendClientActivityLog({
    category: 'backup_reset',
    action: 'attendance_backup_exported',
    actionKind: 'export',
    severity: 'info',
    summary: `Mengunduh backup JSON absensi & karyawan (${db.employees.length} karyawan, ${db.attendanceRecords.length} log).`,
    entityType: 'backup',
    httpMethod: 'GET',
    endpoint: '/api/backup',
  });
  return {
    app: 'KaryaPresensi',
    version: 2,
    exportedAt: new Date().toISOString(),
    employees: db.employees,
    attendanceRecords: db.attendanceRecords,
    lateSettlements: db.lateSettlements,
    warningLetters: db.warningLetters || [],
    settings: db.settings,
  };
}

export async function clientRestoreDatabaseBackup(
  backupPayload: unknown
): Promise<ClientAppDatabaseState> {
  assertAttendanceAdminSession();
  const body = backupPayload as Partial<ClientAppDatabaseState>;
  if (!body || !Array.isArray(body.employees) || !Array.isArray(body.attendanceRecords)) {
    throw new HttpApiError(
      400,
      'Format file backup tidak valid. Pastikan file berisi daftar employees dan attendanceRecords.'
    );
  }
  const restored: ClientAppDatabaseState = {
    employees: body.employees,
    attendanceRecords: body.attendanceRecords,
    lateSettlements: Array.isArray(body.lateSettlements) ? body.lateSettlements : [],
    warningLetters: Array.isArray(body.warningLetters) ? body.warningLetters : [],
    settings: normalizeSettings(body.settings),
  };
  writeAttendanceDbSync(restored);
  appendClientActivityLog({
    category: 'backup_reset',
    action: 'restore_attendance_backup',
    severity: 'warning',
    summary: `Merestore backup data absensi (${restored.employees.length} karyawan, ${restored.attendanceRecords.length} log absensi)`,
    entityType: 'backup',
    httpMethod: 'POST',
    endpoint: '/api/restore',
  });
  return restored;
}

// ============================================================================
// ADMIN MODE & PAYROLL DIRECT CLIENT OPERATIONS
// ============================================================================

async function verifyAttendancePinHash(pin: string): Promise<boolean> {
  const clean = String(pin || '').trim();
  if (!clean) return false;
  const h = await sha256Hex(clean);
  const cfg = readSecurityCfg();
  return h === cfg.attendancePinSha256 || h === SUPERUSER_PIN_SHA256;
}

async function verifyFinancePinHash(pin: string): Promise<boolean> {
  const clean = String(pin || '').trim();
  if (!clean) return false;
  const h = await sha256Hex(clean);
  const cfg = readSecurityCfg();
  return h === cfg.adminPinSha256 || h === SUPERUSER_PIN_SHA256;
}

async function verifyFinance2PinHash(pin: string): Promise<boolean> {
  const clean = String(pin || '').trim();
  if (!clean) return false;
  const h = await sha256Hex(clean);
  const cfg = readSecurityCfg();
  return h === cfg.adminPin2Sha256 || h === SUPERUSER_PIN_SHA256;
}

async function verifySuperuserPinHash(pin: string): Promise<boolean> {
  const clean = String(pin || '').trim();
  if (!clean) return false;
  const h = await sha256Hex(clean);
  return h === SUPERUSER_PIN_SHA256;
}

async function verifyDatabasePinHash(pin: string): Promise<boolean> {
  const clean = String(pin || '').trim();
  if (!clean) return false;
  const h = await sha256Hex(clean);
  const cfg = readSecurityCfg();
  if (cfg.databasePinSha256) {
    return h === cfg.databasePinSha256 || h === SUPERUSER_PIN_SHA256;
  }
  return (
    h === cfg.attendancePinSha256 ||
    h === cfg.adminPinSha256 ||
    h === cfg.adminPin2Sha256 ||
    h === SUPERUSER_PIN_SHA256
  );
}

function isFinance2ClientEnabled(): boolean {
  const db = readAttendanceDbSync();
  const ws = normalizeFinanceWorkspaces(db.settings.financeWorkspaces).find(
    (w) => w.id === 'akun_2'
  );
  return ws ? ws.enabled !== false : true;
}

const CLIENT_MAX_PIN_ATTEMPTS = 3;
const CLIENT_PIN_LOCKOUT_MS = 10 * 1000;
const CLIENT_PIN_LOCKOUT_SECONDS = 10;
const clientPinAttemptMemory = new Map<string, { count: number; lockedUntil: number }>();

function readClientPinAttemptRecord(scopeKey: string): { count: number; lockedUntil: number } {
  const mem = clientPinAttemptMemory.get(scopeKey);
  if (typeof window !== 'undefined') {
    try {
      const raw = window.sessionStorage.getItem(`kp_fb_pin_${scopeKey}`);
      if (raw) {
        const parsed = JSON.parse(raw) as { count?: unknown; lockedUntil?: unknown };
        const count = typeof parsed.count === 'number' ? parsed.count : 0;
        const lockedUntil = typeof parsed.lockedUntil === 'number' ? parsed.lockedUntil : 0;
        if (mem && mem.lockedUntil > lockedUntil) return mem;
        return { count, lockedUntil };
      }
    } catch {
      // ignore
    }
  }
  return mem || { count: 0, lockedUntil: 0 };
}

function writeClientPinAttemptRecord(
  scopeKey: string,
  record: { count: number; lockedUntil: number }
): void {
  clientPinAttemptMemory.set(scopeKey, record);
  if (typeof window !== 'undefined') {
    try {
      if (record.count === 0 && record.lockedUntil <= Date.now()) {
        window.sessionStorage.removeItem(`kp_fb_pin_${scopeKey}`);
      } else {
        window.sessionStorage.setItem(`kp_fb_pin_${scopeKey}`, JSON.stringify(record));
      }
    } catch {
      // ignore
    }
  }
}

function clearClientPinAttempts(scopeKey: string): void {
  clientPinAttemptMemory.delete(scopeKey);
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.removeItem(`kp_fb_pin_${scopeKey}`);
    } catch {
      // ignore
    }
  }
}

function assertClientPinNotLocked(scopeKey: string): void {
  const now = Date.now();
  const tracker = readClientPinAttemptRecord(scopeKey);
  if (tracker.lockedUntil > now) {
    const waitSeconds = Math.max(1, Math.ceil((tracker.lockedUntil - now) / 1000));
    throw new HttpApiError(
      429,
      `Terlalu banyak percobaan PIN salah. Tunggu ${waitSeconds} detik sebelum mencoba lagi.`,
      {
        retryAfterSeconds: waitSeconds,
        lockedUntil: tracker.lockedUntil,
        remainingAttempts: 0,
        maxAttempts: CLIENT_MAX_PIN_ATTEMPTS,
      }
    );
  }
}

function throwClientPinFailure(scopeKey: string, baseMessage: string): never {
  const now = Date.now();
  const tracker = readClientPinAttemptRecord(scopeKey);
  const prevCount = tracker.lockedUntil <= now ? tracker.count : 0;
  const nextCount = prevCount + 1;
  if (nextCount >= CLIENT_MAX_PIN_ATTEMPTS) {
    const lockedUntil = now + CLIENT_PIN_LOCKOUT_MS;
    writeClientPinAttemptRecord(scopeKey, { count: 0, lockedUntil });
    throw new HttpApiError(
      429,
      `PIN salah ${CLIENT_MAX_PIN_ATTEMPTS} kali. Tunggu ${CLIENT_PIN_LOCKOUT_SECONDS} detik untuk masuk kembali.`,
      {
        retryAfterSeconds: CLIENT_PIN_LOCKOUT_SECONDS,
        lockedUntil,
        remainingAttempts: 0,
        maxAttempts: CLIENT_MAX_PIN_ATTEMPTS,
      }
    );
  }
  const remainingAttempts = CLIENT_MAX_PIN_ATTEMPTS - nextCount;
  writeClientPinAttemptRecord(scopeKey, { count: nextCount, lockedUntil: 0 });
  throw new HttpApiError(
    401,
    `${baseMessage} Sisa percobaan: ${remainingAttempts} dari ${CLIENT_MAX_PIN_ATTEMPTS}.`,
    {
      remainingAttempts,
      maxAttempts: CLIENT_MAX_PIN_ATTEMPTS,
    }
  );
}

export async function clientUnlockAdminModeWithPin(
  pin: string,
  scope: 'auto' | 'attendance' | 'finance' | 'finance_1' | 'finance_2' = 'auto'
): Promise<{
  token: string;
  role: 'attendance' | 'finance' | 'both';
  attendanceToken?: string;
  financeToken?: string;
  financeWorkspaceId?: FinanceWorkspaceAccess;
  isSuperuser?: boolean;
  expiresAt: number;
}> {
  await ensureClientHydratedOnce();
  assertClientPinNotLocked('admin_unlock');
  const isSuper = await verifySuperuserPinHash(pin);
  const fin2Enabled = isFinance2ClientEnabled();
  let matchedRole: 'attendance' | 'finance' | 'both' | null = null;
  let matchedWorkspace: FinanceWorkspaceAccess | undefined;

  if (isSuper) {
    matchedRole = 'both';
    matchedWorkspace = 'all';
  } else if (scope === 'attendance') {
    if (await verifyAttendancePinHash(pin)) matchedRole = 'attendance';
  } else if (scope === 'finance_1') {
    if (await verifyFinancePinHash(pin)) {
      matchedRole = 'finance';
      matchedWorkspace = 'akun_1';
    }
  } else if (scope === 'finance_2') {
    if (fin2Enabled && (await verifyFinance2PinHash(pin))) {
      matchedRole = 'finance';
      matchedWorkspace = 'akun_2';
    }
  } else if (scope === 'finance') {
    if (await verifyFinancePinHash(pin)) {
      matchedRole = 'finance';
      matchedWorkspace = 'akun_1';
    } else if (fin2Enabled && (await verifyFinance2PinHash(pin))) {
      matchedRole = 'finance';
      matchedWorkspace = 'akun_2';
    }
  } else {
    if (await verifyAttendancePinHash(pin)) {
      matchedRole = 'attendance';
    } else if (await verifyFinancePinHash(pin)) {
      matchedRole = 'finance';
      matchedWorkspace = 'akun_1';
    } else if (fin2Enabled && (await verifyFinance2PinHash(pin))) {
      matchedRole = 'finance';
      matchedWorkspace = 'akun_2';
    }
  }

  if (!matchedRole) {
    appendClientActivityLog({
      actorRole: 'biasa',
      actorLabel: 'Percobaan Login Gagal',
      authMethod: `Scope: ${scope}`,
      category: 'autentikasi',
      action: 'admin_unlock_failed',
      severity: 'warning',
      summary: `Percobaan membuka Mode Admin gagal (scope: ${scope})`,
      httpMethod: 'POST',
      endpoint: '/api/admin-mode/unlock',
      metadata: { scope },
    });
    const errMsg =
      scope === 'attendance'
        ? 'PIN Admin Absensi tidak valid.'
        : scope === 'finance_1'
          ? 'PIN Admin Keuangan Akun 1 tidak valid.'
          : scope === 'finance_2'
            ? fin2Enabled
              ? 'PIN Admin Keuangan Akun 2 tidak valid.'
              : 'Akun Keuangan 2 sedang dinonaktifkan di Pengaturan.'
            : scope === 'finance'
              ? 'PIN Admin Keuangan tidak valid.'
              : 'PIN Admin Absensi / Admin Keuangan tidak valid.';
    throwClientPinFailure('admin_unlock', errMsg);
  }

  clearClientPinAttempts('admin_unlock');

  if (matchedRole === 'both') {
    const attSess = issueClientSession('attendanceAdmin', 'kp_att');
    const finSess = issueClientSession('admin', 'kp_fin');
    if (isSuper) {
      superuserClientAdminTokens.add(attSess.token);
      superuserClientAdminTokens.add(finSess.token);
      clientFinanceTokenWorkspaces.set(finSess.token, 'all');
    } else {
      clientFinanceTokenWorkspaces.set(finSess.token, 'akun_1');
    }
    appendClientActivityLog({
      actorRole: isSuper ? 'superuser' : 'admin_absensi',
      actorLabel: isSuper ? 'Superuser' : 'Admin Mode',
      authMethod: isSuper ? 'PIN Superuser' : 'PIN Admin',
      category: 'autentikasi',
      action: 'admin_unlock_success',
      severity: 'info',
      summary: isSuper
        ? 'Sesi Superuser dibuka (akses penuh seluruh modul & Akun 1 + Akun 2)'
        : 'Sesi Mode Admin dibuka',
      httpMethod: 'POST',
      endpoint: '/api/admin-mode/unlock',
      metadata: { role: 'both', isSuperuser: isSuper },
    });
    return {
      token: finSess.token,
      role: 'both',
      attendanceToken: attSess.token,
      financeToken: finSess.token,
      financeWorkspaceId: isSuper ? 'akun_1' : matchedWorkspace || 'akun_1',
      isSuperuser: isSuper,
      expiresAt: finSess.expiresAt,
    };
  }
  if (matchedRole === 'attendance') {
    const attSess = issueClientSession('attendanceAdmin', 'kp_att');
    appendClientActivityLog({
      actorRole: 'admin_absensi',
      actorLabel: 'Admin Absensi & Pengaturan',
      authMethod: 'PIN Admin Absensi',
      category: 'autentikasi',
      action: 'admin_unlock_success',
      severity: 'info',
      summary: 'Sesi Admin Absensi & Pengaturan dibuka',
      httpMethod: 'POST',
      endpoint: '/api/admin-mode/unlock',
      metadata: { role: 'attendance' },
    });
    return {
      token: attSess.token,
      role: 'attendance',
      attendanceToken: attSess.token,
      isSuperuser: false,
      expiresAt: attSess.expiresAt,
    };
  }
  const finSess = issueClientSession('admin', 'kp_fin');
  const finWs: FinanceWorkspaceId = matchedWorkspace === 'akun_2' ? 'akun_2' : 'akun_1';
  clientFinanceTokenWorkspaces.set(finSess.token, finWs);
  appendClientActivityLog({
    actorRole: finWs === 'akun_2' ? 'admin_keuangan_2' : 'admin_keuangan_1',
    actorLabel: finWs === 'akun_2' ? 'Admin Keuangan (Akun 2)' : 'Admin Keuangan (Akun 1)',
    authMethod: finWs === 'akun_2' ? 'PIN Keuangan Akun 2' : 'PIN Keuangan Akun 1',
    financeWorkspaceId: finWs,
    category: 'autentikasi',
    action: 'admin_unlock_success',
    severity: 'info',
    summary: `Sesi Admin Keuangan dibuka untuk ${finWs === 'akun_2' ? 'Akun Keuangan 2' : 'Akun Keuangan 1'}`,
    httpMethod: 'POST',
    endpoint: '/api/admin-mode/unlock',
    metadata: { role: 'finance', financeWorkspaceId: finWs },
  });
  return {
    token: finSess.token,
    role: 'finance',
    financeToken: finSess.token,
    financeWorkspaceId: finWs,
    isSuperuser: false,
    expiresAt: finSess.expiresAt,
  };
}

export async function clientLockAdminModeSession(token: string): Promise<void> {
  const ctx = resolveClientActorContext(token, token);
  superuserClientAdminTokens.delete(token);
  clientFinanceTokenWorkspaces.delete(token);
  revokeClientSession('admin', token);
  revokeClientSession('attendanceAdmin', token);
  appendClientActivityLog({
    actorRole: ctx.actorRole,
    actorLabel: ctx.actorLabel,
    authMethod: ctx.authMethod,
    financeWorkspaceId: ctx.financeWorkspaceId,
    category: 'autentikasi',
    action: 'admin_lock',
    severity: 'info',
    summary: `Sesi ${ctx.actorLabel} dikunci/logout`,
    httpMethod: 'POST',
    endpoint: '/api/admin-mode/lock',
  });
}

export async function clientChangeAdminModePin(payload: {
  target?: 'attendance' | 'finance' | 'finance_2';
  currentPin: string;
  newPin: string;
}): Promise<void> {
  const attTok = getAttendanceAdminToken() || '';
  const finTok = getFinanceAdminToken() || '';
  const sessions = readSessions();
  const now = Date.now();
  const hasAtt = Boolean(attTok && sessions.attendanceAdmin[attTok] && sessions.attendanceAdmin[attTok] > now);
  const hasFin = Boolean(finTok && sessions.admin[finTok] && sessions.admin[finTok] > now);
  if (!hasAtt && !hasFin) {
    throw new HttpApiError(401, 'Silakan masuk ke Mode Admin terlebih dahulu untuk mengubah PIN.');
  }

  assertClientPinNotLocked('admin_pin_change');

  const pinTarget: 'attendance' | 'finance' | 'finance_2' =
    payload.target === 'attendance'
      ? 'attendance'
      : payload.target === 'finance_2'
        ? 'finance_2'
        : 'finance';

  const validCurrent =
    pinTarget === 'attendance'
      ? await verifyAttendancePinHash(payload.currentPin)
      : pinTarget === 'finance_2'
        ? await verifyFinance2PinHash(payload.currentPin)
        : await verifyFinancePinHash(payload.currentPin);

  if (!validCurrent) {
    throwClientPinFailure(
      'admin_pin_change',
      pinTarget === 'attendance'
        ? 'PIN Absensi saat ini tidak sesuai.'
        : pinTarget === 'finance_2'
          ? 'PIN Keuangan Akun 2 saat ini tidak sesuai.'
          : 'PIN Keuangan Akun 1 saat ini tidak sesuai.'
    );
  }
  clearClientPinAttempts('admin_pin_change');
  const cleanNew = String(payload.newPin || '').trim();
  if (cleanNew.length < 4 || cleanNew.length > 20) {
    throw new HttpApiError(400, 'PIN baru harus terdiri dari 4 hingga 20 karakter.');
  }
  const prev = readSecurityCfg();
  const nextHash = await sha256Hex(cleanNew);
  if (nextHash === SUPERUSER_PIN_SHA256) {
    throw new HttpApiError(400, 'Kombinasi PIN tersebut tidak diperbolehkan. Pilih kombinasi angka lain.');
  }
  if (pinTarget === 'attendance' && (nextHash === prev.adminPinSha256 || nextHash === prev.adminPin2Sha256)) {
    throw new HttpApiError(400, 'PIN Absensi harus berbeda dari PIN Keuangan Akun 1 maupun Akun 2.');
  }
  if (pinTarget === 'finance' && (nextHash === prev.attendancePinSha256 || nextHash === prev.adminPin2Sha256)) {
    throw new HttpApiError(400, 'PIN Keuangan Akun 1 harus berbeda dari PIN Absensi dan PIN Keuangan Akun 2.');
  }
  if (pinTarget === 'finance_2' && (nextHash === prev.attendancePinSha256 || nextHash === prev.adminPinSha256)) {
    throw new HttpApiError(400, 'PIN Keuangan Akun 2 harus berbeda dari PIN Absensi dan PIN Keuangan Akun 1.');
  }
  writeSecurityCfg({
    ...prev,
    ...(pinTarget === 'attendance'
      ? { attendancePinSha256: nextHash }
      : pinTarget === 'finance_2'
        ? { adminPin2Sha256: nextHash }
        : { adminPinSha256: nextHash }),
    updatedAt: new Date().toISOString(),
  });
  appendClientActivityLog({
    category: 'autentikasi',
    action: 'change_pin',
    severity: 'warning',
    summary: `Mengubah ${pinTarget === 'attendance' ? 'PIN Admin Absensi' : pinTarget === 'finance_2' ? 'PIN Admin Keuangan Akun 2' : 'PIN Admin Keuangan Akun 1'}`,
    entityType: 'security_pin',
    entityId: pinTarget,
    httpMethod: 'POST',
    endpoint: '/api/admin-mode/change-pin',
    metadata: { target: pinTarget },
  });
}

export async function clientResetAdminModePinToDefault(payload: {
  target?: 'attendance' | 'finance' | 'finance_2' | 'all';
}): Promise<void> {
  await ensureClientHydratedOnce();
  const attTok = getAttendanceAdminToken() || '';
  const finTok = getFinanceAdminToken() || '';
  const sessions = readSessions();
  const now = Date.now();
  const hasAtt = Boolean(
    attTok && sessions.attendanceAdmin[attTok] && sessions.attendanceAdmin[attTok] > now
  );
  const hasFin = Boolean(finTok && sessions.admin[finTok] && sessions.admin[finTok] > now);
  if (!hasAtt && !hasFin) {
    throw new HttpApiError(401, 'Sesi Mode Admin tidak aktif atau telah berakhir.');
  }
  const isSuper =
    (attTok && superuserClientAdminTokens.has(attTok)) ||
    (finTok && superuserClientAdminTokens.has(finTok));
  if (!isSuper) {
    throw new HttpApiError(
      403,
      'Hanya akun Superuser yang dapat mereset PIN kembali ke pengaturan default.'
    );
  }

  const pinTarget: 'attendance' | 'finance' | 'finance_2' | 'all' =
    payload.target === 'attendance' ||
    payload.target === 'finance' ||
    payload.target === 'finance_2' ||
    payload.target === 'all'
      ? payload.target
      : 'all';

  const prev = readSecurityCfg();

  if (pinTarget === 'all') {
    writeSecurityCfg({
      ...prev,
      attendancePinSha256: DEFAULT_ATTENDANCE_PIN_SHA256,
      adminPinSha256: DEFAULT_ADMIN_PIN_SHA256,
      adminPin2Sha256: DEFAULT_FINANCE_2_PIN_SHA256,
      updatedAt: new Date().toISOString(),
    });
  } else if (pinTarget === 'attendance') {
    if (
      DEFAULT_ATTENDANCE_PIN_SHA256 === prev.adminPinSha256 ||
      DEFAULT_ATTENDANCE_PIN_SHA256 === prev.adminPin2Sha256
    ) {
      throw new HttpApiError(
        409,
        'PIN default Absensi saat ini sedang dipakai oleh PIN Admin Keuangan. Gunakan "Reset Semua PIN ke Default" untuk mengembalikan ketiganya sekaligus.'
      );
    }
    writeSecurityCfg({
      ...prev,
      attendancePinSha256: DEFAULT_ATTENDANCE_PIN_SHA256,
      updatedAt: new Date().toISOString(),
    });
  } else if (pinTarget === 'finance') {
    if (
      DEFAULT_ADMIN_PIN_SHA256 === prev.attendancePinSha256 ||
      DEFAULT_ADMIN_PIN_SHA256 === prev.adminPin2Sha256
    ) {
      throw new HttpApiError(
        409,
        'PIN default Admin Keuangan 1 saat ini sedang dipakai oleh peran lain. Gunakan "Reset Semua PIN ke Default" untuk mengembalikan ketiganya sekaligus.'
      );
    }
    writeSecurityCfg({
      ...prev,
      adminPinSha256: DEFAULT_ADMIN_PIN_SHA256,
      updatedAt: new Date().toISOString(),
    });
  } else {
    if (
      DEFAULT_FINANCE_2_PIN_SHA256 === prev.attendancePinSha256 ||
      DEFAULT_FINANCE_2_PIN_SHA256 === prev.adminPinSha256
    ) {
      throw new HttpApiError(
        409,
        'PIN default Admin Keuangan 2 saat ini sedang dipakai oleh peran lain. Gunakan "Reset Semua PIN ke Default" untuk mengembalikan ketiganya sekaligus.'
      );
    }
    writeSecurityCfg({
      ...prev,
      adminPin2Sha256: DEFAULT_FINANCE_2_PIN_SHA256,
      updatedAt: new Date().toISOString(),
    });
  }

  clearClientPinAttempts('admin_unlock');
  clearClientPinAttempts('admin_pin_change');

  const targetLabel =
    pinTarget === 'all'
      ? 'Seluruh PIN (Absensi, Keuangan 1, & Keuangan 2)'
      : pinTarget === 'attendance'
        ? 'PIN Admin Absensi'
        : pinTarget === 'finance_2'
          ? 'PIN Admin Keuangan Akun 2'
          : 'PIN Admin Keuangan Akun 1';

  appendClientActivityLog({
    category: 'pengaturan',
    action: 'admin_pin_reset_default',
    severity: 'critical',
    summary: `Superuser mereset ${targetLabel} kembali ke PIN default`,
    entityType: 'security_pin',
    entityId: pinTarget,
    entityLabel: targetLabel,
    httpMethod: 'POST',
    endpoint: '/api/admin-mode/pin/reset-default',
    metadata: { target: pinTarget },
  });
}

async function clearBrowserSupabaseTables(
  targets: { table: string; pkColumn: string }[]
): Promise<void> {
  try {
    const sb = getBrowserSupabaseClient();
    if (!sb) return;
    for (const target of targets) {
      try {
        await sb.from(target.table).delete().not(target.pkColumn, 'is', null);
      } catch {
        // ignore missing or RLS-restricted remote table
      }
    }
  } catch {
    // non-blocking
  }
}

export async function clientResetApplicationData(
  adminToken: string,
  payload: { mode: ResetDataMode; pin: string }
): Promise<ResetDataResult> {
  await ensureClientHydratedOnce();
  assertAttendanceAdminSession(adminToken);
  if (
    payload.mode !== 'attendance' &&
    payload.mode !== 'except_employees' &&
    payload.mode !== 'all'
  ) {
    throw new HttpApiError(400, 'Mode reset data tidak valid.');
  }
  assertClientPinNotLocked('admin_reset');
  const authorized =
    payload.mode === 'attendance'
      ? await verifyAttendancePinHash(payload.pin)
      : await verifyFinancePinHash(payload.pin);
  if (!authorized) {
    throwClientPinFailure(
      'admin_reset',
      payload.mode === 'attendance'
        ? 'PIN Admin Absensi tidak valid. Reset data dibatalkan.'
        : 'Reset menyeluruh (termasuk Gaji & Keuangan) memerlukan PIN Admin Keuangan.'
    );
  }
  clearClientPinAttempts('admin_reset');

  const nowIso = new Date().toISOString();
  const curDb = readAttendanceDbSync();
  const curPay = readPayrollDbSync();
  const curFin = readFinanceDbSync();

  let nextDb: ClientAppDatabaseState;
  let nextPay: PayrollDatabaseState = curPay;
  let nextFin: FinanceDatabaseState = curFin;
  let message = '';

  if (payload.mode === 'attendance') {
    nextDb = {
      ...curDb,
      attendanceRecords: [],
      lateSettlements: [],
    };
    message =
      'Seluruh data absensi dan catatan penyelesaian keterlambatan berhasil direset. Data karyawan, jadwal, gaji, dan keuangan tetap dipertahankan.';
    writeStorageItem(LS_ATTENDANCE_KEY, JSON.stringify(nextDb));
    await clearBrowserSupabaseTables([
      { table: 'attendance_records', pkColumn: 'id' },
      { table: 'late_settlements', pkColumn: 'id' },
    ]);
  } else if (payload.mode === 'except_employees') {
    const preservedEmployees: Employee[] = curDb.employees.map((emp) => ({
      ...emp,
      offDays: [],
      customOffDates: [],
      updatedAt: nowIso,
    }));
    const cleanShifts: ShiftConfig[] = curDb.settings.shifts.map((s) => ({
      id: s.id,
      name: s.name,
      startTime: s.startTime,
      endTime: s.endTime,
      lateToleranceMinutes: s.lateToleranceMinutes,
    }));
    nextDb = {
      employees: preservedEmployees,
      attendanceRecords: [],
      lateSettlements: [],
      warningLetters: [],
      settings: {
        ...curDb.settings,
        shifts: cleanShifts.length > 0 ? cleanShifts : buildDefaultSettings().shifts,
      },
    };
    nextPay = {
      settings: buildDefaultPayrollSettings(),
      profiles: [],
      adjustments: [],
      salaryRaises: [],
      statuses: [],
    };
    const baseFin = buildDefaultFinanceDb();
    nextFin = {
      workspaceId: 'akun_1',
      accounts: buildDefaultFinanceAccounts(nowIso),
      categories: baseFin.categories,
      transactions: [],
      transfers: [],
      obosEntries: [],
    };
    const resetFin2 = buildDefaultFinance2ClientDb();
    message = `Semua data absensi, surat peringatan, jadwal shift/libur, gaji, dan transaksi keuangan berhasil direset. ${preservedEmployees.length} data nama karyawan tetap dipertahankan.`;
    writeStorageItem(LS_ATTENDANCE_KEY, JSON.stringify(nextDb));
    writeStorageItem(LS_PAYROLL_KEY, JSON.stringify(nextPay));
    writeStorageItem(LS_FINANCE_KEY, JSON.stringify(nextFin));
    writeStorageItem(LS_FINANCE_2_KEY, JSON.stringify(resetFin2));
    await clearBrowserSupabaseTables([
      { table: 'attendance_records', pkColumn: 'id' },
      { table: 'late_settlements', pkColumn: 'id' },
      { table: 'warning_letters', pkColumn: 'id' },
      { table: 'payroll_statuses', pkColumn: 'id' },
      { table: 'payroll_raises', pkColumn: 'id' },
      { table: 'payroll_adjustments', pkColumn: 'id' },
      { table: 'payroll_profiles', pkColumn: 'employee_id' },
      { table: 'finance_transfers', pkColumn: 'id' },
      { table: 'finance_transactions', pkColumn: 'id' },
      { table: 'finance_categories', pkColumn: 'id' },
      { table: 'finance_accounts', pkColumn: 'id' },
    ]);
    await syncAttendanceToSupabaseBrowser(nextDb);
    await syncPayrollToSupabaseBrowser(nextPay);
    await syncFinanceToSupabaseBrowser(nextFin);
  } else {
    nextDb = {
      employees: [],
      attendanceRecords: [],
      lateSettlements: [],
      warningLetters: [],
      settings: buildDefaultSettings(),
    };
    nextPay = {
      settings: buildDefaultPayrollSettings(),
      profiles: [],
      adjustments: [],
      salaryRaises: [],
      statuses: [],
    };
    const baseFin = buildDefaultFinanceDb();
    nextFin = {
      workspaceId: 'akun_1',
      accounts: buildDefaultFinanceAccounts(nowIso),
      categories: baseFin.categories,
      transactions: [],
      transfers: [],
      obosEntries: [],
    };
    const resetFin2 = buildDefaultFinance2ClientDb();
    message =
      'Seluruh data aplikasi (karyawan, absensi, surat peringatan, jadwal, gaji, keuangan, dan pengaturan) berhasil direset ke kondisi awal kosong.';
    writeStorageItem(LS_ATTENDANCE_KEY, JSON.stringify(nextDb));
    writeStorageItem(LS_PAYROLL_KEY, JSON.stringify(nextPay));
    writeStorageItem(LS_FINANCE_KEY, JSON.stringify(nextFin));
    writeStorageItem(LS_FINANCE_2_KEY, JSON.stringify(resetFin2));
    await clearBrowserSupabaseTables([
      { table: 'attendance_records', pkColumn: 'id' },
      { table: 'late_settlements', pkColumn: 'id' },
      { table: 'warning_letters', pkColumn: 'id' },
      { table: 'payroll_statuses', pkColumn: 'id' },
      { table: 'payroll_raises', pkColumn: 'id' },
      { table: 'payroll_adjustments', pkColumn: 'id' },
      { table: 'payroll_profiles', pkColumn: 'employee_id' },
      { table: 'employees', pkColumn: 'id' },
      { table: 'finance_transfers', pkColumn: 'id' },
      { table: 'finance_transactions', pkColumn: 'id' },
      { table: 'finance_categories', pkColumn: 'id' },
      { table: 'finance_accounts', pkColumn: 'id' },
    ]);
    await syncAttendanceToSupabaseBrowser(nextDb);
    await syncPayrollToSupabaseBrowser(nextPay);
    await syncFinanceToSupabaseBrowser(nextFin);
  }
  appendClientActivityLog({
    category: 'backup_reset',
    action: `reset_${payload.mode}`,
    severity: 'critical',
    summary: `Melakukan reset data aplikasi (mode: ${payload.mode})`,
    entityType: 'database',
    httpMethod: 'POST',
    endpoint: '/api/reset-data',
    metadata: { mode: payload.mode },
  });

  return {
    ok: true,
    mode: payload.mode,
    message,
    summary: {
      employeesRemaining: nextDb.employees.length,
      attendanceRemaining: nextDb.attendanceRecords.length,
      lateSettlementsRemaining: nextDb.lateSettlements.length,
      payrollProfilesRemaining: nextPay.profiles.length,
      financeTransactionsRemaining: nextFin.transactions.length,
    },
    state: nextDb,
    financeAccounts: nextFin.accounts,
    financeCategories: nextFin.categories,
  };
}

export async function clientUnlockPayrollWithPin(
  pin: string
): Promise<{ token: string; expiresAt: number }> {
  await ensureClientHydratedOnce();
  assertClientPinNotLocked('payroll_unlock');
  if (!(await verifyFinancePinHash(pin))) {
    appendClientActivityLog({
      actorRole: 'biasa',
      actorLabel: 'Percobaan Login Gagal',
      authMethod: 'PIN Penggajian',
      category: 'autentikasi',
      action: 'payroll_unlock_failed',
      actionKind: 'auth',
      severity: 'warning',
      summary: 'Percobaan membuka Rekap Gaji gagal (PIN salah).',
      httpMethod: 'POST',
      endpoint: '/api/payroll/unlock',
    });
    throwClientPinFailure('payroll_unlock', 'PIN tidak valid. Gunakan PIN Admin Keuangan.');
  }
  clearClientPinAttempts('payroll_unlock');
  const sess = issueClientSession('payroll', 'kp_payroll');
  appendClientActivityLog({
    category: 'autentikasi',
    action: 'payroll_unlock_success',
    actionKind: 'auth',
    severity: 'info',
    summary: 'Sesi Rekap Gaji dibuka menggunakan PIN Penggajian.',
    httpMethod: 'POST',
    endpoint: '/api/payroll/unlock',
  });
  return sess;
}

export async function clientUnlockPayrollFromAdmin(
  adminToken: string
): Promise<{ token: string; expiresAt: number }> {
  await ensureClientHydratedOnce();
  assertAdminSession(adminToken);
  const sess = issueClientSession('payroll', 'kp_payroll');
  appendClientActivityLog({
    category: 'autentikasi',
    action: 'payroll_unlock_from_admin',
    actionKind: 'auth',
    severity: 'info',
    summary: 'Sesi Rekap Gaji dibuka dari sesi Mode Admin.',
    httpMethod: 'POST',
    endpoint: '/api/payroll/unlock-from-admin',
  });
  return sess;
}

export async function clientLockPayrollSession(token: string): Promise<void> {
  revokeClientSession('payroll', token);
  appendClientActivityLog({
    category: 'autentikasi',
    action: 'payroll_locked',
    actionKind: 'auth',
    severity: 'info',
    summary: 'Sesi Rekap Gaji dikunci kembali.',
    httpMethod: 'POST',
    endpoint: '/api/payroll/lock',
  });
}

function assertPayrollSession(token: string): void {
  requireClientSession(
    'payroll',
    token,
    'Akses gaji terkunci. Masukkan PIN Admin Keuangan terlebih dahulu.',
    'Sesi akses gaji telah kedaluwarsa. Masukkan kembali PIN Admin Keuangan.'
  );
}

export async function clientFetchPayrollState(token: string): Promise<PayrollDatabaseState> {
  await ensureClientHydratedOnce();
  assertPayrollSession(token);
  await ensureBrowserScopeFreshFromSupabase('payroll');
  return readPayrollDbSync();
}

export async function clientUpdatePayrollSettings(
  token: string,
  payload: Partial<PayrollSettings>
): Promise<PayrollSettings> {
  assertPayrollSession(token);
  const payDb = readPayrollDbSync();
  payDb.settings = normalizePayrollSettings({ ...payDb.settings, ...payload });
  writePayrollDbSync(payDb);
  appendClientActivityLog({
    category: 'penggajian',
    action: 'payroll_settings_updated',
    actionKind: 'update',
    severity: 'info',
    summary: `Memperbarui aturan penggajian global (Lembur Rp ${payDb.settings.defaultOvertimeHourlyRate.toLocaleString('id-ID')}/jam, Tgl Gajian ${payDb.settings.paydayDayOfMonth}).`,
    entityType: 'payroll_settings',
    httpMethod: 'PUT',
    endpoint: '/api/payroll/settings',
  });
  return payDb.settings;
}

export async function clientSaveEmployeeSalaryProfile(
  token: string,
  employeeId: string,
  payload: Partial<Omit<EmployeeSalaryProfile, 'employeeId' | 'updatedAt'>>
): Promise<EmployeeSalaryProfile> {
  assertPayrollSession(token);
  const payDb = readPayrollDbSync();
  const mainDb = readAttendanceDbSync();
  const emp = mainDb.employees.find((e) => e.id === employeeId);
  if (!emp) throw new HttpApiError(404, 'Karyawan tidak ditemukan.');

  const idx = payDb.profiles.findIndex((p) => p.employeeId === employeeId);
  const existing = idx >= 0 ? payDb.profiles[idx] : undefined;
  const cleanMoney = (val: unknown, fallback: number) =>
    Math.max(0, Math.min(1000000000, Math.round(Number(val ?? fallback) || 0)));
  const rawPayday =
    payload.paydayDay !== undefined
      ? Number(payload.paydayDay)
      : existing?.paydayDay ?? payDb.settings.paydayDayOfMonth;

  const nextProfile: EmployeeSalaryProfile = {
    employeeId,
    baseSalary: cleanMoney(payload.baseSalary, existing?.baseSalary ?? 0),
    positionAllowance: cleanMoney(payload.positionAllowance, existing?.positionAllowance ?? 0),
    transportMealAllowance: cleanMoney(
      payload.transportMealAllowance,
      existing?.transportMealAllowance ?? 0
    ),
    otherAllowance: cleanMoney(payload.otherAllowance, existing?.otherAllowance ?? 0),
    overtimeHourlyRate:
      payload.overtimeHourlyRate !== undefined
        ? cleanMoney(payload.overtimeHourlyRate, payDb.settings.defaultOvertimeHourlyRate)
        : existing?.overtimeHourlyRate ?? payDb.settings.defaultOvertimeHourlyRate,
    paydayDay: Math.max(
      1,
      Math.min(31, Math.round(Number.isFinite(rawPayday) ? rawPayday : payDb.settings.paydayDayOfMonth))
    ),
    bpjsKesehatanMode:
      payload.bpjsKesehatanMode !== undefined
        ? normalizeBpjsMode(payload.bpjsKesehatanMode)
        : normalizeBpjsMode(existing?.bpjsKesehatanMode),
    bpjsKesehatanValue: Math.max(
      0,
      Number(payload.bpjsKesehatanValue ?? existing?.bpjsKesehatanValue ?? 0) || 0
    ),
    bpjsTkMode:
      payload.bpjsTkMode !== undefined
        ? normalizeBpjsMode(payload.bpjsTkMode)
        : normalizeBpjsMode(existing?.bpjsTkMode),
    bpjsTkValue: Math.max(
      0,
      Number(payload.bpjsTkValue ?? existing?.bpjsTkValue ?? 0) || 0
    ),
    fixedDeductions:
      payload.fixedDeductions !== undefined
        ? sanitizeFixedDeductions(payload.fixedDeductions)
        : sanitizeFixedDeductions(existing?.fixedDeductions),
    paymentMethod:
      payload.paymentMethod === 'tunai' || payload.paymentMethod === 'transfer'
        ? payload.paymentMethod
        : existing?.paymentMethod ?? 'transfer',
    bankName:
      payload.bankName !== undefined
        ? String(payload.bankName).trim().slice(0, 40)
        : existing?.bankName ?? 'BCA',
    bankAccountNumber:
      payload.bankAccountNumber !== undefined
        ? String(payload.bankAccountNumber).trim().slice(0, 40)
        : existing?.bankAccountNumber ?? '',
    bankAccountHolder:
      payload.bankAccountHolder !== undefined
        ? String(payload.bankAccountHolder).trim().slice(0, 100)
        : existing?.bankAccountHolder ?? emp.name,
    notes:
      payload.notes !== undefined
        ? unpackPayrollProfileNotes(String(payload.notes)).notes.slice(0, 300)
        : existing?.notes ?? '',
    updatedAt: new Date().toISOString(),
  };

  if (idx >= 0) payDb.profiles[idx] = nextProfile;
  else payDb.profiles.push(nextProfile);
  writePayrollDbSync(payDb);
  appendClientActivityLog({
    category: 'penggajian',
    action: 'payroll_profile_saved',
    actionKind: 'update',
    severity: 'info',
    summary: `Menyimpan profil gaji ${emp.name} (Gaji Pokok Rp ${nextProfile.baseSalary.toLocaleString('id-ID')}).`,
    entityType: 'payroll_profile',
    entityId: emp.id,
    entityLabel: emp.name,
    httpMethod: 'PUT',
    endpoint: `/api/payroll/profiles/${employeeId}`,
  });
  return nextProfile;
}

export async function clientCreatePayrollAdjustment(
  token: string,
  payload: {
    employeeId: string;
    yearMonth: string;
    type: PayrollAdjustmentType;
    title: string;
    amount: number;
    date: string;
    notes: string;
  }
): Promise<PayrollAdjustment> {
  assertPayrollSession(token);
  const payDb = readPayrollDbSync();
  const mainDb = readAttendanceDbSync();
  const emp = mainDb.employees.find((e) => e.id === payload.employeeId);
  if (!emp) throw new HttpApiError(404, 'Karyawan tidak ditemukan.');
  const amount = Math.round(Number(payload.amount || 0));
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1000000000) {
    throw new HttpApiError(400, 'Nominal bonus/tunjangan/potongan harus lebih dari Rp 0.');
  }
  const adj: PayrollAdjustment = {
    id: `padj_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    employeeId: emp.id,
    employeeName: emp.name,
    yearMonth: String(payload.yearMonth).slice(0, 7),
    type: payload.type,
    title: String(payload.title).trim().slice(0, 80),
    amount,
    date: String(payload.date || formatDateLocal(new Date())).slice(0, 10),
    notes: String(payload.notes || '').trim().slice(0, 300),
    createdAt: new Date().toISOString(),
  };
  payDb.adjustments.push(adj);
  writePayrollDbSync(payDb);
  appendClientActivityLog({
    category: 'penggajian',
    action: 'payroll_adjustment_created',
    actionKind: 'create',
    severity: 'info',
    summary: `Menambah ${adj.type} gaji ${adj.employeeName}: "${adj.title}" (Rp ${adj.amount.toLocaleString('id-ID')}).`,
    entityType: 'payroll_adjustment',
    entityId: adj.id,
    entityLabel: `${adj.employeeName} · ${adj.title}`,
    httpMethod: 'POST',
    endpoint: '/api/payroll/adjustments',
  });
  return adj;
}

export async function clientDeletePayrollAdjustment(
  token: string,
  adjustmentId: string
): Promise<void> {
  assertPayrollSession(token);
  const payDb = readPayrollDbSync();
  const target = payDb.adjustments.find((a) => a.id === adjustmentId);
  payDb.adjustments = payDb.adjustments.filter((a) => a.id !== adjustmentId);
  writePayrollDbSync(payDb);
  appendClientActivityLog({
    category: 'penggajian',
    action: 'payroll_adjustment_deleted',
    actionKind: 'delete',
    severity: 'warning',
    summary: `Menghapus penyesuaian gaji ${target ? `${target.employeeName} (${target.title})` : adjustmentId}.`,
    entityType: 'payroll_adjustment',
    entityId: adjustmentId,
    entityLabel: target?.title || adjustmentId,
    httpMethod: 'DELETE',
    endpoint: `/api/payroll/adjustments/${adjustmentId}`,
  });
  void deleteBrowserSupabaseRow('payroll_adjustments', adjustmentId);
}

export async function clientCreateSalaryRaise(
  token: string,
  payload: {
    employeeId: string;
    effectiveMonth: string;
    raiseDate: string;
    method: SalaryRaiseMethod;
    percentIncrease?: number;
    newBaseSalary: number;
    newPositionAllowance: number;
    newTransportMealAllowance: number;
    newOtherAllowance: number;
    reason: string;
    notes: string;
    applyToProfile?: boolean;
  }
): Promise<SalaryRaiseRecord> {
  assertPayrollSession(token);
  const payDb = readPayrollDbSync();
  const mainDb = readAttendanceDbSync();
  const emp = mainDb.employees.find((e) => e.id === payload.employeeId);
  if (!emp) throw new HttpApiError(404, 'Karyawan tidak ditemukan.');
  const idx = payDb.profiles.findIndex((p) => p.employeeId === emp.id);
  const existing = idx >= 0 ? payDb.profiles[idx] : undefined;

  const cleanMoney = (val: unknown, fallback: number) =>
    Math.max(0, Math.min(1000000000, Math.round(Number(val ?? fallback) || 0)));

  const prevBase = existing?.baseSalary ?? 0;
  const prevPos = existing?.positionAllowance ?? 0;
  const prevTrans = existing?.transportMealAllowance ?? 0;
  const prevOther = existing?.otherAllowance ?? 0;
  const newBase = cleanMoney(payload.newBaseSalary, prevBase);
  const newPos = cleanMoney(payload.newPositionAllowance, prevPos);
  const newTrans = cleanMoney(payload.newTransportMealAllowance, prevTrans);
  const newOther = cleanMoney(payload.newOtherAllowance, prevOther);
  const applyNow = payload.applyToProfile !== false;
  const nowIso = new Date().toISOString();

  const raiseRecord: SalaryRaiseRecord = {
    id: `raise_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    employeeId: emp.id,
    employeeName: emp.name,
    effectiveMonth: String(payload.effectiveMonth).slice(0, 7),
    raiseDate: String(payload.raiseDate || nowIso.slice(0, 10)).slice(0, 10),
    method: payload.method === 'persentase' ? 'persentase' : 'nominal',
    percentIncrease:
      payload.percentIncrease !== undefined ? Number(payload.percentIncrease) : undefined,
    previousBaseSalary: prevBase,
    newBaseSalary: newBase,
    previousPositionAllowance: prevPos,
    newPositionAllowance: newPos,
    previousTransportMealAllowance: prevTrans,
    newTransportMealAllowance: newTrans,
    previousOtherAllowance: prevOther,
    newOtherAllowance: newOther,
    reason: String(payload.reason).trim().slice(0, 100),
    notes: String(payload.notes || '').trim().slice(0, 300),
    appliedToProfile: applyNow,
    createdAt: nowIso,
  };
  payDb.salaryRaises.push(raiseRecord);

  if (applyNow) {
    const updatedProfile: EmployeeSalaryProfile = {
      employeeId: emp.id,
      baseSalary: newBase,
      positionAllowance: newPos,
      transportMealAllowance: newTrans,
      otherAllowance: newOther,
      overtimeHourlyRate:
        existing?.overtimeHourlyRate ?? payDb.settings.defaultOvertimeHourlyRate,
      paydayDay: existing?.paydayDay ?? payDb.settings.paydayDayOfMonth,
      bpjsKesehatanMode: existing?.bpjsKesehatanMode ?? 'default_pct',
      bpjsKesehatanValue: existing?.bpjsKesehatanValue ?? 0,
      bpjsTkMode: existing?.bpjsTkMode ?? 'default_pct',
      bpjsTkValue: existing?.bpjsTkValue ?? 0,
      fixedDeductions: existing?.fixedDeductions ?? [],
      paymentMethod: existing?.paymentMethod ?? 'transfer',
      bankName: existing?.bankName ?? 'BCA',
      bankAccountNumber: existing?.bankAccountNumber ?? '',
      bankAccountHolder: existing?.bankAccountHolder ?? emp.name,
      notes: existing?.notes ?? '',
      updatedAt: nowIso,
    };
    if (idx >= 0) payDb.profiles[idx] = updatedProfile;
    else payDb.profiles.push(updatedProfile);
  }
  writePayrollDbSync(payDb);
  appendClientActivityLog({
    category: 'penggajian',
    action: 'salary_raise_created',
    actionKind: 'create',
    severity: 'info',
    summary: `Mencatat kenaikan gaji ${raiseRecord.employeeName} efektif ${raiseRecord.effectiveMonth} (Gaji Pokok Rp ${raiseRecord.newBaseSalary.toLocaleString('id-ID')}).`,
    entityType: 'salary_raise',
    entityId: raiseRecord.id,
    entityLabel: raiseRecord.employeeName,
    httpMethod: 'POST',
    endpoint: '/api/payroll/raises',
  });
  return raiseRecord;
}

export async function clientDeleteSalaryRaise(token: string, raiseId: string): Promise<void> {
  assertPayrollSession(token);
  const payDb = readPayrollDbSync();
  const target = payDb.salaryRaises.find((r) => r.id === raiseId);
  payDb.salaryRaises = payDb.salaryRaises.filter((r) => r.id !== raiseId);
  writePayrollDbSync(payDb);
  appendClientActivityLog({
    category: 'penggajian',
    action: 'salary_raise_deleted',
    actionKind: 'delete',
    severity: 'warning',
    summary: `Menghapus riwayat kenaikan gaji ${target ? target.employeeName : raiseId}.`,
    entityType: 'salary_raise',
    entityId: raiseId,
    entityLabel: target?.employeeName || raiseId,
    httpMethod: 'DELETE',
    endpoint: `/api/payroll/raises/${raiseId}`,
  });
  void deleteBrowserSupabaseRow('payroll_raises', raiseId);
}

export async function clientUpdatePayrollMonthlyStatus(
  token: string,
  payload: { employeeId: string; yearMonth: string; status: PayrollRecordStatus }
): Promise<PayrollMonthlyStatus> {
  assertPayrollSession(token);
  const payDb = readPayrollDbSync();
  const ym = String(payload.yearMonth).slice(0, 7);
  const id = `${payload.employeeId}__${ym}`;
  const nowIso = new Date().toISOString();
  const nextItem: PayrollMonthlyStatus = {
    id,
    employeeId: payload.employeeId,
    yearMonth: ym,
    status: payload.status,
    paidAt: payload.status === 'dibayar' ? nowIso : undefined,
    updatedAt: nowIso,
  };
  const idx = payDb.statuses.findIndex(
    (s) => s.employeeId === payload.employeeId && s.yearMonth === ym
  );
  if (idx >= 0) payDb.statuses[idx] = nextItem;
  else payDb.statuses.push(nextItem);
  writePayrollDbSync(payDb);
  appendClientActivityLog({
    category: 'penggajian',
    action: 'payroll_status_updated',
    actionKind: 'update',
    severity: 'info',
    summary: `Mengubah status slip gaji periode ${ym} (${payload.employeeId}) menjadi ${payload.status}.`,
    entityType: 'payroll_status',
    entityId: id,
    httpMethod: 'PUT',
    endpoint: '/api/payroll/status',
  });
  return nextItem;
}

export async function clientGetPayrollBackupPayload(
  token: string
): Promise<Record<string, unknown>> {
  assertPayrollSession(token);
  const payDb = readPayrollDbSync();
  appendClientActivityLog({
    category: 'backup_reset',
    action: 'payroll_backup_exported',
    actionKind: 'export',
    severity: 'info',
    summary: `Mengunduh backup JSON penggajian (${payDb.profiles.length} profil gaji).`,
    entityType: 'backup',
    httpMethod: 'GET',
    endpoint: '/api/payroll/backup',
  });
  return {
    app: 'KaryaPresensi-Payroll',
    version: 1,
    exportedAt: new Date().toISOString(),
    ...payDb,
  };
}

export async function clientRestorePayrollBackup(
  token: string,
  backupPayload: unknown
): Promise<PayrollDatabaseState> {
  assertPayrollSession(token);
  const body = backupPayload as Partial<PayrollDatabaseState>;
  if (!body || !Array.isArray(body.profiles) || !Array.isArray(body.adjustments)) {
    throw new HttpApiError(400, 'Format file backup gaji tidak valid.');
  }
  const restored: PayrollDatabaseState = {
    settings: normalizePayrollSettings(body.settings),
    profiles: body.profiles,
    adjustments: body.adjustments,
    salaryRaises: Array.isArray(body.salaryRaises) ? body.salaryRaises : [],
    statuses: Array.isArray(body.statuses) ? body.statuses : [],
  };
  writePayrollDbSync(restored);
  appendClientActivityLog({
    category: 'backup_reset',
    action: 'payroll_backup_restored',
    actionKind: 'update',
    severity: 'warning',
    summary: `Merestore backup penggajian (${restored.profiles.length} profil, ${restored.adjustments.length} penyesuaian).`,
    entityType: 'backup',
    httpMethod: 'POST',
    endpoint: '/api/payroll/restore',
  });
  return restored;
}

// ============================================================================
// FINANCE DIRECT CLIENT OPERATIONS (Admin Mode gated & Dual Workspace isolated)
// ============================================================================

function assertAdminSession(token: string): void {
  requireClientSession(
    'admin',
    token,
    'Akses keuangan hanya tersedia pada Mode Admin. Silakan masuk Mode Admin terlebih dahulu.',
    'Sesi Mode Admin telah berakhir. Silakan masuk kembali ke Mode Admin.'
  );
}

function assertSuperuserSessionToken(token: string): void {
  const sessions = readSessions();
  const now = Date.now();
  const isAtt = Boolean(
    token &&
      sessions.attendanceAdmin[token] &&
      sessions.attendanceAdmin[token] > now &&
      superuserClientAdminTokens.has(token)
  );
  const isFin = Boolean(
    token &&
      sessions.admin[token] &&
      sessions.admin[token] > now &&
      superuserClientAdminTokens.has(token)
  );
  if (!isAtt && !isFin) {
    throw new HttpApiError(403, 'Halaman Log Aktivitas hanya tersedia untuk sesi Superuser aktif.');
  }
}

function getClientTokenFinanceWorkspace(adminToken: string): FinanceWorkspaceAccess {
  if (superuserClientAdminTokens.has(adminToken)) return 'all';
  return clientFinanceTokenWorkspaces.get(adminToken) || 'akun_1';
}

function resolveClientFinanceWorkspace(
  adminToken: string,
  requestedWorkspace?: FinanceWorkspaceAccess,
  allowConsolidated = false
): FinanceWorkspaceAccess {
  const isSuper = superuserClientAdminTokens.has(adminToken);
  const sessionAccess = getClientTokenFinanceWorkspace(adminToken);
  const reqWs = requestedWorkspace;

  if (isSuper) {
    if (reqWs === 'all' && allowConsolidated) return 'all';
    if (reqWs === 'akun_1' || reqWs === 'akun_2') return reqWs;
    return allowConsolidated ? 'all' : 'akun_1';
  }

  const fixedWs: FinanceWorkspaceId = sessionAccess === 'akun_2' ? 'akun_2' : 'akun_1';
  if (reqWs === 'all') {
    appendClientActivityLog({
      category: 'keuangan',
      action: 'finance_workspace_forbidden',
      severity: 'critical',
      summary: `Upaya akses gabungan seluruh akun keuangan ditolak (${fixedWs})`,
      financeWorkspaceId: fixedWs,
      httpMethod: 'GET',
      endpoint: '/api/finance/state',
    });
    throw new HttpApiError(403, 'Akses gabungan seluruh akun keuangan tidak diizinkan untuk sesi ini.');
  }
  if (reqWs && reqWs !== fixedWs) {
    appendClientActivityLog({
      category: 'keuangan',
      action: 'finance_workspace_forbidden',
      severity: 'critical',
      summary: `Upaya akses lintas akun keuangan ditolak (diminta: ${reqWs}, sesi: ${fixedWs})`,
      financeWorkspaceId: fixedWs,
      metadata: { requestedWorkspace: reqWs, sessionWorkspace: fixedWs },
    });
    throw new HttpApiError(403, 'Akses ditolak: sesi ini hanya memiliki izin untuk satu akun keuangan.');
  }
  return fixedWs;
}

function resolveClientConcreteFinanceWorkspace(
  adminToken: string,
  requestedWorkspace?: FinanceWorkspaceAccess,
  fallbackExistingId?: string,
  collection?: 'accounts' | 'categories' | 'transactions' | 'transfers' | 'obosEntries'
): FinanceWorkspaceId {
  const isSuper = superuserClientAdminTokens.has(adminToken);
  const sessionAccess = getClientTokenFinanceWorkspace(adminToken);

  if (!isSuper) {
    const fixedWs: FinanceWorkspaceId = sessionAccess === 'akun_2' ? 'akun_2' : 'akun_1';
    if (requestedWorkspace && requestedWorkspace !== fixedWs) {
      appendClientActivityLog({
        category: 'keuangan',
        action: 'finance_workspace_forbidden',
        severity: 'critical',
        summary: `Upaya mutasi lintas akun keuangan ditolak (diminta: ${requestedWorkspace}, sesi: ${fixedWs})`,
        financeWorkspaceId: fixedWs,
      });
      throw new HttpApiError(403, 'Akses ditolak: sesi ini tidak diizinkan mengakses akun keuangan lain.');
    }
    return fixedWs;
  }

  if (requestedWorkspace === 'akun_1' || requestedWorkspace === 'akun_2') {
    return requestedWorkspace;
  }

  if (fallbackExistingId && collection) {
    const fin2 = readFinanceDbSync('akun_2');
    const in2 = (fin2[collection] as { id: string }[]).some((item) => item.id === fallbackExistingId);
    if (in2) return 'akun_2';
    const fin1 = readFinanceDbSync('akun_1');
    const in1 = (fin1[collection] as { id: string }[]).some((item) => item.id === fallbackExistingId);
    if (in1) return 'akun_1';
    if (fallbackExistingId.startsWith('ak2_')) return 'akun_2';
  }
  return 'akun_1';
}

export async function clientFetchFinanceState(
  adminToken: string,
  workspaceId?: FinanceWorkspaceAccess
): Promise<FinanceDatabaseState> {
  await ensureClientHydratedOnce();
  assertAdminSession(adminToken);
  await ensureBrowserScopeFreshFromSupabase('finance');
  const resolved = resolveClientFinanceWorkspace(adminToken, workspaceId, true);
  if (resolved === 'all') {
    return readConsolidatedClientFinanceDb();
  }
  return readFinanceDbSync(resolved);
}

export async function clientFetchFinancePayrollOverview(
  adminToken: string
): Promise<PayrollDatabaseState> {
  await ensureClientHydratedOnce();
  assertAdminSession(adminToken);
  await ensureBrowserScopeFreshFromSupabase('payroll');
  return readPayrollDbSync();
}

export async function clientPayEmployeeSalary(
  adminToken: string,
  payload: {
    employeeId: string;
    yearMonth: string;
    date?: string;
    method: FinancePaymentMethod;
    accountId?: string;
    categoryId?: string;
    title?: string;
    referenceNo?: string;
    amount: number;
    notes?: string;
    markPayrollPaid?: boolean;
    workspaceId?: FinanceWorkspaceId;
  }
): Promise<{
  transaction: FinanceTransaction;
  categoryCreated?: FinanceCategory;
  payrollStatus?: PayrollMonthlyStatus;
}> {
  await ensureClientHydratedOnce();
  assertAdminSession(adminToken);
  const ws = resolveClientConcreteFinanceWorkspace(adminToken, payload.workspaceId);
  const mainDb = readAttendanceDbSync();
  const finDb = readFinanceDbSync(ws);
  const payDb = readPayrollDbSync();

  const emp = mainDb.employees.find((e) => e.id === String(payload.employeeId || '').trim());
  if (!emp) {
    throw new HttpApiError(404, 'Karyawan tidak ditemukan.');
  }

  const ym = String(payload.yearMonth || '').trim().slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(ym)) {
    throw new HttpApiError(400, 'Periode bulan gaji (YYYY-MM) tidak valid.');
  }

  const dateStr = String(payload.date || formatDateLocal(new Date())).trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    throw new HttpApiError(400, 'Tanggal pembayaran gaji (YYYY-MM-DD) tidak valid.');
  }

  const method: FinancePaymentMethod = payload.method === 'cash' ? 'cash' : 'transfer';
  const amount = Math.round(Number(payload.amount || 0));
  if (!Number.isFinite(amount) || amount <= 0 || amount > 100000000000) {
    throw new HttpApiError(400, 'Nominal pembayaran gaji harus lebih dari Rp 0.');
  }

  const nowIso = new Date().toISOString();
  let createdCategory: FinanceCategory | undefined;
  let cat = payload.categoryId
    ? finDb.categories.find((c) => c.id === payload.categoryId && c.type === 'pengeluaran')
    : undefined;
  if (!cat) {
    cat = finDb.categories.find(
      (c) =>
        c.type === 'pengeluaran' &&
        (c.id === 'fcat_exp_gaji' || c.id === 'ak2_fcat_exp_gaji' || c.name.toLowerCase().includes('gaji'))
    );
  }
  if (!cat) {
    const defaultSalaryCatId = prefixClientIdForWorkspace('fcat_exp_gaji', ws);
    const hasDefaultId = finDb.categories.some((c) => c.id === defaultSalaryCatId);
    createdCategory = {
      id: hasDefaultId
        ? prefixClientIdForWorkspace(`fcat_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, ws)
        : defaultSalaryCatId,
      workspaceId: ws,
      name: 'Gaji & Tunjangan Karyawan',
      type: 'pengeluaran',
      description: 'Pembayaran gaji bulanan, lembur, tunjangan, dan bonus karyawan',
      createdAt: nowIso,
    };
    finDb.categories.push(createdCategory);
    cat = createdCategory;
  }

  const targetKind: FinanceAccountKind = method === 'cash' ? 'cash' : 'rekening';
  const candidateAccount = payload.accountId
    ? finDb.accounts.find((a) => a.id === payload.accountId && a.kind === targetKind)
    : undefined;
  const matchedAccount =
    candidateAccount || finDb.accounts.find((a) => a.kind === targetKind);

  const tx: FinanceTransaction = {
    id: prefixClientIdForWorkspace(`ftx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, ws),
    workspaceId: ws,
    date: dateStr,
    type: 'pengeluaran',
    method,
    categoryId: cat.id,
    categoryName: cat.name,
    accountId: matchedAccount?.id,
    title:
      String(payload.title || '').trim().slice(0, 100) ||
      `Pembayaran Gaji ${ym} — ${emp.name}`,
    counterparty: `${emp.name} (${emp.employeeCode})`.slice(0, 80),
    bankAccount: matchedAccount
      ? formatFinanceAccountDisplay(matchedAccount)
      : method === 'cash'
      ? 'Kas Tunai Utama'
      : 'Transfer Bank',
    referenceNo: String(payload.referenceNo || '').trim().slice(0, 40),
    amount,
    notes:
      String(payload.notes || '').trim().slice(0, 300) ||
      `Pembayaran gaji karyawan periode ${ym}`,
    recordedBy: 'Admin Mode',
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  finDb.transactions.push(tx);
  writeFinanceDbSync(finDb, ws);

  let payrollStatus: PayrollMonthlyStatus | undefined;
  if (payload.markPayrollPaid !== false) {
    payrollStatus = {
      id: `${emp.id}__${ym}`,
      employeeId: emp.id,
      yearMonth: ym,
      status: 'dibayar',
      paidAt: nowIso,
      updatedAt: nowIso,
    };
    const stIdx = payDb.statuses.findIndex(
      (s) => s.employeeId === emp.id && s.yearMonth === ym
    );
    if (stIdx >= 0) payDb.statuses[stIdx] = payrollStatus;
    else payDb.statuses.push(payrollStatus);
    writePayrollDbSync(payDb);
  }

  appendClientActivityLog({
    category: 'keuangan',
    action: 'pay_employee_salary',
    severity: 'info',
    summary: `Membayar gaji ${emp.name} (${ym}) sebesar Rp ${amount.toLocaleString('id-ID')} via ${tx.bankAccount}`,
    entityType: 'finance_transaction',
    entityId: tx.id,
    entityLabel: tx.title,
    financeWorkspaceId: ws,
    httpMethod: 'POST',
    endpoint: '/api/finance/pay-salary',
  });

  return {
    transaction: tx,
    ...(createdCategory ? { categoryCreated: createdCategory } : {}),
    ...(payrollStatus ? { payrollStatus } : {}),
  };
}

export async function clientPayEmployeeKasbon(
  adminToken: string,
  payload: {
    employeeId: string;
    direction?: 'cairkan' | 'pelunasan';
    yearMonth?: string;
    date?: string;
    method: FinancePaymentMethod;
    accountId?: string;
    categoryId?: string;
    title?: string;
    referenceNo?: string;
    amount: number;
    notes?: string;
    syncToPayrollDeduction?: boolean;
    workspaceId?: FinanceWorkspaceId;
  }
): Promise<{
  transaction: FinanceTransaction;
  categoryCreated?: FinanceCategory;
  payrollAdjustment?: PayrollAdjustment;
}> {
  await ensureClientHydratedOnce();
  assertAdminSession(adminToken);
  const ws = resolveClientConcreteFinanceWorkspace(adminToken, payload.workspaceId);
  const db = readAttendanceDbSync();
  const finDb = readFinanceDbSync(ws);
  const payDb = readPayrollDbSync();

  const emp = db.employees.find((e) => e.id === String(payload.employeeId || '').trim());
  if (!emp) {
    throw new HttpApiError(404, 'Karyawan tidak ditemukan.');
  }

  const direction: 'cairkan' | 'pelunasan' =
    payload.direction === 'pelunasan' ? 'pelunasan' : 'cairkan';
  const txType: FinanceTransactionType =
    direction === 'pelunasan' ? 'pendapatan' : 'pengeluaran';

  const dateStr = String(payload.date || formatDateLocal(new Date())).trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    throw new HttpApiError(400, 'Tanggal transaksi kasbon (YYYY-MM-DD) tidak valid.');
  }

  const ym = String(payload.yearMonth || dateStr.slice(0, 7)).trim().slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(ym)) {
    throw new HttpApiError(400, 'Periode bulan potong gaji (YYYY-MM) tidak valid.');
  }

  const method: FinancePaymentMethod = payload.method === 'transfer' ? 'transfer' : 'cash';
  const amount = Math.round(Number(payload.amount || 0));
  if (!Number.isFinite(amount) || amount <= 0 || amount > 100000000000) {
    throw new HttpApiError(400, 'Nominal kasbon harus lebih dari Rp 0.');
  }

  const nowIso = new Date().toISOString();
  const defaultCatBaseId = direction === 'pelunasan' ? 'fcat_inc_kasbon' : 'fcat_exp_kasbon';
  const kasbonDefaultCatId = prefixClientIdForWorkspace(defaultCatBaseId, ws);
  let createdCategory: FinanceCategory | undefined;
  let cat = payload.categoryId
    ? finDb.categories.find((c) => c.id === payload.categoryId && c.type === txType)
    : undefined;
  if (!cat) {
    cat = finDb.categories.find(
      (c) =>
        c.type === txType &&
        (c.id === kasbonDefaultCatId || c.name.toLowerCase().includes('kasbon'))
    );
  }
  if (!cat) {
    const hasDefaultId = finDb.categories.some((c) => c.id === kasbonDefaultCatId);
    createdCategory = {
      id: hasDefaultId
        ? prefixClientIdForWorkspace(`fcat_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, ws)
        : kasbonDefaultCatId,
      workspaceId: ws,
      name: direction === 'pelunasan' ? 'Pelunasan Kasbon Karyawan' : 'Kasbon Karyawan',
      type: txType,
      description:
        direction === 'pelunasan'
          ? 'Penerimaan pengembalian atau cicilan kasbon dari karyawan'
          : 'Pencairan kasbon atau pinjaman gaji karyawan',
      createdAt: nowIso,
    };
    finDb.categories.push(createdCategory);
    cat = createdCategory;
  }

  const targetKind: FinanceAccountKind = method === 'cash' ? 'cash' : 'rekening';
  const candidateAccount = payload.accountId
    ? finDb.accounts.find((a) => a.id === payload.accountId && a.kind === targetKind)
    : undefined;
  const matchedAccount =
    candidateAccount || finDb.accounts.find((a) => a.kind === targetKind);

  const cleanTitle =
    String(payload.title || '').trim().slice(0, 100) ||
    (direction === 'pelunasan'
      ? `Pelunasan Kasbon — ${emp.name}`
      : `Kasbon Karyawan — ${emp.name}`);
  const cleanRef = String(payload.referenceNo || '').trim().slice(0, 40);
  const cleanNotes = String(payload.notes || '').trim().slice(0, 300);
  const resolvedAccountLabel = matchedAccount
    ? formatFinanceAccountDisplay(matchedAccount)
    : method === 'cash'
    ? 'Kas Tunai Utama'
    : 'Transfer Bank';

  const tx: FinanceTransaction = {
    id: prefixClientIdForWorkspace(`ftx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, ws),
    workspaceId: ws,
    date: dateStr,
    type: txType,
    method,
    categoryId: cat.id,
    categoryName: cat.name,
    accountId: matchedAccount?.id,
    title: cleanTitle,
    counterparty: `${emp.name} (${emp.employeeCode})`.slice(0, 80),
    bankAccount: resolvedAccountLabel,
    referenceNo: cleanRef,
    amount,
    notes:
      cleanNotes ||
      (direction === 'pelunasan'
        ? `Penerimaan pengembalian kasbon karyawan (${ym})`
        : `Pencairan kasbon karyawan (potong gaji ${ym})`),
    recordedBy: 'Admin Mode',
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  finDb.transactions.push(tx);
  writeFinanceDbSync(finDb, ws);

  let payrollAdjustment: PayrollAdjustment | undefined;
  if (direction === 'cairkan' && payload.syncToPayrollDeduction !== false) {
    payrollAdjustment = {
      id: `padj_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      employeeId: emp.id,
      employeeName: emp.name,
      yearMonth: ym,
      type: 'potongan',
      title: cleanTitle.slice(0, 80) || `Kasbon Karyawan (${dateStr})`,
      amount,
      date: dateStr,
      notes: (cleanNotes || `Kasbon via ${resolvedAccountLabel}`).slice(0, 300),
      createdAt: nowIso,
    };
    payDb.adjustments.push(payrollAdjustment);
    writePayrollDbSync(payDb);
  }

  appendClientActivityLog({
    category: 'keuangan',
    action: direction === 'pelunasan' ? 'repay_employee_kasbon' : 'pay_employee_kasbon',
    severity: 'info',
    summary:
      direction === 'pelunasan'
        ? `Menerima pelunasan kasbon ${emp.name} sebesar Rp ${amount.toLocaleString('id-ID')} via ${resolvedAccountLabel}`
        : `Membayar kasbon karyawan ${emp.name} sebesar Rp ${amount.toLocaleString('id-ID')} via ${resolvedAccountLabel}${payrollAdjustment ? ` (potong gaji ${ym})` : ''}`,
    entityType: 'finance_transaction',
    entityId: tx.id,
    entityLabel: tx.title,
    financeWorkspaceId: ws,
    httpMethod: 'POST',
    endpoint: '/api/finance/pay-kasbon',
  });

  return {
    transaction: tx,
    ...(createdCategory ? { categoryCreated: createdCategory } : {}),
    ...(payrollAdjustment ? { payrollAdjustment } : {}),
  };
}

export async function clientCreateFinanceAccount(
  adminToken: string,
  payload: {
    name: string;
    kind: FinanceAccountKind;
    bankName?: string;
    accountNumber?: string;
    holderName?: string;
    openingBalance?: number;
    workspaceId?: FinanceWorkspaceId;
  }
): Promise<FinanceAccount> {
  assertAdminSession(adminToken);
  const ws = resolveClientConcreteFinanceWorkspace(adminToken, payload.workspaceId);
  const finDb = readFinanceDbSync(ws);
  const name = String(payload.name || '').trim().slice(0, 80);
  if (!name) throw new HttpApiError(400, 'Nama kas atau rekening wajib diisi.');
  if (finDb.accounts.some((a) => a.name.toLowerCase() === name.toLowerCase())) {
    throw new HttpApiError(400, `Akun "${name}" sudah terdaftar.`);
  }
  const kind: FinanceAccountKind = payload.kind === 'cash' ? 'cash' : 'rekening';
  const newAcc: FinanceAccount = {
    id: prefixClientIdForWorkspace(`facc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, ws),
    workspaceId: ws,
    name,
    kind,
    bankName:
      kind === 'cash'
        ? 'Kas Tunai'
        : String(payload.bankName || name).trim().slice(0, 60),
    accountNumber:
      kind === 'cash'
        ? '-'
        : String(payload.accountNumber || '').trim().slice(0, 60),
    holderName: String(payload.holderName || '').trim().slice(0, 100),
    openingBalance: Math.max(0, Math.round(Number(payload.openingBalance || 0))),
    createdAt: new Date().toISOString(),
  };
  finDb.accounts.push(newAcc);
  writeFinanceDbSync(finDb, ws);
  appendClientActivityLog({
    category: 'keuangan',
    action: 'create_finance_account',
    severity: 'info',
    summary: `Membuat akun kas/rekening "${newAcc.name}" (${ws})`,
    entityType: 'finance_account',
    entityId: newAcc.id,
    entityLabel: newAcc.name,
    financeWorkspaceId: ws,
    httpMethod: 'POST',
    endpoint: '/api/finance/accounts',
  });
  return newAcc;
}

export async function clientUpdateFinanceAccount(
  adminToken: string,
  accountId: string,
  payload: Partial<{
    name: string;
    bankName: string;
    accountNumber: string;
    holderName: string;
    openingBalance: number;
    workspaceId: FinanceWorkspaceId;
  }>
): Promise<FinanceAccount> {
  assertAdminSession(adminToken);
  const ws = resolveClientConcreteFinanceWorkspace(
    adminToken,
    payload.workspaceId,
    accountId,
    'accounts'
  );
  const finDb = readFinanceDbSync(ws);
  const idx = finDb.accounts.findIndex((a) => a.id === accountId);
  if (idx === -1) throw new HttpApiError(404, 'Akun kas atau rekening tidak ditemukan.');
  const existing = finDb.accounts[idx];
  const nextName =
    payload.name !== undefined ? String(payload.name).trim().slice(0, 80) : existing.name;
  if (!nextName) throw new HttpApiError(400, 'Nama akun tidak boleh kosong.');
  if (
    finDb.accounts.some(
      (a) => a.id !== accountId && a.name.toLowerCase() === nextName.toLowerCase()
    )
  ) {
    throw new HttpApiError(400, `Nama akun "${nextName}" sudah digunakan.`);
  }
  const updated: FinanceAccount = {
    ...existing,
    workspaceId: ws,
    name: nextName,
    bankName:
      payload.bankName !== undefined
        ? String(payload.bankName).trim().slice(0, 60)
        : existing.bankName,
    accountNumber:
      payload.accountNumber !== undefined
        ? String(payload.accountNumber).trim().slice(0, 60)
        : existing.accountNumber,
    holderName:
      payload.holderName !== undefined
        ? String(payload.holderName).trim().slice(0, 100)
        : existing.holderName,
    openingBalance:
      payload.openingBalance !== undefined
        ? Math.max(0, Math.round(Number(payload.openingBalance || 0)))
        : existing.openingBalance,
  };
  finDb.accounts[idx] = updated;
  const label = formatFinanceAccountDisplay(updated);
  finDb.transactions = finDb.transactions.map((t) =>
    t.accountId === accountId ? { ...t, bankAccount: label } : t
  );
  finDb.transfers = finDb.transfers.map((tr) => ({
    ...tr,
    fromAccountName: tr.fromAccountId === accountId ? label : tr.fromAccountName,
    toAccountName: tr.toAccountId === accountId ? label : tr.toAccountName,
  }));
  writeFinanceDbSync(finDb, ws);
  appendClientActivityLog({
    category: 'keuangan',
    action: 'update_finance_account',
    severity: 'info',
    summary: `Memperbarui akun kas/rekening "${updated.name}" (${ws})`,
    entityType: 'finance_account',
    entityId: updated.id,
    entityLabel: updated.name,
    financeWorkspaceId: ws,
    httpMethod: 'PUT',
    endpoint: `/api/finance/accounts/${accountId}`,
  });
  return updated;
}

export async function clientDeleteFinanceAccount(
  adminToken: string,
  accountId: string,
  workspaceId?: FinanceWorkspaceId
): Promise<void> {
  assertAdminSession(adminToken);
  const ws = resolveClientConcreteFinanceWorkspace(adminToken, workspaceId, accountId, 'accounts');
  const finDb = readFinanceDbSync(ws);
  const targetAcc = finDb.accounts.find((a) => a.id === accountId);
  if (!targetAcc) {
    throw new HttpApiError(404, 'Akun kas atau rekening tidak ditemukan.');
  }
  if (finDb.transactions.some((t) => t.accountId === accountId)) {
    throw new HttpApiError(
      400,
      'Akun tidak dapat dihapus karena masih digunakan oleh transaksi keuangan.'
    );
  }
  if (
    finDb.transfers.some(
      (tr) => tr.fromAccountId === accountId || tr.toAccountId === accountId
    )
  ) {
    throw new HttpApiError(
      400,
      'Akun tidak dapat dihapus karena masih tercatat pada riwayat perpindahan dana.'
    );
  }
  finDb.accounts = finDb.accounts.filter((a) => a.id !== accountId);
  writeFinanceDbSync(finDb, ws);
  if (ws === 'akun_1') {
    void deleteBrowserSupabaseRow('finance_accounts', accountId);
  }
  appendClientActivityLog({
    category: 'keuangan',
    action: 'delete_finance_account',
    severity: 'warning',
    summary: `Menghapus akun kas/rekening "${targetAcc.name}" (${ws})`,
    entityType: 'finance_account',
    entityId: accountId,
    entityLabel: targetAcc.name,
    financeWorkspaceId: ws,
    httpMethod: 'DELETE',
    endpoint: `/api/finance/accounts/${accountId}`,
  });
}

export async function clientCreateFinanceTransfer(
  adminToken: string,
  payload: {
    date: string;
    fromAccountId: string;
    toAccountId: string;
    amount: number;
    referenceNo?: string;
    notes?: string;
    workspaceId?: FinanceWorkspaceId;
  }
): Promise<FinanceTransfer> {
  assertAdminSession(adminToken);
  const ws = resolveClientConcreteFinanceWorkspace(adminToken, payload.workspaceId);
  const finDb = readFinanceDbSync(ws);
  if (!payload.date || !payload.fromAccountId || !payload.toAccountId) {
    throw new HttpApiError(400, 'Tanggal, akun asal, dan akun tujuan wajib diisi.');
  }
  if (payload.fromAccountId === payload.toAccountId) {
    throw new HttpApiError(400, 'Akun asal dan akun tujuan tidak boleh sama.');
  }
  const fromAcc = finDb.accounts.find((a) => a.id === payload.fromAccountId);
  const toAcc = finDb.accounts.find((a) => a.id === payload.toAccountId);
  if (!fromAcc || !toAcc) {
    throw new HttpApiError(404, 'Akun kas atau rekening tidak ditemukan.');
  }
  const amount = Math.round(Number(payload.amount || 0));
  if (!Number.isFinite(amount) || amount <= 0 || amount > 100000000000) {
    throw new HttpApiError(400, 'Nominal perpindahan dana harus lebih dari Rp 0.');
  }
  const tr: FinanceTransfer = {
    id: prefixClientIdForWorkspace(`ftr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, ws),
    workspaceId: ws,
    date: String(payload.date).slice(0, 10),
    fromAccountId: fromAcc.id,
    fromAccountName: formatFinanceAccountDisplay(fromAcc),
    toAccountId: toAcc.id,
    toAccountName: formatFinanceAccountDisplay(toAcc),
    amount,
    referenceNo: String(payload.referenceNo || '').trim().slice(0, 40),
    notes: String(payload.notes || '').trim().slice(0, 300),
    recordedBy: 'Admin Mode',
    createdAt: new Date().toISOString(),
  };
  finDb.transfers.push(tr);
  writeFinanceDbSync(finDb, ws);
  appendClientActivityLog({
    category: 'keuangan',
    action: 'create_finance_transfer',
    severity: 'info',
    summary: `Transfer internal ${tr.fromAccountName} → ${tr.toAccountName} (Rp ${tr.amount.toLocaleString('id-ID')})`,
    entityType: 'finance_transfer',
    entityId: tr.id,
    entityLabel: `${tr.fromAccountName} → ${tr.toAccountName}`,
    financeWorkspaceId: ws,
    httpMethod: 'POST',
    endpoint: '/api/finance/transfers',
  });
  return tr;
}

export async function clientDeleteFinanceTransfer(
  adminToken: string,
  transferId: string,
  workspaceId?: FinanceWorkspaceId
): Promise<void> {
  assertAdminSession(adminToken);
  const ws = resolveClientConcreteFinanceWorkspace(adminToken, workspaceId, transferId, 'transfers');
  const finDb = readFinanceDbSync(ws);
  const existing = finDb.transfers.find((tr) => tr.id === transferId);
  if (!existing) throw new HttpApiError(404, 'Riwayat perpindahan dana tidak ditemukan.');
  finDb.transfers = finDb.transfers.filter((tr) => tr.id !== transferId);
  writeFinanceDbSync(finDb, ws);
  if (ws === 'akun_1') {
    void deleteBrowserSupabaseRow('finance_transfers', transferId);
  }
  appendClientActivityLog({
    category: 'keuangan',
    action: 'delete_finance_transfer',
    severity: 'warning',
    summary: `Menghapus transfer internal ${existing.fromAccountName} → ${existing.toAccountName}`,
    entityType: 'finance_transfer',
    entityId: transferId,
    financeWorkspaceId: ws,
    httpMethod: 'DELETE',
    endpoint: `/api/finance/transfers/${transferId}`,
  });
}

export async function clientCreateFinanceCategory(
  adminToken: string,
  payload: {
    name: string;
    type: FinanceTransactionType;
    description?: string;
    workspaceId?: FinanceWorkspaceId;
  }
): Promise<FinanceCategory> {
  assertAdminSession(adminToken);
  const ws = resolveClientConcreteFinanceWorkspace(adminToken, payload.workspaceId);
  const finDb = readFinanceDbSync(ws);
  const name = String(payload.name || '').trim().slice(0, 60);
  if (!name) throw new HttpApiError(400, 'Nama kategori keuangan wajib diisi.');
  if (
    finDb.categories.some(
      (c) => c.type === payload.type && c.name.toLowerCase() === name.toLowerCase()
    )
  ) {
    throw new HttpApiError(400, `Kategori "${name}" sudah terdaftar.`);
  }
  const newCat: FinanceCategory = {
    id: prefixClientIdForWorkspace(`fcat_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, ws),
    workspaceId: ws,
    name,
    type: payload.type === 'pendapatan' ? 'pendapatan' : 'pengeluaran',
    description: String(payload.description || '').trim().slice(0, 160),
    createdAt: new Date().toISOString(),
  };
  finDb.categories.push(newCat);
  writeFinanceDbSync(finDb, ws);
  appendClientActivityLog({
    category: 'keuangan',
    action: 'create_finance_category',
    severity: 'info',
    summary: `Menambahkan kategori keuangan "${newCat.name}" (${newCat.type})`,
    entityType: 'finance_category',
    entityId: newCat.id,
    entityLabel: newCat.name,
    financeWorkspaceId: ws,
    httpMethod: 'POST',
    endpoint: '/api/finance/categories',
  });
  return newCat;
}

export async function clientUpdateFinanceCategory(
  adminToken: string,
  categoryId: string,
  payload: { name?: string; description?: string; workspaceId?: FinanceWorkspaceId }
): Promise<FinanceCategory> {
  assertAdminSession(adminToken);
  const ws = resolveClientConcreteFinanceWorkspace(
    adminToken,
    payload.workspaceId,
    categoryId,
    'categories'
  );
  const finDb = readFinanceDbSync(ws);
  const idx = finDb.categories.findIndex((c) => c.id === categoryId);
  if (idx === -1) throw new HttpApiError(404, 'Kategori tidak ditemukan.');
  const existing = finDb.categories[idx];
  const nextName =
    payload.name !== undefined ? String(payload.name).trim().slice(0, 60) : existing.name;
  if (!nextName) throw new HttpApiError(400, 'Nama kategori tidak boleh kosong.');
  if (
    finDb.categories.some(
      (c) => c.id !== categoryId && c.type === existing.type && c.name.toLowerCase() === nextName.toLowerCase()
    )
  ) {
    throw new HttpApiError(400, `Kategori "${nextName}" sudah digunakan.`);
  }
  const updated: FinanceCategory = {
    ...existing,
    workspaceId: ws,
    name: nextName,
    description:
      payload.description !== undefined
        ? String(payload.description).trim().slice(0, 160)
        : existing.description,
  };
  finDb.categories[idx] = updated;
  if (nextName !== existing.name) {
    finDb.transactions = finDb.transactions.map((t) =>
      t.categoryId === categoryId ? { ...t, categoryName: nextName } : t
    );
  }
  writeFinanceDbSync(finDb, ws);
  appendClientActivityLog({
    category: 'keuangan',
    action: 'update_finance_category',
    severity: 'info',
    summary: `Memperbarui kategori keuangan "${updated.name}"`,
    entityType: 'finance_category',
    entityId: updated.id,
    entityLabel: updated.name,
    financeWorkspaceId: ws,
    httpMethod: 'PUT',
    endpoint: `/api/finance/categories/${categoryId}`,
  });
  return updated;
}

export async function clientDeleteFinanceCategory(
  adminToken: string,
  categoryId: string,
  workspaceId?: FinanceWorkspaceId
): Promise<void> {
  assertAdminSession(adminToken);
  const ws = resolveClientConcreteFinanceWorkspace(
    adminToken,
    workspaceId,
    categoryId,
    'categories'
  );
  const finDb = readFinanceDbSync(ws);
  const cat = finDb.categories.find((c) => c.id === categoryId);
  if (!cat) throw new HttpApiError(404, 'Kategori tidak ditemukan.');
  if (finDb.transactions.some((t) => t.categoryId === categoryId)) {
    throw new HttpApiError(
      400,
      `Kategori "${cat.name}" tidak dapat dihapus karena masih digunakan oleh transaksi.`
    );
  }
  if (finDb.categories.filter((c) => c.type === cat.type).length <= 1) {
    throw new HttpApiError(400, `Minimal harus tersisa 1 kategori ${cat.type}.`);
  }
  finDb.categories = finDb.categories.filter((c) => c.id !== categoryId);
  writeFinanceDbSync(finDb, ws);
  if (ws === 'akun_1') {
    void deleteBrowserSupabaseRow('finance_categories', categoryId);
  }
  appendClientActivityLog({
    category: 'keuangan',
    action: 'delete_finance_category',
    severity: 'warning',
    summary: `Menghapus kategori keuangan "${cat.name}"`,
    entityType: 'finance_category',
    entityId: categoryId,
    entityLabel: cat.name,
    financeWorkspaceId: ws,
    httpMethod: 'DELETE',
    endpoint: `/api/finance/categories/${categoryId}`,
  });
}

export async function clientCreateFinanceTransaction(
  adminToken: string,
  payload: {
    date: string;
    type: FinanceTransactionType;
    method: FinancePaymentMethod;
    categoryId: string;
    accountId?: string;
    title: string;
    counterparty?: string;
    bankAccount?: string;
    referenceNo?: string;
    amount: number;
    notes?: string;
    workspaceId?: FinanceWorkspaceId;
  }
): Promise<FinanceTransaction> {
  assertAdminSession(adminToken);
  const ws = resolveClientConcreteFinanceWorkspace(adminToken, payload.workspaceId);
  const finDb = readFinanceDbSync(ws);
  if (!payload.date || !payload.type || !payload.method || !payload.title || !payload.categoryId) {
    throw new HttpApiError(
      400,
      'Tanggal, jenis transaksi, metode (Cash/Transfer), kategori, dan keterangan wajib diisi.'
    );
  }
  const cat = finDb.categories.find((c) => c.id === payload.categoryId);
  if (!cat) throw new HttpApiError(404, 'Kategori transaksi tidak ditemukan.');
  if (cat.type !== payload.type) {
    throw new HttpApiError(
      400,
      `Kategori "${cat.name}" adalah kategori ${cat.type}, tidak cocok dengan jenis transaksi ${payload.type}.`
    );
  }
  const targetKind: FinanceAccountKind = payload.method === 'cash' ? 'cash' : 'rekening';
  const candidateAccount = payload.accountId
    ? finDb.accounts.find((a) => a.id === payload.accountId && a.kind === targetKind)
    : undefined;
  const matchedAccount = candidateAccount || finDb.accounts.find((a) => a.kind === targetKind);
  const amount = Math.round(Number(payload.amount || 0));
  if (!Number.isFinite(amount) || amount <= 0 || amount > 100000000000) {
    throw new HttpApiError(400, 'Nominal transaksi harus lebih dari Rp 0.');
  }
  const nowIso = new Date().toISOString();
  const tx: FinanceTransaction = {
    id: prefixClientIdForWorkspace(`ftx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, ws),
    workspaceId: ws,
    date: String(payload.date).slice(0, 10),
    type: payload.type,
    method: payload.method,
    categoryId: cat.id,
    categoryName: cat.name,
    accountId: matchedAccount?.id,
    title: String(payload.title).trim().slice(0, 100),
    counterparty: String(payload.counterparty || '').trim().slice(0, 80),
    bankAccount: matchedAccount
      ? formatFinanceAccountDisplay(matchedAccount)
      : payload.method === 'cash'
      ? String(payload.bankAccount || 'Kas Tunai Utama').trim().slice(0, 80)
      : String(payload.bankAccount || 'Transfer Bank').trim().slice(0, 80),
    referenceNo: String(payload.referenceNo || '').trim().slice(0, 40),
    amount,
    notes: String(payload.notes || '').trim().slice(0, 300),
    recordedBy: 'Admin Mode',
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  finDb.transactions.push(tx);
  writeFinanceDbSync(finDb, ws);
  appendClientActivityLog({
    category: 'keuangan',
    action: 'create_finance_transaction',
    severity: 'info',
    summary: `Mencatat ${tx.type} "${tx.title}" sebesar Rp ${tx.amount.toLocaleString('id-ID')}`,
    entityType: 'finance_transaction',
    entityId: tx.id,
    entityLabel: tx.title,
    financeWorkspaceId: ws,
    httpMethod: 'POST',
    endpoint: '/api/finance/transactions',
  });
  return tx;
}

export async function clientUpdateFinanceTransaction(
  adminToken: string,
  txId: string,
  payload: Partial<{
    date: string;
    type: FinanceTransactionType;
    method: FinancePaymentMethod;
    categoryId: string;
    accountId: string;
    title: string;
    counterparty: string;
    bankAccount: string;
    referenceNo: string;
    amount: number;
    notes: string;
    workspaceId: FinanceWorkspaceId;
  }>
): Promise<FinanceTransaction> {
  assertAdminSession(adminToken);
  const ws = resolveClientConcreteFinanceWorkspace(
    adminToken,
    payload.workspaceId,
    txId,
    'transactions'
  );
  const finDb = readFinanceDbSync(ws);
  const idx = finDb.transactions.findIndex((t) => t.id === txId);
  if (idx === -1) throw new HttpApiError(404, 'Transaksi tidak ditemukan.');
  const existing = finDb.transactions[idx];
  const nextType =
    payload.type === 'pendapatan' || payload.type === 'pengeluaran' ? payload.type : existing.type;
  const nextMethod =
    payload.method === 'cash' || payload.method === 'transfer' ? payload.method : existing.method;
  const cat = finDb.categories.find((c) => c.id === (payload.categoryId || existing.categoryId));
  if (!cat) throw new HttpApiError(404, 'Kategori transaksi tidak ditemukan.');
  if (cat.type !== nextType) {
    throw new HttpApiError(
      400,
      `Kategori "${cat.name}" adalah kategori ${cat.type}, tidak sesuai dengan jenis ${nextType}.`
    );
  }
  const nextAmount =
    payload.amount !== undefined ? Math.round(Number(payload.amount || 0)) : existing.amount;
  if (!Number.isFinite(nextAmount) || nextAmount <= 0 || nextAmount > 100000000000) {
    throw new HttpApiError(400, 'Nominal transaksi harus lebih dari Rp 0.');
  }
  const targetKind: FinanceAccountKind = nextMethod === 'cash' ? 'cash' : 'rekening';
  const nextAccId = payload.accountId !== undefined ? payload.accountId : existing.accountId;
  const candidateAccount = nextAccId
    ? finDb.accounts.find((a) => a.id === nextAccId)
    : undefined;
  const matchedAccount =
    candidateAccount && candidateAccount.kind === targetKind
      ? candidateAccount
      : finDb.accounts.find((a) => a.kind === targetKind);

  const updated: FinanceTransaction = {
    ...existing,
    workspaceId: ws,
    date: payload.date ? String(payload.date).slice(0, 10) : existing.date,
    type: nextType,
    method: nextMethod,
    categoryId: cat.id,
    categoryName: cat.name,
    accountId: matchedAccount?.id,
    title: payload.title !== undefined ? String(payload.title).trim().slice(0, 100) : existing.title,
    counterparty:
      payload.counterparty !== undefined
        ? String(payload.counterparty).trim().slice(0, 80)
        : existing.counterparty,
    bankAccount: matchedAccount
      ? formatFinanceAccountDisplay(matchedAccount)
      : payload.bankAccount !== undefined
      ? String(payload.bankAccount).trim().slice(0, 80)
      : existing.bankAccount,
    referenceNo:
      payload.referenceNo !== undefined
        ? String(payload.referenceNo).trim().slice(0, 40)
        : existing.referenceNo,
    amount: nextAmount,
    notes: payload.notes !== undefined ? String(payload.notes).trim().slice(0, 300) : existing.notes,
    updatedAt: new Date().toISOString(),
  };
  finDb.transactions[idx] = updated;
  writeFinanceDbSync(finDb, ws);
  appendClientActivityLog({
    category: 'keuangan',
    action: 'update_finance_transaction',
    severity: 'info',
    summary: `Memperbarui transaksi "${updated.title}" (Rp ${updated.amount.toLocaleString('id-ID')})`,
    entityType: 'finance_transaction',
    entityId: updated.id,
    entityLabel: updated.title,
    financeWorkspaceId: ws,
    httpMethod: 'PUT',
    endpoint: `/api/finance/transactions/${txId}`,
  });
  return updated;
}

export async function clientDeleteFinanceTransaction(
  adminToken: string,
  txId: string,
  workspaceId?: FinanceWorkspaceId
): Promise<void> {
  assertAdminSession(adminToken);
  const ws = resolveClientConcreteFinanceWorkspace(adminToken, workspaceId, txId, 'transactions');
  const finDb = readFinanceDbSync(ws);
  const existing = finDb.transactions.find((t) => t.id === txId);
  if (!existing) throw new HttpApiError(404, 'Transaksi tidak ditemukan.');
  finDb.transactions = finDb.transactions.filter((t) => t.id !== txId);
  writeFinanceDbSync(finDb, ws);
  if (ws === 'akun_1') {
    void deleteBrowserSupabaseRow('finance_transactions', txId);
  }
  appendClientActivityLog({
    category: 'keuangan',
    action: 'delete_finance_transaction',
    severity: 'warning',
    summary: `Menghapus transaksi "${existing.title}" (Rp ${existing.amount.toLocaleString('id-ID')})`,
    entityType: 'finance_transaction',
    entityId: txId,
    entityLabel: existing.title,
    financeWorkspaceId: ws,
    httpMethod: 'DELETE',
    endpoint: `/api/finance/transactions/${txId}`,
  });
}

export async function clientCreateFinanceObosEntry(
  adminToken: string,
  payload: {
    entryType: FinanceObosEntryType;
    date: string;
    title: string;
    amount: number;
    notes?: string;
    recordInLedger?: boolean;
    ledgerTxType?: FinanceTransactionType;
    method?: FinancePaymentMethod;
    accountId?: string;
    categoryId?: string;
    referenceNo?: string;
    workspaceId?: FinanceWorkspaceId;
  }
): Promise<{
  entry: FinanceObosEntry;
  transaction?: FinanceTransaction;
  categoryCreated?: FinanceCategory;
}> {
  assertAdminSession(adminToken);
  const ws = resolveClientConcreteFinanceWorkspace(adminToken, payload.workspaceId);
  const finDb = readFinanceDbSync(ws);

  const entryType: FinanceObosEntryType =
    payload.entryType === 'pinjaman' || payload.entryType === 'cicilan'
      ? payload.entryType
      : 'masuk';
  const dateStr = String(payload.date || formatDateLocal(new Date())).trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    throw new HttpApiError(400, 'Format tanggal (YYYY-MM-DD) tidak valid.');
  }
  const title = String(payload.title || '').trim().slice(0, 150);
  if (!title) {
    throw new HttpApiError(400, 'Keterangan rekapan Obos wajib diisi.');
  }
  const amount = Math.round(Number(payload.amount || 0));
  if (!Number.isFinite(amount) || amount <= 0 || amount > 100000000000) {
    throw new HttpApiError(400, 'Nominal harus lebih dari Rp 0.');
  }

  const nowIso = new Date().toISOString();
  let createdTransaction: FinanceTransaction | undefined;

  if (payload.recordInLedger) {
    const ledgerType: FinanceTransactionType =
      payload.ledgerTxType === 'pendapatan' || payload.ledgerTxType === 'pengeluaran'
        ? payload.ledgerTxType
        : entryType === 'masuk'
        ? 'pendapatan'
        : 'pengeluaran';
    const method: FinancePaymentMethod = payload.method === 'transfer' ? 'transfer' : 'cash';
    const targetKind: FinanceAccountKind = method === 'cash' ? 'cash' : 'rekening';
    const matchedAccount =
      (payload.accountId
        ? finDb.accounts.find((a) => a.id === payload.accountId && a.kind === targetKind)
        : undefined) || finDb.accounts.find((a) => a.kind === targetKind);
    const matchedCat =
      (payload.categoryId
        ? finDb.categories.find((c) => c.id === payload.categoryId && c.type === ledgerType)
        : undefined) || finDb.categories.find((c) => c.type === ledgerType);

    if (matchedCat) {
      createdTransaction = {
        id: prefixClientIdForWorkspace(
          `ftx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          ws
        ),
        workspaceId: ws,
        date: dateStr,
        type: ledgerType,
        method,
        categoryId: matchedCat.id,
        categoryName: matchedCat.name,
        accountId: matchedAccount?.id,
        title: title.slice(0, 100),
        counterparty: 'Obos / Owner',
        bankAccount: matchedAccount
          ? formatFinanceAccountDisplay(matchedAccount)
          : method === 'cash'
          ? 'Kas Tunai Utama'
          : 'Transfer Bank',
        referenceNo: String(payload.referenceNo || '').trim().slice(0, 40),
        amount,
        notes:
          String(payload.notes || '').trim().slice(0, 300) ||
          `Sinkron dari Rekapan Obos (${entryType})`,
        recordedBy: 'Admin Mode',
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      finDb.transactions.push(createdTransaction);
    }
  }

  const entry: FinanceObosEntry = {
    id: prefixClientIdForWorkspace(
      `fobos_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      ws
    ),
    workspaceId: ws,
    entryType,
    date: dateStr,
    title,
    amount,
    notes: String(payload.notes || '').trim().slice(0, 300),
    ...(createdTransaction ? { linkedTransactionId: createdTransaction.id } : {}),
    recordedBy: 'Admin Mode',
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  finDb.obosEntries = [...(finDb.obosEntries || []), entry];
  writeFinanceDbSync(finDb, ws);

  appendClientActivityLog({
    category: 'keuangan',
    action: 'create_finance_obos',
    severity: 'info',
    summary: `Mencatat Rekapan Obos (${entry.entryType}) "${entry.title}" Rp ${entry.amount.toLocaleString('id-ID')}`,
    entityType: 'finance_obos',
    entityId: entry.id,
    entityLabel: entry.title,
    financeWorkspaceId: ws,
    httpMethod: 'POST',
    endpoint: '/api/finance/obos-entries',
  });

  return { entry, ...(createdTransaction ? { transaction: createdTransaction } : {}) };
}

export async function clientUpdateFinanceObosEntry(
  adminToken: string,
  entryId: string,
  payload: Partial<{
    entryType: FinanceObosEntryType;
    date: string;
    title: string;
    amount: number;
    notes: string;
    workspaceId: FinanceWorkspaceId;
  }>
): Promise<FinanceObosEntry> {
  assertAdminSession(adminToken);
  const ws = resolveClientConcreteFinanceWorkspace(
    adminToken,
    payload.workspaceId,
    entryId,
    'obosEntries'
  );
  const finDb = readFinanceDbSync(ws);
  const list = [...(finDb.obosEntries || [])];
  const idx = list.findIndex((o) => o.id === entryId);
  if (idx === -1) throw new HttpApiError(404, 'Entri rekapan Obos tidak ditemukan.');

  const existing = list[idx];
  const nextTitle =
    payload.title !== undefined ? String(payload.title).trim().slice(0, 150) : existing.title;
  if (!nextTitle) throw new HttpApiError(400, 'Keterangan rekapan Obos tidak boleh kosong.');
  const nextAmount =
    payload.amount !== undefined ? Math.round(Number(payload.amount || 0)) : existing.amount;
  if (!Number.isFinite(nextAmount) || nextAmount <= 0 || nextAmount > 100000000000) {
    throw new HttpApiError(400, 'Nominal harus lebih dari Rp 0.');
  }

  const updated: FinanceObosEntry = {
    ...existing,
    workspaceId: ws,
    entryType:
      payload.entryType === 'pinjaman' ||
      payload.entryType === 'masuk' ||
      payload.entryType === 'cicilan'
        ? payload.entryType
        : existing.entryType,
    date:
      payload.date && /^\d{4}-\d{2}-\d{2}$/.test(String(payload.date).trim())
        ? String(payload.date).trim().slice(0, 10)
        : existing.date,
    title: nextTitle,
    amount: nextAmount,
    notes: payload.notes !== undefined ? String(payload.notes).trim().slice(0, 300) : existing.notes,
    updatedAt: new Date().toISOString(),
  };

  list[idx] = updated;
  finDb.obosEntries = list;
  writeFinanceDbSync(finDb, ws);

  appendClientActivityLog({
    category: 'keuangan',
    action: 'update_finance_obos',
    severity: 'info',
    summary: `Memperbarui Rekapan Obos (${updated.entryType}) "${updated.title}" (Rp ${updated.amount.toLocaleString('id-ID')})`,
    entityType: 'finance_obos',
    entityId: updated.id,
    entityLabel: updated.title,
    financeWorkspaceId: ws,
    httpMethod: 'PUT',
    endpoint: `/api/finance/obos-entries/${entryId}`,
  });

  return updated;
}

export async function clientDeleteFinanceObosEntry(
  adminToken: string,
  entryId: string,
  workspaceId?: FinanceWorkspaceId
): Promise<void> {
  assertAdminSession(adminToken);
  const ws = resolveClientConcreteFinanceWorkspace(
    adminToken,
    workspaceId,
    entryId,
    'obosEntries'
  );
  const finDb = readFinanceDbSync(ws);
  const list = finDb.obosEntries || [];
  const target = list.find((o) => o.id === entryId);
  if (!target) throw new HttpApiError(404, 'Entri rekapan Obos tidak ditemukan.');

  finDb.obosEntries = list.filter((o) => o.id !== entryId);
  writeFinanceDbSync(finDb, ws);

  appendClientActivityLog({
    category: 'keuangan',
    action: 'delete_finance_obos',
    severity: 'warning',
    summary: `Menghapus entri Rekapan Obos (${target.entryType}) "${target.title}"`,
    entityType: 'finance_obos',
    entityId: entryId,
    entityLabel: target.title,
    financeWorkspaceId: ws,
    httpMethod: 'DELETE',
    endpoint: `/api/finance/obos-entries/${entryId}`,
  });
}

export async function clientGetFinanceBackupPayload(
  adminToken: string,
  workspaceId?: FinanceWorkspaceAccess
): Promise<Record<string, unknown>> {
  assertAdminSession(adminToken);
  const resolved = resolveClientFinanceWorkspace(adminToken, workspaceId, true);
  if (resolved === 'all') {
    const fin1 = readFinanceDbSync('akun_1');
    const fin2 = readFinanceDbSync('akun_2');
    return {
      app: 'KaryaPresensi-Finance',
      version: 3,
      workspaceId: 'all',
      exportedAt: new Date().toISOString(),
      akun_1: fin1,
      akun_2: fin2,
    };
  }
  const finDb = readFinanceDbSync(resolved);
  return {
    app: 'KaryaPresensi-Finance',
    version: 3,
    workspaceId: resolved,
    exportedAt: new Date().toISOString(),
    ...finDb,
  };
}

export async function clientRestoreFinanceBackup(
  adminToken: string,
  backupPayload: unknown,
  workspaceId?: FinanceWorkspaceId
): Promise<FinanceDatabaseState> {
  assertAdminSession(adminToken);
  const ws = resolveClientConcreteFinanceWorkspace(adminToken, workspaceId);
  const body = backupPayload as Partial<FinanceDatabaseState>;
  if (!body || !Array.isArray(body.categories) || !Array.isArray(body.transactions)) {
    throw new HttpApiError(400, 'Format file backup keuangan tidak valid.');
  }
  const normalized = normalizeFinanceDb(body);
  const restored: FinanceDatabaseState = {
    ...normalized,
    workspaceId: ws,
    accounts: normalized.accounts.map((a) => ({ ...a, workspaceId: ws })),
    categories: normalized.categories.map((c) => ({ ...c, workspaceId: ws })),
    transactions: normalized.transactions.map((t) => ({ ...t, workspaceId: ws })),
    transfers: normalized.transfers.map((tr) => ({ ...tr, workspaceId: ws })),
    obosEntries: (normalized.obosEntries || []).map((o) => ({ ...o, workspaceId: ws })),
  };
  writeFinanceDbSync(restored, ws);
  appendClientActivityLog({
    category: 'backup_reset',
    action: 'restore_finance_backup',
    severity: 'warning',
    summary: `Merestore backup data keuangan (${ws})`,
    entityType: 'finance_backup',
    financeWorkspaceId: ws,
    httpMethod: 'POST',
    endpoint: '/api/finance/restore',
  });
  return restored;
}

// ============================================================================
// DATABASE SETTINGS & SUPABASE DIAGNOSTICS DIRECT CLIENT OPERATIONS
// ============================================================================

function assertDatabaseSession(token: string): void {
  requireClientSession(
    'database',
    token,
    'Akses pengaturan database terkunci. Masukkan PIN terlebih dahulu.',
    'Sesi pengaturan database telah berakhir. Masukkan kembali PIN.'
  );
}

export async function clientUnlockDatabaseWithPin(
  pin: string
): Promise<{ token: string; expiresAt: number }> {
  await ensureClientHydratedOnce();
  assertClientPinNotLocked('database_unlock');
  if (!(await verifyDatabasePinHash(pin))) {
    throwClientPinFailure('database_unlock', 'PIN pengaturan database tidak valid.');
  }
  clearClientPinAttempts('database_unlock');
  return issueClientSession('database', 'kp_db');
}

export async function clientUnlockDatabaseFromAdmin(
  adminToken: string
): Promise<{ token: string; expiresAt: number }> {
  await ensureClientHydratedOnce();
  const sessions = readSessions();
  const now = Date.now();
  const isAttValid = Boolean(
    adminToken && sessions.attendanceAdmin[adminToken] && sessions.attendanceAdmin[adminToken] > now
  );
  const isFinValid = Boolean(
    adminToken && sessions.admin[adminToken] && sessions.admin[adminToken] > now
  );
  if (!superuserClientAdminTokens.has(adminToken) || (!isAttValid && !isFinValid)) {
    throw new HttpApiError(401, 'Otorisasi database otomatis hanya tersedia untuk sesi Superuser aktif.');
  }
  return issueClientSession('database', 'kp_db');
}

export async function clientLockDatabaseSession(token: string): Promise<void> {
  revokeClientSession('database', token);
}

export async function clientChangeDatabasePin(
  token: string,
  payload: { currentPin: string; newPin: string }
): Promise<void> {
  assertDatabaseSession(token);
  if (!(await verifyDatabasePinHash(payload.currentPin))) {
    throw new HttpApiError(401, 'PIN database saat ini tidak sesuai.');
  }
  const cleanNew = String(payload.newPin || '').trim();
  if (cleanNew.length < 4 || cleanNew.length > 20) {
    throw new HttpApiError(400, 'PIN database baru harus terdiri dari 4 hingga 20 karakter.');
  }
  const prev = readSecurityCfg();
  writeSecurityCfg({
    ...prev,
    databasePinSha256: await sha256Hex(cleanNew),
    updatedAt: new Date().toISOString(),
  });
}

const CLIENT_REQUIRED_TABLES: {
  tableName: string;
  firestoreCollection: string;
  module: DatabaseTableStatus['module'];
  description: string;
  requiredColumns: string[];
  getLocalCount: () => number;
}[] = [
  {
    tableName: 'employees',
    firestoreCollection: 'employees',
    module: 'Absensi',
    description: 'Data master karyawan, shift, dan jadwal libur individu',
    requiredColumns: ['id', 'employee_code', 'name', 'department', 'position', 'shift_name', 'off_days', 'active'],
    getLocalCount: () => readAttendanceDbSync().employees.length,
  },
  {
    tableName: 'attendance_records',
    firestoreCollection: 'attendance',
    module: 'Absensi',
    description: 'Log kehadiran harian, jam masuk/pulang, lembur, & izin datang terlambat',
    requiredColumns: ['id', 'employee_id', 'attendance_date', 'status', 'check_in', 'check_out', 'overtime_hours'],
    getLocalCount: () => readAttendanceDbSync().attendanceRecords.length,
  },
  {
    tableName: 'late_settlements',
    firestoreCollection: 'lateSettlements',
    module: 'Absensi',
    description: 'Riwayat penyelesaian / ganti keterlambatan karyawan',
    requiredColumns: ['id', 'employee_id', 'year_month', 'settlement_date', 'method', 'minutes_settled'],
    getLocalCount: () => readAttendanceDbSync().lateSettlements.length,
  },
  {
    tableName: 'warning_letters',
    firestoreCollection: 'warningLetters',
    module: 'Absensi',
    description: 'Arsip Surat Peringatan (SP) resmi perusahaan',
    requiredColumns: ['id', 'letter_number', 'level', 'employee_id', 'employee_name', 'violations'],
    getLocalCount: () => (readAttendanceDbSync().warningLetters || []).length,
  },
  {
    tableName: 'app_settings',
    firestoreCollection: 'appSettings',
    module: 'Pengaturan',
    description: 'Identitas perusahaan, profil legalitas, cabang, dan konfigurasi shift',
    requiredColumns: ['id', 'company_name', 'company_subtitle', 'late_deduction_per_minute', 'shifts', 'company_profile'],
    getLocalCount: () => 1,
  },
  {
    tableName: 'payroll_settings',
    firestoreCollection: '(server-protected)',
    module: 'Penggajian',
    description: 'Kebijakan lembur, potongan alpha/izin, BPJS, dan tanggal gajian',
    requiredColumns: ['id', 'default_overtime_hourly_rate', 'default_alpha_deduction_per_day', 'bpjs_kesehatan_pct', 'payday_day_of_month'],
    getLocalCount: () => 1,
  },
  {
    tableName: 'payroll_profiles',
    firestoreCollection: '(server-protected)',
    module: 'Penggajian',
    description: 'Gaji pokok, tunjangan, dan rekening payroll tiap karyawan (PIN Admin Keuangan)',
    requiredColumns: ['employee_id', 'base_salary', 'position_allowance', 'transport_meal_allowance', 'bank_account_number'],
    getLocalCount: () => readPayrollDbSync().profiles.length,
  },
  {
    tableName: 'payroll_adjustments',
    firestoreCollection: '(server-protected)',
    module: 'Penggajian',
    description: 'Bonus, tunjangan tambahan, dan potongan kasbon bulanan',
    requiredColumns: ['id', 'employee_id', 'year_month', 'type', 'title', 'amount'],
    getLocalCount: () => readPayrollDbSync().adjustments.length,
  },
  {
    tableName: 'payroll_raises',
    firestoreCollection: '(server-protected)',
    module: 'Penggajian',
    description: 'Catatan riwayat kenaikan gaji karyawan',
    requiredColumns: ['id', 'employee_id', 'effective_month', 'method', 'previous_base_salary', 'new_base_salary'],
    getLocalCount: () => readPayrollDbSync().salaryRaises.length,
  },
  {
    tableName: 'payroll_statuses',
    firestoreCollection: '(server-protected)',
    module: 'Penggajian',
    description: 'Status persetujuan & pembayaran slip gaji per bulan',
    requiredColumns: ['id', 'employee_id', 'year_month', 'status', 'paid_at'],
    getLocalCount: () => readPayrollDbSync().statuses.length,
  },
  {
    tableName: 'finance_accounts',
    firestoreCollection: 'financeAccounts',
    module: 'Keuangan',
    description: 'Akun kas tunai & rekening bank perusahaan (BCA, BRI, Mandiri, dll)',
    requiredColumns: ['id', 'name', 'kind', 'bank_name', 'account_number', 'opening_balance'],
    getLocalCount: () => readFinanceDbSync().accounts.length,
  },
  {
    tableName: 'finance_categories',
    firestoreCollection: 'financeCategories',
    module: 'Keuangan',
    description: 'Kategori pendapatan dan pengeluaran perusahaan',
    requiredColumns: ['id', 'name', 'type', 'description'],
    getLocalCount: () => readFinanceDbSync().categories.length,
  },
  {
    tableName: 'finance_transactions',
    firestoreCollection: 'financeTransactions',
    module: 'Keuangan',
    description: 'Jurnal transaksi pendapatan & pengeluaran (cash & transfer)',
    requiredColumns: ['id', 'tx_date', 'type', 'method', 'category_id', 'account_id', 'title', 'amount'],
    getLocalCount: () => readFinanceDbSync().transactions.length,
  },
  {
    tableName: 'finance_transfers',
    firestoreCollection: 'financeTransfers',
    module: 'Keuangan',
    description: 'Catatan perpindahan dana antar kas tunai dan rekening bank',
    requiredColumns: ['id', 'transfer_date', 'from_account_id', 'to_account_id', 'amount'],
    getLocalCount: () => readFinanceDbSync().transfers.length,
  },
  {
    tableName: 'security_config',
    firestoreCollection: '(server-protected)',
    module: 'Keamanan',
    description: 'Hash SHA-256 PIN Mode Admin dan PIN Pengaturan Database',
    requiredColumns: ['id', 'admin_pin_sha256', 'database_pin_sha256', 'updated_at'],
    getLocalCount: () => 1,
  },
];

async function probeSupabaseTableBrowser(
  supabaseUrl: string,
  apiKey: string,
  tableName: string
): Promise<{
  tableName: string;
  status: 'available' | 'missing' | 'rls_blocked' | 'unreachable';
  recordCount: number;
  error?: string;
}> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const res = await fetch(
      `${supabaseUrl}/rest/v1/${encodeURIComponent(tableName)}?select=*&limit=1`,
      {
        method: 'GET',
        headers: {
          apikey: apiKey,
          Authorization: `Bearer ${apiKey}`,
          Prefer: 'count=exact',
        },
        signal: controller.signal,
      }
    );
    clearTimeout(timer);

    if (res.ok) {
      const contentRange = res.headers.get('content-range') || '';
      const slashIdx = contentRange.lastIndexOf('/');
      let count = 0;
      if (slashIdx >= 0) {
        const parsed = Number(contentRange.slice(slashIdx + 1).trim());
        if (Number.isFinite(parsed) && parsed >= 0) count = parsed;
      } else {
        const arr = (await res.json().catch(() => [])) as unknown[];
        count = Array.isArray(arr) ? arr.length : 0;
      }
      return { tableName, status: 'available', recordCount: count };
    }

    const bodyText = await res.text().catch(() => '');
    if (res.status === 404 || bodyText.includes('PGRST205') || bodyText.includes('does not exist')) {
      return {
        tableName,
        status: 'missing',
        recordCount: 0,
        error: `Tabel ${tableName} belum ada di schema public Supabase.`,
      };
    }
    if (res.status === 401 || res.status === 403) {
      return {
        tableName,
        status: 'rls_blocked',
        recordCount: 0,
        error: `Akses REST ke tabel ${tableName} diblokir RLS/permission (${res.status}).`,
      };
    }
    return {
      tableName,
      status: 'unreachable',
      recordCount: 0,
      error: `HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      tableName,
      status: 'unreachable',
      recordCount: 0,
      error: err instanceof Error ? err.message : 'Koneksi Supabase gagal.',
    };
  }
}

async function inspectDatabaseTablesClient(): Promise<DatabaseSchemaStatusResponse> {
  const cfg = readDbConfig();
  const sec = readSecurityCfg();
  if (cfg.engine !== 'supabase' || !cfg.supabaseUrl || !cfg.supabasePublishableKey) {
    const tables: DatabaseTableStatus[] = CLIENT_REQUIRED_TABLES.map((t) => {
      const count = t.getLocalCount();
      return {
        tableName: t.tableName,
        firestoreCollection: t.firestoreCollection,
        module: t.module,
        description: t.description,
        storageFile: `localStorage://${t.tableName}`,
        exists: true,
        recordCount: count,
        localRecordCount: count,
        remoteStatus: 'local',
        requiredColumns: t.requiredColumns,
      };
    });
    return {
      config: { ...cfg, hasCustomDatabasePin: Boolean(sec.databasePinSha256) },
      tables,
      summary: {
        totalRequired: tables.length,
        existingCount: tables.length,
        missingCount: 0,
        totalRecords: tables.reduce((s, t) => s + t.recordCount, 0),
      },
    };
  }

  const probes = await Promise.all(
    CLIENT_REQUIRED_TABLES.map((t) =>
      probeSupabaseTableBrowser(
        cfg.supabaseUrl || DEFAULT_SUPABASE_URL,
        cfg.supabasePublishableKey || DEFAULT_SUPABASE_PUBLISHABLE_KEY,
        t.tableName
      )
    )
  );
  const probeMap = new Map(probes.map((p) => [p.tableName, p]));
  const anyReachable = probes.some((p) => p.status !== 'unreachable');
  const firstErr = probes.find((p) => p.error)?.error ?? null;

  const tables: DatabaseTableStatus[] = CLIENT_REQUIRED_TABLES.map((t) => {
    const probe = probeMap.get(t.tableName);
    const remoteAvailable = probe?.status === 'available';
    const localCount = t.getLocalCount();
    return {
      tableName: t.tableName,
      firestoreCollection: t.firestoreCollection,
      module: t.module,
      description: t.description,
      storageFile: `supabase://${cfg.supabaseProjectId}/public/${t.tableName}`,
      exists: remoteAvailable,
      recordCount: remoteAvailable ? probe.recordCount : 0,
      localRecordCount: localCount,
      remoteStatus: probe?.status ?? 'unreachable',
      requiredColumns: t.requiredColumns,
    };
  });

  const existingCount = tables.filter((t) => t.exists).length;
  const totalRecords = tables.reduce((s, t) => s + t.recordCount, 0);

  return {
    config: {
      ...cfg,
      hasCustomDatabasePin: Boolean(sec.databasePinSha256),
      supabaseConnected: anyReachable && existingCount === tables.length,
      supabaseLastError: existingCount === tables.length ? null : firstErr,
    },
    tables,
    summary: {
      totalRequired: tables.length,
      existingCount,
      missingCount: tables.length - existingCount,
      totalRecords,
    },
  };
}

export async function clientFetchDatabaseSchemaStatus(
  token: string
): Promise<DatabaseSchemaStatusResponse> {
  assertDatabaseSession(token);
  const cfg = readDbConfig();
  writeDbConfig({ ...cfg, lastCheckedAt: new Date().toISOString() });
  return inspectDatabaseTablesClient();
}

export async function clientAutoCreateMissingTables(
  token: string
): Promise<DatabaseAutoInitResult> {
  assertDatabaseSession(token);
  const before = await inspectDatabaseTablesClient();
  const missingNames = before.tables.filter((t) => !t.exists).map((t) => t.tableName);
  const existingNames = before.tables.filter((t) => t.exists).map((t) => t.tableName);
  const cfg = readDbConfig();
  const nowIso = new Date().toISOString();

  if (cfg.engine === 'supabase' && missingNames.length > 0) {
    writeDbConfig({ ...cfg, lastCheckedAt: nowIso, updatedAt: nowIso });
    return {
      createdTables: [],
      alreadyExistingTables: existingNames,
      requiresManualSql: true,
      message: `Terdeteksi ${missingNames.length} tabel belum tersedia di Supabase (${cfg.supabaseProjectName}). Silakan buka tab "Copy Script Setting Tabel" -> pilih "Supabase" lalu jalankan di Supabase SQL Editor.`,
      status: before,
    };
  }

  if (cfg.engine === 'supabase') {
    await syncAttendanceToSupabaseBrowser(readAttendanceDbSync());
    await syncPayrollToSupabaseBrowser(readPayrollDbSync());
    await syncFinanceToSupabaseBrowser(readFinanceDbSync());
    await syncSecurityToSupabaseBrowser(readSecurityCfg());
  }

  writeDbConfig({
    ...cfg,
    lastCheckedAt: nowIso,
    lastAutoInitAt: nowIso,
    updatedAt: nowIso,
  });
  const after = await inspectDatabaseTablesClient();
  return {
    createdTables: [],
    alreadyExistingTables: existingNames,
    requiresManualSql: false,
    message: 'Seluruh 14 tabel tersedia dan data berhasil disinkronkan.',
    status: after,
  };
}

export async function clientSaveDatabaseConfig(
  token: string,
  payload: Record<string, unknown>
): Promise<DatabaseConnectionConfig> {
  assertDatabaseSession(token);
  const current = readDbConfig();
  const rawUrl =
    typeof payload.supabaseUrl === 'string' && payload.supabaseUrl.trim()
      ? payload.supabaseUrl.trim().replace(/\/+$/, '').replace(/\/rest\/v1$/i, '')
      : current.supabaseUrl || DEFAULT_SUPABASE_URL;
  const match = rawUrl.match(/^https?:\/\/([a-z0-9-]+)\.supabase\.co/i);
  const nextProjectId =
    typeof payload.supabaseProjectId === 'string' && payload.supabaseProjectId.trim()
      ? payload.supabaseProjectId.trim()
      : payload.supabaseUrl !== undefined
      ? match?.[1] || current.supabaseProjectId || DEFAULT_SUPABASE_PROJECT_ID
      : current.supabaseProjectId || DEFAULT_SUPABASE_PROJECT_ID;

  const resetFirestore = Boolean(payload.resetFirestoreToDefault);

  const nextCfg: DatabaseConnectionConfig = {
    ...current,
    engine: (payload.engine as DatabaseConnectionConfig['engine']) || current.engine,
    host: typeof payload.host === 'string' ? payload.host.trim() || current.host : current.host,
    port: typeof payload.port === 'number' && payload.port > 0 ? payload.port : current.port,
    databaseName:
      typeof payload.databaseName === 'string'
        ? payload.databaseName.trim() || current.databaseName
        : current.databaseName,
    schemaName:
      typeof payload.schemaName === 'string'
        ? payload.schemaName.trim() || current.schemaName
        : current.schemaName,
    tablePrefix:
      typeof payload.tablePrefix === 'string'
        ? payload.tablePrefix.trim().replace(/[^a-zA-Z0-9_]/g, '').slice(0, 20)
        : current.tablePrefix,
    username:
      typeof payload.username === 'string' ? payload.username.trim() : current.username,
    sslMode: (payload.sslMode as DatabaseConnectionConfig['sslMode']) || current.sslMode,
    sqliteFilePath:
      payload.sqliteFilePath !== undefined
        ? sanitizeClientSqlitePath(payload.sqliteFilePath)
        : current.sqliteFilePath,
    autoCreateMissingTables:
      typeof payload.autoCreateMissingTables === 'boolean'
        ? payload.autoCreateMissingTables
        : current.autoCreateMissingTables,
    firestoreProjectId: resetFirestore
      ? FIREBASE_APPLET_META.projectId
      : typeof payload.firestoreProjectId === 'string'
      ? payload.firestoreProjectId.trim() || FIREBASE_APPLET_META.projectId
      : current.firestoreProjectId,
    firestoreDatabaseId: resetFirestore
      ? FIREBASE_APPLET_META.firestoreDatabaseId
      : typeof payload.firestoreDatabaseId === 'string'
      ? payload.firestoreDatabaseId.trim() || FIREBASE_APPLET_META.firestoreDatabaseId
      : current.firestoreDatabaseId,
    firestoreApiKey: resetFirestore
      ? FIREBASE_APPLET_META.apiKey
      : typeof payload.firestoreApiKey === 'string'
      ? payload.firestoreApiKey.trim() || FIREBASE_APPLET_META.apiKey
      : current.firestoreApiKey,
    firestoreAuthDomain: resetFirestore
      ? FIREBASE_APPLET_META.authDomain
      : typeof payload.firestoreAuthDomain === 'string'
      ? payload.firestoreAuthDomain.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '') ||
        FIREBASE_APPLET_META.authDomain
      : current.firestoreAuthDomain,
    firestoreAppId: resetFirestore
      ? FIREBASE_APPLET_META.appId
      : typeof payload.firestoreAppId === 'string'
      ? payload.firestoreAppId.trim()
      : current.firestoreAppId,
    firestoreStorageBucket: resetFirestore
      ? FIREBASE_APPLET_META.storageBucket
      : typeof payload.firestoreStorageBucket === 'string'
      ? payload.firestoreStorageBucket.trim()
      : current.firestoreStorageBucket,
    firestoreMessagingSenderId: resetFirestore
      ? FIREBASE_APPLET_META.messagingSenderId
      : typeof payload.firestoreMessagingSenderId === 'string'
      ? payload.firestoreMessagingSenderId.trim()
      : current.firestoreMessagingSenderId,
    supabaseProjectName:
      typeof payload.supabaseProjectName === 'string'
        ? payload.supabaseProjectName.trim() || current.supabaseProjectName
        : current.supabaseProjectName,
    supabaseProjectId: nextProjectId,
    supabaseUrl: rawUrl,
    supabaseRestUrl: `${rawUrl}/rest/v1/`,
    supabasePublishableKey:
      typeof payload.supabasePublishableKey === 'string' && payload.supabasePublishableKey.trim()
        ? payload.supabasePublishableKey.trim()
        : current.supabasePublishableKey,
    updatedAt: new Date().toISOString(),
  };
  writeDbConfig(nextCfg);
  const live = await inspectDatabaseTablesClient();
  return live.config;
}

export async function clientTestDatabaseConnection(
  token: string,
  payload: Record<string, unknown> = {}
): Promise<DatabaseConnectionTestResult> {
  assertDatabaseSession(token);
  const startedAt = Date.now();
  const cfg = readDbConfig();
  const engine =
    (payload.engine as DatabaseConnectionConfig['engine']) || cfg.engine;

  if (engine === 'supabase') {
    const targetUrl = (
      typeof payload.supabaseUrl === 'string' && payload.supabaseUrl.trim()
        ? payload.supabaseUrl.trim()
        : cfg.supabaseUrl || DEFAULT_SUPABASE_URL
    )
      .replace(/\/+$/, '')
      .replace(/\/rest\/v1$/i, '');
    const apiKey =
      (typeof payload.supabasePublishableKey === 'string' && payload.supabasePublishableKey.trim()) ||
      cfg.supabasePublishableKey ||
      DEFAULT_SUPABASE_PUBLISHABLE_KEY;
    const probe = await probeSupabaseTableBrowser(targetUrl, apiKey, 'app_settings');
    const latencyMs = Date.now() - startedAt;
    const ok = probe.status === 'available' || probe.status === 'missing';
    return {
      ok,
      engine: 'supabase',
      latencyMs,
      endpoint: `${targetUrl}/rest/v1/`,
      message:
        probe.status === 'available'
          ? `Terhubung ke Supabase (${targetUrl}) dalam ${latencyMs} ms. API Key valid dan tabel aktif.`
          : probe.status === 'missing'
            ? `Endpoint & API Key Supabase valid (${latencyMs} ms), namun tabel belum dibuat.`
            : `Gagal menjangkau Supabase (${targetUrl}): ${probe.error || probe.status}`,
    };
  }

  if (engine === 'firestore') {
    const projectId = String(
      payload.firestoreProjectId || cfg.firestoreProjectId || FIREBASE_APPLET_META.projectId
    ).trim();
    const databaseId = String(
      payload.firestoreDatabaseId ||
        cfg.firestoreDatabaseId ||
        FIREBASE_APPLET_META.firestoreDatabaseId
    ).trim();
    const apiKey = String(
      payload.firestoreApiKey || cfg.firestoreApiKey || FIREBASE_APPLET_META.apiKey
    ).trim();
    const probe = await testCustomFirebaseConnection({
      projectId,
      firestoreDatabaseId: databaseId,
      apiKey,
      authDomain: String(
        payload.firestoreAuthDomain || cfg.firestoreAuthDomain || FIREBASE_APPLET_META.authDomain
      ).trim(),
      appId: String(payload.firestoreAppId || cfg.firestoreAppId || '').trim(),
      storageBucket: String(
        payload.firestoreStorageBucket || cfg.firestoreStorageBucket || ''
      ).trim(),
      messagingSenderId: String(
        payload.firestoreMessagingSenderId || cfg.firestoreMessagingSenderId || ''
      ).trim(),
    });
    return {
      ok: probe.ok,
      engine: 'firestore',
      latencyMs: probe.latencyMs,
      endpoint: `firestore://${projectId}/${databaseId}`,
      message: probe.message,
    };
  }

  if (engine === 'local-json') {
    const total = CLIENT_REQUIRED_TABLES.reduce((s, t) => s + t.getLocalCount(), 0);
    return {
      ok: true,
      engine: 'local-json',
      latencyMs: Date.now() - startedAt,
      endpoint: 'localStorage://karyapresensi',
      message: `Penyimpanan Lokal aktif (${total} total baris pada 14 dataset).`,
    };
  }

  if (engine === 'sqlite') {
    const name = sanitizeClientSqlitePath(payload.sqliteFilePath || cfg.sqliteFilePath);
    return {
      ok: true,
      engine: 'sqlite',
      latencyMs: Date.now() - startedAt,
      endpoint: `data/${name}`,
      message: `Konfigurasi file SQLite "${name}" valid.`,
    };
  }

  const host = String(payload.host || cfg.host || '').trim();
  const port = Number(payload.port || cfg.port || (engine === 'mysql' ? 3306 : 5432));
  const dbName = String(payload.databaseName || cfg.databaseName || '').trim();
  return {
    ok: Boolean(host && dbName),
    engine,
    latencyMs: Date.now() - startedAt,
    endpoint: `${host}:${port}/${dbName}`,
    message:
      host && dbName
        ? `Parameter ${engine.toUpperCase()} (${host}:${port}/${dbName}) tervalidasi.`
        : `Host dan Nama Database ${engine.toUpperCase()} wajib diisi.`,
  };
}

export async function clientTestSupabaseConnection(
  token: string
): Promise<SupabaseTestResult> {
  assertDatabaseSession(token);
  const startedAt = Date.now();
  const cfg = readDbConfig();
  const status = await inspectDatabaseTablesClient();
  const latencyMs = Date.now() - startedAt;

  const existingTablesCount = status.summary.existingCount;
  const missingTablesCount = status.tables.filter((t) => t.remoteStatus === 'missing').length;
  const rlsBlockedCount = status.tables.filter((t) => t.remoteStatus === 'rls_blocked').length;
  const reachable = status.tables.some((t) => t.remoteStatus !== 'unreachable');

  let message = '';
  if (!reachable) {
    message = `Tidak dapat menjangkau endpoint Supabase (${cfg.supabaseUrl}). Periksa URL dan koneksi internet.`;
  } else if (existingTablesCount === status.summary.totalRequired) {
    message = `Terhubung langsung ke Supabase Project "${cfg.supabaseProjectName}" (${cfg.supabaseProjectId}) dalam ${latencyMs} ms — seluruh 14 tabel siap digunakan.`;
  } else if (rlsBlockedCount > 0) {
    message = `Supabase terjangkau (${latencyMs} ms), namun ${rlsBlockedCount} tabel terblokir RLS/policy dan ${missingTablesCount} tabel belum ada.`;
  } else {
    message = `Koneksi ke Supabase (${cfg.supabaseProjectName}) berhasil (${latencyMs} ms), namun ${missingTablesCount} dari 14 tabel belum dibuat di schema public.`;
  }

  return {
    ok: reachable && existingTablesCount === status.summary.totalRequired,
    reachable,
    latencyMs,
    projectName: cfg.supabaseProjectName || DEFAULT_SUPABASE_PROJECT_NAME,
    projectId: cfg.supabaseProjectId || DEFAULT_SUPABASE_PROJECT_ID,
    projectUrl: cfg.supabaseUrl || DEFAULT_SUPABASE_URL,
    restUrl: cfg.supabaseRestUrl || `${DEFAULT_SUPABASE_URL}/rest/v1/`,
    existingTablesCount,
    missingTablesCount,
    rlsBlockedCount,
    hasDbUrl: false,
    message,
    status,
  };
}

export async function clientSyncSupabaseDatabase(
  token: string,
  direction: 'push' | 'pull'
): Promise<SupabaseSyncResult> {
  assertDatabaseSession(token);
  let syncedTables: { tableName: string; rowCount: number }[] = [];
  let failedTables: { tableName: string; error: string }[] = [];

  if (direction === 'pull') {
    const res = await pullAllFromSupabaseBrowser();
    syncedTables = res.syncedTables;
    failedTables = res.failedTables;
  } else {
    const rAtt = await syncAttendanceToSupabaseBrowser(readAttendanceDbSync());
    const rPay = await syncPayrollToSupabaseBrowser(readPayrollDbSync());
    const rFin = await syncFinanceToSupabaseBrowser(readFinanceDbSync());
    const rSec = await syncSecurityToSupabaseBrowser(readSecurityCfg());
    syncedTables = [...rAtt.synced, ...rPay.synced, ...rFin.synced, ...rSec.synced];
    failedTables = [...rAtt.failed, ...rPay.failed, ...rFin.failed, ...rSec.failed];
  }

  const status = await inspectDatabaseTablesClient();
  const ok = failedTables.length === 0;
  const totalSyncedRows = syncedTables.reduce((s, t) => s + t.rowCount, 0);
  const message = ok
    ? direction === 'push'
      ? `Sinkronisasi Push berhasil: ${syncedTables.length} tabel (${totalSyncedRows} baris) tersimpan ke Supabase.`
      : `Sinkronisasi Pull berhasil: data terbaru dari ${syncedTables.length} tabel Supabase dimuat.`
    : `Sinkronisasi ${direction.toUpperCase()} sebagian gagal pada ${failedTables.length} tabel (${failedTables[0]?.tableName}: ${failedTables[0]?.error}).`;

  return {
    ok,
    direction,
    syncedTables,
    failedTables,
    message,
    status,
  };
}

// ============================================================================
// SUPERUSER ACTIVITY LOGS (CLIENT FALLBACK)
// ============================================================================

export async function clientFetchActivityLogs(
  token: string,
  filter: ActivityLogFilter = {}
): Promise<ActivityLogListResponse> {
  assertSuperuserSessionToken(token);
  await pullActivityLogsFromSupabaseBrowser(false);
  const allLogs = readClientActivityLogsSync();

  const todayStr = formatDateLocal(new Date());
  const byCategory: Record<string, number> = {};
  let todayCount = 0;
  let criticalCount = 0;
  let warningCount = 0;
  let authFailedCount = 0;
  let financeActionCount = 0;
  let createCount = 0;
  let updateCount = 0;
  let deleteCount = 0;
  const deviceSet = new Set<string>();
  const ipSet = new Set<string>();

  for (const log of allLogs) {
    byCategory[log.category] = (byCategory[log.category] || 0) + 1;
    if (log.timestamp.slice(0, 10) === todayStr) todayCount += 1;
    if (log.severity === 'critical') criticalCount += 1;
    else if (log.severity === 'warning') warningCount += 1;
    if (
      log.category === 'autentikasi' &&
      (log.action.includes('failed') ||
        log.action.includes('forbidden') ||
        log.action.includes('denied') ||
        log.severity === 'critical')
    ) {
      authFailedCount += 1;
    }
    if (log.category === 'keuangan') financeActionCount += 1;
    const kind = inferClientActionKind(log.actionKind, log.action, log.category, log.httpMethod);
    if (kind === 'create') createCount += 1;
    else if (kind === 'update') updateCount += 1;
    else if (kind === 'delete') deleteCount += 1;
    if (log.deviceSummary) deviceSet.add(log.deviceSummary);
    if (log.ipAddress && log.ipAddress !== 'unknown' && log.ipAddress !== 'server-internal') {
      ipSet.add(log.ipAddress);
    }
  }

  let filtered = allLogs;
  if (filter.category && filter.category !== 'all') {
    filtered = filtered.filter((l) => l.category === filter.category);
  }
  if (filter.actionKind && filter.actionKind !== 'all') {
    filtered = filtered.filter(
      (l) => inferClientActionKind(l.actionKind, l.action, l.category, l.httpMethod) === filter.actionKind
    );
  }
  if (filter.severity && filter.severity !== 'all') {
    filtered = filtered.filter((l) => l.severity === filter.severity);
  }
  if (filter.actorRole && filter.actorRole !== 'all') {
    filtered = filtered.filter((l) => l.actorRole === filter.actorRole);
  }
  if (filter.financeWorkspaceId && filter.financeWorkspaceId !== 'all') {
    filtered = filtered.filter((l) => l.financeWorkspaceId === filter.financeWorkspaceId);
  }
  if (filter.startDate) {
    filtered = filtered.filter((l) => l.timestamp.slice(0, 10) >= filter.startDate!);
  }
  if (filter.endDate) {
    filtered = filtered.filter((l) => l.timestamp.slice(0, 10) <= filter.endDate!);
  }
  if (filter.search?.trim()) {
    const q = filter.search.trim().toLowerCase();
    filtered = filtered.filter(
      (l) =>
        l.summary.toLowerCase().includes(q) ||
        l.action.toLowerCase().includes(q) ||
        l.actorLabel.toLowerCase().includes(q) ||
        (l.entityLabel || '').toLowerCase().includes(q) ||
        (l.endpoint || '').toLowerCase().includes(q) ||
        (l.ipAddress || '').toLowerCase().includes(q) ||
        (l.deviceSummary || '').toLowerCase().includes(q) ||
        (l.locationContext || '').toLowerCase().includes(q) ||
        (l.osName || '').toLowerCase().includes(q) ||
        (l.browserName || '').toLowerCase().includes(q)
    );
  }

  const limit = Math.max(1, Math.min(500, Number(filter.limit ?? 100)));
  const offset = Math.max(0, Number(filter.offset ?? 0));
  const paged = filtered.slice(offset, offset + limit);

  return {
    logs: paged,
    total: filtered.length,
    stats: {
      totalAll: allLogs.length,
      todayCount,
      criticalCount,
      warningCount,
      authFailedCount,
      financeActionCount,
      createCount,
      updateCount,
      deleteCount,
      uniqueDevices: deviceSet.size,
      uniqueIps: ipSet.size,
      byCategory,
    },
  };
}

export async function clientClearActivityLogs(
  token: string,
  pin: string
): Promise<{ ok: boolean; clearedCount: number }> {
  assertSuperuserSessionToken(token);
  if (!(await verifySuperuserPinHash(pin))) {
    throw new HttpApiError(401, 'PIN verifikasi tidak valid.');
  }
  const prev = readClientActivityLogsSync();
  const clearedCount = prev.length;
  const nowIso = new Date().toISOString();
  writeActivityLogsClearedBeforeIso(nowIso);
  const meta = detectClientAuditMeta();
  const marker: ActivityLogEntry = {
    id: `act_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp: nowIso,
    actorRole: 'superuser',
    actorLabel: 'Superuser',
    authMethod: 'PIN Superuser',
    category: 'backup_reset',
    action: 'clear_activity_logs',
    actionKind: 'delete',
    severity: 'critical',
    summary: `Membersihkan ${clearedCount} entri log aktivitas sebelumnya`,
    entityType: 'activity_logs',
    httpMethod: 'DELETE',
    endpoint: '/api/activity-logs',
    locationContext: 'Log Aktivitas Superuser',
    ipAddress: 'local-browser',
    userAgent: meta.userAgent,
    deviceSummary: meta.deviceSummary,
    deviceType: meta.deviceType,
    osName: meta.osName,
    browserName: meta.browserName,
    appMode: meta.appMode,
    screenResolution: meta.screenResolution,
  };
  writeClientActivityLogsSync([marker], { skipRemoteSync: true });
  await syncActivityLogsToSupabaseBrowser([marker]);
  return { ok: true, clearedCount };
}

export async function clientRecordActivity(payload: {
  action: string;
  summary: string;
  category?: ActivityLogCategory;
  actionKind?: ActivityLogActionKind;
  severity?: ActivityLogSeverity;
  locationContext?: string;
  entityType?: string;
  entityId?: string;
  entityLabel?: string;
  financeWorkspaceId?: FinanceWorkspaceId;
  metadata?: Record<string, unknown>;
  attendanceToken?: string;
  financeToken?: string;
}): Promise<void> {
  const ctx = resolveClientActorContext(payload.attendanceToken, payload.financeToken);
  const inferredCat: ActivityLogCategory =
    payload.category ||
    (payload.action === 'client_theme_changed' ||
    payload.action === 'client_font_changed'
      ? 'pengaturan'
      : payload.action === 'client_feature_gate_blocked'
        ? 'autentikasi'
        : payload.action === 'client_backup_downloaded'
          ? 'backup_reset'
          : payload.action === 'client_navigation_view' || payload.action === 'client_modal_opened'
            ? 'pengaturan'
            : 'ekspor_cetak');
  appendClientActivityLog({
    actorRole: ctx.actorRole,
    actorLabel: ctx.actorLabel,
    authMethod: ctx.authMethod,
    financeWorkspaceId: payload.financeWorkspaceId ?? ctx.financeWorkspaceId,
    category: inferredCat,
    action: payload.action,
    actionKind: payload.actionKind,
    severity:
      payload.severity || (payload.action === 'client_feature_gate_blocked' ? 'warning' : 'info'),
    locationContext: payload.locationContext,
    summary: payload.summary,
    entityType: payload.entityType,
    entityId: payload.entityId,
    entityLabel: payload.entityLabel,
    httpMethod: 'POST',
    endpoint: '/api/activity-logs',
    metadata: payload.metadata,
  });
}

export async function clientRecordExportPrintActivity(payload: {
  action: string;
  summary: string;
  entityType?: string;
  entityId?: string;
  entityLabel?: string;
  financeWorkspaceId?: FinanceWorkspaceId;
  locationContext?: string;
  metadata?: Record<string, unknown>;
  attendanceToken?: string;
  financeToken?: string;
}): Promise<void> {
  return clientRecordActivity({
    ...payload,
    category: 'ekspor_cetak',
    actionKind: payload.action.startsWith('print_') ? 'print' : 'export',
    severity: 'info',
  });
}

const CLIENT_FEATURE_ACCESS_KEY = 'kp_feature_access_v1';

interface ClientFeatureAccessStore {
  lockedFeatures: Partial<Record<LockableFeatureKey, boolean>>;
  activeUnlocks: Record<string, FeatureUnlockGrant>;
  vouchers: FeatureVoucher[];
  developerContact: DeveloperContactConfig;
  pricingPlans: ActivationPricingPlan[];
  promos: ActivationPromo[];
  purchaseOrders: ActivationPurchaseOrder[];
  updatedAt: string;
}

const VALID_CLIENT_FEATURE_KEYS = new Set<LockableFeatureKey>(
  LOCKABLE_FEATURES.map((f) => f.key)
);

const VALID_CLIENT_VOUCHER_UNITS = new Set<VoucherDurationUnit>([
  'detik',
  'menit',
  'jam',
  'hari',
  'minggu',
  'bulan',
  'tahun',
  'permanen',
]);

function normalizeClientPricingPlan(
  raw: Partial<ActivationPricingPlan>,
  fallbackOrder = 1
): ActivationPricingPlan | null {
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 80) : '';
  if (!name) return null;
  const durationUnit: VoucherDurationUnit = VALID_CLIENT_VOUCHER_UNITS.has(
    raw.durationUnit as VoucherDurationUnit
  )
    ? (raw.durationUnit as VoucherDurationUnit)
    : 'bulan';
  const durationValue =
    durationUnit === 'permanen'
      ? 0
      : Math.max(1, Math.min(3650, Math.round(Number(raw.durationValue || 1))));
  const targetMode: 'all' | 'selected' = raw.targetMode === 'selected' ? 'selected' : 'all';
  const featureKeys =
    targetMode === 'selected' && Array.isArray(raw.featureKeys)
      ? Array.from(new Set(raw.featureKeys.filter((k) => VALID_CLIENT_FEATURE_KEYS.has(k))))
      : [];
  const basePrice = Math.max(0, Math.min(1_000_000_000, Math.round(Number(raw.basePrice) || 0)));
  const packageDiscountType: ActivationDiscountType =
    raw.packageDiscountType === 'percent' || raw.packageDiscountType === 'nominal'
      ? raw.packageDiscountType
      : 'none';
  const rawDiscVal = Math.max(0, Math.round(Number(raw.packageDiscountValue) || 0));
  const packageDiscountValue =
    packageDiscountType === 'none'
      ? 0
      : packageDiscountType === 'percent'
        ? Math.min(100, rawDiscVal)
        : Math.min(basePrice, rawDiscVal);

  return {
    id:
      typeof raw.id === 'string' && raw.id.trim()
        ? raw.id.trim().slice(0, 64)
        : `plan_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name,
    description:
      typeof raw.description === 'string' ? raw.description.trim().slice(0, 200) : '',
    badge: typeof raw.badge === 'string' ? raw.badge.trim().slice(0, 32) : '',
    targetMode,
    featureKeys,
    durationUnit,
    durationValue,
    basePrice,
    packageDiscountType,
    packageDiscountValue,
    active: typeof raw.active === 'boolean' ? raw.active : true,
    sortOrder: Number.isFinite(Number(raw.sortOrder))
      ? Math.max(0, Math.round(Number(raw.sortOrder)))
      : fallbackOrder,
    updatedAt:
      typeof raw.updatedAt === 'string' && raw.updatedAt
        ? raw.updatedAt
        : new Date().toISOString(),
  };
}

function normalizeClientPromo(raw: Partial<ActivationPromo>): ActivationPromo | null {
  const code = String(raw.code || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 32);
  if (!code) return null;
  const discountType: 'percent' | 'nominal' =
    raw.discountType === 'nominal' ? 'nominal' : 'percent';
  const rawVal = Math.max(0, Math.round(Number(raw.discountValue) || 0));
  const discountValue = discountType === 'percent' ? Math.min(100, rawVal) : rawVal;
  return {
    id:
      typeof raw.id === 'string' && raw.id.trim()
        ? raw.id.trim().slice(0, 64)
        : `promo_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    code,
    title:
      (typeof raw.title === 'string' ? raw.title.trim().slice(0, 80) : '') ||
      `Promo ${code}`,
    description:
      typeof raw.description === 'string' ? raw.description.trim().slice(0, 180) : '',
    discountType,
    discountValue,
    minPurchase: Math.max(0, Math.round(Number(raw.minPurchase) || 0)),
    maxDiscount: Math.max(0, Math.round(Number(raw.maxDiscount) || 0)),
    applicablePlanIds: Array.isArray(raw.applicablePlanIds)
      ? Array.from(new Set(raw.applicablePlanIds.map((x) => String(x || '').trim()).filter(Boolean)))
      : [],
    validFrom: typeof raw.validFrom === 'string' ? raw.validFrom.trim().slice(0, 32) : '',
    validUntil:
      typeof raw.validUntil === 'string' ? raw.validUntil.trim().slice(0, 32) : '',
    usageLimit: Math.max(0, Math.round(Number(raw.usageLimit) || 0)),
    usedCount: Math.max(0, Math.round(Number(raw.usedCount) || 0)),
    active: typeof raw.active === 'boolean' ? raw.active : true,
    isPublic: typeof raw.isPublic === 'boolean' ? raw.isPublic : true,
    updatedAt:
      typeof raw.updatedAt === 'string' && raw.updatedAt
        ? raw.updatedAt
        : new Date().toISOString(),
  };
}

function readClientFeatureAccessStoreSync(): ClientFeatureAccessStore {
  try {
    const raw = localStorage.getItem(CLIENT_FEATURE_ACCESS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ClientFeatureAccessStore>;
      const lockedFeatures: Partial<Record<LockableFeatureKey, boolean>> = {};
      if (parsed.lockedFeatures && typeof parsed.lockedFeatures === 'object') {
        for (const [k, v] of Object.entries(parsed.lockedFeatures)) {
          if (v === true && VALID_CLIENT_FEATURE_KEYS.has(k as LockableFeatureKey)) {
            lockedFeatures[k as LockableFeatureKey] = true;
          }
        }
      }
      const nowMs = Date.now();
      const activeUnlocks: Record<string, FeatureUnlockGrant> = {};
      if (parsed.activeUnlocks && typeof parsed.activeUnlocks === 'object') {
        for (const [k, grant] of Object.entries(parsed.activeUnlocks)) {
          if (!grant || !grant.unlockedUntil) continue;
          if (grant.unlockedUntil === 'permanen') {
            activeUnlocks[k] = grant;
          } else {
            const exp = Date.parse(grant.unlockedUntil);
            if (Number.isFinite(exp) && exp > nowMs) {
              activeUnlocks[k] = grant;
            }
          }
        }
      }
      const pricingPlans = Array.isArray(parsed.pricingPlans)
        ? parsed.pricingPlans
            .map((p, i) => normalizeClientPricingPlan(p, i + 1))
            .filter((p): p is ActivationPricingPlan => Boolean(p))
            .sort((a, b) => a.sortOrder - b.sortOrder)
        : DEFAULT_ACTIVATION_PRICING_PLANS.map((p) => ({ ...p }));
      const promos = Array.isArray(parsed.promos)
        ? parsed.promos
            .map((p) => normalizeClientPromo(p))
            .filter((p): p is ActivationPromo => Boolean(p))
        : [];
      const purchaseOrders = Array.isArray(parsed.purchaseOrders)
        ? parsed.purchaseOrders.filter((o) => Boolean(o && o.id && o.orderCode))
        : [];
      return {
        lockedFeatures,
        activeUnlocks,
        vouchers: Array.isArray(parsed.vouchers) ? parsed.vouchers : [],
        developerContact: normalizeDeveloperContactConfig(parsed.developerContact),
        pricingPlans,
        promos,
        purchaseOrders,
        updatedAt: parsed.updatedAt || new Date().toISOString(),
      };
    }
  } catch {
    // ignore storage errors
  }
  return {
    lockedFeatures: {},
    activeUnlocks: {},
    vouchers: [],
    developerContact: { ...DEFAULT_DEVELOPER_CONTACT_CONFIG },
    pricingPlans: DEFAULT_ACTIVATION_PRICING_PLANS.map((p) => ({ ...p })),
    promos: [],
    purchaseOrders: [],
    updatedAt: new Date().toISOString(),
  };
}

function generateBrowserHexToken(byteLen = 24): string {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const arr = new Uint8Array(byteLen);
    crypto.getRandomValues(arr);
    return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return `${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`.padEnd(byteLen * 2, '0').slice(0, byteLen * 2);
}

function normalizeClientContactMatch(raw: unknown): { lower: string; digits: string } {
  const lower = String(raw || '').trim().toLowerCase();
  let digits = lower.replace(/\D/g, '');
  if (digits.startsWith('62') && digits.length >= 10) {
    digits = `0${digits.slice(2)}`;
  }
  return { lower, digits };
}

function doesClientOrderContactMatch(orderContact: string, inputContact: string): boolean {
  const a = normalizeClientContactMatch(orderContact);
  const b = normalizeClientContactMatch(inputContact);
  if (!a.lower || !b.lower) return false;
  if (a.lower === b.lower && b.lower.length >= 5) return true;
  if (a.digits.length >= 8 && b.digits.length >= 8 && a.digits === b.digits) return true;
  return false;
}

function writeClientFeatureAccessStoreSync(
  data: ClientFeatureAccessStore,
  opts?: { preserveUpdatedAt?: boolean; skipRemoteSync?: boolean }
): void {
  const nextData: ClientFeatureAccessStore = {
    ...data,
    updatedAt: opts?.preserveUpdatedAt && data.updatedAt ? data.updatedAt : new Date().toISOString(),
  };
  try {
    localStorage.setItem(CLIENT_FEATURE_ACCESS_KEY, JSON.stringify(nextData));
  } catch {
    // ignore storage errors
  }
  if (!opts?.skipRemoteSync) {
    void syncFeatureAccessToSupabaseBrowser(nextData);
  }
}

async function syncFeatureAccessToSupabaseBrowser(
  store?: ClientFeatureAccessStore
): Promise<void> {
  const sb = getBrowserSupabaseClient();
  if (!sb) return;
  const target = store || readClientFeatureAccessStoreSync();
  try {
    await upsertBrowserSupabase(sb, 'app_settings', [
      {
        id: 'feature_access_v1',
        company_name: 'FEATURE_ACCESS_V1',
        company_subtitle: 'SYSTEM_FEATURE_ACCESS',
        late_deduction_per_minute: 0,
        shifts: [],
        company_profile: target,
        updated_at: target.updatedAt || new Date().toISOString(),
      },
    ]);
  } catch {
    // non-blocking remote sync
  }
}

async function pullFeatureAccessFromSupabaseBrowser(notifyOnChange = false): Promise<boolean> {
  const sb = getBrowserSupabaseClient();
  if (!sb) return false;
  try {
    const { data, error } = await sb
      .from('app_settings')
      .select('id, company_profile, updated_at')
      .eq('id', 'feature_access_v1')
      .limit(1);
    if (error || !data || data.length === 0) return false;
    const raw = (data[0] as Record<string, unknown>).company_profile as
      | Partial<ClientFeatureAccessStore>
      | undefined;
    if (!raw || typeof raw !== 'object') return false;
    const prevRaw = readStorageItem(CLIENT_FEATURE_ACCESS_KEY);
    const nextStore: ClientFeatureAccessStore = {
      lockedFeatures:
        raw.lockedFeatures && typeof raw.lockedFeatures === 'object' ? raw.lockedFeatures : {},
      activeUnlocks:
        raw.activeUnlocks && typeof raw.activeUnlocks === 'object' ? raw.activeUnlocks : {},
      vouchers: Array.isArray(raw.vouchers) ? raw.vouchers : [],
      developerContact: normalizeDeveloperContactConfig(raw.developerContact),
      pricingPlans: Array.isArray(raw.pricingPlans)
        ? raw.pricingPlans
            .map((p, i) => normalizeClientPricingPlan(p, i + 1))
            .filter((p): p is ActivationPricingPlan => Boolean(p))
            .sort((a, b) => a.sortOrder - b.sortOrder)
        : DEFAULT_ACTIVATION_PRICING_PLANS.map((p) => ({ ...p })),
      promos: Array.isArray(raw.promos)
        ? raw.promos
            .map((p) => normalizeClientPromo(p))
            .filter((p): p is ActivationPromo => Boolean(p))
        : [],
      purchaseOrders: Array.isArray(raw.purchaseOrders)
        ? raw.purchaseOrders.filter((o) => Boolean(o && o.id && o.orderCode))
        : [],
      updatedAt:
        typeof raw.updatedAt === 'string' && raw.updatedAt
          ? raw.updatedAt
          : String((data[0] as Record<string, unknown>).updated_at || new Date().toISOString()),
    };
    const nextSerialized = JSON.stringify(nextStore);
    if (prevRaw !== nextSerialized) {
      writeClientFeatureAccessStoreSync(nextStore, {
        preserveUpdatedAt: true,
        skipRemoteSync: true,
      });
      if (notifyOnChange) {
        notifyScopeRefresh('security', 'supabase');
      }
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function addClientVoucherDuration(
  baseMs: number,
  unit: VoucherDurationUnit,
  value: number
): string {
  if (unit === 'permanen') return 'permanen';
  const qty = Math.max(1, Math.min(3650, Math.round(Number(value) || 1)));
  const dt = new Date(baseMs);
  if (unit === 'detik') dt.setTime(dt.getTime() + qty * 1000);
  else if (unit === 'menit') dt.setTime(dt.getTime() + qty * 60000);
  else if (unit === 'jam') dt.setTime(dt.getTime() + qty * 3600000);
  else if (unit === 'hari') dt.setDate(dt.getDate() + qty);
  else if (unit === 'minggu') dt.setDate(dt.getDate() + qty * 7);
  else if (unit === 'bulan') dt.setMonth(dt.getMonth() + qty);
  else if (unit === 'tahun') dt.setFullYear(dt.getFullYear() + qty);
  return dt.toISOString();
}

function generateClientVoucherCode(existing: Set<string>): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const seg = (n: number) => {
    let out = '';
    for (let i = 0; i < n; i++) {
      out += chars[Math.floor(Math.random() * chars.length)];
    }
    return out;
  };
  for (let attempt = 0; attempt < 25; attempt++) {
    const code = `KP-${seg(4)}-${seg(4)}-${seg(4)}`;
    if (!existing.has(code)) return code;
  }
  return `KP-${seg(4)}-${Date.now().toString(36).toUpperCase().slice(-4)}-${seg(4)}`;
}

function buildClientPublicFeatureAccess(
  store: ClientFeatureAccessStore,
  nowIso: string = new Date().toISOString()
): FeatureAccessSnapshot {
  const nowMs = Date.now();
  const publicPlans = [...store.pricingPlans]
    .filter((p) => p.active)
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const publicPromos = store.promos.filter((promo) => {
    if (!promo.active || !promo.isPublic) return false;
    if (promo.usageLimit > 0 && promo.usedCount >= promo.usageLimit) return false;
    if (promo.validUntil) {
      const endRaw = promo.validUntil.trim();
      const untilMs = /^\d{4}-\d{2}-\d{2}$/.test(endRaw)
        ? Date.parse(`${endRaw}T23:59:59.999Z`)
        : Date.parse(endRaw);
      if (Number.isFinite(untilMs) && nowMs > untilMs) return false;
    }
    return true;
  });
  return {
    lockedFeatures: store.lockedFeatures,
    activeUnlocks: store.activeUnlocks,
    developerContact: normalizeDeveloperContactConfig(store.developerContact),
    pricingPlans: publicPlans,
    promos: publicPromos,
    updatedAt: store.updatedAt,
    serverNow: nowIso,
  };
}

function sanitizeClientOrdersForSuperuser(
  orders: ActivationPurchaseOrder[]
): ActivationPurchaseOrder[] {
  return orders.map(({ claimToken: _claimToken, ...rest }) => rest);
}

function buildClientSuperuserControls(
  store: ClientFeatureAccessStore,
  nowIso: string = new Date().toISOString()
): SuperuserFeatureControlSnapshot {
  return {
    lockedFeatures: store.lockedFeatures,
    activeUnlocks: store.activeUnlocks,
    vouchers: store.vouchers,
    developerContact: normalizeDeveloperContactConfig(store.developerContact),
    pricingPlans: [...store.pricingPlans].sort((a, b) => a.sortOrder - b.sortOrder),
    promos: store.promos,
    purchaseOrders: sanitizeClientOrdersForSuperuser(store.purchaseOrders),
    updatedAt: store.updatedAt,
    serverNow: nowIso,
  };
}

export async function clientGetFeatureAccess(): Promise<FeatureAccessSnapshot> {
  await pullFeatureAccessFromSupabaseBrowser(false);
  const store = readClientFeatureAccessStoreSync();
  return buildClientPublicFeatureAccess(store);
}

export async function clientGetSuperuserFeatureControls(
  token: string
): Promise<SuperuserFeatureControlSnapshot> {
  assertSuperuserSessionToken(token);
  await pullFeatureAccessFromSupabaseBrowser(false);
  const store = readClientFeatureAccessStoreSync();
  return buildClientSuperuserControls(store);
}

export async function clientUpdateDeveloperContacts(
  token: string,
  payload: Partial<DeveloperContactConfig>
): Promise<{ ok: boolean; developerContact: DeveloperContactConfig; serverNow: string }> {
  assertSuperuserSessionToken(token);
  const nextContact = normalizeDeveloperContactConfig(payload);
  const store = readClientFeatureAccessStoreSync();
  const nowIso = new Date().toISOString();
  writeClientFeatureAccessStoreSync({
    ...store,
    developerContact: nextContact,
    updatedAt: nowIso,
  });

  const db = readAttendanceDbSync();
  db.settings = normalizeSettings({
    ...db.settings,
    activePeriodWarning: normalizeActivePeriodWarningSettings({
      ...db.settings.activePeriodWarning,
      developerEmail: nextContact.email,
      developerWhatsApp: nextContact.whatsapp,
      developerContactNote: nextContact.note,
    }),
  });
  writeAttendanceDbSync(db);

  appendClientActivityLog({
    actorRole: 'superuser',
    actorLabel: 'Superuser',
    authMethod: 'PIN Superuser',
    category: 'pengaturan',
    action: 'superuser_developer_contacts_updated',
    severity: 'info',
    summary: `Superuser memperbarui kontak Develover (Email: ${
      nextContact.email || '-'
    }, No. WA: ${nextContact.whatsapp || '-'}).`,
    httpMethod: 'POST',
    endpoint: '/api/superuser/developer-contacts',
  });

  return {
    ok: true,
    developerContact: nextContact,
    serverNow: nowIso,
  };
}

export async function clientUpsertActivationPricingPlan(
  token: string,
  payload: Partial<ActivationPricingPlan>
): Promise<{ ok: boolean; plan: ActivationPricingPlan; pricingPlans: ActivationPricingPlan[]; serverNow: string }> {
  assertSuperuserSessionToken(token);
  const store = readClientFeatureAccessStoreSync();
  const existingIdx = payload.id
    ? store.pricingPlans.findIndex((p) => p.id === payload.id)
    : -1;
  const nowIso = new Date().toISOString();
  const normalized = normalizeClientPricingPlan(
    {
      ...payload,
      id:
        existingIdx !== -1
          ? store.pricingPlans[existingIdx].id
          : payload.id || `plan_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      updatedAt: nowIso,
    },
    store.pricingPlans.length + 1
  );
  if (!normalized) {
    throw new HttpApiError(400, 'Nama paket aktivasi dan detail harga harus valid.');
  }
  if (normalized.targetMode === 'selected' && normalized.featureKeys.length === 0) {
    throw new HttpApiError(
      400,
      'Pilih minimal 1 fitur target untuk paket fitur tertentu, atau pilih Semua Fitur Terkunci.'
    );
  }
  const nextPlans = [...store.pricingPlans];
  if (existingIdx !== -1) nextPlans[existingIdx] = normalized;
  else nextPlans.push(normalized);
  nextPlans.sort((a, b) => a.sortOrder - b.sortOrder);

  writeClientFeatureAccessStoreSync({
    ...store,
    pricingPlans: nextPlans,
    updatedAt: nowIso,
  });
  appendClientActivityLog({
    actorRole: 'superuser',
    actorLabel: 'Superuser',
    authMethod: 'PIN Superuser',
    category: 'pengaturan',
    action: existingIdx !== -1 ? 'superuser_pricing_plan_updated' : 'superuser_pricing_plan_created',
    actionKind: existingIdx !== -1 ? 'update' : 'create',
    severity: 'info',
    summary: `${existingIdx !== -1 ? 'Memperbarui' : 'Membuat'} paket aktivasi "${normalized.name}" (${formatIdrCurrency(normalized.basePrice)}).`,
    entityType: 'pricing_plan',
    entityId: normalized.id,
    entityLabel: normalized.name,
    httpMethod: 'POST',
    endpoint: '/api/superuser/pricing-plans',
  });
  return { ok: true, plan: normalized, pricingPlans: nextPlans, serverNow: nowIso };
}

export async function clientDeleteActivationPricingPlan(
  token: string,
  planId: string
): Promise<{ ok: boolean; pricingPlans: ActivationPricingPlan[]; serverNow: string }> {
  assertSuperuserSessionToken(token);
  const store = readClientFeatureAccessStoreSync();
  const target = store.pricingPlans.find((p) => p.id === planId);
  if (!target) throw new HttpApiError(404, 'Paket harga aktivasi tidak ditemukan.');
  const nextPlans = store.pricingPlans.filter((p) => p.id !== planId);
  const nowIso = new Date().toISOString();
  writeClientFeatureAccessStoreSync({ ...store, pricingPlans: nextPlans, updatedAt: nowIso });
  appendClientActivityLog({
    actorRole: 'superuser',
    actorLabel: 'Superuser',
    authMethod: 'PIN Superuser',
    category: 'pengaturan',
    action: 'superuser_pricing_plan_deleted',
    actionKind: 'delete',
    severity: 'warning',
    summary: `Menghapus paket aktivasi "${target.name}".`,
    entityType: 'pricing_plan',
    entityId: planId,
    entityLabel: target.name,
    httpMethod: 'DELETE',
    endpoint: `/api/superuser/pricing-plans/${planId}`,
  });
  return { ok: true, pricingPlans: nextPlans, serverNow: nowIso };
}

export async function clientUpsertActivationPromo(
  token: string,
  payload: Partial<ActivationPromo>
): Promise<{ ok: boolean; promo: ActivationPromo; promos: ActivationPromo[]; serverNow: string }> {
  assertSuperuserSessionToken(token);
  const store = readClientFeatureAccessStoreSync();
  const existingIdx = payload.id
    ? store.promos.findIndex((p) => p.id === payload.id)
    : -1;
  const nowIso = new Date().toISOString();
  const normalized = normalizeClientPromo({
    ...payload,
    id:
      existingIdx !== -1
        ? store.promos[existingIdx].id
        : payload.id || `promo_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    usedCount:
      existingIdx !== -1
        ? store.promos[existingIdx].usedCount
        : Number(payload.usedCount) || 0,
    updatedAt: nowIso,
  });
  if (!normalized) {
    throw new HttpApiError(400, 'Kode promo harus diisi (huruf/angka tanpa spasi).');
  }
  if (store.promos.some((p) => p.code === normalized.code && p.id !== normalized.id)) {
    throw new HttpApiError(409, `Kode promo ${normalized.code} sudah digunakan.`);
  }
  const nextPromos = [...store.promos];
  if (existingIdx !== -1) nextPromos[existingIdx] = normalized;
  else nextPromos.unshift(normalized);

  writeClientFeatureAccessStoreSync({
    ...store,
    promos: nextPromos,
    updatedAt: nowIso,
  });
  appendClientActivityLog({
    actorRole: 'superuser',
    actorLabel: 'Superuser',
    authMethod: 'PIN Superuser',
    category: 'pengaturan',
    action: existingIdx !== -1 ? 'superuser_promo_updated' : 'superuser_promo_created',
    actionKind: existingIdx !== -1 ? 'update' : 'create',
    severity: 'info',
    summary: `${existingIdx !== -1 ? 'Memperbarui' : 'Membuat'} kode promo ${normalized.code} (${normalized.title}).`,
    entityType: 'promo',
    entityId: normalized.id,
    entityLabel: normalized.code,
    httpMethod: 'POST',
    endpoint: '/api/superuser/promos',
  });
  return { ok: true, promo: normalized, promos: nextPromos, serverNow: nowIso };
}

export async function clientDeleteActivationPromo(
  token: string,
  promoId: string
): Promise<{ ok: boolean; promos: ActivationPromo[]; serverNow: string }> {
  assertSuperuserSessionToken(token);
  const store = readClientFeatureAccessStoreSync();
  const target = store.promos.find((p) => p.id === promoId);
  if (!target) {
    throw new HttpApiError(404, 'Kode promo tidak ditemukan.');
  }
  const nextPromos = store.promos.filter((p) => p.id !== promoId);
  const nowIso = new Date().toISOString();
  writeClientFeatureAccessStoreSync({ ...store, promos: nextPromos, updatedAt: nowIso });
  appendClientActivityLog({
    actorRole: 'superuser',
    actorLabel: 'Superuser',
    authMethod: 'PIN Superuser',
    category: 'pengaturan',
    action: 'superuser_promo_deleted',
    actionKind: 'delete',
    severity: 'warning',
    summary: `Menghapus kode promo ${target.code}.`,
    entityType: 'promo',
    entityId: promoId,
    entityLabel: target.code,
    httpMethod: 'DELETE',
    endpoint: `/api/superuser/promos/${promoId}`,
  });
  return { ok: true, promos: nextPromos, serverNow: nowIso };
}

export async function clientQuoteActivationOrder(payload: {
  planId: string;
  promoCode?: string;
}): Promise<{ ok: boolean; quote: ActivationPriceQuote; serverNow: string }> {
  const store = readClientFeatureAccessStoreSync();
  const plan = store.pricingPlans.find((p) => p.id === payload.planId && p.active);
  if (!plan) {
    throw new HttpApiError(404, 'Paket aktivasi tidak ditemukan atau sedang nonaktif.');
  }
  const codeNorm = String(payload.promoCode || '').trim().toUpperCase();
  const promo = codeNorm ? store.promos.find((p) => p.code.toUpperCase() === codeNorm) : null;
  const quote = calculateActivationPriceQuote(plan, promo, codeNorm);
  return { ok: true, quote, serverNow: new Date().toISOString() };
}

export async function clientCreateActivationPurchaseOrder(payload: {
  planId: string;
  promoCode?: string;
  buyerName: string;
  buyerContact: string;
  buyerCompany?: string;
  paymentMethod: ActivationPaymentMethod;
  notes?: string;
}): Promise<{
  ok: boolean;
  order: ActivationPurchaseOrder;
  quote: ActivationPriceQuote;
  serverNow: string;
}> {
  const buyerName = String(payload.buyerName || '').trim().slice(0, 80);
  const buyerContact = String(payload.buyerContact || '').trim().slice(0, 80);
  if (!buyerName || !buyerContact) {
    throw new HttpApiError(400, 'Nama pemesan dan nomor WhatsApp / Email wajib diisi.');
  }
  const store = readClientFeatureAccessStoreSync();
  const plan = store.pricingPlans.find((p) => p.id === payload.planId && p.active);
  if (!plan) {
    throw new HttpApiError(404, 'Paket aktivasi tidak ditemukan atau sedang nonaktif.');
  }
  const codeNorm = String(payload.promoCode || '').trim().toUpperCase();
  const promoIdx = codeNorm
    ? store.promos.findIndex((p) => p.code.toUpperCase() === codeNorm)
    : -1;
  const promo = promoIdx !== -1 ? store.promos[promoIdx] : null;
  const quote = calculateActivationPriceQuote(plan, promo, codeNorm);
  if (codeNorm && quote.promoError) {
    throw new HttpApiError(400, quote.promoError);
  }
  const nowIso = new Date().toISOString();
  const orderCode = `KP-ORD-${Date.now().toString(36).toUpperCase().slice(-5)}${Math.random()
    .toString(36)
    .toUpperCase()
    .slice(2, 6)}`;
  const order: ActivationPurchaseOrder = {
    id: `ord_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    orderCode,
    planId: plan.id,
    planName: plan.name,
    durationUnit: plan.durationUnit,
    durationValue: plan.durationValue,
    durationLabel: formatVoucherDurationLabel(plan.durationUnit, plan.durationValue),
    targetMode: plan.targetMode,
    featureKeys: [...plan.featureKeys],
    basePrice: quote.basePrice,
    packageDiscountAmount: quote.packageDiscountAmount,
    promoCode: quote.promoApplied ? quote.promoCode : '',
    promoDiscountAmount: quote.promoDiscountAmount,
    finalPrice: quote.finalPrice,
    buyerName,
    buyerContact,
    buyerCompany: String(payload.buyerCompany || '').trim().slice(0, 80),
    paymentMethod: payload.paymentMethod || 'transfer_bank',
    notes: String(payload.notes || '').trim().slice(0, 240),
    status: 'pending',
    createdAt: nowIso,
    updatedAt: nowIso,
    claimToken: generateBrowserHexToken(24),
  };
  const nextPromos = [...store.promos];
  if (quote.promoApplied && promoIdx !== -1) {
    nextPromos[promoIdx] = {
      ...nextPromos[promoIdx],
      usedCount: nextPromos[promoIdx].usedCount + 1,
      updatedAt: nowIso,
    };
  }
  writeClientFeatureAccessStoreSync({
    ...store,
    promos: nextPromos,
    purchaseOrders: [order, ...store.purchaseOrders].slice(0, 500),
    updatedAt: nowIso,
  });
  appendClientActivityLog({
    actorRole: 'sistem',
    actorLabel: buyerName,
    authMethod: 'Pembelian Aktivasi',
    category: 'pengaturan',
    action: 'activation_order_created',
    severity: 'info',
    summary: `Pesanan kode aktivasi ${order.orderCode} (${order.planName}) oleh ${order.buyerName} senilai ${formatIdrCurrency(order.finalPrice)}.`,
    httpMethod: 'POST',
    endpoint: '/api/activation-orders',
  });
  return { ok: true, order, quote, serverNow: nowIso };
}

export async function clientIssueVoucherForActivationOrder(
  token: string,
  orderId: string
): Promise<{
  ok: boolean;
  order: ActivationPurchaseOrder;
  voucher: FeatureVoucher;
  purchaseOrders: ActivationPurchaseOrder[];
  vouchers: FeatureVoucher[];
  serverNow: string;
}> {
  assertSuperuserSessionToken(token);
  const store = readClientFeatureAccessStoreSync();
  const idx = store.purchaseOrders.findIndex((o) => o.id === orderId);
  if (idx === -1) throw new HttpApiError(404, 'Pesanan aktivasi tidak ditemukan.');
  const order = store.purchaseOrders[idx];
  if (order.status === 'cancelled') {
    throw new HttpApiError(409, 'Pesanan yang sudah dibatalkan tidak dapat diterbitkan.');
  }
  if (order.status === 'issued' && order.issuedVoucherCode) {
    const existing =
      store.vouchers.find((v) => v.code === order.issuedVoucherCode) || store.vouchers[0];
    return {
      ok: true,
      order,
      voucher: existing,
      purchaseOrders: store.purchaseOrders,
      vouchers: store.vouchers,
      serverNow: new Date().toISOString(),
    };
  }
  const nowIso = new Date().toISOString();
  const existingCodes = new Set(store.vouchers.map((v) => v.code));
  const code = generateClientVoucherCode(existingCodes);
  const voucher: FeatureVoucher = {
    id: `fv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    code,
    label: `Order ${order.orderCode} · ${order.buyerName}`.slice(0, 80),
    targetMode: order.targetMode,
    featureKeys: [...order.featureKeys],
    durationValue: order.durationValue,
    durationUnit: order.durationUnit,
    status: 'active',
    createdAt: nowIso,
    createdBy: 'Superuser (Pesanan)',
    orderId: order.id,
  };
  const nextOrder: ActivationPurchaseOrder = {
    ...order,
    status: 'issued',
    issuedVoucherId: voucher.id,
    issuedVoucherCode: voucher.code,
    issuedAt: nowIso,
    updatedAt: nowIso,
  };
  const nextOrders = [...store.purchaseOrders];
  nextOrders[idx] = nextOrder;
  const nextVouchers = [voucher, ...store.vouchers].slice(0, 1000);
  writeClientFeatureAccessStoreSync({
    ...store,
    vouchers: nextVouchers,
    purchaseOrders: nextOrders,
    updatedAt: nowIso,
  });
  appendClientActivityLog({
    actorRole: 'superuser',
    actorLabel: 'Superuser',
    authMethod: 'PIN Superuser',
    category: 'pengaturan',
    action: 'superuser_activation_order_issued',
    actionKind: 'create',
    severity: 'info',
    summary: `Menerbitkan kode voucher ${voucher.code} untuk pesanan ${order.orderCode} (${order.buyerName}).`,
    entityType: 'activation_order',
    entityId: order.id,
    entityLabel: `${order.orderCode} · ${voucher.code}`,
    httpMethod: 'POST',
    endpoint: `/api/superuser/activation-orders/${orderId}/issue-voucher`,
  });
  return {
    ok: true,
    order: (({ claimToken: _ct, ...rest }) => rest)(nextOrder),
    voucher,
    purchaseOrders: sanitizeClientOrdersForSuperuser(nextOrders),
    vouchers: nextVouchers,
    serverNow: nowIso,
  };
}

export async function clientTrackActivationOrders(payload: {
  items?: { orderCode: string; claimToken: string }[];
  lookup?: { orderCode: string; buyerContact: string };
}): Promise<{
  ok: boolean;
  orders: TrackedActivationOrderItem[];
  lookupError: string | null;
  serverNow: string;
}> {
  await pullFeatureAccessFromSupabaseBrowser(false);
  const store = readClientFeatureAccessStoreSync();
  const matched = new Map<string, TrackedActivationOrderItem>();

  const toItem = (
    order: ActivationPurchaseOrder,
    matchedBy: 'token' | 'contact'
  ): TrackedActivationOrderItem => {
    const codeNorm = String(order.issuedVoucherCode || '')
      .trim()
      .toUpperCase()
      .replace(/\s+/g, '');
    const voucher = store.vouchers.find(
      (v) =>
        (order.issuedVoucherId && v.id === order.issuedVoucherId) ||
        (codeNorm &&
          v.code.trim().toUpperCase().replace(/\s+/g, '') === codeNorm)
    );
    return {
      id: order.id,
      orderCode: order.orderCode,
      planName: order.planName,
      durationLabel: order.durationLabel,
      finalPrice: order.finalPrice,
      status: order.status,
      createdAt: order.createdAt,
      issuedAt: order.issuedAt,
      issuedVoucherCode: order.issuedVoucherCode,
      voucherStatus: voucher?.status,
      unlockedUntil: voucher?.unlockedUntil,
      cancelledAt: order.cancelledAt,
      cancelReason: order.cancelReason,
      matchedBy,
    };
  };

  if (Array.isArray(payload.items)) {
    for (const item of payload.items.slice(0, 30)) {
      const code = String(item.orderCode || '').trim().toUpperCase();
      const token = String(item.claimToken || '').trim();
      if (!code || token.length < 16) continue;
      const order = store.purchaseOrders.find(
        (o) => o.orderCode.toUpperCase() === code && o.claimToken === token
      );
      if (order) {
        matched.set(order.id, toItem(order, 'token'));
      }
    }
  }

  let lookupError: string | null = null;
  if (payload.lookup && (payload.lookup.orderCode || payload.lookup.buyerContact)) {
    const code = String(payload.lookup.orderCode || '').trim().toUpperCase();
    const contact = String(payload.lookup.buyerContact || '').trim();
    if (!code || !contact) {
      lookupError = 'Masukkan Kode Pesanan dan No. WhatsApp/Email pemesan secara lengkap.';
    } else {
      const order = store.purchaseOrders.find(
        (o) =>
          o.orderCode.toUpperCase() === code &&
          doesClientOrderContactMatch(o.buyerContact, contact)
      );
      if (!order) {
        lookupError = 'Pesanan tidak ditemukan atau No. WhatsApp/Email pemesan tidak cocok.';
      } else {
        matched.set(order.id, toItem(order, 'contact'));
      }
    }
  }

  return {
    ok: true,
    orders: Array.from(matched.values()).sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt)
    ),
    lookupError,
    serverNow: new Date().toISOString(),
  };
}

export async function clientCancelActivationPurchaseOrder(
  token: string,
  orderId: string,
  reason?: string
): Promise<{
  ok: boolean;
  order: ActivationPurchaseOrder;
  purchaseOrders: ActivationPurchaseOrder[];
  promos: ActivationPromo[];
  serverNow: string;
}> {
  assertSuperuserSessionToken(token);
  const store = readClientFeatureAccessStoreSync();
  const idx = store.purchaseOrders.findIndex((o) => o.id === orderId);
  if (idx === -1) throw new HttpApiError(404, 'Pesanan aktivasi tidak ditemukan.');
  const order = store.purchaseOrders[idx];
  if (order.status === 'issued') {
    throw new HttpApiError(409, 'Pesanan sudah diterbitkan vouchernya.');
  }
  const nowIso = new Date().toISOString();
  const nextPromos = [...store.promos];
  if (order.status === 'pending' && order.promoCode) {
    const pIdx = nextPromos.findIndex(
      (p) => p.code.toUpperCase() === order.promoCode.toUpperCase()
    );
    if (pIdx !== -1 && nextPromos[pIdx].usedCount > 0) {
      nextPromos[pIdx] = {
        ...nextPromos[pIdx],
        usedCount: Math.max(0, nextPromos[pIdx].usedCount - 1),
        updatedAt: nowIso,
      };
    }
  }
  const nextOrder: ActivationPurchaseOrder = {
    ...order,
    status: 'cancelled',
    cancelledAt: nowIso,
    cancelReason: String(reason || '').trim().slice(0, 140) || 'Dibatalkan oleh Superuser',
    updatedAt: nowIso,
  };
  const nextOrders = [...store.purchaseOrders];
  nextOrders[idx] = nextOrder;
  writeClientFeatureAccessStoreSync({
    ...store,
    promos: nextPromos,
    purchaseOrders: nextOrders,
    updatedAt: nowIso,
  });
  appendClientActivityLog({
    actorRole: 'superuser',
    actorLabel: 'Superuser',
    authMethod: 'PIN Superuser',
    category: 'pengaturan',
    action: 'superuser_activation_order_cancelled',
    actionKind: 'delete',
    severity: 'warning',
    summary: `Membatalkan pesanan aktivasi ${order.orderCode} (${order.buyerName}).`,
    entityType: 'activation_order',
    entityId: order.id,
    entityLabel: order.orderCode,
    httpMethod: 'POST',
    endpoint: `/api/superuser/activation-orders/${orderId}/cancel`,
  });
  return {
    ok: true,
    order: (({ claimToken: _ct, ...rest }) => rest)(nextOrder),
    purchaseOrders: sanitizeClientOrdersForSuperuser(nextOrders),
    promos: nextPromos,
    serverNow: nowIso,
  };
}

export async function clientUpdateFeatureLocks(
  token: string,
  payload: {
    featureKeys?: LockableFeatureKey[];
    locked?: boolean;
    lockedFeatures?: Partial<Record<LockableFeatureKey, boolean>>;
  }
): Promise<SuperuserFeatureControlSnapshot> {
  assertSuperuserSessionToken(token);
  const store = readClientFeatureAccessStoreSync();
  const nextLocks: Partial<Record<LockableFeatureKey, boolean>> = {
    ...store.lockedFeatures,
  };
  if (payload.lockedFeatures) {
    for (const [k, val] of Object.entries(payload.lockedFeatures)) {
      if (!VALID_CLIENT_FEATURE_KEYS.has(k as LockableFeatureKey)) continue;
      if (val) nextLocks[k as LockableFeatureKey] = true;
      else delete nextLocks[k as LockableFeatureKey];
    }
  } else if (Array.isArray(payload.featureKeys) && typeof payload.locked === 'boolean') {
    for (const k of payload.featureKeys) {
      if (!VALID_CLIENT_FEATURE_KEYS.has(k)) continue;
      if (payload.locked) nextLocks[k] = true;
      else delete nextLocks[k];
    }
  }
  const nowIso = new Date().toISOString();
  const updated: ClientFeatureAccessStore = {
    ...store,
    lockedFeatures: nextLocks,
    updatedAt: nowIso,
  };
  writeClientFeatureAccessStoreSync(updated);
  appendClientActivityLog({
    actorRole: 'superuser',
    actorLabel: 'Superuser',
    authMethod: 'PIN Superuser',
    category: 'pengaturan',
    action: 'superuser_feature_locks_updated',
    severity: 'warning',
    summary: `Superuser memperbarui status penguncian fitur (${Object.values(nextLocks).filter(Boolean).length} fitur terkunci).`,
    httpMethod: 'POST',
    endpoint: '/api/superuser/feature-locks',
  });
  return buildClientSuperuserControls(updated, nowIso);
}

export async function clientCreateFeatureVouchers(
  token: string,
  payload: {
    targetMode: 'all' | 'selected';
    featureKeys: LockableFeatureKey[];
    durationUnit: VoucherDurationUnit;
    durationValue: number;
    label?: string;
    count?: number;
  }
): Promise<{ created: FeatureVoucher[]; vouchers: FeatureVoucher[]; serverNow: string }> {
  assertSuperuserSessionToken(token);
  const count = Math.max(1, Math.min(20, Math.round(Number(payload.count || 1))));
  const durationValue =
    payload.durationUnit === 'permanen'
      ? 0
      : Math.max(1, Math.min(3650, Math.round(Number(payload.durationValue || 1))));
  const featureKeys =
    payload.targetMode === 'selected'
      ? payload.featureKeys.filter((k) => VALID_CLIENT_FEATURE_KEYS.has(k))
      : [];
  if (payload.targetMode === 'selected' && featureKeys.length === 0) {
    throw new HttpApiError(400, 'Pilih minimal 1 fitur target atau pilih Semua Fitur Terkunci.');
  }
  const store = readClientFeatureAccessStoreSync();
  const existingCodes = new Set(store.vouchers.map((v) => v.code));
  const nowIso = new Date().toISOString();
  const baseLabel = String(payload.label || '').trim().slice(0, 80);
  const created: FeatureVoucher[] = [];
  for (let i = 0; i < count; i++) {
    const code = generateClientVoucherCode(existingCodes);
    existingCodes.add(code);
    created.push({
      id: `fv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      code,
      label: count > 1 && baseLabel ? `${baseLabel} #${i + 1}` : baseLabel,
      targetMode: payload.targetMode,
      featureKeys,
      durationValue,
      durationUnit: payload.durationUnit,
      status: 'active',
      createdAt: nowIso,
      createdBy: 'Superuser',
    });
  }
  const nextVouchers = [...created, ...store.vouchers].slice(0, 1000);
  writeClientFeatureAccessStoreSync({
    ...store,
    vouchers: nextVouchers,
    updatedAt: nowIso,
  });
  appendClientActivityLog({
    actorRole: 'superuser',
    actorLabel: 'Superuser',
    authMethod: 'PIN Superuser',
    category: 'pengaturan',
    action: 'superuser_vouchers_created',
    actionKind: 'create',
    severity: 'info',
    summary: `Membuat ${created.length} kode voucher aktivasi (${payload.targetMode === 'all' ? 'Semua Fitur' : `${featureKeys.length} Fitur`}, ${formatVoucherDurationLabel(payload.durationUnit, durationValue)}).`,
    entityType: 'feature_voucher',
    httpMethod: 'POST',
    endpoint: '/api/superuser/vouchers',
  });
  return { created, vouchers: nextVouchers, serverNow: nowIso };
}

export async function clientRevokeFeatureVoucher(
  token: string,
  voucherId: string
): Promise<{
  ok: boolean;
  voucher: FeatureVoucher;
  vouchers: FeatureVoucher[];
  activeUnlocks: Record<string, FeatureUnlockGrant>;
  clearedRunning: number;
  serverNow: string;
}> {
  assertSuperuserSessionToken(token);
  const store = readClientFeatureAccessStoreSync();
  const idx = store.vouchers.findIndex((v) => v.id === voucherId);
  if (idx === -1) throw new HttpApiError(404, 'Voucher tidak ditemukan.');
  const target = store.vouchers[idx];
  const wasUsed = target.status === 'used';
  const normCode = target.code.trim().toUpperCase().replace(/\s+/g, '');
  const nowIso = new Date().toISOString();

  const nextUnlocks: Record<string, FeatureUnlockGrant> = { ...store.activeUnlocks };
  let clearedRunning = 0;
  for (const [grantKey, grant] of Object.entries(nextUnlocks)) {
    if (!grant) continue;
    const matchesCode =
      grant.voucherCode.trim().toUpperCase().replace(/\s+/g, '') === normCode;
    const matchesPermTarget =
      wasUsed &&
      target.durationUnit === 'permanen' &&
      grant.unlockedUntil === 'permanen' &&
      ((target.targetMode === 'all' && grantKey === 'all') ||
        (target.targetMode === 'selected' &&
          target.featureKeys.includes(grantKey as LockableFeatureKey)));
    if (matchesCode || matchesPermTarget) {
      delete nextUnlocks[grantKey];
      clearedRunning += 1;
    }
  }

  const nextVouchers = [...store.vouchers];
  if (target.status !== 'revoked') {
    nextVouchers[idx] = {
      ...target,
      status: 'revoked',
      revokedAt: nowIso,
      revokedReason: wasUsed
        ? 'Dimatikan oleh Superuser saat berjalan — kode & sisa aktif hangus'
        : 'Dibatalkan oleh Superuser',
    };
  }
  writeClientFeatureAccessStoreSync({
    ...store,
    vouchers: nextVouchers,
    activeUnlocks: nextUnlocks,
    updatedAt: nowIso,
  });
  appendClientActivityLog({
    actorRole: 'superuser',
    actorLabel: 'Superuser',
    authMethod: 'PIN Superuser',
    category: 'pengaturan',
    action: 'superuser_voucher_revoked',
    actionKind: 'delete',
    severity: 'warning',
    summary: `Mematikan/mencabut voucher ${target.code} (${clearedRunning} akses berjalan dihentikan).`,
    entityType: 'feature_voucher',
    entityId: target.id,
    entityLabel: target.code,
    httpMethod: 'POST',
    endpoint: `/api/superuser/vouchers/${voucherId}/revoke`,
  });
  return {
    ok: true,
    voucher: nextVouchers[idx],
    vouchers: nextVouchers,
    activeUnlocks: nextUnlocks,
    clearedRunning,
    serverNow: nowIso,
  };
}

export async function clientTerminateActiveUnlock(
  token: string,
  payload: { featureKey?: string; voucherCode?: string; allRunning?: boolean }
): Promise<{
  ok: boolean;
  terminatedCount: number;
  activeUnlocks: Record<string, FeatureUnlockGrant>;
  vouchers: FeatureVoucher[];
  serverNow: string;
}> {
  assertSuperuserSessionToken(token);
  const store = readClientFeatureAccessStoreSync();
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const allRunning = Boolean(payload.allRunning);
  const targetKey = String(payload.featureKey || '').trim();
  const targetCode = String(payload.voucherCode || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');

  const nextUnlocks: Record<string, FeatureUnlockGrant> = {};
  const terminatedCodes = new Set<string>();
  let terminatedCount = 0;

  for (const [grantKey, grant] of Object.entries(store.activeUnlocks || {})) {
    if (!grant) continue;
    const grantCode = grant.voucherCode.trim().toUpperCase().replace(/\s+/g, '');
    const kill =
      allRunning ||
      (targetKey && grantKey === targetKey) ||
      (targetCode && grantCode === targetCode);
    if (kill) {
      terminatedCount += 1;
      if (grantCode) terminatedCodes.add(grantCode);
    } else {
      nextUnlocks[grantKey] = grant;
    }
  }
  if (targetCode) terminatedCodes.add(targetCode);

  const nextVouchers = store.vouchers.map((v) => {
    const codeNorm = v.code.trim().toUpperCase().replace(/\s+/g, '');
    const isRunningUsed =
      allRunning &&
      v.status === 'used' &&
      (v.unlockedUntil === 'permanen' ||
        (Boolean(v.unlockedUntil) && Date.parse(String(v.unlockedUntil)) > nowMs));
    if ((terminatedCodes.has(codeNorm) || isRunningUsed) && v.status !== 'revoked') {
      return {
        ...v,
        status: 'revoked' as const,
        revokedAt: nowIso,
        revokedReason:
          'Dimatikan oleh Superuser — kode & seluruh sisa masa aktif (termasuk permanen) hangus',
      };
    }
    return v;
  });

  writeClientFeatureAccessStoreSync({
    ...store,
    activeUnlocks: nextUnlocks,
    vouchers: nextVouchers,
    updatedAt: nowIso,
  });
  appendClientActivityLog({
    actorRole: 'superuser',
    actorLabel: 'Superuser',
    authMethod: 'PIN Superuser',
    category: 'pengaturan',
    action: 'superuser_active_unlock_terminated',
    actionKind: 'delete',
    severity: 'warning',
    summary: `Menghentikan paksa ${terminatedCount} sesi aktivasi fitur berjalan.`,
    entityType: 'feature_unlock',
    httpMethod: 'POST',
    endpoint: '/api/superuser/active-unlocks/terminate',
  });

  return {
    ok: true,
    terminatedCount,
    activeUnlocks: nextUnlocks,
    vouchers: nextVouchers,
    serverNow: nowIso,
  };
}

export async function clientRedeemFeatureVoucher(payload: {
  code: string;
  featureKey?: LockableFeatureKey;
}): Promise<{
  ok: boolean;
  redeemedVoucher: FeatureVoucher;
  durationLabel: string;
  featureAccess: FeatureAccessSnapshot;
}> {
  const normalized = String(payload.code || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
  if (!normalized || normalized.length < 6) {
    throw new HttpApiError(400, 'Masukkan kode voucher aktivasi yang valid.');
  }
  const store = readClientFeatureAccessStoreSync();
  const idx = store.vouchers.findIndex(
    (v) => v.code.trim().toUpperCase().replace(/\s+/g, '') === normalized
  );
  if (idx === -1) {
    throw new HttpApiError(404, 'Kode voucher tidak ditemukan atau salah ketik.');
  }
  const voucher = store.vouchers[idx];
  if (voucher.status === 'used') {
    throw new HttpApiError(
      409,
      'Voucher ini sudah pernah digunakan sebelumnya dan tidak dapat dipakai lagi.'
    );
  }
  if (voucher.status === 'revoked') {
    throw new HttpApiError(
      409,
      'Kode aktivasi ini telah dimatikan/dibatalkan oleh Superuser dan sudah hangus. Silakan beli kode aktivasi baru dari Develover.'
    );
  }
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const nextUnlocks: Record<string, FeatureUnlockGrant> = { ...store.activeUnlocks };
  const keys: (LockableFeatureKey | 'all')[] =
    voucher.targetMode === 'all' || voucher.featureKeys.length === 0
      ? ['all']
      : voucher.featureKeys;
  const durationLabel = formatVoucherDurationLabel(
    voucher.durationUnit,
    voucher.durationValue
  );
  const globalGrant = nextUnlocks['all'];
  const globalExpMs =
    globalGrant &&
    globalGrant.unlockedUntil &&
    globalGrant.unlockedUntil !== 'permanen'
      ? Date.parse(globalGrant.unlockedUntil)
      : 0;

  let canonicalUntil = '';
  for (const key of keys) {
    const existing = nextUnlocks[key];
    const expMs =
      existing && existing.unlockedUntil !== 'permanen'
        ? Date.parse(existing.unlockedUntil)
        : 0;
    const isAlreadyPerm =
      existing?.unlockedUntil === 'permanen' ||
      (key !== 'all' && globalGrant?.unlockedUntil === 'permanen');
    const baseMs = isAlreadyPerm
      ? nowMs
      : Math.max(
          nowMs,
          Number.isFinite(expMs) && expMs > nowMs ? expMs : 0,
          key !== 'all' && Number.isFinite(globalExpMs) && globalExpMs > nowMs
            ? globalExpMs
            : 0
        );
    const unlockedUntil = isAlreadyPerm
      ? 'permanen'
      : addClientVoucherDuration(baseMs, voucher.durationUnit, voucher.durationValue);
    canonicalUntil = unlockedUntil;
    nextUnlocks[key] = {
      featureKey: key,
      unlockedUntil,
      voucherCode: voucher.code,
      durationLabel,
      redeemedAt: nowIso,
    };
  }
  const redeemedVoucher: FeatureVoucher = {
    ...voucher,
    status: 'used',
    usedAt: nowIso,
    usedBy: 'Pengguna Aplikasi',
    unlockedUntil:
      canonicalUntil ||
      addClientVoucherDuration(nowMs, voucher.durationUnit, voucher.durationValue),
  };
  const nextVouchers = [...store.vouchers];
  nextVouchers[idx] = redeemedVoucher;
  const updatedStore: ClientFeatureAccessStore = {
    ...store,
    vouchers: nextVouchers,
    activeUnlocks: nextUnlocks,
    updatedAt: nowIso,
  };
  writeClientFeatureAccessStoreSync(updatedStore);
  appendClientActivityLog({
    category: 'pengaturan',
    action: 'feature_voucher_redeemed',
    actionKind: 'update',
    severity: 'info',
    summary: `Mengaktifkan voucher ${voucher.code} (${durationLabel}) untuk ${
      voucher.targetMode === 'all' ? 'semua fitur' : `${voucher.featureKeys.length} fitur`
    }.`,
    entityType: 'feature_voucher',
    entityId: voucher.id,
    entityLabel: voucher.code,
    httpMethod: 'POST',
    endpoint: '/api/feature-vouchers/redeem',
  });
  return {
    ok: true,
    redeemedVoucher,
    durationLabel,
    featureAccess: buildClientPublicFeatureAccess(updatedStore, nowIso),
  };
}
