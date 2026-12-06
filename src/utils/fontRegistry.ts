export type AppFontStyleId =
  | 'jakarta-dm'
  | 'inter-clean'
  | 'poppins-nunito'
  | 'outfit-manrope'
  | 'ibm-plex'
  | 'space-grotesk'
  | 'serif-editorial'
  | 'system-native';

export interface AppFontStyleDefinition {
  id: AppFontStyleId;
  name: string;
  category: string;
  tagline: string;
  displayFont: string;
  sansFont: string;
  monoFont: string;
  sampleHeading: string;
  sampleBody: string;
}

export interface FontSizePreset {
  id: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  label: string;
  px: number;
  desc: string;
}

export const DEFAULT_FONT_STYLE_ID: AppFontStyleId = 'jakarta-dm';
export const DEFAULT_FONT_SIZE_PX = 16;
export const MIN_FONT_SIZE_PX = 13;
export const MAX_FONT_SIZE_PX = 20;

export const APP_FONT_STYLES: AppFontStyleDefinition[] = [
  {
    id: 'jakarta-dm',
    name: 'Jakarta & DM Sans',
    category: 'Default Modern',
    tagline: 'Bersih, presisi & seimbang untuk dashboard HRIS dan tabel kehadiran',
    displayFont: '"Plus Jakarta Sans", system-ui, -apple-system, sans-serif',
    sansFont: '"DM Sans", system-ui, -apple-system, sans-serif',
    monoFont: '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace',
    sampleHeading: 'KaryaPresensi HRIS',
    sampleBody: 'Hadir tepat waktu · 08:00 WIB',
  },
  {
    id: 'inter-clean',
    name: 'Inter Minimalis',
    category: 'Minimalis',
    tagline: 'Keterbacaan tajam untuk angka penggajian, laporan & data padat',
    displayFont: '"Inter", system-ui, -apple-system, sans-serif',
    sansFont: '"Inter", system-ui, -apple-system, sans-serif',
    monoFont: '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace',
    sampleHeading: 'KaryaPresensi HRIS',
    sampleBody: 'Hadir tepat waktu · 08:00 WIB',
  },
  {
    id: 'poppins-nunito',
    name: 'Poppins & Nunito',
    category: 'Ramah & Bulat',
    tagline: 'Huruf membulat modern yang hangat dan mudah dipindai mata',
    displayFont: '"Poppins", system-ui, -apple-system, sans-serif',
    sansFont: '"Nunito Sans", system-ui, -apple-system, sans-serif',
    monoFont: '"Fira Code", ui-monospace, SFMono-Regular, monospace',
    sampleHeading: 'KaryaPresensi HRIS',
    sampleBody: 'Hadir tepat waktu · 08:00 WIB',
  },
  {
    id: 'outfit-manrope',
    name: 'Outfit & Manrope',
    category: 'Geometris',
    tagline: 'Judul geometris tegas berpadu teks isi yang ramping dan elegan',
    displayFont: '"Outfit", system-ui, -apple-system, sans-serif',
    sansFont: '"Manrope", system-ui, -apple-system, sans-serif',
    monoFont: '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace',
    sampleHeading: 'KaryaPresensi HRIS',
    sampleBody: 'Hadir tepat waktu · 08:00 WIB',
  },
  {
    id: 'ibm-plex',
    name: 'IBM Plex Korporat',
    category: 'Analitik & Kas',
    tagline: 'Struktur korporat formal untuk pembukuan keuangan & rekap gaji',
    displayFont: '"IBM Plex Sans", system-ui, -apple-system, sans-serif',
    sansFont: '"IBM Plex Sans", system-ui, -apple-system, sans-serif',
    monoFont: '"IBM Plex Mono", ui-monospace, SFMono-Regular, monospace',
    sampleHeading: 'KaryaPresensi HRIS',
    sampleBody: 'Hadir tepat waktu · 08:00 WIB',
  },
  {
    id: 'space-grotesk',
    name: 'Space Grotesk Tech',
    category: 'Modern Tech',
    tagline: 'Karakter kontemporer berenergi untuk tampilan dashboard dinamis',
    displayFont: '"Space Grotesk", system-ui, -apple-system, sans-serif',
    sansFont: '"Space Grotesk", system-ui, -apple-system, sans-serif',
    monoFont: '"Space Mono", ui-monospace, SFMono-Regular, monospace',
    sampleHeading: 'KaryaPresensi HRIS',
    sampleBody: 'Hadir tepat waktu · 08:00 WIB',
  },
  {
    id: 'serif-editorial',
    name: 'Playfair & Source Sans',
    category: 'Klasik Resmi',
    tagline: 'Judul serif berwibawa untuk dokumen resmi & laporan eksekutif',
    displayFont: '"Playfair Display", Georgia, serif',
    sansFont: '"Source Sans 3", system-ui, -apple-system, sans-serif',
    monoFont: '"IBM Plex Mono", ui-monospace, SFMono-Regular, monospace',
    sampleHeading: 'KaryaPresensi HRIS',
    sampleBody: 'Hadir tepat waktu · 08:00 WIB',
  },
  {
    id: 'system-native',
    name: 'Font Bawaan Perangkat',
    category: 'Ringan & Cepat',
    tagline: 'Memakai font standar sistem operasi tanpa memuat font tambahan',
    displayFont: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    sansFont: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    monoFont: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
    sampleHeading: 'KaryaPresensi HRIS',
    sampleBody: 'Hadir tepat waktu · 08:00 WIB',
  },
];

