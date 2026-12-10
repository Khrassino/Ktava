import React, { useEffect, useRef, useState } from 'react';
import {
  CornerDownLeft,
  ExternalLink,
  FileText,
  GripHorizontal,
  ImageIcon,
  Link2,
  Minus,
  Plus,
  Trash2,
} from 'lucide-react';
import { detectZoneFromBandX, type BandLayout } from '../core/annotations';
import {
  bandPxRectToZoneRect,
  formatCrossBookJumpLabel,
  getBlockBandRect,
  type ConnectionSide,
  type PixelRect,
} from '../core/blocksAndLinks';
import type { BlockRecord, LinkEndpoint } from '../types/ktava';

export interface OffscreenLinkJump {
  linkId: string;
  targetEndpoint: LinkEndpoint;
  targetBookTitle?: string;
  isCrossBook: boolean;
  color?: string;
  label?: string;
  curveVisible?: boolean;
}

interface MarginBlockItemProps {
  block: BlockRecord;
  bookHash: string;
  pageNumber: number;
  layout: BandLayout;
  isSelected: boolean;
  isLinkTarget: boolean;
  isAnyLinkDragging: boolean;
  interactive: boolean;
  readOnly?: boolean;
  isInLinkPickMode?: boolean;
  autoFocusBlockId: string | null;
  assetUrl: string | null;
  allJumps: OffscreenLinkJump[];
  onClearAutoFocus: () => void;
  onSelect: (blockId: string) => void;
  onPreviewUpdate: (
    pageNumber: number,
    blockId: string,
    patch: Partial<BlockRecord>,
  ) => void;
  onCommitUpdate: (
    pageNumber: number,
    blockId: string,
    patch: Partial<BlockRecord>,
    beforeSnapshot: BlockRecord,
  ) => void;
  onDelete: (pageNumber: number, blockId: string) => void;
  onJumpToOrigin: (origin: NonNullable<BlockRecord['sourceOrigin']>) => void;
  onJumpToEndpoint: (endpoint: LinkEndpoint) => void;
  onOpenInNewTab?: (endpoint: LinkEndpoint) => void;
  onCreateLink?: (endpoint: LinkEndpoint, previewText: string) => void;
  onPickAsLinkTarget?: (endpoint: LinkEndpoint, previewText: string) => void;
  onStartLinkDrag: (
    endpoint: LinkEndpoint,
    side: ConnectionSide,
    clientX: number,
    clientY: number,
  ) => void;
  onHoverLinkTarget: (endpoint: LinkEndpoint | null) => void;
}

const CONNECTION_SIDES: Array<{
  side: ConnectionSide;
  posClass: string;
  title: string;
}> = [
  { side: 'top', posClass: 'top-0 left-1/2 -translate-x-1/2 -translate-y-1/2', title: 'Ligar pelo topo' },
  { side: 'right', posClass: 'top-1/2 right-0 translate-x-1/2 -translate-y-1/2', title: 'Ligar pela direita' },
  { side: 'bottom', posClass: 'bottom-0 left-1/2 -translate-x-1/2 translate-y-1/2', title: 'Ligar por baixo' },
  { side: 'left', posClass: 'top-1/2 left-0 -translate-x-1/2 -translate-y-1/2', title: 'Ligar pela esquerda' },
];

