import React, { useEffect } from 'react';
import {
  Eraser,
  Hand,
  Highlighter,
  Lasso,
  PenTool,
  Scissors,
  Type,
  Undo2,
  X,
} from 'lucide-react';
import type { DrawingTool } from '../types/ktava';

interface RadialToolMenuProps {
  position: { x: number; y: number } | null;
  activeTool: DrawingTool;
  canUndo: boolean;
  onSelectTool: (tool: DrawingTool) => void;
  onUndo: () => void;
  onClose: () => void;
}

export const RadialToolMenu: React.FC<RadialToolMenuProps> = ({
  position,
  activeTool,
  canUndo,
  onSelectTool,
  onUndo,
  onClose,
}) => {
  useEffect(() => {
    if (!position) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [position, onClose]);

  if (!position) return null;

  const items: Array<{
    id: string;
    label: string;
    icon: React.ReactNode;
    angleDeg: number;
    active?: boolean;
    disabled?: boolean;
    onClick: () => void;
  }> = [
    {
      id: 'pen',
      label: 'Caneta',
      icon: <PenTool size={15} strokeWidth={1.75} />,
      angleDeg: -90,
      active: activeTool === 'pen',
      onClick: () => {
        onSelectTool('pen');
        onClose();
      },
    },
    {
      id: 'highlighter',
      label: 'Marca-texto',
      icon: <Highlighter size={15} strokeWidth={1.75} />,
      angleDeg: -45,
      active: activeTool === 'highlighter',
      onClick: () => {
        onSelectTool('highlighter');
        onClose();
      },
    },
    {
      id: 'eraser',
      label: 'Borracha',
      icon: <Eraser size={15} strokeWidth={1.75} />,
      angleDeg: 0,
      active:
        activeTool === 'eraser-stroke' || activeTool === 'eraser-area',
      onClick: () => {
        onSelectTool('eraser-stroke');
        onClose();
      },
    },
    {
      id: 'clip',
      label: 'Recorte',
      icon: <Scissors size={15} strokeWidth={1.75} />,
      angleDeg: 45,
      active: activeTool === 'clip',
      onClick: () => {
        onSelectTool('clip');
        onClose();
      },
    },
    {
      id: 'text',
      label: 'Texto',
      icon: <Type size={15} strokeWidth={1.75} />,
      angleDeg: 90,
      active: activeTool === 'text',
      onClick: () => {
        onSelectTool('text');
        onClose();
      },
    },
    {
      id: 'lasso',
      label: 'Seleção',
      icon: <Lasso size={15} strokeWidth={1.75} />,
      angleDeg: 135,
      active: activeTool === 'lasso',
      onClick: () => {
        onSelectTool('lasso');
        onClose();
      },
    },
    {
      id: 'pan',
      label: 'Mover',
      icon: <Hand size={15} strokeWidth={1.75} />,
      angleDeg: 180,
      active: activeTool === 'pan',
      onClick: () => {
        onSelectTool('pan');
        onClose();
      },
    },
    {
      id: 'undo',
      label: 'Desfazer',
      icon: <Undo2 size={15} strokeWidth={1.75} />,
      angleDeg: 225,
      disabled: !canUndo,
      onClick: () => {
        onUndo();
        onClose();
      },
    },
  ];

  const radius = 70;
  const clampedX = Math.max(104, Math.min(window.innerWidth - 104, position.x));
  const clampedY = Math.max(104, Math.min(window.innerHeight - 104, position.y));

  return (
    <div
      className="fixed inset-0 z-50"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div
        role="menu"
        aria-label="Troca rápida de ferramenta"
        className="fixed"
        style={{
          left: `${clampedX}px`,
          top: `${clampedY}px`,
        }}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar menu radial"
          className="absolute flex h-9 w-9 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border shadow-md"
          style={{
            backgroundColor: 'var(--kt-surface)',
            borderColor: 'var(--kt-border)',
            color: 'var(--kt-text-muted)',
          }}
        >
          <X size={14} strokeWidth={1.75} />
        </button>

        {items.map((item) => {
          const rad = (item.angleDeg * Math.PI) / 180;
          const dx = Math.cos(rad) * radius;
          const dy = Math.sin(rad) * radius;
          return (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onClick={item.onClick}
              title={item.label}
              aria-label={item.label}
              className="absolute flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center rounded-full border shadow-lg disabled:opacity-35"
              style={{
                left: `${dx}px`,
                top: `${dy}px`,
                backgroundColor: item.active
                  ? 'var(--kt-accent)'
                  : 'var(--kt-surface-elevated)',
                borderColor: item.active
                  ? 'var(--kt-accent)'
                  : 'var(--kt-border)',
                color: item.active
                  ? 'var(--kt-accent-contrast)'
                  : 'var(--kt-text)',
              }}
            >
              {item.icon}
            </button>
          );
        })}
      </div>
    </div>
  );
};
