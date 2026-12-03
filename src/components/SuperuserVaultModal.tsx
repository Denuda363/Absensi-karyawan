import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Infinity as InfinityIcon,
  KeyRound,
  Lock,
  LockOpen,
  Mail,
  MessageCircle,
  Plus,
  Save,
  Search,
  ShieldCheck,
  Sparkles,
  Ticket,
  X,
} from 'lucide-react';
import {
  buildWhatsAppChatUrl,
  FeatureVoucher,
  formatRemainingUnlockTime,
  formatVoucherDurationLabel,
  getActiveUnlockGrantForFeature,
  getAppActiveStatusSummary,
  LOCKABLE_FEATURES,
  LockableFeatureKey,
  normalizeDeveloperContactConfig,
  SuperuserFeatureControlSnapshot,
  VoucherDurationUnit,
} from '../types';
import {
  createSuperuserVouchers,
  fetchSuperuserFeatureControls,
  revokeSuperuserVoucher,
  updateSuperuserDeveloperContacts,
  updateSuperuserFeatureLocks,
} from '../services/featureLockService';

interface SuperuserVaultModalProps {
  open: boolean;
  onClose: () => void;
  adminToken?: string | null;
  onAccessChanged?: () => void;
}

const DURATION_UNITS: {
  id: VoucherDurationUnit;
  label: string;
  hint: string;
  presets: number[];
}[] = [
  { id: 'detik', label: 'Per Detik', hint: 'Akses hitung detik', presets: [15, 30, 45, 60] },
  { id: 'menit', label: 'Per Menit', hint: 'Akses hitung menit', presets: [1, 5, 15, 30] },
  { id: 'jam', label: 'Per Jam', hint: 'Akses hitung jam', presets: [1, 3, 6, 12] },
  { id: 'hari', label: 'Harian', hint: 'Akses harian', presets: [1, 3, 7, 14] },
  { id: 'minggu', label: 'Mingguan', hint: 'Akses mingguan', presets: [1, 2, 4] },
  { id: 'bulan', label: 'Bulanan', hint: 'Akses bulanan', presets: [1, 3, 6] },
  { id: 'tahun', label: 'Tahunan', hint: 'Akses tahunan', presets: [1, 2, 5] },
  { id: 'permanen', label: 'Permanen', hint: 'Aktif selamanya', presets: [] },
];

const FEATURE_GROUPS = [
  'Operasional Harian',
  'SDM & Pelaporan',
  'Keuangan & Gaji',
  'Kustomisasi & Sistem',
] as const;

