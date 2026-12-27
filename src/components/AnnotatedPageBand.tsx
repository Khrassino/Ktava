import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookmarkPlus,
  Check,
  Copy,
  ExternalLink,
  FileText,
  GripHorizontal,
  Link2,
  Send,
  Trash2,
  X,
} from 'lucide-react';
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
  bandPxRectToZoneRect,
  endpointsEqual,
  formatCrossBookJumpLabel,
  getPdfAnchorUnionBandRect,
  zoneRectToBandPx,
  type ConnectionSide,
  type NormRect,
  type PixelRect,
} from '../core/blocksAndLinks';
import {
  getMarginPatternStyle,
  getMarginSurfacePalette,
  getPageSurfaceBackground,
} from '../core/themes';
import {
  captureClipImageFromPage,
  extractTextInNormalizedRect,
  type PdfDocument,
} from '../pdf/pdfEngine';
import type {
  AnnotationZone,
  AppTheme,
  BlockRecord,
  DrawingTool,
  LinkEndpoint,
  LinkPickTargetKind,
  LinkRecord,
  MarginPattern,
  NormalizedPoint,
  PageAnnotationRecord,
  PageAppearanceConfig,
  PdfAnchorRecord,
  PenAndMarginSettings,
  StrokeRecord,
} from '../types/ktava';
import { DrawingCursorSvg } from './DrawingCursorSvg';
import { MarginBlockItem, type OffscreenLinkJump } from './MarginBlockItem';
import {
  PdfPageCanvas,
  type PdfTextSelectionPayload,
} from './PdfPageCanvas';

interface AnnotatedPageBandProps {
  pdf: PdfDocument;
  bookHash: string;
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
  readOnly?: boolean;
  referenceAnnotationsVisible?: boolean;
  revealedItemIds?: Set<string>;
  searchQuery?: string;
  isClipToStudyActive?: boolean;
  linkPickTargetMode?: LinkPickTargetKind | null;
  visibleCurveLinkIds?: Set<string>;
  isUiOverlayOpen: boolean;
  marginPattern: MarginPattern;
  marginBackgroundColor: string;
  pageAnnotation: PageAnnotationRecord;
  bookLinks: LinkRecord[];
  bookTitlesByHash: Record<string, string>;
  mountedPageSet: Set<number>;
  isCrossBookPartnerVisible?: (endpoint: LinkEndpoint) => boolean;
  activeTool: DrawingTool;
  penSettings: PenAndMarginSettings;
  selectedStrokeIds: string[];
  selectedBlockId: string | null;
  selectedAnchorId: string | null;
  autoFocusBlockId: string | null;
  assetUrls: Record<string, string>;
  isAnyLinkDragging: boolean;
  linkTargetHighlight: LinkEndpoint | null;
  highlightedOriginRect: {
    pageNumber: number;
    rect: NormRect;
  } | null;
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
  onCommitStrokesChange: (
    pageNumber: number,
    nextStrokes: StrokeRecord[],
  ) => void;
  onSelectStrokes: (pageNumber: number, ids: string[]) => void;
  onClearAutoFocusBlock: () => void;
  onSelectBlock: (pageNumber: number, blockId: string | null) => void;
  onSelectAnchor: (pageNumber: number, anchorId: string | null) => void;
  onCreateBlock: (
    pageNumber: number,
    block: BlockRecord,
    autoFocus?: boolean,
  ) => void;
  onPreviewBlockUpdate: (
    pageNumber: number,
    blockId: string,
    patch: Partial<BlockRecord>,
  ) => void;
  onCommitBlockUpdate: (
    pageNumber: number,
    blockId: string,
    patch: Partial<BlockRecord>,
    beforeSnapshot: BlockRecord,
  ) => void;
  onDeleteBlock: (pageNumber: number, blockId: string) => void;
  onCreatePdfAnchor: (pageNumber: number, anchor: PdfAnchorRecord) => void;
  onDeletePdfAnchor: (pageNumber: number, anchorId: string) => void;
  onCreateClipAsset: (
    blob: Blob,
    width: number,
    height: number,
  ) => Promise<string>;
  onCreateClipBlockWithAsset?: (
    pageNumber: number,
    block: Omit<BlockRecord, 'assetId'>,
    assetData: { blob: Blob; width: number; height: number },
  ) => Promise<void>;
  onJumpToOrigin: (origin: NonNullable<BlockRecord['sourceOrigin']>) => void;
  onJumpToEndpoint: (endpoint: LinkEndpoint) => void;
  onOpenInNewTab?: (endpoint: LinkEndpoint) => void;
  onCreateLinkFromItem?: (
    endpoint: LinkEndpoint,
    previewText: string,
    pendingAnchor?: PdfAnchorRecord,
  ) => void;
  onPickLinkTarget?: (
    endpoint: LinkEndpoint,
    previewText: string,
    pendingAnchor?: PdfAnchorRecord,
  ) => void;
  onSendClipToStudy?: (payload: {
    sourceBookHash: string;
    sourcePageNumber: number;
    normRect: NormRect;
    excerptText: string;
    mode: 'image' | 'text';
    imageData?: { blob: Blob; width: number; height: number };
  }) => Promise<void> | void;
  onStartLinkDrag: (
    endpoint: LinkEndpoint,
    side: ConnectionSide,
    clientX: number,
    clientY: number,
  ) => void;
  onHoverLinkTarget: (endpoint: LinkEndpoint | null) => void;
  onOpenRadialMenu: (pos: { x: number; y: number }) => void;
  onPenDetected: () => void;
  lastPenTimestampRef: React.MutableRefObject<number>;
  isPinchZoomingRef: React.MutableRefObject<boolean>;
}

interface ClipDraft {
  pageBandRect: PixelRect;
  normRect: NormRect;
  excerptText: string;
  isExtractingText: boolean;
}

const ANCHOR_CONNECTION_SIDES: Array<{
  side: ConnectionSide;
  posClass: string;
  title: string;
}> = [
  { side: 'top', posClass: 'top-0 left-1/2 -translate-x-1/2 -translate-y-1/2', title: 'Ligar pelo topo' },
  { side: 'right', posClass: 'top-1/2 right-0 translate-x-1/2 -translate-y-1/2', title: 'Ligar pela direita' },
  { side: 'bottom', posClass: 'bottom-0 left-1/2 -translate-x-1/2 translate-y-1/2', title: 'Ligar por baixo' },
  { side: 'left', posClass: 'top-1/2 left-0 -translate-x-1/2 -translate-y-1/2', title: 'Ligar pela esquerda' },
];

