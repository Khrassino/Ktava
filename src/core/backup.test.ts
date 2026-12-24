import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import {
  BACKUP_FORMAT_VERSION,
  buildBackupZipBlob,
  buildRestoreExecutionPlan,
  classifyBackupCompletion,
  computeBackupExportPreview,
  evaluateBackupReminder,
  executeRestorePlanWithRollback,
  inspectBackupAgainstExisting,
  LARGE_BACKUP_WARNING_BYTES,
  mergeRestoredAppSettings,
  parseBackupZipArchive,
  reconcileRestoredBookStorageModes,
  type PdfRollbackSnapshot,
} from './backup';
import { computeFileSha256, computeLegacyFallbackHash } from './hash';
import { createDefaultAppSettings } from './homeSections';
import type {
  AssetRecord,
  BookRecord,
  CollectionRecord,
  LinkRecord,
  PageAnnotationRecord,
  PdfStorageMode,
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
  const samplePdfBuf = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 52]).buffer;
  const realHash = await computeFileSha256(samplePdfBuf);
  const book1 = makeBook(realHash, 'Ética');
  const annotations: PageAnnotationRecord[] = [
    {
      contentHash: realHash,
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
      from: { bookHash: realHash, pageNumber: 2, itemType: 'block', itemId: 'b1' },
      to: { bookHash: realHash, pageNumber: 5, itemType: 'pdf-anchor', itemId: 'a1' },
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

  const { blob, manifest, skippedPdfs } = await buildBackupZipBlob({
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
  assert.equal(skippedPdfs.length, 0);

  const parsed = await parseBackupZipArchive(await blob.arrayBuffer());
  assert.equal(parsed.books.length, 1);
  assert.equal(parsed.books[0].outlineRenames?.['pdf:0'], 'Prefácio Renomeado');
  assert.equal(parsed.books[0].pageNumberRules?.[0].printedStartNumber, 101);
  assert.equal(parsed.collections[0].name, 'Filosofia');
  assert.equal(parsed.pageAnnotations[0].blocks[0].text, 'Nota importante');
  assert.equal(parsed.links.length, 1);
  assert.equal(parsed.assets.length, 1);
  assert.equal(parsed.pdfBuffersByHash[realHash].byteLength, 8);
});

test('buildBackupZipBlob refuses mismatched PDFs, accepts legacy hashes, and reports skipped entries', async () => {
  const settings = createDefaultAppSettings();
  const validBytes = new TextEncoder().encode('%PDF-1.4 valid backup doc').buffer;
  const tamperedBytes = new TextEncoder().encode('%PDF-1.4 WRONG CONTENT').buffer;
  const legacyBytes = new TextEncoder().encode('%PDF-1.4 legacy backup doc').buffer;

  const validHash = await computeFileSha256(validBytes);
  const mismatchedHash = await computeFileSha256(new TextEncoder().encode('%PDF-1.4 expected').buffer);
  const legacyHash = computeLegacyFallbackHash(legacyBytes);
  const missingHash = await computeFileSha256(new TextEncoder().encode('%PDF-1.4 missing').buffer);

  const books = [
    makeBook(validHash, 'Livro Válido'),
    makeBook(mismatchedHash, 'Livro Alterado'),
    makeBook(legacyHash, 'Livro Legado'),
    makeBook(missingHash, 'Livro Ausente'),
  ];

  const { blob, manifest, skippedPdfs, usedFallbackCount } = await buildBackupZipBlob({
    settings,
    collections: [],
    books,
    pageAnnotations: [],
    links: [],
    assets: [],
    includePdfs: true,
    readPdfWithStatus: async (b) => {
      if (b.contentHash === validHash) {
        return { buffer: validBytes.slice(0), reason: 'ok', usedFallbackSource: true };
      }
      if (b.contentHash === mismatchedHash) {
        // Simula leitor retornando bytes que não correspondem ao hash
        return { buffer: tamperedBytes.slice(0), reason: 'ok' };
      }
      if (b.contentHash === legacyHash) {
        return { buffer: legacyBytes.slice(0), reason: 'ok' };
      }
      return { buffer: null, reason: 'permission-required' };
    },
  });

  assert.equal(manifest.counts.pdfs, 2);
  assert.equal(usedFallbackCount, 1);
  assert.equal(skippedPdfs.length, 2);
  assert.deepEqual(
    skippedPdfs.map((s) => ({ title: s.title, reason: s.reason })),
    [
      { title: 'Livro Alterado', reason: 'integrity-mismatch' },
      { title: 'Livro Ausente', reason: 'permission-required' },
    ],
  );

  const parsed = await parseBackupZipArchive(await blob.arrayBuffer());
  assert.ok(parsed.pdfBuffersByHash[validHash]);
  assert.ok(parsed.pdfBuffersByHash[legacyHash]);
  assert.equal(parsed.pdfBuffersByHash[mismatchedHash], undefined);
  assert.equal(parsed.manifest.skippedPdfs?.length, 2);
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

test('parseBackupZipArchive verifies PDF hashes, blocks tampered PDFs, and reports missing assets/counts', async () => {
  const validBytes = new TextEncoder().encode('%PDF-1.4 intact restore doc').buffer;
  const tamperedBytes = new TextEncoder().encode('%PDF-1.4 CORRUPTED BYTES').buffer;
  const legacyBytes = new TextEncoder().encode('%PDF-1.4 legacy intact').buffer;

  const validHash = await computeFileSha256(validBytes);
  const tamperedHash = await computeFileSha256(
    new TextEncoder().encode('%PDF-1.4 original before tampering').buffer,
  );
  const legacyHash = computeLegacyFallbackHash(legacyBytes);
  const missingPdfHash = await computeFileSha256(
    new TextEncoder().encode('%PDF-1.4 missing from zip').buffer,
  );

  const zip = new JSZip();
  zip.file(
    'manifest.json',
    JSON.stringify({
      format: BACKUP_FORMAT_VERSION,
      createdAt: Date.now(),
      includesPdfs: true,
      counts: {
        books: 4,
        collections: 0,
        pageAnnotations: 0,
        links: 0,
        assets: 1,
        pdfs: 4,
      },
      skippedPdfs: [
        {
          contentHash: 'skipped-in-export',
          title: 'Livro Omitido na Exportação',
          fileName: 'omitido.pdf',
          reason: 'permission-required',
          message: 'Permissão necessária.',
        },
      ],
    }),
  );
  zip.file('data/settings.json', JSON.stringify(createDefaultAppSettings()));
  zip.file('data/collections.json', JSON.stringify([]));
  zip.file(
    'data/books.json',
    JSON.stringify([
      makeBook(validHash, 'Livro Válido'),
      makeBook(tamperedHash, 'Livro Adulterado'),
      makeBook(legacyHash, 'Livro Legado'),
      makeBook(missingPdfHash, 'Livro Sem PDF'),
    ]),
  );
  zip.file('data/pageAnnotations.json', JSON.stringify([]));
  zip.file('data/links.json', JSON.stringify([]));
  zip.file(
    'data/assets.json',
    JSON.stringify([
      {
        id: 'missing-asset-1',
        mimeType: 'image/png',
        width: 10,
        height: 10,
        createdAt: 1,
        entryPath: 'assets/missing-asset-1.png',
      },
    ]),
  );
  zip.file(`pdfs/${validHash}.pdf`, validBytes);
  zip.file(`pdfs/${tamperedHash}.pdf`, tamperedBytes);
  zip.file(`pdfs/${legacyHash}.pdf`, legacyBytes);
  zip.file('pdfs/orphan-extra.pdf', new Uint8Array([1, 2, 3]));

  const archiveBytes = await zip.generateAsync({ type: 'uint8array' });
  const parsed = await parseBackupZipArchive(archiveBytes);

  assert.ok(parsed.pdfBuffersByHash[validHash]);
  assert.ok(parsed.pdfBuffersByHash[legacyHash]);
  assert.equal(parsed.pdfBuffersByHash[tamperedHash], undefined);
  assert.equal(parsed.validation.hasIssues, true);
  assert.equal(parsed.validation.invalidPdfs.length, 1);
  assert.equal(parsed.validation.invalidPdfs[0].contentHash, tamperedHash);
  assert.equal(parsed.validation.invalidPdfs[0].reason, 'integrity-mismatch');
  assert.equal(parsed.validation.missingPdfs.length, 1);
  assert.equal(parsed.validation.missingPdfs[0].contentHash, missingPdfHash);
  assert.equal(parsed.validation.missingAssets.length, 1);
  assert.equal(parsed.validation.missingAssets[0].id, 'missing-asset-1');
  assert.equal(parsed.validation.skippedInManifest.length, 1);
  assert.ok(
    parsed.validation.warnings.some((w) => w.includes('orphan-extra.pdf')),
  );
  assert.ok(
    parsed.validation.warnings.some((w) => w.includes('PDFs válidos')),
  );

  // Mesmo escolhendo replace-existing, o PDF adulterado não entra no plano de escrita.
  const plan = buildRestoreExecutionPlan({
    backup: parsed,
    existingBooks: [makeBook(tamperedHash, 'Local Válido')],
    existingCollections: [],
    existingAnnotations: [],
    existingLinks: [],
    existingAssetIds: new Set(),
    existingPdfHashes: new Set([tamperedHash]),
    strategy: 'replace-existing',
    restoreSettings: false,
  });
  assert.deepEqual(
    plan.pdfsToWrite.map((p) => p.contentHash).sort(),
    [legacyHash, validHash].sort(),
  );
});

test('parseBackupZipArchive rejects corrupt JSON, wrong schema, and unsafe identifiers', async () => {
  // 1. JSON corrompido
  const corruptZip = new JSZip();
  corruptZip.file(
    'manifest.json',
    JSON.stringify({
      format: BACKUP_FORMAT_VERSION,
      createdAt: 1,
      includesPdfs: false,
      counts: { books: 0, collections: 0, pageAnnotations: 0, links: 0, assets: 0, pdfs: 0 },
    }),
  );
  corruptZip.file('data/books.json', '{not valid json');
  await assert.rejects(
    () => corruptZip.generateAsync({ type: 'uint8array' }).then(parseBackupZipArchive),
    /data\/books\.json/,
  );

  // 2. Esquema inválido (books não é array)
  const badSchemaZip = new JSZip();
  badSchemaZip.file(
    'manifest.json',
    JSON.stringify({
      format: BACKUP_FORMAT_VERSION,
      createdAt: 1,
      includesPdfs: false,
      counts: { books: 0, collections: 0, pageAnnotations: 0, links: 0, assets: 0, pdfs: 0 },
    }),
  );
  badSchemaZip.file('data/books.json', JSON.stringify({ not: 'an-array' }));
  await assert.rejects(
    () => badSchemaZip.generateAsync({ type: 'uint8array' }).then(parseBackupZipArchive),
    /deve ser uma lista/,
  );

  // 3. contentHash com path traversal
  const traversalZip = new JSZip();
  traversalZip.file(
    'manifest.json',
    JSON.stringify({
      format: BACKUP_FORMAT_VERSION,
      createdAt: 1,
      includesPdfs: false,
      counts: { books: 1, collections: 0, pageAnnotations: 0, links: 0, assets: 0, pdfs: 0 },
    }),
  );
  traversalZip.file(
    'data/books.json',
    JSON.stringify([makeBook('../secret', 'Malicioso')]),
  );
  await assert.rejects(
    () => traversalZip.generateAsync({ type: 'uint8array' }).then(parseBackupZipArchive),
    /livro malformado/,
  );
});

test('buildRestoreExecutionPlan & reconcileRestoredBookStorageModes track real storage mode', async () => {
  const bytes = new TextEncoder().encode('%PDF-1.4 mode check').buffer;
  const hashWithPdf = await computeFileSha256(bytes);
  const hashFsWithoutPdf = await computeFileSha256(
    new TextEncoder().encode('%PDF-1.4 handle only').buffer,
  );

  const bookWithPdf: BookRecord = {
    ...makeBook(hashWithPdf, 'Com PDF'),
    storageMode: 'fs-handle',
  };
  const bookNoPdf: BookRecord = {
    ...makeBook(hashFsWithoutPdf, 'Sem PDF no backup'),
    storageMode: 'fs-handle',
  };

  const { blob } = await buildBackupZipBlob({
    settings: createDefaultAppSettings(),
    collections: [],
    books: [bookWithPdf, bookNoPdf],
    pageAnnotations: [],
    links: [],
    assets: [],
    includePdfs: true,
    readPdfWithStatus: async (b) =>
      b.contentHash === hashWithPdf
        ? { buffer: bytes.slice(0), reason: 'ok' }
        : { buffer: null, reason: 'missing' },
  });

  const parsed = await parseBackupZipArchive(await blob.arrayBuffer());
  const plan = buildRestoreExecutionPlan({
    backup: parsed,
    existingBooks: [],
    existingCollections: [],
    existingAnnotations: [],
    existingLinks: [],
    existingAssetIds: new Set(),
    existingPdfHashes: new Set(),
    strategy: 'keep-existing',
    restoreSettings: false,
  });

  // Livro novo sem PDF e que era 'fs-handle' não deve permanecer como 'fs-handle'
  const plannedNoPdf = plan.booksToWrite.find((b) => b.contentHash === hashFsWithoutPdf);
  assert.equal(plannedNoPdf?.storageMode, 'idb');

  // Reconciliação atualiza para o modo real retornado (fallback 'idb')
  const reconciled = reconcileRestoredBookStorageModes(
    plan.booksToWrite,
    new Map<string, PdfStorageMode>([[hashWithPdf, 'idb']]),
  );
  assert.equal(
    reconciled.find((b) => b.contentHash === hashWithPdf)?.storageMode,
    'idb',
  );
});

test('executeRestorePlanWithRollback aborts on invalid buffer and rolls back on commit failure', async () => {
  const validBytes = new TextEncoder().encode('%PDF-1.4 original valid').buffer;
  const goodNewBytes = new TextEncoder().encode('%PDF-1.4 brand new valid').buffer;
  const badBytes = new TextEncoder().encode('%PDF-1.4 CORRUPTED').buffer;

  const existingHash = await computeFileSha256(validBytes);
  const newHash = await computeFileSha256(goodNewBytes);

  // 1. Defesa em profundidade: aborta antes de escrever se um buffer não bate com o hash
  let wroteAnything = false;
  await assert.rejects(
    () =>
      executeRestorePlanWithRollback(
        {
          booksToWrite: [makeBook(existingHash, 'Existente')],
          collectionsToWrite: [],
          annotationsToWrite: [],
          linksToWrite: [],
          assetsToWrite: [],
          pdfsToWrite: [{ contentHash: existingHash, buffer: badBytes }],
          settingsToWrite: null,
          summary: {
            addedBooks: 0,
            updatedBooks: 1,
            updatedCollections: 0,
            addedAnnotations: 0,
            updatedAnnotations: 0,
            addedLinks: 0,
            updatedLinks: 0,
            skippedConflictLinks: 0,
            addedAssets: 0,
            updatedAssets: 0,
            restoredPdfs: 1,
          },
        },
        {
          snapshotPdf: async (contentHash) => ({
            contentHash,
            hadOpfs: false,
            hadIdb: false,
          }),
          writePdf: async () => {
            wroteAnything = true;
            return 'opfs';
          },
          rollbackPdf: async () => {},
          commitMetadata: async () => {
            wroteAnything = true;
          },
        },
      ),
    /Restauração cancelada/,
  );
  assert.equal(wroteAnything, false);

  // 2. Rollback quando commitMetadata falha: reverte PDF existente e remove PDF novo
  const fakeOpfs = new Map<string, ArrayBuffer>([[existingHash, validBytes.slice(0)]]);
  const tempBackups = new Map<string, ArrayBuffer>();
  const rolledBack: PdfRollbackSnapshot[] = [];
  let committedBooks: BookRecord[] | null = null;

  await assert.rejects(
    () =>
      executeRestorePlanWithRollback(
        {
          booksToWrite: [makeBook(existingHash, 'Existente'), makeBook(newHash, 'Novo')],
          collectionsToWrite: [],
          annotationsToWrite: [],
          linksToWrite: [],
          assetsToWrite: [],
          pdfsToWrite: [
            { contentHash: existingHash, buffer: validBytes.slice(0) },
            { contentHash: newHash, buffer: goodNewBytes.slice(0) },
          ],
          settingsToWrite: null,
          summary: {
            addedBooks: 1,
            updatedBooks: 1,
            updatedCollections: 0,
            addedAnnotations: 0,
            updatedAnnotations: 0,
            addedLinks: 0,
            updatedLinks: 0,
            skippedConflictLinks: 0,
            addedAssets: 0,
            updatedAssets: 0,
            restoredPdfs: 2,
          },
        },
        {
          snapshotPdf: async (contentHash) => {
            const existing = fakeOpfs.get(contentHash);
            if (existing) {
              const tempName = `__rb_${contentHash}`;
              tempBackups.set(tempName, existing.slice(0));
              return { contentHash, hadOpfs: true, hadIdb: false, backupOpfsName: tempName };
            }
            return { contentHash, hadOpfs: false, hadIdb: false };
          },
          writePdf: async (contentHash, buffer) => {
            fakeOpfs.set(contentHash, buffer);
            return contentHash === newHash ? 'idb' : 'opfs';
          },
          rollbackPdf: async (snapshot) => {
            rolledBack.push(snapshot);
            if (snapshot.hadOpfs && snapshot.backupOpfsName) {
              const saved = tempBackups.get(snapshot.backupOpfsName);
              if (saved) fakeOpfs.set(snapshot.contentHash, saved);
              tempBackups.delete(snapshot.backupOpfsName);
            } else {
              fakeOpfs.delete(snapshot.contentHash);
            }
          },
          commitMetadata: async (reconciledBooks) => {
            committedBooks = reconciledBooks;
            throw new Error('QuotaExceededError');
          },
        },
      ),
    /QuotaExceededError/,
  );

  // commitMetadata recebeu storageMode real reconciliado antes da falha
  assert.equal(
    (committedBooks as BookRecord[] | null)?.find((b) => b.contentHash === newHash)?.storageMode,
    'idb',
  );
  // Rollback executado em ordem inversa e estado final preservado
  assert.deepEqual(
    rolledBack.map((s) => s.contentHash),
    [newHash, existingHash],
  );
  assert.equal(fakeOpfs.has(existingHash), true);
  assert.equal(fakeOpfs.has(newHash), false);
});

test('P1: per-book keep override prevents silent overwrite of collections, assets, and cross-book links', async () => {
  const bA = makeBook('book-a', 'Livro A Backup');
  const bB = makeBook('book-b', 'Livro B Backup');
  const colConflict: CollectionRecord = {
    id: 'col-1',
    name: 'Organizador Backup',
    createdAt: 1,
  };
  const assetConflict: AssetRecord = {
    id: 'asset-1',
    mimeType: 'image/png',
    blob: new Blob([new Uint8Array([9, 8, 7])], { type: 'image/png' }),
    width: 10,
    height: 10,
    createdAt: 1,
  };
  const crossLink: LinkRecord = {
    id: 'lnk-ab',
    from: { bookHash: 'book-a', pageNumber: 1, itemType: 'block', itemId: '1' },
    to: { bookHash: 'book-b', pageNumber: 2, itemType: 'block', itemId: '2' },
    createdAt: 1,
    updatedAt: 50,
  };

  const { blob } = await buildBackupZipBlob({
    settings: createDefaultAppSettings(),
    collections: [colConflict],
    books: [bA, bB],
    pageAnnotations: [],
    links: [crossLink],
    assets: [assetConflict],
    includePdfs: false,
  });
  const parsed = await parseBackupZipArchive(await blob.arrayBuffer());

  // Substitui apenas book-a, mantém book-b local
  const mixedPlan = buildRestoreExecutionPlan({
    backup: parsed,
    existingBooks: [makeBook('book-a', 'Livro A Local'), makeBook('book-b', 'Livro B Local')],
    existingCollections: [{ id: 'col-1', name: 'Organizador Local', createdAt: 1 }],
    existingAnnotations: [],
    existingLinks: [crossLink],
    existingAssetIds: new Set(['asset-1']),
    existingPdfHashes: new Set(['book-a', 'book-b']),
    strategy: 'replace-existing',
    perBookStrategy: { 'book-b': 'keep-existing' },
    restoreSettings: false,
  });

  // Organizador, asset e ligação entre livros conflitantes NÃO devem ser sobrescritos silenciosamente
  assert.equal(mixedPlan.collectionsToWrite.length, 0);
  assert.equal(mixedPlan.assetsToWrite.length, 0);
  assert.equal(mixedPlan.linksToWrite.length, 0);
  assert.equal(mixedPlan.summary.skippedConflictLinks, 1);

  // Quando explicitamente autorizado, organizador/asset e ligação são substituídos
  const explicitPlan = buildRestoreExecutionPlan({
    backup: parsed,
    existingBooks: [makeBook('book-a', 'Livro A Local'), makeBook('book-b', 'Livro B Local')],
    existingCollections: [{ id: 'col-1', name: 'Organizador Local', createdAt: 1 }],
    existingAnnotations: [],
    existingLinks: [crossLink],
    existingAssetIds: new Set(['asset-1']),
    existingPdfHashes: new Set(['book-a', 'book-b']),
    strategy: 'replace-existing',
    perBookStrategy: { 'book-b': 'keep-existing' },
    replaceCollections: true,
    replaceAssets: true,
    replaceCrossBookLinks: true,
    restoreSettings: false,
  });

  assert.equal(explicitPlan.collectionsToWrite.length, 1);
  assert.equal(explicitPlan.assetsToWrite.length, 1);
  assert.equal(explicitPlan.linksToWrite.length, 1);
  assert.equal(explicitPlan.summary.updatedCollections, 1);
  assert.equal(explicitPlan.summary.updatedAssets, 1);
  assert.equal(explicitPlan.summary.skippedConflictLinks, 0);
});

test('P1: mergeRestoredAppSettings preserves local backup history and merges defaults', () => {
  const local = {
    ...createDefaultAppSettings(),
    lastBackupAt: 1_700_000_500_000,
    lastPartialBackupAt: 1_700_000_600_000,
    lastBackupSaveMethod: 'picker' as const,
    backupReminderDismissedAt: 1_700_000_700_000,
  };
  const oldBackupSettings = {
    ...createDefaultAppSettings(),
    accentColor: '#3b82f6',
    toolbarItems: ['search', 'fullscreen'] as ReturnType<typeof createDefaultAppSettings>['toolbarItems'],
    lastBackupAt: 1_600_000_000_000,
    lastPartialBackupAt: null,
    backupReminderDismissedAt: null,
  };

  const merged = mergeRestoredAppSettings(oldBackupSettings, local);
  assert.equal(merged.accentColor, '#3b82f6');
  assert.equal(merged.lastBackupAt, local.lastBackupAt);
  assert.equal(merged.lastPartialBackupAt, local.lastPartialBackupAt);
  assert.equal(merged.lastBackupSaveMethod, 'picker');
  assert.equal(merged.backupReminderDismissedAt, local.backupReminderDismissedAt);
  assert.ok(merged.toolbarItems.includes('annotate'));
});

test('P1: classifyBackupCompletion & evaluateBackupReminder separate full vs partial/canceled backups', () => {
  // Cancelado no diálogo de salvar
  const canceled = classifyBackupCompletion({
    includePdfs: true,
    skippedPdfsCount: 0,
    saveConfirmed: false,
  });
  assert.equal(canceled.isComplete, false);
  assert.equal(canceled.shouldUpdateLastBackupAt, false);
  assert.equal(canceled.shouldUpdateLastPartialBackupAt, false);
  assert.equal(canceled.shouldClearReminderDismissal, false);

  // Sem PDFs (somente metadados)
  const metadataOnly = classifyBackupCompletion({
    includePdfs: false,
    skippedPdfsCount: 0,
    saveConfirmed: true,
  });
  assert.equal(metadataOnly.isComplete, false);
  assert.equal(metadataOnly.shouldUpdateLastBackupAt, false);
  assert.equal(metadataOnly.shouldUpdateLastPartialBackupAt, true);
  assert.equal(metadataOnly.shouldClearReminderDismissal, false);

  // Com PDFs omitidos
  const partialWithSkips = classifyBackupCompletion({
    includePdfs: true,
    skippedPdfsCount: 2,
    saveConfirmed: true,
  });
  assert.equal(partialWithSkips.isComplete, false);
  assert.equal(partialWithSkips.shouldUpdateLastBackupAt, false);
  assert.equal(partialWithSkips.shouldUpdateLastPartialBackupAt, true);

  // Completo e confirmado
  const full = classifyBackupCompletion({
    includePdfs: true,
    skippedPdfsCount: 0,
    saveConfirmed: true,
  });
  assert.equal(full.isComplete, true);
  assert.equal(full.shouldUpdateLastBackupAt, true);
  assert.equal(full.shouldClearReminderDismissal, true);

  // Lembrete permanece ativo quando só existe backup parcial
  const reminder = evaluateBackupReminder({
    booksCount: 2,
    annotatedPagesCount: 3,
    linksCount: 1,
    lastBackupAt: null,
    lastPartialBackupAt: Date.now() - 1000,
  });
  assert.equal(reminder.shouldRemind, true);
  assert.match(reminder.reason, /parcial ou sem PDFs/i);
});

test('P3: unreadable/empty asset blobs are skipped into skippedAssets and mark backup partial', async () => {
  const brokenBlob = {
    size: 12,
    type: 'image/png',
    arrayBuffer: async () => {
      throw new Error('Falha de leitura do blob');
    },
  } as unknown as Blob;
  const emptyBlob = new Blob([], { type: 'image/png' });
  const goodBlob = new Blob([new Uint8Array([137, 80, 78, 71])], {
    type: 'image/png',
  });

  const { blob, manifest, skippedAssets } = await buildBackupZipBlob({
    settings: createDefaultAppSettings(),
    collections: [],
    books: [],
    pageAnnotations: [],
    links: [],
    assets: [
      { id: 'asset-broken', mimeType: 'image/png', width: 10, height: 10, blob: brokenBlob, createdAt: 1 },
      { id: 'asset-empty', mimeType: 'image/png', width: 10, height: 10, blob: emptyBlob, createdAt: 2 },
      { id: 'asset-good', mimeType: 'image/png', width: 10, height: 10, blob: goodBlob, createdAt: 3 },
    ],
    includePdfs: false,
  });

  assert.equal(skippedAssets.length, 2);
  assert.equal(manifest.skippedAssets?.length, 2);
  assert.equal(manifest.counts.assets, 1);

  const parsed = await parseBackupZipArchive(await blob.arrayBuffer());
  assert.equal(parsed.assets.length, 1);
  assert.equal(parsed.assets[0].id, 'asset-good');
  assert.equal(parsed.validation.skippedAssetsInManifest.length, 2);
  assert.equal(parsed.validation.hasIssues, true);

  const completion = classifyBackupCompletion({
    includePdfs: true,
    skippedPdfsCount: 0,
    skippedAssetsCount: skippedAssets.length,
    saveConfirmed: true,
  });
  assert.equal(completion.isComplete, false);
  assert.equal(completion.shouldUpdateLastPartialBackupAt, true);
});

test('P3: buildBackupZipBlob honors AbortSignal before and during export', async () => {
  const alreadyAborted = new AbortController();
  alreadyAborted.abort();
  await assert.rejects(
    () =>
      buildBackupZipBlob({
        settings: createDefaultAppSettings(),
        collections: [],
        books: [],
        pageAnnotations: [],
        links: [],
        assets: [],
        includePdfs: false,
        signal: alreadyAborted.signal,
      }),
    (err: unknown) => err instanceof DOMException && err.name === 'AbortError',
  );

  const midAbort = new AbortController();
  await assert.rejects(
    () =>
      buildBackupZipBlob({
        settings: createDefaultAppSettings(),
        collections: [],
        books: [makeBook('hash-abort-1', 'Livro 1')],
        pageAnnotations: [],
        links: [],
        assets: [],
        includePdfs: true,
        signal: midAbort.signal,
        readPdfWithStatus: async () => {
          midAbort.abort();
          return { buffer: null, reason: 'missing' };
        },
      }),
    (err: unknown) => err instanceof DOMException && err.name === 'AbortError',
  );
});

test('P3: integrityChecksums detect tampered JSON (warning) and tampered asset (excluded into corruptAssets)', async () => {
  const goodBlob = new Blob([new Uint8Array([1, 2, 3, 4, 5])], {
    type: 'image/png',
  });
  const { blob } = await buildBackupZipBlob({
    settings: createDefaultAppSettings(),
    collections: [{ id: 'col-1', name: 'Teologia', createdAt: 1 }],
    books: [],
    pageAnnotations: [],
    links: [],
    assets: [
      { id: 'img-1', mimeType: 'image/png', width: 20, height: 20, blob: goodBlob, createdAt: 1 },
    ],
    includePdfs: false,
  });

  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  const manifest = JSON.parse(await zip.file('manifest.json')!.async('string')) as {
    integrityChecksums?: Record<string, string>;
  };
  assert.ok(manifest.integrityChecksums?.['data/collections.json']);
  assert.ok(manifest.integrityChecksums?.['assets/img-1.png']);

  // Adultera um JSON e os bytes de uma imagem
  zip.file(
    'data/collections.json',
    JSON.stringify([{ id: 'col-1', name: 'Alterado', createdAt: 1 }]),
  );
  zip.file('assets/img-1.png', new Uint8Array([9, 9, 9, 9, 9]));
  const tamperedBuf = await zip.generateAsync({ type: 'arraybuffer' });

  const parsed = await parseBackupZipArchive(tamperedBuf);
  assert.equal(parsed.assets.length, 0);
  assert.equal(parsed.validation.corruptAssets.length, 1);
  assert.equal(parsed.validation.corruptAssets[0].id, 'img-1');
  assert.ok(
    parsed.validation.warnings.some((w) => w.includes('data/collections.json')),
  );
  assert.equal(parsed.validation.hasIssues, true);
});

test('P3: parseBackupZipArchive deduplicates annotations/links and warns on orphan or missing asset references', async () => {
  const zip = new JSZip();
  const book = makeBook('book-a', 'Livro A');
  zip.file(
    'manifest.json',
    JSON.stringify({
      format: BACKUP_FORMAT_VERSION,
      createdAt: Date.now(),
      includesPdfs: false,
      counts: {
        books: 1,
        collections: 0,
        pageAnnotations: 3,
        links: 3,
        assets: 0,
        pdfs: 0,
      },
    }),
  );
  zip.file('data/books.json', JSON.stringify([book]));
  zip.file('data/collections.json', '[]');
  zip.file('data/assets.json', '[]');
  zip.file(
    'data/pageAnnotations.json',
    JSON.stringify([
      {
        contentHash: 'book-a',
        pageNumber: 1,
        strokes: [],
        blocks: [
          {
            id: 'blk-img',
            kind: 'image',
            zone: 'right',
            x: 0.1,
            y: 0.1,
            width: 0.3,
            height: 0.2,
            assetId: 'missing-asset',
            createdAt: 1,
            updatedAt: 1,
          },
        ],
        pdfAnchors: [],
        updatedAt: 1,
      },
      {
        contentHash: 'book-a',
        pageNumber: 1,
        strokes: [],
        blocks: [
          {
            id: 'blk-img',
            kind: 'image',
            zone: 'right',
            x: 0.1,
            y: 0.1,
            width: 0.3,
            height: 0.2,
            assetId: 'missing-asset',
            createdAt: 1,
            updatedAt: 2,
          },
        ],
        pdfAnchors: [],
        updatedAt: 2,
      },
      {
        contentHash: 'orphan-book',
        pageNumber: 2,
        strokes: [],
        blocks: [],
        pdfAnchors: [],
        updatedAt: 1,
      },
    ]),
  );
  zip.file(
    'data/links.json',
    JSON.stringify([
      {
        id: 'dup-link',
        from: { bookHash: 'book-a', pageNumber: 1, itemType: 'block', itemId: 'b1' },
        to: { bookHash: 'book-a', pageNumber: 2, itemType: 'block', itemId: 'b2' },
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 'dup-link',
        from: { bookHash: 'book-a', pageNumber: 1, itemType: 'block', itemId: 'b1' },
        to: { bookHash: 'book-a', pageNumber: 2, itemType: 'block', itemId: 'b2' },
        createdAt: 1,
        updatedAt: 2,
      },
      {
        id: 'orphan-link',
        from: { bookHash: 'book-a', pageNumber: 1, itemType: 'block', itemId: 'b1' },
        to: { bookHash: 'missing-book', pageNumber: 1, itemType: 'block', itemId: 'b9' },
        createdAt: 1,
        updatedAt: 1,
      },
    ]),
  );

  const parsed = await parseBackupZipArchive(await zip.generateAsync({ type: 'arraybuffer' }));
  assert.equal(parsed.pageAnnotations.length, 2);
  assert.equal(parsed.links.length, 2);
  assert.equal(
    parsed.pageAnnotations.find((a) => a.contentHash === 'book-a')?.updatedAt,
    2,
  );
  assert.equal(
    parsed.links.find((l) => l.id === 'dup-link')?.updatedAt,
    2,
  );
  assert.ok(parsed.validation.warnings.some((w) => /duplicad/i.test(w)));
  assert.ok(
    parsed.validation.warnings.some((w) =>
      /página\(s\) anotada\(s\) referenciam livro\(s\) ausente/i.test(w),
    ),
  );
  assert.ok(
    parsed.validation.warnings.some((w) =>
      /ligação\(ões\) referenciam livro\(s\) ausente/i.test(w),
    ),
  );
  assert.ok(
    parsed.validation.warnings.some((w) =>
      /referenciam imagem\/recorte não disponível/i.test(w),
    ),
  );
});

test('P2: inspectBackupAgainstExisting tracks PDF coverage for new books and recoverable local PDFs', async () => {
  const pdfBuf1 = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 52, 10, 49]).buffer;
  const pdfBuf2 = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 52, 10, 50]).buffer;
  const hashNewWithPdf = await computeFileSha256(pdfBuf1);
  const hashExistingMissingLocalPdf = await computeFileSha256(pdfBuf2);
  const hashNewWithoutPdf = 'new-no-pdf-hash';

  const { blob } = await buildBackupZipBlob({
    settings: createDefaultAppSettings(),
    collections: [],
    books: [
      makeBook(hashNewWithPdf, 'Novo com PDF'),
      makeBook(hashNewWithoutPdf, 'Novo sem PDF'),
      makeBook(hashExistingMissingLocalPdf, 'Existente sem PDF local'),
    ],
    pageAnnotations: [],
    links: [],
    assets: [],
    includePdfs: true,
    readPdfWithStatus: async (b) => {
      if (b.contentHash === hashNewWithPdf) return { buffer: pdfBuf1, reason: 'ok' };
      if (b.contentHash === hashExistingMissingLocalPdf) return { buffer: pdfBuf2, reason: 'ok' };
      return { buffer: null, reason: 'missing' };
    },
  });

  const parsed = await parseBackupZipArchive(await blob.arrayBuffer());
  const report = inspectBackupAgainstExisting({
    backup: parsed,
    existingBooks: [makeBook(hashExistingMissingLocalPdf, 'Existente Local')],
    existingCollections: [],
    existingAnnotations: [],
    existingLinks: [],
    existingAssetIds: new Set(),
    existingPdfHashes: new Set(),
  });

  assert.equal(report.newBooksWithPdfCount, 1);
  assert.equal(report.newBooksWithoutPdfCount, 1);
  assert.equal(report.missingLocalPdfsRecoverableCount, 1);
  assert.equal(report.booksConflict[0].hasPdfInBackup, true);
});

