import type { AnimationIntensity } from '../types/ktava';

export interface DragAnimationProfile {
  enabled: boolean;
  maxTiltDeg: number;
  liftScale: number;
  hoverOrganizerScale: number;
  springFollow: number;
  tiltFollow: number;
  scaleFollow: number;
  settleDurationMs: number;
}

export interface DragSpringState {
  x: number;
  y: number;
  rotation: number;
  scale: number;
  vx: number;
  vy: number;
}

export function getDragAnimationProfile(
  intensity: AnimationIntensity = 'normal',
): DragAnimationProfile {
  if (intensity === 'desativada') {
    return {
      enabled: false,
      maxTiltDeg: 0,
      liftScale: 1,
      hoverOrganizerScale: 0.9,
      springFollow: 1,
      tiltFollow: 1,
      scaleFollow: 1,
      settleDurationMs: 0,
    };
  }
  if (intensity === 'reduzida') {
    return {
      enabled: true,
      maxTiltDeg: 4.5,
      liftScale: 1.03,
      hoverOrganizerScale: 0.72,
      springFollow: 0.5,
      tiltFollow: 0.28,
      scaleFollow: 0.34,
      settleDurationMs: 160,
    };
  }
  return {
    enabled: true,
    maxTiltDeg: 11,
    liftScale: 1.06,
    hoverOrganizerScale: 0.62,
    springFollow: 0.36,
    tiltFollow: 0.22,
    scaleFollow: 0.24,
    settleDurationMs: 240,
  };
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * Converte velocidade instantânea do ponteiro (px por frame ~16ms) em inclinação
 * natural de um caderno/folha carregado com a mão.
 */
export function computeVelocityTilt(
  vx: number,
  vy: number,
  maxTiltDeg: number,
): number {
  if (maxTiltDeg <= 0 || (!Number.isFinite(vx) && !Number.isFinite(vy))) {
    return 0;
  }
  const verticalDamp = 1 / (1 + Math.abs(vy) * 0.015);
  const raw = vx * 0.44 * verticalDamp;
  return clamp(raw, -maxTiltDeg, maxTiltDeg);
}

export function computeDragTargetScale(
  profile: DragAnimationProfile,
  isOverOrganizer: boolean,
): number {
  return isOverOrganizer ? profile.hoverOrganizerScale : profile.liftScale;
}

/**
 * Calcula um deslocamento de sombra sutil oposto à inclinação para reforçar a
 * sensação de altura sobre a mesa pontilhada.
 */
export function computeDragShadow(
  scale: number,
  tiltDeg: number,
): { offsetX: number; offsetY: number; blur: number; opacity: number } {
  const lift = clamp((scale - 0.55) / 0.55, 0, 1);
  return {
    offsetX: Number((-tiltDeg * 0.65).toFixed(1)),
    offsetY: Number((10 + lift * 22).toFixed(1)),
    blur: Number((18 + lift * 28).toFixed(1)),
    opacity: Number((0.28 + lift * 0.26).toFixed(2)),
  };
}

function expAlpha(baseAlpha: number, dtMs: number): number {
  if (baseAlpha >= 1) return 1;
  const clampedDt = clamp(dtMs, 1, 64);
  return 1 - Math.pow(1 - baseAlpha, clampedDt / 16.667);
}

export function stepDragSpring(
  state: DragSpringState,
  target: { x: number; y: number; scale: number; isOverOrganizer: boolean },
  dtMs: number,
  profile: DragAnimationProfile,
): { next: DragSpringState; settled: boolean } {
  if (!profile.enabled) {
    return {
      next: {
        x: target.x,
        y: target.y,
        rotation: 0,
        scale: target.scale,
        vx: 0,
        vy: 0,
      },
      settled: true,
    };
  }

  const posAlpha = expAlpha(profile.springFollow, dtMs);
  const scaleAlpha = expAlpha(profile.scaleFollow, dtMs);
  const tiltAlpha = expAlpha(profile.tiltFollow, dtMs);

  const dx = target.x - state.x;
  const dy = target.y - state.y;
  const nextX = state.x + dx * posAlpha;
  const nextY = state.y + dy * posAlpha;

  // Velocidade normalizada para ~16.67ms
  const dtFactor = 16.667 / clamp(dtMs, 1, 64);
  const vx = (nextX - state.x) * dtFactor;
  const vy = (nextY - state.y) * dtFactor;

  const tiltScaleFactor = target.isOverOrganizer ? 0.55 : 1;
  const targetRot = computeVelocityTilt(vx, vy, profile.maxTiltDeg) * tiltScaleFactor;
  const nextRot = state.rotation + (targetRot - state.rotation) * tiltAlpha;
  const nextScale = state.scale + (target.scale - state.scale) * scaleAlpha;

  const settled =
    Math.abs(target.x - nextX) < 0.25 &&
    Math.abs(target.y - nextY) < 0.25 &&
    Math.abs(target.scale - nextScale) < 0.002 &&
    Math.abs(nextRot) < 0.08;

  return {
    next: {
      x: settled ? target.x : nextX,
      y: settled ? target.y : nextY,
      rotation: settled ? 0 : nextRot,
      scale: settled ? target.scale : nextScale,
      vx: settled ? 0 : vx,
      vy: settled ? 0 : vy,
    },
    settled,
  };
}
