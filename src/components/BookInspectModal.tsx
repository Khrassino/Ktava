import React, { useEffect, useState } from 'react';
import { BookOpen, MoreHorizontal, Star, X } from 'lucide-react';
import { getBookProgressPercent } from '../core/homeSections';
import { resolveInspectPreviewSpec } from '../core/inspectPreview';
import {
  getNotebookEphemeraLevel,
  getNotebookVariantLabel,
  pickNotebookVariant,
} from '../core/notebookStyle';
import { formatBytesPtBr } from '../core/storageStats';
import { useInspectPagePreviews } from '../hooks/useInspectPagePreviews';
import type {
  AnimationIntensity,
  BookAnnotationSummary,
  BookRecord,
  CollectionRecord,
} from '../types/ktava';
import { InspectBookPreview } from './InspectBookPreview';

interface BookInspectModalProps {
  book: BookRecord | null;
  annotationSummary?: BookAnnotationSummary;
  collections: CollectionRecord[];
  animationIntensity: AnimationIntensity;
  onClose: () => void;
  onOpen: (book: BookRecord) => void;
  onToggleFavorite: (book: BookRecord) => void;
  onManageBook: (book: BookRecord) => void;
}

function formatFullDatePtBr(timestamp: number | null): string {
  if (!timestamp) return 'Ainda não aberto';
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(new Date(timestamp));
}

