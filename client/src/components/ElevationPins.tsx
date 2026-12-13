import React, { useId } from 'react';
import { Sparkles, X } from 'lucide-react';
import { ColorPaletteInput } from './PanelAppearanceBar';

export type PinStyleId =
  | 'fs-crest'
  | 'avatar'
  | 'aero-cyclist'
  | 'cyber-helmet'
  | 'crown'
  | 'crosshair'
  | 'rocket'
  | 'skull'
  | 'bolt'
  | 'flame'
  | 'diamond'
  | 'star'
  | 'trophy'
  | 'fs-logo'
  | 'neon-node'
  | 'hex-pin'
  // Legacy aliases kept for seamless backwards compatibility
  | 'teardrop'
  | 'round-pin'
  | 'map-ring'
  | 'lollipop'
  | 'gauge-pin'
  | 'slant-pin'
  | 'balloon'
  | 'bottle'
  | 'ring-stick'
  | 'heart'
  | 'leaf';

export interface PinSettings {
  pinSize: number; // 0.5..2.5 (default 1.05)
  colorByCategory: boolean;
  showMyPin: boolean;
  myPinColor: string;
  showTeamMembers: boolean;
  teamColor: string;
  teamTagFilter: string;
  showMarkedRiders: boolean;
  markedColor: string;
  showFollowing: boolean;
  followingColor: string;
  showRobopacers: boolean;
  robopacerShowGap: boolean;
  showLeadersSweepers: boolean;
  showAllRiders: boolean;
  emphasizeRiders: boolean;
  emphasizeFilter: string;
  emphasizeShowDistanceGap: boolean;
  emphasizeShowTimeGap: boolean;
  badgeBgOpacity: number;
  pinStyle: PinStyleId;
  otherPinStyle: 'same' | PinStyleId;
  pulseMyPin: boolean;
  attackGlow: boolean;
  powerUpHalo: boolean;
  showMyWkgTag: boolean;
  useCustomPin: boolean;
  customPinValue: string;
}

export const DEFAULT_PIN_SETTINGS: PinSettings = {
  pinSize: 1.05,
  colorByCategory: false,
  showMyPin: true,
  myPinColor: '#ff1f8e',
  showTeamMembers: true,
  teamColor: '#f5b700',
  teamTagFilter: '(FS)',
  showMarkedRiders: true,
  markedColor: '#c084fc',
  showFollowing: false,
  followingColor: '#ff1f8e',
  showRobopacers: false,
  robopacerShowGap: false,
  showLeadersSweepers: false,
  showAllRiders: true,
  emphasizeRiders: false,
  emphasizeFilter: '',
  emphasizeShowDistanceGap: false,
  emphasizeShowTimeGap: false,
  badgeBgOpacity: 0.65,
  pinStyle: 'fs-crest',
  otherPinStyle: 'neon-node',
  pulseMyPin: true,
  attackGlow: true,
  powerUpHalo: true,
  showMyWkgTag: true,
  useCustomPin: false,
  customPinValue: '',
};

const PINS_STORAGE_KEY = 'fs-elevation-pins-v2';
const LEGACY_PINS_STORAGE_KEY = 'fs-elevation-pins-v1';

export function loadPinSettings(): PinSettings {
  try {
    const raw = localStorage.getItem(PINS_STORAGE_KEY);
    if (raw) {
      return { ...DEFAULT_PIN_SETTINGS, ...(JSON.parse(raw) as Partial<PinSettings>) };
    }
    // Seamlessly carry forward team filter / colors from v1 while upgrading to the new FS Neon Crest + Cyber Orb defaults
    const legacyRaw = localStorage.getItem(LEGACY_PINS_STORAGE_KEY);
    if (legacyRaw) {
      const legacy = JSON.parse(legacyRaw) as Partial<PinSettings>;
      return {
        ...DEFAULT_PIN_SETTINGS,
        pinSize: legacy.pinSize ?? DEFAULT_PIN_SETTINGS.pinSize,
        colorByCategory: legacy.colorByCategory ?? DEFAULT_PIN_SETTINGS.colorByCategory,
        showMyPin: legacy.showMyPin ?? DEFAULT_PIN_SETTINGS.showMyPin,
        myPinColor: legacy.myPinColor ?? DEFAULT_PIN_SETTINGS.myPinColor,
        showTeamMembers: legacy.showTeamMembers ?? DEFAULT_PIN_SETTINGS.showTeamMembers,
        teamColor: legacy.teamColor ?? DEFAULT_PIN_SETTINGS.teamColor,
        teamTagFilter: legacy.teamTagFilter ?? DEFAULT_PIN_SETTINGS.teamTagFilter,
        showMarkedRiders: legacy.showMarkedRiders ?? DEFAULT_PIN_SETTINGS.showMarkedRiders,
        markedColor: legacy.markedColor ?? DEFAULT_PIN_SETTINGS.markedColor,
        showFollowing: legacy.showFollowing ?? DEFAULT_PIN_SETTINGS.showFollowing,
        followingColor: legacy.followingColor ?? DEFAULT_PIN_SETTINGS.followingColor,
        showRobopacers: legacy.showRobopacers ?? DEFAULT_PIN_SETTINGS.showRobopacers,
        robopacerShowGap: legacy.robopacerShowGap ?? DEFAULT_PIN_SETTINGS.robopacerShowGap,
        showAllRiders: legacy.showAllRiders ?? DEFAULT_PIN_SETTINGS.showAllRiders,
        emphasizeRiders: legacy.emphasizeRiders ?? DEFAULT_PIN_SETTINGS.emphasizeRiders,
        emphasizeFilter: legacy.emphasizeFilter ?? DEFAULT_PIN_SETTINGS.emphasizeFilter,
        emphasizeShowDistanceGap:
          legacy.emphasizeShowDistanceGap ?? DEFAULT_PIN_SETTINGS.emphasizeShowDistanceGap,
        emphasizeShowTimeGap: legacy.emphasizeShowTimeGap ?? DEFAULT_PIN_SETTINGS.emphasizeShowTimeGap,
        useCustomPin: legacy.useCustomPin ?? DEFAULT_PIN_SETTINGS.useCustomPin,
        customPinValue: legacy.customPinValue ?? DEFAULT_PIN_SETTINGS.customPinValue,
      };
    }
    return DEFAULT_PIN_SETTINGS;
  } catch {
    return DEFAULT_PIN_SETTINGS;
  }
}

