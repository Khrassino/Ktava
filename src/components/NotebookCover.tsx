import React, { useRef } from 'react';
import {
  getNotebookEphemeraLevel,
  getNotebookMotionFamily,
  getNotebookOuterRadius,
  pickNotebookVariant,
} from '../core/notebookStyle';
import { useCoverPalette } from '../hooks/useCoverPalette';
import { useNotebookProximity } from '../hooks/useNotebookProximity';
import type {
  AnimationIntensity,
  BookAnnotationSummary,
  BookRecord,
  NotebookVariant,
} from '../types/ktava';

interface NotebookCoverProps {
  book: BookRecord;
  annotationSummary?: BookAnnotationSummary;
  size?: 'sm' | 'lg';
  animationIntensity?: AnimationIntensity;
  variantOverride?: NotebookVariant;
  coverDataUrlOverride?: string | null;
  titleOverride?: string;
  authorOverride?: string;
  disableProximity?: boolean;
  className?: string;
}

// Textura sutil de couro granulado offline (SVG turbulence data-URI)
const LEATHER_GRAIN_DATA_URI =
  'url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%27140%27 height=%27140%27 viewBox=%270 0 140 140%27%3E%3Cfilter id=%27n%27 x=%270%27 y=%270%27 width=%27100%25%27 height=%27100%25%27%3E%3CfeTurbulence type=%27fractalNoise%27 baseFrequency=%270.72%27 numOctaves=%273%27 stitchTiles=%27stitch%27/%3E%3CfeDiffuseLighting surfaceScale=%271.45%27 lighting-color=%27%23ffffff%27%3E%3CfeDistantLight azimuth=%2745%27 elevation=%2752%27/%3E%3C/feDiffuseLighting%3E%3C/filter%3E%3Crect width=%27100%25%27 height=%27100%25%27 filter=%27url(%23n)%27 opacity=%270.85%27/%3E%3C/svg%3E")';

// Textura delicada de papel cartão / linho offline
const PAPER_GRAIN_DATA_URI =
  'url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%27120%27 height=%27120%27 viewBox=%270 0 120 120%27%3E%3Cfilter id=%27p%27 x=%270%27 y=%270%27 width=%27100%25%27 height=%27100%25%27%3E%3CfeTurbulence type=%27fractalNoise%27 baseFrequency=%271.15%27 numOctaves=%272%27 stitchTiles=%27stitch%27/%3E%3CfeColorMatrix type=%27saturate%27 values=%270%27/%3E%3C/filter%3E%3Crect width=%27100%25%27 height=%27100%25%27 filter=%27url(%23p)%27 opacity=%270.2%27/%3E%3C/svg%3E")';

const BARCODE_HEIGHTS = [2, 1, 3, 1, 1, 2, 1, 2, 3, 1, 2, 1, 1, 3, 2, 1, 2, 1];
const SPIRAL_RING_COUNT_SM = 11;
const SPIRAL_RING_COUNT_LG = 15;
const BINDER_HOLES_SM = 9;
const BINDER_HOLES_LG = 11;

