import type {
  BookAnnotationSummary,
  LinkRecord,
  NotebookVariant,
  PageAnnotationRecord,
} from '../types/ktava';

export interface NotebookPalette {
  name: string;
  base: string;
  spine: string;
  edgeHighlight: string;
  edgeShadow: string;
  stitch: string;
  ink: string;
  // Tokens auxiliares para variações (espiral, elástico, tecido, xadrez, ondas)
  softSurface: string;
  softInk: string;
  accentBand: string;
  elasticColor: string;
  checkColors: [string, string, string, string];
  waveColors: [string, string, string];
}

export interface NotebookVariantMeta {
  id: NotebookVariant;
  label: string;
  description: string;
}

export type NotebookMotionFamily = 'book' | 'stack' | 'sheet';

export const NOTEBOOK_VARIANTS: NotebookVariantMeta[] = [
  { id: 'arredondada', label: 'Arredondada', description: 'Capa cheia com bordas arredondadas' },
  { id: 'couro', label: 'Couro', description: 'Textura de couro com costura nas bordas' },
  { id: 'espiral', label: 'Espiral', description: 'Encadernação com anéis metálicos' },
  { id: 'elastico', label: 'Elástico', description: 'Cinta lisa e fecho elástico' },
  { id: 'tecido', label: 'Tecido', description: 'Lombada lateral em tecido colorido' },
  { id: 'pilha', label: 'Pilha', description: 'Pilha de papéis empilhados' },
  { id: 'folha', label: 'Folha', description: 'Folha de caderno destacada com furos' },
  { id: 'destacavel', label: 'Destacável', description: 'Folha com picote destacável no topo' },
];

export function getNotebookMotionFamily(variant: NotebookVariant): NotebookMotionFamily {
  if (variant === 'pilha') return 'stack';
  if (variant === 'folha' || variant === 'destacavel') return 'sheet';
  return 'book';
}

export function getNotebookOuterRadius(
  variant: NotebookVariant,
  size: 'sm' | 'lg',
): string {
  const isLg = size === 'lg';
  if (variant === 'arredondada' || variant === 'pilha') {
    return isLg ? '20px' : '14px';
  }
  if (variant === 'folha') {
    return isLg ? '6px' : '4px';
  }
  if (variant === 'destacavel') {
    return isLg ? '8px 8px 5px 5px' : '6px 6px 3px 3px';
  }
  if (isLg) {
    return variant === 'espiral' ? '8px 18px 18px 8px' : '6px 18px 18px 6px';
  }
  return variant === 'espiral' ? '5px 12px 12px 5px' : '3px 12px 12px 3px';
}

export type AddImportPresetId = 'arquivo' | 'nota' | 'livro';

export interface AddImportPresetMeta {
  id: AddImportPresetId;
  label: string;
  description: string;
  variant: NotebookVariant;
}

export const ADD_IMPORT_PRESETS: AddImportPresetMeta[] = [
  {
    id: 'arquivo',
    label: 'Arquivo',
    description: 'Capa arredondada',
    variant: 'arredondada',
  },
  {
    id: 'nota',
    label: 'Nota',
    description: 'Bloco destacável',
    variant: 'destacavel',
  },
  {
    id: 'livro',
    label: 'Livro',
    description: 'Capa de couro',
    variant: 'couro',
  },
];

export function resolveImportPresetVariant(preset: AddImportPresetId): NotebookVariant {
  return ADD_IMPORT_PRESETS.find((item) => item.id === preset)?.variant ?? 'arredondada';
}

