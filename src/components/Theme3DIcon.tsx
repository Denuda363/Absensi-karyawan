import React, { useId } from 'react';
import { NavSection } from '../types';
import {
  AppThemeId,
  getThemeDefinition,
  ThemeIconGeometry,
} from '../utils/themeRegistry';

export type ThemeIconName =
  | NavSection
  | 'brand'
  | 'users'
  | 'alert'
  | 'overtime'
  | 'calendar-off'
  | 'theme'
  | 'shield'
  | 'quick-matrix'
  | 'menu';

export type ThemeIconSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';
export type ThemeIconTone = 'vivid' | 'muted' | 'dock';

interface Theme3DIconProps {
  name: ThemeIconName;
  themeId: AppThemeId;
  active?: boolean;
  size?: ThemeIconSize;
  tone?: ThemeIconTone;
  interactive?: boolean;
  className?: string;
}

const SIZE_CLASSES: Record<ThemeIconSize, string> = {
  xs: 'w-6 h-6',
  sm: 'w-7 h-7',
  md: 'w-9 h-9',
  lg: 'w-10 h-10',
  xl: 'w-11 h-11',
};

function renderPedestalPath(geometry: ThemeIconGeometry, offsetY = 0): React.ReactNode {
  switch (geometry) {
    case 'prism-squircle':
      return (
        <rect
          x="3"
          y={2.5 + offsetY}
          width="34"
          height="33"
          rx="11.5"
        />
      );
    case 'bevel-cube':
      return (
        <rect
          x="3"
          y={2.5 + offsetY}
          width="34"
          height="33"
          rx="8.5"
        />
      );
    case 'emerald-octagon':
      return (
        <polygon
          points={`12,${2.5 + offsetY} 28,${2.5 + offsetY} 37,${11 + offsetY} 37,${27 + offsetY} 28,${35.5 + offsetY} 12,${35.5 + offsetY} 3,${27 + offsetY} 3,${11 + offsetY}`}
        />
      );
    case 'royal-hex':
      return (
        <polygon
          points={`20,${2 + offsetY} 36.5,${10.5 + offsetY} 36.5,${27.5 + offsetY} 20,${36 + offsetY} 3.5,${27.5 + offsetY} 3.5,${10.5 + offsetY}`}
        />
      );
    case 'cyber-chamfer':
      return (
        <polygon
          points={`11,${2.5 + offsetY} 37,${2.5 + offsetY} 37,${27 + offsetY} 29,${35.5 + offsetY} 3,${35.5 + offsetY} 3,${10.5 + offsetY}`}
        />
      );
    case 'copper-medallion':
      return <circle cx="20" cy={19 + offsetY} r="17" />;
    case 'nordic-acrylic':
      return (
        <rect
          x="3"
          y={2.5 + offsetY}
          width="34"
          height="33"
          rx="10.5"
        />
      );
    case 'velvet-petal':
    default:
      return (
        <path
          d={`M 16 ${2.5 + offsetY} H 30 C 34 ${2.5 + offsetY} 37 ${5.5 + offsetY} 37 ${9.5 + offsetY} V 22 C 37 ${29.5 + offsetY} 31 ${35.5 + offsetY} 23.5 ${35.5 + offsetY} H 10 C 6 ${35.5 + offsetY} 3 ${32.5 + offsetY} 3 ${28.5 + offsetY} V 15.5 C 3 ${8.3 + offsetY} 8.8 ${2.5 + offsetY} 16 ${2.5 + offsetY} Z`}
        />
      );
  }
}

