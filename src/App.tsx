import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, Copy, WifiOff, X } from 'lucide-react';
import { BackupRestoreModal } from './components/BackupRestoreModal';
import { BookSettingsModal } from './components/BookSettingsModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ExportPdfModal } from './components/ExportPdfModal';
import { LibraryHome } from './components/LibraryHome';
import { PenTestModal } from './components/PenTestModal';
import { ReaderView } from './components/ReaderView';
import { SettingsModal } from './components/SettingsModal';
import { clampSplitRatio } from './core/blocksAndLinks';
import {
  detectUnexpectedReload,
  formatDiagnosticReport,
  recordDiagnostic,
  updateSessionHeartbeat,
} from './core/diagnostics';
import {
  findDuplicateCollection,
  formatBatchImportSummary,
  type ImportItemResult,
} from './core/docManagement';
import { createDefaultAppSettings } from './core/homeSections';
import {
  cloneReadingState,
  closeReaderTab,
  closeReferencePane,
  closeTabsForRemovedBook,
  createEmptyWorkspaceSession,
  normalizeWorkspaceSession,
  openBookInReference,
  openBookInStudy,
  popReferenceHistory,
  selectReaderTab,
  swapStudyAndReferenceRoles,
} from './core/session';
import { getTabSyncChannel } from './core/tabSync';
import { applyThemeTokensToRoot } from './core/themes';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { usePWAInstall } from './hooks/usePWAInstall';
import { searchIndexer } from './pdf/searchIndexer';
import {
  deleteCollection,
  loadAllBooks,
  loadBook,
  loadCollections,
  loadSettings,
  loadWorkspaceSession,
  patchBook,
  removeBookFromLibrary,
  renameCollection,
  saveCollection,
  saveSettings,
  updateCollection,
  saveWorkspaceSession,
  saveWorkspaceSessionSyncMirror,
} from './storage/db';
import {
  extractDroppedPdfInputs,
  importPdfFile,
  tryOpenFilePickerHandles,
  type ImportInput,
} from './storage/importPdf';
import type {
  AppSettings,
  AppTheme,
  BookReadingState,
  BookRecord,
  CollectionRecord,
  NotebookVariant,
  WorkspaceSessionState,
} from './types/ktava';

