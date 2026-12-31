import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarDays,
  CalendarOff,
  Camera,
  CheckCircle2,
  Clock,
  ClipboardList,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  Lock,
  LogIn,
  LogOut,
  Palette,
  Pencil,
  Plus,
  Printer,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  Sparkles,
  Table2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  AppSettings,
  ATTENDANCE_STATUS_META,
  AttendanceRecord,
  AttendanceStatus,
  calculateEarlyLeaveMinutes,
  calculateLatenessMinutes,
  calculateWorkDurationLabel,
  DEFAULT_MATRIX_COLORS,
  Employee,
  evaluateEarlyLeave,
  evaluateLateness,
  FeatureAccessSnapshot,
  formatEmployeeShiftForDisplay,
  formatIndonesianMonth,
  formatOffDaysSummary,
  getCurrentTimeStr,
  getCurrentYearMonth,
  getDayNameIndonesian,
  getDayOfWeekFromDateStr,
  getDaysInMonth,
  getEmployeeMealAllowanceRate,
  getEmployeeSpForPeriod,
  getMonthMetadata,
  getTodayDateStr,
  isEmployeeOffDay,
  isEmployeeShiftAssigned,
  isSubFeatureLocked,
  LATE_PERMIT_REASON_PRESETS,
  LATE_REASON_PRESETS,
  LateSettlement,
  LockableFeatureKey,
  MATRIX_COLOR_PRESETS,
  MatrixColorSettings,
  normalizeMatrixColors,
  pickContrastTextColor,
  resolveAttendanceShift,
  resolveEmployeeDefaultShiftForDate,
  statusToMatrixCode,
  WarningLetter,
} from '../types';
import {
  bulkMarkScheduledOffDays,
  createAttendanceRecord,
  deleteAttendanceRecord,
  updateAppSettings,
  updateAttendanceRecord,
} from '../services/attendanceService';
import { exportAttendanceMatrixToExcel } from '../utils/excelAttendanceExport';
import {
  compressImageFileToDataUrl,
  sanitizeProofPhotoDataUrl,
} from '../utils/imageCompression';
import {
  getHolidaysInMonth,
  NationalHoliday,
} from '../utils/indonesianHolidays';
import { SearchableEmployeeSelect } from './SearchableEmployeeSelect';
import { ReadOnlyModeBanner } from './ReadOnlyModeBanner';
import { MatrixCalendarModal } from './MatrixCalendarModal';
import { recordExportPrintActivity } from '../services/activityLogService';

interface AttendanceMatrixViewProps {
  employees: Employee[];
  attendanceRecords: AttendanceRecord[];
  lateSettlements?: LateSettlement[];
  warningLetters?: WarningLetter[];
  settings?: AppSettings;
  loading: boolean;
  onRefresh: () => Promise<void>;
  isAttendanceAdmin?: boolean;
  onRequestAttendanceAdmin?: () => void;
  featureAccess?: FeatureAccessSnapshot | null;
  isSuperuser?: boolean;
  nowTick?: number;
  onRequestFeatureUnlock?: (key: LockableFeatureKey) => void;
}

type MatrixSubTab = 'matriks' | 'log';

const STATUS_OPTIONS: AttendanceStatus[] = [
  'hadir',
  'terlambat',
  'izin_terlambat',
  'pulang_cepat',
  'izin',
  'sakit',
  'alpha',
  'libur',
];

