import type { CSSProperties } from 'react';
import type {
  AnimationIntensity,
  AnnotationToolbarLayout,
  AppSettings,
  AppTheme,
  CoverSize,
  MarginPattern,
  PageAppearance,
  PageAppearanceConfig,
  ReaderToolbarItemId,
  UiDensity,
} from '../types/ktava';

export interface ThemeDefinition {
  id: AppTheme;
  label: string;
  description: string;
  isDark: boolean;
  bg: string;
  surface: string;
  surfaceElevated: string;
  border: string;
  text: string;
  textMuted: string;
}

export const THEME_DEFINITIONS: Record<AppTheme, ThemeDefinition> = {
  escuro: {
    id: 'escuro',
    label: 'Escuro',
    description: 'Cinza-escuro neutro para uso geral.',
    isDark: true,
    bg: '#161618',
    surface: '#1E1E22',
    surfaceElevated: '#27272C',
    border: '#323239',
    text: '#ECECF0',
    textMuted: '#9A9AA6',
  },
  noite: {
    id: 'noite',
    label: 'Noite',
    description: 'Quase preto, baixo brilho, tons quentes e pouco azul.',
    isDark: true,
    bg: '#0B0A08',
    surface: '#12100D',
    surfaceElevated: '#1A1712',
    border: '#2A241C',
    text: '#D3C7B4',
    textMuted: '#8F8270',
  },
  claro: {
    id: 'claro',
    label: 'Claro',
    description: 'Branco limpo e cinzas suaves.',
    isDark: false,
    bg: '#F7F7F8',
    surface: '#FFFFFF',
    surfaceElevated: '#EFEFF2',
    border: '#E2E2E7',
    text: '#18181B',
    textMuted: '#63636E',
  },
  creme: {
    id: 'creme',
    label: 'Creme',
    description: 'Bege suave com texto marrom-escuro, estilo papel.',
    isDark: false,
    bg: '#F2EBDC',
    surface: '#FAF5EA',
    surfaceElevated: '#EAE0CC',
    border: '#DDD0B8',
    text: '#36291D',
    textMuted: '#72614F',
  },
};

export const ACCENT_PRESETS: Array<{ name: string; value: string }> = [
  { name: 'Âmbar', value: '#C47F2C' },
  { name: 'Terracota', value: '#B8533E' },
  { name: 'Ardósia', value: '#3B6E9C' },
  { name: 'Musgo', value: '#4B7A5A' },
  { name: 'Ameixa', value: '#7B527A' },
  { name: 'Grafite', value: '#52525B' },
];

export const ALL_TOOLBAR_ITEMS: Array<{
  id: ReaderToolbarItemId;
  label: string;
}> = [
  { id: 'pageNav', label: 'Navegação de páginas' },
  { id: 'viewMode', label: 'Rolagem contínua / Página única' },
  { id: 'zoom', label: 'Zoom e ajuste à largura' },
  { id: 'rotate', label: 'Girar página' },
  { id: 'pageAppearance', label: 'Aparência da página e contraste' },
  { id: 'annotate', label: 'Modo de anotação e margens' },
  { id: 'fullscreen', label: 'Tela cheia' },
];

export const ANNOTATION_TOOLBAR_LAYOUTS: Array<{
  id: AnnotationToolbarLayout;
  label: string;
  description: string;
}> = [
  {
    id: 'classica',
    label: 'Clássica',
    description: 'Barra horizontal atual com todas as canetas e opções visíveis.',
  },
  {
    id: 'organizada',
    label: 'Organizada',
    description: 'Grupos separados por função com cor e espessura diretas.',
  },
  {
    id: 'minimalista',
    label: 'Minimalista',
    description: 'Faixa central compacta com recursos extras reunidos em "Mais".',
  },
  {
    id: 'contextual',
    label: 'Flutuante',
    description: 'Painéis flutuantes e arrastáveis de ferramentas, cor e espessura.',
  },
];

export const DEFAULT_PAGE_APPEARANCE: PageAppearanceConfig = {
  mode: 'original',
  preserveImagesInDark: true,
  brightness: 100,
  contrast: 100,
};

