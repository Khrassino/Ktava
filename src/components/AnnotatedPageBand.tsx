import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  bandToZonePoint,
  computeFreehandPolygon,
  detectZoneFromBandX,
  eraseStrokeByArea,
  findStrokesInLasso,
  getStrokeBandBounds,
  hitTestStroke,
  resolveCursorColors,
  resolveStrokeDisplayColor,
  transformStrokeInBand,
  zonePointToBand,
  type BandLayout,
} from '../core/annotations';
import {
  getMarginPatternStyle,
  getMarginSurfacePalette,
  getPageSurfaceBackground,
} from '../core/themes';
import type { PdfDocument } from '../pdf/pdfEngine';
import type {
  AppTheme,
  DrawingTool,
  MarginPattern,
  NormalizedPoint,
  PageAnnotationRecord,
  PageAppearanceConfig,
  PenAndMarginSettings,
  StrokeRecord,
} from '../types/ktava';
import { DrawingCursorSvg } from './DrawingCursorSvg';
import { PdfPageCanvas } from './PdfPageCanvas';

interface AnnotatedPageBandProps {
  pdf: PdfDocument;
  pageNumber: number;
  pageWidthPx: number;
  pageHeightPx: number;
  leftMarginWidthPx: number;
  rightMarginWidthPx: number;
  scale: number;
  rotation: 0 | 90 | 180 | 270;
  appearance: PageAppearanceConfig;
  effectiveTheme: AppTheme;
  accentColor: string;
  shouldRender: boolean;
  annotationMode: boolean;
  isUiOverlayOpen: boolean;
  marginPattern: MarginPattern;
  marginBackgroundColor: string;
  pageAnnotation: PageAnnotationRecord;
  activeTool: DrawingTool;
  penSettings: PenAndMarginSettings;
  selectedStrokeIds: string[];
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
  onCommitStrokesChange: (
    pageNumber: number,
    nextStrokes: StrokeRecord[],
  ) => void;
  onSelectStrokes: (pageNumber: number, ids: string[]) => void;
  onOpenRadialMenu: (pos: { x: number; y: number }) => void;
  onPenDetected: () => void;
  lastPenTimestampRef: React.MutableRefObject<number>;
  isPinchZoomingRef: React.MutableRefObject<boolean>;
}

function makeStrokeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `st-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function drawStrokeOnContext(
  ctx: CanvasRenderingContext2D,
  stroke: StrokeRecord,
  layout: BandLayout,
  penSettings: PenAndMarginSettings,
  appearance: PageAppearanceConfig,
  resolvedMarginBgHex: string,
) {
  if (stroke.points.length === 0) return;
  const color = resolveStrokeDisplayColor(
    stroke.color,
    appearance.mode,
    stroke.zone,
    resolvedMarginBgHex,
  );
  const isHighlighter = stroke.tool === 'highlighter';

  ctx.save();
  if (isHighlighter) {
    ctx.globalAlpha = 0.34;
    ctx.globalCompositeOperation =
      appearance.mode === 'escura' || appearance.mode === 'noite'
        ? 'screen'
        : 'multiply';
  }

  if (stroke.tool === 'line' && stroke.points.length >= 2) {
    const p0 = zonePointToBand(
      stroke.zone,
      stroke.points[0].x,
      stroke.points[0].y,
      layout,
    );
    const p1 = zonePointToBand(
      stroke.zone,
      stroke.points[stroke.points.length - 1].x,
      stroke.points[stroke.points.length - 1].y,
      layout,
    );
    ctx.strokeStyle = color;
    ctx.lineWidth = stroke.baseWidth * layout.scale;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p1.x, p1.y);
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (stroke.tool === 'rect' && stroke.points.length >= 2) {
    const p0 = zonePointToBand(
      stroke.zone,
      stroke.points[0].x,
      stroke.points[0].y,
      layout,
    );
    const p1 = zonePointToBand(
      stroke.zone,
      stroke.points[stroke.points.length - 1].x,
      stroke.points[stroke.points.length - 1].y,
      layout,
    );
    ctx.strokeStyle = color;
    ctx.lineWidth = stroke.baseWidth * layout.scale;
    ctx.lineJoin = 'round';
    ctx.strokeRect(
      Math.min(p0.x, p1.x),
      Math.min(p0.y, p1.y),
      Math.abs(p1.x - p0.x),
      Math.abs(p1.y - p0.y),
    );
    ctx.restore();
    return;
  }

  if (stroke.tool === 'ellipse' && stroke.points.length >= 2) {
    const p0 = zonePointToBand(
      stroke.zone,
      stroke.points[0].x,
      stroke.points[0].y,
      layout,
    );
    const p1 = zonePointToBand(
      stroke.zone,
      stroke.points[stroke.points.length - 1].x,
      stroke.points[stroke.points.length - 1].y,
      layout,
    );
    const cx = (p0.x + p1.x) / 2;
    const cy = (p0.y + p1.y) / 2;
    const rx = Math.max(1, Math.abs(p1.x - p0.x) / 2);
    const ry = Math.max(1, Math.abs(p1.y - p0.y) / 2);
    ctx.strokeStyle = color;
    ctx.lineWidth = stroke.baseWidth * layout.scale;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    return;
  }

  const poly = computeFreehandPolygon(stroke, layout, {
    smoothing: penSettings.smoothing,
    pressureCurve: penSettings.pressureCurve,
    useTilt: penSettings.useTilt,
  });
  if (poly.length < 2) {
    ctx.restore();
    return;
  }

  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(poly[0][0], poly[0][1]);
  for (let i = 1; i < poly.length; i++) {
    ctx.lineTo(poly[i][0], poly[i][1]);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

export const AnnotatedPageBand: React.FC<AnnotatedPageBandProps> = ({
  pdf,
  pageNumber,
  pageWidthPx,
  pageHeightPx,
  leftMarginWidthPx,
  rightMarginWidthPx,
  scale,
  rotation,
  appearance,
  effectiveTheme,
  accentColor,
  shouldRender,
  annotationMode,
  isUiOverlayOpen,
  marginPattern,
  marginBackgroundColor,
  pageAnnotation,
  activeTool,
  penSettings,
  selectedStrokeIds,
  scrollContainerRef,
  onCommitStrokesChange,
  onSelectStrokes,
  onOpenRadialMenu,
  onPenDetected,
  lastPenTimestampRef,
  isPinchZoomingRef,
}) => {
  const staticCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const liveCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const cursorRef = useRef<HTMLDivElement | null>(null);
  const cursorHaloGroupRef = useRef<SVGGElement | null>(null);
  const cursorFgGroupRef = useRef<SVGGElement | null>(null);
  const latestStrokesRef = useRef<StrokeRecord[]>(pageAnnotation.strokes);
  latestStrokesRef.current = pageAnnotation.strokes;

  const marginPalette = useMemo(
    () =>
      getMarginSurfacePalette(
        appearance.mode,
        marginBackgroundColor,
        effectiveTheme,
      ),
    [appearance.mode, marginBackgroundColor, effectiveTheme],
  );
  const marginStyle = useMemo(
    () =>
      getMarginPatternStyle(
        marginPattern,
        appearance.mode,
        scale,
        marginBackgroundColor,
        effectiveTheme,
      ),
    [marginPattern, appearance.mode, scale, marginBackgroundColor, effectiveTheme],
  );
  const pageSurfaceBg = useMemo(
    () => getPageSurfaceBackground(appearance.mode),
    [appearance.mode],
  );
  const pageCursorColors = useMemo(
    () => resolveCursorColors(penSettings.cursor, pageSurfaceBg, accentColor),
    [penSettings.cursor, pageSurfaceBg, accentColor],
  );
  const marginCursorColors = useMemo(
    () => resolveCursorColors(penSettings.cursor, marginPalette.bg, accentColor),
    [penSettings.cursor, marginPalette.bg, accentColor],
  );

  const layout: BandLayout = useMemo(
    () => ({
      leftMarginWidthPx: annotationMode ? leftMarginWidthPx : 0,
      pageWidthPx,
      rightMarginWidthPx: annotationMode ? rightMarginWidthPx : 0,
      pageHeightPx,
      scale,
      rotation,
    }),
    [
      annotationMode,
      leftMarginWidthPx,
      pageWidthPx,
      rightMarginWidthPx,
      pageHeightPx,
      scale,
      rotation,
    ],
  );

  const totalBandWidth =
    layout.leftMarginWidthPx + layout.pageWidthPx + layout.rightMarginWidthPx;

  const selectionBounds = useMemo(() => {
    if (selectedStrokeIds.length === 0) return null;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const st of pageAnnotation.strokes) {
      if (!selectedStrokeIds.includes(st.id)) continue;
      const b = getStrokeBandBounds(st, layout);
      if (!b) continue;
      minX = Math.min(minX, b.minX);
      minY = Math.min(minY, b.minY);
      maxX = Math.max(maxX, b.maxX);
      maxY = Math.max(maxY, b.maxY);
    }
    if (!Number.isFinite(minX)) return null;
    return { minX, minY, maxX, maxY };
  }, [pageAnnotation.strokes, selectedStrokeIds, layout]);

  // Redesenha traços salvos quando estiverem na janela visível e libera fora dela
  useEffect(() => {
    const canvas = staticCanvasRef.current;
    if (!canvas) return;
    if (!shouldRender || !annotationMode) {
      canvas.width = 0;
      canvas.height = 0;
      return;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.floor(totalBandWidth));
    const h = Math.max(1, Math.floor(pageHeightPx));
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    for (const stroke of pageAnnotation.strokes) {
      drawStrokeOnContext(
        ctx,
        stroke,
        layout,
        penSettings,
        appearance,
        marginPalette.bg,
      );
    }

    if (selectionBounds) {
      ctx.save();
      ctx.strokeStyle = getComputedStyle(document.documentElement)
        .getPropertyValue('--kt-accent')
        .trim() || '#C47F2C';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 4]);
      const bw = selectionBounds.maxX - selectionBounds.minX;
      const bh = selectionBounds.maxY - selectionBounds.minY;
      ctx.strokeRect(selectionBounds.minX, selectionBounds.minY, bw, bh);
      ctx.setLineDash([]);
      // Alças de redimensionamento nos 4 cantos
      const handles = [
        [selectionBounds.minX, selectionBounds.minY],
        [selectionBounds.maxX, selectionBounds.minY],
        [selectionBounds.maxX, selectionBounds.maxY],
        [selectionBounds.minX, selectionBounds.maxY],
      ];
      ctx.fillStyle = ctx.strokeStyle;
      for (const [hx, hy] of handles) {
        ctx.fillRect(hx - 4, hy - 4, 8, 8);
      }
      ctx.restore();
    }
  }, [
    shouldRender,
    annotationMode,
    totalBandWidth,
    pageHeightPx,
    pageAnnotation.strokes,
    layout,
    penSettings.smoothing,
    penSettings.pressureCurve,
    penSettings.useTilt,
    appearance.mode,
    marginPalette.bg,
    selectionBounds,
  ]);

  // Limpa liveCanvas quando sair da janela
  useEffect(() => {
    const live = liveCanvasRef.current;
    if (!live) return;
    if (!shouldRender || !annotationMode) {
      live.width = 0;
      live.height = 0;
      return;
    }
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.floor(totalBandWidth));
    const h = Math.max(1, Math.floor(pageHeightPx));
    live.width = Math.floor(w * dpr);
    live.height = Math.floor(h * dpr);
    live.style.width = `${w}px`;
    live.style.height = `${h}px`;
  }, [shouldRender, annotationMode, totalBandWidth, pageHeightPx]);

  // Estado mutável de interação ao vivo (zero re-render React durante traço a 240Hz)
  const interactionRef = useRef<{
    mode:
      | 'none'
      | 'draw'
      | 'erase-stroke'
      | 'erase-area'
      | 'lasso'
      | 'move-selection'
      | 'resize-selection'
      | 'pan';
    activeStroke: StrokeRecord | null;
    workingStrokes: StrokeRecord[] | null;
    lassoPoints: Array<{ x: number; y: number }>;
    startBand: { x: number; y: number };
    lastBand: { x: number; y: number };
    lastClient: { x: number; y: number };
    resizeAnchor: { x: number; y: number };
    initialBounds: { minX: number; minY: number; maxX: number; maxY: number } | null;
    didMutate: boolean;
    activePointerType: string | null;
    activePointerId: number | null;
  }>({
    mode: 'none',
    activeStroke: null,
    workingStrokes: null,
    lassoPoints: [],
    startBand: { x: 0, y: 0 },
    lastBand: { x: 0, y: 0 },
    lastClient: { x: 0, y: 0 },
    resizeAnchor: { x: 0, y: 0 },
    initialBounds: null,
    didMutate: false,
    activePointerType: null,
    activePointerId: null,
  });

  const renderLiveOverlay = useCallback(() => {
    const live = liveCanvasRef.current;
    if (!live) return;
    const ctx = live.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.floor(totalBandWidth));
    const h = Math.max(1, Math.floor(pageHeightPx));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const state = interactionRef.current;
    if (state.mode === 'draw' && state.activeStroke) {
      drawStrokeOnContext(
        ctx,
        state.activeStroke,
        layout,
        penSettings,
        appearance,
        marginPalette.bg,
      );
    } else if (state.mode === 'lasso' && state.lassoPoints.length > 1) {
      ctx.save();
      ctx.strokeStyle =
        getComputedStyle(document.documentElement)
          .getPropertyValue('--kt-accent')
          .trim() || '#C47F2C';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(state.lassoPoints[0].x, state.lassoPoints[0].y);
      for (let i = 1; i < state.lassoPoints.length; i++) {
        ctx.lineTo(state.lassoPoints[i].x, state.lassoPoints[i].y);
      }
      ctx.stroke();
      ctx.restore();
    } else if (
      (state.mode === 'move-selection' || state.mode === 'resize-selection') &&
      state.workingStrokes
    ) {
      for (const st of state.workingStrokes) {
        if (selectedStrokeIds.includes(st.id)) {
          drawStrokeOnContext(
            ctx,
            st,
            layout,
            penSettings,
            appearance,
            marginPalette.bg,
          );
        }
      }
    }
  }, [
    totalBandWidth,
    pageHeightPx,
    layout,
    penSettings,
    appearance,
    marginPalette.bg,
    selectedStrokeIds,
  ]);

  const toBandCoords = (e: PointerEvent | React.PointerEvent<HTMLCanvasElement>) => {
    const rect = liveCanvasRef.current!.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  };

  const updatePrecisionCursor = (
    bandX: number,
    bandY: number,
    visible: boolean,
  ) => {
    const el = cursorRef.current;
    if (!el) return;
    if (!visible || activeTool === 'pan' || isUiOverlayOpen) {
      el.style.opacity = '0';
      return;
    }
    const zone = detectZoneFromBandX(bandX, layout);
    const colors = zone === 'page' ? pageCursorColors : marginCursorColors;
    if (cursorHaloGroupRef.current) {
      cursorHaloGroupRef.current.style.color = colors.halo;
    }
    if (cursorFgGroupRef.current) {
      cursorFgGroupRef.current.style.color = colors.fg;
    }
    el.style.opacity = '1';
    el.style.transform = `translate3d(${bandX}px, ${bandY}px, 0)`;
  };

  const activePreset = penSettings.penPresets[penSettings.activePresetIndex];

  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const onPinchStart = () => {
      const state = interactionRef.current;
      if (state.activePointerType !== 'touch') return;
      if (
        state.activePointerId !== null &&
        liveCanvasRef.current?.hasPointerCapture?.(state.activePointerId)
      ) {
        try {
          liveCanvasRef.current.releasePointerCapture(state.activePointerId);
        } catch {
          // Ignora se captura já foi liberada
        }
      }
      state.mode = 'none';
      state.activeStroke = null;
      state.workingStrokes = null;
      state.lassoPoints = [];
      state.didMutate = false;
      state.activePointerType = null;
      state.activePointerId = null;
      if (cursorRef.current) {
        cursorRef.current.style.opacity = '0';
      }
      renderLiveOverlay();
    };
    container.addEventListener('ktava-pinch-start', onPinchStart);
    return () => container.removeEventListener('ktava-pinch-start', onPinchStart);
  }, [scrollContainerRef, renderLiveOverlay]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!annotationMode) return;
    if (e.pointerType === 'touch' && isPinchZoomingRef.current) {
      return;
    }
    if (e.pointerType === 'pen') {
      lastPenTimestampRef.current = Date.now();
      onPenDetected();
    } else if (
      penSettings.palmRejection &&
      e.pointerType === 'touch' &&
      Date.now() - lastPenTimestampRef.current < 2000
    ) {
      // Rejeição de palma: ignora toque acidental enquanto a caneta está em uso
      return;
    }

    const isSecondaryButton = e.button === 2 || (e.buttons & 32) !== 0;
    if (isSecondaryButton) {
      e.preventDefault();
      if (penSettings.barrelAction === 'radial') {
        onOpenRadialMenu({ x: e.clientX, y: e.clientY });
        return;
      }
    }

    const effectiveTool: DrawingTool =
      e.button === 1
        ? 'pan'
        : isSecondaryButton && penSettings.barrelAction === 'eraser'
          ? 'eraser-stroke'
          : isSecondaryButton && penSettings.barrelAction === 'pan'
            ? 'pan'
            : activeTool;

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignora em eventos sintéticos ou drivers sem captura ativa
    }
    const pos = toBandCoords(e);
    const state = interactionRef.current;
    state.startBand = pos;
    state.lastBand = pos;
    state.lastClient = { x: e.clientX, y: e.clientY };
    state.didMutate = false;
    state.activePointerType = e.pointerType;
    state.activePointerId = e.pointerId;

    if (effectiveTool === 'pan') {
      state.mode = 'pan';
      return;
    }

    if (effectiveTool === 'eraser-stroke') {
      state.mode = 'erase-stroke';
      state.workingStrokes = [...latestStrokesRef.current];
      const next = state.workingStrokes.filter(
        (st) => !hitTestStroke(pos.x, pos.y, st, layout, penSettings.eraserRadius),
      );
      if (next.length !== state.workingStrokes.length) {
        state.workingStrokes = next;
        latestStrokesRef.current = next;
        state.didMutate = true;
        onCommitStrokesChange(pageNumber, next);
      }
      return;
    }

    if (effectiveTool === 'eraser-area') {
      state.mode = 'erase-area';
      state.workingStrokes = [...latestStrokesRef.current];
      const next = state.workingStrokes.flatMap((st) =>
        eraseStrokeByArea(
          st,
          pos.x,
          pos.y,
          layout,
          penSettings.eraserRadius,
          makeStrokeId,
        ),
      );
      if (
        next.length !== state.workingStrokes.length ||
        next.some((s, i) => s !== state.workingStrokes![i])
      ) {
        state.workingStrokes = next;
        latestStrokesRef.current = next;
        state.didMutate = true;
        onCommitStrokesChange(pageNumber, next);
      }
      return;
    }

    if (effectiveTool === 'lasso') {
      if (selectionBounds) {
        // Verifica se clicou em uma alça de canto para redimensionar
        const corners = [
          {
            hx: selectionBounds.minX,
            hy: selectionBounds.minY,
            ax: selectionBounds.maxX,
            ay: selectionBounds.maxY,
          },
          {
            hx: selectionBounds.maxX,
            hy: selectionBounds.minY,
            ax: selectionBounds.minX,
            ay: selectionBounds.maxY,
          },
          {
            hx: selectionBounds.maxX,
            hy: selectionBounds.maxY,
            ax: selectionBounds.minX,
            ay: selectionBounds.minY,
          },
          {
            hx: selectionBounds.minX,
            hy: selectionBounds.maxY,
            ax: selectionBounds.maxX,
            ay: selectionBounds.minY,
          },
        ];
        const cornerHit = corners.find(
          (c) => Math.hypot(pos.x - c.hx, pos.y - c.hy) <= 12,
        );
        if (cornerHit) {
          state.mode = 'resize-selection';
          state.resizeAnchor = { x: cornerHit.ax, y: cornerHit.ay };
          state.initialBounds = { ...selectionBounds };
          state.workingStrokes = [...pageAnnotation.strokes];
          return;
        }
        if (
          pos.x >= selectionBounds.minX &&
          pos.x <= selectionBounds.maxX &&
          pos.y >= selectionBounds.minY &&
          pos.y <= selectionBounds.maxY
        ) {
          state.mode = 'move-selection';
          state.workingStrokes = [...pageAnnotation.strokes];
          return;
        }
      }

      onSelectStrokes(pageNumber, []);
      state.mode = 'lasso';
      state.lassoPoints = [pos];
      renderLiveOverlay();
      return;
    }

    // Criação de traço / marca-texto / forma
    if (selectedStrokeIds.length > 0) {
      onSelectStrokes(pageNumber, []);
    }
    const zone = detectZoneFromBandX(pos.x, layout);
    const zp = bandToZonePoint(pos.x, pos.y, zone, layout);
    const pt: NormalizedPoint = {
      x: zp.x,
      y: zp.y,
      pressure: e.pointerType === 'pen' ? e.pressure : 0.5,
      tiltX: e.tiltX,
      tiltY: e.tiltY,
    };

    const toolKind =
      effectiveTool === 'highlighter'
        ? 'highlighter'
        : effectiveTool === 'line'
          ? 'line'
          : effectiveTool === 'rect'
            ? 'rect'
            : effectiveTool === 'ellipse'
              ? 'ellipse'
              : 'pen';

    state.mode = 'draw';
    state.activeStroke = {
      id: makeStrokeId(),
      zone,
      tool: toolKind,
      color:
        toolKind === 'highlighter'
          ? penSettings.highlighterColor
          : activePreset.color,
      baseWidth:
        toolKind === 'highlighter'
          ? penSettings.highlighterWidth
          : activePreset.width,
      points: [pt],
      createdAt: Date.now(),
    };
    renderLiveOverlay();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!annotationMode) return;
    if (e.pointerType === 'touch' && isPinchZoomingRef.current) {
      updatePrecisionCursor(0, 0, false);
      return;
    }
    if (e.pointerType === 'pen') {
      lastPenTimestampRef.current = Date.now();
    }

    const pos = toBandCoords(e);
    updatePrecisionCursor(pos.x, pos.y, true);

    const state = interactionRef.current;
    if (state.mode === 'none') return;
    if (state.activePointerId !== null && e.pointerId !== state.activePointerId) {
      return;
    }

    if (state.mode === 'pan') {
      const container = scrollContainerRef.current;
      if (container) {
        const dx = e.clientX - state.lastClient.x;
        const dy = e.clientY - state.lastClient.y;
        container.scrollLeft -= dx;
        container.scrollTop -= dy;
      }
      state.lastClient = { x: e.clientX, y: e.clientY };
      return;
    }

    if (state.mode === 'erase-stroke' && state.workingStrokes) {
      const next = state.workingStrokes.filter(
        (st) => !hitTestStroke(pos.x, pos.y, st, layout, penSettings.eraserRadius),
      );
      if (next.length !== state.workingStrokes.length) {
        state.workingStrokes = next;
        state.didMutate = true;
        onCommitStrokesChange(pageNumber, next);
      }
      return;
    }

    if (state.mode === 'erase-area' && state.workingStrokes) {
      const next = state.workingStrokes.flatMap((st) =>
        eraseStrokeByArea(
          st,
          pos.x,
          pos.y,
          layout,
          penSettings.eraserRadius,
          makeStrokeId,
        ),
      );
      if (
        next.length !== state.workingStrokes.length ||
        next.some((s, i) => s !== state.workingStrokes![i])
      ) {
        state.workingStrokes = next;
        state.didMutate = true;
        onCommitStrokesChange(pageNumber, next);
      }
      return;
    }

    if (state.mode === 'lasso') {
      state.lassoPoints.push(pos);
      renderLiveOverlay();
      return;
    }

    if (state.mode === 'move-selection') {
      const dx = pos.x - state.startBand.x;
      const dy = pos.y - state.startBand.y;
      state.workingStrokes = pageAnnotation.strokes.map((st) =>
        selectedStrokeIds.includes(st.id)
          ? transformStrokeInBand(st, layout, (bx, by) => ({
              x: bx + dx,
              y: by + dy,
            }))
          : st,
      );
      state.didMutate = true;
      renderLiveOverlay();
      return;
    }

    if (state.mode === 'resize-selection' && state.initialBounds) {
      const { anchor, origW, origH } = {
        anchor: state.resizeAnchor,
        origW: Math.max(10, state.initialBounds.maxX - state.initialBounds.minX),
        origH: Math.max(10, state.initialBounds.maxY - state.initialBounds.minY),
      };
      const curW = Math.max(12, Math.abs(pos.x - anchor.x));
      const curH = Math.max(12, Math.abs(pos.y - anchor.y));
      const sx = curW / origW;
      const sy = curH / origH;
      state.workingStrokes = pageAnnotation.strokes.map((st) =>
        selectedStrokeIds.includes(st.id)
          ? transformStrokeInBand(st, layout, (bx, by) => ({
              x: anchor.x + (bx - anchor.x) * sx,
              y: anchor.y + (by - anchor.y) * sy,
            }))
          : st,
      );
      state.didMutate = true;
      renderLiveOverlay();
      return;
    }

    if (state.mode === 'draw' && state.activeStroke) {
      const rawCoalesced = e.nativeEvent.getCoalescedEvents?.();
      const coalesced =
        rawCoalesced && rawCoalesced.length > 0 ? rawCoalesced : [e.nativeEvent];
      const stroke = state.activeStroke;
      for (const ev of coalesced) {
        const bp = toBandCoords(ev);
        const zp = bandToZonePoint(bp.x, bp.y, stroke.zone, layout);
        const pt: NormalizedPoint = {
          x: zp.x,
          y: zp.y,
          pressure: ev.pointerType === 'pen' ? ev.pressure : 0.5,
          tiltX: ev.tiltX,
          tiltY: ev.tiltY,
        };
        if (
          stroke.tool === 'line' ||
          stroke.tool === 'rect' ||
          stroke.tool === 'ellipse'
        ) {
          if (stroke.points.length === 1) {
            stroke.points.push(pt);
          } else {
            stroke.points[1] = pt;
          }
        } else {
          stroke.points.push(pt);
        }
      }
      renderLiveOverlay();
    }
  };

  const finishInteraction = (e?: React.PointerEvent<HTMLCanvasElement>) => {
    const state = interactionRef.current;
    if (e && state.activePointerId !== null && e.pointerId !== state.activePointerId) {
      return;
    }
    state.activePointerType = null;
    state.activePointerId = null;

    if (state.mode === 'draw' && state.activeStroke) {
      const finished = state.activeStroke;
      state.activeStroke = null;
      state.mode = 'none';
      renderLiveOverlay();
      if (finished.points.length >= 1) {
        const next = [...latestStrokesRef.current, finished];
        latestStrokesRef.current = next;
        onCommitStrokesChange(pageNumber, next);
      }
      return;
    }

    if (state.mode === 'lasso') {
      const ids = findStrokesInLasso(
        latestStrokesRef.current,
        state.lassoPoints,
        layout,
      );
      state.lassoPoints = [];
      state.mode = 'none';
      renderLiveOverlay();
      onSelectStrokes(pageNumber, ids);
      return;
    }

    if (
      (state.mode === 'move-selection' || state.mode === 'resize-selection') &&
      state.workingStrokes &&
      state.didMutate
    ) {
      const next = state.workingStrokes;
      state.workingStrokes = null;
      state.mode = 'none';
      state.didMutate = false;
      renderLiveOverlay();
      latestStrokesRef.current = next;
      onCommitStrokesChange(pageNumber, next);
      return;
    }

    state.mode = 'none';
    state.workingStrokes = null;
    state.didMutate = false;
  };

  return (
    <div
      data-page-number={pageNumber}
      data-band-page={pageNumber}
      className="relative mx-auto flex shrink-0 select-none"
      style={{
        width: `${Math.max(1, Math.floor(totalBandWidth))}px`,
        height: `${Math.max(1, Math.floor(pageHeightPx))}px`,
      }}
    >
      {annotationMode && (
        <div
          aria-label={`Margem esquerda da página ${pageNumber}`}
          className="relative shrink-0 border-l border-r"
          style={{
            ...marginStyle,
            width: `${Math.floor(leftMarginWidthPx)}px`,
            height: `${Math.floor(pageHeightPx)}px`,
            borderColor: marginPalette.border,
          }}
        >
          <span
            className="pointer-events-none absolute top-2 left-2 text-[10px] font-mono-tabular opacity-55"
            style={{ color: marginPalette.labelColor }}
          >
            p.{pageNumber}
          </span>
        </div>
      )}

      <div
        className="relative shrink-0"
        style={{
          width: `${Math.floor(pageWidthPx)}px`,
          height: `${Math.floor(pageHeightPx)}px`,
        }}
      >
        <PdfPageCanvas
          pdf={pdf}
          pageNumber={pageNumber}
          widthPx={pageWidthPx}
          heightPx={pageHeightPx}
          scale={scale}
          rotation={rotation}
          appearance={appearance}
          shouldRender={shouldRender}
        />
      </div>

      {annotationMode && (
        <div
          aria-label={`Margem direita da página ${pageNumber}`}
          className="relative shrink-0 border-l border-r"
          style={{
            ...marginStyle,
            width: `${Math.floor(rightMarginWidthPx)}px`,
            height: `${Math.floor(pageHeightPx)}px`,
            borderColor: marginPalette.border,
          }}
        />
      )}

      {annotationMode && shouldRender && (
        <>
          <canvas
            ref={staticCanvasRef}
            className="pointer-events-none absolute top-0 left-0 z-10"
          />
          <canvas
            ref={liveCanvasRef}
            data-testid={`annotation-canvas-${pageNumber}`}
            onContextMenu={(e) => e.preventDefault()}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={finishInteraction}
            onPointerCancel={finishInteraction}
            onPointerLeave={() => updatePrecisionCursor(0, 0, false)}
            className={`absolute top-0 left-0 z-20 touch-none ${
              isUiOverlayOpen
                ? 'cursor-default'
                : activeTool === 'pan'
                  ? 'cursor-grab'
                  : 'cursor-none'
            }`}
          />
          {/* Cursor de precisão personalizável e adaptativo ao tema para mesa digitalizadora Zinnia */}
          <div
            ref={cursorRef}
            aria-hidden="true"
            className="pointer-events-none absolute top-0 left-0 z-30 opacity-0"
            style={{ willChange: 'transform' }}
          >
            <div className="-translate-x-1/2 -translate-y-1/2">
              <DrawingCursorSvg
                cursorStyle={penSettings.cursor.style}
                size={
                  activeTool === 'eraser-stroke' || activeTool === 'eraser-area'
                    ? Math.max(penSettings.cursor.size, penSettings.eraserRadius * 1.6)
                    : penSettings.cursor.size
                }
                thickness={penSettings.cursor.thickness}
                fg={pageCursorColors.fg}
                halo={pageCursorColors.halo}
                haloGroupRef={cursorHaloGroupRef}
                fgGroupRef={cursorFgGroupRef}
              />
            </div>
          </div>
        </>
      )}
    </div>
  );
};
