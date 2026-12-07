import React, { useEffect, useState } from 'react';
import { Check, KeyRound, Lock, Palette, PanelLeft, Sparkles, Type, X } from 'lucide-react';
import {
  APP_THEMES,
  AppThemeDefinition,
  AppThemeId,
  SidebarCurveMode,
} from '../utils/themeRegistry';
import {
  AppFontStyleId,
  clampFontSizePx,
  getFontStyleDefinition,
} from '../utils/fontRegistry';
import { Theme3DIcon } from './Theme3DIcon';
import { FontCustomizerPanel } from './FontCustomizerPanel';

interface ThemeSwitcherModalProps {
  open: boolean;
  onClose: () => void;
  themeId: AppThemeId;
  onSelectTheme: (id: AppThemeId) => void;
  sidebarCurveMode: SidebarCurveMode;
  onChangeCurveMode: (mode: SidebarCurveMode) => void;
  fontStyleId: AppFontStyleId;
  onSelectFontStyle: (id: AppFontStyleId) => void;
  fontSizePx: number;
  onChangeFontSizePx: (px: number) => void;
  initialTab?: 'theme' | 'font';
  isThemeLocked?: boolean;
  isFontLocked?: boolean;
  onRequestUnlockFeature?: (key: 'ganti-tema' | 'ganti-font') => void;
}

type ThemeFilter = 'all' | 'glass-dark' | 'light';

