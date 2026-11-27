import getStroke from 'perfect-freehand';
import { isHexDark } from './themes';
import type {
  AnnotationZone,
  AutoSaveInterval,
  DrawingCursorSettings,
  NormalizedPoint,
  PageAppearance,
  PressureCurveMode,
  StrokeRecord,
} from '../types/ktava';

export interface BandLayout {
  leftMarginWidthPx: number;
  pageWidthPx: number;
  rightMarginWidthPx: number;
  pageHeightPx: number;
  scale: number;
  rotation: 0 | 90 | 180 | 270;
}

export function resolveAutoInkColor(
  mode: PageAppearance,
  customBgHex?: string,
): string {
  if (customBgHex && customBgHex.startsWith('#')) {
    return isHexDark(customBgHex) ? '#EAEAF0' : '#18181B';
  }
  switch (mode) {
    case 'creme':
      return '#2C2117';
    case 'escura':
      return '#EAEAF0';
    case 'noite':
      return '#D6C8B2';
    case 'original':
    default:
      return '#18181B';
  }
}

export function resolveStrokeDisplayColor(
  savedColor: string,
  pageAppearance: PageAppearance,
  zone?: AnnotationZone,
  resolvedMarginBgHex?: string,
): string {
  if (savedColor === 'auto') {
    if ((zone === 'left' || zone === 'right') && resolvedMarginBgHex) {
      return resolveAutoInkColor(pageAppearance, resolvedMarginBgHex);
    }
    return resolveAutoInkColor(pageAppearance);
  }
  return savedColor;
}

export function resolveCursorColors(
  cursor: DrawingCursorSettings,
  surfaceBgHex: string,
  accentColor: string,
): { fg: string; halo: string } {
  if (cursor.colorMode === 'accent') {
    const darkFg = isHexDark(accentColor);
    return {
      fg: accentColor,
      halo: darkFg ? 'rgba(255, 255, 255, 0.88)' : 'rgba(18, 18, 22, 0.78)',
    };
  }
  if (cursor.colorMode === 'custom') {
    const custom = cursor.customColor || '#C47F2C';
    const darkFg = isHexDark(custom);
    return {
      fg: custom,
      halo: darkFg ? 'rgba(255, 255, 255, 0.88)' : 'rgba(18, 18, 22, 0.78)',
    };
  }
  const darkSurface = isHexDark(surfaceBgHex);
  return darkSurface
    ? { fg: '#F4F4F5', halo: 'rgba(10, 10, 14, 0.85)' }
    : { fg: '#18181B', halo: 'rgba(255, 255, 255, 0.92)' };
}

export const AUTO_SAVE_INTERVAL_OPTIONS: Array<{
  id: AutoSaveInterval;
  label: string;
  shortLabel: string;
  ms: number;
}> = [
  { id: 'instant', label: 'Instantâneo', shortLabel: 'Instantâneo', ms: 350 },
  { id: '5m', label: 'A cada 5 min', shortLabel: '5 min', ms: 5 * 60 * 1000 },
  { id: '10m', label: 'A cada 10 min', shortLabel: '10 min', ms: 10 * 60 * 1000 },
  { id: '15m', label: 'A cada 15 min', shortLabel: '15 min', ms: 15 * 60 * 1000 },
];

export function getAutoSaveIntervalMs(interval: AutoSaveInterval): number {
  const found = AUTO_SAVE_INTERVAL_OPTIONS.find((opt) => opt.id === interval);
  return found ? found.ms : 350;
}

export function formatAutoSaveIntervalLabel(interval: AutoSaveInterval): string {
  const found = AUTO_SAVE_INTERVAL_OPTIONS.find((opt) => opt.id === interval);
  return found ? found.label : 'Instantâneo';
}

export function applyPressureCurve(
  rawPressure: number,
  mode: PressureCurveMode,
): number {
  const clamped = Math.max(0.05, Math.min(1, rawPressure || 0.5));
  switch (mode) {
    case 'suave':
      return Math.pow(clamped, 0.65);
    case 'firme':
      return Math.pow(clamped, 1.55);
    case 'linear':
    default:
      return clamped;
  }
}

/**
 * Converte coordenadas normalizadas da página considerando a rotação atual.
 * As coordenadas são armazenadas na orientação natural (0°), evitando desalinhamento ao girar.
 */
export function rotateNormalizedPoint(
  x: number,
  y: number,
  rotation: 0 | 90 | 180 | 270,
): { x: number; y: number } {
  switch (rotation) {
    case 90:
      return { x: 1 - y, y: x };
    case 180:
      return { x: 1 - x, y: 1 - y };
    case 270:
      return { x: y, y: 1 - x };
    case 0:
    default:
      return { x, y };
  }
}

export function unrotateNormalizedPoint(
  rx: number,
  ry: number,
  rotation: 0 | 90 | 180 | 270,
): { x: number; y: number } {
  switch (rotation) {
    case 90:
      return { x: ry, y: 1 - rx };
    case 180:
      return { x: 1 - rx, y: 1 - ry };
    case 270:
      return { x: 1 - ry, y: rx };
    case 0:
    default:
      return { x: rx, y: ry };
  }
}

