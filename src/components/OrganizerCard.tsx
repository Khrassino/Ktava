import React, { useRef, useState } from 'react';
import { MoreHorizontal } from 'lucide-react';
import {
  deriveDefaultLabelCode,
  formatOrganizerItemCount,
  getOrganizerPalette,
  resolveOrganizerKind,
  resolveOrganizerTexture,
} from '../core/organizerStyle';
import { useCoverPalette } from '../hooks/useCoverPalette';
import { useNotebookProximity } from '../hooks/useNotebookProximity';
import type {
  AnimationIntensity,
  BookRecord,
  CollectionRecord,
  OrganizerTexture,
} from '../types/ktava';

const CARDBOARD_GRAIN_URI =
  'url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%27140%27 height=%27140%27 viewBox=%270 0 140 140%27%3E%3Cfilter id=%27c%27 x=%270%27 y=%270%27 width=%27100%25%27 height=%27100%25%27%3E%3CfeTurbulence type=%27fractalNoise%27 baseFrequency=%270.95%27 numOctaves=%273%27 stitchTiles=%27stitch%27/%3E%3CfeColorMatrix type=%27saturate%27 values=%270%27/%3E%3C/filter%3E%3Crect width=%27100%25%27 height=%27100%25%27 filter=%27url(%23c)%27 opacity=%270.22%27/%3E%3C/svg%3E")';

const LINEN_WEAVE_URI =
  'repeating-linear-gradient(0deg, rgba(255,255,255,0.06) 0px, rgba(255,255,255,0.06) 1px, transparent 1px, transparent 4px), repeating-linear-gradient(90deg, rgba(0,0,0,0.09) 0px, rgba(0,0,0,0.09) 1px, transparent 1px, transparent 4px)';

const LEATHER_GRAIN_URI =
  'url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%27140%27 height=%27140%27 viewBox=%270 0 140 140%27%3E%3Cfilter id=%27n%27 x=%270%27 y=%270%27 width=%27100%25%27 height=%27100%25%27%3E%3CfeTurbulence type=%27fractalNoise%27 baseFrequency=%270.72%27 numOctaves=%273%27 stitchTiles=%27stitch%27/%3E%3CfeDiffuseLighting surfaceScale=%271.4%27 lighting-color=%27%23ffffff%27%3E%3CfeDistantLight azimuth=%2745%27 elevation=%2755%27/%3E%3C/feDiffuseLighting%3E%3C/filter%3E%3Crect width=%27100%25%27 height=%27100%25%27 filter=%27url(%23n)%27 opacity=%270.65%27/%3E%3C/svg%3E")';

function renderTextureLayer(texture: OrganizerTexture): React.ReactNode {
  if (texture === 'linho') {
    return (
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{ backgroundImage: LINEN_WEAVE_URI, opacity: 0.7 }}
      />
    );
  }
  if (texture === 'couro') {
    return (
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-24 mix-blend-overlay"
        style={{
          backgroundImage: LEATHER_GRAIN_URI,
          backgroundSize: '110px 110px',
        }}
      />
    );
  }
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 mix-blend-multiply"
      style={{
        backgroundImage: CARDBOARD_GRAIN_URI,
        backgroundSize: '120px 120px',
      }}
    />
  );
}

