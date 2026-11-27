import React from 'react';
import { BookOpen, MoreHorizontal, Pin, Star } from 'lucide-react';
import { getBookProgressPercent } from '../core/homeSections';
import type { BookRecord, HomeCardVisibility } from '../types/ktava';

interface BookCardProps {
  book: BookRecord;
  layout: 'grade' | 'lista' | 'carrossel';
  featured?: boolean;
  visibility: HomeCardVisibility;
  onOpen: (book: BookRecord) => void;
  onToggleFavorite: (book: BookRecord) => void;
  onTogglePin: (book: BookRecord) => void;
  onManageBook: (book: BookRecord) => void;
}

function formatLastReadDate(timestamp: number | null): string {
  if (!timestamp) return 'Ainda não aberto';
  const diffMs = Date.now() - timestamp;
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return 'Agora há pouco';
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
  onOpen,
  onToggleFavorite,
  onTogglePin,
  onManageBook,
}) => {
  const progress = getBookProgressPercent(book);
  const lastReadText = formatLastReadDate(book.lastReadAt);

  if (featured) {
    return (
      <article
        className="group flex flex-col gap-4 rounded-xl border p-4 sm:flex-row sm:items-center kt-transition"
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
                className="flex h-8 w-8 items-center justify-center rounded-lg kt-transition hover:bg-black/10"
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
                className="flex h-8 w-8 items-center justify-center rounded-lg kt-transition hover:bg-black/10"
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
                onClick={() => onManageBook(book)}
                aria-label={`Opções de ${book.title}`}
                title="Opções do livro e capa"
                className="flex h-8 w-8 items-center justify-center rounded-lg kt-transition hover:bg-black/10"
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
              className="rounded-lg px-4 py-2 text-xs font-semibold kt-transition hover:opacity-90"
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
        className="group flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5 kt-transition"
        style={{
          backgroundColor: 'var(--kt-surface)',
          borderColor: 'var(--kt-border)',
        }}
      >
        <button
          type="button"
          onClick={() => onOpen(book)}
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

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => onTogglePin(book)}
            aria-label={book.isPinned ? `Desafixar ${book.title}` : `Fixar ${book.title}`}
            title={book.isPinned ? 'Desafixar' : 'Fixar'}
            className="flex h-8 w-8 items-center justify-center rounded-lg kt-transition hover:bg-black/10"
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
            className="flex h-8 w-8 items-center justify-center rounded-lg kt-transition hover:bg-black/10"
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
            onClick={() => onManageBook(book)}
            aria-label={`Opções de ${book.title}`}
            title="Opções do livro e capa"
            className="flex h-8 w-8 items-center justify-center rounded-lg kt-transition hover:bg-black/10"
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
      className="group relative flex flex-col rounded-xl border kt-transition"
      style={{
        padding: 'var(--kt-card-padding)',
        backgroundColor: 'var(--kt-surface)',
        borderColor: 'var(--kt-border)',
        width: layout === 'carrossel' ? 'var(--kt-cover-min-px)' : undefined,
        flexShrink: layout === 'carrossel' ? 0 : undefined,
      }}
    >
      <div className="relative mb-2.5">
        <button
          type="button"
          onClick={() => onOpen(book)}
          title={book.title}
          aria-label={`Abrir ${book.title}`}
          className="block w-full overflow-hidden rounded-lg border kt-transition group-hover:scale-[1.02]"
          style={{
            aspectRatio: '3 / 4',
            borderColor: 'var(--kt-border)',
            backgroundColor: 'var(--kt-surface-elevated)',
          }}
        >
          {book.coverDataUrl ? (
            <img
              src={book.coverDataUrl}
              alt={`Capa de ${book.title}`}
              className="h-full w-full object-cover"
              loading="lazy"
            />
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-3 text-center">
              <BookOpen size={24} strokeWidth={1.5} style={{ color: 'var(--kt-text-muted)' }} />
              <span className="line-clamp-3 text-xs" style={{ color: 'var(--kt-text-muted)' }}>
                {book.title}
              </span>
            </div>
          )}
        </button>

        {/* Ações discretas no canto superior da capa */}
        <div className="absolute top-1.5 right-1.5 flex items-center gap-1 opacity-0 kt-transition group-hover:opacity-100 focus-within:opacity-100">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onTogglePin(book);
            }}
            aria-label={book.isPinned ? `Desafixar ${book.title}` : `Fixar ${book.title}`}
            title={book.isPinned ? 'Desafixar' : 'Fixar'}
            className="flex h-7 w-7 items-center justify-center rounded-md border backdrop-blur-sm"
            style={{
              backgroundColor: 'var(--kt-surface)',
              borderColor: 'var(--kt-border)',
              color: book.isPinned ? 'var(--kt-accent)' : 'var(--kt-text)',
            }}
          >
            <Pin size={13} strokeWidth={1.75} />
          </button>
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
            className="flex h-7 w-7 items-center justify-center rounded-md border backdrop-blur-sm"
            style={{
              backgroundColor: 'var(--kt-surface)',
              borderColor: 'var(--kt-border)',
              color: book.isFavorite ? 'var(--kt-accent)' : 'var(--kt-text)',
            }}
          >
            <Star
              size={13}
              strokeWidth={1.75}
              fill={book.isFavorite ? 'currentColor' : 'none'}
            />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onManageBook(book);
            }}
            aria-label={`Opções de ${book.title}`}
            title="Opções do livro e capa"
            className="flex h-7 w-7 items-center justify-center rounded-md border backdrop-blur-sm"
            style={{
              backgroundColor: 'var(--kt-surface)',
              borderColor: 'var(--kt-border)',
              color: 'var(--kt-text)',
            }}
          >
            <MoreHorizontal size={13} strokeWidth={1.75} />
          </button>
        </div>

        {(book.isPinned || book.isFavorite) && (
          <div className="pointer-events-none absolute top-1.5 left-1.5 flex items-center gap-1 group-hover:opacity-0 kt-transition">
            {book.isPinned && (
              <span
                className="flex h-6 w-6 items-center justify-center rounded-md border"
                style={{
                  backgroundColor: 'var(--kt-surface)',
                  borderColor: 'var(--kt-border)',
                  color: 'var(--kt-accent)',
                }}
              >
                <Pin size={12} strokeWidth={1.75} />
              </span>
            )}
            {book.isFavorite && (
              <span
                className="flex h-6 w-6 items-center justify-center rounded-md border"
                style={{
                  backgroundColor: 'var(--kt-surface)',
                  borderColor: 'var(--kt-border)',
                  color: 'var(--kt-accent)',
                }}
              >
                <Star size={12} strokeWidth={1.75} fill="currentColor" />
              </span>
            )}
          </div>
        )}
      </div>

      {visibility.showTitle && (
        <div className="relative">
          <button
            type="button"
            onClick={() => onOpen(book)}
            title={book.title}
            className="block w-full text-left"
          >
            <div className="line-clamp-2 text-sm font-medium leading-snug">
              {book.title}
            </div>
          </button>
          {/* Revela título completo no hover para distinguir volumes com capas semelhantes */}
          <div
            role="tooltip"
            className="pointer-events-none absolute bottom-full left-0 z-30 mb-1.5 hidden w-60 rounded-lg border px-2.5 py-2 text-xs leading-snug shadow-lg group-hover:block"
            style={{
              backgroundColor: 'var(--kt-surface-elevated)',
              borderColor: 'var(--kt-border)',
              color: 'var(--kt-text)',
            }}
          >
            {book.title}
          </div>
        </div>
      )}

      {(visibility.showProgress || visibility.showLastRead) && (
        <div className="mt-auto pt-2 space-y-1.5">
          <div
            className="flex items-center gap-1.5 text-[11px] font-mono-tabular"
            style={{ color: 'var(--kt-text-muted)' }}
          >
            {visibility.showProgress && <span>{progress}%</span>}
            {visibility.showProgress && visibility.showLastRead && (
              <span aria-hidden="true">·</span>
            )}
            {visibility.showLastRead && <span className="truncate">{lastReadText}</span>}
          </div>

          {visibility.showProgress && (
            <div
              className="h-1 w-full overflow-hidden rounded-full"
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
        </div>
      )}
    </article>
  );
};
