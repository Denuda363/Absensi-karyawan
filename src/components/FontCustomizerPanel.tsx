import React from 'react';
import { Check, Minus, Plus, RotateCcw, Type } from 'lucide-react';
import {
  APP_FONT_STYLES,
  AppFontStyleId,
  clampFontSizePx,
  DEFAULT_FONT_SIZE_PX,
  DEFAULT_FONT_STYLE_ID,
  FONT_SIZE_PRESETS,
  getFontStyleDefinition,
  MAX_FONT_SIZE_PX,
  MIN_FONT_SIZE_PX,
} from '../utils/fontRegistry';

interface FontCustomizerPanelProps {
  fontStyleId: AppFontStyleId;
  onSelectFontStyle: (id: AppFontStyleId) => void;
  fontSizePx: number;
  onChangeFontSizePx: (px: number) => void;
  compact?: boolean;
}

export const FontCustomizerPanel: React.FC<FontCustomizerPanelProps> = ({
  fontStyleId,
  onSelectFontStyle,
  fontSizePx,
  onChangeFontSizePx,
  compact = false,
}) => {
  const activeStyle = getFontStyleDefinition(fontStyleId);
  const clampedSize = clampFontSizePx(fontSizePx);
  const scalePercent = Math.round((clampedSize / DEFAULT_FONT_SIZE_PX) * 100);
  const scaleRatio = clampedSize / DEFAULT_FONT_SIZE_PX;
  const isDefault =
    fontStyleId === DEFAULT_FONT_STYLE_ID && clampedSize === DEFAULT_FONT_SIZE_PX;

  const handleReset = () => {
    onSelectFontStyle(DEFAULT_FONT_STYLE_ID);
    onChangeFontSizePx(DEFAULT_FONT_SIZE_PX);
  };

  return (
    <div className="space-y-4">
      {/* Live Typography Preview Card */}
      <div className="rounded-xl border border-slate-200 bg-gradient-to-br from-slate-50 via-white to-blue-50/40 p-3.5 sm:p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-blue-700">
            <Type className="w-3.5 h-3.5" />
            <span>Pratinjau Langsung</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="px-2 py-0.5 rounded-md bg-white border border-slate-200 text-[11px] font-semibold text-slate-700">
              {activeStyle.name}
            </span>
            <span className="px-2 py-0.5 rounded-md bg-slate-900 text-white font-mono text-[11px] font-semibold tabular-nums">
              {clampedSize}px ({scalePercent}%)
            </span>
          </div>
        </div>

        <div className="rounded-lg bg-white border border-slate-200/90 p-3 space-y-1.5 shadow-2xs">
          <div
            style={{
              fontFamily: activeStyle.displayFont,
              fontSize: `${Math.round(16 * scaleRatio * 10) / 10}px`,
            }}
            className="font-bold text-slate-900 leading-snug"
          >
            Rekap Kehadiran &amp; Penggajian Bulanan
          </div>
          <p
            style={{
              fontFamily: activeStyle.sansFont,
              fontSize: `${Math.round(13 * scaleRatio * 10) / 10}px`,
            }}
            className="text-slate-600 leading-relaxed"
          >
            Budi Santoso tercatat hadir tepat waktu pada Shift Pagi tanpa keterlambatan.
          </p>
          <div
            style={{
              fontFamily: activeStyle.monoFont,
              fontSize: `${Math.round(12 * scaleRatio * 10) / 10}px`,
            }}
            className="pt-1 flex flex-wrap items-center gap-3 text-slate-700 font-semibold tabular-nums"
          >
            <span>08:00 – 17:00 WIB</span>
            <span className="text-slate-300">|</span>
            <span className="text-emerald-700">Rp 4.500.000</span>
          </div>
        </div>
      </div>

      {/* Font Size Controls */}
      <div className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="font-display text-xs sm:text-sm font-bold text-slate-900">
              Ukuran Font Aplikasi
            </h4>
            <p className="text-[11px] text-slate-500">
              Pilih preset cepat atau geser ukuran dari {MIN_FONT_SIZE_PX}px sampai{' '}
              {MAX_FONT_SIZE_PX}px.
            </p>
          </div>
          {!isDefault && (
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer transition-colors"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset Standar</span>
            </button>
          )}
        </div>

        {/* 5 Preset Buttons */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
          {FONT_SIZE_PRESETS.map((preset) => {
            const isSelected = Math.abs(clampedSize - preset.px) < 0.01;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => onChangeFontSizePx(preset.px)}
                aria-pressed={isSelected}
                className={`px-2.5 py-2 rounded-xl border text-left transition-all cursor-pointer ${
                  isSelected
                    ? 'border-blue-600 bg-blue-50/70 ring-1 ring-blue-600/25 text-blue-950'
                    : 'border-slate-200 bg-slate-50/60 hover:bg-white hover:border-slate-300 text-slate-700'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11.5px] font-bold truncate">
                    {preset.label}
                  </span>
                  {isSelected && (
                    <Check className="w-3 h-3 text-blue-600 shrink-0" />
                  )}
                </div>
                <div className="text-[10.5px] font-mono tabular-nums text-slate-500 mt-0.5">
                  {preset.px}px · {preset.desc}
                </div>
              </button>
            );
          })}
        </div>

        {/* Stepper + Slider */}
        <div className="flex items-center gap-2.5 pt-1">
          <button
            type="button"
            disabled={clampedSize <= MIN_FONT_SIZE_PX}
            onClick={() => onChangeFontSizePx(clampFontSizePx(clampedSize - 0.5))}
            aria-label="Perkecil ukuran font"
            className="min-h-[36px] min-w-[36px] px-2 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-0.5 text-xs font-bold text-slate-700 cursor-pointer"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>

          <div className="flex-1 flex flex-col gap-1">
            <input
              type="range"
              min={MIN_FONT_SIZE_PX}
              max={MAX_FONT_SIZE_PX}
              step={0.5}
              value={clampedSize}
              onChange={(e) => onChangeFontSizePx(Number(e.target.value))}
              aria-label="Atur ukuran font"
              className="w-full accent-blue-600 cursor-pointer"
            />
            <div className="flex justify-between text-[10px] font-mono text-slate-400 tabular-nums px-0.5">
              <span>A ({MIN_FONT_SIZE_PX}px)</span>
              <span className="font-semibold text-slate-700">
                Aktif: {clampedSize}px ({scalePercent}%)
              </span>
              <span>A ({MAX_FONT_SIZE_PX}px)</span>
            </div>
          </div>

          <button
            type="button"
            disabled={clampedSize >= MAX_FONT_SIZE_PX}
            onClick={() => onChangeFontSizePx(clampFontSizePx(clampedSize + 0.5))}
            aria-label="Perbesar ukuran font"
            className="min-h-[36px] min-w-[36px] px-2 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-0.5 text-xs font-bold text-slate-700 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Font Style Cards */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h4 className="font-display text-xs sm:text-sm font-bold text-slate-900">
              Pilihan Gaya Font ({APP_FONT_STYLES.length})
            </h4>
            <p className="text-[11px] text-slate-500">
              Klik salah satu gaya huruf untuk langsung menerapkannya ke seluruh halaman.
            </p>
          </div>
        </div>

        <div
          className={`grid gap-2.5 ${
            compact ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1 sm:grid-cols-2'
          }`}
        >
          {APP_FONT_STYLES.map((styleItem) => {
            const isSelected = styleItem.id === fontStyleId;
            return (
              <button
                key={styleItem.id}
                type="button"
                onClick={() => onSelectFontStyle(styleItem.id)}
                aria-pressed={isSelected}
                className={`text-left rounded-xl border p-3 transition-all cursor-pointer ${
                  isSelected
                    ? 'border-blue-600 ring-2 ring-blue-600/20 bg-blue-50/45 shadow-xs'
                    : 'border-slate-200 bg-white hover:border-slate-300 hover:shadow-xs'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span
                        style={{ fontFamily: styleItem.displayFont }}
                        className="text-sm font-bold text-slate-900 truncate"
                      >
                        {styleItem.name}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-[10px] font-semibold text-slate-600">
                        {styleItem.category}
                      </span>
                    </div>
                  </div>
                  {isSelected ? (
                    <span className="w-5 h-5 rounded-full bg-blue-600 text-white flex items-center justify-center shrink-0">
                      <Check className="w-3 h-3" />
                    </span>
                  ) : (
                    <span
                      style={{ fontFamily: styleItem.displayFont }}
                      className="text-xs font-bold text-slate-400 shrink-0"
                    >
                      Aa
                    </span>
                  )}
                </div>

                <div className="mt-2 rounded-lg bg-slate-50/90 border border-slate-200/70 px-2.5 py-2 space-y-0.5">
                  <div
                    style={{ fontFamily: styleItem.displayFont }}
                    className="text-xs font-bold text-slate-800 truncate"
                  >
                    {styleItem.sampleHeading}
                  </div>
                  <div
                    style={{ fontFamily: styleItem.sansFont }}
                    className="text-[11px] text-slate-600 truncate"
                  >
                    {styleItem.sampleBody}
                  </div>
                </div>

                <p className="mt-1.5 text-[11px] text-slate-500 leading-snug line-clamp-2">
                  {styleItem.tagline}
                </p>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