function renderThemeSurfaceMotif(
  geometry: ThemeIconGeometry,
  secondaryColor: string,
  active: boolean
): React.ReactNode {
  const liveCls = active ? 'icon-3d-motif-live' : '';
  switch (geometry) {
    case 'prism-squircle':
      // Liquid silver refraction wave + floating diamond sparkle
      return (
        <g aria-hidden="true">
          <path
            d="M 6 12 Q 20 5 34 11 L 34 6 Q 20 2 6 7 Z"
            fill="rgba(255,255,255,0.28)"
          />
          <g className={liveCls} style={{ transformOrigin: '30px 9px' }}>
            <path
              d="M 30 5.5 L 31.1 7.9 L 33.5 9 L 31.1 10.1 L 30 12.5 L 28.9 10.1 L 26.5 9 L 28.9 7.9 Z"
              fill={secondaryColor}
              opacity="0.95"
            />
          </g>
        </g>
      );
    case 'bevel-cube':
      // Precision architectural bevel rule & corner notch
      return (
        <g aria-hidden="true">
          <path
            d="M 6 8.5 H 20"
            stroke="rgba(255,255,255,0.34)"
            strokeWidth="1.2"
            strokeLinecap="round"
          />
          <circle cx="31.5" cy="8.5" r="1.5" fill={secondaryColor} opacity="0.85" />
        </g>
      );
    case 'emerald-octagon':
      // Organic aurora curve + emerald jewel glint
      return (
        <g aria-hidden="true">
          <path
            d="M 7 29 Q 20 21 33 27"
            fill="none"
            stroke={secondaryColor}
            strokeWidth="1.1"
            strokeOpacity="0.45"
            strokeLinecap="round"
          />
          <g className={liveCls} style={{ transformOrigin: '29.5px 9.5px' }}>
            <path
              d="M 27.5 11.5 C 27.5 8.5 30 7.2 31.8 7.2 C 31.8 9.4 30.2 11.5 27.5 11.5 Z"
              fill={secondaryColor}
              opacity="0.92"
            />
          </g>
        </g>
      );
    case 'royal-hex':
      // Inner royal crystal wire + crown triad sparkle
      return (
        <g aria-hidden="true">
          <polygon
            points="20,5.5 33,12.2 33,25.8 20,32.5 7,25.8 7,12.2"
            fill="none"
            stroke={secondaryColor}
            strokeWidth="0.9"
            strokeOpacity="0.38"
          />
          <g className={liveCls} style={{ transformOrigin: '20px 6.8px' }}>
            <path
              d="M 17.5 7.5 L 18.7 5.2 L 20 6.4 L 21.3 5.2 L 22.5 7.5 Z"
              fill={secondaryColor}
              opacity="0.9"
            />
          </g>
        </g>
      );
    case 'cyber-chamfer':
      // HUD telemetry brackets + glowing circuit node dots
      return (
        <g aria-hidden="true">
          <path
            d="M 7 10.5 V 7 H 12.5 M 27.5 31 H 33 V 26"
            fill="none"
            stroke={secondaryColor}
            strokeWidth="1.2"
            strokeOpacity="0.7"
            strokeLinecap="round"
          />
          <circle
            cx="32"
            cy="7.5"
            r="1.7"
            fill={secondaryColor}
            className={liveCls}
            style={{ transformOrigin: '32px 7.5px' }}
          />
        </g>
      );
    case 'copper-medallion':
      // Brushed brass inner dial ring + 4 cardinal watch ticks
      return (
        <g aria-hidden="true">
          <circle
            cx="20"
            cy="19"
            r="13.8"
            fill="none"
            stroke={secondaryColor}
            strokeWidth="0.95"
            strokeDasharray="2 3"
            strokeOpacity="0.55"
          />
          <path
            d="M 20 3.8 V 5.8 M 20 32.2 V 34.2 M 5 19 H 7 M 33 19 H 35"
            stroke={secondaryColor}
            strokeWidth="1.15"
            strokeOpacity="0.72"
            strokeLinecap="round"
          />
        </g>
      );
    case 'nordic-acrylic':
      // Frosted glacial refraction facet + 6-point crystal star
      return (
        <g aria-hidden="true">
          <path
            d="M 5 5 L 25 5 L 11 33 L 5 33 Z"
            fill="rgba(255,255,255,0.22)"
          />
          <g className={liveCls} style={{ transformOrigin: '30.5px 8.5px' }}>
            <path
              d="M 30.5 6 V 11 M 28.3 7.25 L 32.7 9.75 M 32.7 7.25 L 28.3 9.75"
              stroke={secondaryColor}
              strokeWidth="1.2"
              strokeLinecap="round"
            />
          </g>
        </g>
      );
    case 'velvet-petal':
    default:
      // Soft rose silk highlight + blooming petal emblem
      return (
        <g aria-hidden="true">
          <path
            d="M 7 15 C 7 9.5 11.5 6 17 6 H 25"
            fill="none"
            stroke="rgba(255,255,255,0.35)"
            strokeWidth="1.2"
            strokeLinecap="round"
          />
          <g className={liveCls} style={{ transformOrigin: '30.5px 9px' }}>
            <path
              d="M 30.5 6 C 32 7.5 32 10 30.5 11.5 C 29 10 29 7.5 30.5 6 Z"
              fill={secondaryColor}
              opacity="0.92"
            />
          </g>
        </g>
      );
  }
}

