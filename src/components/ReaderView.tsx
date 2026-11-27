import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Columns2,
  FileText,
  Maximize2,
  Minimize2,
  PenTool,
  RotateCw,
  Settings,
  SlidersHorizontal,
  SunMoon,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  destroyPdfDocument,
  openPdfDocument,
  type PdfDocument,
} from '../pdf/pdfEngine';
import { getAutoSaveIntervalMs } from '../core/annotations';
import {
  clampPdfZoom,
  computePinchZoom,
  computeScrollForFocalPoint,
  computeWheelZoomFactor,
  MAX_PDF_ZOOM,
  MIN_PDF_ZOOM,
  type FocalPointAnchor,
} from '../core/zoom';
import {
  loadPageAnnotation,
  loadPdfBuffer,
  savePageAnnotation,
} from '../storage/db';
import type {
  AppSettings,
  AppTheme,
  BookReadingState,
  BookRecord,
  DrawingTool,
  MarginPattern,
  PageAnnotationRecord,
  PageAppearance,
  PageAppearanceConfig,
  PenAndMarginSettings,
  PenPreset,
  StrokeRecord,
  ZoomMode,
} from '../types/ktava';
import { AnnotatedPageBand } from './AnnotatedPageBand';
import { AnnotationToolbar } from './AnnotationToolbar';
import { RadialToolMenu } from './RadialToolMenu';

interface ReaderViewProps {
  openTabs: BookRecord[];
  activeBook: BookRecord;
  settings: AppSettings;
  effectiveTheme: AppTheme;
  onSelectTab: (contentHash: string) => void;
  onCloseTab: (contentHash: string) => void;
  onBackToLibrary: () => void;
  onUpdateBookReadingState: (
    contentHash: string,
    readingState: BookReadingState,
  ) => void;
  onUpdateSettings: (next: AppSettings) => void;
  onOpenSettings: () => void;
  onOpenPenTest: () => void;
  onReimportRequest: () => void;
}

interface PageSize {
  width: number;
  height: number;
}

interface HistoryEntry {
  pageNumber: number;
  before: StrokeRecord[];
  after: StrokeRecord[];
}

function createEmptyPageAnnotation(
  contentHash: string,
  pageNumber: number,
): PageAnnotationRecord {
  return {
    contentHash,
    pageNumber,
    strokes: [],
    blocks: [],
    pdfAnchors: [],
    updatedAt: 0,
  };
}

