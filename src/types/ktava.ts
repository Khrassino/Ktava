export type AppTheme = 'escuro' | 'noite' | 'claro' | 'creme';

export type PageAppearance = 'original' | 'creme' | 'escura' | 'noite';

export type CoverSize = 'pequena' | 'media' | 'grande';

export type UiDensity = 'compacta' | 'confortavel';

export type AnimationIntensity = 'normal' | 'reduzida' | 'desativada';

export type CornerStyle = 'arredondado' | 'leve' | 'reto';

export type SectionLayout = 'grade' | 'lista' | 'carrossel';

export type SectionSortBy = 'recent' | 'title' | 'frequent' | 'added' | 'progress';

export type SectionKind =
  | 'continue_reading'
  | 'recent_reads'
  | 'favorites'
  | 'frequent_reads'
  | 'recently_added'
  | 'collections_overview'
  | 'all_books'
  | 'collection';

export type ReaderViewMode = 'continuous' | 'single';

export type ZoomMode = 'custom' | 'fit-width' | 'fit-page';

export type ReaderToolbarItemId =
  | 'pageNav'
  | 'viewMode'
  | 'zoom'
  | 'rotate'
  | 'pageAppearance'
  | 'annotate'
  | 'fullscreen';

export type AnnotationToolbarLayout =
  | 'classica'
  | 'organizada'
  | 'minimalista'
  | 'contextual';

export type PdfStorageMode = 'fs-handle' | 'opfs' | 'idb';

export type MarginPattern = 'liso' | 'pautado' | 'pontilhado' | 'quadriculado';

export type AnnotationZone = 'left' | 'page' | 'right';

export type DrawingTool =
  | 'pen'
  | 'highlighter'
  | 'eraser-stroke'
  | 'eraser-area'
  | 'lasso'
  | 'line'
  | 'rect'
  | 'ellipse'
  | 'text'
  | 'clip'
  | 'pan';

export type PressureCurveMode = 'suave' | 'linear' | 'firme';

export type PenBarrelAction = 'radial' | 'eraser' | 'pan';

export type AutoSaveInterval = 'instant' | '5m' | '10m' | '15m';

export type DrawingCursorStyle =
  | 'dot'
  | 'dot-ring'
  | 'crosshair'
  | 'dot-crosshair'
  | 'x-mark'
  | 'ring';

export type DrawingCursorColorMode = 'auto' | 'accent' | 'custom';

export interface DrawingCursorSettings {
  style: DrawingCursorStyle;
  size: number; // 8..44 px
  thickness: number; // 1..4 px
  colorMode: DrawingCursorColorMode;
  customColor: string;
}

export interface PenPreset {
  id: string;
  label: string;
  color: string; // 'auto' adapta ao fundo da página/margem
  width: number; // espessura base em px (a escala 1.0)
}

export interface AnnotationShortcuts {
  pen: string;
  highlighter: string;
  eraser: string;
  lasso: string;
  pan: string;
  line: string;
  rect: string;
  ellipse: string;
  text: string;
  clip: string;
}

export interface PenAndMarginSettings {
  defaultMarginPattern: MarginPattern;
  defaultMarginBackgroundColor: string; // 'theme' | 'page' | '#rrggbb'
  defaultLeftMarginRatio: number;
  defaultRightMarginRatio: number;
  penPresets: [PenPreset, PenPreset, PenPreset];
  activePresetIndex: 0 | 1 | 2;
  highlighterColor: string;
  highlighterWidth: number;
  eraserRadius: number;
  pressureCurve: PressureCurveMode;
  smoothing: number; // 0..1
  useTilt: boolean;
  palmRejection: boolean;
  barrelAction: PenBarrelAction;
  autoSaveInterval: AutoSaveInterval;
  cursor: DrawingCursorSettings;
  shortcuts: AnnotationShortcuts;
}

export interface HomeSectionConfig {
  id: string;
  kind: SectionKind;
  title: string;
  visible: boolean;
  layout: SectionLayout;
  limit: number;
  sortBy: SectionSortBy;
  collectionId?: string;
}

export interface HomeCardVisibility {
  showTitle: boolean;
  showProgress: boolean;
  showLastRead: boolean;
}