export function resolveEffectiveTheme(
  settings: Pick<
    AppSettings,
    'theme' | 'followSystemTheme' | 'systemLightTheme' | 'systemDarkTheme'
  >,
  systemPrefersDark: boolean,
): AppTheme {
  if (!settings.followSystemTheme) {
    return settings.theme;
  }
  return systemPrefersDark ? settings.systemDarkTheme : settings.systemLightTheme;
}

export function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const normalized = hex.trim().replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(normalized)) {
    return null;
  }
  return {
    r: parseInt(normalized.slice(0, 2), 16),
    g: parseInt(normalized.slice(2, 4), 16),
    b: parseInt(normalized.slice(4, 6), 16),
  };
}

export function isHexDark(hexColor: string): boolean {
  const rgb = hexToRgb(hexColor);
  if (!rgb) return true;
  const luminance = (0.299 * rgb.r + 0.587 * rgb.g + 0.114 * rgb.b) / 255;
  return luminance < 0.52;
}

export function getContrastTextColor(hexColor: string): '#18181B' | '#FFFFFF' {
  const rgb = hexToRgb(hexColor);
  if (!rgb) return '#FFFFFF';
  const luminance = (0.299 * rgb.r + 0.587 * rgb.g + 0.114 * rgb.b) / 255;
  return luminance > 0.6 ? '#18181B' : '#FFFFFF';
}

export function getCoverDimensions(size: CoverSize): {
  minColPx: number;
  listThumbPx: number;
} {
  switch (size) {
    case 'pequena':
      return { minColPx: 148, listThumbPx: 44 };
    case 'grande':
      return { minColPx: 224, listThumbPx: 68 };
    case 'media':
    default:
      return { minColPx: 180, listThumbPx: 56 };
  }
}

const VALID_TOOLBAR_ITEM_IDS = new Set<ReaderToolbarItemId>(
  ALL_TOOLBAR_ITEMS.map((item) => item.id),
);

/**
 * Normaliza a lista de itens da barra do leitor.
 * - Preserva a escolha explícita do usuário (inclusive desativar "annotate").
 * - Migra listas legadas (que contenham IDs removidos como "search") garantindo "annotate".
 */
export function normalizeToolbarItems(
  rawItems: unknown,
  fallback: ReaderToolbarItemId[] = ALL_TOOLBAR_ITEMS.map((item) => item.id),
): ReaderToolbarItemId[] {
  if (!Array.isArray(rawItems)) {
    return [...fallback];
  }
  const hasLegacyId = rawItems.some(
    (item) => typeof item === 'string' && !VALID_TOOLBAR_ITEM_IDS.has(item as ReaderToolbarItemId),
  );
  const deduped: ReaderToolbarItemId[] = [];
  for (const item of rawItems) {
    if (
      typeof item === 'string' &&
      VALID_TOOLBAR_ITEM_IDS.has(item as ReaderToolbarItemId) &&
      !deduped.includes(item as ReaderToolbarItemId)
    ) {
      deduped.push(item as ReaderToolbarItemId);
    }
  }
  if (rawItems.length === 0) {
    return [];
  }
  if (hasLegacyId && !deduped.includes('annotate')) {
    const withoutFullscreen = deduped.filter((i) => i !== 'fullscreen');
    return [
      ...withoutFullscreen,
      'annotate',
      ...(deduped.includes('fullscreen') ? (['fullscreen'] as const) : []),
    ];
  }
  return deduped;
}

export function clampFiniteNumber(
  value: unknown,
  min: number,
  max: number,
  fallback: number,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, value));
}

