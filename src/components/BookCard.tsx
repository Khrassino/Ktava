import React from 'react';
import { BookOpen, MoreHorizontal, Pin, Star } from 'lucide-react';
import { getBookProgressPercent } from '../core/homeSections';
import type {
  AnimationIntensity,
  BookAnnotationSummary,
  BookRecord,
  HomeCardVisibility,
} from '../types/ktava';
import { NotebookCover } from './NotebookCover';

interface BookCardProps {
  book: BookRecord;
  layout: 'grade' | 'lista' | 'carrossel';
  featured?: boolean;
  visibility: HomeCardVisibility;
  annotationSummary?: BookAnnotationSummary;
  animationIntensity?: AnimationIntensity;
  onOpen: (book: BookRecord) => void;
  onToggleFavorite: (book: BookRecord) => void;
  onTogglePin: (book: BookRecord) => void;
  onManageBook: (book: BookRecord) => void;
  onContextMenuBook?: (book: BookRecord, x: number, y: number) => void;
  suppressTooltip?: boolean;
  onStartPointerDrag?: (book: BookRecord, e: React.PointerEvent) => void;
  isDragging?: boolean;
  shouldSuppressClick?: () => boolean;
  shelfItemKey?: string;
  reorderIndicator?: 'before' | 'after' | null;
}

function formatLastReadDate(timestamp: number | null): string {
  if (!timestamp) return 'Não aberto';
  const diffMs = Date.now() - timestamp;
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return 'Agora';
  if (diffMin < 60) return `Há ${diffMin} min`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `Há ${diffHours} h`;
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: 'short',
  }).format(new Date(timestamp));
}