test('P2: computeBackupExportPreview toggles PDF bytes and flags large backups', () => {
  const small = computeBackupExportPreview({
    booksCount: 2,
    collectionsCount: 1,
    annotatedPagesCount: 5,
    linksCount: 2,
    assetsCount: 1,
    pdfsReadyCount: 2,
    pdfsNeedingPermissionCount: 0,
    pdfsMissingCount: 0,
    pdfBytesTotal: 10 * 1024 * 1024,
    assetBytesTotal: 512 * 1024,
    metadataBytesEstimate: 20 * 1024,
    includePdfs: false,
  });
  assert.equal(small.estimatedZipBytes, 512 * 1024 + 20 * 1024);
  assert.equal(small.isLargeBackup, false);

  const large = computeBackupExportPreview({
    booksCount: 10,
    collectionsCount: 2,
    annotatedPagesCount: 40,
    linksCount: 12,
    assetsCount: 3,
    pdfsReadyCount: 10,
    pdfsNeedingPermissionCount: 0,
    pdfsMissingCount: 0,
    pdfBytesTotal: LARGE_BACKUP_WARNING_BYTES,
    assetBytesTotal: 1024,
    metadataBytesEstimate: 1024,
    includePdfs: true,
  });
  assert.equal(large.isLargeBackup, true);
  assert.equal(large.estimatedZipBytes, LARGE_BACKUP_WARNING_BYTES + 2048);
});

