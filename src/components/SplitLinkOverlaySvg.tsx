import React, { useLayoutEffect, useRef, useState } from 'react';
import { Trash2, X } from 'lucide-react';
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
import type { LinkEndpoint, LinkRecord } from '../types/ktava';
import type { PendingLinkDrag } from './LinkOverlaySvg';
import type { PaneStageMetrics, ReaderPaneHandle } from './ReaderPane';

interface SplitLinkOverlaySvgProps {
  splitStageRef: React.RefObject<HTMLDivElement | null>;
  leftPaneRef: React.RefObject<ReaderPaneHandle | null>;
  rightPaneRef: React.RefObject<ReaderPaneHandle | null>;
  links: LinkRecord[];
  overlayTick: number;
  selectedLinkId: string | null;
  pendingLinkDrag: PendingLinkDrag | null;
  accentColor: string;
  onVisibleCurveLinkIdsChange: (visibleLinkIds: Set<string>) => void;
  onSelectLink: (linkId: string | null) => void;
  onUpdateLink: (
    linkId: string,
    patch: Partial<Pick<LinkRecord, 'color' | 'label'>>,
  ) => void;
  onDeleteLink: (linkId: string) => void;
}

interface RenderedSplitCurve {
  link: LinkRecord;
  p0: { x: number; y: number };
  p1: { x: number; y: number };
  curve: ReturnType<typeof computeBezierCurve>;
}

