import {
  ActivityLogActionKind,
  ActivityLogCategory,
  ActivityLogFilter,
  ActivityLogListResponse,
  ActivityLogSeverity,
  FinanceWorkspaceId,
} from '../types';
import {
  auditFetch,
  executeApiWithFallback,
  getAttendanceAdminToken,
  getClientAuditLocation,
  getFinanceAdminToken,
  HttpApiError,
} from './apiClient';
import {
  clientClearActivityLogs,
  clientFetchActivityLogs,
  clientRecordActivity,
} from './clientFallbackStore';

export type ExportPrintActivityAction =
  | 'print_warning_letter'
  | 'print_attendance_matrix'
  | 'export_attendance_excel'
  | 'export_payroll_excel'
  | 'export_finance_excel'
  | 'export_finance_pdf'
  | 'export_finance_csv'
  | 'print_finance_report'
  | 'export_report_csv'
  | 'print_schedule'
  | 'export_guide_pdf'
  | 'print_guide_book';

export type ClientActivityAction =
  | ExportPrintActivityAction
  | 'client_navigation_view'
  | 'client_theme_changed'
  | 'client_font_changed'
  | 'client_feature_gate_blocked'
  | 'client_backup_downloaded'
  | 'client_modal_opened';

export async function fetchActivityLogs(
  token: string,
  filter: ActivityLogFilter = {}
): Promise<ActivityLogListResponse> {
  const params = new URLSearchParams();
  if (filter.search?.trim()) params.set('search', filter.search.trim());
  if (filter.category && filter.category !== 'all') params.set('category', filter.category);
  if (filter.actionKind && filter.actionKind !== 'all') {
    params.set('actionKind', filter.actionKind);
  }
  if (filter.severity && filter.severity !== 'all') params.set('severity', filter.severity);
  if (filter.actorRole && filter.actorRole !== 'all') params.set('actorRole', filter.actorRole);
  if (filter.financeWorkspaceId && filter.financeWorkspaceId !== 'all') {
    params.set('financeWorkspaceId', filter.financeWorkspaceId);
  }
  if (filter.startDate) params.set('startDate', filter.startDate);
  if (filter.endDate) params.set('endDate', filter.endDate);
  if (filter.limit !== undefined) params.set('limit', String(filter.limit));
  if (filter.offset !== undefined) params.set('offset', String(filter.offset));

  const qs = params.toString();
  const url = qs ? `/api/activity-logs?${qs}` : '/api/activity-logs';

  try {
    return await executeApiWithFallback<ActivityLogListResponse>(
      () =>
        auditFetch(url, {
          headers: {
            'X-Admin-Token': token,
            'X-Attendance-Token': token,
            'X-Finance-Token': token,
          },
        }),
      () => clientFetchActivityLogs(token, filter)
    );
  } catch (err) {
    if (err instanceof HttpApiError && (err.status === 401 || err.status === 403)) {
      throw new Error(err.message);
    }
    throw err;
  }
}

export async function clearActivityLogs(
  token: string,
  pin: string
): Promise<{ ok: boolean; clearedCount: number }> {
  return executeApiWithFallback<{ ok: boolean; clearedCount: number }>(
    () =>
      auditFetch('/api/activity-logs', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          'X-Admin-Token': token,
          'X-Attendance-Token': token,
          'X-Finance-Token': token,
        },
        body: JSON.stringify({ pin }),
      }),
    () => clientClearActivityLogs(token, pin)
  );
}

export function recordClientActivity(payload: {
  action: ClientActivityAction;
  summary: string;
  category?: ActivityLogCategory;
  actionKind?: ActivityLogActionKind;
  severity?: ActivityLogSeverity;
  locationContext?: string;
  entityType?: string;
  entityId?: string;
  entityLabel?: string;
  financeWorkspaceId?: FinanceWorkspaceId;
  metadata?: Record<string, unknown>;
}): void {
  const attToken = getAttendanceAdminToken() || '';
  const finToken = getFinanceAdminToken() || '';
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (attToken) headers['X-Attendance-Token'] = attToken;
  if (finToken) headers['X-Finance-Token'] = finToken;
  if (attToken || finToken) headers['X-Admin-Token'] = attToken || finToken;

  const locationContext = payload.locationContext || getClientAuditLocation();

  void executeApiWithFallback<{ ok: boolean }>(
    () =>
      auditFetch(
        '/api/activity-logs',
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            ...payload,
            locationContext,
          }),
        },
        locationContext
      ),
    async () => {
      await clientRecordActivity({
        ...payload,
        locationContext,
        attendanceToken: attToken,
        financeToken: finToken,
      });
      return { ok: true };
    }
  ).catch(() => undefined);
}

export function recordExportPrintActivity(payload: {
  action: ExportPrintActivityAction;
  summary: string;
  entityType?: string;
  entityId?: string;
  entityLabel?: string;
  financeWorkspaceId?: FinanceWorkspaceId;
  locationContext?: string;
  metadata?: Record<string, unknown>;
}): void {
  const actionKind: ActivityLogActionKind = payload.action.startsWith('print_')
    ? 'print'
    : 'export';
  recordClientActivity({
    ...payload,
    category: 'ekspor_cetak',
    actionKind,
    severity: 'info',
  });
}
