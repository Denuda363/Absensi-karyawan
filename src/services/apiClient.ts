export class BackendUnavailableError extends Error {
  constructor(message = 'Server backend API tidak tersedia.') {
    super(message);
    this.name = 'BackendUnavailableError';
  }
}

export interface HttpApiErrorMeta {
  retryAfterSeconds?: number;
  lockedUntil?: number;
  remainingAttempts?: number;
  maxAttempts?: number;
}

export class HttpApiError extends Error {
  status: number;
  retryAfterSeconds?: number;
  lockedUntil?: number;
  remainingAttempts?: number;
  maxAttempts?: number;
  constructor(status: number, message: string, meta?: HttpApiErrorMeta) {
    super(message);
    this.name = 'HttpApiError';
    this.status = status;
    this.retryAfterSeconds = meta?.retryAfterSeconds;
    this.lockedUntil = meta?.lockedUntil;
    this.remainingAttempts = meta?.remainingAttempts;
    this.maxAttempts = meta?.maxAttempts;
  }
}

let clientDirectModeActive = false;

import {
  ActivityLogAppMode,
  ActivityLogDeviceType,
  FinanceWorkspaceAccess,
} from '../types';

let activeAttendanceAdminToken: string | null = null;
let activeFinanceAdminToken: string | null = null;
let activeFinanceWorkspace: FinanceWorkspaceAccess | null = null;
let activeClientAuditLocation = 'Aplikasi Utama';

export function setClientAuditLocation(location: string): void {
  const clean = String(location || '').trim().slice(0, 120);
  if (clean) {
    activeClientAuditLocation = clean;
  }
}

export function getClientAuditLocation(): string {
  return activeClientAuditLocation;
}

export interface ClientAuditDeviceMeta {
  deviceType: ActivityLogDeviceType;
  osName: string;
  browserName: string;
  appMode: ActivityLogAppMode;
  screenResolution?: string;
  deviceSummary: string;
  userAgent: string;
}

