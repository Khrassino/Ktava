import React, { useEffect, useRef } from 'react';
import { BookOpen, MoreHorizontal, Pin, Star, ZoomIn } from 'lucide-react';
import type { BookRecord } from '../types/ktava';

interface BookContextMenuProps {
  book: BookRecord;
  x: number;
  y: number;
  onClose: () => void;
  onInspect: (book: BookRecord) => void;
  onOpen: (book: BookRecord) => void;
  onToggleFavorite: (book: BookRecord) => void;
  onTogglePin: (book: BookRecord) => void;
  onManageBook: (book: BookRecord) => void;
}

export const BookContextMenu: React.FC<BookContextMenuProps> = ({
  book,
  x,
  y,
  onClose,
  onInspect,
  onOpen,
  onToggleFavorite,
  onTogglePin,
  onManageBook,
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

  const menuW = 212;
  const menuH = 220;
  const clampedX = Math.max(12, Math.min(x, window.innerWidth - menuW - 12));
  const clampedY = Math.max(12, Math.min(y, window.innerHeight - menuH - 12));

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label={`Ações para ${book.title}`}
      data-testid="book-context-menu"
      className="kt-modal-panel fixed z-[70] w-[212px] overflow-hidden rounded-xl border p-1.5 shadow-2xl backdrop-blur-md"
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
    </div>
  );
};