interface SplitMeasurementState {
  width: number;
  height: number;
  curves: RenderedSplitCurve[];
  dragPreview: {
    d: string;
    p0: { x: number; y: number };
    p1: { x: number; y: number };
  } | null;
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

function resolveEndpointInPane(
  ep: LinkEndpoint,
  metrics: PaneStageMetrics | undefined,
  bandOffsets: Record<number, { left: number; top: number }>,
  splitOrigin: { left: number; top: number },
): { stageRect: PixelRect; visible: boolean } | null {
  if (!metrics || ep.bookHash !== metrics.bookHash) {
    return null;
  }
  if (!metrics.isEndpointRendered(ep)) {
    return null;
  }
  const offset = bandOffsets[ep.pageNumber];
  if (!offset) return null;
  const pageAnn = metrics.pageAnnotations[ep.pageNumber];
  if (!pageAnn) return null;

  const layout = metrics.getBandLayoutForPage(ep.pageNumber);
  let localRect: PixelRect | null = null;
  if (ep.itemType === 'block') {
    const blk = pageAnn.blocks.find((b) => b.id === ep.itemId);
    if (blk) localRect = getBlockBandRect(blk, layout);
  } else {
    const anc = pageAnn.pdfAnchors.find((a) => a.id === ep.itemId);
    if (anc) localRect = getPdfAnchorUnionBandRect(anc, layout);
  }
  if (!localRect) return null;

  const stageRect: PixelRect = {
    left: offset.left + localRect.left,
    top: offset.top + localRect.top,
    width: localRect.width,
    height: localRect.height,
  };

  let visible = true;
  if (metrics.scrollViewportRect) {
    const vpRel = {
      left: metrics.scrollViewportRect.left - splitOrigin.left,
      top: metrics.scrollViewportRect.top - splitOrigin.top,
      right: metrics.scrollViewportRect.right - splitOrigin.left,
      bottom: metrics.scrollViewportRect.bottom - splitOrigin.top,
    };
    visible = isRectVisibleInViewport(stageRect, vpRel, 20);
  }

  return { stageRect, visible };
}

export const SplitLinkOverlaySvg: React.FC<SplitLinkOverlaySvgProps> = ({
  splitStageRef,
  leftPaneRef,
  rightPaneRef,
  links,
  overlayTick,
  selectedLinkId,
  pendingLinkDrag,
  accentColor,
  onVisibleCurveLinkIdsChange,
  onSelectLink,
  onUpdateLink,
  onDeleteLink,
}) => {
  const [measurement, setMeasurement] = useState<SplitMeasurementState>({
    width: 1,
    height: 1,
    curves: [],
    dragPreview: null,
  });

  const lastCurveKeyStrRef = useRef<string>('');

  useLayoutEffect(() => {
    const stageEl = splitStageRef.current;
    if (!stageEl) return;

    let rafId: number | null = null;
    const computeAndSync = () => {
      rafId = null;
      const splitRect = stageEl.getBoundingClientRect();
      const splitOrigin = { left: splitRect.left, top: splitRect.top };

      const collectBandOffsets = (slot: 'left' | 'right') => {
        const offsets: Record<number, { left: number; top: number }> = {};
        const paneEl = stageEl.querySelector<HTMLElement>(
          `[data-pane-slot="${slot}"]`,
        );
        if (!paneEl) return offsets;
        const bands = paneEl.querySelectorAll<HTMLElement>(
          '[data-band-page]:not([data-placeholder-page])',
        );
        for (const el of bands) {
          const pNum = Number(el.dataset.bandPage);
          if (!Number.isFinite(pNum) || pNum <= 0) continue;
          const r = el.getBoundingClientRect();
          offsets[pNum] = {
            left: r.left - splitRect.left,
            top: r.top - splitRect.top,
          };
        }
        return offsets;
      };

      const metricsLeft = leftPaneRef.current?.getStageMetrics();
      const metricsRight = rightPaneRef.current?.getStageMetrics();
      const offsetsLeft = collectBandOffsets('left');
      const offsetsRight = collectBandOffsets('right');

      const visibleCurveIds = new Set<string>();
      const curves: RenderedSplitCurve[] = [];

      for (const link of links) {
        const fromLeft = resolveEndpointInPane(
          link.from,
          metricsLeft,
          offsetsLeft,
          splitOrigin,
        );
        const toRight = resolveEndpointInPane(
          link.to,
          metricsRight,
          offsetsRight,
          splitOrigin,
        );

        const fromRight = resolveEndpointInPane(
          link.from,
          metricsRight,
          offsetsRight,
          splitOrigin,
        );
        const toLeft = resolveEndpointInPane(
          link.to,
          metricsLeft,
          offsetsLeft,
          splitOrigin,
        );

        let pair: {
          a: { stageRect: PixelRect; visible: boolean };
          b: { stageRect: PixelRect; visible: boolean };
        } | null = null;

        if (fromLeft?.visible && toRight?.visible) {
          pair = { a: fromLeft, b: toRight };
        } else if (fromRight?.visible && toLeft?.visible) {
          pair = { a: fromRight, b: toLeft };
        }

        if (!pair) continue;

        visibleCurveIds.add(link.id);
        const { fromSide, toSide } = pickBestConnectionSides(
          pair.a.stageRect,
          pair.b.stageRect,
        );
        const p0 = getRectHandlePoint(pair.a.stageRect, fromSide);
        const p1 = getRectHandlePoint(pair.b.stageRect, toSide);
        const curve = computeBezierCurve(p0, fromSide, p1, toSide);
        curves.push({ link, p0, p1, curve });
      }

      let dragPreview: SplitMeasurementState['dragPreview'] = null;
      if (pendingLinkDrag) {
        const startRes =
          (metricsLeft?.paneRole === 'study'
            ? resolveEndpointInPane(
                pendingLinkDrag.from,
                metricsLeft,
                offsetsLeft,
                splitOrigin,
              )
            : resolveEndpointInPane(
                pendingLinkDrag.from,
                metricsRight,
                offsetsRight,
                splitOrigin,
              )) ??
          resolveEndpointInPane(
            pendingLinkDrag.from,
            metricsLeft,
            offsetsLeft,
            splitOrigin,
          ) ??
          resolveEndpointInPane(
            pendingLinkDrag.from,
            metricsRight,
            offsetsRight,
            splitOrigin,
          );
        if (startRes) {
          const p0 = getRectHandlePoint(
            startRes.stageRect,
            pendingLinkDrag.fromSide,
          );
          const p1 = {
            x: pendingLinkDrag.currentClientX - splitRect.left,
            y: pendingLinkDrag.currentClientY - splitRect.top,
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

      const sortedKeyStr = Array.from(visibleCurveIds).sort().join('|');
      if (sortedKeyStr !== lastCurveKeyStrRef.current) {
        lastCurveKeyStrRef.current = sortedKeyStr;
        onVisibleCurveLinkIdsChange(visibleCurveIds);
      }

      setMeasurement({
        width: Math.max(1, splitRect.width),
        height: Math.max(1, splitRect.height),
        curves,
        dragPreview,
      });
    };

    const scheduleSync = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(computeAndSync);
    };

    computeAndSync();
    const ro = new ResizeObserver(scheduleSync);
    ro.observe(stageEl);
    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      ro.disconnect();
    };
  }, [
    splitStageRef,
    leftPaneRef,
    rightPaneRef,
    links,
    overlayTick,
    pendingLinkDrag,
    onVisibleCurveLinkIdsChange,
  ]);

  if (measurement.curves.length === 0 && !measurement.dragPreview) {
    return null;
  }

  const selectedCurve = measurement.curves.find(
    (item) => item.link.id === selectedLinkId,
  );

  return (
    <div
      data-testid="split-link-overlay"
      className="pointer-events-none absolute inset-0 z-30 overflow-hidden"
    >
      <svg
        width={measurement.width}
        height={measurement.height}
        className="pointer-events-none absolute inset-0 overflow-visible"
      >
        {measurement.curves.map(({ link, p0, p1, curve }) => {
          const isSelected = link.id === selectedLinkId;
          const strokeColor = link.color || accentColor || '#C47F2C';
          return (
            <g key={link.id}>
              <path
                data-testid={`link-hit-${link.id}`}
                d={curve.d}
                fill="none"
                stroke="transparent"
                strokeWidth={16}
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
                strokeWidth={isSelected ? 3 : 2.25}
                strokeLinecap="round"
                opacity={isSelected ? 1 : 0.9}
                style={{ pointerEvents: 'none' }}
              />
              <circle
                cx={p0.x}
                cy={p0.y}
                r={isSelected ? 4.5 : 3.5}
                fill={strokeColor}
                style={{ pointerEvents: 'none' }}
              />
              <circle
                cx={p1.x}
                cy={p1.y}
                r={isSelected ? 4.5 : 3.5}
                fill={strokeColor}
                style={{ pointerEvents: 'none' }}
              />
            </g>
          );
        })}

        {measurement.dragPreview && (
          <g style={{ pointerEvents: 'none' }}>
            <path
              data-testid="split-link-drag-preview"
              d={measurement.dragPreview.d}
              fill="none"
              stroke={accentColor || '#C47F2C'}
              strokeWidth={2.25}
              strokeDasharray="6 4"
              strokeLinecap="round"
            />
            <circle
              cx={measurement.dragPreview.p0.x}
              cy={measurement.dragPreview.p0.y}
              r={4}
              fill={accentColor || '#C47F2C'}
            />
            <circle
              cx={measurement.dragPreview.p1.x}
              cy={measurement.dragPreview.p1.y}
              r={4}
              fill={accentColor || '#C47F2C'}
            />
          </g>
        )}
      </svg>

      {measurement.curves.map(({ link, curve }) => {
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

      {selectedCurve && (
        <div
          role="region"
          aria-label="Editar ligação"
          onPointerDown={(e) => e.stopPropagation()}
          className="pointer-events-auto absolute z-40 w-60 -translate-x-1/2 space-y-2.5 rounded-xl border p-3 shadow-xl"
          style={{
            left: `${Math.max(130, Math.min(measurement.width - 130, selectedCurve.curve.midX))}px`,
            top: `${Math.max(40, Math.min(measurement.height - 130, selectedCurve.curve.midY + 14))}px`,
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
