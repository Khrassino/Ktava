import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';
import {
  clamp,
  computeDragShadow,
  computeDragTargetScale,
  getDragAnimationProfile,
  stepDragSpring,
  type DragSpringState,
} from '../core/dragPhysics';
import { classifyOrganizerDropZone } from '../core/shelfOrder';
import type {
  AnimationIntensity,
  BookRecord,
  CollectionRecord,
} from '../types/ktava';
import {
  setForcedOpenElement,
  setProximitySuspended,
} from './useNotebookProximity';

export type BookDragPhase = 'dragging' | 'tucking' | 'returning';

export type ShelfDragPayload =
  | { kind: 'book'; key: string; book: BookRecord }
  | {
      kind: 'organizer';
      key: string;
      collection: CollectionRecord;
      books: BookRecord[];
    };

export interface ReorderIndicatorRect {
  left: number;
  top: number;
  height: number;
}

export type ActiveDropTarget =
  | { mode: 'inside'; organizerId: string }
  | {
      mode: 'reorder';
      targetKey: string;
      placement: 'before' | 'after';
      indicatorRect: ReorderIndicatorRect;
    };

export interface ActiveBookDrag {
  item: ShelfDragPayload;
  phase: BookDragPhase;
  width: number;
  height: number;
  originLeft: number;
  originTop: number;
  grabOffsetX: number;
  grabOffsetY: number;
  dropTarget: ActiveDropTarget | null;
}

const DRAG_THRESHOLD_PX = 6;
const DEFAULT_COVER_WIDTH = 162;
const DEFAULT_COVER_HEIGHT = 216;

interface ResolvedDropMatch {
  target: ActiveDropTarget;
  el: HTMLElement;
  forcedOpenEl: HTMLElement | null;
}

function findDropTargetAtPoint(
  clientX: number,
  clientY: number,
  item: ShelfDragPayload,
): ResolvedDropMatch | null {
  if (typeof document === 'undefined') return null;
  const elements = document.elementsFromPoint(clientX, clientY);

  for (const raw of elements) {
    if (!(raw instanceof HTMLElement)) continue;

    // 1. Organizador na barra lateral (somente livros podem entrar lá)
    if (item.kind === 'book') {
      const sidebarOrg = raw.closest<HTMLElement>('[data-organizer-sidebar-drop-id]');
      if (sidebarOrg) {
        const organizerId = sidebarOrg.dataset.organizerSidebarDropId;
        if (organizerId) {
          return {
            target: { mode: 'inside', organizerId },
            el: sidebarOrg,
            forcedOpenEl: null,
          };
        }
      }
    }

    // 2. Qualquer item reordenável na estante (livro ou organizador)
    const shelfEl = raw.closest<HTMLElement>('[data-shelf-item-key]');
    if (shelfEl) {
      const targetKey = shelfEl.dataset.shelfItemKey;
      if (!targetKey || targetKey === item.key) continue;

      const rect = shelfEl.getBoundingClientRect();
      if (rect.width <= 0) continue;
      const relX = clamp((clientX - rect.left) / rect.width, 0, 1);

      const organizerId = shelfEl.dataset.organizerId;
      if (organizerId) {
        const zone = classifyOrganizerDropZone(relX, item.kind);
        if (zone === 'inside' && item.kind === 'book') {
          const visual = shelfEl.querySelector<HTMLElement>(
            '[data-organizer-visual="true"]',
          );
          return {
            target: { mode: 'inside', organizerId },
            el: shelfEl,
            forcedOpenEl: visual,
          };
        }
        const placement: 'before' | 'after' =
          zone === 'insert-before' ? 'before' : 'after';
        return {
          target: {
            mode: 'reorder',
            targetKey,
            placement,
            indicatorRect: {
              left: placement === 'before' ? rect.left - 14 : rect.right + 14,
              top: rect.top + 4,
              height: Math.max(80, rect.height - 8),
            },
          },
          el: shelfEl,
          forcedOpenEl: null,
        };
      }

      const placement: 'before' | 'after' = relX < 0.5 ? 'before' : 'after';
      return {
        target: {
          mode: 'reorder',
          targetKey,
          placement,
          indicatorRect: {
            left: placement === 'before' ? rect.left - 14 : rect.right + 14,
            top: rect.top + 4,
            height: Math.max(80, rect.height - 8),
          },
        },
        el: shelfEl,
        forcedOpenEl: null,
      };
    }
  }

  return null;
}

