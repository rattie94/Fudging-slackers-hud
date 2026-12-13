import type { ChaseTelemetry } from '../types';
import { formatMinSec } from './format';

/**
 * Generates a high-resolution 1200x640 Fudging Slackers branded PNG summary card
 * ready to drop straight into Discord after a race or group ride.
 */
export async function exportDiscordRaceCard(telemetry: ChaseTelemetry): Promise<boolean> {
  const W = 1200;
  const H = 640;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;

  // 1. Deep Fudging Slackers Midnight Purple background gradient
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#14061b');
  bg.addColorStop(0.55, '#21092d');
  bg.addColorStop(1, '#100414');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Neon radial accents
  const glow1 = ctx.createRadialGradient(180, 110, 10, 180, 110, 360);
  glow1.addColorStop(0, 'rgba(255, 31, 142, 0.28)');
  glow1.addColorStop(1, 'rgba(255, 31, 142, 0)');
  ctx.fillStyle = glow1;
  ctx.fillRect(0, 0, W, H);

  const glow2 = ctx.createRadialGradient(1040, 520, 10, 1040, 520, 380);
  glow2.addColorStop(0, 'rgba(245, 183, 0, 0.22)');
  glow2.addColorStop(1, 'rgba(245, 183, 0, 0)');
  ctx.fillStyle = glow2;
  ctx.fillRect(0, 0, W, H);

  // Outer FS Magenta -> Gold border frame
  const borderGrad = ctx.createLinearGradient(0, 0, W, 0);
  borderGrad.addColorStop(0, '#ff1f8e');
  borderGrad.addColorStop(0.5, '#a855f7');
  borderGrad.addColorStop(1, '#f5b700');
  ctx.strokeStyle = borderGrad;
  ctx.lineWidth = 6;
  ctx.strokeRect(14, 14, W - 28, H - 28);

  // Top glowing accent bar
  ctx.fillStyle = borderGrad;
  ctx.fillRect(14, 14, W - 28, 8);

  // Load FS Logo if available
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.crossOrigin = 'anonymous';
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = '/fs-logo.png';
    });
    ctx.drawImage(img, 48, 46, 86, 86);
  } catch {
    // fallback text badge
    ctx.fillStyle = '#ff1f8e';
    ctx.font = '900 44px system-ui, sans-serif';
    ctx.fillText('FS', 56, 106);
  }

  // Header Title
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 38px system-ui, -apple-system, sans-serif';
  ctx.fillText('FUDGING SLACKERS', 152, 86);

  ctx.fillStyle = '#f5b700';
  ctx.font = '700 18px system-ui, -apple-system, sans-serif';
  ctx.fillText('RACE DEBRIEF  •  FUDGING SLACKER HUD', 154, 118);

  // Rider & Route Right Header
  ctx.textAlign = 'right';
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 30px system-ui, -apple-system, sans-serif';
  ctx.fillText(telemetry.watching.fullName || 'Zwifter', W - 52, 82);

  ctx.fillStyle = '#e879f9';
  ctx.font = '600 18px system-ui, -apple-system, sans-serif';
  ctx.fillText(
    `${telemetry.route.routeName} • ${telemetry.route.worldName} • ${telemetry.route.riddenKm.toFixed(1)} km`,
    W - 52,
    114
  );
  ctx.textAlign = 'left';

  // Divider
  ctx.strokeStyle = 'rgba(255, 31, 142, 0.35)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(48, 152);
  ctx.lineTo(W - 48, 152);
  ctx.stroke();

  const tac = telemetry.tactical;
  const weightKg = telemetry.watching.weightKg || telemetry.config.riderWeightKg || 75;
  const avgW = tac?.avgPowerW ?? telemetry.watching.state.power;
  const npW = tac?.normalizedPowerW ?? avgW;
  const npWkg = (npW / weightKg).toFixed(2);

  const cards: Array<{ label: string; value: string; sub: string; accent: string }> = [
    {
      label: 'NORMALIZED POWER',
      value: `${npW} W`,
      sub: `${npWkg} W/kg • Avg ${avgW} W`,
      accent: '#ff1f8e',
    },
    {
      label: 'PEAK POWER',
      value: `${tac?.peak5sW ?? avgW} W`,
      sub: `5s  •  1m: ${tac?.peak1mW ?? avgW}W  •  5m: ${tac?.peak5mW ?? avgW}W`,
      accent: '#f5b700',
    },
    {
      label: "W'BAL & MATCHES",
      value: `${tac?.matchesBurned ?? 0} BURNED`,
      sub: `Lowest Tank: ${Math.round(tac?.wPrimeMinPct ?? 100)}% • Now ${Math.round(tac?.wPrimePct ?? 100)}%`,
      accent: '#a855f7',
    },
    {
      label: 'DRAFT ENERGY SAVED',
      value: `${(tac?.draftSavedKj ?? 0).toFixed(1)} kJ`,
      sub: `Live Draft: ${tac?.draftSavedWatts ?? 0} W saved`,
      accent: '#22d3ee',
    },
    {
      label: 'CHASE GAP STATUS',
      value: telemetry.derived.gapStatus,
      sub: `Gap: ${formatMinSec(telemetry.config.gapSec)} • Net ${telemetry.derived.netTimeSec <= 0 ? '-' : '+'}${formatMinSec(Math.abs(telemetry.derived.netTimeSec))}`,
      accent: '#34d399',
    },
    {
      label: 'DISTANCE & CLIMBING',
      value: `${telemetry.route.riddenKm.toFixed(1)} km`,
      sub: `${Math.round(telemetry.route.climbingM)} m climbed • ${telemetry.watching.state.speed.toFixed(1)} km/h`,
      accent: '#fb923c',
    },
  ];

  // 3x2 Stat Card Grid
  const cols = 3;
  const cardW = 348;
  const cardH = 175;
  const gapX = 28;
  const gapY = 24;
  const startX = 48;
  const startY = 182;

  cards.forEach((c, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const x = startX + col * (cardW + gapX);
    const y = startY + row * (cardH + gapY);

    ctx.fillStyle = 'rgba(255, 255, 255, 0.045)';
    ctx.fillRect(x, y, cardW, cardH);

    ctx.strokeStyle = `${c.accent}88`;
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, cardW, cardH);

    ctx.fillStyle = c.accent;
    ctx.fillRect(x, y, cardW, 5);

    ctx.fillStyle = '#d4d4d8';
    ctx.font = '700 13px system-ui, -apple-system, sans-serif';
    ctx.fillText(c.label, x + 20, y + 36);

    ctx.fillStyle = '#ffffff';
    ctx.font = '900 42px system-ui, -apple-system, sans-serif';
    ctx.fillText(c.value, x + 20, y + 104);

    ctx.fillStyle = '#e4e4e7';
    ctx.font = '600 15px system-ui, -apple-system, sans-serif';
    ctx.fillText(c.sub, x + 20, y + 144);
  });

  // Footer
  ctx.fillStyle = 'rgba(255,255,255,0.6)';
  ctx.font = '600 14px system-ui, -apple-system, sans-serif';
  ctx.fillText(
    `Generated by Fudging Slacker Hud  •  ${new Date().toLocaleDateString()}`,
    48,
    H - 36
  );

  ctx.textAlign = 'right';
  ctx.fillStyle = '#f5b700';
  ctx.font = '800 15px system-ui, -apple-system, sans-serif';
  ctx.fillText('#FudgingSlackers', W - 48, H - 36);

  // Trigger download + try clipboard copy
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) return false;

  try {
    if (navigator.clipboard && 'ClipboardItem' in window) {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    }
  } catch {
    // clipboard image write optional
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Fudging-Slackers-Race-Card-${Date.now()}.png`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return true;
}