test('parseBackupZipArchive detects orphan annotations and links even when data/books.json is empty', async () => {
  const zip = new JSZip();
  zip.file(
    'manifest.json',
    JSON.stringify({
      format: BACKUP_FORMAT_VERSION,
      createdAt: Date.now(),
      includesPdfs: false,
      counts: {
        books: 0,
        collections: 0,
        pageAnnotations: 1,
        links: 1,
        assets: 0,
        pdfs: 0,
      },
    }),
  );
  zip.file('data/books.json', '[]');
  zip.file('data/collections.json', '[]');
  zip.file('data/assets.json', '[]');
  zip.file(
    'data/pageAnnotations.json',
    JSON.stringify([
      {
        contentHash: 'ghost-book',
        pageNumber: 1,
        strokes: [],
        blocks: [],
        pdfAnchors: [],
        updatedAt: 1,
      },
    ]),
  );
  zip.file(
    'data/links.json',
    JSON.stringify([
      {
        id: 'ghost-link',
        from: { bookHash: 'ghost-book', pageNumber: 1, itemType: 'block', itemId: 'a' },
        to: { bookHash: 'ghost-book', pageNumber: 2, itemType: 'block', itemId: 'b' },
        createdAt: 1,
        updatedAt: 1,
      },
    ]),
  );

  const parsed = await parseBackupZipArchive(await zip.generateAsync({ type: 'arraybuffer' }));
  assert.equal(parsed.validation.hasIssues, true);
  assert.ok(
    parsed.validation.warnings.some((w) =>
      /página\(s\) anotada\(s\) referenciam livro\(s\) ausente/i.test(w),
    ),
  );
  assert.ok(
    parsed.validation.warnings.some((w) =>
      /ligação\(ões\) referenciam livro\(s\) ausente/i.test(w),
    ),
  );
});

