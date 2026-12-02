import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Lock, Timer } from 'lucide-react';

export const PIN_MAX_ATTEMPTS = 3;
export const PIN_LOCKOUT_SECONDS = 10;

interface PinCooldownStoragePayload {
  lockedUntil: number;
  remainingAttempts: number | null;
}

function readStoredCooldown(storageKey: string): PinCooldownStoragePayload {
  if (typeof window === 'undefined') {
    return { lockedUntil: 0, remainingAttempts: null };
  }
  try {
    const raw = window.sessionStorage.getItem(`kp_pin_cd_${storageKey}`);
    if (!raw) return { lockedUntil: 0, remainingAttempts: null };
    const parsed = JSON.parse(raw) as Partial<PinCooldownStoragePayload>;
    const lockedUntil =
      typeof parsed.lockedUntil === 'number' && parsed.lockedUntil > Date.now()
        ? parsed.lockedUntil
        : 0;
    const remainingAttempts =
      lockedUntil > 0
        ? 0
        : typeof parsed.remainingAttempts === 'number'
          ? parsed.remainingAttempts
          : null;
    return { lockedUntil, remainingAttempts };
  } catch {
    return { lockedUntil: 0, remainingAttempts: null };
  }
}

function writeStoredCooldown(
  storageKey: string,
  payload: PinCooldownStoragePayload
): void {
  if (typeof window === 'undefined') return;
  try {
    if (payload.lockedUntil <= Date.now() && payload.remainingAttempts === null) {
      window.sessionStorage.removeItem(`kp_pin_cd_${storageKey}`);
    } else {
      window.sessionStorage.setItem(`kp_pin_cd_${storageKey}`, JSON.stringify(payload));
    }
  } catch {
    // ignore storage quota errors
  }
}

interface PinErrorMetaLike {
  status?: number;
  retryAfterSeconds?: number;
  lockedUntil?: number;
  remainingAttempts?: number;
  maxAttempts?: number;
  message?: string;
}