export const BookCard: React.FC<BookCardProps> = ({
  book,
  layout,
  featured = false,
  visibility,
  annotationSummary,
  animationIntensity = 'normal',
  onOpen,
  onToggleFavorite,
  onTogglePin,
  onManageBook,
  onContextMenuBook,
  suppressTooltip = false,
  onStartPointerDrag,
  isDragging = false,
  shouldSuppressClick,
  shelfItemKey,
  reorderIndicator = null,
}) => {
  const progress = getBookProgressPercent(book);
  const lastReadText = formatLastReadDate(book.lastReadAt);

  const handleOpenClick = () => {
    if (shouldSuppressClick?.()) return;
    onOpen(book);
  };

  const handleContextMenu = (e: React.MouseEvent) => {
    if (!onContextMenuBook) return;
    e.preventDefault();
    e.stopPropagation();
    onContextMenuBook(book, e.clientX, e.clientY);
  };

  const handleMenuButtonClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (onContextMenuBook) {
      const rect = e.currentTarget.getBoundingClientRect();
      onContextMenuBook(book, rect.right, rect.bottom + 6);
      return;
    }
    onManageBook(book);
  };

  if (featured) {
    return (
      <article
        onContextMenu={handleContextMenu}
        className="kt-card group flex flex-col gap-4 rounded-xl border p-4 sm:flex-row sm:items-center"
        style={{
          backgroundColor: 'var(--kt-surface)',
          borderColor: 'var(--kt-border)',
        }}
      >
        <button
          type="button"
          onClick={() => onOpen(book)}
          title={book.title}
          className="relative h-36 w-28 shrink-0 overflow-hidden rounded-lg border text-left kt-transition group-hover:scale-[1.02]"
          style={{
            borderColor: 'var(--kt-border)',
            backgroundColor: 'var(--kt-surface-elevated)',
          }}
        >
          {book.coverDataUrl ? (
            <img
              src={book.coverDataUrl}
              alt={`Capa de ${book.title}`}
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center p-2 text-center text-xs">
              <BookOpen size={22} strokeWidth={1.5} />
            </div>
          )}
        </button>

        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div className="flex items-start justify-between gap-3">
            <button
              type="button"
              onClick={() => onOpen(book)}
              title={book.title}
              className="text-left focus:outline-none"
            >
              <h3 className="font-display text-lg font-semibold leading-snug hover:underline">
                {book.title}
              </h3>
            </button>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => onTogglePin(book)}
                aria-label={book.isPinned ? `Desafixar ${book.title}` : `Fixar ${book.title}`}
                title={book.isPinned ? 'Desafixar' : 'Fixar no topo'}
                className="kt-btn flex h-8 w-8 items-center justify-center rounded-lg border border-transparent"
                style={{
                  color: book.isPinned ? 'var(--kt-accent)' : 'var(--kt-text-muted)',
                }}
              >
                <Pin size={15} strokeWidth={1.75} />
              </button>
              <button
                type="button"
                onClick={() => onToggleFavorite(book)}
                aria-label={
                  book.isFavorite
                    ? `Remover ${book.title} dos favoritos`
                    : `Adicionar ${book.title} aos favoritos`
                }
                title={book.isFavorite ? 'Remover dos favoritos' : 'Favoritar'}
                className="kt-btn flex h-8 w-8 items-center justify-center rounded-lg border border-transparent"
                style={{
                  color: book.isFavorite ? 'var(--kt-accent)' : 'var(--kt-text-muted)',
                }}
              >
                <Star
                  size={15}
                  strokeWidth={1.75}
                  fill={book.isFavorite ? 'currentColor' : 'none'}
                />
              </button>
              <button
                type="button"
                onClick={handleMenuButtonClick}
                aria-label={`Opções de ${book.title}`}
                title="Ações do livro"
                className="kt-btn flex h-8 w-8 items-center justify-center rounded-lg border border-transparent"
                style={{ color: 'var(--kt-text-muted)' }}
              >
                <MoreHorizontal size={16} strokeWidth={1.75} />
              </button>
            </div>
          </div>

          <div
            className="flex flex-wrap items-center gap-2 text-xs font-mono-tabular"
            style={{ color: 'var(--kt-text-muted)' }}
          >
            <span>
              Página {book.readingState.currentPage} de {book.pageCount}
            </span>
            {visibility.showProgress && (
              <>
                <span aria-hidden="true">·</span>
                <span>{progress}%</span>
              </>
            )}
            {visibility.showLastRead && (
              <>
                <span aria-hidden="true">·</span>
                <span>{lastReadText}</span>
              </>
            )}
          </div>

          {visibility.showProgress && (
            <div
              className="mt-1 h-1.5 w-full max-w-md overflow-hidden rounded-full"
              style={{ backgroundColor: 'var(--kt-surface-elevated)' }}
            >
              <div
                className="h-full rounded-full kt-transition"
                style={{
                  width: `${progress}%`,
                  backgroundColor: 'var(--kt-accent)',
                }}
              />
            </div>
          )}

          <div className="pt-1">
            <button
              type="button"
              onClick={() => onOpen(book)}
              className="kt-btn-primary rounded-lg px-4 py-2 text-xs font-semibold"
              style={{
                backgroundColor: 'var(--kt-accent)',
                color: 'var(--kt-accent-contrast)',
              }}
            >
              Continuar leitura
            </button>
          </div>
        </div>
      </article>
    );
  }

  if (layout === 'lista') {
    return (
      <article
        onPointerDown={(e) => onStartPointerDrag?.(book, e)}
        onDragStart={(e) => e.preventDefault()}
        onContextMenu={handleContextMenu}
        className={`kt-card group flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5 kt-transition ${isDragging ? 'border-dashed opacity-45 scale-[0.99]' : ''}`}
        style={{
          backgroundColor: isDragging ? 'transparent' : 'var(--kt-surface)',
          borderColor: isDragging
            ? 'color-mix(in srgb, var(--kt-accent) 45%, var(--kt-border))'
            : 'var(--kt-border)',
        }}
      >
        <button
          type="button"
          onClick={handleOpenClick}
          title={book.title}
          className="flex min-w-0 flex-1 items-center gap-3 text-left"
        >
          <div
            className="shrink-0 overflow-hidden rounded border"
            style={{
              width: 'var(--kt-list-thumb-px)',
              height: 'calc(var(--kt-list-thumb-px) * 1.33)',
              borderColor: 'var(--kt-border)',
              backgroundColor: 'var(--kt-surface-elevated)',
            }}
          >
            {book.coverDataUrl ? (
              <img
                src={book.coverDataUrl}
                alt={`Capa de ${book.title}`}
                className="h-full w-full object-cover"
                draggable={false}
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center">
                <BookOpen size={16} strokeWidth={1.5} />
              </div>
            )}
          </div>

          <div className="min-w-0 flex-1">
            {visibility.showTitle && (
              <div className="truncate text-sm font-medium group-hover:underline">
                {book.title}
              </div>
            )}
            <div
              className="mt-0.5 flex flex-wrap items-center gap-2 text-xs font-mono-tabular"
              style={{ color: 'var(--kt-text-muted)' }}
            >
              <span>{book.pageCount} pág.</span>
              {visibility.showProgress && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{progress}%</span>
                </>
              )}
              {visibility.showLastRead && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{lastReadText}</span>
                </>
              )}
            </div>
          </div>
        </button>

        <div className="flex shrink-0 items-center gap-1" data-no-drag="true">
          <button
            type="button"
            onClick={() => onTogglePin(book)}
            aria-label={book.isPinned ? `Desafixar ${book.title}` : `Fixar ${book.title}`}
            title={book.isPinned ? 'Desafixar' : 'Fixar'}
            className="kt-btn flex h-8 w-8 items-center justify-center rounded-lg border border-transparent"
            style={{
              color: book.isPinned ? 'var(--kt-accent)' : 'var(--kt-text-muted)',
            }}
          >
            <Pin size={14} strokeWidth={1.75} />
          </button>
          <button
            type="button"
            onClick={() => onToggleFavorite(book)}
            aria-label={
              book.isFavorite
                ? `Remover ${book.title} dos favoritos`
                : `Favoritar ${book.title}`
            }
            title={book.isFavorite ? 'Remover dos favoritos' : 'Favoritar'}
            className="kt-btn flex h-8 w-8 items-center justify-center rounded-lg border border-transparent"
            style={{
              color: book.isFavorite ? 'var(--kt-accent)' : 'var(--kt-text-muted)',
            }}
          >
            <Star
              size={14}
              strokeWidth={1.75}
              fill={book.isFavorite ? 'currentColor' : 'none'}
            />
          </button>
          <button
            type="button"
            onClick={handleMenuButtonClick}
            aria-label={`Opções de ${book.title}`}
            title="Ações do livro"
            className="kt-btn flex h-8 w-8 items-center justify-center rounded-lg border border-transparent"
            style={{ color: 'var(--kt-text-muted)' }}
          >
            <MoreHorizontal size={15} strokeWidth={1.75} />
          </button>
        </div>
      </article>
    );
  }

  return (
    <article
      onPointerDown={(e) => onStartPointerDrag?.(book, e)}
      onDragStart={(e) => e.preventDefault()}
      onContextMenu={handleContextMenu}
      data-book-hash={book.contentHash}
      data-shelf-item-key={shelfItemKey}
      data-book-dragging={isDragging ? 'true' : 'false'}
      data-reorder-indicator={reorderIndicator ?? undefined}
      className={`group relative flex flex-col items-center ${reorderIndicator ? '' : 'hover:z-30 focus-within:z-30'}`}
      style={{
        width: layout === 'carrossel' ? 'var(--kt-cover-min-px)' : undefined,
        flexShrink: layout === 'carrossel' ? 0 : undefined,
      }}
    >
      {/* Caderno físico flutuando diretamente sobre a grade de pontos */}
      <div className="relative w-full p-2.5 sm:p-3">
        {/* Espaço tracejado discreto deixado na mesa enquanto o item é carregado */}
        {isDragging && (
          <div
            aria-hidden="true"
            data-testid="book-drag-origin-slot"
            className="pointer-events-none absolute inset-2.5 rounded-[14px] border-2 border-dashed kt-transition sm:inset-3"
            style={{
              borderColor: 'color-mix(in srgb, var(--kt-border) 95%, var(--kt-text-muted))',
              backgroundColor: 'color-mix(in srgb, var(--kt-surface) 38%, transparent)',
            }}
          />
        )}

        <button
          type="button"
          data-cover-radius="true"
          onClick={handleOpenClick}
          aria-label={`Abrir ${book.title}`}
          className={`kt-transition block w-full text-left focus-visible:outline-2 focus-visible:outline-[var(--kt-accent)] focus-visible:outline-offset-4 ${isDragging ? 'pointer-events-none opacity-0' : 'cursor-pointer group-hover:-translate-y-1'}`}
          style={{
            borderRadius: '4px 12px 12px 4px',
          }}
        >
          <NotebookCover
            book={book}
            annotationSummary={annotationSummary}
            animationIntensity={animationIntensity}
            size="sm"
          />
        </button>

        {/* Indicadores discretos de fixado/favorito no canto superior esquerdo */}
        {!isDragging && (book.isPinned || book.isFavorite) && (
          <div className="pointer-events-none absolute top-4 left-4 z-20 flex items-center gap-1 kt-transition group-hover:opacity-0">
            {book.isPinned && (
              <span
                className="flex h-6 w-6 items-center justify-center rounded-md border shadow-sm backdrop-blur-sm"
                style={{
                  backgroundColor: 'color-mix(in srgb, var(--kt-surface) 90%, transparent)',
                  borderColor: 'var(--kt-border)',
                  color: 'var(--kt-accent)',
                }}
              >
                <Pin size={11} strokeWidth={1.9} />
              </span>
            )}
            {book.isFavorite && (
              <span
                className="flex h-6 w-6 items-center justify-center rounded-md border shadow-sm backdrop-blur-sm"
                style={{
                  backgroundColor: 'color-mix(in srgb, var(--kt-surface) 90%, transparent)',
                  borderColor: 'var(--kt-border)',
                  color: 'var(--kt-accent)',
                }}
              >
                <Star size={11} strokeWidth={1.9} fill="currentColor" />
              </span>
            )}
          </div>
        )}

        {/* Ações rápidas discretas reveladas apenas ao passar o mouse (botão direito também abre Inspecionar) */}
        {!isDragging && (
          <div
            data-no-drag="true"
            className="absolute top-4 right-4 z-20 flex items-center gap-1 opacity-0 kt-transition group-hover:opacity-100 focus-within:opacity-100"
          >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleFavorite(book);
            }}
            aria-label={
              book.isFavorite
                ? `Remover ${book.title} dos favoritos`
                : `Favoritar ${book.title}`
            }
            title={book.isFavorite ? 'Remover dos favoritos' : 'Favoritar'}
            className="kt-btn flex h-7 w-7 items-center justify-center rounded-md border shadow-sm backdrop-blur-sm"
            style={{
              backgroundColor: 'color-mix(in srgb, var(--kt-surface) 92%, transparent)',
              borderColor: 'var(--kt-border)',
              color: book.isFavorite ? 'var(--kt-accent)' : 'var(--kt-text)',
            }}
          >
            <Star
              size={12}
              strokeWidth={1.85}
              fill={book.isFavorite ? 'currentColor' : 'none'}
            />
          </button>
          <button
            type="button"
            onClick={handleMenuButtonClick}
            aria-label={`Opções de ${book.title}`}
            title="Ações do livro"
            className="kt-btn flex h-7 w-7 items-center justify-center rounded-md border shadow-sm backdrop-blur-sm"
            style={{
              backgroundColor: 'color-mix(in srgb, var(--kt-surface) 92%, transparent)',
              borderColor: 'var(--kt-border)',
              color: 'var(--kt-text)',
            }}
          >
            <MoreHorizontal size={12} strokeWidth={1.85} />
          </button>
          </div>
        )}
      </div>

      {/* Descrição simples (nome do livro) revelada ao passar o mouse */}
      {visibility.showTitle && !suppressTooltip && !isDragging && (
        <div
          role="tooltip"
          className="kt-transition pointer-events-none absolute top-full left-1/2 z-40 mt-1 w-max max-w-[220px] -translate-x-1/2 translate-y-1 rounded-lg border px-2.5 py-1.5 text-center text-xs font-medium leading-snug opacity-100 shadow-xl backdrop-blur-md md:opacity-0 md:group-hover:translate-y-0 md:group-hover:opacity-100 md:group-focus-within:translate-y-0 md:group-focus-within:opacity-100"
          style={{
            backgroundColor: 'color-mix(in srgb, var(--kt-surface-elevated) 95%, transparent)',
            borderColor: 'var(--kt-border)',
            color: 'var(--kt-text)',
          }}
        >
          {book.title}
        </div>
      )}
    </article>
  );
};
