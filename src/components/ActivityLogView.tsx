import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityLogActionKind,
  ActivityLogActorRole,
  ActivityLogCategory,
  ActivityLogDeviceType,
  ActivityLogEntry,
  ActivityLogFilter,
  ActivityLogListResponse,
  ActivityLogSeverity,
  FinanceWorkspaceConfig,
  FinanceWorkspaceId,
  normalizeFinanceWorkspaces,
} from '../types';
import {
  clearActivityLogs,
  fetchActivityLogs,
} from '../services/activityLogService';
import { subscribeRealtimeScopes } from '../services/realtimeService';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Eye,
  FileJson,
  Filter,
  Globe,
  Lock,
  MapPin,
  Monitor,
  RefreshCw,
  Search,
  Server,
  ShieldAlert,
  Smartphone,
  Tablet,
  Trash2,
  UserCheck,
  Wallet,
  X,
} from 'lucide-react';

interface ActivityLogViewProps {
  adminToken: string;
  financeWorkspaces?: FinanceWorkspaceConfig[];
  onShowToast?: (title: string, description?: string, variant?: 'success' | 'info' | 'warning') => void;
}

const CATEGORY_LABELS: Record<ActivityLogCategory, string> = {
  autentikasi: 'Autentikasi & PIN',
  karyawan: 'Karyawan',
  absensi: 'Absensi & Terlambat',
  surat_peringatan: 'Surat Peringatan',
  penggajian: 'Gaji & Payroll',
  keuangan: 'Keuangan',
  pengaturan: 'Pengaturan',
  database: 'Database & Sinkronisasi',
  backup_reset: 'Backup & Reset',
  ekspor_cetak: 'Cetak & Ekspor',
};

const ACTOR_ROLE_LABELS: Record<ActivityLogActorRole, string> = {
  superuser: 'Superuser',
  admin_absensi: 'Admin Absensi',
  admin_keuangan_1: 'Admin Keuangan Akun 1',
  admin_keuangan_2: 'Admin Keuangan Akun 2',
  payroll_admin: 'Admin Gaji',
  database_admin: 'Admin Database',
  biasa: 'Mode Biasa',
  sistem: 'Sistem Internal',
};

const SEVERITY_BADGE_MAP: Record<
  ActivityLogSeverity,
  { label: string; className: string }
> = {
  info: {
    label: 'Info',
    className: 'border-slate-200 bg-slate-50 text-slate-700',
  },
  warning: {
    label: 'Peringatan',
    className: 'border-amber-200 bg-amber-50 text-amber-800',
  },
  critical: {
    label: 'Kritis',
    className: 'border-rose-200 bg-rose-50 text-rose-800',
  },
};

const ACTION_KIND_LABELS: Record<ActivityLogActionKind, string> = {
  create: 'Catat',
  update: 'Ubah',
  delete: 'Hapus',
  export: 'Ekspor',
  print: 'Cetak',
  auth: 'Autentikasi',
  system: 'Sistem',
  view: 'Kunjungan',
};

const ACTION_KIND_BADGE_MAP: Record<
  ActivityLogActionKind,
  { label: string; className: string }
> = {
  create: {
    label: 'Catat',
    className: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  },
  update: {
    label: 'Ubah',
    className: 'border-blue-200 bg-blue-50 text-blue-800',
  },
  delete: {
    label: 'Hapus',
    className: 'border-rose-200 bg-rose-50 text-rose-800',
  },
  export: {
    label: 'Ekspor',
    className: 'border-violet-200 bg-violet-50 text-violet-800',
  },
  print: {
    label: 'Cetak',
    className: 'border-amber-200 bg-amber-50 text-amber-800',
  },
  auth: {
    label: 'Auth',
    className: 'border-indigo-200 bg-indigo-50 text-indigo-800',
  },
  system: {
    label: 'Sistem',
    className: 'border-slate-200 bg-slate-100 text-slate-700',
  },
  view: {
    label: 'Buka',
    className: 'border-slate-200 bg-slate-50 text-slate-600',
  },
};

function renderDeviceTypeIcon(deviceType?: ActivityLogDeviceType) {
  switch (deviceType) {
    case 'mobile':
      return <Smartphone className="h-3.5 w-3.5 shrink-0 text-blue-600" />;
    case 'tablet':
      return <Tablet className="h-3.5 w-3.5 shrink-0 text-indigo-600" />;
    case 'server':
      return <Server className="h-3.5 w-3.5 shrink-0 text-slate-500" />;
    case 'desktop':
    default:
      return <Monitor className="h-3.5 w-3.5 shrink-0 text-slate-600" />;
  }
}

function formatDeviceShort(entry: ActivityLogEntry): string {
  const parts: string[] = [];
  if (entry.osName && entry.osName !== 'Tidak Diketahui') parts.push(entry.osName);
  if (entry.browserName && entry.browserName !== 'Tidak Diketahui') parts.push(entry.browserName);
  if (parts.length === 0 && entry.deviceSummary) return entry.deviceSummary;
  return parts.join(' · ') || 'Perangkat Tidak Diketahui';
}

