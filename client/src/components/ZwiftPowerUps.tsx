import React from 'react';

export type ZwiftPowerUpId =
  | 'aero'
  | 'feather'
  | 'draft'
  | 'anvil'
  | 'ghost'
  | 'steamroller'
  | 'burrito';

export interface ZwiftPowerUpMeta {
  id: ZwiftPowerUpId;
  name: string;
  shortName: string;
  duration: string;
  description: string;
  bgFrom: string;
  bgTo: string;
  border: string;
}

export const ZWIFT_POWERUPS: Record<ZwiftPowerUpId, ZwiftPowerUpMeta> = {
  aero: {
    id: 'aero',
    name: 'Aero Boost',
    shortName: 'Aero',
    duration: '15s',
    description: 'Reduces aerodynamic drag by 25% — ideal for sprints & flat finishes',
    bgFrom: '#0ea5e9',
    bgTo: '#0369a1',
    border: '#7dd3fc',
  },
  feather: {
    id: 'feather',
    name: 'Feather (Lightweight)',
    shortName: 'Feather',
    duration: '30s',
    description: 'Reduces rider weight by 10% — ideal for KOMs & steep climbs',
    bgFrom: '#14b8a6',
    bgTo: '#0f766e',
    border: '#5eead4',
  },
  draft: {
    id: 'draft',
    name: 'Draft Boost',
    shortName: 'Draft',
    duration: '30s',
    description: 'Increases drafting effect by 50% when riding behind other riders',
    bgFrom: '#22c55e',
    bgTo: '#15803d',
    border: '#86efac',
  },
  anvil: {
    id: 'anvil',
    name: 'Anvil',
    shortName: 'Anvil',
    duration: '30s',
    description: 'Adds 50 kg for blistering downhill descending speed',
    bgFrom: '#f97316',
    bgTo: '#9a3412',
    border: '#fdba74',
  },
  ghost: {
    id: 'ghost',
    name: 'Ghost (Invisibility)',
    shortName: 'Ghost',
    duration: '10s',
    description: 'Makes your avatar invisible to other riders for surprise attacks',
    bgFrom: '#a855f7',
    bgTo: '#6b21a8',
    border: '#d8b4fe',
  },
  steamroller: {
    id: 'steamroller',
    name: 'Steamroller',
    shortName: 'Roller',
    duration: '30s',
    description: 'Minimizes rolling resistance on dirt, gravel, and cobbles',
    bgFrom: '#eab308',
    bgTo: '#a16207',
    border: '#fde047',
  },
  burrito: {
    id: 'burrito',
    name: 'Burrito',
    shortName: 'Burrito',
    duration: '10s',
    description: 'Makes you undraftable for riders behind you',
    bgFrom: '#ef4444',
    bgTo: '#991b1b',
    border: '#fca5a5',
  },
};