export function savePinSettings(settings: PinSettings): void {
  try {
    localStorage.setItem(PINS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore
  }
}

export const PIN_STYLES: Array<{ id: PinStyleId; label: string; tag?: string }> = [
  { id: 'fs-crest', label: 'FS Crest', tag: 'PRO' },
  { id: 'avatar', label: 'Rider Photo', tag: 'LIVE' },
  { id: 'aero-cyclist', label: 'Aero Pro' },
  { id: 'cyber-helmet', label: 'TT Helmet' },
  { id: 'crown', label: 'KOM Crown' },
  { id: 'crosshair', label: 'Radar Lock' },
  { id: 'rocket', label: 'Breakaway' },
  { id: 'skull', label: 'Pain Cave' },
  { id: 'bolt', label: 'Plasma Bolt' },
  { id: 'flame', label: 'Inferno' },
  { id: 'diamond', label: 'Cyber Gem' },
  { id: 'star', label: 'Supernova' },
  { id: 'trophy', label: 'Podium Cup' },
  { id: 'fs-logo', label: 'FS Ring' },
  { id: 'neon-node', label: 'Cyber Orb' },
  { id: 'hex-pin', label: 'Carbon Hex' },
];

export function getCategoryColor(pen: string, wkg: number | null): string {
  const clean = (pen || '').replace(/^PEN\s+/i, '').trim().toUpperCase();
  if (clean === 'A' || clean === 'A+') return '#ff2e63';
  if (clean === 'B') return '#22c55e';
  if (clean === 'C') return '#38bdf8';
  if (clean === 'D') return '#f5b700';
  if (clean === 'E') return '#c084fc';
  if (wkg !== null) {
    if (wkg >= 4.0) return '#ff2e63';
    if (wkg >= 3.2) return '#22c55e';
    if (wkg >= 2.5) return '#38bdf8';
    return '#f5b700';
  }
  return '#e4e4e7';
}

function getInitials(name?: string): string {
  if (!name) return 'FS';
  const cleaned = name
    .replace(/\[[^\]]*\]|\([^)]*\)/g, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (cleaned.length === 0) return 'FS';
  if (cleaned.length === 1) return cleaned[0].slice(0, 2).toUpperCase();
  return `${cleaned[0][0] ?? ''}${cleaned[cleaned.length - 1][0] ?? ''}`.toUpperCase();
}

