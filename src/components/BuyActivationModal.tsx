import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivationPaymentMethod,
  ActivationPriceQuote,
  ActivationPricingPlan,
  ActivationPromo,
  ActivationPurchaseOrder,
  buildWhatsAppChatUrl,
  calculateActivationPriceQuote,
  computePlanPriceBreakdown,
  DEFAULT_ACTIVATION_PRICING_PLANS,
  FeatureAccessSnapshot,
  formatIdrCurrency,
  formatVoucherDurationLabel,
  getAppActiveStatusSummary,
  LOCKABLE_FEATURES,
  LockableFeatureKey,
  previewExtendedUnlockPeriod,
  resolveDeveloperContact,
  TrackedActivationOrderItem,
} from '../types';
import {
  createActivationPurchaseOrder,
  fetchActivationPriceQuote,
  loadLocalSavedBuyerOrders,
  LocalSavedBuyerOrderRef,
  redeemFeatureVoucher,
  saveLocalBuyerOrderRef,
  trackActivationOrders,
} from '../services/featureLockService';
import {
  AlertTriangle,
  BadgePercent,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  Infinity as InfinityIcon,
  KeyRound,
  Mail,
  MessageCircle,
  Package,
  Plus,
  RefreshCw,
  Search,
  ShoppingBag,
  Sparkles,
  Tag,
  X,
} from 'lucide-react';

interface BuyActivationModalProps {
  open: boolean;
  featureAccess: FeatureAccessSnapshot | null;
  preferredFeatureKey?: LockableFeatureKey | null;
  nowTick?: number;
  onClose: () => void;
  onSwitchToRedeem?: () => void;
  onOrderCreated?: (order: ActivationPurchaseOrder) => void;
  onFeatureAccessUpdated?: (next: FeatureAccessSnapshot) => void;
}

const PAYMENT_METHODS: { id: ActivationPaymentMethod; label: string }[] = [
  { id: 'transfer_bank', label: 'Transfer Bank' },
  { id: 'qris', label: 'QRIS' },
  { id: 'ewallet', label: 'E-Wallet / DANA / OVO' },
  { id: 'cash', label: 'Tunai / Bayar Langsung' },
];

