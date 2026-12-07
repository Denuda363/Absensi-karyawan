import {
  ActivationPaymentMethod,
  ActivationPriceQuote,
  ActivationPricingPlan,
  ActivationPromo,
  ActivationPurchaseOrder,
  DeveloperContactConfig,
  FeatureAccessSnapshot,
  FeatureUnlockGrant,
  FeatureVoucher,
  LockableFeatureKey,
  SuperuserFeatureControlSnapshot,
  TrackedActivationOrderItem,
  VoucherDurationUnit,
} from '../types';
import {
  auditFetch,
  executeApiWithFallback,
  getAttendanceAdminToken,
  getFinanceAdminToken,
} from './apiClient';
import { notifyLocalScopeMutation } from './realtimeService';
import { emitAppNotification } from './notificationCenterService';
import {
  clientCancelActivationPurchaseOrder,
  clientCreateActivationPurchaseOrder,
  clientCreateFeatureVouchers,
  clientDeleteActivationPricingPlan,
  clientDeleteActivationPromo,
  clientGetFeatureAccess,
  clientGetSuperuserFeatureControls,
  clientIssueVoucherForActivationOrder,
  clientQuoteActivationOrder,
  clientRedeemFeatureVoucher,
  clientRevokeFeatureVoucher,
  clientTerminateActiveUnlock,
  clientTrackActivationOrders,
  clientUpdateDeveloperContacts,
  clientUpdateFeatureLocks,
  clientUpsertActivationPricingPlan,
  clientUpsertActivationPromo,
} from './clientFallbackStore';

function pickSuperuserHeaders(explicitToken?: string | null): Record<string, string> {
  const token =
    explicitToken ||
    getAttendanceAdminToken() ||
    getFinanceAdminToken() ||
    '';
  return {
    'X-Attendance-Token': token,
    'X-Finance-Token': token,
    'X-Admin-Token': token,
  };
}

export async function fetchFeatureAccess(): Promise<FeatureAccessSnapshot> {
  return executeApiWithFallback<FeatureAccessSnapshot>(
    () => auditFetch('/api/feature-access'),
    () => clientGetFeatureAccess()
  );
}

export async function fetchSuperuserFeatureControls(
  adminToken?: string | null
): Promise<SuperuserFeatureControlSnapshot> {
  return executeApiWithFallback<SuperuserFeatureControlSnapshot>(
    () =>
      auditFetch('/api/superuser/feature-controls', {
        headers: pickSuperuserHeaders(adminToken),
      }),
    () =>
      clientGetSuperuserFeatureControls(
        adminToken || getAttendanceAdminToken() || getFinanceAdminToken() || ''
      )
  );
}

export async function updateSuperuserFeatureLocks(
  payload: {
    featureKeys?: LockableFeatureKey[];
    locked?: boolean;
    lockedFeatures?: Partial<Record<LockableFeatureKey, boolean>>;
  },
  adminToken?: string | null
): Promise<SuperuserFeatureControlSnapshot> {
  const res = await executeApiWithFallback<SuperuserFeatureControlSnapshot>(
    () =>
      auditFetch('/api/superuser/feature-locks', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...pickSuperuserHeaders(adminToken),
        },
        body: JSON.stringify(payload),
      }),
    () =>
      clientUpdateFeatureLocks(
        adminToken || getAttendanceAdminToken() || getFinanceAdminToken() || '',
        payload
      )
  );
  notifyLocalScopeMutation('security', 'feature_locks_updated');
  return res;
}

export async function updateSuperuserDeveloperContacts(
  payload: Partial<DeveloperContactConfig>,
  adminToken?: string | null
): Promise<{ ok: boolean; developerContact: DeveloperContactConfig; serverNow: string }> {
  const res = await executeApiWithFallback<{
    ok: boolean;
    developerContact: DeveloperContactConfig;
    serverNow: string;
  }>(
    () =>
      auditFetch('/api/superuser/developer-contacts', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...pickSuperuserHeaders(adminToken),
        },
        body: JSON.stringify(payload),
      }),
    () =>
      clientUpdateDeveloperContacts(
        adminToken || getAttendanceAdminToken() || getFinanceAdminToken() || '',
        payload
      )
  );
  notifyLocalScopeMutation('security', 'developer_contacts_updated');
  notifyLocalScopeMutation('attendance', 'developer_contacts_updated');
  return res;
}