export function detectClientAuditMeta(): ClientAuditDeviceMeta {
  const ua =
    typeof navigator !== 'undefined' && navigator.userAgent
      ? navigator.userAgent
      : 'Browser Client';
  let browserName = 'Browser';
  if (/Edg\//i.test(ua)) browserName = 'Microsoft Edge';
  else if (/SamsungBrowser/i.test(ua)) browserName = 'Samsung Internet';
  else if (/OPR\//i.test(ua) || /Opera/i.test(ua)) browserName = 'Opera';
  else if (/Chrome\//i.test(ua) && !/Chromium/i.test(ua)) browserName = 'Google Chrome';
  else if (/Firefox\//i.test(ua)) browserName = 'Mozilla Firefox';
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browserName = 'Safari';

  let osName = 'Perangkat Web';
  if (/Windows NT/i.test(ua)) osName = 'Windows';
  else if (/Android/i.test(ua)) osName = 'Android';
  else if (/iPhone|iPad|iPod/i.test(ua)) osName = 'iOS';
  else if (/Mac OS X/i.test(ua)) osName = 'macOS';
  else if (/Linux/i.test(ua)) osName = 'Linux';

  let deviceType: ActivityLogDeviceType = 'desktop';
  if (/iPad|Tablet|PlayBook|Silk/i.test(ua)) {
    deviceType = 'tablet';
  } else if (/Mobile|Android|iPhone|iPod|BlackBerry|IEMobile/i.test(ua)) {
    deviceType = 'mobile';
  } else if (!ua || ua === 'Browser Client') {
    deviceType = 'unknown';
  }

  let appMode: ActivityLogAppMode = 'web';
  try {
    if (typeof window !== 'undefined') {
      const standaloneMedia =
        typeof window.matchMedia === 'function' &&
        (window.matchMedia('(display-mode: standalone)').matches ||
          window.matchMedia('(display-mode: minimal-ui)').matches);
      const iosStandalone = Boolean(
        (window.navigator as unknown as { standalone?: boolean })?.standalone
      );
      if (standaloneMedia || iosStandalone) {
        appMode = 'pwa';
      }
    }
  } catch {
    // ignore media query error
  }

  let screenResolution: string | undefined;
  try {
    if (typeof window !== 'undefined' && window.screen?.width && window.screen?.height) {
      screenResolution = `${window.screen.width}x${window.screen.height}`;
    } else if (typeof window !== 'undefined' && window.innerWidth && window.innerHeight) {
      screenResolution = `${window.innerWidth}x${window.innerHeight}`;
    }
  } catch {
    // ignore screen inspection error
  }

  const deviceSummary = `${browserName} · ${osName}${appMode === 'pwa' ? ' (PWA)' : ''}`;
  return {
    deviceType,
    osName,
    browserName,
    appMode,
    screenResolution,
    deviceSummary,
    userAgent: ua,
  };
}

export function getClientAuditHeaders(locationOverride?: string): Record<string, string> {
  const meta = detectClientAuditMeta();
  const loc = String(locationOverride || activeClientAuditLocation || '').trim().slice(0, 120);
  const headers: Record<string, string> = {
    'X-Client-App-Mode': meta.appMode,
  };
  if (loc) headers['X-Client-Location'] = loc;
  if (meta.screenResolution) headers['X-Client-Screen'] = meta.screenResolution;
  return headers;
}

export function auditFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
  locationOverride?: string
): Promise<Response> {
  const auditHeaders = getClientAuditHeaders(locationOverride);
  const merged = new Headers(init?.headers || {});
  for (const [k, v] of Object.entries(auditHeaders)) {
    if (!merged.has(k) && v) {
      merged.set(k, v);
    }
  }
  return fetch(input, {
    ...init,
    headers: merged,
  });
}

export function setAttendanceAdminToken(token: string | null): void {
  activeAttendanceAdminToken = token && token.trim() ? token.trim() : null;
}

export function getAttendanceAdminToken(): string | null {
  return activeAttendanceAdminToken;
}

export function setFinanceAdminToken(token: string | null): void {
  activeFinanceAdminToken = token && token.trim() ? token.trim() : null;
}

export function getFinanceAdminToken(): string | null {
  return activeFinanceAdminToken;
}

export function setActiveFinanceWorkspace(ws: FinanceWorkspaceAccess | null): void {
  activeFinanceWorkspace = ws;
}

export function getActiveFinanceWorkspace(): FinanceWorkspaceAccess | null {
  return activeFinanceWorkspace;
}

export function clearAllAdminTokens(): void {
  activeAttendanceAdminToken = null;
  activeFinanceAdminToken = null;
  activeFinanceWorkspace = null;
}

export function isClientDirectModeActive(): boolean {
  return clientDirectModeActive;
}

export function enableClientDirectMode(): void {
  clientDirectModeActive = true;
}

export function resetClientDirectMode(): void {
  clientDirectModeActive = false;
}

function looksLikeHtmlOrNonJson(text: string, contentType: string): boolean {
  const trimmed = text.trimStart().toLowerCase();
  if (
    trimmed.startsWith('<!doctype') ||
    trimmed.startsWith('<html') ||
    trimmed.startsWith('<head') ||
    trimmed.startsWith('<body') ||
    trimmed.startsWith('<')
  ) {
    return true;
  }
  if (contentType.includes('text/html') || contentType.includes('application/xhtml')) {
    return true;
  }
  return false;
}

export async function parseApiJsonResponse<T>(res: Response): Promise<T> {
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const rawText = await res.text();

  if (looksLikeHtmlOrNonJson(rawText, contentType)) {
    throw new BackendUnavailableError(
      'Endpoint API mengembalikan halaman HTML alih-alih JSON.'
    );
  }

  if (!rawText.trim()) {
    if (res.ok) {
      throw new BackendUnavailableError('Respons API kosong tanpa payload JSON.');
    }
    if (res.status === 404 || res.status === 405 || res.status >= 502) {
      throw new BackendUnavailableError(`HTTP ${res.status}`);
    }
    throw new HttpApiError(res.status, `HTTP ${res.status}`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    if (res.ok || res.status === 404 || res.status === 405 || res.status >= 502) {
      throw new BackendUnavailableError('Respons API bukan JSON yang valid.');
    }
    throw new HttpApiError(res.status, `HTTP ${res.status}`);
  }

  if (!res.ok) {
    const errObj =
      parsed && typeof parsed === 'object'
        ? (parsed as {
            error?: unknown;
            retryAfterSeconds?: unknown;
            lockedUntil?: unknown;
            remainingAttempts?: unknown;
            maxAttempts?: unknown;
          })
        : {};
    const errMsg =
      typeof errObj.error === 'string' && errObj.error.trim()
        ? errObj.error
        : `HTTP ${res.status}`;
    throw new HttpApiError(res.status, errMsg, {
      retryAfterSeconds:
        typeof errObj.retryAfterSeconds === 'number' ? errObj.retryAfterSeconds : undefined,
      lockedUntil: typeof errObj.lockedUntil === 'number' ? errObj.lockedUntil : undefined,
      remainingAttempts:
        typeof errObj.remainingAttempts === 'number' ? errObj.remainingAttempts : undefined,
      maxAttempts: typeof errObj.maxAttempts === 'number' ? errObj.maxAttempts : undefined,
    });
  }

  return parsed as T;
}

export async function executeApiWithFallback<T>(
  requestFn: () => Promise<Response>,
  fallbackFn: () => Promise<T>
): Promise<T> {
  if (clientDirectModeActive) {
    return fallbackFn();
  }

  try {
    const res = await requestFn();
    return await parseApiJsonResponse<T>(res);
  } catch (err) {
    if (err instanceof BackendUnavailableError) {
      clientDirectModeActive = true;
      return fallbackFn();
    }
    if (err instanceof TypeError) {
      return fallbackFn();
    }
    throw err;
  }
}
