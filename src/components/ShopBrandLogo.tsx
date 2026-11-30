import React from 'react';

interface ShopBrandLogoProps {
  /** 'thermal' renders pure high-contrast monochrome black for thermal & A4 receipts; 'brand' renders color mark for POS header/UI */
  variant?: 'thermal' | 'brand';
  /** Compact icon-only mark for tight header spaces */
  iconOnly?: boolean;
  /** Size scale */
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}

/**
 * Custom Al-Makkah Battery & Solar System brand mark:
 * Rising sun with solar rays behind a heavy-duty battery & lightning bolt,
 * paired with bold "AL MAKKAH" and "— Battery & Solar System —" typography.
 */
export const ShopBrandLogo = React.memo(function ShopBrandLogo({
  variant = 'thermal',
  iconOnly = false,
  size = 'md',
  className = '',
}: ShopBrandLogoProps) {
  const isThermal = variant === 'thermal';

  const iconSizeClass =
    size === 'xs'
      ? iconOnly
        ? isThermal
          ? 'w-11 h-7'
          : 'w-7 h-7'
        : 'w-11 h-7'
      : size === 'sm'
      ? iconOnly
        ? isThermal
          ? 'w-14 h-9'
          : 'w-9 h-9'
        : 'w-14 h-9'
      : size === 'lg'
      ? iconOnly
        ? isThermal
          ? 'w-24 h-15'
          : 'w-12 h-12'
        : 'w-24 h-16'
      : iconOnly
      ? isThermal
        ? 'w-20 h-13'
        : 'w-10 h-10'
      : 'w-20 h-13';

  // Colors: crisp #000000 for thermal receipts, rich navy + solar amber + blue for POS UI
  const sunFill = isThermal ? '#000000' : '#F59E0B';
  const rayStroke = isThermal ? '#000000' : '#D97706';
  const batteryStroke = isThermal ? '#000000' : '#0F172A';
  const batteryBg = '#FFFFFF';
  const boltFill = isThermal ? '#000000' : '#1D4ED8';
  const arcStroke = isThermal ? '#000000' : '#1E3A8A';

  const svgMark = (
    <svg
      viewBox="0 0 120 76"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`brand-logo-svg ${iconSizeClass} shrink-0`}
      aria-hidden="true"
    >
      {/* Solar Rays Fanning Above Rising Sun */}
      <g fill={rayStroke}>
        {/* Center top ray */}
        <polygon points="60,2 57.3,16 62.7,16" />
        {/* Left rays */}
        <polygon points="48,4 49,17.5 53.8,16.5" />
        <polygon points="36.5,9.5 41.2,21.5 45.4,19" />
        <polygon points="27,18 35.5,27 38.6,23.5" />
        <polygon points="20.5,29 31.8,34 33.7,29.8" />
        <polygon points="17.5,41 29.8,41.8 30.2,37.4" />
        {/* Right rays */}
        <polygon points="72,4 66.2,16.5 71,17.5" />
        <polygon points="83.5,9.5 74.6,19 78.8,21.5" />
        <polygon points="93,18 81.4,23.5 84.5,27" />
        <polygon points="99.5,29 86.3,29.8 88.2,34" />
        <polygon points="102.5,41 89.8,37.4 90.2,41.8" />
      </g>

      {/* Rising Sun Semi-Circle Halo Behind Battery */}
      <path
        d="M36 44 A24 24 0 0 1 84 44 Z"
        fill={sunFill}
        opacity={isThermal ? 1 : 0.92}
      />
      {/* Crisp white inner ring separating sun & battery cleanly on thermal paper */}
      <path
        d="M39.5 44 A20.5 20.5 0 0 1 80.5 44"
        stroke="#FFFFFF"
        strokeWidth="2.2"
        fill="none"
      />

      {/* Battery Terminals (Left & Right Posts) */}
      <rect x="40.5" y="29" width="8" height="6" rx="1" fill={batteryStroke} />
      <rect x="71.5" y="29" width="8" height="6" rx="1" fill={batteryStroke} />

      {/* Battery Main Body */}
      <rect
        x="34"
        y="34.5"
        width="52"
        height="31"
        rx="3.5"
        fill={batteryBg}
        stroke={batteryStroke}
        strokeWidth="3.4"
      />
      {/* Top Cap Bar */}
      <rect x="34" y="34.5" width="52" height="7" rx="1.5" fill={batteryStroke} />

      {/* Minus (-) and Plus (+) Polarity Marks */}
      <rect x="40" y="48.2" width="7.5" height="2.4" rx="1" fill={batteryStroke} />
      <rect x="72.5" y="48.2" width="7.5" height="2.4" rx="1" fill={batteryStroke} />
      <rect x="75.1" y="45.6" width="2.4" height="7.6" rx="1" fill={batteryStroke} />

      {/* Center Power Lightning Bolt */}
      <polygon
        points="62.2,41.5 53.5,52.2 59.5,52.2 57.6,62 66.8,50.5 60.8,50.5"
        fill={boltFill}
      />

      {/* Horizon Swoosh Arc Underneath Battery */}
      <path
        d="M20 71 Q60 63 100 71"
        stroke={arcStroke}
        strokeWidth="2.6"
        strokeLinecap="round"
        fill="none"
      />
    </svg>
  );

  if (iconOnly) {
    return (
      <div
        className={`inline-flex items-center justify-center rounded-xl ${
          isThermal
            ? 'bg-white'
            : 'bg-gradient-to-br from-slate-50 to-blue-50/90 border border-slate-200/90 p-1 shadow-xs'
        } ${className}`}
      >
        {svgMark}
      </div>
    );
  }

  return (
    <div className={`inline-flex flex-col items-center justify-center select-none ${className}`}>
      {svgMark}
      <div className="text-center mt-0.5 leading-none">
        <p
          className={`font-black uppercase tracking-[0.06em] font-display ${
            isThermal ? 'text-slate-950' : 'text-slate-900'
          } ${
            size === 'sm'
              ? 'text-[14px]'
              : size === 'lg'
              ? 'text-[24px]'
              : 'text-[18px]'
          }`}
        >
          AL MAKKAH
        </p>
        <p
          className={`font-bold tracking-[0.04em] mt-0.5 ${
            isThermal ? 'text-slate-950' : 'text-blue-700'
          } ${
            size === 'sm'
              ? 'text-[8.5px]'
              : size === 'lg'
              ? 'text-[12.5px]'
              : 'text-[10px]'
          }`}
        >
          — Battery &amp; Solar System —
        </p>
      </div>
    </div>
  );
});