export default function App() {
  const [books, setBooks] = useState<BookRecord[]>([]);
  const [collections, setCollections] = useState<CollectionRecord[]>([]);
  const [settings, setSettings] = useState<AppSettings>(() =>
    createDefaultAppSettings(),
  );
  const [session, setSession] = useState<WorkspaceSessionState>(() =>
    createEmptyWorkspaceSession(),
  );
  const [isLoaded, setIsLoaded] = useState(false);

  const [recoveryNotice, setRecoveryNotice] = useState<string | null>(null);
  const [copiedRecoveryReport, setCopiedRecoveryReport] = useState(false);

  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isPenTestOpen, setIsPenTestOpen] = useState(false);
  const [backupModalTab, setBackupModalTab] = useState<
    'backup' | 'restore' | null
  >(null);
  const [editingBook, setEditingBook] = useState<BookRecord | null>(null);
  const [exportingBook, setExportingBook] = useState<BookRecord | null>(null);
  const [effectiveTheme, setEffectiveTheme] = useState<AppTheme>('escuro');
  const [isImporting, setIsImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<{
    current: number;
    total: number;
    fileName: string;
  } | null>(null);
  const [importNotice, setImportNotice] = useState<{
    tone: 'error' | 'info';
    message: string;
    details?: string[];
  } | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  const { isInstallable, install } = usePWAInstall();
  const isOnline = useOnlineStatus();

  const sessionRef = useRef(session);
  sessionRef.current = session;
  const booksRef = useRef(books);
  booksRef.current = books;
  const collectionsRef = useRef(collections);
  collectionsRef.current = collections;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const sessionSaveTimerRef = useRef<number | null>(null);
  const bookSyncTimersRef = useRef<Map<string, number>>(new Map());
  const pendingImportVariantRef = useRef<NotebookVariant | null>(null);
  const activeReaderFlushRef = useRef<(() => Promise<void>) | null>(null);
  const [restoreEpoch, setRestoreEpoch] = useState(0);
  const [pdfReloadEpoch, setPdfReloadEpoch] = useState(0);

  // Carrega biblioteca, coleções, configurações e sessão persistida do IndexedDB/localStorage
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const [loadedBooks, loadedCols, loadedSettings, loadedSession] =
          await Promise.all([
            loadAllBooks(),
            loadCollections(),
            loadSettings(),
            loadWorkspaceSession(),
          ]);
        if (!mounted) return;
        setBooks(loadedBooks);
        setCollections(loadedCols);
        setSettings(loadedSettings);

        const normalized = normalizeWorkspaceSession(loadedSession, loadedBooks);
        const reloadCheck = detectUnexpectedReload(loadedSession);
        if (reloadCheck.isUnexpectedReload) {
          recordDiagnostic(
            'unexpected-reload',
            reloadCheck.reason || 'Recarregamento inesperado detectado.',
            {
              context: {
                navType: reloadCheck.navType,
                tabsRestored: normalized.tabs.length,
                view: normalized.view,
              },
            },
          );
          if (normalized.view === 'reader' && normalized.tabs.length > 0) {
            setRecoveryNotice(
              'Sessão restaurada após recarregamento inesperado.',
            );
          }
        }

        setSession(normalized);
        updateSessionHeartbeat(normalized);
      } catch (err) {
        recordDiagnostic(
          'storage-error',
          err instanceof Error
            ? `Falha ao carregar dados iniciais: ${err.message}`
            : 'Falha ao carregar dados iniciais.',
          { stack: err instanceof Error ? err.stack : undefined },
        );
      } finally {
        if (mounted) setIsLoaded(true);
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  // Persiste continuamente a sessão (espelho síncrono + IndexedDB com debounce curto e flush em pagehide/visibilitychange)
  useEffect(() => {
    if (!isLoaded) return;
    saveWorkspaceSessionSyncMirror(session);
    updateSessionHeartbeat(session);

    if (sessionSaveTimerRef.current !== null) {
      window.clearTimeout(sessionSaveTimerRef.current);
    }
    sessionSaveTimerRef.current = window.setTimeout(() => {
      sessionSaveTimerRef.current = null;
      void saveWorkspaceSession(sessionRef.current);
    }, 220);

    return () => {
      if (sessionSaveTimerRef.current !== null) {
        window.clearTimeout(sessionSaveTimerRef.current);
        sessionSaveTimerRef.current = null;
      }
    };
  }, [session, isLoaded]);

  useEffect(() => {
    if (!isLoaded) return;
    const flushNow = () => {
      saveWorkspaceSessionSyncMirror(sessionRef.current);
      updateSessionHeartbeat(sessionRef.current);
      void saveWorkspaceSession(sessionRef.current);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        flushNow();
      }
    };
    window.addEventListener('pagehide', flushNow);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flushNow);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [isLoaded]);

  // Sincroniza alterações/remoções de livros vindas de outras abas via BroadcastChannel
  useEffect(() => {
    if (!isLoaded) return;
    let active = true;
    const unsubscribe = getTabSyncChannel().subscribe((msg) => {
      if (msg.type === 'book-updated') {
        void loadBook(msg.contentHash)
          .then((fresh) => {
            if (!active || !fresh) return;
            setBooks((prev) => {
              const exists = prev.some((b) => b.contentHash === fresh.contentHash);
              return exists
                ? prev.map((b) => (b.contentHash === fresh.contentHash ? fresh : b))
                : [fresh, ...prev];
            });
          })
          .catch(() => {
            // Ignora falha transitória de recarga entre abas
          });
      } else if (msg.type === 'book-removed') {
        setBooks((prev) => prev.filter((b) => b.contentHash !== msg.contentHash));
        setSession((prev) => closeTabsForRemovedBook(prev, msg.contentHash));
      }
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [isLoaded]);

  // Aplica design tokens e acompanha o tema do sistema se habilitado
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const resolved = applyThemeTokensToRoot(
        document.documentElement,
        settings,
        media.matches,
      );
      setEffectiveTheme(resolved);
    };
    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [settings]);

  const handleUpdateSettings = useCallback((next: AppSettings) => {
    setSettings(next);
    void saveSettings(next);
  }, []);

  const processImports = useCallback(
    async (
      inputs: ImportInput[],
      openFirstImported = false,
      defaultVariant?: NotebookVariant | null,
    ) => {
      if (inputs.length === 0) return;
      setIsImporting(true);
      setImportNotice(null);
      const itemResults: ImportItemResult[] = [];
      let currentBooks = [...booksRef.current];
      let firstImported: BookRecord | null = null;
      let anyRelinked = false;

      try {
        for (let i = 0; i < inputs.length; i++) {
          const item = inputs[i];
          setImportProgress({
            current: i + 1,
            total: inputs.length,
            fileName: item.file.name,
          });
          try {
            const variant = item.notebookVariant ?? defaultVariant ?? undefined;
            const outcome = await importPdfFile(
              variant ? { ...item, notebookVariant: variant } : item,
              currentBooks,
            );
            if (outcome.alreadyExisted) {
              currentBooks = currentBooks.map((b) =>
                b.contentHash === outcome.book.contentHash ? outcome.book : b,
              );
              if (outcome.relinked) {
                anyRelinked = true;
                getTabSyncChannel().post({
                  type: 'book-updated',
                  contentHash: outcome.book.contentHash,
                });
                itemResults.push({
                  fileName: item.file.name,
                  status: 'relinked',
                  title: outcome.book.title,
                });
              } else {
                itemResults.push({
                  fileName: item.file.name,
                  status: 'duplicate',
                  title: outcome.book.title,
                });
              }
            } else {
              currentBooks = [outcome.book, ...currentBooks];
              getTabSyncChannel().post({
                type: 'book-updated',
                contentHash: outcome.book.contentHash,
              });
              itemResults.push({
                fileName: item.file.name,
                status: 'imported',
                title: outcome.book.title,
              });
            }
            if (!firstImported) {
              firstImported = outcome.book;
            }
            // Persiste incrementalmente na UI para que arquivos já concluídos nunca sejam perdidos
            booksRef.current = currentBooks;
            setBooks(currentBooks);
          } catch (err) {
            itemResults.push({
              fileName: item.file.name,
              status: 'failed',
              error:
                err instanceof Error ? err.message : 'Arquivo inválido ou ilegível.',
            });
          }
        }

        if (anyRelinked) {
          setPdfReloadEpoch((n) => n + 1);
        }

        const summary = formatBatchImportSummary(itemResults);
        if (summary && (summary.hasErrors || summary.duplicateCount > 0 || summary.relinkedCount > 0)) {
          setImportNotice({
            tone: summary.hasErrors ? 'error' : 'info',
            message: summary.message,
            details:
              summary.failedDetails.length > 1 ||
              (summary.failedDetails.length === 1 &&
                summary.importedCount + summary.relinkedCount + summary.duplicateCount > 0)
                ? summary.failedDetails
                : undefined,
          });
        }

        if (openFirstImported && firstImported && inputs.length === 1) {
          setSession((prev) => openBookInStudy(prev, firstImported!));
        }
      } finally {
        setImportProgress(null);
        setIsImporting(false);
      }
    },
    [],
  );

  const handleImportFileList = useCallback(
    (files: FileList | null) => {
      const preferredVariant = pendingImportVariantRef.current;
      pendingImportVariantRef.current = null;
      if (!files || files.length === 0) return;
      const pdfs: ImportInput[] = Array.from(files)
        .filter(
          (f) =>
            f.type === 'application/pdf' ||
            f.name.toLowerCase().endsWith('.pdf'),
        )
        .map((file) => ({
          file,
          fileHandle: null,
          ...(preferredVariant ? { notebookVariant: preferredVariant } : {}),
        }));
      if (pdfs.length === 0) {
        setImportNotice({
          tone: 'error',
          message: 'Selecione apenas arquivos no formato PDF.',
        });
        return;
      }
      void processImports(pdfs, false, preferredVariant);
    },
    [processImports],
  );

  const handleOpenNativePicker = useCallback(
    async (preferredVariant?: NotebookVariant) => {
      pendingImportVariantRef.current = preferredVariant ?? null;
      const handles = await tryOpenFilePickerHandles();
      if (handles === null) {
        const input = document.querySelector<HTMLInputElement>(
          '[data-testid="pdf-file-input"]',
        );
        input?.click();
        return;
      }
      pendingImportVariantRef.current = null;
      if (handles.length > 0) {
        await processImports(handles, false, preferredVariant ?? null);
      }
    },
    [processImports],
  );

  // Suporte global a arrastar e soltar PDFs
  useEffect(() => {
    let dragCounter = 0;
    const onDragEnter = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) {
        e.preventDefault();
        dragCounter++;
        setIsDraggingFile(true);
      }
    };
    const onDragOver = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) {
        e.preventDefault();
      }
    };
    const onDragLeave = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) {
        dragCounter = Math.max(0, dragCounter - 1);
        if (dragCounter === 0) setIsDraggingFile(false);
      }
    };
    const onDrop = async (e: DragEvent) => {
      dragCounter = 0;
      setIsDraggingFile(false);
      if (!e.dataTransfer) return;
      const hasFiles = e.dataTransfer.types.includes('Files');
      if (!hasFiles) return;
      e.preventDefault();
      const inputs = await extractDroppedPdfInputs(e.dataTransfer);
      if (inputs.length > 0) {
        await processImports(inputs);
      }
    };

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [processImports]);

  const handlePatchBook = useCallback(
    async (
      contentHash: string,
      updater: (current: BookRecord) => BookRecord,
    ): Promise<BookRecord | null> => {
      const updated = await patchBook(contentHash, updater);
      if (!updated) return null;
      setBooks((prev) =>
        prev.map((b) => (b.contentHash === contentHash ? updated : b)),
      );
      getTabSyncChannel().post({ type: 'book-updated', contentHash });
      return updated;
    },
    [],
  );

  const handleOpenBook = useCallback(
    (book: BookRecord, initialPage?: number) => {
      const now = Date.now();
      const optimistic: BookRecord = {
        ...book,
        lastReadAt: now,
        openCount: book.openCount + 1,
      };
      setBooks((prev) =>
        prev.map((b) => (b.contentHash === book.contentHash ? optimistic : b)),
      );
      void handlePatchBook(book.contentHash, (curr) => ({
        ...curr,
        lastReadAt: now,
        openCount: curr.openCount + 1,
      }));
      setSession((prev) => openBookInStudy(prev, optimistic, initialPage));
    },
    [handlePatchBook],
  );

  const handleSelectTab = useCallback((tabId: string) => {
    setSession((prev) => selectReaderTab(prev, tabId));
  }, []);

  const handleOpenInReference = useCallback(
    (
      bookHash: string,
      options?: {
        forceNewTab?: boolean;
        pushHistory?: boolean;
        initialReadingState?: Partial<BookReadingState>;
      },
    ) => {
      const targetBook = books.find((b) => b.contentHash === bookHash);
      if (!targetBook) return null;
      let createdTabId: string | null = null;
      setSession((prev) => {
        const res = openBookInReference(prev, targetBook, options);
        createdTabId = res.targetTabId;
        return res.session;
      });
      return createdTabId;
    },
    [books],
  );

  const handleOpenInNewTab = useCallback(
    (
      bookHash: string,
      initialReadingState?: Partial<BookReadingState>,
    ) => {
      const targetBook = books.find((b) => b.contentHash === bookHash);
      if (!targetBook) return;
      setSession((prev) => {
        const existing = prev.tabs.find((t) => t.bookHash === bookHash);
        const tabId = existing
          ? `${bookHash}::ref-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`
          : bookHash;
        const nextTabs = [
          ...prev.tabs,
          { id: tabId, bookHash, addedAt: Date.now() },
        ];
        const nextState: BookReadingState = {
          ...cloneReadingState(targetBook.readingState),
          ...(initialReadingState ?? {}),
          annotationMode: false,
        };
        const nextHistory =
          prev.referenceTabId && prev.referenceTabId !== tabId
            ? [
                ...prev.referenceHistory,
                {
                  tabId: prev.referenceTabId,
                  bookHash:
                    prev.tabs.find((t) => t.id === prev.referenceTabId)
                      ?.bookHash ?? bookHash,
                  readingState: cloneReadingState(
                    prev.tabReadingStates[prev.referenceTabId] ??
                      targetBook.readingState,
                  ),
                  savedAt: Date.now(),
                },
              ].slice(-20)
            : prev.referenceHistory;
        return {
          ...prev,
          view: 'reader',
          tabs: nextTabs,
          referenceTabId: tabId,
          tabReadingStates: {
            ...prev.tabReadingStates,
            [tabId]: nextState,
          },
          referenceHistory: nextHistory,
          updatedAt: Date.now(),
        };
      });
    },
    [books],
  );

  const handleCloseTab = useCallback((tabId: string) => {
    setSession((prev) => closeReaderTab(prev, tabId));
  }, []);

  const handleCloseReferencePane = useCallback(() => {
    setSession((prev) => closeReferencePane(prev));
  }, []);

  const handleSwapRoles = useCallback(() => {
    setSession((prev) => swapStudyAndReferenceRoles(prev));
  }, []);

  const handlePopReferenceHistory = useCallback(() => {
    setSession((prev) => popReferenceHistory(prev, books));
  }, [books]);

  const handleSetSplitRatio = useCallback((ratio: number) => {
    const clamped = clampSplitRatio(ratio);
    setSession((prev) =>
      Math.abs(prev.splitRatio - clamped) < 0.002
        ? prev
        : { ...prev, splitRatio: clamped, updatedAt: Date.now() },
    );
  }, []);

  const handleToggleReferenceAnnotations = useCallback(() => {
    setSession((prev) => ({
      ...prev,
      referenceAnnotationsVisible: !prev.referenceAnnotationsVisible,
      updatedAt: Date.now(),
    }));
  }, []);

  const handleBackToLibrary = useCallback(() => {
    // Somente ação explícita do usuário altera session.view para 'home'
    setSession((prev) => ({
      ...prev,
      view: 'home',
      updatedAt: Date.now(),
    }));
  }, []);

  const handleToggleFavorite = useCallback(
    (book: BookRecord) => {
      const nextFav = !book.isFavorite;
      setBooks((prev) =>
        prev.map((b) =>
          b.contentHash === book.contentHash ? { ...b, isFavorite: nextFav } : b,
        ),
      );
      void handlePatchBook(book.contentHash, (curr) => ({
        ...curr,
        isFavorite: nextFav,
      }));
    },
    [handlePatchBook],
  );

  const handleTogglePin = useCallback(
    (book: BookRecord) => {
      const nextPin = !book.isPinned;
      setBooks((prev) =>
        prev.map((b) =>
          b.contentHash === book.contentHash ? { ...b, isPinned: nextPin } : b,
        ),
      );
      void handlePatchBook(book.contentHash, (curr) => ({
        ...curr,
        isPinned: nextPin,
      }));
    },
    [handlePatchBook],
  );

  const handleSaveBook = useCallback(
    async (updated: BookRecord) => {
      const patched = await patchBook(updated.contentHash, (curr) => ({
        ...curr,
        title: updated.title,
        author: updated.author,
        collectionIds: updated.collectionIds,
        coverDataUrl: updated.coverDataUrl,
        coverPage: updated.coverPage,
        notebookVariant: updated.notebookVariant,
        pageNumberRules: updated.pageNumberRules,
        isFavorite: updated.isFavorite,
        isPinned: updated.isPinned,
      }));
      if (!patched) return;
      setBooks((prev) =>
        prev.map((b) => (b.contentHash === patched.contentHash ? patched : b)),
      );
      getTabSyncChannel().post({
        type: 'book-updated',
        contentHash: patched.contentHash,
      });
    },
    [],
  );

  const handleBookRelinked = useCallback((updated: BookRecord) => {
    setBooks((prev) =>
      prev.map((b) => (b.contentHash === updated.contentHash ? updated : b)),
    );
    setPdfReloadEpoch((n) => n + 1);
    getTabSyncChannel().post({
      type: 'book-updated',
      contentHash: updated.contentHash,
    });
  }, []);

  const handleRemoveBook = useCallback(async (contentHash: string) => {
    const pendingTimer = bookSyncTimersRef.current.get(contentHash);
    if (pendingTimer !== undefined) {
      window.clearTimeout(pendingTimer);
      bookSyncTimersRef.current.delete(contentHash);
    }
    await removeBookFromLibrary(contentHash);
    setBooks((prev) => prev.filter((b) => b.contentHash !== contentHash));
    setSession((prev) => closeTabsForRemovedBook(prev, contentHash));
    getTabSyncChannel().post({ type: 'book-removed', contentHash });
  }, []);

  const handleCreateCollection = useCallback(
    async (
      name: string,
      options?: Partial<
        Pick<CollectionRecord, 'kind' | 'palette' | 'texture' | 'labelCode'>
      >,
    ) => {
      const trimmed = name.trim();
      const duplicate = findDuplicateCollection(collectionsRef.current, trimmed);
      if (duplicate) {
        return duplicate;
      }
      const slug = trimmed
        .toLocaleLowerCase('pt-BR')
        .replace(/[^a-z0-9]+/gi, '-');
      const col: CollectionRecord = {
        id: `${slug || 'col'}-${Date.now().toString(36)}`,
        name: trimmed,
        createdAt: Date.now(),
        kind: options?.kind ?? 'pasta',
        palette: options?.palette ?? 'kraft',
        texture: options?.texture ?? 'papel',
        labelCode: options?.labelCode?.trim() || undefined,
      };
      await saveCollection(col);
      setCollections((prev) => {
        if (prev.some((c) => c.id === col.id)) return prev;
        return [...prev, col].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
      });
      return col;
    },
    [],
  );

  const handleUpdateCollection = useCallback(
    async (
      collectionId: string,
      patch: Partial<
        Pick<CollectionRecord, 'name' | 'kind' | 'palette' | 'texture' | 'labelCode'>
      >,
    ) => {
      if (patch.name !== undefined) {
        const duplicate = findDuplicateCollection(
          collectionsRef.current,
          patch.name,
          collectionId,
        );
        if (duplicate) {
          return null;
        }
      }
      const updated = await updateCollection(collectionId, patch);
      if (!updated) return null;
      setCollections((prev) =>
        prev
          .map((c) => (c.id === collectionId ? updated : c))
          .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')),
      );
      const currSettings = settingsRef.current;
      if (
        patch.name &&
        currSettings.homeSections.some((s) => s.collectionId === collectionId)
      ) {
        handleUpdateSettings({
          ...currSettings,
          homeSections: currSettings.homeSections.map((s) =>
            s.collectionId === collectionId ? { ...s, title: updated.name } : s,
          ),
        });
      }
      return updated;
    },
    [handleUpdateSettings],
  );

  const handleRenameCollection = useCallback(
    async (collectionId: string, newName: string) => {
      const duplicate = findDuplicateCollection(
        collectionsRef.current,
        newName,
        collectionId,
      );
      if (duplicate) return;
      const updated = await renameCollection(collectionId, newName);
      if (!updated) return;
      setCollections((prev) =>
        prev
          .map((c) => (c.id === collectionId ? updated : c))
          .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')),
      );
      const currSettings = settingsRef.current;
      if (currSettings.homeSections.some((s) => s.collectionId === collectionId)) {
        handleUpdateSettings({
          ...currSettings,
          homeSections: currSettings.homeSections.map((s) =>
            s.collectionId === collectionId ? { ...s, title: updated.name } : s,
          ),
        });
      }
    },
    [handleUpdateSettings],
  );

  const handleDeleteCollection = useCallback(
    async (collectionId: string) => {
      await deleteCollection(collectionId);
      setCollections((prev) => prev.filter((c) => c.id !== collectionId));
      setBooks((prev) =>
        prev.map((b) => ({
          ...b,
          collectionIds: b.collectionIds.filter((id) => id !== collectionId),
        })),
      );
      const currSettings = settingsRef.current;
      const hasSection = currSettings.homeSections.some(
        (s) => s.collectionId === collectionId,
      );
      const hasCustomOrder = Boolean(
        currSettings.collectionBookOrders?.[collectionId],
      );
      if (hasSection || hasCustomOrder) {
        const nextOrders = { ...(currSettings.collectionBookOrders ?? {}) };
        delete nextOrders[collectionId];
        handleUpdateSettings({
          ...currSettings,
          homeSections: hasSection
            ? currSettings.homeSections.filter(
                (s) => s.collectionId !== collectionId,
              )
            : currSettings.homeSections,
          collectionBookOrders: nextOrders,
        });
      }
    },
    [handleUpdateSettings],
  );

  const handleUpdateTabReadingState = useCallback(
    (tabId: string, readingState: BookReadingState) => {
      let targetBookHash: string | null = null;
      setSession((prev) => {
        const tab = prev.tabs.find((t) => t.id === tabId);
        if (!tab) return prev;
        targetBookHash = tab.bookHash;
        return {
          ...prev,
          tabReadingStates: {
            ...prev.tabReadingStates,
            [tabId]: readingState,
          },
          updatedAt: Date.now(),
        };
      });

      if (!targetBookHash) return;
      const hash = targetBookHash;
      // Sincroniza readingState no livro com throttle para evitar gravações repetidas durante rolagem contínua
      const prevTimer = bookSyncTimersRef.current.get(hash);
      if (prevTimer !== undefined) {
        window.clearTimeout(prevTimer);
      }
      const timer = window.setTimeout(() => {
        bookSyncTimersRef.current.delete(hash);
        const now = Date.now();
        setBooks((prev) =>
          prev.map((b) =>
            b.contentHash === hash
              ? { ...b, readingState, lastReadAt: now }
              : b,
          ),
        );
        void handlePatchBook(hash, (curr) => ({
          ...curr,
          readingState,
          lastReadAt: now,
        }));
      }, 450);
      bookSyncTimersRef.current.set(hash, timer);
    },
    [handlePatchBook],
  );

  const handleCopyRecoveryReport = useCallback(async () => {
    const report = formatDiagnosticReport({
      session: sessionRef.current,
      extraNote: recoveryNotice ?? undefined,
    });
    try {
      await navigator.clipboard.writeText(report);
      setCopiedRecoveryReport(true);
      window.setTimeout(() => setCopiedRecoveryReport(false), 2500);
    } catch {
      // Fallback silencioso
    }
  }, [recoveryNotice]);

  const handleReloadAfterRestore = useCallback(async () => {
    const [reloadedBooks, reloadedCols, reloadedSettings] = await Promise.all([
      loadAllBooks(),
      loadCollections(),
      loadSettings(),
    ]);
    setBooks(reloadedBooks);
    setCollections(reloadedCols);
    setSettings(reloadedSettings);
    setSession((prev) => normalizeWorkspaceSession(prev, reloadedBooks));
    setRestoreEpoch((n) => n + 1);
    await searchIndexer.refreshBookStats(reloadedBooks);
    searchIndexer.enqueueBooks(reloadedBooks, null);
  }, []);

  const booksByHash = useMemo(() => {
    const map: Record<string, BookRecord> = {};
    for (const b of books) map[b.contentHash] = b;
    return map;
  }, [books]);

  const studyTab = useMemo(
    () => session.tabs.find((t) => t.id === session.studyTabId) ?? null,
    [session.tabs, session.studyTabId],
  );
  const studyBook = useMemo(
    () =>
      studyTab
        ? books.find((b) => b.contentHash === studyTab.bookHash) ?? null
        : null,
    [books, studyTab],
  );

  const bookHashesKey = useMemo(
    () => books.map((b) => b.contentHash).join(','),
    [books],
  );

  useEffect(() => {
    if (!isLoaded || books.length === 0) return;
    let cancelled = false;
    void searchIndexer.refreshBookStats(books).then(() => {
      if (!cancelled) {
        searchIndexer.enqueueBooks(books, studyBook?.contentHash ?? null);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isLoaded, bookHashesKey, studyBook?.contentHash]);

  const showReader = session.view === 'reader' && Boolean(studyBook && studyTab);

  if (!isLoaded) {
    return (
      <div
        className="flex min-h-screen items-center justify-center text-sm"
        style={{ backgroundColor: 'var(--kt-bg)', color: 'var(--kt-text-muted)' }}
      >
        Iniciando Ktava...
      </div>
    );
  }

  return (
    <>
      {showReader && studyBook && studyTab ? (
        <ErrorBoundary
          scope="reader"
          session={session}
          onRecoverSession={() => {
            setSession((prev) =>
              normalizeWorkspaceSession(
                { ...prev, view: 'reader' },
                books,
              ),
            );
          }}
          onBackToLibrary={handleBackToLibrary}
        >
          <ReaderView
            key={restoreEpoch}
            books={books}
            session={session}
            settings={settings}
            effectiveTheme={effectiveTheme}
            onSelectTab={handleSelectTab}
            onOpenInReference={handleOpenInReference}
            onOpenInNewTab={handleOpenInNewTab}
            onCloseTab={handleCloseTab}
            onCloseReferencePane={handleCloseReferencePane}
            onSwapRoles={handleSwapRoles}
            onPopReferenceHistory={handlePopReferenceHistory}
            onSetSplitRatio={handleSetSplitRatio}
            onToggleReferenceAnnotations={handleToggleReferenceAnnotations}
            onBackToLibrary={handleBackToLibrary}
            onUpdateTabReadingState={handleUpdateTabReadingState}
            onUpdateSettings={handleUpdateSettings}
            onUpdateBook={handleSaveBook}
            onPatchBook={handlePatchBook}
            onOpenSettings={() => setIsSettingsOpen(true)}
            onOpenPenTest={() => setIsPenTestOpen(true)}
            onReimportRequest={() => void handleOpenNativePicker()}
            pdfReloadEpoch={pdfReloadEpoch}
            onManageBook={(b) => setEditingBook(b)}
            onRegisterFlushHandler={(fn) => {
              activeReaderFlushRef.current = fn;
            }}
          />
        </ErrorBoundary>
      ) : (
        <LibraryHome
          books={books}
          collections={collections}
          settings={settings}
          isImporting={isImporting}
          importProgress={importProgress}
          importError={importNotice?.tone === 'error' ? importNotice.message : null}
          importNotice={importNotice}
          onDismissImportNotice={() => setImportNotice(null)}
          isInstallable={isInstallable}
          onInstallApp={install}
          onImportFiles={handleImportFileList}
          onOpenNativePicker={handleOpenNativePicker}
          onOpenBook={handleOpenBook}
          onToggleFavorite={handleToggleFavorite}
          onTogglePin={handleTogglePin}
          onManageBook={setEditingBook}
          onOpenSettings={() => setIsSettingsOpen(true)}
          onOpenBackupModal={(tab) => setBackupModalTab(tab)}
          onUpdateSettings={handleUpdateSettings}
          onCreateCollection={handleCreateCollection}
          onUpdateCollection={handleUpdateCollection}
          onRenameCollection={handleRenameCollection}
          onDeleteCollection={handleDeleteCollection}
          onSaveBook={handleSaveBook}
          onRemoveBook={handleRemoveBook}
        />
      )}

      {/* Aviso discreto de sessão restaurada após recarregamento inesperado */}
      {recoveryNotice && (
        <div
          className="kt-toast-in fixed bottom-4 right-4 z-50 flex max-w-md items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs shadow-lg"
          style={{
            backgroundColor: 'var(--kt-surface)',
            borderColor: 'var(--kt-accent)',
            color: 'var(--kt-text)',
          }}
          role="status"
          data-testid="unexpected-reload-banner"
        >
          <AlertTriangle size={15} strokeWidth={1.75} style={{ color: '#f59e0b' }} />
          <span className="flex-1">{recoveryNotice}</span>
          <button
            type="button"
            onClick={() => void handleCopyRecoveryReport()}
            className="flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium hover:opacity-85"
            style={{
              borderColor: 'var(--kt-border)',
              backgroundColor: 'var(--kt-surface-elevated)',
              color: 'var(--kt-text)',
            }}
          >
            {copiedRecoveryReport ? <Check size={12} /> : <Copy size={12} />}
            <span>{copiedRecoveryReport ? 'Copiado' : 'Copiar relatório'}</span>
          </button>
          <button
            type="button"
            onClick={() => setRecoveryNotice(null)}
            aria-label="Dispensar aviso"
            className="flex h-6 w-6 items-center justify-center rounded-md hover:opacity-75"
            style={{ color: 'var(--kt-text-muted)' }}
          >
            <X size={13} />
          </button>
        </div>
      )}

      {/* Overlay de arrastar e soltar PDF */}
      {isDraggingFile && (
        <div
          className="kt-backdrop pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6 backdrop-blur-xs"
          role="status"
          aria-live="polite"
        >
          <div
            className="kt-modal-panel rounded-2xl border-2 border-dashed px-10 py-8 text-center"
            style={{
              backgroundColor: 'var(--kt-surface)',
              borderColor: 'var(--kt-accent)',
              color: 'var(--kt-text)',
            }}
          >
            <p className="font-display text-lg font-semibold">
              Solte o arquivo PDF para importar
            </p>
            <p className="mt-1 text-xs" style={{ color: 'var(--kt-text-muted)' }}>
              Ele será salvo localmente sem alterar o original.
            </p>
          </div>
        </div>
      )}

      {/* Indicador discreto de modo offline */}
      {!isOnline && (
        <div
          className="kt-toast-in fixed bottom-4 left-4 z-40 flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs shadow-md"
          style={{
            backgroundColor: 'var(--kt-surface)',
            borderColor: 'var(--kt-border)',
            color: 'var(--kt-text-muted)',
          }}
        >
          <WifiOff size={13} strokeWidth={1.75} />
          <span>Modo offline ativo</span>
        </div>
      )}

      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        settings={settings}
        books={books}
        session={session}
        onUpdateSettings={handleUpdateSettings}
        onOpenPenTest={() => {
          setIsSettingsOpen(false);
          setIsPenTestOpen(true);
        }}
        onOpenBackupModal={(tab) => setBackupModalTab(tab)}
      />

      <BackupRestoreModal
        isOpen={backupModalTab !== null}
        initialTab={backupModalTab ?? 'backup'}
        books={books}
        collections={collections}
        settings={settings}
        onBeforeAction={async () => {
          await activeReaderFlushRef.current?.();
        }}
        onClose={() => setBackupModalTab(null)}
        onBackupCompleted={async (info) => {
          const fresh = await loadSettings();
          handleUpdateSettings({
            ...fresh,
            ...(info.shouldUpdateLastBackupAt
              ? { lastBackupAt: info.timestamp }
              : {}),
            ...(info.shouldUpdateLastPartialBackupAt
              ? { lastPartialBackupAt: info.timestamp }
              : {}),
            lastBackupSaveMethod: info.saveMethod,
            ...(info.shouldClearReminderDismissal
              ? { backupReminderDismissedAt: null }
              : {}),
          });
        }}
        onRestoreApplied={handleReloadAfterRestore}
      />

      <PenTestModal
        isOpen={isPenTestOpen}
        onClose={() => setIsPenTestOpen(false)}
        penSettings={settings.penAndMargin}
      />

      {editingBook && (
        <BookSettingsModal
          key={editingBook.contentHash}
          book={booksByHash[editingBook.contentHash] ?? editingBook}
          collections={collections}
          onClose={() => setEditingBook(null)}
          onSaveBook={handleSaveBook}
          onPatchBook={handlePatchBook}
          onBookRelinked={handleBookRelinked}
          onCreateCollection={handleCreateCollection}
          onRemoveBook={handleRemoveBook}
          onExportBook={(b) => setExportingBook(b)}
        />
      )}

      {exportingBook && (
        <ExportPdfModal
          isOpen={Boolean(exportingBook)}
          book={exportingBook}
          booksByHash={booksByHash}
          currentPage={exportingBook.readingState.currentPage}
          appearance={
            exportingBook.readingState.pageAppearanceOverride ??
            settings.pageAppearance
          }
          effectiveTheme={effectiveTheme}
          settings={settings}
          onClose={() => setExportingBook(null)}
        />
      )}
    </>
  );
}
