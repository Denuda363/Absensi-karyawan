import React from 'react';
import { Eye, KeyRound, Lock, ShieldCheck, Sparkles, Wallet } from 'lucide-react';

interface PinVaultScannerProps {
  scope: 'auto' | 'attendance' | 'finance' | 'finance_1' | 'finance_2';
  pinLength: number;
  isVerifying: boolean;
  isLocked: boolean;
  remainingSeconds?: number;
  hasError: boolean;
  showPin: boolean;
}

export const PinVaultScanner: React.FC<PinVaultScannerProps> = ({
  scope,
  pinLength,
  isVerifying,
  isLocked,
  remainingSeconds = 0,
  hasError,
  showPin,
}) => {
  const palette = isLocked
    ? {
        bgGlow: 'from-rose-600/30 via-red-600/15 to-transparent',
        border: 'border-rose-500/40',
        ringStroke: '#fb7185',
        innerStroke: '#f43f5e',
        coreBg: 'from-rose-500 to-red-700',
        coreShadow: 'shadow-[0_0_26px_rgba(244,63,94,0.55)]',
        dotActive: 'bg-rose-400 shadow-[0_0_10px_rgba(251,113,133,0.9)]',
        badgeText: 'text-rose-200 border-rose-400/40 bg-rose-950/60',
        laser: 'via-rose-400/80',
        label: `TERKUNCI · ${remainingSeconds}s`,
      }
    : scope === 'finance_2'
      ? {
          bgGlow: 'from-indigo-500/30 via-violet-500/15 to-transparent',
          border: 'border-indigo-400/35',
          ringStroke: '#818cf8',
          innerStroke: '#a78bfa',
          coreBg: 'from-indigo-500 to-violet-600',
          coreShadow: 'shadow-[0_0_26px_rgba(129,140,248,0.55)]',
          dotActive: 'bg-indigo-400 shadow-[0_0_10px_rgba(129,140,248,0.95)]',
          badgeText: 'text-indigo-200 border-indigo-400/35 bg-indigo-950/60',
          laser: 'via-indigo-300/85',
          label: isVerifying ? 'MEMVERIFIKASI...' : 'VAULT TERENKRIPSI',
        }
      : scope === 'finance' || scope === 'finance_1'
        ? {
            bgGlow: 'from-emerald-500/30 via-teal-500/15 to-transparent',
            border: 'border-emerald-400/35',
            ringStroke: '#34d399',
            innerStroke: '#2dd4bf',
            coreBg: 'from-emerald-500 to-teal-600',
            coreShadow: 'shadow-[0_0_26px_rgba(52,211,153,0.5)]',
            dotActive: 'bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.95)]',
            badgeText: 'text-emerald-200 border-emerald-400/35 bg-emerald-950/60',
            laser: 'via-emerald-300/85',
            label: isVerifying ? 'MEMVERIFIKASI...' : 'BRANKAS TERPROTEKSI',
          }
        : scope === 'attendance'
          ? {
              bgGlow: 'from-cyan-500/30 via-sky-500/15 to-transparent',
              border: 'border-cyan-400/35',
              ringStroke: '#22d3ee',
              innerStroke: '#38bdf8',
              coreBg: 'from-cyan-500 to-blue-600',
              coreShadow: 'shadow-[0_0_26px_rgba(34,211,238,0.5)]',
              dotActive: 'bg-cyan-300 shadow-[0_0_10px_rgba(34,211,238,0.95)]',
              badgeText: 'text-cyan-200 border-cyan-400/35 bg-cyan-950/60',
              laser: 'via-cyan-300/85',
              label: isVerifying ? 'MEMVERIFIKASI...' : 'GERBANG OTORISASI',
            }
          : {
              bgGlow: 'from-blue-500/30 via-indigo-500/15 to-transparent',
              border: 'border-blue-400/35',
              ringStroke: '#60a5fa',
              innerStroke: '#38bdf8',
              coreBg: 'from-blue-500 to-indigo-600',
              coreShadow: 'shadow-[0_0_26px_rgba(96,165,250,0.5)]',
              dotActive: 'bg-sky-300 shadow-[0_0_10px_rgba(56,189,248,0.95)]',
              badgeText: 'text-sky-200 border-sky-400/35 bg-slate-900/70',
              laser: 'via-sky-300/85',
              label: isVerifying ? 'MEMVERIFIKASI...' : 'MODE KEAMANAN AKTIF',
            };

  const capsuleSlots = 6;
  const activeCount = Math.min(pinLength, capsuleSlots);

  const renderCoreIcon = () => {
    if (isLocked) return <Lock className="w-5 h-5 text-white" />;
    if (isVerifying) return <Sparkles className="w-5 h-5 text-white animate-pulse" />;
    if (scope === 'finance' || scope === 'finance_1' || scope === 'finance_2') {
      return <Wallet className="w-5 h-5 text-white" />;
    }
    if (scope === 'attendance') {
      return <ShieldCheck className="w-5 h-5 text-white" />;
    }
    return <KeyRound className="w-5 h-5 text-white" />;
  };

  return (
    <div
      aria-hidden="true"
      className={`relative overflow-hidden rounded-2xl border ${palette.border} bg-slate-950 px-4 py-4 select-none transition-colors duration-300`}
    >
      {/* Subtle holographic cyber grid */}
      <div
        className="pointer-events-none absolute inset-0 opacity-20"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(148,163,184,0.16) 1px, transparent 1px), linear-gradient(to bottom, rgba(148,163,184,0.16) 1px, transparent 1px)',
          backgroundSize: '20px 20px',
        }}
      />

      {/* Ambient radial energy bloom */}
      <div
        className={`pointer-events-none absolute inset-0 bg-gradient-to-br ${palette.bgGlow}`}
      />

      {/* Top HUD corners & status strip */}
      <div className="relative z-10 flex items-center justify-between text-[10px] font-mono tracking-wider uppercase mb-2">
        <span
          className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border ${palette.badgeText}`}
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              isLocked ? 'bg-rose-400 animate-ping' : 'bg-emerald-400 animate-pulse'
            }`}
          />
          <span>{palette.label}</span>
        </span>

        <div className="flex items-center gap-2 text-slate-400">
          {showPin && !isLocked && (
            <span className="inline-flex items-center gap-1 text-amber-300">
              <Eye className="w-3 h-3" />
              <span>OPTIC</span>
            </span>
          )}
          <div className="flex items-end gap-0.5 h-3.5">
            <span
              className={`w-0.5 h-full rounded-full origin-bottom ${
                isLocked ? 'bg-rose-400' : 'bg-sky-400'
              } animate-pin-eq-1`}
            />
            <span
              className={`w-0.5 h-full rounded-full origin-bottom ${
                isLocked ? 'bg-rose-400' : 'bg-sky-400'
              } animate-pin-eq-2`}
            />
            <span
              className={`w-0.5 h-full rounded-full origin-bottom ${
                isLocked ? 'bg-rose-400' : 'bg-sky-400'
              } animate-pin-eq-3`}
            />
            <span
              className={`w-0.5 h-full rounded-full origin-bottom ${
                isLocked ? 'bg-rose-400' : 'bg-sky-400'
              } animate-pin-eq-4`}
            />
          </div>
        </div>
      </div>

      {/* Center Orbital Quantum Core */}
      <div className="relative z-10 flex flex-col items-center justify-center py-2">
        <div className="relative w-24 h-24 flex items-center justify-center">
          {/* Expanding pulse ripple */}
          <div
            className={`absolute inset-3 rounded-full border ${
              hasError || isLocked ? 'border-rose-400/50' : 'border-sky-400/40'
            } animate-pin-ripple`}
          />

          {/* Outer Clockwise Rotating SVG Radar Ring */}
          <svg
            viewBox="0 0 100 100"
            className={`absolute inset-0 w-full h-full ${
              isVerifying ? 'animate-pin-orbit-cw-fast' : 'animate-pin-orbit-cw'
            }`}
          >
            <circle
              cx="50"
              cy="50"
              r="45"
              fill="none"
              stroke={palette.ringStroke}
              strokeOpacity="0.45"
              strokeWidth="1.5"
              strokeDasharray="10 6 3 6"
            />
            <circle cx="50" cy="5" r="2.5" fill={palette.ringStroke} />
            <circle cx="95" cy="50" r="1.8" fill={palette.innerStroke} />
          </svg>

          {/* Inner Counter-Clockwise Segmented Ring */}
          <svg
            viewBox="0 0 100 100"
            className={`absolute inset-2.5 w-[calc(100%-1.25rem)] h-[calc(100%-1.25rem)] ${
              isVerifying ? 'animate-pin-orbit-ccw-fast' : 'animate-pin-orbit-ccw'
            }`}
          >
            <circle
              cx="50"
              cy="50"
              r="42"
              fill="none"
              stroke={palette.innerStroke}
              strokeOpacity="0.7"
              strokeWidth="2.2"
              strokeDasharray="24 14 8 14"
              strokeLinecap="round"
            />
          </svg>

          {/* Holographic Laser Scan Line */}
          <div
            className={`pointer-events-none absolute left-2 right-2 h-0.5 bg-gradient-to-r from-transparent ${palette.laser} to-transparent blur-[0.5px] animate-pin-laser`}
          />

          {/* Levitating Core Shield Emblem */}
          <div
            className={`relative z-10 w-12 h-12 rounded-2xl bg-gradient-to-br ${palette.coreBg} ${palette.coreShadow} border border-white/25 flex items-center justify-center animate-pin-core transition-all duration-300`}
          >
            {renderCoreIcon()}
          </div>
        </div>

        {/* Reactive Digit Energy Capsules */}
        <div className="mt-2.5 flex items-center gap-2">
          {Array.from({ length: capsuleSlots }).map((_, idx) => {
            const isFilled = idx < activeCount;
            const isExtraPulse = pinLength > capsuleSlots && idx === capsuleSlots - 1;
            return (
              <div
                key={idx}
                className={`h-2 rounded-full transition-all duration-200 ${
                  isFilled
                    ? `w-5 ${palette.dotActive} ${isExtraPulse ? 'animate-pulse' : ''}`
                    : 'w-2 bg-slate-700/90 border border-slate-600/60'
                }`}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
};