export const ZwiftPowerUpBadge: React.FC<{
  id: ZwiftPowerUpId;
  size?: number;
  className?: string;
}> = ({ id, size = 20, className = '' }) => {
  const meta = ZWIFT_POWERUPS[id];
  const gradId = `zpu-${id}-${size}`;

  return (
    <span
      title={`${meta.name} (${meta.duration}) — ${meta.description}`}
      style={{ width: size, height: size }}
      className={`inline-flex items-center justify-center shrink-0 select-none ${className}`}
    >
      <svg
        viewBox="0 0 32 32"
        width={size}
        height={size}
        className="drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)]"
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={meta.bgFrom} />
            <stop offset="100%" stopColor={meta.bgTo} />
          </linearGradient>
        </defs>

        {/* Modern Zwift rounded-hex Power-Up shield */}
        <path
          d="M16 1.5 L28.5 8.5 L28.5 23.5 L16 30.5 L3.5 23.5 L3.5 8.5 Z"
          fill={`url(#${gradId})`}
          stroke={meta.border}
          strokeWidth="1.8"
          strokeLinejoin="round"
        />

        {/* Aero Helmet (new Zwift Aero Boost icon) */}
        {id === 'aero' && (
          <g fill="#ffffff">
            <path d="M8 18 C8 12.2 13 9.5 19.2 10 C23.2 10.3 25.5 12.5 26 15.5 L22.5 16.2 C21.5 17.8 18.8 18.5 15.5 18.5 L8 18 Z" />
            <path d="M18.2 13.4 L24.6 13.6 C24.3 15.2 22.8 16.4 20.4 16.4 L18.2 13.4 Z" fill="#0c4a6e" />
            <rect x="6.5" y="20.5" width="10" height="1.8" rx="0.9" opacity="0.95" />
            <rect x="9.5" y="23.2" width="12.5" height="1.6" rx="0.8" opacity="0.75" />
          </g>
        )}

        {/* Feather (new Zwift Lightweight icon) */}
        {id === 'feather' && (
          <g>
            <path
              d="M23.5 7.5 C18 8 12.5 11.5 9.5 18.5 L12.5 19.5 C17.5 18.5 22.5 13.5 23.5 7.5 Z"
              fill="#ffffff"
            />
            <path
              d="M9.5 18.5 L7.5 24.5 M10.5 19 C14 15.5 18 12 22 9"
              stroke="#0f766e"
              strokeWidth="1.5"
              strokeLinecap="round"
              fill="none"
            />
            <line x1="8" y1="24" x2="11.5" y2="18.5" stroke="#ffffff" strokeWidth="1.8" strokeLinecap="round" />
          </g>
        )}

        {/* Draft Boost Van / Slipstream (new Zwift Draft Boost icon) */}
        {id === 'draft' && (
          <g fill="#ffffff">
            <path d="M10 12 H21 L24.5 16 V21.5 H9 V13 A1 1 0 0 1 10 12 Z" />
            <rect x="19" y="13.5" width="3.5" height="2.8" rx="0.4" fill="#15803d" />
            <circle cx="13" cy="22" r="2.2" fill="#052e16" stroke="#ffffff" strokeWidth="1.1" />
            <circle cx="21" cy="22" r="2.2" fill="#052e16" stroke="#ffffff" strokeWidth="1.1" />
            <line x1="5.5" y1="14.5" x2="8" y2="14.5" stroke="#bbf7d0" strokeWidth="1.6" strokeLinecap="round" />
            <line x1="4.8" y1="18" x2="8" y2="18" stroke="#bbf7d0" strokeWidth="1.6" strokeLinecap="round" />
          </g>
        )}

        {/* Anvil (new Zwift Anvil icon) */}
        {id === 'anvil' && (
          <g fill="#ffffff">
            <path d="M6.5 12 H24.5 V15.5 C21.5 15.5 20.5 17.5 20.5 19.5 H23.5 V22.5 H8.5 V19.5 H11.5 C11.5 17.5 10.5 16 6.5 14.5 Z" />
            <path d="M16 7.5 V11 M13.8 9.2 L16 11.4 L18.2 9.2" stroke="#fed7aa" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          </g>
        )}

        {/* Ghost (new Zwift Invisibility icon) */}
        {id === 'ghost' && (
          <g fill="#ffffff">
            <path d="M10 23 V14.5 A6 6 0 0 1 22 14.5 V23 L19.5 21 L17.5 23 L16 21 L14.5 23 L12.5 21 Z" />
            <circle cx="13.8" cy="14.5" r="1.4" fill="#581c87" />
            <circle cx="18.2" cy="14.5" r="1.4" fill="#581c87" />
          </g>
        )}

        {/* Steamroller (new Zwift Steamroller icon) */}
        {id === 'steamroller' && (
          <g fill="#ffffff">
            <rect x="8.5" y="13" width="9" height="5.5" rx="1" />
            <rect x="10" y="9.5" width="5.5" height="3.5" rx="0.6" />
            <circle cx="11.5" cy="21" r="2.6" fill="#713f12" stroke="#ffffff" strokeWidth="1.4" />
            <circle cx="20.5" cy="20.5" r="3.4" fill="#fef08a" stroke="#ffffff" strokeWidth="1.4" />
          </g>
        )}

        {/* Burrito (new Zwift Burrito icon) */}
        {id === 'burrito' && (
          <g>
            <rect
              x="9"
              y="12"
              width="14"
              height="8.5"
              rx="4.2"
              transform="rotate(-24 16 16)"
              fill="#ffffff"
            />
            <path
              d="M11 19 L19.5 15"
              stroke="#dc2626"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
          </g>
        )}
      </svg>
    </span>
  );
};
