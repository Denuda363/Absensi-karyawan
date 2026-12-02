export type AppThemeId =
  | 'executive-light'
  | 'lumen-glass'
  | 'emerald-aurora'
  | 'royal-amethyst'
  | 'sunset-amber'
  | 'nordic-ice'
  | 'sakura-rose'
  | 'cyber-teal';

export type SidebarCurveMode = 'standard' | 'curved';

export type ThemeIconGeometry =
  | 'prism-squircle'
  | 'bevel-cube'
  | 'emerald-octagon'
  | 'royal-hex'
  | 'cyber-chamfer'
  | 'copper-medallion'
  | 'nordic-acrylic'
  | 'velvet-petal';

export interface AppThemeDefinition {
  id: AppThemeId;
  name: string;
  tagline: string;
  category: 'glass' | 'dark' | 'light';
  featured?: boolean;
  defaultCurvedSidebar: boolean;
  isDarkChrome: boolean;
  swatches: [string, string, string, string];
  previewBg: string;
  previewSidebar: string;
  previewAccent: string;
  iconStyleName: string;
  iconGeometry: ThemeIconGeometry;
  iconAccentStart: string;
  iconAccentEnd: string;
  iconGlyphPrimary: string;
  iconGlyphSecondary: string;
  iconRimColor: string;
  iconShadowColor: string;
}

