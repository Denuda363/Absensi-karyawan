import {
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
  clientCreateFeatureVouchers,
  clientGetFeatureAccess,
  clientGetSuperuserFeatureControls,
  clientRedeemFeatureVoucher,
  clientRevokeFeatureVoucher,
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