test('executeRestorePlanWithRollback surfaces warning when rollbackPdf fails', async () => {
  const bytes = new TextEncoder().encode('%PDF-1.4 rollback fail test').buffer;
  const hash = await computeFileSha256(bytes);

  await assert.rejects(
    () =>
      executeRestorePlanWithRollback(
        {
          booksToWrite: [makeBook(hash, 'Livro')],
          collectionsToWrite: [],
          annotationsToWrite: [],
          linksToWrite: [],
          assetsToWrite: [],
          pdfsToWrite: [{ contentHash: hash, buffer: bytes }],
          settingsToWrite: null,
          summary: {
            addedBooks: 1,
            updatedBooks: 0,
            updatedCollections: 0,
            addedAnnotations: 0,
            updatedAnnotations: 0,
            addedLinks: 0,
            updatedLinks: 0,
            skippedConflictLinks: 0,
            addedAssets: 0,
            updatedAssets: 0,
            restoredPdfs: 1,
          },
        },
        {
          snapshotPdf: async (contentHash) => ({
            contentHash,
            hadOpfs: true,
            hadIdb: false,
            backupOpfsName: `__rb_${contentHash}`,
          }),
          writePdf: async () => 'opfs',
          rollbackPdf: async () => {
            throw new Error('Disk full on rollback');
          },
          commitMetadata: async () => {
            throw new Error('QuotaExceededError');
          },
        },
      ),
    (err: unknown) =>
      err instanceof Error &&
      /QuotaExceededError/.test(err.message) &&
      /1 arquivo\(s\) PDF não puderam ser revertidos automaticamente/.test(err.message),
  );
});