function makeId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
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
  bookHash,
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
  readOnly = false,
  referenceAnnotationsVisible = false,
  revealedItemIds,
  searchQuery = '',
  isClipToStudyActive = false,
  linkPickTargetMode = null,
  visibleCurveLinkIds,
  isUiOverlayOpen,
  marginPattern,
  marginBackgroundColor,
  pageAnnotation,
  bookLinks,
  bookTitlesByHash,
  mountedPageSet,
  isCrossBookPartnerVisible,
  activeTool,
  penSettings,
  selectedStrokeIds,
  selectedBlockId,
  selectedAnchorId,
  autoFocusBlockId,
  assetUrls,
  isAnyLinkDragging,
  linkTargetHighlight,
  highlightedOriginRect,
  scrollContainerRef,
  onCommitStrokesChange,
  onSelectStrokes,
  onClearAutoFocusBlock,
  onSelectBlock,
  onSelectAnchor,
  onCreateBlock,
  onPreviewBlockUpdate,
  onCommitBlockUpdate,
  onDeleteBlock,
  onCreatePdfAnchor,
  onDeletePdfAnchor,
  onCreateClipAsset,
  onCreateClipBlockWithAsset,
  onJumpToOrigin,
  onJumpToEndpoint,
  onOpenInNewTab,
  onCreateLinkFromItem,
  onPickLinkTarget,
  onSendClipToStudy,
  onStartLinkDrag,
  onHoverLinkTarget,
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

  const [clipDraft, setClipDraft] = useState<ClipDraft | null>(null);
  const [isCreatingClip, setIsCreatingClip] = useState(false);
  const [textSelection, setTextSelection] = useState<{
    text: string;
    pageBandRect: PixelRect;
    normRect: NormRect;
    copied: boolean;
  } | null>(null);

  const canEditAnnotations = !readOnly && annotationMode;
  const canClipInReference =
    Boolean(readOnly) &&
    (linkPickTargetMode === 'region' ||
      (linkPickTargetMode === null && Boolean(isClipToStudyActive)));
  const needsLiveCanvas = canEditAnnotations || canClipInReference;
  const showMargins = !readOnly
    ? annotationMode
    : annotationMode && referenceAnnotationsVisible;
  const showStrokes = !readOnly
    ? annotationMode
    : annotationMode && referenceAnnotationsVisible;

  const isInkDrawingTool =
    canEditAnnotations &&
    (activeTool === 'pen' ||
      activeTool === 'highlighter' ||
      activeTool === 'eraser-stroke' ||
      activeTool === 'eraser-area' ||
      activeTool === 'line' ||
      activeTool === 'rect' ||
      activeTool === 'ellipse');
  const showPrecisionCursor =
    canEditAnnotations && (isInkDrawingTool || activeTool === 'lasso');
  const blocksInteractive = !isInkDrawingTool;
  const selectableText =
    Boolean(readOnly && !canClipInReference) ||
    (!readOnly && (!annotationMode || activeTool === 'pan'));

  // Limpa rascunho de recorte/seleção ao sair do modo ou girar
  useEffect(() => {
    if ((!canEditAnnotations || activeTool !== 'clip') && !canClipInReference) {
      setClipDraft(null);
    }
  }, [canEditAnnotations, activeTool, canClipInReference, rotation]);

  useEffect(() => {
    setTextSelection(null);
  }, [rotation, scale, selectableText]);

  useEffect(() => {
    if (!clipDraft && !textSelection) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setClipDraft(null);
        setTextSelection(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [clipDraft, textSelection]);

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
      leftMarginWidthPx: showMargins ? leftMarginWidthPx : 0,
      pageWidthPx,
      rightMarginWidthPx: showMargins ? rightMarginWidthPx : 0,
      pageHeightPx,
      scale,
      rotation,
    }),
    [
      showMargins,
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

  const staticCanvasSignatureRef = useRef<{
    strokes: StrokeRecord[];
    totalBandWidth: number;
    pageHeightPx: number;
    dpr: number;
    rotation: number;
    scale: number;
    leftMarginWidthPx: number;
    rightMarginWidthPx: number;
    pageWidthPx: number;
    smoothing: number;
    pressureCurve: string;
    useTilt: boolean;
    appearanceMode: string;
    marginBg: string;
    accentColor: string;
    selectionMinX: number | null;
    selectionMinY: number | null;
    selectionMaxX: number | null;
    selectionMaxY: number | null;
  } | null>(null);

  const drawStaticStrokes = useCallback(
    (
      strokesToDraw: StrokeRecord[],
      boundsOverride: typeof selectionBounds = selectionBounds,
    ) => {
      const canvas = staticCanvasRef.current;
      if (!canvas) return;
      const hasDrawableStatic =
        shouldRender &&
        showStrokes &&
        (strokesToDraw.length > 0 || Boolean(boundsOverride));

      if (!hasDrawableStatic) {
        canvas.width = 0;
        canvas.height = 0;
        staticCanvasSignatureRef.current = null;
        return;
      }

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.floor(totalBandWidth));
      const h = Math.max(1, Math.floor(pageHeightPx));
      const targetW = Math.floor(w * dpr);
      const targetH = Math.floor(h * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
        canvas.style.width = `${w}px`;
        canvas.style.height = `${h}px`;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      for (const stroke of strokesToDraw) {
        drawStrokeOnContext(
          ctx,
          stroke,
          layout,
          penSettings,
          appearance,
          marginPalette.bg,
        );
      }

      if (boundsOverride) {
        ctx.save();
        ctx.strokeStyle = accentColor || '#C47F2C';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([5, 4]);
        const bw = boundsOverride.maxX - boundsOverride.minX;
        const bh = boundsOverride.maxY - boundsOverride.minY;
        ctx.strokeRect(boundsOverride.minX, boundsOverride.minY, bw, bh);
        ctx.setLineDash([]);
        const handles = [
          [boundsOverride.minX, boundsOverride.minY],
          [boundsOverride.maxX, boundsOverride.minY],
          [boundsOverride.maxX, boundsOverride.maxY],
          [boundsOverride.minX, boundsOverride.maxY],
        ];
        ctx.fillStyle = ctx.strokeStyle;
        for (const [hx, hy] of handles) {
          ctx.fillRect(hx - 4, hy - 4, 8, 8);
        }
        ctx.restore();
      }
    },
    [
      shouldRender,
      showStrokes,
      totalBandWidth,
      pageHeightPx,
      layout,
      penSettings,
      appearance,
      marginPalette.bg,
      accentColor,
      selectionBounds,
    ],
  );

  // Redesenha traços salvos quando estiverem na janela visível e evita alocar canvas em páginas vazias.
  // Ignora re-renders causados por blocos/âncoras comparando os elementos do array de traços e a geometria.
  useEffect(() => {
    const canvas = staticCanvasRef.current;
    if (!canvas) return;
    const hasDrawableStatic =
      shouldRender &&
      showStrokes &&
      (pageAnnotation.strokes.length > 0 || Boolean(selectionBounds));

    if (!hasDrawableStatic) {
      canvas.width = 0;
      canvas.height = 0;
      staticCanvasSignatureRef.current = null;
      return;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const prev = staticCanvasSignatureRef.current;
    const strokesUnchanged =
      prev !== null &&
      prev.strokes.length === pageAnnotation.strokes.length &&
      prev.strokes.every((s, i) => s === pageAnnotation.strokes[i]);
    const sameVisualSignature =
      strokesUnchanged &&
      prev.totalBandWidth === totalBandWidth &&
      prev.pageHeightPx === pageHeightPx &&
      prev.dpr === dpr &&
      prev.rotation === layout.rotation &&
      prev.scale === layout.scale &&
      prev.leftMarginWidthPx === layout.leftMarginWidthPx &&
      prev.rightMarginWidthPx === layout.rightMarginWidthPx &&
      prev.pageWidthPx === layout.pageWidthPx &&
      prev.smoothing === penSettings.smoothing &&
      prev.pressureCurve === String(penSettings.pressureCurve) &&
      prev.useTilt === Boolean(penSettings.useTilt) &&
      prev.appearanceMode === appearance.mode &&
      prev.marginBg === marginPalette.bg &&
      prev.accentColor === accentColor &&
      prev.selectionMinX === (selectionBounds?.minX ?? null) &&
      prev.selectionMinY === (selectionBounds?.minY ?? null) &&
      prev.selectionMaxX === (selectionBounds?.maxX ?? null) &&
      prev.selectionMaxY === (selectionBounds?.maxY ?? null);

    if (sameVisualSignature) return;

    drawStaticStrokes(pageAnnotation.strokes, selectionBounds);
    staticCanvasSignatureRef.current = {
      strokes: pageAnnotation.strokes,
      totalBandWidth,
      pageHeightPx,
      dpr,
      rotation: layout.rotation,
      scale: layout.scale,
      leftMarginWidthPx: layout.leftMarginWidthPx,
      rightMarginWidthPx: layout.rightMarginWidthPx,
      pageWidthPx: layout.pageWidthPx,
      smoothing: penSettings.smoothing,
      pressureCurve: String(penSettings.pressureCurve),
      useTilt: Boolean(penSettings.useTilt),
      appearanceMode: appearance.mode,
      marginBg: marginPalette.bg,
      accentColor,
      selectionMinX: selectionBounds?.minX ?? null,
      selectionMinY: selectionBounds?.minY ?? null,
      selectionMaxX: selectionBounds?.maxX ?? null,
      selectionMaxY: selectionBounds?.maxY ?? null,
    };
  }, [
    shouldRender,
    showStrokes,
    totalBandWidth,
    pageHeightPx,
    pageAnnotation.strokes,
    layout,
    penSettings.smoothing,
    penSettings.pressureCurve,
    penSettings.useTilt,
    appearance.mode,
    marginPalette.bg,
    accentColor,
    selectionBounds,
    drawStaticStrokes,
  ]);

  // Libera buffer GPU/RAM apenas ao desmontar ou sair da janela visível
  useEffect(() => {
    const canvas = staticCanvasRef.current;
    return () => {
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
      staticCanvasSignatureRef.current = null;
    };
  }, []);

  // Mantém liveCanvas com 0x0 em repouso para economizar memória de RAM/GPU
  const ensureLiveCanvasSized = useCallback(() => {
    const live = liveCanvasRef.current;
    if (!live || !shouldRender || !needsLiveCanvas) return null;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.floor(totalBandWidth));
    const h = Math.max(1, Math.floor(pageHeightPx));
    const targetW = Math.floor(w * dpr);
    const targetH = Math.floor(h * dpr);
    if (live.width !== targetW || live.height !== targetH) {
      live.width = targetW;
      live.height = targetH;
      live.style.width = `${w}px`;
      live.style.height = `${h}px`;
    }
    return live;
  }, [shouldRender, needsLiveCanvas, totalBandWidth, pageHeightPx]);

  const clearLiveCanvas = useCallback(() => {
    const live = liveCanvasRef.current;
    if (!live) return;
    live.width = 0;
    live.height = 0;
  }, []);

  useEffect(() => {
    const live = liveCanvasRef.current;
    if (!live) return;
    if (!shouldRender || !needsLiveCanvas) {
      live.width = 0;
      live.height = 0;
      return;
    }
    live.style.width = `${Math.max(1, Math.floor(totalBandWidth))}px`;
    live.style.height = `${Math.max(1, Math.floor(pageHeightPx))}px`;
    if (interactionRef.current.mode === 'none') {
      live.width = 0;
      live.height = 0;
    }
    return () => {
      live.width = 0;
      live.height = 0;
    };
  }, [shouldRender, needsLiveCanvas, totalBandWidth, pageHeightPx]);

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
      | 'create-text'
      | 'clip-select'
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

  const clampBandRectToPage = useCallback(
    (p0: { x: number; y: number }, p1: { x: number; y: number }): PixelRect => {
      const pageLeft = layout.leftMarginWidthPx;
      const pageRight = layout.leftMarginWidthPx + layout.pageWidthPx;
      const x0 = Math.max(pageLeft, Math.min(pageRight, p0.x));
      const x1 = Math.max(pageLeft, Math.min(pageRight, p1.x));
      const y0 = Math.max(0, Math.min(layout.pageHeightPx, p0.y));
      const y1 = Math.max(0, Math.min(layout.pageHeightPx, p1.y));
      return {
        left: Math.min(x0, x1),
        top: Math.min(y0, y1),
        width: Math.abs(x1 - x0),
        height: Math.abs(y1 - y0),
      };
    },
    [layout],
  );

  const renderLiveOverlay = useCallback(() => {
    const state = interactionRef.current;
    if (state.mode === 'none') {
      clearLiveCanvas();
      return;
    }
    const live = ensureLiveCanvasSized();
    if (!live) return;
    const ctx = live.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.floor(totalBandWidth));
    const h = Math.max(1, Math.floor(pageHeightPx));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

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
      ctx.strokeStyle = accentColor || '#C47F2C';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(state.lassoPoints[0].x, state.lassoPoints[0].y);
      for (let i = 1; i < state.lassoPoints.length; i++) {
        ctx.lineTo(state.lassoPoints[i].x, state.lassoPoints[i].y);
      }
      ctx.stroke();
      ctx.restore();
    } else if (state.mode === 'create-text') {
      const rx = Math.min(state.startBand.x, state.lastBand.x);
      const ry = Math.min(state.startBand.y, state.lastBand.y);
      const rw = Math.abs(state.lastBand.x - state.startBand.x);
      const rh = Math.abs(state.lastBand.y - state.startBand.y);
      if (rw > 6 || rh > 6) {
        ctx.save();
        ctx.strokeStyle = accentColor || '#C47F2C';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([5, 4]);
        ctx.strokeRect(rx, ry, Math.max(12, rw), Math.max(12, rh));
        ctx.restore();
      }
    } else if (state.mode === 'clip-select') {
      const pageRect = clampBandRectToPage(state.startBand, state.lastBand);
      if (pageRect.width >= 4 && pageRect.height >= 4) {
        ctx.save();
        ctx.fillStyle = 'rgba(196, 127, 44, 0.14)';
        ctx.strokeStyle = accentColor || '#C47F2C';
        ctx.lineWidth = 1.75;
        ctx.fillRect(pageRect.left, pageRect.top, pageRect.width, pageRect.height);
        ctx.strokeRect(
          pageRect.left,
          pageRect.top,
          pageRect.width,
          pageRect.height,
        );
        // Se arrastou direto para a margem, desenha pré-visualização do destino
        const dropZone = detectZoneFromBandX(state.lastBand.x, layout);
        if (dropZone === 'left' || dropZone === 'right') {
          ctx.setLineDash([4, 4]);
          ctx.strokeRect(
            Math.max(8, state.lastBand.x - 95),
            Math.max(8, state.lastBand.y - 45),
            190,
            90,
          );
        }
        ctx.restore();
      }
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
    ensureLiveCanvasSized,
    clearLiveCanvas,
    totalBandWidth,
    pageHeightPx,
    layout,
    penSettings,
    appearance,
    marginPalette.bg,
    selectedStrokeIds,
    accentColor,
    clampBandRectToPage,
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
    if (!visible || !showPrecisionCursor || isUiOverlayOpen) {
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

  const activeBookHashRef = useRef(bookHash);
  activeBookHashRef.current = bookHash;
  const activePageNumberRef = useRef(pageNumber);
  activePageNumberRef.current = pageNumber;
  const isBandMountedRef = useRef(true);
  useEffect(() => {
    isBandMountedRef.current = true;
    return () => {
      isBandMountedRef.current = false;
    };
  }, []);

  const placeClipBlockInMargin = useCallback(
    async (params: {
      normRect: NormRect;
      excerptText: string;
      mode: 'image' | 'text';
      targetZone: AnnotationZone;
      dropBandPoint?: { x: number; y: number };
      pageBandTop?: number;
    }) => {
      if (readOnly || isCreatingClip) return;
      const reqBookHash = bookHash;
      const reqPageNumber = pageNumber;
      const isStillCurrent = () =>
        isBandMountedRef.current &&
        activeBookHashRef.current === reqBookHash &&
        activePageNumberRef.current === reqPageNumber;

      setIsCreatingClip(true);
      try {
        const zone: AnnotationZone =
          params.targetZone === 'left' || params.targetZone === 'right'
            ? params.targetZone
            : 'right';
        const zoneWidth =
          zone === 'left'
            ? layout.leftMarginWidthPx
            : layout.rightMarginWidthPx;
        const maxBlockW = Math.max(96, zoneWidth - 20);
        const defaultW = Math.min(maxBlockW, Math.max(140, Math.round(zoneWidth * 0.78)));

        let excerptText = params.excerptText;
        if (!excerptText) {
          try {
            excerptText = await extractTextInNormalizedRect({
              pdf,
              pageNumber: reqPageNumber,
              normRect: params.normRect,
              rotation: layout.rotation,
            });
          } catch {
            excerptText = '';
          }
          if (!isStillCurrent()) return;
        }

        const now = Date.now();

        if (params.mode === 'text' && excerptText.trim()) {
          const lines = Math.max(2, excerptText.split('\n').length);
          const blockH = Math.min(280, Math.max(82, lines * 20 + 44));
          const zoneStart =
            zone === 'left'
              ? 0
              : layout.leftMarginWidthPx + layout.pageWidthPx;
          const desiredLeft = params.dropBandPoint
            ? Math.max(
                zoneStart + 10,
                Math.min(
                  zoneStart + zoneWidth - defaultW - 10,
                  params.dropBandPoint.x - defaultW / 2,
                ),
              )
            : zoneStart + Math.max(10, (zoneWidth - defaultW) / 2);
          const desiredTop = params.dropBandPoint
            ? Math.max(
                10,
                Math.min(
                  layout.pageHeightPx - blockH - 10,
                  params.dropBandPoint.y - 24,
                ),
              )
            : Math.max(
                10,
                Math.min(
                  layout.pageHeightPx - blockH - 10,
                  params.pageBandTop ?? 40,
                ),
              );

          const norm = bandPxRectToZoneRect(
            { left: desiredLeft, top: desiredTop, width: defaultW, height: blockH },
            zone,
            layout,
          );
          const newBlock: BlockRecord = {
            id: makeId('blk'),
            kind: 'clip',
            zone,
            x: norm.x,
            y: norm.y,
            width: norm.width,
            height: norm.height,
            text: excerptText.trim(),
            fontSize: 13,
            sourceOrigin: {
              contentHash: reqBookHash,
              pageNumber: reqPageNumber,
              rect: params.normRect,
              excerptText: excerptText.trim(),
            },
            createdAt: now,
            updatedAt: now,
          };
          onCreateBlock(reqPageNumber, newBlock, true);
          setClipDraft(null);
          return;
        }

        const captured = await captureClipImageFromPage({
          pdf,
          pageNumber: reqPageNumber,
          normRect: params.normRect,
          rotation: layout.rotation,
        });
        if (!isStillCurrent()) return;

        const aspect = captured.height / Math.max(1, captured.width);
        const blockH = Math.min(
          Math.max(76, Math.round(defaultW * aspect) + 26),
          Math.round(layout.pageHeightPx * 0.55),
        );

        const zoneStart =
          zone === 'left' ? 0 : layout.leftMarginWidthPx + layout.pageWidthPx;
        const desiredLeft = params.dropBandPoint
          ? Math.max(
              zoneStart + 10,
              Math.min(
                zoneStart + zoneWidth - defaultW - 10,
                params.dropBandPoint.x - defaultW / 2,
              ),
            )
          : zoneStart + Math.max(10, (zoneWidth - defaultW) / 2);
        const desiredTop = params.dropBandPoint
          ? Math.max(
              10,
              Math.min(
                layout.pageHeightPx - blockH - 10,
                params.dropBandPoint.y - blockH / 2,
              ),
            )
          : Math.max(
              10,
              Math.min(
                layout.pageHeightPx - blockH - 10,
                params.pageBandTop ?? 40,
              ),
            );

        const norm = bandPxRectToZoneRect(
          { left: desiredLeft, top: desiredTop, width: defaultW, height: blockH },
          zone,
          layout,
        );
        const baseBlock: Omit<BlockRecord, 'assetId'> = {
          id: makeId('blk'),
          kind: 'clip',
          zone,
          x: norm.x,
          y: norm.y,
          width: norm.width,
          height: norm.height,
          sourceOrigin: {
            contentHash: reqBookHash,
            pageNumber: reqPageNumber,
            rect: params.normRect,
            excerptText: excerptText.trim() || undefined,
          },
          createdAt: now,
          updatedAt: now,
        };

        if (onCreateClipBlockWithAsset) {
          await onCreateClipBlockWithAsset(reqPageNumber, baseBlock, {
            blob: captured.blob,
            width: captured.width,
            height: captured.height,
          });
          if (!isStillCurrent()) return;
          setClipDraft(null);
          return;
        }

        const assetId = await onCreateClipAsset(
          captured.blob,
          captured.width,
          captured.height,
        );
        if (!isStillCurrent()) return;

        onCreateBlock(reqPageNumber, { ...baseBlock, assetId }, false);
        setClipDraft(null);
      } finally {
        if (isBandMountedRef.current) {
          setIsCreatingClip(false);
        }
      }
    },
    [
      readOnly,
      isCreatingClip,
      layout,
      pdf,
      pageNumber,
      bookHash,
      onCreateClipAsset,
      onCreateClipBlockWithAsset,
      onCreateBlock,
    ],
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!needsLiveCanvas) return;
    if (e.pointerType === 'touch' && isPinchZoomingRef.current) {
      return;
    }

    // Bloqueio estrito na lógica de interação para CONSULTA (somente leitura):
    // permite apenas seleção de recorte para enviar ao ESTUDO ou marcar região de ligação.
    if (readOnly) {
      if (!canClipInReference || e.button !== 0) return;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignora
      }
      const pos = toBandCoords(e);
      const state = interactionRef.current;
      state.startBand = pos;
      state.lastBand = pos;
      state.lastClient = { x: e.clientX, y: e.clientY };
      state.didMutate = false;
      state.activePointerType = e.pointerType;
      state.activePointerId = e.pointerId;
      state.mode = 'clip-select';
      setClipDraft(null);
      setTextSelection(null);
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
      // Ignora em drivers sem captura ativa
    }
    const pos = toBandCoords(e);
    const state = interactionRef.current;
    state.startBand = pos;
    state.lastBand = pos;
    state.lastClient = { x: e.clientX, y: e.clientY };
    state.didMutate = false;
    state.activePointerType = e.pointerType;
    state.activePointerId = e.pointerId;

    if (effectiveTool !== 'clip' && clipDraft) {
      setClipDraft(null);
    }

    if (effectiveTool === 'pan') {
      state.mode = 'pan';
      return;
    }

    if (effectiveTool === 'text') {
      onSelectBlock(pageNumber, null);
      onSelectAnchor(pageNumber, null);
      state.mode = 'create-text';
      return;
    }

    if (effectiveTool === 'clip') {
      onSelectBlock(pageNumber, null);
      onSelectAnchor(pageNumber, null);
      setClipDraft(null);
      state.mode = 'clip-select';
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
        staticCanvasSignatureRef.current = null;
        drawStaticStrokes(next, selectionBounds);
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
          () => makeId('st'),
        ),
      );
      if (
        next.length !== state.workingStrokes.length ||
        next.some((s, i) => s !== state.workingStrokes![i])
      ) {
        state.workingStrokes = next;
        latestStrokesRef.current = next;
        state.didMutate = true;
        staticCanvasSignatureRef.current = null;
        drawStaticStrokes(next, selectionBounds);
      }
      return;
    }

    if (effectiveTool === 'lasso') {
      onSelectBlock(pageNumber, null);
      onSelectAnchor(pageNumber, null);
      if (selectionBounds) {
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
          state.workingStrokes = [...latestStrokesRef.current];
          return;
        }
        if (
          pos.x >= selectionBounds.minX &&
          pos.x <= selectionBounds.maxX &&
          pos.y >= selectionBounds.minY &&
          pos.y <= selectionBounds.maxY
        ) {
          state.mode = 'move-selection';
          state.workingStrokes = [...latestStrokesRef.current];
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
      id: makeId('st'),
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
    if (!needsLiveCanvas) return;
    if (e.pointerType === 'touch' && isPinchZoomingRef.current) {
      updatePrecisionCursor(0, 0, false);
      return;
    }
    if (!readOnly && e.pointerType === 'pen') {
      lastPenTimestampRef.current = Date.now();
    }

    const pos = toBandCoords(e);
    if (!readOnly) {
      updatePrecisionCursor(pos.x, pos.y, true);
    }

    const state = interactionRef.current;
    if (state.mode === 'none') return;
    if (state.activePointerId !== null && e.pointerId !== state.activePointerId) {
      return;
    }

    state.lastBand = pos;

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

    if (state.mode === 'create-text' || state.mode === 'clip-select') {
      renderLiveOverlay();
      return;
    }

    if (state.mode === 'erase-stroke' && state.workingStrokes) {
      const next = state.workingStrokes.filter(
        (st) => !hitTestStroke(pos.x, pos.y, st, layout, penSettings.eraserRadius),
      );
      if (next.length !== state.workingStrokes.length) {
        state.workingStrokes = next;
        latestStrokesRef.current = next;
        state.didMutate = true;
        staticCanvasSignatureRef.current = null;
        drawStaticStrokes(next, selectionBounds);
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
          () => makeId('st'),
        ),
      );
      if (
        next.length !== state.workingStrokes.length ||
        next.some((s, i) => s !== state.workingStrokes![i])
      ) {
        state.workingStrokes = next;
        latestStrokesRef.current = next;
        state.didMutate = true;
        staticCanvasSignatureRef.current = null;
        drawStaticStrokes(next, selectionBounds);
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
      state.workingStrokes = latestStrokesRef.current.map((st) =>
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
      const anchor = state.resizeAnchor;
      const origW = Math.max(10, state.initialBounds.maxX - state.initialBounds.minX);
      const origH = Math.max(10, state.initialBounds.maxY - state.initialBounds.minY);
      const curW = Math.max(12, Math.abs(pos.x - anchor.x));
      const curH = Math.max(12, Math.abs(pos.y - anchor.y));
      const sx = curW / origW;
      const sy = curH / origH;
      state.workingStrokes = latestStrokesRef.current.map((st) =>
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

    if (state.mode === 'create-text') {
      const endPos = e ? toBandCoords(e) : state.lastBand;
      const dragW = Math.abs(endPos.x - state.startBand.x);
      const dragH = Math.abs(endPos.y - state.startBand.y);
      const centerBandX = (state.startBand.x + endPos.x) / 2;
      const zone = detectZoneFromBandX(centerBandX, layout);
      const zoneStart =
        zone === 'left'
          ? 0
          : zone === 'right'
            ? layout.leftMarginWidthPx + layout.pageWidthPx
            : layout.leftMarginWidthPx;
      const zoneW =
        zone === 'left'
          ? layout.leftMarginWidthPx
          : zone === 'right'
            ? layout.rightMarginWidthPx
            : layout.pageWidthPx;

      const boxW =
        dragW >= 24
          ? Math.min(zoneW - 16, Math.max(120, dragW))
          : Math.min(Math.max(120, zoneW - 24), 210);
      const boxH =
        dragH >= 24 ? Math.min(320, Math.max(56, dragH)) : 88;
      const rawLeft =
        dragW >= 24
          ? Math.min(state.startBand.x, endPos.x)
          : state.startBand.x - boxW / 2;
      const rawTop =
        dragH >= 24
          ? Math.min(state.startBand.y, endPos.y)
          : state.startBand.y - 20;

      const clampedLeft = Math.max(
        zoneStart + 8,
        Math.min(zoneStart + zoneW - boxW - 8, rawLeft),
      );
      const clampedTop = Math.max(
        8,
        Math.min(layout.pageHeightPx - boxH - 8, rawTop),
      );

      state.mode = 'none';
      renderLiveOverlay();

      const norm = bandPxRectToZoneRect(
        { left: clampedLeft, top: clampedTop, width: boxW, height: boxH },
        zone,
        layout,
      );
      const now = Date.now();
      const newBlock: BlockRecord = {
        id: makeId('blk'),
        kind: 'text',
        zone,
        x: norm.x,
        y: norm.y,
        width: norm.width,
        height: norm.height,
        text: '',
        fontSize: 13,
        createdAt: now,
        updatedAt: now,
      };
      onCreateBlock(pageNumber, newBlock, true);
      return;
    }

    if (state.mode === 'clip-select') {
      const endPos = e ? toBandCoords(e) : state.lastBand;
      const pageRect = clampBandRectToPage(state.startBand, endPos);
      state.mode = 'none';
      renderLiveOverlay();

      if (pageRect.width < 14 || pageRect.height < 14) {
        return;
      }

      const normRect = bandPxRectToZoneRect(pageRect, 'page', layout, 12, 12);
      const dropZone = detectZoneFromBandX(endPos.x, layout);

      if (!readOnly && (dropZone === 'left' || dropZone === 'right')) {
        void placeClipBlockInMargin({
          normRect,
          excerptText: '',
          mode: 'image',
          targetZone: dropZone,
          dropBandPoint: endPos,
        });
        return;
      }

      setClipDraft({
        pageBandRect: pageRect,
        normRect,
        excerptText: '',
        isExtractingText: true,
      });

      void extractTextInNormalizedRect({
        pdf,
        pageNumber,
        normRect,
        rotation: layout.rotation,
      })
        .then((text) => {
          setClipDraft((prev) => {
            if (
              !prev ||
              prev.normRect.x !== normRect.x ||
              prev.normRect.y !== normRect.y
            ) {
              return prev;
            }
            return {
              ...prev,
              excerptText: text,
              isExtractingText: false,
            };
          });
        })
        .catch(() => {
          setClipDraft((prev) =>
            prev ? { ...prev, isExtractingText: false } : prev,
          );
        });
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
      (state.mode === 'erase-stroke' ||
        state.mode === 'erase-area' ||
        state.mode === 'move-selection' ||
        state.mode === 'resize-selection') &&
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
    clearLiveCanvas();
  };

  // Arrastar rascunho de recorte direto para uma das margens (ESTUDO) ou para o painel ESTUDO (CONSULTA)
  const handleStartDragClipToMargin = (e: React.PointerEvent<HTMLElement>) => {
    if (!clipDraft) return;
    e.stopPropagation();
    e.preventDefault();
    const draftSnapshot = clipDraft;
    const canvasRect = liveCanvasRef.current?.getBoundingClientRect();

    const onUp = (ev: PointerEvent) => {
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);

      if (readOnly) {
        const hitStudy = document
          .elementsFromPoint(ev.clientX, ev.clientY)
          .some(
            (el) =>
              el instanceof HTMLElement && el.dataset.paneRole === 'study',
          );
        if (hitStudy && onSendClipToStudy) {
          void (async () => {
            try {
              const imageData = await captureClipImageFromPage({
                pdf,
                pageNumber,
                normRect: draftSnapshot.normRect,
                rotation: layout.rotation,
              });
              await onSendClipToStudy({
                sourceBookHash: bookHash,
                sourcePageNumber: pageNumber,
                normRect: draftSnapshot.normRect,
                excerptText: draftSnapshot.excerptText,
                mode: 'image',
                imageData,
              });
            } catch {
              // Silencioso se o recorte falhar
            }
          })();
          setClipDraft(null);
        }
        return;
      }

      if (!canvasRect) return;
      const bandPt = {
        x: ev.clientX - canvasRect.left,
        y: ev.clientY - canvasRect.top,
      };
      const targetZone = detectZoneFromBandX(bandPt.x, layout);
      const resolvedZone: AnnotationZone =
        targetZone === 'left' || targetZone === 'right'
          ? targetZone
          : bandPt.x < layout.leftMarginWidthPx + layout.pageWidthPx / 2
            ? 'left'
            : 'right';
      void placeClipBlockInMargin({
        normRect: draftSnapshot.normRect,
        excerptText: draftSnapshot.excerptText,
        mode: 'image',
        targetZone: resolvedZone,
        dropBandPoint:
          targetZone === 'left' || targetZone === 'right' ? bandPt : undefined,
        pageBandTop: draftSnapshot.pageBandRect.top,
      });
    };

    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  // Calcula todos os marcadores bidirecionais de ligação para um item
  const getAllJumps = (
    itemType: LinkEndpoint['itemType'],
    itemId: string,
  ): OffscreenLinkJump[] => {
    const jumps: OffscreenLinkJump[] = [];
    for (const link of bookLinks) {
      const isFrom =
        link.from.bookHash === bookHash &&
        link.from.pageNumber === pageNumber &&
        link.from.itemType === itemType &&
        link.from.itemId === itemId;
      const isTo =
        link.to.bookHash === bookHash &&
        link.to.pageNumber === pageNumber &&
        link.to.itemType === itemType &&
        link.to.itemId === itemId;
      if (!isFrom && !isTo) continue;
      const partner = isFrom ? link.to : link.from;
      const isCrossBook = partner.bookHash !== bookHash;
      const curveVisible = Boolean(visibleCurveLinkIds?.has(link.id));
      jumps.push({
        linkId: link.id,
        targetEndpoint: partner,
        targetBookTitle: bookTitlesByHash[partner.bookHash],
        isCrossBook,
        color: link.color,
        label: link.label,
        curveVisible,
      });
    }
    return jumps;
  };

  const handleTextSelectionFromPage = useCallback(
    (sel: PdfTextSelectionPayload | null) => {
      if (!sel || !sel.text.trim()) {
        setTextSelection(null);
        return;
      }
      const bandRect: PixelRect = {
        left: layout.leftMarginWidthPx + sel.pageRelRect.x * layout.pageWidthPx,
        top: sel.pageRelRect.y * layout.pageHeightPx,
        width: sel.pageRelRect.width * layout.pageWidthPx,
        height: sel.pageRelRect.height * layout.pageHeightPx,
      };
      const normRect = bandPxRectToZoneRect(bandRect, 'page', layout, 12, 12);
      setTextSelection({
        text: sel.text,
        pageBandRect: bandRect,
        normRect,
        copied: false,
      });
    },
    [layout],
  );

  const visibleAnchors = useMemo(() => {
    if (!readOnly) {
      return annotationMode ? pageAnnotation.pdfAnchors : [];
    }
    return pageAnnotation.pdfAnchors.filter(
      (anchor) =>
        referenceAnnotationsVisible ||
        linkPickTargetMode === 'block' ||
        Boolean(revealedItemIds?.has(anchor.id)),
    );
  }, [
    readOnly,
    annotationMode,
    referenceAnnotationsVisible,
    linkPickTargetMode,
    revealedItemIds,
    pageAnnotation.pdfAnchors,
  ]);

  const visibleBlocks = useMemo(() => {
    if (!readOnly) {
      return annotationMode ? pageAnnotation.blocks : [];
    }
    return pageAnnotation.blocks.filter(
      (blk) =>
        referenceAnnotationsVisible ||
        linkPickTargetMode === 'block' ||
        Boolean(revealedItemIds?.has(blk.id)),
    );
  }, [
    readOnly,
    annotationMode,
    referenceAnnotationsVisible,
    linkPickTargetMode,
    revealedItemIds,
    pageAnnotation.blocks,
  ]);

  const originHighlightPx =
    highlightedOriginRect && highlightedOriginRect.pageNumber === pageNumber
      ? zoneRectToBandPx('page', highlightedOriginRect.rect, layout)
      : null;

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
      {showMargins && (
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
          selectableText={selectableText}
          searchQuery={searchQuery}
          onTextSelection={handleTextSelectionFromPage}
        />
      </div>

      {showMargins && (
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

      {shouldRender && showStrokes && (
        <canvas
          ref={staticCanvasRef}
          className="pointer-events-none absolute top-0 left-0 z-10"
        />
      )}

      {shouldRender && needsLiveCanvas && (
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
              : readOnly
                ? 'cursor-crosshair'
                : activeTool === 'pan'
                  ? 'cursor-grab'
                  : activeTool === 'text'
                    ? 'cursor-text'
                    : activeTool === 'clip'
                      ? 'cursor-crosshair'
                      : 'cursor-none'
          }`}
        />
      )}

      {shouldRender && (
        <>
          {/* Destaque temporário ao clicar em "Voltar à origem" de um recorte */}
          {originHighlightPx && (
            <div
              data-testid={`origin-highlight-${pageNumber}`}
              className="pointer-events-none absolute z-25 rounded border-2 animate-pulse"
              style={{
                left: `${originHighlightPx.left}px`,
                top: `${originHighlightPx.top}px`,
                width: `${originHighlightPx.width}px`,
                height: `${originHighlightPx.height}px`,
                borderColor: 'var(--kt-accent)',
                backgroundColor:
                  'color-mix(in srgb, var(--kt-accent) 20%, transparent)',
              }}
            />
          )}

          {/* Âncoras de trechos no PDF para ligações diretas */}
          {visibleAnchors.map((anchor) => {
            const unionRect = getPdfAnchorUnionBandRect(anchor, layout);
            if (!unionRect) return null;
            const anchorEndpoint: LinkEndpoint = {
              bookHash,
              pageNumber,
              itemType: 'pdf-anchor',
              itemId: anchor.id,
            };
            const isSelected = selectedAnchorId === anchor.id;
            const isLinkTarget = Boolean(
              linkTargetHighlight &&
                endpointsEqual(linkTargetHighlight, anchorEndpoint),
            );
            const isPickTarget = linkPickTargetMode === 'block';
            const allJumps = getAllJumps('pdf-anchor', anchor.id);
            const curveJumps = allJumps.filter((j) => j.curveVisible);
            const offscreenJumps = allJumps.filter((j) => !j.curveVisible);
            const previewText =
              anchor.excerpt?.trim() || `Trecho marcado na p.${pageNumber}`;

            return (
              <div
                key={anchor.id}
                data-testid={`pdf-anchor-${anchor.id}`}
                onPointerDown={(e) => {
                  if (!blocksInteractive && !readOnly) return;
                  e.stopPropagation();
                  if (isPickTarget && onPickLinkTarget) {
                    onPickLinkTarget(anchorEndpoint, previewText);
                    return;
                  }
                  onSelectAnchor(pageNumber, anchor.id);
                }}
                onPointerEnter={() => {
                  if (!readOnly && isAnyLinkDragging) {
                    onHoverLinkTarget(anchorEndpoint);
                  }
                }}
                onPointerLeave={() => {
                  if (!readOnly && isAnyLinkDragging) {
                    onHoverLinkTarget(null);
                  }
                }}
                className={`group absolute z-24 rounded-sm border ${
                  (blocksInteractive || readOnly) &&
                  activeTool !== 'clip' &&
                  !canClipInReference
                    ? 'pointer-events-auto'
                    : 'pointer-events-none'
                }`}
                style={{
                  left: `${unionRect.left}px`,
                  top: `${unionRect.top}px`,
                  width: `${unionRect.width}px`,
                  height: `${unionRect.height}px`,
                  borderColor:
                    isSelected || isLinkTarget || isPickTarget
                      ? 'var(--kt-accent)'
                      : 'color-mix(in srgb, var(--kt-accent) 55%, transparent)',
                  backgroundColor:
                    'color-mix(in srgb, var(--kt-accent) 16%, transparent)',
                  boxShadow: isLinkTarget
                    ? '0 0 0 2px color-mix(in srgb, var(--kt-accent) 45%, transparent)'
                    : undefined,
                }}
              >
                {!readOnly &&
                  blocksInteractive &&
                  ANCHOR_CONNECTION_SIDES.map((item) => (
                    <button
                      key={item.side}
                      type="button"
                      data-testid={`anchor-connect-${anchor.id}-${item.side}`}
                      aria-label={`${item.title} do trecho marcado`}
                      title={item.title}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        e.preventDefault();
                        onSelectAnchor(pageNumber, anchor.id);
                        onStartLinkDrag(
                          anchorEndpoint,
                          item.side,
                          e.clientX,
                          e.clientY,
                        );
                      }}
                      className={`pointer-events-auto absolute h-3 w-3 rounded-full border shadow-sm transition-opacity ${
                        item.posClass
                      } ${
                        isSelected || isAnyLinkDragging
                          ? 'opacity-100'
                          : 'opacity-0 group-hover:opacity-100'
                      }`}
                      style={{
                        backgroundColor: 'var(--kt-surface)',
                        borderColor: 'var(--kt-accent)',
                        cursor: 'crosshair',
                      }}
                    />
                  ))}

                {isSelected && (onCreateLinkFromItem || !readOnly) && (
                  <div className="pointer-events-auto absolute -top-6 right-0 flex items-center gap-1">
                    {isPickTarget && onPickLinkTarget ? (
                      <button
                        type="button"
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          onPickLinkTarget(anchorEndpoint, previewText);
                        }}
                        className="flex h-5 items-center gap-1 rounded-md px-2 text-[10px] font-semibold shadow-sm"
                        style={{
                          backgroundColor: 'var(--kt-accent)',
                          color: 'var(--kt-accent-contrast)',
                        }}
                      >
                        <span>Escolher destino</span>
                      </button>
                    ) : (
                      onCreateLinkFromItem && (
                        <button
                          type="button"
                          data-testid={`create-link-anchor-${anchor.id}`}
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            onCreateLinkFromItem(anchorEndpoint, previewText);
                          }}
                          className="flex h-5 items-center gap-1 rounded-md border px-1.5 text-[10px] font-medium shadow-sm"
                          style={{
                            backgroundColor: 'var(--kt-surface)',
                            borderColor: 'var(--kt-accent)',
                            color: 'var(--kt-accent)',
                          }}
                        >
                          <Link2 size={10} />
                          <span>Criar ligação</span>
                        </button>
                      )
                    )}

                    {!readOnly && (
                      <button
                        type="button"
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeletePdfAnchor(pageNumber, anchor.id);
                        }}
                        aria-label="Remover marcação de trecho"
                        title="Remover marcação"
                        className="flex h-5 w-5 items-center justify-center rounded-md border shadow-sm hover:text-red-400"
                        style={{
                          backgroundColor: 'var(--kt-surface)',
                          borderColor: 'var(--kt-border)',
                          color: 'var(--kt-text)',
                        }}
                      >
                        <Trash2 size={10} />
                      </button>
                    )}
                  </div>
                )}

                {allJumps.length > 0 && (
                  <div className="pointer-events-auto absolute right-0 -bottom-5 flex items-center gap-1">
                    {curveJumps.map((jmp) => {
                      const destLabel = jmp.isCrossBook
                        ? `${jmp.targetBookTitle || 'Outro livro'}, p.${jmp.targetEndpoint.pageNumber}`
                        : `Mesmo livro, p.${jmp.targetEndpoint.pageNumber}`;
                      return (
                        <button
                          key={jmp.linkId}
                          type="button"
                          data-testid={`link-marker-${jmp.linkId}`}
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            onJumpToEndpoint(jmp.targetEndpoint);
                          }}
                          title={
                            jmp.label
                              ? `${jmp.label} · Ligado a ${destLabel}`
                              : `Ligado a ${destLabel}`
                          }
                          className="flex h-4 w-4 items-center justify-center rounded-full border shadow-sm transition-transform hover:scale-110"
                          style={{
                            backgroundColor: 'var(--kt-surface)',
                            borderColor: jmp.color || 'var(--kt-accent)',
                            color: jmp.color || 'var(--kt-accent)',
                          }}
                        >
                          <Link2 size={9} strokeWidth={2.2} />
                        </button>
                      );
                    })}

                    {offscreenJumps.map((jmp) => {
                      const badgeText = jmp.isCrossBook
                        ? formatCrossBookJumpLabel(
                            jmp.targetBookTitle,
                            jmp.targetEndpoint.pageNumber,
                          )
                        : `→ p.${jmp.targetEndpoint.pageNumber}`;
                      const destLabel = jmp.isCrossBook
                        ? `${jmp.targetBookTitle || 'Outro livro'}, página ${jmp.targetEndpoint.pageNumber}`
                        : `mesmo livro, página ${jmp.targetEndpoint.pageNumber}`;
                      return (
                        <div
                          key={jmp.linkId}
                          className="flex items-center overflow-hidden rounded border shadow-sm"
                          style={{
                            backgroundColor: 'var(--kt-surface)',
                            borderColor: jmp.color || 'var(--kt-accent)',
                          }}
                        >
                          <button
                            type="button"
                            data-testid={`jump-badge-${jmp.linkId}`}
                            onPointerDown={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.stopPropagation();
                              onJumpToEndpoint(jmp.targetEndpoint);
                            }}
                            title={
                              jmp.label
                                ? `${jmp.label} — abrir na Consulta (${destLabel})`
                                : `Abrir na Consulta (${destLabel})`
                            }
                            className="flex max-w-[160px] items-center gap-1 truncate px-1.5 py-0.5 font-mono-tabular text-[10px] font-semibold"
                            style={{ color: jmp.color || 'var(--kt-accent)' }}
                          >
                            <Link2 size={9} className="shrink-0" />
                            <span className="truncate">{badgeText}</span>
                          </button>
                          {onOpenInNewTab && (
                            <button
                              type="button"
                              data-testid={`open-new-tab-${jmp.linkId}`}
                              onPointerDown={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenInNewTab(jmp.targetEndpoint);
                              }}
                              title={`Abrir ${destLabel} em nova aba`}
                              aria-label={`Abrir ${destLabel} em nova aba`}
                              className="flex h-4 w-4 items-center justify-center border-l opacity-75 hover:opacity-100"
                              style={{
                                borderColor: 'var(--kt-border)',
                                color: 'var(--kt-text-muted)',
                              }}
                            >
                              <ExternalLink size={9} />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}

          {/* Blocos de texto, imagem colada e recortes nas margens contínuas */}
          {visibleBlocks.map((block) => {
            const blkEndpoint: LinkEndpoint = {
              bookHash,
              pageNumber,
              itemType: 'block',
              itemId: block.id,
            };
            const isTarget = Boolean(
              linkTargetHighlight &&
                endpointsEqual(linkTargetHighlight, blkEndpoint),
            );
            return (
              <MarginBlockItem
                key={block.id}
                block={block}
                bookHash={bookHash}
                pageNumber={pageNumber}
                layout={layout}
                isSelected={selectedBlockId === block.id}
                isLinkTarget={isTarget}
                isAnyLinkDragging={isAnyLinkDragging}
                interactive={!readOnly && blocksInteractive}
                readOnly={readOnly}
                isInLinkPickMode={linkPickTargetMode === 'block'}
                autoFocusBlockId={autoFocusBlockId}
                assetUrl={block.assetId ? (assetUrls[block.assetId] ?? null) : null}
                allJumps={getAllJumps('block', block.id)}
                onClearAutoFocus={onClearAutoFocusBlock}
                onSelect={(id) => onSelectBlock(pageNumber, id)}
                onPreviewUpdate={onPreviewBlockUpdate}
                onCommitUpdate={onCommitBlockUpdate}
                onDelete={onDeleteBlock}
                onJumpToOrigin={onJumpToOrigin}
                onJumpToEndpoint={onJumpToEndpoint}
                onOpenInNewTab={onOpenInNewTab}
                onCreateLink={onCreateLinkFromItem}
                onPickAsLinkTarget={onPickLinkTarget}
                onStartLinkDrag={onStartLinkDrag}
                onHoverLinkTarget={onHoverLinkTarget}
              />
            );
          })}

          {/* Ações para seleção de texto nativo do PDF */}
          {textSelection && (
            <div
              role="region"
              aria-label="Ações para texto selecionado"
              data-testid={`text-selection-popover-${pageNumber}`}
              onPointerDown={(e) => e.stopPropagation()}
              className="pointer-events-auto absolute z-35 flex flex-wrap items-center gap-1 rounded-xl border p-1.5 shadow-xl"
              style={{
                left: `${Math.max(
                  8,
                  Math.min(totalBandWidth - 320, textSelection.pageBandRect.left),
                )}px`,
                top: `${Math.max(
                  8,
                  textSelection.pageBandRect.top - 42 > 8
                    ? textSelection.pageBandRect.top - 42
                    : textSelection.pageBandRect.top +
                        textSelection.pageBandRect.height +
                        6,
                )}px`,
                backgroundColor: 'var(--kt-surface)',
                borderColor: 'var(--kt-border)',
                color: 'var(--kt-text)',
              }}
            >
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard
                    ?.writeText(textSelection.text)
                    .then(() => {
                      setTextSelection((prev) =>
                        prev ? { ...prev, copied: true } : prev,
                      );
                    });
                }}
                className="flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium"
                style={{
                  borderColor: 'var(--kt-border)',
                  backgroundColor: 'var(--kt-surface-elevated)',
                }}
              >
                {textSelection.copied ? <Check size={11} /> : <Copy size={11} />}
                <span>{textSelection.copied ? 'Copiado' : 'Copiar'}</span>
              </button>

              {readOnly && onSendClipToStudy && (
                <button
                  type="button"
                  data-testid={`send-text-to-study-${pageNumber}`}
                  onClick={() => {
                    void onSendClipToStudy({
                      sourceBookHash: bookHash,
                      sourcePageNumber: pageNumber,
                      normRect: textSelection.normRect,
                      excerptText: textSelection.text,
                      mode: 'text',
                    });
                    setTextSelection(null);
                    window.getSelection()?.removeAllRanges();
                  }}
                  className="flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium"
                  style={{
                    borderColor: 'var(--kt-accent)',
                    backgroundColor:
                      'color-mix(in srgb, var(--kt-accent) 14%, transparent)',
                  }}
                >
                  <Send size={11} />
                  <span>Enviar p/ Estudo</span>
                </button>
              )}

              {linkPickTargetMode === 'excerpt' && onPickLinkTarget ? (
                <button
                  type="button"
                  data-testid={`confirm-excerpt-target-${pageNumber}`}
                  onClick={() => {
                    const anchor: PdfAnchorRecord = {
                      id: makeId('anc'),
                      pageNumber,
                      rects: [textSelection.normRect],
                      excerpt: textSelection.text,
                      createdAt: Date.now(),
                    };
                    onPickLinkTarget(
                      {
                        bookHash,
                        pageNumber,
                        itemType: 'pdf-anchor',
                        itemId: anchor.id,
                      },
                      textSelection.text,
                      anchor,
                    );
                    setTextSelection(null);
                    window.getSelection()?.removeAllRanges();
                  }}
                  className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold"
                  style={{
                    backgroundColor: 'var(--kt-accent)',
                    color: 'var(--kt-accent-contrast)',
                  }}
                >
                  <Link2 size={11} />
                  <span>Marcar como destino</span>
                </button>
              ) : (
                onCreateLinkFromItem && (
                  <button
                    type="button"
                    data-testid={`create-link-from-selection-${pageNumber}`}
                    onClick={() => {
                      const anchor: PdfAnchorRecord = {
                        id: makeId('anc'),
                        pageNumber,
                        rects: [textSelection.normRect],
                        excerpt: textSelection.text,
                        createdAt: Date.now(),
                      };
                      onCreateLinkFromItem(
                        {
                          bookHash,
                          pageNumber,
                          itemType: 'pdf-anchor',
                          itemId: anchor.id,
                        },
                        textSelection.text,
                        anchor,
                      );
                      setTextSelection(null);
                      window.getSelection()?.removeAllRanges();
                    }}
                    className="flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium"
                    style={{
                      borderColor: 'var(--kt-border)',
                      backgroundColor: 'var(--kt-surface-elevated)',
                    }}
                  >
                    <Link2 size={11} />
                    <span>Criar ligação</span>
                  </button>
                )
              )}

              <button
                type="button"
                onClick={() => {
                  setTextSelection(null);
                  window.getSelection()?.removeAllRanges();
                }}
                aria-label="Fechar seleção"
                className="flex h-6 w-6 items-center justify-center rounded-md border"
                style={{
                  borderColor: 'var(--kt-border)',
                  color: 'var(--kt-text-muted)',
                }}
              >
                <X size={12} />
              </button>
            </div>
          )}

          {/* Pré-visualização e ações flutuantes do recorte na página */}
          {clipDraft && (
            <>
              <div
                className="pointer-events-none absolute z-28 rounded-sm border-2"
                style={{
                  left: `${clipDraft.pageBandRect.left}px`,
                  top: `${clipDraft.pageBandRect.top}px`,
                  width: `${clipDraft.pageBandRect.width}px`,
                  height: `${clipDraft.pageBandRect.height}px`,
                  borderColor: 'var(--kt-accent)',
                  backgroundColor:
                    'color-mix(in srgb, var(--kt-accent) 14%, transparent)',
                }}
              />
              <div
                role="region"
                aria-label="Opções do recorte"
                onPointerDown={(e) => e.stopPropagation()}
                className="pointer-events-auto absolute z-35 flex flex-wrap items-center gap-1 rounded-xl border p-1.5 shadow-xl"
                style={{
                  left: `${Math.max(
                    8,
                    Math.min(
                      totalBandWidth - 360,
                      clipDraft.pageBandRect.left,
                    ),
                  )}px`,
                  top: `${
                    clipDraft.pageBandRect.top +
                      clipDraft.pageBandRect.height +
                      48 <
                    pageHeightPx
                      ? clipDraft.pageBandRect.top +
                        clipDraft.pageBandRect.height +
                        8
                      : Math.max(8, clipDraft.pageBandRect.top - 44)
                  }px`,
                  backgroundColor: 'var(--kt-surface)',
                  borderColor: 'var(--kt-border)',
                  color: 'var(--kt-text)',
                }}
              >
                {readOnly ? (
                  <>
                    {linkPickTargetMode === 'region' && onPickLinkTarget ? (
                      <button
                        type="button"
                        data-testid={`confirm-region-target-${pageNumber}`}
                        onClick={() => {
                          const anchor: PdfAnchorRecord = {
                            id: makeId('anc'),
                            pageNumber,
                            rects: [clipDraft.normRect],
                            excerpt: clipDraft.excerptText.trim() || undefined,
                            createdAt: Date.now(),
                          };
                          onPickLinkTarget(
                            {
                              bookHash,
                              pageNumber,
                              itemType: 'pdf-anchor',
                              itemId: anchor.id,
                            },
                            clipDraft.excerptText.trim() ||
                              `Região na p.${pageNumber}`,
                            anchor,
                          );
                          setClipDraft(null);
                        }}
                        className="flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold"
                        style={{
                          backgroundColor: 'var(--kt-accent)',
                          color: 'var(--kt-accent-contrast)',
                        }}
                      >
                        <Link2 size={11} />
                        <span>Marcar região como destino</span>
                      </button>
                    ) : (
                      <>
                        <div
                          onPointerDown={handleStartDragClipToMargin}
                          title="Arraste e solte sobre o painel ESTUDO"
                          className="flex cursor-grab items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium active:cursor-grabbing"
                          style={{
                            borderColor: 'var(--kt-border)',
                            backgroundColor: 'var(--kt-surface-elevated)',
                          }}
                        >
                          <GripHorizontal size={12} />
                          <span>Arrastar p/ Estudo</span>
                        </div>

                        {onSendClipToStudy && (
                          <button
                            type="button"
                            data-testid={`send-clip-image-to-study-${pageNumber}`}
                            onClick={() => {
                              const draftSnapshot = clipDraft;
                              setClipDraft(null);
                              void (async () => {
                                try {
                                  const imageData =
                                    await captureClipImageFromPage({
                                      pdf,
                                      pageNumber,
                                      normRect: draftSnapshot.normRect,
                                      rotation: layout.rotation,
                                    });
                                  await onSendClipToStudy({
                                    sourceBookHash: bookHash,
                                    sourcePageNumber: pageNumber,
                                    normRect: draftSnapshot.normRect,
                                    excerptText: draftSnapshot.excerptText,
                                    mode: 'image',
                                    imageData,
                                  });
                                } catch {
                                  // Silencioso se o recorte falhar
                                }
                              })();
                            }}
                            className="flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium"
                            style={{
                              borderColor: 'var(--kt-accent)',
                              backgroundColor:
                                'color-mix(in srgb, var(--kt-accent) 14%, transparent)',
                            }}
                          >
                            <Send size={11} />
                            <span>Enviar imagem p/ Estudo</span>
                          </button>
                        )}

                        {onSendClipToStudy &&
                          clipDraft.excerptText.trim().length > 0 && (
                            <button
                              type="button"
                              data-testid={`send-clip-text-to-study-${pageNumber}`}
                              onClick={() => {
                                void onSendClipToStudy({
                                  sourceBookHash: bookHash,
                                  sourcePageNumber: pageNumber,
                                  normRect: clipDraft.normRect,
                                  excerptText: clipDraft.excerptText,
                                  mode: 'text',
                                });
                                setClipDraft(null);
                              }}
                              className="flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium"
                              style={{
                                borderColor: 'var(--kt-border)',
                                backgroundColor: 'var(--kt-surface-elevated)',
                              }}
                            >
                              <FileText size={11} />
                              <span>Enviar texto p/ Estudo</span>
                            </button>
                          )}

                        {onCreateLinkFromItem && (
                          <button
                            type="button"
                            onClick={() => {
                              const anchor: PdfAnchorRecord = {
                                id: makeId('anc'),
                                pageNumber,
                                rects: [clipDraft.normRect],
                                excerpt:
                                  clipDraft.excerptText.trim() || undefined,
                                createdAt: Date.now(),
                              };
                              onCreateLinkFromItem(
                                {
                                  bookHash,
                                  pageNumber,
                                  itemType: 'pdf-anchor',
                                  itemId: anchor.id,
                                },
                                clipDraft.excerptText.trim() ||
                                  `Região na p.${pageNumber}`,
                                anchor,
                              );
                              setClipDraft(null);
                            }}
                            className="flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium"
                            style={{
                              borderColor: 'var(--kt-border)',
                              backgroundColor: 'var(--kt-surface-elevated)',
                            }}
                          >
                            <Link2 size={11} />
                            <span>Criar ligação</span>
                          </button>
                        )}
                      </>
                    )}
                  </>
                ) : (
                  <>
                    <div
                      onPointerDown={handleStartDragClipToMargin}
                      title="Arraste para soltar na margem esquerda ou direita"
                      className="flex cursor-grab items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium active:cursor-grabbing"
                      style={{
                        borderColor: 'var(--kt-border)',
                        backgroundColor: 'var(--kt-surface-elevated)',
                      }}
                    >
                      <GripHorizontal size={12} />
                      <span>Arrastar</span>
                    </div>

                    <button
                      type="button"
                      disabled={isCreatingClip}
                      onClick={() =>
                        void placeClipBlockInMargin({
                          normRect: clipDraft.normRect,
                          excerptText: clipDraft.excerptText,
                          mode: 'image',
                          targetZone: 'left',
                          pageBandTop: clipDraft.pageBandRect.top,
                        })
                      }
                      className="flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium"
                      style={{
                        borderColor: 'var(--kt-border)',
                        backgroundColor: 'var(--kt-surface-elevated)',
                      }}
                    >
                      <ArrowLeft size={11} />
                      <span>Margem esq.</span>
                    </button>

                    <button
                      type="button"
                      disabled={isCreatingClip}
                      onClick={() =>
                        void placeClipBlockInMargin({
                          normRect: clipDraft.normRect,
                          excerptText: clipDraft.excerptText,
                          mode: 'image',
                          targetZone: 'right',
                          pageBandTop: clipDraft.pageBandRect.top,
                        })
                      }
                      className="flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium"
                      style={{
                        borderColor: 'var(--kt-border)',
                        backgroundColor: 'var(--kt-surface-elevated)',
                      }}
                    >
                      <span>Margem dir.</span>
                      <ArrowRight size={11} />
                    </button>

                    {clipDraft.excerptText.trim().length > 0 && (
                      <button
                        type="button"
                        disabled={isCreatingClip}
                        onClick={() =>
                          void placeClipBlockInMargin({
                            normRect: clipDraft.normRect,
                            excerptText: clipDraft.excerptText,
                            mode: 'text',
                            targetZone: 'right',
                            pageBandTop: clipDraft.pageBandRect.top,
                          })
                        }
                        className="flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-semibold"
                        style={{
                          borderColor: 'var(--kt-accent)',
                          backgroundColor:
                            'color-mix(in srgb, var(--kt-accent) 16%, transparent)',
                        }}
                      >
                        <FileText size={11} />
                        <span>Inserir como texto</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        const anchor: PdfAnchorRecord = {
                          id: makeId('anc'),
                          pageNumber,
                          rects: [clipDraft.normRect],
                          excerpt: clipDraft.excerptText.trim() || undefined,
                          createdAt: Date.now(),
                        };
                        onCreatePdfAnchor(pageNumber, anchor);
                        setClipDraft(null);
                      }}
                      title="Marcar trecho na página para ligar a blocos"
                      className="flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium"
                      style={{
                        borderColor: 'var(--kt-border)',
                        backgroundColor: 'var(--kt-surface-elevated)',
                      }}
                    >
                      <BookmarkPlus size={11} />
                      <span>Marcar trecho</span>
                    </button>

                    {onCreateLinkFromItem && (
                      <button
                        type="button"
                        onClick={() => {
                          const anchor: PdfAnchorRecord = {
                            id: makeId('anc'),
                            pageNumber,
                            rects: [clipDraft.normRect],
                            excerpt: clipDraft.excerptText.trim() || undefined,
                            createdAt: Date.now(),
                          };
                          onCreateLinkFromItem(
                            {
                              bookHash,
                              pageNumber,
                              itemType: 'pdf-anchor',
                              itemId: anchor.id,
                            },
                            clipDraft.excerptText.trim() ||
                              `Trecho na p.${pageNumber}`,
                            anchor,
                          );
                          setClipDraft(null);
                        }}
                        className="flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium"
                        style={{
                          borderColor: 'var(--kt-accent)',
                          backgroundColor: 'var(--kt-surface-elevated)',
                        }}
                      >
                        <Link2 size={11} />
                        <span>Criar ligação</span>
                      </button>
                    )}
                  </>
                )}

                <button
                  type="button"
                  onClick={() => setClipDraft(null)}
                  aria-label="Cancelar recorte"
                  className="flex h-6 w-6 items-center justify-center rounded-md border"
                  style={{
                    borderColor: 'var(--kt-border)',
                    color: 'var(--kt-text-muted)',
                  }}
                >
                  <X size={12} />
                </button>
              </div>
            </>
          )}

          {/* Cursor de precisão personalizável e adaptativo ao tema para mesa digitalizadora */}
          {canEditAnnotations && (
            <div
              ref={cursorRef}
              aria-hidden="true"
              className="pointer-events-none absolute top-0 left-0 z-30 opacity-0"
              style={{ willChange: 'transform' }}
            >
              <div className="-translate-x-1/2 -translate-y-1/2">
                <DrawingCursorSvg
                  variant={
                    activeTool === 'eraser-stroke' ||
                    activeTool === 'eraser-area'
                      ? 'eraser'
                      : 'drawing'
                  }
                  cursorStyle={penSettings.cursor.style}
                  size={
                    activeTool === 'eraser-stroke' ||
                    activeTool === 'eraser-area'
                      ? penSettings.eraserRadius * 2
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
          )}
        </>
      )}
    </div>
  );
};