export async function upsertSuperuserPricingPlan(
  payload: Partial<ActivationPricingPlan>,
  adminToken?: string | null
): Promise<{
  ok: boolean;
  plan: ActivationPricingPlan;
  pricingPlans: ActivationPricingPlan[];
  serverNow: string;
}> {
  const res = await executeApiWithFallback<{
    ok: boolean;
    plan: ActivationPricingPlan;
    pricingPlans: ActivationPricingPlan[];
    serverNow: string;
  }>(
    () =>
      auditFetch('/api/superuser/pricing-plans', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...pickSuperuserHeaders(adminToken),
        },
        body: JSON.stringify(payload),
      }),
    () =>
      clientUpsertActivationPricingPlan(
        adminToken || getAttendanceAdminToken() || getFinanceAdminToken() || '',
        payload
      )
  );
  notifyLocalScopeMutation('security', 'pricing_plan_updated');
  return res;
}

export async function deleteSuperuserPricingPlan(
  planId: string,
  adminToken?: string | null
): Promise<{ ok: boolean; pricingPlans: ActivationPricingPlan[]; serverNow: string }> {
  const res = await executeApiWithFallback<{
    ok: boolean;
    pricingPlans: ActivationPricingPlan[];
    serverNow: string;
  }>(
    () =>
      auditFetch(`/api/superuser/pricing-plans/${encodeURIComponent(planId)}`, {
        method: 'DELETE',
        headers: pickSuperuserHeaders(adminToken),
      }),
    () =>
      clientDeleteActivationPricingPlan(
        adminToken || getAttendanceAdminToken() || getFinanceAdminToken() || '',
        planId
      )
  );
  notifyLocalScopeMutation('security', 'pricing_plan_deleted');
  return res;
}

export async function upsertSuperuserPromo(
  payload: Partial<ActivationPromo>,
  adminToken?: string | null
): Promise<{ ok: boolean; promo: ActivationPromo; promos: ActivationPromo[]; serverNow: string }> {
  const res = await executeApiWithFallback<{
    ok: boolean;
    promo: ActivationPromo;
    promos: ActivationPromo[];
    serverNow: string;
  }>(
    () =>
      auditFetch('/api/superuser/promos', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...pickSuperuserHeaders(adminToken),
        },
        body: JSON.stringify(payload),
      }),
    () =>
      clientUpsertActivationPromo(
        adminToken || getAttendanceAdminToken() || getFinanceAdminToken() || '',
        payload
      )
  );
  notifyLocalScopeMutation('security', 'promo_updated');
  return res;
}

export async function deleteSuperuserPromo(
  promoId: string,
  adminToken?: string | null
): Promise<{ ok: boolean; promos: ActivationPromo[]; serverNow: string }> {
  const res = await executeApiWithFallback<{
    ok: boolean;
    promos: ActivationPromo[];
    serverNow: string;
  }>(
    () =>
      auditFetch(`/api/superuser/promos/${encodeURIComponent(promoId)}`, {
        method: 'DELETE',
        headers: pickSuperuserHeaders(adminToken),
      }),
    () =>
      clientDeleteActivationPromo(
        adminToken || getAttendanceAdminToken() || getFinanceAdminToken() || '',
        promoId
      )
  );
  notifyLocalScopeMutation('security', 'promo_deleted');
  return res;
}