test('TDD #2a: streaming export delivers chunks and aborts mid-compression', async () => {
  const settings = createDefaultAppSettings();
  const pdf1 = new Uint8Array(64 * 1024).fill(65).buffer;
  const pdf2 = new Uint8Array(64 * 1024).fill(66).buffer;
  const h1 = await computeFileSha256(pdf1);
  const h2 = await computeFileSha256(pdf2);
  const ac = new AbortController();
  let chunksSeen = 0;

  await assert.rejects(
    () =>
      buildBackupZipBlob({
        settings,
        collections: [],
        books: [makeBook(h1, 'Livro 1'), makeBook(h2, 'Livro 2')],
        pageAnnotations: [],
        links: [],
        assets: [],
        includePdfs: true,
        signal: ac.signal,
        readPdfWithStatus: async (b) => ({
          buffer: b.contentHash === h1 ? pdf1.slice(0) : pdf2.slice(0),
          reason: 'ok',
        }),
        // Streaming callback: abort right after the first compressed chunk arrives
        onChunk: async () => {
          chunksSeen++;
          ac.abort();
        },
      } as Parameters<typeof buildBackupZipBlob>[0]),
    (err: unknown) => err instanceof DOMException && err.name === 'AbortError',
  );

  assert.equal(chunksSeen, 1);
});

