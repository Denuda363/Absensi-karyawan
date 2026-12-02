import React, { useEffect, useState } from 'react';
import { Check, Palette, PanelLeft, Sparkles, X } from 'lucide-react';
import {
  APP_THEMES,
  AppThemeDefinition,
  AppThemeId,
  SidebarCurveMode,
} from '../utils/themeRegistry';

interface ThemeSwitcherModalProps {
  open: boolean;
  onClose: () => void;
  themeId: AppThemeId;
  onSelectTheme: (id: AppThemeId) => void;
  sidebarCurveMode: SidebarCurveMode;
  onChangeCurveMode: (mode: SidebarCurveMode) => void;
}

type ThemeFilter = 'all' | 'glass-dark' | 'light';

export const ThemeSwitcherModal: React.FC<ThemeSwitcherModalProps> = ({
  open,
  onClose,
  themeId,
  onSelectTheme,
  sidebarCurveMode,
  onChangeCurveMode,
}) => {
  const [filter, setFilter] = useState<ThemeFilter>('all');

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
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-slate-700 to-slate-800 border border-white/20 flex items-center justify-center text-sky-300 shrink-0 shadow-inner">
              <Palette className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3
                id="theme-modal-title"
                className="font-display text-sm sm:text-base font-bold text-white truncate"
              >
                Pilih Tema &amp; Gaya Sidebar
              </h3>
              <p className="text-[11px] text-slate-400 truncate">
                Termasuk Curved Glass Sidebar &amp; 7 tema warna eksklusif lainnya
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup pilihan tema"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-400 hover:text-white hover:bg-slate-800/70 rounded-xl transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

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
                    className={`relative h-24 rounded-xl overflow-hidden border border-slate-900/10 flex ${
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

                    {/* Mini Workspace Area */}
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

                      <div className="flex-1 grid grid-cols-3 gap-1.5">
                        <div className="col-span-2 rounded-lg bg-white/92 border border-white/70 p-1.5 flex flex-col justify-between shadow-2xs">
                          <div className="h-1.5 w-10 rounded-full bg-slate-800/75" />
                          <div className="flex items-end gap-1 h-4">
                            <span
                              style={{ background: theme.previewAccent }}
                              className="w-1.5 h-2 rounded-xs opacity-70"
                            />
                            <span
                              style={{ background: theme.previewAccent }}
                              className="w-1.5 h-3.5 rounded-xs"
                            />
                            <span
                              style={{ background: theme.previewAccent }}
                              className="w-1.5 h-2.5 rounded-xs opacity-80"
                            />
                          </div>
                        </div>
                        <div className="rounded-lg bg-white/92 border border-white/70 p-1.5 flex flex-col justify-between shadow-2xs">
                          <div className="w-3 h-3 rounded-full bg-slate-200" />
                          <div className="h-1.5 w-full rounded-full bg-slate-300" />
                        </div>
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

                  {/* Title + Swatches */}
                  <div className="mt-2.5 flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-display text-[13px] font-bold text-slate-900 truncate">
                          {theme.name}
                        </span>
                        {theme.defaultCurvedSidebar && (
                          <span className="px-1.5 py-0.5 rounded text-[9.5px] font-semibold bg-slate-100 text-slate-600 border border-slate-200 shrink-0">
                            Curved
                          </span>
                        )}
                      </div>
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

        {/* Footer */}
        <div className="px-4 sm:px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0 text-xs text-slate-600 truncate">
            Aktif:{' '}
            <span className="font-semibold text-slate-900">{activeTheme.name}</span>
            <span className="mx-1.5 text-slate-300">·</span>
            <span className="text-slate-500">
              {sidebarCurveMode === 'curved' ? 'Sidebar Lengkung' : 'Sidebar Standar'}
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
