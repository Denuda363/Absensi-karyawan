import {
  AttendanceRecord,
  BpjsDeductionMode,
  calculateEarlyLeaveMinutes,
  calculateLatenessMinutes,
  Employee,
  EmployeeFixedDeductionItem,
  EmployeeSalaryProfile,
  getMonthEffectiveWorkDays,
  LateSettlement,
  PayrollAdjustment,
  PayrollMonthlyStatus,
  PayrollRecordStatus,
  PayrollSettings,
  resolveAttendanceShift,
  resolveEmployeeDefaultShiftForDate,
  SalaryRaiseRecord,
  sanitizeFixedDeductions,
  ShiftConfig,
} from '../types';

export interface EmployeePayrollCalculation {
  employee: Employee;
  profile: EmployeeSalaryProfile;
  paydayDay: number;
  effectiveWorkDays: number;
  presentDays: number;
  hadirCount: number;
  terlambatCount: number;
  pulangCepatCount: number;
  izinTerlambatCount: number;
  izinCount: number;
  sakitCount: number;
  alphaCount: number;
  overtimeHours: number;
  totalLateMinutes: number;
  totalEarlyLeaveMinutes: number;
  totalShortageMinutes: number;
  workSettledMinutes: number;
  salarySettledMinutes: number;
  recordedLateDeduction: number;
  remainingLateMinutes: number;
  autoRemainingLateDeduction: number;
  totalLateDeduction: number;
  baseSalary: number;
  positionAllowance: number;
  transportMealAllowance: number;
  otherAllowance: number;
  overtimeHourlyRate: number;
  overtimePay: number;
  bonusItems: PayrollAdjustment[];
  totalBonus: number;
  extraAllowanceItems: PayrollAdjustment[];
  totalExtraAllowance: number;
  grossSalary: number;
  alphaDeduction: number;
  izinDeduction: number;
  bpjsKesehatanDeduction: number;
  bpjsKesehatanLabel: string;
  bpjsTkDeduction: number;
  bpjsTkLabel: string;
  fixedDeductionItems: EmployeeFixedDeductionItem[];
  totalFixedDeduction: number;
  otherDeductionItems: PayrollAdjustment[];
  totalOtherDeduction: number;
  totalDeductions: number;
  netSalary: number;
  latestRaise?: SalaryRaiseRecord;
  status: PayrollRecordStatus;
  paidAt?: string;
}

export function resolveBpjsComponentDeduction(params: {
  baseSalary: number;
  defaultPct: number;
  mode?: BpjsDeductionMode;
  value?: number;
}): { amount: number; label: string } {
  const { baseSalary, defaultPct, mode = 'default_pct', value = 0 } = params;
  if (mode === 'nonaktif') {
    return { amount: 0, label: 'Nonaktif' };
  }
  if (mode === 'custom_nominal') {
    const nominal = Math.max(0, Math.round(Number(value) || 0));
    return { amount: nominal, label: 'Nominal Khusus' };
  }
  if (mode === 'custom_pct') {
    const pct = Math.max(0, Math.min(50, Number(value) || 0));
    return {
      amount: Math.round((baseSalary * pct) / 100),
      label: `${pct}% Khusus`,
    };
  }
  const pct = Math.max(0, Number(defaultPct) || 0);
  return {
    amount: Math.round((baseSalary * pct) / 100),
    label: `${pct}% Pokok`,
  };
}

export function formatRupiah(amount: number): string {
  return `Rp ${Math.max(0, Math.round(amount)).toLocaleString('id-ID')}`;
}