const VALID_APP_THEMES = new Set<AppTheme>(['escuro', 'noite', 'claro', 'creme']);
const VALID_COVER_SIZES = new Set<CoverSize>(['pequena', 'media', 'grande']);
const VALID_DENSITIES = new Set<UiDensity>(['compacta', 'confortavel']);
const VALID_ANIMATIONS = new Set<AnimationIntensity>(['normal', 'reduzida', 'desativada']);
const VALID_CORNERS = new Set<NonNullable<AppSettings['cornerStyle']>>([
  'arredondado',
  'leve',
  'reto',
]);
const VALID_TOOLBAR_LAYOUTS = new Set<AnnotationToolbarLayout>(
  ANNOTATION_TOOLBAR_LAYOUTS.map((l) => l.id),
);
const VALID_PAGE_MODES = new Set<PageAppearance>(['original', 'creme', 'escura', 'noite']);
const VALID_MARGIN_PATTERNS = new Set<MarginPattern>([
  'liso',
  'pautado',
  'pontilhado',
  'quadriculado',
]);

export function sanitizeEnum<T extends string>(
  value: unknown,
  valid: ReadonlySet<T>,
  fallback: T,
): T {
  return typeof value === 'string' && valid.has(value as T) ? (value as T) : fallback;
}

export function sanitizeAppSettingsCore(
  candidate: AppSettings,
  defaults: AppSettings,
): AppSettings {
  return {
    ...candidate,
    theme: sanitizeEnum(candidate.theme, VALID_APP_THEMES, defaults.theme),
    systemLightTheme:
      candidate.systemLightTheme === 'claro' || candidate.systemLightTheme === 'creme'
        ? candidate.systemLightTheme
        : defaults.systemLightTheme,
    systemDarkTheme:
      candidate.systemDarkTheme === 'escuro' || candidate.systemDarkTheme === 'noite'
        ? candidate.systemDarkTheme
        : defaults.systemDarkTheme,
    coverSize: sanitizeEnum(candidate.coverSize, VALID_COVER_SIZES, defaults.coverSize),
    density: sanitizeEnum(candidate.density, VALID_DENSITIES, defaults.density),
    animationIntensity: sanitizeEnum(
      candidate.animationIntensity,
      VALID_ANIMATIONS,
      defaults.animationIntensity,
    ),
    cornerStyle: sanitizeEnum(
      candidate.cornerStyle,
      VALID_CORNERS,
      defaults.cornerStyle ?? 'arredondado',
    ),
    annotationToolbarLayout: sanitizeEnum(
      candidate.annotationToolbarLayout,
      VALID_TOOLBAR_LAYOUTS,
      defaults.annotationToolbarLayout ?? 'classica',
    ),
    pageAppearance: {
      ...candidate.pageAppearance,
      mode: sanitizeEnum(
        candidate.pageAppearance.mode,
        VALID_PAGE_MODES,
        defaults.pageAppearance.mode,
      ),
      brightness: clampFiniteNumber(
        candidate.pageAppearance.brightness,
        50,
        150,
        defaults.pageAppearance.brightness,
      ),
      contrast: clampFiniteNumber(
        candidate.pageAppearance.contrast,
        50,
        150,
        defaults.pageAppearance.contrast,
      ),
    },
    penAndMargin: {
      ...candidate.penAndMargin,
      defaultMarginPattern: sanitizeEnum(
        candidate.penAndMargin.defaultMarginPattern,
        VALID_MARGIN_PATTERNS,
        defaults.penAndMargin.defaultMarginPattern,
      ),
      defaultLeftMarginRatio: clampFiniteNumber(
        candidate.penAndMargin.defaultLeftMarginRatio,
        0.2,
        1.6,
        defaults.penAndMargin.defaultLeftMarginRatio,
      ),
      defaultRightMarginRatio: clampFiniteNumber(
        candidate.penAndMargin.defaultRightMarginRatio,
        0.2,
        1.6,
        defaults.penAndMargin.defaultRightMarginRatio,
      ),
      highlighterWidth: clampFiniteNumber(
        candidate.penAndMargin.highlighterWidth,
        6,
        36,
        defaults.penAndMargin.highlighterWidth,
      ),
      eraserRadius: clampFiniteNumber(
        candidate.penAndMargin.eraserRadius,
        4,
        44,
        defaults.penAndMargin.eraserRadius,
      ),
      smoothing: clampFiniteNumber(
        candidate.penAndMargin.smoothing,
        0,
        1,
        defaults.penAndMargin.smoothing,
      ),
      cursor: {
        ...candidate.penAndMargin.cursor,
        size: clampFiniteNumber(
          candidate.penAndMargin.cursor.size,
          8,
          44,
          defaults.penAndMargin.cursor.size,
        ),
        thickness: clampFiniteNumber(
          candidate.penAndMargin.cursor.thickness,
          1,
          4,
          defaults.penAndMargin.cursor.thickness,
        ),
      },
    },
  };
}