export const PinGlyph: React.FC<{
  styleId: PinStyleId;
  color: string;
  sizePx?: number;
  strokeColor?: string;
  customValue?: string;
  useCustom?: boolean;
  avatarUrl?: string | null;
  riderName?: string;
  isMe?: boolean;
  pulse?: boolean;
  isAttacking?: boolean;
  glowColor?: string | null;
}> = ({
  styleId,
  color,
  sizePx = 26,
  customValue,
  useCustom = false,
  avatarUrl,
  riderName,
  isMe = false,
  pulse = false,
  isAttacking = false,
  glowColor = null,
}) => {
  const uid = useId().replace(/:/g, '');
  const activeGlow = glowColor || (isAttacking ? '#ff4d00' : color);

  if (useCustom && customValue?.trim()) {
    const val = customValue.trim();
    if (/^https?:\/\//i.test(val)) {
      return (
        <div className="relative flex flex-col items-center leading-none">
          <img
            src={val}
            alt="pin"
            style={{
              width: sizePx,
              height: sizePx,
              filter: `drop-shadow(0 0 6px ${activeGlow})`,
            }}
            className="object-contain"
            draggable={false}
          />
          <div
            style={{
              height: Math.max(4, Math.round(sizePx * 0.22)),
              background: `linear-gradient(180deg, ${color}, #ffffff)`,
            }}
            className="w-[2px] rounded-b-full"
          />
        </div>
      );
    }
    return (
      <div className="relative flex flex-col items-center leading-none">
        <span
          style={{
            fontSize: `${Math.round(sizePx * 0.85)}px`,
            color,
            textShadow: `0 0 10px ${activeGlow}, 0 2px 4px rgba(0,0,0,0.95)`,
          }}
          className="leading-none font-black select-none"
        >
          {val.slice(0, 4)}
        </span>
      </div>
    );
  }

  // Live Rider Avatar Photo Medallion Pin
  if (styleId === 'avatar') {
    const dim = Math.max(18, Math.round(sizePx * 0.88));
    const stemH = Math.max(6, Math.round(sizePx * 0.3));
    return (
      <div
        className={`relative flex flex-col items-center leading-none ${
          isAttacking ? 'fs-attack-glow' : ''
        }`}
      >
        {pulse && (
          <span
            style={{
              width: dim + 4,
              height: dim + 4,
              borderColor: activeGlow,
              boxShadow: `0 0 12px ${activeGlow}`,
            }}
            className="fs-beacon-ring pointer-events-none absolute top-[-2px] rounded-full border-2"
          />
        )}
        <div
          style={{
            width: dim,
            height: dim,
            borderColor: color,
            boxShadow: `0 0 10px ${activeGlow}dd, inset 0 0 6px rgba(255,255,255,0.45)`,
            background: `linear-gradient(135deg, #2b0938, #120616)`,
          }}
          className="relative rounded-full border-[2px] flex items-center justify-center overflow-hidden"
        >
          {avatarUrl ? (
            <img
              src={avatarUrl}
              alt={riderName || 'Rider'}
              draggable={false}
              className="h-full w-full object-cover"
            />
          ) : (
            <span
              style={{
                fontSize: `${Math.max(8, Math.round(dim * 0.42))}px`,
                color: '#ffffff',
                textShadow: `0 0 6px ${color}`,
              }}
              className="font-black tracking-tighter select-none"
            >
              {getInitials(riderName)}
            </span>
          )}
          <div className="pointer-events-none absolute inset-0 rounded-full bg-gradient-to-b from-white/30 via-transparent to-black/30" />
        </div>
        <div
          style={{
            height: stemH,
            background: `linear-gradient(180deg, ${color}, #ffffff)`,
            boxShadow: `0 0 6px ${activeGlow}`,
          }}
          className="w-[2px] rounded-b-full"
        />
        {isMe && (
          <div
            style={{ backgroundColor: '#ffffff', boxShadow: `0 0 8px 2px ${activeGlow}` }}
            className="h-[4px] w-[4px] -mt-[1px] rounded-full"
          />
        )}
      </div>
    );
  }

  // Signature FS Neon Hex Crest (HERO DEFAULT!)
  if (styleId === 'fs-crest') {
    const dim = Math.max(20, Math.round(sizePx * 0.96));
    const stemH = Math.max(7, Math.round(sizePx * 0.34));
    return (
      <div
        className={`relative flex flex-col items-center leading-none ${
          isAttacking ? 'fs-attack-glow' : ''
        }`}
      >
        {pulse && (
          <span
            style={{
              width: dim + 6,
              height: dim + 6,
              borderColor: activeGlow,
              boxShadow: `0 0 14px ${activeGlow}`,
            }}
            className="fs-beacon-ring pointer-events-none absolute top-[-3px] rounded-full border-2"
          />
        )}
        <div
          style={{
            width: dim,
            height: dim,
            clipPath: 'polygon(50% 0%, 95% 25%, 95% 75%, 50% 100%, 5% 75%, 5% 25%)',
            background: `linear-gradient(145deg, #ffffff 0%, ${color} 35%, #f5b700 100%)`,
            filter: `drop-shadow(0 0 8px ${activeGlow})`,
            padding: '2px',
          }}
          className="flex items-center justify-center"
        >
          <div
            style={{
              clipPath: 'polygon(50% 0%, 95% 25%, 95% 75%, 50% 100%, 5% 75%, 5% 25%)',
              background: 'radial-gradient(circle at 30% 25%, #3b0d4c 0%, #120616 78%)',
            }}
            className="h-full w-full flex items-center justify-center p-[2px]"
          >
            <img
              src="/fs-logo.png"
              alt="FS"
              draggable={false}
              className="h-full w-full object-contain drop-shadow-[0_0_4px_rgba(255,31,142,0.85)]"
            />
          </div>
        </div>
        <div
          style={{
            height: stemH,
            background: `linear-gradient(180deg, #f5b700 0%, ${color} 55%, #ffffff 100%)`,
            boxShadow: `0 0 7px ${activeGlow}`,
          }}
          className="w-[2.5px] -mt-[1px] rounded-b-full"
        />
        {isMe && (
          <div
            style={{ backgroundColor: '#ffffff', boxShadow: `0 0 9px 2.5px ${activeGlow}` }}
            className="h-[4.5px] w-[4.5px] -mt-[1.5px] rounded-full"
          />
        )}
      </div>
    );
  }

  // Glossy Dual-Ring FS Logo Medallion
  if (styleId === 'fs-logo') {
    const dim = Math.max(18, Math.round(sizePx * 0.88));
    const stemH = Math.max(6, Math.round(sizePx * 0.3));
    return (
      <div
        className={`relative flex flex-col items-center leading-none ${
          isAttacking ? 'fs-attack-glow' : ''
        }`}
      >
        {pulse && (
          <span
            style={{
              width: dim + 4,
              height: dim + 4,
              borderColor: activeGlow,
              boxShadow: `0 0 12px ${activeGlow}`,
            }}
            className="fs-beacon-ring pointer-events-none absolute top-[-2px] rounded-full border-2"
          />
        )}
        <div
          style={{
            width: dim,
            height: dim,
            borderColor: color,
            boxShadow: `0 0 11px ${activeGlow}dd, inset 0 0 6px ${color}88`,
            background: 'radial-gradient(circle at 30% 25%, #370d47, #120616 80%)',
          }}
          className="relative rounded-full border-[2px] p-[2px] flex items-center justify-center overflow-hidden"
        >
          <img
            src="/fs-logo.png"
            alt="FS"
            draggable={false}
            className="h-full w-full object-contain"
          />
          <div className="pointer-events-none absolute inset-0 rounded-full bg-gradient-to-b from-white/30 via-transparent to-transparent" />
        </div>
        <div
          style={{
            height: stemH,
            background: `linear-gradient(180deg, ${color}, #ffffff)`,
            boxShadow: `0 0 6px ${activeGlow}`,
          }}
          className="w-[2px] rounded-b-full"
        />
        {isMe && (
          <div
            style={{ backgroundColor: '#ffffff', boxShadow: `0 0 8px 2px ${activeGlow}` }}
            className="h-[4px] w-[4px] -mt-[1px] rounded-full"
          />
        )}
      </div>
    );
  }

  // Sleek 3D Cyber Orb Node (ULTRA-CLEAN PELOTON DEFAULT!)
  if (styleId === 'neon-node') {
    const dim = Math.max(10, Math.round(sizePx * 0.56));
    const stemH = Math.max(6, Math.round(sizePx * 0.34));
    return (
      <div
        className={`relative flex flex-col items-center leading-none ${
          isAttacking ? 'fs-attack-glow' : ''
        }`}
      >
        {pulse && (
          <span
            style={{
              width: dim + 6,
              height: dim + 6,
              borderColor: activeGlow,
              boxShadow: `0 0 12px ${activeGlow}`,
            }}
            className="fs-beacon-ring pointer-events-none absolute top-[-3px] rounded-full border-2"
          />
        )}
        <div
          style={{
            width: dim,
            height: dim,
            background: `radial-gradient(circle at 32% 28%, #ffffff 0%, ${color} 46%, #14051c 100%)`,
            border: `1.5px solid rgba(255,255,255,0.85)`,
            boxShadow: `0 0 9px ${activeGlow}ee`,
          }}
          className="rounded-full"
        />
        <div
          style={{
            height: stemH,
            background: `linear-gradient(180deg, ${color}ee 0%, rgba(255,255,255,0.85) 100%)`,
          }}
          className="w-[1.5px] rounded-b-full"
        />
        {isMe && (
          <div
            style={{ backgroundColor: '#ffffff', boxShadow: `0 0 8px 2px ${activeGlow}` }}
            className="h-[4px] w-[4px] -mt-[1px] rounded-full"
          />
        )}
      </div>
    );
  }

  // All 3D-shaded Neon Esports Vector Pin Styles
  const svgW = Math.round(sizePx * 0.92);
  const svgH = Math.round(sizePx * 1.15);
  const gMain = `pin-m-${uid}`;
  const gShine = `pin-s-${uid}`;
  const gStem = `pin-t-${uid}`;

  return (
    <div
      className={`relative flex flex-col items-center leading-none ${
        isAttacking ? 'fs-attack-glow' : ''
      }`}
    >
      {pulse && (
        <span
          style={{
            width: Math.round(sizePx * 0.95),
            height: Math.round(sizePx * 0.95),
            borderColor: activeGlow,
            boxShadow: `0 0 14px ${activeGlow}`,
          }}
          className="fs-beacon-ring pointer-events-none absolute top-[1px] rounded-full border-2"
        />
      )}
      <svg
        viewBox="0 0 32 40"
        style={{
          width: svgW,
          height: svgH,
          filter: `drop-shadow(0 0 ${isMe ? 7 : 4}px ${activeGlow}) drop-shadow(0 2px 3px rgba(0,0,0,0.92))`,
        }}
        className="overflow-visible"
      >
        <defs>
          <linearGradient id={gMain} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.95" />
            <stop offset="28%" stopColor={color} />
            <stop offset="100%" stopColor="#1c0624" />
          </linearGradient>
          <linearGradient id={gShine} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.85" />
            <stop offset="50%" stopColor={color} />
            <stop offset="100%" stopColor={color} stopOpacity="0.85" />
          </linearGradient>
          <linearGradient id={gStem} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} />
            <stop offset="100%" stopColor="#ffffff" />
          </linearGradient>
        </defs>

        {/* Pro Aero Sprinter Cyclist */}
        {styleId === 'aero-cyclist' && (
          <>
            <line x1="16" y1="24" x2="16" y2="38" stroke={`url(#${gStem})`} strokeWidth="2.4" strokeLinecap="round" />
            <circle cx="16" cy="14" r="11.5" fill="#13051a" stroke={`url(#${gShine})`} strokeWidth="2.2" />
            {/* Kinetic speed lines */}
            <line x1="5" y1="11" x2="9" y2="11" stroke={color} strokeWidth="1.2" strokeLinecap="round" opacity="0.8" />
            <line x1="4" y1="14" x2="8" y2="14" stroke="#ffffff" strokeWidth="1.2" strokeLinecap="round" opacity="0.9" />
            {/* Aero tucked cyclist silhouette */}
            <circle cx="11.5" cy="18.2" r="2.8" fill="none" stroke={color} strokeWidth="1.6" />
            <circle cx="21.5" cy="18.2" r="2.8" fill="none" stroke={color} strokeWidth="1.6" />
            <path d="M11.5 18.2 L16.2 14.5 L20.5 15 L21.5 18.2" fill="none" stroke="#ffffff" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M13 13.5 C15 10.5 18.5 10.5 21.2 12.2" fill="none" stroke="#ffffff" strokeWidth="2.1" strokeLinecap="round" />
            <circle cx="22.2" cy="11.2" r="2" fill={color} stroke="#ffffff" strokeWidth="0.9" />
          </>
        )}

        {/* Aero TT Cyber Helmet */}
        {styleId === 'cyber-helmet' && (
          <>
            <line x1="16" y1="24" x2="16" y2="38" stroke={`url(#${gStem})`} strokeWidth="2.4" strokeLinecap="round" />
            <path
              d="M5 17 C6 8.5 14 5.5 22.5 7.5 C26.5 8.5 28.5 11.5 28.5 15.5 C28.5 19.2 25 22 20 22 L8 22 C6 22 4.6 19.8 5 17 Z"
              fill={`url(#${gMain})`}
              stroke="#ffffff"
              strokeWidth="1.4"
              strokeLinejoin="round"
            />
            {/* Reflective Holographic Visor */}
            <path
              d="M17.5 12.2 C21.5 11.5 26 12.5 27.6 15.6 C27.2 18.4 24.4 20.2 20 20.2 L16.5 20.2 Z"
              fill="#0b1120"
              stroke="#38bdf8"
              strokeWidth="1.2"
            />
            <path d="M19 14 L25 14.8" stroke="#ffffff" strokeWidth="1.4" strokeLinecap="round" opacity="0.85" />
            {/* Aero tail vent */}
            <path d="M8.5 15.5 L14 14.2" stroke="#ffffff" strokeWidth="1.4" strokeLinecap="round" opacity="0.7" />
          </>
        )}

        {/* 3D Royal KOM / Sprint Crown */}
        {styleId === 'crown' && (
          <>
            <line x1="16" y1="25" x2="16" y2="38" stroke={`url(#${gStem})`} strokeWidth="2.4" strokeLinecap="round" />
            <path
              d="M5 23 L3.5 10.5 L11 16 L16 6.5 L21 16 L28.5 10.5 L27 23 Z"
              fill={`url(#${gShine})`}
              stroke="#ffffff"
              strokeWidth="1.4"
              strokeLinejoin="round"
            />
            <rect x="5" y="21.5" width="22" height="3.2" rx="1.2" fill="#180720" stroke={color} strokeWidth="1.1" />
            <circle cx="16" cy="5.5" r="2" fill="#ffffff" />
            <circle cx="3.8" cy="9.8" r="1.6" fill="#f5b700" />
            <circle cx="28.2" cy="9.8" r="1.6" fill="#f5b700" />
            <circle cx="16" cy="17.5" r="2" fill="#ffffff" opacity="0.9" />
          </>
        )}

        {/* Tactical Chase Radar Crosshair */}
        {styleId === 'crosshair' && (
          <>
            <line x1="16" y1="25" x2="16" y2="38" stroke={`url(#${gStem})`} strokeWidth="2.2" strokeLinecap="round" />
            <circle cx="16" cy="14" r="10.5" fill="#120616cc" stroke={color} strokeWidth="2" strokeDasharray="10 4" />
            <circle cx="16" cy="14" r="6" fill="none" stroke="#ffffff" strokeWidth="1.3" opacity="0.85" />
            <line x1="16" y1="2" x2="16" y2="7.5" stroke="#ffffff" strokeWidth="1.8" strokeLinecap="round" />
            <line x1="16" y1="20.5" x2="16" y2="26" stroke="#ffffff" strokeWidth="1.8" strokeLinecap="round" />
            <line x1="4" y1="14" x2="9.5" y2="14" stroke="#ffffff" strokeWidth="1.8" strokeLinecap="round" />
            <line x1="22.5" y1="14" x2="28" y2="14" stroke="#ffffff" strokeWidth="1.8" strokeLinecap="round" />
            <circle cx="16" cy="14" r="2.8" fill={color} stroke="#ffffff" strokeWidth="1" />
          </>
        )}

        {/* Breakaway Rocket Ship */}
        {styleId === 'rocket' && (
          <>
            {/* Thruster plasma flame pointing down into road */}
            <path d="M12.5 24 L16 38 L19.5 24 Z" fill="#f5b700" opacity="0.95" />
            <path d="M14 24 L16 33.5 L18 24 Z" fill="#ffffff" />
            {/* Fins */}
            <path d="M10.5 17 L5.5 24 L11 23 Z" fill={color} stroke="#ffffff" strokeWidth="1" strokeLinejoin="round" />
            <path d="M21.5 17 L26.5 24 L21 23 Z" fill={color} stroke="#ffffff" strokeWidth="1" strokeLinejoin="round" />
            {/* Fuselage */}
            <path
              d="M16 3 C20.5 7 22 13 21.5 24 L10.5 24 C10 13 11.5 7 16 3 Z"
              fill={`url(#${gMain})`}
              stroke="#ffffff"
              strokeWidth="1.4"
              strokeLinejoin="round"
            />
            {/* Cockpit window */}
            <circle cx="16" cy="13" r="3" fill="#0f172a" stroke="#38bdf8" strokeWidth="1.3" />
            <circle cx="15" cy="12" r="1" fill="#ffffff" />
          </>
        )}

        {/* Pain Cave Cyber Skull */}
        {styleId === 'skull' && (
          <>
            <line x1="16" y1="26" x2="16" y2="38" stroke={`url(#${gStem})`} strokeWidth="2.3" strokeLinecap="round" />
            <path
              d="M16 4 C9.5 4 6 8.5 6 14.5 C6 18 7.8 20.5 10 22 L10.5 26 L21.5 26 L22 22 C24.2 20.5 26 18 26 14.5 C26 8.5 22.5 4 16 4 Z"
              fill={`url(#${gMain})`}
              stroke="#ffffff"
              strokeWidth="1.4"
              strokeLinejoin="round"
            />
            {/* Glowing cyber eyes */}
            <circle cx="12" cy="14.5" r="2.7" fill="#120616" stroke={color} strokeWidth="1.2" />
            <circle cx="20" cy="14.5" r="2.7" fill="#120616" stroke={color} strokeWidth="1.2" />
            <circle cx="12" cy="14.5" r="1.2" fill="#f5b700" />
            <circle cx="20" cy="14.5" r="1.2" fill="#f5b700" />
            <path d="M15 19.5 L16 17.5 L17 19.5 Z" fill="#120616" />
            <line x1="13" y1="23" x2="13" y2="26" stroke="#120616" strokeWidth="1.4" />
            <line x1="16" y1="23" x2="16" y2="26" stroke="#120616" strokeWidth="1.4" />
            <line x1="19" y1="23" x2="19" y2="26" stroke="#120616" strokeWidth="1.4" />
          </>
        )}

        {/* Hyper Plasma Lightning Bolt */}
        {styleId === 'bolt' && (
          <>
            <line x1="16" y1="26" x2="16" y2="38" stroke={`url(#${gStem})`} strokeWidth="2.3" strokeLinecap="round" />
            <polygon
              points="19,2 6.5,17 15,17 12,30 25.5,13 17,13"
              fill={`url(#${gShine})`}
              stroke="#ffffff"
              strokeWidth="1.6"
              strokeLinejoin="round"
            />
            <polygon points="17.8,6.5 11,15.2 16.5,15.2 14.5,23.5 21.5,14.5 16,14.5" fill="#ffffff" opacity="0.7" />
          </>
        )}

        {/* 3-Layer Molten Inferno Flame */}
        {styleId === 'flame' && (
          <>
            <line x1="16" y1="26" x2="16" y2="38" stroke={`url(#${gStem})`} strokeWidth="2.3" strokeLinecap="round" />
            <path
              d="M16 2 C21 8.5 26 12.5 26 18.5 A10 10 0 0 1 6 18.5 C6 13.5 9.8 10.5 11.8 7.5 C12 11 14 12.2 14.5 12.2 C14 8.2 14.8 5 16 2 Z"
              fill={`url(#${gShine})`}
              stroke="#ffffff"
              strokeWidth="1.4"
              strokeLinejoin="round"
            />
            <path
              d="M16 11 C19 14.5 21 17 21 20 A5 5 0 0 1 11 20 C11 17 13.5 14.5 16 11 Z"
              fill="#f5b700"
            />
            <path
              d="M16 16 C17.8 18 18.5 19.5 18.5 21 A2.5 2.5 0 0 1 13.5 21 C13.5 19.5 14.5 18 16 16 Z"
              fill="#ffffff"
            />
          </>
        )}

        {/* Faceted 3D Holographic Cyber Gem */}
        {styleId === 'diamond' && (
          <>
            <line x1="16" y1="26" x2="16" y2="38" stroke={`url(#${gStem})`} strokeWidth="2.3" strokeLinecap="round" />
            <polygon
              points="16,3 27,14.5 16,26.5 5,14.5"
              fill={`url(#${gMain})`}
              stroke="#ffffff"
              strokeWidth="1.5"
              strokeLinejoin="round"
            />
            <polygon points="16,3 21.5,14.5 16,26.5 10.5,14.5" fill="#ffffff" opacity="0.28" />
            <line x1="5" y1="14.5" x2="27" y2="14.5" stroke="#ffffff" strokeWidth="1" opacity="0.7" />
            <polygon points="16,3 27,14.5 16,14.5" fill="#ffffff" opacity="0.35" />
          </>
        )}

        {/* 3D Faceted Supernova Star */}
        {styleId === 'star' && (
          <>
            <line x1="16" y1="24" x2="16" y2="38" stroke={`url(#${gStem})`} strokeWidth="2.4" strokeLinecap="round" />
            <polygon
              points="16,2.5 19.8,10.5 28.5,11.6 22.1,17.7 23.8,26.4 16,22 8.2,26.4 9.9,17.7 3.5,11.6 12.2,10.5"
              fill={`url(#${gShine})`}
              stroke="#ffffff"
              strokeWidth="1.5"
              strokeLinejoin="round"
            />
            <circle cx="16" cy="14.8" r="2.8" fill="#ffffff" opacity="0.85" />
          </>
        )}

        {/* Podium Championship Trophy */}
        {styleId === 'trophy' && (
          <>
            <line x1="16" y1="26" x2="16" y2="38" stroke={`url(#${gStem})`} strokeWidth="2.3" strokeLinecap="round" />
            {/* Handles */}
            <path d="M9 7.5 C5 7.5 4.5 14 9.5 15" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" />
            <path d="M23 7.5 C27 7.5 27.5 14 22.5 15" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" />
            {/* Cup body */}
            <path
              d="M9 5.5 L23 5.5 L21.5 15.5 C21 19 18.8 21 16 21 C13.2 21 11 19 10.5 15.5 Z"
              fill={`url(#${gShine})`}
              stroke="#ffffff"
              strokeWidth="1.4"
              strokeLinejoin="round"
            />
            <rect x="14" y="21" width="4" height="3" fill={color} />
            <rect x="10.5" y="23.5" width="11" height="2.8" rx="1" fill="#1c0624" stroke="#ffffff" strokeWidth="1" />
            <line x1="12" y1="8.5" x2="12.8" y2="14.5" stroke="#ffffff" strokeWidth="1.5" strokeLinecap="round" opacity="0.85" />
          </>
        )}

        {/* Carbon Hex Core Shield */}
        {styleId === 'hex-pin' && (
          <>
            <line x1="16" y1="26" x2="16" y2="38" stroke={`url(#${gStem})`} strokeWidth="2.4" strokeLinecap="round" />
            <polygon
              points="16,3 26.5,9 26.5,20.5 16,26.5 5.5,20.5 5.5,9"
              fill="#14051c"
              stroke={`url(#${gShine})`}
              strokeWidth="2.4"
              strokeLinejoin="round"
            />
            <polygon
              points="16,8 21.8,11.3 21.8,18.2 16,21.5 10.2,18.2 10.2,11.3"
              fill={`url(#${gMain})`}
              stroke="#ffffff"
              strokeWidth="1"
            />
          </>
        )}

        {/* Upgraded Glossy 3D Fallback for any legacy PinStyleId */}
        {![
          'aero-cyclist',
          'cyber-helmet',
          'crown',
          'crosshair',
          'rocket',
          'skull',
          'bolt',
          'flame',
          'diamond',
          'star',
          'trophy',
          'hex-pin',
        ].includes(styleId) && (
          <>
            <path
              d="M16 38 C16 38 27 23 27 14 A11 11 0 1 0 5 14 C5 23 16 38 16 38 Z"
              fill={`url(#${gMain})`}
              stroke="#ffffff"
              strokeWidth="1.5"
            />
            <circle cx="16" cy="14" r="4.5" fill="#14051c" stroke="#ffffff" strokeWidth="1.3" />
            <circle cx="14.5" cy="12.5" r="1.5" fill="#ffffff" opacity="0.85" />
          </>
        )}

        {/* Glowing road-contact energy dot for YOUR pin */}
        {isMe && <circle cx="16" cy="38.5" r="2.6" fill="#ffffff" stroke={activeGlow} strokeWidth="1.4" />}
      </svg>
    </div>
  );
};

