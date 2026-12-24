import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AlertCircle,
  BookMarked,
  BookmarkPlus,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Crop,
  Eye,
  EyeOff,
  FilePlus2,
  History,
  List,
  Pause,
  Play,
  Search,
  X,
} from 'lucide-react';
import { getAutoSaveIntervalMs, type BandLayout } from '../core/annotations';
import {
  bandPxRectToZoneRect,
  endpointsEqual,
  removeLinksForEndpoint,
  zoneRectToBandPx,
  type ConnectionSide,
  type NormRect,
} from '../core/blocksAndLinks';
import { recordDiagnostic } from '../core/diagnostics';
import { formatCompactPageBadge } from '../core/pageNumbering';
import {
  assemblePdfTextItems,
  extractSearchExcerpt,
  isRtlText,
  normalizeForSearch,
  sanitizeOutlineTitle,
  type PdfRawTextItem,
} from '../core/textNormalization';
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
  loadAsset,
  loadBookSearchIndex,
  loadPageAnnotation,
  loadPdfBuffer,
  saveAsset,
  savePageAnnotation,
  saveSearchIndexPages,
} from '../storage/db';
import {
  destroyPdfDocument,
  extractPdfOutline,
  openPdfDocument,
  type PdfDocument,
  type PdfSearchMatch,
} from '../pdf/pdfEngine';
import { searchIndexer } from '../pdf/searchIndexer';
import { useSearchIndexerSnapshot } from '../hooks/useSearchIndexerSnapshot';
import type {
  AppSettings,
  AppTheme,
  AssetRecord,
  BlockRecord,
  BookReadingState,
  BookRecord,
  DrawingTool,
  LinkEndpoint,
  LinkPickTargetKind,
  LinkRecord,
  ManualOutlineItem,
  MarginPattern,
  OutlineNode,
  PageAnnotationRecord,
  PageAppearanceConfig,
  PaneRole,
  PdfAnchorRecord,
  SearchIndexPageRecord,
  StrokeRecord,
  StudyPaneSide,
  ZoomMode,
} from '../types/ktava';
import { AnnotatedPageBand } from './AnnotatedPageBand';
import { BookOutlineDrawer } from './BookOutlineDrawer';
import { LinkOverlaySvg, type PendingLinkDrag } from './LinkOverlaySvg';
import { RadialToolMenu } from './RadialToolMenu';

interface PageSize {
  width: number;
  height: number;
}

interface PageSnapshot {
  strokes: StrokeRecord[];
  blocks: BlockRecord[];
  pdfAnchors: PdfAnchorRecord[];
}

type HistoryEntry =
  | {
      kind: 'page';
      pageNumber: number;
      before: PageSnapshot;
      after: PageSnapshot;
      removedLinks?: LinkRecord[];
    }
  | {
      kind: 'link-delta';
      added: LinkRecord[];
      removed: LinkRecord[];
    };

export interface PaneToolbarState {
  paneRole: PaneRole;
  paneSlotId: StudyPaneSide;
  tabId: string;
  bookHash: string;
  bookTitle: string;
  loadStatus: 'loading' | 'ready' | 'needs-permission' | 'error';
  currentPage: number;
  totalPages: number;
  viewMode: 'continuous' | 'single';
  effectiveScale: number;
  zoomMode: ZoomMode;
  rotation: 0 | 90 | 180 | 270;
  annotationMode: boolean;
  leftMarginRatio: number;
  rightMarginRatio: number;
  marginPattern: MarginPattern;
  marginBackgroundColor: string;
  canUndo: boolean;
  canRedo: boolean;
  hasSelection: boolean;
  hasUnsavedChanges: boolean;
  lastSavedAt: number | null;
  outlineOpen: boolean;
  searchOpen: boolean;
}

export interface PaneStageMetrics {
  paneSlotId: StudyPaneSide;
  paneRole: PaneRole;
  bookHash: string;
  annotationMode: boolean;
  isEndpointRendered: (ep: LinkEndpoint) => boolean;
  scrollViewportRect: {
    left: number;
    top: number;
    right: number;
    bottom: number;
  } | null;
  pageAnnotations: Record<number, PageAnnotationRecord>;
  getBandLayoutForPage: (pageNumber: number) => BandLayout;
}

export interface ClipToStudyPayload {
  sourceBookHash: string;
  sourcePageNumber: number;
  normRect: NormRect;
  excerptText: string;
  mode: 'image' | 'text';
  imageData?: { blob: Blob; width: number; height: number };
}

export interface ReaderPaneHandle {
  jumpToPage: (pageNumber: number) => void;
  focusEndpoint: (endpoint: LinkEndpoint) => void;
  setViewMode: (viewMode: 'continuous' | 'single') => void;
  setZoomCustom: (nextZoom: number) => void;
  setZoomMode: (mode: ZoomMode) => void;
  rotate90: () => void;
  toggleAnnotationMode: () => void;
  updateBookMargins: (patch: {
    leftMarginRatio?: number;
    rightMarginRatio?: number;
    marginPattern?: MarginPattern;
    marginBackgroundColor?: string;
  }) => void;
  saveNow: () => Promise<void>;
  flushPendingEdits: () => Promise<void>;
  receiveClipFromReference: (payload: ClipToStudyPayload) => Promise<void>;
  undo: () => void;
  redo: () => void;
  deleteSelection: () => void;
  clearPaneSelections: () => void;
  pushLinkHistory: (added: LinkRecord[], removed: LinkRecord[]) => void;
  getStageMetrics: () => PaneStageMetrics;
  toggleOutline: () => void;
  toggleSearch: () => void;
}

interface ReaderPaneProps {
  paneSlotId: StudyPaneSide;
  paneRole: PaneRole;
  tabId: string;
  initialReadingState: BookReadingState;
  isSplitMode: boolean;
  isFocused: boolean;
  book: BookRecord;
  libraryBooks: BookRecord[];
  otherPaneBookHash: string | null;
  bookTitlesByHash: Record<string, string>;
  settings: AppSettings;
  effectiveTheme: AppTheme;
  activeTool: DrawingTool;
  isGlobalUiOverlayOpen: boolean;
  bookLinks: LinkRecord[];
  selectedLinkId: string | null;
  pendingLinkDrag: PendingLinkDrag | null;
  linkTargetHighlight: LinkEndpoint | null;
  referenceAnnotationsVisible?: boolean;
  revealedItemIds?: Set<string>;
  canReturnReference?: boolean;
  linkPickTargetMode?: LinkPickTargetKind | null;
  linkPickTargetBookHash?: string | null;
  externalVisibleCurveLinkIds?: Set<string>;
  onFocusPane: (role: PaneRole) => void;
  onSelectActiveTool: (tool: DrawingTool) => void;
  onSelectPreset: (index: 0 | 1 | 2) => void;
  onUpdateTabReadingState: (
    tabId: string,
    readingState: BookReadingState,
  ) => void;
  onPaneStateChange: (state: PaneToolbarState) => void;
  onPaneOverlayMetricsChange: () => void;
  onSelectLink: (linkId: string | null) => void;
  onUpdateLink: (
    linkId: string,
    patch: Partial<Pick<LinkRecord, 'color' | 'label'>>,
  ) => void;
  onDeleteLink: (linkId: string) => void;
  onApplyLinkDelta: (added: LinkRecord[], removed: LinkRecord[]) => void;
  onStartLinkDrag: (
    endpoint: LinkEndpoint,
    side: ConnectionSide,
    clientX: number,
    clientY: number,
  ) => void;
  onCancelLinkDrag: () => void;
  onHoverLinkTarget: (endpoint: LinkEndpoint | null) => void;
  onJumpToEndpoint: (endpoint: LinkEndpoint) => void;
  onOpenInNewTab?: (endpoint: LinkEndpoint) => void;
  onCreateLinkFromItem?: (endpoint: LinkEndpoint, previewText: string) => void;
  onPickLinkTarget?: (endpoint: LinkEndpoint, previewText: string) => void;
  onCancelLinkCreation?: () => void;
  onSendClipToStudy?: (payload: ClipToStudyPayload) => Promise<void> | void;
  onFlushWorkspaceLinks: () => Promise<void>;
  onScheduleWorkspaceLinksSave: () => void;
  hasDirtyWorkspaceLinks: boolean;
  onReimportRequest: () => void;
  onSwitchPaneBook?: (book: BookRecord) => void;
  onToggleReferenceAnnotations?: () => void;
  onReturnPreviousReference?: () => void;
  onCloseReferencePane?: () => void;
  onUpdateBook?: (updated: BookRecord) => Promise<void> | void;
}

function makeLocalId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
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

