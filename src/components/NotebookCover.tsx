import React from 'react';
import {
  getNotebookEphemeraLevel,
  pickNotebookPalette,
} from '../core/notebookStyle';
import type { BookAnnotationSummary, BookRecord } from '../types/ktava';

interface NotebookCoverProps {
  book: BookRecord;
  annotationSummary?: BookAnnotationSummary;
  size?: 'sm' | 'lg';
  className?: string;
}

// Textura sutil de couro granulado offline (SVG turbulence data-URI)
const LEATHER_GRAIN_DATA_URI =
  'url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%27140%27 height=%27140%27 viewBox=%270 0 140 140%27%3E%3Cfilter id=%27n%27 x=%270%27 y=%270%27 width=%27100%25%27 height=%27100%25%27%3E%3CfeTurbulence type=%27fractalNoise%27 baseFrequency=%270.72%27 numOctaves=%273%27 stitchTiles=%27stitch%27/%3E%3CfeDiffuseLighting surfaceScale=%271.45%27 lighting-color=%27%23ffffff%27%3E%3CfeDistantLight azimuth=%2745%27 elevation=%2752%27/%3E%3C/feDiffuseLighting%3E%3C/filter%3E%3Crect width=%27100%25%27 height=%27100%25%27 filter=%27url(%23n)%27 opacity=%270.85%27/%3E%3C/svg%3E")';

// Padrão de barras verticais sutis para a ficha de estudo inferior
const BARCODE_HEIGHTS = [2, 1, 3, 1, 1, 2, 1, 2, 3, 1, 2, 1, 1, 3, 2, 1, 2, 1];

