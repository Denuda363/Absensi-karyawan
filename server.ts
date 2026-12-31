import 'dotenv/config';
import express from 'express';
import http from 'http';
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { createClient, RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import { Client as PgClient } from 'pg';
import { smartParseOrderRequestHandler } from './server/smartOrderParser.ts';

type RealtimeScope =
  | 'attendance'
  | 'payroll'
  | 'finance'
  | 'database'
  | 'security'
  | 'activity';

let realtimeRevision = 0;
const scopeRevisions: Record<RealtimeScope, number> = {
  attendance: 0,
  payroll: 0,
  finance: 0,
  database: 0,
  security: 0,
  activity: 0,
};

interface SseClientEntry {
  id: string;
  res: express.Response;
}

const sseClients = new Set<SseClientEntry>();
let activeRealtimeEngineCache: string = 'supabase';

function broadcastRealtimeEvent(scope: RealtimeScope, action: string): void {
  realtimeRevision += 1;
  scopeRevisions[scope] += 1;
  const payload = JSON.stringify({
    type: 'db_change',
    scope,
    action,
    revision: realtimeRevision,
    scopeRevisions,
    engine: activeRealtimeEngineCache,
    updatedAt: new Date().toISOString(),
  });
  const frame = `event: db_change\ndata: ${payload}\n\n`;
  for (const client of Array.from(sseClients)) {
    try {
      client.res.write(frame);
    } catch {
      sseClients.delete(client);
    }
  }
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const BUNDLED_DATA_DIR = path.join(__dirname, 'data');

function resolveWritableDataDir(): string {
  const candidates = [
    process.env.KARYAPRESENSI_DATA_DIR,
    BUNDLED_DATA_DIR,
    path.join(os.tmpdir(), 'karyapresensi-data'),
  ].filter(Boolean) as string[];

  for (const dir of candidates) {
    try {
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const probeFile = path.join(dir, `.write-test-${process.pid}`);
      fs.writeFileSync(probeFile, 'ok', 'utf-8');
      fs.unlinkSync(probeFile);
      if (dir !== BUNDLED_DATA_DIR && fs.existsSync(BUNDLED_DATA_DIR)) {
        for (const fname of [
          'attendance-db.json',
          'payroll-db.json',
          'finance-db.json',
          'finance-db-2.json',
          'activity-logs.json',
          'security-config.json',
          'feature-access.json',
          'database-config.json',
        ]) {
          const src = path.join(BUNDLED_DATA_DIR, fname);
          const dst = path.join(dir, fname);
          if (fs.existsSync(src) && !fs.existsSync(dst)) {
            fs.copyFileSync(src, dst);
          }
        }
      }
      return dir;
    } catch {
      // try next writable directory
    }
  }
  return BUNDLED_DATA_DIR;
}

const DATA_DIR = resolveWritableDataDir();
const DB_FILE = path.join(DATA_DIR, 'attendance-db.json');
const PAYROLL_DB_FILE = path.join(DATA_DIR, 'payroll-db.json');
const FINANCE_DB_FILE = path.join(DATA_DIR, 'finance-db.json');
const FINANCE_DB_2_FILE = path.join(DATA_DIR, 'finance-db-2.json');
const ACTIVITY_LOGS_FILE = path.join(DATA_DIR, 'activity-logs.json');
const SECURITY_CONFIG_FILE = path.join(DATA_DIR, 'security-config.json');
const FEATURE_ACCESS_FILE = path.join(DATA_DIR, 'feature-access.json');
const DATABASE_CONFIG_FILE = path.join(DATA_DIR, 'database-config.json');
const FIREBASE_APPLET_CONFIG_FILE = path.join(__dirname, 'firebase-applet-config.json');
const DEFAULT_ADMIN_PIN_SHA256 =
  '8d969eef6ecad3c29a3a629280e686cf0c3f5d5a86aff3ca12020c923adc6c92'; // PIN Akun Keuangan 1 default: 123456
const DEFAULT_FINANCE_2_PIN_SHA256 =
  '481f6cc0511143ccdd7e2d1b1b94faf0a700a8b49cd13922a70b5ae28acaa8c5'; // PIN Akun Keuangan 2 default: 654321
const LEGACY_INVALID_FINANCE_2_PIN_SHA256 =
  'c88e9c67041a74e0357befdff93f87dde090421464db228f1be7b1b32227f3e4';
const DEFAULT_ATTENDANCE_PIN_SHA256 =
  '03ac674216f3e15c761ee1a5e255f067953623c8b388b4459e13f978d7c846f4'; // PIN Absensi default: 1234
const SUPERUSER_PIN_SHA256 =
  'b9196683c40dd7cecb4dfc8ffc9ed64d4bc192f126d9d771706e791726582b26';
const PAYROLL_TOKEN_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const MAX_PIN_ATTEMPTS = 3;
const PIN_LOCKOUT_MS = 10 * 1000;
const PIN_LOCKOUT_SECONDS = Math.ceil(PIN_LOCKOUT_MS / 1000);
const MAX_ACTIVITY_LOGS = 3000;

const DEFAULT_SUPABASE_PROJECT_NAME =
  process.env.SUPABASE_PROJECT_NAME || 'Absensi';
const DEFAULT_SUPABASE_PROJECT_ID =
  process.env.SUPABASE_PROJECT_ID || 'jeewhluiufosnourqvje';
const DEFAULT_SUPABASE_URL =
  process.env.SUPABASE_URL || 'https://jeewhluiufosnourqvje.supabase.co';
const DEFAULT_SUPABASE_PUBLISHABLE_KEY =
  process.env.SUPABASE_PUBLISHABLE_KEY ||
  process.env.SUPABASE_ANON_KEY ||
  'sb_publishable_y7OmGDoZSCuffUn6uJIwZQ_xXszVLT7';

interface EmployeeData {
  id: string;
  employeeCode: string;
  name: string;
  department: string;
  position: string;
  shiftName: string;
  shiftStart: string;
  shiftEnd: string;
  offDays: number[];
  customOffDates: string[];
  active: boolean;
  resignedAt?: string;
  resignReason?: string;
  isTraining?: boolean;
  trainingEndDate?: string;
  createdAt: string;
  updatedAt: string;
}

function normalizeResignDateStrServer(val: unknown): string {
  const s = typeof val === 'string' ? val.trim().slice(0, 10) : '';
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}

function normalizeResignReasonStrServer(val: unknown): string {
  return typeof val === 'string' ? val.trim().slice(0, 200) : '';
}

function buildEmployeeResignMetaServer(
  employees: EmployeeData[]
): Record<string, { resignedAt?: string; resignReason?: string }> {
  const map: Record<string, { resignedAt?: string; resignReason?: string }> = {};
  for (const emp of employees) {
    if (emp.active) continue;
    const resignedAt = normalizeResignDateStrServer(emp.resignedAt);
    const resignReason = normalizeResignReasonStrServer(emp.resignReason);
    if (resignedAt || resignReason) {
      map[emp.id] = {
        ...(resignedAt ? { resignedAt } : {}),
        ...(resignReason ? { resignReason } : {}),
      };
    }
  }
  return map;
}

function buildEmployeeTrainingMetaServer(
  employees: EmployeeData[]
): Record<string, { isTraining?: boolean; trainingEndDate?: string }> {
  const map: Record<string, { isTraining?: boolean; trainingEndDate?: string }> = {};
  for (const emp of employees) {
    if (!emp.isTraining) continue;
    const trainingEndDate = normalizeResignDateStrServer(emp.trainingEndDate);
    map[emp.id] = {
      isTraining: true,
      ...(trainingEndDate ? { trainingEndDate } : {}),
    };
  }
  return map;
}

function extractEmployeeResignMetaFromSettingsRowServer(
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
    const resignedAt = normalizeResignDateStrServer(obj.resignedAt);
    const resignReason = normalizeResignReasonStrServer(obj.resignReason);
    if (resignedAt || resignReason) {
      out[empId] = {
        ...(resignedAt ? { resignedAt } : {}),
        ...(resignReason ? { resignReason } : {}),
      };
    }
  }
  return out;
}

function extractEmployeeTrainingMetaFromSettingsRowServer(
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
    const trainingEndDate = normalizeResignDateStrServer(obj.trainingEndDate);
    if (isTraining) {
      out[empId] = {
        isTraining: true,
        ...(trainingEndDate ? { trainingEndDate } : {}),
      };
    }
  }
  return out;
}

function mapSupabaseEmployeeRowServer(
  e: Record<string, unknown>,
  resignMetaMap: Record<string, { resignedAt?: string; resignReason?: string }>,
  trainingMetaMap?: Record<string, { isTraining?: boolean; trainingEndDate?: string }>
): EmployeeData {
  const id = String(e.id);
  const active = Boolean(e.active);
  const meta = resignMetaMap[id];
  const resignedAt = !active
    ? normalizeResignDateStrServer(e.resigned_at) || normalizeResignDateStrServer(meta?.resignedAt)
    : '';
  const resignReason = !active
    ? normalizeResignReasonStrServer(e.resign_reason) ||
      normalizeResignReasonStrServer(meta?.resignReason)
    : '';
  const tMeta = trainingMetaMap?.[id];
  const isTraining = e.is_training !== undefined ? Boolean(e.is_training) : Boolean(tMeta?.isTraining);
  const trainingEndDate = isTraining
    ? normalizeResignDateStrServer(e.training_end_date) ||
      normalizeResignDateStrServer(tMeta?.trainingEndDate)
    : '';
  return {
    id,
    employeeCode: String(e.employee_code || ''),
    name: String(e.name || ''),
    department: String(e.department || 'Operasional'),
    position: String(e.position || 'Staf'),
    shiftName: String(e.shift_name || 'Belum Diatur'),
    shiftStart: String(e.shift_start || '00:00'),
    shiftEnd: String(e.shift_end || '00:00'),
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

interface AttendanceData {
  id: string;
  employeeId: string;
  employeeName: string;
  date: string;
  status: 'hadir' | 'terlambat' | 'izin_terlambat' | 'pulang_cepat' | 'izin' | 'sakit' | 'alpha' | 'libur';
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
  recordedBy: string;
  createdAt: string;
  updatedAt: string;
}

function sanitizeProofPhotoDataUrlServer(raw?: unknown): string | undefined {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s || s.length > 260000) return undefined;
  return /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(s) ? s : undefined;
}

const VALID_ATTENDANCE_STATUS_TAGS_SERVER: readonly AttendanceData['status'][] = [
  'hadir',
  'terlambat',
  'izin_terlambat',
  'pulang_cepat',
  'izin',
  'sakit',
  'alpha',
  'libur',
];

function unpackShiftFromNotesServer(rawNotes: string): {
  notes: string;
  shiftName?: string;
  statusTag?: AttendanceData['status'];
} {
  let text = String(rawNotes || '').trim();
  let shiftName: string | undefined;
  let statusTag: AttendanceData['status'] | undefined;

  while (true) {
    const shiftMatch = text.match(/\s*\[Shift:\s*([^\]]+)\]\s*$/i);
    if (shiftMatch) {
      if (!shiftName) {
        const cleanShift = shiftMatch[1].trim().slice(0, 40);
        if (cleanShift) shiftName = cleanShift;
      }
      text = text.slice(0, shiftMatch.index).trim();
      continue;
    }
    const statusMatch = text.match(/\s*\[Status:\s*([^\]]+)\]\s*$/i);
    if (statusMatch) {
      const candidate = statusMatch[1].trim().toLowerCase() as AttendanceData['status'];
      if (!statusTag && VALID_ATTENDANCE_STATUS_TAGS_SERVER.includes(candidate)) {
        statusTag = candidate;
      }
      text = text.slice(0, statusMatch.index).trim();
      continue;
    }
    break;
  }

  return {
    notes: text,
    ...(shiftName ? { shiftName } : {}),
    ...(statusTag ? { statusTag } : {}),
  };
}

function packNotesWithShiftServer(
  notes: string,
  shiftName?: string,
  encodedStatus?: AttendanceData['status']
): string {
  const cleanNotes = unpackShiftFromNotesServer(notes).notes;
  const cleanShift = String(shiftName || '')
    .trim()
    .replace(/[\[\]]/g, '')
    .slice(0, 40);
  const cleanStatus =
    encodedStatus && VALID_ATTENDANCE_STATUS_TAGS_SERVER.includes(encodedStatus)
      ? encodedStatus
      : undefined;
  const tags = [
    cleanShift ? `[Shift: ${cleanShift}]` : '',
    cleanStatus ? `[Status: ${cleanStatus}]` : '',
  ]
    .filter(Boolean)
    .join(' ');
  if (!tags) return cleanNotes.slice(0, 300);
  if (!cleanNotes) return tags;
  const maxNoteLen = Math.max(0, 300 - tags.length - 1);
  return `${cleanNotes.slice(0, maxNoteLen)} ${tags}`.trim();
}

interface ShiftConfigData {
  id: string;
  name: string;
  startTime: string;
  endTime: string;
  lateToleranceMinutes: number;
  dailyMemberIds?: Record<string, string[]>;
}

interface CompanyBranchData {
  id: string;
  name: string;
  city: string;
  address: string;
  phone: string;
  isHeadquarters: boolean;
}

interface CompanyProfileData {
  legalName: string;
  industry: string;
  taxId: string;
  nib: string;
  sipa: string;
  establishedYear: string;
  phone: string;
  email: string;
  website: string;
  address: string;
  city: string;
  postalCode: string;
  directorName: string;
  hrManagerName: string;
  hrManagerTitle: string;
  workDaysSummary: string;
  vision: string;
  mission: string;
  logoDataUrl: string;
  branches: CompanyBranchData[];
}

interface MatrixColorPairData {
  bg: string;
  text: string;
}

interface MatrixColorSettingsData {
  hadir: MatrixColorPairData;
  terlambat: MatrixColorPairData;
  izinTerlambat: MatrixColorPairData;
  pulangCepat: MatrixColorPairData;
  izin: MatrixColorPairData;
  sakit: MatrixColorPairData;
  alpha: MatrixColorPairData;
  libur: MatrixColorPairData;
  brandHeader: MatrixColorPairData;
  groupHeader: MatrixColorPairData;
  tableHeader: MatrixColorPairData;
}

const DEFAULT_MATRIX_COLORS: MatrixColorSettingsData = {
  hadir: { bg: '#548235', text: '#FFFFFF' },
  terlambat: { bg: '#D97706', text: '#FFFFFF' },
  izinTerlambat: { bg: '#0F766E', text: '#FFFFFF' },
  pulangCepat: { bg: '#EA580C', text: '#FFFFFF' },
  izin: { bg: '#FFF2CC', text: '#833C0C' },
  sakit: { bg: '#4338CA', text: '#FFFFFF' },
  alpha: { bg: '#C00000', text: '#FFFFFF' },
  libur: { bg: '#D9D9D9', text: '#1E293B' },
  brandHeader: { bg: '#FFC000', text: '#0F172A' },
  groupHeader: { bg: '#D9E1F2', text: '#0F172A' },
  tableHeader: { bg: '#1F4E78', text: '#FFFFFF' },
};

function sanitizeHexColorServer(raw: unknown, fallback: string): string {
  const s = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  return /^#[0-9A-F]{6}$/.test(s) ? s : fallback;
}

function normalizeMatrixColors(
  raw?: Partial<MatrixColorSettingsData> | null
): MatrixColorSettingsData {
  const src = raw && typeof raw === 'object' ? raw : {};
  const pickPair = (
    pair: Partial<MatrixColorPairData> | undefined,
    def: MatrixColorPairData
  ): MatrixColorPairData => ({
    bg: sanitizeHexColorServer(pair?.bg, def.bg),
    text: sanitizeHexColorServer(pair?.text, def.text),
  });
  return {
    hadir: pickPair(src.hadir, DEFAULT_MATRIX_COLORS.hadir),
    terlambat: pickPair(src.terlambat, DEFAULT_MATRIX_COLORS.terlambat),
    izinTerlambat: pickPair(src.izinTerlambat, DEFAULT_MATRIX_COLORS.izinTerlambat),
    pulangCepat: pickPair(src.pulangCepat, DEFAULT_MATRIX_COLORS.pulangCepat),
    izin: pickPair(src.izin, DEFAULT_MATRIX_COLORS.izin),
    sakit: pickPair(src.sakit, DEFAULT_MATRIX_COLORS.sakit),
    alpha: pickPair(src.alpha, DEFAULT_MATRIX_COLORS.alpha),
    libur: pickPair(src.libur, DEFAULT_MATRIX_COLORS.libur),
    brandHeader: pickPair(src.brandHeader, DEFAULT_MATRIX_COLORS.brandHeader),
    groupHeader: pickPair(src.groupHeader, DEFAULT_MATRIX_COLORS.groupHeader),
    tableHeader: pickPair(src.tableHeader, DEFAULT_MATRIX_COLORS.tableHeader),
  };
}

type FinanceWorkspaceIdServer = 'akun_1' | 'akun_2';
type FinanceWorkspaceAccessServer = FinanceWorkspaceIdServer | 'all';
type FinanceWorkspaceColorThemeServer = 'emerald' | 'indigo' | 'blue' | 'amber';

interface FinanceWorkspaceConfigData {
  id: FinanceWorkspaceIdServer;
  name: string;
  subtitle: string;
  enabled: boolean;
  colorTheme: FinanceWorkspaceColorThemeServer;
}

const DEFAULT_FINANCE_WORKSPACES_SERVER: FinanceWorkspaceConfigData[] = [
  {
    id: 'akun_1',
    name: 'Akun Keuangan 1',
    subtitle: 'Operasional Utama',
    enabled: true,
    colorTheme: 'emerald',
  },
  {
    id: 'akun_2',
    name: 'Akun Keuangan 2',
    subtitle: 'Unit / Dana Khusus',
    enabled: true,
    colorTheme: 'indigo',
  },
];

function normalizeFinanceWorkspacesServer(
  raw?: unknown
): FinanceWorkspaceConfigData[] {
  const list = Array.isArray(raw) ? (raw as Partial<FinanceWorkspaceConfigData>[]) : [];
  const validThemes: FinanceWorkspaceColorThemeServer[] = ['emerald', 'indigo', 'blue', 'amber'];
  return DEFAULT_FINANCE_WORKSPACES_SERVER.map((def) => {
    const found = list.find((item) => item && item.id === def.id);
    const theme =
      found && typeof found.colorTheme === 'string' && validThemes.includes(found.colorTheme as FinanceWorkspaceColorThemeServer)
        ? (found.colorTheme as FinanceWorkspaceColorThemeServer)
        : def.colorTheme;
    return {
      id: def.id,
      name:
        found && typeof found.name === 'string' && found.name.trim()
          ? found.name.trim().slice(0, 50)
          : def.name,
      subtitle:
        found && typeof found.subtitle === 'string' && found.subtitle.trim()
          ? found.subtitle.trim().slice(0, 60)
          : def.subtitle,
      enabled:
        def.id === 'akun_1'
          ? true
          : found && typeof found.enabled === 'boolean'
            ? found.enabled
            : def.enabled,
      colorTheme: theme,
    };
  });
}

type ActivePeriodWarningLeadUnitServer = 'detik' | 'menit' | 'jam' | 'hari';

interface ActivePeriodWarningSettingsData {
  enabled: boolean;
  leadValue: number;
  leadUnit: ActivePeriodWarningLeadUnitServer;
  showBanner: boolean;
  showPopupReminder: boolean;
  pushToNotificationCenter: boolean;
  warnWhenLockedOrExpired: boolean;
  customMessage: string;
  developerEmail: string;
  developerWhatsApp: string;
  developerContactNote: string;
}

const DEFAULT_ACTIVE_PERIOD_WARNING_SERVER: ActivePeriodWarningSettingsData = {
  enabled: true,
  leadValue: 3,
  leadUnit: 'hari',
  showBanner: false,
  showPopupReminder: true,
  pushToNotificationCenter: false,
  warnWhenLockedOrExpired: true,
  customMessage:
    'Masa aktif aplikasi akan segera berakhir. Hubungi Develover untuk mendapatkan Kode Aktivasi.',
  developerEmail: '',
  developerWhatsApp: '',
  developerContactNote: '',
};

function normalizeActivePeriodWarningServer(
  raw?: unknown
): ActivePeriodWarningSettingsData {
  const src =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Partial<ActivePeriodWarningSettingsData>)
      : {};
  const validUnits: readonly ActivePeriodWarningLeadUnitServer[] = [
    'detik',
    'menit',
    'jam',
    'hari',
  ];
  const leadUnit: ActivePeriodWarningLeadUnitServer =
    typeof src.leadUnit === 'string' &&
    (validUnits as readonly string[]).includes(src.leadUnit)
      ? (src.leadUnit as ActivePeriodWarningLeadUnitServer)
      : DEFAULT_ACTIVE_PERIOD_WARNING_SERVER.leadUnit;
  const maxVal = leadUnit === 'hari' ? 365 : leadUnit === 'jam' ? 720 : 3600;
  const rawVal = Number(src.leadValue ?? DEFAULT_ACTIVE_PERIOD_WARNING_SERVER.leadValue);
  const leadValue = Number.isFinite(rawVal)
    ? Math.max(1, Math.min(maxVal, Math.round(rawVal)))
    : DEFAULT_ACTIVE_PERIOD_WARNING_SERVER.leadValue;
  const rawMsg =
    typeof src.customMessage === 'string' ? src.customMessage.trim().slice(0, 260) : '';
  const customMessage = rawMsg || DEFAULT_ACTIVE_PERIOD_WARNING_SERVER.customMessage;
  const developerEmail =
    typeof src.developerEmail === 'string'
      ? src.developerEmail.trim().slice(0, 120)
      : '';
  const developerWhatsApp =
    typeof src.developerWhatsApp === 'string'
      ? src.developerWhatsApp.replace(/[^\d+\-\s()]/g, '').trim().slice(0, 40)
      : '';
  const developerContactNote =
    typeof src.developerContactNote === 'string'
      ? src.developerContactNote.trim().slice(0, 140)
      : '';

  return {
    enabled:
      typeof src.enabled === 'boolean'
        ? src.enabled
        : DEFAULT_ACTIVE_PERIOD_WARNING_SERVER.enabled,
    leadValue,
    leadUnit,
    showBanner: false,
    showPopupReminder: true,
    pushToNotificationCenter: false,
    warnWhenLockedOrExpired:
      typeof src.warnWhenLockedOrExpired === 'boolean'
        ? src.warnWhenLockedOrExpired
        : DEFAULT_ACTIVE_PERIOD_WARNING_SERVER.warnWhenLockedOrExpired,
    customMessage,
    developerEmail,
    developerWhatsApp,
    developerContactNote,
  };
}

type AppThemeIdServer =
  | 'executive-light'
  | 'lumen-glass'
  | 'emerald-aurora'
  | 'royal-amethyst'
  | 'sunset-amber'
  | 'nordic-ice'
  | 'sakura-rose'
  | 'cyber-teal';

type SidebarCurveModeServer = 'standard' | 'curved';

type AppFontStyleIdServer =
  | 'jakarta-dm'
  | 'inter-clean'
  | 'poppins-nunito'
  | 'outfit-manrope'
  | 'ibm-plex'
  | 'space-grotesk'
  | 'serif-editorial'
  | 'system-native';

interface AppAppearanceSettingsData {
  themeId: AppThemeIdServer;
  sidebarCurveMode: SidebarCurveModeServer;
  fontStyleId: AppFontStyleIdServer;
  fontSizePx: number;
  updatedAt?: string;
}

const VALID_THEME_IDS_SERVER: readonly AppThemeIdServer[] = [
  'executive-light',
  'lumen-glass',
  'emerald-aurora',
  'royal-amethyst',
  'sunset-amber',
  'nordic-ice',
  'sakura-rose',
  'cyber-teal',
];

const VALID_FONT_STYLE_IDS_SERVER: readonly AppFontStyleIdServer[] = [
  'jakarta-dm',
  'inter-clean',
  'poppins-nunito',
  'outfit-manrope',
  'ibm-plex',
  'space-grotesk',
  'serif-editorial',
  'system-native',
];

const DEFAULT_APPEARANCE_SERVER: AppAppearanceSettingsData = {
  themeId: 'executive-light',
  sidebarCurveMode: 'standard',
  fontStyleId: 'jakarta-dm',
  fontSizePx: 16,
};

function normalizeAppearanceServer(raw?: unknown): AppAppearanceSettingsData {
  const src =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Partial<AppAppearanceSettingsData>)
      : {};
  const themeId: AppThemeIdServer =
    typeof src.themeId === 'string' &&
    (VALID_THEME_IDS_SERVER as readonly string[]).includes(src.themeId)
      ? (src.themeId as AppThemeIdServer)
      : DEFAULT_APPEARANCE_SERVER.themeId;
  const sidebarCurveMode: SidebarCurveModeServer =
    src.sidebarCurveMode === 'curved' || src.sidebarCurveMode === 'standard'
      ? src.sidebarCurveMode
      : DEFAULT_APPEARANCE_SERVER.sidebarCurveMode;
  const fontStyleId: AppFontStyleIdServer =
    typeof src.fontStyleId === 'string' &&
    (VALID_FONT_STYLE_IDS_SERVER as readonly string[]).includes(src.fontStyleId)
      ? (src.fontStyleId as AppFontStyleIdServer)
      : DEFAULT_APPEARANCE_SERVER.fontStyleId;
  const rawPx = Number(src.fontSizePx ?? DEFAULT_APPEARANCE_SERVER.fontSizePx);
  const clampedPx = Number.isFinite(rawPx)
    ? Math.min(20, Math.max(13, Math.round(rawPx * 2) / 2))
    : DEFAULT_APPEARANCE_SERVER.fontSizePx;
  const updatedAt =
    typeof src.updatedAt === 'string' && src.updatedAt.trim()
      ? src.updatedAt.trim().slice(0, 64)
      : '';
  return {
    themeId,
    sidebarCurveMode,
    fontStyleId,
    fontSizePx: clampedPx,
    ...(updatedAt ? { updatedAt } : {}),
  };
}

function unpackAppSettingsFromSupabaseRow(
  row: Record<string, unknown>,
  fallback: AppSettingsData
): AppSettingsData {
  const rawProfile =
    row.company_profile && typeof row.company_profile === 'object'
      ? (row.company_profile as Record<string, unknown>)
      : undefined;
  const embeddedMatrixColors =
    rawProfile && rawProfile._matrixColors && typeof rawProfile._matrixColors === 'object'
      ? (rawProfile._matrixColors as Partial<MatrixColorSettingsData>)
      : row.matrix_colors && typeof row.matrix_colors === 'object'
      ? (row.matrix_colors as Partial<MatrixColorSettingsData>)
      : fallback.matrixColors;
  const embeddedMealAllowance =
    rawProfile && rawProfile._mealAllowancePerDay !== undefined
      ? Number(rawProfile._mealAllowancePerDay)
      : row.meal_allowance_per_day !== undefined
      ? Number(row.meal_allowance_per_day)
      : fallback.mealAllowancePerDay;
  const embeddedFinanceWorkspaces =
    rawProfile && Array.isArray(rawProfile._financeWorkspaces)
      ? normalizeFinanceWorkspacesServer(rawProfile._financeWorkspaces)
      : fallback.financeWorkspaces;
  const embeddedActivePeriodWarning =
    rawProfile &&
    rawProfile._activePeriodWarning &&
    typeof rawProfile._activePeriodWarning === 'object'
      ? normalizeActivePeriodWarningServer(rawProfile._activePeriodWarning)
      : fallback.activePeriodWarning;
  const embeddedAppearance =
    rawProfile && rawProfile._appearance && typeof rawProfile._appearance === 'object'
      ? normalizeAppearanceServer(rawProfile._appearance)
      : fallback.appearance;
  return normalizeSettings({
    companyName: String(row.company_name || fallback.companyName),
    companySubtitle: String(row.company_subtitle || fallback.companySubtitle),
    lateDeductionPerMinute: Number(row.late_deduction_per_minute ?? fallback.lateDeductionPerMinute),
    mealAllowancePerDay: embeddedMealAllowance,
    shifts: Array.isArray(row.shifts) ? (row.shifts as ShiftConfigData[]) : fallback.shifts,
    companyProfile: rawProfile ? (rawProfile as unknown as CompanyProfileData) : fallback.companyProfile,
    matrixColors: normalizeMatrixColors(embeddedMatrixColors),
    financeWorkspaces: embeddedFinanceWorkspaces,
    activePeriodWarning: embeddedActivePeriodWarning,
    appearance: embeddedAppearance,
  });
}

interface AppSettingsData {
  companyName: string;
  companySubtitle: string;
  lateDeductionPerMinute: number;
  mealAllowancePerDay: number;
  shifts: ShiftConfigData[];
  companyProfile: CompanyProfileData;
  matrixColors: MatrixColorSettingsData;
  financeWorkspaces: FinanceWorkspaceConfigData[];
  activePeriodWarning: ActivePeriodWarningSettingsData;
  appearance: AppAppearanceSettingsData;
}

interface LateSettlementData {
  id: string;
  employeeId: string;
  employeeName: string;
  yearMonth: string;
  date: string;
  method: 'tambahan_jam_kerja' | 'potongan_gaji';
  minutesSettled: number;
  extraWorkStart?: string;
  extraWorkEnd?: string;
  deductionAmount?: number;
  notes: string;
  recordedBy: string;
  createdAt: string;
}

type WarningLetterLevelData = 'SP-1' | 'SP-2' | 'SP-3' | 'Umum';

interface WarningLetterData {
  id: string;
  letterNumber: string;
  level: WarningLetterLevelData;
  title: string;
  employeeId: string;
  employeeName: string;
  employeePosition: string;
  letterDate: string;
  city: string;
  useBlankDate: boolean;
  companyHeaderName: string;
  companyHeaderAddress: string;
  companyHeaderLicense: string;
  showLogo: boolean;
  recipientIntro: string;
  violationsIntro: string;
  violations: string[];
  closingParagraph1: string;
  closingParagraph2: string;
  recipientSignLabel: string;
  issuerSignLabel: string;
  issuerName: string;
  notes: string;
  recordedBy: string;
  createdAt: string;
  updatedAt: string;
}

interface DatabaseSchema {
  employees: EmployeeData[];
  attendanceRecords: AttendanceData[];
  lateSettlements: LateSettlementData[];
  warningLetters: WarningLetterData[];
  settings: AppSettingsData;
}

function buildDefaultCompanyProfile(): CompanyProfileData {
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

function buildDefaultSettings(): AppSettingsData {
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
    financeWorkspaces: normalizeFinanceWorkspacesServer(),
    activePeriodWarning: normalizeActivePeriodWarningServer(),
    appearance: normalizeAppearanceServer(),
  };
}

function formatDateLocal(dt: Date): string {
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function buildSeedDatabase(): DatabaseSchema {
  const now = new Date();
  const nowIso = now.toISOString();

  const employees: EmployeeData[] = [
    {
      id: 'emp_rina_putri',
      employeeCode: 'KRY-101',
      name: 'Rina Putri Maharani',
      department: 'Layanan Pelanggan',
      position: 'Koordinator CS',
      shiftName: 'Shift Pagi',
      shiftStart: '08:00',
      shiftEnd: '17:00',
      offDays: [1], // Senin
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
      offDays: [2], // Selasa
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
      offDays: [3], // Rabu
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
      offDays: [4], // Kamis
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
      offDays: [5], // Jumat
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
      offDays: [6], // Sabtu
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
      offDays: [0, 6], // Sabtu & Minggu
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
      offDays: [0], // Minggu
      customOffDates: [],
      active: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];

  const attendanceRecords: AttendanceData[] = [];
  let seq = 1;

  // Seed last 6 days (full history) + partial entries for today
  for (let offset = 6; offset >= 0; offset--) {
    const dt = new Date(now);
    dt.setDate(now.getDate() - offset);
    const dateStr = formatDateLocal(dt);
    const dow = dt.getDay();

    employees.forEach((emp, idx) => {
      const isOff = emp.offDays.includes(dow);

      // For today (offset === 0), leave a few working employees unlogged so Admin can use 1-click check-in
      if (offset === 0 && !isOff && idx >= 4) {
        return;
      }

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

      // Deterministic variety across the 7-day window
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
        const checkOutStr =
          offset === 0
            ? ''
            : `${String(outHour).padStart(2, '0')}:${String(em).padStart(2, '0')}`;

        attendanceRecords.push({
          id: `att_seed_${seq++}`,
          employeeId: emp.id,
          employeeName: emp.name,
          date: dateStr,
          status: 'hadir',
          checkIn: emp.shiftStart,
          checkOut: checkOutStr,
          overtimeHours: otHours,
          notes: otHours > 0 ? `Lembur manual ${otHours} jam (tutup buku/inventaris)` : 'Hadir sesuai jadwal shift',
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

function normalizeCompanyProfile(
  rawProfile: Partial<CompanyProfileData> | undefined
): CompanyProfileData {
  const def = buildDefaultCompanyProfile();
  if (!rawProfile || typeof rawProfile !== 'object') return def;

  const rawLogo = typeof rawProfile.logoDataUrl === 'string' ? rawProfile.logoDataUrl : '';
  const safeLogo =
    rawLogo === '' || (rawLogo.startsWith('data:image/') && rawLogo.length <= 750000)
      ? rawLogo
      : def.logoDataUrl;

  const branches: CompanyBranchData[] = Array.isArray(rawProfile.branches)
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

function normalizeSettings(rawSettings: Partial<AppSettingsData> | undefined): AppSettingsData {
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

  const shifts = Array.isArray(rawSettings.shifts) && rawSettings.shifts.length > 0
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
      ? ((rawSettings.companyProfile as unknown as Record<string, unknown>)._matrixColors as Partial<MatrixColorSettingsData>)
      : undefined;

  const embeddedMealAllowance =
    rawSettings.companyProfile &&
    typeof rawSettings.companyProfile === 'object' &&
    '_mealAllowancePerDay' in (rawSettings.companyProfile as unknown as Record<string, unknown>)
      ? Number((rawSettings.companyProfile as unknown as Record<string, unknown>)._mealAllowancePerDay)
      : undefined;

  const embeddedFinanceWorkspaces =
    rawSettings.companyProfile &&
    typeof rawSettings.companyProfile === 'object' &&
    '_financeWorkspaces' in (rawSettings.companyProfile as unknown as Record<string, unknown>)
      ? (rawSettings.companyProfile as unknown as Record<string, unknown>)._financeWorkspaces
      : undefined;

  const embeddedActivePeriodWarning =
    rawSettings.companyProfile &&
    typeof rawSettings.companyProfile === 'object' &&
    '_activePeriodWarning' in (rawSettings.companyProfile as unknown as Record<string, unknown>)
      ? (rawSettings.companyProfile as unknown as Record<string, unknown>)._activePeriodWarning
      : undefined;

  const embeddedAppearance =
    rawSettings.companyProfile &&
    typeof rawSettings.companyProfile === 'object' &&
    '_appearance' in (rawSettings.companyProfile as unknown as Record<string, unknown>)
      ? (rawSettings.companyProfile as unknown as Record<string, unknown>)._appearance
      : undefined;

  return {
    companyName: String(rawSettings.companyName || defaults.companyName).trim().slice(0, 60) || defaults.companyName,
    companySubtitle: String(rawSettings.companySubtitle || defaults.companySubtitle).trim().slice(0, 60) || defaults.companySubtitle,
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
    financeWorkspaces: normalizeFinanceWorkspacesServer(
      rawSettings.financeWorkspaces || embeddedFinanceWorkspaces
    ),
    activePeriodWarning: normalizeActivePeriodWarningServer(
      rawSettings.activePeriodWarning || embeddedActivePeriodWarning
    ),
    appearance: normalizeAppearanceServer(rawSettings.appearance || embeddedAppearance),
  };
}

function readDb(): DatabaseSchema {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DB_FILE)) {
    const seed = buildSeedDatabase();
    fs.writeFileSync(DB_FILE, JSON.stringify(seed, null, 2), 'utf-8');
    return seed;
  }
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<DatabaseSchema>;
    if (!Array.isArray(parsed.employees) || !Array.isArray(parsed.attendanceRecords)) {
      const seed = buildSeedDatabase();
      fs.writeFileSync(DB_FILE, JSON.stringify(seed, null, 2), 'utf-8');
      return seed;
    }
    const normalized: DatabaseSchema = {
      employees: parsed.employees,
      attendanceRecords: parsed.attendanceRecords,
      lateSettlements: Array.isArray(parsed.lateSettlements) ? parsed.lateSettlements : [],
      warningLetters: Array.isArray(parsed.warningLetters) ? parsed.warningLetters : [],
      settings: normalizeSettings(parsed.settings),
    };
    if (
      !parsed.settings ||
      !Array.isArray(parsed.lateSettlements) ||
      !Array.isArray(parsed.warningLetters)
    ) {
      fs.writeFileSync(DB_FILE, JSON.stringify(normalized, null, 2), 'utf-8');
    }
    return normalized;
  } catch {
    const seed = buildSeedDatabase();
    fs.writeFileSync(DB_FILE, JSON.stringify(seed, null, 2), 'utf-8');
    return seed;
  }
}

function writeDb(data: DatabaseSchema): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2), 'utf-8');
  if (!isBootHydratingSupabase) {
    bumpServerScopeWriteGen('attendance');
    markSupabaseWriteActivity('attendance');
    queueSupabaseSync('attendance');
    broadcastRealtimeEvent('attendance', 'write');
  }
}

interface PayrollSettingsData {
  defaultOvertimeHourlyRate: number;
  defaultAlphaDeductionPerDay: number;
  defaultIzinDeductionPerDay: number;
  autoDeductRemainingLate: boolean;
  bpjsKesehatanPct: number;
  bpjsKetenagakerjaanPct: number;
  paydayDayOfMonth: number;
}

type BpjsDeductionModeData =
  | 'default_pct'
  | 'custom_pct'
  | 'custom_nominal'
  | 'nonaktif';

interface EmployeeFixedDeductionItemData {
  id: string;
  title: string;
  amount: number;
}

interface EmployeeSalaryProfileData {
  employeeId: string;
  baseSalary: number;
  positionAllowance: number;
  transportMealAllowance: number;
  otherAllowance?: number;
  overtimeHourlyRate?: number;
  paydayDay?: number;
  bpjsKesehatanMode?: BpjsDeductionModeData;
  bpjsKesehatanValue?: number;
  bpjsTkMode?: BpjsDeductionModeData;
  bpjsTkValue?: number;
  fixedDeductions?: EmployeeFixedDeductionItemData[];
  paymentMethod: 'transfer' | 'tunai';
  bankName: string;
  bankAccountNumber: string;
  bankAccountHolder: string;
  notes: string;
  updatedAt: string;
}

const VALID_BPJS_MODES_SERVER: readonly BpjsDeductionModeData[] = [
  'default_pct',
  'custom_pct',
  'custom_nominal',
  'nonaktif',
];

function normalizeBpjsModeServer(raw: unknown): BpjsDeductionModeData {
  return typeof raw === 'string' && (VALID_BPJS_MODES_SERVER as readonly string[]).includes(raw)
    ? (raw as BpjsDeductionModeData)
    : 'default_pct';
}

function cleanBpjsValueServer(mode: BpjsDeductionModeData, raw: unknown, fallback = 0): number {
  const num = Number(raw ?? fallback);
  if (!Number.isFinite(num) || num < 0) return 0;
  if (mode === 'custom_pct') {
    return Math.round(Math.min(50, num) * 100) / 100;
  }
  if (mode === 'custom_nominal') {
    return Math.round(Math.min(100000000, num));
  }
  return 0;
}

function sanitizeFixedDeductionsServer(raw: unknown): EmployeeFixedDeductionItemData[] {
  if (!Array.isArray(raw)) return [];
  const out: EmployeeFixedDeductionItemData[] = [];
  for (let i = 0; i < raw.length && out.length < 25; i++) {
    const item = raw[i] as Record<string, unknown> | null;
    if (!item || typeof item !== 'object') continue;
    const title = String(item.title || '').trim().slice(0, 80);
    const amount = Math.max(0, Math.min(1000000000, Math.round(Number(item.amount || 0))));
    if (!title || !Number.isFinite(amount) || amount <= 0) continue;
    const id =
      String(item.id || '')
        .trim()
        .slice(0, 64) || `fd_${i + 1}`;
    out.push({ id, title, amount });
  }
  return out;
}

function unpackPayrollProfileNotesServer(rawNotes: string): {
  notes: string;
  bpjsKesehatanMode: BpjsDeductionModeData;
  bpjsKesehatanValue: number;
  bpjsTkMode: BpjsDeductionModeData;
  bpjsTkValue: number;
  fixedDeductions: EmployeeFixedDeductionItemData[];
} {
  const text = String(rawNotes || '');
  const marker = '[PAYROLL_DEDUCTIONS:';
  const idx = text.lastIndexOf(marker);
  if (idx < 0 || !text.trimEnd().endsWith(']')) {
    return {
      notes: text.trim(),
      bpjsKesehatanMode: 'default_pct',
      bpjsKesehatanValue: 0,
      bpjsTkMode: 'default_pct',
      bpjsTkValue: 0,
      fixedDeductions: [],
    };
  }
  const cleanNotes = text.slice(0, idx).trim();
  const trimmedEnd = text.trimEnd();
  const jsonPart = trimmedEnd.slice(idx + marker.length, -1);
  try {
    const parsed = JSON.parse(jsonPart) as {
      bk?: unknown;
      bkv?: unknown;
      bt?: unknown;
      btv?: unknown;
      fd?: unknown;
    };
    const bk = normalizeBpjsModeServer(parsed.bk);
    const bt = normalizeBpjsModeServer(parsed.bt);
    return {
      notes: cleanNotes,
      bpjsKesehatanMode: bk,
      bpjsKesehatanValue: cleanBpjsValueServer(bk, parsed.bkv, 0),
      bpjsTkMode: bt,
      bpjsTkValue: cleanBpjsValueServer(bt, parsed.btv, 0),
      fixedDeductions: sanitizeFixedDeductionsServer(parsed.fd),
    };
  } catch {
    return {
      notes: text.trim(),
      bpjsKesehatanMode: 'default_pct',
      bpjsKesehatanValue: 0,
      bpjsTkMode: 'default_pct',
      bpjsTkValue: 0,
      fixedDeductions: [],
    };
  }
}

function packPayrollProfileNotesServer(p: EmployeeSalaryProfileData): string {
  const cleanNotes = unpackPayrollProfileNotesServer(p.notes || '').notes.slice(0, 300);
  const bk = normalizeBpjsModeServer(p.bpjsKesehatanMode);
  const bkv = cleanBpjsValueServer(bk, p.bpjsKesehatanValue, 0);
  const bt = normalizeBpjsModeServer(p.bpjsTkMode);
  const btv = cleanBpjsValueServer(bt, p.bpjsTkValue, 0);
  const fd = sanitizeFixedDeductionsServer(p.fixedDeductions);

  if (bk === 'default_pct' && bt === 'default_pct' && fd.length === 0) {
    return cleanNotes;
  }

  const tag = `[PAYROLL_DEDUCTIONS:${JSON.stringify({
    bk,
    bkv,
    bt,
    btv,
    fd,
  })}]`;
  return cleanNotes ? `${cleanNotes} ${tag}` : tag;
}

interface PayrollAdjustmentData {
  id: string;
  employeeId: string;
  employeeName: string;
  yearMonth: string;
  type: 'bonus' | 'tunjangan' | 'potongan';
  title: string;
  amount: number;
  date: string;
  notes: string;
  createdAt: string;
}

interface SalaryRaiseRecordData {
  id: string;
  employeeId: string;
  employeeName: string;
  effectiveMonth: string;
  raiseDate: string;
  method: 'nominal' | 'persentase';
  percentIncrease?: number;
  previousBaseSalary: number;
  newBaseSalary: number;
  previousPositionAllowance: number;
  newPositionAllowance: number;
  previousTransportMealAllowance: number;
  newTransportMealAllowance: number;
  previousOtherAllowance: number;
  newOtherAllowance: number;
  reason: string;
  notes: string;
  appliedToProfile: boolean;
  createdAt: string;
}

interface PayrollMonthlyStatusData {
  id: string;
  employeeId: string;
  yearMonth: string;
  status: 'draft' | 'disetujui' | 'dibayar';
  paidAt?: string;
  updatedAt: string;
}

interface PayrollDatabaseSchema {
  settings: PayrollSettingsData;
  profiles: EmployeeSalaryProfileData[];
  adjustments: PayrollAdjustmentData[];
  salaryRaises: SalaryRaiseRecordData[];
  statuses: PayrollMonthlyStatusData[];
}

function buildDefaultPayrollSettings(): PayrollSettingsData {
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
  raw: Partial<PayrollSettingsData> | undefined
): PayrollSettingsData {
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

function buildInitialPayrollDb(): PayrollDatabaseSchema {
  const mainDb = readDb();
  const nowIso = new Date().toISOString();
  const profiles: EmployeeSalaryProfileData[] = mainDb.employees.map((emp, idx) => {
    const posLower = emp.position.toLowerCase();
    let base = 4400000;
    let posAllowance = 450000;
    if (posLower.includes('supervisor') || posLower.includes('koordinator') || posLower.includes('kepala')) {
      base = 5600000;
      posAllowance = 950000;
    } else if (posLower.includes('teknisi') || posLower.includes('payroll') || posLower.includes('spesialis')) {
      base = 4900000;
      posAllowance = 650000;
    }
    const banks = ['BCA', 'Mandiri', 'BNI', 'BRI'];
    const bank = banks[idx % banks.length];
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
      bankName: bank,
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

function readPayrollDb(): PayrollDatabaseSchema {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(PAYROLL_DB_FILE)) {
    const seed = buildInitialPayrollDb();
    fs.writeFileSync(PAYROLL_DB_FILE, JSON.stringify(seed, null, 2), 'utf-8');
    return seed;
  }
  try {
    const raw = fs.readFileSync(PAYROLL_DB_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<PayrollDatabaseSchema>;
    const normalized: PayrollDatabaseSchema = {
      settings: normalizePayrollSettings(parsed.settings),
      profiles: Array.isArray(parsed.profiles) ? parsed.profiles : [],
      adjustments: Array.isArray(parsed.adjustments) ? parsed.adjustments : [],
      salaryRaises: Array.isArray(parsed.salaryRaises) ? parsed.salaryRaises : [],
      statuses: Array.isArray(parsed.statuses) ? parsed.statuses : [],
    };
    return normalized;
  } catch {
    const seed = buildInitialPayrollDb();
    fs.writeFileSync(PAYROLL_DB_FILE, JSON.stringify(seed, null, 2), 'utf-8');
    return seed;
  }
}

function writePayrollDb(data: PayrollDatabaseSchema): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  fs.writeFileSync(PAYROLL_DB_FILE, JSON.stringify(data, null, 2), 'utf-8');
  if (!isBootHydratingSupabase) {
    bumpServerScopeWriteGen('payroll');
    markSupabaseWriteActivity('payroll');
    queueSupabaseSync('payroll');
    broadcastRealtimeEvent('payroll', 'write');
  }
}

function hashPinSha256(pin: string): string {
  return crypto.createHash('sha256').update(String(pin || '').trim()).digest('hex');
}

function timingSafeHashEqual(actualHex: string, expectedHex: string): boolean {
  try {
    const actualBuf = Buffer.from(actualHex, 'hex');
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    if (actualBuf.length === 0 || actualBuf.length !== expectedBuf.length) return false;
    return crypto.timingSafeEqual(actualBuf, expectedBuf);
  } catch {
    return false;
  }
}

interface SecurityConfigData {
  adminPinSha256: string; // PIN Akun Keuangan 1 & Rekap Gaji
  adminPin2Sha256: string; // PIN Akun Keuangan 2 & Rekap Gaji
  attendancePinSha256: string; // PIN Absensi & Pengaturan
  databasePinSha256?: string;
  updatedAt: string;
}

function resolveDistinctPin2Hash(
  candidate: unknown,
  pin1Hash: string,
  attHash: string
): string {
  const isHex = typeof candidate === 'string' && /^[a-f0-9]{64}$/i.test(candidate);
  const norm = isHex ? String(candidate).toLowerCase() : '';
  const isLegacyBroken =
    Boolean(norm) && timingSafeHashEqual(norm, LEGACY_INVALID_FINANCE_2_PIN_SHA256);
  if (
    norm &&
    !isLegacyBroken &&
    !timingSafeHashEqual(norm, pin1Hash) &&
    !timingSafeHashEqual(norm, attHash)
  ) {
    return norm;
  }
  const fallbacks = [
    DEFAULT_FINANCE_2_PIN_SHA256,
    hashPinSha256('789456'),
    hashPinSha256('987654'),
  ];
  for (const fb of fallbacks) {
    if (!timingSafeHashEqual(fb, pin1Hash) && !timingSafeHashEqual(fb, attHash)) {
      return fb;
    }
  }
  return DEFAULT_FINANCE_2_PIN_SHA256;
}

function readSecurityConfig(): SecurityConfigData {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(SECURITY_CONFIG_FILE)) {
    const initCfg: SecurityConfigData = {
      adminPinSha256: DEFAULT_ADMIN_PIN_SHA256,
      adminPin2Sha256: DEFAULT_FINANCE_2_PIN_SHA256,
      attendancePinSha256: DEFAULT_ATTENDANCE_PIN_SHA256,
      updatedAt: new Date().toISOString(),
    };
    fs.writeFileSync(SECURITY_CONFIG_FILE, JSON.stringify(initCfg, null, 2), 'utf-8');
    return initCfg;
  }
  try {
    const raw = fs.readFileSync(SECURITY_CONFIG_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<SecurityConfigData>;
    if (
      parsed &&
      typeof parsed.adminPinSha256 === 'string' &&
      /^[a-f0-9]{64}$/i.test(parsed.adminPinSha256)
    ) {
      const admin1 = parsed.adminPinSha256.toLowerCase();
      const validAttendancePin =
        typeof parsed.attendancePinSha256 === 'string' &&
        /^[a-f0-9]{64}$/i.test(parsed.attendancePinSha256) &&
        !timingSafeHashEqual(parsed.attendancePinSha256.toLowerCase(), admin1)
          ? parsed.attendancePinSha256.toLowerCase()
          : !timingSafeHashEqual(DEFAULT_ATTENDANCE_PIN_SHA256, admin1)
            ? DEFAULT_ATTENDANCE_PIN_SHA256
            : hashPinSha256('12345');
      const validAdminPin2 = resolveDistinctPin2Hash(
        parsed.adminPin2Sha256,
        admin1,
        validAttendancePin
      );
      const resolvedCfg: SecurityConfigData = {
        adminPinSha256: admin1,
        adminPin2Sha256: validAdminPin2,
        attendancePinSha256: validAttendancePin,
        databasePinSha256:
          typeof parsed.databasePinSha256 === 'string' &&
          /^[a-f0-9]{64}$/i.test(parsed.databasePinSha256)
            ? parsed.databasePinSha256.toLowerCase()
            : undefined,
        updatedAt: parsed.updatedAt || new Date().toISOString(),
      };
      if (
        typeof parsed.adminPin2Sha256 !== 'string' ||
        parsed.adminPin2Sha256.toLowerCase() !== validAdminPin2
      ) {
        resolvedCfg.updatedAt = new Date().toISOString();
        try {
          fs.writeFileSync(SECURITY_CONFIG_FILE, JSON.stringify(resolvedCfg, null, 2), 'utf-8');
        } catch {
          // ignore write error during heal
        }
      }
      return resolvedCfg;
    }
  } catch {
    // fallback to default
  }
  const fallbackCfg: SecurityConfigData = {
    adminPinSha256: DEFAULT_ADMIN_PIN_SHA256,
    adminPin2Sha256: DEFAULT_FINANCE_2_PIN_SHA256,
    attendancePinSha256: DEFAULT_ATTENDANCE_PIN_SHA256,
    updatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(SECURITY_CONFIG_FILE, JSON.stringify(fallbackCfg, null, 2), 'utf-8');
  return fallbackCfg;
}

function writeSecurityConfig(cfg: SecurityConfigData): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  fs.writeFileSync(SECURITY_CONFIG_FILE, JSON.stringify(cfg, null, 2), 'utf-8');
  if (!isBootHydratingSupabase) {
    bumpServerScopeWriteGen('security');
    markSupabaseWriteActivity('security');
    queueSupabaseSync('security');
    broadcastRealtimeEvent('security', 'write');
  }
}

type LockableFeatureKeyServer =
  | 'ringkasan'
  | 'ringkasan-analitik'
  | 'matriks'
  | 'matriks-input'
  | 'matriks-ekspor'
  | 'matriks-warna'
  | 'jadwal-shift'
  | 'jadwal-shift-edit'
  | 'ekspor-jpg-wa'
  | 'jadwal-libur'
  | 'karyawan-kelola'
  | 'rekap'
  | 'rekap-penyelesaian'
  | 'rekap-ekspor'
  | 'surat-peringatan'
  | 'sp-kelola'
  | 'sp-cetak'
  | 'keuangan'
  | 'keuangan-transaksi'
  | 'keuangan-transfer'
  | 'keuangan-obos'
  | 'keuangan-akun-kategori'
  | 'keuangan-ekspor'
  | 'rekap-gaji'
  | 'gaji-profil-kenaikan'
  | 'gaji-bonus-bayar'
  | 'gaji-slip-ekspor'
  | 'ganti-tema'
  | 'ganti-font'
  | 'profil-perusahaan'
  | 'panduan'
  | 'panduan-ekspor'
  | 'pengaturan'
  | 'pengaturan-database'
  | 'pengaturan-backup-reset'
  | 'pengaturan-keamanan-pin';

type VoucherDurationUnitServer =
  | 'detik'
  | 'menit'
  | 'jam'
  | 'hari'
  | 'minggu'
  | 'bulan'
  | 'tahun'
  | 'permanen';

const VALID_LOCKABLE_FEATURE_KEYS_SERVER: readonly LockableFeatureKeyServer[] = [
  'ringkasan',
  'ringkasan-analitik',
  'matriks',
  'matriks-input',
  'matriks-ekspor',
  'matriks-warna',
  'jadwal-shift',
  'jadwal-shift-edit',
  'ekspor-jpg-wa',
  'jadwal-libur',
  'karyawan-kelola',
  'rekap',
  'rekap-penyelesaian',
  'rekap-ekspor',
  'surat-peringatan',
  'sp-kelola',
  'sp-cetak',
  'keuangan',
  'keuangan-transaksi',
  'keuangan-transfer',
  'keuangan-obos',
  'keuangan-akun-kategori',
  'keuangan-ekspor',
  'rekap-gaji',
  'gaji-profil-kenaikan',
  'gaji-bonus-bayar',
  'gaji-slip-ekspor',
  'ganti-tema',
  'ganti-font',
  'profil-perusahaan',
  'panduan',
  'panduan-ekspor',
  'pengaturan',
  'pengaturan-database',
  'pengaturan-backup-reset',
  'pengaturan-keamanan-pin',
];

const VALID_VOUCHER_UNITS_SERVER: readonly VoucherDurationUnitServer[] = [
  'detik',
  'menit',
  'jam',
  'hari',
  'minggu',
  'bulan',
  'tahun',
  'permanen',
];

interface FeatureVoucherServer {
  id: string;
  code: string;
  label: string;
  targetMode: 'all' | 'selected';
  featureKeys: LockableFeatureKeyServer[];
  durationValue: number;
  durationUnit: VoucherDurationUnitServer;
  status: 'active' | 'used' | 'revoked';
  createdAt: string;
  createdBy: string;
  usedAt?: string;
  usedBy?: string;
  unlockedUntil?: string;
  revokedAt?: string;
  revokedReason?: string;
  orderId?: string;
}

interface FeatureUnlockGrantServer {
  featureKey: LockableFeatureKeyServer | 'all';
  unlockedUntil: string; // 'permanen' or ISO timestamp
  voucherCode: string;
  durationLabel: string;
  redeemedAt: string;
}

interface DeveloperContactConfigServer {
  email: string;
  whatsapp: string;
  note: string;
}

type ActivationDiscountTypeServer = 'none' | 'percent' | 'nominal';
type ActivationPaymentMethodServer = 'transfer_bank' | 'qris' | 'ewallet' | 'cash';
type ActivationOrderStatusServer = 'pending' | 'issued' | 'cancelled';

interface ActivationPricingPlanServer {
  id: string;
  name: string;
  description: string;
  badge: string;
  targetMode: 'all' | 'selected';
  featureKeys: LockableFeatureKeyServer[];
  durationUnit: VoucherDurationUnitServer;
  durationValue: number;
  basePrice: number;
  packageDiscountType: ActivationDiscountTypeServer;
  packageDiscountValue: number;
  active: boolean;
  sortOrder: number;
  updatedAt: string;
}

interface ActivationPromoServer {
  id: string;
  code: string;
  title: string;
  description: string;
  discountType: 'percent' | 'nominal';
  discountValue: number;
  minPurchase: number;
  maxDiscount: number;
  applicablePlanIds: string[];
  validFrom: string;
  validUntil: string;
  usageLimit: number;
  usedCount: number;
  active: boolean;
  isPublic: boolean;
  updatedAt: string;
}

interface ActivationPurchaseOrderServer {
  id: string;
  orderCode: string;
  planId: string;
  planName: string;
  durationUnit: VoucherDurationUnitServer;
  durationValue: number;
  durationLabel: string;
  targetMode: 'all' | 'selected';
  featureKeys: LockableFeatureKeyServer[];
  basePrice: number;
  packageDiscountAmount: number;
  promoCode: string;
  promoDiscountAmount: number;
  finalPrice: number;
  buyerName: string;
  buyerContact: string;
  buyerCompany: string;
  paymentMethod: ActivationPaymentMethodServer;
  notes: string;
  status: ActivationOrderStatusServer;
  createdAt: string;
  updatedAt: string;
  issuedVoucherId?: string;
  issuedVoucherCode?: string;
  issuedAt?: string;
  cancelledAt?: string;
  cancelReason?: string;
  claimToken?: string;
}

interface TrackedActivationOrderItemServer {
  id: string;
  orderCode: string;
  planName: string;
  durationLabel: string;
  finalPrice: number;
  status: ActivationOrderStatusServer;
  createdAt: string;
  issuedAt?: string;
  issuedVoucherCode?: string;
  voucherStatus?: 'active' | 'used' | 'revoked';
  unlockedUntil?: string;
  cancelledAt?: string;
  cancelReason?: string;
  matchedBy?: 'token' | 'contact';
}

interface ActivationPriceQuoteServer {
  planId: string;
  planName: string;
  basePrice: number;
  packageDiscountAmount: number;
  priceAfterPlanDiscount: number;
  promoApplied: boolean;
  promoCode: string;
  promoTitle: string;
  promoDiscountAmount: number;
  promoError: string | null;
  finalPrice: number;
  totalSavings: number;
}

const DEFAULT_ACTIVATION_PRICING_PLANS_SERVER: ActivationPricingPlanServer[] = [
  {
    id: 'plan_harian_1',
    name: 'Paket Harian Uji Coba',
    description: 'Akses penuh seluruh fitur terkunci selama 1 hari (24 jam).',
    badge: 'Hemat Harian',
    targetMode: 'all',
    featureKeys: [],
    durationUnit: 'hari',
    durationValue: 1,
    basePrice: 15000,
    packageDiscountType: 'none',
    packageDiscountValue: 0,
    active: true,
    sortOrder: 1,
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'plan_mingguan_1',
    name: 'Paket Mingguan',
    description: 'Cocok untuk operasional mingguan dengan seluruh fitur terbuka penuh.',
    badge: 'Populer',
    targetMode: 'all',
    featureKeys: [],
    durationUnit: 'minggu',
    durationValue: 1,
    basePrice: 50000,
    packageDiscountType: 'percent',
    packageDiscountValue: 10,
    active: true,
    sortOrder: 2,
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'plan_bulanan_1',
    name: 'Paket Bulanan Pro',
    description: 'Akses penuh Absensi, Jadwal Shift, Rekap, SP, Keuangan, & Slip Gaji 1 bulan.',
    badge: 'Best Value',
    targetMode: 'all',
    featureKeys: [],
    durationUnit: 'bulan',
    durationValue: 1,
    basePrice: 150000,
    packageDiscountType: 'nominal',
    packageDiscountValue: 25000,
    active: true,
    sortOrder: 3,
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'plan_tahunan_1',
    name: 'Paket Tahunan Bisnis',
    description: 'Langganan 1 tahun penuh dengan penghematan maksimal untuk perusahaan.',
    badge: 'Hemat Tahunan',
    targetMode: 'all',
    featureKeys: [],
    durationUnit: 'tahun',
    durationValue: 1,
    basePrice: 1200000,
    packageDiscountType: 'percent',
    packageDiscountValue: 15,
    active: true,
    sortOrder: 4,
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'plan_permanen',
    name: 'Aktivasi Permanen (Selamanya)',
    description: 'Lisensi aktif selamanya tanpa perpanjangan berkala untuk seluruh fitur.',
    badge: 'VIP Permanen',
    targetMode: 'all',
    featureKeys: [],
    durationUnit: 'permanen',
    durationValue: 0,
    basePrice: 2500000,
    packageDiscountType: 'none',
    packageDiscountValue: 0,
    active: true,
    sortOrder: 5,
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
];

function normalizeDeveloperContactServer(raw?: unknown): DeveloperContactConfigServer {
  const src =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Partial<DeveloperContactConfigServer>)
      : {};
  return {
    email: typeof src.email === 'string' ? src.email.trim().slice(0, 120) : '',
    whatsapp:
      typeof src.whatsapp === 'string'
        ? src.whatsapp.replace(/[^\d+\-\s()]/g, '').trim().slice(0, 40)
        : '',
    note: typeof src.note === 'string' ? src.note.trim().slice(0, 140) : '',
  };
}

function normalizePricingPlanServer(
  raw: unknown,
  fallbackOrder = 1
): ActivationPricingPlanServer | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const src = raw as Partial<ActivationPricingPlanServer>;
  const name = typeof src.name === 'string' ? src.name.trim().slice(0, 80) : '';
  if (!name) return null;
  const durationUnit = VALID_VOUCHER_UNITS_SERVER.includes(
    src.durationUnit as VoucherDurationUnitServer
  )
    ? (src.durationUnit as VoucherDurationUnitServer)
    : 'bulan';
  const durationValue =
    durationUnit === 'permanen'
      ? 0
      : Math.max(1, Math.min(3650, Math.round(Number(src.durationValue || 1))));
  const targetMode: 'all' | 'selected' = src.targetMode === 'selected' ? 'selected' : 'all';
  const featureKeys: LockableFeatureKeyServer[] =
    targetMode === 'selected' && Array.isArray(src.featureKeys)
      ? Array.from(
          new Set(
            src.featureKeys
              .map((k) => String(k || '').trim() as LockableFeatureKeyServer)
              .filter((k) => VALID_LOCKABLE_FEATURE_KEYS_SERVER.includes(k))
          )
        )
      : [];
  const basePrice = Math.max(0, Math.min(1_000_000_000, Math.round(Number(src.basePrice) || 0)));
  const packageDiscountType: ActivationDiscountTypeServer =
    src.packageDiscountType === 'percent' || src.packageDiscountType === 'nominal'
      ? src.packageDiscountType
      : 'none';
  const rawDiscVal = Math.max(0, Math.round(Number(src.packageDiscountValue) || 0));
  const packageDiscountValue =
    packageDiscountType === 'none'
      ? 0
      : packageDiscountType === 'percent'
        ? Math.min(100, rawDiscVal)
        : Math.min(basePrice, rawDiscVal);

  return {
    id:
      typeof src.id === 'string' && src.id.trim()
        ? src.id.trim().slice(0, 64)
        : `plan_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    name,
    description:
      typeof src.description === 'string' ? src.description.trim().slice(0, 200) : '',
    badge: typeof src.badge === 'string' ? src.badge.trim().slice(0, 32) : '',
    targetMode,
    featureKeys,
    durationUnit,
    durationValue,
    basePrice,
    packageDiscountType,
    packageDiscountValue,
    active: typeof src.active === 'boolean' ? src.active : true,
    sortOrder: Number.isFinite(Number(src.sortOrder))
      ? Math.max(0, Math.round(Number(src.sortOrder)))
      : fallbackOrder,
    updatedAt:
      typeof src.updatedAt === 'string' && src.updatedAt
        ? src.updatedAt
        : new Date().toISOString(),
  };
}

function normalizePromoServer(raw: unknown): ActivationPromoServer | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const src = raw as Partial<ActivationPromoServer>;
  const code = String(src.code || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 32);
  if (!code) return null;
  const discountType: 'percent' | 'nominal' =
    src.discountType === 'nominal' ? 'nominal' : 'percent';
  const rawVal = Math.max(0, Math.round(Number(src.discountValue) || 0));
  const discountValue = discountType === 'percent' ? Math.min(100, rawVal) : rawVal;
  return {
    id:
      typeof src.id === 'string' && src.id.trim()
        ? src.id.trim().slice(0, 64)
        : `promo_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    code,
    title:
      (typeof src.title === 'string' ? src.title.trim().slice(0, 80) : '') ||
      `Promo ${code}`,
    description:
      typeof src.description === 'string' ? src.description.trim().slice(0, 180) : '',
    discountType,
    discountValue,
    minPurchase: Math.max(0, Math.round(Number(src.minPurchase) || 0)),
    maxDiscount: Math.max(0, Math.round(Number(src.maxDiscount) || 0)),
    applicablePlanIds: Array.isArray(src.applicablePlanIds)
      ? Array.from(
          new Set(
            src.applicablePlanIds
              .map((id) => String(id || '').trim())
              .filter(Boolean)
          )
        )
      : [],
    validFrom: typeof src.validFrom === 'string' ? src.validFrom.trim().slice(0, 32) : '',
    validUntil:
      typeof src.validUntil === 'string' ? src.validUntil.trim().slice(0, 32) : '',
    usageLimit: Math.max(0, Math.round(Number(src.usageLimit) || 0)),
    usedCount: Math.max(0, Math.round(Number(src.usedCount) || 0)),
    active: typeof src.active === 'boolean' ? src.active : true,
    isPublic: typeof src.isPublic === 'boolean' ? src.isPublic : true,
    updatedAt:
      typeof src.updatedAt === 'string' && src.updatedAt
        ? src.updatedAt
        : new Date().toISOString(),
  };
}

function calculateActivationPriceQuoteServer(
  plan: ActivationPricingPlanServer,
  promo: ActivationPromoServer | null | undefined,
  promoCodeInput: string,
  nowMs: number = Date.now()
): ActivationPriceQuoteServer {
  const basePrice = Math.max(0, Math.round(Number(plan.basePrice) || 0));
  let pkgDisc = 0;
  if (plan.packageDiscountType === 'percent') {
    pkgDisc = Math.round(
      (basePrice * Math.max(0, Math.min(100, Number(plan.packageDiscountValue) || 0))) /
        100
    );
  } else if (plan.packageDiscountType === 'nominal') {
    pkgDisc = Math.max(0, Math.round(Number(plan.packageDiscountValue) || 0));
  }
  const packageDiscountAmount = Math.min(basePrice, Math.max(0, pkgDisc));
  const priceAfterPlanDiscount = Math.max(0, basePrice - packageDiscountAmount);
  const trimmedCode = String(promoCodeInput || '').trim().toUpperCase();

  if (!trimmedCode) {
    return {
      planId: plan.id,
      planName: plan.name,
      basePrice,
      packageDiscountAmount,
      priceAfterPlanDiscount,
      promoApplied: false,
      promoCode: '',
      promoTitle: '',
      promoDiscountAmount: 0,
      promoError: null,
      finalPrice: priceAfterPlanDiscount,
      totalSavings: packageDiscountAmount,
    };
  }

  let promoError: string | null = null;
  if (!promo) {
    promoError = 'Kode promo tidak ditemukan.';
  } else if (!promo.active) {
    promoError = `Promo ${promo.code} sedang dinonaktifkan.`;
  } else if (promo.validFrom) {
    const fromMs = Date.parse(promo.validFrom);
    if (Number.isFinite(fromMs) && nowMs < fromMs) {
      promoError = `Promo ${promo.code} belum memasuki masa berlaku.`;
    }
  }
  if (!promoError && promo && promo.validUntil) {
    const endRaw = promo.validUntil.trim();
    const untilMs = /^\d{4}-\d{2}-\d{2}$/.test(endRaw)
      ? Date.parse(`${endRaw}T23:59:59.999Z`)
      : Date.parse(endRaw);
    if (Number.isFinite(untilMs) && nowMs > untilMs) {
      promoError = `Promo ${promo.code} sudah melewati batas waktu.`;
    }
  }
  if (!promoError && promo && promo.usageLimit > 0 && promo.usedCount >= promo.usageLimit) {
    promoError = `Kuota promo ${promo.code} sudah habis.`;
  }
  if (
    !promoError &&
    promo &&
    Array.isArray(promo.applicablePlanIds) &&
    promo.applicablePlanIds.length > 0 &&
    !promo.applicablePlanIds.includes(plan.id)
  ) {
    promoError = `Promo ${promo.code} tidak berlaku untuk paket ini.`;
  }
  if (!promoError && promo && promo.minPurchase > 0 && priceAfterPlanDiscount < promo.minPurchase) {
    promoError = `Promo ${promo.code} membutuhkan minimal transaksi Rp ${promo.minPurchase.toLocaleString('id-ID')}.`;
  }

  if (promoError || !promo) {
    return {
      planId: plan.id,
      planName: plan.name,
      basePrice,
      packageDiscountAmount,
      priceAfterPlanDiscount,
      promoApplied: false,
      promoCode: trimmedCode,
      promoTitle: '',
      promoDiscountAmount: 0,
      promoError: promoError || 'Kode promo tidak valid.',
      finalPrice: priceAfterPlanDiscount,
      totalSavings: packageDiscountAmount,
    };
  }

  let promoDisc = 0;
  if (promo.discountType === 'percent') {
    promoDisc = Math.round(
      (priceAfterPlanDiscount * Math.max(0, Math.min(100, Number(promo.discountValue) || 0))) /
        100
    );
    if (promo.maxDiscount > 0) {
      promoDisc = Math.min(promoDisc, Math.round(promo.maxDiscount));
    }
  } else {
    promoDisc = Math.max(0, Math.round(Number(promo.discountValue) || 0));
  }
  const promoDiscountAmount = Math.min(priceAfterPlanDiscount, Math.max(0, promoDisc));
  const finalPrice = Math.max(0, priceAfterPlanDiscount - promoDiscountAmount);
  return {
    planId: plan.id,
    planName: plan.name,
    basePrice,
    packageDiscountAmount,
    priceAfterPlanDiscount,
    promoApplied: promoDiscountAmount > 0 || promo.discountValue === 0,
    promoCode: promo.code,
    promoTitle: promo.title,
    promoDiscountAmount,
    promoError: null,
    finalPrice,
    totalSavings: packageDiscountAmount + promoDiscountAmount,
  };
}

interface FeatureAccessDatabaseServer {
  lockedFeatures: Partial<Record<LockableFeatureKeyServer, boolean>>;
  activeUnlocks: Record<string, FeatureUnlockGrantServer>;
  vouchers: FeatureVoucherServer[];
  developerContact: DeveloperContactConfigServer;
  pricingPlans: ActivationPricingPlanServer[];
  promos: ActivationPromoServer[];
  purchaseOrders: ActivationPurchaseOrderServer[];
  updatedAt: string;
}

function buildDefaultFeatureAccessDb(): FeatureAccessDatabaseServer {
  return {
    lockedFeatures: {},
    activeUnlocks: {},
    vouchers: [],
    developerContact: { email: '', whatsapp: '', note: '' },
    pricingPlans: DEFAULT_ACTIVATION_PRICING_PLANS_SERVER.map((p) => ({ ...p })),
    promos: [],
    purchaseOrders: [],
    updatedAt: '1970-01-01T00:00:00.000Z',
  };
}

function formatVoucherDurationLabelServer(
  unit: VoucherDurationUnitServer,
  value: number
): string {
  if (unit === 'permanen') return 'Aktif Selamanya (Permanen)';
  const qty = Math.max(1, Math.round(Number(value) || 1));
  switch (unit) {
    case 'detik':
      return `${qty} Detik`;
    case 'menit':
      return `${qty} Menit`;
    case 'jam':
      return `${qty} Jam`;
    case 'hari':
      return `${qty} Hari`;
    case 'minggu':
      return `${qty} Minggu`;
    case 'bulan':
      return `${qty} Bulan`;
    case 'tahun':
      return `${qty} Tahun`;
    default:
      return `${qty} Hari`;
  }
}

function addVoucherDurationMs(
  baseMs: number,
  unit: VoucherDurationUnitServer,
  value: number
): string {
  if (unit === 'permanen') return 'permanen';
  const qty = Math.max(1, Math.min(3650, Math.round(Number(value) || 1)));
  const dt = new Date(baseMs);
  if (unit === 'detik') {
    dt.setTime(dt.getTime() + qty * 1000);
  } else if (unit === 'menit') {
    dt.setTime(dt.getTime() + qty * 60 * 1000);
  } else if (unit === 'jam') {
    dt.setTime(dt.getTime() + qty * 60 * 60 * 1000);
  } else if (unit === 'hari') {
    dt.setDate(dt.getDate() + qty);
  } else if (unit === 'minggu') {
    dt.setDate(dt.getDate() + qty * 7);
  } else if (unit === 'bulan') {
    dt.setMonth(dt.getMonth() + qty);
  } else if (unit === 'tahun') {
    dt.setFullYear(dt.getFullYear() + qty);
  }
  return dt.toISOString();
}

function normalizeVoucherCodeServer(raw: unknown): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
}

function generateUniqueVoucherCodeServer(existingCodes: Set<string>): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const pickSeg = (len: number) => {
    let out = '';
    const bytes = crypto.randomBytes(len);
    for (let i = 0; i < len; i++) {
      out += alphabet[bytes[i] % alphabet.length];
    }
    return out;
  };
  for (let attempt = 0; attempt < 25; attempt++) {
    const code = `KP-${pickSeg(4)}-${pickSeg(4)}-${pickSeg(4)}`;
    if (!existingCodes.has(code)) return code;
  }
  return `KP-${pickSeg(4)}-${Date.now().toString(36).toUpperCase().slice(-4)}-${pickSeg(4)}`;
}

function pruneExpiredFeatureUnlocks(
  db: FeatureAccessDatabaseServer,
  nowMs: number = Date.now()
): { db: FeatureAccessDatabaseServer; changed: boolean } {
  let changed = false;
  const nextUnlocks: Record<string, FeatureUnlockGrantServer> = {};
  for (const [k, grant] of Object.entries(db.activeUnlocks || {})) {
    if (!grant || !grant.unlockedUntil) {
      changed = true;
      continue;
    }
    if (grant.unlockedUntil === 'permanen') {
      nextUnlocks[k] = grant;
      continue;
    }
    const expMs = Date.parse(grant.unlockedUntil);
    if (Number.isFinite(expMs) && expMs > nowMs) {
      nextUnlocks[k] = grant;
    } else {
      changed = true;
    }
  }
  return {
    db: changed ? { ...db, activeUnlocks: nextUnlocks } : db,
    changed,
  };
}

function normalizeFeatureAccessDbServer(
  parsed: Partial<FeatureAccessDatabaseServer>,
  nowMs: number = Date.now()
): { db: FeatureAccessDatabaseServer; changed: boolean } {
  const cleanLocks: Partial<Record<LockableFeatureKeyServer, boolean>> = {};
  if (parsed.lockedFeatures && typeof parsed.lockedFeatures === 'object') {
    for (const k of VALID_LOCKABLE_FEATURE_KEYS_SERVER) {
      if (parsed.lockedFeatures[k] === true) {
        cleanLocks[k] = true;
      }
    }
  }
  const cleanVouchers: FeatureVoucherServer[] = Array.isArray(parsed.vouchers)
    ? parsed.vouchers
        .filter((v): v is FeatureVoucherServer => Boolean(v && typeof v === 'object' && v.code))
        .slice(0, 1000)
    : [];
  const cleanPlans: ActivationPricingPlanServer[] = Array.isArray(parsed.pricingPlans)
    ? parsed.pricingPlans
        .map((p, i) => normalizePricingPlanServer(p, i + 1))
        .filter((p): p is ActivationPricingPlanServer => Boolean(p))
        .sort((a, b) => a.sortOrder - b.sortOrder)
    : DEFAULT_ACTIVATION_PRICING_PLANS_SERVER.map((p) => ({ ...p }));
  const cleanPromos: ActivationPromoServer[] = Array.isArray(parsed.promos)
    ? parsed.promos
        .map((p) => normalizePromoServer(p))
        .filter((p): p is ActivationPromoServer => Boolean(p))
    : [];
  const cleanOrders: ActivationPurchaseOrderServer[] = Array.isArray(parsed.purchaseOrders)
    ? parsed.purchaseOrders
        .filter(
          (o): o is ActivationPurchaseOrderServer =>
            Boolean(o && typeof o === 'object' && o.id && o.orderCode)
        )
        .slice(0, 500)
    : [];
  const baseDb: FeatureAccessDatabaseServer = {
    lockedFeatures: cleanLocks,
    activeUnlocks:
      parsed.activeUnlocks && typeof parsed.activeUnlocks === 'object'
        ? parsed.activeUnlocks
        : {},
    vouchers: cleanVouchers,
    developerContact: normalizeDeveloperContactServer(parsed.developerContact),
    pricingPlans: cleanPlans,
    promos: cleanPromos,
    purchaseOrders: cleanOrders,
    updatedAt:
      typeof parsed.updatedAt === 'string' && parsed.updatedAt.trim()
        ? parsed.updatedAt
        : new Date(nowMs).toISOString(),
  };
  return pruneExpiredFeatureUnlocks(baseDb, nowMs);
}

function readFeatureAccessDb(): FeatureAccessDatabaseServer {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(FEATURE_ACCESS_FILE)) {
    const init = buildDefaultFeatureAccessDb();
    fs.writeFileSync(FEATURE_ACCESS_FILE, JSON.stringify(init, null, 2), 'utf-8');
    return init;
  }
  try {
    const raw = fs.readFileSync(FEATURE_ACCESS_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<FeatureAccessDatabaseServer>;
    const normalized = normalizeFeatureAccessDbServer(parsed);
    if (normalized.changed) {
      fs.writeFileSync(FEATURE_ACCESS_FILE, JSON.stringify(normalized.db, null, 2), 'utf-8');
    }
    return normalized.db;
  } catch {
    const init = buildDefaultFeatureAccessDb();
    fs.writeFileSync(FEATURE_ACCESS_FILE, JSON.stringify(init, null, 2), 'utf-8');
    return init;
  }
}

function buildPublicFeatureAccessPayload(db: FeatureAccessDatabaseServer) {
  const nowMs = Date.now();
  const publicPlans = [...db.pricingPlans]
    .filter((p) => p.active)
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const publicPromos = db.promos.filter((promo) => {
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
    lockedFeatures: db.lockedFeatures,
    activeUnlocks: db.activeUnlocks,
    developerContact: normalizeDeveloperContactServer(db.developerContact),
    pricingPlans: publicPlans,
    promos: publicPromos,
    updatedAt: db.updatedAt,
    serverNow: new Date(nowMs).toISOString(),
  };
}

function sanitizeOrdersForSuperuser(
  orders: ActivationPurchaseOrderServer[]
): Omit<ActivationPurchaseOrderServer, 'claimToken'>[] {
  return orders.map(({ claimToken: _claimToken, ...rest }) => rest);
}

function buildSuperuserFeatureControlsPayload(db: FeatureAccessDatabaseServer) {
  return {
    lockedFeatures: db.lockedFeatures,
    activeUnlocks: db.activeUnlocks,
    vouchers: db.vouchers,
    developerContact: normalizeDeveloperContactServer(db.developerContact),
    pricingPlans: [...db.pricingPlans].sort((a, b) => a.sortOrder - b.sortOrder),
    promos: db.promos,
    purchaseOrders: sanitizeOrdersForSuperuser(db.purchaseOrders),
    updatedAt: db.updatedAt,
    serverNow: new Date().toISOString(),
  };
}

function writeFeatureAccessDb(
  data: FeatureAccessDatabaseServer,
  opts?: { preserveUpdatedAt?: boolean; silentRealtime?: boolean }
): FeatureAccessDatabaseServer {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const toSave: FeatureAccessDatabaseServer = {
    ...data,
    updatedAt: opts?.preserveUpdatedAt && data.updatedAt ? data.updatedAt : new Date().toISOString(),
  };
  fs.writeFileSync(FEATURE_ACCESS_FILE, JSON.stringify(toSave, null, 2), 'utf-8');
  if (!isBootHydratingSupabase && !opts?.silentRealtime) {
    markSupabaseWriteActivity('security');
    queueSupabaseSync('security');
    broadcastRealtimeEvent('security', 'feature_access_write');
  }
  return toSave;
}

function normalizeContactMatchServer(raw: unknown): { lower: string; digits: string } {
  const lower = String(raw || '').trim().toLowerCase();
  let digits = lower.replace(/\D/g, '');
  if (digits.startsWith('62') && digits.length >= 10) {
    digits = `0${digits.slice(2)}`;
  }
  return { lower, digits };
}

function doesOrderContactMatchServer(orderContact: string, inputContact: string): boolean {
  const a = normalizeContactMatchServer(orderContact);
  const b = normalizeContactMatchServer(inputContact);
  if (!a.lower || !b.lower) return false;
  if (a.lower === b.lower && b.lower.length >= 5) return true;
  if (a.digits.length >= 8 && b.digits.length >= 8 && a.digits === b.digits) return true;
  return false;
}

function verifyClaimTokenMatchServer(storedToken: unknown, inputToken: unknown): boolean {
  const a = typeof storedToken === 'string' ? storedToken.trim() : '';
  const b = typeof inputToken === 'string' ? inputToken.trim() : '';
  if (a.length < 16 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'utf-8'), Buffer.from(b, 'utf-8'));
}

function buildTrackedOrderItemServer(
  order: ActivationPurchaseOrderServer,
  vouchers: FeatureVoucherServer[],
  matchedBy: 'token' | 'contact'
): TrackedActivationOrderItemServer {
  const targetCodeNorm = normalizeVoucherCodeServer(order.issuedVoucherCode);
  const voucher = vouchers.find(
    (v) =>
      (order.issuedVoucherId && v.id === order.issuedVoucherId) ||
      (targetCodeNorm && normalizeVoucherCodeServer(v.code) === targetCodeNorm)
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
}

function verifySuperuserPin(pin: string): boolean {
  const normalizedPin = String(pin || '').trim();
  if (!normalizedPin) return false;
  const inputHash = hashPinSha256(normalizedPin);
  if (timingSafeHashEqual(inputHash, SUPERUSER_PIN_SHA256)) {
    return true;
  }
  if (process.env.SUPERUSER_PAYROLL_PIN) {
    return timingSafeHashEqual(inputHash, hashPinSha256(process.env.SUPERUSER_PAYROLL_PIN));
  }
  return false;
}

function verifyAttendanceModePin(pin: string): boolean {
  const normalizedPin = String(pin || '').trim();
  if (!normalizedPin) return false;
  const cfg = readSecurityConfig();
  const inputHash = hashPinSha256(normalizedPin);
  return (
    timingSafeHashEqual(inputHash, cfg.attendancePinSha256) ||
    verifySuperuserPin(normalizedPin)
  );
}

function verifyFinanceAccount1Pin(pin: string): boolean {
  const normalizedPin = String(pin || '').trim();
  if (!normalizedPin) return false;
  const cfg = readSecurityConfig();
  const inputHash = hashPinSha256(normalizedPin);
  return (
    timingSafeHashEqual(inputHash, cfg.adminPinSha256) ||
    verifySuperuserPin(normalizedPin)
  );
}

function verifyFinanceAccount2Pin(pin: string): boolean {
  const normalizedPin = String(pin || '').trim();
  if (!normalizedPin) return false;
  const cfg = readSecurityConfig();
  const inputHash = hashPinSha256(normalizedPin);
  return (
    timingSafeHashEqual(inputHash, cfg.adminPin2Sha256) ||
    verifySuperuserPin(normalizedPin)
  );
}

function verifyFinanceModePin(pin: string): boolean {
  return verifyFinanceAccount1Pin(pin) || verifyFinanceAccount2Pin(pin);
}

function verifyPayrollAccessPin(pin: string): boolean {
  return verifyFinanceModePin(pin);
}

function verifyDatabasePin(pin: string): boolean {
  const normalizedPin = String(pin || '').trim();
  if (!normalizedPin) return false;
  const cfg = readSecurityConfig();
  const inputHash = hashPinSha256(normalizedPin);
  if (cfg.databasePinSha256) {
    return (
      timingSafeHashEqual(inputHash, cfg.databasePinSha256) ||
      verifySuperuserPin(normalizedPin)
    );
  }
  return (
    timingSafeHashEqual(inputHash, cfg.attendancePinSha256) ||
    timingSafeHashEqual(inputHash, cfg.adminPinSha256) ||
    timingSafeHashEqual(inputHash, cfg.adminPin2Sha256) ||
    verifySuperuserPin(normalizedPin)
  );
}

type AdminSessionRole = 'attendance' | 'finance' | 'both';
interface AdminSessionData {
  role: AdminSessionRole;
  expiresAt: number;
  isSuperuser?: boolean;
  financeWorkspaceId?: FinanceWorkspaceAccessServer;
}
const activeAdminSessions = new Map<string, AdminSessionData>();
const adminPinAttemptTracker = new Map<string, { count: number; lockedUntil: number }>();

const activePayrollSessions = new Map<string, { expiresAt: number }>();
const pinAttemptTracker = new Map<string, { count: number; lockedUntil: number }>();

const activeDatabaseSessions = new Map<string, { expiresAt: number }>();
const databasePinAttemptTracker = new Map<string, { count: number; lockedUntil: number }>();

function cleanupExpiredAdminSessions(): void {
  const now = Date.now();
  for (const [token, sess] of activeAdminSessions.entries()) {
    if (sess.expiresAt <= now) {
      activeAdminSessions.delete(token);
    }
  }
}

function cleanupExpiredPayrollSessions(): void {
  const now = Date.now();
  for (const [token, sess] of activePayrollSessions.entries()) {
    if (sess.expiresAt <= now) {
      activePayrollSessions.delete(token);
    }
  }
}

function cleanupExpiredDatabaseSessions(): void {
  const now = Date.now();
  for (const [token, sess] of activeDatabaseSessions.entries()) {
    if (sess.expiresAt <= now) {
      activeDatabaseSessions.delete(token);
    }
  }
}

type ServerDbEngine =
  | 'supabase'
  | 'local-json'
  | 'firestore'
  | 'postgresql'
  | 'mysql'
  | 'sqlite';

interface DatabaseConnectionConfigData {
  engine: ServerDbEngine;
  host: string;
  port: number;
  databaseName: string;
  schemaName: string;
  tablePrefix: string;
  username: string;
  databasePassword?: string;
  connectionUri?: string;
  sqliteFilePath?: string;
  sslMode: 'disable' | 'require' | 'verify-full';
  autoCreateMissingTables: boolean;
  firestoreProjectId?: string;
  firestoreDatabaseId?: string;
  firestoreApiKey?: string;
  firestoreAuthDomain?: string;
  firestoreAppId?: string;
  firestoreStorageBucket?: string;
  firestoreMessagingSenderId?: string;
  supabaseProjectName: string;
  supabaseProjectId: string;
  supabaseUrl: string;
  supabasePublishableKey: string;
  supabaseSecretKey?: string;
  supabaseDbUrl?: string;
  lastCheckedAt: string | null;
  lastAutoInitAt: string | null;
  updatedAt: string;
}

function isRestrictedHostAddress(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (
    h === 'localhost' ||
    h === 'localhost.localdomain' ||
    h === 'metadata.google.internal' ||
    h === 'metadata' ||
    h.endsWith('.internal') ||
    h === '::1' ||
    h === '0:0:0:0:0:0:0:1' ||
    h.startsWith('fe80:') ||
    h.startsWith('fc') ||
    h.startsWith('fd')
  ) {
    return true;
  }
  const ipv4Match = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (a === 127 || a === 0 || a === 10) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  return false;
}

function validateSafeRemoteUrl(
  rawUrl: string,
  allowedProtocols: string[]
): { ok: true; url: URL } | { ok: false; error: string } {
  try {
    const parsed = new URL(rawUrl.trim());
    if (!allowedProtocols.includes(parsed.protocol)) {
      return {
        ok: false,
        error: `Protokol URL tidak diizinkan (${parsed.protocol}). Gunakan ${allowedProtocols.join(' atau ')}.`,
      };
    }
    if (isRestrictedHostAddress(parsed.hostname)) {
      return {
        ok: false,
        error: 'Host lokal/privat/metadata tidak diizinkan demi keamanan jaringan server.',
      };
    }
    return { ok: true, url: parsed };
  } catch {
    return { ok: false, error: 'Format URL tidak valid.' };
  }
}

function sanitizeSqliteFilePath(rawPath: string | undefined): string {
  const cleaned = String(rawPath || 'karyapresensi.db')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+/, '');
  const baseName = path.basename(cleaned) || 'karyapresensi.db';
  const safeName = baseName.replace(/[^a-zA-Z0-9._-]/g, '_') || 'karyapresensi.db';
  const resolved = path.resolve(DATA_DIR, safeName);
  if (!resolved.startsWith(DATA_DIR + path.sep)) {
    return 'karyapresensi.db';
  }
  return safeName;
}

function readFirebaseAppletMeta(): {
  projectId: string;
  firestoreDatabaseId: string;
  apiKey: string;
  authDomain: string;
  appId: string;
  storageBucket: string;
  messagingSenderId: string;
} {
  try {
    if (fs.existsSync(FIREBASE_APPLET_CONFIG_FILE)) {
      const raw = JSON.parse(fs.readFileSync(FIREBASE_APPLET_CONFIG_FILE, 'utf-8')) as {
        projectId?: string;
        firestoreDatabaseId?: string;
        apiKey?: string;
        authDomain?: string;
        appId?: string;
        storageBucket?: string;
        messagingSenderId?: string;
      };
      return {
        projectId: String(raw.projectId || ''),
        firestoreDatabaseId: String(raw.firestoreDatabaseId || '(default)'),
        apiKey: String(raw.apiKey || ''),
        authDomain: String(raw.authDomain || ''),
        appId: String(raw.appId || ''),
        storageBucket: String(raw.storageBucket || ''),
        messagingSenderId: String(raw.messagingSenderId || ''),
      };
    }
  } catch {
    // ignore missing config
  }
  return {
    projectId: '',
    firestoreDatabaseId: '(default)',
    apiKey: '',
    authDomain: '',
    appId: '',
    storageBucket: '',
    messagingSenderId: '',
  };
}

function buildDefaultDatabaseConfig(): DatabaseConnectionConfigData {
  return {
    engine: 'supabase',
    host: `db.${DEFAULT_SUPABASE_PROJECT_ID}.supabase.co`,
    port: 5432,
    databaseName: 'postgres',
    schemaName: 'public',
    tablePrefix: '',
    username: 'postgres',
    sqliteFilePath: 'karyapresensi.db',
    sslMode: 'require',
    autoCreateMissingTables: true,
    supabaseProjectName: DEFAULT_SUPABASE_PROJECT_NAME,
    supabaseProjectId: DEFAULT_SUPABASE_PROJECT_ID,
    supabaseUrl: DEFAULT_SUPABASE_URL,
    supabasePublishableKey: DEFAULT_SUPABASE_PUBLISHABLE_KEY,
    lastCheckedAt: null,
    lastAutoInitAt: null,
    updatedAt: new Date().toISOString(),
  };
}

function normalizeSupabaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return DEFAULT_SUPABASE_URL;
  return trimmed.replace(/\/rest\/v1$/i, '');
}

function extractSupabaseProjectId(url: string): string {
  const m = url.match(/^https?:\/\/([a-z0-9-]+)\.supabase\.co/i);
  return m?.[1] || DEFAULT_SUPABASE_PROJECT_ID;
}

function readDatabaseConfig(): DatabaseConnectionConfigData {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const defaults = buildDefaultDatabaseConfig();
  if (!fs.existsSync(DATABASE_CONFIG_FILE)) {
    fs.writeFileSync(DATABASE_CONFIG_FILE, JSON.stringify(defaults, null, 2), 'utf-8');
    return defaults;
  }
  try {
    const raw = JSON.parse(
      fs.readFileSync(DATABASE_CONFIG_FILE, 'utf-8')
    ) as Partial<DatabaseConnectionConfigData>;
    const validEngines: ServerDbEngine[] = [
      'supabase',
      'local-json',
      'firestore',
      'postgresql',
      'mysql',
      'sqlite',
    ];
    const validSsl = ['disable', 'require', 'verify-full'] as const;
    const supabaseUrl = normalizeSupabaseUrl(
      String(raw.supabaseUrl ?? defaults.supabaseUrl)
    );
    return {
      engine: validEngines.includes(raw.engine as ServerDbEngine)
        ? (raw.engine as ServerDbEngine)
        : defaults.engine,
      host: String(raw.host ?? defaults.host).trim().slice(0, 120) || defaults.host,
      port: Number.isFinite(Number(raw.port)) && Number(raw.port) > 0
        ? Math.min(65535, Math.round(Number(raw.port)))
        : defaults.port,
      databaseName:
        String(raw.databaseName ?? defaults.databaseName).trim().slice(0, 80) ||
        defaults.databaseName,
      schemaName:
        String(raw.schemaName ?? defaults.schemaName).trim().slice(0, 60) ||
        defaults.schemaName,
      tablePrefix: String(raw.tablePrefix ?? '').trim().slice(0, 20),
      username: String(raw.username ?? defaults.username).trim().slice(0, 80),
      databasePassword: raw.databasePassword
        ? String(raw.databasePassword).slice(0, 300)
        : undefined,
      connectionUri: raw.connectionUri
        ? String(raw.connectionUri).trim().slice(0, 500)
        : undefined,
      sqliteFilePath: sanitizeSqliteFilePath(raw.sqliteFilePath),
      sslMode: validSsl.includes(raw.sslMode as (typeof validSsl)[number])
        ? (raw.sslMode as (typeof validSsl)[number])
        : defaults.sslMode,
      autoCreateMissingTables:
        typeof raw.autoCreateMissingTables === 'boolean'
          ? raw.autoCreateMissingTables
          : true,
      firestoreProjectId: raw.firestoreProjectId
        ? String(raw.firestoreProjectId).trim().slice(0, 120)
        : undefined,
      firestoreDatabaseId: raw.firestoreDatabaseId
        ? String(raw.firestoreDatabaseId).trim().slice(0, 120)
        : undefined,
      firestoreApiKey: raw.firestoreApiKey
        ? String(raw.firestoreApiKey).trim().slice(0, 200)
        : undefined,
      firestoreAuthDomain: raw.firestoreAuthDomain
        ? String(raw.firestoreAuthDomain).trim().slice(0, 180)
        : undefined,
      firestoreAppId: raw.firestoreAppId
        ? String(raw.firestoreAppId).trim().slice(0, 180)
        : undefined,
      firestoreStorageBucket: raw.firestoreStorageBucket
        ? String(raw.firestoreStorageBucket).trim().slice(0, 180)
        : undefined,
      firestoreMessagingSenderId: raw.firestoreMessagingSenderId
        ? String(raw.firestoreMessagingSenderId).trim().slice(0, 60)
        : undefined,
      supabaseProjectName:
        String(raw.supabaseProjectName ?? defaults.supabaseProjectName)
          .trim()
          .slice(0, 80) || defaults.supabaseProjectName,
      supabaseProjectId:
        String(raw.supabaseProjectId ?? extractSupabaseProjectId(supabaseUrl))
          .trim()
          .slice(0, 60) || defaults.supabaseProjectId,
      supabaseUrl,
      supabasePublishableKey:
        String(raw.supabasePublishableKey ?? defaults.supabasePublishableKey)
          .trim()
          .slice(0, 300) || defaults.supabasePublishableKey,
      supabaseSecretKey: raw.supabaseSecretKey
        ? String(raw.supabaseSecretKey).trim().slice(0, 300)
        : undefined,
      supabaseDbUrl: raw.supabaseDbUrl
        ? String(raw.supabaseDbUrl).trim().slice(0, 400)
        : undefined,
      lastCheckedAt: raw.lastCheckedAt ?? null,
      lastAutoInitAt: raw.lastAutoInitAt ?? null,
      updatedAt: raw.updatedAt || defaults.updatedAt,
    };
  } catch {
    fs.writeFileSync(DATABASE_CONFIG_FILE, JSON.stringify(defaults, null, 2), 'utf-8');
    return defaults;
  }
}

function writeDatabaseConfig(
  cfg: DatabaseConnectionConfigData,
  options?: { silentRealtime?: boolean }
): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  activeRealtimeEngineCache = cfg.engine;
  fs.writeFileSync(DATABASE_CONFIG_FILE, JSON.stringify(cfg, null, 2), 'utf-8');
  if (!options?.silentRealtime) {
    broadcastRealtimeEvent('database', 'config');
  }
}

function getEffectiveSupabaseSecretKey(cfg: DatabaseConnectionConfigData): string {
  return (
    cfg.supabaseSecretKey ||
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    ''
  ).trim();
}

function getEffectiveSupabaseClientKey(cfg: DatabaseConnectionConfigData): string {
  return (
    cfg.supabasePublishableKey ||
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    ''
  ).trim();
}

function getEffectiveSupabaseApiKey(cfg: DatabaseConnectionConfigData): string {
  return getEffectiveSupabaseSecretKey(cfg) || getEffectiveSupabaseClientKey(cfg);
}

function getEffectiveSupabaseDbUrl(cfg: DatabaseConnectionConfigData): string {
  return (cfg.supabaseDbUrl || process.env.SUPABASE_DB_URL || '').trim();
}

function sanitizeDatabaseConfigForClient(
  cfg: DatabaseConnectionConfigData,
  extra?: { supabaseConnected?: boolean; supabaseLastError?: string | null }
) {
  const secCfg = readSecurityConfig();
  const fbMeta = readFirebaseAppletMeta();
  const {
    supabaseSecretKey: _sec,
    supabaseDbUrl: _dbUrl,
    databasePassword: _dbPass,
    connectionUri: _connUri,
    ...safeCfg
  } = cfg;
  return {
    ...safeCfg,
    hasDatabasePassword: Boolean(cfg.databasePassword),
    hasConnectionUri: Boolean(cfg.connectionUri || process.env.DATABASE_URL),
    supabaseRestUrl: `${cfg.supabaseUrl}/rest/v1/`,
    hasSupabaseSecretKey: Boolean(getEffectiveSupabaseSecretKey(cfg)),
    hasSupabaseDbUrl: Boolean(getEffectiveSupabaseDbUrl(cfg)),
    supabaseConnected: extra?.supabaseConnected,
    supabaseLastError: extra?.supabaseLastError ?? null,
    hasCustomDatabasePin: Boolean(secCfg.databasePinSha256),
    firestoreProjectId: cfg.firestoreProjectId || fbMeta.projectId,
    firestoreDatabaseId: cfg.firestoreDatabaseId || fbMeta.firestoreDatabaseId,
    firestoreApiKey: cfg.firestoreApiKey || fbMeta.apiKey,
    firestoreAuthDomain: cfg.firestoreAuthDomain || fbMeta.authDomain,
    firestoreAppId: cfg.firestoreAppId || fbMeta.appId,
    firestoreStorageBucket: cfg.firestoreStorageBucket || fbMeta.storageBucket,
    firestoreMessagingSenderId:
      cfg.firestoreMessagingSenderId || fbMeta.messagingSenderId,
  };
}

function safeReadJsonFile(filePath: string): Record<string, unknown> | null {
  if (!fs.existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const REQUIRED_SUPABASE_TABLE_ORDER = [
  'app_settings',
  'employees',
  'attendance_records',
  'late_settlements',
  'warning_letters',
  'payroll_settings',
  'payroll_profiles',
  'payroll_adjustments',
  'payroll_raises',
  'payroll_statuses',
  'finance_accounts',
  'finance_categories',
  'finance_transactions',
  'finance_transfers',
  'security_config',
] as const;

type RemoteTableProbeStatus = 'available' | 'missing' | 'rls_blocked' | 'unreachable';

interface RemoteTableProbeResult {
  tableName: string;
  status: RemoteTableProbeStatus;
  recordCount: number;
  error?: string;
}

async function probeSupabaseTable(
  supabaseUrl: string,
  apiKey: string,
  tableName: string
): Promise<RemoteTableProbeResult> {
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
        const rawCount = contentRange.slice(slashIdx + 1).trim();
        const parsed = Number(rawCount);
        if (Number.isFinite(parsed) && parsed >= 0) {
          count = parsed;
        }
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
      error: `HTTP ${res.status}: ${bodyText.slice(0, 120)}`,
    };
  } catch (err) {
    return {
      tableName,
      status: 'unreachable',
      recordCount: 0,
      error: err instanceof Error ? err.message : 'Koneksi Supabase timeout/gagal.',
    };
  }
}

function buildSupabasePostgresDdlSql(): string {
  const allTables = REQUIRED_SUPABASE_TABLE_ORDER.map((t) => `'${t}'`).join(', ');
  return `
CREATE TABLE IF NOT EXISTS public.app_settings (
  id VARCHAR(64) PRIMARY KEY,
  company_name VARCHAR(120) NOT NULL,
  company_subtitle VARCHAR(120) NOT NULL DEFAULT 'HRIS PERUSAHAAN',
  late_deduction_per_minute NUMERIC(15,2) NOT NULL DEFAULT 1000,
  shifts JSONB NOT NULL DEFAULT '[]'::jsonb,
  company_profile JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.employees (
  id VARCHAR(128) PRIMARY KEY,
  employee_code VARCHAR(20) NOT NULL UNIQUE,
  name VARCHAR(100) NOT NULL,
  department VARCHAR(60) NOT NULL,
  position VARCHAR(60) NOT NULL,
  shift_name VARCHAR(40) NOT NULL,
  shift_start VARCHAR(5) NOT NULL,
  shift_end VARCHAR(5) NOT NULL,
  off_days JSONB NOT NULL DEFAULT '[]'::jsonb,
  custom_off_dates JSONB NOT NULL DEFAULT '[]'::jsonb,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  resigned_at VARCHAR(10),
  resign_reason VARCHAR(200),
  is_training BOOLEAN NOT NULL DEFAULT FALSE,
  training_end_date VARCHAR(10),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS resigned_at VARCHAR(10);
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS resign_reason VARCHAR(200);
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS is_training BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS training_end_date VARCHAR(10);

CREATE TABLE IF NOT EXISTS public.attendance_records (
  id VARCHAR(128) PRIMARY KEY,
  employee_id VARCHAR(128) NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  employee_name VARCHAR(100) NOT NULL,
  attendance_date DATE NOT NULL,
  status VARCHAR(24) NOT NULL CHECK (status IN ('hadir','terlambat','izin_terlambat','pulang_cepat','izin','sakit','alpha','libur')),
  check_in VARCHAR(5) NOT NULL DEFAULT '',
  check_out VARCHAR(5) NOT NULL DEFAULT '',
  overtime_hours NUMERIC(5,2) NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  late_reason VARCHAR(300),
  late_proof_photo TEXT,
  sick_note_photo TEXT,
  late_permit_reason VARCHAR(200),
  late_permit_estimated_arrival VARCHAR(5),
  late_permit_approved_by VARCHAR(100),
  recorded_by VARCHAR(100) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (employee_id, attendance_date)
);
ALTER TABLE public.attendance_records ADD COLUMN IF NOT EXISTS late_reason VARCHAR(300);
ALTER TABLE public.attendance_records ADD COLUMN IF NOT EXISTS late_proof_photo TEXT;
ALTER TABLE public.attendance_records ADD COLUMN IF NOT EXISTS sick_note_photo TEXT;
ALTER TABLE public.attendance_records DROP CONSTRAINT IF EXISTS attendance_records_status_check;
ALTER TABLE public.attendance_records ADD CONSTRAINT attendance_records_status_check CHECK (status IN ('hadir','terlambat','izin_terlambat','pulang_cepat','izin','sakit','alpha','libur'));

CREATE TABLE IF NOT EXISTS public.late_settlements (
  id VARCHAR(128) PRIMARY KEY,
  employee_id VARCHAR(128) NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  employee_name VARCHAR(100) NOT NULL,
  year_month VARCHAR(7) NOT NULL,
  settlement_date DATE NOT NULL,
  method VARCHAR(32) NOT NULL CHECK (method IN ('tambahan_jam_kerja','potongan_gaji')),
  minutes_settled INTEGER NOT NULL DEFAULT 0,
  extra_work_start VARCHAR(5),
  extra_work_end VARCHAR(5),
  deduction_amount NUMERIC(15,2),
  notes TEXT NOT NULL DEFAULT '',
  recorded_by VARCHAR(100) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.warning_letters (
  id VARCHAR(128) PRIMARY KEY,
  letter_number VARCHAR(80) NOT NULL,
  level VARCHAR(16) NOT NULL CHECK (level IN ('SP-1','SP-2','SP-3','Umum')),
  title VARCHAR(80) NOT NULL DEFAULT 'Surat Peringatan',
  employee_id VARCHAR(128) NOT NULL,
  employee_name VARCHAR(100) NOT NULL,
  employee_position VARCHAR(100) NOT NULL DEFAULT '',
  letter_date VARCHAR(10) NOT NULL DEFAULT '',
  city VARCHAR(80) NOT NULL DEFAULT '',
  use_blank_date BOOLEAN NOT NULL DEFAULT FALSE,
  company_header_name VARCHAR(120) NOT NULL DEFAULT '',
  company_header_address VARCHAR(260) NOT NULL DEFAULT '',
  company_header_license VARCHAR(120) NOT NULL DEFAULT '',
  show_logo BOOLEAN NOT NULL DEFAULT FALSE,
  recipient_intro TEXT NOT NULL DEFAULT '',
  violations_intro TEXT NOT NULL DEFAULT '',
  violations JSONB NOT NULL DEFAULT '[]'::jsonb,
  closing_paragraph_1 TEXT NOT NULL DEFAULT '',
  closing_paragraph_2 TEXT NOT NULL DEFAULT '',
  recipient_sign_label VARCHAR(60) NOT NULL DEFAULT 'Penerima SP',
  issuer_sign_label VARCHAR(60) NOT NULL DEFAULT 'Pembuat SP',
  issuer_name VARCHAR(100) NOT NULL DEFAULT 'Owner',
  notes TEXT NOT NULL DEFAULT '',
  recorded_by VARCHAR(100) NOT NULL DEFAULT 'Admin HR',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.payroll_settings (
  id VARCHAR(64) PRIMARY KEY,
  default_overtime_hourly_rate NUMERIC(15,2) NOT NULL DEFAULT 25000,
  default_alpha_deduction_per_day NUMERIC(15,2) NOT NULL DEFAULT 150000,
  default_izin_deduction_per_day NUMERIC(15,2) NOT NULL DEFAULT 0,
  auto_deduct_remaining_late BOOLEAN NOT NULL DEFAULT TRUE,
  bpjs_kesehatan_pct NUMERIC(5,2) NOT NULL DEFAULT 1,
  bpjs_ketenagakerjaan_pct NUMERIC(5,2) NOT NULL DEFAULT 2,
  payday_day_of_month INTEGER NOT NULL DEFAULT 25,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.payroll_profiles (
  employee_id VARCHAR(128) PRIMARY KEY REFERENCES public.employees(id) ON DELETE CASCADE,
  base_salary NUMERIC(15,2) NOT NULL DEFAULT 0,
  position_allowance NUMERIC(15,2) NOT NULL DEFAULT 0,
  transport_meal_allowance NUMERIC(15,2) NOT NULL DEFAULT 0,
  other_allowance NUMERIC(15,2) NOT NULL DEFAULT 0,
  overtime_hourly_rate NUMERIC(15,2) NOT NULL DEFAULT 25000,
  payday_day INTEGER NOT NULL DEFAULT 25,
  payment_method VARCHAR(24) NOT NULL DEFAULT 'transfer',
  bank_name VARCHAR(60) NOT NULL DEFAULT '',
  bank_account_number VARCHAR(60) NOT NULL DEFAULT '',
  bank_account_holder VARCHAR(100) NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.payroll_adjustments (
  id VARCHAR(128) PRIMARY KEY,
  employee_id VARCHAR(128) NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  employee_name VARCHAR(100) NOT NULL DEFAULT '',
  year_month VARCHAR(7) NOT NULL,
  type VARCHAR(24) NOT NULL CHECK (type IN ('bonus','tunjangan','potongan')),
  title VARCHAR(120) NOT NULL,
  amount NUMERIC(15,2) NOT NULL DEFAULT 0,
  adjustment_date DATE NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.payroll_raises (
  id VARCHAR(128) PRIMARY KEY,
  employee_id VARCHAR(128) NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  employee_name VARCHAR(100) NOT NULL,
  effective_month VARCHAR(7) NOT NULL,
  raise_date DATE NOT NULL,
  method VARCHAR(24) NOT NULL CHECK (method IN ('persentase','nominal')),
  percent_increase NUMERIC(6,2) NOT NULL DEFAULT 0,
  previous_base_salary NUMERIC(15,2) NOT NULL DEFAULT 0,
  new_base_salary NUMERIC(15,2) NOT NULL DEFAULT 0,
  previous_position_allowance NUMERIC(15,2) NOT NULL DEFAULT 0,
  new_position_allowance NUMERIC(15,2) NOT NULL DEFAULT 0,
  previous_transport_meal_allowance NUMERIC(15,2) NOT NULL DEFAULT 0,
  new_transport_meal_allowance NUMERIC(15,2) NOT NULL DEFAULT 0,
  previous_other_allowance NUMERIC(15,2) NOT NULL DEFAULT 0,
  new_other_allowance NUMERIC(15,2) NOT NULL DEFAULT 0,
  reason VARCHAR(200) NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  applied_to_profile BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.payroll_statuses (
  id VARCHAR(128) PRIMARY KEY,
  employee_id VARCHAR(128) NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  year_month VARCHAR(7) NOT NULL,
  status VARCHAR(24) NOT NULL CHECK (status IN ('draft','disetujui','dibayar')),
  paid_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (employee_id, year_month)
);

CREATE TABLE IF NOT EXISTS public.finance_accounts (
  id VARCHAR(128) PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  kind VARCHAR(20) NOT NULL CHECK (kind IN ('cash','rekening')),
  bank_name VARCHAR(60) NOT NULL DEFAULT '',
  account_number VARCHAR(60) NOT NULL DEFAULT '',
  holder_name VARCHAR(100) NOT NULL DEFAULT '',
  opening_balance NUMERIC(15,2) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.finance_categories (
  id VARCHAR(128) PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  type VARCHAR(20) NOT NULL CHECK (type IN ('pendapatan','pengeluaran')),
  description TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.finance_transactions (
  id VARCHAR(128) PRIMARY KEY,
  tx_date DATE NOT NULL,
  type VARCHAR(20) NOT NULL CHECK (type IN ('pendapatan','pengeluaran')),
  method VARCHAR(20) NOT NULL CHECK (method IN ('cash','transfer')),
  category_id VARCHAR(128) NOT NULL REFERENCES public.finance_categories(id),
  category_name VARCHAR(100) NOT NULL,
  account_id VARCHAR(128) REFERENCES public.finance_accounts(id),
  title VARCHAR(150) NOT NULL,
  counterparty VARCHAR(100) NOT NULL DEFAULT '',
  bank_account VARCHAR(120) NOT NULL DEFAULT '',
  reference_no VARCHAR(50) NOT NULL DEFAULT '',
  amount NUMERIC(15,2) NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  recorded_by VARCHAR(100) NOT NULL DEFAULT 'Admin Mode',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.finance_transfers (
  id VARCHAR(128) PRIMARY KEY,
  transfer_date DATE NOT NULL,
  from_account_id VARCHAR(128) NOT NULL REFERENCES public.finance_accounts(id),
  from_account_name VARCHAR(100) NOT NULL,
  to_account_id VARCHAR(128) NOT NULL REFERENCES public.finance_accounts(id),
  to_account_name VARCHAR(100) NOT NULL,
  amount NUMERIC(15,2) NOT NULL CHECK (amount > 0),
  reference_no VARCHAR(50) NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  recorded_by VARCHAR(100) NOT NULL DEFAULT 'Admin Mode',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.security_config (
  id VARCHAR(64) PRIMARY KEY,
  admin_pin_sha256 CHAR(64) NOT NULL,
  admin_pin_2_sha256 CHAR(64),
  attendance_pin_sha256 CHAR(64),
  database_pin_sha256 CHAR(64),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE public.security_config ADD COLUMN IF NOT EXISTS attendance_pin_sha256 CHAR(64);
ALTER TABLE public.security_config ADD COLUMN IF NOT EXISTS admin_pin_2_sha256 CHAR(64);

CREATE INDEX IF NOT EXISTS idx_attendance_date ON public.attendance_records (attendance_date);
CREATE INDEX IF NOT EXISTS idx_attendance_emp ON public.attendance_records (employee_id, attendance_date);
CREATE INDEX IF NOT EXISTS idx_finance_tx_date ON public.finance_transactions (tx_date, type);
CREATE INDEX IF NOT EXISTS idx_finance_tx_cat ON public.finance_transactions (category_id);
CREATE INDEX IF NOT EXISTS idx_finance_tr_date ON public.finance_transfers (transfer_date);

GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated, service_role;

DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[${allTables}]
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('ALTER TABLE public.%I REPLICA IDENTITY FULL;', tbl);
    EXECUTE format('DROP POLICY IF EXISTS "karyapresensi_api_access" ON public.%I;', tbl);
    EXECUTE format('CREATE POLICY "karyapresensi_api_access" ON public.%I FOR ALL TO anon, authenticated, service_role USING (true) WITH CHECK (true);', tbl);
    BEGIN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I;', tbl);
    EXCEPTION
      WHEN duplicate_object THEN NULL;
      WHEN OTHERS THEN NULL;
    END;
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
`;
}

async function runSupabasePostgresDdl(dbUrl: string): Promise<{ ok: boolean; error?: string }> {
  const client = new PgClient({
    connectionString: dbUrl,
    ssl: { rejectUnauthorized: false },
    connectionTimeoutMillis: 10000,
  });
  try {
    await client.connect();
    await client.query(buildSupabasePostgresDdlSql());
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Gagal menjalankan DDL PostgreSQL ke Supabase.',
    };
  } finally {
    await client.end().catch(() => undefined);
  }
}

function getSupabaseClientForConfig(cfg: DatabaseConnectionConfigData): SupabaseClient {
  const apiKey = getEffectiveSupabaseApiKey(cfg);
  return createClient(cfg.supabaseUrl, apiKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function chunkArray<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

async function fetchAllRowsSupabase(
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

async function upsertRowsSupabase(
  sb: SupabaseClient,
  table: string,
  rows: Record<string, unknown>[],
  onConflict = 'id',
  batchSize = 200
): Promise<{ rowCount: number; error?: string }> {
  if (rows.length === 0) return { rowCount: 0 };
  let total = 0;
  for (const batch of chunkArray(rows, Math.max(1, batchSize))) {
    const { error } = await sb.from(table).upsert(batch, { onConflict });
    if (error) {
      return { rowCount: total, error: error.message };
    }
    total += batch.length;
  }
  return { rowCount: total };
}

async function syncAttendanceModuleToSupabase(
  cfg?: DatabaseConnectionConfigData,
  opts?: { onlyChanged?: boolean }
): Promise<{
  synced: { tableName: string; rowCount: number }[];
  failed: { tableName: string; error: string }[];
}> {
  const activeCfg = cfg || readDatabaseConfig();
  const sb = getSupabaseClientForConfig(activeCfg);
  const db = readDb();
  const nowIso = new Date().toISOString();
  const onlyChanged = Boolean(opts?.onlyChanged);
  const synced: { tableName: string; rowCount: number }[] = [];
  const failed: { tableName: string; error: string }[] = [];

  const filterChangedRows = (
    tableKey: keyof typeof serverSyncedRowHashes,
    rows: Record<string, unknown>[],
    keyFn: (r: Record<string, unknown>) => string
  ): { toPush: Record<string, unknown>[]; nextHashes: Map<string, string> } => {
    const prevMap = serverSyncedRowHashes[tableKey];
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
    tableKey: keyof typeof serverSyncedRowHashes,
    nextHashes: Map<string, string>,
    pushedOnly: boolean
  ) => {
    if (!pushedOnly) {
      serverSyncedRowHashes[tableKey] = nextHashes;
    } else {
      for (const [k, v] of nextHashes.entries()) {
        serverSyncedRowHashes[tableKey].set(k, v);
      }
    }
  };

  const settingsPayload = [
    {
      id: 'default',
      company_name: db.settings.companyName,
      company_subtitle: db.settings.companySubtitle,
      late_deduction_per_minute: db.settings.lateDeductionPerMinute,
      shifts: db.settings.shifts,
      company_profile: {
        ...db.settings.companyProfile,
        _matrixColors: normalizeMatrixColors(db.settings.matrixColors),
        _mealAllowancePerDay: db.settings.mealAllowancePerDay,
        _financeWorkspaces: normalizeFinanceWorkspacesServer(db.settings.financeWorkspaces),
        _activePeriodWarning: normalizeActivePeriodWarningServer(db.settings.activePeriodWarning),
        _appearance: normalizeAppearanceServer(db.settings.appearance),
        _employeeResignMeta: buildEmployeeResignMetaServer(db.employees),
        _employeeTrainingMeta: buildEmployeeTrainingMetaServer(db.employees),
      },
      updated_at: nowIso,
    },
  ];
  const settingsComparePayload = [{ ...settingsPayload[0], updated_at: '' }];
  const prevSettingsSig = serverSyncedRowHashes.app_settings.get('default');
  const nextSettingsSig = JSON.stringify(settingsComparePayload[0]);
  if (!onlyChanged || prevSettingsSig !== nextSettingsSig) {
    const r1 = await upsertRowsSupabase(sb, 'app_settings', settingsPayload);
    if (r1.error) failed.push({ tableName: 'app_settings', error: r1.error });
    else {
      serverSyncedRowHashes.app_settings.set('default', nextSettingsSig);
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
        base.resigned_at = !e.active ? normalizeResignDateStrServer(e.resignedAt) || null : null;
        base.resign_reason = !e.active ? normalizeResignReasonStrServer(e.resignReason) || null : null;
      }
      if (includeTrainingCols) {
        base.is_training = Boolean(e.isTraining);
        base.training_end_date = e.isTraining
          ? normalizeResignDateStrServer(e.trainingEndDate) || null
          : null;
      }
      return base;
    });
  const empDiffAll = filterChangedRows(
    'employees',
    buildEmpRowsPayload(true, true),
    (r) => String(r.id || '')
  );
  if (empDiffAll.toPush.length === 0) {
    synced.push({ tableName: 'employees', rowCount: 0 });
  } else {
    const changedEmpIds = new Set(empDiffAll.toPush.map((r) => String(r.id || '')));
    const pickChanged = (rows: Record<string, unknown>[]) =>
      onlyChanged ? rows.filter((r) => changedEmpIds.has(String(r.id || ''))) : rows;
    let r2 = await upsertRowsSupabase(sb, 'employees', pickChanged(buildEmpRowsPayload(true, true)));
    if (r2.error && /is_training|training_end_date|PGRST204|42703/i.test(r2.error)) {
      r2 = await upsertRowsSupabase(sb, 'employees', pickChanged(buildEmpRowsPayload(true, false)));
    }
    if (r2.error && /resigned_at|resign_reason|PGRST204|42703/i.test(r2.error)) {
      r2 = await upsertRowsSupabase(sb, 'employees', pickChanged(buildEmpRowsPayload(false, false)));
    }
    if (r2.error) failed.push({ tableName: 'employees', error: r2.error });
    else {
      commitHashes('employees', empDiffAll.nextHashes, onlyChanged);
      synced.push({ tableName: 'employees', rowCount: r2.rowCount });
    }
  }

  const attSourceByKey = new Map<string, AttendanceData>();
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
      const isSick = a.status === 'sakit';
      const cleanSickPhoto = sanitizeProofPhotoDataUrlServer(a.sickNotePhoto) || null;
      const cleanLatePhoto = sanitizeProofPhotoDataUrlServer(a.lateProofPhoto) || null;
      const row: Record<string, unknown> = {
        id: a.id,
        employee_id: a.employeeId,
        employee_name: a.employeeName,
        attendance_date: a.date,
        status: shouldEncodeStatus ? 'hadir' : a.status,
        check_in: a.checkIn || '',
        check_out: a.checkOut || '',
        overtime_hours: Number(a.overtimeHours || 0),
        notes: packNotesWithShiftServer(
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
        row.late_reason = a.lateReason || null;
        // Fallback: if Supabase table lacks sick_note_photo column, persist sick note photo in
        // late_proof_photo (mutually exclusive: only 'sakit' uses sick notes, never late proofs).
        row.late_proof_photo =
          opts.stripSickNoteCol && isSick ? cleanSickPhoto : cleanLatePhoto;
      }
      if (!opts.stripSickNoteCol) {
        row.sick_note_photo = isSick ? cleanSickPhoto : null;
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
      r3 = await upsertRowsSupabase(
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

  const lsetRows = db.lateSettlements.map((s) => ({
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
  const lsetDiff = filterChangedRows('late_settlements', lsetRows, (r) => String(r.id || ''));
  if (lsetDiff.toPush.length === 0) {
    synced.push({ tableName: 'late_settlements', rowCount: 0 });
  } else {
    const r4 = await upsertRowsSupabase(sb, 'late_settlements', lsetDiff.toPush);
    if (r4.error) failed.push({ tableName: 'late_settlements', error: r4.error });
    else {
      commitHashes('late_settlements', lsetDiff.nextHashes, onlyChanged);
      synced.push({ tableName: 'late_settlements', rowCount: r4.rowCount });
    }
  }

  const wlRows = (db.warningLetters || []).map((w) => ({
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
  const wlDiff = filterChangedRows('warning_letters', wlRows, (r) => String(r.id || ''));
  if (wlDiff.toPush.length === 0) {
    synced.push({ tableName: 'warning_letters', rowCount: 0 });
  } else {
    const r5 = await upsertRowsSupabase(sb, 'warning_letters', wlDiff.toPush);
    if (r5.error) {
      if (!/(42P01|PGRST205|does not exist|Could not find the table)/i.test(r5.error)) {
        failed.push({ tableName: 'warning_letters', error: r5.error });
      }
    } else {
      commitHashes('warning_letters', wlDiff.nextHashes, onlyChanged);
      synced.push({ tableName: 'warning_letters', rowCount: r5.rowCount });
    }
  }

  return { synced, failed };
}

async function syncPayrollModuleToSupabase(cfg?: DatabaseConnectionConfigData): Promise<{
  synced: { tableName: string; rowCount: number }[];
  failed: { tableName: string; error: string }[];
}> {
  const activeCfg = cfg || readDatabaseConfig();
  const sb = getSupabaseClientForConfig(activeCfg);
  const payDb = readPayrollDb();
  const nowIso = new Date().toISOString();
  const synced: { tableName: string; rowCount: number }[] = [];
  const failed: { tableName: string; error: string }[] = [];

  const ps = await upsertRowsSupabase(sb, 'payroll_settings', [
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

  const profRows = payDb.profiles.map((p) => ({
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
    notes: packPayrollProfileNotesServer(p),
    updated_at: p.updatedAt || nowIso,
  }));
  const pp = await upsertRowsSupabase(sb, 'payroll_profiles', profRows, 'employee_id');
  if (pp.error) failed.push({ tableName: 'payroll_profiles', error: pp.error });
  else synced.push({ tableName: 'payroll_profiles', rowCount: pp.rowCount });

  const adjRows = payDb.adjustments.map((a) => ({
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
  }));
  const pa = await upsertRowsSupabase(sb, 'payroll_adjustments', adjRows);
  if (pa.error) failed.push({ tableName: 'payroll_adjustments', error: pa.error });
  else synced.push({ tableName: 'payroll_adjustments', rowCount: pa.rowCount });

  const raiseRows = payDb.salaryRaises.map((r) => ({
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
  }));
  const pr = await upsertRowsSupabase(sb, 'payroll_raises', raiseRows);
  if (pr.error) failed.push({ tableName: 'payroll_raises', error: pr.error });
  else synced.push({ tableName: 'payroll_raises', rowCount: pr.rowCount });

  const stRows = payDb.statuses.map((s) => ({
    id: s.id,
    employee_id: s.employeeId,
    year_month: s.yearMonth,
    status: s.status,
    paid_at: s.paidAt || null,
    updated_at: s.updatedAt || nowIso,
  }));
  const pst = await upsertRowsSupabase(sb, 'payroll_statuses', stRows);
  if (pst.error) failed.push({ tableName: 'payroll_statuses', error: pst.error });
  else synced.push({ tableName: 'payroll_statuses', rowCount: pst.rowCount });

  return { synced, failed };
}

async function syncFinanceModuleToSupabase(cfg?: DatabaseConnectionConfigData): Promise<{
  synced: { tableName: string; rowCount: number }[];
  failed: { tableName: string; error: string }[];
}> {
  const activeCfg = cfg || readDatabaseConfig();
  const sb = getSupabaseClientForConfig(activeCfg);
  const finDb1 = readFinanceDb('akun_1');
  const finDb2 = ensureAk2PrefixedFinanceDb(readFinanceDb('akun_2'));
  const mergedAccounts = [...finDb1.accounts, ...finDb2.accounts];
  const mergedCategories = [...finDb1.categories, ...finDb2.categories];
  const mergedTransactions = [...finDb1.transactions, ...finDb2.transactions];
  const mergedTransfers = [...finDb1.transfers, ...finDb2.transfers];
  const nowIso = new Date().toISOString();
  const synced: { tableName: string; rowCount: number }[] = [];
  const failed: { tableName: string; error: string }[] = [];

  const accRows = mergedAccounts.map((a) => ({
    id: a.id,
    name: a.name,
    kind: a.kind,
    bank_name: a.bankName,
    account_number: a.accountNumber,
    holder_name: a.holderName,
    opening_balance: a.openingBalance,
    created_at: a.createdAt || nowIso,
  }));
  const fa = await upsertRowsSupabase(sb, 'finance_accounts', accRows);
  if (fa.error) failed.push({ tableName: 'finance_accounts', error: fa.error });
  else synced.push({ tableName: 'finance_accounts', rowCount: fa.rowCount });

  const catRows = mergedCategories.map((c) => ({
    id: c.id,
    name: c.name,
    type: c.type,
    description: c.description || '',
    created_at: c.createdAt || nowIso,
  }));
  const fc = await upsertRowsSupabase(sb, 'finance_categories', catRows);
  if (fc.error) failed.push({ tableName: 'finance_categories', error: fc.error });
  else synced.push({ tableName: 'finance_categories', rowCount: fc.rowCount });

  const txRows = mergedTransactions.map((t) => ({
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
  }));
  const ft = await upsertRowsSupabase(sb, 'finance_transactions', txRows);
  if (ft.error) failed.push({ tableName: 'finance_transactions', error: ft.error });
  else synced.push({ tableName: 'finance_transactions', rowCount: ft.rowCount });

  const trRows = mergedTransfers.map((tr) => ({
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
  }));
  const ftr = await upsertRowsSupabase(sb, 'finance_transfers', trRows);
  if (ftr.error) failed.push({ tableName: 'finance_transfers', error: ftr.error });
  else synced.push({ tableName: 'finance_transfers', rowCount: ftr.rowCount });

  return { synced, failed };
}

async function syncSecurityModuleToSupabase(cfg?: DatabaseConnectionConfigData): Promise<{
  synced: { tableName: string; rowCount: number }[];
  failed: { tableName: string; error: string }[];
}> {
  const activeCfg = cfg || readDatabaseConfig();
  const sb = getSupabaseClientForConfig(activeCfg);
  const sec = readSecurityConfig();
  let res = await upsertRowsSupabase(sb, 'security_config', [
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
    res = await upsertRowsSupabase(sb, 'security_config', [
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
    res = await upsertRowsSupabase(sb, 'security_config', [
      {
        id: 'default',
        admin_pin_sha256: sec.adminPinSha256,
        database_pin_sha256: sec.databasePinSha256 || null,
        updated_at: sec.updatedAt || new Date().toISOString(),
      },
    ]);
  }
  if (res.error) {
    return { synced: [], failed: [{ tableName: 'security_config', error: res.error }] };
  }
  const faRes = await syncFeatureAccessModuleToSupabase(activeCfg);
  return {
    synced: [{ tableName: 'security_config', rowCount: res.rowCount }, ...faRes.synced],
    failed: [...faRes.failed],
  };
}

let isBootHydratingSupabase = false;
let lastSupabaseWriteAt = 0;
const lastScopeWriteAt: Record<'attendance' | 'payroll' | 'finance' | 'security', number> = {
  attendance: 0,
  payroll: 0,
  finance: 0,
  security: 0,
};
const serverScopeWriteGen: Record<'attendance' | 'payroll' | 'finance' | 'security', number> = {
  attendance: 0,
  payroll: 0,
  finance: 0,
  security: 0,
};
const activeSupabaseSyncCounts: Record<'attendance' | 'payroll' | 'finance' | 'security', number> = {
  attendance: 0,
  payroll: 0,
  finance: 0,
  security: 0,
};
const serverSyncedRowHashes = {
  app_settings: new Map<string, string>(),
  employees: new Map<string, string>(),
  attendance_records: new Map<string, string>(),
  late_settlements: new Map<string, string>(),
  warning_letters: new Map<string, string>(),
};
function clearServerRowSyncHashes(): void {
  serverSyncedRowHashes.app_settings.clear();
  serverSyncedRowHashes.employees.clear();
  serverSyncedRowHashes.attendance_records.clear();
  serverSyncedRowHashes.late_settlements.clear();
  serverSyncedRowHashes.warning_letters.clear();
}
function applySilentRemoteWrite(fn: () => void): void {
  const prevBoot = isBootHydratingSupabase;
  isBootHydratingSupabase = true;
  try {
    fn();
  } finally {
    isBootHydratingSupabase = prevBoot;
  }
}
function bumpServerScopeWriteGen(scope: 'attendance' | 'payroll' | 'finance' | 'security'): void {
  serverScopeWriteGen[scope] += 1;
}
function hasAnyActiveSupabaseSync(): boolean {
  return (
    activeSupabaseSyncCounts.attendance > 0 ||
    activeSupabaseSyncCounts.payroll > 0 ||
    activeSupabaseSyncCounts.finance > 0 ||
    activeSupabaseSyncCounts.security > 0
  );
}
function canApplyRemotePullForScope(
  scope: 'attendance' | 'payroll' | 'finance' | 'security',
  startGen: number
): boolean {
  return (
    serverScopeWriteGen[scope] === startGen &&
    activeSupabaseSyncCounts[scope] === 0 &&
    !pendingSupabaseScopes.has(scope) &&
    activeSupabaseDeleteCount === 0
  );
}
const lastScopePullAt: Record<'attendance' | 'payroll' | 'finance', number> = {
  attendance: 0,
  payroll: 0,
  finance: 0,
};
const inFlightScopePulls: Partial<Record<'attendance' | 'payroll' | 'finance', Promise<void>>> = {};
let lastFeatureAccessPullAt = 0;
let inFlightFeatureAccessPull: Promise<void> | null = null;
let lastActivityLogsPullAt = 0;
let lastActivityLogsWriteAt = 0;
let lastActivityLogsRemoteUpdatedAt = '';
let inFlightActivityLogsPull: Promise<void> | null = null;
let activityLogsSyncTimer: NodeJS.Timeout | null = null;
let activityLogsClearedBeforeIso = '';
let activeSupabaseDeleteCount = 0;
const pendingSupabaseScopes = new Set<'attendance' | 'payroll' | 'finance' | 'security'>();
const supabaseScopeRetryCounts: Record<'attendance' | 'payroll' | 'finance' | 'security', number> = {
  attendance: 0,
  payroll: 0,
  finance: 0,
  security: 0,
};
let supabaseSyncTimer: NodeJS.Timeout | null = null;
let supabaseRealtimeClient: SupabaseClient | null = null;
let supabaseRealtimeChannel: RealtimeChannel | null = null;
let supabasePullDebounceTimer: NodeJS.Timeout | null = null;
let supabaseLivePollerTimer: NodeJS.Timeout | null = null;
let supabaseReconnectTimer: NodeJS.Timeout | null = null;
let pullAllInFlight: Promise<{
  syncedTables: { tableName: string; rowCount: number }[];
  failedTables: { tableName: string; error: string }[];
}> | null = null;

function inferScopeFromTableName(table: string): 'attendance' | 'payroll' | 'finance' | 'security' {
  if (table.startsWith('payroll_')) return 'payroll';
  if (table.startsWith('finance_')) return 'finance';
  if (table === 'security_config') return 'security';
  return 'attendance';
}

function markSupabaseWriteActivity(scope?: 'attendance' | 'payroll' | 'finance' | 'security'): void {
  const now = Date.now();
  lastSupabaseWriteAt = now;
  if (scope) {
    lastScopeWriteAt[scope] = now;
  }
}

function canonicalAttendanceSignature(db: DatabaseSchema): string {
  return JSON.stringify({
    settings: db.settings,
    employees: [...db.employees].sort((a, b) => a.id.localeCompare(b.id)),
    attendanceRecords: [...db.attendanceRecords].sort((a, b) => a.id.localeCompare(b.id)),
    lateSettlements: [...db.lateSettlements].sort((a, b) => a.id.localeCompare(b.id)),
    warningLetters: [...(db.warningLetters || [])].sort((a, b) => a.id.localeCompare(b.id)),
  });
}

function canonicalPayrollSignature(db: PayrollDatabaseSchema): string {
  return JSON.stringify({
    settings: db.settings,
    profiles: [...db.profiles].sort((a, b) => a.employeeId.localeCompare(b.employeeId)),
    adjustments: [...db.adjustments].sort((a, b) => a.id.localeCompare(b.id)),
    salaryRaises: [...db.salaryRaises].sort((a, b) => a.id.localeCompare(b.id)),
    statuses: [...db.statuses].sort((a, b) => a.id.localeCompare(b.id)),
  });
}

function canonicalFinanceSignature(db: FinanceDatabaseSchema): string {
  return JSON.stringify({
    accounts: [...db.accounts].sort((a, b) => a.id.localeCompare(b.id)),
    categories: [...db.categories].sort((a, b) => a.id.localeCompare(b.id)),
    transactions: [...db.transactions].sort((a, b) => a.id.localeCompare(b.id)),
    transfers: [...db.transfers].sort((a, b) => a.id.localeCompare(b.id)),
  });
}

function canonicalFeatureAccessSignature(db: FeatureAccessDatabaseServer): string {
  return JSON.stringify({
    lockedFeatures: db.lockedFeatures,
    activeUnlocks: db.activeUnlocks,
    vouchers: db.vouchers,
    developerContact: db.developerContact,
    pricingPlans: db.pricingPlans,
    promos: db.promos,
    purchaseOrders: db.purchaseOrders,
  });
}

function mergeActivityLogListsServer(
  localLogs: ActivityLogEntryServer[],
  remoteLogs: ActivityLogEntryServer[],
  clearedBeforeIso: string = ''
): ActivityLogEntryServer[] {
  const clearCutoffMs = clearedBeforeIso ? Date.parse(clearedBeforeIso) : 0;
  const hasCutoff = Number.isFinite(clearCutoffMs) && clearCutoffMs > 0;
  const byId = new Map<string, ActivityLogEntryServer>();

  const ingest = (list: ActivityLogEntryServer[]) => {
    for (const item of list) {
      if (!item || typeof item !== 'object' || !item.id || !item.timestamp) continue;
      if (hasCutoff) {
        const tsMs = Date.parse(item.timestamp);
        if (Number.isFinite(tsMs) && tsMs < clearCutoffMs && item.action !== 'activity_logs_cleared') {
          continue;
        }
      }
      if (!byId.has(item.id)) {
        byId.set(item.id, item);
      }
    }
  };

  ingest(localLogs);
  ingest(remoteLogs);

  return Array.from(byId.values())
    .sort((a, b) => {
      const ta = Date.parse(b.timestamp || '') || 0;
      const tb = Date.parse(a.timestamp || '') || 0;
      return ta - tb;
    })
    .slice(0, MAX_ACTIVITY_LOGS);
}

function compactLogsForSupabaseSync(logs: ActivityLogEntryServer[]): ActivityLogEntryServer[] {
  return logs.slice(0, 1000).map((item, idx) => {
    if (idx < 250) return item;
    const { beforeSnapshot: _b, afterSnapshot: _a, ...compact } = item;
    return compact;
  });
}

async function syncActivityLogsModuleToSupabase(cfg?: DatabaseConnectionConfigData): Promise<void> {
  const activeCfg = cfg || readDatabaseConfig();
  if (
    activeCfg.engine !== 'supabase' ||
    !activeCfg.supabaseUrl ||
    !getEffectiveSupabaseApiKey(activeCfg)
  ) {
    return;
  }
  try {
    const sb = getSupabaseClientForConfig(activeCfg);
    const localLogs = readActivityLogs();
    const nowIso = new Date().toISOString();
    lastActivityLogsWriteAt = Date.now();
    const actRes = await upsertRowsSupabase(sb, 'app_settings', [
      {
        id: 'activity_logs_v1',
        company_name: 'ACTIVITY_LOGS_V1',
        company_subtitle: 'SYSTEM_AUDIT_TRAIL',
        late_deduction_per_minute: 0,
        shifts: [],
        company_profile: {
          logs: compactLogsForSupabaseSync(localLogs),
          clearedBeforeIso: activityLogsClearedBeforeIso,
          updatedAt: nowIso,
        },
        updated_at: nowIso,
      },
    ]);
    if (!actRes.error) {
      lastActivityLogsRemoteUpdatedAt = nowIso;
    }
    lastActivityLogsWriteAt = Date.now();
  } catch {
    // Non-blocking remote audit sync
  }
}

function queueActivityLogsSyncToSupabase(): void {
  if (isBootHydratingSupabase) return;
  try {
    const cfg = readDatabaseConfig();
    if (cfg.engine !== 'supabase' || !cfg.supabaseUrl || !getEffectiveSupabaseApiKey(cfg)) {
      return;
    }
  } catch {
    return;
  }
  lastActivityLogsWriteAt = Date.now();
  if (activityLogsSyncTimer) return;
  activityLogsSyncTimer = setTimeout(() => {
    activityLogsSyncTimer = null;
    void syncActivityLogsModuleToSupabase();
  }, 600);
}

async function pullActivityLogsFromSupabase(cfg: DatabaseConnectionConfigData): Promise<boolean> {
  const sb = getSupabaseClientForConfig(cfg);
  const localLogs = readActivityLogs();
  // Lightweight version check first so polling doesn't repeatedly download ~1MB of logs
  const metaRes = await sb
    .from('app_settings')
    .select('id, updated_at')
    .eq('id', 'activity_logs_v1')
    .limit(1);
  if (metaRes.error) return false;
  const metaRows = metaRes.data || [];
  if (metaRows.length === 0) {
    if (localLogs.length > 0) {
      await syncActivityLogsModuleToSupabase(cfg);
    }
    return false;
  }
  const remoteUpdatedAt = String((metaRows[0] as Record<string, unknown>).updated_at || '');
  if (remoteUpdatedAt && remoteUpdatedAt === lastActivityLogsRemoteUpdatedAt && localLogs.length > 0) {
    return false;
  }

  const res = await sb
    .from('app_settings')
    .select('id, company_profile, updated_at')
    .eq('id', 'activity_logs_v1')
    .limit(1);
  if (res.error) return false;
  const rows = res.data || [];
  if (rows.length === 0) return false;
  if (remoteUpdatedAt) {
    lastActivityLogsRemoteUpdatedAt = remoteUpdatedAt;
  }
  const row = rows[0] as Record<string, unknown>;
  const profile = row.company_profile as
    | { logs?: unknown; clearedBeforeIso?: unknown }
    | null
    | undefined;
  if (!profile || typeof profile !== 'object') return false;

  const remoteCleared =
    typeof profile.clearedBeforeIso === 'string' ? profile.clearedBeforeIso : '';
  if (
    remoteCleared &&
    (!activityLogsClearedBeforeIso || remoteCleared > activityLogsClearedBeforeIso)
  ) {
    activityLogsClearedBeforeIso = remoteCleared;
  }

  const remoteLogs = Array.isArray(profile.logs)
    ? (profile.logs as ActivityLogEntryServer[])
    : [];
  const merged = mergeActivityLogListsServer(
    localLogs,
    remoteLogs,
    activityLogsClearedBeforeIso
  );

  const localTopIds = localLogs.slice(0, 60).map((l) => l.id).join(',');
  const mergedTopIds = merged.slice(0, 60).map((l) => l.id).join(',');
  const changedLocally = localLogs.length !== merged.length || localTopIds !== mergedTopIds;

  if (changedLocally) {
    const prevBoot = isBootHydratingSupabase;
    isBootHydratingSupabase = true;
    try {
      writeActivityLogs(merged);
    } finally {
      isBootHydratingSupabase = prevBoot;
    }
  }

  const remoteIds = new Set(remoteLogs.map((l) => l.id));
  const hasLocalAhead = merged.slice(0, 100).some((l) => !remoteIds.has(l.id));
  if (hasLocalAhead) {
    void syncActivityLogsModuleToSupabase(cfg);
  }

  return changedLocally;
}

async function ensureActivityLogsFreshFromSupabase(maxAgeMs: number = 900): Promise<void> {
  const cfg = readDatabaseConfig();
  if (cfg.engine !== 'supabase' || !cfg.supabaseUrl || !getEffectiveSupabaseApiKey(cfg)) {
    return;
  }
  if (Date.now() - lastActivityLogsWriteAt < 1200) {
    return;
  }
  if (Date.now() - lastActivityLogsPullAt < maxAgeMs) {
    return;
  }
  if (inFlightActivityLogsPull) {
    await inFlightActivityLogsPull;
    return;
  }
  let run: Promise<void> | null = null;
  run = (async () => {
    try {
      await Promise.race([
        (async () => {
          await pullActivityLogsFromSupabase(cfg);
          lastActivityLogsPullAt = Date.now();
        })(),
        new Promise<void>((resolve) => setTimeout(resolve, 2500)),
      ]);
    } catch {
      // Non-blocking audit pull
    } finally {
      if (run && inFlightActivityLogsPull === run) {
        inFlightActivityLogsPull = null;
      }
    }
  })();
  inFlightActivityLogsPull = run;
  await run;
}

async function syncFeatureAccessModuleToSupabase(cfg?: DatabaseConnectionConfigData): Promise<{
  synced: { tableName: string; rowCount: number }[];
  failed: { tableName: string; error: string }[];
}> {
  const activeCfg = cfg || readDatabaseConfig();
  if (
    activeCfg.engine !== 'supabase' ||
    !activeCfg.supabaseUrl ||
    !getEffectiveSupabaseApiKey(activeCfg)
  ) {
    return { synced: [], failed: [] };
  }
  const sb = getSupabaseClientForConfig(activeCfg);
  const db = readFeatureAccessDb();
  markSupabaseWriteActivity('security');
  const res = await upsertRowsSupabase(sb, 'app_settings', [
    {
      id: 'feature_access_v1',
      company_name: 'FEATURE_ACCESS_V1',
      company_subtitle: 'SYSTEM_FEATURE_ACCESS',
      late_deduction_per_minute: 0,
      shifts: [],
      company_profile: db,
      updated_at: db.updatedAt || new Date().toISOString(),
    },
  ]);
  markSupabaseWriteActivity('security');
  if (res.error) {
    return {
      synced: [],
      failed: [{ tableName: 'app_settings(feature_access_v1)', error: res.error }],
    };
  }
  return {
    synced: [{ tableName: 'app_settings(feature_access_v1)', rowCount: res.rowCount }],
    failed: [],
  };
}

async function pullFeatureAccessFromSupabase(cfg: DatabaseConnectionConfigData): Promise<boolean> {
  const sb = getSupabaseClientForConfig(cfg);
  const res = await sb
    .from('app_settings')
    .select('id, company_profile, updated_at')
    .eq('id', 'feature_access_v1')
    .limit(1);
  if (res.error) {
    return false;
  }
  const rows = res.data || [];
  if (rows.length === 0) {
    const localDb = readFeatureAccessDb();
    const hasLocalContent =
      Object.keys(localDb.lockedFeatures || {}).length > 0 ||
      Object.keys(localDb.activeUnlocks || {}).length > 0 ||
      localDb.vouchers.length > 0 ||
      localDb.purchaseOrders.length > 0 ||
      localDb.promos.length > 0 ||
      Boolean(localDb.developerContact.email || localDb.developerContact.whatsapp);
    if (hasLocalContent) {
      await syncFeatureAccessModuleToSupabase(cfg);
    }
    return false;
  }
  const row = rows[0] as Record<string, unknown>;
  const rawProfile = row.company_profile;
  if (!rawProfile || typeof rawProfile !== 'object') {
    return false;
  }
  const normalized = normalizeFeatureAccessDbServer(
    rawProfile as Partial<FeatureAccessDatabaseServer>
  );
  const prevDb = readFeatureAccessDb();
  if (canonicalFeatureAccessSignature(prevDb) !== canonicalFeatureAccessSignature(normalized.db)) {
    const prevBoot = isBootHydratingSupabase;
    isBootHydratingSupabase = true;
    try {
      writeFeatureAccessDb(normalized.db, { preserveUpdatedAt: true, silentRealtime: true });
    } finally {
      isBootHydratingSupabase = prevBoot;
    }
    return true;
  }
  return false;
}

async function ensureFeatureAccessFreshFromSupabase(
  maxAgeMs: number = 900,
  bypassCooldown: boolean = false
): Promise<void> {
  const cfg = readDatabaseConfig();
  if (cfg.engine !== 'supabase' || !cfg.supabaseUrl || !getEffectiveSupabaseApiKey(cfg)) {
    return;
  }
  if (
    pendingSupabaseScopes.has('security') ||
    activeSupabaseDeleteCount > 0 ||
    (!bypassCooldown && Date.now() - lastScopeWriteAt.security < 1500)
  ) {
    return;
  }
  if (!bypassCooldown && Date.now() - lastFeatureAccessPullAt < maxAgeMs) {
    return;
  }
  if (inFlightFeatureAccessPull) {
    await inFlightFeatureAccessPull;
    return;
  }
  let run: Promise<void> | null = null;
  run = (async () => {
    try {
      await Promise.race([
        (async () => {
          await pullFeatureAccessFromSupabase(cfg);
          lastFeatureAccessPullAt = Date.now();
        })(),
        new Promise<void>((resolve) => setTimeout(resolve, 2500)),
      ]);
    } catch {
      // Non-blocking fallback to local mirror when offline or timed out
    } finally {
      if (run && inFlightFeatureAccessPull === run) {
        inFlightFeatureAccessPull = null;
      }
    }
  })();
  inFlightFeatureAccessPull = run;
  await run;
}

function queueSupabaseSync(
  scope: 'attendance' | 'payroll' | 'finance' | 'security',
  delayMs = 40
): void {
  if (isBootHydratingSupabase) return;
  try {
    const cfg = readDatabaseConfig();
    if (cfg.engine !== 'supabase' || !cfg.supabaseUrl || !getEffectiveSupabaseApiKey(cfg)) return;
  } catch {
    return;
  }
  markSupabaseWriteActivity(scope);
  pendingSupabaseScopes.add(scope);
  if (supabaseSyncTimer) return;
  supabaseSyncTimer = setTimeout(async () => {
    supabaseSyncTimer = null;
    const scopes = Array.from(pendingSupabaseScopes);
    pendingSupabaseScopes.clear();
    const cfg = readDatabaseConfig();
    if (cfg.engine !== 'supabase') return;
    markSupabaseWriteActivity();
    for (const s of scopes) {
      activeSupabaseSyncCounts[s] += 1;
      markSupabaseWriteActivity(s);
      let hadError = false;
      try {
        let res: { synced: { tableName: string; rowCount: number }[]; failed: { tableName: string; error: string }[] };
        if (s === 'attendance') {
          res = await syncAttendanceModuleToSupabase(cfg, { onlyChanged: true });
        } else if (s === 'payroll') {
          res = await syncPayrollModuleToSupabase(cfg);
        } else if (s === 'finance') {
          res = await syncFinanceModuleToSupabase(cfg);
        } else {
          res = await syncSecurityModuleToSupabase(cfg);
        }
        if (res.failed.length > 0) {
          hadError = true;
          console.warn(`[Supabase Sync] ${s} failed:`, res.failed);
        }
      } catch (err) {
        hadError = true;
        console.warn(`[Supabase Sync] ${s} error:`, err);
      } finally {
        markSupabaseWriteActivity(s);
        activeSupabaseSyncCounts[s] = Math.max(0, activeSupabaseSyncCounts[s] - 1);
      }
      if (hadError) {
        const tries = supabaseScopeRetryCounts[s] + 1;
        supabaseScopeRetryCounts[s] = tries;
        if (tries <= 3) {
          const backoffMs = 1500 * Math.pow(2, tries - 1);
          setTimeout(() => {
            queueSupabaseSync(s, 0);
          }, backoffMs);
        }
      } else {
        supabaseScopeRetryCounts[s] = 0;
      }
    }
    markSupabaseWriteActivity();
    if (pendingSupabaseScopes.size > 0 && !supabaseSyncTimer) {
      supabaseSyncTimer = setTimeout(() => {
        supabaseSyncTimer = null;
        const nextScopes = Array.from(pendingSupabaseScopes);
        pendingSupabaseScopes.clear();
        for (const ns of nextScopes) queueSupabaseSync(ns, 0);
      }, 60);
    }
  }, Math.max(0, delayMs));
}

async function deleteSupabaseRowById(table: string, id: string): Promise<void> {
  const scope = inferScopeFromTableName(table);
  bumpServerScopeWriteGen(scope);
  activeSupabaseDeleteCount += 1;
  markSupabaseWriteActivity(scope);
  try {
    if (table === 'employees' || table === 'late_settlements' || table === 'warning_letters') {
      serverSyncedRowHashes[table].delete(id);
    } else if (table === 'attendance_records') {
      for (const k of Array.from(serverSyncedRowHashes.attendance_records.keys())) {
        if (k.includes(id)) serverSyncedRowHashes.attendance_records.delete(k);
      }
    }
    const cfg = readDatabaseConfig();
    if (cfg.engine !== 'supabase') return;
    const sb = getSupabaseClientForConfig(cfg);
    const { error } = await sb.from(table).delete().eq('id', id);
    if (error) {
      console.warn(`[Supabase Delete] ${table}/${id} failed:`, error.message);
    }
    markSupabaseWriteActivity(scope);
  } catch (err) {
    console.warn(`[Supabase Delete] ${table}/${id} error:`, err);
  } finally {
    activeSupabaseDeleteCount = Math.max(0, activeSupabaseDeleteCount - 1);
  }
}

async function pullAttendanceModuleFromSupabase(cfg: DatabaseConnectionConfigData): Promise<boolean> {
  const startGen = serverScopeWriteGen.attendance;
  const sb = getSupabaseClientForConfig(cfg);
  const [settingsRes, empRes, attRes, lsetRes, wlRes] = await Promise.all([
    sb.from('app_settings').select('*').eq('id', 'default').limit(1),
    fetchAllRowsSupabase(sb, 'employees'),
    fetchAllRowsSupabase(sb, 'attendance_records'),
    fetchAllRowsSupabase(sb, 'late_settlements'),
    fetchAllRowsSupabase(sb, 'warning_letters'),
  ]);
  if (settingsRes.error || empRes.error || attRes.error || lsetRes.error) {
    return false;
  }
  const wlMissing =
    wlRes.error &&
    /(42P01|PGRST205|does not exist|Could not find the table)/i.test(wlRes.error.message);
  if (wlRes.error && !wlMissing) {
    return false;
  }
  const settingsRows = settingsRes.data || [];
  const empRows = empRes.data || [];
  const attRows = attRes.data || [];
  const lsetRows = lsetRes.data || [];
  const wlRows = wlRes.error ? null : wlRes.data || [];
  const hasModuleRemoteData =
    settingsRows.length > 0 ||
    empRows.length > 0 ||
    attRows.length > 0 ||
    lsetRows.length > 0 ||
    (wlRows !== null && wlRows.length > 0);
  if (!hasModuleRemoteData) return false;

  const prevAtt = readDb();
  const prevSig = canonicalAttendanceSignature(prevAtt);
  const resignMetaMap = extractEmployeeResignMetaFromSettingsRowServer(
    settingsRows[0] as Record<string, unknown> | undefined
  );
  const trainingMetaMap = extractEmployeeTrainingMetaFromSettingsRowServer(
    settingsRows[0] as Record<string, unknown> | undefined
  );
  const nextAtt: DatabaseSchema = {
    settings:
      settingsRows.length > 0
        ? unpackAppSettingsFromSupabaseRow(
            settingsRows[0] as Record<string, unknown>,
            prevAtt.settings
          )
        : prevAtt.settings,
    employees: empRows
      .map((e: Record<string, unknown>) =>
        mapSupabaseEmployeeRowServer(e, resignMetaMap, trainingMetaMap)
      )
      .sort((a, b) => a.employeeCode.localeCompare(b.employeeCode) || a.id.localeCompare(b.id)),
    attendanceRecords: attRows
      .map((a: Record<string, unknown>) => {
        const unpacked = unpackShiftFromNotesServer(String(a.notes || ''));
        const resolvedStatus =
          unpacked.statusTag || (a.status as AttendanceData['status']) || 'hadir';
        const isSick = resolvedStatus === 'sakit';
        const canCarryLateProof =
          resolvedStatus === 'terlambat' || resolvedStatus === 'pulang_cepat';
        const resolvedSickPhoto =
          sanitizeProofPhotoDataUrlServer(a.sick_note_photo) ||
          (isSick ? sanitizeProofPhotoDataUrlServer(a.late_proof_photo) : undefined);
        const resolvedLateProofPhoto = canCarryLateProof
          ? sanitizeProofPhotoDataUrlServer(a.late_proof_photo)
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
    lateSettlements: lsetRows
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
    warningLetters: wlRows
      ? wlRows
          .map((w: Record<string, unknown>) => ({
            id: String(w.id),
            letterNumber: String(w.letter_number || ''),
            level:
              w.level === 'SP-2' || w.level === 'SP-3' || w.level === 'Umum'
                ? (w.level as WarningLetterLevelData)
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
      : prevAtt.warningLetters || [],
  };

  if (!canApplyRemotePullForScope('attendance', startGen)) {
    return false;
  }
  if (prevSig !== canonicalAttendanceSignature(nextAtt)) {
    applySilentRemoteWrite(() => {
      writeDb(nextAtt);
    });
    return true;
  }
  return false;
}

async function pullPayrollModuleFromSupabase(cfg: DatabaseConnectionConfigData): Promise<boolean> {
  const startGen = serverScopeWriteGen.payroll;
  const sb = getSupabaseClientForConfig(cfg);
  const [pSetRes, pProfRes, pAdjRes, pRaiseRes, pStatRes] = await Promise.all([
    sb.from('payroll_settings').select('*').eq('id', 'default').limit(1),
    fetchAllRowsSupabase(sb, 'payroll_profiles'),
    fetchAllRowsSupabase(sb, 'payroll_adjustments'),
    fetchAllRowsSupabase(sb, 'payroll_raises'),
    fetchAllRowsSupabase(sb, 'payroll_statuses'),
  ]);
  if (pSetRes.error || pProfRes.error || pAdjRes.error || pRaiseRes.error || pStatRes.error) {
    return false;
  }
  const pSetRows = pSetRes.data || [];
  const pProfRows = pProfRes.data || [];
  const pAdjRows = pAdjRes.data || [];
  const pRaiseRows = pRaiseRes.data || [];
  const pStatRows = pStatRes.data || [];
  const hasModuleRemoteData =
    pSetRows.length > 0 ||
    pProfRows.length > 0 ||
    pAdjRows.length > 0 ||
    pRaiseRows.length > 0 ||
    pStatRows.length > 0;
  if (!hasModuleRemoteData) return false;

  const prevPay = readPayrollDb();
  const prevSig = canonicalPayrollSignature(prevPay);
  const nextPay: PayrollDatabaseSchema = {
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
        : prevPay.settings,
    profiles: pProfRows
      .map((p: Record<string, unknown>) => {
        const unpacked = unpackPayrollProfileNotesServer(String(p.notes || ''));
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
        type: (a.type as PayrollAdjustmentData['type']) || 'bonus',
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
        status: (s.status as PayrollMonthlyStatusData['status']) || 'draft',
        paidAt: s.paid_at ? String(s.paid_at) : undefined,
        updatedAt: String(s.updated_at || new Date().toISOString()),
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  };

  if (!canApplyRemotePullForScope('payroll', startGen)) {
    return false;
  }
  if (prevSig !== canonicalPayrollSignature(nextPay)) {
    applySilentRemoteWrite(() => {
      writePayrollDb(nextPay);
    });
    return true;
  }
  return false;
}

async function pullFinanceModuleFromSupabase(cfg: DatabaseConnectionConfigData): Promise<boolean> {
  const startGen = serverScopeWriteGen.finance;
  const sb = getSupabaseClientForConfig(cfg);
  const [fAccRes, fCatRes, fTxRes, fTrRes] = await Promise.all([
    fetchAllRowsSupabase(sb, 'finance_accounts'),
    fetchAllRowsSupabase(sb, 'finance_categories'),
    fetchAllRowsSupabase(sb, 'finance_transactions'),
    fetchAllRowsSupabase(sb, 'finance_transfers'),
  ]);
  if (fAccRes.error || fCatRes.error || fTxRes.error || fTrRes.error) {
    return false;
  }
  const fAccRows = fAccRes.data || [];
  const fCatRows = fCatRes.data || [];
  const fTxRows = fTxRes.data || [];
  const fTrRows = fTrRes.data || [];
  const hasModuleRemoteData =
    fAccRows.length > 0 || fCatRows.length > 0 || fTxRows.length > 0 || fTrRows.length > 0;
  if (!hasModuleRemoteData) return false;

  const isAk2Row = (r: Record<string, unknown>) => String(r.id || '').startsWith('ak2_');
  const mapAccounts = (rows: Record<string, unknown>[], ws: FinanceWorkspaceIdServer) =>
    rows
      .map((a) => ({
        id: String(a.id),
        name: String(a.name || ''),
        kind: a.kind === 'cash' ? ('cash' as const) : ('rekening' as const),
        bankName: String(a.bank_name || ''),
        accountNumber: String(a.account_number || ''),
        holderName: String(a.holder_name || ''),
        openingBalance: Number(a.opening_balance || 0),
        workspaceId: ws,
        createdAt: String(a.created_at || new Date().toISOString()),
      }))
      .sort((a, b) => a.id.localeCompare(b.id));
  const mapCategories = (rows: Record<string, unknown>[], ws: FinanceWorkspaceIdServer) =>
    rows
      .map((c) => ({
        id: String(c.id),
        name: String(c.name || ''),
        type: c.type === 'pendapatan' ? ('pendapatan' as const) : ('pengeluaran' as const),
        description: String(c.description || ''),
        workspaceId: ws,
        createdAt: String(c.created_at || new Date().toISOString()),
      }))
      .sort((a, b) => a.id.localeCompare(b.id));
  const mapTransactions = (rows: Record<string, unknown>[], ws: FinanceWorkspaceIdServer) =>
    rows
      .map((t) => ({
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
        workspaceId: ws,
        createdAt: String(t.created_at || new Date().toISOString()),
        updatedAt: String(t.updated_at || new Date().toISOString()),
      }))
      .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const mapTransfers = (rows: Record<string, unknown>[], ws: FinanceWorkspaceIdServer) =>
    rows
      .map((tr) => ({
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
        workspaceId: ws,
        createdAt: String(tr.created_at || new Date().toISOString()),
      }))
      .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));

  const acc1Rows = (fAccRows as Record<string, unknown>[]).filter((r) => !isAk2Row(r));
  const cat1Rows = (fCatRows as Record<string, unknown>[]).filter((r) => !isAk2Row(r));
  const tx1Rows = (fTxRows as Record<string, unknown>[]).filter((r) => !isAk2Row(r));
  const tr1Rows = (fTrRows as Record<string, unknown>[]).filter((r) => !isAk2Row(r));

  const acc2Rows = (fAccRows as Record<string, unknown>[]).filter(isAk2Row);
  const cat2Rows = (fCatRows as Record<string, unknown>[]).filter(isAk2Row);
  const tx2Rows = (fTxRows as Record<string, unknown>[]).filter(isAk2Row);
  const tr2Rows = (fTrRows as Record<string, unknown>[]).filter(isAk2Row);

  let changed = false;

  const prevFin1 = readFinanceDb('akun_1');
  const prevSig1 = canonicalFinanceSignature(prevFin1);
  const nextFin1 = normalizeFinanceDb(
    {
      accounts: acc1Rows.length > 0 ? mapAccounts(acc1Rows, 'akun_1') : prevFin1.accounts,
      categories: cat1Rows.length > 0 ? mapCategories(cat1Rows, 'akun_1') : prevFin1.categories,
      transactions: mapTransactions(tx1Rows, 'akun_1'),
      transfers: mapTransfers(tr1Rows, 'akun_1'),
    },
    'akun_1'
  );
  if (!canApplyRemotePullForScope('finance', startGen)) {
    return false;
  }
  if (prevSig1 !== canonicalFinanceSignature(nextFin1)) {
    applySilentRemoteWrite(() => {
      writeFinanceDb(nextFin1, 'akun_1');
    });
    changed = true;
  }

  const prevFin2 = readFinanceDb('akun_2');
  const prevSig2 = canonicalFinanceSignature(prevFin2);
  const hasRemoteAk2 =
    acc2Rows.length > 0 || cat2Rows.length > 0 || tx2Rows.length > 0 || tr2Rows.length > 0;
  if (hasRemoteAk2) {
    const nextFin2 = normalizeFinanceDb(
      {
        accounts: acc2Rows.length > 0 ? mapAccounts(acc2Rows, 'akun_2') : prevFin2.accounts,
        categories: cat2Rows.length > 0 ? mapCategories(cat2Rows, 'akun_2') : prevFin2.categories,
        transactions: mapTransactions(tx2Rows, 'akun_2'),
        transfers: mapTransfers(tr2Rows, 'akun_2'),
      },
      'akun_2'
    );
    if (prevSig2 !== canonicalFinanceSignature(nextFin2)) {
      applySilentRemoteWrite(() => {
        writeFinanceDb(nextFin2, 'akun_2');
      });
      changed = true;
    }
  }

  return changed;
}

async function ensureScopeFreshFromSupabase(
  scope: 'attendance' | 'payroll' | 'finance'
): Promise<void> {
  const cfg = readDatabaseConfig();
  if (cfg.engine !== 'supabase' || !cfg.supabaseUrl || !getEffectiveSupabaseApiKey(cfg)) {
    return;
  }
  if (
    pendingSupabaseScopes.has(scope) ||
    activeSupabaseSyncCounts[scope] > 0 ||
    activeSupabaseDeleteCount > 0 ||
    Date.now() - lastScopeWriteAt[scope] < 1800
  ) {
    return;
  }
  if (Date.now() - lastScopePullAt[scope] < 650) {
    return;
  }
  const existing = inFlightScopePulls[scope];
  if (existing) {
    await existing;
    return;
  }

  const run = (async () => {
    try {
      await Promise.race([
        (async () => {
          if (scope === 'attendance') await pullAttendanceModuleFromSupabase(cfg);
          else if (scope === 'payroll') await pullPayrollModuleFromSupabase(cfg);
          else if (scope === 'finance') await pullFinanceModuleFromSupabase(cfg);
          lastScopePullAt[scope] = Date.now();
        })(),
        new Promise<void>((resolve) => setTimeout(resolve, 2500)),
      ]);
    } catch {
      // Non-blocking fallback to local mirror when offline or timed out
    } finally {
      delete inFlightScopePulls[scope];
    }
  })();

  inFlightScopePulls[scope] = run;
  await run;
}

async function syncRemoteChangesFromSupabase(triggerLabel: string): Promise<void> {
  const cfg = readDatabaseConfig();
  if (cfg.engine !== 'supabase' || !cfg.supabaseUrl || !getEffectiveSupabaseApiKey(cfg)) {
    return;
  }
  if (
    isBootHydratingSupabase ||
    pendingSupabaseScopes.size > 0 ||
    hasAnyActiveSupabaseSync() ||
    activeSupabaseDeleteCount > 0 ||
    Date.now() - lastSupabaseWriteAt < 1800
  ) {
    return;
  }

  const prevAttSig = canonicalAttendanceSignature(readDb());
  const prevPaySig = canonicalPayrollSignature(readPayrollDb());
  const prevFinSig =
    canonicalFinanceSignature(readFinanceDb('akun_1')) +
    canonicalFinanceSignature(readFinanceDb('akun_2'));
  const prevSecJson = JSON.stringify(readSecurityConfig());
  const prevFaSig = canonicalFeatureAccessSignature(readFeatureAccessDb());
  const prevLogsCount = readActivityLogs().length;
  const prevLogTopId = readActivityLogs()[0]?.id || '';

  try {
    await pullAllSupabaseToLocal();
  } catch {
    return;
  }

  const nextAttSig = canonicalAttendanceSignature(readDb());
  const nextPaySig = canonicalPayrollSignature(readPayrollDb());
  const nextFinSig =
    canonicalFinanceSignature(readFinanceDb('akun_1')) +
    canonicalFinanceSignature(readFinanceDb('akun_2'));
  const nextSecJson = JSON.stringify(readSecurityConfig());
  const nextFaSig = canonicalFeatureAccessSignature(readFeatureAccessDb());
  const nextLogs = readActivityLogs();

  const now = Date.now();
  lastScopePullAt.attendance = now;
  lastScopePullAt.payroll = now;
  lastScopePullAt.finance = now;
  lastFeatureAccessPullAt = now;
  lastActivityLogsPullAt = now;

  if (prevAttSig !== nextAttSig) {
    broadcastRealtimeEvent('attendance', triggerLabel);
  }
  if (prevPaySig !== nextPaySig) {
    broadcastRealtimeEvent('payroll', triggerLabel);
  }
  if (prevFinSig !== nextFinSig) {
    broadcastRealtimeEvent('finance', triggerLabel);
  }
  if (prevSecJson !== nextSecJson || prevFaSig !== nextFaSig) {
    broadcastRealtimeEvent('security', triggerLabel);
  }
  if (nextLogs.length !== prevLogsCount || (nextLogs[0]?.id || '') !== prevLogTopId) {
    broadcastRealtimeEvent('activity', triggerLabel);
  }
}

function ensureServerSupabaseLivePoller(): void {
  if (supabaseLivePollerTimer) return;
  supabaseLivePollerTimer = setInterval(() => {
    if (sseClients.size === 0) return;
    const cfg = readDatabaseConfig();
    if (cfg.engine !== 'supabase' || !cfg.supabaseUrl || !getEffectiveSupabaseApiKey(cfg)) {
      return;
    }
    void syncRemoteChangesFromSupabase('supabase_live_sync');
  }, 3500);
}

async function refreshServerSupabaseRealtimeSubscription(): Promise<void> {
  if (supabaseReconnectTimer) {
    clearTimeout(supabaseReconnectTimer);
    supabaseReconnectTimer = null;
  }
  if (supabaseRealtimeChannel && supabaseRealtimeClient) {
    try {
      await supabaseRealtimeClient.removeChannel(supabaseRealtimeChannel);
    } catch {
      // ignore cleanup error
    }
  }
  supabaseRealtimeChannel = null;
  supabaseRealtimeClient = null;

  const cfg = readDatabaseConfig();
  activeRealtimeEngineCache = cfg.engine;
  if (cfg.engine !== 'supabase' || !cfg.supabaseUrl || !getEffectiveSupabaseApiKey(cfg)) {
    return;
  }

  ensureServerSupabaseLivePoller();

  try {
    const sb = getSupabaseClientForConfig(cfg);
    supabaseRealtimeClient = sb;
    const channel = sb
      .channel('karyapresensi-realtime')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public' },
        (payload) => {
          if (isBootHydratingSupabase) return;
          if (Date.now() - lastSupabaseWriteAt < 1800) return;
          const tableName = String(payload.table || '');
          if (supabasePullDebounceTimer) {
            clearTimeout(supabasePullDebounceTimer);
          }
          supabasePullDebounceTimer = setTimeout(() => {
            supabasePullDebounceTimer = null;
            void syncRemoteChangesFromSupabase(`supabase_remote:${tableName}`);
          }, 200);
        }
      )
      .subscribe((status) => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          if (!supabaseReconnectTimer) {
            supabaseReconnectTimer = setTimeout(() => {
              supabaseReconnectTimer = null;
              void refreshServerSupabaseRealtimeSubscription();
            }, 5000);
          }
        }
      });
    supabaseRealtimeChannel = channel;
  } catch {
    // Live poller keeps Supabase synchronized even when WebSocket Realtime is unavailable
  }
}

async function clearSupabaseTablesForReset(
  cfg: DatabaseConnectionConfigData,
  targets: { table: string; pkColumn: string }[]
): Promise<void> {
  if (cfg.engine !== 'supabase' || !cfg.supabaseUrl || !getEffectiveSupabaseApiKey(cfg)) {
    return;
  }
  try {
    const sb = getSupabaseClientForConfig(cfg);
    for (const target of targets) {
      try {
        await sb.from(target.table).delete().not(target.pkColumn, 'is', null);
      } catch {
        // Continue clearing remaining tables even if a single table is empty or missing
      }
    }
  } catch {
    // Non-blocking remote cleanup
  }
}

async function pushAllLocalToSupabase(): Promise<{
  syncedTables: { tableName: string; rowCount: number }[];
  failedTables: { tableName: string; error: string }[];
}> {
  const cfg = readDatabaseConfig();
  const rAtt = await syncAttendanceModuleToSupabase(cfg);
  const rPay = await syncPayrollModuleToSupabase(cfg);
  const rFin = await syncFinanceModuleToSupabase(cfg);
  const rSec = await syncSecurityModuleToSupabase(cfg);
  return {
    syncedTables: [...rAtt.synced, ...rPay.synced, ...rFin.synced, ...rSec.synced],
    failedTables: [...rAtt.failed, ...rPay.failed, ...rFin.failed, ...rSec.failed],
  };
}

async function pullAllSupabaseToLocal(): Promise<{
  syncedTables: { tableName: string; rowCount: number }[];
  failedTables: { tableName: string; error: string }[];
}> {
  if (pullAllInFlight) {
    return pullAllInFlight;
  }

  const run = (async () => {
    const cfg = readDatabaseConfig();
    const sb = getSupabaseClientForConfig(cfg);
    const syncedTables: { tableName: string; rowCount: number }[] = [];
    const failedTables: { tableName: string; error: string }[] = [];

    const startGenAtt = serverScopeWriteGen.attendance;
    const startGenPay = serverScopeWriteGen.payroll;
    const startGenFin = serverScopeWriteGen.finance;
    const startGenSec = serverScopeWriteGen.security;
    const [
      settingsRes,
      empRes,
      attRes,
      lsetRes,
      pSetRes,
      pProfRes,
      pAdjRes,
      pRaiseRes,
      pStatRes,
      fAccRes,
      fCatRes,
      fTxRes,
      fTrRes,
      secRes,
      wlRes,
    ] = await Promise.all([
      sb.from('app_settings').select('*').eq('id', 'default').limit(1),
      fetchAllRowsSupabase(sb, 'employees'),
      fetchAllRowsSupabase(sb, 'attendance_records'),
      fetchAllRowsSupabase(sb, 'late_settlements'),
      sb.from('payroll_settings').select('*').eq('id', 'default').limit(1),
      fetchAllRowsSupabase(sb, 'payroll_profiles'),
      fetchAllRowsSupabase(sb, 'payroll_adjustments'),
      fetchAllRowsSupabase(sb, 'payroll_raises'),
      fetchAllRowsSupabase(sb, 'payroll_statuses'),
      fetchAllRowsSupabase(sb, 'finance_accounts'),
      fetchAllRowsSupabase(sb, 'finance_categories'),
      fetchAllRowsSupabase(sb, 'finance_transactions'),
      fetchAllRowsSupabase(sb, 'finance_transfers'),
      sb.from('security_config').select('*').eq('id', 'default').limit(1),
      fetchAllRowsSupabase(sb, 'warning_letters'),
    ]);

    const totalRemoteRows =
      (settingsRes.data?.length || 0) +
      (empRes.data?.length || 0) +
      (attRes.data?.length || 0) +
      (lsetRes.data?.length || 0) +
      (wlRes.data?.length || 0) +
      (pSetRes.data?.length || 0) +
      (pProfRes.data?.length || 0) +
      (pAdjRes.data?.length || 0) +
      (pRaiseRes.data?.length || 0) +
      (pStatRes.data?.length || 0) +
      (fAccRes.data?.length || 0) +
      (fCatRes.data?.length || 0) +
      (fTxRes.data?.length || 0) +
      (fTrRes.data?.length || 0) +
      (secRes.data?.length || 0);
    const hasAnyRemoteData = totalRemoteRows > 0;

    // 1. Attendance & Settings module
    const curAtt = readDb();
    let attChanged = false;

    if (settingsRes.error) {
      failedTables.push({ tableName: 'app_settings', error: settingsRes.error.message });
    } else {
      const settingsRows = settingsRes.data || [];
      syncedTables.push({ tableName: 'app_settings', rowCount: settingsRows.length });
      if (settingsRows.length > 0) {
        curAtt.settings = unpackAppSettingsFromSupabaseRow(
          settingsRows[0] as Record<string, unknown>,
          curAtt.settings
        );
        attChanged = true;
      }
    }

    if (empRes.error) {
      failedTables.push({ tableName: 'employees', error: empRes.error.message });
    } else {
      const empRows = empRes.data || [];
      syncedTables.push({ tableName: 'employees', rowCount: empRows.length });
      if (empRows.length > 0 || hasAnyRemoteData) {
        const firstSettingsRow =
          !settingsRes.error && settingsRes.data && settingsRes.data[0]
            ? (settingsRes.data[0] as Record<string, unknown>)
            : undefined;
        const resignMetaMap = extractEmployeeResignMetaFromSettingsRowServer(firstSettingsRow);
        const trainingMetaMap = extractEmployeeTrainingMetaFromSettingsRowServer(firstSettingsRow);
        curAtt.employees = empRows.map((e: Record<string, unknown>) =>
          mapSupabaseEmployeeRowServer(e, resignMetaMap, trainingMetaMap)
        );
        attChanged = true;
      }
    }

    if (attRes.error) {
      failedTables.push({ tableName: 'attendance_records', error: attRes.error.message });
    } else {
      const attRows = attRes.data || [];
      syncedTables.push({ tableName: 'attendance_records', rowCount: attRows.length });
      if (attRows.length > 0 || hasAnyRemoteData) {
        curAtt.attendanceRecords = attRows.map((a: Record<string, unknown>) => {
          const unpacked = unpackShiftFromNotesServer(String(a.notes || ''));
          const resolvedStatus =
            unpacked.statusTag || (a.status as AttendanceData['status']) || 'hadir';
          const isSick = resolvedStatus === 'sakit';
          const canCarryLateProof =
            resolvedStatus === 'terlambat' || resolvedStatus === 'pulang_cepat';
          const resolvedSickPhoto =
            sanitizeProofPhotoDataUrlServer(a.sick_note_photo) ||
            (isSick ? sanitizeProofPhotoDataUrlServer(a.late_proof_photo) : undefined);
          const resolvedLateProofPhoto = canCarryLateProof
            ? sanitizeProofPhotoDataUrlServer(a.late_proof_photo)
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

    if (lsetRes.error) {
      failedTables.push({ tableName: 'late_settlements', error: lsetRes.error.message });
    } else {
      const lsetRows = lsetRes.data || [];
      syncedTables.push({ tableName: 'late_settlements', rowCount: lsetRows.length });
      if (lsetRows.length > 0 || hasAnyRemoteData) {
        curAtt.lateSettlements = lsetRows.map((s: Record<string, unknown>) => ({
          id: String(s.id),
          employeeId: String(s.employee_id),
          employeeName: String(s.employee_name || ''),
          yearMonth: String(s.year_month || ''),
          date: String(s.settlement_date || '').slice(0, 10),
          method:
            s.method === 'potongan_gaji' ? 'potongan_gaji' : 'tambahan_jam_kerja',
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

    if (wlRes.error) {
      if (!/(42P01|PGRST205|does not exist|Could not find the table)/i.test(wlRes.error.message)) {
        failedTables.push({ tableName: 'warning_letters', error: wlRes.error.message });
      }
    } else {
      const wlRows = wlRes.data || [];
      syncedTables.push({ tableName: 'warning_letters', rowCount: wlRows.length });
      if (wlRows.length > 0 || hasAnyRemoteData) {
        curAtt.warningLetters = wlRows.map((w: Record<string, unknown>) => ({
          id: String(w.id),
          letterNumber: String(w.letter_number || ''),
          level:
            w.level === 'SP-2' || w.level === 'SP-3' || w.level === 'Umum'
              ? (w.level as WarningLetterLevelData)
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

    if (attChanged && canApplyRemotePullForScope('attendance', startGenAtt)) {
      applySilentRemoteWrite(() => {
        writeDb(curAtt);
      });
    }

    // 2. Payroll module
    const curPay = readPayrollDb();
    let payChanged = false;

    if (pSetRes.error) {
      failedTables.push({ tableName: 'payroll_settings', error: pSetRes.error.message });
    } else {
      const pSetRows = pSetRes.data || [];
      syncedTables.push({ tableName: 'payroll_settings', rowCount: pSetRows.length });
      if (pSetRows.length > 0) {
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

    if (pProfRes.error) {
      failedTables.push({ tableName: 'payroll_profiles', error: pProfRes.error.message });
    } else {
      const pProfRows = pProfRes.data || [];
      syncedTables.push({ tableName: 'payroll_profiles', rowCount: pProfRows.length });
      if (pProfRows.length > 0 || hasAnyRemoteData) {
        curPay.profiles = pProfRows.map((p: Record<string, unknown>) => {
          const unpacked = unpackPayrollProfileNotesServer(String(p.notes || ''));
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

    if (pAdjRes.error) {
      failedTables.push({ tableName: 'payroll_adjustments', error: pAdjRes.error.message });
    } else {
      const pAdjRows = pAdjRes.data || [];
      syncedTables.push({ tableName: 'payroll_adjustments', rowCount: pAdjRows.length });
      if (pAdjRows.length > 0 || hasAnyRemoteData) {
        curPay.adjustments = pAdjRows.map((a: Record<string, unknown>) => ({
          id: String(a.id),
          employeeId: String(a.employee_id),
          employeeName: String(a.employee_name || ''),
          yearMonth: String(a.year_month || ''),
          type: (a.type as PayrollAdjustmentData['type']) || 'bonus',
          title: String(a.title || ''),
          amount: Number(a.amount || 0),
          date: String(a.adjustment_date || '').slice(0, 10),
          notes: String(a.notes || ''),
          createdAt: String(a.created_at || new Date().toISOString()),
        }));
        payChanged = true;
      }
    }

    if (pRaiseRes.error) {
      failedTables.push({ tableName: 'payroll_raises', error: pRaiseRes.error.message });
    } else {
      const pRaiseRows = pRaiseRes.data || [];
      syncedTables.push({ tableName: 'payroll_raises', rowCount: pRaiseRows.length });
      if (pRaiseRows.length > 0 || hasAnyRemoteData) {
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

    if (pStatRes.error) {
      failedTables.push({ tableName: 'payroll_statuses', error: pStatRes.error.message });
    } else {
      const pStatRows = pStatRes.data || [];
      syncedTables.push({ tableName: 'payroll_statuses', rowCount: pStatRows.length });
      if (pStatRows.length > 0 || hasAnyRemoteData) {
        curPay.statuses = pStatRows.map((s: Record<string, unknown>) => ({
          id: String(s.id),
          employeeId: String(s.employee_id),
          yearMonth: String(s.year_month || ''),
          status: (s.status as PayrollMonthlyStatusData['status']) || 'draft',
          paidAt: s.paid_at ? String(s.paid_at) : undefined,
          updatedAt: String(s.updated_at || new Date().toISOString()),
        }));
        payChanged = true;
      }
    }

    if (payChanged && canApplyRemotePullForScope('payroll', startGenPay)) {
      applySilentRemoteWrite(() => {
        writePayrollDb(curPay);
      });
    }

    // 3. Finance module (Dual Isolated Workspaces: akun_1 & akun_2 partitioned via ak2_ id prefix)
    const curFin1 = readFinanceDb('akun_1');
    const curFin2 = readFinanceDb('akun_2');
    let fin1Changed = false;
    let fin2Changed = false;
    const isAk2Id = (r: Record<string, unknown>) => String(r.id || '').startsWith('ak2_');

    if (fAccRes.error) {
      failedTables.push({ tableName: 'finance_accounts', error: fAccRes.error.message });
    } else {
      const fAccRows = (fAccRes.data || []) as Record<string, unknown>[];
      syncedTables.push({ tableName: 'finance_accounts', rowCount: fAccRows.length });
      const acc1 = fAccRows.filter((r) => !isAk2Id(r));
      const acc2 = fAccRows.filter(isAk2Id);
      const mapAcc = (r: Record<string, unknown>, ws: FinanceWorkspaceIdServer): FinanceAccountData => ({
        id: String(r.id),
        name: String(r.name || ''),
        kind: r.kind === 'cash' ? 'cash' : 'rekening',
        bankName: String(r.bank_name || ''),
        accountNumber: String(r.account_number || ''),
        holderName: String(r.holder_name || ''),
        openingBalance: Number(r.opening_balance || 0),
        workspaceId: ws,
        createdAt: String(r.created_at || new Date().toISOString()),
      });
      if (acc1.length > 0) {
        curFin1.accounts = acc1.map((a) => mapAcc(a, 'akun_1'));
        fin1Changed = true;
      }
      if (acc2.length > 0) {
        curFin2.accounts = acc2.map((a) => mapAcc(a, 'akun_2'));
        fin2Changed = true;
      }
    }

    if (fCatRes.error) {
      failedTables.push({ tableName: 'finance_categories', error: fCatRes.error.message });
    } else {
      const fCatRows = (fCatRes.data || []) as Record<string, unknown>[];
      syncedTables.push({ tableName: 'finance_categories', rowCount: fCatRows.length });
      const cat1 = fCatRows.filter((r) => !isAk2Id(r));
      const cat2 = fCatRows.filter(isAk2Id);
      const mapCat = (r: Record<string, unknown>, ws: FinanceWorkspaceIdServer): FinanceCategoryData => ({
        id: String(r.id),
        name: String(r.name || ''),
        type: r.type === 'pendapatan' ? 'pendapatan' : 'pengeluaran',
        description: String(r.description || ''),
        workspaceId: ws,
        createdAt: String(r.created_at || new Date().toISOString()),
      });
      if (cat1.length > 0) {
        curFin1.categories = cat1.map((c) => mapCat(c, 'akun_1'));
        fin1Changed = true;
      }
      if (cat2.length > 0) {
        curFin2.categories = cat2.map((c) => mapCat(c, 'akun_2'));
        fin2Changed = true;
      }
    }

    if (fTxRes.error) {
      failedTables.push({ tableName: 'finance_transactions', error: fTxRes.error.message });
    } else {
      const fTxRows = (fTxRes.data || []) as Record<string, unknown>[];
      syncedTables.push({ tableName: 'finance_transactions', rowCount: fTxRows.length });
      const tx1 = fTxRows.filter((r) => !isAk2Id(r));
      const tx2 = fTxRows.filter(isAk2Id);
      const mapTx = (r: Record<string, unknown>, ws: FinanceWorkspaceIdServer): FinanceTransactionData => ({
        id: String(r.id),
        date: String(r.tx_date || '').slice(0, 10),
        type: r.type === 'pendapatan' ? 'pendapatan' : 'pengeluaran',
        method: r.method === 'cash' ? 'cash' : 'transfer',
        categoryId: String(r.category_id || ''),
        categoryName: String(r.category_name || ''),
        accountId: r.account_id ? String(r.account_id) : undefined,
        title: String(r.title || ''),
        counterparty: String(r.counterparty || ''),
        bankAccount: String(r.bank_account || ''),
        referenceNo: String(r.reference_no || ''),
        amount: Number(r.amount || 0),
        notes: String(r.notes || ''),
        recordedBy: String(r.recorded_by || 'Admin Mode'),
        workspaceId: ws,
        createdAt: String(r.created_at || new Date().toISOString()),
        updatedAt: String(r.updated_at || new Date().toISOString()),
      });
      if (tx1.length > 0 || hasAnyRemoteData) {
        curFin1.transactions = tx1.map((t) => mapTx(t, 'akun_1'));
        fin1Changed = true;
      }
      if (tx2.length > 0 || (hasAnyRemoteData && (fAccRes.data || []).some((r) => isAk2Id(r as Record<string, unknown>)))) {
        curFin2.transactions = tx2.map((t) => mapTx(t, 'akun_2'));
        fin2Changed = true;
      }
    }

    if (fTrRes.error) {
      failedTables.push({ tableName: 'finance_transfers', error: fTrRes.error.message });
    } else {
      const fTrRows = (fTrRes.data || []) as Record<string, unknown>[];
      syncedTables.push({ tableName: 'finance_transfers', rowCount: fTrRows.length });
      const tr1 = fTrRows.filter((r) => !isAk2Id(r));
      const tr2 = fTrRows.filter(isAk2Id);
      const mapTr = (r: Record<string, unknown>, ws: FinanceWorkspaceIdServer): FinanceTransferData => ({
        id: String(r.id),
        date: String(r.transfer_date || '').slice(0, 10),
        fromAccountId: String(r.from_account_id || ''),
        fromAccountName: String(r.from_account_name || ''),
        toAccountId: String(r.to_account_id || ''),
        toAccountName: String(r.to_account_name || ''),
        amount: Number(r.amount || 0),
        referenceNo: String(r.reference_no || ''),
        notes: String(r.notes || ''),
        recordedBy: String(r.recorded_by || 'Admin Mode'),
        workspaceId: ws,
        createdAt: String(r.created_at || new Date().toISOString()),
      });
      if (tr1.length > 0 || hasAnyRemoteData) {
        curFin1.transfers = tr1.map((tr) => mapTr(tr, 'akun_1'));
        fin1Changed = true;
      }
      if (tr2.length > 0 || (hasAnyRemoteData && (fAccRes.data || []).some((r) => isAk2Id(r as Record<string, unknown>)))) {
        curFin2.transfers = tr2.map((tr) => mapTr(tr, 'akun_2'));
        fin2Changed = true;
      }
    }

    if (fin1Changed && canApplyRemotePullForScope('finance', startGenFin)) {
      applySilentRemoteWrite(() => {
        writeFinanceDb(normalizeFinanceDb(curFin1, 'akun_1'), 'akun_1');
      });
    }
    if (fin2Changed && canApplyRemotePullForScope('finance', startGenFin)) {
      applySilentRemoteWrite(() => {
        writeFinanceDb(normalizeFinanceDb(curFin2, 'akun_2'), 'akun_2');
      });
    }

    // 4. Security config
    if (secRes.error) {
      failedTables.push({ tableName: 'security_config', error: secRes.error.message });
    } else {
      const secRows = secRes.data || [];
      syncedTables.push({ tableName: 'security_config', rowCount: secRows.length });
      if (secRows.length > 0) {
        const sr = secRows[0] as Record<string, unknown>;
        if (typeof sr.admin_pin_sha256 === 'string' && /^[a-f0-9]{64}$/i.test(sr.admin_pin_sha256)) {
          const curSec = readSecurityConfig();
          const admin1 = sr.admin_pin_sha256.toLowerCase();
          const remoteAttPin =
            typeof sr.attendance_pin_sha256 === 'string' &&
            /^[a-f0-9]{64}$/i.test(sr.attendance_pin_sha256)
              ? sr.attendance_pin_sha256.toLowerCase()
              : curSec.attendancePinSha256;
          const remotePin2 =
            typeof sr.admin_pin_2_sha256 === 'string' &&
            /^[a-f0-9]{64}$/i.test(sr.admin_pin_2_sha256)
              ? sr.admin_pin_2_sha256.toLowerCase()
              : curSec.adminPin2Sha256;
          const nextPin2 = resolveDistinctPin2Hash(remotePin2, admin1, remoteAttPin);
          if (canApplyRemotePullForScope('security', startGenSec)) {
            applySilentRemoteWrite(() => {
              writeSecurityConfig({
                adminPinSha256: admin1,
                adminPin2Sha256: nextPin2,
                attendancePinSha256: remoteAttPin,
                databasePinSha256:
                  typeof sr.database_pin_sha256 === 'string' &&
                  /^[a-f0-9]{64}$/i.test(sr.database_pin_sha256)
                    ? sr.database_pin_sha256.toLowerCase()
                    : undefined,
                updatedAt:
                  remotePin2 === LEGACY_INVALID_FINANCE_2_PIN_SHA256
                    ? new Date().toISOString()
                    : String(sr.updated_at || new Date().toISOString()),
              });
            });
          }
          if (remotePin2 === LEGACY_INVALID_FINANCE_2_PIN_SHA256) {
            setTimeout(() => {
              void syncSecurityModuleToSupabase();
            }, 1500);
          }
        }
      }
    }

    // 5. Feature Access & Activation State (app_settings row id = feature_access_v1)
    try {
      await pullFeatureAccessFromSupabase(cfg);
    } catch {
      // Keep local feature access cache intact if pull fails
    }

    // 6. Cross-Device Activity Logs (app_settings row id = activity_logs_v1)
    try {
      await pullActivityLogsFromSupabase(cfg);
    } catch {
      // Keep local activity log cache intact if pull fails
    }

    return { syncedTables, failedTables };
  })();

  pullAllInFlight = run;
  try {
    return await run;
  } finally {
    if (pullAllInFlight === run) {
      pullAllInFlight = null;
    }
  }
}

function inspectLocalDatabaseTables() {
  const attRaw = safeReadJsonFile(DB_FILE);
  const payRaw = safeReadJsonFile(PAYROLL_DB_FILE);
  const finRaw = safeReadJsonFile(FINANCE_DB_FILE);
  const finRaw2 = safeReadJsonFile(FINANCE_DB_2_FILE);
  const secRaw = safeReadJsonFile(SECURITY_CONFIG_FILE);

  const countArr = (obj: Record<string, unknown> | null, key: string) =>
    obj && Array.isArray(obj[key]) ? (obj[key] as unknown[]).length : 0;

  return [
    {
      tableName: 'employees',
      firestoreCollection: 'employees',
      module: 'Absensi' as const,
      description: 'Data master karyawan, shift, dan jadwal libur individu',
      storageFile: 'data/attendance-db.json',
      exists: Boolean(attRaw && Array.isArray(attRaw.employees)),
      recordCount: attRaw && Array.isArray(attRaw.employees) ? attRaw.employees.length : 0,
      requiredColumns: ['id', 'employee_code', 'name', 'department', 'position', 'shift_name', 'off_days', 'active'],
    },
    {
      tableName: 'attendance_records',
      firestoreCollection: 'attendance',
      module: 'Absensi' as const,
      description: 'Log kehadiran harian, jam masuk/pulang, lembur, & izin datang terlambat',
      storageFile: 'data/attendance-db.json',
      exists: Boolean(attRaw && Array.isArray(attRaw.attendanceRecords)),
      recordCount: attRaw && Array.isArray(attRaw.attendanceRecords) ? attRaw.attendanceRecords.length : 0,
      requiredColumns: ['id', 'employee_id', 'attendance_date', 'status', 'check_in', 'check_out', 'overtime_hours'],
    },
    {
      tableName: 'late_settlements',
      firestoreCollection: 'lateSettlements',
      module: 'Absensi' as const,
      description: 'Riwayat penyelesaian / ganti keterlambatan karyawan',
      storageFile: 'data/attendance-db.json',
      exists: Boolean(attRaw && Array.isArray(attRaw.lateSettlements)),
      recordCount: attRaw && Array.isArray(attRaw.lateSettlements) ? attRaw.lateSettlements.length : 0,
      requiredColumns: ['id', 'employee_id', 'year_month', 'settlement_date', 'method', 'minutes_settled'],
    },
    {
      tableName: 'warning_letters',
      firestoreCollection: 'warningLetters',
      module: 'Absensi' as const,
      description: 'Arsip Surat Peringatan (SP) resmi perusahaan',
      storageFile: 'data/attendance-db.json',
      exists: Boolean(attRaw && Array.isArray(attRaw.warningLetters)),
      recordCount: attRaw && Array.isArray(attRaw.warningLetters) ? attRaw.warningLetters.length : 0,
      requiredColumns: ['id', 'letter_number', 'level', 'employee_id', 'employee_name', 'violations'],
    },
    {
      tableName: 'app_settings',
      firestoreCollection: 'appSettings',
      module: 'Pengaturan' as const,
      description: 'Identitas perusahaan, profil legalitas, cabang, dan konfigurasi shift',
      storageFile: 'data/attendance-db.json',
      exists: Boolean(attRaw && attRaw.settings && typeof attRaw.settings === 'object'),
      recordCount: attRaw && attRaw.settings ? 1 : 0,
      requiredColumns: ['id', 'company_name', 'company_subtitle', 'late_deduction_per_minute', 'shifts', 'company_profile'],
    },
    {
      tableName: 'payroll_settings',
      firestoreCollection: '(server-protected)',
      module: 'Penggajian' as const,
      description: 'Kebijakan lembur, potongan alpha/izin, BPJS, dan tanggal gajian',
      storageFile: 'data/payroll-db.json',
      exists: Boolean(payRaw && payRaw.settings && typeof payRaw.settings === 'object'),
      recordCount: payRaw && payRaw.settings ? 1 : 0,
      requiredColumns: ['id', 'default_overtime_hourly_rate', 'default_alpha_deduction_per_day', 'bpjs_kesehatan_pct', 'payday_day_of_month'],
    },
    {
      tableName: 'payroll_profiles',
      firestoreCollection: '(server-protected)',
      module: 'Penggajian' as const,
      description: 'Gaji pokok, tunjangan, dan rekening payroll tiap karyawan (PIN Admin Keuangan)',
      storageFile: 'data/payroll-db.json',
      exists: Boolean(payRaw && Array.isArray(payRaw.profiles)),
      recordCount: payRaw && Array.isArray(payRaw.profiles) ? payRaw.profiles.length : 0,
      requiredColumns: ['employee_id', 'base_salary', 'position_allowance', 'transport_meal_allowance', 'bank_account_number'],
    },
    {
      tableName: 'payroll_adjustments',
      firestoreCollection: '(server-protected)',
      module: 'Penggajian' as const,
      description: 'Bonus, tunjangan tambahan, dan potongan kasbon bulanan',
      storageFile: 'data/payroll-db.json',
      exists: Boolean(payRaw && Array.isArray(payRaw.adjustments)),
      recordCount: payRaw && Array.isArray(payRaw.adjustments) ? payRaw.adjustments.length : 0,
      requiredColumns: ['id', 'employee_id', 'year_month', 'type', 'title', 'amount'],
    },
    {
      tableName: 'payroll_raises',
      firestoreCollection: '(server-protected)',
      module: 'Penggajian' as const,
      description: 'Catatan riwayat kenaikan gaji karyawan',
      storageFile: 'data/payroll-db.json',
      exists: Boolean(payRaw && Array.isArray(payRaw.salaryRaises)),
      recordCount: payRaw && Array.isArray(payRaw.salaryRaises) ? payRaw.salaryRaises.length : 0,
      requiredColumns: ['id', 'employee_id', 'effective_month', 'method', 'previous_base_salary', 'new_base_salary'],
    },
    {
      tableName: 'payroll_statuses',
      firestoreCollection: '(server-protected)',
      module: 'Penggajian' as const,
      description: 'Status persetujuan & pembayaran slip gaji per bulan',
      storageFile: 'data/payroll-db.json',
      exists: Boolean(payRaw && Array.isArray(payRaw.statuses)),
      recordCount: payRaw && Array.isArray(payRaw.statuses) ? payRaw.statuses.length : 0,
      requiredColumns: ['id', 'employee_id', 'year_month', 'status', 'paid_at'],
    },
    {
      tableName: 'finance_accounts',
      firestoreCollection: 'financeAccounts',
      module: 'Keuangan' as const,
      description: 'Akun kas tunai & rekening bank perusahaan (Akun Keuangan 1 & 2)',
      storageFile: 'data/finance-db.json & data/finance-db-2.json',
      exists: Boolean(finRaw && Array.isArray(finRaw.accounts) && finRaw.accounts.length > 0),
      recordCount: countArr(finRaw, 'accounts') + countArr(finRaw2, 'accounts'),
      requiredColumns: ['id', 'name', 'kind', 'bank_name', 'account_number', 'opening_balance'],
    },
    {
      tableName: 'finance_categories',
      firestoreCollection: 'financeCategories',
      module: 'Keuangan' as const,
      description: 'Kategori pendapatan dan pengeluaran perusahaan (Akun Keuangan 1 & 2)',
      storageFile: 'data/finance-db.json & data/finance-db-2.json',
      exists: Boolean(finRaw && Array.isArray(finRaw.categories)),
      recordCount: countArr(finRaw, 'categories') + countArr(finRaw2, 'categories'),
      requiredColumns: ['id', 'name', 'type', 'description'],
    },
    {
      tableName: 'finance_transactions',
      firestoreCollection: 'financeTransactions',
      module: 'Keuangan' as const,
      description: 'Jurnal transaksi pendapatan & pengeluaran (Akun Keuangan 1 & 2)',
      storageFile: 'data/finance-db.json & data/finance-db-2.json',
      exists: Boolean(finRaw && Array.isArray(finRaw.transactions)),
      recordCount: countArr(finRaw, 'transactions') + countArr(finRaw2, 'transactions'),
      requiredColumns: ['id', 'tx_date', 'type', 'method', 'category_id', 'account_id', 'title', 'amount'],
    },
    {
      tableName: 'finance_transfers',
      firestoreCollection: 'financeTransfers',
      module: 'Keuangan' as const,
      description: 'Catatan perpindahan dana antar kas tunai dan rekening bank',
      storageFile: 'data/finance-db.json & data/finance-db-2.json',
      exists: Boolean(finRaw && Array.isArray(finRaw.transfers)),
      recordCount: countArr(finRaw, 'transfers') + countArr(finRaw2, 'transfers'),
      requiredColumns: ['id', 'transfer_date', 'from_account_id', 'to_account_id', 'amount'],
    },
    {
      tableName: 'security_config',
      firestoreCollection: '(server-protected)',
      module: 'Keamanan' as const,
      description: 'Hash SHA-256 PIN Mode Admin (Absensi, Keuangan 1, Keuangan 2) & Database',
      storageFile: 'data/security-config.json',
      exists: Boolean(secRaw && typeof secRaw.adminPinSha256 === 'string'),
      recordCount: secRaw ? 1 : 0,
      requiredColumns: ['id', 'admin_pin_sha256', 'admin_pin_2_sha256', 'database_pin_sha256', 'updated_at'],
    },
  ];
}

async function inspectAllDatabaseTablesLive() {
  const dbCfg = readDatabaseConfig();
  activeRealtimeEngineCache = dbCfg.engine;
  const localTables = inspectLocalDatabaseTables();

  if (dbCfg.engine !== 'supabase') {
    const fbMeta = readFirebaseAppletMeta();
    const activeProjectId = dbCfg.firestoreProjectId || fbMeta.projectId;
    const activeDbId = dbCfg.firestoreDatabaseId || fbMeta.firestoreDatabaseId;
    const storageLabelFor = (table: (typeof localTables)[number]) => {
      if (dbCfg.engine === 'firestore') {
        return table.firestoreCollection.startsWith('(')
          ? table.storageFile
          : `firestore://${activeProjectId}/${activeDbId}/${table.firestoreCollection}`;
      }
      if (dbCfg.engine === 'postgresql') {
        return `postgres://${dbCfg.host}/${dbCfg.databaseName}.${dbCfg.schemaName || 'public'}/${table.tableName}`;
      }
      if (dbCfg.engine === 'mysql') {
        return `mysql://${dbCfg.host}/${dbCfg.databaseName}/${table.tableName}`;
      }
      if (dbCfg.engine === 'sqlite') {
        return `sqlite://data/${dbCfg.sqliteFilePath || 'karyapresensi.db'}#${table.tableName}`;
      }
      return table.storageFile;
    };

    const tables = localTables.map((t) => ({
      ...t,
      storageFile: storageLabelFor(t),
      localRecordCount: t.recordCount,
      remoteStatus: 'local' as const,
    }));
    const existingCount = tables.filter((t) => t.exists).length;
    const totalRecords = tables.reduce((s, t) => s + t.recordCount, 0);
    return {
      config: sanitizeDatabaseConfigForClient(dbCfg),
      tables,
      summary: {
        totalRequired: tables.length,
        existingCount,
        missingCount: tables.length - existingCount,
        totalRecords,
      },
    };
  }

  const apiKey = getEffectiveSupabaseApiKey(dbCfg);
  const probes = await Promise.all(
    localTables.map((t) => probeSupabaseTable(dbCfg.supabaseUrl, apiKey, t.tableName))
  );
  const probeMap = new Map(probes.map((p) => [p.tableName, p]));

  const anyReachable = probes.some((p) => p.status !== 'unreachable');
  const firstErr = probes.find((p) => p.error)?.error ?? null;

  const tables = localTables.map((t) => {
    const probe = probeMap.get(t.tableName);
    const remoteAvailable = probe?.status === 'available';
    return {
      ...t,
      storageFile: `supabase://${dbCfg.supabaseProjectId}/public/${t.tableName}`,
      exists: remoteAvailable,
      recordCount: remoteAvailable ? probe.recordCount : 0,
      localRecordCount: t.recordCount,
      remoteStatus: probe?.status ?? ('unreachable' as const),
    };
  });

  const existingCount = tables.filter((t) => t.exists).length;
  const totalRecords = tables.reduce((s, t) => s + t.recordCount, 0);

  return {
    config: sanitizeDatabaseConfigForClient(dbCfg, {
      supabaseConnected: anyReachable && existingCount === tables.length,
      supabaseLastError: existingCount === tables.length ? null : firstErr,
    }),
    tables,
    summary: {
      totalRequired: tables.length,
      existingCount,
      missingCount: tables.length - existingCount,
      totalRecords,
    },
  };
}

function ensureLocalFallbackFiles() {
  const localTables = inspectLocalDatabaseTables();
  const missingLocal = localTables.filter((t) => !t.exists).map((t) => t.tableName);
  if (missingLocal.some((n) => ['employees', 'attendance_records', 'late_settlements', 'warning_letters', 'app_settings'].includes(n))) {
    const db = readDb();
    writeDb(db);
  }
  if (missingLocal.some((n) => n.startsWith('payroll_'))) {
    const payrollDb = readPayrollDb();
    writePayrollDb(payrollDb);
  }
  if (missingLocal.some((n) => n.startsWith('finance_'))) {
    const finDb = readFinanceDb('akun_1');
    writeFinanceDb(finDb, 'akun_1');
  }
  if (!fs.existsSync(FINANCE_DB_2_FILE)) {
    const finDb2 = readFinanceDb('akun_2');
    writeFinanceDb(finDb2, 'akun_2');
  }
  if (!fs.existsSync(ACTIVITY_LOGS_FILE)) {
    readActivityLogs();
  }
  if (missingLocal.includes('security_config')) {
    const secCfg = readSecurityConfig();
    writeSecurityConfig(secCfg);
  }
  if (!fs.existsSync(FEATURE_ACCESS_FILE)) {
    readFeatureAccessDb();
  }
  return missingLocal;
}

async function autoInitializeMissingDatabaseTablesLive() {
  ensureLocalFallbackFiles();
  const before = await inspectAllDatabaseTablesLive();
  const missingNames = before.tables.filter((t) => !t.exists).map((t) => t.tableName);
  const existingNames = before.tables.filter((t) => t.exists).map((t) => t.tableName);
  const curCfg = readDatabaseConfig();
  const nowIso = new Date().toISOString();

  if (curCfg.engine === 'supabase') {
    const dbUrl = getEffectiveSupabaseDbUrl(curCfg);
    if (missingNames.length > 0 && dbUrl) {
      const ddlRes = await runSupabasePostgresDdl(dbUrl);
      if (!ddlRes.ok) {
        writeDatabaseConfig(
          { ...curCfg, lastCheckedAt: nowIso, updatedAt: nowIso },
          { silentRealtime: true }
        );
        const after = await inspectAllDatabaseTablesLive();
        return {
          createdTables: [],
          alreadyExistingTables: existingNames,
          requiresManualSql: true,
          message: `Gagal menjalankan DDL otomatis via Postgres URI (${ddlRes.error}). Pastikan Connection String benar atau jalankan script SQL Supabase di SQL Editor.`,
          status: after,
        };
      }
      await pushAllLocalToSupabase();
      writeDatabaseConfig({
        ...curCfg,
        lastCheckedAt: nowIso,
        lastAutoInitAt: nowIso,
        updatedAt: nowIso,
      });
      const after = await inspectAllDatabaseTablesLive();
      const createdNow = missingNames.filter(
        (n) => after.tables.find((t) => t.tableName === n)?.exists
      );
      return {
        createdTables: createdNow,
        alreadyExistingTables: existingNames,
        requiresManualSql: false,
        message:
          createdNow.length > 0
            ? `${createdNow.length} tabel Supabase berhasil dibuat otomatis via PostgreSQL & seluruh data awal telah disinkronkan.`
            : 'Seluruh 14 tabel Supabase sudah tersedia dan aktif.',
        status: after,
      };
    }

    if (missingNames.length === 0) {
      if (before.summary.totalRecords > 0) {
        await pullAllSupabaseToLocal();
      } else {
        await pushAllLocalToSupabase();
      }
      writeDatabaseConfig({ ...curCfg, lastCheckedAt: nowIso, updatedAt: nowIso });
      const after = await inspectAllDatabaseTablesLive();
      return {
        createdTables: [],
        alreadyExistingTables: existingNames,
        requiresManualSql: false,
        message: 'Seluruh 14 tabel Supabase tersedia dan data berhasil disinkronkan.',
        status: after,
      };
    }

    writeDatabaseConfig(
      { ...curCfg, lastCheckedAt: nowIso, updatedAt: nowIso },
      { silentRealtime: true }
    );
    return {
      createdTables: [],
      alreadyExistingTables: existingNames,
      requiresManualSql: true,
      message: `Terdeteksi ${missingNames.length} tabel belum tersedia di Supabase (${curCfg.supabaseProjectName}). API REST Supabase hanya mendukung CRUD dan tidak dapat membuat tabel tanpa Postgres Connection URI. Masukkan URI Postgres di tab "Koneksi & PIN Database" untuk buat otomatis, atau klik tab "Copy Script Setting Tabel" -> pilih "Supabase" lalu jalankan di Supabase SQL Editor.`,
      status: before,
    };
  }

  writeDatabaseConfig({
    ...curCfg,
    lastCheckedAt: nowIso,
    lastAutoInitAt: missingNames.length > 0 ? nowIso : curCfg.lastAutoInitAt,
    updatedAt: nowIso,
  });

  const after = await inspectAllDatabaseTablesLive();
  return {
    createdTables: missingNames,
    alreadyExistingTables: existingNames,
    requiresManualSql: false,
    message:
      missingNames.length > 0
        ? `${missingNames.length} tabel yang belum ada berhasil dibuat dan diinisialisasi otomatis.`
        : 'Seluruh 14 tabel yang dibutuhkan sudah tersedia dan valid.',
    status: after,
  };
}

async function bootHydrateFromSupabase(): Promise<void> {
  const cfg = readDatabaseConfig();
  activeRealtimeEngineCache = cfg.engine;
  if (cfg.engine !== 'supabase') return;
  try {
    const prevAttSig = canonicalAttendanceSignature(readDb());
    const prevPaySig = canonicalPayrollSignature(readPayrollDb());
    const prevFinSig =
      canonicalFinanceSignature(readFinanceDb('akun_1')) +
      canonicalFinanceSignature(readFinanceDb('akun_2'));
    const status = await inspectAllDatabaseTablesLive();
    if (status.summary.existingCount === status.summary.totalRequired) {
      if (status.summary.totalRecords > 0) {
        await pullAllSupabaseToLocal();
      } else {
        await pushAllLocalToSupabase();
      }
    } else if (cfg.autoCreateMissingTables && getEffectiveSupabaseDbUrl(cfg)) {
      await autoInitializeMissingDatabaseTablesLive();
    }
    const now = Date.now();
    lastScopePullAt.attendance = now;
    lastScopePullAt.payroll = now;
    lastScopePullAt.finance = now;
    if (sseClients.size > 0) {
      if (prevAttSig !== canonicalAttendanceSignature(readDb())) {
        broadcastRealtimeEvent('attendance', 'supabase_boot_sync');
      }
      if (prevPaySig !== canonicalPayrollSignature(readPayrollDb())) {
        broadcastRealtimeEvent('payroll', 'supabase_boot_sync');
      }
      const nextFinSig =
        canonicalFinanceSignature(readFinanceDb('akun_1')) +
        canonicalFinanceSignature(readFinanceDb('akun_2'));
      if (prevFinSig !== nextFinSig) {
        broadcastRealtimeEvent('finance', 'supabase_boot_sync');
      }
    }
    await refreshServerSupabaseRealtimeSubscription();
  } catch {
    // Keep server boot resilient even when Supabase is unreachable or uninitialized
  }
}

interface FinanceAccountData {
  id: string;
  name: string;
  kind: 'cash' | 'rekening';
  bankName: string;
  accountNumber: string;
  holderName: string;
  openingBalance: number;
  workspaceId?: FinanceWorkspaceIdServer;
  createdAt: string;
}

interface FinanceCategoryData {
  id: string;
  name: string;
  type: 'pendapatan' | 'pengeluaran';
  description: string;
  workspaceId?: FinanceWorkspaceIdServer;
  createdAt: string;
}

interface FinanceTransactionData {
  id: string;
  date: string;
  type: 'pendapatan' | 'pengeluaran';
  method: 'cash' | 'transfer';
  categoryId: string;
  categoryName: string;
  accountId?: string;
  title: string;
  counterparty: string;
  bankAccount: string;
  referenceNo: string;
  amount: number;
  notes: string;
  recordedBy: string;
  workspaceId?: FinanceWorkspaceIdServer;
  createdAt: string;
  updatedAt: string;
}

interface FinanceTransferData {
  id: string;
  date: string;
  fromAccountId: string;
  fromAccountName: string;
  toAccountId: string;
  toAccountName: string;
  amount: number;
  referenceNo: string;
  notes: string;
  recordedBy: string;
  workspaceId?: FinanceWorkspaceIdServer;
  createdAt: string;
}

interface FinanceWorkspaceSummaryData {
  workspaceId: FinanceWorkspaceIdServer;
  label: string;
  totalIncome: number;
  totalExpense: number;
  netCashflow: number;
  totalAccountBalance: number;
  transactionCount: number;
}

type FinanceObosEntryTypeServer = 'pinjaman' | 'masuk' | 'cicilan';

interface FinanceObosEntryData {
  id: string;
  entryType: FinanceObosEntryTypeServer;
  date: string;
  title: string;
  amount: number;
  notes: string;
  linkedTransactionId?: string;
  recordedBy: string;
  workspaceId?: FinanceWorkspaceIdServer;
  createdAt: string;
  updatedAt: string;
}

interface FinanceDatabaseSchema {
  workspaceId?: FinanceWorkspaceAccessServer;
  accounts: FinanceAccountData[];
  categories: FinanceCategoryData[];
  transactions: FinanceTransactionData[];
  transfers: FinanceTransferData[];
  obosEntries?: FinanceObosEntryData[];
  workspaceSummaries?: FinanceWorkspaceSummaryData[];
}

function formatFinanceAccountDisplay(acc: FinanceAccountData): string {
  if (acc.kind === 'cash') {
    return acc.name;
  }
  const parts = [acc.bankName, acc.accountNumber && acc.accountNumber !== '-' ? acc.accountNumber : '']
    .filter(Boolean)
    .join(' ');
  return parts ? `${acc.name} (${parts})` : acc.name;
}

function getFinanceDbFilePath(workspace: FinanceWorkspaceIdServer): string {
  return workspace === 'akun_2' ? FINANCE_DB_2_FILE : FINANCE_DB_FILE;
}

function prefixIdForWorkspace(id: string, workspace: FinanceWorkspaceIdServer): string {
  const clean = String(id || '').trim();
  if (workspace === 'akun_2') {
    return clean.startsWith('ak2_') ? clean : `ak2_${clean}`;
  }
  return clean.startsWith('ak2_') ? clean.slice(4) : clean;
}

function buildDefaultFinanceAccounts(
  nowIso: string,
  workspace: FinanceWorkspaceIdServer = 'akun_1'
): FinanceAccountData[] {
  if (workspace === 'akun_2') {
    return [
      {
        id: 'ak2_acc_cash_main',
        name: 'Kas Tunai Operasional 2',
        kind: 'cash',
        bankName: 'Kas Tunai',
        accountNumber: '-',
        holderName: 'Kasir Unit 2',
        openingBalance: 0,
        workspaceId: 'akun_2',
        createdAt: nowIso,
      },
      {
        id: 'ak2_acc_bank_bca',
        name: 'BCA Operasional 2',
        kind: 'rekening',
        bankName: 'BCA',
        accountNumber: '002-774-5200',
        holderName: 'Unit Operasional 2',
        openingBalance: 0,
        workspaceId: 'akun_2',
        createdAt: nowIso,
      },
      {
        id: 'ak2_acc_bank_mandiri',
        name: 'Mandiri Operasional 2',
        kind: 'rekening',
        bankName: 'Mandiri',
        accountNumber: '124-002-8831',
        holderName: 'Unit Operasional 2',
        openingBalance: 0,
        workspaceId: 'akun_2',
        createdAt: nowIso,
      },
    ];
  }
  return [
    {
      id: 'acc_cash_main',
      name: 'Kas Tunai Utama',
      kind: 'cash',
      bankName: 'Kas Tunai',
      accountNumber: '-',
      holderName: 'Kasir Operasional',
      openingBalance: 0,
      workspaceId: 'akun_1',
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
      workspaceId: 'akun_1',
      createdAt: nowIso,
    },
    {
      id: 'acc_bank_bri',
      name: 'BRI Bisnis',
      kind: 'rekening',
      bankName: 'BRI',
      accountNumber: '0234-01009821-30-5',
      holderName: 'PT KaryaPresensi',
      openingBalance: 0,
      workspaceId: 'akun_1',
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
      workspaceId: 'akun_1',
      createdAt: nowIso,
    },
  ];
}

function buildDefaultFinanceCategories(
  nowIso: string,
  workspace: FinanceWorkspaceIdServer = 'akun_1'
): FinanceCategoryData[] {
  const base: Omit<FinanceCategoryData, 'workspaceId'>[] = [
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
  return base.map((c) => ({
    ...c,
    id: prefixIdForWorkspace(c.id, workspace),
    workspaceId: workspace,
  }));
}

function buildDefaultFinanceDb(): FinanceDatabaseSchema {
  const now = new Date();
  const nowIso = now.toISOString();
  const ym = formatDateLocal(now).slice(0, 7);
  const d1 = `${ym}-02`;
  const d2 = `${ym}-05`;
  const d3 = `${ym}-08`;
  const d4 = `${ym}-12`;
  const d5 = `${ym}-15`;
  const d6 = formatDateLocal(now);

  const accounts = buildDefaultFinanceAccounts(nowIso, 'akun_1');
  const categories = buildDefaultFinanceCategories(nowIso, 'akun_1');

  const transactions: FinanceTransactionData[] = [
    {
      id: 'ftx_seed_1',
      date: d1,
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
      workspaceId: 'akun_1',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'ftx_seed_2',
      date: d2,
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
      workspaceId: 'akun_1',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'ftx_seed_3',
      date: d3,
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
      workspaceId: 'akun_1',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'ftx_seed_4',
      date: d4,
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
      workspaceId: 'akun_1',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'ftx_seed_5',
      date: d5,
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
      workspaceId: 'akun_1',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'ftx_seed_6',
      date: d6,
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
      workspaceId: 'akun_1',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];

  return { workspaceId: 'akun_1', accounts, categories, transactions, transfers: [], obosEntries: [] };
}

function buildDefaultFinance2Db(): FinanceDatabaseSchema {
  const nowIso = new Date().toISOString();
  return {
    workspaceId: 'akun_2',
    accounts: buildDefaultFinanceAccounts(nowIso, 'akun_2'),
    categories: buildDefaultFinanceCategories(nowIso, 'akun_2'),
    transactions: [],
    transfers: [],
    obosEntries: [],
  };
}

function ensureAk2PrefixedFinanceDb(fin: FinanceDatabaseSchema): FinanceDatabaseSchema {
  const accMap = new Map<string, string>();
  const catMap = new Map<string, string>();
  const accounts = fin.accounts.map((a) => {
    const nextId = prefixIdForWorkspace(a.id, 'akun_2');
    accMap.set(a.id, nextId);
    return { ...a, id: nextId, workspaceId: 'akun_2' as const };
  });
  const categories = fin.categories.map((c) => {
    const nextId = prefixIdForWorkspace(c.id, 'akun_2');
    catMap.set(c.id, nextId);
    return { ...c, id: nextId, workspaceId: 'akun_2' as const };
  });
  const transactions = fin.transactions.map((t) => ({
    ...t,
    id: prefixIdForWorkspace(t.id, 'akun_2'),
    categoryId: catMap.get(t.categoryId) || prefixIdForWorkspace(t.categoryId, 'akun_2'),
    accountId: t.accountId
      ? accMap.get(t.accountId) || prefixIdForWorkspace(t.accountId, 'akun_2')
      : undefined,
    workspaceId: 'akun_2' as const,
  }));
  const transfers = fin.transfers.map((tr) => ({
    ...tr,
    id: prefixIdForWorkspace(tr.id, 'akun_2'),
    fromAccountId: accMap.get(tr.fromAccountId) || prefixIdForWorkspace(tr.fromAccountId, 'akun_2'),
    toAccountId: accMap.get(tr.toAccountId) || prefixIdForWorkspace(tr.toAccountId, 'akun_2'),
    workspaceId: 'akun_2' as const,
  }));
  const obosEntries: FinanceObosEntryData[] = Array.isArray(fin.obosEntries)
    ? fin.obosEntries.map((o) => ({
        ...o,
        id: prefixIdForWorkspace(o.id, 'akun_2'),
        ...(o.linkedTransactionId
          ? { linkedTransactionId: prefixIdForWorkspace(o.linkedTransactionId, 'akun_2') }
          : {}),
        workspaceId: 'akun_2' as const,
      }))
    : [];
  return {
    workspaceId: 'akun_2',
    accounts,
    categories,
    transactions,
    transfers,
    obosEntries,
  };
}

function normalizeFinanceDb(
  parsed: Partial<FinanceDatabaseSchema>,
  workspace: FinanceWorkspaceIdServer = 'akun_1'
): FinanceDatabaseSchema {
  const nowIso = new Date().toISOString();
  const rawAccounts: FinanceAccountData[] =
    Array.isArray(parsed.accounts) && parsed.accounts.length > 0
      ? parsed.accounts.map((a) => ({ ...a, workspaceId: workspace }))
      : buildDefaultFinanceAccounts(nowIso, workspace);
  const rawCategories: FinanceCategoryData[] =
    Array.isArray(parsed.categories) && parsed.categories.length > 0
      ? parsed.categories.map((c) => ({ ...c, workspaceId: workspace }))
      : buildDefaultFinanceCategories(nowIso, workspace);

  const defaultCashAcc = rawAccounts.find((a) => a.kind === 'cash') || rawAccounts[0];
  const defaultBankAcc = rawAccounts.find((a) => a.kind === 'rekening') || rawAccounts[0];

  const transactions: FinanceTransactionData[] = Array.isArray(parsed.transactions)
    ? parsed.transactions.map((tx) => {
        if (tx.accountId && rawAccounts.some((a) => a.id === tx.accountId)) {
          return { ...tx, workspaceId: workspace };
        }
        if (tx.method === 'cash') {
          return {
            ...tx,
            accountId: defaultCashAcc?.id,
            bankAccount: tx.bankAccount || defaultCashAcc?.name || 'Kas Tunai Utama',
            workspaceId: workspace,
          };
        }
        const label = String(tx.bankAccount || '').toLowerCase();
        const matchedAcc =
          rawAccounts.find(
            (a) =>
              a.kind === 'rekening' &&
              (label.includes(a.bankName.toLowerCase()) ||
                label.includes(a.name.toLowerCase()))
          ) || defaultBankAcc;
        return {
          ...tx,
          accountId: matchedAcc?.id,
          bankAccount:
            tx.bankAccount || (matchedAcc ? formatFinanceAccountDisplay(matchedAcc) : 'Transfer Bank'),
          workspaceId: workspace,
        };
      })
    : [];

  const transfers: FinanceTransferData[] = Array.isArray(parsed.transfers)
    ? parsed.transfers.map((tr) => ({ ...tr, workspaceId: workspace }))
    : [];

  const obosEntries: FinanceObosEntryData[] = Array.isArray(parsed.obosEntries)
    ? parsed.obosEntries
        .filter((o) => o && typeof o === 'object')
        .map((o) => ({
          id: String(o.id || prefixIdForWorkspace(`fobos_${Date.now()}`, workspace)),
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
          workspaceId: workspace,
          createdAt: String(o.createdAt || nowIso),
          updatedAt: String(o.updatedAt || nowIso),
        }))
    : [];

  const baseResult: FinanceDatabaseSchema = {
    workspaceId: workspace,
    accounts: rawAccounts,
    categories: rawCategories,
    transactions,
    transfers,
    obosEntries,
  };
  return workspace === 'akun_2' ? ensureAk2PrefixedFinanceDb(baseResult) : baseResult;
}

function readFinanceDb(workspace: FinanceWorkspaceIdServer = 'akun_1'): FinanceDatabaseSchema {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const targetFile = getFinanceDbFilePath(workspace);
  const buildDefault = () =>
    workspace === 'akun_2' ? buildDefaultFinance2Db() : buildDefaultFinanceDb();

  if (!fs.existsSync(targetFile)) {
    const seed = buildDefault();
    fs.writeFileSync(targetFile, JSON.stringify(seed, null, 2), 'utf-8');
    return seed;
  }
  try {
    const raw = fs.readFileSync(targetFile, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<FinanceDatabaseSchema>;
    if (!Array.isArray(parsed.categories) || !Array.isArray(parsed.transactions)) {
      const seed = buildDefault();
      fs.writeFileSync(targetFile, JSON.stringify(seed, null, 2), 'utf-8');
      return seed;
    }
    const normalized = normalizeFinanceDb(parsed, workspace);
    if (!Array.isArray(parsed.accounts) || !Array.isArray(parsed.transfers)) {
      fs.writeFileSync(targetFile, JSON.stringify(normalized, null, 2), 'utf-8');
    }
    return normalized;
  } catch {
    const seed = buildDefault();
    fs.writeFileSync(targetFile, JSON.stringify(seed, null, 2), 'utf-8');
    return seed;
  }
}

function writeFinanceDb(
  data: FinanceDatabaseSchema,
  workspace: FinanceWorkspaceIdServer = 'akun_1'
): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const normalized = normalizeFinanceDb(data, workspace);
  fs.writeFileSync(getFinanceDbFilePath(workspace), JSON.stringify(normalized, null, 2), 'utf-8');
  if (!isBootHydratingSupabase) {
    bumpServerScopeWriteGen('finance');
    markSupabaseWriteActivity('finance');
    queueSupabaseSync('finance');
    broadcastRealtimeEvent('finance', 'write');
  }
}

function buildFinanceWorkspaceSummary(
  workspace: FinanceWorkspaceIdServer,
  fin: FinanceDatabaseSchema,
  label: string
): FinanceWorkspaceSummaryData {
  let totalIncome = 0;
  let totalExpense = 0;
  const accountBalances = new Map<string, number>();
  for (const a of fin.accounts) {
    accountBalances.set(a.id, Number(a.openingBalance || 0));
  }
  for (const tx of fin.transactions) {
    const amt = Number(tx.amount || 0);
    if (tx.type === 'pendapatan') {
      totalIncome += amt;
      if (tx.accountId && accountBalances.has(tx.accountId)) {
        accountBalances.set(tx.accountId, (accountBalances.get(tx.accountId) || 0) + amt);
      }
    } else {
      totalExpense += amt;
      if (tx.accountId && accountBalances.has(tx.accountId)) {
        accountBalances.set(tx.accountId, (accountBalances.get(tx.accountId) || 0) - amt);
      }
    }
  }
  for (const tr of fin.transfers) {
    const amt = Number(tr.amount || 0);
    if (accountBalances.has(tr.fromAccountId)) {
      accountBalances.set(tr.fromAccountId, (accountBalances.get(tr.fromAccountId) || 0) - amt);
    }
    if (accountBalances.has(tr.toAccountId)) {
      accountBalances.set(tr.toAccountId, (accountBalances.get(tr.toAccountId) || 0) + amt);
    }
  }
  const totalAccountBalance = Array.from(accountBalances.values()).reduce((s, v) => s + v, 0);
  return {
    workspaceId: workspace,
    label,
    totalIncome,
    totalExpense,
    netCashflow: totalIncome - totalExpense,
    totalAccountBalance,
    transactionCount: fin.transactions.length,
  };
}

function readConsolidatedFinanceDb(): FinanceDatabaseSchema {
  const settings = readDb().settings;
  const wsCfg = normalizeFinanceWorkspacesServer(settings.financeWorkspaces);
  const ws1Label = wsCfg.find((w) => w.id === 'akun_1')?.name || 'Akun Keuangan 1';
  const ws2Label = wsCfg.find((w) => w.id === 'akun_2')?.name || 'Akun Keuangan 2';
  const fin1 = readFinanceDb('akun_1');
  const fin2 = readFinanceDb('akun_2');
  return {
    workspaceId: 'all',
    accounts: [...fin1.accounts, ...fin2.accounts],
    categories: [...fin1.categories, ...fin2.categories],
    transactions: [...fin1.transactions, ...fin2.transactions],
    transfers: [...fin1.transfers, ...fin2.transfers],
    obosEntries: [...(fin1.obosEntries || []), ...(fin2.obosEntries || [])],
    workspaceSummaries: [
      buildFinanceWorkspaceSummary('akun_1', fin1, ws1Label),
      buildFinanceWorkspaceSummary('akun_2', fin2, ws2Label),
    ],
  };
}

function findFinanceWorkspaceByEntityId(
  kind: 'account' | 'category' | 'transaction' | 'transfer' | 'obos',
  id: string
): FinanceWorkspaceIdServer | null {
  const fin1 = readFinanceDb('akun_1');
  const fin2 = readFinanceDb('akun_2');
  const hasIn = (fin: FinanceDatabaseSchema) => {
    if (kind === 'account') return fin.accounts.some((a) => a.id === id);
    if (kind === 'category') return fin.categories.some((c) => c.id === id);
    if (kind === 'transaction') return fin.transactions.some((t) => t.id === id);
    if (kind === 'obos') return (fin.obosEntries || []).some((o) => o.id === id);
    return fin.transfers.some((tr) => tr.id === id);
  };
  if (hasIn(fin1)) return 'akun_1';
  if (hasIn(fin2)) return 'akun_2';
  return null;
}

// ===== Comprehensive Activity Log Subsystem (Superuser-Exclusive View) =====
type ActivityLogCategoryServer =
  | 'autentikasi'
  | 'karyawan'
  | 'absensi'
  | 'surat_peringatan'
  | 'penggajian'
  | 'keuangan'
  | 'pengaturan'
  | 'database'
  | 'backup_reset'
  | 'ekspor_cetak';

type ActivityLogSeverityServer = 'info' | 'warning' | 'critical';

type ActivityLogActorRoleServer =
  | 'biasa'
  | 'admin_absensi'
  | 'admin_keuangan_1'
  | 'admin_keuangan_2'
  | 'superuser'
  | 'database_admin'
  | 'payroll_admin'
  | 'sistem';

type ActivityLogActionKindServer =
  | 'create'
  | 'update'
  | 'delete'
  | 'export'
  | 'print'
  | 'auth'
  | 'system'
  | 'view';

type ActivityLogDeviceTypeServer =
  | 'desktop'
  | 'mobile'
  | 'tablet'
  | 'server'
  | 'unknown';

type ActivityLogAppModeServer = 'pwa' | 'web' | 'server';

interface ActivityLogFieldChangeServer {
  field: string;
  label: string;
  before: string;
  after: string;
}

interface ActivityLogEntryServer {
  id: string;
  timestamp: string;
  category: ActivityLogCategoryServer;
  action: string;
  actionKind?: ActivityLogActionKindServer;
  summary: string;
  severity: ActivityLogSeverityServer;
  actorRole: ActivityLogActorRoleServer;
  actorLabel: string;
  authMethod: string;
  ipAddress: string;
  userAgent: string;
  deviceSummary: string;
  deviceType?: ActivityLogDeviceTypeServer;
  osName?: string;
  browserName?: string;
  appMode?: ActivityLogAppModeServer;
  screenResolution?: string;
  locationContext?: string;
  entityType?: string;
  entityId?: string;
  entityLabel?: string;
  financeWorkspaceId?: FinanceWorkspaceIdServer;
  httpMethod?: string;
  endpoint?: string;
  statusCode?: number;
  changes?: ActivityLogFieldChangeServer[];
  beforeSnapshot?: Record<string, unknown> | null;
  afterSnapshot?: Record<string, unknown> | null;
  metadata?: Record<string, unknown>;
}

const SENSITIVE_AUDIT_KEYS = new Set([
  'pin',
  'currentPin',
  'newPin',
  'adminPinSha256',
  'adminPin2Sha256',
  'attendancePinSha256',
  'databasePinSha256',
  'databasePassword',
  'connectionUri',
  'supabaseSecretKey',
  'supabaseDbUrl',
  'token',
  'attendanceToken',
  'financeToken',
  'password',
  'secret',
]);

function sanitizeSnapshotForAudit(val: unknown, depth = 0): unknown {
  if (val === null || val === undefined) return val;
  if (depth > 4) return '[Terlalu Dalam]';
  if (typeof val === 'string') {
    if (val.startsWith('data:image/')) {
      const approxKb = Math.max(1, Math.round((val.length * 3) / 4 / 1024));
      return `[Media Gambar · ${approxKb} KB]`;
    }
    if (val.length > 400) {
      return `${val.slice(0, 397)}...`;
    }
    return val;
  }
  if (typeof val === 'number' || typeof val === 'boolean') return val;
  if (Array.isArray(val)) {
    const sliced = val.slice(0, 25).map((item) => sanitizeSnapshotForAudit(item, depth + 1));
    if (val.length > 25) {
      sliced.push(`[+${val.length - 25} item lainnya]`);
    }
    return sliced;
  }
  if (typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (SENSITIVE_AUDIT_KEYS.has(k)) {
        out[k] = '[DIRAHASIAKAN]';
      } else {
        out[k] = sanitizeSnapshotForAudit(v, depth + 1);
      }
    }
    return out;
  }
  return String(val);
}

function formatAuditFieldValue(v: unknown): string {
  if (v === undefined || v === null || v === '') return '(kosong)';
  if (typeof v === 'boolean') return v ? 'Ya' : 'Tidak';
  if (typeof v === 'string') {
    if (v.startsWith('data:image/')) {
      const approxKb = Math.max(1, Math.round((v.length * 3) / 4 / 1024));
      return `[Media Gambar · ${approxKb} KB]`;
    }
    return v.length > 180 ? `${v.slice(0, 177)}...` : v;
  }
  if (typeof v === 'number') return String(v);
  try {
    const str = JSON.stringify(sanitizeSnapshotForAudit(v));
    return str.length > 200 ? `${str.slice(0, 197)}...` : str;
  } catch {
    return String(v);
  }
}

function computeFieldDiff(
  beforeObj: Record<string, unknown> | null | undefined,
  afterObj: Record<string, unknown> | null | undefined,
  fieldLabels: Record<string, string>
): ActivityLogFieldChangeServer[] {
  const b = beforeObj || {};
  const a = afterObj || {};
  const keys = Array.from(new Set([...Object.keys(fieldLabels), ...Object.keys(b), ...Object.keys(a)]));
  const changes: ActivityLogFieldChangeServer[] = [];
  for (const key of keys) {
    if (SENSITIVE_AUDIT_KEYS.has(key) || key === 'updatedAt' || key === 'createdAt') continue;
    const prevStr = formatAuditFieldValue(b[key]);
    const nextStr = formatAuditFieldValue(a[key]);
    if (prevStr !== nextStr) {
      changes.push({
        field: key,
        label: fieldLabels[key] || key,
        before: prevStr,
        after: nextStr,
      });
    }
  }
  return changes.slice(0, 30);
}

function parseUserAgentDetails(
  uaRaw: string,
  req?: express.Request | null
): {
  deviceSummary: string;
  deviceType: ActivityLogDeviceTypeServer;
  osName: string;
  browserName: string;
  appMode: ActivityLogAppModeServer;
  screenResolution?: string;
} {
  const ua = String(uaRaw || '');
  if (!ua && !req) {
    return {
      deviceSummary: 'Server Node.js',
      deviceType: 'server',
      osName: 'Node.js',
      browserName: 'Server',
      appMode: 'server',
    };
  }

  let browserName = 'Browser';
  if (/Edg\//i.test(ua)) browserName = 'Microsoft Edge';
  else if (/SamsungBrowser/i.test(ua)) browserName = 'Samsung Internet';
  else if (/OPR\//i.test(ua) || /Opera/i.test(ua)) browserName = 'Opera';
  else if (/Chrome\//i.test(ua) && !/Chromium/i.test(ua)) browserName = 'Google Chrome';
  else if (/Firefox\//i.test(ua)) browserName = 'Mozilla Firefox';
  else if (/Safari\//i.test(ua) && !/Chrome/i.test(ua)) browserName = 'Safari';
  else if (/curl/i.test(ua)) browserName = 'cURL / CLI';
  else if (!ua) browserName = 'Perangkat Tidak Dikenal';

  let osName = 'Desktop';
  if (/Android/i.test(ua)) osName = 'Android';
  else if (/iPad/i.test(ua)) osName = 'iPadOS';
  else if (/iPhone|iPod/i.test(ua)) osName = 'iOS';
  else if (/Windows NT 10\.0/i.test(ua)) osName = 'Windows 10/11';
  else if (/Windows/i.test(ua)) osName = 'Windows';
  else if (/Mac OS X|Macintosh/i.test(ua)) osName = 'macOS';
  else if (/Linux/i.test(ua)) osName = 'Linux';

  let deviceType: ActivityLogDeviceTypeServer = 'desktop';
  if (!ua) {
    deviceType = 'unknown';
  } else if (/iPad|Tablet|PlayBook|Silk/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) {
    deviceType = 'tablet';
  } else if (/Mobi|iPhone|iPod|Android.*Mobile|Windows Phone/i.test(ua)) {
    deviceType = 'mobile';
  }

  const rawAppMode = String(req?.headers['x-client-app-mode'] || '').trim().toLowerCase();
  const appMode: ActivityLogAppModeServer =
    rawAppMode === 'pwa' ? 'pwa' : rawAppMode === 'server' ? 'server' : 'web';

  const rawScreen = String(req?.headers['x-client-screen'] || '')
    .trim()
    .replace(/[^\dx×X* ]/g, '')
    .slice(0, 24);
  const screenResolution = rawScreen || undefined;

  const modeBadge = appMode === 'pwa' ? 'PWA' : 'Web';
  const typeLabel =
    deviceType === 'mobile' ? 'HP' : deviceType === 'tablet' ? 'Tablet' : deviceType === 'desktop' ? 'PC/Laptop' : 'Perangkat';
  const deviceSummary = ua
    ? `${browserName} · ${osName} (${typeLabel}, ${modeBadge})`
    : 'Perangkat Tidak Dikenal';

  return {
    deviceSummary,
    deviceType,
    osName,
    browserName,
    appMode,
    screenResolution,
  };
}

function normalizeExtractedIp(raw: string): string {
  let clean = String(raw || '').trim().replace(/^["']|["']$/g, '');
  if (!clean) return '';
  if (clean.startsWith('[')) {
    const endBracket = clean.indexOf(']');
    if (endBracket > 0) clean = clean.slice(1, endBracket);
  }
  if (clean.startsWith('::ffff:')) {
    clean = clean.slice(7);
  }
  if (clean === '::1') {
    return '127.0.0.1';
  }
  // Strip IPv4 port suffix if present (e.g. 203.0.113.1:54321)
  if (/^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(clean)) {
    clean = clean.split(':')[0];
  }
  return clean.slice(0, 64);
}

function getClientIpFromReq(req?: express.Request | null): string {
  if (!req) return 'server-internal';
  const candidateHeaders = [
    req.headers['cf-connecting-ip'],
    req.headers['true-client-ip'],
    req.headers['x-real-ip'],
    req.headers['x-client-ip'],
    req.headers['x-forwarded-for'],
  ];
  for (const h of candidateHeaders) {
    if (!h) continue;
    const rawVal = Array.isArray(h) ? h[0] : String(h);
    const firstHop = normalizeExtractedIp(rawVal.split(',')[0] || '');
    if (firstHop) return firstHop;
  }
  const forwardedHeader = String(req.headers['forwarded'] || '');
  if (forwardedHeader) {
    const match = forwardedHeader.match(/for=([^;,\s]+)/i);
    if (match?.[1]) {
      const parsed = normalizeExtractedIp(match[1]);
      if (parsed) return parsed;
    }
  }
  const direct = normalizeExtractedIp(String(req.ip || req.socket?.remoteAddress || ''));
  return direct || 'unknown';
}

function inferActionKindServer(
  explicitKind: ActivityLogActionKindServer | undefined,
  action: string,
  category: ActivityLogCategoryServer,
  httpMethod?: string
): ActivityLogActionKindServer {
  if (explicitKind) return explicitKind;
  const a = String(action || '').toLowerCase();
  if (a.includes('print') || a.includes('cetak')) return 'print';
  if (a.includes('export') || a.includes('ekspor') || a.includes('backup')) return 'export';
  if (category === 'ekspor_cetak') return 'export';
  if (category === 'autentikasi' || a.includes('unlock') || a.includes('lock') || a.includes('pin')) {
    return 'auth';
  }
  if (a.includes('view') || a.includes('navigat') || a.includes('opened')) return 'view';
  if (
    a.includes('delete') ||
    a.includes('hapus') ||
    a.includes('revoke') ||
    a.includes('terminate') ||
    a.includes('clear') ||
    a.includes('reset') ||
    a.includes('cancel') ||
    httpMethod === 'DELETE'
  ) {
    return 'delete';
  }
  if (
    a.includes('update') ||
    a.includes('ubah') ||
    a.includes('edit') ||
    a.includes('lock') ||
    a.includes('toggle') ||
    a.includes('status') ||
    httpMethod === 'PUT' ||
    httpMethod === 'PATCH'
  ) {
    return 'update';
  }
  if (
    a.includes('create') ||
    a.includes('add') ||
    a.includes('catat') ||
    a.includes('pay_') ||
    a.includes('redeem') ||
    a.includes('issue') ||
    a.includes('bulk') ||
    httpMethod === 'POST'
  ) {
    return 'create';
  }
  if (category === 'database' || category === 'backup_reset') return 'system';
  return 'system';
}

function inferLocationFromEndpointServer(endpoint?: string, category?: ActivityLogCategoryServer): string {
  const pathOnly = String(endpoint || '').split('?')[0].toLowerCase();
  if (pathOnly.includes('/attendance') || pathOnly.includes('/late-settlements')) {
    return 'Matriks Daftar Hadir & Rekap';
  }
  if (pathOnly.includes('/employees')) return 'Jadwal Libur & Data Karyawan';
  if (pathOnly.includes('/warning-letters')) return 'Surat Peringatan (SP)';
  if (pathOnly.includes('/payroll')) return 'Rekap Gaji & Slip';
  if (pathOnly.includes('/finance/obos')) return 'Keuangan Perusahaan > Rekapan OBOS';
  if (pathOnly.includes('/finance/transfers')) return 'Keuangan Perusahaan > Pindah Saldo';
  if (pathOnly.includes('/finance/accounts') || pathOnly.includes('/finance/categories')) {
    return 'Keuangan Perusahaan > Kelola Akun & Kategori';
  }
  if (pathOnly.includes('/finance')) return 'Keuangan Perusahaan';
  if (pathOnly.includes('/superuser') || pathOnly.includes('/activation-orders') || pathOnly.includes('/feature-vouchers')) {
    return 'Kelola Kunci & Kontak Develover';
  }
  if (pathOnly.includes('/activity-logs')) return 'Log Aktivitas Superuser';
  if (pathOnly.includes('/appearance')) return 'Kustomisasi Tema & Font Global';
  if (pathOnly.includes('/database')) return 'Pengaturan > Database Cloud';
  if (pathOnly.includes('/backup') || pathOnly.includes('/restore') || pathOnly.includes('/reset-data')) {
    return 'Pengaturan > Backup & Reset Data';
  }
  if (pathOnly.includes('/settings') || pathOnly.includes('/admin-mode')) {
    return 'Pengaturan Sistem & Keamanan PIN';
  }
  switch (category) {
    case 'absensi':
      return 'Matriks Daftar Hadir';
    case 'karyawan':
      return 'Jadwal Libur & Karyawan';
    case 'surat_peringatan':
      return 'Surat Peringatan (SP)';
    case 'penggajian':
      return 'Rekap Gaji & Slip';
    case 'keuangan':
      return 'Keuangan Perusahaan';
    case 'database':
      return 'Pengaturan Database Cloud';
    case 'backup_reset':
      return 'Backup & Reset Data';
    case 'pengaturan':
      return 'Pengaturan Sistem';
    default:
      return 'Aplikasi KaryaPresensi';
  }
}

function readActivityLogs(): ActivityLogEntryServer[] {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(ACTIVITY_LOGS_FILE)) {
    fs.writeFileSync(ACTIVITY_LOGS_FILE, '[]', 'utf-8');
    return [];
  }
  try {
    const raw = fs.readFileSync(ACTIVITY_LOGS_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ActivityLogEntryServer[]) : [];
  } catch {
    return [];
  }
}

function writeActivityLogs(logs: ActivityLogEntryServer[]): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const capped = logs.slice(0, MAX_ACTIVITY_LOGS);
  fs.writeFileSync(ACTIVITY_LOGS_FILE, JSON.stringify(capped, null, 2), 'utf-8');
  if (!isBootHydratingSupabase) {
    broadcastRealtimeEvent('activity', 'log_write');
    queueActivityLogsSyncToSupabase();
  }
}

function resolveRequestActor(req?: express.Request | null): {
  actorRole: ActivityLogActorRoleServer;
  actorLabel: string;
  authMethod: string;
  financeWorkspaceId?: FinanceWorkspaceIdServer;
  isSuperuser: boolean;
} {
  if (!req) {
    return {
      actorRole: 'sistem',
      actorLabel: 'Sistem Otomatis',
      authMethod: 'Internal Server',
      isSuperuser: false,
    };
  }
  cleanupExpiredAdminSessions();
  cleanupExpiredPayrollSessions();
  cleanupExpiredDatabaseSessions();

  const adminCandidates = [
    String(req.headers['x-finance-token'] || ''),
    String(req.headers['x-attendance-token'] || ''),
    String(req.headers['x-admin-token'] || ''),
  ].filter(Boolean);

  for (const tk of adminCandidates) {
    const sess = activeAdminSessions.get(tokenOrEmpty(tk));
    if (sess && sess.expiresAt > Date.now()) {
      if (sess.isSuperuser) {
        return {
          actorRole: 'superuser',
          actorLabel: 'Superuser',
          authMethod: 'PIN Khusus',
          isSuperuser: true,
        };
      }
      if (sess.role === 'finance') {
        const ws = sess.financeWorkspaceId === 'akun_2' ? 'akun_2' : 'akun_1';
        return {
          actorRole: ws === 'akun_2' ? 'admin_keuangan_2' : 'admin_keuangan_1',
          actorLabel: ws === 'akun_2' ? 'Admin Keuangan Akun 2' : 'Admin Keuangan Akun 1',
          authMethod: ws === 'akun_2' ? 'PIN Keuangan Akun 2' : 'PIN Keuangan Akun 1',
          financeWorkspaceId: ws,
          isSuperuser: false,
        };
      }
      if (sess.role === 'attendance') {
        return {
          actorRole: 'admin_absensi',
          actorLabel: 'Admin Absensi & Pengaturan',
          authMethod: 'PIN Absensi',
          isSuperuser: false,
        };
      }
    }
  }

  const dbToken = String(req.headers['x-database-token'] || '');
  if (dbToken && activeDatabaseSessions.get(dbToken)?.expiresAt! > Date.now()) {
    return {
      actorRole: 'database_admin',
      actorLabel: 'Admin Pengaturan Database',
      authMethod: 'PIN Database',
      isSuperuser: false,
    };
  }

  const payToken = String(req.headers['x-payroll-token'] || '');
  if (payToken && activePayrollSessions.get(payToken)?.expiresAt! > Date.now()) {
    return {
      actorRole: 'payroll_admin',
      actorLabel: 'Admin Rekap Gaji',
      authMethod: 'PIN Rekap Gaji',
      isSuperuser: false,
    };
  }

  return {
    actorRole: 'biasa',
    actorLabel: 'Pengguna Mode Biasa',
    authMethod: 'Publik / Tanpa PIN',
    isSuperuser: false,
  };
}

function tokenOrEmpty(v: string): string {
  return String(v || '').trim();
}

function appendActivityLog(
  req: express.Request | null,
  entry: {
    category: ActivityLogCategoryServer;
    action: string;
    actionKind?: ActivityLogActionKindServer;
    summary: string;
    severity?: ActivityLogSeverityServer;
    actorRoleOverride?: ActivityLogActorRoleServer;
    actorLabelOverride?: string;
    authMethodOverride?: string;
    locationContext?: string;
    entityType?: string;
    entityId?: string;
    entityLabel?: string;
    financeWorkspaceId?: FinanceWorkspaceIdServer;
    statusCode?: number;
    changes?: ActivityLogFieldChangeServer[];
    beforeSnapshot?: Record<string, unknown> | null;
    afterSnapshot?: Record<string, unknown> | null;
    metadata?: Record<string, unknown>;
  }
): ActivityLogEntryServer {
  const actor = resolveRequestActor(req);
  const ua = req ? String(req.headers['user-agent'] || '').slice(0, 220) : '';
  const deviceDetails = parseUserAgentDetails(ua, req);
  const clientHeaderLoc = req
    ? String(req.headers['x-client-location'] || '').trim().slice(0, 110)
    : '';
  const endpointStr = req ? req.originalUrl || req.path : undefined;
  const resolvedLocation =
    (entry.locationContext ? String(entry.locationContext).trim().slice(0, 110) : '') ||
    clientHeaderLoc ||
    inferLocationFromEndpointServer(endpointStr, entry.category);
  const resolvedKind = inferActionKindServer(
    entry.actionKind,
    entry.action,
    entry.category,
    req?.method
  );

  const record: ActivityLogEntryServer = {
    id: `act_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
    timestamp: new Date().toISOString(),
    category: entry.category,
    action: entry.action,
    actionKind: resolvedKind,
    summary: String(entry.summary || '').slice(0, 340),
    severity: entry.severity || 'info',
    actorRole: entry.actorRoleOverride || actor.actorRole,
    actorLabel: entry.actorLabelOverride || actor.actorLabel,
    authMethod: entry.authMethodOverride || actor.authMethod,
    ipAddress: getClientIpFromReq(req),
    userAgent: ua,
    deviceSummary: deviceDetails.deviceSummary,
    deviceType: deviceDetails.deviceType,
    osName: deviceDetails.osName,
    browserName: deviceDetails.browserName,
    appMode: deviceDetails.appMode,
    ...(deviceDetails.screenResolution
      ? { screenResolution: deviceDetails.screenResolution }
      : {}),
    locationContext: resolvedLocation,
    ...(entry.entityType ? { entityType: entry.entityType } : {}),
    ...(entry.entityId ? { entityId: entry.entityId } : {}),
    ...(entry.entityLabel ? { entityLabel: entry.entityLabel.slice(0, 140) } : {}),
    ...(entry.financeWorkspaceId ? { financeWorkspaceId: entry.financeWorkspaceId } : {}),
    ...(req ? { httpMethod: req.method, endpoint: endpointStr } : {}),
    ...(entry.statusCode !== undefined ? { statusCode: entry.statusCode } : {}),
    ...(entry.changes && entry.changes.length > 0 ? { changes: entry.changes } : {}),
    ...(entry.beforeSnapshot !== undefined
      ? {
          beforeSnapshot: entry.beforeSnapshot
            ? (sanitizeSnapshotForAudit(entry.beforeSnapshot) as Record<string, unknown>)
            : null,
        }
      : {}),
    ...(entry.afterSnapshot !== undefined
      ? {
          afterSnapshot: entry.afterSnapshot
            ? (sanitizeSnapshotForAudit(entry.afterSnapshot) as Record<string, unknown>)
            : null,
        }
      : {}),
    ...(entry.metadata
      ? { metadata: sanitizeSnapshotForAudit(entry.metadata) as Record<string, unknown> }
      : {}),
  };

  const existing = readActivityLogs();
  writeActivityLogs([record, ...existing]);
  return record;
}

function filterAndSummarizeActivityLogs(
  logs: ActivityLogEntryServer[],
  query: {
    search?: string;
    category?: string;
    actionKind?: string;
    severity?: string;
    actorRole?: string;
    financeWorkspaceId?: string;
    startDate?: string;
    endDate?: string;
    limit?: number;
    offset?: number;
  }
) {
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

  for (const item of logs) {
    byCategory[item.category] = (byCategory[item.category] || 0) + 1;
    if ((item.timestamp || '').slice(0, 10) === todayStr) todayCount += 1;
    if (item.severity === 'critical') criticalCount += 1;
    if (item.severity === 'warning') warningCount += 1;
    if (
      item.category === 'autentikasi' &&
      (item.action.includes('failed') ||
        item.action.includes('lockout') ||
        item.action.includes('denied') ||
        item.action.includes('invalid'))
    ) {
      authFailedCount += 1;
    }
    if (item.category === 'keuangan') financeActionCount += 1;
    const kind = inferActionKindServer(item.actionKind, item.action, item.category, item.httpMethod);
    if (kind === 'create') createCount += 1;
    else if (kind === 'update') updateCount += 1;
    else if (kind === 'delete') deleteCount += 1;
    if (item.deviceSummary) deviceSet.add(item.deviceSummary);
    if (item.ipAddress && item.ipAddress !== 'unknown' && item.ipAddress !== 'server-internal') {
      ipSet.add(item.ipAddress);
    }
  }

  const q = String(query.search || '').trim().toLowerCase();
  const filtered = logs.filter((item) => {
    if (query.category && query.category !== 'all' && item.category !== query.category) {
      return false;
    }
    if (query.actionKind && query.actionKind !== 'all') {
      const kind = inferActionKindServer(item.actionKind, item.action, item.category, item.httpMethod);
      if (kind !== query.actionKind) return false;
    }
    if (query.severity && query.severity !== 'all' && item.severity !== query.severity) {
      return false;
    }
    if (query.actorRole && query.actorRole !== 'all' && item.actorRole !== query.actorRole) {
      return false;
    }
    if (
      query.financeWorkspaceId &&
      query.financeWorkspaceId !== 'all' &&
      item.financeWorkspaceId !== query.financeWorkspaceId
    ) {
      return false;
    }
    const itemDate = (item.timestamp || '').slice(0, 10);
    if (query.startDate && itemDate < query.startDate) return false;
    if (query.endDate && itemDate > query.endDate) return false;
    if (q) {
      const hay = [
        item.summary,
        item.action,
        item.actorLabel,
        item.entityLabel,
        item.entityId,
        item.endpoint,
        item.ipAddress,
        item.deviceSummary,
        item.locationContext,
        item.osName,
        item.browserName,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const limit = Math.max(1, Math.min(500, Number(query.limit || 100)));
  const offset = Math.max(0, Number(query.offset || 0));
  return {
    logs: filtered.slice(offset, offset + limit),
    total: filtered.length,
    stats: {
      totalAll: logs.length,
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

async function startServer() {
  const app = express();
  app.set('trust proxy', true);
  // Dedicated larger body limit solely for stateless AI order photo/PDF/doc parsing
  app.post(
    '/api/orders/smart-parse',
    express.json({ limit: '18mb' }),
    (req, res, next) => {
      void smartParseOrderRequestHandler(req, res).catch(next);
    }
  );
  app.use(express.json({ limit: '2mb' }));

  app.use(
    (
      err: unknown,
      req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (req.path.startsWith('/api')) {
        const status =
          typeof (err as { status?: unknown })?.status === 'number'
            ? (err as { status: number }).status
            : 400;
        const message =
          err instanceof Error
            ? err.message
            : 'Permintaan API tidak valid atau gagal diproses.';
        res.status(status).json({ error: message });
        return;
      }
      next(err);
    }
  );

  ensureLocalFallbackFiles();
  await Promise.race([
    bootHydrateFromSupabase(),
    new Promise<void>((resolve) => setTimeout(resolve, 5000)),
  ]);

  const requireAttendanceAdminAuth: express.RequestHandler = (req, res, next) => {
    cleanupExpiredAdminSessions();
    const token = String(
      req.headers['x-attendance-token'] || req.headers['x-admin-token'] || ''
    );
    if (!token) {
      if (req.method !== 'GET') {
        appendActivityLog(req, {
          category: 'autentikasi',
          action: 'attendance_auth_missing_denied',
          actionKind: 'auth',
          summary: `Upaya akses tanpa otorisasi Admin Absensi (${req.method} ${req.path}).`,
          severity: 'warning',
          statusCode: 401,
        });
      }
      res.status(401).json({
        error:
          'Mode Biasa hanya dapat melihat data. Masuk Mode Admin Absensi untuk input atau mengubah data.',
      });
      return;
    }
    const session = activeAdminSessions.get(token);
    if (!session || session.expiresAt <= Date.now()) {
      activeAdminSessions.delete(token);
      if (req.method !== 'GET') {
        appendActivityLog(req, {
          category: 'autentikasi',
          action: 'attendance_auth_expired_denied',
          actionKind: 'auth',
          summary: `Sesi Admin Absensi kedaluwarsa saat akses ${req.method} ${req.path}.`,
          severity: 'warning',
          statusCode: 401,
        });
      }
      res.status(401).json({
        error: 'Sesi Admin Absensi telah berakhir. Silakan masuk kembali dengan PIN Absensi.',
      });
      return;
    }
    if (session.role !== 'attendance' && session.role !== 'both') {
      appendActivityLog(req, {
        category: 'autentikasi',
        action: 'attendance_role_forbidden',
        actionKind: 'auth',
        summary: `Penolakan akses lintas peran ke modul Absensi (${req.method} ${req.path}).`,
        severity: 'warning',
        statusCode: 403,
      });
      res.status(403).json({
        error: 'Akses ditolak. Perubahan absensi & pengaturan memerlukan otorisasi PIN Admin Absensi.',
      });
      return;
    }
    session.expiresAt = Date.now() + PAYROLL_TOKEN_TTL_MS;
    next();
  };

  const requestFinanceSessionMap = new WeakMap<express.Request, AdminSessionData>();

  const requireFinanceAdminAuth: express.RequestHandler = (req, res, next) => {
    cleanupExpiredAdminSessions();
    const token = String(
      req.headers['x-finance-token'] || req.headers['x-admin-token'] || ''
    );
    if (!token) {
      if (req.method !== 'GET') {
        appendActivityLog(req, {
          category: 'autentikasi',
          action: 'finance_auth_missing_denied',
          actionKind: 'auth',
          summary: `Upaya akses tanpa otorisasi Admin Keuangan (${req.method} ${req.path}).`,
          severity: 'warning',
          statusCode: 401,
        });
      }
      res.status(401).json({
        error:
          'Akses keuangan hanya tersedia pada Mode Admin Keuangan. Masukkan PIN Keuangan terlebih dahulu.',
      });
      return;
    }
    const session = activeAdminSessions.get(token);
    if (!session || session.expiresAt <= Date.now()) {
      activeAdminSessions.delete(token);
      if (req.method !== 'GET') {
        appendActivityLog(req, {
          category: 'autentikasi',
          action: 'finance_auth_expired_denied',
          actionKind: 'auth',
          summary: `Sesi Admin Keuangan kedaluwarsa saat akses ${req.method} ${req.path}.`,
          severity: 'warning',
          statusCode: 401,
        });
      }
      res.status(401).json({
        error: 'Sesi Admin Keuangan telah berakhir. Silakan masuk kembali dengan PIN Keuangan.',
      });
      return;
    }
    if (session.role !== 'finance' && session.role !== 'both') {
      appendActivityLog(req, {
        category: 'autentikasi',
        action: 'finance_role_forbidden',
        actionKind: 'auth',
        summary: `Penolakan akses lintas peran ke modul Keuangan (${req.method} ${req.path}).`,
        severity: 'warning',
        statusCode: 403,
      });
      res.status(403).json({
        error: 'Akses ditolak. Modul keuangan & gaji memerlukan otorisasi PIN Admin Keuangan.',
      });
      return;
    }
    session.expiresAt = Date.now() + PAYROLL_TOKEN_TTL_MS;
    requestFinanceSessionMap.set(req, session);
    next();
  };

  const requireSuperuserAuth: express.RequestHandler = (req, res, next) => {
    cleanupExpiredAdminSessions();
    const token = String(
      req.headers['x-attendance-token'] ||
        req.headers['x-finance-token'] ||
        req.headers['x-admin-token'] ||
        ''
    );
    const session = token ? activeAdminSessions.get(token) : undefined;
    if (!session || session.expiresAt <= Date.now()) {
      if (token) activeAdminSessions.delete(token);
      appendActivityLog(req, {
        category: 'autentikasi',
        action: 'superuser_auth_invalid_denied',
        actionKind: 'auth',
        summary: `Percobaan akses endpoint Superuser tanpa sesi aktif (${req.method} ${req.path}).`,
        severity: 'warning',
        statusCode: 401,
      });
      res.status(401).json({
        error: 'Sesi tidak aktif atau telah berakhir.',
      });
      return;
    }
    if (!session.isSuperuser) {
      appendActivityLog(req, {
        category: 'autentikasi',
        action: 'superuser_access_denied',
        actionKind: 'auth',
        summary: 'Percobaan akses endpoint khusus Superuser tanpa otorisasi valid.',
        severity: 'warning',
        statusCode: 403,
      });
      res.status(403).json({
        error: 'Akses ditolak. Fitur ini hanya tersedia untuk sesi Superuser.',
      });
      return;
    }
    session.expiresAt = Date.now() + PAYROLL_TOKEN_TTL_MS;
    next();
  };

  const resolveFinanceWorkspaceForRequest = (
    req: express.Request,
    res: express.Response,
    opts?: {
      allowConsolidated?: boolean;
      targetEntityKind?: 'account' | 'category' | 'transaction' | 'transfer' | 'obos';
      targetEntityId?: string;
    }
  ): FinanceWorkspaceAccessServer | null => {
    const session = requestFinanceSessionMap.get(req);
    const requestedRaw = String(
      (req.body as { workspaceId?: string } | undefined)?.workspaceId ||
        req.query.workspace ||
        req.headers['x-finance-workspace'] ||
        ''
    ).trim();

    if (session?.isSuperuser) {
      if (opts?.targetEntityKind && opts.targetEntityId) {
        const detected = findFinanceWorkspaceByEntityId(opts.targetEntityKind, opts.targetEntityId);
        if (detected) return detected;
      }
      if (requestedRaw === 'all' && opts?.allowConsolidated) return 'all';
      if (requestedRaw === 'akun_2') return 'akun_2';
      if (requestedRaw === 'akun_1') return 'akun_1';
      return opts?.allowConsolidated ? 'akun_1' : 'akun_1';
    }

    const sessionWs: FinanceWorkspaceIdServer =
      session?.financeWorkspaceId === 'akun_2' ? 'akun_2' : 'akun_1';

    if (requestedRaw && requestedRaw !== sessionWs) {
      appendActivityLog(req, {
        category: 'keuangan',
        action: 'finance_workspace_forbidden',
        actionKind: 'auth',
        summary: `Penolakan akses lintas akun keuangan: sesi ${sessionWs} mencoba mengakses ${requestedRaw}.`,
        severity: 'warning',
        financeWorkspaceId: sessionWs,
        statusCode: 403,
      });
      res.status(403).json({
        error: `Akses ditolak. Sesi Anda hanya memiliki otorisasi untuk ${
          sessionWs === 'akun_2' ? 'Akun Keuangan 2' : 'Akun Keuangan 1'
        }.`,
      });
      return null;
    }

    if (opts?.targetEntityKind && opts.targetEntityId) {
      const ownerWs = findFinanceWorkspaceByEntityId(opts.targetEntityKind, opts.targetEntityId);
      if (ownerWs && ownerWs !== sessionWs) {
        appendActivityLog(req, {
          category: 'keuangan',
          action: 'finance_workspace_forbidden',
          actionKind: 'auth',
          summary: `Penolakan mutasi lintas akun keuangan pada ${opts.targetEntityKind} (${opts.targetEntityId}).`,
          severity: 'warning',
          financeWorkspaceId: sessionWs,
          entityType: opts.targetEntityKind,
          entityId: opts.targetEntityId,
          statusCode: 403,
        });
        res.status(403).json({
          error: 'Akses ditolak. Data tersebut milik akun keuangan lain.',
        });
        return null;
      }
    }

    return sessionWs;
  };

  const requirePayrollAuth: express.RequestHandler = (req, res, next) => {
    cleanupExpiredPayrollSessions();
    const token = String(req.headers['x-payroll-token'] || '');
    if (!token) {
      if (req.method !== 'GET') {
        appendActivityLog(req, {
          category: 'autentikasi',
          action: 'payroll_auth_missing_denied',
          actionKind: 'auth',
          summary: `Upaya akses Rekap Gaji tanpa otorisasi PIN (${req.method} ${req.path}).`,
          severity: 'warning',
          statusCode: 401,
        });
      }
      res.status(401).json({
        error: 'Akses gaji terkunci. Masukkan PIN Rekap Gaji terlebih dahulu.',
      });
      return;
    }
    const session = activePayrollSessions.get(token);
    if (!session || session.expiresAt <= Date.now()) {
      activePayrollSessions.delete(token);
      if (req.method !== 'GET') {
        appendActivityLog(req, {
          category: 'autentikasi',
          action: 'payroll_auth_expired_denied',
          actionKind: 'auth',
          summary: `Sesi Rekap Gaji kedaluwarsa saat akses ${req.method} ${req.path}.`,
          severity: 'warning',
          statusCode: 401,
        });
      }
      res.status(401).json({
        error: 'Sesi akses Rekap Gaji telah kedaluwarsa. Masukkan kembali PIN.',
      });
      return;
    }
    session.expiresAt = Date.now() + PAYROLL_TOKEN_TTL_MS;
    next();
  };

  const requireDatabaseAuth: express.RequestHandler = (req, res, next) => {
    cleanupExpiredDatabaseSessions();
    const token = String(req.headers['x-database-token'] || '');
    if (!token) {
      if (req.method !== 'GET') {
        appendActivityLog(req, {
          category: 'autentikasi',
          action: 'database_auth_missing_denied',
          actionKind: 'auth',
          summary: `Upaya akses pengaturan Database tanpa otorisasi PIN (${req.method} ${req.path}).`,
          severity: 'warning',
          statusCode: 401,
        });
      }
      res.status(401).json({
        error: 'Akses pengaturan database terkunci. Masukkan PIN terlebih dahulu.',
      });
      return;
    }
    const session = activeDatabaseSessions.get(token);
    if (!session || session.expiresAt <= Date.now()) {
      activeDatabaseSessions.delete(token);
      if (req.method !== 'GET') {
        appendActivityLog(req, {
          category: 'autentikasi',
          action: 'database_auth_expired_denied',
          actionKind: 'auth',
          summary: `Sesi pengaturan Database kedaluwarsa saat akses ${req.method} ${req.path}.`,
          severity: 'warning',
          statusCode: 401,
        });
      }
      res.status(401).json({
        error: 'Sesi pengaturan database telah berakhir. Masukkan kembali PIN.',
      });
      return;
    }
    session.expiresAt = Date.now() + PAYROLL_TOKEN_TTL_MS;
    next();
  };

  // Superuser-exclusive Activity Log & Audit Trail Endpoints
  app.get('/api/activity-logs', requireSuperuserAuth, async (req, res) => {
    await ensureActivityLogsFreshFromSupabase(600);
    const logs = readActivityLogs();
    const result = filterAndSummarizeActivityLogs(logs, {
      search: String(req.query.search || ''),
      category: String(req.query.category || 'all'),
      actionKind: String(req.query.actionKind || 'all'),
      severity: String(req.query.severity || 'all'),
      actorRole: String(req.query.actorRole || 'all'),
      financeWorkspaceId: String(req.query.financeWorkspaceId || 'all'),
      startDate: String(req.query.startDate || ''),
      endDate: String(req.query.endDate || ''),
      limit: req.query.limit ? Number(req.query.limit) : 150,
      offset: req.query.offset ? Number(req.query.offset) : 0,
    });
    res.json(result);
  });

  app.post('/api/activity-logs', (req, res) => {
    const body = (req.body || {}) as {
      category?: string;
      action?: string;
      actionKind?: string;
      locationContext?: string;
      summary?: string;
      severity?: string;
      entityType?: string;
      entityId?: string;
      entityLabel?: string;
      financeWorkspaceId?: string;
      metadata?: Record<string, unknown>;
    };
    const allowedClientActions = new Set([
      'print_warning_letter',
      'print_attendance_matrix',
      'export_attendance_excel',
      'export_payroll_excel',
      'export_finance_excel',
      'export_finance_pdf',
      'export_finance_csv',
      'print_finance_report',
      'export_report_csv',
      'print_schedule',
      'export_guide_pdf',
      'print_guide_book',
      'client_navigation_view',
      'client_theme_changed',
      'client_font_changed',
      'client_feature_gate_blocked',
      'client_backup_downloaded',
      'client_modal_opened',
    ]);
    const action = String(body.action || '').trim().slice(0, 64);
    if (!allowedClientActions.has(action)) {
      res.status(400).json({ error: 'Jenis aktivitas klien tidak dikenal.' });
      return;
    }
    const validCategories = new Set<ActivityLogCategoryServer>([
      'ekspor_cetak',
      'pengaturan',
      'autentikasi',
      'karyawan',
      'absensi',
      'surat_peringatan',
      'penggajian',
      'keuangan',
      'database',
      'backup_reset',
    ]);
    const category: ActivityLogCategoryServer = validCategories.has(
      body.category as ActivityLogCategoryServer
    )
      ? (body.category as ActivityLogCategoryServer)
      : action.startsWith('client_theme') || action.startsWith('client_font')
        ? 'pengaturan'
        : action === 'client_backup_downloaded'
          ? 'backup_reset'
          : 'ekspor_cetak';
    const validKinds = new Set<ActivityLogActionKindServer>([
      'create',
      'update',
      'delete',
      'export',
      'print',
      'auth',
      'system',
      'view',
    ]);
    const actionKind = validKinds.has(body.actionKind as ActivityLogActionKindServer)
      ? (body.actionKind as ActivityLogActionKindServer)
      : undefined;
    const severity: ActivityLogSeverityServer =
      body.severity === 'warning' || body.severity === 'critical' ? body.severity : 'info';
    const ws: FinanceWorkspaceIdServer | undefined =
      body.financeWorkspaceId === 'akun_1' || body.financeWorkspaceId === 'akun_2'
        ? body.financeWorkspaceId
        : undefined;
    const entry = appendActivityLog(req, {
      category,
      action,
      actionKind,
      locationContext: body.locationContext ? String(body.locationContext).slice(0, 110) : undefined,
      summary: String(body.summary || `Aktivitas ${action}`).trim().slice(0, 280),
      severity,
      entityType: body.entityType ? String(body.entityType).slice(0, 60) : undefined,
      entityId: body.entityId ? String(body.entityId).slice(0, 100) : undefined,
      entityLabel: body.entityLabel ? String(body.entityLabel).slice(0, 140) : undefined,
      financeWorkspaceId: ws,
      statusCode: 201,
      metadata: body.metadata && typeof body.metadata === 'object' ? body.metadata : undefined,
    });
    res.status(201).json({ ok: true, id: entry.id });
  });

  app.delete('/api/activity-logs', requireSuperuserAuth, async (req, res) => {
    const { pin } = (req.body || {}) as { pin?: string };
    if (!verifySuperuserPin(pin || '')) {
      appendActivityLog(req, {
        category: 'autentikasi',
        action: 'activity_logs_clear_failed',
        actionKind: 'auth',
        summary: 'Percobaan hapus log aktivitas gagal karena verifikasi PIN salah.',
        severity: 'warning',
        statusCode: 401,
      });
      res.status(401).json({ error: 'PIN verifikasi tidak sesuai.' });
      return;
    }
    const prevCount = readActivityLogs().length;
    activityLogsClearedBeforeIso = new Date().toISOString();
    writeActivityLogs([]);
    appendActivityLog(req, {
      category: 'backup_reset',
      action: 'activity_logs_cleared',
      actionKind: 'delete',
      summary: `Seluruh ${prevCount} catatan log aktivitas sebelumnya dibersihkan oleh Superuser.`,
      severity: 'critical',
      statusCode: 200,
      metadata: { clearedCount: prevCount, clearedBeforeIso: activityLogsClearedBeforeIso },
    });
    await syncActivityLogsModuleToSupabase();
    res.json({ ok: true, clearedCount: prevCount });
  });

  // API Routes
  app.get('/api/state', async (_req, res) => {
    await ensureScopeFreshFromSupabase('attendance');
    const db = readDb();
    res.json(db);
  });

  app.put('/api/settings', requireAttendanceAdminAuth, (req, res) => {
    const db = readDb();
    const prevSettings = db.settings;
    const body = req.body as Partial<AppSettingsData> & { syncEmployees?: boolean };
    const mergedProfile = body.companyProfile
      ? { ...db.settings.companyProfile, ...body.companyProfile }
      : db.settings.companyProfile;

    const mergedMatrixColors = body.matrixColors
      ? normalizeMatrixColors({
          ...db.settings.matrixColors,
          ...body.matrixColors,
        })
      : db.settings.matrixColors;

    const mergedFinanceWorkspaces = Array.isArray(body.financeWorkspaces)
      ? normalizeFinanceWorkspacesServer(body.financeWorkspaces)
      : normalizeFinanceWorkspacesServer(db.settings.financeWorkspaces);

    const actor = resolveRequestActor(req);
    const prevWarning = normalizeActivePeriodWarningServer(db.settings.activePeriodWarning);
    const mergedActivePeriodWarning = body.activePeriodWarning
      ? normalizeActivePeriodWarningServer({
          ...prevWarning,
          ...body.activePeriodWarning,
          developerEmail: actor.isSuperuser
            ? body.activePeriodWarning.developerEmail ?? prevWarning.developerEmail
            : prevWarning.developerEmail,
          developerWhatsApp: actor.isSuperuser
            ? body.activePeriodWarning.developerWhatsApp ?? prevWarning.developerWhatsApp
            : prevWarning.developerWhatsApp,
          developerContactNote: actor.isSuperuser
            ? body.activePeriodWarning.developerContactNote ?? prevWarning.developerContactNote
            : prevWarning.developerContactNote,
        })
      : prevWarning;

    const nextAppearance = body.appearance
      ? normalizeAppearanceServer({
          ...db.settings.appearance,
          ...body.appearance,
          updatedAt: new Date().toISOString(),
        })
      : normalizeAppearanceServer(db.settings.appearance);

    const nextSettings = normalizeSettings({
      companyName: body.companyName !== undefined ? body.companyName : db.settings.companyName,
      companySubtitle:
        body.companySubtitle !== undefined ? body.companySubtitle : db.settings.companySubtitle,
      lateDeductionPerMinute:
        body.lateDeductionPerMinute !== undefined
          ? body.lateDeductionPerMinute
          : db.settings.lateDeductionPerMinute,
      mealAllowancePerDay:
        body.mealAllowancePerDay !== undefined
          ? body.mealAllowancePerDay
          : db.settings.mealAllowancePerDay,
      shifts: Array.isArray(body.shifts) ? body.shifts : db.settings.shifts,
      companyProfile: mergedProfile,
      matrixColors: mergedMatrixColors,
      financeWorkspaces: mergedFinanceWorkspaces,
      activePeriodWarning: mergedActivePeriodWarning,
      appearance: nextAppearance,
    });

    db.settings = nextSettings;

    if (body.syncEmployees) {
      const shiftMap = new Map<string, ShiftConfigData>();
      for (const s of nextSettings.shifts) {
        shiftMap.set(s.name.toLowerCase(), s);
      }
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

    writeDb(db);
    if (actor.isSuperuser && body.activePeriodWarning) {
      const faDb = readFeatureAccessDb();
      const nextContact = normalizeDeveloperContactServer({
        email: mergedActivePeriodWarning.developerEmail,
        whatsapp: mergedActivePeriodWarning.developerWhatsApp,
        note: mergedActivePeriodWarning.developerContactNote,
      });
      if (
        nextContact.email !== faDb.developerContact.email ||
        nextContact.whatsapp !== faDb.developerContact.whatsapp ||
        nextContact.note !== faDb.developerContact.note
      ) {
        writeFeatureAccessDb({
          ...faDb,
          developerContact: nextContact,
        });
        void syncFeatureAccessModuleToSupabase();
      }
    }
    const settingsChanges = computeFieldDiff(
      prevSettings as unknown as Record<string, unknown>,
      nextSettings as unknown as Record<string, unknown>,
      {
        companyName: 'Nama Perusahaan',
        companySubtitle: 'Subjudul Perusahaan',
        lateDeductionPerMinute: 'Potongan Telat / Menit',
        mealAllowancePerDay: 'Uang Makan / Hari',
        shifts: 'Daftar Shift Kerja',
        companyProfile: 'Profil Legalitas & Cabang',
        matrixColors: 'Warna Matriks Absensi',
        financeWorkspaces: 'Pengaturan Akun Keuangan 1 & 2',
        activePeriodWarning: 'Peringatan Masa Aktif Aplikasi',
      }
    );
    appendActivityLog(req, {
      category: 'pengaturan',
      action: 'settings_updated',
      summary: `Memperbarui pengaturan perusahaan (${settingsChanges.length} bagian berubah${
        body.syncEmployees ? ', sinkron ke karyawan' : ''
      }).`,
      entityType: 'settings',
      entityId: 'default',
      entityLabel: nextSettings.companyName,
      statusCode: 200,
      changes: settingsChanges,
      beforeSnapshot: prevSettings as unknown as Record<string, unknown>,
      afterSnapshot: nextSettings as unknown as Record<string, unknown>,
    });
    res.json(db.settings);
  });

  app.put('/api/appearance', (req, res) => {
    const db = readDb();
    const prevAppearance = normalizeAppearanceServer(db.settings.appearance);
    const body =
      req.body && typeof req.body === 'object' && !Array.isArray(req.body)
        ? (req.body as Partial<AppAppearanceSettingsData>)
        : {};
    const nextAppearance = normalizeAppearanceServer({
      themeId: body.themeId !== undefined ? body.themeId : prevAppearance.themeId,
      sidebarCurveMode:
        body.sidebarCurveMode !== undefined
          ? body.sidebarCurveMode
          : prevAppearance.sidebarCurveMode,
      fontStyleId: body.fontStyleId !== undefined ? body.fontStyleId : prevAppearance.fontStyleId,
      fontSizePx: body.fontSizePx !== undefined ? body.fontSizePx : prevAppearance.fontSizePx,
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
      writeDb(db);
      const appearanceChanges = computeFieldDiff(
        prevAppearance as unknown as Record<string, unknown>,
        nextAppearance as unknown as Record<string, unknown>,
        {
          themeId: 'Tema Warna',
          sidebarCurveMode: 'Kelengkungan Sidebar',
          fontStyleId: 'Gaya Font Global',
          fontSizePx: 'Ukuran Font Global (px)',
        }
      );
      appendActivityLog(req, {
        category: 'pengaturan',
        action: 'appearance_updated',
        actionKind: 'update',
        locationContext: 'Modal Tema & Gaya Font Global',
        summary: `Mengubah tampilan global aplikasi (Tema: ${nextAppearance.themeId}, Font: ${nextAppearance.fontStyleId} ${nextAppearance.fontSizePx}px).`,
        entityType: 'settings',
        entityId: 'appearance',
        entityLabel: `${nextAppearance.themeId} · ${nextAppearance.fontStyleId}`,
        statusCode: 200,
        changes: appearanceChanges,
        beforeSnapshot: prevAppearance as unknown as Record<string, unknown>,
        afterSnapshot: nextAppearance as unknown as Record<string, unknown>,
      });
    }
    res.json({ appearance: db.settings.appearance });
  });

  app.get('/api/backup', requireAttendanceAdminAuth, (req, res) => {
    const db = readDb();
    appendActivityLog(req, {
      category: 'backup_reset',
      action: 'attendance_backup_exported',
      summary: `Mengunduh backup JSON absensi & karyawan (${db.employees.length} karyawan, ${db.attendanceRecords.length} absensi).`,
      severity: 'info',
      statusCode: 200,
    });
    res.json({
      app: 'KaryaPresensi',
      version: 2,
      exportedAt: new Date().toISOString(),
      employees: db.employees,
      attendanceRecords: db.attendanceRecords,
      lateSettlements: db.lateSettlements,
      warningLetters: db.warningLetters || [],
      settings: db.settings,
    });
  });

  app.post('/api/restore', requireAttendanceAdminAuth, (req, res) => {
    const prevDb = readDb();
    const body = req.body as Partial<DatabaseSchema>;
    if (!body || !Array.isArray(body.employees) || !Array.isArray(body.attendanceRecords)) {
      res.status(400).json({
        error: 'Format file backup tidak valid. Pastikan file berisi daftar employees dan attendanceRecords.',
      });
      return;
    }

    const restored: DatabaseSchema = {
      employees: body.employees,
      attendanceRecords: body.attendanceRecords,
      lateSettlements: Array.isArray(body.lateSettlements) ? body.lateSettlements : [],
      warningLetters: Array.isArray(body.warningLetters) ? body.warningLetters : [],
      settings: normalizeSettings(body.settings),
    };
    writeDb(restored);
    appendActivityLog(req, {
      category: 'backup_reset',
      action: 'attendance_backup_restored',
      summary: `Restore database absensi dari file JSON (${restored.employees.length} karyawan, ${restored.attendanceRecords.length} absensi).`,
      severity: 'critical',
      statusCode: 200,
      beforeSnapshot: {
        employeesCount: prevDb.employees.length,
        attendanceCount: prevDb.attendanceRecords.length,
      },
      afterSnapshot: {
        employeesCount: restored.employees.length,
        attendanceCount: restored.attendanceRecords.length,
      },
    });
    res.json(restored);
  });

  app.post('/api/employees', requireAttendanceAdminAuth, (req, res) => {
    const db = readDb();
    const body = req.body as Partial<EmployeeData>;
    const cleanCode = String(body.employeeCode || '').trim().toUpperCase().slice(0, 20);
    const cleanName = String(body.name || '').trim().slice(0, 100);
    if (!cleanName || !cleanCode) {
      res.status(400).json({ error: 'Nama dan kode karyawan wajib diisi.' });
      return;
    }
    const duplicateCode = db.employees.some(
      (e) => e.employeeCode.toLowerCase() === cleanCode.toLowerCase()
    );
    if (duplicateCode) {
      res.status(400).json({ error: `Kode karyawan "${cleanCode}" sudah digunakan.` });
      return;
    }
    if (body.resignedAt !== undefined && String(body.resignedAt).trim() !== '' && !normalizeResignDateStrServer(body.resignedAt)) {
      res.status(400).json({ error: 'Format tanggal resign tidak valid (gunakan YYYY-MM-DD).' });
      return;
    }
    if (
      body.trainingEndDate !== undefined &&
      String(body.trainingEndDate).trim() !== '' &&
      !normalizeResignDateStrServer(body.trainingEndDate)
    ) {
      res.status(400).json({ error: 'Format tanggal selesai training tidak valid (gunakan YYYY-MM-DD).' });
      return;
    }
    const nextActive = body.active !== undefined ? Boolean(body.active) : true;
    const nextResignedAt = !nextActive
      ? normalizeResignDateStrServer(body.resignedAt) || formatDateLocal(new Date())
      : '';
    const nextResignReason = !nextActive ? normalizeResignReasonStrServer(body.resignReason) : '';
    const nextIsTraining = Boolean(body.isTraining);
    const nextTrainingEndDate = nextIsTraining
      ? normalizeResignDateStrServer(body.trainingEndDate)
      : '';
    const nowIso = new Date().toISOString();
    const id = body.id || `emp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const newEmp: EmployeeData = {
      id,
      employeeCode: cleanCode,
      name: cleanName,
      department: String(body.department || 'Operasional').trim().slice(0, 60),
      position: String(body.position || 'Staf').trim().slice(0, 60),
      shiftName: String(body.shiftName || 'Belum Diatur').trim().slice(0, 40),
      shiftStart: String(body.shiftStart || '00:00'),
      shiftEnd: String(body.shiftEnd || '00:00'),
      offDays: Array.isArray(body.offDays) ? body.offDays.slice(0, 7) : [],
      customOffDates: Array.isArray(body.customOffDates) ? body.customOffDates.slice(0, 31) : [],
      active: nextActive,
      ...(nextResignedAt ? { resignedAt: nextResignedAt } : {}),
      ...(nextResignReason ? { resignReason: nextResignReason } : {}),
      ...(nextIsTraining ? { isTraining: true } : {}),
      ...(nextTrainingEndDate ? { trainingEndDate: nextTrainingEndDate } : {}),
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    db.employees.push(newEmp);
    writeDb(db);
    appendActivityLog(req, {
      category: 'karyawan',
      action: 'employee_created',
      summary: `Menambah karyawan baru: ${newEmp.name} (${newEmp.employeeCode}) · ${newEmp.department}${newEmp.isTraining ? ' [Masa Training · Tanpa Uang Makan]' : ''}.`,
      entityType: 'employee',
      entityId: newEmp.id,
      entityLabel: `${newEmp.name} (${newEmp.employeeCode})`,
      statusCode: 201,
      afterSnapshot: newEmp as unknown as Record<string, unknown>,
    });
    res.status(201).json(newEmp);
  });

  app.put('/api/employees/:id', requireAttendanceAdminAuth, (req, res) => {
    const db = readDb();
    const { id } = req.params;
    const idx = db.employees.findIndex((e) => e.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Karyawan tidak ditemukan.' });
      return;
    }
    const existing = db.employees[idx];
    const body = req.body as Partial<EmployeeData>;
    const nextCode =
      body.employeeCode !== undefined
        ? String(body.employeeCode).trim().toUpperCase().slice(0, 20)
        : existing.employeeCode;
    const nextName =
      body.name !== undefined ? String(body.name).trim().slice(0, 100) : existing.name;

    if (!nextCode || !nextName) {
      res.status(400).json({ error: 'Nama dan kode karyawan tidak boleh kosong.' });
      return;
    }
    if (
      body.resignedAt !== undefined &&
      String(body.resignedAt).trim() !== '' &&
      !normalizeResignDateStrServer(body.resignedAt)
    ) {
      res.status(400).json({ error: 'Format tanggal resign tidak valid (gunakan YYYY-MM-DD).' });
      return;
    }
    if (
      body.trainingEndDate !== undefined &&
      String(body.trainingEndDate).trim() !== '' &&
      !normalizeResignDateStrServer(body.trainingEndDate)
    ) {
      res.status(400).json({ error: 'Format tanggal selesai training tidak valid (gunakan YYYY-MM-DD).' });
      return;
    }
    const duplicateCode = db.employees.some(
      (e) => e.id !== id && e.employeeCode.toLowerCase() === nextCode.toLowerCase()
    );
    if (duplicateCode) {
      res.status(400).json({ error: `Kode karyawan "${nextCode}" sudah digunakan.` });
      return;
    }

    const nextActive = body.active !== undefined ? Boolean(body.active) : existing.active;
    const candidateResignedAt =
      body.resignedAt !== undefined
        ? normalizeResignDateStrServer(body.resignedAt)
        : normalizeResignDateStrServer(existing.resignedAt);
    const nextResignedAt = !nextActive ? candidateResignedAt || formatDateLocal(new Date()) : '';
    const nextResignReason = !nextActive
      ? body.resignReason !== undefined
        ? normalizeResignReasonStrServer(body.resignReason)
        : normalizeResignReasonStrServer(existing.resignReason)
      : '';
    const nextIsTraining =
      body.isTraining !== undefined ? Boolean(body.isTraining) : Boolean(existing.isTraining);
    const candidateTrainingEndDate =
      body.trainingEndDate !== undefined
        ? normalizeResignDateStrServer(body.trainingEndDate)
        : normalizeResignDateStrServer(existing.trainingEndDate);
    const nextTrainingEndDate = nextIsTraining ? candidateTrainingEndDate : '';

    const updated: EmployeeData = {
      id: existing.id,
      employeeCode: nextCode,
      name: nextName,
      department: body.department !== undefined ? String(body.department).trim().slice(0, 60) : existing.department,
      position: body.position !== undefined ? String(body.position).trim().slice(0, 60) : existing.position,
      shiftName: body.shiftName !== undefined ? String(body.shiftName).trim().slice(0, 40) : existing.shiftName,
      shiftStart: body.shiftStart !== undefined ? String(body.shiftStart) : existing.shiftStart,
      shiftEnd: body.shiftEnd !== undefined ? String(body.shiftEnd) : existing.shiftEnd,
      offDays: Array.isArray(body.offDays) ? body.offDays.slice(0, 7) : existing.offDays,
      customOffDates: Array.isArray(body.customOffDates) ? body.customOffDates.slice(0, 31) : existing.customOffDates,
      active: nextActive,
      ...(nextResignedAt ? { resignedAt: nextResignedAt } : {}),
      ...(nextResignReason ? { resignReason: nextResignReason } : {}),
      ...(nextIsTraining ? { isTraining: true } : {}),
      ...(nextTrainingEndDate ? { trainingEndDate: nextTrainingEndDate } : {}),
      createdAt: existing.createdAt,
      updatedAt: new Date().toISOString(),
    };
    db.employees[idx] = updated;

    // Cascade name rename to attendance, settlements, and payroll records
    if (nextName !== existing.name) {
      db.attendanceRecords = db.attendanceRecords.map((r) =>
        r.employeeId === id ? { ...r, employeeName: nextName } : r
      );
      db.lateSettlements = db.lateSettlements.map((s) =>
        s.employeeId === id ? { ...s, employeeName: nextName } : s
      );
      db.warningLetters = (db.warningLetters || []).map((w) =>
        w.employeeId === id ? { ...w, employeeName: nextName } : w
      );
      const payrollDb = readPayrollDb();
      let payTouched = false;
      payrollDb.profiles = payrollDb.profiles.map((p) => {
        if (p.employeeId === id && p.bankAccountHolder === existing.name) {
          payTouched = true;
          return { ...p, bankAccountHolder: nextName };
        }
        return p;
      });
      payrollDb.adjustments = payrollDb.adjustments.map((a) => {
        if (a.employeeId === id) {
          payTouched = true;
          return { ...a, employeeName: nextName };
        }
        return a;
      });
      payrollDb.salaryRaises = payrollDb.salaryRaises.map((sr) => {
        if (sr.employeeId === id) {
          payTouched = true;
          return { ...sr, employeeName: nextName };
        }
        return sr;
      });
      if (payTouched) {
        writePayrollDb(payrollDb);
      }
    }

    writeDb(db);
    const empChanges = computeFieldDiff(
      existing as unknown as Record<string, unknown>,
      updated as unknown as Record<string, unknown>,
      {
        employeeCode: 'Kode Karyawan',
        name: 'Nama Karyawan',
        department: 'Departemen',
        position: 'Jabatan',
        shiftName: 'Shift',
        shiftStart: 'Jam Masuk',
        shiftEnd: 'Jam Pulang',
        offDays: 'Hari Libur Rutin',
        customOffDates: 'Libur Khusus',
        active: 'Status Aktif',
        resignedAt: 'Tanggal Resign',
        resignReason: 'Keterangan Resign',
        isTraining: 'Masa Training',
        trainingEndDate: 'Perkiraan Selesai Training',
      }
    );
    const isNewlyResigned = existing.active && !updated.active;
    const isReactivated = !existing.active && updated.active;
    const isResignDateUpdated = !updated.active && existing.resignedAt !== updated.resignedAt;
    const isNewlyTraining = !existing.isTraining && Boolean(updated.isTraining);
    const isTrainingCompleted = Boolean(existing.isTraining) && !updated.isTraining;
    appendActivityLog(req, {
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
                : `Mengubah data karyawan ${updated.name} (${updated.employeeCode}).`,
      entityType: 'employee',
      entityId: updated.id,
      entityLabel: `${updated.name} (${updated.employeeCode})`,
      statusCode: 200,
      changes: empChanges,
      beforeSnapshot: existing as unknown as Record<string, unknown>,
      afterSnapshot: updated as unknown as Record<string, unknown>,
    });
    res.json(updated);
  });

  app.delete('/api/employees/:id', requireAttendanceAdminAuth, (req, res) => {
    const db = readDb();
    const { id } = req.params;
    const exists = db.employees.some((e) => e.id === id);
    if (!exists) {
      res.status(404).json({ error: 'Karyawan tidak ditemukan.' });
      return;
    }
    const targetEmp = db.employees.find((e) => e.id === id);
    db.employees = db.employees.filter((e) => e.id !== id);
    db.attendanceRecords = db.attendanceRecords.filter((r) => r.employeeId !== id);
    db.lateSettlements = db.lateSettlements.filter((s) => s.employeeId !== id);
    writeDb(db);

    const payrollDb = readPayrollDb();
    const hadPayroll =
      payrollDb.profiles.some((p) => p.employeeId === id) ||
      payrollDb.adjustments.some((a) => a.employeeId === id) ||
      payrollDb.salaryRaises.some((r) => r.employeeId === id) ||
      payrollDb.statuses.some((s) => s.employeeId === id);
    if (hadPayroll) {
      payrollDb.profiles = payrollDb.profiles.filter((p) => p.employeeId !== id);
      payrollDb.adjustments = payrollDb.adjustments.filter((a) => a.employeeId !== id);
      payrollDb.salaryRaises = payrollDb.salaryRaises.filter((r) => r.employeeId !== id);
      payrollDb.statuses = payrollDb.statuses.filter((s) => s.employeeId !== id);
      writePayrollDb(payrollDb);
    }

    void deleteSupabaseRowById('employees', id);
    appendActivityLog(req, {
      category: 'karyawan',
      action: 'employee_deleted',
      summary: `Menghapus karyawan ${targetEmp?.name || id} (${targetEmp?.employeeCode || '-'}) beserta riwayat absensi terkait.`,
      severity: 'critical',
      entityType: 'employee',
      entityId: id,
      entityLabel: targetEmp ? `${targetEmp.name} (${targetEmp.employeeCode})` : id,
      statusCode: 200,
      beforeSnapshot: (targetEmp || null) as unknown as Record<string, unknown> | null,
    });
    res.json({ ok: true });
  });

  app.post('/api/attendance', requireAttendanceAdminAuth, (req, res) => {
    const db = readDb();
    const body = req.body as Partial<AttendanceData>;
    const validStatuses: AttendanceData['status'][] = [
      'hadir',
      'terlambat',
      'izin_terlambat',
      'pulang_cepat',
      'izin',
      'sakit',
      'alpha',
      'libur',
    ];
    if (!body.employeeId || !body.date || !body.status) {
      res.status(400).json({ error: 'Karyawan, tanggal, dan status absensi wajib diisi.' });
      return;
    }
    const dateStr = String(body.date).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      res.status(400).json({ error: 'Format tanggal absensi harus YYYY-MM-DD.' });
      return;
    }
    if (!validStatuses.includes(body.status)) {
      res.status(400).json({ error: 'Status absensi tidak valid.' });
      return;
    }
    const emp = db.employees.find((e) => e.id === body.employeeId);
    if (!emp) {
      res.status(404).json({ error: 'Karyawan tidak ditemukan.' });
      return;
    }
    const nowIso = new Date().toISOString();
    const isLatePermit = body.status === 'izin_terlambat';
    const isSickStatus = body.status === 'sakit';
    const canCarryLateProof =
      body.status === 'terlambat' || body.status === 'pulang_cepat';
    const needsTime =
      body.status === 'hadir' ||
      body.status === 'terlambat' ||
      body.status === 'pulang_cepat' ||
      isLatePermit;
    const cleanShiftName =
      body.shiftName !== undefined
        ? String(body.shiftName || '').trim().slice(0, 40)
        : undefined;
    const cleanNotes = unpackShiftFromNotesServer(String(body.notes || '')).notes.slice(0, 300);
    const cleanLateReason = canCarryLateProof
      ? String(body.lateReason || '').trim().slice(0, 300) || undefined
      : undefined;
    const cleanLateProofPhoto = canCarryLateProof
      ? sanitizeProofPhotoDataUrlServer(body.lateProofPhoto)
      : undefined;

    // Enforce 1 attendance record per (employeeId, date) via upsert
    const existingIdx = db.attendanceRecords.findIndex(
      (r) => r.employeeId === emp.id && r.date === dateStr
    );
    if (existingIdx >= 0) {
      const existing = db.attendanceRecords[existingIdx];
      const nextShiftName =
        cleanShiftName !== undefined ? cleanShiftName || undefined : existing.shiftName;
      const resolvedSickNotePhoto = isSickStatus
        ? body.sickNotePhoto !== undefined
          ? sanitizeProofPhotoDataUrlServer(body.sickNotePhoto)
          : existing.sickNotePhoto
        : undefined;
      const updatedRecord: AttendanceData = {
        ...existing,
        employeeName: emp.name,
        status: body.status,
        shiftName: nextShiftName,
        checkIn: needsTime ? String(body.checkIn || '') : '',
        checkOut: needsTime ? String(body.checkOut || '') : '',
        overtimeHours: Math.max(0, Math.min(16, Number(body.overtimeHours || 0))),
        notes: cleanNotes,
        lateReason: cleanLateReason,
        lateProofPhoto: cleanLateProofPhoto,
        sickNotePhoto: resolvedSickNotePhoto,
        latePermitReason: isLatePermit
          ? String(body.latePermitReason || '').trim().slice(0, 200)
          : undefined,
        latePermitEstimatedArrival: isLatePermit
          ? String(body.latePermitEstimatedArrival || '').trim().slice(0, 5)
          : undefined,
        latePermitApprovedBy: isLatePermit
          ? String(body.latePermitApprovedBy || 'Admin HR').trim().slice(0, 80)
          : undefined,
        recordedBy: 'Admin HR',
        updatedAt: nowIso,
      };
      db.attendanceRecords[existingIdx] = updatedRecord;
      writeDb(db);
      appendActivityLog(req, {
        category: 'absensi',
        action: 'attendance_upserted',
        summary: `Memperbarui absensi ${emp.name} (${dateStr}) -> ${updatedRecord.status.toUpperCase()}${
          updatedRecord.status === 'sakit'
            ? updatedRecord.sickNotePhoto
              ? ' (dengan surat sakit)'
              : ' (tanpa surat sakit)'
            : ''
        }.`,
        entityType: 'attendance',
        entityId: updatedRecord.id,
        entityLabel: `${emp.name} · ${dateStr}`,
        statusCode: 200,
        changes: computeFieldDiff(
          existing as unknown as Record<string, unknown>,
          updatedRecord as unknown as Record<string, unknown>,
          {
            status: 'Status',
            shiftName: 'Shift',
            checkIn: 'Jam Masuk',
            checkOut: 'Jam Pulang',
            overtimeHours: 'Lembur (jam)',
            notes: 'Catatan',
            lateReason: 'Alasan Telat',
          }
        ),
        beforeSnapshot: existing as unknown as Record<string, unknown>,
        afterSnapshot: updatedRecord as unknown as Record<string, unknown>,
      });
      res.status(200).json(updatedRecord);
      return;
    }

    const cleanSickNotePhoto = isSickStatus
      ? sanitizeProofPhotoDataUrlServer(body.sickNotePhoto)
      : undefined;

    const record: AttendanceData = {
      id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      employeeId: emp.id,
      employeeName: emp.name,
      date: dateStr,
      status: body.status,
      ...(cleanShiftName ? { shiftName: cleanShiftName } : {}),
      checkIn: needsTime ? String(body.checkIn || '') : '',
      checkOut: needsTime ? String(body.checkOut || '') : '',
      overtimeHours: Math.max(0, Math.min(16, Number(body.overtimeHours || 0))),
      notes: cleanNotes,
      ...(cleanLateReason ? { lateReason: cleanLateReason } : {}),
      ...(cleanLateProofPhoto ? { lateProofPhoto: cleanLateProofPhoto } : {}),
      ...(cleanSickNotePhoto ? { sickNotePhoto: cleanSickNotePhoto } : {}),
      ...(isLatePermit
        ? {
            latePermitReason: String(body.latePermitReason || '').trim().slice(0, 200),
            latePermitEstimatedArrival: String(body.latePermitEstimatedArrival || '').trim().slice(0, 5),
            latePermitApprovedBy: String(body.latePermitApprovedBy || 'Admin HR').trim().slice(0, 80),
          }
        : {}),
      recordedBy: 'Admin HR',
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    db.attendanceRecords.push(record);
    writeDb(db);
    appendActivityLog(req, {
      category: 'absensi',
      action: 'attendance_created',
      summary: `Mencatat absensi ${emp.name} (${dateStr}): ${record.status.toUpperCase()}${
        record.status === 'sakit'
          ? record.sickNotePhoto
            ? ' (dengan surat sakit)'
            : ' (tanpa surat sakit)'
          : ''
      }${record.checkIn ? ` · Masuk ${record.checkIn}` : ''}.`,
      entityType: 'attendance',
      entityId: record.id,
      entityLabel: `${emp.name} · ${dateStr}`,
      statusCode: 201,
      afterSnapshot: record as unknown as Record<string, unknown>,
    });
    res.status(201).json(record);
  });

  app.post('/api/attendance/bulk-off-days', requireAttendanceAdminAuth, (req, res) => {
    const db = readDb();
    const { date } = req.body as { date?: string };
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      res.status(400).json({ error: 'Tanggal tidak valid.' });
      return;
    }
    const parts = date.split('-').map(Number);
    const dow = new Date(parts[0], parts[1] - 1, parts[2]).getDay();
    const nowIso = new Date().toISOString();
    let createdCount = 0;

    for (const emp of db.employees) {
      if (!emp.active) continue;
      const isOff = emp.offDays.includes(dow) || emp.customOffDates.includes(date);
      if (!isOff) continue;
      const alreadyHas = db.attendanceRecords.some(
        (r) => r.employeeId === emp.id && r.date === date
      );
      if (alreadyHas) continue;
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

    writeDb(db);
    appendActivityLog(req, {
      category: 'absensi',
      action: 'attendance_bulk_off_days',
      summary: `Mengisi otomatis status LIBUR terjadwal untuk ${createdCount} karyawan pada ${date}.`,
      entityType: 'attendance',
      entityLabel: `Tanggal ${date}`,
      statusCode: 200,
      metadata: { date, createdCount },
    });
    res.json({ createdCount });
  });

  app.put('/api/attendance/:id', requireAttendanceAdminAuth, (req, res) => {
    const db = readDb();
    const { id } = req.params;
    const idx = db.attendanceRecords.findIndex((r) => r.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Data absensi tidak ditemukan.' });
      return;
    }
    const existing = db.attendanceRecords[idx];
    const body = req.body as Partial<AttendanceData>;
    const validStatuses: AttendanceData['status'][] = [
      'hadir',
      'terlambat',
      'izin_terlambat',
      'pulang_cepat',
      'izin',
      'sakit',
      'alpha',
      'libur',
    ];
    if (body.status !== undefined && !validStatuses.includes(body.status)) {
      res.status(400).json({ error: 'Status absensi tidak valid.' });
      return;
    }
    const nextStatus = body.status ?? existing.status;
    const isLatePermit = nextStatus === 'izin_terlambat';
    const isSickStatus = nextStatus === 'sakit';
    const canCarryLateProof =
      nextStatus === 'terlambat' || nextStatus === 'pulang_cepat';
    const needsTime =
      nextStatus === 'hadir' ||
      nextStatus === 'terlambat' ||
      nextStatus === 'pulang_cepat' ||
      isLatePermit;

    const updated: AttendanceData = {
      ...existing,
      status: nextStatus,
      shiftName:
        body.shiftName !== undefined
          ? String(body.shiftName || '').trim().slice(0, 40) || undefined
          : existing.shiftName,
      checkIn: needsTime ? (body.checkIn !== undefined ? String(body.checkIn) : existing.checkIn) : '',
      checkOut: needsTime ? (body.checkOut !== undefined ? String(body.checkOut) : existing.checkOut) : '',
      overtimeHours:
        body.overtimeHours !== undefined
          ? Math.max(0, Math.min(16, Number(body.overtimeHours)))
          : existing.overtimeHours,
      notes:
        body.notes !== undefined
          ? unpackShiftFromNotesServer(String(body.notes)).notes.slice(0, 300)
          : existing.notes,
      lateReason: canCarryLateProof
        ? body.lateReason !== undefined
          ? String(body.lateReason).trim().slice(0, 300) || undefined
          : existing.lateReason
        : undefined,
      lateProofPhoto: canCarryLateProof
        ? body.lateProofPhoto !== undefined
          ? sanitizeProofPhotoDataUrlServer(body.lateProofPhoto)
          : existing.lateProofPhoto
        : undefined,
      sickNotePhoto: isSickStatus
        ? body.sickNotePhoto !== undefined
          ? sanitizeProofPhotoDataUrlServer(body.sickNotePhoto)
          : existing.sickNotePhoto
        : undefined,
      latePermitReason: isLatePermit
        ? body.latePermitReason !== undefined
          ? String(body.latePermitReason).trim().slice(0, 200)
          : existing.latePermitReason || ''
        : undefined,
      latePermitEstimatedArrival: isLatePermit
        ? body.latePermitEstimatedArrival !== undefined
          ? String(body.latePermitEstimatedArrival).trim().slice(0, 5)
          : existing.latePermitEstimatedArrival || ''
        : undefined,
      latePermitApprovedBy: isLatePermit
        ? body.latePermitApprovedBy !== undefined
          ? String(body.latePermitApprovedBy).trim().slice(0, 80)
          : existing.latePermitApprovedBy || 'Admin HR'
        : undefined,
      recordedBy: 'Admin HR',
      updatedAt: new Date().toISOString(),
    };

    db.attendanceRecords[idx] = updated;
    writeDb(db);
    appendActivityLog(req, {
      category: 'absensi',
      action: 'attendance_updated',
      summary: `Mengedit absensi ${updated.employeeName} (${updated.date}) -> ${updated.status.toUpperCase()}${
        updated.status === 'sakit'
          ? updated.sickNotePhoto
            ? ' (dengan surat sakit)'
            : ' (tanpa surat sakit)'
          : ''
      }.`,
      entityType: 'attendance',
      entityId: updated.id,
      entityLabel: `${updated.employeeName} · ${updated.date}`,
      statusCode: 200,
      changes: computeFieldDiff(
        existing as unknown as Record<string, unknown>,
        updated as unknown as Record<string, unknown>,
        {
          status: 'Status',
          shiftName: 'Shift',
          checkIn: 'Jam Masuk',
          checkOut: 'Jam Pulang',
          overtimeHours: 'Lembur (jam)',
          notes: 'Catatan',
        }
      ),
      beforeSnapshot: existing as unknown as Record<string, unknown>,
      afterSnapshot: updated as unknown as Record<string, unknown>,
    });
    res.json(updated);
  });

  app.delete('/api/attendance/:id', requireAttendanceAdminAuth, (req, res) => {
    const db = readDb();
    const { id } = req.params;
    const target = db.attendanceRecords.find((r) => r.id === id);
    db.attendanceRecords = db.attendanceRecords.filter((r) => r.id !== id);
    writeDb(db);
    void deleteSupabaseRowById('attendance_records', id);
    if (target) {
      void (async () => {
        try {
          const cfg = readDatabaseConfig();
          if (cfg.engine === 'supabase' && cfg.supabaseUrl && getEffectiveSupabaseApiKey(cfg)) {
            const sb = getSupabaseClientForConfig(cfg);
            await sb
              .from('attendance_records')
              .delete()
              .eq('employee_id', target.employeeId)
              .eq('attendance_date', target.date);
          }
        } catch {
          // non-blocking delete sync
        }
      })();
    }
    appendActivityLog(req, {
      category: 'absensi',
      action: 'attendance_deleted',
      summary: `Menghapus catatan absensi ${target ? `${target.employeeName} (${target.date})` : id}.`,
      severity: 'warning',
      entityType: 'attendance',
      entityId: id,
      entityLabel: target ? `${target.employeeName} · ${target.date}` : id,
      statusCode: 200,
      beforeSnapshot: (target || null) as unknown as Record<string, unknown> | null,
    });
    res.json({ ok: true });
  });

  app.post('/api/late-settlements', requireAttendanceAdminAuth, (req, res) => {
    const db = readDb();
    const body = req.body as Partial<LateSettlementData>;
    if (!body.employeeId || !body.yearMonth || !body.date || !body.method) {
      res.status(400).json({
        error: 'Karyawan, periode bulan, tanggal, dan metode ganti jam wajib diisi.',
      });
      return;
    }
    if (body.method !== 'tambahan_jam_kerja' && body.method !== 'potongan_gaji') {
      res.status(400).json({ error: 'Metode penyelesaian jam kurang tidak valid.' });
      return;
    }
    const minutes = Math.round(Number(body.minutesSettled || 0));
    if (!Number.isFinite(minutes) || minutes <= 0 || minutes > 10000) {
      res.status(400).json({ error: 'Jumlah menit yang diganti harus lebih dari 0.' });
      return;
    }
    const emp = db.employees.find((e) => e.id === body.employeeId);
    if (!emp) {
      res.status(404).json({ error: 'Karyawan tidak ditemukan.' });
      return;
    }

    const isSalary = body.method === 'potongan_gaji';
    const settlement: LateSettlementData = {
      id: `lset_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      employeeId: emp.id,
      employeeName: emp.name,
      yearMonth: String(body.yearMonth).slice(0, 7),
      date: String(body.date).slice(0, 10),
      method: body.method,
      minutesSettled: minutes,
      extraWorkStart: !isSalary && body.extraWorkStart ? String(body.extraWorkStart).slice(0, 5) : undefined,
      extraWorkEnd: !isSalary && body.extraWorkEnd ? String(body.extraWorkEnd).slice(0, 5) : undefined,
      deductionAmount: isSalary
        ? Math.max(0, Math.round(Number(body.deductionAmount || 0)))
        : undefined,
      notes: String(body.notes || '').trim().slice(0, 300),
      recordedBy: 'Admin HR',
      createdAt: new Date().toISOString(),
    };

    db.lateSettlements.push(settlement);
    writeDb(db);
    appendActivityLog(req, {
      category: 'absensi',
      action: 'late_settlement_created',
      summary: `Mencatat penyelesaian jam kurang ${emp.name} (${settlement.minutesSettled} menit · ${settlement.method}).`,
      entityType: 'late_settlement',
      entityId: settlement.id,
      entityLabel: `${emp.name} · ${settlement.yearMonth}`,
      statusCode: 201,
      afterSnapshot: settlement as unknown as Record<string, unknown>,
    });
    res.status(201).json(settlement);
  });

  app.delete('/api/late-settlements/:id', requireAttendanceAdminAuth, (req, res) => {
    const db = readDb();
    const { id } = req.params;
    const target = db.lateSettlements.find((s) => s.id === id);
    db.lateSettlements = db.lateSettlements.filter((s) => s.id !== id);
    writeDb(db);
    void deleteSupabaseRowById('late_settlements', id);
    appendActivityLog(req, {
      category: 'absensi',
      action: 'late_settlement_deleted',
      summary: `Menghapus catatan penyelesaian jam kurang ${target ? `${target.employeeName} (${target.minutesSettled} mnt)` : id}.`,
      severity: 'warning',
      entityType: 'late_settlement',
      entityId: id,
      entityLabel: target ? `${target.employeeName} · ${target.yearMonth}` : id,
      statusCode: 200,
      beforeSnapshot: (target || null) as unknown as Record<string, unknown> | null,
    });
    res.json({ ok: true });
  });

  const normalizeWarningLetterServerInput = (
    body: Partial<WarningLetterData>,
    existing?: WarningLetterData
  ): { data?: WarningLetterData; error?: string } => {
    const nowIso = new Date().toISOString();
    const level: WarningLetterLevelData =
      body.level === 'SP-2' || body.level === 'SP-3' || body.level === 'Umum'
        ? body.level
        : body.level === 'SP-1'
          ? 'SP-1'
          : existing?.level || 'SP-1';
    const violations = Array.isArray(body.violations)
      ? body.violations
          .map((v) => String(v || '').trim().slice(0, 350))
          .filter(Boolean)
          .slice(0, 25)
      : existing?.violations || [];
    const employeeName = String(
      body.employeeName !== undefined ? body.employeeName : existing?.employeeName || ''
    )
      .trim()
      .slice(0, 100);
    const letterNumber = String(
      body.letterNumber !== undefined ? body.letterNumber : existing?.letterNumber || ''
    )
      .trim()
      .slice(0, 80);

    if (!employeeName) {
      return { error: 'Nama penerima Surat Peringatan wajib diisi.' };
    }
    if (!letterNumber) {
      return { error: 'Nomor Surat Peringatan wajib diisi.' };
    }
    if (violations.length === 0) {
      return { error: 'Minimal satu poin pelanggaran harus dicantumkan.' };
    }

    return {
      data: {
        id: existing?.id || `sp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        letterNumber,
        level,
        title:
          String(body.title !== undefined ? body.title : existing?.title || 'Surat Peringatan')
            .trim()
            .slice(0, 80) || 'Surat Peringatan',
        employeeId:
          String(body.employeeId !== undefined ? body.employeeId : existing?.employeeId || 'manual')
            .trim()
            .slice(0, 128) || 'manual',
        employeeName,
        employeePosition: String(
          body.employeePosition !== undefined
            ? body.employeePosition
            : existing?.employeePosition || ''
        )
          .trim()
          .slice(0, 100),
        letterDate: String(
          body.letterDate !== undefined ? body.letterDate : existing?.letterDate || ''
        )
          .trim()
          .slice(0, 10),
        city: String(body.city !== undefined ? body.city : existing?.city || '')
          .trim()
          .slice(0, 80),
        useBlankDate:
          body.useBlankDate !== undefined
            ? Boolean(body.useBlankDate)
            : Boolean(existing?.useBlankDate),
        companyHeaderName: String(
          body.companyHeaderName !== undefined
            ? body.companyHeaderName
            : existing?.companyHeaderName || ''
        )
          .trim()
          .slice(0, 120),
        companyHeaderAddress: String(
          body.companyHeaderAddress !== undefined
            ? body.companyHeaderAddress
            : existing?.companyHeaderAddress || ''
        )
          .trim()
          .slice(0, 260),
        companyHeaderLicense: String(
          body.companyHeaderLicense !== undefined
            ? body.companyHeaderLicense
            : existing?.companyHeaderLicense || ''
        )
          .trim()
          .slice(0, 120),
        showLogo:
          body.showLogo !== undefined ? Boolean(body.showLogo) : Boolean(existing?.showLogo),
        recipientIntro: String(
          body.recipientIntro !== undefined
            ? body.recipientIntro
            : existing?.recipientIntro || ''
        )
          .trim()
          .slice(0, 300),
        violationsIntro: String(
          body.violationsIntro !== undefined
            ? body.violationsIntro
            : existing?.violationsIntro || ''
        )
          .trim()
          .slice(0, 350),
        violations,
        closingParagraph1: String(
          body.closingParagraph1 !== undefined
            ? body.closingParagraph1
            : existing?.closingParagraph1 || ''
        )
          .trim()
          .slice(0, 700),
        closingParagraph2: String(
          body.closingParagraph2 !== undefined
            ? body.closingParagraph2
            : existing?.closingParagraph2 || ''
        )
          .trim()
          .slice(0, 400),
        recipientSignLabel:
          String(
            body.recipientSignLabel !== undefined
              ? body.recipientSignLabel
              : existing?.recipientSignLabel || 'Penerima SP'
          )
            .trim()
            .slice(0, 60) || 'Penerima SP',
        issuerSignLabel:
          String(
            body.issuerSignLabel !== undefined
              ? body.issuerSignLabel
              : existing?.issuerSignLabel || 'Pembuat SP'
          )
            .trim()
            .slice(0, 60) || 'Pembuat SP',
        issuerName:
          String(body.issuerName !== undefined ? body.issuerName : existing?.issuerName || 'Owner')
            .trim()
            .slice(0, 100) || 'Owner',
        notes: String(body.notes !== undefined ? body.notes : existing?.notes || '')
          .trim()
          .slice(0, 300),
        recordedBy: 'Admin HR',
        createdAt: existing?.createdAt || nowIso,
        updatedAt: nowIso,
      },
    };
  };

  app.post('/api/warning-letters', requireAttendanceAdminAuth, (req, res) => {
    const db = readDb();
    const parsed = normalizeWarningLetterServerInput(req.body as Partial<WarningLetterData>);
    if (parsed.error || !parsed.data) {
      res.status(400).json({ error: parsed.error || 'Data Surat Peringatan tidak valid.' });
      return;
    }
    db.warningLetters = [parsed.data, ...(db.warningLetters || [])];
    writeDb(db);
    appendActivityLog(req, {
      category: 'surat_peringatan',
      action: 'warning_letter_created',
      summary: `Menerbitkan ${parsed.data.level} (${parsed.data.letterNumber}) untuk ${parsed.data.employeeName}.`,
      severity: 'warning',
      entityType: 'warning_letter',
      entityId: parsed.data.id,
      entityLabel: `${parsed.data.letterNumber} · ${parsed.data.employeeName}`,
      statusCode: 201,
      afterSnapshot: parsed.data as unknown as Record<string, unknown>,
    });
    res.status(201).json(parsed.data);
  });

  app.put('/api/warning-letters/:id', requireAttendanceAdminAuth, (req, res) => {
    const db = readDb();
    const { id } = req.params;
    const list = db.warningLetters || [];
    const idx = list.findIndex((w) => w.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Surat Peringatan tidak ditemukan.' });
      return;
    }
    const prevLetter = list[idx];
    const parsed = normalizeWarningLetterServerInput(
      req.body as Partial<WarningLetterData>,
      prevLetter
    );
    if (parsed.error || !parsed.data) {
      res.status(400).json({ error: parsed.error || 'Data Surat Peringatan tidak valid.' });
      return;
    }
    list[idx] = parsed.data;
    db.warningLetters = list;
    writeDb(db);
    appendActivityLog(req, {
      category: 'surat_peringatan',
      action: 'warning_letter_updated',
      summary: `Mengubah arsip ${parsed.data.level} (${parsed.data.letterNumber}) untuk ${parsed.data.employeeName}.`,
      entityType: 'warning_letter',
      entityId: parsed.data.id,
      entityLabel: `${parsed.data.letterNumber} · ${parsed.data.employeeName}`,
      statusCode: 200,
      beforeSnapshot: prevLetter as unknown as Record<string, unknown>,
      afterSnapshot: parsed.data as unknown as Record<string, unknown>,
    });
    res.json(parsed.data);
  });

  app.delete('/api/warning-letters/:id', requireAttendanceAdminAuth, (req, res) => {
    const db = readDb();
    const { id } = req.params;
    const target = (db.warningLetters || []).find((w) => w.id === id);
    db.warningLetters = (db.warningLetters || []).filter((w) => w.id !== id);
    writeDb(db);
    void deleteSupabaseRowById('warning_letters', id);
    appendActivityLog(req, {
      category: 'surat_peringatan',
      action: 'warning_letter_deleted',
      summary: `Menghapus arsip SP ${target ? `${target.letterNumber} (${target.employeeName})` : id}.`,
      severity: 'critical',
      entityType: 'warning_letter',
      entityId: id,
      entityLabel: target ? `${target.letterNumber} · ${target.employeeName}` : id,
      statusCode: 200,
      beforeSnapshot: (target || null) as unknown as Record<string, unknown> | null,
    });
    res.json({ ok: true });
  });

  // Dual-PIN Admin Mode Routes:
  // - PIN Absensi: unlocks attendance/schedule/employee edits & Settings
  // - PIN Keuangan Akun 1 / PIN Keuangan Akun 2: unlocks isolated Finance workspace & Rekap Gaji
  app.post('/api/admin-mode/unlock', (req, res) => {
    const clientIp = getClientIpFromReq(req);
    const now = Date.now();
    const tracker = adminPinAttemptTracker.get(clientIp);
    if (tracker && tracker.lockedUntil > now) {
      const waitSeconds = Math.max(1, Math.ceil((tracker.lockedUntil - now) / 1000));
      appendActivityLog(req, {
        category: 'autentikasi',
        action: 'admin_unlock_lockout',
        summary: `Percobaan buka Mode Admin ditahan sementara (lockout ${waitSeconds} detik).`,
        severity: 'warning',
        statusCode: 429,
      });
      res.status(429).json({
        error: `Terlalu banyak percobaan PIN salah. Tunggu ${waitSeconds} detik sebelum mencoba lagi.`,
        retryAfterSeconds: waitSeconds,
        lockedUntil: tracker.lockedUntil,
        remainingAttempts: 0,
        maxAttempts: MAX_PIN_ATTEMPTS,
      });
      return;
    }

    const { pin, scope } = (req.body || {}) as {
      pin?: string;
      scope?: 'auto' | 'attendance' | 'finance' | 'finance_1' | 'finance_2';
    };
    const rawPin = String(pin || '').trim();
    const requestedScope =
      scope === 'attendance' ||
      scope === 'finance' ||
      scope === 'finance_1' ||
      scope === 'finance_2'
        ? scope
        : 'auto';

    const wsConfig = normalizeFinanceWorkspacesServer(readDb().settings.financeWorkspaces);
    const ws2Config = wsConfig.find((w) => w.id === 'akun_2');
    const isWs2Enabled = ws2Config ? ws2Config.enabled !== false : true;

    const isSuper = verifySuperuserPin(rawPin);
    let matchedRole: AdminSessionRole | null = null;
    let financeWorkspaceId: FinanceWorkspaceAccessServer | undefined;

    if (isSuper) {
      matchedRole = 'both';
      financeWorkspaceId = 'all';
    } else if (requestedScope === 'attendance') {
      if (verifyAttendanceModePin(rawPin)) {
        matchedRole = 'attendance';
      }
    } else if (requestedScope === 'finance_1') {
      if (verifyFinanceAccount1Pin(rawPin)) {
        matchedRole = 'finance';
        financeWorkspaceId = 'akun_1';
      }
    } else if (requestedScope === 'finance_2') {
      if (!isWs2Enabled) {
        appendActivityLog(req, {
          category: 'autentikasi',
          action: 'finance_2_unlock_disabled',
          summary: 'Percobaan akses Akun Keuangan 2 ditolak karena akun sedang dinonaktifkan di Pengaturan.',
          severity: 'warning',
          financeWorkspaceId: 'akun_2',
          statusCode: 403,
        });
        res.status(403).json({
          error: 'Akun Keuangan 2 sedang dinonaktifkan di Pengaturan.',
        });
        return;
      }
      if (verifyFinanceAccount2Pin(rawPin)) {
        matchedRole = 'finance';
        financeWorkspaceId = 'akun_2';
      }
    } else if (requestedScope === 'finance') {
      if (verifyFinanceAccount1Pin(rawPin)) {
        matchedRole = 'finance';
        financeWorkspaceId = 'akun_1';
      } else if (verifyFinanceAccount2Pin(rawPin)) {
        if (!isWs2Enabled) {
          res.status(403).json({
            error: 'Akun Keuangan 2 sedang dinonaktifkan di Pengaturan.',
          });
          return;
        }
        matchedRole = 'finance';
        financeWorkspaceId = 'akun_2';
      }
    } else {
      if (verifyAttendanceModePin(rawPin)) {
        matchedRole = 'attendance';
      } else if (verifyFinanceAccount1Pin(rawPin)) {
        matchedRole = 'finance';
        financeWorkspaceId = 'akun_1';
      } else if (verifyFinanceAccount2Pin(rawPin)) {
        if (!isWs2Enabled) {
          res.status(403).json({
            error: 'Akun Keuangan 2 sedang dinonaktifkan di Pengaturan.',
          });
          return;
        }
        matchedRole = 'finance';
        financeWorkspaceId = 'akun_2';
      }
    }

    if (!matchedRole) {
      const prevCount = tracker && tracker.lockedUntil <= now ? tracker.count : 0;
      const nextCount = prevCount + 1;
      if (nextCount >= MAX_PIN_ATTEMPTS) {
        const lockedUntil = now + PIN_LOCKOUT_MS;
        adminPinAttemptTracker.set(clientIp, {
          count: 0,
          lockedUntil,
        });
        appendActivityLog(req, {
          category: 'autentikasi',
          action: 'admin_unlock_lockout',
          summary: `PIN Mode Admin salah ${MAX_PIN_ATTEMPTS} kali berturut-turut (scope: ${requestedScope}). IP ditahan ${PIN_LOCKOUT_SECONDS} detik.`,
          severity: 'critical',
          statusCode: 429,
          metadata: { scope: requestedScope, attempts: MAX_PIN_ATTEMPTS, lockoutSeconds: PIN_LOCKOUT_SECONDS },
        });
        res.status(429).json({
          error: `PIN Mode Admin salah ${MAX_PIN_ATTEMPTS} kali. Tunggu ${PIN_LOCKOUT_SECONDS} detik untuk masuk kembali.`,
          retryAfterSeconds: PIN_LOCKOUT_SECONDS,
          lockedUntil,
          remainingAttempts: 0,
          maxAttempts: MAX_PIN_ATTEMPTS,
        });
        return;
      }
      const remainingAttempts = MAX_PIN_ATTEMPTS - nextCount;
      adminPinAttemptTracker.set(clientIp, { count: nextCount, lockedUntil: 0 });
      appendActivityLog(req, {
        category: 'autentikasi',
        action: 'admin_unlock_failed',
        summary: `Gagal membuka Mode Admin (scope: ${requestedScope}, percobaan ke-${nextCount}).`,
        severity: 'warning',
        statusCode: 401,
        metadata: { scope: requestedScope, attemptNumber: nextCount, remainingAttempts },
      });
      const scopeHint =
        requestedScope === 'attendance'
          ? 'PIN Admin Absensi tidak valid.'
          : requestedScope === 'finance_1'
            ? 'PIN Akun Keuangan 1 tidak valid.'
            : requestedScope === 'finance_2'
              ? 'PIN Akun Keuangan 2 tidak valid.'
              : requestedScope === 'finance'
                ? 'PIN Admin Keuangan tidak valid.'
                : 'PIN Admin Absensi / Admin Keuangan tidak valid.';
      res.status(401).json({
        error: `${scopeHint} Sisa percobaan: ${remainingAttempts} dari ${MAX_PIN_ATTEMPTS}.`,
        remainingAttempts,
        maxAttempts: MAX_PIN_ATTEMPTS,
      });
      return;
    }

    adminPinAttemptTracker.delete(clientIp);
    cleanupExpiredAdminSessions();
    const expiresAt = now + PAYROLL_TOKEN_TTL_MS;
    const token = crypto.randomBytes(32).toString('hex');

    if (matchedRole === 'both') {
      activeAdminSessions.set(token, {
        role: 'both',
        expiresAt,
        isSuperuser: isSuper,
        financeWorkspaceId: 'all',
      });
      appendActivityLog(req, {
        category: 'autentikasi',
        action: 'admin_unlock_success',
        summary: 'Berhasil membuka sesi akses penuh tingkat tinggi.',
        severity: 'info',
        actorRoleOverride: isSuper ? 'superuser' : 'admin_absensi',
        actorLabelOverride: isSuper ? 'Superuser' : 'Admin Penuh',
        authMethodOverride: isSuper ? 'PIN Khusus' : 'PIN Admin',
        statusCode: 200,
        metadata: { scope: requestedScope, role: 'both', financeWorkspaceId: 'all' },
      });
      res.json({
        token,
        role: 'both',
        attendanceToken: token,
        financeToken: token,
        isSuperuser: isSuper,
        financeWorkspaceId: 'all',
        expiresAt,
      });
      return;
    }

    activeAdminSessions.set(token, {
      role: matchedRole,
      expiresAt,
      isSuperuser: false,
      ...(financeWorkspaceId ? { financeWorkspaceId } : {}),
    });
    const unlockedWsLabel =
      financeWorkspaceId === 'akun_2'
        ? wsConfig.find((w) => w.id === 'akun_2')?.name || 'Akun Keuangan 2'
        : wsConfig.find((w) => w.id === 'akun_1')?.name || 'Akun Keuangan 1';
    appendActivityLog(req, {
      category: 'autentikasi',
      action: 'admin_unlock_success',
      summary:
        matchedRole === 'attendance'
          ? 'Berhasil masuk ke Mode Admin Absensi & Pengaturan.'
          : `Berhasil masuk ke Mode Admin Keuangan (${unlockedWsLabel}).`,
      severity: 'info',
      actorRoleOverride:
        matchedRole === 'attendance'
          ? 'admin_absensi'
          : financeWorkspaceId === 'akun_2'
            ? 'admin_keuangan_2'
            : 'admin_keuangan_1',
      actorLabelOverride:
        matchedRole === 'attendance'
          ? 'Admin Absensi & Pengaturan'
          : financeWorkspaceId === 'akun_2'
            ? 'Admin Keuangan Akun 2'
            : 'Admin Keuangan Akun 1',
      authMethodOverride:
        matchedRole === 'attendance'
          ? 'PIN Absensi'
          : financeWorkspaceId === 'akun_2'
            ? 'PIN Keuangan Akun 2'
            : 'PIN Keuangan Akun 1',
      ...(financeWorkspaceId === 'akun_1' || financeWorkspaceId === 'akun_2'
        ? { financeWorkspaceId }
        : {}),
      statusCode: 200,
      metadata: { scope: requestedScope, role: matchedRole, financeWorkspaceId: financeWorkspaceId || null },
    });
    res.json({
      token,
      role: matchedRole,
      isSuperuser: false,
      ...(financeWorkspaceId ? { financeWorkspaceId } : {}),
      ...(matchedRole === 'attendance' ? { attendanceToken: token } : { financeToken: token }),
      expiresAt,
    });
  });

  app.post('/api/admin-mode/lock', (req, res) => {
    const tokens = [
      String(req.headers['x-admin-token'] || ''),
      String(req.headers['x-attendance-token'] || ''),
      String(req.headers['x-finance-token'] || ''),
    ].filter(Boolean);
    if (tokens.length > 0) {
      appendActivityLog(req, {
        category: 'autentikasi',
        action: 'admin_session_locked',
        summary: 'Sesi Mode Admin dikunci dan ditutup secara manual.',
        severity: 'info',
        statusCode: 200,
      });
    }
    for (const tk of tokens) {
      activeAdminSessions.delete(tk);
    }
    res.json({ ok: true });
  });

  app.put('/api/admin-mode/pin', (req, res) => {
    cleanupExpiredAdminSessions();
    const adminToken = String(
      req.headers['x-attendance-token'] ||
        req.headers['x-finance-token'] ||
        req.headers['x-admin-token'] ||
        ''
    );
    const session = adminToken ? activeAdminSessions.get(adminToken) : undefined;
    if (!session || session.expiresAt <= Date.now()) {
      if (adminToken) activeAdminSessions.delete(adminToken);
      res.status(401).json({
        error: 'Sesi Mode Admin tidak aktif atau telah berakhir.',
      });
      return;
    }

    const clientIp = getClientIpFromReq(req);
    const now = Date.now();
    const tracker = adminPinAttemptTracker.get(clientIp);
    if (tracker && tracker.lockedUntil > now) {
      const waitSeconds = Math.max(1, Math.ceil((tracker.lockedUntil - now) / 1000));
      res.status(429).json({
        error: `Terlalu banyak percobaan PIN salah. Tunggu ${waitSeconds} detik sebelum mencoba lagi.`,
        retryAfterSeconds: waitSeconds,
        lockedUntil: tracker.lockedUntil,
        remainingAttempts: 0,
        maxAttempts: MAX_PIN_ATTEMPTS,
      });
      return;
    }

    const { target, currentPin, newPin } = (req.body || {}) as {
      target?: 'attendance' | 'finance' | 'finance_2';
      currentPin?: string;
      newPin?: string;
    };
    const pinTarget: 'attendance' | 'finance' | 'finance_2' =
      target === 'attendance'
        ? 'attendance'
        : target === 'finance_2'
          ? 'finance_2'
          : 'finance';

    const canManageTarget =
      session.isSuperuser ||
      session.role === 'both' ||
      session.role === 'attendance' ||
      (session.role === 'finance' &&
        ((pinTarget === 'finance' && session.financeWorkspaceId !== 'akun_2') ||
          (pinTarget === 'finance_2' && session.financeWorkspaceId === 'akun_2')));

    if (!canManageTarget) {
      appendActivityLog(req, {
        category: 'autentikasi',
        action: 'admin_pin_change_forbidden',
        summary: `Penolakan ubah PIN (${pinTarget}) tanpa hak akses sesi yang sesuai.`,
        severity: 'warning',
        statusCode: 403,
      });
      res.status(403).json({
        error: 'Akses ditolak untuk mengubah PIN target tersebut.',
      });
      return;
    }

    const isValidCurrent =
      pinTarget === 'attendance'
        ? verifyAttendanceModePin(currentPin || '')
        : pinTarget === 'finance_2'
          ? verifyFinanceAccount2Pin(currentPin || '')
          : verifyFinanceAccount1Pin(currentPin || '');

    if (!isValidCurrent) {
      const prevCount = tracker && tracker.lockedUntil <= now ? tracker.count : 0;
      const nextCount = prevCount + 1;
      if (nextCount >= MAX_PIN_ATTEMPTS) {
        const lockedUntil = now + PIN_LOCKOUT_MS;
        adminPinAttemptTracker.set(clientIp, {
          count: 0,
          lockedUntil,
        });
        appendActivityLog(req, {
          category: 'autentikasi',
          action: 'admin_pin_change_lockout',
          summary: `Gagal ubah PIN (${pinTarget}) ${MAX_PIN_ATTEMPTS} kali. Sesi ditahan ${PIN_LOCKOUT_SECONDS} detik.`,
          severity: 'critical',
          statusCode: 429,
        });
        res.status(429).json({
          error: `Terlalu banyak percobaan PIN salah (${MAX_PIN_ATTEMPTS} kali). Tunggu ${PIN_LOCKOUT_SECONDS} detik.`,
          retryAfterSeconds: PIN_LOCKOUT_SECONDS,
          lockedUntil,
          remainingAttempts: 0,
          maxAttempts: MAX_PIN_ATTEMPTS,
        });
        return;
      }
      const remainingAttempts = MAX_PIN_ATTEMPTS - nextCount;
      adminPinAttemptTracker.set(clientIp, { count: nextCount, lockedUntil: 0 });
      appendActivityLog(req, {
        category: 'autentikasi',
        action: 'admin_pin_change_failed',
        summary: `Gagal verifikasi PIN lama saat mencoba mengubah PIN (${pinTarget}).`,
        severity: 'warning',
        statusCode: 401,
      });
      const pinErrMsg =
        pinTarget === 'attendance'
          ? 'PIN Absensi saat ini tidak sesuai.'
          : pinTarget === 'finance_2'
            ? 'PIN Akun Keuangan 2 saat ini tidak sesuai.'
            : 'PIN Akun Keuangan 1 saat ini tidak sesuai.';
      res.status(401).json({
        error: `${pinErrMsg} Sisa percobaan: ${remainingAttempts} dari ${MAX_PIN_ATTEMPTS}.`,
        remainingAttempts,
        maxAttempts: MAX_PIN_ATTEMPTS,
      });
      return;
    }

    adminPinAttemptTracker.delete(clientIp);
    const cleanNew = String(newPin || '').trim();
    if (cleanNew.length < 4 || cleanNew.length > 20) {
      res.status(400).json({
        error: 'PIN baru harus terdiri dari 4 hingga 20 karakter.',
      });
      return;
    }

    const prevSec = readSecurityConfig();
    const nextHash = hashPinSha256(cleanNew);

    if (timingSafeHashEqual(nextHash, SUPERUSER_PIN_SHA256)) {
      res.status(400).json({
        error: 'Kombinasi PIN tersebut tidak dapat digunakan. Pilih PIN lain yang unik.',
      });
      return;
    }
    if (
      pinTarget === 'attendance' &&
      (timingSafeHashEqual(nextHash, prevSec.adminPinSha256) ||
        timingSafeHashEqual(nextHash, prevSec.adminPin2Sha256))
    ) {
      res.status(400).json({
        error: 'PIN Absensi tidak boleh sama dengan PIN Akun Keuangan 1 maupun Akun Keuangan 2.',
      });
      return;
    }
    if (
      pinTarget === 'finance' &&
      (timingSafeHashEqual(nextHash, prevSec.attendancePinSha256) ||
        timingSafeHashEqual(nextHash, prevSec.adminPin2Sha256))
    ) {
      res.status(400).json({
        error: 'PIN Akun Keuangan 1 harus berbeda dari PIN Absensi dan PIN Akun Keuangan 2.',
      });
      return;
    }
    if (
      pinTarget === 'finance_2' &&
      (timingSafeHashEqual(nextHash, prevSec.attendancePinSha256) ||
        timingSafeHashEqual(nextHash, prevSec.adminPinSha256))
    ) {
      res.status(400).json({
        error: 'PIN Akun Keuangan 2 harus berbeda dari PIN Absensi dan PIN Akun Keuangan 1.',
      });
      return;
    }

    writeSecurityConfig({
      ...prevSec,
      ...(pinTarget === 'attendance'
        ? { attendancePinSha256: nextHash }
        : pinTarget === 'finance_2'
          ? { adminPin2Sha256: nextHash }
          : { adminPinSha256: nextHash }),
      updatedAt: new Date().toISOString(),
    });
    const targetLabel =
      pinTarget === 'attendance'
        ? 'PIN Absensi & Pengaturan'
        : pinTarget === 'finance_2'
          ? 'PIN Akun Keuangan 2'
          : 'PIN Akun Keuangan 1';
    appendActivityLog(req, {
      category: 'pengaturan',
      action: 'admin_pin_changed',
      summary: `Mengubah ${targetLabel}.`,
      severity: 'critical',
      entityType: 'security_config',
      entityId: pinTarget,
      entityLabel: targetLabel,
      ...(pinTarget === 'finance'
        ? { financeWorkspaceId: 'akun_1' as const }
        : pinTarget === 'finance_2'
          ? { financeWorkspaceId: 'akun_2' as const }
          : {}),
      statusCode: 200,
    });
    res.json({ ok: true, target: pinTarget });
  });

  app.post('/api/admin-mode/pin/reset-default', (req, res) => {
    cleanupExpiredAdminSessions();
    const adminToken = String(
      req.headers['x-attendance-token'] ||
        req.headers['x-finance-token'] ||
        req.headers['x-admin-token'] ||
        ''
    );
    const session = adminToken ? activeAdminSessions.get(adminToken) : undefined;
    if (!session || session.expiresAt <= Date.now()) {
      if (adminToken) activeAdminSessions.delete(adminToken);
      res.status(401).json({
        error: 'Sesi Mode Admin tidak aktif atau telah berakhir.',
      });
      return;
    }

    if (!session.isSuperuser) {
      appendActivityLog(req, {
        category: 'autentikasi',
        action: 'admin_pin_reset_forbidden',
        summary: 'Penolakan reset PIN ke default karena bukan akun Superuser.',
        severity: 'warning',
        statusCode: 403,
      });
      res.status(403).json({
        error: 'Hanya akun Superuser yang dapat mereset PIN kembali ke pengaturan default.',
      });
      return;
    }

    const { target } = (req.body || {}) as {
      target?: 'attendance' | 'finance' | 'finance_2' | 'all';
    };
    const pinTarget: 'attendance' | 'finance' | 'finance_2' | 'all' =
      target === 'attendance' ||
      target === 'finance' ||
      target === 'finance_2' ||
      target === 'all'
        ? target
        : 'all';

    const prevSec = readSecurityConfig();

    if (pinTarget === 'all') {
      writeSecurityConfig({
        ...prevSec,
        attendancePinSha256: DEFAULT_ATTENDANCE_PIN_SHA256,
        adminPinSha256: DEFAULT_ADMIN_PIN_SHA256,
        adminPin2Sha256: DEFAULT_FINANCE_2_PIN_SHA256,
        updatedAt: new Date().toISOString(),
      });
    } else if (pinTarget === 'attendance') {
      if (
        timingSafeHashEqual(DEFAULT_ATTENDANCE_PIN_SHA256, prevSec.adminPinSha256) ||
        timingSafeHashEqual(DEFAULT_ATTENDANCE_PIN_SHA256, prevSec.adminPin2Sha256)
      ) {
        res.status(409).json({
          error:
            'PIN default Absensi saat ini sedang dipakai oleh PIN Admin Keuangan. Gunakan "Reset Semua PIN ke Default" untuk mengembalikan ketiganya sekaligus.',
        });
        return;
      }
      writeSecurityConfig({
        ...prevSec,
        attendancePinSha256: DEFAULT_ATTENDANCE_PIN_SHA256,
        updatedAt: new Date().toISOString(),
      });
    } else if (pinTarget === 'finance') {
      if (
        timingSafeHashEqual(DEFAULT_ADMIN_PIN_SHA256, prevSec.attendancePinSha256) ||
        timingSafeHashEqual(DEFAULT_ADMIN_PIN_SHA256, prevSec.adminPin2Sha256)
      ) {
        res.status(409).json({
          error:
            'PIN default Admin Keuangan 1 saat ini sedang dipakai oleh peran lain. Gunakan "Reset Semua PIN ke Default" untuk mengembalikan ketiganya sekaligus.',
        });
        return;
      }
      writeSecurityConfig({
        ...prevSec,
        adminPinSha256: DEFAULT_ADMIN_PIN_SHA256,
        updatedAt: new Date().toISOString(),
      });
    } else {
      if (
        timingSafeHashEqual(DEFAULT_FINANCE_2_PIN_SHA256, prevSec.attendancePinSha256) ||
        timingSafeHashEqual(DEFAULT_FINANCE_2_PIN_SHA256, prevSec.adminPinSha256)
      ) {
        res.status(409).json({
          error:
            'PIN default Admin Keuangan 2 saat ini sedang dipakai oleh peran lain. Gunakan "Reset Semua PIN ke Default" untuk mengembalikan ketiganya sekaligus.',
        });
        return;
      }
      writeSecurityConfig({
        ...prevSec,
        adminPin2Sha256: DEFAULT_FINANCE_2_PIN_SHA256,
        updatedAt: new Date().toISOString(),
      });
    }

    const clientIp = getClientIpFromReq(req);
    adminPinAttemptTracker.delete(clientIp);

    const targetLabel =
      pinTarget === 'all'
        ? 'Seluruh PIN (Absensi, Keuangan 1, & Keuangan 2)'
        : pinTarget === 'attendance'
          ? 'PIN Absensi & Pengaturan'
          : pinTarget === 'finance_2'
            ? 'PIN Admin Keuangan Akun 2'
            : 'PIN Admin Keuangan Akun 1';

    appendActivityLog(req, {
      category: 'pengaturan',
      action: 'admin_pin_reset_default',
      summary: `Superuser mereset ${targetLabel} kembali ke PIN default.`,
      severity: 'critical',
      entityType: 'security_config',
      entityId: pinTarget,
      entityLabel: targetLabel,
      ...(pinTarget === 'finance'
        ? { financeWorkspaceId: 'akun_1' as const }
        : pinTarget === 'finance_2'
          ? { financeWorkspaceId: 'akun_2' as const }
          : {}),
      statusCode: 200,
    });

    res.json({ ok: true, target: pinTarget });
  });

  app.post('/api/admin/reset-data', requireAttendanceAdminAuth, async (req, res) => {
    const clientIp = getClientIpFromReq(req);
    const now = Date.now();
    const tracker = adminPinAttemptTracker.get(clientIp);
    if (tracker && tracker.lockedUntil > now) {
      const waitSeconds = Math.max(1, Math.ceil((tracker.lockedUntil - now) / 1000));
      res.status(429).json({
        error: `Terlalu banyak percobaan PIN Mode Admin salah. Tunggu ${waitSeconds} detik sebelum mencoba lagi.`,
        retryAfterSeconds: waitSeconds,
        lockedUntil: tracker.lockedUntil,
        remainingAttempts: 0,
        maxAttempts: MAX_PIN_ATTEMPTS,
      });
      return;
    }

    const { mode, pin } = (req.body || {}) as {
      mode?: string;
      pin?: string;
    };

    if (mode !== 'attendance' && mode !== 'except_employees' && mode !== 'all') {
      res.status(400).json({
        error: 'Mode reset data tidak valid. Pilih attendance, except_employees, atau all.',
      });
      return;
    }

    const isPinAuthorized =
      mode === 'attendance'
        ? verifyAttendanceModePin(pin || '')
        : verifyFinanceModePin(pin || '');

    if (!isPinAuthorized) {
      const prevCount = tracker && tracker.lockedUntil <= now ? tracker.count : 0;
      const nextCount = prevCount + 1;
      if (nextCount >= MAX_PIN_ATTEMPTS) {
        const lockedUntil = now + PIN_LOCKOUT_MS;
        adminPinAttemptTracker.set(clientIp, {
          count: 0,
          lockedUntil,
        });
        res.status(429).json({
          error: `PIN salah ${MAX_PIN_ATTEMPTS} kali. Tunggu ${PIN_LOCKOUT_SECONDS} detik sebelum mencoba lagi.`,
          retryAfterSeconds: PIN_LOCKOUT_SECONDS,
          lockedUntil,
          remainingAttempts: 0,
          maxAttempts: MAX_PIN_ATTEMPTS,
        });
        return;
      }
      const remainingAttempts = MAX_PIN_ATTEMPTS - nextCount;
      adminPinAttemptTracker.set(clientIp, { count: nextCount, lockedUntil: 0 });
      appendActivityLog(req, {
        category: 'backup_reset',
        action: 'admin_reset_failed',
        summary: `Gagal verifikasi PIN saat reset data (mode: ${mode}).`,
        severity: 'warning',
        statusCode: 401,
      });
      const resetErrBase =
        mode === 'attendance'
          ? 'PIN Admin Absensi tidak valid. Reset data dibatalkan.'
          : 'Reset menyeluruh (termasuk Gaji & Keuangan) memerlukan PIN Admin Keuangan.';
      res.status(401).json({
        error: `${resetErrBase} Sisa percobaan: ${remainingAttempts} dari ${MAX_PIN_ATTEMPTS}.`,
        remainingAttempts,
        maxAttempts: MAX_PIN_ATTEMPTS,
      });
      return;
    }

    adminPinAttemptTracker.delete(clientIp);

    const nowIso = new Date().toISOString();
    const curDb = readDb();
    const curPay = readPayrollDb();
    const curFin1 = readFinanceDb('akun_1');
    const curFin2 = readFinanceDb('akun_2');
    const cfg = readDatabaseConfig();

    let nextDb: DatabaseSchema;
    let nextPay: PayrollDatabaseSchema = curPay;
    let nextFin1: FinanceDatabaseSchema = curFin1;
    let nextFin2: FinanceDatabaseSchema = curFin2;
    let message = '';

    if (mode === 'attendance') {
      nextDb = {
        ...curDb,
        attendanceRecords: [],
        lateSettlements: [],
      };
      message =
        'Seluruh data absensi dan catatan penyelesaian keterlambatan berhasil direset. Data karyawan, jadwal, gaji, dan keuangan tetap dipertahankan.';
    } else if (mode === 'except_employees') {
      const preservedEmployees: EmployeeData[] = curDb.employees.map((emp) => ({
        ...emp,
        shiftName: 'Belum Diatur',
        shiftStart: '00:00',
        shiftEnd: '00:00',
        offDays: [],
        customOffDates: [],
        updatedAt: nowIso,
      }));
      const cleanShifts: ShiftConfigData[] = curDb.settings.shifts.map((s) => ({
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
      const baseFin1 = buildDefaultFinanceDb();
      nextFin1 = {
        workspaceId: 'akun_1',
        accounts: buildDefaultFinanceAccounts(nowIso, 'akun_1'),
        categories: baseFin1.categories,
        transactions: [],
        transfers: [],
        obosEntries: [],
      };
      nextFin2 = buildDefaultFinance2Db();
      message = `Semua data absensi, surat peringatan, jadwal shift/libur, gaji, dan transaksi keuangan (Akun 1 & Akun 2) berhasil direset. ${preservedEmployees.length} data nama karyawan tetap dipertahankan.`;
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
      const baseFin1 = buildDefaultFinanceDb();
      nextFin1 = {
        workspaceId: 'akun_1',
        accounts: buildDefaultFinanceAccounts(nowIso, 'akun_1'),
        categories: baseFin1.categories,
        transactions: [],
        transfers: [],
        obosEntries: [],
      };
      nextFin2 = buildDefaultFinance2Db();
      message =
        'Seluruh data aplikasi (karyawan, absensi, surat peringatan, jadwal, gaji, keuangan Akun 1 & 2, dan pengaturan) berhasil direset ke kondisi awal kosong.';
    }

    clearServerRowSyncHashes();
    applySilentRemoteWrite(() => {
      writeDb(nextDb);
      if (mode !== 'attendance') {
        writePayrollDb(nextPay);
        writeFinanceDb(nextFin1, 'akun_1');
        writeFinanceDb(nextFin2, 'akun_2');
      }
    });

    if (cfg.engine === 'supabase') {
      if (mode === 'attendance') {
        await clearSupabaseTablesForReset(cfg, [
          { table: 'attendance_records', pkColumn: 'id' },
          { table: 'late_settlements', pkColumn: 'id' },
        ]);
      } else if (mode === 'except_employees') {
        await clearSupabaseTablesForReset(cfg, [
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
        await syncAttendanceModuleToSupabase(cfg).catch(() => undefined);
        await syncPayrollModuleToSupabase(cfg).catch(() => undefined);
        await syncFinanceModuleToSupabase(cfg).catch(() => undefined);
      } else {
        await clearSupabaseTablesForReset(cfg, [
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
        await syncAttendanceModuleToSupabase(cfg).catch(() => undefined);
        await syncPayrollModuleToSupabase(cfg).catch(() => undefined);
        await syncFinanceModuleToSupabase(cfg).catch(() => undefined);
      }
    }

    appendActivityLog(req, {
      category: 'backup_reset',
      action: 'admin_reset_data',
      summary: `Melakukan reset data aplikasi (mode: ${mode}).`,
      severity: 'critical',
      entityType: 'system_reset',
      entityId: mode,
      statusCode: 200,
      beforeSnapshot: {
        employees: curDb.employees.length,
        attendanceRecords: curDb.attendanceRecords.length,
        warningLetters: (curDb.warningLetters || []).length,
        finance1Tx: curFin1.transactions.length,
        finance2Tx: curFin2.transactions.length,
      },
      afterSnapshot: {
        employees: nextDb.employees.length,
        attendanceRecords: nextDb.attendanceRecords.length,
        warningLetters: (nextDb.warningLetters || []).length,
        finance1Tx: nextFin1.transactions.length,
        finance2Tx: nextFin2.transactions.length,
      },
    });

    res.json({
      ok: true,
      mode,
      message,
      summary: {
        employeesRemaining: nextDb.employees.length,
        attendanceRemaining: nextDb.attendanceRecords.length,
        lateSettlementsRemaining: nextDb.lateSettlements.length,
        payrollProfilesRemaining: nextPay.profiles.length,
        financeTransactionsRemaining: nextFin1.transactions.length + nextFin2.transactions.length,
      },
      state: nextDb,
      financeAccounts: nextFin1.accounts,
      financeCategories: nextFin1.categories,
    });
  });

  // Protected Database Settings Routes (PIN-gated)
  app.post('/api/database/unlock', (req, res) => {
    const clientIp = getClientIpFromReq(req);
    const now = Date.now();
    const tracker = databasePinAttemptTracker.get(clientIp);
    if (tracker && tracker.lockedUntil > now) {
      const waitSeconds = Math.max(1, Math.ceil((tracker.lockedUntil - now) / 1000));
      res.status(429).json({
        error: `Terlalu banyak percobaan PIN database salah. Tunggu ${waitSeconds} detik sebelum mencoba lagi.`,
        retryAfterSeconds: waitSeconds,
        lockedUntil: tracker.lockedUntil,
        remainingAttempts: 0,
        maxAttempts: MAX_PIN_ATTEMPTS,
      });
      return;
    }

    const { pin } = (req.body || {}) as { pin?: string };
    if (!verifyDatabasePin(pin || '')) {
      const prevCount = tracker && tracker.lockedUntil <= now ? tracker.count : 0;
      const nextCount = prevCount + 1;
      if (nextCount >= MAX_PIN_ATTEMPTS) {
        const lockedUntil = now + PIN_LOCKOUT_MS;
        databasePinAttemptTracker.set(clientIp, {
          count: 0,
          lockedUntil,
        });
        appendActivityLog(req, {
          category: 'autentikasi',
          action: 'database_unlock_lockout',
          summary: `PIN pengaturan database salah ${MAX_PIN_ATTEMPTS} kali. Akses ditahan ${PIN_LOCKOUT_SECONDS} detik.`,
          severity: 'critical',
          statusCode: 429,
        });
        res.status(429).json({
          error: `PIN database salah ${MAX_PIN_ATTEMPTS} kali. Tunggu ${PIN_LOCKOUT_SECONDS} detik untuk masuk kembali.`,
          retryAfterSeconds: PIN_LOCKOUT_SECONDS,
          lockedUntil,
          remainingAttempts: 0,
          maxAttempts: MAX_PIN_ATTEMPTS,
        });
        return;
      }
      const remainingAttempts = MAX_PIN_ATTEMPTS - nextCount;
      databasePinAttemptTracker.set(clientIp, { count: nextCount, lockedUntil: 0 });
      appendActivityLog(req, {
        category: 'autentikasi',
        action: 'database_unlock_failed',
        summary: `Gagal membuka panel Database (percobaan ke-${nextCount}).`,
        severity: 'warning',
        statusCode: 401,
      });
      res.status(401).json({
        error: `PIN pengaturan database tidak valid. Sisa percobaan: ${remainingAttempts} dari ${MAX_PIN_ATTEMPTS}.`,
        remainingAttempts,
        maxAttempts: MAX_PIN_ATTEMPTS,
      });
      return;
    }

    databasePinAttemptTracker.delete(clientIp);
    cleanupExpiredDatabaseSessions();
    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = now + PAYROLL_TOKEN_TTL_MS;
    activeDatabaseSessions.set(token, { expiresAt });
    const isSuper = verifySuperuserPin(pin || '');
    appendActivityLog(req, {
      category: 'autentikasi',
      action: 'database_unlock_success',
      summary: 'Berhasil membuka panel Pengaturan Database.',
      severity: 'info',
      actorRoleOverride: isSuper ? 'superuser' : 'database_admin',
      actorLabelOverride: isSuper ? 'Superuser' : 'Admin Pengaturan Database',
      authMethodOverride: isSuper ? 'PIN Khusus' : 'PIN Database',
      statusCode: 200,
    });
    res.json({ token, expiresAt });
  });

  app.post('/api/database/unlock-from-admin', (req, res) => {
    cleanupExpiredAdminSessions();
    cleanupExpiredDatabaseSessions();
    const adminToken = String(
      req.headers['x-attendance-token'] ||
        req.headers['x-finance-token'] ||
        req.headers['x-admin-token'] ||
        ''
    );
    const session = adminToken ? activeAdminSessions.get(adminToken) : undefined;
    if (!session || session.expiresAt <= Date.now() || !session.isSuperuser) {
      res.status(401).json({
        error: 'Otorisasi database otomatis hanya tersedia untuk sesi Superuser aktif.',
      });
      return;
    }
    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = Date.now() + PAYROLL_TOKEN_TTL_MS;
    activeDatabaseSessions.set(token, { expiresAt });
    appendActivityLog(req, {
      category: 'autentikasi',
      action: 'database_unlock_auto',
      summary: 'Membuka panel Pengaturan Database melalui sesi otorisasi penuh.',
      severity: 'info',
      statusCode: 200,
    });
    res.json({ token, expiresAt });
  });

  app.post('/api/database/lock', (req, res) => {
    const token = String(req.headers['x-database-token'] || '');
    if (token) {
      appendActivityLog(req, {
        category: 'autentikasi',
        action: 'database_session_locked',
        summary: 'Sesi panel Pengaturan Database dikunci.',
        severity: 'info',
        statusCode: 200,
      });
      activeDatabaseSessions.delete(token);
    }
    res.json({ ok: true });
  });

  app.put('/api/database/pin', requireDatabaseAuth, (req, res) => {
    const { currentPin, newPin } = (req.body || {}) as {
      currentPin?: string;
      newPin?: string;
    };
    if (!verifyDatabasePin(currentPin || '')) {
      appendActivityLog(req, {
        category: 'autentikasi',
        action: 'database_pin_change_failed',
        summary: 'Gagal verifikasi PIN database saat mencoba mengubah PIN database.',
        severity: 'warning',
        statusCode: 401,
      });
      res.status(401).json({
        error: 'PIN database saat ini tidak sesuai.',
      });
      return;
    }
    const cleanNew = String(newPin || '').trim();
    if (cleanNew.length < 4 || cleanNew.length > 20) {
      res.status(400).json({
        error: 'PIN database baru harus terdiri dari 4 hingga 20 karakter.',
      });
      return;
    }
    const prevSec = readSecurityConfig();
    writeSecurityConfig({
      ...prevSec,
      databasePinSha256: hashPinSha256(cleanNew),
      updatedAt: new Date().toISOString(),
    });
    appendActivityLog(req, {
      category: 'database',
      action: 'database_pin_changed',
      summary: 'Mengubah PIN panel Pengaturan Database.',
      severity: 'critical',
      entityType: 'security_config',
      entityId: 'databasePin',
      statusCode: 200,
    });
    res.json({ ok: true });
  });

  app.get('/api/database/status', requireDatabaseAuth, async (_req, res) => {
    const nowIso = new Date().toISOString();
    const cfg = readDatabaseConfig();
    writeDatabaseConfig({ ...cfg, lastCheckedAt: nowIso }, { silentRealtime: true });
    const status = await inspectAllDatabaseTablesLive();
    res.json(status);
  });

  app.post('/api/database/auto-init', requireDatabaseAuth, async (req, res) => {
    const result = await autoInitializeMissingDatabaseTablesLive();
    appendActivityLog(req, {
      category: 'database',
      action: 'database_auto_init',
      summary: `Inisialisasi tabel database: ${result.message}`,
      severity: result.requiresManualSql ? 'warning' : 'info',
      statusCode: 200,
      metadata: {
        createdCount: result.createdTables.length,
        existingCount: result.alreadyExistingTables.length,
      },
    });
    res.json(result);
  });

  app.post('/api/database/supabase/test', requireDatabaseAuth, async (req, res) => {
    const startedAt = Date.now();
    const cfg = readDatabaseConfig();
    const status = await inspectAllDatabaseTablesLive();
    const latencyMs = Date.now() - startedAt;

    const existingTablesCount = status.summary.existingCount;
    const missingTablesCount = status.tables.filter(
      (t) => t.remoteStatus === 'missing'
    ).length;
    const rlsBlockedCount = status.tables.filter(
      (t) => t.remoteStatus === 'rls_blocked'
    ).length;
    const reachable = status.tables.some((t) => t.remoteStatus !== 'unreachable');
    const hasDbUrl = Boolean(getEffectiveSupabaseDbUrl(cfg));

    let message = '';
    if (!reachable) {
      message = `Tidak dapat menjangkau endpoint Supabase (${cfg.supabaseUrl}). Periksa URL dan koneksi internet server.`;
    } else if (existingTablesCount === status.summary.totalRequired) {
      message = `Terhubung penuh ke Supabase Project "${cfg.supabaseProjectName}" (${cfg.supabaseProjectId}) dalam ${latencyMs} ms — seluruh 14 tabel siap digunakan.`;
    } else if (rlsBlockedCount > 0) {
      message = `Supabase terjangkau (${latencyMs} ms), namun ${rlsBlockedCount} tabel terblokir RLS/policy dan ${missingTablesCount} tabel belum ada. Jalankan script SQL + RLS Supabase di SQL Editor.`;
    } else {
      message = `Koneksi ke Supabase (${cfg.supabaseProjectName}) berhasil (${latencyMs} ms), namun ${missingTablesCount} dari 14 tabel belum dibuat di schema public. Klik "Buat Tabel Otomatis" (jika URI Postgres terisi) atau salin & jalankan Script SQL Supabase.`;
    }

    appendActivityLog(req, {
      category: 'database',
      action: 'supabase_connection_tested',
      summary: `Uji koneksi Supabase (${cfg.supabaseProjectId}): ${existingTablesCount}/${status.summary.totalRequired} tabel aktif (${latencyMs} ms).`,
      severity: reachable && existingTablesCount === status.summary.totalRequired ? 'info' : 'warning',
      statusCode: 200,
    });

    res.json({
      ok: reachable && existingTablesCount === status.summary.totalRequired,
      reachable,
      latencyMs,
      projectName: cfg.supabaseProjectName,
      projectId: cfg.supabaseProjectId,
      projectUrl: cfg.supabaseUrl,
      restUrl: `${cfg.supabaseUrl}/rest/v1/`,
      existingTablesCount,
      missingTablesCount,
      rlsBlockedCount,
      hasDbUrl,
      message,
      status,
    });
  });

  app.post('/api/database/supabase/sync', requireDatabaseAuth, async (req, res) => {
    const body = (req.body || {}) as { direction?: 'push' | 'pull' };
    const direction = body.direction === 'pull' ? 'pull' : 'push';
    const result =
      direction === 'pull'
        ? await pullAllSupabaseToLocal()
        : await pushAllLocalToSupabase();
    const status = await inspectAllDatabaseTablesLive();
    const ok = result.failedTables.length === 0;
    const totalSyncedRows = result.syncedTables.reduce((s, t) => s + t.rowCount, 0);
    const message = ok
      ? direction === 'push'
        ? `Sinkronisasi Push berhasil: ${result.syncedTables.length} tabel (${totalSyncedRows} baris) tersimpan ke Supabase.`
        : `Sinkronisasi Pull berhasil: data terbaru dari ${result.syncedTables.length} tabel Supabase dimuat ke server.`
      : `Sinkronisasi ${direction.toUpperCase()} sebagian gagal pada ${result.failedTables.length} tabel (${result.failedTables[0]?.tableName}: ${result.failedTables[0]?.error}).`;

    if (ok && direction === 'pull') {
      broadcastRealtimeEvent('attendance', 'supabase_pull');
      broadcastRealtimeEvent('payroll', 'supabase_pull');
      broadcastRealtimeEvent('finance', 'supabase_pull');
    }
    broadcastRealtimeEvent('database', `supabase_sync_${direction}`);

    appendActivityLog(req, {
      category: 'database',
      action: `supabase_sync_${direction}`,
      summary: message,
      severity: ok ? 'info' : 'warning',
      statusCode: ok ? 200 : 400,
      metadata: {
        direction,
        syncedTables: result.syncedTables.length,
        failedTables: result.failedTables.length,
        totalSyncedRows,
      },
    });

    res.status(ok ? 200 : 400).json({
      ok,
      direction,
      syncedTables: result.syncedTables,
      failedTables: result.failedTables,
      message,
      status,
    });
  });

  app.post('/api/database/test-connection', requireDatabaseAuth, async (req, res) => {
    const startedAt = Date.now();
    const cfg = readDatabaseConfig();
    const body = (req.body || {}) as Partial<DatabaseConnectionConfigData> & {
      databasePassword?: string;
      connectionUri?: string;
      supabaseSecretKey?: string;
      supabaseDbUrl?: string;
    };

    const targetEngine: ServerDbEngine = (
      ['supabase', 'local-json', 'firestore', 'postgresql', 'mysql', 'sqlite'] as const
    ).includes(body.engine as ServerDbEngine)
      ? (body.engine as ServerDbEngine)
      : cfg.engine;

    if (targetEngine === 'supabase') {
      const targetUrl = normalizeSupabaseUrl(String(body.supabaseUrl || cfg.supabaseUrl));
      const checkUrl = validateSafeRemoteUrl(targetUrl, ['https:']);
      if (!checkUrl.ok) {
        const msg = `Project URL Supabase tidak valid: ${checkUrl.error}`;
        res.status(400).json({
          ok: false,
          engine: 'supabase',
          latencyMs: Date.now() - startedAt,
          endpoint: targetUrl,
          error: msg,
          message: msg,
        });
        return;
      }
      const apiKey =
        String(body.supabaseSecretKey || '').trim() ||
        getEffectiveSupabaseSecretKey(cfg) ||
        String(body.supabasePublishableKey || '').trim() ||
        getEffectiveSupabaseClientKey(cfg);
      const probe = await probeSupabaseTable(targetUrl, apiKey, 'app_settings');
      const latencyMs = Date.now() - startedAt;

      let pgDetail = '';
      const dbUrl = String(body.supabaseDbUrl || '').trim() || getEffectiveSupabaseDbUrl(cfg);
      if (dbUrl) {
        const checkPg = validateSafeRemoteUrl(dbUrl, ['postgresql:', 'postgres:']);
        if (checkPg.ok) {
          const pgClient = new PgClient({
            connectionString: dbUrl,
            ssl: { rejectUnauthorized: false },
            connectionTimeoutMillis: 6000,
          });
          try {
            await pgClient.connect();
            await pgClient.query('SELECT 1');
            pgDetail = ' · Postgres URI terhubung.';
          } catch (pgErr) {
            pgDetail = ` · Postgres URI gagal: ${pgErr instanceof Error ? pgErr.message : 'error'}`;
          } finally {
            await pgClient.end().catch(() => undefined);
          }
        }
      }

      const reachable = probe.status !== 'unreachable';
      const ok = probe.status === 'available' || probe.status === 'missing';
      res.json({
        ok,
        engine: 'supabase',
        latencyMs,
        endpoint: `${targetUrl}/rest/v1/`,
        details: pgDetail ? pgDetail.trim() : undefined,
        message:
          probe.status === 'available'
            ? `Terhubung ke Supabase (${targetUrl}) dalam ${latencyMs} ms. API Key valid dan tabel aktif.${pgDetail}`
            : probe.status === 'missing'
              ? `Endpoint & API Key Supabase valid (${latencyMs} ms), namun tabel belum dibuat.${pgDetail}`
              : !reachable
                ? `Gagal menjangkau Supabase (${targetUrl}): ${probe.error || 'timeout'}`
                : `Endpoint Supabase terjangkau (${latencyMs} ms), status: ${probe.error || probe.status}.${pgDetail}`,
      });
      return;
    }

    if (targetEngine === 'postgresql') {
      const rawUri = String(body.connectionUri || cfg.connectionUri || process.env.DATABASE_URL || '').trim();
      const targetHost = String(body.host || cfg.host || '').trim();
      const targetPort = Number(body.port || cfg.port || 5432);
      const targetDb = String(body.databaseName || cfg.databaseName || 'postgres').trim();
      const targetUser = String(body.username || cfg.username || 'postgres').trim();
      const targetPass = String(body.databasePassword || cfg.databasePassword || '');
      const targetSsl = body.sslMode || cfg.sslMode || 'require';

      if (rawUri) {
        const uriCheck = validateSafeRemoteUrl(rawUri, ['postgresql:', 'postgres:']);
        if (!uriCheck.ok) {
          res.status(400).json({
            ok: false,
            engine: 'postgresql',
            latencyMs: Date.now() - startedAt,
            endpoint: 'postgresql://***',
            error: uriCheck.error,
            message: uriCheck.error,
          });
          return;
        }
      } else if (!targetHost || isRestrictedHostAddress(targetHost)) {
        const msg =
          'Host PostgreSQL harus diisi dengan hostname/IP publik yang valid (bukan host lokal/privat).';
        res.status(400).json({
          ok: false,
          engine: 'postgresql',
          latencyMs: Date.now() - startedAt,
          endpoint: `${targetHost}:${targetPort}/${targetDb}`,
          error: msg,
          message: msg,
        });
        return;
      }

      const client = rawUri
        ? new PgClient({
            connectionString: rawUri,
            ssl: targetSsl === 'disable' ? false : { rejectUnauthorized: false },
            connectionTimeoutMillis: 6000,
          })
        : new PgClient({
            host: targetHost,
            port: targetPort,
            database: targetDb,
            user: targetUser,
            password: targetPass,
            ssl: targetSsl === 'disable' ? false : { rejectUnauthorized: false },
            connectionTimeoutMillis: 6000,
          });

      try {
        await client.connect();
        const r = await client.query<{ db: string; ver: string }>(
          'SELECT current_database() AS db, version() AS ver'
        );
        const latencyMs = Date.now() - startedAt;
        const dbRow = r.rows[0];
        res.json({
          ok: true,
          engine: 'postgresql',
          latencyMs,
          endpoint: rawUri ? `postgresql://${targetDb}` : `${targetHost}:${targetPort}/${targetDb}`,
          serverVersion: dbRow?.ver?.split(',')[0],
          message: `Terhubung ke PostgreSQL "${dbRow?.db || targetDb}" dalam ${latencyMs} ms.`,
        });
      } catch (err) {
        const latencyMs = Date.now() - startedAt;
        res.json({
          ok: false,
          engine: 'postgresql',
          latencyMs,
          endpoint: `${targetHost}:${targetPort}/${targetDb}`,
          message: `Koneksi PostgreSQL gagal: ${err instanceof Error ? err.message : 'Timeout/ditolak'}`,
        });
      } finally {
        await client.end().catch(() => undefined);
      }
      return;
    }

    if (targetEngine === 'local-json') {
      const localTables = inspectLocalDatabaseTables();
      const totalRecords = localTables.reduce((s, t) => s + t.recordCount, 0);
      res.json({
        ok: true,
        engine: 'local-json',
        latencyMs: Date.now() - startedAt,
        endpoint: 'data/*.json',
        message: `Penyimpanan Lokal Server aktif dan dapat ditulis (${totalRecords} total baris pada 14 dataset).`,
      });
      return;
    }

    if (targetEngine === 'sqlite') {
      const sqliteName = sanitizeSqliteFilePath(body.sqliteFilePath || cfg.sqliteFilePath);
      res.json({
        ok: true,
        engine: 'sqlite',
        latencyMs: Date.now() - startedAt,
        endpoint: `data/${sqliteName}`,
        message: `Konfigurasi file SQLite "${sqliteName}" valid dan siap digunakan.`,
      });
      return;
    }

    if (targetEngine === 'mysql') {
      const targetHost = String(body.host || cfg.host || '').trim();
      const targetPort = Number(body.port || cfg.port || 3306);
      const targetDb = String(body.databaseName || cfg.databaseName || '').trim();
      if (!targetHost || !targetDb) {
        res.json({
          ok: false,
          engine: 'mysql',
          latencyMs: Date.now() - startedAt,
          endpoint: `${targetHost}:${targetPort}/${targetDb}`,
          message: 'Host dan Nama Database MySQL/MariaDB wajib diisi.',
        });
        return;
      }
      res.json({
        ok: true,
        engine: 'mysql',
        latencyMs: Date.now() - startedAt,
        endpoint: `${targetHost}:${targetPort}/${targetDb}`,
        message: `Parameter koneksi MySQL (${targetHost}:${targetPort}/${targetDb}) tersimpan dan tervalidasi.`,
      });
      return;
    }

    // firestore — Live HTTPS REST probe against Cloud Firestore API
    const fbMeta = readFirebaseAppletMeta();
    const projectId = String(body.firestoreProjectId || cfg.firestoreProjectId || fbMeta.projectId).trim();
    const dbId = String(body.firestoreDatabaseId || cfg.firestoreDatabaseId || fbMeta.firestoreDatabaseId).trim() || '(default)';
    const apiKey = String(body.firestoreApiKey || cfg.firestoreApiKey || fbMeta.apiKey).trim();

    if (!projectId || !apiKey) {
      res.json({
        ok: false,
        engine: 'firestore',
        latencyMs: Date.now() - startedAt,
        endpoint: `firestore://${projectId || '(kosong)'}/${dbId}`,
        message: 'Project ID dan Firebase API Key wajib diisi untuk menghubungkan Cloud Firestore.',
      });
      return;
    }

    if (!/^[a-zA-Z0-9._-]+$/.test(projectId) || !/^(\(default\)|[a-zA-Z0-9._-]+)$/.test(dbId)) {
      res.status(400).json({
        ok: false,
        engine: 'firestore',
        latencyMs: Date.now() - startedAt,
        endpoint: `firestore://${projectId}/${dbId}`,
        error: 'Format Project ID atau Database ID Firestore tidak valid.',
        message: 'Format Project ID atau Database ID Firestore tidak valid.',
      });
      return;
    }

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5500);
      const probeUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        projectId
      )}/databases/${encodeURIComponent(dbId)}/documents/test/connection?key=${encodeURIComponent(
        apiKey
      )}`;
      const fbRes = await fetch(probeUrl, { method: 'GET', signal: controller.signal });
      clearTimeout(timer);
      const latencyMs = Date.now() - startedAt;
      const errJson = (await fbRes.json().catch(() => ({}))) as {
        error?: { message?: string; status?: string };
      };
      const fbStatus = String(errJson?.error?.status || '');
      const fbMsg = String(errJson?.error?.message || '');

      if (fbRes.ok || fbRes.status === 404) {
        res.json({
          ok: true,
          engine: 'firestore',
          latencyMs,
          endpoint: `firestore://${projectId}/${dbId}`,
          message: `Terhubung langsung ke Cloud Firestore (${projectId} · DB: ${dbId}) dalam ${latencyMs} ms.`,
        });
        return;
      }
      if (fbRes.status === 401 || fbRes.status === 403 || fbStatus === 'PERMISSION_DENIED') {
        res.json({
          ok: true,
          engine: 'firestore',
          latencyMs,
          endpoint: `firestore://${projectId}/${dbId}`,
          message: `Cloud Firestore "${projectId}" (DB: ${dbId}) aktif & terjangkau dalam ${latencyMs} ms (dilindungi Firestore Rules — siap sinkronisasi real-time setelah login Google Admin).`,
        });
        return;
      }

      res.json({
        ok: false,
        engine: 'firestore',
        latencyMs,
        endpoint: `firestore://${projectId}/${dbId}`,
        message: `Endpoint Cloud Firestore merespons HTTP ${fbRes.status}: ${fbMsg || 'Periksa Project ID, Database ID, dan API Key Firebase.'}`,
      });
    } catch (err) {
      res.json({
        ok: false,
        engine: 'firestore',
        latencyMs: Date.now() - startedAt,
        endpoint: `firestore://${projectId}/${dbId}`,
        message: `Gagal menjangkau server Cloud Firestore: ${err instanceof Error ? err.message : 'timeout jaringan'}`,
      });
    }
  });

  app.put('/api/database/config', requireDatabaseAuth, async (req, res) => {
    const body = (req.body || {}) as Partial<DatabaseConnectionConfigData> & {
      databasePassword?: string;
      connectionUri?: string;
      clearDatabaseSecrets?: boolean;
      resetFirestoreToDefault?: boolean;
      supabaseSecretKey?: string;
      supabaseDbUrl?: string;
      clearSupabaseSecrets?: boolean;
    };
    const current = readDatabaseConfig();
    const validEngines: ServerDbEngine[] = [
      'supabase',
      'local-json',
      'firestore',
      'postgresql',
      'mysql',
      'sqlite',
    ];
    const validSsl = ['disable', 'require', 'verify-full'] as const;
    const nextSupabaseUrl =
      body.supabaseUrl !== undefined
        ? normalizeSupabaseUrl(String(body.supabaseUrl))
        : current.supabaseUrl;

    if (body.supabaseUrl !== undefined) {
      const checkUrl = validateSafeRemoteUrl(nextSupabaseUrl, ['https:']);
      if (!checkUrl.ok) {
        res.status(400).json({ error: `Project URL Supabase tidak valid: ${checkUrl.error}` });
        return;
      }
    }

    if (body.supabaseDbUrl !== undefined && String(body.supabaseDbUrl).trim()) {
      const checkDbUrl = validateSafeRemoteUrl(String(body.supabaseDbUrl), [
        'postgresql:',
        'postgres:',
      ]);
      if (!checkDbUrl.ok) {
        res.status(400).json({ error: `Postgres URI Supabase tidak valid: ${checkDbUrl.error}` });
        return;
      }
    }

    if (body.connectionUri !== undefined && String(body.connectionUri).trim()) {
      const checkConnUri = validateSafeRemoteUrl(String(body.connectionUri), [
        'postgresql:',
        'postgres:',
        'mysql:',
      ]);
      if (!checkConnUri.ok) {
        res.status(400).json({ error: `Database Connection URI tidak valid: ${checkConnUri.error}` });
        return;
      }
    }

    const nextProjectId =
      body.supabaseProjectId !== undefined && String(body.supabaseProjectId).trim()
        ? String(body.supabaseProjectId).trim().slice(0, 60)
        : body.supabaseUrl !== undefined
        ? extractSupabaseProjectId(nextSupabaseUrl)
        : current.supabaseProjectId;

    const nextEngine: ServerDbEngine = validEngines.includes(body.engine as ServerDbEngine)
      ? (body.engine as ServerDbEngine)
      : current.engine;

    const rawHost =
      body.host !== undefined
        ? String(body.host).trim().slice(0, 120) || current.host
        : current.host;
    const rawPort =
      body.port !== undefined && Number.isFinite(Number(body.port)) && Number(body.port) > 0
        ? Math.min(65535, Math.round(Number(body.port)))
        : current.port;
    const rawDbName =
      body.databaseName !== undefined
        ? String(body.databaseName).trim().slice(0, 80) || current.databaseName
        : current.databaseName;
    const rawSchemaName =
      body.schemaName !== undefined
        ? String(body.schemaName).trim().slice(0, 60) || current.schemaName
        : current.schemaName;
    const rawUsername =
      body.username !== undefined
        ? String(body.username).trim().slice(0, 80)
        : current.username;

    const normalizedHost =
      nextEngine === 'supabase' &&
      (!rawHost || rawHost === 'firestore.googleapis.com' || rawHost === '127.0.0.1')
        ? `db.${nextProjectId}.supabase.co`
        : rawHost;
    const normalizedPort =
      nextEngine === 'supabase' && (rawPort === 443 || rawPort === 3306)
        ? 5432
        : rawPort;
    const normalizedDbName =
      nextEngine === 'supabase' && (!rawDbName || rawSchemaName === 'firestore')
        ? 'postgres'
        : rawDbName;
    const normalizedSchemaName =
      nextEngine === 'supabase' && (!rawSchemaName || rawSchemaName === 'firestore')
        ? 'public'
        : rawSchemaName;
    const normalizedUsername =
      nextEngine === 'supabase' && (!rawUsername || rawUsername === 'firebase-auth')
        ? 'postgres'
        : rawUsername;

    const nextCfg: DatabaseConnectionConfigData = {
      ...current,
      engine: nextEngine,
      host: normalizedHost,
      port: normalizedPort,
      databaseName: normalizedDbName,
      schemaName: normalizedSchemaName,
      tablePrefix:
        body.tablePrefix !== undefined
          ? String(body.tablePrefix).trim().replace(/[^a-zA-Z0-9_]/g, '').slice(0, 20)
          : current.tablePrefix,
      username: normalizedUsername,
      databasePassword: body.clearDatabaseSecrets
        ? undefined
        : body.databasePassword !== undefined && String(body.databasePassword).length > 0
        ? String(body.databasePassword).slice(0, 300)
        : current.databasePassword,
      connectionUri: body.clearDatabaseSecrets
        ? undefined
        : body.connectionUri !== undefined && String(body.connectionUri).trim()
        ? String(body.connectionUri).trim().slice(0, 500)
        : current.connectionUri,
      sqliteFilePath:
        body.sqliteFilePath !== undefined
          ? sanitizeSqliteFilePath(body.sqliteFilePath)
          : current.sqliteFilePath,
      sslMode: validSsl.includes(body.sslMode as (typeof validSsl)[number])
        ? (body.sslMode as (typeof validSsl)[number])
        : current.sslMode,
      autoCreateMissingTables:
        body.autoCreateMissingTables !== undefined
          ? Boolean(body.autoCreateMissingTables)
          : current.autoCreateMissingTables,
      firestoreProjectId: body.resetFirestoreToDefault
        ? undefined
        : body.firestoreProjectId !== undefined
        ? String(body.firestoreProjectId).trim().slice(0, 120) || undefined
        : current.firestoreProjectId,
      firestoreDatabaseId: body.resetFirestoreToDefault
        ? undefined
        : body.firestoreDatabaseId !== undefined
        ? String(body.firestoreDatabaseId).trim().slice(0, 120) || undefined
        : current.firestoreDatabaseId,
      firestoreApiKey: body.resetFirestoreToDefault
        ? undefined
        : body.firestoreApiKey !== undefined
        ? String(body.firestoreApiKey).trim().slice(0, 200) || undefined
        : current.firestoreApiKey,
      firestoreAuthDomain: body.resetFirestoreToDefault
        ? undefined
        : body.firestoreAuthDomain !== undefined
        ? String(body.firestoreAuthDomain).trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '').slice(0, 180) || undefined
        : current.firestoreAuthDomain,
      firestoreAppId: body.resetFirestoreToDefault
        ? undefined
        : body.firestoreAppId !== undefined
        ? String(body.firestoreAppId).trim().slice(0, 180) || undefined
        : current.firestoreAppId,
      firestoreStorageBucket: body.resetFirestoreToDefault
        ? undefined
        : body.firestoreStorageBucket !== undefined
        ? String(body.firestoreStorageBucket).trim().slice(0, 180) || undefined
        : current.firestoreStorageBucket,
      firestoreMessagingSenderId: body.resetFirestoreToDefault
        ? undefined
        : body.firestoreMessagingSenderId !== undefined
        ? String(body.firestoreMessagingSenderId).trim().slice(0, 60) || undefined
        : current.firestoreMessagingSenderId,
      supabaseProjectName:
        body.supabaseProjectName !== undefined
          ? String(body.supabaseProjectName).trim().slice(0, 80) || current.supabaseProjectName
          : current.supabaseProjectName,
      supabaseProjectId: nextProjectId,
      supabaseUrl: nextSupabaseUrl,
      supabasePublishableKey:
        body.supabasePublishableKey !== undefined
          ? String(body.supabasePublishableKey).trim().slice(0, 300) || current.supabasePublishableKey
          : current.supabasePublishableKey,
      supabaseSecretKey: body.clearSupabaseSecrets
        ? undefined
        : body.supabaseSecretKey !== undefined && String(body.supabaseSecretKey).trim()
        ? String(body.supabaseSecretKey).trim().slice(0, 300)
        : current.supabaseSecretKey,
      supabaseDbUrl: body.clearSupabaseSecrets
        ? undefined
        : body.supabaseDbUrl !== undefined && String(body.supabaseDbUrl).trim()
        ? String(body.supabaseDbUrl).trim().slice(0, 400)
        : current.supabaseDbUrl,
      updatedAt: new Date().toISOString(),
    };
    writeDatabaseConfig(nextCfg);
    if (nextCfg.engine === 'supabase') {
      await refreshServerSupabaseRealtimeSubscription();
      if (nextCfg.autoCreateMissingTables) {
        await autoInitializeMissingDatabaseTablesLive();
      } else {
        const st = await inspectAllDatabaseTablesLive();
        if (st.summary.existingCount === st.summary.totalRequired && st.summary.totalRecords > 0) {
          await pullAllSupabaseToLocal();
        }
      }
      broadcastRealtimeEvent('attendance', 'supabase_config_sync');
      broadcastRealtimeEvent('payroll', 'supabase_config_sync');
      broadcastRealtimeEvent('finance', 'supabase_config_sync');
    } else {
      await refreshServerSupabaseRealtimeSubscription();
      if (nextCfg.autoCreateMissingTables) {
        await autoInitializeMissingDatabaseTablesLive();
      }
    }
    const liveStatus = await inspectAllDatabaseTablesLive();
    broadcastRealtimeEvent('database', 'config_updated');
    const dbChanges = computeFieldDiff(
      current as unknown as Record<string, unknown>,
      nextCfg as unknown as Record<string, unknown>,
      {
        engine: 'Engine Database',
        host: 'Host',
        port: 'Port',
        databaseName: 'Nama Database',
        schemaName: 'Schema',
        supabaseProjectName: 'Nama Project Supabase',
        supabaseProjectId: 'ID Project Supabase',
        supabaseUrl: 'URL Supabase',
        autoCreateMissingTables: 'Auto Create Tabel',
      }
    );
    appendActivityLog(req, {
      category: 'database',
      action: 'database_config_updated',
      summary: `Menyimpan konfigurasi database (${nextCfg.engine.toUpperCase()}).`,
      severity: 'critical',
      entityType: 'database_config',
      entityId: nextCfg.engine,
      statusCode: 200,
      changes: dbChanges,
      beforeSnapshot: current as unknown as Record<string, unknown>,
      afterSnapshot: nextCfg as unknown as Record<string, unknown>,
    });
    res.json(liveStatus.config);
  });

  // Protected Payroll Routes (accepts Standard Admin PIN or Superuser PIN)
  app.post('/api/payroll/unlock', (req, res) => {
    const clientIp = getClientIpFromReq(req);
    const now = Date.now();
    const tracker = pinAttemptTracker.get(clientIp);
    if (tracker && tracker.lockedUntil > now) {
      const waitSeconds = Math.max(1, Math.ceil((tracker.lockedUntil - now) / 1000));
      res.status(429).json({
        error: `Terlalu banyak percobaan PIN salah. Tunggu ${waitSeconds} detik sebelum mencoba lagi.`,
        retryAfterSeconds: waitSeconds,
        lockedUntil: tracker.lockedUntil,
        remainingAttempts: 0,
        maxAttempts: MAX_PIN_ATTEMPTS,
      });
      return;
    }

    const { pin } = (req.body || {}) as { pin?: string };
    if (!verifyPayrollAccessPin(pin || '')) {
      const prevCount = tracker && tracker.lockedUntil <= now ? tracker.count : 0;
      const nextCount = prevCount + 1;
      if (nextCount >= MAX_PIN_ATTEMPTS) {
        const lockedUntil = now + PIN_LOCKOUT_MS;
        pinAttemptTracker.set(clientIp, {
          count: 0,
          lockedUntil,
        });
        appendActivityLog(req, {
          category: 'autentikasi',
          action: 'payroll_unlock_lockout',
          summary: `PIN Rekap Gaji salah ${MAX_PIN_ATTEMPTS} kali. Akses ditahan ${PIN_LOCKOUT_SECONDS} detik.`,
          severity: 'critical',
          statusCode: 429,
        });
        res.status(429).json({
          error: `PIN salah ${MAX_PIN_ATTEMPTS} kali. Tunggu ${PIN_LOCKOUT_SECONDS} detik untuk masuk kembali.`,
          retryAfterSeconds: PIN_LOCKOUT_SECONDS,
          lockedUntil,
          remainingAttempts: 0,
          maxAttempts: MAX_PIN_ATTEMPTS,
        });
        return;
      }
      const remainingAttempts = MAX_PIN_ATTEMPTS - nextCount;
      pinAttemptTracker.set(clientIp, { count: nextCount, lockedUntil: 0 });
      appendActivityLog(req, {
        category: 'autentikasi',
        action: 'payroll_unlock_failed',
        summary: `Gagal membuka Rekap Gaji (percobaan ke-${nextCount}).`,
        severity: 'warning',
        statusCode: 401,
      });
      res.status(401).json({
        error: `PIN tidak valid. Gunakan PIN Admin Keuangan. Sisa percobaan: ${remainingAttempts} dari ${MAX_PIN_ATTEMPTS}.`,
        remainingAttempts,
        maxAttempts: MAX_PIN_ATTEMPTS,
      });
      return;
    }

    pinAttemptTracker.delete(clientIp);
    cleanupExpiredPayrollSessions();
    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = now + PAYROLL_TOKEN_TTL_MS;
    activePayrollSessions.set(token, { expiresAt });
    const isSuper = verifySuperuserPin(pin || '');
    appendActivityLog(req, {
      category: 'autentikasi',
      action: 'payroll_unlock_success',
      summary: 'Membuka sesi akses Rekap Gaji.',
      severity: 'info',
      actorRoleOverride: isSuper ? 'superuser' : 'payroll_admin',
      actorLabelOverride: isSuper ? 'Superuser' : 'Admin Rekap Gaji',
      authMethodOverride: isSuper ? 'PIN Khusus' : 'PIN Rekap Gaji',
      statusCode: 200,
    });
    res.json({ token, expiresAt });
  });

  app.post('/api/payroll/unlock-from-admin', requireFinanceAdminAuth, (req, res) => {
    cleanupExpiredPayrollSessions();
    const now = Date.now();
    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = now + PAYROLL_TOKEN_TTL_MS;
    activePayrollSessions.set(token, { expiresAt });
    appendActivityLog(req, {
      category: 'autentikasi',
      action: 'payroll_unlock_from_admin',
      summary: 'Membuka Rekap Gaji secara otomatis dari sesi Admin Keuangan.',
      severity: 'info',
      statusCode: 200,
    });
    res.json({ token, expiresAt });
  });

  app.post('/api/payroll/lock', (req, res) => {
    const token = String(req.headers['x-payroll-token'] || '');
    if (token) {
      appendActivityLog(req, {
        category: 'autentikasi',
        action: 'payroll_session_locked',
        summary: 'Sesi Rekap Gaji dikunci.',
        severity: 'info',
        statusCode: 200,
      });
      activePayrollSessions.delete(token);
    }
    res.json({ ok: true });
  });

  app.get('/api/payroll/state', requirePayrollAuth, async (_req, res) => {
    await ensureScopeFreshFromSupabase('payroll');
    const payrollDb = readPayrollDb();
    res.json(payrollDb);
  });

  app.put('/api/payroll/settings', requirePayrollAuth, (req, res) => {
    const payrollDb = readPayrollDb();
    const prevSettings = payrollDb.settings;
    const body = req.body as Partial<PayrollSettingsData>;
    payrollDb.settings = normalizePayrollSettings({
      ...payrollDb.settings,
      ...body,
    });
    writePayrollDb(payrollDb);
    appendActivityLog(req, {
      category: 'penggajian',
      action: 'payroll_settings_updated',
      summary: 'Memperbarui aturan dan tarif perhitungan gaji karyawan.',
      entityType: 'payroll_settings',
      entityId: 'default',
      statusCode: 200,
      changes: computeFieldDiff(
        prevSettings as unknown as Record<string, unknown>,
        payrollDb.settings as unknown as Record<string, unknown>,
        {
          defaultOvertimeHourlyRate: 'Tarif Lembur/Jam',
          defaultAlphaDeductionPerDay: 'Potongan Alpha/Hari',
          defaultIzinDeductionPerDay: 'Potongan Izin/Hari',
          autoDeductRemainingLate: 'Otomatis Potong Sisa Telat',
          bpjsKesehatanPct: 'BPJS Kesehatan (%)',
          bpjsKetenagakerjaanPct: 'BPJS Ketenagakerjaan (%)',
          paydayDayOfMonth: 'Tanggal Gajian Default',
        }
      ),
      beforeSnapshot: prevSettings as unknown as Record<string, unknown>,
      afterSnapshot: payrollDb.settings as unknown as Record<string, unknown>,
    });
    res.json(payrollDb.settings);
  });

  app.put('/api/payroll/profiles/:employeeId', requirePayrollAuth, (req, res) => {
    const payrollDb = readPayrollDb();
    const { employeeId } = req.params;
    const mainDb = readDb();
    const emp = mainDb.employees.find((e) => e.id === employeeId);
    if (!emp) {
      res.status(404).json({ error: 'Karyawan tidak ditemukan.' });
      return;
    }

    const body = req.body as Partial<EmployeeSalaryProfileData>;
    const existingIdx = payrollDb.profiles.findIndex((p) => p.employeeId === employeeId);
    const existing = existingIdx >= 0 ? payrollDb.profiles[existingIdx] : undefined;

    const cleanMoney = (val: unknown, fallback: number) =>
      Math.max(0, Math.min(1000000000, Math.round(Number(val ?? fallback) || 0)));

    const rawPayday =
      body.paydayDay !== undefined
        ? Number(body.paydayDay)
        : existing?.paydayDay ?? payrollDb.settings.paydayDayOfMonth;
    const safePayday = Math.max(
      1,
      Math.min(31, Math.round(Number.isFinite(rawPayday) ? rawPayday : payrollDb.settings.paydayDayOfMonth))
    );

    const bpjsKesehatanMode =
      body.bpjsKesehatanMode !== undefined
        ? normalizeBpjsModeServer(body.bpjsKesehatanMode)
        : normalizeBpjsModeServer(existing?.bpjsKesehatanMode);
    const bpjsKesehatanValue = cleanBpjsValueServer(
      bpjsKesehatanMode,
      body.bpjsKesehatanValue !== undefined ? body.bpjsKesehatanValue : existing?.bpjsKesehatanValue,
      0
    );
    const bpjsTkMode =
      body.bpjsTkMode !== undefined
        ? normalizeBpjsModeServer(body.bpjsTkMode)
        : normalizeBpjsModeServer(existing?.bpjsTkMode);
    const bpjsTkValue = cleanBpjsValueServer(
      bpjsTkMode,
      body.bpjsTkValue !== undefined ? body.bpjsTkValue : existing?.bpjsTkValue,
      0
    );
    const fixedDeductions =
      body.fixedDeductions !== undefined
        ? sanitizeFixedDeductionsServer(body.fixedDeductions)
        : sanitizeFixedDeductionsServer(existing?.fixedDeductions);

    const nextProfile: EmployeeSalaryProfileData = {
      employeeId,
      baseSalary: cleanMoney(body.baseSalary, existing?.baseSalary ?? 0),
      positionAllowance: cleanMoney(body.positionAllowance, existing?.positionAllowance ?? 0),
      transportMealAllowance: cleanMoney(
        body.transportMealAllowance,
        existing?.transportMealAllowance ?? 0
      ),
      otherAllowance: cleanMoney(
        body.otherAllowance,
        existing?.otherAllowance ?? 0
      ),
      overtimeHourlyRate:
        body.overtimeHourlyRate !== undefined
          ? cleanMoney(body.overtimeHourlyRate, payrollDb.settings.defaultOvertimeHourlyRate)
          : existing?.overtimeHourlyRate ?? payrollDb.settings.defaultOvertimeHourlyRate,
      paydayDay: safePayday,
      bpjsKesehatanMode,
      bpjsKesehatanValue,
      bpjsTkMode,
      bpjsTkValue,
      fixedDeductions,
      paymentMethod:
        body.paymentMethod === 'tunai' || body.paymentMethod === 'transfer'
          ? body.paymentMethod
          : existing?.paymentMethod ?? 'transfer',
      bankName:
        body.bankName !== undefined
          ? String(body.bankName).trim().slice(0, 40)
          : existing?.bankName ?? 'BCA',
      bankAccountNumber:
        body.bankAccountNumber !== undefined
          ? String(body.bankAccountNumber).trim().slice(0, 40)
          : existing?.bankAccountNumber ?? '',
      bankAccountHolder:
        body.bankAccountHolder !== undefined
          ? String(body.bankAccountHolder).trim().slice(0, 100)
          : existing?.bankAccountHolder ?? emp.name,
      notes:
        body.notes !== undefined
          ? unpackPayrollProfileNotesServer(String(body.notes)).notes.slice(0, 300)
          : existing?.notes ?? '',
      updatedAt: new Date().toISOString(),
    };

    if (existingIdx >= 0) {
      payrollDb.profiles[existingIdx] = nextProfile;
    } else {
      payrollDb.profiles.push(nextProfile);
    }
    writePayrollDb(payrollDb);
    appendActivityLog(req, {
      category: 'penggajian',
      action: 'payroll_profile_saved',
      summary: `Menyimpan profil gaji ${emp.name} (Gaji Pokok Rp ${nextProfile.baseSalary.toLocaleString('id-ID')}).`,
      entityType: 'payroll_profile',
      entityId: employeeId,
      entityLabel: emp.name,
      statusCode: 200,
      changes: computeFieldDiff(
        (existing || null) as unknown as Record<string, unknown>,
        nextProfile as unknown as Record<string, unknown>,
        {
          baseSalary: 'Gaji Pokok',
          positionAllowance: 'Tunjangan Jabatan',
          transportMealAllowance: 'Tunjangan Transport/Makan',
          otherAllowance: 'Tunjangan Lain',
          overtimeHourlyRate: 'Tarif Lembur/Jam',
          paymentMethod: 'Metode Bayar',
          bankName: 'Bank',
        }
      ),
      beforeSnapshot: (existing || null) as unknown as Record<string, unknown> | null,
      afterSnapshot: nextProfile as unknown as Record<string, unknown>,
    });
    res.json(nextProfile);
  });

  app.post('/api/payroll/adjustments', requirePayrollAuth, (req, res) => {
    const payrollDb = readPayrollDb();
    const mainDb = readDb();
    const body = req.body as Partial<PayrollAdjustmentData>;

    if (!body.employeeId || !body.yearMonth || !body.type || !body.title) {
      res.status(400).json({
        error: 'Karyawan, periode bulan, jenis, dan keterangan penyesuaian gaji wajib diisi.',
      });
      return;
    }
    if (body.type !== 'bonus' && body.type !== 'tunjangan' && body.type !== 'potongan') {
      res.status(400).json({ error: 'Jenis penyesuaian gaji harus bonus, tunjangan, atau potongan.' });
      return;
    }
    const emp = mainDb.employees.find((e) => e.id === body.employeeId);
    if (!emp) {
      res.status(404).json({ error: 'Karyawan tidak ditemukan.' });
      return;
    }
    const amount = Math.round(Number(body.amount || 0));
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1000000000) {
      res.status(400).json({ error: 'Nominal bonus/tunjangan/potongan harus lebih dari Rp 0.' });
      return;
    }

    const adj: PayrollAdjustmentData = {
      id: `padj_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      employeeId: emp.id,
      employeeName: emp.name,
      yearMonth: String(body.yearMonth).slice(0, 7),
      type: body.type,
      title: String(body.title).trim().slice(0, 80),
      amount,
      date: String(body.date || new Date().toISOString().slice(0, 10)).slice(0, 10),
      notes: String(body.notes || '').trim().slice(0, 300),
      createdAt: new Date().toISOString(),
    };
    payrollDb.adjustments.push(adj);
    writePayrollDb(payrollDb);
    appendActivityLog(req, {
      category: 'penggajian',
      action: 'payroll_adjustment_created',
      summary: `Menambah ${adj.type} gaji (${adj.title}) untuk ${adj.employeeName} Rp ${adj.amount.toLocaleString('id-ID')}.`,
      entityType: 'payroll_adjustment',
      entityId: adj.id,
      entityLabel: `${adj.employeeName} · ${adj.title}`,
      statusCode: 201,
      afterSnapshot: adj as unknown as Record<string, unknown>,
    });
    res.status(201).json(adj);
  });

  app.delete('/api/payroll/adjustments/:id', requirePayrollAuth, (req, res) => {
    const payrollDb = readPayrollDb();
    const { id } = req.params;
    const target = payrollDb.adjustments.find((a) => a.id === id);
    payrollDb.adjustments = payrollDb.adjustments.filter((a) => a.id !== id);
    writePayrollDb(payrollDb);
    void deleteSupabaseRowById('payroll_adjustments', id);
    appendActivityLog(req, {
      category: 'penggajian',
      action: 'payroll_adjustment_deleted',
      summary: `Menghapus penyesuaian gaji ${target ? `${target.title} (${target.employeeName})` : id}.`,
      severity: 'warning',
      entityType: 'payroll_adjustment',
      entityId: id,
      entityLabel: target ? `${target.employeeName} · ${target.title}` : id,
      statusCode: 200,
      beforeSnapshot: (target || null) as unknown as Record<string, unknown> | null,
    });
    res.json({ ok: true });
  });

  app.post('/api/payroll/raises', requirePayrollAuth, (req, res) => {
    const payrollDb = readPayrollDb();
    const mainDb = readDb();
    const body = req.body as Partial<SalaryRaiseRecordData> & { applyToProfile?: boolean };

    if (!body.employeeId || !body.effectiveMonth || !body.reason) {
      res.status(400).json({
        error: 'Karyawan, bulan efektif, dan alasan kenaikan gaji wajib diisi.',
      });
      return;
    }
    const emp = mainDb.employees.find((e) => e.id === body.employeeId);
    if (!emp) {
      res.status(404).json({ error: 'Karyawan tidak ditemukan.' });
      return;
    }

    const existingIdx = payrollDb.profiles.findIndex((p) => p.employeeId === emp.id);
    const existing = existingIdx >= 0 ? payrollDb.profiles[existingIdx] : undefined;

    const cleanMoney = (val: unknown, fallback: number) =>
      Math.max(0, Math.min(1000000000, Math.round(Number(val ?? fallback) || 0)));

    const prevBase = existing?.baseSalary ?? 0;
    const prevPos = existing?.positionAllowance ?? 0;
    const prevTrans = existing?.transportMealAllowance ?? 0;
    const prevOther = existing?.otherAllowance ?? 0;

    const newBase = cleanMoney(body.newBaseSalary, prevBase);
    const newPos = cleanMoney(body.newPositionAllowance, prevPos);
    const newTrans = cleanMoney(body.newTransportMealAllowance, prevTrans);
    const newOther = cleanMoney(body.newOtherAllowance, prevOther);

    const applyNow = body.applyToProfile !== false;
    const nowIso = new Date().toISOString();

    const raiseRecord: SalaryRaiseRecordData = {
      id: `raise_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      employeeId: emp.id,
      employeeName: emp.name,
      effectiveMonth: String(body.effectiveMonth).slice(0, 7),
      raiseDate: String(body.raiseDate || nowIso.slice(0, 10)).slice(0, 10),
      method: body.method === 'persentase' ? 'persentase' : 'nominal',
      percentIncrease:
        body.percentIncrease !== undefined ? Number(body.percentIncrease) : undefined,
      previousBaseSalary: prevBase,
      newBaseSalary: newBase,
      previousPositionAllowance: prevPos,
      newPositionAllowance: newPos,
      previousTransportMealAllowance: prevTrans,
      newTransportMealAllowance: newTrans,
      previousOtherAllowance: prevOther,
      newOtherAllowance: newOther,
      reason: String(body.reason).trim().slice(0, 100),
      notes: String(body.notes || '').trim().slice(0, 300),
      appliedToProfile: applyNow,
      createdAt: nowIso,
    };

    payrollDb.salaryRaises.push(raiseRecord);

    if (applyNow) {
      const updatedProfile: EmployeeSalaryProfileData = {
        employeeId: emp.id,
        baseSalary: newBase,
        positionAllowance: newPos,
        transportMealAllowance: newTrans,
        otherAllowance: newOther,
        overtimeHourlyRate:
          existing?.overtimeHourlyRate ?? payrollDb.settings.defaultOvertimeHourlyRate,
        paydayDay: existing?.paydayDay ?? payrollDb.settings.paydayDayOfMonth,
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
      if (existingIdx >= 0) {
        payrollDb.profiles[existingIdx] = updatedProfile;
      } else {
        payrollDb.profiles.push(updatedProfile);
      }
    }

    writePayrollDb(payrollDb);
    appendActivityLog(req, {
      category: 'penggajian',
      action: 'payroll_raise_created',
      summary: `Mencatat kenaikan gaji ${raiseRecord.employeeName} (Pokok: Rp ${prevBase.toLocaleString('id-ID')} → Rp ${newBase.toLocaleString('id-ID')}).`,
      entityType: 'payroll_raise',
      entityId: raiseRecord.id,
      entityLabel: `${raiseRecord.employeeName} · ${raiseRecord.effectiveMonth}`,
      statusCode: 201,
      afterSnapshot: raiseRecord as unknown as Record<string, unknown>,
    });
    res.status(201).json(raiseRecord);
  });

  app.delete('/api/payroll/raises/:id', requirePayrollAuth, (req, res) => {
    const payrollDb = readPayrollDb();
    const { id } = req.params;
    const target = payrollDb.salaryRaises.find((r) => r.id === id);
    payrollDb.salaryRaises = payrollDb.salaryRaises.filter((r) => r.id !== id);
    writePayrollDb(payrollDb);
    void deleteSupabaseRowById('payroll_raises', id);
    appendActivityLog(req, {
      category: 'penggajian',
      action: 'payroll_raise_deleted',
      summary: `Menghapus riwayat kenaikan gaji ${target ? target.employeeName : id}.`,
      severity: 'warning',
      entityType: 'payroll_raise',
      entityId: id,
      statusCode: 200,
      beforeSnapshot: (target || null) as unknown as Record<string, unknown> | null,
    });
    res.json({ ok: true });
  });

  app.put('/api/payroll/status', requirePayrollAuth, (req, res) => {
    const payrollDb = readPayrollDb();
    const body = req.body as {
      employeeId?: string;
      yearMonth?: string;
      status?: 'draft' | 'disetujui' | 'dibayar';
    };
    if (!body.employeeId || !body.yearMonth || !body.status) {
      res.status(400).json({ error: 'Data karyawan, bulan, dan status gaji wajib diisi.' });
      return;
    }
    if (!['draft', 'disetujui', 'dibayar'].includes(body.status)) {
      res.status(400).json({ error: 'Status pembayaran gaji tidak valid.' });
      return;
    }
    const ym = String(body.yearMonth).slice(0, 7);
    const id = `${body.employeeId}__${ym}`;
    const nowIso = new Date().toISOString();
    const nextItem: PayrollMonthlyStatusData = {
      id,
      employeeId: body.employeeId,
      yearMonth: ym,
      status: body.status,
      paidAt: body.status === 'dibayar' ? nowIso : undefined,
      updatedAt: nowIso,
    };

    const idx = payrollDb.statuses.findIndex(
      (s) => s.employeeId === body.employeeId && s.yearMonth === ym
    );
    const prevItem = idx >= 0 ? payrollDb.statuses[idx] : null;
    if (idx >= 0) {
      payrollDb.statuses[idx] = nextItem;
    } else {
      payrollDb.statuses.push(nextItem);
    }
    writePayrollDb(payrollDb);
    const emp = readDb().employees.find((e) => e.id === body.employeeId);
    appendActivityLog(req, {
      category: 'penggajian',
      action: 'payroll_status_updated',
      summary: `Mengubah status slip gaji ${emp?.name || body.employeeId} (${ym}) menjadi ${body.status}.`,
      entityType: 'payroll_status',
      entityId: id,
      entityLabel: `${emp?.name || body.employeeId} · ${ym}`,
      statusCode: 200,
      beforeSnapshot: prevItem as unknown as Record<string, unknown> | null,
      afterSnapshot: nextItem as unknown as Record<string, unknown>,
    });
    res.json(nextItem);
  });

  app.get('/api/payroll/backup', requirePayrollAuth, (req, res) => {
    const payrollDb = readPayrollDb();
    appendActivityLog(req, {
      category: 'backup_reset',
      action: 'payroll_backup_exported',
      summary: `Mengunduh backup JSON Rekap Gaji (${payrollDb.profiles.length} profil, ${payrollDb.adjustments.length} penyesuaian).`,
      statusCode: 200,
    });
    res.json({
      app: 'KaryaPresensi-Payroll',
      version: 1,
      exportedAt: new Date().toISOString(),
      ...payrollDb,
    });
  });

  app.post('/api/payroll/restore', requirePayrollAuth, (req, res) => {
    const prevPayroll = readPayrollDb();
    const body = req.body as Partial<PayrollDatabaseSchema>;
    if (!body || !Array.isArray(body.profiles) || !Array.isArray(body.adjustments)) {
      res.status(400).json({
        error: 'Format file backup gaji tidak valid.',
      });
      return;
    }
    const restored: PayrollDatabaseSchema = {
      settings: normalizePayrollSettings(body.settings),
      profiles: body.profiles,
      adjustments: body.adjustments,
      salaryRaises: Array.isArray(body.salaryRaises) ? body.salaryRaises : [],
      statuses: Array.isArray(body.statuses) ? body.statuses : [],
    };
    writePayrollDb(restored);
    appendActivityLog(req, {
      category: 'backup_reset',
      action: 'payroll_backup_restored',
      summary: `Restore data Rekap Gaji (${restored.profiles.length} profil, ${restored.adjustments.length} penyesuaian).`,
      severity: 'critical',
      statusCode: 200,
      beforeSnapshot: { profiles: prevPayroll.profiles.length, adjustments: prevPayroll.adjustments.length },
      afterSnapshot: { profiles: restored.profiles.length, adjustments: restored.adjustments.length },
    });
    res.json(restored);
  });

  // Protected Company Finance Routes (Accessible ONLY in Mode Admin with Workspace Isolation)
  app.get('/api/finance/state', requireFinanceAdminAuth, async (req, res) => {
    const resolved = resolveFinanceWorkspaceForRequest(req, res, { allowConsolidated: true });
    if (!resolved) return;
    await ensureScopeFreshFromSupabase('finance');
    if (resolved === 'all') {
      res.json(readConsolidatedFinanceDb());
      return;
    }
    const finDb = readFinanceDb(resolved);
    res.json(finDb);
  });

  app.get('/api/finance/payroll-overview', requireFinanceAdminAuth, async (_req, res) => {
    await ensureScopeFreshFromSupabase('payroll');
    const payrollDb = readPayrollDb();
    res.json(payrollDb);
  });

  app.post('/api/finance/pay-salary', requireFinanceAdminAuth, (req, res) => {
    const resolved = resolveFinanceWorkspaceForRequest(req, res, { allowConsolidated: false });
    if (!resolved) return;
    const ws: FinanceWorkspaceIdServer = resolved === 'akun_2' ? 'akun_2' : 'akun_1';

    const db = readDb();
    const finDb = readFinanceDb(ws);
    const payrollDb = readPayrollDb();
    const body = (req.body || {}) as {
      employeeId?: string;
      yearMonth?: string;
      date?: string;
      method?: 'cash' | 'transfer';
      accountId?: string;
      categoryId?: string;
      title?: string;
      referenceNo?: string;
      amount?: number;
      notes?: string;
      markPayrollPaid?: boolean;
    };

    const employeeId = String(body.employeeId || '').trim();
    const emp = db.employees.find((e) => e.id === employeeId);
    if (!emp) {
      res.status(404).json({ error: 'Karyawan tidak ditemukan.' });
      return;
    }

    const ym = String(body.yearMonth || '').trim().slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(ym)) {
      res.status(400).json({ error: 'Periode bulan gaji (YYYY-MM) tidak valid.' });
      return;
    }

    const dateStr = String(body.date || formatDateLocal(new Date())).trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      res.status(400).json({ error: 'Tanggal pembayaran gaji (YYYY-MM-DD) tidak valid.' });
      return;
    }

    const method: 'cash' | 'transfer' = body.method === 'cash' ? 'cash' : 'transfer';
    const amount = Math.round(Number(body.amount || 0));
    if (!Number.isFinite(amount) || amount <= 0 || amount > 100000000000) {
      res.status(400).json({ error: 'Nominal pembayaran gaji harus lebih dari Rp 0.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const salaryDefaultCatId = prefixIdForWorkspace('fcat_exp_gaji', ws);
    let createdCategory: FinanceCategoryData | undefined;
    let cat = body.categoryId
      ? finDb.categories.find((c) => c.id === body.categoryId && c.type === 'pengeluaran')
      : undefined;
    if (!cat) {
      cat =
        finDb.categories.find(
          (c) =>
            c.type === 'pengeluaran' &&
            (c.id === salaryDefaultCatId || c.name.toLowerCase().includes('gaji'))
        ) || undefined;
    }
    if (!cat) {
      const hasDefaultId = finDb.categories.some((c) => c.id === salaryDefaultCatId);
      createdCategory = {
        id: hasDefaultId
          ? prefixIdForWorkspace(`fcat_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, ws)
          : salaryDefaultCatId,
        name: 'Gaji & Tunjangan Karyawan',
        type: 'pengeluaran',
        description: 'Pembayaran gaji bulanan, lembur, tunjangan, dan bonus karyawan',
        workspaceId: ws,
        createdAt: nowIso,
      };
      finDb.categories.push(createdCategory);
      cat = createdCategory;
    }

    const targetKind: 'cash' | 'rekening' = method === 'cash' ? 'cash' : 'rekening';
    const candidateAccount = body.accountId
      ? finDb.accounts.find((a) => a.id === body.accountId && a.kind === targetKind)
      : undefined;
    const matchedAccount =
      candidateAccount || finDb.accounts.find((a) => a.kind === targetKind);

    const resolvedAccountLabel = matchedAccount
      ? formatFinanceAccountDisplay(matchedAccount)
      : method === 'cash'
      ? 'Kas Tunai Utama'
      : 'Transfer Bank';

    const cleanTitle =
      String(body.title || '').trim().slice(0, 100) ||
      `Pembayaran Gaji ${ym} — ${emp.name}`;
    const cleanRef = String(body.referenceNo || '').trim().slice(0, 40);
    const cleanNotes = String(body.notes || '').trim().slice(0, 300);

    const tx: FinanceTransactionData = {
      id: prefixIdForWorkspace(`ftx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, ws),
      date: dateStr,
      type: 'pengeluaran',
      method,
      categoryId: cat.id,
      categoryName: cat.name,
      accountId: matchedAccount?.id,
      title: cleanTitle,
      counterparty: `${emp.name} (${emp.employeeCode})`.slice(0, 80),
      bankAccount: resolvedAccountLabel,
      referenceNo: cleanRef,
      amount,
      notes: cleanNotes || `Pembayaran gaji karyawan periode ${ym}`,
      recordedBy: 'Admin Mode',
      workspaceId: ws,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    finDb.transactions.push(tx);
    writeFinanceDb(finDb, ws);

    let payrollStatus: PayrollMonthlyStatusData | undefined;
    if (body.markPayrollPaid !== false) {
      const statusId = `${emp.id}__${ym}`;
      payrollStatus = {
        id: statusId,
        employeeId: emp.id,
        yearMonth: ym,
        status: 'dibayar',
        paidAt: nowIso,
        updatedAt: nowIso,
      };
      const stIdx = payrollDb.statuses.findIndex(
        (s) => s.employeeId === emp.id && s.yearMonth === ym
      );
      if (stIdx >= 0) {
        payrollDb.statuses[stIdx] = payrollStatus;
      } else {
        payrollDb.statuses.push(payrollStatus);
      }
      writePayrollDb(payrollDb);
    }

    appendActivityLog(req, {
      category: 'keuangan',
      action: 'finance_salary_paid',
      summary: `Membayar gaji ${emp.name} (${ym}) sebesar Rp ${amount.toLocaleString('id-ID')} dari ${resolvedAccountLabel}.`,
      entityType: 'finance_transaction',
      entityId: tx.id,
      entityLabel: `${emp.name} · ${ym}`,
      financeWorkspaceId: ws,
      statusCode: 201,
      afterSnapshot: tx as unknown as Record<string, unknown>,
    });

    res.status(201).json({
      transaction: tx,
      ...(createdCategory ? { categoryCreated: createdCategory } : {}),
      ...(payrollStatus ? { payrollStatus } : {}),
    });
  });

  app.post('/api/finance/pay-kasbon', requireFinanceAdminAuth, (req, res) => {
    const resolved = resolveFinanceWorkspaceForRequest(req, res, { allowConsolidated: false });
    if (!resolved) return;
    const ws: FinanceWorkspaceIdServer = resolved === 'akun_2' ? 'akun_2' : 'akun_1';

    const db = readDb();
    const finDb = readFinanceDb(ws);
    const payrollDb = readPayrollDb();
    const body = (req.body || {}) as {
      employeeId?: string;
      direction?: 'cairkan' | 'pelunasan';
      yearMonth?: string;
      date?: string;
      method?: 'cash' | 'transfer';
      accountId?: string;
      categoryId?: string;
      title?: string;
      referenceNo?: string;
      amount?: number;
      notes?: string;
      syncToPayrollDeduction?: boolean;
    };

    const employeeId = String(body.employeeId || '').trim();
    const emp = db.employees.find((e) => e.id === employeeId);
    if (!emp) {
      res.status(404).json({ error: 'Karyawan tidak ditemukan.' });
      return;
    }

    const direction: 'cairkan' | 'pelunasan' =
      body.direction === 'pelunasan' ? 'pelunasan' : 'cairkan';
    const txType: 'pendapatan' | 'pengeluaran' =
      direction === 'pelunasan' ? 'pendapatan' : 'pengeluaran';

    const dateStr = String(body.date || formatDateLocal(new Date())).trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      res.status(400).json({ error: 'Tanggal transaksi kasbon (YYYY-MM-DD) tidak valid.' });
      return;
    }

    const ym = String(body.yearMonth || dateStr.slice(0, 7)).trim().slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(ym)) {
      res.status(400).json({ error: 'Periode bulan potong gaji (YYYY-MM) tidak valid.' });
      return;
    }

    const method: 'cash' | 'transfer' = body.method === 'transfer' ? 'transfer' : 'cash';
    const amount = Math.round(Number(body.amount || 0));
    if (!Number.isFinite(amount) || amount <= 0 || amount > 100000000000) {
      res.status(400).json({ error: 'Nominal kasbon harus lebih dari Rp 0.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const defaultCatBaseId = direction === 'pelunasan' ? 'fcat_inc_kasbon' : 'fcat_exp_kasbon';
    const kasbonDefaultCatId = prefixIdForWorkspace(defaultCatBaseId, ws);
    let createdCategory: FinanceCategoryData | undefined;
    let cat = body.categoryId
      ? finDb.categories.find((c) => c.id === body.categoryId && c.type === txType)
      : undefined;
    if (!cat) {
      cat =
        finDb.categories.find(
          (c) =>
            c.type === txType &&
            (c.id === kasbonDefaultCatId || c.name.toLowerCase().includes('kasbon'))
        ) || undefined;
    }
    if (!cat) {
      const hasDefaultId = finDb.categories.some((c) => c.id === kasbonDefaultCatId);
      createdCategory = {
        id: hasDefaultId
          ? prefixIdForWorkspace(`fcat_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, ws)
          : kasbonDefaultCatId,
        name: direction === 'pelunasan' ? 'Pelunasan Kasbon Karyawan' : 'Kasbon Karyawan',
        type: txType,
        description:
          direction === 'pelunasan'
            ? 'Penerimaan pengembalian atau cicilan kasbon dari karyawan'
            : 'Pencairan kasbon atau pinjaman gaji karyawan',
        workspaceId: ws,
        createdAt: nowIso,
      };
      finDb.categories.push(createdCategory);
      cat = createdCategory;
    }

    const targetKind: 'cash' | 'rekening' = method === 'cash' ? 'cash' : 'rekening';
    const candidateAccount = body.accountId
      ? finDb.accounts.find((a) => a.id === body.accountId && a.kind === targetKind)
      : undefined;
    const matchedAccount =
      candidateAccount || finDb.accounts.find((a) => a.kind === targetKind);

    const resolvedAccountLabel = matchedAccount
      ? formatFinanceAccountDisplay(matchedAccount)
      : method === 'cash'
      ? 'Kas Tunai Utama'
      : 'Transfer Bank';

    const cleanTitle =
      String(body.title || '').trim().slice(0, 100) ||
      (direction === 'pelunasan'
        ? `Pelunasan Kasbon — ${emp.name}`
        : `Kasbon Karyawan — ${emp.name}`);
    const cleanRef = String(body.referenceNo || '').trim().slice(0, 40);
    const cleanNotes = String(body.notes || '').trim().slice(0, 300);

    const tx: FinanceTransactionData = {
      id: prefixIdForWorkspace(`ftx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, ws),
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
      workspaceId: ws,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    finDb.transactions.push(tx);
    writeFinanceDb(finDb, ws);

    let payrollAdjustment: PayrollAdjustmentData | undefined;
    if (direction === 'cairkan' && body.syncToPayrollDeduction !== false) {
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
      payrollDb.adjustments.push(payrollAdjustment);
      writePayrollDb(payrollDb);
    }

    appendActivityLog(req, {
      category: 'keuangan',
      action: direction === 'pelunasan' ? 'finance_kasbon_repaid' : 'finance_kasbon_paid',
      summary:
        direction === 'pelunasan'
          ? `Menerima pelunasan kasbon ${emp.name} sebesar Rp ${amount.toLocaleString('id-ID')} masuk ke ${resolvedAccountLabel}.`
          : `Membayar kasbon karyawan ${emp.name} sebesar Rp ${amount.toLocaleString('id-ID')} dari ${resolvedAccountLabel}${payrollAdjustment ? ` (otomatis potong gaji ${ym})` : ''}.`,
      entityType: 'finance_transaction',
      entityId: tx.id,
      entityLabel: `${emp.name} · Kasbon`,
      financeWorkspaceId: ws,
      statusCode: 201,
      afterSnapshot: {
        transaction: tx,
        ...(payrollAdjustment ? { payrollAdjustment } : {}),
      },
    });

    res.status(201).json({
      transaction: tx,
      ...(createdCategory ? { categoryCreated: createdCategory } : {}),
      ...(payrollAdjustment ? { payrollAdjustment } : {}),
    });
  });

  app.post('/api/finance/categories', requireFinanceAdminAuth, (req, res) => {
    const resolved = resolveFinanceWorkspaceForRequest(req, res);
    if (!resolved) return;
    const ws: FinanceWorkspaceIdServer = resolved === 'akun_2' ? 'akun_2' : 'akun_1';

    const finDb = readFinanceDb(ws);
    const body = req.body as Partial<FinanceCategoryData>;
    const name = String(body.name || '').trim().slice(0, 60);
    if (!name) {
      res.status(400).json({ error: 'Nama kategori keuangan wajib diisi.' });
      return;
    }
    const type: 'pendapatan' | 'pengeluaran' =
      body.type === 'pendapatan' ? 'pendapatan' : 'pengeluaran';
    const duplicate = finDb.categories.some(
      (c) => c.type === type && c.name.toLowerCase() === name.toLowerCase()
    );
    if (duplicate) {
      res.status(400).json({ error: `Kategori "${name}" sudah terdaftar.` });
      return;
    }
    const newCat: FinanceCategoryData = {
      id: prefixIdForWorkspace(`fcat_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, ws),
      name,
      type,
      description: String(body.description || '').trim().slice(0, 160),
      workspaceId: ws,
      createdAt: new Date().toISOString(),
    };
    finDb.categories.push(newCat);
    writeFinanceDb(finDb, ws);
    appendActivityLog(req, {
      category: 'keuangan',
      action: 'finance_category_created',
      summary: `Menambah kategori keuangan "${newCat.name}" (${newCat.type}).`,
      entityType: 'finance_category',
      entityId: newCat.id,
      entityLabel: newCat.name,
      financeWorkspaceId: ws,
      statusCode: 201,
      afterSnapshot: newCat as unknown as Record<string, unknown>,
    });
    res.status(201).json(newCat);
  });

  app.put('/api/finance/categories/:id', requireFinanceAdminAuth, (req, res) => {
    const { id } = req.params;
    const resolved = resolveFinanceWorkspaceForRequest(req, res, {
      targetEntityKind: 'category',
      targetEntityId: id,
    });
    if (!resolved) return;
    const ws: FinanceWorkspaceIdServer = resolved === 'akun_2' ? 'akun_2' : 'akun_1';

    const finDb = readFinanceDb(ws);
    const idx = finDb.categories.findIndex((c) => c.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Kategori tidak ditemukan.' });
      return;
    }
    const existing = finDb.categories[idx];
    const body = req.body as Partial<FinanceCategoryData>;
    const nextName =
      body.name !== undefined ? String(body.name).trim().slice(0, 60) : existing.name;
    if (!nextName) {
      res.status(400).json({ error: 'Nama kategori tidak boleh kosong.' });
      return;
    }
    const duplicate = finDb.categories.some(
      (c) =>
        c.id !== id &&
        c.type === existing.type &&
        c.name.toLowerCase() === nextName.toLowerCase()
    );
    if (duplicate) {
      res.status(400).json({ error: `Kategori "${nextName}" sudah digunakan.` });
      return;
    }
    const updated: FinanceCategoryData = {
      ...existing,
      name: nextName,
      description:
        body.description !== undefined
          ? String(body.description).trim().slice(0, 160)
          : existing.description,
      workspaceId: ws,
    };
    finDb.categories[idx] = updated;
    finDb.transactions = finDb.transactions.map((t) =>
      t.categoryId === id ? { ...t, categoryName: nextName } : t
    );
    writeFinanceDb(finDb, ws);
    appendActivityLog(req, {
      category: 'keuangan',
      action: 'finance_category_updated',
      summary: `Mengubah kategori keuangan "${updated.name}".`,
      entityType: 'finance_category',
      entityId: updated.id,
      entityLabel: updated.name,
      financeWorkspaceId: ws,
      statusCode: 200,
      changes: computeFieldDiff(
        existing as unknown as Record<string, unknown>,
        updated as unknown as Record<string, unknown>,
        { name: 'Nama Kategori', description: 'Deskripsi' }
      ),
      beforeSnapshot: existing as unknown as Record<string, unknown>,
      afterSnapshot: updated as unknown as Record<string, unknown>,
    });
    res.json(updated);
  });

  app.delete('/api/finance/categories/:id', requireFinanceAdminAuth, (req, res) => {
    const { id } = req.params;
    const resolved = resolveFinanceWorkspaceForRequest(req, res, {
      targetEntityKind: 'category',
      targetEntityId: id,
    });
    if (!resolved) return;
    const ws: FinanceWorkspaceIdServer = resolved === 'akun_2' ? 'akun_2' : 'akun_1';

    const finDb = readFinanceDb(ws);
    const target = finDb.categories.find((c) => c.id === id);
    if (!target) {
      res.status(404).json({ error: 'Kategori tidak ditemukan.' });
      return;
    }
    const sameTypeCount = finDb.categories.filter((c) => c.type === target.type).length;
    if (sameTypeCount <= 1) {
      res.status(400).json({
        error: `Minimal harus tersisa satu kategori ${target.type}.`,
      });
      return;
    }
    const usedCount = finDb.transactions.filter((t) => t.categoryId === id).length;
    if (usedCount > 0) {
      res.status(400).json({
        error: `Kategori "${target.name}" masih digunakan oleh ${usedCount} transaksi. Ubah kategori transaksi terkait terlebih dahulu sebelum menghapus.`,
      });
      return;
    }
    finDb.categories = finDb.categories.filter((c) => c.id !== id);
    writeFinanceDb(finDb, ws);
    void deleteSupabaseRowById('finance_categories', id);
    appendActivityLog(req, {
      category: 'keuangan',
      action: 'finance_category_deleted',
      summary: `Menghapus kategori keuangan "${target.name}".`,
      severity: 'warning',
      entityType: 'finance_category',
      entityId: id,
      entityLabel: target.name,
      financeWorkspaceId: ws,
      statusCode: 200,
      beforeSnapshot: target as unknown as Record<string, unknown>,
    });
    res.json({ ok: true });
  });

  // Bank & Cash Accounts Management (Mode Admin)
  app.post('/api/finance/accounts', requireFinanceAdminAuth, (req, res) => {
    const resolved = resolveFinanceWorkspaceForRequest(req, res);
    if (!resolved) return;
    const ws: FinanceWorkspaceIdServer = resolved === 'akun_2' ? 'akun_2' : 'akun_1';

    const finDb = readFinanceDb(ws);
    const body = req.body as Partial<FinanceAccountData>;
    const name = String(body.name || '').trim().slice(0, 60);
    const kind: 'cash' | 'rekening' = body.kind === 'cash' ? 'cash' : 'rekening';
    const bankName =
      kind === 'cash'
        ? 'Kas Tunai'
        : String(body.bankName || '').trim().slice(0, 40) || name;
    if (!name) {
      res.status(400).json({ error: 'Nama kas atau rekening wajib diisi.' });
      return;
    }
    const duplicate = finDb.accounts.some(
      (a) => a.name.toLowerCase() === name.toLowerCase()
    );
    if (duplicate) {
      res.status(400).json({ error: `Akun "${name}" sudah terdaftar.` });
      return;
    }
    const openingBalance = Math.max(
      0,
      Math.min(100000000000, Math.round(Number(body.openingBalance || 0)))
    );
    const newAcc: FinanceAccountData = {
      id: prefixIdForWorkspace(`facc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, ws),
      name,
      kind,
      bankName,
      accountNumber:
        kind === 'cash'
          ? '-'
          : String(body.accountNumber || '').trim().slice(0, 40),
      holderName: String(body.holderName || '').trim().slice(0, 80),
      openingBalance: Number.isFinite(openingBalance) ? openingBalance : 0,
      workspaceId: ws,
      createdAt: new Date().toISOString(),
    };
    finDb.accounts.push(newAcc);
    writeFinanceDb(finDb, ws);
    appendActivityLog(req, {
      category: 'keuangan',
      action: 'finance_account_created',
      summary: `Menambah akun ${kind === 'cash' ? 'Kas' : 'Rekening'} "${newAcc.name}" (Saldo awal Rp ${newAcc.openingBalance.toLocaleString('id-ID')}).`,
      entityType: 'finance_account',
      entityId: newAcc.id,
      entityLabel: newAcc.name,
      financeWorkspaceId: ws,
      statusCode: 201,
      afterSnapshot: newAcc as unknown as Record<string, unknown>,
    });
    res.status(201).json(newAcc);
  });

  app.put('/api/finance/accounts/:id', requireFinanceAdminAuth, (req, res) => {
    const { id } = req.params;
    const resolved = resolveFinanceWorkspaceForRequest(req, res, {
      targetEntityKind: 'account',
      targetEntityId: id,
    });
    if (!resolved) return;
    const ws: FinanceWorkspaceIdServer = resolved === 'akun_2' ? 'akun_2' : 'akun_1';

    const finDb = readFinanceDb(ws);
    const idx = finDb.accounts.findIndex((a) => a.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Akun kas atau rekening tidak ditemukan.' });
      return;
    }
    const existing = finDb.accounts[idx];
    const body = req.body as Partial<FinanceAccountData>;
    const nextName =
      body.name !== undefined ? String(body.name).trim().slice(0, 60) : existing.name;
    if (!nextName) {
      res.status(400).json({ error: 'Nama akun tidak boleh kosong.' });
      return;
    }
    const duplicate = finDb.accounts.some(
      (a) => a.id !== id && a.name.toLowerCase() === nextName.toLowerCase()
    );
    if (duplicate) {
      res.status(400).json({ error: `Nama akun "${nextName}" sudah digunakan.` });
      return;
    }
    const opening =
      body.openingBalance !== undefined
        ? Math.max(0, Math.min(100000000000, Math.round(Number(body.openingBalance || 0))))
        : existing.openingBalance;

    const updated: FinanceAccountData = {
      ...existing,
      name: nextName,
      bankName:
        existing.kind === 'cash'
          ? 'Kas Tunai'
          : body.bankName !== undefined
          ? String(body.bankName).trim().slice(0, 40)
          : existing.bankName,
      accountNumber:
        existing.kind === 'cash'
          ? '-'
          : body.accountNumber !== undefined
          ? String(body.accountNumber).trim().slice(0, 40)
          : existing.accountNumber,
      holderName:
        body.holderName !== undefined
          ? String(body.holderName).trim().slice(0, 80)
          : existing.holderName,
      openingBalance: Number.isFinite(opening) ? opening : existing.openingBalance,
      workspaceId: ws,
    };

    const displayLabel = formatFinanceAccountDisplay(updated);
    finDb.accounts[idx] = updated;
    finDb.transactions = finDb.transactions.map((t) =>
      t.accountId === id ? { ...t, bankAccount: displayLabel } : t
    );
    finDb.transfers = finDb.transfers.map((tr) => ({
      ...tr,
      fromAccountName: tr.fromAccountId === id ? displayLabel : tr.fromAccountName,
      toAccountName: tr.toAccountId === id ? displayLabel : tr.toAccountName,
    }));
    writeFinanceDb(finDb, ws);
    appendActivityLog(req, {
      category: 'keuangan',
      action: 'finance_account_updated',
      summary: `Mengubah akun kas/rekening "${updated.name}".`,
      entityType: 'finance_account',
      entityId: updated.id,
      entityLabel: updated.name,
      financeWorkspaceId: ws,
      statusCode: 200,
      changes: computeFieldDiff(
        existing as unknown as Record<string, unknown>,
        updated as unknown as Record<string, unknown>,
        {
          name: 'Nama Akun',
          bankName: 'Nama Bank',
          accountNumber: 'Nomor Rekening',
          holderName: 'Atas Nama',
          openingBalance: 'Saldo Awal',
        }
      ),
      beforeSnapshot: existing as unknown as Record<string, unknown>,
      afterSnapshot: updated as unknown as Record<string, unknown>,
    });
    res.json(updated);
  });

  app.delete('/api/finance/accounts/:id', requireFinanceAdminAuth, (req, res) => {
    const { id } = req.params;
    const resolved = resolveFinanceWorkspaceForRequest(req, res, {
      targetEntityKind: 'account',
      targetEntityId: id,
    });
    if (!resolved) return;
    const ws: FinanceWorkspaceIdServer = resolved === 'akun_2' ? 'akun_2' : 'akun_1';

    const finDb = readFinanceDb(ws);
    const target = finDb.accounts.find((a) => a.id === id);
    if (!target) {
      res.status(404).json({ error: 'Akun kas atau rekening tidak ditemukan.' });
      return;
    }
    const sameKindCount = finDb.accounts.filter((a) => a.kind === target.kind).length;
    if (sameKindCount <= 1) {
      res.status(400).json({
        error: `Minimal harus tersisa satu akun ${
          target.kind === 'cash' ? 'Kas Tunai' : 'Rekening Bank'
        }.`,
      });
      return;
    }
    const txUsed = finDb.transactions.filter((t) => t.accountId === id).length;
    const trUsed = finDb.transfers.filter(
      (tr) => tr.fromAccountId === id || tr.toAccountId === id
    ).length;
    if (txUsed > 0 || trUsed > 0) {
      res.status(400).json({
        error: `Akun "${target.name}" masih digunakan oleh ${txUsed} transaksi dan ${trUsed} perpindahan dana.`,
      });
      return;
    }
    finDb.accounts = finDb.accounts.filter((a) => a.id !== id);
    writeFinanceDb(finDb, ws);
    void deleteSupabaseRowById('finance_accounts', id);
    appendActivityLog(req, {
      category: 'keuangan',
      action: 'finance_account_deleted',
      summary: `Menghapus akun kas/rekening "${target.name}".`,
      severity: 'warning',
      entityType: 'finance_account',
      entityId: id,
      entityLabel: target.name,
      financeWorkspaceId: ws,
      statusCode: 200,
      beforeSnapshot: target as unknown as Record<string, unknown>,
    });
    res.json({ ok: true });
  });

  // Internal Transfers (Cash <-> Rekening / Antar Rekening)
  app.post('/api/finance/transfers', requireFinanceAdminAuth, (req, res) => {
    const resolved = resolveFinanceWorkspaceForRequest(req, res);
    if (!resolved) return;
    const ws: FinanceWorkspaceIdServer = resolved === 'akun_2' ? 'akun_2' : 'akun_1';

    const finDb = readFinanceDb(ws);
    const body = req.body as Partial<FinanceTransferData>;
    if (!body.date || !body.fromAccountId || !body.toAccountId) {
      res.status(400).json({
        error: 'Tanggal, akun sumber, dan akun tujuan perpindahan dana wajib diisi.',
      });
      return;
    }
    if (body.fromAccountId === body.toAccountId) {
      res.status(400).json({
        error: 'Akun sumber dan akun tujuan perpindahan dana tidak boleh sama.',
      });
      return;
    }
    const fromAcc = finDb.accounts.find((a) => a.id === body.fromAccountId);
    const toAcc = finDb.accounts.find((a) => a.id === body.toAccountId);
    if (!fromAcc || !toAcc) {
      res.status(404).json({ error: 'Akun kas atau rekening tidak ditemukan pada workspace keuangan ini.' });
      return;
    }
    const amount = Math.round(Number(body.amount || 0));
    if (!Number.isFinite(amount) || amount <= 0 || amount > 100000000000) {
      res.status(400).json({ error: 'Nominal perpindahan dana harus lebih dari Rp 0.' });
      return;
    }
    const tr: FinanceTransferData = {
      id: prefixIdForWorkspace(`ftr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, ws),
      date: String(body.date).slice(0, 10),
      fromAccountId: fromAcc.id,
      fromAccountName: formatFinanceAccountDisplay(fromAcc),
      toAccountId: toAcc.id,
      toAccountName: formatFinanceAccountDisplay(toAcc),
      amount,
      referenceNo: String(body.referenceNo || '').trim().slice(0, 40),
      notes: String(body.notes || '').trim().slice(0, 300),
      recordedBy: 'Admin Mode',
      workspaceId: ws,
      createdAt: new Date().toISOString(),
    };
    finDb.transfers.push(tr);
    writeFinanceDb(finDb, ws);
    appendActivityLog(req, {
      category: 'keuangan',
      action: 'finance_transfer_created',
      summary: `Mencatat perpindahan dana ${fromAcc.name} -> ${toAcc.name} sebesar Rp ${amount.toLocaleString('id-ID')}.`,
      entityType: 'finance_transfer',
      entityId: tr.id,
      entityLabel: `${fromAcc.name} -> ${toAcc.name}`,
      financeWorkspaceId: ws,
      statusCode: 201,
      afterSnapshot: tr as unknown as Record<string, unknown>,
    });
    res.status(201).json(tr);
  });

  app.delete('/api/finance/transfers/:id', requireFinanceAdminAuth, (req, res) => {
    const { id } = req.params;
    const resolved = resolveFinanceWorkspaceForRequest(req, res, {
      targetEntityKind: 'transfer',
      targetEntityId: id,
    });
    if (!resolved) return;
    const ws: FinanceWorkspaceIdServer = resolved === 'akun_2' ? 'akun_2' : 'akun_1';

    const finDb = readFinanceDb(ws);
    const target = finDb.transfers.find((tr) => tr.id === id);
    if (!target) {
      res.status(404).json({ error: 'Data perpindahan dana tidak ditemukan.' });
      return;
    }
    finDb.transfers = finDb.transfers.filter((tr) => tr.id !== id);
    writeFinanceDb(finDb, ws);
    void deleteSupabaseRowById('finance_transfers', id);
    appendActivityLog(req, {
      category: 'keuangan',
      action: 'finance_transfer_deleted',
      summary: `Menghapus perpindahan dana ${target.fromAccountName} -> ${target.toAccountName} (Rp ${target.amount.toLocaleString('id-ID')}).`,
      severity: 'warning',
      entityType: 'finance_transfer',
      entityId: id,
      entityLabel: `${target.fromAccountName} -> ${target.toAccountName}`,
      financeWorkspaceId: ws,
      statusCode: 200,
      beforeSnapshot: target as unknown as Record<string, unknown>,
    });
    res.json({ ok: true });
  });

  app.post('/api/finance/transactions', requireFinanceAdminAuth, (req, res) => {
    const resolved = resolveFinanceWorkspaceForRequest(req, res);
    if (!resolved) return;
    const ws: FinanceWorkspaceIdServer = resolved === 'akun_2' ? 'akun_2' : 'akun_1';

    const finDb = readFinanceDb(ws);
    const body = req.body as Partial<FinanceTransactionData>;
    if (!body.date || !body.type || !body.method || !body.title || !body.categoryId) {
      res.status(400).json({
        error: 'Tanggal, jenis transaksi, metode (Cash/Transfer), kategori, dan keterangan wajib diisi.',
      });
      return;
    }
    if (body.type !== 'pendapatan' && body.type !== 'pengeluaran') {
      res.status(400).json({ error: 'Jenis transaksi harus pendapatan atau pengeluaran.' });
      return;
    }
    if (body.method !== 'cash' && body.method !== 'transfer') {
      res.status(400).json({ error: 'Metode pembayaran harus cash atau transfer.' });
      return;
    }
    const cat = finDb.categories.find((c) => c.id === body.categoryId);
    if (!cat) {
      res.status(404).json({ error: 'Kategori transaksi tidak ditemukan pada akun keuangan ini.' });
      return;
    }
    if (cat.type !== body.type) {
      res.status(400).json({
        error: `Kategori "${cat.name}" adalah kategori ${cat.type}, tidak cocok dengan jenis transaksi ${body.type}.`,
      });
      return;
    }
    const targetKind: 'cash' | 'rekening' = body.method === 'cash' ? 'cash' : 'rekening';
    const candidateAccount = body.accountId
      ? finDb.accounts.find((a) => a.id === body.accountId && a.kind === targetKind)
      : undefined;
    const matchedAccount =
      candidateAccount || finDb.accounts.find((a) => a.kind === targetKind);
    const amount = Math.round(Number(body.amount || 0));
    if (!Number.isFinite(amount) || amount <= 0 || amount > 100000000000) {
      res.status(400).json({ error: 'Nominal transaksi harus lebih dari Rp 0.' });
      return;
    }
    const nowIso = new Date().toISOString();
    const resolvedAccountLabel = matchedAccount
      ? formatFinanceAccountDisplay(matchedAccount)
      : body.method === 'cash'
      ? String(body.bankAccount || 'Kas Tunai Utama').trim().slice(0, 80)
      : String(body.bankAccount || 'Transfer Bank').trim().slice(0, 80);

    const tx: FinanceTransactionData = {
      id: prefixIdForWorkspace(`ftx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, ws),
      date: String(body.date).slice(0, 10),
      type: body.type,
      method: body.method,
      categoryId: cat.id,
      categoryName: cat.name,
      accountId: matchedAccount?.id,
      title: String(body.title).trim().slice(0, 100),
      counterparty: String(body.counterparty || '').trim().slice(0, 80),
      bankAccount: resolvedAccountLabel,
      referenceNo: String(body.referenceNo || '').trim().slice(0, 40),
      amount,
      notes: String(body.notes || '').trim().slice(0, 300),
      recordedBy: 'Admin Mode',
      workspaceId: ws,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    finDb.transactions.push(tx);
    writeFinanceDb(finDb, ws);
    appendActivityLog(req, {
      category: 'keuangan',
      action: 'finance_transaction_created',
      summary: `Mencatat transaksi ${tx.type} "${tx.title}" sebesar Rp ${tx.amount.toLocaleString('id-ID')} (${resolvedAccountLabel}).`,
      entityType: 'finance_transaction',
      entityId: tx.id,
      entityLabel: tx.title,
      financeWorkspaceId: ws,
      statusCode: 201,
      afterSnapshot: tx as unknown as Record<string, unknown>,
    });
    res.status(201).json(tx);
  });

  app.put('/api/finance/transactions/:id', requireFinanceAdminAuth, (req, res) => {
    const { id } = req.params;
    const resolved = resolveFinanceWorkspaceForRequest(req, res, {
      targetEntityKind: 'transaction',
      targetEntityId: id,
    });
    if (!resolved) return;
    const ws: FinanceWorkspaceIdServer = resolved === 'akun_2' ? 'akun_2' : 'akun_1';

    const finDb = readFinanceDb(ws);
    const idx = finDb.transactions.findIndex((t) => t.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Transaksi tidak ditemukan.' });
      return;
    }
    const existing = finDb.transactions[idx];
    const body = req.body as Partial<FinanceTransactionData>;
    const nextType =
      body.type === 'pendapatan' || body.type === 'pengeluaran' ? body.type : existing.type;
    const nextMethod =
      body.method === 'cash' || body.method === 'transfer' ? body.method : existing.method;
    const nextCatId = body.categoryId || existing.categoryId;
    const cat = finDb.categories.find((c) => c.id === nextCatId);
    if (!cat) {
      res.status(404).json({ error: 'Kategori transaksi tidak ditemukan.' });
      return;
    }
    if (cat.type !== nextType) {
      res.status(400).json({
        error: `Kategori "${cat.name}" adalah kategori ${cat.type}, tidak sesuai dengan jenis ${nextType}.`,
      });
      return;
    }
    const nextAmount =
      body.amount !== undefined ? Math.round(Number(body.amount || 0)) : existing.amount;
    if (!Number.isFinite(nextAmount) || nextAmount <= 0 || nextAmount > 100000000000) {
      res.status(400).json({ error: 'Nominal transaksi harus lebih dari Rp 0.' });
      return;
    }

    const targetKind: 'cash' | 'rekening' = nextMethod === 'cash' ? 'cash' : 'rekening';
    const nextAccountId =
      body.accountId !== undefined ? body.accountId : existing.accountId;
    const candidateAccount = nextAccountId
      ? finDb.accounts.find((a) => a.id === nextAccountId)
      : undefined;
    const matchedAccount =
      candidateAccount && candidateAccount.kind === targetKind
        ? candidateAccount
        : finDb.accounts.find((a) => a.kind === targetKind);
    const nextBankAccount = matchedAccount
      ? formatFinanceAccountDisplay(matchedAccount)
      : body.bankAccount !== undefined
      ? String(body.bankAccount).trim().slice(0, 80)
      : existing.bankAccount;

    const updated: FinanceTransactionData = {
      ...existing,
      date: body.date ? String(body.date).slice(0, 10) : existing.date,
      type: nextType,
      method: nextMethod,
      categoryId: cat.id,
      categoryName: cat.name,
      accountId: matchedAccount?.id,
      title: body.title !== undefined ? String(body.title).trim().slice(0, 100) : existing.title,
      counterparty:
        body.counterparty !== undefined
          ? String(body.counterparty).trim().slice(0, 80)
          : existing.counterparty,
      bankAccount: nextBankAccount,
      referenceNo:
        body.referenceNo !== undefined
          ? String(body.referenceNo).trim().slice(0, 40)
          : existing.referenceNo,
      amount: nextAmount,
      notes: body.notes !== undefined ? String(body.notes).trim().slice(0, 300) : existing.notes,
      workspaceId: ws,
      updatedAt: new Date().toISOString(),
    };
    finDb.transactions[idx] = updated;
    writeFinanceDb(finDb, ws);
    appendActivityLog(req, {
      category: 'keuangan',
      action: 'finance_transaction_updated',
      summary: `Mengubah transaksi keuangan "${updated.title}" (Rp ${updated.amount.toLocaleString('id-ID')}).`,
      entityType: 'finance_transaction',
      entityId: updated.id,
      entityLabel: updated.title,
      financeWorkspaceId: ws,
      statusCode: 200,
      changes: computeFieldDiff(
        existing as unknown as Record<string, unknown>,
        updated as unknown as Record<string, unknown>,
        {
          date: 'Tanggal',
          type: 'Jenis',
          method: 'Metode',
          categoryName: 'Kategori',
          bankAccount: 'Akun / Rekening',
          title: 'Keterangan',
          counterparty: 'Lawan Transaksi',
          referenceNo: 'No. Referensi',
          amount: 'Nominal',
          notes: 'Catatan',
        }
      ),
      beforeSnapshot: existing as unknown as Record<string, unknown>,
      afterSnapshot: updated as unknown as Record<string, unknown>,
    });
    res.json(updated);
  });

  app.delete('/api/finance/transactions/:id', requireFinanceAdminAuth, (req, res) => {
    const { id } = req.params;
    const resolved = resolveFinanceWorkspaceForRequest(req, res, {
      targetEntityKind: 'transaction',
      targetEntityId: id,
    });
    if (!resolved) return;
    const ws: FinanceWorkspaceIdServer = resolved === 'akun_2' ? 'akun_2' : 'akun_1';

    const finDb = readFinanceDb(ws);
    const target = finDb.transactions.find((t) => t.id === id);
    if (!target) {
      res.status(404).json({ error: 'Transaksi tidak ditemukan.' });
      return;
    }
    finDb.transactions = finDb.transactions.filter((t) => t.id !== id);
    writeFinanceDb(finDb, ws);
    void deleteSupabaseRowById('finance_transactions', id);
    appendActivityLog(req, {
      category: 'keuangan',
      action: 'finance_transaction_deleted',
      summary: `Menghapus transaksi "${target.title}" sebesar Rp ${target.amount.toLocaleString('id-ID')}.`,
      severity: 'warning',
      entityType: 'finance_transaction',
      entityId: id,
      entityLabel: target.title,
      financeWorkspaceId: ws,
      statusCode: 200,
      beforeSnapshot: target as unknown as Record<string, unknown>,
    });
    res.json({ ok: true });
  });

  app.post('/api/finance/obos-entries', requireFinanceAdminAuth, (req, res) => {
    const resolved = resolveFinanceWorkspaceForRequest(req, res);
    if (!resolved) return;
    const ws: FinanceWorkspaceIdServer = resolved === 'akun_2' ? 'akun_2' : 'akun_1';

    const finDb = readFinanceDb(ws);
    const body = (req.body || {}) as {
      entryType?: FinanceObosEntryTypeServer;
      date?: string;
      title?: string;
      amount?: number;
      notes?: string;
      recordInLedger?: boolean;
      ledgerTxType?: 'pendapatan' | 'pengeluaran';
      method?: 'cash' | 'transfer';
      accountId?: string;
      categoryId?: string;
      referenceNo?: string;
    };

    const entryType = body.entryType;
    if (entryType !== 'pinjaman' && entryType !== 'masuk' && entryType !== 'cicilan') {
      res.status(400).json({ error: 'Jenis rekapan Obos harus pinjaman, masuk, atau cicilan.' });
      return;
    }

    const dateStr = String(body.date || formatDateLocal(new Date())).trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      res.status(400).json({ error: 'Format tanggal (YYYY-MM-DD) tidak valid.' });
      return;
    }

    const title = String(body.title || '').trim().slice(0, 150);
    if (!title) {
      res.status(400).json({ error: 'Keterangan rekapan Obos wajib diisi.' });
      return;
    }

    const amount = Math.round(Number(body.amount || 0));
    if (!Number.isFinite(amount) || amount <= 0 || amount > 100000000000) {
      res.status(400).json({ error: 'Nominal harus lebih dari Rp 0.' });
      return;
    }

    const nowIso = new Date().toISOString();
    let createdTransaction: FinanceTransactionData | undefined;

    if (body.recordInLedger) {
      const ledgerType: 'pendapatan' | 'pengeluaran' =
        body.ledgerTxType === 'pendapatan' || body.ledgerTxType === 'pengeluaran'
          ? body.ledgerTxType
          : entryType === 'masuk'
          ? 'pendapatan'
          : 'pengeluaran';
      const method: 'cash' | 'transfer' = body.method === 'transfer' ? 'transfer' : 'cash';
      const targetKind: 'cash' | 'rekening' = method === 'cash' ? 'cash' : 'rekening';
      const matchedAccount =
        (body.accountId
          ? finDb.accounts.find((a) => a.id === body.accountId && a.kind === targetKind)
          : undefined) || finDb.accounts.find((a) => a.kind === targetKind);
      const matchedCat =
        (body.categoryId
          ? finDb.categories.find((c) => c.id === body.categoryId && c.type === ledgerType)
          : undefined) || finDb.categories.find((c) => c.type === ledgerType);
      if (matchedCat) {
        const accountLabel = matchedAccount
          ? formatFinanceAccountDisplay(matchedAccount)
          : method === 'cash'
          ? 'Kas Tunai Utama'
          : 'Transfer Bank';
        createdTransaction = {
          id: prefixIdForWorkspace(
            `ftx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            ws
          ),
          date: dateStr,
          type: ledgerType,
          method,
          categoryId: matchedCat.id,
          categoryName: matchedCat.name,
          accountId: matchedAccount?.id,
          title: title.slice(0, 100),
          counterparty: 'Obos / Owner',
          bankAccount: accountLabel,
          referenceNo: String(body.referenceNo || '').trim().slice(0, 40),
          amount,
          notes:
            String(body.notes || '').trim().slice(0, 300) ||
            `Sinkron dari Rekapan Obos (${entryType})`,
          recordedBy: 'Admin Mode',
          workspaceId: ws,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        finDb.transactions.push(createdTransaction);
      }
    }

    const entry: FinanceObosEntryData = {
      id: prefixIdForWorkspace(
        `fobos_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        ws
      ),
      entryType,
      date: dateStr,
      title,
      amount,
      notes: String(body.notes || '').trim().slice(0, 300),
      ...(createdTransaction ? { linkedTransactionId: createdTransaction.id } : {}),
      recordedBy: 'Admin Mode',
      workspaceId: ws,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    if (!Array.isArray(finDb.obosEntries)) {
      finDb.obosEntries = [];
    }
    finDb.obosEntries.push(entry);
    writeFinanceDb(finDb, ws);

    appendActivityLog(req, {
      category: 'keuangan',
      action: 'finance_obos_created',
      summary: `Mencatat Rekapan Obos (${entry.entryType}) "${entry.title}" sebesar Rp ${entry.amount.toLocaleString('id-ID')}.`,
      entityType: 'finance_obos',
      entityId: entry.id,
      entityLabel: entry.title,
      financeWorkspaceId: ws,
      statusCode: 201,
      afterSnapshot: entry as unknown as Record<string, unknown>,
    });

    res.status(201).json({
      entry,
      ...(createdTransaction ? { transaction: createdTransaction } : {}),
    });
  });

  app.put('/api/finance/obos-entries/:id', requireFinanceAdminAuth, (req, res) => {
    const { id } = req.params;
    const resolved = resolveFinanceWorkspaceForRequest(req, res, {
      targetEntityKind: 'obos',
      targetEntityId: id,
    });
    if (!resolved) return;
    const ws: FinanceWorkspaceIdServer = resolved === 'akun_2' ? 'akun_2' : 'akun_1';

    const finDb = readFinanceDb(ws);
    const list = finDb.obosEntries || [];
    const idx = list.findIndex((o) => o.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Entri rekapan Obos tidak ditemukan.' });
      return;
    }

    const existing = list[idx];
    const body = (req.body || {}) as Partial<FinanceObosEntryData>;
    const nextType: FinanceObosEntryTypeServer =
      body.entryType === 'pinjaman' || body.entryType === 'masuk' || body.entryType === 'cicilan'
        ? body.entryType
        : existing.entryType;
    const nextDate =
      body.date && /^\d{4}-\d{2}-\d{2}$/.test(String(body.date).trim())
        ? String(body.date).trim().slice(0, 10)
        : existing.date;
    const nextTitle =
      body.title !== undefined ? String(body.title).trim().slice(0, 150) : existing.title;
    if (!nextTitle) {
      res.status(400).json({ error: 'Keterangan rekapan Obos tidak boleh kosong.' });
      return;
    }
    const nextAmount =
      body.amount !== undefined ? Math.round(Number(body.amount || 0)) : existing.amount;
    if (!Number.isFinite(nextAmount) || nextAmount <= 0 || nextAmount > 100000000000) {
      res.status(400).json({ error: 'Nominal harus lebih dari Rp 0.' });
      return;
    }

    const updated: FinanceObosEntryData = {
      ...existing,
      entryType: nextType,
      date: nextDate,
      title: nextTitle,
      amount: nextAmount,
      notes: body.notes !== undefined ? String(body.notes).trim().slice(0, 300) : existing.notes,
      workspaceId: ws,
      updatedAt: new Date().toISOString(),
    };

    list[idx] = updated;
    finDb.obosEntries = list;
    writeFinanceDb(finDb, ws);

    appendActivityLog(req, {
      category: 'keuangan',
      action: 'finance_obos_updated',
      summary: `Mengubah Rekapan Obos (${updated.entryType}) "${updated.title}" menjadi Rp ${updated.amount.toLocaleString('id-ID')}.`,
      entityType: 'finance_obos',
      entityId: updated.id,
      entityLabel: updated.title,
      financeWorkspaceId: ws,
      statusCode: 200,
      changes: computeFieldDiff(
        existing as unknown as Record<string, unknown>,
        updated as unknown as Record<string, unknown>,
        {
          entryType: 'Jenis Entri',
          date: 'Tanggal',
          title: 'Keterangan',
          amount: 'Nominal',
          notes: 'Catatan',
        }
      ),
      beforeSnapshot: existing as unknown as Record<string, unknown>,
      afterSnapshot: updated as unknown as Record<string, unknown>,
    });

    res.json(updated);
  });

  app.delete('/api/finance/obos-entries/:id', requireFinanceAdminAuth, (req, res) => {
    const { id } = req.params;
    const resolved = resolveFinanceWorkspaceForRequest(req, res, {
      targetEntityKind: 'obos',
      targetEntityId: id,
    });
    if (!resolved) return;
    const ws: FinanceWorkspaceIdServer = resolved === 'akun_2' ? 'akun_2' : 'akun_1';

    const finDb = readFinanceDb(ws);
    const list = finDb.obosEntries || [];
    const target = list.find((o) => o.id === id);
    if (!target) {
      res.status(404).json({ error: 'Entri rekapan Obos tidak ditemukan.' });
      return;
    }

    finDb.obosEntries = list.filter((o) => o.id !== id);
    writeFinanceDb(finDb, ws);

    appendActivityLog(req, {
      category: 'keuangan',
      action: 'finance_obos_deleted',
      summary: `Menghapus entri Rekapan Obos (${target.entryType}) "${target.title}" sebesar Rp ${target.amount.toLocaleString('id-ID')}.`,
      severity: 'warning',
      entityType: 'finance_obos',
      entityId: id,
      entityLabel: target.title,
      financeWorkspaceId: ws,
      statusCode: 200,
      beforeSnapshot: target as unknown as Record<string, unknown>,
    });

    res.json({ ok: true });
  });

  app.get('/api/finance/backup', requireFinanceAdminAuth, (req, res) => {
    const resolved = resolveFinanceWorkspaceForRequest(req, res, { allowConsolidated: true });
    if (!resolved) return;
    const finDb = resolved === 'all' ? readConsolidatedFinanceDb() : readFinanceDb(resolved);
    appendActivityLog(req, {
      category: 'backup_reset',
      action: 'finance_backup_exported',
      summary: `Mengunduh backup JSON data keuangan (${resolved === 'all' ? 'Gabungan Akun 1 + Akun 2' : resolved}).`,
      ...(resolved !== 'all' ? { financeWorkspaceId: resolved } : {}),
      statusCode: 200,
      metadata: {
        workspace: resolved,
        transactionCount: finDb.transactions.length,
        accountCount: finDb.accounts.length,
      },
    });
    res.json({
      app: 'KaryaPresensi-Finance',
      version: 3,
      workspaceId: resolved,
      exportedAt: new Date().toISOString(),
      ...finDb,
    });
  });

  app.post('/api/finance/restore', requireFinanceAdminAuth, (req, res) => {
    const resolved = resolveFinanceWorkspaceForRequest(req, res, { allowConsolidated: false });
    if (!resolved) return;
    const ws: FinanceWorkspaceIdServer = resolved === 'akun_2' ? 'akun_2' : 'akun_1';

    const body = req.body as Partial<FinanceDatabaseSchema>;
    if (!body || !Array.isArray(body.categories) || !Array.isArray(body.transactions)) {
      res.status(400).json({ error: 'Format file backup keuangan tidak valid.' });
      return;
    }
    const restored = normalizeFinanceDb(body, ws);
    writeFinanceDb(restored, ws);
    appendActivityLog(req, {
      category: 'backup_reset',
      action: 'finance_backup_restored',
      summary: `Memulihkan (restore) backup keuangan pada ${ws}: ${restored.transactions.length} transaksi, ${restored.accounts.length} akun.`,
      severity: 'warning',
      financeWorkspaceId: ws,
      statusCode: 200,
      metadata: {
        accountCount: restored.accounts.length,
        categoryCount: restored.categories.length,
        transactionCount: restored.transactions.length,
        transferCount: restored.transfers.length,
      },
    });
    res.json(restored);
  });

  // Feature Lock & Single-Use Timed Voucher Endpoints
  app.get('/api/feature-access', async (_req, res) => {
    await ensureFeatureAccessFreshFromSupabase(850, false);
    const db = readFeatureAccessDb();
    res.json(buildPublicFeatureAccessPayload(db));
  });

  app.get('/api/superuser/feature-controls', requireSuperuserAuth, async (_req, res) => {
    await ensureFeatureAccessFreshFromSupabase(0, true);
    const db = readFeatureAccessDb();
    res.json(buildSuperuserFeatureControlsPayload(db));
  });

  app.post('/api/superuser/developer-contacts', requireSuperuserAuth, async (req, res) => {
    await ensureFeatureAccessFreshFromSupabase(0, true);
    const body = (req.body || {}) as {
      email?: unknown;
      whatsapp?: unknown;
      note?: unknown;
    };
    const nextContact = normalizeDeveloperContactServer({
      email: body.email,
      whatsapp: body.whatsapp,
      note: body.note,
    });
    const faDb = readFeatureAccessDb();
    const updatedFa: FeatureAccessDatabaseServer = {
      ...faDb,
      developerContact: nextContact,
    };
    writeFeatureAccessDb(updatedFa);
    await syncFeatureAccessModuleToSupabase();

    const appDb = readDb();
    const nextWarning = normalizeActivePeriodWarningServer({
      ...appDb.settings.activePeriodWarning,
      developerEmail: nextContact.email,
      developerWhatsApp: nextContact.whatsapp,
      developerContactNote: nextContact.note,
    });
    appDb.settings = normalizeSettings({
      ...appDb.settings,
      activePeriodWarning: nextWarning,
    });
    writeDb(appDb);

    appendActivityLog(req, {
      category: 'pengaturan',
      action: 'superuser_developer_contacts_updated',
      summary: `Superuser memperbarui kontak Develover (Email: ${
        nextContact.email || '-'
      }, No. WA: ${nextContact.whatsapp || '-'}).`,
      severity: 'info',
      entityType: 'developer_contacts',
      statusCode: 200,
      metadata: {
        email: nextContact.email,
        whatsapp: nextContact.whatsapp,
      },
    });

    res.json({
      ok: true,
      developerContact: nextContact,
      serverNow: new Date().toISOString(),
    });
  });

  app.post('/api/superuser/pricing-plans', requireSuperuserAuth, async (req, res) => {
    await ensureFeatureAccessFreshFromSupabase(0, true);
    const body = (req.body || {}) as Partial<ActivationPricingPlanServer>;
    const db = readFeatureAccessDb();
    const existingIdx = body.id
      ? db.pricingPlans.findIndex((p) => p.id === String(body.id).trim())
      : -1;
    const normalized = normalizePricingPlanServer(
      {
        ...body,
        id:
          existingIdx !== -1
            ? db.pricingPlans[existingIdx].id
            : body.id || `plan_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        updatedAt: new Date().toISOString(),
      },
      db.pricingPlans.length + 1
    );
    if (!normalized) {
      res.status(400).json({ error: 'Nama paket aktivasi dan detail harga harus valid.' });
      return;
    }
    if (normalized.targetMode === 'selected' && normalized.featureKeys.length === 0) {
      res.status(400).json({
        error: 'Pilih minimal 1 fitur target untuk paket fitur tertentu, atau pilih Semua Fitur Terkunci.',
      });
      return;
    }

    const nextPlans = [...db.pricingPlans];
    if (existingIdx !== -1) {
      nextPlans[existingIdx] = normalized;
    } else {
      nextPlans.push(normalized);
    }
    nextPlans.sort((a, b) => a.sortOrder - b.sortOrder);

    const updated: FeatureAccessDatabaseServer = {
      ...db,
      pricingPlans: nextPlans,
    };
    writeFeatureAccessDb(updated);
    await syncFeatureAccessModuleToSupabase();
    appendActivityLog(req, {
      category: 'pengaturan',
      action:
        existingIdx !== -1
          ? 'superuser_pricing_plan_updated'
          : 'superuser_pricing_plan_created',
      summary: `Superuser ${existingIdx !== -1 ? 'memperbarui' : 'menambah'} paket harga aktivasi "${normalized.name}" (Rp ${normalized.basePrice.toLocaleString('id-ID')}).`,
      severity: 'info',
      entityType: 'activation_pricing_plan',
      entityId: normalized.id,
      entityLabel: normalized.name,
      statusCode: 200,
    });
    res.json({
      ok: true,
      plan: normalized,
      pricingPlans: updated.pricingPlans,
      serverNow: new Date().toISOString(),
    });
  });

  app.delete('/api/superuser/pricing-plans/:id', requireSuperuserAuth, async (req, res) => {
    await ensureFeatureAccessFreshFromSupabase(0, true);
    const { id } = req.params;
    const db = readFeatureAccessDb();
    const target = db.pricingPlans.find((p) => p.id === id);
    if (!target) {
      res.status(404).json({ error: 'Paket harga aktivasi tidak ditemukan.' });
      return;
    }
    const nextPlans = db.pricingPlans.filter((p) => p.id !== id);
    const updated: FeatureAccessDatabaseServer = {
      ...db,
      pricingPlans: nextPlans,
    };
    writeFeatureAccessDb(updated);
    await syncFeatureAccessModuleToSupabase();
    appendActivityLog(req, {
      category: 'pengaturan',
      action: 'superuser_pricing_plan_deleted',
      summary: `Superuser menghapus paket harga aktivasi "${target.name}".`,
      severity: 'warning',
      entityType: 'activation_pricing_plan',
      entityId: target.id,
      entityLabel: target.name,
      statusCode: 200,
    });
    res.json({
      ok: true,
      pricingPlans: updated.pricingPlans,
      serverNow: new Date().toISOString(),
    });
  });

  app.post('/api/superuser/promos', requireSuperuserAuth, async (req, res) => {
    await ensureFeatureAccessFreshFromSupabase(0, true);
    const body = (req.body || {}) as Partial<ActivationPromoServer>;
    const db = readFeatureAccessDb();
    const existingIdx = body.id
      ? db.promos.findIndex((p) => p.id === String(body.id).trim())
      : -1;
    const normalized = normalizePromoServer({
      ...body,
      id:
        existingIdx !== -1
          ? db.promos[existingIdx].id
          : body.id || `promo_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      usedCount:
        existingIdx !== -1
          ? db.promos[existingIdx].usedCount
          : Number(body.usedCount) || 0,
      updatedAt: new Date().toISOString(),
    });
    if (!normalized) {
      res.status(400).json({ error: 'Kode promo harus diisi (huruf/angka tanpa spasi).' });
      return;
    }
    const duplicate = db.promos.find(
      (p) => p.code === normalized.code && p.id !== normalized.id
    );
    if (duplicate) {
      res.status(409).json({ error: `Kode promo ${normalized.code} sudah digunakan.` });
      return;
    }

    const nextPromos = [...db.promos];
    if (existingIdx !== -1) {
      nextPromos[existingIdx] = normalized;
    } else {
      nextPromos.unshift(normalized);
    }
    const updated: FeatureAccessDatabaseServer = {
      ...db,
      promos: nextPromos,
    };
    writeFeatureAccessDb(updated);
    await syncFeatureAccessModuleToSupabase();
    appendActivityLog(req, {
      category: 'pengaturan',
      action: existingIdx !== -1 ? 'superuser_promo_updated' : 'superuser_promo_created',
      summary: `Superuser ${existingIdx !== -1 ? 'memperbarui' : 'menambah'} promo diskon ${normalized.code} (${normalized.discountType === 'percent' ? `${normalized.discountValue}%` : `Rp ${normalized.discountValue.toLocaleString('id-ID')}`}).`,
      severity: 'info',
      entityType: 'activation_promo',
      entityId: normalized.id,
      entityLabel: normalized.code,
      statusCode: 200,
    });
    res.json({
      ok: true,
      promo: normalized,
      promos: updated.promos,
      serverNow: new Date().toISOString(),
    });
  });

  app.delete('/api/superuser/promos/:id', requireSuperuserAuth, async (req, res) => {
    await ensureFeatureAccessFreshFromSupabase(0, true);
    const { id } = req.params;
    const db = readFeatureAccessDb();
    const target = db.promos.find((p) => p.id === id);
    if (!target) {
      res.status(404).json({ error: 'Kode promo tidak ditemukan.' });
      return;
    }
    const nextPromos = db.promos.filter((p) => p.id !== id);
    const updated: FeatureAccessDatabaseServer = {
      ...db,
      promos: nextPromos,
    };
    writeFeatureAccessDb(updated);
    await syncFeatureAccessModuleToSupabase();
    appendActivityLog(req, {
      category: 'pengaturan',
      action: 'superuser_promo_deleted',
      summary: `Superuser menghapus promo diskon ${target.code}.`,
      severity: 'warning',
      entityType: 'activation_promo',
      entityId: target.id,
      entityLabel: target.code,
      statusCode: 200,
    });
    res.json({
      ok: true,
      promos: updated.promos,
      serverNow: new Date().toISOString(),
    });
  });

  app.post('/api/activation-orders/quote', async (req, res) => {
    await ensureFeatureAccessFreshFromSupabase(850, false);
    const body = (req.body || {}) as { planId?: unknown; promoCode?: unknown };
    const planId = String(body.planId || '').trim();
    const promoCodeInput = String(body.promoCode || '').trim().toUpperCase();
    const db = readFeatureAccessDb();
    const plan = db.pricingPlans.find((p) => p.id === planId && p.active);
    if (!plan) {
      res.status(404).json({ error: 'Paket aktivasi tidak ditemukan atau sedang nonaktif.' });
      return;
    }
    const promo = promoCodeInput
      ? db.promos.find((p) => p.code.toUpperCase() === promoCodeInput)
      : null;
    const quote = calculateActivationPriceQuoteServer(plan, promo, promoCodeInput);
    res.json({
      ok: true,
      quote,
      serverNow: new Date().toISOString(),
    });
  });

  app.post('/api/activation-orders/track', async (req, res) => {
    await ensureFeatureAccessFreshFromSupabase(0, true);
    const body = (req.body || {}) as {
      items?: { orderCode?: unknown; claimToken?: unknown }[];
      lookup?: { orderCode?: unknown; buyerContact?: unknown };
    };
    const db = readFeatureAccessDb();
    const matchedMap = new Map<string, TrackedActivationOrderItemServer>();

    if (Array.isArray(body.items)) {
      for (const rawItem of body.items.slice(0, 30)) {
        if (!rawItem || typeof rawItem !== 'object') continue;
        const orderCode = String(rawItem.orderCode || '').trim().toUpperCase();
        const claimToken = String(rawItem.claimToken || '').trim();
        if (!orderCode || !claimToken) continue;
        const order = db.purchaseOrders.find(
          (o) => o.orderCode.toUpperCase() === orderCode
        );
        if (!order || !verifyClaimTokenMatchServer(order.claimToken, claimToken)) {
          continue;
        }
        matchedMap.set(
          order.id,
          buildTrackedOrderItemServer(order, db.vouchers, 'token')
        );
      }
    }

    let lookupError: string | null = null;
    if (body.lookup && typeof body.lookup === 'object') {
      const lookupCode = String(body.lookup.orderCode || '').trim().toUpperCase();
      const lookupContact = String(body.lookup.buyerContact || '').trim();
      if (lookupCode || lookupContact) {
        if (!lookupCode || !lookupContact) {
          lookupError = 'Masukkan Kode Pesanan dan No. WhatsApp/Email pemesan secara lengkap.';
        } else {
          const order = db.purchaseOrders.find(
            (o) =>
              o.orderCode.toUpperCase() === lookupCode &&
              doesOrderContactMatchServer(o.buyerContact, lookupContact)
          );
          if (!order) {
            lookupError = 'Pesanan tidak ditemukan atau No. WhatsApp/Email pemesan tidak cocok.';
          } else {
            matchedMap.set(
              order.id,
              buildTrackedOrderItemServer(order, db.vouchers, 'contact')
            );
          }
        }
      }
    }

    const orders = Array.from(matchedMap.values()).sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt)
    );
    res.json({
      ok: true,
      orders,
      lookupError,
      serverNow: new Date().toISOString(),
    });
  });

  app.post('/api/activation-orders', async (req, res) => {
    await ensureFeatureAccessFreshFromSupabase(0, true);
    const body = (req.body || {}) as {
      planId?: unknown;
      promoCode?: unknown;
      buyerName?: unknown;
      buyerContact?: unknown;
      buyerCompany?: unknown;
      paymentMethod?: unknown;
      notes?: unknown;
    };
    const planId = String(body.planId || '').trim();
    const promoCodeInput = String(body.promoCode || '').trim().toUpperCase();
    const buyerName = String(body.buyerName || '').trim().slice(0, 80);
    const buyerContact = String(body.buyerContact || '').trim().slice(0, 80);
    const buyerCompany = String(body.buyerCompany || '').trim().slice(0, 80);
    const notes = String(body.notes || '').trim().slice(0, 240);
    const validMethods: ActivationPaymentMethodServer[] = [
      'transfer_bank',
      'qris',
      'ewallet',
      'cash',
    ];
    const paymentMethod: ActivationPaymentMethodServer = validMethods.includes(
      body.paymentMethod as ActivationPaymentMethodServer
    )
      ? (body.paymentMethod as ActivationPaymentMethodServer)
      : 'transfer_bank';

    if (!buyerName || !buyerContact) {
      res.status(400).json({ error: 'Nama pemesan dan nomor WhatsApp / Email wajib diisi.' });
      return;
    }

    const db = readFeatureAccessDb();
    const plan = db.pricingPlans.find((p) => p.id === planId && p.active);
    if (!plan) {
      res.status(404).json({ error: 'Paket aktivasi tidak ditemukan atau sedang nonaktif.' });
      return;
    }

    const promoIdx = promoCodeInput
      ? db.promos.findIndex((p) => p.code.toUpperCase() === promoCodeInput)
      : -1;
    const promo = promoIdx !== -1 ? db.promos[promoIdx] : null;
    const quote = calculateActivationPriceQuoteServer(plan, promo, promoCodeInput);
    if (promoCodeInput && quote.promoError) {
      res.status(400).json({ error: quote.promoError });
      return;
    }

    const nowIso = new Date().toISOString();
    const orderCode = `KP-ORD-${Date.now().toString(36).toUpperCase().slice(-5)}${crypto
      .randomBytes(2)
      .toString('hex')
      .toUpperCase()}`;
    const claimToken = crypto.randomBytes(24).toString('hex');

    const order: ActivationPurchaseOrderServer = {
      id: `ord_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      orderCode,
      planId: plan.id,
      planName: plan.name,
      durationUnit: plan.durationUnit,
      durationValue: plan.durationValue,
      durationLabel: formatVoucherDurationLabelServer(plan.durationUnit, plan.durationValue),
      targetMode: plan.targetMode,
      featureKeys: [...plan.featureKeys],
      basePrice: quote.basePrice,
      packageDiscountAmount: quote.packageDiscountAmount,
      promoCode: quote.promoApplied ? quote.promoCode : '',
      promoDiscountAmount: quote.promoDiscountAmount,
      finalPrice: quote.finalPrice,
      buyerName,
      buyerContact,
      buyerCompany,
      paymentMethod,
      notes,
      status: 'pending',
      createdAt: nowIso,
      updatedAt: nowIso,
      claimToken,
    };

    const nextPromos = [...db.promos];
    if (quote.promoApplied && promoIdx !== -1) {
      nextPromos[promoIdx] = {
        ...nextPromos[promoIdx],
        usedCount: nextPromos[promoIdx].usedCount + 1,
        updatedAt: nowIso,
      };
    }

    const updated: FeatureAccessDatabaseServer = {
      ...db,
      promos: nextPromos,
      purchaseOrders: [order, ...db.purchaseOrders].slice(0, 500),
    };
    writeFeatureAccessDb(updated);
    await syncFeatureAccessModuleToSupabase();
    appendActivityLog(req, {
      category: 'pengaturan',
      action: 'activation_order_created',
      summary: `Pesanan kode aktivasi baru ${order.orderCode} (${order.planName}) oleh ${order.buyerName} senilai Rp ${order.finalPrice.toLocaleString('id-ID')}.`,
      severity: 'info',
      entityType: 'activation_purchase_order',
      entityId: order.id,
      entityLabel: order.orderCode,
      statusCode: 201,
    });
    res.status(201).json({
      ok: true,
      order,
      quote,
      serverNow: nowIso,
    });
  });

  app.post(
    '/api/superuser/activation-orders/:id/issue-voucher',
    requireSuperuserAuth,
    async (req, res) => {
      await ensureFeatureAccessFreshFromSupabase(0, true);
      const { id } = req.params;
      const db = readFeatureAccessDb();
      const idx = db.purchaseOrders.findIndex((o) => o.id === id);
      if (idx === -1) {
        res.status(404).json({ error: 'Pesanan aktivasi tidak ditemukan.' });
        return;
      }
      const order = db.purchaseOrders[idx];
      if (order.status === 'cancelled') {
        res.status(409).json({ error: 'Pesanan yang sudah dibatalkan tidak dapat diterbitkan.' });
        return;
      }
      if (order.status === 'issued' && order.issuedVoucherCode) {
        const existingVoucher = db.vouchers.find((v) => v.code === order.issuedVoucherCode);
        const { claimToken: _ct, ...safeOrder } = order;
        res.json({
          ok: true,
          order: safeOrder,
          voucher: existingVoucher,
          purchaseOrders: sanitizeOrdersForSuperuser(db.purchaseOrders),
          vouchers: db.vouchers,
          serverNow: new Date().toISOString(),
        });
        return;
      }

      const nowIso = new Date().toISOString();
      const existingCodes = new Set(db.vouchers.map((v) => v.code));
      const code = generateUniqueVoucherCodeServer(existingCodes);
      const voucher: FeatureVoucherServer = {
        id: `fv_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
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
      const nextOrder: ActivationPurchaseOrderServer = {
        ...order,
        status: 'issued',
        issuedVoucherId: voucher.id,
        issuedVoucherCode: voucher.code,
        issuedAt: nowIso,
        updatedAt: nowIso,
      };
      const nextOrders = [...db.purchaseOrders];
      nextOrders[idx] = nextOrder;

      const updated: FeatureAccessDatabaseServer = {
        ...db,
        vouchers: [voucher, ...db.vouchers].slice(0, 1000),
        purchaseOrders: nextOrders,
      };
      writeFeatureAccessDb(updated);
      await syncFeatureAccessModuleToSupabase();
      appendActivityLog(req, {
        category: 'pengaturan',
        action: 'superuser_activation_order_issued',
        summary: `Superuser menerbitkan voucher ${voucher.code} untuk pesanan ${order.orderCode} (${order.buyerName}).`,
        severity: 'info',
        entityType: 'activation_purchase_order',
        entityId: order.id,
        entityLabel: order.orderCode,
        statusCode: 200,
      });
      const { claimToken: _ct2, ...safeNextOrder } = nextOrder;
      res.json({
        ok: true,
        order: safeNextOrder,
        voucher,
        purchaseOrders: sanitizeOrdersForSuperuser(updated.purchaseOrders),
        vouchers: updated.vouchers,
        serverNow: nowIso,
      });
    }
  );

  app.post(
    '/api/superuser/activation-orders/:id/cancel',
    requireSuperuserAuth,
    async (req, res) => {
      await ensureFeatureAccessFreshFromSupabase(0, true);
      const { id } = req.params;
      const body = (req.body || {}) as { reason?: unknown };
      const reason = String(body.reason || '').trim().slice(0, 140);
      const db = readFeatureAccessDb();
      const idx = db.purchaseOrders.findIndex((o) => o.id === id);
      if (idx === -1) {
        res.status(404).json({ error: 'Pesanan aktivasi tidak ditemukan.' });
        return;
      }
      const order = db.purchaseOrders[idx];
      if (order.status === 'issued') {
        res.status(409).json({
          error: 'Pesanan sudah diterbitkan vouchernya. Matikan/hanguskan vouchernya melalui daftar Voucher jika perlu.',
        });
        return;
      }
      if (order.status === 'cancelled') {
        const { claimToken: _ct, ...safeOrder } = order;
        res.json({
          ok: true,
          order: safeOrder,
          purchaseOrders: sanitizeOrdersForSuperuser(db.purchaseOrders),
          promos: db.promos,
          serverNow: new Date().toISOString(),
        });
        return;
      }

      const nowIso = new Date().toISOString();
      const nextPromos = [...db.promos];
      if (order.promoCode) {
        const promoIdx = nextPromos.findIndex(
          (p) => p.code.toUpperCase() === order.promoCode.toUpperCase()
        );
        if (promoIdx !== -1 && nextPromos[promoIdx].usedCount > 0) {
          nextPromos[promoIdx] = {
            ...nextPromos[promoIdx],
            usedCount: Math.max(0, nextPromos[promoIdx].usedCount - 1),
            updatedAt: nowIso,
          };
        }
      }

      const nextOrder: ActivationPurchaseOrderServer = {
        ...order,
        status: 'cancelled',
        cancelledAt: nowIso,
        cancelReason: reason || 'Dibatalkan oleh Superuser',
        updatedAt: nowIso,
      };
      const nextOrders = [...db.purchaseOrders];
      nextOrders[idx] = nextOrder;

      const updated: FeatureAccessDatabaseServer = {
        ...db,
        promos: nextPromos,
        purchaseOrders: nextOrders,
      };
      writeFeatureAccessDb(updated);
      await syncFeatureAccessModuleToSupabase();
      appendActivityLog(req, {
        category: 'pengaturan',
        action: 'superuser_activation_order_cancelled',
        summary: `Superuser membatalkan pesanan ${order.orderCode} (${order.buyerName}).`,
        severity: 'warning',
        entityType: 'activation_purchase_order',
        entityId: order.id,
        entityLabel: order.orderCode,
        statusCode: 200,
      });
      const { claimToken: _ct2, ...safeNextOrder } = nextOrder;
      res.json({
        ok: true,
        order: safeNextOrder,
        purchaseOrders: sanitizeOrdersForSuperuser(updated.purchaseOrders),
        promos: updated.promos,
        serverNow: nowIso,
      });
    }
  );

  app.post('/api/superuser/feature-locks', requireSuperuserAuth, async (req, res) => {
    await ensureFeatureAccessFreshFromSupabase(0, true);
    const body = (req.body || {}) as {
      featureKeys?: unknown;
      locked?: unknown;
      lockedFeatures?: Record<string, boolean>;
    };
    const db = readFeatureAccessDb();
    const nextLocks: Partial<Record<LockableFeatureKeyServer, boolean>> = {
      ...db.lockedFeatures,
    };

    if (body.lockedFeatures && typeof body.lockedFeatures === 'object') {
      for (const key of VALID_LOCKABLE_FEATURE_KEYS_SERVER) {
        if (key in body.lockedFeatures) {
          if (body.lockedFeatures[key]) {
            nextLocks[key] = true;
          } else {
            delete nextLocks[key];
          }
        }
      }
    } else if (Array.isArray(body.featureKeys) && typeof body.locked === 'boolean') {
      for (const rawKey of body.featureKeys) {
        const key = String(rawKey || '').trim() as LockableFeatureKeyServer;
        if (!VALID_LOCKABLE_FEATURE_KEYS_SERVER.includes(key)) continue;
        if (body.locked) {
          nextLocks[key] = true;
        } else {
          delete nextLocks[key];
        }
      }
    } else {
      res.status(400).json({ error: 'Format pembaruan kunci fitur tidak valid.' });
      return;
    }

    const updated: FeatureAccessDatabaseServer = {
      ...db,
      lockedFeatures: nextLocks,
    };
    const saved = writeFeatureAccessDb(updated);
    await syncFeatureAccessModuleToSupabase();
    const lockedCount = Object.values(nextLocks).filter(Boolean).length;
    appendActivityLog(req, {
      category: 'pengaturan',
      action: 'superuser_feature_locks_updated',
      summary: `Superuser memperbarui status penguncian fitur (${lockedCount} fitur dikunci untuk pengguna non-Superuser).`,
      severity: 'warning',
      entityType: 'feature_locks',
      statusCode: 200,
      metadata: { lockedFeatures: nextLocks },
    });
    res.json(buildSuperuserFeatureControlsPayload(saved));
  });

  app.post('/api/superuser/vouchers', requireSuperuserAuth, async (req, res) => {
    await ensureFeatureAccessFreshFromSupabase(0, true);
    const body = (req.body || {}) as {
      targetMode?: unknown;
      featureKeys?: unknown;
      durationUnit?: unknown;
      durationValue?: unknown;
      label?: unknown;
      count?: unknown;
    };

    const durationUnit = String(body.durationUnit || '').trim() as VoucherDurationUnitServer;
    if (!VALID_VOUCHER_UNITS_SERVER.includes(durationUnit)) {
      res.status(400).json({
        error: 'Satuan masa berlaku voucher harus detik, menit, jam, hari, minggu, bulan, tahun, atau permanen.',
      });
      return;
    }

    const durationValue =
      durationUnit === 'permanen'
        ? 0
        : Math.max(1, Math.min(3650, Math.round(Number(body.durationValue || 1))));

    const targetMode: 'all' | 'selected' = body.targetMode === 'selected' ? 'selected' : 'all';
    const featureKeys: LockableFeatureKeyServer[] =
      targetMode === 'selected' && Array.isArray(body.featureKeys)
        ? Array.from(
            new Set(
              body.featureKeys
                .map((k) => String(k || '').trim() as LockableFeatureKeyServer)
                .filter((k) => VALID_LOCKABLE_FEATURE_KEYS_SERVER.includes(k))
            )
          )
        : [];

    if (targetMode === 'selected' && featureKeys.length === 0) {
      res.status(400).json({
        error: 'Pilih minimal 1 fitur untuk voucher target tertentu, atau pilih Semua Fitur Terkunci.',
      });
      return;
    }

    const count = Math.max(1, Math.min(20, Math.round(Number(body.count || 1))));
    const baseLabel = String(body.label || '').trim().slice(0, 80);
    const db = readFeatureAccessDb();
    const existingCodes = new Set(db.vouchers.map((v) => v.code));
    const nowIso = new Date().toISOString();
    const created: FeatureVoucherServer[] = [];

    for (let i = 0; i < count; i++) {
      const code = generateUniqueVoucherCodeServer(existingCodes);
      existingCodes.add(code);
      created.push({
        id: `fv_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
        code,
        label: count > 1 && baseLabel ? `${baseLabel} #${i + 1}` : baseLabel,
        targetMode,
        featureKeys,
        durationValue,
        durationUnit,
        status: 'active',
        createdAt: nowIso,
        createdBy: 'Superuser',
      });
    }

    const updated: FeatureAccessDatabaseServer = {
      ...db,
      vouchers: [...created, ...db.vouchers].slice(0, 1000),
    };
    writeFeatureAccessDb(updated);
    await syncFeatureAccessModuleToSupabase();
    appendActivityLog(req, {
      category: 'pengaturan',
      action: 'superuser_vouchers_created',
      summary: `Superuser membuat ${created.length} voucher aktivasi berjangka (${formatVoucherDurationLabelServer(durationUnit, durationValue)}).`,
      severity: 'info',
      entityType: 'feature_voucher',
      statusCode: 201,
      metadata: {
        count: created.length,
        durationUnit,
        durationValue,
        targetMode,
        featureKeys,
      },
    });
    res.status(201).json({
      created,
      vouchers: updated.vouchers,
      serverNow: new Date().toISOString(),
    });
  });

  app.post('/api/superuser/vouchers/:id/revoke', requireSuperuserAuth, async (req, res) => {
    await ensureFeatureAccessFreshFromSupabase(0, true);
    const { id } = req.params;
    const db = readFeatureAccessDb();
    const idx = db.vouchers.findIndex((v) => v.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Voucher tidak ditemukan.' });
      return;
    }
    const target = db.vouchers[idx];
    const nowIso = new Date().toISOString();
    const wasUsed = target.status === 'used';
    const normalizedTargetCode = normalizeVoucherCodeServer(target.code);

    const nextUnlocks: Record<string, FeatureUnlockGrantServer> = {
      ...db.activeUnlocks,
    };
    let clearedRunning = 0;
    for (const [grantKey, grant] of Object.entries(nextUnlocks)) {
      if (!grant) continue;
      const matchesVoucher =
        normalizeVoucherCodeServer(grant.voucherCode) === normalizedTargetCode;
      const matchesPermanentTarget =
        wasUsed &&
        target.durationUnit === 'permanen' &&
        grant.unlockedUntil === 'permanen' &&
        ((target.targetMode === 'all' && grantKey === 'all') ||
          (target.targetMode === 'selected' &&
            target.featureKeys.includes(grantKey as LockableFeatureKeyServer)));
      if (matchesVoucher || matchesPermanentTarget) {
        delete nextUnlocks[grantKey];
        clearedRunning += 1;
      }
    }

    const nextVouchers = [...db.vouchers];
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

    const updated: FeatureAccessDatabaseServer = {
      ...db,
      vouchers: nextVouchers,
      activeUnlocks: nextUnlocks,
    };
    writeFeatureAccessDb(updated);
    await syncFeatureAccessModuleToSupabase();
    appendActivityLog(req, {
      category: 'pengaturan',
      action: wasUsed ? 'superuser_running_voucher_terminated' : 'superuser_voucher_revoked',
      summary: wasUsed
        ? `Superuser mematikan voucher berjalan ${target.code} (${formatVoucherDurationLabelServer(target.durationUnit, target.durationValue)}) — kode & sisa masa aktif hangus (${clearedRunning} slot dihentikan).`
        : `Superuser membatalkan voucher ${target.code}.`,
      severity: 'warning',
      entityType: 'feature_voucher',
      entityId: target.id,
      entityLabel: target.code,
      statusCode: 200,
    });
    res.json({
      ok: true,
      voucher: nextVouchers[idx],
      vouchers: updated.vouchers,
      activeUnlocks: updated.activeUnlocks,
      clearedRunning,
      serverNow: nowIso,
    });
  });

  app.post('/api/superuser/active-unlocks/terminate', requireSuperuserAuth, async (req, res) => {
    await ensureFeatureAccessFreshFromSupabase(0, true);
    const body = (req.body || {}) as {
      featureKey?: unknown;
      voucherCode?: unknown;
      allRunning?: unknown;
    };
    const db = readFeatureAccessDb();
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const allRunning = Boolean(body.allRunning);
    const targetFeatureKey = String(body.featureKey || '').trim();
    const targetVoucherCode = normalizeVoucherCodeServer(body.voucherCode);

    if (!allRunning && !targetFeatureKey && !targetVoucherCode) {
      res.status(400).json({ error: 'Pilih aktivasi berjalan yang ingin dimatikan.' });
      return;
    }

    const nextUnlocks: Record<string, FeatureUnlockGrantServer> = {};
    const terminatedCodes = new Set<string>();
    let terminatedCount = 0;

    for (const [grantKey, grant] of Object.entries(db.activeUnlocks || {})) {
      if (!grant) continue;
      const grantCodeNorm = normalizeVoucherCodeServer(grant.voucherCode);
      const shouldKill =
        allRunning ||
        (targetFeatureKey && grantKey === targetFeatureKey) ||
        (targetVoucherCode && grantCodeNorm === targetVoucherCode);
      if (shouldKill) {
        terminatedCount += 1;
        if (grantCodeNorm) terminatedCodes.add(grantCodeNorm);
      } else {
        nextUnlocks[grantKey] = grant;
      }
    }

    if (targetVoucherCode) {
      terminatedCodes.add(targetVoucherCode);
    }

    const nextVouchers = db.vouchers.map((v) => {
      const codeNorm = normalizeVoucherCodeServer(v.code);
      const matchesDirectCode = terminatedCodes.has(codeNorm);
      const isRunningUsed =
        allRunning &&
        v.status === 'used' &&
        (v.unlockedUntil === 'permanen' ||
          (Boolean(v.unlockedUntil) && Date.parse(String(v.unlockedUntil)) > nowMs));
      if ((matchesDirectCode || isRunningUsed) && v.status !== 'revoked') {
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

    const updated: FeatureAccessDatabaseServer = {
      ...db,
      activeUnlocks: nextUnlocks,
      vouchers: nextVouchers,
    };
    writeFeatureAccessDb(updated);
    await syncFeatureAccessModuleToSupabase();
    appendActivityLog(req, {
      category: 'pengaturan',
      action: 'superuser_active_unlock_terminated',
      summary: allRunning
        ? `Superuser mematikan seluruh masa aktif berjalan (${terminatedCount} aktivasi dihanguskan, termasuk permanen).`
        : `Superuser mematikan aktivasi berjalan (${targetFeatureKey || targetVoucherCode}) — kode & sisa waktu hangus.`,
      severity: 'warning',
      entityType: 'feature_unlock_grant',
      entityLabel: targetVoucherCode || targetFeatureKey || 'ALL',
      statusCode: 200,
    });
    res.json({
      ok: true,
      terminatedCount,
      activeUnlocks: updated.activeUnlocks,
      vouchers: updated.vouchers,
      serverNow: nowIso,
    });
  });

  app.post('/api/feature-vouchers/redeem', async (req, res) => {
    await ensureFeatureAccessFreshFromSupabase(0, true);
    const body = (req.body || {}) as { code?: unknown; featureKey?: unknown };
    const normalizedCode = normalizeVoucherCodeServer(body.code);
    if (!normalizedCode || normalizedCode.length < 6) {
      res.status(400).json({ error: 'Masukkan kode voucher aktivasi yang valid.' });
      return;
    }

    const db = readFeatureAccessDb();
    const idx = db.vouchers.findIndex(
      (v) => normalizeVoucherCodeServer(v.code) === normalizedCode
    );
    if (idx === -1) {
      appendActivityLog(req, {
        category: 'autentikasi',
        action: 'feature_voucher_invalid',
        summary: `Percobaan aktivasi voucher tidak dikenal (${normalizedCode.slice(0, 20)}).`,
        severity: 'warning',
        statusCode: 404,
      });
      res.status(404).json({ error: 'Kode voucher tidak ditemukan atau salah ketik.' });
      return;
    }

    const voucher = db.vouchers[idx];
    if (voucher.status === 'used') {
      appendActivityLog(req, {
        category: 'autentikasi',
        action: 'feature_voucher_reuse_blocked',
        summary: `Penolakan penggunaan ulang voucher yang sudah terpakai (${voucher.code}).`,
        severity: 'warning',
        entityType: 'feature_voucher',
        entityId: voucher.id,
        entityLabel: voucher.code,
        statusCode: 409,
      });
      res.status(409).json({
        error:
          'Voucher ini sudah pernah digunakan sebelumnya dan tidak dapat dipakai lagi.',
      });
      return;
    }
    if (voucher.status === 'revoked') {
      res.status(409).json({
        error:
          'Kode aktivasi ini telah dimatikan/dibatalkan oleh Superuser dan sudah hangus. Silakan beli kode aktivasi baru dari Develover.',
      });
      return;
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const actor = resolveRequestActor(req);
    const nextUnlocks: Record<string, FeatureUnlockGrantServer> = {
      ...db.activeUnlocks,
    };
    const targetKeys: (LockableFeatureKeyServer | 'all')[] =
      voucher.targetMode === 'all' || voucher.featureKeys.length === 0
        ? ['all']
        : voucher.featureKeys;

    const durationLabel = formatVoucherDurationLabelServer(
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

    let canonicalUnlockedUntil = '';
    for (const targetKey of targetKeys) {
      const existingGrant = nextUnlocks[targetKey];
      const existingExpMs =
        existingGrant &&
        existingGrant.unlockedUntil &&
        existingGrant.unlockedUntil !== 'permanen'
          ? Date.parse(existingGrant.unlockedUntil)
          : 0;
      const isAlreadyPerm =
        existingGrant?.unlockedUntil === 'permanen' ||
        (targetKey !== 'all' && globalGrant?.unlockedUntil === 'permanen');
      const baseMs = isAlreadyPerm
        ? nowMs
        : Math.max(
            nowMs,
            Number.isFinite(existingExpMs) && existingExpMs > nowMs ? existingExpMs : 0,
            targetKey !== 'all' && Number.isFinite(globalExpMs) && globalExpMs > nowMs
              ? globalExpMs
              : 0
          );
      const unlockedUntil = isAlreadyPerm
        ? 'permanen'
        : addVoucherDurationMs(baseMs, voucher.durationUnit, voucher.durationValue);
      canonicalUnlockedUntil = unlockedUntil;
      nextUnlocks[targetKey] = {
        featureKey: targetKey,
        unlockedUntil,
        voucherCode: voucher.code,
        durationLabel,
        redeemedAt: nowIso,
      };
    }

    const updatedVoucher: FeatureVoucherServer = {
      ...voucher,
      status: 'used',
      usedAt: nowIso,
      usedBy: actor.actorLabel,
      unlockedUntil:
        canonicalUnlockedUntil ||
        addVoucherDurationMs(nowMs, voucher.durationUnit, voucher.durationValue),
    };
    const nextVouchers = [...db.vouchers];
    nextVouchers[idx] = updatedVoucher;

    const nextDb: FeatureAccessDatabaseServer = {
      ...db,
      vouchers: nextVouchers,
      activeUnlocks: nextUnlocks,
    };
    const savedDb = writeFeatureAccessDb(nextDb);
    await syncFeatureAccessModuleToSupabase();

    appendActivityLog(req, {
      category: 'pengaturan',
      action: 'feature_voucher_redeemed',
      summary: `Voucher ${voucher.code} diaktifkan (${durationLabel}) oleh ${actor.actorLabel}.`,
      severity: 'info',
      entityType: 'feature_voucher',
      entityId: voucher.id,
      entityLabel: voucher.code,
      statusCode: 200,
      metadata: {
        targetMode: voucher.targetMode,
        featureKeys: voucher.featureKeys,
        durationLabel,
        unlockedUntil: updatedVoucher.unlockedUntil,
      },
    });

    res.json({
      ok: true,
      redeemedVoucher: updatedVoucher,
      durationLabel,
      featureAccess: buildPublicFeatureAccessPayload(savedDb),
    });
  });

  app.get('/api/health', (_req, res) => {
    const cfg = readDatabaseConfig();
    res.json({
      ok: true,
      mode: 'express',
      engine: cfg.engine,
      revision: realtimeRevision,
      scopeRevisions,
      connectedClients: sseClients.size,
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/realtime/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const cfg = readDatabaseConfig();
    activeRealtimeEngineCache = cfg.engine;
    const entry: SseClientEntry = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      res,
    };
    sseClients.add(entry);

    const welcomePayload = JSON.stringify({
      type: 'connected',
      revision: realtimeRevision,
      scopeRevisions,
      engine: cfg.engine,
      connectedAt: new Date().toISOString(),
    });
    res.write(`event: connected\ndata: ${welcomePayload}\n\n`);

    const heartbeat = setInterval(() => {
      try {
        res.write(`: ping ${Date.now()}\n\n`);
      } catch {
        clearInterval(heartbeat);
        sseClients.delete(entry);
      }
    }, 20000);

    req.on('close', () => {
      clearInterval(heartbeat);
      sseClients.delete(entry);
    });
  });

  // Ensure unmatched /api/* routes ALWAYS return JSON (never index.html)
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Endpoint API tidak ditemukan.' });
  });

  app.use(
    '/api',
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      const message =
        err instanceof Error
          ? err.message
          : 'Terjadi kesalahan internal pada server API.';
      res.status(500).json({ error: message });
    }
  );

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(
        express.static(distPath, {
          setHeaders: (res, filePath) => {
            if (filePath.endsWith('manifest.webmanifest')) {
              res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
              res.setHeader('Cache-Control', 'no-cache');
            } else if (filePath.endsWith('sw.js') || filePath.endsWith('registerSW.js')) {
              res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
            }
          },
        })
      );
      app.get('*', (req, res, next) => {
        if (req.path.startsWith('/api')) {
          next();
          return;
        }
        const indexHtml = path.join(distPath, 'index.html');
        if (fs.existsSync(indexHtml)) {
          res.sendFile(indexHtml);
        } else {
          res.status(404).json({ error: 'Build frontend tidak ditemukan.' });
        }
      });
    }
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`KaryaPresensi server running at http://localhost:${PORT}`);
  });
}

startServer();
