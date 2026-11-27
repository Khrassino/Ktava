import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  Download,
  Eye,
  EyeOff,
  Folder,
  FolderPlus,
  GripVertical,
  Plus,
  RotateCcw,
  Search,
  Settings,
  Sliders,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  createCollectionSection,
  createDefaultHomeSections,
  getBooksForSection,
  isSectionVisibleInMode,
  reorderSections,
} from '../core/homeSections';
import type {
  AppSettings,
  BookRecord,
  CollectionRecord,
  HomeSectionConfig,
  SectionLayout,
  SectionSortBy,
} from '../types/ktava';
import { BookCard } from './BookCard';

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
  onOpenBook: (book: BookRecord) => void;
  onToggleFavorite: (book: BookRecord) => void;
  onTogglePin: (book: BookRecord) => void;
  onManageBook: (book: BookRecord) => void;
  onOpenSettings: () => void;
  onUpdateSettings: (next: AppSettings) => void;
  onCreateCollection: (name: string) => Promise<CollectionRecord>;
  onDeleteCollection: (collectionId: string) => Promise<void>;
}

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
  onUpdateSettings,
  onCreateCollection,
  onDeleteCollection,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [isEditMode, setIsEditMode] = useState(false);
  const [selectedCollectionFilter, setSelectedCollectionFilter] = useState<string | null>(
    null,
  );
  const [newSectionColName, setNewSectionColName] = useState('');
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const normalizedQuery = searchQuery.trim().toLocaleLowerCase('pt-BR');

  const searchResults = useMemo(() => {
    if (!normalizedQuery) return [];
    return books.filter(
      (b) =>
        b.title.toLocaleLowerCase('pt-BR').includes(normalizedQuery) ||
        b.fileName.toLocaleLowerCase('pt-BR').includes(normalizedQuery),
    );
  }, [books, normalizedQuery]);

  const activeCollection = useMemo(
    () => collections.find((c) => c.id === selectedCollectionFilter) ?? null,
    [collections, selectedCollectionFilter],
  );

  const collectionFilteredBooks = useMemo(() => {
    if (!selectedCollectionFilter) return [];
    return books.filter((b) => b.collectionIds.includes(selectedCollectionFilter));
  }, [books, selectedCollectionFilter]);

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

  const renderSectionContent = (section: HomeSectionConfig) => {
    if (section.kind === 'collections_overview') {
      if (collections.length === 0) {
        return (
          <p className="text-xs" style={{ color: 'var(--kt-text-muted)' }}>
            Nenhuma coleção criada ainda. Crie coleções pelo menu de um livro ou no painel acima.
          </p>
        );
      }
      return (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
          {collections.map((col) => {
            const count = books.filter((b) => b.collectionIds.includes(col.id)).length;
            return (
              <div
                key={col.id}
                className="flex items-center justify-between gap-2 rounded-xl border p-3 kt-transition"
                style={{
                  backgroundColor: 'var(--kt-surface)',
                  borderColor: 'var(--kt-border)',
                }}
              >
                <button
                  type="button"
                  onClick={() => setSelectedCollectionFilter(col.id)}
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
                {isEditMode && (
                  <button
                    type="button"
                    onClick={() => onDeleteCollection(col.id)}
                    aria-label={`Excluir coleção ${col.name}`}
                    title="Excluir coleção"
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-red-400 hover:bg-black/10"
                  >
                    <Trash2 size={14} strokeWidth={1.75} />
                  </button>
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
          onOpen={onOpenBook}
          onToggleFavorite={onToggleFavorite}
          onTogglePin={onTogglePin}
          onManageBook={onManageBook}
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
              onOpen={onOpenBook}
              onToggleFavorite={onToggleFavorite}
              onTogglePin={onTogglePin}
              onManageBook={onManageBook}
            />
          ))}
        </div>
      );
    }

    if (section.layout === 'carrossel') {
      return (
        <div className="flex gap-4 overflow-x-auto pb-2">
          {sectionBooks.map((book) => (
            <BookCard
              key={book.contentHash}
              book={book}
              layout="carrossel"
              visibility={settings.homeCardVisibility}
              onOpen={onOpenBook}
              onToggleFavorite={onToggleFavorite}
              onTogglePin={onTogglePin}
              onManageBook={onManageBook}
            />
          ))}
        </div>
      );
    }

    return (
      <div
        className="grid"
        style={{
          gap: 'var(--kt-grid-gap)',
          gridTemplateColumns:
            'repeat(auto-fill, minmax(var(--kt-cover-min-px), 1fr))',
        }}
      >
        {sectionBooks.map((book) => (
          <BookCard
            key={book.contentHash}
            book={book}
            layout="grade"
            visibility={settings.homeCardVisibility}
            onOpen={onOpenBook}
            onToggleFavorite={onToggleFavorite}
            onTogglePin={onTogglePin}
            onManageBook={onManageBook}
          />
        ))}
      </div>
    );
  };

  return (
    <div className="flex min-h-screen flex-col">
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

      {/* Barra superior minimalista */}
      <header
        className="sticky top-0 z-30 border-b backdrop-blur-md"
        style={{
          backgroundColor: 'color-mix(in srgb, var(--kt-bg) 88%, transparent)',
          borderColor: 'var(--kt-border)',
        }}
      >
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-5 py-3.5">
          <div className="flex items-center gap-6">
            <h1 className="font-display text-xl font-bold tracking-tight whitespace-nowrap shrink-0">
              Ktava
            </h1>

            {books.length > 0 && (
              <div className="relative hidden w-64 sm:block md:w-80">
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
                  className="w-full rounded-lg border py-1.5 pr-3 pl-9 text-sm focus:outline-none"
                  style={{
                    backgroundColor: 'var(--kt-surface)',
                    borderColor: 'var(--kt-border)',
                    color: 'var(--kt-text)',
                  }}
                />
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {books.length > 0 && (
              <button
                type="button"
                onClick={() => setIsEditMode((v) => !v)}
                aria-pressed={isEditMode}
                title="Personalizar seções da tela inicial"
                className="flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium whitespace-nowrap kt-transition"
                style={{
                  borderColor: isEditMode ? 'var(--kt-accent)' : 'var(--kt-border)',
                  backgroundColor: isEditMode
                    ? 'var(--kt-surface-elevated)'
                    : 'var(--kt-surface)',
                  color: 'var(--kt-text)',
                }}
              >
                <Sliders size={14} strokeWidth={1.75} />
                <span>{isEditMode ? 'Concluir' : 'Personalizar'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={onOpenNativePicker}
              disabled={isImporting}
              title="Abrir ou importar arquivo PDF"
              className="flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold whitespace-nowrap kt-transition hover:opacity-90 disabled:opacity-60"
              style={{
                backgroundColor: 'var(--kt-accent)',
                color: 'var(--kt-accent-contrast)',
              }}
            >
              <Plus size={14} strokeWidth={2} />
              <span>{isImporting ? 'Importando...' : 'Abrir PDF'}</span>
            </button>

            {isInstallable && (
              <button
                type="button"
                onClick={onInstallApp}
                title="Instalar Ktava como aplicativo"
                className="flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium whitespace-nowrap kt-transition"
                style={{
                  borderColor: 'var(--kt-border)',
                  backgroundColor: 'var(--kt-surface)',
                }}
              >
                <Download size={14} strokeWidth={1.75} />
                <span className="hidden sm:inline">Instalar</span>
              </button>
            )}

            <button
              type="button"
              onClick={onOpenSettings}
              aria-label="Configurações"
              title="Configurações"
              className="flex h-9 w-9 items-center justify-center rounded-lg border kt-transition"
              style={{
                borderColor: 'var(--kt-border)',
                backgroundColor: 'var(--kt-surface)',
              }}
            >
              <Settings size={16} strokeWidth={1.75} />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col px-5 py-7">
        {importError && (
          <div
            role="alert"
            className="mb-5 rounded-lg border px-4 py-3 text-sm text-red-400"
            style={{
              backgroundColor: 'var(--kt-surface)',
              borderColor: 'var(--kt-border)',
            }}
          >
            {importError}
          </div>
        )}

        {/* Busca móvel quando houver livros */}
        {books.length > 0 && (
          <div className="relative mb-5 sm:hidden">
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
              className="w-full rounded-lg border py-2 pr-3 pl-9 text-sm"
              style={{
                backgroundColor: 'var(--kt-surface)',
                borderColor: 'var(--kt-border)',
              }}
            />
          </div>
        )}

        {/* Estado vazio: apenas convite limpo para abrir o primeiro PDF */}
        {books.length === 0 ? (
          <div className="flex flex-1 items-center justify-center py-12">
            <div
              className="flex max-w-md flex-col items-center rounded-2xl border border-dashed p-10 text-center"
              style={{
                borderColor: 'var(--kt-border)',
                backgroundColor: 'var(--kt-surface)',
              }}
            >
              <div
                className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl border"
                style={{
                  borderColor: 'var(--kt-border)',
                  backgroundColor: 'var(--kt-surface-elevated)',
                  color: 'var(--kt-accent)',
                }}
              >
                <BookOpen size={22} strokeWidth={1.75} />
              </div>
              <h2 className="font-display text-xl font-semibold">
                Abra seu primeiro livro ou dicionário
              </h2>
              <p
                className="mt-2 text-sm leading-relaxed"
                style={{ color: 'var(--kt-text-muted)' }}
              >
                Importe um PDF do seu computador ou arraste o arquivo para esta janela. Tudo permanece salvo localmente no dispositivo.
              </p>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={onOpenNativePicker}
                  disabled={isImporting}
                  className="flex items-center gap-2 rounded-lg px-5 py-2.5 text-sm font-semibold kt-transition hover:opacity-90"
                  style={{
                    backgroundColor: 'var(--kt-accent)',
                    color: 'var(--kt-accent-contrast)',
                  }}
                >
                  <Upload size={15} strokeWidth={1.75} />
                  <span>{isImporting ? 'Importando...' : 'Abrir primeiro PDF'}</span>
                </button>
              </div>
            </div>
          </div>
        ) : normalizedQuery ? (
          <section className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold">
                Resultados da busca ({searchResults.length})
              </h2>
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="text-xs hover:underline"
                style={{ color: 'var(--kt-text-muted)' }}
              >
                Limpar busca
              </button>
            </div>
            {searchResults.length === 0 ? (
              <p className="text-sm" style={{ color: 'var(--kt-text-muted)' }}>
                Nenhum livro encontrado para “{searchQuery}”.
              </p>
            ) : (
              <div
                className="grid"
                style={{
                  gap: 'var(--kt-grid-gap)',
                  gridTemplateColumns:
                    'repeat(auto-fill, minmax(var(--kt-cover-min-px), 1fr))',
                }}
              >
                {searchResults.map((book) => (
                  <BookCard
                    key={book.contentHash}
                    book={book}
                    layout="grade"
                    visibility={settings.homeCardVisibility}
                    onOpen={onOpenBook}
                    onToggleFavorite={onToggleFavorite}
                    onTogglePin={onTogglePin}
                    onManageBook={onManageBook}
                  />
                ))}
              </div>
            )}
          </section>
        ) : activeCollection ? (
          <section className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Folder size={18} strokeWidth={1.75} style={{ color: 'var(--kt-accent)' }} />
                <h2 className="font-display text-lg font-semibold">
                  {activeCollection.name}
                </h2>
                <span
                  className="text-xs font-mono-tabular"
                  style={{ color: 'var(--kt-text-muted)' }}
                >
                  ({collectionFilteredBooks.length})
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSelectedCollectionFilter(null)}
                className="flex items-center gap-1 rounded-lg border px-3 py-1.5 text-xs"
                style={{
                  borderColor: 'var(--kt-border)',
                  backgroundColor: 'var(--kt-surface)',
                }}
              >
                <X size={13} />
                <span>Voltar à tela inicial</span>
              </button>
            </div>

            {collectionFilteredBooks.length === 0 ? (
              <p className="text-sm" style={{ color: 'var(--kt-text-muted)' }}>
                Nenhum livro associado a esta coleção ainda.
              </p>
            ) : (
              <div
                className="grid"
                style={{
                  gap: 'var(--kt-grid-gap)',
                  gridTemplateColumns:
                    'repeat(auto-fill, minmax(var(--kt-cover-min-px), 1fr))',
                }}
              >
                {collectionFilteredBooks.map((book) => (
                  <BookCard
                    key={book.contentHash}
                    book={book}
                    layout="grade"
                    visibility={settings.homeCardVisibility}
                    onOpen={onOpenBook}
                    onToggleFavorite={onToggleFavorite}
                    onTogglePin={onTogglePin}
                    onManageBook={onManageBook}
                  />
                ))}
              </div>
            )}
          </section>
        ) : (
          <div className="flex flex-col" style={{ gap: 'var(--kt-section-gap)' }}>
            {/* Painel de personalização da tela inicial */}
            {isEditMode && (
              <section
                aria-label="Opções de personalização da tela inicial"
                className="space-y-4 rounded-xl border p-4"
                style={{
                  backgroundColor: 'var(--kt-surface)',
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
                    className="flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium"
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
                      className="flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap"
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
            )}

            {/* Seções independentes da tela inicial */}
            {settings.homeSections.map((section, index) => {
              const visibleNow = isSectionVisibleInMode(
                section,
                books,
                collections,
                isEditMode,
              );
              if (!visibleNow) return null;

              const supportsLayoutAndSort =
                section.kind !== 'continue_reading' &&
                section.kind !== 'collections_overview';

              return (
                <section
                  key={section.id}
                  draggable={isEditMode}
                  onDragStart={() => setDraggedIndex(index)}
                  onDragOver={(e) => {
                    if (isEditMode) e.preventDefault();
                  }}
                  onDrop={() => {
                    if (
                      isEditMode &&
                      draggedIndex !== null &&
                      draggedIndex !== index
                    ) {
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
                  className={`space-y-3.5 ${
                    isEditMode
                      ? 'rounded-xl border border-dashed p-4'
                      : ''
                  }`}
                  style={{
                    borderColor: isEditMode ? 'var(--kt-border)' : undefined,
                    opacity: isEditMode && !section.visible ? 0.55 : 1,
                  }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {isEditMode && (
                        <span
                          className="cursor-grab"
                          style={{ color: 'var(--kt-text-muted)' }}
                          title="Arraste para reordenar"
                        >
                          <GripVertical size={16} strokeWidth={1.75} />
                        </span>
                      )}
                      <h2 className="font-display text-base font-semibold tracking-tight">
                        {section.title}
                      </h2>
                    </div>

                    {isEditMode && (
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
                    )}
                  </div>

                  {renderSectionContent(section)}
                </section>
              );
            })}

            {!isEditMode &&
              settings.homeSections.every(
                (s) => !isSectionVisibleInMode(s, books, collections, false),
              ) && (
                <section className="space-y-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-display text-base font-semibold tracking-tight">
                      Adicionados recentemente
                    </h2>
                    <button
                      type="button"
                      onClick={() => setIsEditMode(true)}
                      className="text-xs hover:underline"
                      style={{ color: 'var(--kt-text-muted)' }}
                    >
                      Personalizar seções
                    </button>
                  </div>
                  <div
                    className="grid"
                    style={{
                      gap: 'var(--kt-grid-gap)',
                      gridTemplateColumns:
                        'repeat(auto-fill, minmax(var(--kt-cover-min-px), 1fr))',
                    }}
                  >
                    {books.map((book) => (
                      <BookCard
                        key={book.contentHash}
                        book={book}
                        layout="grade"
                        visibility={settings.homeCardVisibility}
                        onOpen={onOpenBook}
                        onToggleFavorite={onToggleFavorite}
                        onTogglePin={onTogglePin}
                        onManageBook={onManageBook}
                      />
                    ))}
                  </div>
                </section>
              )}
          </div>
        )}
      </main>
    </div>
  );
};
