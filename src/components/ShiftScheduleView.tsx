import React, { useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRightLeft,
  Calendar,
  CalendarOff,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  FileImage,
  FileSpreadsheet,
  FileText,
  HeartPulse,
  Layers,
  Lock,
  MessageCircle,
  Moon,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Share2,
  Sun,
  Sunset,
  Trash2,
  Upload,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {
  AppSettings,
  AttendanceRecord,
  calculateDurationHours,
  Employee,
  FeatureAccessSnapshot,
  formatIndonesianDate,
  getActiveWeekDates,
  getDayOfWeekFromDateStr,
  getEmployeeScheduledShiftsForWeekday,
  getEmployeeWeeklyShiftSummary,
  getShiftMembersForWeekday,
  getTodayDateStr,
  HARI_MAP,
  HARI_WEEKDAYS,
  isEmployeeOffDay,
  isEmployeeOffOnShiftDay,
  isSubFeatureLocked,
  LockableFeatureKey,
  NavSection,
  ShiftConfig,
} from '../types';
import {
  createAttendanceRecord,
  deleteAttendanceRecord,
  updateAppSettings,
  updateAttendanceRecord,
  updateEmployee,
} from '../services/attendanceService';
import { exportShiftScheduleToExcel } from '../utils/excelShiftExport';
import {
  canNativeShareScheduleFile,
  copyScheduleImageToClipboard,
  exportShiftScheduleToJpg,
  formatWhatsAppShareUrl,
  GeneratedScheduleJpg,
  generateShiftScheduleJpg,
  triggerDownloadGeneratedJpg,
} from '../utils/jpgShiftExport';
import {
  compressImageFileToDataUrl,
  sanitizeProofPhotoDataUrl,
} from '../utils/imageCompression';
import {
  buildDailyScheduleBlocks,
  buildSickEmployeeMapByDate,
  groupEmployeesByPosition,
} from '../utils/shiftScheduleLayout';
import { Tilt3DCard } from './Tilt3DCard';
import { ReadOnlyModeBanner } from './ReadOnlyModeBanner';
import { recordExportPrintActivity } from '../services/activityLogService';

interface ShiftScheduleViewProps {
  employees: Employee[];
  attendanceRecords?: AttendanceRecord[];
  settings: AppSettings;
  loading: boolean;
  onRefresh: () => Promise<void>;
  onNavigate?: (nav: NavSection) => void;
  isAttendanceAdmin?: boolean;
  onRequestAttendanceAdmin?: () => void;
  canExportJpgWa?: boolean;
  onRequestExportJpgWaUnlock?: () => void;
  featureAccess?: FeatureAccessSnapshot | null;
  isSuperuser?: boolean;
  nowTick?: number;
  onRequestFeatureUnlock?: (key: LockableFeatureKey) => void;
}

type ShiftSubTab = 'harian' | 'roster' | 'mingguan' | 'preview';

interface ShiftVisualStyle {
  badgeBg: string;
  badgeText: string;
  badgeBorder: string;
  headerBg: string;
  accentBar: string;
  iconBg: string;
  iconText: string;
  cardRing: string;
  icon: 'sun' | 'sunset' | 'moon' | 'clock' | 'layers';
}

function getShiftVisualStyle(shiftName: string, index: number): ShiftVisualStyle {
  const lower = shiftName.toLowerCase();
  if (lower.includes('pagi')) {
    return {
      badgeBg: 'bg-amber-50',
      badgeText: 'text-amber-800',
      badgeBorder: 'border-amber-200',
      headerBg: 'bg-amber-50/60',
      accentBar: 'bg-amber-500',
      iconBg: 'bg-amber-100',
      iconText: 'text-amber-700',
      cardRing: 'ring-amber-400',
      icon: 'sun',
    };
  }
  if (lower.includes('siang') || lower.includes('sore')) {
    return {
      badgeBg: 'bg-indigo-50',
      badgeText: 'text-indigo-800',
      badgeBorder: 'border-indigo-200',
      headerBg: 'bg-indigo-50/60',
      accentBar: 'bg-indigo-600',
      iconBg: 'bg-indigo-100',
      iconText: 'text-indigo-700',
      cardRing: 'ring-indigo-400',
      icon: 'sunset',
    };
  }
  if (lower.includes('malam')) {
    return {
      badgeBg: 'bg-slate-100',
      badgeText: 'text-slate-800',
      badgeBorder: 'border-slate-300',
      headerBg: 'bg-slate-100/80',
      accentBar: 'bg-slate-800',
      iconBg: 'bg-slate-200',
      iconText: 'text-slate-800',
      cardRing: 'ring-slate-500',
      icon: 'moon',
    };
  }
  if (lower.includes('reguler') || index === 1) {
    return {
      badgeBg: 'bg-blue-50',
      badgeText: 'text-blue-800',
      badgeBorder: 'border-blue-200',
      headerBg: 'bg-blue-50/60',
      accentBar: 'bg-blue-700',
      iconBg: 'bg-blue-100',
      iconText: 'text-blue-700',
      cardRing: 'ring-blue-400',
      icon: 'clock',
    };
  }
  return {
    badgeBg: 'bg-teal-50',
    badgeText: 'text-teal-800',
    badgeBorder: 'border-teal-200',
    headerBg: 'bg-teal-50/60',
    accentBar: 'bg-teal-600',
    iconBg: 'bg-teal-100',
    iconText: 'text-teal-700',
    cardRing: 'ring-teal-400',
    icon: 'layers',
  };
}

function renderShiftIcon(icon: ShiftVisualStyle['icon'], className = 'w-4 h-4') {
  switch (icon) {
    case 'sun':
      return <Sun className={className} />;
    case 'sunset':
      return <Sunset className={className} />;
    case 'moon':
      return <Moon className={className} />;
    case 'clock':
      return <Clock className={className} />;
    default:
      return <Layers className={className} />;
  }
}

function shiftDateByDays(dateStr: string, deltaDays: number): string {
  const parts = dateStr.split('-').map(Number);
  const base =
    parts.length === 3 && !parts.some(isNaN)
      ? new Date(parts[0], parts[1] - 1, parts[2] + deltaDays)
      : new Date();
  return `${base.getFullYear()}-${String(base.getMonth() + 1).padStart(2, '0')}-${String(
    base.getDate()
  ).padStart(2, '0')}`;
}

export const ShiftScheduleView: React.FC<ShiftScheduleViewProps> = ({
  employees,
  attendanceRecords = [],
  settings,
  loading,
  onRefresh,
  onNavigate,
  isAttendanceAdmin = false,
  onRequestAttendanceAdmin,
  canExportJpgWa = true,
  onRequestExportJpgWaUnlock,
  featureAccess = null,
  isSuperuser = false,
  nowTick,
  onRequestFeatureUnlock,
}) => {
  const isShiftEditLocked = isSubFeatureLocked(
    'jadwal-shift-edit',
    featureAccess,
    isSuperuser,
    nowTick
  );
  const isJpgWaLocked =
    featureAccess != null
      ? isSubFeatureLocked('ekspor-jpg-wa', featureAccess, isSuperuser, nowTick)
      : !canExportJpgWa;
  const today = getTodayDateStr();
  const [selectedWeekRefDate, setSelectedWeekRefDate] = useState<string>(() => getTodayDateStr());
  const activeWeekDates = useMemo(
    () => getActiveWeekDates(selectedWeekRefDate),
    [selectedWeekRefDate]
  );
  const currentCalendarWeekDates = useMemo(() => getActiveWeekDates(today), [today]);
  const isViewingCurrentWeek = activeWeekDates[1] === currentCalendarWeekDates[1];
  const sickMapByDate = useMemo(
    () => buildSickEmployeeMapByDate(attendanceRecords),
    [attendanceRecords]
  );
  const todayWeekday = useMemo(() => {
    const parts = today.split('-').map(Number);
    if (parts.length !== 3 || parts.some(isNaN)) return new Date().getDay();
    return new Date(parts[0], parts[1] - 1, parts[2]).getDay();
  }, [today]);

  const [subTab, setSubTab] = useState<ShiftSubTab>('harian');
  const [previewFormat, setPreviewFormat] = useState<'cetak' | 'karyawan'>('cetak');
  const [selectedWeekdayFilter, setSelectedWeekdayFilter] = useState<'ALL' | number>('ALL');
  const [mobileWeeklyDayFilter, setMobileWeeklyDayFilter] = useState<'ALL' | number>(() => todayWeekday);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [departmentFilter, setDepartmentFilter] = useState<string>('ALL');
  const [shiftFilter, setShiftFilter] = useState<string>('ALL');

  const [busyDailyKey, setBusyDailyKey] = useState<string | null>(null);
  const [exportingExcel, setExportingExcel] = useState<boolean>(false);
  const [exportingJpg, setExportingJpg] = useState<boolean>(false);
  const [printOverrideDayIndex, setPrintOverrideDayIndex] = useState<number | null>(null);
  const [bannerMessage, setBannerMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [waShareModal, setWaShareModal] = useState<{
    loading: boolean;
    generated: GeneratedScheduleJpg | null;
    phone: string;
    copiedImage: boolean;
    nativeStatus: string | null;
    dayLabel: string;
    format: 'cetak' | 'karyawan';
    error: string | null;
  } | null>(null);
  const activeWaPreviewUrlRef = useRef<string | null>(null);

  useEffect(() => {
    const handleAfterPrint = () => {
      setPrintOverrideDayIndex(null);
    };
    window.addEventListener('afterprint', handleAfterPrint);
    return () => {
      window.removeEventListener('afterprint', handleAfterPrint);
      if (activeWaPreviewUrlRef.current) {
        URL.revokeObjectURL(activeWaPreviewUrlRef.current);
        activeWaPreviewUrlRef.current = null;
      }
    };
  }, []);

  // Modal A: Atur Anggota Harian (per Shift + Hari Senin..Minggu)
  const [dailyModal, setDailyModal] = useState<{
    shift: ShiftConfig;
    dayIndex: number;
  } | null>(null);
  const [dailyModalSelectedIds, setDailyModalSelectedIds] = useState<Set<string>>(new Set());
  const [dailyModalSearch, setDailyModalSearch] = useState<string>('');
  const [dailyModalApplyScope, setDailyModalApplyScope] = useState<'single' | 'weekdays' | 'all'>('single');
  const [dailyModalError, setDailyModalError] = useState<string | null>(null);
  const [savingDailyModal, setSavingDailyModal] = useState<boolean>(false);

  // Modal B: Salin Jadwal Satu Hari ke Hari Lain
  const [copyDaySource, setCopyDaySource] = useState<number | null>(null);
  const [copyDayTargets, setCopyDayTargets] = useState<Set<number>>(new Set());
  const [savingCopyDay, setSavingCopyDay] = useState<boolean>(false);

  // Modal 2: Buat / Edit Shift
  const [shiftFormOpen, setShiftFormOpen] = useState<boolean>(false);
  const [editingShift, setEditingShift] = useState<ShiftConfig | null>(null);
  const [shiftNameInput, setShiftNameInput] = useState<string>('');
  const [shiftStartInput, setShiftStartInput] = useState<string>('08:00');
  const [shiftEndInput, setShiftEndInput] = useState<string>('17:00');
  const [shiftToleranceInput, setShiftToleranceInput] = useState<number>(10);
  const [newShiftMemberIds, setNewShiftMemberIds] = useState<Set<string>>(new Set());
  const [newShiftMemberSearch, setNewShiftMemberSearch] = useState<string>('');
  const [savingShiftForm, setSavingShiftForm] = useState<boolean>(false);

  // Modal 3: Konfirmasi Hapus Shift
  const [deletingShift, setDeletingShift] = useState<ShiftConfig | null>(null);
  const [deleteTargetShiftId, setDeleteTargetShiftId] = useState<string>('');
  const [deletingBusy, setDeletingBusy] = useState<boolean>(false);

  // Modal 4: Pindah Hari Libur / Tanggal Libur
  const [moveOffModal, setMoveOffModal] = useState<{
    emp: Employee;
    sourceDayIndex: number;
    sourceDateStr: string;
    autoAddToDailyModal: boolean;
  } | null>(null);
  const [moveOffMode, setMoveOffMode] = useState<'hari' | 'tanggal'>('hari');
  const [moveTargetDayIndex, setMoveTargetDayIndex] = useState<number>(1);
  const [moveSourceCustomDate, setMoveSourceCustomDate] = useState<string>('');
  const [moveTargetCustomDate, setMoveTargetCustomDate] = useState<string>('');
  const [moveTargetShiftId, setMoveTargetShiftId] = useState<string>('');
  const [moveOffError, setMoveOffError] = useState<string | null>(null);
  const [savingMoveOff, setSavingMoveOff] = useState<boolean>(false);

  // Modal 5: Atur Karyawan Sakit (per tanggal)
  const [sickModalDate, setSickModalDate] = useState<string | null>(null);
  const [sickModalSearch, setSickModalSearch] = useState<string>('');
  const [sickModalDraftMap, setSickModalDraftMap] = useState<
    Record<
      string,
      {
        selected: boolean;
        sickNotePhoto: string;
        notes: string;
        photoBusy?: boolean;
        photoError?: string;
      }
    >
  >({});
  const [savingSickModal, setSavingSickModal] = useState<boolean>(false);
  const [sickModalError, setSickModalError] = useState<string | null>(null);
  const [sickModalFeedback, setSickModalFeedback] = useState<string | null>(null);
  const [quickTogglingSickEmpId, setQuickTogglingSickEmpId] = useState<string | null>(null);
  const [sickPhotoPreview, setSickPhotoPreview] = useState<{
    title: string;
    subtitle: string;
    photoUrl: string;
  } | null>(null);

  const shifts = settings.shifts;

  const activeEmployees = useMemo(
    () =>
      employees
        .filter((e) => e.active)
        .sort((a, b) => a.name.localeCompare(b.name, 'id')),
    [employees]
  );

  const departments = useMemo(() => {
    const set = new Set<string>();
    activeEmployees.forEach((e) => {
      if (e.department) set.add(e.department);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'id'));
  }, [activeEmployees]);

  const filteredEmployees = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeEmployees.filter((emp) => {
      if (departmentFilter !== 'ALL' && emp.department !== departmentFilter) {
        return false;
      }
      if (q) {
        const weeklySummary = getEmployeeWeeklyShiftSummary(emp.id, shifts);
        const scheduledHit = weeklySummary.uniqueShiftNames.some((n) =>
          n.toLowerCase().includes(q)
        );
        const hit =
          emp.name.toLowerCase().includes(q) ||
          emp.employeeCode.toLowerCase().includes(q) ||
          emp.department.toLowerCase().includes(q) ||
          emp.position.toLowerCase().includes(q) ||
          scheduledHit;
        if (!hit) return false;
      }
      return true;
    });
  }, [activeEmployees, departmentFilter, searchQuery, shifts]);

  const shiftSummaries = useMemo(() => {
    const activeIds = new Set(activeEmployees.map((e) => e.id));
    const todaySickMap = sickMapByDate.get(today);
    return shifts.map((shift, idx) => {
      const weeklyMemberIdSet = new Set<string>();
      for (const day of HARI_WEEKDAYS) {
        const { members } = getShiftMembersForWeekday(shift, day.index, activeEmployees);
        for (const m of members) {
          if (activeIds.has(m.id)) weeklyMemberIdSet.add(m.id);
        }
      }
      const todayDaily = getShiftMembersForWeekday(shift, todayWeekday, activeEmployees);
      const offToday = todayDaily.members.filter(
        (e) => isEmployeeOffDay(e, today).isOff
      ).length;
      const sickToday = todayDaily.members.filter(
        (e) => !isEmployeeOffDay(e, today).isOff && Boolean(todaySickMap?.has(e.id))
      ).length;
      const onDutyToday = Math.max(0, todayDaily.members.length - offToday - sickToday);
      return {
        shift,
        style: getShiftVisualStyle(shift.name, idx),
        weeklyUniqueCount: weeklyMemberIdSet.size,
        todayAssignedCount: onDutyToday,
        onDutyToday,
        offToday,
        sickToday,
        durationHours: calculateDurationHours(shift.startTime, shift.endTime),
      };
    });
  }, [shifts, activeEmployees, today, todayWeekday, sickMapByDate]);

  const visibleShiftSummaries = useMemo(() => {
    if (shiftFilter === 'ALL') return shiftSummaries;
    return shiftSummaries.filter((item) => item.shift.id === shiftFilter);
  }, [shiftSummaries, shiftFilter]);

  const visibleWeekdays = useMemo(() => {
    if (selectedWeekdayFilter === 'ALL') return HARI_WEEKDAYS;
    return HARI_WEEKDAYS.filter((d) => d.index === selectedWeekdayFilter);
  }, [selectedWeekdayFilter]);

  const printBlocks = useMemo(() => {
    const targetDays =
      printOverrideDayIndex !== null
        ? HARI_WEEKDAYS.filter((d) => d.index === printOverrideDayIndex)
        : visibleWeekdays;
    return buildDailyScheduleBlocks({
      shifts,
      employees: activeEmployees,
      days: targetDays,
      attendanceRecords,
      referenceDateStr: selectedWeekRefDate,
    });
  }, [
    shifts,
    activeEmployees,
    visibleWeekdays,
    printOverrideDayIndex,
    attendanceRecords,
    selectedWeekRefDate,
  ]);

  const previewQaStats = useMemo(() => {
    let totalAssignedSlots = 0;
    let totalOffSlots = 0;
    let totalSickSlots = 0;
    const unscheduledItems: { dayLabel: string; employeeNames: string[] }[] = [];

    for (const day of visibleWeekdays) {
      const weekDateStr = activeWeekDates[day.index];
      const sickOnDayMap = weekDateStr ? sickMapByDate.get(weekDateStr) : undefined;
      const assignedIds = new Set<string>();
      for (const s of shifts) {
        const { members } = getShiftMembersForWeekday(s, day.index, activeEmployees);
        members.forEach((m) => {
          const isOff = isEmployeeOffOnShiftDay(m, day.index, weekDateStr).isOff;
          const isSick = !isOff && Boolean(sickOnDayMap?.has(m.id));
          if (!isOff && !isSick) {
            assignedIds.add(m.id);
          }
        });
      }
      totalAssignedSlots += assignedIds.size;
      const offEmps = activeEmployees.filter(
        (e) => isEmployeeOffOnShiftDay(e, day.index, weekDateStr).isOff
      );
      totalOffSlots += offEmps.length;
      const sickEmps = activeEmployees.filter(
        (e) =>
          !isEmployeeOffOnShiftDay(e, day.index, weekDateStr).isOff &&
          Boolean(sickOnDayMap?.has(e.id))
      );
      totalSickSlots += sickEmps.length;
      const unscheduled = activeEmployees
        .filter(
          (e) =>
            !isEmployeeOffOnShiftDay(e, day.index, weekDateStr).isOff &&
            !sickOnDayMap?.has(e.id) &&
            !assignedIds.has(e.id)
        )
        .map((e) => e.name);
      if (unscheduled.length > 0) {
        unscheduledItems.push({ dayLabel: day.label, employeeNames: unscheduled });
      }
    }

    return {
      dayCount: visibleWeekdays.length,
      totalAssignedSlots,
      totalOffSlots,
      totalSickSlots,
      unscheduledItems,
      totalUnscheduledSlots: unscheduledItems.reduce(
        (acc, item) => acc + item.employeeNames.length,
        0
      ),
    };
  }, [visibleWeekdays, shifts, activeEmployees, activeWeekDates, sickMapByDate]);

  const openPreviewForDay = (dayIndex?: number) => {
    if (typeof dayIndex === 'number') {
      setSelectedWeekdayFilter(dayIndex);
    }
    setSubTab('preview');
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const showToast = (msg: string) => {
    setErrorMessage(null);
    setBannerMessage(msg);
  };

  // Daily roster modal handlers
  const openDailyMemberModal = (shift: ShiftConfig, dayIndex: number) => {
    if (isShiftEditLocked) {
      onRequestFeatureUnlock?.('jadwal-shift-edit');
      return;
    }
    if (!isAttendanceAdmin) {
      setErrorMessage(
        'Mode Biasa hanya dapat melihat jadwal. Masuk Mode Admin Absensi untuk mengubah anggota shift.'
      );
      return;
    }
    const weekDateStr = activeWeekDates[dayIndex];
    const sickOnDayMap = weekDateStr ? sickMapByDate.get(weekDateStr) : undefined;
    const { members } = getShiftMembersForWeekday(shift, dayIndex, activeEmployees);
    const eligibleMembers = members.filter(
      (m) =>
        !isEmployeeOffOnShiftDay(m, dayIndex, weekDateStr).isOff &&
        !sickOnDayMap?.has(m.id)
    );
    setDailyModal({ shift, dayIndex });
    setDailyModalSelectedIds(new Set(eligibleMembers.map((m) => m.id)));
    setDailyModalSearch('');
    setDailyModalApplyScope('single');
    setDailyModalError(null);
    setErrorMessage(null);
  };

  const openMoveOffModal = (
    emp: Employee,
    dayIndex: number,
    options?: { autoAddToDailyModal?: boolean; preferredShiftId?: string }
  ) => {
    if (isShiftEditLocked) {
      onRequestFeatureUnlock?.('jadwal-shift-edit');
      return;
    }
    if (!isAttendanceAdmin) {
      setErrorMessage(
        'Mode Biasa hanya dapat melihat jadwal. Masuk Mode Admin Absensi untuk memindahkan hari/tanggal libur.'
      );
      return;
    }
    const sourceDateStr = activeWeekDates[dayIndex] || today;
    const offInfo = isEmployeeOffOnShiftDay(emp, dayIndex, sourceDateStr);
    const weekdayOrder = [1, 2, 3, 4, 5, 6, 0];
    const candidateDay =
      weekdayOrder.find((d) => d !== dayIndex && !emp.offDays.includes(d)) ??
      weekdayOrder.find((d) => d !== dayIndex) ??
      1;

    // Pick a sensible replacement date (first day in active week that is not already off, or +1 day)
    const candidateWeekDay = weekdayOrder.find((d) => {
      if (d === dayIndex) return false;
      const dtStr = activeWeekDates[d];
      return dtStr && !isEmployeeOffDay(emp, dtStr).isOff;
    });
    let fallbackTargetDate = candidateWeekDay ? activeWeekDates[candidateWeekDay] : '';
    if (!fallbackTargetDate) {
      const parts = sourceDateStr.split('-').map(Number);
      const dt =
        parts.length === 3 && !parts.some(isNaN)
          ? new Date(parts[0], parts[1] - 1, parts[2] + 1)
          : new Date();
      fallbackTargetDate = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(
        2,
        '0'
      )}-${String(dt.getDate()).padStart(2, '0')}`;
    }

    setMoveOffModal({
      emp,
      sourceDayIndex: dayIndex,
      sourceDateStr,
      autoAddToDailyModal: Boolean(options?.autoAddToDailyModal),
    });
    setMoveOffMode(offInfo.isCustomDateOff && !offInfo.isRoutineOff ? 'tanggal' : 'hari');
    setMoveTargetDayIndex(candidateDay);
    setMoveSourceCustomDate(sourceDateStr);
    setMoveTargetCustomDate(fallbackTargetDate);
    setMoveTargetShiftId(options?.preferredShiftId ?? '');
    setMoveOffError(null);
  };

  const handleConfirmMoveOff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!moveOffModal) return;

    const { emp, sourceDayIndex, sourceDateStr, autoAddToDailyModal } = moveOffModal;
    const weekdayOrder = [1, 2, 3, 4, 5, 6, 0];
    let nextOffDays = [...(emp.offDays || [])];
    let nextCustomDates = [...(emp.customOffDates || [])];
    const cleanupDayIndices = new Set<number>();
    let actionSummary = '';

    if (moveOffMode === 'hari') {
      if (moveTargetDayIndex === sourceDayIndex) {
        setMoveOffError('Pilih hari libur pengganti yang berbeda dari hari libur asal.');
        return;
      }
      if (emp.offDays.includes(moveTargetDayIndex)) {
        setMoveOffError(
          `Hari ${HARI_MAP[moveTargetDayIndex]?.label ?? ''} sudah merupakan hari libur rutin ${emp.name}.`
        );
        return;
      }

      nextOffDays = Array.from(
        new Set([
          ...nextOffDays.filter((d) => d !== sourceDayIndex),
          moveTargetDayIndex,
        ])
      ).sort((a, b) => weekdayOrder.indexOf(a) - weekdayOrder.indexOf(b));

      // Jika tanggal minggu ini pada hari asal juga tercatat di customOffDates, bersihkan agar benar-benar bisa masuk jadwal
      if (sourceDateStr && nextCustomDates.includes(sourceDateStr)) {
        nextCustomDates = nextCustomDates.filter((dt) => dt !== sourceDateStr);
      }

      cleanupDayIndices.add(moveTargetDayIndex);
      actionSummary = `Hari libur ${emp.name} dipindah dari ${HARI_MAP[sourceDayIndex]?.label ?? ''} ke ${HARI_MAP[moveTargetDayIndex]?.label ?? ''}`;
    } else {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(moveTargetCustomDate)) {
        setMoveOffError('Pilih tanggal libur pengganti yang valid.');
        return;
      }
      const srcDateToRemove = moveSourceCustomDate || sourceDateStr;
      if (moveTargetCustomDate === srcDateToRemove) {
        setMoveOffError('Tanggal libur pengganti harus berbeda dari tanggal asal.');
        return;
      }
      const targetDow = getDayOfWeekFromDateStr(moveTargetCustomDate);
      const willTargetRoutineConflict =
        nextOffDays.filter((d) => d !== sourceDayIndex).includes(targetDow) ||
        nextCustomDates.filter((dt) => dt !== srcDateToRemove).includes(moveTargetCustomDate);
      if (willTargetRoutineConflict) {
        setMoveOffError(
          `Tanggal ${formatIndonesianDate(moveTargetCustomDate)} sudah termasuk hari/tanggal libur ${emp.name}. Pilih tanggal masuk kerja lainnya.`
        );
        return;
      }

      // Lepas hari libur rutin pada hari asal bila ada, supaya tanggal asal benar-benar bisa dijadwalkan masuk
      if (nextOffDays.includes(sourceDayIndex)) {
        nextOffDays = nextOffDays.filter((d) => d !== sourceDayIndex);
      }
      if (srcDateToRemove) {
        nextCustomDates = nextCustomDates.filter((dt) => dt !== srcDateToRemove);
      }
      if (!nextCustomDates.includes(moveTargetCustomDate)) {
        nextCustomDates = [...nextCustomDates, moveTargetCustomDate].sort();
      }

      if (activeWeekDates[targetDow] === moveTargetCustomDate) {
        cleanupDayIndices.add(targetDow);
      }

      actionSummary = `Tanggal libur ${emp.name} dipindah dari ${formatIndonesianDate(
        srcDateToRemove
      )} ke ${formatIndonesianDate(moveTargetCustomDate)}`;
    }

    setSavingMoveOff(true);
    setMoveOffError(null);
    setErrorMessage(null);
    try {
      await updateEmployee(emp.id, {
        offDays: nextOffDays,
        customOffDates: nextCustomDates,
      });

      let shiftsChanged = false;
      let nextShifts = shifts.map((s) => {
        let updatedDaily = s.dailyMemberIds ? { ...s.dailyMemberIds } : undefined;
        cleanupDayIndices.forEach((cleanDay) => {
          const dKey = String(cleanDay);
          if (updatedDaily && Array.isArray(updatedDaily[dKey]) && updatedDaily[dKey].includes(emp.id)) {
            updatedDaily[dKey] = updatedDaily[dKey].filter((id) => id !== emp.id);
            shiftsChanged = true;
          }
        });
        return updatedDaily ? { ...s, dailyMemberIds: updatedDaily } : s;
      });

      let assignedShiftName = '';
      if (!autoAddToDailyModal && moveTargetShiftId) {
        const targetShift = nextShifts.find((s) => s.id === moveTargetShiftId);
        if (targetShift) {
          const dayKey = String(sourceDayIndex);
          nextShifts = nextShifts.map((s) => {
            const nextDaily = { ...(s.dailyMemberIds ?? {}) };
            const currentIds = Array.isArray(nextDaily[dayKey]) ? [...nextDaily[dayKey]] : [];
            if (s.id === targetShift.id) {
              if (!currentIds.includes(emp.id)) {
                currentIds.push(emp.id);
              }
              nextDaily[dayKey] = currentIds;
              shiftsChanged = true;
            } else if (currentIds.includes(emp.id)) {
              nextDaily[dayKey] = currentIds.filter((id) => id !== emp.id);
              shiftsChanged = true;
            }
            return { ...s, dailyMemberIds: nextDaily };
          });
          assignedShiftName = targetShift.name;
        }
      }

      if (shiftsChanged) {
        await updateAppSettings({ shifts: nextShifts });
      }

      await onRefresh();

      if (autoAddToDailyModal && dailyModal && dailyModal.dayIndex === sourceDayIndex) {
        setDailyModalSelectedIds((prev) => {
          const next = new Set(prev);
          next.add(emp.id);
          return next;
        });
        setDailyModalError(null);
      }

      setMoveOffModal(null);
      showToast(
        autoAddToDailyModal && dailyModal
          ? `${actionSummary}. ${emp.name} otomatis dicentang ke ${dailyModal.shift.name} — klik "Simpan Jadwal Harian" untuk menyimpan.`
          : assignedShiftName
            ? `${actionSummary} dan langsung dimasukkan ke ${assignedShiftName} (${HARI_MAP[sourceDayIndex]?.label ?? ''}).`
            : `${actionSummary}. Sekarang ${emp.name} sudah dapat masuk jadwal hari ${HARI_MAP[sourceDayIndex]?.label ?? ''}.`
      );
    } catch (err) {
      setMoveOffError(
        err instanceof Error ? err.message : 'Gagal memindahkan jadwal libur karyawan.'
      );
    } finally {
      setSavingMoveOff(false);
    }
  };

  // Build draft map for Atur Karyawan Sakit modal on a target YYYY-MM-DD date
  const initSickModalDraftForDate = (dateStr: string) => {
    const daySickMap = sickMapByDate.get(dateStr);
    const nextDraft: Record<
      string,
      {
        selected: boolean;
        sickNotePhoto: string;
        notes: string;
        photoBusy?: boolean;
        photoError?: string;
      }
    > = {};
    for (const emp of activeEmployees) {
      const rec = daySickMap?.get(emp.id);
      nextDraft[emp.id] = {
        selected: Boolean(rec),
        sickNotePhoto: rec?.sickNotePhoto ? sanitizeProofPhotoDataUrl(rec.sickNotePhoto) : '',
        notes: rec?.notes || '',
      };
    }
    setSickModalDraftMap(nextDraft);
  };

  const openSickModal = (dateStr?: string) => {
    if (isShiftEditLocked) {
      onRequestFeatureUnlock?.('jadwal-shift-edit');
      return;
    }
    if (!isAttendanceAdmin) {
      setErrorMessage(
        'Mode Biasa hanya dapat melihat jadwal. Masuk Mode Admin Absensi untuk mengatur karyawan yang sakit.'
      );
      return;
    }
    const resolvedDate =
      dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? dateStr : today;
    setSickModalDate(resolvedDate);
    setSickModalSearch('');
    setSickModalError(null);
    setSickModalFeedback(null);
    initSickModalDraftForDate(resolvedDate);
  };

  const handleChangeSickModalDate = (nextDate: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) return;
    setSickModalDate(nextDate);
    setSickModalError(null);
    setSickModalFeedback(null);
    initSickModalDraftForDate(nextDate);
  };

  const handleSickDraftPhotoUpload = async (
    empId: string,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setSickModalDraftMap((prev) => ({
      ...prev,
      [empId]: {
        ...(prev[empId] || { selected: true, sickNotePhoto: '', notes: '' }),
        selected: true,
        photoBusy: true,
        photoError: undefined,
      },
    }));
    try {
      const compressed = await compressImageFileToDataUrl(file);
      setSickModalDraftMap((prev) => ({
        ...prev,
        [empId]: {
          ...(prev[empId] || { selected: true, sickNotePhoto: '', notes: '' }),
          selected: true,
          sickNotePhoto: compressed,
          photoBusy: false,
          photoError: undefined,
        },
      }));
    } catch (err) {
      setSickModalDraftMap((prev) => ({
        ...prev,
        [empId]: {
          ...(prev[empId] || { selected: true, sickNotePhoto: '', notes: '' }),
          photoBusy: false,
          photoError:
            err instanceof Error ? err.message : 'Gagal memproses foto surat sakit.',
        },
      }));
    }
  };

  const persistSickModalDate = async (advanceToNextDay: boolean) => {
    if (!sickModalDate) return;
    const isAnyPhotoBusy = Object.values(sickModalDraftMap).some((d) =>
      Boolean(d?.photoBusy)
    );
    if (isAnyPhotoBusy) {
      setSickModalError(
        'Tunggu proses kompresi foto surat sakit selesai sebelum menyimpan.'
      );
      return;
    }

    setSavingSickModal(true);
    setSickModalError(null);
    setSickModalFeedback(null);
    setErrorMessage(null);
    try {
      let createdOrUpdatedCount = 0;
      let removedCount = 0;
      let withLetterCount = 0;
      let withoutLetterCount = 0;
      const selectedSickIds = new Set<string>();

      for (const emp of activeEmployees) {
        const draft = sickModalDraftMap[emp.id];
        if (!draft) continue;
        const existingRec = attendanceRecords.find(
          (r) => r.employeeId === emp.id && r.date === sickModalDate
        );

        if (draft.selected) {
          selectedSickIds.add(emp.id);
          const cleanPhoto = sanitizeProofPhotoDataUrl(draft.sickNotePhoto);
          const cleanNotes = (draft.notes || '').trim().slice(0, 300);
          if (cleanPhoto) withLetterCount += 1;
          else withoutLetterCount += 1;

          if (existingRec && existingRec.status === 'sakit') {
            const prevPhoto = sanitizeProofPhotoDataUrl(existingRec.sickNotePhoto);
            const prevNotes = (existingRec.notes || '').trim();
            if (prevPhoto !== cleanPhoto || prevNotes !== cleanNotes) {
              await updateAttendanceRecord(existingRec.id, {
                status: 'sakit',
                sickNotePhoto: cleanPhoto,
                notes: cleanNotes,
              });
              createdOrUpdatedCount += 1;
            }
          } else if (existingRec) {
            await updateAttendanceRecord(existingRec.id, {
              status: 'sakit',
              shiftName: '',
              checkIn: '',
              checkOut: '',
              overtimeHours: 0,
              sickNotePhoto: cleanPhoto,
              notes: cleanNotes,
            });
            createdOrUpdatedCount += 1;
          } else {
            await createAttendanceRecord({
              employeeId: emp.id,
              date: sickModalDate,
              status: 'sakit',
              shiftName: '',
              checkIn: '',
              checkOut: '',
              overtimeHours: 0,
              notes: cleanNotes,
              sickNotePhoto: cleanPhoto,
            });
            createdOrUpdatedCount += 1;
          }
        } else if (existingRec && existingRec.status === 'sakit') {
          await deleteAttendanceRecord(existingRec.id);
          removedCount += 1;
        }
      }

      if (dailyModal && activeWeekDates[dailyModal.dayIndex] === sickModalDate) {
        setDailyModalSelectedIds((prev) => {
          const next = new Set(prev);
          selectedSickIds.forEach((id) => next.delete(id));
          return next;
        });
      }

      await onRefresh();
      const savedDate = sickModalDate;
      const totalSickSelected = selectedSickIds.size;

      if (advanceToNextDay) {
        const nextDate = shiftDateByDays(savedDate, 1);
        setSickModalDate(nextDate);
        // Build draft directly from latest selected state + existing sickMap for nextDate
        const nextSickMap = sickMapByDate.get(nextDate);
        const nextDraft: typeof sickModalDraftMap = {};
        for (const emp of activeEmployees) {
          const rec = nextSickMap?.get(emp.id);
          nextDraft[emp.id] = {
            selected: Boolean(rec),
            sickNotePhoto: rec?.sickNotePhoto ? sanitizeProofPhotoDataUrl(rec.sickNotePhoto) : '',
            notes: rec?.notes || '',
          };
        }
        setSickModalDraftMap(nextDraft);
        setSickModalFeedback(
          `Jadwal sakit ${formatIndonesianDate(savedDate)} tersimpan (${totalSickSelected} karyawan). Sekarang mengatur ${formatIndonesianDate(nextDate)}.`
        );
      } else {
        setSickModalDate(null);
        showToast(
          totalSickSelected > 0
            ? `Jadwal sakit ${formatIndonesianDate(savedDate)} disimpan: ${totalSickSelected} karyawan (${withLetterCount} dengan surat, ${withoutLetterCount} tanpa surat).`
            : createdOrUpdatedCount === 0 && removedCount === 0
              ? `Tidak ada perubahan data sakit pada ${formatIndonesianDate(savedDate)}.`
              : `Status sakit pada ${formatIndonesianDate(savedDate)} dibersihkan (${removedCount} karyawan kembali masuk jadwal).`
        );
      }
    } catch (err) {
      setSickModalError(
        err instanceof Error ? err.message : 'Gagal menyimpan daftar karyawan sakit.'
      );
    } finally {
      setSavingSickModal(false);
    }
  };

  const handleSaveSickModal = async (e: React.FormEvent) => {
    e.preventDefault();
    await persistSickModalDate(false);
  };

  const handleQuickToggleSick = async (
    emp: Employee,
    dateStr: string,
    makeSick: boolean,
    initialNotes = ''
  ) => {
    if (isShiftEditLocked) {
      onRequestFeatureUnlock?.('jadwal-shift-edit');
      return;
    }
    if (!isAttendanceAdmin || !dateStr) return;
    setQuickTogglingSickEmpId(emp.id);
    setDailyModalError(null);
    setErrorMessage(null);
    try {
      const existingRec = attendanceRecords.find(
        (r) => r.employeeId === emp.id && r.date === dateStr
      );
      if (makeSick) {
        const cleanNotes = initialNotes.trim().slice(0, 300);
        if (existingRec) {
          await updateAttendanceRecord(existingRec.id, {
            status: 'sakit',
            shiftName: '',
            checkIn: '',
            checkOut: '',
            overtimeHours: 0,
            notes: cleanNotes || existingRec.notes || '',
            sickNotePhoto: existingRec.sickNotePhoto || '',
          });
        } else {
          await createAttendanceRecord({
            employeeId: emp.id,
            date: dateStr,
            status: 'sakit',
            shiftName: '',
            checkIn: '',
            checkOut: '',
            overtimeHours: 0,
            notes: cleanNotes,
            sickNotePhoto: '',
          });
        }
        if (dailyModal && activeWeekDates[dailyModal.dayIndex] === dateStr) {
          setDailyModalSelectedIds((prev) => {
            const next = new Set(prev);
            next.delete(emp.id);
            return next;
          });
        }
        await onRefresh();
        showToast(
          `${emp.name} ditandai sakit pada ${formatIndonesianDate(dateStr)} dan dikeluarkan dari jadwal shift hari tersebut.`
        );
      } else if (existingRec && existingRec.status === 'sakit') {
        await deleteAttendanceRecord(existingRec.id);
        await onRefresh();
        showToast(
          `Status sakit ${emp.name} pada ${formatIndonesianDate(dateStr)} dibatalkan. Karyawan kini bisa masuk jadwal shift.`
        );
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Gagal memperbarui status sakit karyawan.';
      setDailyModalError(msg);
      setErrorMessage(msg);
    } finally {
      setQuickTogglingSickEmpId(null);
    }
  };

  const dailyModalFilteredEmployees = useMemo(() => {
    const q = dailyModalSearch.trim().toLowerCase();
    return activeEmployees.filter((emp) => {
      if (!q) return true;
      return (
        emp.name.toLowerCase().includes(q) ||
        emp.employeeCode.toLowerCase().includes(q) ||
        emp.position.toLowerCase().includes(q) ||
        emp.department.toLowerCase().includes(q)
      );
    });
  }, [activeEmployees, dailyModalSearch]);

  const dailyModalGroupedEmployees = useMemo(
    () => groupEmployeesByPosition(dailyModalFilteredEmployees),
    [dailyModalFilteredEmployees]
  );

  // Map employeeId -> array of conflicting other shift labels across target days (anti double shift)
  const dailyOtherShiftMap = useMemo(() => {
    const result = new Map<string, string[]>();
    if (!dailyModal) return result;
    const targetDays: number[] =
      dailyModalApplyScope === 'all'
        ? [1, 2, 3, 4, 5, 6, 0]
        : dailyModalApplyScope === 'weekdays'
          ? [1, 2, 3, 4, 5, 6]
          : [dailyModal.dayIndex];

    for (const s of shifts) {
      if (s.id === dailyModal.shift.id) continue;
      for (const d of targetDays) {
        const { members } = getShiftMembersForWeekday(s, d, activeEmployees);
        for (const m of members) {
          const prev = result.get(m.id) ?? [];
          const label =
            targetDays.length === 1 ? s.name : `${s.name} (${HARI_MAP[d]?.short ?? ''})`;
          if (!prev.includes(label)) {
            prev.push(label);
            result.set(m.id, prev);
          }
        }
      }
    }
    return result;
  }, [dailyModal, dailyModalApplyScope, shifts, activeEmployees]);

  const dailyOffEmployeesOnModalDay = useMemo(() => {
    if (!dailyModal) return [];
    const weekDateStr = activeWeekDates[dailyModal.dayIndex];
    return activeEmployees.filter(
      (emp) => isEmployeeOffOnShiftDay(emp, dailyModal.dayIndex, weekDateStr).isOff
    );
  }, [dailyModal, activeEmployees, activeWeekDates]);

  const dailySickEmployeesOnModalDay = useMemo(() => {
    if (!dailyModal) return [];
    const weekDateStr = activeWeekDates[dailyModal.dayIndex];
    const sickOnDayMap = weekDateStr ? sickMapByDate.get(weekDateStr) : undefined;
    if (!sickOnDayMap) return [];
    return activeEmployees
      .filter(
        (emp) =>
          !isEmployeeOffOnShiftDay(emp, dailyModal.dayIndex, weekDateStr).isOff &&
          sickOnDayMap.has(emp.id)
      )
      .map((emp) => ({
        emp,
        record: sickOnDayMap.get(emp.id)!,
      }));
  }, [dailyModal, activeEmployees, activeWeekDates, sickMapByDate]);

  const handleSaveDailyModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dailyModal) return;

    const targetDays: number[] =
      dailyModalApplyScope === 'all'
        ? [1, 2, 3, 4, 5, 6, 0]
        : dailyModalApplyScope === 'weekdays'
          ? [1, 2, 3, 4, 5, 6]
          : [dailyModal.dayIndex];

    const empById = new Map<string, Employee>(activeEmployees.map((emp) => [emp.id, emp]));
    const orderedSelectedIds = activeEmployees
      .filter((emp) => dailyModalSelectedIds.has(emp.id))
      .map((emp) => emp.id);

    // Block selecting employees who are OFF or Sakit on the primary modal day
    const modalDayDateStr = activeWeekDates[dailyModal.dayIndex];
    const modalSickMap = modalDayDateStr ? sickMapByDate.get(modalDayDateStr) : undefined;
    const offConflictsOnModalDay = orderedSelectedIds
      .map((empId) => empById.get(empId))
      .filter(
        (emp): emp is Employee =>
          Boolean(
            emp &&
              isEmployeeOffOnShiftDay(emp, dailyModal.dayIndex, modalDayDateStr).isOff
          )
      );
    if (offConflictsOnModalDay.length > 0) {
      const names = offConflictsOnModalDay.slice(0, 3).map((e) => e.name).join(', ');
      setDailyModalError(
        `Karyawan sedang libur pada hari ${HARI_MAP[dailyModal.dayIndex]?.label ?? ''}: ${names}. Tidak bisa masuk jadwal tanpa memindahkan hari/tanggal liburnya terlebih dahulu.`
      );
      return;
    }

    const sickConflictsOnModalDay = orderedSelectedIds
      .map((empId) => empById.get(empId))
      .filter((emp): emp is Employee => Boolean(emp && modalSickMap?.has(emp.id)));
    if (sickConflictsOnModalDay.length > 0) {
      const names = sickConflictsOnModalDay.slice(0, 3).map((e) => e.name).join(', ');
      setDailyModalError(
        `Karyawan sedang sakit pada hari ${HARI_MAP[dailyModal.dayIndex]?.label ?? ''}: ${names}. Otomatis tidak dimasukkan ke jadwal shift.`
      );
      return;
    }

    // Enforce anti-double-shift validation across every target day
    const conflicts: string[] = [];
    for (const empId of orderedSelectedIds) {
      const otherLabels = dailyOtherShiftMap.get(empId);
      if (otherLabels && otherLabels.length > 0) {
        const emp = empById.get(empId);
        if (emp) {
          conflicts.push(`${emp.name} (${otherLabels.join(', ')})`);
        }
      }
    }
    if (conflicts.length > 0) {
      const preview = conflicts.slice(0, 3).join('; ');
      const extra = conflicts.length > 3 ? ` dan ${conflicts.length - 3} lainnya` : '';
      setDailyModalError(
        `Tidak bisa double shift! Karyawan berikut sudah masuk shift lain: ${preview}${extra}. Keluarkan dari shift sebelumnya terlebih dahulu.`
      );
      return;
    }

    setSavingDailyModal(true);
    setDailyModalError(null);
    setErrorMessage(null);
    try {
      let skippedOffOnOtherDaysCount = 0;
      let skippedSickOnOtherDaysCount = 0;
      const nextShifts = shifts.map((s) => {
        if (s.id !== dailyModal.shift.id) return s;
        const nextDaily: Record<string, string[]> = { ...(s.dailyMemberIds ?? {}) };
        for (const d of targetDays) {
          const dayDateStr = activeWeekDates[d];
          const daySickMap = dayDateStr ? sickMapByDate.get(dayDateStr) : undefined;
          const eligibleForTargetDay = orderedSelectedIds.filter((empId) => {
            const emp = empById.get(empId);
            if (!emp) return false;
            const isOffOnTarget = isEmployeeOffOnShiftDay(emp, d, dayDateStr).isOff;
            if (isOffOnTarget) {
              skippedOffOnOtherDaysCount += 1;
              return false;
            }
            if (daySickMap?.has(empId)) {
              skippedSickOnOtherDaysCount += 1;
              return false;
            }
            return true;
          });
          nextDaily[String(d)] = eligibleForTargetDay;
        }
        return {
          ...s,
          dailyMemberIds: nextDaily,
        };
      });

      await updateAppSettings({ shifts: nextShifts });
      await onRefresh();
      const dayLabel = HARI_MAP[dailyModal.dayIndex]?.label ?? '';
      const shiftName = dailyModal.shift.name;
      setDailyModal(null);
      const skipNotes: string[] = [];
      if (skippedOffOnOtherDaysCount > 0) {
        skipNotes.push(`${skippedOffOnOtherDaysCount} slot hari libur dilewati otomatis`);
      }
      if (skippedSickOnOtherDaysCount > 0) {
        skipNotes.push(`${skippedSickOnOtherDaysCount} slot hari sakit dilewati otomatis`);
      }
      showToast(
        dailyModalApplyScope === 'single'
          ? `Jadwal ${shiftName} hari ${dayLabel} disimpan (${orderedSelectedIds.length} karyawan).`
          : `Jadwal ${shiftName} diterapkan ke ${targetDays.length} hari (${orderedSelectedIds.length} karyawan${
              skipNotes.length > 0 ? `, ${skipNotes.join(', ')}` : ''
            }).`
      );
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Gagal menyimpan jadwal shift harian.';
      setDailyModalError(msg);
      setErrorMessage(msg);
    } finally {
      setSavingDailyModal(false);
    }
  };

  const handleRemoveEmployeeFromDailyShift = async (
    shift: ShiftConfig,
    dayIndex: number,
    emp: Employee
  ) => {
    if (isShiftEditLocked) {
      onRequestFeatureUnlock?.('jadwal-shift-edit');
      return;
    }
    if (!isAttendanceAdmin) {
      setErrorMessage(
        'Mode Biasa hanya dapat melihat jadwal. Masuk Mode Admin Absensi untuk mengubah.'
      );
      return;
    }
    const lockKey = `${shift.id}__${dayIndex}`;
    setBusyDailyKey(lockKey);
    setErrorMessage(null);
    try {
      const { members } = getShiftMembersForWeekday(shift, dayIndex, activeEmployees);
      const nextIds = members.filter((m) => m.id !== emp.id).map((m) => m.id);
      const nextShifts = shifts.map((s) => {
        if (s.id !== shift.id) return s;
        return {
          ...s,
          dailyMemberIds: {
            ...(s.dailyMemberIds ?? {}),
            [String(dayIndex)]: nextIds,
          },
        };
      });
      await updateAppSettings({ shifts: nextShifts });
      await onRefresh();
      showToast(
        `${emp.name} dihapus dari ${shift.name} hari ${HARI_MAP[dayIndex]?.label ?? ''}.`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Gagal memperbarui anggota shift harian.'
      );
    } finally {
      setBusyDailyKey(null);
    }
  };

  const handleClearDailyShift = async (
    shift: ShiftConfig,
    dayIndex: number
  ) => {
    if (isShiftEditLocked) {
      onRequestFeatureUnlock?.('jadwal-shift-edit');
      return;
    }
    if (!isAttendanceAdmin) {
      setErrorMessage(
        'Mode Biasa hanya dapat melihat jadwal. Masuk Mode Admin Absensi untuk mengubah.'
      );
      return;
    }
    const lockKey = `${shift.id}__${dayIndex}`;
    setBusyDailyKey(lockKey);
    setErrorMessage(null);
    try {
      const nextShifts = shifts.map((s) => {
        if (s.id !== shift.id) return s;
        const nextDaily = { ...(s.dailyMemberIds ?? {}) };
        delete nextDaily[String(dayIndex)];
        const hasRemaining = Object.keys(nextDaily).length > 0;
        if (!hasRemaining) {
          const rest = { ...s };
          delete rest.dailyMemberIds;
          return rest;
        }
        return {
          ...s,
          dailyMemberIds: nextDaily,
        };
      });
      await updateAppSettings({ shifts: nextShifts });
      await onRefresh();
      showToast(
        `Daftar anggota ${shift.name} hari ${HARI_MAP[dayIndex]?.label ?? ''} dikosongkan.`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Gagal mengosongkan jadwal harian.'
      );
    } finally {
      setBusyDailyKey(null);
    }
  };

  // Copy one day's entire shift setup (all shifts) to other weekdays
  const openCopyDayModal = (sourceDayIndex: number) => {
    if (isShiftEditLocked) {
      onRequestFeatureUnlock?.('jadwal-shift-edit');
      return;
    }
    if (!isAttendanceAdmin) {
      setErrorMessage(
        'Mode Biasa hanya dapat melihat jadwal. Masuk Mode Admin Absensi untuk menyalin jadwal.'
      );
      return;
    }
    setCopyDaySource(sourceDayIndex);
    const defaultTargets = new Set<number>(
      [1, 2, 3, 4, 5, 6].filter((d) => d !== sourceDayIndex)
    );
    setCopyDayTargets(defaultTargets);
    setErrorMessage(null);
  };

  const handleConfirmCopyDay = async () => {
    if (copyDaySource === null || copyDayTargets.size === 0) return;
    setSavingCopyDay(true);
    setErrorMessage(null);
    try {
      const empById = new Map<string, Employee>(activeEmployees.map((emp) => [emp.id, emp]));
      let skippedOffSlots = 0;
      let skippedSickSlots = 0;
      const nextShifts = shifts.map((s) => {
        const { members } = getShiftMembersForWeekday(s, copyDaySource, activeEmployees);
        const sourceIds = members.map((m) => m.id);
        const nextDaily: Record<string, string[]> = { ...(s.dailyMemberIds ?? {}) };
        for (const targetDay of copyDayTargets) {
          const targetDateStr = activeWeekDates[targetDay];
          const targetSickMap = targetDateStr ? sickMapByDate.get(targetDateStr) : undefined;
          const eligibleTargetIds = sourceIds.filter((empId) => {
            const emp = empById.get(empId);
            if (!emp) return false;
            if (isEmployeeOffOnShiftDay(emp, targetDay, targetDateStr).isOff) {
              skippedOffSlots += 1;
              return false;
            }
            if (targetSickMap?.has(empId)) {
              skippedSickSlots += 1;
              return false;
            }
            return true;
          });
          nextDaily[String(targetDay)] = eligibleTargetIds;
        }
        return {
          ...s,
          dailyMemberIds: nextDaily,
        };
      });
      await updateAppSettings({ shifts: nextShifts });
      await onRefresh();
      const srcLabel = HARI_MAP[copyDaySource]?.label ?? '';
      const count = copyDayTargets.size;
      setCopyDaySource(null);
      const skippedParts: string[] = [];
      if (skippedOffSlots > 0) skippedParts.push(`${skippedOffSlots} slot libur`);
      if (skippedSickSlots > 0) skippedParts.push(`${skippedSickSlots} slot sakit`);
      showToast(
        `Susunan seluruh shift hari ${srcLabel} berhasil disalin ke ${count} hari lainnya${
          skippedParts.length > 0 ? ` (${skippedParts.join(', ')} dilewati otomatis)` : ''
        }.`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Gagal menyalin jadwal hari.'
      );
    } finally {
      setSavingCopyDay(false);
    }
  };

  // Open Create Shift Modal
  const openCreateShiftModal = () => {
    if (isShiftEditLocked) {
      onRequestFeatureUnlock?.('jadwal-shift-edit');
      return;
    }
    if (!isAttendanceAdmin) {
      setErrorMessage(
        'Mode Biasa hanya dapat melihat jadwal. Masuk Mode Admin Absensi untuk membuat shift baru.'
      );
      return;
    }
    setEditingShift(null);
    setShiftNameInput('');
    setShiftStartInput('08:00');
    setShiftEndInput('17:00');
    setShiftToleranceInput(10);
    setNewShiftMemberIds(new Set());
    setNewShiftMemberSearch('');
    setShiftFormOpen(true);
    setErrorMessage(null);
  };

  // Open Edit Shift Modal
  const openEditShiftModal = (shift: ShiftConfig) => {
    if (isShiftEditLocked) {
      onRequestFeatureUnlock?.('jadwal-shift-edit');
      return;
    }
    if (!isAttendanceAdmin) {
      setErrorMessage(
        'Mode Biasa hanya dapat melihat jadwal. Masuk Mode Admin Absensi untuk mengubah shift.'
      );
      return;
    }
    setEditingShift(shift);
    setShiftNameInput(shift.name);
    setShiftStartInput(shift.startTime);
    setShiftEndInput(shift.endTime);
    setShiftToleranceInput(shift.lateToleranceMinutes);
    setNewShiftMemberIds(new Set());
    setNewShiftMemberSearch('');
    setShiftFormOpen(true);
    setErrorMessage(null);
  };

  const handleSaveShiftForm = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = shiftNameInput.trim();
    if (!cleanName) {
      setErrorMessage('Nama shift wajib diisi (misal: Shift Pagi, Shift Sela, Shift Siang).');
      return;
    }

    const duplicate = shifts.find(
      (s) =>
        s.name.toLowerCase() === cleanName.toLowerCase() &&
        (!editingShift || s.id !== editingShift.id)
    );
    if (duplicate) {
      setErrorMessage(`Nama shift "${cleanName}" sudah ada. Gunakan nama yang berbeda.`);
      return;
    }

    setSavingShiftForm(true);
    setErrorMessage(null);
    try {
      if (editingShift) {
        const nextShifts = shifts.map((s) =>
          s.id === editingShift.id
            ? {
                ...s,
                name: cleanName,
                startTime: shiftStartInput,
                endTime: shiftEndInput,
                lateToleranceMinutes: Math.max(0, Math.min(120, Number(shiftToleranceInput) || 0)),
              }
            : s
        );

        await updateAppSettings({
          shifts: nextShifts,
          syncEmployees: false,
        });

        await onRefresh();
        setShiftFormOpen(false);
        showToast(`Shift "${cleanName}" berhasil diperbarui (${shiftStartInput} – ${shiftEndInput}).`);
      } else {
        const selectedEmps = activeEmployees.filter((emp) =>
          newShiftMemberIds.has(emp.id)
        );
        const dailyMemberIds: Record<string, string[]> = {};
        if (selectedEmps.length > 0) {
          for (const day of HARI_WEEKDAYS) {
            const dayDateStr = activeWeekDates[day.index];
            const daySickMap = dayDateStr ? sickMapByDate.get(dayDateStr) : undefined;
            const occupiedIds = new Set<string>();
            for (const other of shifts) {
              const { members } = getShiftMembersForWeekday(other, day.index, activeEmployees);
              members.forEach((m) => occupiedIds.add(m.id));
            }
            const eligibleForDay = selectedEmps
              .filter(
                (emp) =>
                  !isEmployeeOffOnShiftDay(emp, day.index, dayDateStr).isOff &&
                  !daySickMap?.has(emp.id) &&
                  !occupiedIds.has(emp.id)
              )
              .map((emp) => emp.id);
            if (eligibleForDay.length > 0) {
              dailyMemberIds[String(day.index)] = eligibleForDay;
            }
          }
        }

        const newShift: ShiftConfig = {
          id: `shift_${Date.now()}`,
          name: cleanName,
          startTime: shiftStartInput,
          endTime: shiftEndInput,
          lateToleranceMinutes: Math.max(0, Math.min(120, Number(shiftToleranceInput) || 0)),
          ...(Object.keys(dailyMemberIds).length > 0 ? { dailyMemberIds } : {}),
        };
        const nextShifts = [...shifts, newShift];
        await updateAppSettings({ shifts: nextShifts });

        await onRefresh();
        setShiftFormOpen(false);
        showToast(
          `Shift baru "${cleanName}" (${shiftStartInput} – ${shiftEndInput}) dibuat${
            selectedEmps.length > 0
              ? ` dan dijadwalkan untuk ${selectedEmps.length} karyawan (anti double shift diterapkan).`
              : '.'
          }`
        );
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Gagal menyimpan konfigurasi shift.'
      );
    } finally {
      setSavingShiftForm(false);
    }
  };

  // Delete Shift flow
  const openDeleteShiftModal = (shift: ShiftConfig) => {
    if (isShiftEditLocked) {
      onRequestFeatureUnlock?.('jadwal-shift-edit');
      return;
    }
    if (!isAttendanceAdmin) {
      setErrorMessage(
        'Mode Biasa hanya dapat melihat jadwal. Masuk Mode Admin Absensi untuk menghapus shift.'
      );
      return;
    }
    const fallback = shifts.find((s) => s.id !== shift.id);
    setDeletingShift(shift);
    setDeleteTargetShiftId(fallback ? fallback.id : '');
    setErrorMessage(null);
  };

  const handleConfirmDeleteShift = async () => {
    if (!deletingShift || shifts.length <= 1) return;
    const fallback = shifts.find((s) => s.id === deleteTargetShiftId);
    const hasScheduledSlots = HARI_WEEKDAYS.some(
      (day) => getShiftMembersForWeekday(deletingShift, day.index, activeEmployees).members.length > 0
    );

    setDeletingBusy(true);
    setErrorMessage(null);
    try {
      const nextShifts = shifts
        .filter((s) => s.id !== deletingShift.id)
        .map((s) => {
          if (!fallback || s.id !== fallback.id || !hasScheduledSlots) return s;
          const nextDaily: Record<string, string[]> = { ...(s.dailyMemberIds ?? {}) };
          for (const day of HARI_WEEKDAYS) {
            const dKey = String(day.index);
            const { members: sourceMembers } = getShiftMembersForWeekday(
              deletingShift,
              day.index,
              activeEmployees
            );
            if (sourceMembers.length === 0) continue;
            const occupiedOtherIds = new Set<string>();
            for (const other of shifts) {
              if (other.id === deletingShift.id) continue;
              const { members } = getShiftMembersForWeekday(other, day.index, activeEmployees);
              members.forEach((m) => occupiedOtherIds.add(m.id));
            }
            const existingTargetIds = Array.isArray(nextDaily[dKey]) ? nextDaily[dKey] : [];
            const dayDateStr = activeWeekDates[day.index];
            const daySickMap = dayDateStr ? sickMapByDate.get(dayDateStr) : undefined;
            const merged = [...existingTargetIds];
            for (const m of sourceMembers) {
              if (
                !isEmployeeOffOnShiftDay(m, day.index, dayDateStr).isOff &&
                !daySickMap?.has(m.id) &&
                !occupiedOtherIds.has(m.id) &&
                !merged.includes(m.id)
              ) {
                merged.push(m.id);
              }
            }
            if (merged.length > 0) {
              nextDaily[dKey] = merged;
            }
          }
          return Object.keys(nextDaily).length > 0 ? { ...s, dailyMemberIds: nextDaily } : s;
        });

      await updateAppSettings({ shifts: nextShifts });
      if (shiftFilter === deletingShift.id) {
        setShiftFilter('ALL');
      }
      await onRefresh();
      const deletedName = deletingShift.name;
      setDeletingShift(null);
      showToast(
        `Shift "${deletedName}" dihapus.${
          hasScheduledSlots && fallback
            ? ` Jadwal harian yang kosong dipindahkan ke ${fallback.name}.`
            : ''
        }`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Gagal menghapus shift.'
      );
    } finally {
      setDeletingBusy(false);
    }
  };

  const handleExportExcel = async (dayIndex?: number) => {
    setExportingExcel(true);
    setErrorMessage(null);
    try {
      const targetDays =
        typeof dayIndex === 'number'
          ? HARI_WEEKDAYS.filter((d) => d.index === dayIndex)
          : selectedWeekdayFilter !== 'ALL'
            ? HARI_WEEKDAYS.filter((d) => d.index === selectedWeekdayFilter)
            : HARI_WEEKDAYS;

      await exportShiftScheduleToExcel({
        companyName: settings.companyName,
        shifts,
        employees: activeEmployees,
        days: targetDays,
        attendanceRecords,
        referenceDateStr: selectedWeekRefDate,
      });

      recordExportPrintActivity({
        action: 'print_schedule',
        summary:
          targetDays.length === 1
            ? `Mengekspor Excel Jadwal Shift hari ${targetDays[0].label}.`
            : `Mengekspor Excel Jadwal Shift (${targetDays.length} hari kerja).`,
        entityType: 'shift_schedule',
        entityLabel: targetDays.length === 1 ? targetDays[0].label : 'Jadwal Shift Mingguan',
        metadata: {
          format: 'xlsx',
          days: targetDays.map((d) => d.label),
          employeeCount: activeEmployees.length,
        },
      });

      if (targetDays.length === 1) {
        showToast(`File Excel jadwal hari ${targetDays[0].label} berhasil diunduh.`);
      } else {
        showToast('File Excel jadwal shift berhasil diunduh.');
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Gagal mengekspor jadwal shift ke Excel.'
      );
    } finally {
      setExportingExcel(false);
    }
  };

  const handleExportJpg = async (
    dayIndex?: number,
    formatOverride?: 'cetak' | 'karyawan'
  ) => {
    if (isJpgWaLocked) {
      if (onRequestFeatureUnlock) {
        onRequestFeatureUnlock('ekspor-jpg-wa');
      } else {
        onRequestExportJpgWaUnlock?.();
      }
      return;
    }
    setExportingJpg(true);
    setErrorMessage(null);
    try {
      const targetDays =
        typeof dayIndex === 'number'
          ? HARI_WEEKDAYS.filter((d) => d.index === dayIndex)
          : selectedWeekdayFilter !== 'ALL'
            ? HARI_WEEKDAYS.filter((d) => d.index === selectedWeekdayFilter)
            : HARI_WEEKDAYS;

      const resolvedFormat = formatOverride || 'cetak';
      const targetEmployees =
        resolvedFormat === 'karyawan' ? filteredEmployees : activeEmployees;

      await exportShiftScheduleToJpg({
        companyName: settings.companyName,
        companySubtitle: settings.companySubtitle,
        shifts,
        employees: targetEmployees,
        days: targetDays,
        attendanceRecords,
        format: resolvedFormat,
        referenceDateStr: selectedWeekRefDate,
      });

      recordExportPrintActivity({
        action: 'print_schedule',
        summary:
          targetDays.length === 1
            ? `Mengunduh JPG Jadwal Shift hari ${targetDays[0].label}.`
            : `Mengunduh JPG Jadwal Shift (${targetDays.length} hari kerja).`,
        entityType: 'shift_schedule',
        entityLabel: targetDays.length === 1 ? targetDays[0].label : 'Jadwal Shift Mingguan',
        metadata: {
          format: 'jpg',
          layout: resolvedFormat,
          days: targetDays.map((d) => d.label),
          employeeCount: targetEmployees.length,
        },
      });

      if (targetDays.length === 1) {
        showToast(`Gambar JPG jadwal hari ${targetDays[0].label} berhasil diunduh.`);
      } else {
        showToast('Gambar JPG jadwal shift berhasil diunduh.');
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Gagal mengekspor jadwal shift ke JPG.'
      );
    } finally {
      setExportingJpg(false);
    }
  };

  const closeWaShareModal = () => {
    if (activeWaPreviewUrlRef.current) {
      URL.revokeObjectURL(activeWaPreviewUrlRef.current);
      activeWaPreviewUrlRef.current = null;
    }
    setWaShareModal(null);
  };

  const handleOpenWaShare = async (
    dayIndex?: number,
    formatOverride?: 'cetak' | 'karyawan'
  ) => {
    if (isJpgWaLocked) {
      if (onRequestFeatureUnlock) {
        onRequestFeatureUnlock('ekspor-jpg-wa');
      } else {
        onRequestExportJpgWaUnlock?.();
      }
      return;
    }
    if (activeWaPreviewUrlRef.current) {
      URL.revokeObjectURL(activeWaPreviewUrlRef.current);
      activeWaPreviewUrlRef.current = null;
    }

    const targetDays =
      typeof dayIndex === 'number'
        ? HARI_WEEKDAYS.filter((d) => d.index === dayIndex)
        : selectedWeekdayFilter !== 'ALL'
          ? HARI_WEEKDAYS.filter((d) => d.index === selectedWeekdayFilter)
          : HARI_WEEKDAYS;

    const resolvedFormat = formatOverride || 'cetak';
    const targetEmployees =
      resolvedFormat === 'karyawan' ? filteredEmployees : activeEmployees;
    const dayLabel =
      targetDays.length === 1 ? `Hari ${targetDays[0].label}` : 'Mingguan (Sen–Min)';

    setWaShareModal({
      loading: true,
      generated: null,
      phone: '',
      copiedImage: false,
      nativeStatus: null,
      dayLabel,
      format: resolvedFormat,
      error: null,
    });

    try {
      const generated = await generateShiftScheduleJpg({
        companyName: settings.companyName,
        companySubtitle: settings.companySubtitle,
        shifts,
        employees: targetEmployees,
        days: targetDays,
        attendanceRecords,
        format: resolvedFormat,
        referenceDateStr: selectedWeekRefDate,
      });

      activeWaPreviewUrlRef.current = generated.previewUrl;

      recordExportPrintActivity({
        action: 'print_schedule',
        summary:
          targetDays.length === 1
            ? `Menyiapkan JPG Jadwal Shift hari ${targetDays[0].label} untuk dibagikan ke WhatsApp.`
            : `Menyiapkan JPG Jadwal Shift (${targetDays.length} hari kerja) untuk dibagikan ke WhatsApp.`,
        entityType: 'shift_schedule',
        entityLabel: targetDays.length === 1 ? targetDays[0].label : 'Jadwal Shift Mingguan',
        metadata: {
          format: 'jpg_whatsapp',
          layout: resolvedFormat,
          days: targetDays.map((d) => d.label),
          employeeCount: targetEmployees.length,
        },
      });

      setWaShareModal((prev) =>
        prev
          ? {
              ...prev,
              loading: false,
              generated,
              error: null,
            }
          : null
      );
    } catch (err) {
      setWaShareModal((prev) =>
        prev
          ? {
              ...prev,
              loading: false,
              error:
                err instanceof Error
                  ? err.message
                  : 'Gagal menyiapkan gambar JPG jadwal untuk WhatsApp.',
            }
          : null
      );
    }
  };

  const handleNativeWaShare = async () => {
    if (!waShareModal?.generated) return;
    const { generated } = waShareModal;

    if (canNativeShareScheduleFile(generated.file)) {
      try {
        await navigator.share({
          files: [generated.file],
          title: `Jadwal Shift ${settings.companyName || ''}`.trim(),
        });
        setWaShareModal((prev) =>
          prev
            ? {
                ...prev,
                nativeStatus: 'Berhasil membuka menu Share perangkat untuk kirim JPG ke WhatsApp.',
              }
            : null
        );
        return;
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          return;
        }
      }
    }

    const copied = await copyScheduleImageToClipboard(generated);
    if (!copied) {
      triggerDownloadGeneratedJpg(generated);
    }
    setWaShareModal((prev) =>
      prev
        ? {
            ...prev,
            copiedImage: copied || prev.copiedImage,
            nativeStatus: copied
              ? 'Browser ini tidak mendukung kirim file langsung. Gambar jadwal sudah disalin — buka WhatsApp lalu tekan Ctrl+V / Tempel.'
              : 'Browser ini tidak mendukung kirim file langsung. File .jpg sudah diunduh agar siap dilampirkan di WhatsApp.',
          }
        : null
    );
  };

  const handleCopyWaImage = async () => {
    if (!waShareModal?.generated) return;
    const ok = await copyScheduleImageToClipboard(waShareModal.generated);
    if (ok) {
      setWaShareModal((prev) =>
        prev
          ? {
              ...prev,
              copiedImage: true,
              nativeStatus:
                'Gambar jadwal berhasil disalin! Buka chat WhatsApp lalu tempel (Ctrl+V).',
            }
          : null
      );
    } else {
      triggerDownloadGeneratedJpg(waShareModal.generated);
      setWaShareModal((prev) =>
        prev
          ? {
              ...prev,
              nativeStatus:
                'Clipboard gambar tidak didukung. File .jpg sudah otomatis diunduh.',
            }
          : null
      );
    }
  };

  const handlePrintSchedule = (dayIndex?: number) => {
    if (isJpgWaLocked) {
      if (onRequestFeatureUnlock) {
        onRequestFeatureUnlock('ekspor-jpg-wa');
      } else {
        onRequestExportJpgWaUnlock?.();
      }
      return;
    }
    if (typeof dayIndex === 'number') {
      flushSync(() => {
        setPrintOverrideDayIndex(dayIndex);
      });
    } else if (printOverrideDayIndex !== null) {
      flushSync(() => {
        setPrintOverrideDayIndex(null);
      });
    }
    const dayLabel =
      typeof dayIndex === 'number'
        ? HARI_WEEKDAYS.find((d) => d.index === dayIndex)?.label || `Hari ${dayIndex}`
        : selectedWeekdayFilter !== 'ALL'
          ? HARI_WEEKDAYS.find((d) => d.index === selectedWeekdayFilter)?.label || 'Terpilih'
          : 'Mingguan Lengkap';
    recordExportPrintActivity({
      action: 'print_schedule',
      summary: `Mencetak Jadwal Shift (${dayLabel}).`,
      entityType: 'shift_schedule',
      entityLabel: `Jadwal Shift ${dayLabel}`,
      metadata: {
        format: 'print',
        dayLabel,
        dayIndex: typeof dayIndex === 'number' ? dayIndex : selectedWeekdayFilter,
      },
    });
    window.print();
  };

  return (
    <div className="space-y-3.5 sm:space-y-6">
      {/* Feedback Banners */}
      {bannerMessage && (
        <div className="p-3 sm:p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl text-xs font-medium text-emerald-800 flex items-center justify-between gap-3 no-print">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{bannerMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setBannerMessage(null)}
            className="text-emerald-700 hover:text-emerald-950 p-1 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {errorMessage && (
        <div className="p-3 sm:p-3.5 bg-red-50 border border-red-200 rounded-xl text-xs font-medium text-red-800 flex items-center justify-between gap-3 no-print">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
            <span>{errorMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorMessage(null)}
            className="text-red-700 hover:text-red-950 p-1 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Executive 3D Shift Command Banner */}
      <section className="surface-3d-dark rounded-2xl p-3.5 sm:p-5 text-white relative overflow-hidden no-print">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-20 -right-16 w-64 h-64 rounded-full bg-indigo-500/15 blur-3xl"
        />
        <div className="relative flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 sm:gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="icon-cube-3d w-9 h-9 sm:w-11 sm:h-11 rounded-xl bg-gradient-to-br from-indigo-500 to-blue-700 border border-indigo-300/35 text-white flex items-center justify-center shrink-0">
              <Clock className="w-4 h-4 sm:w-5 sm:h-5" />
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-slate-300 flex flex-wrap items-center gap-1.5 sm:gap-2">
                <span>{formatIndonesianDate(today)}</span>
                <span aria-hidden="true" className="text-slate-600">·</span>
                <span className="font-mono text-sky-300 font-semibold tabular-nums">
                  {shifts.length} Shift · {activeEmployees.length} Staf
                </span>
              </div>
              <h2 className="hidden sm:block font-display text-base sm:text-lg font-bold text-white mt-0.5 tracking-tight">
                Manajemen Shift &amp; Penugasan Harian
              </h2>
            </div>
          </div>

          {isAttendanceAdmin && (
            <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 shrink-0 w-full sm:w-auto">
              <button
                type="button"
                onClick={() => openSickModal(today)}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 sm:py-2.5 text-xs font-semibold text-purple-950 bg-purple-100 hover:bg-purple-200 border border-purple-300 rounded-xl whitespace-nowrap shrink-0 cursor-pointer"
              >
                <HeartPulse className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-purple-700" />
                <span>Atur Sakit</span>
              </button>
              <button
                type="button"
                onClick={openCreateShiftModal}
                className="btn-3d-primary inline-flex items-center justify-center gap-1.5 px-3 sm:px-4 py-2 sm:py-2.5 text-xs font-semibold text-white bg-gradient-to-b from-blue-600 to-blue-700 hover:from-blue-500 hover:to-blue-600 rounded-xl whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                <span>Buat Shift</span>
              </button>
            </div>
          )}
        </div>
      </section>

      {!isAttendanceAdmin && (
        <ReadOnlyModeBanner
          areaLabel="jadwal shift harian & mingguan"
          onRequestAttendanceAdmin={onRequestAttendanceAdmin}
        />
      )}

      {/* Top 3D Shift Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 no-print">
        {shiftSummaries.map(
          ({
            shift,
            style,
            todayAssignedCount,
            onDutyToday,
            offToday,
            sickToday,
            durationHours,
          }) => {
            const isSelected = shiftFilter === shift.id;
            return (
              <Tilt3DCard
                key={shift.id}
                className={`surface-3d rounded-2xl transition-all ${
                  isSelected
                    ? `border-blue-600 ring-2 ${style.cardRing}`
                    : ''
                }`}
              >
                <div
                  onClick={() => setShiftFilter(isSelected ? 'ALL' : shift.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setShiftFilter(isSelected ? 'ALL' : shift.id);
                    }
                  }}
                  className="p-3.5 sm:p-4 cursor-pointer relative h-full"
                >
                  <div className={`absolute top-0 left-0 right-0 h-1 ${style.accentBar}`} />
                  <div className="flex items-start justify-between gap-2 pt-1">
                    <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
                      <div
                        className={`icon-cube-3d w-8 h-8 sm:w-9 sm:h-9 rounded-xl flex items-center justify-center shrink-0 border border-white/50 ${style.iconBg} ${style.iconText}`}
                      >
                        {renderShiftIcon(style.icon, 'w-4 h-4')}
                      </div>
                      <div className="min-w-0">
                        <div className="font-display text-xs sm:text-sm font-bold text-slate-900 truncate">
                          {shift.name}
                        </div>
                        <div className="font-mono text-[11px] sm:text-xs font-semibold text-slate-600 tabular-nums truncate">
                          {shift.startTime}–{shift.endTime} ({durationHours}j)
                        </div>
                      </div>
                    </div>
                    <span
                      className={`hidden sm:inline-block font-mono text-xs font-bold px-2 py-0.5 rounded-lg border tabular-nums shrink-0 ${style.badgeBg} ${style.badgeText} ${style.badgeBorder}`}
                    >
                      {todayAssignedCount} hari ini
                    </span>
                  </div>

                  <div className="mt-2.5 sm:mt-3 pt-2 sm:pt-2.5 border-t border-slate-100 flex items-center justify-between gap-1 text-[11px] text-slate-500">
                    <span className="inline-flex items-center gap-1 font-medium text-emerald-700 truncate">
                      <UserCheck className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {onDutyToday} masuk ({HARI_MAP[todayWeekday]?.short})
                      </span>
                    </span>
                    <span className="shrink-0">
                      {offToday > 0 || sickToday > 0
                        ? [
                            offToday > 0 ? `${offToday} libur` : '',
                            sickToday > 0 ? `${sickToday} sakit` : '',
                          ]
                            .filter(Boolean)
                            .join(' · ')
                        : `Tol. ${shift.lateToleranceMinutes}m`}
                    </span>
                  </div>
                </div>
              </Tilt3DCard>
            );
          }
        )}
      </div>

      {/* Main Toolbar */}
      <div className="surface-3d rounded-2xl p-3.5 sm:p-4 space-y-3.5 sm:space-y-4 no-print">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          {/* Sub-Tabs */}
          <div className="flex overflow-x-auto no-scrollbar sm:inline-flex items-center gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200/80 w-full sm:w-auto">
            <button
              type="button"
              onClick={() => setSubTab('harian')}
              className={`touch-press min-h-[38px] sm:min-h-0 px-3 sm:px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                subTab === 'harian'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Calendar className="w-3.5 h-3.5 shrink-0" />
              <span>Jadwal Harian</span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab('roster')}
              className={`touch-press min-h-[38px] sm:min-h-0 px-3 sm:px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                subTab === 'roster'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Users className="w-3.5 h-3.5 shrink-0" />
              <span>Jenis Shift</span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab('mingguan')}
              className={`touch-press min-h-[38px] sm:min-h-0 px-3 sm:px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                subTab === 'mingguan'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Layers className="w-3.5 h-3.5 shrink-0" />
              <span>Matriks Mingguan</span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab('preview')}
              className={`touch-press min-h-[38px] sm:min-h-0 px-3 sm:px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                subTab === 'preview'
                  ? 'bg-gradient-to-b from-blue-600 to-blue-700 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Eye className="w-3.5 h-3.5 shrink-0" />
              <span>Preview Jadwal</span>
            </button>
          </div>

          {/* Primary Actions */}
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
            {isAttendanceAdmin && (
              <>
                <button
                  type="button"
                  onClick={() => openCreateShiftModal()}
                  className="btn-3d-primary touch-press px-3 py-2 text-xs font-semibold text-white bg-gradient-to-b from-blue-600 to-blue-700 hover:from-blue-500 hover:to-blue-600 rounded-xl inline-flex items-center justify-center gap-1.5 cursor-pointer min-h-[40px]"
                >
                  {isShiftEditLocked ? (
                    <Lock className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                  ) : (
                    <Plus className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span className="truncate">Buat Shift</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    openSickModal(
                      selectedWeekdayFilter === 'ALL'
                        ? today
                        : activeWeekDates[selectedWeekdayFilter] || today
                    )
                  }
                  className="touch-press px-3 py-2 text-xs font-semibold text-purple-900 bg-purple-50 hover:bg-purple-100 border border-purple-200 rounded-xl inline-flex items-center justify-center gap-1.5 cursor-pointer min-h-[40px]"
                >
                  {isShiftEditLocked ? (
                    <Lock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  ) : (
                    <HeartPulse className="w-3.5 h-3.5 text-purple-700 shrink-0" />
                  )}
                  <span className="truncate">Atur Sakit</span>
                </button>
              </>
            )}

            <select
              aria-label="Pilih hari untuk ekspor dan cetak jadwal"
              value={selectedWeekdayFilter === 'ALL' ? 'ALL' : String(selectedWeekdayFilter)}
              onChange={(e) => {
                const val = e.target.value;
                setSelectedWeekdayFilter(val === 'ALL' ? 'ALL' : Number(val));
              }}
              className="col-span-2 sm:col-span-1 px-3 py-2.5 sm:py-2 text-xs font-semibold border border-slate-200 rounded-lg bg-slate-50 text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 min-h-[40px] cursor-pointer"
            >
              <option value="ALL">Semua Hari (Sen–Min)</option>
              {HARI_WEEKDAYS.map((day) => (
                <option key={day.index} value={String(day.index)}>
                  Khusus Hari {day.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => openPreviewForDay()}
              className={`px-3.5 py-2.5 sm:py-2 text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer min-h-[40px] border ${
                subTab === 'preview'
                  ? 'bg-blue-50 text-blue-800 border-blue-300'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              <span>
                {selectedWeekdayFilter === 'ALL'
                  ? 'Preview'
                  : `Preview (${HARI_MAP[selectedWeekdayFilter]?.short})`}
              </span>
            </button>

            <button
              type="button"
              onClick={() => handleExportExcel()}
              disabled={exportingExcel || exportingJpg || loading}
              className="px-3.5 py-2.5 sm:py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 disabled:opacity-50 rounded-lg inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer min-h-[40px]"
            >
              <Download className="w-3.5 h-3.5" />
              <span>
                {exportingExcel
                  ? 'Menyiapkan...'
                  : selectedWeekdayFilter === 'ALL'
                    ? 'Ekspor Excel'
                    : `Excel (${HARI_MAP[selectedWeekdayFilter]?.short})`}
              </span>
            </button>
            <button
              type="button"
              onClick={() => handleExportJpg()}
              disabled={exportingJpg || exportingExcel || loading}
              className="px-3.5 py-2.5 sm:py-2 text-xs font-semibold text-sky-800 bg-sky-50 hover:bg-sky-100 border border-sky-200 disabled:opacity-50 rounded-lg inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer min-h-[40px]"
            >
              {isJpgWaLocked ? (
                <Lock className="w-3.5 h-3.5 text-amber-600" />
              ) : (
                <FileImage className="w-3.5 h-3.5" />
              )}
              <span>
                {exportingJpg
                  ? 'Menyiapkan...'
                  : selectedWeekdayFilter === 'ALL'
                    ? 'Unduh JPG'
                    : `JPG (${HARI_MAP[selectedWeekdayFilter]?.short})`}
              </span>
            </button>
            <button
              type="button"
              onClick={() => handleOpenWaShare()}
              disabled={exportingJpg || exportingExcel || loading}
              className="px-3.5 py-2.5 sm:py-2 text-xs font-semibold text-white bg-[#16A34A] hover:bg-[#15803D] disabled:opacity-50 rounded-lg inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer min-h-[40px]"
            >
              {isJpgWaLocked ? (
                <Lock className="w-3.5 h-3.5 text-amber-200" />
              ) : (
                <MessageCircle className="w-3.5 h-3.5" />
              )}
              <span>
                {selectedWeekdayFilter === 'ALL'
                  ? 'Share WA'
                  : `WA (${HARI_MAP[selectedWeekdayFilter]?.short})`}
              </span>
            </button>
            <button
              type="button"
              onClick={() => handlePrintSchedule()}
              className="px-3.5 py-2.5 sm:py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer min-h-[40px]"
            >
              {isJpgWaLocked ? (
                <Lock className="w-3.5 h-3.5 text-amber-600" />
              ) : (
                <Printer className="w-3.5 h-3.5" />
              )}
              <span>
                {selectedWeekdayFilter === 'ALL'
                  ? 'Cetak Jadwal'
                  : `Cetak (${HARI_MAP[selectedWeekdayFilter]?.short})`}
              </span>
            </button>
          </div>
        </div>

        {/* Search & Filters */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 sm:gap-3 pt-2 border-t border-slate-100">
          <div className="md:col-span-5 relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari nama karyawan, kode, divisi, atau jabatan..."
              className="w-full pl-9 pr-9 py-2.5 sm:py-2 text-sm sm:text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 md:contents gap-2.5">
            <div className="md:col-span-4">
              <select
                value={departmentFilter}
                onChange={(e) => setDepartmentFilter(e.target.value)}
                className="w-full px-3 py-2.5 sm:py-2 text-xs border border-slate-200 rounded-lg bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              >
                <option value="ALL">Semua Divisi ({activeEmployees.length})</option>
                {departments.map((dept) => (
                  <option key={dept} value={dept}>
                    Divisi: {dept}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-3">
              <select
                value={shiftFilter}
                onChange={(e) => setShiftFilter(e.target.value)}
                className="w-full px-3 py-2.5 sm:py-2 text-xs border border-slate-200 rounded-lg bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              >
                <option value="ALL">Semua Shift ({shifts.length})</option>
                {shifts.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.startTime}–{s.endTime})
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      </div>

      {/* Print View (Format sesuai tabel Jadwal Harian: Header Biru, Shift, Jabatan Kuning/Oranye, Footer OFF Merah, lalu SAKIT Ungu) */}
      <div className="hidden print:block space-y-6">
        {printBlocks.map((block) => {
          const colCount = Math.max(1, block.shiftHeaders.length);
          const offText = `OFF : ${block.offNames.length > 0 ? block.offNames.join(', ') : '-'}`;
          const sickText = `SAKIT : ${block.sickNames.length > 0 ? block.sickNames.join(', ') : '-'}`;
          return (
            <div key={block.dayIndex} className="break-inside-avoid">
              <table className="w-full border-collapse border-2 border-black text-black font-sans table-fixed">
                <thead>
                  <tr>
                    <th
                      colSpan={colCount}
                      className="bg-[#00B0F0] text-black font-bold text-center text-[13px] py-1.5 px-2 border-b-2 border-black uppercase tracking-wide"
                    >
                      {block.dayLabel}
                    </th>
                  </tr>
                  <tr>
                    {block.shiftHeaders.map((header, idx) => (
                      <th
                        key={idx}
                        className="bg-white text-black font-bold text-center text-[11px] py-1.5 px-2 border-b-2 border-black border-r-2 last:border-r-0"
                      >
                        {header}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {block.roleGroups.length === 0 ? (
                    <tr>
                      <td
                        colSpan={colCount}
                        className="bg-white text-center text-[11px] py-3 px-2 border-b border-black text-slate-500"
                      >
                        Belum ada data karyawan aktif.
                      </td>
                    </tr>
                  ) : (
                    block.roleGroups.map((group) => (
                      <React.Fragment key={group.key}>
                        <tr>
                          <td
                            colSpan={colCount}
                            className={`${
                              group.isLeader ? 'bg-[#FFC000]' : 'bg-[#FFFF00]'
                            } text-black font-bold text-center text-[11px] py-1 px-2 border-t-2 border-b border-black uppercase`}
                          >
                            {group.label}
                          </td>
                        </tr>
                        {group.rows.map((rRow, rIdx) => (
                          <tr key={rIdx}>
                            {rRow.cells.map((cellVal, cIdx) => (
                              <td
                                key={cIdx}
                                className="bg-white text-black text-left text-[11px] font-normal py-1 px-2 border-t border-b border-black border-r-2 last:border-r-0 h-6 align-middle"
                              >
                                {cellVal}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </React.Fragment>
                    ))
                  )}
                </tbody>
                <tfoot>
                  <tr>
                    <td
                      colSpan={colCount}
                      className="bg-[#FF0000] text-white font-bold text-left text-[11px] py-1.5 px-2 border-t-2 border-black uppercase"
                    >
                      {offText}
                    </td>
                  </tr>
                  <tr>
                    <td
                      colSpan={colCount}
                      className="bg-[#F3E8FF] text-[#6B21A8] font-bold text-left text-[11px] py-1.5 px-2 border-t border-black uppercase"
                    >
                      {sickText}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          );
        })}
      </div>

      {/* TAB 1: Jadwal Harian (Senin -> Shift Pagi: a, b, c; Shift Sela: a, b, c; dst.) */}
      {subTab === 'harian' && (
        <div className="space-y-4 sm:space-y-5 no-print">
          {/* Day Filter Pill Bar + Week Switcher */}
          <div className="bg-white rounded-xl border border-slate-200 p-3 sm:p-3.5 shadow-xs space-y-2.5 no-print">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:flex-wrap sm:pb-0">
                <button
                  type="button"
                  onClick={() => setSelectedWeekdayFilter('ALL')}
                  className={`px-3 py-2 sm:py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    selectedWeekdayFilter === 'ALL'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  Semua Hari
                </button>
                {HARI_WEEKDAYS.map((day) => {
                  const isActive = selectedWeekdayFilter === day.index;
                  const wkDate = activeWeekDates[day.index];
                  const isToday = wkDate === today;
                  const sickCnt = wkDate ? sickMapByDate.get(wkDate)?.size ?? 0 : 0;
                  return (
                    <button
                      key={day.index}
                      type="button"
                      onClick={() => setSelectedWeekdayFilter(day.index)}
                      className={`px-3 py-2 sm:py-1.5 text-xs font-semibold rounded-lg border transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                        isActive
                          ? 'bg-blue-700 text-white border-blue-700'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <span>{day.label}</span>
                      {wkDate && (
                        <span
                          className={`text-[10px] font-mono ${
                            isActive ? 'text-blue-100' : 'text-slate-400'
                          }`}
                        >
                          {wkDate.slice(8, 10)}/{wkDate.slice(5, 7)}
                        </span>
                      )}
                      {isToday && (
                        <span
                          className={`text-[9px] px-1.5 py-0.5 rounded font-bold ${
                            isActive
                              ? 'bg-white/20 text-white'
                              : 'bg-blue-50 text-blue-700'
                          }`}
                        >
                          Hari Ini
                        </span>
                      )}
                      {sickCnt > 0 && (
                        <span
                          className={`text-[9px] px-1.5 py-0.5 rounded font-bold ${
                            isActive
                              ? 'bg-purple-500/40 text-white'
                              : 'bg-purple-50 text-purple-800 border border-purple-200'
                          }`}
                        >
                          {sickCnt}S
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
              {onNavigate && (
                <button
                  type="button"
                  onClick={() => onNavigate('jadwal-libur')}
                  className="text-xs font-semibold text-blue-700 hover:underline shrink-0 self-start sm:self-auto py-1 cursor-pointer"
                >
                  {isAttendanceAdmin ? 'Atur Jadwal Libur →' : 'Lihat Jadwal Libur →'}
                </button>
              )}
            </div>

            <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-1.5 text-slate-600">
                <Calendar className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                <span>
                  Periode Minggu:{' '}
                  <strong className="text-slate-900 font-mono">
                    {activeWeekDates[1] ? formatIndonesianDate(activeWeekDates[1]) : ''}
                  </strong>{' '}
                  s/d{' '}
                  <strong className="text-slate-900 font-mono">
                    {activeWeekDates[0] ? formatIndonesianDate(activeWeekDates[0]) : ''}
                  </strong>
                </span>
                {isViewingCurrentWeek && (
                  <span className="px-2 py-0.5 text-[10px] font-bold rounded bg-blue-50 text-blue-700 border border-blue-200">
                    Minggu Ini
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setSelectedWeekRefDate((prev) => shiftDateByDays(prev, -7))
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>Minggu Lalu</span>
                </button>
                {!isViewingCurrentWeek && (
                  <button
                    type="button"
                    onClick={() => setSelectedWeekRefDate(today)}
                    className="px-2.5 py-1 text-[11px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg cursor-pointer"
                  >
                    Minggu Ini
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    setSelectedWeekRefDate((prev) => shiftDateByDays(prev, 7))
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg cursor-pointer"
                >
                  <span>Minggu Depan</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>

          {/* Stacked Day Cards: Senin -> Shift Pagi (a, b, c) / Shift Sela (a, b, c) ... */}
          <div className="space-y-4 sm:space-y-5">
            {visibleWeekdays.map((day) => {
              const weekDateStr = activeWeekDates[day.index];
              const isTodayDay = weekDateStr === today;
              const prevDateStr = weekDateStr ? shiftDateByDays(weekDateStr, -1) : '';
              const prevSickMap = prevDateStr ? sickMapByDate.get(prevDateStr) : undefined;
              const prevDayLabel = prevDateStr
                ? HARI_MAP[getDayOfWeekFromDateStr(prevDateStr)]?.label ?? 'Kemarin'
                : 'Kemarin';
              const sickOnDayMap = weekDateStr ? sickMapByDate.get(weekDateStr) : undefined;
              const offEmployeesOnDay = filteredEmployees.filter(
                (emp) => isEmployeeOffOnShiftDay(emp, day.index, weekDateStr).isOff
              );
              const sickEmployeesOnDay = filteredEmployees.filter(
                (emp) =>
                  !isEmployeeOffOnShiftDay(emp, day.index, weekDateStr).isOff &&
                  Boolean(sickOnDayMap?.has(emp.id))
              );
              const previousDaySickCandidates = weekDateStr && prevSickMap
                ? filteredEmployees
                    .filter(
                      (emp) =>
                        prevSickMap.has(emp.id) &&
                        !sickOnDayMap?.has(emp.id) &&
                        !isEmployeeOffOnShiftDay(emp, day.index, weekDateStr).isOff
                    )
                    .map((emp) => ({
                      emp,
                      prevRec: prevSickMap.get(emp.id)!,
                    }))
                : [];
              const assignedIdsOnDay = new Set<string>();
              for (const s of shifts) {
                const { members } = getShiftMembersForWeekday(s, day.index, activeEmployees);
                members.forEach((m) => {
                  const isOff = isEmployeeOffOnShiftDay(m, day.index, weekDateStr).isOff;
                  const isSick = !isOff && Boolean(sickOnDayMap?.has(m.id));
                  if (!isOff && !isSick) {
                    assignedIdsOnDay.add(m.id);
                  }
                });
              }
              const unscheduledEmployeesOnDay = filteredEmployees.filter(
                (emp) =>
                  !isEmployeeOffOnShiftDay(emp, day.index, weekDateStr).isOff &&
                  !sickOnDayMap?.has(emp.id) &&
                  !assignedIdsOnDay.has(emp.id)
              );

              return (
                <section
                  key={day.index}
                  className={`bg-white rounded-xl border shadow-xs overflow-hidden ${
                    isTodayDay ? 'border-blue-300 ring-1 ring-blue-100' : 'border-slate-200'
                  }`}
                >
                  {/* Day Section Header */}
                  <div
                    className={`px-4 sm:px-5 py-3.5 border-b flex flex-wrap items-center justify-between gap-2.5 sm:gap-3 ${
                      isTodayDay
                        ? 'bg-blue-50/80 border-blue-200'
                        : 'bg-slate-50 border-slate-200'
                    }`}
                  >
                    <div className="flex items-center gap-2 sm:gap-2.5 flex-wrap">
                      <span className="font-display text-sm sm:text-base font-bold text-slate-900 uppercase tracking-wide">
                        {day.label}
                      </span>
                      {weekDateStr && (
                        <span className="font-mono text-[11px] font-semibold text-slate-600 bg-white px-2 py-0.5 rounded border border-slate-200">
                          {formatIndonesianDate(weekDateStr)}
                        </span>
                      )}
                      {isTodayDay && (
                        <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-blue-700 text-white">
                          Hari Ini
                        </span>
                      )}
                      {offEmployeesOnDay.length > 0 && (
                        <span className="text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded inline-flex items-center gap-1">
                          <CalendarOff className="w-3 h-3" />
                          <span>{offEmployeesOnDay.length} libur</span>
                        </span>
                      )}
                      {sickEmployeesOnDay.length > 0 && (
                        <span className="text-[11px] font-medium text-purple-800 bg-purple-50 border border-purple-200 px-2 py-0.5 rounded inline-flex items-center gap-1">
                          <HeartPulse className="w-3 h-3" />
                          <span>{sickEmployeesOnDay.length} sakit</span>
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5 w-full sm:w-auto no-print">
                      {isAttendanceAdmin && weekDateStr && (
                        <button
                          type="button"
                          onClick={() => openSickModal(weekDateStr)}
                          title={`Atur karyawan yang sakit khusus hari ${day.label} (${weekDateStr})`}
                          className="px-2.5 py-2 sm:py-1.5 text-xs font-semibold text-purple-900 bg-purple-50 border border-purple-300 hover:bg-purple-100 rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <HeartPulse className="w-3.5 h-3.5 text-purple-700" />
                          <span>Atur Sakit {day.short}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => openPreviewForDay(day.index)}
                        title={`Preview jadwal siap cetak hari ${day.label}`}
                        className="px-2.5 py-2 sm:py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Preview</span>
                      </button>
                      <button
                        type="button"
                        disabled={exportingExcel || exportingJpg || loading}
                        onClick={() => handleExportExcel(day.index)}
                        title={`Ekspor Excel jadwal hari ${day.label}`}
                        className="px-2.5 py-2 sm:py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 disabled:opacity-50 rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Excel</span>
                      </button>
                      <button
                        type="button"
                        disabled={exportingJpg || exportingExcel || loading}
                        onClick={() => handleExportJpg(day.index)}
                        title={`Unduh JPG jadwal hari ${day.label}`}
                        className="px-2.5 py-2 sm:py-1.5 text-xs font-semibold text-sky-800 bg-sky-50 border border-sky-200 hover:bg-sky-100 disabled:opacity-50 rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <FileImage className="w-3.5 h-3.5" />
                        <span>JPG</span>
                      </button>
                      <button
                        type="button"
                        disabled={exportingJpg || exportingExcel || loading}
                        onClick={() => handleOpenWaShare(day.index)}
                        title={`Bagikan JPG jadwal hari ${day.label} ke WhatsApp`}
                        className="px-2.5 py-2 sm:py-1.5 text-xs font-semibold text-white bg-[#16A34A] hover:bg-[#15803D] disabled:opacity-50 rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        <span>WA</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handlePrintSchedule(day.index)}
                        title={`Cetak jadwal hari ${day.label}`}
                        className="px-2.5 py-2 sm:py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        <span>Cetak</span>
                      </button>
                      {isAttendanceAdmin && (
                        <button
                          type="button"
                          onClick={() => openCopyDayModal(day.index)}
                          className="px-2.5 sm:px-3 py-2 sm:py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          <span className="truncate">Salin {day.short}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Shifts within this Day */}
                  <div className="p-3.5 sm:p-4 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5 sm:gap-4">
                    {visibleShiftSummaries.map(({ shift, style }) => {
                      const { members: allDayMembers, isCustomDayRoster } =
                        getShiftMembersForWeekday(shift, day.index, activeEmployees);
                      const workingAllDayMembers = allDayMembers.filter(
                        (m) =>
                          !isEmployeeOffOnShiftDay(m, day.index, weekDateStr).isOff &&
                          !sickOnDayMap?.has(m.id)
                      );
                      const filteredIds = new Set(filteredEmployees.map((e) => e.id));
                      const displayMembers = workingAllDayMembers.filter((m) =>
                        filteredIds.has(m.id)
                      );
                      const isLocked = busyDailyKey === `${shift.id}__${day.index}`;

                      return (
                        <div
                          key={shift.id}
                          className="rounded-xl border border-slate-200 bg-white flex flex-col overflow-hidden"
                        >
                          {/* Shift Header inside Day */}
                          <div
                            className={`px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2 ${style.headerBg}`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <div
                                className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${style.iconBg} ${style.iconText}`}
                              >
                                {renderShiftIcon(style.icon, 'w-3.5 h-3.5')}
                              </div>
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="font-display text-sm font-bold text-slate-900 truncate">
                                    {shift.name}
                                  </span>
                                  <span
                                    className={`font-mono text-[11px] font-bold px-1.5 py-0.5 rounded border ${style.badgeBg} ${style.badgeText} ${style.badgeBorder}`}
                                  >
                                    {workingAllDayMembers.length}
                                  </span>
                                </div>
                                <div className="font-mono text-[11px] text-slate-600">
                                  {shift.startTime} – {shift.endTime}
                                  {isCustomDayRoster && (
                                    <span className="ml-1.5 text-blue-700 font-sans font-semibold">
                                      • Khusus {day.label}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>

                            {isAttendanceAdmin && (
                              <div className="flex items-center gap-1.5 shrink-0 no-print">
                                {isCustomDayRoster && allDayMembers.length > 0 && (
                                  <button
                                    type="button"
                                    disabled={isLocked}
                                    onClick={() => handleClearDailyShift(shift, day.index)}
                                    title="Kosongkan anggota shift pada hari ini"
                                    className="p-2 sm:p-1.5 text-slate-500 hover:text-red-700 bg-white border border-slate-200 hover:bg-red-50 rounded-md cursor-pointer"
                                  >
                                    <RotateCcw className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => openDailyMemberModal(shift, day.index)}
                                  className="px-3 py-2 sm:px-2.5 sm:py-1.5 text-xs sm:text-[11px] font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Plus className="w-3.5 h-3.5 sm:w-3 sm:h-3" />
                                  <span>Atur</span>
                                </button>
                              </div>
                            )}
                          </div>

                          {/* Member list grouped by Jabatan */}
                          <div className="flex-1 divide-y divide-slate-100">
                            {displayMembers.length === 0 ? (
                              <div className="px-4 py-5 text-center">
                                <p className="text-xs text-slate-400 italic">
                                  {allDayMembers.length === 0
                                    ? `Belum ada karyawan di ${shift.name} hari ${day.label}.`
                                    : 'Tidak ada yang cocok dengan filter.'}
                                </p>
                                {isAttendanceAdmin && allDayMembers.length === 0 && (
                                  <button
                                    type="button"
                                    onClick={() => openDailyMemberModal(shift, day.index)}
                                    className="mt-2 px-3 py-2 sm:py-1 text-xs sm:text-[11px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md inline-flex items-center gap-1 cursor-pointer no-print"
                                  >
                                    <Plus className="w-3 h-3" />
                                    <span>Pilih Karyawan</span>
                                  </button>
                                )}
                              </div>
                            ) : (
                              groupEmployeesByPosition(displayMembers).map((posGroup) => (
                                <div key={posGroup.key}>
                                  <div
                                    className={`px-3.5 py-1.5 text-[10px] font-bold uppercase tracking-wider flex items-center justify-between border-b border-slate-200/80 ${
                                      posGroup.isLeader
                                        ? 'bg-amber-50 text-amber-900'
                                        : 'bg-slate-50 text-slate-700'
                                    }`}
                                  >
                                    <span>{posGroup.label}</span>
                                    <span className="font-mono text-[10px] opacity-75">
                                      {posGroup.employees.length}
                                    </span>
                                  </div>
                                  <div className="divide-y divide-slate-100">
                                    {posGroup.employees.map((emp, idx) => {
                                      const isRoutineOff = emp.offDays.includes(day.index);
                                      return (
                                        <div
                                          key={emp.id}
                                          className="px-3.5 py-2.5 sm:py-2 flex items-center justify-between gap-2 hover:bg-slate-50/70"
                                        >
                                          <div className="flex items-center gap-2.5 min-w-0">
                                            <span className="font-mono text-[11px] text-slate-400 w-4 shrink-0">
                                              {idx + 1}.
                                            </span>
                                            <div className="min-w-0">
                                              <div className="flex items-center gap-1.5 flex-wrap">
                                                <span className="text-xs font-semibold text-slate-900 truncate">
                                                  {emp.name}
                                                </span>
                                                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200 uppercase">
                                                  {emp.position || emp.department}
                                                </span>
                                                {isRoutineOff && (
                                                  <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                                                    Libur Rutin
                                                  </span>
                                                )}
                                              </div>
                                              <div className="text-[11px] text-slate-500 truncate">
                                                {emp.employeeCode} · {emp.department}
                                              </div>
                                            </div>
                                          </div>

                                          {isAttendanceAdmin && (
                                            <button
                                              type="button"
                                              disabled={isLocked}
                                              onClick={() =>
                                                handleRemoveEmployeeFromDailyShift(
                                                  shift,
                                                  day.index,
                                                  emp
                                                )
                                              }
                                              title={`Keluarkan ${emp.name} dari ${shift.name} hari ${day.label}`}
                                              className="p-2 sm:p-1 text-slate-400 hover:text-red-600 rounded hover:bg-red-50 shrink-0 cursor-pointer no-print"
                                            >
                                              <X className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                                            </button>
                                          )}
                                        </div>
                                      );
                                    })}
                                  </div>
                                </div>
                              ))
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Karyawan Belum Masuk Shift Hari Ini */}
                  {unscheduledEmployeesOnDay.length > 0 && (
                    <div className="px-4 sm:px-5 py-3 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center gap-2">
                      <div className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 shrink-0">
                        <Users className="w-3.5 h-3.5 text-slate-500" />
                        <span>
                          Belum Terjadwal Shift ({unscheduledEmployeesOnDay.length}):
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {unscheduledEmployeesOnDay.map((emp) => (
                          <span
                            key={emp.id}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-slate-200 text-[11px] text-slate-700 font-medium"
                          >
                            <span className="font-semibold">{emp.name}</span>
                            <span className="text-[10px] text-slate-500 uppercase font-semibold">
                              ({emp.position || emp.department})
                            </span>
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Karyawan Libur / OFF Section on Day Card */}
                  <div className="px-4 sm:px-5 py-3 bg-rose-50/70 border-t border-rose-200/80 flex flex-col gap-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="inline-flex items-center gap-1.5 text-xs font-bold text-rose-800 shrink-0">
                        <CalendarOff className="w-3.5 h-3.5 text-rose-700" />
                        <span>
                          Libur / OFF {day.label}
                          {weekDateStr ? ` (${weekDateStr.slice(8, 10)}/${weekDateStr.slice(5, 7)})` : ''} ({offEmployeesOnDay.length}):
                        </span>
                      </div>
                      {offEmployeesOnDay.length > 0 && (
                        <span className="text-[11px] text-rose-700/90 no-print">
                          Tidak dapat masuk shift sebelum libur dipindah
                        </span>
                      )}
                    </div>
                    {offEmployeesOnDay.length === 0 ? (
                      <span className="text-xs text-slate-500 italic">
                        Tidak ada karyawan libur pada hari {day.label}.
                      </span>
                    ) : (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {offEmployeesOnDay.map((emp) => {
                          const offInfo = isEmployeeOffOnShiftDay(emp, day.index, weekDateStr);
                          return (
                            <span
                              key={emp.id}
                              className="inline-flex items-center gap-1.5 pl-2.5 pr-1 py-1 rounded-lg bg-white border border-rose-200 text-[11px] text-rose-950 font-medium"
                            >
                              <span className="font-semibold">{emp.name}</span>
                              <span className="text-[10px] text-rose-700 uppercase font-semibold">
                                ({emp.position || emp.department})
                              </span>
                              {offInfo.isCustomDateOff && (
                                <span className="text-[9px] font-bold px-1 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-200">
                                  Tgl Khusus
                                </span>
                              )}
                              {isAttendanceAdmin && (
                                <button
                                  type="button"
                                  onClick={() => openMoveOffModal(emp, day.index)}
                                  title={`Pindah hari/tanggal libur ${emp.name} agar bisa masuk jadwal`}
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-50 hover:bg-rose-100 border border-rose-200 text-[10px] font-semibold text-rose-800 cursor-pointer no-print"
                                >
                                  <ArrowRightLeft className="w-2.5 h-2.5" />
                                  <span>Pindah Libur</span>
                                </button>
                              )}
                            </span>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Karyawan Sakit / Tidak Masuk Jadwal (Terpisah di bawah Libur, per hari) */}
                  <div className="px-4 sm:px-5 py-3 bg-purple-50/70 border-t border-purple-200/80 flex flex-col gap-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="inline-flex items-center gap-1.5 text-xs font-bold text-purple-900 shrink-0">
                        <HeartPulse className="w-3.5 h-3.5 text-purple-700" />
                        <span>
                          Sakit {day.label}
                          {weekDateStr ? ` (${weekDateStr.slice(8, 10)}/${weekDateStr.slice(5, 7)})` : ''} ({sickEmployeesOnDay.length}):
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 no-print">
                        <span className="text-[11px] text-purple-800/90">
                          Berlaku per hari — atur lagi di hari berikutnya jika masih sakit
                        </span>
                        {isAttendanceAdmin && weekDateStr && (
                          <button
                            type="button"
                            onClick={() => openSickModal(weekDateStr)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold text-purple-900 bg-white hover:bg-purple-100 border border-purple-300 cursor-pointer"
                          >
                            <HeartPulse className="w-3 h-3 text-purple-700" />
                            <span>Atur Sakit {day.short}</span>
                          </button>
                        )}
                      </div>
                    </div>
                    {sickEmployeesOnDay.length === 0 ? (
                      <span className="text-xs text-slate-500 italic">
                        Tidak ada karyawan sakit pada hari {day.label}.
                      </span>
                    ) : (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {sickEmployeesOnDay.map((emp) => {
                          const sickRec = sickOnDayMap?.get(emp.id);
                          const hasLetter = Boolean(sickRec?.sickNotePhoto);
                          const isBusy = quickTogglingSickEmpId === emp.id;
                          return (
                            <span
                              key={emp.id}
                              className={`inline-flex items-center gap-1.5 pl-2.5 ${
                                isAttendanceAdmin && weekDateStr ? 'pr-1' : 'pr-2.5'
                              } py-1 rounded-lg bg-white border border-purple-200 text-[11px] text-purple-950 font-medium`}
                            >
                              <span className="font-semibold">{emp.name}</span>
                              <span className="text-[10px] text-purple-700 uppercase font-semibold">
                                ({emp.position || emp.department})
                              </span>
                              <span
                                className={`text-[9px] font-bold px-1.5 py-0.5 rounded border ${
                                  hasLetter
                                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                    : 'bg-amber-50 text-amber-800 border-amber-200'
                                }`}
                              >
                                {hasLetter ? 'Dengan Surat Sakit' : 'Tanpa Surat Sakit'}
                              </span>
                              {isAttendanceAdmin && weekDateStr && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    handleQuickToggleSick(emp, weekDateStr, false)
                                  }
                                  title={`Batalkan status sakit ${emp.name} hari ${day.label}`}
                                  className="p-0.5 rounded text-purple-500 hover:text-red-600 hover:bg-red-50 disabled:opacity-40 cursor-pointer no-print"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              )}
                            </span>
                          );
                        })}
                      </div>
                    )}

                    {/* Helper 1-klik bila ada karyawan sakit kemarin yang masih sakit hari ini */}
                    {isAttendanceAdmin && weekDateStr && previousDaySickCandidates.length > 0 && (
                      <div className="pt-2 mt-0.5 border-t border-purple-200/70 flex flex-wrap items-center gap-1.5 no-print">
                        <span className="text-[11px] font-semibold text-purple-900">
                          Sakit kemarin ({prevDayLabel}):
                        </span>
                        {previousDaySickCandidates.map(({ emp, prevRec }) => {
                          const isBusy = quickTogglingSickEmpId === emp.id;
                          return (
                            <button
                              key={emp.id}
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                handleQuickToggleSick(
                                  emp,
                                  weekDateStr,
                                  true,
                                  prevRec.notes || ''
                                )
                              }
                              title={`Tandai ${emp.name} masih sakit pada hari ${day.label} (${weekDateStr})`}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white hover:bg-purple-100 border border-dashed border-purple-400 text-[11px] font-semibold text-purple-900 disabled:opacity-50 cursor-pointer"
                            >
                              <Plus className="w-3 h-3 text-purple-700" />
                              <span>{emp.name} (Masih Sakit {day.short})</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </section>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 2: Jenis Shift & Ringkasan Mingguan Karyawan */}
      {subTab === 'roster' && (
        <div className="space-y-6 no-print">
          {/* Shift Definitions */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {visibleShiftSummaries.map(
              ({ shift, style, weeklyUniqueCount, todayAssignedCount, onDutyToday, durationHours }) => (
                <div
                  key={shift.id}
                  className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden flex flex-col"
                >
                  <div
                    className={`px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3 ${style.headerBg}`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${style.iconBg} ${style.iconText}`}
                      >
                        {renderShiftIcon(style.icon, 'w-5 h-5')}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="font-display text-base font-bold text-slate-900 truncate">
                            {shift.name}
                          </h3>
                          <span
                            className={`text-[11px] font-semibold px-2 py-0.5 rounded-md border ${style.badgeBg} ${style.badgeText} ${style.badgeBorder}`}
                          >
                            {todayAssignedCount} hari ini
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 mt-0.5 font-mono tabular-nums">
                          {shift.startTime} – {shift.endTime} ({durationHours} jam) · Toleransi{' '}
                          {shift.lateToleranceMinutes} menit
                        </p>
                      </div>
                    </div>

                    {isAttendanceAdmin && (
                      <div className="flex items-center gap-1.5 shrink-0 no-print">
                        <button
                          type="button"
                          onClick={() => openEditShiftModal(shift)}
                          title="Ubah nama atau jam kerja shift"
                          className="p-1.5 text-slate-600 hover:text-slate-900 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        {shifts.length > 1 && (
                          <button
                            type="button"
                            onClick={() => openDeleteShiftModal(shift)}
                            title="Hapus shift ini"
                            className="p-1.5 text-red-600 hover:text-red-700 bg-white border border-slate-200 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="px-5 py-3.5 flex items-center justify-between gap-3 text-xs text-slate-600">
                    <div>
                      <span className="font-semibold text-slate-800">{weeklyUniqueCount} karyawan</span>{' '}
                      terjadwal minggu ini ·{' '}
                      <span className="text-emerald-700 font-semibold">{onDutyToday} masuk hari ini</span>
                    </div>
                    {isAttendanceAdmin && (
                      <button
                        type="button"
                        onClick={() => openDailyMemberModal(shift, todayWeekday)}
                        className="px-2.5 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg shrink-0 cursor-pointer"
                      >
                        Atur Hari Ini
                      </button>
                    )}
                  </div>
                </div>
              )
            )}
          </div>

          {/* Ringkasan Jadwal Mingguan per Karyawan (Dikelompokkan per Jabatan) */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-sm font-bold text-slate-900">
                  Ringkasan Jadwal Shift per Karyawan (Senin – Minggu)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Tidak ada shift default per karyawan. Seluruh jadwal diambil langsung dari tab Jadwal Harian dan dikelompokkan berdasarkan jabatan.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSubTab('harian')}
                className="px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg cursor-pointer"
              >
                {isAttendanceAdmin ? 'Atur di Jadwal Harian →' : 'Lihat Jadwal Harian →'}
              </button>
            </div>

            {filteredEmployees.length === 0 ? (
              <div className="px-5 py-8 text-center text-xs text-slate-500">
                Tidak ada karyawan yang cocok dengan filter pencarian.
              </div>
            ) : (
              <>
                {/* Mobile Card List (< md) */}
                <div className="md:hidden divide-y divide-slate-200">
                  {groupEmployeesByPosition(filteredEmployees).map((posGroup) => (
                    <div key={posGroup.key}>
                      <div
                        className={`px-4 py-2 text-[10px] font-bold uppercase tracking-wider border-b border-slate-200/80 ${
                          posGroup.isLeader
                            ? 'bg-amber-50 text-amber-900'
                            : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {posGroup.label} ({posGroup.employees.length})
                      </div>
                      <div className="divide-y divide-slate-100">
                        {posGroup.employees.map((emp) => (
                          <div key={emp.id} className="p-3.5 space-y-2.5">
                            <div>
                              <div className="text-sm font-semibold text-slate-900">
                                {emp.name}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                <span className="font-mono">{emp.employeeCode}</span> ·{' '}
                                {emp.position || emp.department}
                              </div>
                            </div>
                            <div className="grid grid-cols-7 gap-1">
                              {HARI_WEEKDAYS.map((day) => {
                                const weekDateStr = activeWeekDates[day.index];
                                const isOff = isEmployeeOffOnShiftDay(
                                  emp,
                                  day.index,
                                  weekDateStr
                                ).isOff;
                                const isSick =
                                  !isOff &&
                                  Boolean(weekDateStr && sickMapByDate.get(weekDateStr)?.has(emp.id));
                                const scheduled = getEmployeeScheduledShiftsForWeekday(
                                  emp.id,
                                  day.index,
                                  shifts
                                )[0];
                                return isOff ? (
                                  isAttendanceAdmin ? (
                                    <button
                                      key={day.index}
                                      type="button"
                                      onClick={() => openMoveOffModal(emp, day.index)}
                                      title={`Ketuk untuk pindah hari/tanggal libur ${emp.name}`}
                                      className="py-1.5 px-0.5 rounded-md bg-rose-50 border border-rose-200 text-center cursor-pointer active:bg-rose-100"
                                    >
                                      <div className="text-[9px] text-rose-700 font-semibold">
                                        {day.short}
                                      </div>
                                      <div className="text-[9px] font-bold text-rose-800 mt-0.5">
                                        OFF
                                      </div>
                                    </button>
                                  ) : (
                                    <div
                                      key={day.index}
                                      className="py-1.5 px-0.5 rounded-md bg-rose-50 border border-rose-200 text-center"
                                    >
                                      <div className="text-[9px] text-rose-700 font-semibold">
                                        {day.short}
                                      </div>
                                      <div className="text-[9px] font-bold text-rose-800 mt-0.5">
                                        OFF
                                      </div>
                                    </div>
                                  )
                                ) : isSick ? (
                                  <div
                                    key={day.index}
                                    title={`${emp.name} sakit — tidak masuk jadwal shift`}
                                    className="py-1.5 px-0.5 rounded-md bg-purple-50 border border-purple-200 text-center"
                                  >
                                    <div className="text-[9px] text-purple-700 font-semibold">
                                      {day.short}
                                    </div>
                                    <div className="text-[9px] font-bold text-purple-800 mt-0.5">
                                      SAKIT
                                    </div>
                                  </div>
                                ) : scheduled ? (
                                  isAttendanceAdmin ? (
                                    <button
                                      key={day.index}
                                      type="button"
                                      onClick={() => openDailyMemberModal(scheduled, day.index)}
                                      className="py-1.5 px-0.5 rounded-md bg-blue-50 border border-blue-200 text-center cursor-pointer active:bg-blue-100"
                                    >
                                      <div className="text-[9px] text-blue-700 font-semibold">
                                        {day.short}
                                      </div>
                                      <div className="text-[9px] font-bold text-blue-900 mt-0.5 truncate">
                                        {scheduled.name.replace(/^shift\s+/i, '')}
                                      </div>
                                    </button>
                                  ) : (
                                    <div
                                      key={day.index}
                                      className="py-1.5 px-0.5 rounded-md bg-blue-50 border border-blue-200 text-center"
                                    >
                                      <div className="text-[9px] text-blue-700 font-semibold">
                                        {day.short}
                                      </div>
                                      <div className="text-[9px] font-bold text-blue-900 mt-0.5 truncate">
                                        {scheduled.name.replace(/^shift\s+/i, '')}
                                      </div>
                                    </div>
                                  )
                                ) : (
                                  <div
                                    key={day.index}
                                    className="py-1.5 px-0.5 rounded-md bg-slate-50 border border-slate-200 text-center"
                                  >
                                    <div className="text-[9px] text-slate-400 font-semibold">
                                      {day.short}
                                    </div>
                                    <div className="text-[9px] text-slate-400 mt-0.5">—</div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Desktop Table (>= md) */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left border-collapse min-w-[820px]">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                        <th className="py-2.5 px-4 w-56">Karyawan &amp; Jabatan</th>
                        {HARI_WEEKDAYS.map((day) => (
                          <th key={day.index} className="py-2.5 px-2 text-center">
                            {day.short}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs">
                      {groupEmployeesByPosition(filteredEmployees).map((posGroup) => (
                        <React.Fragment key={posGroup.key}>
                          <tr>
                            <td
                              colSpan={8}
                              className={`px-4 py-1.5 text-[10px] font-bold uppercase tracking-wider border-y border-slate-200/80 ${
                                posGroup.isLeader
                                  ? 'bg-amber-50 text-amber-900'
                                  : 'bg-slate-100 text-slate-700'
                              }`}
                            >
                              {posGroup.label} ({posGroup.employees.length})
                            </td>
                          </tr>
                          {posGroup.employees.map((emp) => (
                            <tr key={emp.id} className="hover:bg-slate-50/70">
                              <td className="py-2.5 px-4">
                                <div className="font-semibold text-slate-900">{emp.name}</div>
                                <div className="text-[11px] text-slate-500">
                                  <span className="font-mono">{emp.employeeCode}</span> · {emp.position || emp.department}
                                </div>
                              </td>
                              {HARI_WEEKDAYS.map((day) => {
                                const weekDateStr = activeWeekDates[day.index];
                                const isOff = isEmployeeOffOnShiftDay(
                                  emp,
                                  day.index,
                                  weekDateStr
                                ).isOff;
                                const isSick =
                                  !isOff &&
                                  Boolean(weekDateStr && sickMapByDate.get(weekDateStr)?.has(emp.id));
                                const scheduled = getEmployeeScheduledShiftsForWeekday(
                                  emp.id,
                                  day.index,
                                  shifts
                                )[0];
                                return (
                                  <td key={day.index} className="py-2 px-1.5 text-center">
                                    {isOff ? (
                                      isAttendanceAdmin ? (
                                        <button
                                          type="button"
                                          onClick={() => openMoveOffModal(emp, day.index)}
                                          title={`Klik untuk pindah hari/tanggal libur ${emp.name}`}
                                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-800 font-semibold text-[10px] cursor-pointer"
                                        >
                                          <span>Libur</span>
                                          <ArrowRightLeft className="w-2.5 h-2.5 opacity-75" />
                                        </button>
                                      ) : (
                                        <span className="inline-flex items-center px-2 py-0.5 rounded bg-rose-50 border border-rose-200 text-rose-800 font-semibold text-[10px]">
                                          Libur
                                        </span>
                                      )
                                    ) : isSick ? (
                                      <span
                                        title={`${emp.name} sakit — tidak masuk jadwal shift`}
                                        className="inline-flex items-center px-2 py-0.5 rounded bg-purple-50 border border-purple-200 text-purple-800 font-semibold text-[10px]"
                                      >
                                        Sakit
                                      </span>
                                    ) : scheduled ? (
                                      isAttendanceAdmin ? (
                                        <button
                                          type="button"
                                          onClick={() => openDailyMemberModal(scheduled, day.index)}
                                          title={`${scheduled.name} (${scheduled.startTime}–${scheduled.endTime})`}
                                          className="px-2 py-0.5 rounded bg-blue-50 border border-blue-200 text-blue-900 font-semibold text-[10px] hover:bg-blue-100 cursor-pointer"
                                        >
                                          {scheduled.name.replace(/^shift\s+/i, '')}
                                        </button>
                                      ) : (
                                        <span
                                          title={`${scheduled.name} (${scheduled.startTime}–${scheduled.endTime})`}
                                          className="inline-block px-2 py-0.5 rounded bg-blue-50 border border-blue-200 text-blue-900 font-semibold text-[10px]"
                                        >
                                          {scheduled.name.replace(/^shift\s+/i, '')}
                                        </span>
                                      )
                                    ) : (
                                      <span className="text-[10px] text-slate-400 italic">
                                        —
                                      </span>
                                    )}
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                        </React.Fragment>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: Matriks Mingguan (Shift x Senin-Minggu) */}
      {subTab === 'mingguan' && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden no-print">
          <div className="px-4 sm:px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-sm font-bold text-slate-900">
                Matriks Jadwal Mingguan per Shift (Senin – Minggu)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Menampilkan siapa saja yang bertugas di setiap shift sepanjang hari dalam seminggu (mengikuti pengaturan Jadwal Harian). Klik sel untuk langsung mengubah anggota hari tersebut.
              </p>
            </div>
            <span className="text-[11px] font-semibold px-2.5 py-1 rounded-md bg-blue-50 text-blue-800 border border-blue-200">
              Kolom Biru = Hari Ini
            </span>
          </div>

          {/* Mobile Shift-Day Cards (< md) */}
          <div className="md:hidden divide-y divide-slate-200">
            {/* Mobile Day Picker Strip */}
            <div className="p-3 bg-slate-50/90 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Pilih Hari Matriks
                </span>
                <span className="text-[11px] font-mono text-slate-600 tabular-nums">
                  {mobileWeeklyDayFilter === 'ALL'
                    ? 'Semua 7 Hari'
                    : HARI_WEEKDAYS.find((d) => d.index === mobileWeeklyDayFilter)?.label || ''}
                </span>
              </div>
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                {HARI_WEEKDAYS.map((day) => {
                  const isActive = mobileWeeklyDayFilter === day.index;
                  const isTodayBtn = day.index === todayWeekday;
                  return (
                    <button
                      key={day.index}
                      type="button"
                      onClick={() => setMobileWeeklyDayFilter(day.index)}
                      className={`touch-press min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-semibold border whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                        isActive
                          ? 'bg-[#0B1222] text-white border-[#0B1222] shadow-xs'
                          : isTodayBtn
                          ? 'bg-blue-50 text-blue-800 border-blue-200 hover:bg-blue-100'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <span>{day.short}</span>
                      {isTodayBtn && (
                        <span
                          aria-hidden="true"
                          className={`w-1.5 h-1.5 rounded-full ${
                            isActive ? 'bg-sky-400' : 'bg-blue-600'
                          }`}
                        />
                      )}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => setMobileWeeklyDayFilter('ALL')}
                  className={`touch-press min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-semibold border whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                    mobileWeeklyDayFilter === 'ALL'
                      ? 'bg-[#0B1222] text-white border-[#0B1222] shadow-xs'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  Semua
                </button>
              </div>
            </div>

            {visibleShiftSummaries.map(({ shift, style }) => {
              const mobileDays =
                mobileWeeklyDayFilter === 'ALL'
                  ? HARI_WEEKDAYS
                  : HARI_WEEKDAYS.filter((d) => d.index === mobileWeeklyDayFilter);
              return (
              <div key={shift.id} className="p-3.5 space-y-2.5">
                <div className={`px-3 py-2 rounded-xl border ${style.headerBg} ${style.badgeBorder} flex items-center justify-between gap-2`}>
                  <div className="font-display text-sm font-bold text-slate-900 truncate">
                    {shift.name}
                  </div>
                  <div className="font-mono text-[11px] font-semibold text-slate-700 tabular-nums shrink-0">
                    {shift.startTime} – {shift.endTime}
                  </div>
                </div>
                <div className="space-y-1.5">
                  {mobileDays.map((day) => {
                    const weekDateStr = activeWeekDates[day.index];
                    const isTodayCol = weekDateStr === today;
                    const filteredIds = new Set(filteredEmployees.map((e) => e.id));
                    const { members } = getShiftMembersForWeekday(
                      shift,
                      day.index,
                      activeEmployees
                    );
                    const workingToday = members.filter(
                      (e) =>
                        filteredIds.has(e.id) &&
                        !isEmployeeOffOnShiftDay(e, day.index, weekDateStr).isOff &&
                        !(weekDateStr && sickMapByDate.get(weekDateStr)?.has(e.id))
                    );
                    const cardClass = `w-full text-left p-2.5 rounded-xl border transition-colors ${
                      isAttendanceAdmin ? 'cursor-pointer touch-press ' : ''
                    }${
                      isTodayCol
                        ? 'bg-blue-50/70 border-blue-300'
                        : 'bg-slate-50/70 border-slate-200'
                    }`;
                    const cardInner = (
                      <>
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <span className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                            <span>{day.label}</span>
                            {isTodayCol && (
                              <span className="text-[9px] px-1.5 py-0.5 rounded bg-blue-700 text-white font-bold">
                                Hari Ini
                              </span>
                            )}
                          </span>
                          <span className="text-[11px] font-mono text-slate-500">
                            {workingToday.length} org{isAttendanceAdmin ? ' · Ketuk atur' : ''}
                          </span>
                        </div>
                        {workingToday.length === 0 ? (
                          <div className="text-[11px] italic text-slate-400">Belum diatur</div>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            {workingToday.map((emp) => (
                              <span
                                key={emp.id}
                                className="px-2 py-0.5 rounded-md bg-white border border-slate-200 text-[11px] font-medium text-slate-800"
                              >
                                {emp.name}
                              </span>
                            ))}
                          </div>
                        )}
                      </>
                    );
                    return isAttendanceAdmin ? (
                      <button
                        key={day.index}
                        type="button"
                        onClick={() => openDailyMemberModal(shift, day.index)}
                        className={cardClass}
                      >
                        {cardInner}
                      </button>
                    ) : (
                      <div key={day.index} className={cardClass}>
                        {cardInner}
                      </div>
                    );
                  })}
                </div>
              </div>
              );
            })}

            {/* Weekly Off-day summary card on mobile */}
            <div className="p-3.5 space-y-2 bg-amber-50/40">
              <div className="font-display text-sm font-bold text-amber-950">
                Libur Mingguan
              </div>
              <div className="grid grid-cols-1 gap-1.5">
                {(mobileWeeklyDayFilter === 'ALL'
                  ? HARI_WEEKDAYS
                  : HARI_WEEKDAYS.filter((d) => d.index === mobileWeeklyDayFilter)
                ).map((day) => {
                  const weekDateStr = activeWeekDates[day.index];
                  const offEmployees = filteredEmployees.filter(
                    (emp) => isEmployeeOffOnShiftDay(emp, day.index, weekDateStr).isOff
                  );
                  return (
                    <div
                      key={day.index}
                      className="p-2.5 rounded-xl bg-white border border-amber-200 flex items-start justify-between gap-2 text-xs"
                    >
                      <span className="font-semibold text-amber-950 shrink-0 w-16">
                        {day.label}
                      </span>
                      <div className="flex-1 text-right text-[11px] text-amber-900">
                        {offEmployees.length === 0
                          ? '—'
                          : offEmployees.map((e) => e.name).join(', ')}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Separate Sick summary card directly below Weekly Off on mobile */}
            <div className="p-3.5 space-y-2 bg-purple-50/50">
              <div className="flex items-center justify-between gap-2">
                <div className="font-display text-sm font-bold text-purple-950 flex items-center gap-1.5">
                  <HeartPulse className="w-4 h-4 text-purple-700" />
                  <span>Karyawan Sakit</span>
                </div>
                {isAttendanceAdmin && (
                  <button
                    type="button"
                    onClick={() =>
                      openSickModal(
                        mobileWeeklyDayFilter === 'ALL'
                          ? today
                          : activeWeekDates[mobileWeeklyDayFilter] || today
                      )
                    }
                    className="min-h-[34px] px-2.5 py-1 text-[11px] font-semibold text-purple-900 bg-white border border-purple-300 rounded-lg hover:bg-purple-100 cursor-pointer"
                  >
                    Atur Sakit
                  </button>
                )}
              </div>
              <div className="grid grid-cols-1 gap-1.5">
                {(mobileWeeklyDayFilter === 'ALL'
                  ? HARI_WEEKDAYS
                  : HARI_WEEKDAYS.filter((d) => d.index === mobileWeeklyDayFilter)
                ).map((day) => {
                  const weekDateStr = activeWeekDates[day.index];
                  const sickOnDayMap = weekDateStr ? sickMapByDate.get(weekDateStr) : undefined;
                  const sickEmployees = filteredEmployees.filter(
                    (emp) =>
                      !isEmployeeOffOnShiftDay(emp, day.index, weekDateStr).isOff &&
                      Boolean(sickOnDayMap?.has(emp.id))
                  );
                  return (
                    <div
                      key={day.index}
                      onClick={
                        isAttendanceAdmin && weekDateStr
                          ? () => openSickModal(weekDateStr)
                          : undefined
                      }
                      className={`p-2.5 rounded-xl bg-white border border-purple-200 flex items-start justify-between gap-2 text-xs ${
                        isAttendanceAdmin && weekDateStr ? 'cursor-pointer hover:bg-purple-50/60' : ''
                      }`}
                    >
                      <span className="font-semibold text-purple-950 shrink-0 w-16">
                        {day.label}
                      </span>
                      <div className="flex-1 text-right text-[11px] text-purple-900">
                        {sickEmployees.length === 0
                          ? '—'
                          : sickEmployees
                              .map((e) => {
                                const hasLetter = Boolean(sickOnDayMap?.get(e.id)?.sickNotePhoto);
                                return `${e.name}${hasLetter ? ' (Surat)' : ''}`;
                              })
                              .join(', ')}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="hidden md:block overflow-x-auto">
            <table className="w-full border-collapse min-w-[980px]">
              <thead>
                <tr className="bg-slate-900 text-white text-xs">
                  <th className="text-left px-4 py-3 font-semibold w-44 border-r border-slate-800">
                    Shift / Jam Kerja
                  </th>
                  {HARI_WEEKDAYS.map((day) => {
                    const weekDateStr = activeWeekDates[day.index];
                    const isTodayCol = weekDateStr === today;
                    return (
                      <th
                        key={day.index}
                        className={`text-left px-3 py-3 font-semibold border-r border-slate-800 last:border-r-0 ${
                          isTodayCol ? 'bg-blue-700 text-white' : ''
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span>
                            {day.label}{' '}
                            {weekDateStr && (
                              <span className="font-mono text-[10px] opacity-80">
                                ({weekDateStr.slice(8, 10)}/{weekDateStr.slice(5, 7)})
                              </span>
                            )}
                          </span>
                          {isTodayCol && (
                            <span className="text-[10px] font-bold bg-white/20 px-1.5 py-0.5 rounded">
                              Hari Ini
                            </span>
                          )}
                        </div>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-xs">
                {visibleShiftSummaries.map(({ shift, style }) => (
                  <tr key={shift.id} className="align-top">
                    <td className={`px-4 py-3.5 border-r border-slate-200 ${style.headerBg}`}>
                      <div className="font-display font-bold text-slate-900">
                        {shift.name}
                      </div>
                      <div className="font-mono text-[11px] text-slate-600 mt-0.5">
                        {shift.startTime} – {shift.endTime}
                      </div>
                    </td>

                    {HARI_WEEKDAYS.map((day) => {
                      const weekDateStr = activeWeekDates[day.index];
                      const isTodayCol = weekDateStr === today;
                      const filteredIds = new Set(filteredEmployees.map((e) => e.id));
                      const { members } = getShiftMembersForWeekday(
                        shift,
                        day.index,
                        activeEmployees
                      );
                      const workingToday = members.filter(
                        (e) =>
                          filteredIds.has(e.id) &&
                          !isEmployeeOffOnShiftDay(e, day.index, weekDateStr).isOff &&
                          !(weekDateStr && sickMapByDate.get(weekDateStr)?.has(e.id))
                      );

                      return (
                        <td
                          key={day.index}
                          onClick={
                            isAttendanceAdmin
                              ? () => openDailyMemberModal(shift, day.index)
                              : undefined
                          }
                          title={
                            isAttendanceAdmin
                              ? `Klik untuk atur anggota ${shift.name} hari ${day.label}`
                              : `${shift.name} hari ${day.label}`
                          }
                          className={`px-3 py-3 border-r border-slate-100 last:border-r-0 ${
                            isAttendanceAdmin
                              ? 'cursor-pointer hover:bg-blue-50/60 transition-colors'
                              : ''
                          } ${isTodayCol ? 'bg-blue-50/40' : ''}`}
                        >
                          {workingToday.length === 0 ? (
                            <span className="text-[11px] italic text-slate-400">
                              Belum diatur
                            </span>
                          ) : (
                            <div className="space-y-1">
                              {workingToday.map((emp) => (
                                <div
                                  key={emp.id}
                                  className="px-2 py-1 rounded bg-slate-50 border border-slate-200/80 text-slate-800 font-medium leading-tight"
                                >
                                  <div className="truncate">{emp.name}</div>
                                  <div className="text-[10px] text-slate-500 truncate uppercase">
                                    {emp.position || emp.department}
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}

                {/* Weekly Off-day summary row */}
                <tr className="align-top bg-amber-50/40">
                  <td className="px-4 py-3.5 border-r border-slate-200 bg-amber-50">
                    <div className="font-display font-bold text-amber-950">
                      Libur Mingguan
                    </div>
                    <div className="text-[11px] text-amber-800 mt-0.5">
                      Jadwal istirahat rutin &amp; khusus minggu ini
                    </div>
                  </td>
                  {HARI_WEEKDAYS.map((day) => {
                    const weekDateStr = activeWeekDates[day.index];
                    const isTodayCol = weekDateStr === today;
                    const offEmployees = filteredEmployees.filter(
                      (emp) => isEmployeeOffOnShiftDay(emp, day.index, weekDateStr).isOff
                    );
                    return (
                      <td
                        key={day.index}
                        className={`px-3 py-3 border-r border-amber-100 last:border-r-0 ${
                          isTodayCol ? 'bg-amber-100/40' : ''
                        }`}
                      >
                        {offEmployees.length === 0 ? (
                          <span className="text-[11px] text-slate-400">—</span>
                        ) : (
                          <div className="space-y-1">
                            {offEmployees.map((emp) => (
                              <div
                                key={emp.id}
                                className="px-2 py-1 rounded bg-white border border-amber-200 text-amber-950 text-[11px] flex items-center justify-between gap-1.5"
                              >
                                <div className="min-w-0">
                                  <span className="font-semibold">{emp.name}</span>{' '}
                                  <span className="text-amber-700 text-[10px] uppercase">
                                    ({emp.position || emp.department})
                                  </span>
                                </div>
                                {isAttendanceAdmin && (
                                  <button
                                    type="button"
                                    onClick={() => openMoveOffModal(emp, day.index)}
                                    title={`Pindah hari/tanggal libur ${emp.name}`}
                                    className="p-1 rounded bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-800 shrink-0 cursor-pointer"
                                  >
                                    <ArrowRightLeft className="w-3 h-3" />
                                  </button>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </td>
                    );
                  })}
                </tr>

                {/* Separate Sick summary row directly below Libur Mingguan */}
                <tr className="align-top bg-purple-50/40">
                  <td className="px-4 py-3.5 border-r border-slate-200 bg-purple-50">
                    <div className="font-display font-bold text-purple-950 flex items-center gap-1.5">
                      <HeartPulse className="w-3.5 h-3.5 text-purple-700 shrink-0" />
                      <span>Karyawan Sakit</span>
                    </div>
                    <div className="text-[11px] text-purple-800 mt-0.5">
                      Otomatis tidak masuk jadwal shift
                    </div>
                    {isAttendanceAdmin && (
                      <button
                        type="button"
                        onClick={() => openSickModal(today)}
                        className="mt-2 inline-flex items-center gap-1 px-2 py-1 text-[10px] font-semibold text-purple-900 bg-white border border-purple-300 rounded-md hover:bg-purple-100 cursor-pointer"
                      >
                        <HeartPulse className="w-3 h-3 text-purple-700" />
                        <span>Atur Sakit</span>
                      </button>
                    )}
                  </td>
                  {HARI_WEEKDAYS.map((day) => {
                    const weekDateStr = activeWeekDates[day.index];
                    const isTodayCol = weekDateStr === today;
                    const sickOnDayMap = weekDateStr ? sickMapByDate.get(weekDateStr) : undefined;
                    const sickEmployees = filteredEmployees.filter(
                      (emp) =>
                        !isEmployeeOffOnShiftDay(emp, day.index, weekDateStr).isOff &&
                        Boolean(sickOnDayMap?.has(emp.id))
                    );
                    return (
                      <td
                        key={day.index}
                        onClick={
                          isAttendanceAdmin && weekDateStr
                            ? () => openSickModal(weekDateStr)
                            : undefined
                        }
                        title={
                          isAttendanceAdmin && weekDateStr
                            ? `Klik untuk atur karyawan sakit hari ${day.label}`
                            : undefined
                        }
                        className={`px-3 py-3 border-r border-purple-100 last:border-r-0 ${
                          isAttendanceAdmin && weekDateStr
                            ? 'cursor-pointer hover:bg-purple-100/50 transition-colors'
                            : ''
                        } ${isTodayCol ? 'bg-purple-100/40' : ''}`}
                      >
                        {sickEmployees.length === 0 ? (
                          <span className="text-[11px] text-slate-400">
                            {isAttendanceAdmin ? '+ Atur sakit' : '—'}
                          </span>
                        ) : (
                          <div className="space-y-1">
                            {sickEmployees.map((emp) => {
                              const hasLetter = Boolean(sickOnDayMap?.get(emp.id)?.sickNotePhoto);
                              return (
                                <div
                                  key={emp.id}
                                  className="px-2 py-1 rounded bg-white border border-purple-200 text-purple-950 text-[11px] space-y-0.5"
                                >
                                  <div className="min-w-0">
                                    <span className="font-semibold">{emp.name}</span>{' '}
                                    <span className="text-purple-700 text-[10px] uppercase">
                                      ({emp.position || emp.department})
                                    </span>
                                  </div>
                                  <div className="text-[9px] font-semibold">
                                    {hasLetter ? (
                                      <span className="text-emerald-700">Dengan Surat Sakit</span>
                                    ) : (
                                      <span className="text-amber-700">Tanpa Surat Sakit</span>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </td>
                    );
                  })}
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: Preview Jadwal Siap Cetak & Ringkasan Karyawan */}
      {subTab === 'preview' && (
        <div className="space-y-4 sm:space-y-5 no-print">
          {/* Preview Controls Header */}
          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs space-y-3.5">
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <Eye className="w-4 h-4 text-blue-700" />
                  <h3 className="font-display text-sm sm:text-base font-bold text-slate-900">
                    Preview Jadwal Shift
                  </h3>
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-blue-50 text-blue-800 border border-blue-200">
                    {selectedWeekdayFilter === 'ALL'
                      ? 'Senin – Minggu (7 Hari)'
                      : `Hari ${HARI_MAP[selectedWeekdayFilter]?.label}`}
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  Pratinjau langsung hasil akhir tabel jadwal sebelum dicetak, diunduh ke JPG, atau diekspor ke Excel.
                </p>
              </div>

              <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 w-full lg:w-auto">
                {/* Format Toggle */}
                <div className="col-span-2 sm:col-span-1 grid grid-cols-2 sm:inline-flex items-center bg-slate-100 p-1 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setPreviewFormat('cetak')}
                    className={`px-3 py-2 sm:py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                      previewFormat === 'cetak'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Format Cetak / Excel
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewFormat('karyawan')}
                    className={`px-3 py-2 sm:py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                      previewFormat === 'karyawan'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Per Karyawan
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setSubTab('harian')}
                  className="px-3 py-2.5 sm:py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>{isAttendanceAdmin ? 'Edit Jadwal' : 'Kembali ke Harian'}</span>
                </button>
                <button
                  type="button"
                  disabled={exportingExcel || exportingJpg || loading}
                  onClick={() => handleExportExcel()}
                  className="px-3 py-2.5 sm:py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 disabled:opacity-50 rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>Ekspor Excel</span>
                </button>
                <button
                  type="button"
                  disabled={exportingJpg || exportingExcel || loading}
                  onClick={() => handleExportJpg(undefined, previewFormat)}
                  className="px-3 py-2.5 sm:py-2 text-xs font-semibold text-sky-800 bg-sky-50 border border-sky-200 hover:bg-sky-100 disabled:opacity-50 rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <FileImage className="w-3.5 h-3.5" />
                  <span>{exportingJpg ? 'Menyiapkan JPG...' : 'Unduh JPG'}</span>
                </button>
                <button
                  type="button"
                  disabled={exportingJpg || exportingExcel || loading}
                  onClick={() => handleOpenWaShare(undefined, previewFormat)}
                  className="px-3 py-2.5 sm:py-2 text-xs font-semibold text-white bg-[#16A34A] hover:bg-[#15803D] disabled:opacity-50 rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>Share WA</span>
                </button>
                <button
                  type="button"
                  onClick={() => handlePrintSchedule()}
                  className="col-span-2 sm:col-span-1 px-3.5 py-2.5 sm:py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Cetak Sekarang</span>
                </button>
              </div>
            </div>

            {/* Day Filter Bar inside Preview */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedWeekdayFilter('ALL')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    selectedWeekdayFilter === 'ALL'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  Semua Hari
                </button>
                {HARI_WEEKDAYS.map((day) => {
                  const isActive = selectedWeekdayFilter === day.index;
                  const isToday = day.index === todayWeekday;
                  return (
                    <button
                      key={day.index}
                      type="button"
                      onClick={() => setSelectedWeekdayFilter(day.index)}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                        isActive
                          ? 'bg-blue-700 text-white border-blue-700'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <span>{day.label}</span>
                      {isToday && (
                        <span
                          className={`text-[9px] px-1.5 py-0.5 rounded font-bold ${
                            isActive
                              ? 'bg-white/20 text-white'
                              : 'bg-blue-50 text-blue-700'
                          }`}
                        >
                          Hari Ini
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600">
                <span>
                  Terjadwal:{' '}
                  <strong className="font-mono text-emerald-700">
                    {previewQaStats.totalAssignedSlots}
                  </strong>{' '}
                  slot kerja
                </span>
                <span>•</span>
                <span>
                  Libur:{' '}
                  <strong className="font-mono text-rose-700">
                    {previewQaStats.totalOffSlots}
                  </strong>{' '}
                  slot OFF
                </span>
                {previewQaStats.totalSickSlots > 0 && (
                  <>
                    <span>•</span>
                    <span>
                      Sakit:{' '}
                      <strong className="font-mono text-purple-700">
                        {previewQaStats.totalSickSlots}
                      </strong>{' '}
                      slot sakit
                    </span>
                  </>
                )}
                {previewQaStats.totalUnscheduledSlots > 0 && (
                  <>
                    <span>•</span>
                    <span className="font-semibold text-amber-700">
                      {previewQaStats.totalUnscheduledSlots} slot belum masuk shift
                    </span>
                  </>
                )}
              </div>
            </div>

            {previewQaStats.unscheduledItems.length > 0 && (
              <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <div className="flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-bold">Catatan Pra-Cetak:</span> Beberapa karyawan aktif tidak libur namun belum masuk shift pada:{' '}
                    <span className="font-semibold">
                      {previewQaStats.unscheduledItems
                        .map((item) => `${item.dayLabel} (${item.employeeNames.length} org)`)
                        .join(', ')}
                    </span>
                    .
                  </div>
                </div>
                {isAttendanceAdmin && (
                  <button
                    type="button"
                    onClick={() => setSubTab('harian')}
                    className="px-2.5 py-1 text-[11px] font-semibold bg-white border border-amber-300 text-amber-900 hover:bg-amber-100 rounded-md shrink-0 cursor-pointer self-start sm:self-auto"
                  >
                    Lengkapi Sekarang →
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Paper Sheet Preview Container */}
          <div className="bg-white rounded-xl border border-slate-300 shadow-sm p-2.5 sm:p-6 space-y-4 sm:space-y-5">
            {/* Official Document Header */}
            <div className="border-b-2 border-slate-900 pb-3.5 flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-widest text-slate-500">
                  {settings.companyName} · {settings.companySubtitle}
                </div>
                <h4 className="font-display text-base sm:text-lg font-extrabold text-slate-900 uppercase tracking-wide mt-0.5">
                  Jadwal Shift Karyawan
                </h4>
                <p className="text-xs text-slate-600 mt-0.5">
                  Cakupan:{' '}
                  <strong className="text-slate-900">
                    {selectedWeekdayFilter === 'ALL'
                      ? 'Mingguan (Senin – Minggu)'
                      : `Hari ${HARI_MAP[selectedWeekdayFilter]?.label}`}
                  </strong>{' '}
                  · {shifts.length} Shift Aktif · {activeEmployees.length} Karyawan Aktif
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                {shifts.map((s) => (
                  <span
                    key={s.id}
                    className="px-2 py-1 rounded bg-slate-100 border border-slate-200 font-mono text-slate-800 font-semibold"
                  >
                    {s.name}: {s.startTime}–{s.endTime}
                  </span>
                ))}
              </div>
            </div>

            {previewFormat === 'cetak' ? (
              <div className="space-y-6">
                {buildDailyScheduleBlocks({
                  shifts,
                  employees: activeEmployees,
                  days: visibleWeekdays,
                  attendanceRecords,
                  referenceDateStr: selectedWeekRefDate,
                }).map((block) => {
                  const colCount = Math.max(1, block.shiftHeaders.length);
                  const offText = `OFF : ${block.offNames.length > 0 ? block.offNames.join(', ') : '-'}`;
                  const sickText = `SAKIT : ${block.sickNames.length > 0 ? block.sickNames.join(', ') : '-'}`;
                  const q = searchQuery.trim().toLowerCase();

                  return (
                    <div key={block.dayIndex} className="space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-slate-500">
                        <span className="font-semibold text-slate-700">
                          Lembar Hari {HARI_MAP[block.dayIndex]?.label}
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={exportingExcel || exportingJpg || loading}
                            onClick={() => handleExportExcel(block.dayIndex)}
                            className="text-emerald-700 hover:underline disabled:opacity-50 font-semibold cursor-pointer"
                          >
                            Ekspor Hari Ini
                          </button>
                          <span>·</span>
                          <button
                            type="button"
                            disabled={exportingJpg || exportingExcel || loading}
                            onClick={() => handleExportJpg(block.dayIndex, 'cetak')}
                            className="text-sky-700 hover:underline disabled:opacity-50 font-semibold cursor-pointer"
                          >
                            JPG Hari Ini
                          </button>
                          <span>·</span>
                          <button
                            type="button"
                            disabled={exportingJpg || exportingExcel || loading}
                            onClick={() => handleOpenWaShare(block.dayIndex, 'cetak')}
                            className="text-emerald-700 hover:underline disabled:opacity-50 font-semibold cursor-pointer"
                          >
                            Share WA
                          </button>
                          <span>·</span>
                          <button
                            type="button"
                            onClick={() => handlePrintSchedule(block.dayIndex)}
                            className="text-blue-700 hover:underline font-semibold cursor-pointer"
                          >
                            Cetak Hari Ini
                          </button>
                        </div>
                      </div>

                      <div className="w-full">
                        <table className="w-full border-collapse border sm:border-2 border-black text-black font-sans table-fixed">
                          <thead>
                            <tr>
                              <th
                                colSpan={colCount}
                                className="bg-[#00B0F0] text-black font-bold text-center text-[11px] sm:text-[13px] py-1 sm:py-1.5 px-1.5 sm:px-2 border-b sm:border-b-2 border-black uppercase tracking-wide"
                              >
                                {block.dayLabel}
                              </th>
                            </tr>
                            <tr>
                              {block.shiftHeaders.map((header, idx) => {
                                const headerMatch = header.match(/^(.+?)\s+(\(.+\))$/);
                                return (
                                  <th
                                    key={idx}
                                    className="bg-white text-black font-bold text-center text-[9px] sm:text-[11px] leading-tight py-1 sm:py-1.5 px-1 sm:px-2 border-b sm:border-b-2 border-black border-r sm:border-r-2 last:border-r-0 break-words"
                                  >
                                    {headerMatch ? (
                                      <>
                                        <span>{headerMatch[1]}</span>{' '}
                                        <span className="block sm:inline font-semibold sm:font-bold text-[8px] sm:text-[11px]">
                                          {headerMatch[2]}
                                        </span>
                                      </>
                                    ) : (
                                      header
                                    )}
                                  </th>
                                );
                              })}
                            </tr>
                          </thead>
                          <tbody>
                            {block.roleGroups.length === 0 ? (
                              <tr>
                                <td
                                  colSpan={colCount}
                                  className="bg-white text-center text-[10px] sm:text-[11px] py-4 px-2 border-b border-black text-slate-500"
                                >
                                  Belum ada data karyawan aktif.
                                </td>
                              </tr>
                            ) : (
                              block.roleGroups.map((group) => (
                                <React.Fragment key={group.key}>
                                  <tr>
                                    <td
                                      colSpan={colCount}
                                      className={`${
                                        group.isLeader ? 'bg-[#FFC000]' : 'bg-[#FFFF00]'
                                      } text-black font-bold text-center text-[9px] sm:text-[11px] py-0.5 sm:py-1 px-1.5 sm:px-2 border-t sm:border-t-2 border-b border-black uppercase`}
                                    >
                                      {group.label}
                                    </td>
                                  </tr>
                                  {group.rows.map((rRow, rIdx) => (
                                    <tr key={rIdx}>
                                      {rRow.cells.map((cellVal, cIdx) => {
                                        const isSearchMatch =
                                          Boolean(q) && cellVal.toLowerCase().includes(q);
                                        return (
                                          <td
                                            key={cIdx}
                                            className={`${
                                              isSearchMatch
                                                ? 'bg-sky-100 font-bold'
                                                : 'bg-white font-normal'
                                            } text-black text-left text-[9px] sm:text-[11px] leading-tight py-1 sm:py-1.5 px-1 sm:px-2.5 border-t border-b border-black border-r sm:border-r-2 last:border-r-0 h-6 sm:h-7 align-middle break-words`}
                                          >
                                            {cellVal}
                                          </td>
                                        );
                                      })}
                                    </tr>
                                  ))}
                                </React.Fragment>
                              ))
                            )}
                          </tbody>
                          <tfoot>
                            <tr>
                              <td
                                colSpan={colCount}
                                className="bg-[#FF0000] text-white font-bold text-left text-[9px] sm:text-[11px] leading-snug py-1 sm:py-1.5 px-1.5 sm:px-2.5 border-t sm:border-t-2 border-black uppercase break-words"
                              >
                                {offText}
                              </td>
                            </tr>
                            <tr>
                              <td
                                colSpan={colCount}
                                className="bg-[#F3E8FF] text-[#6B21A8] font-bold text-left text-[9px] sm:text-[11px] leading-snug py-1 sm:py-1.5 px-1.5 sm:px-2.5 border-t border-black uppercase break-words"
                              >
                                {sickText}
                              </td>
                            </tr>
                          </tfoot>
                        </table>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              /* Preview Format Ringkas per Karyawan */
              <>
                {/* Mobile Cards (< md) */}
                <div className="md:hidden divide-y divide-slate-200 border border-slate-200 rounded-lg overflow-hidden">
                  {filteredEmployees.length === 0 ? (
                    <div className="py-8 text-center text-xs text-slate-500">
                      Tidak ada karyawan yang cocok dengan filter aktif.
                    </div>
                  ) : (
                    groupEmployeesByPosition(filteredEmployees).map((posGroup) => (
                      <div key={posGroup.key}>
                        <div
                          className={`px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider border-b border-slate-300 ${
                            posGroup.isLeader
                              ? 'bg-[#FFC000] text-black'
                              : 'bg-[#FFFF00] text-black'
                          }`}
                        >
                          {posGroup.label} ({posGroup.employees.length})
                        </div>
                        <div className="divide-y divide-slate-200">
                          {posGroup.employees.map((emp) => {
                            let workCount = 0;
                            let offCount = 0;
                            let sickCount = 0;
                            const cells = visibleWeekdays.map((day) => {
                              const weekDateStr = activeWeekDates[day.index];
                              const isOff = isEmployeeOffOnShiftDay(
                                emp,
                                day.index,
                                weekDateStr
                              ).isOff;
                              const isSick =
                                !isOff &&
                                Boolean(weekDateStr && sickMapByDate.get(weekDateStr)?.has(emp.id));
                              const scheduled = getEmployeeScheduledShiftsForWeekday(
                                emp.id,
                                day.index,
                                shifts
                              )[0];
                              if (isOff) offCount += 1;
                              else if (isSick) sickCount += 1;
                              else if (scheduled) workCount += 1;
                              return { day, isOff, isSick, scheduled };
                            });
                            return (
                              <div key={emp.id} className="p-3 space-y-2">
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <div className="text-xs font-bold text-slate-900 truncate">
                                      {emp.name}
                                    </div>
                                    <div className="text-[10px] text-slate-500">
                                      {emp.employeeCode} · {emp.position || emp.department}
                                    </div>
                                  </div>
                                  <div className="font-mono text-[11px] shrink-0">
                                    <span className="font-bold text-emerald-700">{workCount}M</span>
                                    <span className="text-slate-400"> / </span>
                                    <span className="font-bold text-rose-700">{offCount}L</span>
                                    {sickCount > 0 && (
                                      <>
                                        <span className="text-slate-400"> / </span>
                                        <span className="font-bold text-purple-700">{sickCount}S</span>
                                      </>
                                    )}
                                  </div>
                                </div>
                                <div
                                  className={`grid ${
                                    visibleWeekdays.length === 1 ? 'grid-cols-1' : 'grid-cols-7'
                                  } gap-1`}
                                >
                                  {cells.map(({ day, isOff, isSick, scheduled }) => (
                                    <div
                                      key={day.index}
                                      className={`py-1 px-0.5 rounded text-center border text-[9px] ${
                                        isOff
                                          ? 'bg-rose-600 text-white border-rose-600 font-bold'
                                          : isSick
                                            ? 'bg-purple-600 text-white border-purple-600 font-bold'
                                            : scheduled
                                              ? 'bg-blue-50 text-blue-900 border-blue-200 font-semibold'
                                              : 'bg-slate-50 text-slate-400 border-slate-200'
                                      }`}
                                    >
                                      <div>{day.short}</div>
                                      <div className="truncate mt-0.5">
                                        {isOff
                                          ? 'OFF'
                                          : isSick
                                            ? 'SAKIT'
                                            : scheduled
                                              ? scheduled.name.replace(/^shift\s+/i, '')
                                              : '—'}
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))
                  )}
                </div>

                {/* Desktop Table (>= md) */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full min-w-[780px] border-collapse border border-slate-300 text-xs">
                    <thead>
                      <tr className="bg-slate-900 text-white">
                        <th className="py-2.5 px-3 text-left font-semibold border-r border-slate-700 w-10">
                          No
                        </th>
                        <th className="py-2.5 px-3 text-left font-semibold border-r border-slate-700 w-56">
                          Nama Karyawan &amp; Jabatan
                        </th>
                        {visibleWeekdays.map((day) => (
                          <th
                            key={day.index}
                            className="py-2.5 px-2 text-center font-semibold border-r border-slate-700"
                          >
                            {day.label}
                          </th>
                        ))}
                        <th className="py-2.5 px-3 text-center font-semibold w-24">
                          Masuk / Off
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {filteredEmployees.length === 0 ? (
                        <tr>
                          <td
                            colSpan={visibleWeekdays.length + 3}
                            className="py-8 text-center text-slate-500"
                          >
                            Tidak ada karyawan yang cocok dengan filter aktif.
                          </td>
                        </tr>
                      ) : (
                        groupEmployeesByPosition(filteredEmployees).map((posGroup) => (
                          <React.Fragment key={posGroup.key}>
                            <tr>
                              <td
                                colSpan={visibleWeekdays.length + 3}
                                className={`px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider border-y border-slate-300 ${
                                  posGroup.isLeader
                                    ? 'bg-[#FFC000] text-black'
                                    : 'bg-[#FFFF00] text-black'
                                }`}
                              >
                                {posGroup.label} ({posGroup.employees.length})
                              </td>
                            </tr>
                            {posGroup.employees.map((emp, idx) => {
                              let workCount = 0;
                              let offCount = 0;
                              let sickCount = 0;
                              return (
                                <tr key={emp.id} className="hover:bg-slate-50/70">
                                  <td className="py-2 px-3 font-mono text-[11px] text-slate-500 border-r border-slate-200 text-center">
                                    {idx + 1}
                                  </td>
                                  <td className="py-2 px-3 border-r border-slate-200">
                                    <div className="font-semibold text-slate-900">{emp.name}</div>
                                    <div className="text-[10px] text-slate-500">
                                      {emp.employeeCode} · {emp.position || emp.department}
                                    </div>
                                  </td>
                                  {visibleWeekdays.map((day) => {
                                    const weekDateStr = activeWeekDates[day.index];
                                    const isOff = isEmployeeOffOnShiftDay(
                                      emp,
                                      day.index,
                                      weekDateStr
                                    ).isOff;
                                    const isSick =
                                      !isOff &&
                                      Boolean(
                                        weekDateStr && sickMapByDate.get(weekDateStr)?.has(emp.id)
                                      );
                                    const scheduled = getEmployeeScheduledShiftsForWeekday(
                                      emp.id,
                                      day.index,
                                      shifts
                                    )[0];
                                    if (isOff) offCount += 1;
                                    else if (isSick) sickCount += 1;
                                    else if (scheduled) workCount += 1;

                                    const styleIdx = scheduled
                                      ? shifts.findIndex((s) => s.id === scheduled.id)
                                      : 0;
                                    const shiftStyle = scheduled
                                      ? getShiftVisualStyle(scheduled.name, Math.max(0, styleIdx))
                                      : null;

                                    return (
                                      <td
                                        key={day.index}
                                        className="py-2 px-1.5 text-center border-r border-slate-200"
                                      >
                                        {isOff ? (
                                          <span className="inline-block px-2 py-0.5 rounded bg-rose-600 text-white font-bold text-[10px]">
                                            OFF
                                          </span>
                                        ) : isSick ? (
                                          <span className="inline-block px-2 py-0.5 rounded bg-purple-600 text-white font-bold text-[10px]">
                                            SAKIT
                                          </span>
                                        ) : scheduled && shiftStyle ? (
                                          <div
                                            className={`inline-flex flex-col items-center px-2 py-0.5 rounded border text-[10px] font-semibold ${shiftStyle.badgeBg} ${shiftStyle.badgeText} ${shiftStyle.badgeBorder}`}
                                          >
                                            <span>{scheduled.name.replace(/^shift\s+/i, '')}</span>
                                            <span className="font-mono text-[9px] opacity-80">
                                              {scheduled.startTime}–{scheduled.endTime}
                                            </span>
                                          </div>
                                        ) : (
                                          <span className="text-[11px] text-slate-400 italic">
                                            —
                                          </span>
                                        )}
                                      </td>
                                    );
                                  })}
                                  <td className="py-2 px-3 text-center font-mono text-[11px]">
                                    <span className="font-bold text-emerald-700">{workCount}</span>
                                    <span className="text-slate-400"> / </span>
                                    <span className="font-bold text-rose-700">{offCount}</span>
                                    {sickCount > 0 && (
                                      <>
                                        <span className="text-slate-400"> / </span>
                                        <span className="font-bold text-purple-700">{sickCount}S</span>
                                      </>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </React.Fragment>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* MODAL A: Atur Anggota Harian (per Shift & Hari) */}
      {dailyModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-end sm:items-center justify-center p-0 sm:p-4 no-print">
          <div className="bg-white w-full max-w-2xl rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-xl overflow-hidden flex flex-col max-h-[92dvh] sm:max-h-[90vh]">
            <div className="bg-slate-950 px-5 py-4 text-white flex items-center justify-between shrink-0">
              <div>
                <h3 className="font-display text-sm font-bold">
                  Atur Anggota {dailyModal.shift.name} — Hari{' '}
                  {HARI_MAP[dailyModal.dayIndex]?.label}
                </h3>
                <p className="text-[11px] text-slate-400 font-mono">
                  Jam Kerja: {dailyModal.shift.startTime} – {dailyModal.shift.endTime} • Centang siapa saja yang masuk di shift ini
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDailyModal(null)}
                className="p-2 text-slate-400 hover:text-white rounded-md cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveDailyModal} className="flex flex-col flex-1 min-h-0">
              <div className="p-4 border-b border-slate-200 bg-slate-50 space-y-3 shrink-0">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={dailyModalSearch}
                    onChange={(e) => setDailyModalSearch(e.target.value)}
                    placeholder="Cari nama karyawan, jabatan, atau kode..."
                    className="w-full pl-9 pr-3 py-2.5 sm:py-2 text-sm sm:text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-700">
                    Terpilih untuk {dailyModal.shift.name} ({HARI_MAP[dailyModal.dayIndex]?.label}):{' '}
                    {dailyModalSelectedIds.size} karyawan
                  </span>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        setDailyModalError(null);
                        const modalWeekDate = activeWeekDates[dailyModal.dayIndex];
                        const modalSickMap = modalWeekDate
                          ? sickMapByDate.get(modalWeekDate)
                          : undefined;
                        setDailyModalSelectedIds((prev) => {
                          const next = new Set(prev);
                          dailyModalFilteredEmployees.forEach((emp) => {
                            const isOff = isEmployeeOffOnShiftDay(
                              emp,
                              dailyModal.dayIndex,
                              modalWeekDate
                            ).isOff;
                            const isSick = !isOff && Boolean(modalSickMap?.has(emp.id));
                            if (!dailyOtherShiftMap.has(emp.id) && !isOff && !isSick) {
                              next.add(emp.id);
                            }
                          });
                          return next;
                        });
                      }}
                      className="text-blue-700 hover:underline font-semibold py-1 cursor-pointer"
                    >
                      Pilih semua yang tersedia
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDailyModalError(null);
                        setDailyModalSelectedIds(new Set());
                      }}
                      className="text-slate-600 hover:underline font-medium py-1 cursor-pointer"
                    >
                      Kosongkan
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <span className="text-[11px] font-semibold text-slate-600">
                    Terapkan ke:
                  </span>
                  {(
                    [
                      {
                        id: 'single',
                        label: `Hanya ${HARI_MAP[dailyModal.dayIndex]?.label}`,
                      },
                      { id: 'weekdays', label: 'Senin – Sabtu' },
                      { id: 'all', label: 'Semua Hari (Senin – Minggu)' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setDailyModalApplyScope(opt.id);
                        setDailyModalError(null);
                      }}
                      className={`px-2.5 py-1.5 sm:py-1 text-[11px] font-semibold rounded-md border cursor-pointer ${
                        dailyModalApplyScope === opt.id
                          ? 'bg-blue-700 text-white border-blue-700'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <div className="text-[11px] text-slate-600 bg-white border border-slate-200 rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-start gap-2 flex-1 min-w-[200px]">
                    <AlertCircle className="w-3.5 h-3.5 text-blue-600 shrink-0 mt-0.5" />
                    <span>
                      Karyawan yang berstatus <strong>Libur</strong> atau <strong>Sakit</strong> tidak masuk jadwal shift. Anda dapat langsung mengatur siapa yang sakit lewat tombol di samping atau per baris karyawan.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      openSickModal(activeWeekDates[dailyModal.dayIndex] || today)
                    }
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-purple-900 bg-purple-50 hover:bg-purple-100 border border-purple-200 shrink-0 cursor-pointer"
                  >
                    <HeartPulse className="w-3.5 h-3.5 text-purple-700" />
                    <span>Atur Karyawan Sakit</span>
                  </button>
                </div>

                {dailyOffEmployeesOnModalDay.length > 0 && (
                  <div className="text-[11px] text-rose-900 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2 flex items-start gap-2">
                    <CalendarOff className="w-3.5 h-3.5 text-rose-700 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-bold">
                        Sedang Libur {HARI_MAP[dailyModal.dayIndex]?.label} ({dailyOffEmployeesOnModalDay.length}):
                      </span>{' '}
                      <span>
                        {dailyOffEmployeesOnModalDay
                          .map((e) => `${e.name} (${e.position || e.department})`)
                          .join(', ')}
                      </span>
                    </div>
                  </div>
                )}

                {dailySickEmployeesOnModalDay.length > 0 && (
                  <div className="text-[11px] text-purple-900 bg-purple-50 border border-purple-200 rounded-lg px-3 py-2 flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2">
                      <HeartPulse className="w-3.5 h-3.5 text-purple-700 shrink-0 mt-0.5" />
                      <div>
                        <span className="font-bold">
                          Sedang Sakit {HARI_MAP[dailyModal.dayIndex]?.label} ({dailySickEmployeesOnModalDay.length}):
                        </span>{' '}
                        <span>
                          {dailySickEmployeesOnModalDay
                            .map(({ emp }) => `${emp.name} (${emp.position || emp.department})`)
                            .join(', ')}
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                {dailyModalError && (
                  <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-800 flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    <span>{dailyModalError}</span>
                  </div>
                )}
              </div>

              <div className="flex-1 overflow-y-auto">
                {dailyModalGroupedEmployees.length === 0 ? (
                  <div className="px-5 py-8 text-center text-xs text-slate-400">
                    Tidak ada karyawan yang cocok dengan pencarian.
                  </div>
                ) : (
                  dailyModalGroupedEmployees.map((posGroup) => {
                    const modalWeekDate = activeWeekDates[dailyModal.dayIndex];
                    const modalSickMap = modalWeekDate
                      ? sickMapByDate.get(modalWeekDate)
                      : undefined;
                    const eligibleInGroup = posGroup.employees.filter(
                      (emp) =>
                        !dailyOtherShiftMap.has(emp.id) &&
                        !isEmployeeOffOnShiftDay(emp, dailyModal.dayIndex, modalWeekDate).isOff &&
                        !modalSickMap?.has(emp.id)
                    );
                    const allEligibleChecked =
                      eligibleInGroup.length > 0 &&
                      eligibleInGroup.every((emp) => dailyModalSelectedIds.has(emp.id));

                    return (
                      <div key={posGroup.key} className="border-b border-slate-200 last:border-b-0">
                        <div
                          className={`sticky top-0 z-10 px-4 sm:px-5 py-2 border-b border-slate-200 flex items-center justify-between gap-2 ${
                            posGroup.isLeader ? 'bg-amber-50' : 'bg-slate-100'
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-900">
                              {posGroup.label}
                            </span>
                            <span className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-600">
                              {posGroup.employees.length}
                            </span>
                          </div>
                          {eligibleInGroup.length > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setDailyModalError(null);
                                setDailyModalSelectedIds((prev) => {
                                  const next = new Set(prev);
                                  if (allEligibleChecked) {
                                    eligibleInGroup.forEach((emp) => next.delete(emp.id));
                                  } else {
                                    eligibleInGroup.forEach((emp) => next.add(emp.id));
                                  }
                                  return next;
                                });
                              }}
                              className="text-[11px] font-semibold text-blue-700 hover:underline cursor-pointer"
                            >
                              {allEligibleChecked ? 'Lepas Grup' : 'Pilih Grup'}
                            </button>
                          )}
                        </div>

                        <div className="divide-y divide-slate-100">
                          {posGroup.employees.map((emp) => {
                            const offInfo = isEmployeeOffOnShiftDay(
                              emp,
                              dailyModal.dayIndex,
                              modalWeekDate
                            );
                            const isOffBlocked = offInfo.isOff;
                            const sickRec = !isOffBlocked ? modalSickMap?.get(emp.id) : undefined;
                            const isSickBlocked = Boolean(sickRec);
                            const checked =
                              !isOffBlocked &&
                              !isSickBlocked &&
                              dailyModalSelectedIds.has(emp.id);
                            const otherShifts = dailyOtherShiftMap.get(emp.id) ?? [];
                            const isBlockedByOtherShift = otherShifts.length > 0 && !checked;
                            const isDisabledRow =
                              isBlockedByOtherShift || isOffBlocked || isSickBlocked;
                            const checkboxId = `daily-emp-${emp.id}`;

                            return (
                              <div
                                key={emp.id}
                                className={`px-4 sm:px-5 py-3 sm:py-2.5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 ${
                                  isOffBlocked
                                    ? 'bg-amber-50/40'
                                    : isSickBlocked
                                      ? 'bg-purple-50/50'
                                      : isBlockedByOtherShift
                                        ? 'bg-slate-50/80 opacity-65'
                                        : checked
                                          ? 'bg-blue-50/40 hover:bg-blue-50/60'
                                          : 'hover:bg-slate-50'
                                }`}
                              >
                                <label
                                  htmlFor={checkboxId}
                                  className={`flex items-center gap-3 min-w-0 flex-1 ${
                                    isDisabledRow ? 'cursor-not-allowed' : 'cursor-pointer'
                                  }`}
                                >
                                  <input
                                    id={checkboxId}
                                    type="checkbox"
                                    checked={checked}
                                    disabled={isDisabledRow}
                                    onChange={(e) => {
                                      const isChecked = e.target.checked;
                                      if (
                                        isChecked &&
                                        (otherShifts.length > 0 || isOffBlocked || isSickBlocked)
                                      ) {
                                        return;
                                      }
                                      setDailyModalError(null);
                                      setDailyModalSelectedIds((prev) => {
                                        const next = new Set(prev);
                                        if (isChecked) next.add(emp.id);
                                        else next.delete(emp.id);
                                        return next;
                                      });
                                    }}
                                    className="w-4 h-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600 disabled:opacity-50"
                                  />
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span className="text-xs font-semibold text-slate-900 truncate">
                                        {emp.name}
                                      </span>
                                      <span className="font-mono text-[11px] text-slate-500">
                                        ({emp.employeeCode})
                                      </span>
                                      <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200 uppercase">
                                        {emp.position || emp.department}
                                      </span>
                                    </div>
                                    <div className="text-[11px] text-slate-500 truncate">
                                      {emp.department} · {emp.position}
                                    </div>
                                  </div>
                                </label>

                                <div className="shrink-0 flex flex-wrap items-center justify-end gap-1.5 pl-7 sm:pl-0">
                                  {otherShifts.length > 0 && (
                                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-rose-50 text-rose-800 border border-rose-200">
                                      Sudah di {otherShifts.join(', ')}
                                    </span>
                                  )}
                                  {offInfo.isRoutineOff && (
                                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                                      Libur Rutin {HARI_MAP[dailyModal.dayIndex]?.short}
                                    </span>
                                  )}
                                  {offInfo.isCustomDateOff && modalWeekDate && (
                                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-rose-50 text-rose-800 border border-rose-200">
                                      Libur Tgl {modalWeekDate.slice(8, 10)}/{modalWeekDate.slice(5, 7)}
                                    </span>
                                  )}
                                  {isSickBlocked && (
                                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-purple-100 text-purple-900 border border-purple-200">
                                      Sakit ({sickRec?.sickNotePhoto ? 'Dengan Surat' : 'Tanpa Surat'})
                                    </span>
                                  )}
                                  {isSickBlocked && modalWeekDate && (
                                    <button
                                      type="button"
                                      disabled={quickTogglingSickEmpId === emp.id}
                                      onClick={() =>
                                        handleQuickToggleSick(emp, modalWeekDate, false)
                                      }
                                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 disabled:opacity-50 cursor-pointer"
                                    >
                                      <X className="w-3 h-3" />
                                      <span>
                                        {quickTogglingSickEmpId === emp.id ? 'Proses...' : 'Batal Sakit'}
                                      </span>
                                    </button>
                                  )}
                                  {!isOffBlocked && !isSickBlocked && modalWeekDate && (
                                    <button
                                      type="button"
                                      disabled={quickTogglingSickEmpId === emp.id}
                                      onClick={() =>
                                        handleQuickToggleSick(emp, modalWeekDate, true)
                                      }
                                      title={`Tandai ${emp.name} sedang sakit pada hari ${HARI_MAP[dailyModal.dayIndex]?.label}`}
                                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold text-purple-800 bg-purple-50 hover:bg-purple-100 border border-purple-200 disabled:opacity-50 cursor-pointer"
                                    >
                                      <HeartPulse className="w-3 h-3" />
                                      <span>
                                        {quickTogglingSickEmpId === emp.id ? 'Proses...' : 'Sakit'}
                                      </span>
                                    </button>
                                  )}
                                  {isOffBlocked && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        openMoveOffModal(emp, dailyModal.dayIndex, {
                                          autoAddToDailyModal: true,
                                          preferredShiftId: dailyModal.shift.id,
                                        })
                                      }
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 cursor-pointer"
                                    >
                                      <ArrowRightLeft className="w-3 h-3" />
                                      <span>Pindah Libur</span>
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              <div className="p-4 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2 shrink-0 pb-safe">
                <button
                  type="button"
                  onClick={() => setDailyModal(null)}
                  className="flex-1 sm:flex-initial px-4 py-2.5 sm:py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingDailyModal}
                  className="flex-1 sm:flex-initial px-4 py-2.5 sm:py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:bg-slate-400 rounded-lg cursor-pointer"
                >
                  {savingDailyModal ? 'Menyimpan...' : 'Simpan Jadwal Harian'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL B: Salin Jadwal Satu Hari ke Hari Lain */}
      {copyDaySource !== null && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-end sm:items-center justify-center p-0 sm:p-4 no-print">
          <div className="bg-white w-full max-w-md rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-xl overflow-hidden max-h-[92dvh] flex flex-col">
            <div className="bg-slate-950 px-5 py-4 text-white flex items-center justify-between shrink-0">
              <div>
                <h3 className="font-display text-sm font-bold">
                  Salin Jadwal Hari {HARI_MAP[copyDaySource]?.label}
                </h3>
                <p className="text-[11px] text-slate-400">
                  Terapkan susunan anggota semua shift hari {HARI_MAP[copyDaySource]?.label} ke hari tujuan
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCopyDaySource(null)}
                className="p-2 text-slate-400 hover:text-white rounded-md cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto pb-safe">
              <div className="grid grid-cols-2 gap-2">
                {HARI_WEEKDAYS.filter((d) => d.index !== copyDaySource).map((day) => {
                  const checked = copyDayTargets.has(day.index);
                  return (
                    <label
                      key={day.index}
                      className={`px-3 py-2.5 rounded-lg border text-xs font-semibold flex items-center gap-2 cursor-pointer ${
                        checked
                          ? 'bg-blue-50 border-blue-300 text-blue-900'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          const isChecked = e.target.checked;
                          setCopyDayTargets((prev) => {
                            const next = new Set(prev);
                            if (isChecked) next.add(day.index);
                            else next.delete(day.index);
                            return next;
                          });
                        }}
                        className="w-4 h-4 rounded border-slate-300 text-blue-700"
                      />
                      <span>{day.label}</span>
                    </label>
                  );
                })}
              </div>

              <div className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 flex items-start gap-2">
                <AlertCircle className="w-3.5 h-3.5 text-blue-600 shrink-0 mt-0.5" />
                <span>
                  Karyawan yang berstatus <strong>Libur</strong> atau <strong>Sakit</strong> pada hari tujuan otomatis tidak akan dimasukkan ke shift hari tersebut.
                </span>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setCopyDaySource(null)}
                  className="flex-1 sm:flex-initial px-4 py-2.5 sm:py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={savingCopyDay || copyDayTargets.size === 0}
                  onClick={handleConfirmCopyDay}
                  className="flex-1 sm:flex-initial px-4 py-2.5 sm:py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:bg-slate-400 rounded-lg cursor-pointer"
                >
                  {savingCopyDay
                    ? 'Menyalin...'
                    : `Salin ke ${copyDayTargets.size} Hari`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 1 REMOVED: Tidak ada shift master/default per karyawan */}

      {/* MODAL 2: Buat / Ubah Shift */}
      {shiftFormOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-end sm:items-center justify-center p-0 sm:p-4 no-print">
          <div className="bg-white w-full max-w-lg rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-xl overflow-hidden flex flex-col max-h-[92dvh] sm:max-h-[90vh]">
            <div className="bg-slate-950 px-5 py-4 text-white flex items-center justify-between shrink-0">
              <div>
                <h3 className="font-display text-sm font-bold">
                  {editingShift ? `Ubah Shift: ${editingShift.name}` : 'Buat Shift Baru'}
                </h3>
                <p className="text-[11px] text-slate-400">
                  Atur nama shift, jam masuk-pulang, dan toleransi keterlambatan
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShiftFormOpen(false)}
                className="p-2 text-slate-400 hover:text-white rounded-md cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveShiftForm} className="p-5 space-y-4 overflow-y-auto pb-safe">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Nama Shift
                </label>
                <input
                  type="text"
                  required
                  value={shiftNameInput}
                  onChange={(e) => setShiftNameInput(e.target.value)}
                  placeholder="Contoh: Shift Pagi, Shift Sela, Shift Siang"
                  className="w-full px-3.5 py-2.5 sm:py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Jam Masuk
                  </label>
                  <input
                    type="time"
                    required
                    value={shiftStartInput}
                    onChange={(e) => setShiftStartInput(e.target.value)}
                    className="w-full px-3 py-2.5 sm:py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Jam Pulang
                  </label>
                  <input
                    type="time"
                    required
                    value={shiftEndInput}
                    onChange={(e) => setShiftEndInput(e.target.value)}
                    className="w-full px-3 py-2.5 sm:py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
                <div className="col-span-2 sm:col-span-1">
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Toleransi (mnt)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={120}
                    value={shiftToleranceInput}
                    onChange={(e) => setShiftToleranceInput(Number(e.target.value))}
                    className="w-full px-3 py-2.5 sm:py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
              </div>

              {editingShift ? (
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700">
                  Perubahan jam kerja atau nama <strong>{editingShift.name}</strong> akan otomatis berlaku pada seluruh jadwal harian yang menggunakan shift ini.
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-slate-700">
                      Jadwalkan Anggota Awal ke Hari Kerja (Opsional · {newShiftMemberIds.size} dipilih)
                    </label>
                  </div>
                  <input
                    type="text"
                    value={newShiftMemberSearch}
                    onChange={(e) => setNewShiftMemberSearch(e.target.value)}
                    placeholder="Cari karyawan untuk langsung dijadwalkan..."
                    className="w-full px-3 py-2 sm:py-1.5 text-sm sm:text-xs border border-slate-200 rounded-lg"
                  />
                  <div className="max-h-48 overflow-y-auto border border-slate-200 rounded-lg">
                    {groupEmployeesByPosition(
                      activeEmployees.filter((emp) => {
                        const q = newShiftMemberSearch.trim().toLowerCase();
                        if (!q) return true;
                        return (
                          emp.name.toLowerCase().includes(q) ||
                          emp.position.toLowerCase().includes(q) ||
                          emp.department.toLowerCase().includes(q) ||
                          emp.employeeCode.toLowerCase().includes(q)
                        );
                      })
                    ).map((posGroup) => (
                      <div key={posGroup.key} className="border-b border-slate-200 last:border-b-0">
                        <div className="px-3 py-1 bg-slate-100 text-[10px] font-bold uppercase tracking-wider text-slate-700 border-b border-slate-200">
                          {posGroup.label} ({posGroup.employees.length})
                        </div>
                        <div className="divide-y divide-slate-100">
                          {posGroup.employees.map((emp) => {
                            const weeklySummary = getEmployeeWeeklyShiftSummary(emp.id, shifts);
                            return (
                              <label
                                key={emp.id}
                                className="px-3 py-2.5 sm:py-2 flex items-center justify-between gap-2 text-xs hover:bg-slate-50 cursor-pointer"
                              >
                                <span className="flex items-center gap-2 min-w-0">
                                  <input
                                    type="checkbox"
                                    checked={newShiftMemberIds.has(emp.id)}
                                    onChange={(e) => {
                                      const checked = e.target.checked;
                                      setNewShiftMemberIds((prev) => {
                                        const next = new Set(prev);
                                        if (checked) next.add(emp.id);
                                        else next.delete(emp.id);
                                        return next;
                                      });
                                    }}
                                    className="w-4 h-4 rounded border-slate-300 text-blue-700"
                                  />
                                  <span className="font-medium text-slate-800 truncate">
                                    {emp.name}
                                  </span>
                                  <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 uppercase shrink-0">
                                    {emp.position || emp.department}
                                  </span>
                                </span>
                                <span className="text-[11px] text-slate-500 shrink-0">
                                  {weeklySummary.scheduledDayCount > 0
                                    ? `${weeklySummary.scheduledDayCount} hr terjadwal`
                                    : 'Belum dijadwalkan'}
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShiftFormOpen(false)}
                  className="flex-1 sm:flex-initial px-4 py-2.5 sm:py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingShiftForm}
                  className="flex-1 sm:flex-initial px-4 py-2.5 sm:py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:bg-slate-400 rounded-lg cursor-pointer"
                >
                  {savingShiftForm
                    ? 'Menyimpan...'
                    : editingShift
                      ? 'Simpan Perubahan'
                      : 'Buat Shift'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 3: Konfirmasi Hapus Shift */}
      {deletingShift && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-end sm:items-center justify-center p-0 sm:p-4 no-print">
          <div className="bg-white w-full max-w-md rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-xl overflow-hidden max-h-[92dvh] flex flex-col">
            <div className="px-5 py-4 bg-red-50 border-b border-red-200 flex items-center justify-between shrink-0">
              <h3 className="font-display text-sm font-bold text-red-900">
                Hapus {deletingShift.name}?
              </h3>
              <button
                type="button"
                onClick={() => setDeletingShift(null)}
                className="p-1.5 text-red-700 hover:text-red-950 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 overflow-y-auto pb-safe">
              {(() => {
                const scheduledDayCount = HARI_WEEKDAYS.filter(
                  (d) => getShiftMembersForWeekday(deletingShift, d.index, activeEmployees).members.length > 0
                ).length;
                return (
                  <>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      Anda akan menghapus konfigurasi <strong>{deletingShift.name}</strong> (
                      {deletingShift.startTime} – {deletingShift.endTime}).
                      {scheduledDayCount > 0
                        ? ` Terdapat jadwal harian pada ${scheduledDayCount} hari yang dapat dipindahkan otomatis ke shift lain (jika belum terjadwal di shift lain).`
                        : ' Belum ada jadwal harian pada shift ini.'}
                    </p>
                    {scheduledDayCount > 0 && (
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                          Pindahkan jadwal ke shift:
                        </label>
                        <select
                          value={deleteTargetShiftId}
                          onChange={(e) => setDeleteTargetShiftId(e.target.value)}
                          className="w-full px-3 py-2.5 sm:py-2 text-xs font-medium border border-slate-300 rounded-lg"
                        >
                          {shifts
                            .filter((s) => s.id !== deletingShift.id)
                            .map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.name} ({s.startTime} – {s.endTime})
                              </option>
                            ))}
                        </select>
                      </div>
                    )}
                  </>
                );
              })()}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setDeletingShift(null)}
                  className="flex-1 sm:flex-initial px-4 py-2.5 sm:py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={deletingBusy}
                  onClick={handleConfirmDeleteShift}
                  className="flex-1 sm:flex-initial px-4 py-2.5 sm:py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 disabled:bg-slate-400 rounded-lg cursor-pointer"
                >
                  {deletingBusy ? 'Menghapus...' : 'Ya, Hapus Shift'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* MODAL 4: Pindah Hari / Tanggal Libur Karyawan */}
      {moveOffModal && (
        <div className="fixed inset-0 z-[60] bg-slate-950/65 flex items-end sm:items-center justify-center p-0 sm:p-4 no-print">
          <div className="bg-white w-full max-w-lg rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-xl overflow-hidden flex flex-col max-h-[92dvh] sm:max-h-[90vh]">
            <div className="bg-slate-950 px-5 py-4 text-white flex items-center justify-between shrink-0">
              <div>
                <h3 className="font-display text-sm font-bold flex items-center gap-2">
                  <ArrowRightLeft className="w-4 h-4 text-amber-400" />
                  <span>Pindah Libur Karyawan</span>
                </h3>
                <p className="text-[11px] text-slate-300 mt-0.5">
                  {moveOffModal.emp.name} ({moveOffModal.emp.employeeCode}) ·{' '}
                  {moveOffModal.emp.position || moveOffModal.emp.department}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMoveOffModal(null)}
                className="p-2 text-slate-400 hover:text-white rounded-md cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmMoveOff} className="p-5 space-y-4 overflow-y-auto pb-safe">
              {/* Info Status Libur Asal */}
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 space-y-1">
                <div className="font-semibold flex items-center gap-1.5">
                  <CalendarOff className="w-3.5 h-3.5 text-amber-700" />
                  <span>
                    Status Saat Ini: Libur pada hari{' '}
                    {HARI_MAP[moveOffModal.sourceDayIndex]?.label} (
                    {formatIndonesianDate(moveOffModal.sourceDateStr)})
                  </span>
                </div>
                <p className="text-[11px] text-amber-900">
                  Agar dapat masuk jadwal shift pada hari tersebut, pindahkan <strong>hari libur rutin</strong> atau <strong>tanggal libur</strong> ke waktu pengganti.
                </p>
              </div>

              {/* Switch Mode: Pindah Hari vs Pindah Tanggal */}
              <div>
                <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => {
                      setMoveOffMode('hari');
                      setMoveOffError(null);
                    }}
                    className={`py-2 px-3 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                      moveOffMode === 'hari'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Pindah Hari Libur
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMoveOffMode('tanggal');
                      setMoveOffError(null);
                    }}
                    className={`py-2 px-3 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                      moveOffMode === 'tanggal'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Pindah Tanggal Libur
                  </button>
                </div>
              </div>

              {moveOffMode === 'hari' ? (
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Pilih Hari Libur Pengganti (menggantikan{' '}
                      {HARI_MAP[moveOffModal.sourceDayIndex]?.label})
                    </label>
                    <div className="grid grid-cols-4 sm:grid-cols-7 gap-1.5">
                      {HARI_WEEKDAYS.map((day) => {
                        const isSource = day.index === moveOffModal.sourceDayIndex;
                        const isAlreadyOff = moveOffModal.emp.offDays.includes(day.index);
                        const isSelected = moveTargetDayIndex === day.index;
                        const existingShift = getEmployeeScheduledShiftsForWeekday(
                          moveOffModal.emp.id,
                          day.index,
                          shifts
                        )[0];
                        return (
                          <button
                            key={day.index}
                            type="button"
                            disabled={isSource || isAlreadyOff}
                            onClick={() => {
                              setMoveTargetDayIndex(day.index);
                              setMoveOffError(null);
                            }}
                            className={`py-2 px-1.5 rounded-lg border text-center transition-colors ${
                              isSource || isAlreadyOff
                                ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed'
                                : isSelected
                                  ? 'bg-blue-700 border-blue-700 text-white font-semibold cursor-pointer'
                                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer'
                            }`}
                          >
                            <div className="text-xs font-semibold">{day.short}</div>
                            <div
                              className={`text-[9px] mt-0.5 truncate ${
                                isSelected ? 'text-blue-100' : 'text-slate-500'
                              }`}
                            >
                              {isSource
                                ? 'Asal'
                                : isAlreadyOff
                                  ? 'Libur'
                                  : existingShift
                                    ? existingShift.name.replace(/^shift\s+/i, '')
                                    : 'Kosong'}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {(() => {
                    const conflictShift = getEmployeeScheduledShiftsForWeekday(
                      moveOffModal.emp.id,
                      moveTargetDayIndex,
                      shifts
                    )[0];
                    return conflictShift ? (
                      <div className="p-2.5 rounded-lg bg-blue-50 border border-blue-200 text-[11px] text-blue-900 flex items-start gap-2">
                        <AlertCircle className="w-3.5 h-3.5 text-blue-700 shrink-0 mt-0.5" />
                        <span>
                          <strong>{moveOffModal.emp.name}</strong> saat ini terjadwal di{' '}
                          <strong>{conflictShift.name}</strong> hari{' '}
                          {HARI_MAP[moveTargetDayIndex]?.label}. Jika libur dipindah ke hari tersebut, jadwal shift hari {HARI_MAP[moveTargetDayIndex]?.label} otomatis akan dilepas.
                        </span>
                      </div>
                    ) : null;
                  })()}
                </div>
              ) : (
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Tanggal Libur Asal
                    </label>
                    {moveOffModal.emp.customOffDates &&
                    moveOffModal.emp.customOffDates.length > 0 &&
                    !moveOffModal.emp.customOffDates.includes(moveOffModal.sourceDateStr) ? (
                      <select
                        value={moveSourceCustomDate}
                        onChange={(e) => {
                          setMoveSourceCustomDate(e.target.value);
                          setMoveOffError(null);
                        }}
                        className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                      >
                        <option value={moveOffModal.sourceDateStr}>
                          {moveOffModal.sourceDateStr} ({HARI_MAP[moveOffModal.sourceDayIndex]?.label})
                        </option>
                        {moveOffModal.emp.customOffDates.map((dt) => (
                          <option key={dt} value={dt}>
                            {dt} ({formatIndonesianDate(dt)})
                          </option>
                        ))}
                      </select>
                    ) : (
                      <div className="px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs font-mono text-slate-800">
                        {moveSourceCustomDate || moveOffModal.sourceDateStr} —{' '}
                        <span className="font-sans font-medium">
                          {formatIndonesianDate(moveSourceCustomDate || moveOffModal.sourceDateStr)}
                        </span>
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Tanggal Libur Pengganti
                    </label>
                    <input
                      type="date"
                      required
                      value={moveTargetCustomDate}
                      onChange={(e) => {
                        setMoveTargetCustomDate(e.target.value);
                        setMoveOffError(null);
                      }}
                      className="w-full px-3 py-2.5 sm:py-2 text-sm sm:text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                    />
                    {moveTargetCustomDate && (
                      <p className="text-[11px] text-slate-500 mt-1">
                        Pengganti: <strong>{formatIndonesianDate(moveTargetCustomDate)}</strong>
                      </p>
                    )}
                  </div>

                  {moveOffModal.emp.offDays.includes(moveOffModal.sourceDayIndex) && (
                    <div className="p-2.5 rounded-lg bg-blue-50 border border-blue-200 text-[11px] text-blue-900 flex items-start gap-2">
                      <AlertCircle className="w-3.5 h-3.5 text-blue-700 shrink-0 mt-0.5" />
                      <span>
                        Hari {HARI_MAP[moveOffModal.sourceDayIndex]?.label} merupakan libur rutin mingguan {moveOffModal.emp.name}. Menyimpan perpindahan tanggal ini akan melepas libur rutin hari {HARI_MAP[moveOffModal.sourceDayIndex]?.label} dan mencatat tanggal pengganti sebagai tanggal libur khusus.
                      </span>
                    </div>
                  )}
                </div>
              )}

              {!moveOffModal.autoAddToDailyModal && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Langsung Masukkan ke Shift Hari {HARI_MAP[moveOffModal.sourceDayIndex]?.label} (Opsional)
                  </label>
                  <select
                    value={moveTargetShiftId}
                    onChange={(e) => setMoveTargetShiftId(e.target.value)}
                    className="w-full px-3 py-2.5 sm:py-2 text-xs font-medium border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">Hanya pindah libur (atur shift nanti)</option>
                    {shifts.map((s) => (
                      <option key={s.id} value={s.id}>
                        Masuk ke {s.name} ({s.startTime} – {s.endTime})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {moveOffError && (
                <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-800 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <span>{moveOffError}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setMoveOffModal(null)}
                  className="flex-1 sm:flex-initial px-4 py-2.5 sm:py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingMoveOff}
                  className="flex-1 sm:flex-initial px-4 py-2.5 sm:py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:bg-slate-400 rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <ArrowRightLeft className="w-3.5 h-3.5" />
                  <span>
                    {savingMoveOff
                      ? 'Menyimpan...'
                      : moveOffModal.autoAddToDailyModal
                        ? 'Pindah & Pilih ke Shift'
                        : moveTargetShiftId
                          ? 'Pindah Libur & Masuk Shift'
                          : 'Simpan Pindah Libur'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 5: Atur Karyawan Sakit per Tanggal */}
      {sickModalDate && (() => {
        const sickModalWeekDates = getActiveWeekDates(sickModalDate);
        const sickModalPrevDate = shiftDateByDays(sickModalDate, -1);
        const sickModalNextDate = shiftDateByDays(sickModalDate, 1);
        const sickModalPrevMap = sickMapByDate.get(sickModalPrevDate);
        const sickModalPrevDow = getDayOfWeekFromDateStr(sickModalPrevDate);
        const sickModalNextDow = getDayOfWeekFromDateStr(sickModalNextDate);
        const prevDayShort = HARI_MAP[sickModalPrevDow]?.short ?? 'Kemarin';
        const nextDayShort = HARI_MAP[sickModalNextDow]?.short ?? 'Besok';
        const prevSickUnselected = sickModalPrevMap
          ? activeEmployees.filter(
              (emp) =>
                sickModalPrevMap.has(emp.id) && !sickModalDraftMap[emp.id]?.selected
            )
          : [];

        return (
        <div className="fixed inset-0 z-[60] bg-slate-950/60 flex items-end sm:items-center justify-center p-0 sm:p-4 no-print">
          <div className="bg-white w-full max-w-2xl rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-xl overflow-hidden flex flex-col max-h-[92dvh] sm:max-h-[90vh]">
            <div className="bg-slate-950 px-5 py-4 text-white flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-purple-500/20 border border-purple-400/30 flex items-center justify-center text-purple-300 shrink-0">
                  <HeartPulse className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="font-display text-sm font-bold truncate">
                    Atur Karyawan Sakit Per Hari
                  </h3>
                  <p className="text-[11px] text-slate-400 truncate">
                    {formatIndonesianDate(sickModalDate)} • Berlaku khusus hari ini (atur lagi di hari berikutnya jika masih sakit)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSickModalDate(null)}
                aria-label="Tutup modal karyawan sakit"
                className="p-2 text-slate-400 hover:text-white rounded-md cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveSickModal} className="flex flex-col flex-1 min-h-0">
              <div className="p-4 border-b border-slate-200 bg-slate-50 space-y-3 shrink-0">
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                  <div className="sm:col-span-5">
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Tanggal Sakit (Per Hari)
                    </label>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleChangeSickModalDate(sickModalPrevDate)}
                        title={`Hari sebelumnya (${formatIndonesianDate(sickModalPrevDate)})`}
                        className="p-2 border border-slate-300 rounded-lg bg-white hover:bg-slate-100 text-slate-700 shrink-0 cursor-pointer"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                      </button>
                      <input
                        type="date"
                        value={sickModalDate}
                        onChange={(e) => handleChangeSickModalDate(e.target.value)}
                        className="flex-1 min-w-0 px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-purple-600/20 focus:border-purple-600"
                      />
                      <button
                        type="button"
                        onClick={() => handleChangeSickModalDate(sickModalNextDate)}
                        title={`Hari berikutnya (${formatIndonesianDate(sickModalNextDate)})`}
                        className="p-2 border border-slate-300 rounded-lg bg-white hover:bg-slate-100 text-slate-700 shrink-0 cursor-pointer"
                      >
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <div className="sm:col-span-7 relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={sickModalSearch}
                      onChange={(e) => setSickModalSearch(e.target.value)}
                      placeholder="Cari nama karyawan, kode, atau jabatan..."
                      className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-purple-600/20 focus:border-purple-600"
                    />
                  </div>
                </div>

                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                  {HARI_WEEKDAYS.map((day) => {
                    const wkDate = sickModalWeekDates[day.index];
                    if (!wkDate) return null;
                    const isActiveDate = sickModalDate === wkDate;
                    const countOnDay = sickMapByDate.get(wkDate)?.size ?? 0;
                    return (
                      <button
                        key={day.index}
                        type="button"
                        onClick={() => handleChangeSickModalDate(wkDate)}
                        className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                          isActiveDate
                            ? 'bg-purple-700 text-white border-purple-700'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-purple-50'
                        }`}
                      >
                        {day.short} {wkDate.slice(8, 10)}/{wkDate.slice(5, 7)}
                        {countOnDay > 0 ? ` (${countOnDay})` : ''}
                      </button>
                    );
                  })}
                </div>

                {prevSickUnselected.length > 0 && (
                  <div className="p-2.5 rounded-lg bg-purple-50 border border-purple-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="min-w-0 flex-1 text-purple-950">
                      <span className="font-bold">
                        Sakit kemarin ({prevDayShort} {sickModalPrevDate.slice(8, 10)}/{sickModalPrevDate.slice(5, 7)}):
                      </span>{' '}
                      <span className="text-purple-900">
                        {prevSickUnselected.map((e) => e.name).join(', ')}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSickModalDraftMap((prev) => {
                          const next = { ...prev };
                          for (const emp of prevSickUnselected) {
                            const prevRec = sickModalPrevMap?.get(emp.id);
                            const cur = next[emp.id] || {
                              selected: false,
                              sickNotePhoto: '',
                              notes: '',
                            };
                            next[emp.id] = {
                              ...cur,
                              selected: true,
                              notes: cur.notes || prevRec?.notes || '',
                            };
                          }
                          return next;
                        });
                      }}
                      className="px-2.5 py-1 rounded-md bg-purple-700 hover:bg-purple-800 text-white font-semibold text-[11px] shrink-0 cursor-pointer"
                    >
                      Tandai Masih Sakit Hari Ini (+{prevSickUnselected.length})
                    </button>
                  </div>
                )}

                {(() => {
                  const selectedCount = activeEmployees.filter(
                    (emp) => sickModalDraftMap[emp.id]?.selected
                  ).length;
                  const withLetter = activeEmployees.filter(
                    (emp) =>
                      sickModalDraftMap[emp.id]?.selected &&
                      Boolean(sanitizeProofPhotoDataUrl(sickModalDraftMap[emp.id]?.sickNotePhoto))
                  ).length;
                  return (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-purple-950">
                        Ditandai Sakit: {selectedCount} karyawan
                        {selectedCount > 0 && (
                          <span className="font-normal text-purple-800 ml-1.5">
                            ({withLetter} dengan surat · {selectedCount - withLetter} tanpa surat)
                          </span>
                        )}
                      </span>
                      {selectedCount > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setSickModalError(null);
                            setSickModalDraftMap((prev) => {
                              const next: typeof prev = {};
                              for (const emp of activeEmployees) {
                                const cur = prev[emp.id] || {
                                  selected: false,
                                  sickNotePhoto: '',
                                  notes: '',
                                };
                                next[emp.id] = { ...cur, selected: false };
                              }
                              return next;
                            });
                          }}
                          className="text-slate-600 hover:underline font-medium cursor-pointer"
                        >
                          Kosongkan Semua
                        </button>
                      )}
                    </div>
                  );
                })()}

                {sickModalFeedback && (
                  <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-medium text-emerald-900 flex items-start gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    <span>{sickModalFeedback}</span>
                  </div>
                )}

                {sickModalError && (
                  <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-800 flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    <span>{sickModalError}</span>
                  </div>
                )}
              </div>

              <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
                {(() => {
                  const q = sickModalSearch.trim().toLowerCase();
                  const filtered = activeEmployees.filter((emp) => {
                    if (!q) return true;
                    return (
                      emp.name.toLowerCase().includes(q) ||
                      emp.employeeCode.toLowerCase().includes(q) ||
                      emp.position.toLowerCase().includes(q) ||
                      emp.department.toLowerCase().includes(q)
                    );
                  });

                  if (filtered.length === 0) {
                    return (
                      <div className="px-5 py-8 text-center text-xs text-slate-400">
                        Tidak ada karyawan yang cocok dengan pencarian.
                      </div>
                    );
                  }

                  const targetDow = getDayOfWeekFromDateStr(sickModalDate);
                  return groupEmployeesByPosition(filtered).map((posGroup) => (
                    <div key={posGroup.key}>
                      <div
                        className={`sticky top-0 z-10 px-4 sm:px-5 py-2 border-b border-slate-200 flex items-center justify-between gap-2 ${
                          posGroup.isLeader ? 'bg-amber-50' : 'bg-slate-100'
                        }`}
                      >
                        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-900">
                          {posGroup.label}
                        </span>
                        <span className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-600">
                          {posGroup.employees.length}
                        </span>
                      </div>

                      <div className="divide-y divide-slate-100">
                        {posGroup.employees.map((emp) => {
                          const draft = sickModalDraftMap[emp.id] || {
                            selected: false,
                            sickNotePhoto: '',
                            notes: '',
                          };
                          const offInfo = isEmployeeOffDay(emp, sickModalDate);
                          const scheduledShift = getEmployeeScheduledShiftsForWeekday(
                            emp.id,
                            targetDow,
                            shifts
                          )[0];
                          const hasLetter = Boolean(
                            sanitizeProofPhotoDataUrl(draft.sickNotePhoto)
                          );
                          const checkId = `sick-modal-emp-${emp.id}`;

                          return (
                            <div
                              key={emp.id}
                              className={`px-4 sm:px-5 py-3 space-y-2.5 ${
                                draft.selected ? 'bg-purple-50/60' : 'hover:bg-slate-50'
                              }`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <label
                                  htmlFor={checkId}
                                  className="flex items-center gap-3 min-w-0 flex-1 cursor-pointer"
                                >
                                  <input
                                    id={checkId}
                                    type="checkbox"
                                    checked={draft.selected}
                                    onChange={(e) => {
                                      const checked = e.target.checked;
                                      setSickModalDraftMap((prev) => ({
                                        ...prev,
                                        [emp.id]: {
                                          ...(prev[emp.id] || {
                                            selected: false,
                                            sickNotePhoto: '',
                                            notes: '',
                                          }),
                                          selected: checked,
                                        },
                                      }));
                                    }}
                                    className="w-4 h-4 rounded border-slate-300 text-purple-700 focus:ring-purple-600"
                                  />
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span className="text-xs font-semibold text-slate-900 truncate">
                                        {emp.name}
                                      </span>
                                      <span className="font-mono text-[11px] text-slate-500">
                                        ({emp.employeeCode})
                                      </span>
                                      <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200 uppercase">
                                        {emp.position || emp.department}
                                      </span>
                                    </div>
                                    <div className="text-[11px] text-slate-500 truncate">
                                      {emp.department}
                                      {scheduledShift
                                        ? ` · Shift terdaftar: ${scheduledShift.name} (${scheduledShift.startTime}–${scheduledShift.endTime})`
                                        : ' · Belum terdaftar di shift'}
                                    </div>
                                  </div>
                                </label>

                                <div className="flex flex-wrap items-center gap-1.5 shrink-0 pl-7 sm:pl-0">
                                  {offInfo.isOff && (
                                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                                      Jadwal Libur
                                    </span>
                                  )}
                                  {draft.selected && (
                                    <span
                                      className={`text-[10px] font-bold px-2 py-0.5 rounded border ${
                                        hasLetter
                                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                          : 'bg-amber-50 text-amber-800 border-amber-200'
                                      }`}
                                    >
                                      {hasLetter ? 'Dengan Surat Sakit' : 'Tanpa Surat Sakit'}
                                    </span>
                                  )}
                                </div>
                              </div>

                              {draft.selected && (
                                <div className="pl-7 space-y-2">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold text-purple-950 bg-white border border-purple-300 rounded-lg hover:bg-purple-50 cursor-pointer">
                                      <Upload className="w-3.5 h-3.5 text-purple-700" />
                                      <span>
                                        {draft.photoBusy
                                          ? 'Mengompresi...'
                                          : hasLetter
                                            ? 'Ganti Surat Sakit'
                                            : 'Upload Foto Surat Sakit (Opsional)'}
                                      </span>
                                        <input
                                          type="file"
                                          accept="image/*"
                                          disabled={draft.photoBusy}
                                          onChange={(e) => handleSickDraftPhotoUpload(emp.id, e)}
                                          className="sr-only"
                                        />
                                    </label>
                                    {hasLetter && (
                                      <>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setSickPhotoPreview({
                                              title: `Surat Sakit · ${emp.name}`,
                                              subtitle: `${sickModalDate} · Dengan surat sakit`,
                                              photoUrl: draft.sickNotePhoto,
                                            })
                                          }
                                          className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-medium text-blue-700 bg-white border border-blue-200 rounded-lg hover:bg-blue-50 cursor-pointer"
                                        >
                                          <Eye className="w-3 h-3" />
                                          <span>Lihat</span>
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setSickModalDraftMap((prev) => ({
                                              ...prev,
                                              [emp.id]: {
                                                ...draft,
                                                sickNotePhoto: '',
                                                photoError: undefined,
                                              },
                                            }))
                                          }
                                          className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-medium text-red-700 bg-white border border-red-200 rounded-lg hover:bg-red-50 cursor-pointer"
                                        >
                                          <Trash2 className="w-3 h-3" />
                                          <span>Hapus Surat</span>
                                        </button>
                                      </>
                                    )}
                                    <div className="flex-1 min-w-[180px] relative">
                                      <FileText className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                                      <input
                                        type="text"
                                        maxLength={200}
                                        value={draft.notes}
                                        onChange={(e) =>
                                          setSickModalDraftMap((prev) => ({
                                            ...prev,
                                            [emp.id]: { ...draft, notes: e.target.value },
                                          }))
                                        }
                                        placeholder="Catatan sakit (opsional, misal: demam / surat dokter)"
                                        className="w-full pl-8 pr-2.5 py-1.5 text-[11px] border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-purple-600/20 focus:border-purple-600"
                                      />
                                    </div>
                                  </div>
                                  {hasLetter && (
                                    <div className="flex items-center gap-2.5 p-2 bg-emerald-50/60 border border-emerald-200 rounded-lg">
                                      <img
                                        src={draft.sickNotePhoto}
                                        alt={`Surat sakit ${emp.name}`}
                                        referrerPolicy="no-referrer"
                                        onClick={() =>
                                          setSickPhotoPreview({
                                            title: `Surat Sakit · ${emp.name}`,
                                            subtitle: `${sickModalDate} · Dengan surat sakit`,
                                            photoUrl: draft.sickNotePhoto,
                                          })
                                        }
                                        className="w-12 h-12 object-cover rounded border border-emerald-200 bg-white shrink-0 cursor-pointer"
                                      />
                                      <div className="min-w-0 text-[11px] text-emerald-900">
                                        <div className="font-semibold">Foto surat sakit siap disimpan</div>
                                        <div className="text-emerald-700">Klik foto atau tombol <strong>Lihat</strong> untuk memperbesar.</div>
                                      </div>
                                    </div>
                                  )}
                                  {draft.photoError && (
                                    <p className="text-[11px] font-medium text-red-700 bg-red-50 border border-red-200 rounded px-2 py-1">
                                      {draft.photoError}
                                    </p>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ));
                })()}
              </div>

              {(() => {
                const anyPhotoBusy = Object.values(sickModalDraftMap).some((d) =>
                  Boolean(d?.photoBusy)
                );
                return (
                  <div className="p-4 border-t border-slate-200 bg-slate-50 flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2 shrink-0 pb-safe">
                    <button
                      type="button"
                      onClick={() => setSickModalDate(null)}
                      className="px-4 py-2.5 sm:py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg cursor-pointer"
                    >
                      Tutup
                    </button>
                    <button
                      type="button"
                      disabled={savingSickModal || anyPhotoBusy}
                      onClick={() => void persistSickModalDate(true)}
                      className="px-4 py-2.5 sm:py-2 text-xs font-semibold text-purple-900 bg-purple-100 hover:bg-purple-200 border border-purple-300 disabled:opacity-50 rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <span>
                        {anyPhotoBusy
                          ? 'Memproses Foto...'
                          : `Simpan & Atur ${nextDayShort} (${sickModalNextDate.slice(8, 10)}/${sickModalNextDate.slice(5, 7)})`}
                      </span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="submit"
                      disabled={savingSickModal || anyPhotoBusy}
                      className="px-4 py-2.5 sm:py-2 text-xs font-semibold text-white bg-purple-700 hover:bg-purple-800 disabled:bg-slate-400 rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <HeartPulse className="w-3.5 h-3.5" />
                      <span>
                        {savingSickModal
                          ? 'Menyimpan...'
                          : anyPhotoBusy
                            ? 'Memproses Foto...'
                            : 'Simpan & Selesai'}
                      </span>
                    </button>
                  </div>
                );
              })()}
            </form>
          </div>
        </div>
        );
      })()}

      {/* Modal 6: Share Jadwal JPG ke WhatsApp */}
      {waShareModal && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/60 backdrop-blur-xs p-0 sm:p-4 no-print"
          onClick={closeWaShareModal}
        >
          <div
            className="bg-white w-full sm:max-w-2xl rounded-t-2xl sm:rounded-2xl shadow-xl border border-slate-200 max-h-[92vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-emerald-50/70">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-[#16A34A] text-white flex items-center justify-center shrink-0">
                  <MessageCircle className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h4 className="font-display text-sm sm:text-base font-bold text-slate-900 truncate">
                    Bagikan Jadwal JPG ke WhatsApp
                  </h4>
                  <p className="text-[11px] text-slate-600 truncate">
                    Cakupan: {waShareModal.dayLabel} ·{' '}
                    {waShareModal.format === 'karyawan' ? 'Ringkasan Per Karyawan' : 'Format Tabel Cetak'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeWaShareModal}
                className="p-2 text-slate-500 hover:text-slate-800 hover:bg-white rounded-lg transition-colors cursor-pointer"
                aria-label="Tutup modal share WhatsApp"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 sm:p-5 overflow-y-auto space-y-4 flex-1">
              {waShareModal.loading ? (
                <div className="py-14 flex flex-col items-center justify-center gap-3 text-center">
                  <div className="w-9 h-9 border-3 border-emerald-600 border-t-transparent rounded-full animate-spin" />
                  <p className="text-xs font-semibold text-slate-700">
                    Menyiapkan gambar jadwal (.jpg) berkualitas tinggi...
                  </p>
                </div>
              ) : waShareModal.error || !waShareModal.generated ? (
                <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800 flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold">Gagal Membuat Gambar Jadwal</p>
                    <p className="mt-1">{waShareModal.error || 'Terjadi kesalahan saat merender JPG.'}</p>
                  </div>
                </div>
              ) : (
                <>
                  {/* Preview Thumbnail */}
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
                      <span className="font-semibold text-slate-800">
                        Pratinjau Gambar ({waShareModal.generated.fileName})
                      </span>
                      <span className="font-mono text-slate-500">
                        {waShareModal.generated.width} × {waShareModal.generated.height} px ·{' '}
                        {Math.max(1, Math.round(waShareModal.generated.jpgBlob.size / 1024))} KB
                      </span>
                    </div>
                    <div className="border border-slate-200 rounded-xl bg-slate-100 p-2.5 max-h-[280px] overflow-auto flex justify-center">
                      <img
                        src={waShareModal.generated.previewUrl}
                        alt={`Pratinjau ${waShareModal.generated.fileName}`}
                        className="w-full max-w-[340px] h-auto rounded-lg bg-white border border-slate-200 shadow-xs"
                      />
                    </div>
                  </div>

                  {/* Quick Image Actions */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={handleNativeWaShare}
                      className="px-3 py-2.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-xl inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Share2 className="w-3.5 h-3.5" />
                      <span>Kirim File JPG (HP / WA)</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleCopyWaImage}
                      className={`px-3 py-2.5 text-xs font-semibold rounded-xl border inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                        waShareModal.copiedImage
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                          : 'bg-sky-50 text-sky-800 border-sky-200 hover:bg-sky-100'
                      }`}
                    >
                      {waShareModal.copiedImage ? (
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {waShareModal.copiedImage ? 'Gambar Disalin' : 'Salin Gambar (Ctrl+V)'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => triggerDownloadGeneratedJpg(waShareModal.generated!)}
                      className="px-3 py-2.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-xl inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Simpan .JPG</span>
                    </button>
                  </div>

                  {waShareModal.nativeStatus && (
                    <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 font-medium">
                      {waShareModal.nativeStatus}
                    </div>
                  )}

                  {/* Optional Phone Number Only (No Intro Message) */}
                  <div className="pt-2 border-t border-slate-100">
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Nomor WhatsApp Tujuan (Opsional)
                    </label>
                    <input
                      type="tel"
                      value={waShareModal.phone}
                      onChange={(e) =>
                        setWaShareModal((prev) =>
                          prev ? { ...prev, phone: e.target.value } : null
                        )
                      }
                      placeholder="Kosongkan untuk pilih kontak/grup di WA, atau isi misal: 081234567890"
                      className="w-full px-3 py-2.5 sm:py-2 text-sm sm:text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
                    />
                  </div>
                </>
              )}
            </div>

            <div className="p-3.5 sm:p-4 border-t border-slate-200 bg-slate-50 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2 shrink-0 pb-safe">
              <button
                type="button"
                onClick={closeWaShareModal}
                className="px-4 py-2.5 sm:py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-xl cursor-pointer"
              >
                Tutup
              </button>

              {waShareModal.generated && (
                <a
                  href={formatWhatsAppShareUrl(waShareModal.phone)}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => {
                    if (waShareModal.generated) {
                      void copyScheduleImageToClipboard(waShareModal.generated).then((ok) => {
                        if (ok) {
                          setWaShareModal((prev) =>
                            prev ? { ...prev, copiedImage: true } : null
                          );
                        }
                      });
                    }
                  }}
                  className="px-4 py-2.5 sm:py-2 text-xs font-bold text-white bg-[#16A34A] hover:bg-[#15803D] rounded-xl inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>Buka WhatsApp</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
          </div>
        </div>
      )}

      {sickPhotoPreview && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-slate-950/75 no-print"
          onClick={() => setSickPhotoPreview(null)}
        >
          <div
            className="bg-white rounded-xl max-w-2xl w-full overflow-hidden shadow-2xl border border-slate-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-sm font-bold text-slate-900 truncate">
                  {sickPhotoPreview.title}
                </div>
                <div className="text-xs text-slate-500 font-mono">
                  {sickPhotoPreview.subtitle}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSickPhotoPreview(null)}
                aria-label="Tutup pratinjau"
                className="p-1.5 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-md cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 bg-slate-100 flex items-center justify-center max-h-[75vh] overflow-auto">
              <img
                src={sickPhotoPreview.photoUrl}
                alt={sickPhotoPreview.title}
                referrerPolicy="no-referrer"
                className="max-w-full max-h-[68vh] object-contain rounded border border-slate-200 bg-white"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