export function usePinCooldown(
  storageKey: string,
  options?: { onCooldownFinished?: () => void }
) {
  const initial = readStoredCooldown(storageKey);
  const [lockedUntil, setLockedUntil] = useState<number>(initial.lockedUntil);
  const [remainingAttempts, setRemainingAttempts] = useState<number | null>(
    initial.remainingAttempts
  );
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [justUnlocked, setJustUnlocked] = useState<boolean>(false);

  const onCooldownFinishedRef = useRef(options?.onCooldownFinished);
  onCooldownFinishedRef.current = options?.onCooldownFinished;
  const wasLockedRef = useRef<boolean>(initial.lockedUntil > Date.now());

  useEffect(() => {
    if (lockedUntil <= Date.now()) {
      if (wasLockedRef.current) {
        wasLockedRef.current = false;
        setLockedUntil(0);
        setRemainingAttempts(null);
        writeStoredCooldown(storageKey, { lockedUntil: 0, remainingAttempts: null });
        setJustUnlocked(true);
        onCooldownFinishedRef.current?.();
      }
      return;
    }

    wasLockedRef.current = true;
    setJustUnlocked(false);
    setNowMs(Date.now());

    const timer = window.setInterval(() => {
      const current = Date.now();
      setNowMs(current);
      if (current >= lockedUntil) {
        window.clearInterval(timer);
        wasLockedRef.current = false;
        setLockedUntil(0);
        setRemainingAttempts(null);
        writeStoredCooldown(storageKey, { lockedUntil: 0, remainingAttempts: null });
        setJustUnlocked(true);
        onCooldownFinishedRef.current?.();
      }
    }, 100);

    return () => window.clearInterval(timer);
  }, [lockedUntil, storageKey]);

  useEffect(() => {
    if (!justUnlocked) return;
    const clearNoticeTimer = window.setTimeout(() => {
      setJustUnlocked(false);
    }, 4500);
    return () => window.clearTimeout(clearNoticeTimer);
  }, [justUnlocked]);

  const remainingMs = Math.max(0, lockedUntil - nowMs);
  const remainingSeconds = remainingMs > 0 ? Math.ceil(remainingMs / 1000) : 0;
  const isLocked = remainingMs > 0;

  const registerPinError = useCallback(
    (err: unknown, fallbackMessage: string): string => {
      setJustUnlocked(false);
      const errObj =
        err && typeof err === 'object' ? (err as PinErrorMetaLike) : undefined;
      const message =
        err instanceof Error && err.message
          ? err.message
          : typeof errObj?.message === 'string' && errObj.message
            ? errObj.message
            : fallbackMessage;

      const retrySecs =
        typeof errObj?.retryAfterSeconds === 'number' && errObj.retryAfterSeconds > 0
          ? errObj.retryAfterSeconds
          : undefined;
      const errLockedUntil =
        typeof errObj?.lockedUntil === 'number' && errObj.lockedUntil > Date.now()
          ? errObj.lockedUntil
          : undefined;

      if (errLockedUntil || retrySecs || errObj?.status === 429) {
        const targetUntil =
          errLockedUntil ||
          Date.now() + (retrySecs || PIN_LOCKOUT_SECONDS) * 1000;
        wasLockedRef.current = true;
        setLockedUntil(targetUntil);
        setRemainingAttempts(0);
        setNowMs(Date.now());
        writeStoredCooldown(storageKey, {
          lockedUntil: targetUntil,
          remainingAttempts: 0,
        });
        return message;
      }

      if (typeof errObj?.remainingAttempts === 'number') {
        const nextRem = Math.max(0, Math.min(PIN_MAX_ATTEMPTS, errObj.remainingAttempts));
        setRemainingAttempts(nextRem);
        writeStoredCooldown(storageKey, {
          lockedUntil: 0,
          remainingAttempts: nextRem,
        });
      }

      return message;
    },
    [storageKey]
  );

  const resetCooldown = useCallback(() => {
    wasLockedRef.current = false;
    setLockedUntil(0);
    setRemainingAttempts(null);
    setJustUnlocked(false);
    writeStoredCooldown(storageKey, { lockedUntil: 0, remainingAttempts: null });
  }, [storageKey]);

  const syncFromStorage = useCallback(() => {
    const stored = readStoredCooldown(storageKey);
    if (stored.lockedUntil > Date.now()) {
      wasLockedRef.current = true;
      setLockedUntil(stored.lockedUntil);
      setRemainingAttempts(0);
      setNowMs(Date.now());
    } else if (stored.remainingAttempts !== null) {
      setRemainingAttempts(stored.remainingAttempts);
    }
  }, [storageKey]);

  return {
    isLocked,
    remainingMs,
    remainingSeconds,
    remainingAttempts,
    justUnlocked,
    registerPinError,
    resetCooldown,
    syncFromStorage,
  };
}

interface PinLockoutBannerProps {
  isLocked: boolean;
  remainingMs: number;
  remainingSeconds: number;
  totalLockSeconds?: number;
  remainingAttempts?: number | null;
  errorMessage?: string | null;
  justUnlocked?: boolean;
}

