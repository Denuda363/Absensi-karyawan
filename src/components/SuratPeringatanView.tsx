import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Building2,
  Check,
  Download,
  Edit3,
  FilePlus2,
  FileText,
  FileWarning,
  Loader2,
  Lock,
  Plus,
  Printer,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  AppSettings,
  AttendanceRecord,
  calculateEarlyLeaveMinutes,
  calculateLatenessMinutes,
  Employee,
  FeatureAccessSnapshot,
  getTodayDateStr,
  isSubFeatureLocked,
  LockableFeatureKey,
  resolveAttendanceShift,
  WARNING_VIOLATION_PRESETS,
  WarningLetter,
  WarningLetterLevel,
} from '../types';
import {
  createWarningLetter,
  deleteWarningLetter,
  updateWarningLetter,
} from '../services/attendanceService';
import { exportWarningLetterToPdf } from '../utils/pdfWarningLetterExport';
import { ReadOnlyModeBanner } from './ReadOnlyModeBanner';
import { SearchableEmployeeSelect } from './SearchableEmployeeSelect';
import { recordExportPrintActivity } from '../services/activityLogService';

interface SuratPeringatanViewProps {
  employees: Employee[];
  attendanceRecords: AttendanceRecord[];
  warningLetters: WarningLetter[];
  settings: AppSettings;
  loading: boolean;
  onRefresh: (options?: { silent?: boolean }) => Promise<void> | void;
  isAttendanceAdmin: boolean;
  onRequestAttendanceAdmin: () => void;
  featureAccess?: FeatureAccessSnapshot | null;
  isSuperuser?: boolean;
  nowTick?: number;
  onRequestFeatureUnlock?: (key: LockableFeatureKey) => void;
}

interface KopDefaults {
  companyHeaderName: string;
  companyHeaderAddress: string;
  companyHeaderLicense: string;
  city: string;
  issuerName: string;
  showLogo: boolean;
}

const KOP_DEFAULTS_LS_KEY = 'kp_sp_kop_defaults_v1';
const PAPER_CONFIG_LS_KEY = 'kp_sp_paper_config_v1';

type SpPaperPreset = 'A4' | 'F4' | 'Letter' | 'Legal' | 'A5' | 'Custom';

interface SpPaperPresetMeta {
  id: SpPaperPreset;
  label: string;
  shortLabel: string;
  widthMm: number;
  heightMm: number;
}

const SP_PAPER_PRESETS: SpPaperPresetMeta[] = [
  { id: 'A4', label: 'A4 (210 × 297 mm)', shortLabel: 'A4', widthMm: 210, heightMm: 297 },
  { id: 'F4', label: 'F4 / Folio (215 × 330 mm)', shortLabel: 'F4', widthMm: 215, heightMm: 330 },
  { id: 'Letter', label: 'Letter / Kwarto (215,9 × 279,4 mm)', shortLabel: 'Letter', widthMm: 215.9, heightMm: 279.4 },
  { id: 'Legal', label: 'Legal (215,9 × 355,6 mm)', shortLabel: 'Legal', widthMm: 215.9, heightMm: 355.6 },
  { id: 'A5', label: 'A5 (148 × 210 mm)', shortLabel: 'A5', widthMm: 148, heightMm: 210 },
  { id: 'Custom', label: 'Ukuran Lainnya / Kustom (mm)', shortLabel: 'Kustom', widthMm: 210, heightMm: 297 },
];

interface SavedPaperConfig {
  preset: SpPaperPreset;
  customWidthMm: number;
  customHeightMm: number;
}

function loadSavedPaperConfig(): SavedPaperConfig {
  try {
    const raw = localStorage.getItem(PAPER_CONFIG_LS_KEY);
    if (!raw) {
      return { preset: 'A4', customWidthMm: 210, customHeightMm: 297 };
    }
    const parsed = JSON.parse(raw) as Partial<SavedPaperConfig>;
    const validPreset = SP_PAPER_PRESETS.some((p) => p.id === parsed.preset)
      ? (parsed.preset as SpPaperPreset)
      : 'A4';
    const w = Number(parsed.customWidthMm);
    const h = Number(parsed.customHeightMm);
    return {
      preset: validPreset,
      customWidthMm: Number.isFinite(w) && w >= 100 && w <= 450 ? w : 210,
      customHeightMm: Number.isFinite(h) && h >= 100 && h <= 550 ? h : 297,
    };
  } catch {
    return { preset: 'A4', customWidthMm: 210, customHeightMm: 297 };
  }
}

const ROMAN_MONTHS = [
  'I',
  'II',
  'III',
  'IV',
  'V',
  'VI',
  'VII',
  'VIII',
  'IX',
  'X',
  'XI',
  'XII',
];

const DEFAULT_RECIPIENT_INTRO =
  'Surat peringatan ini dibuat oleh perusahaan dan ditujukan kepada:';
const DEFAULT_VIOLATIONS_INTRO =
  'Surat peringatan ini diterbitkan berdasarkan pelanggaran yang telah Saudara/i lakukan. Berikut beberapa poin pelanggaran yang dimaksud:';
const DEFAULT_CLOSING_1 =
  'Oleh karena itu, perusahaan memberikan SURAT PERINGATAN ini sebagai bentuk pembinaan dan teguran resmi agar Saudara/i lebih teliti, mematuhi seluruh tata tertib serta peraturan perusahaan, dan tidak mengulangi kesalahan yang dapat merugikan perusahaan di kemudian hari.';
const DEFAULT_CLOSING_2 =
  'Demikian surat peringatan ini dibuat agar dapat diperhatikan dan ditaati oleh yang bersangkutan.';

function buildLetterNumber(seq: number, dateStr: string, level: WarningLetterLevel): string {
  const parts = dateStr.split('-').map(Number);
  const year = parts[0] || new Date().getFullYear();
  const monthIdx = Math.max(0, Math.min(11, (parts[1] || new Date().getMonth() + 1) - 1));
  const roman = ROMAN_MONTHS[monthIdx] || 'I';
  const suffix = level === 'Umum' ? 'HRD' : level;
  return `No. ${seq}/${suffix}/${roman}/${year}`;
}

