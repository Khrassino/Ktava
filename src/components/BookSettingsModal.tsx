import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  FileOutput,
  FolderPlus,
  HardDrive,
  Hash,
  ImagePlus,
  Link2,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import {
  findDuplicateCollection,
  formatStorageModeDescription,
  formatStorageModeLabel,
  validateCustomCoverFile,
} from '../core/docManagement';
import { NOTEBOOK_VARIANTS, type NotebookPalette } from '../core/notebookStyle';
import { formatBytesPtBr } from '../core/storageStats';
import { useCoverPalette } from '../hooks/useCoverPalette';
import {
  destroyPdfDocument,
  openPdfDocument,
  renderThumbnailDataUrl,
} from '../pdf/pdfEngine';
import { loadPdfBuffer, readPdfForBackupWithStatus } from '../storage/db';
import { relinkBookPdf, tryOpenFilePickerHandles } from '../storage/importPdf';
import type {
  BookRecord,
  CollectionRecord,
  NotebookVariant,
  PageNumberOffsetRule,
} from '../types/ktava';
import { NotebookCover } from './NotebookCover';
import { PageNumberRulesModal } from './PageNumberRulesModal';

const VariantMiniSwatch: React.FC<{
  variant: NotebookVariant;
  palette: NotebookPalette;
}> = ({ variant, palette }) => {
  const radius =
    variant === 'arredondada' || variant === 'pilha'
      ? '7px'
      : variant === 'folha'
        ? '2px 5px 3px 2px'
        : variant === 'destacavel'
          ? '4px 4px 3px 3px'
          : '2px 6px 6px 2px';

  if (variant === 'pilha') {
    return (
      <span
        aria-hidden="true"
        className="relative block h-11 w-8 shrink-0"
      >
        <span
          className="absolute inset-0 rounded-[5px] border border-stone-400/50 bg-[#E6DEC9] shadow-sm"
          style={{ transform: 'translate(-3px, 2px) rotate(-6deg)' }}
        />
        <span
          className="absolute inset-0 rounded-[5px] border border-stone-400/50 bg-[#F4EFE4] shadow-sm"
          style={{ transform: 'translate(3px, 1px) rotate(5deg)' }}
        />
        <span
          className="absolute inset-0 rounded-[5px] shadow-sm"
          style={{
            backgroundImage: `linear-gradient(155deg, ${palette.base} 0%, ${palette.spine} 100%)`,
          }}
        />
      </span>
    );
  }

  return (
    <span
      aria-hidden="true"
      className="relative block h-11 w-8 shrink-0 overflow-hidden shadow-sm"
      style={{
        borderRadius: radius,
        backgroundColor: palette.base,
        backgroundImage: `linear-gradient(155deg, ${palette.base} 0%, ${palette.spine} 100%)`,
      }}
    >
      {variant === 'couro' && (
        <>
          <span
            className="absolute inset-y-0 left-0 w-[18%]"
            style={{ backgroundColor: palette.spine }}
          />
          <span
            className="absolute rounded-[2px]"
            style={{
              inset: '3px 3px 3px 6px',
              border: `1px dashed ${palette.stitch}`,
            }}
          />
        </>
      )}

      {variant === 'espiral' && (
        <span className="absolute inset-y-1 left-0 flex flex-col justify-between">
          {[0, 1, 2, 3, 4].map((i) => (
            <span
              key={i}
              className="block h-[3px] w-[7px] rounded-full bg-zinc-200 shadow-sm"
              style={{ marginLeft: '-2px' }}
            />
          ))}
        </span>
      )}

      {variant === 'elastico' && (
        <>
          <span
            className="absolute inset-x-0 bottom-[18%] h-[5px]"
            style={{ backgroundColor: 'rgba(250, 248, 243, 0.9)' }}
          />
          <span
            className="absolute inset-y-0 right-[12%] w-[3px]"
            style={{ backgroundColor: palette.elasticColor }}
          />
        </>
      )}

      {variant === 'tecido' && (
        <span
          className="absolute inset-y-0 left-0 w-[26%]"
          style={{
            backgroundColor: palette.accentBand,
            boxShadow: 'inset -1px 0 2px rgba(0,0,0,0.28)',
          }}
        />
      )}

      {variant === 'folha' && (
        <>
          <span className="absolute inset-y-1.5 left-[2.5px] flex flex-col justify-between">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <span
                key={i}
                className="block h-[2.5px] w-[2.5px] rounded-full bg-zinc-900/80 ring-1 ring-white/40"
              />
            ))}
          </span>
          <span
            className="absolute right-0 bottom-0 h-[9px] w-[9px] bg-[#EFE8D8] shadow-sm"
            style={{ clipPath: 'polygon(100% 0, 100% 100%, 0 100%)' }}
          />
        </>
      )}

      {variant === 'destacavel' && (
        <>
          <span
            className="absolute inset-x-0 top-0 h-[10px]"
            style={{
              backgroundColor: palette.spine,
              borderBottom: '1px dashed rgba(255,255,255,0.72)',
              boxShadow: '0 1px 2px rgba(0,0,0,0.35)',
            }}
          />
          <span
            className="absolute inset-x-0 bottom-[-2px] h-[3px] rounded-b-[2px]"
            style={{
              backgroundColor: '#E9E2D2',
              boxShadow: '0 2px 0 #5B5145',
            }}
          />
        </>
      )}
    </span>
  );
};

