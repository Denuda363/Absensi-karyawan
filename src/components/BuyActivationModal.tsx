import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivePeriodWarningSettings,
  ActivationPaymentMethod,
  ActivationPriceQuote,
  ActivationPricingPlan,
  ActivationPromo,
  ActivationPurchaseOrder,
  buildWhatsAppChatUrl,
  calculateActivationPriceQuote,
  FeatureAccessSnapshot,
  formatIdrCurrency,
  formatVoucherDurationLabel,
  LockableFeatureKey,
  resolveDeveloperContact,
} from '../types';
import {
  quoteActivationOrder,
  submitActivationPurchaseOrder,
} from '../services/featureLockService';
import {
  AlertTriangle,
  BadgePercent,
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Mail,
  MessageCircle,
  ShoppingBag,
  Sparkles,
  Tag,
  Ticket,
  X,
} from 'lucide-react';

interface BuyActivationModalProps {
  open: boolean;
  onClose: () => void;
  featureKey?: LockableFeatureKey | null;
  featureAccess?: FeatureAccessSnapshot | null;
  defaultCompanyName?: string;
  warningSettings?: Partial<ActivePeriodWarningSettings> | null;
  onSwitchToRedeem?: () => void;
}

const PAYMENT_OPTIONS: {
  id: ActivationPaymentMethod;
  label: string;
  hint: string;
}[] = [
  {
    id: 'whatsapp_manual',
    label: 'Konfirmasi WhatsApp Develover',
    hint: 'Kirim pesanan & bukti bayar langsung ke WA Develover',
  },
  {
    id: 'transfer_bank',
    label: 'Transfer Bank Manual',
    hint: 'Minta nomor rekening tujuan melalui kontak Develover',
  },
  {
    id: 'email_manual',
    label: 'Konfirmasi via Email Resmi',
    hint: 'Kirim detail tagihan & permintaan kode via Email',
  },
];

