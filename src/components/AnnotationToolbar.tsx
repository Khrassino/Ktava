import React, { useEffect, useState } from 'react';
import {
  Check,
  Circle,
  Crosshair,
  Eraser,
  Hand,
  Highlighter,
  Lasso,
  Minus,
  PenTool,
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
import { MARGIN_BACKGROUND_PRESETS } from '../core/themes';
import type {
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

interface AnnotationToolbarProps {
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

const PEN_COLOR_SWATCHES = [
  { label: 'Automática', value: 'auto' },
  { label: 'Rubrica', value: '#C44536' },
  { label: 'Azul', value: '#2F6DA3' },
  { label: 'Verde', value: '#3F7D58' },
  { label: 'Âmbar', value: '#C47F2C' },
  { label: 'Roxo', value: '#7B527A' },
];

const COMPACT_BTN_CLASS =
  'flex h-7 shrink-0 items-center gap-1.5 rounded-md border px-2 text-xs font-medium whitespace-nowrap kt-transition';

const COMPACT_ICON_BTN_CLASS =
  'flex h-7 w-7 shrink-0 items-center justify-center rounded-md border kt-transition';

function getLightButtonStyle(isActive: boolean): React.CSSProperties {
  return {
    borderColor: isActive ? 'var(--kt-accent)' : 'var(--kt-border)',
    backgroundColor: isActive
      ? 'color-mix(in srgb, var(--kt-accent) 14%, transparent)'
      : 'transparent',
    color: 'var(--kt-text)',
  };
}

export const AnnotationToolbar: React.FC<AnnotationToolbarProps> = ({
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
  const [editingPresetIdx, setEditingPresetIdx] = useState<0 | 1 | 2 | null>(null);
  const [showEraserPopover, setShowEraserPopover] = useState(false);
  const [showMarginPopover, setShowMarginPopover] = useState(false);
  const [showCursorPopover, setShowCursorPopover] = useState(false);
  const [showSavePopover, setShowSavePopover] = useState(false);

  const anyPopoverOpen =
    editingPresetIdx !== null ||
    showEraserPopover ||
    showMarginPopover ||
    showCursorPopover ||
    showSavePopover;

  useEffect(() => {
    onOverlayOpenChange?.(anyPopoverOpen);
  }, [anyPopoverOpen, onOverlayOpenChange]);

  const closeAllPopovers = () => {
    setEditingPresetIdx(null);
    setShowEraserPopover(false);
    setShowMarginPopover(false);
    setShowCursorPopover(false);
    setShowSavePopover(false);
  };

  const updateCursorSettings = (patch: Partial<DrawingCursorSettings>) => {
    onUpdatePenSettings({
      cursor: {
        ...penSettings.cursor,
        ...patch,
      },
    });
  };

  const isEraser =
    activeTool === 'eraser-stroke' || activeTool === 'eraser-area';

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

  const saveTooltip = hasUnsavedChanges
    ? `Alterações pendentes (${formatAutoSaveIntervalLabel(penSettings.autoSaveInterval)}) — clique para salvar ou configurar`
    : `Salvo localmente (${formatAutoSaveIntervalLabel(penSettings.autoSaveInterval)}) — clique para configurar`;

  return (
    <div
      role="toolbar"
      aria-label="Ferramentas de anotação"
      className="relative z-30 flex flex-nowrap items-center justify-between gap-2 border-b px-4 py-1.5"
      style={{
        backgroundColor: 'var(--kt-surface-elevated)',
        borderColor: 'var(--kt-border)',
        color: 'var(--kt-text)',
      }}
    >
      {anyPopoverOpen && (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-40 cursor-default"
          onPointerDown={closeAllPopovers}
        />
      )}

      <div className="flex flex-nowrap items-center gap-1.5">
        {/* 3 predefinições compactas de caneta */}
        <div className="relative flex items-center gap-1">
          {penSettings.penPresets.map((preset, idx) => {
            const presetIdx = idx as 0 | 1 | 2;
            const isSelected =
              activeTool === 'pen' &&
              penSettings.activePresetIndex === presetIdx;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  setShowEraserPopover(false);
                  setShowMarginPopover(false);
                  setShowCursorPopover(false);
                  setShowSavePopover(false);
                  if (isSelected) {
                    setEditingPresetIdx((prev) =>
                      prev === presetIdx ? null : presetIdx,
                    );
                  } else {
                    onSelectPreset(presetIdx);
                    onSelectTool('pen');
                    setEditingPresetIdx(null);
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

          {editingPresetIdx !== null && (
            <div
              className="absolute top-full left-0 z-50 mt-1.5 w-64 cursor-default space-y-3 rounded-xl border p-3.5 shadow-xl"
              style={{
                backgroundColor: 'var(--kt-surface)',
                borderColor: 'var(--kt-border)',
              }}
            >
              <div className="flex items-center justify-between text-xs font-semibold">
                <span>{penSettings.penPresets[editingPresetIdx].label}</span>
                <button
                  type="button"
                  onClick={() => setEditingPresetIdx(null)}
                  aria-label="Fechar edição de caneta"
                >
                  <X size={13} />
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {PEN_COLOR_SWATCHES.map((sw) => {
                  const active =
                    penSettings.penPresets[editingPresetIdx].color === sw.value;
                  return (
                    <button
                      key={sw.value}
                      type="button"
                      onClick={() =>
                        onUpdatePreset(editingPresetIdx, { color: sw.value })
                      }
                      title={sw.label}
                      className="flex items-center gap-1 rounded-md border px-2 py-1 text-[11px]"
                      style={{
                        borderColor: active
                          ? 'var(--kt-accent)'
                          : 'var(--kt-border)',
                        backgroundColor: active
                          ? 'var(--kt-surface-elevated)'
                          : 'transparent',
                      }}
                    >
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{
                          backgroundColor:
                            sw.value === 'auto' ? 'var(--kt-text)' : sw.value,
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
                    {penSettings.penPresets[editingPresetIdx].width.toFixed(1)}px
                  </span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={10}
                  step={0.5}
                  value={penSettings.penPresets[editingPresetIdx].width}
                  onChange={(e) =>
                    onUpdatePreset(editingPresetIdx, {
                      width: Number(e.target.value),
                    })
                  }
                  className="w-full accent-[var(--kt-accent)]"
                />
              </label>
            </div>
          )}
        </div>

        {/* Marca-texto */}
        <button
          type="button"
          onClick={() => onSelectTool('highlighter')}
          aria-pressed={activeTool === 'highlighter'}
          title={`Marca-texto (${penSettings.shortcuts.highlighter.toUpperCase()})`}
          className={COMPACT_BTN_CLASS}
          style={getLightButtonStyle(activeTool === 'highlighter')}
        >
          <Highlighter size={13} strokeWidth={1.75} />
          <span className="hidden xl:inline">Marca-texto</span>
        </button>

        <span className="mx-0.5 h-4 w-px shrink-0" style={{ backgroundColor: 'var(--kt-border)' }} />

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

        <span className="mx-0.5 h-4 w-px shrink-0" style={{ backgroundColor: 'var(--kt-border)' }} />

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
              setEditingPresetIdx(null);
              setShowMarginPopover(false);
              setShowCursorPopover(false);
              setShowSavePopover(false);
              if (activeTool === 'eraser-stroke') {
                setShowEraserPopover((v) => !v);
              } else {
                onSelectTool('eraser-stroke');
                setShowEraserPopover(false);
              }
            }}
            aria-pressed={activeTool === 'eraser-stroke'}
            title={`Borracha por traço (${penSettings.shortcuts.eraser.toUpperCase()})`}
            className="flex h-full items-center gap-1 rounded-l-[5px] px-2 text-xs font-medium whitespace-nowrap kt-transition"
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
          <span className="h-3.5 w-px shrink-0" style={{ backgroundColor: 'var(--kt-border)' }} />
          <button
            type="button"
            onClick={() => {
              setEditingPresetIdx(null);
              setShowMarginPopover(false);
              setShowCursorPopover(false);
              setShowSavePopover(false);
              if (activeTool === 'eraser-area') {
                setShowEraserPopover((v) => !v);
              } else {
                onSelectTool('eraser-area');
                setShowEraserPopover(false);
              }
            }}
            aria-pressed={activeTool === 'eraser-area'}
            title="Borracha por área"
            className="flex h-full items-center px-2 text-xs font-medium whitespace-nowrap kt-transition"
            style={{
              backgroundColor:
                activeTool === 'eraser-area'
                  ? 'color-mix(in srgb, var(--kt-accent) 16%, transparent)'
                  : 'transparent',
            }}
          >
            Área
          </button>
          <span className="h-3.5 w-px shrink-0" style={{ backgroundColor: 'var(--kt-border)' }} />
          <button
            type="button"
            onClick={() => {
              setEditingPresetIdx(null);
              setShowMarginPopover(false);
              setShowCursorPopover(false);
              setShowSavePopover(false);
              if (!isEraser) {
                onSelectTool('eraser-stroke');
              }
              setShowEraserPopover((v) => !v);
            }}
            aria-expanded={showEraserPopover}
            aria-label="Tamanho da borracha"
            title={`Tamanho da borracha (${penSettings.eraserRadius}px)`}
            className="flex h-full items-center rounded-r-[5px] px-1.5 font-mono-tabular text-[11px] font-medium whitespace-nowrap kt-transition"
            style={{
              color: showEraserPopover ? 'var(--kt-text)' : 'var(--kt-text-muted)',
              backgroundColor: showEraserPopover
                ? 'color-mix(in srgb, var(--kt-accent) 16%, transparent)'
                : 'transparent',
            }}
          >
            {penSettings.eraserRadius}px
          </button>

          {showEraserPopover && (
            <div
              className="absolute top-full left-0 z-50 mt-1.5 w-64 cursor-default space-y-3 rounded-xl border p-3.5 shadow-xl"
              style={{
                backgroundColor: 'var(--kt-surface)',
                borderColor: 'var(--kt-border)',
              }}
            >
              <div className="flex items-center justify-between text-xs font-semibold">
                <span>Tamanho da borracha</span>
                <button
                  type="button"
                  onClick={() => setShowEraserPopover(false)}
                  aria-label="Fechar tamanho da borracha"
                >
                  <X size={13} />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div
                  className="flex h-20 items-center justify-center overflow-hidden rounded-lg border"
                  style={{ backgroundColor: '#FFFFFF', borderColor: 'var(--kt-border)' }}
                >
                  <DrawingCursorSvg
                    variant="eraser"
                    cursorStyle={penSettings.cursor.style}
                    size={Math.min(68, penSettings.eraserRadius * 2)}
                    thickness={penSettings.cursor.thickness}
                    fg={lightPreviewCursor.fg}
                    halo={lightPreviewCursor.halo}
                  />
                </div>
                <div
                  className="flex h-20 items-center justify-center overflow-hidden rounded-lg border"
                  style={{ backgroundColor: '#1A1A1D', borderColor: 'var(--kt-border)' }}
                >
                  <DrawingCursorSvg
                    variant="eraser"
                    cursorStyle={penSettings.cursor.style}
                    size={Math.min(68, penSettings.eraserRadius * 2)}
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
                      className="rounded-md border py-1 font-mono-tabular text-[11px] font-medium"
                      style={{
                        borderColor: active
                          ? 'var(--kt-accent)'
                          : 'var(--kt-border)',
                        backgroundColor: active
                          ? 'var(--kt-surface-elevated)'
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
            className="flex h-7 shrink-0 items-center gap-1 rounded-md border px-2 text-xs font-medium text-red-400 whitespace-nowrap"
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

        <span className="mx-0.5 h-4 w-px shrink-0" style={{ backgroundColor: 'var(--kt-border)' }} />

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
            onClick={() => {
              setEditingPresetIdx(null);
              setShowEraserPopover(false);
              setShowMarginPopover(false);
              setShowSavePopover(false);
              setShowCursorPopover((v) => !v);
            }}
            aria-expanded={showCursorPopover}
            title="Personalizar ponteiro de desenho (forma, tamanho, espessura e contraste)"
            className={COMPACT_BTN_CLASS}
            style={getLightButtonStyle(showCursorPopover)}
          >
            <Crosshair size={13} strokeWidth={1.75} />
            <span className="hidden md:inline">Ponteiro</span>
          </button>

          {showCursorPopover && (
            <div
              className="absolute top-full right-0 z-50 mt-1.5 max-h-[75vh] w-80 cursor-default space-y-3.5 overflow-y-auto rounded-xl border p-4 shadow-xl"
              style={{
                backgroundColor: 'var(--kt-surface)',
                borderColor: 'var(--kt-border)',
              }}
            >
              <div className="flex items-center justify-between text-xs font-semibold">
                <span>Ponteiro de desenho</span>
                <button
                  type="button"
                  onClick={() => setShowCursorPopover(false)}
                  aria-label="Fechar ajustes do ponteiro"
                >
                  <X size={13} />
                </button>
              </div>

              {/* Pré-visualização em fundo claro e escuro */}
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
                        className="rounded-md border px-2 py-1.5 text-xs font-medium"
                        style={{
                          borderColor: active
                            ? 'var(--kt-accent)'
                            : 'var(--kt-border)',
                          backgroundColor: active
                            ? 'var(--kt-surface-elevated)'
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

              <div className="space-y-1.5 border-t pt-2.5" style={{ borderColor: 'var(--kt-border)' }}>
                <span className="text-[11px]" style={{ color: 'var(--kt-text-muted)' }}>
                  Cor e adaptação aos temas
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {([
                    { id: 'auto', label: 'Automática' },
                    { id: 'accent', label: 'Destaque' },
                    { id: 'custom', label: 'Personalizada' },
                  ] as Array<{ id: DrawingCursorColorMode; label: string }>).map(
                    (opt) => {
                      const active = penSettings.cursor.colorMode === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() =>
                            updateCursorSettings({ colorMode: opt.id })
                          }
                          aria-pressed={active}
                          className="rounded-md border px-2 py-1 text-[11px] font-medium"
                          style={{
                            borderColor: active
                              ? 'var(--kt-accent)'
                              : 'var(--kt-border)',
                            backgroundColor: active
                              ? 'var(--kt-surface-elevated)'
                              : 'transparent',
                          }}
                        >
                          {opt.label}
                        </button>
                      );
                    },
                  )}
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
          )}
        </div>

        {/* Fundo, cor e largura das margens */}
        <div className="relative">
          <button
            type="button"
            onClick={() => {
              setEditingPresetIdx(null);
              setShowEraserPopover(false);
              setShowCursorPopover(false);
              setShowSavePopover(false);
              setShowMarginPopover((v) => !v);
            }}
            aria-expanded={showMarginPopover}
            title="Configurar fundo, cor e largura das margens"
            className={COMPACT_BTN_CLASS}
            style={getLightButtonStyle(showMarginPopover)}
          >
            <Sliders size={13} strokeWidth={1.75} />
            <span className="hidden md:inline">Margens</span>
          </button>

          {showMarginPopover && (
            <div
              className="absolute top-full right-0 z-50 mt-1.5 max-h-[75vh] w-80 cursor-default space-y-3.5 overflow-y-auto rounded-xl border p-4 shadow-xl"
              style={{
                backgroundColor: 'var(--kt-surface)',
                borderColor: 'var(--kt-border)',
              }}
            >
              <div className="flex items-center justify-between text-xs font-semibold">
                <span>Margens contínuas</span>
                <button
                  type="button"
                  onClick={() => setShowMarginPopover(false)}
                  aria-label="Fechar ajustes de margem"
                >
                  <X size={13} />
                </button>
              </div>

              <div className="space-y-1.5">
                <span className="text-[11px]" style={{ color: 'var(--kt-text-muted)' }}>
                  Padrão de fundo
                </span>
                <div className="grid grid-cols-2 gap-1.5">
                  {([
                    { id: 'liso', label: 'Liso' },
                    { id: 'pautado', label: 'Pautado' },
                    { id: 'pontilhado', label: 'Pontilhado' },
                    { id: 'quadriculado', label: 'Quadriculado' },
                  ] as Array<{ id: MarginPattern; label: string }>).map((opt) => {
                    const active = marginPattern === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() =>
                          onUpdateBookMargins({ marginPattern: opt.id })
                        }
                        className="rounded-md border px-2.5 py-1.5 text-xs font-medium"
                        style={{
                          borderColor: active
                            ? 'var(--kt-accent)'
                            : 'var(--kt-border)',
                          backgroundColor: active
                            ? 'var(--kt-surface-elevated)'
                            : 'transparent',
                        }}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1.5 border-t pt-2.5" style={{ borderColor: 'var(--kt-border)' }}>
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
                        className="flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium"
                        style={{
                          borderColor: active
                            ? 'var(--kt-accent)'
                            : 'var(--kt-border)',
                          backgroundColor: active
                            ? 'var(--kt-surface-elevated)'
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
                    className="flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium"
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
                  <span style={{ color: 'var(--kt-text-muted)' }}>
                    Margem esquerda
                  </span>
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
                    onUpdateBookMargins({
                      leftMarginRatio: Number(e.target.value),
                    })
                  }
                  className="w-full accent-[var(--kt-accent)]"
                />
              </label>

              <label className="block space-y-1 text-xs">
                <div className="flex justify-between">
                  <span style={{ color: 'var(--kt-text-muted)' }}>
                    Margem direita
                  </span>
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
                    onUpdateBookMargins({
                      rightMarginRatio: Number(e.target.value),
                    })
                  }
                  className="w-full accent-[var(--kt-accent)]"
                />
              </label>

              <label className="block space-y-1 border-t pt-2.5 text-xs" style={{ borderColor: 'var(--kt-border)' }}>
                <div className="flex justify-between">
                  <span style={{ color: 'var(--kt-text-muted)' }}>
                    Suavização
                  </span>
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
            onClick={() => {
              setEditingPresetIdx(null);
              setShowEraserPopover(false);
              setShowMarginPopover(false);
              setShowCursorPopover(false);
              setShowSavePopover((v) => !v);
            }}
            aria-expanded={showSavePopover}
            aria-label="Salvamento das anotações"
            title={saveTooltip}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border kt-transition"
            style={{
              borderColor: showSavePopover ? 'var(--kt-accent)' : 'transparent',
              backgroundColor: 'transparent',
              color: hasUnsavedChanges
                ? 'var(--kt-accent)'
                : 'var(--kt-text-muted)',
            }}
          >
            {hasUnsavedChanges ? (
              <Save size={13} strokeWidth={1.75} />
            ) : (
              <Check size={13} strokeWidth={1.75} />
            )}
          </button>

          {showSavePopover && (
            <div
              className="absolute top-full right-0 z-50 mt-1.5 w-64 cursor-default space-y-3 rounded-xl border p-3.5 shadow-xl"
              style={{
                backgroundColor: 'var(--kt-surface)',
                borderColor: 'var(--kt-border)',
              }}
            >
              <div className="flex items-center justify-between text-xs font-semibold">
                <span>Salvamento automático</span>
                <button
                  type="button"
                  onClick={() => setShowSavePopover(false)}
                  aria-label="Fechar opções de salvamento"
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
                        className="rounded-md border px-2 py-1.5 text-xs font-medium"
                        style={{
                          borderColor: active
                            ? 'var(--kt-accent)'
                            : 'var(--kt-border)',
                          backgroundColor: active
                            ? 'var(--kt-surface-elevated)'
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
                style={{ borderColor: 'var(--kt-border)', color: 'var(--kt-text-muted)' }}
              >
                <span>
                  {hasUnsavedChanges
                    ? 'Alterações pendentes'
                    : lastSavedAt
                      ? `Salvo às ${new Date(lastSavedAt).toLocaleTimeString('pt-BR', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}`
                      : 'Tudo salvo'}
                </span>
                {hasUnsavedChanges && (
                  <button
                    type="button"
                    onClick={() => {
                      onSaveNow();
                    }}
                    className="rounded-md border px-2 py-1 text-[11px] font-medium"
                    style={{
                      borderColor: 'var(--kt-accent)',
                      backgroundColor: 'var(--kt-surface-elevated)',
                      color: 'var(--kt-text)',
                    }}
                  >
                    Salvar agora
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