function renderInnerGlyph(
  name: ThemeIconName,
  primary: string,
  secondary: string,
  isShadowPass: boolean
): React.ReactNode {
  const fillP = isShadowPass ? 'rgba(2, 6, 23, 0.38)' : primary;
  const fillS = isShadowPass ? 'rgba(2, 6, 23, 0.24)' : secondary;
  const strokeP = isShadowPass ? 'rgba(2, 6, 23, 0.42)' : primary;

  switch (name) {
    case 'ringkasan':
      return (
        <g>
          <rect x="11" y="10.5" width="7.5" height="9" rx="2" fill={fillP} />
          <rect x="20.5" y="10.5" width="8.5" height="5.5" rx="2" fill={fillS} />
          <rect x="11" y="21.5" width="8.5" height="6" rx="2" fill={fillS} />
          <rect x="21.5" y="18" width="7.5" height="9.5" rx="2" fill={fillP} />
        </g>
      );

    case 'matriks':
    case 'quick-matrix':
      return (
        <g>
          <rect x="11" y="10.5" width="18" height="17" rx="3" fill={fillS} fillOpacity="0.28" stroke={strokeP} strokeWidth="1.8" />
          <path d="M 11 15.8 H 29 M 17 10.8 V 27.2 M 23 10.8 V 27.2 M 11 21.5 H 29" stroke={strokeP} strokeWidth="1.5" strokeLinecap="round" />
          <circle cx="14" cy="18.6" r="1.2" fill={fillP} />
          <circle cx="20" cy="18.6" r="1.2" fill={fillP} />
          <circle cx="26" cy="24.4" r="1.2" fill={fillP} />
        </g>
      );

    case 'jadwal-shift':
    case 'overtime':
      return (
        <g>
          <circle cx="20" cy="19" r="8.8" fill={fillS} fillOpacity="0.25" stroke={strokeP} strokeWidth="1.9" />
          <path d="M 20 13.8 V 19 L 23.8 21.2" fill="none" stroke={strokeP} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="20" cy="19" r="1.4" fill={fillP} />
        </g>
      );

    case 'jadwal-libur':
    case 'calendar-off':
      return (
        <g>
          <rect x="11.2" y="12.2" width="17.6" height="15" rx="3" fill={fillS} fillOpacity="0.26" stroke={strokeP} strokeWidth="1.8" />
          <path d="M 15.5 9.8 V 13.5 M 24.5 9.8 V 13.5 M 11.5 16.8 H 28.5" stroke={strokeP} strokeWidth="1.8" strokeLinecap="round" />
          <path d="M 16.8 21.6 L 19.2 23.8 L 23.6 19.6" fill="none" stroke={strokeP} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      );

    case 'rekap':
      return (
        <g>
          <path d="M 12.5 10.2 H 23.5 L 27.8 14.5 V 27.8 H 12.5 Z" fill={fillS} fillOpacity="0.25" stroke={strokeP} strokeWidth="1.8" strokeLinejoin="round" />
          <path d="M 15.5 23.2 V 19.8 M 20 23.2 V 16.5 M 24.5 23.2 V 18.2" stroke={strokeP} strokeWidth="2.1" strokeLinecap="round" />
        </g>
      );

    case 'orderan-konsumen':
      return (
        <g>
          <rect x="11.5" y="11.5" width="17" height="17" rx="3" fill={fillS} fillOpacity="0.24" stroke={strokeP} strokeWidth="1.8" />
          <path d="M 16.2 11.5 V 10.2 C 16.2 9.4 16.8 8.8 17.6 8.8 H 22.4 C 23.2 8.8 23.8 9.4 23.8 10.2 V 11.5" fill="none" stroke={strokeP} strokeWidth="1.8" strokeLinecap="round" />
          <path d="M 15.5 16.8 H 24.5 M 15.5 20.4 H 24.5 M 15.5 24 H 21" stroke={strokeP} strokeWidth="1.75" strokeLinecap="round" />
        </g>
      );

    case 'surat-peringatan':
    case 'alert':
      return (
        <g>
          <path d="M 20 10.2 L 29.2 26.5 H 10.8 Z" fill={fillS} fillOpacity="0.28" stroke={strokeP} strokeWidth="1.85" strokeLinejoin="round" />
          <path d="M 20 15.8 V 20.8" stroke={strokeP} strokeWidth="2.1" strokeLinecap="round" />
          <circle cx="20" cy="23.8" r="1.25" fill={fillP} />
        </g>
      );

    case 'keuangan':
      return (
        <g>
          <circle cx="20" cy="19" r="8.8" fill={fillS} fillOpacity="0.26" stroke={strokeP} strokeWidth="1.9" />
          <path
            d="M 22.4 15.6 C 21.6 14.9 18.4 14.7 17.6 16.3 C 16.8 17.9 22.8 18.2 22.4 20.5 C 22 22.4 18.2 22.5 17.3 21.4 M 20 13.6 V 24.4"
            fill="none"
            stroke={strokeP}
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </g>
      );

    case 'rekap-gaji':
      return (
        <g>
          <rect x="10.8" y="13" width="18.4" height="13" rx="3" fill={fillS} fillOpacity="0.25" stroke={strokeP} strokeWidth="1.85" />
          <path d="M 14.5 13 L 23 10.2 L 25.5 13" fill="none" stroke={strokeP} strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
          <rect x="22" y="17.5" width="7.2" height="4" rx="1.5" fill={fillP} />
        </g>
      );

    case 'panduan':
      return (
        <g>
          <path
            d="M 11.2 12 C 14.2 11 17.5 11.5 20 13.4 C 22.5 11.5 25.8 11 28.8 12 V 25.8 C 25.8 24.8 22.5 25.3 20 27.2 C 17.5 25.3 14.2 24.8 11.2 25.8 Z"
            fill={fillS}
            fillOpacity="0.26"
            stroke={strokeP}
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
          <path d="M 20 13.4 V 27" stroke={strokeP} strokeWidth="1.6" />
        </g>
      );

    case 'log-aktivitas':
      return (
        <g>
          <rect x="11.5" y="10.5" width="17" height="17" rx="2.8" fill={fillS} fillOpacity="0.25" stroke={strokeP} strokeWidth="1.8" />
          <path d="M 15 15.2 H 25 M 15 19 H 25 M 15 22.8 H 21.5" stroke={strokeP} strokeWidth="1.8" strokeLinecap="round" />
        </g>
      );

    case 'kelola-kunci':
      return (
        <g>
          <circle cx="15.8" cy="18.2" r="4.1" fill={fillS} fillOpacity="0.28" stroke={strokeP} strokeWidth="1.85" />
          <circle cx="15.8" cy="18.2" r="1.4" fill={fillP} />
          <path
            d="M 19.9 18.2 H 28.4 M 25.2 18.2 V 21.6 M 28.2 18.2 V 22.8"
            fill="none"
            stroke={strokeP}
            strokeWidth="1.95"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      );

    case 'pengaturan':
      return (
        <g>
          <circle cx="20" cy="19" r="3.6" fill={fillP} />
          <path
            d="M 20 10.5 V 12.6 M 20 25.4 V 27.5 M 11.5 19 H 13.6 M 26.4 19 H 28.5 M 14 13 L 15.5 14.5 M 24.5 23.5 L 26 25 M 26 13 L 24.5 14.5 M 15.5 23.5 L 14 25"
            stroke={strokeP}
            strokeWidth="2.1"
            strokeLinecap="round"
          />
          <circle cx="20" cy="19" r="6.2" fill="none" stroke={strokeP} strokeWidth="1.75" />
        </g>
      );

    case 'users':
      return (
        <g>
          <circle cx="17.5" cy="14.8" r="3.2" fill={fillP} />
          <path d="M 11.5 25.6 C 11.5 21.8 14.2 19.8 17.5 19.8 C 20.8 19.8 23.5 21.8 23.5 25.6" fill={fillS} fillOpacity="0.32" stroke={strokeP} strokeWidth="1.8" strokeLinecap="round" />
          <circle cx="25" cy="15.8" r="2.2" fill={fillS} />
          <path d="M 24.5 20.2 C 26.8 20.6 28.5 22.2 28.5 25" fill="none" stroke={strokeP} strokeWidth="1.7" strokeLinecap="round" />
        </g>
      );

    case 'theme':
      return (
        <g>
          <path
            d="M 20 10.2 C 14.8 10.2 10.8 14.2 10.8 19 C 10.8 23.8 14.6 27.6 19.2 27.6 C 20.8 27.6 21.5 26.5 21.2 25.2 C 20.9 23.9 21.8 23 23.2 23 H 25.2 C 27.6 23 29.2 21.2 29.2 18.8 C 29.2 14 25 10.2 20 10.2 Z"
            fill={fillS}
            fillOpacity="0.28"
            stroke={strokeP}
            strokeWidth="1.8"
          />
          <circle cx="16" cy="16.5" r="1.35" fill={fillP} />
          <circle cx="20.5" cy="14.5" r="1.35" fill={fillP} />
          <circle cx="24.5" cy="17.2" r="1.35" fill={fillP} />
        </g>
      );

    case 'shield':
      return (
        <g>
          <path
            d="M 20 10.2 L 27.8 13.4 V 19 C 27.8 23.5 24.4 26.6 20 28.2 C 15.6 26.6 12.2 23.5 12.2 19 V 13.4 Z"
            fill={fillS}
            fillOpacity="0.28"
            stroke={strokeP}
            strokeWidth="1.85"
            strokeLinejoin="round"
          />
          <path d="M 16.8 18.8 L 19.2 21.2 L 23.6 16.6" fill="none" stroke={strokeP} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      );

    case 'menu':
      return (
        <g>
          <path
            d="M 12.5 14 H 27.5 M 12.5 19 H 27.5 M 12.5 24 H 22.5"
            stroke={strokeP}
            strokeWidth="2.2"
            strokeLinecap="round"
          />
          <circle cx="26.5" cy="24" r="1.35" fill={fillS} />
        </g>
      );

    case 'brand':
    case 'profil-perusahaan':
    default:
      return (
        <g>
          <path
            d="M 12.5 27 V 13 C 12.5 11.8 13.4 11 14.6 11 H 21.5 C 22.7 11 23.5 11.8 23.5 13 V 27 M 23.5 16.5 H 26.5 C 27.4 16.5 28 17.1 28 18 V 27 M 10.5 27 H 29.5"
            fill={fillS}
            fillOpacity="0.24"
            stroke={strokeP}
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path d="M 16.2 15.2 H 19.8 M 16.2 19.2 H 19.8 M 16.2 23.2 H 19.8" stroke={strokeP} strokeWidth="1.65" strokeLinecap="round" />
        </g>
      );
  }
}