export const PinLockoutBanner: React.FC<PinLockoutBannerProps> = ({
  isLocked,
  remainingMs,
  remainingSeconds,
  totalLockSeconds = PIN_LOCKOUT_SECONDS,
  remainingAttempts,
  errorMessage,
  justUnlocked = false,
}) => {
  if (isLocked) {
    const totalMs = Math.max(1000, totalLockSeconds * 1000);
    const ratio = Math.max(0, Math.min(1, remainingMs / totalMs));
    const radius = 17;
    const circumference = 2 * Math.PI * radius;
    const dashOffset = circumference * (1 - ratio);

    return (
      <div
        role="alert"
        aria-live="polite"
        className="p-3.5 rounded-xl bg-gradient-to-br from-rose-50 via-amber-50/70 to-orange-50 border border-rose-200/90 shadow-xs space-y-2.5"
      >
        <div className="flex items-center gap-3">
          {/* Circular Animated Countdown Ring */}
          <div className="relative w-12 h-12 shrink-0 flex items-center justify-center">
            <svg className="w-12 h-12 -rotate-90" viewBox="0 0 44 44" aria-hidden="true">
              <circle
                cx="22"
                cy="22"
                r={radius}
                fill="none"
                stroke="currentColor"
                strokeWidth="3.5"
                className="text-rose-200/80"
              />
              <circle
                cx="22"
                cy="22"
                r={radius}
                fill="none"
                stroke="currentColor"
                strokeWidth="3.5"
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={dashOffset}
                className="text-rose-600 transition-[stroke-dashoffset] duration-150 ease-linear"
              />
            </svg>
            <span className="absolute inset-0 flex items-center justify-center font-mono text-sm font-extrabold text-rose-700 tabular-nums">
              {remainingSeconds}
            </span>
          </div>

          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1.5 text-xs font-bold text-rose-900">
                <Lock className="w-3.5 h-3.5 text-rose-600 animate-pulse shrink-0" />
                <span>Login PIN Ditahan Sementara</span>
              </div>
              <span className="inline-flex items-center gap-1 font-mono text-[11px] font-bold text-rose-700 bg-white/90 border border-rose-200 px-2 py-0.5 rounded-md tabular-nums shrink-0">
                <Timer className="w-3 h-3" />
                {remainingSeconds} dtk
              </span>
            </div>
            <p className="text-[11px] text-rose-800/90 leading-relaxed mt-0.5">
              Anda salah memasukkan PIN {PIN_MAX_ATTEMPTS} kali berturut-turut. Tunggu{' '}
              <strong className="font-mono tabular-nums">{remainingSeconds} detik</strong>{' '}
              hingga hitungan selesai untuk mencoba masuk kembali.
            </p>
          </div>
        </div>

        {/* Smooth Linear Progress Bar */}
        <div className="h-1.5 w-full bg-rose-200/70 rounded-full overflow-hidden">
          <div
            className="h-full bg-gradient-to-r from-rose-600 to-amber-500 rounded-full transition-[width] duration-150 ease-linear"
            style={{ width: `${Math.round(ratio * 100)}%` }}
          />
        </div>
      </div>
    );
  }

  if (justUnlocked) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-medium text-emerald-800 flex items-center gap-2 animate-fade-in"
      >
        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
        <span>Waktu tunggu selesai — Anda dapat memasukkan PIN kembali sekarang.</span>
      </div>
    );
  }

  if (errorMessage) {
    const hasRemainingInfo =
      typeof remainingAttempts === 'number' &&
      remainingAttempts >= 0 &&
      remainingAttempts < PIN_MAX_ATTEMPTS;
    const usedAttempts = hasRemainingInfo
      ? Math.max(0, PIN_MAX_ATTEMPTS - remainingAttempts)
      : 0;

    return (
      <div
        role="alert"
        className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-medium text-red-700 space-y-2"
      >
        <div className="flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span className="leading-relaxed">{errorMessage}</span>
        </div>
        {hasRemainingInfo && (
          <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-red-200/70 text-[11px] text-red-800">
            <span>
              Sisa percobaan sebelum jeda {totalLockSeconds} detik:{' '}
              <strong className="font-mono tabular-nums">
                {remainingAttempts} / {PIN_MAX_ATTEMPTS}
              </strong>
            </span>
            <div className="flex items-center gap-1" aria-hidden="true">
              {Array.from({ length: PIN_MAX_ATTEMPTS }).map((_, idx) => (
                <span
                  key={idx}
                  className={`w-2 h-2 rounded-full transition-colors ${
                    idx < usedAttempts ? 'bg-red-600' : 'bg-red-200'
                  }`}
                />
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  return null;
};
