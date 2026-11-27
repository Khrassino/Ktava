import React, { useCallback, useEffect, useState } from 'react';
import { WifiOff } from 'lucide-react';
import { BookSettingsModal } from './components/BookSettingsModal';
import { LibraryHome } from './components/LibraryHome';
import { PenTestModal } from './components/PenTestModal';
import { ReaderView } from './components/ReaderView';
import { SettingsModal } from './components/SettingsModal';
import { createDefaultAppSettings } from './core/homeSections';
import { applyThemeTokensToRoot } from './core/themes';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { usePWAInstall } from './hooks/usePWAInstall';
import {
  deleteCollection,
  loadAllBooks,
  loadCollections,
  loadSettings,
  removeBookFromLibrary,
  saveBook,
  saveCollection,
  saveSettings,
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
} from './types/ktava';

export default function App() {
  const [books, setBooks] = useState<BookRecord[]>([]);
  const [collections, setCollections] = useState<CollectionRecord[]>([]);
  const [settings, setSettings] = useState<AppSettings>(() =>
    createDefaultAppSettings(),
  );
  const [isLoaded, setIsLoaded] = useState(false);

  const [openTabHashes, setOpenTabHashes] = useState<string[]>([]);
  const [activeTabHash, setActiveTabHash] = useState<string | null>(null);

  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isPenTestOpen, setIsPenTestOpen] = useState(false);
  const [editingBook, setEditingBook] = useState<BookRecord | null>(null);
  const [effectiveTheme, setEffectiveTheme] = useState<AppTheme>('escuro');
  const [isImporting, setIsImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  const { isInstallable, install } = usePWAInstall();
  const isOnline = useOnlineStatus();

  // Carrega biblioteca, coleções e configurações do IndexedDB
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const [loadedBooks, loadedCols, loadedSettings] = await Promise.all([
          loadAllBooks(),
          loadCollections(),
          loadSettings(),
        ]);
        if (!mounted) return;
        setBooks(loadedBooks);
        setCollections(loadedCols);
        setSettings(loadedSettings);
      } finally {
        if (mounted) setIsLoaded(true);
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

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
    async (inputs: ImportInput[], openFirstImported = false) => {
      if (inputs.length === 0) return;
      setIsImporting(true);
      setImportError(null);
      try {
        let currentBooks = [...books];
        let firstImported: BookRecord | null = null;
        for (const item of inputs) {
          const outcome = await importPdfFile(item, currentBooks);
          if (outcome.alreadyExisted) {
            currentBooks = currentBooks.map((b) =>
              b.contentHash === outcome.book.contentHash ? outcome.book : b,
            );
          } else {
            currentBooks = [outcome.book, ...currentBooks];
          }
          if (!firstImported) {
            firstImported = outcome.book;
          }
        }
        setBooks(currentBooks);
        if (openFirstImported && firstImported && inputs.length === 1) {
          // Abre automaticamente se veio de um reimport no leitor
          setOpenTabHashes((prev) =>
            prev.includes(firstImported!.contentHash)
              ? prev
              : [...prev, firstImported!.contentHash],
          );
          setActiveTabHash(firstImported.contentHash);
        }
      } catch (err) {
        setImportError(
          err instanceof Error
            ? `Falha ao importar PDF: ${err.message}`
            : 'Falha ao importar o arquivo PDF.',
        );
      } finally {
        setIsImporting(false);
      }
    },
    [books],
  );

  const handleImportFileList = useCallback(
    (files: FileList | null) => {
      if (!files || files.length === 0) return;
      const pdfs: ImportInput[] = Array.from(files)
        .filter(
          (f) =>
            f.type === 'application/pdf' ||
            f.name.toLowerCase().endsWith('.pdf'),
        )
        .map((file) => ({ file, fileHandle: null }));
      if (pdfs.length === 0) {
        setImportError('Selecione apenas arquivos no formato PDF.');
        return;
      }
      void processImports(pdfs);
    },
    [processImports],
  );

  const handleOpenNativePicker = useCallback(async () => {
    const handles = await tryOpenFilePickerHandles();
    if (handles === null) {
      const input = document.querySelector<HTMLInputElement>(
        '[data-testid="pdf-file-input"]',
      );
      input?.click();
      return;
    }
    if (handles.length > 0) {
      await processImports(handles);
    }
  }, [processImports]);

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
      e.preventDefault();
      dragCounter = 0;
      setIsDraggingFile(false);
      if (!e.dataTransfer) return;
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

  const handleOpenBook = useCallback((book: BookRecord) => {
    const updated: BookRecord = {
      ...book,
      lastReadAt: Date.now(),
      openCount: book.openCount + 1,
    };
    setBooks((prev) =>
      prev.map((b) => (b.contentHash === book.contentHash ? updated : b)),
    );
    void saveBook(updated);

    setOpenTabHashes((prev) =>
      prev.includes(book.contentHash) ? prev : [...prev, book.contentHash],
    );
    setActiveTabHash(book.contentHash);
  }, []);

  const handleCloseTab = useCallback(
    (contentHash: string) => {
      setOpenTabHashes((prev) => {
        const next = prev.filter((h) => h !== contentHash);
        if (activeTabHash === contentHash) {
          setActiveTabHash(next.length > 0 ? next[next.length - 1] : null);
        }
        return next;
      });
    },
    [activeTabHash],
  );

  const handleToggleFavorite = useCallback((book: BookRecord) => {
    const updated = { ...book, isFavorite: !book.isFavorite };
    setBooks((prev) =>
      prev.map((b) => (b.contentHash === book.contentHash ? updated : b)),
    );
    void saveBook(updated);
  }, []);

  const handleTogglePin = useCallback((book: BookRecord) => {
    const updated = { ...book, isPinned: !book.isPinned };
    setBooks((prev) =>
      prev.map((b) => (b.contentHash === book.contentHash ? updated : b)),
    );
    void saveBook(updated);
  }, []);

  const handleSaveBook = useCallback(async (updated: BookRecord) => {
    setBooks((prev) =>
      prev.map((b) => (b.contentHash === updated.contentHash ? updated : b)),
    );
    await saveBook(updated);
  }, []);

  const handleRemoveBook = useCallback(
    async (contentHash: string) => {
      await removeBookFromLibrary(contentHash);
      setBooks((prev) => prev.filter((b) => b.contentHash !== contentHash));
      handleCloseTab(contentHash);
    },
    [handleCloseTab],
  );

  const handleCreateCollection = useCallback(async (name: string) => {
    const slug = name
      .trim()
      .toLocaleLowerCase('pt-BR')
      .replace(/[^a-z0-9]+/gi, '-');
    const col: CollectionRecord = {
      id: `${slug || 'col'}-${Date.now().toString(36)}`,
      name: name.trim(),
      createdAt: Date.now(),
    };
    await saveCollection(col);
    setCollections((prev) =>
      [...prev, col].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')),
    );
    return col;
  }, []);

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
      if (settings.homeSections.some((s) => s.collectionId === collectionId)) {
        handleUpdateSettings({
          ...settings,
          homeSections: settings.homeSections.filter(
            (s) => s.collectionId !== collectionId,
          ),
        });
      }
    },
    [settings, handleUpdateSettings],
  );

  const handleUpdateBookReadingState = useCallback(
    (contentHash: string, readingState: BookReadingState) => {
      setBooks((prev) =>
        prev.map((b) => {
          if (b.contentHash !== contentHash) return b;
          const updated = { ...b, readingState, lastReadAt: Date.now() };
          void saveBook(updated);
          return updated;
        }),
      );
    },
    [],
  );

  const openTabs = openTabHashes
    .map((hash) => books.find((b) => b.contentHash === hash))
    .filter((b): b is BookRecord => Boolean(b));

  const activeBook = activeTabHash
    ? books.find((b) => b.contentHash === activeTabHash) ?? null
    : null;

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
      {activeBook ? (
        <ReaderView
          openTabs={openTabs}
          activeBook={activeBook}
          settings={settings}
          effectiveTheme={effectiveTheme}
          onSelectTab={setActiveTabHash}
          onCloseTab={handleCloseTab}
          onBackToLibrary={() => setActiveTabHash(null)}
          onUpdateBookReadingState={handleUpdateBookReadingState}
          onUpdateSettings={handleUpdateSettings}
          onOpenSettings={() => setIsSettingsOpen(true)}
          onOpenPenTest={() => setIsPenTestOpen(true)}
          onReimportRequest={handleOpenNativePicker}
        />
      ) : (
        <LibraryHome
          books={books}
          collections={collections}
          settings={settings}
          isImporting={isImporting}
          importError={importError}
          isInstallable={isInstallable}
          onInstallApp={install}
          onImportFiles={handleImportFileList}
          onOpenNativePicker={handleOpenNativePicker}
          onOpenBook={handleOpenBook}
          onToggleFavorite={handleToggleFavorite}
          onTogglePin={handleTogglePin}
          onManageBook={setEditingBook}
          onOpenSettings={() => setIsSettingsOpen(true)}
          onUpdateSettings={handleUpdateSettings}
          onCreateCollection={handleCreateCollection}
          onDeleteCollection={handleDeleteCollection}
        />
      )}

      {/* Overlay de arrastar e soltar PDF */}
      {isDraggingFile && (
        <div
          className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6 backdrop-blur-xs"
          role="status"
          aria-live="polite"
        >
          <div
            className="rounded-2xl border-2 border-dashed px-10 py-8 text-center"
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
          className="fixed bottom-4 left-4 z-40 flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs shadow-md"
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
        onUpdateSettings={handleUpdateSettings}
        onOpenPenTest={() => {
          setIsSettingsOpen(false);
          setIsPenTestOpen(true);
        }}
      />

      <PenTestModal
        isOpen={isPenTestOpen}
        onClose={() => setIsPenTestOpen(false)}
        penSettings={settings.penAndMargin}
      />

      {editingBook && (
        <BookSettingsModal
          book={editingBook}
          collections={collections}
          onClose={() => setEditingBook(null)}
          onSaveBook={handleSaveBook}
          onCreateCollection={handleCreateCollection}
          onRemoveBook={handleRemoveBook}
        />
      )}
    </>
  );
}