test('TDD #2b & #3: restore snapshots hold no PDF buffers in RAM and stale sources are cleaned only after commit succeeds', async () => {
  const b1 = new TextEncoder().encode('%PDF-1.4 replace book one').buffer;
  const b2 = new TextEncoder().encode('%PDF-1.4 keep recovery book two').buffer;
  const h1 = await computeFileSha256(b1);
  const h2 = await computeFileSha256(b2);

  const plan = {
    booksToWrite: [makeBook(h1, 'Livro 1')],
    collectionsToWrite: [],
    annotationsToWrite: [],
    linksToWrite: [],
    assetsToWrite: [],
    pdfsToWrite: [
      { contentHash: h1, buffer: b1.slice(0) },
      { contentHash: h2, buffer: b2.slice(0) },
    ],
    replacedPdfHashes: [h1],
    settingsToWrite: null,
    summary: {
      addedBooks: 0,
      updatedBooks: 1,
      updatedCollections: 0,
      addedAnnotations: 0,
      updatedAnnotations: 0,
      addedLinks: 0,
      updatedLinks: 0,
      skippedConflictLinks: 0,
      addedAssets: 0,
      updatedAssets: 0,
      restoredPdfs: 2,
    },
  };

  // Case A: commit fails -> cleanupStalePdfSources MUST NOT run
  const cleanedOnFail: Array<{ hash: string; mode: PdfStorageMode; removeFileHandle: boolean }> = [];
  const snapshotsSeen: Array<Record<string, unknown>> = [];
  await assert.rejects(
    () =>
      executeRestorePlanWithRollback(plan, {
        snapshotPdf: async (contentHash) => {
          const snap = { contentHash, hadOpfs: true, hadIdb: false } as PdfRollbackSnapshot;
          snapshotsSeen.push(snap as unknown as Record<string, unknown>);
          return snap;
        },
        writePdf: async () => 'opfs',
        rollbackPdf: async () => {},
        cleanupSnapshot: async () => {},
        cleanupStalePdfSources: async (hash: string, mode: PdfStorageMode, opts?: { removeFileHandle?: boolean }) => {
          cleanedOnFail.push({ hash, mode, removeFileHandle: Boolean(opts?.removeFileHandle) });
        },
        commitMetadata: async () => {
          throw new Error('Commit failed');
        },
      } as Parameters<typeof executeRestorePlanWithRollback>[1]),
    /Commit failed/,
  );
  assert.equal(cleanedOnFail.length, 0);
  for (const snap of snapshotsSeen) {
    assert.equal('prevOpfsBuffer' in snap, false);
    assert.equal('prevIdbBlob' in snap, false);
  }

  // Case B: commit succeeds -> cleanupSnapshot and cleanupStalePdfSources run after commit
  const order: string[] = [];
  const cleanedOnSuccess: Array<{ hash: string; mode: PdfStorageMode; removeFileHandle: boolean }> = [];
  await executeRestorePlanWithRollback(plan, {
    snapshotPdf: async (contentHash) => ({
      contentHash,
      hadOpfs: true,
      hadIdb: false,
    }) as PdfRollbackSnapshot,
    writePdf: async (hash) => (hash === h1 ? 'opfs' : 'idb'),
    rollbackPdf: async () => {},
    cleanupSnapshot: async (snap: PdfRollbackSnapshot) => {
      order.push(`cleanupSnap:${snap.contentHash}`);
    },
    cleanupStalePdfSources: async (hash: string, mode: PdfStorageMode, opts?: { removeFileHandle?: boolean }) => {
      order.push(`cleanupStale:${hash}`);
      cleanedOnSuccess.push({ hash, mode, removeFileHandle: Boolean(opts?.removeFileHandle) });
    },
    commitMetadata: async () => {
      order.push('commit');
    },
  } as Parameters<typeof executeRestorePlanWithRollback>[1]);

  assert.equal(order[0], 'commit');
  assert.deepEqual(cleanedOnSuccess, [
    { hash: h1, mode: 'opfs', removeFileHandle: true },
    { hash: h2, mode: 'idb', removeFileHandle: false },
  ]);
});

