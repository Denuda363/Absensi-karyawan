import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  CalendarDays,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  FileSpreadsheet,
  FileText,
  GraduationCap,
  Lock,
  Plus,
  Printer,
  Search,
  Table2,
  Trash2,
  Users,
  UserX,
  X,
} from 'lucide-react';
import {
  AppSettings,
  AttendanceRecord,
  calculateDurationHours,
  calculateEarlyLeaveMinutes,
  calculateLatenessMinutes,
  Employee,
  FeatureAccessSnapshot,
  formatIndonesianDate,
  formatIndonesianMonth,
  formatOffDaysSummary,
  getCurrentYearMonth,
  getDaysInMonth,
  getEmployeeWeeklyShiftSummary,
  getMonthEffectiveWorkDays,
  getTodayDateStr,
  isEmployeeOffDay,
  isEmployeeShiftAssigned,
  isSubFeatureLocked,
  LateSettlement,
  LateSettlementMethod,
  LockableFeatureKey,
  NavSection,
  resolveAttendanceShift,
  resolveEmployeeDefaultShiftForDate,
  WarningLetter,
} from '../types';
import {
  createLateSettlement,
  deleteLateSettlement,
} from '../services/attendanceService';
import { exportAttendanceMatrixToExcel } from '../utils/excelAttendanceExport';
import { sanitizeProofPhotoDataUrl } from '../utils/imageCompression';
import {
  buildResignedEmployeeSummary,
  ResignedEmployeeAttendanceSummary,
} from '../utils/resignSummary';
import { SearchableEmployeeSelect } from './SearchableEmployeeSelect';
import { Tilt3DCard } from './Tilt3DCard';
import { ReadOnlyModeBanner } from './ReadOnlyModeBanner';
import { ResignedEmployeeDetailModal } from './ResignedEmployeeDetailModal';
import { recordExportPrintActivity } from '../services/activityLogService';

interface ReportsViewProps {
  employees: Employee[];
  attendanceRecords: AttendanceRecord[];
  lateSettlements?: LateSettlement[];
  warningLetters?: WarningLetter[];
  settings?: AppSettings;
  loading: boolean;
  onRefresh?: () => Promise<void>;
  onNavigate?: (nav: NavSection) => void;
  isAttendanceAdmin?: boolean;
  onRequestAttendanceAdmin?: () => void;
  featureAccess?: FeatureAccessSnapshot | null;
  isSuperuser?: boolean;
  nowTick?: number;
  onRequestFeatureUnlock?: (key: LockableFeatureKey) => void;
}

type ReportTab = 'kehadiran' | 'terlambat' | 'resign';

interface EmployeeMonthlySummary {
  employee: Employee;
  effectiveWorkDays: number;
  hadirCount: number;
  terlambatCount: number;
  pulangCepatCount: number;
  izinTerlambatCount: number;
  izinCount: number;
  izinRecords: AttendanceRecord[];
  sakitCount: number;
  sakitWithNoteCount: number;
  sakitWithoutNoteCount: number;
  sakitRecords: { record: AttendanceRecord; hasNote: boolean }[];
  izinSakitCount: number;
  alphaCount: number;
  alphaRecords: AttendanceRecord[];
  absenceTotalCount: number;
  totalWorkHours: number;
  manualOvertimeHours: number;
  attendancePct: number;
}

type AbsenceStatusFilter = 'all' | 'sakit' | 'izin' | 'alpha';

interface AbsenceLogDetail {
  record: AttendanceRecord;
  employee: Employee;
  status: 'sakit' | 'izin' | 'alpha';
  hasSickNote: boolean;
  shiftLabel: string;
}

interface LateLogDetail {
  record: AttendanceRecord;
  employee: Employee;
  shiftName: string;
  shiftStart: string;
  shiftEnd: string;
  toleranceMinutes: number;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  shortageMinutes: number;
}

interface EmployeeLatenessSummary {
  employee: Employee;
  shiftLabel: string;
  shiftTimeLabel: string;
  toleranceMinutes: number;
  lateCount: number;
  lateOnlyCount: number;
  earlyLeaveCount: number;
  totalLateMinutes: number;
  totalEarlyLeaveMinutes: number;
  totalShortageMinutes: number;
  avgLateMinutes: number;
  maxLateMinutes: number;
  maxLateDate: string;
  attendedDays: number;
  lateRatioPct: number;
  workSettledMinutes: number;
  workInstallmentCount: number;
  salarySettledMinutes: number;
  totalDeductionAmount: number;
  totalSettledMinutes: number;
  remainingLateMinutes: number;
  lateLogs: LateLogDetail[];
}

function formatMinutesAsHoursMinutes(totalMinutes: number): string {
  if (totalMinutes <= 0) return '0 mnt';
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours === 0) return `${mins} mnt`;
  return `${hours}j ${String(mins).padStart(2, '0')}m`;
}

function formatRupiah(amount: number): string {
  return `Rp ${Math.max(0, Math.round(amount)).toLocaleString('id-ID')}`;
}

function calculateTimeDiffMinutes(start: string, end: string): number {
  if (!start || !end) return 0;
  const [sh, sm] = start.split(':').map(Number);
  const [eh, em] = end.split(':').map(Number);
  if ([sh, sm, eh, em].some(isNaN)) return 0;
  const startMin = sh * 60 + sm;
  let endMin = eh * 60 + em;
  if (endMin <= startMin) {
    endMin += 24 * 60;
  }
  const diff = endMin - startMin;
  return diff > 0 && diff <= 12 * 60 ? diff : 0;
}

