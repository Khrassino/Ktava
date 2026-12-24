import type {
  AppSettings,
  BookRecord,
  CollectionRecord,
  HomeSectionConfig,
  PenAndMarginSettings,
  SectionSortBy,
} from '../types/ktava';
import { ALL_TOOLBAR_ITEMS, DEFAULT_PAGE_APPEARANCE } from './themes';

export function createDefaultPenAndMarginSettings(): PenAndMarginSettings {
  return {
    defaultMarginPattern: 'pautado',
    defaultMarginBackgroundColor: 'theme',
    defaultLeftMarginRatio: 0.65,
    defaultRightMarginRatio: 0.65,
    penPresets: [
      { id: 'pen-1', label: 'Principal', color: 'auto', width: 2.2 },
      { id: 'pen-2', label: 'Rubrica', color: '#C44536', width: 2.0 },
      { id: 'pen-3', label: 'Estudo', color: '#2F6DA3', width: 2.4 },
    ],
    activePresetIndex: 0,
    highlighterColor: '#EAB308',
    highlighterWidth: 16,
    eraserRadius: 14,
    pressureCurve: 'linear',
    smoothing: 0.55,
    useTilt: true,
    palmRejection: true,
    barrelAction: 'radial',
    autoSaveInterval: 'instant',
    cursor: {
      style: 'dot-ring',
      size: 18,
      thickness: 1.75,
      colorMode: 'auto',
      customColor: '#C47F2C',
    },
    shortcuts: {
      pen: 'p',
      highlighter: 'm',
      eraser: 'e',
      lasso: 'l',
      pan: 'h',
      line: 'i',
      rect: 'r',
      ellipse: 'o',
      text: 't',
      clip: 'c',
    },
  };
}

export function createDefaultHomeSections(): HomeSectionConfig[] {
  return [
    {
      id: 'sec-continue',
      kind: 'continue_reading',
      title: 'Continuar lendo',
      visible: true,
      layout: 'lista',
      limit: 1,
      sortBy: 'recent',
    },
    {
      id: 'sec-recent',
      kind: 'recent_reads',
      title: 'Últimos lidos',
      visible: true,
      layout: 'carrossel',
      limit: 8,
      sortBy: 'recent',
    },
    {
      id: 'sec-favorites',
      kind: 'favorites',
      title: 'Favoritos',
      visible: true,
      layout: 'grade',
      limit: 12,
      sortBy: 'title',
    },
    {
      id: 'sec-frequent',
      kind: 'frequent_reads',
      title: 'Lidos com frequência',
      visible: false,
      layout: 'grade',
      limit: 8,
      sortBy: 'frequent',
    },
    {
      id: 'sec-added',
      kind: 'recently_added',
      title: 'Adicionados recentemente',
      visible: false,
      layout: 'carrossel',
      limit: 10,
      sortBy: 'added',
    },
    {
      id: 'sec-collections',
      kind: 'collections_overview',
      title: 'Coleções',
      visible: false,
      layout: 'grade',
      limit: 12,
      sortBy: 'title',
    },
    {
      id: 'sec-all',
      kind: 'all_books',
      title: 'Todos os livros',
      visible: false,
      layout: 'grade',
      limit: 50,
      sortBy: 'title',
    },
  ];
}

export function createDefaultAppSettings(): AppSettings {
  return {
    id: 'app',
    theme: 'escuro',
    followSystemTheme: false,
    systemLightTheme: 'creme',
    systemDarkTheme: 'escuro',
    accentColor: '#C47F2C',
    coverSize: 'media',
    density: 'confortavel',
    animationIntensity: 'normal',
    pageAppearance: { ...DEFAULT_PAGE_APPEARANCE },
    toolbarItems: ALL_TOOLBAR_ITEMS.map((item) => item.id),
    annotationToolbarLayout: 'classica',
    homeSections: createDefaultHomeSections(),
    homeCardVisibility: {
      showTitle: true,
      showProgress: true,
      showLastRead: true,
    },
    penAndMargin: createDefaultPenAndMarginSettings(),
    splitScreen: {
      enabled: false,
      secondaryBookHash: null,
      splitRatio: 0.5,
    },
    lastBackupAt: null,
    lastPartialBackupAt: null,
    lastBackupSaveMethod: null,
    backupReminderDismissedAt: null,
  };
}