export function getAnimationDurationMs(intensity: AnimationIntensity): number {
  switch (intensity) {
    case 'desativada':
      return 0;
    case 'reduzida':
      return 120;
    case 'normal':
    default:
      return 200;
  }
}

export function getDensityMetrics(density: UiDensity): {
  sectionGap: string;
  gridGap: string;
  cardPadding: string;
} {
  if (density === 'compacta') {
    return {
      sectionGap: '1.5rem',
      gridGap: '0.75rem',
      cardPadding: '0.625rem',
    };
  }
  return {
    sectionGap: '2.25rem',
    gridGap: '1.125rem',
    cardPadding: '0.875rem',
  };
}

export function computePageCanvasFilter(config: PageAppearanceConfig): string {
  const b = Math.max(50, Math.min(150, config.brightness)) / 100;
  const c = Math.max(50, Math.min(150, config.contrast)) / 100;

  switch (config.mode) {
    case 'creme':
      return `sepia(0.24) brightness(${(b * 0.96).toFixed(3)}) contrast(${c.toFixed(3)})`;
    case 'escura':
      return `invert(0.9) hue-rotate(180deg) brightness(${b.toFixed(3)}) contrast(${c.toFixed(3)})`;
    case 'noite':
      return `invert(0.92) hue-rotate(180deg) sepia(0.32) brightness(${(b * 0.84).toFixed(3)}) contrast(${(c * 0.96).toFixed(3)})`;
    case 'original':
    default:
      if (b === 1 && c === 1) return 'none';
      return `brightness(${b.toFixed(3)}) contrast(${c.toFixed(3)})`;
  }
}

export function getPageSurfaceBackground(mode: PageAppearance): string {
  switch (mode) {
    case 'creme':
      return '#F4ECD8';
    case 'escura':
      return '#1A1A1D';
    case 'noite':
      return '#110F0B';
    case 'original':
    default:
      return '#FFFFFF';
  }
}

export const MARGIN_BACKGROUND_PRESETS: Array<{
  id: string;
  label: string;
  swatch?: string;
}> = [
  { id: 'theme', label: 'Seguir tema' },
  { id: 'page', label: 'Seguir página' },
  { id: '#FAF9F6', label: 'Papel', swatch: '#FAF9F6' },
  { id: '#F4ECD8', label: 'Creme', swatch: '#F4ECD8' },
  { id: '#1C1C20', label: 'Escuro', swatch: '#1C1C20' },
  { id: '#110F0B', label: 'Noite', swatch: '#110F0B' },
];

export function resolveMarginBackgroundColor(
  setting: string | undefined,
  pageAppearance: PageAppearance,
  appTheme: AppTheme = 'escuro',
): string {
  const value = setting ?? 'theme';
  if (value === 'page' || value === 'auto') {
    switch (pageAppearance) {
      case 'creme':
        return '#F4ECD8';
      case 'escura':
        return '#1A1A1D';
      case 'noite':
        return '#110F0B';
      case 'original':
      default:
        return '#FAF9F6';
    }
  }
  if (value === 'theme') {
    switch (appTheme) {
      case 'claro':
        return '#F3F3F6';
      case 'creme':
        return '#EFE6D3';
      case 'noite':
        return '#12100D';
      case 'escuro':
      default:
        return '#1C1C20';
    }
  }
  return value.startsWith('#') ? value : '#1C1C20';
}