/** Broadcast Esports Peloton Pod for Groups View on the Elevation Strip */
export const GroupPodPin: React.FC<{
  riders: number;
  gapLabel: string;
  avgWkg: number;
  color: string;
  isWatchingGroup?: boolean;
}> = ({ riders, gapLabel, avgWkg, color, isWatchingGroup = false }) => {
  return (
    <div className="flex flex-col items-center leading-none">
      <div
        style={{
          borderColor: isWatchingGroup ? '#ff1f8e' : color,
          boxShadow: `0 0 12px ${isWatchingGroup ? '#ff1f8e' : color}99`,
          background: isWatchingGroup
            ? 'linear-gradient(135deg, rgba(46,10,58,0.96), rgba(255,31,142,0.38))'
            : 'linear-gradient(135deg, rgba(20,7,28,0.95), rgba(38,12,52,0.88))',
        }}
        className="inline-flex items-center gap-1 rounded-full border-[1.5px] px-2 py-0.5 whitespace-nowrap backdrop-blur-sm"
      >
        <span
          style={{ backgroundColor: isWatchingGroup ? '#ff1f8e' : color }}
          className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 text-[9px] font-black text-black"
        >
          {riders}
        </span>
        <span className="text-[10px] font-black font-mono-tabular text-white tracking-tight">
          {gapLabel}
        </span>
        {avgWkg > 0 && (
          <span className="text-[9px] font-mono-tabular font-bold text-amber-300">
            {avgWkg.toFixed(1)}w
          </span>
        )}
      </div>
      <div
        style={{
          background: `linear-gradient(180deg, ${isWatchingGroup ? '#ff1f8e' : color}, #ffffff)`,
          boxShadow: `0 0 6px ${isWatchingGroup ? '#ff1f8e' : color}`,
        }}
        className="h-3.5 w-[2px]"
      />
      <div
        style={{
          backgroundColor: '#ffffff',
          boxShadow: `0 0 8px 2px ${isWatchingGroup ? '#ff1f8e' : color}`,
        }}
        className="h-[4px] w-[4px] -mt-[1px] rounded-full"
      />
    </div>
  );
};