export const BookInspectModal: React.FC<BookInspectModalProps> = ({
  book,
  annotationSummary,
  collections,
  animationIntensity,
  onClose,
  onOpen,
  onToggleFavorite,
  onManageBook,
}) => {
  const [tilt, setTilt] = useState({ rx: 0, ry: 0 });
  const [leafIndex, setLeafIndex] = useState(0);
  const [isDraggingLeaf, setIsDraggingLeaf] = useState(false);

  const variant = book
    ? pickNotebookVariant(book.contentHash, book.notebookVariant)
    : 'arredondada';
  const previewSpec = resolveInspectPreviewSpec(book?.pageCount ?? 0, variant);
  // Pré-carrega até 4 páginas ao abrir o Inspecionar para que o arraste da capa revele a pág. 1 instantaneamente
  const previewState = useInspectPagePreviews(
    book,
    Boolean(book) && previewSpec.canOpen,
    previewSpec.maxPages,
  );

  useEffect(() => {
    setLeafIndex(0);
    setIsDraggingLeaf(false);
    setTilt({ rx: 0, ry: 0 });
  }, [book?.contentHash]);

  useEffect(() => {
    if (!book) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (leafIndex > 0) {
          setLeafIndex(0);
          return;
        }
        onClose();
        return;
      }
      if (!previewSpec.canOpen) return;
      if (e.key === 'ArrowRight' && leafIndex < previewSpec.maxPages) {
        setLeafIndex((p) => Math.min(previewSpec.maxPages, p + 1));
      } else if (e.key === 'ArrowLeft' && leafIndex > 0) {
        setLeafIndex((p) => Math.max(0, p - 1));
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [book, onClose, previewSpec.canOpen, previewSpec.maxPages, leafIndex]);

  if (!book) return null;

  const progress = getBookProgressPercent(book);
  const totalAnnotations = annotationSummary?.totalCount ?? 0;
  const level = getNotebookEphemeraLevel(
    totalAnnotations,
    annotationSummary?.annotatedPagesCount ?? 0,
  );
  const bookCollections = collections
    .filter((c) => book.collectionIds.includes(c.id))
    .map((c) => c.name);

  const allowTilt =
    animationIntensity !== 'desativada' && leafIndex === 0 && !isDraggingLeaf;

  const handleStageMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!allowTilt) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width - 0.5;
    const ny = (e.clientY - rect.top) / rect.height - 0.5;
    const amp = animationIntensity === 'reduzida' ? 2 : 5;
    setTilt({ rx: -ny * amp, ry: nx * amp });
  };

  const resetTilt = () => setTilt({ rx: 0, ry: 0 });

  const detailRows: Array<{ label: string; value: string }> = [
    {
      label: 'Autor',
      value: book.author || 'Não informado',
    },
    {
      label: 'Acabamento',
      value: getNotebookVariantLabel(variant),
    },
    {
      label: 'Páginas',
      value: `${book.pageCount} ${book.pageCount === 1 ? 'página' : 'páginas'} (pág. atual: ${book.readingState.currentPage})`,
    },
    {
      label: 'Anotações',
      value:
        totalAnnotations > 0
          ? `${totalAnnotations} registro${totalAnnotations === 1 ? '' : 's'} em ${annotationSummary?.annotatedPagesCount ?? 0} pág.`
          : 'Nenhuma anotação ainda',
    },
    {
      label: 'Organizadores',
      value:
        bookCollections.length > 0
          ? bookCollections.join(', ')
          : 'Sem organizador',
    },
    {
      label: 'Última leitura',
      value: formatFullDatePtBr(book.lastReadAt),
    },
    {
      label: 'Adicionado em',
      value: formatFullDatePtBr(book.addedAt),
    },
    {
      label: 'Arquivo',
      value: `${book.fileName} · ${formatBytesPtBr(book.fileSize)}`,
    },
  ];

  return (
    <div
      data-testid="book-inspect-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="inspect-book-title"
      className="kt-backdrop fixed inset-0 z-[60] flex items-center justify-center overflow-y-auto p-4 sm:p-8"
      style={{
        backgroundColor: 'color-mix(in srgb, var(--kt-bg) 82%, rgba(0, 0, 0, 0.42))',
        backdropFilter: 'blur(12px)',
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="kt-modal-panel relative grid w-full max-w-5xl grid-cols-1 items-center gap-8 rounded-2xl border p-6 shadow-2xl sm:p-10 lg:grid-cols-[minmax(0,1.08fr)_minmax(0,0.92fr)] lg:gap-12"
        style={{
          backgroundColor: 'color-mix(in srgb, var(--kt-surface) 88%, transparent)',
          borderColor: 'var(--kt-border)',
          color: 'var(--kt-text)',
        }}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar inspeção"
          className="kt-btn absolute top-4 right-4 z-20 flex h-9 w-9 items-center justify-center rounded-lg border"
          style={{
            borderColor: 'var(--kt-border)',
            backgroundColor: 'var(--kt-surface-elevated)',
            color: 'var(--kt-text)',
          }}
        >
          <X size={16} strokeWidth={1.75} />
        </button>

        {/* Palco do caderno ampliado: sem abertura por proximidade, abre ao clicar para folhear */}
        <div className="flex flex-col items-center justify-center gap-3.5 py-4 sm:py-6">
          <div
            onMouseMove={handleStageMouseMove}
            onMouseLeave={resetTilt}
            style={{ perspective: '1200px' }}
          >
            <div
              style={{
                transform: allowTilt
                  ? `rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg)`
                  : 'rotateX(0deg) rotateY(0deg)',
                transition:
                  animationIntensity === 'desativada'
                    ? 'none'
                    : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
                transformStyle: 'preserve-3d',
              }}
            >
              <InspectBookPreview
                book={book}
                variant={variant}
                spec={previewSpec}
                previewState={previewState}
                annotationSummary={annotationSummary}
                animationIntensity={animationIntensity}
                leafIndex={
                  previewSpec.canOpen
                    ? Math.min(previewSpec.maxPages, Math.max(0, leafIndex))
                    : 0
                }
                onChangeLeafIndex={(nextIndex) => {
                  setTilt({ rx: 0, ry: 0 });
                  setLeafIndex(nextIndex);
                }}
                onDragStateChange={(dragging) => {
                  setIsDraggingLeaf(dragging);
                  if (dragging) setTilt({ rx: 0, ry: 0 });
                }}
              />
            </div>
          </div>

          <p
            data-testid="inspect-preview-hint"
            aria-hidden={leafIndex > 0}
            className={`h-4 text-center text-[11px] leading-4 transition-opacity duration-200 ${
              leafIndex === 0 ? 'opacity-100' : 'pointer-events-none opacity-0'
            }`}
            style={{ color: 'var(--kt-text-muted)' }}
          >
            {previewSpec.canOpen
              ? 'Clique ou arraste para folhear'
              : previewSpec.maxPages === 1
                ? '1 página'
                : 'Prévia indisponível'}
          </p>
        </div>

        {/* Painel lateral de detalhes do livro */}
        <div className="flex min-w-0 flex-col gap-5 pr-0 lg:pr-4">
          <div className="space-y-1.5">
            <h2
              id="inspect-book-title"
              className="font-display text-2xl font-bold leading-tight tracking-tight text-balance sm:text-3xl"
            >
              {book.title}
            </h2>
            <p className="text-sm" style={{ color: 'var(--kt-text-muted)' }}>
              {book.author ? book.author : 'Autor não informado'}
            </p>
          </div>

          {/* Barra discreta de progresso */}
          <div className="space-y-1.5">
            <div
              className="flex items-center justify-between text-xs tabular-nums"
              style={{ color: 'var(--kt-text-muted)' }}
            >
              <span>Progresso de leitura</span>
              <span className="font-semibold" style={{ color: 'var(--kt-text)' }}>
                {progress}%
              </span>
            </div>
            <div
              className="h-1.5 w-full overflow-hidden rounded-full"
              style={{ backgroundColor: 'var(--kt-surface-elevated)' }}
            >
              <div
                className="kt-transition h-full rounded-full"
                style={{
                  width: `${progress}%`,
                  backgroundColor: 'var(--kt-accent)',
                }}
              />
            </div>
          </div>

          {/* Detalhes estruturados com divisores finos */}
          <dl
            className="divide-y border-y text-sm"
            style={{ borderColor: 'var(--kt-border)' }}
          >
            {detailRows.map((row) => (
              <div
                key={row.label}
                className="flex items-baseline justify-between gap-4 py-2.5"
                style={{ borderColor: 'var(--kt-border)' }}
              >
                <dt
                  className="shrink-0 text-xs font-medium"
                  style={{ color: 'var(--kt-text-muted)' }}
                >
                  {row.label}
                </dt>
                <dd className="min-w-0 truncate text-right text-xs font-medium tabular-nums">
                  {row.value}
                </dd>
              </div>
            ))}
          </dl>

          {/* Resumo das anotações reais e inserções do caderno */}
          <p
            className="text-xs leading-relaxed"
            style={{ color: 'var(--kt-text-muted)' }}
          >
            {totalAnnotations > 0
              ? `Nível de estudo ${level}/5 — ${annotationSummary?.strokesCount ?? 0} traços, ${annotationSummary?.blocksCount ?? 0} notas, ${annotationSummary?.anchorsCount ?? 0} recortes e ${annotationSummary?.linksCount ?? 0} ligações registradas.`
              : 'Este caderno ainda não possui anotações. Novas abas, cartões e fitas aparecerão automaticamente conforme você marcar e anotar o livro.'}
          </p>

          {/* Ações */}
          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpen(book);
              }}
              className="kt-btn-primary flex items-center gap-2 rounded-lg px-4 py-2.5 text-xs font-semibold"
              style={{
                backgroundColor: 'var(--kt-accent)',
                color: 'var(--kt-accent-contrast)',
              }}
            >
              <BookOpen size={15} strokeWidth={1.85} />
              <span>Abrir livro</span>
            </button>

            <button
              type="button"
              onClick={() => onToggleFavorite(book)}
              className="kt-btn flex items-center gap-1.5 rounded-lg border px-3.5 py-2.5 text-xs font-medium"
              style={{
                borderColor: 'var(--kt-border)',
                backgroundColor: 'var(--kt-surface-elevated)',
                color: book.isFavorite ? 'var(--kt-accent)' : 'var(--kt-text)',
              }}
            >
              <Star
                size={14}
                strokeWidth={1.75}
                fill={book.isFavorite ? 'currentColor' : 'none'}
              />
              <span>{book.isFavorite ? 'Favoritado' : 'Favoritar'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onClose();
                onManageBook(book);
              }}
              className="kt-btn flex items-center gap-1.5 rounded-lg border px-3.5 py-2.5 text-xs font-medium"
              style={{
                borderColor: 'var(--kt-border)',
                backgroundColor: 'var(--kt-surface-elevated)',
                color: 'var(--kt-text)',
              }}
            >
              <MoreHorizontal size={14} strokeWidth={1.75} />
              <span>Opções e capa</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
