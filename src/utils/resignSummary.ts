import {
  AppSettings,
  AttendanceRecord,
  calculateDurationHours,
  calculateEarlyLeaveMinutes,
  calculateLatenessMinutes,
  Employee,
  getEmployeeMealAllowanceRate,
  getEmployeeSpForPeriod,
  isEmployeeShiftAssigned,
  LateSettlement,
  resolveAttendanceShift,
  resolveEmployeeDefaultShiftForDate,
  WarningLetter,
  WarningLetterLevel,
} from '../types';
import { sanitizeProofPhotoDataUrl } from './imageCompression';

export interface ResignedDailyRecordDetail {
  record: AttendanceRecord;
  resolvedShiftName: string;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  workHours: number;
  hasSickNote: boolean;
}

export interface ResignedEmployeeAttendanceSummary {
  employee: Employee;
  periodFilter: 'all' | string;
  availableMonths: string[];
  firstRecordDate: string | null;
  lastRecordDate: string | null;
  totalRecordsCount: number;
  hadirCount: number;
  izinTerlambatCount: number;
  terlambatCount: number;
  pulangCepatCount: number;
  totalAttendedDays: number;
  izinCount: number;
  sakitCount: number;
  sakitWithNoteCount: number;
  sakitWithoutNoteCount: number;
  alphaCount: number;
  liburCount: number;
  workDaysRecorded: number;
  attendancePct: number;
  totalWorkHours: number;
  totalOvertimeHours: number;
  totalLateMinutes: number;
  totalEarlyLeaveMinutes: number;
  totalShortageMinutes: number;
  settledWorkMinutes: number;
  settledSalaryMinutes: number;
  settledDeductionAmount: number;
  remainingLateMinutes: number;
  mealAllowanceRate: number;
  hasSpMealReduction: boolean;
  spLevelApplied?: WarningLetterLevel;
  estimatedMealAllowance: number;
  warningLetters: WarningLetter[];
  dailyDetails: ResignedDailyRecordDetail[];
}

