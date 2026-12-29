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
  collectAssetIdsFromBlocks,
  mergeUniqueLinks,
} from '../core/annotationIntegrity';
import {
  mergeLoadedPages,
  nextLogicalTimestamp,
  PageAnnotationSyncQueue,
} from '../core/annotationSync';
import {
  getTabSyncChannel,
  shouldApplyExternalPageUpdate,
} from '../core/tabSync';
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
  deleteAsset,
  deleteUnreferencedAssets,
  loadAsset,
  loadBookSearchIndex,
  loadLinksForBook,
  loadPageAnnotation,
  loadPdfBuffer,
  saveAsset,
  savePageAnnotationWithAsset,
  savePageAnnotationWithLinks,
  savePageAnnotationWithStatus,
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
  saveStatus: 'saved' | 'pending' | 'saving' | 'error';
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
  hasDirtyPages: (bookHash: string, pageNumbers: number[]) => boolean;
  createPdfAnchor: (pageNumber: number, anchor: PdfAnchorRecord) => void;
  applyExternalPageAnnotation: (record: PageAnnotationRecord) => void;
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
  hidePaneChrome?: boolean;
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
  onLinksAtomicallyDeleted?: (removed: LinkRecord[]) => void;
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
  onCancelLinkCreation?: () => void;
  onSendClipToStudy?: (payload: ClipToStudyPayload) => Promise<void> | void;
  onFlushWorkspaceLinks: () => Promise<void>;
  onScheduleWorkspaceLinksSave: () => void;
  hasDirtyWorkspaceLinks: boolean;
  onReimportRequest: () => void;
  pdfReloadEpoch?: number;
  onManageBook?: (book: BookRecord) => void;
  onSwitchPaneBook?: (book: BookRecord) => void;
  onToggleReferenceAnnotations?: () => void;
  onReturnPreviousReference?: () => void;
  onCloseReferencePane?: () => void;
  onPageAnnotationMutated?: (record: PageAnnotationRecord) => void;
  onCreateAnchorOnPeerBook?: (
    bookHash: string,
    pageNumber: number,
    anchor: PdfAnchorRecord,
  ) => boolean;
  onUpdateBook?: (updated: BookRecord) => Promise<void> | void;
  onPatchBook?: (
    contentHash: string,
    updater: (current: BookRecord) => BookRecord,
  ) => Promise<BookRecord | null>;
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
      hidePaneChrome = false,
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
      onLinksAtomicallyDeleted,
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
      pdfReloadEpoch = 0,
      onManageBook,
      onSwitchPaneBook,
      onToggleReferenceAnnotations,
      onReturnPreviousReference,
      onCloseReferencePane,
      onPageAnnotationMutated,
      onCreateAnchorOnPeerBook,
      onUpdateBook,
      onPatchBook,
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
    const [isSavingAnnotations, setIsSavingAnnotations] = useState(false);
    const [saveErrorMessage, setSaveErrorMessage] = useState<string | null>(null);
    const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
    const [failedLoadPages, setFailedLoadPages] = useState<number[]>([]);
    const [externalConflictPages, setExternalConflictPages] = useState<number[]>([]);
    const [retryLoadToken, setRetryLoadToken] = useState(0);

    const activeBookHashRef = useRef(book.contentHash);
    activeBookHashRef.current = book.contentHash;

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
    const pageSyncQueueRef = useRef<PageAnnotationSyncQueue>(
      new PageAnnotationSyncQueue(),
    );
    const failedLoadPagesRef = useRef<Set<number>>(new Set());
    const hasDirtyWorkspaceLinksRef = useRef(hasDirtyWorkspaceLinks);
    hasDirtyWorkspaceLinksRef.current = hasDirtyWorkspaceLinks;
    const onFlushWorkspaceLinksRef = useRef(onFlushWorkspaceLinks);
    onFlushWorkspaceLinksRef.current = onFlushWorkspaceLinks;
    const assetUrlsRef = useRef<Record<string, string>>({});
    const loadingAssetsRef = useRef<Set<string>>(new Set());
    const pendingGcAssetIdsRef = useRef<Set<string>>(new Set());
    const undoStackRef = useRef<HistoryEntry[]>(undoStack);
    undoStackRef.current = undoStack;
    const redoStackRef = useRef<HistoryEntry[]>(redoStack);
    redoStackRef.current = redoStack;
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

    // Limpa caches de página/assets apenas quando o livro (contentHash) muda.
    // Não limpa a fila dirty aqui: snapshots do livro anterior permanecem seguros
    // dentro de pageSyncQueueRef até o flush concluir.
    useEffect(() => {
      pageAnnotationsRef.current = {};
      failedLoadPagesRef.current.clear();
      setFailedLoadPages([]);
      loadingAssetsRef.current.clear();
      for (const url of Object.values(assetUrlsRef.current)) {
        URL.revokeObjectURL(url);
      }
      assetUrlsRef.current = {};
      setAssetUrls({});
      setPageAnnotations({});
      setPdfOutline([]);
      undoStackRef.current = [];
      redoStackRef.current = [];
      setUndoStack([]);
      setRedoStack([]);
      setSaveErrorMessage(null);
      setExternalConflictPages([]);
      setIsSavingAnnotations(false);
      setHasUnsavedChanges(
        pageSyncQueueRef.current.hasDirtyForBook(book.contentHash),
      );
      const activeHash = book.contentHash;
      return () => {
        if (pendingGcAssetIdsRef.current.size === 0) return;
        const candidates = Array.from(pendingGcAssetIdsRef.current);
        pendingGcAssetIdsRef.current.clear();
        // Só remove assets órfãos DEPOIS que o flush do livro anterior terminar sem pendências,
        // impedindo que uma página restaurada via Undo perca seu AssetRecord.
        void pageSyncQueueRef.current
          .flush(activeHash, savePageAnnotationWithStatus)
          .then((flushRes) => {
            if (
              flushRes.failedPages.length > 0 ||
              flushRes.remainingDirtyPages.length > 0
            ) {
              for (const id of candidates) {
                pendingGcAssetIdsRef.current.add(id);
              }
              return;
            }
            return deleteUnreferencedAssets(candidates, new Set());
          })
          .catch(() => {
            for (const id of candidates) {
              pendingGcAssetIdsRef.current.add(id);
            }
          });
      };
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
    }, [book.contentHash, pdfReloadEpoch]);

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
        const pagesToLoad: number[] = [];
        for (let p = start; p <= end; p++) {
          if (!pageAnnotationsRef.current[p]) {
            pagesToLoad.push(p);
          }
        }
        const loaded: Record<number, PageAnnotationRecord> = {};
        let failedChanged = false;
        if (pagesToLoad.length > 0) {
          await Promise.all(
            pagesToLoad.map(async (p) => {
              try {
                const rec = await loadPageAnnotation(bookHash, p);
                loaded[p] = rec;
                if (failedLoadPagesRef.current.delete(p)) {
                  failedChanged = true;
                }
              } catch (err) {
                if (!failedLoadPagesRef.current.has(p)) {
                  failedLoadPagesRef.current.add(p);
                  failedChanged = true;
                }
                recordDiagnostic(
                  'storage-error',
                  `Falha ao carregar anotações da página ${p}. Edição bloqueada para evitar sobrescrita.`,
                  {
                    stack: err instanceof Error ? err.stack : undefined,
                    context: { contentHash: bookHash, pageNumber: p },
                  },
                );
              }
            }),
          );
        }
        if (cancelled) return;
        if (failedChanged) {
          setFailedLoadPages(
            Array.from(failedLoadPagesRef.current).sort((a, b) => a - b),
          );
        }

        const dirtyPages = pageSyncQueueRef.current.getDirtyPageNumbers(bookHash);
        const nextCache: Record<number, PageAnnotationRecord> = {};
        let didEvict = false;
        for (const [keyStr, val] of Object.entries(pageAnnotationsRef.current)) {
          const pNum = Number(keyStr);
          if (
            Math.abs(pNum - readingState.currentPage) <= 8 ||
            dirtyPages.has(pNum)
          ) {
            nextCache[pNum] = val;
          } else {
            didEvict = true;
          }
        }

        const { merged, addedAny } = mergeLoadedPages(
          nextCache,
          loaded,
          dirtyPages,
          failedLoadPagesRef.current,
        );
        if (addedAny || didEvict) {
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
    }, [
      loadStatus,
      pdfDoc,
      book.contentHash,
      readingState.currentPage,
      totalPages,
      retryLoadToken,
    ]);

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

    const flushPendingAnnotationSaves = useCallback(async (bookHash: string) => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      const hasDirtyPages = pageSyncQueueRef.current.hasDirtyForBook(bookHash);
      if (!hasDirtyPages && !hasDirtyWorkspaceLinksRef.current) {
        setHasUnsavedChanges(false);
        return;
      }
      setIsSavingAnnotations(true);
      try {
        const [pageResult] = await Promise.all([
          pageSyncQueueRef.current.flush(bookHash, savePageAnnotationWithStatus),
          onFlushWorkspaceLinksRef.current(),
        ]);

        if (pageResult.failedPages.length > 0) {
          const msg = `Falha ao salvar anotações da(s) página(s) ${pageResult.failedPages.join(', ')}.`;
          recordDiagnostic('storage-error', msg, {
            stack:
              pageResult.error instanceof Error
                ? pageResult.error.stack
                : undefined,
            context: {
              contentHash: bookHash,
              failedCount: pageResult.failedPages.length,
            },
          });
          setSaveErrorMessage(msg);
          setHasUnsavedChanges(true);
          return;
        }

        setSaveErrorMessage(null);
        if (pageResult.savedRecords.length > 0) {
          setLastSavedAt(Date.now());
          const syncChannel = getTabSyncChannel();
          for (const rec of pageResult.savedRecords) {
            syncChannel.post({
              type: 'page-annotation-saved',
              contentHash: bookHash,
              pageNumber: rec.pageNumber,
              updatedAt: rec.updatedAt,
            });
          }
        }

        const stillDirty = pageSyncQueueRef.current.hasDirtyForBook(bookHash);
        setHasUnsavedChanges(stillDirty);
        if (stillDirty && saveTimerRef.current === null) {
          const delayMs = getAutoSaveIntervalMs(autoSaveIntervalRef.current);
          saveTimerRef.current = window.setTimeout(() => {
            saveTimerRef.current = null;
            void flushPendingAnnotationSaves(bookHash);
          }, delayMs);
        }
      } catch (err) {
        const msg = 'Falha ao concluir salvamento de anotações ou ligações.';
        recordDiagnostic('storage-error', msg, {
          stack: err instanceof Error ? err.stack : undefined,
          context: { contentHash: bookHash },
        });
        setSaveErrorMessage(msg);
        setHasUnsavedChanges(true);
      } finally {
        setIsSavingAnnotations(false);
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
      if (
        !pageSyncQueueRef.current.hasDirtyForBook(book.contentHash) &&
        !hasDirtyWorkspaceLinks
      ) {
        return;
      }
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
      const blurActiveEditor = () => {
        const activeEl = document.activeElement as HTMLElement | null;
        if (
          activeEl &&
          pagesStageRef.current?.contains(activeEl) &&
          (activeEl.tagName === 'TEXTAREA' || activeEl.tagName === 'INPUT')
        ) {
          activeEl.blur();
        }
      };
      const onVisibility = () => {
        if (document.visibilityState === 'hidden') {
          blurActiveEditor();
          if (pageSyncQueueRef.current.hasDirtyForBook(bookHash)) {
            void flushPendingAnnotationSaves(bookHash);
          }
        }
      };
      const onPageHide = () => {
        blurActiveEditor();
        if (pageSyncQueueRef.current.hasDirtyForBook(bookHash)) {
          void flushPendingAnnotationSaves(bookHash);
        }
      };
      document.addEventListener('visibilitychange', onVisibility);
      window.addEventListener('pagehide', onPageHide);
      return () => {
        document.removeEventListener('visibilitychange', onVisibility);
        window.removeEventListener('pagehide', onPageHide);
        blurActiveEditor();
        if (saveTimerRef.current !== null) {
          window.clearTimeout(saveTimerRef.current);
          saveTimerRef.current = null;
        }
        if (pageSyncQueueRef.current.hasDirtyForBook(bookHash)) {
          void flushPendingAnnotationSaves(bookHash);
        }
      };
    }, [book.contentHash, flushPendingAnnotationSaves]);

    const applyExternalPageAnnotation = useCallback(
      (record: PageAnnotationRecord) => {
        if (record.contentHash !== activeBookHashRef.current) return;
        const pageNum = record.pageNumber;
        const decision = shouldApplyExternalPageUpdate({
          local: pageAnnotationsRef.current[pageNum],
          incoming: record,
          isDirty: pageSyncQueueRef.current.isDirty(record.contentHash, pageNum),
          failedLoad: failedLoadPagesRef.current.has(pageNum),
          allowMissingLocal: false,
        });
        if (decision === 'conflict') {
          setExternalConflictPages((prev) =>
            prev.includes(pageNum)
              ? prev
              : [...prev, pageNum].sort((a, b) => a - b),
          );
          recordDiagnostic(
            'storage-error',
            `Conflito detectado na página ${pageNum}: alterada em outra aba enquanto há edição pendente local.`,
            { context: { contentHash: record.contentHash, pageNumber: pageNum } },
          );
          return;
        }
        if (decision !== 'apply') return;
        const nextCache = {
          ...pageAnnotationsRef.current,
          [pageNum]: record,
        };
        pageAnnotationsRef.current = nextCache;
        setPageAnnotations(nextCache);
      },
      [],
    );

    // Sincroniza atualizações de páginas vindas de outras abas sem sobrescrever edições locais pendentes
    useEffect(() => {
      const unsubscribe = getTabSyncChannel().subscribe((msg) => {
        if (msg.type !== 'page-annotation-saved') return;
        if (msg.contentHash !== activeBookHashRef.current) return;
        const pageNum = msg.pageNumber;
        const local = pageAnnotationsRef.current[pageNum];
        if (!local) return;
        if (pageSyncQueueRef.current.isDirty(msg.contentHash, pageNum)) {
          if (msg.updatedAt >= local.updatedAt) {
            setExternalConflictPages((prev) =>
              prev.includes(pageNum)
                ? prev
                : [...prev, pageNum].sort((a, b) => a - b),
            );
            recordDiagnostic(
              'storage-error',
              `A página ${pageNum} foi salva em outra aba enquanto há edição local pendente.`,
              { context: { contentHash: msg.contentHash, pageNumber: pageNum } },
            );
          }
          return;
        }
        if (msg.updatedAt < local.updatedAt) return;
        const reqBookHash = msg.contentHash;
        void loadPageAnnotation(reqBookHash, pageNum)
          .then((fresh) => {
            if (activeBookHashRef.current !== reqBookHash) return;
            applyExternalPageAnnotation(fresh);
          })
          .catch(() => {
            // Ignora falha transitória de recarga externa; leitura principal já sinaliza erros
          });
      });
      return unsubscribe;
    }, [applyExternalPageAnnotation]);

    const applyPageSnapshot = useCallback(
      (pageNumber: number, snapshot: PageSnapshot) => {
        if (failedLoadPagesRef.current.has(pageNumber)) {
          recordDiagnostic(
            'storage-error',
            `Edição bloqueada na página ${pageNumber} porque o carregamento anterior falhou.`,
            { context: { contentHash: book.contentHash, pageNumber } },
          );
          return;
        }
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
          updatedAt: nextLogicalTimestamp(existing.updatedAt),
        };
        const nextCache = {
          ...pageAnnotationsRef.current,
          [pageNumber]: updated,
        };
        pageAnnotationsRef.current = nextCache;
        setPageAnnotations(nextCache);
        pageSyncQueueRef.current.markDirty(updated);
        onPageAnnotationMutated?.(updated);
        setHasUnsavedChanges(true);
        scheduleDirtySave(book.contentHash);
      },
      [isReadOnly, book.contentHash, scheduleDirtySave, onPageAnnotationMutated],
    );

    const collectProtectedAssetIds = useCallback(
      (undoEntries: readonly HistoryEntry[], redoEntries: readonly HistoryEntry[]) => {
        const ids = new Set<string>();
        for (const entry of [...undoEntries, ...redoEntries]) {
          if (entry.kind !== 'page') continue;
          for (const id of collectAssetIdsFromBlocks(entry.before.blocks)) {
            ids.add(id);
          }
          for (const id of collectAssetIdsFromBlocks(entry.after.blocks)) {
            ids.add(id);
          }
        }
        return ids;
      },
      [],
    );

    const runAssetGc = useCallback(
      async (extraCandidates: Iterable<string> = []) => {
        const candidates = new Set<string>(pendingGcAssetIdsRef.current);
        for (const id of extraCandidates) {
          if (id) candidates.add(id);
        }
        if (candidates.size === 0) return;
        const protectedIds = collectProtectedAssetIds(
          undoStackRef.current,
          redoStackRef.current,
        );
        try {
          const deletedIds = await deleteUnreferencedAssets(candidates, protectedIds);
          if (deletedIds.length === 0) return;
          for (const id of deletedIds) {
            pendingGcAssetIdsRef.current.delete(id);
          }
          let revokedAny = false;
          const nextMap = { ...assetUrlsRef.current };
          for (const id of deletedIds) {
            if (nextMap[id]) {
              URL.revokeObjectURL(nextMap[id]);
              delete nextMap[id];
              revokedAny = true;
            }
          }
          if (revokedAny) {
            assetUrlsRef.current = nextMap;
            setAssetUrls(nextMap);
          }
        } catch {
          // Falha de GC não deve interromper o fluxo principal de edição
        }
      },
      [collectProtectedAssetIds],
    );

    const pushHistoryEntry = useCallback(
      (entry: HistoryEntry) => {
        const droppedRedoAssets = collectProtectedAssetIds([], redoStackRef.current);
        const droppedUndoAssets: string[] = [];
        const combined = [...undoStackRef.current, entry];
        let nextUndo = combined;
        if (combined.length > 50) {
          const evicted = combined.slice(0, combined.length - 50);
          for (const ev of evicted) {
            if (ev.kind === 'page') {
              droppedUndoAssets.push(
                ...collectAssetIdsFromBlocks(ev.before.blocks),
                ...collectAssetIdsFromBlocks(ev.after.blocks),
              );
            }
          }
          nextUndo = combined.slice(combined.length - 50);
        }
        undoStackRef.current = nextUndo;
        redoStackRef.current = [];
        setUndoStack(nextUndo);
        setRedoStack([]);
        const candidates = [...droppedUndoAssets, ...droppedRedoAssets].filter((id) =>
          pendingGcAssetIdsRef.current.has(id),
        );
        if (candidates.length > 0) {
          window.setTimeout(() => void runAssetGc(candidates), 0);
        }
      },
      [collectProtectedAssetIds, runAssetGc],
    );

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
        if (isReadOnly || failedLoadPagesRef.current.has(pageNumber)) return;
        searchIndexer.pauseForActivity('writing', 1400);
        const existing =
          pageAnnotationsRef.current[pageNumber] ??
          createEmptyPageAnnotation(book.contentHash, pageNumber);
        const now = nextLogicalTimestamp(existing.updatedAt);
        const nextBlocks = existing.blocks.map((b) =>
          b.id === blockId ? { ...b, ...patch, updatedAt: now } : b,
        );
        const updated: PageAnnotationRecord = {
          ...existing,
          blocks: nextBlocks,
          updatedAt: now,
        };
        const nextCache = {
          ...pageAnnotationsRef.current,
          [pageNumber]: updated,
        };
        pageAnnotationsRef.current = nextCache;
        setPageAnnotations(nextCache);
        pageSyncQueueRef.current.markDirty(updated);
        onPageAnnotationMutated?.(updated);
        setHasUnsavedChanges(true);
        scheduleDirtySave(book.contentHash);
      },
      [isReadOnly, book.contentHash, scheduleDirtySave, onPageAnnotationMutated],
    );

    const handleCommitBlockUpdate = useCallback(
      (
        pageNumber: number,
        blockId: string,
        patch: Partial<BlockRecord>,
        beforeSnapshot: BlockRecord,
      ) => {
        if (isReadOnly || failedLoadPagesRef.current.has(pageNumber)) return;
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

    const deleteEndpointAtomically = useCallback(
      async (params: {
        pageNumber: number;
        itemType: 'block' | 'pdf-anchor';
        itemId: string;
      }) => {
        const { pageNumber, itemType, itemId } = params;
        if (isReadOnly || failedLoadPagesRef.current.has(pageNumber)) return;
        const reqBookHash = activeBookHashRef.current;

        try {
          // Busca links atualizados no IndexedDB para evitar órfãos se a carga inicial não concluiu
          const dbLinks = await loadLinksForBook(reqBookHash);
          if (activeBookHashRef.current !== reqBookHash) return;
          if (failedLoadPagesRef.current.has(pageNumber)) return;
          const allLinks = mergeUniqueLinks(dbLinks, bookLinksRef.current);
          const { removed } = removeLinksForEndpoint(
            allLinks,
            reqBookHash,
            itemType,
            itemId,
          );

          // Recarrega o snapshot MAIS RECENTE após o await para não sobrescrever
          // edições concorrentes feitas na mesma página durante a leitura dos links.
          const existing =
            pageAnnotationsRef.current[pageNumber] ??
            createEmptyPageAnnotation(reqBookHash, pageNumber);
          const before: PageSnapshot = {
            strokes: existing.strokes,
            blocks: existing.blocks,
            pdfAnchors: existing.pdfAnchors,
          };
          const targetBlock =
            itemType === 'block'
              ? before.blocks.find((b) => b.id === itemId) ?? null
              : null;
          const after: PageSnapshot =
            itemType === 'block'
              ? {
                  ...before,
                  blocks: before.blocks.filter((b) => b.id !== itemId),
                }
              : {
                  ...before,
                  pdfAnchors: before.pdfAnchors.filter((a) => a.id !== itemId),
                };
          const updatedRecord: PageAnnotationRecord = {
            ...existing,
            strokes: after.strokes,
            blocks: after.blocks,
            pdfAnchors: after.pdfAnchors,
            updatedAt: nextLogicalTimestamp(existing.updatedAt),
          };

          const writeResult = await savePageAnnotationWithLinks(
            updatedRecord,
            [],
            removed.map((l) => l.id),
          );
          if (!writeResult.applied) {
            setSaveErrorMessage(
              'A página foi atualizada em outra aba antes da exclusão. Recarregue a página para tentar novamente.',
            );
            return;
          }
          if (activeBookHashRef.current !== reqBookHash) return;

          pageSyncQueueRef.current.clearPageIfNotNewer(
            reqBookHash,
            pageNumber,
            updatedRecord.updatedAt,
          );
          const nextCache = {
            ...pageAnnotationsRef.current,
            [pageNumber]: updatedRecord,
          };
          pageAnnotationsRef.current = nextCache;
          setPageAnnotations(nextCache);
          onPageAnnotationMutated?.(updatedRecord);
          setHasUnsavedChanges(pageSyncQueueRef.current.hasDirtyForBook(reqBookHash));
          setSaveErrorMessage(null);
          setLastSavedAt(Date.now());

          const syncChannel = getTabSyncChannel();
          syncChannel.post({
            type: 'page-annotation-saved',
            contentHash: reqBookHash,
            pageNumber,
            updatedAt: updatedRecord.updatedAt,
          });

          if (targetBlock?.assetId) {
            pendingGcAssetIdsRef.current.add(targetBlock.assetId);
          }

          pushHistoryEntry({
            kind: 'page',
            pageNumber,
            before,
            after,
            removedLinks: removed.length > 0 ? removed : undefined,
          });

          if (removed.length > 0) {
            if (onLinksAtomicallyDeleted) {
              onLinksAtomicallyDeleted(removed);
            } else {
              onApplyLinkDelta([], removed);
              onScheduleWorkspaceLinksSave();
            }
          }
          if (itemType === 'block') {
            setSelectedBlock((curr) => (curr?.blockId === itemId ? null : curr));
          } else {
            setSelectedAnchor((curr) => (curr?.anchorId === itemId ? null : curr));
          }
          onSelectLink(null);
        } catch (err) {
          const msg =
            itemType === 'block'
              ? 'Falha ao excluir bloco e ligações associadas. Nenhuma alteração foi aplicada.'
              : 'Falha ao excluir âncora e ligações associadas. Nenhuma alteração foi aplicada.';
          recordDiagnostic('storage-error', msg, {
            stack: err instanceof Error ? err.stack : undefined,
            context: { contentHash: reqBookHash, pageNumber, itemType, itemId },
          });
          setSaveErrorMessage(msg);
        }
      },
      [
        isReadOnly,
        getPageSnapshot,
        onPageAnnotationMutated,
        pushHistoryEntry,
        onLinksAtomicallyDeleted,
        onApplyLinkDelta,
        onScheduleWorkspaceLinksSave,
        onSelectLink,
      ],
    );

    const handleDeleteBlock = useCallback(
      (pageNumber: number, blockId: string) => {
        void deleteEndpointAtomically({
          pageNumber,
          itemType: 'block',
          itemId: blockId,
        });
      },
      [deleteEndpointAtomically],
    );

    // Única criação permitida na CONSULTA: marcar âncora de origem ou destino de ligação.
    // Quando o mesmo livro também está aberto em ESTUDO, delega ao painel ESTUDO
    // para manter fila única de gravação e evitar conflito entre painéis.
    const handleCreatePdfAnchor = useCallback(
      (pageNumber: number, anchor: PdfAnchorRecord) => {
        if (
          isReadOnly &&
          onCreateAnchorOnPeerBook?.(book.contentHash, pageNumber, anchor)
        ) {
          return;
        }
        if (failedLoadPagesRef.current.has(pageNumber)) return;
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
        book.contentHash,
        onCreateAnchorOnPeerBook,
        getPageSnapshot,
        pushHistoryEntry,
        applyPageSnapshot,
        onSelectLink,
      ],
    );

    const handleDeletePdfAnchor = useCallback(
      (pageNumber: number, anchorId: string) => {
        void deleteEndpointAtomically({
          pageNumber,
          itemType: 'pdf-anchor',
          itemId: anchorId,
        });
      },
      [deleteEndpointAtomically],
    );

    const handleCreateClipBlockWithAsset = useCallback(
      async (
        pageNumber: number,
        baseBlock: Omit<BlockRecord, 'assetId'>,
        assetData: { blob: Blob; width: number; height: number },
      ): Promise<void> => {
        if (isReadOnly || failedLoadPagesRef.current.has(pageNumber)) {
          throw new Error('Operação não permitida nesta página.');
        }
        const reqBookHash = activeBookHashRef.current;
        const assetId = makeLocalId('ast');
        const assetRec: AssetRecord = {
          id: assetId,
          mimeType: assetData.blob.type || 'image/png',
          blob: assetData.blob,
          width: assetData.width,
          height: assetData.height,
          createdAt: Date.now(),
        };
        const block: BlockRecord = { ...baseBlock, assetId };
        const before = getPageSnapshot(pageNumber);
        const after: PageSnapshot = {
          ...before,
          blocks: [...before.blocks, block],
        };
        const existing =
          pageAnnotationsRef.current[pageNumber] ??
          createEmptyPageAnnotation(reqBookHash, pageNumber);
        const updatedRecord: PageAnnotationRecord = {
          ...existing,
          strokes: after.strokes,
          blocks: after.blocks,
          pdfAnchors: after.pdfAnchors,
          updatedAt: nextLogicalTimestamp(existing.updatedAt),
        };

        try {
          // Grava página e asset atomicamente: falha no bloco ou escrita stale reverte/ignora o asset
          const writeResult = await savePageAnnotationWithAsset(
            updatedRecord,
            assetRec,
          );
          if (!writeResult.applied) {
            throw new Error(
              'A página foi atualizada em outra aba antes de salvar o recorte.',
            );
          }
        } catch (err) {
          const msg =
            err instanceof Error && err.message.includes('outra aba')
              ? err.message
              : 'Falha ao salvar recorte de imagem. Nenhum arquivo órfão foi criado.';
          recordDiagnostic('storage-error', msg, {
            stack: err instanceof Error ? err.stack : undefined,
            context: { contentHash: reqBookHash, pageNumber },
          });
          setSaveErrorMessage(msg);
          throw err;
        }

        if (activeBookHashRef.current !== reqBookHash) return;

        const objUrl = URL.createObjectURL(assetData.blob);
        const nextAssets = { ...assetUrlsRef.current, [assetId]: objUrl };
        assetUrlsRef.current = nextAssets;
        setAssetUrls(nextAssets);

        pageSyncQueueRef.current.clearPageIfNotNewer(
          reqBookHash,
          pageNumber,
          updatedRecord.updatedAt,
        );
        const nextCache = {
          ...pageAnnotationsRef.current,
          [pageNumber]: updatedRecord,
        };
        pageAnnotationsRef.current = nextCache;
        setPageAnnotations(nextCache);
        onPageAnnotationMutated?.(updatedRecord);
        setHasUnsavedChanges(pageSyncQueueRef.current.hasDirtyForBook(reqBookHash));
        setSaveErrorMessage(null);
        setLastSavedAt(Date.now());

        getTabSyncChannel().post({
          type: 'page-annotation-saved',
          contentHash: reqBookHash,
          pageNumber,
          updatedAt: updatedRecord.updatedAt,
        });

        pushHistoryEntry({ kind: 'page', pageNumber, before, after });
        setSelectedBlock({ pageNumber, blockId: block.id });
        setSelectedAnchor(null);
        onSelectLink(null);
      },
      [
        isReadOnly,
        getPageSnapshot,
        onPageAnnotationMutated,
        pushHistoryEntry,
        onSelectLink,
      ],
    );

    const handleCreateClipAsset = useCallback(
      async (blob: Blob, width: number, height: number): Promise<string> => {
        if (isReadOnly) {
          throw new Error('Operação não permitida em modo somente leitura.');
        }
        const reqBookHash = activeBookHashRef.current;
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
        // Se o livro mudou durante o saveAsset, remove o asset imediatamente para evitar órfão
        if (activeBookHashRef.current !== reqBookHash) {
          void deleteAsset(assetId).catch(() => {});
          throw new Error('Livro alterado durante a criação do asset.');
        }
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
      const stack = undoStackRef.current;
      if (stack.length === 0) return;
      const entry = stack[stack.length - 1];
      const nextUndo = stack.slice(0, -1);
      const nextRedo = [...redoStackRef.current, entry];
      undoStackRef.current = nextUndo;
      redoStackRef.current = nextRedo;
      setUndoStack(nextUndo);
      setRedoStack(nextRedo);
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
    }, [isReadOnly, applyPageSnapshot, onApplyLinkDelta, onSelectLink]);

    const handleRedo = useCallback(() => {
      if (isReadOnly) return;
      const stack = redoStackRef.current;
      if (stack.length === 0) return;
      const entry = stack[stack.length - 1];
      const nextRedo = stack.slice(0, -1);
      const nextUndo = [...undoStackRef.current, entry].slice(-50);
      redoStackRef.current = nextRedo;
      undoStackRef.current = nextUndo;
      setRedoStack(nextRedo);
      setUndoStack(nextUndo);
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
        const reqBookHash = book.contentHash;
        if (!pageAnnotationsRef.current[endpoint.pageNumber]) {
          void loadPageAnnotation(reqBookHash, endpoint.pageNumber)
            .then((rec) => {
              if (activeBookHashRef.current !== reqBookHash) return;
              if (failedLoadPagesRef.current.has(endpoint.pageNumber)) return;
              if (pageSyncQueueRef.current.isDirty(reqBookHash, endpoint.pageNumber)) {
                return;
              }
              if (pageAnnotationsRef.current[endpoint.pageNumber]) return;
              pageAnnotationsRef.current = {
                ...pageAnnotationsRef.current,
                [endpoint.pageNumber]: rec,
              };
              setPageAnnotations({ ...pageAnnotationsRef.current });
            })
            .catch((err) => {
              if (activeBookHashRef.current !== reqBookHash) return;
              if (!failedLoadPagesRef.current.has(endpoint.pageNumber)) {
                failedLoadPagesRef.current.add(endpoint.pageNumber);
                setFailedLoadPages(
                  Array.from(failedLoadPagesRef.current).sort((a, b) => a - b),
                );
              }
              recordDiagnostic(
                'storage-error',
                `Falha ao carregar anotações da página ${endpoint.pageNumber} durante foco em ligação.`,
                {
                  stack: err instanceof Error ? err.stack : undefined,
                  context: { contentHash: reqBookHash, pageNumber: endpoint.pageNumber },
                },
              );
            });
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
          if (activeBookHashRef.current !== reqBookHash) return;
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
          const reqBookHash = activeBookHashRef.current;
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
          if (activeBookHashRef.current !== reqBookHash) return;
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
          try {
            await handleCreateClipBlockWithAsset(
              targetPage,
              {
                id: makeLocalId('blk'),
                kind: 'image',
                zone: 'right',
                x: norm.x,
                y: norm.y,
                width: norm.width,
                height: norm.height,
                createdAt: now,
                updatedAt: now,
              },
              { blob: imageFile, width: imgW, height: imgH },
            );
          } catch {
            // Erro já registrado e exibido no banner de salvamento
          }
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
      handleCreateClipBlockWithAsset,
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
        const cleanTitle = sanitizeOutlineTitle(nextTitle);
        if (onPatchBook) {
          void onPatchBook(book.contentHash, (curr) => {
            if (isManual) {
              return {
                ...curr,
                manualOutlineItems: (curr.manualOutlineItems ?? []).map((item) =>
                  item.id === nodeId ? { ...item, title: cleanTitle } : item,
                ),
              };
            }
            return {
              ...curr,
              outlineRenames: {
                ...(curr.outlineRenames ?? {}),
                [nodeId]: cleanTitle,
              },
            };
          });
          return;
        }
        if (!onUpdateBook) return;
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
      [book, onPatchBook, onUpdateBook],
    );

    const handleResetPdfOutlineRename = useCallback(
      (nodeId: string) => {
        if (onPatchBook) {
          void onPatchBook(book.contentHash, (curr) => {
            if (!curr.outlineRenames?.[nodeId]) return curr;
            const nextRenames = { ...curr.outlineRenames };
            delete nextRenames[nodeId];
            return { ...curr, outlineRenames: nextRenames };
          });
          return;
        }
        if (!onUpdateBook || !book.outlineRenames?.[nodeId]) return;
        const nextRenames = { ...book.outlineRenames };
        delete nextRenames[nodeId];
        void onUpdateBook({ ...book, outlineRenames: nextRenames });
      },
      [book, onPatchBook, onUpdateBook],
    );

    const handleAddManualOutlineItem = useCallback(
      (params: {
        title: string;
        pageNumber: number;
        parentId?: string | null;
      }) => {
        const item: ManualOutlineItem = {
          id: makeLocalId('bm'),
          title: sanitizeOutlineTitle(params.title),
          pageNumber: Math.max(1, Math.min(totalPages, params.pageNumber)),
          parentId: params.parentId ?? null,
          createdAt: Date.now(),
        };
        if (onPatchBook) {
          void onPatchBook(book.contentHash, (curr) => ({
            ...curr,
            manualOutlineItems: [...(curr.manualOutlineItems ?? []), item],
          }));
          return;
        }
        if (!onUpdateBook) return;
        const nextManual = [...(book.manualOutlineItems ?? []), item];
        void onUpdateBook({ ...book, manualOutlineItems: nextManual });
      },
      [book, totalPages, onPatchBook, onUpdateBook],
    );

    const handleDeleteManualOutlineItem = useCallback(
      (itemId: string) => {
        const filterOutTree = (existing: ManualOutlineItem[]) => {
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
          return existing.filter((item) => !toRemove.has(item.id));
        };
        if (onPatchBook) {
          void onPatchBook(book.contentHash, (curr) => ({
            ...curr,
            manualOutlineItems: filterOutTree(curr.manualOutlineItems ?? []),
          }));
          return;
        }
        if (!onUpdateBook) return;
        const nextManual = filterOutTree(book.manualOutlineItems ?? []);
        void onUpdateBook({ ...book, manualOutlineItems: nextManual });
      },
      [book, onPatchBook, onUpdateBook],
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
        saveStatus: saveErrorMessage
          ? 'error'
          : isSavingAnnotations
            ? 'saving'
            : hasUnsavedChanges || hasDirtyWorkspaceLinks
              ? 'pending'
              : 'saved',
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
      isSavingAnnotations,
      saveErrorMessage,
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
          try {
            await handleCreateClipBlockWithAsset(
              targetPage,
              {
                id: makeLocalId('blk'),
                kind: 'clip',
                zone: 'right',
                x: norm.x,
                y: norm.y,
                width: norm.width,
                height: norm.height,
                sourceOrigin: {
                  contentHash: payload.sourceBookHash,
                  pageNumber: payload.sourcePageNumber,
                  rect: payload.normRect,
                  excerptText: payload.excerptText.trim() || undefined,
                },
                createdAt: now,
                updatedAt: now,
              },
              payload.imageData,
            );
          } catch {
            // Erro já registrado e exibido no banner de salvamento
          }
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
        handleCreateClipBlockWithAsset,
        handleCreateBlock,
      ],
    );

    const flushPendingEdits = useCallback(async () => {
      if (!isReadOnly) {
        const activeEl = document.activeElement as HTMLElement | null;
        if (
          activeEl &&
          pagesStageRef.current?.contains(activeEl) &&
          (activeEl.tagName === 'TEXTAREA' || activeEl.tagName === 'INPUT')
        ) {
          activeEl.blur();
          await new Promise((r) => window.setTimeout(r, 16));
        }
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
        saveNow: flushPendingEdits,
        flushPendingEdits,
        hasDirtyPages: (bookHash, pageNumbers) =>
          pageNumbers.some((p) =>
            pageSyncQueueRef.current.isDirty(bookHash, p),
          ),
        createPdfAnchor: handleCreatePdfAnchor,
        applyExternalPageAnnotation,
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
        handleCreatePdfAnchor,
        applyExternalPageAnnotation,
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
        {isSplitMode && !hidePaneChrome && (
          <div
            data-testid={`pane-header-${paneRole}`}
            className="kt-bar-in relative z-30 flex min-h-[34px] shrink-0 flex-wrap items-center justify-between gap-2 border-b px-2.5 py-1 text-xs"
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
        {showSearchBar && !hidePaneChrome && (
          <div
            data-testid={`${paneRole}-search-bar`}
            className="kt-bar-in shrink-0 border-b text-xs"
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

        {/* Avisos de falha de leitura ou salvamento de anotações */}
        {failedLoadPages.length > 0 && (
          <div
            role="alert"
            data-testid={`annotation-load-error-banner-${paneRole}`}
            className="flex shrink-0 items-center justify-between gap-2 border-b px-3 py-1.5 text-xs"
            style={{
              backgroundColor: 'rgba(220, 38, 38, 0.12)',
              borderColor: 'rgba(220, 38, 38, 0.45)',
              color: 'var(--kt-text)',
            }}
          >
            <span className="flex items-center gap-1.5">
              <AlertCircle size={13} strokeWidth={1.75} className="shrink-0 text-red-500" />
              <span>
                Falha ao carregar anotações da(s) página(s){' '}
                {failedLoadPages.join(', ')}. Edição bloqueada para proteger seus
                dados.
              </span>
            </span>
            <button
              type="button"
              onClick={() => setRetryLoadToken((n) => n + 1)}
              className="shrink-0 rounded-md border px-2 py-0.5 text-[11px] font-medium"
              style={{
                borderColor: 'rgba(220, 38, 38, 0.5)',
                backgroundColor: 'var(--kt-surface-elevated)',
                color: 'var(--kt-text)',
              }}
            >
              Tentar novamente
            </button>
          </div>
        )}

        {saveErrorMessage && (
          <div
            role="alert"
            data-testid={`annotation-save-error-banner-${paneRole}`}
            className="flex shrink-0 items-center justify-between gap-2 border-b px-3 py-1.5 text-xs"
            style={{
              backgroundColor: 'rgba(220, 38, 38, 0.12)',
              borderColor: 'rgba(220, 38, 38, 0.45)',
              color: 'var(--kt-text)',
            }}
          >
            <span className="flex items-center gap-1.5">
              <AlertCircle size={13} strokeWidth={1.75} className="shrink-0 text-red-500" />
              <span>{saveErrorMessage}</span>
            </span>
            <button
              type="button"
              onClick={() => void flushPendingEdits()}
              className="shrink-0 rounded-md border px-2 py-0.5 text-[11px] font-medium"
              style={{
                borderColor: 'rgba(220, 38, 38, 0.5)',
                backgroundColor: 'var(--kt-surface-elevated)',
                color: 'var(--kt-text)',
              }}
            >
              Tentar salvar
            </button>
          </div>
        )}

        {externalConflictPages.length > 0 && (
          <div
            role="alert"
            data-testid={`annotation-conflict-banner-${paneRole}`}
            className="flex shrink-0 items-center justify-between gap-2 border-b px-3 py-1.5 text-xs"
            style={{
              backgroundColor: 'rgba(245, 158, 11, 0.14)',
              borderColor: 'rgba(245, 158, 11, 0.45)',
              color: 'var(--kt-text)',
            }}
          >
            <span className="flex items-center gap-1.5">
              <AlertCircle size={13} strokeWidth={1.75} className="shrink-0 text-amber-500" />
              <span>
                A página {externalConflictPages.join(', ')} foi alterada em outra aba. Suas edições locais foram mantidas.
              </span>
            </span>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  const reqBookHash = activeBookHashRef.current;
                  const pagesToReload = [...externalConflictPages];
                  void Promise.all(
                    pagesToReload.map(async (p) => {
                      const fresh = await loadPageAnnotation(reqBookHash, p);
                      return { pageNumber: p, fresh };
                    }),
                  )
                    .then((results) => {
                      if (activeBookHashRef.current !== reqBookHash) return;
                      const nextCache = { ...pageAnnotationsRef.current };
                      for (const { pageNumber, fresh } of results) {
                        pageSyncQueueRef.current.clearPageIfNotNewer(
                          reqBookHash,
                          pageNumber,
                          Number.MAX_SAFE_INTEGER,
                        );
                        failedLoadPagesRef.current.delete(pageNumber);
                        nextCache[pageNumber] = fresh;
                      }
                      pageAnnotationsRef.current = nextCache;
                      setPageAnnotations(nextCache);
                      setFailedLoadPages(
                        Array.from(failedLoadPagesRef.current).sort((a, b) => a - b),
                      );
                      setHasUnsavedChanges(
                        pageSyncQueueRef.current.hasDirtyForBook(reqBookHash),
                      );
                      undoStackRef.current = [];
                      redoStackRef.current = [];
                      setUndoStack([]);
                      setRedoStack([]);
                      setExternalConflictPages([]);
                    })
                    .catch((err) => {
                      recordDiagnostic(
                        'storage-error',
                        'Falha ao recarregar página em conflito.',
                        {
                          stack: err instanceof Error ? err.stack : undefined,
                          context: { contentHash: reqBookHash },
                        },
                      );
                    });
                }}
                className="shrink-0 rounded-md border px-2 py-0.5 text-[11px] font-medium"
                style={{
                  borderColor: 'rgba(245, 158, 11, 0.5)',
                  backgroundColor: 'var(--kt-surface-elevated)',
                  color: 'var(--kt-text)',
                }}
              >
                Recarregar
              </button>
              <button
                type="button"
                onClick={() => setExternalConflictPages([])}
                className="shrink-0 rounded-md border px-2 py-0.5 text-[11px] font-medium"
                style={{
                  borderColor: 'rgba(245, 158, 11, 0.5)',
                  backgroundColor: 'var(--kt-surface-elevated)',
                  color: 'var(--kt-text)',
                }}
              >
                Entendi
              </button>
            </div>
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
            isOpen={showOutlineDrawer && !hidePaneChrome}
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
              <div className="flex flex-wrap items-center justify-center gap-2">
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
                {onManageBook && (
                  <button
                    type="button"
                    onClick={() => onManageBook(book)}
                    className="rounded-lg border px-4 py-2 text-xs font-medium"
                    style={{
                      borderColor: 'var(--kt-border)',
                      backgroundColor: 'var(--kt-surface)',
                    }}
                  >
                    Reconectar ou salvar cópia local
                  </button>
                )}
              </div>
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
              <div className="flex flex-wrap items-center justify-center gap-2">
                {onManageBook && (
                  <button
                    type="button"
                    onClick={() => onManageBook(book)}
                    className="rounded-lg px-4 py-2 text-xs font-semibold"
                    style={{
                      backgroundColor: 'var(--kt-accent)',
                      color: 'var(--kt-accent-contrast)',
                    }}
                  >
                    Reconectar arquivo PDF
                  </button>
                )}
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
                    readOnly={isReadOnly || failedLoadPages.includes(pageNum)}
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
                    onCreateClipBlockWithAsset={handleCreateClipBlockWithAsset}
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
