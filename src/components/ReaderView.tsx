import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowLeftRight,
  BookMarked,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Columns2,
  FileOutput,
  FilePlus2,
  FileText,
  Hash,
  History,
  Link2,
  Maximize2,
  Minimize2,
  PanelTopClose,
  PanelTopOpen,
  PenTool,
  RotateCw,
  Search,
  Settings,
  SlidersHorizontal,
  SplitSquareHorizontal,
  SunMoon,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { getAutoSaveIntervalMs } from '../core/annotations';
import { WorkspaceLinksSyncQueue } from '../core/annotationSync';
import {
  clampSplitRatio,
  endpointsEqual,
  hasDuplicateLink,
  type ConnectionSide,
} from '../core/blocksAndLinks';
import { recordDiagnostic } from '../core/diagnostics';
import { formatPrintedPage, parsePageJumpInput } from '../core/pageNumbering';
import { getTabSyncChannel } from '../core/tabSync';
import {
  loadLinksForBook,
  saveLink,
  saveLinkWithAnchors,
  deleteLink,
  type PendingAnchorCommit,
} from '../storage/db';
import type {
  AnnotationToolbarLayout,
  AppSettings,
  AppTheme,
  BookReadingState,
  BookRecord,
  DrawingTool,
  LinkCreationSession,
  LinkEndpoint,
  LinkPickTargetKind,
  LinkRecord,
  PageAnnotationRecord,
  PageAppearance,
  PageAppearanceConfig,
  PaneRole,
  PdfAnchorRecord,
  PenAndMarginSettings,
  PenPreset,
  WorkspaceSessionState,
} from '../types/ktava';
import { AnnotationToolbar } from './AnnotationToolbar';
import { ExportPdfModal } from './ExportPdfModal';
import type { PendingLinkDrag } from './LinkOverlaySvg';
import { PageNumberRulesModal } from './PageNumberRulesModal';
import {
  ReaderPane,
  type ClipToStudyPayload,
  type PaneToolbarState,
  type ReaderPaneHandle,
} from './ReaderPane';
import { SplitLinkOverlaySvg } from './SplitLinkOverlaySvg';

interface ReaderViewProps {
  books: BookRecord[];
  session: WorkspaceSessionState;
  settings: AppSettings;
  effectiveTheme: AppTheme;
  onSelectTab: (tabId: string) => void;
  onOpenInReference: (
    bookHash: string,
    options?: {
      forceNewTab?: boolean;
      pushHistory?: boolean;
      initialReadingState?: Partial<BookReadingState>;
    },
  ) => string | null;
  onOpenInNewTab: (
    bookHash: string,
    initialReadingState?: Partial<BookReadingState>,
  ) => void;
  onCloseTab: (tabId: string) => void;
  onCloseReferencePane: () => void;
  onSwapRoles: () => void;
  onPopReferenceHistory: () => void;
  onSetSplitRatio: (ratio: number) => void;
  onToggleReferenceAnnotations: () => void;
  onBackToLibrary: () => void;
  onUpdateTabReadingState: (
    tabId: string,
    readingState: BookReadingState,
  ) => void;
  onUpdateSettings: (next: AppSettings) => void;
  onUpdateBook: (updated: BookRecord) => Promise<void>;
  onPatchBook?: (
    contentHash: string,
    updater: (current: BookRecord) => BookRecord,
  ) => Promise<BookRecord | null>;
  onOpenSettings: () => void;
  onOpenPenTest: () => void;
  onReimportRequest: () => void;
  pdfReloadEpoch?: number;
  onManageBook?: (book: BookRecord) => void;
  onRegisterFlushHandler?: (handler: (() => Promise<void>) | null) => void;
}

function makeLocalId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

const PICK_MODE_OPTIONS: Array<{ id: LinkPickTargetKind; label: string }> = [
  { id: 'excerpt', label: 'Trecho selecionado' },
  { id: 'region', label: 'Região / Recorte' },
  { id: 'page', label: 'Página atual' },
  { id: 'block', label: 'Bloco existente' },
];

