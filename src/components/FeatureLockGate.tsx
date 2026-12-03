import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BadgePercent,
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
  ShieldAlert,
  ShoppingBag,
  Ticket,
  X,
} from 'lucide-react';
import {
  buildWhatsAppChatUrl,
  calculateActivationPriceQuote,
  FeatureAccessSnapshot,
  formatIdrCurrency,
  getAppActiveStatusSummary,
  LOCKABLE_FEATURES,
  LockableFeatureKey,
  resolveDeveloperContact,
} from '../types';
import { redeemFeatureVoucher } from '../services/featureLockService';
import { BuyActivationModal } from './BuyActivationModal';

interface FeatureLockGateProps {
  featureKey?: LockableFeatureKey | null;
  featureAccess?: FeatureAccessSnapshot | null;
  nowTick?: number;
  defaultCompanyName?: string;
  onOpenBuyModal?: () => void;
  onUnlocked: (nextAccess: FeatureAccessSnapshot) => void;
}

export const FeatureLockGate: React.FC<FeatureLockGateProps> = ({
  featureKey = null,
  featureAccess = null,
  nowTick,
  defaultCompanyName = '',
  onOpenBuyModal,
  onUnlocked,
}) => {
  const meta = featureKey
    ? LOCKABLE_FEATURES.find((f) => f.key === featureKey)
    : undefined;
  const [codeInput, setCodeInput] = useState<string>('');
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [copiedContact, setCopiedContact] = useState<'email' | 'wa' | null>(null);
  const [buyModalOpen, setBuyModalOpen] = useState<boolean>(false);

  const appActiveSummary = useMemo(
    () => getAppActiveStatusSummary(featureAccess, featureKey ?? null, nowTick ?? Date.now()),
    [featureAccess, featureKey, nowTick]
  );

  const developerContact = useMemo(
    () => resolveDeveloperContact(featureAccess),
    [featureAccess]
  );
  const whatsappUrl = buildWhatsAppChatUrl(developerContact.whatsapp);

  const pricingSummary = useMemo(() => {
    const activePlans = (featureAccess?.pricingPlans || []).filter((p) => p.active);
    const activePromos = (featureAccess?.promos || []).filter((p) => p.active && p.isPublic);
    let minPrice: number | null = null;
    for (const pl of activePlans) {
      const q = calculateActivationPriceQuote(pl);
      if (minPrice === null || q.priceAfterPlanDiscount < minPrice) {
        minPrice = q.priceAfterPlanDiscount;
      }
    }
    return {
      planCount: activePlans.length,
      promoCount: activePromos.length,
      minPrice,
    };
  }, [featureAccess?.pricingPlans, featureAccess?.promos]);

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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!codeInput.trim() || submitting) return;
    setSubmitting(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await redeemFeatureVoucher(
        featureKey
          ? { code: codeInput.trim(), featureKey }
          : { code: codeInput.trim() }
      );
      setSuccessMsg(
        `Berhasil! Voucher ${res.redeemedVoucher.code} aktif (${res.durationLabel}).`
      );
      setCodeInput('');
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

          <button
            type="submit"
            disabled={submitting || !codeInput.trim()}
            className="btn-3d-primary w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-gradient-to-b from-blue-600 to-blue-700 hover:from-blue-500 hover:to-blue-600 disabled:opacity-50 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <KeyRound className="w-4 h-4" />
            <span>{submitting ? 'Memverifikasi Kode...' : 'Aktifkan Fitur Sekarang'}</span>
          </button>

          {/* Direct Storefront Trigger: Beli Kode Aktivasi dari Develover */}
          <div className="pt-2 border-t border-slate-100 space-y-2">
            <button
              type="button"
              onClick={() => {
                if (onOpenBuyModal) {
                  onOpenBuyModal();
                } else {
                  setBuyModalOpen(true);
                }
              }}
              className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-gradient-to-b from-emerald-600 to-emerald-700 hover:from-emerald-500 hover:to-emerald-600 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer shadow-sm"
            >
              <ShoppingBag className="w-4 h-4 shrink-0" />
              <span>Beli Kode Aktivasi dari Develover</span>
            </button>
            {(pricingSummary.minPrice !== null || pricingSummary.promoCount > 0) && (
              <div className="flex flex-wrap items-center justify-center gap-2 text-[11px] text-slate-600">
                {pricingSummary.minPrice !== null && (
                  <span>
                    Mulai{' '}
                    <strong className="font-mono text-emerald-700">
                      {formatIdrCurrency(pricingSummary.minPrice)}
                    </strong>
                  </span>
                )}
                {pricingSummary.promoCount > 0 && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-50 border border-indigo-200 text-indigo-800 font-bold">
                    <BadgePercent className="w-3 h-3" />
                    <span>{pricingSummary.promoCount} Promo Diskon Aktif</span>
                  </span>
                )}
              </div>
            )}
          </div>
        </form>
      </div>

      {!onOpenBuyModal && (
        <BuyActivationModal
          open={buyModalOpen}
          onClose={() => setBuyModalOpen(false)}
          featureKey={featureKey}
          featureAccess={featureAccess}
          defaultCompanyName={defaultCompanyName}
          onSwitchToRedeem={() => setBuyModalOpen(false)}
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
  defaultCompanyName?: string;
  onOpenBuyModal?: () => void;
  onClose: () => void;
  onUnlocked: (nextAccess: FeatureAccessSnapshot) => void;
}

export const VoucherRedeemModal: React.FC<VoucherRedeemModalProps> = ({
  open,
  featureKey = null,
  featureAccess = null,
  nowTick,
  defaultCompanyName = '',
  onOpenBuyModal,
  onClose,
  onUnlocked,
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
          defaultCompanyName={defaultCompanyName}
          onOpenBuyModal={onOpenBuyModal}
          onUnlocked={(next) => {
            onUnlocked(next);
            onClose();
          }}
        />
      </div>
    </div>
  );
};
