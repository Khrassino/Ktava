import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  Circle,
  Crosshair,
  Eraser,
  GripHorizontal,
  GripVertical,
  Hand,
  Highlighter,
  Lasso,
  LayoutTemplate,
  Loader2,
  Minus,
  MousePointer2,
  PenTool,
  Plus,
  Redo2,
  Save,
  Scissors,
  Sliders,
  Square,
  Trash2,
  Type,
  Undo2,
  X,
} from 'lucide-react';
import {
  AUTO_SAVE_INTERVAL_OPTIONS,
  formatAutoSaveIntervalLabel,
  resolveCursorColors,
} from '../core/annotations';
import {
  ANNOTATION_TOOLBAR_LAYOUTS,
  MARGIN_BACKGROUND_PRESETS,
} from '../core/themes';
import type {
  AnnotationToolbarLayout,
  DrawingCursorColorMode,
  DrawingCursorSettings,
  DrawingTool,
  MarginPattern,
  PenAndMarginSettings,
  PenPreset,
} from '../types/ktava';
import {
  DRAWING_CURSOR_STYLE_OPTIONS,
  DrawingCursorSvg,
} from './DrawingCursorSvg';
import { ToolbarLayoutPreviewSvg } from './ToolbarLayoutPreviewSvg';

export interface AnnotationToolbarProps {
  layout: AnnotationToolbarLayout;
  onChangeLayout: (layout: AnnotationToolbarLayout) => void;
  anchorSide?: 'left' | 'right';
  isSplitMode?: boolean;
  splitRatio?: number;
  activeTool: DrawingTool;
  penSettings: PenAndMarginSettings;
  accentColor: string;
  leftMarginRatio: number;
  rightMarginRatio: number;
  marginPattern: MarginPattern;
  marginBackgroundColor: string;
  canUndo: boolean;
  canRedo: boolean;
  hasSelection: boolean;
  hasUnsavedChanges: boolean;
  saveStatus?: 'saved' | 'pending' | 'saving' | 'error';
  lastSavedAt: number | null;
  onSelectTool: (tool: DrawingTool) => void;
  onSelectPreset: (index: 0 | 1 | 2) => void;
  onUpdatePreset: (index: 0 | 1 | 2, patch: Partial<PenPreset>) => void;
  onUpdatePenSettings: (patch: Partial<PenAndMarginSettings>) => void;
  onUpdateBookMargins: (patch: {
    leftMarginRatio?: number;
    rightMarginRatio?: number;
    marginPattern?: MarginPattern;
    marginBackgroundColor?: string;
  }) => void;
  onSaveNow: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onDeleteSelection: () => void;
  onOpenPenTest: () => void;
  onOverlayOpenChange?: (isOpen: boolean) => void;
}

type OpenPopover =
  | null
  | { kind: 'preset'; index: 0 | 1 | 2 }
  | { kind: 'penMenu' }
  | { kind: 'highlighter' }
  | { kind: 'shapes' }
  | { kind: 'eraser' }
  | { kind: 'margin' }
  | { kind: 'cursor' }
  | { kind: 'save' }
  | { kind: 'more' }
  | { kind: 'layout' };

const PEN_COLOR_SWATCHES = [
  { label: 'Automática', value: 'auto' },
  { label: 'Âmbar', value: '#C47F2C' },
  { label: 'Rubrica', value: '#C44536' },
  { label: 'Azul', value: '#2F6DA3' },
  { label: 'Verde', value: '#3F7D58' },
  { label: 'Roxo', value: '#7B527A' },
];

const INLINE_PEN_SWATCHES = [
  { label: 'Automática', value: 'auto' },
  { label: 'Âmbar', value: '#C47F2C' },
  { label: 'Rubrica', value: '#C44536' },
  { label: 'Azul', value: '#2F6DA3' },
  { label: 'Verde', value: '#3F7D58' },
];

const HIGHLIGHTER_COLOR_SWATCHES = [
  { label: 'Amarelo', value: '#EAB308' },
  { label: 'Verde', value: '#22C55E' },
  { label: 'Azul', value: '#38BDF8' },
  { label: 'Rosa', value: '#EC4899' },
  { label: 'Laranja', value: '#F97316' },
  { label: 'Roxo', value: '#A855F7' },
];

const COMPACT_BTN_CLASS =
  'kt-btn flex h-7 shrink-0 items-center gap-1.5 rounded-md border px-2 text-xs font-medium whitespace-nowrap';

const COMPACT_ICON_BTN_CLASS =
  'kt-btn flex h-7 w-7 shrink-0 items-center justify-center rounded-md border';

const DOCK_BTN_CLASS =
  'kt-btn flex w-full items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs font-medium whitespace-nowrap';

const POPOVER_BASE_CLASS =
  'kt-modal-panel cursor-default rounded-xl border p-3.5 shadow-2xl';

function getToolButtonStyle(isActive: boolean): React.CSSProperties {
  return {
    borderColor: isActive ? 'var(--kt-accent)' : 'transparent',
    backgroundColor: isActive
      ? 'color-mix(in srgb, var(--kt-accent) 16%, transparent)'
      : 'transparent',
    color: isActive ? 'var(--kt-text)' : 'var(--kt-text)',
  };
}

function getLightButtonStyle(isActive: boolean): React.CSSProperties {
  return {
    borderColor: isActive ? 'var(--kt-accent)' : 'var(--kt-border)',
    backgroundColor: isActive
      ? 'color-mix(in srgb, var(--kt-accent) 15%, transparent)'
      : 'transparent',
    color: 'var(--kt-text)',
  };
}

function formatThickness(value: number): string {
  return Number.isInteger(value) ? `${value}px` : `${value.toFixed(1)}px`;
}

