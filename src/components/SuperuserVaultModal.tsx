import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivationDiscountType,
  ActivationPricingPlan,
  ActivationPromo,
  ActivationPurchaseOrder,
  buildWhatsAppChatUrl,
  computePlanPriceBreakdown,
  FeatureUnlockGrant,
  FeatureVoucher,
  formatIdrCurrency,
  formatRemainingUnlockTime,
  formatVoucherDurationLabel,
  getActiveUnlockGrantForFeature,
  getAppActiveStatusSummary,
  isUnlockGrantActive,
  LOCKABLE_FEATURES,
  LockableFeatureKey,
  normalizeDeveloperContactConfig,
  SuperuserFeatureControlSnapshot,
  VoucherDurationUnit,
} from '../types';
import {
  cancelSuperuserActivationOrder,
  createSuperuserVouchers,
  deleteSuperuserPricingPlan,
  deleteSuperuserPromo,
  fetchSuperuserFeatureControls,
  issueVoucherForSuperuserOrder,
  revokeSuperuserVoucher,
  terminateSuperuserActiveUnlock,
  updateSuperuserDeveloperContacts,
  updateSuperuserFeatureLocks,
  upsertSuperuserPricingPlan,
  upsertSuperuserPromo,
} from '../services/featureLockService';
import { subscribeRealtimeScopes } from '../services/realtimeService';
import {
  AlertTriangle,
  BadgePercent,
  Ban,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  Flame,
  Infinity as InfinityIcon,
  KeyRound,
  Lock,
  LockOpen,
  Mail,
  MessageCircle,
  Package,
  Plus,
  PowerOff,
  Save,
  Search,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Tag,
  Ticket,
  Trash2,
  X,
} from 'lucide-react';

interface SuperuserVaultModalProps {
  open: boolean;
  onClose: () => void;
  adminToken?: string | null;
  onAccessChanged?: () => void;
}

type VaultTabId = 'locks' | 'vouchers' | 'pricing' | 'orders' | 'contacts';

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

const PAYMENT_METHOD_LABEL: Record<string, string> = {
  transfer_bank: 'Transfer Bank',
  qris: 'QRIS',
  ewallet: 'E-Wallet',
  cash: 'Tunai / Cash',
};

