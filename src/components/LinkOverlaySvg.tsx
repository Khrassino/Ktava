import React, { useLayoutEffect, useRef, useState } from 'react';
import { Trash2, X } from 'lucide-react';
import type { BandLayout } from '../core/annotations';
import {
  computeBezierCurve,
  getBlockBandRect,
  getPdfAnchorUnionBandRect,
  getRectHandlePoint,
  isRectVisibleInViewport,
  LINK_COLOR_OPTIONS,
  pickBestConnectionSides,
  type ConnectionSide,
  type PixelRect,
} from '../core/blocksAndLinks';
import type {
  LinkEndpoint,
  LinkRecord,
  PageAnnotationRecord,
} from '../types/ktava';

export interface PendingLinkDrag {
  from: LinkEndpoint;
  fromSide: ConnectionSide;
  currentClientX: number;
  currentClientY: number;
}

interface LinkOverlaySvgProps {
  stageRef: React.RefObject<HTMLDivElement | null>;
  scrollContainerRef?: React.RefObject<HTMLDivElement | null>;
  activeBookHash: string;
  links: LinkRecord[];
  pageAnnotations: Record<number, PageAnnotationRecord>;
  getBandLayoutForPage: (pageNumber: number) => BandLayout;
  layoutVersionKey: string;
  selectedLinkId: string | null;
  pendingLinkDrag: PendingLinkDrag | null;
  showDragPreview?: boolean;
  readOnly?: boolean;
  excludeLinkIds?: Set<string>;
  isEndpointVisibleInPane?: (ep: LinkEndpoint) => boolean;
  onVisibleCurveLinkIdsChange?: (linkIds: Set<string>) => void;
  accentColor: string;
  onSelectLink: (linkId: string | null) => void;
  onUpdateLink: (
    linkId: string,
    patch: Partial<Pick<LinkRecord, 'color' | 'label'>>,
  ) => void;
  onDeleteLink: (linkId: string) => void;
}

interface StageMeasurement {
  width: number;
  height: number;
  stageClientLeft: number;
  stageClientTop: number;
  viewportRel: { left: number; top: number; right: number; bottom: number } | null;
  bandOffsets: Record<number, { left: number; top: number }>;
}

function getOppositeSide(side: ConnectionSide): ConnectionSide {
  switch (side) {
    case 'top':
      return 'bottom';
    case 'bottom':
      return 'top';
    case 'left':
      return 'right';
    case 'right':
    default:
      return 'left';
  }
}

