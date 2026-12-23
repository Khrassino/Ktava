import { useEffect, type RefObject } from 'react';
import { computeProximityOpenAmount } from '../core/notebookStyle';
import type { AnimationIntensity } from '../types/ktava';

interface TrackedNotebook {
  el: HTMLElement;
  current: number;
  target: number;
  radius: number;
  maxScale: number;
  intensity: AnimationIntensity;
}

const tracked = new Set<TrackedNotebook>();
const pointer = { x: -9999, y: -9999, active: false };
let rafId: number | null = null;
let listenersBound = false;
let proximitySuspended = false;
let forcedOpenEl: HTMLElement | null = null;

function writeOpenValue(entry: TrackedNotebook, value: number) {
  const clamped = Math.max(0, Math.min(1, value));
  entry.el.style.setProperty('--nb-open', clamped.toFixed(3));
  entry.el.dataset.openAmount = clamped.toFixed(2);
}

function updateTargets() {
  for (const entry of tracked) {
    if (entry.intensity === 'desativada') {
      entry.target = 0;
      continue;
    }
    if (forcedOpenEl && entry.el === forcedOpenEl) {
      entry.target = entry.maxScale;
      continue;
    }
    if (proximitySuspended || !pointer.active) {
      entry.target = 0;
      continue;
    }
    const rect = entry.el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) {
      entry.target = 0;
      continue;
    }
    const inside =
      pointer.x >= rect.left &&
      pointer.x <= rect.right &&
      pointer.y >= rect.top &&
      pointer.y <= rect.bottom;
    const centerX = rect.left + rect.width * 0.5;
    const centerY = rect.top + rect.height * 0.5;
    const raw = computeProximityOpenAmount(
      pointer.x,
      pointer.y,
      centerX,
      centerY,
      entry.radius,
      inside,
    );
    entry.target = raw * entry.maxScale;
  }
}

function tick() {
  rafId = null;
  let needsMore = false;
  for (const entry of tracked) {
    const diff = entry.target - entry.current;
    const speed = entry.intensity === 'reduzida' ? 0.22 : 0.16;
    if (Math.abs(diff) < 0.0025) {
      if (entry.current !== entry.target) {
        entry.current = entry.target;
        writeOpenValue(entry, entry.current);
      }
    } else {
      entry.current += diff * speed;
      writeOpenValue(entry, entry.current);
      needsMore = true;
    }
  }
  if (needsMore && tracked.size > 0) {
    rafId = window.requestAnimationFrame(tick);
  }
}

function scheduleTick() {
  if (rafId !== null) return;
  rafId = window.requestAnimationFrame(tick);
}

function handlePointerCoords(x: number, y: number) {
  pointer.x = x;
  pointer.y = y;
  pointer.active = true;
  if (proximitySuspended) return;
  updateTargets();
  scheduleTick();
}

export function setProximitySuspended(suspended: boolean) {
  if (proximitySuspended === suspended) return;
  proximitySuspended = suspended;
  if (!suspended) {
    forcedOpenEl = null;
  }
  updateTargets();
  scheduleTick();
}

export function setForcedOpenElement(el: HTMLElement | null) {
  if (forcedOpenEl === el) return;
  forcedOpenEl = el;
  updateTargets();
  scheduleTick();
}

function onPointerMove(e: PointerEvent) {
  if (e.pointerType === 'touch') return;
  handlePointerCoords(e.clientX, e.clientY);
}

function onMouseMove(e: MouseEvent) {
  handlePointerCoords(e.clientX, e.clientY);
}

function onPointerLeave() {
  pointer.active = false;
  updateTargets();
  scheduleTick();
}

function onMouseOut(e: MouseEvent) {
  if (!e.relatedTarget) {
    onPointerLeave();
  }
}

function onScrollOrResize() {
  if (!pointer.active) return;
  updateTargets();
  scheduleTick();
}

function bindListeners() {
  if (listenersBound || typeof window === 'undefined') return;
  listenersBound = true;
  window.addEventListener('pointermove', onPointerMove, { passive: true });
  window.addEventListener('mousemove', onMouseMove, { passive: true });
  document.addEventListener('pointerleave', onPointerLeave, { passive: true });
  window.addEventListener('mouseout', onMouseOut, { passive: true });
  window.addEventListener('blur', onPointerLeave, { passive: true });
  window.addEventListener('scroll', onScrollOrResize, { passive: true, capture: true });
  window.addEventListener('resize', onScrollOrResize, { passive: true });
}

function unbindListenersIfIdle() {
  if (!listenersBound || tracked.size > 0 || typeof window === 'undefined') return;
  listenersBound = false;
  window.removeEventListener('pointermove', onPointerMove);
  window.removeEventListener('mousemove', onMouseMove);
  document.removeEventListener('pointerleave', onPointerLeave);
  window.removeEventListener('mouseout', onMouseOut);
  window.removeEventListener('blur', onPointerLeave);
  window.removeEventListener('scroll', onScrollOrResize, { capture: true });
  window.removeEventListener('resize', onScrollOrResize);
  if (rafId !== null) {
    window.cancelAnimationFrame(rafId);
    rafId = null;
  }
}

/**
 * Atualiza a variável CSS `--nb-open` (0..1) em um caderno com base na
 * proximidade do ponteiro sem causar re-renderizações React.
 */
export function useNotebookProximity(
  ref: RefObject<HTMLElement | null>,
  animationIntensity: AnimationIntensity,
  size: 'sm' | 'lg',
) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const disabled = animationIntensity === 'desativada';

    if (disabled) {
      el.style.setProperty('--nb-open', '0');
      el.dataset.openAmount = '0.00';
      return;
    }

    const radius =
      size === 'lg'
        ? animationIntensity === 'reduzida'
          ? 240
          : 340
        : animationIntensity === 'reduzida'
          ? 190
          : 290;
    const maxScale = animationIntensity === 'reduzida' ? 0.45 : 1;

    const entry: TrackedNotebook = {
      el,
      current: 0,
      target: 0,
      radius,
      maxScale,
      intensity: animationIntensity,
    };

    writeOpenValue(entry, 0);
    tracked.add(entry);
    bindListeners();

    if (pointer.active) {
      updateTargets();
      scheduleTick();
    }

    return () => {
      tracked.delete(entry);
      unbindListenersIfIdle();
    };
  }, [ref, animationIntensity, size]);
}
