import {
  bandToZonePoint,
  zonePointToBand,
  type BandLayout,
} from './annotations';
import type {
  AnnotationZone,
  BlockRecord,
  LinkEndpoint,
  LinkRecord,
  PdfAnchorRecord,
} from '../types/ktava';

export type ConnectionSide = 'top' | 'right' | 'bottom' | 'left';

export interface PixelRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface NormRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const LINK_COLOR_OPTIONS: Array<{ label: string; value: string }> = [
  { label: 'Destaque', value: '' },
  { label: 'Rubrica', value: '#C44536' },
  { label: 'Azul', value: '#2F6DA3' },
  { label: 'Verde', value: '#3F7D58' },
  { label: 'Âmbar', value: '#C47F2C' },
  { label: 'Roxo', value: '#7B527A' },
];

export function zoneRectToBandPx(
  zone: AnnotationZone,
  rect: NormRect,
  layout: BandLayout,
): PixelRect {
  const p0 = zonePointToBand(zone, rect.x, rect.y, layout);
  const p1 = zonePointToBand(
    zone,
    rect.x + rect.width,
    rect.y + rect.height,
    layout,
  );
  const left = Math.min(p0.x, p1.x);
  const top = Math.min(p0.y, p1.y);
  const width = Math.max(12, Math.abs(p1.x - p0.x));
  const height = Math.max(12, Math.abs(p1.y - p0.y));
  return { left, top, width, height };
}

export function bandPxRectToZoneRect(
  bandRect: PixelRect,
  zone: AnnotationZone,
  layout: BandLayout,
  minWidthPx = 56,
  minHeightPx = 36,
): NormRect {
  const wPx = Math.max(minWidthPx, bandRect.width);
  const hPx = Math.max(minHeightPx, bandRect.height);

  const p0 = bandToZonePoint(bandRect.left, bandRect.top, zone, layout);
  const p1 = bandToZonePoint(bandRect.left + wPx, bandRect.top + hPx, zone, layout);

  const rawX = Math.min(p0.x, p1.x);
  const rawY = Math.min(p0.y, p1.y);
  const rawW = Math.max(0.06, Math.abs(p1.x - p0.x));
  const rawH = Math.max(0.025, Math.abs(p1.y - p0.y));

  const clampedW = Math.min(0.96, rawW);
  const clampedH = Math.min(0.94, rawH);
  const clampedX = Math.max(0.01, Math.min(1 - clampedW - 0.01, rawX));
  const clampedY = Math.max(0.005, Math.min(1 - clampedH - 0.005, rawY));

  return {
    x: clampedX,
    y: clampedY,
    width: clampedW,
    height: clampedH,
  };
}

export function getBlockBandRect(
  block: BlockRecord,
  layout: BandLayout,
): PixelRect {
  return zoneRectToBandPx(
    block.zone,
    {
      x: block.x,
      y: block.y,
      width: block.width,
      height: block.height,
    },
    layout,
  );
}

export function getPdfAnchorUnionBandRect(
  anchor: PdfAnchorRecord,
  layout: BandLayout,
): PixelRect | null {
  if (anchor.rects.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of anchor.rects) {
    const px = zoneRectToBandPx('page', r, layout);
    minX = Math.min(minX, px.left);
    minY = Math.min(minY, px.top);
    maxX = Math.max(maxX, px.left + px.width);
    maxY = Math.max(maxY, px.top + px.height);
  }
  if (!Number.isFinite(minX)) return null;
  return {
    left: minX,
    top: minY,
    width: Math.max(12, maxX - minX),
    height: Math.max(12, maxY - minY),
  };
}

export function getRectHandlePoint(
  rect: PixelRect,
  side: ConnectionSide,
): { x: number; y: number } {
  switch (side) {
    case 'top':
      return { x: rect.left + rect.width / 2, y: rect.top };
    case 'right':
      return { x: rect.left + rect.width, y: rect.top + rect.height / 2 };
    case 'bottom':
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height };
    case 'left':
    default:
      return { x: rect.left, y: rect.top + rect.height / 2 };
  }
}

export function pickBestConnectionSides(
  fromRect: PixelRect,
  toRect: PixelRect,
): { fromSide: ConnectionSide; toSide: ConnectionSide } {
  const fromCx = fromRect.left + fromRect.width / 2;
  const fromCy = fromRect.top + fromRect.height / 2;
  const toCx = toRect.left + toRect.width / 2;
  const toCy = toRect.top + toRect.height / 2;

  const dx = toCx - fromCx;
  const dy = toCy - fromCy;

  // Preferir ligação horizontal quando os blocos estão lado a lado (margem <-> página/margem)
  const horizClearance =
    toRect.left > fromRect.left + fromRect.width - 12 ||
    fromRect.left > toRect.left + toRect.width - 12;

  if (horizClearance && Math.abs(dx) >= Math.abs(dy) * 0.45) {
    return dx >= 0
      ? { fromSide: 'right', toSide: 'left' }
      : { fromSide: 'left', toSide: 'right' };
  }

  if (Math.abs(dy) > Math.abs(dx)) {
    return dy >= 0
      ? { fromSide: 'bottom', toSide: 'top' }
      : { fromSide: 'top', toSide: 'bottom' };
  }

  return dx >= 0
    ? { fromSide: 'right', toSide: 'left' }
    : { fromSide: 'left', toSide: 'right' };
}