export const ReaderView: React.FC<ReaderViewProps> = ({
  books,
  session,
  settings,
  effectiveTheme,
  onSelectTab,
  onOpenInReference,
  onOpenInNewTab,
  onCloseTab,
  onCloseReferencePane,
  onSwapRoles,
  onPopReferenceHistory,
  onSetSplitRatio,
  onToggleReferenceAnnotations,
  onBackToLibrary,
  onUpdateTabReadingState,
  onUpdateSettings,
  onUpdateBook,
  onPatchBook,
  onOpenSettings,
  onOpenPenTest,
  onReimportRequest,
  pdfReloadEpoch = 0,
  onManageBook,
  onRegisterFlushHandler,
}) => {
  const studyTab = useMemo(
    () => session.tabs.find((t) => t.id === session.studyTabId) ?? null,
    [session.tabs, session.studyTabId],
  );
  const referenceTab = useMemo(
    () =>
      session.referenceTabId
        ? session.tabs.find((t) => t.id === session.referenceTabId) ?? null
        : null,
    [session.tabs, session.referenceTabId],
  );

  const studyBook = useMemo(
    () =>
      studyTab
        ? books.find((b) => b.contentHash === studyTab.bookHash) ?? null
        : null,
    [books, studyTab],
  );
  const referenceBook = useMemo(
    () =>
      referenceTab
        ? books.find((b) => b.contentHash === referenceTab.bookHash) ?? null
        : null,
    [books, referenceTab],
  );

  const isSplitActive = Boolean(
    studyTab && studyBook && referenceTab && referenceBook,
  );

  const leftRole: PaneRole =
    isSplitActive && session.studyPaneSide === 'right' ? 'reference' : 'study';
  const rightRole: PaneRole =
    leftRole === 'study' ? 'reference' : 'study';

  const leftTab = leftRole === 'study' ? studyTab : referenceTab;
  const rightTab = rightRole === 'study' ? studyTab : referenceTab;
  const leftBook = leftRole === 'study' ? studyBook : referenceBook;
  const rightBook = rightRole === 'study' ? studyBook : referenceBook;

  // Foco de navegação (página/zoom/rotação na barra superior); NUNCA altera qual lado é editável!
  const [navRole, setNavRole] = useState<PaneRole>('study');
  const [dragSplitRatio, setDragSplitRatio] = useState<number | null>(null);
  const splitRatio = clampSplitRatio(dragSplitRatio ?? session.splitRatio);

  const [activeTool, setActiveTool] = useState<DrawingTool>('pen');
  const [showAppearancePopover, setShowAppearancePopover] = useState(false);
  const [showSplitPicker, setShowSplitPicker] = useState(false);
  const [showPageRulesModal, setShowPageRulesModal] = useState(false);
  const [showExportModal, setShowExportModal] = useState(false);
  const [pageJumpPref, setPageJumpPref] = useState<'printed' | 'pdf'>('printed');
  const [isToolbarOverlayOpen, setIsToolbarOverlayOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isMinimalReadingMode, setIsMinimalReadingMode] = useState(false);
  const minimalBtnOriginXRef = useRef<number | null>(null);
  const minimalExitTagRef = useRef<HTMLButtonElement | null>(null);

  const toggleMinimalReadingMode = useCallback(
    (sourceEl?: HTMLElement | null) => {
      if (!isMinimalReadingMode && sourceEl) {
        const rect = sourceEl.getBoundingClientRect();
        minimalBtnOriginXRef.current = Math.max(
          16,
          Math.min(rect.left, window.innerWidth - 48),
        );
      }
      setIsMinimalReadingMode((prev) => {
        const next = !prev;
        if (next) {
          setShowAppearancePopover(false);
          setShowSplitPicker(false);
          setIsToolbarOverlayOpen(false);
        }
        return next;
      });
    },
    [isMinimalReadingMode],
  );

  useEffect(() => {
    if (!isMinimalReadingMode) return;
    const tag = minimalExitTagRef.current;
    if (!tag) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const intensity = settings.animationIntensity;
    if (intensity === 'desativada' || prefersReduced || typeof tag.animate !== 'function') {
      return;
    }

    const startX =
      minimalBtnOriginXRef.current ??
      Math.max(120, Math.round(window.innerWidth * 0.68));
    const isReduced = intensity === 'reduzida';
    const anim = tag.animate(
      [
        {
          transform: `translate3d(${startX}px, -100%, 0)`,
          borderRadius: '0 0 12px 12px',
          opacity: 0.9,
          offset: 0,
        },
        {
          transform: `translate3d(${startX}px, 0px, 0)`,
          borderRadius: '0 0 12px 12px',
          opacity: 1,
          offset: 0.24,
          easing: 'cubic-bezier(0.18, 0.95, 0.3, 1)',
        },
        {
          transform: 'translate3d(0px, 0px, 0)',
          borderRadius: '0 0 14px 0',
          opacity: 1,
          offset: 1,
        },
      ],
      {
        duration: isReduced ? 340 : 680,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        fill: 'both',
      },
    );

    return () => {
      anim.cancel();
    };
  }, [isMinimalReadingMode, settings.animationIntensity]);

  useEffect(() => {
    if (!isMinimalReadingMode) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !showPageRulesModal && !showExportModal) {
        setIsMinimalReadingMode(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isMinimalReadingMode, showPageRulesModal, showExportModal]);

  const [leftPaneState, setLeftPaneState] = useState<PaneToolbarState | null>(
    null,
  );
  const [rightPaneState, setRightPaneState] = useState<PaneToolbarState | null>(
    null,
  );

  // Estado compartilhado de ligações e fluxo "Criar ligação"
  const [workspaceLinks, setWorkspaceLinks] = useState<LinkRecord[]>([]);
  const [selectedLinkId, setSelectedLinkId] = useState<string | null>(null);
  const [pendingLinkDrag, setPendingLinkDrag] =
    useState<PendingLinkDrag | null>(null);
  const [linkTargetHighlight, setLinkTargetHighlight] =
    useState<LinkEndpoint | null>(null);
  const [hasDirtyWorkspaceLinks, setHasDirtyWorkspaceLinks] = useState(false);
  const [isSavingLinks, setIsSavingLinks] = useState(false);
  const [linkSaveError, setLinkSaveError] = useState<string | null>(null);
  const [visibleSplitCurveLinkIds, setVisibleSplitCurveLinkIds] = useState<
    Set<string>
  >(() => new Set());
  const [overlayTick, setOverlayTick] = useState(0);

  const [linkCreation, setLinkCreation] = useState<LinkCreationSession | null>(
    null,
  );
  const [linkDuplicateNotice, setLinkDuplicateNotice] = useState<string | null>(
    null,
  );
  const [revealedItemIdsByBook, setRevealedItemIdsByBook] = useState<
    Record<string, string[]>
  >({});

  const rootRef = useRef<HTMLDivElement | null>(null);
  const splitStageRef = useRef<HTMLDivElement | null>(null);
  const leftPaneRef = useRef<ReaderPaneHandle | null>(null);
  const rightPaneRef = useRef<ReaderPaneHandle | null>(null);

  const studyPaneRef =
    isSplitActive && session.studyPaneSide === 'right'
      ? rightPaneRef
      : leftPaneRef;
  const referencePaneRef =
    isSplitActive && session.studyPaneSide === 'right'
      ? leftPaneRef
      : rightPaneRef;

  const studyToolbarState =
    isSplitActive && session.studyPaneSide === 'right'
      ? rightPaneState
      : leftPaneState;
  const referenceToolbarState =
    isSplitActive && session.studyPaneSide === 'right'
      ? leftPaneState
      : rightPaneState;

  const effectiveNavRole: PaneRole =
    isSplitActive && navRole === 'reference' ? 'reference' : 'study';
  const navToolbarState =
    effectiveNavRole === 'reference' && referenceToolbarState
      ? referenceToolbarState
      : studyToolbarState;

  const navBook =
    effectiveNavRole === 'reference' && referenceBook ? referenceBook : studyBook;

  const hasNavPrintedRules = Boolean(
    navBook?.pageNumberRules && navBook.pageNumberRules.length > 0,
  );

  const navPrintedInfo = useMemo(() => {
    if (!navToolbarState) return null;
    return formatPrintedPage(
      navToolbarState.currentPage,
      navBook?.pageNumberRules,
    );
  }, [navToolbarState?.currentPage, navBook?.pageNumberRules]);

  const [pageInput, setPageInput] = useState<string>(
    String(studyBook?.readingState.currentPage ?? 1),
  );

  const syncPageInputToCurrent = useCallback(() => {
    if (!navToolbarState) return;
    const info = formatPrintedPage(
      navToolbarState.currentPage,
      navBook?.pageNumberRules,
    );
    if (
      hasNavPrintedRules &&
      pageJumpPref === 'printed' &&
      info.printedLabel
    ) {
      setPageInput(info.printedLabel);
    } else {
      setPageInput(String(navToolbarState.currentPage));
    }
  }, [
    navToolbarState?.currentPage,
    navBook?.pageNumberRules,
    hasNavPrintedRules,
    pageJumpPref,
  ]);

  const workspaceLinksRef = useRef<LinkRecord[]>([]);
  workspaceLinksRef.current = workspaceLinks;
  const linksSyncQueueRef = useRef<WorkspaceLinksSyncQueue>(
    new WorkspaceLinksSyncQueue(),
  );
  const linkSaveTimerRef = useRef<number | null>(null);
  const autoSaveIntervalRef = useRef(settings.penAndMargin.autoSaveInterval);
  autoSaveIntervalRef.current = settings.penAndMargin.autoSaveInterval;
  const pendingReferenceJumpRef = useRef<LinkEndpoint | null>(null);

  const bookTitlesByHash = useMemo(() => {
    const map: Record<string, string> = {};
    for (const b of books) {
      map[b.contentHash] = b.title;
    }
    return map;
  }, [books]);

  const booksByHash = useMemo(() => {
    const map: Record<string, BookRecord> = {};
    for (const b of books) {
      map[b.contentHash] = b;
    }
    return map;
  }, [books]);

  const bumpOverlayTick = useCallback(() => {
    setOverlayTick((t) => (t + 1) % 1_000_000);
  }, []);

  useEffect(() => {
    if (!isSplitActive) {
      setNavRole('study');
      setRightPaneState(null);
      setVisibleSplitCurveLinkIds(new Set());
    }
  }, [isSplitActive]);

  useEffect(() => {
    syncPageInputToCurrent();
  }, [
    syncPageInputToCurrent,
    navToolbarState?.paneRole,
    navToolbarState?.tabId,
  ]);

  // Monitora tela cheia
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Esc global para cancelar criação ou arrasto de ligação
  useEffect(() => {
    if (!linkCreation && !pendingLinkDrag) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLinkCreation(null);
        setLinkDuplicateNotice(null);
        setPendingLinkDrag(null);
        setLinkTargetHighlight(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [linkCreation, pendingLinkDrag]);

  // Carrega e mescla ligações dos livros envolvidos sem perder alterações pendentes
  useEffect(() => {
    let cancelled = false;
    const hashes = new Set<string>();
    if (studyBook) hashes.add(studyBook.contentHash);
    if (referenceBook) hashes.add(referenceBook.contentHash);
    if (linkCreation?.targetBookHash) hashes.add(linkCreation.targetBookHash);

    if (hashes.size === 0) return;

    (async () => {
      try {
        const results = await Promise.all(
          Array.from(hashes).map((h) => loadLinksForBook(h)),
        );
        if (cancelled) return;
        const merged = linksSyncQueueRef.current.mergeLoadedLinks(results);
        workspaceLinksRef.current = merged;
        setWorkspaceLinks(merged);
      } catch (err) {
        recordDiagnostic(
          'storage-error',
          'Falha ao carregar ligações dos livros abertos.',
          {
            stack: err instanceof Error ? err.stack : undefined,
          },
        );
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    studyBook?.contentHash,
    referenceBook?.contentHash,
    linkCreation?.targetBookHash,
  ]);

  // Recarrega ligações dos livros abertos quando outra aba salva ou exclui um link
  const openLinkBookHashesRef = useRef<string[]>([]);
  openLinkBookHashesRef.current = useMemo(() => {
    const hashes = new Set<string>();
    if (studyBook) hashes.add(studyBook.contentHash);
    if (referenceBook) hashes.add(referenceBook.contentHash);
    if (linkCreation?.targetBookHash) hashes.add(linkCreation.targetBookHash);
    return Array.from(hashes);
  }, [
    studyBook?.contentHash,
    referenceBook?.contentHash,
    linkCreation?.targetBookHash,
  ]);

  useEffect(() => {
    let active = true;
    const unsubscribe = getTabSyncChannel().subscribe((msg) => {
      if (msg.type !== 'link-saved' && msg.type !== 'link-deleted') return;
      const hashes = openLinkBookHashesRef.current;
      if (hashes.length === 0) return;
      if (
        msg.type === 'link-saved' &&
        !hashes.includes(msg.sourceBookHash) &&
        !hashes.includes(msg.targetBookHash)
      ) {
        return;
      }
      if (
        msg.type === 'link-deleted' &&
        !workspaceLinksRef.current.some((l) => l.id === msg.linkId)
      ) {
        return;
      }
      void Promise.all(hashes.map((h) => loadLinksForBook(h)))
        .then((results) => {
          if (!active) return;
          const merged = linksSyncQueueRef.current.mergeLoadedLinks(results);
          workspaceLinksRef.current = merged;
          setWorkspaceLinks(merged);
        })
        .catch(() => {
          // Ignora falha transitória de recarga externa
        });
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const flushWorkspaceLinks = useCallback(async () => {
    if (linkSaveTimerRef.current !== null) {
      window.clearTimeout(linkSaveTimerRef.current);
      linkSaveTimerRef.current = null;
    }
    if (!linksSyncQueueRef.current.hasDirty()) {
      setLinkSaveError(null);
      setHasDirtyWorkspaceLinks(false);
      return;
    }
    const pendingUpsertsById = new Map<string, LinkRecord>();
    for (const l of linksSyncQueueRef.current.getDirtyUpsertLinks()) {
      pendingUpsertsById.set(l.id, l);
    }
    setIsSavingLinks(true);
    try {
      const result = await linksSyncQueueRef.current.flush(saveLink, deleteLink);
      const syncChannel = getTabSyncChannel();
      for (const id of result.savedIds) {
        const saved = pendingUpsertsById.get(id);
        if (saved) {
          syncChannel.post({
            type: 'link-saved',
            linkId: saved.id,
            sourceBookHash: saved.from.bookHash,
            targetBookHash: saved.to.bookHash,
            updatedAt: saved.updatedAt,
          });
        }
      }
      for (const id of result.deletedIds) {
        syncChannel.post({ type: 'link-deleted', linkId: id });
      }
      if (result.failedIds.length > 0) {
        const msg = `Falha ao salvar ou excluir ligações (${result.failedIds.length}).`;
        recordDiagnostic('storage-error', msg, {
          stack: result.error instanceof Error ? result.error.stack : undefined,
          context: { failedCount: result.failedIds.length },
        });
        setLinkSaveError(msg);
        setHasDirtyWorkspaceLinks(true);
        return;
      }
      setLinkSaveError(null);
      const stillDirty = linksSyncQueueRef.current.hasDirty();
      setHasDirtyWorkspaceLinks(stillDirty);
      if (stillDirty && linkSaveTimerRef.current === null) {
        const delayMs = getAutoSaveIntervalMs(autoSaveIntervalRef.current);
        linkSaveTimerRef.current = window.setTimeout(() => {
          linkSaveTimerRef.current = null;
          void flushWorkspaceLinks();
        }, delayMs);
      }
    } finally {
      setIsSavingLinks(false);
    }
  }, []);

  const flushAllEdits = useCallback(async () => {
    const sameBook =
      Boolean(studyBook?.contentHash) &&
      studyBook?.contentHash === referenceBook?.contentHash;
    if (sameBook) {
      await studyPaneRef.current?.flushPendingEdits();
      await referencePaneRef.current?.flushPendingEdits();
      await flushWorkspaceLinks();
      return;
    }
    await Promise.all([
      studyPaneRef.current?.flushPendingEdits(),
      referencePaneRef.current?.flushPendingEdits(),
      flushWorkspaceLinks(),
    ]);
  }, [
    studyBook?.contentHash,
    referenceBook?.contentHash,
    studyPaneRef,
    referencePaneRef,
    flushWorkspaceLinks,
  ]);

  useEffect(() => {
    onRegisterFlushHandler?.(flushAllEdits);
    return () => {
      onRegisterFlushHandler?.(null);
    };
  }, [onRegisterFlushHandler, flushAllEdits]);

  const handlePeerPageAnnotationMutated = useCallback(
    (sourceSlotId: 'left' | 'right', record: PageAnnotationRecord) => {
      const peerRef = sourceSlotId === 'left' ? rightPaneRef : leftPaneRef;
      peerRef.current?.applyExternalPageAnnotation(record);
    },
    [],
  );

  const handleCreateAnchorOnPeerBook = useCallback(
    (bookHash: string, pageNumber: number, anchor: PdfAnchorRecord): boolean => {
      if (
        studyBook?.contentHash === bookHash &&
        studyPaneRef.current
      ) {
        studyPaneRef.current.createPdfAnchor(pageNumber, anchor);
        return true;
      }
      return false;
    },
    [studyBook?.contentHash, studyPaneRef],
  );

  const scheduleWorkspaceLinksSave = useCallback(() => {
    const interval = autoSaveIntervalRef.current;
    const delayMs = getAutoSaveIntervalMs(interval);
    if (interval === 'instant') {
      if (linkSaveTimerRef.current !== null) {
        window.clearTimeout(linkSaveTimerRef.current);
      }
      linkSaveTimerRef.current = window.setTimeout(() => {
        linkSaveTimerRef.current = null;
        void flushWorkspaceLinks();
      }, delayMs);
      return;
    }
    if (linkSaveTimerRef.current === null) {
      linkSaveTimerRef.current = window.setTimeout(() => {
        linkSaveTimerRef.current = null;
        void flushWorkspaceLinks();
      }, delayMs);
    }
  }, [flushWorkspaceLinks]);

  useEffect(() => {
    const onVisibility = () => {
      if (
        document.visibilityState === 'hidden' &&
        linksSyncQueueRef.current.hasDirty()
      ) {
        void flushWorkspaceLinks();
      }
    };
    const onPageHide = () => {
      if (linksSyncQueueRef.current.hasDirty()) {
        void flushWorkspaceLinks();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      if (linkSaveTimerRef.current !== null) {
        window.clearTimeout(linkSaveTimerRef.current);
        linkSaveTimerRef.current = null;
      }
      if (linksSyncQueueRef.current.hasDirty()) {
        void flushWorkspaceLinks();
      }
    };
  }, [flushWorkspaceLinks]);

  const applyLinkDelta = useCallback(
    (added: LinkRecord[], removed: LinkRecord[]) => {
      if (added.length === 0 && removed.length === 0) return;
      const removedIds = new Set(removed.map((l) => l.id));
      for (const id of removedIds) {
        linksSyncQueueRef.current.stageDelete(id);
      }
      for (const link of added) {
        linksSyncQueueRef.current.stageUpsert(link);
      }

      const nextMap = new Map<string, LinkRecord>();
      for (const link of workspaceLinksRef.current) {
        if (!removedIds.has(link.id)) {
          nextMap.set(link.id, link);
        }
      }
      for (const link of added) {
        nextMap.set(link.id, link);
      }
      const next = Array.from(nextMap.values());
      workspaceLinksRef.current = next;
      setWorkspaceLinks(next);

      setHasDirtyWorkspaceLinks(true);
      scheduleWorkspaceLinksSave();
    },
    [scheduleWorkspaceLinksSave],
  );

  const handleLinksAtomicallyDeleted = useCallback((removed: LinkRecord[]) => {
    if (removed.length === 0) return;
    const removedIds = new Set(removed.map((l) => l.id));
    linksSyncQueueRef.current.clearIds(removedIds);
    const next = workspaceLinksRef.current.filter((l) => !removedIds.has(l.id));
    workspaceLinksRef.current = next;
    setWorkspaceLinks(next);
    setHasDirtyWorkspaceLinks(linksSyncQueueRef.current.hasDirty());
    const syncChannel = getTabSyncChannel();
    for (const id of removedIds) {
      syncChannel.post({ type: 'link-deleted', linkId: id });
    }
  }, []);

  const revealItemForBook = useCallback((bookHash: string, itemId: string) => {
    setRevealedItemIdsByBook((prev) => {
      const current = prev[bookHash] ?? [];
      if (current.includes(itemId)) return prev;
      return {
        ...prev,
        [bookHash]: [...current, itemId],
      };
    });
  }, []);

  const handleUpdateLink = useCallback(
    (linkId: string, patch: Partial<Pick<LinkRecord, 'color' | 'label'>>) => {
      const next = workspaceLinksRef.current.map((l) => {
        if (l.id !== linkId) return l;
        const updated = { ...l, ...patch, updatedAt: Date.now() };
        linksSyncQueueRef.current.stageUpsert(updated);
        return updated;
      });
      workspaceLinksRef.current = next;
      setWorkspaceLinks(next);
      setHasDirtyWorkspaceLinks(true);
      scheduleWorkspaceLinksSave();
    },
    [scheduleWorkspaceLinksSave],
  );

  const handleDeleteLink = useCallback(
    (linkId: string) => {
      const target = workspaceLinksRef.current.find((l) => l.id === linkId);
      if (!target) return;
      applyLinkDelta([], [target]);
      studyPaneRef.current?.pushLinkHistory([], [target]);
      setSelectedLinkId((curr) => (curr === linkId ? null : curr));
    },
    [applyLinkDelta, studyPaneRef],
  );

  const handleStartLinkDrag = useCallback(
    (
      endpoint: LinkEndpoint,
      side: ConnectionSide,
      clientX: number,
      clientY: number,
    ) => {
      setPendingLinkDrag({
        from: endpoint,
        fromSide: side,
        currentClientX: clientX,
        currentClientY: clientY,
      });
      setSelectedLinkId(null);

      let hoveredTarget: LinkEndpoint | null = null;

      const detectTargetFromPoint = (
        cx: number,
        cy: number,
      ): LinkEndpoint | null => {
        const el = document.elementFromPoint(cx, cy) as HTMLElement | null;
        if (!el) return null;
        const paneEl = el.closest<HTMLElement>('[data-pane-book-hash]');
        const targetBookHash = paneEl?.dataset.paneBookHash;
        if (!targetBookHash) return null;

        const blockEl = el.closest<HTMLElement>('[data-block-id]');
        if (blockEl?.dataset.blockId) {
          const bandEl = blockEl.closest<HTMLElement>('[data-band-page]');
          const pNum = Number(bandEl?.dataset.bandPage);
          if (Number.isFinite(pNum) && pNum > 0) {
            return {
              bookHash: targetBookHash,
              pageNumber: pNum,
              itemType: 'block',
              itemId: blockEl.dataset.blockId,
            };
          }
        }

        const anchorEl = el.closest<HTMLElement>(
          '[data-testid^="pdf-anchor-"]',
        );
        if (anchorEl) {
          const anchorId = anchorEl.dataset.testid?.replace(
            'pdf-anchor-',
            '',
          );
          const bandEl = anchorEl.closest<HTMLElement>('[data-band-page]');
          const pNum = Number(bandEl?.dataset.bandPage);
          if (anchorId && Number.isFinite(pNum) && pNum > 0) {
            return {
              bookHash: targetBookHash,
              pageNumber: pNum,
              itemType: 'pdf-anchor',
              itemId: anchorId,
            };
          }
        }
        return null;
      };

      const onMove = (ev: PointerEvent) => {
        setPendingLinkDrag((prev) =>
          prev
            ? {
                ...prev,
                currentClientX: ev.clientX,
                currentClientY: ev.clientY,
              }
            : null,
        );
        const target = detectTargetFromPoint(ev.clientX, ev.clientY);
        hoveredTarget =
          target && !endpointsEqual(target, endpoint) ? target : null;
        setLinkTargetHighlight(hoveredTarget);
      };

      const onUp = (ev: PointerEvent) => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        const finalTarget =
          detectTargetFromPoint(ev.clientX, ev.clientY) ?? hoveredTarget;
        setPendingLinkDrag(null);
        setLinkTargetHighlight(null);

        if (
          finalTarget &&
          !endpointsEqual(finalTarget, endpoint) &&
          !hasDuplicateLink(workspaceLinksRef.current, endpoint, finalTarget)
        ) {
          const now = Date.now();
          const newLink: LinkRecord = {
            id: makeLocalId('lnk'),
            from: endpoint,
            to: finalTarget,
            createdAt: now,
            updatedAt: now,
          };
          applyLinkDelta([newLink], []);
          revealItemForBook(endpoint.bookHash, endpoint.itemId);
          revealItemForBook(finalTarget.bookHash, finalTarget.itemId);
          studyPaneRef.current?.pushLinkHistory([newLink], []);
          setSelectedLinkId(newLink.id);
        }
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    },
    [applyLinkDelta, revealItemForBook, studyPaneRef],
  );

  // Fluxo explícito "Criar ligação": funciona para livros abertos, fechados ou o mesmo livro
  const handleStartCreateLink = useCallback(
    (
      sourceEndpoint: LinkEndpoint,
      sourcePreview: string,
      pendingAnchor?: PdfAnchorRecord,
    ) => {
      setSelectedLinkId(null);
      setLinkDuplicateNotice(null);
      setLinkCreation({
        sourceEndpoint,
        sourceBookTitle:
          bookTitlesByHash[sourceEndpoint.bookHash] ?? 'Livro atual',
        sourcePreview,
        targetBookHash: null,
        targetTabId: null,
        pickMode: 'excerpt',
        candidateTarget: null,
        pendingSourceAnchor: pendingAnchor ?? null,
        pendingTargetAnchor: null,
      });
    },
    [bookTitlesByHash],
  );

  const handleSelectTargetBookForLink = useCallback(
    (targetBookHash: string) => {
      setLinkDuplicateNotice(null);
      const targetTabId = onOpenInReference(targetBookHash, {
        pushHistory: true,
      });
      setNavRole('reference');
      setLinkCreation((prev) =>
        prev
          ? {
              ...prev,
              targetBookHash,
              targetTabId,
              candidateTarget: null,
              candidatePreview: undefined,
              pendingTargetAnchor: null,
            }
          : null,
      );
    },
    [onOpenInReference],
  );

  const handlePickTargetForLink = useCallback(
    (
      targetEndpoint: LinkEndpoint,
      previewText: string,
      pendingAnchor?: PdfAnchorRecord,
    ) => {
      setLinkDuplicateNotice(null);
      setLinkCreation((prev) => {
        if (!prev) return null;
        if (endpointsEqual(prev.sourceEndpoint, targetEndpoint)) {
          setLinkDuplicateNotice(
            'Escolha um ponto diferente da origem para ligar.',
          );
          return prev;
        }
        return {
          ...prev,
          candidateTarget: targetEndpoint,
          candidatePreview: previewText,
          pendingTargetAnchor: pendingAnchor ?? null,
        };
      });
    },
    [],
  );

  const handleConfirmLinkCreation = useCallback(() => {
    if (!linkCreation || !linkCreation.candidateTarget) return;
    const {
      sourceEndpoint,
      candidateTarget,
      pendingSourceAnchor,
      pendingTargetAnchor,
    } = linkCreation;
    if (endpointsEqual(sourceEndpoint, candidateTarget)) {
      setLinkDuplicateNotice('A origem e o destino não podem ser idênticos.');
      return;
    }
    if (
      hasDuplicateLink(
        workspaceLinksRef.current,
        sourceEndpoint,
        candidateTarget,
      )
    ) {
      setLinkDuplicateNotice('Esses dois pontos já possuem uma ligação.');
      return;
    }
    const now = Date.now();
    const newLink: LinkRecord = {
      id: makeLocalId('lnk'),
      from: sourceEndpoint,
      to: candidateTarget,
      createdAt: now,
      updatedAt: now,
    };

    const pendingAnchors: PendingAnchorCommit[] = [];
    if (pendingSourceAnchor) {
      pendingAnchors.push({
        contentHash: sourceEndpoint.bookHash,
        pageNumber: sourceEndpoint.pageNumber,
        anchor: pendingSourceAnchor,
      });
    }
    if (pendingTargetAnchor) {
      pendingAnchors.push({
        contentHash: candidateTarget.bookHash,
        pageNumber: candidateTarget.pageNumber,
        anchor: pendingTargetAnchor,
      });
    }

    if (pendingAnchors.length > 0) {
      // Faz flush prévio para que saveLinkWithAnchors leia a versão mais recente
      // das páginas no IndexedDB e não descarte traços ou notas ainda em debounce.
      void (async () => {
        try {
          await flushAllEdits();
          const pagesByBook = new Map<string, number[]>();
          for (const item of pendingAnchors) {
            const list = pagesByBook.get(item.contentHash) ?? [];
            list.push(item.pageNumber);
            pagesByBook.set(item.contentHash, list);
          }
          for (const [bHash, pages] of pagesByBook.entries()) {
            const stillDirty =
              Boolean(studyPaneRef.current?.hasDirtyPages(bHash, pages)) ||
              Boolean(referencePaneRef.current?.hasDirtyPages(bHash, pages));
            if (stillDirty) {
              setLinkDuplicateNotice(
                'Aguarde ou corrija o salvamento pendente da página antes de confirmar a ligação.',
              );
              return;
            }
          }
          const updatedPages = await saveLinkWithAnchors(newLink, pendingAnchors);
          const syncChannel = getTabSyncChannel();
          for (const page of updatedPages) {
            leftPaneRef.current?.applyExternalPageAnnotation(page);
            rightPaneRef.current?.applyExternalPageAnnotation(page);
            syncChannel.post({
              type: 'page-annotation-saved',
              contentHash: page.contentHash,
              pageNumber: page.pageNumber,
              updatedAt: page.updatedAt,
            });
          }
          linksSyncQueueRef.current.clearIds([newLink.id]);
          const nextLinks = [
            ...workspaceLinksRef.current.filter((l) => l.id !== newLink.id),
            newLink,
          ];
          workspaceLinksRef.current = nextLinks;
          setWorkspaceLinks(nextLinks);
          setHasDirtyWorkspaceLinks(linksSyncQueueRef.current.hasDirty());
          syncChannel.post({
            type: 'link-saved',
            linkId: newLink.id,
            sourceBookHash: newLink.from.bookHash,
            targetBookHash: newLink.to.bookHash,
            updatedAt: newLink.updatedAt,
          });
          revealItemForBook(sourceEndpoint.bookHash, sourceEndpoint.itemId);
          revealItemForBook(candidateTarget.bookHash, candidateTarget.itemId);
          if (studyBook && sourceEndpoint.bookHash === studyBook.contentHash) {
            studyPaneRef.current?.pushLinkHistory([newLink], []);
          }
          setSelectedLinkId(null);
          leftPaneRef.current?.clearPaneSelections();
          rightPaneRef.current?.clearPaneSelections();
          setLinkCreation(null);
          setLinkDuplicateNotice(null);
        } catch (err) {
          recordDiagnostic(
            'storage-error',
            'Falha ao salvar ligação e âncoras associadas.',
            { stack: err instanceof Error ? err.stack : undefined },
          );
          setLinkDuplicateNotice(
            'Não foi possível salvar a ligação. Tente novamente.',
          );
        }
      })();
      return;
    }

    applyLinkDelta([newLink], []);
    revealItemForBook(sourceEndpoint.bookHash, sourceEndpoint.itemId);
    revealItemForBook(candidateTarget.bookHash, candidateTarget.itemId);
    if (studyBook && sourceEndpoint.bookHash === studyBook.contentHash) {
      studyPaneRef.current?.pushLinkHistory([newLink], []);
    }
    setSelectedLinkId(null);
    leftPaneRef.current?.clearPaneSelections();
    rightPaneRef.current?.clearPaneSelections();
    setLinkCreation(null);
    setLinkDuplicateNotice(null);
  }, [
    linkCreation,
    flushAllEdits,
    applyLinkDelta,
    revealItemForBook,
    studyBook,
    studyPaneRef,
    referencePaneRef,
  ]);

  // Atalho bidirecional: abre destino SEMPRE na CONSULTA no ponto exato sem mover o ESTUDO
  const handleJumpToEndpoint = useCallback(
    (endpoint: LinkEndpoint) => {
      const targetBook = books.find((b) => b.contentHash === endpoint.bookHash);
      if (!targetBook) return;

      revealItemForBook(endpoint.bookHash, endpoint.itemId);
      pendingReferenceJumpRef.current = endpoint;

      const isAlreadyInReference =
        isSplitActive && referenceBook?.contentHash === endpoint.bookHash;

      if (isAlreadyInReference && referencePaneRef.current) {
        pendingReferenceJumpRef.current = null;
        referencePaneRef.current.focusEndpoint(endpoint);
        setNavRole('reference');
        return;
      }

      onOpenInReference(targetBook.contentHash, {
        pushHistory: true,
        initialReadingState: {
          currentPage: endpoint.pageNumber,
        },
      });
      setNavRole('reference');
    },
    [
      books,
      revealItemForBook,
      isSplitActive,
      referenceBook?.contentHash,
      referencePaneRef,
      onOpenInReference,
    ],
  );

  const handleOpenEndpointInNewTab = useCallback(
    (endpoint: LinkEndpoint) => {
      const targetBook = books.find((b) => b.contentHash === endpoint.bookHash);
      if (!targetBook) return;
      revealItemForBook(endpoint.bookHash, endpoint.itemId);
      pendingReferenceJumpRef.current = endpoint;
      onOpenInNewTab(targetBook.contentHash, {
        currentPage: endpoint.pageNumber,
      });
      setNavRole('reference');
    },
    [books, revealItemForBook, onOpenInNewTab],
  );

  useEffect(() => {
    const pending = pendingReferenceJumpRef.current;
    if (
      pending &&
      isSplitActive &&
      referenceBook?.contentHash === pending.bookHash &&
      referencePaneRef.current
    ) {
      pendingReferenceJumpRef.current = null;
      referencePaneRef.current.focusEndpoint(pending);
    }
  }, [isSplitActive, referenceBook?.contentHash, referenceTab?.id, referencePaneRef]);

  const handleSwapRolesWithFlush = useCallback(async () => {
    await flushAllEdits();
    onSwapRoles();
  }, [flushAllEdits, onSwapRoles]);

  const toolbarSaveStatus: 'saved' | 'pending' | 'saving' | 'error' =
    studyToolbarState?.saveStatus === 'error' ||
    referenceToolbarState?.saveStatus === 'error' ||
    Boolean(linkSaveError)
      ? 'error'
      : studyToolbarState?.saveStatus === 'saving' ||
          referenceToolbarState?.saveStatus === 'saving' ||
          isSavingLinks
        ? 'saving'
        : studyToolbarState?.hasUnsavedChanges ||
            referenceToolbarState?.hasUnsavedChanges ||
            hasDirtyWorkspaceLinks
          ? 'pending'
          : 'saved';

  useEffect(() => {
    if (toolbarSaveStatus === 'saved') return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [toolbarSaveStatus]);

  const handleSendClipToStudy = useCallback(
    async (payload: ClipToStudyPayload) => {
      await studyPaneRef.current?.receiveClipFromReference(payload);
    },
    [studyPaneRef],
  );

  const getNavPaneHandle = () =>
    effectiveNavRole === 'reference'
      ? referencePaneRef.current
      : studyPaneRef.current;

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

  const annotationToolbarLayout: AnnotationToolbarLayout =
    settings.annotationToolbarLayout ?? 'classica';

  const handleChangeToolbarLayout = useCallback(
    (nextLayout: AnnotationToolbarLayout) => {
      onUpdateSettings({
        ...settings,
        annotationToolbarLayout: nextLayout,
      });
    },
    [settings, onUpdateSettings],
  );

  const effectiveAppearance: PageAppearanceConfig =
    navBook?.readingState.pageAppearanceOverride ?? settings.pageAppearance;

  const updateAppearance = (patch: Partial<PageAppearanceConfig>) => {
    const next = { ...effectiveAppearance, ...patch };
    onUpdateSettings({
      ...settings,
      pageAppearance: next,
    });
  };

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement && rootRef.current) {
        await rootRef.current.requestFullscreen();
      } else if (document.fullscreenElement) {
        await document.exitFullscreen();
      }
    } catch {
      // Navegador pode restringir tela cheia
    }
  };

  const handleStartDividerDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !splitStageRef.current) return;
    e.preventDefault();
    const stageRect = splitStageRef.current.getBoundingClientRect();
    let latestRatio = splitRatio;

    const onMove = (ev: PointerEvent) => {
      const raw =
        (ev.clientX - stageRect.left) / Math.max(1, stageRect.width);
      latestRatio = clampSplitRatio(raw);
      setDragSplitRatio(latestRatio);
      bumpOverlayTick();
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      setDragSplitRatio(null);
      onSetSplitRatio(latestRatio);
      bumpOverlayTick();
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleDividerKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 0.08 : 0.03;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      onSetSplitRatio(clampSplitRatio(splitRatio - step));
      bumpOverlayTick();
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      onSetSplitRatio(clampSplitRatio(splitRatio + step));
      bumpOverlayTick();
    }
  };

  const showTool = (id: AppSettings['toolbarItems'][number]) =>
    settings.toolbarItems.includes(id);

  const bookLinksForLeft = useMemo(() => {
    if (!leftBook) return [];
    return workspaceLinks.filter(
      (l) =>
        l.from.bookHash === leftBook.contentHash ||
        l.to.bookHash === leftBook.contentHash,
    );
  }, [workspaceLinks, leftBook?.contentHash]);

  const bookLinksForRight = useMemo(() => {
    if (!rightBook) return [];
    return workspaceLinks.filter(
      (l) =>
        l.from.bookHash === rightBook.contentHash ||
        l.to.bookHash === rightBook.contentHash,
    );
  }, [workspaceLinks, rightBook?.contentHash]);

  const revealedSetLeft = useMemo(
    () =>
      leftBook
        ? new Set(revealedItemIdsByBook[leftBook.contentHash] ?? [])
        : undefined,
    [leftBook?.contentHash, revealedItemIdsByBook],
  );
  const revealedSetRight = useMemo(
    () =>
      rightBook
        ? new Set(revealedItemIdsByBook[rightBook.contentHash] ?? [])
        : undefined,
    [rightBook?.contentHash, revealedItemIdsByBook],
  );

  if (!studyBook || !studyTab) {
    return null;
  }

  return (
    <div
      ref={rootRef}
      className="kt-reader-shell flex h-screen flex-col overflow-hidden"
      style={{ backgroundColor: 'var(--kt-bg)', color: 'var(--kt-text)' }}
    >
      {isMinimalReadingMode && (
        <button
          ref={minimalExitTagRef}
          type="button"
          data-testid="exit-minimal-reading-btn"
          onClick={() => toggleMinimalReadingMode()}
          aria-label="Exibir ferramentas"
          title="Exibir ferramentas (Esc)"
          className="group fixed top-0 left-0 z-50 flex h-10 min-w-[40px] items-center justify-center rounded-br-[14px] border border-t-0 border-l-0 px-3 text-xs font-semibold whitespace-nowrap shadow-md kt-transition hover:pr-4 hover:brightness-105 focus-visible:pr-4 focus-visible:outline-2 focus-visible:outline-[var(--kt-accent)] focus-visible:outline-offset-2 cursor-pointer"
          style={{
            backgroundColor: 'var(--kt-accent)',
            borderColor: 'color-mix(in srgb, var(--kt-accent-contrast) 18%, var(--kt-accent))',
            color: 'var(--kt-accent-contrast)',
            boxShadow: '0 6px 18px -6px var(--kt-accent-ring), 0 2px 6px rgba(0, 0, 0, 0.28)',
            willChange: 'transform, border-radius',
          }}
        >
          <PanelTopOpen size={16} strokeWidth={1.9} className="shrink-0" />
          <span className="max-w-0 overflow-hidden opacity-0 transition-all duration-200 ease-out group-hover:ml-2 group-hover:max-w-[155px] group-hover:opacity-100 group-focus-visible:ml-2 group-focus-visible:max-w-[155px] group-focus-visible:opacity-100">
            Exibir ferramentas
          </span>
        </button>
      )}

      {/* Barra de abas (múltiplos PDFs; no máximo 2 visíveis) + controle de tela dividida */}
      {!isMinimalReadingMode && (
      <div
        className="kt-bar-in relative z-45 flex items-center justify-between gap-2 border-b px-3 py-1.5"
        style={{
          backgroundColor: 'var(--kt-surface)',
          borderColor: 'var(--kt-border)',
        }}
      >
        {showSplitPicker && (
          <div
            aria-hidden="true"
            className="fixed inset-0 z-40 cursor-default"
            onPointerDown={() => setShowSplitPicker(false)}
          />
        )}

        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          <button
            type="button"
            data-testid="back-to-library-btn"
            onClick={() => {
              void flushAllEdits().then(() => onBackToLibrary());
            }}
            title="Voltar à biblioteca"
            className="mr-1 flex shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium whitespace-nowrap kt-transition"
            style={{
              borderColor: 'var(--kt-border)',
              backgroundColor: 'var(--kt-surface-elevated)',
            }}
          >
            <ArrowLeft size={14} strokeWidth={1.75} />
            <span>Biblioteca</span>
          </button>

          {session.tabs.map((tab) => {
            const book = books.find((b) => b.contentHash === tab.bookHash);
            if (!book) return null;
            const isStudyTab = tab.id === session.studyTabId;
            const isRefTab =
              isSplitActive && tab.id === session.referenceTabId;
            const isVisibleTab = isStudyTab || isRefTab;
            return (
              <div
                key={tab.id}
                data-testid={`reader-tab-${tab.id}`}
                className="flex max-w-[235px] shrink-0 items-center gap-1 rounded-md border px-2.5 py-1 text-xs kt-transition"
                style={{
                  borderColor: isStudyTab
                    ? 'var(--kt-accent)'
                    : isRefTab
                      ? 'color-mix(in srgb, var(--kt-accent) 45%, var(--kt-border))'
                      : 'var(--kt-border)',
                  backgroundColor: isVisibleTab
                    ? 'var(--kt-surface-elevated)'
                    : 'transparent',
                  color: isVisibleTab ? 'var(--kt-text)' : 'var(--kt-text-muted)',
                }}
              >
                <button
                  type="button"
                  onClick={() => {
                    if (isStudyTab) {
                      setNavRole('study');
                    } else if (isRefTab) {
                      setNavRole('reference');
                    } else {
                      void flushAllEdits().then(() => {
                        onSelectTab(tab.id);
                        setNavRole('study');
                      });
                    }
                  }}
                  title={
                    isStudyTab
                      ? `${book.title} (Estudo)`
                      : isRefTab
                        ? `${book.title} (Consulta — somente leitura)`
                        : `${book.title} (aba em segundo plano)`
                  }
                  className="flex min-w-0 items-center gap-1.5 truncate text-left font-medium"
                >
                  {isStudyTab && (
                    <span
                      className="rounded px-1 font-mono-tabular text-[9px] font-bold"
                      style={{
                        backgroundColor: 'var(--kt-accent)',
                        color: 'var(--kt-accent-contrast)',
                      }}
                    >
                      Estudo
                    </span>
                  )}
                  {isRefTab && (
                    <span
                      className="rounded border px-1 font-mono-tabular text-[9px] font-semibold"
                      style={{
                        borderColor: 'var(--kt-border)',
                        backgroundColor: 'var(--kt-surface)',
                        color: 'var(--kt-text-muted)',
                      }}
                    >
                      Consulta
                    </span>
                  )}
                  <span className="truncate">{book.title}</span>
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void flushAllEdits().then(() => onCloseTab(tab.id));
                  }}
                  aria-label={`Fechar aba ${book.title}`}
                  title="Fechar aba"
                  className="ml-1 rounded p-0.5 hover:bg-black/15"
                >
                  <X size={12} strokeWidth={1.75} />
                </button>
              </div>
            );
          })}
        </div>

        {/* Controles de tela dividida e troca intencional de papéis */}
        <div className="relative flex shrink-0 items-center gap-1.5">
          {isSplitActive ? (
            <>
              <button
                type="button"
                data-testid="swap-roles-btn"
                onClick={() => void handleSwapRolesWithFlush()}
                aria-label="Trocar papéis entre Estudo e Consulta"
                title="Trocar papéis (Estudo ↔ Consulta)"
                className="flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium whitespace-nowrap"
                style={{
                  borderColor: 'var(--kt-border)',
                  backgroundColor: 'var(--kt-surface-elevated)',
                  color: 'var(--kt-text)',
                }}
              >
                <ArrowLeftRight size={13} strokeWidth={1.75} />
                <span>Trocar papéis</span>
              </button>

              <button
                type="button"
                data-testid="close-split-btn"
                onClick={() => {
                  void flushAllEdits().then(() => onCloseReferencePane());
                }}
                aria-label="Fechar Consulta"
                title="Fechar painel de Consulta (mantém a aba aberta)"
                className="flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium whitespace-nowrap"
                style={{
                  borderColor: 'var(--kt-accent)',
                  backgroundColor:
                    'color-mix(in srgb, var(--kt-accent) 14%, var(--kt-surface-elevated))',
                  color: 'var(--kt-text)',
                }}
              >
                <SplitSquareHorizontal size={14} strokeWidth={1.75} />
                <span>Fechar divisão</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              data-testid="split-screen-btn"
              onClick={() => setShowSplitPicker((v) => !v)}
              aria-expanded={showSplitPicker}
              aria-label="Dividir tela"
              title="Abrir outro livro (ou este mesmo) na Consulta"
              className="flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium whitespace-nowrap kt-transition"
              style={{
                borderColor: showSplitPicker
                  ? 'var(--kt-accent)'
                  : 'var(--kt-border)',
                backgroundColor: 'var(--kt-surface-elevated)',
                color: 'var(--kt-text)',
              }}
            >
              <SplitSquareHorizontal size={14} strokeWidth={1.75} />
              <span>Dividir tela</span>
            </button>
          )}

          {showSplitPicker && (
            <div
              role="region"
              aria-label="Abrir livro na Consulta"
              className="kt-popover absolute top-full right-0 z-50 mt-2 w-76 space-y-2 rounded-xl border p-3 shadow-xl"
              style={{
                backgroundColor: 'var(--kt-surface)',
                borderColor: 'var(--kt-border)',
              }}
            >
              <div className="flex items-center justify-between text-xs font-semibold">
                <span className="flex items-center gap-1.5">
                  <BookOpen size={13} />
                  <span>Abrir na Consulta</span>
                </span>
                <button
                  type="button"
                  onClick={() => setShowSplitPicker(false)}
                  aria-label="Fechar seleção de tela dividida"
                >
                  <X size={13} />
                </button>
              </div>

              <div className="max-h-64 space-y-1 overflow-y-auto">
                {books.map((candidate) => {
                  const isSameAsStudy =
                    candidate.contentHash === studyBook.contentHash;
                  return (
                    <button
                      key={candidate.contentHash}
                      type="button"
                      data-testid={`split-pick-${candidate.contentHash}`}
                      onClick={() => {
                        setShowSplitPicker(false);
                        onOpenInReference(candidate.contentHash, {
                          pushHistory: true,
                        });
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left text-xs hover:bg-black/10"
                      style={{
                        borderColor: 'var(--kt-border)',
                        backgroundColor: 'var(--kt-surface-elevated)',
                      }}
                    >
                      <span className="min-w-0 truncate font-medium">
                        {candidate.title}
                        {isSameAsStudy && (
                          <span
                            className="ml-1.5 text-[10px] font-normal"
                            style={{ color: 'var(--kt-text-muted)' }}
                          >
                            (2ª visualização)
                          </span>
                        )}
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
              </div>

              <button
                type="button"
                onClick={() => {
                  setShowSplitPicker(false);
                  onReimportRequest();
                }}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium"
                style={{
                  borderColor: 'var(--kt-border)',
                  color: 'var(--kt-accent)',
                }}
              >
                <FilePlus2 size={13} />
                <span>Importar PDF...</span>
              </button>
            </div>
          )}
        </div>
      </div>
      )}

      {/* Barra superior de leitura: navegação acompanha painel selecionado, mas ANOTAR pertence exclusivamente ao ESTUDO */}
      {!isMinimalReadingMode && (
      <header
        className="kt-bar-in relative z-40 flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2"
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
          {isSplitActive && (
            <span
              data-testid="active-pane-badge"
              className="rounded border px-2 py-1 font-mono-tabular text-[11px] font-semibold"
              style={{
                borderColor:
                  effectiveNavRole === 'study'
                    ? 'var(--kt-accent)'
                    : 'var(--kt-border)',
                backgroundColor:
                  effectiveNavRole === 'study'
                    ? 'color-mix(in srgb, var(--kt-accent) 14%, transparent)'
                    : 'var(--kt-surface-elevated)',
                color:
                  effectiveNavRole === 'study'
                    ? 'var(--kt-accent)'
                    : 'var(--kt-text-muted)',
              }}
            >
              {effectiveNavRole === 'study'
                ? 'Navegando: Estudo'
                : 'Navegando: Consulta'}
            </span>
          )}

          {showTool('pageNav') && navToolbarState && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() =>
                  getNavPaneHandle()?.jumpToPage(
                    navToolbarState.currentPage - 1,
                  )
                }
                disabled={navToolbarState.currentPage <= 1}
                aria-label="Página anterior"
                title="Página anterior"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border disabled:opacity-35"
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
                  const parsed = parsePageJumpInput(
                    pageInput,
                    navToolbarState.totalPages,
                    navBook?.pageNumberRules,
                    pageJumpPref,
                  );
                  if (parsed && parsed.pdfPage !== null) {
                    getNavPaneHandle()?.jumpToPage(parsed.pdfPage);
                  } else {
                    syncPageInputToCurrent();
                  }
                }}
                className="flex shrink-0 items-center gap-1.5 font-mono-tabular text-xs"
              >
                {hasNavPrintedRules && (
                  <button
                    type="button"
                    data-testid="page-numbering-mode-btn"
                    onClick={() =>
                      setPageJumpPref((prev) =>
                        prev === 'printed' ? 'pdf' : 'printed',
                      )
                    }
                    title={
                      pageJumpPref === 'printed'
                        ? 'Entrada usa numeração impressa (clique para alternar para PDF; prefixe "pdf:" ou "imp:" a qualquer momento)'
                        : 'Entrada usa página do PDF (clique para alternar para Impressa; prefixe "pdf:" ou "imp:" a qualquer momento)'
                    }
                    className="h-8 rounded-md border px-1.5 text-[10px] font-semibold"
                    style={{
                      borderColor:
                        pageJumpPref === 'printed'
                          ? 'var(--kt-accent)'
                          : 'var(--kt-border)',
                      backgroundColor: 'var(--kt-surface-elevated)',
                      color:
                        pageJumpPref === 'printed'
                          ? 'var(--kt-accent)'
                          : 'var(--kt-text-muted)',
                    }}
                  >
                    {pageJumpPref === 'printed' ? 'Imp.' : 'PDF'}
                  </button>
                )}
                <input
                  type="text"
                  aria-label="Ir para página"
                  data-testid="jump-to-page-input"
                  title={
                    hasNavPrintedRules
                      ? 'Aceita página impressa ou do PDF (ex.: 1010, xii, pdf:1042, imp:1010)'
                      : 'Ir para página do PDF'
                  }
                  value={pageInput}
                  onChange={(e) => setPageInput(e.target.value)}
                  onBlur={() => {
                    const parsed = parsePageJumpInput(
                      pageInput,
                      navToolbarState.totalPages,
                      navBook?.pageNumberRules,
                      pageJumpPref,
                    );
                    if (parsed && parsed.pdfPage !== null) {
                      getNavPaneHandle()?.jumpToPage(parsed.pdfPage);
                    } else {
                      syncPageInputToCurrent();
                    }
                  }}
                  className="h-8 w-16 rounded-md border px-2 text-center text-xs"
                  style={{
                    borderColor: 'var(--kt-border)',
                    backgroundColor: 'var(--kt-surface-elevated)',
                  }}
                />
                <span
                  data-testid="page-numbering-display"
                  className="px-1 whitespace-nowrap"
                  style={{ color: 'var(--kt-text-muted)' }}
                >
                  {navPrintedInfo?.printedLabel
                    ? `Imp. ${navPrintedInfo.printedLabel} · PDF ${navToolbarState.currentPage}/${navToolbarState.totalPages}`
                    : `PDF ${navToolbarState.currentPage}/${navToolbarState.totalPages}`}
                </span>
              </form>

              <button
                type="button"
                onClick={() =>
                  getNavPaneHandle()?.jumpToPage(
                    navToolbarState.currentPage + 1,
                  )
                }
                disabled={
                  navToolbarState.currentPage >= navToolbarState.totalPages
                }
                aria-label="Próxima página"
                title="Próxima página"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border disabled:opacity-35"
                style={{
                  borderColor: 'var(--kt-border)',
                  backgroundColor: 'var(--kt-surface-elevated)',
                }}
              >
                <ChevronRight size={15} strokeWidth={1.75} />
              </button>

              {navBook && (
                <button
                  type="button"
                  data-testid="open-page-rules-btn"
                  onClick={() => setShowPageRulesModal(true)}
                  aria-label="Configurar numeração impressa"
                  title="Configurar intervalos de numeração impressa"
                  className="flex h-8 w-8 items-center justify-center rounded-md border"
                  style={{
                    borderColor: hasNavPrintedRules
                      ? 'var(--kt-accent)'
                      : 'var(--kt-border)',
                    backgroundColor: 'var(--kt-surface-elevated)',
                    color: hasNavPrintedRules
                      ? 'var(--kt-accent)'
                      : 'var(--kt-text-muted)',
                  }}
                >
                  <Hash size={14} strokeWidth={1.75} />
                </button>
              )}
            </div>
          )}

          {showTool('viewMode') && navToolbarState && (
            <div
              className="flex items-center rounded-md border p-0.5"
              style={{
                borderColor: 'var(--kt-border)',
                backgroundColor: 'var(--kt-surface-elevated)',
              }}
            >
              <button
                type="button"
                onClick={() => getNavPaneHandle()?.setViewMode('continuous')}
                aria-pressed={navToolbarState.viewMode === 'continuous'}
                title="Rolagem contínua"
                className="flex items-center gap-1 rounded px-2 py-1 text-xs font-medium whitespace-nowrap"
                style={{
                  backgroundColor:
                    navToolbarState.viewMode === 'continuous'
                      ? 'var(--kt-surface)'
                      : 'transparent',
                }}
              >
                <Columns2 size={13} strokeWidth={1.75} />
                <span className="hidden md:inline">Contínua</span>
              </button>
              <button
                type="button"
                onClick={() => getNavPaneHandle()?.setViewMode('single')}
                aria-pressed={navToolbarState.viewMode === 'single'}
                title="Página única"
                className="flex items-center gap-1 rounded px-2 py-1 text-xs font-medium whitespace-nowrap"
                style={{
                  backgroundColor:
                    navToolbarState.viewMode === 'single'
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
          {showTool('zoom') && navToolbarState && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() =>
                  getNavPaneHandle()?.setZoomCustom(
                    navToolbarState.effectiveScale - 0.15,
                  )
                }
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
                className="min-w-[48px] text-center font-mono-tabular text-xs"
                title="Zoom atual (Ctrl + scroll ou pinça com dois dedos)"
              >
                {Math.round(navToolbarState.effectiveScale * 100)}%
              </span>

              <button
                type="button"
                onClick={() =>
                  getNavPaneHandle()?.setZoomCustom(
                    navToolbarState.effectiveScale + 0.15,
                  )
                }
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
                onClick={() => getNavPaneHandle()?.setZoomMode('fit-width')}
                aria-pressed={navToolbarState.zoomMode === 'fit-width'}
                title="Ajustar à largura"
                className="rounded-md border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap"
                style={{
                  borderColor:
                    navToolbarState.zoomMode === 'fit-width'
                      ? 'var(--kt-accent)'
                      : 'var(--kt-border)',
                  backgroundColor: 'var(--kt-surface-elevated)',
                }}
              >
                Largura
              </button>

              <button
                type="button"
                onClick={() => getNavPaneHandle()?.setZoomMode('fit-page')}
                aria-pressed={navToolbarState.zoomMode === 'fit-page'}
                title="Ajustar à página inteira"
                className="hidden rounded-md border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap sm:inline-block"
                style={{
                  borderColor:
                    navToolbarState.zoomMode === 'fit-page'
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
              onClick={() => getNavPaneHandle()?.rotate90()}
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
                  className="kt-popover absolute top-full right-0 z-50 mt-2 w-72 cursor-default space-y-3.5 rounded-xl border p-4 shadow-xl"
                  style={{
                    backgroundColor: 'var(--kt-surface)',
                    borderColor: 'var(--kt-border)',
                  }}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold">
                      Aparência da página
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowAppearancePopover(false)}
                      aria-label="Fechar painel de aparência"
                    >
                      <X size={14} />
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        { id: 'original', label: 'Original' },
                        { id: 'creme', label: 'Creme' },
                        { id: 'escura', label: 'Escura' },
                        { id: 'noite', label: 'Noite' },
                      ] as Array<{ id: PageAppearance; label: string }>
                    ).map((opt) => {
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
                        updateAppearance({
                          preserveImagesInDark: e.target.checked,
                        })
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
                        <span style={{ color: 'var(--kt-text-muted)' }}>
                          Brilho
                        </span>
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
                          updateAppearance({
                            brightness: Number(e.target.value),
                          })
                        }
                        className="w-full accent-[var(--kt-accent)]"
                      />
                    </label>
                    <label className="block space-y-1">
                      <div className="flex justify-between">
                        <span style={{ color: 'var(--kt-text-muted)' }}>
                          Contraste
                        </span>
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
                          updateAppearance({
                            contrast: Number(e.target.value),
                          })
                        }
                        className="w-full accent-[var(--kt-accent)]"
                      />
                    </label>
                  </div>
                </div>
              )}
            </div>
          )}

          {navToolbarState && (
            <>
              <button
                type="button"
                data-testid="toolbar-outline-toggle"
                onClick={() => getNavPaneHandle()?.toggleOutline()}
                aria-pressed={navToolbarState.outlineOpen}
                aria-label="Sumário e marcadores"
                title="Abrir ou recolher sumário"
                className="flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium whitespace-nowrap"
                style={{
                  borderColor: navToolbarState.outlineOpen
                    ? 'var(--kt-accent)'
                    : 'var(--kt-border)',
                  backgroundColor: 'var(--kt-surface-elevated)',
                }}
              >
                <BookMarked size={14} strokeWidth={1.75} />
                <span className="hidden lg:inline">Sumário</span>
              </button>

              <button
                type="button"
                data-testid="toolbar-search-toggle"
                onClick={() => getNavPaneHandle()?.toggleSearch()}
                aria-pressed={navToolbarState.searchOpen}
                aria-label="Buscar neste livro"
                title="Buscar no livro (Ctrl+F)"
                className="flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium whitespace-nowrap"
                style={{
                  borderColor: navToolbarState.searchOpen
                    ? 'var(--kt-accent)'
                    : 'var(--kt-border)',
                  backgroundColor: 'var(--kt-surface-elevated)',
                }}
              >
                <Search size={14} strokeWidth={1.75} />
                <span className="hidden lg:inline">Buscar</span>
              </button>
            </>
          )}

          {/* O botão Anotar pertence EXCLUSIVAMENTE ao lado ESTUDO */}
          {showTool('annotate') && studyToolbarState && (
            <button
              type="button"
              data-testid="toggle-annotate-btn"
              onClick={() => studyPaneRef.current?.toggleAnnotationMode()}
              aria-pressed={studyToolbarState.annotationMode}
              aria-label="Modo de anotação (Estudo)"
              title="Ativar ou ocultar margens contínuas e ferramentas de edição do Estudo"
              className="flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium whitespace-nowrap"
              style={{
                borderColor: studyToolbarState.annotationMode
                  ? 'var(--kt-accent)'
                  : 'var(--kt-border)',
                backgroundColor: studyToolbarState.annotationMode
                  ? 'var(--kt-accent)'
                  : 'var(--kt-surface-elevated)',
                color: studyToolbarState.annotationMode
                  ? 'var(--kt-accent-contrast)'
                  : 'var(--kt-text)',
              }}
            >
              <PenTool size={14} strokeWidth={1.75} />
              <span className="hidden sm:inline">Anotar</span>
            </button>
          )}

          <button
            type="button"
            data-testid="toggle-minimal-reading-btn"
            onClick={(e) => toggleMinimalReadingMode(e.currentTarget)}
            aria-pressed={isMinimalReadingMode}
            aria-label="Modo leitura minimalista"
            title="Ocultar barras e deixar apenas o documento para leitura"
            className="flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium whitespace-nowrap"
            style={{
              borderColor: 'var(--kt-border)',
              backgroundColor: 'var(--kt-surface-elevated)',
              color: 'var(--kt-text)',
            }}
          >
            <PanelTopClose size={14} strokeWidth={1.75} />
            <span className="hidden md:inline">Leitura</span>
          </button>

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
            data-testid="toolbar-export-pdf-btn"
            onClick={() => setShowExportModal(true)}
            aria-label="Exportar novo PDF anotado"
            title="Exportar novo PDF anotado"
            className="flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium whitespace-nowrap"
            style={{
              borderColor: 'var(--kt-border)',
              backgroundColor: 'var(--kt-surface-elevated)',
            }}
          >
            <FileOutput size={14} strokeWidth={1.75} />
            <span className="hidden lg:inline">Exportar</span>
          </button>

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
      )}

      {/* Barra secundária de anotação: vinculada EXCLUSIVAMENTE ao lado ESTUDO */}
      {!isMinimalReadingMode &&
        studyToolbarState?.annotationMode &&
        annotationToolbarLayout !== 'contextual' && (
          <AnnotationToolbar
            layout={annotationToolbarLayout}
            onChangeLayout={handleChangeToolbarLayout}
            anchorSide={session.studyPaneSide}
            isSplitMode={isSplitActive}
            splitRatio={splitRatio}
            activeTool={activeTool}
            penSettings={settings.penAndMargin}
            accentColor={settings.accentColor}
            leftMarginRatio={studyToolbarState.leftMarginRatio}
            rightMarginRatio={studyToolbarState.rightMarginRatio}
            marginPattern={studyToolbarState.marginPattern}
            marginBackgroundColor={studyToolbarState.marginBackgroundColor}
            canUndo={studyToolbarState.canUndo}
            canRedo={studyToolbarState.canRedo}
            hasSelection={studyToolbarState.hasSelection}
            hasUnsavedChanges={toolbarSaveStatus !== 'saved'}
            saveStatus={toolbarSaveStatus}
            lastSavedAt={studyToolbarState.lastSavedAt}
            onSelectTool={setActiveTool}
            onSelectPreset={(idx) => updatePenSettings({ activePresetIndex: idx })}
            onUpdatePreset={handleUpdatePreset}
            onUpdatePenSettings={updatePenSettings}
            onUpdateBookMargins={(patch) =>
              studyPaneRef.current?.updateBookMargins(patch)
            }
            onSaveNow={() => void flushAllEdits()}
            onUndo={() => studyPaneRef.current?.undo()}
            onRedo={() => studyPaneRef.current?.redo()}
            onDeleteSelection={() => studyPaneRef.current?.deleteSelection()}
            onOpenPenTest={onOpenPenTest}
            onOverlayOpenChange={setIsToolbarOverlayOpen}
          />
        )}

      {/* Barra guiada da Etapa 2 de "Criar ligação": marcar destino na CONSULTA */}
      {!isMinimalReadingMode && linkCreation && linkCreation.targetBookHash && (
        <div
          data-testid="link-creation-bar"
          className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2 text-xs"
          style={{
            backgroundColor:
              'color-mix(in srgb, var(--kt-accent) 11%, var(--kt-surface))',
            borderColor: 'var(--kt-accent)',
          }}
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex items-center gap-1 font-semibold">
              <Link2 size={13} style={{ color: 'var(--kt-accent)' }} />
              <span>Criar ligação</span>
            </span>
            <span style={{ color: 'var(--kt-text-muted)' }}>
              Origem: <strong>{linkCreation.sourceBookTitle}</strong> · p.{' '}
              {linkCreation.sourceEndpoint.pageNumber} → Destino em{' '}
              <strong>
                {bookTitlesByHash[linkCreation.targetBookHash] ?? 'Livro'}
              </strong>
            </span>

            <div
              className="flex items-center rounded-md border p-0.5"
              style={{
                borderColor: 'var(--kt-border)',
                backgroundColor: 'var(--kt-surface)',
              }}
            >
              {PICK_MODE_OPTIONS.map((opt) => {
                const active = linkCreation.pickMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    data-testid={`link-pick-mode-${opt.id}`}
                    onClick={() =>
                      setLinkCreation((prev) =>
                        prev ? { ...prev, pickMode: opt.id } : null,
                      )
                    }
                    className="rounded px-2 py-0.5 text-[11px] font-medium"
                    style={{
                      backgroundColor: active
                        ? 'var(--kt-accent)'
                        : 'transparent',
                      color: active
                        ? 'var(--kt-accent-contrast)'
                        : 'var(--kt-text-muted)',
                    }}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {linkDuplicateNotice && (
              <span className="text-[11px] font-medium text-red-400">
                {linkDuplicateNotice}
              </span>
            )}
            {linkCreation.candidateTarget ? (
              <span
                data-testid="link-candidate-preview"
                className="max-w-[240px] truncate rounded border px-2 py-0.5 text-[11px]"
                style={{
                  borderColor: 'var(--kt-accent)',
                  backgroundColor: 'var(--kt-surface)',
                }}
              >
                Destino: p. {linkCreation.candidateTarget.pageNumber} —{' '}
                {linkCreation.candidatePreview ?? 'marcado'}
              </span>
            ) : (
              <span
                className="text-[11px]"
                style={{ color: 'var(--kt-text-muted)' }}
              >
                {linkCreation.pickMode === 'excerpt'
                  ? 'Selecione um texto na Consulta e clique em "Marcar como destino"'
                  : linkCreation.pickMode === 'region'
                    ? 'Arraste uma região na Consulta e clique em "Marcar região como destino"'
                    : linkCreation.pickMode === 'page'
                      ? 'Navegue até a página e clique em "Marcar página como destino"'
                      : 'Clique em um bloco ou anotação existente na Consulta'}
              </span>
            )}

            <button
              type="button"
              data-testid="confirm-link-creation-btn"
              disabled={!linkCreation.candidateTarget}
              onClick={handleConfirmLinkCreation}
              className="flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold disabled:opacity-40"
              style={{
                backgroundColor: 'var(--kt-accent)',
                color: 'var(--kt-accent-contrast)',
              }}
            >
              <Check size={12} />
              <span>Confirmar ligação</span>
            </button>

            <button
              type="button"
              data-testid="cancel-link-creation-btn"
              onClick={() => {
                setLinkCreation(null);
                setLinkDuplicateNotice(null);
              }}
              className="rounded-md border px-2 py-1 text-[11px]"
              style={{
                borderColor: 'var(--kt-border)',
                backgroundColor: 'var(--kt-surface)',
              }}
            >
              Cancelar (Esc)
            </button>
          </div>
        </div>
      )}

      {/* Área principal (única = ESTUDO; dividida = ESTUDO + CONSULTA em slots estáveis left/right) */}
      <div
        ref={splitStageRef}
        className="relative flex min-h-0 flex-1 overflow-hidden"
      >
        {leftTab && leftBook && (
          <div
            className="flex min-h-0 min-w-0 flex-col overflow-hidden"
            style={
              isSplitActive
                ? { width: `calc(${splitRatio * 100}% - 4px)`, flexShrink: 0 }
                : { flex: 1 }
            }
          >
            <ReaderPane
              key="slot-left"
              ref={leftPaneRef}
              paneSlotId="left"
              paneRole={leftRole}
              tabId={leftTab.id}
              initialReadingState={
                session.tabReadingStates[leftTab.id] ?? leftBook.readingState
              }
              isSplitMode={isSplitActive}
              hidePaneChrome={isMinimalReadingMode}
              isFocused={effectiveNavRole === leftRole}
              book={leftBook}
              libraryBooks={books}
              otherPaneBookHash={rightBook?.contentHash ?? null}
              bookTitlesByHash={bookTitlesByHash}
              settings={settings}
              effectiveTheme={effectiveTheme}
              activeTool={activeTool}
              isGlobalUiOverlayOpen={
                showAppearancePopover ||
                showSplitPicker ||
                showPageRulesModal ||
                showExportModal ||
                isToolbarOverlayOpen ||
                Boolean(linkCreation && !linkCreation.targetBookHash)
              }
              bookLinks={bookLinksForLeft}
              selectedLinkId={selectedLinkId}
              pendingLinkDrag={leftRole === 'study' ? pendingLinkDrag : null}
              linkTargetHighlight={linkTargetHighlight}
              referenceAnnotationsVisible={session.referenceAnnotationsVisible}
              revealedItemIds={revealedSetLeft}
              canReturnReference={session.referenceHistory.length > 0}
              linkPickTargetMode={
                linkCreation?.targetBookHash && leftRole === 'reference'
                  ? linkCreation.pickMode
                  : null
              }
              linkPickTargetBookHash={linkCreation?.targetBookHash ?? null}
              externalVisibleCurveLinkIds={visibleSplitCurveLinkIds}
              onFocusPane={setNavRole}
              onSelectActiveTool={setActiveTool}
              onSelectPreset={(idx) =>
                updatePenSettings({ activePresetIndex: idx })
              }
              onUpdateTabReadingState={onUpdateTabReadingState}
              onPaneStateChange={setLeftPaneState}
              onPaneOverlayMetricsChange={bumpOverlayTick}
              onSelectLink={(id) => {
                setSelectedLinkId(id);
                if (id) {
                  leftPaneRef.current?.clearPaneSelections();
                  rightPaneRef.current?.clearPaneSelections();
                }
              }}
              onUpdateLink={handleUpdateLink}
              onDeleteLink={handleDeleteLink}
              onApplyLinkDelta={applyLinkDelta}
              onLinksAtomicallyDeleted={handleLinksAtomicallyDeleted}
              onStartLinkDrag={handleStartLinkDrag}
              onCancelLinkDrag={() => {
                setPendingLinkDrag(null);
                setLinkTargetHighlight(null);
              }}
              onHoverLinkTarget={setLinkTargetHighlight}
              onJumpToEndpoint={handleJumpToEndpoint}
              onOpenInNewTab={handleOpenEndpointInNewTab}
              onCreateLinkFromItem={handleStartCreateLink}
              onPickLinkTarget={handlePickTargetForLink}
              onCancelLinkCreation={() => {
                setLinkCreation(null);
                setLinkDuplicateNotice(null);
              }}
              onSendClipToStudy={handleSendClipToStudy}
              onCreateAnchorOnPeerBook={handleCreateAnchorOnPeerBook}
              onFlushWorkspaceLinks={flushWorkspaceLinks}
              onScheduleWorkspaceLinksSave={scheduleWorkspaceLinksSave}
              hasDirtyWorkspaceLinks={hasDirtyWorkspaceLinks}
              onReimportRequest={onReimportRequest}
              pdfReloadEpoch={pdfReloadEpoch}
              onManageBook={onManageBook}
              onSwitchPaneBook={(nextBook) => {
                void flushAllEdits().then(() => {
                  if (leftRole === 'reference') {
                    onOpenInReference(nextBook.contentHash, {
                      pushHistory: true,
                    });
                  } else {
                    const existingTab = session.tabs.find(
                      (t) =>
                        t.bookHash === nextBook.contentHash &&
                        t.id !== session.referenceTabId,
                    );
                    if (existingTab) {
                      onSelectTab(existingTab.id);
                    } else {
                      onReimportRequest();
                    }
                  }
                });
              }}
              onToggleReferenceAnnotations={onToggleReferenceAnnotations}
              onReturnPreviousReference={onPopReferenceHistory}
              onCloseReferencePane={() => {
                void flushAllEdits().then(() => onCloseReferencePane());
              }}
              onPageAnnotationMutated={(record) =>
                handlePeerPageAnnotationMutated('left', record)
              }
              onUpdateBook={onUpdateBook}
              onPatchBook={onPatchBook}
            />
          </div>
        )}

        {isSplitActive && rightTab && rightBook && (
          <>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Divisor da tela dividida"
              aria-valuemin={25}
              aria-valuemax={75}
              aria-valuenow={Math.round(splitRatio * 100)}
              tabIndex={0}
              data-testid="split-divider"
              title="Arraste para ajustar proporção (duplo clique para centralizar)"
              onPointerDown={handleStartDividerDrag}
              onDoubleClick={() => {
                onSetSplitRatio(0.5);
                bumpOverlayTick();
              }}
              onKeyDown={handleDividerKeyDown}
              className="group relative z-20 flex w-2 shrink-0 cursor-col-resize items-center justify-center select-none focus:outline-none"
              style={{
                backgroundColor: 'var(--kt-border)',
              }}
            >
              <div
                className="h-10 w-0.5 rounded-full opacity-70 transition-opacity group-hover:opacity-100"
                style={{ backgroundColor: 'var(--kt-accent)' }}
              />
            </div>

            <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
              <ReaderPane
                key="slot-right"
                ref={rightPaneRef}
                paneSlotId="right"
                paneRole={rightRole}
                tabId={rightTab.id}
                initialReadingState={
                  session.tabReadingStates[rightTab.id] ??
                  rightBook.readingState
                }
                isSplitMode={isSplitActive}
                hidePaneChrome={isMinimalReadingMode}
                isFocused={effectiveNavRole === rightRole}
                book={rightBook}
                libraryBooks={books}
                otherPaneBookHash={leftBook?.contentHash ?? null}
                bookTitlesByHash={bookTitlesByHash}
                settings={settings}
                effectiveTheme={effectiveTheme}
                activeTool={activeTool}
                isGlobalUiOverlayOpen={
                  showAppearancePopover ||
                  showSplitPicker ||
                  showPageRulesModal ||
                  showExportModal ||
                  isToolbarOverlayOpen ||
                  Boolean(linkCreation && !linkCreation.targetBookHash)
                }
                bookLinks={bookLinksForRight}
                selectedLinkId={selectedLinkId}
                pendingLinkDrag={rightRole === 'study' ? pendingLinkDrag : null}
                linkTargetHighlight={linkTargetHighlight}
                referenceAnnotationsVisible={
                  session.referenceAnnotationsVisible
                }
                revealedItemIds={revealedSetRight}
                canReturnReference={session.referenceHistory.length > 0}
                linkPickTargetMode={
                  linkCreation?.targetBookHash && rightRole === 'reference'
                    ? linkCreation.pickMode
                    : null
                }
                linkPickTargetBookHash={linkCreation?.targetBookHash ?? null}
                externalVisibleCurveLinkIds={visibleSplitCurveLinkIds}
                onFocusPane={setNavRole}
                onSelectActiveTool={setActiveTool}
                onSelectPreset={(idx) =>
                  updatePenSettings({ activePresetIndex: idx })
                }
                onUpdateTabReadingState={onUpdateTabReadingState}
                onPaneStateChange={setRightPaneState}
                onPaneOverlayMetricsChange={bumpOverlayTick}
                onSelectLink={(id) => {
                  setSelectedLinkId(id);
                  if (id) {
                    leftPaneRef.current?.clearPaneSelections();
                    rightPaneRef.current?.clearPaneSelections();
                  }
                }}
                onUpdateLink={handleUpdateLink}
                onDeleteLink={handleDeleteLink}
                onApplyLinkDelta={applyLinkDelta}
                onLinksAtomicallyDeleted={handleLinksAtomicallyDeleted}
                onStartLinkDrag={handleStartLinkDrag}
                onCancelLinkDrag={() => {
                  setPendingLinkDrag(null);
                  setLinkTargetHighlight(null);
                }}
                onHoverLinkTarget={setLinkTargetHighlight}
                onJumpToEndpoint={handleJumpToEndpoint}
                onOpenInNewTab={handleOpenEndpointInNewTab}
                onCreateLinkFromItem={handleStartCreateLink}
                onPickLinkTarget={handlePickTargetForLink}
                onCancelLinkCreation={() => {
                  setLinkCreation(null);
                  setLinkDuplicateNotice(null);
                }}
                onSendClipToStudy={handleSendClipToStudy}
                onCreateAnchorOnPeerBook={handleCreateAnchorOnPeerBook}
                onFlushWorkspaceLinks={flushWorkspaceLinks}
                onScheduleWorkspaceLinksSave={scheduleWorkspaceLinksSave}
                hasDirtyWorkspaceLinks={hasDirtyWorkspaceLinks}
                onReimportRequest={onReimportRequest}
                pdfReloadEpoch={pdfReloadEpoch}
                onManageBook={onManageBook}
                onSwitchPaneBook={(nextBook) => {
                  void flushAllEdits().then(() => {
                    if (rightRole === 'reference') {
                      onOpenInReference(nextBook.contentHash, {
                        pushHistory: true,
                      });
                    } else {
                      const existingTab = session.tabs.find(
                        (t) =>
                          t.bookHash === nextBook.contentHash &&
                          t.id !== session.referenceTabId,
                      );
                      if (existingTab) {
                        onSelectTab(existingTab.id);
                      } else {
                        onReimportRequest();
                      }
                    }
                  });
                }}
                onToggleReferenceAnnotations={onToggleReferenceAnnotations}
                onReturnPreviousReference={onPopReferenceHistory}
                onCloseReferencePane={() => {
                  void flushAllEdits().then(() => onCloseReferencePane());
                }}
                onPageAnnotationMutated={(record) =>
                  handlePeerPageAnnotationMutated('right', record)
                }
                onUpdateBook={onUpdateBook}
                onPatchBook={onPatchBook}
              />
            </div>

            <SplitLinkOverlaySvg
              splitStageRef={splitStageRef}
              leftPaneRef={leftPaneRef}
              rightPaneRef={rightPaneRef}
              links={workspaceLinks}
              overlayTick={overlayTick}
              selectedLinkId={selectedLinkId}
              pendingLinkDrag={pendingLinkDrag}
              accentColor={settings.accentColor}
              onVisibleCurveLinkIdsChange={setVisibleSplitCurveLinkIds}
              onSelectLink={(id) => {
                setSelectedLinkId(id);
                if (id) {
                  leftPaneRef.current?.clearPaneSelections();
                  rightPaneRef.current?.clearPaneSelections();
                }
              }}
              onUpdateLink={handleUpdateLink}
              onDeleteLink={handleDeleteLink}
            />
          </>
        )}

        {!isMinimalReadingMode &&
          studyToolbarState?.annotationMode &&
          annotationToolbarLayout === 'contextual' && (
            <AnnotationToolbar
              layout="contextual"
              onChangeLayout={handleChangeToolbarLayout}
              anchorSide={session.studyPaneSide}
              isSplitMode={isSplitActive}
              splitRatio={splitRatio}
              activeTool={activeTool}
              penSettings={settings.penAndMargin}
              accentColor={settings.accentColor}
              leftMarginRatio={studyToolbarState.leftMarginRatio}
              rightMarginRatio={studyToolbarState.rightMarginRatio}
              marginPattern={studyToolbarState.marginPattern}
              marginBackgroundColor={studyToolbarState.marginBackgroundColor}
              canUndo={studyToolbarState.canUndo}
              canRedo={studyToolbarState.canRedo}
              hasSelection={studyToolbarState.hasSelection}
              hasUnsavedChanges={toolbarSaveStatus !== 'saved'}
              saveStatus={toolbarSaveStatus}
              lastSavedAt={studyToolbarState.lastSavedAt}
              onSelectTool={setActiveTool}
              onSelectPreset={(idx) => updatePenSettings({ activePresetIndex: idx })}
              onUpdatePreset={handleUpdatePreset}
              onUpdatePenSettings={updatePenSettings}
              onUpdateBookMargins={(patch) =>
                studyPaneRef.current?.updateBookMargins(patch)
              }
              onSaveNow={() => void flushAllEdits()}
              onUndo={() => studyPaneRef.current?.undo()}
              onRedo={() => studyPaneRef.current?.redo()}
              onDeleteSelection={() => studyPaneRef.current?.deleteSelection()}
              onOpenPenTest={onOpenPenTest}
              onOverlayOpenChange={setIsToolbarOverlayOpen}
            />
          )}
      </div>

      {/* Modal Etapa 1 de "Criar ligação": escolher livro aberto, fechado ou mesmo livro */}
      {linkCreation && !linkCreation.targetBookHash && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Escolher livro de destino da ligação"
          data-testid="link-book-picker-modal"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
          onPointerDown={(e) => {
            if (e.target === e.currentTarget) {
              setLinkCreation(null);
            }
          }}
        >
          <div
            className="w-full max-w-md space-y-3 rounded-2xl border p-5 shadow-2xl"
            style={{
              backgroundColor: 'var(--kt-surface)',
              borderColor: 'var(--kt-border)',
              color: 'var(--kt-text)',
            }}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Link2 size={16} style={{ color: 'var(--kt-accent)' }} />
                <h3 className="font-display text-base font-semibold">
                  Criar ligação para...
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setLinkCreation(null)}
                aria-label="Cancelar criação de ligação"
                className="flex h-7 w-7 items-center justify-center rounded-md border"
                style={{
                  borderColor: 'var(--kt-border)',
                  color: 'var(--kt-text-muted)',
                }}
              >
                <X size={14} />
              </button>
            </div>

            {linkCreation.sourcePreview && (
              <p
                className="truncate rounded-md border px-2.5 py-1.5 text-xs"
                style={{
                  borderColor: 'var(--kt-border)',
                  backgroundColor: 'var(--kt-surface-elevated)',
                  color: 'var(--kt-text-muted)',
                }}
              >
                Origem: {linkCreation.sourcePreview}
              </p>
            )}

            <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
              {books.map((candidate) => {
                const isOpenInTabs = session.tabs.some(
                  (t) => t.bookHash === candidate.contentHash,
                );
                const isSameBook =
                  candidate.contentHash === linkCreation.sourceEndpoint.bookHash;
                return (
                  <button
                    key={candidate.contentHash}
                    type="button"
                    data-testid={`link-target-book-${candidate.contentHash}`}
                    onClick={() =>
                      handleSelectTargetBookForLink(candidate.contentHash)
                    }
                    className="flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs hover:bg-black/10"
                    style={{
                      borderColor: 'var(--kt-border)',
                      backgroundColor: 'var(--kt-surface-elevated)',
                    }}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">
                        {candidate.title}
                      </div>
                      <div
                        className="text-[10px]"
                        style={{ color: 'var(--kt-text-muted)' }}
                      >
                        {isSameBook
                          ? 'Mesmo livro (abre 2ª visualização na Consulta)'
                          : isOpenInTabs
                            ? 'Aberto em aba'
                            : 'Na biblioteca (fechado)'}
                      </div>
                    </div>
                    <span
                      className="shrink-0 font-mono-tabular text-[10px]"
                      style={{ color: 'var(--kt-text-muted)' }}
                    >
                      {candidate.pageCount}p
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between pt-1 text-[11px]">
              <span style={{ color: 'var(--kt-text-muted)' }}>
                Pressione Esc para cancelar
              </span>
              {session.referenceHistory.length > 0 && (
                <button
                  type="button"
                  onClick={onPopReferenceHistory}
                  className="flex items-center gap-1 font-medium"
                  style={{ color: 'var(--kt-accent)' }}
                >
                  <History size={11} />
                  <span>Voltar consulta</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      {showPageRulesModal && navBook && navToolbarState && (
        <PageNumberRulesModal
          isOpen={showPageRulesModal}
          bookTitle={navBook.title}
          totalPages={navToolbarState.totalPages}
          currentPdfPage={navToolbarState.currentPage}
          rules={navBook.pageNumberRules ?? []}
          onSaveRules={(nextRules) => {
            if (onPatchBook) {
              void onPatchBook(navBook.contentHash, (curr) => ({
                ...curr,
                pageNumberRules: nextRules,
              }));
              return;
            }
            void onUpdateBook({ ...navBook, pageNumberRules: nextRules });
          }}
          onClose={() => setShowPageRulesModal(false)}
        />
      )}

      {showExportModal && (navBook || studyBook) && (
        <ExportPdfModal
          isOpen={showExportModal}
          book={navBook ?? studyBook}
          booksByHash={booksByHash}
          currentPage={
            navToolbarState?.currentPage ??
            (navBook ?? studyBook)!.readingState.currentPage
          }
          appearance={effectiveAppearance}
          effectiveTheme={effectiveTheme}
          settings={settings}
          onBeforeExport={flushAllEdits}
          onClose={() => setShowExportModal(false)}
        />
      )}
    </div>
  );
};