export const LinkOverlaySvg: React.FC<LinkOverlaySvgProps> = ({
  stageRef,
  scrollContainerRef,
  activeBookHash,
  links,
  pageAnnotations,
  getBandLayoutForPage,
  layoutVersionKey,
  selectedLinkId,
  pendingLinkDrag,
  showDragPreview = true,
  readOnly = false,
  excludeLinkIds,
  isEndpointVisibleInPane,
  onVisibleCurveLinkIdsChange,
  accentColor,
  onSelectLink,
  onUpdateLink,
  onDeleteLink,
}) => {
  const [measurement, setMeasurement] = useState<StageMeasurement>({
    width: 1,
    height: 1,
    stageClientLeft: 0,
    stageClientTop: 0,
    viewportRel: null,
    bandOffsets: {},
  });

  const lastCurveIdsStrRef = useRef<string>('');

  useLayoutEffect(() => {
    const stageEl = stageRef.current;
    if (!stageEl) return;

    let rafId: number | null = null;
    const measure = () => {
      rafId = null;
      const stageRect = stageEl.getBoundingClientRect();
      const scrollEl = scrollContainerRef?.current;
      const vpRect = scrollEl?.getBoundingClientRect() ?? null;
      const viewportRel = vpRect
        ? {
            left: vpRect.left - stageRect.left,
            top: vpRect.top - stageRect.top,
            right: vpRect.right - stageRect.left,
            bottom: vpRect.bottom - stageRect.top,
          }
        : null;

      const bandOffsets: Record<number, { left: number; top: number }> = {};
      const bandEls = stageEl.querySelectorAll<HTMLElement>(
        '[data-band-page]:not([data-placeholder-page])',
      );
      for (const el of bandEls) {
        const pNum = Number(el.dataset.bandPage);
        if (!Number.isFinite(pNum) || pNum <= 0) continue;
        const r = el.getBoundingClientRect();
        bandOffsets[pNum] = {
          left: r.left - stageRect.left,
          top: r.top - stageRect.top,
        };
      }
      setMeasurement({
        width: Math.max(1, stageEl.scrollWidth),
        height: Math.max(1, stageEl.scrollHeight),
        stageClientLeft: stageRect.left,
        stageClientTop: stageRect.top,
        viewportRel,
        bandOffsets,
      });
    };

    const scheduleMeasure = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(measure);
    };

    measure();
    const ro = new ResizeObserver(scheduleMeasure);
    ro.observe(stageEl);
    const scrollEl = scrollContainerRef?.current;
    scrollEl?.addEventListener('scroll', scheduleMeasure, { passive: true });
    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      ro.disconnect();
      scrollEl?.removeEventListener('scroll', scheduleMeasure);
    };
  }, [stageRef, scrollContainerRef, layoutVersionKey, links.length]);

  const resolveEndpointStageRect = (ep: LinkEndpoint): PixelRect | null => {
    if (ep.bookHash !== activeBookHash) return null;
    if (isEndpointVisibleInPane && !isEndpointVisibleInPane(ep)) return null;
    const bandOffset = measurement.bandOffsets[ep.pageNumber];
    if (!bandOffset) return null;
    const pageAnn = pageAnnotations[ep.pageNumber];
    if (!pageAnn) return null;
    const layout = getBandLayoutForPage(ep.pageNumber);

    let localRect: PixelRect | null = null;
    if (ep.itemType === 'block') {
      const blk = pageAnn.blocks.find((b) => b.id === ep.itemId);
      if (blk) {
        localRect = getBlockBandRect(blk, layout);
      }
    } else {
      const anc = pageAnn.pdfAnchors.find((a) => a.id === ep.itemId);
      if (anc) {
        localRect = getPdfAnchorUnionBandRect(anc, layout);
      }
    }
    if (!localRect) return null;

    const stageRect: PixelRect = {
      left: bandOffset.left + localRect.left,
      top: bandOffset.top + localRect.top,
      width: localRect.width,
      height: localRect.height,
    };

    if (
      measurement.viewportRel &&
      !isRectVisibleInViewport(stageRect, measurement.viewportRel, 20)
    ) {
      return null;
    }

    return stageRect;
  };

  const renderedCurves = links
    .map((link) => {
      if (excludeLinkIds?.has(link.id)) return null;
      if (
        link.from.bookHash !== activeBookHash ||
        link.to.bookHash !== activeBookHash
      ) {
        return null;
      }
      const fromRect = resolveEndpointStageRect(link.from);
      const toRect = resolveEndpointStageRect(link.to);
      if (!fromRect || !toRect) return null;
      const { fromSide, toSide } = pickBestConnectionSides(fromRect, toRect);
      const p0 = getRectHandlePoint(fromRect, fromSide);
      const p1 = getRectHandlePoint(toRect, toSide);
      const curve = computeBezierCurve(p0, fromSide, p1, toSide);
      return { link, p0, p1, curve };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  useLayoutEffect(() => {
    if (!onVisibleCurveLinkIdsChange) return;
    const ids = renderedCurves.map((c) => c.link.id).sort();
    const key = ids.join('|');
    if (key !== lastCurveIdsStrRef.current) {
      lastCurveIdsStrRef.current = key;
      onVisibleCurveLinkIdsChange(new Set(ids));
    }
  }, [renderedCurves, onVisibleCurveLinkIdsChange]);

  let dragPreview: {
    d: string;
    p0: { x: number; y: number };
    p1: { x: number; y: number };
  } | null = null;
  if (
    showDragPreview &&
    pendingLinkDrag &&
    pendingLinkDrag.from.bookHash === activeBookHash
  ) {
    const startRect = resolveEndpointStageRect(pendingLinkDrag.from);
    if (startRect) {
      const liveRect = stageRef.current?.getBoundingClientRect();
      const sLeft = liveRect?.left ?? measurement.stageClientLeft;
      const sTop = liveRect?.top ?? measurement.stageClientTop;
      const p0 = getRectHandlePoint(startRect, pendingLinkDrag.fromSide);
      const p1 = {
        x: pendingLinkDrag.currentClientX - sLeft,
        y: pendingLinkDrag.currentClientY - sTop,
      };
      const curve = computeBezierCurve(
        p0,
        pendingLinkDrag.fromSide,
        p1,
        getOppositeSide(pendingLinkDrag.fromSide),
      );
      dragPreview = { d: curve.d, p0, p1 };
    }
  }

  if (renderedCurves.length === 0 && !dragPreview) {
    return null;
  }

  const selectedCurve = renderedCurves.find(
    (item) => item.link.id === selectedLinkId,
  );

  return (
    <div
      className="pointer-events-none absolute top-0 left-0 z-30"
      style={{
        width: `${measurement.width}px`,
        height: `${measurement.height}px`,
      }}
    >
      <svg
        width={measurement.width}
        height={measurement.height}
        className="pointer-events-none absolute inset-0 overflow-visible"
      >
        {renderedCurves.map(({ link, p0, p1, curve }) => {
          const isSelected = link.id === selectedLinkId;
          const strokeColor = link.color || accentColor || '#C47F2C';
          return (
            <g key={link.id}>
              <path
                data-testid={`link-hit-${link.id}`}
                d={curve.d}
                fill="none"
                stroke="transparent"
                strokeWidth={14}
                style={{ pointerEvents: 'stroke', cursor: 'pointer' }}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  onSelectLink(link.id);
                }}
              />
              <path
                data-testid={`link-curve-${link.id}`}
                d={curve.d}
                fill="none"
                stroke={strokeColor}
                strokeWidth={isSelected ? 2.75 : 2}
                strokeLinecap="round"
                opacity={isSelected ? 1 : 0.85}
                style={{ pointerEvents: 'none' }}
              />
              <circle
                cx={p0.x}
                cy={p0.y}
                r={isSelected ? 4 : 3}
                fill={strokeColor}
                style={{ pointerEvents: 'none' }}
              />
              <circle
                cx={p1.x}
                cy={p1.y}
                r={isSelected ? 4 : 3}
                fill={strokeColor}
                style={{ pointerEvents: 'none' }}
              />
            </g>
          );
        })}

        {dragPreview && (
          <g style={{ pointerEvents: 'none' }}>
            <path
              d={dragPreview.d}
              fill="none"
              stroke={accentColor || '#C47F2C'}
              strokeWidth={2}
              strokeDasharray="6 4"
              strokeLinecap="round"
            />
            <circle
              cx={dragPreview.p0.x}
              cy={dragPreview.p0.y}
              r={4}
              fill={accentColor || '#C47F2C'}
            />
            <circle
              cx={dragPreview.p1.x}
              cy={dragPreview.p1.y}
              r={4}
              fill={accentColor || '#C47F2C'}
            />
          </g>
        )}
      </svg>

      {renderedCurves.map(({ link, curve }) => {
        if (!link.label) return null;
        const isSelected = link.id === selectedLinkId;
        const borderColor = link.color || accentColor || 'var(--kt-accent)';
        return (
          <button
            key={`lbl-${link.id}`}
            type="button"
            onPointerDown={(e) => {
              e.stopPropagation();
              onSelectLink(link.id);
            }}
            className="pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 rounded-md border px-2 py-0.5 text-[11px] font-medium shadow-sm"
            style={{
              left: `${curve.midX}px`,
              top: `${curve.midY}px`,
              backgroundColor: 'var(--kt-surface)',
              borderColor: isSelected ? borderColor : 'var(--kt-border)',
              color: 'var(--kt-text)',
            }}
          >
            {link.label}
          </button>
        );
      })}

      {selectedCurve && !readOnly && (
        <div
          role="region"
          aria-label="Editar ligação"
          onPointerDown={(e) => e.stopPropagation()}
          className="pointer-events-auto absolute z-40 w-60 -translate-x-1/2 space-y-2.5 rounded-xl border p-3 shadow-xl"
          style={{
            left: `${Math.max(130, Math.min(measurement.width - 130, selectedCurve.curve.midX))}px`,
            top: `${Math.max(12, selectedCurve.curve.midY + 14)}px`,
            backgroundColor: 'var(--kt-surface)',
            borderColor: 'var(--kt-border)',
            color: 'var(--kt-text)',
          }}
        >
          <div className="flex items-center justify-between text-xs font-semibold">
            <span>Ligação</span>
            <button
              type="button"
              onClick={() => onSelectLink(null)}
              aria-label="Fechar edição da ligação"
            >
              <X size={13} />
            </button>
          </div>

          <input
            type="text"
            aria-label="Rótulo da ligação"
            placeholder="Rótulo opcional..."
            value={selectedCurve.link.label ?? ''}
            onChange={(e) =>
              onUpdateLink(selectedCurve.link.id, { label: e.target.value })
            }
            className="w-full rounded-md border px-2.5 py-1 text-xs outline-none"
            style={{
              borderColor: 'var(--kt-border)',
              backgroundColor: 'var(--kt-surface-elevated)',
              color: 'var(--kt-text)',
            }}
          />

          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              {LINK_COLOR_OPTIONS.map((opt) => {
                const active = (selectedCurve.link.color ?? '') === opt.value;
                const swatch = opt.value || accentColor || '#C47F2C';
                return (
                  <button
                    key={opt.label}
                    type="button"
                    title={opt.label}
                    aria-label={`Cor da ligação ${opt.label}`}
                    aria-pressed={active}
                    onClick={() =>
                      onUpdateLink(selectedCurve.link.id, { color: opt.value })
                    }
                    className="h-4 w-4 rounded-full border transition-transform"
                    style={{
                      backgroundColor: swatch,
                      borderColor: active
                        ? 'var(--kt-text)'
                        : 'var(--kt-border)',
                      transform: active ? 'scale(1.18)' : undefined,
                    }}
                  />
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => onDeleteLink(selectedCurve.link.id)}
              aria-label="Remover ligação"
              title="Remover ligação"
              className="flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium text-red-400 hover:bg-red-500/10"
              style={{ borderColor: 'var(--kt-border)' }}
            >
              <Trash2 size={11} />
              <span>Remover</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
