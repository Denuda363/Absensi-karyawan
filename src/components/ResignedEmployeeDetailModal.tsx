import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  Clock,
  Download,
  FileWarning,
  GraduationCap,
  Lock,
  UserX,
  X,
} from 'lucide-react';
import {
  AppSettings,
  ATTENDANCE_STATUS_META,
  AttendanceRecord,
  Employee,
  formatIndonesianDate,
  formatIndonesianMonth,
  formatOffDaysSummary,
  LateSettlement,
  WarningLetter,
} from '../types';
import { buildResignedEmployeeSummary } from '../utils/resignSummary';
import { recordExportPrintActivity } from '../services/activityLogService';

interface ResignedEmployeeDetailModalProps {
  employee: Employee | null;
  attendanceRecords: AttendanceRecord[];
  lateSettlements?: LateSettlement[];
  warningLetters?: WarningLetter[];
  settings?: AppSettings;
  isExportLocked?: boolean;
  onRequestExportUnlock?: () => void;
  onClose: () => void;
}

type LogCategoryFilter = 'all' | 'masuk' | 'telat' | 'absen' | 'libur';

export const ResignedEmployeeDetailModal: React.FC<ResignedEmployeeDetailModalProps> = ({
  employee,
  attendanceRecords,
  lateSettlements = [],
  warningLetters = [],
  settings,
  isExportLocked = false,
  onRequestExportUnlock,
  onClose,
}) => {
  const [periodFilter, setPeriodFilter] = useState<'all' | string>('all');
  const [logFilter, setLogFilter] = useState<LogCategoryFilter>('all');

  const summary = useMemo(() => {
    if (!employee) return null;
    return buildResignedEmployeeSummary({
      employee,
      attendanceRecords,
      lateSettlements,
      warningLetters,
      settings,
      periodFilter,
    });
  }, [employee, attendanceRecords, lateSettlements, warningLetters, settings, periodFilter]);

  const filteredLogs = useMemo(() => {
    if (!summary) return [];
    if (logFilter === 'all') return summary.dailyDetails;
    if (logFilter === 'masuk') {
      return summary.dailyDetails.filter((d) =>
        ['hadir', 'izin_terlambat', 'terlambat', 'pulang_cepat'].includes(d.record.status)
      );
    }
    if (logFilter === 'telat') {
      return summary.dailyDetails.filter((d) =>
        ['terlambat', 'pulang_cepat', 'izin_terlambat'].includes(d.record.status)
      );
    }
    if (logFilter === 'absen') {
      return summary.dailyDetails.filter((d) =>
        ['izin', 'sakit', 'alpha'].includes(d.record.status)
      );
    }
    return summary.dailyDetails.filter((d) => d.record.status === 'libur');
  }, [summary, logFilter]);

  if (!employee || !summary) return null;

  const handleExportDetailCsv = () => {
    if (isExportLocked) {
      onRequestExportUnlock?.();
      return;
    }
    const periodLabel =
      periodFilter === 'all' ? 'Semua Riwayat' : formatIndonesianMonth(periodFilter);
    const metaRows = [
      ['RINCIAN KEHADIRAN KARYAWAN RESIGN'],
      ['Nama Karyawan', `"${employee.name.replace(/"/g, '""')}"`],
      ['Kode Karyawan', employee.employeeCode],
      ['Divisi / Jabatan', `"${employee.department} / ${employee.position}"`],
      ['Tanggal Resign', employee.resignedAt || '-'],
      ['Keterangan Resign', `"${(employee.resignReason || '-').replace(/"/g, '""')}"`],
      ['Status Training', employee.isTraining ? 'Masa Training (Uang Makan Rp 0)' : 'Reguler'],
      ['Periode Laporan', `"${periodLabel}"`],
      ['Rentang Data Absensi', `${summary.firstRecordDate || '-'} s/d ${summary.lastRecordDate || '-'}`],
      ['Total Hari Hadir (Masuk)', summary.totalAttendedDays],
      ['Hadir Tepat Waktu', summary.hadirCount],
      ['Izin Datang Terlambat', summary.izinTerlambatCount],
      ['Terlambat', `${summary.terlambatCount} hari (${summary.totalLateMinutes} menit)`],
      ['Pulang Cepat', `${summary.pulangCepatCount} hari (${summary.totalEarlyLeaveMinutes} menit)`],
      ['Izin', summary.izinCount],
      ['Sakit', `${summary.sakitCount} (Dgn surat: ${summary.sakitWithNoteCount}, Tanpa surat: ${summary.sakitWithoutNoteCount})`],
      ['Alpha', summary.alphaCount],
      ['Libur', summary.liburCount],
      ['Rasio Kehadiran', `${summary.attendancePct}%`],
      ['Total Jam Kerja', `${summary.totalWorkHours.toFixed(1)} jam`],
      ['Total Lembur', `${summary.totalOvertimeHours.toFixed(1)} jam`],
      ['Estimasi Uang Makan', `Rp ${summary.estimatedMealAllowance.toLocaleString('id-ID')}`],
      [],
      ['Tanggal', 'Status', 'Shift', 'Jam Masuk', 'Jam Keluar', 'Jam Kerja', 'Lembur (Jam)', 'Telat (Mnt)', 'Plg Cepat (Mnt)', 'Catatan'],
      ...summary.dailyDetails.map((d) => [
        d.record.date,
        ATTENDANCE_STATUS_META[d.record.status]?.label || d.record.status,
        `"${d.resolvedShiftName.replace(/"/g, '""')}"`,
        d.record.checkIn || '-',
        d.record.checkOut || '-',
        d.workHours.toFixed(1),
        Number(d.record.overtimeHours || 0).toFixed(1),
        d.lateMinutes,
        d.earlyLeaveMinutes,
        `"${(d.record.notes || d.record.lateReason || '').replace(/"/g, '""')}"`,
      ]),
    ];

    const csv = metaRows.map((row) => row.join(',')).join('\n');
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `rincian-resign-${employee.employeeCode.toLowerCase()}-${periodFilter}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    recordExportPrintActivity({
      action: 'export_report_csv',
      summary: `Mengekspor CSV rincian kehadiran karyawan resign: ${employee.name} (${employee.employeeCode}) · ${periodLabel}.`,
      entityType: 'employee',
      entityId: employee.id,
      entityLabel: `${employee.name} (${employee.employeeCode})`,
      metadata: {
        format: 'csv',
        periodFilter,
        totalAttendedDays: summary.totalAttendedDays,
        resignedAt: employee.resignedAt || null,
      },
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/60 backdrop-blur-xs no-print"
      role="dialog"
      aria-modal="true"
      aria-labelledby="resign-detail-modal-title"
      onClick={onClose}
    >
      <div
        className="bg-white border border-slate-200 rounded-t-3xl sm:rounded-2xl w-full max-w-4xl max-h-[92dvh] sm:max-h-[90vh] flex flex-col overflow-hidden shadow-2xl pb-safe"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 sm:px-6 py-4 bg-slate-950 text-white flex items-start justify-between gap-3 shrink-0">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-rose-500/20 border border-rose-400/40 text-rose-300 flex items-center justify-center shrink-0 mt-0.5">
              <UserX className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3
                  id="resign-detail-modal-title"
                  className="font-display text-base sm:text-lg font-bold text-white truncate"
                >
                  {employee.name}
                </h3>
                <span className="font-mono text-[11px] font-semibold text-rose-200 bg-rose-950/80 border border-rose-500/40 px-2 py-0.5 rounded-md">
                  {employee.resignedAt
                    ? `Resign · ${formatIndonesianDate(employee.resignedAt)}`
                    : 'Resign / Nonaktif'}
                </span>
                {employee.isTraining && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-200 bg-amber-950/80 border border-amber-500/40 px-2 py-0.5 rounded-md">
                    <GraduationCap className="w-3 h-3 shrink-0" />
                    <span>Training</span>
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-300 mt-0.5">
                <span className="font-mono">{employee.employeeCode}</span>
                <span className="mx-1.5 text-slate-600">·</span>
                <span>{employee.department}</span>
                <span className="mx-1.5 text-slate-600">·</span>
                <span>{employee.position}</span>
                <span className="mx-1.5 text-slate-600">·</span>
                <span>Libur rutin: {formatOffDaysSummary(employee.offDays)}</span>
              </p>
              {employee.resignReason && (
                <p className="text-xs text-rose-200/90 mt-1">
                  Keterangan Resign: {employee.resignReason}
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup rincian karyawan resign"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Filter Bar */}
        <div className="px-5 sm:px-6 py-3 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 shrink-0">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <label htmlFor="resign-detail-period" className="font-semibold text-slate-700">
              Periode Rincian:
            </label>
            <select
              id="resign-detail-period"
              value={periodFilter}
              onChange={(e) => setPeriodFilter(e.target.value)}
              className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            >
              <option value="all">Semua Riwayat Tercatat ({attendanceRecords.filter((r) => r.employeeId === employee.id).length} catatan)</option>
              {summary.availableMonths.map((ym) => (
                <option key={ym} value={ym}>
                  {formatIndonesianMonth(ym)}
                  {employee.resignedAt?.startsWith(ym) ? ' (Bulan Resign)' : ''}
                </option>
              ))}
            </select>
            {summary.firstRecordDate && summary.lastRecordDate && (
              <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                {formatIndonesianDate(summary.firstRecordDate)} —{' '}
                {formatIndonesianDate(summary.lastRecordDate)}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={handleExportDetailCsv}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer self-start sm:self-auto"
          >
            {isExportLocked ? (
              <Lock className="w-3.5 h-3.5 text-amber-600" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            <span>Ekspor CSV Rincian</span>
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="p-5 sm:p-6 space-y-5 overflow-y-auto flex-1">
          {/* KPI Summary Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3">
            <div className="p-3.5 rounded-xl bg-emerald-50/70 border border-emerald-200">
              <div className="text-[11px] font-medium text-emerald-800">Total Hari Hadir</div>
              <div className="mt-1 font-mono text-xl font-bold text-emerald-950 tabular-nums">
                {summary.totalAttendedDays} <span className="text-xs font-normal">hari</span>
              </div>
              <div className="mt-0.5 text-[11px] text-emerald-700 font-mono tabular-nums">
                Rasio {summary.attendancePct}% dari {summary.workDaysRecorded} hr kerja
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-white border border-slate-200">
              <div className="text-[11px] font-medium text-slate-500">Hadir Tepat · Izin Telat</div>
              <div className="mt-1 font-mono text-xl font-bold text-slate-900 tabular-nums">
                {summary.hadirCount}{' '}
                <span className="text-sm font-semibold text-teal-700">
                  + {summary.izinTerlambatCount}
                </span>
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500 font-mono tabular-nums">
                Tepat {summary.hadirCount} · Izin telat {summary.izinTerlambatCount}
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-amber-50/60 border border-amber-200">
              <div className="text-[11px] font-medium text-amber-800">Terlambat &amp; Plg Cepat</div>
              <div className="mt-1 font-mono text-xl font-bold text-amber-950 tabular-nums">
                {summary.terlambatCount}{' '}
                <span className="text-sm font-semibold text-orange-700">
                  / {summary.pulangCepatCount}
                </span>
              </div>
              <div className="mt-0.5 text-[11px] text-amber-800 font-mono tabular-nums">
                Telat {summary.totalLateMinutes}m · Plg cepat {summary.totalEarlyLeaveMinutes}m
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-rose-50/60 border border-rose-200">
              <div className="text-[11px] font-medium text-rose-800">Izin · Sakit · Alpha</div>
              <div className="mt-1 font-mono text-xl font-bold text-rose-950 tabular-nums">
                {summary.izinCount} · {summary.sakitCount} · {summary.alphaCount}
              </div>
              <div className="mt-0.5 text-[11px] text-rose-700 font-mono tabular-nums">
                Sakit surat: {summary.sakitWithNoteCount} | Tanpa: {summary.sakitWithoutNoteCount}
              </div>
            </div>
          </div>

          {/* Work Hours, Meal Allowance, Late Settlements & SP Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-3">
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-3">
              <div>
                <div className="text-[11px] text-slate-500">Jam Kerja &amp; Lembur</div>
                <div className="mt-0.5 font-mono text-sm font-bold text-slate-900 tabular-nums">
                  {summary.totalWorkHours.toFixed(1)} jam kerja
                </div>
                <div className="text-[11px] font-mono text-indigo-700 tabular-nums mt-0.5">
                  Lembur: {summary.totalOvertimeHours.toFixed(1)} jam · Libur: {summary.liburCount} hr
                </div>
              </div>
              <Clock className="w-5 h-5 text-slate-400 shrink-0" />
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-3">
              <div>
                <div className="text-[11px] text-slate-500">Estimasi Uang Makan</div>
                <div className="mt-0.5 font-mono text-sm font-bold text-emerald-800 tabular-nums">
                  Rp {summary.estimatedMealAllowance.toLocaleString('id-ID')}
                </div>
                <div
                  className={`text-[11px] mt-0.5 font-mono tabular-nums ${
                    !employee.isTraining && summary.hasSpMealReduction
                      ? 'text-rose-700 font-semibold'
                      : 'text-slate-500'
                  }`}
                >
                  {employee.isTraining
                    ? 'Masa Training (Rp 0/hr)'
                    : `${summary.totalAttendedDays} hr × Rp ${summary.mealAllowanceRate.toLocaleString('id-ID')}${
                        summary.hasSpMealReduction
                          ? ` · ${summary.spLevelApplied || 'SP'} (-50%)`
                          : ''
                      }`}
                </div>
              </div>
              <CheckCircle2 className="w-5 h-5 text-emerald-500 shrink-0" />
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-3">
              <div>
                <div className="text-[11px] text-slate-500">Tunggakan Telat &amp; Riwayat SP</div>
                <div className="mt-0.5 font-mono text-sm font-bold text-slate-900 tabular-nums">
                  Sisa {summary.remainingLateMinutes} mnt
                </div>
                <div className="text-[11px] text-slate-600 mt-0.5 font-mono tabular-nums">
                  Diganti {summary.settledWorkMinutes + summary.settledSalaryMinutes}m · SP:{' '}
                  {summary.warningLetters.length} dokumen
                </div>
              </div>
              {summary.warningLetters.length > 0 ? (
                <FileWarning className="w-5 h-5 text-amber-500 shrink-0" />
              ) : (
                <AlertTriangle className="w-5 h-5 text-slate-400 shrink-0" />
              )}
            </div>
          </div>

          {/* Warning Letters History (if any) */}
          {summary.warningLetters.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-3.5 space-y-2">
              <div className="text-xs font-semibold text-amber-950 flex items-center gap-1.5">
                <FileWarning className="w-4 h-4 text-amber-700" />
                <span>Riwayat Surat Peringatan ({summary.warningLetters.length})</span>
              </div>
              <div className="divide-y divide-amber-200/70">
                {summary.warningLetters.map((wl) => (
                  <div
                    key={wl.id}
                    className="py-1.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 text-xs"
                  >
                    <div>
                      <span className="font-mono font-bold text-amber-900">{wl.level}</span>
                      <span className="mx-1.5 text-amber-400">·</span>
                      <span className="font-medium text-slate-900">{wl.title}</span>
                      <span className="ml-1.5 font-mono text-[11px] text-slate-600">
                        ({wl.letterNumber})
                      </span>
                    </div>
                    <span className="font-mono text-[11px] text-slate-600 tabular-nums">
                      {wl.letterDate ? formatIndonesianDate(wl.letterDate) : 'Tanggal kosong'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Daily Attendance History */}
          <div className="border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                <CalendarDays className="w-4 h-4 text-blue-600" />
                <span>Log Harian Tercatat ({filteredLogs.length})</span>
              </div>
              <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
                {(
                  [
                    { id: 'all', label: `Semua (${summary.dailyDetails.length})` },
                    { id: 'masuk', label: `Masuk (${summary.totalAttendedDays})` },
                    {
                      id: 'telat',
                      label: `Telat/PC (${summary.terlambatCount + summary.pulangCepatCount + summary.izinTerlambatCount})`,
                    },
                    {
                      id: 'absen',
                      label: `Izin/Sakit/Alpha (${summary.izinCount + summary.sakitCount + summary.alphaCount})`,
                    },
                    { id: 'libur', label: `Libur (${summary.liburCount})` },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setLogFilter(tab.id)}
                    className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer ${
                      logFilter === tab.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {filteredLogs.length === 0 ? (
              <div className="py-10 px-4 text-center text-xs text-slate-500">
                Belum ada catatan absensi pada filter ini.
              </div>
            ) : (
              <div className="max-h-72 overflow-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-slate-100 border-b border-slate-200 text-slate-600 font-semibold z-10">
                    <tr>
                      <th className="py-2.5 px-3 whitespace-nowrap">Tanggal</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Status</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Shift</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Masuk / Pulang</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">Jam Kerja</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">Lembur</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Keterangan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredLogs.map((item) => {
                      const meta = ATTENDANCE_STATUS_META[item.record.status];
                      const noteParts = [
                        item.lateMinutes > 0 ? `Telat ${item.lateMinutes} mnt` : '',
                        item.earlyLeaveMinutes > 0
                          ? `Plg cepat ${item.earlyLeaveMinutes} mnt`
                          : '',
                        item.record.status === 'sakit'
                          ? item.hasSickNote
                            ? 'Ada surat sakit'
                            : 'Tanpa surat sakit'
                          : '',
                        item.record.lateReason || '',
                        item.record.latePermitReason || '',
                        item.record.notes || '',
                      ].filter(Boolean);

                      return (
                        <tr key={item.record.id} className="hover:bg-slate-50">
                          <td className="py-2 px-3 font-mono text-slate-800 whitespace-nowrap tabular-nums">
                            {item.record.date}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap">
                            <span
                              className={`inline-block px-2 py-0.5 text-[11px] font-semibold rounded border ${meta.bgClass} ${meta.colorClass} ${meta.borderClass}`}
                            >
                              {meta.label}
                            </span>
                          </td>
                          <td className="py-2 px-3 text-slate-600 whitespace-nowrap">
                            {item.resolvedShiftName}
                          </td>
                          <td className="py-2 px-3 font-mono text-slate-700 whitespace-nowrap tabular-nums">
                            {item.record.checkIn || '—'} / {item.record.checkOut || '—'}
                          </td>
                          <td className="py-2 px-3 text-right font-mono text-slate-800 whitespace-nowrap tabular-nums">
                            {item.workHours > 0 ? `${item.workHours.toFixed(1)} j` : '—'}
                          </td>
                          <td className="py-2 px-3 text-right font-mono text-indigo-700 whitespace-nowrap tabular-nums">
                            {item.record.overtimeHours > 0
                              ? `${item.record.overtimeHours.toFixed(1)} j`
                              : '—'}
                          </td>
                          <td className="py-2 px-3 text-slate-600 max-w-xs truncate">
                            {noteParts.join(' · ') || '—'}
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

        {/* Footer */}
        <div className="px-5 sm:px-6 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
};
