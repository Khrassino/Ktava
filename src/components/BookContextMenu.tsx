import React, { useEffect, useRef } from 'react';
import {
  Archive,
  BookOpen,
  Check,
  Folder,
  Library,
  MoreHorizontal,
  Pin,
  Star,
  Trash2,
  ZoomIn,
} from 'lucide-react';
import {
  getOrganizerPalette,
  resolveOrganizerKind,
} from '../core/organizerStyle';
import type { BookRecord, CollectionRecord } from '../types/ktava';

interface BookContextMenuProps {
  book: BookRecord;
  collections?: CollectionRecord[];
  x: number;
  y: number;
  onClose: () => void;
  onInspect: (book: BookRecord) => void;
  onOpen: (book: BookRecord) => void;
  onToggleFavorite: (book: BookRecord) => void;
  onTogglePin: (book: BookRecord) => void;
  onManageBook: (book: BookRecord) => void;
  onRemoveBook?: (book: BookRecord) => void;
  onToggleCollection?: (book: BookRecord, collectionId: string) => void;
}

export const BookContextMenu: React.FC<BookContextMenuProps> = ({
  book,
  collections = [],
  x,
  y,
  onClose,
  onInspect,
  onOpen,
  onToggleFavorite,
  onTogglePin,
  onManageBook,
  onRemoveBook,
  onToggleCollection,
}) => {
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handlePointerDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const handleScroll = () => onClose();

    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleScroll, true);
    window.addEventListener('resize', handleScroll);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleScroll, true);
      window.removeEventListener('resize', handleScroll);
    };
  }, [onClose]);

  const showOrganizers = collections.length > 0 && Boolean(onToggleCollection);
  const menuW = 224;
  const menuH =
    220 +
    (onRemoveBook ? 44 : 0) +
    (showOrganizers ? Math.min(collections.length, 4) * 32 + 32 : 0);
  const clampedX = Math.max(12, Math.min(x, window.innerWidth - menuW - 12));
  const clampedY = Math.max(12, Math.min(y, window.innerHeight - menuH - 12));

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label={`Ações para ${book.title}`}
      data-testid="book-context-menu"
      className="kt-modal-panel fixed z-[70] w-[224px] overflow-hidden rounded-xl border p-1.5 shadow-2xl backdrop-blur-md"
      style={{
        left: clampedX,
        top: clampedY,
        backgroundColor: 'color-mix(in srgb, var(--kt-surface-elevated) 95%, transparent)',
        borderColor: 'var(--kt-border)',
        color: 'var(--kt-text)',
      }}
    >
      <div
        className="truncate px-2.5 py-1.5 text-[11px] font-medium"
        style={{ color: 'var(--kt-text-muted)' }}
      >
        {book.title}
      </div>
      <div
        className="mb-1 h-px"
        style={{ backgroundColor: 'var(--kt-border)' }}
      />

      <button
        type="button"
        role="menuitem"
        data-testid="context-menu-inspect"
        onClick={() => {
          onClose();
          onInspect(book);
        }}
        className="kt-sidebar-item flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-semibold"
        style={{ color: 'var(--kt-accent)' }}
      >
        <ZoomIn size={14} strokeWidth={2} />
        <span>Inspecionar</span>
      </button>

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onClose();
          onOpen(book);
        }}
        className="kt-sidebar-item flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium"
        style={{ color: 'var(--kt-text)' }}
      >
        <BookOpen size={14} strokeWidth={1.75} />
        <span>Abrir livro</span>
      </button>

      <div
        className="my-1 h-px"
        style={{ backgroundColor: 'var(--kt-border)' }}
      />

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onClose();
          onToggleFavorite(book);
        }}
        className="kt-sidebar-item flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium"
        style={{ color: 'var(--kt-text)' }}
      >
        <Star
          size={14}
          strokeWidth={1.75}
          fill={book.isFavorite ? 'currentColor' : 'none'}
          style={{ color: book.isFavorite ? 'var(--kt-accent)' : 'currentColor' }}
        />
        <span>{book.isFavorite ? 'Remover favorito' : 'Favoritar'}</span>
      </button>

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onClose();
          onTogglePin(book);
        }}
        className="kt-sidebar-item flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium"
        style={{ color: 'var(--kt-text)' }}
      >
        <Pin
          size={14}
          strokeWidth={1.75}
          style={{ color: book.isPinned ? 'var(--kt-accent)' : 'currentColor' }}
        />
        <span>{book.isPinned ? 'Desafixar' : 'Fixar no topo'}</span>
      </button>

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onClose();
          onManageBook(book);
        }}
        className="kt-sidebar-item flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium"
        style={{ color: 'var(--kt-text)' }}
      >
        <MoreHorizontal size={14} strokeWidth={1.75} />
        <span>Opções e capa...</span>
      </button>

      {showOrganizers && onToggleCollection && (
        <>
          <div
            className="my-1 h-px"
            style={{ backgroundColor: 'var(--kt-border)' }}
          />
          <div
            className="px-2.5 py-1 text-[10px] font-semibold tracking-wide uppercase"
            style={{ color: 'var(--kt-text-muted)' }}
          >
            Organizadores
          </div>
          <div className="max-h-36 space-y-0.5 overflow-y-auto">
            {collections.map((col) => {
              const inside = book.collectionIds.includes(col.id);
              const kind = resolveOrganizerKind(col.kind);
              const palette = getOrganizerPalette(col.palette);
              const Icon =
                kind === 'caixa' ? Archive : kind === 'box' ? Library : Folder;
              return (
                <button
                  key={col.id}
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={inside}
                  onClick={() => {
                    onToggleCollection(book, col.id);
                    onClose();
                  }}
                  className="kt-sidebar-item flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium"
                  style={{ color: 'var(--kt-text)' }}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <Icon
                      size={13}
                      strokeWidth={1.8}
                      className="shrink-0"
                      style={{ color: palette.base }}
                    />
                    <span className="truncate">{col.name}</span>
                  </span>
                  {inside && (
                    <Check
                      size={13}
                      strokeWidth={2.2}
                      style={{ color: 'var(--kt-accent)' }}
                    />
                  )}
                </button>
              );
            })}
          </div>
        </>
      )}

      {onRemoveBook && (
        <>
          <div
            className="my-1 h-px"
            style={{ backgroundColor: 'var(--kt-border)' }}
          />
          <button
            type="button"
            role="menuitem"
            data-testid="context-menu-remove"
            onClick={() => {
              onClose();
              onRemoveBook(book);
            }}
            className="kt-sidebar-item flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-red-400 hover:bg-red-500/10"
          >
            <Trash2 size={14} strokeWidth={1.75} />
            <span>Remover da biblioteca</span>
          </button>
        </>
      )}
    </div>
  );
};