/** Lombada miniatura colorida com a paleta real da primeira página do livro */
const MiniBookSpine: React.FC<{
  book: BookRecord;
  index: number;
  total: number;
  isLg: boolean;
}> = ({ book, index, total, isLg }) => {
  const palette = useCoverPalette(book.contentHash, book.coverDataUrl);
  const heightPct = 82 + ((index * 17) % 14);
  const isRightmost = index === total - 1;
  const pullX = isRightmost ? 22 : index === total - 2 ? 12 : 4 + index * 3;
  const liftY = isRightmost ? 8 : index % 2 === 0 ? 4 : 2;
  const tiltDeg = isRightmost ? 3.5 : index % 2 === 0 ? 0.6 : -0.4;

  return (
    <div
      title={book.title}
      className="relative flex h-full shrink-0 flex-col justify-between overflow-hidden border-r"
      style={{
        flex: total <= 2 ? '0 0 36%' : '1 1 0%',
        maxWidth: isLg ? '34px' : '24px',
        minWidth: isLg ? '14px' : '9px',
        height: `${heightPct}%`,
        alignSelf: 'flex-end',
        borderRadius: '2px 2px 1px 1px',
        background: `linear-gradient(90deg, ${palette.spine} 0%, ${palette.base} 42%, color-mix(in srgb, ${palette.base} 88%, #fff) 68%, ${palette.spine} 100%)`,
        borderColor: 'rgba(0,0,0,0.34)',
        boxShadow: '2px 0 6px rgba(0,0,0,0.32)',
        transformOrigin: 'center bottom',
        transform: `translate(calc(var(--nb-open, 0) * ${pullX}px), calc(var(--nb-open, 0) * -${liftY}px)) rotate(calc(var(--nb-open, 0) * ${tiltDeg}deg))`,
        willChange: 'transform',
      }}
    >
      {/* Faixas sutis de lombada */}
      <span
        className="mx-auto mt-2 block w-[68%] rounded-full"
        style={{ height: '2px', backgroundColor: 'rgba(255,255,255,0.42)' }}
      />
      <span
        className="mx-auto mb-2 block w-[55%] rounded-full"
        style={{ height: '1.5px', backgroundColor: 'rgba(0,0,0,0.28)' }}
      />
    </div>
  );
};

interface OrganizerCardProps {
  collection: CollectionRecord;
  books: BookRecord[];
  size?: 'sm' | 'lg';
  animationIntensity?: AnimationIntensity;
  disableProximity?: boolean;
  onOpen?: (collectionId: string) => void;
  onCustomize?: (collection: CollectionRecord) => void;
  onContextMenuOrganizer?: (
    collection: CollectionRecord,
    x: number,
    y: number,
  ) => void;
  onDropBook?: (bookHash: string, collectionId: string) => void;
  isExternalDropTarget?: boolean;
  onStartPointerDrag?: (e: React.PointerEvent) => void;
  isDragging?: boolean;
  shouldSuppressClick?: () => boolean;
  shelfItemKey?: string;
  reorderIndicator?: 'before' | 'after' | null;
}