export const ReaderView: React.FC<ReaderViewProps> = ({
  openTabs,
  activeBook,
  settings,
  effectiveTheme,
  onSelectTab,
  onCloseTab,
  onBackToLibrary,
  onUpdateBookReadingState,
  onUpdateSettings,
  onOpenSettings,
  onOpenPenTest,
  onReimportRequest,
}) => {
  const [pdfDoc, setPdfDoc] = useState<PdfDocument | null>(null);
  const [loadStatus, setLoadStatus] = useState<
    'loading' | 'ready' | 'needs-permission' | 'error'
  >('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pendingHandle, setPendingHandle] = useState<FileSystemFileHandle | null>(
    null,
  );

  const [readingState, setReadingState] = useState<BookReadingState>(
    activeBook.readingState,
  );
  const [pageInput, setPageInput] = useState<string>(
    String(activeBook.readingState.currentPage),
  );
  const [pageSizes, setPageSizes] = useState<Record<number, PageSize>>({});
  const [defaultPageSize, setDefaultPageSize] = useState<PageSize>({
    width: 595,
    height: 842,
  });
  const [viewportBounds, setViewportBounds] = useState<{
    width: number;
    height: number;
  }>({ width: 960, height: 720 });
  const [showAppearancePopover, setShowAppearancePopover] = useState(false);
  const [isToolbarOverlayOpen, setIsToolbarOverlayOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Estado de anotação (Etapa 2)
  const [activeTool, setActiveTool] = useState<DrawingTool>('pen');
  const [radialMenuPos, setRadialMenuPos] = useState<{
    x: number;
    y: number;
  } | null>(null);
  const [selectedSelection, setSelectedSelection] = useState<{
    pageNumber: number;
    ids: string[];
  }>({ pageNumber: 1, ids: [] });
  const [pageAnnotations, setPageAnnotations] = useState<
    Record<number, PageAnnotationRecord>
  >({});
  const [undoStack, setUndoStack] = useState<HistoryEntry[]>([]);
  const [redoStack, setRedoStack] = useState<HistoryEntry[]>([]);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const hasRestoredScrollRef = useRef(false);
  const readingStateRef = useRef(readingState);
  readingStateRef.current = readingState;

  const pageAnnotationsRef = useRef<Record<number, PageAnnotationRecord>>({});
  const dirtyPagesRef = useRef<Set<number>>(new Set());
  const saveTimerRef = useRef<number | null>(null);
  const lastPenTimestampRef = useRef<number>(0);
  const autoSaveIntervalRef = useRef(settings.penAndMargin.autoSaveInterval);
  autoSaveIntervalRef.current = settings.penAndMargin.autoSaveInterval;

  const effectiveScaleRef = useRef<number>(1);
  const pendingTargetZoomRef = useRef<number | null>(null);
  const pendingFocalZoomRef = useRef<FocalPointAnchor | null>(null);
  const isPinchZoomingRef = useRef<boolean>(false);

  // Sincroniza estado ao trocar de aba
  useEffect(() => {
    setReadingState(activeBook.readingState);
    setPageInput(String(activeBook.readingState.currentPage));
    hasRestoredScrollRef.current = false;
    pageAnnotationsRef.current = {};
    dirtyPagesRef.current.clear();
    setPageAnnotations({});
    setUndoStack([]);
    setRedoStack([]);
    setSelectedSelection({
      pageNumber: activeBook.readingState.currentPage,
      ids: [],
    });
    setRadialMenuPos(null);
    setHasUnsavedChanges(false);
  }, [activeBook.contentHash]);

  // Carrega o PDF ativo do handle/OPFS/IDB
  useEffect(() => {
    let cancelled = false;
    let loadedDoc: PdfDocument | null = null;

    setLoadStatus('loading');
    setLoadError(null);
    setPendingHandle(null);
    setPdfDoc(null);
    setPageSizes({});

    (async () => {
      try {
        const result = await loadPdfBuffer(activeBook);
        if (cancelled) return;
        if (result.needsPermission && result.handle) {
          setPendingHandle(result.handle);
          setLoadStatus('needs-permission');
          return;
        }
        if (!result.buffer) {
          setLoadError(result.error ?? 'Arquivo PDF não encontrado.');
          setLoadStatus('error');
          return;
        }
        const doc = await openPdfDocument(result.buffer);
        if (cancelled) {
          await destroyPdfDocument(doc);
          return;
        }
        loadedDoc = doc;
        const firstPage = await doc.getPage(1);
        const vp = firstPage.getViewport({ scale: 1 });
        if (cancelled) return;
        setDefaultPageSize({ width: vp.width, height: vp.height });
        setPageSizes({ 1: { width: vp.width, height: vp.height } });
        setPdfDoc(doc);
        setLoadStatus('ready');
      } catch (err) {
        if (!cancelled) {
          setLoadError(
            err instanceof Error ? err.message : 'Erro ao abrir o arquivo PDF.',
          );
          setLoadStatus('error');
        }
      }
    })();

    return () => {
      cancelled = true;
      if (loadedDoc) {
        void destroyPdfDocument(loadedDoc);
      }
    };
  }, [activeBook.contentHash]);

  const handleRequestFilePermission = async () => {
    if (!pendingHandle) return;
    try {
      const api = pendingHandle as FileSystemFileHandle & {
        requestPermission?: (desc: { mode: 'read' }) => Promise<PermissionState>;
      };
      const perm = api.requestPermission
        ? await api.requestPermission({ mode: 'read' })
        : 'granted';
      if (perm === 'granted') {
        const file = await pendingHandle.getFile();
        const buf = await file.arrayBuffer();
        const doc = await openPdfDocument(buf);
        const firstPage = await doc.getPage(1);
        const vp = firstPage.getViewport({ scale: 1 });
        setDefaultPageSize({ width: vp.width, height: vp.height });
        setPageSizes({ 1: { width: vp.width, height: vp.height } });
        setPdfDoc(doc);
        setLoadStatus('ready');
      }
    } catch {
      setLoadError('Permissão negada para ler o arquivo original.');
      setLoadStatus('error');
    }
  };

  // Mede o container de leitura para calcular "Ajustar à largura" e "Ajustar à página"
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const updateSize = () => {
      setViewportBounds({
        width: el.clientWidth,
        height: el.clientHeight,
      });
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [loadStatus]);

  // Monitora tela cheia
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Persiste posição de leitura automaticamente com debounce e ao desmontar
  useEffect(() => {
    const timer = window.setTimeout(() => {
      onUpdateBookReadingState(activeBook.contentHash, readingState);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [activeBook.contentHash, readingState]);

  useEffect(() => {
    const hash = activeBook.contentHash;
    return () => {
      onUpdateBookReadingState(hash, readingStateRef.current);
    };
  }, [activeBook.contentHash]);

  const effectiveScale = useMemo(() => {
    const refPage = pageSizes[readingState.currentPage] ?? defaultPageSize;
    const rotatedWidth =
      readingState.rotation === 90 || readingState.rotation === 270
        ? refPage.height
        : refPage.width;
    const rotatedHeight =
      readingState.rotation === 90 || readingState.rotation === 270
        ? refPage.width
        : refPage.height;

    if (readingState.zoomMode === 'fit-width') {
      const availW = Math.max(240, viewportBounds.width - 48);
      return Math.max(
        MIN_PDF_ZOOM,
        Math.min(MAX_PDF_ZOOM, availW / Math.max(1, rotatedWidth)),
      );
    }
    if (readingState.zoomMode === 'fit-page') {
      const availW = Math.max(240, viewportBounds.width - 48);
      const availH = Math.max(240, viewportBounds.height - 40);
      return Math.max(
        MIN_PDF_ZOOM,
        Math.min(
          MAX_PDF_ZOOM,
          availW / Math.max(1, rotatedWidth),
          availH / Math.max(1, rotatedHeight),
        ),
      );
    }
    return clampPdfZoom(readingState.zoom);
  }, [
    readingState.zoom,
    readingState.zoomMode,
    readingState.rotation,
    readingState.currentPage,
    pageSizes,
    defaultPageSize,
    viewportBounds,
  ]);
  effectiveScaleRef.current = effectiveScale;

  // Carrega dimensões reais das páginas vizinhas sob demanda (para livros de 1.000+ páginas com formatos mistos)
  useEffect(() => {
    if (!pdfDoc) return;
    let cancelled = false;
    const start = Math.max(1, readingState.currentPage - 3);
    const end = Math.min(pdfDoc.numPages, readingState.currentPage + 4);

    (async () => {
      const updates: Record<number, PageSize> = {};
      for (let p = start; p <= end; p++) {
        if (pageSizes[p]) continue;
        try {
          const page = await pdfDoc.getPage(p);
          const vp = page.getViewport({ scale: 1 });
          updates[p] = { width: vp.width, height: vp.height };
        } catch {
          // Ignorar página indisponível
        }
      }
      if (!cancelled && Object.keys(updates).length > 0) {
        setPageSizes((prev) => ({ ...prev, ...updates }));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [pdfDoc, readingState.currentPage]);

  const totalPages = pdfDoc?.numPages ?? activeBook.pageCount;

  const annotationMode = Boolean(readingState.annotationMode);
  const leftMarginRatio =
    readingState.leftMarginRatio ?? settings.penAndMargin.defaultLeftMarginRatio;
  const rightMarginRatio =
    readingState.rightMarginRatio ?? settings.penAndMargin.defaultRightMarginRatio;
  const marginPattern: MarginPattern =
    readingState.marginPattern ?? settings.penAndMargin.defaultMarginPattern;
  const marginBackgroundColor =
    readingState.marginBackgroundColor ??
    settings.penAndMargin.defaultMarginBackgroundColor;
  const isUiOverlayOpen =
    showAppearancePopover || isToolbarOverlayOpen || Boolean(radialMenuPos);

  // Carrega anotações das páginas próximas e libera memória de páginas distantes
  useEffect(() => {
    if (loadStatus !== 'ready' || !pdfDoc) return;
    let cancelled = false;
    const start = Math.max(1, readingState.currentPage - 3);
    const end = Math.min(totalPages, readingState.currentPage + 3);
    const bookHash = activeBook.contentHash;

    (async () => {
      const loaded: Record<number, PageAnnotationRecord> = {};
      for (let p = start; p <= end; p++) {
        if (pageAnnotationsRef.current[p]) continue;
        try {
          const rec = await loadPageAnnotation(bookHash, p);
          loaded[p] = rec;
        } catch {
          loaded[p] = createEmptyPageAnnotation(bookHash, p);
        }
      }
      if (cancelled) return;

      const nextCache: Record<number, PageAnnotationRecord> = {};
      let didEvict = false;
      for (const [keyStr, val] of Object.entries(pageAnnotationsRef.current)) {
        const pNum = Number(keyStr);
        if (
          Math.abs(pNum - readingState.currentPage) <= 8 ||
          dirtyPagesRef.current.has(pNum)
        ) {
          nextCache[pNum] = val;
        } else {
          didEvict = true;
        }
      }

      const hasNew = Object.keys(loaded).length > 0;
      if (hasNew || didEvict) {
        const merged = { ...nextCache, ...loaded };
        pageAnnotationsRef.current = merged;
        setPageAnnotations(merged);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [loadStatus, pdfDoc, activeBook.contentHash, readingState.currentPage, totalPages]);

  const flushPendingAnnotationSaves = useCallback(async (bookHash: string) => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const pages = Array.from(dirtyPagesRef.current);
    if (pages.length === 0) {
      setHasUnsavedChanges(false);
      return;
    }
    try {
      await Promise.all(
        pages.map((p) => {
          const rec = pageAnnotationsRef.current[p];
          if (!rec || rec.contentHash !== bookHash) return Promise.resolve();
          return savePageAnnotation(rec);
        }),
      );
      for (const p of pages) {
        dirtyPagesRef.current.delete(p);
      }
      setLastSavedAt(Date.now());
    } finally {
      if (dirtyPagesRef.current.size === 0) {
        setHasUnsavedChanges(false);
      }
    }
  }, []);

  const scheduleDirtySave = useCallback(
    (bookHash: string) => {
      const interval = autoSaveIntervalRef.current;
      const delayMs = getAutoSaveIntervalMs(interval);

      if (interval === 'instant') {
        if (saveTimerRef.current !== null) {
          window.clearTimeout(saveTimerRef.current);
        }
        saveTimerRef.current = window.setTimeout(() => {
          saveTimerRef.current = null;
          void flushPendingAnnotationSaves(bookHash);
        }, delayMs);
        return;
      }

      // Em intervalos de 5/10/15 min, mantém o temporizador iniciado na primeira edição pendente
      if (saveTimerRef.current === null) {
        saveTimerRef.current = window.setTimeout(() => {
          saveTimerRef.current = null;
          void flushPendingAnnotationSaves(bookHash);
        }, delayMs);
      }
    },
    [flushPendingAnnotationSaves],
  );

  // Ao alterar a frequência de salvamento, aplica imediatamente às pendências
  useEffect(() => {
    if (dirtyPagesRef.current.size === 0) return;
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (settings.penAndMargin.autoSaveInterval === 'instant') {
      void flushPendingAnnotationSaves(activeBook.contentHash);
    } else {
      scheduleDirtySave(activeBook.contentHash);
    }
  }, [
    settings.penAndMargin.autoSaveInterval,
    activeBook.contentHash,
    flushPendingAnnotationSaves,
    scheduleDirtySave,
  ]);

  // Salva imediatamente anotações pendentes ao trocar de livro, ocultar aba ou fechar janela
  useEffect(() => {
    const bookHash = activeBook.contentHash;
    const onVisibility = () => {
      if (document.visibilityState === 'hidden' && dirtyPagesRef.current.size > 0) {
        void flushPendingAnnotationSaves(bookHash);
      }
    };
    const onPageHide = () => {
      if (dirtyPagesRef.current.size > 0) {
        void flushPendingAnnotationSaves(bookHash);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      const dirty = Array.from(dirtyPagesRef.current);
      if (dirty.length > 0) {
        const snapshot = pageAnnotationsRef.current;
        for (const p of dirty) {
          const rec = snapshot[p];
          if (rec && rec.contentHash === bookHash) {
            void savePageAnnotation(rec);
          }
        }
        dirtyPagesRef.current.clear();
      }
    };
  }, [activeBook.contentHash, flushPendingAnnotationSaves]);

  const applyStrokesUpdate = useCallback(
    (pageNumber: number, nextStrokes: StrokeRecord[]) => {
      const existing =
        pageAnnotationsRef.current[pageNumber] ??
        createEmptyPageAnnotation(activeBook.contentHash, pageNumber);
      const updated: PageAnnotationRecord = {
        ...existing,
        strokes: nextStrokes,
        updatedAt: Date.now(),
      };
      const nextCache = {
        ...pageAnnotationsRef.current,
        [pageNumber]: updated,
      };
      pageAnnotationsRef.current = nextCache;
      setPageAnnotations(nextCache);
      dirtyPagesRef.current.add(pageNumber);
      if (autoSaveIntervalRef.current !== 'instant') {
        setHasUnsavedChanges(true);
      }
      scheduleDirtySave(activeBook.contentHash);
    },
    [activeBook.contentHash, scheduleDirtySave],
  );

  const handleCommitStrokesChange = useCallback(
    (pageNumber: number, nextStrokes: StrokeRecord[]) => {
      const prev =
        pageAnnotationsRef.current[pageNumber]?.strokes ?? [];
      setUndoStack((stack) => {
        const next = [...stack, { pageNumber, before: prev, after: nextStrokes }];
        return next.length > 50 ? next.slice(next.length - 50) : next;
      });
      setRedoStack([]);
      applyStrokesUpdate(pageNumber, nextStrokes);
    },
    [applyStrokesUpdate],
  );

  const handleUndo = useCallback(() => {
    setUndoStack((stack) => {
      if (stack.length === 0) return stack;
      const entry = stack[stack.length - 1];
      setRedoStack((r) => [...r, entry]);
      applyStrokesUpdate(entry.pageNumber, entry.before);
      setSelectedSelection({ pageNumber: entry.pageNumber, ids: [] });
      return stack.slice(0, -1);
    });
  }, [applyStrokesUpdate]);

  const handleRedo = useCallback(() => {
    setRedoStack((stack) => {
      if (stack.length === 0) return stack;
      const entry = stack[stack.length - 1];
      setUndoStack((u) => [...u, entry].slice(-50));
      applyStrokesUpdate(entry.pageNumber, entry.after);
      setSelectedSelection({ pageNumber: entry.pageNumber, ids: [] });
      return stack.slice(0, -1);
    });
  }, [applyStrokesUpdate]);

  const handleDeleteSelection = useCallback(() => {
    if (selectedSelection.ids.length === 0) return;
    const current =
      pageAnnotationsRef.current[selectedSelection.pageNumber]?.strokes ?? [];
    const remaining = current.filter(
      (st) => !selectedSelection.ids.includes(st.id),
    );
    handleCommitStrokesChange(selectedSelection.pageNumber, remaining);
    setSelectedSelection({ pageNumber: selectedSelection.pageNumber, ids: [] });
  }, [selectedSelection, handleCommitStrokesChange]);

  const handleSelectStrokes = useCallback((pageNumber: number, ids: string[]) => {
    setSelectedSelection({ pageNumber, ids });
  }, []);

  const updatePenSettings = useCallback(
    (patch: Partial<PenAndMarginSettings>) => {
      onUpdateSettings({
        ...settings,
        penAndMargin: {
          ...settings.penAndMargin,
          ...patch,
        },
      });
    },
    [settings, onUpdateSettings],
  );

  const handleUpdatePreset = useCallback(
    (index: 0 | 1 | 2, patch: Partial<PenPreset>) => {
      const nextPresets = [...settings.penAndMargin.penPresets] as [
        PenPreset,
        PenPreset,
        PenPreset,
      ];
      nextPresets[index] = { ...nextPresets[index], ...patch };
      updatePenSettings({ penPresets: nextPresets });
    },
    [settings.penAndMargin.penPresets, updatePenSettings],
  );

  // Atalhos de teclado no modo de anotação (Ctrl+Z, Ctrl+Y, Delete, 1-3, teclas configuráveis)
  useEffect(() => {
    if (!annotationMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (document.querySelector('[role="dialog"]')) return;

      const mod = e.ctrlKey || e.metaKey;
      const lower = e.key.toLowerCase();

      if (mod && lower === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
        return;
      }
      if ((mod && lower === 'y') || (mod && e.shiftKey && lower === 'z')) {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (
        (e.key === 'Delete' || e.key === 'Backspace') &&
        selectedSelection.ids.length > 0
      ) {
        e.preventDefault();
        handleDeleteSelection();
        return;
      }
      if (mod || e.altKey) return;

      if (e.key === '1' || e.key === '2' || e.key === '3') {
        const idx = (Number(e.key) - 1) as 0 | 1 | 2;
        updatePenSettings({ activePresetIndex: idx });
        setActiveTool('pen');
        return;
      }

      const sc = settings.penAndMargin.shortcuts;
      if (lower === sc.pen.toLowerCase()) setActiveTool('pen');
      else if (lower === sc.highlighter.toLowerCase()) setActiveTool('highlighter');
      else if (lower === sc.eraser.toLowerCase()) setActiveTool('eraser-stroke');
      else if (lower === sc.lasso.toLowerCase()) setActiveTool('lasso');
      else if (lower === sc.pan.toLowerCase()) setActiveTool('pan');
      else if (lower === sc.line.toLowerCase()) setActiveTool('line');
      else if (lower === sc.rect.toLowerCase()) setActiveTool('rect');
      else if (lower === sc.ellipse.toLowerCase()) setActiveTool('ellipse');
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    annotationMode,
    handleUndo,
    handleRedo,
    handleDeleteSelection,
    selectedSelection.ids.length,
    settings.penAndMargin.shortcuts,
    updatePenSettings,
  ]);

  const getPageDisplayDimensions = useCallback(
    (pageNum: number) => {
      const base = pageSizes[pageNum] ?? defaultPageSize;
      const isRotated =
        readingState.rotation === 90 || readingState.rotation === 270;
      const w = (isRotated ? base.height : base.width) * effectiveScale;
      const h = (isRotated ? base.width : base.height) * effectiveScale;
      return { width: w, height: h };
    },
    [pageSizes, defaultPageSize, readingState.rotation, effectiveScale],
  );

  // Centraliza horizontalmente sobre a página ao ativar o modo de anotação
  const toggleAnnotationMode = useCallback(() => {
    setReadingState((prev) => {
      const nextMode = !prev.annotationMode;
      if (nextMode) {
        window.requestAnimationFrame(() => {
          const container = scrollContainerRef.current;
          if (!container) return;
          if (container.scrollWidth > container.clientWidth) {
            const dims = getPageDisplayDimensions(prev.currentPage);
            const leftW = Math.round(
              dims.width *
                (prev.leftMarginRatio ??
                  settings.penAndMargin.defaultLeftMarginRatio),
            );
            const targetScrollLeft =
              leftW - Math.max(0, (container.clientWidth - dims.width) / 2);
            container.scrollLeft = Math.max(0, targetScrollLeft);
          }
        });
      } else {
        setSelectedSelection({ pageNumber: prev.currentPage, ids: [] });
        setRadialMenuPos(null);
      }
      return { ...prev, annotationMode: nextMode };
    });
  }, [
    getPageDisplayDimensions,
    settings.penAndMargin.defaultLeftMarginRatio,
  ]);

  // Restaura posição exata ao abrir o livro
  useEffect(() => {
    if (loadStatus !== 'ready' || !pdfDoc || hasRestoredScrollRef.current) return;
    hasRestoredScrollRef.current = true;
    if (readingState.viewMode === 'continuous') {
      const container = scrollContainerRef.current;
      const targetEl = container?.querySelector(
        `[data-page-number="${readingState.currentPage}"]`,
      ) as HTMLElement | null;
      if (container && targetEl) {
        container.scrollTop = Math.max(0, targetEl.offsetTop - 16);
      }
    }
  }, [loadStatus, pdfDoc]);

  // Sincroniza posição de rolagem ao alternar entre rolagem contínua e página única
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container || loadStatus !== 'ready') return;
    if (readingState.viewMode === 'single') {
      container.scrollTop = 0;
    } else {
      const targetEl = container.querySelector(
        `[data-page-number="${readingState.currentPage}"]`,
      ) as HTMLElement | null;
      if (targetEl) {
        container.scrollTop = Math.max(0, targetEl.offsetTop - 16);
      }
    }
  }, [readingState.viewMode, loadStatus]);

  const jumpToPage = useCallback(
    (rawPage: number) => {
      const clamped = Math.max(1, Math.min(totalPages, Math.floor(rawPage)));
      setReadingState((prev) => ({ ...prev, currentPage: clamped }));
      setPageInput(String(clamped));
      const container = scrollContainerRef.current;
      if (!container) return;
      if (readingStateRef.current.viewMode === 'continuous') {
        const targetEl = container.querySelector(
          `[data-page-number="${clamped}"]`,
        ) as HTMLElement | null;
        if (targetEl) {
          container.scrollTop = Math.max(0, targetEl.offsetTop - 16);
        }
      } else {
        container.scrollTop = 0;
      }
    },
    [totalPages],
  );

  // Atualiza página atual conforme o usuário rola no modo contínuo
  const handleScroll = () => {
    if (readingState.viewMode !== 'continuous') return;
    const container = scrollContainerRef.current;
    if (!container) return;

    const midY = container.scrollTop + container.clientHeight * 0.35;
    const pageEls = container.querySelectorAll<HTMLElement>('[data-page-number]');
    let detected = readingState.currentPage;
    for (const el of pageEls) {
      const top = el.offsetTop;
      const bottom = top + el.offsetHeight;
      if (midY >= top && midY <= bottom + 20) {
        detected = Number(el.dataset.pageNumber);
        break;
      }
    }
    const maxScroll = Math.max(1, container.scrollHeight - container.clientHeight);
    const ratio = container.scrollTop / maxScroll;

    if (detected !== readingState.currentPage) {
      setPageInput(String(detected));
    }
    setReadingState((prev) => ({
      ...prev,
      currentPage: detected,
      scrollTopRatio: ratio,
    }));
  };

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement && rootRef.current) {
        await rootRef.current.requestFullscreen();
      } else if (document.fullscreenElement) {
        await document.exitFullscreen();
      }
    } catch {
      // Navegador pode restringir tela cheia fora de contexto permitido
    }
  };

  // Mantém o ponto focal sob o cursor ou entre os dois dedos após atualizar o zoom
  useLayoutEffect(() => {
    pendingTargetZoomRef.current = null;
    const anchor = pendingFocalZoomRef.current;
    if (!anchor) return;
    pendingFocalZoomRef.current = null;

    const container = scrollContainerRef.current;
    if (!container) return;
    const bandEl = container.querySelector<HTMLElement>(
      `[data-band-page="${anchor.pageNumber}"]`,
    );
    if (!bandEl) return;

    const containerRect = container.getBoundingClientRect();
    const bandRect = bandEl.getBoundingClientRect();
    const bandContentLeft =
      bandRect.left - containerRect.left + container.scrollLeft;
    const bandContentTop =
      bandRect.top - containerRect.top + container.scrollTop;

    const { scrollLeft, scrollTop } = computeScrollForFocalPoint({
      bandContentLeft,
      bandContentTop,
      bandWidth: bandRect.width,
      bandHeight: bandRect.height,
      fx: anchor.fx,
      fy: anchor.fy,
      vx: anchor.vx,
      vy: anchor.vy,
    });
    container.scrollLeft = scrollLeft;
    container.scrollTop = scrollTop;
  }, [effectiveScale, readingState.viewMode, readingState.rotation]);

  // Zoom por scroll do mouse e gesto de pinça/espalhamento com dois dedos no touch dentro da área de visualização
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container || loadStatus !== 'ready' || !pdfDoc) return;

    const captureFocalAnchor = (
      clientX: number,
      clientY: number,
    ): FocalPointAnchor | null => {
      const bands = container.querySelectorAll<HTMLElement>('[data-band-page]');
      let bestBand: HTMLElement | null = null;
      let bestDist = Infinity;

      for (const band of bands) {
        const r = band.getBoundingClientRect();
        if (clientY >= r.top && clientY <= r.bottom) {
          bestBand = band;
          break;
        }
        const dist = clientY < r.top ? r.top - clientY : clientY - r.bottom;
        if (dist < bestDist) {
          bestDist = dist;
          bestBand = band;
        }
      }
      if (!bestBand) return null;

      const pageNum = Number(bestBand.dataset.bandPage);
      if (!Number.isFinite(pageNum) || pageNum <= 0) return null;

      const bandRect = bestBand.getBoundingClientRect();
      const containerRect = container.getBoundingClientRect();
      return {
        pageNumber: pageNum,
        fx: (clientX - bandRect.left) / Math.max(1, bandRect.width),
        fy: (clientY - bandRect.top) / Math.max(1, bandRect.height),
        vx: clientX - containerRect.left,
        vy: clientY - containerRect.top,
      };
    };

    const queueZoomTo = (
      nextZoom: number,
      focalClientX: number,
      focalClientY: number,
      fixedAnchor?: FocalPointAnchor | null,
    ) => {
      const containerRect = container.getBoundingClientRect();
      const vx = focalClientX - containerRect.left;
      const vy = focalClientY - containerRect.top;

      if (fixedAnchor) {
        pendingFocalZoomRef.current = { ...fixedAnchor, vx, vy };
      } else if (pendingFocalZoomRef.current) {
        pendingFocalZoomRef.current = {
          ...pendingFocalZoomRef.current,
          vx,
          vy,
        };
      } else {
        const anchor = captureFocalAnchor(focalClientX, focalClientY);
        if (anchor) {
          pendingFocalZoomRef.current = anchor;
        }
      }

      const currentTarget =
        pendingTargetZoomRef.current ?? effectiveScaleRef.current;
      if (Math.abs(nextZoom - currentTarget) < 0.0005) return;

      pendingTargetZoomRef.current = nextZoom;
      setReadingState((prev) => ({
        ...prev,
        zoom: nextZoom,
        zoomMode: 'custom',
      }));
    };

    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      if (e.deltaY === 0) return;
      e.preventDefault();

      const baseScale = pendingTargetZoomRef.current ?? effectiveScaleRef.current;
      const factor = computeWheelZoomFactor(e.deltaY, e.deltaMode, e.ctrlKey);
      const nextZoom = clampPdfZoom(baseScale * factor);
      if (Math.abs(nextZoom - baseScale) < 0.0005) return;

      queueZoomTo(nextZoom, e.clientX, e.clientY);
    };

    let touchEventsActive = false;
    let pinchSession: {
      initialDist: number;
      initialScale: number;
      anchor: FocalPointAnchor | null;
    } | null = null;
    const activeTouchPointers = new Map<number, { x: number; y: number }>();

    const startPinchSession = (
      p0: { x: number; y: number },
      p1: { x: number; y: number },
    ) => {
      const dist = Math.hypot(p1.x - p0.x, p1.y - p0.y);
      const midX = (p0.x + p1.x) / 2;
      const midY = (p0.y + p1.y) / 2;
      pinchSession = {
        initialDist: Math.max(10, dist),
        initialScale: pendingTargetZoomRef.current ?? effectiveScaleRef.current,
        anchor: captureFocalAnchor(midX, midY),
      };
      isPinchZoomingRef.current = true;
      container.dispatchEvent(new CustomEvent('ktava-pinch-start'));
    };

    const updatePinchSession = (
      p0: { x: number; y: number },
      p1: { x: number; y: number },
    ) => {
      if (!pinchSession) return;
      const dist = Math.hypot(p1.x - p0.x, p1.y - p0.y);
      const midX = (p0.x + p1.x) / 2;
      const midY = (p0.y + p1.y) / 2;
      const nextZoom = computePinchZoom(
        pinchSession.initialScale,
        pinchSession.initialDist,
        dist,
      );
      queueZoomTo(nextZoom, midX, midY, pinchSession.anchor);
    };

    const onTouchStart = (e: TouchEvent) => {
      touchEventsActive = e.touches.length > 0;
      if (e.touches.length >= 2) {
        e.preventDefault();
        if (e.touches.length === 2) {
          startPinchSession(
            { x: e.touches[0].clientX, y: e.touches[0].clientY },
            { x: e.touches[1].clientX, y: e.touches[1].clientY },
          );
        }
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length >= 2) {
        e.preventDefault();
        if (e.touches.length === 2) {
          const p0 = { x: e.touches[0].clientX, y: e.touches[0].clientY };
          const p1 = { x: e.touches[1].clientX, y: e.touches[1].clientY };
          if (!pinchSession) {
            startPinchSession(p0, p1);
          } else {
            updatePinchSession(p0, p1);
          }
        }
      }
    };

    const onTouchEndOrCancel = (e: TouchEvent) => {
      if (e.touches.length < 2) {
        pinchSession = null;
      }
      if (e.touches.length === 0) {
        touchEventsActive = false;
        isPinchZoomingRef.current = false;
      }
    };

    const onPointerDownCapture = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') return;
      activeTouchPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (!touchEventsActive && activeTouchPointers.size === 2) {
        const pts = Array.from(activeTouchPointers.values());
        startPinchSession(pts[0], pts[1]);
      }
    };

    const onPointerMoveCapture = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') return;
      if (!activeTouchPointers.has(e.pointerId)) return;
      activeTouchPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (!touchEventsActive && activeTouchPointers.size === 2) {
        const pts = Array.from(activeTouchPointers.values());
        if (!pinchSession) {
          startPinchSession(pts[0], pts[1]);
        } else {
          updatePinchSession(pts[0], pts[1]);
        }
      }
    };

    const onPointerEndCapture = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') return;
      activeTouchPointers.delete(e.pointerId);
      if (activeTouchPointers.size < 2 && !touchEventsActive) {
        pinchSession = null;
      }
      if (activeTouchPointers.size === 0 && !touchEventsActive) {
        isPinchZoomingRef.current = false;
      }
    };

    container.addEventListener('wheel', onWheel, { passive: false });
    container.addEventListener('touchstart', onTouchStart, { passive: false });
    container.addEventListener('touchmove', onTouchMove, { passive: false });
    container.addEventListener('touchend', onTouchEndOrCancel, { passive: false });
    container.addEventListener('touchcancel', onTouchEndOrCancel, { passive: false });
    container.addEventListener('pointerdown', onPointerDownCapture, { capture: true });
    container.addEventListener('pointermove', onPointerMoveCapture, { capture: true });
    container.addEventListener('pointerup', onPointerEndCapture, { capture: true });
    container.addEventListener('pointercancel', onPointerEndCapture, { capture: true });

    return () => {
      isPinchZoomingRef.current = false;
      container.removeEventListener('wheel', onWheel);
      container.removeEventListener('touchstart', onTouchStart);
      container.removeEventListener('touchmove', onTouchMove);
      container.removeEventListener('touchend', onTouchEndOrCancel);
      container.removeEventListener('touchcancel', onTouchEndOrCancel);
      container.removeEventListener('pointerdown', onPointerDownCapture, { capture: true });
      container.removeEventListener('pointermove', onPointerMoveCapture, { capture: true });
      container.removeEventListener('pointerup', onPointerEndCapture, { capture: true });
      container.removeEventListener('pointercancel', onPointerEndCapture, { capture: true });
    };
  }, [loadStatus, pdfDoc]);

  const setZoomCustom = (nextZoom: number) => {
    const clamped = clampPdfZoom(Math.round(nextZoom * 100) / 100);
    setReadingState((prev) => ({
      ...prev,
      zoom: clamped,
      zoomMode: 'custom',
    }));
  };

  const setZoomMode = (zoomMode: ZoomMode) => {
    setReadingState((prev) => ({
      ...prev,
      zoom: effectiveScale,
      zoomMode,
    }));
  };

  const effectiveAppearance: PageAppearanceConfig =
    readingState.pageAppearanceOverride ?? settings.pageAppearance;

  const updateAppearance = (patch: Partial<PageAppearanceConfig>) => {
    const next = { ...effectiveAppearance, ...patch };
    onUpdateSettings({
      ...settings,
      pageAppearance: next,
    });
  };

  const showTool = (id: AppSettings['toolbarItems'][number]) =>
    settings.toolbarItems.includes(id);

  // Lista de páginas renderizadas (para modo contínuo usa virtualização por distância de página)
  const allPageNumbers = useMemo(
    () => Array.from({ length: totalPages }, (_, i) => i + 1),
    [totalPages],
  );

  return (
    <div
      ref={rootRef}
      className="flex h-screen flex-col overflow-hidden"
      style={{ backgroundColor: 'var(--kt-bg)', color: 'var(--kt-text)' }}
    >
      {/* Barra de abas dos livros abertos */}
      <div
        className="flex items-center gap-1 overflow-x-auto border-b px-3 py-1.5"
        style={{
          backgroundColor: 'var(--kt-surface)',
          borderColor: 'var(--kt-border)',
        }}
      >
        <button
          type="button"
          onClick={onBackToLibrary}
          title="Voltar à biblioteca"
          className="mr-1 flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 kt-transition"
          style={{
            borderColor: 'var(--kt-border)',
            backgroundColor: 'var(--kt-surface-elevated)',
          }}
        >
          <ArrowLeft size={14} strokeWidth={1.75} />
          <span>Biblioteca</span>
        </button>

        {openTabs.map((tab) => {
          const isActive = tab.contentHash === activeBook.contentHash;
          return (
            <div
              key={tab.contentHash}
              className="flex max-w-[220px] shrink-0 items-center gap-1 rounded-md border px-2.5 py-1 text-xs kt-transition"
              style={{
                borderColor: isActive ? 'var(--kt-accent)' : 'var(--kt-border)',
                backgroundColor: isActive
                  ? 'var(--kt-surface-elevated)'
                  : 'transparent',
                color: isActive ? 'var(--kt-text)' : 'var(--kt-text-muted)',
              }}
            >
              <button
                type="button"
                onClick={() => onSelectTab(tab.contentHash)}
                title={tab.title}
                className="truncate text-left font-medium"
              >
                {tab.title}
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onCloseTab(tab.contentHash);
                }}
                aria-label={`Fechar aba ${tab.title}`}
                title="Fechar aba"
                className="ml-1 rounded p-0.5 hover:bg-black/15"
              >
                <X size={12} strokeWidth={1.75} />
              </button>
            </div>
          );
        })}
      </div>

      {/* Barra de ferramentas personalizável do leitor */}
      <header
        className="relative z-40 flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2"
        style={{
          backgroundColor: 'var(--kt-surface)',
          borderColor: 'var(--kt-border)',
        }}
      >
        {showAppearancePopover && (
          <div
            aria-hidden="true"
            className="fixed inset-0 z-40 cursor-default"
            onPointerDown={() => setShowAppearancePopover(false)}
          />
        )}
        <div className="flex flex-wrap items-center gap-2">
          {showTool('pageNav') && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => jumpToPage(readingState.currentPage - 1)}
                disabled={readingState.currentPage <= 1}
                aria-label="Página anterior"
                title="Página anterior"
                className="flex h-8 w-8 items-center justify-center rounded-md border disabled:opacity-35"
                style={{
                  borderColor: 'var(--kt-border)',
                  backgroundColor: 'var(--kt-surface-elevated)',
                }}
              >
                <ChevronLeft size={15} strokeWidth={1.75} />
              </button>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const parsed = parseInt(pageInput, 10);
                  if (!Number.isNaN(parsed)) {
                    jumpToPage(parsed);
                  } else {
                    setPageInput(String(readingState.currentPage));
                  }
                }}
                className="flex items-center gap-1.5 text-xs font-mono-tabular"
              >
                <input
                  type="text"
                  inputMode="numeric"
                  aria-label="Ir para página"
                  value={pageInput}
                  onChange={(e) => setPageInput(e.target.value)}
                  onBlur={() => {
                    const parsed = parseInt(pageInput, 10);
                    if (!Number.isNaN(parsed)) {
                      jumpToPage(parsed);
                    } else {
                      setPageInput(String(readingState.currentPage));
                    }
                  }}
                  className="h-8 w-14 rounded-md border px-2 text-center text-xs"
                  style={{
                    borderColor: 'var(--kt-border)',
                    backgroundColor: 'var(--kt-surface-elevated)',
                  }}
                />
                <span style={{ color: 'var(--kt-text-muted)' }}>
                  / {totalPages}
                </span>
              </form>

              <button
                type="button"
                onClick={() => jumpToPage(readingState.currentPage + 1)}
                disabled={readingState.currentPage >= totalPages}
                aria-label="Próxima página"
                title="Próxima página"
                className="flex h-8 w-8 items-center justify-center rounded-md border disabled:opacity-35"
                style={{
                  borderColor: 'var(--kt-border)',
                  backgroundColor: 'var(--kt-surface-elevated)',
                }}
              >
                <ChevronRight size={15} strokeWidth={1.75} />
              </button>
            </div>
          )}

          {showTool('viewMode') && (
            <div
              className="flex items-center rounded-md border p-0.5"
              style={{
                borderColor: 'var(--kt-border)',
                backgroundColor: 'var(--kt-surface-elevated)',
              }}
            >
              <button
                type="button"
                onClick={() =>
                  setReadingState((prev) => ({ ...prev, viewMode: 'continuous' }))
                }
                aria-pressed={readingState.viewMode === 'continuous'}
                title="Rolagem contínua"
                className="flex items-center gap-1 rounded px-2 py-1 text-xs font-medium whitespace-nowrap"
                style={{
                  backgroundColor:
                    readingState.viewMode === 'continuous'
                      ? 'var(--kt-surface)'
                      : 'transparent',
                }}
              >
                <Columns2 size={13} strokeWidth={1.75} />
                <span className="hidden md:inline">Contínua</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  setReadingState((prev) => ({ ...prev, viewMode: 'single' }))
                }
                aria-pressed={readingState.viewMode === 'single'}
                title="Página única"
                className="flex items-center gap-1 rounded px-2 py-1 text-xs font-medium whitespace-nowrap"
                style={{
                  backgroundColor:
                    readingState.viewMode === 'single'
                      ? 'var(--kt-surface)'
                      : 'transparent',
                }}
              >
                <FileText size={13} strokeWidth={1.75} />
                <span className="hidden md:inline">Página única</span>
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {showTool('zoom') && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setZoomCustom(effectiveScale - 0.15)}
                aria-label="Diminuir zoom"
                title="Diminuir zoom"
                className="flex h-8 w-8 items-center justify-center rounded-md border"
                style={{
                  borderColor: 'var(--kt-border)',
                  backgroundColor: 'var(--kt-surface-elevated)',
                }}
              >
                <ZoomOut size={15} strokeWidth={1.75} />
              </button>

              <span
                className="min-w-[48px] text-center text-xs font-mono-tabular"
                title="Zoom atual (Ctrl + scroll ou pinça com dois dedos)"
              >
                {Math.round(effectiveScale * 100)}%
              </span>

              <button
                type="button"
                onClick={() => setZoomCustom(effectiveScale + 0.15)}
                aria-label="Aumentar zoom"
                title="Aumentar zoom"
                className="flex h-8 w-8 items-center justify-center rounded-md border"
                style={{
                  borderColor: 'var(--kt-border)',
                  backgroundColor: 'var(--kt-surface-elevated)',
                }}
              >
                <ZoomIn size={15} strokeWidth={1.75} />
              </button>

              <button
                type="button"
                onClick={() => setZoomMode('fit-width')}
                aria-pressed={readingState.zoomMode === 'fit-width'}
                title="Ajustar à largura"
                className="rounded-md border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap"
                style={{
                  borderColor:
                    readingState.zoomMode === 'fit-width'
                      ? 'var(--kt-accent)'
                      : 'var(--kt-border)',
                  backgroundColor: 'var(--kt-surface-elevated)',
                }}
              >
                Largura
              </button>

              <button
                type="button"
                onClick={() => setZoomMode('fit-page')}
                aria-pressed={readingState.zoomMode === 'fit-page'}
                title="Ajustar à página inteira"
                className="hidden rounded-md border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap sm:inline-block"
                style={{
                  borderColor:
                    readingState.zoomMode === 'fit-page'
                      ? 'var(--kt-accent)'
                      : 'var(--kt-border)',
                  backgroundColor: 'var(--kt-surface-elevated)',
                }}
              >
                Página
              </button>
            </div>
          )}

          {showTool('rotate') && (
            <button
              type="button"
              onClick={() =>
                setReadingState((prev) => ({
                  ...prev,
                  rotation: ((prev.rotation + 90) % 360) as 0 | 90 | 180 | 270,
                }))
              }
              aria-label="Girar página 90 graus"
              title="Girar 90°"
              className="flex h-8 w-8 items-center justify-center rounded-md border"
              style={{
                borderColor: 'var(--kt-border)',
                backgroundColor: 'var(--kt-surface-elevated)',
              }}
            >
              <RotateCw size={15} strokeWidth={1.75} />
            </button>
          )}

          {showTool('pageAppearance') && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowAppearancePopover((v) => !v)}
                aria-expanded={showAppearancePopover}
                aria-label="Aparência da página"
                title="Aparência da página e contraste"
                className="flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium whitespace-nowrap"
                style={{
                  borderColor: showAppearancePopover
                    ? 'var(--kt-accent)'
                    : 'var(--kt-border)',
                  backgroundColor: 'var(--kt-surface-elevated)',
                }}
              >
                <SunMoon size={14} strokeWidth={1.75} />
                <span className="hidden sm:inline">Página</span>
              </button>

              {showAppearancePopover && (
                <div
                  className="absolute top-full right-0 z-50 mt-2 w-72 cursor-default space-y-3.5 rounded-xl border p-4 shadow-xl"
                  style={{
                    backgroundColor: 'var(--kt-surface)',
                    borderColor: 'var(--kt-border)',
                  }}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold">Aparência da página</span>
                    <button
                      type="button"
                      onClick={() => setShowAppearancePopover(false)}
                      aria-label="Fechar painel de aparência"
                    >
                      <X size={14} />
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    {([
                      { id: 'original', label: 'Original' },
                      { id: 'creme', label: 'Creme' },
                      { id: 'escura', label: 'Escura' },
                      { id: 'noite', label: 'Noite' },
                    ] as Array<{ id: PageAppearance; label: string }>).map((opt) => {
                      const active = effectiveAppearance.mode === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => updateAppearance({ mode: opt.id })}
                          className="rounded-md border px-2.5 py-1.5 text-xs font-medium"
                          style={{
                            borderColor: active
                              ? 'var(--kt-accent)'
                              : 'var(--kt-border)',
                            backgroundColor: active
                              ? 'var(--kt-surface-elevated)'
                              : 'transparent',
                          }}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>

                  <label className="flex cursor-pointer items-center justify-between gap-2 text-xs">
                    <span style={{ color: 'var(--kt-text-muted)' }}>
                      Preservar cores de fotos
                    </span>
                    <input
                      type="checkbox"
                      checked={effectiveAppearance.preserveImagesInDark}
                      onChange={(e) =>
                        updateAppearance({ preserveImagesInDark: e.target.checked })
                      }
                      className="accent-[var(--kt-accent)]"
                    />
                  </label>

                  <div
                    className="space-y-2 border-t pt-2.5 text-xs"
                    style={{ borderColor: 'var(--kt-border)' }}
                  >
                    <div className="flex items-center gap-1.5 font-medium">
                      <SlidersHorizontal size={12} />
                      <span>Páginas escaneadas</span>
                    </div>
                    <label className="block space-y-1">
                      <div className="flex justify-between">
                        <span style={{ color: 'var(--kt-text-muted)' }}>Brilho</span>
                        <span className="font-mono-tabular">
                          {effectiveAppearance.brightness}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={50}
                        max={150}
                        step={5}
                        value={effectiveAppearance.brightness}
                        onChange={(e) =>
                          updateAppearance({ brightness: Number(e.target.value) })
                        }
                        className="w-full accent-[var(--kt-accent)]"
                      />
                    </label>
                    <label className="block space-y-1">
                      <div className="flex justify-between">
                        <span style={{ color: 'var(--kt-text-muted)' }}>Contraste</span>
                        <span className="font-mono-tabular">
                          {effectiveAppearance.contrast}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={50}
                        max={150}
                        step={5}
                        value={effectiveAppearance.contrast}
                        onChange={(e) =>
                          updateAppearance({ contrast: Number(e.target.value) })
                        }
                        className="w-full accent-[var(--kt-accent)]"
                      />
                    </label>
                  </div>
                </div>
              )}
            </div>
          )}

          {showTool('annotate') && (
            <button
              type="button"
              onClick={toggleAnnotationMode}
              aria-pressed={annotationMode}
              aria-label="Modo de anotação"
              title="Ativar ou ocultar margens contínuas e caneta"
              className="flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium whitespace-nowrap"
              style={{
                borderColor: annotationMode
                  ? 'var(--kt-accent)'
                  : 'var(--kt-border)',
                backgroundColor: annotationMode
                  ? 'var(--kt-accent)'
                  : 'var(--kt-surface-elevated)',
                color: annotationMode
                  ? 'var(--kt-accent-contrast)'
                  : 'var(--kt-text)',
              }}
            >
              <PenTool size={14} strokeWidth={1.75} />
              <span className="hidden sm:inline">Anotar</span>
            </button>
          )}

          {showTool('fullscreen') && (
            <button
              type="button"
              onClick={toggleFullscreen}
              aria-label={isFullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
              title={isFullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
              className="flex h-8 w-8 items-center justify-center rounded-md border"
              style={{
                borderColor: 'var(--kt-border)',
                backgroundColor: 'var(--kt-surface-elevated)',
              }}
            >
              {isFullscreen ? (
                <Minimize2 size={15} strokeWidth={1.75} />
              ) : (
                <Maximize2 size={15} strokeWidth={1.75} />
              )}
            </button>
          )}

          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="Configurações"
            title="Configurações"
            className="flex h-8 w-8 items-center justify-center rounded-md border"
            style={{
              borderColor: 'var(--kt-border)',
              backgroundColor: 'var(--kt-surface-elevated)',
            }}
          >
            <Settings size={15} strokeWidth={1.75} />
          </button>
        </div>
      </header>

      {/* Barra secundária de anotação quando o modo está ativo */}
      {annotationMode && (
        <AnnotationToolbar
          activeTool={activeTool}
          penSettings={settings.penAndMargin}
          accentColor={settings.accentColor}
          leftMarginRatio={leftMarginRatio}
          rightMarginRatio={rightMarginRatio}
          marginPattern={marginPattern}
          marginBackgroundColor={marginBackgroundColor}
          canUndo={undoStack.length > 0}
          canRedo={redoStack.length > 0}
          hasSelection={selectedSelection.ids.length > 0}
          hasUnsavedChanges={hasUnsavedChanges}
          lastSavedAt={lastSavedAt}
          onSelectTool={setActiveTool}
          onSelectPreset={(idx) =>
            updatePenSettings({ activePresetIndex: idx })
          }
          onUpdatePreset={handleUpdatePreset}
          onUpdatePenSettings={updatePenSettings}
          onUpdateBookMargins={(patch) =>
            setReadingState((prev) => ({
              ...prev,
              ...patch,
            }))
          }
          onSaveNow={() => void flushPendingAnnotationSaves(activeBook.contentHash)}
          onUndo={handleUndo}
          onRedo={handleRedo}
          onDeleteSelection={handleDeleteSelection}
          onOpenPenTest={onOpenPenTest}
          onOverlayOpenChange={setIsToolbarOverlayOpen}
        />
      )}

      {/* Área principal de leitura */}
      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className="relative z-10 isolate flex-1 overflow-auto p-6"
        style={{ backgroundColor: 'var(--kt-bg)', touchAction: 'pan-x pan-y' }}
      >
        {loadStatus === 'loading' && (
          <div className="flex h-full items-center justify-center text-sm" style={{ color: 'var(--kt-text-muted)' }}>
            Carregando documento...
          </div>
        )}

        {loadStatus === 'needs-permission' && (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
            <p className="max-w-md text-sm" style={{ color: 'var(--kt-text-muted)' }}>
              Este livro está vinculado diretamente ao arquivo no computador. Autorize a leitura para reabri-lo.
            </p>
            <button
              type="button"
              onClick={handleRequestFilePermission}
              className="rounded-lg px-4 py-2 text-xs font-semibold"
              style={{
                backgroundColor: 'var(--kt-accent)',
                color: 'var(--kt-accent-contrast)',
              }}
            >
              Autorizar leitura do arquivo
            </button>
          </div>
        )}

        {loadStatus === 'error' && (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
            <p className="max-w-md text-sm text-red-400">
              {loadError ?? 'Erro ao carregar este PDF.'}
            </p>
            <button
              type="button"
              onClick={onReimportRequest}
              className="rounded-lg border px-4 py-2 text-xs font-medium"
              style={{
                borderColor: 'var(--kt-border)',
                backgroundColor: 'var(--kt-surface)',
              }}
            >
              Reimportar arquivo PDF
            </button>
          </div>
        )}

        {loadStatus === 'ready' && pdfDoc && (
          <>
            {readingState.viewMode === 'single' ? (
              <div className="flex min-h-full w-max min-w-full items-start justify-center">
                {(() => {
                  const pNum = readingState.currentPage;
                  const dims = getPageDisplayDimensions(pNum);
                  const rec =
                    pageAnnotations[pNum] ??
                    createEmptyPageAnnotation(activeBook.contentHash, pNum);
                  return (
                    <AnnotatedPageBand
                      pdf={pdfDoc}
                      pageNumber={pNum}
                      pageWidthPx={dims.width}
                      pageHeightPx={dims.height}
                      leftMarginWidthPx={Math.round(dims.width * leftMarginRatio)}
                      rightMarginWidthPx={Math.round(dims.width * rightMarginRatio)}
                      scale={effectiveScale}
                      rotation={readingState.rotation}
                      appearance={effectiveAppearance}
                      effectiveTheme={effectiveTheme}
                      accentColor={settings.accentColor}
                      shouldRender
                      annotationMode={annotationMode}
                      isUiOverlayOpen={isUiOverlayOpen}
                      marginPattern={marginPattern}
                      marginBackgroundColor={marginBackgroundColor}
                      pageAnnotation={rec}
                      activeTool={activeTool}
                      penSettings={settings.penAndMargin}
                      selectedStrokeIds={
                        selectedSelection.pageNumber === pNum
                          ? selectedSelection.ids
                          : []
                      }
                      scrollContainerRef={scrollContainerRef}
                      onCommitStrokesChange={handleCommitStrokesChange}
                      onSelectStrokes={handleSelectStrokes}
                      onOpenRadialMenu={setRadialMenuPos}
                      onPenDetected={() => {}}
                      lastPenTimestampRef={lastPenTimestampRef}
                      isPinchZoomingRef={isPinchZoomingRef}
                    />
                  );
                })()}
              </div>
            ) : (
              <div className="flex w-max min-w-full flex-col items-center gap-5">
                {allPageNumbers.map((pageNum) => {
                  const dims = getPageDisplayDimensions(pageNum);
                  const shouldRender =
                    Math.abs(pageNum - readingState.currentPage) <= 2;
                  const rec =
                    pageAnnotations[pageNum] ??
                    createEmptyPageAnnotation(activeBook.contentHash, pageNum);
                  return (
                    <AnnotatedPageBand
                      key={pageNum}
                      pdf={pdfDoc}
                      pageNumber={pageNum}
                      pageWidthPx={dims.width}
                      pageHeightPx={dims.height}
                      leftMarginWidthPx={Math.round(dims.width * leftMarginRatio)}
                      rightMarginWidthPx={Math.round(dims.width * rightMarginRatio)}
                      scale={effectiveScale}
                      rotation={readingState.rotation}
                      appearance={effectiveAppearance}
                      effectiveTheme={effectiveTheme}
                      accentColor={settings.accentColor}
                      shouldRender={shouldRender}
                      annotationMode={annotationMode}
                      isUiOverlayOpen={isUiOverlayOpen}
                      marginPattern={marginPattern}
                      marginBackgroundColor={marginBackgroundColor}
                      pageAnnotation={rec}
                      activeTool={activeTool}
                      penSettings={settings.penAndMargin}
                      selectedStrokeIds={
                        selectedSelection.pageNumber === pageNum
                          ? selectedSelection.ids
                          : []
                      }
                      scrollContainerRef={scrollContainerRef}
                      onCommitStrokesChange={handleCommitStrokesChange}
                      onSelectStrokes={handleSelectStrokes}
                      onOpenRadialMenu={setRadialMenuPos}
                      onPenDetected={() => {}}
                      lastPenTimestampRef={lastPenTimestampRef}
                      isPinchZoomingRef={isPinchZoomingRef}
                    />
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>

      {/* Menu radial de troca rápida para caneta Zinnia */}
      <RadialToolMenu
        position={radialMenuPos}
        activeTool={activeTool}
        canUndo={undoStack.length > 0}
        onSelectTool={setActiveTool}
        onUndo={handleUndo}
        onClose={() => setRadialMenuPos(null)}
      />
    </div>
  );
};
