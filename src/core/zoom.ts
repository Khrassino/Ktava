export const MIN_PDF_ZOOM = 0.35;
export const MAX_PDF_ZOOM = 3.5;

export interface FocalPointAnchor {
  pageNumber: number;
  fx: number;
  fy: number;
  vx: number;
  vy: number;
}

export function clampPdfZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  const clamped = Math.max(MIN_PDF_ZOOM, Math.min(MAX_PDF_ZOOM, zoom));
  return Math.round(clamped * 1000) / 1000;
}

export function computeWheelZoomFactor(
  deltaY: number,
  deltaMode: number,
  isCtrlKey: boolean,
): number {
  if (!Number.isFinite(deltaY) || deltaY === 0) return 1;
  const normalizedDy =
    deltaMode === 1
      ? deltaY * 16
      : deltaMode === 2
        ? deltaY * 120
        : deltaY;
  const clampedDy = Math.max(-360, Math.min(360, normalizedDy));
  const isTrackpadPinch =
    isCtrlKey && deltaMode === 0 && Math.abs(normalizedDy) < 30;
  const sensitivity = isTrackpadPinch ? 0.0045 : 0.0015;
  return Math.exp(-clampedDy * sensitivity);
}

export function computePinchZoom(
  initialScale: number,
  initialDistance: number,
  currentDistance: number,
): number {
  const safeInitDist = Math.max(10, initialDistance);
  const safeCurDist = Math.max(10, currentDistance);
  return clampPdfZoom(initialScale * (safeCurDist / safeInitDist));
}

export function computeScrollForFocalPoint(params: {
  bandContentLeft: number;
  bandContentTop: number;
  bandWidth: number;
  bandHeight: number;
  fx: number;
  fy: number;
  vx: number;
  vy: number;
}): { scrollLeft: number; scrollTop: number } {
  const targetContentX = params.bandContentLeft + params.fx * params.bandWidth;
  const targetContentY = params.bandContentTop + params.fy * params.bandHeight;
  return {
    scrollLeft: Math.max(0, targetContentX - params.vx),
    scrollTop: Math.max(0, targetContentY - params.vy),
  };
}
