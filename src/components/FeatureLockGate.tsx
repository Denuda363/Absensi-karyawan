import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Infinity as InfinityIcon,
  KeyRound,
  Lock,
  Mail,
  MessageCircle,
  MessageSquareMore,
  RefreshCw,
  ShieldAlert,
  ShoppingBag,
  Sparkles,
  Ticket,
  X,
} from 'lucide-react';
import {
  buildWhatsAppChatUrl,
  computePlanPriceBreakdown,
  DEFAULT_ACTIVATION_PRICING_PLANS,
  FeatureAccessSnapshot,
  formatIdrCurrency,
  getAppActiveStatusSummary,
  LOCKABLE_FEATURES,
  LockableFeatureKey,
  resolveDeveloperContact,
  TrackedActivationOrderItem,
} from '../types';
import {
  loadLocalSavedBuyerOrders,
  redeemFeatureVoucher,
  trackActivationOrders,
} from '../services/featureLockService';
import { BuyActivationModal } from './BuyActivationModal';

interface FeatureLockGateProps {
  featureKey?: LockableFeatureKey | null;
  featureAccess?: FeatureAccessSnapshot | null;
  nowTick?: number;
  onUnlocked: (nextAccess: FeatureAccessSnapshot) => void;
  onOpenBuyModal?: (preferredFeatureKey?: LockableFeatureKey | null) => void;
}