export const NotebookCover: React.FC<NotebookCoverProps> = ({
  book,
  annotationSummary,
  size = 'sm',
  className = '',
}) => {
  const palette = pickNotebookPalette(book.contentHash);
  const totalAnnotations = annotationSummary?.totalCount ?? 0;
  const level = getNotebookEphemeraLevel(totalAnnotations);
  const isLg = size === 'lg';

  const sampleColors = annotationSummary?.sampleColors ?? [];
  const primaryTabColor = sampleColors[0] ?? '#EAB308';
  const secondaryCardColor = sampleColors[1] ?? '#D96459';
  const tertiaryTabColor = sampleColors[2] ?? '#5897C4';

  const yearLabel = new Date(book.addedAt).getFullYear().toString();
  const topCardLabel = annotationSummary?.firstAnnotatedPage
    ? `p. ${annotationSummary.firstAnnotatedPage}`
    : 'Notas';

  const outerRadiusClass = isLg
    ? 'rounded-l-[6px] rounded-r-[18px]'
    : 'rounded-l-[3px] rounded-r-[12px]';
  const stitchRadius = isLg ? '3px 12px 12px 3px' : '2px 8px 8px 2px';
  const stitchInset = isLg ? 9 : 5;

  return (
    <div
      data-testid={isLg ? 'inspect-notebook-cover' : undefined}
      data-ephemera-level={level}
      className={`relative aspect-[3/4] w-full select-none ${className}`}
    >
      {/* Inserções visuais que saem para fora conforme o volume de anotações cresce */}
      {level >= 5 && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute z-0 rounded-b-[2px] shadow-md"
          style={{
            left: '20%',
            bottom: isLg ? '-20px' : '-10px',
            width: isLg ? '16px' : '9px',
            height: isLg ? '30px' : '15px',
            background:
              'linear-gradient(180deg, #9A2B36 0%, #7C1E28 100%)',
            clipPath: 'polygon(0 0, 100% 0, 100% 100%, 50% 76%, 0 100%)',
          }}
        />
      )}

      {/* Nível 2+: Cartão creme pautado saindo pelo topo */}
      {level >= 2 && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute z-0 flex flex-col justify-start overflow-hidden border shadow-md"
          style={{
            left: '21%',
            top: isLg ? '-28px' : '-13px',
            width: isLg ? '44%' : '46%',
            height: isLg ? '54px' : '26px',
            transform: 'rotate(-3.6deg)',
            transformOrigin: 'bottom left',
            borderRadius: isLg ? '6px 6px 2px 2px' : '3px 3px 1px 1px',
            backgroundColor: '#F3EEE3',
            borderColor: 'rgba(120, 108, 88, 0.35)',
            boxShadow: '0 6px 14px -6px rgba(0, 0, 0, 0.48)',
            padding: isLg ? '5px 8px' : '3px 5px',
          }}
        >
          <span
            className="truncate font-serif italic"
            style={{
              fontSize: isLg ? '11px' : '6.5px',
              lineHeight: 1.15,
              color: '#3E3930',
            }}
          >
            {isLg ? `${topCardLabel} · Notas` : topCardLabel}
          </span>
          <div
            className="mt-1 space-y-[3px]"
            style={{ opacity: 0.45 }}
          >
            <div className="h-px w-full bg-[#8A7D68]" />
            {isLg && <div className="h-px w-4/5 bg-[#8A7D68]" />}
          </div>
        </div>
      )}

      {/* Nível 1+: Aba marcadora principal na borda direita */}
      {level >= 1 && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute z-0 flex items-center justify-end border shadow-md"
          style={{
            right: isLg ? '-28px' : '-11px',
            top: '25%',
            width: isLg ? '44px' : '18px',
            height: isLg ? '24px' : '12px',
            transform: 'rotate(2deg)',
            borderRadius: isLg ? '0 6px 6px 0' : '0 3px 3px 0',
            backgroundColor: primaryTabColor,
            borderColor: 'rgba(255, 255, 255, 0.5)',
            boxShadow: '0 4px 10px -4px rgba(0, 0, 0, 0.45)',
          }}
        >
          {isLg && (
            <span
              className="mr-2 text-[9px] font-bold tracking-tight"
              style={{ color: 'rgba(20, 20, 22, 0.78)' }}
            >
              {annotationSummary?.strokesCount || 1}
            </span>
          )}
        </div>
      )}

      {/* Nível 5: Adesivo/etiqueta clara no lado direito superior */}
      {level >= 5 && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute z-0 flex flex-col items-center justify-center rounded-lg border-2 shadow-md"
          style={{
            right: isLg ? '-32px' : '-13px',
            top: '39%',
            width: isLg ? '48px' : '21px',
            height: isLg ? '66px' : '30px',
            transform: 'rotate(-2.5deg)',
            backgroundColor: '#EAE4DA',
            borderColor: '#F8F5F0',
            boxShadow: '0 6px 14px -6px rgba(0, 0, 0, 0.52)',
          }}
        >
          <span
            className="h-[7px] w-[7px] rounded-full"
            style={{ backgroundColor: tertiaryTabColor }}
          />
          {isLg && (
            <>
              <div className="mt-1.5 h-[2px] w-5 rounded-full bg-[#7E7466]/60" />
              <div className="mt-1 h-[2px] w-3.5 rounded-full bg-[#7E7466]/45" />
              <span className="mt-1.5 text-[8px] font-bold text-[#4A4338]">
                {annotationSummary?.annotatedPagesCount ?? 0}p
              </span>
            </>
          )}
        </div>
      )}

      {/* Nível 4+: Cartão colorido angulado saindo pela direita inferior */}
      {level >= 4 && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute z-0 flex flex-col justify-between overflow-hidden border-2 shadow-md"
          style={{
            right: isLg ? '-34px' : '-14px',
            bottom: '13%',
            width: isLg ? '64px' : '27px',
            height: isLg ? '74px' : '33px',
            transform: 'rotate(7deg)',
            transformOrigin: 'left center',
            borderRadius: isLg ? '10px' : '5px',
            backgroundColor: '#F8F6F2',
            borderColor: '#FFFFFF',
            boxShadow: '0 8px 18px -6px rgba(0, 0, 0, 0.54)',
          }}
        >
          <div
            className="w-full"
            style={{
              height: '44%',
              backgroundColor: secondaryCardColor,
            }}
          />
          <div className="flex flex-1 flex-col justify-center gap-1 px-2">
            <div className="h-[2px] w-3/4 rounded-full bg-[#3A3532]/30" />
            {isLg && (
              <span className="text-[8.5px] font-semibold text-[#3A3532]/80">
                {annotationSummary?.linksCount
                  ? `${annotationSummary.linksCount} lig.`
                  : `${annotationSummary?.blocksCount ?? 0} n.`}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Nível 3+: Ficha de estudo perfurada saindo pela base */}
      {level >= 3 && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute z-0 flex flex-col items-center justify-end overflow-hidden border shadow-md"
          style={{
            left: '40%',
            bottom: isLg ? '-30px' : '-13px',
            width: isLg ? '36%' : '38%',
            height: isLg ? '44px' : '20px',
            transform: 'rotate(2.2deg)',
            transformOrigin: 'top center',
            borderRadius: isLg ? '2px 2px 5px 5px' : '1px 1px 3px 3px',
            background:
              'linear-gradient(135deg, #F4F0E8 0%, #E7E0D4 65%, #EAE6F0 100%)',
            borderColor: 'rgba(130, 120, 106, 0.35)',
            boxShadow: '0 8px 16px -6px rgba(0, 0, 0, 0.52)',
            padding: isLg ? '5px 7px' : '2px 4px',
          }}
        >
          <div className="flex w-full items-end justify-between gap-[1.5px]">
            {BARCODE_HEIGHTS.map((h, i) => (
              <span
                key={i}
                className="flex-1 bg-[#2E2A26]/70"
                style={{
                  height: isLg ? `${h * 5}px` : `${h * 2.2}px`,
                }}
              />
            ))}
          </div>
          {isLg && (
            <span className="mt-1 text-[7px] font-mono tracking-widest text-[#4B443B]/75">
              {totalAnnotations} REGISTROS
            </span>
          )}
        </div>
      )}

      {/* Corpo principal da capa dura do caderno */}
      <div
        className={`relative z-10 flex h-full w-full overflow-hidden ${outerRadiusClass}`}
        style={{
          backgroundColor: palette.base,
          backgroundImage: `radial-gradient(circle at 75% 22%, ${palette.edgeHighlight}, transparent 56%), linear-gradient(155deg, ${palette.base} 0%, ${palette.spine} 100%)`,
          boxShadow: isLg
            ? '0 26px 52px -16px rgba(0, 0, 0, 0.62), 0 8px 18px -6px rgba(0, 0, 0, 0.42), inset 0 1px 0 rgba(255,255,255,0.22), inset -1px 0 0 rgba(255,255,255,0.14), inset 0 -2px 4px rgba(0,0,0,0.28)'
            : '0 14px 26px -10px rgba(0, 0, 0, 0.55), 0 4px 10px -4px rgba(0, 0, 0, 0.35), inset 0 1px 0 rgba(255,255,255,0.2), inset -1px 0 0 rgba(255,255,255,0.12)',
        }}
      >
        {/* Lombada esquerda envolvida em couro + vinco de abertura */}
        <div
          className="relative h-full shrink-0"
          style={{
            width: '10%',
            background: `linear-gradient(90deg, ${palette.spine} 0%, ${palette.base} 52%, rgba(0,0,0,0.36) 84%, ${palette.edgeHighlight} 96%, rgba(0,0,0,0.2) 100%)`,
          }}
          aria-hidden="true"
        >
          <div
            className="absolute inset-0 opacity-35 mix-blend-soft-light"
            style={{
              backgroundImage: LEATHER_GRAIN_DATA_URI,
              backgroundSize: isLg ? '130px 130px' : '90px 90px',
            }}
          />
        </div>

        {/* Face frontal em couro com encarte da capa do PDF */}
        <div
          className="relative flex h-full min-w-0 flex-1 flex-col overflow-hidden"
          style={{
            padding: book.coverDataUrl
              ? isLg
                ? '18px 18px 18px 14px'
                : '9px 9px 9px 7px'
              : 0,
          }}
        >
          {book.coverDataUrl ? (
            <div className="relative flex h-full w-full flex-col justify-between">
              <div
                className="flex items-center justify-between font-semibold tracking-wider uppercase opacity-80"
                style={{
                  color: palette.ink,
                  fontSize: isLg ? '8.5px' : '5px',
                  marginBottom: isLg ? '8px' : '4px',
                }}
              >
                <span className="truncate pr-1">Ktava</span>
                <span className="shrink-0 tabular-nums">{yearLabel}</span>
              </div>

              <div
                className="relative min-h-0 flex-1 overflow-hidden border shadow-inner"
                style={{
                  borderRadius: isLg ? '8px' : '5px',
                  borderColor: 'rgba(255, 255, 255, 0.22)',
                  backgroundColor: '#F6F4EE',
                  boxShadow:
                    'inset 0 1px 4px rgba(0,0,0,0.18), 0 4px 10px -4px rgba(0,0,0,0.42)',
                }}
              >
                <img
                  src={book.coverDataUrl}
                  alt={`Capa de ${book.title}`}
                  className="h-full w-full object-cover"
                  loading={isLg ? 'eager' : 'lazy'}
                  style={{
                    filter: 'brightness(0.97) contrast(1.03)',
                  }}
                />
                <div
                  className="pointer-events-none absolute inset-0"
                  style={{
                    background:
                      'linear-gradient(125deg, rgba(255,255,255,0.08) 0%, transparent 45%, rgba(0,0,0,0.08) 100%)',
                  }}
                />
              </div>

              <div
                className="truncate text-center font-medium tracking-wider uppercase opacity-80"
                style={{
                  color: palette.ink,
                  fontSize: isLg ? '8px' : '4.5px',
                  marginTop: isLg ? '8px' : '4px',
                }}
              >
                {book.author || `${book.pageCount} pág.`}
              </div>
            </div>
          ) : (
            <div
              className="flex h-full w-full flex-col justify-between"
              style={{
                padding: isLg ? '22px 22px 20px 18px' : '12px 12px 10px 10px',
                background: `radial-gradient(circle at 72% 28%, ${palette.edgeHighlight}, transparent 58%), linear-gradient(160deg, ${palette.base} 0%, ${palette.spine} 100%)`,
                color: palette.ink,
              }}
            >
              <div
                className="flex items-center justify-between font-semibold tracking-wider uppercase opacity-75"
                style={{ fontSize: isLg ? '9.5px' : '6px' }}
              >
                <span>Ktava</span>
                <span className="tabular-nums">{yearLabel}</span>
              </div>

              <div className="my-auto text-center">
                <div
                  className="font-display font-bold tracking-tight text-balance"
                  style={{
                    fontSize: isLg ? '21px' : '11.5px',
                    lineHeight: 1.12,
                    textShadow: '0 1px 2px rgba(0,0,0,0.32)',
                  }}
                >
                  {book.title}
                </div>
                <div
                  className="mx-auto mt-3 grid w-3/5 grid-cols-9 gap-[2px] opacity-30"
                  aria-hidden="true"
                >
                  {Array.from({ length: 27 }).map((_, i) => (
                    <span
                      key={i}
                      className="aspect-square rounded-full"
                      style={{ backgroundColor: palette.ink }}
                    />
                  ))}
                </div>
              </div>

              <div
                className="truncate text-center font-medium tracking-wider uppercase opacity-80"
                style={{ fontSize: isLg ? '9px' : '5.5px' }}
              >
                {book.author || `${book.pageCount} pág.`}
              </div>
            </div>
          )}

          {/* Sombra interna junto ao vinco da lombada */}
          <div
            className="pointer-events-none absolute inset-y-0 left-0"
            style={{
              width: isLg ? '16px' : '9px',
              background:
                'linear-gradient(90deg, rgba(0,0,0,0.28) 0%, rgba(0,0,0,0.06) 55%, transparent 100%)',
            }}
            aria-hidden="true"
          />

          {/* Textura tátil de couro granulado aplicada sobre a face do caderno */}
          <div
            className="pointer-events-none absolute inset-0"
            style={{
              backgroundImage: LEATHER_GRAIN_DATA_URI,
              backgroundSize: isLg ? '130px 130px' : '84px 84px',
              mixBlendMode: 'soft-light',
              opacity: book.coverDataUrl ? 0.36 : 0.46,
            }}
            aria-hidden="true"
          />
        </div>

        {/* Costura pespontada perimetral em volta da capa dura */}
        <div
          className="pointer-events-none absolute"
          style={{
            top: stitchInset,
            right: stitchInset,
            bottom: stitchInset,
            left: `calc(10% + ${isLg ? 5 : 3}px)`,
            borderRadius: stitchRadius,
            border: `${isLg ? 1 : 0.75}px dashed ${palette.stitch}`,
          }}
          aria-hidden="true"
        />

        {/* Sombra/brilho suave de borda para volume físico */}
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            borderRadius: 'inherit',
            background:
              'linear-gradient(115deg, rgba(255,255,255,0.12) 0%, transparent 24%, transparent 78%, rgba(0,0,0,0.14) 100%)',
          }}
          aria-hidden="true"
        />
      </div>
    </div>
  );
};