export interface PageAppearanceConfig {
  mode: PageAppearance;
  preserveImagesInDark: boolean;
  brightness: number; // 50..150 (%)
  contrast: number;   // 50..150 (%)
}

export interface SplitScreenSettings {
  enabled: boolean;
  secondaryBookHash: string | null;
  splitRatio: number; // 0.25..0.75
}

export interface AppSettings {
  id: 'app';
  theme: AppTheme;
  followSystemTheme: boolean;
  systemLightTheme: 'claro' | 'creme';
  systemDarkTheme: 'escuro' | 'noite';
  accentColor: string;
  coverSize: CoverSize;
  density: UiDensity;
  animationIntensity: AnimationIntensity;
  cornerStyle?: CornerStyle;
  sidebarAutoCollapse?: boolean;
  pageAppearance: PageAppearanceConfig;
  toolbarItems: ReaderToolbarItemId[];
  annotationToolbarLayout?: AnnotationToolbarLayout;
  showHomeSections?: boolean;
  homeSections: HomeSectionConfig[];
  homeCardVisibility: HomeCardVisibility;
  penAndMargin: PenAndMarginSettings;
  splitScreen?: SplitScreenSettings;
  lastBackupAt?: number | null;
  lastPartialBackupAt?: number | null;
  lastBackupSaveMethod?: 'picker' | 'download' | null;
  backupReminderDismissedAt?: number | null;
  libraryShelfOrder?: string[];
  collectionBookOrders?: Record<string, string[]>;
}

export type OrganizerKind = 'pasta' | 'caixa' | 'box';

export type OrganizerPaletteId =
  | 'kraft'
  | 'ardosia'
  | 'oliva'
  | 'bordo'
  | 'marinho'
  | 'creme'
  | 'terracota'
  | 'carvao';

export type OrganizerTexture = 'papel' | 'linho' | 'couro';

export interface CollectionRecord {
  id: string;
  name: string;
  createdAt: number;
  kind?: OrganizerKind;
  palette?: OrganizerPaletteId;
  texture?: OrganizerTexture;
  labelCode?: string;
}

export interface BookReadingState {
  currentPage: number;
  scrollTopRatio: number;
  zoom: number;
  zoomMode: ZoomMode;
  rotation: 0 | 90 | 180 | 270;
  viewMode: ReaderViewMode;
  annotationMode?: boolean;
  leftMarginRatio?: number;
  rightMarginRatio?: number;
  marginPattern?: MarginPattern;
  marginBackgroundColor?: string;
  pageAppearanceOverride?: PageAppearanceConfig;
}

export type NotebookVariant =
  | 'arredondada'
  | 'couro'
  | 'espiral'
  | 'elastico'
  | 'tecido'
  | 'pilha'
  | 'folha'
  | 'destacavel';

export interface BookRecord {
  contentHash: string;
  title: string;
  author?: string;
  fileName: string;
  fileSize: number;
  pageCount: number;
  coverDataUrl: string | null;
  coverPage: number;
  notebookVariant?: NotebookVariant;
  isFavorite: boolean;
  isPinned: boolean;
  collectionIds: string[];
  addedAt: number;
  lastReadAt: number | null;
  openCount: number;
  storageMode: PdfStorageMode;
  readingState: BookReadingState;
  pageNumberRules?: PageNumberOffsetRule[];
  manualOutlineItems?: ManualOutlineItem[];
  outlineRenames?: Record<string, string>;
}

export interface BookAnnotationSummary {
  annotatedPagesCount: number;
  strokesCount: number;
  blocksCount: number;
  anchorsCount: number;
  linksCount: number;
  totalCount: number;
  sampleColors: string[];
  firstAnnotatedPage: number | null;
}

// ============================================================================
// Modelo de Anotações por Página ([contentHash, pageNumber]) e Ligações
// ============================================================================

export interface NormalizedPoint {
  x: number; // Relativo à zona (0..1, podendo exceder levemente ao cruzar bordas)
  y: number; // 0..1 relativo à altura da página
  pressure?: number;
  tiltX?: number;
  tiltY?: number;
}

export type StrokeToolKind =
  | 'pen'
  | 'highlighter'
  | 'line'
  | 'rect'
  | 'ellipse';