function getSideNormal(side: ConnectionSide): { nx: number; ny: number } {
  switch (side) {
    case 'top':
      return { nx: 0, ny: -1 };
    case 'right':
      return { nx: 1, ny: 0 };
    case 'bottom':
      return { nx: 0, ny: 1 };
    case 'left':
    default:
      return { nx: -1, ny: 0 };
  }
}

export function computeBezierCurve(
  p0: { x: number; y: number },
  fromSide: ConnectionSide,
  p1: { x: number; y: number },
  toSide: ConnectionSide,
): {
  d: string;
  midX: number;
  midY: number;
  c1x: number;
  c1y: number;
  c2x: number;
  c2y: number;
} {
  const dist = Math.hypot(p1.x - p0.x, p1.y - p0.y);
  const tension = Math.max(36, Math.min(180, dist * 0.42));
  const n0 = getSideNormal(fromSide);
  const n1 = getSideNormal(toSide);

  const c1x = p0.x + n0.nx * tension;
  const c1y = p0.y + n0.ny * tension;
  const c2x = p1.x + n1.nx * tension;
  const c2y = p1.y + n1.ny * tension;

  // Ponto exato na curva cúbica em t = 0.5
  const midX = 0.125 * p0.x + 0.375 * c1x + 0.375 * c2x + 0.125 * p1.x;
  const midY = 0.125 * p0.y + 0.375 * c1y + 0.375 * c2y + 0.125 * p1.y;

  const d = `M ${p0.x.toFixed(1)} ${p0.y.toFixed(1)} C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
  return { d, midX, midY, c1x, c1y, c2x, c2y };
}

export function endpointsEqual(a: LinkEndpoint, b: LinkEndpoint): boolean {
  return (
    a.bookHash === b.bookHash &&
    a.pageNumber === b.pageNumber &&
    a.itemType === b.itemType &&
    a.itemId === b.itemId
  );
}

export function removeLinksForEndpoint(
  links: LinkRecord[],
  bookHash: string,
  itemType: LinkEndpoint['itemType'],
  itemId: string,
): { remaining: LinkRecord[]; removed: LinkRecord[] } {
  const matches = (ep: LinkEndpoint) =>
    ep.bookHash === bookHash && ep.itemType === itemType && ep.itemId === itemId;
  const remaining: LinkRecord[] = [];
  const removed: LinkRecord[] = [];
  for (const link of links) {
    if (matches(link.from) || matches(link.to)) {
      removed.push(link);
    } else {
      remaining.push(link);
    }
  }
  return { remaining, removed };
}

export function clampSplitRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return 0.5;
  return Math.max(0.25, Math.min(0.75, ratio));
}

export function isCrossBookLink(link: LinkRecord): boolean {
  return link.from.bookHash !== link.to.bookHash;
}

export function endpointKey(ep: LinkEndpoint): string {
  return `${ep.bookHash}:${ep.pageNumber}:${ep.itemType}:${ep.itemId}`;
}

export function isRectVisibleInViewport(
  rect: PixelRect,
  viewport: { left: number; top: number; right: number; bottom: number },
  tolerancePx = 24,
): boolean {
  const rRight = rect.left + rect.width;
  const rBottom = rect.top + rect.height;
  return (
    rRight >= viewport.left - tolerancePx &&
    rect.left <= viewport.right + tolerancePx &&
    rBottom >= viewport.top - tolerancePx &&
    rect.top <= viewport.bottom + tolerancePx
  );
}

export function formatCrossBookJumpLabel(
  bookTitle: string | undefined,
  pageNumber: number,
  maxTitleChars = 18,
): string {
  const clean = (bookTitle ?? '').trim();
  if (!clean) return `→ p.${pageNumber}`;
  const shortTitle =
    clean.length > maxTitleChars
      ? `${clean.slice(0, maxTitleChars - 1).trimEnd()}…`
      : clean;
  return `→ ${shortTitle} · p.${pageNumber}`;
}

export function getLinkPartner(
  link: LinkRecord,
  endpoint: LinkEndpoint,
): LinkEndpoint | null {
  if (endpointsEqual(link.from, endpoint)) return link.to;
  if (endpointsEqual(link.to, endpoint)) return link.from;
  return null;
}

export function hasDuplicateLink(
  links: LinkRecord[],
  a: LinkEndpoint,
  b: LinkEndpoint,
): boolean {
  return links.some(
    (link) =>
      (endpointsEqual(link.from, a) && endpointsEqual(link.to, b)) ||
      (endpointsEqual(link.from, b) && endpointsEqual(link.to, a)),
  );
}