export function calculateEmployeePayroll(params: {
  employee: Employee;
  attendanceRecords: AttendanceRecord[];
  lateSettlements: LateSettlement[];
  shifts: ShiftConfig[];
  lateDeductionPerMinute: number;
  payrollSettings: PayrollSettings;
  salaryProfile?: EmployeeSalaryProfile;
  adjustments: PayrollAdjustment[];
  salaryRaises?: SalaryRaiseRecord[];
  monthlyStatus?: PayrollMonthlyStatus;
  yearMonth: string;
}): EmployeePayrollCalculation {
  const {
    employee,
    attendanceRecords,
    lateSettlements,
    shifts,
    lateDeductionPerMinute,
    payrollSettings,
    salaryProfile,
    adjustments,
    salaryRaises = [],
    monthlyStatus,
    yearMonth,
  } = params;

  const profile: EmployeeSalaryProfile = salaryProfile ?? {
    employeeId: employee.id,
    baseSalary: 0,
    positionAllowance: 0,
    transportMealAllowance: 0,
    otherAllowance: 0,
    overtimeHourlyRate: payrollSettings.defaultOvertimeHourlyRate,
    paydayDay: payrollSettings.paydayDayOfMonth,
    paymentMethod: 'transfer',
    bankName: 'BCA',
    bankAccountNumber: '',
    bankAccountHolder: employee.name,
    notes: '',
  };

  const paydayDay = Math.max(
    1,
    Math.min(
      31,
      Math.round(profile.paydayDay ?? payrollSettings.paydayDayOfMonth ?? 25)
    )
  );

  const monthRecords = attendanceRecords.filter(
    (r) => r.employeeId === employee.id && r.date.startsWith(yearMonth)
  );

  const effectiveWorkDays = getMonthEffectiveWorkDays(employee, yearMonth);
  const hadirCount = monthRecords.filter((r) => r.status === 'hadir').length;
  const terlambatCount = monthRecords.filter((r) => r.status === 'terlambat').length;
  const pulangCepatCount = monthRecords.filter((r) => r.status === 'pulang_cepat').length;
  const izinTerlambatCount = monthRecords.filter(
    (r) => r.status === 'izin_terlambat'
  ).length;
  const presentDays =
    hadirCount + terlambatCount + pulangCepatCount + izinTerlambatCount;
  const izinCount = monthRecords.filter((r) => r.status === 'izin').length;
  const sakitCount = monthRecords.filter((r) => r.status === 'sakit').length;
  const alphaCount = monthRecords.filter((r) => r.status === 'alpha').length;
  const overtimeHours =
    Math.round(
      monthRecords.reduce((acc, r) => acc + (r.overtimeHours || 0), 0) * 10
    ) / 10;

  // Lateness & early leave shortage calculation unified with ReportsView & Excel export
  let totalLateMinutes = 0;
  let totalEarlyLeaveMinutes = 0;
  for (const r of monthRecords) {
    if (
      r.status !== 'hadir' &&
      r.status !== 'terlambat' &&
      r.status !== 'pulang_cepat'
    ) {
      continue;
    }
    const recShift = r.shiftName
      ? resolveAttendanceShift(employee, shifts, r.shiftName)
      : resolveEmployeeDefaultShiftForDate(employee, r.date, shifts);
    const rawLate =
      r.checkIn && recShift.shiftStart
        ? calculateLatenessMinutes(r.checkIn, recShift.shiftStart)
        : 0;
    const isLateRecord =
      r.status === 'terlambat' ||
      ((r.status === 'hadir' || r.status === 'pulang_cepat') &&
        Boolean(r.checkIn) &&
        Boolean(recShift.shiftStart) &&
        rawLate > recShift.lateToleranceMinutes);
    if (isLateRecord) {
      totalLateMinutes += rawLate;
    }

    const rawEarly =
      r.checkOut && recShift.shiftEnd
        ? calculateEarlyLeaveMinutes(
            r.checkOut,
            recShift.shiftEnd,
            recShift.shiftStart
          )
        : 0;
    const isEarlyRecord =
      r.status === 'pulang_cepat' ||
      ((r.status === 'hadir' || r.status === 'terlambat') &&
        Boolean(r.checkOut) &&
        Boolean(recShift.shiftEnd) &&
        rawEarly > 0);
    if (isEarlyRecord) {
      totalEarlyLeaveMinutes += rawEarly;
    }
  }
  const totalShortageMinutes = totalLateMinutes + totalEarlyLeaveMinutes;

  const empSettlements = lateSettlements.filter(
    (s) => s.employeeId === employee.id && s.yearMonth === yearMonth
  );
  let workSettledMinutes = 0;
  let salarySettledMinutes = 0;
  let recordedLateDeduction = 0;

  for (const s of empSettlements) {
    if (s.method === 'tambahan_jam_kerja') {
      workSettledMinutes += s.minutesSettled;
    } else {
      salarySettledMinutes += s.minutesSettled;
      recordedLateDeduction += s.deductionAmount || 0;
    }
  }

  const totalSettledMinutes = workSettledMinutes + salarySettledMinutes;
  const remainingLateMinutes = Math.max(0, totalShortageMinutes - totalSettledMinutes);
  const autoRemainingLateDeduction = payrollSettings.autoDeductRemainingLate
    ? Math.round(remainingLateMinutes * Math.max(0, lateDeductionPerMinute))
    : 0;
  const totalLateDeduction = recordedLateDeduction + autoRemainingLateDeduction;

  // Earnings
  const baseSalary = Math.max(0, Math.round(profile.baseSalary || 0));
  const positionAllowance = Math.max(0, Math.round(profile.positionAllowance || 0));
  const transportMealAllowance = Math.max(
    0,
    Math.round(profile.transportMealAllowance || 0)
  );
  const otherAllowance = Math.max(0, Math.round(profile.otherAllowance || 0));
  const overtimeHourlyRate =
    profile.overtimeHourlyRate !== undefined && profile.overtimeHourlyRate >= 0
      ? Math.round(profile.overtimeHourlyRate)
      : payrollSettings.defaultOvertimeHourlyRate;
  const overtimePay = Math.round(overtimeHours * overtimeHourlyRate);

  const empMonthAdjustments = adjustments.filter(
    (a) => a.employeeId === employee.id && a.yearMonth === yearMonth
  );
  const bonusItems = empMonthAdjustments.filter((a) => a.type === 'bonus');
  const extraAllowanceItems = empMonthAdjustments.filter((a) => a.type === 'tunjangan');
  const otherDeductionItems = empMonthAdjustments.filter((a) => a.type === 'potongan');

  const totalBonus = bonusItems.reduce((acc, b) => acc + Math.round(b.amount), 0);
  const totalExtraAllowance = extraAllowanceItems.reduce(
    (acc, t) => acc + Math.round(t.amount),
    0
  );
  const totalOtherDeduction = otherDeductionItems.reduce(
    (acc, d) => acc + Math.round(d.amount),
    0
  );

  const grossSalary =
    baseSalary +
    positionAllowance +
    transportMealAllowance +
    otherAllowance +
    overtimePay +
    totalBonus +
    totalExtraAllowance;

  // Deductions
  const alphaDeduction =
    alphaCount * Math.max(0, Math.round(payrollSettings.defaultAlphaDeductionPerDay));
  const izinDeduction =
    izinCount * Math.max(0, Math.round(payrollSettings.defaultIzinDeductionPerDay));

  const bpjsKesRes = resolveBpjsComponentDeduction({
    baseSalary,
    defaultPct: payrollSettings.bpjsKesehatanPct,
    mode: profile.bpjsKesehatanMode,
    value: profile.bpjsKesehatanValue,
  });
  const bpjsTkRes = resolveBpjsComponentDeduction({
    baseSalary,
    defaultPct: payrollSettings.bpjsKetenagakerjaanPct,
    mode: profile.bpjsTkMode,
    value: profile.bpjsTkValue,
  });
  const bpjsKesehatanDeduction = bpjsKesRes.amount;
  const bpjsTkDeduction = bpjsTkRes.amount;

  const fixedDeductionItems = sanitizeFixedDeductions(profile.fixedDeductions);
  const totalFixedDeduction = fixedDeductionItems.reduce(
    (acc, item) => acc + item.amount,
    0
  );

  const totalDeductions =
    totalLateDeduction +
    alphaDeduction +
    izinDeduction +
    bpjsKesehatanDeduction +
    bpjsTkDeduction +
    totalFixedDeduction +
    totalOtherDeduction;

  const netSalary = Math.max(0, grossSalary - totalDeductions);

  const latestRaise = [...salaryRaises]
    .filter((sr) => sr.employeeId === employee.id)
    .sort((a, b) => (b.raiseDate || '').localeCompare(a.raiseDate || ''))[0];

  return {
    employee,
    profile,
    paydayDay,
    effectiveWorkDays,
    presentDays,
    hadirCount,
    terlambatCount,
    pulangCepatCount,
    izinTerlambatCount,
    izinCount,
    sakitCount,
    alphaCount,
    overtimeHours,
    totalLateMinutes,
    totalEarlyLeaveMinutes,
    totalShortageMinutes,
    workSettledMinutes,
    salarySettledMinutes,
    recordedLateDeduction,
    remainingLateMinutes,
    autoRemainingLateDeduction,
    totalLateDeduction,
    baseSalary,
    positionAllowance,
    transportMealAllowance,
    otherAllowance,
    overtimeHourlyRate,
    overtimePay,
    bonusItems,
    totalBonus,
    extraAllowanceItems,
    totalExtraAllowance,
    grossSalary,
    alphaDeduction,
    izinDeduction,
    bpjsKesehatanDeduction,
    bpjsKesehatanLabel: bpjsKesRes.label,
    bpjsTkDeduction,
    bpjsTkLabel: bpjsTkRes.label,
    fixedDeductionItems,
    totalFixedDeduction,
    otherDeductionItems,
    totalOtherDeduction,
    totalDeductions,
    netSalary,
    latestRaise,
    status: monthlyStatus?.status ?? 'draft',
    paidAt: monthlyStatus?.paidAt,
  };
}