export async function fetchActivationPriceQuote(payload: {
  planId: string;
  promoCode?: string;
}): Promise<{ ok: boolean; quote: ActivationPriceQuote; serverNow: string }> {
  return executeApiWithFallback<{
    ok: boolean;
    quote: ActivationPriceQuote;
    serverNow: string;
  }>(
    () =>
      auditFetch('/api/activation-orders/quote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }),
    () => clientQuoteActivationOrder(payload)
  );
}

export async function createActivationPurchaseOrder(payload: {
  planId: string;
  promoCode?: string;
  buyerName: string;
  buyerContact: string;
  buyerCompany?: string;
  paymentMethod: ActivationPaymentMethod;
  notes?: string;
}): Promise<{
  ok: boolean;
  order: ActivationPurchaseOrder;
  quote: ActivationPriceQuote;
  serverNow: string;
}> {
  const res = await executeApiWithFallback<{
    ok: boolean;
    order: ActivationPurchaseOrder;
    quote: ActivationPriceQuote;
    serverNow: string;
  }>(
    () =>
      auditFetch('/api/activation-orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }),
    () => clientCreateActivationPurchaseOrder(payload)
  );
  notifyLocalScopeMutation('security', 'activation_order_created');
  return res;
}

const BUYER_TRACKED_ORDERS_KEY = 'kp_buyer_orders_v1';

export interface LocalSavedBuyerOrderRef {
  orderCode: string;
  claimToken: string;
  planName: string;
  durationLabel: string;
  finalPrice: number;
  buyerName?: string;
  buyerCompany?: string;
  buyerContact: string;
  createdAt: string;
}

export function loadLocalSavedBuyerOrders(): LocalSavedBuyerOrderRef[] {
  try {
    const raw = localStorage.getItem(BUYER_TRACKED_ORDERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is LocalSavedBuyerOrderRef =>
          Boolean(
            item &&
              typeof item === 'object' &&
              typeof item.orderCode === 'string' &&
              item.orderCode.trim() &&
              typeof item.claimToken === 'string' &&
              item.claimToken.trim()
          )
      )
      .slice(0, 20);
  } catch {
    return [];
  }
}

export function saveLocalBuyerOrderRef(
  order: Pick<
    ActivationPurchaseOrder,
    | 'orderCode'
    | 'claimToken'
    | 'planName'
    | 'durationLabel'
    | 'finalPrice'
    | 'buyerName'
    | 'buyerCompany'
    | 'buyerContact'
    | 'createdAt'
  >
): LocalSavedBuyerOrderRef[] {
  if (!order.orderCode || !order.claimToken) {
    return loadLocalSavedBuyerOrders();
  }
  const existing = loadLocalSavedBuyerOrders();
  const nextEntry: LocalSavedBuyerOrderRef = {
    orderCode: order.orderCode,
    claimToken: order.claimToken,
    planName: order.planName,
    durationLabel: order.durationLabel,
    finalPrice: order.finalPrice,
    buyerName: order.buyerName || undefined,
    buyerCompany: order.buyerCompany || undefined,
    buyerContact: order.buyerContact,
    createdAt: order.createdAt || new Date().toISOString(),
  };
  const merged = [
    nextEntry,
    ...existing.filter((x) => x.orderCode.toUpperCase() !== nextEntry.orderCode.toUpperCase()),
  ].slice(0, 20);
  try {
    localStorage.setItem(BUYER_TRACKED_ORDERS_KEY, JSON.stringify(merged));
  } catch {
    // ignore storage errors
  }
  return merged;
}

export function removeLocalBuyerOrderRef(orderCode: string): LocalSavedBuyerOrderRef[] {
  const codeNorm = String(orderCode || '').trim().toUpperCase();
  const next = loadLocalSavedBuyerOrders().filter(
    (x) => x.orderCode.toUpperCase() !== codeNorm
  );
  try {
    localStorage.setItem(BUYER_TRACKED_ORDERS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  return next;
}

export async function trackActivationOrders(payload: {
  items?: { orderCode: string; claimToken: string }[];
  lookup?: { orderCode: string; buyerContact: string };
}): Promise<{
  ok: boolean;
  orders: TrackedActivationOrderItem[];
  lookupError: string | null;
  serverNow: string;
}> {
  return executeApiWithFallback<{
    ok: boolean;
    orders: TrackedActivationOrderItem[];
    lookupError: string | null;
    serverNow: string;
  }>(
    () =>
      auditFetch('/api/activation-orders/track', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }),
    () => clientTrackActivationOrders(payload)
  );
}

export async function issueVoucherForSuperuserOrder(
  orderId: string,
  adminToken?: string | null
): Promise<{
  ok: boolean;
  order: ActivationPurchaseOrder;
  voucher: FeatureVoucher;
  purchaseOrders: ActivationPurchaseOrder[];
  vouchers: FeatureVoucher[];
  serverNow: string;
}> {
  const res = await executeApiWithFallback<{
    ok: boolean;
    order: ActivationPurchaseOrder;
    voucher: FeatureVoucher;
    purchaseOrders: ActivationPurchaseOrder[];
    vouchers: FeatureVoucher[];
    serverNow: string;
  }>(
    () =>
      auditFetch(`/api/superuser/activation-orders/${encodeURIComponent(orderId)}/issue-voucher`, {
        method: 'POST',
        headers: pickSuperuserHeaders(adminToken),
      }),
    () =>
      clientIssueVoucherForActivationOrder(
        adminToken || getAttendanceAdminToken() || getFinanceAdminToken() || '',
        orderId
      )
  );
  notifyLocalScopeMutation('security', 'activation_order_issued');
  return res;
}

export async function cancelSuperuserActivationOrder(
  orderId: string,
  reason?: string,
  adminToken?: string | null
): Promise<{
  ok: boolean;
  order: ActivationPurchaseOrder;
  purchaseOrders: ActivationPurchaseOrder[];
  promos: ActivationPromo[];
  serverNow: string;
}> {
  const res = await executeApiWithFallback<{
    ok: boolean;
    order: ActivationPurchaseOrder;
    purchaseOrders: ActivationPurchaseOrder[];
    promos: ActivationPromo[];
    serverNow: string;
  }>(
    () =>
      auditFetch(`/api/superuser/activation-orders/${encodeURIComponent(orderId)}/cancel`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...pickSuperuserHeaders(adminToken),
        },
        body: JSON.stringify({ reason }),
      }),
    () =>
      clientCancelActivationPurchaseOrder(
        adminToken || getAttendanceAdminToken() || getFinanceAdminToken() || '',
        orderId,
        reason
      )
  );
  notifyLocalScopeMutation('security', 'activation_order_cancelled');
  return res;
}

export async function createSuperuserVouchers(
  payload: {
    targetMode: 'all' | 'selected';
    featureKeys: LockableFeatureKey[];
    durationUnit: VoucherDurationUnit;
    durationValue: number;
    label?: string;
    count?: number;
  },
  adminToken?: string | null
): Promise<{ created: FeatureVoucher[]; vouchers: FeatureVoucher[]; serverNow: string }> {
  const res = await executeApiWithFallback<{
    created: FeatureVoucher[];
    vouchers: FeatureVoucher[];
    serverNow: string;
  }>(
    () =>
      auditFetch('/api/superuser/vouchers', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...pickSuperuserHeaders(adminToken),
        },
        body: JSON.stringify(payload),
      }),
    () =>
      clientCreateFeatureVouchers(
        adminToken || getAttendanceAdminToken() || getFinanceAdminToken() || '',
        payload
      )
  );
  notifyLocalScopeMutation('security', 'vouchers_created');
  return res;
}

