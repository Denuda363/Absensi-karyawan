import {
  ActivationPaymentMethod,
  ActivationPriceQuote,
  ActivationPricingPlan,
  ActivationPromo,
  ActivationPurchaseOrder,
  DeveloperContactConfig,
  FeatureAccessSnapshot,
  FeatureVoucher,
  LockableFeatureKey,
  SuperuserFeatureControlSnapshot,
  VoucherDurationUnit,
} from '../types';
import {
  executeApiWithFallback,
  getAttendanceAdminToken,
  getFinanceAdminToken,
} from './apiClient';
import { notifyLocalScopeMutation } from './realtimeService';
import { emitAppNotification } from './notificationCenterService';
import {
  clientCancelActivationOrder,
  clientCreateFeatureVouchers,
  clientDeletePricingPlan,
  clientDeletePromo,
  clientGetFeatureAccess,
  clientGetSuperuserFeatureControls,
  clientIssueVoucherForOrder,
  clientQuoteActivationOrder,
  clientRedeemFeatureVoucher,
  clientRevokeFeatureVoucher,
  clientSavePricingPlan,
  clientSavePromo,
  clientSubmitActivationOrder,
  clientUpdateDeveloperContacts,
  clientUpdateFeatureLocks,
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
    () => fetch('/api/feature-access'),
    () => clientGetFeatureAccess()
  );
}

export async function fetchSuperuserFeatureControls(
  adminToken?: string | null
): Promise<SuperuserFeatureControlSnapshot> {
  return executeApiWithFallback<SuperuserFeatureControlSnapshot>(
    () =>
      fetch('/api/superuser/feature-controls', {
        headers: pickSuperuserHeaders(adminToken),
      }),
    () => clientGetSuperuserFeatureControls(adminToken || getAttendanceAdminToken() || getFinanceAdminToken() || '')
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
      fetch('/api/superuser/feature-locks', {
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
      fetch('/api/superuser/developer-contacts', {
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
      fetch('/api/superuser/vouchers', {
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
): Promise<{ ok: boolean; voucher: FeatureVoucher; vouchers: FeatureVoucher[]; serverNow: string }> {
  const res = await executeApiWithFallback<{
    ok: boolean;
    voucher: FeatureVoucher;
    vouchers: FeatureVoucher[];
    serverNow: string;
  }>(
    () =>
      fetch(`/api/superuser/vouchers/${encodeURIComponent(voucherId)}/revoke`, {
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
      fetch('/api/feature-vouchers/redeem', {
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

export async function saveSuperuserPricingPlan(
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
      fetch('/api/superuser/pricing-plans', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...pickSuperuserHeaders(adminToken),
        },
        body: JSON.stringify(payload),
      }),
    () =>
      clientSavePricingPlan(
        adminToken || getAttendanceAdminToken() || getFinanceAdminToken() || '',
        payload
      )
  );
  notifyLocalScopeMutation('security', 'pricing_plans_updated');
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
      fetch(`/api/superuser/pricing-plans/${encodeURIComponent(planId)}`, {
        method: 'DELETE',
        headers: pickSuperuserHeaders(adminToken),
      }),
    () =>
      clientDeletePricingPlan(
        adminToken || getAttendanceAdminToken() || getFinanceAdminToken() || '',
        planId
      )
  );
  notifyLocalScopeMutation('security', 'pricing_plans_updated');
  return res;
}

export async function saveSuperuserPromo(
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
      fetch('/api/superuser/promos', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...pickSuperuserHeaders(adminToken),
        },
        body: JSON.stringify(payload),
      }),
    () =>
      clientSavePromo(
        adminToken || getAttendanceAdminToken() || getFinanceAdminToken() || '',
        payload
      )
  );
  notifyLocalScopeMutation('security', 'promos_updated');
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
      fetch(`/api/superuser/promos/${encodeURIComponent(promoId)}`, {
        method: 'DELETE',
        headers: pickSuperuserHeaders(adminToken),
      }),
    () =>
      clientDeletePromo(
        adminToken || getAttendanceAdminToken() || getFinanceAdminToken() || '',
        promoId
      )
  );
  notifyLocalScopeMutation('security', 'promos_updated');
  return res;
}

export async function quoteActivationOrder(payload: {
  planId: string;
  promoCode?: string;
}): Promise<{
  ok: boolean;
  plan: ActivationPricingPlan;
  promo: ActivationPromo | null;
  quote: ActivationPriceQuote;
  serverNow: string;
}> {
  return executeApiWithFallback(
    () =>
      fetch('/api/activation-orders/quote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }),
    () => clientQuoteActivationOrder(payload)
  );
}

export async function submitActivationPurchaseOrder(payload: {
  planId: string;
  promoCode?: string;
  buyerName: string;
  buyerContact: string;
  buyerCompany?: string;
  paymentMethod: ActivationPaymentMethod;
  notes?: string;
}): Promise<{ ok: boolean; order: ActivationPurchaseOrder; serverNow: string }> {
  const res = await executeApiWithFallback<{
    ok: boolean;
    order: ActivationPurchaseOrder;
    serverNow: string;
  }>(
    () =>
      fetch('/api/activation-orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }),
    () => clientSubmitActivationOrder(payload)
  );
  notifyLocalScopeMutation('security', 'activation_order_created');
  return res;
}

export async function issueSuperuserVoucherForOrder(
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
      fetch(`/api/superuser/activation-orders/${encodeURIComponent(orderId)}/issue-voucher`, {
        method: 'POST',
        headers: pickSuperuserHeaders(adminToken),
      }),
    () =>
      clientIssueVoucherForOrder(
        adminToken || getAttendanceAdminToken() || getFinanceAdminToken() || '',
        orderId
      )
  );
  notifyLocalScopeMutation('security', 'order_voucher_issued');
  return res;
}

export async function cancelSuperuserActivationOrder(
  orderId: string,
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
      fetch(`/api/superuser/activation-orders/${encodeURIComponent(orderId)}/cancel`, {
        method: 'POST',
        headers: pickSuperuserHeaders(adminToken),
      }),
    () =>
      clientCancelActivationOrder(
        adminToken || getAttendanceAdminToken() || getFinanceAdminToken() || '',
        orderId
      )
  );
  notifyLocalScopeMutation('security', 'order_cancelled');
  return res;
}