export const ReaderPane = forwardRef<ReaderPaneHandle, ReaderPaneProps>(
  (
    {
      paneSlotId,
      paneRole,
      tabId,
      initialReadingState,
      isSplitMode,
      isFocused,
      book,
      libraryBooks,
      otherPaneBookHash,
      bookTitlesByHash,
      settings,
      effectiveTheme,
      activeTool,
      isGlobalUiOverlayOpen,
      bookLinks,
      selectedLinkId,
      pendingLinkDrag,
      linkTargetHighlight,
      referenceAnnotationsVisible = false,
      revealedItemIds,
      canReturnReference = false,
      linkPickTargetMode = null,
      linkPickTargetBookHash = null,
      externalVisibleCurveLinkIds,
      onFocusPane,
      onSelectActiveTool,
      onSelectPreset,
      onUpdateTabReadingState,
      onPaneStateChange,
      onPaneOverlayMetricsChange,
      onSelectLink,
      onUpdateLink,
      onDeleteLink,
      onApplyLinkDelta,
      onStartLinkDrag,
      onCancelLinkDrag,
      onHoverLinkTarget,
      onJumpToEndpoint,
      onOpenInNewTab,
      onCreateLinkFromItem,
      onPickLinkTarget,
      onCancelLinkCreation,
      onSendClipToStudy,
      onFlushWorkspaceLinks,
      onScheduleWorkspaceLinksSave,
      hasDirtyWorkspaceLinks,
      onReimportRequest,
      onSwitchPaneBook,
      onToggleReferenceAnnotations,
      onReturnPreviousReference,
      onCloseReferencePane,
      onUpdateBook,
    },
    ref,
  ) => {
    const isReadOnly = paneRole === 'reference';

    const [pdfDoc, setPdfDoc] = useState<PdfDocument | null>(null);
    const [loadStatus, setLoadStatus] = useState<
      'loading' | 'ready' | 'needs-permission' | 'error'
    >('loading');
    const [loadError, setLoadError] = useState<string | null>(null);
    const [pendingHandle, setPendingHandle] =
      useState<FileSystemFileHandle | null>(null);

    const [readingState, setReadingState] =
      useState<BookReadingState>(initialReadingState);
    const [pageSizes, setPageSizes] = useState<Record<number, PageSize>>({});
    const [defaultPageSize, setDefaultPageSize] = useState<PageSize>({
      width: 595,
      height: 842,
    });
    const [viewportBounds, setViewportBounds] = useState<{
      width: number;
      height: number;
    }>({ width: 800, height: 700 });
    const [showBookSwitcher, setShowBookSwitcher] = useState(false);

    // Estado de sumário e busca (disponíveis em ESTUDO e CONSULTA)
    const [pdfOutline, setPdfOutline] = useState<OutlineNode[]>([]);
    const [isLoadingOutline, setIsLoadingOutline] = useState(false);
    const [showOutlineDrawer, setShowOutlineDrawer] = useState(false);

    const [showSearchBar, setShowSearchBar] = useState(false);
    const [showSearchResultsList, setShowSearchResultsList] = useState(true);
    const [searchInput, setSearchInput] = useState('');
    const [activeSearchQuery, setActiveSearchQuery] = useState('');
    const [searchMatches, setSearchMatches] = useState<PdfSearchMatch[]>([]);
    const [searchMatchIdx, setSearchMatchIdx] = useState(0);
    const [searchScannedPagesCount, setSearchScannedPagesCount] = useState(0);
    const [isSearching, setIsSearching] = useState(false);
    const [isClipToStudyActive, setIsClipToStudyActive] = useState(false);

    const indexerSnapshot = useSearchIndexerSnapshot();
    const bookIndexProgress = indexerSnapshot.byBook[book.contentHash];
    const searchInputRef = useRef<HTMLInputElement | null>(null);

    const [localCurveLinkIds, setLocalCurveLinkIds] = useState<Set<string>>(
      () => new Set(),
    );

    const [radialMenuPos, setRadialMenuPos] = useState<{
      x: number;
      y: number;
    } | null>(null);
    const [selectedSelection, setSelectedSelection] = useState<{
      pageNumber: number;
      ids: string[];
    }>({ pageNumber: 1, ids: [] });
    const [selectedBlock, setSelectedBlock] = useState<{
      pageNumber: number;
      blockId: string;
    } | null>(null);
    const [selectedAnchor, setSelectedAnchor] = useState<{
      pageNumber: number;
      anchorId: string;
    } | null>(null);
    const [autoFocusBlockId, setAutoFocusBlockId] = useState<string | null>(
      null,
    );
    const [highlightedOriginRect, setHighlightedOriginRect] = useState<{
      pageNumber: number;
      rect: NormRect;
    } | null>(null);
    const [localTargetPulse, setLocalTargetPulse] =
      useState<LinkEndpoint | null>(null);

    const [pageAnnotations, setPageAnnotations] = useState<
      Record<number, PageAnnotationRecord>
    >({});
    const [assetUrls, setAssetUrls] = useState<Record<string, string>>({});
    const [undoStack, setUndoStack] = useState<HistoryEntry[]>([]);
    const [redoStack, setRedoStack] = useState<HistoryEntry[]>([]);
    const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
    const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);

    const scrollContainerRef = useRef<HTMLDivElement | null>(null);
    const pagesStageRef = useRef<HTMLDivElement | null>(null);
    const activePdfDocRef = useRef<PdfDocument | null>(null);
    const scrollRafRef = useRef<number | null>(null);
    const hasRestoredScrollRef = useRef(false);
    const loadedBookHashRef = useRef<string | null>(null);
    const initialReadingStateRef = useRef(initialReadingState);
    initialReadingStateRef.current = initialReadingState;
    const prevViewModeRef = useRef(initialReadingState.viewMode);
    const readingStateRef = useRef(readingState);
    readingStateRef.current = readingState;

    const pageAnnotationsRef = useRef<Record<number, PageAnnotationRecord>>({});
    const bookLinksRef = useRef<LinkRecord[]>(bookLinks);
    bookLinksRef.current = bookLinks;
    const dirtyPagesRef = useRef<Set<number>>(new Set());
    const assetUrlsRef = useRef<Record<string, string>>({});
    const loadingAssetsRef = useRef<Set<string>>(new Set());
    const originHighlightTimerRef = useRef<number | null>(null);
    const targetPulseTimerRef = useRef<number | null>(null);
    const pendingFocusEndpointRef = useRef<LinkEndpoint | null>(null);
    const saveTimerRef = useRef<number | null>(null);
    const lastPenTimestampRef = useRef<number>(0);
    const autoSaveIntervalRef = useRef(settings.penAndMargin.autoSaveInterval);
    autoSaveIntervalRef.current = settings.penAndMargin.autoSaveInterval;

    const effectiveScaleRef = useRef<number>(1);
    const pendingTargetZoomRef = useRef<number | null>(null);
    const pendingFocalZoomRef = useRef<FocalPointAnchor | null>(null);
    const isPinchZoomingRef = useRef<boolean>(false);

    // Ao mudar de aba neste slot (ex.: 3ª aba ou novo livro na CONSULTA), restaura estado da aba sem desmontar o painel
    useEffect(() => {
      const nextInitial = initialReadingStateRef.current;
      setReadingState(nextInitial);
      hasRestoredScrollRef.current = false;
      prevViewModeRef.current = nextInitial.viewMode;
      setSelectedSelection({
        pageNumber: nextInitial.currentPage,
        ids: [],
      });
      setSelectedBlock(null);
      setSelectedAnchor(null);
      setAutoFocusBlockId(null);
      setHighlightedOriginRect(null);
      setLocalTargetPulse(null);
      setRadialMenuPos(null);
      setShowBookSwitcher(false);
      setShowSearchBar(false);
      setSearchInput('');
      setActiveSearchQuery('');
      setSearchMatches([]);
      setSearchMatchIdx(0);
      setSearchScannedPagesCount(0);
      setIsClipToStudyActive(false);
    }, [tabId]);

    // Limpa caches de página/assets apenas quando o livro (contentHash) muda
    useEffect(() => {
      pageAnnotationsRef.current = {};
      dirtyPagesRef.current.clear();
      loadingAssetsRef.current.clear();
      for (const url of Object.values(assetUrlsRef.current)) {
        URL.revokeObjectURL(url);
      }
      assetUrlsRef.current = {};
      setAssetUrls({});
      setPageAnnotations({});
      setPdfOutline([]);
      setUndoStack([]);
      setRedoStack([]);
      setHasUnsavedChanges(false);
    }, [book.contentHash]);

    // Ao trocar de papel (ESTUDO <-> CONSULTA) no mesmo slot, limpa seleções transitórias e encerra modo de recorte da CONSULTA
    useEffect(() => {
      setSelectedSelection({
        pageNumber: readingStateRef.current.currentPage,
        ids: [],
      });
      setSelectedBlock(null);
      setSelectedAnchor(null);
      setAutoFocusBlockId(null);
      setRadialMenuPos(null);
      if (!isReadOnly) {
        setIsClipToStudyActive(false);
      }
    }, [isReadOnly]);

    // Carrega PDF deste painel com AbortController e rastreamento único de destruição
    useEffect(() => {
      let cancelled = false;
      const ac = new AbortController();

      if (activePdfDocRef.current) {
        const prevDoc = activePdfDocRef.current;
        activePdfDocRef.current = null;
        void destroyPdfDocument(prevDoc);
      }

      setLoadStatus('loading');
      loadedBookHashRef.current = null;
      setLoadError(null);
      setPendingHandle(null);
      setPdfDoc(null);
      setPageSizes({});

      (async () => {
        try {
          const result = await loadPdfBuffer(book);
          if (cancelled) return;
          if (result.needsPermission && result.handle) {
            setPendingHandle(result.handle);
            setLoadStatus('needs-permission');
            return;
          }
          if (!result.buffer) {
            if (result.integrityMismatch) {
              recordDiagnostic(
                'pdf-load-error',
                result.error ?? 'Incompatibilidade de hash no PDF.',
                {
                  context: {
                    bookHash: book.contentHash,
                    paneRole,
                    integrityMismatch: true,
                    skippedSources: (result.skippedSources ?? [])
                      .map((s) => `${s.source}:${s.reason}`)
                      .join(','),
                  },
                },
              );
            }
            setLoadError(result.error ?? 'Arquivo PDF não encontrado.');
            setLoadStatus('error');
            return;
          }
          const doc = await openPdfDocument(result.buffer, ac.signal);
          if (cancelled) {
            await destroyPdfDocument(doc);
            return;
          }
          activePdfDocRef.current = doc;
          const firstPage = await doc.getPage(1);
          try {
            const vp = firstPage.getViewport({ scale: 1 });
            if (cancelled) return;
            setDefaultPageSize({ width: vp.width, height: vp.height });
            setPageSizes({ 1: { width: vp.width, height: vp.height } });
          } finally {
            try {
              firstPage.cleanup();
            } catch {
              // Ignora
            }
          }
          setPdfDoc(doc);
          loadedBookHashRef.current = book.contentHash;
          setLoadStatus('ready');
          setIsLoadingOutline(true);
          void extractPdfOutline(doc, ac.signal)
            .then((outline) => {
              if (!cancelled && !ac.signal.aborted) {
                setPdfOutline(outline);
              }
            })
            .finally(() => {
              if (!cancelled) {
                setIsLoadingOutline(false);
              }
            });
        } catch (err) {
          if (!cancelled) {
            const msg =
              err instanceof Error ? err.message : 'Erro ao abrir o arquivo PDF.';
            recordDiagnostic('pdf-load-error', msg, {
              context: {
                bookHash: book.contentHash,
                paneRole,
              },
            });
            setLoadError(msg);
            setLoadStatus('error');
          }
        }
      })();

      return () => {
        cancelled = true;
        ac.abort();
        if (activePdfDocRef.current) {
          const docToClose = activePdfDocRef.current;
          activePdfDocRef.current = null;
          void destroyPdfDocument(docToClose);
        }
      };
    }, [book.contentHash]);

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
          const result = await loadPdfBuffer(book);
          if (!result.buffer) {
            if (result.integrityMismatch) {
              recordDiagnostic(
                'pdf-load-error',
                result.error ?? 'Incompatibilidade de hash no PDF.',
                {
                  context: {
                    bookHash: book.contentHash,
                    paneRole,
                    integrityMismatch: true,
                    skippedSources: (result.skippedSources ?? [])
                      .map((s) => `${s.source}:${s.reason}`)
                      .join(','),
                  },
                },
              );
            }
            setPendingHandle(null);
            setLoadError(result.error ?? 'Arquivo PDF não encontrado.');
            setLoadStatus('error');
            return;
          }
          if (activePdfDocRef.current) {
            const prevDoc = activePdfDocRef.current;
            activePdfDocRef.current = null;
            void destroyPdfDocument(prevDoc);
          }
          const doc = await openPdfDocument(result.buffer);
          activePdfDocRef.current = doc;
          const firstPage = await doc.getPage(1);
          try {
            const vp = firstPage.getViewport({ scale: 1 });
            setDefaultPageSize({ width: vp.width, height: vp.height });
            setPageSizes({ 1: { width: vp.width, height: vp.height } });
          } finally {
            try {
              firstPage.cleanup();
            } catch {
              // Ignora
            }
          }
          setPendingHandle(null);
          setPdfDoc(doc);
          loadedBookHashRef.current = book.contentHash;
          setLoadStatus('ready');
          setIsLoadingOutline(true);
          void extractPdfOutline(doc)
            .then((outline) => setPdfOutline(outline))
            .finally(() => setIsLoadingOutline(false));
        }
      } catch {
        setLoadError('Permissão negada para ler o arquivo original.');
        setLoadStatus('error');
      }
    };

    // Mede viewport do scroll container do painel
    useEffect(() => {
      const el = scrollContainerRef.current;
      if (!el) return;
      const updateSize = () => {
        setViewportBounds({
          width: el.clientWidth,
          height: el.clientHeight,
        });
        onPaneOverlayMetricsChange();
      };
      updateSize();
      const ro = new ResizeObserver(updateSize);
      ro.observe(el);
      return () => ro.disconnect();
    }, [loadStatus, onPaneOverlayMetricsChange]);

    // Persiste readingState desta aba com debounce e ao trocar de aba/desmontar
    useEffect(() => {
      const id = tabId;
      const timer = window.setTimeout(() => {
        onUpdateTabReadingState(id, readingState);
      }, 280);
      return () => window.clearTimeout(timer);
    }, [tabId, readingState, onUpdateTabReadingState]);

    useEffect(() => {
      const id = tabId;
      return () => {
        onUpdateTabReadingState(id, readingStateRef.current);
      };
    }, [tabId, onUpdateTabReadingState]);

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
        const availW = Math.max(200, viewportBounds.width - 40);
        return Math.max(
          MIN_PDF_ZOOM,
          Math.min(MAX_PDF_ZOOM, availW / Math.max(1, rotatedWidth)),
        );
      }
      if (readingState.zoomMode === 'fit-page') {
        const availW = Math.max(200, viewportBounds.width - 40);
        const availH = Math.max(200, viewportBounds.height - 36);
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

    // Carrega dimensões das páginas vizinhas liberando cada PDFPageProxy
    useEffect(() => {
      if (!pdfDoc) return;
      let cancelled = false;
      const start = Math.max(1, readingState.currentPage - 3);
      const end = Math.min(pdfDoc.numPages, readingState.currentPage + 4);

      (async () => {
        const updates: Record<number, PageSize> = {};
        for (let p = start; p <= end; p++) {
          if (cancelled) break;
          if (pageSizes[p]) continue;
          try {
            const page = await pdfDoc.getPage(p);
            try {
              const vp = page.getViewport({ scale: 1 });
              updates[p] = { width: vp.width, height: vp.height };
            } finally {
              try {
                page.cleanup();
              } catch {
                // Ignora
              }
            }
          } catch {
            // Ignora página indisponível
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

    const totalPages = pdfDoc?.numPages ?? book.pageCount;
    const annotationMode = isReadOnly
      ? Boolean(referenceAnnotationsVisible)
      : Boolean(readingState.annotationMode);
    const leftMarginRatio =
      readingState.leftMarginRatio ??
      settings.penAndMargin.defaultLeftMarginRatio;
    const rightMarginRatio =
      readingState.rightMarginRatio ??
      settings.penAndMargin.defaultRightMarginRatio;
    const marginPattern: MarginPattern =
      readingState.marginPattern ?? settings.penAndMargin.defaultMarginPattern;
    const marginBackgroundColor =
      readingState.marginBackgroundColor ??
      settings.penAndMargin.defaultMarginBackgroundColor;
    const isUiOverlayOpen =
      isGlobalUiOverlayOpen || showBookSwitcher || Boolean(radialMenuPos);

    useEffect(() => {
      return () => {
        for (const url of Object.values(assetUrlsRef.current)) {
          URL.revokeObjectURL(url);
        }
        assetUrlsRef.current = {};
        if (scrollRafRef.current !== null) {
          window.cancelAnimationFrame(scrollRafRef.current);
        }
        if (originHighlightTimerRef.current !== null) {
          window.clearTimeout(originHighlightTimerRef.current);
        }
        if (targetPulseTimerRef.current !== null) {
          window.clearTimeout(targetPulseTimerRef.current);
        }
      };
    }, []);

    // Carrega anotações das páginas próximas e também de itens revelados em CONSULTA
    useEffect(() => {
      if (loadStatus !== 'ready' || !pdfDoc) return;
      let cancelled = false;
      const start = Math.max(1, readingState.currentPage - 3);
      const end = Math.min(totalPages, readingState.currentPage + 3);
      const bookHash = book.contentHash;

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

          if (didEvict && Object.keys(assetUrlsRef.current).length > 0) {
            const activeAssetIds = new Set<string>();
            for (const rec of Object.values(merged)) {
              for (const blk of rec.blocks) {
                if (blk.assetId) activeAssetIds.add(blk.assetId);
              }
            }
            let revokedAny = false;
            const nextAssets: Record<string, string> = {};
            for (const [assetId, url] of Object.entries(assetUrlsRef.current)) {
              if (activeAssetIds.has(assetId)) {
                nextAssets[assetId] = url;
              } else {
                URL.revokeObjectURL(url);
                revokedAny = true;
              }
            }
            if (revokedAny) {
              assetUrlsRef.current = nextAssets;
              setAssetUrls(nextAssets);
            }
          }
        }
      })();

      return () => {
        cancelled = true;
      };
    }, [loadStatus, pdfDoc, book.contentHash, readingState.currentPage, totalPages]);

    // Carrega ObjectURLs de imagens recortadas/coladas
    useEffect(() => {
      let cancelled = false;
      const neededAssetIds: string[] = [];
      for (const rec of Object.values(pageAnnotations)) {
        for (const blk of rec.blocks) {
          if (
            blk.assetId &&
            !assetUrlsRef.current[blk.assetId] &&
            !loadingAssetsRef.current.has(blk.assetId)
          ) {
            neededAssetIds.push(blk.assetId);
          }
        }
      }
      if (neededAssetIds.length === 0) return;

      for (const id of neededAssetIds) {
        loadingAssetsRef.current.add(id);
      }

      (async () => {
        const resolved: Record<string, string> = {};
        for (const id of neededAssetIds) {
          try {
            const asset = await loadAsset(id);
            if (asset && !cancelled) {
              resolved[id] = URL.createObjectURL(asset.blob);
            }
          } finally {
            loadingAssetsRef.current.delete(id);
          }
        }
        if (!cancelled && Object.keys(resolved).length > 0) {
          const nextMap = { ...assetUrlsRef.current, ...resolved };
          assetUrlsRef.current = nextMap;
          setAssetUrls(nextMap);
        } else if (cancelled) {
          for (const url of Object.values(resolved)) {
            URL.revokeObjectURL(url);
          }
        }
      })();

      return () => {
        cancelled = true;
      };
    }, [pageAnnotations]);

    const flushPendingAnnotationSaves = useCallback(
      async (bookHash: string) => {
        if (saveTimerRef.current !== null) {
          window.clearTimeout(saveTimerRef.current);
          saveTimerRef.current = null;
        }
        const pages = Array.from(dirtyPagesRef.current);
        if (pages.length === 0 && !hasDirtyWorkspaceLinks) {
          setHasUnsavedChanges(false);
          return;
        }
        try {
          await Promise.all([
            ...pages.map((p) => {
              const rec = pageAnnotationsRef.current[p];
              if (!rec || rec.contentHash !== bookHash) return Promise.resolve();
              return savePageAnnotation(rec);
            }),
            onFlushWorkspaceLinks(),
          ]);
          for (const p of pages) {
            dirtyPagesRef.current.delete(p);
          }
          setLastSavedAt(Date.now());
        } finally {
          if (dirtyPagesRef.current.size === 0) {
            setHasUnsavedChanges(false);
          }
        }
      },
      [hasDirtyWorkspaceLinks, onFlushWorkspaceLinks],
    );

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

        if (saveTimerRef.current === null) {
          saveTimerRef.current = window.setTimeout(() => {
            saveTimerRef.current = null;
            void flushPendingAnnotationSaves(bookHash);
          }, delayMs);
        }
      },
      [flushPendingAnnotationSaves],
    );

    useEffect(() => {
      if (dirtyPagesRef.current.size === 0 && !hasDirtyWorkspaceLinks) return;
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      if (settings.penAndMargin.autoSaveInterval === 'instant') {
        void flushPendingAnnotationSaves(book.contentHash);
      } else {
        scheduleDirtySave(book.contentHash);
      }
    }, [
      settings.penAndMargin.autoSaveInterval,
      book.contentHash,
      hasDirtyWorkspaceLinks,
      flushPendingAnnotationSaves,
      scheduleDirtySave,
    ]);

    useEffect(() => {
      const bookHash = book.contentHash;
      const onVisibility = () => {
        if (
          document.visibilityState === 'hidden' &&
          dirtyPagesRef.current.size > 0
        ) {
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
    }, [book.contentHash, flushPendingAnnotationSaves]);

    const applyPageSnapshot = useCallback(
      (pageNumber: number, snapshot: PageSnapshot) => {
        if (!isReadOnly) {
          searchIndexer.pauseForActivity('writing', 1400);
        }
        const existing =
          pageAnnotationsRef.current[pageNumber] ??
          createEmptyPageAnnotation(book.contentHash, pageNumber);
        const updated: PageAnnotationRecord = {
          ...existing,
          strokes: snapshot.strokes,
          blocks: snapshot.blocks,
          pdfAnchors: snapshot.pdfAnchors,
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
        scheduleDirtySave(book.contentHash);
      },
      [isReadOnly, book.contentHash, scheduleDirtySave],
    );

    const pushHistoryEntry = useCallback((entry: HistoryEntry) => {
      setUndoStack((stack) => {
        const next = [...stack, entry];
        return next.length > 50 ? next.slice(next.length - 50) : next;
      });
      setRedoStack([]);
    }, []);

    const getPageSnapshot = useCallback((pageNumber: number): PageSnapshot => {
      const rec = pageAnnotationsRef.current[pageNumber];
      return {
        strokes: rec?.strokes ?? [],
        blocks: rec?.blocks ?? [],
        pdfAnchors: rec?.pdfAnchors ?? [],
      };
    }, []);

    // =========================================================================
    // Mutações de dados com BLOQUEIO ESTRITO na camada de lógica para CONSULTA
    // =========================================================================

    const handleCommitStrokesChange = useCallback(
      (pageNumber: number, nextStrokes: StrokeRecord[]) => {
        if (isReadOnly) return;
        const before = getPageSnapshot(pageNumber);
        const after: PageSnapshot = { ...before, strokes: nextStrokes };
        pushHistoryEntry({ kind: 'page', pageNumber, before, after });
        applyPageSnapshot(pageNumber, after);
      },
      [isReadOnly, getPageSnapshot, pushHistoryEntry, applyPageSnapshot],
    );

    const handleCreateBlock = useCallback(
      (pageNumber: number, block: BlockRecord, autoFocus = false) => {
        if (isReadOnly) return;
        const before = getPageSnapshot(pageNumber);
        const after: PageSnapshot = {
          ...before,
          blocks: [...before.blocks, block],
        };
        pushHistoryEntry({ kind: 'page', pageNumber, before, after });
        applyPageSnapshot(pageNumber, after);
        setSelectedBlock({ pageNumber, blockId: block.id });
        setSelectedAnchor(null);
        onSelectLink(null);
        if (autoFocus) {
          setAutoFocusBlockId(block.id);
        }
      },
      [
        isReadOnly,
        getPageSnapshot,
        pushHistoryEntry,
        applyPageSnapshot,
        onSelectLink,
      ],
    );

    const handlePreviewBlockUpdate = useCallback(
      (pageNumber: number, blockId: string, patch: Partial<BlockRecord>) => {
        if (isReadOnly) return;
        searchIndexer.pauseForActivity('writing', 1400);
        const existing =
          pageAnnotationsRef.current[pageNumber] ??
          createEmptyPageAnnotation(book.contentHash, pageNumber);
        const nextBlocks = existing.blocks.map((b) =>
          b.id === blockId ? { ...b, ...patch, updatedAt: Date.now() } : b,
        );
        const nextCache = {
          ...pageAnnotationsRef.current,
          [pageNumber]: { ...existing, blocks: nextBlocks },
        };
        pageAnnotationsRef.current = nextCache;
        setPageAnnotations(nextCache);
      },
      [isReadOnly, book.contentHash],
    );

    const handleCommitBlockUpdate = useCallback(
      (
        pageNumber: number,
        blockId: string,
        patch: Partial<BlockRecord>,
        beforeSnapshot: BlockRecord,
      ) => {
        if (isReadOnly) return;
        const current = getPageSnapshot(pageNumber);
        const beforeBlocks = current.blocks.map((b) =>
          b.id === blockId ? beforeSnapshot : b,
        );
        const afterBlocks = current.blocks.map((b) =>
          b.id === blockId ? { ...b, ...patch, updatedAt: Date.now() } : b,
        );
        const before: PageSnapshot = { ...current, blocks: beforeBlocks };
        const after: PageSnapshot = { ...current, blocks: afterBlocks };
        pushHistoryEntry({ kind: 'page', pageNumber, before, after });
        applyPageSnapshot(pageNumber, after);
      },
      [isReadOnly, getPageSnapshot, pushHistoryEntry, applyPageSnapshot],
    );

    const handleDeleteBlock = useCallback(
      (pageNumber: number, blockId: string) => {
        if (isReadOnly) return;
        const before = getPageSnapshot(pageNumber);
        const after: PageSnapshot = {
          ...before,
          blocks: before.blocks.filter((b) => b.id !== blockId),
        };
        const { removed } = removeLinksForEndpoint(
          bookLinksRef.current,
          book.contentHash,
          'block',
          blockId,
        );
        pushHistoryEntry({
          kind: 'page',
          pageNumber,
          before,
          after,
          removedLinks: removed.length > 0 ? removed : undefined,
        });
        applyPageSnapshot(pageNumber, after);
        if (removed.length > 0) {
          onApplyLinkDelta([], removed);
          onScheduleWorkspaceLinksSave();
        }
        setSelectedBlock((curr) => (curr?.blockId === blockId ? null : curr));
        onSelectLink(null);
      },
      [
        isReadOnly,
        getPageSnapshot,
        book.contentHash,
        pushHistoryEntry,
        applyPageSnapshot,
        onApplyLinkDelta,
        onScheduleWorkspaceLinksSave,
        onSelectLink,
      ],
    );

    // Única criação permitida na CONSULTA: marcar âncora de origem ou destino de ligação
    const handleCreatePdfAnchor = useCallback(
      (pageNumber: number, anchor: PdfAnchorRecord) => {
        const before = getPageSnapshot(pageNumber);
        const after: PageSnapshot = {
          ...before,
          pdfAnchors: [...before.pdfAnchors, anchor],
        };
        if (!isReadOnly) {
          pushHistoryEntry({ kind: 'page', pageNumber, before, after });
        }
        applyPageSnapshot(pageNumber, after);
        setSelectedAnchor(
          isReadOnly ? null : { pageNumber, anchorId: anchor.id },
        );
        setSelectedBlock(null);
        onSelectLink(null);
      },
      [
        isReadOnly,
        getPageSnapshot,
        pushHistoryEntry,
        applyPageSnapshot,
        onSelectLink,
      ],
    );

    const handleDeletePdfAnchor = useCallback(
      (pageNumber: number, anchorId: string) => {
        if (isReadOnly) return;
        const before = getPageSnapshot(pageNumber);
        const after: PageSnapshot = {
          ...before,
          pdfAnchors: before.pdfAnchors.filter((a) => a.id !== anchorId),
        };
        const { removed } = removeLinksForEndpoint(
          bookLinksRef.current,
          book.contentHash,
          'pdf-anchor',
          anchorId,
        );
        pushHistoryEntry({
          kind: 'page',
          pageNumber,
          before,
          after,
          removedLinks: removed.length > 0 ? removed : undefined,
        });
        applyPageSnapshot(pageNumber, after);
        if (removed.length > 0) {
          onApplyLinkDelta([], removed);
          onScheduleWorkspaceLinksSave();
        }
        setSelectedAnchor((curr) => (curr?.anchorId === anchorId ? null : curr));
        onSelectLink(null);
      },
      [
        isReadOnly,
        getPageSnapshot,
        book.contentHash,
        pushHistoryEntry,
        applyPageSnapshot,
        onApplyLinkDelta,
        onScheduleWorkspaceLinksSave,
        onSelectLink,
      ],
    );

    const handleCreateClipAsset = useCallback(
      async (blob: Blob, width: number, height: number): Promise<string> => {
        if (isReadOnly) {
          throw new Error('Operação não permitida em modo somente leitura.');
        }
        const assetId = makeLocalId('ast');
        const rec: AssetRecord = {
          id: assetId,
          mimeType: blob.type || 'image/png',
          blob,
          width,
          height,
          createdAt: Date.now(),
        };
        await saveAsset(rec);
        const objUrl = URL.createObjectURL(blob);
        const nextMap = { ...assetUrlsRef.current, [assetId]: objUrl };
        assetUrlsRef.current = nextMap;
        setAssetUrls(nextMap);
        return assetId;
      },
      [isReadOnly],
    );

    const handleUndo = useCallback(() => {
      if (isReadOnly) return;
      setUndoStack((stack) => {
        if (stack.length === 0) return stack;
        const entry = stack[stack.length - 1];
        setRedoStack((r) => [...r, entry]);
        if (entry.kind === 'page') {
          applyPageSnapshot(entry.pageNumber, entry.before);
          if (entry.removedLinks && entry.removedLinks.length > 0) {
            onApplyLinkDelta(entry.removedLinks, []);
          }
          setSelectedSelection({ pageNumber: entry.pageNumber, ids: [] });
        } else {
          onApplyLinkDelta(entry.removed, entry.added);
        }
        setSelectedBlock(null);
        setSelectedAnchor(null);
        onSelectLink(null);
        return stack.slice(0, -1);
      });
    }, [isReadOnly, applyPageSnapshot, onApplyLinkDelta, onSelectLink]);

    const handleRedo = useCallback(() => {
      if (isReadOnly) return;
      setRedoStack((stack) => {
        if (stack.length === 0) return stack;
        const entry = stack[stack.length - 1];
        setUndoStack((u) => [...u, entry].slice(-50));
        if (entry.kind === 'page') {
          applyPageSnapshot(entry.pageNumber, entry.after);
          if (entry.removedLinks && entry.removedLinks.length > 0) {
            onApplyLinkDelta([], entry.removedLinks);
          }
          setSelectedSelection({ pageNumber: entry.pageNumber, ids: [] });
        } else {
          onApplyLinkDelta(entry.added, entry.removed);
        }
        setSelectedBlock(null);
        setSelectedAnchor(null);
        onSelectLink(null);
        return stack.slice(0, -1);
      });
    }, [isReadOnly, applyPageSnapshot, onApplyLinkDelta, onSelectLink]);

    const handleDeleteSelection = useCallback(() => {
      if (isReadOnly || selectedSelection.ids.length === 0) return;
      const current =
        pageAnnotationsRef.current[selectedSelection.pageNumber]?.strokes ?? [];
      const remaining = current.filter(
        (st) => !selectedSelection.ids.includes(st.id),
      );
      handleCommitStrokesChange(selectedSelection.pageNumber, remaining);
      setSelectedSelection({ pageNumber: selectedSelection.pageNumber, ids: [] });
    }, [isReadOnly, selectedSelection, handleCommitStrokesChange]);

    const handleSelectStrokes = useCallback(
      (pageNumber: number, ids: string[]) => {
        if (isReadOnly) return;
        setSelectedSelection({ pageNumber, ids });
        if (ids.length > 0) {
          setSelectedBlock(null);
          setSelectedAnchor(null);
          onSelectLink(null);
        }
      },
      [isReadOnly, onSelectLink],
    );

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

    const getBandLayoutForPage = useCallback(
      (pageNum: number): BandLayout => {
        const dims = getPageDisplayDimensions(pageNum);
        return {
          leftMarginWidthPx: annotationMode
            ? Math.round(dims.width * leftMarginRatio)
            : 0,
          pageWidthPx: dims.width,
          rightMarginWidthPx: annotationMode
            ? Math.round(dims.width * rightMarginRatio)
            : 0,
          pageHeightPx: dims.height,
          scale: effectiveScale,
          rotation: readingState.rotation,
        };
      },
      [
        getPageDisplayDimensions,
        annotationMode,
        leftMarginRatio,
        rightMarginRatio,
        effectiveScale,
        readingState.rotation,
      ],
    );

    const toggleAnnotationMode = useCallback(() => {
      if (isReadOnly) return;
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
          setSelectedBlock(null);
          setSelectedAnchor(null);
          onSelectLink(null);
          onCancelLinkDrag();
          setRadialMenuPos(null);
        }
        return { ...prev, annotationMode: nextMode };
      });
    }, [
      isReadOnly,
      getPageDisplayDimensions,
      settings.penAndMargin.defaultLeftMarginRatio,
      onSelectLink,
      onCancelLinkDrag,
    ]);

    const jumpToPage = useCallback(
      (rawPage: number) => {
        const clamped = Math.max(1, Math.min(totalPages, Math.floor(rawPage)));
        setReadingState((prev) =>
          prev.currentPage === clamped ? prev : { ...prev, currentPage: clamped },
        );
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

    const executeFocusEndpoint = useCallback(
      (endpoint: LinkEndpoint) => {
        if (!isReadOnly && !readingStateRef.current.annotationMode) {
          setReadingState((prev) => ({ ...prev, annotationMode: true }));
        }
        jumpToPage(endpoint.pageNumber);

        // Garante carregamento da página caso esteja distante da página atual
        if (!pageAnnotationsRef.current[endpoint.pageNumber]) {
          void loadPageAnnotation(book.contentHash, endpoint.pageNumber).then(
            (rec) => {
              pageAnnotationsRef.current = {
                ...pageAnnotationsRef.current,
                [endpoint.pageNumber]: rec,
              };
              setPageAnnotations({ ...pageAnnotationsRef.current });
            },
          );
        }

        if (endpoint.itemType === 'block') {
          setSelectedBlock({
            pageNumber: endpoint.pageNumber,
            blockId: endpoint.itemId,
          });
          setSelectedAnchor(null);
        } else {
          setSelectedAnchor({
            pageNumber: endpoint.pageNumber,
            anchorId: endpoint.itemId,
          });
          setSelectedBlock(null);
        }

        setLocalTargetPulse(endpoint);
        if (targetPulseTimerRef.current !== null) {
          window.clearTimeout(targetPulseTimerRef.current);
        }
        targetPulseTimerRef.current = window.setTimeout(() => {
          setLocalTargetPulse(null);
        }, 2600);

        let attempts = 0;
        const scrollItemIntoView = () => {
          const container = scrollContainerRef.current;
          if (!container) return;
          const selector =
            endpoint.itemType === 'block'
              ? `[data-block-id="${endpoint.itemId}"]`
              : `[data-testid="pdf-anchor-${endpoint.itemId}"]`;
          const itemEl = container.querySelector<HTMLElement>(selector);
          if (!itemEl) {
            attempts += 1;
            if (attempts < 48) {
              window.requestAnimationFrame(scrollItemIntoView);
            }
            return;
          }
          const cRect = container.getBoundingClientRect();
          const iRect = itemEl.getBoundingClientRect();
          const targetTop =
            container.scrollTop +
            (iRect.top - cRect.top) -
            Math.max(40, container.clientHeight * 0.35 - iRect.height / 2);
          const targetLeft =
            container.scrollLeft +
            (iRect.left - cRect.left) -
            Math.max(24, container.clientWidth * 0.5 - iRect.width / 2);
          container.scrollTop = Math.max(0, targetTop);
          if (container.scrollWidth > container.clientWidth) {
            container.scrollLeft = Math.max(0, targetLeft);
          }
          onPaneOverlayMetricsChange();
        };
        window.requestAnimationFrame(scrollItemIntoView);
      },
      [isReadOnly, book.contentHash, jumpToPage, onPaneOverlayMetricsChange],
    );

    useEffect(() => {
      if (
        loadStatus === 'ready' &&
        pdfDoc &&
        loadedBookHashRef.current === book.contentHash &&
        pendingFocusEndpointRef.current &&
        pendingFocusEndpointRef.current.bookHash === book.contentHash
      ) {
        const ep = pendingFocusEndpointRef.current;
        pendingFocusEndpointRef.current = null;
        hasRestoredScrollRef.current = true;
        executeFocusEndpoint(ep);
      }
    }, [loadStatus, pdfDoc, book.contentHash, executeFocusEndpoint]);

    const handleJumpToOrigin = useCallback(
      (origin: NonNullable<BlockRecord['sourceOrigin']>) => {
        if (origin.contentHash !== book.contentHash) {
          onJumpToEndpoint({
            bookHash: origin.contentHash,
            pageNumber: origin.pageNumber,
            itemType: 'pdf-anchor',
            itemId: `origin-${origin.pageNumber}`,
          });
          return;
        }
        jumpToPage(origin.pageNumber);
        if (origin.rect) {
          const rect = origin.rect;
          setHighlightedOriginRect({ pageNumber: origin.pageNumber, rect });
          if (originHighlightTimerRef.current !== null) {
            window.clearTimeout(originHighlightTimerRef.current);
          }
          originHighlightTimerRef.current = window.setTimeout(() => {
            setHighlightedOriginRect(null);
          }, 2200);

          window.requestAnimationFrame(() => {
            const container = scrollContainerRef.current;
            const bandEl = container?.querySelector<HTMLElement>(
              `[data-band-page="${origin.pageNumber}"]`,
            );
            if (!container || !bandEl) return;
            const layout = getBandLayoutForPage(origin.pageNumber);
            const px = zoneRectToBandPx('page', rect, layout);
            const bandTop =
              bandEl.getBoundingClientRect().top -
              container.getBoundingClientRect().top +
              container.scrollTop;
            const bandLeft =
              bandEl.getBoundingClientRect().left -
              container.getBoundingClientRect().left +
              container.scrollLeft;
            const targetTop = Math.max(
              0,
              bandTop + px.top - container.clientHeight * 0.3,
            );
            const targetLeft = Math.max(
              0,
              bandLeft + px.left + px.width / 2 - container.clientWidth * 0.5,
            );
            container.scrollTop = targetTop;
            if (container.scrollWidth > container.clientWidth) {
              container.scrollLeft = targetLeft;
            }
          });
        }
      },
      [book.contentHash, jumpToPage, getBandLayoutForPage, onJumpToEndpoint],
    );

    // Atalhos de edição APENAS para ESTUDO (nunca disparam em CONSULTA)
    useEffect(() => {
      if (isReadOnly || !annotationMode) return;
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
        if (e.key === 'Escape') {
          onCancelLinkDrag();
          onSelectLink(null);
          setSelectedBlock(null);
          setSelectedAnchor(null);
          return;
        }
        if (e.key === 'Delete' || e.key === 'Backspace') {
          if (selectedSelection.ids.length > 0) {
            e.preventDefault();
            handleDeleteSelection();
            return;
          }
          if (selectedBlock) {
            e.preventDefault();
            handleDeleteBlock(selectedBlock.pageNumber, selectedBlock.blockId);
            return;
          }
          if (selectedAnchor) {
            e.preventDefault();
            handleDeletePdfAnchor(
              selectedAnchor.pageNumber,
              selectedAnchor.anchorId,
            );
            return;
          }
          if (selectedLinkId) {
            e.preventDefault();
            onDeleteLink(selectedLinkId);
            return;
          }
        }
        if (mod || e.altKey) return;

        if (e.key === '1' || e.key === '2' || e.key === '3') {
          const idx = (Number(e.key) - 1) as 0 | 1 | 2;
          onSelectPreset(idx);
          onSelectActiveTool('pen');
          return;
        }

        const sc = settings.penAndMargin.shortcuts;
        if (lower === sc.pen.toLowerCase()) onSelectActiveTool('pen');
        else if (lower === sc.highlighter.toLowerCase())
          onSelectActiveTool('highlighter');
        else if (lower === sc.eraser.toLowerCase())
          onSelectActiveTool('eraser-stroke');
        else if (lower === sc.lasso.toLowerCase()) onSelectActiveTool('lasso');
        else if (lower === sc.text.toLowerCase()) onSelectActiveTool('text');
        else if (lower === sc.clip.toLowerCase()) onSelectActiveTool('clip');
        else if (lower === sc.pan.toLowerCase()) onSelectActiveTool('pan');
        else if (lower === sc.line.toLowerCase()) onSelectActiveTool('line');
        else if (lower === sc.rect.toLowerCase()) onSelectActiveTool('rect');
        else if (lower === sc.ellipse.toLowerCase())
          onSelectActiveTool('ellipse');
      };

      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    }, [
      isReadOnly,
      annotationMode,
      handleUndo,
      handleRedo,
      handleDeleteSelection,
      handleDeleteBlock,
      handleDeletePdfAnchor,
      onDeleteLink,
      onCancelLinkDrag,
      onSelectLink,
      selectedSelection.ids.length,
      selectedBlock,
      selectedAnchor,
      selectedLinkId,
      settings.penAndMargin.shortcuts,
      onSelectPreset,
      onSelectActiveTool,
    ]);

    // Colagem Ctrl+V exclusivamente para ESTUDO (nunca altera CONSULTA)
    useEffect(() => {
      if (isReadOnly || !annotationMode || loadStatus !== 'ready') return;
      const onPaste = async (e: ClipboardEvent) => {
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

        const items = e.clipboardData?.items;
        if (!items || items.length === 0) return;

        let imageFile: File | null = null;
        for (const item of Array.from(items)) {
          if (item.type.startsWith('image/')) {
            imageFile = item.getAsFile();
            break;
          }
        }

        const targetPage = readingStateRef.current.currentPage;
        const layout = getBandLayoutForPage(targetPage);
        const existingRightBlocks = (
          pageAnnotationsRef.current[targetPage]?.blocks ?? []
        ).filter((b) => b.zone === 'right');
        const cascadeY = Math.min(
          Math.max(24, layout.pageHeightPx - 180),
          28 + existingRightBlocks.length * 36,
        );
        const zoneStart = layout.leftMarginWidthPx + layout.pageWidthPx;
        const boxW = Math.min(
          Math.max(120, layout.rightMarginWidthPx - 24),
          220,
        );
        const boxLeft =
          zoneStart + Math.max(10, (layout.rightMarginWidthPx - boxW) / 2);

        if (imageFile) {
          e.preventDefault();
          let imgW = 320;
          let imgH = 220;
          try {
            const bmp = await createImageBitmap(imageFile);
            imgW = bmp.width;
            imgH = bmp.height;
            bmp.close();
          } catch {
            // Mantém fallback
          }
          const assetId = await handleCreateClipAsset(imageFile, imgW, imgH);
          const aspect = imgH / Math.max(1, imgW);
          const boxH = Math.min(
            Math.round(layout.pageHeightPx * 0.55),
            Math.max(82, Math.round(boxW * aspect) + 26),
          );
          const norm = bandPxRectToZoneRect(
            { left: boxLeft, top: cascadeY, width: boxW, height: boxH },
            'right',
            layout,
          );
          const now = Date.now();
          handleCreateBlock(
            targetPage,
            {
              id: makeLocalId('blk'),
              kind: 'image',
              zone: 'right',
              x: norm.x,
              y: norm.y,
              width: norm.width,
              height: norm.height,
              assetId,
              createdAt: now,
              updatedAt: now,
            },
            false,
          );
          return;
        }

        const plainText = e.clipboardData?.getData('text/plain')?.trim();
        if (plainText) {
          e.preventDefault();
          const lines = Math.max(2, plainText.split('\n').length);
          const boxH = Math.min(260, Math.max(84, lines * 20 + 36));
          const norm = bandPxRectToZoneRect(
            { left: boxLeft, top: cascadeY, width: boxW, height: boxH },
            'right',
            layout,
          );
          const now = Date.now();
          handleCreateBlock(
            targetPage,
            {
              id: makeLocalId('blk'),
              kind: 'text',
              zone: 'right',
              x: norm.x,
              y: norm.y,
              width: norm.width,
              height: norm.height,
              text: plainText,
              fontSize: 13,
              createdAt: now,
              updatedAt: now,
            },
            false,
          );
        }
      };

      window.addEventListener('paste', onPaste);
      return () => window.removeEventListener('paste', onPaste);
    }, [
      isReadOnly,
      annotationMode,
      loadStatus,
      getBandLayoutForPage,
      handleCreateClipAsset,
      handleCreateBlock,
    ]);

    // Atalho Ctrl+F para abrir/focar busca no painel em foco (ESTUDO ou CONSULTA)
    useEffect(() => {
      if (!isFocused) return;
      const onFindKeyDown = (e: KeyboardEvent) => {
        const mod = e.ctrlKey || e.metaKey;
        if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') {
          if (document.querySelector('[role="dialog"]')) return;
          e.preventDefault();
          setShowSearchBar(true);
          window.requestAnimationFrame(() => {
            searchInputRef.current?.focus();
            searchInputRef.current?.select();
          });
        }
      };
      window.addEventListener('keydown', onFindKeyDown);
      return () => window.removeEventListener('keydown', onFindKeyDown);
    }, [isFocused]);

    // Pesquisa por índice salvo em segundo plano + extração imediata das páginas ainda não indexadas
    const searchAbortRef = useRef<AbortController | null>(null);
    const runSearch = useCallback(
      async (query: string) => {
        searchAbortRef.current?.abort();
        const trimmed = query.trim();
        if (!pdfDoc || !trimmed) {
          setActiveSearchQuery('');
          setSearchMatches([]);
          setSearchMatchIdx(0);
          setSearchScannedPagesCount(0);
          return;
        }
        const ac = new AbortController();
        searchAbortRef.current = ac;
        setIsSearching(true);
        try {
          const cachedRecords = await loadBookSearchIndex(book.contentHash);
          if (ac.signal.aborted) return;

          const byPage = new Map<number, SearchIndexPageRecord>();
          for (const rec of cachedRecords) {
            byPage.set(rec.pageNumber, rec);
          }

          const newRecordsBatch: SearchIndexPageRecord[] = [];
          const matches: PdfSearchMatch[] = [];
          let emptyPages = 0;

          for (let p = 1; p <= pdfDoc.numPages; p++) {
            if (ac.signal.aborted) return;
            let rec = byPage.get(p);
            if (!rec) {
              const page = await pdfDoc.getPage(p);
              try {
                const content = await page.getTextContent();
                const rawText = assemblePdfTextItems(
                  content.items as PdfRawTextItem[],
                );
                const newRec: SearchIndexPageRecord = {
                  contentHash: book.contentHash,
                  pageNumber: p,
                  rawText,
                  normalizedText: rawText ? normalizeForSearch(rawText) : '',
                  isRtl: rawText ? isRtlText(rawText) : false,
                };
                rec = newRec;
                newRecordsBatch.push(newRec);
                if (newRecordsBatch.length >= 12) {
                  await saveSearchIndexPages(newRecordsBatch.splice(0));
                }
              } finally {
                try {
                  page.cleanup();
                } catch {
                  // Limpeza opcional
                }
              }
            }

            if (!rec || rec.rawText.trim().length === 0) {
              emptyPages++;
              continue;
            }
            const hit = extractSearchExcerpt(
              rec.rawText,
              trimmed,
              rec.normalizedText,
            );
            if (hit) {
              matches.push({
                pageNumber: p,
                snippet: hit.snippet,
                before: hit.before,
                match: hit.match,
                after: hit.after,
                isRtl: hit.isRtl,
              });
            }
          }

          if (newRecordsBatch.length > 0 && !ac.signal.aborted) {
            await saveSearchIndexPages(newRecordsBatch);
            void searchIndexer.refreshBookStats([book]);
          }
          if (ac.signal.aborted) return;

          setActiveSearchQuery(trimmed);
          setSearchMatches(matches);
          setSearchMatchIdx(0);
          setSearchScannedPagesCount(emptyPages);
          setShowSearchResultsList(true);
          if (matches.length > 0) {
            jumpToPage(matches[0].pageNumber);
          }
        } finally {
          if (!ac.signal.aborted) {
            setIsSearching(false);
          }
        }
      },
      [pdfDoc, book, jumpToPage],
    );

    const navigateSearchMatch = useCallback(
      (delta: number) => {
        if (searchMatches.length === 0) return;
        const nextIdx =
          (searchMatchIdx + delta + searchMatches.length) %
          searchMatches.length;
        setSearchMatchIdx(nextIdx);
        jumpToPage(searchMatches[nextIdx].pageNumber);
      },
      [searchMatches, searchMatchIdx, jumpToPage],
    );

    // Handlers do sumário e marcadores manuais salvos à parte do PDF
    const handleRenameOutlineNode = useCallback(
      (nodeId: string, isManual: boolean, nextTitle: string) => {
        if (!onUpdateBook) return;
        const cleanTitle = sanitizeOutlineTitle(nextTitle);
        if (isManual) {
          const nextManual = (book.manualOutlineItems ?? []).map((item) =>
            item.id === nodeId ? { ...item, title: cleanTitle } : item,
          );
          void onUpdateBook({ ...book, manualOutlineItems: nextManual });
        } else {
          const nextRenames = {
            ...(book.outlineRenames ?? {}),
            [nodeId]: cleanTitle,
          };
          void onUpdateBook({ ...book, outlineRenames: nextRenames });
        }
      },
      [book, onUpdateBook],
    );

    const handleResetPdfOutlineRename = useCallback(
      (nodeId: string) => {
        if (!onUpdateBook || !book.outlineRenames?.[nodeId]) return;
        const nextRenames = { ...book.outlineRenames };
        delete nextRenames[nodeId];
        void onUpdateBook({ ...book, outlineRenames: nextRenames });
      },
      [book, onUpdateBook],
    );

    const handleAddManualOutlineItem = useCallback(
      (params: {
        title: string;
        pageNumber: number;
        parentId?: string | null;
      }) => {
        if (!onUpdateBook) return;
        const item: ManualOutlineItem = {
          id: makeLocalId('bm'),
          title: sanitizeOutlineTitle(params.title),
          pageNumber: Math.max(1, Math.min(totalPages, params.pageNumber)),
          parentId: params.parentId ?? null,
          createdAt: Date.now(),
        };
        const nextManual = [...(book.manualOutlineItems ?? []), item];
        void onUpdateBook({ ...book, manualOutlineItems: nextManual });
      },
      [book, totalPages, onUpdateBook],
    );

    const handleDeleteManualOutlineItem = useCallback(
      (itemId: string) => {
        if (!onUpdateBook) return;
        const existing = book.manualOutlineItems ?? [];
        const toRemove = new Set<string>([itemId]);
        let added = true;
        while (added) {
          added = false;
          for (const item of existing) {
            if (item.parentId && toRemove.has(item.parentId) && !toRemove.has(item.id)) {
              toRemove.add(item.id);
              added = true;
            }
          }
        }
        const nextManual = existing.filter((item) => !toRemove.has(item.id));
        void onUpdateBook({ ...book, manualOutlineItems: nextManual });
      },
      [book, onUpdateBook],
    );

    useEffect(() => {
      return () => {
        searchAbortRef.current?.abort();
      };
    }, []);

    // Restaura scroll inicial ao abrir livro/aba
    useEffect(() => {
      if (loadStatus !== 'ready' || !pdfDoc || hasRestoredScrollRef.current) {
        return;
      }
      hasRestoredScrollRef.current = true;
      if (pendingFocusEndpointRef.current) {
        return;
      }
      if (readingState.viewMode === 'continuous') {
        const container = scrollContainerRef.current;
        const targetEl = container?.querySelector(
          `[data-page-number="${readingState.currentPage}"]`,
        ) as HTMLElement | null;
        if (container && targetEl) {
          container.scrollTop = Math.max(0, targetEl.offsetTop - 16);
        } else if (container && readingState.scrollTopRatio > 0) {
          const maxScroll = Math.max(
            0,
            container.scrollHeight - container.clientHeight,
          );
          container.scrollTop = Math.round(
            readingState.scrollTopRatio * maxScroll,
          );
        }
      }
    }, [loadStatus, pdfDoc, tabId]);

    // Sincroniza rolagem ao alternar contínuo <-> página única
    useEffect(() => {
      if (prevViewModeRef.current === readingState.viewMode) return;
      prevViewModeRef.current = readingState.viewMode;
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

    const handleScroll = () => {
      searchIndexer.pauseForActivity('scrolling', 750);
      if (scrollRafRef.current !== null) return;
      scrollRafRef.current = window.requestAnimationFrame(() => {
        scrollRafRef.current = null;
        onPaneOverlayMetricsChange();
        if (readingStateRef.current.viewMode !== 'continuous') return;
        const container = scrollContainerRef.current;
        if (!container) return;

        const midY = container.scrollTop + container.clientHeight * 0.35;
        const pageEls =
          container.querySelectorAll<HTMLElement>('[data-page-number]');
        let detected = readingStateRef.current.currentPage;
        for (const el of pageEls) {
          const top = el.offsetTop;
          const bottom = top + el.offsetHeight;
          if (midY >= top && midY <= bottom + 20) {
            detected = Number(el.dataset.pageNumber);
            break;
          }
        }
        const maxScroll = Math.max(
          1,
          container.scrollHeight - container.clientHeight,
        );
        const ratio = container.scrollTop / maxScroll;

        if (
          detected === readingStateRef.current.currentPage &&
          Math.abs(ratio - readingStateRef.current.scrollTopRatio) < 0.004
        ) {
          return;
        }

        setReadingState((prev) => ({
          ...prev,
          currentPage: detected,
          scrollTopRatio: ratio,
        }));
      });
    };

    // Mantém ponto focal ao atualizar zoom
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
      onPaneOverlayMetricsChange();
    }, [
      effectiveScale,
      readingState.viewMode,
      readingState.rotation,
      onPaneOverlayMetricsChange,
    ]);

    // Ctrl+scroll e pinça de dois dedos independentes neste painel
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

        const baseScale =
          pendingTargetZoomRef.current ?? effectiveScaleRef.current;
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
          initialScale:
            pendingTargetZoomRef.current ?? effectiveScaleRef.current,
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
      container.addEventListener('touchend', onTouchEndOrCancel, {
        passive: false,
      });
      container.addEventListener('touchcancel', onTouchEndOrCancel, {
        passive: false,
      });
      container.addEventListener('pointerdown', onPointerDownCapture, {
        capture: true,
      });
      container.addEventListener('pointermove', onPointerMoveCapture, {
        capture: true,
      });
      container.addEventListener('pointerup', onPointerEndCapture, {
        capture: true,
      });
      container.addEventListener('pointercancel', onPointerEndCapture, {
        capture: true,
      });

      return () => {
        isPinchZoomingRef.current = false;
        container.removeEventListener('wheel', onWheel);
        container.removeEventListener('touchstart', onTouchStart);
        container.removeEventListener('touchmove', onTouchMove);
        container.removeEventListener('touchend', onTouchEndOrCancel);
        container.removeEventListener('touchcancel', onTouchEndOrCancel);
        container.removeEventListener('pointerdown', onPointerDownCapture, {
          capture: true,
        });
        container.removeEventListener('pointermove', onPointerMoveCapture, {
          capture: true,
        });
        container.removeEventListener('pointerup', onPointerEndCapture, {
          capture: true,
        });
        container.removeEventListener('pointercancel', onPointerEndCapture, {
          capture: true,
        });
      };
    }, [loadStatus, pdfDoc]);

    // Notifica estado da barra superior
    useEffect(() => {
      onPaneStateChange({
        paneRole,
        paneSlotId,
        tabId,
        bookHash: book.contentHash,
        bookTitle: book.title,
        loadStatus,
        currentPage: readingState.currentPage,
        totalPages,
        viewMode: readingState.viewMode,
        effectiveScale,
        zoomMode: readingState.zoomMode,
        rotation: readingState.rotation,
        annotationMode,
        leftMarginRatio,
        rightMarginRatio,
        marginPattern,
        marginBackgroundColor,
        canUndo: !isReadOnly && undoStack.length > 0,
        canRedo: !isReadOnly && redoStack.length > 0,
        hasSelection: !isReadOnly && selectedSelection.ids.length > 0,
        hasUnsavedChanges: hasUnsavedChanges || hasDirtyWorkspaceLinks,
        lastSavedAt,
        outlineOpen: showOutlineDrawer,
        searchOpen: showSearchBar,
      });
    }, [
      paneRole,
      paneSlotId,
      tabId,
      isReadOnly,
      book.contentHash,
      book.title,
      loadStatus,
      readingState.currentPage,
      totalPages,
      readingState.viewMode,
      effectiveScale,
      readingState.zoomMode,
      readingState.rotation,
      annotationMode,
      leftMarginRatio,
      rightMarginRatio,
      marginPattern,
      marginBackgroundColor,
      undoStack.length,
      redoStack.length,
      selectedSelection.ids.length,
      hasUnsavedChanges,
      hasDirtyWorkspaceLinks,
      lastSavedAt,
      showOutlineDrawer,
      showSearchBar,
      onPaneStateChange,
    ]);

    useLayoutEffect(() => {
      onPaneOverlayMetricsChange();
    }, [
      pageAnnotations,
      effectiveScale,
      readingState.viewMode,
      readingState.rotation,
      readingState.currentPage,
      annotationMode,
      referenceAnnotationsVisible,
      revealedItemIds,
      leftMarginRatio,
      rightMarginRatio,
      loadStatus,
      onPaneOverlayMetricsChange,
    ]);

    const isEndpointRenderedInThisPane = useCallback(
      (ep: LinkEndpoint): boolean => {
        if (ep.bookHash !== book.contentHash) return false;
        if (!isReadOnly) {
          return Boolean(readingStateRef.current.annotationMode);
        }
        return (
          Boolean(referenceAnnotationsVisible) ||
          linkPickTargetMode === 'block' ||
          Boolean(revealedItemIds?.has(ep.itemId))
        );
      },
      [
        book.contentHash,
        isReadOnly,
        referenceAnnotationsVisible,
        linkPickTargetMode,
        revealedItemIds,
      ],
    );

    const receiveClipFromReference = useCallback(
      async (payload: ClipToStudyPayload) => {
        if (isReadOnly) return;
        const targetPage = readingStateRef.current.currentPage;
        if (!readingStateRef.current.annotationMode) {
          setReadingState((prev) => ({ ...prev, annotationMode: true }));
        }
        const dims = getPageDisplayDimensions(targetPage);
        const effLeftRatio =
          readingStateRef.current.leftMarginRatio ??
          settings.penAndMargin.defaultLeftMarginRatio;
        const effRightRatio =
          readingStateRef.current.rightMarginRatio ??
          settings.penAndMargin.defaultRightMarginRatio;
        const marginLayout: BandLayout = {
          leftMarginWidthPx: Math.round(dims.width * effLeftRatio),
          pageWidthPx: dims.width,
          rightMarginWidthPx: Math.round(dims.width * effRightRatio),
          pageHeightPx: dims.height,
          scale: effectiveScaleRef.current,
          rotation: readingStateRef.current.rotation,
        };

        const existingRightBlocks = (
          pageAnnotationsRef.current[targetPage]?.blocks ?? []
        ).filter((b) => b.zone === 'right');
        const cascadeY = Math.min(
          Math.max(24, marginLayout.pageHeightPx - 180),
          28 + existingRightBlocks.length * 36,
        );
        const zoneStart =
          marginLayout.leftMarginWidthPx + marginLayout.pageWidthPx;
        const zoneWidth = Math.max(140, marginLayout.rightMarginWidthPx);
        const boxW = Math.min(Math.max(120, zoneWidth - 24), 220);
        const boxLeft = zoneStart + Math.max(10, (zoneWidth - boxW) / 2);
        const now = Date.now();

        if (payload.mode === 'image' && payload.imageData) {
          const assetId = await handleCreateClipAsset(
            payload.imageData.blob,
            payload.imageData.width,
            payload.imageData.height,
          );
          const aspect =
            payload.imageData.height / Math.max(1, payload.imageData.width);
          const boxH = Math.min(
            Math.round(marginLayout.pageHeightPx * 0.55),
            Math.max(82, Math.round(boxW * aspect) + 26),
          );
          const norm = bandPxRectToZoneRect(
            { left: boxLeft, top: cascadeY, width: boxW, height: boxH },
            'right',
            marginLayout,
          );
          handleCreateBlock(
            targetPage,
            {
              id: makeLocalId('blk'),
              kind: 'clip',
              zone: 'right',
              x: norm.x,
              y: norm.y,
              width: norm.width,
              height: norm.height,
              assetId,
              sourceOrigin: {
                contentHash: payload.sourceBookHash,
                pageNumber: payload.sourcePageNumber,
                rect: payload.normRect,
                excerptText: payload.excerptText.trim() || undefined,
              },
              createdAt: now,
              updatedAt: now,
            },
            false,
          );
          return;
        }

        const textContent = payload.excerptText.trim();
        if (!textContent) return;
        const lines = Math.max(2, textContent.split('\n').length);
        const boxH = Math.min(260, Math.max(84, lines * 20 + 36));
        const norm = bandPxRectToZoneRect(
          { left: boxLeft, top: cascadeY, width: boxW, height: boxH },
          'right',
          marginLayout,
        );
        handleCreateBlock(
          targetPage,
          {
            id: makeLocalId('blk'),
            kind: 'clip',
            zone: 'right',
            x: norm.x,
            y: norm.y,
            width: norm.width,
            height: norm.height,
            text: textContent,
            fontSize: 13,
            sourceOrigin: {
              contentHash: payload.sourceBookHash,
              pageNumber: payload.sourcePageNumber,
              rect: payload.normRect,
              excerptText: textContent,
            },
            createdAt: now,
            updatedAt: now,
          },
          false,
        );
      },
      [
        isReadOnly,
        getPageDisplayDimensions,
        settings.penAndMargin.defaultLeftMarginRatio,
        settings.penAndMargin.defaultRightMarginRatio,
        handleCreateClipAsset,
        handleCreateBlock,
      ],
    );

    const flushPendingEdits = useCallback(async () => {
      if (isReadOnly) return;
      const activeEl = document.activeElement as HTMLElement | null;
      if (
        activeEl &&
        pagesStageRef.current?.contains(activeEl) &&
        (activeEl.tagName === 'TEXTAREA' || activeEl.tagName === 'INPUT')
      ) {
        activeEl.blur();
        await new Promise((r) => window.setTimeout(r, 16));
      }
      await flushPendingAnnotationSaves(book.contentHash);
    }, [isReadOnly, book.contentHash, flushPendingAnnotationSaves]);

    useImperativeHandle(
      ref,
      () => ({
        jumpToPage,
        focusEndpoint: (endpoint) => {
          if (
            endpoint.bookHash === book.contentHash &&
            loadedBookHashRef.current === book.contentHash &&
            loadStatus === 'ready' &&
            pdfDoc
          ) {
            executeFocusEndpoint(endpoint);
          } else {
            pendingFocusEndpointRef.current = endpoint;
          }
        },
        setViewMode: (viewMode) => {
          setReadingState((prev) => ({ ...prev, viewMode }));
        },
        setZoomCustom: (nextZoom) => {
          const clamped = clampPdfZoom(Math.round(nextZoom * 100) / 100);
          setReadingState((prev) => ({
            ...prev,
            zoom: clamped,
            zoomMode: 'custom',
          }));
        },
        setZoomMode: (zoomMode) => {
          setReadingState((prev) => ({
            ...prev,
            zoom: effectiveScaleRef.current,
            zoomMode,
          }));
        },
        rotate90: () => {
          setReadingState((prev) => ({
            ...prev,
            rotation: ((prev.rotation + 90) % 360) as 0 | 90 | 180 | 270,
          }));
        },
        toggleAnnotationMode,
        updateBookMargins: (patch) => {
          if (isReadOnly) return;
          setReadingState((prev) => ({ ...prev, ...patch }));
        },
        saveNow: () => flushPendingAnnotationSaves(book.contentHash),
        flushPendingEdits,
        receiveClipFromReference,
        undo: handleUndo,
        redo: handleRedo,
        deleteSelection: handleDeleteSelection,
        clearPaneSelections: () => {
          setSelectedBlock(null);
          setSelectedAnchor(null);
        },
        pushLinkHistory: (added, removed) => {
          if (isReadOnly) return;
          pushHistoryEntry({ kind: 'link-delta', added, removed });
        },
        getStageMetrics: () => {
          const container = scrollContainerRef.current;
          const r = container?.getBoundingClientRect();
          return {
            paneSlotId,
            paneRole,
            bookHash: book.contentHash,
            annotationMode,
            isEndpointRendered: isEndpointRenderedInThisPane,
            scrollViewportRect: r
              ? {
                  left: r.left,
                  top: r.top,
                  right: r.right,
                  bottom: r.bottom,
                }
              : null,
            pageAnnotations: pageAnnotationsRef.current,
            getBandLayoutForPage,
          };
        },
        toggleOutline: () => setShowOutlineDrawer((v) => !v),
        toggleSearch: () => {
          setShowSearchBar((prev) => {
            const next = !prev;
            if (next) {
              window.requestAnimationFrame(() => searchInputRef.current?.focus());
            }
            return next;
          });
        },
      }),
      [
        paneSlotId,
        paneRole,
        isReadOnly,
        book.contentHash,
        loadStatus,
        pdfDoc,
        annotationMode,
        jumpToPage,
        executeFocusEndpoint,
        toggleAnnotationMode,
        flushPendingAnnotationSaves,
        flushPendingEdits,
        receiveClipFromReference,
        handleUndo,
        handleRedo,
        handleDeleteSelection,
        pushHistoryEntry,
        isEndpointRenderedInThisPane,
        getBandLayoutForPage,
      ],
    );

    const effectiveAppearance: PageAppearanceConfig =
      readingState.pageAppearanceOverride ?? settings.pageAppearance;

    const allPageNumbers = useMemo(
      () => Array.from({ length: totalPages }, (_, i) => i + 1),
      [totalPages],
    );

    const switcherBooks = isReadOnly
      ? libraryBooks
      : libraryBooks.filter((b) => b.contentHash !== otherPaneBookHash);

    const effectiveTargetHighlight = linkTargetHighlight ?? localTargetPulse;

    const combinedVisibleCurveLinkIds = useMemo(() => {
      const merged = new Set<string>(localCurveLinkIds);
      if (externalVisibleCurveLinkIds) {
        for (const id of externalVisibleCurveLinkIds) {
          merged.add(id);
        }
      }
      return merged;
    }, [localCurveLinkIds, externalVisibleCurveLinkIds]);

    const showPagePickBanner =
      linkPickTargetMode === 'page' &&
      (!linkPickTargetBookHash || linkPickTargetBookHash === book.contentHash);

    return (
      <section
        data-testid={`reader-pane-${paneRole}`}
        data-pane-role={paneRole}
        data-pane-slot={paneSlotId}
        data-pane-tab-id={tabId}
        data-pane-book-hash={book.contentHash}
        aria-label={`${paneRole === 'study' ? 'Estudo' : 'Consulta'}: ${book.title}`}
        onPointerDownCapture={() => {
          onFocusPane(paneRole);
          if (!isReadOnly && annotationMode) {
            searchIndexer.pauseForActivity('writing', 1400);
          }
        }}
        onKeyDownCapture={() => {
          if (!isReadOnly && annotationMode) {
            searchIndexer.pauseForActivity('writing', 1400);
          }
        }}
        className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
        style={{
          outline:
            isSplitMode && paneRole === 'study'
              ? '1px solid color-mix(in srgb, var(--kt-accent) 45%, transparent)'
              : isSplitMode && isFocused
                ? '1px solid var(--kt-border)'
                : '1px solid transparent',
          outlineOffset: '-1px',
        }}
      >
        {/* Faixa compacta de identificação ESTUDO vs CONSULTA */}
        {isSplitMode && (
          <div
            data-testid={`pane-header-${paneRole}`}
            className="relative z-30 flex min-h-[34px] shrink-0 flex-wrap items-center justify-between gap-2 border-b px-2.5 py-1 text-xs"
            style={{
              backgroundColor: 'var(--kt-surface)',
              borderColor: 'var(--kt-border)',
            }}
          >
            <div className="flex min-w-0 items-center gap-1.5">
              <span
                data-testid={`pane-role-badge-${paneRole}`}
                title={
                  paneRole === 'study'
                    ? 'Área ativa de escrita e edição'
                    : 'Somente leitura — não edita nem recebe escrita'
                }
                className="shrink-0 rounded px-1.5 py-0.5 font-mono-tabular text-[10px] font-bold tracking-wide"
                style={{
                  backgroundColor:
                    paneRole === 'study'
                      ? 'var(--kt-accent)'
                      : 'var(--kt-surface-elevated)',
                  color:
                    paneRole === 'study'
                      ? 'var(--kt-accent-contrast)'
                      : 'var(--kt-text-muted)',
                  border:
                    paneRole === 'reference'
                      ? '1px solid var(--kt-border)'
                      : undefined,
                }}
              >
                {paneRole === 'study' ? 'ESTUDO' : 'CONSULTA'}
              </span>
              <span
                className="truncate font-medium"
                title={book.title}
                style={{ color: 'var(--kt-text)' }}
              >
                {book.title}
              </span>
              <span
                className="shrink-0 font-mono-tabular text-[11px]"
                style={{ color: 'var(--kt-text-muted)' }}
              >
                {formatCompactPageBadge(
                  readingState.currentPage,
                  totalPages,
                  book.pageNumberRules,
                )}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                data-testid={`${paneRole}-outline-toggle`}
                onClick={() => setShowOutlineDrawer((v) => !v)}
                aria-pressed={showOutlineDrawer}
                title="Sumário e marcadores deste livro"
                className="flex h-6 items-center gap-1 rounded border px-1.5 text-[11px] font-medium"
                style={{
                  borderColor: showOutlineDrawer
                    ? 'var(--kt-accent)'
                    : 'var(--kt-border)',
                  backgroundColor: 'var(--kt-surface-elevated)',
                  color: 'var(--kt-text)',
                }}
              >
                <BookMarked size={11} />
                <span className="hidden lg:inline">Sumário</span>
              </button>

              <button
                type="button"
                data-testid={`${paneRole}-search-toggle`}
                onClick={() => {
                  setShowSearchBar((v) => {
                    const next = !v;
                    if (next) {
                      window.requestAnimationFrame(() =>
                        searchInputRef.current?.focus(),
                      );
                    }
                    return next;
                  });
                }}
                aria-pressed={showSearchBar}
                title="Pesquisar neste livro (Ctrl+F)"
                className="flex h-6 items-center gap-1 rounded border px-1.5 text-[11px] font-medium"
                style={{
                  borderColor: showSearchBar
                    ? 'var(--kt-accent)'
                    : 'var(--kt-border)',
                  backgroundColor: 'var(--kt-surface-elevated)',
                  color: 'var(--kt-text)',
                }}
              >
                <Search size={11} />
                <span className="hidden lg:inline">Pesquisar</span>
              </button>

              {isReadOnly && (
                <>
                  <button
                    type="button"
                    data-testid="reference-clip-toggle"
                    onClick={() => setIsClipToStudyActive((v) => !v)}
                    aria-pressed={isClipToStudyActive}
                    title="Selecionar região da consulta para enviar ou arrastar ao Estudo"
                    className="flex h-6 items-center gap-1 rounded border px-1.5 text-[11px] font-medium"
                    style={{
                      borderColor: isClipToStudyActive
                        ? 'var(--kt-accent)'
                        : 'var(--kt-border)',
                      backgroundColor: isClipToStudyActive
                        ? 'color-mix(in srgb, var(--kt-accent) 16%, var(--kt-surface-elevated))'
                        : 'var(--kt-surface-elevated)',
                      color: 'var(--kt-text)',
                    }}
                  >
                    <Crop size={11} />
                    <span className="hidden lg:inline">Recortar</span>
                  </button>

                  {onToggleReferenceAnnotations && (
                    <button
                      type="button"
                      data-testid="reference-annotations-toggle"
                      onClick={onToggleReferenceAnnotations}
                      aria-pressed={Boolean(referenceAnnotationsVisible)}
                      title={
                        referenceAnnotationsVisible
                          ? 'Ocultar anotações da consulta'
                          : 'Exibir anotações existentes em modo leitura'
                      }
                      className="flex h-6 items-center gap-1 rounded border px-1.5 text-[11px] font-medium"
                      style={{
                        borderColor: referenceAnnotationsVisible
                          ? 'var(--kt-accent)'
                          : 'var(--kt-border)',
                        backgroundColor: 'var(--kt-surface-elevated)',
                        color: 'var(--kt-text)',
                      }}
                    >
                      {referenceAnnotationsVisible ? (
                        <EyeOff size={11} />
                      ) : (
                        <Eye size={11} />
                      )}
                      <span className="hidden xl:inline">
                        {referenceAnnotationsVisible
                          ? 'Ocultar anot.'
                          : 'Ver anot.'}
                      </span>
                    </button>
                  )}

                  {canReturnReference && onReturnPreviousReference && (
                    <button
                      type="button"
                      data-testid="reference-history-back"
                      onClick={onReturnPreviousReference}
                      title="Voltar à consulta anterior"
                      className="flex h-6 items-center gap-1 rounded border px-1.5 text-[11px] font-medium"
                      style={{
                        borderColor: 'var(--kt-border)',
                        backgroundColor: 'var(--kt-surface-elevated)',
                        color: 'var(--kt-text)',
                      }}
                    >
                      <History size={11} />
                      <span className="hidden xl:inline">Anterior</span>
                    </button>
                  )}
                </>
              )}

              {onSwitchPaneBook && (
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setShowBookSwitcher((v) => !v)}
                    aria-expanded={showBookSwitcher}
                    aria-label={`Trocar livro da área ${paneRole === 'study' ? 'Estudo' : 'Consulta'}`}
                    title="Trocar livro exibido neste painel"
                    className="flex h-6 items-center gap-1 rounded border px-1.5 text-[11px] font-medium"
                    style={{
                      borderColor: 'var(--kt-border)',
                      backgroundColor: 'var(--kt-surface-elevated)',
                      color: 'var(--kt-text)',
                    }}
                  >
                    <BookOpen size={11} />
                    <span className="hidden sm:inline">Livro</span>
                    <ChevronDown size={11} />
                  </button>

                  {showBookSwitcher && (
                    <div
                      role="region"
                      aria-label={`Escolher livro para ${paneRole === 'study' ? 'Estudo' : 'Consulta'}`}
                      className="absolute top-full right-0 z-50 mt-1 max-h-64 w-64 overflow-y-auto rounded-lg border p-1.5 shadow-xl"
                      style={{
                        backgroundColor: 'var(--kt-surface)',
                        borderColor: 'var(--kt-border)',
                      }}
                    >
                      {switcherBooks.map((candidate) => {
                        const isCurrent =
                          candidate.contentHash === book.contentHash;
                        return (
                          <button
                            key={candidate.contentHash}
                            type="button"
                            onClick={() => {
                              setShowBookSwitcher(false);
                              onSwitchPaneBook(candidate);
                            }}
                            className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-black/10"
                            style={{
                              backgroundColor: isCurrent
                                ? 'var(--kt-surface-elevated)'
                                : undefined,
                              color: isCurrent
                                ? 'var(--kt-accent)'
                                : 'var(--kt-text)',
                            }}
                          >
                            <span className="truncate font-medium">
                              {candidate.title}
                            </span>
                            <span
                              className="shrink-0 font-mono-tabular text-[10px]"
                              style={{ color: 'var(--kt-text-muted)' }}
                            >
                              {candidate.pageCount}p
                            </span>
                          </button>
                        );
                      })}
                      <button
                        type="button"
                        onClick={() => {
                          setShowBookSwitcher(false);
                          onReimportRequest();
                        }}
                        className="mt-1 flex w-full items-center gap-1.5 border-t px-2 py-1.5 text-left text-xs font-medium"
                        style={{
                          borderColor: 'var(--kt-border)',
                          color: 'var(--kt-accent)',
                        }}
                      >
                        <FilePlus2 size={12} />
                        <span>Importar outro PDF...</span>
                      </button>
                    </div>
                  )}
                </div>
              )}

              {isReadOnly && onCloseReferencePane && (
                <button
                  type="button"
                  data-testid="close-reference-pane-btn"
                  onClick={onCloseReferencePane}
                  aria-label="Fechar Consulta"
                  title="Fechar painel de Consulta"
                  className="flex h-6 w-6 items-center justify-center rounded border hover:text-red-400"
                  style={{
                    borderColor: 'var(--kt-border)',
                    backgroundColor: 'var(--kt-surface-elevated)',
                    color: 'var(--kt-text-muted)',
                  }}
                >
                  <X size={12} />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Barra de busca e resultados (disponível em ESTUDO e CONSULTA) */}
        {showSearchBar && (
          <div
            data-testid={`${paneRole}-search-bar`}
            className="shrink-0 border-b text-xs"
            style={{
              backgroundColor: 'var(--kt-surface-elevated)',
              borderColor: 'var(--kt-border)',
            }}
          >
            <div className="flex flex-wrap items-center gap-1.5 px-2.5 py-1.5">
              <Search size={13} style={{ color: 'var(--kt-text-muted)' }} />
              <input
                ref={searchInputRef}
                type="text"
                autoFocus
                dir="auto"
                aria-label={`Pesquisar texto (${paneRole === 'study' ? 'Estudo' : 'Consulta'})`}
                placeholder="Buscar termo neste livro..."
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    if (
                      searchInput.trim() !== activeSearchQuery ||
                      searchMatches.length === 0
                    ) {
                      void runSearch(searchInput);
                    } else {
                      navigateSearchMatch(e.shiftKey ? -1 : 1);
                    }
                  } else if (e.key === 'Escape') {
                    e.stopPropagation();
                    setShowSearchBar(false);
                    setActiveSearchQuery('');
                    setSearchMatches([]);
                    setSearchScannedPagesCount(0);
                  }
                }}
                className="min-w-[140px] flex-1 rounded border px-2 py-1 text-xs outline-none"
                style={{
                  borderColor: 'var(--kt-border)',
                  backgroundColor: 'var(--kt-surface)',
                  color: 'var(--kt-text)',
                }}
              />
              <button
                type="button"
                onClick={() => void runSearch(searchInput)}
                disabled={isSearching}
                className="rounded border px-2 py-1 text-[11px] font-medium"
                style={{
                  borderColor: 'var(--kt-border)',
                  backgroundColor: 'var(--kt-surface)',
                }}
              >
                {isSearching ? 'Buscando...' : 'Buscar'}
              </button>

              {searchMatches.length > 0 && (
                <>
                  <span
                    data-testid={`${paneRole}-search-counter`}
                    className="font-mono-tabular text-[11px]"
                    style={{ color: 'var(--kt-text-muted)' }}
                  >
                    {searchMatchIdx + 1}/{searchMatches.length}
                  </span>
                  <button
                    type="button"
                    aria-label="Resultado anterior (Shift+Enter)"
                    title="Anterior (Shift+Enter)"
                    onClick={() => navigateSearchMatch(-1)}
                    className="flex h-6 w-6 items-center justify-center rounded border"
                    style={{ borderColor: 'var(--kt-border)' }}
                  >
                    <ChevronUp size={12} />
                  </button>
                  <button
                    type="button"
                    aria-label="Próximo resultado (Enter)"
                    title="Próximo (Enter)"
                    onClick={() => navigateSearchMatch(1)}
                    className="flex h-6 w-6 items-center justify-center rounded border"
                    style={{ borderColor: 'var(--kt-border)' }}
                  >
                    <ChevronDown size={12} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowSearchResultsList((v) => !v)}
                    aria-pressed={showSearchResultsList}
                    title="Exibir ou recolher lista de trechos"
                    className="flex h-6 items-center gap-1 rounded border px-1.5 text-[11px]"
                    style={{
                      borderColor: showSearchResultsList
                        ? 'var(--kt-accent)'
                        : 'var(--kt-border)',
                    }}
                  >
                    <List size={11} />
                    <span className="hidden sm:inline">Trechos</span>
                  </button>
                </>
              )}

              {activeSearchQuery && searchMatches.length === 0 && !isSearching && (
                <span
                  data-testid={`${paneRole}-search-empty`}
                  className="text-[11px]"
                  style={{ color: 'var(--kt-text-muted)' }}
                >
                  0 ocorrências
                </span>
              )}

              {/* Progresso discreto da indexação em segundo plano */}
              {bookIndexProgress && !bookIndexProgress.done && (
                <span
                  data-testid={`${paneRole}-indexing-status`}
                  className="flex items-center gap-1 font-mono-tabular text-[10px]"
                  style={{ color: 'var(--kt-text-muted)' }}
                >
                  <span>
                    {indexerSnapshot.pauseReason
                      ? `Pausado (${
                          indexerSnapshot.pauseReason === 'writing'
                            ? 'escrita'
                            : indexerSnapshot.pauseReason === 'scrolling'
                              ? 'rolagem'
                              : 'manual'
                        })`
                      : `Índice ${bookIndexProgress.indexedPages}/${bookIndexProgress.totalPages}`}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      searchIndexer.setManualPause(
                        indexerSnapshot.pauseReason !== 'manual',
                      )
                    }
                    aria-label={
                      indexerSnapshot.pauseReason === 'manual'
                        ? 'Retomar indexação'
                        : 'Pausar indexação'
                    }
                    title={
                      indexerSnapshot.pauseReason === 'manual'
                        ? 'Retomar indexação em segundo plano'
                        : 'Pausar indexação em segundo plano'
                    }
                    className="flex h-5 w-5 items-center justify-center rounded border"
                    style={{ borderColor: 'var(--kt-border)' }}
                  >
                    {indexerSnapshot.pauseReason === 'manual' ? (
                      <Play size={10} />
                    ) : (
                      <Pause size={10} />
                    )}
                  </button>
                </span>
              )}

              <button
                type="button"
                aria-label="Fechar busca"
                onClick={() => {
                  setShowSearchBar(false);
                  setActiveSearchQuery('');
                  setSearchMatches([]);
                  setSearchScannedPagesCount(0);
                }}
                className="flex h-6 w-6 items-center justify-center rounded"
                style={{ color: 'var(--kt-text-muted)' }}
              >
                <X size={12} />
              </button>
            </div>

            {activeSearchQuery && searchScannedPagesCount > 0 && !isSearching && (
              <div
                data-testid={`${paneRole}-scanned-notice`}
                className="flex items-center gap-1.5 border-t px-2.5 py-1 text-[11px]"
                style={{
                  borderColor: 'var(--kt-border)',
                  color: 'var(--kt-text-muted)',
                }}
              >
                <AlertCircle size={12} className="shrink-0" />
                <span>
                  {searchScannedPagesCount}{' '}
                  {searchScannedPagesCount === 1
                    ? 'página escaneada sem camada de texto pesquisável'
                    : 'páginas escaneadas sem camada de texto pesquisável'}{' '}
                  (sem OCR).
                </span>
              </div>
            )}

            {showSearchResultsList && searchMatches.length > 0 && (
              <div
                data-testid={`${paneRole}-search-results`}
                className="max-h-44 space-y-1 overflow-y-auto border-t p-1.5"
                style={{
                  borderColor: 'var(--kt-border)',
                  backgroundColor: 'var(--kt-surface)',
                }}
              >
                {searchMatches.map((m, idx) => {
                  const active = idx === searchMatchIdx;
                  return (
                    <button
                      key={`${m.pageNumber}-${idx}`}
                      type="button"
                      data-testid={`${paneRole}-search-hit-${idx}`}
                      onClick={() => {
                        setSearchMatchIdx(idx);
                        jumpToPage(m.pageNumber);
                      }}
                      className="flex w-full items-start justify-between gap-2 rounded-md border px-2 py-1 text-left text-xs kt-transition hover:bg-black/10"
                      style={{
                        borderColor: active
                          ? 'var(--kt-accent)'
                          : 'transparent',
                        backgroundColor: active
                          ? 'color-mix(in srgb, var(--kt-accent) 12%, var(--kt-surface-elevated))'
                          : 'transparent',
                      }}
                    >
                      <span
                        dir={m.isRtl ? 'rtl' : 'auto'}
                        className="min-w-0 flex-1 leading-snug"
                      >
                        <span style={{ color: 'var(--kt-text-muted)' }}>
                          {m.before}
                        </span>
                        <mark
                          className="rounded px-0.5 font-semibold"
                          style={{
                            backgroundColor:
                              'color-mix(in srgb, var(--kt-accent) 32%, transparent)',
                            color: 'var(--kt-text)',
                          }}
                        >
                          {m.match}
                        </mark>
                        <span style={{ color: 'var(--kt-text-muted)' }}>
                          {m.after}
                        </span>
                      </span>
                      <span
                        className="shrink-0 font-mono-tabular text-[10px]"
                        style={{ color: 'var(--kt-text-muted)' }}
                      >
                        {formatCompactPageBadge(
                          m.pageNumber,
                          totalPages,
                          book.pageNumberRules,
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Faixa de marcação de página inteira como destino de ligação */}
        {showPagePickBanner && onPickLinkTarget && (
          <div
            data-testid={`pick-page-banner-${paneRole}`}
            className="flex shrink-0 items-center justify-between gap-2 border-b px-3 py-1.5 text-xs"
            style={{
              backgroundColor:
                'color-mix(in srgb, var(--kt-accent) 12%, var(--kt-surface))',
              borderColor: 'var(--kt-accent)',
            }}
          >
            <span>
              Navegue até a página desejada e marque como destino da ligação.
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                data-testid="pick-current-page-target"
                onClick={() => {
                  const anchor: PdfAnchorRecord = {
                    id: makeLocalId('anc'),
                    pageNumber: readingState.currentPage,
                    rects: [{ x: 0.04, y: 0.03, width: 0.92, height: 0.06 }],
                    excerpt: `Página ${readingState.currentPage}`,
                    createdAt: Date.now(),
                  };
                  handleCreatePdfAnchor(readingState.currentPage, anchor);
                  onPickLinkTarget(
                    {
                      bookHash: book.contentHash,
                      pageNumber: readingState.currentPage,
                      itemType: 'pdf-anchor',
                      itemId: anchor.id,
                    },
                    `Página ${readingState.currentPage}`,
                  );
                }}
                className="flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold"
                style={{
                  backgroundColor: 'var(--kt-accent)',
                  color: 'var(--kt-accent-contrast)',
                }}
              >
                <BookmarkPlus size={12} />
                <span>Marcar p. {readingState.currentPage} como destino</span>
              </button>
              {onCancelLinkCreation && (
                <button
                  type="button"
                  onClick={onCancelLinkCreation}
                  className="rounded-md border px-2 py-1 text-[11px]"
                  style={{ borderColor: 'var(--kt-border)' }}
                >
                  Cancelar
                </button>
              )}
            </div>
          </div>
        )}

        {/* Corpo do painel: Sumário recolhível + Área de rolagem do PDF */}
        <div className="relative flex min-h-0 flex-1 overflow-hidden">
          <BookOutlineDrawer
            isOpen={showOutlineDrawer}
            pdfOutline={pdfOutline}
            isLoadingOutline={isLoadingOutline}
            outlineRenames={book.outlineRenames}
            manualOutlineItems={book.manualOutlineItems}
            pageNumberRules={book.pageNumberRules}
            currentPage={readingState.currentPage}
            totalPages={totalPages}
            onJumpToPage={jumpToPage}
            onRenameOutlineNode={handleRenameOutlineNode}
            onResetPdfOutlineRename={handleResetPdfOutlineRename}
            onAddManualOutlineItem={handleAddManualOutlineItem}
            onDeleteManualOutlineItem={handleDeleteManualOutlineItem}
            onClose={() => setShowOutlineDrawer(false)}
          />

          <div
            ref={scrollContainerRef}
            data-testid={`pane-scroll-${paneRole}`}
            data-pane-scroll={paneRole}
            onScroll={handleScroll}
            className="relative z-10 isolate flex-1 overflow-auto p-5"
            style={{ backgroundColor: 'var(--kt-bg)', touchAction: 'pan-x pan-y' }}
          >
          {loadStatus === 'loading' && (
            <div
              className="flex h-full items-center justify-center text-sm"
              style={{ color: 'var(--kt-text-muted)' }}
            >
              Carregando documento...
            </div>
          )}

          {loadStatus === 'needs-permission' && (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
              <p
                className="max-w-md text-sm"
                style={{ color: 'var(--kt-text-muted)' }}
              >
                Este livro está vinculado diretamente ao arquivo no computador.
                Autorize a leitura para reabri-lo neste painel.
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
            <div
              role="alert"
              data-testid="reader-load-error"
              className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center"
            >
              <p className="max-w-md text-sm leading-relaxed text-red-400">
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

          {loadStatus === 'ready' &&
            pdfDoc &&
            (() => {
              const renderWindowRadius = isSplitMode ? 1 : 2;
              const mountedPageSet = new Set<number>();
              if (readingState.viewMode === 'single') {
                mountedPageSet.add(readingState.currentPage);
              } else {
                const startWin = Math.max(
                  1,
                  readingState.currentPage - renderWindowRadius,
                );
                const endWin = Math.min(
                  totalPages,
                  readingState.currentPage + renderWindowRadius,
                );
                for (let p = startWin; p <= endWin; p++) {
                  mountedPageSet.add(p);
                }
                if (selectedSelection.ids.length > 0) {
                  mountedPageSet.add(selectedSelection.pageNumber);
                }
                if (selectedBlock) {
                  mountedPageSet.add(selectedBlock.pageNumber);
                }
                if (selectedAnchor) {
                  mountedPageSet.add(selectedAnchor.pageNumber);
                }
                if (highlightedOriginRect) {
                  mountedPageSet.add(highlightedOriginRect.pageNumber);
                }
                if (
                  effectiveTargetHighlight &&
                  effectiveTargetHighlight.bookHash === book.contentHash
                ) {
                  mountedPageSet.add(effectiveTargetHighlight.pageNumber);
                }
              }
              const layoutVersionKey = `${effectiveScale}-${readingState.viewMode}-${readingState.rotation}-${leftMarginRatio}-${rightMarginRatio}-${readingState.currentPage}-${annotationMode}-${referenceAnnotationsVisible}-${Object.keys(pageAnnotations).length}`;

              const renderBand = (pageNum: number, shouldRender: boolean) => {
                const dims = getPageDisplayDimensions(pageNum);
                const leftW = annotationMode
                  ? Math.round(dims.width * leftMarginRatio)
                  : 0;
                const rightW = annotationMode
                  ? Math.round(dims.width * rightMarginRatio)
                  : 0;
                if (!shouldRender) {
                  return (
                    <div
                      key={pageNum}
                      data-page-number={pageNum}
                      data-band-page={pageNum}
                      data-placeholder-page={pageNum}
                      className="mx-auto shrink-0 rounded-sm border"
                      style={{
                        width: `${Math.max(1, Math.floor(leftW + dims.width + rightW))}px`,
                        height: `${Math.max(1, Math.floor(dims.height))}px`,
                        borderColor: 'var(--kt-border)',
                        backgroundColor: 'var(--kt-surface-elevated)',
                        opacity: 0.45,
                      }}
                    />
                  );
                }
                const rec =
                  pageAnnotations[pageNum] ??
                  createEmptyPageAnnotation(book.contentHash, pageNum);
                return (
                  <AnnotatedPageBand
                    key={pageNum}
                    pdf={pdfDoc}
                    bookHash={book.contentHash}
                    pageNumber={pageNum}
                    pageWidthPx={dims.width}
                    pageHeightPx={dims.height}
                    leftMarginWidthPx={Math.round(dims.width * leftMarginRatio)}
                    rightMarginWidthPx={Math.round(
                      dims.width * rightMarginRatio,
                    )}
                    scale={effectiveScale}
                    rotation={readingState.rotation}
                    appearance={effectiveAppearance}
                    effectiveTheme={effectiveTheme}
                    accentColor={settings.accentColor}
                    shouldRender={shouldRender}
                    annotationMode={annotationMode}
                    readOnly={isReadOnly}
                    referenceAnnotationsVisible={referenceAnnotationsVisible}
                    revealedItemIds={revealedItemIds}
                    searchQuery={activeSearchQuery}
                    isClipToStudyActive={isReadOnly && isClipToStudyActive}
                    linkPickTargetMode={
                      !linkPickTargetBookHash ||
                      linkPickTargetBookHash === book.contentHash
                        ? linkPickTargetMode
                        : null
                    }
                    visibleCurveLinkIds={combinedVisibleCurveLinkIds}
                    isUiOverlayOpen={isUiOverlayOpen}
                    marginPattern={marginPattern}
                    marginBackgroundColor={marginBackgroundColor}
                    pageAnnotation={rec}
                    bookLinks={bookLinks}
                    bookTitlesByHash={bookTitlesByHash}
                    mountedPageSet={mountedPageSet}
                    activeTool={activeTool}
                    penSettings={settings.penAndMargin}
                    selectedStrokeIds={
                      !isReadOnly && selectedSelection.pageNumber === pageNum
                        ? selectedSelection.ids
                        : []
                    }
                    selectedBlockId={
                      selectedBlock?.pageNumber === pageNum
                        ? selectedBlock.blockId
                        : null
                    }
                    selectedAnchorId={
                      selectedAnchor?.pageNumber === pageNum
                        ? selectedAnchor.anchorId
                        : null
                    }
                    autoFocusBlockId={isReadOnly ? null : autoFocusBlockId}
                    assetUrls={assetUrls}
                    isAnyLinkDragging={!isReadOnly && Boolean(pendingLinkDrag)}
                    linkTargetHighlight={effectiveTargetHighlight}
                    highlightedOriginRect={highlightedOriginRect}
                    scrollContainerRef={scrollContainerRef}
                    onCommitStrokesChange={handleCommitStrokesChange}
                    onSelectStrokes={handleSelectStrokes}
                    onClearAutoFocusBlock={() => setAutoFocusBlockId(null)}
                    onSelectBlock={(pNum, id) => {
                      setSelectedBlock(
                        id ? { pageNumber: pNum, blockId: id } : null,
                      );
                      if (id) {
                        setSelectedAnchor(null);
                        onSelectLink(null);
                      }
                    }}
                    onSelectAnchor={(pNum, id) => {
                      setSelectedAnchor(
                        id ? { pageNumber: pNum, anchorId: id } : null,
                      );
                      if (id) {
                        setSelectedBlock(null);
                        onSelectLink(null);
                      }
                    }}
                    onCreateBlock={handleCreateBlock}
                    onPreviewBlockUpdate={handlePreviewBlockUpdate}
                    onCommitBlockUpdate={handleCommitBlockUpdate}
                    onDeleteBlock={handleDeleteBlock}
                    onCreatePdfAnchor={handleCreatePdfAnchor}
                    onDeletePdfAnchor={handleDeletePdfAnchor}
                    onCreateClipAsset={handleCreateClipAsset}
                    onJumpToOrigin={handleJumpToOrigin}
                    onJumpToEndpoint={onJumpToEndpoint}
                    onOpenInNewTab={onOpenInNewTab}
                    onCreateLinkFromItem={onCreateLinkFromItem}
                    onPickLinkTarget={onPickLinkTarget}
                    onSendClipToStudy={onSendClipToStudy}
                    onStartLinkDrag={onStartLinkDrag}
                    onHoverLinkTarget={onHoverLinkTarget}
                    onOpenRadialMenu={(pos) => {
                      if (!isReadOnly) setRadialMenuPos(pos);
                    }}
                    onPenDetected={() => {}}
                    lastPenTimestampRef={lastPenTimestampRef}
                    isPinchZoomingRef={isPinchZoomingRef}
                  />
                );
              };

              return (
                <div
                  ref={pagesStageRef}
                  className={
                    readingState.viewMode === 'single'
                      ? 'relative flex min-h-full w-max min-w-full items-start justify-center'
                      : 'relative flex w-max min-w-full flex-col items-center gap-5'
                  }
                >
                  {readingState.viewMode === 'single'
                    ? renderBand(readingState.currentPage, true)
                    : allPageNumbers.map((pageNum) =>
                        renderBand(pageNum, mountedPageSet.has(pageNum)),
                      )}

                  <LinkOverlaySvg
                    stageRef={pagesStageRef}
                    scrollContainerRef={scrollContainerRef}
                    activeBookHash={book.contentHash}
                    links={bookLinks}
                    pageAnnotations={pageAnnotations}
                    getBandLayoutForPage={getBandLayoutForPage}
                    layoutVersionKey={layoutVersionKey}
                    selectedLinkId={selectedLinkId}
                    pendingLinkDrag={isReadOnly ? null : pendingLinkDrag}
                    showDragPreview={!isReadOnly && !isSplitMode}
                    readOnly={isReadOnly}
                    excludeLinkIds={externalVisibleCurveLinkIds}
                    isEndpointVisibleInPane={isEndpointRenderedInThisPane}
                    onVisibleCurveLinkIdsChange={setLocalCurveLinkIds}
                    accentColor={settings.accentColor}
                    onSelectLink={(id) => {
                      onSelectLink(id);
                      if (id) {
                        setSelectedBlock(null);
                        setSelectedAnchor(null);
                      }
                    }}
                    onUpdateLink={onUpdateLink}
                    onDeleteLink={onDeleteLink}
                  />
                </div>
              );
            })()}
          </div>
        </div>

        {!isReadOnly && (
          <RadialToolMenu
            position={radialMenuPos}
            activeTool={activeTool}
            canUndo={undoStack.length > 0}
            onSelectTool={onSelectActiveTool}
            onUndo={handleUndo}
            onClose={() => setRadialMenuPos(null)}
          />
        )}
      </section>
    );
  },
);
ReaderPane.displayName = 'ReaderPane';
