import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Archive,
  ArrowDown,
  ArrowRightLeft,
  ArrowUp,
  BookOpen,
  Check,
  Clock,
  Download,
  Eye,
  EyeOff,
  Folder,
  FolderPlus,
  GripVertical,
  Menu,
  Pause,
  Pencil,
  PenLine,
  Play,
  Plus,
  RotateCcw,
  Search,
  Settings,
  Sliders,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { evaluateBackupReminder } from '../core/backup';
import {
  createCollectionSection,
  createDefaultHomeSections,
  getBooksForSection,
  isSectionVisibleInMode,
  reorderSections,
} from '../core/homeSections';
import { buildBookAnnotationSummaries } from '../core/notebookStyle';
import { formatCompactPageBadge } from '../core/pageNumbering';
import { normalizeForSearch } from '../core/textNormalization';
import { useSearchIndexerSnapshot } from '../hooks/useSearchIndexerSnapshot';
import { searchIndexer } from '../pdf/searchIndexer';
import {
  loadAllLinks,
  loadAllPageAnnotations,
  searchLibraryIndex,
  type LibraryTextSearchHit,
} from '../storage/db';
import type {
  AppSettings,
  BookAnnotationSummary,
  BookRecord,
  CollectionRecord,
  HomeSectionConfig,
  SectionLayout,
  SectionSortBy,
} from '../types/ktava';
import { BookCard } from './BookCard';
import { BookContextMenu } from './BookContextMenu';
import { BookInspectModal } from './BookInspectModal';
import { InteractiveDotGrid } from './InteractiveDotGrid';

type HomeNavView = 'biblioteca' | 'recentes' | 'favoritos' | 'anotacoes';

interface LibraryHomeProps {
  books: BookRecord[];
  collections: CollectionRecord[];
  settings: AppSettings;
  isImporting: boolean;
  importError: string | null;
  isInstallable: boolean;
  onInstallApp: () => void;
  onImportFiles: (files: FileList | null) => void;
  onOpenNativePicker: () => void;
  onOpenBook: (book: BookRecord, initialPage?: number) => void;
  onToggleFavorite: (book: BookRecord) => void;
  onTogglePin: (book: BookRecord) => void;
  onManageBook: (book: BookRecord) => void;
  onOpenSettings: () => void;
  onOpenBackupModal: (tab: 'backup' | 'restore') => void;
  onUpdateSettings: (next: AppSettings) => void;
  onCreateCollection: (name: string) => Promise<CollectionRecord>;
  onRenameCollection: (collectionId: string, newName: string) => Promise<void>;
  onDeleteCollection: (collectionId: string) => Promise<void>;
  onSaveBook: (updated: BookRecord) => Promise<void>;
}

function areSectionsCustomized(sections: HomeSectionConfig[]): boolean {
  const defaults = createDefaultHomeSections();
  if (sections.length !== defaults.length) return true;
  for (let i = 0; i < sections.length; i++) {
    const a = sections[i];
    const b = defaults[i];
    if (
      a.id !== b.id ||
      a.kind !== b.kind ||
      a.visible !== b.visible ||
      a.layout !== b.layout ||
      a.limit !== b.limit ||
      a.sortBy !== b.sortBy
    ) {
      return true;
    }
  }
  return false;
}

const KtavaBrandMark: React.FC = () => (
  <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
    <span
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg font-display text-base font-bold shadow-sm"
      style={{
        backgroundColor: 'var(--kt-accent)',
        color: 'var(--kt-accent-contrast)',
      }}
      aria-hidden="true"
    >
      K
    </span>
    <span className="font-display text-xl font-bold tracking-tight">Ktava</span>
  </div>
);