export interface StrokeRecord {
  id: string;
  zone: AnnotationZone;
  tool: StrokeToolKind;
  color: string; // 'auto' adapta ao fundo sem alterar o valor salvo
  baseWidth: number;
  points: NormalizedPoint[];
  createdAt: number;
}

// Estruturas já tipadas para blocos, recortes e ligações (Etapas 3 e 4)
export interface BlockRecord {
  id: string;
  kind: 'text' | 'image' | 'clip';
  zone: AnnotationZone;
  x: number;
  y: number;
  width: number;
  height: number;
  text?: string;
  fontSize?: number;
  assetId?: string;
  sourceOrigin?: {
    contentHash: string;
    pageNumber: number;
    rect?: { x: number; y: number; width: number; height: number };
    excerptText?: string;
  };
  createdAt: number;
  updatedAt: number;
}

export interface PdfAnchorRecord {
  id: string;
  pageNumber: number;
  rects: Array<{ x: number; y: number; width: number; height: number }>;
  excerpt?: string;
  createdAt: number;
}

export interface AssetRecord {
  id: string;
  mimeType: string;
  blob: Blob;
  width: number;
  height: number;
  createdAt: number;
}

export interface PageAnnotationRecord {
  contentHash: string;
  pageNumber: number;
  strokes: StrokeRecord[];
  blocks: BlockRecord[];
  pdfAnchors: PdfAnchorRecord[];
  updatedAt: number;
}

export interface LinkEndpoint {
  bookHash: string;
  pageNumber: number;
  itemType: 'block' | 'pdf-anchor';
  itemId: string;
}

export interface LinkRecord {
  id: string;
  from: LinkEndpoint;
  to: LinkEndpoint;
  color?: string;
  label?: string;
  createdAt: number;
  updatedAt: number;
}

export interface PageNumberOffsetRule {
  id: string;
  pdfStartPage: number;
  printedStartNumber: number;
  prefix?: string;
}

export interface OutlineNode {
  id: string;
  title: string;
  pageNumber: number | null;
  isManual?: boolean;
  parentId?: string | null;
  children: OutlineNode[];
}

export interface ManualOutlineItem {
  id: string;
  title: string;
  pageNumber: number;
  parentId?: string | null;
  createdAt: number;
}

export interface SearchIndexPageRecord {
  contentHash: string;
  pageNumber: number;
  normalizedText: string;
  rawText: string;
  isRtl: boolean;
}

export type PaneRole = 'study' | 'reference';

export type StudyPaneSide = 'left' | 'right';

export interface ReaderTabState {
  id: string;
  bookHash: string;
  addedAt: number;
}

export interface ReferenceHistoryEntry {
  tabId: string;
  bookHash: string;
  readingState: BookReadingState;
  savedAt: number;
}

export interface WorkspaceSessionState {
  version: 1;
  view: 'home' | 'reader';
  tabs: ReaderTabState[];
  studyTabId: string | null;
  referenceTabId: string | null;
  studyPaneSide: StudyPaneSide;
  splitRatio: number;
  referenceAnnotationsVisible: boolean;
  tabReadingStates: Record<string, BookReadingState>;
  referenceHistory: ReferenceHistoryEntry[];
  updatedAt: number;
}

export type DiagnosticEventKind =
  | 'error'
  | 'unhandledrejection'
  | 'react-error-boundary'
  | 'unexpected-reload'
  | 'sw-controller-change'
  | 'pdf-load-error'
  | 'storage-error'
  | 'session-recovery';

export interface DiagnosticEntry {
  id: string;
  timestamp: number;
  kind: DiagnosticEventKind;
  message: string;
  stack?: string;
  context?: Record<string, string | number | boolean>;
}

export type LinkPickTargetKind = 'excerpt' | 'region' | 'page' | 'block';

export interface LinkCreationSession {
  sourceEndpoint: LinkEndpoint;
  sourceBookTitle: string;
  sourcePreview?: string;
  targetBookHash: string | null;
  targetTabId: string | null;
  pickMode: LinkPickTargetKind;
  candidateTarget: LinkEndpoint | null;
  candidatePreview?: string;
  pendingSourceAnchor?: PdfAnchorRecord | null;
  pendingTargetAnchor?: PdfAnchorRecord | null;
}