function formatDateTimeId(iso: string): { date: string; time: string } {
  try {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return { date: iso.slice(0, 10), time: iso.slice(11, 19) };
    const date = dt.toLocaleDateString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
    const time = dt.toLocaleTimeString('id-ID', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
    return { date, time };
  } catch {
    return { date: iso.slice(0, 10), time: iso.slice(11, 19) };
  }
}

function formatJsonPreview(val: unknown): string {
  if (val === undefined || val === null) return '-';
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  try {
    return JSON.stringify(val, null, 2);
  } catch {
    return String(val);
  }
}

export const ActivityLogView: React.FC<ActivityLogViewProps> = ({
  adminToken,
  financeWorkspaces,
  onShowToast,
}) => {
  const normalizedWs = useMemo(
    () => normalizeFinanceWorkspaces(financeWorkspaces),
    [financeWorkspaces]
  );
  const wsNameMap = useMemo(() => {
    const map: Record<FinanceWorkspaceId, string> = {
      akun_1: 'Akun Keuangan 1',
      akun_2: 'Akun Keuangan 2',
    };
    for (const w of normalizedWs) {
      map[w.id] = w.name;
    }
    return map;
  }, [normalizedWs]);

  const [data, setData] = useState<ActivityLogListResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [category, setCategory] = useState<ActivityLogCategory | 'all'>('all');
  const [actionKind, setActionKind] = useState<ActivityLogActionKind | 'all'>('all');
  const [severity, setSeverity] = useState<ActivityLogSeverity | 'all'>('all');
  const [actorRole, setActorRole] = useState<ActivityLogActorRole | 'all'>('all');
  const [financeWorkspaceId, setFinanceWorkspaceId] = useState<FinanceWorkspaceId | 'all'>('all');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [page, setPage] = useState(0);
  const pageSize = 50;

  // Detail & Purge modal states
  const [selectedLog, setSelectedLog] = useState<ActivityLogEntry | null>(null);
  const [showClearModal, setShowClearModal] = useState(false);
  const [clearPin, setClearPin] = useState('');
  const [clearLoading, setClearLoading] = useState(false);
  const [clearError, setClearError] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(0);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const loadLogs = useCallback(async () => {
    if (!adminToken) return;
    setLoading(true);
    setError(null);
    try {
      const filter: ActivityLogFilter = {
        search: debouncedSearch || undefined,
        category,
        actionKind,
        severity,
        actorRole,
        financeWorkspaceId,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        limit: pageSize,
        offset: page * pageSize,
      };
      const res = await fetchActivityLogs(adminToken, filter);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat data log aktivitas.');
    } finally {
      setLoading(false);
    }
  }, [
    adminToken,
    debouncedSearch,
    category,
    actionKind,
    severity,
    actorRole,
    financeWorkspaceId,
    startDate,
    endDate,
    page,
  ]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  useEffect(() => {
    const unsub = subscribeRealtimeScopes(['activity'], () => {
      void loadLogs();
    });
    return () => unsub();
  }, [loadLogs]);

  const handleResetFilters = () => {
    setSearchInput('');
    setDebouncedSearch('');
    setCategory('all');
    setActionKind('all');
    setSeverity('all');
    setActorRole('all');
    setFinanceWorkspaceId('all');
    setStartDate('');
    setEndDate('');
    setPage(0);
  };

  const handleExportCsv = async () => {
    if (!adminToken) return;
    try {
      const fullRes = await fetchActivityLogs(adminToken, {
        search: debouncedSearch || undefined,
        category,
        actionKind,
        severity,
        actorRole,
        financeWorkspaceId,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        limit: 500,
        offset: 0,
      });
      const esc = (v: unknown) => {
        const s = String(v ?? '').replace(/"/g, '""');
        return `"${s}"`;
      };
      const headers = [
        'ID',
        'Waktu (ISO)',
        'Role Aktor',
        'Label Aktor',
        'Metode Autentikasi',
        'Kategori',
        'Jenis Aksi',
        'Aksi',
        'Tingkat',
        'Ringkasan',
        'Lokasi / Halaman',
        'Entitas',
        'ID Entitas',
        'Label Entitas',
        'Akun Keuangan',
        'HTTP Method',
        'Endpoint',
        'IP Address',
        'Tipe Perangkat',
        'Sistem Operasi',
        'Browser',
        'Mode Aplikasi',
        'Resolusi Layar',
        'Ringkasan Perangkat',
        'Perubahan',
      ];
      const rows = fullRes.logs.map((l) => [
        esc(l.id),
        esc(l.timestamp),
        esc(l.actorRole),
        esc(l.actorLabel),
        esc(l.authMethod || ''),
        esc(CATEGORY_LABELS[l.category] || l.category),
        esc(l.actionKind ? ACTION_KIND_LABELS[l.actionKind] || l.actionKind : ''),
        esc(l.action),
        esc(l.severity),
        esc(l.summary),
        esc(l.locationContext || ''),
        esc(l.entityType || ''),
        esc(l.entityId || ''),
        esc(l.entityLabel || ''),
        esc(l.financeWorkspaceId ? wsNameMap[l.financeWorkspaceId] : ''),
        esc(l.httpMethod || ''),
        esc(l.endpoint || ''),
        esc(l.ipAddress || ''),
        esc(l.deviceType || ''),
        esc(l.osName || ''),
        esc(l.browserName || ''),
        esc(l.appMode || ''),
        esc(l.screenResolution || ''),
        esc(l.deviceSummary || ''),
        esc(
          l.changes && l.changes.length > 0
            ? l.changes.map((c) => `${c.field}: ${String(c.before)} -> ${String(c.after)}`).join(' | ')
            : ''
        ),
      ]);
      const csv = [headers.map(esc).join(','), ...rows.map((r) => r.join(','))].join('\n');
      const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `log-aktivitas-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      onShowToast?.(
        'Log Aktivitas Diekspor (CSV)',
        `${fullRes.logs.length} entri berhasil diunduh.`,
        'success'
      );
    } catch (err) {
      onShowToast?.(
        'Gagal Ekspor CSV',
        err instanceof Error ? err.message : 'Terjadi kesalahan saat ekspor.',
        'warning'
      );
    }
  };

  const handleExportJson = async () => {
    if (!adminToken) return;
    try {
      const fullRes = await fetchActivityLogs(adminToken, {
        search: debouncedSearch || undefined,
        category,
        actionKind,
        severity,
        actorRole,
        financeWorkspaceId,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        limit: 500,
        offset: 0,
      });
      const payload = {
        exportedAt: new Date().toISOString(),
        totalMatched: fullRes.total,
        stats: fullRes.stats,
        logs: fullRes.logs,
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: 'application/json;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `log-aktivitas-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      onShowToast?.(
        'Log Aktivitas Diekspor (JSON)',
        `${fullRes.logs.length} entri lengkap dengan snapshot berhasil diunduh.`,
        'success'
      );
    } catch (err) {
      onShowToast?.(
        'Gagal Ekspor JSON',
        err instanceof Error ? err.message : 'Terjadi kesalahan saat ekspor.',
        'warning'
      );
    }
  };

  const handleConfirmClear = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clearPin.trim()) {
      setClearError('Masukkan PIN verifikasi terlebih dahulu.');
      return;
    }
    setClearLoading(true);
    setClearError(null);
    try {
      const res = await clearActivityLogs(adminToken, clearPin.trim());
      setShowClearModal(false);
      setClearPin('');
      onShowToast?.(
        'Log Aktivitas Dibersihkan',
        `${res.clearedCount} catatan log lama telah dibersihkan.`,
        'info'
      );
      await loadLogs();
    } catch (err) {
      setClearError(err instanceof Error ? err.message : 'PIN verifikasi tidak valid.');
    } finally {
      setClearLoading(false);
    }
  };

  const logs = data?.logs || [];
  const total = data?.total || 0;
  const stats = data?.stats;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="space-y-3.5 sm:space-y-5">
      {/* KPI Summary Grid */}
      <div className="grid grid-cols-2 gap-2 sm:gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <div className="rounded-xl border border-slate-200 bg-white p-2.5 sm:p-4">
          <div className="flex items-center justify-between text-[11px] sm:text-xs font-medium text-slate-500">
            <span>Total Tercatat</span>
            <Activity className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-slate-400" />
          </div>
          <p className="mt-1 sm:mt-2 text-lg sm:text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
            {(stats?.totalAll ?? 0).toLocaleString('id-ID')}
          </p>
          <p className="hidden sm:block mt-0.5 text-[11px] text-slate-400">Maks 3.000 entri terakhir</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-2.5 sm:p-4">
          <div className="flex items-center justify-between text-[11px] sm:text-xs font-medium text-slate-500">
            <span>Hari Ini</span>
            <Clock className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-blue-500" />
          </div>
          <p className="mt-1 sm:mt-2 text-lg sm:text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
            {(stats?.todayCount ?? 0).toLocaleString('id-ID')}
          </p>
          <p className="hidden sm:block mt-0.5 text-[11px] text-slate-400">Sejak pukul 00:00</p>
        </div>

        <div className="rounded-xl border border-rose-200 bg-white p-2.5 sm:p-4">
          <div className="flex items-center justify-between text-[11px] sm:text-xs font-medium text-rose-700">
            <span>Kejadian Kritis</span>
            <ShieldAlert className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-rose-600" />
          </div>
          <p className="mt-1 sm:mt-2 text-lg sm:text-2xl font-bold tracking-tight text-rose-700 tabular-nums">
            {(stats?.criticalCount ?? 0).toLocaleString('id-ID')}
          </p>
          <p className="hidden sm:block mt-0.5 text-[11px] text-rose-500">Hapus / Reset / Pelanggaran</p>
        </div>

        <div className="rounded-xl border border-amber-200 bg-white p-2.5 sm:p-4">
          <div className="flex items-center justify-between text-[11px] sm:text-xs font-medium text-amber-800">
            <span>Peringatan</span>
            <AlertTriangle className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-amber-600" />
          </div>
          <p className="mt-1 sm:mt-2 text-lg sm:text-2xl font-bold tracking-tight text-amber-800 tabular-nums">
            {(stats?.warningCount ?? 0).toLocaleString('id-ID')}
          </p>
          <p className="hidden sm:block mt-0.5 text-[11px] text-amber-600">Ubah PIN / Restore / Edit sensitif</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-2.5 sm:p-4">
          <div className="flex items-center justify-between text-[11px] sm:text-xs font-medium text-slate-500">
            <span>Gagal PIN</span>
            <Lock className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-slate-500" />
          </div>
          <p className="mt-1 sm:mt-2 text-lg sm:text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
            {(stats?.authFailedCount ?? 0).toLocaleString('id-ID')}
          </p>
          <p className="hidden sm:block mt-0.5 text-[11px] text-slate-400">Percobaan ditolak</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-2.5 sm:p-4">
          <div className="flex items-center justify-between text-[11px] sm:text-xs font-medium text-slate-500">
            <span>Log Keuangan</span>
            <Wallet className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-emerald-600" />
          </div>
          <p className="mt-1 sm:mt-2 text-lg sm:text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
            {(stats?.financeActionCount ?? 0).toLocaleString('id-ID')}
          </p>
          <p className="hidden sm:block mt-0.5 text-[11px] text-slate-400">Akun 1 &amp; Akun 2</p>
        </div>
      </div>

      {/* Secondary Audit Telemetry Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-[11.5px] text-slate-600">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 tabular-nums">
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            Catat/Tambah: {(stats?.createCount ?? 0).toLocaleString('id-ID')}
          </span>
          <span className="inline-flex items-center gap-1.5 font-semibold text-blue-700 tabular-nums">
            <span className="h-2 w-2 rounded-full bg-blue-500" />
            Ubah: {(stats?.updateCount ?? 0).toLocaleString('id-ID')}
          </span>
          <span className="inline-flex items-center gap-1.5 font-semibold text-rose-700 tabular-nums">
            <span className="h-2 w-2 rounded-full bg-rose-500" />
            Hapus: {(stats?.deleteCount ?? 0).toLocaleString('id-ID')}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <span className="inline-flex items-center gap-1 font-medium text-slate-700 tabular-nums">
            <Monitor className="h-3.5 w-3.5 text-slate-500" />
            Perangkat Unik: <strong>{(stats?.uniqueDevices ?? 0).toLocaleString('id-ID')}</strong>
          </span>
          <span className="inline-flex items-center gap-1 font-medium text-slate-700 tabular-nums">
            <Globe className="h-3.5 w-3.5 text-slate-500" />
            IP Unik: <strong>{(stats?.uniqueIps ?? 0).toLocaleString('id-ID')}</strong>
          </span>
        </div>
      </div>

      {/* Filter & Actions Bar */}
      <div className="rounded-xl border border-slate-200 bg-white p-3 sm:p-4">
        <div className="flex flex-col gap-2.5 sm:gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-1 flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 sm:gap-2.5">
            <div className="relative w-full sm:flex-1 sm:min-w-[220px] sm:max-w-md">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Cari ringkasan, IP, lokasi, perangkat, aktor..."
                className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-xs sm:text-sm text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
            </div>

            <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2">
              <select
                value={category}
                onChange={(e) => {
                  setCategory(e.target.value as ActivityLogCategory | 'all');
                  setPage(0);
                }}
                aria-label="Filter kategori"
                className="w-full sm:w-auto rounded-lg border border-slate-300 bg-white px-2.5 sm:px-3 py-2 text-xs font-medium text-slate-700 focus:border-blue-500 focus:outline-none"
              >
                <option value="all">Semua Kategori</option>
                {(Object.keys(CATEGORY_LABELS) as ActivityLogCategory[]).map((cat) => (
                  <option key={cat} value={cat}>
                    {CATEGORY_LABELS[cat]}
                  </option>
                ))}
              </select>

              <select
                value={actionKind}
                onChange={(e) => {
                  setActionKind(e.target.value as ActivityLogActionKind | 'all');
                  setPage(0);
                }}
                aria-label="Filter jenis aksi"
                className="w-full sm:w-auto rounded-lg border border-slate-300 bg-white px-2.5 sm:px-3 py-2 text-xs font-medium text-slate-700 focus:border-blue-500 focus:outline-none"
              >
                <option value="all">Semua Jenis Aksi</option>
                {(Object.keys(ACTION_KIND_LABELS) as ActivityLogActionKind[]).map((kind) => (
                  <option key={kind} value={kind}>
                    {ACTION_KIND_LABELS[kind]}
                  </option>
                ))}
              </select>

              <select
                value={severity}
                onChange={(e) => {
                  setSeverity(e.target.value as ActivityLogSeverity | 'all');
                  setPage(0);
                }}
                aria-label="Filter tingkat keparahan"
                className="w-full sm:w-auto rounded-lg border border-slate-300 bg-white px-2.5 sm:px-3 py-2 text-xs font-medium text-slate-700 focus:border-blue-500 focus:outline-none"
              >
                <option value="all">Semua Tingkat</option>
                <option value="info">Info</option>
                <option value="warning">Peringatan</option>
                <option value="critical">Kritis</option>
              </select>

              <select
                value={actorRole}
                onChange={(e) => {
                  setActorRole(e.target.value as ActivityLogActorRole | 'all');
                  setPage(0);
                }}
                aria-label="Filter peran aktor"
                className="w-full sm:w-auto rounded-lg border border-slate-300 bg-white px-2.5 sm:px-3 py-2 text-xs font-medium text-slate-700 focus:border-blue-500 focus:outline-none"
              >
                <option value="all">Semua Aktor</option>
                {(Object.keys(ACTOR_ROLE_LABELS) as ActivityLogActorRole[]).map((role) => (
                  <option key={role} value={role}>
                    {ACTOR_ROLE_LABELS[role]}
                  </option>
                ))}
              </select>

              <select
                value={financeWorkspaceId}
                onChange={(e) => {
                  setFinanceWorkspaceId(e.target.value as FinanceWorkspaceId | 'all');
                  setPage(0);
                }}
                aria-label="Filter akun keuangan"
                className="w-full sm:w-auto rounded-lg border border-slate-300 bg-white px-2.5 sm:px-3 py-2 text-xs font-medium text-slate-700 focus:border-blue-500 focus:outline-none"
              >
                <option value="all">Semua Akun</option>
                <option value="akun_1">{wsNameMap.akun_1}</option>
                <option value="akun_2">{wsNameMap.akun_2}</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => void loadLogs()}
              disabled={loading}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Segarkan
            </button>
            <button
              type="button"
              onClick={() => void handleExportCsv()}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              CSV
            </button>
            <button
              type="button"
              onClick={() => void handleExportJson()}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <FileJson className="h-3.5 w-3.5" />
              JSON
            </button>
            <button
              type="button"
              onClick={() => {
                setClearError(null);
                setClearPin('');
                setShowClearModal(true);
              }}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Bersihkan
            </button>
          </div>
        </div>

        {/* Date range + active filter clear */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3 text-xs text-slate-600">
          <div className="flex flex-wrap items-center gap-2">
            <Filter className="h-3.5 w-3.5 text-slate-400" />
            <span className="font-medium text-slate-500">Rentang Tanggal:</span>
            <input
              type="date"
              value={startDate}
              onChange={(e) => {
                setStartDate(e.target.value);
                setPage(0);
              }}
              className="rounded-md border border-slate-300 px-2 py-1 text-xs text-slate-700"
            />
            <span className="text-slate-400">s/d</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => {
                setEndDate(e.target.value);
                setPage(0);
              }}
              className="rounded-md border border-slate-300 px-2 py-1 text-xs text-slate-700"
            />
            {(debouncedSearch ||
              category !== 'all' ||
              actionKind !== 'all' ||
              severity !== 'all' ||
              actorRole !== 'all' ||
              financeWorkspaceId !== 'all' ||
              startDate ||
              endDate) && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="ml-1 inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100"
              >
                <X className="h-3 w-3" />
                Reset Filter
              </button>
            )}
          </div>
          <div className="text-xs text-slate-500 tabular-nums">
            Menampilkan <strong className="text-slate-800">{logs.length}</strong> dari{' '}
            <strong className="text-slate-800">{total.toLocaleString('id-ID')}</strong> entri cocok
          </div>
        </div>
      </div>

      {/* Error State */}
      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          {error}
        </div>
      )}

      {/* High-Density Audit Log List & Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        {/* Mobile Card View */}
        <div className="md:hidden divide-y divide-slate-100">
          {logs.length === 0 ? (
            <div className="px-4 py-10 text-center text-xs text-slate-400">
              {loading
                ? 'Memuat jejak aktivitas sistem...'
                : 'Tidak ada log aktivitas yang sesuai dengan filter saat ini.'}
            </div>
          ) : (
            logs.map((entry) => {
              const dt = formatDateTimeId(entry.timestamp);
              const sev = SEVERITY_BADGE_MAP[entry.severity] || SEVERITY_BADGE_MAP.info;
              const kindBadge = entry.actionKind
                ? ACTION_KIND_BADGE_MAP[entry.actionKind]
                : null;
              return (
                <div
                  key={entry.id}
                  onClick={() => setSelectedLog(entry)}
                  className="p-3.5 space-y-2 cursor-pointer hover:bg-slate-50"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {kindBadge && (
                        <span
                          className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-bold ${kindBadge.className}`}
                        >
                          {kindBadge.label}
                        </span>
                      )}
                      <span
                        className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold ${sev.className}`}
                      >
                        {sev.label}
                      </span>
                      <span className="inline-flex items-center rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-700">
                        {CATEGORY_LABELS[entry.category] || entry.category}
                      </span>
                    </div>
                    <span className="text-[11px] font-mono text-slate-500 tabular-nums shrink-0">
                      {dt.time} · {dt.date}
                    </span>
                  </div>
                  <div className="text-xs font-semibold text-slate-900">{entry.summary}</div>
                  {entry.locationContext && (
                    <div className="flex items-center gap-1 text-[11px] text-indigo-700">
                      <MapPin className="h-3 w-3 shrink-0" />
                      <span className="truncate">{entry.locationContext}</span>
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                    <span className="inline-flex items-center gap-1 text-slate-700 font-medium">
                      <UserCheck className="h-3 w-3 text-slate-400" />
                      {entry.actorLabel}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      {renderDeviceTypeIcon(entry.deviceType)}
                      <span>{formatDeviceShort(entry)}</span>
                      {entry.appMode && (
                        <span className="font-mono uppercase text-[9.5px] px-1 rounded bg-slate-100 text-slate-700">
                          {entry.appMode}
                        </span>
                      )}
                    </span>
                    {entry.ipAddress && (
                      <span className="font-mono">IP: {entry.ipAddress}</span>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Desktop Table View */}
        <div className="hidden md:block overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
            <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3">Waktu</th>
                <th className="px-4 py-3">Aktor & Autentikasi</th>
                <th className="px-4 py-3">Aksi & Tingkat</th>
                <th className="px-4 py-3">Kategori & Lokasi</th>
                <th className="px-4 py-3">Aktivitas & Detail Entitas</th>
                <th className="px-4 py-3">Perangkat, Mode & IP</th>
                <th className="px-4 py-3 text-right">Inspeksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {logs.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-12 text-center text-sm text-slate-400">
                    {loading
                      ? 'Memuat jejak aktivitas sistem...'
                      : 'Tidak ada log aktivitas yang sesuai dengan filter saat ini.'}
                  </td>
                </tr>
              ) : (
                logs.map((entry) => {
                  const dt = formatDateTimeId(entry.timestamp);
                  const sev = SEVERITY_BADGE_MAP[entry.severity] || SEVERITY_BADGE_MAP.info;
                  const kindBadge = entry.actionKind
                    ? ACTION_KIND_BADGE_MAP[entry.actionKind]
                    : null;
                  const changeCount = entry.changes?.length || 0;
                  return (
                    <tr
                      key={entry.id}
                      onClick={() => setSelectedLog(entry)}
                      className="cursor-pointer transition-colors hover:bg-slate-50"
                    >
                      <td className="whitespace-nowrap px-4 py-3 align-top tabular-nums">
                        <div className="font-semibold text-slate-900">{dt.time}</div>
                        <div className="text-[11px] text-slate-500">{dt.date}</div>
                      </td>
                      <td className="px-4 py-3 align-top">
                        <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                          <UserCheck className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                          <span>{entry.actorLabel}</span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          {entry.authMethod || ACTOR_ROLE_LABELS[entry.actorRole] || entry.actorRole}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 align-top">
                        <div className="flex flex-col items-start gap-1">
                          {kindBadge && (
                            <span
                              className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10.5px] font-bold ${kindBadge.className}`}
                            >
                              {kindBadge.label}
                            </span>
                          )}
                          <span
                            className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10.5px] font-semibold ${sev.className}`}
                          >
                            {sev.label}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3 align-top">
                        <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700 whitespace-nowrap">
                          {CATEGORY_LABELS[entry.category] || entry.category}
                        </span>
                        {entry.locationContext && (
                          <div className="mt-1 flex items-center gap-1 text-[11px] text-indigo-700 max-w-[180px]">
                            <MapPin className="h-3 w-3 shrink-0" />
                            <span className="truncate" title={entry.locationContext}>
                              {entry.locationContext}
                            </span>
                          </div>
                        )}
                        {entry.financeWorkspaceId && (
                          <div className="mt-0.5 text-[11px] font-medium text-blue-700">
                            {wsNameMap[entry.financeWorkspaceId]}
                          </div>
                        )}
                      </td>
                      <td className="max-w-md px-4 py-3 align-top">
                        <div className="font-medium text-slate-900">{entry.summary}</div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
                          <span className="font-mono text-slate-600">{entry.action}</span>
                          {entry.entityLabel && (
                            <span>
                              Objek: <strong className="text-slate-700">{entry.entityLabel}</strong>
                            </span>
                          )}
                          {changeCount > 0 && (
                            <span className="font-medium text-indigo-700">
                              {changeCount} perubahan field
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 align-top text-[11px] text-slate-500">
                        <div className="flex items-center gap-1.5 font-medium text-slate-800">
                          {renderDeviceTypeIcon(entry.deviceType)}
                          <span className="truncate max-w-[170px]" title={entry.deviceSummary || ''}>
                            {formatDeviceShort(entry)}
                          </span>
                          {entry.appMode && (
                            <span className="rounded bg-slate-100 border border-slate-200 px-1 py-0.2 font-mono text-[9.5px] uppercase text-slate-700">
                              {entry.appMode}
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] font-mono text-slate-600">
                          {entry.ipAddress && <span>IP: {entry.ipAddress}</span>}
                          {entry.screenResolution && <span>{entry.screenResolution}</span>}
                        </div>
                        {entry.endpoint && (
                          <div className="mt-0.5 font-mono text-[10.5px] text-slate-400 truncate max-w-[200px]">
                            {entry.httpMethod ? `${entry.httpMethod} ` : ''}
                            {entry.endpoint}
                          </div>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right align-top">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedLog(entry);
                          }}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                        >
                          <Eye className="h-3 w-3" />
                          Detail
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
          <div className="tabular-nums">
            Halaman <strong className="text-slate-900">{page + 1}</strong> dari{' '}
            <strong className="text-slate-900">{totalPages}</strong>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 0 || loading}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              Sebelumnya
            </button>
            <button
              type="button"
              disabled={page + 1 >= totalPages || loading}
              onClick={() => setPage((p) => p + 1)}
              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
            >
              Berikutnya
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Inspector Modal */}
      {selectedLog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[1px]">
          <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-5 py-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  {selectedLog.actionKind && ACTION_KIND_BADGE_MAP[selectedLog.actionKind] && (
                    <span
                      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-bold ${
                        ACTION_KIND_BADGE_MAP[selectedLog.actionKind].className
                      }`}
                    >
                      {ACTION_KIND_BADGE_MAP[selectedLog.actionKind].label}
                    </span>
                  )}
                  <span
                    className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                      (SEVERITY_BADGE_MAP[selectedLog.severity] || SEVERITY_BADGE_MAP.info).className
                    }`}
                  >
                    {(SEVERITY_BADGE_MAP[selectedLog.severity] || SEVERITY_BADGE_MAP.info).label}
                  </span>
                  <span className="text-xs font-medium text-slate-500">
                    {CATEGORY_LABELS[selectedLog.category] || selectedLog.category}
                  </span>
                  <span className="font-mono text-[11px] text-slate-400">#{selectedLog.id}</span>
                </div>
                <h3 className="mt-1 text-base font-bold text-slate-900">{selectedLog.summary}</h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedLog(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto p-5 text-xs">
              {/* Metadata Grid */}
              <div className="grid grid-cols-1 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 sm:grid-cols-2">
                <div>
                  <span className="text-[11px] font-medium text-slate-500">Waktu Kejadian</span>
                  <p className="mt-0.5 font-semibold text-slate-900 tabular-nums">
                    {formatDateTimeId(selectedLog.timestamp).date}{' '}
                    {formatDateTimeId(selectedLog.timestamp).time}
                  </p>
                  <p className="font-mono text-[10px] text-slate-400">{selectedLog.timestamp}</p>
                </div>
                <div>
                  <span className="text-[11px] font-medium text-slate-500">Aktor & Otorisasi</span>
                  <p className="mt-0.5 font-semibold text-slate-900">{selectedLog.actorLabel}</p>
                  <p className="text-[11px] text-slate-600">
                    {selectedLog.authMethod || selectedLog.actorRole}
                  </p>
                </div>
                <div>
                  <span className="text-[11px] font-medium text-slate-500">Lokasi / Halaman Aktivitas</span>
                  <p className="mt-0.5 font-semibold text-indigo-800 flex items-center gap-1">
                    <MapPin className="h-3.5 w-3.5 shrink-0" />
                    <span>{selectedLog.locationContext || 'Tidak tercatat'}</span>
                  </p>
                  <p className="font-mono text-[11px] text-slate-600">
                    Jenis: {selectedLog.actionKind ? ACTION_KIND_LABELS[selectedLog.actionKind] : '-'}
                  </p>
                </div>
                <div>
                  <span className="text-[11px] font-medium text-slate-500">Aksi & Endpoint</span>
                  <p className="mt-0.5 font-mono font-semibold text-slate-900">
                    {selectedLog.action}
                  </p>
                  <p className="font-mono text-[11px] text-slate-600">
                    {selectedLog.httpMethod ? `${selectedLog.httpMethod} ` : ''}
                    {selectedLog.endpoint || '-'}
                  </p>
                </div>
                <div>
                  <span className="text-[11px] font-medium text-slate-500">Objek / Workspace</span>
                  <p className="mt-0.5 font-semibold text-slate-900">
                    {selectedLog.entityLabel || selectedLog.entityType || '-'}
                  </p>
                  <p className="text-[11px] text-slate-600">
                    {selectedLog.entityId ? `ID: ${selectedLog.entityId}` : 'Tanpa ID'}
                    {selectedLog.financeWorkspaceId
                      ? ` · ${wsNameMap[selectedLog.financeWorkspaceId]}`
                      : ''}
                  </p>
                </div>
                <div>
                  <span className="text-[11px] font-medium text-slate-500">Perangkat, OS, Browser & Mode</span>
                  <p className="mt-0.5 font-semibold text-slate-900 flex items-center gap-1.5">
                    {renderDeviceTypeIcon(selectedLog.deviceType)}
                    <span>
                      {selectedLog.deviceType ? `${selectedLog.deviceType.toUpperCase()} · ` : ''}
                      {selectedLog.osName || '-'} · {selectedLog.browserName || '-'}
                    </span>
                  </p>
                  <p className="font-mono text-[11px] text-slate-600">
                    Mode: {selectedLog.appMode ? selectedLog.appMode.toUpperCase() : '-'}
                    {selectedLog.screenResolution ? ` · Layar: ${selectedLog.screenResolution}` : ''}
                  </p>
                </div>
                <div className="sm:col-span-2 border-t border-slate-200 pt-2.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
                    <Globe className="h-3.5 w-3.5" />
                    <span>IP Address & User-Agent Klien</span>
                  </div>
                  <p className="mt-0.5 font-mono text-[11px] text-slate-700 break-all">
                    IP: {selectedLog.ipAddress || '-'} · {selectedLog.deviceSummary || '-'}
                    {selectedLog.userAgent ? ` (${selectedLog.userAgent})` : ''}
                  </p>
                </div>
              </div>

              {/* Field-level Changes */}
              {selectedLog.changes && selectedLog.changes.length > 0 && (
                <div>
                  <h4 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-600">
                    Rincian Perubahan Field ({selectedLog.changes.length})
                  </h4>
                  <div className="overflow-hidden rounded-lg border border-slate-200">
                    <table className="min-w-full divide-y divide-slate-200 text-xs">
                      <thead className="bg-slate-50 text-[11px] font-semibold text-slate-500">
                        <tr>
                          <th className="px-3 py-2 text-left">Field</th>
                          <th className="px-3 py-2 text-left">Nilai Sebelum</th>
                          <th className="px-3 py-2 text-left">Nilai Sesudah</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {selectedLog.changes.map((chg, idx) => (
                          <tr key={`${chg.field}_${idx}`}>
                            <td className="px-3 py-2 font-mono font-semibold text-slate-800">
                              {chg.field}
                            </td>
                            <td className="px-3 py-2 font-mono text-rose-700 bg-rose-50/40 break-all">
                              {formatJsonPreview(chg.before)}
                            </td>
                            <td className="px-3 py-2 font-mono text-emerald-700 bg-emerald-50/40 break-all">
                              {formatJsonPreview(chg.after)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Before & After Snapshots */}
              {(selectedLog.beforeSnapshot !== undefined ||
                selectedLog.afterSnapshot !== undefined) && (
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {selectedLog.beforeSnapshot !== undefined && (
                    <div>
                      <h4 className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                        Snapshot Sebelum
                      </h4>
                      <pre className="max-h-60 overflow-auto rounded-lg border border-slate-200 bg-slate-950 p-3 font-mono text-[11px] text-slate-200">
                        {formatJsonPreview(selectedLog.beforeSnapshot)}
                      </pre>
                    </div>
                  )}
                  {selectedLog.afterSnapshot !== undefined && (
                    <div>
                      <h4 className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                        Snapshot Sesudah
                      </h4>
                      <pre className="max-h-60 overflow-auto rounded-lg border border-slate-200 bg-slate-950 p-3 font-mono text-[11px] text-slate-200">
                        {formatJsonPreview(selectedLog.afterSnapshot)}
                      </pre>
                    </div>
                  )}
                </div>
              )}

              {/* Additional Metadata */}
              {selectedLog.metadata && Object.keys(selectedLog.metadata).length > 0 && (
                <div>
                  <h4 className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Metadata Tambahan
                  </h4>
                  <pre className="max-h-48 overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] text-slate-700">
                    {formatJsonPreview(selectedLog.metadata)}
                  </pre>
                </div>
              )}
            </div>

            <div className="flex justify-end border-t border-slate-200 bg-slate-50 px-5 py-3">
              <button
                type="button"
                onClick={() => setSelectedLog(null)}
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
              >
                Tutup Inspeksi
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Clear Activity Logs Confirmation Modal */}
      {showClearModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[1px]">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-rose-50 text-rose-600">
                  <Trash2 className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">Bersihkan Log Aktivitas</h3>
                  <p className="text-xs text-slate-500">
                    Tindakan ini menghapus riwayat audit yang tersimpan.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowClearModal(false)}
                className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmClear} className="mt-4 space-y-3">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  Masukkan PIN Verifikasi
                </label>
                <input
                  type="password"
                  value={clearPin}
                  onChange={(e) => setClearPin(e.target.value)}
                  placeholder="Masukkan PIN..."
                  autoFocus
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-rose-500 focus:outline-none focus:ring-2 focus:ring-rose-500/20"
                />
              </div>
              {clearError && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                  {clearError}
                </div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowClearModal(false)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={clearLoading}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {clearLoading ? 'Memproses...' : 'Hapus Semua Log'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