export const NOTEBOOK_PALETTES: NotebookPalette[] = [
  {
    name: 'cobalto',
    base: '#314776',
    spine: '#23355C',
    edgeHighlight: 'rgba(176, 200, 255, 0.28)',
    edgeShadow: 'rgba(9, 14, 30, 0.62)',
    stitch: 'rgba(220, 232, 255, 0.34)',
    ink: '#EAF0FF',
    softSurface: '#8D93C9',
    softInk: '#25264A',
    accentBand: '#44599A',
    elasticColor: '#6C73AA',
    checkColors: ['#5E75B2', '#D8DCF2', '#95A6D6', '#2B3554'],
    waveColors: ['#314776', '#7289C4', '#DCE4F8'],
  },
  {
    name: 'vinho',
    base: '#68313D',
    spine: '#4E222B',
    edgeHighlight: 'rgba(255, 198, 208, 0.24)',
    edgeShadow: 'rgba(26, 8, 12, 0.62)',
    stitch: 'rgba(255, 224, 230, 0.32)',
    ink: '#FDF0F2',
    softSurface: '#D98E8A',
    softInk: '#4A1F26',
    accentBand: '#C94E47',
    elasticColor: '#8B3E4D',
    checkColors: ['#D4625A', '#F1CDD2', '#7E3546', '#2E2326'],
    waveColors: ['#C84B3E', '#B44F8A', '#F2B8A2'],
  },
  {
    name: 'musgo',
    base: '#2D4D42',
    spine: '#1E362E',
    edgeHighlight: 'rgba(182, 232, 214, 0.24)',
    edgeShadow: 'rgba(7, 20, 15, 0.62)',
    stitch: 'rgba(218, 244, 234, 0.32)',
    ink: '#ECF8F4',
    softSurface: '#89AD9B',
    softInk: '#1A332A',
    accentBand: '#3B6F5C',
    elasticColor: '#507261',
    checkColors: ['#698E4D', '#D9E5D2', '#8BB09E', '#26362F'],
    waveColors: ['#2D5E4C', '#6F9F74', '#E3EDE0'],
  },
  {
    name: 'ardosia',
    base: '#394659',
    spine: '#283241',
    edgeHighlight: 'rgba(205, 220, 240, 0.24)',
    edgeShadow: 'rgba(10, 15, 24, 0.62)',
    stitch: 'rgba(226, 235, 248, 0.32)',
    ink: '#EEF3FA',
    softSurface: '#95A3B8',
    softInk: '#1E2736',
    accentBand: '#51637D',
    elasticColor: '#4E5D75',
    checkColors: ['#6D7F9C', '#E4E9F0', '#A3B1C6', '#252E3B'],
    waveColors: ['#394659', '#6B82A3', '#DCE4F0'],
  },
  {
    name: 'cafe',
    base: '#543C2E',
    spine: '#3D2A1F',
    edgeHighlight: 'rgba(245, 212, 186, 0.24)',
    edgeShadow: 'rgba(20, 12, 6, 0.62)',
    stitch: 'rgba(250, 228, 210, 0.32)',
    ink: '#FBF3EC',
    softSurface: '#E8CFC0',
    softInk: '#4A2B1F',
    accentBand: '#D17452',
    elasticColor: '#7D5742',
    checkColors: ['#C7684A', '#F1D4C5', '#87634E', '#33251F'],
    waveColors: ['#B34A32', '#D98E54', '#F3E1D1'],
  },
  {
    name: 'ameixa',
    base: '#4C365E',
    spine: '#372646',
    edgeHighlight: 'rgba(226, 202, 248, 0.24)',
    edgeShadow: 'rgba(17, 9, 24, 0.62)',
    stitch: 'rgba(238, 224, 250, 0.32)',
    ink: '#F6EFFB',
    softSurface: '#B6A2CE',
    softInk: '#352247',
    accentBand: '#8C6BA8',
    elasticColor: '#8B74A8',
    checkColors: ['#9573AD', '#EED4DE', '#A894C4', '#2E2238'],
    waveColors: ['#5E3D75', '#B06A9E', '#EBD6E8'],
  },
  {
    name: 'ocre',
    base: '#755029',
    spine: '#56391B',
    edgeHighlight: 'rgba(255, 226, 184, 0.24)',
    edgeShadow: 'rgba(24, 14, 5, 0.62)',
    stitch: 'rgba(255, 234, 204, 0.34)',
    ink: '#FFF6E8',
    softSurface: '#F0D998',
    softInk: '#4B3214',
    accentBand: '#E5B23A',
    elasticColor: '#A97837',
    checkColors: ['#D98E43', '#F5E4C3', '#7E8F52', '#35281B'],
    waveColors: ['#C85D32', '#E5B23A', '#F6E8CC'],
  },
];

function hashSeed(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash >>> 0;
}

export function pickNotebookPalette(seed: string): NotebookPalette {
  const hash = hashSeed(`palette:${seed}`);
  return NOTEBOOK_PALETTES[hash % NOTEBOOK_PALETTES.length];
}

export function pickNotebookVariant(
  _seed: string,
  override?: NotebookVariant,
): NotebookVariant {
  if (override && NOTEBOOK_VARIANTS.some((v) => v.id === override)) {
    return override;
  }
  // Padrão automático: capa cheia com todas as bordas arredondadas
  return 'arredondada';
}

export function getNotebookVariantLabel(variant: NotebookVariant): string {
  return NOTEBOOK_VARIANTS.find((v) => v.id === variant)?.label ?? 'Arredondada';
}

/**
 * Calcula o quanto a capa/pilha/folha deve reagir (0..1) conforme a
 * proximidade do ponteiro do mouse em relação ao centro do livro.
 */