function addMinutesToTimeStr(timeStr: string, minutesToAdd: number): string {
  const [sh, sm] = timeStr.split(':').map(Number);
  if (isNaN(sh) || isNaN(sm)) return '';
  const total = (((sh * 60 + sm + minutesToAdd) % (24 * 60)) + 24 * 60) % (24 * 60);
  const hh = String(Math.floor(total / 60)).padStart(2, '0');
  const mm = String(total % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

export const ReportsView: React.FC<ReportsViewProps> = ({
  employees,
  attendanceRecords,
  lateSettlements = [],
  warningLetters = [],
  settings,
  loading,
  onRefresh,
  onNavigate,
  isAttendanceAdmin = false,
  onRequestAttendanceAdmin,
  featureAccess = null,
  isSuperuser = false,
  nowTick,
  onRequestFeatureUnlock,
}) => {
  const isSettlementLocked = isSubFeatureLocked(
    'rekap-penyelesaian',
    featureAccess,
    isSuperuser,
    nowTick
  );
  const isReportExportLocked = isSubFeatureLocked(
    'rekap-ekspor',
    featureAccess,
    isSuperuser,
    nowTick
  );
  const [activeTab, setActiveTab] = useState<ReportTab>('kehadiran');
  const [selectedMonth, setSelectedMonth] = useState<string>(getCurrentYearMonth());
  const [deptFilter, setDeptFilter] = useState<string>('all');
  const [lateSearch, setLateSearch] = useState<string>('');
  const [lateEmpFilter, setLateEmpFilter] = useState<string>('all');
  const [lateShiftFilter, setLateShiftFilter] = useState<string>('all');
  const [expandedLateEmpIds, setExpandedLateEmpIds] = useState<Set<string>>(new Set());
  const [expandedAbsenceEmpIds, setExpandedAbsenceEmpIds] = useState<Set<string>>(new Set());
  const [absenceStatusFilter, setAbsenceStatusFilter] = useState<AbsenceStatusFilter>('all');
  const [absenceEmpFilter, setAbsenceEmpFilter] = useState<string>('all');
  const [absenceSearch, setAbsenceSearch] = useState<string>('');
  const [resignPeriodMode, setResignPeriodMode] = useState<'all' | 'month'>('all');
  const [resignSearch, setResignSearch] = useState<string>('');
  const [detailResignEmp, setDetailResignEmp] = useState<Employee | null>(null);
  const [exportingExcel, setExportingExcel] = useState<boolean>(false);
  const [bannerMessage, setBannerMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [deletingSettlementId, setDeletingSettlementId] = useState<string | null>(null);

  // Settlement / Cicilan Modal state
  const [settlementModalOpen, setSettlementModalOpen] = useState<boolean>(false);
  const [formEmpId, setFormEmpId] = useState<string>('');
  const [formMethod, setFormMethod] = useState<LateSettlementMethod>('tambahan_jam_kerja');
  const [formDate, setFormDate] = useState<string>(getTodayDateStr());
  const [formMinutes, setFormMinutes] = useState<number>(30);
  const [formExtraPlacement, setFormExtraPlacement] = useState<
    'awal_shift' | 'akhir_shift' | 'hari_libur'
  >('akhir_shift');
  const [formExtraStart, setFormExtraStart] = useState<string>('');
  const [formExtraEnd, setFormExtraEnd] = useState<string>('');
  const [formDeductionAmount, setFormDeductionAmount] = useState<number>(0);
  const [formNotes, setFormNotes] = useState<string>('');
  const [formError, setFormError] = useState<string | null>(null);
  const [submittingSettlement, setSubmittingSettlement] = useState<boolean>(false);
  const [photoPreviewModal, setPhotoPreviewModal] = useState<{
    title: string;
    subtitle?: string;
    reason?: string;
    photoUrl: string;
  } | null>(null);

  const defaultRatePerMinute = settings?.lateDeductionPerMinute ?? 1000;

  const scopedEmployees = useMemo(() => {
    const active = employees.filter((e) => e.active);
    if (deptFilter === 'all') return active;
    return active.filter((e) => e.department === deptFilter);
  }, [employees, deptFilter]);

  const departments = useMemo(() => {
    const set = new Set(employees.map((e) => e.department));
    return ['all', ...Array.from(set).sort()];
  }, [employees]);

  const resignedEmployeesTotal = useMemo(
    () => employees.filter((e) => !e.active).length,
    [employees]
  );

  const resignedSummaries: ResignedEmployeeAttendanceSummary[] = useMemo(() => {
    const q = resignSearch.trim().toLowerCase();
    const list = employees
      .filter((emp) => {
        if (emp.active) return false;
        if (deptFilter !== 'all' && emp.department !== deptFilter) return false;
        if (q) {
          return (
            emp.name.toLowerCase().includes(q) ||
            emp.employeeCode.toLowerCase().includes(q) ||
            emp.department.toLowerCase().includes(q) ||
            emp.position.toLowerCase().includes(q) ||
            (emp.resignReason || '').toLowerCase().includes(q)
          );
        }
        return true;
      })
      .sort((a, b) => {
        const ra = a.resignedAt || '';
        const rb = b.resignedAt || '';
        if (ra !== rb) return rb.localeCompare(ra);
        return a.employeeCode.localeCompare(b.employeeCode);
      });

    return list.map((emp) =>
      buildResignedEmployeeSummary({
        employee: emp,
        attendanceRecords,
        lateSettlements,
        warningLetters,
        settings,
        periodFilter: resignPeriodMode === 'month' ? selectedMonth : 'all',
      })
    );
  }, [
    employees,
    deptFilter,
    resignSearch,
    attendanceRecords,
    lateSettlements,
    warningLetters,
    settings,
    resignPeriodMode,
    selectedMonth,
  ]);

  const resignedAggregate = useMemo(() => {
    return resignedSummaries.reduce(
      (acc, item) => ({
        count: acc.count + 1,
        totalAttendedDays: acc.totalAttendedDays + item.totalAttendedDays,
        totalHadir: acc.totalHadir + item.hadirCount,
        totalLateCount: acc.totalLateCount + item.terlambatCount,
        totalPulangCepat: acc.totalPulangCepat + item.pulangCepatCount,
        totalLateMinutes: acc.totalLateMinutes + item.totalLateMinutes,
        totalEarlyLeaveMinutes: acc.totalEarlyLeaveMinutes + item.totalEarlyLeaveMinutes,
        totalIzin: acc.totalIzin + item.izinCount,
        totalSakit: acc.totalSakit + item.sakitCount,
        totalAlpha: acc.totalAlpha + item.alphaCount,
        totalLibur: acc.totalLibur + item.liburCount,
        totalWorkHours: Math.round((acc.totalWorkHours + item.totalWorkHours) * 10) / 10,
        totalOvertimeHours:
          Math.round((acc.totalOvertimeHours + item.totalOvertimeHours) * 10) / 10,
        totalMealAllowance: acc.totalMealAllowance + item.estimatedMealAllowance,
        totalRemainingLateMinutes:
          acc.totalRemainingLateMinutes + item.remainingLateMinutes,
      }),
      {
        count: 0,
        totalAttendedDays: 0,
        totalHadir: 0,
        totalLateCount: 0,
        totalPulangCepat: 0,
        totalLateMinutes: 0,
        totalEarlyLeaveMinutes: 0,
        totalIzin: 0,
        totalSakit: 0,
        totalAlpha: 0,
        totalLibur: 0,
        totalWorkHours: 0,
        totalOvertimeHours: 0,
        totalMealAllowance: 0,
        totalRemainingLateMinutes: 0,
      }
    );
  }, [resignedSummaries]);

  const summaries: EmployeeMonthlySummary[] = useMemo(() => {
    return scopedEmployees
      .map((emp) => {
        const monthAtt = attendanceRecords.filter(
          (r) => r.employeeId === emp.id && r.date.startsWith(selectedMonth)
        );

        const effectiveWorkDays = getMonthEffectiveWorkDays(emp, selectedMonth);
        const hadirCount = monthAtt.filter((r) => r.status === 'hadir').length;
        const terlambatCount = monthAtt.filter((r) => r.status === 'terlambat').length;
        const pulangCepatCount = monthAtt.filter((r) => r.status === 'pulang_cepat').length;
        const izinTerlambatCount = monthAtt.filter(
          (r) => r.status === 'izin_terlambat'
        ).length;
        const izinRecords = monthAtt
          .filter((r) => r.status === 'izin')
          .sort((a, b) => a.date.localeCompare(b.date));
        const izinCount = izinRecords.length;
        const sakitRecords = monthAtt
          .filter((r) => r.status === 'sakit')
          .sort((a, b) => a.date.localeCompare(b.date))
          .map((r) => ({
            record: r,
            hasNote: Boolean(sanitizeProofPhotoDataUrl(r.sickNotePhoto)),
          }));
        const sakitCount = sakitRecords.length;
        const sakitWithNoteCount = sakitRecords.filter((item) => item.hasNote).length;
        const sakitWithoutNoteCount = sakitCount - sakitWithNoteCount;
        const izinSakitCount = izinCount + sakitCount;
        const alphaRecords = monthAtt
          .filter((r) => r.status === 'alpha')
          .sort((a, b) => a.date.localeCompare(b.date));
        const alphaCount = alphaRecords.length;
        const absenceTotalCount = sakitCount + izinCount + alphaCount;

        const totalWorkHours = monthAtt.reduce((acc, rec) => {
          if (!rec.checkIn || !rec.checkOut) return acc;
          const h = calculateDurationHours(rec.checkIn, rec.checkOut);
          return h > 0 && h <= 20 ? acc + h : acc;
        }, 0);

        const manualOvertimeHours = monthAtt.reduce(
          (acc, rec) => acc + (rec.overtimeHours || 0),
          0
        );

        const attendedTotal =
          hadirCount + terlambatCount + pulangCepatCount + izinTerlambatCount;
        const recordedWorkLogs = attendedTotal + izinSakitCount + alphaCount;
        const attendancePct =
          recordedWorkLogs > 0
            ? Math.round((attendedTotal / recordedWorkLogs) * 100)
            : 0;

        return {
          employee: emp,
          effectiveWorkDays,
          hadirCount,
          terlambatCount,
          pulangCepatCount,
          izinTerlambatCount,
          izinCount,
          izinRecords,
          sakitCount,
          sakitWithNoteCount,
          sakitWithoutNoteCount,
          sakitRecords,
          izinSakitCount,
          alphaCount,
          alphaRecords,
          absenceTotalCount,
          totalWorkHours: Math.round(totalWorkHours * 10) / 10,
          manualOvertimeHours: Math.round(manualOvertimeHours * 10) / 10,
          attendancePct,
        };
      })
      .sort((a, b) => a.employee.employeeCode.localeCompare(b.employee.employeeCode));
  }, [scopedEmployees, attendanceRecords, selectedMonth]);

  const aggregate = useMemo(() => {
    const totalPresent = summaries.reduce(
      (acc, s) =>
        acc +
        s.hadirCount +
        s.terlambatCount +
        s.pulangCepatCount +
        s.izinTerlambatCount,
      0
    );
    const totalLate = summaries.reduce((acc, s) => acc + s.terlambatCount, 0);
    const totalPulangCepat = summaries.reduce(
      (acc, s) => acc + s.pulangCepatCount,
      0
    );
    const totalIzinTerlambat = summaries.reduce(
      (acc, s) => acc + s.izinTerlambatCount,
      0
    );
    const totalIzin = summaries.reduce((acc, s) => acc + s.izinCount, 0);
    const totalSakit = summaries.reduce((acc, s) => acc + s.sakitCount, 0);
    const totalSakitWithNote = summaries.reduce(
      (acc, s) => acc + s.sakitWithNoteCount,
      0
    );
    const totalSakitWithoutNote = summaries.reduce(
      (acc, s) => acc + s.sakitWithoutNoteCount,
      0
    );
    const totalAlpha = summaries.reduce((acc, s) => acc + s.alphaCount, 0);
    const totalWorkHours = summaries.reduce((acc, s) => acc + s.totalWorkHours, 0);
    const totalOtHours = summaries.reduce(
      (acc, s) => acc + s.manualOvertimeHours,
      0
    );
    return {
      totalPresent,
      totalLate,
      totalPulangCepat,
      totalIzinTerlambat,
      totalIzin,
      totalSakit,
      totalSakitWithNote,
      totalSakitWithoutNote,
      totalAlpha,
      totalWorkHours: Math.round(totalWorkHours * 10) / 10,
      totalOtHours: Math.round(totalOtHours * 10) / 10,
    };
  }, [summaries]);

  const absenceLogDetails: AbsenceLogDetail[] = useMemo(() => {
    const empMap = new Map(scopedEmployees.map((e) => [e.id, e]));
    return attendanceRecords
      .filter(
        (r) =>
          (r.status === 'sakit' || r.status === 'izin' || r.status === 'alpha') &&
          r.date.startsWith(selectedMonth) &&
          empMap.has(r.employeeId)
      )
      .map((rec) => {
        const employee = empMap.get(rec.employeeId)!;
        const shiftInfo = rec.shiftName
          ? resolveAttendanceShift(employee, settings?.shifts, rec.shiftName)
          : resolveEmployeeDefaultShiftForDate(employee, rec.date, settings?.shifts);
        const shiftLabel = isEmployeeShiftAssigned(shiftInfo.shiftName)
          ? `${shiftInfo.shiftName}${shiftInfo.shiftStart && shiftInfo.shiftEnd ? ` (${shiftInfo.shiftStart}–${shiftInfo.shiftEnd})` : ''}`
          : 'Belum dijadwalkan';
        return {
          record: rec,
          employee,
          status: rec.status as 'sakit' | 'izin' | 'alpha',
          hasSickNote:
            rec.status === 'sakit' &&
            Boolean(sanitizeProofPhotoDataUrl(rec.sickNotePhoto)),
          shiftLabel,
        };
      })
      .sort((a, b) => {
        if (b.record.date !== a.record.date) {
          return b.record.date.localeCompare(a.record.date);
        }
        return a.employee.employeeCode.localeCompare(b.employee.employeeCode);
      });
  }, [scopedEmployees, attendanceRecords, selectedMonth, settings?.shifts]);

  const filteredAbsenceLogDetails = useMemo(() => {
    const q = absenceSearch.trim().toLowerCase();
    return absenceLogDetails
      .filter((item) =>
        absenceStatusFilter === 'all' ? true : item.status === absenceStatusFilter
      )
      .filter((item) =>
        absenceEmpFilter === 'all' ? true : item.employee.id === absenceEmpFilter
      )
      .filter((item) => {
        if (!q) return true;
        return (
          item.employee.name.toLowerCase().includes(q) ||
          item.employee.employeeCode.toLowerCase().includes(q) ||
          item.employee.department.toLowerCase().includes(q) ||
          item.record.date.includes(q) ||
          formatIndonesianDate(item.record.date).toLowerCase().includes(q) ||
          item.status.includes(q) ||
          (item.record.notes ?? '').toLowerCase().includes(q)
        );
      });
  }, [absenceLogDetails, absenceStatusFilter, absenceEmpFilter, absenceSearch]);

  const employeesWithAbsence = useMemo(
    () => summaries.filter((s) => s.absenceTotalCount > 0),
    [summaries]
  );

  const toggleExpandAbsenceEmp = (empId: string) => {
    setExpandedAbsenceEmpIds((prev) => {
      const next = new Set(prev);
      if (next.has(empId)) {
        next.delete(empId);
      } else {
        next.add(empId);
      }
      return next;
    });
  };

  // Scoped settlements for selectedMonth & department
  const monthScopedSettlements = useMemo(() => {
    const scopedIds = new Set(scopedEmployees.map((e) => e.id));
    return lateSettlements
      .filter((s) => s.yearMonth === selectedMonth && scopedIds.has(s.employeeId))
      .sort((a, b) => {
        if (b.date !== a.date) return b.date.localeCompare(a.date);
        return (b.createdAt || '').localeCompare(a.createdAt || '');
      });
  }, [lateSettlements, selectedMonth, scopedEmployees]);

  // Authorized late arrival permits (exempt from lateness deduction)
  const latePermitLogs = useMemo(() => {
    const empMap = new Map(scopedEmployees.map((e) => [e.id, e]));
    return attendanceRecords
      .filter(
        (r) =>
          r.status === 'izin_terlambat' &&
          r.date.startsWith(selectedMonth) &&
          empMap.has(r.employeeId)
      )
      .map((rec) => {
        const employee = empMap.get(rec.employeeId)!;
        const shiftInfo = rec.shiftName
          ? resolveAttendanceShift(employee, settings?.shifts, rec.shiftName)
          : resolveEmployeeDefaultShiftForDate(employee, rec.date, settings?.shifts);
        const refTime = rec.checkIn || rec.latePermitEstimatedArrival || '';
        const diffMins =
          refTime && shiftInfo.shiftStart
            ? calculateLatenessMinutes(refTime, shiftInfo.shiftStart)
            : 0;
        return { record: rec, employee, diffMins };
      })
      .sort((a, b) => b.record.date.localeCompare(a.record.date));
  }, [scopedEmployees, attendanceRecords, selectedMonth, settings?.shifts]);

  // Lateness & early leave shortage computation (Rekap Telat/Pulang Cepat + Penggantian/Cicilan)
  const { lateEmployeeSummaries, lateLogDetails, lateStats } = useMemo(() => {
    const details: LateLogDetail[] = [];
    const empSummaries: EmployeeLatenessSummary[] = [];

    for (const emp of scopedEmployees) {
      const weeklyShift = getEmployeeWeeklyShiftSummary(emp.id, settings?.shifts);
      const firstWeeklyShift = weeklyShift.dayEntries.find((d) => d.shift)?.shift ?? null;
      const defaultTolerance = firstWeeklyShift
        ? firstWeeklyShift.lateToleranceMinutes
        : resolveAttendanceShift(emp, settings?.shifts).lateToleranceMinutes;
      const monthAtt = attendanceRecords.filter(
        (r) => r.employeeId === emp.id && r.date.startsWith(selectedMonth)
      );

      const attendedDays = monthAtt.filter(
        (r) =>
          r.status === 'hadir' ||
          r.status === 'terlambat' ||
          r.status === 'pulang_cepat' ||
          r.status === 'izin_terlambat'
      ).length;

      const empLateLogs: LateLogDetail[] = [];

      for (const rec of monthAtt) {
        if (
          rec.status !== 'hadir' &&
          rec.status !== 'terlambat' &&
          rec.status !== 'pulang_cepat'
        ) {
          continue;
        }
        const recShift = rec.shiftName
          ? resolveAttendanceShift(emp, settings?.shifts, rec.shiftName)
          : resolveEmployeeDefaultShiftForDate(emp, rec.date, settings?.shifts);
        const tolerance = recShift.lateToleranceMinutes;
        const rawLate =
          rec.checkIn && recShift.shiftStart
            ? calculateLatenessMinutes(rec.checkIn, recShift.shiftStart)
            : 0;
        const isLateRecord =
          rec.status === 'terlambat' ||
          ((rec.status === 'hadir' || rec.status === 'pulang_cepat') &&
            Boolean(rec.checkIn) &&
            Boolean(recShift.shiftStart) &&
            rawLate > tolerance);

        const rawEarly =
          rec.checkOut && recShift.shiftEnd
            ? calculateEarlyLeaveMinutes(
                rec.checkOut,
                recShift.shiftEnd,
                recShift.shiftStart
              )
            : 0;
        const isEarlyRecord =
          rec.status === 'pulang_cepat' ||
          ((rec.status === 'hadir' || rec.status === 'terlambat') &&
            Boolean(rec.checkOut) &&
            Boolean(recShift.shiftEnd) &&
            rawEarly > 0);

        if (isLateRecord || isEarlyRecord) {
          const hasAssignedShift = isEmployeeShiftAssigned(recShift.shiftName);
          const lateMinutes = isLateRecord ? rawLate : 0;
          const earlyLeaveMinutes = isEarlyRecord ? rawEarly : 0;
          const shortageMinutes = lateMinutes + earlyLeaveMinutes;
          const item: LateLogDetail = {
            record: rec,
            employee: emp,
            shiftName: hasAssignedShift ? recShift.shiftName : 'Belum dijadwalkan',
            shiftStart: hasAssignedShift ? recShift.shiftStart : '',
            shiftEnd: hasAssignedShift ? recShift.shiftEnd : '',
            toleranceMinutes: tolerance,
            lateMinutes,
            earlyLeaveMinutes,
            shortageMinutes,
          };
          empLateLogs.push(item);
          details.push(item);
        }
      }

      const tolerance =
        empLateLogs[0]?.toleranceMinutes ?? defaultTolerance;

      const empSettlements = monthScopedSettlements.filter(
        (s) => s.employeeId === emp.id
      );

      if (empLateLogs.length > 0 || empSettlements.length > 0) {
        const totalLateMinutes = empLateLogs.reduce(
          (acc, l) => acc + l.lateMinutes,
          0
        );
        const totalEarlyLeaveMinutes = empLateLogs.reduce(
          (acc, l) => acc + l.earlyLeaveMinutes,
          0
        );
        const totalShortageMinutes = totalLateMinutes + totalEarlyLeaveMinutes;
        const lateOnlyCount = empLateLogs.filter(
          (l) => l.lateMinutes > 0 || l.record.status === 'terlambat'
        ).length;
        const earlyLeaveCount = empLateLogs.filter(
          (l) => l.earlyLeaveMinutes > 0 || l.record.status === 'pulang_cepat'
        ).length;
        const maxEntry =
          empLateLogs.length > 0
            ? empLateLogs.reduce(
                (best, curr) =>
                  curr.shortageMinutes > best.shortageMinutes ? curr : best,
                empLateLogs[0]
              )
            : null;
        const avgLateMinutes =
          empLateLogs.length > 0
            ? Math.round(totalShortageMinutes / empLateLogs.length)
            : 0;
        const lateRatioPct =
          attendedDays > 0
            ? Math.round((empLateLogs.length / attendedDays) * 100)
            : 0;

        const workEntries = empSettlements.filter(
          (s) => s.method === 'tambahan_jam_kerja'
        );
        const salaryEntries = empSettlements.filter(
          (s) => s.method === 'potongan_gaji'
        );
        const workSettledMinutes = workEntries.reduce(
          (acc, s) => acc + s.minutesSettled,
          0
        );
        const salarySettledMinutes = salaryEntries.reduce(
          (acc, s) => acc + s.minutesSettled,
          0
        );
        const totalDeductionAmount = salaryEntries.reduce(
          (acc, s) => acc + (s.deductionAmount || 0),
          0
        );
        const totalSettledMinutes = workSettledMinutes + salarySettledMinutes;
        const remainingLateMinutes = Math.max(
          0,
          totalShortageMinutes - totalSettledMinutes
        );

        const recordedShiftNames = Array.from(
          new Set(
            empLateLogs
              .map((l) => l.shiftName)
              .filter((n) => isEmployeeShiftAssigned(n) && n !== 'Belum dijadwalkan')
          )
        );
        const shiftLabel =
          recordedShiftNames.length > 0
            ? recordedShiftNames.join(', ')
            : weeklyShift.uniqueShiftNames.length > 0
              ? weeklyShift.uniqueShiftNames.join(', ')
              : 'Belum dijadwalkan';
        const firstShiftWithHours =
          empLateLogs.find((l) => l.shiftStart && l.shiftEnd) ??
          (firstWeeklyShift
            ? { shiftStart: firstWeeklyShift.startTime, shiftEnd: firstWeeklyShift.endTime }
            : null);
        const shiftTimeLabel = firstShiftWithHours
          ? `${firstShiftWithHours.shiftStart}–${firstShiftWithHours.shiftEnd}`
          : '—';

        empSummaries.push({
          employee: emp,
          shiftLabel,
          shiftTimeLabel,
          toleranceMinutes: tolerance,
          lateCount: empLateLogs.length,
          lateOnlyCount,
          earlyLeaveCount,
          totalLateMinutes,
          totalEarlyLeaveMinutes,
          totalShortageMinutes,
          avgLateMinutes,
          maxLateMinutes: maxEntry ? maxEntry.shortageMinutes : 0,
          maxLateDate: maxEntry ? maxEntry.record.date : '—',
          attendedDays,
          lateRatioPct,
          workSettledMinutes,
          workInstallmentCount: workEntries.length,
          salarySettledMinutes,
          totalDeductionAmount,
          totalSettledMinutes,
          remainingLateMinutes,
          lateLogs: [...empLateLogs].sort((a, b) =>
            b.record.date.localeCompare(a.record.date)
          ),
        });
      }
    }

    empSummaries.sort((a, b) => {
      if (b.remainingLateMinutes !== a.remainingLateMinutes) {
        return b.remainingLateMinutes - a.remainingLateMinutes;
      }
      if (b.totalShortageMinutes !== a.totalShortageMinutes) {
        return b.totalShortageMinutes - a.totalShortageMinutes;
      }
      return a.employee.employeeCode.localeCompare(b.employee.employeeCode);
    });

    details.sort((a, b) => {
      if (b.record.date !== a.record.date) {
        return b.record.date.localeCompare(a.record.date);
      }
      return b.shortageMinutes - a.shortageMinutes;
    });

    const totalLateCount = details.length;
    const totalLateOnlyCount = details.filter(
      (d) => d.lateMinutes > 0 || d.record.status === 'terlambat'
    ).length;
    const totalEarlyLeaveCount = details.filter(
      (d) => d.earlyLeaveMinutes > 0 || d.record.status === 'pulang_cepat'
    ).length;
    const totalLateMinutes = details.reduce((acc, d) => acc + d.lateMinutes, 0);
    const totalEarlyLeaveMinutes = details.reduce(
      (acc, d) => acc + d.earlyLeaveMinutes,
      0
    );
    const totalShortageMinutes = totalLateMinutes + totalEarlyLeaveMinutes;
    const totalSettledWorkMinutes = empSummaries.reduce(
      (acc, e) => acc + e.workSettledMinutes,
      0
    );
    const workInstallmentCount = empSummaries.reduce(
      (acc, e) => acc + e.workInstallmentCount,
      0
    );
    const totalSettledSalaryMinutes = empSummaries.reduce(
      (acc, e) => acc + e.salarySettledMinutes,
      0
    );
    const totalDeductionAmount = empSummaries.reduce(
      (acc, e) => acc + e.totalDeductionAmount,
      0
    );
    const totalRemainingLateMinutes = empSummaries.reduce(
      (acc, e) => acc + e.remainingLateMinutes,
      0
    );

    return {
      lateEmployeeSummaries: empSummaries,
      lateLogDetails: details,
      lateStats: {
        totalLateCount,
        totalLateOnlyCount,
        totalEarlyLeaveCount,
        lateEmployeeCount: empSummaries.filter((e) => e.lateCount > 0).length,
        totalLateMinutes,
        totalEarlyLeaveMinutes,
        totalShortageMinutes,
        totalSettledWorkMinutes,
        workInstallmentCount,
        totalSettledSalaryMinutes,
        totalDeductionAmount,
        totalRemainingLateMinutes,
      },
    };
  }, [
    scopedEmployees,
    attendanceRecords,
    selectedMonth,
    settings?.shifts,
    monthScopedSettlements,
  ]);

  const lateShiftOptions = useMemo(() => {
    const set = new Set<string>();
    for (const d of lateLogDetails) {
      if (isEmployeeShiftAssigned(d.shiftName) && d.shiftName !== 'Belum dijadwalkan') {
        set.add(d.shiftName);
      }
    }
    return ['all', ...Array.from(set).sort()];
  }, [lateLogDetails]);

  const filteredLateLogDetails = useMemo(() => {
    const q = lateSearch.trim().toLowerCase();
    return lateLogDetails
      .filter((item) =>
        lateEmpFilter === 'all' ? true : item.employee.id === lateEmpFilter
      )
      .filter((item) =>
        lateShiftFilter === 'all' ? true : item.shiftName === lateShiftFilter
      )
      .filter((item) => {
        if (!q) return true;
        return (
          item.employee.name.toLowerCase().includes(q) ||
          item.employee.employeeCode.toLowerCase().includes(q) ||
          item.employee.department.toLowerCase().includes(q) ||
          item.shiftName.toLowerCase().includes(q) ||
          item.record.date.includes(q) ||
          (item.record.lateReason ?? '').toLowerCase().includes(q) ||
          (item.record.notes ?? '').toLowerCase().includes(q)
        );
      });
  }, [lateLogDetails, lateSearch, lateEmpFilter, lateShiftFilter]);

  const toggleExpandLateEmp = (empId: string) => {
    setExpandedLateEmpIds((prev) => {
      const next = new Set(prev);
      if (next.has(empId)) {
        next.delete(empId);
      } else {
        next.add(empId);
      }
      return next;
    });
  };

  const selectedFormSummary = useMemo(
    () => lateEmployeeSummaries.find((s) => s.employee.id === formEmpId) ?? null,
    [lateEmployeeSummaries, formEmpId]
  );

  const selectedFormEmployee = useMemo(
    () => employees.find((e) => e.id === formEmpId) ?? null,
    [employees, formEmpId]
  );

  const selectedFormDateOffInfo = useMemo(() => {
    if (!selectedFormEmployee || !formDate || !/^\d{4}-\d{2}-\d{2}$/.test(formDate)) {
      return { isOff: false, reason: null as 'mingguan' | 'khusus' | null };
    }
    return isEmployeeOffDay(selectedFormEmployee, formDate);
  }, [selectedFormEmployee, formDate]);

  const employeeOffDatesInSelectedMonth = useMemo(() => {
    if (!selectedFormEmployee || !/^\d{4}-\d{2}$/.test(selectedMonth)) return [];
    const monthDates = getDaysInMonth(selectedMonth);
    const out: Array<{ date: string; reason: 'mingguan' | 'khusus' | null }> = [];
    for (const dateStr of monthDates) {
      const info = isEmployeeOffDay(selectedFormEmployee, dateStr);
      if (info.isOff) {
        out.push({ date: dateStr, reason: info.reason });
      }
    }
    return out;
  }, [selectedFormEmployee, selectedMonth]);

  const resolveShiftBoundsForDate = (empId: string, dateStr: string) => {
    const emp = employees.find((e) => e.id === empId);
    const summary = lateEmployeeSummaries.find((s) => s.employee.id === empId);
    if (emp && dateStr) {
      const dayShift = resolveEmployeeDefaultShiftForDate(
        emp,
        dateStr,
        settings?.shifts
      );
      if (dayShift.shiftStart && dayShift.shiftEnd) {
        return {
          shiftName: dayShift.shiftName,
          shiftStart: dayShift.shiftStart,
          shiftEnd: dayShift.shiftEnd,
        };
      }
    }
    const logShift = summary?.lateLogs[0];
    if (logShift?.shiftStart && logShift?.shiftEnd) {
      return {
        shiftName: logShift.shiftName,
        shiftStart: logShift.shiftStart,
        shiftEnd: logShift.shiftEnd,
      };
    }
    const weeklyShift = emp
      ? getEmployeeWeeklyShiftSummary(emp.id, settings?.shifts).dayEntries.find(
          (d) => d.shift
        )?.shift
      : null;
    if (weeklyShift?.startTime && weeklyShift?.endTime) {
      return {
        shiftName: weeklyShift.name,
        shiftStart: weeklyShift.startTime,
        shiftEnd: weeklyShift.endTime,
      };
    }
    if (emp && isEmployeeShiftAssigned(emp.shiftName) && emp.shiftStart && emp.shiftEnd) {
      return {
        shiftName: emp.shiftName,
        shiftStart: emp.shiftStart,
        shiftEnd: emp.shiftEnd,
      };
    }
    return {
      shiftName: 'Jam Kerja Default',
      shiftStart: '08:00',
      shiftEnd: '17:00',
    };
  };

  const selectedFormShiftBounds = useMemo(
    () => resolveShiftBoundsForDate(formEmpId, formDate),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [formEmpId, formDate, employees, lateEmployeeSummaries, settings?.shifts]
  );

  const computeExtraRangeForPlacement = (
    placement: 'awal_shift' | 'akhir_shift' | 'hari_libur',
    minutes: number,
    bounds: { shiftStart: string; shiftEnd: string },
    preferredStart?: string
  ) => {
    const cleanMin = Math.max(0, Math.round(minutes));
    if (placement === 'hari_libur') {
      const start = preferredStart || '09:00';
      const end = cleanMin > 0 ? addMinutesToTimeStr(start, cleanMin) : start;
      return { start, end };
    }
    if (placement === 'awal_shift') {
      const end = bounds.shiftStart || '08:00';
      const start = cleanMin > 0 ? addMinutesToTimeStr(end, -cleanMin) : end;
      return { start, end };
    }
    const start = bounds.shiftEnd || '17:00';
    const end = cleanMin > 0 ? addMinutesToTimeStr(start, cleanMin) : start;
    return { start, end };
  };

  const openSettlementModal = (employeeId?: string) => {
    if (isSettlementLocked) {
      onRequestFeatureUnlock?.('rekap-penyelesaian');
      return;
    }
    if (!isAttendanceAdmin) {
      setErrorMessage(
        'Mode Biasa hanya dapat melihat laporan. Masuk Mode Admin Absensi untuk mencatat cicilan atau potongan keterlambatan.'
      );
      return;
    }
    const targetSummary =
      (employeeId
        ? lateEmployeeSummaries.find((s) => s.employee.id === employeeId)
        : lateEmployeeSummaries.find((s) => s.remainingLateMinutes > 0) ??
          lateEmployeeSummaries[0]) ?? null;

    const chosenEmpId =
      targetSummary?.employee.id ||
      employeeId ||
      scopedEmployees[0]?.id ||
      '';
    const chosenEmp = employees.find((e) => e.id === chosenEmpId) ?? null;
    const todayDate = getTodayDateStr();
    const remaining = targetSummary?.remainingLateMinutes ?? 0;
    const defaultMinutes = remaining > 0 ? Math.min(30, remaining) : 30;
    const bounds = resolveShiftBoundsForDate(chosenEmpId, todayDate);
    const isOffToday = chosenEmp ? isEmployeeOffDay(chosenEmp, todayDate).isOff : false;
    const defaultPlacement: 'awal_shift' | 'akhir_shift' | 'hari_libur' = isOffToday
      ? 'hari_libur'
      : 'akhir_shift';
    const range = computeExtraRangeForPlacement(defaultPlacement, defaultMinutes, bounds);

    setFormEmpId(chosenEmpId);
    setFormMethod('tambahan_jam_kerja');
    setFormDate(todayDate);
    setFormMinutes(defaultMinutes);
    setFormExtraPlacement(defaultPlacement);
    setFormExtraStart(range.start);
    setFormExtraEnd(range.end);
    setFormDeductionAmount(defaultMinutes * defaultRatePerMinute);
    setFormNotes('');
    setFormError(null);
    setSettlementModalOpen(true);
  };

  const handleModalEmployeeChange = (newEmpId: string) => {
    setFormEmpId(newEmpId);
    setFormError(null);
    const summary = lateEmployeeSummaries.find((s) => s.employee.id === newEmpId);
    const emp = employees.find((e) => e.id === newEmpId) ?? null;
    const remaining = summary?.remainingLateMinutes ?? 0;
    const nextMin = remaining > 0 ? Math.min(30, remaining) : 30;
    setFormMinutes(nextMin);
    const isOffDate = emp && formDate ? isEmployeeOffDay(emp, formDate).isOff : false;
    const nextPlacement: 'awal_shift' | 'akhir_shift' | 'hari_libur' = isOffDate
      ? 'hari_libur'
      : formExtraPlacement === 'hari_libur'
        ? 'akhir_shift'
        : formExtraPlacement;
    setFormExtraPlacement(nextPlacement);
    const bounds = resolveShiftBoundsForDate(newEmpId, formDate);
    const range = computeExtraRangeForPlacement(nextPlacement, nextMin, bounds);
    setFormExtraStart(range.start);
    setFormExtraEnd(range.end);
    setFormDeductionAmount(nextMin * defaultRatePerMinute);
  };

  const handleFormDateChange = (nextDate: string) => {
    setFormDate(nextDate);
    setFormError(null);
    if (formMethod === 'tambahan_jam_kerja' && formEmpId && nextDate) {
      const emp = employees.find((e) => e.id === formEmpId) ?? null;
      const isOffDate = emp ? isEmployeeOffDay(emp, nextDate).isOff : false;
      const nextPlacement: 'awal_shift' | 'akhir_shift' | 'hari_libur' = isOffDate
        ? 'hari_libur'
        : formExtraPlacement === 'hari_libur'
          ? 'akhir_shift'
          : formExtraPlacement;
      setFormExtraPlacement(nextPlacement);
      const bounds = resolveShiftBoundsForDate(formEmpId, nextDate);
      const range = computeExtraRangeForPlacement(
        nextPlacement,
        formMinutes,
        bounds,
        nextPlacement === 'hari_libur' ? formExtraStart || '09:00' : undefined
      );
      setFormExtraStart(range.start);
      setFormExtraEnd(range.end);
    }
  };

  const handlePlacementChange = (placement: 'awal_shift' | 'akhir_shift' | 'hari_libur') => {
    setFormExtraPlacement(placement);
    setFormError(null);
    const bounds = resolveShiftBoundsForDate(formEmpId, formDate);
    const range = computeExtraRangeForPlacement(
      placement,
      formMinutes,
      bounds,
      placement === 'hari_libur' ? '09:00' : undefined
    );
    setFormExtraStart(range.start);
    setFormExtraEnd(range.end);
  };

  const handleMinutesChange = (val: number) => {
    const clean = Math.max(0, Math.round(val));
    setFormMinutes(clean);
    setFormError(null);
    if (formMethod === 'tambahan_jam_kerja' && clean > 0) {
      if (formExtraPlacement === 'hari_libur') {
        const anchorStart = formExtraStart || '09:00';
        setFormExtraStart(anchorStart);
        setFormExtraEnd(addMinutesToTimeStr(anchorStart, clean));
      } else if (formExtraPlacement === 'awal_shift') {
        const anchorEnd = formExtraEnd || selectedFormShiftBounds.shiftStart || '08:00';
        setFormExtraEnd(anchorEnd);
        setFormExtraStart(addMinutesToTimeStr(anchorEnd, -clean));
      } else {
        const anchorStart = formExtraStart || selectedFormShiftBounds.shiftEnd || '17:00';
        setFormExtraStart(anchorStart);
        setFormExtraEnd(addMinutesToTimeStr(anchorStart, clean));
      }
    }
    setFormDeductionAmount(clean * defaultRatePerMinute);
  };

  const handleExtraTimeRangeChange = (nextStart: string, nextEnd: string) => {
    setFormExtraStart(nextStart);
    setFormExtraEnd(nextEnd);
    setFormError(null);
    if (formExtraPlacement !== 'hari_libur') {
      if (
        nextEnd &&
        nextEnd === selectedFormShiftBounds.shiftStart &&
        nextStart !== selectedFormShiftBounds.shiftEnd
      ) {
        setFormExtraPlacement('awal_shift');
      } else if (nextStart && nextStart === selectedFormShiftBounds.shiftEnd) {
        setFormExtraPlacement('akhir_shift');
      }
    }
    const diff = calculateTimeDiffMinutes(nextStart, nextEnd);
    if (diff > 0) {
      setFormMinutes(diff);
      setFormDeductionAmount(diff * defaultRatePerMinute);
    }
  };

  const handleSubmitSettlement = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!formEmpId) {
      setFormError('Pilih karyawan terlebih dahulu.');
      return;
    }
    if (!formDate) {
      setFormError('Tanggal penggantian wajib diisi.');
      return;
    }
    if (!formMinutes || formMinutes <= 0) {
      setFormError('Jumlah menit kekurangan jam yang diganti harus lebih dari 0.');
      return;
    }

    const remaining = selectedFormSummary?.remainingLateMinutes ?? 0;
    if (selectedFormSummary && remaining === 0) {
      setFormError(
        `${selectedFormSummary.employee.name} tidak memiliki sisa tunggakan kekurangan jam pada periode ini.`
      );
      return;
    }
    if (selectedFormSummary && formMinutes > remaining) {
      setFormError(
        `Jumlah menit (${formMinutes} mnt) melebihi sisa kekurangan jam (${remaining} mnt).`
      );
      return;
    }

    setSubmittingSettlement(true);
    try {
      const empName = selectedFormEmployee?.name || 'Karyawan';
      const placementLabel =
        formExtraPlacement === 'hari_libur'
          ? 'di hari libur karyawan'
          : formExtraPlacement === 'awal_shift'
            ? 'di awal shift'
            : 'setelah akhir shift';
      const placementShortLabel =
        formExtraPlacement === 'hari_libur'
          ? 'Hari Libur'
          : formExtraPlacement === 'awal_shift'
            ? 'Awal Shift'
            : 'Akhir Shift';
      const timeRangeDesc =
        formExtraStart && formExtraEnd ? ` (${formExtraStart}–${formExtraEnd})` : '';
      const defaultNote =
        formMethod === 'tambahan_jam_kerja'
          ? `Cicilan penggantian kekurangan jam ${formMinutes} menit ${placementLabel}${timeRangeDesc}`
          : `Penyelesaian kekurangan jam ${formMinutes} menit via potongan gaji (${formatRupiah(
              formDeductionAmount
            )})`;

      await createLateSettlement({
        employeeId: formEmpId,
        yearMonth: selectedMonth,
        date: formDate,
        method: formMethod,
        minutesSettled: formMinutes,
        extraWorkStart:
          formMethod === 'tambahan_jam_kerja' ? formExtraStart || undefined : undefined,
        extraWorkEnd:
          formMethod === 'tambahan_jam_kerja' ? formExtraEnd || undefined : undefined,
        deductionAmount:
          formMethod === 'potongan_gaji' ? formDeductionAmount : undefined,
        notes: formNotes.trim() || defaultNote,
      });

      if (onRefresh) await onRefresh();
      setSettlementModalOpen(false);
      const nextRemaining = Math.max(0, remaining - formMinutes);
      setBannerMessage(
        formMethod === 'tambahan_jam_kerja'
          ? `Ganti kekurangan jam ${empName} sebesar ${formMinutes} menit (${placementShortLabel}${
              formExtraStart && formExtraEnd ? ` · ${formExtraStart}–${formExtraEnd}` : ''
            }) dicatat. Sisa tunggakan: ${nextRemaining} menit.`
          : `Potongan gaji ${empName} untuk ${formMinutes} menit kekurangan jam (${formatRupiah(
              formDeductionAmount
            )}) dicatat. Sisa tunggakan: ${nextRemaining} menit.`
      );
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Gagal menyimpan data ganti keterlambatan.'
      );
    } finally {
      setSubmittingSettlement(false);
    }
  };

  const handleDeleteSettlement = async (settlement: LateSettlement) => {
    if (isSettlementLocked) {
      onRequestFeatureUnlock?.('rekap-penyelesaian');
      return;
    }
    if (!isAttendanceAdmin) {
      setErrorMessage(
        'Mode Biasa hanya dapat melihat laporan. Masuk Mode Admin Absensi untuk menghapus catatan keterlambatan.'
      );
      return;
    }
    setDeletingSettlementId(settlement.id);
    setBannerMessage(null);
    setErrorMessage(null);
    try {
      await deleteLateSettlement(settlement.id);
      if (onRefresh) await onRefresh();
      setBannerMessage(
        `Catatan ganti keterlambatan ${settlement.employeeName} (${settlement.minutesSettled} menit) telah dihapus.`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Gagal menghapus catatan ganti keterlambatan.'
      );
    } finally {
      setDeletingSettlementId(null);
    }
  };

  const handleExportMonthlyCsv = () => {
    if (isReportExportLocked) {
      onRequestFeatureUnlock?.('rekap-ekspor');
      return;
    }
    const header = [
      'Kode',
      'Nama Karyawan',
      'Divisi',
      'Jadwal Libur Mingguan',
      'Hari Kerja Efektif',
      'Hadir',
      'Izin Terlambat',
      'Terlambat',
      'Pulang Cepat',
      'Izin',
      'Tanggal Izin',
      'Sakit (Total)',
      'Sakit dengan surat sakit',
      'Sakit tanpa surat sakit',
      'Tanggal Sakit',
      'Keterangan Sakit',
      'Alpha',
      'Tanggal Alpha',
      'Total Jam Kerja',
      'Lembur (Jam)',
      'Kehadiran (%)',
    ];
    const rows = summaries.map((s) => {
      const sickNoteSummary =
        s.sakitCount === 0
          ? '-'
          : [
              s.sakitWithNoteCount > 0
                ? `Sakit dengan surat sakit (${s.sakitWithNoteCount} hr)`
                : '',
              s.sakitWithoutNoteCount > 0
                ? `Sakit tanpa surat sakit (${s.sakitWithoutNoteCount} hr)`
                : '',
            ]
              .filter(Boolean)
              .join('; ');
      const izinDatesText =
        s.izinRecords.length === 0
          ? '-'
          : s.izinRecords
              .map((r) => (r.notes ? `${r.date} (${r.notes})` : r.date))
              .join('; ');
      const sakitDatesText =
        s.sakitRecords.length === 0
          ? '-'
          : s.sakitRecords
              .map((item) => {
                const tag = item.hasNote ? 'Dengan surat' : 'Tanpa surat';
                const extra = item.record.notes ? ` - ${item.record.notes}` : '';
                return `${item.record.date} (${tag}${extra})`;
              })
              .join('; ');
      const alphaDatesText =
        s.alphaRecords.length === 0
          ? '-'
          : s.alphaRecords
              .map((r) => (r.notes ? `${r.date} (${r.notes})` : r.date))
              .join('; ');
      return [
        s.employee.employeeCode,
        `"${s.employee.name.replace(/"/g, '""')}"`,
        `"${s.employee.department.replace(/"/g, '""')}"`,
        `"${formatOffDaysSummary(s.employee.offDays)}"`,
        s.effectiveWorkDays,
        s.hadirCount,
        s.izinTerlambatCount,
        s.terlambatCount,
        s.pulangCepatCount,
        s.izinCount,
        `"${izinDatesText.replace(/"/g, '""')}"`,
        s.sakitCount,
        s.sakitWithNoteCount,
        s.sakitWithoutNoteCount,
        `"${sakitDatesText.replace(/"/g, '""')}"`,
        `"${sickNoteSummary.replace(/"/g, '""')}"`,
        s.alphaCount,
        `"${alphaDatesText.replace(/"/g, '""')}"`,
        s.totalWorkHours.toFixed(1),
        s.manualOvertimeHours.toFixed(1),
        `${s.attendancePct}%`,
      ];
    });
    const csv = [header.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `rekap-absensi-${selectedMonth}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    recordExportPrintActivity({
      action: 'export_report_csv',
      summary: `Mengekspor CSV Rekap Kehadiran periode ${selectedMonth} (${summaries.length} karyawan, divisi: ${deptFilter}).`,
      entityType: 'attendance_report',
      entityId: selectedMonth,
      entityLabel: `Rekap Kehadiran ${selectedMonth}`,
      metadata: {
        format: 'csv',
        tab: 'kehadiran',
        yearMonth: selectedMonth,
        departmentFilter: deptFilter,
        rowCount: summaries.length,
      },
    });
  };

  const handleExportLatenessCsv = () => {
    if (isReportExportLocked) {
      onRequestFeatureUnlock?.('rekap-ekspor');
      return;
    }
    const summaryHeader = [
      'Kode',
      'Nama Karyawan',
      'Divisi',
      'Shift',
      'Jam Shift',
      'Toleransi (Menit)',
      'Jumlah Kejadian',
      'Total Menit Terlambat',
      'Total Menit Pulang Cepat',
      'Total Kekurangan Jam (Menit)',
      'Rincian Tanggal & Kekurangan',
      'Ganti Tambahan Jam Kerja (Menit)',
      'Potongan Gaji (Menit)',
      'Nominal Potongan Gaji (Rp)',
      'Sisa Tunggakan (Menit)',
      'Status Penyelesaian',
    ];
    const summaryRows = lateEmployeeSummaries.map((s) => {
      const datesText = s.lateLogs
        .map((l) => {
          const parts: string[] = [];
          if (l.lateMinutes > 0) parts.push(`+${l.lateMinutes}m telat`);
          if (l.earlyLeaveMinutes > 0) parts.push(`-${l.earlyLeaveMinutes}m plg cepat`);
          return `${l.record.date} (${parts.join(', ')})`;
        })
        .join('; ');
      return [
        s.employee.employeeCode,
        `"${s.employee.name.replace(/"/g, '""')}"`,
        `"${s.employee.department.replace(/"/g, '""')}"`,
        `"${s.shiftLabel.replace(/"/g, '""')}"`,
        s.shiftTimeLabel,
        s.toleranceMinutes,
        s.lateCount,
        s.totalLateMinutes,
        s.totalEarlyLeaveMinutes,
        s.totalShortageMinutes,
        `"${datesText.replace(/"/g, '""')}"`,
        s.workSettledMinutes,
        s.salarySettledMinutes,
        s.totalDeductionAmount,
        s.remainingLateMinutes,
        s.remainingLateMinutes === 0 ? 'Lunas' : 'Belum Lunas',
      ];
    });

    const settlementHeader = [
      'Tanggal Transaksi',
      'Karyawan',
      'Metode',
      'Menit Diganti',
      'Jam Tambahan',
      'Potongan Gaji (Rp)',
      'Catatan',
    ];
    const settlementRows = monthScopedSettlements.map((st) => [
      st.date,
      `"${st.employeeName.replace(/"/g, '""')}"`,
      st.method === 'tambahan_jam_kerja' ? 'Tambahan Jam Kerja' : 'Potongan Gaji',
      st.minutesSettled,
      st.extraWorkStart && st.extraWorkEnd
        ? `${st.extraWorkStart}-${st.extraWorkEnd}`
        : '-',
      st.deductionAmount || 0,
      `"${(st.notes || '').replace(/"/g, '""')}"`,
    ]);

    const detailHeader = [
      'Tanggal',
      'Kode',
      'Nama Karyawan',
      'Divisi',
      'Nama Shift',
      'Jam Shift',
      'Jam Masuk Aktual',
      'Jam Keluar Aktual',
      'Terlambat (Menit)',
      'Pulang Cepat (Menit)',
      'Total Kekurangan (Menit)',
      'Alasan Terlambat',
      'Foto Bukti',
      'Catatan',
    ];
    const detailRows = lateLogDetails.map((d) => [
      d.record.date,
      d.employee.employeeCode,
      `"${d.employee.name.replace(/"/g, '""')}"`,
      `"${d.employee.department.replace(/"/g, '""')}"`,
      `"${d.shiftName.replace(/"/g, '""')}"`,
      d.shiftStart && d.shiftEnd ? `${d.shiftStart}-${d.shiftEnd}` : '-',
      d.record.checkIn || '-',
      d.record.checkOut || '-',
      d.lateMinutes,
      d.earlyLeaveMinutes,
      d.shortageMinutes,
      `"${(d.record.lateReason || '').replace(/"/g, '""')}"`,
      d.record.lateProofPhoto ? 'Ada Foto' : '-',
      `"${(d.record.notes || '').replace(/"/g, '""')}"`,
    ]);

    const csv = [
      `REKAP RINGKASAN & PENYELESAIAN KETERLAMBATAN / PULANG CEPAT KARYAWAN - ${selectedMonth}`,
      summaryHeader.join(','),
      ...summaryRows.map((r) => r.join(',')),
      '',
      `RIWAYAT CICILAN & POTONGAN GAJI KEKURANGAN JAM - ${selectedMonth}`,
      settlementHeader.join(','),
      ...settlementRows.map((r) => r.join(',')),
      '',
      `RINCIAN LOG TANGGAL TERLAMBAT & PULANG CEPAT - ${selectedMonth}`,
      detailHeader.join(','),
      ...detailRows.map((r) => r.join(',')),
    ].join('\n');

    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `rekap-telat-pulang-cepat-${selectedMonth}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    recordExportPrintActivity({
      action: 'export_report_csv',
      summary: `Mengekspor CSV Rekap Keterlambatan & Pulang Cepat periode ${selectedMonth} (${lateEmployeeSummaries.length} karyawan).`,
      entityType: 'lateness_report',
      entityId: selectedMonth,
      entityLabel: `Rekap Telat ${selectedMonth}`,
      metadata: {
        format: 'csv',
        tab: 'terlambat',
        yearMonth: selectedMonth,
        departmentFilter: deptFilter,
        rowCount: lateEmployeeSummaries.length,
      },
    });
  };

  const handleExportResignedCsv = () => {
    if (isReportExportLocked) {
      onRequestFeatureUnlock?.('rekap-ekspor');
      return;
    }
    const periodLabel =
      resignPeriodMode === 'month' ? selectedMonth : 'semua-riwayat';
    const header = [
      'Kode',
      'Nama Karyawan',
      'Divisi',
      'Jabatan',
      'Tanggal Resign',
      'Keterangan Resign',
      'Status Training',
      'Rentang Data Absensi',
      'Total Hari Hadir (Masuk)',
      'Hadir Tepat',
      'Izin Terlambat',
      'Terlambat (Hari)',
      'Total Telat (Menit)',
      'Pulang Cepat (Hari)',
      'Total Plg Cepat (Menit)',
      'Izin',
      'Sakit (Total)',
      'Sakit Dengan Surat',
      'Sakit Tanpa Surat',
      'Alpha',
      'Libur',
      'Rasio Kehadiran (%)',
      'Total Jam Kerja',
      'Lembur (Jam)',
      'Estimasi Uang Makan (Rp)',
      'Sisa Tunggakan Telat (Menit)',
      'Jumlah SP',
    ];
    const rows = resignedSummaries.map((s) => [
      s.employee.employeeCode,
      `"${s.employee.name.replace(/"/g, '""')}"`,
      `"${s.employee.department.replace(/"/g, '""')}"`,
      `"${s.employee.position.replace(/"/g, '""')}"`,
      s.employee.resignedAt || '-',
      `"${(s.employee.resignReason || '-').replace(/"/g, '""')}"`,
      s.employee.isTraining ? 'Training (Rp 0)' : 'Reguler',
      s.firstRecordDate && s.lastRecordDate
        ? `${s.firstRecordDate} s/d ${s.lastRecordDate}`
        : '-',
      s.totalAttendedDays,
      s.hadirCount,
      s.izinTerlambatCount,
      s.terlambatCount,
      s.totalLateMinutes,
      s.pulangCepatCount,
      s.totalEarlyLeaveMinutes,
      s.izinCount,
      s.sakitCount,
      s.sakitWithNoteCount,
      s.sakitWithoutNoteCount,
      s.alphaCount,
      s.liburCount,
      `${s.attendancePct}%`,
      s.totalWorkHours.toFixed(1),
      s.totalOvertimeHours.toFixed(1),
      s.estimatedMealAllowance,
      s.remainingLateMinutes,
      s.warningLetters.length,
    ]);
    const csv = [header.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `rekap-karyawan-resign-${periodLabel}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    recordExportPrintActivity({
      action: 'export_report_csv',
      summary: `Mengekspor CSV Rincian Karyawan Resign (${resignedSummaries.length} karyawan, periode: ${periodLabel}).`,
      entityType: 'resigned_report',
      entityId: periodLabel,
      entityLabel: `Rekap Karyawan Resign (${periodLabel})`,
      metadata: {
        format: 'csv',
        tab: 'resign',
        periodMode: resignPeriodMode,
        yearMonth: resignPeriodMode === 'month' ? selectedMonth : 'all',
        departmentFilter: deptFilter,
        rowCount: resignedSummaries.length,
      },
    });
  };

  const companyProfile = settings?.companyProfile;
  const companyDisplayName =
    companyProfile?.legalName || settings?.companyName || 'KARYAPRESENSI';

  return (
    <div className="space-y-3.5 sm:space-y-6">
      {/* Print-Only Official Company Letterhead */}
      <div className="hidden print:flex items-center justify-between gap-4 pb-4 border-b-2 border-slate-900">
        <div className="flex items-center gap-4">
          {companyProfile?.logoDataUrl && (
            <img
              src={companyProfile.logoDataUrl}
              alt={companyDisplayName}
              referrerPolicy="no-referrer"
              className="w-14 h-14 object-contain"
            />
          )}
          <div>
            <div className="font-display text-lg font-bold text-slate-950 uppercase">
              {companyDisplayName}
            </div>
            {companyProfile?.address && (
              <div className="text-xs text-slate-700">
                {companyProfile.address}
                {companyProfile.city ? `, ${companyProfile.city}` : ''}
                {companyProfile.postalCode ? ` ${companyProfile.postalCode}` : ''}
              </div>
            )}
            <div className="text-[11px] font-mono text-slate-600">
              {[
                companyProfile?.phone ? `Telp: ${companyProfile.phone}` : '',
                companyProfile?.email,
                companyProfile?.website,
              ]
                .filter(Boolean)
                .join(' · ')}
            </div>
          </div>
        </div>
        <div className="text-right text-xs text-slate-700">
          <div className="font-semibold">Laporan HRD Bulanan</div>
          <div className="font-mono">{formatIndonesianMonth(selectedMonth)}</div>
        </div>
      </div>

      {/* Sub-navigation Tabs + Toolbar */}
      <div className="surface-3d rounded-2xl p-3 sm:p-4 space-y-3 sm:space-y-4 no-print">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-3 pb-2.5 sm:pb-3 border-b border-slate-100">
          <div className="grid grid-cols-3 sm:inline-flex p-1 bg-slate-100 rounded-lg border border-slate-200/80 w-full sm:w-auto gap-1 sm:gap-0">
            <button
              type="button"
              onClick={() => setActiveTab('kehadiran')}
              className={`inline-flex items-center justify-center gap-1 sm:gap-2 px-2 sm:px-3.5 py-2 sm:py-1.5 text-[11px] sm:text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                activeTab === 'kehadiran'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Kehadiran &amp; Lembur</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('terlambat')}
              className={`inline-flex items-center justify-center gap-1 sm:gap-2 px-2 sm:px-3.5 py-2 sm:py-1.5 text-[11px] sm:text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                activeTab === 'terlambat'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
              <span className="truncate">Telat &amp; Plg Cepat</span>
              <span
                className={`font-mono text-[10px] sm:text-[11px] tabular-nums px-1.5 py-0.5 rounded shrink-0 ${
                  lateStats.totalRemainingLateMinutes > 0
                    ? 'bg-amber-100 text-amber-800'
                    : 'bg-slate-200 text-slate-600'
                }`}
              >
                {lateStats.totalLateCount}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('resign')}
              className={`inline-flex items-center justify-center gap-1 sm:gap-2 px-2 sm:px-3.5 py-2 sm:py-1.5 text-[11px] sm:text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                activeTab === 'resign'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <UserX className="w-3.5 h-3.5 text-rose-600 shrink-0" />
              <span className="truncate">Karyawan Resign</span>
              <span
                className={`font-mono text-[10px] sm:text-[11px] tabular-nums px-1.5 py-0.5 rounded shrink-0 ${
                  resignedEmployeesTotal > 0
                    ? 'bg-rose-100 text-rose-800'
                    : 'bg-slate-200 text-slate-600'
                }`}
              >
                {resignedEmployeesTotal}
              </span>
            </button>
          </div>

          <div className="text-[11px] sm:text-xs text-slate-500">
            Periode:{' '}
            <span className="font-semibold text-slate-800">
              {activeTab === 'resign' && resignPeriodMode === 'all'
                ? 'Semua Riwayat (Resign)'
                : formatIndonesianMonth(selectedMonth)}
            </span>
          </div>
        </div>

        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 sm:gap-4">
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 sm:gap-2.5">
            <div>
              <label className="sr-only" htmlFor="month-select">
                Periode Bulan
              </label>
              <input
                id="month-select"
                type="month"
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                className="w-full sm:w-auto px-3 py-2.5 sm:py-2 text-xs font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
            </div>

            <select
              value={deptFilter}
              onChange={(e) => setDeptFilter(e.target.value)}
              aria-label="Filter Divisi"
              className="w-full sm:w-auto px-3 py-2.5 sm:py-2 text-xs border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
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

            {deptFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setDeptFilter('all')}
                className="col-span-2 sm:col-span-1 px-2.5 py-2 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Reset Divisi
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 shrink-0">
            {activeTab === 'terlambat' && isAttendanceAdmin && (
              <button
                type="button"
                onClick={() => openSettlementModal()}
                disabled={lateEmployeeSummaries.length === 0}
                className="col-span-2 sm:col-span-1 inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 sm:py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 cursor-pointer min-h-[40px]"
              >
                {isSettlementLocked ? (
                  <Lock className="w-3.5 h-3.5 text-amber-300" />
                ) : (
                  <Plus className="w-3.5 h-3.5" />
                )}
                <span>Catat Ganti Kurang Jam</span>
              </button>
            )}

            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('matriks')}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 sm:py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer min-h-[40px]"
              >
                <Table2 className="w-3.5 h-3.5" />
                <span>Matriks</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                if (isReportExportLocked) {
                  onRequestFeatureUnlock?.('rekap-ekspor');
                  return;
                }
                recordExportPrintActivity({
                  action: 'print_attendance_matrix',
                  summary: `Mencetak / menyimpan PDF Laporan ${
                    activeTab === 'kehadiran'
                      ? 'Rekap Kehadiran'
                      : activeTab === 'terlambat'
                      ? 'Keterlambatan & Pulang Cepat'
                      : 'Karyawan Resign'
                  } periode ${
                    activeTab === 'resign' && resignPeriodMode === 'all'
                      ? 'Semua Riwayat'
                      : selectedMonth
                  }.`,
                  entityType: 'attendance_report',
                  entityId:
                    activeTab === 'resign' && resignPeriodMode === 'all'
                      ? 'resign-all'
                      : selectedMonth,
                  entityLabel: `Laporan ${activeTab} ${selectedMonth}`,
                  metadata: {
                    format: 'print',
                    tab: activeTab,
                    yearMonth:
                      activeTab === 'resign' && resignPeriodMode === 'all'
                        ? 'all'
                        : selectedMonth,
                    departmentFilter: deptFilter,
                  },
                });
                window.print();
              }}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 sm:py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer min-h-[40px]"
            >
              {isReportExportLocked ? (
                <Lock className="w-3.5 h-3.5 text-amber-600" />
              ) : (
                <Printer className="w-3.5 h-3.5" />
              )}
              <span>Cetak / PDF</span>
            </button>

            {activeTab === 'kehadiran' ? (
              <button
                type="button"
                onClick={handleExportMonthlyCsv}
                disabled={summaries.length === 0}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 sm:py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 cursor-pointer min-h-[40px]"
              >
                {isReportExportLocked ? (
                  <Lock className="w-3.5 h-3.5 text-amber-600" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span>Ekspor CSV</span>
              </button>
            ) : activeTab === 'terlambat' ? (
              <button
                type="button"
                onClick={handleExportLatenessCsv}
                disabled={lateLogDetails.length === 0 && monthScopedSettlements.length === 0}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 sm:py-2 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg hover:bg-amber-100 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 cursor-pointer min-h-[40px]"
              >
                {isReportExportLocked ? (
                  <Lock className="w-3.5 h-3.5 text-amber-600" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span>CSV Telat</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleExportResignedCsv}
                disabled={resignedSummaries.length === 0}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 sm:py-2 text-xs font-medium text-rose-800 bg-rose-50 border border-rose-200 rounded-lg hover:bg-rose-100 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 cursor-pointer min-h-[40px]"
              >
                {isReportExportLocked ? (
                  <Lock className="w-3.5 h-3.5 text-amber-600" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span>CSV Resign</span>
              </button>
            )}

            <button
              type="button"
              disabled={exportingExcel || scopedEmployees.length === 0}
              onClick={async () => {
                if (isReportExportLocked) {
                  onRequestFeatureUnlock?.('rekap-ekspor');
                  return;
                }
                setExportingExcel(true);
                setErrorMessage(null);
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
                    mealAllowancePerDay: settings?.mealAllowancePerDay ?? 10000,
                    matrixColors: settings?.matrixColors,
                  });
                  recordExportPrintActivity({
                    action: 'export_attendance_excel',
                    summary: `Mengekspor Excel Laporan Kehadiran periode ${selectedMonth} (${scopedEmployees.length} karyawan, divisi: ${deptFilter}).`,
                    entityType: 'attendance_report',
                    entityId: selectedMonth,
                    entityLabel: `Laporan Excel ${selectedMonth}`,
                    metadata: {
                      format: 'xlsx',
                      yearMonth: selectedMonth,
                      departmentFilter: deptFilter,
                      employeeCount: scopedEmployees.length,
                    },
                  });
                } catch (err) {
                  setErrorMessage(
                    err instanceof Error
                      ? err.message
                      : 'Gagal mengekspor laporan absensi ke Excel.'
                  );
                } finally {
                  setExportingExcel(false);
                }
              }}
              className="col-span-2 sm:col-span-1 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 sm:py-2 text-xs font-semibold text-white bg-gradient-to-b from-emerald-600 to-emerald-700 rounded-xl hover:from-emerald-500 hover:to-emerald-600 shadow-[0_2px_0_#065f46,0_6px_12px_-4px_rgba(5,150,105,0.35)] disabled:opacity-40 transition-all whitespace-nowrap shrink-0 cursor-pointer min-h-[40px]"
            >
              {isReportExportLocked ? (
                <Lock className="w-3.5 h-3.5 text-amber-300" />
              ) : (
                <FileSpreadsheet className="w-3.5 h-3.5" />
              )}
              <span>{exportingExcel ? 'Menyiapkan...' : 'Ekspor Excel (.xlsx)'}</span>
            </button>
          </div>
        </div>
      </div>

      {!isAttendanceAdmin && (
        <ReadOnlyModeBanner
          areaLabel="rekapitulasi kehadiran & catatan keterlambatan"
          onRequestAttendanceAdmin={onRequestAttendanceAdmin}
        />
      )}

      {bannerMessage && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-3 rounded-xl text-xs font-medium flex items-center justify-between gap-3 no-print">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{bannerMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setBannerMessage(null)}
            className="text-emerald-700 hover:text-emerald-900 cursor-pointer"
            aria-label="Tutup notifikasi"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {errorMessage && (
        <div className="bg-red-50 border border-red-200 text-red-800 px-4 py-3 rounded-xl text-xs font-medium flex items-center justify-between gap-3 no-print">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{errorMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorMessage(null)}
            className="text-red-700 hover:text-red-900 cursor-pointer"
            aria-label="Tutup error"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {activeTab === 'kehadiran' ? (
        <>
          {/* Print Header & 3D Summary Banner */}
          <div className="surface-3d-dark rounded-2xl p-4 sm:p-5 text-white print:text-slate-900 print:border print:border-slate-300 relative overflow-hidden">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-20 -right-16 w-64 h-64 rounded-full bg-blue-500/15 blur-3xl print:hidden"
            />
            <div className="relative flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-4 border-b border-slate-800 print:border-slate-200">
              <div>
                <h2 className="font-display text-base sm:text-lg font-bold text-white print:text-slate-900 tracking-tight">
                  Laporan Rekapitulasi Kehadiran &amp; Lembur — {formatIndonesianMonth(selectedMonth)}
                </h2>
                <p className="text-xs text-slate-400 print:text-slate-600 mt-0.5">
                  Hari kerja efektif dihitung otomatis berdasarkan hari libur individu masing-masing karyawan
                </p>
              </div>
              <span className="font-mono text-xs text-sky-300 print:text-slate-800 font-semibold tabular-nums px-2.5 py-1 rounded-lg bg-slate-900/80 print:bg-slate-100 border border-slate-800 print:border-slate-200 self-start sm:self-auto">
                {summaries.length} Karyawan
              </span>
            </div>

            <div className="relative mt-3.5 sm:mt-4 grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
              <Tilt3DCard className="surface-3d rounded-2xl p-3 sm:p-4 text-slate-900">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] sm:text-xs font-semibold text-slate-500 truncate">Total Kehadiran</span>
                  <span className="icon-cube-3d w-7 h-7 rounded-lg bg-gradient-to-br from-emerald-500 to-teal-700 text-white flex items-center justify-center shrink-0">
                    <Users className="w-3.5 h-3.5" />
                  </span>
                </div>
                <div className="mt-2 font-mono text-lg sm:text-2xl font-bold text-slate-900 tabular-nums">
                  {aggregate.totalPresent} <span className="text-[11px] sm:text-xs font-normal text-slate-500">hari</span>
                </div>
              </Tilt3DCard>
              <Tilt3DCard className="surface-3d rounded-2xl p-3 sm:p-4 text-slate-900">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] sm:text-xs font-semibold text-slate-500 truncate">Telat &amp; Plg Cepat</span>
                  <span className="icon-cube-3d w-7 h-7 rounded-lg bg-gradient-to-br from-amber-500 to-orange-600 text-white flex items-center justify-center shrink-0">
                    <AlertTriangle className="w-3.5 h-3.5" />
                  </span>
                </div>
                <div className="mt-2 font-mono text-lg sm:text-2xl font-bold text-amber-700 tabular-nums">
                  {aggregate.totalLate + aggregate.totalPulangCepat}{' '}
                  <span className="text-[11px] sm:text-xs font-normal text-slate-500">kali</span>
                </div>
                {(aggregate.totalPulangCepat > 0 || aggregate.totalIzinTerlambat > 0) && (
                  <div className="mt-1 text-[10.5px] sm:text-[11px] font-medium text-slate-600 font-mono tabular-nums truncate">
                    {aggregate.totalPulangCepat > 0 && (
                      <span className="text-orange-700">PC {aggregate.totalPulangCepat}x</span>
                    )}
                    {aggregate.totalPulangCepat > 0 && aggregate.totalIzinTerlambat > 0 && ' · '}
                    {aggregate.totalIzinTerlambat > 0 && (
                      <span className="text-teal-700">Izin {aggregate.totalIzinTerlambat}x</span>
                    )}
                  </div>
                )}
              </Tilt3DCard>
              <Tilt3DCard className="surface-3d rounded-2xl p-3 sm:p-4 text-slate-900">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] sm:text-xs font-semibold text-slate-500 truncate">Jam Kerja</span>
                  <span className="icon-cube-3d w-7 h-7 rounded-lg bg-gradient-to-br from-slate-700 to-slate-900 text-white flex items-center justify-center shrink-0">
                    <Clock className="w-3.5 h-3.5" />
                  </span>
                </div>
                <div className="mt-2 font-mono text-lg sm:text-2xl font-bold text-slate-900 tabular-nums">
                  {aggregate.totalWorkHours.toFixed(1)}{' '}
                  <span className="text-[11px] sm:text-xs font-normal text-slate-500">jam</span>
                </div>
              </Tilt3DCard>
              <Tilt3DCard className="surface-3d rounded-2xl p-3 sm:p-4 text-slate-900">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] sm:text-xs font-semibold text-slate-500 truncate">Total Lembur</span>
                  <span className="icon-cube-3d w-7 h-7 rounded-lg bg-gradient-to-br from-blue-500 to-indigo-700 text-white flex items-center justify-center shrink-0">
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                  </span>
                </div>
                <div className="mt-2 font-mono text-lg sm:text-2xl font-bold text-blue-700 tabular-nums">
                  {aggregate.totalOtHours.toFixed(1)}{' '}
                  <span className="text-[11px] sm:text-xs font-normal text-slate-500">jam</span>
                </div>
              </Tilt3DCard>
            </div>

            <div className="relative mt-3 pt-3 border-t border-slate-800/80 print:border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-300 print:text-slate-700">
                Rincian Ketidakhadiran — Sakit, Izin &amp; Alpha ({formatIndonesianMonth(selectedMonth)}):
              </span>
              <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums">
                <span className="px-2.5 py-1 rounded-lg bg-emerald-950/70 print:bg-emerald-50 border border-emerald-700/60 print:border-emerald-200 text-emerald-300 print:text-emerald-800">
                  Sakit (Surat): <strong>{aggregate.totalSakitWithNote} hr</strong>
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-amber-950/70 print:bg-amber-50 border border-amber-700/60 print:border-amber-200 text-amber-300 print:text-amber-800">
                  Sakit (Tanpa Surat): <strong>{aggregate.totalSakitWithoutNote} hr</strong>
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-slate-900/90 print:bg-slate-100 border border-slate-700/80 print:border-slate-300 text-sky-300 print:text-sky-900">
                  Izin: <strong>{aggregate.totalIzin} hr</strong>
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-rose-950/80 print:bg-rose-50 border border-rose-700/70 print:border-rose-200 text-rose-300 print:text-rose-800">
                  Alpha: <strong>{aggregate.totalAlpha} hr</strong>
                </span>
              </div>
            </div>
          </div>

          {/* Monthly Attendance Table */}
          <div className="surface-3d rounded-2xl overflow-hidden">
            {loading ? (
              <div className="p-6 space-y-3">
                {[1, 2, 3, 4].map((r) => (
                  <div key={r} className="h-10 bg-slate-100 rounded animate-pulse" />
                ))}
              </div>
            ) : summaries.length === 0 ? (
              <div className="py-14 px-6 text-center text-sm text-slate-500">
                Belum ada data karyawan untuk periode ini.
              </div>
            ) : (
              <>
                {/* Quick Expand/Collapse Toolbar when employees have Sakit/Izin/Alpha */}
                {employeesWithAbsence.length > 0 && (
                  <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 no-print">
                    <div className="flex items-center gap-2 text-xs text-slate-600">
                      <CalendarDays className="w-4 h-4 text-indigo-600 shrink-0" />
                      <span>
                        <strong>{employeesWithAbsence.length}</strong> karyawan memiliki catatan Sakit, Izin, atau Alpha bulan ini. Klik baris atau tombol <strong>Tanggal</strong> untuk lihat rincian tanggal.
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedAbsenceEmpIds(
                            new Set(employeesWithAbsence.map((e) => e.employee.id))
                          )
                        }
                        className="px-2.5 py-1 text-[11px] font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-md hover:bg-indigo-100 cursor-pointer"
                      >
                        Buka Semua Tanggal
                      </button>
                      {expandedAbsenceEmpIds.size > 0 && (
                        <button
                          type="button"
                          onClick={() => setExpandedAbsenceEmpIds(new Set())}
                          className="px-2.5 py-1 text-[11px] font-semibold text-slate-600 bg-white border border-slate-200 rounded-md hover:bg-slate-100 cursor-pointer"
                        >
                          Tutup Semua
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* Mobile Card List (< md) */}
                <div className="md:hidden divide-y divide-slate-100">
                  {summaries.map((row) => {
                    const isAbsenceExpanded = expandedAbsenceEmpIds.has(row.employee.id);
                    return (
                    <div key={row.employee.id} className="p-4 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-slate-900 truncate">
                            {row.employee.name}
                          </div>
                          <div className="text-xs text-slate-500 truncate">
                            <span className="font-mono">{row.employee.employeeCode}</span> ·{' '}
                            {row.employee.department}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            Libur: {formatOffDaysSummary(row.employee.offDays)}
                          </div>
                        </div>
                        <span className="px-2 py-1 text-xs font-mono font-bold rounded-md bg-slate-900 text-white tabular-nums shrink-0">
                          {row.attendancePct}%
                        </span>
                      </div>

                      <div className="grid grid-cols-4 gap-1.5 text-center">
                        <div className="p-2 rounded-lg bg-slate-50 border border-slate-200/70">
                          <div className="text-[10px] text-slate-500">Wajib</div>
                          <div className="font-mono text-xs font-semibold text-slate-800 tabular-nums">
                            {row.effectiveWorkDays}h
                          </div>
                        </div>
                        <div className="p-2 rounded-lg bg-emerald-50/70 border border-emerald-200/70">
                          <div className="text-[10px] text-emerald-700">Hadir</div>
                          <div className="font-mono text-xs font-bold text-emerald-800 tabular-nums">
                            {row.hadirCount}
                          </div>
                        </div>
                        <div className="p-2 rounded-lg bg-amber-50/70 border border-amber-200/70">
                          <div className="text-[10px] text-amber-800">Telat</div>
                          <div className="font-mono text-xs font-bold text-amber-800 tabular-nums">
                            {row.terlambatCount}
                          </div>
                        </div>
                        <div className="p-2 rounded-lg bg-red-50/70 border border-red-200/70">
                          <div className="text-[10px] text-red-700">Alpha</div>
                          <div className="font-mono text-xs font-bold text-red-700 tabular-nums">
                            {row.alphaCount}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-600 tabular-nums pt-0.5">
                        <span>
                          Plg Cepat: <strong className="text-orange-700">{row.pulangCepatCount}</strong> · Izin Telat: <strong className="text-teal-700">{row.izinTerlambatCount}</strong> · Izin: <strong className="text-sky-700">{row.izinCount}</strong> · Sakit: <strong className="text-indigo-700">{row.sakitCount}</strong>
                        </span>
                        <span>
                          Kerja: <strong>{row.totalWorkHours.toFixed(1)}j</strong> · Lembur: <strong className="text-blue-700">{row.manualOvertimeHours.toFixed(1)}j</strong>
                        </span>
                      </div>

                      {row.sakitCount > 0 && (
                        <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-2.5 py-2 space-y-1.5">
                          <div className="text-[11px] font-semibold text-slate-700">
                            Keterangan Sakit:
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {row.sakitWithNoteCount > 0 && (
                              <span className="inline-flex items-center px-2 py-0.5 text-[11px] font-semibold rounded bg-emerald-50 text-emerald-800 border border-emerald-200">
                                Sakit dengan surat sakit ({row.sakitWithNoteCount} hr)
                              </span>
                            )}
                            {row.sakitWithoutNoteCount > 0 && (
                              <span className="inline-flex items-center px-2 py-0.5 text-[11px] font-semibold rounded bg-amber-50 text-amber-800 border border-amber-200">
                                Sakit tanpa surat sakit ({row.sakitWithoutNoteCount} hr)
                              </span>
                            )}
                          </div>
                        </div>
                      )}

                      {row.absenceTotalCount > 0 && (
                        <div>
                          <button
                            type="button"
                            onClick={() => toggleExpandAbsenceEmp(row.employee.id)}
                            className="no-print inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-700 hover:text-indigo-900 py-1 cursor-pointer"
                          >
                            {isAbsenceExpanded ? (
                              <>
                                <ChevronUp className="w-3.5 h-3.5" />
                                <span>Tutup rincian tanggal ({row.absenceTotalCount} hr)</span>
                              </>
                            ) : (
                              <>
                                <ChevronDown className="w-3.5 h-3.5" />
                                <span>Lihat tanggal Sakit, Izin &amp; Alpha ({row.absenceTotalCount} hr)</span>
                              </>
                            )}
                          </button>

                          {isAbsenceExpanded && (
                            <div className="mt-2 space-y-2.5 bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs">
                              {row.sakitRecords.length > 0 && (
                                <div className="space-y-1">
                                  <div className="font-semibold text-indigo-900 flex items-center justify-between">
                                    <span>Sakit ({row.sakitCount} hari)</span>
                                  </div>
                                  <div className="space-y-1">
                                    {row.sakitRecords.map((item) => (
                                      <div
                                        key={item.record.id}
                                        className="bg-white border border-indigo-200/70 rounded-lg px-2.5 py-1.5 flex items-start justify-between gap-2"
                                      >
                                        <div className="min-w-0">
                                          <div className="font-mono font-semibold text-slate-900">
                                            {formatIndonesianDate(item.record.date)}
                                          </div>
                                          <div className="text-[11px] text-slate-600 mt-0.5">
                                            <span
                                              className={`inline-block px-1.5 py-0.2 rounded font-semibold mr-1.5 ${
                                                item.hasNote
                                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                                  : 'bg-amber-50 text-amber-800 border border-amber-200'
                                              }`}
                                            >
                                              {item.hasNote ? 'Dengan Surat Sakit' : 'Tanpa Surat Sakit'}
                                            </span>
                                            {item.record.notes ? item.record.notes : ''}
                                          </div>
                                        </div>
                                        {item.hasNote && (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              setPhotoPreviewModal({
                                                title: `Surat Sakit · ${row.employee.name}`,
                                                subtitle: `${formatIndonesianDate(item.record.date)} · Sakit dengan surat sakit`,
                                                reason: item.record.notes || 'Sakit dengan surat sakit',
                                                photoUrl: item.record.sickNotePhoto!,
                                              })
                                            }
                                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-sky-800 bg-sky-50 border border-sky-200 rounded-md hover:bg-sky-100 shrink-0 cursor-pointer"
                                          >
                                            <FileText className="w-3 h-3" />
                                            <span>Surat</span>
                                          </button>
                                        )}
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              )}

                              {row.izinRecords.length > 0 && (
                                <div className="space-y-1">
                                  <div className="font-semibold text-sky-900">
                                    Izin ({row.izinCount} hari)
                                  </div>
                                  <div className="space-y-1">
                                    {row.izinRecords.map((rec) => (
                                      <div
                                        key={rec.id}
                                        className="bg-white border border-sky-200/70 rounded-lg px-2.5 py-1.5"
                                      >
                                        <div className="font-mono font-semibold text-slate-900">
                                          {formatIndonesianDate(rec.date)}
                                        </div>
                                        <div className="text-[11px] text-slate-600 mt-0.5">
                                          {rec.notes || 'Tanpa keterangan tambahan'}
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              )}

                              {row.alphaRecords.length > 0 && (
                                <div className="space-y-1">
                                  <div className="font-semibold text-rose-900">
                                    Alpha ({row.alphaCount} hari)
                                  </div>
                                  <div className="space-y-1">
                                    {row.alphaRecords.map((rec) => (
                                      <div
                                        key={rec.id}
                                        className="bg-white border border-rose-200/70 rounded-lg px-2.5 py-1.5"
                                      >
                                        <div className="font-mono font-semibold text-slate-900">
                                          {formatIndonesianDate(rec.date)}
                                        </div>
                                        <div className="text-[11px] text-slate-600 mt-0.5">
                                          {rec.notes || 'Tanpa keterangan / tidak hadir'}
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                    );
                  })}
                </div>

                {/* Desktop Table (>= md) */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-500">
                        <th className="py-3 px-4">Karyawan</th>
                        <th className="py-3 px-4">Hari Libur</th>
                        <th className="py-3 px-3 text-right">Wajib Kerja</th>
                        <th className="py-3 px-3 text-right">Hadir</th>
                        <th className="py-3 px-3 text-right">Izin Telat</th>
                        <th className="py-3 px-3 text-right">Terlambat</th>
                        <th className="py-3 px-3 text-right">Plg Cepat</th>
                        <th className="py-3 px-3 text-right">Izin/Sakit</th>
                        <th className="py-3 px-4">Keterangan Sakit</th>
                        <th className="py-3 px-3 text-right">Alpha</th>
                        <th className="py-3 px-3 text-right">Jam Kerja</th>
                        <th className="py-3 px-3 text-right">Lembur</th>
                        <th className="py-3 px-3 text-right">Rasio Hadir</th>
                        <th className="py-3 px-4 text-right no-print">Tanggal</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-sm">
                      {summaries.map((row) => {
                        const isAbsenceExpanded = expandedAbsenceEmpIds.has(row.employee.id);
                        return (
                        <React.Fragment key={row.employee.id}>
                        <tr
                          className={`transition-colors ${
                            isAbsenceExpanded ? 'bg-indigo-50/40' : 'hover:bg-slate-50/70'
                          }`}
                        >
                          <td className="py-3 px-4">
                            <div className="font-medium text-slate-900">{row.employee.name}</div>
                            <div className="text-xs text-slate-500">
                              <span className="font-mono">{row.employee.employeeCode}</span> ·{' '}
                              {row.employee.department}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-600">
                            {formatOffDaysSummary(row.employee.offDays)}
                          </td>
                          <td className="py-3 px-3 text-right font-mono text-xs text-slate-700 tabular-nums">
                            {row.effectiveWorkDays} hr
                          </td>
                          <td className="py-3 px-3 text-right font-mono text-xs font-semibold text-emerald-700 tabular-nums">
                            {row.hadirCount}
                          </td>
                          <td className="py-3 px-3 text-right font-mono text-xs font-semibold text-teal-700 tabular-nums">
                            {row.izinTerlambatCount}
                          </td>
                          <td className="py-3 px-3 text-right font-mono text-xs text-amber-700 tabular-nums">
                            {row.terlambatCount}
                          </td>
                          <td className="py-3 px-3 text-right font-mono text-xs font-semibold text-orange-700 tabular-nums">
                            {row.pulangCepatCount}
                          </td>
                          <td
                            className="py-3 px-3 text-right font-mono text-xs text-sky-700 tabular-nums"
                            title={`Izin: ${row.izinCount} hr · Sakit: ${row.sakitCount} hr`}
                          >
                            {row.izinSakitCount > 0 ? (
                              <button
                                type="button"
                                onClick={() => toggleExpandAbsenceEmp(row.employee.id)}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-50 hover:bg-sky-100 text-sky-800 border border-sky-200 font-semibold cursor-pointer"
                                title={`Klik untuk lihat rincian tanggal Izin (${row.izinCount}) & Sakit (${row.sakitCount})`}
                              >
                                <span>{row.izinSakitCount}</span>
                              </button>
                            ) : (
                              0
                            )}
                          </td>
                          <td className="py-3 px-4">
                            {row.sakitCount === 0 ? (
                              <span className="text-xs text-slate-400">—</span>
                            ) : (
                              <div className="space-y-1">
                                {row.sakitWithNoteCount > 0 && (
                                  <div className="flex flex-wrap items-center gap-1">
                                    <span className="inline-flex items-center px-2 py-0.5 text-[11px] font-semibold rounded bg-emerald-50 text-emerald-800 border border-emerald-200 whitespace-nowrap">
                                      Sakit dengan surat sakit ({row.sakitWithNoteCount} hr)
                                    </span>
                                    {row.sakitRecords
                                      .filter((item) => item.hasNote)
                                      .map((item) => (
                                        <button
                                          key={item.record.id}
                                          type="button"
                                          onClick={() =>
                                            setPhotoPreviewModal({
                                              title: `Surat Sakit · ${row.employee.name}`,
                                              subtitle: `${formatIndonesianDate(item.record.date)} · Sakit dengan surat sakit`,
                                              reason: item.record.notes || 'Sakit dengan surat sakit',
                                              photoUrl: item.record.sickNotePhoto!,
                                            })
                                          }
                                          title={`Lihat foto surat sakit tanggal ${item.record.date}`}
                                          className="no-print inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold text-sky-800 bg-sky-50 border border-sky-200 rounded hover:bg-sky-100 cursor-pointer"
                                        >
                                          <FileText className="w-3 h-3" />
                                          <span>{item.record.date.slice(8, 10)}/{item.record.date.slice(5, 7)}</span>
                                        </button>
                                      ))}
                                  </div>
                                )}
                                {row.sakitWithoutNoteCount > 0 && (
                                  <div>
                                    <span className="inline-flex items-center px-2 py-0.5 text-[11px] font-semibold rounded bg-amber-50 text-amber-800 border border-amber-200 whitespace-nowrap">
                                      Sakit tanpa surat sakit ({row.sakitWithoutNoteCount} hr)
                                    </span>
                                  </div>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-3 text-right font-mono text-xs text-red-700 tabular-nums">
                            {row.alphaCount > 0 ? (
                              <button
                                type="button"
                                onClick={() => toggleExpandAbsenceEmp(row.employee.id)}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-semibold cursor-pointer"
                                title="Klik untuk lihat tanggal Alpha"
                              >
                                <span>{row.alphaCount}</span>
                              </button>
                            ) : (
                              0
                            )}
                          </td>
                          <td className="py-3 px-3 text-right font-mono text-xs text-slate-800 tabular-nums">
                            {row.totalWorkHours.toFixed(1)} j
                          </td>
                          <td className="py-3 px-3 text-right font-mono text-xs font-semibold text-blue-700 tabular-nums">
                            {row.manualOvertimeHours.toFixed(1)} j
                          </td>
                          <td className="py-3 px-3 text-right font-mono text-xs font-semibold text-slate-900 tabular-nums">
                            {row.attendancePct}%
                          </td>
                          <td className="py-3 px-4 text-right no-print">
                            {row.absenceTotalCount > 0 ? (
                              <button
                                type="button"
                                onClick={() => toggleExpandAbsenceEmp(row.employee.id)}
                                className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
                                  isAbsenceExpanded
                                    ? 'bg-indigo-700 text-white border-indigo-700'
                                    : 'bg-white text-indigo-700 border-indigo-200 hover:bg-indigo-50'
                                }`}
                              >
                                <span>{isAbsenceExpanded ? 'Tutup' : `Detail (${row.absenceTotalCount})`}</span>
                                {isAbsenceExpanded ? (
                                  <ChevronUp className="w-3 h-3" />
                                ) : (
                                  <ChevronDown className="w-3 h-3" />
                                )}
                              </button>
                            ) : (
                              <span className="text-xs text-slate-300">—</span>
                            )}
                          </td>
                        </tr>

                        {isAbsenceExpanded && row.absenceTotalCount > 0 && (
                          <tr className="bg-slate-50/90">
                            <td colSpan={14} className="px-5 py-4 border-t border-indigo-100">
                              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                                <div className="text-xs font-semibold text-slate-800 flex items-center gap-2">
                                  <CalendarDays className="w-4 h-4 text-indigo-600" />
                                  <span>
                                    Rincian Tanggal Sakit, Izin &amp; Alpha ·{' '}
                                    <span className="text-indigo-700">{row.employee.name}</span>
                                  </span>
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono tabular-nums">
                                  <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 font-semibold">
                                    Sakit: {row.sakitCount} hr
                                  </span>
                                  <span className="px-2 py-0.5 rounded bg-sky-50 text-sky-800 border border-sky-200 font-semibold">
                                    Izin: {row.izinCount} hr
                                  </span>
                                  <span className="px-2 py-0.5 rounded bg-rose-50 text-rose-800 border border-rose-200 font-semibold">
                                    Alpha: {row.alphaCount} hr
                                  </span>
                                </div>
                              </div>

                              <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 text-xs">
                                {/* Sakit List */}
                                <div className="rounded-xl border border-indigo-200/80 bg-white p-3 space-y-2">
                                  <div className="flex items-center justify-between border-b border-indigo-100 pb-1.5">
                                    <span className="font-semibold text-indigo-950">
                                      Sakit ({row.sakitCount} hari)
                                    </span>
                                  </div>
                                  {row.sakitRecords.length === 0 ? (
                                    <p className="text-[11px] text-slate-400">Tidak ada tanggal sakit.</p>
                                  ) : (
                                    <ul className="space-y-1.5">
                                      {row.sakitRecords.map((item) => (
                                        <li
                                          key={item.record.id}
                                          className="p-2 rounded-lg bg-indigo-50/40 border border-indigo-100 flex items-start justify-between gap-2"
                                        >
                                          <div className="min-w-0">
                                            <div className="font-mono font-semibold text-slate-900">
                                              {formatIndonesianDate(item.record.date)}
                                            </div>
                                            <div className="text-[11px] text-slate-600 mt-0.5 flex flex-wrap items-center gap-1.5">
                                              <span
                                                className={`px-1.5 py-0.2 rounded font-semibold ${
                                                  item.hasNote
                                                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                                    : 'bg-amber-50 text-amber-800 border border-amber-200'
                                                }`}
                                              >
                                                {item.hasNote ? 'Dengan Surat Sakit' : 'Tanpa Surat Sakit'}
                                              </span>
                                              {item.record.notes && (
                                                <span className="break-words">{item.record.notes}</span>
                                              )}
                                            </div>
                                          </div>
                                          {item.hasNote && (
                                            <button
                                              type="button"
                                              onClick={() =>
                                                setPhotoPreviewModal({
                                                  title: `Surat Sakit · ${row.employee.name}`,
                                                  subtitle: `${formatIndonesianDate(item.record.date)} · Sakit dengan surat sakit`,
                                                  reason: item.record.notes || 'Sakit dengan surat sakit',
                                                  photoUrl: item.record.sickNotePhoto!,
                                                })
                                              }
                                              className="no-print inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-sky-800 bg-sky-50 border border-sky-200 rounded hover:bg-sky-100 shrink-0 cursor-pointer"
                                            >
                                              <FileText className="w-3 h-3" />
                                              <span>Surat</span>
                                            </button>
                                          )}
                                        </li>
                                      ))}
                                    </ul>
                                  )}
                                </div>

                                {/* Izin List */}
                                <div className="rounded-xl border border-sky-200/80 bg-white p-3 space-y-2">
                                  <div className="flex items-center justify-between border-b border-sky-100 pb-1.5">
                                    <span className="font-semibold text-sky-950">
                                      Izin ({row.izinCount} hari)
                                    </span>
                                  </div>
                                  {row.izinRecords.length === 0 ? (
                                    <p className="text-[11px] text-slate-400">Tidak ada tanggal izin.</p>
                                  ) : (
                                    <ul className="space-y-1.5">
                                      {row.izinRecords.map((rec) => (
                                        <li
                                          key={rec.id}
                                          className="p-2 rounded-lg bg-sky-50/40 border border-sky-100"
                                        >
                                          <div className="font-mono font-semibold text-slate-900">
                                            {formatIndonesianDate(rec.date)}
                                          </div>
                                          <div className="text-[11px] text-slate-600 mt-0.5 break-words">
                                            {rec.notes || 'Izin tercatat tanpa catatan tambahan'}
                                          </div>
                                        </li>
                                      ))}
                                    </ul>
                                  )}
                                </div>

                                {/* Alpha List */}
                                <div className="rounded-xl border border-rose-200/80 bg-white p-3 space-y-2">
                                  <div className="flex items-center justify-between border-b border-rose-100 pb-1.5">
                                    <span className="font-semibold text-rose-950">
                                      Alpha ({row.alphaCount} hari)
                                    </span>
                                  </div>
                                  {row.alphaRecords.length === 0 ? (
                                    <p className="text-[11px] text-slate-400">Tidak ada tanggal alpha.</p>
                                  ) : (
                                    <ul className="space-y-1.5">
                                      {row.alphaRecords.map((rec) => (
                                        <li
                                          key={rec.id}
                                          className="p-2 rounded-lg bg-rose-50/40 border border-rose-100"
                                        >
                                          <div className="font-mono font-semibold text-slate-900">
                                            {formatIndonesianDate(rec.date)}
                                          </div>
                                          <div className="text-[11px] text-slate-600 mt-0.5 break-words">
                                            {rec.notes || 'Tidak hadir tanpa keterangan'}
                                          </div>
                                        </li>
                                      ))}
                                    </ul>
                                  )}
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                        </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>

          {/* Dedicated Chronological Absence Detail Table: Sakit, Izin & Alpha */}
          <div className="surface-3d rounded-2xl overflow-hidden">
            <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 flex flex-col gap-3">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <div>
                  <h3 className="font-display text-sm font-semibold text-slate-900 flex items-center gap-2">
                    <CalendarDays className="w-4 h-4 text-indigo-600 shrink-0" />
                    <span>Rincian Log Tanggal Sakit, Izin &amp; Alpha</span>
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Daftar tanggal detail karyawan yang berstatus Sakit, Izin, atau Alpha pada periode{' '}
                    <span className="font-semibold text-slate-700">
                      {formatIndonesianMonth(selectedMonth)}
                    </span>
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] tabular-nums">
                  <span className="px-2 py-1 rounded-md bg-indigo-50 text-indigo-800 border border-indigo-200 font-semibold">
                    Sakit: {aggregate.totalSakit} hr
                  </span>
                  <span className="px-2 py-1 rounded-md bg-sky-50 text-sky-800 border border-sky-200 font-semibold">
                    Izin: {aggregate.totalIzin} hr
                  </span>
                  <span className="px-2 py-1 rounded-md bg-rose-50 text-rose-800 border border-rose-200 font-semibold">
                    Alpha: {aggregate.totalAlpha} hr
                  </span>
                </div>
              </div>

              {absenceLogDetails.length > 0 && (
                <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 no-print">
                  <div className="inline-flex flex-wrap p-1 bg-slate-100 rounded-lg border border-slate-200/80 gap-1">
                    {(
                      [
                        { id: 'all', label: `Semua (${absenceLogDetails.length})` },
                        { id: 'sakit', label: `Sakit (${aggregate.totalSakit})` },
                        { id: 'izin', label: `Izin (${aggregate.totalIzin})` },
                        { id: 'alpha', label: `Alpha (${aggregate.totalAlpha})` },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setAbsenceStatusFilter(tab.id)}
                        className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer ${
                          absenceStatusFilter === tab.id
                            ? 'bg-white text-slate-900 shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>

                  <div className="w-full sm:w-56">
                    <SearchableEmployeeSelect
                      value={absenceEmpFilter}
                      onChange={setAbsenceEmpFilter}
                      allowAll
                      allLabel="Semua Karyawan"
                      options={employeesWithAbsence.map((s) => ({
                        id: s.employee.id,
                        code: s.employee.employeeCode,
                        name: s.employee.name,
                        department: s.employee.department,
                        subtitle: `Sakit ${s.sakitCount} · Izin ${s.izinCount} · Alpha ${s.alphaCount}`,
                      }))}
                      placeholder="Filter karyawan..."
                    />
                  </div>

                  <div className="relative w-full sm:w-56">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={absenceSearch}
                      onChange={(e) => setAbsenceSearch(e.target.value)}
                      placeholder="Cari tanggal, nama, catatan..."
                      className="w-full pl-8 pr-8 py-2 sm:py-1.5 text-xs border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                    />
                    {absenceSearch && (
                      <button
                        type="button"
                        onClick={() => setAbsenceSearch('')}
                        aria-label="Hapus pencarian"
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {(absenceStatusFilter !== 'all' ||
                    absenceEmpFilter !== 'all' ||
                    absenceSearch !== '') && (
                    <button
                      type="button"
                      onClick={() => {
                        setAbsenceStatusFilter('all');
                        setAbsenceEmpFilter('all');
                        setAbsenceSearch('');
                      }}
                      className="px-2.5 py-2 sm:py-1.5 text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-auto"
                    >
                      Reset Filter
                    </button>
                  )}
                </div>
              )}
            </div>

            {filteredAbsenceLogDetails.length === 0 ? (
              <div className="py-10 px-6 text-center text-xs text-slate-500">
                {absenceLogDetails.length === 0
                  ? `Tidak ada catatan Sakit, Izin, maupun Alpha pada periode ${formatIndonesianMonth(selectedMonth)}.`
                  : 'Tidak ada data yang cocok dengan filter yang dipilih.'}
              </div>
            ) : (
              <>
                {/* Mobile Card List (< md) */}
                <div className="md:hidden divide-y divide-slate-100">
                  {filteredAbsenceLogDetails.map((item) => (
                    <div key={item.record.id} className="p-4 space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-mono text-xs font-semibold text-slate-900">
                            {formatIndonesianDate(item.record.date)}
                          </div>
                          <div className="text-sm font-semibold text-slate-900 truncate mt-0.5">
                            {item.employee.name}
                          </div>
                          <div className="text-xs text-slate-500 truncate">
                            <span className="font-mono">{item.employee.employeeCode}</span> ·{' '}
                            {item.employee.department} · {item.shiftLabel}
                          </div>
                        </div>

                        <span
                          className={`px-2 py-0.5 text-[11px] font-semibold rounded border shrink-0 ${
                            item.status === 'sakit'
                              ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                              : item.status === 'izin'
                              ? 'bg-sky-50 text-sky-800 border-sky-200'
                              : 'bg-rose-50 text-rose-800 border-rose-200'
                          }`}
                        >
                          {item.status === 'sakit'
                            ? item.hasSickNote
                              ? 'Sakit (Surat)'
                              : 'Sakit'
                            : item.status === 'izin'
                            ? 'Izin'
                            : 'Alpha'}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-2 text-xs text-slate-600 bg-slate-50 px-2.5 py-1.5 rounded-md border border-slate-100">
                        <span className="min-w-0 flex-1 break-words">
                          {item.record.notes ||
                            (item.status === 'sakit'
                              ? item.hasSickNote
                                ? 'Sakit dengan surat sakit'
                                : 'Sakit tanpa surat sakit'
                              : item.status === 'izin'
                              ? 'Izin tercatat'
                              : 'Tidak hadir tanpa keterangan')}
                        </span>
                        {item.hasSickNote && (
                          <button
                            type="button"
                            onClick={() =>
                              setPhotoPreviewModal({
                                title: `Surat Sakit · ${item.employee.name}`,
                                subtitle: `${formatIndonesianDate(item.record.date)} · Sakit dengan surat sakit`,
                                reason: item.record.notes || 'Sakit dengan surat sakit',
                                photoUrl: item.record.sickNotePhoto!,
                              })
                            }
                            className="no-print inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-sky-800 bg-sky-50 border border-sky-200 rounded hover:bg-sky-100 shrink-0 cursor-pointer"
                          >
                            <FileText className="w-3 h-3" />
                            <span>Surat</span>
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Desktop Table (>= md) */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-500">
                        <th className="py-3 px-4">Tanggal</th>
                        <th className="py-3 px-4">Karyawan</th>
                        <th className="py-3 px-4">Status</th>
                        <th className="py-3 px-4">Shift</th>
                        <th className="py-3 px-4">Keterangan &amp; Catatan</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-sm">
                      {filteredAbsenceLogDetails.map((item) => (
                        <tr key={item.record.id} className="hover:bg-slate-50/70">
                          <td className="py-3 px-4 whitespace-nowrap">
                            <div className="font-mono text-xs font-semibold text-slate-800">
                              {item.record.date}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {formatIndonesianDate(item.record.date)}
                            </div>
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-medium text-slate-900">
                              {item.employee.name}
                            </div>
                            <div className="text-xs text-slate-500">
                              <span className="font-mono">{item.employee.employeeCode}</span> ·{' '}
                              {item.employee.department}
                            </div>
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`inline-flex items-center px-2.5 py-0.5 text-xs font-semibold rounded-md border ${
                                  item.status === 'sakit'
                                    ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                                    : item.status === 'izin'
                                    ? 'bg-sky-50 text-sky-800 border-sky-200'
                                    : 'bg-rose-50 text-rose-800 border-rose-200'
                                }`}
                              >
                                {item.status === 'sakit'
                                  ? 'Sakit'
                                  : item.status === 'izin'
                                  ? 'Izin'
                                  : 'Alpha'}
                              </span>
                              {item.status === 'sakit' && (
                                <span
                                  className={`inline-flex items-center px-2 py-0.5 text-[11px] font-medium rounded border ${
                                    item.hasSickNote
                                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                      : 'bg-amber-50 text-amber-800 border-amber-200'
                                  }`}
                                >
                                  {item.hasSickNote ? 'Dengan Surat' : 'Tanpa Surat'}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-600 whitespace-nowrap font-mono">
                            {item.shiftLabel}
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-700 max-w-md">
                            <div className="flex items-center justify-between gap-2">
                              <span className="break-words">
                                {item.record.notes ||
                                  (item.status === 'sakit'
                                    ? item.hasSickNote
                                      ? 'Sakit dengan surat sakit'
                                      : 'Sakit tanpa surat sakit'
                                    : item.status === 'izin'
                                    ? 'Izin tercatat'
                                    : 'Tidak hadir tanpa keterangan')}
                              </span>
                              {item.hasSickNote && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPhotoPreviewModal({
                                      title: `Surat Sakit · ${item.employee.name}`,
                                      subtitle: `${formatIndonesianDate(item.record.date)} · Sakit dengan surat sakit`,
                                      reason: item.record.notes || 'Sakit dengan surat sakit',
                                      photoUrl: item.record.sickNotePhoto!,
                                    })
                                  }
                                  className="no-print inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-sky-800 bg-sky-50 border border-sky-200 rounded hover:bg-sky-100 shrink-0 cursor-pointer"
                                >
                                  <FileText className="w-3 h-3" />
                                  <span>Lihat Surat</span>
                                </button>
                              )}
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
        </>
      ) : activeTab === 'terlambat' ? (
        /* TAB: REKAP DATA KARYAWAN TERLAMBAT & GANTI KETERLAMBATAN */
        <div className="space-y-6">
          {/* Summary Header + 4 3D KPI Cards */}
          <div className="surface-3d-dark rounded-2xl p-4 sm:p-5 text-white print:text-slate-900 print:border print:border-slate-300 relative overflow-hidden">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-20 -right-16 w-64 h-64 rounded-full bg-amber-500/10 blur-3xl print:hidden"
            />
            <div className="relative flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-4 border-b border-slate-800 print:border-slate-200">
              <div>
                <h2 className="font-display text-base sm:text-lg font-bold text-white print:text-slate-900 tracking-tight">
                  Rekapitulasi &amp; Penyelesaian Telat / Pulang Cepat — {formatIndonesianMonth(selectedMonth)}
                </h2>
                <p className="text-xs text-slate-400 print:text-slate-600 mt-0.5">
                  Kekurangan jam kerja akibat terlambat atau pulang cepat dapat diganti bertahap (dicicil) lewat tambahan jam kerja maupun potongan gaji
                </p>
              </div>
              <span className="font-mono text-xs text-amber-300 print:text-slate-800 font-semibold tabular-nums px-2.5 py-1 rounded-lg bg-slate-900/80 print:bg-slate-100 border border-slate-800 print:border-slate-200 self-start sm:self-auto">
                {lateStats.lateEmployeeCount} dari {scopedEmployees.length} Karyawan
              </span>
            </div>

            <div className="relative mt-4 grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
              <Tilt3DCard className="surface-3d rounded-2xl p-3.5 sm:p-4 text-slate-900">
                <div className="flex items-center justify-between gap-1 text-[11px] sm:text-xs font-semibold text-slate-500">
                  <span className="truncate">Total Kekurangan Jam</span>
                  <span className="icon-cube-3d w-7 h-7 rounded-lg bg-gradient-to-br from-amber-500 to-orange-600 text-white flex items-center justify-center shrink-0">
                    <AlertTriangle className="w-3.5 h-3.5" />
                  </span>
                </div>
                <div className="mt-2 font-mono text-lg sm:text-2xl font-bold text-slate-900 tabular-nums leading-tight">
                  {lateStats.totalShortageMinutes}{' '}
                  <span className="block sm:inline text-[11px] sm:text-xs font-normal text-slate-500">
                    mnt ({lateStats.totalLateCount}x)
                  </span>
                </div>
                {(lateStats.totalLateMinutes > 0 || lateStats.totalEarlyLeaveMinutes > 0) && (
                  <div className="mt-1 text-[10.5px] font-mono text-slate-600 tabular-nums">
                    Telat {lateStats.totalLateMinutes}m · Plg Cepat {lateStats.totalEarlyLeaveMinutes}m
                  </div>
                )}
              </Tilt3DCard>

              <Tilt3DCard className="surface-3d rounded-2xl p-3.5 sm:p-4 text-slate-900">
                <div className="flex items-center justify-between gap-1 text-[11px] sm:text-xs font-semibold text-slate-500">
                  <span className="truncate">Diganti Jam Kerja</span>
                  <span className="icon-cube-3d w-7 h-7 rounded-lg bg-gradient-to-br from-blue-500 to-indigo-700 text-white flex items-center justify-center shrink-0">
                    <Clock className="w-3.5 h-3.5" />
                  </span>
                </div>
                <div className="mt-2 font-mono text-lg sm:text-2xl font-bold text-blue-900 tabular-nums leading-tight">
                  {lateStats.totalSettledWorkMinutes}{' '}
                  <span className="block sm:inline text-[11px] sm:text-xs font-normal text-blue-700">
                    mnt ({lateStats.workInstallmentCount} cicilan)
                  </span>
                </div>
              </Tilt3DCard>

              <Tilt3DCard className="surface-3d rounded-2xl p-3.5 sm:p-4 text-slate-900">
                <div className="flex items-center justify-between gap-1 text-[11px] sm:text-xs font-semibold text-slate-500">
                  <span className="truncate">Potongan Gaji</span>
                  <span className="icon-cube-3d w-7 h-7 rounded-lg bg-gradient-to-br from-rose-500 to-red-700 text-white flex items-center justify-center shrink-0">
                    <Banknote className="w-3.5 h-3.5" />
                  </span>
                </div>
                <div className="mt-2 font-mono text-lg sm:text-2xl font-bold text-rose-900 tabular-nums leading-tight">
                  {lateStats.totalSettledSalaryMinutes} mnt
                  <span className="block text-[11px] sm:text-xs font-normal text-rose-700 truncate">
                    {formatRupiah(lateStats.totalDeductionAmount)}
                  </span>
                </div>
              </Tilt3DCard>

              <Tilt3DCard className="surface-3d rounded-2xl p-3.5 sm:p-4 text-slate-900">
                <div className="flex items-center justify-between gap-1 text-[11px] sm:text-xs font-semibold text-slate-500">
                  <span className="truncate">Sisa Tunggakan</span>
                  <span
                    className={`icon-cube-3d w-7 h-7 rounded-lg text-white flex items-center justify-center shrink-0 ${
                      lateStats.totalRemainingLateMinutes > 0
                        ? 'bg-gradient-to-br from-amber-500 to-amber-700'
                        : 'bg-gradient-to-br from-emerald-500 to-emerald-700'
                    }`}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  </span>
                </div>
                <div
                  className={`mt-2 font-mono text-lg sm:text-2xl font-bold tabular-nums leading-tight ${
                    lateStats.totalRemainingLateMinutes > 0
                      ? 'text-amber-800'
                      : 'text-emerald-700'
                  }`}
                >
                  {lateStats.totalRemainingLateMinutes}{' '}
                  <span className="block sm:inline text-[11px] sm:text-xs font-normal text-slate-500">
                    mnt ({formatMinutesAsHoursMinutes(lateStats.totalRemainingLateMinutes)})
                  </span>
                </div>
              </Tilt3DCard>
            </div>
          </div>

          {/* Per-Employee Lateness & Installment Settlement Table */}
          <div className="surface-3d rounded-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-semibold text-slate-900">
                  Ringkasan &amp; Saldo Cicilan Telat / Pulang Cepat Per Karyawan
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Pantau akumulasi kekurangan jam (terlambat + pulang cepat), total yang sudah diganti dengan jam kerja atau potongan gaji, serta sisa tunggakan
                </p>
              </div>
              <span className="font-mono text-xs text-slate-500 tabular-nums">
                {lateEmployeeSummaries.length} Karyawan
              </span>
            </div>

            {loading ? (
              <div className="p-6 space-y-3">
                {[1, 2, 3].map((r) => (
                  <div key={r} className="h-10 bg-slate-100 rounded animate-pulse" />
                ))}
              </div>
            ) : lateEmployeeSummaries.length === 0 ? (
              <div className="py-12 px-6 text-center text-sm text-slate-500">
                Tidak ada data keterlambatan karyawan pada periode{' '}
                <span className="font-semibold text-slate-700">
                  {formatIndonesianMonth(selectedMonth)}
                </span>
                .
              </div>
            ) : (
              <>
                {/* Mobile Card List (< md) */}
                <div className="md:hidden divide-y divide-slate-100">
                  {lateEmployeeSummaries.map((row) => {
                    const isExpanded = expandedLateEmpIds.has(row.employee.id);
                    return (
                      <div key={row.employee.id} className="p-4 space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-slate-900 truncate">
                              {row.employee.name}
                            </div>
                            <div className="text-xs text-slate-500 truncate">
                              <span className="font-mono">{row.employee.employeeCode}</span> ·{' '}
                              {row.employee.department}
                            </div>
                            <div className="text-[11px] font-mono text-slate-500 mt-0.5 tabular-nums">
                              {row.shiftLabel}
                              {row.shiftTimeLabel !== '—' ? ` (${row.shiftTimeLabel})` : ''}
                            </div>
                          </div>
                          {row.remainingLateMinutes === 0 ? (
                            <span className="px-2 py-0.5 text-[11px] font-mono font-semibold rounded bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                              Lunas
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 text-[11px] font-mono font-semibold rounded bg-amber-50 text-amber-800 border border-amber-200 shrink-0">
                              Sisa {row.remainingLateMinutes} mnt
                            </span>
                          )}
                        </div>

                        <div className="grid grid-cols-3 gap-2 text-center">
                          <div className="p-2 rounded-lg bg-amber-50/70 border border-amber-200/70">
                            <div className="text-[10px] text-amber-800">Total Kurang</div>
                            <div className="font-mono text-xs font-bold text-amber-900 tabular-nums">
                              {row.totalShortageMinutes}m
                            </div>
                            <div className="text-[10px] text-slate-600 truncate">
                              {row.totalLateMinutes > 0 ? `+${row.totalLateMinutes}t` : ''}
                              {row.totalLateMinutes > 0 && row.totalEarlyLeaveMinutes > 0 ? ' · ' : ''}
                              {row.totalEarlyLeaveMinutes > 0 ? `-${row.totalEarlyLeaveMinutes}p` : ''}
                            </div>
                          </div>
                          <div className="p-2 rounded-lg bg-blue-50/70 border border-blue-200/70">
                            <div className="text-[10px] text-blue-800">Jam Kerja</div>
                            <div className="font-mono text-xs font-bold text-blue-800 tabular-nums">
                              {row.workSettledMinutes}m
                            </div>
                            <div className="text-[10px] text-slate-500">{row.workInstallmentCount}x</div>
                          </div>
                          <div className="p-2 rounded-lg bg-rose-50/70 border border-rose-200/70">
                            <div className="text-[10px] text-rose-800">Potong Gaji</div>
                            <div className="font-mono text-xs font-bold text-rose-800 tabular-nums">
                              {row.salarySettledMinutes}m
                            </div>
                            {row.totalDeductionAmount > 0 && (
                              <div className="text-[10px] text-rose-700 truncate">
                                {formatRupiah(row.totalDeductionAmount)}
                              </div>
                            )}
                          </div>
                        </div>

                        {row.lateLogs.length > 0 && (
                          <div>
                            <button
                              type="button"
                              onClick={() => toggleExpandLateEmp(row.employee.id)}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:text-blue-800 py-1 cursor-pointer"
                            >
                              {isExpanded ? (
                                <>
                                  <ChevronUp className="w-3.5 h-3.5" />
                                  <span>Tutup rincian ({row.lateLogs.length})</span>
                                </>
                              ) : (
                                <>
                                  <ChevronDown className="w-3.5 h-3.5" />
                                  <span>Lihat {row.lateLogs.length} kejadian</span>
                                </>
                              )}
                            </button>

                            {isExpanded && (
                              <div className="mt-2 space-y-1.5 bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-xs">
                                {row.lateLogs.map((entry) => (
                                  <div
                                    key={entry.record.id}
                                    className="flex items-center justify-between gap-2 pb-1.5 last:pb-0 border-b border-slate-200/70 last:border-0"
                                  >
                                    <div className="min-w-0">
                                      <div className="font-mono font-semibold text-slate-800">
                                        {entry.record.date} · {entry.record.checkIn || '—'}–{entry.record.checkOut || '—'}
                                      </div>
                                      {entry.record.lateReason && (
                                        <div className="text-[11px] text-amber-800 font-medium break-words">
                                          Alasan: {entry.record.lateReason}
                                        </div>
                                      )}
                                      {entry.record.notes && (
                                        <div className="text-[11px] text-slate-500 truncate">
                                          {entry.record.notes}
                                        </div>
                                      )}
                                      {entry.record.lateProofPhoto && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setPhotoPreviewModal({
                                              title: `Foto Bukti · ${row.employee.name}`,
                                              subtitle: `${entry.record.date} · Masuk ${entry.record.checkIn || '—'}`,
                                              reason: entry.record.lateReason || entry.record.notes,
                                              photoUrl: entry.record.lateProofPhoto!,
                                            })
                                          }
                                          className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded hover:bg-amber-100 cursor-pointer"
                                        >
                                          <Camera className="w-3 h-3" />
                                          <span>Lihat Foto Bukti</span>
                                        </button>
                                      )}
                                    </div>
                                    <div className="font-mono font-semibold shrink-0 text-right">
                                      {entry.lateMinutes > 0 && (
                                        <div className="text-amber-800">+{entry.lateMinutes}m telat</div>
                                      )}
                                      {entry.earlyLeaveMinutes > 0 && (
                                        <div className="text-orange-700">-{entry.earlyLeaveMinutes}m plg cpt</div>
                                      )}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}

                        {isAttendanceAdmin && (
                          <button
                            type="button"
                            disabled={row.remainingLateMinutes === 0}
                            onClick={() => openSettlementModal(row.employee.id)}
                            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Ganti / Cicil Kurang Jam</span>
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Desktop Table (>= md) */}
                <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-500">
                      <th className="py-3 px-4">Karyawan</th>
                      <th className="py-3 px-4">Shift &amp; Jadwal</th>
                      <th className="py-3 px-4">Tanggal Telat &amp; Plg Cepat</th>
                      <th className="py-3 px-3 text-right">Total Kurang</th>
                      <th className="py-3 px-3 text-right">Ganti Jam Kerja</th>
                      <th className="py-3 px-3 text-right">Potongan Gaji</th>
                      <th className="py-3 px-3 text-right">Sisa Tunggakan</th>
                      {isAttendanceAdmin && (
                        <th className="py-3 px-4 text-right no-print">Aksi</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {lateEmployeeSummaries.map((row) => {
                      const isExpanded = expandedLateEmpIds.has(row.employee.id);
                      const visibleDates = row.lateLogs.slice(0, 3);
                      const extraCount = Math.max(0, row.lateLogs.length - 3);

                      return (
                        <React.Fragment key={row.employee.id}>
                          <tr className="hover:bg-amber-50/20 align-top">
                            <td className="py-3 px-4">
                              <div className="font-medium text-slate-900">{row.employee.name}</div>
                              <div className="text-xs text-slate-500">
                                <span className="font-mono">{row.employee.employeeCode}</span> ·{' '}
                                {row.employee.department}
                              </div>
                            </td>
                            <td className="py-3 px-4 text-xs text-slate-600 whitespace-nowrap">
                              <div className="font-semibold text-slate-800">{row.shiftLabel}</div>
                              <div className="font-mono text-slate-500 tabular-nums">
                                {row.shiftTimeLabel} · Tol. {row.toleranceMinutes} mnt
                              </div>
                            </td>
                            <td className="py-3 px-4 text-xs">
                              {row.lateLogs.length === 0 ? (
                                <span className="text-slate-400">—</span>
                              ) : (
                                <div className="space-y-1">
                                  <div className="space-y-0.5 font-mono tabular-nums text-slate-700">
                                    {visibleDates.map((entry) => (
                                      <div key={entry.record.id} className="flex items-center gap-2 whitespace-nowrap">
                                        <span className="text-slate-700">{entry.record.date}</span>
                                        <span className="text-slate-400">·</span>
                                        {entry.lateMinutes > 0 && (
                                          <span className="font-semibold text-amber-800">
                                            +{entry.lateMinutes}m telat
                                          </span>
                                        )}
                                        {entry.earlyLeaveMinutes > 0 && (
                                          <span className="font-semibold text-orange-700">
                                            -{entry.earlyLeaveMinutes}m plg cpt
                                          </span>
                                        )}
                                        <span className="text-slate-400 text-[11px]">
                                          ({entry.record.checkIn || '—'}–{entry.record.checkOut || '—'})
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                  {(row.lateLogs.length > 0) && (
                                    <button
                                      type="button"
                                      onClick={() => toggleExpandLateEmp(row.employee.id)}
                                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:text-blue-800 cursor-pointer no-print"
                                    >
                                      {isExpanded ? (
                                        <>
                                          <ChevronUp className="w-3.5 h-3.5" />
                                          <span>Tutup rincian</span>
                                        </>
                                      ) : (
                                        <>
                                          <ChevronDown className="w-3.5 h-3.5" />
                                          <span>
                                            {extraCount > 0
                                              ? `Lihat semua ${row.lateLogs.length} tanggal (+${extraCount} lagi)`
                                              : `Lihat detail shift & catatan (${row.lateLogs.length})`}
                                          </span>
                                        </>
                                      )}
                                    </button>
                                  )}
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-3 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                              <div className="font-semibold text-slate-900">
                                {row.totalShortageMinutes} mnt
                              </div>
                              <div className="text-[11px] text-slate-500">
                                {row.totalLateMinutes > 0 && (
                                  <span className="text-amber-700">Telat {row.totalLateMinutes}m</span>
                                )}
                                {row.totalLateMinutes > 0 && row.totalEarlyLeaveMinutes > 0 && ' · '}
                                {row.totalEarlyLeaveMinutes > 0 && (
                                  <span className="text-orange-700">Plg {row.totalEarlyLeaveMinutes}m</span>
                                )}
                              </div>
                            </td>
                            <td className="py-3 px-3 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                              <div className="font-semibold text-blue-700">
                                {row.workSettledMinutes > 0 ? `${row.workSettledMinutes} mnt` : '0 mnt'}
                              </div>
                              {row.workInstallmentCount > 0 && (
                                <div className="text-[11px] text-slate-500">
                                  {row.workInstallmentCount} cicilan
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-3 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                              <div className="font-semibold text-rose-700">
                                {row.salarySettledMinutes > 0
                                  ? `${row.salarySettledMinutes} mnt`
                                  : '0 mnt'}
                              </div>
                              {row.totalDeductionAmount > 0 && (
                                <div className="text-[11px] text-slate-500">
                                  {formatRupiah(row.totalDeductionAmount)}
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-3 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                              {row.remainingLateMinutes === 0 ? (
                                <span className="inline-block px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold">
                                  Lunas (0 mnt)
                                </span>
                              ) : (
                                <span className="inline-block px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 font-semibold">
                                  {row.remainingLateMinutes} mnt
                                </span>
                              )}
                            </td>
                            {isAttendanceAdmin && (
                              <td className="py-3 px-4 text-right no-print whitespace-nowrap">
                                <button
                                  type="button"
                                  disabled={row.remainingLateMinutes === 0}
                                  onClick={() => openSettlementModal(row.employee.id)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                                >
                                  <Plus className="w-3.5 h-3.5" />
                                  <span>Ganti / Cicil</span>
                                </button>
                              </td>
                            )}
                          </tr>

                          {isExpanded && row.lateLogs.length > 0 && (
                            <tr className="bg-slate-50/80">
                              <td colSpan={isAttendanceAdmin ? 8 : 7} className="px-4 py-3 border-t border-slate-200/70">
                                <div className="text-xs font-semibold text-slate-800 mb-2">
                                  Rincian Kekurangan Jam {row.employee.name} ({row.lateLogs.length} kejadian)
                                </div>
                                <div className="overflow-x-auto bg-white border border-slate-200 rounded-lg">
                                  <table className="w-full text-left border-collapse text-xs">
                                    <thead>
                                      <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                                        <th className="py-2 px-3">Tanggal</th>
                                        <th className="py-2 px-3">Shift</th>
                                        <th className="py-2 px-3">Jam Shift</th>
                                        <th className="py-2 px-3">Masuk</th>
                                        <th className="py-2 px-3">Keluar</th>
                                        <th className="py-2 px-3 text-right">Telat</th>
                                        <th className="py-2 px-3 text-right">Plg Cepat</th>
                                        <th className="py-2 px-3 text-right">Total Kurang</th>
                                        <th className="py-2 px-3">Catatan</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                      {row.lateLogs.map((entry) => (
                                        <tr key={entry.record.id} className="hover:bg-slate-50/60">
                                          <td className="py-2 px-3 whitespace-nowrap">
                                            <span className="font-mono font-semibold text-slate-800">
                                              {entry.record.date}
                                            </span>
                                            <span className="text-slate-500 ml-2">
                                              {formatIndonesianDate(entry.record.date)}
                                            </span>
                                          </td>
                                          <td className="py-2 px-3 font-medium text-slate-800 whitespace-nowrap">
                                            {entry.shiftName}
                                          </td>
                                          <td className="py-2 px-3 font-mono text-slate-600 tabular-nums whitespace-nowrap">
                                            {entry.shiftStart && entry.shiftEnd
                                              ? `${entry.shiftStart}–${entry.shiftEnd}`
                                              : '—'}{' '}
                                            (tol. {entry.toleranceMinutes}m)
                                          </td>
                                          <td className="py-2 px-3 font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                                            {entry.record.checkIn || '—'}
                                          </td>
                                          <td className="py-2 px-3 font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                                            {entry.record.checkOut || '—'}
                                          </td>
                                          <td className="py-2 px-3 text-right font-mono font-semibold text-amber-800 tabular-nums whitespace-nowrap">
                                            {entry.lateMinutes > 0 ? `+${entry.lateMinutes} mnt` : '—'}
                                          </td>
                                          <td className="py-2 px-3 text-right font-mono font-semibold text-orange-700 tabular-nums whitespace-nowrap">
                                            {entry.earlyLeaveMinutes > 0 ? `-${entry.earlyLeaveMinutes} mnt` : '—'}
                                          </td>
                                          <td className="py-2 px-3 text-right font-mono font-bold text-slate-900 tabular-nums whitespace-nowrap">
                                            {entry.shortageMinutes} mnt
                                          </td>
                                          <td className="py-2 px-3 text-slate-600">
                                            <div className="flex flex-wrap items-center gap-2">
                                              <span>
                                                {[
                                                  entry.record.lateReason
                                                    ? `Alasan: ${entry.record.lateReason}`
                                                    : '',
                                                  entry.record.notes || '',
                                                ]
                                                  .filter(Boolean)
                                                  .join(' · ') || '—'}
                                              </span>
                                              {entry.record.lateProofPhoto && (
                                                <button
                                                  type="button"
                                                  onClick={() =>
                                                    setPhotoPreviewModal({
                                                      title: `Foto Bukti · ${row.employee.name}`,
                                                      subtitle: `${entry.record.date} · Masuk ${entry.record.checkIn || '—'}`,
                                                      reason:
                                                        entry.record.lateReason || entry.record.notes,
                                                      photoUrl: entry.record.lateProofPhoto!,
                                                    })
                                                  }
                                                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded hover:bg-amber-100 cursor-pointer"
                                                >
                                                  <Camera className="w-3 h-3" />
                                                  <span>Foto</span>
                                                </button>
                                              )}
                                            </div>
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              </>
            )}
          </div>

          {/* Installment & Settlement History Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-semibold text-slate-900">
                  Riwayat Cicilan Jam Kerja &amp; Potongan Gaji Kekurangan Jam
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Daftar transaksi penggantian terlambat maupun pulang cepat yang dicatat Admin pada periode {formatIndonesianMonth(selectedMonth)}
                </p>
              </div>
              <span className="font-mono text-xs text-slate-500 tabular-nums">
                {monthScopedSettlements.length} Transaksi
              </span>
            </div>

            {monthScopedSettlements.length === 0 ? (
              <div className="py-10 px-6 text-center text-xs text-slate-500">
                {isAttendanceAdmin ? (
                  <>
                    Belum ada catatan penggantian keterlambatan (tambahan jam kerja atau potongan gaji) pada bulan ini. Klik{' '}
                    <span className="font-semibold text-slate-700">Ganti / Cicil</span> pada baris karyawan untuk mencatat.
                  </>
                ) : (
                  'Belum ada catatan penggantian keterlambatan (tambahan jam kerja atau potongan gaji) pada bulan ini.'
                )}
              </div>
            ) : (
              <>
                {/* Mobile Card List (< md) */}
                <div className="md:hidden divide-y divide-slate-100">
                  {monthScopedSettlements.map((st) => (
                    <div key={st.id} className="p-4 flex items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-semibold text-slate-900 truncate">
                            {st.employeeName}
                          </span>
                          <span className="font-mono text-xs font-bold text-slate-800">
                            {st.minutesSettled} mnt
                          </span>
                        </div>
                        <div className="font-mono text-[11px] text-slate-500">
                          {st.date} · {formatIndonesianDate(st.date)}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 pt-0.5">
                          {st.method === 'tambahan_jam_kerja' ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium bg-blue-50 text-blue-800 border border-blue-200 rounded-md">
                              <Clock className="w-3 h-3" />
                              Tambahan Jam
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium bg-rose-50 text-rose-800 border border-rose-200 rounded-md">
                              <Banknote className="w-3 h-3" />
                              Potongan Gaji
                            </span>
                          )}
                          <span className="font-mono text-[11px] text-slate-700">
                            {st.method === 'tambahan_jam_kerja'
                              ? st.extraWorkStart && st.extraWorkEnd
                                ? (() => {
                                    const emp = employees.find((e) => e.id === st.employeeId);
                                    const isOff =
                                      (emp ? isEmployeeOffDay(emp, st.date).isOff : false) ||
                                      /hari libur/i.test(st.notes || '');
                                    const empBounds = resolveShiftBoundsForDate(st.employeeId, st.date);
                                    const pos = isOff
                                      ? ' · Hari Libur'
                                      : st.extraWorkEnd === empBounds.shiftStart
                                        ? ' · Awal Shift'
                                        : st.extraWorkStart === empBounds.shiftEnd
                                          ? ' · Akhir Shift'
                                          : '';
                                    return `${st.extraWorkStart}–${st.extraWorkEnd}${pos}`;
                                  })()
                                : 'Manual'
                              : formatRupiah(st.deductionAmount || 0)}
                          </span>
                        </div>
                        {st.notes && (
                          <div className="text-xs text-slate-600">{st.notes}</div>
                        )}
                      </div>

                      {isAttendanceAdmin && (
                        <button
                          type="button"
                          disabled={deletingSettlementId === st.id}
                          onClick={() => handleDeleteSettlement(st)}
                          aria-label={`Hapus transaksi ${st.employeeName}`}
                          className="p-2 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-lg disabled:opacity-40 shrink-0 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>

                {/* Desktop Table (>= md) */}
                <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-500">
                      <th className="py-3 px-4">Tanggal Ganti</th>
                      <th className="py-3 px-4">Karyawan</th>
                      <th className="py-3 px-4">Metode Penyelesaian</th>
                      <th className="py-3 px-3 text-right">Menit Diganti</th>
                      <th className="py-3 px-4">Jam Tambahan / Potongan</th>
                      <th className="py-3 px-4">Catatan</th>
                      {isAttendanceAdmin && (
                        <th className="py-3 px-4 text-right no-print">Hapus</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {monthScopedSettlements.map((st) => (
                      <tr key={st.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="font-mono text-xs font-semibold text-slate-800">
                            {st.date}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {formatIndonesianDate(st.date)}
                          </div>
                        </td>
                        <td className="py-3 px-4 font-medium text-slate-900">
                          {st.employeeName}
                        </td>
                        <td className="py-3 px-4">
                          {st.method === 'tambahan_jam_kerja' ? (
                            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 text-xs font-medium bg-blue-50 text-blue-800 border border-blue-200 rounded-md">
                              <Clock className="w-3 h-3" />
                              Tambahan Jam Kerja
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 text-xs font-medium bg-rose-50 text-rose-800 border border-rose-200 rounded-md">
                              <Banknote className="w-3 h-3" />
                              Potongan Gaji
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-xs font-bold text-slate-900 tabular-nums">
                          {st.minutesSettled} mnt
                        </td>
                        <td className="py-3 px-4 font-mono text-xs text-slate-700 tabular-nums">
                          {st.method === 'tambahan_jam_kerja'
                            ? st.extraWorkStart && st.extraWorkEnd
                              ? (() => {
                                  const emp = employees.find((e) => e.id === st.employeeId);
                                  const isOff =
                                    (emp ? isEmployeeOffDay(emp, st.date).isOff : false) ||
                                    /hari libur/i.test(st.notes || '');
                                  const empBounds = resolveShiftBoundsForDate(st.employeeId, st.date);
                                  const pos = isOff
                                    ? ' · Hari Libur'
                                    : st.extraWorkEnd === empBounds.shiftStart
                                      ? ' · Awal Shift'
                                      : st.extraWorkStart === empBounds.shiftEnd
                                        ? ' · Akhir Shift'
                                        : '';
                                  return `${st.extraWorkStart} – ${st.extraWorkEnd}${pos}`;
                                })()
                              : 'Jam tambahan manual'
                            : formatRupiah(st.deductionAmount || 0)}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600 max-w-xs truncate">
                          {st.notes || '—'}
                        </td>
                        {isAttendanceAdmin && (
                          <td className="py-3 px-4 text-right no-print">
                            <button
                              type="button"
                              disabled={deletingSettlementId === st.id}
                              onClick={() => handleDeleteSettlement(st)}
                              aria-label={`Hapus transaksi ${st.employeeName}`}
                              className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md disabled:opacity-40 cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              </>
            )}
          </div>

          {/* Chronological Detailed Lateness Log Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
              <div>
                <h3 className="font-display text-sm font-semibold text-slate-900">
                  Rincian Log Tanggal Terlambat &amp; Pulang Cepat
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Catatan detail tanggal, shift kerja, jam masuk/keluar aktual, dan menit kekurangan tiap kejadian
                </p>
              </div>

              {lateLogDetails.length > 0 && (
                <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 no-print">
                  <div className="w-full sm:w-56">
                    <SearchableEmployeeSelect
                      value={lateEmpFilter}
                      onChange={setLateEmpFilter}
                      allowAll
                      allLabel="Semua Karyawan Terlambat / Plg Cepat"
                      options={lateEmployeeSummaries.map((s) => ({
                        id: s.employee.id,
                        code: s.employee.employeeCode,
                        name: s.employee.name,
                        department: s.employee.department,
                        subtitle: `${s.shiftLabel} · ${s.lateCount}x (${s.totalShortageMinutes}m)`,
                      }))}
                      placeholder="Filter karyawan..."
                    />
                  </div>

                  <select
                    value={lateShiftFilter}
                    onChange={(e) => setLateShiftFilter(e.target.value)}
                    aria-label="Filter Shift"
                    className="w-full sm:w-auto px-3 py-2 sm:py-1.5 text-xs border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  >
                    <option value="all">Semua Shift</option>
                    {lateShiftOptions
                      .filter((s) => s !== 'all')
                      .map((shiftName) => (
                        <option key={shiftName} value={shiftName}>
                          {shiftName}
                        </option>
                      ))}
                  </select>

                  <div className="relative w-full sm:w-52">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={lateSearch}
                      onChange={(e) => setLateSearch(e.target.value)}
                      placeholder="Cari tanggal, shift, catatan..."
                      className="w-full pl-8 pr-8 py-2 sm:py-1.5 text-xs border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                    />
                    {lateSearch && (
                      <button
                        type="button"
                        onClick={() => setLateSearch('')}
                        aria-label="Hapus pencarian"
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {(lateEmpFilter !== 'all' ||
                    lateShiftFilter !== 'all' ||
                    lateSearch !== '') && (
                    <button
                      type="button"
                      onClick={() => {
                        setLateEmpFilter('all');
                        setLateShiftFilter('all');
                        setLateSearch('');
                      }}
                      className="px-2.5 py-2 sm:py-1.5 text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-auto"
                    >
                      Reset Filter
                    </button>
                  )}
                </div>
              )}
            </div>

            {filteredLateLogDetails.length === 0 ? (
              <div className="py-10 px-6 text-center text-xs text-slate-500">
                {lateLogDetails.length === 0
                  ? 'Belum ada log keterlambatan atau pulang cepat pada periode yang dipilih.'
                  : 'Tidak ada log yang cocok dengan filter yang dipilih.'}
              </div>
            ) : (
              <>
                {/* Mobile Card List (< md) */}
                <div className="md:hidden divide-y divide-slate-100">
                  {filteredLateLogDetails.map((item) => (
                    <div key={item.record.id} className="p-4 space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-slate-900 truncate">
                            {item.employee.name}
                          </div>
                          <div className="text-xs text-slate-500 truncate">
                            {item.shiftName}
                            {item.shiftStart && item.shiftEnd
                              ? ` (${item.shiftStart}–${item.shiftEnd})`
                              : ''}
                          </div>
                        </div>
                        <div className="flex flex-col items-end gap-0.5 shrink-0 font-mono text-xs font-semibold tabular-nums">
                          {item.lateMinutes > 0 && (
                            <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                              +{item.lateMinutes}m telat
                            </span>
                          )}
                          {item.earlyLeaveMinutes > 0 && (
                            <span className="px-2 py-0.5 rounded bg-orange-50 text-orange-800 border border-orange-200">
                              -{item.earlyLeaveMinutes}m plg cepat
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="font-mono text-[11px] text-slate-600">
                        {item.record.date} · Masuk <strong>{item.record.checkIn || '—'}</strong> · Keluar{' '}
                        <strong>{item.record.checkOut || '—'}</strong>
                      </div>
                      {(item.record.lateReason || item.record.notes || item.record.lateProofPhoto) && (
                        <div className="flex items-center justify-between gap-2 text-xs text-slate-600 bg-slate-50 px-2.5 py-1.5 rounded-md border border-slate-100">
                          <span className="min-w-0 flex-1 break-words">
                            {[
                              item.record.lateReason
                                ? `Alasan: ${item.record.lateReason}`
                                : '',
                              item.record.notes || '',
                            ]
                              .filter(Boolean)
                              .join(' · ') || 'Foto bukti terlampir'}
                          </span>
                          {item.record.lateProofPhoto && (
                            <button
                              type="button"
                              onClick={() =>
                                setPhotoPreviewModal({
                                  title: `Foto Bukti · ${item.employee.name}`,
                                  subtitle: `${item.record.date} · Masuk ${item.record.checkIn || '—'}`,
                                  reason: item.record.lateReason || item.record.notes,
                                  photoUrl: item.record.lateProofPhoto!,
                                })
                              }
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded hover:bg-amber-100 shrink-0 cursor-pointer"
                            >
                              <Camera className="w-3 h-3" />
                              <span>Foto</span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                {/* Desktop Table (>= md) */}
                <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-500">
                      <th className="py-3 px-4">Tanggal</th>
                      <th className="py-3 px-4">Karyawan</th>
                      <th className="py-3 px-4">Shift &amp; Jam Kerja</th>
                      <th className="py-3 px-4">Masuk / Keluar Aktual</th>
                      <th className="py-3 px-4 text-right">Kekurangan Jam</th>
                      <th className="py-3 px-4">Catatan Admin</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {filteredLateLogDetails.map((item) => (
                      <tr key={item.record.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="font-mono text-xs font-semibold text-slate-800">
                            {item.record.date}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {formatIndonesianDate(item.record.date)}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-900">
                            {item.employee.name}
                          </div>
                          <div className="text-xs text-slate-500">
                            <span className="font-mono">{item.employee.employeeCode}</span> ·{' '}
                            {item.employee.department}
                          </div>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="text-xs font-semibold text-slate-800">
                            {item.shiftName}
                          </div>
                          <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                            {item.shiftStart && item.shiftEnd
                              ? `${item.shiftStart}–${item.shiftEnd}`
                              : '—'}{' '}
                            (tol. {item.toleranceMinutes}m)
                          </div>
                        </td>
                        <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                          {item.record.checkIn || '—'} – {item.record.checkOut || '—'}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                          <div className="inline-flex flex-col items-end gap-1">
                            {item.lateMinutes > 0 && (
                              <span className="inline-block px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 font-semibold">
                                +{item.lateMinutes} mnt telat
                              </span>
                            )}
                            {item.earlyLeaveMinutes > 0 && (
                              <span className="inline-block px-2 py-0.5 rounded bg-orange-50 text-orange-800 border border-orange-200 font-semibold">
                                -{item.earlyLeaveMinutes} mnt plg cepat
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600 max-w-xs">
                          <div className="flex items-center gap-2">
                            <span className="truncate flex-1" title={[item.record.lateReason ? `Alasan: ${item.record.lateReason}` : '', item.record.notes || ''].filter(Boolean).join(' · ')}>
                              {[
                                item.record.lateReason
                                  ? `Alasan: ${item.record.lateReason}`
                                  : '',
                                item.record.notes || '',
                              ]
                                .filter(Boolean)
                                .join(' · ') || (item.record.lateProofPhoto ? 'Foto bukti' : '—')}
                            </span>
                            {item.record.lateProofPhoto && (
                              <button
                                type="button"
                                onClick={() =>
                                  setPhotoPreviewModal({
                                    title: `Foto Bukti · ${item.employee.name}`,
                                    subtitle: `${item.record.date} · Masuk ${item.record.checkIn || '—'}`,
                                    reason: item.record.lateReason || item.record.notes,
                                    photoUrl: item.record.lateProofPhoto!,
                                  })
                                }
                                className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded hover:bg-amber-100 shrink-0 cursor-pointer"
                              >
                                <Camera className="w-3 h-3" />
                                <span>Foto</span>
                              </button>
                            )}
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

          {/* Authorized Late Arrival Permit Audit Table */}
          {latePermitLogs.length > 0 && (
            <div className="bg-white border border-teal-200 rounded-xl overflow-hidden">
              <div className="px-4 sm:px-5 py-3.5 border-b border-teal-100 bg-teal-50/70 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <div>
                  <h3 className="font-display text-sm font-semibold text-teal-950">
                    Riwayat Izin Datang Terlambat Resmi ({latePermitLogs.length} Catatan)
                  </h3>
                  <p className="text-xs text-teal-800 mt-0.5">
                    Izin resmi masuk terlambat yang disetujui — tetap dihitung hadir &amp; bebas denda keterlambatan
                  </p>
                </div>
                <span className="self-start sm:self-auto text-[11px] font-semibold px-2.5 py-1 rounded-md bg-white border border-teal-200 text-teal-800 whitespace-nowrap shrink-0">
                  Bebas Potongan Gaji
                </span>
              </div>

              {/* Mobile Card List (< md) */}
              <div className="md:hidden divide-y divide-teal-100/70">
                {latePermitLogs.map((item) => (
                  <div key={item.record.id} className="p-4 space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-slate-900 truncate">
                          {item.employee.name}
                        </div>
                        <div className="text-xs text-slate-500 truncate">
                          <span className="font-mono">{item.employee.employeeCode}</span> · {item.employee.department}
                        </div>
                      </div>
                      <span className="font-mono text-[11px] font-semibold text-teal-800 shrink-0">
                        {item.record.date}
                      </span>
                    </div>
                    <div className="font-mono text-xs text-teal-800 tabular-nums">
                      {item.record.checkIn
                        ? `Aktual ${item.record.checkIn}`
                        : item.record.latePermitEstimatedArrival
                        ? `Est. ${item.record.latePermitEstimatedArrival}`
                        : '—'}
                      {item.diffMins > 0 && ` (+${item.diffMins} mnt)`}
                    </div>
                    <div className="text-xs text-slate-700">
                      {item.record.latePermitReason || item.record.notes || '—'} ·{' '}
                      <span className="font-medium text-slate-600">
                        ACC: {item.record.latePermitApprovedBy || 'Admin HR'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>

              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-500">
                      <th className="py-3 px-4">Tanggal</th>
                      <th className="py-3 px-4">Karyawan</th>
                      <th className="py-3 px-4">Est. Tiba / Aktual</th>
                      <th className="py-3 px-4">Alasan Izin</th>
                      <th className="py-3 px-4">Disetujui Oleh</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {latePermitLogs.map((item) => (
                      <tr key={item.record.id} className="hover:bg-teal-50/30">
                        <td className="py-3 px-4 font-mono text-xs text-slate-800 whitespace-nowrap">
                          {item.record.date}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-900">
                            {item.employee.name}
                          </div>
                          <div className="text-xs text-slate-500">
                            <span className="font-mono">{item.employee.employeeCode}</span> ·{' '}
                            {item.employee.department}
                          </div>
                        </td>
                        <td className="py-3 px-4 font-mono text-xs text-teal-800 whitespace-nowrap tabular-nums">
                          {item.record.checkIn
                            ? `Aktual ${item.record.checkIn}`
                            : item.record.latePermitEstimatedArrival
                            ? `Est. ${item.record.latePermitEstimatedArrival}`
                            : '—'}
                          {item.diffMins > 0 && (
                            <span className="ml-1.5 text-slate-500">
                              (+{item.diffMins} mnt)
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-800 max-w-xs">
                          {item.record.latePermitReason || item.record.notes || '—'}
                        </td>
                        <td className="py-3 px-4 text-xs font-medium text-slate-700 whitespace-nowrap">
                          {item.record.latePermitApprovedBy || 'Admin HR'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      ) : (
        /* TAB 3: RINCIAN KARYAWAN RESIGN */
        <div className="space-y-4 sm:space-y-6">
          <div className="surface-3d-dark rounded-2xl p-4 sm:p-5 text-white print:text-slate-900 print:border print:border-slate-300 relative overflow-hidden">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-20 -right-16 w-64 h-64 rounded-full bg-rose-500/15 blur-3xl print:hidden"
            />
            <div className="relative flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-4 border-b border-slate-800 print:border-slate-200">
              <div>
                <h2 className="font-display text-base sm:text-lg font-bold text-white print:text-slate-900 tracking-tight">
                  Rekapitulasi Detail Karyawan Resign —{' '}
                  {resignPeriodMode === 'all'
                    ? 'Seluruh Riwayat Kerja'
                    : formatIndonesianMonth(selectedMonth)}
                </h2>
                <p className="text-xs text-slate-400 print:text-slate-600 mt-0.5">
                  Rincian lengkap jumlah hari hadir, keterlambatan, izin/sakit/alpha, jam kerja, lembur, dan uang makan sebelum resign
                </p>
              </div>
              <span className="font-mono text-xs text-rose-300 print:text-slate-800 font-semibold tabular-nums px-2.5 py-1 rounded-lg bg-slate-900/80 print:bg-slate-100 border border-slate-800 print:border-slate-200 self-start sm:self-auto">
                {resignedAggregate.count} Karyawan Resign
              </span>
            </div>

            <div className="relative mt-3.5 sm:mt-4 grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
              <Tilt3DCard className="surface-3d rounded-2xl p-3 sm:p-4 text-slate-900">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] sm:text-xs font-semibold text-slate-500 truncate">
                    Karyawan Resign
                  </span>
                  <span className="icon-cube-3d w-7 h-7 rounded-lg bg-gradient-to-br from-rose-500 to-red-700 text-white flex items-center justify-center shrink-0">
                    <UserX className="w-3.5 h-3.5" />
                  </span>
                </div>
                <div className="mt-2 font-mono text-lg sm:text-2xl font-bold text-slate-900 tabular-nums">
                  {resignedAggregate.count}{' '}
                  <span className="text-[11px] sm:text-xs font-normal text-slate-500">org</span>
                </div>
                <div className="mt-1 text-[10.5px] sm:text-[11px] text-slate-500 font-mono tabular-nums">
                  Est. Uang Makan: {formatRupiah(resignedAggregate.totalMealAllowance)}
                </div>
              </Tilt3DCard>

              <Tilt3DCard className="surface-3d rounded-2xl p-3 sm:p-4 text-slate-900">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] sm:text-xs font-semibold text-slate-500 truncate">
                    Total Hari Hadir
                  </span>
                  <span className="icon-cube-3d w-7 h-7 rounded-lg bg-gradient-to-br from-emerald-500 to-teal-700 text-white flex items-center justify-center shrink-0">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  </span>
                </div>
                <div className="mt-2 font-mono text-lg sm:text-2xl font-bold text-emerald-700 tabular-nums">
                  {resignedAggregate.totalAttendedDays}{' '}
                  <span className="text-[11px] sm:text-xs font-normal text-slate-500">hari</span>
                </div>
                <div className="mt-1 text-[10.5px] sm:text-[11px] text-slate-600 font-mono tabular-nums truncate">
                  Tepat {resignedAggregate.totalHadir} · Kerja {resignedAggregate.totalWorkHours.toFixed(1)}j
                </div>
              </Tilt3DCard>

              <Tilt3DCard className="surface-3d rounded-2xl p-3 sm:p-4 text-slate-900">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] sm:text-xs font-semibold text-slate-500 truncate">
                    Telat &amp; Plg Cepat
                  </span>
                  <span className="icon-cube-3d w-7 h-7 rounded-lg bg-gradient-to-br from-amber-500 to-orange-600 text-white flex items-center justify-center shrink-0">
                    <Clock className="w-3.5 h-3.5" />
                  </span>
                </div>
                <div className="mt-2 font-mono text-lg sm:text-2xl font-bold text-amber-700 tabular-nums">
                  {resignedAggregate.totalLateCount + resignedAggregate.totalPulangCepat}{' '}
                  <span className="text-[11px] sm:text-xs font-normal text-slate-500">kali</span>
                </div>
                <div className="mt-1 text-[10.5px] sm:text-[11px] text-slate-600 font-mono tabular-nums truncate">
                  Sisa tunggakan: {formatMinutesAsHoursMinutes(resignedAggregate.totalRemainingLateMinutes)}
                </div>
              </Tilt3DCard>

              <Tilt3DCard className="surface-3d rounded-2xl p-3 sm:p-4 text-slate-900">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] sm:text-xs font-semibold text-slate-500 truncate">
                    Absen &amp; Lembur
                  </span>
                  <span className="icon-cube-3d w-7 h-7 rounded-lg bg-gradient-to-br from-blue-500 to-indigo-700 text-white flex items-center justify-center shrink-0">
                    <CalendarDays className="w-3.5 h-3.5" />
                  </span>
                </div>
                <div className="mt-2 font-mono text-lg sm:text-2xl font-bold text-slate-900 tabular-nums">
                  {resignedAggregate.totalIzin +
                    resignedAggregate.totalSakit +
                    resignedAggregate.totalAlpha}{' '}
                  <span className="text-[11px] sm:text-xs font-normal text-slate-500">absen</span>
                </div>
                <div className="mt-1 text-[10.5px] sm:text-[11px] text-slate-600 font-mono tabular-nums truncate">
                  I:{resignedAggregate.totalIzin} S:{resignedAggregate.totalSakit} A:{resignedAggregate.totalAlpha} · Lembur {resignedAggregate.totalOvertimeHours.toFixed(1)}j
                </div>
              </Tilt3DCard>
            </div>
          </div>

          <div className="surface-3d rounded-2xl overflow-hidden">
            <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex p-1 bg-slate-200/70 rounded-lg border border-slate-200">
                  <button
                    type="button"
                    onClick={() => setResignPeriodMode('all')}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      resignPeriodMode === 'all'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Semua Riwayat
                  </button>
                  <button
                    type="button"
                    onClick={() => setResignPeriodMode('month')}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      resignPeriodMode === 'month'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Bulan {formatIndonesianMonth(selectedMonth)}
                  </button>
                </div>
              </div>

              <div className="relative w-full lg:w-72">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={resignSearch}
                  onChange={(e) => setResignSearch(e.target.value)}
                  placeholder="Cari nama, kode, atau alasan resign..."
                  className="w-full pl-8 pr-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>
            </div>

            {resignedEmployeesTotal === 0 ? (
              <div className="py-14 px-6 text-center">
                <UserX className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                <p className="text-sm font-semibold text-slate-900">
                  Belum ada karyawan berstatus Resign
                </p>
                <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                  Karyawan yang dinonaktifkan sebagai resign dari menu Jadwal &amp; Karyawan akan muncul di sini beserta rincian jumlah hari hadir dan riwayat absensinya.
                </p>
              </div>
            ) : resignedSummaries.length === 0 ? (
              <div className="py-12 px-6 text-center text-xs text-slate-500">
                Tidak ada karyawan resign yang cocok dengan filter pencarian saat ini.
              </div>
            ) : (
              <>
                {/* Mobile Card List (< md) */}
                <div className="md:hidden divide-y divide-slate-100">
                  {resignedSummaries.map((item) => (
                    <div key={item.employee.id} className="p-4 space-y-3 bg-rose-50/15">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-sm font-semibold text-slate-900 truncate">
                              {item.employee.name}
                            </span>
                            {item.employee.isTraining && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 rounded">
                                <GraduationCap className="w-2.5 h-2.5" />
                                Training
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-500 mt-0.5 truncate">
                            <span className="font-mono">{item.employee.employeeCode}</span> ·{' '}
                            {item.employee.department} · {item.employee.position}
                          </div>
                        </div>
                        <span className="font-mono text-[11px] font-semibold text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded shrink-0">
                          {item.employee.resignedAt
                            ? formatIndonesianDate(item.employee.resignedAt)
                            : 'Resign'}
                        </span>
                      </div>

                      {item.employee.resignReason && (
                        <div className="text-xs text-rose-800/90 bg-rose-50/70 border border-rose-200/70 rounded-lg px-2.5 py-1.5">
                          Ket.: {item.employee.resignReason}
                        </div>
                      )}

                      <div className="grid grid-cols-4 gap-1.5 text-center font-mono tabular-nums">
                        <div className="p-2 rounded-lg bg-emerald-50 border border-emerald-200/80">
                          <div className="text-[10px] text-emerald-700">Hadir</div>
                          <div className="text-sm font-bold text-emerald-900">
                            {item.totalAttendedDays}
                          </div>
                        </div>
                        <div className="p-2 rounded-lg bg-amber-50 border border-amber-200/80">
                          <div className="text-[10px] text-amber-700">Telat</div>
                          <div className="text-sm font-bold text-amber-900">
                            {item.terlambatCount}
                          </div>
                        </div>
                        <div className="p-2 rounded-lg bg-slate-50 border border-slate-200">
                          <div className="text-[10px] text-slate-600">I/S/A</div>
                          <div className="text-xs font-bold text-slate-900 mt-0.5">
                            {item.izinCount}/{item.sakitCount}/{item.alphaCount}
                          </div>
                        </div>
                        <div className="p-2 rounded-lg bg-blue-50 border border-blue-200/80">
                          <div className="text-[10px] text-blue-700">Rasio</div>
                          <div className="text-sm font-bold text-blue-900">
                            {item.attendancePct}%
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-1 text-xs">
                        <div className="text-slate-600 font-mono tabular-nums truncate">
                          Kerja {item.totalWorkHours.toFixed(1)}j · Lembur{' '}
                          {item.totalOvertimeHours.toFixed(1)}j · Makan{' '}
                          <strong className="text-slate-900">
                            {formatRupiah(item.estimatedMealAllowance)}
                          </strong>
                        </div>
                        <button
                          type="button"
                          onClick={() => setDetailResignEmp(item.employee)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-rose-800 bg-rose-50 border border-rose-200 rounded-lg hover:bg-rose-100 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          <span>Rincian</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Desktop Table (>= md) */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-500">
                        <th className="py-3 px-4 min-w-[210px]">Karyawan &amp; Tgl Resign</th>
                        <th className="py-3 px-3 text-center">Rentang Data</th>
                        <th className="py-3 px-3 text-center">Hari Hadir</th>
                        <th className="py-3 px-3 text-center">Telat &amp; Plg Cepat</th>
                        <th className="py-3 px-3 text-center">Izin / Sakit / Alpha</th>
                        <th className="py-3 px-3 text-right">Jam Kerja &amp; Lembur</th>
                        <th className="py-3 px-3 text-right">Est. Uang Makan</th>
                        <th className="py-3 px-3 text-center">Rasio</th>
                        <th className="py-3 px-4 text-right">Rincian</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs">
                      {resignedSummaries.map((item) => (
                        <tr key={item.employee.id} className="hover:bg-rose-50/20">
                          <td className="py-3.5 px-4">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-semibold text-slate-900 text-sm">
                                {item.employee.name}
                              </span>
                              {item.employee.isTraining && (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 rounded">
                                  <GraduationCap className="w-2.5 h-2.5" />
                                  Training
                                </span>
                              )}
                            </div>
                            <div className="text-slate-500 mt-0.5">
                              <span className="font-mono">{item.employee.employeeCode}</span> ·{' '}
                              {item.employee.department} · {item.employee.position}
                            </div>
                            <div className="text-[11px] font-medium text-rose-700 mt-0.5">
                              Resign:{' '}
                              <span className="font-mono">
                                {item.employee.resignedAt
                                  ? formatIndonesianDate(item.employee.resignedAt)
                                  : 'Tanggal belum diatur'}
                              </span>
                              {item.employee.resignReason && ` · ${item.employee.resignReason}`}
                            </div>
                          </td>
                          <td className="py-3.5 px-3 text-center font-mono text-[11px] text-slate-600 tabular-nums whitespace-nowrap">
                            {item.firstRecordDate && item.lastRecordDate ? (
                              <>
                                <div>{item.firstRecordDate}</div>
                                <div className="text-slate-400">s/d {item.lastRecordDate}</div>
                              </>
                            ) : (
                              <span className="text-slate-400">Belum ada log</span>
                            )}
                          </td>
                          <td className="py-3.5 px-3 text-center font-mono tabular-nums">
                            <div className="text-sm font-bold text-emerald-700">
                              {item.totalAttendedDays} hr
                            </div>
                            <div className="text-[10.5px] text-slate-500">
                              Tepat {item.hadirCount}
                              {item.izinTerlambatCount > 0 && ` · IT ${item.izinTerlambatCount}`}
                            </div>
                          </td>
                          <td className="py-3.5 px-3 text-center font-mono tabular-nums">
                            <div className="font-semibold text-amber-800">
                              {item.terlambatCount}x telat
                              {item.pulangCepatCount > 0 && ` · ${item.pulangCepatCount}x PC`}
                            </div>
                            <div className="text-[10.5px] text-slate-500">
                              {item.totalShortageMinutes > 0
                                ? `${item.totalShortageMinutes} mnt (sisa ${item.remainingLateMinutes}m)`
                                : '0 menit'}
                            </div>
                          </td>
                          <td className="py-3.5 px-3 text-center font-mono tabular-nums">
                            <div className="text-slate-800 font-medium">
                              I:{item.izinCount} · S:{item.sakitCount} · A:{item.alphaCount}
                            </div>
                            <div className="text-[10.5px] text-slate-500">
                              Libur {item.liburCount} hr
                            </div>
                          </td>
                          <td className="py-3.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                            <div className="font-semibold text-slate-900">
                              {item.totalWorkHours.toFixed(1)} jam
                            </div>
                            <div className="text-[10.5px] text-blue-700">
                              Lembur {item.totalOvertimeHours.toFixed(1)} jam
                            </div>
                          </td>
                          <td className="py-3.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                            <div className="font-semibold text-slate-900">
                              {formatRupiah(item.estimatedMealAllowance)}
                            </div>
                            <div
                              className={`text-[10.5px] ${
                                !item.employee.isTraining && item.hasSpMealReduction
                                  ? 'text-rose-700 font-semibold'
                                  : 'text-slate-500'
                              }`}
                            >
                              {item.employee.isTraining
                                ? 'Rp 0 (Training)'
                                : item.hasSpMealReduction
                                  ? `${formatRupiah(item.mealAllowanceRate)}/hr · ${item.spLevelApplied || 'SP'} (-50%)`
                                  : `${formatRupiah(item.mealAllowanceRate)}/hr`}
                            </div>
                          </td>
                          <td className="py-3.5 px-3 text-center font-mono tabular-nums">
                            <span
                              className={`inline-block px-2 py-0.5 rounded font-semibold ${
                                item.attendancePct >= 85
                                  ? 'bg-emerald-50 text-emerald-800'
                                  : item.attendancePct >= 65
                                  ? 'bg-amber-50 text-amber-800'
                                  : 'bg-rose-50 text-rose-800'
                              }`}
                            >
                              {item.attendancePct}%
                            </span>
                          </td>
                          <td className="py-3.5 px-4 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => setDetailResignEmp(item.employee)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-rose-800 bg-rose-50 border border-rose-200 rounded-lg hover:bg-rose-100 transition-colors cursor-pointer"
                            >
                              <FileText className="w-3.5 h-3.5" />
                              <span>Detail</span>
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

      {/* Print-Only HRD Sign-off Block */}
      {companyProfile?.hrManagerName && (
        <div className="hidden print:flex justify-end pt-8">
          <div className="w-64 text-center text-xs text-slate-800">
            <div>
              {companyProfile.city ? `${companyProfile.city.split(',')[0]}, ` : ''}
              {formatIndonesianDate(getTodayDateStr())}
            </div>
            <div className="font-semibold mt-1">
              {companyProfile.hrManagerTitle || 'Manajer Sumber Daya Manusia'}
            </div>
            <div className="h-16" />
            <div className="font-bold underline underline-offset-4">
              {companyProfile.hrManagerName}
            </div>
            {companyDisplayName && (
              <div className="text-[11px] text-slate-600 mt-0.5">{companyDisplayName}</div>
            )}
          </div>
        </div>
      )}

      {/* Modal: Ganti Keterlambatan (Cicilan Tambahan Jam Kerja / Potongan Gaji) */}
      {settlementModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 p-0 sm:p-4 no-print"
          role="dialog"
          aria-modal="true"
          aria-labelledby="settlement-modal-title"
        >
          <div className="bg-white border border-slate-200 rounded-t-3xl sm:rounded-xl w-full max-w-lg shadow-xl overflow-hidden max-h-[92dvh] sm:max-h-[90vh] flex flex-col">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/70 shrink-0">
              <div>
                <h3
                  id="settlement-modal-title"
                  className="font-display text-base font-semibold text-slate-900"
                >
                  Ganti / Cicil Kekurangan Jam Kerja
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Periode {formatIndonesianMonth(selectedMonth)} — Ganti keterlambatan &amp; pulang cepat secara bertahap atau sekaligus
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSettlementModalOpen(false)}
                className="p-2 text-slate-400 hover:text-slate-700 rounded-md cursor-pointer"
                aria-label="Tutup modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmitSettlement} className="p-5 space-y-4 overflow-y-auto pb-safe">
              {formError && (
                <div className="p-3 bg-red-50 border border-red-200 text-red-800 text-xs rounded-lg">
                  {formError}
                </div>
              )}

              {/* Searchable Employee Picker */}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Cari &amp; Pilih Karyawan
                </label>
                <SearchableEmployeeSelect
                  value={formEmpId}
                  onChange={handleModalEmployeeChange}
                  options={lateEmployeeSummaries.map((s) => ({
                    id: s.employee.id,
                    code: s.employee.employeeCode,
                    name: s.employee.name,
                    department: s.employee.department,
                    subtitle: `${s.employee.department} · Kurang ${s.totalShortageMinutes} mnt${
                      s.totalEarlyLeaveMinutes > 0 ? ` (Plg cepat ${s.totalEarlyLeaveMinutes}m)` : ''
                    }`,
                    badgeText:
                      s.remainingLateMinutes === 0
                        ? 'Lunas'
                        : `Sisa ${s.remainingLateMinutes} mnt`,
                    badgeTone: s.remainingLateMinutes === 0 ? 'emerald' : 'amber',
                  }))}
                  placeholder="Cari nama atau kode karyawan..."
                />
              </div>

              {/* Balance Breakdown Box */}
              {selectedFormSummary && (
                <div className="grid grid-cols-3 gap-2.5 p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs">
                  <div>
                    <div className="text-slate-500">Total Kurang Jam</div>
                    <div className="font-mono font-bold text-slate-900 mt-0.5 tabular-nums">
                      {selectedFormSummary.totalShortageMinutes} mnt
                    </div>
                    {(selectedFormSummary.totalLateMinutes > 0 ||
                      selectedFormSummary.totalEarlyLeaveMinutes > 0) && (
                      <div className="text-[10px] font-mono text-slate-500 mt-0.5 tabular-nums">
                        Telat {selectedFormSummary.totalLateMinutes}m · Plg{' '}
                        {selectedFormSummary.totalEarlyLeaveMinutes}m
                      </div>
                    )}
                  </div>
                  <div>
                    <div className="text-slate-500">Sudah Diganti</div>
                    <div className="font-mono font-bold text-blue-700 mt-0.5 tabular-nums">
                      {selectedFormSummary.totalSettledMinutes} mnt
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Sisa Tunggakan</div>
                    <div
                      className={`font-mono font-bold mt-0.5 tabular-nums ${
                        selectedFormSummary.remainingLateMinutes > 0
                          ? 'text-amber-700'
                          : 'text-emerald-700'
                      }`}
                    >
                      {selectedFormSummary.remainingLateMinutes} mnt
                    </div>
                  </div>
                </div>
              )}

              {/* Method Selector */}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Metode Penggantian
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setFormMethod('tambahan_jam_kerja');
                      const range = computeExtraRangeForPlacement(
                        formExtraPlacement,
                        formMinutes,
                        selectedFormShiftBounds
                      );
                      setFormExtraStart(range.start);
                      setFormExtraEnd(range.end);
                      setFormError(null);
                    }}
                    className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                      formMethod === 'tambahan_jam_kerja'
                        ? 'bg-blue-50 border-blue-600 text-blue-950'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center gap-2 text-xs font-semibold">
                      <Clock className="w-4 h-4 text-blue-700 shrink-0" />
                      <span>Tambahan Jam Kerja</span>
                    </div>
                    <div className="text-[11px] text-slate-500 mt-1">
                      Ganti di awal shift, akhir shift, atau hari libur
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setFormMethod('potongan_gaji');
                      setFormDeductionAmount(formMinutes * defaultRatePerMinute);
                      setFormError(null);
                    }}
                    className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                      formMethod === 'potongan_gaji'
                        ? 'bg-rose-50 border-rose-600 text-rose-950'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center gap-2 text-xs font-semibold">
                      <Banknote className="w-4 h-4 text-rose-700 shrink-0" />
                      <span>Potongan Gaji</span>
                    </div>
                    <div className="text-[11px] text-slate-500 mt-1">
                      Tutup tunggakan dengan pemotongan gaji
                    </div>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Tanggal Pelaksanaan
                  </label>
                  <input
                    type="date"
                    value={formDate}
                    onChange={(e) => handleFormDateChange(e.target.value)}
                    required
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Jumlah Menit Diganti (Cicilan)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={10000}
                    value={formMinutes || ''}
                    onChange={(e) => handleMinutesChange(Number(e.target.value) || 0)}
                    required
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
              </div>

              {/* Quick installment buttons */}
              {selectedFormSummary && selectedFormSummary.remainingLateMinutes > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-slate-500 mr-1">Pilih cepat:</span>
                  {[15, 30, 45, 60]
                    .filter((m) => m < selectedFormSummary.remainingLateMinutes)
                    .map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => handleMinutesChange(preset)}
                        className="px-2.5 py-1 text-xs font-mono font-medium text-slate-700 bg-slate-100 border border-slate-200 rounded-md hover:bg-slate-200 cursor-pointer"
                      >
                        {preset} mnt
                      </button>
                    ))}
                  <button
                    type="button"
                    onClick={() =>
                      handleMinutesChange(selectedFormSummary.remainingLateMinutes)
                    }
                    className="px-2.5 py-1 text-xs font-mono font-semibold text-blue-800 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100 cursor-pointer"
                  >
                    Lunasi Semua ({selectedFormSummary.remainingLateMinutes} mnt)
                  </button>
                </div>
              )}

              {/* Method-specific fields */}
              {formMethod === 'tambahan_jam_kerja' ? (
                <div
                  className={`p-3.5 border rounded-lg space-y-3 ${
                    formExtraPlacement === 'hari_libur'
                      ? 'bg-emerald-50/60 border-emerald-200'
                      : 'bg-blue-50/50 border-blue-200/80'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                    <div
                      className={`text-xs font-semibold ${
                        formExtraPlacement === 'hari_libur' ? 'text-emerald-950' : 'text-blue-950'
                      }`}
                    >
                      Waktu Penggantian Jam Kerja
                    </div>
                    {selectedFormDateOffInfo.isOff ? (
                      <span className="text-[11px] font-semibold text-emerald-800 bg-emerald-100 border border-emerald-200 px-2 py-0.5 rounded w-fit">
                        Hari Libur Karyawan (
                        {selectedFormDateOffInfo.reason === 'khusus'
                          ? 'Libur Khusus'
                          : 'Libur Mingguan'}
                        )
                      </span>
                    ) : (
                      <span className="text-[11px] font-mono text-blue-800">
                        {selectedFormShiftBounds.shiftName}: {selectedFormShiftBounds.shiftStart}–
                        {selectedFormShiftBounds.shiftEnd}
                      </span>
                    )}
                  </div>

                  {/* Placement Toggle: Awal Shift vs Akhir Shift vs Hari Libur */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => handlePlacementChange('awal_shift')}
                      className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                        formExtraPlacement === 'awal_shift'
                          ? 'bg-blue-700 border-blue-700 text-white shadow-xs'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <div className="text-xs font-semibold">Awal Shift</div>
                      <div
                        className={`text-[10.5px] font-mono mt-0.5 ${
                          formExtraPlacement === 'awal_shift' ? 'text-blue-100' : 'text-slate-500'
                        }`}
                      >
                        Sebelum {selectedFormShiftBounds.shiftStart}
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => handlePlacementChange('akhir_shift')}
                      className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                        formExtraPlacement === 'akhir_shift'
                          ? 'bg-blue-700 border-blue-700 text-white shadow-xs'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <div className="text-xs font-semibold">Akhir Shift</div>
                      <div
                        className={`text-[10.5px] font-mono mt-0.5 ${
                          formExtraPlacement === 'akhir_shift' ? 'text-blue-100' : 'text-slate-500'
                        }`}
                      >
                        Setelah {selectedFormShiftBounds.shiftEnd}
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => handlePlacementChange('hari_libur')}
                      className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                        formExtraPlacement === 'hari_libur'
                          ? 'bg-emerald-700 border-emerald-700 text-white shadow-xs'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-emerald-50/70'
                      }`}
                    >
                      <div className="text-xs font-semibold">Hari Libur</div>
                      <div
                        className={`text-[10.5px] mt-0.5 ${
                          formExtraPlacement === 'hari_libur' ? 'text-emerald-100' : 'text-slate-500'
                        }`}
                      >
                        Masuk di hari libur
                      </div>
                    </button>
                  </div>

                  {formExtraPlacement === 'hari_libur' && employeeOffDatesInSelectedMonth.length > 0 && (
                    <div className="space-y-1.5 pt-0.5">
                      <div className="text-[11px] font-medium text-emerald-900">
                        Pilih cepat tanggal libur {selectedFormEmployee?.name || 'karyawan'} ({formatIndonesianMonth(selectedMonth)}):
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {employeeOffDatesInSelectedMonth.slice(0, 12).map((offItem) => {
                          const isSelectedDate = formDate === offItem.date;
                          return (
                            <button
                              key={offItem.date}
                              type="button"
                              onClick={() => handleFormDateChange(offItem.date)}
                              className={`px-2 py-1 text-[11px] font-mono rounded-md border transition-colors cursor-pointer ${
                                isSelectedDate
                                  ? 'bg-emerald-700 border-emerald-700 text-white font-semibold'
                                  : 'bg-white border-emerald-200 text-emerald-900 hover:bg-emerald-100'
                              }`}
                            >
                              {offItem.date.slice(8, 10)}/{offItem.date.slice(5, 7)}
                              {offItem.reason === 'khusus' ? ' *' : ''}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {formExtraPlacement === 'hari_libur' &&
                    !selectedFormDateOffInfo.isOff &&
                    selectedFormEmployee && (
                      <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-2.5 py-1.5">
                        Tanggal <strong>{formDate}</strong> bukan jadwal libur rutin (
                        {formatOffDaysSummary(selectedFormEmployee.offDays)}). Anda tetap bisa menyimpannya atau pilih tanggal libur di atas.
                      </div>
                    )}

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] text-slate-600 mb-1">
                        {formExtraPlacement === 'hari_libur' ? 'Jam Mulai Pengganti' : 'Mulai Tambahan'}
                      </label>
                      <input
                        type="time"
                        value={formExtraStart}
                        onChange={(e) =>
                          handleExtraTimeRangeChange(e.target.value, formExtraEnd)
                        }
                        className="w-full px-2.5 py-1.5 text-sm font-mono bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-600 mb-1">
                        {formExtraPlacement === 'hari_libur' ? 'Jam Selesai Pengganti' : 'Selesai Tambahan'}
                      </label>
                      <input
                        type="time"
                        value={formExtraEnd}
                        onChange={(e) =>
                          handleExtraTimeRangeChange(formExtraStart, e.target.value)
                        }
                        className="w-full px-2.5 py-1.5 text-sm font-mono bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                      />
                    </div>
                  </div>

                  <div
                    className={`text-[11px] ${
                      formExtraPlacement === 'hari_libur' ? 'text-emerald-900/90' : 'text-blue-900/80'
                    }`}
                  >
                    {formExtraPlacement === 'hari_libur'
                      ? `Karyawan mengganti utang jam kerja pada hari libur (${formExtraStart || '—'} s/d ${formExtraEnd || '—'}).`
                      : formExtraPlacement === 'awal_shift'
                        ? `Karyawan datang lebih awal sebelum jam mulai shift (${formExtraStart || '—'} s/d ${formExtraEnd || '—'}).`
                        : `Karyawan menambah jam kerja setelah jam pulang shift (${formExtraStart || '—'} s/d ${formExtraEnd || '—'}).`}
                  </div>
                </div>
              ) : (
                <div className="p-3 bg-rose-50/50 border border-rose-200/80 rounded-lg space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-medium text-rose-950">
                      Nominal Potongan Gaji (Rp)
                    </label>
                    <span className="text-[11px] font-mono text-rose-700">
                      Tarif default: {formatRupiah(defaultRatePerMinute)}/mnt
                    </span>
                  </div>
                  <input
                    type="number"
                    min={0}
                    step={500}
                    value={formDeductionAmount}
                    onChange={(e) =>
                      setFormDeductionAmount(Math.max(0, Number(e.target.value) || 0))
                    }
                    className="w-full px-3 py-2 text-sm font-mono bg-white border border-rose-200 rounded-md focus:outline-none focus:ring-2 focus:ring-rose-600/20 focus:border-rose-600"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Catatan Admin
                </label>
                <input
                  type="text"
                  value={formNotes}
                  onChange={(e) => setFormNotes(e.target.value)}
                  maxLength={250}
                  placeholder={
                    formMethod === 'tambahan_jam_kerja'
                      ? 'Contoh: Cicil 30 mnt hari ini (selesai stok opname)'
                      : 'Contoh: Potong gaji periode bulan berjalan'
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>

              {/* Live Calculation Preview */}
              {selectedFormSummary && formMinutes > 0 && (
                <div className="p-3 bg-slate-900 text-slate-100 rounded-lg text-xs flex items-center justify-between gap-3">
                  <span>Sisa tunggakan setelah transaksi ini:</span>
                  <span className="font-mono font-bold tabular-nums">
                    {Math.max(0, selectedFormSummary.remainingLateMinutes - formMinutes) === 0
                      ? '0 mnt (LUNAS)'
                      : `${Math.max(
                          0,
                          selectedFormSummary.remainingLateMinutes - formMinutes
                        )} mnt (masih bisa dicicil)`}
                  </span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setSettlementModalOpen(false)}
                  className="flex-1 sm:flex-initial px-4 py-2.5 sm:py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={submittingSettlement}
                  className="flex-1 sm:flex-initial px-4 py-2.5 sm:py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
                >
                  {submittingSettlement ? 'Menyimpan...' : 'Simpan Penggantian'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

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
                <span className="font-semibold">Keterangan: </span>
                {photoPreviewModal.reason}
              </div>
            )}
          </div>
        </div>
      )}

      {detailResignEmp && (
        <ResignedEmployeeDetailModal
          employee={detailResignEmp}
          attendanceRecords={attendanceRecords}
          lateSettlements={lateSettlements}
          warningLetters={warningLetters}
          settings={settings}
          isExportLocked={isReportExportLocked}
          onRequestExportUnlock={() => onRequestFeatureUnlock?.('rekap-ekspor')}
          onClose={() => setDetailResignEmp(null)}
        />
      )}
    </div>
  );
};