test('TDD #4: assertValidManifest rejects malformed skippedAssets and integrityChecksums', async () => {
  const makeZip = async (manifestOverride: Record<string, unknown>) => {
    const zip = new JSZip();
    zip.file(
      'manifest.json',
      JSON.stringify({
        format: BACKUP_FORMAT_VERSION,
        createdAt: Date.now(),
        includesPdfs: false,
        counts: {
          books: 0,
          collections: 0,
          pageAnnotations: 0,
          links: 0,
          assets: 0,
          pdfs: 0,
        },
        ...manifestOverride,
      }),
    );
    zip.file('data/books.json', '[]');
    zip.file('data/collections.json', '[]');
    zip.file('data/pageAnnotations.json', '[]');
    zip.file('data/links.json', '[]');
    zip.file('data/assets.json', '[]');
    return zip.generateAsync({ type: 'arraybuffer' });
  };

  await assert.rejects(
    () => parseBackupZipArchive(makeZip({ skippedAssets: 'not-an-array' }) as unknown as ArrayBuffer),
  );
  await assert.rejects(
    async () => parseBackupZipArchive(await makeZip({ skippedAssets: 'not-an-array' })),
    /skippedAssets/i,
  );
  await assert.rejects(
    async () => parseBackupZipArchive(await makeZip({ skippedAssets: [{ id: 123 }] })),
    /skippedAssets/i,
  );
  await assert.rejects(
    async () => parseBackupZipArchive(await makeZip({ integrityChecksums: ['bad'] })),
    /integrityChecksums/i,
  );
  await assert.rejects(
    async () =>
      parseBackupZipArchive(
        await makeZip({ integrityChecksums: { 'data/books.json': 'not-a-sha256' } }),
      ),
    /integrityChecksums/i,
  );
});