export const MarginBlockItem: React.FC<MarginBlockItemProps> = ({
  block,
  bookHash,
  pageNumber,
  layout,
  isSelected,
  isLinkTarget,
  isAnyLinkDragging,
  interactive,
  readOnly = false,
  isInLinkPickMode = false,
  autoFocusBlockId,
  assetUrl,
  allJumps,
  onClearAutoFocus,
  onSelect,
  onPreviewUpdate,
  onCommitUpdate,
  onDelete,
  onJumpToOrigin,
  onJumpToEndpoint,
  onOpenInNewTab,
  onCreateLink,
  onPickAsLinkTarget,
  onStartLinkDrag,
  onHoverLinkTarget,
}) => {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const textEditStartRef = useRef<BlockRecord | null>(null);
  const [isEditingText, setIsEditingText] = useState(false);

  const canEdit = interactive && !readOnly;
  const canInteract = interactive || readOnly;

  const rawRect = getBlockBandRect(block, layout);
  const totalBandW =
    layout.leftMarginWidthPx + layout.pageWidthPx + layout.rightMarginWidthPx;

  // Se a margem estiver colapsada na CONSULTA e o item foi revelado por ligação,
  // mantém o bloco visível dentro da faixa da página sem deformar os dados salvos.
  const rect: PixelRect =
    readOnly &&
    ((block.zone === 'left' && layout.leftMarginWidthPx < 24) ||
      (block.zone === 'right' && layout.rightMarginWidthPx < 24))
      ? {
          left:
            block.zone === 'left'
              ? 8
              : Math.max(8, totalBandW - Math.max(150, rawRect.width) - 8),
          top: Math.max(8, Math.min(layout.pageHeightPx - 70, rawRect.top)),
          width: Math.max(150, Math.min(220, totalBandW - 16)),
          height: Math.max(56, rawRect.height),
        }
      : rawRect;

  const endpoint: LinkEndpoint = {
    bookHash,
    pageNumber,
    itemType: 'block',
    itemId: block.id,
  };

  const previewText =
    block.text?.trim() ||
    block.sourceOrigin?.excerptText?.trim() ||
    `Bloco na p.${pageNumber}`;

  useEffect(() => {
    if (canEdit && autoFocusBlockId === block.id && textareaRef.current) {
      setIsEditingText(true);
      textareaRef.current.focus();
      textareaRef.current.select();
      onClearAutoFocus();
    }
  }, [canEdit, autoFocusBlockId, block.id, onClearAutoFocus]);

  const startMove = (e: React.PointerEvent<HTMLElement>) => {
    if (!canEdit || e.button !== 0) return;
    e.stopPropagation();
    onSelect(block.id);

    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const initialBandRect: PixelRect = { ...rect };
    const beforeSnapshot: BlockRecord = { ...block };
    let latestPatch: Partial<BlockRecord> | null = null;

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startClientX;
      const dy = ev.clientY - startClientY;
      if (Math.abs(dx) < 2 && Math.abs(dy) < 2 && !latestPatch) return;

      const nextLeft = Math.max(
        4,
        Math.min(totalBandW - initialBandRect.width - 4, initialBandRect.left + dx),
      );
      const nextTop = Math.max(
        4,
        Math.min(
          layout.pageHeightPx - initialBandRect.height - 4,
          initialBandRect.top + dy,
        ),
      );

      const centerX = nextLeft + initialBandRect.width / 2;
      const nextZone = detectZoneFromBandX(centerX, layout);
      const nextNorm = bandPxRectToZoneRect(
        {
          left: nextLeft,
          top: nextTop,
          width: initialBandRect.width,
          height: initialBandRect.height,
        },
        nextZone,
        layout,
      );
      latestPatch = {
        zone: nextZone,
        x: nextNorm.x,
        y: nextNorm.y,
        width: nextNorm.width,
        height: nextNorm.height,
      };
      onPreviewUpdate(pageNumber, block.id, latestPatch);
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (latestPatch) {
        onCommitUpdate(pageNumber, block.id, latestPatch, beforeSnapshot);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const startResize = (e: React.PointerEvent<HTMLElement>) => {
    if (!canEdit || e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    onSelect(block.id);

    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const initialBandRect: PixelRect = { ...rect };
    const beforeSnapshot: BlockRecord = { ...block };
    let latestPatch: Partial<BlockRecord> | null = null;

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startClientX;
      const dy = ev.clientY - startClientY;
      const nextW = Math.max(72, initialBandRect.width + dx);
      const nextH = Math.max(44, initialBandRect.height + dy);
      const nextNorm = bandPxRectToZoneRect(
        {
          left: initialBandRect.left,
          top: initialBandRect.top,
          width: nextW,
          height: nextH,
        },
        block.zone,
        layout,
        72,
        44,
      );
      latestPatch = {
        x: nextNorm.x,
        y: nextNorm.y,
        width: nextNorm.width,
        height: nextNorm.height,
      };
      onPreviewUpdate(pageNumber, block.id, latestPatch);
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (latestPatch) {
        onCommitUpdate(pageNumber, block.id, latestPatch, beforeSnapshot);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const isTextBlock =
    block.kind === 'text' ||
    (block.kind === 'clip' && typeof block.text === 'string' && !block.assetId);
  const isImageBlock = Boolean(block.assetId);
  const fontSize = block.fontSize ?? 13;

  const canConvertClipToText =
    canEdit &&
    block.kind === 'clip' &&
    Boolean(block.assetId) &&
    Boolean(block.sourceOrigin?.excerptText?.trim());

  const handleConvertClipToText = (e: React.MouseEvent) => {
    if (!canEdit) return;
    e.stopPropagation();
    const text = block.sourceOrigin?.excerptText?.trim();
    if (!text) return;
    const beforeSnapshot: BlockRecord = { ...block };
    onCommitUpdate(
      pageNumber,
      block.id,
      {
        assetId: undefined,
        text,
        fontSize: block.fontSize ?? 13,
      },
      beforeSnapshot,
    );
  };

  const handleFontSizeStep = (delta: number, e: React.MouseEvent) => {
    if (!canEdit) return;
    e.stopPropagation();
    const beforeSnapshot: BlockRecord = { ...block };
    const nextSize = Math.max(10, Math.min(24, fontSize + delta));
    onCommitUpdate(pageNumber, block.id, { fontSize: nextSize }, beforeSnapshot);
  };

  const offscreenJumps = allJumps.filter((j) => !j.curveVisible);
  const visibleCurveJumps = allJumps.filter((j) => j.curveVisible);

  return (
    <div
      data-testid={`margin-block-${block.id}`}
      data-block-id={block.id}
      data-block-kind={block.kind}
      onPointerDown={(e) => {
        if (!canInteract) return;
        e.stopPropagation();
        if (isInLinkPickMode && onPickAsLinkTarget) {
          onPickAsLinkTarget(endpoint, previewText);
          return;
        }
        onSelect(block.id);
      }}
      onPointerEnter={() => {
        if (canEdit && isAnyLinkDragging) {
          onHoverLinkTarget(endpoint);
        }
      }}
      onPointerLeave={() => {
        if (canEdit && isAnyLinkDragging) {
          onHoverLinkTarget(null);
        }
      }}
      className={`group absolute flex flex-col rounded-lg border transition-shadow ${
        canInteract ? 'pointer-events-auto' : 'pointer-events-none'
      } ${isSelected || isLinkTarget ? 'z-30 shadow-lg' : 'z-25 shadow-sm'} ${
        isInLinkPickMode ? 'cursor-pointer ring-1 ring-[var(--kt-accent)]' : ''
      }`}
      style={{
        left: `${rect.left}px`,
        top: `${rect.top}px`,
        width: `${rect.width}px`,
        height: `${rect.height}px`,
        borderColor:
          isSelected || isLinkTarget || isInLinkPickMode
            ? 'var(--kt-accent)'
            : 'var(--kt-border)',
        boxShadow: isLinkTarget
          ? '0 0 0 2px color-mix(in srgb, var(--kt-accent) 45%, transparent)'
          : undefined,
        backgroundColor: 'var(--kt-surface-elevated)',
        color: 'var(--kt-text)',
      }}
    >
      {/* Alça superior compacta de movimentação (somente Estudo) e ações */}
      <div
        onPointerDown={startMove}
        className={`flex h-6 shrink-0 items-center justify-between gap-1 rounded-t-[7px] border-b px-1.5 text-[10px] select-none ${
          canEdit ? 'cursor-grab active:cursor-grabbing' : 'cursor-default'
        }`}
        style={{
          borderColor: 'var(--kt-border)',
          backgroundColor: 'var(--kt-surface)',
          color: 'var(--kt-text-muted)',
        }}
      >
        <div className="flex min-w-0 items-center gap-1">
          {canEdit && <GripHorizontal size={11} className="shrink-0 opacity-75" />}
          {readOnly && (
            <span className="rounded px-1 text-[9px] font-medium uppercase tracking-wide opacity-75">
              Leitura
            </span>
          )}
          {block.sourceOrigin && (
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onJumpToOrigin(block.sourceOrigin!);
              }}
              aria-label="Voltar à origem"
              title={`Voltar à origem na página ${block.sourceOrigin.pageNumber}`}
              className="flex items-center gap-0.5 rounded px-1 py-0.5 font-medium hover:underline"
              style={{ color: 'var(--kt-accent)' }}
            >
              <CornerDownLeft size={10} strokeWidth={2} />
              <span className="truncate font-mono-tabular">
                p.{block.sourceOrigin.pageNumber}
              </span>
            </button>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {isInLinkPickMode && onPickAsLinkTarget && (
            <button
              type="button"
              data-testid={`pick-link-block-${block.id}`}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onPickAsLinkTarget(endpoint, previewText);
              }}
              className="flex h-4 items-center gap-0.5 rounded px-1.5 text-[10px] font-semibold"
              style={{
                backgroundColor: 'var(--kt-accent)',
                color: 'var(--kt-accent-contrast)',
              }}
            >
              <span>Ligar aqui</span>
            </button>
          )}

          {!isInLinkPickMode && onCreateLink && isSelected && (
            <button
              type="button"
              data-testid={`create-link-block-${block.id}`}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onCreateLink(endpoint, previewText);
              }}
              aria-label="Criar ligação a partir deste bloco"
              title="Criar ligação"
              className="flex h-4 items-center gap-0.5 rounded px-1 text-[10px] font-medium hover:opacity-100"
              style={{ color: 'var(--kt-accent)' }}
            >
              <Link2 size={10} />
              <span>Ligar</span>
            </button>
          )}

          {canConvertClipToText && (
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={handleConvertClipToText}
              aria-label="Converter recorte em texto"
              title="Converter recorte em texto editável"
              className="flex h-4 items-center gap-0.5 rounded px-1 text-[10px] hover:opacity-100"
              style={{ color: 'var(--kt-text)' }}
            >
              <FileText size={10} />
            </button>
          )}

          {canEdit && isTextBlock && isSelected && (
            <>
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => handleFontSizeStep(-1, e)}
                aria-label="Diminuir fonte do bloco"
                title="Diminuir fonte"
                className="flex h-4 w-4 items-center justify-center rounded hover:bg-black/10"
              >
                <Minus size={9} />
              </button>
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => handleFontSizeStep(1, e)}
                aria-label="Aumentar fonte do bloco"
                title="Aumentar fonte"
                className="flex h-4 w-4 items-center justify-center rounded hover:bg-black/10"
              >
                <Plus size={9} />
              </button>
            </>
          )}

          {canEdit && (
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onDelete(pageNumber, block.id);
              }}
              aria-label="Remover bloco"
              title="Remover bloco"
              className="flex h-4 w-4 items-center justify-center rounded opacity-70 hover:text-red-400 hover:opacity-100"
            >
              <Trash2 size={10} />
            </button>
          )}
        </div>
      </div>

      {/* Conteúdo interno: texto ou imagem */}
      <div className="relative min-h-0 flex-1 overflow-hidden rounded-b-[7px]">
        {isTextBlock ? (
          <textarea
            ref={textareaRef}
            aria-label="Texto da anotação"
            value={block.text ?? ''}
            placeholder={canEdit ? 'Escreva uma nota...' : ''}
            readOnly={!canEdit}
            onFocus={() => {
              if (!canEdit) return;
              setIsEditingText(true);
              if (!textEditStartRef.current) {
                textEditStartRef.current = { ...block };
              }
            }}
            onChange={(e) => {
              if (!canEdit) return;
              onPreviewUpdate(pageNumber, block.id, { text: e.target.value });
            }}
            onBlur={() => {
              if (!canEdit) return;
              setIsEditingText(false);
              const before = textEditStartRef.current;
              textEditStartRef.current = null;
              if (before && before.text !== block.text) {
                onCommitUpdate(
                  pageNumber,
                  block.id,
                  { text: block.text ?? '' },
                  before,
                );
              }
            }}
            onPointerDown={(e) => {
              if (!canInteract) return;
              e.stopPropagation();
              if (isInLinkPickMode && onPickAsLinkTarget) {
                e.preventDefault();
                onPickAsLinkTarget(endpoint, previewText);
                return;
              }
              onSelect(block.id);
            }}
            className={`h-full w-full resize-none bg-transparent p-2 leading-snug outline-none ${
              canEdit
                ? isEditingText
                  ? 'cursor-text'
                  : 'cursor-text'
                : 'cursor-default select-text'
            }`}
            style={{
              fontSize: `${fontSize}px`,
              color: 'var(--kt-text)',
            }}
          />
        ) : isImageBlock ? (
          assetUrl ? (
            <img
              src={assetUrl}
              alt={
                block.kind === 'clip'
                  ? 'Recorte da página'
                  : 'Imagem colada na margem'
              }
              draggable={false}
              onPointerDown={startMove}
              className={`h-full w-full bg-white/95 object-contain ${
                canEdit ? 'cursor-grab active:cursor-grabbing' : 'cursor-default'
              }`}
            />
          ) : (
            <div
              onPointerDown={startMove}
              className="flex h-full w-full items-center justify-center text-xs"
              style={{ color: 'var(--kt-text-muted)' }}
            >
              <ImageIcon size={16} />
            </div>
          )
        ) : null}
      </div>

      {/* Marcadores discretos bidirecionais nas duas pontas (faixa inferior dedicada, sem cobrir texto) */}
      {allJumps.length > 0 && (
        <div
          className="flex shrink-0 flex-wrap items-center justify-end gap-1 border-t px-1.5 py-1"
          style={{
            borderColor: 'color-mix(in srgb, var(--kt-border) 55%, transparent)',
            backgroundColor: 'color-mix(in srgb, var(--kt-surface-elevated) 55%, transparent)',
          }}
        >
          {visibleCurveJumps.map((jmp) => {
            const destLabel = jmp.isCrossBook
              ? `${jmp.targetBookTitle || 'Outro livro'}, p.${jmp.targetEndpoint.pageNumber}`
              : jmp.targetEndpoint.bookHash === bookHash
                ? `Mesmo livro, p.${jmp.targetEndpoint.pageNumber}`
                : `p.${jmp.targetEndpoint.pageNumber}`;
            return (
              <button
                key={jmp.linkId}
                type="button"
                data-testid={`link-marker-${jmp.linkId}`}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onJumpToEndpoint(jmp.targetEndpoint);
                }}
                title={
                  jmp.label
                    ? `${jmp.label} · Ligado a ${destLabel}`
                    : `Ligado a ${destLabel}`
                }
                className="flex h-4 w-4 items-center justify-center rounded-full border shadow-sm transition-transform hover:scale-110"
                style={{
                  backgroundColor: 'var(--kt-surface)',
                  borderColor: jmp.color || 'var(--kt-accent)',
                  color: jmp.color || 'var(--kt-accent)',
                }}
              >
                <Link2 size={9} strokeWidth={2.2} />
              </button>
            );
          })}

          {offscreenJumps.map((jmp) => {
            const badgeText = jmp.isCrossBook
              ? formatCrossBookJumpLabel(
                  jmp.targetBookTitle,
                  jmp.targetEndpoint.pageNumber,
                )
              : `→ p.${jmp.targetEndpoint.pageNumber}`;
            const destLabel = jmp.isCrossBook
              ? `${jmp.targetBookTitle || 'Outro livro'}, página ${jmp.targetEndpoint.pageNumber}`
              : `mesmo livro, página ${jmp.targetEndpoint.pageNumber}`;
            return (
              <div
                key={jmp.linkId}
                className="flex items-center overflow-hidden rounded border shadow-sm"
                style={{
                  backgroundColor: 'var(--kt-surface)',
                  borderColor: jmp.color || 'var(--kt-accent)',
                }}
              >
                <button
                  type="button"
                  data-testid={`jump-badge-${jmp.linkId}`}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onJumpToEndpoint(jmp.targetEndpoint);
                  }}
                  title={
                    jmp.label
                      ? `${jmp.label} — abrir na Consulta (${destLabel})`
                      : `Abrir na Consulta (${destLabel})`
                  }
                  className="flex max-w-[150px] items-center gap-1 truncate px-1.5 py-0.5 font-mono-tabular text-[10px] font-semibold hover:opacity-85"
                  style={{ color: jmp.color || 'var(--kt-accent)' }}
                >
                  <Link2 size={9} className="shrink-0" />
                  <span className="truncate">{badgeText}</span>
                </button>
                {onOpenInNewTab && (
                  <button
                    type="button"
                    data-testid={`open-new-tab-${jmp.linkId}`}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenInNewTab(jmp.targetEndpoint);
                    }}
                    title={`Abrir ${destLabel} em nova aba`}
                    aria-label={`Abrir ${destLabel} em nova aba`}
                    className="flex h-4 w-4 items-center justify-center border-l opacity-75 hover:opacity-100"
                    style={{
                      borderColor: 'var(--kt-border)',
                      color: 'var(--kt-text-muted)',
                    }}
                  >
                    <ExternalLink size={9} />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* 4 pontos de ligação por arraste (somente Estudo) */}
      {canEdit &&
        CONNECTION_SIDES.map((item) => (
          <button
            key={item.side}
            type="button"
            data-testid={`connect-handle-${block.id}-${item.side}`}
            aria-label={item.title}
            title={item.title}
            onPointerDown={(e) => {
              e.stopPropagation();
              e.preventDefault();
              onSelect(block.id);
              onStartLinkDrag(endpoint, item.side, e.clientX, e.clientY);
            }}
            className={`absolute h-3 w-3 rounded-full border shadow-sm transition-opacity ${
              item.posClass
            } ${
              isSelected || isAnyLinkDragging
                ? 'opacity-100'
                : 'opacity-0 group-hover:opacity-100'
            }`}
            style={{
              backgroundColor: 'var(--kt-surface)',
              borderColor: 'var(--kt-accent)',
              cursor: 'crosshair',
            }}
          />
        ))}

      {/* Alça de redimensionamento no canto inferior direito (somente Estudo) */}
      {canEdit && (
        <div
          role="presentation"
          data-testid={`resize-handle-${block.id}`}
          onPointerDown={startResize}
          title="Redimensionar bloco"
          className={`absolute right-0 bottom-0 h-3.5 w-3.5 cursor-nwse-resize rounded-br-[6px] transition-opacity ${
            isSelected ? 'opacity-100' : 'opacity-0 group-hover:opacity-80'
          }`}
          style={{
            background:
              'linear-gradient(135deg, transparent 48%, var(--kt-accent) 48%, var(--kt-accent) 72%, transparent 72%)',
          }}
        />
      )}
    </div>
  );
};
