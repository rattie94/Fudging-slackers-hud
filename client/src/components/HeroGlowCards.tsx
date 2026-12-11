import React from 'react';

interface HeroGlowCardsProps {
  gapDisplay: string;
  timerDisplay: string;
  scalePct: number;
  isCaught?: boolean;
  isElectron?: boolean;
}

export const HeroGlowCards: React.FC<HeroGlowCardsProps> = ({
  gapDisplay,
  timerDisplay,
  scalePct,
  isCaught = false,
  isElectron = false,
}) => {
  const scale = Math.max(0.6, Math.min(1.3, scalePct / 100));
  const heightPx = Math.round(92 * scale);
  const titleSize = Math.round(13 * scale);
  const valueSize = Math.round(32 * scale);

  const leftStroke = isCaught ? '#34d399' : '#f5b700';
  const leftGlow = isCaught
    ? 'drop-shadow(0 0 10px rgba(52,211,153,0.45))'
    : 'drop-shadow(0 0 10px rgba(245,183,0,0.45))';

  return (
    <div
      className={`relative flex items-center justify-between w-full select-none ${
        isElectron ? 'drag-region' : ''
      }`}
      style={{ height: `${heightPx}px` }}
    >
      {/* Left Angled Card: CHASE GAP */}
      <div
        className="relative z-10 shrink-0 flex flex-col items-center justify-center"
        style={{ width: '34%', minWidth: '175px', height: '100%' }}
      >
        <svg
          viewBox="0 0 260 100"
          preserveAspectRatio="none"
          className="absolute inset-0 w-full h-full overflow-visible"
          style={{ filter: leftGlow }}
        >
          <defs>
            <linearGradient id="leftFill" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#1b1410" stopOpacity="0.95" />
              <stop offset="100%" stopColor="#100c14" stopOpacity="0.96" />
            </linearGradient>
          </defs>
          <polygon
            points="10,4 252,4 228,96 10,96"
            fill="url(#leftFill)"
            stroke={leftStroke}
            strokeWidth="2.2"
            strokeLinejoin="round"
          />
        </svg>

        <div className="relative z-10 text-center pr-3">
          <div
            className="font-bold tracking-[0.14em] uppercase"
            style={{
              fontSize: `${titleSize}px`,
              color: leftStroke,
              textShadow: `0 0 12px ${isCaught ? 'rgba(52,211,153,0.5)' : 'rgba(245,183,0,0.5)'}`,
            }}
          >
            CHASE GAP
          </div>
          <div
            className="font-mono-tabular font-bold text-white leading-tight mt-0.5"
            style={{ fontSize: `${valueSize}px` }}
          >
            {gapDisplay}
          </div>
        </div>
      </div>

      {/* Center Laser Beam + Crosshair */}
      <div className="relative flex-1 flex items-center justify-center h-full -mx-3">
        <div
          className="w-full h-[2.5px] rounded-full"
          style={{
            background: `linear-gradient(90deg, ${leftStroke} 0%, #f59e0b 35%, #ec4899 65%, #f43f8e 100%)`,
            boxShadow: '0 0 14px rgba(236,72,153,0.6), 0 0 12px rgba(245,183,0,0.5)',
          }}
        />
        {/* Vertical center crosshair */}
        <div
          className="absolute h-10 w-[2.5px] rounded-full"
          style={{
            background: 'linear-gradient(180deg, rgba(245,183,0,0.2) 0%, #fbbf24 45%, #ec4899 65%, rgba(236,72,153,0.2) 100%)',
            boxShadow: '0 0 10px rgba(251,191,36,0.75)',
          }}
        />
      </div>

      {/* Right Angled Card: CHASE TIMER */}
      <div
        className="relative z-10 shrink-0 flex flex-col items-center justify-center"
        style={{ width: '34%', minWidth: '175px', height: '100%' }}
      >
        <svg
          viewBox="0 0 260 100"
          preserveAspectRatio="none"
          className="absolute inset-0 w-full h-full overflow-visible"
          style={{ filter: 'drop-shadow(0 0 10px rgba(236,72,153,0.5))' }}
        >
          <defs>
            <linearGradient id="rightFill" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#140c18" stopOpacity="0.96" />
              <stop offset="100%" stopColor="#220e22" stopOpacity="0.95" />
            </linearGradient>
          </defs>
          <polygon
            points="8,4 250,4 250,96 32,96"
            fill="url(#rightFill)"
            stroke="#ec4899"
            strokeWidth="2.2"
            strokeLinejoin="round"
          />
        </svg>

        <div className="relative z-10 text-center pl-3">
          <div
            className="font-bold tracking-[0.14em] uppercase text-pink-400"
            style={{
              fontSize: `${titleSize}px`,
              textShadow: '0 0 12px rgba(236,72,153,0.6)',
            }}
          >
            CHASE TIMER
          </div>
          <div
            className="font-mono-tabular font-bold text-white leading-tight mt-0.5"
            style={{ fontSize: `${valueSize}px` }}
          >
            {timerDisplay}
          </div>
        </div>
      </div>
    </div>
  );
};