export const FeatureLockGate: React.FC<FeatureLockGateProps> = ({
  featureKey = null,
  featureAccess = null,
  nowTick,
  onUnlocked,
  onOpenBuyModal,
}) => {
  const meta = featureKey
    ? LOCKABLE_FEATURES.find((f) => f.key === featureKey)
    : undefined;
  const [codeInput, setCodeInput] = useState<string>('');
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [copiedContact, setCopiedContact] = useState<'email' | 'wa' | null>(null);
  const [embeddedBuyOpen, setEmbeddedBuyOpen] = useState<boolean>(false);
  const [trackedOrders, setTrackedOrders] = useState<TrackedActivationOrderItem[]>([]);
  const [trackingLoading, setTrackingLoading] = useState<boolean>(false);

  const refreshSavedOrderStatuses = useCallback(async () => {
    const saved = loadLocalSavedBuyerOrders();
    if (saved.length === 0) {
      setTrackedOrders([]);
      return;
    }
    setTrackingLoading(true);
    try {
      const res = await trackActivationOrders({
        items: saved.map((s) => ({
          orderCode: s.orderCode,
          claimToken: s.claimToken,
        })),
      });
      setTrackedOrders(res.orders || []);
    } catch {
      // ignore offline check
    } finally {
      setTrackingLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshSavedOrderStatuses();
  }, [refreshSavedOrderStatuses, featureAccess?.updatedAt]);

  const hasPendingOrder = useMemo(
    () => trackedOrders.some((o) => o.status === 'pending'),
    [trackedOrders]
  );

  useEffect(() => {
    if (!hasPendingOrder) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refreshSavedOrderStatuses();
      }
    }, 5_000);
    return () => window.clearInterval(timer);
  }, [hasPendingOrder, refreshSavedOrderStatuses]);

  const readyIssuedOrder = useMemo(
    () =>
      trackedOrders.find(
        (o) =>
          o.status === 'issued' &&
          o.voucherStatus === 'active' &&
          Boolean(o.issuedVoucherCode)
      ) ?? null,
    [trackedOrders]
  );

  const pendingOrder = useMemo(
    () => trackedOrders.find((o) => o.status === 'pending') ?? null,
    [trackedOrders]
  );

  const appActiveSummary = useMemo(
    () => getAppActiveStatusSummary(featureAccess, featureKey ?? null, nowTick ?? Date.now()),
    [featureAccess, featureKey, nowTick]
  );

  const developerContact = useMemo(
    () => resolveDeveloperContact(featureAccess),
    [featureAccess]
  );
  const whatsappUrl = buildWhatsAppChatUrl(developerContact.whatsapp);

  const startingPlanPrice = useMemo(() => {
    const rawPlans =
      featureAccess?.pricingPlans !== undefined
        ? featureAccess.pricingPlans
        : DEFAULT_ACTIVATION_PRICING_PLANS;
    const activePlans = rawPlans.filter((p) => p.active);
    if (activePlans.length === 0) return null;
    const minPrice = Math.min(
      ...activePlans.map((p) => computePlanPriceBreakdown(p).priceAfterPlanDiscount)
    );
    return minPrice;
  }, [featureAccess]);

  const topPublicPromo = useMemo(
    () => (featureAccess?.promos || []).find((p) => p.active && p.isPublic) || null,
    [featureAccess]
  );

  const handleOpenBuyStore = () => {
    if (onOpenBuyModal) {
      onOpenBuyModal(featureKey ?? null);
    } else {
      setEmbeddedBuyOpen(true);
    }
  };

  const handleCopyContact = async (kind: 'email' | 'wa', value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedContact(kind);
      window.setTimeout(() => {
        setCopiedContact((prev) => (prev === kind ? null : prev));
      }, 1800);
    } catch {
      // ignore clipboard restrictions
    }
  };

  const redeemCodeValue = async (rawCode: string) => {
    const clean = rawCode.trim().toUpperCase();
    if (!clean || submitting) return;
    setSubmitting(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await redeemFeatureVoucher(
        featureKey
          ? { code: clean, featureKey }
          : { code: clean }
      );
      setSuccessMsg(
        `Berhasil! Voucher ${res.redeemedVoucher.code} aktif (${res.durationLabel}).`
      );
      setCodeInput('');
      void refreshSavedOrderStatuses();
      window.setTimeout(() => {
        onUnlocked(res.featureAccess);
      }, 450);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Kode voucher tidak valid atau sudah pernah dipakai.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await redeemCodeValue(codeInput);
  };

  return (
    <div className="min-h-[62vh] flex items-center justify-center p-2 sm:p-6">
      <div className="surface-3d w-full max-w-lg rounded-3xl overflow-hidden border border-slate-200 bg-white shadow-xl">
        <div className="bg-gradient-to-br from-[#090F1D] via-[#121D36] to-[#1E1B4B] px-6 py-6 text-white relative overflow-hidden">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-16 -right-12 w-48 h-48 rounded-full bg-amber-400/15 blur-2xl"
          />
          <div className="relative flex items-center gap-3.5">
            <div className="icon-cube-3d w-12 h-12 rounded-2xl bg-gradient-to-br from-amber-400 to-orange-500 text-slate-950 flex items-center justify-center shrink-0">
              <Lock className="w-6 h-6" />
            </div>
            <div>
              <div className="text-[11px] font-mono uppercase tracking-widest text-amber-300 font-semibold">
                {featureKey ? 'Fitur Terkunci' : 'Aktivasi Aplikasi'}
              </div>
              <h2 className="font-display text-lg font-bold text-white leading-snug">
                {meta?.label || 'Aktivasi Masa Aktif Aplikasi'}
              </h2>
            </div>
          </div>
          <p className="relative mt-3 text-xs text-slate-300 leading-relaxed">
            {meta?.description ||
              'Masukkan kode aktivasi / voucher berjangka atau permanen untuk memperpanjang masa aktif fitur aplikasi.'}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="p-5 sm:p-6 space-y-4">
          {/* App Active Period Info */}
          <div className="p-3 rounded-xl bg-slate-900 text-white flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs">
              {appActiveSummary.tone === 'permanen' || appActiveSummary.tone === 'full' ? (
                <InfinityIcon className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : (
                <Clock className="w-4 h-4 text-amber-300 shrink-0" />
              )}
              <span className="text-slate-300 font-medium">Masa Aktif Aplikasi:</span>
            </div>
            <span className="font-mono text-xs font-bold text-amber-300 tabular-nums text-right">
              {appActiveSummary.shortLabel}
            </span>
          </div>

          <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 leading-relaxed space-y-2">
            <div className="flex items-start gap-2.5">
              <MessageSquareMore className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div className="space-y-1.5 min-w-0 flex-1">
                <div className="font-bold text-amber-950">
                  Hubungi Develover untuk mendapatkan Kode Aktivasi.
                </div>

                {(whatsappUrl || developerContact.whatsapp || developerContact.email) && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    {developerContact.whatsapp && (
                      <div className="inline-flex items-center rounded-lg overflow-hidden border border-emerald-600/20 bg-emerald-600 text-white">
                        {whatsappUrl ? (
                          <a
                            href={whatsappUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-bold hover:bg-emerald-700 transition-colors"
                          >
                            <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                            <span>WA: {developerContact.whatsapp}</span>
                          </a>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-bold">
                            <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                            <span>WA: {developerContact.whatsapp}</span>
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            void handleCopyContact('wa', developerContact.whatsapp)
                          }
                          aria-label="Salin nomor WhatsApp Develover"
                          className="px-2 py-1 bg-emerald-700/80 hover:bg-emerald-800 text-white cursor-pointer"
                        >
                          {copiedContact === 'wa' ? (
                            <Check className="w-3 h-3" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                        </button>
                      </div>
                    )}

                    {developerContact.email && (
                      <div className="inline-flex items-center rounded-lg overflow-hidden border border-indigo-600/20 bg-indigo-600 text-white">
                        <a
                          href={`mailto:${developerContact.email}`}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-bold hover:bg-indigo-700 transition-colors"
                        >
                          <Mail className="w-3.5 h-3.5 shrink-0" />
                          <span>{developerContact.email}</span>
                        </a>
                        <button
                          type="button"
                          onClick={() =>
                            void handleCopyContact('email', developerContact.email)
                          }
                          aria-label="Salin email Develover"
                          className="px-2 py-1 bg-indigo-700/80 hover:bg-indigo-800 text-white cursor-pointer"
                        >
                          {copiedContact === 'email' ? (
                            <Check className="w-3 h-3" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {developerContact.note && (
                  <div className="text-[11px] font-medium text-amber-900">
                    {developerContact.note}
                  </div>
                )}
              </div>
            </div>
            <div className="flex items-start gap-2.5 text-[11.5px] text-slate-700 pt-1 border-t border-amber-200/70">
              <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>
                Masukkan <strong className="text-slate-900">Kode Aktivasi</strong> berjangka
                (per detik, per menit, per jam, harian, mingguan, bulanan, tahunan) atau
                permanen. Setiap kode hanya berlaku{' '}
                <strong className="text-slate-900">1 kali pakai</strong>.
              </span>
            </div>
          </div>

          {readyIssuedOrder && readyIssuedOrder.issuedVoucherCode && (
            <div className="p-3.5 rounded-xl bg-emerald-50 border-2 border-emerald-400 space-y-2.5 shadow-xs">
              <div className="flex items-start justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="text-xs font-extrabold text-emerald-950 flex items-center gap-1.5">
                    <Sparkles className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>Kode Aktivasi Pesanan Anda Sudah Terbit!</span>
                  </div>
                  <div className="text-[11px] text-emerald-900">
                    Pesanan <strong className="font-mono">{readyIssuedOrder.orderCode}</strong> ({readyIssuedOrder.planName} · {readyIssuedOrder.durationLabel})
                  </div>
                </div>
                <span className="px-2 py-0.5 rounded bg-white border border-emerald-300 font-mono text-xs font-extrabold text-emerald-950">
                  {readyIssuedOrder.issuedVoucherCode}
                </span>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void redeemCodeValue(readyIssuedOrder.issuedVoucherCode!)}
                className="w-full min-h-[42px] px-4 py-2 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 disabled:opacity-50 text-white text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer shadow-xs"
              >
                <KeyRound className="w-4 h-4" />
                <span>
                  {submitting ? 'Mengaktifkan...' : 'Klik Aktivasi Sekarang'}
                </span>
              </button>
            </div>
          )}

          {!readyIssuedOrder && pendingOrder && (
            <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-200 flex items-center justify-between gap-2 text-xs text-indigo-950">
              <div className="min-w-0">
                <span className="font-bold">Pesanan {pendingOrder.orderCode}</span>{' '}
                sedang menunggu kode aktivasi diterbitkan Develover.
              </div>
              <button
                type="button"
                disabled={trackingLoading}
                onClick={() => void refreshSavedOrderStatuses()}
                className="px-2.5 py-1 rounded-lg bg-white border border-indigo-200 hover:bg-indigo-100 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
              >
                <RefreshCw
                  className={`w-3 h-3 ${trackingLoading ? 'animate-spin' : ''}`}
                />
                <span>Cek Status</span>
              </button>
            </div>
          )}

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <span>{successMsg}</span>
            </div>
          )}

          <div>
            <label
              htmlFor="feature-voucher-code-input"
              className="block text-xs font-bold text-slate-700 mb-1.5"
            >
              Masukkan Kode Aktivasi / Voucher
            </label>
            <div className="relative">
              <Ticket className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                id="feature-voucher-code-input"
                type="text"
                autoComplete="off"
                value={codeInput}
                onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
                placeholder="KP-XXXX-XXXX-XXXX"
                className="w-full min-h-[46px] pl-10 pr-4 py-2.5 text-sm font-mono font-bold uppercase tracking-wider border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
            </div>
          </div>

          <div className="pt-1 space-y-2">
            <button
              type="submit"
              disabled={submitting || !codeInput.trim()}
              className="btn-3d-primary w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-gradient-to-b from-blue-600 to-blue-700 hover:from-blue-500 hover:to-blue-600 disabled:opacity-50 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <KeyRound className="w-4 h-4" />
              <span>{submitting ? 'Memverifikasi Kode...' : 'Aktifkan Fitur Sekarang'}</span>
            </button>

            <button
              type="button"
              onClick={handleOpenBuyStore}
              className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer shadow-xs"
            >
              <ShoppingBag className="w-4 h-4 shrink-0" />
              <span>
                Beli Kode Aktivasi dari Develover
                {startingPlanPrice !== null ? ` (Mulai ${formatIdrCurrency(startingPlanPrice)})` : ''}
              </span>
            </button>

            {topPublicPromo && (
              <div className="px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-[11px] font-semibold text-emerald-900 flex items-center justify-center gap-1.5 text-center">
                <Sparkles className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>
                  Promo Aktif: <strong className="font-mono">{topPublicPromo.code}</strong> —{' '}
                  {topPublicPromo.discountType === 'percent'
                    ? `Diskon ${topPublicPromo.discountValue}%`
                    : `Potongan ${formatIdrCurrency(topPublicPromo.discountValue)}`}
                </span>
              </div>
            )}
          </div>
        </form>
      </div>

      {embeddedBuyOpen && !onOpenBuyModal && (
        <BuyActivationModal
          open={embeddedBuyOpen}
          featureAccess={featureAccess}
          preferredFeatureKey={featureKey}
          nowTick={nowTick}
          onClose={() => {
            setEmbeddedBuyOpen(false);
            void refreshSavedOrderStatuses();
          }}
          onFeatureAccessUpdated={(next) => {
            setEmbeddedBuyOpen(false);
            onUnlocked(next);
          }}
        />
      )}
    </div>
  );
};

interface VoucherRedeemModalProps {
  open: boolean;
  featureKey?: LockableFeatureKey | null;
  featureAccess?: FeatureAccessSnapshot | null;
  nowTick?: number;
  onClose: () => void;
  onUnlocked: (nextAccess: FeatureAccessSnapshot) => void;
  onOpenBuyModal?: (preferredFeatureKey?: LockableFeatureKey | null) => void;
}

export const VoucherRedeemModal: React.FC<VoucherRedeemModalProps> = ({
  open,
  featureKey = null,
  featureAccess = null,
  nowTick,
  onClose,
  onUnlocked,
  onOpenBuyModal,
}) => {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 no-print"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-md relative"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Tutup jendela aktivasi kode"
          className="absolute top-3 right-3 z-20 min-h-[36px] min-w-[36px] rounded-xl bg-black/30 hover:bg-black/50 text-white flex items-center justify-center cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
        <FeatureLockGate
          featureKey={featureKey}
          featureAccess={featureAccess}
          nowTick={nowTick}
          onOpenBuyModal={(key) => {
            if (onOpenBuyModal) {
              onClose();
              onOpenBuyModal(key ?? null);
            }
          }}
          onUnlocked={(next) => {
            onUnlocked(next);
            onClose();
          }}
        />
      </div>
    </div>
  );
};
