import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBackupZipBlob,
  buildRestoreExecutionPlan,
  evaluateBackupReminder,
  inspectBackupAgainstExisting,
  parseBackupZipArchive,
} from './backup';
import { createDefaultAppSettings } from './homeSections';
import type {
  AssetRecord,
  BookRecord,
  CollectionRecord,
  LinkRecord,
  PageAnnotationRecord,
} from '../types/ktava';

function makeBook(hash: string, title: string): BookRecord {
  return {
    contentHash: hash,
    title,
    fileName: `${hash}.pdf`,
    fileSize: 1024,
    pageCount: 10,
    coverDataUrl: null,
    coverPage: 1,
    isFavorite: false,
    isPinned: false,
    collectionIds: ['col-1'],
    addedAt: 100,
    lastReadAt: 200,
    openCount: 2,
    storageMode: 'opfs',
    readingState: {
      currentPage: 3,
      scrollTopRatio: 0.4,
      zoom: 1.2,
      zoomMode: 'custom',
      rotation: 0,
      viewMode: 'continuous',
    },
    manualOutlineItems: [
      { id: 'mo-1', title: 'Capítulo Manual', pageNumber: 2, createdAt: 10 },
    ],
    outlineRenames: { 'pdf:0': 'Prefácio Renomeado' },
    pageNumberRules: [{ id: 'r1', pdfStartPage: 1, printedStartNumber: 101 }],
  };
}

test('buildBackupZipBlob & parseBackupZipArchive roundtrip all study data and optional PDFs', async () => {
  const settings = createDefaultAppSettings();
  const collections: CollectionRecord[] = [
    { id: 'col-1', name: 'Filosofia', createdAt: 1 },
  ];
  const book1 = makeBook('hash-1', 'Ética');
  const annotations: PageAnnotationRecord[] = [
    {
      contentHash: 'hash-1',
      pageNumber: 2,
      strokes: [],
      blocks: [
        {
          id: 'b1',
          kind: 'text',
          zone: 'right',
          x: 0.1,
          y: 0.2,
          width: 0.8,
          height: 0.2,
          text: 'Nota importante',
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      pdfAnchors: [],
      updatedAt: 10,
    },
  ];
  const links: LinkRecord[] = [
    {
      id: 'l1',
      from: { bookHash: 'hash-1', pageNumber: 2, itemType: 'block', itemId: 'b1' },
      to: { bookHash: 'hash-1', pageNumber: 5, itemType: 'pdf-anchor', itemId: 'a1' },
      createdAt: 1,
      updatedAt: 1,
    },
  ];
  const assets: AssetRecord[] = [
    {
      id: 'asset-1',
      mimeType: 'image/png',
      blob: new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/png' }),
      width: 40,
      height: 20,
      createdAt: 5,
    },
  ];
  const samplePdfBuf = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 52]).buffer;

  const { blob, manifest } = await buildBackupZipBlob({
    settings,
    collections,
    books: [book1],
    pageAnnotations: annotations,
    links,
    assets,
    includePdfs: true,
    readPdfBuffer: async () => samplePdfBuf.slice(0),
  });

  assert.equal(manifest.includesPdfs, true);
  assert.equal(manifest.counts.pdfs, 1);

  const parsed = await parseBackupZipArchive(await blob.arrayBuffer());
  assert.equal(parsed.books.length, 1);
  assert.equal(parsed.books[0].outlineRenames?.['pdf:0'], 'Prefácio Renomeado');
  assert.equal(parsed.books[0].pageNumberRules?.[0].printedStartNumber, 101);
  assert.equal(parsed.collections[0].name, 'Filosofia');
  assert.equal(parsed.pageAnnotations[0].blocks[0].text, 'Nota importante');
  assert.equal(parsed.links.length, 1);
  assert.equal(parsed.assets.length, 1);
  assert.equal(parsed.pdfBuffersByHash['hash-1'].byteLength, 8);
});

