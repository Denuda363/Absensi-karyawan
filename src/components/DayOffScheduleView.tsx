import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarDays,
  CalendarOff,
  CalendarPlus,
  Eye,
  FileText,
  GraduationCap,
  HeartPulse,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
  UserCheck,
  UserPlus,
  UserX,
  X,
} from 'lucide-react';
import {
  AppSettings,
  AttendanceRecord,
  Employee,
  FeatureAccessSnapshot,
  formatEmployeeShiftForDisplay,
  formatIndonesianDate,
  formatIndonesianMonth,
  formatOffDaysSummary,
  getCurrentYearMonth,
  getDaysInMonth,
  getDayOfWeekFromDateStr,
  getEmployeeScheduledShiftsForWeekday,
  getTodayDateStr,
  HARI_WEEKDAYS,
  isEmployeeOffDay,
  isSubFeatureLocked,
  LateSettlement,
  LockableFeatureKey,
  ShiftConfig,
  UNASSIGNED_SHIFT_NAME,
  WarningLetter,
} from '../types';
import {
  createAttendanceRecord,
  createEmployee,
  deleteAttendanceRecord,
  deleteEmployee,
  updateAttendanceRecord,
  updateEmployee,
} from '../services/attendanceService';
import {
  compressImageFileToDataUrl,
  sanitizeProofPhotoDataUrl,
} from '../utils/imageCompression';
import {
  buildResignedEmployeeSummary,
  ResignedEmployeeAttendanceSummary,
} from '../utils/resignSummary';
import { ReadOnlyModeBanner } from './ReadOnlyModeBanner';
import { ResignedEmployeeDetailModal } from './ResignedEmployeeDetailModal';

interface DayOffScheduleViewProps {
  employees: Employee[];
  attendanceRecords?: AttendanceRecord[];
  lateSettlements?: LateSettlement[];
  warningLetters?: WarningLetter[];
  settings?: AppSettings;
  shifts?: ShiftConfig[];
  loading: boolean;
  onRefresh: () => Promise<void>;
  isAttendanceAdmin?: boolean;
  onRequestAttendanceAdmin?: () => void;
  featureAccess?: FeatureAccessSnapshot | null;
  isSuperuser?: boolean;
  nowTick?: number;
  onRequestFeatureUnlock?: (key: LockableFeatureKey) => void;
}