export const OrganizerCard: React.FC<OrganizerCardProps> = ({
  collection,
  books,
  size = 'sm',
  animationIntensity = 'normal',
  disableProximity = false,
  onOpen,
  onCustomize,
  onContextMenuOrganizer,
  onDropBook,
  isExternalDropTarget = false,
  onStartPointerDrag,
  isDragging = false,
  shouldSuppressClick,
  shelfItemKey,
  reorderIndicator = null,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [isDragTarget, setIsDragTarget] = useState(false);
  const showDropHighlight = !isDragging && (isDragTarget || isExternalDropTarget);

  const isLg = size === 'lg';
  const kind = resolveOrganizerKind(collection.kind);
  const palette = getOrganizerPalette(collection.palette);
  const texture = resolveOrganizerTexture(collection.texture);
  const labelCode = (
    collection.labelCode?.trim() || deriveDefaultLabelCode(collection.name)
  )
    .toUpperCase()
    .slice(0, 6);

  const effectiveIntensity: AnimationIntensity = disableProximity
    ? 'desativada'
    : animationIntensity;
  useNotebookProximity(rootRef, effectiveIntensity, size);

  const visiblePreviewBooks = books.slice(0, 4);
  const spineBooks = books.slice(0, 6);
  const countLabel = formatOrganizerItemCount(books.length);

  const handleDragOver = (e: React.DragEvent) => {
    if (!onDropBook) return;
    if (!e.dataTransfer.types.includes('application/x-ktava-book')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (!isDragTarget) setIsDragTarget(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setIsDragTarget(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    setIsDragTarget(false);
    if (!onDropBook) return;
    const bookHash = e.dataTransfer.getData('application/x-ktava-book');
    if (!bookHash) return;
    e.preventDefault();
    e.stopPropagation();
    onDropBook(bookHash, collection.id);
  };

  const handleContextMenu = (e: React.MouseEvent) => {
    if (!onContextMenuOrganizer) return;
    e.preventDefault();
    e.stopPropagation();
    onContextMenuOrganizer(collection, e.clientX, e.clientY);
  };

  // =========================================================================
  // 1. PASTA (Pasta de escritório / manila com aba superior e itens espiando)
  // =========================================================================
  const renderFolder = () => (
    <div
      className="relative h-full w-full"
      style={{
        perspective: isLg ? '1200px' : '780px',
        transformStyle: 'preserve-3d',
      }}
    >
      {/* Aba traseira da pasta */}
      <div
        aria-hidden="true"
        className="absolute inset-x-0 bottom-0 overflow-hidden border shadow-md"
        style={{
          top: isLg ? '22px' : '14px',
          borderRadius: isLg ? '4px 12px 12px 12px' : '3px 9px 9px 9px',
          background: `linear-gradient(180deg, ${palette.dark} 0%, ${palette.base} 100%)`,
          borderColor: palette.border,
          transform: 'translateZ(-4px)',
        }}
      >
        {renderTextureLayer(texture)}
      </div>

      {/* Lingüeta/aba superior com código impresso */}
      <div
        aria-hidden="true"
        className="absolute top-0 left-0 flex items-center overflow-hidden border border-b-0 px-2.5"
        style={{
          width: '48%',
          height: isLg ? '26px' : '18px',
          borderRadius: isLg ? '10px 12px 0 0' : '7px 8px 0 0',
          background: `linear-gradient(180deg, ${palette.light} 0%, ${palette.base} 100%)`,
          borderColor: palette.border,
          transform: 'translateZ(-3.5px)',
        }}
      >
        <span
          className="truncate font-mono text-[9px] font-semibold tracking-wider uppercase"
          style={{ color: palette.ink, opacity: 0.85 }}
        >
          {labelCode}
        </span>
      </div>

      {/* Capas reais dos livros dentro da pasta saindo levemente pela abertura */}
      {visiblePreviewBooks.map((b, idx) => {
        const offsetPct = 10 + idx * 7;
        const rot = (idx - (visiblePreviewBooks.length - 1) / 2) * 3.8;
        const liftPx = 12 + idx * 4;
        return (
          <div
            key={b.contentHash}
            aria-hidden="true"
            className="pointer-events-none absolute overflow-hidden rounded-[4px] border shadow-md"
            style={{
              left: `${offsetPct}%`,
              right: `${Math.max(8, 28 - idx * 5)}%`,
              top: isLg ? `${16 + idx * 5}px` : `${11 + idx * 3}px`,
              height: '58%',
              backgroundColor: '#F5EFE2',
              borderColor: 'rgba(0,0,0,0.22)',
              transformOrigin: 'center bottom',
              transform: `translateZ(${-3 + idx * 0.4}px) translateY(calc(var(--nb-open, 0) * -${liftPx}px - ${isLg ? 8 : 4}px)) rotate(calc(${rot}deg + var(--nb-open, 0) * ${rot * 0.7}deg))`,
              willChange: 'transform',
            }}
          >
            {b.coverDataUrl ? (
              <img
                src={b.coverDataUrl}
                alt=""
                className="h-full w-full object-cover"
                draggable={false}
              />
            ) : (
              <div
                className="h-full w-full"
                style={{
                  background: 'linear-gradient(135deg, #EAE1CF 0%, #D4C8AF 100%)',
                }}
              />
            )}
          </div>
        );
      })}

      {/* Folha frontal basculante da pasta (abre suavemente para frente ao aproximar o mouse) */}
      <div
        className="absolute inset-x-0 bottom-0 flex flex-col justify-between overflow-hidden border p-3.5"
        style={{
          top: isLg ? '40px' : '27px',
          borderRadius: isLg ? '10px 10px 14px 14px' : '7px 7px 10px 10px',
          background: `linear-gradient(168deg, ${palette.light} 0%, ${palette.base} 52%, ${palette.dark} 100%)`,
          borderColor: palette.border,
          boxShadow: isLg
            ? '0 22px 42px -14px rgba(0,0,0,0.6), inset 0 1px 0 rgba(255,255,255,0.28)'
            : '0 12px 24px -10px rgba(0,0,0,0.52), inset 0 1px 0 rgba(255,255,255,0.24)',
          transformOrigin: 'center bottom',
          transform:
            'translateZ(1px) rotateX(calc(var(--nb-open, 0) * -22deg))',
          willChange: 'transform',
        }}
      >
        {renderTextureLayer(texture)}

        {/* Vinco superior sutil da dobra */}
        <div
          aria-hidden="true"
          className="pointer-events-none relative h-px w-full opacity-35"
          style={{
            background:
              'linear-gradient(90deg, transparent 0%, rgba(255,255,255,0.65) 20%, rgba(255,255,255,0.65) 80%, transparent 100%)',
          }}
        />

        {/* Etiqueta adesiva de papel na frente */}
        <div
          className="relative z-10 mt-auto rounded-[5px] border px-2.5 py-2 shadow-sm"
          style={{
            backgroundColor: palette.labelBg,
            borderColor: 'rgba(60, 48, 34, 0.2)',
            color: palette.labelInk,
          }}
        >
          <div className="truncate font-display text-xs font-semibold leading-tight">
            {collection.name}
          </div>
          <div className="mt-0.5 flex items-center justify-between font-mono text-[10px] opacity-65">
            <span>{countLabel}</span>
            <span>{labelCode}</span>
          </div>
        </div>
      </div>
    </div>
  );

  // =========================================================================
  // 2. CAIXA (Caixa organizadora com tampa que levanta e porta-etiqueta metálico)
  // =========================================================================
  const renderBox = () => (
    <div
      className="relative h-full w-full"
      style={{
        perspective: isLg ? '1200px' : '780px',
        transformStyle: 'preserve-3d',
      }}
    >
      {/* Interior escuro da caixa + livros visíveis sob a tampa */}
      <div
        aria-hidden="true"
        className="absolute inset-x-1 bottom-0 overflow-hidden rounded-b-[10px]"
        style={{
          top: isLg ? '34px' : '22px',
          backgroundColor: '#1E1B18',
          transform: 'translateZ(-3px)',
        }}
      />

      {visiblePreviewBooks.map((b, idx) => {
        const offsetPct = 8 + idx * 9;
        return (
          <div
            key={b.contentHash}
            aria-hidden="true"
            className="pointer-events-none absolute overflow-hidden rounded-[3px] border shadow"
            style={{
              left: `${offsetPct}%`,
              right: `${Math.max(8, 34 - idx * 7)}%`,
              top: isLg ? '28px' : '18px',
              height: '44%',
              backgroundColor: '#F5EFE2',
              borderColor: 'rgba(0,0,0,0.28)',
              transform: `translateZ(${-2.5 + idx * 0.3}px) translateY(calc(var(--nb-open, 0) * -${12 + idx * 3}px))`,
              willChange: 'transform',
            }}
          >
            {b.coverDataUrl ? (
              <img
                src={b.coverDataUrl}
                alt=""
                className="h-full w-full object-cover"
                draggable={false}
              />
            ) : (
              <div className="h-full w-full bg-[#E5DCCB]" />
            )}
          </div>
        );
      })}

      {/* Corpo rígido da caixa organizadora */}
      <div
        className="absolute inset-x-[3px] bottom-0 flex flex-col items-center justify-between overflow-hidden border p-3.5"
        style={{
          top: isLg ? '40px' : '27px',
          borderRadius: isLg ? '0 0 12px 12px' : '0 0 9px 9px',
          background: `linear-gradient(180deg, ${palette.dark} 0%, ${palette.base} 18%, ${palette.base} 82%, ${palette.dark} 100%)`,
          borderColor: palette.border,
          boxShadow: isLg
            ? '0 22px 44px -14px rgba(0,0,0,0.62)'
            : '0 14px 26px -10px rgba(0,0,0,0.54)',
          transform: 'translateZ(0.5px)',
        }}
      >
        {renderTextureLayer(texture)}

        {/* Recorte discreto de pegada/alça logo abaixo da tampa */}
        <div
          aria-hidden="true"
          className="relative z-10 mt-1 rounded-full"
          style={{
            width: isLg ? '46px' : '30px',
            height: isLg ? '10px' : '6px',
            backgroundColor: 'rgba(0,0,0,0.44)',
            boxShadow: 'inset 0 2px 3px rgba(0,0,0,0.65), 0 1px 0 rgba(255,255,255,0.16)',
          }}
        />

        {/* Porta-etiqueta metálico estilo arquivo */}
        <div
          className="relative z-10 my-auto w-[86%] rounded-[5px] border-2 p-[3px] shadow-md"
          style={{
            backgroundColor: palette.metal,
            borderColor: 'rgba(0,0,0,0.34)',
            boxShadow:
              'inset 0 1px 0 rgba(255,255,255,0.48), 0 3px 8px rgba(0,0,0,0.32)',
          }}
        >
          <div
            className="rounded-[2px] px-2 py-2 text-center"
            style={{
              backgroundColor: palette.labelBg,
              color: palette.labelInk,
            }}
          >
            <div className="truncate font-display text-xs font-semibold leading-tight">
              {collection.name}
            </div>
            <div className="mt-0.5 truncate whitespace-nowrap font-mono text-[8.5px] tracking-wide uppercase opacity-65">
              {labelCode} · {countLabel}
            </div>
          </div>
        </div>

        {/* Cantoneiras inferiores discretas */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute right-2 bottom-2 left-2 flex justify-between opacity-35"
        >
          <span
            className="h-2.5 w-2.5 border-b border-l"
            style={{ borderColor: palette.ink }}
          />
          <span
            className="h-2.5 w-2.5 border-r border-b"
            style={{ borderColor: palette.ink }}
          />
        </div>
      </div>

      {/* Tampa removível da caixa (levanta suavemente ao aproximar o mouse) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 z-20 overflow-hidden border"
        style={{
          top: isLg ? '14px' : '9px',
          height: isLg ? '34px' : '23px',
          borderRadius: isLg ? '8px 8px 4px 4px' : '6px 6px 3px 3px',
          background: `linear-gradient(180deg, ${palette.light} 0%, ${palette.base} 70%, ${palette.dark} 100%)`,
          borderColor: palette.border,
          boxShadow:
            '0 6px 14px -4px rgba(0,0,0,0.48), inset 0 1px 0 rgba(255,255,255,0.32)',
          transformOrigin: 'center top',
          transform:
            'translateZ(2px) translateY(calc(var(--nb-open, 0) * -14px)) rotateX(calc(var(--nb-open, 0) * 16deg))',
          willChange: 'transform',
        }}
      >
        {renderTextureLayer(texture)}
      </div>
    </div>
  );

  // =========================================================================
  // 3. BOX (Box rígido de livros mostrando as lombadas reais deslizando p/ fora)
  // =========================================================================
  const renderSlipcase = () => (
    <div
      className="relative h-full w-full overflow-visible"
      style={{
        perspective: isLg ? '1200px' : '780px',
        transformStyle: 'preserve-3d',
      }}
    >
      {/* Cavidade traseira do box */}
      <div
        aria-hidden="true"
        className="absolute inset-0 rounded-[8px] border"
        style={{
          background: `linear-gradient(180deg, ${palette.dark} 0%, #171513 100%)`,
          borderColor: palette.border,
          boxShadow: isLg
            ? '0 24px 46px -16px rgba(0,0,0,0.65)'
            : '0 14px 26px -10px rgba(0,0,0,0.56)',
          transform: 'translateZ(-4px)',
        }}
      />

      {/* Lombadas reais alinhadas na cavidade direita (deslizam ao aproximar o mouse) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-[7px] right-[5px] bottom-[7px] left-[42%] z-10 flex items-end gap-[2px] overflow-visible"
        style={{ transform: 'translateZ(-1px)' }}
      >
        {spineBooks.length > 0 ? (
          spineBooks.map((b, idx) => (
            <MiniBookSpine
              key={b.contentHash}
              book={b}
              index={idx}
              total={spineBooks.length}
              isLg={isLg}
            />
          ))
        ) : (
          <div className="flex h-full w-full items-center justify-center rounded-r-[4px] border border-dashed border-white/15 text-[10px] text-white/35">
            Vazio
          </div>
        )}
      </div>

      {/* Estrutura rígida esquerda / topo / base do box */}
      <div
        className="absolute inset-y-0 left-0 z-20 flex w-[45%] flex-col justify-between overflow-hidden border-r px-2.5 py-2.5"
        style={{
          borderRadius: isLg ? '8px 0 0 8px' : '6px 0 0 6px',
          background: `linear-gradient(105deg, ${palette.light} 0%, ${palette.base} 52%, ${palette.dark} 100%)`,
          borderColor: 'rgba(0,0,0,0.34)',
          boxShadow: '4px 0 12px -4px rgba(0,0,0,0.48), inset 0 1px 0 rgba(255,255,255,0.22)',
          transform: 'translateZ(1px)',
        }}
      >
        {renderTextureLayer(texture)}

        <div
          className="relative z-10 mt-1 rounded-[3px] border px-1.5 py-1 text-center"
          style={{
            backgroundColor: palette.labelBg,
            borderColor: 'rgba(0,0,0,0.18)',
            color: palette.labelInk,
          }}
        >
          <div className="truncate font-mono text-[9px] font-bold tracking-wider uppercase">
            {labelCode}
          </div>
        </div>

        <div
          className="relative z-10 mt-auto min-w-0 space-y-0.5 text-left"
          style={{ color: palette.ink }}
        >
          <div
            title={collection.name}
            className="line-clamp-2 break-words font-display text-[10.5px] font-semibold leading-tight"
          >
            {collection.name}
          </div>
          <div className="truncate font-mono text-[9px] opacity-75">{countLabel}</div>
        </div>
      </div>

      {/* Bordas superior e inferior rígidas do box abraçando os livros */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-0 right-0 left-[43%] z-20 h-[7px] rounded-tr-[8px]"
        style={{
          background: `linear-gradient(180deg, ${palette.light} 0%, ${palette.base} 100%)`,
          boxShadow: '0 2px 4px rgba(0,0,0,0.35)',
          transform: 'translateZ(1.5px)',
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute right-0 bottom-0 left-[43%] z-20 h-[7px] rounded-br-[8px]"
        style={{
          background: `linear-gradient(180deg, ${palette.dark} 0%, ${palette.base} 100%)`,
          boxShadow: '0 -2px 4px rgba(0,0,0,0.28)',
          transform: 'translateZ(1.5px)',
        }}
      />
    </div>
  );

  const handleMenuButtonClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (onContextMenuOrganizer) {
      const rect = e.currentTarget.getBoundingClientRect();
      onContextMenuOrganizer(collection, rect.right, rect.bottom + 6);
      return;
    }
    onCustomize?.(collection);
  };

  return (
    <article
      className={`group relative flex flex-col items-center ${reorderIndicator ? '' : 'hover:z-30 focus-within:z-30'}`}
      onPointerDown={onStartPointerDrag}
      onDragStart={(e) => e.preventDefault()}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      onContextMenu={handleContextMenu}
      data-organizer-id={collection.id}
      data-organizer-drop-id={onDropBook ? collection.id : undefined}
      data-shelf-item-key={shelfItemKey}
      data-organizer-kind={kind}
      data-organizer-dragging={isDragging ? 'true' : 'false'}
      data-drop-hover={showDropHighlight ? 'true' : 'false'}
      data-reorder-indicator={reorderIndicator ?? undefined}
    >
      <div className="relative w-full p-2.5 sm:p-3">
        {isDragging && (
          <div
            aria-hidden="true"
            data-testid="organizer-drag-origin-slot"
            className="pointer-events-none absolute inset-2.5 rounded-[14px] border-2 border-dashed kt-transition sm:inset-3"
            style={{
              borderColor: 'color-mix(in srgb, var(--kt-border) 95%, var(--kt-text-muted))',
              backgroundColor: 'color-mix(in srgb, var(--kt-surface) 38%, transparent)',
            }}
          />
        )}

        <div
          ref={rootRef}
          data-notebook-cover="true"
          data-organizer-visual="true"
          data-open-amount="0.00"
          className={`relative aspect-[3/4] w-full select-none ${isDragging ? 'pointer-events-none opacity-0' : ''}`}
          style={
            {
              '--nb-open': showDropHighlight ? '1' : '0',
            } as React.CSSProperties
          }
        >
          {onOpen ? (
            <button
              type="button"
              onClick={() => {
                if (shouldSuppressClick?.()) return;
                onOpen(collection.id);
              }}
              aria-label={`Abrir ${collection.name} (${countLabel})`}
              className="block h-full w-full cursor-pointer text-left focus-visible:outline-2 focus-visible:outline-[var(--kt-accent)] focus-visible:outline-offset-4"
            >
              {kind === 'caixa'
                ? renderBox()
                : kind === 'box'
                  ? renderSlipcase()
                  : renderFolder()}
            </button>
          ) : (
            <div className="h-full w-full">
              {kind === 'caixa'
                ? renderBox()
                : kind === 'box'
                  ? renderSlipcase()
                  : renderFolder()}
            </div>
          )}

          {/* Realce discreto ao arrastar um livro sobre o organizador */}
          {showDropHighlight && (
            <>
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -inset-2 z-40 rounded-2xl border-2 border-dashed"
                style={{
                  borderColor: 'var(--kt-accent)',
                  backgroundColor:
                    'color-mix(in srgb, var(--kt-accent) 12%, transparent)',
                }}
              />
              <div
                data-testid="organizer-drop-label"
                aria-hidden="true"
                className="pointer-events-none absolute -bottom-8 left-1/2 z-50 -translate-x-1/2 whitespace-nowrap rounded-lg border px-2.5 py-1 text-[11px] font-semibold shadow-lg backdrop-blur-md"
                style={{
                  backgroundColor:
                    'color-mix(in srgb, var(--kt-surface-elevated) 95%, transparent)',
                  borderColor: 'var(--kt-accent)',
                  color: 'var(--kt-accent)',
                }}
              >
                Soltar em {collection.name}
              </div>
            </>
          )}
        </div>

        {/* Botão discreto de ações no canto superior direito (mesmo menu do botão direito) */}
        {!isDragging && (onContextMenuOrganizer || onCustomize) && (
          <button
            type="button"
            data-no-drag="true"
            onClick={handleMenuButtonClick}
            aria-label={`Opções de ${collection.name}`}
            title="Ações do organizador"
            className="kt-btn absolute top-4.5 right-4.5 z-30 flex h-7 w-7 items-center justify-center rounded-md border opacity-0 shadow-sm backdrop-blur-sm kt-transition group-hover:opacity-100 focus-visible:opacity-100"
            style={{
              backgroundColor:
                'color-mix(in srgb, var(--kt-surface) 92%, transparent)',
              borderColor: 'var(--kt-border)',
              color: 'var(--kt-text)',
            }}
          >
            <MoreHorizontal size={13} strokeWidth={1.85} />
          </button>
        )}
      </div>
    </article>
  );
};
