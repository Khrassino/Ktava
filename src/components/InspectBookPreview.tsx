import React, { useEffect, useRef, useState } from 'react';
import type { InspectPreviewSpec } from '../core/inspectPreview';
import { getNotebookOuterRadius } from '../core/notebookStyle';
import {
  computeFlipDragProgress,
  computeLeafTransform,
  computeUnderLeafShadow,
  shouldCommitPageFlip,
  type FlipDirection,
} from '../core/pageFlipPhysics';
import type { InspectPagePreviewState } from '../hooks/useInspectPagePreviews';
import type {
  AnimationIntensity,
  BookAnnotationSummary,
  BookRecord,
  NotebookVariant,
} from '../types/ktava';
import { NotebookCover } from './NotebookCover';

interface InspectBookPreviewProps {
  book: BookRecord;
  variant: NotebookVariant;
  spec: InspectPreviewSpec;
  previewState: InspectPagePreviewState;
  annotationSummary?: BookAnnotationSummary;
  animationIntensity: AnimationIntensity;
  /** 0 = capa fechada; 1..maxPages = página visível após folhear */
  leafIndex: number;
  onChangeLeafIndex: (nextIndex: number) => void;
  onDragStateChange?: (isDragging: boolean) => void;
}

interface ActiveLeafDrag {
  direction: FlipDirection;
  /** Índice da folha animada no baralho (0 = capa, 1 = pág. 1, ...) */
  targetLeaf: number;
  progress: number;
}

const DRAG_THRESHOLD_PX = 6;

