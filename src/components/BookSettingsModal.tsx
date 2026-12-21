import React, { useRef, useState } from 'react';
import {
  Check,
  FileOutput,
  FolderPlus,
  Hash,
  ImagePlus,
  Trash2,
  X,
} from 'lucide-react';
import {
  destroyPdfDocument,
  openPdfDocument,
  renderThumbnailDataUrl,
} from '../pdf/pdfEngine';
import { loadPdfBuffer } from '../storage/db';
import type {
  BookRecord,
  CollectionRecord,
  PageNumberOffsetRule,
} from '../types/ktava';
import { PageNumberRulesModal } from './PageNumberRulesModal';

interface BookSettingsModalProps {
  book: BookRecord | null;
  collections: CollectionRecord[];
  onClose: () => void;
  onSaveBook: (updated: BookRecord) => Promise<void>;
  onCreateCollection: (name: string) => Promise<CollectionRecord>;
  onRemoveBook: (contentHash: string) => Promise<void>;
  onExportBook?: (book: BookRecord) => void;
}

export const BookSettingsModal: React.FC<BookSettingsModalProps> = ({
  book,
  collections,
  onClose,
  onSaveBook,
  onCreateCollection,
  onRemoveBook,
  onExportBook,
}) => {
  const [title, setTitle] = useState(book?.title ?? '');
  const [author, setAuthor] = useState(book?.author ?? '');
  const [selectedCollections, setSelectedCollections] = useState<string[]>(
    book?.collectionIds ?? [],
  );
  const [newCollectionName, setNewCollectionName] = useState('');
  const [coverDataUrl, setCoverDataUrl] = useState<string | null>(
    book?.coverDataUrl ?? null,
  );
  const [coverPage, setCoverPage] = useState<number>(book?.coverPage ?? 1);
  const [isRenderingCover, setIsRenderingCover] = useState(false);
  const [coverError, setCoverError] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [pageNumberRules, setPageNumberRules] = useState<PageNumberOffsetRule[]>(
    book?.pageNumberRules ?? [],
  );
  const [showPageRulesModal, setShowPageRulesModal] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!book) return null;

  const toggleCollection = (id: string) => {
    setSelectedCollections((prev) =>
      prev.includes(id) ? prev.filter((c) => c !== id) : [...prev, id],
    );
  };

  const handleAddCollection = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newCollectionName.trim();
    if (!trimmed) return;
    const created = await onCreateCollection(trimmed);
    setSelectedCollections((prev) =>
      prev.includes(created.id) ? prev : [...prev, created.id],
    );
    setNewCollectionName('');
  };

  const handleRenderPageCover = async () => {
    setCoverError(null);
    const pageNum = Math.max(1, Math.min(book.pageCount, Math.floor(coverPage)));
    setCoverPage(pageNum);
    setIsRenderingCover(true);
    try {
      const res = await loadPdfBuffer(book);
      if (!res.buffer) {
        setCoverError(res.error ?? 'Não foi possível ler o PDF para gerar a capa.');
        return;
      }
      const pdf = await openPdfDocument(res.buffer);
      try {
        const thumb = await renderThumbnailDataUrl(pdf, pageNum);
        setCoverDataUrl(thumb.dataUrl);
      } finally {
        await destroyPdfDocument(pdf);
      }
    } catch {
      setCoverError('Falha ao renderizar a página selecionada.');
    } finally {
      setIsRenderingCover(false);
    }
  };

  const handleUploadCustomCover = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCoverDataUrl(reader.result);
        setCoverPage(0);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSaveBook({
      ...book,
      title: title.trim() || book.title,
      author: author.trim() || undefined,
      collectionIds: selectedCollections,
      coverDataUrl,
      coverPage,
      pageNumberRules,
    });
    onClose();
  };

  return (
    <div
      className="kt-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="book-settings-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        onSubmit={handleSave}
        className="kt-modal-panel flex max-h-[88vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border shadow-2xl"
        style={{
          backgroundColor: 'var(--kt-surface)',
          borderColor: 'var(--kt-border)',
          color: 'var(--kt-text)',
        }}
      >
        <div
          className="flex items-center justify-between border-b px-5 py-4"
          style={{ borderColor: 'var(--kt-border)' }}
        >
          <h2 id="book-settings-title" className="font-display text-lg font-semibold">
            Detalhes do livro
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar detalhes do livro"
            className="kt-btn flex h-8 w-8 items-center justify-center rounded-lg border"
            style={{
              borderColor: 'var(--kt-border)',
              backgroundColor: 'var(--kt-surface-elevated)',
            }}
          >
            <X size={16} strokeWidth={1.75} />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium" style={{ color: 'var(--kt-text-muted)' }}>
                Título exibido
              </span>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full rounded-lg border px-3 py-2 text-sm"
                style={{
                  backgroundColor: 'var(--kt-surface-elevated)',
                  borderColor: 'var(--kt-border)',
                  color: 'var(--kt-text)',
                }}
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium" style={{ color: 'var(--kt-text-muted)' }}>
                Autor (opcional)
              </span>
              <input
                type="text"
                value={author}
                onChange={(e) => setAuthor(e.target.value)}
                placeholder="Ex.: Machado de Assis"
                className="w-full rounded-lg border px-3 py-2 text-sm"
                style={{
                  backgroundColor: 'var(--kt-surface-elevated)',
                  borderColor: 'var(--kt-border)',
                  color: 'var(--kt-text)',
                }}
              />
            </label>
          </div>

          <div
            className="space-y-3 border-t pt-4"
            style={{ borderColor: 'var(--kt-border)' }}
          >
            <span className="block text-xs font-medium" style={{ color: 'var(--kt-text-muted)' }}>
              Capa do livro
            </span>
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
              <div
                className="h-36 w-28 shrink-0 overflow-hidden rounded-lg border"
                style={{
                  borderColor: 'var(--kt-border)',
                  backgroundColor: 'var(--kt-surface-elevated)',
                }}
              >
                {coverDataUrl && (
                  <img
                    src={coverDataUrl}
                    alt="Prévia da capa"
                    className="h-full w-full object-cover"
                  />
                )}
              </div>

              <div className="flex-1 space-y-3">
                <div className="flex flex-wrap items-end gap-2">
                  <label className="space-y-1 text-xs">
                    <span style={{ color: 'var(--kt-text-muted)' }}>
                      Usar página do PDF (1–{book.pageCount})
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={book.pageCount}
                      value={coverPage > 0 ? coverPage : 1}
                      onChange={(e) => setCoverPage(Number(e.target.value))}
                      className="block w-28 rounded-lg border px-2.5 py-1.5 text-sm font-mono-tabular"
                      style={{
                        backgroundColor: 'var(--kt-surface-elevated)',
                        borderColor: 'var(--kt-border)',
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    disabled={isRenderingCover}
                    onClick={handleRenderPageCover}
                    className="kt-btn rounded-lg border px-3 py-1.5 text-xs font-medium"
                    style={{
                      borderColor: 'var(--kt-border)',
                      backgroundColor: 'var(--kt-surface-elevated)',
                    }}
                  >
                    {isRenderingCover ? 'Gerando...' : 'Aplicar página'}
                  </button>
                </div>

                <div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handleUploadCustomCover}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="kt-btn flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium"
                    style={{
                      borderColor: 'var(--kt-border)',
                      backgroundColor: 'var(--kt-surface-elevated)',
                    }}
                  >
                    <ImagePlus size={14} strokeWidth={1.75} />
                    <span>Escolher imagem personalizada</span>
                  </button>
                </div>

                {coverError && (
                  <p className="text-xs text-red-400">{coverError}</p>
                )}
              </div>
            </div>
          </div>

          <div
            className="space-y-3 border-t pt-4"
            style={{ borderColor: 'var(--kt-border)' }}
          >
            <span className="block text-xs font-medium" style={{ color: 'var(--kt-text-muted)' }}>
              Coleções
            </span>

            {collections.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {collections.map((col) => {
                  const active = selectedCollections.includes(col.id);
                  return (
                    <button
                      key={col.id}
                      type="button"
                      onClick={() => toggleCollection(col.id)}
                      aria-pressed={active}
                      data-surface-tint="true"
                      className="kt-option flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium"
                      style={{
                        borderColor: active ? 'var(--kt-accent)' : 'var(--kt-border)',
                        backgroundColor: active
                          ? 'var(--kt-surface-elevated)'
                          : 'transparent',
                      }}
                    >
                      {active && <Check size={12} strokeWidth={2.5} />}
                      <span>{col.name}</span>
                    </button>
                  );
                })}
              </div>
            )}

            <div className="flex gap-2">
              <input
                type="text"
                placeholder="Nova coleção (ex.: Teologia)"
                value={newCollectionName}
                onChange={(e) => setNewCollectionName(e.target.value)}
                className="flex-1 rounded-lg border px-3 py-1.5 text-sm"
                style={{
                  backgroundColor: 'var(--kt-surface-elevated)',
                  borderColor: 'var(--kt-border)',
                }}
              />
              <button
                type="button"
                onClick={handleAddCollection}
                className="kt-btn flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium"
                style={{
                  borderColor: 'var(--kt-border)',
                  backgroundColor: 'var(--kt-surface-elevated)',
                }}
              >
                <FolderPlus size={14} strokeWidth={1.75} />
                <span>Criar</span>
              </button>
            </div>
          </div>

          <div
            className="flex flex-wrap items-center justify-between gap-2 border-t pt-4"
            style={{ borderColor: 'var(--kt-border)' }}
          >
            <div>
              <span
                className="block text-xs font-medium"
                style={{ color: 'var(--kt-text-muted)' }}
              >
                Numeração impressa
              </span>
              <span
                className="text-xs"
                style={{ color: 'var(--kt-text-muted)' }}
              >
                {pageNumberRules.length === 0
                  ? 'Usando somente a numeração padrão do PDF.'
                  : `${pageNumberRules.length} ${pageNumberRules.length === 1 ? 'intervalo configurado' : 'intervalos configurados'}.`}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowPageRulesModal(true)}
              className="kt-btn flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium"
              style={{
                borderColor: 'var(--kt-border)',
                backgroundColor: 'var(--kt-surface-elevated)',
              }}
            >
              <Hash size={13} strokeWidth={1.75} />
              <span>Configurar intervalos...</span>
            </button>
          </div>

          {onExportBook && (
            <div
              className="flex flex-wrap items-center justify-between gap-2 border-t pt-4"
              style={{ borderColor: 'var(--kt-border)' }}
            >
              <div>
                <span
                  className="block text-xs font-medium"
                  style={{ color: 'var(--kt-text-muted)' }}
                >
                  Exportação de PDF
                </span>
                <span
                  className="text-xs"
                  style={{ color: 'var(--kt-text-muted)' }}
                >
                  Gera um novo PDF com anotações, recortes e ligações sem alterar o original.
                </span>
              </div>
              <button
                type="button"
                data-testid="book-settings-export-pdf-btn"
                onClick={() => {
                  onClose();
                  onExportBook(book);
                }}
                className="kt-btn flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium"
                style={{
                  borderColor: 'var(--kt-border)',
                  backgroundColor: 'var(--kt-surface-elevated)',
                }}
              >
                <FileOutput size={13} strokeWidth={1.75} />
                <span>Exportar PDF anotado...</span>
              </button>
            </div>
          )}

          <div
            className="border-t pt-4"
            style={{ borderColor: 'var(--kt-border)' }}
          >
            {!confirmRemove ? (
              <button
                type="button"
                onClick={() => setConfirmRemove(true)}
                className="flex items-center gap-2 text-xs font-medium text-red-400 hover:underline"
              >
                <Trash2 size={14} strokeWidth={1.75} />
                <span>Remover da biblioteca</span>
              </button>
            ) : (
              <div
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-xs"
                style={{
                  borderColor: 'var(--kt-border)',
                  backgroundColor: 'var(--kt-surface-elevated)',
                }}
              >
                <span>
                  Remove somente da lista do Ktava; o arquivo original no computador não é apagado.
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmRemove(false)}
                    className="rounded-md border px-2.5 py-1"
                    style={{ borderColor: 'var(--kt-border)' }}
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await onRemoveBook(book.contentHash);
                      onClose();
                    }}
                    className="rounded-md bg-red-600 px-2.5 py-1 font-medium text-white"
                  >
                    Confirmar remoção
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        <div
          className="flex items-center justify-end gap-2 border-t px-5 py-3.5"
          style={{ borderColor: 'var(--kt-border)' }}
        >
          <button
            type="button"
            onClick={onClose}
            className="kt-btn rounded-lg border px-4 py-2 text-xs font-medium"
            style={{ borderColor: 'var(--kt-border)' }}
          >
            Cancelar
          </button>
          <button
            type="submit"
            className="kt-btn-primary rounded-lg px-4 py-2 text-xs font-semibold"
            style={{
              backgroundColor: 'var(--kt-accent)',
              color: 'var(--kt-accent-contrast)',
            }}
          >
            Salvar alterações
          </button>
        </div>
      </form>

      {showPageRulesModal && (
        <PageNumberRulesModal
          isOpen={showPageRulesModal}
          bookTitle={title.trim() || book.title}
          totalPages={book.pageCount}
          currentPdfPage={book.readingState.currentPage}
          rules={pageNumberRules}
          onSaveRules={setPageNumberRules}
          onClose={() => setShowPageRulesModal(false)}
        />
      )}
    </div>
  );
};