export const DayOffScheduleView: React.FC<DayOffScheduleViewProps> = ({
  employees,
  attendanceRecords = [],
  lateSettlements = [],
  warningLetters = [],
  settings,
  shifts = [],
  loading,
  onRefresh,
  isAttendanceAdmin = false,
  onRequestAttendanceAdmin,
  featureAccess = null,
  isSuperuser = false,
  nowTick,
  onRequestFeatureUnlock,
}) => {
  const employeeMgmtLocked = isSubFeatureLocked(
    'karyawan-kelola',
    featureAccess,
    isSuperuser,
    nowTick
  );
  const isExportLocked = isSubFeatureLocked(
    'rekap-ekspor',
    featureAccess,
    isSuperuser,
    nowTick
  );
  const [viewMode, setViewMode] = useState<'matriks' | 'kalender'>('matriks');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [deptFilter, setDeptFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'training' | 'resigned'>('all');

  // Monthly calendar state
  const [calendarMonth, setCalendarMonth] = useState<string>(getCurrentYearMonth());
  const [selectedCalendarDate, setSelectedCalendarDate] = useState<string>(getTodayDateStr());

  // Schedule editor modal
  const [editingScheduleEmp, setEditingScheduleEmp] = useState<Employee | null>(null);
  const [editOffDays, setEditOffDays] = useState<number[]>([]);
  const [editCustomDates, setEditCustomDates] = useState<string[]>([]);
  const [newCustomDate, setNewCustomDate] = useState<string>(getTodayDateStr());
  const [editSickDates, setEditSickDates] = useState<
    Array<{ date: string; sickNotePhoto: string; notes: string }>
  >([]);
  const [newSickDate, setNewSickDate] = useState<string>(getTodayDateStr());
  const [newSickPhoto, setNewSickPhoto] = useState<string>('');
  const [newSickPhotoBusy, setNewSickPhotoBusy] = useState<boolean>(false);
  const [newSickPhotoError, setNewSickPhotoError] = useState<string | null>(null);
  const [busyExistingSickDate, setBusyExistingSickDate] = useState<string | null>(null);
  const [sickPhotoPreview, setSickPhotoPreview] = useState<{
    title: string;
    subtitle: string;
    photoUrl: string;
  } | null>(null);
  const [savingSchedule, setSavingSchedule] = useState<boolean>(false);
  const [scheduleError, setScheduleError] = useState<string | null>(null);

  // Add / Edit employee profile modal
  const [empModalOpen, setEmpModalOpen] = useState<boolean>(false);
  const [editingEmployee, setEditingEmployee] = useState<Employee | null>(null);
  const [empCode, setEmpCode] = useState<string>('');
  const [empName, setEmpName] = useState<string>('');
  const [empDept, setEmpDept] = useState<string>('Operasional');
  const [empPosition, setEmpPosition] = useState<string>('Staf');
  const [empOffDays, setEmpOffDays] = useState<number[]>([1]);
  const [empActive, setEmpActive] = useState<boolean>(true);
  const [empResignedAt, setEmpResignedAt] = useState<string>(getTodayDateStr());
  const [empResignReason, setEmpResignReason] = useState<string>('');
  const [empIsTraining, setEmpIsTraining] = useState<boolean>(false);
  const [empTrainingEndDate, setEmpTrainingEndDate] = useState<string>('');
  const [empSaving, setEmpSaving] = useState<boolean>(false);
  const [empError, setEmpError] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [deleteConfirmEmp, setDeleteConfirmEmp] = useState<Employee | null>(null);
  const [deletingEmp, setDeletingEmp] = useState<boolean>(false);

  // Quick Resign / Reactivate modal state
  const [resignTargetEmp, setResignTargetEmp] = useState<Employee | null>(null);
  const [resignModalDate, setResignModalDate] = useState<string>(getTodayDateStr());
  const [resignModalReason, setResignModalReason] = useState<string>('');
  const [resignSaving, setResignSaving] = useState<boolean>(false);
  const [resignModalError, setResignModalError] = useState<string | null>(null);
  const [reactivateTargetEmp, setReactivateTargetEmp] = useState<Employee | null>(null);
  const [reactivateSaving, setReactivateSaving] = useState<boolean>(false);

  // Quick Training status modal state
  const [trainingTargetEmp, setTrainingTargetEmp] = useState<Employee | null>(null);
  const [trainingModalEnabled, setTrainingModalEnabled] = useState<boolean>(true);
  const [trainingModalEndDate, setTrainingModalEndDate] = useState<string>('');
  const [trainingSaving, setTrainingSaving] = useState<boolean>(false);
  const [trainingModalError, setTrainingModalError] = useState<string | null>(null);

  // Resigned employee detail modal
  const [detailResignEmp, setDetailResignEmp] = useState<Employee | null>(null);

  const activeEmployees = useMemo(
    () => employees.filter((e) => e.active),
    [employees]
  );

  const trainingEmployeesCount = useMemo(
    () => employees.filter((e) => e.active && Boolean(e.isTraining)).length,
    [employees]
  );

  const resignedEmployeesCount = useMemo(
    () => employees.filter((e) => !e.active).length,
    [employees]
  );

  const resignedSummaryMap = useMemo(() => {
    const map = new Map<string, ResignedEmployeeAttendanceSummary>();
    for (const emp of employees) {
      if (!emp.active) {
        map.set(
          emp.id,
          buildResignedEmployeeSummary({
            employee: emp,
            attendanceRecords,
            lateSettlements,
            warningLetters,
            settings,
            periodFilter: 'all',
          })
        );
      }
    }
    return map;
  }, [employees, attendanceRecords, lateSettlements, warningLetters, settings]);

  const departments = useMemo(() => {
    const set = new Set(employees.map((e) => e.department));
    return ['all', ...Array.from(set).sort()];
  }, [employees]);

  const filteredEmployees = useMemo(() => {
    return employees
      .filter((emp) => {
        if (statusFilter === 'active' && !emp.active) return false;
        if (statusFilter === 'training' && (!emp.active || !emp.isTraining)) return false;
        if (statusFilter === 'resigned' && emp.active) return false;
        if (deptFilter !== 'all' && emp.department !== deptFilter) return false;
        if (searchQuery.trim()) {
          const q = searchQuery.toLowerCase();
          return (
            emp.name.toLowerCase().includes(q) ||
            emp.employeeCode.toLowerCase().includes(q) ||
            emp.department.toLowerCase().includes(q) ||
            (emp.resignReason || '').toLowerCase().includes(q)
          );
        }
        return true;
      })
      .sort((a, b) => a.employeeCode.localeCompare(b.employeeCode));
  }, [employees, statusFilter, deptFilter, searchQuery]);

  const weekdayCoverage = useMemo(() => {
    return HARI_WEEKDAYS.map((day) => {
      const offStaff = activeEmployees.filter((e) => e.offDays.includes(day.index));
      return {
        ...day,
        offCount: offStaff.length,
        onDutyCount: activeEmployees.length - offStaff.length,
      };
    });
  }, [activeEmployees]);

  const monthDays = useMemo(() => getDaysInMonth(calendarMonth), [calendarMonth]);

  const leadingBlankCells = useMemo(() => {
    if (monthDays.length === 0) return 0;
    const firstDow = getDayOfWeekFromDateStr(monthDays[0]);
    return firstDow === 0 ? 6 : firstDow - 1;
  }, [monthDays]);

  const sickRecordMapByKey = useMemo(() => {
    const map = new Map<string, AttendanceRecord>();
    for (const rec of attendanceRecords) {
      if (rec.status === 'sakit' && rec.employeeId && rec.date) {
        map.set(`${rec.employeeId}__${rec.date}`, rec);
      }
    }
    return map;
  }, [attendanceRecords]);

  const selectedDateBreakdown = useMemo(() => {
    const offList: { emp: Employee; reason: 'mingguan' | 'khusus' }[] = [];
    const sickList: { emp: Employee; rec: AttendanceRecord }[] = [];
    const workList: Employee[] = [];
    for (const emp of activeEmployees) {
      const info = isEmployeeOffDay(emp, selectedCalendarDate);
      if (info.isOff && info.reason) {
        offList.push({ emp, reason: info.reason });
      } else {
        const sickRec = sickRecordMapByKey.get(`${emp.id}__${selectedCalendarDate}`);
        if (sickRec) {
          sickList.push({ emp, rec: sickRec });
        } else {
          workList.push(emp);
        }
      }
    }
    return { offList, sickList, workList };
  }, [activeEmployees, selectedCalendarDate, sickRecordMapByKey]);

  const today = getTodayDateStr();

  const openScheduleModal = (emp: Employee) => {
    if (employeeMgmtLocked) {
      onRequestFeatureUnlock?.('karyawan-kelola');
      return;
    }
    if (!isAttendanceAdmin) {
      setPageError(
        'Mode Biasa hanya dapat melihat data. Masuk Mode Admin Absensi untuk mengubah jadwal libur.'
      );
      return;
    }
    setEditingScheduleEmp(emp);
    setEditOffDays([...emp.offDays]);
    setEditCustomDates([...(emp.customOffDates || [])]);
    setNewCustomDate(today);
    const empSickEntries = attendanceRecords
      .filter((r) => r.employeeId === emp.id && r.status === 'sakit')
      .map((r) => ({
        date: r.date,
        sickNotePhoto: sanitizeProofPhotoDataUrl(r.sickNotePhoto),
        notes: r.notes || '',
      }))
      .sort((a, b) => a.date.localeCompare(b.date));
    setEditSickDates(empSickEntries);
    setNewSickDate(today);
    setNewSickPhoto('');
    setNewSickPhotoError(null);
    setBusyExistingSickDate(null);
    setScheduleError(null);
  };

  const toggleDayIndex = (
    dayIndex: number,
    list: number[],
    setter: (next: number[]) => void
  ) => {
    if (list.includes(dayIndex)) {
      setter(list.filter((d) => d !== dayIndex));
    } else {
      setter([...list, dayIndex]);
    }
  };

  const handleAddCustomDate = () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(newCustomDate)) return;
    if (editCustomDates.includes(newCustomDate)) return;
    if (editCustomDates.length >= 31) {
      setScheduleError('Maksimal 31 tanggal libur khusus per karyawan.');
      return;
    }
    setEditCustomDates([...editCustomDates, newCustomDate].sort());
  };

  const handleNewSickPhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setNewSickPhotoBusy(true);
    setNewSickPhotoError(null);
    setScheduleError(null);
    try {
      const compressed = await compressImageFileToDataUrl(file);
      setNewSickPhoto(compressed);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Gagal memproses foto surat sakit.';
      setNewSickPhotoError(msg);
      setScheduleError(msg);
    } finally {
      setNewSickPhotoBusy(false);
    }
  };

  const handleExistingSickPhotoChange = async (
    dateStr: string,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusyExistingSickDate(dateStr);
    setNewSickPhotoError(null);
    setScheduleError(null);
    try {
      const compressed = await compressImageFileToDataUrl(file);
      setEditSickDates((prev) =>
        prev.map((item) =>
          item.date === dateStr ? { ...item, sickNotePhoto: compressed } : item
        )
      );
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Gagal memproses foto surat sakit.';
      setNewSickPhotoError(msg);
      setScheduleError(msg);
    } finally {
      setBusyExistingSickDate(null);
    }
  };

  const handleAddSickDate = () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(newSickDate)) return;
    const cleanPhoto = sanitizeProofPhotoDataUrl(newSickPhoto);
    setNewSickPhotoError(null);
    setEditSickDates((prev) => {
      const existsIdx = prev.findIndex((item) => item.date === newSickDate);
      if (existsIdx >= 0) {
        return prev.map((item, idx) =>
          idx === existsIdx
            ? {
                ...item,
                // Preserve existing sick note photo if no new photo was uploaded
                sickNotePhoto: cleanPhoto || item.sickNotePhoto,
              }
            : item
        );
      }
      return [...prev, { date: newSickDate, sickNotePhoto: cleanPhoto, notes: '' }].sort(
        (a, b) => a.date.localeCompare(b.date)
      );
    });
    setNewSickPhoto('');
  };

  const handleSaveSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingScheduleEmp) return;
    if (newSickPhotoBusy || busyExistingSickDate) {
      setNewSickPhotoError('Tunggu proses kompresi foto surat sakit selesai sebelum menyimpan.');
      return;
    }
    setScheduleError(null);
    setNewSickPhotoError(null);
    setSavingSchedule(true);
    try {
      await updateEmployee(editingScheduleEmp.id, {
        offDays: editOffDays,
        customOffDates: editCustomDates,
      });

      // Auto-merge pending uploaded sick note photo so users never lose it if they click Save directly
      let finalSickDates = editSickDates;
      const pendingPhoto = sanitizeProofPhotoDataUrl(newSickPhoto);
      if (pendingPhoto && /^\d{4}-\d{2}-\d{2}$/.test(newSickDate)) {
        const existsIdx = finalSickDates.findIndex((item) => item.date === newSickDate);
        if (existsIdx >= 0) {
          finalSickDates = finalSickDates.map((item, idx) =>
            idx === existsIdx ? { ...item, sickNotePhoto: pendingPhoto } : item
          );
        } else {
          finalSickDates = [
            ...finalSickDates,
            { date: newSickDate, sickNotePhoto: pendingPhoto, notes: '' },
          ].sort((a, b) => a.date.localeCompare(b.date));
        }
      }

      const existingSickRecords = attendanceRecords.filter(
        (r) => r.employeeId === editingScheduleEmp.id && r.status === 'sakit'
      );
      const nextSickByDate = new Map(finalSickDates.map((item) => [item.date, item]));

      for (const existingRec of existingSickRecords) {
        if (!nextSickByDate.has(existingRec.date)) {
          await deleteAttendanceRecord(existingRec.id);
        }
      }

      for (const item of finalSickDates) {
        const existingOnDate = attendanceRecords.find(
          (r) => r.employeeId === editingScheduleEmp.id && r.date === item.date
        );
        if (existingOnDate && existingOnDate.status === 'sakit') {
          if (sanitizeProofPhotoDataUrl(existingOnDate.sickNotePhoto) !== item.sickNotePhoto) {
            await updateAttendanceRecord(existingOnDate.id, {
              status: 'sakit',
              sickNotePhoto: item.sickNotePhoto,
            });
          }
        } else {
          await createAttendanceRecord({
            employeeId: editingScheduleEmp.id,
            date: item.date,
            status: 'sakit',
            shiftName: '',
            checkIn: '',
            checkOut: '',
            overtimeHours: 0,
            notes: item.notes || '',
            sickNotePhoto: item.sickNotePhoto,
          });
        }
      }

      await onRefresh();
      setNewSickPhoto('');
      setEditingScheduleEmp(null);
    } catch (err) {
      setScheduleError(
        err instanceof Error ? err.message : 'Gagal memperbarui jadwal libur & sakit.'
      );
    } finally {
      setSavingSchedule(false);
    }
  };

  const openAddEmployeeModal = () => {
    if (employeeMgmtLocked) {
      onRequestFeatureUnlock?.('karyawan-kelola');
      return;
    }
    if (!isAttendanceAdmin) {
      setPageError('Mode Biasa hanya dapat melihat data. Masuk Admin Absensi untuk menambah karyawan.');
      return;
    }
    const nextNum = 101 + employees.length;
    setEditingEmployee(null);
    setEmpCode(`KRY-${nextNum}`);
    setEmpName('');
    setEmpDept('Operasional');
    setEmpPosition('Staf Operasional');
    setEmpOffDays([]);
    setEmpActive(true);
    setEmpResignedAt(getTodayDateStr());
    setEmpResignReason('');
    setEmpIsTraining(false);
    setEmpTrainingEndDate('');
    setEmpError(null);
    setEmpModalOpen(true);
  };

  const openEditEmployeeModal = (emp: Employee) => {
    if (employeeMgmtLocked) {
      onRequestFeatureUnlock?.('karyawan-kelola');
      return;
    }
    if (!isAttendanceAdmin) {
      setPageError('Mode Biasa hanya dapat melihat data. Masuk Admin Absensi untuk mengubah data karyawan.');
      return;
    }
    setEditingEmployee(emp);
    setEmpCode(emp.employeeCode);
    setEmpName(emp.name);
    setEmpDept(emp.department);
    setEmpPosition(emp.position);
    setEmpOffDays([...emp.offDays]);
    setEmpActive(emp.active);
    setEmpResignedAt(emp.resignedAt || getTodayDateStr());
    setEmpResignReason(emp.resignReason || '');
    setEmpIsTraining(Boolean(emp.isTraining));
    setEmpTrainingEndDate(emp.trainingEndDate || '');
    setEmpError(null);
    setEmpModalOpen(true);
  };

  const openTrainingModal = (emp: Employee) => {
    if (employeeMgmtLocked) {
      onRequestFeatureUnlock?.('karyawan-kelola');
      return;
    }
    if (!isAttendanceAdmin) {
      setPageError('Mode Biasa hanya dapat melihat data. Masuk Admin Absensi untuk mengatur status training karyawan.');
      return;
    }
    setTrainingTargetEmp(emp);
    setTrainingModalEnabled(emp.isTraining ? false : true);
    setTrainingModalEndDate(emp.trainingEndDate || '');
    setTrainingModalError(null);
  };

  const handleConfirmTrainingModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trainingTargetEmp) return;
    const cleanEnd = trainingModalEndDate.trim();
    if (trainingModalEnabled && cleanEnd !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(cleanEnd)) {
      setTrainingModalError('Format perkiraan tanggal selesai training tidak valid.');
      return;
    }
    setTrainingModalError(null);
    setTrainingSaving(true);
    try {
      await updateEmployee(trainingTargetEmp.id, {
        isTraining: trainingModalEnabled,
        trainingEndDate: trainingModalEnabled ? cleanEnd : '',
      });
      await onRefresh();
      setTrainingTargetEmp(null);
    } catch (err) {
      setTrainingModalError(
        err instanceof Error ? err.message : 'Gagal memperbarui status masa training.'
      );
    } finally {
      setTrainingSaving(false);
    }
  };

  const openResignModal = (emp: Employee) => {
    if (employeeMgmtLocked) {
      onRequestFeatureUnlock?.('karyawan-kelola');
      return;
    }
    if (!isAttendanceAdmin) {
      setPageError('Mode Biasa hanya dapat melihat data. Masuk Admin Absensi untuk menonaktifkan karyawan.');
      return;
    }
    setResignTargetEmp(emp);
    setResignModalDate(emp.resignedAt || getTodayDateStr());
    setResignModalReason(emp.resignReason || '');
    setResignModalError(null);
  };

  const handleConfirmResign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resignTargetEmp) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(resignModalDate)) {
      setResignModalError('Pilih tanggal resign yang valid.');
      return;
    }
    setResignModalError(null);
    setResignSaving(true);
    try {
      await updateEmployee(resignTargetEmp.id, {
        active: false,
        resignedAt: resignModalDate,
        resignReason: resignModalReason.trim(),
      });
      await onRefresh();
      setResignTargetEmp(null);
    } catch (err) {
      setResignModalError(
        err instanceof Error ? err.message : 'Gagal menonaktifkan karyawan.'
      );
    } finally {
      setResignSaving(false);
    }
  };

  const handleConfirmReactivate = async () => {
    if (!reactivateTargetEmp) return;
    setReactivateSaving(true);
    setPageError(null);
    try {
      await updateEmployee(reactivateTargetEmp.id, {
        active: true,
        resignedAt: '',
        resignReason: '',
      });
      await onRefresh();
      setReactivateTargetEmp(null);
    } catch (err) {
      setPageError(
        err instanceof Error ? err.message : 'Gagal mengaktifkan kembali karyawan.'
      );
      setReactivateTargetEmp(null);
    } finally {
      setReactivateSaving(false);
    }
  };

  const handleSaveEmployeeModal = async (e: React.FormEvent) => {
    e.preventDefault();
    setEmpError(null);
    if (empName.trim().length < 2) {
      setEmpError('Nama karyawan minimal 2 karakter.');
      return;
    }
    if (empCode.trim().length < 2) {
      setEmpError('Kode karyawan minimal 2 karakter.');
      return;
    }
    if (!empActive && !/^\d{4}-\d{2}-\d{2}$/.test(empResignedAt)) {
      setEmpError('Tanggal resign wajib diisi (format YYYY-MM-DD) saat status Resign / Nonaktif.');
      return;
    }
    if (empIsTraining && empTrainingEndDate.trim() !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(empTrainingEndDate.trim())) {
      setEmpError('Format perkiraan selesai training harus YYYY-MM-DD.');
      return;
    }

    setEmpSaving(true);
    try {
      if (editingEmployee) {
        await updateEmployee(editingEmployee.id, {
          employeeCode: empCode.trim().toUpperCase(),
          name: empName.trim(),
          department: empDept.trim() || 'Operasional',
          position: empPosition.trim() || 'Staf',
          offDays: empOffDays,
          active: empActive,
          resignedAt: empActive ? '' : empResignedAt,
          resignReason: empActive ? '' : empResignReason.trim(),
          isTraining: empIsTraining,
          trainingEndDate: empIsTraining ? empTrainingEndDate.trim() : '',
        });
      } else {
        await createEmployee({
          employeeCode: empCode.trim().toUpperCase(),
          name: empName.trim(),
          department: empDept.trim() || 'Operasional',
          position: empPosition.trim() || 'Staf',
          shiftName: UNASSIGNED_SHIFT_NAME,
          shiftStart: '00:00',
          shiftEnd: '00:00',
          offDays: empOffDays,
          customOffDates: [],
          active: empActive,
          isTraining: empIsTraining,
          ...(empIsTraining && empTrainingEndDate.trim()
            ? { trainingEndDate: empTrainingEndDate.trim() }
            : {}),
          ...(empActive
            ? {}
            : {
                resignedAt: empResignedAt,
                resignReason: empResignReason.trim(),
              }),
        });
      }
      await onRefresh();
      setEmpModalOpen(false);
    } catch (err) {
      setEmpError(err instanceof Error ? err.message : 'Gagal menyimpan karyawan.');
    } finally {
      setEmpSaving(false);
    }
  };

  const handleConfirmDeleteEmployee = async () => {
    if (!deleteConfirmEmp) return;
    setDeletingEmp(true);
    setPageError(null);
    try {
      await deleteEmployee(deleteConfirmEmp.id);
      await onRefresh();
      setDeleteConfirmEmp(null);
    } catch (err) {
      setPageError(
        err instanceof Error ? err.message : 'Gagal menghapus data karyawan.'
      );
      setDeleteConfirmEmp(null);
    } finally {
      setDeletingEmp(false);
    }
  };

  return (
    <div className="space-y-3.5 sm:space-y-6">
      {pageError && (
        <div className="p-3 sm:p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{pageError}</span>
          </div>
          <button
            type="button"
            onClick={() => setPageError(null)}
            className="text-red-700 hover:text-red-900 cursor-pointer"
            aria-label="Tutup pesan error"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
      {!isAttendanceAdmin && (
        <ReadOnlyModeBanner
          areaLabel="jadwal libur karyawan"
          onRequestAttendanceAdmin={onRequestAttendanceAdmin}
        />
      )}
      {/* Executive 3D Daily Coverage Strip (Mon-Sun) */}
      <section className="surface-3d-dark rounded-2xl p-3.5 sm:p-6 text-white relative overflow-hidden">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-20 -right-16 w-64 h-64 rounded-full bg-indigo-500/15 blur-3xl"
        />
        <div className="relative flex flex-wrap items-center justify-between gap-2.5 pb-3 sm:pb-4 border-b border-slate-800/90">
          <div className="flex items-center gap-3 min-w-0">
            <div className="icon-cube-3d w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 border border-indigo-300/35 text-white flex items-center justify-center shrink-0">
              <CalendarOff className="w-4 h-4 sm:w-5 sm:h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-sm sm:text-lg font-bold text-white tracking-tight truncate">
                Sebaran Libur Mingguan
              </h2>
              <p className="hidden sm:block text-xs text-slate-400 mt-0.5">
                Setiap karyawan memiliki hari libur berbeda agar operasional berjalan penuh setiap hari
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <span className="font-mono text-[11px] sm:text-xs text-sky-300 font-semibold tabular-nums px-2 sm:px-2.5 py-1 rounded-lg bg-slate-900/80 border border-slate-800">
              {activeEmployees.length} Aktif
            </span>
            {trainingEmployeesCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  setViewMode('matriks');
                  setStatusFilter((prev) => (prev === 'training' ? 'all' : 'training'));
                }}
                title="Klik untuk memfilter karyawan Masa Training (belum mendapat uang makan)"
                className="font-mono text-[11px] sm:text-xs text-amber-200 font-semibold tabular-nums px-2 sm:px-2.5 py-1 rounded-lg bg-amber-950/70 border border-amber-500/40 hover:bg-amber-900/80 transition-colors cursor-pointer"
              >
                {trainingEmployeesCount} Training
              </button>
            )}
            {resignedEmployeesCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  setViewMode('matriks');
                  setStatusFilter((prev) => (prev === 'resigned' ? 'all' : 'resigned'));
                }}
                title="Klik untuk memfilter daftar karyawan Resign / Nonaktif"
                className="font-mono text-[11px] sm:text-xs text-rose-200 font-semibold tabular-nums px-2 sm:px-2.5 py-1 rounded-lg bg-rose-950/70 border border-rose-500/40 hover:bg-rose-900/80 transition-colors cursor-pointer"
              >
                {resignedEmployeesCount} Resign
              </button>
            )}
          </div>
        </div>

        <div className="relative mt-3 sm:mt-4 flex overflow-x-auto no-scrollbar sm:grid sm:grid-cols-4 lg:grid-cols-7 gap-2 sm:gap-3 -mx-1 px-1 sm:mx-0 sm:px-0">
          {weekdayCoverage.map((day) => {
            const isTodayWeekday = new Date().getDay() === day.index;
            return (
              <div
                key={day.index}
                className={`min-w-[122px] sm:min-w-0 shrink-0 p-2.5 sm:p-3 rounded-xl border transition-all ${
                  isTodayWeekday
                    ? 'bg-gradient-to-br from-blue-600/30 to-indigo-600/20 border-blue-400/50 shadow-[0_6px_16px_-6px_rgba(37,99,235,0.45)]'
                    : 'bg-slate-900/75 border-slate-800/90 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span
                    className={`text-xs font-semibold ${
                      isTodayWeekday ? 'text-white' : 'text-slate-200'
                    }`}
                  >
                    {day.label}
                  </span>
                  {isTodayWeekday && (
                    <span className="text-[9px] sm:text-[10px] font-semibold text-sky-200 bg-blue-500/30 border border-blue-400/40 px-1.5 py-0.5 rounded-md">
                      Hari Ini
                    </span>
                  )}
                </div>
                <div className="mt-1.5 sm:mt-2 flex items-baseline justify-between font-mono text-[11px] sm:text-xs tabular-nums">
                  <span className="text-emerald-400 font-semibold">{day.onDutyCount} msk</span>
                  <span className="text-slate-400">{day.offCount} off</span>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Filter & View Switcher */}
      <div className="surface-3d rounded-2xl p-3.5 sm:p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 sm:gap-4">
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2.5 sm:gap-3 flex-1">
          <div className="grid grid-cols-2 sm:flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setViewMode('matriks')}
              className={`px-3 py-2 sm:py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                viewMode === 'matriks'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Matriks Mingguan
            </button>
            <button
              type="button"
              onClick={() => setViewMode('kalender')}
              className={`px-3 py-2 sm:py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                viewMode === 'kalender'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Kalender Bulanan
            </button>
          </div>

          {viewMode === 'matriks' ? (
            <>
              <div className="relative w-full sm:w-56">
                <Search className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Cari nama, kode, divisi..."
                  className="pl-9 sm:pl-8 pr-8 py-2.5 sm:py-2 text-sm sm:text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 w-full"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Hapus pencarian"
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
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

              <select
                value={statusFilter}
                onChange={(e) =>
                  setStatusFilter(e.target.value as 'all' | 'active' | 'training' | 'resigned')
                }
                aria-label="Filter Status Karyawan"
                className="w-full sm:w-auto px-3 py-2.5 sm:py-2 text-xs border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              >
                <option value="all">Semua Status ({employees.length})</option>
                <option value="active">Aktif Bekerja ({activeEmployees.length})</option>
                <option value="training">Masa Training ({trainingEmployeesCount})</option>
                <option value="resigned">Nonaktif / Resign ({resignedEmployeesCount})</option>
              </select>

              {(searchQuery !== '' || deptFilter !== 'all' || statusFilter !== 'all') && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setDeptFilter('all');
                    setStatusFilter('all');
                  }}
                  className="px-3 py-2 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-auto"
                >
                  Reset Filter
                </button>
              )}
            </>
          ) : (
            <input
              type="month"
              value={calendarMonth}
              onChange={(e) => {
                setCalendarMonth(e.target.value);
                setSelectedCalendarDate(`${e.target.value}-01`);
              }}
              aria-label="Pilih Bulan Kalender"
              className="w-full sm:w-auto px-3 py-2.5 sm:py-2 text-xs font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
          )}
        </div>

        {isAttendanceAdmin && (
          <button
            type="button"
            onClick={openAddEmployeeModal}
            className="btn-3d-primary inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 sm:py-2 text-xs font-semibold text-white bg-gradient-to-b from-blue-600 to-blue-700 rounded-xl hover:from-blue-500 hover:to-blue-600 whitespace-nowrap shrink-0 cursor-pointer w-full lg:w-auto min-h-[40px]"
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>Tambah Karyawan</span>
          </button>
        )}
      </div>

      {viewMode === 'matriks' ? (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {loading ? (
            <div className="p-6 space-y-3">
              {[1, 2, 3, 4].map((r) => (
                <div key={r} className="h-12 bg-slate-100 rounded animate-pulse" />
              ))}
            </div>
          ) : filteredEmployees.length === 0 ? (
            <div className="py-14 px-6 text-center">
              <p className="text-sm font-medium text-slate-900 mb-1">
                Belum ada data karyawan pada filter ini
              </p>
              <p className="text-xs text-slate-500">
                Tambahkan karyawan untuk mulai mengatur hari libur masing-masing individu.
              </p>
            </div>
          ) : (
            <>
              {/* Mobile Card List (< md) */}
              <div className="md:hidden divide-y divide-slate-100">
                {filteredEmployees.map((emp) => {
                  const todayStatus = isEmployeeOffDay(emp, today);
                  const shiftDisplay = formatEmployeeShiftForDisplay(emp, today, shifts);
                  return (
                    <div
                      key={emp.id}
                      className={`p-4 space-y-3 ${!emp.active ? 'bg-rose-50/25' : ''}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span
                              className={`text-sm font-semibold truncate ${
                                !emp.active ? 'text-slate-600' : 'text-slate-900'
                              }`}
                            >
                              {emp.name}
                            </span>
                            {emp.active && emp.isTraining && (
                              <span
                                title="Dalam masa training — belum mendapat hitungan uang makan"
                                className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-300"
                              >
                                <GraduationCap className="w-2.5 h-2.5 shrink-0" />
                                <span>
                                  {emp.trainingEndDate
                                    ? `Training · s.d. ${formatIndonesianDate(emp.trainingEndDate)}`
                                    : 'Masa Training'}
                                </span>
                              </span>
                            )}
                            {!emp.active && (
                              <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-md bg-rose-50 text-rose-700 border border-rose-200">
                                <UserX className="w-2.5 h-2.5 shrink-0" />
                                <span>
                                  {emp.resignedAt
                                    ? `Resign · ${formatIndonesianDate(emp.resignedAt)}`
                                    : 'Resign / Nonaktif'}
                                </span>
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-500 mt-0.5 truncate">
                            <span className="font-mono">{emp.employeeCode}</span> · {emp.department} ({emp.position})
                          </div>
                          <div className="text-[11px] text-slate-600 mt-1 tabular-nums">
                            {shiftDisplay.label}
                          </div>
                          {emp.active && emp.isTraining && (
                            <div className="text-[11px] text-amber-700 font-medium mt-0.5">
                              Belum mendapat uang makan harian (Rp 0)
                            </div>
                          )}
                          {!emp.active && emp.resignReason && (
                            <div className="text-[11px] text-rose-700/90 mt-1">
                              Ket. Resign: {emp.resignReason}
                            </div>
                          )}
                          {!emp.active && (() => {
                            const rSum = resignedSummaryMap.get(emp.id);
                            if (!rSum) return null;
                            return (
                              <div className="mt-2 p-2.5 rounded-lg bg-white border border-rose-200/80 space-y-1.5">
                                <div className="text-[11px] text-slate-700 font-mono tabular-nums leading-relaxed">
                                  Hadir <strong className="text-emerald-700">{rSum.totalAttendedDays} hr</strong>
                                  {rSum.workDaysRecorded > 0 && ` (${rSum.attendancePct}%)`}
                                  {' · '}Telat {rSum.terlambatCount}
                                  {' · '}Izin {rSum.izinCount}
                                  {' · '}Sakit {rSum.sakitCount}
                                  {' · '}Alpha {rSum.alphaCount}
                                  {rSum.totalOvertimeHours > 0 && ` · Lembur ${rSum.totalOvertimeHours.toFixed(1)}j`}
                                </div>
                                <button
                                  type="button"
                                  onClick={() => setDetailResignEmp(emp)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-rose-800 bg-rose-50 border border-rose-200 rounded-md hover:bg-rose-100 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                                >
                                  <FileText className="w-3 h-3" />
                                  <span>Lihat Rincian Kehadiran</span>
                                </button>
                              </div>
                            );
                          })()}
                        </div>
                        {todayStatus.isOff && emp.active && (
                          <span className="px-2 py-0.5 text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 rounded-md whitespace-nowrap shrink-0">
                            Libur Hari Ini
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-7 gap-1">
                        {HARI_WEEKDAYS.map((day) => {
                          const isOff = emp.offDays.includes(day.index);
                          const scheduledDay = getEmployeeScheduledShiftsForWeekday(
                            emp.id,
                            day.index,
                            shifts
                          )[0];
                          return (
                            <div
                              key={day.index}
                              className={`py-1.5 rounded-md text-center border ${
                                isOff
                                  ? 'bg-amber-50 border-amber-300 text-amber-900 font-semibold'
                                  : scheduledDay
                                    ? 'bg-blue-50/70 border-blue-200 text-blue-900'
                                    : 'bg-slate-50 border-slate-200/80 text-slate-400'
                              }`}
                            >
                              <div className="text-[10px] leading-tight">{day.short}</div>
                              <div className="text-[9px] font-mono mt-0.5">
                                {isOff ? 'OFF' : scheduledDay ? scheduledDay.startTime : '—'}
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {emp.customOffDates && emp.customOffDates.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                          <span className="text-slate-500">Libur khusus:</span>
                          {emp.customOffDates.slice(0, 3).map((dt) => (
                            <span
                              key={dt}
                              className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-mono"
                            >
                              {dt}
                            </span>
                          ))}
                          {emp.customOffDates.length > 3 && (
                            <span className="text-slate-500">
                              +{emp.customOffDates.length - 3}
                            </span>
                          )}
                        </div>
                      )}

                      {isAttendanceAdmin && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => openScheduleModal(emp)}
                            className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 transition-colors cursor-pointer"
                          >
                            <CalendarDays className="w-3.5 h-3.5" />
                            <span>Jadwal</span>
                          </button>
                          {emp.active && (
                            <button
                              type="button"
                              onClick={() => openTrainingModal(emp)}
                              aria-label={`Atur masa training ${emp.name}`}
                              className={`px-2.5 py-2 text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1 border cursor-pointer ${
                                emp.isTraining
                                  ? 'text-amber-900 bg-amber-100 border-amber-300 hover:bg-amber-200/80'
                                  : 'text-slate-700 bg-slate-50 border-slate-200 hover:bg-slate-100'
                              }`}
                            >
                              <GraduationCap className="w-3.5 h-3.5" />
                              <span>{emp.isTraining ? 'Selesai Training' : 'Training'}</span>
                            </button>
                          )}
                          {emp.active ? (
                            <button
                              type="button"
                              onClick={() => openResignModal(emp)}
                              aria-label={`Nonaktifkan resign ${emp.name}`}
                              className="px-2.5 py-2 text-xs font-semibold text-rose-800 bg-rose-50 border border-rose-200 hover:bg-rose-100 rounded-lg inline-flex items-center justify-center gap-1 cursor-pointer"
                            >
                              <UserX className="w-3.5 h-3.5" />
                              <span>Resign</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                if (employeeMgmtLocked) {
                                  onRequestFeatureUnlock?.('karyawan-kelola');
                                  return;
                                }
                                setReactivateTargetEmp(emp);
                              }}
                              aria-label={`Aktifkan kembali ${emp.name}`}
                              className="px-2.5 py-2 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-lg inline-flex items-center justify-center gap-1 cursor-pointer"
                            >
                              <UserCheck className="w-3.5 h-3.5" />
                              <span>Aktifkan</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openEditEmployeeModal(emp)}
                            aria-label={`Edit profil ${emp.name}`}
                            className="px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg inline-flex items-center justify-center gap-1 cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (employeeMgmtLocked) {
                                onRequestFeatureUnlock?.('karyawan-kelola');
                                return;
                              }
                              setDeleteConfirmEmp(emp);
                            }}
                            aria-label={`Hapus karyawan ${emp.name}`}
                            className="p-2 text-red-600 bg-red-50 border border-red-200 hover:bg-red-100 rounded-lg transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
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
                    <th className="py-3 px-4 min-w-[210px]">Karyawan &amp; Shift</th>
                    {HARI_WEEKDAYS.map((day) => {
                      const isTodayCol = new Date().getDay() === day.index;
                      return (
                        <th
                          key={day.index}
                          className={`py-3 px-2 text-center min-w-[76px] ${
                            isTodayCol ? 'bg-blue-50/90 text-blue-800' : ''
                          }`}
                        >
                          <span>{day.short}</span>
                          {isTodayCol && (
                            <span className="block text-[10px] font-medium text-blue-600">
                              Hari Ini
                            </span>
                          )}
                        </th>
                      );
                    })}
                    <th className="py-3 px-4 min-w-[140px]">Libur Khusus</th>
                    {isAttendanceAdmin && (
                      <th className="py-3 px-4 text-right">Aksi</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filteredEmployees.map((emp) => {
                    const todayStatus = isEmployeeOffDay(emp, today);
                    const shiftDisplay = formatEmployeeShiftForDisplay(emp, today, shifts);
                    return (
                      <tr
                        key={emp.id}
                        className={`hover:bg-slate-50/70 ${!emp.active ? 'bg-rose-50/20' : ''}`}
                      >
                        <td className="py-3.5 px-4">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span
                              className={`font-medium ${
                                !emp.active ? 'text-slate-600' : 'text-slate-900'
                              }`}
                            >
                              {emp.name}
                            </span>
                            {emp.active && emp.isTraining && (
                              <span
                                title="Dalam masa training — belum mendapat hitungan uang makan harian"
                                className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded-md bg-amber-50 text-amber-800 border border-amber-300"
                              >
                                <GraduationCap className="w-3 h-3 shrink-0" />
                                <span>
                                  {emp.trainingEndDate
                                    ? `Training · s.d. ${formatIndonesianDate(emp.trainingEndDate)}`
                                    : 'Masa Training'}
                                </span>
                              </span>
                            )}
                            {!emp.active && (
                              <span
                                title={emp.resignReason || 'Karyawan sudah resign / nonaktif'}
                                className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded-md bg-rose-50 text-rose-700 border border-rose-200"
                              >
                                <UserX className="w-3 h-3 shrink-0" />
                                <span>
                                  {emp.resignedAt
                                    ? `Resign · ${formatIndonesianDate(emp.resignedAt)}`
                                    : 'Resign / Nonaktif'}
                                </span>
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-500 mt-0.5">
                            <span className="font-mono">{emp.employeeCode}</span> · {emp.department} · {emp.position}
                          </div>
                          <div className="text-xs text-slate-500 mt-0.5">
                            <span className={shiftDisplay.hasSchedule ? 'font-mono text-slate-700' : 'text-slate-400 italic'}>
                              {shiftDisplay.label}
                            </span>
                            {todayStatus.isOff && emp.active && (
                              <span className="ml-2 font-sans text-amber-700 font-medium">
                                · Libur Hari Ini
                              </span>
                            )}
                          </div>
                          {emp.active && emp.isTraining && (
                            <div className="text-[11px] text-amber-700 font-medium mt-0.5">
                              Masa Training · Belum mendapat hitungan uang makan (Rp 0)
                            </div>
                          )}
                          {!emp.active && emp.resignReason && (
                            <div className="text-[11px] text-rose-700/90 mt-0.5">
                              Ket. Resign: {emp.resignReason}
                            </div>
                          )}
                          {!emp.active && (() => {
                            const rSum = resignedSummaryMap.get(emp.id);
                            if (!rSum) return null;
                            return (
                              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                                <span className="text-[11px] font-mono tabular-nums text-slate-700">
                                  Hadir <strong className="text-emerald-700">{rSum.totalAttendedDays} hr</strong>
                                  {rSum.workDaysRecorded > 0 && ` (${rSum.attendancePct}%)`}
                                  {' · '}Telat {rSum.terlambatCount}
                                  {' · '}Izin/Sakit/Alpha {rSum.izinCount}/{rSum.sakitCount}/{rSum.alphaCount}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setDetailResignEmp(emp)}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-rose-800 bg-rose-50 border border-rose-200 rounded-md hover:bg-rose-100 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                                >
                                  <FileText className="w-3 h-3" />
                                  <span>Rincian</span>
                                </button>
                              </div>
                            );
                          })()}
                        </td>

                        {HARI_WEEKDAYS.map((day) => {
                          const isOff = emp.offDays.includes(day.index);
                          const scheduledDay = getEmployeeScheduledShiftsForWeekday(
                            emp.id,
                            day.index,
                            shifts
                          )[0];
                          return (
                            <td key={day.index} className="py-3 px-1.5 text-center">
                              {isOff ? (
                                <div className="inline-flex items-center justify-center gap-1 px-2 py-1 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-md w-full">
                                  <CalendarOff className="w-3 h-3 shrink-0" />
                                  <span>Libur</span>
                                </div>
                              ) : scheduledDay ? (
                                <div
                                  title={`${scheduledDay.name} (${scheduledDay.startTime}–${scheduledDay.endTime})`}
                                  className="px-1.5 py-1 text-[11px] font-mono text-blue-900 bg-blue-50/70 border border-blue-200/80 rounded-md tabular-nums"
                                >
                                  {scheduledDay.startTime}
                                </div>
                              ) : (
                                <div
                                  title="Belum dijadwalkan di menu Jadwal Shift"
                                  className="px-1.5 py-1 text-[11px] font-mono text-slate-400 bg-slate-50 border border-slate-200/80 rounded-md"
                                >
                                  —
                                </div>
                              )}
                            </td>
                          );
                        })}

                        <td className="py-3.5 px-4">
                          {emp.customOffDates && emp.customOffDates.length > 0 ? (
                            <div className="space-y-1">
                              {emp.customOffDates.slice(0, 2).map((dt) => (
                                <div
                                  key={dt}
                                  className="font-mono text-xs text-slate-700 tabular-nums"
                                >
                                  {dt}
                                </div>
                              ))}
                              {emp.customOffDates.length > 2 && (
                                <div className="text-[11px] text-slate-500">
                                  +{emp.customOffDates.length - 2} tanggal lainnya
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-xs text-slate-400">Tidak ada</span>
                          )}
                        </td>

                        {isAttendanceAdmin && (
                          <td className="py-3.5 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => openScheduleModal(emp)}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 transition-colors cursor-pointer"
                              >
                                <CalendarDays className="w-3.5 h-3.5" />
                                <span>Jadwal</span>
                              </button>
                              {emp.active && (
                                <button
                                  type="button"
                                  onClick={() => openTrainingModal(emp)}
                                  title={
                                    emp.isTraining
                                      ? 'Ubah atau selesaikan Masa Training karyawan'
                                      : 'Tandai karyawan dalam Masa Training (belum mendapat uang makan)'
                                  }
                                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                                    emp.isTraining
                                      ? 'text-amber-900 bg-amber-100 border-amber-300 hover:bg-amber-200/80'
                                      : 'text-slate-700 bg-slate-50 border-slate-200 hover:bg-slate-100'
                                  }`}
                                >
                                  <GraduationCap className="w-3.5 h-3.5" />
                                  <span>{emp.isTraining ? 'Selesai Training' : 'Training'}</span>
                                </button>
                              )}
                              {emp.active ? (
                                <button
                                  type="button"
                                  onClick={() => openResignModal(emp)}
                                  title="Nonaktifkan karyawan sebagai Resign & atur tanggal resign"
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-rose-800 bg-rose-50 border border-rose-200 rounded-lg hover:bg-rose-100 transition-colors cursor-pointer"
                                >
                                  <UserX className="w-3.5 h-3.5" />
                                  <span>Resign</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (employeeMgmtLocked) {
                                      onRequestFeatureUnlock?.('karyawan-kelola');
                                      return;
                                    }
                                    setReactivateTargetEmp(emp);
                                  }}
                                  title="Aktifkan kembali karyawan"
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 transition-colors cursor-pointer"
                                >
                                  <UserCheck className="w-3.5 h-3.5" />
                                  <span>Aktifkan</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => openEditEmployeeModal(emp)}
                                aria-label={`Edit profil ${emp.name}`}
                                className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
                              >
                                <Pencil className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  if (employeeMgmtLocked) {
                                    onRequestFeatureUnlock?.('karyawan-kelola');
                                    return;
                                  }
                                  setDeleteConfirmEmp(emp);
                                }}
                                aria-label={`Hapus karyawan ${emp.name}`}
                                className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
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
      ) : (
        /* Monthly Calendar View */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-6">
          <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-3.5 sm:p-5">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 pb-4 border-b border-slate-100">
              <h3 className="font-display text-base font-semibold text-slate-900">
                Kalender Libur — {formatIndonesianMonth(calendarMonth)}
              </h3>
              <span className="text-xs text-slate-500">
                Ketuk tanggal untuk melihat detail staf libur &amp; masuk
              </span>
            </div>

            <div className="mt-4 grid grid-cols-7 gap-1 sm:gap-2 text-center text-[11px] sm:text-xs font-semibold text-slate-500 pb-2">
              {HARI_WEEKDAYS.map((d) => (
                <div key={d.index}>{d.short}</div>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-1 sm:gap-2">
              {Array.from({ length: leadingBlankCells }).map((_, idx) => (
                <div key={`blank_${idx}`} className="h-14 sm:h-20 rounded-lg bg-slate-50/50" />
              ))}

              {monthDays.map((dateStr) => {
                const dayNum = Number(dateStr.slice(8, 10));
                const offStaff = activeEmployees.filter(
                  (e) => isEmployeeOffDay(e, dateStr).isOff
                );
                const isSelected = selectedCalendarDate === dateStr;
                const isTodayCell = today === dateStr;

                return (
                  <button
                    key={dateStr}
                    type="button"
                    onClick={() => setSelectedCalendarDate(dateStr)}
                    className={`h-14 sm:h-20 p-1 sm:p-2 rounded-lg border text-left flex flex-col justify-between transition-colors cursor-pointer ${
                      isSelected
                        ? 'border-blue-600 bg-blue-50/70'
                        : isTodayCell
                        ? 'border-slate-400 bg-white'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-0.5">
                      <span
                        className={`font-mono text-[11px] sm:text-xs font-semibold tabular-nums ${
                          isSelected ? 'text-blue-800' : 'text-slate-900'
                        }`}
                      >
                        {dayNum}
                      </span>
                      {isTodayCell && (
                        <span className="hidden sm:inline text-[10px] font-medium text-blue-700">
                          Hari Ini
                        </span>
                      )}
                    </div>

                    <div className="text-[10px] sm:text-[11px] font-mono tabular-nums leading-tight truncate">
                      {offStaff.length > 0 ? (
                        <span className="text-amber-800 font-medium">
                          {offStaff.length} <span className="hidden sm:inline">libur</span>
                          <span className="sm:hidden">off</span>
                        </span>
                      ) : (
                        <span className="text-emerald-700">
                          <span className="hidden sm:inline">Penuh</span>
                          <span className="sm:hidden">OK</span>
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-5">
            <div className="pb-3 border-b border-slate-100">
              <div className="text-xs text-slate-500">Detail Tanggal</div>
              <h4 className="font-display text-base font-semibold text-slate-900 mt-0.5">
                {formatIndonesianDate(selectedCalendarDate)}
              </h4>
            </div>

            <div>
              <div className="text-xs font-semibold text-amber-800 mb-2">
                Karyawan Libur ({selectedDateBreakdown.offList.length})
              </div>
              {selectedDateBreakdown.offList.length === 0 ? (
                <p className="text-xs text-slate-500">
                  Tidak ada karyawan yang libur pada tanggal ini.
                </p>
              ) : (
                <div className="space-y-2">
                  {selectedDateBreakdown.offList.map(({ emp, reason }) => (
                    <div
                      key={emp.id}
                      className="p-2.5 bg-amber-50/60 border border-amber-200/80 rounded-lg flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 truncate">
                          {emp.name}
                        </div>
                        <div className="text-[11px] text-slate-600 truncate">
                          {emp.department}
                        </div>
                      </div>
                      <span className="text-[11px] font-medium text-amber-800 whitespace-nowrap shrink-0">
                        {reason === 'khusus' ? 'Libur Khusus' : 'Libur Mingguan'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="pt-3 border-t border-slate-100">
              <div className="text-xs font-semibold text-purple-800 mb-2 flex items-center gap-1.5">
                <HeartPulse className="w-3.5 h-3.5 text-purple-700" />
                <span>Karyawan Sakit ({selectedDateBreakdown.sickList.length})</span>
              </div>
              {selectedDateBreakdown.sickList.length === 0 ? (
                <p className="text-xs text-slate-500">
                  Tidak ada karyawan sakit pada tanggal ini.
                </p>
              ) : (
                <div className="space-y-2">
                  {selectedDateBreakdown.sickList.map(({ emp, rec }) => (
                    <div
                      key={emp.id}
                      className="p-2.5 bg-purple-50/70 border border-purple-200/80 rounded-lg flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 truncate">
                          {emp.name}
                        </div>
                        <div className="text-[11px] text-slate-600 truncate">
                          {emp.department}
                        </div>
                      </div>
                      <span className="text-[11px] font-medium text-purple-900 whitespace-nowrap shrink-0">
                        {rec.sickNotePhoto ? 'Dengan Surat' : 'Tanpa Surat'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="pt-3 border-t border-slate-100">
              <div className="text-xs font-semibold text-slate-800 mb-2">
                Karyawan Bertugas ({selectedDateBreakdown.workList.length})
              </div>
              <div className="space-y-1.5">
                {selectedDateBreakdown.workList.map((emp) => (
                  <div
                    key={emp.id}
                    className="py-1.5 flex items-center justify-between text-xs border-b border-slate-100 last:border-0"
                  >
                    <span className="text-slate-800 font-medium truncate">{emp.name}</span>
                    <span className="font-mono text-slate-500 tabular-nums shrink-0">
                      {emp.shiftStart}–{emp.shiftEnd}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal Editor Jadwal Libur Individu */}
      {editingScheduleEmp && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/45">
          <div className="bg-white border border-slate-200 rounded-t-3xl sm:rounded-xl w-full max-w-lg p-5 sm:p-6 max-h-[92dvh] sm:max-h-[90vh] overflow-y-auto pb-safe">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100">
              <div>
                <h3 className="font-display text-lg font-semibold text-slate-900">
                  Atur Jadwal Libur Individu
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {editingScheduleEmp.name} · {editingScheduleEmp.employeeCode}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingScheduleEmp(null)}
                aria-label="Tutup modal"
                className="p-2 text-slate-400 hover:text-slate-700 rounded-md cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveSchedule} className="mt-4 space-y-5">
              {scheduleError && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
                  {scheduleError}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-800 mb-2">
                  Hari Libur Mingguan Tetap
                </label>
                <p className="text-xs text-slate-500 mb-3">
                  Pilih satu atau beberapa hari libur khusus untuk karyawan ini.
                </p>
                <div className="grid grid-cols-4 sm:grid-cols-7 gap-2">
                  {HARI_WEEKDAYS.map((day) => {
                    const active = editOffDays.includes(day.index);
                    return (
                      <button
                        key={day.index}
                        type="button"
                        onClick={() =>
                          toggleDayIndex(day.index, editOffDays, setEditOffDays)
                        }
                        className={`py-2 px-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                          active
                            ? 'bg-amber-50 border-amber-400 text-amber-900 font-semibold'
                            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {day.short}
                      </button>
                    );
                  })}
                </div>
                <div className="mt-2 text-xs text-slate-600">
                  Terpilih: <strong>{formatOffDaysSummary(editOffDays)}</strong>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100">
                <label className="block text-xs font-semibold text-slate-800 mb-2">
                  Tanggal Libur Khusus / Tukar Libur
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="date"
                    value={newCustomDate}
                    onChange={(e) => setNewCustomDate(e.target.value)}
                    className="flex-1 px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                  <button
                    type="button"
                    onClick={handleAddCustomDate}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 bg-slate-100 rounded-lg hover:bg-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <CalendarPlus className="w-4 h-4" />
                    <span>Tambah Tanggal</span>
                  </button>
                </div>

                {editCustomDates.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {editCustomDates.map((dt) => (
                      <div
                        key={dt}
                        className="inline-flex items-center gap-2 px-2.5 py-1 bg-slate-100 border border-slate-200 rounded-md text-xs font-mono text-slate-800"
                      >
                        <span>{dt}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setEditCustomDates(editCustomDates.filter((d) => d !== dt))
                          }
                          aria-label={`Hapus tanggal ${dt}`}
                          className="text-slate-500 hover:text-red-700 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="pt-3 border-t border-slate-100 space-y-2.5">
                <label className="flex items-center gap-1.5 text-xs font-semibold text-purple-900">
                  <HeartPulse className="w-3.5 h-3.5 text-purple-700" />
                  <span>Tanggal Sakit Karyawan (Otomatis Keluar dari Shift)</span>
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="date"
                    value={newSickDate}
                    onChange={(e) => setNewSickDate(e.target.value)}
                    className="flex-1 min-w-[140px] px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-purple-600/20 focus:border-purple-600"
                  />
                  <label className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-purple-900 bg-purple-50 border border-purple-200 rounded-lg hover:bg-purple-100 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span>
                      {newSickPhotoBusy
                        ? 'Mengompresi...'
                        : newSickPhoto
                          ? 'Ganti Surat'
                          : 'Surat Sakit'}
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      disabled={newSickPhotoBusy}
                      onChange={handleNewSickPhotoChange}
                      className="sr-only"
                    />
                  </label>
                  <button
                    type="button"
                    disabled={newSickPhotoBusy}
                    onClick={handleAddSickDate}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-purple-700 hover:bg-purple-800 disabled:opacity-50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Tandai Sakit</span>
                  </button>
                </div>

                {newSickPhotoError && (
                  <p className="text-[11px] font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg px-2.5 py-1.5">
                    {newSickPhotoError}
                  </p>
                )}

                {newSickPhoto && (
                  <div className="flex items-center gap-2.5 p-2 bg-purple-50/70 border border-purple-200 rounded-lg">
                    <img
                      src={newSickPhoto}
                      alt="Pratinjau surat sakit"
                      referrerPolicy="no-referrer"
                      className="w-12 h-12 object-cover rounded border border-purple-200 shrink-0 bg-white"
                    />
                    <div className="flex-1 min-w-0 text-[11px] text-purple-950">
                      <div className="font-semibold">Foto surat siap untuk {newSickDate}</div>
                      <div className="text-purple-700">
                        Klik <strong>Tandai Sakit</strong> atau langsung <strong>Simpan Jadwal</strong>.
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setSickPhotoPreview({
                            title: `Surat Sakit · ${editingScheduleEmp?.name || 'Karyawan'}`,
                            subtitle: `${newSickDate} · Belum disimpan`,
                            photoUrl: newSickPhoto,
                          })
                        }
                        className="p-1.5 text-blue-700 bg-white border border-blue-200 rounded-md hover:bg-blue-50 cursor-pointer"
                        title="Perbesar surat sakit"
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setNewSickPhoto('');
                          setNewSickPhotoError(null);
                        }}
                        className="p-1.5 text-red-700 bg-white border border-red-200 rounded-md hover:bg-red-50 cursor-pointer"
                        title="Hapus foto surat sakit"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}

                {editSickDates.length > 0 && (
                  <div className="mt-2 space-y-2">
                    {editSickDates.map((item) => {
                      const hasPhoto = Boolean(sanitizeProofPhotoDataUrl(item.sickNotePhoto));
                      const isRowBusy = busyExistingSickDate === item.date;
                      return (
                        <div
                          key={item.date}
                          className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-2 bg-purple-50 border border-purple-200 rounded-lg text-xs text-purple-950"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            {hasPhoto && (
                              <img
                                src={item.sickNotePhoto}
                                alt={`Surat sakit ${item.date}`}
                                referrerPolicy="no-referrer"
                                className="w-9 h-9 object-cover rounded border border-purple-200 shrink-0 bg-white"
                              />
                            )}
                            <div className="min-w-0">
                              <div className="font-mono font-semibold">{item.date}</div>
                              <div
                                className={`text-[10px] font-semibold ${
                                  hasPhoto ? 'text-emerald-700' : 'text-amber-700'
                                }`}
                              >
                                {hasPhoto ? 'Dengan Surat Sakit' : 'Tanpa Surat Sakit'}
                              </div>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            <label className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-purple-900 bg-white border border-purple-200 rounded-md hover:bg-purple-100 cursor-pointer">
                              <Upload className="w-3 h-3" />
                              <span>
                                {isRowBusy
                                  ? 'Proses...'
                                  : hasPhoto
                                    ? 'Ganti'
                                    : 'Upload Surat'}
                              </span>
                              <input
                                type="file"
                                accept="image/*"
                                disabled={isRowBusy}
                                onChange={(e) => handleExistingSickPhotoChange(item.date, e)}
                                className="sr-only"
                              />
                            </label>
                            {hasPhoto && (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setSickPhotoPreview({
                                      title: `Surat Sakit · ${editingScheduleEmp?.name || 'Karyawan'}`,
                                      subtitle: item.date,
                                      photoUrl: item.sickNotePhoto,
                                    })
                                  }
                                  title={`Lihat surat sakit ${item.date}`}
                                  className="p-1 text-blue-700 bg-white border border-blue-200 rounded-md hover:bg-blue-50 cursor-pointer"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setEditSickDates((prev) =>
                                      prev.map((d) =>
                                        d.date === item.date
                                          ? { ...d, sickNotePhoto: '' }
                                          : d
                                      )
                                    )
                                  }
                                  title={`Hapus surat sakit ${item.date}`}
                                  className="px-2 py-1 text-[11px] font-medium text-amber-800 bg-white border border-amber-200 rounded-md hover:bg-amber-50 cursor-pointer"
                                >
                                  Lepas Surat
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                setEditSickDates((prev) =>
                                  prev.filter((d) => d.date !== item.date)
                                )
                              }
                              aria-label={`Hapus tanggal sakit ${item.date}`}
                              title={`Hapus status sakit ${item.date}`}
                              className="p-1 text-purple-500 hover:text-red-700 hover:bg-red-50 rounded-md cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="p-3 bg-blue-50/80 border border-blue-200 rounded-lg text-xs text-blue-900 leading-relaxed">
                <strong>Catatan Shift Kerja:</strong> Tidak ada shift default per karyawan. Penempatan shift masuk karyawan diatur penuh melalui menu <strong>Jadwal Shift</strong>.
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setEditingScheduleEmp(null)}
                  className="flex-1 sm:flex-initial px-4 py-2.5 sm:py-2 text-sm font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingSchedule || newSickPhotoBusy || Boolean(busyExistingSickDate)}
                  className="flex-1 sm:flex-initial px-4 py-2.5 sm:py-2 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
                >
                  {savingSchedule
                    ? 'Menyimpan...'
                    : newSickPhotoBusy || busyExistingSickDate
                      ? 'Memproses Foto...'
                      : 'Simpan Jadwal'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Tambah / Edit Profil Karyawan */}
      {empModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/45">
          <div className="bg-white border border-slate-200 rounded-t-3xl sm:rounded-xl w-full max-w-lg p-5 sm:p-6 max-h-[92dvh] sm:max-h-[90vh] overflow-y-auto pb-safe">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100">
              <h3 className="font-display text-lg font-semibold text-slate-900">
                {editingEmployee ? 'Ubah Data Karyawan' : 'Tambah Karyawan & Hari Libur'}
              </h3>
              <button
                type="button"
                onClick={() => setEmpModalOpen(false)}
                aria-label="Tutup modal"
                className="p-2 text-slate-400 hover:text-slate-700 rounded-md cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveEmployeeModal} className="mt-4 space-y-4">
              {empError && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
                  {empError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Kode Karyawan
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={20}
                    value={empCode}
                    onChange={(e) => setEmpCode(e.target.value)}
                    placeholder="KRY-109"
                    className="w-full px-3 py-2 text-sm font-mono uppercase border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Nama Lengkap
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={100}
                    value={empName}
                    onChange={(e) => setEmpName(e.target.value)}
                    placeholder="Contoh: Arif Budiman"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Divisi / Departemen
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={60}
                    value={empDept}
                    onChange={(e) => setEmpDept(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Jabatan
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={60}
                    value={empPosition}
                    onChange={(e) => setEmpPosition(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
              </div>

              <div className="p-3 bg-blue-50/80 border border-blue-200 rounded-lg text-xs text-blue-900 leading-relaxed">
                <strong>Jadwal Shift:</strong> Karyawan baru tidak memiliki shift default. Penempatan shift harian diatur langsung di halaman <strong>Jadwal Shift</strong>.
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-2">
                  Hari Libur Mingguan Karyawan Ini
                </label>
                <div className="grid grid-cols-4 sm:grid-cols-7 gap-2">
                  {HARI_WEEKDAYS.map((day) => {
                    const active = empOffDays.includes(day.index);
                    return (
                      <button
                        key={day.index}
                        type="button"
                        onClick={() => toggleDayIndex(day.index, empOffDays, setEmpOffDays)}
                        className={`py-2 px-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                          active
                            ? 'bg-amber-50 border-amber-400 text-amber-900 font-semibold'
                            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {day.short}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-3 pt-1">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Status Keaktifan Karyawan
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setEmpActive(true)}
                      className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                        empActive
                          ? 'bg-emerald-50 border-emerald-500 text-emerald-800'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      <UserCheck className="w-3.5 h-3.5" />
                      <span>Aktif Bekerja</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEmpActive(false);
                        if (!/^\d{4}-\d{2}-\d{2}$/.test(empResignedAt)) {
                          setEmpResignedAt(getTodayDateStr());
                        }
                      }}
                      className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                        !empActive
                          ? 'bg-rose-50 border-rose-500 text-rose-800'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      <UserX className="w-3.5 h-3.5" />
                      <span>Nonaktif (Resign)</span>
                    </button>
                  </div>
                </div>

                {empActive && (
                  <div className="p-3.5 rounded-xl bg-amber-50/70 border border-amber-200 space-y-2.5">
                    <label className="flex items-start gap-2.5 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={empIsTraining}
                        onChange={(e) => {
                          setEmpIsTraining(e.target.checked);
                          if (!e.target.checked) setEmpTrainingEndDate('');
                        }}
                        className="mt-0.5 h-4 w-4 rounded border-amber-400 text-amber-600 focus:ring-amber-500"
                      />
                      <span className="text-xs leading-relaxed">
                        <span className="font-semibold text-amber-950 block">
                          Masa Training (Belum Dapat Uang Makan)
                        </span>
                        <span className="text-amber-800/90">
                          Selama ditandai sebagai training, uang makan harian karyawan ini dihitung <strong>Rp 0</strong> pada rekap matriks &amp; ekspor Excel.
                        </span>
                      </span>
                    </label>
                    {empIsTraining && (
                      <div className="pt-1">
                        <label className="block text-xs font-semibold text-amber-900 mb-1">
                          Perkiraan Tanggal Selesai Training (Opsional)
                        </label>
                        <input
                          type="date"
                          value={empTrainingEndDate}
                          onChange={(e) => setEmpTrainingEndDate(e.target.value)}
                          className="w-full px-3 py-2 text-xs font-mono bg-white border border-amber-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
                        />
                      </div>
                    )}
                  </div>
                )}

                {!empActive && (
                  <div className="p-3.5 rounded-xl bg-rose-50/70 border border-rose-200 space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-rose-900 mb-1">
                          Tanggal Resign *
                        </label>
                        <input
                          type="date"
                          required
                          value={empResignedAt}
                          onChange={(e) => setEmpResignedAt(e.target.value)}
                          className="w-full px-3 py-2 text-xs font-mono bg-white border border-rose-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-rose-900 mb-1">
                          Keterangan Resign (Opsional)
                        </label>
                        <input
                          type="text"
                          maxLength={200}
                          value={empResignReason}
                          onChange={(e) => setEmpResignReason(e.target.value)}
                          placeholder="Contoh: Mengundurkan diri"
                          className="w-full px-3 py-2 text-xs bg-white border border-rose-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500"
                        />
                      </div>
                    </div>
                    <p className="text-[11px] text-rose-800/90 leading-relaxed">
                      Karyawan nonaktif ditandai sebagai <strong>Sudah Resign</strong> dan dikeluarkan dari matriks absensi aktif, jadwal shift, serta rekap gaji berjalan, sementara data historis tetap aman.
                    </p>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setEmpModalOpen(false)}
                  className="flex-1 sm:flex-initial px-4 py-2.5 sm:py-2 text-sm font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={empSaving}
                  className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-4 py-2.5 sm:py-2 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>{empSaving ? 'Menyimpan...' : 'Simpan Karyawan'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Nonaktifkan Karyawan (Resign + Tanggal Resign) */}
      {resignTargetEmp && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/45">
          <div className="bg-white border border-slate-200 rounded-t-3xl sm:rounded-xl w-full max-w-md overflow-hidden pb-safe">
            <div className="flex items-center justify-between px-5 sm:px-6 py-4 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 flex items-center justify-center shrink-0">
                  <UserX className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-display text-base font-semibold text-slate-900">
                    Nonaktifkan Karyawan (Resign)
                  </h3>
                  <p className="text-xs text-slate-500">
                    {resignTargetEmp.name} ({resignTargetEmp.employeeCode})
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setResignTargetEmp(null)}
                aria-label="Tutup modal resign"
                className="p-2 -mr-2 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleConfirmResign} className="p-5 sm:p-6 space-y-4">
              {resignModalError && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
                  {resignModalError}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Tanggal Resign *
                </label>
                <input
                  type="date"
                  required
                  value={resignModalDate}
                  onChange={(e) => setResignModalDate(e.target.value)}
                  className="w-full px-3 py-2.5 sm:py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-rose-600/20 focus:border-rose-600"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Keterangan / Alasan Resign (Opsional)
                </label>
                <input
                  type="text"
                  maxLength={200}
                  value={resignModalReason}
                  onChange={(e) => setResignModalReason(e.target.value)}
                  placeholder="Contoh: Mengundurkan diri / Pindah domisili"
                  className="w-full px-3 py-2.5 sm:py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-rose-600/20 focus:border-rose-600"
                />
              </div>

              <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 leading-relaxed">
                Karyawan akan ditandai <strong>Nonaktif (Resign per {resignModalDate ? formatIndonesianDate(resignModalDate) : '-'})</strong>. Anda tetap bisa mengubah tanggal resign atau mengaktifkan kembali kapan saja.
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={resignSaving}
                  onClick={() => setResignTargetEmp(null)}
                  className="flex-1 sm:flex-initial px-4 py-2.5 sm:py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 disabled:opacity-50 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={resignSaving}
                  className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-4 py-2.5 sm:py-2 text-xs font-semibold text-white bg-rose-700 rounded-lg hover:bg-rose-800 disabled:opacity-50 cursor-pointer"
                >
                  <UserX className="w-3.5 h-3.5" />
                  <span>{resignSaving ? 'Menyimpan...' : 'Nonaktifkan & Simpan'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Aktifkan Kembali Karyawan */}
      {reactivateTargetEmp && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/45">
          <div className="bg-white border border-slate-200 rounded-t-3xl sm:rounded-xl w-full max-w-md p-5 sm:p-6 space-y-4 pb-safe">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center shrink-0">
                <UserCheck className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900">
                  Aktifkan Kembali Karyawan?
                </h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Karyawan <strong className="text-slate-900">{reactivateTargetEmp.name}</strong> ({reactivateTargetEmp.employeeCode}) sebelumnya tercatat resign
                  {reactivateTargetEmp.resignedAt ? ` pada ${formatIndonesianDate(reactivateTargetEmp.resignedAt)}` : ''}. Mengaktifkan kembali akan memulihkan status aktif dan menghapus penanda resign.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={reactivateSaving}
                onClick={() => setReactivateTargetEmp(null)}
                className="flex-1 sm:flex-initial px-4 py-2.5 sm:py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 disabled:opacity-50 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={reactivateSaving}
                onClick={handleConfirmReactivate}
                className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-4 py-2.5 sm:py-2 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
              >
                <UserCheck className="w-3.5 h-3.5" />
                <span>{reactivateSaving ? 'Mengaktifkan...' : 'Ya, Aktifkan Kembali'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Atur Status Masa Training */}
      {trainingTargetEmp && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/45">
          <div className="bg-white border border-slate-200 rounded-t-3xl sm:rounded-xl w-full max-w-md overflow-hidden pb-safe">
            <div className="flex items-center justify-between px-5 sm:px-6 py-4 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center shrink-0">
                  <GraduationCap className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-display text-base font-semibold text-slate-900">
                    Status Masa Training
                  </h3>
                  <p className="text-xs text-slate-500">
                    {trainingTargetEmp.name} ({trainingTargetEmp.employeeCode})
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setTrainingTargetEmp(null)}
                aria-label="Tutup modal masa training"
                className="p-2 -mr-2 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleConfirmTrainingModal} className="p-5 sm:p-6 space-y-4">
              {trainingModalError && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
                  {trainingModalError}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Pilih Status Karyawan
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setTrainingModalEnabled(true)}
                    className={`px-3 py-2.5 text-xs font-semibold rounded-lg border text-left transition-colors cursor-pointer ${
                      trainingModalEnabled
                        ? 'bg-amber-50 border-amber-500 text-amber-900'
                        : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center gap-1.5">
                      <GraduationCap className="w-3.5 h-3.5 shrink-0" />
                      <span>Masa Training</span>
                    </div>
                    <div className="text-[10px] font-normal mt-0.5 text-amber-800/90">
                      Uang makan Rp 0
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setTrainingModalEnabled(false)}
                    className={`px-3 py-2.5 text-xs font-semibold rounded-lg border text-left transition-colors cursor-pointer ${
                      !trainingModalEnabled
                        ? 'bg-emerald-50 border-emerald-500 text-emerald-900'
                        : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center gap-1.5">
                      <UserCheck className="w-3.5 h-3.5 shrink-0" />
                      <span>Selesai Training</span>
                    </div>
                    <div className="text-[10px] font-normal mt-0.5 text-emerald-800/90">
                      Dapat uang makan normal
                    </div>
                  </button>
                </div>
              </div>

              {trainingModalEnabled ? (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Perkiraan Tanggal Selesai Training (Opsional)
                    </label>
                    <input
                      type="date"
                      value={trainingModalEndDate}
                      onChange={(e) => setTrainingModalEndDate(e.target.value)}
                      className="w-full px-3 py-2.5 sm:py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-600/20 focus:border-amber-600"
                    />
                  </div>
                  <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 leading-relaxed">
                    Selama berstatus <strong>Masa Training</strong>, karyawan ini tetap tercatat kehadirannya di matriks, namun <strong>tidak mendapat hitungan uang makan (Rp 0)</strong> pada rekap bulanan maupun ekspor Excel.
                  </div>
                </>
              ) : (
                <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 leading-relaxed">
                  Karyawan akan dikeluarkan dari status Masa Training dan mulai berhak menerima <strong>hitungan uang makan harian normal</strong> sesuai tarif yang berlaku.
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={trainingSaving}
                  onClick={() => setTrainingTargetEmp(null)}
                  className="flex-1 sm:flex-initial px-4 py-2.5 sm:py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 disabled:opacity-50 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={trainingSaving}
                  className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-4 py-2.5 sm:py-2 text-xs font-semibold text-white rounded-lg disabled:opacity-50 cursor-pointer ${
                    trainingModalEnabled
                      ? 'bg-amber-600 hover:bg-amber-700'
                      : 'bg-emerald-700 hover:bg-emerald-800'
                  }`}
                >
                  <GraduationCap className="w-3.5 h-3.5" />
                  <span>
                    {trainingSaving
                      ? 'Menyimpan...'
                      : trainingModalEnabled
                        ? 'Tandai Masa Training'
                        : 'Selesaikan Training'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Hapus Karyawan */}
      {deleteConfirmEmp && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/45">
          <div className="bg-white border border-slate-200 rounded-t-3xl sm:rounded-xl w-full max-w-md p-5 sm:p-6 space-y-4 pb-safe">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-lg bg-red-50 border border-red-200 text-red-700 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900">
                  Hapus Karyawan Permanen?
                </h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Anda akan menghapus <strong className="text-slate-900">{deleteConfirmEmp.name}</strong> ({deleteConfirmEmp.employeeCode}). Seluruh riwayat absensi dan data gaji terkait karyawan ini juga akan dibersihkan.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={deletingEmp}
                onClick={() => setDeleteConfirmEmp(null)}
                className="flex-1 sm:flex-initial px-4 py-2.5 sm:py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 disabled:opacity-50 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={deletingEmp}
                onClick={handleConfirmDeleteEmployee}
                className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-4 py-2.5 sm:py-2 text-xs font-semibold text-white bg-red-700 rounded-lg hover:bg-red-800 disabled:opacity-50 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{deletingEmp ? 'Menghapus...' : 'Ya, Hapus Karyawan'}</span>
              </button>
            </div>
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
          isExportLocked={isExportLocked}
          onRequestExportUnlock={() => onRequestFeatureUnlock?.('rekap-ekspor')}
          onClose={() => setDetailResignEmp(null)}
        />
      )}

      {sickPhotoPreview && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-slate-950/75"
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