export async function revokeSuperuserVoucher(
  voucherId: string,
  adminToken?: string | null
): Promise<{
  ok: boolean;
  voucher: FeatureVoucher;
  vouchers: FeatureVoucher[];
  activeUnlocks?: Record<string, FeatureUnlockGrant>;
  clearedRunning?: number;
  serverNow: string;
}> {
  const res = await executeApiWithFallback<{
    ok: boolean;
    voucher: FeatureVoucher;
    vouchers: FeatureVoucher[];
    activeUnlocks?: Record<string, FeatureUnlockGrant>;
    clearedRunning?: number;
    serverNow: string;
  }>(
    () =>
      auditFetch(`/api/superuser/vouchers/${encodeURIComponent(voucherId)}/revoke`, {
        method: 'POST',
        headers: pickSuperuserHeaders(adminToken),
      }),
    () =>
      clientRevokeFeatureVoucher(
        adminToken || getAttendanceAdminToken() || getFinanceAdminToken() || '',
        voucherId
      )
  );
  notifyLocalScopeMutation('security', 'voucher_revoked');
  return res;
}

export async function terminateSuperuserActiveUnlock(
  payload: { featureKey?: string; voucherCode?: string; allRunning?: boolean },
  adminToken?: string | null
): Promise<{
  ok: boolean;
  terminatedCount: number;
  activeUnlocks: Record<string, FeatureUnlockGrant>;
  vouchers: FeatureVoucher[];
  serverNow: string;
}> {
  const res = await executeApiWithFallback<{
    ok: boolean;
    terminatedCount: number;
    activeUnlocks: Record<string, FeatureUnlockGrant>;
    vouchers: FeatureVoucher[];
    serverNow: string;
  }>(
    () =>
      auditFetch('/api/superuser/active-unlocks/terminate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...pickSuperuserHeaders(adminToken),
        },
        body: JSON.stringify(payload),
      }),
    () =>
      clientTerminateActiveUnlock(
        adminToken || getAttendanceAdminToken() || getFinanceAdminToken() || '',
        payload
      )
  );
  notifyLocalScopeMutation('security', 'active_unlock_terminated');
  return res;
}

export async function redeemFeatureVoucher(payload: {
  code: string;
  featureKey?: LockableFeatureKey;
}): Promise<{
  ok: boolean;
  redeemedVoucher: FeatureVoucher;
  durationLabel: string;
  featureAccess: FeatureAccessSnapshot;
}> {
  const attToken = getAttendanceAdminToken() || '';
  const finToken = getFinanceAdminToken() || '';
  const res = await executeApiWithFallback<{
    ok: boolean;
    redeemedVoucher: FeatureVoucher;
    durationLabel: string;
    featureAccess: FeatureAccessSnapshot;
  }>(
    () =>
      auditFetch('/api/feature-vouchers/redeem', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(attToken ? { 'X-Attendance-Token': attToken } : {}),
          ...(finToken ? { 'X-Finance-Token': finToken } : {}),
        },
        body: JSON.stringify(payload),
      }),
    () => clientRedeemFeatureVoucher(payload)
  );
  notifyLocalScopeMutation('security', 'voucher_redeemed');
  emitAppNotification({
    title: 'Voucher Aktivasi Berhasil',
    message: `Kode ${res.redeemedVoucher.code} aktif (${res.durationLabel}).`,
    module: 'sistem',
    severity: 'success',
    actionType: 'voucher_redeemed',
  });
  return res;
}