function measureDraggedVisual(
  articleEl: HTMLElement | null,
  pointerX: number,
  pointerY: number,
): {
  width: number;
  height: number;
  originLeft: number;
  originTop: number;
  grabOffsetX: number;
  grabOffsetY: number;
} {
  const coverEl = articleEl?.querySelector<HTMLElement>(
    '[data-notebook-cover="true"]',
  );
  const rect = coverEl?.getBoundingClientRect();
  if (rect && rect.width > 40 && rect.height > 40) {
    return {
      width: rect.width,
      height: rect.height,
      originLeft: rect.left,
      originTop: rect.top,
      grabOffsetX: clamp(pointerX - rect.left, rect.width * 0.12, rect.width * 0.88),
      grabOffsetY: clamp(pointerY - rect.top, rect.height * 0.12, rect.height * 0.88),
    };
  }
  const articleRect = articleEl?.getBoundingClientRect();
  const originLeft = articleRect
    ? articleRect.left + 8
    : pointerX - DEFAULT_COVER_WIDTH * 0.5;
  const originTop = articleRect
    ? articleRect.top - DEFAULT_COVER_HEIGHT * 0.3
    : pointerY - DEFAULT_COVER_HEIGHT * 0.5;
  return {
    width: DEFAULT_COVER_WIDTH,
    height: DEFAULT_COVER_HEIGHT,
    originLeft,
    originTop,
    grabOffsetX: DEFAULT_COVER_WIDTH * 0.5,
    grabOffsetY: DEFAULT_COVER_HEIGHT * 0.42,
  };
}

function isSameDropTarget(
  a: ActiveDropTarget | null,
  b: ActiveDropTarget | null,
): boolean {
  if (a === b) return true;
  if (!a || !b || a.mode !== b.mode) return false;
  if (a.mode === 'inside' && b.mode === 'inside') {
    return a.organizerId === b.organizerId;
  }
  if (a.mode === 'reorder' && b.mode === 'reorder') {
    return a.targetKey === b.targetKey && a.placement === b.placement;
  }
  return false;
}

/**
 * Arraste físico baseado em eventos de ponteiro para mover e reorganizar livros
 * e organizadores com inércia, inclinação por velocidade, suspensão das animações
 * de proximidade durante o arraste e encaixe suave em pastas/caixas/boxes.
 */
