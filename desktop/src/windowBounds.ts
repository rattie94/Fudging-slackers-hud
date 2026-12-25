export interface RectBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WorkAreaRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const EDGE_SNAP_THRESHOLD_PX = 10;

export function clampBoundsToWorkArea(
  bounds: { x?: number; y?: number; width: number; height: number },
  workArea: WorkAreaRect,
  minWidth = 120,
  minHeight = 44
): RectBounds {
  const maxW = Math.max(minWidth, workArea.width);
  const maxH = Math.max(minHeight, workArea.height);
  const width = Math.max(minWidth, Math.min(maxW, Math.round(bounds.width)));
  const height = Math.max(minHeight, Math.min(maxH, Math.round(bounds.height)));

  const defaultX = Math.round(workArea.x + (workArea.width - width) / 2);
  const defaultY = Math.round(workArea.y + (workArea.height - height) / 2);

  const rawX = bounds.x !== undefined && Number.isFinite(bounds.x) ? Math.round(bounds.x) : defaultX;
  const rawY = bounds.y !== undefined && Number.isFinite(bounds.y) ? Math.round(bounds.y) : defaultY;

  const minX = workArea.x;
  const maxX = Math.max(workArea.x, workArea.x + workArea.width - width);
  const minY = workArea.y;
  const maxY = Math.max(workArea.y, workArea.y + workArea.height - height);

  return {
    x: Math.max(minX, Math.min(maxX, rawX)),
    y: Math.max(minY, Math.min(maxY, rawY)),
    width,
    height,
  };
}

export function snapBoundsToEdges(
  bounds: RectBounds,
  workArea: WorkAreaRect,
  sameMonitorSiblings: readonly RectBounds[],
  threshold = EDGE_SNAP_THRESHOLD_PX
): RectBounds {
  const { width, height } = bounds;
  let bestX = bounds.x;
  let bestDx = threshold + 1;
  let bestY = bounds.y;
  let bestDy = threshold + 1;

  const tryX = (candidateX: number) => {
    const d = Math.abs(candidateX - bounds.x);
    if (d <= threshold && d < bestDx) {
      bestDx = d;
      bestX = candidateX;
    }
  };

  const tryY = (candidateY: number) => {
    const d = Math.abs(candidateY - bounds.y);
    if (d <= threshold && d < bestDy) {
      bestDy = d;
      bestY = candidateY;
    }
  };

  // Snap to active monitor workArea edges
  tryX(workArea.x);
  tryX(workArea.x + workArea.width - width);
  tryY(workArea.y);
  tryY(workArea.y + workArea.height - height);

  // Snap to sibling windows on the SAME monitor
  for (const sib of sameMonitorSiblings) {
    // Left/Right edge alignment & adjacency
    tryX(sib.x);
    tryX(sib.x + sib.width);
    tryX(sib.x - width);
    tryX(sib.x + sib.width - width);

    // Top/Bottom edge alignment & adjacency
    tryY(sib.y);
    tryY(sib.y + sib.height);
    tryY(sib.y - height);
    tryY(sib.y + sib.height - height);
  }

  return {
    x: Math.round(bestX),
    y: Math.round(bestY),
    width: Math.round(width),
    height: Math.round(height),
  };
}