export const BuyActivationModal: React.FC<BuyActivationModalProps> = ({
  open,
  featureAccess,
  preferredFeatureKey = null,
  nowTick,
  onClose,
  onSwitchToRedeem,
  onOrderCreated,
  onFeatureAccessUpdated,
}) => {
  const plans = useMemo<ActivationPricingPlan[]>(() => {
    const raw =
      featureAccess?.pricingPlans !== undefined
        ? featureAccess.pricingPlans
        : DEFAULT_ACTIVATION_PRICING_PLANS;
    return [...raw].filter((p) => p.active).sort((a, b) => a.sortOrder - b.sortOrder);
  }, [featureAccess]);

  const publicPromos = useMemo<ActivationPromo[]>(
    () => (featureAccess?.promos || []).filter((p) => p.active),
    [featureAccess]
  );

  const developerContact = useMemo(
    () => resolveDeveloperContact(featureAccess),
    [featureAccess]
  );

  const [viewMode, setViewMode] = useState<'store' | 'orders'>('store');
  const [selectedPlanId, setSelectedPlanId] = useState<string>('');
  const [promoInput, setPromoInput] = useState<string>('');
  const [appliedPromoCode, setAppliedPromoCode] = useState<string>('');
  const [serverQuote, setServerQuote] = useState<ActivationPriceQuote | null>(null);
  const [quoting, setQuoting] = useState<boolean>(false);

  const [buyerName, setBuyerName] = useState<string>('');
  const [buyerContact, setBuyerContact] = useState<string>('');
  const [buyerCompany, setBuyerCompany] = useState<string>('');
  const [paymentMethod, setPaymentMethod] =
    useState<ActivationPaymentMethod>('transfer_bank');
  const [notes, setNotes] = useState<string>('');

  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [createdOrder, setCreatedOrder] = useState<ActivationPurchaseOrder | null>(null);
  const [copiedSummary, setCopiedSummary] = useState<boolean>(false);
  const [copiedVoucherCode, setCopiedVoucherCode] = useState<string | null>(null);

  const [savedOrderRefs, setSavedOrderRefs] = useState<LocalSavedBuyerOrderRef[]>([]);
  const [trackedOrders, setTrackedOrders] = useState<TrackedActivationOrderItem[]>([]);
  const [trackingLoading, setTrackingLoading] = useState<boolean>(false);
  const [redeemingCode, setRedeemingCode] = useState<string | null>(null);
  const [activationFeedback, setActivationFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const [lookupOrderCode, setLookupOrderCode] = useState<string>('');
  const [lookupBuyerContact, setLookupBuyerContact] = useState<string>('');
  const [activeCrossLookup, setActiveCrossLookup] = useState<{
    orderCode: string;
    buyerContact: string;
  } | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookingUpOrder, setLookingUpOrder] = useState<boolean>(false);

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setActivationFeedback(null);
    const saved = loadLocalSavedBuyerOrders();
    setSavedOrderRefs(saved);
    if (saved.length > 0) {
      const latest = saved[0];
      setBuyerName((prev) => (prev.trim() ? prev : latest.buyerName || ''));
      setBuyerContact((prev) => (prev.trim() ? prev : latest.buyerContact || ''));
      setBuyerCompany((prev) => (prev.trim() ? prev : latest.buyerCompany || ''));
    }
    if (plans.length > 0 && !plans.some((p) => p.id === selectedPlanId)) {
      const preferred =
        (preferredFeatureKey &&
          plans.find(
            (p) =>
              p.targetMode === 'all' || p.featureKeys.includes(preferredFeatureKey)
          )) ||
        plans.find((p) => p.durationUnit === 'bulan') ||
        plans[0];
      setSelectedPlanId(preferred.id);
    }
  }, [open, plans, selectedPlanId, preferredFeatureKey]);

  const selectedPlan = useMemo(
    () => plans.find((p) => p.id === selectedPlanId) || plans[0] || null,
    [plans, selectedPlanId]
  );

  const fallbackQuote = useMemo<ActivationPriceQuote | null>(() => {
    if (!selectedPlan) return null;
    const promo = appliedPromoCode
      ? publicPromos.find(
          (p) => p.code.toUpperCase() === appliedPromoCode.trim().toUpperCase()
        )
      : null;
    return calculateActivationPriceQuote(selectedPlan, promo, appliedPromoCode);
  }, [selectedPlan, publicPromos, appliedPromoCode]);

  useEffect(() => {
    if (!open || !selectedPlan) return;
    let cancelled = false;
    const run = async () => {
      setQuoting(true);
      try {
        const res = await fetchActivationPriceQuote({
          planId: selectedPlan.id,
          promoCode: appliedPromoCode || undefined,
        });
        if (!cancelled) {
          setServerQuote(res.quote);
        }
      } catch {
        if (!cancelled) {
          setServerQuote(null);
        }
      } finally {
        if (!cancelled) setQuoting(false);
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [open, selectedPlan, appliedPromoCode]);

  const refreshTrackedOrders = useCallback(
    async (
      overrideRefs?: LocalSavedBuyerOrderRef[],
      overrideLookup?: { orderCode: string; buyerContact: string } | null
    ) => {
      const refs = overrideRefs ?? savedOrderRefs;
      const lookupToUse =
        overrideLookup !== undefined ? overrideLookup : activeCrossLookup;
      if (refs.length === 0 && !lookupToUse) {
        setTrackedOrders([]);
        setLookupError(null);
        return;
      }
      setTrackingLoading(true);
      try {
        const res = await trackActivationOrders({
          items: refs.map((r) => ({
            orderCode: r.orderCode,
            claimToken: r.claimToken,
          })),
          lookup: lookupToUse ?? undefined,
        });
        setTrackedOrders(res.orders || []);
        setLookupError(res.lookupError || null);
      } catch {
        // retain previous tracked orders on transient network hiccup
      } finally {
        setTrackingLoading(false);
      }
    },
    [savedOrderRefs, activeCrossLookup]
  );

  useEffect(() => {
    if (!open) return;
    void refreshTrackedOrders();
  }, [open, featureAccess?.updatedAt, refreshTrackedOrders]);

  const hasPendingTrackedOrder = useMemo(
    () =>
      Boolean(createdOrder) ||
      trackedOrders.some((o) => o.status === 'pending'),
    [createdOrder, trackedOrders]
  );

  useEffect(() => {
    if (!open) return;
    if (!hasPendingTrackedOrder && viewMode !== 'orders') return;
    const pollMs = createdOrder || viewMode === 'orders' ? 3_500 : 6_000;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refreshTrackedOrders();
      }
    }, pollMs);
    return () => window.clearInterval(timer);
  }, [open, hasPendingTrackedOrder, viewMode, createdOrder, refreshTrackedOrders]);

  const readyToActivateOrders = useMemo(
    () =>
      trackedOrders.filter(
        (o) =>
          o.status === 'issued' &&
          o.voucherStatus === 'active' &&
          Boolean(o.issuedVoucherCode)
      ),
    [trackedOrders]
  );

  const effectiveNowMs = nowTick ?? Date.now();
  const activePeriodSummary = useMemo(
    () =>
      getAppActiveStatusSummary(
        featureAccess,
        preferredFeatureKey ?? null,
        effectiveNowMs
      ),
    [featureAccess, preferredFeatureKey, effectiveNowMs]
  );

  const extensionPreview = useMemo(
    () =>
      selectedPlan
        ? previewExtendedUnlockPeriod(featureAccess, selectedPlan, effectiveNowMs)
        : null,
    [featureAccess, selectedPlan, effectiveNowMs]
  );

  if (!open) return null;

  const activeQuote = serverQuote || fallbackQuote;

  const handleApplyPromoCode = (codeToApply: string) => {
    const clean = codeToApply.trim().toUpperCase();
    setPromoInput(clean);
    setAppliedPromoCode(clean);
    setErrorMsg(null);
  };

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || !selectedPlan) return;
    if (!buyerName.trim() || !buyerContact.trim()) {
      setErrorMsg('Nama pemesan dan No. WhatsApp / Email Anda wajib diisi.');
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    setActivationFeedback(null);
    try {
      const res = await createActivationPurchaseOrder({
        planId: selectedPlan.id,
        promoCode: appliedPromoCode || undefined,
        buyerName: buyerName.trim(),
        buyerContact: buyerContact.trim(),
        buyerCompany: buyerCompany.trim(),
        paymentMethod,
        notes: notes.trim(),
      });
      const updatedRefs = saveLocalBuyerOrderRef(res.order);
      setSavedOrderRefs(updatedRefs);
      setCreatedOrder(res.order);
      onOrderCreated?.(res.order);
      void refreshTrackedOrders(updatedRefs);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Gagal membuat pesanan kode aktivasi.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleActivateIssuedVoucher = async (voucherCode: string) => {
    const cleanCode = voucherCode.trim().toUpperCase();
    if (!cleanCode || redeemingCode) return;
    setRedeemingCode(cleanCode);
    setActivationFeedback(null);
    try {
      const res = await redeemFeatureVoucher(
        preferredFeatureKey
          ? { code: cleanCode, featureKey: preferredFeatureKey }
          : { code: cleanCode }
      );
      setActivationFeedback({
        type: 'success',
        message: `Aktivasi berhasil! Kode ${res.redeemedVoucher.code} aktif (${res.durationLabel}).`,
      });
      onFeatureAccessUpdated?.(res.featureAccess);
      void refreshTrackedOrders();
    } catch (err) {
      setActivationFeedback({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Gagal mengaktifkan kode voucher.',
      });
    } finally {
      setRedeemingCode(null);
    }
  };

  const handleLookupCrossDeviceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    const orderCodeClean = lookupOrderCode.trim().toUpperCase();
    const contactClean = lookupBuyerContact.trim();
    if (!orderCodeClean || !contactClean) {
      setLookupError('Masukkan Kode Pesanan dan No. WA / Email pemesan.');
      return;
    }
    setLookingUpOrder(true);
    setLookupError(null);
    const nextLookup = {
      orderCode: orderCodeClean,
      buyerContact: contactClean,
    };
    setActiveCrossLookup(nextLookup);
    try {
      await refreshTrackedOrders(savedOrderRefs, nextLookup);
    } finally {
      setLookingUpOrder(false);
    }
  };

  const handleCopyVoucherCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedVoucherCode(code);
      window.setTimeout(() => {
        setCopiedVoucherCode((prev) => (prev === code ? null : prev));
      }, 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const buildOrderMessageText = (order: ActivationPurchaseOrder): string => {
    const lines = [
      `Halo Develover, saya ingin membeli Kode Aktivasi Aplikasi:`,
      `- Kode Pesanan: ${order.orderCode}`,
      `- Paket: ${order.planName} (${order.durationLabel})`,
      `- Harga Normal: ${formatIdrCurrency(order.basePrice)}`,
    ];
    if (order.packageDiscountAmount > 0) {
      lines.push(`- Diskon Paket: -${formatIdrCurrency(order.packageDiscountAmount)}`);
    }
    if (order.promoDiscountAmount > 0 && order.promoCode) {
      lines.push(
        `- Promo (${order.promoCode}): -${formatIdrCurrency(order.promoDiscountAmount)}`
      );
    }
    lines.push(`- Total Bayar: ${formatIdrCurrency(order.finalPrice)}`);
    lines.push(`- Nama Pemesan: ${order.buyerName}`);
    if (order.buyerCompany) lines.push(`- Perusahaan/Cabang: ${order.buyerCompany}`);
    lines.push(`- Kontak Pemesan: ${order.buyerContact}`);
    lines.push(
      `- Metode Bayar: ${
        PAYMENT_METHODS.find((m) => m.id === order.paymentMethod)?.label ||
        order.paymentMethod
      }`
    );
    if (order.notes) lines.push(`- Catatan: ${order.notes}`);
    lines.push('Mohon dibantu konfirmasi & penerbitan Kode Aktivasi. Terima kasih.');
    return lines.join('\n');
  };

  const handleCopyOrderSummary = async (order: ActivationPurchaseOrder) => {
    try {
      await navigator.clipboard.writeText(buildOrderMessageText(order));
      setCopiedSummary(true);
      window.setTimeout(() => setCopiedSummary(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const devWaBase = buildWhatsAppChatUrl(developerContact.whatsapp);
  const createdTracked = createdOrder
    ? trackedOrders.find((o) => o.orderCode === createdOrder.orderCode) ?? null
    : null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 no-print"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-3xl max-h-[93dvh] rounded-t-3xl sm:rounded-2xl bg-slate-50 border border-slate-300 shadow-2xl flex flex-col overflow-hidden pb-safe"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sm:hidden pt-2.5 pb-1 flex justify-center bg-[#090F1D]">
          <div className="w-10 h-1 bg-slate-700 rounded-full" />
        </div>

        {/* Header */}
        <div className="bg-gradient-to-r from-[#090F1D] via-[#13223F] to-[#1E1B4B] text-white px-5 py-4 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-emerald-400 to-teal-500 text-slate-950 flex items-center justify-center shrink-0">
              <ShoppingBag className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="text-[10.5px] font-mono uppercase tracking-widest text-emerald-300 font-bold">
                Pembelian Resmi Kode Aktivasi
              </div>
              <h2 className="font-display text-sm sm:text-base font-bold text-white truncate">
                Beli Kode Aktivasi dari Develover
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup jendela beli kode aktivasi"
            className="min-h-[38px] min-w-[38px] rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Navigation switcher */}
        <div className="px-4 sm:px-6 pt-3 pb-2 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setViewMode('store');
              }}
              className={`min-h-[34px] px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                viewMode === 'store'
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
              }`}
            >
              <ShoppingBag className="w-3.5 h-3.5" />
              <span>Beli Paket Baru</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setViewMode('orders');
                void refreshTrackedOrders();
              }}
              className={`min-h-[34px] px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                viewMode === 'orders'
                  ? 'bg-indigo-700 text-white shadow-xs'
                  : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>Pesanan &amp; Kode Saya</span>
              {(trackedOrders.length > 0 || savedOrderRefs.length > 0) && (
                <span
                  className={`px-1.5 py-0.5 rounded-md text-[10px] font-extrabold ${
                    readyToActivateOrders.length > 0
                      ? 'bg-emerald-500 text-white'
                      : viewMode === 'orders'
                        ? 'bg-white/20 text-white'
                        : 'bg-slate-300 text-slate-800'
                  }`}
                >
                  {Math.max(trackedOrders.length, savedOrderRefs.length)}
                </span>
              )}
            </button>
          </div>

          {viewMode === 'store' && readyToActivateOrders.length > 0 && (
            <button
              type="button"
              onClick={() => setViewMode('orders')}
              className="px-2.5 py-1 rounded-lg bg-emerald-100 hover:bg-emerald-200 text-emerald-900 text-[11px] font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 text-emerald-700" />
              <span>{readyToActivateOrders.length} Kode Siap Diaktifkan!</span>
            </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
          {activationFeedback && (
            <div
              className={`p-3 rounded-xl border text-xs font-bold flex items-center gap-2 ${
                activationFeedback.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                  : 'bg-rose-50 border-rose-200 text-rose-900'
              }`}
            >
              {activationFeedback.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              )}
              <span>{activationFeedback.message}</span>
            </div>
          )}

          {viewMode === 'orders' ? (
            /* USER SAVED ORDERS & CROSS-DEVICE TRACKING + 1-CLICK ACTIVATION */
            <div className="space-y-4">
              <div className="rounded-2xl bg-white border border-slate-200 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs sm:text-sm font-extrabold text-slate-900">
                      Status Pesanan &amp; Kode Aktivasi Anda
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Saat Develover menerbitkan kode aktivasi, kode langsung muncul di sini untuk 1-klik aktivasi.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setViewMode('store');
                        setCreatedOrder(null);
                        setActivationFeedback(null);
                      }}
                      className="min-h-[34px] px-3 py-1 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Beli Lagi / Perpanjang</span>
                    </button>
                    <button
                      type="button"
                      disabled={trackingLoading}
                      onClick={() => void refreshTrackedOrders()}
                      className="min-h-[34px] px-3 py-1 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${trackingLoading ? 'animate-spin' : ''}`}
                      />
                      <span>Segarkan</span>
                    </button>
                  </div>
                </div>

                {trackedOrders.length === 0 ? (
                  <div className="p-5 rounded-xl bg-slate-50 border border-dashed border-slate-300 text-center text-xs text-slate-500">
                    Belum ada pesanan yang tersimpan di perangkat ini. Anda dapat membuat pesanan baru atau melacak pesanan dari perangkat lain di bawah.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {trackedOrders.map((item) => {
                      const canActivateNow =
                        item.status === 'issued' &&
                        item.voucherStatus === 'active' &&
                        Boolean(item.issuedVoucherCode);
                      const isUsed =
                        item.status === 'issued' && item.voucherStatus === 'used';
                      const isRevoked =
                        item.status === 'issued' && item.voucherStatus === 'revoked';

                      return (
                        <div
                          key={item.id}
                          className={`rounded-2xl border p-3.5 space-y-2.5 ${
                            canActivateNow
                              ? 'bg-emerald-50/70 border-emerald-300'
                              : isUsed
                                ? 'bg-slate-50 border-emerald-200'
                                : 'bg-white border-slate-200'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-xs font-extrabold text-indigo-800">
                                {item.orderCode}
                              </span>
                              <span className="text-xs font-bold text-slate-900">
                                {item.planName} ({item.durationLabel})
                              </span>
                            </div>
                            {item.status === 'pending' && (
                              <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-950 text-[10.5px] font-bold">
                                Menunggu Develover Terbitkan Kode
                              </span>
                            )}
                            {canActivateNow && (
                              <span className="px-2 py-0.5 rounded-md bg-emerald-600 text-white text-[10.5px] font-bold">
                                Kode Terbit · Siap Diaktifkan!
                              </span>
                            )}
                            {isUsed && (
                              <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-900 text-[10.5px] font-bold">
                                Sudah Diaktifkan
                              </span>
                            )}
                            {isRevoked && (
                              <span className="px-2 py-0.5 rounded-md bg-rose-100 text-rose-800 text-[10.5px] font-bold">
                                Kode Dihanguskan Develover
                              </span>
                            )}
                            {item.status === 'cancelled' && (
                              <span className="px-2 py-0.5 rounded-md bg-rose-100 text-rose-800 text-[10.5px] font-bold">
                                Pesanan Dibatalkan
                              </span>
                            )}
                          </div>

                          <div className="text-[11px] text-slate-600 flex flex-wrap items-center gap-x-3 gap-y-1">
                            <span>
                              Total:{' '}
                              <strong className="font-mono text-slate-900">
                                {formatIdrCurrency(item.finalPrice)}
                              </strong>
                            </span>
                            <span>
                              Dibuat: {new Date(item.createdAt).toLocaleString('id-ID')}
                            </span>
                            {item.matchedBy === 'contact' && (
                              <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 font-semibold">
                                Lacak Lintas Perangkat
                              </span>
                            )}
                          </div>

                          {item.issuedVoucherCode && (
                            <div className="pt-2 border-t border-slate-200/80 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-[11px] font-bold text-slate-700">
                                  Kode Aktivasi:
                                </span>
                                <span className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 font-mono text-xs font-extrabold text-slate-950 tracking-wider">
                                  {item.issuedVoucherCode}
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleCopyVoucherCode(item.issuedVoucherCode!)
                                  }
                                  className="min-h-[30px] px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  {copiedVoucherCode === item.issuedVoucherCode ? (
                                    <Check className="w-3 h-3 text-emerald-600" />
                                  ) : (
                                    <Copy className="w-3 h-3" />
                                  )}
                                  <span>
                                    {copiedVoucherCode === item.issuedVoucherCode
                                      ? 'Tersalin'
                                      : 'Salin'}
                                  </span>
                                </button>
                              </div>

                              {canActivateNow && (
                                <button
                                  type="button"
                                  disabled={redeemingCode === item.issuedVoucherCode}
                                  onClick={() =>
                                    void handleActivateIssuedVoucher(
                                      item.issuedVoucherCode!
                                    )
                                  }
                                  className="min-h-[38px] px-4 py-1.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 disabled:opacity-50 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer shadow-xs"
                                >
                                  <KeyRound className="w-3.5 h-3.5" />
                                  <span>
                                    {redeemingCode === item.issuedVoucherCode
                                      ? 'Mengaktifkan...'
                                      : 'Klik Aktivasi Sekarang'}
                                  </span>
                                </button>
                              )}

                              {isUsed && item.unlockedUntil && (
                                <span className="text-[11px] font-bold text-emerald-800">
                                  {item.unlockedUntil === 'permanen'
                                    ? 'Aktif Selamanya (Permanen)'
                                    : `Berlaku s/d ${new Date(
                                        item.unlockedUntil
                                      ).toLocaleString('id-ID')}`}
                                </span>
                              )}
                            </div>
                          )}

                          {item.status === 'cancelled' && item.cancelReason && (
                            <div className="text-[11px] text-rose-700">
                              Alasan: {item.cancelReason}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Cross-device order lookup form */}
              <form
                onSubmit={handleLookupCrossDeviceOrder}
                className="rounded-2xl bg-indigo-50/70 border border-indigo-200 p-4 space-y-3"
              >
                <div className="text-xs font-extrabold text-indigo-950 flex items-center gap-1.5">
                  <Search className="w-4 h-4 text-indigo-600" />
                  <span>Lacak Pesanan dari Perangkat Lain</span>
                </div>
                <p className="text-[11px] text-indigo-900 leading-relaxed">
                  Membeli paket dari HP/laptop lain? Masukkan <strong>Kode Pesanan</strong> dan <strong>No. WA / Email</strong> yang digunakan saat memesan untuk mengambil &amp; mengaktifkan kodenya di perangkat ini.
                </p>

                {lookupError && (
                  <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-[11px] font-semibold text-rose-800">
                    {lookupError}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    value={lookupOrderCode}
                    onChange={(e) =>
                      setLookupOrderCode(e.target.value.toUpperCase())
                    }
                    placeholder="Kode Pesanan (cth: KP-ORD-XXXXXX)"
                    className="min-h-[38px] px-3 py-1.5 text-xs font-mono font-bold uppercase border border-indigo-200 rounded-xl bg-white"
                  />
                  <input
                    type="text"
                    value={lookupBuyerContact}
                    onChange={(e) => setLookupBuyerContact(e.target.value)}
                    placeholder="No. WhatsApp / Email Pemesan"
                    className="min-h-[38px] px-3 py-1.5 text-xs border border-indigo-200 rounded-xl bg-white"
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={lookingUpOrder}
                    className="min-h-[38px] px-4 py-1.5 rounded-xl bg-indigo-700 hover:bg-indigo-800 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Search className="w-3.5 h-3.5" />
                    <span>
                      {lookingUpOrder ? 'Mencari...' : 'Lacak & Cek Kode Aktivasi'}
                    </span>
                  </button>
                </div>
              </form>
            </div>
          ) : createdOrder ? (
            /* ORDER RECEIPT & LIVE DEVELOPER ISSUANCE + 1-CLICK ACTIVATION VIEW */
            <div className="space-y-4">
              <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-4 flex items-start gap-3">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="text-sm font-bold text-emerald-950">
                    Pesanan Kode Aktivasi Berhasil Dibuat!
                  </div>
                  <p className="text-xs text-emerald-900 leading-relaxed">
                    Kode pesanan Anda <strong className="font-mono">{createdOrder.orderCode}</strong> telah tercatat di sistem Develover. Kirimkan rincian pesanan di bawah ke Develover via WhatsApp atau Email, lalu tunggu kode diterbitkan langsung di halaman ini.
                  </p>
                </div>
              </div>

              {/* LIVE ORDER STATUS & 1-CLICK ACTIVATE WHEN DEVELOPER ISSUES CODE */}
              <div
                className={`rounded-2xl border p-4 space-y-2.5 ${
                  createdTracked?.status === 'issued' &&
                  createdTracked.voucherStatus === 'active'
                    ? 'bg-emerald-50 border-emerald-300'
                    : createdTracked?.status === 'issued' &&
                        createdTracked.voucherStatus === 'used'
                      ? 'bg-emerald-50/70 border-emerald-200'
                      : createdTracked?.status === 'cancelled' ||
                          createdTracked?.voucherStatus === 'revoked'
                        ? 'bg-rose-50 border-rose-200'
                        : 'bg-amber-50 border-amber-200'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5">
                    <KeyRound className="w-4 h-4 text-indigo-600" />
                    <span>Status Penerbitan Kode Aktivasi (Otomatis)</span>
                  </span>
                  <button
                    type="button"
                    disabled={trackingLoading}
                    onClick={() => void refreshTrackedOrders()}
                    className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-[11px] font-bold text-slate-700 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw
                      className={`w-3 h-3 ${trackingLoading ? 'animate-spin' : ''}`}
                    />
                    <span>Cek Status</span>
                  </button>
                </div>

                {createdTracked?.status === 'issued' &&
                createdTracked.issuedVoucherCode ? (
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-slate-700">
                        Kode dari Develover:
                      </span>
                      <span className="px-3 py-1 rounded-lg bg-white border border-emerald-300 font-mono text-sm font-extrabold text-emerald-950 tracking-wider">
                        {createdTracked.issuedVoucherCode}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopyVoucherCode(createdTracked.issuedVoucherCode!)
                        }
                        className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        {copiedVoucherCode === createdTracked.issuedVoucherCode ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {copiedVoucherCode === createdTracked.issuedVoucherCode
                            ? 'Tersalin'
                            : 'Salin'}
                        </span>
                      </button>
                    </div>

                    {createdTracked.voucherStatus === 'active' && (
                      <button
                        type="button"
                        disabled={redeemingCode === createdTracked.issuedVoucherCode}
                        onClick={() =>
                          void handleActivateIssuedVoucher(
                            createdTracked.issuedVoucherCode!
                          )
                        }
                        className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 disabled:opacity-50 text-white text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer shadow-sm"
                      >
                        <KeyRound className="w-4 h-4" />
                        <span>
                          {redeemingCode === createdTracked.issuedVoucherCode
                            ? 'Sedang Mengaktifkan...'
                            : 'Klik Aktivasi Sekarang'}
                        </span>
                      </button>
                    )}

                    {createdTracked.voucherStatus === 'used' && (
                      <div className="text-xs font-bold text-emerald-900 flex items-center gap-1.5">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                        <span>
                          Kode sudah berhasil diaktifkan!{' '}
                          {createdTracked.unlockedUntil === 'permanen'
                            ? 'Masa aktif: Selamanya (Permanen).'
                            : createdTracked.unlockedUntil
                              ? `Aktif s/d ${new Date(
                                  createdTracked.unlockedUntil
                                ).toLocaleString('id-ID')}.`
                              : ''}
                        </span>
                      </div>
                    )}

                    {createdTracked.voucherStatus === 'revoked' && (
                      <div className="text-xs font-bold text-rose-800">
                        Kode aktivasi ini telah dihanguskan oleh Develover.
                      </div>
                    )}
                  </div>
                ) : createdTracked?.status === 'cancelled' ? (
                  <div className="text-xs font-semibold text-rose-800">
                    Pesanan dibatalkan{createdTracked.cancelReason ? `: ${createdTracked.cancelReason}` : '.'}
                  </div>
                ) : (
                  <div className="text-xs text-amber-950 leading-relaxed flex items-start gap-2">
                    <Clock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                    <span>
                      <strong>Menunggu Develover menerbitkan kode aktivasi.</strong> Halaman ini otomatis memperbarui status setiap beberapa detik—saat kode terbit, tombol <strong>Klik Aktivasi Sekarang</strong> langsung muncul di sini.
                    </span>
                  </div>
                )}
              </div>

              <div className="rounded-2xl bg-white border border-slate-200 p-4 space-y-2.5 text-xs">
                <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                  <span className="font-bold text-slate-700">Ringkasan Pesanan</span>
                  <span className="font-mono font-extrabold text-indigo-700">
                    {createdOrder.orderCode}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">Paket Dipilih</span>
                  <span className="font-bold text-slate-900">
                    {createdOrder.planName} ({createdOrder.durationLabel})
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">Harga Normal</span>
                  <span className="font-mono">{formatIdrCurrency(createdOrder.basePrice)}</span>
                </div>
                {createdOrder.packageDiscountAmount > 0 && (
                  <div className="flex justify-between text-emerald-700">
                    <span>Diskon Paket</span>
                    <span className="font-mono">
                      -{formatIdrCurrency(createdOrder.packageDiscountAmount)}
                    </span>
                  </div>
                )}
                {createdOrder.promoDiscountAmount > 0 && (
                  <div className="flex justify-between text-amber-700">
                    <span>Promo ({createdOrder.promoCode})</span>
                    <span className="font-mono">
                      -{formatIdrCurrency(createdOrder.promoDiscountAmount)}
                    </span>
                  </div>
                )}
                <div className="flex justify-between pt-2 border-t border-slate-100 text-sm font-extrabold text-slate-900">
                  <span>Total Pembayaran</span>
                  <span className="font-mono text-emerald-700">
                    {formatIdrCurrency(createdOrder.finalPrice)}
                  </span>
                </div>
              </div>

              {/* Send to Developer CTAs */}
              <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 space-y-3">
                <div className="text-xs font-bold text-amber-950">
                  Kirim Konfirmasi Pesanan ke Develover:
                </div>
                <div className="flex flex-wrap gap-2">
                  {devWaBase && (
                    <a
                      href={`${devWaBase}?text=${encodeURIComponent(
                        buildOrderMessageText(createdOrder)
                      )}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[42px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-2 shadow-xs"
                    >
                      <MessageCircle className="w-4 h-4" />
                      <span>Kirim Pesanan via WhatsApp ({developerContact.whatsapp})</span>
                    </a>
                  )}
                  {developerContact.email && (
                    <a
                      href={`mailto:${developerContact.email}?subject=${encodeURIComponent(
                        `Order Kode Aktivasi ${createdOrder.orderCode}`
                      )}&body=${encodeURIComponent(buildOrderMessageText(createdOrder))}`}
                      className="min-h-[42px] px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold inline-flex items-center gap-2 shadow-xs"
                    >
                      <Mail className="w-4 h-4" />
                      <span>Kirim via Email ({developerContact.email})</span>
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleCopyOrderSummary(createdOrder)}
                    className="min-h-[42px] px-4 py-2 rounded-xl bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
                  >
                    {copiedSummary ? (
                      <Check className="w-4 h-4 text-emerald-600" />
                    ) : (
                      <Copy className="w-4 h-4" />
                    )}
                    <span>{copiedSummary ? 'Tersalin!' : 'Salin Teks Pesanan'}</span>
                  </button>
                </div>
                {developerContact.note && (
                  <div className="text-[11px] text-amber-900 font-medium">
                    Info Develover: {developerContact.note}
                  </div>
                )}
              </div>

              <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    setCreatedOrder(null);
                    setActivationFeedback(null);
                    setNotes('');
                    setPromoInput('');
                    setAppliedPromoCode('');
                  }}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Beli Lagi / Perpanjang Masa Aktif</span>
                </button>
                <div className="flex flex-wrap gap-2">
                  {onSwitchToRedeem && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onSwitchToRedeem();
                      }}
                      className="min-h-[40px] px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-500 text-slate-950 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <KeyRound className="w-4 h-4" />
                      <span>Masukkan Kode Aktivasi</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onClose}
                    className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
                  >
                    Selesai
                  </button>
                </div>
              </div>
            </div>
          ) : (
            /* PACKAGE STOREFRONT & CHECKOUT FORM */
            <form onSubmit={handleSubmitOrder} className="space-y-5">
              {/* Current Active Period & Cumulative Extension Banner */}
              <div
                className={`p-3.5 rounded-2xl border flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 ${
                  activePeriodSummary.tone === 'voucher'
                    ? 'bg-amber-50/90 border-amber-200 text-amber-950'
                    : activePeriodSummary.tone === 'locked'
                      ? 'bg-rose-50 border-rose-200 text-rose-950'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-950'
                }`}
              >
                <div className="space-y-0.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-extrabold">
                    <span className="inline-flex items-center gap-1">
                      {activePeriodSummary.tone === 'full' ||
                      activePeriodSummary.tone === 'permanen' ? (
                        <InfinityIcon className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <Clock className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span>Masa Aktif Saat Ini:</span>
                    </span>
                    <span className="font-mono">{activePeriodSummary.shortLabel}</span>
                  </div>
                  <p className="text-[11px] opacity-90 leading-snug">
                    {activePeriodSummary.tone === 'voucher'
                      ? `${activePeriodSummary.detailLabel} Beli kode baru kapan saja untuk memperpanjang—sisa masa aktif otomatis ditambahkan.`
                      : activePeriodSummary.tone === 'locked'
                        ? 'Fitur terkunci atau masa aktif berakhir. Pesan paket di bawah untuk membuka kembali masa aktif.'
                        : activePeriodSummary.detailLabel}
                  </p>
                </div>
              </div>

              {errorMsg && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
              )}

              {/* Public Promos Showcase */}
              {publicPromos.length > 0 && (
                <div className="p-3.5 rounded-2xl bg-gradient-to-r from-amber-50 to-orange-50 border border-amber-200 space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-amber-950">
                    <Sparkles className="w-4 h-4 text-amber-600" />
                    <span>Promo &amp; Diskon Tersedia (Klik untuk pakai):</span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {publicPromos.map((pr) => {
                      const active =
                        appliedPromoCode.toUpperCase() === pr.code.toUpperCase();
                      return (
                        <button
                          key={pr.id}
                          type="button"
                          onClick={() =>
                            handleApplyPromoCode(active ? '' : pr.code)
                          }
                          className={`px-3 py-1.5 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                            active
                              ? 'bg-amber-500 text-slate-950 border-amber-600 shadow-xs'
                              : 'bg-white text-amber-950 border-amber-300 hover:bg-amber-100'
                          }`}
                        >
                          <BadgePercent className="w-3.5 h-3.5" />
                          <span className="font-mono">{pr.code}</span>
                          <span className="opacity-80">
                            (
                            {pr.discountType === 'percent'
                              ? `-${pr.discountValue}%`
                              : `-${formatIdrCurrency(pr.discountValue)}`}
                            )
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Packages Grid */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                    <Package className="w-4 h-4 text-indigo-600" />
                    <span>1. Pilih Paket / Harga Kode Aktivasi</span>
                  </label>
                  {onSwitchToRedeem && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onSwitchToRedeem();
                      }}
                      className="text-[11px] font-bold text-indigo-700 hover:underline cursor-pointer"
                    >
                      Sudah punya kode? Aktifkan di sini
                    </button>
                  )}
                </div>

                {plans.length === 0 ? (
                  <div className="p-6 rounded-2xl bg-white border border-slate-200 text-center space-y-2">
                    <p className="text-xs text-slate-600">
                      Saat ini belum ada paket harga yang ditampilkan. Silakan hubungi Develover secara langsung untuk mendapatkan Kode Aktivasi.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {plans.map((plan) => {
                      const selected = selectedPlan?.id === plan.id;
                      const breakdown = computePlanPriceBreakdown(plan);
                      const isPerm = plan.durationUnit === 'permanen';
                      const targetDesc =
                        plan.targetMode === 'all'
                          ? 'Semua Fitur Terkunci'
                          : plan.featureKeys
                              .map(
                                (k) =>
                                  LOCKABLE_FEATURES.find((f) => f.key === k)?.label || k
                              )
                              .join(', ');
                      return (
                        <button
                          key={plan.id}
                          type="button"
                          onClick={() => setSelectedPlanId(plan.id)}
                          className={`p-3.5 rounded-2xl border text-left transition-all cursor-pointer flex flex-col justify-between gap-2 ${
                            selected
                              ? 'bg-indigo-50/90 border-indigo-600 ring-2 ring-indigo-600/20 shadow-xs'
                              : 'bg-white border-slate-200 hover:border-indigo-300'
                          }`}
                        >
                          <div className="space-y-1">
                            <div className="flex items-start justify-between gap-2">
                              <span className="text-xs sm:text-[13px] font-extrabold text-slate-900">
                                {plan.name}
                              </span>
                              {plan.badge && (
                                <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-bold shrink-0">
                                  {plan.badge}
                                </span>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
                              <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-bold inline-flex items-center gap-1">
                                {isPerm ? (
                                  <InfinityIcon className="w-3 h-3" />
                                ) : (
                                  <Clock className="w-3 h-3" />
                                )}
                                <span>
                                  {formatVoucherDurationLabel(
                                    plan.durationUnit,
                                    plan.durationValue
                                  )}
                                </span>
                              </span>
                              <span className="text-slate-500 truncate max-w-[200px]">
                                {targetDesc}
                              </span>
                            </div>
                            {plan.description && (
                              <p className="text-[11px] text-slate-600 leading-snug">
                                {plan.description}
                              </p>
                            )}
                          </div>

                          <div className="pt-2 border-t border-slate-100 flex items-baseline justify-between gap-2">
                            <div className="flex items-baseline gap-2">
                              <span className="font-mono text-sm font-extrabold text-emerald-700">
                                {formatIdrCurrency(breakdown.priceAfterPlanDiscount)}
                              </span>
                              {breakdown.packageDiscountAmount > 0 && (
                                <span className="font-mono text-[11px] line-through text-slate-400">
                                  {formatIdrCurrency(breakdown.basePrice)}
                                </span>
                              )}
                            </div>
                            {plan.packageDiscountType !== 'none' &&
                              plan.packageDiscountValue > 0 && (
                                <span className="text-[10px] font-bold text-rose-600">
                                  Hemat{' '}
                                  {plan.packageDiscountType === 'percent'
                                    ? `${plan.packageDiscountValue}%`
                                    : formatIdrCurrency(plan.packageDiscountValue)}
                                </span>
                              )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {selectedPlan && (
                <>
                  {/* Promo Input & Live Price Quote */}
                  <div className="rounded-2xl bg-white border border-slate-200 p-4 space-y-3">
                    <div className="flex flex-col sm:flex-row gap-2">
                      <div className="relative flex-1">
                        <Tag className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={promoInput}
                          onChange={(e) =>
                            setPromoInput(
                              e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '')
                            )
                          }
                          placeholder="Masukkan kode promo / kupon diskon (jika ada)"
                          maxLength={32}
                          className="w-full min-h-[40px] pl-9 pr-3 py-1.5 text-xs font-mono font-bold uppercase border border-slate-300 rounded-xl bg-white"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => handleApplyPromoCode(promoInput)}
                        className="min-h-[40px] px-4 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer shrink-0"
                      >
                        {quoting ? 'Menghitung...' : 'Pakai Promo'}
                      </button>
                      {appliedPromoCode && (
                        <button
                          type="button"
                          onClick={() => handleApplyPromoCode('')}
                          className="min-h-[40px] px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold cursor-pointer shrink-0"
                        >
                          Hapus
                        </button>
                      )}
                    </div>

                    {activeQuote?.promoError && (
                      <div className="text-[11px] font-semibold text-rose-600">
                        {activeQuote.promoError}
                      </div>
                    )}
                    {activeQuote?.promoApplied && (
                      <div className="text-[11px] font-bold text-emerald-700 flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>
                          Promo {activeQuote.promoCode} diterapkan: hemat tambahan{' '}
                          {formatIdrCurrency(activeQuote.promoDiscountAmount)}!
                        </span>
                      </div>
                    )}

                    {activeQuote && (
                      <div className="pt-2 border-t border-slate-100 space-y-1 text-xs">
                        <div className="flex justify-between text-slate-600">
                          <span>Harga Normal ({activeQuote.planName})</span>
                          <span className="font-mono">
                            {formatIdrCurrency(activeQuote.basePrice)}
                          </span>
                        </div>
                        {activeQuote.packageDiscountAmount > 0 && (
                          <div className="flex justify-between text-emerald-700">
                            <span>Diskon Paket</span>
                            <span className="font-mono">
                              -{formatIdrCurrency(activeQuote.packageDiscountAmount)}
                            </span>
                          </div>
                        )}
                        {activeQuote.promoDiscountAmount > 0 && (
                          <div className="flex justify-between text-amber-700">
                            <span>Potongan Promo ({activeQuote.promoCode})</span>
                            <span className="font-mono">
                              -{formatIdrCurrency(activeQuote.promoDiscountAmount)}
                            </span>
                          </div>
                        )}
                        <div className="flex justify-between pt-1.5 border-t border-slate-100 text-sm font-extrabold text-slate-900">
                          <span>Total yang Harus Dibayar</span>
                          <span className="font-mono text-emerald-700">
                            {formatIdrCurrency(activeQuote.finalPrice)}
                          </span>
                        </div>
                        {extensionPreview && (
                          <div className="pt-2 mt-1 border-t border-dashed border-slate-200 flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
                            <span className="font-semibold text-slate-600">
                              {extensionPreview.isExtension
                                ? 'Estimasi Setelah Diperpanjang:'
                                : 'Estimasi Masa Aktif:'}
                            </span>
                            <span className="font-mono font-bold text-indigo-700">
                              {extensionPreview.isPermanent
                                ? 'Aktif Selamanya (Permanen)'
                                : `Aktif s/d ${new Date(
                                    extensionPreview.estimatedUntil
                                  ).toLocaleString('id-ID')}`}
                            </span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Buyer Info Form */}
                  <div className="rounded-2xl bg-white border border-slate-200 p-4 space-y-3">
                    <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                      <CreditCard className="w-4 h-4 text-blue-600" />
                      <span>2. Data Pemesan &amp; Metode Pembayaran</span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          Nama Lengkap Pemesan *
                        </label>
                        <input
                          type="text"
                          required
                          maxLength={80}
                          value={buyerName}
                          onChange={(e) => setBuyerName(e.target.value)}
                          placeholder="Nama Anda"
                          className="w-full min-h-[38px] px-3 py-1.5 text-xs border border-slate-300 rounded-xl bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          No. WhatsApp / Email Anda *
                        </label>
                        <input
                          type="text"
                          required
                          maxLength={80}
                          value={buyerContact}
                          onChange={(e) => setBuyerContact(e.target.value)}
                          placeholder="0812xxx atau email@perusahaan.com"
                          className="w-full min-h-[38px] px-3 py-1.5 text-xs border border-slate-300 rounded-xl bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          Nama Perusahaan / Cabang (Opsional)
                        </label>
                        <input
                          type="text"
                          maxLength={80}
                          value={buyerCompany}
                          onChange={(e) => setBuyerCompany(e.target.value)}
                          placeholder="PT / Toko / Cabang"
                          className="w-full min-h-[38px] px-3 py-1.5 text-xs border border-slate-300 rounded-xl bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          Metode Pembayaran
                        </label>
                        <select
                          value={paymentMethod}
                          onChange={(e) =>
                            setPaymentMethod(e.target.value as ActivationPaymentMethod)
                          }
                          className="w-full min-h-[38px] px-2.5 py-1.5 text-xs border border-slate-300 rounded-xl bg-white"
                        >
                          {PAYMENT_METHODS.map((pm) => (
                            <option key={pm.id} value={pm.id}>
                              {pm.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Catatan Tambahan (Opsional)
                      </label>
                      <input
                        type="text"
                        maxLength={240}
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        placeholder="Catatan khusus untuk Develover"
                        className="w-full min-h-[38px] px-3 py-1.5 text-xs border border-slate-300 rounded-xl bg-white"
                      />
                    </div>
                  </div>
                </>
              )}

              <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-800 text-xs font-bold cursor-pointer"
                >
                  Tutup
                </button>
                {selectedPlan && (
                  <button
                    type="submit"
                    disabled={submitting}
                    className="min-h-[44px] px-5 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 disabled:opacity-50 text-white text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer shadow-sm"
                  >
                    <ShoppingBag className="w-4 h-4" />
                    <span>
                      {submitting
                        ? 'Membuat Pesanan...'
                        : `Pesan Kode Aktivasi (${formatIdrCurrency(
                            activeQuote?.finalPrice ?? 0
                          )})`}
                    </span>
                  </button>
                )}
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