export const SuperuserVaultModal: React.FC<SuperuserVaultModalProps> = ({
  open,
  onClose,
  adminToken,
  onAccessChanged,
}) => {
  const [activeTab, setActiveTab] = useState<VaultTabId>('locks');
  const [controls, setControls] = useState<SuperuserFeatureControlSnapshot | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [savingLocks, setSavingLocks] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  // Developer contact editor state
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

  // Running grant termination & voucher ledger state
  const [voucherFilter, setVoucherFilter] = useState<'all' | 'active' | 'used' | 'revoked'>('all');
  const [voucherSearch, setVoucherSearch] = useState<string>('');
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [terminatingKey, setTerminatingKey] = useState<string | null>(null);
  const [confirmKillAllOpen, setConfirmKillAllOpen] = useState<boolean>(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [serverTimeOffsetMs, setServerTimeOffsetMs] = useState<number>(0);

  // Pricing plan editor state
  const [editingPlanId, setEditingPlanId] = useState<string | null>(null);
  const [planName, setPlanName] = useState<string>('');
  const [planBadge, setPlanBadge] = useState<string>('');
  const [planDescription, setPlanDescription] = useState<string>('');
  const [planTargetMode, setPlanTargetMode] = useState<'all' | 'selected'>('all');
  const [planFeatureKeys, setPlanFeatureKeys] = useState<LockableFeatureKey[]>([]);
  const [planDurationUnit, setPlanDurationUnit] = useState<VoucherDurationUnit>('bulan');
  const [planDurationValue, setPlanDurationValue] = useState<number>(1);
  const [planBasePrice, setPlanBasePrice] = useState<number>(150000);
  const [planDiscountType, setPlanDiscountType] = useState<ActivationDiscountType>('none');
  const [planDiscountValue, setPlanDiscountValue] = useState<number>(0);
  const [planActive, setPlanActive] = useState<boolean>(true);
  const [planSortOrder, setPlanSortOrder] = useState<number>(1);
  const [savingPlan, setSavingPlan] = useState<boolean>(false);

  // Promo editor state
  const [editingPromoId, setEditingPromoId] = useState<string | null>(null);
  const [promoCode, setPromoCode] = useState<string>('');
  const [promoTitle, setPromoTitle] = useState<string>('');
  const [promoDescription, setPromoDescription] = useState<string>('');
  const [promoDiscountType, setPromoDiscountType] = useState<'percent' | 'nominal'>('percent');
  const [promoDiscountValue, setPromoDiscountValue] = useState<number>(20);
  const [promoMinPurchase, setPromoMinPurchase] = useState<number>(0);
  const [promoMaxDiscount, setPromoMaxDiscount] = useState<number>(0);
  const [promoUsageLimit, setPromoUsageLimit] = useState<number>(0);
  const [promoValidFrom, setPromoValidFrom] = useState<string>('');
  const [promoValidUntil, setPromoValidUntil] = useState<string>('');
  const [promoApplicablePlanIds, setPromoApplicablePlanIds] = useState<string[]>([]);
  const [promoActive, setPromoActive] = useState<boolean>(true);
  const [promoIsPublic, setPromoIsPublic] = useState<boolean>(true);
  const [savingPromo, setSavingPromo] = useState<boolean>(false);

  // Purchase orders state
  const [orderFilter, setOrderFilter] = useState<'all' | 'pending' | 'issued' | 'cancelled'>('all');
  const [processingOrderId, setProcessingOrderId] = useState<string | null>(null);

  const loadControls = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!options?.silent) {
        setLoading(true);
        setErrorMsg(null);
      }
      try {
        const data = await fetchSuperuserFeatureControls(adminToken);
        setControls(data);
        const serverMs = Date.parse(data.serverNow);
        if (Number.isFinite(serverMs)) {
          setServerTimeOffsetMs(Math.round(serverMs - Date.now()));
        }
        if (!options?.silent) {
          const normContact = normalizeDeveloperContactConfig(data.developerContact);
          setContactEmail(normContact.email);
          setContactWhatsApp(normContact.whatsapp);
          setContactNote(normContact.note);
        }
        setNowMs(Date.now());
      } catch (err) {
        if (!options?.silent) {
          setErrorMsg(
            err instanceof Error
              ? err.message
              : 'Gagal memuat konfigurasi penguncian fitur Superuser.'
          );
        }
      } finally {
        if (!options?.silent) {
          setLoading(false);
        }
      }
    },
    [adminToken]
  );

  useEffect(() => {
    if (open) {
      void loadControls();
    }
  }, [open, loadControls]);

  useEffect(() => {
    if (!open) return;
    const unsub = subscribeRealtimeScopes(['security'], () => {
      void loadControls({ silent: true });
    });
    const pollTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadControls({ silent: true });
      }
    }, 10_000);
    return () => {
      unsub();
      window.clearInterval(pollTimer);
    };
  }, [open, loadControls]);

  useEffect(() => {
    if (!open) return;
    const t = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [open]);

  const syncedNowMs = nowMs + serverTimeOffsetMs;

  const appActiveSummary = useMemo(
    () => getAppActiveStatusSummary(controls, null, syncedNowMs),
    [controls, syncedNowMs]
  );

  const lockedCount = useMemo(() => {
    if (!controls) return 0;
    return LOCKABLE_FEATURES.filter((f) => controls.lockedFeatures?.[f.key]).length;
  }, [controls]);

  const activeRunningGrants = useMemo<Array<{ key: string; grant: FeatureUnlockGrant }>>(() => {
    if (!controls?.activeUnlocks) return [];
    return Object.entries(controls.activeUnlocks)
      .filter(([, grant]) => isUnlockGrantActive(grant, syncedNowMs))
      .map(([key, grant]) => ({ key, grant }));
  }, [controls, syncedNowMs]);

  const activeVoucherCount = useMemo(
    () => (controls?.vouchers || []).filter((v) => v.status === 'active').length,
    [controls]
  );

  const usedVoucherCount = useMemo(
    () => (controls?.vouchers || []).filter((v) => v.status === 'used').length,
    [controls]
  );

  const pricingPlans = useMemo(
    () => [...(controls?.pricingPlans || [])].sort((a, b) => a.sortOrder - b.sortOrder),
    [controls]
  );

  const promos = useMemo(() => controls?.promos || [], [controls]);

  const purchaseOrders = useMemo(() => controls?.purchaseOrders || [], [controls]);

  const pendingOrderCount = useMemo(
    () => purchaseOrders.filter((o) => o.status === 'pending').length,
    [purchaseOrders]
  );

  const filteredOrders = useMemo(() => {
    if (orderFilter === 'all') return purchaseOrders;
    return purchaseOrders.filter((o) => o.status === orderFilter);
  }, [purchaseOrders, orderFilter]);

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
        v.revokedReason || '',
        formatVoucherDurationLabel(v.durationUnit, v.durationValue),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [controls, voucherFilter, voucherSearch]);

  const planNetPreview = useMemo(
    () =>
      computePlanPriceBreakdown({
        basePrice: planBasePrice,
        packageDiscountType: planDiscountType,
        packageDiscountValue: planDiscountValue,
      }),
    [planBasePrice, planDiscountType, planDiscountValue]
  );

  if (!open) return null;

  const resetPlanForm = () => {
    setEditingPlanId(null);
    setPlanName('');
    setPlanBadge('');
    setPlanDescription('');
    setPlanTargetMode('all');
    setPlanFeatureKeys([]);
    setPlanDurationUnit('bulan');
    setPlanDurationValue(1);
    setPlanBasePrice(150000);
    setPlanDiscountType('none');
    setPlanDiscountValue(0);
    setPlanActive(true);
    setPlanSortOrder(pricingPlans.length + 1);
  };

  const resetPromoForm = () => {
    setEditingPromoId(null);
    setPromoCode('');
    setPromoTitle('');
    setPromoDescription('');
    setPromoDiscountType('percent');
    setPromoDiscountValue(20);
    setPromoMinPurchase(0);
    setPromoMaxDiscount(0);
    setPromoUsageLimit(0);
    setPromoValidFrom('');
    setPromoValidUntil('');
    setPromoApplicablePlanIds([]);
    setPromoActive(true);
    setPromoIsPublic(true);
  };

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
      setErrorMsg(
        'Pilih minimal satu fitur target untuk voucher ini, atau pilih Semua Fitur Terkunci.'
      );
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
        prev ? { ...prev, vouchers: res.vouchers, serverNow: res.serverNow } : prev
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

  const handleRevokeVoucher = async (voucher: FeatureVoucher) => {
    if (revokingId) return;
    setRevokingId(voucher.id);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await revokeSuperuserVoucher(voucher.id, adminToken);
      setControls((prev) =>
        prev
          ? {
              ...prev,
              vouchers: res.vouchers,
              activeUnlocks: res.activeUnlocks ?? prev.activeUnlocks,
              serverNow: res.serverNow,
            }
          : prev
      );
      setNoticeMsg(
        voucher.status === 'used'
          ? `Kode ${res.voucher.code} dimatikan — kode & seluruh sisa masa aktifnya (termasuk permanen) resmi hangus. Pengguna harus membeli kode aktivasi baru.`
          : `Voucher ${res.voucher.code} dibatalkan dan tidak bisa dipakai.`
      );
      onAccessChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mematikan/membatalkan voucher.');
    } finally {
      setRevokingId(null);
    }
  };

  const handleTerminateRunningGrant = async (opts: {
    featureKey?: string;
    voucherCode?: string;
    allRunning?: boolean;
  }) => {
    if (terminatingKey) return;
    const busyId = opts.allRunning ? '__ALL__' : opts.featureKey || opts.voucherCode || '__ONE__';
    setTerminatingKey(busyId);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await terminateSuperuserActiveUnlock(opts, adminToken);
      setControls((prev) =>
        prev
          ? {
              ...prev,
              activeUnlocks: res.activeUnlocks,
              vouchers: res.vouchers,
              serverNow: res.serverNow,
            }
          : prev
      );
      setConfirmKillAllOpen(false);
      setNoticeMsg(
        opts.allRunning
          ? `Semua masa aktif berjalan (${res.terminatedCount} slot, termasuk permanen) dimatikan & dihanguskan! Pengguna harus membeli kode aktivasi baru.`
          : `Aktivasi berjalan (${opts.voucherCode || opts.featureKey}) berhasil dimatikan — kode & sisa masa aktif langsung hangus!`
      );
      onAccessChanged?.();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal mematikan kode aktivasi yang berjalan.'
      );
    } finally {
      setTerminatingKey(null);
    }
  };

  const handleSavePricingPlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingPlan) return;
    if (!planName.trim()) {
      setErrorMsg('Nama paket / tarif kode aktivasi wajib diisi.');
      return;
    }
    if (planTargetMode === 'selected' && planFeatureKeys.length === 0) {
      setErrorMsg('Pilih minimal 1 fitur target atau pilih Semua Fitur Terkunci.');
      return;
    }
    setSavingPlan(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await upsertSuperuserPricingPlan(
        {
          ...(editingPlanId ? { id: editingPlanId } : {}),
          name: planName.trim(),
          badge: planBadge.trim(),
          description: planDescription.trim(),
          targetMode: planTargetMode,
          featureKeys: planTargetMode === 'selected' ? planFeatureKeys : [],
          durationUnit: planDurationUnit,
          durationValue: planDurationUnit === 'permanen' ? 0 : Math.max(1, planDurationValue),
          basePrice: Math.max(0, Math.round(planBasePrice)),
          packageDiscountType: planDiscountType,
          packageDiscountValue: planDiscountType === 'none' ? 0 : Math.max(0, planDiscountValue),
          active: planActive,
          sortOrder: Math.max(1, Math.round(planSortOrder)),
        },
        adminToken
      );
      setControls((prev) =>
        prev
          ? { ...prev, pricingPlans: res.pricingPlans, serverNow: res.serverNow }
          : prev
      );
      setNoticeMsg(
        `Paket harga "${res.plan.name}" berhasil ${editingPlanId ? 'diperbarui' : 'ditambahkan'}.`
      );
      resetPlanForm();
      onAccessChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan harga paket aktivasi.');
    } finally {
      setSavingPlan(false);
    }
  };

  const handleEditPlan = (plan: ActivationPricingPlan) => {
    setEditingPlanId(plan.id);
    setPlanName(plan.name);
    setPlanBadge(plan.badge);
    setPlanDescription(plan.description);
    setPlanTargetMode(plan.targetMode);
    setPlanFeatureKeys(plan.featureKeys);
    setPlanDurationUnit(plan.durationUnit);
    setPlanDurationValue(plan.durationValue || 1);
    setPlanBasePrice(plan.basePrice);
    setPlanDiscountType(plan.packageDiscountType);
    setPlanDiscountValue(plan.packageDiscountValue);
    setPlanActive(plan.active);
    setPlanSortOrder(plan.sortOrder);
  };

  const handleTogglePlanActive = async (plan: ActivationPricingPlan) => {
    if (savingPlan) return;
    setSavingPlan(true);
    setErrorMsg(null);
    try {
      const res = await upsertSuperuserPricingPlan(
        { ...plan, active: !plan.active },
        adminToken
      );
      setControls((prev) =>
        prev ? { ...prev, pricingPlans: res.pricingPlans, serverNow: res.serverNow } : prev
      );
      setNoticeMsg(
        `Paket "${plan.name}" ${!plan.active ? 'ditampilkan ke pembeli' : 'disembunyikan'}.`
      );
      onAccessChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mengubah status paket.');
    } finally {
      setSavingPlan(false);
    }
  };

  const handleDeletePlan = async (plan: ActivationPricingPlan) => {
    if (savingPlan) return;
    setSavingPlan(true);
    setErrorMsg(null);
    try {
      const res = await deleteSuperuserPricingPlan(plan.id, adminToken);
      setControls((prev) =>
        prev ? { ...prev, pricingPlans: res.pricingPlans, serverNow: res.serverNow } : prev
      );
      if (editingPlanId === plan.id) resetPlanForm();
      setNoticeMsg(`Paket "${plan.name}" dihapus.`);
      onAccessChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghapus paket.');
    } finally {
      setSavingPlan(false);
    }
  };

  const handleSavePromo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingPromo) return;
    const cleanCode = promoCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (!cleanCode) {
      setErrorMsg('Kode promo wajib diisi (huruf/angka, contoh: HEMAT20).');
      return;
    }
    setSavingPromo(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await upsertSuperuserPromo(
        {
          ...(editingPromoId ? { id: editingPromoId } : {}),
          code: cleanCode,
          title: promoTitle.trim() || `Promo ${cleanCode}`,
          description: promoDescription.trim(),
          discountType: promoDiscountType,
          discountValue: Math.max(0, promoDiscountValue),
          minPurchase: Math.max(0, promoMinPurchase),
          maxDiscount: promoDiscountType === 'percent' ? Math.max(0, promoMaxDiscount) : 0,
          usageLimit: Math.max(0, promoUsageLimit),
          validFrom: promoValidFrom,
          validUntil: promoValidUntil,
          applicablePlanIds: promoApplicablePlanIds,
          active: promoActive,
          isPublic: promoIsPublic,
        },
        adminToken
      );
      setControls((prev) =>
        prev ? { ...prev, promos: res.promos, serverNow: res.serverNow } : prev
      );
      setNoticeMsg(
        `Promo ${res.promo.code} berhasil ${editingPromoId ? 'diperbarui' : 'ditambahkan'}.`
      );
      resetPromoForm();
      onAccessChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan kode promo.');
    } finally {
      setSavingPromo(false);
    }
  };

  const handleEditPromo = (promo: ActivationPromo) => {
    setEditingPromoId(promo.id);
    setPromoCode(promo.code);
    setPromoTitle(promo.title);
    setPromoDescription(promo.description);
    setPromoDiscountType(promo.discountType);
    setPromoDiscountValue(promo.discountValue);
    setPromoMinPurchase(promo.minPurchase);
    setPromoMaxDiscount(promo.maxDiscount);
    setPromoUsageLimit(promo.usageLimit);
    setPromoValidFrom(promo.validFrom);
    setPromoValidUntil(promo.validUntil);
    setPromoApplicablePlanIds(promo.applicablePlanIds);
    setPromoActive(promo.active);
    setPromoIsPublic(promo.isPublic);
  };

  const handleTogglePromoActive = async (promo: ActivationPromo) => {
    if (savingPromo) return;
    setSavingPromo(true);
    setErrorMsg(null);
    try {
      const res = await upsertSuperuserPromo(
        { ...promo, active: !promo.active },
        adminToken
      );
      setControls((prev) =>
        prev ? { ...prev, promos: res.promos, serverNow: res.serverNow } : prev
      );
      setNoticeMsg(`Promo ${promo.code} ${!promo.active ? 'diaktifkan' : 'dinonaktifkan'}.`);
      onAccessChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mengubah status promo.');
    } finally {
      setSavingPromo(false);
    }
  };

  const handleDeletePromo = async (promo: ActivationPromo) => {
    if (savingPromo) return;
    setSavingPromo(true);
    setErrorMsg(null);
    try {
      const res = await deleteSuperuserPromo(promo.id, adminToken);
      setControls((prev) =>
        prev ? { ...prev, promos: res.promos, serverNow: res.serverNow } : prev
      );
      if (editingPromoId === promo.id) resetPromoForm();
      setNoticeMsg(`Promo ${promo.code} dihapus.`);
      onAccessChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghapus promo.');
    } finally {
      setSavingPromo(false);
    }
  };

  const handleIssueVoucherForOrder = async (order: ActivationPurchaseOrder) => {
    if (processingOrderId) return;
    setProcessingOrderId(order.id);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await issueVoucherForSuperuserOrder(order.id, adminToken);
      setControls((prev) =>
        prev
          ? {
              ...prev,
              purchaseOrders: res.purchaseOrders,
              vouchers: res.vouchers,
              serverNow: res.serverNow,
            }
          : prev
      );
      setNoticeMsg(
        `Voucher ${res.voucher.code} berhasil diterbitkan untuk pesanan ${order.orderCode} (${order.buyerName}).`
      );
      onAccessChanged?.();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal menerbitkan voucher untuk pesanan.'
      );
    } finally {
      setProcessingOrderId(null);
    }
  };

  const handleCancelOrder = async (order: ActivationPurchaseOrder) => {
    if (processingOrderId) return;
    setProcessingOrderId(order.id);
    setErrorMsg(null);
    try {
      const res = await cancelSuperuserActivationOrder(
        order.id,
        'Dibatalkan oleh Superuser',
        adminToken
      );
      setControls((prev) =>
        prev
          ? {
              ...prev,
              purchaseOrders: res.purchaseOrders,
              promos: res.promos,
              serverNow: res.serverNow,
            }
          : prev
      );
      setNoticeMsg(`Pesanan ${order.orderCode} dibatalkan.`);
      onAccessChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membatalkan pesanan.');
    } finally {
      setProcessingOrderId(null);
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
        'Kontak Develover (Email & No. WhatsApp) berhasil disimpan dan langsung tampil di pop-up peringatan, layar terkunci, maupun formulir pembelian.'
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan kontak Develover.');
    } finally {
      setSavingContacts(false);
    }
  };

  const handleCopyText = async (code: string, voucher?: FeatureVoucher) => {
    const durationText = voucher
      ? formatVoucherDurationLabel(voucher.durationUnit, voucher.durationValue)
      : '';
    const textToCopy = voucher ? `${code} (${durationText})` : code;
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
        className="w-full sm:max-w-5xl max-h-[94dvh] rounded-t-3xl sm:rounded-2xl bg-slate-50 border border-slate-300 shadow-2xl flex flex-col overflow-hidden pb-safe"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sm:hidden pt-2.5 pb-1 flex justify-center bg-[#090F1D]">
          <div className="w-10 h-1 bg-slate-700 rounded-full" />
        </div>

        {/* Vault Header */}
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
                Kunci Fitur, Voucher, Harga Paket, Diskon &amp; Pesanan Aktivasi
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

        {/* Navigation Tabs & Quick Stats */}
        <div className="bg-white border-b border-slate-200 px-4 sm:px-6 py-3 space-y-2.5 shrink-0">
          <div className="flex flex-wrap gap-1.5 p-1 rounded-xl bg-slate-100 border border-slate-200">
            <button
              type="button"
              onClick={() => setActiveTab('locks')}
              className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer ${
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
              className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                activeTab === 'vouchers'
                  ? 'bg-indigo-700 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Ticket className="w-3.5 h-3.5" />
              <span>
                Voucher &amp; Aktif ({activeRunningGrants.length} Jalan · {activeVoucherCount} Siap)
              </span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('pricing')}
              className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                activeTab === 'pricing'
                  ? 'bg-emerald-700 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Tag className="w-3.5 h-3.5" />
              <span>Harga Paket &amp; Promo ({pricingPlans.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('orders')}
              className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                activeTab === 'orders'
                  ? 'bg-blue-700 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ShoppingBag className="w-3.5 h-3.5" />
              <span>Pesanan ({pendingOrderCount} Menunggu)</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('contacts')}
              className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer ${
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
              <span>{lockedCount} Fitur Terkunci</span>
            </span>
            <span className="text-slate-300">·</span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-500" />
              <span>{activeRunningGrants.length} Aktivasi Berjalan</span>
            </span>
            <span className="text-slate-300">·</span>
            <span>{usedVoucherCount} Voucher Terpakai</span>
          </div>
        </div>

        {/* Scrollable Body */}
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
          ) : (
            <>
              {/* TAB 1: LOCKS */}
              {activeTab === 'locks' && (
                <div className="space-y-4">
                  <div className="rounded-2xl bg-white border border-slate-200 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <div className="text-xs text-slate-600 leading-relaxed max-w-xl">
                      <strong className="text-slate-900 block mb-0.5">
                        Kontrol Penguncian Fitur Non-Superuser
                      </strong>
                      Fitur yang dikunci akan tertutup bagi Mode Biasa, Admin Absensi, maupun Admin Keuangan sampai diaktifkan dengan <strong>Kode Aktivasi</strong>. Akun <strong>Superuser</strong> selalu memiliki akses penuh untuk menguji dan mengelola sistem.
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

                  {activeRunningGrants.length > 0 && (
                    <div className="rounded-2xl bg-rose-50 border border-rose-200 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                      <div className="text-xs text-rose-950">
                        <strong className="flex items-center gap-1.5 text-rose-900">
                          <PowerOff className="w-4 h-4" />
                          <span>
                            Ada {activeRunningGrants.length} kode aktivasi yang sedang berjalan saat ini
                          </span>
                        </strong>
                        <p className="text-[11px] text-rose-800 mt-0.5">
                          Anda dapat mematikan &amp; menghanguskan kode yang sedang berjalan (termasuk lisensi Permanen) langsung di tab <strong>Voucher &amp; Aktif</strong>.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveTab('vouchers')}
                        className="min-h-[36px] px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shrink-0 cursor-pointer"
                      >
                        Kelola / Matikan Kode Berjalan
                      </button>
                    </div>
                  )}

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
                              syncedNowMs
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
                                          Aktif via {activeGrant.voucherCode} ·{' '}
                                          {formatRemainingUnlockTime(activeGrant.unlockedUntil, syncedNowMs)}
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
                                  <p className="text-[11px] text-slate-500">{feat.description}</p>
                                </div>

                                <div className="flex flex-wrap items-center gap-2 shrink-0">
                                  {isLocked && activeGrant && (
                                    <button
                                      type="button"
                                      disabled={Boolean(terminatingKey)}
                                      onClick={() =>
                                        void handleTerminateRunningGrant({
                                          voucherCode: activeGrant.voucherCode,
                                          featureKey: activeGrant.featureKey,
                                        })
                                      }
                                      className="min-h-[36px] px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                    >
                                      <PowerOff className="w-3 h-3" />
                                      <span>Matikan Kode</span>
                                    </button>
                                  )}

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
              )}

              {/* TAB 2: VOUCHERS & RUNNING ACTIVATION KILL-SWITCH */}
              {activeTab === 'vouchers' && (
                <div className="space-y-5">
                  {/* Live Running Activations Kill-Switch Panel */}
                  <div className="rounded-2xl bg-white border border-rose-200 overflow-hidden shadow-xs">
                    <div className="p-4 bg-gradient-to-r from-rose-950 via-slate-900 to-rose-950 text-white flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2 text-xs font-bold text-rose-300 uppercase tracking-wider font-mono">
                          <Flame className="w-4 h-4" />
                          <span>Kontrol Aktivasi Sedang Berjalan (Termasuk Permanen)</span>
                        </div>
                        <p className="text-xs text-slate-200 leading-relaxed">
                          Matikan kode aktivasi yang sedang aktif berjalan kapan saja. Jika dimatikan,{' '}
                          <strong className="text-white">
                            kode aktivasi beserta seluruh sisa masa aktifnya langsung hangus (termasuk paket Permanen)
                          </strong>{' '}
                          dan pengguna wajib membeli kode aktivasi baru.
                        </p>
                      </div>

                      {activeRunningGrants.length > 0 && (
                        <div className="shrink-0">
                          {confirmKillAllOpen ? (
                            <div className="flex items-center gap-1.5 bg-rose-900/90 border border-rose-400/50 rounded-xl p-1.5">
                              <button
                                type="button"
                                disabled={terminatingKey === '__ALL__'}
                                onClick={() =>
                                  void handleTerminateRunningGrant({ allRunning: true })
                                }
                                className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                              >
                                {terminatingKey === '__ALL__'
                                  ? 'Mematikan...'
                                  : 'Ya, Hanguskan Semua!'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmKillAllOpen(false)}
                                className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-semibold cursor-pointer"
                              >
                                Batal
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmKillAllOpen(true)}
                              className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
                            >
                              <PowerOff className="w-4 h-4" />
                              <span>Matikan Semua Berjalan</span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    {lockedCount === 0 && (
                      <div className="px-4 py-2.5 bg-amber-50 border-b border-amber-200 text-[11px] text-amber-950 flex flex-wrap items-center justify-between gap-2">
                        <span>
                          <strong>Info:</strong> Saat ini 0 fitur dikunci. Jika ingin fitur langsung terkunci begitu kode dihanguskan, klik <strong>Kunci Semua Fitur</strong>.
                        </span>
                        <button
                          type="button"
                          disabled={savingLocks}
                          onClick={() => void handleBulkLocks(true)}
                          className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold text-[11px] cursor-pointer"
                        >
                          Kunci Semua Fitur Sekarang
                        </button>
                      </div>
                    )}

                    {activeRunningGrants.length === 0 ? (
                      <div className="p-5 text-center text-xs text-slate-500">
                        Tidak ada kode aktivasi yang sedang aktif berjalan saat ini.
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-100">
                        {activeRunningGrants.map(({ key, grant }) => {
                          const scopeLabel =
                            key === 'all'
                              ? 'Semua Fitur Terkunci'
                              : LOCKABLE_FEATURES.find((f) => f.key === key)?.label || key;
                          const isPerm = grant.unlockedUntil === 'permanen';
                          const busy =
                            terminatingKey === key ||
                            terminatingKey === grant.voucherCode ||
                            terminatingKey === '__ALL__';
                          return (
                            <div
                              key={key}
                              className="p-3.5 sm:px-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-rose-50/30"
                            >
                              <div className="space-y-1 min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-mono text-xs sm:text-sm font-extrabold text-slate-900">
                                    {grant.voucherCode}
                                  </span>
                                  <span
                                    className={`px-2 py-0.5 rounded text-[10.5px] font-bold inline-flex items-center gap-1 ${
                                      isPerm
                                        ? 'bg-amber-100 text-amber-950 border border-amber-300'
                                        : 'bg-emerald-100 text-emerald-900'
                                    }`}
                                  >
                                    {isPerm ? (
                                      <InfinityIcon className="w-3 h-3" />
                                    ) : (
                                      <Clock className="w-3 h-3" />
                                    )}
                                    <span>
                                      {formatRemainingUnlockTime(grant.unlockedUntil, syncedNowMs)}
                                    </span>
                                  </span>
                                  <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[10.5px] font-semibold">
                                    Cakupan: {scopeLabel}
                                  </span>
                                </div>
                                <div className="text-[11px] text-slate-500 font-mono">
                                  Durasi Paket: {grant.durationLabel} · Diaktifkan:{' '}
                                  {new Date(grant.redeemedAt).toLocaleString('id-ID')}
                                  {!isPerm
                                    ? ` · Berakhir: ${new Date(grant.unlockedUntil).toLocaleString('id-ID')}`
                                    : ' · Status: Lisensi Permanen'}
                                </div>
                              </div>

                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  void handleTerminateRunningGrant({
                                    featureKey: key,
                                    voucherCode: grant.voucherCode,
                                  })
                                }
                                className="min-h-[36px] px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer shadow-xs"
                              >
                                <PowerOff className="w-3.5 h-3.5" />
                                <span>
                                  {busy ? 'Mematikan...' : 'Matikan & Hanguskan'}
                                </span>
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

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
                        Sekali terpakai langsung hangus &amp; dapat dimatikan kapan saja
                      </span>
                    </div>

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
                            Hanya membuka fitur spesifik yang dicentang di bawah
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
                          <span className="text-xs font-semibold text-slate-700">Durasi:</span>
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
                            Voucher ini bersifat <strong>Permanen (Aktif Selamanya)</strong>, namun tetap dapat dimatikan &amp; dihanguskan oleh Superuser jika diperlukan.
                          </span>
                        </div>
                      )}
                    </div>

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
                          { id: 'revoked' as const, label: 'Hangus / Dimatikan' },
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
                          const isRunningInMemory = activeRunningGrants.some(
                            ({ grant }) =>
                              grant.voucherCode.toUpperCase() === v.code.toUpperCase()
                          );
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
                                    <span
                                      className={`px-2 py-0.5 rounded text-[10.5px] font-bold ${
                                        isRunningInMemory
                                          ? 'bg-blue-100 text-blue-900 border border-blue-200'
                                          : 'bg-amber-100 text-amber-900'
                                      }`}
                                    >
                                      {isRunningInMemory
                                        ? 'Sedang Berjalan'
                                        : 'Sudah Terpakai'}
                                    </span>
                                  )}
                                  {v.status === 'revoked' && (
                                    <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-800 border border-rose-200 text-[10.5px] font-bold">
                                      Dimatikan · Hangus (Beli Baru)
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-slate-600">
                                  <span className="font-semibold text-slate-800">Target:</span>{' '}
                                  {targetSummary}
                                  {v.label ? ` · ${v.label}` : ''}
                                </div>
                                <div className="text-[10.5px] text-slate-400 font-mono">
                                  Dibuat: {new Date(v.createdAt).toLocaleString('id-ID')}
                                  {v.usedAt
                                    ? ` · Dipakai: ${new Date(v.usedAt).toLocaleString('id-ID')}`
                                    : ''}
                                  {v.unlockedUntil && v.status !== 'revoked'
                                    ? v.unlockedUntil === 'permanen'
                                      ? ' · Berlaku: Selamanya'
                                      : ` · Aktif s/d ${new Date(v.unlockedUntil).toLocaleString('id-ID')}`
                                    : ''}
                                  {v.revokedAt
                                    ? ` · Dimatikan: ${new Date(v.revokedAt).toLocaleString('id-ID')}`
                                    : ''}
                                </div>
                                {v.revokedReason && (
                                  <div className="text-[11px] text-rose-700 font-medium">
                                    Alasan: {v.revokedReason}
                                  </div>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center gap-2 shrink-0">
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
                                    onClick={() => void handleRevokeVoucher(v)}
                                    className="min-h-[34px] px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                  >
                                    <Ban className="w-3.5 h-3.5" />
                                    <span>Batalkan</span>
                                  </button>
                                )}

                                {v.status === 'used' && (
                                  <button
                                    type="button"
                                    disabled={revokingId === v.id}
                                    onClick={() => void handleRevokeVoucher(v)}
                                    className="min-h-[34px] px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 shadow-xs"
                                  >
                                    <PowerOff className="w-3.5 h-3.5" />
                                    <span>
                                      {revokingId === v.id
                                        ? 'Mematikan...'
                                        : 'Matikan & Hanguskan'}
                                    </span>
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
              )}

              {/* TAB 3: PRICING PLANS & DISCOUNTS / PROMOS */}
              {activeTab === 'pricing' && (
                <div className="space-y-6">
                  {/* SECTION A: PACKAGE PRICING & ACTIVATION CODE PRICING */}
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                    <form
                      onSubmit={handleSavePricingPlan}
                      className="lg:col-span-5 rounded-2xl bg-white border border-emerald-200 p-4 space-y-3.5 shadow-xs h-fit"
                    >
                      <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
                        <div className="flex items-center gap-2">
                          <Package className="w-4 h-4 text-emerald-700" />
                          <h3 className="font-display text-sm font-bold text-slate-900">
                            {editingPlanId
                              ? 'Edit Harga Paket / Kode'
                              : 'Tambah Harga Paket / Kode'}
                          </h3>
                        </div>
                        {editingPlanId && (
                          <button
                            type="button"
                            onClick={resetPlanForm}
                            className="text-[11px] font-semibold text-slate-500 hover:text-slate-900 cursor-pointer"
                          >
                            Reset Form
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">
                            Nama Paket / Kode *
                          </label>
                          <input
                            type="text"
                            value={planName}
                            onChange={(e) => setPlanName(e.target.value)}
                            placeholder="Misal: Paket Bulanan Pro"
                            maxLength={80}
                            className="w-full min-h-[38px] px-3 py-1.5 text-xs border border-slate-300 rounded-xl bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">
                            Label Badge (Opsional)
                          </label>
                          <input
                            type="text"
                            value={planBadge}
                            onChange={(e) => setPlanBadge(e.target.value)}
                            placeholder="Best Value / Populer"
                            maxLength={32}
                            className="w-full min-h-[38px] px-3 py-1.5 text-xs border border-slate-300 rounded-xl bg-white"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          Deskripsi Singkat
                        </label>
                        <input
                          type="text"
                          value={planDescription}
                          onChange={(e) => setPlanDescription(e.target.value)}
                          placeholder="Penjelasan fitur dan masa aktif paket ini"
                          maxLength={200}
                          className="w-full min-h-[38px] px-3 py-1.5 text-xs border border-slate-300 rounded-xl bg-white"
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">
                            Satuan Durasi
                          </label>
                          <select
                            value={planDurationUnit}
                            onChange={(e) =>
                              setPlanDurationUnit(e.target.value as VoucherDurationUnit)
                            }
                            className="w-full min-h-[38px] px-2.5 py-1.5 text-xs border border-slate-300 rounded-xl bg-white"
                          >
                            {DURATION_UNITS.map((u) => (
                              <option key={u.id} value={u.id}>
                                {u.label}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">
                            Nilai Durasi
                          </label>
                          <input
                            type="number"
                            min={planDurationUnit === 'permanen' ? 0 : 1}
                            max={3650}
                            disabled={planDurationUnit === 'permanen'}
                            value={planDurationUnit === 'permanen' ? 0 : planDurationValue}
                            onChange={(e) =>
                              setPlanDurationValue(Math.max(1, Number(e.target.value) || 1))
                            }
                            className="w-full min-h-[38px] px-3 py-1.5 text-xs font-mono font-bold border border-slate-300 rounded-xl bg-white disabled:bg-slate-100"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          Cakupan Fitur Paket
                        </label>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => setPlanTargetMode('all')}
                            className={`py-2 px-2.5 rounded-xl border text-[11px] font-bold cursor-pointer ${
                              planTargetMode === 'all'
                                ? 'bg-emerald-600 text-white border-emerald-600'
                                : 'bg-slate-50 text-slate-700 border-slate-200'
                            }`}
                          >
                            Semua Fitur Terkunci
                          </button>
                          <button
                            type="button"
                            onClick={() => setPlanTargetMode('selected')}
                            className={`py-2 px-2.5 rounded-xl border text-[11px] font-bold cursor-pointer ${
                              planTargetMode === 'selected'
                                ? 'bg-emerald-600 text-white border-emerald-600'
                                : 'bg-slate-50 text-slate-700 border-slate-200'
                            }`}
                          >
                            Kode Fitur Tertentu
                          </button>
                        </div>
                        {planTargetMode === 'selected' && (
                          <div className="mt-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200 max-h-36 overflow-y-auto grid grid-cols-1 gap-1">
                            {LOCKABLE_FEATURES.map((f) => {
                              const checked = planFeatureKeys.includes(f.key);
                              return (
                                <label
                                  key={f.key}
                                  className="flex items-center gap-2 text-[11px] text-slate-700 cursor-pointer py-0.5"
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() =>
                                      setPlanFeatureKeys((prev) =>
                                        prev.includes(f.key)
                                          ? prev.filter((k) => k !== f.key)
                                          : [...prev, f.key]
                                      )
                                    }
                                  />
                                  <span>{f.label}</span>
                                </label>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">
                            Harga Dasar (Rp)
                          </label>
                          <input
                            type="number"
                            min={0}
                            step={1000}
                            value={planBasePrice}
                            onChange={(e) =>
                              setPlanBasePrice(Math.max(0, Number(e.target.value) || 0))
                            }
                            className="w-full min-h-[38px] px-3 py-1.5 text-xs font-mono font-bold border border-slate-300 rounded-xl bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">
                            Urutan Tampil
                          </label>
                          <input
                            type="number"
                            min={1}
                            max={999}
                            value={planSortOrder}
                            onChange={(e) =>
                              setPlanSortOrder(Math.max(1, Number(e.target.value) || 1))
                            }
                            className="w-full min-h-[38px] px-3 py-1.5 text-xs font-mono font-bold border border-slate-300 rounded-xl bg-white"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">
                            Diskon Bawaan Paket
                          </label>
                          <select
                            value={planDiscountType}
                            onChange={(e) =>
                              setPlanDiscountType(e.target.value as ActivationDiscountType)
                            }
                            className="w-full min-h-[38px] px-2.5 py-1.5 text-xs border border-slate-300 rounded-xl bg-white"
                          >
                            <option value="none">Tanpa Diskon</option>
                            <option value="percent">Persen (%)</option>
                            <option value="nominal">Potongan (Rp)</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">
                            Nilai Diskon
                          </label>
                          <input
                            type="number"
                            min={0}
                            max={planDiscountType === 'percent' ? 100 : planBasePrice}
                            disabled={planDiscountType === 'none'}
                            value={planDiscountType === 'none' ? 0 : planDiscountValue}
                            onChange={(e) =>
                              setPlanDiscountValue(Math.max(0, Number(e.target.value) || 0))
                            }
                            className="w-full min-h-[38px] px-3 py-1.5 text-xs font-mono font-bold border border-slate-300 rounded-xl bg-white disabled:bg-slate-100"
                          />
                        </div>
                      </div>

                      <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-between text-xs">
                        <span className="font-semibold text-emerald-900">
                          Harga Jual Bersih:
                        </span>
                        <span className="font-mono font-extrabold text-emerald-900">
                          {formatIdrCurrency(planNetPreview.priceAfterPlanDiscount)}
                        </span>
                      </div>

                      <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={planActive}
                          onChange={(e) => setPlanActive(e.target.checked)}
                        />
                        <span>Tampilkan paket di halaman Beli Kode Aktivasi</span>
                      </label>

                      <button
                        type="submit"
                        disabled={savingPlan}
                        className="w-full min-h-[40px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Save className="w-4 h-4" />
                        <span>
                          {savingPlan
                            ? 'Menyimpan...'
                            : editingPlanId
                              ? 'Simpan Perubahan Paket'
                              : 'Tambah Paket Harga'}
                        </span>
                      </button>
                    </form>

                    {/* List of Packages */}
                    <div className="lg:col-span-7 rounded-2xl bg-white border border-slate-200 overflow-hidden h-fit">
                      <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                        <span className="text-xs font-bold text-slate-800">
                          Daftar Harga Paket &amp; Kode Aktivasi ({pricingPlans.length})
                        </span>
                        <span className="text-[11px] text-slate-500">
                          Tampil langsung di etalase pembeli
                        </span>
                      </div>

                      {pricingPlans.length === 0 ? (
                        <div className="p-8 text-center text-xs text-slate-500">
                          Belum ada paket harga aktivasi. Tambahkan di formulir sebelah kiri.
                        </div>
                      ) : (
                        <div className="divide-y divide-slate-100">
                          {pricingPlans.map((plan) => {
                            const breakdown = computePlanPriceBreakdown(plan);
                            return (
                              <div
                                key={plan.id}
                                className="p-3.5 sm:px-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                              >
                                <div className="min-w-0 space-y-1">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="text-xs font-extrabold text-slate-900">
                                      #{plan.sortOrder} · {plan.name}
                                    </span>
                                    {plan.badge && (
                                      <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-bold">
                                        {plan.badge}
                                      </span>
                                    )}
                                    <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-800 text-[10px] font-bold">
                                      {formatVoucherDurationLabel(
                                        plan.durationUnit,
                                        plan.durationValue
                                      )}
                                    </span>
                                    {!plan.active && (
                                      <span className="px-2 py-0.5 rounded bg-slate-200 text-slate-700 text-[10px] font-bold">
                                        Disembunyikan
                                      </span>
                                    )}
                                  </div>
                                  {plan.description && (
                                    <div className="text-[11px] text-slate-500">
                                      {plan.description}
                                    </div>
                                  )}
                                  <div className="flex flex-wrap items-center gap-2 text-xs">
                                    {breakdown.packageDiscountAmount > 0 && (
                                      <span className="line-through text-slate-400 font-mono text-[11px]">
                                        {formatIdrCurrency(breakdown.basePrice)}
                                      </span>
                                    )}
                                    <span className="font-mono font-extrabold text-emerald-700">
                                      {formatIdrCurrency(breakdown.priceAfterPlanDiscount)}
                                    </span>
                                    {plan.packageDiscountType !== 'none' &&
                                      plan.packageDiscountValue > 0 && (
                                        <span className="text-[10.5px] font-bold text-rose-600">
                                          Diskon{' '}
                                          {plan.packageDiscountType === 'percent'
                                            ? `${plan.packageDiscountValue}%`
                                            : formatIdrCurrency(plan.packageDiscountValue)}
                                        </span>
                                      )}
                                    <span className="text-[10.5px] text-slate-500">
                                      ·{' '}
                                      {plan.targetMode === 'all'
                                        ? 'Semua Fitur'
                                        : `${plan.featureKeys.length} Fitur`}
                                    </span>
                                  </div>
                                </div>

                                <div className="flex items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => handleEditPlan(plan)}
                                    className="min-h-[32px] px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <Edit3 className="w-3 h-3" />
                                    <span>Edit</span>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={savingPlan}
                                    onClick={() => void handleTogglePlanActive(plan)}
                                    className="min-h-[32px] px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    {plan.active ? (
                                      <>
                                        <EyeOff className="w-3 h-3" />
                                        <span>Sembunyi</span>
                                      </>
                                    ) : (
                                      <>
                                        <Eye className="w-3 h-3" />
                                        <span>Tampil</span>
                                      </>
                                    )}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={savingPlan}
                                    onClick={() => void handleDeletePlan(plan)}
                                    aria-label={`Hapus paket ${plan.name}`}
                                    className="min-h-[32px] px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-semibold inline-flex items-center cursor-pointer"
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
                  </div>

                  {/* SECTION B: PROMO & COUPON MANAGEMENT */}
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-2 border-t border-slate-200">
                    <form
                      onSubmit={handleSavePromo}
                      className="lg:col-span-5 rounded-2xl bg-white border border-amber-200 p-4 space-y-3.5 shadow-xs h-fit"
                    >
                      <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
                        <div className="flex items-center gap-2">
                          <BadgePercent className="w-4 h-4 text-amber-600" />
                          <h3 className="font-display text-sm font-bold text-slate-900">
                            {editingPromoId
                              ? 'Edit Kode Diskon / Promo'
                              : 'Buat Kode Diskon / Promo'}
                          </h3>
                        </div>
                        {editingPromoId && (
                          <button
                            type="button"
                            onClick={resetPromoForm}
                            className="text-[11px] font-semibold text-slate-500 hover:text-slate-900 cursor-pointer"
                          >
                            Reset Form
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">
                            Kode Promo *
                          </label>
                          <input
                            type="text"
                            value={promoCode}
                            onChange={(e) =>
                              setPromoCode(
                                e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '')
                              )
                            }
                            placeholder="HEMAT20"
                            maxLength={32}
                            className="w-full min-h-[38px] px-3 py-1.5 text-xs font-mono font-bold uppercase border border-slate-300 rounded-xl bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">
                            Judul Promo
                          </label>
                          <input
                            type="text"
                            value={promoTitle}
                            onChange={(e) => setPromoTitle(e.target.value)}
                            placeholder="Promo Akhir Bulan 20%"
                            maxLength={80}
                            className="w-full min-h-[38px] px-3 py-1.5 text-xs border border-slate-300 rounded-xl bg-white"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">
                            Jenis Diskon
                          </label>
                          <select
                            value={promoDiscountType}
                            onChange={(e) =>
                              setPromoDiscountType(e.target.value as 'percent' | 'nominal')
                            }
                            className="w-full min-h-[38px] px-2.5 py-1.5 text-xs border border-slate-300 rounded-xl bg-white"
                          >
                            <option value="percent">Persentase (%)</option>
                            <option value="nominal">Potongan Nominal (Rp)</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">
                            Nilai Diskon
                          </label>
                          <input
                            type="number"
                            min={0}
                            max={promoDiscountType === 'percent' ? 100 : 100000000}
                            value={promoDiscountValue}
                            onChange={(e) =>
                              setPromoDiscountValue(Math.max(0, Number(e.target.value) || 0))
                            }
                            className="w-full min-h-[38px] px-3 py-1.5 text-xs font-mono font-bold border border-slate-300 rounded-xl bg-white"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          <label className="block text-[10.5px] font-bold text-slate-700 mb-1">
                            Min. Belanja (Rp)
                          </label>
                          <input
                            type="number"
                            min={0}
                            step={5000}
                            value={promoMinPurchase}
                            onChange={(e) =>
                              setPromoMinPurchase(Math.max(0, Number(e.target.value) || 0))
                            }
                            className="w-full min-h-[36px] px-2.5 py-1 text-xs font-mono border border-slate-300 rounded-xl bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[10.5px] font-bold text-slate-700 mb-1">
                            Maks. Diskon (Rp)
                          </label>
                          <input
                            type="number"
                            min={0}
                            step={5000}
                            disabled={promoDiscountType !== 'percent'}
                            value={promoDiscountType === 'percent' ? promoMaxDiscount : 0}
                            onChange={(e) =>
                              setPromoMaxDiscount(Math.max(0, Number(e.target.value) || 0))
                            }
                            className="w-full min-h-[36px] px-2.5 py-1 text-xs font-mono border border-slate-300 rounded-xl bg-white disabled:bg-slate-100"
                          />
                        </div>
                        <div>
                          <label className="block text-[10.5px] font-bold text-slate-700 mb-1">
                            Kuota (0=Bebas)
                          </label>
                          <input
                            type="number"
                            min={0}
                            value={promoUsageLimit}
                            onChange={(e) =>
                              setPromoUsageLimit(Math.max(0, Number(e.target.value) || 0))
                            }
                            className="w-full min-h-[36px] px-2.5 py-1 text-xs font-mono border border-slate-300 rounded-xl bg-white"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">
                            Berlaku Dari (Opsional)
                          </label>
                          <input
                            type="date"
                            value={promoValidFrom}
                            onChange={(e) => setPromoValidFrom(e.target.value)}
                            className="w-full min-h-[36px] px-2.5 py-1 text-xs border border-slate-300 rounded-xl bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">
                            Sampai Dengan (Opsional)
                          </label>
                          <input
                            type="date"
                            value={promoValidUntil}
                            onChange={(e) => setPromoValidUntil(e.target.value)}
                            className="w-full min-h-[36px] px-2.5 py-1 text-xs border border-slate-300 rounded-xl bg-white"
                          />
                        </div>
                      </div>

                      {pricingPlans.length > 0 && (
                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">
                            Khusus Paket Tertentu (kosongkan = semua paket)
                          </label>
                          <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto p-2 rounded-xl bg-slate-50 border border-slate-200">
                            {pricingPlans.map((pl) => {
                              const picked = promoApplicablePlanIds.includes(pl.id);
                              return (
                                <button
                                  key={pl.id}
                                  type="button"
                                  onClick={() =>
                                    setPromoApplicablePlanIds((prev) =>
                                      prev.includes(pl.id)
                                        ? prev.filter((x) => x !== pl.id)
                                        : [...prev, pl.id]
                                    )
                                  }
                                  className={`px-2 py-1 rounded-lg text-[10.5px] font-semibold border cursor-pointer ${
                                    picked
                                      ? 'bg-amber-500 text-slate-950 border-amber-600'
                                      : 'bg-white text-slate-600 border-slate-200'
                                  }`}
                                >
                                  {pl.name}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      <div className="flex flex-col gap-1.5 text-xs text-slate-700">
                        <label className="flex items-center gap-2 font-semibold cursor-pointer">
                          <input
                            type="checkbox"
                            checked={promoActive}
                            onChange={(e) => setPromoActive(e.target.checked)}
                          />
                          <span>Promo Aktif</span>
                        </label>
                        <label className="flex items-center gap-2 font-semibold cursor-pointer">
                          <input
                            type="checkbox"
                            checked={promoIsPublic}
                            onChange={(e) => setPromoIsPublic(e.target.checked)}
                          />
                          <span>Tampilkan sebagai chip promo publik di jendela beli</span>
                        </label>
                      </div>

                      <button
                        type="submit"
                        disabled={savingPromo}
                        className="w-full min-h-[40px] px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-slate-950 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Save className="w-4 h-4" />
                        <span>
                          {savingPromo
                            ? 'Menyimpan...'
                            : editingPromoId
                              ? 'Simpan Perubahan Promo'
                              : 'Simpan Kode Promo'}
                        </span>
                      </button>
                    </form>

                    {/* List of Promos */}
                    <div className="lg:col-span-7 rounded-2xl bg-white border border-slate-200 overflow-hidden h-fit">
                      <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                        <span className="text-xs font-bold text-slate-800">
                          Daftar Kode Diskon &amp; Promo ({promos.length})
                        </span>
                        <span className="text-[11px] text-slate-500">
                          Otomatis terpotong saat checkout pembeli
                        </span>
                      </div>

                      {promos.length === 0 ? (
                        <div className="p-8 text-center text-xs text-slate-500">
                          Belum ada kode promo diskon. Buat kode promo di formulir sebelah kiri.
                        </div>
                      ) : (
                        <div className="divide-y divide-slate-100">
                          {promos.map((pr) => (
                            <div
                              key={pr.id}
                              className="p-3.5 sm:px-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                            >
                              <div className="min-w-0 space-y-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-mono text-xs font-extrabold px-2 py-0.5 rounded bg-amber-100 text-amber-950 border border-amber-300">
                                    {pr.code}
                                  </span>
                                  <span className="text-xs font-bold text-slate-900">
                                    {pr.title}
                                  </span>
                                  <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-900 text-[10px] font-bold">
                                    {pr.discountType === 'percent'
                                      ? `Diskon ${pr.discountValue}%`
                                      : `Potongan ${formatIdrCurrency(pr.discountValue)}`}
                                  </span>
                                  {!pr.active && (
                                    <span className="px-2 py-0.5 rounded bg-slate-200 text-slate-700 text-[10px] font-bold">
                                      Nonaktif
                                    </span>
                                  )}
                                  {pr.isPublic && pr.active && (
                                    <span className="px-2 py-0.5 rounded bg-sky-100 text-sky-900 text-[10px] font-bold">
                                      Publik
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-slate-500">
                                  Terpakai: {pr.usedCount}
                                  {pr.usageLimit > 0 ? ` / ${pr.usageLimit}` : ' (Tanpa Batas Kuota)'}
                                  {pr.minPurchase > 0
                                    ? ` · Min: ${formatIdrCurrency(pr.minPurchase)}`
                                    : ''}
                                  {pr.validUntil ? ` · s/d ${pr.validUntil}` : ''}
                                </div>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => handleEditPromo(pr)}
                                  className="min-h-[32px] px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Edit3 className="w-3 h-3" />
                                  <span>Edit</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={savingPromo}
                                  onClick={() => void handleTogglePromoActive(pr)}
                                  className="min-h-[32px] px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-semibold cursor-pointer"
                                >
                                  {pr.active ? 'Matikan' : 'Aktifkan'}
                                </button>
                                <button
                                  type="button"
                                  disabled={savingPromo}
                                  onClick={() => void handleDeletePromo(pr)}
                                  aria-label={`Hapus promo ${pr.code}`}
                                  className="min-h-[32px] px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-semibold cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 4: PURCHASE ORDERS */}
              {activeTab === 'orders' && (
                <div className="space-y-4">
                  <div className="rounded-2xl bg-white border border-slate-200 overflow-hidden">
                    <div className="p-4 border-b border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                      <div>
                        <h3 className="font-display text-sm font-bold text-slate-900">
                          Daftar Pesanan Pembelian Kode Aktivasi
                        </h3>
                        <p className="text-[11px] text-slate-500">
                          Terbitkan voucher 1 klik setelah pembayaran dikonfirmasi, lalu kirimkan kodenya ke pembeli.
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {[
                          { id: 'all' as const, label: 'Semua' },
                          { id: 'pending' as const, label: 'Menunggu' },
                          { id: 'issued' as const, label: 'Sudah Terbit' },
                          { id: 'cancelled' as const, label: 'Dibatalkan' },
                        ].map((f) => (
                          <button
                            key={f.id}
                            type="button"
                            onClick={() => setOrderFilter(f.id)}
                            className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                              orderFilter === f.id
                                ? 'bg-slate-900 text-white'
                                : 'bg-white text-slate-600 border border-slate-200'
                            }`}
                          >
                            {f.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {filteredOrders.length === 0 ? (
                      <div className="py-12 text-center text-xs text-slate-500">
                        Belum ada pesanan pembelian kode aktivasi pada status ini.
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-100">
                        {filteredOrders.map((order) => {
                          const linkedVoucher = order.issuedVoucherId || order.issuedVoucherCode
                            ? (controls?.vouchers || []).find(
                                (v) =>
                                  (order.issuedVoucherId && v.id === order.issuedVoucherId) ||
                                  (order.issuedVoucherCode &&
                                    v.code.toUpperCase() === order.issuedVoucherCode.toUpperCase())
                              )
                            : undefined;
                          const buyerWa = buildWhatsAppChatUrl(order.buyerContact);
                          const isEmail = order.buyerContact.includes('@');
                          const replyMsg = order.issuedVoucherCode
                            ? `Halo ${order.buyerName}, terima kasih telah memesan ${order.planName} (${order.orderCode}). Berikut Kode Aktivasi Anda: ${order.issuedVoucherCode} (${order.durationLabel}).`
                            : `Halo ${order.buyerName}, kami menerima pesanan kode aktivasi ${order.orderCode} (${order.planName}) senilai ${formatIdrCurrency(order.finalPrice)}.`;
                          const waReplyHref = buyerWa
                            ? `${buyerWa}?text=${encodeURIComponent(replyMsg)}`
                            : null;
                          const mailReplyHref = isEmail
                            ? `mailto:${order.buyerContact}?subject=${encodeURIComponent(`Kode Aktivasi ${order.orderCode}`)}&body=${encodeURIComponent(replyMsg)}`
                            : null;

                          return (
                            <div
                              key={order.id}
                              className="p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3"
                            >
                              <div className="space-y-1 min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-mono text-xs font-extrabold text-slate-900">
                                    {order.orderCode}
                                  </span>
                                  <span className="text-xs font-bold text-indigo-800">
                                    {order.planName} ({order.durationLabel})
                                  </span>
                                  {order.status === 'pending' && (
                                    <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-950 text-[10px] font-bold">
                                      Menunggu Konfirmasi
                                    </span>
                                  )}
                                  {order.status === 'issued' && (
                                    <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-900 text-[10px] font-bold">
                                      Voucher Terbit
                                    </span>
                                  )}
                                  {order.status === 'issued' &&
                                    linkedVoucher?.status === 'active' && (
                                      <span className="px-2 py-0.5 rounded bg-blue-100 text-blue-900 text-[10px] font-bold">
                                        Menunggu Pembeli Klik Aktivasi
                                      </span>
                                    )}
                                  {order.status === 'issued' &&
                                    linkedVoucher?.status === 'used' && (
                                      <span className="px-2 py-0.5 rounded bg-teal-100 text-teal-900 text-[10px] font-bold">
                                        Sudah Diaktifkan Pembeli
                                      </span>
                                    )}
                                  {order.status === 'issued' &&
                                    linkedVoucher?.status === 'revoked' && (
                                      <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-800 text-[10px] font-bold">
                                        Kode Dihanguskan
                                      </span>
                                    )}
                                  {order.status === 'cancelled' && (
                                    <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-800 text-[10px] font-bold">
                                      Dibatalkan
                                    </span>
                                  )}
                                </div>

                                <div className="text-xs text-slate-700">
                                  <strong>{order.buyerName}</strong>
                                  {order.buyerCompany ? ` (${order.buyerCompany})` : ''} · Kontak:{' '}
                                  <span className="font-mono font-semibold">{order.buyerContact}</span> ·{' '}
                                  {PAYMENT_METHOD_LABEL[order.paymentMethod] || order.paymentMethod}
                                </div>

                                <div className="text-xs font-mono">
                                  Total Bayar:{' '}
                                  <strong className="text-emerald-700">
                                    {formatIdrCurrency(order.finalPrice)}
                                  </strong>
                                  {(order.packageDiscountAmount > 0 ||
                                    order.promoDiscountAmount > 0) && (
                                    <span className="text-[11px] text-slate-500 ml-2">
                                      (Normal {formatIdrCurrency(order.basePrice)}
                                      {order.promoCode ? ` · Promo ${order.promoCode}` : ''})
                                    </span>
                                  )}
                                </div>

                                {order.notes && (
                                  <div className="text-[11px] text-slate-500 italic">
                                    Catatan: {order.notes}
                                  </div>
                                )}

                                {order.issuedVoucherCode && (
                                  <div className="pt-1 flex flex-wrap items-center gap-2">
                                    <span className="text-[11px] font-bold text-emerald-900">
                                      Kode Voucher:
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => void handleCopyText(order.issuedVoucherCode!)}
                                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-300 text-xs font-mono font-extrabold text-emerald-950 cursor-pointer"
                                    >
                                      <span>{order.issuedVoucherCode}</span>
                                      <Copy className="w-3 h-3" />
                                    </button>
                                  </div>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center gap-2 shrink-0">
                                {waReplyHref && (
                                  <a
                                    href={waReplyHref}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="min-h-[34px] px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5"
                                  >
                                    <MessageCircle className="w-3.5 h-3.5" />
                                    <span>Kirim via WA</span>
                                  </a>
                                )}
                                {mailReplyHref && (
                                  <a
                                    href={mailReplyHref}
                                    className="min-h-[34px] px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold inline-flex items-center gap-1.5"
                                  >
                                    <Mail className="w-3.5 h-3.5" />
                                    <span>Kirim Email</span>
                                  </a>
                                )}
                                {order.status === 'pending' && (
                                  <>
                                    <button
                                      type="button"
                                      disabled={processingOrderId === order.id}
                                      onClick={() => void handleIssueVoucherForOrder(order)}
                                      className="min-h-[34px] px-3 py-1 rounded-lg bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                                    >
                                      <Ticket className="w-3.5 h-3.5" />
                                      <span>
                                        {processingOrderId === order.id
                                          ? 'Memproses...'
                                          : 'Terbitkan Voucher'}
                                      </span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={processingOrderId === order.id}
                                      onClick={() => void handleCancelOrder(order)}
                                      className="min-h-[34px] px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200 text-xs font-semibold cursor-pointer disabled:opacity-50"
                                    >
                                      Batalkan
                                    </button>
                                  </>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* TAB 5: DEVELOPER CONTACTS */}
              {activeTab === 'contacts' && (
                <form onSubmit={handleSaveDeveloperContacts} className="space-y-4">
                  <div className="rounded-2xl bg-white border border-amber-200 p-4 sm:p-5 space-y-4 shadow-xs">
                    <div className="flex items-start gap-3 pb-3 border-b border-slate-100">
                      <div className="w-9 h-9 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
                        <MessageCircle className="w-4 h-4" />
                      </div>
                      <div>
                        <h3 className="font-display text-sm font-bold text-slate-900">
                          Pengaturan Kontak Develover (Khusus Superuser)
                        </h3>
                        <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                          Email dan Nomor WhatsApp yang Anda simpan di sini akan otomatis ditampilkan pada <strong>Pop-up Peringatan Masa Aktif</strong>, layar <strong>Fitur Terkunci</strong>, serta jendela <strong>Beli Kode Aktivasi</strong>.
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
                        Catatan Tambahan / Jam Layanan / Rekening Pembayaran (Opsional)
                      </label>
                      <input
                        id="vault-dev-note"
                        type="text"
                        maxLength={140}
                        value={contactNote}
                        onChange={(e) => setContactNote(e.target.value)}
                        placeholder="Contoh: Develover Denuda · BCA 1234567890 · Respon 08:00 - 21:00 WIB"
                        className="w-full min-h-[42px] px-3.5 py-2 text-xs sm:text-sm border border-slate-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-amber-500/25 focus:border-amber-500"
                      />
                    </div>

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
            </>
          )}
        </div>
      </div>
    </div>
  );
};
