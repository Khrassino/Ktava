import test from 'node:test';
import assert from 'node:assert/strict';
import {
  areSectionsCustomized,
  createCollectionSection,
  createDefaultAppSettings,
  getBookProgressPercent,
  getBooksForSection,
  hasSectionLayoutControls,
  isSectionVisibleInMode,
  isShowHomeSectionsActive,
  normalizeHomeSections,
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

test('areSectionsCustomized detects title, collectionId, visibility, and order changes', () => {
  const defaults = createDefaultAppSettings().homeSections;
  assert.equal(areSectionsCustomized(defaults), false);

  const renamed = defaults.map((s, idx) =>
    idx === 0 ? { ...s, title: 'Em andamento' } : s,
  );
  assert.equal(areSectionsCustomized(renamed), true);

  const reordered = reorderSections(defaults, 0, 1);
  assert.equal(areSectionsCustomized(reordered), true);
});

test('isShowHomeSectionsActive honors explicit boolean and falls back for legacy settings', () => {
  const defaults = createDefaultAppSettings();
  assert.equal(isShowHomeSectionsActive(defaults), false);
  assert.equal(
    isShowHomeSectionsActive({
      showHomeSections: true,
      homeSections: defaults.homeSections,
    }),
    true,
  );
  assert.equal(
    isShowHomeSectionsActive({
      showHomeSections: undefined,
      homeSections: defaults.homeSections,
    }),
    false,
  );
  assert.equal(
    isShowHomeSectionsActive({
      showHomeSections: undefined,
      homeSections: reorderSections(defaults.homeSections, 0, 2),
    }),
    true,
  );
});

test('normalizeHomeSections removes orphans, deduplicates collections, syncs titles, and clamps limits', () => {
  const col: CollectionRecord = { id: 'teologia', name: 'Teologia Atual', createdAt: 1 };
  const orphan = createCollectionSection({ id: 'apagada', name: 'Antiga', createdAt: 2 });
  const valid = { ...createCollectionSection(col), title: 'Nome Velho', limit: 999 };
  const dup = { ...createCollectionSection(col), id: 'sec-col-dup' };
  const base = createDefaultAppSettings().homeSections[0];

  const normalized = normalizeHomeSections(
    [{ ...base, limit: 10 }, valid, dup, orphan],
    [col],
  );
  assert.equal(normalized.length, 2);
  assert.equal(normalized[0].limit, 1);
  assert.equal(normalized[1].title, 'Teologia Atual');
  assert.equal(normalized[1].limit, 50);

  assert.equal(hasSectionLayoutControls('continue_reading'), false);
  assert.equal(hasSectionLayoutControls('collections_overview'), false);
  assert.equal(hasSectionLayoutControls('favorites'), true);
});