export function useBookDrag(
  handlers: {
    onDropBookIntoOrganizer: (bookHash: string, collectionId: string) => void | Promise<void>;
    onReorderShelf: (
      sourceKey: string,
      targetKey: string,
      placement: 'before' | 'after',
    ) => void;
  },
  animationIntensity: AnimationIntensity = 'normal',
) {
  const [activeDrag, setActiveDrag] = useState<ActiveBookDrag | null>(null);
  const ghostRef = useRef<HTMLDivElement | null>(null);
  const shadowRef = useRef<HTMLDivElement | null>(null);
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  const intensityRef = useRef(animationIntensity);
  intensityRef.current = animationIntensity;

  const suppressClickUntilRef = useRef(0);
  const cleanupRef = useRef<(() => void) | null>(null);
  const settleTimerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const springRef = useRef<DragSpringState>({
    x: 0,
    y: 0,
    rotation: 0,
    scale: 1,
    vx: 0,
    vy: 0,
  });
  const targetRef = useRef({
    x: 0,
    y: 0,
    scale: 1,
    isOverOrganizer: false,
  });
  const isSettlingRef = useRef(false);

  const applyTransformToGhost = useCallback(
    (state: DragSpringState, opacity?: number) => {
      const el = ghostRef.current;
      if (!el) return;
      el.style.transform = `translate3d(${state.x.toFixed(1)}px, ${state.y.toFixed(1)}px, 0) rotate(${state.rotation.toFixed(2)}deg) scale(${state.scale.toFixed(3)})`;
      el.dataset.dragTilt = state.rotation.toFixed(1);
      el.dataset.dragScale = state.scale.toFixed(2);
      if (opacity !== undefined) {
        el.style.opacity = String(opacity);
      }

      const shadowEl = shadowRef.current;
      if (shadowEl) {
        const shadow = computeDragShadow(state.scale, state.rotation);
        shadowEl.style.filter = `drop-shadow(${shadow.offsetX}px ${shadow.offsetY}px ${shadow.blur}px rgba(0,0,0,${shadow.opacity}))`;
      }
    },
    [],
  );

  const stopLoops = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      stopLoops();
      cleanupRef.current?.();
      cleanupRef.current = null;
      setForcedOpenElement(null);
      setProximitySuspended(false);
    };
  }, [stopLoops]);

  useEffect(() => {
    if (!activeDrag || isSettlingRef.current) return;
    applyTransformToGhost(springRef.current, 1);
  }, [activeDrag, applyTransformToGhost]);

  const shouldSuppressClick = useCallback(() => {
    return performance.now() < suppressClickUntilRef.current;
  }, []);

  const startPointerDrag = useCallback(
    (item: ShelfDragPayload, e: React.PointerEvent) => {
      if (e.button !== 0 || e.pointerType === 'touch') return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-no-drag="true"]')) return;

      stopLoops();
      cleanupRef.current?.();
      isSettlingRef.current = false;

      const articleEl = e.currentTarget as HTMLElement | null;
      const startX = e.clientX;
      const startY = e.clientY;
      const pointerId = e.pointerId;
      const prevUserSelect = document.body.style.userSelect;
      const prevCursor = document.body.style.cursor;
      const profile = getDragAnimationProfile(intensityRef.current);

      let isDragging = false;
      let lastMatch: ResolvedDropMatch | null = null;
      let metrics = {
        width: DEFAULT_COVER_WIDTH,
        height: DEFAULT_COVER_HEIGHT,
        originLeft: startX - DEFAULT_COVER_WIDTH * 0.5,
        originTop: startY - DEFAULT_COVER_HEIGHT * 0.5,
        grabOffsetX: DEFAULT_COVER_WIDTH * 0.5,
        grabOffsetY: DEFAULT_COVER_HEIGHT * 0.5,
      };
      let lastFrameTime = performance.now();

      const runSpringFrame = (now: number) => {
        rafRef.current = null;
        if (isSettlingRef.current) return;
        const dt = now - lastFrameTime;
        lastFrameTime = now;

        const { next, settled } = stepDragSpring(
          springRef.current,
          targetRef.current,
          dt,
          profile,
        );
        springRef.current = next;
        applyTransformToGhost(next, 1);

        if (!settled) {
          rafRef.current = window.requestAnimationFrame(runSpringFrame);
        }
      };

      const scheduleSpring = () => {
        if (rafRef.current !== null || isSettlingRef.current) return;
        lastFrameTime = performance.now();
        rafRef.current = window.requestAnimationFrame(runSpringFrame);
      };

      const finish = (commit: boolean, clientX: number, clientY: number) => {
        window.removeEventListener('pointermove', handleMove);
        window.removeEventListener('pointerup', handleUp);
        window.removeEventListener('pointercancel', handleCancel);
        window.removeEventListener('keydown', handleKeyDown);
        cleanupRef.current = null;

        if (!isDragging) return;

        document.body.style.userSelect = prevUserSelect;
        document.body.style.cursor = prevCursor;
        suppressClickUntilRef.current = performance.now() + 280;

        stopLoops();
        setForcedOpenElement(null);
        setProximitySuspended(false);

        const resolved = commit
          ? findDropTargetAtPoint(clientX, clientY, item) ?? lastMatch
          : null;

        if (resolved?.target.mode === 'reorder') {
          const { targetKey, placement } = resolved.target;
          setActiveDrag(null);
          handlersRef.current.onReorderShelf(item.key, targetKey, placement);
          return;
        }

        if (resolved?.target.mode === 'inside' && item.kind === 'book') {
          const organizerId = resolved.target.organizerId;
          const bookHash = item.book.contentHash;

          if (!profile.enabled || profile.settleDurationMs <= 0) {
            setActiveDrag(null);
            void handlersRef.current.onDropBookIntoOrganizer(bookHash, organizerId);
            return;
          }

          isSettlingRef.current = true;
          const duration = profile.settleDurationMs;
          const dropRect = resolved.el.getBoundingClientRect();
          const targetX = dropRect.left + dropRect.width * 0.5 - metrics.width * 0.5;
          const targetY = dropRect.top + dropRect.height * 0.36 - metrics.height * 0.5;

          setActiveDrag((prev) =>
            prev
              ? { ...prev, phase: 'tucking', dropTarget: { mode: 'inside', organizerId } }
              : null,
          );

          window.requestAnimationFrame(() => {
            const el = ghostRef.current;
            if (el) {
              el.style.transition = `transform ${duration}ms cubic-bezier(0.22, 1, 0.36, 1), opacity ${Math.round(duration * 0.85)}ms ease-in`;
              el.style.transform = `translate3d(${targetX.toFixed(1)}px, ${targetY.toFixed(1)}px, 0) rotate(-5deg) scale(0.24)`;
              el.style.opacity = '0';
            }
          });

          void handlersRef.current.onDropBookIntoOrganizer(bookHash, organizerId);

          settleTimerRef.current = window.setTimeout(() => {
            isSettlingRef.current = false;
            setActiveDrag(null);
            settleTimerRef.current = null;
          }, duration + 20);
          return;
        }

        // Retorno suave ao lugar original
        if (!profile.enabled || profile.settleDurationMs <= 0) {
          setActiveDrag(null);
          return;
        }

        isSettlingRef.current = true;
        const duration = profile.settleDurationMs;
        setActiveDrag((prev) =>
          prev ? { ...prev, phase: 'returning', dropTarget: null } : null,
        );

        window.requestAnimationFrame(() => {
          const el = ghostRef.current;
          if (el) {
            el.style.transition = `transform ${duration}ms cubic-bezier(0.2, 0.9, 0.25, 1), opacity ${duration}ms ease-out`;
            el.style.transform = `translate3d(${metrics.originLeft.toFixed(1)}px, ${metrics.originTop.toFixed(1)}px, 0) rotate(0deg) scale(1)`;
            el.style.opacity = '1';
          }
        });

        settleTimerRef.current = window.setTimeout(() => {
          isSettlingRef.current = false;
          setActiveDrag(null);
          settleTimerRef.current = null;
        }, duration + 16);
      };

      const handleMove = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;

        if (!isDragging) {
          if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
          isDragging = true;
          metrics = measureDraggedVisual(articleEl, startX, startY);
          springRef.current = {
            x: metrics.originLeft,
            y: metrics.originTop,
            rotation: 0,
            scale: 1,
            vx: 0,
            vy: 0,
          };
          document.body.style.userSelect = 'none';
          document.body.style.cursor = 'grabbing';

          // Suspende animações de proximidade em todos os outros itens da estante
          setProximitySuspended(true);

          const match = findDropTargetAtPoint(ev.clientX, ev.clientY, item);
          lastMatch = match;
          const isInsideOrg = match?.target.mode === 'inside';
          setForcedOpenElement(match?.forcedOpenEl ?? null);

          targetRef.current = {
            x: ev.clientX - metrics.grabOffsetX,
            y: ev.clientY - metrics.grabOffsetY,
            scale: computeDragTargetScale(profile, isInsideOrg),
            isOverOrganizer: isInsideOrg,
          };

          setActiveDrag({
            item,
            phase: 'dragging',
            width: metrics.width,
            height: metrics.height,
            originLeft: metrics.originLeft,
            originTop: metrics.originTop,
            grabOffsetX: metrics.grabOffsetX,
            grabOffsetY: metrics.grabOffsetY,
            dropTarget: match?.target ?? null,
          });
          scheduleSpring();
          return;
        }

        const match = findDropTargetAtPoint(ev.clientX, ev.clientY, item);
        const isInsideOrg = match?.target.mode === 'inside';
        setForcedOpenElement(match?.forcedOpenEl ?? null);

        targetRef.current = {
          x: ev.clientX - metrics.grabOffsetX,
          y: ev.clientY - metrics.grabOffsetY,
          scale: computeDragTargetScale(profile, isInsideOrg),
          isOverOrganizer: isInsideOrg,
        };
        scheduleSpring();

        const prevTarget = lastMatch?.target ?? null;
        const nextTarget = match?.target ?? null;
        if (!isSameDropTarget(prevTarget, nextTarget)) {
          lastMatch = match;
          setActiveDrag((prev) =>
            prev ? { ...prev, dropTarget: nextTarget } : null,
          );
        } else {
          lastMatch = match;
        }
      };

      const handleUp = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        finish(true, ev.clientX, ev.clientY);
      };

      const handleCancel = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        finish(false, ev.clientX, ev.clientY);
      };

      const handleKeyDown = (ev: KeyboardEvent) => {
        if (ev.key === 'Escape') {
          finish(false, startX, startY);
        }
      };

      window.addEventListener('pointermove', handleMove);
      window.addEventListener('pointerup', handleUp);
      window.addEventListener('pointercancel', handleCancel);
      window.addEventListener('keydown', handleKeyDown);
      cleanupRef.current = () => finish(false, startX, startY);
    },
    [applyTransformToGhost, stopLoops],
  );

  return {
    activeDrag,
    ghostRef,
    shadowRef,
    startPointerDrag,
    shouldSuppressClick,
  };
}