export function detectZoneFromBandX(
  bandX: number,
  layout: BandLayout,
): AnnotationZone {
  if (bandX < layout.leftMarginWidthPx) return 'left';
  if (bandX > layout.leftMarginWidthPx + layout.pageWidthPx) return 'right';
  return 'page';
}

export function bandToZonePoint(
  bandX: number,
  bandY: number,
  zone: AnnotationZone,
  layout: BandLayout,
): { x: number; y: number } {
  const ny = bandY / Math.max(1, layout.pageHeightPx);
  if (zone === 'left') {
    // 1.0 = borda interna encostada na página; 0.0 = borda externa esquerda
    const nx = bandX / Math.max(1, layout.leftMarginWidthPx);
    return { x: nx, y: ny };
  }
  if (zone === 'right') {
    const localX = bandX - (layout.leftMarginWidthPx + layout.pageWidthPx);
    const nx = localX / Math.max(1, layout.rightMarginWidthPx);
    return { x: nx, y: ny };
  }
  const rx = (bandX - layout.leftMarginWidthPx) / Math.max(1, layout.pageWidthPx);
  return unrotateNormalizedPoint(rx, ny, layout.rotation);
}

export function zonePointToBand(
  zone: AnnotationZone,
  nx: number,
  ny: number,
  layout: BandLayout,
): { x: number; y: number } {
  if (zone === 'left') {
    return {
      x: nx * layout.leftMarginWidthPx,
      y: ny * layout.pageHeightPx,
    };
  }
  if (zone === 'right') {
    return {
      x: layout.leftMarginWidthPx + layout.pageWidthPx + nx * layout.rightMarginWidthPx,
      y: ny * layout.pageHeightPx,
    };
  }
  const rotated = rotateNormalizedPoint(nx, ny, layout.rotation);
  return {
    x: layout.leftMarginWidthPx + rotated.x * layout.pageWidthPx,
    y: rotated.y * layout.pageHeightPx,
  };
}

export function computeFreehandPolygon(
  stroke: StrokeRecord,
  layout: BandLayout,
  options: {
    smoothing: number;
    pressureCurve: PressureCurveMode;
    useTilt: boolean;
  },
): number[][] {
  if (stroke.points.length === 0) return [];
  const basePx = stroke.baseWidth * layout.scale;

  const inputPoints = stroke.points.map((pt) => {
    const pos = zonePointToBand(stroke.zone, pt.x, pt.y, layout);
    let p = applyPressureCurve(pt.pressure ?? 0.5, options.pressureCurve);
    if (options.useTilt && (pt.tiltX || pt.tiltY)) {
      const tiltMag = Math.min(1, Math.hypot(pt.tiltX ?? 0, pt.tiltY ?? 0) / 60);
      p = Math.min(1.25, p * (1 + tiltMag * 0.25));
    }
    return [pos.x, pos.y, p];
  });

  const smoothingVal = Math.max(0, Math.min(1, options.smoothing));
  return getStroke(inputPoints, {
    size: basePx,
    thinning: stroke.tool === 'highlighter' ? 0.05 : 0.62,
    smoothing: 0.2 + smoothingVal * 0.65,
    streamline: 0.18 + smoothingVal * 0.6,
    simulatePressure: false,
    last: true,
  });
}

export function distancePointToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