export const InspectBookPreview: React.FC<InspectBookPreviewProps> = ({
  book,
  variant,
  spec,
  previewState,
  annotationSummary,
  animationIntensity,
  leafIndex,
  onChangeLeafIndex,
  onDragStateChange,
}) => {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [activeDrag, setActiveDrag] = useState<ActiveLeafDrag | null>(null);
  const onDragStateChangeRef = useRef(onDragStateChange);
  onDragStateChangeRef.current = onDragStateChange;
  const cleanupDragRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      cleanupDragRef.current?.();
      cleanupDragRef.current = null;
    };
  }, []);

  const flipDurationMs =
    animationIntensity === 'desativada'
      ? 0
      : animationIntensity === 'reduzida'
        ? 260
        : 520;

  const isSheet = variant === 'folha';
  const isNotepad = variant === 'destacavel';
  const isStack = variant === 'pilha';
  const isSpiral = variant === 'espiral';
  const maxLeaf = spec.canOpen ? spec.maxPages : 0;

  // Mesma curvatura exata de borda do NotebookCover para evitar qualquer quina branca aparente
  const leafBorderRadius = getNotebookOuterRadius(variant, 'lg');

  const getLeafProgress = (i: number): number => {
    if (activeDrag && activeDrag.targetLeaf === i) {
      return activeDrag.direction === 'forward'
        ? activeDrag.progress
        : 1 - activeDrag.progress;
    }
    return i < leafIndex ? 1 : 0;
  };

  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!spec.canOpen || e.button !== 0) return;
    const stageEl = stageRef.current;
    if (!stageEl) return;

    const rect = stageEl.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    const pointerId = e.pointerId;
    const startLeaf = leafIndex;
    let isDragging = false;
    let lastProgress = 0;
    let lastDirection: FlipDirection = 'forward';
    let lastSampleTime = performance.now();
    let lastSampleProgress = 0;
    let velocity = 0;

    const endDrag = (commit: boolean, clickClientX: number, clickClientY: number) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      cleanupDragRef.current = null;

      if (!isDragging) {
        if (!commit) return;
        // Clique simples: animação automática de passar página (volta à capa após a última)
        const relX = (clickClientX - rect.left) / Math.max(1, rect.width);
        const relY = (clickClientY - rect.top) / Math.max(1, rect.height);
        const clickedBackZone =
          startLeaf > 0 && (isNotepad ? relY < 0.24 : relX < 0.24);
        if (clickedBackZone) {
          onChangeLeafIndex(Math.max(0, startLeaf - 1));
        } else if (startLeaf < maxLeaf) {
          onChangeLeafIndex(startLeaf + 1);
        } else {
          onChangeLeafIndex(0);
        }
        return;
      }

      onDragStateChangeRef.current?.(false);
      setActiveDrag(null);

      if (!commit) return;
      if (shouldCommitPageFlip(lastProgress, velocity)) {
        if (lastDirection === 'forward' && startLeaf < maxLeaf) {
          onChangeLeafIndex(startLeaf + 1);
        } else if (lastDirection === 'backward' && startLeaf > 0) {
          onChangeLeafIndex(startLeaf - 1);
        }
      }
    };

    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;

      if (!isDragging) {
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
        isDragging = true;
        onDragStateChangeRef.current?.(true);
      }

      const snap = computeFlipDragProgress(
        spec.animation,
        dx,
        dy,
        rect.width,
        rect.height,
      );

      if (snap.direction === 'forward' && startLeaf >= maxLeaf) {
        lastDirection = 'forward';
        lastProgress = snap.progress * 0.14;
        setActiveDrag({
          direction: 'forward',
          targetLeaf: Math.min(maxLeaf, startLeaf),
          progress: 0,
        });
        return;
      }
      if (snap.direction === 'backward' && startLeaf <= 0) {
        lastDirection = 'backward';
        lastProgress = snap.progress * 0.14;
        setActiveDrag({
          direction: 'backward',
          targetLeaf: 0,
          progress: 0,
        });
        return;
      }

      const now = performance.now();
      const dt = Math.max(0.016, (now - lastSampleTime) / 1000);
      velocity = (snap.progress - lastSampleProgress) / dt;
      lastSampleTime = now;
      lastSampleProgress = snap.progress;
      lastDirection = snap.direction;
      lastProgress = snap.progress;

      const targetLeaf =
        snap.direction === 'forward' ? startLeaf : Math.max(0, startLeaf - 1);

      setActiveDrag({
        direction: snap.direction,
        targetLeaf,
        progress: snap.progress,
      });
    };

    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      endDrag(true, ev.clientX, ev.clientY);
    };

    const onCancel = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      endDrag(false, ev.clientX, ev.clientY);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    cleanupDragRef.current = () => endDrag(false, startX, startY);
  };

  const pageNumbers = spec.canOpen
    ? Array.from({ length: spec.maxPages }, (_, idx) => idx + 1)
    : [];
  const totalLeaves = 1 + pageNumbers.length;

  const isTurningCover = activeDrag !== null && activeDrag.targetLeaf === 0;
  const isCoverRestingClosed = leafIndex === 0 && !isTurningCover;
  const coverProgress = getLeafProgress(0);
  const coverVisual = computeLeafTransform(spec.animation, coverProgress);

  const renderPaperDecor = () => (
    <>
      {isNotepad && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-0 right-0 left-0 z-20 flex h-6 items-center justify-center gap-1.5 border-b border-dashed"
          style={{
            backgroundColor: '#F3EFE6',
            borderColor: 'rgba(24, 24, 27, 0.22)',
          }}
        >
          {Array.from({ length: 14 }).map((_, i) => (
            <span
              key={i}
              className="h-1 w-1 rounded-full"
              style={{ backgroundColor: 'rgba(24, 24, 27, 0.22)' }}
            />
          ))}
        </div>
      )}

      {isSheet && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-4 bottom-4 left-2.5 z-20 flex flex-col justify-between"
        >
          {Array.from({ length: 9 }).map((_, i) => (
            <span
              key={i}
              className="h-2.5 w-2.5 rounded-full border"
              style={{
                backgroundColor: 'rgba(18, 18, 22, 0.78)',
                borderColor: 'rgba(24, 24, 27, 0.22)',
              }}
            />
          ))}
        </div>
      )}

      {isSpiral && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-3 bottom-3 left-1.5 z-20 flex flex-col justify-between"
        >
          {Array.from({ length: 13 }).map((_, i) => (
            <span
              key={i}
              className="h-1.5 w-3 rounded-full"
              style={{
                background: 'linear-gradient(90deg, #52525b, #d4d4d8, #71717a)',
                boxShadow: '0 1px 2px rgba(0,0,0,0.28)',
              }}
            />
          ))}
        </div>
      )}
    </>
  );

  return (
    <div className="flex w-full flex-col items-center gap-3.5">
      <div
        ref={stageRef}
        onPointerDown={handleStagePointerDown}
        onDragStart={(e) => e.preventDefault()}
        className={`relative aspect-[3/4] w-[240px] select-none touch-none sm:w-[292px] lg:w-[322px] ${
          spec.canOpen
            ? activeDrag
              ? 'cursor-grabbing'
              : 'cursor-grab'
            : 'cursor-default'
        }`}
        style={{ perspective: '950px', transformStyle: 'preserve-3d' }}
        data-testid="inspect-preview-stage"
        data-inspect-open={leafIndex > 0 ? 'true' : 'false'}
        data-inspect-leaf={leafIndex}
        data-inspect-animation={spec.animation}
        data-inspect-max-pages={spec.maxPages}
        data-inspect-dragging={activeDrag ? 'true' : 'false'}
      >
        {/* Camada sutil de folhas traseiras quando é pilha */}
        {isStack && spec.canOpen && (
          <>
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-[1px] translate-x-2 translate-y-2 border"
              style={{
                borderRadius: leafBorderRadius,
                backgroundColor: '#E5DFD3',
                borderColor: 'rgba(0,0,0,0.1)',
                zIndex: 0,
              }}
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-[1px] translate-x-1 translate-y-1 border"
              style={{
                borderRadius: leafBorderRadius,
                backgroundColor: '#EFEAE0',
                borderColor: 'rgba(0,0,0,0.1)',
                zIndex: 0,
              }}
            />
          </>
        )}

        {/* Folhas reais empilhadas (1..maxPages) — levemente recuadas enquanto a capa está fechada para eliminar quinas brancas */}
        {pageNumbers.map((pageNum) => {
          const isBeingDragged =
            activeDrag !== null && activeDrag.targetLeaf === pageNum;
          const p = getLeafProgress(pageNum);
          const leafVisual = computeLeafTransform(spec.animation, p);
          const isLastPage = pageNum === spec.maxPages;
          const pageImg =
            previewState.pages[pageNum] ?? (pageNum === 1 ? book.coverDataUrl : null);

          const prevLeafProgress = getLeafProgress(pageNum - 1);
          const underShadowOpacity =
            pageNum === leafIndex ||
            (activeDrag && activeDrag.targetLeaf === pageNum - 1)
              ? computeUnderLeafShadow(prevLeafProgress)
              : 0;

          return (
            <div
              key={pageNum}
              data-testid={`inspect-leaf-${pageNum}`}
              data-leaf-progress={p.toFixed(2)}
              aria-hidden={leafIndex !== pageNum}
              className={`absolute ${isCoverRestingClosed ? 'inset-[2px] opacity-0' : 'inset-0'}`}
              style={{
                zIndex: totalLeaves - pageNum,
                borderRadius: leafBorderRadius,
                transformOrigin: leafVisual.transformOrigin,
                transform: isLastPage ? 'translate3d(0,0,0)' : leafVisual.transform,
                opacity: isCoverRestingClosed
                  ? 0
                  : isLastPage
                    ? 1
                    : leafVisual.opacity,
                transition: isBeingDragged
                  ? 'none'
                  : `transform ${flipDurationMs}ms cubic-bezier(0.22, 1, 0.36, 1), opacity ${Math.round(flipDurationMs * 0.5)}ms ease`,
                transformStyle: 'preserve-3d',
                pointerEvents: 'none',
                willChange: 'transform, opacity',
              }}
            >
              {/* Verso físico da folha visível ao girar > 90° */}
              {!isCoverRestingClosed &&
                (spec.animation === 'book-cover' ||
                  spec.animation === 'notepad-lift') && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-[1px] border shadow-md"
                    style={{
                      zIndex: 10,
                      borderRadius: leafBorderRadius,
                      background:
                        spec.animation === 'notepad-lift'
                          ? 'linear-gradient(180deg, #E8E2D5 0%, #F4F0E7 100%)'
                          : 'linear-gradient(90deg, #E8E2D5 0%, #F4F0E7 82%, #DDD6C8 100%)',
                      borderColor: 'rgba(24,24,27,0.16)',
                      backfaceVisibility: 'hidden',
                      transform:
                        spec.animation === 'notepad-lift'
                          ? 'rotateX(180deg) translateZ(3px)'
                          : 'rotateY(180deg) translateZ(3px)',
                    }}
                  />
                )}
              <div
                className="relative h-full w-full overflow-hidden shadow-lg"
                style={{
                  borderRadius: leafBorderRadius,
                  backgroundColor: pageImg ? 'transparent' : '#FAF8F4',
                  backfaceVisibility: 'hidden',
                }}
              >
                {renderPaperDecor()}

                <div
                  data-testid={
                    leafIndex === pageNum ? 'inspect-preview-page' : undefined
                  }
                  data-page-number={pageNum}
                  className={`relative flex h-full w-full items-center justify-center ${pageImg ? 'bg-transparent' : 'bg-[#FAF8F4]'} ${isNotepad ? 'pt-6' : ''} ${isSheet ? 'pl-6' : ''} ${isSpiral ? 'pl-5' : ''}`}
                >
                  {pageImg ? (
                    <img
                      src={pageImg}
                      alt={`Página ${pageNum} de ${book.title}`}
                      draggable={false}
                      className="h-full w-full object-cover select-none"
                    />
                  ) : (
                    <div className="flex flex-col items-center justify-center gap-2 px-6 text-center text-zinc-500">
                      <span className="text-xs leading-relaxed">
                        {previewState.loading
                          ? 'Carregando prévia...'
                          : previewState.unavailable
                            ? 'Conteúdo indisponível neste dispositivo'
                            : 'Preparando página...'}
                      </span>
                    </div>
                  )}
                </div>

                {/* Contorno sutil interno por cima da imagem para evitar halo branco nas bordas arredondadas */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0"
                  style={{
                    borderRadius: leafBorderRadius,
                    boxShadow: 'inset 0 0 0 1px rgba(24, 24, 27, 0.14)',
                  }}
                />

                {!isLastPage && leafVisual.foldShadowOpacity > 0.01 && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0"
                    style={{
                      background:
                        spec.animation === 'notepad-lift'
                          ? 'linear-gradient(180deg, rgba(0,0,0,0.02) 0%, rgba(0,0,0,0.45) 100%)'
                          : 'linear-gradient(90deg, rgba(0,0,0,0.02) 0%, rgba(0,0,0,0.42) 100%)',
                      opacity: leafVisual.foldShadowOpacity,
                    }}
                  />
                )}

                {underShadowOpacity > 0.01 && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 bg-black"
                    style={{ opacity: underShadowOpacity }}
                  />
                )}
              </div>
            </div>
          );
        })}

        {/* Capa frontal (leaf 0): sem borda branca aparente e sem abertura por proximidade */}
        <div
          data-testid="inspect-leaf-0"
          data-leaf-progress={coverProgress.toFixed(2)}
          className="absolute inset-0"
          style={{
            zIndex: totalLeaves,
            transformOrigin: coverVisual.transformOrigin,
            transform: spec.canOpen ? coverVisual.transform : 'none',
            opacity: spec.canOpen ? coverVisual.opacity : 1,
            transition: isTurningCover
              ? 'none'
              : `transform ${flipDurationMs}ms cubic-bezier(0.22, 1, 0.36, 1), opacity ${Math.round(flipDurationMs * 0.72)}ms ease`,
            transformStyle: 'preserve-3d',
            pointerEvents: 'none',
            willChange: 'transform, opacity',
          }}
        >
          {/* Face interna da capa oculta enquanto fechada para nunca vazar nas pontas */}
          {spec.canOpen &&
            coverProgress > 0.02 &&
            (spec.animation === 'book-cover' ||
              spec.animation === 'notepad-lift') && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-[1px] border shadow-lg"
                style={{
                  zIndex: 10,
                  borderRadius: leafBorderRadius,
                  background:
                    spec.animation === 'notepad-lift'
                      ? 'linear-gradient(180deg, #E5DFD2 0%, #F2EDE2 100%)'
                      : 'linear-gradient(90deg, #E6E0D3 0%, #F3EFE6 80%, #D8D1C2 100%)',
                  borderColor: 'rgba(24,24,27,0.18)',
                  backfaceVisibility: 'hidden',
                  transform:
                    spec.animation === 'notepad-lift'
                      ? 'rotateX(180deg) translateZ(3px)'
                      : 'rotateY(180deg) translateZ(3px)',
                }}
              />
            )}
          <div
            className="relative h-full w-full"
            style={{ backfaceVisibility: 'hidden' }}
          >
            <NotebookCover
              book={book}
              annotationSummary={annotationSummary}
              animationIntensity="desativada"
              disableProximity
              size="lg"
            />
          </div>

          {spec.canOpen && coverVisual.foldShadowOpacity > 0.01 && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0"
              style={{
                borderRadius: leafBorderRadius,
                background:
                  spec.animation === 'notepad-lift'
                    ? 'linear-gradient(180deg, rgba(0,0,0,0.02) 0%, rgba(0,0,0,0.45) 100%)'
                    : 'linear-gradient(90deg, rgba(0,0,0,0.02) 0%, rgba(0,0,0,0.45) 100%)',
                opacity: coverVisual.foldShadowOpacity,
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
};