function addMinutesToTime(timeStr: string, minutesToAdd: number): string {
  const [sh, sm] = timeStr.split(':').map(Number);
  if (isNaN(sh) || isNaN(sm)) return '09:00';
  const total = (((sh * 60 + sm + minutesToAdd) % (24 * 60)) + 24 * 60) % (24 * 60);
  const hh = String(Math.floor(total / 60)).padStart(2, '0');
  const mm = String(total % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

const DAY_OFF_MAKEUP_STYLE = {
  bg: '#0284C7',
  text: '#FFFFFF',
} as const;

function formatMakeupSettlementsSummary(items: LateSettlement[]): string {
  if (!items.length) return '';
  const totalMinutes = items.reduce(
    (sum, st) => sum + Math.max(0, Number(st.minutesSettled || 0)),
    0
  );
  const ranges = items
    .map((st) =>
      st.extraWorkStart && st.extraWorkEnd
        ? `${st.extraWorkStart}–${st.extraWorkEnd}`
        : ''
    )
    .filter(Boolean);
  const rangeStr = ranges.length > 0 ? ` (${ranges.join(', ')})` : '';
  return `${totalMinutes} mnt${rangeStr}`;
}

export const AttendanceMatrixView: React.FC<AttendanceMatrixViewProps> = ({
  employees,
  attendanceRecords,
  lateSettlements = [],
  warningLetters = [],
  settings,
  loading,
  onRefresh,
  isAttendanceAdmin = false,
  onRequestAttendanceAdmin,
  featureAccess = null,
  isSuperuser = false,
  nowTick,
  onRequestFeatureUnlock,
}) => {
  const isMatrixInputLocked = isSubFeatureLocked(
    'matriks-input',
    featureAccess,
    isSuperuser,
    nowTick
  );
  const isMatrixExportLocked = isSubFeatureLocked(
    'matriks-ekspor',
    featureAccess,
    isSuperuser,
    nowTick
  );
  const isMatrixColorLocked = isSubFeatureLocked(
    'matriks-warna',
    featureAccess,
    isSuperuser,
    nowTick
  );
  const [activeSubTab, setActiveSubTab] = useState<MatrixSubTab>('matriks');
  const [mobileMatrixMode, setMobileMatrixMode] = useState<'kartu' | 'tabel'>('kartu');
  const [mobileActiveDate, setMobileActiveDate] = useState<string>(getTodayDateStr());
  const [selectedMonth, setSelectedMonth] = useState<string>(getCurrentYearMonth());
  const [deptFilter, setDeptFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [exporting, setExporting] = useState<boolean>(false);
  const [actionBanner, setActionBanner] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Log Catatan Absensi filters & quick-action state
  const [logSelectedDate, setLogSelectedDate] = useState<string>(getTodayDateStr());
  const [logShowAllDates, setLogShowAllDates] = useState<boolean>(false);
  const [logEmployeeFilter, setLogEmployeeFilter] = useState<string>('all');
  const [logStatusFilter, setLogStatusFilter] = useState<'all' | AttendanceStatus>('all');
  const [logBusyId, setLogBusyId] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState<boolean>(false);

  // Direct matrix table click/keyboard input mode
  const [matrixClickMode, setMatrixClickMode] = useState<
    'detail' | 'hadir' | 'terlambat' | 'pulang_cepat' | 'izin' | 'sakit' | 'alpha' | 'libur' | 'hapus'
  >('detail');
  const [savingCellKey, setSavingCellKey] = useState<string | null>(null);

  // Unified Full Attendance Input / Cell Editor Modal (with Searchable Employee Picker + Shift)
  const [inputModalOpen, setInputModalOpen] = useState<boolean>(false);
  const [inputModalTitle, setInputModalTitle] = useState<string>('Input Absensi Karyawan');
  const [inputEmpId, setInputEmpId] = useState<string>('');
  const [inputEmpQuery, setInputEmpQuery] = useState<string>('');
  const [inputDate, setInputDate] = useState<string>(getTodayDateStr());
  const [inputShiftName, setInputShiftName] = useState<string>('');
  const [inputStatus, setInputStatus] = useState<AttendanceStatus>('hadir');
  const [inputCheckIn, setInputCheckIn] = useState<string>('08:00');
  const [inputCheckOut, setInputCheckOut] = useState<string>('17:00');
  const [inputOvertimeHours, setInputOvertimeHours] = useState<string>('0');
  const [inputNotes, setInputNotes] = useState<string>('');
  const [inputLateReason, setInputLateReason] = useState<string>('');
  const [inputLateProofPhoto, setInputLateProofPhoto] = useState<string>('');
  const [inputPhotoBusy, setInputPhotoBusy] = useState<boolean>(false);
  const [inputPhotoError, setInputPhotoError] = useState<string | null>(null);
  const [inputSickNotePhoto, setInputSickNotePhoto] = useState<string>('');
  const [inputSickPhotoBusy, setInputSickPhotoBusy] = useState<boolean>(false);
  const [inputSickPhotoError, setInputSickPhotoError] = useState<string | null>(null);
  const [inputLatePermitReason, setInputLatePermitReason] = useState<string>('');
  const [inputLatePermitEstArrival, setInputLatePermitEstArrival] = useState<string>('09:00');
  const [inputLatePermitApprovedBy, setInputLatePermitApprovedBy] = useState<string>('Admin HR');
  const [inputSaving, setInputSaving] = useState<boolean>(false);
  const [inputError, setInputError] = useState<string | null>(null);

  const [photoPreviewModal, setPhotoPreviewModal] = useState<{
    title: string;
    subtitle?: string;
    reason?: string;
    photoUrl: string;
  } | null>(null);

  // Direct Matrix Color Editor Modal (triggered from Keterangan legend)
  const [colorModalOpen, setColorModalOpen] = useState<boolean>(false);
  const [activeColorKey, setActiveColorKey] =
    useState<keyof MatrixColorSettings>('hadir');
  const [draftMatrixColors, setDraftMatrixColors] = useState<MatrixColorSettings>(() =>
    normalizeMatrixColors(settings?.matrixColors)
  );
  const [savingColors, setSavingColors] = useState<boolean>(false);
  const [colorModalError, setColorModalError] = useState<string | null>(null);

  // Full Calendar & National Holidays Modal
  const [calendarModalOpen, setCalendarModalOpen] = useState<boolean>(false);

  const meta = useMemo(() => getMonthMetadata(selectedMonth), [selectedMonth]);
  const days = useMemo(() => getDaysInMonth(selectedMonth), [selectedMonth]);
  const resolvedMobileDate = useMemo(() => {
    if (days.includes(mobileActiveDate)) return mobileActiveDate;
    const todayStr = getTodayDateStr();
    if (days.includes(todayStr)) return todayStr;
    return days[0] || todayStr;
  }, [days, mobileActiveDate]);
  const monthHolidays = useMemo(
    () => getHolidaysInMonth(selectedMonth),
    [selectedMonth]
  );
  const monthHolidayMap = useMemo(() => {
    const map = new Map<string, NationalHoliday>();
    for (const h of monthHolidays) {
      map.set(h.date, h);
    }
    return map;
  }, [monthHolidays]);

  const activeEmployees = useMemo(
    () =>
      employees
        .filter((e) => e.active)
        .sort((a, b) => a.employeeCode.localeCompare(b.employeeCode)),
    [employees]
  );

  const departments = useMemo(() => {
    const set = new Set(activeEmployees.map((e) => e.department));
    return ['all', ...Array.from(set).sort()];
  }, [activeEmployees]);

  const scopedEmployees = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeEmployees
      .filter((e) => (deptFilter === 'all' ? true : e.department === deptFilter))
      .filter((e) => {
        if (!q) return true;
        return (
          e.name.toLowerCase().includes(q) ||
          e.employeeCode.toLowerCase().includes(q) ||
          e.department.toLowerCase().includes(q)
        );
      });
  }, [activeEmployees, deptFilter, searchQuery]);

  const modalFilteredEmployees = useMemo(() => {
    const q = inputEmpQuery.trim().toLowerCase();
    const list = q
      ? activeEmployees.filter(
          (emp) =>
            emp.name.toLowerCase().includes(q) ||
            emp.employeeCode.toLowerCase().includes(q) ||
            emp.department.toLowerCase().includes(q)
        )
      : activeEmployees;
    if (!inputEmpId || q) return list;
    return [...list].sort((a, b) =>
      a.id === inputEmpId ? -1 : b.id === inputEmpId ? 1 : 0
    );
  }, [activeEmployees, inputEmpQuery, inputEmpId]);

  const recordMap = useMemo(() => {
    const map = new Map<string, AttendanceRecord>();
    for (const r of attendanceRecords) {
      if (r.date.startsWith(selectedMonth)) {
        map.set(`${r.employeeId}__${r.date}`, r);
      }
    }
    return map;
  }, [attendanceRecords, selectedMonth]);

  const makeupSettlementMap = useMemo(() => {
    const map = new Map<string, LateSettlement[]>();
    for (const st of lateSettlements) {
      if (st.method !== 'tambahan_jam_kerja') continue;
      if (!st.date || !st.date.startsWith(selectedMonth)) continue;
      const key = `${st.employeeId}__${st.date}`;
      const list = map.get(key);
      if (list) list.push(st);
      else map.set(key, [st]);
    }
    return map;
  }, [lateSettlements, selectedMonth]);

  const filteredLogRecords = useMemo(() => {
    return attendanceRecords
      .filter((rec) => {
        const emp = employees.find((e) => e.id === rec.employeeId);
        if (deptFilter !== 'all' && emp?.department !== deptFilter) return false;
        if (logShowAllDates) {
          if (!rec.date.startsWith(selectedMonth)) return false;
        } else if (rec.date !== logSelectedDate) {
          return false;
        }
        if (logEmployeeFilter !== 'all' && rec.employeeId !== logEmployeeFilter) return false;
        if (logStatusFilter !== 'all' && rec.status !== logStatusFilter) return false;
        if (searchQuery.trim()) {
          const q = searchQuery.toLowerCase();
          const matchName = rec.employeeName.toLowerCase().includes(q);
          const matchNotes = (rec.notes || '').toLowerCase().includes(q);
          const matchLateReason = (rec.lateReason || '').toLowerCase().includes(q);
          const matchPermit = (rec.latePermitReason || '').toLowerCase().includes(q);
          const matchCode = emp ? emp.employeeCode.toLowerCase().includes(q) : false;
          const matchDept = emp ? emp.department.toLowerCase().includes(q) : false;
          if (!matchName && !matchNotes && !matchLateReason && !matchPermit && !matchCode && !matchDept) {
            return false;
          }
        }
        return true;
      })
      .sort((a, b) => {
        if (a.date !== b.date) return b.date.localeCompare(a.date);
        return (b.checkIn || '').localeCompare(a.checkIn || '');
      });
  }, [
    attendanceRecords,
    employees,
    deptFilter,
    selectedMonth,
    logShowAllDates,
    logSelectedDate,
    logEmployeeFilter,
    logStatusFilter,
    searchQuery,
  ]);

  const matrixData = useMemo(() => {
    const daySums = days.map(() => ({ h: 0, i: 0, s: 0, a: 0, total: 0 }));
    let grandH = 0;
    let grandI = 0;
    let grandS = 0;
    let grandA = 0;

    const rows = scopedEmployees.map((emp) => {
      let empH = 0;
      let empI = 0;
      let empS = 0;
      let empA = 0;

      const cells = days.map((dateStr, dIdx) => {
        const rec = recordMap.get(`${emp.id}__${dateStr}`) ?? null;
        const scheduledOff = isEmployeeOffDay(emp, dateStr);
        const makeupList = makeupSettlementMap.get(`${emp.id}__${dateStr}`) ?? [];
        const rawCode = rec ? statusToMatrixCode(rec.status) : '';
        const isOff = scheduledOff.isOff || rec?.status === 'libur';
        const isDayOffMakeup =
          makeupList.length > 0 && isOff && (!rec || rec.status === 'libur');
        const code = isDayOffMakeup ? 'G' : rawCode || (scheduledOff.isOff ? 'L' : '');

        if (code === 'H') {
          empH++;
          daySums[dIdx].h++;
          daySums[dIdx].total++;
          grandH++;
        } else if (code === 'I') {
          empI++;
          daySums[dIdx].i++;
          daySums[dIdx].total++;
          grandI++;
        } else if (code === 'S') {
          empS++;
          daySums[dIdx].s++;
          daySums[dIdx].total++;
          grandS++;
        } else if (code === 'A') {
          empA++;
          daySums[dIdx].a++;
          daySums[dIdx].total++;
          grandA++;
        }

        return {
          date: dateStr,
          rec,
          code,
          isOff,
          isDayOffMakeup,
          makeupSettlements: makeupList,
        };
      });

      return {
        employee: emp,
        cells,
        summary: { h: empH, i: empI, s: empS, a: empA },
      };
    });

    const totalRecorded = grandH + grandI + grandS + grandA;
    const hadirPct =
      totalRecorded > 0 ? Math.round((grandH / totalRecorded) * 100) : 0;

    return {
      rows,
      daySums,
      totals: {
        pegawai: scopedEmployees.length,
        hadirPct,
        h: grandH,
        i: grandI,
        s: grandS,
        a: grandA,
      },
    };
  }, [scopedEmployees, days, recordMap, makeupSettlementMap]);

  const empSpMap = useMemo(() => {
    const map = new Map<
      string,
      Pick<WarningLetter, 'employeeId' | 'level' | 'letterDate' | 'createdAt'>
    >();
    for (const emp of scopedEmployees) {
      const sp = getEmployeeSpForPeriod(emp.id, warningLetters, selectedMonth);
      if (sp) {
        map.set(emp.id, sp);
      }
    }
    return map;
  }, [scopedEmployees, warningLetters, selectedMonth]);

  const handleExportExcel = async () => {
    if (isMatrixExportLocked) {
      onRequestFeatureUnlock?.('matriks-ekspor');
      return;
    }
    setExporting(true);
    setActionBanner(null);
    try {
      await exportAttendanceMatrixToExcel({
        employees: scopedEmployees,
        attendanceRecords,
        lateSettlements,
        warningLetters,
        shifts: settings?.shifts,
        yearMonth: selectedMonth,
        departmentFilter: deptFilter,
        companyName: settings?.companyName,
        companySubtitle: settings?.companySubtitle,
        companyProfile: settings?.companyProfile,
        matrixColors: settings?.matrixColors,
        mealAllowancePerDay: settings?.mealAllowancePerDay ?? 10000,
      });
      recordExportPrintActivity({
        action: 'export_attendance_excel',
        summary: `Mengekspor Excel Matriks Absensi & Uang Makan periode ${selectedMonth} (${scopedEmployees.length} karyawan, divisi: ${deptFilter}).`,
        entityType: 'attendance_matrix',
        entityId: selectedMonth,
        entityLabel: `Matriks ${selectedMonth}`,
        metadata: {
          format: 'xlsx',
          yearMonth: selectedMonth,
          departmentFilter: deptFilter,
          employeeCount: scopedEmployees.length,
        },
      });
    } catch (err) {
      setActionBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal mengekspor Excel matriks absensi.',
      });
    } finally {
      setExporting(false);
    }
  };

  // Open full input modal from toolbar (Matriks page only)
  const openToolbarInputModal = (initialStatus?: AttendanceStatus) => {
    if (isMatrixInputLocked) {
      onRequestFeatureUnlock?.('matriks-input');
      return;
    }
    if (!isAttendanceAdmin) {
      setActionBanner({
        type: 'error',
        text: 'Mode Biasa hanya dapat melihat data. Masuk Mode Admin Absensi untuk input atau mengubah absensi.',
      });
      return;
    }
    const defaultEmp = scopedEmployees[0] || activeEmployees[0] || null;
    const today = getTodayDateStr();
    const defaultDate =
      today.startsWith(selectedMonth) ? today : days[0] || today;

    setInputModalTitle('Input Absensi Karyawan');
    setInputEmpQuery('');
    setInputEmpId(defaultEmp?.id ?? '');
    setInputDate(defaultDate);

    if (defaultEmp) {
      const existing = attendanceRecords.find(
        (r) => r.employeeId === defaultEmp.id && r.date === defaultDate
      );
      const dayDefaultShift = resolveEmployeeDefaultShiftForDate(
        defaultEmp,
        defaultDate,
        settings?.shifts
      );
      const activeShift = existing?.shiftName
        ? resolveAttendanceShift(defaultEmp, settings?.shifts, existing.shiftName)
        : dayDefaultShift;

      setInputShiftName(
      isEmployeeShiftAssigned(activeShift.shiftName) ? activeShift.shiftName : ''
    );

      if (initialStatus) {
        setInputStatus(initialStatus);
        setInputCheckIn(
          initialStatus === 'izin_terlambat' ? '' : activeShift.shiftStart
        );
        setInputCheckOut(
          initialStatus === 'pulang_cepat' && activeShift.shiftEnd
            ? addMinutesToTime(activeShift.shiftEnd, -60)
            : activeShift.shiftEnd
        );
        setInputOvertimeHours('0');
        setInputNotes('');
        setInputLateReason('');
        setInputLateProofPhoto('');
        setInputPhotoError(null);
        setInputPhotoBusy(false);
        setInputSickNotePhoto('');
        setInputSickPhotoError(null);
        setInputSickPhotoBusy(false);
        setInputLatePermitReason('');
        setInputLatePermitEstArrival(addMinutesToTime(activeShift.shiftStart, 60));
        setInputLatePermitApprovedBy('Admin HR');
      } else if (existing) {
        setInputStatus(existing.status);
        setInputCheckIn(
          existing.checkIn ||
            (existing.status === 'izin_terlambat' ? '' : activeShift.shiftStart)
        );
        setInputCheckOut(existing.checkOut || activeShift.shiftEnd);
        setInputOvertimeHours(String(existing.overtimeHours || 0));
        setInputNotes(existing.notes || '');
        setInputLateReason(existing.lateReason || '');
        setInputLateProofPhoto(sanitizeProofPhotoDataUrl(existing.lateProofPhoto));
        setInputPhotoError(null);
        setInputPhotoBusy(false);
        setInputSickNotePhoto(sanitizeProofPhotoDataUrl(existing.sickNotePhoto));
        setInputSickPhotoError(null);
        setInputSickPhotoBusy(false);
        setInputLatePermitReason(existing.latePermitReason || '');
        setInputLatePermitEstArrival(
          existing.latePermitEstimatedArrival ||
            addMinutesToTime(activeShift.shiftStart, 60)
        );
        setInputLatePermitApprovedBy(existing.latePermitApprovedBy || 'Admin HR');
      } else {
        const off = isEmployeeOffDay(defaultEmp, defaultDate);
        setInputStatus(off.isOff ? 'libur' : 'hadir');
        setInputCheckIn(activeShift.shiftStart);
        setInputCheckOut(activeShift.shiftEnd);
        setInputOvertimeHours('0');
        setInputNotes('');
        setInputLateReason('');
        setInputLateProofPhoto('');
        setInputPhotoError(null);
        setInputPhotoBusy(false);
        setInputSickNotePhoto('');
        setInputSickPhotoError(null);
        setInputSickPhotoBusy(false);
        setInputLatePermitReason('');
        setInputLatePermitEstArrival(addMinutesToTime(activeShift.shiftStart, 60));
        setInputLatePermitApprovedBy('Admin HR');
      }
    } else {
      setInputShiftName(settings?.shifts?.[0]?.name || '');
      setInputLateReason('');
      setInputLateProofPhoto('');
      setInputPhotoError(null);
      setInputPhotoBusy(false);
      setInputSickNotePhoto('');
      setInputSickPhotoError(null);
      setInputSickPhotoBusy(false);
    }
    setInputError(null);
    setInputModalOpen(true);
  };

  const handleQuickArriveLog = async (rec: AttendanceRecord) => {
    if (isMatrixInputLocked) {
      onRequestFeatureUnlock?.('matriks-input');
      return;
    }
    if (!isAttendanceAdmin) {
      setActionBanner({
        type: 'error',
        text: 'Mode Biasa hanya dapat melihat data. Masuk Mode Admin Absensi untuk mengubah.',
      });
      return;
    }
    setLogBusyId(rec.id);
    setActionBanner(null);
    try {
      await updateAttendanceRecord(rec.id, { checkIn: getCurrentTimeStr() });
      await onRefresh();
    } catch (err) {
      setActionBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal mencatat jam tiba karyawan.',
      });
    } finally {
      setLogBusyId(null);
    }
  };

  const handleQuickCheckOutLog = async (rec: AttendanceRecord) => {
    if (isMatrixInputLocked) {
      onRequestFeatureUnlock?.('matriks-input');
      return;
    }
    if (!isAttendanceAdmin) {
      setActionBanner({
        type: 'error',
        text: 'Mode Biasa hanya dapat melihat data. Masuk Mode Admin Absensi untuk mengubah.',
      });
      return;
    }
    setLogBusyId(rec.id);
    setActionBanner(null);
    try {
      await updateAttendanceRecord(rec.id, { checkOut: getCurrentTimeStr() });
      await onRefresh();
    } catch (err) {
      setActionBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal mencatat jam pulang karyawan.',
      });
    } finally {
      setLogBusyId(null);
    }
  };

  const handleDeleteLog = async (recordId: string) => {
    if (isMatrixInputLocked) {
      onRequestFeatureUnlock?.('matriks-input');
      return;
    }
    if (!isAttendanceAdmin) {
      setActionBanner({
        type: 'error',
        text: 'Mode Biasa hanya dapat melihat data. Masuk Mode Admin Absensi untuk menghapus.',
      });
      return;
    }
    setLogBusyId(recordId);
    setActionBanner(null);
    try {
      await deleteAttendanceRecord(recordId);
      await onRefresh();
    } catch (err) {
      setActionBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal menghapus catatan absensi.',
      });
    } finally {
      setLogBusyId(null);
    }
  };

  const handleBulkMarkOff = async () => {
    if (isMatrixInputLocked) {
      onRequestFeatureUnlock?.('matriks-input');
      return;
    }
    if (!isAttendanceAdmin) {
      setActionBanner({
        type: 'error',
        text: 'Mode Biasa hanya dapat melihat data. Masuk Mode Admin Absensi untuk mengubah.',
      });
      return;
    }
    setBulkBusy(true);
    setActionBanner(null);
    try {
      const targetDate =
        activeSubTab === 'log' && !logShowAllDates ? logSelectedDate : getTodayDateStr();
      const res = await bulkMarkScheduledOffDays(targetDate);
      await onRefresh();
      setActionBanner({
        type: 'success',
        text:
          res.createdCount > 0
            ? `${res.createdCount} karyawan libur terjadwal pada ${targetDate} telah ditandai.`
            : `Seluruh karyawan libur terjadwal pada ${targetDate} sudah tercatat.`,
      });
    } catch (err) {
      setActionBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal menandai libur terjadwal.',
      });
    } finally {
      setBulkBusy(false);
    }
  };

  const handleExportLogCsv = () => {
    if (isMatrixExportLocked) {
      onRequestFeatureUnlock?.('matriks-ekspor');
      return;
    }
    const header = [
      'Tanggal',
      'Karyawan',
      'Shift',
      'Status',
      'Jam Masuk',
      'Perkiraan Tiba (Izin Telat)',
      'Jam Keluar',
      'Durasi Kerja',
      'Lembur (Jam)',
      'Alasan / Catatan',
    ];
    const rows = filteredLogRecords.map((r) => {
      const emp = employees.find((e) => e.id === r.employeeId);
      const shiftLabel = r.shiftName || emp?.shiftName || '-';
      const noteParts = [
        r.status === 'sakit'
          ? r.sickNotePhoto
            ? 'Sakit dengan surat sakit'
            : 'Sakit tanpa surat sakit'
          : '',
        r.lateReason ? `Alasan Telat: ${r.lateReason}` : '',
        r.lateProofPhoto ? 'Foto Bukti: Ada' : '',
        r.latePermitReason ? `Alasan Izin Telat: ${r.latePermitReason}` : '',
        r.latePermitApprovedBy ? `Disetujui: ${r.latePermitApprovedBy}` : '',
        r.notes || '',
      ]
        .filter(Boolean)
        .join(' | ');
      return [
        r.date,
        `"${r.employeeName.replace(/"/g, '""')}"`,
        `"${shiftLabel.replace(/"/g, '""')}"`,
        ATTENDANCE_STATUS_META[r.status].label,
        r.checkIn || '-',
        r.status === 'izin_terlambat' ? r.latePermitEstimatedArrival || '-' : '-',
        r.checkOut || '-',
        calculateWorkDurationLabel(r.checkIn, r.checkOut),
        (r.overtimeHours || 0).toFixed(1),
        `"${noteParts.replace(/"/g, '""')}"`,
      ];
    });
    const csv = [header.join(','), ...rows.map((row) => row.join(','))].join('\n');
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `log-absensi-${logShowAllDates ? selectedMonth : logSelectedDate}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    recordExportPrintActivity({
      action: 'export_report_csv',
      summary: `Mengekspor CSV Log Harian Absensi (${logShowAllDates ? selectedMonth : logSelectedDate}, ${filteredLogRecords.length} baris).`,
      entityType: 'attendance_log',
      entityId: logShowAllDates ? selectedMonth : logSelectedDate,
      entityLabel: `Log Absensi ${logShowAllDates ? selectedMonth : logSelectedDate}`,
      metadata: {
        format: 'csv',
        yearMonth: selectedMonth,
        date: logShowAllDates ? 'all' : logSelectedDate,
        rowCount: filteredLogRecords.length,
      },
    });
  };

  const syncInputFieldsForEmployeeAndDate = (emp: Employee, dateStr: string) => {
    const existing = attendanceRecords.find(
      (r) => r.employeeId === emp.id && r.date === dateStr
    );
    const dayDefaultShift = resolveEmployeeDefaultShiftForDate(
      emp,
      dateStr,
      settings?.shifts
    );
    const activeShift = existing?.shiftName
      ? resolveAttendanceShift(emp, settings?.shifts, existing.shiftName)
      : dayDefaultShift;

    const normalizedShiftName = isEmployeeShiftAssigned(activeShift.shiftName)
      ? activeShift.shiftName
      : '';
    setInputShiftName(normalizedShiftName);

    if (existing) {
      setInputStatus(existing.status);
      setInputCheckIn(
        existing.checkIn ||
          (existing.status === 'izin_terlambat' ? '' : activeShift.shiftStart)
      );
      setInputCheckOut(
        existing.checkOut ||
          (existing.status === 'pulang_cepat' && activeShift.shiftEnd
            ? addMinutesToTime(activeShift.shiftEnd, -60)
            : activeShift.shiftEnd)
      );
      setInputOvertimeHours(String(existing.overtimeHours || 0));
      setInputNotes(existing.notes || '');
      setInputLateReason(existing.lateReason || '');
      setInputLateProofPhoto(sanitizeProofPhotoDataUrl(existing.lateProofPhoto));
      setInputPhotoError(null);
      setInputPhotoBusy(false);
      setInputSickNotePhoto(sanitizeProofPhotoDataUrl(existing.sickNotePhoto));
      setInputSickPhotoError(null);
      setInputSickPhotoBusy(false);
      setInputLatePermitReason(existing.latePermitReason || '');
      setInputLatePermitEstArrival(
        existing.latePermitEstimatedArrival ||
          addMinutesToTime(activeShift.shiftStart, 60)
      );
      setInputLatePermitApprovedBy(existing.latePermitApprovedBy || 'Admin HR');
    } else {
      const off = isEmployeeOffDay(emp, dateStr);
      setInputStatus(off.isOff ? 'libur' : 'hadir');
      setInputCheckIn(activeShift.shiftStart);
      setInputCheckOut(activeShift.shiftEnd);
      setInputOvertimeHours('0');
      setInputNotes('');
      setInputLateReason('');
      setInputLateProofPhoto('');
      setInputPhotoError(null);
      setInputPhotoBusy(false);
      setInputSickNotePhoto('');
      setInputSickPhotoError(null);
      setInputSickPhotoBusy(false);
      setInputLatePermitReason('');
      setInputLatePermitEstArrival(addMinutesToTime(activeShift.shiftStart, 60));
      setInputLatePermitApprovedBy('Admin HR');
    }
  };

  const selectedInputEmployee = useMemo(
    () => activeEmployees.find((e) => e.id === inputEmpId) ?? null,
    [activeEmployees, inputEmpId]
  );

  const existingRecordForInput = useMemo(() => {
    if (!inputEmpId || !inputDate) return null;
    return (
      attendanceRecords.find(
        (r) => r.employeeId === inputEmpId && r.date === inputDate
      ) ?? null
    );
  }, [attendanceRecords, inputEmpId, inputDate]);

  const activeInputShiftInfo = useMemo(() => {
    if (!selectedInputEmployee || !isEmployeeShiftAssigned(inputShiftName)) return null;
    return resolveAttendanceShift(
      selectedInputEmployee,
      settings?.shifts,
      inputShiftName
    );
  }, [selectedInputEmployee, settings?.shifts, inputShiftName]);

  const scheduledDayShiftsForInput = useMemo(() => {
    if (!selectedInputEmployee || !inputDate) return [];
    return resolveEmployeeDefaultShiftForDate(
      selectedInputEmployee,
      inputDate,
      settings?.shifts
    ).scheduledShiftNames;
  }, [selectedInputEmployee, inputDate, settings?.shifts]);

  const inputShiftSelectOptions = useMemo(() => {
    const list: { name: string; startTime: string; endTime: string }[] = [];
    const seen = new Set<string>();
    for (const s of settings?.shifts || []) {
      const key = s.name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      list.push({ name: s.name, startTime: s.startTime, endTime: s.endTime });
    }
    if (
      inputShiftName &&
      isEmployeeShiftAssigned(inputShiftName) &&
      !seen.has(inputShiftName.toLowerCase())
    ) {
      list.push({
        name: inputShiftName,
        startTime: '',
        endTime: '',
      });
    }
    return list;
  }, [settings?.shifts, inputShiftName]);

  const handleChangeInputShift = (nextShiftName: string) => {
    if (!nextShiftName || !isEmployeeShiftAssigned(nextShiftName)) {
      setInputShiftName('');
      return;
    }
    if (!selectedInputEmployee) {
      setInputShiftName(nextShiftName);
      return;
    }
    const prevShift = isEmployeeShiftAssigned(inputShiftName)
      ? resolveAttendanceShift(selectedInputEmployee, settings?.shifts, inputShiftName)
      : null;
    const nextShift = resolveAttendanceShift(
      selectedInputEmployee,
      settings?.shifts,
      nextShiftName
    );
    setInputShiftName(isEmployeeShiftAssigned(nextShift.shiftName) ? nextShift.shiftName : '');

    const shouldReplaceIn =
      !existingRecordForInput ||
      !inputCheckIn ||
      (prevShift !== null && inputCheckIn === prevShift.shiftStart);
    const shouldReplaceOut =
      !existingRecordForInput ||
      !inputCheckOut ||
      (prevShift !== null && inputCheckOut === prevShift.shiftEnd);

    if (inputStatus === 'izin_terlambat') {
      if (
        !existingRecordForInput ||
        (prevShift !== null &&
          inputLatePermitEstArrival === addMinutesToTime(prevShift.shiftStart, 60))
      ) {
        setInputLatePermitEstArrival(addMinutesToTime(nextShift.shiftStart, 60));
      }
      if (shouldReplaceOut) {
        setInputCheckOut(nextShift.shiftEnd);
      }
      return;
    }

    if (inputStatus === 'hadir' || inputStatus === 'terlambat' || inputStatus === 'pulang_cepat') {
      const nextCheckIn = shouldReplaceIn ? nextShift.shiftStart : inputCheckIn;
      if (shouldReplaceIn) {
        setInputCheckIn(nextShift.shiftStart);
      }
      if (shouldReplaceOut) {
        setInputCheckOut(
          inputStatus === 'pulang_cepat' && nextShift.shiftEnd
            ? addMinutesToTime(nextShift.shiftEnd, -60)
            : nextShift.shiftEnd
        );
      }
      if (inputStatus !== 'pulang_cepat' && nextCheckIn && nextShift.shiftStart) {
        const evalRes = evaluateLateness(
          nextCheckIn,
          nextShift.shiftStart,
          nextShift.lateToleranceMinutes
        );
        setInputStatus(evalRes.isLate ? 'terlambat' : 'hadir');
      }
    }
  };

  const handleSaveToolbarInput = async (e: React.FormEvent) => {
    e.preventDefault();
    setInputError(null);
    if (!selectedInputEmployee) {
      setInputError('Pilih karyawan terlebih dahulu.');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(inputDate)) {
      setInputError('Tanggal tidak valid.');
      return;
    }
    if (
      (inputStatus === 'hadir' ||
        inputStatus === 'terlambat' ||
        inputStatus === 'pulang_cepat') &&
      !inputCheckIn
    ) {
      setInputError('Jam masuk wajib diisi untuk status Hadir, Terlambat, atau Pulang Cepat.');
      return;
    }
    if (inputStatus === 'pulang_cepat') {
      if (!inputCheckOut) {
        setInputError('Jam keluar wajib diisi untuk status Pulang Cepat.');
        return;
      }
      if (activeInputShiftInfo?.shiftEnd) {
        const earlyEval = evaluateEarlyLeave(
          inputCheckOut,
          activeInputShiftInfo.shiftEnd,
          activeInputShiftInfo.shiftStart
        );
        if (!earlyEval.isEarlyLeave) {
          setInputError(
            `Jam keluar (${inputCheckOut}) harus lebih awal dari jam pulang shift (${activeInputShiftInfo.shiftEnd}) untuk status Pulang Cepat.`
          );
          return;
        }
      }
    }
    if (inputStatus === 'izin_terlambat') {
      if (!inputLatePermitReason.trim()) {
        setInputError('Alasan izin datang terlambat wajib diisi.');
        return;
      }
      if (!inputLatePermitEstArrival && !inputCheckIn) {
        setInputError('Isi perkiraan jam tiba atau jam masuk aktual.');
        return;
      }
    }

    const parsedOt = Math.max(0, Math.min(16, Number(inputOvertimeHours) || 0));
    const isPermit = inputStatus === 'izin_terlambat';
    const canCarryLateProof =
      inputStatus === 'terlambat' || inputStatus === 'pulang_cepat';
    const cleanLateReason = canCarryLateProof ? inputLateReason.trim().slice(0, 300) : '';
    const cleanLateProofPhoto = canCarryLateProof
      ? sanitizeProofPhotoDataUrl(inputLateProofPhoto)
      : '';
    const isSickStatus = inputStatus === 'sakit';
    const cleanSickNotePhoto = isSickStatus
      ? sanitizeProofPhotoDataUrl(inputSickNotePhoto)
      : '';
    const rawShiftName = activeInputShiftInfo?.shiftName || inputShiftName || '';
    const resolvedShiftName = isEmployeeShiftAssigned(rawShiftName) ? rawShiftName : '';
    setInputSaving(true);
    try {
      if (existingRecordForInput) {
        await updateAttendanceRecord(existingRecordForInput.id, {
          status: inputStatus,
          shiftName: resolvedShiftName,
          checkIn: inputCheckIn,
          checkOut: inputCheckOut,
          overtimeHours: parsedOt,
          notes: inputNotes,
          lateReason: cleanLateReason,
          lateProofPhoto: cleanLateProofPhoto,
          sickNotePhoto: cleanSickNotePhoto,
          latePermitReason: isPermit ? inputLatePermitReason.trim() : '',
          latePermitEstimatedArrival: isPermit ? inputLatePermitEstArrival : '',
          latePermitApprovedBy: isPermit ? inputLatePermitApprovedBy.trim() : '',
        });
      } else {
        await createAttendanceRecord({
          employeeId: selectedInputEmployee.id,
          date: inputDate,
          status: inputStatus,
          shiftName: resolvedShiftName,
          checkIn: inputCheckIn,
          checkOut: inputCheckOut,
          overtimeHours: parsedOt,
          notes: inputNotes,
          lateReason: cleanLateReason,
          lateProofPhoto: cleanLateProofPhoto,
          sickNotePhoto: cleanSickNotePhoto,
          latePermitReason: isPermit ? inputLatePermitReason.trim() : '',
          latePermitEstimatedArrival: isPermit ? inputLatePermitEstArrival : '',
          latePermitApprovedBy: isPermit ? inputLatePermitApprovedBy.trim() : '',
        });
      }
      if (!inputDate.startsWith(selectedMonth)) {
        setSelectedMonth(inputDate.slice(0, 7));
      }
      setLogSelectedDate(inputDate);
      await onRefresh();
      setInputModalOpen(false);
      setActionBanner({
        type: 'success',
        text: `Tersimpan: ${selectedInputEmployee.name} (${inputDate}${
          resolvedShiftName ? ` · ${resolvedShiftName}` : ''
        }) → ${ATTENDANCE_STATUS_META[inputStatus].label} (tercatat di Log Catatan Absensi)`,
      });
    } catch (err) {
      setInputError(err instanceof Error ? err.message : 'Gagal menyimpan absensi.');
    } finally {
      setInputSaving(false);
    }
  };

  const handleDeleteFromInputModal = async () => {
    if (!existingRecordForInput || !selectedInputEmployee) return;
    setInputSaving(true);
    setInputError(null);
    try {
      await deleteAttendanceRecord(existingRecordForInput.id);
      setLogSelectedDate(inputDate);
      await onRefresh();
      const removedName = selectedInputEmployee.name;
      const removedDate = inputDate;
      setInputModalOpen(false);
      setActionBanner({
        type: 'success',
        text: `Catatan absensi ${removedName} (${removedDate}) dihapus dari matriks & log.`,
      });
    } catch (err) {
      setInputError(
        err instanceof Error ? err.message : 'Gagal menghapus catatan absensi.'
      );
    } finally {
      setInputSaving(false);
    }
  };

  const openCellEditor = (
    employee: Employee,
    date: string,
    record: AttendanceRecord | null
  ) => {
    if (isMatrixInputLocked) {
      onRequestFeatureUnlock?.('matriks-input');
      return;
    }
    if (!isAttendanceAdmin) {
      setActionBanner({
        type: 'error',
        text: 'Mode Biasa hanya dapat melihat data. Masuk Mode Admin Absensi untuk mengubah.',
      });
      return;
    }
    setInputModalTitle(record ? 'Ubah Kehadiran Sel' : 'Input Kehadiran Sel');
    setInputEmpQuery('');
    setInputEmpId(employee.id);
    setInputDate(date);
    const dayDefaultShift = resolveEmployeeDefaultShiftForDate(
      employee,
      date,
      settings?.shifts
    );
    const activeShift = record?.shiftName
      ? resolveAttendanceShift(employee, settings?.shifts, record.shiftName)
      : dayDefaultShift;
    setInputShiftName(
      isEmployeeShiftAssigned(activeShift.shiftName) ? activeShift.shiftName : ''
    );

    if (record) {
      setInputStatus(record.status);
      setInputCheckIn(
        record.checkIn ||
          (record.status === 'izin_terlambat' ? '' : activeShift.shiftStart)
      );
      setInputCheckOut(
        record.checkOut ||
          (record.status === 'pulang_cepat' && activeShift.shiftEnd
            ? addMinutesToTime(activeShift.shiftEnd, -60)
            : activeShift.shiftEnd)
      );
      setInputOvertimeHours(String(record.overtimeHours || 0));
      setInputNotes(record.notes || '');
      setInputLateReason(record.lateReason || '');
      setInputLateProofPhoto(sanitizeProofPhotoDataUrl(record.lateProofPhoto));
      setInputPhotoError(null);
      setInputPhotoBusy(false);
      setInputSickNotePhoto(sanitizeProofPhotoDataUrl(record.sickNotePhoto));
      setInputSickPhotoError(null);
      setInputSickPhotoBusy(false);
      setInputLatePermitReason(record.latePermitReason || '');
      setInputLatePermitEstArrival(
        record.latePermitEstimatedArrival ||
          addMinutesToTime(activeShift.shiftStart, 60)
      );
      setInputLatePermitApprovedBy(record.latePermitApprovedBy || 'Admin HR');
    } else {
      const offInfo = isEmployeeOffDay(employee, date);
      setInputStatus(offInfo.isOff ? 'libur' : 'hadir');
      setInputCheckIn(activeShift.shiftStart);
      setInputCheckOut(activeShift.shiftEnd);
      setInputOvertimeHours('0');
      setInputNotes('');
      setInputLateReason('');
      setInputLateProofPhoto('');
      setInputPhotoError(null);
      setInputPhotoBusy(false);
      setInputSickNotePhoto('');
      setInputSickPhotoError(null);
      setInputSickPhotoBusy(false);
      setInputLatePermitReason('');
      setInputLatePermitEstArrival(addMinutesToTime(activeShift.shiftStart, 60));
      setInputLatePermitApprovedBy('Admin HR');
    }
    setInputError(null);
    setInputModalOpen(true);
  };

  const handleLateProofFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setInputPhotoBusy(true);
    setInputPhotoError(null);
    try {
      const compressed = await compressImageFileToDataUrl(file);
      setInputLateProofPhoto(compressed);
    } catch (err) {
      setInputPhotoError(
        err instanceof Error ? err.message : 'Gagal memproses foto bukti keterlambatan.'
      );
    } finally {
      setInputPhotoBusy(false);
    }
  };

  const handleSickNoteFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setInputSickPhotoBusy(true);
    setInputSickPhotoError(null);
    try {
      const compressed = await compressImageFileToDataUrl(file);
      setInputSickNotePhoto(compressed);
    } catch (err) {
      setInputSickPhotoError(
        err instanceof Error ? err.message : 'Gagal memproses foto surat sakit.'
      );
    } finally {
      setInputSickPhotoBusy(false);
    }
  };

  const handleDirectCellAction = async (
    employee: Employee,
    date: string,
    existingRecord: AttendanceRecord | null,
    action: 'hadir' | 'terlambat' | 'pulang_cepat' | 'izin' | 'sakit' | 'alpha' | 'libur' | 'hapus'
  ) => {
    if (isMatrixInputLocked) {
      onRequestFeatureUnlock?.('matriks-input');
      return;
    }
    if (!isAttendanceAdmin) return;
    const cellKey = `${employee.id}__${date}`;
    if (savingCellKey === cellKey) return;
    setSavingCellKey(cellKey);
    try {
      if (action === 'hapus') {
        if (!existingRecord) {
          setSavingCellKey(null);
          return;
        }
        await deleteAttendanceRecord(existingRecord.id);
        setLogSelectedDate(date);
        await onRefresh();
        setActionBanner({
          type: 'success',
          text: `Catatan ${employee.name} (${date}) dihapus dari matriks & log.`,
        });
        return;
      }

      const dayShift = resolveEmployeeDefaultShiftForDate(
        employee,
        date,
        settings?.shifts
      );
      const effectiveShift = existingRecord?.shiftName
        ? resolveAttendanceShift(employee, settings?.shifts, existingRecord.shiftName)
        : dayShift;
      const shiftNameForRecord = isEmployeeShiftAssigned(effectiveShift.shiftName)
        ? effectiveShift.shiftName
        : '';
      const needsTimes =
        action === 'hadir' || action === 'terlambat' || action === 'pulang_cepat';
      const defaultCheckIn =
        action === 'terlambat'
          ? effectiveShift.shiftStart
            ? addMinutesToTime(effectiveShift.shiftStart, 20)
            : ''
          : effectiveShift.shiftStart;
      const defaultEarlyCheckOut = effectiveShift.shiftEnd
        ? addMinutesToTime(effectiveShift.shiftEnd, -60)
        : '16:00';
      const resolvedCheckOut = !needsTimes
        ? ''
        : action === 'pulang_cepat'
        ? existingRecord?.checkOut &&
          effectiveShift.shiftEnd &&
          calculateEarlyLeaveMinutes(
            existingRecord.checkOut,
            effectiveShift.shiftEnd,
            effectiveShift.shiftStart
          ) > 0
          ? existingRecord.checkOut
          : defaultEarlyCheckOut
        : existingRecord?.checkOut || effectiveShift.shiftEnd;

      if (existingRecord) {
        await updateAttendanceRecord(existingRecord.id, {
          status: action,
          shiftName: shiftNameForRecord,
          checkIn: needsTimes ? existingRecord.checkIn || defaultCheckIn : '',
          checkOut: resolvedCheckOut,
          ...(action !== 'sakit' && existingRecord.sickNotePhoto
            ? { sickNotePhoto: '' }
            : {}),
        });
      } else {
        await createAttendanceRecord({
          employeeId: employee.id,
          date,
          status: action,
          shiftName: shiftNameForRecord,
          checkIn: needsTimes ? defaultCheckIn : '',
          checkOut: resolvedCheckOut,
          overtimeHours: 0,
          notes: '',
        });
      }
      setLogSelectedDate(date);
      await onRefresh();
      setActionBanner({
        type: 'success',
        text: `Tersimpan: ${employee.name} (${date}${
          shiftNameForRecord ? ` · ${shiftNameForRecord}` : ''
        }) → ${ATTENDANCE_STATUS_META[action].label} (tercatat di Log Catatan Absensi)`,
      });
    } catch (err) {
      setActionBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal menyimpan data absensi.',
      });
    } finally {
      setSavingCellKey(null);
    }
  };

  const handleMatrixCellClick = (
    employee: Employee,
    date: string,
    record: AttendanceRecord | null
  ) => {
    if (!isAttendanceAdmin) return;
    if (matrixClickMode === 'detail') {
      openCellEditor(employee, date, record);
      return;
    }
    void handleDirectCellAction(employee, date, record, matrixClickMode);
  };

  const handleMatrixCellKeyDown = (
    e: React.KeyboardEvent<HTMLButtonElement>,
    employee: Employee,
    date: string,
    record: AttendanceRecord | null
  ) => {
    if (!isAttendanceAdmin) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const key = e.key.toLowerCase();
    if (key === 'h') {
      e.preventDefault();
      void handleDirectCellAction(employee, date, record, 'hadir');
    } else if (key === 't') {
      e.preventDefault();
      void handleDirectCellAction(employee, date, record, 'terlambat');
    } else if (key === 'p') {
      e.preventDefault();
      void handleDirectCellAction(employee, date, record, 'pulang_cepat');
    } else if (key === 'i') {
      e.preventDefault();
      void handleDirectCellAction(employee, date, record, 'izin');
    } else if (key === 's') {
      e.preventDefault();
      void handleDirectCellAction(employee, date, record, 'sakit');
    } else if (key === 'a') {
      e.preventDefault();
      void handleDirectCellAction(employee, date, record, 'alpha');
    } else if (key === 'l') {
      e.preventDefault();
      void handleDirectCellAction(employee, date, record, 'libur');
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      if (record) {
        e.preventDefault();
        void handleDirectCellAction(employee, date, record, 'hapus');
      }
    }
  };

  const inputNeedsTimeFields =
    inputStatus === 'hadir' ||
    inputStatus === 'terlambat' ||
    inputStatus === 'izin_terlambat' ||
    inputStatus === 'pulang_cepat';
  const companyName = settings?.companyName || 'KARYAPRESENSI';
  const companySubtitle = settings?.companySubtitle || 'HRIS PERUSAHAAN';
  const savedMatrixColors = useMemo(
    () => normalizeMatrixColors(settings?.matrixColors),
    [settings?.matrixColors]
  );
  const matrixColors = colorModalOpen ? draftMatrixColors : savedMatrixColors;

  const matrixColorItemMeta: {
    key: keyof MatrixColorSettings;
    label: string;
    sample: string;
    category: 'status' | 'header';
  }[] = [
    { key: 'hadir', label: 'HADIR', sample: 'H', category: 'status' },
    { key: 'terlambat', label: 'TERLAMBAT', sample: 'H', category: 'status' },
    { key: 'izinTerlambat', label: 'IZIN TELAT', sample: 'H', category: 'status' },
    { key: 'pulangCepat', label: 'PULANG CEPAT', sample: 'H', category: 'status' },
    { key: 'izin', label: 'IZIN', sample: 'I', category: 'status' },
    { key: 'sakit', label: 'SAKIT', sample: 'S', category: 'status' },
    { key: 'alpha', label: 'ALPHA', sample: 'A', category: 'status' },
    { key: 'libur', label: 'LIBUR KARYAWAN', sample: 'L', category: 'status' },
    { key: 'brandHeader', label: 'Kotak Brand', sample: 'PT', category: 'header' },
    { key: 'groupHeader', label: 'Header Grup', sample: 'HDR', category: 'header' },
    { key: 'tableHeader', label: 'Header Tabel', sample: 'ID', category: 'header' },
  ];

  const openColorEditorModal = (focusKey: keyof MatrixColorSettings = 'hadir') => {
    if (isMatrixColorLocked) {
      onRequestFeatureUnlock?.('matriks-warna');
      return;
    }
    if (!isAttendanceAdmin) {
      setActionBanner({
        type: 'error',
        text: 'Mode Biasa hanya dapat melihat data. Masuk Mode Admin Absensi untuk mengubah warna matriks.',
      });
      return;
    }
    setDraftMatrixColors(normalizeMatrixColors(settings?.matrixColors));
    setActiveColorKey(focusKey);
    setColorModalError(null);
    setColorModalOpen(true);
  };

  const handleUpdateDraftColor = (
    key: keyof MatrixColorSettings,
    field: 'bg' | 'text',
    hex: string,
    autoContrast = false
  ) => {
    const normalizedHex = hex.toUpperCase();
    setDraftMatrixColors((prev) => {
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
    setColorModalError(null);
  };

  const handleSaveMatrixColorsFromModal = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingColors(true);
    setColorModalError(null);
    try {
      const normalized = normalizeMatrixColors(draftMatrixColors);
      await updateAppSettings({ matrixColors: normalized });
      await onRefresh();
      setColorModalOpen(false);
      setActionBanner({
        type: 'success',
        text: 'Warna matriks berhasil diperbarui dan disimpan untuk tampilan matriks, cetak, dan ekspor Excel.',
      });
    } catch (err) {
      setColorModalError(
        err instanceof Error ? err.message : 'Gagal menyimpan warna matriks.'
      );
    } finally {
      setSavingColors(false);
    }
  };

  const mealAllowancePerDay = Math.max(
    0,
    Math.round(Number(settings?.mealAllowancePerDay ?? 10000))
  );
  const trainingEmployeesInMatrix = matrixData.rows.filter((r) =>
    Boolean(r.employee.isTraining)
  ).length;
  const spMealReducedCount = matrixData.rows.filter(
    (r) => !r.employee.isTraining && empSpMap.has(r.employee.id)
  ).length;
  const eligibleMealH = matrixData.rows.reduce(
    (acc, r) => (r.employee.isTraining ? acc : acc + r.summary.h),
    0
  );
  const grandMealAllowanceTotal = matrixData.rows.reduce(
    (acc, r) =>
      acc +
      r.summary.h *
        getEmployeeMealAllowanceRate(r.employee, mealAllowancePerDay, {
          hasSp: empSpMap.has(r.employee.id),
        }),
    0
  );

  const estimatedMatrixHeight =
    36 + Math.max(300, 56 + Math.max(1, matrixData.rows.length) * 16 + 74);
  const estimatedMealRecapHeight =
    58 + Math.max(1, matrixData.rows.length) * 16 + 24;
  const totalEstimatedPrintHeight = estimatedMatrixHeight + estimatedMealRecapHeight;
  const matrixPrintZoom =
    totalEstimatedPrintHeight <= 720
      ? 1
      : totalEstimatedPrintHeight <= 900
      ? Number(Math.max(0.76, 715 / totalEstimatedPrintHeight).toFixed(3))
      : estimatedMatrixHeight > 715
      ? Number(Math.max(0.72, 715 / estimatedMatrixHeight).toFixed(3))
      : 1;

  return (
    <div className="space-y-3.5 sm:space-y-5 print:space-y-0">
      {activeSubTab === 'matriks' && (
        <style media="print">{`@page { size: A4 landscape; margin: 5mm; }`}</style>
      )}
      {/* Executive 3D Matrix Command Banner */}
      <section className="surface-3d-dark rounded-2xl p-3.5 sm:p-5 text-white relative overflow-hidden no-print">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-20 -right-16 w-64 h-64 rounded-full bg-blue-500/15 blur-3xl"
        />
        <div className="relative flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3 sm:gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="icon-cube-3d w-9 h-9 sm:w-11 sm:h-11 rounded-xl bg-gradient-to-br from-blue-500 to-indigo-600 border border-blue-300/35 text-white flex items-center justify-center shrink-0">
              <Table2 className="w-4 h-4 sm:w-5 sm:h-5" />
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-slate-300 flex flex-wrap items-center gap-1.5 sm:gap-2">
                <span>Matriks Hadir</span>
                <span aria-hidden="true" className="text-slate-600">·</span>
                <span className="font-mono text-sky-300 font-semibold">
                  {formatIndonesianMonth(selectedMonth)}
                </span>
              </div>
              <h2 className="hidden sm:block font-display text-base sm:text-lg font-bold text-white mt-0.5 tracking-tight">
                Kontrol Presensi &amp; Log Harian Karyawan
              </h2>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5 sm:gap-2 shrink-0">
            <div className="rounded-xl bg-slate-900/80 border border-slate-800 px-2.5 sm:px-3 py-1.5">
              <div className="text-[10px] text-slate-400">Karyawan · Hadir</div>
              <div className="font-mono text-xs sm:text-sm font-bold text-white tabular-nums">
                {matrixData.totals.pegawai} · <span className="text-emerald-400">{matrixData.totals.hadirPct}%</span>
              </div>
            </div>
            <div className="rounded-xl bg-slate-900/80 border border-slate-800 px-2.5 sm:px-3 py-1.5">
              <div className="text-[10px] text-slate-400">H · I · S · A</div>
              <div className="font-mono text-xs sm:text-sm font-bold text-slate-100 tabular-nums">
                <span className="text-emerald-400">{matrixData.totals.h}</span>
                <span className="text-slate-600 mx-1">·</span>
                <span className="text-sky-400">{matrixData.totals.i}</span>
                <span className="text-slate-600 mx-1">·</span>
                <span className="text-amber-300">{matrixData.totals.s}</span>
                <span className="text-slate-600 mx-1">·</span>
                <span className="text-rose-400">{matrixData.totals.a}</span>
              </div>
            </div>
            <div className="col-span-2 sm:col-span-1 rounded-xl bg-slate-900/80 border border-slate-800 px-2.5 sm:px-3 py-1.5 flex sm:block items-center justify-between gap-2">
              <div className="text-[10px] text-slate-400">
                Uang Makan (Rp {mealAllowancePerDay.toLocaleString('id-ID')}/hr)
                {trainingEmployeesInMatrix > 0 && (
                  <span className="ml-1 text-amber-300/90">
                    · {trainingEmployeesInMatrix} training Rp 0
                  </span>
                )}
                {spMealReducedCount > 0 && (
                  <span className="ml-1 text-rose-300/95">
                    · {spMealReducedCount} SP -50%
                  </span>
                )}
              </div>
              <div className="font-mono text-xs sm:text-sm font-bold text-amber-300 tabular-nums">
                Rp {grandMealAllowanceTotal.toLocaleString('id-ID')}
              </div>
            </div>
          </div>
        </div>
      </section>

      {!isAttendanceAdmin && (
        <ReadOnlyModeBanner
          areaLabel="matriks daftar hadir & log absensi"
          onRequestAttendanceAdmin={onRequestAttendanceAdmin}
        />
      )}

      {/* Unified Toolbar */}
      <div className="surface-3d rounded-2xl p-3 sm:p-4 space-y-3 sm:space-y-3.5 no-print">
        {/* Sub-tab Switcher & Primary Attendance Actions */}
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5 sm:gap-3 pb-3 border-b border-slate-100">
          <div className="grid grid-cols-2 sm:inline-flex p-1 bg-slate-100 rounded-xl border border-slate-200/80 w-full sm:w-auto sm:self-start">
            <button
              type="button"
              onClick={() => setActiveSubTab('matriks')}
              className={`min-h-[38px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 sm:gap-2 px-2.5 sm:px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                activeSubTab === 'matriks'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Table2 className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Matriks Hadir</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveSubTab('log')}
              className={`min-h-[38px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 sm:gap-2 px-2.5 sm:px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                activeSubTab === 'log'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ClipboardList className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Log Absensi</span>
              <span className="font-mono text-[11px] tabular-nums px-1.5 py-0.5 rounded bg-slate-200 text-slate-700">
                {filteredLogRecords.length}
              </span>
            </button>
          </div>

          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5 sm:gap-2 shrink-0">
            {activeSubTab === 'matriks' ? (
              <>
                {isAttendanceAdmin && (
                  <>
                    <button
                      type="button"
                      onClick={() => openToolbarInputModal()}
                      disabled={activeEmployees.length === 0}
                      className="btn-3d-primary col-span-2 sm:col-span-1 sm:order-3 min-h-[40px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-gradient-to-b from-blue-600 to-blue-700 rounded-xl hover:from-blue-500 hover:to-blue-600 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {isMatrixInputLocked ? (
                        <Lock className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                      ) : (
                        <Plus className="w-4 h-4" />
                      )}
                      <span>Input Absensi</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => openToolbarInputModal('izin_terlambat')}
                      disabled={activeEmployees.length === 0}
                      className="sm:order-2 min-h-[38px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 sm:py-2 text-xs font-semibold text-white bg-gradient-to-b from-teal-600 to-teal-700 rounded-xl hover:from-teal-500 hover:to-teal-600 shadow-[0_2px_0_#115e59,0_6px_12px_-4px_rgba(13,148,136,0.35)] disabled:opacity-50 transition-all whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {isMatrixInputLocked ? (
                        <Lock className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                      ) : (
                        <Clock className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span className="truncate">Izin Telat</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleBulkMarkOff}
                      disabled={bulkBusy}
                      className="btn-3d-secondary sm:order-1 min-h-[38px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 sm:py-2 text-xs font-semibold text-slate-700 bg-slate-100 border border-slate-200 rounded-xl hover:bg-slate-200 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {isMatrixInputLocked ? (
                        <Lock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      ) : (
                        <CalendarOff className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span className="truncate">{bulkBusy ? 'Proses...' : 'Isi Libur'}</span>
                    </button>
                  </>
                )}

                <button
                  type="button"
                  onClick={() => setCalendarModalOpen(true)}
                  title="Lihat Kalender Lengkap & Hari Libur Nasional"
                  className="btn-3d-secondary sm:order-4 min-h-[38px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 sm:py-2 text-xs font-semibold text-blue-700 bg-blue-50/90 border border-blue-200 rounded-xl hover:bg-blue-100 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <CalendarDays className="w-3.5 h-3.5 shrink-0" />
                  <span>Kalender</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (isMatrixExportLocked) {
                      onRequestFeatureUnlock?.('matriks-ekspor');
                      return;
                    }
                    recordExportPrintActivity({
                      action: 'print_attendance_matrix',
                      summary: `Mencetak Matriks Absensi & Rekapan Uang Makan periode ${selectedMonth} (${scopedEmployees.length} karyawan, divisi: ${deptFilter}).`,
                      entityType: 'attendance_matrix',
                      entityId: selectedMonth,
                      entityLabel: `Matriks ${selectedMonth}`,
                      metadata: {
                        format: 'print',
                        yearMonth: selectedMonth,
                        departmentFilter: deptFilter,
                        employeeCount: scopedEmployees.length,
                      },
                    });
                    window.print();
                  }}
                  className="btn-3d-secondary sm:order-5 min-h-[38px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 sm:py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isMatrixExportLocked ? (
                    <Lock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  ) : (
                    <Printer className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>Cetak</span>
                </button>

                <button
                  type="button"
                  onClick={handleExportExcel}
                  disabled={exporting || scopedEmployees.length === 0}
                  className="col-span-2 sm:col-span-1 sm:order-6 min-h-[38px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 px-3 sm:px-3.5 py-1.5 sm:py-2 text-xs font-semibold text-white bg-gradient-to-b from-emerald-600 to-emerald-700 rounded-xl hover:from-emerald-500 hover:to-emerald-600 shadow-[0_2px_0_#065f46,0_6px_12px_-4px_rgba(5,150,105,0.35)] disabled:opacity-50 transition-all whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isMatrixExportLocked ? (
                    <Lock className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                  ) : (
                    <FileSpreadsheet className="w-4 h-4 shrink-0" />
                  )}
                  <span className="truncate">{exporting ? 'Menyiapkan...' : 'Excel (.xlsx)'}</span>
                </button>
              </>
            ) : (
              <>
                {isAttendanceAdmin && (
                  <button
                    type="button"
                    onClick={() => setActiveSubTab('matriks')}
                    className="min-h-[40px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Table2 className="w-3.5 h-3.5" />
                    <span>Input di Matriks</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setCalendarModalOpen(true)}
                  title="Lihat Kalender Lengkap & Hari Libur Nasional"
                  className="min-h-[40px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <CalendarDays className="w-3.5 h-3.5 shrink-0" />
                  <span>Kalender</span>
                </button>

                <button
                  type="button"
                  onClick={handleExportLogCsv}
                  disabled={filteredLogRecords.length === 0}
                  className="min-h-[40px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isMatrixExportLocked ? (
                    <Lock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  <span>Unduh CSV Log</span>
                </button>
              </>
            )}
          </div>
        </div>

        {actionBanner && (
          <div
            className={`px-3.5 py-2.5 rounded-lg border text-xs font-medium flex items-center justify-between gap-2 ${
              actionBanner.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            <div className="flex items-center gap-2 flex-wrap">
              {actionBanner.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0" />
              )}
              <span>{actionBanner.text}</span>
              {actionBanner.type === 'success' && activeSubTab === 'matriks' && (
                <button
                  type="button"
                  onClick={() => setActiveSubTab('log')}
                  className="ml-1 px-2.5 py-1 rounded bg-white border border-emerald-300 text-emerald-800 font-semibold hover:bg-emerald-100 cursor-pointer"
                >
                  Lihat di Log Absensi →
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => setActionBanner(null)}
              aria-label="Tutup notifikasi"
              className="min-h-[36px] min-w-[36px] flex items-center justify-center opacity-70 hover:opacity-100 cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Shared Filters */}
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2.5">
          <div className="relative w-full sm:w-56">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari nama, ID, divisi, catatan..."
              className="w-full min-h-[40px] sm:min-h-0 pl-8 pr-8 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Hapus pencarian"
                className="absolute right-2 top-1/2 -translate-y-1/2 min-h-[32px] min-w-[32px] flex items-center justify-center text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 sm:flex sm:items-center gap-2.5">
            <input
              type="month"
              value={selectedMonth}
              onChange={(e) => {
                setSelectedMonth(e.target.value);
                if (!logSelectedDate.startsWith(e.target.value)) {
                  setLogSelectedDate(`${e.target.value}-01`);
                }
              }}
              aria-label="Pilih Bulan"
              className="w-full sm:w-auto min-h-[40px] sm:min-h-0 px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />

            <select
              value={deptFilter}
              onChange={(e) => setDeptFilter(e.target.value)}
              aria-label="Filter Divisi"
              className="w-full sm:w-auto min-h-[40px] sm:min-h-0 px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            >
              <option value="all">Semua Divisi</option>
              {departments
                .filter((d) => d !== 'all')
                .map((dept) => (
                  <option key={dept} value={dept}>
                    {dept}
                  </option>
                ))}
            </select>
          </div>

          {activeSubTab === 'log' && (
            <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2.5">
              <SearchableEmployeeSelect
                allowAll
                allLabel="Semua Karyawan"
                value={logEmployeeFilter}
                onChange={setLogEmployeeFilter}
                options={activeEmployees.map((emp) => {
                  const shiftDisp = formatEmployeeShiftForDisplay(
                    emp,
                    logSelectedDate || getTodayDateStr(),
                    settings?.shifts
                  );
                  return {
                    id: emp.id,
                    code: emp.employeeCode,
                    name: emp.name,
                    department: emp.department,
                    subtitle: `${emp.department} · ${shiftDisp.shortLabel}`,
                  };
                })}
                className="w-full sm:w-56"
              />

              <div className="flex items-center gap-1.5">
                <input
                  type="date"
                  value={logSelectedDate}
                  disabled={logShowAllDates}
                  onChange={(e) => {
                    const val = e.target.value;
                    setLogSelectedDate(val);
                    if (val && /^\d{4}-\d{2}-\d{2}$/.test(val)) {
                      setSelectedMonth(val.slice(0, 7));
                    }
                  }}
                  className="flex-1 sm:flex-none min-h-[40px] sm:min-h-0 px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg disabled:bg-slate-100 disabled:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
                <button
                  type="button"
                  onClick={() => setLogShowAllDates((v) => !v)}
                  className={`min-h-[40px] sm:min-h-0 px-3 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    logShowAllDates
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {logShowAllDates ? `Sebulan (${selectedMonth})` : 'Per Tanggal'}
                </button>
              </div>
            </div>
          )}

          {(searchQuery !== '' ||
            deptFilter !== 'all' ||
            (activeSubTab === 'log' &&
              (logEmployeeFilter !== 'all' ||
                logStatusFilter !== 'all' ||
                logShowAllDates))) && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setDeptFilter('all');
                setLogEmployeeFilter('all');
                setLogStatusFilter('all');
                setLogShowAllDates(false);
              }}
              className="min-h-[38px] sm:min-h-0 px-3 py-2 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto cursor-pointer"
            >
              Reset Filter
            </button>
          )}
        </div>

        {/* Status Segmented Filter when viewing Log Catatan Absensi */}
        {activeSubTab === 'log' && (
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto w-full sm:w-fit max-w-full">
            <button
              type="button"
              onClick={() => setLogStatusFilter('all')}
              className={`min-h-[36px] sm:min-h-0 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                logStatusFilter === 'all'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Semua Status
            </button>
            {STATUS_OPTIONS.map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setLogStatusFilter(st)}
                className={`min-h-[36px] sm:min-h-0 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  logStatusFilter === st
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {ATTENDANCE_STATUS_META[st].label}
              </button>
            ))}
          </div>
        )}
      </div>

      {activeSubTab === 'matriks' ? (
      <>
      {/* Excel-Style Sheet View */}
      <div
        className="bg-white border border-slate-200 rounded-xl p-3.5 sm:p-5 overflow-hidden print:border-0 print:rounded-none print:p-0 print:overflow-visible matrix-print-sheet"
        style={{ '--matrix-print-zoom': matrixPrintZoom } as React.CSSProperties}
      >
        {loading ? (
          <div className="space-y-3 py-8">
            {[1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="h-9 bg-slate-100 rounded animate-pulse" />
            ))}
          </div>
        ) : (
          <div className="space-y-3 print:space-y-1.5">
            {/* Mobile Matrix View Switcher: Ergonomic Daily Cards vs Full 31-Day Table */}
            <div className="md:hidden no-print flex items-center justify-between gap-2 bg-slate-100 p-1 rounded-xl border border-slate-200/80">
              <button
                type="button"
                onClick={() => setMobileMatrixMode('kartu')}
                className={`flex-1 min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  mobileMatrixMode === 'kartu'
                    ? 'bg-[#0B1222] text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <ClipboardList className="w-3.5 h-3.5 shrink-0" />
                <span>Kartu Harian</span>
              </button>
              <button
                type="button"
                onClick={() => setMobileMatrixMode('tabel')}
                className={`flex-1 min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  mobileMatrixMode === 'tabel'
                    ? 'bg-[#0B1222] text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Table2 className="w-3.5 h-3.5 shrink-0" />
                <span>Tabel Excel 31 Hari</span>
              </button>
            </div>

            {/* Mobile Ergonomic Daily Card View (< md when mobileMatrixMode === 'kartu') */}
            {mobileMatrixMode === 'kartu' && (
              <div className="md:hidden no-print space-y-3">
                {/* Horizontal Date Picker Strip */}
                <div className="bg-white border border-slate-200 rounded-2xl p-2.5 shadow-xs space-y-2">
                  <div className="flex items-center justify-between gap-2 px-1">
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900 truncate">
                        {getDayNameIndonesian(resolvedMobileDate)}, {Number(resolvedMobileDate.slice(8, 10))} {meta.monthName} {meta.year}
                      </div>
                      {monthHolidayMap.get(resolvedMobileDate) && (
                        <div className="text-[11px] font-medium text-rose-700 truncate">
                          Libur Nasional: {monthHolidayMap.get(resolvedMobileDate)?.name}
                        </div>
                      )}
                    </div>
                    {resolvedMobileDate !== getTodayDateStr() &&
                      days.includes(getTodayDateStr()) && (
                        <button
                          type="button"
                          onClick={() => setMobileActiveDate(getTodayDateStr())}
                          className="px-2.5 py-1 text-[11px] font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          Hari Ini
                        </button>
                      )}
                  </div>

                  <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                    {days.map((dateStr) => {
                      const isSelected = dateStr === resolvedMobileDate;
                      const isToday = dateStr === getTodayDateStr();
                      const dayNum = Number(dateStr.slice(8, 10));
                      const weekdayShort = getDayNameIndonesian(dateStr).slice(0, 3);
                      const isSun = getDayOfWeekFromDateStr(dateStr) === 0;
                      const holiday = monthHolidayMap.get(dateStr);

                      return (
                        <button
                          key={dateStr}
                          type="button"
                          onClick={() => setMobileActiveDate(dateStr)}
                          className={`touch-press min-w-[46px] min-h-[54px] px-2 py-1.5 rounded-xl flex flex-col items-center justify-center gap-0.5 border transition-all shrink-0 cursor-pointer ${
                            isSelected
                              ? 'bg-[#0B1222] text-white border-[#0B1222] shadow-sm'
                              : holiday || isSun
                              ? 'bg-rose-50/70 text-rose-800 border-rose-200 hover:bg-rose-100/70'
                              : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          <span
                            className={`text-[10px] font-medium ${
                              isSelected
                                ? 'text-sky-300'
                                : holiday || isSun
                                ? 'text-rose-600'
                                : 'text-slate-500'
                            }`}
                          >
                            {weekdayShort}
                          </span>
                          <span className="font-mono text-sm font-bold tabular-nums leading-none">
                            {dayNum}
                          </span>
                          {isToday && (
                            <span
                              aria-hidden="true"
                              className={`w-1.5 h-1.5 rounded-full mt-0.5 ${
                                isSelected ? 'bg-sky-400' : 'bg-blue-600'
                              }`}
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Employee Daily Attendance Touch Cards */}
                <div className="space-y-2">
                  {scopedEmployees.map((emp) => {
                    const rec = recordMap.get(`${emp.id}__${resolvedMobileDate}`) ?? null;
                    const scheduledOff = isEmployeeOffDay(emp, resolvedMobileDate);
                    const cellKey = `${emp.id}__${resolvedMobileDate}`;
                    const isSaving = savingCellKey === cellKey;
                    const resolvedShift = rec?.shiftName
                      ? resolveAttendanceShift(emp, settings?.shifts, rec.shiftName)
                      : resolveEmployeeDefaultShiftForDate(
                          emp,
                          resolvedMobileDate,
                          settings?.shifts
                        );
                    const shiftInfo = formatEmployeeShiftForDisplay(
                      emp,
                      resolvedMobileDate,
                      settings?.shifts
                    );
                    const shiftDisplay = rec?.shiftName
                      ? `${resolvedShift.shiftName} (${resolvedShift.shiftStart}–${resolvedShift.shiftEnd})`
                      : shiftInfo.hasSchedule
                      ? shiftInfo.label
                      : 'Belum ada jadwal shift';

                    const makeupList =
                      makeupSettlementMap.get(`${emp.id}__${resolvedMobileDate}`) ?? [];
                    const isDayOffMakeup =
                      makeupList.length > 0 &&
                      (scheduledOff.isOff || rec?.status === 'libur') &&
                      (!rec || rec.status === 'libur');
                    const effectiveCode = isDayOffMakeup
                      ? 'G'
                      : rec
                        ? statusToMatrixCode(rec.status)
                        : scheduledOff.isOff
                          ? 'L'
                          : '';
                    const colorPair =
                      effectiveCode === 'G'
                        ? DAY_OFF_MAKEUP_STYLE
                        : effectiveCode === 'H'
                        ? rec?.status === 'terlambat'
                          ? matrixColors.terlambat
                          : rec?.status === 'izin_terlambat'
                          ? matrixColors.izinTerlambat
                          : rec?.status === 'pulang_cepat'
                          ? matrixColors.pulangCepat
                          : matrixColors.hadir
                        : effectiveCode === 'I'
                        ? matrixColors.izin
                        : effectiveCode === 'S'
                        ? matrixColors.sakit
                        : effectiveCode === 'A'
                        ? matrixColors.alpha
                        : effectiveCode === 'L'
                        ? matrixColors.libur
                        : null;

                    const statusLabel = isDayOffMakeup
                      ? 'Ganti Jam (Libur)'
                      : rec
                        ? ATTENDANCE_STATUS_META[rec.status].label
                        : scheduledOff.isOff
                          ? 'Jadwal Libur'
                          : 'Belum Dicatat';

                    const makeupSummaryText = formatMakeupSettlementsSummary(makeupList);

                    return (
                      <div
                        key={`mob-${emp.id}`}
                        className={`bg-white border rounded-2xl p-3.5 shadow-xs space-y-2.5 transition-opacity ${
                          isSaving ? 'opacity-65' : ''
                        } ${
                          isDayOffMakeup
                            ? 'border-sky-300'
                            : rec?.status === 'terlambat'
                            ? 'border-amber-200'
                            : rec?.status === 'pulang_cepat'
                            ? 'border-orange-200'
                            : rec?.status === 'alpha'
                            ? 'border-red-200'
                            : 'border-slate-200'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2.5">
                          <div className="min-w-0">
                            <div className="font-display text-sm font-bold text-slate-900 truncate">
                              {emp.name}
                            </div>
                            <div className="text-[11px] text-slate-500 truncate mt-0.5">
                              {emp.employeeCode} · {emp.department} · {shiftDisplay}
                            </div>
                          </div>

                          <div className="shrink-0 flex items-center gap-1.5">
                            <span
                              style={
                                colorPair
                                  ? {
                                      backgroundColor: colorPair.bg,
                                      color: colorPair.text,
                                    }
                                  : undefined
                              }
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap ${
                                !colorPair
                                  ? 'bg-slate-100 text-slate-600 border border-slate-200'
                                  : 'border border-black/10'
                              }`}
                            >
                              {statusLabel}
                            </span>
                          </div>
                        </div>

                        {(rec?.checkIn ||
                          rec?.checkOut ||
                          rec?.notes ||
                          rec?.lateReason ||
                          makeupList.length > 0) && (
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-600 bg-slate-50 px-2.5 py-1.5 rounded-lg font-mono tabular-nums">
                            {makeupList.length > 0 && (
                              <span className="text-sky-700 font-semibold">
                                Ganti Jam: {makeupSummaryText}
                              </span>
                            )}
                            {rec?.checkIn && <span>Masuk: {rec.checkIn}</span>}
                            {rec?.checkOut && <span>Pulang: {rec.checkOut}</span>}
                            {rec && rec.overtimeHours > 0 && (
                              <span className="text-blue-700 font-semibold">
                                Lembur +{rec.overtimeHours}j
                              </span>
                            )}
                            {rec && (rec.lateReason || rec.notes) && (
                              <span className="font-sans text-slate-500 truncate max-w-full">
                                {rec.lateReason || rec.notes}
                              </span>
                            )}
                          </div>
                        )}

                        {isAttendanceAdmin && (
                          <div className="flex items-center gap-1.5 pt-0.5">
                            {(
                              [
                                { act: 'hadir' as const, code: 'H', title: 'Hadir', pair: matrixColors.hadir },
                                { act: 'terlambat' as const, code: 'T', title: 'Terlambat', pair: matrixColors.terlambat },
                                { act: 'pulang_cepat' as const, code: 'P', title: 'Pulang Cepat', pair: matrixColors.pulangCepat },
                                { act: 'izin' as const, code: 'I', title: 'Izin', pair: matrixColors.izin },
                                { act: 'sakit' as const, code: 'S', title: 'Sakit', pair: matrixColors.sakit },
                                { act: 'alpha' as const, code: 'A', title: 'Alpha', pair: matrixColors.alpha },
                                { act: 'libur' as const, code: 'L', title: 'Libur', pair: matrixColors.libur },
                              ]
                            ).map((q) => {
                              const isCurrent = rec?.status === q.act;
                              return (
                                <button
                                  key={q.act}
                                  type="button"
                                  disabled={isSaving}
                                  onClick={() =>
                                    void handleDirectCellAction(
                                      emp,
                                      resolvedMobileDate,
                                      rec,
                                      q.act
                                    )
                                  }
                                  title={`Tandai ${q.title}`}
                                  style={
                                    isCurrent
                                      ? { backgroundColor: q.pair.bg, color: q.pair.text }
                                      : undefined
                                  }
                                  className={`touch-press flex-1 min-h-[38px] rounded-xl text-xs font-bold border transition-colors cursor-pointer disabled:opacity-50 ${
                                    isCurrent
                                      ? 'border-slate-700 ring-1 ring-slate-900/20 shadow-xs'
                                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                                  }`}
                                >
                                  {q.code}
                                </button>
                              );
                            })}
                            <button
                              type="button"
                              disabled={isSaving}
                              onClick={() => openCellEditor(emp, resolvedMobileDate, rec)}
                              title="Edit jam, foto & keterangan lengkap"
                              className="touch-press min-h-[38px] px-2.5 rounded-xl bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              <span>Edit</span>
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div
              className={
                mobileMatrixMode === 'tabel'
                  ? 'space-y-3 print:space-y-1.5'
                  : 'hidden md:block print:block space-y-3 print:space-y-1.5'
              }
            >
            {/* Quick Direct Input Mode Bar inside Matrix Tab */}
            {isAttendanceAdmin && (
            <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-2 pb-1 no-print">
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0 sm:flex-wrap">
                <span className="text-[11px] font-semibold text-slate-600 mr-1 shrink-0">
                  Mode Klik Sel:
                </span>
                {(
                  [
                    { id: 'detail', label: 'Edit Detail', colorPair: null, activeCls: 'bg-slate-900 text-white border-slate-900' },
                    { id: 'hadir', label: 'Hadir (H)', colorPair: matrixColors.hadir, activeCls: 'font-bold border-slate-700' },
                    { id: 'terlambat', label: 'Terlambat (T)', colorPair: matrixColors.terlambat, activeCls: 'font-bold border-slate-700' },
                    { id: 'pulang_cepat', label: 'Pulang Cepat (P)', colorPair: matrixColors.pulangCepat, activeCls: 'font-bold border-slate-700' },
                    { id: 'izin', label: 'Izin (I)', colorPair: matrixColors.izin, activeCls: 'font-bold border-amber-400' },
                    { id: 'sakit', label: 'Sakit (S)', colorPair: matrixColors.sakit, activeCls: 'font-bold border-slate-700' },
                    { id: 'alpha', label: 'Alpha (A)', colorPair: matrixColors.alpha, activeCls: 'font-bold border-slate-700' },
                    { id: 'libur', label: 'Libur (L)', colorPair: matrixColors.libur, activeCls: 'font-bold border-slate-500' },
                    { id: 'hapus', label: 'Hapus', colorPair: null, activeCls: 'bg-red-50 text-red-700 border-red-300' },
                  ] as const
                ).map((mode) => {
                  const isActive = matrixClickMode === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => setMatrixClickMode(mode.id)}
                      style={
                        isActive && mode.colorPair
                          ? {
                              backgroundColor: mode.colorPair.bg,
                              color: mode.colorPair.text,
                            }
                          : undefined
                      }
                      className={`min-h-[36px] sm:min-h-0 px-3 sm:px-2.5 py-1 text-[11px] font-semibold rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        isActive
                          ? mode.activeCls
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {mode.label}
                    </button>
                  );
                })}
              </div>
              <span className="text-[11px] text-slate-500">
                {matrixClickMode === 'detail'
                  ? 'Ketuk sel untuk edit lengkap (atau tekan H / T / P / I / S / A di keyboard).'
                  : `Mode Cepat aktif: ketuk sel tanggal mana saja untuk langsung menyimpan "${
                      matrixClickMode === 'hapus'
                        ? 'Hapus Catatan'
                        : ATTENDANCE_STATUS_META[matrixClickMode].label
                    }".`}
              </span>
            </div>
            )}

            {/* Quick National Holiday Notice Strip for Selected Matrix Month */}
            {monthHolidays.length > 0 && (
              <div className="no-print flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 px-3 py-2 rounded-lg bg-rose-50/75 border border-rose-200/80 text-xs text-rose-950">
                <div className="flex items-start sm:items-center gap-2 min-w-0">
                  <CalendarDays className="w-4 h-4 text-rose-700 shrink-0 mt-0.5 sm:mt-0" />
                  <div className="min-w-0 leading-relaxed">
                    <span className="font-semibold text-rose-900">
                      Libur Nasional {meta.monthName}:
                    </span>{' '}
                    <span className="text-rose-800">
                      {monthHolidays
                        .map(
                          (h) =>
                            `${Number(h.date.slice(8, 10))} (${h.name})`
                        )
                        .join(' · ')}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setCalendarModalOpen(true)}
                  className="text-xs font-semibold text-rose-800 hover:text-rose-950 hover:underline whitespace-nowrap shrink-0 self-start sm:self-auto cursor-pointer"
                >
                  Buka Kalender Lengkap →
                </button>
              </div>
            )}

            {/* Top Title Banner aligned over the main table */}
            <div className="xl:pl-60 print:pl-[124px]">
              <div
                style={{
                  backgroundColor: matrixColors.groupHeader.bg,
                  color: matrixColors.groupHeader.text,
                }}
                className="border border-slate-400 py-2 px-3 sm:px-4 print:py-1 print:px-2 text-center font-bold text-xs sm:text-base print:text-[11px] print:leading-tight tracking-wide uppercase"
              >
                DAFTAR HADIR KARYAWAN BULAN {meta.monthName.toUpperCase()} {meta.year}
                {deptFilter !== 'all' ? ` — DIVISI ${deptFilter.toUpperCase()}` : ''}
              </div>
            </div>

            <div className="flex flex-col xl:flex-row print:flex-row gap-4 print:gap-2 items-start print:items-stretch">
              {/* Left Sidebar Panel (SHEET KEHADIRAN) — compact multi-column grid on mobile */}
              <aside className="w-full xl:w-56 print:w-[116px] shrink-0 border border-slate-400 text-xs print:text-[7.5px] select-none bg-white uppercase">
                {/* Brand Block */}
                <div
                  style={{
                    backgroundColor: matrixColors.brandHeader.bg,
                    color: matrixColors.brandHeader.text,
                  }}
                  className="border-b border-slate-400 px-3 py-2.5 xl:h-20 print:px-1.5 print:py-1 print:h-[44px] flex flex-col items-center justify-center text-center"
                >
                  <div className="font-display font-bold text-xs sm:text-sm print:text-[8.5px] tracking-tight leading-tight uppercase">
                    {companyName}
                  </div>
                  <div className="text-[10px] sm:text-[11px] print:text-[7px] font-bold opacity-90 mt-0.5 uppercase">
                    {companySubtitle}
                  </div>
                </div>

                {/* SHEET KEHADIRAN */}
                <div
                  style={{
                    backgroundColor: matrixColors.groupHeader.bg,
                    color: matrixColors.groupHeader.text,
                  }}
                  className="hidden xl:block print:block border-b border-slate-400 py-1.5 px-2 print:py-0.5 print:px-1 print:text-[7.5px] text-center font-bold"
                >
                  SHEET KEHADIRAN
                </div>

                {/* Tahun / Bulan */}
                <div className="grid grid-cols-2 border-b border-slate-400">
                  <div className="grid grid-cols-2 border-r border-slate-400 xl:border-r-0 xl:col-span-2 xl:border-b xl:border-slate-400 print:border-r-0 print:col-span-2 print:border-b print:border-slate-400">
                    <div className="py-1 px-2.5 print:py-0.5 print:px-1 font-bold bg-slate-50 border-r border-slate-400">
                      Tahun
                    </div>
                    <div className="py-1 px-2 print:py-0.5 print:px-1 font-mono font-bold text-center tabular-nums">
                      {meta.year}
                    </div>
                  </div>
                  <div className="grid grid-cols-2 xl:col-span-2 print:col-span-2">
                    <div className="py-1 px-2.5 print:py-0.5 print:px-1 font-bold bg-slate-50 border-r border-slate-400">
                      Bulan
                    </div>
                    <div className="py-1 px-2 print:py-0.5 print:px-1 font-bold text-center truncate">{meta.monthName}</div>
                  </div>
                </div>

                {/* Date Range */}
                <div className="grid grid-cols-2 border-b border-slate-400 text-[11px] print:text-[7px] font-mono text-slate-700 bg-slate-50 text-center">
                  <div className="py-1 px-1.5 print:py-0.5 print:px-1 border-r border-slate-400">
                    {meta.startDateLabel}
                  </div>
                  <div className="py-1 px-1.5 print:py-0.5 print:px-1">{meta.endDateLabel}</div>
                </div>

                {/* KPI Grid */}
                <div className="p-2 print:p-1 border-b border-slate-400 bg-white">
                  <div className="grid grid-cols-3 sm:grid-cols-5 xl:grid-cols-2 print:grid-cols-2 gap-1.5 xl:gap-2 print:gap-1">
                    <div className="border border-slate-400 text-center">
                      <div className="bg-[#4472C4] text-white font-bold py-1 print:py-0.5 text-[10px] sm:text-[11px] print:text-[7px] truncate px-0.5">
                        PEGAWAI
                      </div>
                      <div className="bg-[#EAEEF7] font-mono text-base sm:text-xl print:text-[10px] font-bold text-slate-900 py-1.5 sm:py-2 print:py-0.5 tabular-nums">
                        {matrixData.totals.pegawai}
                      </div>
                    </div>

                    <div className="border border-slate-400 text-center">
                      <div className="bg-[#548235] text-white font-bold py-1 print:py-0.5 text-[10px] sm:text-[11px] print:text-[7px] truncate px-0.5">
                        HADIR
                      </div>
                      <div className="bg-[#E2EFDA] font-mono text-base sm:text-xl print:text-[10px] font-bold text-slate-900 py-1.5 sm:py-2 print:py-0.5 tabular-nums">
                        {matrixData.totals.hadirPct}%
                      </div>
                    </div>

                    <div className="border border-slate-400 text-center">
                      <div className="bg-[#FCE4D6] text-[#833C0C] font-bold py-1 print:py-0.5 text-[10px] sm:text-[11px] print:text-[7px] truncate px-0.5">
                        IJIN
                      </div>
                      <div className="bg-[#FFF2CC] font-mono text-base sm:text-xl print:text-[10px] font-bold text-slate-900 py-1.5 sm:py-2 print:py-0.5 tabular-nums">
                        {matrixData.totals.i}
                      </div>
                    </div>

                    <div className="border border-slate-400 text-center">
                      <div className="bg-[#4338CA] text-white font-bold py-1 print:py-0.5 text-[10px] sm:text-[11px] print:text-[7px] truncate px-0.5">
                        SAKIT
                      </div>
                      <div className="bg-[#EEF2FF] font-mono text-base sm:text-xl print:text-[10px] font-bold text-slate-900 py-1.5 sm:py-2 print:py-0.5 tabular-nums">
                        {matrixData.totals.s}
                      </div>
                    </div>

                    <div className="border border-slate-400 text-center col-span-2 sm:col-span-1 xl:col-span-2 print:col-span-2">
                      <div className="bg-[#C00000] text-white font-bold py-1 print:py-0.5 text-[10px] sm:text-[11px] print:text-[7px] truncate px-0.5">
                        ALPHA
                      </div>
                      <div className="bg-[#F4CCCC] font-mono text-base sm:text-xl print:text-[10px] font-bold text-slate-900 py-1.5 sm:py-2 print:py-0.5 tabular-nums">
                        {matrixData.totals.a}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Legend (Keterangan — klik untuk ubah warna langsung saat Admin Absensi aktif) */}
                <div
                  style={{
                    backgroundColor: matrixColors.groupHeader.bg,
                    color: matrixColors.groupHeader.text,
                  }}
                  className="border-b border-slate-400 py-1 px-2 print:py-0.5 print:text-[7.5px] font-bold text-[11px] flex items-center justify-between gap-1"
                >
                  <span className="flex-1 text-center print:text-center">KETERANGAN</span>
                  {isAttendanceAdmin && (
                    <button
                      type="button"
                      onClick={() => openColorEditorModal('hadir')}
                      title="Ubah skema warna matriks langsung"
                      className="no-print inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white/85 hover:bg-white text-slate-800 border border-slate-400/70 text-[9.5px] font-semibold cursor-pointer shrink-0 shadow-2xs"
                    >
                      {isMatrixColorLocked ? (
                        <Lock className="w-2.5 h-2.5 text-amber-600" />
                      ) : (
                        <Palette className="w-2.5 h-2.5 text-blue-700" />
                      )}
                      <span>Warna</span>
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-1 print:grid-cols-1 xl:divide-y xl:divide-slate-200 print:divide-y print:divide-slate-200 text-[11px] print:text-[7px]">
                  {(
                    [
                      { key: 'hadir', code: 'H', label: 'HADIR', borderClass: '' },
                      { key: 'terlambat', code: 'H', label: 'TERLAMBAT', borderClass: '' },
                      { key: 'izinTerlambat', code: 'H', label: 'IZIN TELAT', borderClass: '' },
                      { key: 'pulangCepat', code: 'H', label: 'PULANG CEPAT', borderClass: '' },
                      { key: 'izin', code: 'I', label: 'IZIN', borderClass: 'border border-slate-300' },
                      { key: 'sakit', code: 'S', label: 'SAKIT', borderClass: '' },
                      { key: 'alpha', code: 'A', label: 'ALPHA', borderClass: '' },
                      { key: 'libur', code: 'L', label: 'LIBUR KARYAWAN', borderClass: 'border border-slate-400' },
                    ] as const
                  ).map((item, idx) => {
                    const pair = matrixColors[item.key];
                    const rowClass = `w-full text-left px-2.5 py-1.5 print:px-1.5 print:py-0.5 border-b border-slate-200 xl:border-0 print:border-0 flex items-center justify-between gap-1.5 ${
                      isAttendanceAdmin ? 'hover:bg-blue-50/70 transition-colors cursor-pointer group' : ''
                    } ${idx % 2 === 0 ? 'border-r sm:border-r' : 'sm:border-r'}`;
                    const innerContent = (
                      <>
                        <div className="flex items-center gap-2 print:gap-1 min-w-0">
                          <span
                            style={{
                              backgroundColor: pair.bg,
                              color: pair.text,
                            }}
                            className={`inline-flex items-center justify-center w-4 h-4 print:w-2.5 print:h-2.5 font-mono font-bold text-[10px] print:text-[6.5px] shrink-0 ${item.borderClass}`}
                          >
                            {item.code}
                          </span>
                          <span className="truncate">{item.label}</span>
                        </div>
                        {isAttendanceAdmin && (
                          <Pencil className="w-2.5 h-2.5 text-slate-400 opacity-0 group-hover:opacity-100 transition-opacity shrink-0 no-print" />
                        )}
                      </>
                    );
                    return isAttendanceAdmin ? (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => openColorEditorModal(item.key)}
                        title={`Klik untuk ubah warna ${item.label}`}
                        className={rowClass}
                      >
                        {innerContent}
                      </button>
                    ) : (
                      <div key={item.key} className={rowClass}>
                        {innerContent}
                      </div>
                    );
                  })}
                  <div
                    title="Ganti / cicil utang jam kerja pada hari libur karyawan"
                    className="w-full text-left px-2.5 py-1.5 print:px-1.5 print:py-0.5 flex items-center justify-between gap-1.5 col-span-2 sm:col-span-1 border-b-0"
                  >
                    <div className="flex items-center gap-2 print:gap-1 min-w-0">
                      <span
                        style={{
                          backgroundColor: DAY_OFF_MAKEUP_STYLE.bg,
                          color: DAY_OFF_MAKEUP_STYLE.text,
                        }}
                        className="inline-flex items-center justify-center w-4 h-4 print:w-2.5 print:h-2.5 font-mono font-bold text-[10px] print:text-[6.5px] shrink-0"
                      >
                        G
                      </span>
                      <span className="truncate">GANTI JAM (LIBUR)</span>
                    </div>
                  </div>
                </div>
                {isAttendanceAdmin && (
                  <div className="no-print px-2 py-1 bg-slate-50 border-t border-slate-200 text-[9.5px] text-slate-500 text-center">
                    Ketuk item keterangan untuk ubah warna
                  </div>
                )}
              </aside>

              {/* Right Main Excel Matrix */}
              <div className="flex-1 min-w-0 w-full">
                <div className="md:hidden mb-1.5 flex items-center justify-between text-[11px] text-slate-500 no-print">
                  <span>Geser kiri/kanan untuk tanggal 1–{days.length} · Gulir atas/bawah (hari &amp; tanggal terkunci)</span>
                </div>
                <div className="overflow-auto max-h-[68dvh] sm:max-h-[74vh] rounded-sm matrix-sticky-table-outer print:max-h-none print:border-0 print:overflow-visible print:rounded-none">
                <table className="w-full text-[11px] uppercase matrix-print-table matrix-sticky-table print:border-collapse">
                  <thead>
                    <tr>
                      <th
                        colSpan={3}
                        style={{
                          backgroundColor: matrixColors.groupHeader.bg,
                          color: matrixColors.groupHeader.text,
                        }}
                        className="sticky top-0 z-20 print:static border border-slate-400 font-bold text-xs print:text-[8px] py-2 px-2 print:py-1 text-center h-16 sm:h-20 box-border print:h-[38px]"
                      >
                        PEGAWAI
                      </th>
                      {days.map((dateStr) => {
                        const holiday = monthHolidayMap.get(dateStr);
                        const isSunday = getDayOfWeekFromDateStr(dateStr) === 0;
                        const headerTitle = holiday
                          ? `${getDayNameIndonesian(dateStr)}, ${dateStr} — ${holiday.name} (${
                              holiday.category === 'libur_nasional'
                                ? 'Libur Nasional'
                                : 'Cuti Bersama'
                            })`
                          : `${getDayNameIndonesian(dateStr)}, ${dateStr}`;
                        return (
                          <th
                            key={dateStr}
                            title={headerTitle}
                            style={{
                              backgroundColor: matrixColors.groupHeader.bg,
                              color: matrixColors.groupHeader.text,
                            }}
                            className="sticky top-0 z-20 print:static border border-slate-400 p-0.5 h-16 sm:h-20 box-border print:h-[38px] w-8 sm:w-7 matrix-print-day-col align-middle"
                          >
                            {holiday && (
                              <span
                                aria-hidden="true"
                                className={`absolute top-0 inset-x-0 h-1 print:hidden ${
                                  holiday.category === 'libur_nasional'
                                    ? 'bg-red-600'
                                    : 'bg-amber-500'
                                }`}
                              />
                            )}
                            <div className="flex items-center justify-center h-full">
                              <span
                                className={`font-semibold text-[10px] print:text-[7px] whitespace-nowrap uppercase ${
                                  holiday?.category === 'libur_nasional' || isSunday
                                    ? 'text-red-700'
                                    : holiday?.category === 'cuti_bersama'
                                    ? 'text-amber-800'
                                    : ''
                                }`}
                                style={{
                                  writingMode: 'vertical-rl',
                                  transform: 'rotate(180deg)',
                                }}
                              >
                                {getDayNameIndonesian(dateStr).toUpperCase()}
                              </span>
                            </div>
                          </th>
                        );
                      })}
                      <th className="sticky top-0 z-20 print:static w-2.5 h-16 sm:h-20 box-border border-0 bg-white matrix-print-spacer-col" />
                      <th
                        colSpan={4}
                        style={{
                          backgroundColor: matrixColors.groupHeader.bg,
                          color: matrixColors.groupHeader.text,
                        }}
                        className="sticky top-0 z-20 print:static border border-slate-400 matrix-spacer-right font-bold text-xs print:text-[8px] py-2 px-2 print:py-1 text-center h-16 sm:h-20 box-border print:h-[38px]"
                      >
                        RINGKASAN
                      </th>
                    </tr>

                    <tr
                      style={{
                        backgroundColor: matrixColors.tableHeader.bg,
                        color: matrixColors.tableHeader.text,
                      }}
                    >
                      <th
                        style={{
                          backgroundColor: matrixColors.tableHeader.bg,
                          color: matrixColors.tableHeader.text,
                        }}
                        className="sticky top-16 sm:top-20 z-20 print:static border border-slate-400 py-1.5 px-2 font-bold text-center whitespace-nowrap matrix-print-id-col"
                      >
                        ID
                      </th>
                      <th
                        style={{
                          backgroundColor: matrixColors.tableHeader.bg,
                          color: matrixColors.tableHeader.text,
                        }}
                        className="sticky top-16 sm:top-20 left-0 z-30 print:static border border-slate-400 py-1.5 px-2 sm:px-2.5 font-bold text-left whitespace-nowrap min-w-[116px] max-w-[138px] sm:max-w-none sm:min-w-[165px] shadow-[2px_0_6px_-2px_rgba(15,23,42,0.2)] print:shadow-none matrix-print-name-col"
                      >
                        NAMA
                      </th>
                      <th
                        style={{
                          backgroundColor: matrixColors.tableHeader.bg,
                          color: matrixColors.tableHeader.text,
                        }}
                        className="sticky top-16 sm:top-20 z-20 print:static border border-slate-400 py-1.5 px-2 font-bold text-center whitespace-nowrap matrix-print-off-col"
                      >
                        HARI LIBUR
                      </th>
                      {days.map((dateStr) => {
                        const holiday = monthHolidayMap.get(dateStr);
                        return (
                          <th
                            key={dateStr}
                            title={
                              holiday
                                ? `${dateStr} — ${holiday.name}`
                                : dateStr
                            }
                            style={{
                              backgroundColor: matrixColors.tableHeader.bg,
                              color: matrixColors.tableHeader.text,
                            }}
                            className="sticky top-16 sm:top-20 z-20 print:static border border-slate-400 py-1.5 px-1 font-mono font-bold text-center tabular-nums min-w-[30px] sm:min-w-0 matrix-print-day-col"
                          >
                            {dateStr.slice(8, 10)}
                            {holiday && (
                              <span
                                aria-hidden="true"
                                className={`block mx-auto mt-0.5 w-1 h-1 rounded-full print:hidden ${
                                  holiday.category === 'libur_nasional'
                                    ? 'bg-red-400'
                                    : 'bg-amber-300'
                                }`}
                              />
                            )}
                          </th>
                        );
                      })}
                      <th className="sticky top-16 sm:top-20 z-20 print:static w-2.5 border-0 bg-white matrix-print-spacer-col" />
                      <th
                        style={{
                          backgroundColor: matrixColors.tableHeader.bg,
                          color: matrixColors.tableHeader.text,
                        }}
                        className="sticky top-16 sm:top-20 z-20 print:static border border-slate-400 matrix-spacer-right py-1.5 px-2 font-mono font-bold text-center w-8 matrix-print-sum-col"
                      >
                        H
                      </th>
                      <th
                        style={{
                          backgroundColor: matrixColors.tableHeader.bg,
                          color: matrixColors.tableHeader.text,
                        }}
                        className="sticky top-16 sm:top-20 z-20 print:static border border-slate-400 py-1.5 px-2 font-mono font-bold text-center w-8 matrix-print-sum-col"
                      >
                        I
                      </th>
                      <th
                        style={{
                          backgroundColor: matrixColors.tableHeader.bg,
                          color: matrixColors.tableHeader.text,
                        }}
                        className="sticky top-16 sm:top-20 z-20 print:static border border-slate-400 py-1.5 px-2 font-mono font-bold text-center w-8 matrix-print-sum-col"
                      >
                        S
                      </th>
                      <th
                        style={{
                          backgroundColor: matrixColors.tableHeader.bg,
                          color: matrixColors.tableHeader.text,
                        }}
                        className="sticky top-16 sm:top-20 z-20 print:static border border-slate-400 py-1.5 px-2 font-mono font-bold text-center w-8 matrix-print-sum-col"
                      >
                        A
                      </th>
                    </tr>
                  </thead>

                  <tbody>
                    {matrixData.rows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={days.length + 8}
                          className="border border-slate-400 py-10 text-center text-xs text-slate-500"
                        >
                          Tidak ada karyawan yang sesuai filter pencarian.
                        </td>
                      </tr>
                    ) : (
                      matrixData.rows.map((row) => (
                        <tr key={row.employee.id} className="hover:bg-blue-50/40">
                          <td className="border border-slate-400 px-2 py-1 font-mono text-center text-slate-800 whitespace-nowrap matrix-print-id-col">
                            {row.employee.employeeCode}
                          </td>
                          <td className="sticky left-0 z-10 print:static bg-white border border-slate-400 px-2 sm:px-2.5 py-1 font-semibold text-slate-900 whitespace-nowrap max-w-[138px] sm:max-w-none truncate shadow-[2px_0_6px_-2px_rgba(15,23,42,0.12)] print:shadow-none matrix-print-name-col">
                            <span>{row.employee.name}</span>
                            {row.employee.isTraining && (
                              <span
                                title="Masa Training — belum mendapat hitungan uang makan"
                                className="ml-1.5 inline-block px-1 py-0 text-[9px] print:text-[6px] font-semibold bg-amber-100 text-amber-800 border border-amber-300 rounded align-middle"
                              >
                                TRN
                              </span>
                            )}
                          </td>
                          <td className="border border-slate-400 px-2 py-1 text-center text-slate-700 whitespace-nowrap matrix-print-off-col">
                            {formatOffDaysSummary(row.employee.offDays)}
                          </td>

                          {row.cells.map((cell) => {
                            let cellClasses = 'bg-white text-slate-800 hover:bg-blue-50';
                            let cellStyle: React.CSSProperties | undefined;
                            if (cell.code === 'H') {
                              cellClasses = 'font-bold hover:brightness-95 transition-[filter]';
                              if (cell.rec?.status === 'terlambat') {
                                cellStyle = {
                                  backgroundColor: matrixColors.terlambat.bg,
                                  color: matrixColors.terlambat.text,
                                };
                              } else if (cell.rec?.status === 'izin_terlambat') {
                                cellStyle = {
                                  backgroundColor: matrixColors.izinTerlambat.bg,
                                  color: matrixColors.izinTerlambat.text,
                                };
                              } else if (cell.rec?.status === 'pulang_cepat') {
                                cellStyle = {
                                  backgroundColor: matrixColors.pulangCepat.bg,
                                  color: matrixColors.pulangCepat.text,
                                };
                              } else {
                                cellStyle = {
                                  backgroundColor: matrixColors.hadir.bg,
                                  color: matrixColors.hadir.text,
                                };
                              }
                            } else if (cell.code === 'I') {
                              cellClasses = 'font-bold hover:brightness-95 transition-[filter]';
                              cellStyle = {
                                backgroundColor: matrixColors.izin.bg,
                                color: matrixColors.izin.text,
                              };
                            } else if (cell.code === 'S') {
                              cellClasses = 'font-bold hover:brightness-95 transition-[filter]';
                              cellStyle = {
                                backgroundColor: matrixColors.sakit.bg,
                                color: matrixColors.sakit.text,
                              };
                            } else if (cell.code === 'A') {
                              cellClasses = 'font-bold hover:brightness-95 transition-[filter]';
                              cellStyle = {
                                backgroundColor: matrixColors.alpha.bg,
                                color: matrixColors.alpha.text,
                              };
                            } else if (cell.code === 'G') {
                              cellClasses = 'font-bold hover:brightness-95 transition-[filter]';
                              cellStyle = {
                                backgroundColor: DAY_OFF_MAKEUP_STYLE.bg,
                                color: DAY_OFF_MAKEUP_STYLE.text,
                              };
                            } else if (cell.code === 'L' || cell.isOff) {
                              cellClasses = 'font-bold hover:brightness-95 transition-[filter]';
                              cellStyle = {
                                backgroundColor: matrixColors.libur.bg,
                                color: matrixColors.libur.text,
                              };
                            }

                            const cellShift = cell.rec
                              ? cell.rec.shiftName
                                ? resolveAttendanceShift(
                                    row.employee,
                                    settings?.shifts,
                                    cell.rec.shiftName
                                  )
                                : resolveEmployeeDefaultShiftForDate(
                                    row.employee,
                                    cell.date,
                                    settings?.shifts
                                  )
                              : null;
                            const lateMinutes =
                              cell.rec &&
                              cellShift &&
                              cell.rec.checkIn &&
                              (cell.rec.status === 'hadir' ||
                                cell.rec.status === 'terlambat' ||
                                cell.rec.status === 'pulang_cepat')
                                ? calculateLatenessMinutes(
                                    cell.rec.checkIn,
                                    cellShift.shiftStart
                                  )
                                : 0;
                            const earlyLeaveMinutes =
                              cell.rec &&
                              cellShift &&
                              cell.rec.checkOut &&
                              (cell.rec.status === 'hadir' ||
                                cell.rec.status === 'terlambat' ||
                                cell.rec.status === 'pulang_cepat')
                                ? calculateEarlyLeaveMinutes(
                                    cell.rec.checkOut,
                                    cellShift.shiftEnd,
                                    cellShift.shiftStart
                                  )
                                : 0;

                            const makeupSummaryText = formatMakeupSettlementsSummary(
                              cell.makeupSettlements
                            );

                            const tooltip = cell.isDayOffMakeup
                              ? `${row.employee.name} (${cell.date}): Ganti Utang Jam Kerja di Hari Libur · ${makeupSummaryText}${
                                  isAttendanceAdmin ? ' — Klik untuk detail/input' : ''
                                }`
                              : cell.rec
                              ? `${row.employee.name} (${cell.date}): ${
                                  cell.rec.shiftName
                                    ? `${cell.rec.shiftName} · `
                                    : ''
                                }${
                                  ATTENDANCE_STATUS_META[cell.rec.status].label
                                }${
                                  cell.rec.checkIn
                                    ? ` · ${cell.rec.checkIn}${
                                        cell.rec.checkOut ? `–${cell.rec.checkOut}` : ''
                                      }`
                                    : cell.rec.status === 'izin_terlambat' &&
                                      cell.rec.latePermitEstimatedArrival
                                    ? ` · Est. ${cell.rec.latePermitEstimatedArrival}`
                                    : ''
                                }${
                                  (cell.rec.status === 'terlambat' ||
                                    (cellShift && lateMinutes > cellShift.lateToleranceMinutes)) &&
                                  lateMinutes > 0
                                    ? ` (Telat +${lateMinutes} mnt)`
                                    : ''
                                }${
                                  earlyLeaveMinutes > 0
                                    ? ` (Pulang Cepat -${earlyLeaveMinutes} mnt)`
                                    : ''
                                }${
                                  cell.rec.lateReason
                                    ? ` · Alasan: ${cell.rec.lateReason}`
                                    : ''
                                }${
                                  cell.rec.lateProofPhoto ? ' [Ada Foto Bukti]' : ''
                                }${
                                  cell.rec.status === 'sakit'
                                    ? cell.rec.sickNotePhoto
                                      ? ' [Sakit dengan surat sakit]'
                                      : ' [Sakit tanpa surat sakit]'
                                    : ''
                                }${
                                  cell.rec.status === 'izin_terlambat' &&
                                  cell.rec.latePermitReason
                                    ? ` · ${cell.rec.latePermitReason}`
                                    : ''
                                }${
                                  cell.rec.overtimeHours > 0
                                    ? ` · Lembur ${cell.rec.overtimeHours}j`
                                    : ''
                                }${
                                  makeupSummaryText
                                    ? ` · [Ganti Jam: ${makeupSummaryText}]`
                                    : ''
                                }`
                              : cell.isOff
                              ? `${row.employee.name} (${cell.date}): Jadwal Libur${isAttendanceAdmin ? ' — Klik untuk input' : ''}`
                              : `${row.employee.name} (${cell.date}): Belum diisi${isAttendanceAdmin ? ' — Klik untuk input' : ''}`;

                            const cellKey = `${row.employee.id}__${cell.date}`;
                            const isCellSaving = savingCellKey === cellKey;

                            return (
                              <td
                                key={cell.date}
                                style={cellStyle}
                                className={`border border-slate-400 p-0 text-center font-mono ${cellClasses} ${
                                  isCellSaving ? 'opacity-60 animate-pulse' : ''
                                }`}
                              >
                                {isAttendanceAdmin ? (
                                  <button
                                    type="button"
                                    title={tooltip}
                                    disabled={isCellSaving}
                                    onClick={() =>
                                      handleMatrixCellClick(row.employee, cell.date, cell.rec)
                                    }
                                    onKeyDown={(e) =>
                                      handleMatrixCellKeyDown(e, row.employee, cell.date, cell.rec)
                                    }
                                    onContextMenu={(e) => {
                                      e.preventDefault();
                                      openCellEditor(row.employee, cell.date, cell.rec);
                                    }}
                                    className="w-full h-8 sm:h-6 min-w-[30px] sm:min-w-0 flex items-center justify-center cursor-pointer focus:outline-none focus:ring-2 focus:ring-inset focus:ring-blue-700 matrix-print-cell-btn"
                                  >
                                    {isCellSaving ? '·' : cell.code}
                                  </button>
                                ) : (
                                  <div
                                    title={tooltip}
                                    className="w-full h-8 sm:h-6 min-w-[30px] sm:min-w-0 flex items-center justify-center matrix-print-cell-btn"
                                  >
                                    {cell.code}
                                  </div>
                                )}
                              </td>
                            );
                          })}

                          <td className="w-2.5 border-0 bg-white matrix-print-spacer-col" />
                          <td className="border border-slate-400 matrix-spacer-right px-1.5 py-1 text-center font-mono font-bold text-slate-900 tabular-nums matrix-print-sum-col">
                            {row.summary.h}
                          </td>
                          <td className="border border-slate-400 px-1.5 py-1 text-center font-mono text-slate-800 tabular-nums matrix-print-sum-col">
                            {row.summary.i}
                          </td>
                          <td className="border border-slate-400 px-1.5 py-1 text-center font-mono text-slate-800 tabular-nums matrix-print-sum-col">
                            {row.summary.s}
                          </td>
                          <td className="border border-slate-400 px-1.5 py-1 text-center font-mono text-slate-800 tabular-nums matrix-print-sum-col">
                            {row.summary.a}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>

                  <tfoot>
                    {(['H', 'I', 'S', 'A', 'TOTAL'] as const).map((metric, idx) => (
                      <tr key={metric}>
                        {idx === 0 && (
                          <td
                            colSpan={2}
                            rowSpan={5}
                            style={{
                              backgroundColor: matrixColors.tableHeader.bg,
                              color: matrixColors.tableHeader.text,
                            }}
                            className="border border-slate-400 font-bold text-xs print:text-[8px] text-center align-middle"
                          >
                            RINGKASAN
                          </td>
                        )}
                        <td
                          style={{
                            backgroundColor: matrixColors.tableHeader.bg,
                            color: matrixColors.tableHeader.text,
                          }}
                          className="border border-slate-400 font-mono font-bold text-center py-1 px-2 print:py-0.5 print:px-1"
                        >
                          {metric}
                        </td>
                        {matrixData.daySums.map((ds, dIdx) => {
                          const val =
                            metric === 'TOTAL'
                              ? ds.total
                              : ds[metric.toLowerCase() as 'h' | 'i' | 's' | 'a'];
                          return (
                            <td
                              key={days[dIdx]}
                              className={`border border-slate-400 text-center font-mono py-1 print:py-0.5 tabular-nums matrix-print-day-col ${
                                metric === 'TOTAL'
                                  ? 'bg-slate-100 font-bold text-slate-900'
                                  : 'bg-white text-slate-800'
                              }`}
                            >
                              {val}
                            </td>
                          );
                        })}
                        <td className="w-2.5 border-0 bg-white matrix-print-spacer-col" />
                        {idx === 4 ? (
                          <>
                            <td className="border border-slate-400 matrix-spacer-right bg-slate-100 font-mono font-bold text-center py-1 print:py-0.5 tabular-nums matrix-print-sum-col">
                              {matrixData.totals.h}
                            </td>
                            <td className="border border-slate-400 bg-slate-100 font-mono font-bold text-center py-1 print:py-0.5 tabular-nums matrix-print-sum-col">
                              {matrixData.totals.i}
                            </td>
                            <td className="border border-slate-400 bg-slate-100 font-mono font-bold text-center py-1 print:py-0.5 tabular-nums matrix-print-sum-col">
                              {matrixData.totals.s}
                            </td>
                            <td className="border border-slate-400 bg-slate-100 font-mono font-bold text-center py-1 print:py-0.5 tabular-nums matrix-print-sum-col">
                              {matrixData.totals.a}
                            </td>
                          </>
                        ) : (
                          <td colSpan={4} className="border-0 bg-white" />
                        )}
                      </tr>
                    ))}
                  </tfoot>
                </table>
                </div>

                <p className="mt-2.5 text-[11px] text-slate-500 no-print">
                  {isAttendanceAdmin ? (
                    <>
                      Tip: Ketuk tombol <strong>Input Absensi</strong>, <strong>Izin Terlambat</strong>, atau ketuk sel tanggal mana saja pada tabel untuk mencatat/mengubah kehadiran. Gunakan tab <strong>Log Absensi</strong> di atas untuk melihat rincian log jam masuk/pulang, alasan izin, dan lembur.
                    </>
                  ) : (
                    <>
                      Mode Biasa (Hanya Lihat): Tabel matriks hanya dapat dilihat, dicetak, atau diekspor ke Excel (.xlsx). Aktifkan <strong>Admin Absensi</strong> untuk mencatat atau mengubah kehadiran.
                    </>
                  )}
                </p>
              </div>
            </div>

            {/* Rekapan Uang Makan Karyawan Dalam 1 Bulan (Tampil di Matriks & Cetak A4) */}
            <div className="matrix-meal-recap-block mt-4 pt-3 border-t border-slate-200 print:border-t-0 print:pt-0 print:mt-2">
              <div
                style={{
                  backgroundColor: matrixColors.groupHeader.bg,
                  color: matrixColors.groupHeader.text,
                }}
                className="border border-b-0 border-slate-400 px-3 py-1.5 print:px-2 print:py-0.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 text-[11px] print:text-[8px] font-bold uppercase"
              >
                <span>
                  REKAPAN UANG MAKAN KARYAWAN DALAM 1 BULAN — {meta.monthName.toUpperCase()} {meta.year}
                  {deptFilter !== 'all' ? ` (DIVISI ${deptFilter.toUpperCase()})` : ''}
                </span>
                <span className="font-mono tabular-nums">
                  TARIF: Rp {mealAllowancePerDay.toLocaleString('id-ID')} / HARI HADIR (H)
                </span>
              </div>

              <div className="md:hidden px-3 py-1 bg-slate-50 border-x border-slate-400 flex items-center justify-between text-[10px] text-slate-600 no-print">
                <span>Nama karyawan &amp; header terkunci · Geser tabel ke samping →</span>
              </div>

              <div className="overflow-auto max-h-[65dvh] sm:max-h-[70vh] matrix-sticky-table-outer print:max-h-none print:border-0 print:overflow-visible">
                <table className="w-full text-[11px] matrix-meal-recap-table matrix-sticky-table print:border-collapse">
                  <thead>
                    <tr
                      style={{
                        backgroundColor: matrixColors.tableHeader.bg,
                        color: matrixColors.tableHeader.text,
                      }}
                    >
                      <th
                        style={{
                          backgroundColor: matrixColors.tableHeader.bg,
                          color: matrixColors.tableHeader.text,
                        }}
                        className="sticky top-0 z-20 print:static border border-slate-400 py-1.5 px-2 text-center font-bold w-9"
                      >
                        NO
                      </th>
                      <th
                        style={{
                          backgroundColor: matrixColors.tableHeader.bg,
                          color: matrixColors.tableHeader.text,
                        }}
                        className="sticky top-0 z-20 print:static border border-slate-400 py-1.5 px-2 text-center font-bold whitespace-nowrap"
                      >
                        ID
                      </th>
                      <th
                        style={{
                          backgroundColor: matrixColors.tableHeader.bg,
                          color: matrixColors.tableHeader.text,
                        }}
                        className="sticky top-0 left-0 z-30 print:static border border-slate-400 py-1.5 px-2.5 text-left font-bold whitespace-nowrap min-w-[132px] max-w-[164px] sm:max-w-none sm:min-w-[170px] shadow-[2px_0_6px_-2px_rgba(15,23,42,0.22)] print:shadow-none"
                      >
                        NAMA KARYAWAN
                      </th>
                      <th
                        style={{
                          backgroundColor: matrixColors.tableHeader.bg,
                          color: matrixColors.tableHeader.text,
                        }}
                        className="sticky top-0 z-20 print:static border border-slate-400 py-1.5 px-2.5 text-left font-bold whitespace-nowrap"
                      >
                        DIVISI / JABATAN
                      </th>
                      <th
                        style={{
                          backgroundColor: matrixColors.tableHeader.bg,
                          color: matrixColors.tableHeader.text,
                        }}
                        className="sticky top-0 z-20 print:static border border-slate-400 py-1.5 px-2 text-center font-bold whitespace-nowrap"
                      >
                        HARI HADIR (H)
                      </th>
                      <th
                        style={{
                          backgroundColor: matrixColors.tableHeader.bg,
                          color: matrixColors.tableHeader.text,
                        }}
                        className="sticky top-0 z-20 print:static border border-slate-400 py-1.5 px-2.5 text-right font-bold whitespace-nowrap"
                      >
                        UANG MAKAN / HARI
                      </th>
                      <th
                        style={{
                          backgroundColor: matrixColors.tableHeader.bg,
                          color: matrixColors.tableHeader.text,
                        }}
                        className="sticky top-0 z-20 print:static border border-slate-400 py-1.5 px-2.5 text-right font-bold whitespace-nowrap"
                      >
                        TOTAL UANG MAKAN (1 BULAN)
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {matrixData.rows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={7}
                          className="border border-slate-400 py-4 text-center text-xs text-slate-500"
                        >
                          Tidak ada data karyawan untuk rekapan uang makan.
                        </td>
                      </tr>
                    ) : (
                      matrixData.rows.map((row, idx) => {
                        const isTrainingEmp = Boolean(row.employee.isTraining);
                        const activeSp = empSpMap.get(row.employee.id);
                        const hasSpReduction = !isTrainingEmp && Boolean(activeSp);
                        const empMealRate = getEmployeeMealAllowanceRate(
                          row.employee,
                          mealAllowancePerDay,
                          { hasSp: hasSpReduction }
                        );
                        const empMealTotal = row.summary.h * empMealRate;
                        const rowBgClass = idx % 2 === 1 ? 'bg-slate-50' : 'bg-white';
                        return (
                          <tr
                            key={`meal-${row.employee.id}`}
                            className={rowBgClass}
                          >
                            <td className="border border-slate-400 py-1 px-2 text-center font-mono tabular-nums text-slate-700">
                              {idx + 1}
                            </td>
                            <td className="border border-slate-400 py-1 px-2 text-center font-mono whitespace-nowrap text-slate-800">
                              {row.employee.employeeCode}
                            </td>
                            <td
                              title={
                                isTrainingEmp
                                  ? `${row.employee.name} (Masa Training — belum mendapat uang makan)`
                                  : hasSpReduction && activeSp
                                    ? `${row.employee.name} (${activeSp.level} bulan ini — uang makan dipotong 50%)`
                                    : row.employee.name
                              }
                              className={`sticky left-0 z-10 print:static ${rowBgClass} border border-slate-400 py-1 px-2.5 font-semibold text-slate-900 whitespace-nowrap min-w-[132px] max-w-[164px] sm:max-w-none sm:min-w-[170px] truncate shadow-[2px_0_6px_-2px_rgba(15,23,42,0.12)] print:shadow-none`}
                            >
                              <span>{row.employee.name}</span>
                              {isTrainingEmp && (
                                <span className="ml-1.5 inline-block px-1.5 py-0.5 text-[9px] print:text-[6.5px] font-semibold bg-amber-100 text-amber-800 border border-amber-300 rounded align-middle">
                                  Training
                                </span>
                              )}
                              {hasSpReduction && activeSp && (
                                <span className="ml-1.5 inline-block px-1.5 py-0.5 text-[9px] print:text-[6.5px] font-semibold bg-rose-100 text-rose-800 border border-rose-300 rounded align-middle">
                                  {activeSp.level} -50%
                                </span>
                              )}
                            </td>
                            <td className="border border-slate-400 py-1 px-2.5 text-slate-700 whitespace-nowrap">
                              <span>
                                {row.employee.department} · {row.employee.position}
                              </span>
                              {isTrainingEmp && (
                                <span className="ml-1.5 text-[10px] print:text-[7px] font-semibold text-amber-700">
                                  · Masa Training
                                </span>
                              )}
                              {hasSpReduction && activeSp && (
                                <span className="ml-1.5 text-[10px] print:text-[7px] font-semibold text-rose-700">
                                  · Potongan {activeSp.level} (50%)
                                </span>
                              )}
                            </td>
                            <td className="border border-slate-400 py-1 px-2 text-center font-mono font-bold tabular-nums text-slate-900 whitespace-nowrap">
                              {row.summary.h} hari
                            </td>
                            <td
                              className={`border border-slate-400 py-1 px-2.5 text-right font-mono tabular-nums whitespace-nowrap ${
                                isTrainingEmp
                                  ? 'text-amber-700 font-semibold'
                                  : hasSpReduction
                                    ? 'text-rose-700 font-semibold'
                                    : 'text-slate-700'
                              }`}
                            >
                              {isTrainingEmp ? (
                                <span>
                                  Rp 0{' '}
                                  <span className="text-[9px] print:text-[6.5px] font-sans font-semibold text-amber-700">
                                    (Training)
                                  </span>
                                </span>
                              ) : hasSpReduction && activeSp ? (
                                <span>
                                  Rp {empMealRate.toLocaleString('id-ID')}{' '}
                                  <span className="text-[9px] print:text-[6.5px] font-sans font-semibold text-rose-700">
                                    ({activeSp.level} -50%)
                                  </span>
                                </span>
                              ) : (
                                `Rp ${empMealRate.toLocaleString('id-ID')}`
                              )}
                            </td>
                            <td
                              className={`border border-slate-400 py-1 px-2.5 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                                isTrainingEmp
                                  ? 'text-slate-500'
                                  : hasSpReduction
                                    ? 'text-rose-700'
                                    : 'text-emerald-800'
                              }`}
                            >
                              Rp {empMealTotal.toLocaleString('id-ID')}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                  {matrixData.rows.length > 0 && (
                    <tfoot>
                      <tr className="bg-slate-100 font-bold">
                        <td
                          colSpan={4}
                          style={{
                            backgroundColor: matrixColors.tableHeader.bg,
                            color: matrixColors.tableHeader.text,
                          }}
                          className="border border-slate-400 py-1.5 px-2.5 text-right uppercase"
                        >
                          TOTAL REKAPAN UANG MAKAN ({matrixData.rows.length} KARYAWAN)
                        </td>
                        <td className="border border-slate-400 py-1.5 px-2 text-center font-mono tabular-nums text-slate-900 whitespace-nowrap">
                          <div>{matrixData.totals.h} hari</div>
                          {trainingEmployeesInMatrix > 0 && (
                            <div className="text-[9px] print:text-[6.5px] font-sans font-medium text-amber-800">
                              {eligibleMealH} hr dpt makan
                            </div>
                          )}
                        </td>
                        <td className="border border-slate-400 py-1.5 px-2.5 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          Rp {mealAllowancePerDay.toLocaleString('id-ID')}
                        </td>
                        <td className="border border-slate-400 py-1.5 px-2.5 text-right font-mono tabular-nums text-emerald-900 bg-emerald-50 whitespace-nowrap">
                          Rp {grandMealAllowanceTotal.toLocaleString('id-ID')}
                        </td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </div>
            </div>
          </div>
        )}
      </div>
      </>
      ) : (
        /* Log Catatan Absensi View */
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Log Catatan Absensi Karyawan
              </h3>
              <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                {filteredLogRecords.length} catatan ditampilkan ·{' '}
                {logShowAllDates
                  ? `Bulan ${selectedMonth}`
                  : `Tanggal ${logSelectedDate}`}
              </p>
            </div>
            <span className="text-[11px] text-slate-500">
              Kelola jam masuk, pulang, izin datang terlambat, dan lembur dari satu halaman
            </span>
          </div>

          {loading ? (
            <div className="p-6 space-y-3">
              {[1, 2, 3, 4].map((row) => (
                <div key={row} className="h-10 bg-slate-100 rounded animate-pulse" />
              ))}
            </div>
          ) : filteredLogRecords.length === 0 ? (
            <div className="py-14 px-6 text-center">
              <p className="text-sm font-medium text-slate-900 mb-1">
                Belum ada log catatan absensi pada filter ini
              </p>
              <p className="text-xs text-slate-500 mb-5">
                {isAttendanceAdmin
                  ? 'Seluruh pencatatan absensi baru dilakukan melalui tabel Matriks Daftar Hadir.'
                  : 'Tidak ada catatan log absensi yang sesuai dengan filter bulan atau pencarian saat ini.'}
              </p>
              {isAttendanceAdmin && (
                <button
                  type="button"
                  onClick={() => setActiveSubTab('matriks')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer"
                >
                  <Table2 className="w-4 h-4" />
                  <span>Ke Matriks Daftar Hadir</span>
                </button>
              )}
            </div>
          ) : (
            <>
              {/* Mobile Card List for Attendance Log (< md) */}
              <div className="md:hidden divide-y divide-slate-200">
                {filteredLogRecords.map((rec) => {
                  const meta = ATTENDANCE_STATUS_META[rec.status];
                  const emp = employees.find((e) => e.id === rec.employeeId);
                  const recShift = emp
                    ? rec.shiftName
                      ? resolveAttendanceShift(emp, settings?.shifts, rec.shiftName)
                      : resolveEmployeeDefaultShiftForDate(emp, rec.date, settings?.shifts)
                    : null;
                  const lateMins =
                    recShift &&
                    rec.checkIn &&
                    (rec.status === 'hadir' ||
                      rec.status === 'terlambat' ||
                      rec.status === 'pulang_cepat')
                      ? calculateLatenessMinutes(rec.checkIn, recShift.shiftStart)
                      : 0;
                  const earlyMins =
                    recShift &&
                    rec.checkOut &&
                    (rec.status === 'hadir' ||
                      rec.status === 'terlambat' ||
                      rec.status === 'pulang_cepat')
                      ? calculateEarlyLeaveMinutes(
                          rec.checkOut,
                          recShift.shiftEnd,
                          recShift.shiftStart
                        )
                      : 0;
                  const canQuickArrive = rec.status === 'izin_terlambat' && !rec.checkIn;
                  const canQuickOut =
                    !rec.checkOut &&
                    Boolean(rec.checkIn) &&
                    (rec.status === 'hadir' ||
                      rec.status === 'terlambat' ||
                      rec.status === 'pulang_cepat' ||
                      rec.status === 'izin_terlambat');
                  const combinedNote = [
                    rec.status === 'sakit'
                      ? rec.sickNotePhoto
                        ? 'Sakit dengan surat sakit'
                        : 'Sakit tanpa surat sakit'
                      : '',
                    rec.lateReason ? `Alasan Telat: ${rec.lateReason}` : '',
                    rec.latePermitReason ? `Izin: ${rec.latePermitReason}` : '',
                    rec.latePermitApprovedBy ? `ACC: ${rec.latePermitApprovedBy}` : '',
                    rec.notes || '',
                  ]
                    .filter(Boolean)
                    .join(' · ');

                  return (
                    <div key={rec.id} className="p-4 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-semibold text-sm text-slate-900 truncate">
                            {rec.employeeName}
                          </div>
                          <div className="text-xs text-slate-500 font-mono truncate">
                            {rec.date}
                            {emp ? ` · ${emp.employeeCode} · ${emp.department}` : ''}
                          </div>
                        </div>
                        <span
                          className={`px-2 py-0.5 text-[11px] font-semibold border rounded-md whitespace-nowrap shrink-0 ${meta.bgClass} ${meta.colorClass} ${meta.borderClass}`}
                        >
                          {meta.label}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-700 font-mono tabular-nums">
                        {recShift && isEmployeeShiftAssigned(recShift.shiftName) && (
                          <span className="px-2 py-0.5 bg-slate-100 border border-slate-200 rounded font-sans text-[11px] font-semibold text-slate-800">
                            {recShift.shiftName}
                            {recShift.shiftStart && recShift.shiftEnd
                              ? ` (${recShift.shiftStart}–${recShift.shiftEnd})`
                              : ''}
                          </span>
                        )}
                        {rec.checkIn && (
                          <span>
                            Masuk: <strong>{rec.checkIn}</strong>
                          </span>
                        )}
                        {rec.checkOut && (
                          <span>
                            Pulang: <strong>{rec.checkOut}</strong>
                          </span>
                        )}
                        {lateMins > 0 && (
                          <span className="text-amber-700 font-semibold">+{lateMins} mnt telat</span>
                        )}
                        {earlyMins > 0 && (
                          <span className="text-orange-700 font-semibold">-{earlyMins} mnt plg cepat</span>
                        )}
                        {rec.overtimeHours > 0 && (
                          <span className="text-blue-700 font-semibold">
                            Lembur {rec.overtimeHours.toFixed(1)}j
                          </span>
                        )}
                      </div>

                      {(combinedNote || rec.lateProofPhoto || rec.sickNotePhoto) && (
                        <div className="flex items-center justify-between gap-2.5 text-xs text-slate-600 bg-slate-50 border border-slate-200/70 rounded-lg px-2.5 py-1.5">
                          <span className="min-w-0 flex-1 break-words">
                            {combinedNote || 'Lampiran absensi tersedia'}
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {rec.lateProofPhoto && (
                              <button
                                type="button"
                                onClick={() =>
                                  setPhotoPreviewModal({
                                    title: `Foto Bukti Terlambat · ${rec.employeeName}`,
                                    subtitle: `${rec.date} · Masuk ${rec.checkIn || '—'}`,
                                    reason: rec.lateReason || rec.notes,
                                    photoUrl: rec.lateProofPhoto!,
                                  })
                                }
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-md hover:bg-amber-100 shrink-0 cursor-pointer"
                              >
                                <Camera className="w-3.5 h-3.5" />
                                <span>Foto Bukti</span>
                              </button>
                            )}
                            {rec.sickNotePhoto && (
                              <button
                                type="button"
                                onClick={() =>
                                  setPhotoPreviewModal({
                                    title: `Surat Sakit · ${rec.employeeName}`,
                                    subtitle: `${rec.date} · Sakit dengan surat sakit`,
                                    reason: rec.notes || 'Sakit dengan surat sakit',
                                    photoUrl: rec.sickNotePhoto!,
                                  })
                                }
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold text-sky-800 bg-sky-50 border border-sky-200 rounded-md hover:bg-sky-100 shrink-0 cursor-pointer"
                              >
                                <FileText className="w-3.5 h-3.5" />
                                <span>Surat Sakit</span>
                              </button>
                            )}
                          </div>
                        </div>
                      )}

                      {isAttendanceAdmin && (
                        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                          {canQuickArrive && (
                            <button
                              type="button"
                              disabled={logBusyId === rec.id}
                              onClick={() => handleQuickArriveLog(rec)}
                              className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 rounded-lg hover:bg-teal-100 cursor-pointer"
                            >
                              <LogIn className="w-3.5 h-3.5" />
                              <span>Catat Tiba</span>
                            </button>
                          )}
                          {canQuickOut && (
                            <button
                              type="button"
                              disabled={logBusyId === rec.id}
                              onClick={() => handleQuickCheckOutLog(rec)}
                              className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer"
                            >
                              <LogOut className="w-3.5 h-3.5" />
                              <span>Pulang</span>
                            </button>
                          )}
                          {emp && (
                            <button
                              type="button"
                              onClick={() => openCellEditor(emp, rec.date, rec)}
                              className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              <span>Ubah</span>
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={logBusyId === rec.id}
                            onClick={() => handleDeleteLog(rec.id)}
                            aria-label={`Hapus absensi ${rec.employeeName}`}
                            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center px-2.5 py-1.5 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Desktop Table for Attendance Log (>= md) */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-500">
                      <th className="py-3 px-4">Tanggal</th>
                      <th className="py-3 px-4">Karyawan</th>
                      <th className="py-3 px-4">Shift</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Masuk</th>
                      <th className="py-3 px-4 text-right">Keluar</th>
                      <th className="py-3 px-4 text-right">Ketepatan</th>
                      <th className="py-3 px-4 text-right">Durasi</th>
                      <th className="py-3 px-4 text-right">Lembur</th>
                      <th className="py-3 px-4">Catatan &amp; Izin</th>
                      {isAttendanceAdmin && <th className="py-3 px-4 text-right">Aksi</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {filteredLogRecords.map((rec) => {
                      const meta = ATTENDANCE_STATUS_META[rec.status];
                      const emp = employees.find((e) => e.id === rec.employeeId);
                      const recShift = emp
                        ? rec.shiftName
                          ? resolveAttendanceShift(emp, settings?.shifts, rec.shiftName)
                          : resolveEmployeeDefaultShiftForDate(emp, rec.date, settings?.shifts)
                        : null;
                      const offOnDate = emp ? isEmployeeOffDay(emp, rec.date).isOff : false;
                      const lateMins =
                        recShift &&
                        rec.checkIn &&
                        (rec.status === 'hadir' ||
                          rec.status === 'terlambat' ||
                          rec.status === 'pulang_cepat')
                          ? calculateLatenessMinutes(rec.checkIn, recShift.shiftStart)
                          : 0;
                      const earlyMins =
                        recShift &&
                        rec.checkOut &&
                        (rec.status === 'hadir' ||
                          rec.status === 'terlambat' ||
                          rec.status === 'pulang_cepat')
                          ? calculateEarlyLeaveMinutes(
                              rec.checkOut,
                              recShift.shiftEnd,
                              recShift.shiftStart
                            )
                          : 0;
                      const permitTimeRef = rec.checkIn || rec.latePermitEstimatedArrival || '';
                      const permitMins =
                        recShift && permitTimeRef && rec.status === 'izin_terlambat'
                          ? calculateLatenessMinutes(permitTimeRef, recShift.shiftStart)
                          : 0;
                      const canQuickArrive = rec.status === 'izin_terlambat' && !rec.checkIn;
                      const canQuickOut =
                        !rec.checkOut &&
                        Boolean(rec.checkIn) &&
                        (rec.status === 'hadir' ||
                          rec.status === 'terlambat' ||
                          rec.status === 'pulang_cepat' ||
                          rec.status === 'izin_terlambat');

                      const combinedNote = [
                        rec.status === 'sakit'
                          ? rec.sickNotePhoto
                            ? 'Sakit dengan surat sakit'
                            : 'Sakit tanpa surat sakit'
                          : '',
                        rec.lateReason ? `Alasan Telat: ${rec.lateReason}` : '',
                        rec.latePermitReason ? `Izin: ${rec.latePermitReason}` : '',
                        rec.latePermitApprovedBy ? `ACC: ${rec.latePermitApprovedBy}` : '',
                        rec.notes || '',
                      ]
                        .filter(Boolean)
                        .join(' · ');

                      return (
                        <tr key={rec.id} className="hover:bg-slate-50/70">
                          <td className="py-3 px-4 font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                            {rec.date}
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-medium text-slate-900">{rec.employeeName}</div>
                            {emp && (
                              <div className="text-xs text-slate-500">
                                {emp.employeeCode} · {emp.department}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            {recShift && isEmployeeShiftAssigned(recShift.shiftName) ? (
                              <div>
                                <span className="inline-block px-2 py-0.5 text-[11px] font-semibold bg-slate-100 text-slate-800 border border-slate-200 rounded">
                                  {recShift.shiftName}
                                </span>
                                {recShift.shiftStart && recShift.shiftEnd && (
                                  <div className="text-[11px] font-mono text-slate-500 mt-0.5 tabular-nums">
                                    {recShift.shiftStart}–{recShift.shiftEnd}
                                  </div>
                                )}
                              </div>
                            ) : (
                              <span className="text-xs text-slate-400">—</span>
                            )}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <span
                              className={`inline-block px-2 py-0.5 text-xs font-medium border rounded-md ${meta.bgClass} ${meta.colorClass} ${meta.borderClass}`}
                            >
                              {meta.label}
                            </span>
                            {offOnDate && rec.status !== 'libur' && (
                              <span className="ml-2 text-xs text-amber-700">(Hari libur)</span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right font-mono text-xs text-slate-800 tabular-nums whitespace-nowrap">
                            {rec.checkIn ? (
                              rec.checkIn
                            ) : rec.status === 'izin_terlambat' && rec.latePermitEstimatedArrival ? (
                              <span
                                className="text-teal-700 font-medium"
                                title="Perkiraan jam tiba (belum check-in aktual)"
                              >
                                Est. {rec.latePermitEstimatedArrival}
                              </span>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="py-3 px-4 text-right font-mono text-xs text-slate-800 tabular-nums whitespace-nowrap">
                            {rec.checkOut || '—'}
                          </td>
                          <td className="py-3 px-4 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                            {rec.status === 'izin_terlambat' ? (
                              <span className="text-teal-700 font-medium">
                                {permitMins > 0 ? `Izin (+${permitMins} mnt)` : 'Izin Resmi'}
                              </span>
                            ) : rec.status === 'hadir' ||
                              rec.status === 'terlambat' ||
                              rec.status === 'pulang_cepat' ? (
                              lateMins > 0 || earlyMins > 0 ? (
                                <div className="inline-flex flex-col items-end gap-0.5">
                                  {lateMins > 0 && (
                                    <span className="text-amber-700 font-medium">
                                      +{lateMins} mnt telat
                                    </span>
                                  )}
                                  {earlyMins > 0 && (
                                    <span className="text-orange-700 font-medium">
                                      -{earlyMins} mnt plg cepat
                                    </span>
                                  )}
                                </div>
                              ) : (
                                <span className="text-emerald-700">Tepat</span>
                              )
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                            {calculateWorkDurationLabel(rec.checkIn, rec.checkOut)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                            {rec.overtimeHours > 0 ? (
                              <span className="font-semibold text-blue-700">
                                {rec.overtimeHours.toFixed(1)} j
                              </span>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="py-3 px-4 max-w-xs">
                            <div className="flex items-center gap-2">
                              {combinedNote ? (
                                <div className="text-xs text-slate-700 truncate flex-1" title={combinedNote}>
                                  {combinedNote}
                                </div>
                              ) : !rec.lateProofPhoto && !rec.sickNotePhoto ? (
                                <span className="text-xs text-slate-400">—</span>
                              ) : null}
                              {rec.lateProofPhoto && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPhotoPreviewModal({
                                      title: `Foto Bukti Terlambat · ${rec.employeeName}`,
                                      subtitle: `${rec.date} · Masuk ${rec.checkIn || '—'}`,
                                      reason: rec.lateReason || rec.notes,
                                      photoUrl: rec.lateProofPhoto!,
                                    })
                                  }
                                  title="Lihat foto bukti keterlambatan"
                                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded hover:bg-amber-100 shrink-0 cursor-pointer"
                                >
                                  <Camera className="w-3 h-3" />
                                  <span>Foto</span>
                                </button>
                              )}
                              {rec.sickNotePhoto && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPhotoPreviewModal({
                                      title: `Surat Sakit · ${rec.employeeName}`,
                                      subtitle: `${rec.date} · Sakit dengan surat sakit`,
                                      reason: rec.notes || 'Sakit dengan surat sakit',
                                      photoUrl: rec.sickNotePhoto!,
                                    })
                                  }
                                  title="Lihat foto surat sakit"
                                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-sky-800 bg-sky-50 border border-sky-200 rounded hover:bg-sky-100 shrink-0 cursor-pointer"
                                >
                                  <FileText className="w-3 h-3" />
                                  <span>Surat Sakit</span>
                                </button>
                              )}
                            </div>
                          </td>
                          {isAttendanceAdmin && (
                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                {canQuickArrive && (
                                  <button
                                    type="button"
                                    disabled={logBusyId === rec.id}
                                    onClick={() => handleQuickArriveLog(rec)}
                                    title="Catat jam tiba aktual sekarang"
                                    className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded-md hover:bg-teal-100 transition-colors cursor-pointer mr-1"
                                  >
                                    <LogIn className="w-3 h-3" />
                                    <span>Catat Tiba</span>
                                  </button>
                                )}
                                {canQuickOut && (
                                  <button
                                    type="button"
                                    disabled={logBusyId === rec.id}
                                    onClick={() => handleQuickCheckOutLog(rec)}
                                    title="Catat jam pulang sekarang"
                                    className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-800 bg-slate-100 rounded-md hover:bg-slate-200 transition-colors cursor-pointer mr-1"
                                  >
                                    <LogOut className="w-3 h-3" />
                                    <span>Pulang</span>
                                  </button>
                                )}
                                {emp && (
                                  <button
                                    type="button"
                                    onClick={() => openCellEditor(emp, rec.date, rec)}
                                    aria-label={`Ubah absensi ${rec.employeeName}`}
                                    className="p-1.5 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded-md transition-colors cursor-pointer"
                                  >
                                    <Pencil className="w-4 h-4" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  disabled={logBusyId === rec.id}
                                  onClick={() => handleDeleteLog(rec.id)}
                                  aria-label={`Hapus absensi ${rec.employeeName}`}
                                  className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded-md transition-colors cursor-pointer"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            </td>
                          )}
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

      {/* Modal Input Absensi / Edit Kehadiran Sel (Terpadu & Tercatat di Log Catatan Absensi) */}
      {inputModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/50 backdrop-blur-xs no-print">
          <div className="bg-white border border-slate-200 rounded-t-3xl sm:rounded-2xl w-full sm:max-w-lg p-5 sm:p-6 max-h-[92dvh] overflow-y-auto shadow-2xl pb-safe">
            <div className="sm:hidden pb-3 flex justify-center">
              <div className="w-10 h-1 bg-slate-300 rounded-full" />
            </div>
            <div className="flex items-center justify-between pb-4 border-b border-slate-100">
              <div>
                <h3 className="font-display text-base sm:text-lg font-semibold text-slate-900">
                  {inputModalTitle}
                </h3>
                {selectedInputEmployee && (
                  <p className="text-xs text-slate-500 mt-0.5">
                    <span className="font-mono font-semibold">{selectedInputEmployee.employeeCode}</span>{' '}
                    · {selectedInputEmployee.name} ·{' '}
                    <span className="font-mono">{inputDate}</span>
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setInputModalOpen(false)}
                aria-label="Tutup modal"
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-md cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveToolbarInput} className="mt-4 space-y-4">
              {inputError && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
                  {inputError}
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Cari &amp; Pilih Karyawan
                </label>
                <div className="space-y-2">
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={inputEmpQuery}
                      onChange={(e) => setInputEmpQuery(e.target.value)}
                      placeholder="Cari nama, kode (KRY-...), atau divisi..."
                      className="w-full pl-9 pr-8 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                    />
                    {inputEmpQuery && (
                      <button
                        type="button"
                        onClick={() => setInputEmpQuery('')}
                        aria-label="Hapus pencarian"
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <div className="border border-slate-200 rounded-lg max-h-36 overflow-y-auto divide-y divide-slate-100 bg-white">
                    {modalFilteredEmployees.length === 0 ? (
                      <div className="px-3 py-3 text-xs text-slate-500 text-center">
                        Tidak ada karyawan yang cocok dengan &ldquo;{inputEmpQuery}&rdquo;.
                      </div>
                    ) : (
                      modalFilteredEmployees.map((emp) => {
                        const isSelected = emp.id === inputEmpId;
                        const empShiftDisp = formatEmployeeShiftForDisplay(
                          emp,
                          inputDate || getTodayDateStr(),
                          settings?.shifts
                        );
                        return (
                          <button
                            key={emp.id}
                            type="button"
                            onClick={() => {
                              setInputEmpId(emp.id);
                              syncInputFieldsForEmployeeAndDate(emp, inputDate);
                            }}
                            className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer ${
                              isSelected
                                ? 'bg-blue-50 text-blue-900'
                                : 'hover:bg-slate-50 text-slate-800'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="font-semibold truncate">
                                {emp.name}{' '}
                                <span className="font-mono font-normal text-slate-500">
                                  ({emp.employeeCode})
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-500 truncate">
                                {emp.department} ·{' '}
                                {empShiftDisp.hasSchedule
                                  ? `${empShiftDisp.shiftName} ${empShiftDisp.shiftStart}–${empShiftDisp.shiftEnd}`
                                  : empShiftDisp.shortLabel}{' '}
                                · Libur: {formatOffDaysSummary(emp.offDays)}
                              </div>
                            </div>
                            {isSelected && (
                              <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-blue-700 text-white rounded shrink-0">
                                Dipilih
                              </span>
                            )}
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Tanggal
                  </label>
                  <input
                    type="date"
                    value={inputDate}
                    onChange={(e) => {
                      const nextDate = e.target.value;
                      setInputDate(nextDate);
                      if (selectedInputEmployee) {
                        syncInputFieldsForEmployeeAndDate(selectedInputEmployee, nextDate);
                      }
                    }}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Shift Kerja
                  </label>
                  <select
                    value={inputShiftName}
                    onChange={(e) => handleChangeInputShift(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  >
                    <option value="">-- Pilih Shift (Belum Dijadwalkan) --</option>
                    {inputShiftSelectOptions.map((sh) => (
                      <option key={sh.name} value={sh.name}>
                        {sh.name}
                        {sh.startTime && sh.endTime ? ` (${sh.startTime}–${sh.endTime})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {scheduledDayShiftsForInput.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                  <span className="font-medium text-slate-700">
                    Jadwal {getDayNameIndonesian(inputDate)}:
                  </span>
                  {scheduledDayShiftsForInput.map((shName) => {
                    const isActive =
                      inputShiftName.toLowerCase() === shName.toLowerCase();
                    return (
                      <button
                        key={shName}
                        type="button"
                        onClick={() => handleChangeInputShift(shName)}
                        className={`px-2 py-0.5 rounded border font-semibold transition-colors cursor-pointer ${
                          isActive
                            ? 'bg-blue-700 text-white border-blue-700'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-blue-50'
                        }`}
                      >
                        {shName}
                      </button>
                    );
                  })}
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Status Kehadiran
                </label>
                <select
                  value={inputStatus}
                  onChange={(e) => {
                    const nextSt = e.target.value as AttendanceStatus;
                    setInputStatus(nextSt);
                    const refStart = activeInputShiftInfo?.shiftStart || '08:00';
                    const refEnd = activeInputShiftInfo?.shiftEnd || '17:00';
                    if (nextSt === 'izin_terlambat') {
                      if (!existingRecordForInput) setInputCheckIn('');
                      setInputLatePermitEstArrival(addMinutesToTime(refStart, 60));
                      if (!inputCheckOut) setInputCheckOut(refEnd);
                    } else if (nextSt === 'pulang_cepat') {
                      if (!inputCheckIn) setInputCheckIn(refStart);
                      if (
                        !inputCheckOut ||
                        !evaluateEarlyLeave(inputCheckOut, refEnd, refStart).isEarlyLeave
                      ) {
                        setInputCheckOut(addMinutesToTime(refEnd, -60));
                      }
                    } else if (
                      (nextSt === 'hadir' || nextSt === 'terlambat') &&
                      !inputCheckIn
                    ) {
                      setInputCheckIn(refStart);
                      if (!inputCheckOut) setInputCheckOut(refEnd);
                    }
                  }}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                >
                  {STATUS_OPTIONS.map((st) => (
                    <option key={st} value={st}>
                      {ATTENDANCE_STATUS_META[st].label} (Kode matriks:{' '}
                      {statusToMatrixCode(st) || 'L'})
                    </option>
                  ))}
                </select>
              </div>

              {selectedInputEmployee &&
                isEmployeeOffDay(selectedInputEmployee, inputDate).isOff && (
                  <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-lg flex items-center gap-2 text-xs text-amber-800">
                    <CalendarOff className="w-4 h-4 shrink-0" />
                    <span>
                      Tanggal {inputDate} adalah hari libur terjadwal bagi{' '}
                      <strong>{selectedInputEmployee.name}</strong>.
                    </span>
                  </div>
                )}

              {existingRecordForInput && (
                <div className="p-2.5 bg-blue-50 border border-blue-200 rounded-lg text-xs text-blue-800">
                  Catatan pada tanggal ini sudah ada — menyimpan akan memperbarui data yang sudah tercatat.
                </div>
              )}

              {inputStatus === 'izin_terlambat' && (
                <div className="p-3.5 bg-teal-50/70 border border-teal-200 rounded-xl space-y-2.5">
                  <div className="flex items-center justify-between gap-2 text-xs font-bold text-teal-900">
                    <span className="inline-flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4 text-teal-700" />
                      <span>Detail Izin Datang Terlambat</span>
                    </span>
                    <span className="text-[11px] font-semibold bg-white border border-teal-200 px-2 py-0.5 rounded">
                      Bebas Denda
                    </span>
                  </div>
                  <input
                    type="text"
                    maxLength={180}
                    value={inputLatePermitReason}
                    onChange={(e) => setInputLatePermitReason(e.target.value)}
                    placeholder="Alasan izin datang terlambat (wajib)..."
                    className="w-full px-3 py-2 text-xs bg-white border border-teal-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                  />
                  <div className="flex flex-wrap gap-1">
                    {LATE_PERMIT_REASON_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setInputLatePermitReason(preset)}
                        className={`px-2 py-0.5 text-[11px] rounded border cursor-pointer ${
                          inputLatePermitReason === preset
                            ? 'bg-teal-700 text-white border-teal-700'
                            : 'bg-white text-teal-800 border-teal-200 hover:bg-teal-100'
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-medium text-teal-950 mb-1">
                        Perkiraan Tiba
                      </label>
                      <input
                        type="time"
                        value={inputLatePermitEstArrival}
                        onChange={(e) => setInputLatePermitEstArrival(e.target.value)}
                        className="w-full px-2.5 py-2 sm:py-1.5 text-xs font-mono bg-white border border-teal-200 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-teal-950 mb-1">
                        Disetujui Oleh
                      </label>
                      <input
                        type="text"
                        maxLength={80}
                        value={inputLatePermitApprovedBy}
                        onChange={(e) => setInputLatePermitApprovedBy(e.target.value)}
                        placeholder="Admin HR"
                        className="w-full px-2.5 py-2 sm:py-1.5 text-xs bg-white border border-teal-200 rounded-lg"
                      />
                    </div>
                  </div>
                </div>
              )}

              {inputNeedsTimeFields && (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1.5">
                        {inputStatus === 'izin_terlambat' ? 'Masuk Aktual' : 'Jam Masuk'}
                      </label>
                      <input
                        type="time"
                        value={inputCheckIn}
                        onChange={(e) => {
                          const nextCheckIn = e.target.value;
                          setInputCheckIn(nextCheckIn);
                          if (
                            activeInputShiftInfo &&
                            (inputStatus === 'hadir' || inputStatus === 'terlambat')
                          ) {
                            const evalRes = evaluateLateness(
                              nextCheckIn,
                              activeInputShiftInfo.shiftStart,
                              activeInputShiftInfo.lateToleranceMinutes
                            );
                            setInputStatus(evalRes.isLate ? 'terlambat' : 'hadir');
                          }
                        }}
                        className="w-full px-2.5 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1.5">
                        Jam Keluar
                      </label>
                      <input
                        type="time"
                        value={inputCheckOut}
                        onChange={(e) => {
                          const nextCheckOut = e.target.value;
                          setInputCheckOut(nextCheckOut);
                          if (
                            activeInputShiftInfo &&
                            activeInputShiftInfo.shiftEnd &&
                            /^\d{2}:\d{2}$/.test(nextCheckOut) &&
                            inputStatus === 'hadir'
                          ) {
                            const earlyEval = evaluateEarlyLeave(
                              nextCheckOut,
                              activeInputShiftInfo.shiftEnd,
                              activeInputShiftInfo.shiftStart
                            );
                            if (earlyEval.isEarlyLeave) {
                              setInputStatus('pulang_cepat');
                            }
                          }
                        }}
                        className="w-full px-2.5 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1.5">
                        Lembur (Jam)
                      </label>
                      <input
                        type="number"
                        min="0"
                        max="16"
                        step="0.5"
                        value={inputOvertimeHours}
                        onChange={(e) => setInputOvertimeHours(e.target.value)}
                        className="w-full px-2.5 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                      />
                    </div>
                  </div>

                  {inputStatus !== 'izin_terlambat' &&
                    activeInputShiftInfo &&
                    activeInputShiftInfo.shiftStart &&
                    (inputCheckIn || inputCheckOut) &&
                    (() => {
                      const evalLate = inputCheckIn
                        ? evaluateLateness(
                            inputCheckIn,
                            activeInputShiftInfo.shiftStart,
                            activeInputShiftInfo.lateToleranceMinutes
                          )
                        : { rawLateMinutes: 0, isLate: false };
                      const evalEarly =
                        inputCheckOut && activeInputShiftInfo.shiftEnd
                          ? evaluateEarlyLeave(
                              inputCheckOut,
                              activeInputShiftInfo.shiftEnd,
                              activeInputShiftInfo.shiftStart
                            )
                          : { rawEarlyMinutes: 0, isEarlyLeave: false };
                      const hasShortage = evalLate.isLate || evalEarly.isEarlyLeave;
                      const summaryParts: string[] = [];
                      if (evalLate.isLate) {
                        summaryParts.push(`Terlambat +${evalLate.rawLateMinutes} mnt`);
                      } else if (evalLate.rawLateMinutes > 0) {
                        summaryParts.push(`Masuk dalam toleransi (+${evalLate.rawLateMinutes} mnt)`);
                      }
                      if (evalEarly.isEarlyLeave) {
                        summaryParts.push(`Pulang Cepat -${evalEarly.rawEarlyMinutes} mnt`);
                      }
                      if (summaryParts.length === 0) {
                        summaryParts.push('Tepat Waktu');
                      }
                      return (
                        <div
                          className={`px-3 py-2 rounded-lg border text-xs flex flex-wrap items-center justify-between gap-2 ${
                            evalEarly.isEarlyLeave && !evalLate.isLate
                              ? 'bg-orange-50 border-orange-200 text-orange-900'
                              : hasShortage
                              ? 'bg-amber-50 border-amber-200 text-amber-900'
                              : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                          }`}
                        >
                          <span>
                            {activeInputShiftInfo.shiftName}{' '}
                            <span className="font-mono font-semibold">
                              {activeInputShiftInfo.shiftStart}–{activeInputShiftInfo.shiftEnd}
                            </span>
                            {activeInputShiftInfo.lateToleranceMinutes > 0
                              ? ` (toleransi ${activeInputShiftInfo.lateToleranceMinutes} mnt)`
                              : ''}
                          </span>
                          <span className="font-mono font-semibold tabular-nums">
                            {summaryParts.join(' · ')}
                          </span>
                        </div>
                      );
                    })()}
                </div>
              )}

              {(inputStatus === 'terlambat' ||
                (inputStatus === 'pulang_cepat' &&
                  (Boolean(inputLateReason.trim()) ||
                    Boolean(inputLateProofPhoto) ||
                    (Boolean(activeInputShiftInfo?.shiftStart && inputCheckIn) &&
                      evaluateLateness(
                        inputCheckIn,
                        activeInputShiftInfo!.shiftStart,
                        activeInputShiftInfo!.lateToleranceMinutes
                      ).isLate)))) && (
                <div className="p-3.5 bg-amber-50/80 border border-amber-200 rounded-xl space-y-2.5">
                  <div className="flex items-center justify-between gap-2 text-xs font-bold text-amber-950">
                    <span className="inline-flex items-center gap-1.5">
                      <Camera className="w-4 h-4 text-amber-700" />
                      <span>Alasan &amp; Foto Bukti Keterlambatan</span>
                    </span>
                    <span className="text-[11px] font-semibold bg-white border border-amber-200 px-2 py-0.5 rounded text-amber-800">
                      Opsional
                    </span>
                  </div>
                  <input
                    type="text"
                    maxLength={300}
                    value={inputLateReason}
                    onChange={(e) => setInputLateReason(e.target.value)}
                    placeholder="Tulis alasan keterlambatan (contoh: macet di tol, kendaraan bermasalah)..."
                    className="w-full px-3 py-2 text-xs bg-white border border-amber-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-600/20 focus:border-amber-600"
                  />
                  <div className="flex flex-wrap gap-1">
                    {LATE_REASON_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setInputLateReason(preset)}
                        className={`px-2 py-0.5 text-[11px] rounded border cursor-pointer ${
                          inputLateReason === preset
                            ? 'bg-amber-700 text-white border-amber-700'
                            : 'bg-white text-amber-900 border-amber-200 hover:bg-amber-100'
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-amber-950 bg-white border border-amber-300 rounded-lg hover:bg-amber-100/70 cursor-pointer">
                        <Upload className="w-3.5 h-3.5 text-amber-700" />
                        <span>
                          {inputPhotoBusy
                            ? 'Mengompresi foto...'
                            : inputLateProofPhoto
                            ? 'Ganti Foto Bukti'
                            : 'Unggah Foto Bukti'}
                        </span>
                        <input
                          type="file"
                          accept="image/*"
                          disabled={inputPhotoBusy}
                          onChange={handleLateProofFileChange}
                          className="sr-only"
                        />
                      </label>
                      {inputLateProofPhoto && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              setPhotoPreviewModal({
                                title: `Preview Foto Bukti · ${selectedInputEmployee?.name || 'Karyawan'}`,
                                subtitle: `${inputDate} · Masuk ${inputCheckIn || '—'}`,
                                reason: inputLateReason.trim() || inputNotes.trim(),
                                photoUrl: inputLateProofPhoto,
                              })
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium text-blue-700 bg-white border border-blue-200 rounded-lg hover:bg-blue-50 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>Perbesar</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setInputLateProofPhoto('');
                              setInputPhotoError(null);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium text-red-700 bg-white border border-red-200 rounded-lg hover:bg-red-50 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Hapus Foto</span>
                          </button>
                        </>
                      )}
                    </div>
                    {inputPhotoError && (
                      <p className="text-[11px] font-medium text-red-700 bg-red-50 border border-red-200 rounded px-2.5 py-1.5">
                        {inputPhotoError}
                      </p>
                    )}
                    {inputLateProofPhoto && (
                      <div className="flex items-center gap-3 p-2 bg-white border border-amber-200 rounded-lg">
                        <img
                          src={inputLateProofPhoto}
                          alt="Foto bukti keterlambatan"
                          referrerPolicy="no-referrer"
                          className="w-16 h-16 object-cover rounded border border-slate-200 shrink-0"
                        />
                        <div className="min-w-0 text-[11px] text-slate-600">
                          <div className="font-semibold text-slate-800">
                            Foto bukti siap disimpan
                          </div>
                          <div>
                            Otomatis dikompresi agar ringan &amp; tersinkron ke Log serta Rekap Keterlambatan.
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {inputStatus === 'sakit' && (
                <div className="p-3.5 bg-sky-50/80 border border-sky-200 rounded-xl space-y-2.5">
                  <div className="flex items-center justify-between gap-2 text-xs font-bold text-sky-950">
                    <span className="inline-flex items-center gap-1.5">
                      <FileText className="w-4 h-4 text-sky-700" />
                      <span>Upload Foto Surat Sakit / Surat Dokter</span>
                    </span>
                    <span className="text-[11px] font-semibold bg-white border border-sky-200 px-2 py-0.5 rounded text-sky-800">
                      Opsional
                    </span>
                  </div>

                  <div
                    className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold ${
                      sanitizeProofPhotoDataUrl(inputSickNotePhoto)
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : 'bg-amber-50 border-amber-200 text-amber-800'
                    }`}
                  >
                    <span>Keterangan di Rekapan Kehadiran:</span>
                    <span>
                      {sanitizeProofPhotoDataUrl(inputSickNotePhoto)
                        ? 'Sakit dengan surat sakit'
                        : 'Sakit tanpa surat sakit'}
                    </span>
                  </div>

                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-sky-950 bg-white border border-sky-300 rounded-lg hover:bg-sky-100/70 cursor-pointer">
                        <Upload className="w-3.5 h-3.5 text-sky-700" />
                        <span>
                          {inputSickPhotoBusy
                            ? 'Mengompresi foto...'
                            : inputSickNotePhoto
                            ? 'Ganti Foto Surat Sakit'
                            : 'Unggah Foto Surat Sakit'}
                        </span>
                        <input
                          type="file"
                          accept="image/*"
                          disabled={inputSickPhotoBusy}
                          onChange={handleSickNoteFileChange}
                          className="sr-only"
                        />
                      </label>
                      {inputSickNotePhoto && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              setPhotoPreviewModal({
                                title: `Surat Sakit · ${selectedInputEmployee?.name || 'Karyawan'}`,
                                subtitle: `${inputDate} · Sakit dengan surat sakit`,
                                reason: inputNotes.trim() || 'Sakit dengan surat sakit',
                                photoUrl: inputSickNotePhoto,
                              })
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium text-blue-700 bg-white border border-blue-200 rounded-lg hover:bg-blue-50 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>Perbesar</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setInputSickNotePhoto('');
                              setInputSickPhotoError(null);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium text-red-700 bg-white border border-red-200 rounded-lg hover:bg-red-50 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Hapus Foto</span>
                          </button>
                        </>
                      )}
                    </div>
                    {inputSickPhotoError && (
                      <p className="text-[11px] font-medium text-red-700 bg-red-50 border border-red-200 rounded px-2.5 py-1.5">
                        {inputSickPhotoError}
                      </p>
                    )}
                    {inputSickNotePhoto && (
                      <div className="flex items-center gap-3 p-2 bg-white border border-sky-200 rounded-lg">
                        <img
                          src={inputSickNotePhoto}
                          alt="Foto surat sakit"
                          referrerPolicy="no-referrer"
                          className="w-16 h-16 object-cover rounded border border-slate-200 shrink-0"
                        />
                        <div className="min-w-0 text-[11px] text-slate-600">
                          <div className="font-semibold text-slate-800">
                            Foto surat sakit siap disimpan
                          </div>
                          <div>
                            Otomatis dikompresi &amp; tercatat sebagai <strong>Sakit dengan surat sakit</strong> di Log dan Rekapan Kehadiran.
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Catatan
                </label>
                <input
                  type="text"
                  maxLength={200}
                  value={inputNotes}
                  onChange={(e) => setInputNotes(e.target.value)}
                  placeholder="Keterangan singkat..."
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>

              <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2.5 pt-3 border-t border-slate-100">
                {existingRecordForInput ? (
                  <button
                    type="button"
                    disabled={inputSaving}
                    onClick={handleDeleteFromInputModal}
                    className="w-full sm:w-auto min-h-[42px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-red-700 bg-red-50 rounded-xl sm:rounded-lg hover:bg-red-100 disabled:opacity-50 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Hapus Catatan</span>
                  </button>
                ) : (
                  <span className="hidden sm:inline" />
                )}

                <div className="flex flex-col-reverse sm:flex-row items-center gap-2 w-full sm:w-auto">
                  <button
                    type="button"
                    onClick={() => setInputModalOpen(false)}
                    className="w-full sm:w-auto min-h-[44px] sm:min-h-0 px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 rounded-xl sm:rounded-lg hover:bg-slate-200 cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={inputSaving || inputPhotoBusy || inputSickPhotoBusy}
                    className="w-full sm:w-auto min-h-[44px] sm:min-h-0 px-4 py-2 text-sm font-semibold text-white bg-blue-700 rounded-xl sm:rounded-lg hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
                  >
                    {inputSaving
                      ? 'Menyimpan...'
                      : existingRecordForInput
                      ? 'Perbarui Absensi'
                      : 'Simpan Absensi'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Ubah Warna Matriks langsung dari Keterangan */}
      {colorModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/50 no-print">
          <div className="bg-white border border-slate-200 rounded-t-3xl sm:rounded-2xl w-full max-w-xl max-h-[92dvh] sm:max-h-[90vh] overflow-y-auto shadow-xl pb-safe">
            <div className="px-5 py-4 bg-slate-950 text-white flex items-center justify-between gap-3 sticky top-0 z-10">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-blue-600/20 border border-blue-400/30 flex items-center justify-center text-blue-300 shrink-0">
                  <Palette className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="font-display text-sm font-bold truncate">
                    Ubah Warna Matriks
                  </h3>
                  <p className="text-[11px] text-slate-300 truncate">
                    Tampilan matriks di belakang ikut berubah secara langsung saat Anda memilih warna
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setColorModalOpen(false)}
                aria-label="Tutup modal warna"
                className="p-2 text-slate-400 hover:text-white rounded-md cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveMatrixColorsFromModal} className="p-5 space-y-4">
              {colorModalError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{colorModalError}</span>
                </div>
              )}

              {/* Active Item Editor */}
              {(() => {
                const activeItem =
                  matrixColorItemMeta.find((m) => m.key === activeColorKey) ??
                  matrixColorItemMeta[0];
                const pair = draftMatrixColors[activeItem.key];
                const quickBgSwatches = [
                  '#548235',
                  '#15803D',
                  '#0F766E',
                  '#1D4ED8',
                  '#4338CA',
                  '#D97706',
                  '#EA580C',
                  '#C00000',
                  '#FFF2CC',
                  '#DCFCE7',
                  '#E0F2FE',
                  '#D9D9D9',
                  '#FFC000',
                  '#D9E1F2',
                  '#1F4E78',
                  '#0F172A',
                ];

                return (
                  <div className="p-4 rounded-xl border-2 border-blue-200 bg-blue-50/35 space-y-3">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <div className="text-[11px] font-semibold text-blue-700 uppercase tracking-wide">
                          Item Keterangan Dipilih
                        </div>
                        <div className="font-display text-sm font-bold text-slate-900">
                          {activeItem.label}
                        </div>
                      </div>
                      <span
                        style={{ backgroundColor: pair.bg, color: pair.text }}
                        className="px-3 h-9 min-w-[36px] rounded-lg border border-slate-400 font-mono font-bold text-sm inline-flex items-center justify-center shadow-2xs"
                      >
                        {activeItem.sample}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <label className="flex items-center justify-between gap-2 px-3 py-2 bg-white border border-slate-200 rounded-lg cursor-pointer">
                        <span className="text-xs font-medium text-slate-700">
                          Warna Latar
                        </span>
                        <div className="flex items-center gap-2">
                          <span className="text-[11px] font-mono text-slate-500 uppercase">
                            {pair.bg}
                          </span>
                          <input
                            type="color"
                            value={pair.bg}
                            onChange={(e) =>
                              handleUpdateDraftColor(activeItem.key, 'bg', e.target.value, true)
                            }
                            aria-label={`Warna latar ${activeItem.label}`}
                            className="w-7 h-7 p-0 border-0 rounded cursor-pointer bg-transparent"
                          />
                        </div>
                      </label>

                      <label className="flex items-center justify-between gap-2 px-3 py-2 bg-white border border-slate-200 rounded-lg cursor-pointer">
                        <span className="text-xs font-medium text-slate-700">
                          Warna Teks
                        </span>
                        <div className="flex items-center gap-2">
                          <span className="text-[11px] font-mono text-slate-500 uppercase">
                            {pair.text}
                          </span>
                          <input
                            type="color"
                            value={pair.text}
                            onChange={(e) =>
                              handleUpdateDraftColor(activeItem.key, 'text', e.target.value)
                            }
                            aria-label={`Warna teks ${activeItem.label}`}
                            className="w-7 h-7 p-0 border-0 rounded cursor-pointer bg-transparent"
                          />
                        </div>
                      </label>
                    </div>

                    {/* Quick Color Swatches */}
                    <div>
                      <div className="text-[11px] font-medium text-slate-600 mb-1.5">
                        Pilihan Warna Cepat:
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {quickBgSwatches.map((hex) => {
                          const isSelectedSwatch = pair.bg === hex;
                          return (
                            <button
                              key={hex}
                              type="button"
                              onClick={() =>
                                handleUpdateDraftColor(activeItem.key, 'bg', hex, true)
                              }
                              title={`Pilih warna ${hex}`}
                              style={{ backgroundColor: hex }}
                              className={`w-6 h-6 rounded-md border transition-transform cursor-pointer ${
                                isSelectedSwatch
                                  ? 'border-blue-700 ring-2 ring-blue-500/40 scale-110'
                                  : 'border-slate-300 hover:scale-105'
                              }`}
                            />
                          );
                        })}
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* All Legend & Header Items Selector */}
              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-800">
                  Pilih Item Keterangan / Header untuk Diubah:
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                  {matrixColorItemMeta.map((item) => {
                    const pair = draftMatrixColors[item.key];
                    const isActive = activeColorKey === item.key;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => setActiveColorKey(item.key)}
                        className={`px-2.5 py-2 rounded-lg border text-left flex items-center gap-2 transition-colors cursor-pointer ${
                          isActive
                            ? 'bg-blue-50 border-blue-500 text-blue-950 font-semibold'
                            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <span
                          style={{ backgroundColor: pair.bg, color: pair.text }}
                          className="px-1.5 min-w-[24px] h-6 rounded border border-slate-400/80 font-mono font-bold text-[10px] inline-flex items-center justify-center shrink-0"
                        >
                          {item.sample}
                        </span>
                        <span className="text-[11px] truncate">{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Quick Theme Presets */}
              <div className="space-y-2 pt-2 border-t border-slate-100">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                    <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                    <span>Tema Cepat</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setDraftMatrixColors(normalizeMatrixColors(DEFAULT_MATRIX_COLORS));
                      setColorModalError(null);
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Reset Default</span>
                  </button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {MATRIX_COLOR_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => {
                        setDraftMatrixColors(normalizeMatrixColors(preset.colors));
                        setColorModalError(null);
                      }}
                      className="p-2 rounded-lg border border-slate-200 bg-slate-50/70 hover:bg-white hover:border-blue-400 transition-colors text-left cursor-pointer"
                    >
                      <div className="text-[11px] font-semibold text-slate-800 truncate mb-1">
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
                            className="w-4 h-4 rounded text-[9px] font-mono font-bold inline-flex items-center justify-center border border-slate-300/80"
                          >
                            {sw.code}
                          </span>
                        ))}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  disabled={savingColors}
                  onClick={() => setColorModalOpen(false)}
                  className="flex-1 sm:flex-initial px-4 py-2.5 sm:py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingColors}
                  className="flex-1 sm:flex-initial px-4 py-2.5 sm:py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:bg-slate-400 rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{savingColors ? 'Menyimpan...' : 'Simpan Warna'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Kalender Lengkap & Hari Libur Nasional */}
      <MatrixCalendarModal
        open={calendarModalOpen}
        onClose={() => setCalendarModalOpen(false)}
        initialMonth={selectedMonth}
        employees={scopedEmployees}
        attendanceRecords={attendanceRecords}
        isAttendanceAdmin={isAttendanceAdmin}
        onSelectMonthForMatrix={(ym) => {
          setSelectedMonth(ym);
          if (!logSelectedDate.startsWith(ym)) {
            setLogSelectedDate(`${ym}-01`);
          }
        }}
        onOpenDateInLog={(dateStr) => {
          setSelectedMonth(dateStr.slice(0, 7));
          setLogSelectedDate(dateStr);
          setLogShowAllDates(false);
          setActiveSubTab('log');
        }}
        onQuickInputForDate={
          isAttendanceAdmin
            ? (dateStr) => {
                const defaultEmp = scopedEmployees[0] || activeEmployees[0];
                if (!defaultEmp) return;
                setInputModalTitle('Input Absensi Karyawan');
                setInputEmpQuery('');
                setInputEmpId(defaultEmp.id);
                setInputDate(dateStr);
                syncInputFieldsForEmployeeAndDate(defaultEmp, dateStr);
                setInputError(null);
                setInputModalOpen(true);
              }
            : undefined
        }
      />

      {/* Lightbox Preview Foto Bukti Keterlambatan */}
      {photoPreviewModal && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-950/75 no-print"
          role="dialog"
          aria-modal="true"
          onClick={() => setPhotoPreviewModal(null)}
        >
          <div
            className="bg-white border border-slate-200 rounded-2xl w-full max-w-lg overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h4 className="font-display text-sm font-semibold text-slate-900 truncate">
                  {photoPreviewModal.title}
                </h4>
                {photoPreviewModal.subtitle && (
                  <p className="text-xs font-mono text-slate-500 truncate mt-0.5">
                    {photoPreviewModal.subtitle}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setPhotoPreviewModal(null)}
                aria-label="Tutup pratinjau foto"
                className="p-1.5 text-slate-500 hover:text-slate-800 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 bg-slate-900 flex items-center justify-center max-h-[68vh] overflow-hidden">
              <img
                src={photoPreviewModal.photoUrl}
                alt={photoPreviewModal.title}
                referrerPolicy="no-referrer"
                className="max-h-[62vh] w-auto object-contain rounded-lg"
              />
            </div>
            {photoPreviewModal.reason && (
              <div className="px-4 py-3 bg-amber-50 border-t border-amber-200 text-xs text-amber-950">
                <span className="font-semibold">Alasan: </span>
                {photoPreviewModal.reason}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