export function getBookProgressPercent(book: BookRecord): number {
  if (!book.pageCount || book.pageCount <= 0) return 0;
  if (book.lastReadAt === null && book.readingState.currentPage <= 1) return 0;
  const page = Math.min(Math.max(1, book.readingState.currentPage), book.pageCount);
  if (book.pageCount === 1) return book.lastReadAt ? 100 : 0;
  return Math.round((page / book.pageCount) * 100);
}

export function sortBooks(books: BookRecord[], sortBy: SectionSortBy): BookRecord[] {
  const copy = [...books];
  copy.sort((a, b) => {
    if (a.isPinned !== b.isPinned) {
      return a.isPinned ? -1 : 1;
    }
    switch (sortBy) {
      case 'recent': {
        const ra = a.lastReadAt ?? 0;
        const rb = b.lastReadAt ?? 0;
        if (rb !== ra) return rb - ra;
        return b.addedAt - a.addedAt;
      }
      case 'frequent': {
        if (b.openCount !== a.openCount) return b.openCount - a.openCount;
        return (b.lastReadAt ?? 0) - (a.lastReadAt ?? 0);
      }
      case 'added':
        return b.addedAt - a.addedAt;
      case 'progress':
        return getBookProgressPercent(b) - getBookProgressPercent(a);
      case 'title':
      default:
        return a.title.localeCompare(b.title, 'pt-BR', { sensitivity: 'base' });
    }
  });
  return copy;
}

export function getBooksForSection(
  section: HomeSectionConfig,
  allBooks: BookRecord[],
): BookRecord[] {
  let filtered: BookRecord[] = [];
  switch (section.kind) {
    case 'continue_reading': {
      const readBooks = allBooks
        .filter((b) => b.lastReadAt !== null)
        .sort((a, b) => (b.lastReadAt ?? 0) - (a.lastReadAt ?? 0));
      return readBooks.slice(0, 1);
    }
    case 'recent_reads':
      filtered = allBooks.filter((b) => b.lastReadAt !== null);
      break;
    case 'favorites':
      filtered = allBooks.filter((b) => b.isFavorite);
      break;
    case 'frequent_reads':
      filtered = allBooks.filter((b) => b.openCount > 0);
      break;
    case 'recently_added':
      filtered = [...allBooks];
      break;
    case 'collection':
      filtered = section.collectionId
        ? allBooks.filter((b) => b.collectionIds.includes(section.collectionId!))
        : [];
      break;
    case 'all_books':
      filtered = [...allBooks];
      break;
    case 'collections_overview':
      return [];
  }

  const sorted = sortBooks(filtered, section.sortBy);
  return sorted.slice(0, Math.max(1, section.limit));
}

export function isSectionVisibleInMode(
  section: HomeSectionConfig,
  allBooks: BookRecord[],
  collections: CollectionRecord[],
  isEditMode: boolean,
): boolean {
  if (isEditMode) return true;
  if (!section.visible) return false;
  if (section.kind === 'collections_overview') {
    return collections.length > 0;
  }
  return getBooksForSection(section, allBooks).length > 0;
}

export function reorderSections(
  sections: HomeSectionConfig[],
  fromIndex: number,
  toIndex: number,
): HomeSectionConfig[] {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= sections.length ||
    toIndex >= sections.length ||
    fromIndex === toIndex
  ) {
    return sections;
  }
  const next = [...sections];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

export function createCollectionSection(collection: CollectionRecord): HomeSectionConfig {
  return {
    id: `sec-col-${collection.id}`,
    kind: 'collection',
    title: collection.name,
    visible: true,
    layout: 'grade',
    limit: 12,
    sortBy: 'title',
    collectionId: collection.id,
  };
}