export const NotebookCover: React.FC<NotebookCoverProps> = ({
  book,
  annotationSummary,
  size = 'sm',
  animationIntensity = 'normal',
  variantOverride,
  coverDataUrlOverride,
  titleOverride,
  authorOverride,
  disableProximity = false,
  className = '',
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const effectiveIntensity: AnimationIntensity = disableProximity
    ? 'desativada'
    : animationIntensity;
  useNotebookProximity(rootRef, effectiveIntensity, size);

  const effectiveCover =
    coverDataUrlOverride !== undefined ? coverDataUrlOverride : book.coverDataUrl;
  const effectiveTitle = titleOverride !== undefined ? titleOverride : book.title;
  const effectiveAuthor = authorOverride !== undefined ? authorOverride : book.author;

  // Extrai automaticamente a paleta tonal da primeira página do PDF
  const palette = useCoverPalette(book.contentHash, effectiveCover);
  const variant = pickNotebookVariant(
    book.contentHash,
    variantOverride ?? book.notebookVariant,
  );
  const motionFamily = getNotebookMotionFamily(variant);

  const totalAnnotations = annotationSummary?.totalCount ?? 0;
  const annotatedPagesCount = annotationSummary?.annotatedPagesCount ?? 0;
  const level = getNotebookEphemeraLevel(totalAnnotations, annotatedPagesCount);
  const isLg = size === 'lg';

  const sampleColors = annotationSummary?.sampleColors ?? [];
  const primaryTabColor = sampleColors[0] ?? '#EAB308';
  const secondaryCardColor = sampleColors[1] ?? '#D96459';
  const tertiaryTabColor = sampleColors[2] ?? '#5897C4';
  const quaternaryTabColor = sampleColors[3] ?? '#69A37B';

  const topCardLabel = annotationSummary?.firstAnnotatedPage
    ? `p. ${annotationSummary.firstAnnotatedPage}`
    : 'Notas';

  const hasUniformRoundedCorners =
    variant === 'arredondada' || variant === 'pilha';

  const outerRadius = getNotebookOuterRadius(variant, size);

  const stitchRadius = isLg ? '3px 12px 12px 3px' : '2px 8px 8px 2px';
  const stitchInset = isLg ? 8 : 5;
  const spiralCount = isLg ? SPIRAL_RING_COUNT_LG : SPIRAL_RING_COUNT_SM;
  const binderHoleCount = isLg ? BINDER_HOLES_LG : BINDER_HOLES_SM;
  const padHeaderHeight = isLg ? 36 : 22;
  const spreadScale = isLg ? 1.55 : 1;

  const coverShadow = isLg
    ? '0 26px 52px -16px rgba(0, 0, 0, 0.58), 0 8px 18px -6px rgba(0, 0, 0, 0.36), inset 0 1px 0 rgba(255,255,255,0.22)'
    : '0 14px 26px -10px rgba(0, 0, 0, 0.5), 0 4px 10px -4px rgba(0, 0, 0, 0.32), inset 0 1px 0 rgba(255,255,255,0.18)';

  const renderFullBleedImage = () => (
    <img
      src={effectiveCover!}
      alt={`Capa de ${effectiveTitle}`}
      className="h-full w-full object-cover"
      loading={isLg ? 'eager' : 'lazy'}
      draggable={false}
    />
  );

  // Exibido somente quando o PDF ainda não possui imagem de capa
  const renderTypographicCover = (
    bgStyle: React.CSSProperties,
    inkColor: string,
  ) => (
    <div
      className="flex h-full w-full flex-col items-center justify-center p-5 text-center"
      style={{ ...bgStyle, color: inkColor }}
    >
      <div
        className="font-display font-bold tracking-tight text-balance"
        style={{
          fontSize: isLg ? '22px' : '12px',
          lineHeight: 1.15,
        }}
      >
        {effectiveTitle || 'Sem título'}
      </div>
      {effectiveAuthor && (
        <div
          className="mt-2 max-w-full truncate opacity-75"
          style={{ fontSize: isLg ? '12px' : '8px' }}
        >
          {effectiveAuthor}
        </div>
      )}
    </div>
  );

  // Dobra realista na ponta inferior direita (somente estilo folha)
  const renderCornerCurl = () => {
    const foldSize = isLg ? '76px' : '46px';
    return (
      <>
        {/* Fundo creme revelado atrás da ponta dobrada */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute right-0 bottom-0 z-20"
          style={{
            width: foldSize,
            height: foldSize,
            background:
              'linear-gradient(135deg, transparent 48%, rgba(0,0,0,0.28) 50%, #F4EFE4 52.5%, #E3D9C5 100%)',
            clipPath: 'polygon(100% 0, 100% 100%, 0 100%)',
            transformOrigin: '100% 100%',
            transform: 'scale(calc(0.16 + var(--nb-open, 0) * 0.84))',
            opacity: 'calc(0.24 + var(--nb-open, 0) * 0.76)',
          }}
        />
        {/* Verso triangular da folha dobrado para dentro */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute right-0 bottom-0 z-30"
          style={{
            width: foldSize,
            height: foldSize,
            background:
              'linear-gradient(315deg, #DDD2BC 0%, #FCF8F1 58%, #ECE4D4 100%)',
            clipPath: 'polygon(0 100%, 100% 0, 0 0)',
            transformOrigin: '100% 100%',
            transform:
              'translate(calc(var(--nb-open, 0) * -2px), calc(var(--nb-open, 0) * -2px)) scale(calc(0.16 + var(--nb-open, 0) * 0.84))',
            boxShadow: '-4px -4px 12px rgba(0,0,0,0.32)',
            opacity: 'calc(0.2 + var(--nb-open, 0) * 0.8)',
          }}
        />
      </>
    );
  };

  const renderCoverFace = () => {
    /* 0. Padrão: capa cheia com todas as bordas arredondadas, limpa */
    if (variant === 'arredondada') {
      return (
        <div
          data-cover-radius="true"
          className="relative h-full w-full overflow-hidden"
          style={{
            borderRadius: outerRadius,
            backgroundColor: palette.base,
            boxShadow: coverShadow,
          }}
        >
          {effectiveCover
            ? renderFullBleedImage()
            : renderTypographicCover(
                {
                  backgroundImage: `linear-gradient(155deg, ${palette.base} 0%, ${palette.spine} 100%)`,
                },
                palette.ink,
              )}

          <div
            className="pointer-events-none absolute inset-0"
            style={{
              borderRadius: 'inherit',
              boxShadow:
                'inset 0 0 0 1px rgba(255,255,255,0.16), inset 0 -1px 0 rgba(0,0,0,0.16)',
            }}
            aria-hidden="true"
          />
        </div>
      );
    }

    /* 1. Couro: capa cheia com textura granulada, vinco lateral e costura */
    if (variant === 'couro') {
      return (
        <div
          data-cover-radius="true"
          className="relative h-full w-full overflow-hidden"
          style={{
            borderRadius: outerRadius,
            backgroundColor: palette.base,
            boxShadow: coverShadow,
          }}
        >
          {effectiveCover
            ? renderFullBleedImage()
            : renderTypographicCover(
                {
                  backgroundImage: `radial-gradient(circle at 75% 22%, ${palette.edgeHighlight}, transparent 56%), linear-gradient(155deg, ${palette.base} 0%, ${palette.spine} 100%)`,
                },
                palette.ink,
              )}

          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-0"
            style={{
              width: '8.5%',
              background: `linear-gradient(90deg, ${palette.spine} 0%, color-mix(in srgb, ${palette.base} 55%, transparent) 46%, rgba(0,0,0,0.34) 80%, rgba(255,255,255,0.22) 92%, transparent 100%)`,
            }}
          />

          <div
            className="pointer-events-none absolute inset-0"
            style={{
              backgroundImage: LEATHER_GRAIN_DATA_URI,
              backgroundSize: isLg ? '130px 130px' : '84px 84px',
              mixBlendMode: 'soft-light',
              opacity: 0.45,
            }}
            aria-hidden="true"
          />

          <div
            className="pointer-events-none absolute"
            style={{
              top: stitchInset,
              right: stitchInset,
              bottom: stitchInset,
              left: `calc(8.5% + ${isLg ? 4 : 3}px)`,
              borderRadius: stitchRadius,
              border: `${isLg ? 1.2 : 0.9}px dashed ${palette.stitch}`,
            }}
            aria-hidden="true"
          />
        </div>
      );
    }

    /* 2. Espiral: capa cheia com furos e anéis metálicos wire-O à esquerda */
    if (variant === 'espiral') {
      return (
        <div
          data-cover-radius="true"
          className="relative h-full w-full overflow-hidden"
          style={{
            borderRadius: outerRadius,
            backgroundColor: palette.softSurface,
            boxShadow: coverShadow,
          }}
        >
          {effectiveCover
            ? renderFullBleedImage()
            : renderTypographicCover(
                {
                  backgroundImage: `linear-gradient(160deg, ${palette.softSurface} 0%, color-mix(in srgb, ${palette.softSurface} 82%, ${palette.spine}) 100%)`,
                },
                palette.softInk,
              )}

          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-0 flex flex-col items-center justify-between py-2.5 sm:py-3"
            style={{
              width: '12%',
              background: `linear-gradient(90deg, color-mix(in srgb, ${palette.spine} 34%, transparent) 0%, transparent 100%)`,
            }}
          >
            {Array.from({ length: spiralCount }).map((_, idx) => (
              <span
                key={idx}
                data-preserve-circle="true"
                className="rounded-full"
                style={{
                  width: isLg ? '8px' : '4.5px',
                  height: isLg ? '8px' : '4.5px',
                  backgroundColor: 'rgba(18, 16, 22, 0.78)',
                  boxShadow:
                    'inset 0 1px 2px rgba(0,0,0,0.7), 0 0 0 1px rgba(255,255,255,0.22)',
                }}
              />
            ))}
          </div>

          <div
            className="pointer-events-none absolute inset-0 mix-blend-multiply"
            style={{
              backgroundImage: PAPER_GRAIN_DATA_URI,
              backgroundSize: '120px 120px',
            }}
            aria-hidden="true"
          />
        </div>
      );
    }

    /* 3. Elástico: capa cheia com cinta limpa e fecho elástico vertical */
    if (variant === 'elastico') {
      return (
        <div
          data-cover-radius="true"
          className="relative h-full w-full overflow-hidden"
          style={{
            borderRadius: outerRadius,
            backgroundColor: palette.softSurface,
            boxShadow: coverShadow,
          }}
        >
          {effectiveCover
            ? renderFullBleedImage()
            : renderTypographicCover(
                {
                  backgroundImage: `linear-gradient(155deg, ${palette.softSurface} 0%, color-mix(in srgb, ${palette.softSurface} 76%, ${palette.spine}) 100%)`,
                },
                palette.softInk,
              )}

          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-0"
            style={{
              width: '7%',
              background: `linear-gradient(90deg, ${palette.spine} 0%, rgba(255,255,255,0.16) 52%, rgba(0,0,0,0.22) 84%, transparent 100%)`,
              opacity: 0.7,
            }}
          />

          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 z-10 border-y"
            style={{
              bottom: '13%',
              height: isLg ? '16px' : '9px',
              backgroundColor: 'rgba(250, 248, 243, 0.88)',
              borderColor: `color-mix(in srgb, ${palette.spine} 28%, transparent)`,
              boxShadow: '0 2px 6px rgba(0,0,0,0.16)',
            }}
          />

          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 z-20"
            style={{
              right: '8%',
              width: isLg ? '10px' : '6px',
              background: `linear-gradient(90deg, rgba(0,0,0,0.2) 0%, ${palette.elasticColor} 22%, ${palette.elasticColor} 78%, rgba(0,0,0,0.24) 100%)`,
              boxShadow:
                '1px 0 4px rgba(0,0,0,0.32), -1px 0 2px rgba(255,255,255,0.18)',
            }}
          />
        </div>
      );
    }

    /* 4. Tecido: capa cheia com lombada envolvente em tecido colorido */
    if (variant === 'tecido') {
      return (
        <div
          data-cover-radius="true"
          className="relative h-full w-full overflow-hidden"
          style={{
            borderRadius: outerRadius,
            backgroundColor: '#F3ECE0',
            boxShadow: coverShadow,
          }}
        >
          {effectiveCover
            ? renderFullBleedImage()
            : renderTypographicCover(
                {
                  backgroundImage:
                    'linear-gradient(155deg, #F7F2E8 0%, #E7DEC9 100%)',
                },
                '#322921',
              )}

          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-0 z-10"
            style={{
              width: '9%',
              background: `linear-gradient(90deg, ${palette.spine} 0%, ${palette.accentBand} 58%, ${palette.base} 94%, rgba(0,0,0,0.32) 100%)`,
              boxShadow: '3px 0 8px -2px rgba(0,0,0,0.32)',
            }}
          >
            <div
              className="absolute inset-0 opacity-32 mix-blend-overlay"
              style={{
                backgroundImage: LEATHER_GRAIN_DATA_URI,
                backgroundSize: '80px 80px',
              }}
            />
          </div>

          <div
            className="pointer-events-none absolute inset-0 mix-blend-multiply"
            style={{
              backgroundImage: PAPER_GRAIN_DATA_URI,
              backgroundSize: '120px 120px',
            }}
            aria-hidden="true"
          />
        </div>
      );
    }

    /* 5. Pilha: folha principal repousando sobre uma pilha de papéis */
    if (variant === 'pilha') {
      return (
        <div
          data-cover-radius="true"
          className="relative h-full w-full overflow-hidden border"
          style={{
            borderRadius: outerRadius,
            backgroundColor: '#FAF7F0',
            borderColor: 'rgba(135, 120, 96, 0.35)',
            boxShadow: coverShadow,
          }}
        >
          {effectiveCover
            ? renderFullBleedImage()
            : renderTypographicCover(
                {
                  backgroundImage: `linear-gradient(155deg, ${palette.softSurface} 0%, ${palette.base} 100%)`,
                },
                palette.ink,
              )}

          <div
            className="pointer-events-none absolute inset-0 mix-blend-multiply"
            style={{
              backgroundImage: PAPER_GRAIN_DATA_URI,
              backgroundSize: '120px 120px',
            }}
            aria-hidden="true"
          />
          <div
            className="pointer-events-none absolute inset-0"
            style={{
              borderRadius: 'inherit',
              boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.28)',
            }}
            aria-hidden="true"
          />
        </div>
      );
    }

    /* 6. Folha: folha simples, minimalista e sem pautas, com vários furos à esquerda */
    if (variant === 'folha') {
      return (
        <div
          data-cover-radius="true"
          className="relative h-full w-full overflow-hidden border"
          style={{
            borderRadius: outerRadius,
            backgroundColor: '#FAF7F0',
            borderColor: 'rgba(130, 118, 98, 0.28)',
            boxShadow: coverShadow,
          }}
        >
          {effectiveCover
            ? renderFullBleedImage()
            : renderTypographicCover(
                {
                  backgroundImage: `linear-gradient(160deg, #FAF7F0 0%, color-mix(in srgb, ${palette.softSurface} 48%, #FAF7F0) 100%)`,
                },
                palette.softInk,
              )}

          {/* Fileira minimalista de furos de fichário (sem pautas nem linha de margem) */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-0 z-10 flex flex-col items-center justify-between py-3 sm:py-3.5"
            style={{ width: '9.5%' }}
          >
            {Array.from({ length: binderHoleCount }).map((_, idx) => (
              <span
                key={idx}
                data-preserve-circle="true"
                className="rounded-full"
                style={{
                  width: isLg ? '8px' : '4.5px',
                  height: isLg ? '8px' : '4.5px',
                  backgroundColor: 'var(--kt-bg)',
                  boxShadow:
                    'inset 0 1px 2px rgba(0,0,0,0.62), 0 0 0 1px rgba(255,255,255,0.42)',
                }}
              />
            ))}
          </div>

          <div
            className="pointer-events-none absolute inset-0 mix-blend-multiply"
            style={{
              backgroundImage: PAPER_GRAIN_DATA_URI,
              backgroundSize: '120px 120px',
            }}
            aria-hidden="true"
          />

          {renderCornerCurl()}
        </div>
      );
    }

    /* 7. Destacável: página de bloco de notas presa à faixa superior */
    return (
      <div
        data-cover-radius="true"
        className="relative h-full w-full overflow-hidden border"
        style={{
          borderRadius: outerRadius,
          backgroundColor: '#FAF6EC',
          borderColor: 'rgba(130, 118, 96, 0.34)',
          boxShadow: coverShadow,
        }}
      >
        {effectiveCover
          ? renderFullBleedImage()
          : renderTypographicCover(
              {
                backgroundImage: `linear-gradient(160deg, #FAF6EC 0%, color-mix(in srgb, ${palette.softSurface} 45%, #FAF6EC) 100%)`,
              },
              palette.softInk,
            )}

        {/* Linha sutil de serrilhado / destaque logo abaixo do topo colado */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 z-20"
          style={{
            top: `${padHeaderHeight}px`,
            borderTop: '1px dashed rgba(255, 255, 255, 0.65)',
            boxShadow: '0 1px 0 rgba(0,0,0,0.22)',
          }}
        />

        <div
          className="pointer-events-none absolute inset-0 mix-blend-multiply"
          style={{
            backgroundImage: PAPER_GRAIN_DATA_URI,
            backgroundSize: '120px 120px',
          }}
          aria-hidden="true"
        />
      </div>
    );
  };

  // Transformação principal do elemento da frente conforme família física
  // - Cadernos abrem pela margem esquerda (0% center)
  // - Folha (página) levanta em 3D com leve inclinação de papel solto, deslizando a luz e revelando folha inferior
  // - Destacável (bloco de notas) levanta de baixo para cima a partir da faixa superior
  const frontTransformOrigin =
    variant === 'destacavel'
      ? `center ${padHeaderHeight}px`
      : variant === 'folha'
        ? '6% 18%'
        : '0% center';

  const frontTransform =
    motionFamily === 'stack'
      ? `translateY(calc(var(--nb-open, 0) * -${isLg ? 5 : 3}px)) rotate(calc(var(--nb-open, 0) * 1.4deg))`
      : variant === 'folha'
        ? `translate3d(calc(var(--nb-open, 0) * -${isLg ? 5 : 3}px), calc(var(--nb-open, 0) * -${isLg ? 10 : 7}px), calc(var(--nb-open, 0) * ${isLg ? 20 : 14}px)) rotateZ(calc(var(--nb-open, 0) * -${isLg ? 2.4 : 3.2}deg)) rotateY(calc(var(--nb-open, 0) * -${isLg ? 14 : 18}deg)) rotateX(calc(var(--nb-open, 0) * ${isLg ? 5 : 7}deg)) scale(calc(1 + var(--nb-open, 0) * 0.032))`
        : variant === 'destacavel'
          ? `translateZ(0.5px) rotateX(calc(var(--nb-open, 0) * ${isLg ? 26 : 32}deg))`
          : `translateZ(0.5px) rotateY(calc(var(--nb-open, 0) * -${isLg ? 18 : 24}deg))`;

  return (
    <div
      ref={rootRef}
      data-notebook-cover="true"
      data-notebook-variant={variant}
      data-motion-family={motionFamily}
      data-palette-source={palette.name}
      data-testid={isLg ? 'inspect-notebook-cover' : undefined}
      data-ephemera-level={level}
      data-open-amount="0.00"
      className={`relative aspect-[3/4] w-full select-none ${className}`}
      style={
        {
          '--nb-open': '0',
          perspective: isLg ? '1300px' : '820px',
          transformStyle: 'preserve-3d',
        } as React.CSSProperties
      }
    >
      {/* Inserções visuais progressivas (crescem com quantidade + páginas anotadas) */}
      {level >= 5 && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute z-0 rounded-b-[2px] shadow-md"
          style={{
            left: '20%',
            bottom: isLg ? '-20px' : '-10px',
            width: isLg ? '16px' : '9px',
            height: isLg ? '30px' : '15px',
            background: 'linear-gradient(180deg, #9A2B36 0%, #7C1E28 100%)',
            clipPath: 'polygon(0 0, 100% 0, 100% 100%, 50% 76%, 0 100%)',
            transform: 'translateY(calc(var(--nb-open, 0) * 3px))',
          }}
        />
      )}

      {/* Nível 3+: Mini aba adesiva extra na borda esquerda */}
      {level >= 3 && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute z-0 border shadow-sm"
          style={{
            left: isLg ? '-20px' : '-9px',
            top: '62%',
            width: isLg ? '32px' : '14px',
            height: isLg ? '19px' : '10px',
            transform:
              'translateX(calc(var(--nb-open, 0) * -4px)) rotate(-3deg)',
            borderRadius: isLg ? '5px 0 0 5px' : '3px 0 0 3px',
            backgroundColor: quaternaryTabColor,
            borderColor: 'rgba(255, 255, 255, 0.45)',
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
            transform:
              'translateY(calc(var(--nb-open, 0) * -5px)) rotate(calc(-3.6deg - var(--nb-open, 0) * 2deg))',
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
          <div className="mt-1 space-y-[3px]" style={{ opacity: 0.45 }}>
            <div className="h-px w-full bg-[#8A7D68]" />
            {isLg && <div className="h-px w-4/5 bg-[#8A7D68]" />}
          </div>
        </div>
      )}

      {/* Nível 5: Pequena aba colorida extra no topo direito */}
      {level >= 5 && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute z-0 border shadow-sm"
          style={{
            right: '16%',
            top: isLg ? '-18px' : '-9px',
            width: isLg ? '30px' : '15px',
            height: isLg ? '24px' : '12px',
            transform:
              'translateY(calc(var(--nb-open, 0) * -4px)) rotate(4deg)',
            borderRadius: isLg ? '5px 5px 0 0' : '3px 3px 0 0',
            backgroundColor: tertiaryTabColor,
            borderColor: 'rgba(255, 255, 255, 0.5)',
          }}
        />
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
            transform:
              'translateX(calc(var(--nb-open, 0) * 6px)) rotate(2deg)',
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

      {/* Nível 5: Etiqueta clara no lado direito */}
      {level >= 5 && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute z-0 flex flex-col items-center justify-center rounded-lg border-2 shadow-md"
          style={{
            right: isLg ? '-32px' : '-13px',
            top: '39%',
            width: isLg ? '48px' : '21px',
            height: isLg ? '66px' : '30px',
            transform:
              'translateX(calc(var(--nb-open, 0) * 7px)) rotate(-2.5deg)',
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
                {annotatedPagesCount}p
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
            transform:
              'translateX(calc(var(--nb-open, 0) * 8px)) rotate(calc(7deg + var(--nb-open, 0) * 2.5deg))',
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

      {/* Nível 3+: Ficha perfurada saindo pela base */}
      {level >= 3 && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute z-0 flex flex-col items-center justify-end overflow-hidden border shadow-md"
          style={{
            left: '40%',
            bottom: isLg ? '-30px' : '-13px',
            width: isLg ? '36%' : '38%',
            height: isLg ? '44px' : '20px',
            transform:
              'translateY(calc(var(--nb-open, 0) * 5px)) rotate(2.2deg)',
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

      {/* Camadas físicas traseiras específicas de cada estilo */}
      {motionFamily === 'stack' ? (
        /* Pilha de 3 folhas creme que se espalham levemente ao aproximar o mouse */
        <>
          <div
            aria-hidden="true"
            data-cover-radius="true"
            className="pointer-events-none absolute inset-0 z-[2] border shadow-md"
            style={{
              borderRadius: outerRadius,
              backgroundColor: '#E5DEC9',
              borderColor: 'rgba(120, 106, 84, 0.38)',
              transform: `translate(calc(var(--nb-open, 0) * -${10 * spreadScale}px - ${3 * spreadScale}px), calc(var(--nb-open, 0) * ${6 * spreadScale}px + ${3 * spreadScale}px)) rotate(calc(-2.8deg - var(--nb-open, 0) * 4.5deg))`,
              willChange: 'transform',
            }}
          />
          <div
            aria-hidden="true"
            data-cover-radius="true"
            className="pointer-events-none absolute inset-0 z-[3] border shadow-md"
            style={{
              borderRadius: outerRadius,
              backgroundColor: '#EFE9DC',
              borderColor: 'rgba(128, 114, 92, 0.36)',
              transform: `translate(calc(var(--nb-open, 0) * ${11 * spreadScale}px + ${3 * spreadScale}px), calc(var(--nb-open, 0) * -${5 * spreadScale}px + ${1.5 * spreadScale}px)) rotate(calc(2.3deg + var(--nb-open, 0) * 4.2deg))`,
              willChange: 'transform',
            }}
          />
          <div
            aria-hidden="true"
            data-cover-radius="true"
            className="pointer-events-none absolute inset-0 z-[4] border shadow-sm"
            style={{
              borderRadius: outerRadius,
              backgroundColor: '#F8F4EA',
              borderColor: 'rgba(135, 120, 96, 0.34)',
              transform: `translate(calc(var(--nb-open, 0) * -${6 * spreadScale}px - ${1.5 * spreadScale}px), calc(var(--nb-open, 0) * -${4 * spreadScale}px)) rotate(calc(-1.1deg - var(--nb-open, 0) * 2.5deg))`,
              willChange: 'transform',
            }}
          />
        </>
      ) : variant === 'destacavel' ? (
        /* Bloco de notas: base rígida + camadas de folhas empilhadas + próxima página limpa */
        <>
          {/* Base de papelão do bloco */}
          <div
            aria-hidden="true"
            data-cover-radius="true"
            className="pointer-events-none absolute inset-x-0 top-0 z-[1] border"
            style={{
              bottom: isLg ? '-9px' : '-6px',
              borderRadius: outerRadius,
              backgroundColor: '#5B5145',
              borderColor: 'rgba(30, 26, 20, 0.55)',
              boxShadow: isLg
                ? '0 26px 50px -18px rgba(0, 0, 0, 0.62)'
                : '0 14px 24px -10px rgba(0, 0, 0, 0.52)',
              transform: 'translateZ(-3px)',
            }}
          />
          {/* Camada inferior de folhas do bloco */}
          <div
            aria-hidden="true"
            data-cover-radius="true"
            className="pointer-events-none absolute inset-x-0 top-0 z-[2] border"
            style={{
              bottom: isLg ? '-6px' : '-4px',
              borderRadius: outerRadius,
              backgroundColor: '#E8E0CE',
              borderColor: 'rgba(130, 114, 88, 0.36)',
              transform: 'translateZ(-2px)',
            }}
          />
          {/* Camada intermediária */}
          <div
            aria-hidden="true"
            data-cover-radius="true"
            className="pointer-events-none absolute inset-x-0 top-0 z-[3] border"
            style={{
              bottom: isLg ? '-3px' : '-2px',
              borderRadius: outerRadius,
              backgroundColor: '#F3ECE0',
              borderColor: 'rgba(130, 114, 88, 0.34)',
              transform: 'translateZ(-1.5px)',
            }}
          />
          {/* Próxima folha lisa do bloco revelada ao levantar a página de cima */}
          <div
            aria-hidden="true"
            data-cover-radius="true"
            className="pointer-events-none absolute inset-0 z-[5] overflow-hidden border"
            style={{
              borderRadius: outerRadius,
              backgroundColor: '#FAF6EC',
              borderColor: 'rgba(130, 114, 88, 0.32)',
              transform: 'translateZ(-1px)',
            }}
          >
            <div
              className="pointer-events-none absolute inset-0"
              style={{
                background:
                  'linear-gradient(180deg, rgba(0, 0, 0, 0.32) 0%, rgba(0, 0, 0, 0.14) 38%, transparent 82%)',
                opacity: 'calc(0.08 + var(--nb-open, 0) * 0.85)',
              }}
            />
          </div>
        </>
      ) : (
        <>
          {/* Contracapa / folha de apoio traseira */}
          <div
            aria-hidden="true"
            data-cover-radius="true"
            className="pointer-events-none absolute inset-0 z-[2]"
            style={{
              borderRadius: outerRadius,
              backgroundColor: variant === 'folha' ? '#DDD4C0' : palette.spine,
              boxShadow: isLg
                ? '0 26px 50px -18px rgba(0, 0, 0, 0.58)'
                : '0 14px 24px -10px rgba(0, 0, 0, 0.48)',
              transform:
                variant === 'folha'
                  ? `translate3d(calc(var(--nb-open, 0) * ${isLg ? 8 : 5}px), calc(var(--nb-open, 0) * ${isLg ? 10 : 6}px), -4px) rotate(calc(var(--nb-open, 0) * 2.8deg))`
                  : 'translateZ(-2px)',
              willChange: variant === 'folha' ? 'transform' : undefined,
            }}
          />

          {/* Miolo creme interno revelado quando cadernos abrem ou sombra/folha sob a página */}
          <div
            aria-hidden="true"
            data-cover-radius="true"
            className="pointer-events-none absolute z-[5] flex flex-col justify-start overflow-hidden border"
            style={{
              top: variant === 'folha' ? '0px' : isLg ? '4px' : '2.5px',
              bottom: variant === 'folha' ? '0px' : isLg ? '4px' : '2.5px',
              left: variant === 'espiral' ? '8%' : variant === 'folha' ? '0px' : '5%',
              right: variant === 'folha' ? '0px' : isLg ? '4px' : '2.5px',
              borderRadius: hasUniformRoundedCorners
                ? isLg
                  ? '18px'
                  : '12px'
                : outerRadius,
              backgroundColor: variant === 'folha' ? '#F3ECE0' : '#F5EFE2',
              borderColor: 'rgba(130, 114, 88, 0.35)',
              backgroundImage:
                variant === 'folha'
                  ? 'linear-gradient(135deg, rgba(0, 0, 0, 0.08) 0%, transparent 45%, rgba(0, 0, 0, 0.14) 100%)'
                  : 'repeating-linear-gradient(180deg, transparent 0px, transparent 10px, rgba(130, 114, 88, 0.14) 10px, rgba(130, 114, 88, 0.14) 11px), linear-gradient(90deg, rgba(60, 48, 32, 0.24) 0%, rgba(255,255,255,0.22) 14%, transparent 38%, rgba(80, 62, 38, 0.16) 94%, rgba(60, 48, 32, 0.28) 100%)',
              padding: isLg ? '22px 20px 18px 26px' : '11px 10px 10px 14px',
              transform:
                variant === 'folha'
                  ? `translate3d(calc(var(--nb-open, 0) * ${isLg ? 4 : 2.5}px), calc(var(--nb-open, 0) * ${isLg ? 5 : 3}px), -2px) rotate(calc(var(--nb-open, 0) * 1.4deg))`
                  : 'translateZ(-1px)',
              boxShadow:
                variant === 'folha'
                  ? '0 18px 34px -14px rgba(0, 0, 0, 0.45)'
                  : undefined,
            }}
          >
            {variant !== 'folha' && (
              <>
                <div
                  className="space-y-1.5"
                  style={{
                    opacity: 'calc(0.28 + var(--nb-open, 0) * 0.52)',
                  }}
                >
                  <div className="h-[2px] w-1/2 rounded-full bg-[#6E604B]/45" />
                  <div className="h-px w-full bg-[#8A7C64]/35" />
                  <div className="h-px w-11/12 bg-[#8A7C64]/30" />
                  <div className="h-px w-4/5 bg-[#8A7C64]/30" />
                </div>

                <div
                  className="pointer-events-none absolute inset-0"
                  style={{
                    background:
                      'linear-gradient(90deg, rgba(0, 0, 0, 0.28) 0%, rgba(0, 0, 0, 0.1) 28%, transparent 72%)',
                    opacity: 'calc(0.18 + var(--nb-open, 0) * 0.82)',
                  }}
                />
              </>
            )}
          </div>
        </>
      )}

      {/* Camada principal frontal com física dedicada por estilo */}
      <div
        data-notebook-front="true"
        className="relative z-10 h-full w-full"
        style={{
          transformOrigin: frontTransformOrigin,
          transform: frontTransform,
          transformStyle: 'preserve-3d',
          willChange: 'transform',
        }}
      >
        {renderCoverFace()}

        {/* Reflexo especular / varredura de luz sobre a folha */}
        <div
          data-cover-radius="true"
          className="pointer-events-none absolute inset-0 z-20 overflow-hidden"
          style={{
            borderRadius: outerRadius,
            background:
              variant === 'folha'
                ? 'linear-gradient(112deg, rgba(255,255,255,0.28) 0%, transparent 32%, transparent 72%, rgba(0,0,0,0.12) 100%)'
                : 'linear-gradient(108deg, rgba(255,255,255,0.2) 0%, transparent 28%, transparent 74%, rgba(0,0,0,0.14) 100%)',
            opacity: variant === 'folha' ? 'calc(0.35 + var(--nb-open, 0) * 0.65)' : 'calc(0.45 + var(--nb-open, 0) * 0.5)',
          }}
          aria-hidden="true"
        >
          {variant === 'folha' && (
            <div
              className="absolute -inset-y-4 w-2/5"
              style={{
                background:
                  'linear-gradient(90deg, transparent 0%, rgba(255,255,255,0.34) 48%, transparent 100%)',
                transform:
                  'translateX(calc(-120% + var(--nb-open, 0) * 340%)) skewX(-18deg)',
                opacity: 'calc(var(--nb-open, 0) * 0.9)',
                willChange: 'transform, opacity',
              }}
            />
          )}
        </div>
      </div>

      {/* Cabeçalho fixo do bloco de notas (faixa encorpada que permanece presa ao levantar a folha) */}
      {variant === 'destacavel' && (
        <div
          aria-hidden="true"
          data-cover-radius="true"
          className="pointer-events-none absolute inset-x-0 top-0 z-30 flex items-center justify-around overflow-hidden border-b"
          style={{
            height: `${padHeaderHeight}px`,
            borderRadius: isLg ? '8px 8px 0 0' : '6px 6px 0 0',
            background: `linear-gradient(180deg, color-mix(in srgb, ${palette.spine} 88%, #181410) 0%, ${palette.spine} 72%, color-mix(in srgb, ${palette.spine} 80%, #000) 100%)`,
            borderColor: 'rgba(0,0,0,0.28)',
            boxShadow:
              'inset 0 1px 0 rgba(255,255,255,0.2), 0 3px 8px rgba(0,0,0,0.34)',
            transform: 'translateZ(2px)',
          }}
        >
          <div
            className="absolute inset-0 opacity-28 mix-blend-overlay"
            style={{
              backgroundImage: LEATHER_GRAIN_DATA_URI,
              backgroundSize: '80px 80px',
            }}
          />
          {[0, 1].map((i) => (
            <span
              key={i}
              data-preserve-circle="true"
              className="relative rounded-full"
              style={{
                width: isLg ? '6px' : '3.5px',
                height: isLg ? '6px' : '3.5px',
                background: 'linear-gradient(180deg, #E2E4E9 0%, #8E939E 100%)',
                boxShadow: '0 1px 2px rgba(0,0,0,0.55)',
              }}
            />
          ))}
        </div>
      )}

      {/* Anéis metálicos wire-O ancorados à esquerda (somente variação espiral) */}
      {variant === 'espiral' && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 z-30 flex flex-col justify-between py-2.5 sm:py-3"
          style={{
            left: isLg ? '-9px' : '-5px',
            width: isLg ? '22px' : '12px',
            transform: 'translateZ(2px)',
          }}
        >
          {Array.from({ length: spiralCount }).map((_, idx) => (
            <div
              key={idx}
              className="relative w-full"
              style={{ height: isLg ? '8px' : '4.5px' }}
            >
              <span
                className="block h-full w-full rounded-full"
                style={{
                  background:
                    'linear-gradient(180deg, #E7E8EC 0%, #9FA3AE 45%, #5C6069 78%, #CFD2DA 100%)',
                  boxShadow: '0 1.5px 2px rgba(0,0,0,0.45)',
                }}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