export function getMarginSurfacePalette(
  mode: PageAppearance,
  marginBgSetting?: string,
  appTheme: AppTheme = 'escuro',
): {
  bg: string;
  gridLine: string;
  border: string;
  labelColor: string;
  isDark: boolean;
} {
  const bg = resolveMarginBackgroundColor(marginBgSetting, mode, appTheme);
  const dark = isHexDark(bg);
  if (dark) {
    return {
      bg,
      gridLine: 'rgba(236, 236, 240, 0.11)',
      border: 'rgba(236, 236, 240, 0.16)',
      labelColor: '#EAEAF0',
      isDark: true,
    };
  }
  return {
    bg,
    gridLine: 'rgba(24, 24, 27, 0.11)',
    border: 'rgba(24, 24, 27, 0.16)',
    labelColor: '#3F3F46',
    isDark: false,
  };
}

export function getMarginPatternStyle(
  pattern: MarginPattern,
  mode: PageAppearance,
  scale = 1,
  marginBgSetting?: string,
  appTheme: AppTheme = 'escuro',
): CSSProperties {
  const palette = getMarginSurfacePalette(mode, marginBgSetting, appTheme);
  const step = Math.max(12, Math.round(24 * scale));

  switch (pattern) {
    case 'pautado':
      return {
        backgroundColor: palette.bg,
        backgroundImage: `linear-gradient(to bottom, transparent ${step - 1}px, ${palette.gridLine} ${step - 1}px, ${palette.gridLine} ${step}px)`,
        backgroundSize: `100% ${step}px`,
      };
    case 'pontilhado':
      return {
        backgroundColor: palette.bg,
        backgroundImage: `radial-gradient(${palette.gridLine} 1.15px, transparent 1.15px)`,
        backgroundSize: `${step}px ${step}px`,
      };
    case 'quadriculado':
      return {
        backgroundColor: palette.bg,
        backgroundImage: `linear-gradient(to right, ${palette.gridLine} 1px, transparent 1px), linear-gradient(to bottom, ${palette.gridLine} 1px, transparent 1px)`,
        backgroundSize: `${step}px ${step}px`,
      };
    case 'liso':
    default:
      return {
        backgroundColor: palette.bg,
      };
  }
}

export function applyThemeTokensToRoot(
  root: HTMLElement,
  settings: AppSettings,
  systemPrefersDark: boolean,
): AppTheme {
  const resolved = resolveEffectiveTheme(settings, systemPrefersDark);
  const def = THEME_DEFINITIONS[resolved];
  const accentContrast = getContrastTextColor(settings.accentColor);
  const coverDims = getCoverDimensions(settings.coverSize);
  const animMs = getAnimationDurationMs(settings.animationIntensity);
  const density = getDensityMetrics(settings.density);

  root.setAttribute('data-theme', resolved);
  root.setAttribute('data-density', settings.density);
  root.setAttribute('data-animations', settings.animationIntensity);
  root.setAttribute('data-corners', settings.cornerStyle ?? 'arredondado');
  root.classList.toggle('dark', def.isDark);

  root.style.setProperty('--kt-bg', def.bg);
  root.style.setProperty('--kt-surface', def.surface);
  root.style.setProperty('--kt-surface-elevated', def.surfaceElevated);
  root.style.setProperty('--kt-border', def.border);
  root.style.setProperty('--kt-text', def.text);
  root.style.setProperty('--kt-text-muted', def.textMuted);
  root.style.setProperty('--kt-accent', settings.accentColor);
  root.style.setProperty('--kt-accent-contrast', accentContrast);
  root.style.setProperty('--kt-cover-min-px', `${coverDims.minColPx}px`);
  root.style.setProperty('--kt-list-thumb-px', `${coverDims.listThumbPx}px`);
  root.style.setProperty('--kt-anim-ms', `${animMs}ms`);
  root.style.setProperty('--kt-section-gap', density.sectionGap);
  root.style.setProperty('--kt-grid-gap', density.gridGap);
  root.style.setProperty('--kt-card-padding', density.cardPadding);

  const metaThemeColor = document.querySelector('meta[name="theme-color"]');
  if (metaThemeColor) {
    metaThemeColor.setAttribute('content', def.bg);
  }

  return resolved;
}