export function hitTestStroke(
  bandX: number,
  bandY: number,
  stroke: StrokeRecord,
  layout: BandLayout,
  hitRadiusPx: number,
): boolean {
  const pts = stroke.points.map((pt) =>
    zonePointToBand(stroke.zone, pt.x, pt.y, layout),
  );
  if (pts.length === 0) return false;

  const threshold = hitRadiusPx + (stroke.baseWidth * layout.scale) * 0.5;
  if (pts.length === 1) {
    return Math.hypot(bandX - pts[0].x, bandY - pts[0].y) <= threshold;
  }

  if (stroke.tool === 'rect' && pts.length >= 2) {
    const p0 = pts[0];
    const p1 = pts[pts.length - 1];
    const minX = Math.min(p0.x, p1.x);
    const maxX = Math.max(p0.x, p1.x);
    const minY = Math.min(p0.y, p1.y);
    const maxY = Math.max(p0.y, p1.y);
    return (
      distancePointToSegment(bandX, bandY, minX, minY, maxX, minY) <= threshold ||
      distancePointToSegment(bandX, bandY, maxX, minY, maxX, maxY) <= threshold ||
      distancePointToSegment(bandX, bandY, maxX, maxY, minX, maxY) <= threshold ||
      distancePointToSegment(bandX, bandY, minX, maxY, minX, minY) <= threshold
    );
  }

  if (stroke.tool === 'ellipse' && pts.length >= 2) {
    const p0 = pts[0];
    const p1 = pts[pts.length - 1];
    const cx = (p0.x + p1.x) / 2;
    const cy = (p0.y + p1.y) / 2;
    const rx = Math.max(1, Math.abs(p1.x - p0.x) / 2);
    const ry = Math.max(1, Math.abs(p1.y - p0.y) / 2);
    const normDist = Math.hypot((bandX - cx) / rx, (bandY - cy) / ry);
    const tol = threshold / Math.min(rx, ry);
    return Math.abs(normDist - 1) <= tol;
  }

  for (let i = 0; i < pts.length - 1; i++) {
    if (
      distancePointToSegment(
        bandX,
        bandY,
        pts[i].x,
        pts[i].y,
        pts[i + 1].x,
        pts[i + 1].y,
      ) <= threshold
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Borracha por área: remove apenas os pontos dentro do raio e divide o traço em segmentos restantes.
 */
export function eraseStrokeByArea(
  stroke: StrokeRecord,
  bandX: number,
  bandY: number,
  layout: BandLayout,
  eraserRadiusPx: number,
  idFactory: () => string,
): StrokeRecord[] {
  if (
    stroke.tool === 'line' ||
    stroke.tool === 'rect' ||
    stroke.tool === 'ellipse'
  ) {
    return hitTestStroke(bandX, bandY, stroke, layout, eraserRadiusPx)
      ? []
      : [stroke];
  }

  const threshold = eraserRadiusPx + (stroke.baseWidth * layout.scale) * 0.35;
  const segments: NormalizedPoint[][] = [];
  let current: NormalizedPoint[] = [];
  let didErase = false;

  for (const pt of stroke.points) {
    const pos = zonePointToBand(stroke.zone, pt.x, pt.y, layout);
    const dist = Math.hypot(bandX - pos.x, bandY - pos.y);
    if (dist <= threshold) {
      didErase = true;
      if (current.length >= 2) {
        segments.push(current);
      }
      current = [];
    } else {
      current.push(pt);
    }
  }
  if (current.length >= 2) {
    segments.push(current);
  }

  if (!didErase) return [stroke];
  if (segments.length === 0) return [];
  if (segments.length === 1) {
    return [{ ...stroke, points: segments[0] }];
  }
  return segments.map((pts, idx) => ({
    ...stroke,
    id: idx === 0 ? stroke.id : idFactory(),
    points: pts,
  }));
}

export function isPointInPolygon(
  x: number,
  y: number,
  polygon: Array<{ x: number; y: number }>,
): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x;
    const yi = polygon[i].y;
    const xj = polygon[j].x;
    const yj = polygon[j].y;
    const intersect =
      yi > y !== yj > y &&
      x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function getStrokeBandBounds(
  stroke: StrokeRecord,
  layout: BandLayout,
): { minX: number; minY: number; maxX: number; maxY: number } | null {
  if (stroke.points.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const pt of stroke.points) {
    const pos = zonePointToBand(stroke.zone, pt.x, pt.y, layout);
    if (pos.x < minX) minX = pos.x;
    if (pos.y < minY) minY = pos.y;
    if (pos.x > maxX) maxX = pos.x;
    if (pos.y > maxY) maxY = pos.y;
  }
  const pad = Math.max(4, stroke.baseWidth * layout.scale);
  return {
    minX: minX - pad,
    minY: minY - pad,
    maxX: maxX + pad,
    maxY: maxY + pad,
  };
}

export function findStrokesInLasso(
  strokes: StrokeRecord[],
  lassoPolygonBand: Array<{ x: number; y: number }>,
  layout: BandLayout,
): string[] {
  if (lassoPolygonBand.length < 3) return [];
  const selected: string[] = [];
  for (const stroke of strokes) {
    const anyInside = stroke.points.some((pt) => {
      const pos = zonePointToBand(stroke.zone, pt.x, pt.y, layout);
      return isPointInPolygon(pos.x, pos.y, lassoPolygonBand);
    });
    if (anyInside) {
      selected.push(stroke.id);
    }
  }
  return selected;
}

export function transformStrokeInBand(
  stroke: StrokeRecord,
  layout: BandLayout,
  transformPoint: (bandX: number, bandY: number) => { x: number; y: number },
): StrokeRecord {
  const transformedBand = stroke.points.map((pt) => {
    const pos = zonePointToBand(stroke.zone, pt.x, pt.y, layout);
    const nextPos = transformPoint(pos.x, pos.y);
    return {
      ...nextPos,
      pressure: pt.pressure,
      tiltX: pt.tiltX,
      tiltY: pt.tiltY,
    };
  });

  // Recalcula a zona âncora pelo centro médio caso o traço tenha sido arrastado entre página e margem
  const avgX =
    transformedBand.reduce((acc, p) => acc + p.x, 0) /
    Math.max(1, transformedBand.length);
  const nextZone = detectZoneFromBandX(avgX, layout);

  return {
    ...stroke,
    zone: nextZone,
    points: transformedBand.map((p) => {
      const zp = bandToZonePoint(p.x, p.y, nextZone, layout);
      return {
        x: zp.x,
        y: zp.y,
        pressure: p.pressure,
        tiltX: p.tiltX,
        tiltY: p.tiltY,
      };
    }),
  };
}