function formatLongIndonesianDate(dateStr: string): string {
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return dateStr;
  const dt = new Date(parts[0], parts[1] - 1, parts[2]);
  return dt.toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

function sanitizeSpLicense(raw: string | undefined, companyNib?: string): string {
  const clean = String(raw || '').trim();
  if (!clean) return '';
  if (/^\s*NIB\s*:/i.test(clean)) return '';
  const trimmedNib = String(companyNib || '').trim();
  if (trimmedNib && clean.toLowerCase() === trimmedNib.toLowerCase()) return '';
  return clean;
}

function getProfileKopDefaults(settings: AppSettings): KopDefaults {
  const cp = settings.companyProfile;
  const rawCity = String(cp?.city || '').split(',')[0].trim();
  const rawAddress = [cp?.address, cp?.city].filter(Boolean).join(' ').trim();
  const sipa = cp?.sipa?.trim() || '';
  return {
    companyHeaderName: cp?.legalName?.trim() || settings.companyName || 'KARYAPRESENSI',
    companyHeaderAddress: rawAddress || settings.companySubtitle || 'Alamat Perusahaan',
    companyHeaderLicense: sipa ? (/^SIPA\s*:/i.test(sipa) ? sipa : `SIPA: ${sipa}`) : '',
    city: rawCity || 'Jakarta',
    issuerName: 'Owner',
    showLogo: false,
  };
}

function loadSavedKopDefaults(settings: AppSettings): KopDefaults {
  const fallback = getProfileKopDefaults(settings);
  try {
    const raw = localStorage.getItem(KOP_DEFAULTS_LS_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<KopDefaults>;
    const rawSavedLicense = sanitizeSpLicense(
      typeof parsed.companyHeaderLicense === 'string' ? parsed.companyHeaderLicense : undefined,
      settings.companyProfile?.nib
    );
    return {
      companyHeaderName: parsed.companyHeaderName ?? fallback.companyHeaderName,
      companyHeaderAddress: parsed.companyHeaderAddress ?? fallback.companyHeaderAddress,
      companyHeaderLicense: rawSavedLicense || fallback.companyHeaderLicense,
      city: parsed.city ?? fallback.city,
      issuerName: parsed.issuerName ?? fallback.issuerName,
      showLogo: Boolean(parsed.showLogo),
    };
  } catch {
    return fallback;
  }
}

export const SuratPeringatanView: React.FC<SuratPeringatanViewProps> = ({
  employees,
  attendanceRecords,
  warningLetters,
  settings,
  loading,
  onRefresh,
  isAttendanceAdmin,
  onRequestAttendanceAdmin,
  featureAccess = null,
  isSuperuser = false,
  nowTick,
  onRequestFeatureUnlock,
}) => {
  const manageSpLocked = isSubFeatureLocked(
    'sp-kelola',
    featureAccess,
    isSuperuser,
    nowTick
  );
  const printSpLocked = isSubFeatureLocked(
    'sp-cetak',
    featureAccess,
    isSuperuser,
    nowTick
  );
  const sheetRef = useRef<HTMLDivElement>(null);
  const initialKop = useMemo(() => loadSavedKopDefaults(settings), [settings]);
  const todayStr = useMemo(() => getTodayDateStr(), []);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string>(() => {
    const first = employees.find((e) => e.active) || employees[0];
    return first ? first.id : 'manual';
  });
  const [employeeName, setEmployeeName] = useState<string>(() => {
    const first = employees.find((e) => e.active) || employees[0];
    return first ? first.name : '';
  });
  const [employeePosition, setEmployeePosition] = useState<string>(() => {
    const first = employees.find((e) => e.active) || employees[0];
    return first ? first.position : '';
  });

  const [level, setLevel] = useState<WarningLetterLevel>('SP-1');
  const [title, setTitle] = useState<string>('Surat Peringatan');
  const [letterNumber, setLetterNumber] = useState<string>(() =>
    buildLetterNumber(warningLetters.length + 1, getTodayDateStr(), 'SP-1')
  );
  const [letterDate, setLetterDate] = useState<string>(todayStr);
  const [city, setCity] = useState<string>(initialKop.city);
  const [useBlankDate, setUseBlankDate] = useState<boolean>(false);

  const [companyHeaderName, setCompanyHeaderName] = useState<string>(initialKop.companyHeaderName);
  const [companyHeaderAddress, setCompanyHeaderAddress] = useState<string>(
    initialKop.companyHeaderAddress
  );
  const [companyHeaderLicense, setCompanyHeaderLicense] = useState<string>(
    initialKop.companyHeaderLicense
  );
  const [showLogo, setShowLogo] = useState<boolean>(initialKop.showLogo);

  const [recipientIntro, setRecipientIntro] = useState<string>(DEFAULT_RECIPIENT_INTRO);
  const [violationsIntro, setViolationsIntro] = useState<string>(DEFAULT_VIOLATIONS_INTRO);
  const [violations, setViolations] = useState<string[]>([
    'Absen tanpa pemberitahuan',
    'Sering terlambat bekerja',
    'Tidak memenuhi tanggung jawab perusahaan',
  ]);
  const [newViolationInput, setNewViolationInput] = useState<string>('');
  const [closingParagraph1, setClosingParagraph1] = useState<string>(DEFAULT_CLOSING_1);
  const [closingParagraph2, setClosingParagraph2] = useState<string>(DEFAULT_CLOSING_2);

  const [recipientSignLabel, setRecipientSignLabel] = useState<string>('Penerima SP');
  const [issuerSignLabel, setIssuerSignLabel] = useState<string>('Pembuat SP');
  const [issuerName, setIssuerName] = useState<string>(initialKop.issuerName);
  const [notes, setNotes] = useState<string>('');

  const [showKopConfig, setShowKopConfig] = useState<boolean>(false);
  const [showTextConfig, setShowTextConfig] = useState<boolean>(false);
  const initialPaper = useMemo(() => loadSavedPaperConfig(), []);
  const [paperPreset, setPaperPreset] = useState<SpPaperPreset>(initialPaper.preset);
  const [customWidthMm, setCustomWidthMm] = useState<number>(initialPaper.customWidthMm);
  const [customHeightMm, setCustomHeightMm] = useState<number>(initialPaper.customHeightMm);
  const [saving, setSaving] = useState<boolean>(false);
  const [exportingPdf, setExportingPdf] = useState<boolean>(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [archiveSearch, setArchiveSearch] = useState<string>('');
  const [archiveLevelFilter, setArchiveLevelFilter] = useState<WarningLetterLevel | 'ALL'>('ALL');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  useEffect(() => {
    try {
      const payload: SavedPaperConfig = {
        preset: paperPreset,
        customWidthMm,
        customHeightMm,
      };
      localStorage.setItem(PAPER_CONFIG_LS_KEY, JSON.stringify(payload));
    } catch {
      // ignore storage errors
    }
  }, [paperPreset, customWidthMm, customHeightMm]);

  const activePaperSpec = useMemo(() => {
    const found = SP_PAPER_PRESETS.find((p) => p.id === paperPreset) || SP_PAPER_PRESETS[0];
    const widthMm =
      paperPreset === 'Custom'
        ? Math.max(100, Math.min(450, Number(customWidthMm) || 210))
        : found.widthMm;
    const heightMm =
      paperPreset === 'Custom'
        ? Math.max(100, Math.min(550, Number(customHeightMm) || 297))
        : found.heightMm;
    const isNarrow = widthMm <= 165;
    return {
      id: found.id,
      shortLabel: found.shortLabel,
      widthMm,
      heightMm,
      screenPaddingPx: isNarrow ? '44px 48px 36px 48px' : '68px 79px 53px 79px',
      printPaddingMm: isNarrow ? '12mm 13mm 10mm 13mm' : '18mm 21mm 14mm 21mm',
    };
  }, [paperPreset, customWidthMm, customHeightMm]);

  // Persist Kop & Issuer defaults in localStorage for future letters
  useEffect(() => {
    try {
      const payload: KopDefaults = {
        companyHeaderName,
        companyHeaderAddress,
        companyHeaderLicense: sanitizeSpLicense(companyHeaderLicense, settings.companyProfile?.nib),
        city,
        issuerName,
        showLogo,
      };
      localStorage.setItem(KOP_DEFAULTS_LS_KEY, JSON.stringify(payload));
    } catch {
      // ignore storage errors
    }
  }, [
    companyHeaderName,
    companyHeaderAddress,
    companyHeaderLicense,
    city,
    issuerName,
    showLogo,
    settings.companyProfile?.nib,
  ]);

  // Keep SIPA synced when Company Profile updates (and strip legacy NIB if present)
  const prevProfileSipaRef = useRef<string>(getProfileKopDefaults(settings).companyHeaderLicense);
  useEffect(() => {
    if (editingId) return;
    const profileSipa = getProfileKopDefaults(settings).companyHeaderLicense;
    const profileSipaChanged = prevProfileSipaRef.current !== profileSipa;
    prevProfileSipaRef.current = profileSipa;

    const cleanedCurrent = sanitizeSpLicense(companyHeaderLicense, settings.companyProfile?.nib);
    if (cleanedCurrent !== companyHeaderLicense) {
      setCompanyHeaderLicense(cleanedCurrent || profileSipa);
      return;
    }
    if (profileSipaChanged && profileSipa) {
      setCompanyHeaderLicense(profileSipa);
    }
  }, [editingId, companyHeaderLicense, settings]);

  // Populate initial employee if employees load asynchronously after mount
  useEffect(() => {
    if (!editingId && !employeeName && employees.length > 0) {
      const first = employees.find((e) => e.active) || employees[0];
      if (first) {
        setSelectedEmployeeId(first.id);
        setEmployeeName(first.name);
        setEmployeePosition(first.position);
      }
    }
  }, [employees, editingId, employeeName]);

  const sortedEmployees = useMemo(() => {
    return [...employees].sort((a, b) => {
      if (a.active !== b.active) return a.active ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }, [employees]);

  const employeeAttendanceSummary = useMemo(() => {
    if (!selectedEmployeeId || selectedEmployeeId === 'manual') return null;
    const emp = employees.find((e) => e.id === selectedEmployeeId);
    if (!emp) return null;

    const recs = attendanceRecords.filter((r) => r.employeeId === emp.id);
    const alphaRecs = recs.filter((r) => r.status === 'alpha');
    let lateCount = 0;
    let totalLateMin = 0;
    let earlyCount = 0;
    let totalEarlyMin = 0;

    for (const r of recs) {
      const resolved = resolveAttendanceShift(emp, settings.shifts, r.shiftName);
      if (r.status === 'terlambat' && r.checkIn && resolved.shiftStart) {
        const lm = calculateLatenessMinutes(r.checkIn, resolved.shiftStart);
        if (lm > 0) {
          lateCount += 1;
          totalLateMin += lm;
        }
      }
      if (r.status === 'pulang_cepat' && r.checkOut && resolved.shiftEnd) {
        const em = calculateEarlyLeaveMinutes(
          r.checkOut,
          resolved.shiftEnd,
          resolved.shiftStart
        );
        if (em > 0) {
          earlyCount += 1;
          totalEarlyMin += em;
        }
      }
    }

    return {
      alphaCount: alphaRecs.length,
      alphaDates: alphaRecs
        .map((r) => r.date)
        .sort()
        .slice(-5),
      lateCount,
      totalLateMin,
      earlyCount,
      totalEarlyMin,
    };
  }, [selectedEmployeeId, employees, attendanceRecords, settings.shifts]);

  const handleSelectEmployee = (empId: string) => {
    setSelectedEmployeeId(empId);
    if (empId === 'manual') {
      return;
    }
    const found = employees.find((e) => e.id === empId);
    if (found) {
      setEmployeeName(found.name);
      setEmployeePosition(found.position);
    }
  };

  const handlePullViolationsFromAttendance = () => {
    if (!employeeAttendanceSummary) {
      setFeedback({
        type: 'error',
        text: 'Pilih karyawan terdaftar terlebih dahulu untuk menarik catatan pelanggaran absensi.',
      });
      return;
    }
    const pulled: string[] = [];
    if (employeeAttendanceSummary.alphaCount > 0) {
      const dateSample =
        employeeAttendanceSummary.alphaDates.length > 0
          ? ` (tanggal: ${employeeAttendanceSummary.alphaDates.join(', ')})`
          : '';
      pulled.push(
        `Absen tanpa pemberitahuan (Alpha) sebanyak ${employeeAttendanceSummary.alphaCount} hari${dateSample}`
      );
    }
    if (employeeAttendanceSummary.lateCount > 0) {
      pulled.push(
        `Sering terlambat bekerja sebanyak ${employeeAttendanceSummary.lateCount} kali (total keterlambatan ${employeeAttendanceSummary.totalLateMin} menit)`
      );
    }
    if (employeeAttendanceSummary.earlyCount > 0) {
      pulled.push(
        `Pulang lebih cepat sebelum jam kerja selesai sebanyak ${employeeAttendanceSummary.earlyCount} kali (total kekurangan ${employeeAttendanceSummary.totalEarlyMin} menit)`
      );
    }

    if (pulled.length === 0) {
      setFeedback({
        type: 'error',
        text: `Tidak ditemukan catatan Alpha, Terlambat, atau Pulang Cepat untuk ${employeeName}.`,
      });
      return;
    }

    setViolations((prev) => {
      const existingSet = new Set(prev.map((x) => x.trim().toLowerCase()));
      const merged = [...prev];
      for (const item of pulled) {
        if (!existingSet.has(item.trim().toLowerCase())) {
          merged.push(item);
        }
      }
      return merged;
    });
    setFeedback({
      type: 'success',
      text: `${pulled.length} poin pelanggaran berhasil ditarik dari riwayat absensi ${employeeName}.`,
    });
  };

  const handleApplyProfileKop = () => {
    const def = getProfileKopDefaults(settings);
    setCompanyHeaderName(def.companyHeaderName);
    setCompanyHeaderAddress(def.companyHeaderAddress);
    setCompanyHeaderLicense(def.companyHeaderLicense);
    setCity(def.city);
    setFeedback({
      type: 'success',
      text: 'Kop surat disinkronkan dengan Profil Perusahaan.',
    });
  };

  const handleResetNew = useCallback(() => {
    const kop = loadSavedKopDefaults(settings);
    const first = employees.find((e) => e.active) || employees[0];
    setEditingId(null);
    setSelectedEmployeeId(first ? first.id : 'manual');
    setEmployeeName(first ? first.name : '');
    setEmployeePosition(first ? first.position : '');
    setLevel('SP-1');
    setTitle('Surat Peringatan');
    const nextDate = getTodayDateStr();
    setLetterDate(nextDate);
    setLetterNumber(buildLetterNumber(warningLetters.length + 1, nextDate, 'SP-1'));
    setCity(kop.city);
    setUseBlankDate(false);
    setCompanyHeaderName(kop.companyHeaderName);
    setCompanyHeaderAddress(kop.companyHeaderAddress);
    setCompanyHeaderLicense(kop.companyHeaderLicense);
    setShowLogo(kop.showLogo);
    setRecipientIntro(DEFAULT_RECIPIENT_INTRO);
    setViolationsIntro(DEFAULT_VIOLATIONS_INTRO);
    setViolations([
      'Absen tanpa pemberitahuan',
      'Sering terlambat bekerja',
      'Tidak memenuhi tanggung jawab perusahaan',
    ]);
    setClosingParagraph1(DEFAULT_CLOSING_1);
    setClosingParagraph2(DEFAULT_CLOSING_2);
    setRecipientSignLabel('Penerima SP');
    setIssuerSignLabel('Pembuat SP');
    setIssuerName(kop.issuerName);
    setNotes('');
    setFeedback(null);
  }, [employees, settings, warningLetters.length]);

  const handleLoadLetter = (wl: WarningLetter) => {
    setEditingId(wl.id);
    setSelectedEmployeeId(wl.employeeId || 'manual');
    setEmployeeName(wl.employeeName);
    setEmployeePosition(wl.employeePosition);
    setLevel(wl.level);
    setTitle(wl.title || 'Surat Peringatan');
    setLetterNumber(wl.letterNumber);
    setLetterDate(wl.letterDate || todayStr);
    setCity(wl.city || initialKop.city);
    setUseBlankDate(Boolean(wl.useBlankDate));
    setCompanyHeaderName(wl.companyHeaderName || initialKop.companyHeaderName);
    setCompanyHeaderAddress(wl.companyHeaderAddress || initialKop.companyHeaderAddress);
    const cleanedWlLicense = sanitizeSpLicense(wl.companyHeaderLicense, settings.companyProfile?.nib);
    setCompanyHeaderLicense(cleanedWlLicense || getProfileKopDefaults(settings).companyHeaderLicense);
    setShowLogo(Boolean(wl.showLogo));
    setRecipientIntro(wl.recipientIntro || DEFAULT_RECIPIENT_INTRO);
    setViolationsIntro(wl.violationsIntro || DEFAULT_VIOLATIONS_INTRO);
    setViolations(wl.violations.length > 0 ? wl.violations : ['']);
    setClosingParagraph1(wl.closingParagraph1 || DEFAULT_CLOSING_1);
    setClosingParagraph2(wl.closingParagraph2 || DEFAULT_CLOSING_2);
    setRecipientSignLabel(wl.recipientSignLabel || 'Penerima SP');
    setIssuerSignLabel(wl.issuerSignLabel || 'Pembuat SP');
    setIssuerName(wl.issuerName || 'Owner');
    setNotes(wl.notes || '');
    setFeedback({
      type: 'success',
      text: `Dokumen ${wl.letterNumber} (${wl.employeeName}) dimuat ke pratinjau & editor.`,
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleAddViolation = (text: string) => {
    const clean = text.trim();
    if (!clean) return;
    setViolations((prev) => [...prev, clean]);
    setNewViolationInput('');
  };

  const handleUpdateViolation = (idx: number, value: string) => {
    setViolations((prev) => prev.map((v, i) => (i === idx ? value : v)));
  };

  const handleMoveViolation = (idx: number, dir: -1 | 1) => {
    setViolations((prev) => {
      const target = idx + dir;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const temp = next[idx];
      next[idx] = next[target];
      next[target] = temp;
      return next;
    });
  };

  const handleRemoveViolation = (idx: number) => {
    setViolations((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSave = async () => {
    if (manageSpLocked) {
      onRequestFeatureUnlock?.('sp-kelola');
      return;
    }
    if (!isAttendanceAdmin) {
      onRequestAttendanceAdmin();
      return;
    }
    const cleanViolations = violations.map((v) => v.trim()).filter(Boolean);
    if (!employeeName.trim()) {
      setFeedback({ type: 'error', text: 'Nama penerima Surat Peringatan wajib diisi.' });
      return;
    }
    if (!letterNumber.trim()) {
      setFeedback({ type: 'error', text: 'Nomor surat wajib diisi.' });
      return;
    }
    if (cleanViolations.length === 0) {
      setFeedback({ type: 'error', text: 'Minimal satu poin pelanggaran wajib diisi.' });
      return;
    }

    setSaving(true);
    setFeedback(null);
    try {
      const payload = {
        letterNumber: letterNumber.trim(),
        level,
        title: title.trim() || 'Surat Peringatan',
        employeeId: selectedEmployeeId || 'manual',
        employeeName: employeeName.trim(),
        employeePosition: employeePosition.trim(),
        letterDate: letterDate || todayStr,
        city: city.trim() || 'Majalengka',
        useBlankDate,
        companyHeaderName: companyHeaderName.trim(),
        companyHeaderAddress: companyHeaderAddress.trim(),
        companyHeaderLicense: sanitizeSpLicense(companyHeaderLicense, settings.companyProfile?.nib),
        showLogo,
        recipientIntro: recipientIntro.trim() || DEFAULT_RECIPIENT_INTRO,
        violationsIntro: violationsIntro.trim() || DEFAULT_VIOLATIONS_INTRO,
        violations: cleanViolations,
        closingParagraph1: closingParagraph1.trim() || DEFAULT_CLOSING_1,
        closingParagraph2: closingParagraph2.trim() || DEFAULT_CLOSING_2,
        recipientSignLabel: recipientSignLabel.trim() || 'Penerima SP',
        issuerSignLabel: issuerSignLabel.trim() || 'Pembuat SP',
        issuerName: issuerName.trim() || 'Owner',
        notes: notes.trim(),
      };

      if (editingId) {
        await updateWarningLetter(editingId, payload);
        setFeedback({
          type: 'success',
          text: `Perubahan ${payload.letterNumber} (${payload.employeeName}) berhasil diperbarui di arsip.`,
        });
      } else {
        const created = await createWarningLetter(payload);
        setEditingId(created.id);
        setFeedback({
          type: 'success',
          text: `Surat Peringatan ${created.letterNumber} untuk ${created.employeeName} berhasil disimpan ke arsip.`,
        });
      }
      await onRefresh({ silent: true });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal menyimpan Surat Peringatan.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteArchive = async (id: string) => {
    if (manageSpLocked) {
      onRequestFeatureUnlock?.('sp-kelola');
      return;
    }
    if (!isAttendanceAdmin) {
      onRequestAttendanceAdmin();
      return;
    }
    setDeletingId(id);
    try {
      await deleteWarningLetter(id);
      if (editingId === id) {
        setEditingId(null);
      }
      setConfirmDeleteId(null);
      setFeedback({
        type: 'success',
        text: 'Arsip Surat Peringatan berhasil dihapus.',
      });
      await onRefresh({ silent: true });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal menghapus arsip SP.',
      });
    } finally {
      setDeletingId(null);
    }
  };

  const handlePrint = () => {
    if (printSpLocked) {
      onRequestFeatureUnlock?.('sp-cetak');
      return;
    }
    recordExportPrintActivity({
      action: 'print_warning_letter',
      summary: `Mencetak Surat Peringatan (${level}) No. ${letterNumber || '-'} untuk ${employeeName || 'Karyawan'} (${activePaperSpec.shortLabel}).`,
      entityType: 'warning_letter',
      entityId: editingId || undefined,
      entityLabel: `${level} - ${employeeName || 'Karyawan'}`,
      metadata: {
        format: 'print',
        level,
        letterNumber,
        employeeName,
        paperSize: activePaperSpec.shortLabel,
      },
    });
    window.print();
  };

  const handleExportPdf = async () => {
    if (printSpLocked) {
      onRequestFeatureUnlock?.('sp-cetak');
      return;
    }
    if (!sheetRef.current) return;
    setExportingPdf(true);
    setFeedback(null);
    try {
      const safeName = (employeeName || 'karyawan')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
      const safeNo = (letterNumber || 'sp')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
      await exportWarningLetterToPdf({
        element: sheetRef.current,
        fileName: `surat-peringatan-${safeName}-${safeNo}-${activePaperSpec.shortLabel.toLowerCase()}.pdf`,
        paperWidthMm: activePaperSpec.widthMm,
        paperHeightMm: activePaperSpec.heightMm,
        paddingPx: activePaperSpec.screenPaddingPx,
      });
      recordExportPrintActivity({
        action: 'print_warning_letter',
        summary: `Mengekspor PDF Surat Peringatan (${level}) No. ${letterNumber || '-'} untuk ${employeeName || 'Karyawan'} (${activePaperSpec.shortLabel}).`,
        entityType: 'warning_letter',
        entityId: editingId || undefined,
        entityLabel: `${level} - ${employeeName || 'Karyawan'}`,
        metadata: {
          format: 'pdf',
          level,
          letterNumber,
          employeeName,
          paperSize: activePaperSpec.shortLabel,
        },
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal mengekspor Surat Peringatan ke PDF.',
      });
    } finally {
      setExportingPdf(false);
    }
  };

  const filteredArchive = useMemo(() => {
    const q = archiveSearch.trim().toLowerCase();
    return [...warningLetters]
      .sort((a, b) => (b.createdAt || b.letterDate).localeCompare(a.createdAt || a.letterDate))
      .filter((wl) => {
        if (archiveLevelFilter !== 'ALL' && wl.level !== archiveLevelFilter) return false;
        if (!q) return true;
        return (
          wl.employeeName.toLowerCase().includes(q) ||
          wl.letterNumber.toLowerCase().includes(q) ||
          wl.employeePosition.toLowerCase().includes(q) ||
          wl.violations.some((v) => v.toLowerCase().includes(q))
        );
      });
  }, [warningLetters, archiveSearch, archiveLevelFilter]);

  const cleanPreviewViolations = useMemo(
    () => violations.map((v) => v.trim()).filter(Boolean),
    [violations]
  );

  const formattedDateLine = useMemo(() => {
    const place = city.trim() || 'Majalengka';
    if (useBlankDate) {
      return `${place}, ..............., ...... 20...`;
    }
    return `${place}, ${formatLongIndonesianDate(letterDate || todayStr)}`;
  }, [city, useBlankDate, letterDate, todayStr]);

  const companyLogo = settings.companyProfile?.logoDataUrl;

  return (
    <div className="space-y-3.5 sm:space-y-6 print:space-y-0">
      <style media="print">{`@page { size: ${activePaperSpec.widthMm}mm ${activePaperSpec.heightMm}mm; margin: 0; }`}</style>
      {!isAttendanceAdmin && (
        <ReadOnlyModeBanner
          areaLabel="arsip dan pratinjau Surat Peringatan"
          onRequestAttendanceAdmin={onRequestAttendanceAdmin}
        />
      )}

      {/* Top Action & Status Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-3.5 sm:p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 sm:gap-4 no-print">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center shrink-0">
            <FileWarning className="w-4 h-4 sm:w-5 sm:h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="font-display text-sm sm:text-base font-bold text-slate-900">
                Surat Peringatan (SP)
              </h2>
              {editingId ? (
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-200">
                  Edit Arsip
                </span>
              ) : (
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200">
                  Draft Baru
                </span>
              )}
            </div>
            <p className="hidden sm:block text-xs text-slate-500 mt-0.5">
              Buat Surat Peringatan sesuai format resmi perusahaan, tarik pelanggaran otomatis dari log absensi, atur ukuran kertas (A4, F4, atau lainnya), cetak, atau ekspor PDF. Karyawan dengan SP-1/SP-2/SP-3 otomatis mendapat potongan uang makan 50% pada bulan SP.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5 sm:gap-2 w-full lg:w-auto shrink-0">
          <button
            type="button"
            onClick={handleResetNew}
            className="btn-3d-secondary min-h-[38px] px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 whitespace-nowrap shrink-0 inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <FilePlus2 className="w-3.5 h-3.5 text-slate-500" />
            <span>Buat Baru</span>
          </button>

          <button
            type="button"
            onClick={handlePrint}
            className="btn-3d-secondary min-h-[38px] px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 whitespace-nowrap shrink-0 inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            {printSpLocked ? (
              <Lock className="w-3.5 h-3.5 text-amber-500" />
            ) : (
              <Printer className="w-3.5 h-3.5 text-slate-600" />
            )}
            <span>Cetak {activePaperSpec.shortLabel}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleExportPdf()}
            disabled={exportingPdf}
            className="btn-3d-secondary min-h-[38px] px-3.5 py-1.5 text-xs font-semibold text-slate-800 bg-slate-50 border border-slate-200 rounded-xl hover:bg-slate-100 disabled:opacity-60 whitespace-nowrap shrink-0 inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            {exportingPdf ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : printSpLocked ? (
              <Lock className="w-3.5 h-3.5 text-amber-500" />
            ) : (
              <Download className="w-3.5 h-3.5 text-blue-600" />
            )}
            <span>{exportingPdf ? 'Mengekspor...' : 'Export PDF'}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={saving}
            className="btn-3d-primary min-h-[38px] px-4 py-1.5 text-xs font-semibold text-white bg-gradient-to-b from-blue-600 to-blue-700 hover:from-blue-500 hover:to-blue-600 disabled:opacity-60 rounded-xl whitespace-nowrap shrink-0 inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            {saving ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : manageSpLocked ? (
              <Lock className="w-3.5 h-3.5 text-amber-300" />
            ) : (
              <Save className="w-3.5 h-3.5" />
            )}
            <span>{editingId ? 'Perbarui Arsip' : 'Simpan Arsip'}</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-medium flex items-center justify-between gap-3 no-print ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          <span className="flex items-center gap-2">
            {feedback.type === 'success' ? (
              <Check className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-[11px] font-semibold underline cursor-pointer"
          >
            Tutup
          </button>
        </div>
      )}

      {/* Main Split Workspace: Left Editor / Right A4 Live Preview */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start print:block">
        {/* Left: Form Editor */}
        <div className="xl:col-span-5 space-y-4 no-print">
          {/* Card 1: Penerima & Metadata Surat */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="font-display text-sm font-bold text-slate-900">
                1. Penerima &amp; Identitas Surat
              </h3>
              <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                {warningLetters.length} arsip tersimpan
              </span>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Pilih Karyawan
                </label>
                <SearchableEmployeeSelect
                  value={selectedEmployeeId}
                  onChange={handleSelectEmployee}
                  allowManual
                  manualLabel="Input Nama & Jabatan Manual"
                  placeholder="Cari atau pilih karyawan..."
                  searchPlaceholder="Cari nama, jabatan, NIK, atau divisi..."
                  options={sortedEmployees.map((emp) => ({
                    id: emp.id,
                    code: emp.employeeCode,
                    name: emp.name,
                    department: emp.department,
                    subtitle: `${emp.position} · ${emp.department}`,
                    ...(emp.active
                      ? {}
                      : {
                          badgeText: emp.resignedAt ? `Resign (${emp.resignedAt})` : 'Nonaktif',
                          badgeTone: 'amber' as const,
                        }),
                  }))}
                  className="w-full"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Nama Penerima
                  </label>
                  <input
                    type="text"
                    value={employeeName}
                    onChange={(e) => setEmployeeName(e.target.value)}
                    placeholder="Contoh: Jejen Zaenal Arifin"
                    className="w-full min-h-[38px] px-3 py-1.5 text-xs border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Jabatan
                  </label>
                  <input
                    type="text"
                    value={employeePosition}
                    onChange={(e) => setEmployeePosition(e.target.value)}
                    placeholder="Contoh: Dispensing"
                    className="w-full min-h-[38px] px-3 py-1.5 text-xs border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
              </div>

              {employeeAttendanceSummary && (
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/90 space-y-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-[11px] font-semibold text-slate-700">
                      Ringkasan Kedisiplinan Absensi:
                    </span>
                    <button
                      type="button"
                      onClick={handlePullViolationsFromAttendance}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg cursor-pointer whitespace-nowrap"
                    >
                      <Sparkles className="w-3 h-3" />
                      <span>Tarik ke Poin Pelanggaran</span>
                    </button>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-center font-mono text-[11px] tabular-nums">
                    <div className="p-1.5 rounded-lg bg-white border border-slate-200">
                      <div className="text-slate-400 text-[10px] font-sans">Alpha</div>
                      <div className="font-bold text-red-700">
                        {employeeAttendanceSummary.alphaCount}x
                      </div>
                    </div>
                    <div className="p-1.5 rounded-lg bg-white border border-slate-200">
                      <div className="text-slate-400 text-[10px] font-sans">Terlambat</div>
                      <div className="font-bold text-amber-700">
                        {employeeAttendanceSummary.lateCount}x ({employeeAttendanceSummary.totalLateMin}m)
                      </div>
                    </div>
                    <div className="p-1.5 rounded-lg bg-white border border-slate-200">
                      <div className="text-slate-400 text-[10px] font-sans">Pulang Cepat</div>
                      <div className="font-bold text-orange-700">
                        {employeeAttendanceSummary.earlyCount}x ({employeeAttendanceSummary.totalEarlyMin}m)
                      </div>
                    </div>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                {(['SP-1', 'SP-2', 'SP-3', 'Umum'] as const).map((lv) => (
                  <button
                    key={lv}
                    type="button"
                    onClick={() => {
                      setLevel(lv);
                      if (!editingId) {
                        setLetterNumber(
                          buildLetterNumber(warningLetters.length + 1, letterDate || todayStr, lv)
                        );
                      }
                    }}
                    className={`min-h-[34px] px-2.5 py-1 text-xs font-semibold rounded-xl border transition-colors cursor-pointer ${
                      level === lv
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {lv}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Judul Surat
                  </label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Surat Peringatan"
                    className="w-full min-h-[38px] px-3 py-1.5 text-xs border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-semibold text-slate-700">
                      Nomor Surat
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setLetterNumber(
                          buildLetterNumber(
                            warningLetters.length + 1,
                            letterDate || todayStr,
                            level
                          )
                        )
                      }
                      className="text-[11px] font-semibold text-blue-600 hover:text-blue-700 cursor-pointer"
                    >
                      Auto No
                    </button>
                  </div>
                  <input
                    type="text"
                    value={letterNumber}
                    onChange={(e) => setLetterNumber(e.target.value)}
                    placeholder="No. 3/HRD/I/2026"
                    className="w-full min-h-[38px] px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Kota Penerbitan
                  </label>
                  <input
                    type="text"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    placeholder="Majalengka"
                    className="w-full min-h-[38px] px-3 py-1.5 text-xs border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Tanggal Surat
                  </label>
                  <input
                    type="date"
                    value={letterDate}
                    disabled={useBlankDate}
                    onChange={(e) => setLetterDate(e.target.value)}
                    className="w-full min-h-[38px] px-3 py-1.5 text-xs border border-slate-300 rounded-xl disabled:bg-slate-100 disabled:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={useBlankDate}
                  onChange={(e) => setUseBlankDate(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                />
                <span>
                  Kosongkan titik-titik tanggal untuk ditulis tangan (
                  <span className="font-mono text-[11px]">..., .... 20...</span>)
                </span>
              </label>
            </div>
          </div>

          {/* Card 2: Poin Pelanggaran */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3.5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="font-display text-sm font-bold text-slate-900">
                2. Poin Pelanggaran ({violations.length})
              </h3>
            </div>

            <div className="space-y-2">
              {violations.map((item, idx) => (
                <div key={idx} className="flex items-start gap-1.5">
                  <span className="font-mono text-xs font-semibold text-slate-500 pt-2 w-5 shrink-0 tabular-nums">
                    {idx + 1}.
                  </span>
                  <textarea
                    rows={item.length > 65 ? 2 : 1}
                    value={item}
                    onChange={(e) => handleUpdateViolation(idx, e.target.value)}
                    className="flex-1 px-2.5 py-1.5 text-xs border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 resize-y"
                  />
                  <div className="flex items-center gap-0.5 pt-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleMoveViolation(idx, -1)}
                      disabled={idx === 0}
                      aria-label="Naikkan poin"
                      className="p-1.5 text-slate-400 hover:text-slate-700 disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleMoveViolation(idx, 1)}
                      disabled={idx === violations.length - 1}
                      aria-label="Turunkan poin"
                      className="p-1.5 text-slate-400 hover:text-slate-700 disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemoveViolation(idx)}
                      aria-label="Hapus poin"
                      className="p-1.5 text-red-400 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="flex items-center gap-2 pt-1">
              <input
                type="text"
                value={newViolationInput}
                onChange={(e) => setNewViolationInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddViolation(newViolationInput);
                  }
                }}
                placeholder="Tambah poin pelanggaran baru..."
                className="flex-1 min-h-[36px] px-3 py-1.5 text-xs border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
              <button
                type="button"
                onClick={() => handleAddViolation(newViolationInput)}
                className="min-h-[36px] px-3 py-1.5 text-xs font-semibold text-white bg-slate-800 hover:bg-slate-900 rounded-xl inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Tambah</span>
              </button>
            </div>

            <div className="space-y-1.5 pt-1">
              <div className="text-[11px] font-semibold text-slate-500">
                Template Cepat Pelanggaran:
              </div>
              <div className="flex flex-wrap gap-1.5">
                {WARNING_VIOLATION_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => handleAddViolation(preset)}
                    className="text-left text-[11px] px-2.5 py-1 rounded-lg bg-slate-50 hover:bg-blue-50 text-slate-700 hover:text-blue-700 border border-slate-200 hover:border-blue-200 transition-colors cursor-pointer"
                  >
                    + {preset.length > 46 ? `${preset.slice(0, 46)}...` : preset}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Card 3: Kop Surat (Collapsible) */}
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <button
              type="button"
              onClick={() => setShowKopConfig((p) => !p)}
              className="w-full px-4 sm:px-5 py-3.5 flex items-center justify-between text-left hover:bg-slate-50/80 transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-2 font-display text-sm font-bold text-slate-900">
                <Building2 className="w-4 h-4 text-blue-600" />
                <span>3. Kop Surat &amp; Penandatangan</span>
              </span>
              <span className="text-xs font-semibold text-blue-600">
                {showKopConfig ? 'Tutup' : 'Ubah Kop / TTD'}
              </span>
            </button>

            {showKopConfig && (
              <div className="px-4 sm:px-5 pb-5 pt-2 border-t border-slate-100 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-500">
                    Kop tersimpan otomatis untuk pembuatan SP berikutnya.
                  </span>
                  <button
                    type="button"
                    onClick={handleApplyProfileKop}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 hover:text-blue-700 whitespace-nowrap cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Pakai Profil Perusahaan</span>
                  </button>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Nama Perusahaan / Instansi (Judul Kop)
                  </label>
                  <input
                    type="text"
                    value={companyHeaderName}
                    onChange={(e) => setCompanyHeaderName(e.target.value)}
                    placeholder="Contoh: Apotek Assyifa Farma"
                    className="w-full min-h-[36px] px-3 py-1.5 text-xs border border-slate-300 rounded-xl"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Alamat Kop Surat
                  </label>
                  <input
                    type="text"
                    value={companyHeaderAddress}
                    onChange={(e) => setCompanyHeaderAddress(e.target.value)}
                    placeholder="Jl. Pakauman No.56 Dusun Bojong Cideres..."
                    className="w-full min-h-[36px] px-3 py-1.5 text-xs border border-slate-300 rounded-xl"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Nomor SIPA (Opsional — NIB tidak ditampilkan di SP)
                  </label>
                  <input
                    type="text"
                    value={companyHeaderLicense}
                    onChange={(e) => setCompanyHeaderLicense(e.target.value)}
                    placeholder="Contoh: SIPA: NR32102607011098"
                    className="w-full min-h-[36px] px-3 py-1.5 text-xs border border-slate-300 rounded-xl"
                  />
                </div>

                {companyLogo && (
                  <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showLogo}
                      onChange={(e) => setShowLogo(e.target.checked)}
                      className="rounded border-slate-300 text-blue-600"
                    />
                    <span>Tampilkan logo perusahaan di sisi kiri kop surat</span>
                  </label>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Label TTD Kiri
                    </label>
                    <input
                      type="text"
                      value={recipientSignLabel}
                      onChange={(e) => setRecipientSignLabel(e.target.value)}
                      className="w-full min-h-[34px] px-2.5 py-1 text-xs border border-slate-300 rounded-xl"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Label TTD Kanan
                    </label>
                    <input
                      type="text"
                      value={issuerSignLabel}
                      onChange={(e) => setIssuerSignLabel(e.target.value)}
                      className="w-full min-h-[34px] px-2.5 py-1 text-xs border border-slate-300 rounded-xl"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Nama / Jabatan Pembuat
                    </label>
                    <input
                      type="text"
                      value={issuerName}
                      onChange={(e) => setIssuerName(e.target.value)}
                      placeholder="Owner"
                      className="w-full min-h-[34px] px-2.5 py-1 text-xs border border-slate-300 rounded-xl"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Card 4: Redaksi Paragraf (Collapsible) */}
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <button
              type="button"
              onClick={() => setShowTextConfig((p) => !p)}
              className="w-full px-4 sm:px-5 py-3.5 flex items-center justify-between text-left hover:bg-slate-50/80 transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-2 font-display text-sm font-bold text-slate-900">
                <FileText className="w-4 h-4 text-slate-600" />
                <span>4. Redaksi Paragraf &amp; Catatan Arsip</span>
              </span>
              <span className="text-xs font-semibold text-blue-600">
                {showTextConfig ? 'Tutup' : 'Sesuaikan Redaksi'}
              </span>
            </button>

            {showTextConfig && (
              <div className="px-4 sm:px-5 pb-5 pt-2 border-t border-slate-100 space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Kalimat Pembuka Penerima
                  </label>
                  <input
                    type="text"
                    value={recipientIntro}
                    onChange={(e) => setRecipientIntro(e.target.value)}
                    className="w-full min-h-[36px] px-3 py-1.5 text-xs border border-slate-300 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Kalimat Pengantar Poin Pelanggaran
                  </label>
                  <textarea
                    rows={2}
                    value={violationsIntro}
                    onChange={(e) => setViolationsIntro(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Paragraf Penutup 1
                  </label>
                  <textarea
                    rows={3}
                    value={closingParagraph1}
                    onChange={(e) => setClosingParagraph1(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Paragraf Penutup 2
                  </label>
                  <textarea
                    rows={2}
                    value={closingParagraph2}
                    onChange={(e) => setClosingParagraph2(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Catatan Internal HRD (Tidak dicetak di surat)
                  </label>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Contoh: Diserahkan langsung saat briefing pagi"
                    className="w-full min-h-[36px] px-3 py-1.5 text-xs border border-slate-300 rounded-xl"
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right: Live Printable Paper Sheet (Configurable Paper Size) */}
        <div className="xl:col-span-7 print:w-full">
          <div className="mb-3 bg-white border border-slate-200 rounded-2xl p-3 sm:p-3.5 space-y-2.5 no-print">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-slate-800">
                  Ukuran Kertas Cetak &amp; PDF:
                </span>
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-200">
                  {activePaperSpec.shortLabel}
                </span>
              </div>
              <span className="font-mono tabular-nums text-[11px] text-slate-500">
                {activePaperSpec.widthMm}mm &times; {activePaperSpec.heightMm}mm
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {SP_PAPER_PRESETS.map((preset) => {
                const selected = paperPreset === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      setPaperPreset(preset.id);
                      if (preset.id !== 'Custom') {
                        setCustomWidthMm(preset.widthMm);
                        setCustomHeightMm(preset.heightMm);
                      }
                    }}
                    title={preset.label}
                    className={`min-h-[32px] px-2.5 py-1 text-[11.5px] font-semibold rounded-xl border transition-colors cursor-pointer ${
                      selected
                        ? 'bg-slate-900 text-white border-slate-900 shadow-xs'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {preset.id === 'F4'
                      ? 'F4 / Folio'
                      : preset.id === 'Custom'
                        ? 'Lainnya (mm)'
                        : preset.shortLabel}
                  </button>
                );
              })}
            </div>

            {paperPreset === 'Custom' && (
              <div className="grid grid-cols-2 gap-2.5 pt-1 border-t border-slate-100">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Lebar Kertas (mm)
                  </label>
                  <input
                    type="number"
                    min={100}
                    max={450}
                    step="0.5"
                    value={customWidthMm}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setCustomWidthMm(Number.isFinite(val) ? val : 210);
                    }}
                    className="w-full min-h-[34px] px-2.5 py-1 text-xs font-mono border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Tinggi Kertas (mm)
                  </label>
                  <input
                    type="number"
                    min={100}
                    max={550}
                    step="0.5"
                    value={customHeightMm}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setCustomHeightMm(Number.isFinite(val) ? val : 297);
                    }}
                    className="w-full min-h-[34px] px-2.5 py-1 text-xs font-mono border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
              </div>
            )}
          </div>

          <div className="overflow-x-auto pb-2 print:overflow-visible print:pb-0">
            <div
              ref={sheetRef}
              style={
                {
                  fontFamily: '"Times New Roman", Times, Georgia, serif',
                  padding: activePaperSpec.screenPaddingPx,
                  '--sp-paper-width': `${activePaperSpec.widthMm}mm`,
                  '--sp-paper-height': `${activePaperSpec.heightMm}mm`,
                  '--sp-paper-print-height': `${Math.max(50, activePaperSpec.heightMm - 1)}mm`,
                  '--sp-paper-padding': activePaperSpec.printPaddingMm,
                } as React.CSSProperties
              }
              className="sp-print-sheet text-[#0f172a]"
            >
              {/* Kop Surat Resmi Perusahaan (Simetris) */}
              <header className="pb-3">
                <div
                  className={
                    showLogo && companyLogo
                      ? 'grid grid-cols-[68px_1fr_68px] items-center gap-3'
                      : 'flex flex-col items-center'
                  }
                >
                  {showLogo && companyLogo && (
                    <div className="w-[68px] h-[68px] flex items-center justify-center">
                      <img
                        src={companyLogo}
                        alt={companyHeaderName || 'Logo Perusahaan'}
                        referrerPolicy="no-referrer"
                        className="max-w-full max-h-full object-contain"
                      />
                    </div>
                  )}

                  <div className="text-center">
                    <div className="text-[20px] font-bold uppercase tracking-[0.03em] leading-tight text-black">
                      {companyHeaderName || 'Nama Perusahaan'}
                    </div>
                    {companyHeaderAddress && (
                      <div className="text-[12px] leading-[1.42] text-[#1e293b] mt-1">
                        {companyHeaderAddress}
                      </div>
                    )}
                    {(() => {
                      const previewKopLicense = sanitizeSpLicense(
                        companyHeaderLicense,
                        settings.companyProfile?.nib
                      );
                      return (
                        previewKopLicense && (
                          <div className="text-[11.5px] font-semibold leading-snug tracking-[0.015em] text-[#0f172a] mt-0.5">
                            {previewKopLicense}
                          </div>
                        )
                      );
                    })()}
                  </div>

                  {showLogo && companyLogo && <div aria-hidden="true" className="w-[68px]" />}
                </div>
              </header>

              {/* Garis Pemisah Kop Surat Ganda (Standar Tata Naskah Dinas Perusahaan) */}
              <div className="w-full mb-7">
                <div style={{ borderBottom: '2.5px solid #1e3a5f' }} className="w-full" />
                <div style={{ borderBottom: '0.85px solid #1e3a5f', marginTop: '2.5px' }} className="w-full" />
              </div>

              {/* Judul & Nomor Surat (Rata Tengah Resmi) */}
              <div className="text-center mb-6">
                <div className="inline-block border-b-[1.5px] border-black pb-0.5 px-2 text-[15.5px] font-bold uppercase tracking-[0.06em] leading-snug text-black">
                  {title || 'Surat Peringatan'}
                </div>
                <div className="text-[12.5px] font-medium text-black mt-1.5 tracking-[0.01em] tabular-nums">
                  {/^no\.?\s|^nomor\s*[:.]/i.test((letterNumber || '').trim())
                    ? letterNumber
                    : `Nomor : ${letterNumber || '-'}`}
                </div>
              </div>

              {/* Pembuka & Identitas Penerima (Titik Dua Sejajar Rapi) */}
              <div className="text-[13px] leading-[1.62] text-black">
                <p className="text-justify">{recipientIntro || DEFAULT_RECIPIENT_INTRO}</p>
                <div className="mt-2.5 pl-6 space-y-1">
                  <div className="flex items-baseline">
                    <span className="w-[108px] shrink-0">Nama</span>
                    <span className="w-[14px] shrink-0">:</span>
                    <span className="font-bold text-black">
                      {employeeName || '........................................'}
                    </span>
                  </div>
                  <div className="flex items-baseline">
                    <span className="w-[108px] shrink-0">Jabatan</span>
                    <span className="w-[14px] shrink-0">:</span>
                    <span>{employeePosition || '........................................'}</span>
                  </div>
                </div>
              </div>

              {/* Daftar Poin Pelanggaran (Hanging Indent Rapi) */}
              <div className="mt-5 text-[13px] leading-[1.62] text-black">
                <p className="text-justify">{violationsIntro || DEFAULT_VIOLATIONS_INTRO}</p>
                <div className="mt-2.5 pl-6 space-y-1.5 text-justify">
                  {cleanPreviewViolations.length > 0 ? (
                    cleanPreviewViolations.map((point, index) => (
                      <div key={index} className="flex items-start">
                        <span className="w-6 shrink-0 font-semibold tabular-nums">
                          {index + 1}.
                        </span>
                        <span className="flex-1">{point}</span>
                      </div>
                    ))
                  ) : (
                    <div className="italic text-slate-400">
                      (Belum ada poin pelanggaran yang ditambahkan)
                    </div>
                  )}
                </div>
              </div>

              {/* Paragraf Penutup (Rata Kanan-Kiri) */}
              <div className="mt-5 text-[13px] leading-[1.65] text-black space-y-3 text-justify">
                <p>{closingParagraph1 || DEFAULT_CLOSING_1}</p>
                <p>{closingParagraph2 || DEFAULT_CLOSING_2}</p>
              </div>

              {/* Blok Tempat, Tanggal & Tanda Tangan 2 Kolom Sejajar (Rata Tengah) */}
              <div className="mt-12 grid grid-cols-2 gap-10 text-[13px] leading-[1.5] text-black">
                <div className="flex justify-start pl-2">
                  <div className="flex flex-col items-center text-center min-w-[210px]">
                    <div aria-hidden="true" className="mb-1 opacity-0 select-none">
                      {formattedDateLine}
                    </div>
                    <div className="font-bold">
                      {recipientSignLabel || 'Penerima SP'}
                    </div>
                    <div className="h-[74px]" />
                    <div className="font-bold border-b border-black min-w-[190px] px-2 pb-0.5">
                      {employeeName || '........................'}
                    </div>
                    <div className="text-[11px] text-[#334155] mt-0.5">
                      Karyawan Yang Bersangkutan
                    </div>
                  </div>
                </div>

                <div className="flex justify-end pr-2">
                  <div className="flex flex-col items-center text-center min-w-[210px]">
                    <div className="mb-1">{formattedDateLine}</div>
                    <div className="font-bold">
                      {issuerSignLabel || 'Pembuat SP'}
                    </div>
                    <div className="h-[74px]" />
                    <div className="font-bold border-b border-black min-w-[190px] px-2 pb-0.5">
                      {issuerName || 'Owner'}
                    </div>
                    <div className="text-[11px] text-[#334155] mt-0.5">
                      {companyHeaderName || 'Manajemen Perusahaan'}
                    </div>
                  </div>
                </div>
              </div>

              {/* Footer Dokumen Internal Resmi */}
              <footer className="mt-auto pt-8">
                <div className="border-t border-slate-300 pt-2 flex items-center justify-between gap-4 text-[9.5px] text-slate-500">
                  <span>
                    {companyHeaderName || 'Perusahaan'} &middot; Dokumen Internal HRD (Bersifat Rahasia)
                  </span>
                  <span className="tabular-nums">{letterNumber || '-'}</span>
                </div>
              </footer>
            </div>
          </div>
        </div>
      </div>

      {/* Arsip Surat Peringatan */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4 no-print">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-100 pb-3.5">
          <div>
            <h3 className="font-display text-sm font-bold text-slate-900">
              Arsip Surat Peringatan Tersimpan
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Klik Muat untuk membuka surat di pratinjau, mengganti ukuran kertas, mencetak ulang, atau memperbarui isi surat.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={archiveSearch}
                onChange={(e) => setArchiveSearch(e.target.value)}
                placeholder="Cari nama, nomor SP, atau poin..."
                className="min-h-[36px] pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 w-56"
              />
            </div>

            <select
              value={archiveLevelFilter}
              onChange={(e) =>
                setArchiveLevelFilter(e.target.value as WarningLetterLevel | 'ALL')
              }
              className="min-h-[36px] px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none"
            >
              <option value="ALL">Semua Tingkat</option>
              <option value="SP-1">SP-1</option>
              <option value="SP-2">SP-2</option>
              <option value="SP-3">SP-3</option>
              <option value="Umum">Umum</option>
            </select>
          </div>
        </div>

        {loading && warningLetters.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500">
            Memuat arsip Surat Peringatan...
          </div>
        ) : filteredArchive.length === 0 ? (
          <div className="py-10 text-center space-y-1.5">
            <div className="text-sm font-semibold text-slate-700">
              {warningLetters.length === 0
                ? 'Belum ada Surat Peringatan yang tersimpan'
                : 'Tidak ada arsip SP yang cocok dengan filter'}
            </div>
            <p className="text-xs text-slate-500">
              {warningLetters.length === 0
                ? 'Gunakan form di atas untuk menyusun Surat Peringatan lalu klik "Simpan ke Arsip".'
                : 'Coba ubah kata kunci pencarian atau filter tingkat SP.'}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredArchive.map((wl) => {
              const isSelected = editingId === wl.id;
              return (
                <div
                  key={wl.id}
                  className={`py-3.5 px-3 -mx-3 rounded-xl flex flex-col md:flex-row md:items-center md:justify-between gap-3 transition-colors ${
                    isSelected ? 'bg-blue-50/70' : 'hover:bg-slate-50/80'
                  }`}
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className={`text-[10.5px] font-bold px-2 py-0.5 rounded border ${
                          wl.level === 'SP-3'
                            ? 'bg-red-50 text-red-700 border-red-200'
                            : wl.level === 'SP-2'
                              ? 'bg-orange-50 text-orange-700 border-orange-200'
                              : wl.level === 'SP-1'
                                ? 'bg-amber-50 text-amber-800 border-amber-200'
                                : 'bg-slate-100 text-slate-700 border-slate-200'
                        }`}
                      >
                        {wl.level}
                      </span>
                      <span className="font-mono text-xs font-semibold text-slate-900 tabular-nums">
                        {wl.letterNumber}
                      </span>
                      <span className="text-slate-300">&bull;</span>
                      <span className="text-xs font-bold text-slate-900">
                        {wl.employeeName}
                      </span>
                      {wl.employeePosition && (
                        <span className="text-xs text-slate-500">({wl.employeePosition})</span>
                      )}
                    </div>

                    <div className="text-[11.5px] text-slate-600 line-clamp-1">
                      {wl.violations.length} poin pelanggaran: {wl.violations.join('; ')}
                    </div>

                    <div className="text-[11px] text-slate-400 font-mono tabular-nums">
                      {wl.useBlankDate
                        ? `${wl.city}, tanggal kosong`
                        : `${wl.city}, ${wl.letterDate || '-'}`}
                      {wl.notes ? ` · Catatan: ${wl.notes}` : ''}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleLoadLetter(wl)}
                      className="min-h-[34px] px-3 py-1 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-xl whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>Muat &amp; Cetak</span>
                    </button>

                    {isAttendanceAdmin &&
                      (confirmDeleteId === wl.id ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void handleDeleteArchive(wl.id)}
                            disabled={deletingId === wl.id}
                            className="min-h-[34px] px-2.5 py-1 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-xl whitespace-nowrap cursor-pointer"
                          >
                            {deletingId === wl.id ? 'Menghapus...' : 'Ya, Hapus'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="min-h-[34px] px-2.5 py-1 text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-xl whitespace-nowrap cursor-pointer"
                          >
                            Batal
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            if (manageSpLocked) {
                              onRequestFeatureUnlock?.('sp-kelola');
                              return;
                            }
                            setConfirmDeleteId(wl.id);
                          }}
                          aria-label={`Hapus ${wl.letterNumber}`}
                          className="min-h-[34px] px-2.5 py-1 text-xs font-semibold text-red-600 bg-red-50 hover:bg-red-100 border border-red-200 rounded-xl whitespace-nowrap inline-flex items-center gap-1 cursor-pointer"
                        >
                          {manageSpLocked ? (
                            <Lock className="w-3.5 h-3.5 text-amber-500" />
                          ) : (
                            <Trash2 className="w-3.5 h-3.5" />
                          )}
                          <span>Hapus</span>
                        </button>
                      ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
