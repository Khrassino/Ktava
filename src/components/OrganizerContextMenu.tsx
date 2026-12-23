import React, { useEffect, useRef } from 'react';
import { FolderOpen, SlidersHorizontal, Trash2 } from 'lucide-react';
import type { CollectionRecord } from '../types/ktava';

interface OrganizerContextMenuProps {
  collection: CollectionRecord;
  x: number;
  y: number;
  onClose: () => void;
  onOpen: (collectionId: string) => void;
  onCustomize: (collection: CollectionRecord) => void;
  onDelete: (collectionId: string) => void;
}

export const OrganizerContextMenu: React.FC<OrganizerContextMenuProps> = ({
  collection,
  x,
  y,
  onClose,
  onOpen,
  onCustomize,
  onDelete,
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

  const menuW = 208;
  const menuH = 160;
  const clampedX = Math.max(12, Math.min(x, window.innerWidth - menuW - 12));
  const clampedY = Math.max(12, Math.min(y, window.innerHeight - menuH - 12));

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label={`Ações para ${collection.name}`}
      data-testid="organizer-context-menu"
      className="kt-modal-panel fixed z-[70] w-[208px] overflow-hidden rounded-xl border p-1.5 shadow-2xl backdrop-blur-md"
      style={{
        left: clampedX,
        top: clampedY,
        backgroundColor:
          'color-mix(in srgb, var(--kt-surface-elevated) 95%, transparent)',
        borderColor: 'var(--kt-border)',
        color: 'var(--kt-text)',
      }}
    >
      <div
        className="truncate px-2.5 py-1.5 text-[11px] font-medium"
        style={{ color: 'var(--kt-text-muted)' }}
      >
        {collection.name}
      </div>
      <div className="mb-1 h-px" style={{ backgroundColor: 'var(--kt-border)' }} />

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onClose();
          onOpen(collection.id);
        }}
        className="kt-sidebar-item flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium"
        style={{ color: 'var(--kt-text)' }}
      >
        <FolderOpen size={14} strokeWidth={1.75} style={{ color: 'var(--kt-accent)' }} />
        <span>Abrir</span>
      </button>

      <button
        type="button"
        role="menuitem"
        data-testid="organizer-menu-customize"
        onClick={() => {
          onClose();
          onCustomize(collection);
        }}
        className="kt-sidebar-item flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium"
        style={{ color: 'var(--kt-text)' }}
      >
        <SlidersHorizontal size={14} strokeWidth={1.75} />
        <span>Personalizar...</span>
      </button>

      <div className="my-1 h-px" style={{ backgroundColor: 'var(--kt-border)' }} />

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onClose();
          onDelete(collection.id);
        }}
        className="kt-sidebar-item flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-red-400"
      >
        <Trash2 size={14} strokeWidth={1.75} />
        <span>Apagar organizador</span>
      </button>
    </div>
  );
};
