import assert from 'node:assert/strict';
import test from 'node:test';
import type { BookRecord, CollectionRecord } from '../types/ktava';
import {
  deriveDefaultLabelCode,
  formatOrganizerItemCount,
  getOrganizerPalette,
  ORGANIZER_KINDS,
  ORGANIZER_PALETTES,
  resolveOrganizerKind,
  resolveOrganizerTexture,
  splitShelfOrganizersAndBooks,
} from './organizerStyle';

function makeBook(id: string, collectionIds: string[] = []): BookRecord {
  return {
    contentHash: id,
    title: `Livro ${id}`,
    fileName: `${id}.pdf`,
    fileSize: 1000,
    pageCount: 10,
    coverDataUrl: null,
    coverPage: 1,
    isFavorite: false,
    isPinned: false,
    collectionIds,
    addedAt: 0,
    lastReadAt: null,
    openCount: 0,
    storageMode: 'idb',
    readingState: {
      currentPage: 1,
      scrollTopRatio: 0,
      zoom: 1,
      zoomMode: 'fit-width',
      rotation: 0,
      viewMode: 'continuous',
    },
  };
}

test('ORGANIZER_KINDS and ORGANIZER_PALETTES provide valid office defaults', () => {
  assert.deepEqual(
    ORGANIZER_KINDS.map((k) => k.id),
    ['pasta', 'caixa', 'box'],
  );
  assert.equal(ORGANIZER_PALETTES.length, 8);
  assert.equal(resolveOrganizerKind(undefined), 'pasta');
  assert.equal(resolveOrganizerKind('box'), 'box');
  assert.equal(resolveOrganizerTexture(undefined), 'papel');
  assert.equal(resolveOrganizerTexture('linho'), 'linho');
  assert.equal(getOrganizerPalette('marinho').id, 'marinho');
  assert.equal(getOrganizerPalette(undefined).id, 'kraft');
});

test('splitShelfOrganizersAndBooks places grouped books inside organizers and keeps loose books on shelf', () => {
  const cols: CollectionRecord[] = [
    { id: 'c1', name: 'Cálculo', createdAt: 1, kind: 'box' },
    { id: 'c2', name: 'Física', createdAt: 2, kind: 'caixa' },
  ];
  const books: BookRecord[] = [
    makeBook('b1', ['c1']),
    makeBook('b2', ['c1', 'c2']),
    makeBook('b3', []),
    makeBook('b4', ['deleted-col']),
  ];

  const split = splitShelfOrganizersAndBooks(books, cols);
  assert.equal(split.organizers.length, 2);
  assert.deepEqual(
    split.organizers[0].books.map((b) => b.contentHash),
    ['b1', 'b2'],
  );
  assert.deepEqual(
    split.organizers[1].books.map((b) => b.contentHash),
    ['b2'],
  );
  assert.deepEqual(
    split.ungroupedBooks.map((b) => b.contentHash),
    ['b3', 'b4'],
  );
});

test('formatOrganizerItemCount and deriveDefaultLabelCode format labels cleanly', () => {
  assert.equal(formatOrganizerItemCount(0), 'Vazia');
  assert.equal(formatOrganizerItemCount(1), '1 livro');
  assert.equal(formatOrganizerItemCount(4), '4 livros');
  assert.equal(deriveDefaultLabelCode('Cálculo Avançado'), 'CAV');
  assert.equal(deriveDefaultLabelCode('Física'), 'FIS');
  assert.equal(deriveDefaultLabelCode('   '), 'GRP');
});