export function computeProximityOpenAmount(
  pointerX: number,
  pointerY: number,
  centerX: number,
  centerY: number,
  radius: number,
  isInsideBook = false,
): number {
  if (isInsideBook) return 1;
  if (!Number.isFinite(radius) || radius <= 0) return 0;
  const dx = pointerX - centerX;
  const dy = pointerY - centerY;
  const dist = Math.hypot(dx, dy);
  if (dist >= radius) return 0;
  const t = 1 - dist / radius;
  // Smoothstep cúbico para resposta natural sem salto na borda do raio
  return t * t * (3 - 2 * t);
}

/**
 * Calcula o nível visual (0..5) de notas e inserções saindo do livro
 * com base na quantidade real de anotações, ligações e páginas anotadas.
 */
export function getNotebookEphemeraLevel(
  totalAnnotations: number,
  annotatedPagesCount = 0,
): 0 | 1 | 2 | 3 | 4 | 5 {
  if (totalAnnotations <= 0) return 0;
  // Anotar em mais páginas espalha mais marcadores e notas pelo livro
  const score = totalAnnotations + Math.max(0, annotatedPagesCount - 1) * 2;
  if (score <= 2) return 1;
  if (score <= 6) return 2;
  if (score <= 14) return 3;
  if (score <= 29) return 4;
  return 5;
}

export function createEmptyAnnotationSummary(): BookAnnotationSummary {
  return {
    annotatedPagesCount: 0,
    strokesCount: 0,
    blocksCount: 0,
    anchorsCount: 0,
    linksCount: 0,
    totalCount: 0,
    sampleColors: [],
    firstAnnotatedPage: null,
  };
}

export interface BookAnnotationStatsSnapshot {
  summaries: Map<string, BookAnnotationSummary>;
  nonEmptyPagesCount: number;
  linksCount: number;
}

export function createBookAnnotationSummaryAccumulator() {
  const map = new Map<string, BookAnnotationSummary>();
  const colorsByBook = new Map<string, Set<string>>();
  let nonEmptyPagesCount = 0;
  let linksCount = 0;

  const ensure = (hash: string): BookAnnotationSummary => {
    let s = map.get(hash);
    if (!s) {
      s = createEmptyAnnotationSummary();
      map.set(hash, s);
      colorsByBook.set(hash, new Set<string>());
    }
    return s;
  };

  return {
    addPageAnnotation(ann: PageAnnotationRecord): void {
      const strokesCount = ann.strokes.length;
      const blocksCount = ann.blocks.length;
      const anchorsCount = ann.pdfAnchors.length;
      const pageTotal = strokesCount + blocksCount + anchorsCount;
      if (pageTotal === 0) return;

      nonEmptyPagesCount += 1;
      const summary = ensure(ann.contentHash);
      summary.annotatedPagesCount += 1;
      summary.strokesCount += strokesCount;
      summary.blocksCount += blocksCount;
      summary.anchorsCount += anchorsCount;
      summary.totalCount += pageTotal;

      if (
        summary.firstAnnotatedPage === null ||
        ann.pageNumber < summary.firstAnnotatedPage
      ) {
        summary.firstAnnotatedPage = ann.pageNumber;
      }

      const colorSet = colorsByBook.get(ann.contentHash)!;
      if (colorSet.size < 4) {
        for (const stroke of ann.strokes) {
          if (
            stroke.color &&
            stroke.color !== 'auto' &&
            /^#[0-9a-f]{3,8}$/i.test(stroke.color)
          ) {
            colorSet.add(stroke.color);
            if (colorSet.size >= 4) break;
          }
        }
      }
    },

    addLink(link: LinkRecord): void {
      linksCount += 1;
      const fromHash = link.from.bookHash;
      const toHash = link.to.bookHash;
      const fromSummary = ensure(fromHash);
      fromSummary.linksCount += 1;
      fromSummary.totalCount += 1;
      if (toHash !== fromHash) {
        const toSummary = ensure(toHash);
        toSummary.linksCount += 1;
        toSummary.totalCount += 1;
      }
    },

    finalize(): BookAnnotationStatsSnapshot {
      for (const [hash, summary] of map.entries()) {
        summary.sampleColors = Array.from(colorsByBook.get(hash) ?? []);
      }
      return {
        summaries: map,
        nonEmptyPagesCount,
        linksCount,
      };
    },
  };
}

export function buildBookAnnotationSummaries(
  pageAnnotations: PageAnnotationRecord[],
  links: LinkRecord[],
): Map<string, BookAnnotationSummary> {
  const acc = createBookAnnotationSummaryAccumulator();
  for (const ann of pageAnnotations) {
    acc.addPageAnnotation(ann);
  }
  for (const link of links) {
    acc.addLink(link);
  }
  return acc.finalize().summaries;
}
