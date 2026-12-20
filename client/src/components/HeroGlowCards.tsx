import React from 'react';

interface HeroGlowCardsProps {
  gapDisplay: string;
  timerDisplay: string;
  timerTitle?: string;
  scalePct: number;
  bgColor?: string;
  bgOpacity?: number; // 0..100 (0 = no background fill, lines + text only)
  gapLineColor?: string;
  timerLineColor?: string;
  textColor?: string;
  isCaught?: boolean;
  isElectron?: boolean;
  powerCard?: { watts: number; wkg: string | null; deltaW: number | null; reqSpeedKmh: number };
}

export const HeroGlowCards: React.FC<HeroGlowCardsProps> = ({
  gapDisplay,
  timerDisplay,
  timerTitle = 'CHASE TIMER',
  scalePct,
  bgColor = '#140e1a',
  bgOpacity = 0,
  gapLineColor = '#f5b700',
  timerLineColor = '#ec4899',
  textColor = '#ffffff',
  isCaught = false,
  isElectron = false,
  powerCard,
}) => {
  const scale = Math.max(0.6, Math.min(1.3, scalePct / 100));
  const heightPx = Math.round(92 * scale);
  const titleSize = Math.round(13 * scale);
  const gapValueSize = Math.round((gapDisplay.length > 7 ? 24 : 28) * scale);
  const timerValueSize = Math.round((timerDisplay.length > 7 ? 24 : 28) * scale);

  const clampedBgOpacity = Math.max(0, Math.min(100, bgOpacity)) / 100;
  const noBg = clampedBgOpacity <= 0.01;
  const valueShadow = noBg
    ? '0 2px 8px rgba(0,0,0,0.98), 0 0 3px rgba(0,0,0,0.98)'
    : '0 1px 4px rgba(0,0,0,0.6)';

  const leftStroke = isCaught ? '#34d399' : gapLineColor;
  const rightStroke = timerLineColor;
  const leftGlow = `drop-shadow(0 0 10px ${leftStroke}80)`;
  const rightGlow = `drop-shadow(0 0 10px ${rightStroke}80)`;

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
          <polygon
            points="10,4 252,4 228,96 10,96"
            fill={noBg ? 'none' : bgColor}
            fillOpacity={clampedBgOpacity}
            stroke={leftStroke}
            strokeWidth="2.4"
            strokeLinejoin="round"
          />
        </svg>

        <div className="relative z-10 text-center pr-3">
          <div
            className="font-bold tracking-[0.14em] uppercase"
            style={{
              fontSize: `${titleSize}px`,
              color: leftStroke,
              textShadow: noBg
                ? `0 1px 6px rgba(0,0,0,0.98), 0 0 12px ${leftStroke}90`
                : `0 0 12px ${leftStroke}80`,
            }}
          >
            CHASE GAP
          </div>
          <div
            className="font-mono-tabular font-bold leading-tight mt-0.5 whitespace-nowrap"
            style={{ fontSize: `${gapValueSize}px`, color: textColor, textShadow: valueShadow }}
          >
            {gapDisplay}
          </div>
        </div>
      </div>

      {/* Center Laser Beam + Crosshair */}
      <div className="relative flex-1 flex items-center justify-center h-full -mx-3">
        <div
          className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-[2.5px] rounded-full"
          style={{
            background: `linear-gradient(90deg, ${leftStroke} 0%, ${leftStroke} 30%, ${rightStroke} 70%, ${rightStroke} 100%)`,
            boxShadow: `0 0 14px ${rightStroke}99, 0 0 12px ${leftStroke}88`,
          }}
        />
        {powerCard ? (
          <div
            style={{
              backgroundColor: noBg ? 'rgba(14, 8, 22, 0.88)' : bgColor,
              borderColor:
                powerCard.deltaW !== null && powerCard.deltaW <= 5
                  ? '#34d399'
                  : rightStroke,
              boxShadow:
                powerCard.deltaW !== null && powerCard.deltaW <= 5
                  ? '0 0 14px rgba(52,211,153,0.55)'
                  : `0 0 14px ${rightStroke}66`,
            }}
            className="relative z-10 mx-auto rounded-xl border px-3.5 py-1.5 text-center backdrop-blur-sm"
          >
            <div
              className="font-extrabold tracking-[0.14em] uppercase whitespace-nowrap"
              style={{
                fontSize: `${Math.max(9, Math.round(10 * scale))}px`,
                color:
                  powerCard.deltaW !== null && powerCard.deltaW <= 5
                    ? '#6ee7b7'
                    : leftStroke,
              }}
            >
              CATCH @ -1KM
            </div>
            <div
              className="font-mono-tabular font-black leading-tight whitespace-nowrap"
              style={{
                fontSize: `${Math.max(15, Math.round(20 * scale))}px`,
                color: textColor,
                textShadow: valueShadow,
              }}
            >
              {powerCard.watts}W
              {powerCard.wkg && (
                <span
                  className="ml-1 font-bold text-zinc-300"
                  style={{ fontSize: `${Math.max(10, Math.round(12 * scale))}px` }}
                >
                  ({powerCard.wkg})
                </span>
              )}
            </div>
            <div
              className="font-mono-tabular font-bold uppercase whitespace-nowrap"
              style={{
                fontSize: `${Math.max(8, Math.round(9.5 * scale))}px`,
                color:
                  powerCard.deltaW !== null && powerCard.deltaW <= 5
                    ? '#34d399'
                    : '#fcd34d',
              }}
            >
              {powerCard.deltaW !== null
                ? powerCard.deltaW <= 0
                  ? `ON PACE (-${Math.abs(powerCard.deltaW)}W)`
                  : `PUSH +${powerCard.deltaW}W`
                : `${powerCard.reqSpeedKmh.toFixed(1)} KM/H`}
            </div>
          </div>
        ) : (
          <div
            className="absolute h-10 w-[2.5px] rounded-full"
            style={{
              background: `linear-gradient(180deg, transparent 0%, ${leftStroke} 45%, ${rightStroke} 65%, transparent 100%)`,
              boxShadow: `0 0 10px ${leftStroke}bf`,
            }}
          />
        )}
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
          style={{ filter: rightGlow }}
        >
          <polygon
            points="8,4 250,4 250,96 32,96"
            fill={noBg ? 'none' : bgColor}
            fillOpacity={clampedBgOpacity}
            stroke={rightStroke}
            strokeWidth="2.4"
            strokeLinejoin="round"
          />
        </svg>

        <div className="relative z-10 text-center pl-3">
          <div
            className="font-bold tracking-[0.14em] uppercase"
            style={{
              fontSize: `${titleSize}px`,
              color: rightStroke,
              textShadow: noBg
                ? `0 1px 6px rgba(0,0,0,0.98), 0 0 12px ${rightStroke}99`
                : `0 0 12px ${rightStroke}99`,
            }}
          >
            {timerTitle}
          </div>
          <div
            className="font-mono-tabular font-bold leading-tight mt-0.5 whitespace-nowrap"
            style={{ fontSize: `${timerValueSize}px`, color: textColor, textShadow: valueShadow }}
          >
            {timerDisplay}
          </div>
        </div>
      </div>
    </div>
  );
};