export const LibraryHome: React.FC<LibraryHomeProps> = ({
  books,
  collections,
  settings,
  isImporting,
  importError,
  isInstallable,
  onInstallApp,
  onImportFiles,
  onOpenNativePicker,
  onOpenBook,
  onToggleFavorite,
  onTogglePin,
  onManageBook,
  onOpenSettings,
  onOpenBackupModal,
  onUpdateSettings,
  onCreateCollection,
  onRenameCollection,
  onDeleteCollection,
  onSaveBook,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [isEditMode, setIsEditMode] = useState(false);
  const [homeNavView, setHomeNavView] = useState<HomeNavView>('biblioteca');
  const [selectedCollectionFilter, setSelectedCollectionFilter] = useState<string | null>(
    null,
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [newSectionColName, setNewSectionColName] = useState('');
  const [quickCollectionName, setQuickCollectionName] = useState('');
  const [showQuickCollectionForm, setShowQuickCollectionForm] = useState(false);
  const [showSidebarCollectionForm, setShowSidebarCollectionForm] = useState(false);
  const [sidebarCollectionName, setSidebarCollectionName] = useState('');
  const [renamingCollectionId, setRenamingCollectionId] = useState<string | null>(
    null,
  );
  const [renamingCollectionName, setRenamingCollectionName] = useState('');
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const [libraryHits, setLibraryHits] = useState<LibraryTextSearchHit[]>([]);
  const [isSearchingLibrary, setIsSearchingLibrary] = useState(false);
  const [indexedBooksCount, setIndexedBooksCount] = useState(0);
  const [annotatedBookHashes, setAnnotatedBookHashes] = useState<Set<string>>(
    () => new Set(),
  );
  const [annotationSummaries, setAnnotationSummaries] = useState<
    Map<string, BookAnnotationSummary>
  >(() => new Map());
  const [contextMenuState, setContextMenuState] = useState<{
    book: BookRecord;
    x: number;
    y: number;
  } | null>(null);
  const [inspectedBook, setInspectedBook] = useState<BookRecord | null>(null);
  const [backupActivityCounts, setBackupActivityCounts] = useState<{
    annotatedPagesCount: number;
    linksCount: number;
  }>({ annotatedPagesCount: 0, linksCount: 0 });
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([loadAllPageAnnotations(), loadAllLinks()]).then(
      ([anns, links]) => {
        if (cancelled) return;
        const summaries = buildBookAnnotationSummaries(anns, links);
        const hashSet = new Set<string>(summaries.keys());
        let nonEmptyPages = 0;
        for (const a of anns) {
          if (a.strokes.length > 0 || a.blocks.length > 0 || a.pdfAnchors.length > 0) {
            nonEmptyPages++;
          }
        }
        setAnnotationSummaries(summaries);
        setAnnotatedBookHashes(hashSet);
        setBackupActivityCounts({
          annotatedPagesCount: nonEmptyPages,
          linksCount: links.length,
        });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [books.length, settings.lastBackupAt, inspectedBook?.contentHash]);

  // Mantém os dados do livro inspecionado sincronizados ao favoritar/editar
  const liveInspectedBook = useMemo(() => {
    if (!inspectedBook) return null;
    return books.find((b) => b.contentHash === inspectedBook.contentHash) ?? inspectedBook;
  }, [books, inspectedBook]);

  const backupReminder = useMemo(
    () =>
      evaluateBackupReminder({
        booksCount: books.length,
        annotatedPagesCount: backupActivityCounts.annotatedPagesCount,
        linksCount: backupActivityCounts.linksCount,
        lastBackupAt: settings.lastBackupAt,
        dismissedAt: settings.backupReminderDismissedAt,
      }),
    [
      books.length,
      backupActivityCounts.annotatedPagesCount,
      backupActivityCounts.linksCount,
      settings.lastBackupAt,
      settings.backupReminderDismissedAt,
    ],
  );

  const indexerSnapshot = useSearchIndexerSnapshot();
  const normalizedQuery = useMemo(
    () => normalizeForSearch(searchQuery),
    [searchQuery],
  );

  const booksByHash = useMemo(() => {
    const map = new Map<string, BookRecord>();
    for (const b of books) map.set(b.contentHash, b);
    return map;
  }, [books]);

  const titleSearchResults = useMemo(() => {
    if (!normalizedQuery) return [];
    return books.filter(
      (b) =>
        normalizeForSearch(b.title).includes(normalizedQuery) ||
        normalizeForSearch(b.fileName).includes(normalizedQuery),
    );
  }, [books, normalizedQuery]);

  // Busca global no conteúdo indexado de toda a biblioteca
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!normalizedQuery || !trimmed) {
      setLibraryHits([]);
      setIsSearchingLibrary(false);
      return;
    }

    let cancelled = false;
    setIsSearchingLibrary(true);
    const timer = window.setTimeout(() => {
      const allowedHashes = new Set(books.map((b) => b.contentHash));
      void searchLibraryIndex(trimmed, allowedHashes, 140)
        .then((res) => {
          if (cancelled) return;
          setLibraryHits(res.hits);
          setIndexedBooksCount(res.indexedBooksCount);
        })
        .catch(() => {
          if (!cancelled) {
            setLibraryHits([]);
          }
        })
        .finally(() => {
          if (!cancelled) {
            setIsSearchingLibrary(false);
          }
        });
    }, 120);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [searchQuery, normalizedQuery, books, indexerSnapshot.byBook]);

  const totalLibraryScannedPages = useMemo(
    () =>
      Object.values(indexerSnapshot.byBook).reduce(
        (sum, b) => sum + (b.scannedPages ?? 0),
        0,
      ),
    [indexerSnapshot.byBook],
  );

  const libraryProgressSummary = useMemo(() => {
    const vals = Object.values(indexerSnapshot.byBook);
    const total = vals.reduce((s, b) => s + b.totalPages, 0);
    const indexed = vals.reduce((s, b) => s + b.indexedPages, 0);
    return { total, indexed, allDone: total > 0 && indexed >= total };
  }, [indexerSnapshot.byBook]);

  const activeCollection = useMemo(
    () => collections.find((c) => c.id === selectedCollectionFilter) ?? null,
    [collections, selectedCollectionFilter],
  );

  useEffect(() => {
    if (selectedCollectionFilter && !activeCollection) {
      setSelectedCollectionFilter(null);
    }
  }, [selectedCollectionFilter, activeCollection]);

  const sortedAllBooks = useMemo(() => {
    return [...books].sort((a, b) => {
      if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
      const aTime = a.lastReadAt ?? a.addedAt;
      const bTime = b.lastReadAt ?? b.addedAt;
      return bTime - aTime;
    });
  }, [books]);

  const favoriteBooks = useMemo(
    () => sortedAllBooks.filter((b) => b.isFavorite),
    [sortedAllBooks],
  );

  const recentBooks = useMemo(() => {
    const opened = books.filter((b) => b.lastReadAt !== null);
    const pool = opened.length > 0 ? opened : books;
    return [...pool].sort(
      (a, b) => (b.lastReadAt ?? b.addedAt) - (a.lastReadAt ?? a.addedAt),
    );
  }, [books]);

  const annotatedBooks = useMemo(
    () => sortedAllBooks.filter((b) => annotatedBookHashes.has(b.contentHash)),
    [sortedAllBooks, annotatedBookHashes],
  );

  const collectionFilteredBooks = useMemo(() => {
    if (!selectedCollectionFilter) return [];
    return sortedAllBooks.filter((b) =>
      b.collectionIds.includes(selectedCollectionFilter),
    );
  }, [sortedAllBooks, selectedCollectionFilter]);

  const booksOutsideActiveCollection = useMemo(() => {
    if (!selectedCollectionFilter) return [];
    return books.filter((b) => !b.collectionIds.includes(selectedCollectionFilter));
  }, [books, selectedCollectionFilter]);

  const customSectionsActive = useMemo(
    () => areSectionsCustomized(settings.homeSections),
    [settings.homeSections],
  );

  const selectNavView = (view: HomeNavView) => {
    setHomeNavView(view);
    setSelectedCollectionFilter(null);
    setSearchQuery('');
    if (view !== 'biblioteca') setIsEditMode(false);
    setMobileMenuOpen(false);
  };

  const selectCollection = (collectionId: string) => {
    setSelectedCollectionFilter(collectionId);
    setIsEditMode(false);
    setSearchQuery('');
    setMobileMenuOpen(false);
  };

  const handleCommitRenameCollection = async (collectionId: string) => {
    const trimmed = renamingCollectionName.trim();
    if (trimmed) {
      await onRenameCollection(collectionId, trimmed);
    }
    setRenamingCollectionId(null);
  };

  const handleQuickCreateCollection = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = quickCollectionName.trim();
    if (!trimmed) return;
    const created = await onCreateCollection(trimmed);
    setQuickCollectionName('');
    setShowQuickCollectionForm(false);
    selectCollection(created.id);
  };

  const handleSidebarCreateCollection = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = sidebarCollectionName.trim();
    if (!trimmed) return;
    const created = await onCreateCollection(trimmed);
    setSidebarCollectionName('');
    setShowSidebarCollectionForm(false);
    selectCollection(created.id);
  };

  const handleAssignBookToCollection = async (
    book: BookRecord,
    targetCollectionId: string,
    removeSourceCollectionId?: string,
  ) => {
    const nextIds = new Set(book.collectionIds);
    if (removeSourceCollectionId) {
      nextIds.delete(removeSourceCollectionId);
    }
    if (targetCollectionId) {
      nextIds.add(targetCollectionId);
    }
    await onSaveBook({
      ...book,
      collectionIds: Array.from(nextIds),
    });
  };

  const updateSection = (
    sectionId: string,
    patch: Partial<HomeSectionConfig>,
  ) => {
    onUpdateSettings({
      ...settings,
      homeSections: settings.homeSections.map((s) =>
        s.id === sectionId ? { ...s, ...patch } : s,
      ),
    });
  };

  const removeCustomSection = (sectionId: string) => {
    onUpdateSettings({
      ...settings,
      homeSections: settings.homeSections.filter((s) => s.id !== sectionId),
    });
  };

  const handleRestoreDefaults = () => {
    onUpdateSettings({
      ...settings,
      homeSections: createDefaultHomeSections(),
      homeCardVisibility: {
        showTitle: true,
        showProgress: true,
        showLastRead: true,
      },
    });
  };

  const handleAddCollectionSection = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newSectionColName.trim();
    if (!trimmed) return;
    const existing = collections.find(
      (c) => c.name.toLocaleLowerCase('pt-BR') === trimmed.toLocaleLowerCase('pt-BR'),
    );
    const col = existing ?? (await onCreateCollection(trimmed));
    const alreadySection = settings.homeSections.some(
      (s) => s.kind === 'collection' && s.collectionId === col.id,
    );
    if (!alreadySection) {
      onUpdateSettings({
        ...settings,
        homeSections: [...settings.homeSections, createCollectionSection(col)],
      });
    }
    setNewSectionColName('');
  };

  const handleAddExistingCollectionSection = (col: CollectionRecord) => {
    const already = settings.homeSections.some(
      (s) => s.kind === 'collection' && s.collectionId === col.id,
    );
    if (already) return;
    onUpdateSettings({
      ...settings,
      homeSections: [...settings.homeSections, createCollectionSection(col)],
    });
  };

  const handleOpenBookContextMenu = (book: BookRecord, x: number, y: number) => {
    setContextMenuState({ book, x, y });
  };

  const renderAddFileTile = (_compact = false) => (
    <div className="p-2.5 sm:p-3">
      <button
        type="button"
        data-testid="add-file-tile"
        onClick={onOpenNativePicker}
        disabled={isImporting}
        className="kt-add-tile group relative flex aspect-[3/4] w-full flex-col items-center justify-center border-2 border-dashed text-center backdrop-blur-[2px] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-[var(--kt-accent)] focus-visible:outline-offset-2"
        style={{
          padding: 'var(--kt-card-padding)',
          borderRadius: '4px 12px 12px 4px',
          borderColor: 'color-mix(in srgb, var(--kt-border) 95%, var(--kt-text-muted))',
          backgroundColor: 'color-mix(in srgb, var(--kt-surface) 64%, transparent)',
        }}
      >
        <div
          className="kt-transition mb-3 flex h-12 w-12 items-center justify-center rounded-xl border group-hover:scale-105"
          style={{
            borderColor: 'color-mix(in srgb, var(--kt-accent) 40%, var(--kt-border))',
            backgroundColor: 'color-mix(in srgb, var(--kt-accent) 12%, transparent)',
            color: 'var(--kt-accent)',
          }}
        >
          <Plus size={24} strokeWidth={1.75} />
        </div>
        <span
          className="text-sm font-semibold leading-snug text-balance"
          style={{ color: 'var(--kt-text)' }}
        >
          {isImporting ? 'Importando...' : 'Adicionar arquivo'}
        </span>
        <span
          className="mt-1 text-xs text-balance"
          style={{ color: 'var(--kt-text-muted)' }}
        >
          Arraste ou clique
        </span>
      </button>
    </div>
  );

  const renderSectionContent = (section: HomeSectionConfig) => {
    if (section.kind === 'collections_overview') {
      if (collections.length === 0) {
        return (
          <p className="text-xs" style={{ color: 'var(--kt-text-muted)' }}>
            Nenhuma coleção criada ainda. Crie coleções pelo menu lateral ou na barra de filtros acima.
          </p>
        );
      }
      return (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
          {collections.map((col) => {
            const count = books.filter((b) => b.collectionIds.includes(col.id)).length;
            const isRenaming = renamingCollectionId === col.id;
            return (
              <div
                key={col.id}
                data-testid={`collection-card-${col.id}`}
                className="flex items-center justify-between gap-2 rounded-xl border p-3 kt-transition backdrop-blur-[2px]"
                style={{
                  backgroundColor: 'color-mix(in srgb, var(--kt-surface) 88%, transparent)',
                  borderColor: 'var(--kt-border)',
                }}
              >
                {isRenaming ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleCommitRenameCollection(col.id);
                    }}
                    className="flex min-w-0 flex-1 items-center gap-1.5"
                  >
                    <input
                      type="text"
                      autoFocus
                      value={renamingCollectionName}
                      onChange={(e) => setRenamingCollectionName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          setRenamingCollectionId(null);
                        }
                      }}
                      aria-label="Novo nome da coleção"
                      className="min-w-0 flex-1 rounded border px-2 py-1 text-xs outline-none"
                      style={{
                        backgroundColor: 'var(--kt-surface-elevated)',
                        borderColor: 'var(--kt-accent)',
                      }}
                    />
                    <button
                      type="submit"
                      aria-label="Confirmar nome da coleção"
                      className="flex h-7 w-7 items-center justify-center rounded border"
                      style={{
                        borderColor: 'var(--kt-accent)',
                        color: 'var(--kt-accent)',
                      }}
                    >
                      <Check size={13} />
                    </button>
                  </form>
                ) : (
                  <button
                    type="button"
                    onClick={() => selectCollection(col.id)}
                    className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                  >
                    <Folder
                      size={18}
                      strokeWidth={1.75}
                      style={{ color: 'var(--kt-accent)' }}
                    />
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium">{col.name}</div>
                      <div
                        className="text-xs font-mono-tabular"
                        style={{ color: 'var(--kt-text-muted)' }}
                      >
                        {count} {count === 1 ? 'livro' : 'livros'}
                      </div>
                    </div>
                  </button>
                )}

                {!isRenaming && (
                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        setRenamingCollectionId(col.id);
                        setRenamingCollectionName(col.name);
                      }}
                      aria-label={`Renomear coleção ${col.name}`}
                      title="Renomear coleção"
                      className="flex h-7 w-7 items-center justify-center rounded-md hover:bg-black/10"
                      style={{ color: 'var(--kt-text-muted)' }}
                    >
                      <Pencil size={13} strokeWidth={1.75} />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteCollection(col.id)}
                      aria-label={`Excluir coleção ${col.name}`}
                      title="Excluir coleção (mantém os livros)"
                      className="flex h-7 w-7 items-center justify-center rounded-md text-red-400 hover:bg-black/10"
                    >
                      <Trash2 size={14} strokeWidth={1.75} />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      );
    }

    const sectionBooks = getBooksForSection(section, books);
    if (sectionBooks.length === 0) {
      return (
        <p className="text-xs" style={{ color: 'var(--kt-text-muted)' }}>
          Nenhum livro nesta seção no momento.
        </p>
      );
    }

    if (section.kind === 'continue_reading') {
      return (
        <BookCard
          book={sectionBooks[0]}
          layout="lista"
          featured
          visibility={settings.homeCardVisibility}
          annotationSummary={annotationSummaries.get(sectionBooks[0].contentHash)}
          onOpen={onOpenBook}
          onToggleFavorite={onToggleFavorite}
          onTogglePin={onTogglePin}
          onManageBook={onManageBook}
          onContextMenuBook={handleOpenBookContextMenu}
        />
      );
    }

    if (section.layout === 'lista') {
      return (
        <div className="space-y-2">
          {sectionBooks.map((book) => (
            <BookCard
              key={book.contentHash}
              book={book}
              layout="lista"
              visibility={settings.homeCardVisibility}
              annotationSummary={annotationSummaries.get(book.contentHash)}
              onOpen={onOpenBook}
              onToggleFavorite={onToggleFavorite}
              onTogglePin={onTogglePin}
              onManageBook={onManageBook}
              onContextMenuBook={handleOpenBookContextMenu}
            />
          ))}
        </div>
      );
    }

    if (section.layout === 'carrossel') {
      return (
        <div className="flex gap-6 overflow-x-auto px-2 pt-4 pb-8">
          {sectionBooks.map((book) => (
            <BookCard
              key={book.contentHash}
              book={book}
              layout="carrossel"
              visibility={settings.homeCardVisibility}
              annotationSummary={annotationSummaries.get(book.contentHash)}
              onOpen={onOpenBook}
              onToggleFavorite={onToggleFavorite}
              onTogglePin={onTogglePin}
              onManageBook={onManageBook}
              onContextMenuBook={handleOpenBookContextMenu}
            />
          ))}
        </div>
      );
    }

    return (
      <div
        className="grid gap-x-6 gap-y-10 pt-3 pb-8"
        style={{
          gridTemplateColumns:
            'repeat(auto-fill, minmax(max(var(--kt-cover-min-px), 178px), 1fr))',
        }}
      >
        {sectionBooks.map((book) => (
          <BookCard
            key={book.contentHash}
            book={book}
            layout="grade"
            visibility={settings.homeCardVisibility}
            annotationSummary={annotationSummaries.get(book.contentHash)}
            onOpen={onOpenBook}
            onToggleFavorite={onToggleFavorite}
            onTogglePin={onTogglePin}
            onManageBook={onManageBook}
            onContextMenuBook={handleOpenBookContextMenu}
          />
        ))}
      </div>
    );
  };

  const renderSidebarContent = (isDrawer = false) => {
    const navItems: Array<{
      id: HomeNavView;
      label: string;
      icon: React.ReactNode;
      count: number;
    }> = [
      {
        id: 'biblioteca',
        label: 'Biblioteca',
        icon: <BookOpen size={16} strokeWidth={1.75} />,
        count: books.length,
      },
      {
        id: 'favoritos',
        label: 'Favoritos',
        icon: <Star size={16} strokeWidth={1.75} />,
        count: favoriteBooks.length,
      },
      {
        id: 'recentes',
        label: 'Recentes',
        icon: <Clock size={16} strokeWidth={1.75} />,
        count: recentBooks.length,
      },
      {
        id: 'anotacoes',
        label: 'Anotações',
        icon: <PenLine size={16} strokeWidth={1.75} />,
        count: annotatedBooks.length,
      },
    ];

    return (
      <div className="flex h-full flex-col justify-between gap-6 px-3.5 py-5">
        <div className="flex min-h-0 flex-1 flex-col gap-6">
          <div className="flex items-center justify-between px-1.5">
            <KtavaBrandMark />
            {isDrawer && (
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Fechar menu"
                className="flex h-8 w-8 items-center justify-center rounded-lg border"
                style={{
                  borderColor: 'var(--kt-border)',
                  backgroundColor: 'var(--kt-surface-elevated)',
                  color: 'var(--kt-text)',
                }}
              >
                <X size={16} />
              </button>
            )}
          </div>

          <nav aria-label="Navegação da biblioteca" className="space-y-1">
            {navItems.map((item) => {
              const active = !activeCollection && homeNavView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={isDrawer ? undefined : `sidebar-nav-${item.id}`}
                  data-active={active ? 'true' : undefined}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => selectNavView(item.id)}
                  className="kt-sidebar-item flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm font-medium whitespace-nowrap"
                  style={{
                    backgroundColor: active
                      ? 'color-mix(in srgb, var(--kt-accent) 16%, transparent)'
                      : 'transparent',
                    borderColor: active
                      ? 'color-mix(in srgb, var(--kt-accent) 42%, transparent)'
                      : 'transparent',
                    color: active ? 'var(--kt-text)' : 'var(--kt-text-muted)',
                  }}
                >
                  <span className="flex items-center gap-2.5 truncate">
                    <span
                      className="shrink-0"
                      style={{ color: active ? 'var(--kt-accent)' : 'currentColor' }}
                    >
                      {item.icon}
                    </span>
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.count > 0 && (
                    <span
                      className="font-mono-tabular text-[11px]"
                      style={{
                        color: active ? 'var(--kt-accent)' : 'var(--kt-text-muted)',
                      }}
                    >
                      {item.count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Coleções na barra lateral */}
          <div
            className="flex min-h-0 flex-1 flex-col gap-2 border-t pt-4"
            style={{ borderColor: 'var(--kt-border)' }}
          >
            <div className="flex items-center justify-between px-2">
              <span
                className="text-[11px] font-semibold tracking-wide"
                style={{ color: 'var(--kt-text-muted)' }}
              >
                Coleções
              </span>
              <button
                type="button"
                onClick={() => setShowSidebarCollectionForm((v) => !v)}
                aria-label="Criar nova coleção"
                title="Nova coleção"
                className="kt-sidebar-item flex h-6 w-6 items-center justify-center rounded-md"
                style={{ color: 'var(--kt-text-muted)' }}
              >
                <Plus size={14} strokeWidth={1.8} />
              </button>
            </div>

            {showSidebarCollectionForm && (
              <form
                onSubmit={handleSidebarCreateCollection}
                className="flex items-center gap-1 px-1"
              >
                <input
                  type="text"
                  autoFocus
                  value={sidebarCollectionName}
                  onChange={(e) => setSidebarCollectionName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setShowSidebarCollectionForm(false);
                      setSidebarCollectionName('');
                    }
                  }}
                  placeholder="Nome da coleção..."
                  aria-label="Nome da nova coleção"
                  className="min-w-0 flex-1 rounded-lg border px-2 py-1 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--kt-surface-elevated)',
                    borderColor: 'var(--kt-accent)',
                    color: 'var(--kt-text)',
                  }}
                />
                <button
                  type="submit"
                  aria-label="Confirmar coleção"
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
                  style={{
                    backgroundColor: 'var(--kt-accent)',
                    color: 'var(--kt-accent-contrast)',
                  }}
                >
                  <Check size={13} />
                </button>
              </form>
            )}

            <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto pr-0.5">
              {collections.length === 0 && !showSidebarCollectionForm ? (
                <button
                  type="button"
                  onClick={() => setShowSidebarCollectionForm(true)}
                  className="kt-sidebar-item flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs"
                  style={{ color: 'var(--kt-text-muted)' }}
                >
                  <FolderPlus size={14} strokeWidth={1.6} />
                  <span>Criar coleção</span>
                </button>
              ) : (
                collections.map((col) => {
                  const count = books.filter((b) =>
                    b.collectionIds.includes(col.id),
                  ).length;
                  const active = selectedCollectionFilter === col.id;
                  return (
                    <button
                      key={col.id}
                      type="button"
                      onClick={() => selectCollection(col.id)}
                      className="kt-transition flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap"
                      style={{
                        backgroundColor: active
                          ? 'color-mix(in srgb, var(--kt-accent) 14%, transparent)'
                          : 'transparent',
                        borderColor: active
                          ? 'color-mix(in srgb, var(--kt-accent) 36%, transparent)'
                          : 'transparent',
                        color: active ? 'var(--kt-text)' : 'var(--kt-text-muted)',
                      }}
                    >
                      <span className="flex min-w-0 items-center gap-2 truncate">
                        <Folder
                          size={14}
                          strokeWidth={1.75}
                          className="shrink-0"
                          style={{ color: active ? 'var(--kt-accent)' : 'currentColor' }}
                        />
                        <span className="truncate">{col.name}</span>
                      </span>
                      <span className="font-mono-tabular text-[11px]">{count}</span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>

        {/* Utilidades fixas na base da barra lateral */}
        <div
          className="space-y-1 border-t pt-3.5"
          style={{ borderColor: 'var(--kt-border)' }}
        >
          <button
            type="button"
            data-testid={isDrawer ? undefined : 'home-backup-btn'}
            onClick={() => {
              setMobileMenuOpen(false);
              onOpenBackupModal('backup');
            }}
            title="Backup e restauração da biblioteca (.zip)"
            className="kt-sidebar-item flex w-full items-center gap-2.5 rounded-lg border border-transparent px-3 py-2 text-sm font-medium whitespace-nowrap"
            style={{ color: 'var(--kt-text-muted)' }}
          >
            <Archive size={16} strokeWidth={1.75} />
            <span>Backup</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setMobileMenuOpen(false);
              onOpenSettings();
            }}
            aria-label="Configurações"
            title="Configurações"
            className="kt-sidebar-item flex w-full items-center gap-2.5 rounded-lg border border-transparent px-3 py-2 text-sm font-medium whitespace-nowrap"
            style={{ color: 'var(--kt-text-muted)' }}
          >
            <Settings size={16} strokeWidth={1.75} />
            <span>Configurações</span>
          </button>
        </div>
      </div>
    );
  };

  const pageHeading = activeCollection
    ? activeCollection.name
    : homeNavView === 'favoritos'
      ? 'Favoritos'
      : homeNavView === 'recentes'
        ? 'Recentes'
        : homeNavView === 'anotacoes'
          ? 'Anotações'
          : 'Biblioteca';

  const pageSubtitle = activeCollection
    ? `${collectionFilteredBooks.length} ${collectionFilteredBooks.length === 1 ? 'livro' : 'livros'} nesta coleção.`
    : homeNavView === 'favoritos'
      ? 'Seus livros marcados para acesso rápido.'
      : homeNavView === 'recentes'
        ? 'Retome exatamente de onde parou.'
        : homeNavView === 'anotacoes'
          ? 'Livros com marcações, notas ou ligações salvas.'
          : 'Seus documentos, sempre ao seu alcance.';

  const showPrimaryGrid =
    !activeCollection && !normalizedQuery && !isEditMode;

  const displayedViewBooks =
    homeNavView === 'favoritos'
      ? favoriteBooks
      : homeNavView === 'recentes'
        ? recentBooks
        : homeNavView === 'anotacoes'
          ? annotatedBooks
          : sortedAllBooks;

  const filterTabs: Array<{
    id: HomeNavView;
    label: string;
    count: number;
    testId: string;
  }> = [
    { id: 'biblioteca', label: 'Todos', count: books.length, testId: 'collection-filter-all' },
    { id: 'recentes', label: 'Recentes', count: recentBooks.length, testId: 'nav-filter-recentes' },
    { id: 'favoritos', label: 'Favoritos', count: favoriteBooks.length, testId: 'nav-filter-favoritos' },
    { id: 'anotacoes', label: 'Anotações', count: annotatedBooks.length, testId: 'nav-filter-anotacoes' },
  ];

  return (
    <div className="relative flex min-h-screen w-full overflow-x-clip">
      <InteractiveDotGrid animationIntensity={settings.animationIntensity} />
      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf,.pdf"
        multiple
        onChange={(e) => {
          onImportFiles(e.target.files);
          e.target.value = '';
        }}
        className="hidden"
        aria-label="Selecionar arquivo PDF"
        data-testid="pdf-file-input"
      />

      {/* Barra lateral esquerda (desktop) */}
      <aside
        data-testid="library-sidebar"
        className="sticky top-0 z-20 hidden h-screen w-[228px] shrink-0 flex-col border-r backdrop-blur-md md:flex"
        style={{
          backgroundColor: 'color-mix(in srgb, var(--kt-surface) 82%, transparent)',
          borderColor: 'var(--kt-border)',
        }}
      >
        {renderSidebarContent(false)}
      </aside>

      {/* Menu lateral deslizante (mobile) */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div
            className="kt-backdrop absolute inset-0 bg-black/55 backdrop-blur-[2px]"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside
            data-testid="mobile-sidebar-drawer"
            className="relative z-10 flex h-full w-[264px] max-w-[82vw] flex-col border-r shadow-2xl"
            style={{
              backgroundColor: 'var(--kt-surface)',
              borderColor: 'var(--kt-border)',
            }}
          >
            {renderSidebarContent(true)}
          </aside>
        </div>
      )}

      {/* Coluna principal */}
      <div className="relative z-10 flex min-w-0 flex-1 flex-col">
        {/* Barra superior fina */}
        <header
          className="sticky top-0 z-30 border-b backdrop-blur-md"
          style={{
            backgroundColor: 'color-mix(in srgb, var(--kt-bg) 78%, transparent)',
            borderColor: 'var(--kt-border)',
          }}
        >
          <div className="flex w-full items-center justify-between gap-3 px-4 py-3 sm:px-7">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <button
                type="button"
                data-testid="mobile-menu-btn"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Abrir menu da biblioteca"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border md:hidden"
                style={{
                  borderColor: 'var(--kt-border)',
                  backgroundColor: 'var(--kt-surface)',
                  color: 'var(--kt-text)',
                }}
              >
                <Menu size={17} strokeWidth={1.75} />
              </button>

              <div className="relative hidden w-full max-w-md md:block">
                <Search
                  size={15}
                  strokeWidth={1.75}
                  className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2"
                  style={{ color: 'var(--kt-text-muted)' }}
                />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Buscar na biblioteca..."
                  aria-label="Buscar na biblioteca"
                  className="w-full rounded-lg border py-2 pr-3 pl-9 text-sm outline-none kt-transition focus:border-[var(--kt-accent)]"
                  style={{
                    backgroundColor: 'color-mix(in srgb, var(--kt-surface) 85%, transparent)',
                    borderColor: 'var(--kt-border)',
                    color: 'var(--kt-text)',
                  }}
                />
              </div>

              <div className="md:hidden">
                <KtavaBrandMark />
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              {books.length > 0 && !activeCollection && homeNavView === 'biblioteca' && (
                <button
                  type="button"
                  onClick={() => setIsEditMode((v) => !v)}
                  aria-pressed={isEditMode}
                  title="Personalizar seções da tela inicial"
                  className="kt-btn hidden items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium whitespace-nowrap sm:flex"
                  style={{
                    borderColor: isEditMode ? 'var(--kt-accent)' : 'var(--kt-border)',
                    backgroundColor: isEditMode
                      ? 'var(--kt-surface-elevated)'
                      : 'color-mix(in srgb, var(--kt-surface) 88%, transparent)',
                    color: 'var(--kt-text)',
                  }}
                >
                  <Sliders size={14} strokeWidth={1.75} />
                  <span>{isEditMode ? 'Concluir' : 'Personalizar'}</span>
                </button>
              )}

              {isInstallable && (
                <button
                  type="button"
                  onClick={onInstallApp}
                  title="Instalar Ktava como aplicativo"
                  className="kt-btn hidden items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium whitespace-nowrap sm:flex"
                  style={{
                    borderColor: 'var(--kt-border)',
                    backgroundColor: 'color-mix(in srgb, var(--kt-surface) 88%, transparent)',
                  }}
                >
                  <Download size={14} strokeWidth={1.75} />
                  <span>Instalar</span>
                </button>
              )}

              <button
                type="button"
                onClick={onOpenNativePicker}
                disabled={isImporting}
                title="Abrir ou importar arquivo PDF"
                className="kt-btn-primary flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold whitespace-nowrap disabled:opacity-60"
                style={{
                  backgroundColor: 'var(--kt-accent)',
                  color: 'var(--kt-accent-contrast)',
                }}
              >
                <Plus size={14} strokeWidth={2.2} />
                <span>{isImporting ? 'Importando...' : 'Abrir PDF'}</span>
              </button>
            </div>
          </div>
        </header>

        {/* Área principal */}
        <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-5 py-7 sm:px-8">
          {importError && (
            <div
              role="alert"
              className="mb-5 rounded-xl border px-4 py-3 text-sm text-red-400 backdrop-blur-sm"
              style={{
                backgroundColor: 'color-mix(in srgb, var(--kt-surface) 90%, transparent)',
                borderColor: 'var(--kt-border)',
              }}
            >
              {importError}
            </div>
          )}

          {backupReminder.shouldRemind && (
            <div
              data-testid="backup-reminder-banner"
              className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-xs backdrop-blur-sm"
              style={{
                backgroundColor: 'color-mix(in srgb, var(--kt-surface) 90%, transparent)',
                borderColor: 'var(--kt-border)',
                color: 'var(--kt-text)',
              }}
            >
              <div className="flex items-center gap-2">
                <Archive size={14} style={{ color: 'var(--kt-accent)' }} />
                <span>{backupReminder.reason}</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="backup-reminder-export-btn"
                  onClick={() => onOpenBackupModal('backup')}
                  className="rounded-lg border px-2.5 py-1 font-medium"
                  style={{
                    borderColor: 'var(--kt-accent)',
                    backgroundColor: 'var(--kt-surface-elevated)',
                  }}
                >
                  Exportar backup
                </button>
                <button
                  type="button"
                  data-testid="backup-reminder-snooze-btn"
                  onClick={() =>
                    onUpdateSettings({
                      ...settings,
                      backupReminderDismissedAt: Date.now(),
                    })
                  }
                  className="rounded-lg px-2 py-1 hover:underline"
                  style={{ color: 'var(--kt-text-muted)' }}
                >
                  Lembrar depois
                </button>
              </div>
            </div>
          )}

          {/* Busca móvel */}
          <div className="relative mb-5 md:hidden">
            <Search
              size={15}
              strokeWidth={1.75}
              className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2"
              style={{ color: 'var(--kt-text-muted)' }}
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar na biblioteca..."
              aria-label="Buscar na biblioteca"
              className="w-full rounded-lg border py-2 pr-3 pl-9 text-sm outline-none"
              style={{
                backgroundColor: 'color-mix(in srgb, var(--kt-surface) 90%, transparent)',
                borderColor: 'var(--kt-border)',
                color: 'var(--kt-text)',
              }}
            />
          </div>

          {/* Cabeçalho editorial */}
          {!normalizedQuery && (
            <div className="mb-5 space-y-1">
              <h1 className="font-display text-2xl font-bold tracking-tight sm:text-3xl">
                {pageHeading}
              </h1>
              <p
                className="text-sm"
                style={{ color: 'var(--kt-text-muted)' }}
              >
                {pageSubtitle}
              </p>
            </div>
          )}

          {/* Abas horizontais de filtro e coleções */}
          {!normalizedQuery && (
            <div
              data-testid="collections-filter-bar"
              className="mb-6 flex flex-wrap items-center justify-between gap-3 border-b pb-3.5"
              style={{ borderColor: 'var(--kt-border)' }}
            >
              <div className="flex flex-wrap items-center gap-1.5">
                {filterTabs.map((tab) => {
                  const active = !activeCollection && homeNavView === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      data-testid={tab.testId}
                      onClick={() => selectNavView(tab.id)}
                      aria-pressed={active}
                      className="kt-transition flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap cursor-pointer"
                      style={{
                        borderColor: active
                          ? 'color-mix(in srgb, var(--kt-accent) 55%, var(--kt-border))'
                          : 'var(--kt-border)',
                        backgroundColor: active
                          ? 'color-mix(in srgb, var(--kt-accent) 16%, var(--kt-surface))'
                          : 'color-mix(in srgb, var(--kt-surface) 76%, transparent)',
                        color: active ? 'var(--kt-text)' : 'var(--kt-text-muted)',
                      }}
                    >
                      <span>{tab.label}</span>
                      {tab.count > 0 && (
                        <span
                          className="font-mono-tabular text-[11px]"
                          style={{
                            color: active ? 'var(--kt-accent)' : 'var(--kt-text-muted)',
                          }}
                        >
                          {tab.count}
                        </span>
                      )}
                    </button>
                  );
                })}

                {collections.length > 0 && (
                  <span
                    className="mx-1 hidden h-4 w-px sm:inline-block"
                    style={{ backgroundColor: 'var(--kt-border)' }}
                    aria-hidden="true"
                  />
                )}

                {collections.map((col) => {
                  const count = books.filter((b) =>
                    b.collectionIds.includes(col.id),
                  ).length;
                  const active = selectedCollectionFilter === col.id;
                  return (
                    <button
                      key={col.id}
                      type="button"
                      data-testid={`collection-filter-${col.id}`}
                      onClick={() =>
                        active ? selectNavView('biblioteca') : selectCollection(col.id)
                      }
                      aria-pressed={active}
                      className="kt-transition flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap cursor-pointer"
                      style={{
                        borderColor: active
                          ? 'color-mix(in srgb, var(--kt-accent) 55%, var(--kt-border))'
                          : 'var(--kt-border)',
                        backgroundColor: active
                          ? 'color-mix(in srgb, var(--kt-accent) 16%, var(--kt-surface))'
                          : 'color-mix(in srgb, var(--kt-surface) 76%, transparent)',
                        color: active ? 'var(--kt-text)' : 'var(--kt-text-muted)',
                      }}
                    >
                      <Folder
                        size={12}
                        style={{
                          color: active ? 'var(--kt-accent)' : 'var(--kt-text-muted)',
                        }}
                      />
                      <span>{col.name}</span>
                      <span className="font-mono-tabular text-[11px]">{count}</span>
                    </button>
                  );
                })}

                {showQuickCollectionForm ? (
                  <form
                    onSubmit={handleQuickCreateCollection}
                    data-testid="quick-collection-form"
                    className="flex items-center gap-1"
                  >
                    <input
                      type="text"
                      autoFocus
                      value={quickCollectionName}
                      onChange={(e) => setQuickCollectionName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          setShowQuickCollectionForm(false);
                          setQuickCollectionName('');
                        }
                      }}
                      placeholder="Nome da coleção..."
                      aria-label="Nome da nova coleção"
                      className="w-36 rounded-lg border px-2.5 py-1 text-xs outline-none"
                      style={{
                        backgroundColor: 'var(--kt-surface)',
                        borderColor: 'var(--kt-accent)',
                        color: 'var(--kt-text)',
                      }}
                    />
                    <button
                      type="submit"
                      aria-label="Criar coleção"
                      className="flex h-7 items-center rounded-lg px-2.5 text-xs font-semibold"
                      style={{
                        backgroundColor: 'var(--kt-accent)',
                        color: 'var(--kt-accent-contrast)',
                      }}
                    >
                      Criar
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowQuickCollectionForm(false);
                        setQuickCollectionName('');
                      }}
                      aria-label="Cancelar"
                      className="flex h-7 w-7 items-center justify-center rounded-lg border"
                      style={{ borderColor: 'var(--kt-border)' }}
                    >
                      <X size={12} />
                    </button>
                  </form>
                ) : (
                  <button
                    type="button"
                    data-testid="new-collection-btn"
                    onClick={() => setShowQuickCollectionForm(true)}
                    className="kt-transition flex items-center gap-1 rounded-lg border border-dashed px-2.5 py-1.5 text-xs font-medium whitespace-nowrap cursor-pointer hover:border-[var(--kt-accent)]"
                    style={{
                      borderColor: 'var(--kt-border)',
                      color: 'var(--kt-text-muted)',
                    }}
                  >
                    <FolderPlus size={13} />
                    <span>Nova coleção</span>
                  </button>
                )}
              </div>

              {books.length > 0 &&
                !libraryProgressSummary.allDone &&
                libraryProgressSummary.total > 0 && (
                  <div
                    data-testid="library-indexing-progress"
                    className="flex items-center gap-1.5 font-mono-tabular text-[11px]"
                    style={{ color: 'var(--kt-text-muted)' }}
                  >
                    <span>
                      {indexerSnapshot.pauseReason
                        ? 'Indexação pausada'
                        : `Indexando texto (${libraryProgressSummary.indexed}/${libraryProgressSummary.total} págs.)`}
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
                          ? 'Retomar indexação da biblioteca'
                          : 'Pausar indexação da biblioteca'
                      }
                      className="flex h-6 w-6 items-center justify-center rounded border"
                      style={{
                        borderColor: 'var(--kt-border)',
                        backgroundColor: 'var(--kt-surface)',
                      }}
                    >
                      {indexerSnapshot.pauseReason === 'manual' ? (
                        <Play size={11} />
                      ) : (
                        <Pause size={11} />
                      )}
                    </button>
                  </div>
                )}
            </div>
          )}

          {/* Conteúdo principal */}
          {normalizedQuery ? (
            <section data-testid="library-search-results" className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <h2 className="font-display text-lg font-semibold">
                    Busca na biblioteca ({titleSearchResults.length} títulos ·{' '}
                    {libraryHits.length} trechos)
                  </h2>
                  <p
                    className="text-xs"
                    style={{ color: 'var(--kt-text-muted)' }}
                  >
                    {isSearchingLibrary
                      ? 'Pesquisando no conteúdo indexado...'
                      : `${indexedBooksCount} de ${books.length} livros com índice consultado.`}
                    {totalLibraryScannedPages > 0 &&
                      ` (${totalLibraryScannedPages} páginas escaneadas sem texto — sem OCR)`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="text-xs hover:underline"
                  style={{ color: 'var(--kt-text-muted)' }}
                >
                  Limpar busca
                </button>
              </div>

              {titleSearchResults.length > 0 && (
                <div className="space-y-3">
                  <h3
                    className="text-xs font-semibold"
                    style={{ color: 'var(--kt-text-muted)' }}
                  >
                    Livros por título
                  </h3>
                  <div
                    className="grid gap-x-6 gap-y-10 pt-3 pb-8"
                    style={{
                      gridTemplateColumns:
                        'repeat(auto-fill, minmax(max(var(--kt-cover-min-px), 178px), 1fr))',
                    }}
                  >
                    {titleSearchResults.map((book) => (
                      <BookCard
                        key={book.contentHash}
                        book={book}
                        layout="grade"
                        visibility={settings.homeCardVisibility}
                        annotationSummary={annotationSummaries.get(book.contentHash)}
                        onOpen={onOpenBook}
                        onToggleFavorite={onToggleFavorite}
                        onTogglePin={onTogglePin}
                        onManageBook={onManageBook}
                        onContextMenuBook={handleOpenBookContextMenu}
                      />
                    ))}
                  </div>
                </div>
              )}

              {libraryHits.length > 0 && (
                <div className="space-y-2.5">
                  <h3
                    className="text-xs font-semibold"
                    style={{ color: 'var(--kt-text-muted)' }}
                  >
                    Ocorrências no texto
                  </h3>
                  <div className="space-y-2">
                    {libraryHits.map((hit, idx) => {
                      const hitBook = booksByHash.get(hit.contentHash);
                      if (!hitBook) return null;
                      return (
                        <button
                          key={`${hit.contentHash}-${hit.pageNumber}-${idx}`}
                          type="button"
                          data-testid={`library-text-hit-${idx}`}
                          onClick={() => onOpenBook(hitBook, hit.pageNumber)}
                          className="flex w-full flex-col gap-1 rounded-xl border p-3 text-left kt-transition hover:opacity-95 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
                          style={{
                            backgroundColor: 'color-mix(in srgb, var(--kt-surface) 90%, transparent)',
                            borderColor: 'var(--kt-border)',
                          }}
                        >
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="truncate text-sm font-semibold">
                                {hitBook.title}
                              </span>
                              <span
                                className="font-mono-tabular text-[11px]"
                                style={{ color: 'var(--kt-text-muted)' }}
                              >
                                ·{' '}
                                {formatCompactPageBadge(
                                  hit.pageNumber,
                                  hitBook.pageCount,
                                  hitBook.pageNumberRules,
                                )}
                              </span>
                            </div>
                            <p
                              dir={hit.isRtl ? 'rtl' : 'auto'}
                              className="text-xs leading-relaxed"
                            >
                              <span style={{ color: 'var(--kt-text-muted)' }}>
                                {hit.before}
                              </span>
                              <mark
                                className="rounded px-0.5 font-semibold"
                                style={{
                                  backgroundColor:
                                    'color-mix(in srgb, var(--kt-accent) 32%, transparent)',
                                  color: 'var(--kt-text)',
                                }}
                              >
                                {hit.match}
                              </mark>
                              <span style={{ color: 'var(--kt-text-muted)' }}>
                                {hit.after}
                              </span>
                            </p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {titleSearchResults.length === 0 &&
                libraryHits.length === 0 &&
                !isSearchingLibrary && (
                  <div
                    className="space-y-1 rounded-xl border p-4 text-sm backdrop-blur-sm"
                    style={{
                      backgroundColor: 'color-mix(in srgb, var(--kt-surface) 90%, transparent)',
                      borderColor: 'var(--kt-border)',
                      color: 'var(--kt-text-muted)',
                    }}
                  >
                    <p>Nenhum livro ou trecho encontrado para “{searchQuery}”.</p>
                    {totalLibraryScannedPages > 0 && (
                      <p className="flex items-center gap-1.5 text-xs">
                        <AlertCircle size={13} />
                        <span>
                          Algumas páginas são escaneadas sem camada de texto pesquisável (sem OCR).
                        </span>
                      </p>
                    )}
                  </div>
                )}
            </section>
          ) : activeCollection ? (
            <section data-testid="active-collection-view" className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <Folder size={17} strokeWidth={1.75} style={{ color: 'var(--kt-accent)' }} />
                  {renamingCollectionId === activeCollection.id ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void handleCommitRenameCollection(activeCollection.id);
                      }}
                      className="flex items-center gap-1.5"
                    >
                      <input
                        type="text"
                        autoFocus
                        value={renamingCollectionName}
                        onChange={(e) => setRenamingCollectionName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') setRenamingCollectionId(null);
                        }}
                        aria-label="Renomear coleção"
                        className="rounded-lg border px-2.5 py-1 text-sm outline-none"
                        style={{
                          backgroundColor: 'var(--kt-surface)',
                          borderColor: 'var(--kt-accent)',
                        }}
                      />
                      <button
                        type="submit"
                        aria-label="Salvar nome da coleção"
                        className="rounded-lg px-2.5 py-1 text-xs font-semibold"
                        style={{
                          backgroundColor: 'var(--kt-accent)',
                          color: 'var(--kt-accent-contrast)',
                        }}
                      >
                        Salvar
                      </button>
                    </form>
                  ) : (
                    <span className="text-xs font-medium" style={{ color: 'var(--kt-text-muted)' }}>
                      Gerenciar coleção
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-testid="rename-active-collection-btn"
                    onClick={() => {
                      setRenamingCollectionId(activeCollection.id);
                      setRenamingCollectionName(activeCollection.name);
                    }}
                    className="kt-btn flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium"
                    style={{
                      borderColor: 'var(--kt-border)',
                      backgroundColor: 'var(--kt-surface)',
                    }}
                  >
                    <Pencil size={12} />
                    <span>Renomear</span>
                  </button>
                  <button
                    type="button"
                    data-testid="delete-active-collection-btn"
                    onClick={() => {
                      void onDeleteCollection(activeCollection.id);
                      setSelectedCollectionFilter(null);
                    }}
                    className="kt-btn flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium text-red-400"
                    style={{
                      borderColor: 'var(--kt-border)',
                      backgroundColor: 'var(--kt-surface)',
                    }}
                  >
                    <Trash2 size={12} />
                    <span>Apagar coleção</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => selectNavView('biblioteca')}
                    className="kt-btn flex items-center gap-1 rounded-lg border px-3 py-1.5 text-xs"
                    style={{
                      borderColor: 'var(--kt-border)',
                      backgroundColor: 'var(--kt-surface)',
                    }}
                  >
                    <X size={13} />
                    <span>Ver todos</span>
                  </button>
                </div>
              </div>

              <div
                className="grid gap-x-6 gap-y-10 pt-3 pb-8"
                style={{
                  gridTemplateColumns:
                    'repeat(auto-fill, minmax(max(var(--kt-cover-min-px), 178px), 1fr))',
                }}
              >
                {renderAddFileTile(true)}
                {collectionFilteredBooks.map((book) => (
                  <div key={book.contentHash} className="flex flex-col gap-2">
                    <BookCard
                      book={book}
                      layout="grade"
                      visibility={settings.homeCardVisibility}
                      annotationSummary={annotationSummaries.get(book.contentHash)}
                      onOpen={onOpenBook}
                      onToggleFavorite={onToggleFavorite}
                      onTogglePin={onTogglePin}
                      onManageBook={onManageBook}
                      onContextMenuBook={handleOpenBookContextMenu}
                    />
                    <div className="flex items-center gap-1 text-[11px]">
                      {collections.length > 1 && (
                        <select
                          aria-label={`Mover ${book.title} para outra coleção`}
                          value=""
                          onChange={(e) => {
                            if (!e.target.value) return;
                            void handleAssignBookToCollection(
                              book,
                              e.target.value,
                              activeCollection.id,
                            );
                          }}
                          className="min-w-0 flex-1 rounded border px-1.5 py-1 text-[11px]"
                          style={{
                            backgroundColor: 'var(--kt-surface)',
                            borderColor: 'var(--kt-border)',
                            color: 'var(--kt-text-muted)',
                          }}
                        >
                          <option value="">Mover para...</option>
                          {collections
                            .filter((c) => c.id !== activeCollection.id)
                            .map((other) => (
                              <option key={other.id} value={other.id}>
                                {other.name}
                              </option>
                            ))}
                        </select>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          void handleAssignBookToCollection(
                            book,
                            '',
                            activeCollection.id,
                          )
                        }
                        title="Remover somente desta coleção (não apaga o livro)"
                        className="rounded border px-2 py-1 text-[11px]"
                        style={{
                          borderColor: 'var(--kt-border)',
                          backgroundColor: 'var(--kt-surface)',
                          color: 'var(--kt-text-muted)',
                        }}
                      >
                        Retirar
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {booksOutsideActiveCollection.length > 0 && (
                <div
                  className="space-y-2 rounded-xl border p-3.5 backdrop-blur-sm"
                  style={{
                    borderColor: 'var(--kt-border)',
                    backgroundColor: 'color-mix(in srgb, var(--kt-surface) 88%, transparent)',
                  }}
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold">
                    <ArrowRightLeft size={13} style={{ color: 'var(--kt-accent)' }} />
                    <span>Adicionar livros a “{activeCollection.name}”</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {booksOutsideActiveCollection.map((b) => (
                      <button
                        key={b.contentHash}
                        type="button"
                        data-testid={`add-book-${b.contentHash}-to-collection`}
                        onClick={() =>
                          void handleAssignBookToCollection(b, activeCollection.id)
                        }
                        className="flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs kt-transition hover:opacity-85"
                        style={{
                          borderColor: 'var(--kt-border)',
                          backgroundColor: 'var(--kt-surface-elevated)',
                        }}
                      >
                        <Plus size={12} style={{ color: 'var(--kt-accent)' }} />
                        <span className="max-w-[200px] truncate">{b.title}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </section>
          ) : showPrimaryGrid ? (
            <div className="flex flex-col gap-9">
              {/* Grade principal de cadernos físicos com notas saindo conforme anotações */}
              <div
                data-testid="library-book-grid"
                className="grid gap-x-7 gap-y-11 pt-4 pb-10"
                style={{
                  gridTemplateColumns:
                    'repeat(auto-fill, minmax(max(var(--kt-cover-min-px), 182px), 1fr))',
                }}
              >
                {(homeNavView === 'biblioteca' || books.length === 0) &&
                  renderAddFileTile()}

                {displayedViewBooks.map((book) => (
                  <BookCard
                    key={book.contentHash}
                    book={book}
                    layout="grade"
                    visibility={settings.homeCardVisibility}
                    annotationSummary={annotationSummaries.get(book.contentHash)}
                    suppressTooltip={contextMenuState?.book.contentHash === book.contentHash}
                    onOpen={onOpenBook}
                    onToggleFavorite={onToggleFavorite}
                    onTogglePin={onTogglePin}
                    onManageBook={onManageBook}
                    onContextMenuBook={handleOpenBookContextMenu}
                  />
                ))}
              </div>

              {books.length === 0 && (
                <p
                  className="max-w-md text-xs leading-relaxed"
                  style={{ color: 'var(--kt-text-muted)' }}
                >
                  Importe um PDF do seu computador ou arraste o arquivo para esta janela. Tudo permanece salvo localmente no seu dispositivo.
                </p>
              )}

              {books.length > 0 && displayedViewBooks.length === 0 && (
                <div
                  className="rounded-xl border border-dashed px-5 py-8 text-sm backdrop-blur-[2px]"
                  style={{
                    borderColor: 'var(--kt-border)',
                    backgroundColor: 'color-mix(in srgb, var(--kt-surface) 72%, transparent)',
                    color: 'var(--kt-text-muted)',
                  }}
                >
                  {homeNavView === 'favoritos'
                    ? 'Nenhum livro marcado como favorito ainda. Clique na estrela de um livro para destacá-lo aqui.'
                    : homeNavView === 'anotacoes'
                      ? 'Nenhum livro com marcações ou ligações salvas ainda.'
                      : 'Nenhum livro encontrado nesta visualização.'}
                </div>
              )}

              {/* Exibe seções personalizadas apenas se o usuário tiver alterado a disposição padrão */}
              {homeNavView === 'biblioteca' && customSectionsActive && books.length > 0 && (
                <div className="flex flex-col border-t pt-7" style={{ gap: 'var(--kt-section-gap)', borderColor: 'var(--kt-border)' }}>
                  {settings.homeSections.map((section) => {
                    const visibleNow = isSectionVisibleInMode(
                      section,
                      books,
                      collections,
                      false,
                    );
                    if (!visibleNow) return null;
                    return (
                      <section key={section.id} className="space-y-3.5">
                        <h2 className="font-display text-base font-semibold tracking-tight">
                          {section.title}
                        </h2>
                        {renderSectionContent(section)}
                      </section>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            /* Modo de personalização de seções */
            <div className="flex flex-col" style={{ gap: 'var(--kt-section-gap)' }}>
              <section
                aria-label="Opções de personalização da tela inicial"
                className="space-y-4 rounded-xl border p-4 backdrop-blur-sm"
                style={{
                  backgroundColor: 'color-mix(in srgb, var(--kt-surface) 92%, transparent)',
                  borderColor: 'var(--kt-border)',
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display text-base font-semibold">
                      Personalizar tela inicial
                    </h2>
                    <p className="text-xs" style={{ color: 'var(--kt-text-muted)' }}>
                      Arraste as seções para reordenar, escolha o formato e defina quais informações aparecem nos livros.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleRestoreDefaults}
                    className="kt-btn flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium"
                    style={{
                      borderColor: 'var(--kt-border)',
                      backgroundColor: 'var(--kt-surface-elevated)',
                    }}
                  >
                    <RotateCcw size={13} strokeWidth={1.75} />
                    <span>Restaurar padrão</span>
                  </button>
                </div>

                <div
                  className="flex flex-wrap items-center gap-5 border-t pt-3 text-xs"
                  style={{ borderColor: 'var(--kt-border)' }}
                >
                  <span className="font-medium" style={{ color: 'var(--kt-text-muted)' }}>
                    Exibir nos cartões:
                  </span>
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={settings.homeCardVisibility.showTitle}
                      onChange={(e) =>
                        onUpdateSettings({
                          ...settings,
                          homeCardVisibility: {
                            ...settings.homeCardVisibility,
                            showTitle: e.target.checked,
                          },
                        })
                      }
                      className="accent-[var(--kt-accent)]"
                    />
                    <span>Título</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={settings.homeCardVisibility.showProgress}
                      onChange={(e) =>
                        onUpdateSettings({
                          ...settings,
                          homeCardVisibility: {
                            ...settings.homeCardVisibility,
                            showProgress: e.target.checked,
                          },
                        })
                      }
                      className="accent-[var(--kt-accent)]"
                    />
                    <span>Progresso</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={settings.homeCardVisibility.showLastRead}
                      onChange={(e) =>
                        onUpdateSettings({
                          ...settings,
                          homeCardVisibility: {
                            ...settings.homeCardVisibility,
                            showLastRead: e.target.checked,
                          },
                        })
                      }
                      className="accent-[var(--kt-accent)]"
                    />
                    <span>Última leitura</span>
                  </label>
                </div>

                <div
                  className="flex flex-col gap-3 border-t pt-3 sm:flex-row sm:items-center"
                  style={{ borderColor: 'var(--kt-border)' }}
                >
                  <form
                    onSubmit={handleAddCollectionSection}
                    className="flex flex-1 items-center gap-2"
                  >
                    <input
                      type="text"
                      value={newSectionColName}
                      onChange={(e) => setNewSectionColName(e.target.value)}
                      placeholder="Criar seção a partir de coleção (ex.: Teologia)"
                      className="w-full max-w-sm rounded-lg border px-3 py-1.5 text-xs"
                      style={{
                        backgroundColor: 'var(--kt-surface-elevated)',
                        borderColor: 'var(--kt-border)',
                      }}
                    />
                    <button
                      type="submit"
                      className="kt-btn flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap"
                      style={{
                        borderColor: 'var(--kt-border)',
                        backgroundColor: 'var(--kt-surface-elevated)',
                      }}
                    >
                      <FolderPlus size={14} strokeWidth={1.75} />
                      <span>Adicionar seção</span>
                    </button>
                  </form>

                  {collections.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <span style={{ color: 'var(--kt-text-muted)' }}>Coleções:</span>
                      {collections.map((col) => {
                        const already = settings.homeSections.some(
                          (s) => s.kind === 'collection' && s.collectionId === col.id,
                        );
                        return (
                          <button
                            key={col.id}
                            type="button"
                            disabled={already}
                            onClick={() => handleAddExistingCollectionSection(col)}
                            className="rounded-md border px-2 py-1 text-xs disabled:opacity-40"
                            style={{
                              borderColor: 'var(--kt-border)',
                              backgroundColor: 'var(--kt-surface-elevated)',
                            }}
                          >
                            + {col.name}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </section>

              {settings.homeSections.map((section, index) => {
                const visibleNow = isSectionVisibleInMode(
                  section,
                  books,
                  collections,
                  true,
                );
                if (!visibleNow) return null;

                const supportsLayoutAndSort =
                  section.kind !== 'continue_reading' &&
                  section.kind !== 'collections_overview';

                return (
                  <section
                    key={section.id}
                    draggable
                    onDragStart={() => setDraggedIndex(index)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => {
                      if (draggedIndex !== null && draggedIndex !== index) {
                        onUpdateSettings({
                          ...settings,
                          homeSections: reorderSections(
                            settings.homeSections,
                            draggedIndex,
                            index,
                          ),
                        });
                      }
                      setDraggedIndex(null);
                    }}
                    className="space-y-3.5 rounded-xl border border-dashed p-4 backdrop-blur-[2px]"
                    style={{
                      borderColor: 'var(--kt-border)',
                      backgroundColor: 'color-mix(in srgb, var(--kt-surface) 60%, transparent)',
                      opacity: !section.visible ? 0.55 : 1,
                    }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className="cursor-grab"
                          style={{ color: 'var(--kt-text-muted)' }}
                          title="Arraste para reordenar"
                        >
                          <GripVertical size={16} strokeWidth={1.75} />
                        </span>
                        <h2 className="font-display text-base font-semibold tracking-tight">
                          {section.title}
                        </h2>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        {supportsLayoutAndSort && (
                          <>
                            <select
                              aria-label={`Visualização de ${section.title}`}
                              value={section.layout}
                              onChange={(e) =>
                                updateSection(section.id, {
                                  layout: e.target.value as SectionLayout,
                                })
                              }
                              className="rounded-md border px-2 py-1"
                              style={{
                                backgroundColor: 'var(--kt-surface-elevated)',
                                borderColor: 'var(--kt-border)',
                              }}
                            >
                              <option value="grade">Grade</option>
                              <option value="lista">Lista</option>
                              <option value="carrossel">Carrossel</option>
                            </select>

                            <select
                              aria-label={`Ordenação de ${section.title}`}
                              value={section.sortBy}
                              onChange={(e) =>
                                updateSection(section.id, {
                                  sortBy: e.target.value as SectionSortBy,
                                })
                              }
                              className="rounded-md border px-2 py-1"
                              style={{
                                backgroundColor: 'var(--kt-surface-elevated)',
                                borderColor: 'var(--kt-border)',
                              }}
                            >
                              <option value="recent">Mais recentes</option>
                              <option value="title">Título (A–Z)</option>
                              <option value="frequent">Mais lidos</option>
                              <option value="added">Adicionados</option>
                              <option value="progress">Progresso</option>
                            </select>

                            <select
                              aria-label={`Quantidade de itens de ${section.title}`}
                              value={section.limit}
                              onChange={(e) =>
                                updateSection(section.id, {
                                  limit: Number(e.target.value),
                                })
                              }
                              className="rounded-md border px-2 py-1 font-mono-tabular"
                              style={{
                                backgroundColor: 'var(--kt-surface-elevated)',
                                borderColor: 'var(--kt-border)',
                              }}
                            >
                              {[4, 8, 12, 24, 50].map((n) => (
                                <option key={n} value={n}>
                                  {n} itens
                                </option>
                              ))}
                            </select>
                          </>
                        )}

                        <button
                          type="button"
                          onClick={() =>
                            onUpdateSettings({
                              ...settings,
                              homeSections: reorderSections(
                                settings.homeSections,
                                index,
                                index - 1,
                              ),
                            })
                          }
                          disabled={index === 0}
                          aria-label={`Mover ${section.title} para cima`}
                          title="Mover para cima"
                          className="flex h-7 w-7 items-center justify-center rounded-md border disabled:opacity-35"
                          style={{
                            borderColor: 'var(--kt-border)',
                            backgroundColor: 'var(--kt-surface-elevated)',
                          }}
                        >
                          <ArrowUp size={13} />
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            onUpdateSettings({
                              ...settings,
                              homeSections: reorderSections(
                                settings.homeSections,
                                index,
                                index + 1,
                              ),
                            })
                          }
                          disabled={index === settings.homeSections.length - 1}
                          aria-label={`Mover ${section.title} para baixo`}
                          title="Mover para baixo"
                          className="flex h-7 w-7 items-center justify-center rounded-md border disabled:opacity-35"
                          style={{
                            borderColor: 'var(--kt-border)',
                            backgroundColor: 'var(--kt-surface-elevated)',
                          }}
                        >
                          <ArrowDown size={13} />
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            updateSection(section.id, { visible: !section.visible })
                          }
                          aria-label={
                            section.visible
                              ? `Ocultar seção ${section.title}`
                              : `Mostrar seção ${section.title}`
                          }
                          title={section.visible ? 'Ocultar seção' : 'Mostrar seção'}
                          className="flex h-7 w-7 items-center justify-center rounded-md border"
                          style={{
                            borderColor: 'var(--kt-border)',
                            backgroundColor: 'var(--kt-surface-elevated)',
                          }}
                        >
                          {section.visible ? <Eye size={13} /> : <EyeOff size={13} />}
                        </button>

                        {section.kind === 'collection' && (
                          <button
                            type="button"
                            onClick={() => removeCustomSection(section.id)}
                            aria-label={`Remover seção ${section.title}`}
                            title="Remover seção da tela inicial"
                            className="flex h-7 w-7 items-center justify-center rounded-md border text-red-400"
                            style={{
                              borderColor: 'var(--kt-border)',
                              backgroundColor: 'var(--kt-surface-elevated)',
                            }}
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </div>
                    </div>

                    {renderSectionContent(section)}
                  </section>
                );
              })}
            </div>
          )}
        </main>
      </div>

      {contextMenuState && (
        <BookContextMenu
          book={contextMenuState.book}
          x={contextMenuState.x}
          y={contextMenuState.y}
          onClose={() => setContextMenuState(null)}
          onInspect={(b) => setInspectedBook(b)}
          onOpen={(b) => onOpenBook(b)}
          onToggleFavorite={onToggleFavorite}
          onTogglePin={onTogglePin}
          onManageBook={onManageBook}
        />
      )}

      <BookInspectModal
        book={liveInspectedBook}
        annotationSummary={
          liveInspectedBook
            ? annotationSummaries.get(liveInspectedBook.contentHash)
            : undefined
        }
        collections={collections}
        animationIntensity={settings.animationIntensity}
        onClose={() => setInspectedBook(null)}
        onOpen={(b) => onOpenBook(b)}
        onToggleFavorite={onToggleFavorite}
        onManageBook={onManageBook}
      />
    </div>
  );
};