export const SuperuserVaultModal: React.FC<SuperuserVaultModalProps> = ({
  open,
  onClose,
  adminToken,
  onAccessChanged,
}) => {
  const [activeTab, setActiveTab] = useState<'locks' | 'vouchers' | 'contacts'>('locks');
  const [controls, setControls] = useState<SuperuserFeatureControlSnapshot | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [savingLocks, setSavingLocks] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  // Developer contact editor state (Superuser only)
  const [contactEmail, setContactEmail] = useState<string>('');
  const [contactWhatsApp, setContactWhatsApp] = useState<string>('');
  const [contactNote, setContactNote] = useState<string>('');
  const [savingContacts, setSavingContacts] = useState<boolean>(false);

  // Voucher creator state
  const [targetMode, setTargetMode] = useState<'all' | 'selected'>('all');
  const [selectedFeatureKeys, setSelectedFeatureKeys] = useState<LockableFeatureKey[]>([]);
  const [durationUnit, setDurationUnit] = useState<VoucherDurationUnit>('hari');
  const [durationValue, setDurationValue] = useState<number>(7);
  const [voucherLabel, setVoucherLabel] = useState<string>('');
  const [voucherCount, setVoucherCount] = useState<number>(1);
  const [creatingVoucher, setCreatingVoucher] = useState<boolean>(false);
  const [lastCreatedVouchers, setLastCreatedVouchers] = useState<FeatureVoucher[]>([]);

  // Voucher ledger filter state
  const [voucherFilter, setVoucherFilter] = useState<'all' | 'active' | 'used' | 'revoked'>('all');
  const [voucherSearch, setVoucherSearch] = useState<string>('');
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const loadControls = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await fetchSuperuserFeatureControls(adminToken);
      setControls(data);
      const normContact = normalizeDeveloperContactConfig(data.developerContact);
      setContactEmail(normContact.email);
      setContactWhatsApp(normContact.whatsapp);
      setContactNote(normContact.note);
      setNowMs(Date.now());
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Gagal memuat konfigurasi penguncian fitur Superuser.'
      );
    } finally {
      setLoading(false);
    }
  }, [adminToken]);

  useEffect(() => {
    if (open) {
      void loadControls();
    }
  }, [open, loadControls]);

  useEffect(() => {
    if (!open) return;
    const t = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [open]);

  const appActiveSummary = useMemo(
    () => getAppActiveStatusSummary(controls, null, nowMs),
    [controls, nowMs]
  );

  const lockedCount = useMemo(() => {
    if (!controls) return 0;
    return LOCKABLE_FEATURES.filter((f) => controls.lockedFeatures?.[f.key]).length;
  }, [controls]);

  const activeVoucherCount = useMemo(
    () => (controls?.vouchers || []).filter((v) => v.status === 'active').length,
    [controls]
  );

  const usedVoucherCount = useMemo(
    () => (controls?.vouchers || []).filter((v) => v.status === 'used').length,
    [controls]
  );

  const filteredVouchers = useMemo(() => {
    const list = controls?.vouchers || [];
    const q = voucherSearch.trim().toLowerCase();
    return list.filter((v) => {
      if (voucherFilter !== 'all' && v.status !== voucherFilter) return false;
      if (!q) return true;
      const hay = [
        v.code,
        v.label,
        v.usedBy || '',
        formatVoucherDurationLabel(v.durationUnit, v.durationValue),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [controls, voucherFilter, voucherSearch]);

  if (!open) return null;

  const handleToggleSingleLock = async (key: LockableFeatureKey) => {
    if (!controls || savingLocks) return;
    const currentlyLocked = Boolean(controls.lockedFeatures?.[key]);
    setSavingLocks(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const updated = await updateSuperuserFeatureLocks(
        { featureKeys: [key], locked: !currentlyLocked },
        adminToken
      );
      setControls(updated);
      onAccessChanged?.();
      const meta = LOCKABLE_FEATURES.find((f) => f.key === key);
      setNoticeMsg(
        `${meta?.label || key} berhasil ${!currentlyLocked ? 'dikunci' : 'dibuka kembali'}.`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal memperbarui status penguncian fitur.'
      );
    } finally {
      setSavingLocks(false);
    }
  };

  const handleBulkLocks = async (locked: boolean) => {
    if (savingLocks) return;
    setSavingLocks(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const allKeys = LOCKABLE_FEATURES.map((f) => f.key);
      const updated = await updateSuperuserFeatureLocks(
        { featureKeys: allKeys, locked },
        adminToken
      );
      setControls(updated);
      onAccessChanged?.();
      setNoticeMsg(
        locked
          ? 'Seluruh fitur aplikasi telah dikunci untuk pengguna non-Superuser.'
          : 'Seluruh kunci fitur telah dibuka.'
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal menerapkan pembaruan massal.'
      );
    } finally {
      setSavingLocks(false);
    }
  };

  const handleToggleSelectedFeatureForVoucher = (key: LockableFeatureKey) => {
    setSelectedFeatureKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const handleCreateVoucher = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creatingVoucher) return;
    if (targetMode === 'selected' && selectedFeatureKeys.length === 0) {
      setErrorMsg('Pilih minimal satu fitur target untuk voucher ini, atau pilih Semua Fitur Terkunci.');
      return;
    }
    setCreatingVoucher(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await createSuperuserVouchers(
        {
          targetMode,
          featureKeys: targetMode === 'selected' ? selectedFeatureKeys : [],
          durationUnit,
          durationValue: durationUnit === 'permanen' ? 0 : Math.max(1, durationValue),
          label: voucherLabel.trim(),
          count: Math.max(1, Math.min(20, voucherCount)),
        },
        adminToken
      );
      setLastCreatedVouchers(res.created);
      setControls((prev) =>
        prev
          ? { ...prev, vouchers: res.vouchers, serverNow: res.serverNow }
          : {
              lockedFeatures: {},
              activeUnlocks: {},
              vouchers: res.vouchers,
              serverNow: res.serverNow,
            }
      );
      setVoucherLabel('');
      setNoticeMsg(
        `${res.created.length} kode voucher baru (${formatVoucherDurationLabel(
          durationUnit,
          durationValue
        )}) siap digunakan 1 kali.`
      );
      onAccessChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membuat kode voucher.');
    } finally {
      setCreatingVoucher(false);
    }
  };

  const handleRevokeVoucher = async (voucherId: string) => {
    if (revokingId) return;
    setRevokingId(voucherId);
    setErrorMsg(null);
    try {
      const res = await revokeSuperuserVoucher(voucherId, adminToken);
      setControls((prev) =>
        prev ? { ...prev, vouchers: res.vouchers, serverNow: res.serverNow } : prev
      );
      setNoticeMsg(`Voucher ${res.voucher.code} dibatalkan dan tidak bisa dipakai.`);
      onAccessChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membatalkan voucher.');
    } finally {
      setRevokingId(null);
    }
  };

  const handleSaveDeveloperContacts = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingContacts) return;
    setSavingContacts(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await updateSuperuserDeveloperContacts(
        {
          email: contactEmail,
          whatsapp: contactWhatsApp,
          note: contactNote,
        },
        adminToken
      );
      setContactEmail(res.developerContact.email);
      setContactWhatsApp(res.developerContact.whatsapp);
      setContactNote(res.developerContact.note);
      setControls((prev) =>
        prev
          ? {
              ...prev,
              developerContact: res.developerContact,
              serverNow: res.serverNow,
            }
          : prev
      );
      onAccessChanged?.();
      setNoticeMsg(
        'Kontak Develover (Email & No. WhatsApp) berhasil disimpan dan langsung tampil di pop-up peringatan maupun layar fitur terkunci.'
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal menyimpan kontak Develover.'
      );
    } finally {
      setSavingContacts(false);
    }
  };

  const handleCopyText = async (code: string, voucher?: FeatureVoucher) => {
    const durationText = voucher
      ? formatVoucherDurationLabel(voucher.durationUnit, voucher.durationValue)
      : '';
    const textToCopy = voucher
      ? `${code} (${durationText})`
      : code;
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(code);
      setNoticeMsg(`Kode ${textToCopy} disalin ke clipboard.`);
      window.setTimeout(() => {
        setCopiedCode((curr) => (curr === code ? null : curr));
      }, 2000);
    } catch {
      setNoticeMsg(`Kode voucher: ${code}`);
    }
  };

  const activeUnitMeta =
    DURATION_UNITS.find((u) => u.id === durationUnit) || DURATION_UNITS[1];

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 no-print"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-4xl max-h-[93dvh] rounded-t-3xl sm:rounded-2xl bg-slate-50 border border-slate-300 shadow-2xl flex flex-col overflow-hidden pb-safe"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sm:hidden pt-2.5 pb-1 flex justify-center bg-[#090F1D]">
          <div className="w-10 h-1 bg-slate-700 rounded-full" />
        </div>

        {/* Obsidian 3D Vault Header */}
        <div className="bg-gradient-to-r from-[#090F1D] via-[#131C33] to-[#1D153B] text-white px-4 sm:px-6 py-4 flex items-center justify-between gap-3 shrink-0 border-b border-indigo-400/20">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-amber-400 to-amber-600 text-slate-950 flex items-center justify-center shrink-0 shadow-[0_4px_14px_rgba(245,158,11,0.45)]">
              <KeyRound className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-[10.5px] font-mono uppercase tracking-widest text-amber-300">
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                <span>Brankas Tersembunyi Superuser</span>
              </div>
              <h2 className="font-display text-sm sm:text-base font-bold text-white truncate">
                Penguncian Fitur &amp; Voucher Aktivasi Berjangka
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup panel tersembunyi Superuser"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-300 hover:text-white hover:bg-white/10 cursor-pointer transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Summary Strip & Navigation Tabs */}
        <div className="bg-white border-b border-slate-200 px-4 sm:px-6 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 shrink-0">
          <div className="inline-flex flex-wrap p-1 rounded-xl bg-slate-100 border border-slate-200 w-full sm:w-auto">
            <button
              type="button"
              onClick={() => setActiveTab('locks')}
              className={`flex-1 sm:flex-initial min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-2 transition-all cursor-pointer ${
                activeTab === 'locks'
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Lock className="w-3.5 h-3.5" />
              <span>Kunci Fitur ({lockedCount})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('vouchers')}
              className={`flex-1 sm:flex-initial min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-2 transition-all cursor-pointer ${
                activeTab === 'vouchers'
                  ? 'bg-indigo-700 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Ticket className="w-3.5 h-3.5" />
              <span>Voucher Aktivasi ({activeVoucherCount} Siap)</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('contacts')}
              className={`flex-1 sm:flex-initial min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-2 transition-all cursor-pointer ${
                activeTab === 'contacts'
                  ? 'bg-amber-500 text-slate-950 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Mail className="w-3.5 h-3.5" />
              <span>Kontak Develover</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-[11px] font-medium text-slate-600">
            <span className="inline-flex items-center gap-1.5 font-semibold text-indigo-800">
              <Clock className="w-3.5 h-3.5" />
              <span>Masa Aktif: {appActiveSummary.shortLabel}</span>
            </span>
            <span className="text-slate-300">·</span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-rose-500" />
              <span>{lockedCount} Terkunci</span>
            </span>
            <span className="text-slate-300">·</span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-500" />
              <span>{activeVoucherCount} Voucher Aktif</span>
            </span>
            <span className="text-slate-300">·</span>
            <span>{usedVoucherCount} Sudah Terpakai</span>
          </div>
        </div>

        {/* Scrollable Workspace */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {noticeMsg && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{noticeMsg}</span>
            </div>
          )}

          {loading && !controls ? (
            <div className="py-12 text-center text-xs text-slate-500">
              Memuat konfigurasi brankas Superuser...
            </div>
          ) : activeTab === 'locks' ? (
            <div className="space-y-4">
              {/* Info & Bulk Controls */}
              <div className="rounded-2xl bg-white border border-slate-200 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div className="text-xs text-slate-600 leading-relaxed max-w-xl">
                  <strong className="text-slate-900 block mb-0.5">
                    Kontrol Penguncian Fitur Non-Superuser
                  </strong>
                  Fitur yang dikunci akan tertutup bagi Mode Biasa, Admin Absensi, maupun Admin Keuangan sampai diaktifkan dengan <strong>Kode Voucher</strong>. Akun <strong>Superuser</strong> tetap selalu memiliki akses penuh untuk menguji dan mengelola sistem.
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={savingLocks}
                    onClick={() => void handleBulkLocks(true)}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Lock className="w-3.5 h-3.5" />
                    <span>Kunci Semua</span>
                  </button>
                  <button
                    type="button"
                    disabled={savingLocks}
                    onClick={() => void handleBulkLocks(false)}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-800 border border-slate-300 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <LockOpen className="w-3.5 h-3.5" />
                    <span>Buka Semua</span>
                  </button>
                </div>
              </div>

              {/* Feature Lock Cards by Group */}
              {FEATURE_GROUPS.map((groupName) => {
                const items = LOCKABLE_FEATURES.filter((f) => f.group === groupName);
                return (
                  <div
                    key={groupName}
                    className="rounded-2xl bg-white border border-slate-200 overflow-hidden"
                  >
                    <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-600">
                      {groupName}
                    </div>
                    <div className="divide-y divide-slate-100">
                      {items.map((feat) => {
                        const isLocked = Boolean(controls?.lockedFeatures?.[feat.key]);
                        const activeGrant = getActiveUnlockGrantForFeature(
                          feat.key,
                          controls,
                          nowMs
                        );
                        return (
                          <div
                            key={feat.key}
                            className="p-3.5 sm:px-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 hover:bg-slate-50/60 transition-colors"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-xs sm:text-[13px] font-bold text-slate-900">
                                  {feat.label}
                                </span>
                                {isLocked ? (
                                  activeGrant ? (
                                    <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-900 text-[10px] font-bold tabular-nums">
                                      Aktif via Voucher ·{' '}
                                      {formatRemainingUnlockTime(activeGrant.unlockedUntil, nowMs)}
                                    </span>
                                  ) : (
                                    <span className="px-2 py-0.5 rounded-md bg-rose-100 text-rose-800 text-[10px] font-bold">
                                      Terkunci
                                    </span>
                                  )
                                ) : (
                                  <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[10px] font-semibold">
                                    Terbuka Normal
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-slate-500">
                                {feat.description}
                              </p>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              {isLocked && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setTargetMode('selected');
                                    setSelectedFeatureKeys([feat.key]);
                                    setActiveTab('vouchers');
                                  }}
                                  className="min-h-[36px] px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Ticket className="w-3 h-3" />
                                  <span>Buat Voucher</span>
                                </button>
                              )}

                              <button
                                type="button"
                                disabled={savingLocks}
                                onClick={() => void handleToggleSingleLock(feat.key)}
                                className={`min-h-[38px] min-w-[122px] px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer disabled:opacity-50 ${
                                  isLocked
                                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs'
                                    : 'bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200'
                                }`}
                              >
                                {isLocked ? (
                                  <>
                                    <LockOpen className="w-3.5 h-3.5" />
                                    <span>Buka Kunci</span>
                                  </>
                                ) : (
                                  <>
                                    <Lock className="w-3.5 h-3.5" />
                                    <span>Kunci Fitur</span>
                                  </>
                                )}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : activeTab === 'vouchers' ? (
            <div className="space-y-5">
              {/* Create Voucher Studio */}
              <form
                onSubmit={handleCreateVoucher}
                className="rounded-2xl bg-white border border-indigo-200 p-4 sm:p-5 space-y-4 shadow-xs"
              >
                <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-indigo-600" />
                    <h3 className="font-display text-sm font-bold text-slate-900">
                      Buat Voucher Aktivasi Sekali Pakai
                    </h3>
                  </div>
                  <span className="text-[11px] font-medium text-slate-500">
                    Sekali terpakai langsung hangus &amp; tidak dapat dipakai lagi
                  </span>
                </div>

                {/* Target Features */}
                <div className="space-y-2">
                  <label className="block text-xs font-bold text-slate-700">
                    1. Cakupan Fitur yang Diaktifkan Voucher
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setTargetMode('all')}
                      className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                        targetMode === 'all'
                          ? 'bg-indigo-50 border-indigo-500 ring-1 ring-indigo-500 text-indigo-950'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <div className="text-xs font-bold">Semua Fitur Terkunci</div>
                      <div className="text-[11px] opacity-80 mt-0.5">
                        Membuka seluruh fitur aplikasi yang dikunci sekaligus
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setTargetMode('selected')}
                      className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                        targetMode === 'selected'
                          ? 'bg-indigo-50 border-indigo-500 ring-1 ring-indigo-500 text-indigo-950'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <div className="text-xs font-bold">Pilih Fitur Tertentu</div>
                      <div className="text-[11px] opacity-80 mt-0.5">
                        Hanya membuka fitur-fitur spesifik yang dicentang di bawah
                      </div>
                    </button>
                  </div>

                  {targetMode === 'selected' && (
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                      {LOCKABLE_FEATURES.map((feat) => {
                        const checked = selectedFeatureKeys.includes(feat.key);
                        const lockedNow = Boolean(controls?.lockedFeatures?.[feat.key]);
                        return (
                          <label
                            key={feat.key}
                            className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border text-xs cursor-pointer transition-colors ${
                              checked
                                ? 'bg-indigo-600 text-white border-indigo-600 font-semibold'
                                : 'bg-white text-slate-700 border-slate-200 hover:border-indigo-300'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                handleToggleSelectedFeatureForVoucher(feat.key)
                              }
                              className="sr-only"
                            />
                            <span className="w-4 h-4 rounded border flex items-center justify-center shrink-0 border-current/40">
                              {checked && <Check className="w-3 h-3" />}
                            </span>
                            <span className="truncate flex-1">{feat.label}</span>
                            {lockedNow && (
                              <Lock
                                className={`w-3 h-3 shrink-0 ${
                                  checked ? 'text-amber-300' : 'text-rose-500'
                                }`}
                              />
                            )}
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Duration Picker */}
                <div className="space-y-2">
                  <label className="block text-xs font-bold text-slate-700">
                    2. Pilih Jangka Masa Aktif Voucher
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {DURATION_UNITS.map((unit) => {
                      const active = durationUnit === unit.id;
                      return (
                        <button
                          key={unit.id}
                          type="button"
                          onClick={() => {
                            setDurationUnit(unit.id);
                            if (unit.presets.length > 0) {
                              setDurationValue(unit.presets[0]);
                            }
                          }}
                          className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                            active
                              ? unit.id === 'permanen'
                                ? 'bg-amber-500 text-slate-950 border-amber-600 font-bold shadow-xs'
                                : 'bg-slate-900 text-white border-slate-900 font-bold shadow-xs'
                              : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1 text-xs font-bold">
                            <span>{unit.label}</span>
                            {unit.id === 'permanen' ? (
                              <InfinityIcon className="w-3.5 h-3.5" />
                            ) : (
                              <Clock className="w-3 h-3 opacity-70" />
                            )}
                          </div>
                          <div className="text-[10px] opacity-80 mt-0.5 truncate">
                            {unit.hint}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {durationUnit !== 'permanen' ? (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <span className="text-xs font-semibold text-slate-700">
                        Durasi:
                      </span>
                      <input
                        type="number"
                        min={1}
                        max={3650}
                        value={durationValue}
                        onChange={(e) =>
                          setDurationValue(Math.max(1, Number(e.target.value) || 1))
                        }
                        className="w-24 min-h-[38px] px-3 py-1.5 text-sm font-mono font-bold border border-slate-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                      />
                      <span className="text-xs font-bold text-slate-800 mr-2">
                        {activeUnitMeta.label}
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {activeUnitMeta.presets.map((val) => (
                          <button
                            key={val}
                            type="button"
                            onClick={() => setDurationValue(val)}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-bold border cursor-pointer ${
                              durationValue === val
                                ? 'bg-indigo-600 text-white border-indigo-600'
                                : 'bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200'
                            }`}
                          >
                            {val} {durationUnit}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 font-medium flex items-center gap-2">
                      <InfinityIcon className="w-4 h-4 text-amber-700 shrink-0" />
                      <span>
                        Voucher ini bersifat <strong>Permanen (Aktif Selamanya)</strong>{' '}
                        dan tidak pernah kedaluwarsa setelah diaktifkan.
                      </span>
                    </div>
                  )}
                </div>

                {/* Label & Quantity */}
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 pt-1">
                  <div className="sm:col-span-7">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Catatan / Nama Penerima (Opsional)
                    </label>
                    <input
                      type="text"
                      value={voucherLabel}
                      onChange={(e) => setVoucherLabel(e.target.value)}
                      placeholder="Misal: Klien Cabang Timur / Paket Bulanan"
                      maxLength={80}
                      className="w-full min-h-[40px] px-3 py-2 text-xs border border-slate-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Jumlah Kode
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      value={voucherCount}
                      onChange={(e) =>
                        setVoucherCount(
                          Math.max(1, Math.min(20, Number(e.target.value) || 1))
                        )
                      }
                      className="w-full min-h-[40px] px-3 py-2 text-xs font-mono font-bold border border-slate-300 rounded-xl bg-white"
                    />
                  </div>
                  <div className="sm:col-span-3 flex items-end">
                    <button
                      type="submit"
                      disabled={creatingVoucher}
                      className="w-full min-h-[40px] px-4 py-2 rounded-xl bg-indigo-700 hover:bg-indigo-800 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer shadow-xs"
                    >
                      <Plus className="w-4 h-4" />
                      <span>
                        {creatingVoucher ? 'Membuat...' : 'Generate Voucher'}
                      </span>
                    </button>
                  </div>
                </div>

                {lastCreatedVouchers.length > 0 && (
                  <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 space-y-2">
                    <div className="text-xs font-bold text-emerald-950">
                      Kode Voucher Baru Berhasil Dibuat:
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {lastCreatedVouchers.map((v) => (
                        <button
                          key={v.id}
                          type="button"
                          onClick={() => void handleCopyText(v.code, v)}
                          className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-white border border-emerald-300 text-xs font-mono font-extrabold text-slate-900 hover:bg-emerald-100 cursor-pointer"
                        >
                          <span>{v.code}</span>
                          {copiedCode === v.code ? (
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="w-3.5 h-3.5 text-slate-500" />
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </form>

              {/* Voucher Ledger */}
              <div className="rounded-2xl bg-white border border-slate-200 overflow-hidden">
                <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-slate-50">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {[
                      { id: 'all' as const, label: 'Semua' },
                      { id: 'active' as const, label: 'Siap Pakai' },
                      { id: 'used' as const, label: 'Sudah Terpakai' },
                      { id: 'revoked' as const, label: 'Dibatalkan' },
                    ].map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setVoucherFilter(tab.id)}
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                          voucherFilter === tab.id
                            ? 'bg-slate-900 text-white'
                            : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>

                  <div className="relative w-full sm:w-56">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={voucherSearch}
                      onChange={(e) => setVoucherSearch(e.target.value)}
                      placeholder="Cari kode atau label..."
                      className="w-full min-h-[36px] pl-8 pr-3 py-1 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                    />
                  </div>
                </div>

                {filteredVouchers.length === 0 ? (
                  <div className="py-10 text-center text-xs text-slate-500">
                    Belum ada voucher pada kategori ini.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {filteredVouchers.map((v) => {
                      const durationText = formatVoucherDurationLabel(
                        v.durationUnit,
                        v.durationValue
                      );
                      const targetSummary =
                        v.targetMode === 'all' || v.featureKeys.length === 0
                          ? 'Semua Fitur Terkunci'
                          : v.featureKeys
                              .map(
                                (k) =>
                                  LOCKABLE_FEATURES.find((f) => f.key === k)?.label || k
                              )
                              .join(', ');
                      return (
                        <div
                          key={v.id}
                          className="p-3.5 sm:px-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-xs sm:text-sm font-extrabold text-slate-900 tracking-wide">
                                {v.code}
                              </span>
                              <span className="px-2 py-0.5 rounded bg-indigo-50 border border-indigo-200 text-indigo-900 text-[10.5px] font-bold">
                                {durationText}
                              </span>
                              {v.status === 'active' && (
                                <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-900 text-[10.5px] font-bold">
                                  Siap Pakai (1x)
                                </span>
                              )}
                              {v.status === 'used' && (
                                <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-800 text-[10.5px] font-bold">
                                  Sudah Terpakai · Hangus
                                </span>
                              )}
                              {v.status === 'revoked' && (
                                <span className="px-2 py-0.5 rounded bg-slate-200 text-slate-700 text-[10.5px] font-bold">
                                  Dibatalkan
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-600">
                              <span className="font-semibold text-slate-800">
                                Target:
                              </span>{' '}
                              {targetSummary}
                              {v.label ? ` · ${v.label}` : ''}
                            </div>
                            <div className="text-[10.5px] text-slate-400 font-mono">
                              Dibuat:{' '}
                              {new Date(v.createdAt).toLocaleString('id-ID')}
                              {v.usedAt
                                ? ` · Dipakai: ${new Date(v.usedAt).toLocaleString('id-ID')}`
                                : ''}
                              {v.unlockedUntil
                                ? v.unlockedUntil === 'permanen'
                                  ? ' · Berlaku: Selamanya'
                                  : ` · Aktif s/d ${new Date(v.unlockedUntil).toLocaleString('id-ID')}`
                                : ''}
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => void handleCopyText(v.code, v)}
                              className="min-h-[34px] px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              {copiedCode === v.code ? (
                                <Check className="w-3.5 h-3.5 text-emerald-600" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                              <span>Salin</span>
                            </button>

                            {v.status === 'active' && (
                              <button
                                type="button"
                                disabled={revokingId === v.id}
                                onClick={() => void handleRevokeVoucher(v.id)}
                                className="min-h-[34px] px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                              >
                                <Ban className="w-3.5 h-3.5" />
                                <span>Batalkan</span>
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <form onSubmit={handleSaveDeveloperContacts} className="space-y-4">
              <div className="rounded-2xl bg-white border border-amber-200 p-4 sm:p-5 space-y-4 shadow-xs">
                <div className="flex items-start gap-3 pb-3 border-b border-slate-100">
                  <div className="w-9 h-9 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
                    <Mail className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="font-display text-sm font-bold text-slate-900">
                      Pengaturan Kontak Resmi Develover (Khusus Superuser)
                    </h3>
                    <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                      Email dan Nomor WhatsApp yang Anda atur di sini ditampilkan otomatis pada{' '}
                      <strong>Pop-up Peringatan Masa Aktif</strong> dan{' '}
                      <strong>Layar Fitur Terkunci</strong> agar pengguna dapat langsung menghubungi Develover untuk meminta Kode Aktivasi.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="vault-dev-email"
                      className="block text-xs font-bold text-slate-700 mb-1.5"
                    >
                      Email Develover
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        id="vault-dev-email"
                        type="email"
                        maxLength={120}
                        value={contactEmail}
                        onChange={(e) => setContactEmail(e.target.value)}
                        placeholder="develover@perusahaan.com"
                        className="w-full min-h-[42px] pl-9 pr-3 py-2 text-xs sm:text-sm border border-slate-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-amber-500/25 focus:border-amber-500"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="vault-dev-wa"
                      className="block text-xs font-bold text-slate-700 mb-1.5"
                    >
                      No. WhatsApp Develover
                    </label>
                    <div className="relative">
                      <MessageCircle className="w-4 h-4 text-emerald-600 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        id="vault-dev-wa"
                        type="tel"
                        maxLength={40}
                        value={contactWhatsApp}
                        onChange={(e) => setContactWhatsApp(e.target.value)}
                        placeholder="081234567890 atau +6281234567890"
                        className="w-full min-h-[42px] pl-9 pr-3 py-2 text-xs sm:text-sm font-mono border border-slate-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-500"
                      />
                    </div>
                    {buildWhatsAppChatUrl(contactWhatsApp) && (
                      <div className="mt-1 text-[11px] text-emerald-700 font-mono">
                        Tautan chat otomatis: {buildWhatsAppChatUrl(contactWhatsApp)}
                      </div>
                    )}
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="vault-dev-note"
                    className="block text-xs font-bold text-slate-700 mb-1.5"
                  >
                    Catatan Tambahan / Jam Layanan (Opsional)
                  </label>
                  <input
                    id="vault-dev-note"
                    type="text"
                    maxLength={140}
                    value={contactNote}
                    onChange={(e) => setContactNote(e.target.value)}
                    placeholder="Contoh: Develover Denuda · Respon aktif pukul 08:00 - 21:00 WIB"
                    className="w-full min-h-[42px] px-3.5 py-2 text-xs sm:text-sm border border-slate-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-amber-500/25 focus:border-amber-500"
                  />
                </div>

                {/* Live Contact Preview */}
                <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 space-y-2">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-amber-900">
                    Pratinjau di Pop-up &amp; Layar Terkunci
                  </div>
                  <div className="text-xs font-semibold text-slate-900">
                    Hubungi Develover untuk mendapatkan Kode Aktivasi.
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {contactWhatsApp.trim() ? (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-xs font-semibold">
                        <MessageCircle className="w-3.5 h-3.5" />
                        <span>WhatsApp: {contactWhatsApp.trim()}</span>
                      </span>
                    ) : null}
                    {contactEmail.trim() ? (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-600 text-white text-xs font-semibold">
                        <Mail className="w-3.5 h-3.5" />
                        <span>Email: {contactEmail.trim()}</span>
                      </span>
                    ) : null}
                    {!contactWhatsApp.trim() && !contactEmail.trim() && (
                      <span className="text-[11px] text-amber-800 italic">
                        Belum ada Email atau No. WhatsApp yang diisi.
                      </span>
                    )}
                  </div>
                  {contactNote.trim() && (
                    <div className="text-[11px] text-slate-700">{contactNote.trim()}</div>
                  )}
                </div>

                <div className="flex justify-end pt-2 border-t border-slate-100">
                  <button
                    type="submit"
                    disabled={savingContacts}
                    className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer shadow-xs"
                  >
                    <Save className="w-4 h-4" />
                    <span>
                      {savingContacts ? 'Menyimpan...' : 'Simpan Kontak Develover'}
                    </span>
                  </button>
                </div>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