export function buildResignedEmployeeSummary(params: {
  employee: Employee;
  attendanceRecords: AttendanceRecord[];
  lateSettlements?: LateSettlement[];
  warningLetters?: WarningLetter[];
  settings?: AppSettings;
  periodFilter?: 'all' | string;
}): ResignedEmployeeAttendanceSummary {
  const {
    employee,
    attendanceRecords,
    lateSettlements = [],
    warningLetters = [],
    settings,
    periodFilter = 'all',
  } = params;

  const empAllRecords = attendanceRecords
    .filter((r) => r.employeeId === employee.id)
    .sort((a, b) => a.date.localeCompare(b.date));

  const empAllSettlements = lateSettlements.filter(
    (s) => s.employeeId === employee.id
  );

  const monthSet = new Set<string>();
  for (const r of empAllRecords) {
    if (r.date.length >= 7) monthSet.add(r.date.slice(0, 7));
  }
  for (const s of empAllSettlements) {
    if (s.yearMonth && /^\d{4}-\d{2}$/.test(s.yearMonth)) {
      monthSet.add(s.yearMonth);
    }
  }
  if (employee.resignedAt && /^\d{4}-\d{2}-\d{2}$/.test(employee.resignedAt)) {
    monthSet.add(employee.resignedAt.slice(0, 7));
  }
  const availableMonths = Array.from(monthSet).sort((a, b) => b.localeCompare(a));

  const scopedRecords =
    periodFilter === 'all'
      ? empAllRecords
      : empAllRecords.filter((r) => r.date.startsWith(periodFilter));

  const scopedSettlements =
    periodFilter === 'all'
      ? empAllSettlements
      : empAllSettlements.filter((s) => s.yearMonth === periodFilter);

  const shifts = settings?.shifts ?? [];

  let hadirCount = 0;
  let izinTerlambatCount = 0;
  let terlambatCount = 0;
  let pulangCepatCount = 0;
  let izinCount = 0;
  let sakitCount = 0;
  let sakitWithNoteCount = 0;
  let alphaCount = 0;
  let liburCount = 0;
  let workHoursRaw = 0;
  let overtimeRaw = 0;
  let totalLateMinutes = 0;
  let totalEarlyLeaveMinutes = 0;

  const dailyDetails: ResignedDailyRecordDetail[] = [];

  for (const rec of scopedRecords) {
    if (rec.status === 'hadir') hadirCount += 1;
    else if (rec.status === 'izin_terlambat') izinTerlambatCount += 1;
    else if (rec.status === 'terlambat') terlambatCount += 1;
    else if (rec.status === 'pulang_cepat') pulangCepatCount += 1;
    else if (rec.status === 'izin') izinCount += 1;
    else if (rec.status === 'sakit') {
      sakitCount += 1;
      if (sanitizeProofPhotoDataUrl(rec.sickNotePhoto)) sakitWithNoteCount += 1;
    } else if (rec.status === 'alpha') alphaCount += 1;
    else if (rec.status === 'libur') liburCount += 1;

    const workHrs =
      rec.checkIn && rec.checkOut
        ? calculateDurationHours(rec.checkIn, rec.checkOut)
        : 0;
    const validWorkHrs = workHrs > 0 && workHrs <= 20 ? workHrs : 0;
    workHoursRaw += validWorkHrs;
    overtimeRaw += Number(rec.overtimeHours || 0);

    const shiftRes = rec.shiftName
      ? resolveAttendanceShift(employee, shifts, rec.shiftName)
      : resolveEmployeeDefaultShiftForDate(employee, rec.date, shifts);
    const hasShift = isEmployeeShiftAssigned(shiftRes.shiftName);
    const rawLate =
      rec.checkIn && shiftRes.shiftStart
        ? calculateLatenessMinutes(rec.checkIn, shiftRes.shiftStart)
        : 0;
    const isLateRec =
      rec.status === 'terlambat' ||
      ((rec.status === 'hadir' || rec.status === 'pulang_cepat') &&
        Boolean(rec.checkIn) &&
        Boolean(shiftRes.shiftStart) &&
        rawLate > shiftRes.lateToleranceMinutes);
    const lateMin = isLateRec ? rawLate : 0;

    const rawEarly =
      rec.checkOut && shiftRes.shiftEnd
        ? calculateEarlyLeaveMinutes(
            rec.checkOut,
            shiftRes.shiftEnd,
            shiftRes.shiftStart
          )
        : 0;
    const isEarlyRec =
      rec.status === 'pulang_cepat' ||
      ((rec.status === 'hadir' || rec.status === 'terlambat') &&
        Boolean(rec.checkOut) &&
        Boolean(shiftRes.shiftEnd) &&
        rawEarly > 0);
    const earlyMin = isEarlyRec ? rawEarly : 0;

    totalLateMinutes += lateMin;
    totalEarlyLeaveMinutes += earlyMin;

    dailyDetails.push({
      record: rec,
      resolvedShiftName: hasShift ? shiftRes.shiftName : '—',
      lateMinutes: lateMin,
      earlyLeaveMinutes: earlyMin,
      workHours: Math.round(validWorkHrs * 10) / 10,
      hasSickNote: Boolean(sanitizeProofPhotoDataUrl(rec.sickNotePhoto)),
    });
  }

  dailyDetails.sort((a, b) => b.record.date.localeCompare(a.record.date));

  const totalAttendedDays =
    hadirCount + izinTerlambatCount + terlambatCount + pulangCepatCount;
  const workDaysRecorded =
    totalAttendedDays + izinCount + sakitCount + alphaCount;
  const attendancePct =
    workDaysRecorded > 0
      ? Math.round((totalAttendedDays / workDaysRecorded) * 100)
      : 0;

  const totalWorkHours = Math.round(workHoursRaw * 10) / 10;
  const totalOvertimeHours = Math.round(overtimeRaw * 10) / 10;
  const totalShortageMinutes = totalLateMinutes + totalEarlyLeaveMinutes;

  const settledWorkMinutes = scopedSettlements
    .filter((s) => s.method === 'tambahan_jam_kerja')
    .reduce((acc, s) => acc + s.minutesSettled, 0);
  const salarySettlements = scopedSettlements.filter(
    (s) => s.method === 'potongan_gaji'
  );
  const settledSalaryMinutes = salarySettlements.reduce(
    (acc, s) => acc + s.minutesSettled,
    0
  );
  const settledDeductionAmount = salarySettlements.reduce(
    (acc, s) => acc + (s.deductionAmount || 0),
    0
  );
  const remainingLateMinutes = Math.max(
    0,
    totalShortageMinutes - (settledWorkMinutes + settledSalaryMinutes)
  );

  const empWarnings = warningLetters
    .filter((w) => w.employeeId === employee.id)
    .sort((a, b) =>
      (b.letterDate || b.createdAt || '').localeCompare(
        a.letterDate || a.createdAt || ''
      )
    );

  const defaultMealRate = Math.max(
    0,
    Math.round(Number(settings?.mealAllowancePerDay ?? 10000))
  );
  const periodSp =
    periodFilter === 'all'
      ? null
      : getEmployeeSpForPeriod(employee.id, empWarnings, periodFilter);
  const anySpInScopedMonths =
    periodFilter === 'all'
      ? empWarnings.find((w) => {
          const ym = (w.letterDate || w.createdAt || '').slice(0, 7);
          return (
            Boolean(getEmployeeSpForPeriod(employee.id, [w], ym || undefined)) &&
            scopedRecords.some((r) => r.date.startsWith(ym))
          );
        }) ?? null
      : periodSp;

  let estimatedMealAllowance = 0;
  if (!employee.isTraining) {
    for (const rec of scopedRecords) {
      if (
        rec.status !== 'hadir' &&
        rec.status !== 'izin_terlambat' &&
        rec.status !== 'terlambat' &&
        rec.status !== 'pulang_cepat'
      ) {
        continue;
      }
      const recYm = rec.date.slice(0, 7);
      const hasSpThisMonth = Boolean(
        getEmployeeSpForPeriod(employee.id, empWarnings, recYm)
      );
      estimatedMealAllowance += getEmployeeMealAllowanceRate(employee, defaultMealRate, {
        hasSp: hasSpThisMonth,
      });
    }
  }

  const mealAllowanceRate = getEmployeeMealAllowanceRate(employee, defaultMealRate, {
    hasSp: Boolean(periodSp),
  });
  const hasSpMealReduction = !employee.isTraining && Boolean(anySpInScopedMonths);
  const spLevelApplied = hasSpMealReduction ? anySpInScopedMonths?.level : undefined;

  return {
    employee,
    periodFilter,
    availableMonths,
    firstRecordDate: scopedRecords.length > 0 ? scopedRecords[0].date : null,
    lastRecordDate:
      scopedRecords.length > 0
        ? scopedRecords[scopedRecords.length - 1].date
        : null,
    totalRecordsCount: scopedRecords.length,
    hadirCount,
    izinTerlambatCount,
    terlambatCount,
    pulangCepatCount,
    totalAttendedDays,
    izinCount,
    sakitCount,
    sakitWithNoteCount,
    sakitWithoutNoteCount: sakitCount - sakitWithNoteCount,
    alphaCount,
    liburCount,
    workDaysRecorded,
    attendancePct,
    totalWorkHours,
    totalOvertimeHours,
    totalLateMinutes,
    totalEarlyLeaveMinutes,
    totalShortageMinutes,
    settledWorkMinutes,
    settledSalaryMinutes,
    settledDeductionAmount,
    remainingLateMinutes,
    mealAllowanceRate,
    hasSpMealReduction,
    ...(spLevelApplied ? { spLevelApplied } : {}),
    estimatedMealAllowance,
    warningLetters: empWarnings,
    dailyDetails,
  };
}