interface PinsSettingsPanelProps {
  pins: PinSettings;
  useGroupsView: boolean;
  onUpdatePins: <K extends keyof PinSettings>(key: K, val: PinSettings[K]) => void;
  onToggleGroupsView: (val: boolean) => void;
  onResetPins: () => void;
  onClose: () => void;
}

export const PinsSettingsPanel: React.FC<PinsSettingsPanelProps> = ({
  pins,
  useGroupsView,
  onUpdatePins,
  onToggleGroupsView,
  onResetPins,
  onClose,
}) => {
  return (
    <div className="fs-scroll border-t border-pink-500/35 bg-[#120616]/98 text-zinc-100 text-xs overflow-y-auto max-h-[520px]">
      {/* Header */}
      <div className="sticky top-0 z-10 flex items-center justify-between bg-gradient-to-r from-[#240a30] via-[#1b0824] to-[#240a30] px-4 py-2 border-b border-pink-500/35">
        <div className="flex items-center gap-2">
          <img src="/fs-logo.png" alt="FS" className="h-4 w-4 object-contain" />
          <span className="font-bold text-sm text-amber-300 tracking-wide">
            FS Pro Pin Studio
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onResetPins}
            className="rounded border border-pink-500/40 bg-pink-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-pink-200 hover:bg-pink-500/25"
          >
            Reset Defaults
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-pink-300 hover:bg-pink-500/20 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="p-4 space-y-3 max-w-2xl">
        {/* Live Tactical Pin FX — Makes Fudging Slacker Hud stand out! */}
        <div className="rounded-xl border border-pink-500/35 bg-gradient-to-r from-[#240933]/90 via-[#1a0726]/90 to-[#240933]/90 p-3 space-y-2">
          <div className="flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-amber-300">
            <Sparkles className="h-3.5 w-3.5 text-pink-400" />
            <span>Live Broadcast Pin FX</span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="flex items-center gap-2 cursor-pointer rounded-lg border border-white/10 bg-black/30 px-2.5 py-1.5 hover:border-pink-400/50">
              <input
                type="checkbox"
                checked={pins.pulseMyPin}
                onChange={(e) => onUpdatePins('pulseMyPin', e.target.checked)}
                className="h-3.5 w-3.5 accent-pink-500"
              />
              <span className="font-semibold text-zinc-100">Pulsing My-Pin Beacon</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer rounded-lg border border-white/10 bg-black/30 px-2.5 py-1.5 hover:border-pink-400/50">
              <input
                type="checkbox"
                checked={pins.attackGlow}
                onChange={(e) => onUpdatePins('attackGlow', e.target.checked)}
                className="h-3.5 w-3.5 accent-pink-500"
              />
              <span className="font-semibold text-zinc-100">Attack Flame Aura (≥5 w/kg)</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer rounded-lg border border-white/10 bg-black/30 px-2.5 py-1.5 hover:border-pink-400/50">
              <input
                type="checkbox"
                checked={pins.powerUpHalo}
                onChange={(e) => onUpdatePins('powerUpHalo', e.target.checked)}
                className="h-3.5 w-3.5 accent-pink-500"
              />
              <span className="font-semibold text-zinc-100">Active Power-Up Halo</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer rounded-lg border border-white/10 bg-black/30 px-2.5 py-1.5 hover:border-pink-400/50">
              <input
                type="checkbox"
                checked={pins.showMyWkgTag}
                onChange={(e) => onUpdatePins('showMyWkgTag', e.target.checked)}
                className="h-3.5 w-3.5 accent-pink-500"
              />
              <span className="font-semibold text-zinc-100">Live W/kg Tag on My Pin</span>
            </label>
          </div>
        </div>

        {/* Hero Pin Style Picker (Dark Carbon Glass Cards!) */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-bold text-pink-200">Hero Pin Style (My Pin &amp; Team)</span>
            <span className="text-[10px] text-zinc-400">16 3D Neon Esports Styles</span>
          </div>
          <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5">
            {PIN_STYLES.map((st) => {
              const selected = pins.pinStyle === st.id && !pins.useCustomPin;
              return (
                <button
                  key={st.id}
                  type="button"
                  title={st.label}
                  onClick={() => {
                    onUpdatePins('useCustomPin', false);
                    onUpdatePins('pinStyle', st.id);
                  }}
                  className={`relative flex flex-col items-center justify-between rounded-lg border p-1.5 h-[62px] transition cursor-pointer ${
                    selected
                      ? 'border-pink-400 bg-gradient-to-b from-[#3b0c4f] to-[#1a0624] ring-2 ring-pink-500/70 shadow-[0_0_14px_rgba(255,31,142,0.55)] scale-[1.03]'
                      : 'border-white/10 bg-[#1a0824]/85 hover:border-amber-400/60 hover:bg-[#270c36]'
                  }`}
                >
                  {st.tag && (
                    <span className="absolute top-0.5 right-0.5 rounded bg-amber-400/90 px-1 text-[7px] font-black text-black leading-tight">
                      {st.tag}
                    </span>
                  )}
                  <div className="flex-1 flex items-center justify-center">
                    <PinGlyph
                      styleId={st.id}
                      color={pins.myPinColor || '#ff1f8e'}
                      sizePx={26}
                      riderName="FS"
                    />
                  </div>
                  <span className="text-[9px] font-bold text-zinc-200 truncate w-full text-center leading-none">
                    {st.label}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Peloton / Other Riders Pin Style */}
        <div className="grid grid-cols-[190px_1fr] items-center gap-2">
          <span className="font-semibold text-zinc-200">Other Riders Pin Style:</span>
          <select
            value={pins.otherPinStyle}
            onChange={(e) =>
              onUpdatePins('otherPinStyle', e.target.value as PinSettings['otherPinStyle'])
            }
            className="w-56 rounded border border-pink-500/40 bg-[#1e092b] px-2.5 py-1 text-xs font-semibold text-zinc-100 focus:border-pink-400 focus:outline-none"
          >
            <option value="neon-node">Cyber Orb (Clean Pro Default)</option>
            <option value="avatar">Live Rider Photos (Avatars)</option>
            <option value="same">Match My Hero Pin Style</option>
            {PIN_STYLES.filter((s) => s.id !== 'neon-node' && s.id !== 'avatar').map((st) => (
              <option key={st.id} value={st.id}>
                {st.label}
              </option>
            ))}
          </select>
        </div>

        {/* Pin size */}
        <div className="grid grid-cols-[190px_1fr] items-center gap-2">
          <span className="font-semibold">Pin size:</span>
          <div className="flex items-center gap-2 max-w-xs">
            <input
              type="range"
              min={0.5}
              max={2.5}
              step={0.05}
              value={pins.pinSize}
              onChange={(e) => onUpdatePins('pinSize', Number(e.target.value))}
              className="flex-1 accent-pink-500"
            />
            <input
              type="number"
              step={0.05}
              min={0.5}
              max={2.5}
              value={pins.pinSize}
              onChange={(e) => onUpdatePins('pinSize', Math.max(0.5, Number(e.target.value)))}
              className="w-16 rounded bg-white px-2 py-0.5 text-xs font-mono-tabular text-zinc-900"
            />
          </div>
        </div>

        <label className="grid grid-cols-[190px_1fr] items-center gap-2 cursor-pointer">
          <span className="font-semibold">Color pins by category:</span>
          <input
            type="checkbox"
            checked={pins.colorByCategory}
            onChange={(e) => onUpdatePins('colorByCategory', e.target.checked)}
            className="h-4 w-4 accent-pink-500"
          />
        </label>

        <label className="grid grid-cols-[190px_1fr] items-center gap-2 cursor-pointer">
          <span className="font-semibold">Use groups pods view:</span>
          <input
            type="checkbox"
            checked={useGroupsView}
            onChange={(e) => onToggleGroupsView(e.target.checked)}
            className="h-4 w-4 accent-pink-500"
          />
        </label>

        <hr className="border-white/15" />

        <div className="font-bold text-pink-200">Pins to show &amp; colors</div>

        {/* My pin */}
        <div className="grid grid-cols-[190px_1fr] items-center gap-2">
          <span className="text-zinc-200">- My pin:</span>
          <div className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={pins.showMyPin}
              onChange={(e) => onUpdatePins('showMyPin', e.target.checked)}
              className="h-4 w-4 accent-pink-500"
            />
            <ColorPaletteInput
              value={pins.myPinColor}
              onChange={(hex) => onUpdatePins('myPinColor', hex)}
              compact
            />
            <input
              type="text"
              value={pins.myPinColor}
              onChange={(e) => onUpdatePins('myPinColor', e.target.value)}
              className="w-24 rounded bg-white px-2 py-0.5 text-xs font-mono-tabular text-zinc-900"
            />
          </div>
        </div>

        {/* Team members */}
        <div className="grid grid-cols-[190px_1fr] items-center gap-2">
          <span className="text-zinc-200">- Team members:</span>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="checkbox"
              checked={pins.showTeamMembers}
              onChange={(e) => onUpdatePins('showTeamMembers', e.target.checked)}
              className="h-4 w-4 accent-pink-500"
            />
            <ColorPaletteInput
              value={pins.teamColor}
              onChange={(hex) => onUpdatePins('teamColor', hex)}
              compact
            />
            <input
              type="text"
              value={pins.teamColor}
              onChange={(e) => onUpdatePins('teamColor', e.target.value)}
              className="w-24 rounded bg-white px-2 py-0.5 text-xs font-mono-tabular text-zinc-900"
            />
            <input
              type="text"
              value={pins.teamTagFilter}
              onChange={(e) => onUpdatePins('teamTagFilter', e.target.value)}
              placeholder="Team tag e.g. (FS), [FS]"
              className="flex-1 min-w-[140px] rounded bg-white px-2.5 py-0.5 text-xs text-zinc-900"
            />
          </div>
        </div>

        {/* Marked riders */}
        <div className="grid grid-cols-[190px_1fr] items-center gap-2">
          <span className="text-zinc-200">- Marked riders:</span>
          <div className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={pins.showMarkedRiders}
              onChange={(e) => onUpdatePins('showMarkedRiders', e.target.checked)}
              className="h-4 w-4 accent-pink-500"
            />
            <ColorPaletteInput
              value={pins.markedColor}
              onChange={(hex) => onUpdatePins('markedColor', hex)}
              compact
            />
            <input
              type="text"
              value={pins.markedColor}
              onChange={(e) => onUpdatePins('markedColor', e.target.value)}
              className="w-24 rounded bg-white px-2 py-0.5 text-xs font-mono-tabular text-zinc-900"
            />
          </div>
        </div>

        {/* Riders I follow */}
        <div className="grid grid-cols-[190px_1fr] items-center gap-2">
          <span className="text-zinc-200">- Riders I follow:</span>
          <div className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={pins.showFollowing}
              onChange={(e) => onUpdatePins('showFollowing', e.target.checked)}
              className="h-4 w-4 accent-pink-500"
            />
            <ColorPaletteInput
              value={pins.followingColor}
              onChange={(hex) => onUpdatePins('followingColor', hex)}
              compact
            />
            <input
              type="text"
              value={pins.followingColor}
              onChange={(e) => onUpdatePins('followingColor', e.target.value)}
              className="w-24 rounded bg-white px-2 py-0.5 text-xs font-mono-tabular text-zinc-900"
            />
          </div>
        </div>

        {/* Robopacers */}
        <div className="grid grid-cols-[190px_1fr] items-center gap-2">
          <span className="text-zinc-200">- Robopacers:</span>
          <div className="flex items-center gap-3">
            <input
              type="checkbox"
              checked={pins.showRobopacers}
              onChange={(e) => onUpdatePins('showRobopacers', e.target.checked)}
              className="h-4 w-4 accent-pink-500"
            />
            <label className="inline-flex items-center gap-1.5 cursor-pointer text-zinc-300">
              <span>show gap</span>
              <input
                type="checkbox"
                checked={pins.robopacerShowGap}
                onChange={(e) => onUpdatePins('robopacerShowGap', e.target.checked)}
                className="h-4 w-4 accent-pink-500"
              />
            </label>
          </div>
        </div>

        {/* All riders */}
        <label className="grid grid-cols-[190px_1fr] items-center gap-2 cursor-pointer">
          <span className="text-zinc-200">- All riders:</span>
          <input
            type="checkbox"
            checked={pins.showAllRiders}
            onChange={(e) => onUpdatePins('showAllRiders', e.target.checked)}
            className="h-4 w-4 accent-pink-500"
          />
        </label>

        {/* Emphasize riders */}
        <div className="grid grid-cols-[190px_1fr] items-center gap-2">
          <span className="font-semibold">Emphasize riders:</span>
          <div className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={pins.emphasizeRiders}
              onChange={(e) => onUpdatePins('emphasizeRiders', e.target.checked)}
              className="h-4 w-4 accent-pink-500"
            />
            <input
              type="text"
              value={pins.emphasizeFilter}
              onChange={(e) => onUpdatePins('emphasizeFilter', e.target.value)}
              placeholder="Comma-separated names or tags..."
              className="flex-1 rounded bg-white px-2.5 py-0.5 text-xs text-zinc-900"
            />
          </div>
        </div>

        <label className="grid grid-cols-[190px_1fr] items-center gap-2 cursor-pointer pl-3 text-zinc-400">
          <span>- show distance gap:</span>
          <input
            type="checkbox"
            disabled={!pins.emphasizeRiders}
            checked={pins.emphasizeShowDistanceGap}
            onChange={(e) => onUpdatePins('emphasizeShowDistanceGap', e.target.checked)}
            className="h-4 w-4 accent-pink-500 disabled:opacity-40"
          />
        </label>

        <label className="grid grid-cols-[190px_1fr] items-center gap-2 cursor-pointer pl-3 text-zinc-400">
          <span>- show time gap:</span>
          <input
            type="checkbox"
            disabled={!pins.emphasizeRiders}
            checked={pins.emphasizeShowTimeGap}
            onChange={(e) => onUpdatePins('emphasizeShowTimeGap', e.target.checked)}
            className="h-4 w-4 accent-pink-500 disabled:opacity-40"
          />
        </label>

        {/* Custom pin */}
        <div className="grid grid-cols-[190px_1fr] items-center gap-2 pt-1">
          <span className="font-semibold">Custom pin:</span>
          <div className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={pins.useCustomPin}
              onChange={(e) => onUpdatePins('useCustomPin', e.target.checked)}
              className="h-4 w-4 accent-pink-500"
            />
            <input
              type="text"
              value={pins.customPinValue}
              onChange={(e) => onUpdatePins('customPinValue', e.target.value)}
              placeholder="Emoji (e.g. ⚡🔥) or image URL..."
              className="flex-1 rounded bg-white px-2.5 py-0.5 text-xs text-zinc-900"
            />
          </div>
        </div>
      </div>
    </div>
  );
};
