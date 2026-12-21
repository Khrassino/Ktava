import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aggregateBookStorageBreakdowns,
  formatBytesPtBr,
} from './storageStats';
import type { BookRecord } from '../types/ktava';

function makeBook(hash: string, title: string): BookRecord {
  return {
    contentHash: hash,
    title,
    fileName: `${hash}.pdf`,
    fileSize: 100,
    pageCount: 10,
    coverDataUrl: null,
    coverPage: 1,
    isFavorite: false,
    isPinned: false,
    collectionIds: [],
    addedAt: 1,
    lastReadAt: null,
    openCount: 0,
    storageMode: 'opfs',
    readingState: {
      currentPage: 1,
      scrollTopRatio: 0,
      zoom: 1,
      zoomMode: 'custom',
      rotation: 0,
      viewMode: 'continuous',
    },
  };
}

test('formatBytesPtBr formats bytes, KB, MB, and GB in pt-BR style', () => {
  assert.equal(formatBytesPtBr(0), '0 B');
  assert.equal(formatBytesPtBr(512), '512 B');
  assert.equal(formatBytesPtBr(1536), '1,5 KB');
  assert.equal(formatBytesPtBr(3.5 * 1024 * 1024), '3,5 MB');
  assert.equal(formatBytesPtBr(2.25 * 1024 * 1024 * 1024), '2,25 GB');
});

test('aggregateBookStorageBreakdowns sums components and sorts descending by totalBytes', () => {
  const rows = aggregateBookStorageBreakdowns({
    books: [makeBook('h1', 'Pequeno'), makeBook('h2', 'Grande')],
    pdfBytesByBook: { h1: 1000, h2: 50000 },
    annotationStatsByBook: {
      h1: { bytes: 200, pagesCount: 1 },
      h2: { bytes: 4000, pagesCount: 5 },
    },
    assetBytesByBook: { h2: 8000 },
    searchStatsByBook: { h1: { bytes: 100, pagesCount: 10 } },
  });

  assert.equal(rows[0].contentHash, 'h2');
  assert.equal(rows[0].totalBytes, 62000);
  assert.equal(rows[0].annotatedPagesCount, 5);
  assert.equal(rows[1].contentHash, 'h1');
  assert.equal(rows[1].totalBytes, 1300);
  assert.equal(rows[1].indexedPagesCount, 10);
});
