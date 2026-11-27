import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createCollectionSection,
  createDefaultAppSettings,
  getBookProgressPercent,
  getBooksForSection,
  isSectionVisibleInMode,
  reorderSections,
} from './homeSections';
import type { BookRecord, CollectionRecord } from '../types/ktava';

function makeBook(overrides: Partial<BookRecord> = {}): BookRecord {
  return {
    contentHash: 'hash-1',
    title: 'Dicionário Bíblico',
    fileName: 'dicionario.pdf',
    fileSize: 1024,
    pageCount: 1000,
    coverDataUrl: null,
    coverPage: 1,
    isFavorite: false,
    isPinned: false,
    collectionIds: [],
    addedAt: 1000,
    lastReadAt: null,
    openCount: 0,
    storageMode: 'opfs',
    readingState: {
      currentPage: 1,
      scrollTopRatio: 0,
      zoom: 1,
      zoomMode: 'fit-width',
      rotation: 0,
      viewMode: 'continuous',
    },
    ...overrides,
  };
}

test('default layout enables only Continuar lendo, Últimos lidos, and Favoritos', () => {
  const settings = createDefaultAppSettings();
  const visibleKinds = settings.homeSections
    .filter((s) => s.visible)
    .map((s) => s.kind);
  assert.deepEqual(visibleKinds, [
    'continue_reading',
    'recent_reads',
    'favorites',
  ]);
});

test('empty sections are hidden outside edit mode and shown in edit mode', () => {
  const settings = createDefaultAppSettings();
  const favSection = settings.homeSections.find((s) => s.kind === 'favorites')!;
  const books = [makeBook({ isFavorite: false })];
  const collections: CollectionRecord[] = [];

  assert.equal(isSectionVisibleInMode(favSection, books, collections, false), false);
  assert.equal(isSectionVisibleInMode(favSection, books, collections, true), true);
});

test('pinned books stay first and collection sections filter accurately', () => {
  const col: CollectionRecord = { id: 'teologia', name: 'Teologia', createdAt: 1 };
  const section = createCollectionSection(col);
  const b1 = makeBook({ contentHash: 'h1', title: 'Zeta', collectionIds: ['teologia'], isPinned: true });
  const b2 = makeBook({ contentHash: 'h2', title: 'Alfa', collectionIds: ['teologia'], isPinned: false });
  const b3 = makeBook({ contentHash: 'h3', title: 'Beta', collectionIds: [] });

  const result = getBooksForSection(section, [b2, b3, b1]);
  assert.deepEqual(result.map((b) => b.contentHash), ['h1', 'h2']);
});

test('reorderSections moves sections cleanly without mutating input', () => {
  const settings = createDefaultAppSettings();
  const originalFirst = settings.homeSections[0].id;
  const reordered = reorderSections(settings.homeSections, 0, 2);
  assert.equal(reordered[2].id, originalFirst);
  assert.equal(settings.homeSections[0].id, originalFirst);
});

test('getBookProgressPercent calculates clamped percentage and 0% when unopened', () => {
  const unopened = makeBook({ pageCount: 3, lastReadAt: null });
  assert.equal(getBookProgressPercent(unopened), 0);

  const book = makeBook({
    pageCount: 1200,
    lastReadAt: 5000,
    readingState: {
      currentPage: 600,
      scrollTopRatio: 0,
      zoom: 1,
      zoomMode: 'fit-width',
      rotation: 0,
      viewMode: 'continuous',
    },
  });
  assert.equal(getBookProgressPercent(book), 50);
});