interface BookSettingsModalProps {
  book: BookRecord | null;
  collections: CollectionRecord[];
  onClose: () => void;
  onSaveBook: (updated: BookRecord) => Promise<void>;
  onPatchBook?: (
    contentHash: string,
    updater: (current: BookRecord) => BookRecord,
  ) => Promise<BookRecord | null>;
  onBookRelinked?: (updated: BookRecord) => void;
  onCreateCollection: (name: string) => Promise<CollectionRecord>;
  onRemoveBook: (contentHash: string) => Promise<void>;
  onExportBook?: (book: BookRecord) => void;
}

type FileCheckState =
  | { status: 'idle' }
  | { status: 'checking' }
  | { status: 'ok'; message: string }
  | { status: 'warning'; message: string }
  | { status: 'error'; message: string };

export const BookSettingsModal: React.FC<BookSettingsModalProps> = ({
  book,
  collections,
  onClose,
  onSaveBook,
  onPatchBook,
  onBookRelinked,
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
  const [collectionFeedback, setCollectionFeedback] = useState<string | null>(
    null,
  );
  const [coverDataUrl, setCoverDataUrl] = useState<string | null>(
    book?.coverDataUrl ?? null,
  );
  const [coverPage, setCoverPage] = useState<number>(book?.coverPage ?? 1);
  const [notebookVariant, setNotebookVariant] = useState<NotebookVariant>(
    book?.notebookVariant ?? 'arredondada',
  );
  const [isRenderingCover, setIsRenderingCover] = useState(false);
  const [coverError, setCoverError] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isRemoving, setIsRemoving] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [fileCheck, setFileCheck] = useState<FileCheckState>({ status: 'idle' });
  const [isRelinking, setIsRelinking] = useState(false);
  const [pageNumberRules, setPageNumberRules] = useState<PageNumberOffsetRule[]>(
    book?.pageNumberRules ?? [],
  );
  const [showPageRulesModal, setShowPageRulesModal] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const relinkFileInputRef = useRef<HTMLInputElement | null>(null);
  const relinkPreferLocalRef = useRef(false);
  const livePalette = useCoverPalette(book?.contentHash ?? 'preview', coverDataUrl);

  useEffect(() => {
    if (!book || showPageRulesModal) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSaving && !isRemoving && !isRelinking) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [book, showPageRulesModal, isSaving, isRemoving, isRelinking, onClose]);

  if (!book) return null;

  const toggleCollection = (id: string) => {
    setSelectedCollections((prev) =>
      prev.includes(id) ? prev.filter((c) => c !== id) : [...prev, id],
    );
  };

  const handleAddCollection = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setCollectionFeedback(null);
    const trimmed = newCollectionName.trim();
    if (!trimmed) return;
    try {
      const existing = findDuplicateCollection(collections, trimmed);
      const created = existing ?? (await onCreateCollection(trimmed));
      setSelectedCollections((prev) =>
        prev.includes(created.id) ? prev : [...prev, created.id],
      );
      setNewCollectionName('');
      if (existing) {
        setCollectionFeedback(
          `Coleção "${existing.name}" já existe e foi selecionada.`,
        );
      }
    } catch (err) {
      setCollectionFeedback(
        err instanceof Error ? err.message : 'Não foi possível criar a coleção.',
      );
    }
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
    setCoverError(null);
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const validation = validateCustomCoverFile(file);
    if (!validation.ok) {
      setCoverError(validation.error);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCoverDataUrl(reader.result);
        setCoverPage(0);
      } else {
        setCoverError('Não foi possível ler a imagem selecionada.');
      }
    };
    reader.onerror = () => {
      setCoverError('Falha ao ler o arquivo de imagem selecionado.');
    };
    reader.readAsDataURL(file);
  };

  const handleCheckFileAvailability = async () => {
    setFileCheck({ status: 'checking' });
    try {
      const res = await readPdfForBackupWithStatus(book);
      if (res.reason === 'ok' && res.source) {
        const sourceLabel = formatStorageModeLabel(res.source);
        if (res.usedFallbackSource) {
          setFileCheck({
            status: 'warning',
            message: `Cópia de segurança íntegra encontrada em ${sourceLabel}, mas o arquivo principal está indisponível ou sem permissão.`,
          });
        } else {
          setFileCheck({
            status: 'ok',
            message: `Arquivo íntegro e disponível (${sourceLabel}).`,
          });
        }
        return;
      }
      if (res.reason === 'permission-required') {
        setFileCheck({
          status: 'warning',
          message:
            'Permissão de leitura necessária no arquivo original. Reabra o livro ou salve uma cópia local.',
        });
        return;
      }
      if (res.reason === 'integrity-mismatch') {
        setFileCheck({
          status: 'error',
          message:
            res.error ?? 'O arquivo encontrado não corresponde ao documento original.',
        });
        return;
      }
      setFileCheck({
        status: 'error',
        message:
          res.error ??
          'Arquivo PDF não encontrado. Reconecte o mesmo arquivo para restaurar o acesso.',
      });
    } catch {
      setFileCheck({
        status: 'error',
        message: 'Não foi possível verificar o arquivo neste momento.',
      });
    }
  };

  const applyRelinkInput = async (
    file: File,
    fileHandle: FileSystemFileHandle | null,
    preferLocalCopy: boolean,
  ) => {
    setIsRelinking(true);
    setFileCheck({ status: 'checking' });
    try {
      const result = await relinkBookPdf(book, {
        file,
        fileHandle,
        preferLocalCopy,
      });
      if (result.status === 'mismatch' || !result.book) {
        setFileCheck({
          status: 'error',
          message:
            result.message ??
            'O arquivo selecionado não é o mesmo PDF original (hash diferente).',
        });
        return;
      }
      onBookRelinked?.(result.book);
      setFileCheck({
        status: 'ok',
        message: preferLocalCopy
          ? `Cópia local salva com sucesso (${formatStorageModeLabel(result.book.storageMode)}).`
          : `Arquivo reconectado (${formatStorageModeLabel(result.book.storageMode)}).`,
      });
    } catch (err) {
      setFileCheck({
        status: 'error',
        message:
          err instanceof Error
            ? `Falha ao reconectar PDF: ${err.message}`
            : 'Falha ao reconectar o arquivo PDF.',
      });
    } finally {
      setIsRelinking(false);
    }
  };

  const handleRelinkClick = async (preferLocalCopy: boolean) => {
    relinkPreferLocalRef.current = preferLocalCopy;
    if (preferLocalCopy) {
      relinkFileInputRef.current?.click();
      return;
    }
    const picked = await tryOpenFilePickerHandles({ multiple: false });
    if (picked === null) {
      relinkFileInputRef.current?.click();
      return;
    }
    if (picked.length === 0) return;
    await applyRelinkInput(
      picked[0].file,
      picked[0].fileHandle ?? null,
      false,
    );
  };

  const handleRelinkFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await applyRelinkInput(file, null, relinkPreferLocalRef.current);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setIsSaving(true);
    try {
      const metadataPatch = {
        title: title.trim() || book.title,
        author: author.trim() || undefined,
        collectionIds: selectedCollections,
        coverDataUrl,
        coverPage,
        notebookVariant:
          notebookVariant === 'arredondada' ? undefined : notebookVariant,
        pageNumberRules,
      };
      if (onPatchBook) {
        await onPatchBook(book.contentHash, (curr) => ({
          ...curr,
          ...metadataPatch,
        }));
      } else {
        await onSaveBook({
          ...book,
          ...metadataPatch,
        });
      }
      onClose();
    } catch (err) {
      setActionError(
        err instanceof Error
          ? `Não foi possível salvar as alterações: ${err.message}`
          : 'Não foi possível salvar as alterações.',
      );
    } finally {
      setIsSaving(false);
    }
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
            <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
              <div
                data-testid="book-settings-live-preview"
                className="w-[126px] shrink-0 self-center sm:self-auto"
              >
                <NotebookCover
                  book={book}
                  variantOverride={notebookVariant}
                  coverDataUrlOverride={coverDataUrl}
                  titleOverride={title}
                  authorOverride={author}
                  disableProximity
                  size="sm"
                />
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

                <div className="flex flex-wrap items-center gap-2">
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
                  {coverDataUrl && (
                    <button
                      type="button"
                      onClick={() => {
                        setCoverDataUrl(null);
                        setCoverPage(0);
                        setCoverError(null);
                      }}
                      className="text-xs hover:underline"
                      style={{ color: 'var(--kt-text-muted)' }}
                    >
                      Remover capa
                    </button>
                  )}
                </div>

                {coverError && (
                  <p role="alert" className="text-xs text-red-400">
                    {coverError}
                  </p>
                )}
              </div>
            </div>
          </div>

          <div
            className="space-y-3 border-t pt-4"
            style={{ borderColor: 'var(--kt-border)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="block text-xs font-medium" style={{ color: 'var(--kt-text-muted)' }}>
                Estilo da capa
              </span>
              <span className="text-[11px]" style={{ color: 'var(--kt-text-muted)' }}>
                Cores adaptadas à 1ª página do PDF
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {NOTEBOOK_VARIANTS.map((variant) => {
                const active = notebookVariant === variant.id;
                return (
                  <button
                    key={variant.id}
                    type="button"
                    data-testid={`notebook-variant-${variant.id}`}
                    onClick={() => setNotebookVariant(variant.id)}
                    aria-pressed={active}
                    title={variant.description}
                    data-surface-tint="true"
                    className="kt-option flex flex-col items-center gap-2 rounded-xl border px-2 py-2.5 text-center text-xs font-medium"
                    style={{
                      borderColor: active ? 'var(--kt-accent)' : 'var(--kt-border)',
                      backgroundColor: active
                        ? 'var(--kt-surface-elevated)'
                        : 'transparent',
                    }}
                  >
                    <VariantMiniSwatch variant={variant.id} palette={livePalette} />
                    <span className="truncate max-w-full">{variant.label}</span>
                  </button>
                );
              })}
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
                onChange={(e) => {
                  setNewCollectionName(e.target.value);
                  if (collectionFeedback) setCollectionFeedback(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleAddCollection();
                  }
                }}
                className="flex-1 rounded-lg border px-3 py-1.5 text-sm"
                style={{
                  backgroundColor: 'var(--kt-surface-elevated)',
                  borderColor: 'var(--kt-border)',
                }}
              />
              <button
                type="button"
                onClick={() => void handleAddCollection()}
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
            {collectionFeedback && (
              <p className="text-xs" style={{ color: 'var(--kt-text-muted)' }}>
                {collectionFeedback}
              </p>
            )}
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
            className="space-y-3 border-t pt-4"
            style={{ borderColor: 'var(--kt-border)' }}
            data-testid="book-settings-file-section"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <span
                  className="block text-xs font-medium"
                  style={{ color: 'var(--kt-text-muted)' }}
                >
                  Arquivo e armazenamento
                </span>
                <p className="mt-1 truncate text-xs font-medium" title={book.fileName}>
                  {book.fileName} · {formatBytesPtBr(book.fileSize)}
                </p>
                <p className="mt-0.5 text-[11px]" style={{ color: 'var(--kt-text-muted)' }}>
                  {formatStorageModeLabel(book.storageMode)} —{' '}
                  {formatStorageModeDescription(book.storageMode)}
                </p>
              </div>
              <span
                className="shrink-0 font-mono-tabular text-[10px]"
                style={{ color: 'var(--kt-text-muted)' }}
                title={book.contentHash}
              >
                {book.contentHash.slice(0, 12)}…
              </span>
            </div>

            <input
              ref={relinkFileInputRef}
              type="file"
              accept="application/pdf,.pdf"
              onChange={(e) => void handleRelinkFileChange(e)}
              className="hidden"
            />

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={fileCheck.status === 'checking' || isRelinking}
                onClick={() => void handleCheckFileAvailability()}
                className="kt-btn flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium disabled:opacity-60"
                style={{
                  borderColor: 'var(--kt-border)',
                  backgroundColor: 'var(--kt-surface-elevated)',
                }}
              >
                <RefreshCw
                  size={13}
                  strokeWidth={1.75}
                  className={fileCheck.status === 'checking' ? 'animate-spin' : undefined}
                />
                <span>
                  {fileCheck.status === 'checking' ? 'Verificando...' : 'Verificar arquivo'}
                </span>
              </button>

              <button
                type="button"
                disabled={isRelinking}
                onClick={() => void handleRelinkClick(false)}
                className="kt-btn flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium disabled:opacity-60"
                style={{
                  borderColor: 'var(--kt-border)',
                  backgroundColor: 'var(--kt-surface-elevated)',
                }}
              >
                <Link2 size={13} strokeWidth={1.75} />
                <span>{isRelinking ? 'Reconectando...' : 'Reconectar PDF...'}</span>
              </button>

              {book.storageMode === 'fs-handle' && (
                <button
                  type="button"
                  disabled={isRelinking}
                  onClick={() => void handleRelinkClick(true)}
                  className="kt-btn flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium disabled:opacity-60"
                  style={{
                    borderColor: 'var(--kt-border)',
                    backgroundColor: 'var(--kt-surface-elevated)',
                  }}
                >
                  <HardDrive size={13} strokeWidth={1.75} />
                  <span>Salvar cópia local...</span>
                </button>
              )}
            </div>

            {fileCheck.status !== 'idle' && fileCheck.status !== 'checking' && (
              <p
                role={fileCheck.status === 'error' ? 'alert' : 'status'}
                className={`text-xs leading-relaxed ${
                  fileCheck.status === 'error'
                    ? 'text-red-400'
                    : fileCheck.status === 'warning'
                      ? 'text-amber-400'
                      : 'text-emerald-400'
                }`}
              >
                {fileCheck.message}
              </p>
            )}
          </div>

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
                    disabled={isRemoving}
                    onClick={() => setConfirmRemove(false)}
                    className="rounded-md border px-2.5 py-1 disabled:opacity-60"
                    style={{ borderColor: 'var(--kt-border)' }}
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={isRemoving}
                    onClick={async () => {
                      setActionError(null);
                      setIsRemoving(true);
                      try {
                        await onRemoveBook(book.contentHash);
                        onClose();
                      } catch (err) {
                        setActionError(
                          err instanceof Error
                            ? `Não foi possível remover o livro: ${err.message}`
                            : 'Não foi possível remover o livro da biblioteca.',
                        );
                      } finally {
                        setIsRemoving(false);
                      }
                    }}
                    className="rounded-md bg-red-600 px-2.5 py-1 font-medium text-white disabled:opacity-60"
                  >
                    {isRemoving ? 'Removendo...' : 'Confirmar remoção'}
                  </button>
                </div>
              </div>
            )}
          </div>

          {actionError && (
            <p role="alert" className="text-xs text-red-400">
              {actionError}
            </p>
          )}
        </div>

        <div
          className="flex items-center justify-end gap-2 border-t px-5 py-3.5"
          style={{ borderColor: 'var(--kt-border)' }}
        >
          <button
            type="button"
            disabled={isSaving || isRemoving}
            onClick={onClose}
            className="kt-btn rounded-lg border px-4 py-2 text-xs font-medium disabled:opacity-60"
            style={{ borderColor: 'var(--kt-border)' }}
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={isSaving || isRemoving}
            className="kt-btn-primary rounded-lg px-4 py-2 text-xs font-semibold disabled:opacity-60"
            style={{
              backgroundColor: 'var(--kt-accent)',
              color: 'var(--kt-accent-contrast)',
            }}
          >
            {isSaving ? 'Salvando...' : 'Salvar alterações'}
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