test('inspectBackupAgainstExisting & buildRestoreExecutionPlan avoid blind overwrites', async () => {
  const settings = createDefaultAppSettings();
  const bConflict = makeBook('hash-conflict', 'Livro Backup (Novo Título)');
  const bNew = makeBook('hash-new', 'Livro Adicionado');

  const { blob } = await buildBackupZipBlob({
    settings,
    collections: [{ id: 'col-1', name: 'Coleção Backup', createdAt: 1 }],
    books: [bConflict, bNew],
    pageAnnotations: [
      {
        contentHash: 'hash-conflict',
        pageNumber: 1,
        strokes: [],
        blocks: [],
        pdfAnchors: [],
        updatedAt: 100,
      },
      {
        contentHash: 'hash-new',
        pageNumber: 3,
        strokes: [],
        blocks: [],
        pdfAnchors: [],
        updatedAt: 100,
      },
    ],
    links: [
      {
        id: 'lnk-conflict',
        from: { bookHash: 'hash-conflict', pageNumber: 1, itemType: 'block', itemId: 'x' },
        to: { bookHash: 'hash-new', pageNumber: 3, itemType: 'block', itemId: 'y' },
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 'lnk-new',
        from: { bookHash: 'hash-new', pageNumber: 3, itemType: 'block', itemId: 'y' },
        to: { bookHash: 'hash-new', pageNumber: 4, itemType: 'block', itemId: 'z' },
        createdAt: 2,
        updatedAt: 2,
      },
    ],
    assets: [],
    includePdfs: false,
  });

  const parsed = await parseBackupZipArchive(await blob.arrayBuffer());
  const existingBook = makeBook('hash-conflict', 'Livro Local Editado');
  const existingAnnotations: PageAnnotationRecord[] = [
    {
      contentHash: 'hash-conflict',
      pageNumber: 1,
      strokes: [],
      blocks: [],
      pdfAnchors: [],
      updatedAt: 500,
    },
  ];
  const existingLinks: LinkRecord[] = [
    {
      id: 'lnk-conflict',
      from: { bookHash: 'hash-conflict', pageNumber: 1, itemType: 'block', itemId: 'x' },
      to: { bookHash: 'hash-new', pageNumber: 3, itemType: 'block', itemId: 'y' },
      createdAt: 1,
      updatedAt: 200,
    },
  ];

  const report = inspectBackupAgainstExisting({
    backup: parsed,
    existingBooks: [existingBook],
    existingCollections: [{ id: 'col-1', name: 'Coleção Local', createdAt: 1 }],
    existingAnnotations,
    existingLinks,
    existingAssetIds: new Set(),
  });

  assert.equal(report.hasAnyConflict, true);
  assert.equal(report.booksNew.length, 1);
  assert.equal(report.booksConflict.length, 1);
  assert.equal(report.newAnnotationPagesCount, 1);
  assert.equal(report.conflictAnnotationPagesCount, 1);
  assert.equal(report.newLinksCount, 1);
  assert.equal(report.conflictLinksCount, 1);

  const keepPlan = buildRestoreExecutionPlan({
    backup: parsed,
    existingBooks: [existingBook],
    existingCollections: [{ id: 'col-1', name: 'Coleção Local', createdAt: 1 }],
    existingAnnotations,
    existingLinks,
    existingAssetIds: new Set(),
    existingPdfHashes: new Set(['hash-conflict']),
    strategy: 'keep-existing',
    restoreSettings: false,
  });

  assert.equal(keepPlan.booksToWrite.length, 1);
  assert.equal(keepPlan.booksToWrite[0].contentHash, 'hash-new');
  assert.equal(keepPlan.annotationsToWrite.length, 1);
  assert.equal(keepPlan.linksToWrite.length, 1);
  assert.equal(keepPlan.settingsToWrite, null);

  const replacePlan = buildRestoreExecutionPlan({
    backup: parsed,
    existingBooks: [existingBook],
    existingCollections: [{ id: 'col-1', name: 'Coleção Local', createdAt: 1 }],
    existingAnnotations,
    existingLinks,
    existingAssetIds: new Set(),
    existingPdfHashes: new Set(['hash-conflict']),
    strategy: 'replace-existing',
    restoreSettings: true,
  });

  assert.equal(replacePlan.booksToWrite.length, 2);
  assert.equal(replacePlan.annotationsToWrite.length, 2);
  assert.equal(replacePlan.linksToWrite.length, 2);
  assert.ok(replacePlan.settingsToWrite);
});

test('evaluateBackupReminder respects threshold, intervals, and snooze dismissal', () => {
  const now = 1_700_000_000_000;
  assert.equal(
    evaluateBackupReminder({
      booksCount: 1,
      annotatedPagesCount: 0,
      linksCount: 0,
      now,
    }).shouldRemind,
    false,
  );
  assert.equal(
    evaluateBackupReminder({
      booksCount: 1,
      annotatedPagesCount: 2,
      linksCount: 0,
      lastBackupAt: null,
      now,
    }).shouldRemind,
    true,
  );
  assert.equal(
    evaluateBackupReminder({
      booksCount: 2,
      annotatedPagesCount: 2,
      linksCount: 1,
      lastBackupAt: now - 2 * 24 * 60 * 60 * 1000,
      now,
    }).shouldRemind,
    false,
  );
  assert.equal(
    evaluateBackupReminder({
      booksCount: 2,
      annotatedPagesCount: 2,
      linksCount: 1,
      lastBackupAt: null,
      dismissedAt: now - 60 * 60 * 1000,
      now,
    }).shouldRemind,
    false,
  );
});