export const APP_THEMES: AppThemeDefinition[] = [
  {
    id: 'lumen-glass',
    name: 'Lumen Curved Glass',
    tagline: 'Kaca 3D melengkung berlapis krom perak di atas latar metalik gelap (Sesuai Gambar)',
    category: 'glass',
    featured: true,
    defaultCurvedSidebar: true,
    isDarkChrome: true,
    swatches: ['#181920', '#4B5563', '#E2E8F0', '#FFFFFF'],
    previewBg: 'linear-gradient(135deg, #13151b 0%, #2a2d36 52%, #181a21 100%)',
    previewSidebar: 'rgba(255, 255, 255, 0.16)',
    previewAccent: '#E2E8F0',
    iconStyleName: 'Prisma Kaca Krom 3D',
    iconGeometry: 'prism-squircle',
    iconAccentStart: 'rgba(255, 255, 255, 0.28)',
    iconAccentEnd: 'rgba(71, 85, 105, 0.65)',
    iconGlyphPrimary: '#FFFFFF',
    iconGlyphSecondary: '#CBD5E1',
    iconRimColor: 'rgba(255, 255, 255, 0.6)',
    iconShadowColor: 'rgba(2, 6, 23, 0.55)',
  },
  {
    id: 'executive-light',
    name: 'Executive Cobalt',
    tagline: 'Keramik 3D korporat presisi dengan tombol kobalt bertepi bevel & sidebar obsidian',
    category: 'light',
    defaultCurvedSidebar: false,
    isDarkChrome: false,
    swatches: ['#EEF2F8', '#090F1D', '#2563EB', '#FFFFFF'],
    previewBg: 'linear-gradient(135deg, #eef2f8 0%, #e0e8f5 100%)',
    previewSidebar: '#090F1D',
    previewAccent: '#2563EB',
    iconStyleName: 'Kubus Kobalt Bevel 3D',
    iconGeometry: 'bevel-cube',
    iconAccentStart: '#3B82F6',
    iconAccentEnd: '#1D4ED8',
    iconGlyphPrimary: '#FFFFFF',
    iconGlyphSecondary: '#BFDBFE',
    iconRimColor: 'rgba(191, 219, 254, 0.6)',
    iconShadowColor: 'rgba(30, 58, 138, 0.45)',
  },
  {
    id: 'emerald-aurora',
    name: 'Emerald Obsidian',
    tagline: 'Panel kaca 3D zamrud gelap berpotongan oktagonal dengan kilau aurora hidup',
    category: 'dark',
    defaultCurvedSidebar: true,
    isDarkChrome: true,
    swatches: ['#071917', '#0F2E2A', '#10B981', '#A7F3D0'],
    previewBg: 'linear-gradient(135deg, #071412 0%, #0d2b24 55%, #081c18 100%)',
    previewSidebar: 'rgba(16, 185, 129, 0.16)',
    previewAccent: '#10B981',
    iconStyleName: 'Permata Oktagon Zamrud',
    iconGeometry: 'emerald-octagon',
    iconAccentStart: '#10B981',
    iconAccentEnd: '#047857',
    iconGlyphPrimary: '#ECFDF5',
    iconGlyphSecondary: '#6EE7B7',
    iconRimColor: 'rgba(167, 243, 208, 0.55)',
    iconShadowColor: 'rgba(6, 78, 59, 0.55)',
  },
  {
    id: 'royal-amethyst',
    name: 'Royal Amethyst',
    tagline: 'Kristal heksagon 3D ungu-indigo dengan sorotan mahkota lavender bercahaya',
    category: 'glass',
    defaultCurvedSidebar: true,
    isDarkChrome: true,
    swatches: ['#120E24', '#241B44', '#8B5CF6', '#DDD6FE'],
    previewBg: 'linear-gradient(135deg, #110d20 0%, #241946 55%, #16102c 100%)',
    previewSidebar: 'rgba(139, 92, 246, 0.18)',
    previewAccent: '#8B5CF6',
    iconStyleName: 'Kristal Heksagon Mahkota',
    iconGeometry: 'royal-hex',
    iconAccentStart: '#A855F7',
    iconAccentEnd: '#6D28D9',
    iconGlyphPrimary: '#FAF5FF',
    iconGlyphSecondary: '#DDD6FE',
    iconRimColor: 'rgba(221, 214, 254, 0.55)',
    iconShadowColor: 'rgba(76, 29, 149, 0.55)',
  },
  {
    id: 'cyber-teal',
    name: 'Cyber Ocean',
    tagline: 'Tema laut dalam futuristik dengan pod HUD 3D bersudut potong & simpul sirkuit',
    category: 'glass',
    defaultCurvedSidebar: true,
    isDarkChrome: true,
    swatches: ['#061622', '#0D293E', '#06B6D4', '#A5F3FC'],
    previewBg: 'linear-gradient(135deg, #061420 0%, #0b2d44 55%, #071928 100%)',
    previewSidebar: 'rgba(6, 182, 212, 0.16)',
    previewAccent: '#06B6D4',
    iconStyleName: 'Inti Sirkuit Holo 3D',
    iconGeometry: 'cyber-chamfer',
    iconAccentStart: '#06B6D4',
    iconAccentEnd: '#0369A1',
    iconGlyphPrimary: '#ECFEFF',
    iconGlyphSecondary: '#67E8F9',
    iconRimColor: 'rgba(103, 232, 249, 0.6)',
    iconShadowColor: 'rgba(8, 51, 68, 0.6)',
  },
  {
    id: 'sunset-amber',
    name: 'Copper & Sand',
    tagline: 'Ubin pasir hangat 3D berpadu medali tembaga tempa & aksen emas berdimensi',
    category: 'light',
    defaultCurvedSidebar: false,
    isDarkChrome: false,
    swatches: ['#FBF6EE', '#1C1917', '#D97706', '#FFFFFF'],
    previewBg: 'linear-gradient(135deg, #fdf8f1 0%, #f5ead8 100%)',
    previewSidebar: '#1C1917',
    previewAccent: '#D97706',
    iconStyleName: 'Medali Tembaga Tempa 3D',
    iconGeometry: 'copper-medallion',
    iconAccentStart: '#F59E0B',
    iconAccentEnd: '#B45309',
    iconGlyphPrimary: '#FFFBEB',
    iconGlyphSecondary: '#FDE68A',
    iconRimColor: 'rgba(253, 230, 138, 0.65)',
    iconShadowColor: 'rgba(120, 53, 15, 0.45)',
  },
  {
    id: 'nordic-ice',
    name: 'Nordic Frost',
    tagline: 'Balok akrilik es Skandinavia 3D dengan pembiasan cahaya glasial yang sejuk',
    category: 'light',
    defaultCurvedSidebar: true,
    isDarkChrome: false,
    swatches: ['#EDF4FA', '#FFFFFF', '#0284C7', '#0F172A'],
    previewBg: 'linear-gradient(135deg, #f0f6fc 0%, #ddeaf7 100%)',
    previewSidebar: 'rgba(255, 255, 255, 0.85)',
    previewAccent: '#0284C7',
    iconStyleName: 'Balok Akrilik Es Nordik',
    iconGeometry: 'nordic-acrylic',
    iconAccentStart: '#38BDF8',
    iconAccentEnd: '#0284C7',
    iconGlyphPrimary: '#FFFFFF',
    iconGlyphSecondary: '#BAE6FD',
    iconRimColor: 'rgba(255, 255, 255, 0.85)',
    iconShadowColor: 'rgba(3, 105, 161, 0.35)',
  },
  {
    id: 'sakura-rose',
    name: 'Velvet Rose',
    tagline: 'Kameo kelopak 3D mawar beludru dengan tepi timbul burgundy yang anggun',
    category: 'light',
    defaultCurvedSidebar: false,
    isDarkChrome: false,
    swatches: ['#FDF2F5', '#2A121D', '#E11D48', '#FFFFFF'],
    previewBg: 'linear-gradient(135deg, #fdf2f5 0%, #f7dfe7 100%)',
    previewSidebar: '#26111B',
    previewAccent: '#E11D48',
    iconStyleName: 'Kameo Kelopak Beludru 3D',
    iconGeometry: 'velvet-petal',
    iconAccentStart: '#F43F5E',
    iconAccentEnd: '#BE123C',
    iconGlyphPrimary: '#FFF1F2',
    iconGlyphSecondary: '#FECDD3',
    iconRimColor: 'rgba(254, 205, 211, 0.65)',
    iconShadowColor: 'rgba(136, 19, 55, 0.45)',
  },
];

const THEME_STORAGE_KEY = 'kp_app_theme_id';
const CURVE_STORAGE_KEY = 'kp_sidebar_curve_mode';

export function getThemeDefinition(id: AppThemeId): AppThemeDefinition {
  return APP_THEMES.find((t) => t.id === id) || APP_THEMES[1];
}

export function loadSavedThemeId(): AppThemeId {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (raw && APP_THEMES.some((t) => t.id === raw)) {
      return raw as AppThemeId;
    }
  } catch {
    // ignore storage errors
  }
  return 'executive-light';
}

export function saveThemeId(id: AppThemeId): void {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, id);
  } catch {
    // ignore storage errors
  }
}

export function loadSavedCurveMode(fallbackThemeId: AppThemeId): SidebarCurveMode {
  try {
    const raw = localStorage.getItem(CURVE_STORAGE_KEY);
    if (raw === 'standard' || raw === 'curved') {
      return raw;
    }
  } catch {
    // ignore storage errors
  }
  return getThemeDefinition(fallbackThemeId).defaultCurvedSidebar
    ? 'curved'
    : 'standard';
}

export function saveCurveMode(mode: SidebarCurveMode): void {
  try {
    localStorage.setItem(CURVE_STORAGE_KEY, mode);
  } catch {
    // ignore storage errors
  }
}