export const AnnotationToolbar: React.FC<AnnotationToolbarProps> = ({
  layout,
  onChangeLayout,
  anchorSide = 'left',
  isSplitMode = false,
  splitRatio = 0.5,
  activeTool,
  penSettings,
  accentColor,
  leftMarginRatio,
  rightMarginRatio,
  marginPattern,
  marginBackgroundColor,
  canUndo,
  canRedo,
  hasSelection,
  hasUnsavedChanges,
  saveStatus: saveStatusProp,
  lastSavedAt,
  onSelectTool,
  onSelectPreset,
  onUpdatePreset,
  onUpdatePenSettings,
  onUpdateBookMargins,
  onSaveNow,
  onUndo,
  onRedo,
  onDeleteSelection,
  onOpenPenTest,
  onOverlayOpenChange,
}) => {
  const [openPopover, setOpenPopover] = useState<OpenPopover>(null);

  const stageOverlayRef = useRef<HTMLDivElement | null>(null);
  const dockElRef = useRef<HTMLElement | null>(null);
  const pillOuterRef = useRef<HTMLDivElement | null>(null);

  const readSavedOffset = (key: string): { x: number; y: number } | null => {
    try {
      const raw = window.localStorage.getItem(key);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as { x?: unknown; y?: unknown };
      if (
        typeof parsed.x === 'number' &&
        Number.isFinite(parsed.x) &&
        typeof parsed.y === 'number' &&
        Number.isFinite(parsed.y)
      ) {
        return { x: parsed.x, y: parsed.y };
      }
      return null;
    } catch {
      return null;
    }
  };

  const persistOffset = (key: string, value: { x: number; y: number } | null) => {
    try {
      if (!value) {
        window.localStorage.removeItem(key);
      } else {
        window.localStorage.setItem(key, JSON.stringify(value));
      }
    } catch {
      // Ignora erro de quota/acesso ao localStorage
    }
  };

  const [dockPos, setDockPos] = useState<{ x: number; y: number } | null>(() =>
    readSavedOffset('ktava:floating-dock-pos'),
  );
  const [pillPos, setPillPos] = useState<{ x: number; y: number } | null>(() =>
    readSavedOffset('ktava:floating-pill-pos'),
  );
  const [draggingTarget, setDraggingTarget] = useState<'dock' | 'pill' | null>(null);
  const [dockFlyoutFlipLeft, setDockFlyoutFlipLeft] = useState(false);

  const startFloatingDrag = (
    target: 'dock' | 'pill',
    event: React.PointerEvent<HTMLElement>,
  ) => {
    if (event.button !== 0) return;
    const container = stageOverlayRef.current;
    const panel = target === 'dock' ? dockElRef.current : pillOuterRef.current;
    if (!container || !panel) return;

    event.preventDefault();
    event.stopPropagation();

    const containerRect = container.getBoundingClientRect();
    const panelRect = panel.getBoundingClientRect();
    const startOffsetX = panelRect.left - containerRect.left;
    const startOffsetY = panelRect.top - containerRect.top;
    const grabOffsetX = event.clientX - panelRect.left;
    const grabOffsetY = event.clientY - panelRect.top;
    const pad = 8;

    const handleEl = event.currentTarget;
    handleEl.setPointerCapture?.(event.pointerId);
    setDraggingTarget(target);

    let latest = { x: startOffsetX, y: startOffsetY };

    const updateFlip = (nextX: number, panelWidth: number) => {
      if (target === 'dock') {
        const center = nextX + panelWidth / 2;
        setDockFlyoutFlipLeft(center > containerRect.width * 0.58);
      }
    };

    const handleMove = (moveEvent: PointerEvent) => {
      const cRect = container.getBoundingClientRect();
      const pRect = panel.getBoundingClientRect();
      const maxX = Math.max(pad, cRect.width - pRect.width - pad);
      const maxY = Math.max(pad, cRect.height - pRect.height - pad);
      const nextX = Math.round(
        Math.max(pad, Math.min(maxX, moveEvent.clientX - cRect.left - grabOffsetX)),
      );
      const nextY = Math.round(
        Math.max(pad, Math.min(maxY, moveEvent.clientY - cRect.top - grabOffsetY)),
      );
      latest = { x: nextX, y: nextY };
      if (target === 'dock') {
        setDockPos(latest);
        updateFlip(nextX, pRect.width);
      } else {
        setPillPos(latest);
      }
    };

    const handleUp = () => {
      handleEl.removeEventListener('pointermove', handleMove);
      handleEl.removeEventListener('pointerup', handleUp);
      handleEl.removeEventListener('pointercancel', handleUp);
      setDraggingTarget(null);
      persistOffset(
        target === 'dock' ? 'ktava:floating-dock-pos' : 'ktava:floating-pill-pos',
        latest,
      );
    };

    handleEl.addEventListener('pointermove', handleMove);
    handleEl.addEventListener('pointerup', handleUp);
    handleEl.addEventListener('pointercancel', handleUp);
  };

  useEffect(() => {
    if (layout !== 'contextual') return;
    const clampToStage = () => {
      const container = stageOverlayRef.current;
      if (!container) return;
      const cRect = container.getBoundingClientRect();
      const pad = 8;

      if (dockElRef.current) {
        const pRect = dockElRef.current.getBoundingClientRect();
        const maxX = Math.max(pad, cRect.width - pRect.width - pad);
        const maxY = Math.max(pad, cRect.height - pRect.height - pad);
        const currentCenter = pRect.left - cRect.left + pRect.width / 2;
        setDockFlyoutFlipLeft(currentCenter > cRect.width * 0.58);
        setDockPos((prev) => {
          if (!prev) return prev;
          const clamped = {
            x: Math.round(Math.max(pad, Math.min(maxX, prev.x))),
            y: Math.round(Math.max(pad, Math.min(maxY, prev.y))),
          };
          if (clamped.x === prev.x && clamped.y === prev.y) return prev;
          return clamped;
        });
      }

      if (pillOuterRef.current) {
        const pRect = pillOuterRef.current.getBoundingClientRect();
        const maxX = Math.max(pad, cRect.width - pRect.width - pad);
        const maxY = Math.max(pad, cRect.height - pRect.height - pad);
        setPillPos((prev) => {
          if (!prev) return prev;
          const clamped = {
            x: Math.round(Math.max(pad, Math.min(maxX, prev.x))),
            y: Math.round(Math.max(pad, Math.min(maxY, prev.y))),
          };
          if (clamped.x === prev.x && clamped.y === prev.y) return prev;
          return clamped;
        });
      }
    };

    const rafId = window.requestAnimationFrame(clampToStage);
    window.addEventListener('resize', clampToStage);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', clampToStage);
    };
  }, [layout, isSplitMode, anchorSide, dockPos !== null, pillPos !== null]);

  const anyPopoverOpen = openPopover !== null;

  useEffect(() => {
    onOverlayOpenChange?.(anyPopoverOpen);
  }, [anyPopoverOpen, onOverlayOpenChange]);

  useEffect(() => {
    if (!anyPopoverOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpenPopover(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [anyPopoverOpen]);

  // Close open popover whenever layout switches so anchored panels stay aligned.
  useEffect(() => {
    setOpenPopover(null);
  }, [layout]);

  const closeAll = () => setOpenPopover(null);

  const togglePopover = (next: Exclude<OpenPopover, null>) => {
    setOpenPopover((prev) => {
      if (!prev) return next;
      if (prev.kind === 'preset' && next.kind === 'preset') {
        return prev.index === next.index ? null : next;
      }
      return prev.kind === next.kind ? null : next;
    });
  };

  const updateCursorSettings = (patch: Partial<DrawingCursorSettings>) => {
    onUpdatePenSettings({
      cursor: {
        ...penSettings.cursor,
        ...patch,
      },
    });
  };

  const activePresetIdx = penSettings.activePresetIndex;
  const activePreset = penSettings.penPresets[activePresetIdx];
  const isEraser =
    activeTool === 'eraser-stroke' || activeTool === 'eraser-area';
  const isShape =
    activeTool === 'line' || activeTool === 'rect' || activeTool === 'ellipse';
  const isHighlighter = activeTool === 'highlighter';

  const activeStrokeColor = isHighlighter
    ? penSettings.highlighterColor
    : activePreset.color;

  const activeSwatchCss =
    activeStrokeColor === 'auto' ? 'var(--kt-text)' : activeStrokeColor;

  const lightPreviewCursor = resolveCursorColors(
    penSettings.cursor,
    '#FFFFFF',
    accentColor,
  );
  const darkPreviewCursor = resolveCursorColors(
    penSettings.cursor,
    '#1A1A1D',
    accentColor,
  );

  const effectiveSaveStatus =
    saveStatusProp ?? (hasUnsavedChanges ? 'pending' : 'saved');
  const saveTooltip =
    effectiveSaveStatus === 'error'
      ? 'Erro ao salvar alterações localmente — clique para tentar novamente ou configurar'
      : effectiveSaveStatus === 'saving'
        ? 'Salvando alterações localmente…'
        : effectiveSaveStatus === 'pending'
          ? `Alterações pendentes (${formatAutoSaveIntervalLabel(penSettings.autoSaveInterval)}) — clique para salvar ou configurar`
          : `Salvo localmente (${formatAutoSaveIntervalLabel(penSettings.autoSaveInterval)}) — clique para configurar`;

  const handleStepThickness = (delta: number) => {
    if (isEraser) {
      const next = Math.max(4, Math.min(44, penSettings.eraserRadius + delta * 2));
      onUpdatePenSettings({ eraserRadius: next });
      return;
    }
    if (isHighlighter) {
      const next = Math.max(
        6,
        Math.min(36, Math.round(penSettings.highlighterWidth + delta * 2)),
      );
      onUpdatePenSettings({ highlighterWidth: next });
      return;
    }
    const next = Math.max(
      1,
      Math.min(10, Math.round((activePreset.width + delta * 0.5) * 2) / 2),
    );
    onUpdatePreset(activePresetIdx, { width: next });
  };

  const currentThicknessLabel = isEraser
    ? `${penSettings.eraserRadius}px`
    : isHighlighter
      ? formatThickness(penSettings.highlighterWidth)
      : formatThickness(activePreset.width);

  const thicknessPrefix = isEraser ? 'Raio' : 'Espessura';

  const canDecreaseThickness = isEraser
    ? penSettings.eraserRadius > 4
    : isHighlighter
      ? penSettings.highlighterWidth > 6
      : activePreset.width > 1;

  const canIncreaseThickness = isEraser
    ? penSettings.eraserRadius < 44
    : isHighlighter
      ? penSettings.highlighterWidth < 36
      : activePreset.width < 10;

  // ============================================================================
  // Shared Popover Bodies
  // ============================================================================

  const renderPresetEditor = (presetIdx: 0 | 1 | 2) => {
    const preset = penSettings.penPresets[presetIdx];
    return (
      <div
        className={`${POPOVER_BASE_CLASS} w-64 space-y-3`}
        style={{
          backgroundColor: 'var(--kt-surface)',
          borderColor: 'var(--kt-border)',
        }}
      >
        <div className="flex items-center justify-between text-xs font-semibold">
          <span>{preset.label}</span>
          <button
            type="button"
            onClick={closeAll}
            aria-label="Fechar edição de caneta"
            className="kt-btn flex h-6 w-6 items-center justify-center rounded-md border border-transparent"
          >
            <X size={13} />
          </button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {PEN_COLOR_SWATCHES.map((sw) => {
            const active = preset.color === sw.value;
            return (
              <button
                key={sw.value}
                type="button"
                onClick={() => onUpdatePreset(presetIdx, { color: sw.value })}
                title={sw.label}
                className="kt-option flex items-center gap-1 rounded-md border px-2 py-1 text-[11px]"
                style={{
                  borderColor: active ? 'var(--kt-accent)' : 'var(--kt-border)',
                  backgroundColor: active
                    ? 'var(--kt-accent-soft)'
                    : 'transparent',
                }}
              >
                <span
                  className="h-2.5 w-2.5 rounded-full border"
                  style={{
                    backgroundColor:
                      sw.value === 'auto' ? 'var(--kt-text)' : sw.value,
                    borderColor: 'var(--kt-border)',
                  }}
                />
                <span>{sw.label}</span>
              </button>
            );
          })}
        </div>
        <label className="block space-y-1 text-xs">
          <div className="flex justify-between">
            <span style={{ color: 'var(--kt-text-muted)' }}>Espessura</span>
            <span className="font-mono-tabular">
              {preset.width.toFixed(1)}px
            </span>
          </div>
          <input
            type="range"
            min={1}
            max={10}
            step={0.5}
            value={preset.width}
            onChange={(e) =>
              onUpdatePreset(presetIdx, { width: Number(e.target.value) })
            }
            className="w-full accent-[var(--kt-accent)]"
          />
        </label>
      </div>
    );
  };

  const renderPenMenu = () => (
    <div
      className={`${POPOVER_BASE_CLASS} w-64 space-y-3`}
      style={{
        backgroundColor: 'var(--kt-surface)',
        borderColor: 'var(--kt-border)',
      }}
    >
      <div className="flex items-center justify-between text-xs font-semibold">
        <span>Canetas</span>
        <button
          type="button"
          onClick={closeAll}
          aria-label="Fechar menu de canetas"
          className="kt-btn flex h-6 w-6 items-center justify-center rounded-md border border-transparent"
        >
          <X size={13} />
        </button>
      </div>

      <div className="space-y-1.5">
        {penSettings.penPresets.map((preset, idx) => {
          const pIdx = idx as 0 | 1 | 2;
          const active = activePresetIdx === pIdx;
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => {
                onSelectPreset(pIdx);
                onSelectTool('pen');
              }}
              aria-pressed={active && activeTool === 'pen'}
              className="kt-option flex w-full items-center justify-between rounded-lg border px-2.5 py-2 text-xs"
              style={{
                borderColor: active ? 'var(--kt-accent)' : 'var(--kt-border)',
                backgroundColor: active
                  ? 'var(--kt-accent-soft)'
                  : 'transparent',
              }}
            >
              <span className="flex items-center gap-2">
                <span
                  className="h-3 w-3 rounded-full border"
                  style={{
                    backgroundColor:
                      preset.color === 'auto' ? 'var(--kt-text)' : preset.color,
                    borderColor: 'var(--kt-border)',
                  }}
                />
                <span className="font-medium">{preset.label}</span>
              </span>
              <span
                className="font-mono-tabular text-[11px]"
                style={{ color: 'var(--kt-text-muted)' }}
              >
                {formatThickness(preset.width)}
              </span>
            </button>
          );
        })}
      </div>

      <div
        className="space-y-2.5 border-t pt-2.5"
        style={{ borderColor: 'var(--kt-border)' }}
      >
        <div className="flex flex-wrap gap-1.5">
          {PEN_COLOR_SWATCHES.map((sw) => {
            const active = activePreset.color === sw.value;
            return (
              <button
                key={sw.value}
                type="button"
                onClick={() => onUpdatePreset(activePresetIdx, { color: sw.value })}
                title={sw.label}
                aria-label={`Cor ${sw.label}`}
                aria-pressed={active}
                className="kt-btn flex h-6 w-6 items-center justify-center rounded-full border p-0.5"
                style={{
                  borderColor: active ? 'var(--kt-accent)' : 'var(--kt-border)',
                  boxShadow: active ? '0 0 0 1px var(--kt-accent)' : undefined,
                }}
              >
                <span
                  className="h-full w-full rounded-full"
                  style={{
                    backgroundColor:
                      sw.value === 'auto' ? 'var(--kt-text)' : sw.value,
                  }}
                />
              </button>
            );
          })}
        </div>

        <label className="block space-y-1 text-xs">
          <div className="flex justify-between">
            <span style={{ color: 'var(--kt-text-muted)' }}>Espessura</span>
            <span className="font-mono-tabular">
              {activePreset.width.toFixed(1)}px
            </span>
          </div>
          <input
            type="range"
            min={1}
            max={10}
            step={0.5}
            value={activePreset.width}
            onChange={(e) =>
              onUpdatePreset(activePresetIdx, { width: Number(e.target.value) })
            }
            className="w-full accent-[var(--kt-accent)]"
          />
        </label>
      </div>
    </div>
  );

  const renderShapesMenu = () => (
    <div
      className={`${POPOVER_BASE_CLASS} w-48 space-y-1.5`}
      style={{
        backgroundColor: 'var(--kt-surface)',
        borderColor: 'var(--kt-border)',
      }}
    >
      <div className="flex items-center justify-between pb-1 text-xs font-semibold">
        <span>Formas</span>
        <button
          type="button"
          onClick={closeAll}
          aria-label="Fechar formas"
          className="kt-btn flex h-6 w-6 items-center justify-center rounded-md border border-transparent"
        >
          <X size={13} />
        </button>
      </div>
      {(
        [
          {
            id: 'rect' as DrawingTool,
            label: 'Retângulo',
            icon: <Square size={14} strokeWidth={1.75} />,
          },
          {
            id: 'ellipse' as DrawingTool,
            label: 'Elipse',
            icon: <Circle size={14} strokeWidth={1.75} />,
          },
          {
            id: 'line' as DrawingTool,
            label: 'Linha reta',
            icon: <Minus size={14} strokeWidth={1.75} className="-rotate-45" />,
          },
        ]
      ).map((item) => {
        const active = activeTool === item.id;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => {
              onSelectTool(item.id);
              closeAll();
            }}
            aria-pressed={active}
            className="kt-option flex w-full items-center gap-2 rounded-lg border px-2.5 py-2 text-xs font-medium"
            style={{
              borderColor: active ? 'var(--kt-accent)' : 'var(--kt-border)',
              backgroundColor: active
                ? 'var(--kt-accent-soft)'
                : 'transparent',
            }}
          >
            {item.icon}
            <span>{item.label}</span>
          </button>
        );
      })}
    </div>
  );

  const renderHighlighterMenu = () => {
    const isCustomColor = !HIGHLIGHTER_COLOR_SWATCHES.some(
      (sw) => sw.value.toLowerCase() === penSettings.highlighterColor.toLowerCase(),
    );
    return (
      <div
        data-testid="toolbar-highlighter-popover"
        className={`${POPOVER_BASE_CLASS} w-64 space-y-3`}
        style={{
          backgroundColor: 'var(--kt-surface)',
          borderColor: 'var(--kt-border)',
        }}
      >
        <div className="flex items-center justify-between text-xs font-semibold">
          <span>Marca-texto</span>
          <button
            type="button"
            onClick={closeAll}
            aria-label="Fechar opções do marca-texto"
            className="kt-btn flex h-6 w-6 items-center justify-center rounded-md border border-transparent"
          >
            <X size={13} />
          </button>
        </div>

        {/* Pré-visualização em papel claro e escuro */}
        <div className="grid grid-cols-2 gap-2">
          <div
            className="flex h-12 items-center justify-center rounded-lg border px-2"
            style={{ backgroundColor: '#FFFFFF', borderColor: 'var(--kt-border)' }}
          >
            <div
              className="w-full rounded-full"
              style={{
                height: `${Math.min(28, Math.max(6, penSettings.highlighterWidth * 0.85))}px`,
                backgroundColor: penSettings.highlighterColor,
                opacity: 0.48,
              }}
            />
          </div>
          <div
            className="flex h-12 items-center justify-center rounded-lg border px-2"
            style={{ backgroundColor: '#1A1A1D', borderColor: 'var(--kt-border)' }}
          >
            <div
              className="w-full rounded-full"
              style={{
                height: `${Math.min(28, Math.max(6, penSettings.highlighterWidth * 0.85))}px`,
                backgroundColor: penSettings.highlighterColor,
                opacity: 0.48,
              }}
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <span className="text-[11px]" style={{ color: 'var(--kt-text-muted)' }}>
            Cor
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {HIGHLIGHTER_COLOR_SWATCHES.map((sw) => {
              const active =
                penSettings.highlighterColor.toLowerCase() === sw.value.toLowerCase();
              return (
                <button
                  key={sw.value}
                  type="button"
                  title={sw.label}
                  aria-label={`Cor do marca-texto ${sw.label}`}
                  aria-pressed={active}
                  onClick={() => onUpdatePenSettings({ highlighterColor: sw.value })}
                  className="kt-transition flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-full border p-[2px] hover:scale-110"
                  style={{
                    borderColor: active ? 'var(--kt-accent)' : 'var(--kt-border)',
                    boxShadow: active ? '0 0 0 1px var(--kt-accent)' : undefined,
                  }}
                >
                  <span
                    className="h-full w-full rounded-full"
                    style={{ backgroundColor: sw.value }}
                  />
                </button>
              );
            })}
            <label
              title="Escolher outra cor"
              className="kt-option flex h-6 cursor-pointer items-center gap-1 rounded-full border px-2 text-[10.5px] font-medium"
              style={{
                borderColor: isCustomColor ? 'var(--kt-accent)' : 'var(--kt-border)',
              }}
            >
              <input
                type="color"
                aria-label="Cor personalizada do marca-texto"
                value={
                  penSettings.highlighterColor.startsWith('#')
                    ? penSettings.highlighterColor
                    : '#EAB308'
                }
                onChange={(e) =>
                  onUpdatePenSettings({ highlighterColor: e.target.value })
                }
                className="h-3.5 w-4 cursor-pointer border-0 bg-transparent p-0"
              />
              <span>Outra</span>
            </label>
          </div>
        </div>

        <div className="space-y-1.5">
          <span className="text-[11px]" style={{ color: 'var(--kt-text-muted)' }}>
            Espessuras rápidas
          </span>
          <div className="grid grid-cols-4 gap-1.5">
            {[10, 16, 22, 30].map((width) => {
              const active = Math.round(penSettings.highlighterWidth) === width;
              return (
                <button
                  key={width}
                  type="button"
                  onClick={() => onUpdatePenSettings({ highlighterWidth: width })}
                  aria-pressed={active}
                  className="kt-option rounded-md border py-1 font-mono-tabular text-[11px] font-medium"
                  style={{
                    borderColor: active ? 'var(--kt-accent)' : 'var(--kt-border)',
                    backgroundColor: active ? 'var(--kt-accent-soft)' : 'transparent',
                  }}
                >
                  {width}px
                </button>
              );
            })}
          </div>
        </div>

        <label className="block space-y-1 text-xs">
          <div className="flex justify-between">
            <span style={{ color: 'var(--kt-text-muted)' }}>Espessura</span>
            <span className="font-mono-tabular">
              {formatThickness(penSettings.highlighterWidth)}
            </span>
          </div>
          <input
            type="range"
            aria-label="Espessura do marca-texto"
            min={6}
            max={36}
            step={2}
            value={penSettings.highlighterWidth}
            onChange={(e) =>
              onUpdatePenSettings({ highlighterWidth: Number(e.target.value) })
            }
            className="w-full accent-[var(--kt-accent)]"
          />
        </label>
      </div>
    );
  };

  const renderEraserPopover = () => (
    <div
      className={`${POPOVER_BASE_CLASS} w-64 space-y-3`}
      style={{
        backgroundColor: 'var(--kt-surface)',
        borderColor: 'var(--kt-border)',
      }}
    >
      <div className="flex items-center justify-between text-xs font-semibold">
        <span>Borracha</span>
        <button
          type="button"
          onClick={closeAll}
          aria-label="Fechar opções da borracha"
          className="kt-btn flex h-6 w-6 items-center justify-center rounded-md border border-transparent"
        >
          <X size={13} />
        </button>
      </div>

      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          onClick={() => onSelectTool('eraser-stroke')}
          aria-pressed={activeTool === 'eraser-stroke'}
          className="kt-option rounded-md border py-1.5 text-xs font-medium"
          style={{
            borderColor:
              activeTool === 'eraser-stroke'
                ? 'var(--kt-accent)'
                : 'var(--kt-border)',
            backgroundColor:
              activeTool === 'eraser-stroke'
                ? 'var(--kt-accent-soft)'
                : 'transparent',
          }}
        >
          Por traço
        </button>
        <button
          type="button"
          onClick={() => onSelectTool('eraser-area')}
          aria-pressed={activeTool === 'eraser-area'}
          className="kt-option rounded-md border py-1.5 text-xs font-medium"
          style={{
            borderColor:
              activeTool === 'eraser-area'
                ? 'var(--kt-accent)'
                : 'var(--kt-border)',
            backgroundColor:
              activeTool === 'eraser-area'
                ? 'var(--kt-accent-soft)'
                : 'transparent',
          }}
        >
          Por área
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div
          className="flex h-16 items-center justify-center overflow-hidden rounded-lg border"
          style={{ backgroundColor: '#FFFFFF', borderColor: 'var(--kt-border)' }}
        >
          <DrawingCursorSvg
            variant="eraser"
            cursorStyle={penSettings.cursor.style}
            size={Math.min(56, penSettings.eraserRadius * 1.8)}
            thickness={penSettings.cursor.thickness}
            fg={lightPreviewCursor.fg}
            halo={lightPreviewCursor.halo}
          />
        </div>
        <div
          className="flex h-16 items-center justify-center overflow-hidden rounded-lg border"
          style={{ backgroundColor: '#1A1A1D', borderColor: 'var(--kt-border)' }}
        >
          <DrawingCursorSvg
            variant="eraser"
            cursorStyle={penSettings.cursor.style}
            size={Math.min(56, penSettings.eraserRadius * 1.8)}
            thickness={penSettings.cursor.thickness}
            fg={darkPreviewCursor.fg}
            halo={darkPreviewCursor.halo}
          />
        </div>
      </div>

      <div className="grid grid-cols-4 gap-1.5">
        {[8, 14, 24, 36].map((radius) => {
          const active = penSettings.eraserRadius === radius;
          return (
            <button
              key={radius}
              type="button"
              onClick={() => onUpdatePenSettings({ eraserRadius: radius })}
              aria-pressed={active}
              className="kt-option rounded-md border py-1 font-mono-tabular text-[11px] font-medium"
              style={{
                borderColor: active ? 'var(--kt-accent)' : 'var(--kt-border)',
                backgroundColor: active
                  ? 'var(--kt-accent-soft)'
                  : 'transparent',
              }}
            >
              {radius}px
            </button>
          );
        })}
      </div>

      <label className="block space-y-1 text-xs">
        <div className="flex justify-between">
          <span style={{ color: 'var(--kt-text-muted)' }}>Raio</span>
          <span className="font-mono-tabular">
            {penSettings.eraserRadius}px
          </span>
        </div>
        <input
          type="range"
          aria-label="Raio da borracha"
          min={4}
          max={44}
          step={2}
          value={penSettings.eraserRadius}
          onChange={(e) =>
            onUpdatePenSettings({ eraserRadius: Number(e.target.value) })
          }
          className="w-full accent-[var(--kt-accent)]"
        />
      </label>
    </div>
  );

  const renderCursorPopover = () => (
    <div
      className={`${POPOVER_BASE_CLASS} max-h-[75vh] w-80 space-y-3.5 overflow-y-auto p-4`}
      style={{
        backgroundColor: 'var(--kt-surface)',
        borderColor: 'var(--kt-border)',
      }}
    >
      <div className="flex items-center justify-between text-xs font-semibold">
        <span>Ponteiro de desenho</span>
        <button
          type="button"
          onClick={closeAll}
          aria-label="Fechar ajustes do ponteiro"
          className="kt-btn flex h-6 w-6 items-center justify-center rounded-md border border-transparent"
        >
          <X size={13} />
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div
          className="flex h-14 flex-col items-center justify-center rounded-lg border"
          style={{ backgroundColor: '#FFFFFF', borderColor: 'var(--kt-border)' }}
        >
          <DrawingCursorSvg
            cursorStyle={penSettings.cursor.style}
            size={Math.min(34, penSettings.cursor.size)}
            thickness={penSettings.cursor.thickness}
            fg={lightPreviewCursor.fg}
            halo={lightPreviewCursor.halo}
          />
        </div>
        <div
          className="flex h-14 flex-col items-center justify-center rounded-lg border"
          style={{ backgroundColor: '#1A1A1D', borderColor: 'var(--kt-border)' }}
        >
          <DrawingCursorSvg
            cursorStyle={penSettings.cursor.style}
            size={Math.min(34, penSettings.cursor.size)}
            thickness={penSettings.cursor.thickness}
            fg={darkPreviewCursor.fg}
            halo={darkPreviewCursor.halo}
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <span className="text-[11px]" style={{ color: 'var(--kt-text-muted)' }}>
          Formato
        </span>
        <div className="grid grid-cols-2 gap-1.5">
          {DRAWING_CURSOR_STYLE_OPTIONS.map((opt) => {
            const active = penSettings.cursor.style === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => updateCursorSettings({ style: opt.id })}
                aria-pressed={active}
                className="kt-option rounded-md border px-2 py-1.5 text-xs font-medium"
                style={{
                  borderColor: active ? 'var(--kt-accent)' : 'var(--kt-border)',
                  backgroundColor: active
                    ? 'var(--kt-accent-soft)'
                    : 'transparent',
                }}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      <label className="block space-y-1 text-xs">
        <div className="flex justify-between">
          <span style={{ color: 'var(--kt-text-muted)' }}>Tamanho</span>
          <span className="font-mono-tabular">
            {penSettings.cursor.size}px
          </span>
        </div>
        <input
          type="range"
          min={8}
          max={44}
          step={2}
          value={penSettings.cursor.size}
          onChange={(e) =>
            updateCursorSettings({ size: Number(e.target.value) })
          }
          className="w-full accent-[var(--kt-accent)]"
        />
      </label>

      <label className="block space-y-1 text-xs">
        <div className="flex justify-between">
          <span style={{ color: 'var(--kt-text-muted)' }}>Espessura</span>
          <span className="font-mono-tabular">
            {penSettings.cursor.thickness.toFixed(2).replace(/\.00$/, '')}px
          </span>
        </div>
        <input
          type="range"
          min={1}
          max={4}
          step={0.25}
          value={penSettings.cursor.thickness}
          onChange={(e) =>
            updateCursorSettings({ thickness: Number(e.target.value) })
          }
          className="w-full accent-[var(--kt-accent)]"
        />
      </label>

      <div
        className="space-y-1.5 border-t pt-2.5"
        style={{ borderColor: 'var(--kt-border)' }}
      >
        <span className="text-[11px]" style={{ color: 'var(--kt-text-muted)' }}>
          Cor e adaptação aos temas
        </span>
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { id: 'auto', label: 'Automática' },
              { id: 'accent', label: 'Destaque' },
              { id: 'custom', label: 'Personalizada' },
            ] as Array<{ id: DrawingCursorColorMode; label: string }>
          ).map((opt) => {
            const active = penSettings.cursor.colorMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => updateCursorSettings({ colorMode: opt.id })}
                aria-pressed={active}
                className="kt-option rounded-md border px-2 py-1 text-[11px] font-medium"
                style={{
                  borderColor: active ? 'var(--kt-accent)' : 'var(--kt-border)',
                  backgroundColor: active
                    ? 'var(--kt-accent-soft)'
                    : 'transparent',
                }}
              >
                {opt.label}
              </button>
            );
          })}
          {penSettings.cursor.colorMode === 'custom' && (
            <input
              type="color"
              aria-label="Cor personalizada do ponteiro"
              value={penSettings.cursor.customColor}
              onChange={(e) =>
                updateCursorSettings({ customColor: e.target.value })
              }
              className="h-6 w-8 cursor-pointer rounded border bg-transparent p-0"
            />
          )}
        </div>
      </div>
    </div>
  );

  const renderMarginPopover = () => (
    <div
      className={`${POPOVER_BASE_CLASS} max-h-[75vh] w-80 space-y-3.5 overflow-y-auto p-4`}
      style={{
        backgroundColor: 'var(--kt-surface)',
        borderColor: 'var(--kt-border)',
      }}
    >
      <div className="flex items-center justify-between text-xs font-semibold">
        <span>Margens contínuas</span>
        <button
          type="button"
          onClick={closeAll}
          aria-label="Fechar ajustes de margem"
          className="kt-btn flex h-6 w-6 items-center justify-center rounded-md border border-transparent"
        >
          <X size={13} />
        </button>
      </div>

      <div className="space-y-1.5">
        <span className="text-[11px]" style={{ color: 'var(--kt-text-muted)' }}>
          Padrão de fundo
        </span>
        <div className="grid grid-cols-2 gap-1.5">
          {(
            [
              { id: 'liso', label: 'Liso' },
              { id: 'pautado', label: 'Pautado' },
              { id: 'pontilhado', label: 'Pontilhado' },
              { id: 'quadriculado', label: 'Quadriculado' },
            ] as Array<{ id: MarginPattern; label: string }>
          ).map((opt) => {
            const active = marginPattern === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onUpdateBookMargins({ marginPattern: opt.id })}
                className="kt-option rounded-md border px-2.5 py-1.5 text-xs font-medium"
                style={{
                  borderColor: active ? 'var(--kt-accent)' : 'var(--kt-border)',
                  backgroundColor: active
                    ? 'var(--kt-accent-soft)'
                    : 'transparent',
                }}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      <div
        className="space-y-1.5 border-t pt-2.5"
        style={{ borderColor: 'var(--kt-border)' }}
      >
        <span className="text-[11px]" style={{ color: 'var(--kt-text-muted)' }}>
          Cor de fundo das margens
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          {MARGIN_BACKGROUND_PRESETS.map((preset) => {
            const active = marginBackgroundColor === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() =>
                  onUpdateBookMargins({ marginBackgroundColor: preset.id })
                }
                aria-pressed={active}
                className="kt-option flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium"
                style={{
                  borderColor: active ? 'var(--kt-accent)' : 'var(--kt-border)',
                  backgroundColor: active
                    ? 'var(--kt-accent-soft)'
                    : 'transparent',
                }}
              >
                {preset.swatch && (
                  <span
                    className="h-2.5 w-2.5 rounded-full border"
                    style={{
                      backgroundColor: preset.swatch,
                      borderColor: 'var(--kt-border)',
                    }}
                  />
                )}
                <span>{preset.label}</span>
              </button>
            );
          })}
          <label
            className="kt-option flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium"
            style={{
              borderColor:
                marginBackgroundColor.startsWith('#') &&
                !MARGIN_BACKGROUND_PRESETS.some(
                  (p) => p.id === marginBackgroundColor,
                )
                  ? 'var(--kt-accent)'
                  : 'var(--kt-border)',
              backgroundColor: 'transparent',
            }}
          >
            <input
              type="color"
              aria-label="Cor personalizada de fundo das margens"
              value={
                marginBackgroundColor.startsWith('#')
                  ? marginBackgroundColor
                  : '#1C1C20'
              }
              onChange={(e) =>
                onUpdateBookMargins({
                  marginBackgroundColor: e.target.value,
                })
              }
              className="h-3.5 w-4 cursor-pointer border-0 bg-transparent p-0"
            />
            <span>Outra</span>
          </label>
        </div>
      </div>

      <label className="block space-y-1 text-xs">
        <div className="flex justify-between">
          <span style={{ color: 'var(--kt-text-muted)' }}>Margem esquerda</span>
          <span className="font-mono-tabular">
            {Math.round(leftMarginRatio * 100)}%
          </span>
        </div>
        <input
          type="range"
          min={0.2}
          max={1.6}
          step={0.05}
          value={leftMarginRatio}
          onChange={(e) =>
            onUpdateBookMargins({ leftMarginRatio: Number(e.target.value) })
          }
          className="w-full accent-[var(--kt-accent)]"
        />
      </label>

      <label className="block space-y-1 text-xs">
        <div className="flex justify-between">
          <span style={{ color: 'var(--kt-text-muted)' }}>Margem direita</span>
          <span className="font-mono-tabular">
            {Math.round(rightMarginRatio * 100)}%
          </span>
        </div>
        <input
          type="range"
          min={0.2}
          max={1.6}
          step={0.05}
          value={rightMarginRatio}
          onChange={(e) =>
            onUpdateBookMargins({ rightMarginRatio: Number(e.target.value) })
          }
          className="w-full accent-[var(--kt-accent)]"
        />
      </label>

      <label
        className="block space-y-1 border-t pt-2.5 text-xs"
        style={{ borderColor: 'var(--kt-border)' }}
      >
        <div className="flex justify-between">
          <span style={{ color: 'var(--kt-text-muted)' }}>Suavização</span>
          <span className="font-mono-tabular">
            {Math.round(penSettings.smoothing * 100)}%
          </span>
        </div>
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={penSettings.smoothing}
          onChange={(e) =>
            onUpdatePenSettings({ smoothing: Number(e.target.value) })
          }
          className="w-full accent-[var(--kt-accent)]"
        />
      </label>
    </div>
  );

  const renderSavePopover = () => (
    <div
      className={`${POPOVER_BASE_CLASS} w-64 space-y-3`}
      style={{
        backgroundColor: 'var(--kt-surface)',
        borderColor: 'var(--kt-border)',
      }}
    >
      <div className="flex items-center justify-between text-xs font-semibold">
        <span>Salvamento automático</span>
        <button
          type="button"
          onClick={closeAll}
          aria-label="Fechar opções de salvamento"
          className="kt-btn flex h-6 w-6 items-center justify-center rounded-md border border-transparent"
        >
          <X size={13} />
        </button>
      </div>

      <div className="space-y-1.5">
        <span className="text-[11px]" style={{ color: 'var(--kt-text-muted)' }}>
          Frequência
        </span>
        <div className="grid grid-cols-2 gap-1.5">
          {AUTO_SAVE_INTERVAL_OPTIONS.map((opt) => {
            const active = penSettings.autoSaveInterval === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() =>
                  onUpdatePenSettings({ autoSaveInterval: opt.id })
                }
                aria-pressed={active}
                className="kt-option rounded-md border px-2 py-1.5 text-xs font-medium"
                style={{
                  borderColor: active ? 'var(--kt-accent)' : 'var(--kt-border)',
                  backgroundColor: active
                    ? 'var(--kt-accent-soft)'
                    : 'transparent',
                }}
              >
                {opt.shortLabel}
              </button>
            );
          })}
        </div>
      </div>

      <div
        className="flex items-center justify-between border-t pt-2.5 text-[11px]"
        style={{
          borderColor: 'var(--kt-border)',
          color: 'var(--kt-text-muted)',
        }}
      >
        <span
          style={{
            color:
              effectiveSaveStatus === 'error'
                ? '#ef4444'
                : 'var(--kt-text-muted)',
          }}
        >
          {effectiveSaveStatus === 'error'
            ? 'Erro ao salvar'
            : effectiveSaveStatus === 'saving'
              ? 'Salvando…'
              : effectiveSaveStatus === 'pending'
                ? 'Alterações pendentes'
                : lastSavedAt
                  ? `Salvo às ${new Date(lastSavedAt).toLocaleTimeString('pt-BR', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}`
                  : 'Tudo salvo'}
        </span>
        {(effectiveSaveStatus === 'pending' ||
          effectiveSaveStatus === 'error') && (
          <button
            type="button"
            onClick={onSaveNow}
            className="kt-btn rounded-md border px-2 py-1 text-[11px] font-medium"
            style={{
              borderColor:
                effectiveSaveStatus === 'error'
                  ? 'rgba(239, 68, 68, 0.65)'
                  : 'var(--kt-accent)',
              backgroundColor: 'var(--kt-surface-elevated)',
              color: 'var(--kt-text)',
            }}
          >
            {effectiveSaveStatus === 'error' ? 'Tentar salvar' : 'Salvar agora'}
          </button>
        )}
      </div>
    </div>
  );

  const renderLayoutPopover = () => (
    <div
      data-testid="toolbar-layout-popover"
      className={`${POPOVER_BASE_CLASS} w-[392px] space-y-3`}
      style={{
        backgroundColor: 'var(--kt-surface)',
        borderColor: 'var(--kt-border)',
      }}
    >
      <div className="flex items-center justify-between">
        <div>
          <div className="text-xs font-semibold">Disposição da barra</div>
          <p className="text-[11px]" style={{ color: 'var(--kt-text-muted)' }}>
            Alterne a qualquer momento ou em Configurações.
          </p>
        </div>
        <button
          type="button"
          onClick={closeAll}
          aria-label="Fechar escolha de disposição"
          className="kt-btn flex h-6 w-6 items-center justify-center rounded-md border border-transparent"
        >
          <X size={13} />
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        {ANNOTATION_TOOLBAR_LAYOUTS.map((opt) => {
          const active = layout === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              data-testid={`toolbar-layout-option-${opt.id}`}
              aria-pressed={active}
              onClick={() => {
                onChangeLayout(opt.id);
                closeAll();
              }}
              className="kt-option flex flex-col gap-1.5 rounded-lg border p-2.5 text-left"
              style={{
                borderColor: active ? 'var(--kt-accent)' : 'var(--kt-border)',
                backgroundColor: active
                  ? 'var(--kt-accent-soft)'
                  : 'var(--kt-surface-elevated)',
              }}
            >
              <ToolbarLayoutPreviewSvg layout={opt.id} active={active} />
              <div className="flex items-center justify-between gap-1">
                <span className="text-xs font-semibold">{opt.label}</span>
                {active && (
                  <Check size={12} style={{ color: 'var(--kt-accent)' }} />
                )}
              </div>
              <span
                className="text-[10.5px] leading-snug"
                style={{ color: 'var(--kt-text-muted)' }}
              >
                {opt.description}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );

  // ============================================================================
  // Shared Inline Controls (Color Swatches + Thickness Stepper + Eraser Toggle)
  // ============================================================================

  const renderInlineSwatches = (showLabel = true) => {
    if (isEraser) {
      return (
        <div className="flex items-center gap-1">
          {showLabel && (
            <span
              className="mr-0.5 text-[11px] whitespace-nowrap"
              style={{ color: 'var(--kt-text-muted)' }}
            >
              Modo:
            </span>
          )}
          <div
            role="group"
            aria-label="Modo da borracha"
            className="flex h-7 items-center rounded-md border p-0.5"
            style={{
              borderColor: 'var(--kt-border)',
              backgroundColor: 'var(--kt-surface)',
            }}
          >
            <button
              type="button"
              onClick={() => onSelectTool('eraser-stroke')}
              aria-pressed={activeTool === 'eraser-stroke'}
              className="kt-btn flex h-full items-center rounded px-2 text-[11px] font-medium whitespace-nowrap"
              style={{
                borderColor: 'transparent',
                backgroundColor:
                  activeTool === 'eraser-stroke'
                    ? 'var(--kt-accent-soft)'
                    : 'transparent',
                color:
                  activeTool === 'eraser-stroke'
                    ? 'var(--kt-text)'
                    : 'var(--kt-text-muted)',
              }}
            >
              Traço
            </button>
            <button
              type="button"
              onClick={() => onSelectTool('eraser-area')}
              aria-pressed={activeTool === 'eraser-area'}
              className="kt-btn flex h-full items-center rounded px-2 text-[11px] font-medium whitespace-nowrap"
              style={{
                borderColor: 'transparent',
                backgroundColor:
                  activeTool === 'eraser-area'
                    ? 'var(--kt-accent-soft)'
                    : 'transparent',
                color:
                  activeTool === 'eraser-area'
                    ? 'var(--kt-text)'
                    : 'var(--kt-text-muted)',
              }}
            >
              Área
            </button>
          </div>
        </div>
      );
    }

    const swatches = isHighlighter
      ? HIGHLIGHTER_COLOR_SWATCHES
      : INLINE_PEN_SWATCHES;
    const currentValue = isHighlighter
      ? penSettings.highlighterColor
      : activePreset.color;

    return (
      <div className="flex items-center gap-1.5">
        {showLabel && (
          <span
            className="text-[11px] whitespace-nowrap"
            style={{ color: 'var(--kt-text-muted)' }}
          >
            Cor:
          </span>
        )}
        <div
          role="group"
          aria-label={isHighlighter ? 'Cor do marca-texto' : 'Cor do traço'}
          className="flex items-center gap-1"
        >
          {swatches.map((sw) => {
            const active =
              currentValue.toLowerCase() === sw.value.toLowerCase();
            return (
              <button
                key={sw.value}
                type="button"
                title={sw.label}
                aria-label={`Cor ${sw.label}`}
                aria-pressed={active}
                onClick={() => {
                  if (isHighlighter) {
                    onUpdatePenSettings({ highlighterColor: sw.value });
                  } else {
                    onUpdatePreset(activePresetIdx, { color: sw.value });
                  }
                }}
                className="kt-transition flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-full border p-[2px] hover:scale-110"
                style={{
                  borderColor: active ? 'var(--kt-accent)' : 'var(--kt-border)',
                  boxShadow: active
                    ? '0 0 0 1px var(--kt-accent)'
                    : undefined,
                }}
              >
                <span
                  className="h-full w-full rounded-full"
                  style={{
                    backgroundColor:
                      sw.value === 'auto' ? 'var(--kt-text)' : sw.value,
                  }}
                />
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  const renderInlineThicknessStepper = (showLabel = true) => (
    <div className="flex items-center gap-1.5">
      {showLabel && (
        <span
          className="text-[11px] whitespace-nowrap"
          style={{ color: 'var(--kt-text-muted)' }}
        >
          {thicknessPrefix}:
        </span>
      )}
      <div
        role="group"
        aria-label={thicknessPrefix}
        className="flex h-7 items-center rounded-md border"
        style={{
          borderColor: 'var(--kt-border)',
          backgroundColor: 'var(--kt-surface)',
        }}
      >
        <button
          type="button"
          onClick={() => handleStepThickness(-1)}
          disabled={!canDecreaseThickness}
          aria-label={`Diminuir ${thicknessPrefix.toLowerCase()}`}
          className="kt-btn flex h-full w-6 items-center justify-center rounded-l-[5px] border-0 disabled:opacity-35"
        >
          <Minus size={11} strokeWidth={2} />
        </button>
        <span
          className="min-w-[38px] px-1 text-center font-mono-tabular text-[11px] font-medium"
          style={{ color: 'var(--kt-text)' }}
        >
          {currentThicknessLabel}
        </span>
        <button
          type="button"
          onClick={() => handleStepThickness(1)}
          disabled={!canIncreaseThickness}
          aria-label={`Aumentar ${thicknessPrefix.toLowerCase()}`}
          className="kt-btn flex h-full w-6 items-center justify-center rounded-r-[5px] border-0 disabled:opacity-35"
        >
          <Plus size={11} strokeWidth={2} />
        </button>
      </div>
    </div>
  );

  const renderMoreMenu = (opts: {
    includeProperties?: boolean;
    includeSecondaryTools?: boolean;
    includeHistory?: boolean;
  }) => (
    <div
      className={`${POPOVER_BASE_CLASS} w-72 space-y-3`}
      style={{
        backgroundColor: 'var(--kt-surface)',
        borderColor: 'var(--kt-border)',
      }}
    >
      <div className="flex items-center justify-between text-xs font-semibold">
        <span>Mais ferramentas</span>
        <button
          type="button"
          onClick={closeAll}
          aria-label="Fechar mais ferramentas"
          className="kt-btn flex h-6 w-6 items-center justify-center rounded-md border border-transparent"
        >
          <X size={13} />
        </button>
      </div>

      {opts.includeProperties && (
        <div
          className="space-y-2.5 border-b pb-3"
          style={{ borderColor: 'var(--kt-border)' }}
        >
          {renderInlineSwatches(true)}
          {renderInlineThicknessStepper(true)}
        </div>
      )}

      {opts.includeSecondaryTools && (
        <div
          className="grid grid-cols-2 gap-1.5 border-b pb-3"
          style={{ borderColor: 'var(--kt-border)' }}
        >
          <button
            type="button"
            onClick={() => {
              onSelectTool('clip');
              closeAll();
            }}
            aria-pressed={activeTool === 'clip'}
            className="kt-option flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs font-medium"
            style={{
              borderColor:
                activeTool === 'clip' ? 'var(--kt-accent)' : 'var(--kt-border)',
              backgroundColor:
                activeTool === 'clip' ? 'var(--kt-accent-soft)' : 'transparent',
            }}
          >
            <Scissors size={13} strokeWidth={1.75} />
            <span>Recorte</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onSelectTool('lasso');
              closeAll();
            }}
            aria-pressed={activeTool === 'lasso'}
            className="kt-option flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs font-medium"
            style={{
              borderColor:
                activeTool === 'lasso'
                  ? 'var(--kt-accent)'
                  : 'var(--kt-border)',
              backgroundColor:
                activeTool === 'lasso'
                  ? 'var(--kt-accent-soft)'
                  : 'transparent',
            }}
          >
            <Lasso size={13} strokeWidth={1.75} />
            <span>Laço</span>
          </button>
          {hasSelection && (
            <button
              type="button"
              onClick={() => {
                onDeleteSelection();
                closeAll();
              }}
              className="kt-option col-span-2 flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium text-red-400"
              style={{ borderColor: 'var(--kt-border)' }}
            >
              <Trash2 size={13} strokeWidth={1.75} />
              <span>Apagar seleção</span>
            </button>
          )}
        </div>
      )}

      {opts.includeHistory && (
        <div
          className="grid grid-cols-2 gap-1.5 border-b pb-3"
          style={{ borderColor: 'var(--kt-border)' }}
        >
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            className="kt-btn flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium disabled:opacity-35"
            style={{ borderColor: 'var(--kt-border)' }}
          >
            <Undo2 size={13} strokeWidth={1.75} />
            <span>Desfazer</span>
          </button>
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            className="kt-btn flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium disabled:opacity-35"
            style={{ borderColor: 'var(--kt-border)' }}
          >
            <Redo2 size={13} strokeWidth={1.75} />
            <span>Refazer</span>
          </button>
        </div>
      )}

      <div className="space-y-1">
        <button
          type="button"
          onClick={() => setOpenPopover({ kind: 'margin' })}
          className="kt-option-row flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs font-medium"
        >
          <span className="flex items-center gap-2">
            <Sliders size={13} strokeWidth={1.75} />
            <span>Margens e papel de fundo</span>
          </span>
        </button>

        <button
          type="button"
          onClick={() => setOpenPopover({ kind: 'cursor' })}
          className="kt-option-row flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs font-medium"
        >
          <span className="flex items-center gap-2">
            <Crosshair size={13} strokeWidth={1.75} />
            <span>Ponteiro de desenho</span>
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            closeAll();
            onOpenPenTest();
          }}
          className="kt-option-row flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs font-medium"
        >
          <span className="flex items-center gap-2">
            <PenTool size={13} strokeWidth={1.75} />
            <span>Testar caneta e pressão</span>
          </span>
        </button>

        <button
          type="button"
          onClick={() => setOpenPopover({ kind: 'save' })}
          className="kt-option-row flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs font-medium"
        >
          <span className="flex items-center gap-2">
            {effectiveSaveStatus === 'error' ? (
              <AlertCircle
                size={13}
                strokeWidth={1.75}
                style={{ color: '#ef4444' }}
              />
            ) : effectiveSaveStatus === 'saving' ? (
              <Loader2
                size={13}
                strokeWidth={1.75}
                className="animate-spin"
                style={{ color: 'var(--kt-accent)' }}
              />
            ) : effectiveSaveStatus === 'pending' ? (
              <Save
                size={13}
                strokeWidth={1.75}
                style={{ color: 'var(--kt-accent)' }}
              />
            ) : (
              <Check size={13} strokeWidth={1.75} />
            )}
            <span>Salvamento automático</span>
          </span>
          <span
            className="text-[11px]"
            style={{
              color:
                effectiveSaveStatus === 'error'
                  ? '#ef4444'
                  : effectiveSaveStatus === 'pending' ||
                      effectiveSaveStatus === 'saving'
                    ? 'var(--kt-accent)'
                    : 'var(--kt-text-muted)',
            }}
          >
            {effectiveSaveStatus === 'error'
              ? 'Erro'
              : effectiveSaveStatus === 'saving'
                ? 'Salvando…'
                : effectiveSaveStatus === 'pending'
                  ? 'Pendente'
                  : formatAutoSaveIntervalLabel(penSettings.autoSaveInterval)}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setOpenPopover({ kind: 'layout' })}
          className="kt-option-row flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs font-medium"
        >
          <span className="flex items-center gap-2">
            <LayoutTemplate size={13} strokeWidth={1.75} />
            <span>Disposição da barra</span>
          </span>
          <span
            className="text-[11px]"
            style={{ color: 'var(--kt-text-muted)' }}
          >
            {ANNOTATION_TOOLBAR_LAYOUTS.find((l) => l.id === layout)?.label}
          </span>
        </button>
      </div>
    </div>
  );

  const renderLayoutSwitcherButton = (alignClass: string, showLabel = false) => (
    <div className="relative shrink-0">
      <button
        type="button"
        data-testid="toolbar-layout-btn"
        onClick={() => togglePopover({ kind: 'layout' })}
        aria-expanded={openPopover?.kind === 'layout'}
        aria-label="Personalizar disposição da barra de ferramentas"
        title="Mudar disposição da barra de anotação"
        className={showLabel ? DOCK_BTN_CLASS : COMPACT_ICON_BTN_CLASS}
        style={
          showLabel
            ? getToolButtonStyle(openPopover?.kind === 'layout')
            : getLightButtonStyle(openPopover?.kind === 'layout')
        }
      >
        <LayoutTemplate size={13} strokeWidth={1.75} />
        {showLabel && <span>Disposição</span>}
      </button>
      {openPopover?.kind === 'layout' && (
        <div className={`absolute z-50 ${alignClass}`}>
          {renderLayoutPopover()}
        </div>
      )}
    </div>
  );

  const backdrop = anyPopoverOpen && (
    <div
      aria-hidden="true"
      className="pointer-events-auto fixed inset-0 z-40 cursor-default"
      onPointerDown={closeAll}
    />
  );

  // ============================================================================
  // LAYOUT 4: FLUTUANTE (draggable tool dock + draggable properties pill)
  // ============================================================================
  if (layout === 'contextual') {
    const dockOnRight = isSplitMode && anchorSide === 'right';
    const openFlyoutLeft = dockPos ? dockFlyoutFlipLeft : dockOnRight;
    const flyoutPosClass = openFlyoutLeft
      ? 'top-0 right-full mr-2'
      : 'top-0 left-full ml-2';

    const pillCenterPercent = isSplitMode
      ? anchorSide === 'right'
        ? (splitRatio + 1) * 50
        : splitRatio * 50
      : 50;

    return (
      <div
        ref={stageOverlayRef}
        className="pointer-events-none absolute inset-0 z-30"
        aria-label="Controles flutuantes de anotação"
      >
        {backdrop}

        {/* Barra flutuante vertical de ferramentas (arrastável pelo indicador superior) */}
        <aside
          ref={dockElRef}
          role="toolbar"
          aria-orientation="vertical"
          aria-label="Ferramentas de anotação"
          data-testid="annotation-toolbar-contextual-dock"
          className={`pointer-events-auto absolute z-50 flex w-[134px] flex-col gap-1 rounded-xl border p-1.5 shadow-2xl backdrop-blur-md ${
            dockPos ? '' : dockOnRight ? 'top-3 right-3' : 'top-3 left-3'
          } ${draggingTarget === 'dock' ? 'select-none' : ''}`}
          style={{
            ...(dockPos ? { left: `${dockPos.x}px`, top: `${dockPos.y}px` } : {}),
            backgroundColor:
              'color-mix(in srgb, var(--kt-surface-elevated) 94%, transparent)',
            borderColor:
              draggingTarget === 'dock'
                ? 'var(--kt-accent)'
                : 'var(--kt-border)',
            color: 'var(--kt-text)',
            boxShadow:
              draggingTarget === 'dock'
                ? '0 16px 36px -8px rgba(0, 0, 0, 0.55), 0 0 0 1px var(--kt-accent)'
                : undefined,
          }}
        >
          {/* Indicador de arraste da barra flutuante */}
          <div
            role="presentation"
            data-testid="floating-dock-drag-handle"
            title="Arraste para mover a barra (duplo clique para centralizar na borda)"
            onPointerDown={(e) => startFloatingDrag('dock', e)}
            onDoubleClick={() => {
              setDockPos(null);
              setDockFlyoutFlipLeft(dockOnRight);
              persistOffset('ktava:floating-dock-pos', null);
            }}
            className="kt-transition flex h-4 w-full touch-none items-center justify-center rounded-md hover:bg-white/8 active:bg-white/12 cursor-grab active:cursor-grabbing"
            style={{ color: 'var(--kt-text-muted)' }}
          >
            <GripHorizontal size={14} strokeWidth={1.75} />
          </div>
          <button
            type="button"
            onClick={() => onSelectTool('pan')}
            aria-pressed={activeTool === 'pan'}
            title={`Mover página (${penSettings.shortcuts.pan.toUpperCase()})`}
            className={DOCK_BTN_CLASS}
            style={getToolButtonStyle(activeTool === 'pan')}
          >
            <MousePointer2 size={14} strokeWidth={1.75} />
            <span>Mover</span>
          </button>

          <div className="relative">
            <button
              type="button"
              data-testid="toolbar-highlighter-btn"
              onClick={() => {
                if (activeTool === 'highlighter') {
                  togglePopover({ kind: 'highlighter' });
                } else {
                  onSelectTool('highlighter');
                  closeAll();
                }
              }}
              aria-pressed={activeTool === 'highlighter'}
              aria-expanded={openPopover?.kind === 'highlighter'}
              title={`Marca-texto (${formatThickness(penSettings.highlighterWidth)}) — clique novamente para cor e espessura`}
              className={`${DOCK_BTN_CLASS} justify-between`}
              style={getToolButtonStyle(activeTool === 'highlighter')}
            >
              <span className="flex items-center gap-2">
                <Highlighter
                  size={14}
                  strokeWidth={1.75}
                  style={{
                    color:
                      activeTool === 'highlighter'
                        ? penSettings.highlighterColor
                        : undefined,
                  }}
                />
                <span>Destacar</span>
              </span>
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full border"
                style={{
                  backgroundColor: penSettings.highlighterColor,
                  borderColor: 'var(--kt-border)',
                }}
              />
            </button>
            {openPopover?.kind === 'highlighter' && (
              <div className={`absolute z-50 ${flyoutPosClass}`}>
                {renderHighlighterMenu()}
              </div>
            )}
          </div>

          <div className="relative">
            <button
              type="button"
              onClick={() => {
                if (activeTool === 'pen') {
                  togglePopover({ kind: 'penMenu' });
                } else {
                  onSelectTool('pen');
                  closeAll();
                }
              }}
              aria-pressed={activeTool === 'pen'}
              aria-expanded={openPopover?.kind === 'penMenu'}
              title={`Caneta (${penSettings.shortcuts.pen.toUpperCase()}) — clique novamente para trocar predefinição`}
              className={`${DOCK_BTN_CLASS} justify-between`}
              style={getToolButtonStyle(activeTool === 'pen')}
            >
              <span className="flex items-center gap-2">
                <PenTool size={14} strokeWidth={1.75} />
                <span>Desenhar</span>
              </span>
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full border"
                style={{
                  backgroundColor:
                    activePreset.color === 'auto'
                      ? 'var(--kt-text)'
                      : activePreset.color,
                  borderColor: 'var(--kt-border)',
                }}
              />
            </button>
            {openPopover?.kind === 'penMenu' && (
              <div className={`absolute z-50 ${flyoutPosClass}`}>
                {renderPenMenu()}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => onSelectTool('text')}
            aria-pressed={activeTool === 'text'}
            title={`Texto (${penSettings.shortcuts.text.toUpperCase()})`}
            className={DOCK_BTN_CLASS}
            style={getToolButtonStyle(activeTool === 'text')}
          >
            <Type size={14} strokeWidth={1.75} />
            <span>Texto</span>
          </button>

          <div className="relative">
            <button
              type="button"
              onClick={() => togglePopover({ kind: 'shapes' })}
              aria-pressed={isShape}
              aria-expanded={openPopover?.kind === 'shapes'}
              title="Formas geométricas (Retângulo, Elipse, Linha)"
              className={`${DOCK_BTN_CLASS} justify-between`}
              style={getToolButtonStyle(isShape)}
            >
              <span className="flex items-center gap-2">
                {activeTool === 'ellipse' ? (
                  <Circle size={14} strokeWidth={1.75} />
                ) : activeTool === 'line' ? (
                  <Minus size={14} strokeWidth={1.75} className="-rotate-45" />
                ) : (
                  <Square size={14} strokeWidth={1.75} />
                )}
                <span>Formas</span>
              </span>
              <ChevronDown
                size={11}
                className="-rotate-90 opacity-60"
              />
            </button>
            {openPopover?.kind === 'shapes' && (
              <div className={`absolute z-50 ${flyoutPosClass}`}>
                {renderShapesMenu()}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => onSelectTool('clip')}
            aria-pressed={activeTool === 'clip'}
            title={`Recorte (${penSettings.shortcuts.clip.toUpperCase()})`}
            className={DOCK_BTN_CLASS}
            style={getToolButtonStyle(activeTool === 'clip')}
          >
            <Scissors size={14} strokeWidth={1.75} />
            <span>Recorte</span>
          </button>

          <button
            type="button"
            onClick={() => onSelectTool('lasso')}
            aria-pressed={activeTool === 'lasso'}
            title={`Laço (${penSettings.shortcuts.lasso.toUpperCase()})`}
            className={DOCK_BTN_CLASS}
            style={getToolButtonStyle(activeTool === 'lasso')}
          >
            <Lasso size={14} strokeWidth={1.75} />
            <span>Laço</span>
          </button>

          <div className="relative">
            <button
              type="button"
              onClick={() => {
                if (isEraser) {
                  togglePopover({ kind: 'eraser' });
                } else {
                  onSelectTool('eraser-stroke');
                  closeAll();
                }
              }}
              aria-pressed={isEraser}
              aria-expanded={openPopover?.kind === 'eraser'}
              title={`Borracha (${penSettings.shortcuts.eraser.toUpperCase()})`}
              className={`${DOCK_BTN_CLASS} justify-between`}
              style={getToolButtonStyle(isEraser)}
            >
              <span className="flex items-center gap-2">
                <Eraser size={14} strokeWidth={1.75} />
                <span>Borracha</span>
              </span>
              <span
                className="font-mono-tabular text-[10px]"
                style={{ color: 'var(--kt-text-muted)' }}
              >
                {penSettings.eraserRadius}px
              </span>
            </button>
            {openPopover?.kind === 'eraser' && (
              <div className={`absolute z-50 ${flyoutPosClass}`}>
                {renderEraserPopover()}
              </div>
            )}
          </div>

          <div
            className="my-1 h-px w-full"
            style={{ backgroundColor: 'var(--kt-border)' }}
          />

          <button
            type="button"
            data-testid="toolbar-more-btn"
            onClick={() => togglePopover({ kind: 'more' })}
            aria-expanded={
              openPopover?.kind === 'more' ||
              openPopover?.kind === 'margin' ||
              openPopover?.kind === 'cursor' ||
              openPopover?.kind === 'save'
            }
            className={`${DOCK_BTN_CLASS} justify-between`}
            style={getToolButtonStyle(
              openPopover?.kind === 'more' ||
                openPopover?.kind === 'margin' ||
                openPopover?.kind === 'cursor' ||
                openPopover?.kind === 'save',
            )}
          >
            <span>Mais</span>
            <ChevronDown size={12} className="opacity-70" />
          </button>

          <button
            type="button"
            data-testid="toolbar-layout-btn"
            onClick={() => togglePopover({ kind: 'layout' })}
            aria-expanded={openPopover?.kind === 'layout'}
            aria-label="Personalizar disposição da barra de ferramentas"
            title="Mudar disposição da barra de anotação"
            className={DOCK_BTN_CLASS}
            style={getToolButtonStyle(openPopover?.kind === 'layout')}
          >
            <LayoutTemplate size={13} strokeWidth={1.75} />
            <span>Disposição</span>
          </button>

          {openPopover?.kind === 'more' && (
            <div className={`absolute top-0 z-50 ${openFlyoutLeft ? 'right-full mr-2' : 'left-full ml-2'}`}>
              {renderMoreMenu({})}
            </div>
          )}
          {openPopover?.kind === 'margin' && (
            <div className={`absolute top-0 z-50 ${openFlyoutLeft ? 'right-full mr-2' : 'left-full ml-2'}`}>
              {renderMarginPopover()}
            </div>
          )}
          {openPopover?.kind === 'cursor' && (
            <div className={`absolute top-0 z-50 ${openFlyoutLeft ? 'right-full mr-2' : 'left-full ml-2'}`}>
              {renderCursorPopover()}
            </div>
          )}
          {openPopover?.kind === 'save' && (
            <div className={`absolute top-0 z-50 ${openFlyoutLeft ? 'right-full mr-2' : 'left-full ml-2'}`}>
              {renderSavePopover()}
            </div>
          )}
          {openPopover?.kind === 'layout' && (
            <div className={`absolute top-0 z-50 ${openFlyoutLeft ? 'right-full mr-2' : 'left-full ml-2'}`}>
              {renderLayoutPopover()}
            </div>
          )}
        </aside>

        {/* Pílula flutuante de propriedades (arrastável pelo indicador lateral) */}
        <div
          ref={pillOuterRef}
          className={`pointer-events-none absolute z-30 max-w-[calc(100%-180px)] ${
            pillPos ? '' : 'top-3 -translate-x-1/2'
          }`}
          style={
            pillPos
              ? { left: `${pillPos.x}px`, top: `${pillPos.y}px` }
              : { left: `${pillCenterPercent}%` }
          }
        >
          <div
            data-testid="annotation-toolbar-contextual-pill"
            className={`kt-modal-panel pointer-events-auto flex items-center gap-2 rounded-xl border py-1.5 pr-3 pl-1.5 shadow-2xl backdrop-blur-md ${
              draggingTarget === 'pill' ? 'select-none' : ''
            }`}
            style={{
              backgroundColor:
                'color-mix(in srgb, var(--kt-surface-elevated) 95%, transparent)',
              borderColor:
                draggingTarget === 'pill'
                  ? 'var(--kt-accent)'
                  : 'var(--kt-border)',
              color: 'var(--kt-text)',
              boxShadow:
                draggingTarget === 'pill'
                  ? '0 16px 36px -8px rgba(0, 0, 0, 0.55), 0 0 0 1px var(--kt-accent)'
                  : undefined,
            }}
          >
            {/* Indicador de arraste da pílula flutuante */}
            <div
              role="presentation"
              data-testid="floating-pill-drag-handle"
              title="Arraste para mover os controles (duplo clique para centralizar)"
              onPointerDown={(e) => startFloatingDrag('pill', e)}
              onDoubleClick={() => {
                setPillPos(null);
                persistOffset('ktava:floating-pill-pos', null);
              }}
              className="kt-transition flex h-7 w-4 shrink-0 touch-none items-center justify-center rounded-md hover:bg-white/8 active:bg-white/12 cursor-grab active:cursor-grabbing"
              style={{ color: 'var(--kt-text-muted)' }}
            >
              <GripVertical size={13} strokeWidth={1.75} />
            </div>

            {renderInlineSwatches(true)}

            <span
              className="h-4 w-px shrink-0"
              style={{ backgroundColor: 'var(--kt-border)' }}
            />

            {renderInlineThicknessStepper(true)}

            <span
              className="h-4 w-px shrink-0"
              style={{ backgroundColor: 'var(--kt-border)' }}
            />

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={onUndo}
                disabled={!canUndo}
                aria-label="Desfazer"
                title="Desfazer (Ctrl+Z)"
                className={`${COMPACT_ICON_BTN_CLASS} disabled:opacity-35`}
                style={getLightButtonStyle(false)}
              >
                <Undo2 size={13} strokeWidth={1.75} />
              </button>
              <button
                type="button"
                onClick={onRedo}
                disabled={!canRedo}
                aria-label="Refazer"
                title="Refazer (Ctrl+Y)"
                className={`${COMPACT_ICON_BTN_CLASS} disabled:opacity-35`}
                style={getLightButtonStyle(false)}
              >
                <Redo2 size={13} strokeWidth={1.75} />
              </button>
            </div>

            {hasSelection && (
              <>
                <span
                  className="h-4 w-px shrink-0"
                  style={{ backgroundColor: 'var(--kt-border)' }}
                />
                <button
                  type="button"
                  onClick={onDeleteSelection}
                  aria-label="Apagar seleção"
                  title="Apagar traços selecionados"
                  className="kt-btn flex h-7 w-7 shrink-0 items-center justify-center rounded-md border text-red-400"
                  style={{ borderColor: 'var(--kt-border)' }}
                >
                  <Trash2 size={13} strokeWidth={1.75} />
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    );
  }

  // ============================================================================
  // LAYOUT 2: ORGANIZADA (duas barras com grupos paralelos e propriedades diretas)
  // ============================================================================
  if (layout === 'organizada') {
    return (
      <div
        role="toolbar"
        aria-label="Ferramentas de anotação"
        data-testid="annotation-toolbar-organizada"
        className="relative z-30 flex flex-nowrap items-center justify-between gap-2 border-b px-3.5 py-1.5"
        style={{
          backgroundColor: 'var(--kt-surface-elevated)',
          borderColor: 'var(--kt-border)',
          color: 'var(--kt-text)',
        }}
      >
        {backdrop}

        <div className="flex min-w-0 flex-nowrap items-center gap-1.5">
          {/* Grupo 1: Mover, Marca-texto, Caneta com predefinições */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onSelectTool('pan')}
              aria-pressed={activeTool === 'pan'}
              aria-label="Mover página"
              title={`Mover página (${penSettings.shortcuts.pan.toUpperCase()})`}
              className={COMPACT_ICON_BTN_CLASS}
              style={getLightButtonStyle(activeTool === 'pan')}
            >
              <Hand size={14} strokeWidth={1.75} />
            </button>

            <div className="relative flex items-center">
              <button
                type="button"
                data-testid="toolbar-highlighter-btn"
                onClick={() => {
                  if (activeTool === 'highlighter') {
                    togglePopover({ kind: 'highlighter' });
                  } else {
                    onSelectTool('highlighter');
                    closeAll();
                  }
                }}
                aria-pressed={activeTool === 'highlighter'}
                aria-expanded={openPopover?.kind === 'highlighter'}
                aria-label={`Marca-texto (${formatThickness(penSettings.highlighterWidth)})`}
                title={`Marca-texto (${formatThickness(penSettings.highlighterWidth)}) — clique novamente para cor e espessura`}
                className={COMPACT_BTN_CLASS}
                style={getLightButtonStyle(activeTool === 'highlighter')}
              >
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full border"
                  style={{
                    backgroundColor: penSettings.highlighterColor,
                    borderColor: 'var(--kt-border)',
                  }}
                />
                <Highlighter size={13} strokeWidth={1.75} />
                <ChevronDown size={11} className="opacity-70" />
              </button>
              {openPopover?.kind === 'highlighter' && (
                <div className="absolute top-full left-0 z-50 mt-1.5">
                  {renderHighlighterMenu()}
                </div>
              )}
            </div>

            <div className="relative flex items-center">
              <button
                type="button"
                onClick={() => {
                  if (activeTool === 'pen') {
                    togglePopover({ kind: 'penMenu' });
                  } else {
                    onSelectTool('pen');
                    closeAll();
                  }
                }}
                aria-pressed={activeTool === 'pen'}
                aria-expanded={openPopover?.kind === 'penMenu'}
                aria-label={`${activePreset.label} (${formatThickness(activePreset.width)})`}
                title={`${activePreset.label} (${formatThickness(activePreset.width)}) — clique novamente para trocar`}
                className={COMPACT_BTN_CLASS}
                style={getLightButtonStyle(activeTool === 'pen')}
              >
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full border"
                  style={{
                    backgroundColor: activeSwatchCss,
                    borderColor: 'var(--kt-border)',
                  }}
                />
                <PenTool size={13} strokeWidth={1.75} />
                <ChevronDown size={11} className="opacity-70" />
              </button>
              {openPopover?.kind === 'penMenu' && (
                <div className="absolute top-full left-0 z-50 mt-1.5">
                  {renderPenMenu()}
                </div>
              )}
            </div>
          </div>

          <span
            className="mx-1 h-4 w-px shrink-0"
            style={{ backgroundColor: 'var(--kt-border)' }}
          />

          {/* Grupo 2: Formas, Texto, Borracha, Laço e Recorte */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onSelectTool('rect')}
              aria-pressed={activeTool === 'rect'}
              aria-label="Retângulo"
              title={`Retângulo (${penSettings.shortcuts.rect.toUpperCase()})`}
              className={COMPACT_ICON_BTN_CLASS}
              style={getLightButtonStyle(activeTool === 'rect')}
            >
              <Square size={13} strokeWidth={1.75} />
            </button>

            <button
              type="button"
              onClick={() => onSelectTool('ellipse')}
              aria-pressed={activeTool === 'ellipse'}
              aria-label="Elipse"
              title={`Elipse (${penSettings.shortcuts.ellipse.toUpperCase()})`}
              className={COMPACT_ICON_BTN_CLASS}
              style={getLightButtonStyle(activeTool === 'ellipse')}
            >
              <Circle size={13} strokeWidth={1.75} />
            </button>

            <button
              type="button"
              onClick={() => onSelectTool('line')}
              aria-pressed={activeTool === 'line'}
              aria-label="Linha reta"
              title={`Linha reta (${penSettings.shortcuts.line.toUpperCase()})`}
              className={COMPACT_ICON_BTN_CLASS}
              style={getLightButtonStyle(activeTool === 'line')}
            >
              <Minus size={13} strokeWidth={1.75} className="-rotate-45" />
            </button>

            <button
              type="button"
              onClick={() => onSelectTool('text')}
              aria-pressed={activeTool === 'text'}
              aria-label="Texto"
              title={`Bloco de texto (${penSettings.shortcuts.text.toUpperCase()})`}
              className={COMPACT_ICON_BTN_CLASS}
              style={getLightButtonStyle(activeTool === 'text')}
            >
              <Type size={13} strokeWidth={1.75} />
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  if (isEraser) {
                    togglePopover({ kind: 'eraser' });
                  } else {
                    onSelectTool('eraser-stroke');
                    closeAll();
                  }
                }}
                aria-pressed={isEraser}
                aria-expanded={openPopover?.kind === 'eraser'}
                aria-label="Borracha"
                title={`Borracha (${penSettings.shortcuts.eraser.toUpperCase()}) — clique novamente para ajustar modo e raio`}
                className={COMPACT_ICON_BTN_CLASS}
                style={getLightButtonStyle(isEraser)}
              >
                <Eraser size={13} strokeWidth={1.75} />
              </button>
              {openPopover?.kind === 'eraser' && (
                <div className="absolute top-full left-0 z-50 mt-1.5">
                  {renderEraserPopover()}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => onSelectTool('lasso')}
              aria-pressed={activeTool === 'lasso'}
              aria-label="Laço"
              title={`Laço / seleção (${penSettings.shortcuts.lasso.toUpperCase()})`}
              className={COMPACT_ICON_BTN_CLASS}
              style={getLightButtonStyle(activeTool === 'lasso')}
            >
              <Lasso size={13} strokeWidth={1.75} />
            </button>

            <button
              type="button"
              onClick={() => onSelectTool('clip')}
              aria-pressed={activeTool === 'clip'}
              aria-label="Recorte"
              title={`Recorte e marcação (${penSettings.shortcuts.clip.toUpperCase()})`}
              className={COMPACT_ICON_BTN_CLASS}
              style={getLightButtonStyle(activeTool === 'clip')}
            >
              <Scissors size={13} strokeWidth={1.75} />
            </button>
          </div>

          <span
            className="mx-1 h-4 w-px shrink-0"
            style={{ backgroundColor: 'var(--kt-border)' }}
          />

          {/* Grupo 3: Desfazer / Refazer / Apagar seleção */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onUndo}
              disabled={!canUndo}
              aria-label="Desfazer"
              title="Desfazer (Ctrl+Z)"
              className={`${COMPACT_ICON_BTN_CLASS} disabled:opacity-35`}
              style={getLightButtonStyle(false)}
            >
              <Undo2 size={13} strokeWidth={1.75} />
            </button>
            <button
              type="button"
              onClick={onRedo}
              disabled={!canRedo}
              aria-label="Refazer"
              title="Refazer (Ctrl+Y)"
              className={`${COMPACT_ICON_BTN_CLASS} disabled:opacity-35`}
              style={getLightButtonStyle(false)}
            >
              <Redo2 size={13} strokeWidth={1.75} />
            </button>
            {hasSelection && (
              <button
                type="button"
                onClick={onDeleteSelection}
                aria-label="Apagar seleção"
                title="Apagar traços selecionados"
                className="kt-btn flex h-7 w-7 shrink-0 items-center justify-center rounded-md border text-red-400"
                style={{ borderColor: 'var(--kt-border)' }}
              >
                <Trash2 size={13} strokeWidth={1.75} />
              </button>
            )}
          </div>
        </div>

        {/* Grupo 4 (Propriedades inline) + Grupo 5 (Mais & Disposição) */}
        <div className="flex shrink-0 flex-nowrap items-center gap-2.5">
          <div className="hidden items-center gap-2.5 lg:flex">
            {renderInlineSwatches(true)}
            <span
              className="h-4 w-px shrink-0"
              style={{ backgroundColor: 'var(--kt-border)' }}
            />
            {renderInlineThicknessStepper(true)}
          </div>

          <span
            className="hidden h-4 w-px shrink-0 lg:block"
            style={{ backgroundColor: 'var(--kt-border)' }}
          />

          <div className="relative flex items-center gap-1.5">
            <button
              type="button"
              data-testid="toolbar-more-btn"
              onClick={() => togglePopover({ kind: 'more' })}
              aria-expanded={
                openPopover?.kind === 'more' ||
                openPopover?.kind === 'margin' ||
                openPopover?.kind === 'cursor' ||
                openPopover?.kind === 'save'
              }
              title="Margens, ponteiro, teste de caneta e salvamento"
              className={COMPACT_BTN_CLASS}
              style={getLightButtonStyle(
                openPopover?.kind === 'more' ||
                  openPopover?.kind === 'margin' ||
                  openPopover?.kind === 'cursor' ||
                  openPopover?.kind === 'save',
              )}
            >
              <span>Mais</span>
              <ChevronDown size={11} className="opacity-70" />
            </button>

            {openPopover?.kind === 'more' && (
              <div className="absolute top-full right-0 z-50 mt-1.5">
                {renderMoreMenu({
                  includeProperties: false,
                  includeSecondaryTools: false,
                  includeHistory: false,
                })}
              </div>
            )}
            {openPopover?.kind === 'margin' && (
              <div className="absolute top-full right-0 z-50 mt-1.5">
                {renderMarginPopover()}
              </div>
            )}
            {openPopover?.kind === 'cursor' && (
              <div className="absolute top-full right-0 z-50 mt-1.5">
                {renderCursorPopover()}
              </div>
            )}
            {openPopover?.kind === 'save' && (
              <div className="absolute top-full right-0 z-50 mt-1.5">
                {renderSavePopover()}
              </div>
            )}

            {renderLayoutSwitcherButton('top-full right-0 mt-1.5')}
          </div>
        </div>
      </div>
    );
  }

  // ============================================================================
  // LAYOUT 3: MINIMALISTA (uma barra central compacta e limpa)
  // ============================================================================
  if (layout === 'minimalista') {
    return (
      <div
        role="toolbar"
        aria-label="Ferramentas de anotação"
        data-testid="annotation-toolbar-minimalista"
        className="relative z-30 flex items-center justify-center border-b px-3 py-1"
        style={{
          backgroundColor: 'var(--kt-surface-elevated)',
          borderColor: 'var(--kt-border)',
          color: 'var(--kt-text)',
        }}
      >
        {backdrop}

        <div className="flex flex-nowrap items-center gap-1">
          <button
            type="button"
            onClick={() => onSelectTool('pan')}
            aria-pressed={activeTool === 'pan'}
            aria-label="Mover página"
            title={`Mover página (${penSettings.shortcuts.pan.toUpperCase()})`}
            className={COMPACT_ICON_BTN_CLASS}
            style={getLightButtonStyle(activeTool === 'pan')}
          >
            <Hand size={13} strokeWidth={1.75} />
          </button>

          <div className="relative">
            <button
              type="button"
              data-testid="toolbar-highlighter-btn"
              onClick={() => {
                if (activeTool === 'highlighter') {
                  togglePopover({ kind: 'highlighter' });
                } else {
                  onSelectTool('highlighter');
                  closeAll();
                }
              }}
              aria-pressed={activeTool === 'highlighter'}
              aria-expanded={openPopover?.kind === 'highlighter'}
              aria-label={`Marca-texto (${formatThickness(penSettings.highlighterWidth)})`}
              title={`Marca-texto (${formatThickness(penSettings.highlighterWidth)}) — clique novamente para cor e espessura`}
              className={COMPACT_BTN_CLASS}
              style={getLightButtonStyle(activeTool === 'highlighter')}
            >
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full border"
                style={{
                  backgroundColor: penSettings.highlighterColor,
                  borderColor: 'var(--kt-border)',
                }}
              />
              <Highlighter size={13} strokeWidth={1.75} />
              <ChevronDown size={11} className="opacity-70" />
            </button>
            {openPopover?.kind === 'highlighter' && (
              <div className="absolute top-full left-1/2 z-50 mt-1.5 -translate-x-1/2">
                {renderHighlighterMenu()}
              </div>
            )}
          </div>

          <div className="relative">
            <button
              type="button"
              onClick={() => {
                if (activeTool === 'pen') {
                  togglePopover({ kind: 'penMenu' });
                } else {
                  onSelectTool('pen');
                  closeAll();
                }
              }}
              aria-pressed={activeTool === 'pen'}
              aria-expanded={openPopover?.kind === 'penMenu'}
              aria-label={`${activePreset.label} (${formatThickness(activePreset.width)})`}
              title={`${activePreset.label} (${formatThickness(activePreset.width)})`}
              className={COMPACT_BTN_CLASS}
              style={getLightButtonStyle(activeTool === 'pen')}
            >
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full border"
                style={{
                  backgroundColor: activeSwatchCss,
                  borderColor: 'var(--kt-border)',
                }}
              />
              <PenTool size={13} strokeWidth={1.75} />
              <ChevronDown size={11} className="opacity-70" />
            </button>
            {openPopover?.kind === 'penMenu' && (
              <div className="absolute top-full left-1/2 z-50 mt-1.5 -translate-x-1/2">
                {renderPenMenu()}
              </div>
            )}
          </div>

          <span
            className="mx-1 h-4 w-px shrink-0"
            style={{ backgroundColor: 'var(--kt-border)' }}
          />

          <button
            type="button"
            onClick={() => onSelectTool('rect')}
            aria-pressed={activeTool === 'rect'}
            aria-label="Retângulo"
            title={`Retângulo (${penSettings.shortcuts.rect.toUpperCase()})`}
            className={COMPACT_ICON_BTN_CLASS}
            style={getLightButtonStyle(activeTool === 'rect')}
          >
            <Square size={13} strokeWidth={1.75} />
          </button>

          <button
            type="button"
            onClick={() => onSelectTool('ellipse')}
            aria-pressed={activeTool === 'ellipse'}
            aria-label="Elipse"
            title={`Elipse (${penSettings.shortcuts.ellipse.toUpperCase()})`}
            className={COMPACT_ICON_BTN_CLASS}
            style={getLightButtonStyle(activeTool === 'ellipse')}
          >
            <Circle size={13} strokeWidth={1.75} />
          </button>

          <button
            type="button"
            onClick={() => onSelectTool('line')}
            aria-pressed={activeTool === 'line'}
            aria-label="Linha reta"
            title={`Linha reta (${penSettings.shortcuts.line.toUpperCase()})`}
            className={COMPACT_ICON_BTN_CLASS}
            style={getLightButtonStyle(activeTool === 'line')}
          >
            <Minus size={13} strokeWidth={1.75} className="-rotate-45" />
          </button>

          <button
            type="button"
            onClick={() => onSelectTool('text')}
            aria-pressed={activeTool === 'text'}
            aria-label="Texto"
            title={`Texto (${penSettings.shortcuts.text.toUpperCase()})`}
            className={COMPACT_ICON_BTN_CLASS}
            style={getLightButtonStyle(activeTool === 'text')}
          >
            <Type size={13} strokeWidth={1.75} />
          </button>

          <div className="relative">
            <button
              type="button"
              onClick={() => {
                if (isEraser) {
                  togglePopover({ kind: 'eraser' });
                } else {
                  onSelectTool('eraser-stroke');
                  closeAll();
                }
              }}
              aria-pressed={isEraser}
              aria-expanded={openPopover?.kind === 'eraser'}
              aria-label="Borracha"
              title={`Borracha (${penSettings.shortcuts.eraser.toUpperCase()})`}
              className={COMPACT_ICON_BTN_CLASS}
              style={getLightButtonStyle(isEraser)}
            >
              <Eraser size={13} strokeWidth={1.75} />
            </button>
            {openPopover?.kind === 'eraser' && (
              <div className="absolute top-full left-1/2 z-50 mt-1.5 -translate-x-1/2">
                {renderEraserPopover()}
              </div>
            )}
          </div>

          <span
            className="mx-1 h-4 w-px shrink-0"
            style={{ backgroundColor: 'var(--kt-border)' }}
          />

          <div className="relative flex items-center gap-1">
            <button
              type="button"
              data-testid="toolbar-more-btn"
              onClick={() => togglePopover({ kind: 'more' })}
              aria-expanded={
                openPopover?.kind === 'more' ||
                openPopover?.kind === 'margin' ||
                openPopover?.kind === 'cursor' ||
                openPopover?.kind === 'save'
              }
              className={COMPACT_BTN_CLASS}
              style={getLightButtonStyle(
                openPopover?.kind === 'more' ||
                  openPopover?.kind === 'margin' ||
                  openPopover?.kind === 'cursor' ||
                  openPopover?.kind === 'save',
              )}
            >
              <span>Mais</span>
              <ChevronDown size={11} className="opacity-70" />
            </button>

            {openPopover?.kind === 'more' && (
              <div className="absolute top-full right-0 z-50 mt-1.5">
                {renderMoreMenu({
                  includeProperties: true,
                  includeSecondaryTools: true,
                  includeHistory: true,
                })}
              </div>
            )}
            {openPopover?.kind === 'margin' && (
              <div className="absolute top-full right-0 z-50 mt-1.5">
                {renderMarginPopover()}
              </div>
            )}
            {openPopover?.kind === 'cursor' && (
              <div className="absolute top-full right-0 z-50 mt-1.5">
                {renderCursorPopover()}
              </div>
            )}
            {openPopover?.kind === 'save' && (
              <div className="absolute top-full right-0 z-50 mt-1.5">
                {renderSavePopover()}
              </div>
            )}

            {renderLayoutSwitcherButton('top-full right-0 mt-1.5')}
          </div>
        </div>
      </div>
    );
  }

  // ============================================================================
  // LAYOUT 1: CLÁSSICA (barra horizontal original preservada + ícone de layout)
  // ============================================================================
  return (
    <div
      role="toolbar"
      aria-label="Ferramentas de anotação"
      data-testid="annotation-toolbar-classica"
      className="relative z-30 flex flex-nowrap items-center justify-between gap-2 border-b px-4 py-1.5"
      style={{
        backgroundColor: 'var(--kt-surface-elevated)',
        borderColor: 'var(--kt-border)',
        color: 'var(--kt-text)',
      }}
    >
      {backdrop}

      <div className="flex flex-nowrap items-center gap-1.5">
        {/* 3 predefinições compactas de caneta */}
        <div className="relative flex items-center gap-1">
          {penSettings.penPresets.map((preset, idx) => {
            const presetIdx = idx as 0 | 1 | 2;
            const isSelected =
              activeTool === 'pen' && activePresetIdx === presetIdx;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  if (isSelected) {
                    togglePopover({ kind: 'preset', index: presetIdx });
                  } else {
                    onSelectPreset(presetIdx);
                    onSelectTool('pen');
                    closeAll();
                  }
                }}
                aria-pressed={isSelected}
                aria-label={`${preset.label} (${preset.width.toFixed(1)}px)`}
                title={`${preset.label} (${preset.width.toFixed(1)}px) — clique novamente para editar`}
                className={COMPACT_BTN_CLASS}
                style={getLightButtonStyle(isSelected)}
              >
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full border"
                  style={{
                    backgroundColor:
                      preset.color === 'auto' ? 'var(--kt-text)' : preset.color,
                    borderColor: 'var(--kt-border)',
                  }}
                />
                <span className="tabular-nums">{idx + 1}</span>
              </button>
            );
          })}

          {openPopover?.kind === 'preset' && (
            <div className="absolute top-full left-0 z-50 mt-1.5">
              {renderPresetEditor(openPopover.index)}
            </div>
          )}
        </div>

        {/* Marca-texto com cor e espessura */}
        <div className="relative">
          <button
            type="button"
            data-testid="toolbar-highlighter-btn"
            onClick={() => {
              if (activeTool === 'highlighter') {
                togglePopover({ kind: 'highlighter' });
              } else {
                onSelectTool('highlighter');
                closeAll();
              }
            }}
            aria-pressed={activeTool === 'highlighter'}
            aria-expanded={openPopover?.kind === 'highlighter'}
            title={`Marca-texto (${formatThickness(penSettings.highlighterWidth)}) — clique novamente para cor e espessura`}
            className={COMPACT_BTN_CLASS}
            style={getLightButtonStyle(activeTool === 'highlighter')}
          >
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-full border"
              style={{
                backgroundColor: penSettings.highlighterColor,
                borderColor: 'var(--kt-border)',
              }}
            />
            <Highlighter size={13} strokeWidth={1.75} />
            <span className="hidden xl:inline">Marca-texto</span>
            <ChevronDown size={11} className="opacity-70" />
          </button>

          {openPopover?.kind === 'highlighter' && (
            <div className="absolute top-full left-0 z-50 mt-1.5">
              {renderHighlighterMenu()}
            </div>
          )}
        </div>

        <span
          className="mx-0.5 h-4 w-px shrink-0"
          style={{ backgroundColor: 'var(--kt-border)' }}
        />

        {/* Formas compactas */}
        <button
          type="button"
          onClick={() => onSelectTool('line')}
          aria-pressed={activeTool === 'line'}
          aria-label="Linha reta"
          title={`Linha reta (${penSettings.shortcuts.line.toUpperCase()})`}
          className={COMPACT_ICON_BTN_CLASS}
          style={getLightButtonStyle(activeTool === 'line')}
        >
          <Minus size={13} strokeWidth={1.75} className="-rotate-45" />
        </button>

        <button
          type="button"
          onClick={() => onSelectTool('rect')}
          aria-pressed={activeTool === 'rect'}
          aria-label="Retângulo"
          title={`Retângulo (${penSettings.shortcuts.rect.toUpperCase()})`}
          className={COMPACT_ICON_BTN_CLASS}
          style={getLightButtonStyle(activeTool === 'rect')}
        >
          <Square size={13} strokeWidth={1.75} />
        </button>

        <button
          type="button"
          onClick={() => onSelectTool('ellipse')}
          aria-pressed={activeTool === 'ellipse'}
          aria-label="Elipse"
          title={`Elipse (${penSettings.shortcuts.ellipse.toUpperCase()})`}
          className={COMPACT_ICON_BTN_CLASS}
          style={getLightButtonStyle(activeTool === 'ellipse')}
        >
          <Circle size={13} strokeWidth={1.75} />
        </button>

        <span
          className="mx-0.5 h-4 w-px shrink-0"
          style={{ backgroundColor: 'var(--kt-border)' }}
        />

        {/* Borracha: por traço ou por área + tamanho variável */}
        <div
          role="group"
          aria-label="Borracha"
          className="relative flex h-7 shrink-0 items-center rounded-md border"
          style={{
            borderColor: isEraser ? 'var(--kt-accent)' : 'var(--kt-border)',
            backgroundColor: 'transparent',
          }}
        >
          <button
            type="button"
            onClick={() => {
              if (activeTool === 'eraser-stroke') {
                togglePopover({ kind: 'eraser' });
              } else {
                onSelectTool('eraser-stroke');
                closeAll();
              }
            }}
            aria-pressed={activeTool === 'eraser-stroke'}
            title={`Borracha por traço (${penSettings.shortcuts.eraser.toUpperCase()})`}
            className="kt-transition flex h-full cursor-pointer items-center gap-1 rounded-l-[5px] px-2 text-xs font-medium whitespace-nowrap"
            style={{
              backgroundColor:
                activeTool === 'eraser-stroke'
                  ? 'color-mix(in srgb, var(--kt-accent) 16%, transparent)'
                  : 'transparent',
            }}
          >
            <Eraser size={13} strokeWidth={1.75} />
            <span className="hidden sm:inline">Traço</span>
          </button>
          <span
            className="h-3.5 w-px shrink-0"
            style={{ backgroundColor: 'var(--kt-border)' }}
          />
          <button
            type="button"
            onClick={() => {
              if (activeTool === 'eraser-area') {
                togglePopover({ kind: 'eraser' });
              } else {
                onSelectTool('eraser-area');
                closeAll();
              }
            }}
            aria-pressed={activeTool === 'eraser-area'}
            title="Borracha por área"
            className="kt-transition flex h-full cursor-pointer items-center px-2 text-xs font-medium whitespace-nowrap"
            style={{
              backgroundColor:
                activeTool === 'eraser-area'
                  ? 'color-mix(in srgb, var(--kt-accent) 16%, transparent)'
                  : 'transparent',
            }}
          >
            Área
          </button>
          <span
            className="h-3.5 w-px shrink-0"
            style={{ backgroundColor: 'var(--kt-border)' }}
          />
          <button
            type="button"
            onClick={() => {
              if (!isEraser) {
                onSelectTool('eraser-stroke');
              }
              togglePopover({ kind: 'eraser' });
            }}
            aria-expanded={openPopover?.kind === 'eraser'}
            aria-label="Tamanho da borracha"
            title={`Tamanho da borracha (${penSettings.eraserRadius}px)`}
            className="kt-transition flex h-full cursor-pointer items-center rounded-r-[5px] px-1.5 font-mono-tabular text-[11px] font-medium whitespace-nowrap"
            style={{
              color:
                openPopover?.kind === 'eraser'
                  ? 'var(--kt-text)'
                  : 'var(--kt-text-muted)',
              backgroundColor:
                openPopover?.kind === 'eraser'
                  ? 'color-mix(in srgb, var(--kt-accent) 16%, transparent)'
                  : 'transparent',
            }}
          >
            {penSettings.eraserRadius}px
          </button>

          {openPopover?.kind === 'eraser' && (
            <div className="absolute top-full left-0 z-50 mt-1.5">
              {renderEraserPopover()}
            </div>
          )}
        </div>

        {/* Texto, Recorte, Laço e Mover */}
        <button
          type="button"
          onClick={() => onSelectTool('text')}
          aria-pressed={activeTool === 'text'}
          aria-label="Texto"
          title={`Bloco de texto na margem (${penSettings.shortcuts.text.toUpperCase()})`}
          className={COMPACT_BTN_CLASS}
          style={getLightButtonStyle(activeTool === 'text')}
        >
          <Type size={13} strokeWidth={1.75} />
          <span className="hidden xl:inline">Texto</span>
        </button>

        <button
          type="button"
          onClick={() => onSelectTool('clip')}
          aria-pressed={activeTool === 'clip'}
          aria-label="Recorte"
          title={`Recorte e marcação de trecho (${penSettings.shortcuts.clip.toUpperCase()})`}
          className={COMPACT_BTN_CLASS}
          style={getLightButtonStyle(activeTool === 'clip')}
        >
          <Scissors size={13} strokeWidth={1.75} />
          <span className="hidden xl:inline">Recorte</span>
        </button>

        <button
          type="button"
          onClick={() => onSelectTool('lasso')}
          aria-pressed={activeTool === 'lasso'}
          title={`Laço / seleção (${penSettings.shortcuts.lasso.toUpperCase()})`}
          className={COMPACT_BTN_CLASS}
          style={getLightButtonStyle(activeTool === 'lasso')}
        >
          <Lasso size={13} strokeWidth={1.75} />
          <span className="hidden xl:inline">Laço</span>
        </button>

        {hasSelection && (
          <button
            type="button"
            onClick={onDeleteSelection}
            title="Apagar traços selecionados"
            className="kt-btn flex h-7 shrink-0 items-center gap-1 rounded-md border px-2 text-xs font-medium text-red-400 whitespace-nowrap"
            style={{
              borderColor: 'var(--kt-border)',
              backgroundColor: 'transparent',
            }}
          >
            <Trash2 size={13} strokeWidth={1.75} />
            <span>Apagar</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => onSelectTool('pan')}
          aria-pressed={activeTool === 'pan'}
          title={`Mover página com a caneta (${penSettings.shortcuts.pan.toUpperCase()})`}
          className={COMPACT_BTN_CLASS}
          style={getLightButtonStyle(activeTool === 'pan')}
        >
          <Hand size={13} strokeWidth={1.75} />
          <span className="hidden xl:inline">Mover</span>
        </button>

        <span
          className="mx-0.5 h-4 w-px shrink-0"
          style={{ backgroundColor: 'var(--kt-border)' }}
        />

        {/* Desfazer e Refazer */}
        <button
          type="button"
          onClick={onUndo}
          disabled={!canUndo}
          aria-label="Desfazer"
          title="Desfazer (Ctrl+Z)"
          className={`${COMPACT_ICON_BTN_CLASS} disabled:opacity-35`}
          style={getLightButtonStyle(false)}
        >
          <Undo2 size={13} strokeWidth={1.75} />
        </button>

        <button
          type="button"
          onClick={onRedo}
          disabled={!canRedo}
          aria-label="Refazer"
          title="Refazer (Ctrl+Y)"
          className={`${COMPACT_ICON_BTN_CLASS} disabled:opacity-35`}
          style={getLightButtonStyle(false)}
        >
          <Redo2 size={13} strokeWidth={1.75} />
        </button>
      </div>

      <div className="flex flex-nowrap items-center gap-1.5">
        {/* Personalização do ponteiro de desenho */}
        <div className="relative">
          <button
            type="button"
            onClick={() => togglePopover({ kind: 'cursor' })}
            aria-expanded={openPopover?.kind === 'cursor'}
            title="Personalizar ponteiro de desenho (forma, tamanho, espessura e contraste)"
            className={COMPACT_BTN_CLASS}
            style={getLightButtonStyle(openPopover?.kind === 'cursor')}
          >
            <Crosshair size={13} strokeWidth={1.75} />
            <span className="hidden md:inline">Ponteiro</span>
          </button>

          {openPopover?.kind === 'cursor' && (
            <div className="absolute top-full right-0 z-50 mt-1.5">
              {renderCursorPopover()}
            </div>
          )}
        </div>

        {/* Fundo, cor e largura das margens */}
        <div className="relative">
          <button
            type="button"
            onClick={() => togglePopover({ kind: 'margin' })}
            aria-expanded={openPopover?.kind === 'margin'}
            title="Configurar fundo, cor e largura das margens"
            className={COMPACT_BTN_CLASS}
            style={getLightButtonStyle(openPopover?.kind === 'margin')}
          >
            <Sliders size={13} strokeWidth={1.75} />
            <span className="hidden md:inline">Margens</span>
          </button>

          {openPopover?.kind === 'margin' && (
            <div className="absolute top-full right-0 z-50 mt-1.5">
              {renderMarginPopover()}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={onOpenPenTest}
          title="Abrir tela de teste da caneta e pressão"
          className={COMPACT_BTN_CLASS}
          style={getLightButtonStyle(false)}
        >
          <PenTool size={13} strokeWidth={1.75} />
          <span className="hidden xl:inline">Testar caneta</span>
        </button>

        {/* Ícone discreto de salvamento automático e configuração de intervalo */}
        <div className="relative">
          <button
            type="button"
            onClick={() => togglePopover({ kind: 'save' })}
            aria-expanded={openPopover?.kind === 'save'}
            aria-label="Salvamento das anotações"
            title={saveTooltip}
            className="kt-btn flex h-7 w-7 shrink-0 items-center justify-center rounded-md border"
            style={{
              borderColor:
                openPopover?.kind === 'save'
                  ? 'var(--kt-accent)'
                  : 'transparent',
              backgroundColor: 'transparent',
              color:
                effectiveSaveStatus === 'error'
                  ? '#ef4444'
                  : effectiveSaveStatus === 'pending' ||
                      effectiveSaveStatus === 'saving'
                    ? 'var(--kt-accent)'
                    : 'var(--kt-text-muted)',
            }}
          >
            {effectiveSaveStatus === 'error' ? (
              <AlertCircle size={13} strokeWidth={1.75} />
            ) : effectiveSaveStatus === 'saving' ? (
              <Loader2 size={13} strokeWidth={1.75} className="animate-spin" />
            ) : effectiveSaveStatus === 'pending' ? (
              <Save size={13} strokeWidth={1.75} />
            ) : (
              <Check size={13} strokeWidth={1.75} />
            )}
          </button>

          {openPopover?.kind === 'save' && (
            <div className="absolute top-full right-0 z-50 mt-1.5">
              {renderSavePopover()}
            </div>
          )}
        </div>

        {/* Personalização de disposição da barra */}
        {renderLayoutSwitcherButton('top-full right-0 mt-1.5')}
      </div>
    </div>
  );
};