export const Theme3DIcon: React.FC<Theme3DIconProps> = ({
  name,
  themeId,
  active = false,
  size = 'md',
  tone = 'vivid',
  interactive = true,
  className = '',
}) => {
  const uid = useId().replace(/:/g, '');
  const theme = getThemeDefinition(themeId);
  const sizeClass = SIZE_CLASSES[size];

  const isMuted = tone === 'muted';
  const isNordicMuted = isMuted && theme.id === 'nordic-ice';

  const startColor = isMuted
    ? isNordicMuted
      ? '#f1f5f9'
      : 'rgba(30, 41, 59, 0.78)'
    : theme.iconAccentStart;
  const endColor = isMuted
    ? isNordicMuted
      ? '#cbd5e1'
      : 'rgba(15, 23, 42, 0.92)'
    : theme.iconAccentEnd;
  const lipColor = isMuted
    ? isNordicMuted
      ? '#94a3b8'
      : 'rgba(2, 6, 23, 0.88)'
    : theme.iconShadowColor;
  const rimColor = isMuted
    ? isNordicMuted
      ? 'rgba(255, 255, 255, 0.95)'
      : 'rgba(148, 163, 184, 0.34)'
    : theme.iconRimColor;
  const glyphPrimary = isMuted
    ? isNordicMuted
      ? '#334155'
      : '#cbd5e1'
    : theme.iconGlyphPrimary;
  const glyphSecondary = isMuted
    ? isNordicMuted
      ? '#0284c7'
      : theme.iconGlyphSecondary
    : theme.iconGlyphSecondary;

  const gradId = `t3d-grad-${uid}`;
  const glossId = `t3d-gloss-${uid}`;
  const clipId = `t3d-clip-${uid}`;

  return (
    <span
      className={`icon-3d-pedestal relative inline-flex items-center justify-center shrink-0 select-none ${sizeClass} ${
        active ? 'icon-3d-pedestal-active' : ''
      } ${interactive ? 'icon-3d-pedestal-interactive' : ''} ${className}`}
      style={{
        filter: active
          ? `drop-shadow(0 6px 10px ${theme.iconShadowColor})`
          : isMuted
            ? 'drop-shadow(0 2px 4px rgba(2, 6, 23, 0.25))'
            : `drop-shadow(0 4px 8px ${theme.iconShadowColor})`,
      }}
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 40 40"
        className="w-full h-full overflow-visible"
      >
        <defs>
          <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={startColor} />
            <stop offset="100%" stopColor={endColor} />
          </linearGradient>
          <linearGradient id={glossId} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="rgba(255,255,255,0.44)" />
            <stop offset="55%" stopColor="rgba(255,255,255,0.06)" />
            <stop offset="100%" stopColor="rgba(255,255,255,0)" />
          </linearGradient>
          <clipPath id={clipId}>
            {renderPedestalPath(theme.iconGeometry, 0)}
          </clipPath>
        </defs>

        {/* Layer 1: Extruded 3D bottom pedestal lip */}
        <g fill={lipColor}>
          {renderPedestalPath(theme.iconGeometry, 2.5)}
        </g>

        {/* Layer 2: Main 3D sculpted housing body */}
        <g
          fill={`url(#${gradId})`}
          stroke={rimColor}
          strokeWidth={isMuted ? '1' : '1.3'}
          strokeLinejoin="round"
        >
          {renderPedestalPath(theme.iconGeometry, 0)}
        </g>

        {/* Clipped interior lighting, gloss sheen & theme motif */}
        <g clipPath={`url(#${clipId})`}>
          <path
            d="M 0 0 H 40 V 21 Q 20 15 0 21 Z"
            fill={`url(#${glossId})`}
          />

          {/* Layer 3: Theme-exclusive motif */}
          {renderThemeSurfaceMotif(theme.iconGeometry, glyphSecondary, active || tone === 'vivid')}
        </g>

        {/* Layer 4A: 3D Shadow relief pass underneath center glyph */}
        <g transform="translate(0.55, 1.25)">
          {renderInnerGlyph(name, glyphPrimary, glyphSecondary, true)}
        </g>

        {/* Layer 4B: Crisp foreground center glyph */}
        <g>{renderInnerGlyph(name, glyphPrimary, glyphSecondary, false)}</g>
      </svg>

      {/* Moving diagonal glass sheen on hover or active */}
      <span className="icon-3d-sheen rounded-full" />
    </span>
  );
};