export const FONT_SIZE_PRESETS: FontSizePreset[] = [
  { id: 'xs', label: 'Sangat Ringkas', px: 13.5, desc: 'Padat' },
  { id: 'sm', label: 'Ringkas', px: 14.5, desc: 'Kompak' },
  { id: 'md', label: 'Standar', px: 16, desc: 'Bawaan' },
  { id: 'lg', label: 'Besar', px: 17.5, desc: 'Nyaman' },
  { id: 'xl', label: 'Ekstra Besar', px: 19, desc: 'Jelas' },
];

const FONT_STYLE_STORAGE_KEY = 'kp_app_font_style_id';
const FONT_SIZE_STORAGE_KEY = 'kp_app_font_size_px';

export function clampFontSizePx(raw: number): number {
  if (!Number.isFinite(raw)) return DEFAULT_FONT_SIZE_PX;
  const rounded = Math.round(raw * 2) / 2;
  return Math.min(MAX_FONT_SIZE_PX, Math.max(MIN_FONT_SIZE_PX, rounded));
}

export function getFontStyleDefinition(id: AppFontStyleId): AppFontStyleDefinition {
  return APP_FONT_STYLES.find((f) => f.id === id) || APP_FONT_STYLES[0];
}

export function loadSavedFontStyleId(): AppFontStyleId {
  try {
    const raw = localStorage.getItem(FONT_STYLE_STORAGE_KEY);
    if (raw && APP_FONT_STYLES.some((f) => f.id === raw)) {
      return raw as AppFontStyleId;
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_FONT_STYLE_ID;
}

export function saveFontStyleId(id: AppFontStyleId): void {
  try {
    localStorage.setItem(FONT_STYLE_STORAGE_KEY, id);
  } catch {
    // ignore storage errors
  }
}

export function loadSavedFontSizePx(): number {
  try {
    const raw = localStorage.getItem(FONT_SIZE_STORAGE_KEY);
    if (raw !== null) {
      const parsed = Number(raw);
      if (Number.isFinite(parsed)) {
        return clampFontSizePx(parsed);
      }
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_FONT_SIZE_PX;
}

export function saveFontSizePx(px: number): void {
  try {
    localStorage.setItem(FONT_SIZE_STORAGE_KEY, String(clampFontSizePx(px)));
  } catch {
    // ignore storage errors
  }
}

export function applyFontPreferencesToDocument(
  fontStyleId: AppFontStyleId,
  fontSizePx: number
): void {
  if (typeof document === 'undefined') return;
  const clamped = clampFontSizePx(fontSizePx);
  document.documentElement.dataset.fontStyle = fontStyleId;
  document.documentElement.style.setProperty('--app-font-size', `${clamped}px`);
}