test('TDD #5: 0-byte asset inside zip without checksum is discarded into corruptAssets', async () => {
  const zip = new JSZip();
  zip.file(
    'manifest.json',
    JSON.stringify({
      format: BACKUP_FORMAT_VERSION,
      createdAt: Date.now(),
      includesPdfs: false,
      counts: {
        books: 0,
        collections: 0,
        pageAnnotations: 0,
        links: 0,
        assets: 1,
        pdfs: 0,
      },
    }),
  );
  zip.file('data/books.json', '[]');
  zip.file('data/collections.json', '[]');
  zip.file('data/pageAnnotations.json', '[]');
  zip.file('data/links.json', '[]');
  zip.file(
    'data/assets.json',
    JSON.stringify([
      {
        id: 'empty-img',
        mimeType: 'image/png',
        width: 10,
        height: 10,
        createdAt: 1,
        entryPath: 'assets/empty-img.png',
      },
    ]),
  );
  zip.file('assets/empty-img.png', new Uint8Array(0));

  const parsed = await parseBackupZipArchive(await zip.generateAsync({ type: 'arraybuffer' }));
  assert.equal(parsed.assets.length, 0);
  assert.equal(parsed.validation.corruptAssets.length, 1);
  assert.equal(parsed.validation.corruptAssets[0].id, 'empty-img');
  assert.equal(parsed.validation.hasIssues, true);
});

test('TDD #6: duplicate records keep the newest entry by timestamp', async () => {
  const zip = new JSZip();
  const olderBook = { ...makeBook('book-dup', 'Título Antigo'), addedAt: 10, lastReadAt: 20 };
  const newerBook = { ...makeBook('book-dup', 'Título Novo'), addedAt: 10, lastReadAt: 99 };

  zip.file(
    'manifest.json',
    JSON.stringify({
      format: BACKUP_FORMAT_VERSION,
      createdAt: Date.now(),
      includesPdfs: false,
      counts: {
        books: 1,
        collections: 1,
        pageAnnotations: 1,
        links: 1,
        assets: 1,
        pdfs: 0,
      },
    }),
  );
  zip.file('data/books.json', JSON.stringify([olderBook, newerBook]));
  zip.file(
    'data/collections.json',
    JSON.stringify([
      { id: 'col-dup', name: 'Antigo', createdAt: 10 },
      { id: 'col-dup', name: 'Novo', createdAt: 50 },
    ]),
  );
  zip.file(
    'data/pageAnnotations.json',
    JSON.stringify([
      { contentHash: 'book-dup', pageNumber: 1, strokes: [], blocks: [], pdfAnchors: [], updatedAt: 10 },
      { contentHash: 'book-dup', pageNumber: 1, strokes: [], blocks: [], pdfAnchors: [], updatedAt: 80 },
    ]),
  );
  zip.file(
    'data/links.json',
    JSON.stringify([
      {
        id: 'lnk-dup',
        from: { bookHash: 'book-dup', pageNumber: 1, itemType: 'block', itemId: 'a' },
        to: { bookHash: 'book-dup', pageNumber: 2, itemType: 'block', itemId: 'b' },
        createdAt: 1,
        updatedAt: 5,
      },
      {
        id: 'lnk-dup',
        from: { bookHash: 'book-dup', pageNumber: 1, itemType: 'block', itemId: 'a' },
        to: { bookHash: 'book-dup', pageNumber: 2, itemType: 'block', itemId: 'b' },
        createdAt: 1,
        updatedAt: 42,
      },
    ]),
  );
  zip.file(
    'data/assets.json',
    JSON.stringify([
      { id: 'ass-dup', mimeType: 'image/png', width: 10, height: 10, createdAt: 5, entryPath: 'assets/ass-old.png' },
      { id: 'ass-dup', mimeType: 'image/png', width: 20, height: 20, createdAt: 50, entryPath: 'assets/ass-new.png' },
    ]),
  );
  zip.file('assets/ass-old.png', new Uint8Array([1, 2, 3]));
  zip.file('assets/ass-new.png', new Uint8Array([4, 5, 6, 7]));

  const parsed = await parseBackupZipArchive(await zip.generateAsync({ type: 'arraybuffer' }));
  assert.equal(parsed.books.length, 1);
  assert.equal(parsed.books[0].title, 'Título Novo');
  assert.equal(parsed.collections.length, 1);
  assert.equal(parsed.collections[0].name, 'Novo');
  assert.equal(parsed.pageAnnotations.length, 1);
  assert.equal(parsed.pageAnnotations[0].updatedAt, 80);
  assert.equal(parsed.links.length, 1);
  assert.equal(parsed.links[0].updatedAt, 42);
  assert.equal(parsed.assets.length, 1);
  assert.equal(parsed.assets[0].width, 20);
});