export const ThemeSwitcherModal: React.FC<ThemeSwitcherModalProps> = ({
  open,
  onClose,
  themeId,
  onSelectTheme,
  sidebarCurveMode,
  onChangeCurveMode,
  fontStyleId,
  onSelectFontStyle,
  fontSizePx,
  onChangeFontSizePx,
  initialTab = 'theme',
  isThemeLocked = false,
  isFontLocked = false,
  onRequestUnlockFeature,
}) => {
  const [activeTab, setActiveTab] = useState<'theme' | 'font'>(initialTab);
  const [filter, setFilter] = useState<ThemeFilter>('all');

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
    }
  }, [open, initialTab]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) return null;

  const filteredThemes = APP_THEMES.filter((t) => {
    if (filter === 'glass-dark') return t.category === 'glass' || t.category === 'dark';
    if (filter === 'light') return t.category === 'light';
    return true;
  });

  const activeTheme =
    APP_THEMES.find((t) => t.id === themeId) || APP_THEMES[0];
  const activeFont = getFontStyleDefinition(fontStyleId);
  const clampedFontPx = clampFontSizePx(fontSizePx);

  const handlePickTheme = (theme: AppThemeDefinition) => {
    onSelectTheme(theme.id);
    onChangeCurveMode(theme.defaultCurvedSidebar ? 'curved' : 'standard');
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="theme-modal-title"
      className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 no-print"
      onClick={onClose}
    >
      <div
        className="bg-white w-full sm:max-w-2xl max-h-[90vh] flex flex-col rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-2xl overflow-hidden pb-safe animate-popup-3d"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Mobile Pull Handle */}
        <div className="sm:hidden pt-2.5 pb-1 flex justify-center bg-slate-950 shrink-0">
          <div className="w-10 h-1 bg-slate-700 rounded-full" />
        </div>

        {/* Header */}
        <div className="bg-slate-950 px-5 py-4 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <Theme3DIcon name="theme" themeId={themeId} size="lg" active />
            <div className="min-w-0">
              <h3
                id="theme-modal-title"
                className="font-display text-sm sm:text-base font-bold text-white truncate"
              >
                Tema, Sidebar &amp; Gaya Font
              </h3>
              <p className="text-[11px] text-slate-400 truncate">
                Atur warna tema, sidebar, gaya &amp; ukuran font (sinkron otomatis ke semua perangkat)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup pengaturan tema dan font"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-400 hover:text-white hover:bg-slate-800/70 rounded-xl transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Main Section Switcher: Tema vs Font */}
        <div className="px-4 sm:px-5 py-2.5 bg-slate-900 border-b border-slate-800 flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('theme')}
            className={`flex-1 sm:flex-initial min-h-[36px] px-3.5 py-1.5 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              activeTab === 'theme'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'bg-slate-800/80 text-slate-300 hover:text-white hover:bg-slate-800'
            }`}
          >
            <Palette className="w-3.5 h-3.5 shrink-0" />
            <span>Tema &amp; Sidebar</span>
            {isThemeLocked && <Lock className="w-3 h-3 text-amber-300 shrink-0" />}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('font')}
            className={`flex-1 sm:flex-initial min-h-[36px] px-3.5 py-1.5 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              activeTab === 'font'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'bg-slate-800/80 text-slate-300 hover:text-white hover:bg-slate-800'
            }`}
          >
            <Type className="w-3.5 h-3.5 shrink-0" />
            <span>Gaya &amp; Ukuran Font</span>
            {isFontLocked ? (
              <Lock className="w-3 h-3 text-amber-300 shrink-0" />
            ) : (
              <span className="px-1.5 py-0.5 rounded bg-white/15 text-[10px] font-mono tabular-nums">
                {clampedFontPx}px
              </span>
            )}
          </button>
        </div>

        {activeTab === 'theme' ? (
          isThemeLocked ? (
            <div className="p-6 sm:p-8 flex-1 flex items-center justify-center bg-slate-50/60">
              <div className="max-w-sm w-full rounded-2xl border border-amber-200 bg-white p-5 text-center space-y-3 shadow-xs">
                <div className="w-11 h-11 rounded-xl bg-amber-100 text-amber-700 mx-auto flex items-center justify-center">
                  <Lock className="w-5 h-5" />
                </div>
                <div className="space-y-1">
                  <h4 className="font-display text-sm font-bold text-slate-900">
                    Tema 3D &amp; Sidebar Sedang Dikunci
                  </h4>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Gunakan kode aktivasi untuk membuka 8 pilihan tema 3D dan gaya sidebar kaca melengkung.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onRequestUnlockFeature?.('ganti-tema');
                  }}
                  className="w-full min-h-[40px] px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-500 text-slate-950 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>Buka Dengan Kode Aktivasi</span>
                </button>
              </div>
            </div>
          ) : (
          <>
            {/* Controls Bar: Sidebar Shape + Filter */}
            <div className="px-4 sm:px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 shrink-0">
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-semibold text-slate-600 inline-flex items-center gap-1 shrink-0">
                  <PanelLeft className="w-3.5 h-3.5 text-slate-500" />
                  Sidebar:
                </span>
                <div className="inline-flex p-0.5 rounded-xl bg-slate-200/80 border border-slate-300/70">
                  <button
                    type="button"
                    onClick={() => onChangeCurveMode('curved')}
                    className={`min-h-[32px] px-2.5 py-1 text-[11px] font-semibold rounded-lg transition-all cursor-pointer ${
                      sidebarCurveMode === 'curved'
                        ? 'bg-slate-900 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Lengkung Kaca
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeCurveMode('standard')}
                    className={`min-h-[32px] px-2.5 py-1 text-[11px] font-semibold rounded-lg transition-all cursor-pointer ${
                      sidebarCurveMode === 'standard'
                        ? 'bg-slate-900 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Standar Datar
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-1 overflow-x-auto">
                {(
                  [
                    { id: 'all', label: `Semua (${APP_THEMES.length})` },
                    { id: 'glass-dark', label: 'Glass & Gelap' },
                    { id: 'light', label: 'Terang' },
                  ] as const
                ).map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => setFilter(chip.id)}
                    className={`min-h-[32px] px-2.5 py-1 text-[11px] font-semibold rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                      filter === chip.id
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300 hover:text-slate-900'
                    }`}
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Theme Grid */}
            <div className="p-4 sm:p-5 overflow-y-auto flex-1">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {filteredThemes.map((theme) => {
                  const isSelected = theme.id === themeId;
                  const previewCurved = isSelected
                    ? sidebarCurveMode === 'curved'
                    : theme.defaultCurvedSidebar;

                  return (
                    <button
                      key={theme.id}
                      type="button"
                      onClick={() => handlePickTheme(theme)}
                      aria-pressed={isSelected}
                      className={`group text-left rounded-2xl border p-3 transition-all cursor-pointer ${
                        isSelected
                          ? 'border-blue-600 ring-2 ring-blue-600/20 bg-blue-50/40 shadow-sm'
                          : 'border-slate-200 bg-white hover:border-slate-300 hover:shadow-sm'
                      }`}
                    >
                      {/* Live Mini-UI Preview */}
                      <div
                        style={{ background: theme.previewBg }}
                        className={`relative h-24 rounded-xl overflow-hidden border border-slate-900/15 shadow-inner flex ${
                          previewCurved ? 'p-2 gap-2' : ''
                        }`}
                      >
                        {/* Mini Sidebar */}
                        <div
                          style={{
                            background: theme.previewSidebar,
                            backdropFilter: theme.category === 'glass' ? 'blur(8px)' : undefined,
                          }}
                          className={`h-full shrink-0 flex flex-col justify-between p-1.5 border border-white/25 transition-all ${
                            previewCurved ? 'w-11 rounded-xl shadow-md' : 'w-10 border-r border-t-0 border-b-0 border-l-0'
                          }`}
                        >
                          <div className="space-y-1">
                            <div className="w-3.5 h-3.5 rounded-md bg-white/30" />
                            <div
                              style={{ background: theme.previewAccent }}
                              className="h-2 rounded-sm opacity-95"
                            />
                            <div className="h-1.5 w-5/6 rounded-sm bg-white/25" />
                            <div className="h-1.5 w-4/6 rounded-sm bg-white/20" />
                          </div>
                          <div className="h-1.5 w-full rounded-sm bg-white/20" />
                        </div>

                        {/* Mini Workspace Area + Unique Theme 3D Icon Trio */}
                        <div
                          className={`flex-1 flex flex-col gap-1.5 ${
                            previewCurved ? 'py-0.5 pr-0.5' : 'p-2'
                          }`}
                        >
                          <div
                            className={`h-3.5 rounded-md flex items-center justify-between px-1.5 ${
                              theme.isDarkChrome
                                ? 'bg-slate-950/55 border border-white/15'
                                : 'bg-white/90 border border-slate-200/80'
                            }`}
                          >
                            <div
                              className={`h-1.5 w-10 rounded-full ${
                                theme.isDarkChrome ? 'bg-white/70' : 'bg-slate-700/70'
                              }`}
                            />
                            <div
                              style={{ background: theme.previewAccent }}
                              className="w-2.5 h-1.5 rounded-full"
                            />
                          </div>

                          <div className="flex-1 flex items-center justify-between gap-1.5 rounded-lg bg-white/92 border border-white/70 border-b-2 border-b-slate-300/80 px-2 py-1 shadow-xs">
                            <div className="flex items-center gap-1.5">
                              <Theme3DIcon name="ringkasan" themeId={theme.id} size="sm" active={isSelected} />
                              <Theme3DIcon name="matriks" themeId={theme.id} size="sm" active={isSelected} />
                              <Theme3DIcon name="pengaturan" themeId={theme.id} size="sm" active={isSelected} />
                            </div>
                            <span className="text-[9.5px] font-semibold text-slate-600 truncate hidden xs:inline">
                              3D Icon Set
                            </span>
                          </div>
                        </div>

                        {/* Featured / Active Check */}
                        <div className="absolute top-2 right-2 flex items-center gap-1">
                          {theme.featured && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-slate-950/85 text-white text-[9.5px] font-semibold border border-white/25 shadow-xs backdrop-blur-xs">
                              <Sparkles className="w-2.5 h-2.5 text-amber-300" />
                              Sesuai Gambar
                            </span>
                          )}
                          {isSelected && (
                            <span className="w-5 h-5 rounded-full bg-blue-600 text-white flex items-center justify-center shadow-sm ring-2 ring-white">
                              <Check className="w-3 h-3" />
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Title + Unboxed Metadata + Swatches */}
                      <div className="mt-2.5 flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-display text-[13px] font-bold text-slate-900 truncate">
                              {theme.name}
                            </span>
                          </div>
                          <p className="text-[10.5px] font-semibold text-blue-700 truncate mt-0.5">
                            {theme.iconStyleName}
                            <span className="text-slate-400 font-normal">
                              {' '}
                              · {theme.defaultCurvedSidebar ? 'Curved Glass 3D' : 'Standar 3D'}
                            </span>
                          </p>
                          <p className="text-[11px] text-slate-500 leading-snug line-clamp-2 mt-0.5">
                            {theme.tagline}
                          </p>
                        </div>

                        <div
                          className="flex items-center -space-x-1 shrink-0 pt-0.5"
                          aria-hidden="true"
                        >
                          {theme.swatches.map((hex, idx) => (
                            <span
                              key={`${theme.id}-sw-${idx}`}
                              style={{ backgroundColor: hex }}
                              className="w-3.5 h-3.5 rounded-full border border-white shadow-2xs ring-1 ring-slate-900/10"
                            />
                          ))}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </>
          )
        ) : isFontLocked ? (
          <div className="p-6 sm:p-8 flex-1 flex items-center justify-center bg-slate-50/60">
            <div className="max-w-sm w-full rounded-2xl border border-amber-200 bg-white p-5 text-center space-y-3 shadow-xs">
              <div className="w-11 h-11 rounded-xl bg-amber-100 text-amber-700 mx-auto flex items-center justify-center">
                <Lock className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h4 className="font-display text-sm font-bold text-slate-900">
                  Kustomisasi Gaya &amp; Ukuran Font Dikunci
                </h4>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Gunakan kode aktivasi untuk membuka pengaturan jenis huruf dan skala ukuran teks lintas perangkat.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onRequestUnlockFeature?.('ganti-font');
                }}
                className="w-full min-h-[40px] px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-500 text-slate-950 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>Buka Dengan Kode Aktivasi</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="p-4 sm:p-5 overflow-y-auto flex-1 bg-slate-50/40">
            <FontCustomizerPanel
              fontStyleId={fontStyleId}
              onSelectFontStyle={onSelectFontStyle}
              fontSizePx={fontSizePx}
              onChangeFontSizePx={onChangeFontSizePx}
              compact
            />
          </div>
        )}

        {/* Footer */}
        <div className="px-4 sm:px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0 text-xs text-slate-600 truncate">
            Aktif:{' '}
            <span className="font-semibold text-slate-900">{activeTheme.name}</span>
            <span className="mx-1.5 text-slate-300">·</span>
            <span className="text-slate-700 font-medium">{activeFont.name}</span>
            <span className="mx-1 text-slate-300">·</span>
            <span className="font-mono text-slate-600 tabular-nums">
              {clampedFontPx}px
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[38px] px-4 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-xl cursor-pointer transition-colors shrink-0"
          >
            Selesai
          </button>
        </div>
      </div>
    </div>
  );
};