export const BuyActivationModal: React.FC<BuyActivationModalProps> = ({
  open,
  onClose,
  featureKey = null,
  featureAccess = null,
  defaultCompanyName = '',
  warningSettings = null,
  onSwitchToRedeem,
}) => {
  const activePlans = useMemo(() => {
    const raw = (featureAccess?.pricingPlans || []).filter((p) => p.active);
    return [...raw].sort((a, b) => (a.sortOrder ?? 99) - (b.sortOrder ?? 99));
  }, [featureAccess?.pricingPlans]);

  const publicPromos = useMemo(() => {
    return (featureAccess?.promos || []).filter((p) => p.active && p.isPublic);
  }, [featureAccess?.promos]);

  const developerContact = useMemo(
    () => resolveDeveloperContact(featureAccess, warningSettings),
    [featureAccess, warningSettings]
  );

  const [selectedPlanId, setSelectedPlanId] = useState<string>('');
  const [promoCodeInput, setPromoCodeInput] = useState<string>('');
  const [appliedPromoCode, setAppliedPromoCode] = useState<string>('');
  const [appliedPromo, setAppliedPromo] = useState<ActivationPromo | null>(null);
  const [serverQuote, setServerQuote] = useState<ActivationPriceQuote | null>(null);
  const [promoMessage, setPromoMessage] = useState<{
    kind: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [checkingPromo, setCheckingPromo] = useState<boolean>(false);

  const [buyerName, setBuyerName] = useState<string>('');
  const [buyerContact, setBuyerContact] = useState<string>('');
  const [buyerCompany, setBuyerCompany] = useState<string>(defaultCompanyName);
  const [paymentMethod, setPaymentMethod] =
    useState<ActivationPaymentMethod>('whatsapp_manual');
  const [notes, setNotes] = useState<string>('');
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [createdOrder, setCreatedOrder] = useState<ActivationPurchaseOrder | null>(null);
  const [copiedInvoice, setCopiedInvoice] = useState<boolean>(false);

  useEffect(() => {
    if (!open) return;
    if (defaultCompanyName && !buyerCompany) {
      setBuyerCompany(defaultCompanyName);
    }
    if (activePlans.length > 0 && !activePlans.some((p) => p.id === selectedPlanId)) {
      const preferred =
        activePlans.find((p) =>
          featureKey ? p.targetMode === 'all' || p.featureKeys.includes(featureKey) : true
        ) || activePlans[0];
      setSelectedPlanId(preferred.id);
    }
  }, [open, activePlans, selectedPlanId, featureKey, defaultCompanyName, buyerCompany]);

  const selectedPlan: ActivationPricingPlan | null = useMemo(
    () => activePlans.find((p) => p.id === selectedPlanId) || activePlans[0] || null,
    [activePlans, selectedPlanId]
  );

  // Local instant preview quote; when a promo is verified via API, prefer serverQuote
  const effectiveQuote: ActivationPriceQuote | null = useMemo(() => {
    if (!selectedPlan) return null;
    if (serverQuote && appliedPromoCode) {
      return serverQuote;
    }
    return calculateActivationPriceQuote(selectedPlan, appliedPromo);
  }, [selectedPlan, serverQuote, appliedPromoCode, appliedPromo]);

  if (!open) return null;

  const handleApplyPromo = async (codeOverride?: string) => {
    if (!selectedPlan) return;
    const code = (codeOverride ?? promoCodeInput).trim().toUpperCase();
    if (!code) {
      setAppliedPromoCode('');
      setAppliedPromo(null);
      setServerQuote(null);
      setPromoMessage(null);
      return;
    }
    setPromoCodeInput(code);
    setCheckingPromo(true);
    setPromoMessage(null);
    try {
      const res = await quoteActivationOrder({ planId: selectedPlan.id, promoCode: code });
      if (res.quote.promoApplied && res.promo) {
        setAppliedPromoCode(res.promo.code);
        setAppliedPromo(res.promo);
        setServerQuote(res.quote);
        setPromoMessage({
          kind: 'ok',
          text: `Promo ${res.promo.code} diterapkan! Hemat ${formatIdrCurrency(
            res.quote.promoDiscountAmount
          )}.`,
        });
      } else {
        setAppliedPromoCode('');
        setAppliedPromo(null);
        setServerQuote(null);
        setPromoMessage({
          kind: 'err',
          text: res.quote.promoError || 'Kode promo tidak dapat digunakan untuk paket ini.',
        });
      }
    } catch (err) {
      setAppliedPromoCode('');
      setAppliedPromo(null);
      setServerQuote(null);
      setPromoMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Kode promo tidak ditemukan.',
      });
    } finally {
      setCheckingPromo(false);
    }
  };

  const handlePlanSelect = (planId: string) => {
    setSelectedPlanId(planId);
    setServerQuote(null);
    if (appliedPromoCode) {
      void (async () => {
        try {
          const res = await quoteActivationOrder({ planId, promoCode: appliedPromoCode });
          if (res.quote.promoApplied && res.promo) {
            setAppliedPromo(res.promo);
            setServerQuote(res.quote);
            setPromoMessage({
              kind: 'ok',
              text: `Promo ${res.promo.code} aktif! Hemat ${formatIdrCurrency(
                res.quote.promoDiscountAmount
              )}.`,
            });
          } else {
            setAppliedPromoCode('');
            setAppliedPromo(null);
            setPromoMessage({
              kind: 'err',
              text: res.quote.promoError || 'Promo tidak berlaku untuk paket yang dipilih.',
            });
          }
        } catch {
          setAppliedPromoCode('');
          setAppliedPromo(null);
        }
      })();
    }
  };

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPlan || submitting) return;
    if (!buyerName.trim()) {
      setSubmitError('Masukkan nama pemesan terlebih dahulu.');
      return;
    }
    if (!buyerContact.trim()) {
      setSubmitError('Masukkan No. WhatsApp atau Email Anda untuk pengiriman kode.');
      return;
    }
    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await submitActivationPurchaseOrder({
        planId: selectedPlan.id,
        promoCode: appliedPromoCode || undefined,
        buyerName: buyerName.trim(),
        buyerContact: buyerContact.trim(),
        buyerCompany: buyerCompany.trim(),
        paymentMethod,
        notes: notes.trim(),
      });
      setCreatedOrder(res.order);
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : 'Gagal mengirim pesanan pembelian kode.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const buildOrderMessage = (order: ActivationPurchaseOrder): string => {
    const lines = [
      `Halo Develover, saya ingin membeli Kode Aktivasi Aplikasi:`,
      `No. Pesanan: ${order.orderCode}`,
      `Paket: ${order.planName} (${order.durationLabel})`,
      `Harga Normal: ${formatIdrCurrency(order.basePrice)}`,
    ];
    if (order.planDiscountAmount > 0) {
      lines.push(`Diskon Paket: -${formatIdrCurrency(order.planDiscountAmount)}`);
    }
    if (order.promoDiscountAmount > 0 && order.promoCode) {
      lines.push(
        `Kode Promo (${order.promoCode}): -${formatIdrCurrency(order.promoDiscountAmount)}`
      );
    }
    lines.push(`Total Bayar: ${formatIdrCurrency(order.finalPrice)}`);
    lines.push(`Pemesan: ${order.buyerName}${order.buyerCompany ? ` (${order.buyerCompany})` : ''}`);
    lines.push(`Kontak Pemesan: ${order.buyerContact}`);
    if (order.notes) {
      lines.push(`Catatan: ${order.notes}`);
    }
    lines.push('Mohon konfirmasi pembayaran dan kirimkan Kode Voucher Aktivasi. Terima kasih.');
    return lines.join('\n');
  };

  const handleCopyInvoice = async (order: ActivationPurchaseOrder) => {
    try {
      await navigator.clipboard.writeText(buildOrderMessage(order));
      setCopiedInvoice(true);
      window.setTimeout(() => setCopiedInvoice(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const waBase = buildWhatsAppChatUrl(developerContact.whatsapp);

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 no-print"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-3xl max-h-[93dvh] rounded-t-3xl sm:rounded-2xl bg-slate-50 border border-slate-200 shadow-2xl flex flex-col overflow-hidden pb-safe"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sm:hidden pt-2.5 pb-1 flex justify-center bg-[#090F1D]">
          <div className="w-10 h-1 bg-slate-700 rounded-full" />
        </div>

        {/* Header */}
        <div className="bg-gradient-to-r from-[#090F1D] via-[#12203E] to-[#0F332D] px-5 py-4 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-emerald-400 to-teal-500 text-slate-950 flex items-center justify-center shrink-0">
              <ShoppingBag className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="text-[10.5px] font-mono uppercase tracking-widest text-emerald-300 font-bold">
                Pembelian Resmi dari Develover
              </div>
              <h2 className="font-display text-sm sm:text-base font-bold text-white truncate">
                Beli Kode Aktivasi &amp; Promo Spesial
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup jendela pembelian kode aktivasi"
            className="min-h-[38px] min-w-[38px] rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          {createdOrder ? (
            <div className="rounded-2xl bg-white border border-emerald-200 p-5 space-y-4 shadow-xs">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                  <CheckCircle2 className="w-6 h-6" />
                </div>
                <div>
                  <div className="text-xs font-mono font-bold text-emerald-700 uppercase">
                    Pesanan Tercatat · {createdOrder.orderCode}
                  </div>
                  <h3 className="font-display text-base font-bold text-slate-900">
                    Selesaikan Pembayaran dengan Develover
                  </h3>
                  <p className="text-xs text-slate-600 mt-1">
                    Pesanan Anda sudah masuk ke sistem. Klik tombol WhatsApp atau Email di bawah agar Develover segera mengirimkan Kode Voucher Aktivasi untuk paket <strong>{createdOrder.planName}</strong>.
                  </p>
                </div>
              </div>

              <div className="p-4 rounded-xl bg-slate-900 text-white space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-300">Paket Dipilih:</span>
                  <span className="font-bold">
                    {createdOrder.planName} ({createdOrder.durationLabel})
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-300">Harga Normal:</span>
                  <span className="font-mono">{formatIdrCurrency(createdOrder.basePrice)}</span>
                </div>
                {createdOrder.planDiscountAmount > 0 && (
                  <div className="flex justify-between text-rose-300">
                    <span>Diskon Paket:</span>
                    <span className="font-mono">
                      -{formatIdrCurrency(createdOrder.planDiscountAmount)}
                    </span>
                  </div>
                )}
                {createdOrder.promoDiscountAmount > 0 && (
                  <div className="flex justify-between text-emerald-300">
                    <span>Promo {createdOrder.promoCode}:</span>
                    <span className="font-mono">
                      -{formatIdrCurrency(createdOrder.promoDiscountAmount)}
                    </span>
                  </div>
                )}
                <div className="pt-2 border-t border-slate-700 flex justify-between text-sm font-extrabold text-amber-300">
                  <span>Total Pembayaran:</span>
                  <span className="font-mono">{formatIdrCurrency(createdOrder.finalPrice)}</span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                {waBase && (
                  <a
                    href={`${waBase}?text=${encodeURIComponent(
                      buildOrderMessage(createdOrder)
                    )}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[42px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-2 shadow-xs"
                  >
                    <MessageCircle className="w-4 h-4" />
                    <span>Kirim Pesanan via WhatsApp</span>
                  </a>
                )}

                {developerContact.email && (
                  <a
                    href={`mailto:${encodeURIComponent(
                      developerContact.email
                    )}?subject=${encodeURIComponent(
                      `Pembelian Kode Aktivasi ${createdOrder.orderCode}`
                    )}&body=${encodeURIComponent(buildOrderMessage(createdOrder))}`}
                    className="min-h-[42px] px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold inline-flex items-center gap-2 shadow-xs"
                  >
                    <Mail className="w-4 h-4" />
                    <span>Kirim Pesanan via Email</span>
                  </a>
                )}

                <button
                  type="button"
                  onClick={() => void handleCopyInvoice(createdOrder)}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
                >
                  {copiedInvoice ? (
                    <Check className="w-4 h-4 text-emerald-600" />
                  ) : (
                    <Copy className="w-4 h-4" />
                  )}
                  <span>{copiedInvoice ? 'Detail Disalin' : 'Salin Detail Pesanan'}</span>
                </button>
              </div>

              <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setCreatedOrder(null);
                  }}
                  className="text-xs font-semibold text-slate-600 hover:text-slate-900 underline cursor-pointer"
                >
                  Buat Pesanan Lainnya
                </button>

                {onSwitchToRedeem ? (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onSwitchToRedeem();
                    }}
                    className="min-h-[40px] px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-500 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <KeyRound className="w-4 h-4" />
                    <span>Sudah Dapat Kode? Masukkan Voucher</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onClose}
                    className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold cursor-pointer"
                  >
                    Selesai
                  </button>
                )}
              </div>
            </div>
          ) : activePlans.length === 0 ? (
            <div className="rounded-2xl bg-white border border-amber-200 p-6 text-center space-y-3">
              <Sparkles className="w-8 h-8 text-amber-500 mx-auto" />
              <div className="text-sm font-bold text-slate-900">
                Paket Harga Belum Ditampilkan
              </div>
              <p className="text-xs text-slate-600 max-w-md mx-auto">
                Superuser belum mengaktifkan paket harga di etalase. Silakan hubungi Develover secara langsung lewat WhatsApp atau Email untuk memesan Kode Aktivasi.
              </p>
              <div className="flex flex-wrap justify-center gap-2 pt-2">
                {waBase && (
                  <a
                    href={waBase}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[38px] px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <MessageCircle className="w-4 h-4" />
                    <span>WA: {developerContact.whatsapp}</span>
                  </a>
                )}
                {developerContact.email && (
                  <a
                    href={`mailto:${developerContact.email}`}
                    className="min-h-[38px] px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <Mail className="w-4 h-4" />
                    <span>{developerContact.email}</span>
                  </a>
                )}
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmitOrder} className="space-y-5">
              {/* Public Promo Banner Strip */}
              {publicPromos.length > 0 && (
                <div className="rounded-2xl bg-gradient-to-r from-indigo-50 via-amber-50 to-emerald-50 border border-indigo-200 p-3.5 space-y-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-indigo-950">
                    <BadgePercent className="w-4 h-4 text-indigo-600 shrink-0" />
                    <span>Promo Diskon Aktif Saat Ini — Klik untuk Pakai:</span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {publicPromos.map((pr) => {
                      const activeChip = appliedPromoCode === pr.code;
                      return (
                        <button
                          key={pr.id}
                          type="button"
                          onClick={() => void handleApplyPromo(pr.code)}
                          className={`px-3 py-1.5 rounded-xl border text-left text-xs transition-all cursor-pointer ${
                            activeChip
                              ? 'bg-indigo-700 text-white border-indigo-700 shadow-xs'
                              : 'bg-white text-slate-800 border-indigo-200 hover:border-indigo-400'
                          }`}
                        >
                          <div className="flex items-center gap-1.5 font-bold">
                            <span className="font-mono">{pr.code}</span>
                            <span>·</span>
                            <span>
                              Diskon{' '}
                              {pr.discountType === 'percent'
                                ? `${pr.discountValue}%`
                                : formatIdrCurrency(pr.discountValue)}
                            </span>
                          </div>
                          {pr.title && (
                            <div className="text-[10.5px] opacity-85 truncate max-w-[220px]">
                              {pr.title}
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Step 1: Pilih Paket Harga */}
              <div className="space-y-2">
                <div className="text-xs font-bold text-slate-800">
                  1. Pilih Paket Masa Aktif Kode Aktivasi
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {activePlans.map((plan) => {
                    const isSelected = selectedPlan?.id === plan.id;
                    const q = calculateActivationPriceQuote(plan);
                    return (
                      <button
                        key={plan.id}
                        type="button"
                        onClick={() => handlePlanSelect(plan.id)}
                        className={`p-4 rounded-2xl border text-left transition-all cursor-pointer relative ${
                          isSelected
                            ? 'bg-white border-emerald-600 ring-2 ring-emerald-500/30 shadow-md'
                            : 'bg-white border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="space-y-0.5 min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-sm font-bold text-slate-900">
                                {plan.name}
                              </span>
                              {plan.badge && (
                                <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-bold">
                                  {plan.badge}
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] font-semibold text-indigo-700">
                              {formatVoucherDurationLabel(plan.durationUnit, plan.durationValue)} ·{' '}
                              {plan.targetMode === 'all'
                                ? 'Semua Fitur'
                                : `${plan.featureKeys.length} Fitur Terpilih`}
                            </div>
                          </div>
                          <span
                            className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 ${
                              isSelected
                                ? 'bg-emerald-600 border-emerald-600 text-white'
                                : 'border-slate-300'
                            }`}
                          >
                            {isSelected && <Check className="w-3 h-3" />}
                          </span>
                        </div>

                        {plan.description && (
                          <p className="text-[11px] text-slate-500 mt-1.5 line-clamp-2">
                            {plan.description}
                          </p>
                        )}

                        <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-baseline justify-between gap-2">
                          <div className="flex items-baseline gap-2">
                            <span className="font-mono text-base font-extrabold text-emerald-700">
                              {formatIdrCurrency(q.priceAfterPlanDiscount)}
                            </span>
                            {q.planDiscountAmount > 0 && (
                              <span className="font-mono text-xs line-through text-slate-400">
                                {formatIdrCurrency(q.basePrice)}
                              </span>
                            )}
                          </div>
                          {q.planDiscountAmount > 0 && (
                            <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-800 text-[10px] font-bold">
                              Hemat{' '}
                              {plan.discountType === 'percent'
                                ? `${plan.discountValue}%`
                                : formatIdrCurrency(q.planDiscountAmount)}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Step 2: Kode Promo & Ringkasan Harga */}
              {selectedPlan && effectiveQuote && (
                <div className="rounded-2xl bg-white border border-slate-200 p-4 space-y-3">
                  <div className="flex flex-col sm:flex-row gap-2">
                    <div className="relative flex-1">
                      <Tag className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={promoCodeInput}
                        onChange={(e) => setPromoCodeInput(e.target.value.toUpperCase())}
                        placeholder="Punya Kode Promo? Ketik di sini (opsional)"
                        className="w-full min-h-[40px] pl-9 pr-3 py-1.5 text-xs font-mono font-bold uppercase border border-slate-300 rounded-xl bg-white"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={checkingPromo}
                      onClick={() => void handleApplyPromo()}
                      className="min-h-[40px] px-4 py-1.5 rounded-xl bg-indigo-700 hover:bg-indigo-800 disabled:opacity-50 text-white text-xs font-bold cursor-pointer shrink-0"
                    >
                      {checkingPromo ? 'Memeriksa...' : 'Cek & Pakai Promo'}
                    </button>
                  </div>

                  {promoMessage && (
                    <div
                      className={`p-2.5 rounded-xl text-xs flex items-center gap-2 ${
                        promoMessage.kind === 'ok'
                          ? 'bg-emerald-50 border border-emerald-200 text-emerald-900 font-semibold'
                          : 'bg-rose-50 border border-rose-200 text-rose-800'
                      }`}
                    >
                      {promoMessage.kind === 'ok' ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                      )}
                      <span>{promoMessage.text}</span>
                    </div>
                  )}

                  <div className="p-3.5 rounded-xl bg-slate-900 text-white text-xs space-y-1">
                    <div className="flex justify-between text-slate-300">
                      <span>Harga Paket ({selectedPlan.name}):</span>
                      <span className="font-mono">
                        {formatIdrCurrency(effectiveQuote.basePrice)}
                      </span>
                    </div>
                    {effectiveQuote.planDiscountAmount > 0 && (
                      <div className="flex justify-between text-rose-300">
                        <span>Diskon Bawaan Paket:</span>
                        <span className="font-mono">
                          -{formatIdrCurrency(effectiveQuote.planDiscountAmount)}
                        </span>
                      </div>
                    )}
                    {effectiveQuote.promoApplied && effectiveQuote.promoDiscountAmount > 0 && (
                      <div className="flex justify-between text-emerald-300">
                        <span>Diskon Kode Promo ({appliedPromoCode}):</span>
                        <span className="font-mono">
                          -{formatIdrCurrency(effectiveQuote.promoDiscountAmount)}
                        </span>
                      </div>
                    )}
                    <div className="pt-2 border-t border-slate-700 flex justify-between text-sm font-extrabold text-amber-300">
                      <span>Total Bayar:</span>
                      <span className="font-mono">
                        {formatIdrCurrency(effectiveQuote.finalPrice)}
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {/* Step 3: Data Pemesan */}
              <div className="rounded-2xl bg-white border border-slate-200 p-4 space-y-3">
                <div className="text-xs font-bold text-slate-800">
                  2. Informasi Pemesan &amp; Pengiriman Kode
                </div>

                {submitError && (
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                    <span>{submitError}</span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Nama Pemesan *
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={80}
                      value={buyerName}
                      onChange={(e) => setBuyerName(e.target.value)}
                      placeholder="Nama lengkap Anda"
                      className="w-full min-h-[38px] px-3 py-1.5 text-xs border border-slate-300 rounded-xl bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      No. WhatsApp / Email Anda *
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={80}
                      value={buyerContact}
                      onChange={(e) => setBuyerContact(e.target.value)}
                      placeholder="0812xxxx atau email@perusahaan.com"
                      className="w-full min-h-[38px] px-3 py-1.5 text-xs border border-slate-300 rounded-xl bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Nama Perusahaan / Cabang
                    </label>
                    <input
                      type="text"
                      maxLength={80}
                      value={buyerCompany}
                      onChange={(e) => setBuyerCompany(e.target.value)}
                      placeholder="Nama instansi / perusahaan"
                      className="w-full min-h-[38px] px-3 py-1.5 text-xs border border-slate-300 rounded-xl bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Metode Konfirmasi Pembayaran
                    </label>
                    <select
                      value={paymentMethod}
                      onChange={(e) =>
                        setPaymentMethod(e.target.value as ActivationPaymentMethod)
                      }
                      className="w-full min-h-[38px] px-3 py-1.5 text-xs font-semibold border border-slate-300 rounded-xl bg-white"
                    >
                      {PAYMENT_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Catatan Tambahan (Opsional)
                  </label>
                  <input
                    type="text"
                    maxLength={180}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Misal: Mohon aktifkan untuk cabang pusat"
                    className="w-full min-h-[38px] px-3 py-1.5 text-xs border border-slate-300 rounded-xl bg-white"
                  />
                </div>
              </div>

              <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2.5 pt-1">
                {onSwitchToRedeem ? (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onSwitchToRedeem();
                    }}
                    className="min-h-[42px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Ticket className="w-4 h-4" />
                    <span>Sudah Punya Kode? Masukkan Voucher</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onClose}
                    className="min-h-[42px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold cursor-pointer"
                  >
                    Batal
                  </button>
                )}

                <button
                  type="submit"
                  disabled={submitting || !selectedPlan}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-gradient-to-b from-emerald-600 to-emerald-700 hover:from-emerald-500 hover:to-emerald-600 disabled:opacity-50 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer shadow-md"
                >
                  <ShoppingBag className="w-4 h-4" />
                  <span>
                    {submitting
                      ? 'Memproses Pesanan...'
                      : `Buat Pesanan · ${formatIdrCurrency(
                          effectiveQuote?.finalPrice || 0
                        )}`}
                  </span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
