import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { createDefaultAppSettings } from './homeSections';
import {
  computeExportPageGeometry,
  exportAnnotatedPdf,
  parseExportPageRange,
  sanitizeWinAnsiText,
} from './pdfExport';
import type { BookRecord, LinkRecord, PageAnnotationRecord } from '../types/ktava';

async function makeSamplePdfBytes(pagesCount: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pagesCount; i++) {
    const p = doc.addPage([400, 600]);
    p.drawText(`Page ${i + 1}`, { x: 40, y: 540, size: 18 });
  }
  return doc.save();
}

function makeBook(hash: string, pageCount: number): BookRecord {
  return {
    contentHash: hash,
    title: 'Tratado de Estudo',
    fileName: 'tratado.pdf',
    fileSize: 4096,
    pageCount,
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
      leftMarginRatio: 0.25,
      rightMarginRatio: 0.3,
    },
    pageNumberRules: [
      { id: 'r1', pdfStartPage: 1, printedStartNumber: 10, prefix: 'f.' },
    ],
  };
}

test('parseExportPageRange handles all, intervals, reverse ranges, duplicates, and errors', () => {
  assert.deepEqual(parseExportPageRange('', 4), { pages: [1, 2, 3, 4] });
  assert.deepEqual(parseExportPageRange('todas', 3), { pages: [1, 2, 3] });
  assert.deepEqual(parseExportPageRange('3-1, 2, 5-6', 8), {
    pages: [1, 2, 3, 5, 6],
  });
  const errRange = parseExportPageRange('10-12', 5);
  assert.ok(errRange.error);
  assert.equal(errRange.pages.length, 0);

  const errBad = parseExportPageRange('abc', 5);
  assert.ok(errBad.error);
});

test('computeExportPageGeometry differentiates original-overlay vs with-margins and rotation', () => {
  const overlay = computeExportPageGeometry({
    origWidthPt: 400,
    origHeightPt: 600,
    rotation: 0,
    mode: 'original-overlay',
    leftMarginRatio: 0.25,
    rightMarginRatio: 0.3,
  });
  assert.equal(overlay.totalWidthPt, 400);
  assert.equal(overlay.totalHeightPt, 600);
  assert.equal(overlay.leftMarginWidthPt, 0);

  const withMargins = computeExportPageGeometry({
    origWidthPt: 400,
    origHeightPt: 600,
    rotation: 0,
    mode: 'with-margins',
    leftMarginRatio: 0.25,
    rightMarginRatio: 0.3,
  });
  assert.equal(withMargins.leftMarginWidthPt, 100);
  assert.equal(withMargins.rightMarginWidthPt, 120);
  assert.equal(withMargins.totalWidthPt, 620);

  const rotated = computeExportPageGeometry({
    origWidthPt: 400,
    origHeightPt: 600,
    rotation: 90,
    mode: 'with-margins',
    leftMarginRatio: 0.25,
    rightMarginRatio: 0.25,
  });
  assert.equal(rotated.pageWidthPt, 600);
  assert.equal(rotated.pageHeightPt, 400);
  assert.equal(rotated.totalWidthPt, 900);
});

test('exportAnnotatedPdf generates new PDF without mutating source, respects range, margins, and cancellation', async () => {
  const rawBytes = await makeSamplePdfBytes(4);
  const originalCopy = rawBytes.slice();
  const book = makeBook('book-a', 4);
  const otherBook = makeBook('book-b', 10);
  otherBook.title = 'Comentário Clássico';
  const settings = createDefaultAppSettings();

  const annotationsByPage: Record<number, PageAnnotationRecord> = {
    1: {
      contentHash: 'book-a',
      pageNumber: 1,
      strokes: [
        {
          id: 'st-page',
          zone: 'page',
          tool: 'pen',
          color: 'auto',
          baseWidth: 2,
          points: [
            { x: 0.1, y: 0.2, pressure: 0.4 },
            { x: 0.3, y: 0.25, pressure: 0.8 },
            { x: 0.5, y: 0.3, pressure: 0.6 },
          ],
          createdAt: 1,
        },
        {
          id: 'st-margin',
          zone: 'right',
          tool: 'highlighter',
          color: '#facc15',
          baseWidth: 10,
          points: [
            { x: 0.2, y: 0.3, pressure: 0.5 },
            { x: 0.7, y: 0.3, pressure: 0.5 },
          ],
          createdAt: 2,
        },
      ],
      blocks: [
        {
          id: 'blk-1',
          kind: 'text',
          zone: 'right',
          x: 0.1,
          y: 0.2,
          width: 0.8,
          height: 0.15,
          text: 'Nota na margem sobre o trecho.',
          createdAt: 1,
          updatedAt: 1,
        },
        {
          id: 'blk-2',
          kind: 'text',
          zone: 'page',
          x: 0.2,
          y: 0.5,
          width: 0.4,
          height: 0.1,
          text: 'Nota sobre a página',
          createdAt: 2,
          updatedAt: 2,
        },
      ],
      pdfAnchors: [
        {
          id: 'anc-1',
          pageNumber: 1,
          rects: [{ x: 0.1, y: 0.1, width: 0.3, height: 0.05 }],
          excerpt: 'Page 1',
          createdAt: 1,
        },
      ],
      updatedAt: 2,
    },
  };

  const links: LinkRecord[] = [
    {
      id: 'lnk-same-page',
      from: { bookHash: 'book-a', pageNumber: 1, itemType: 'block', itemId: 'blk-2' },
      to: { bookHash: 'book-a', pageNumber: 1, itemType: 'pdf-anchor', itemId: 'anc-1' },
      label: 'Ligação local',
      createdAt: 1,
      updatedAt: 1,
    },
    {
      id: 'lnk-cross-book',
      from: { bookHash: 'book-a', pageNumber: 1, itemType: 'block', itemId: 'blk-1' },
      to: { bookHash: 'book-b', pageNumber: 7, itemType: 'pdf-anchor', itemId: 'anc-b' },
      createdAt: 2,
      updatedAt: 2,
    },
  ];

  // Modo (a) original-overlay em intervalo 1-2
  const overlayRes = await exportAnnotatedPdf({
    originalPdfBytes: Uint8Array.from(rawBytes).buffer,
    book,
    booksByHash: { 'book-a': book, 'book-b': otherBook },
    annotationsByPage,
    links,
    penSettings: settings.penAndMargin,
    appearance: settings.pageAppearance,
    effectiveTheme: 'claro',
    accentColor: settings.accentColor,
    options: { mode: 'original-overlay', pageRangeInput: '1-2', includeLinks: true },
    loadAsset: async () => null,
  });

  assert.deepEqual(overlayRes.exportedPages, [1, 2]);
  const overlayDoc = await PDFDocument.load(overlayRes.pdfBytes);
  assert.equal(overlayDoc.getPageCount(), 2);
  assert.equal(overlayDoc.getPage(0).getSize().width, 400);

  // Modo (b) with-margins em intervalo 1, 3
  const progressEvents: number[] = [];
  const marginsRes = await exportAnnotatedPdf({
    originalPdfBytes: Uint8Array.from(rawBytes).buffer,
    book,
    booksByHash: { 'book-a': book, 'book-b': otherBook },
    annotationsByPage,
    links,
    penSettings: settings.penAndMargin,
    appearance: settings.pageAppearance,
    effectiveTheme: 'escuro',
    accentColor: settings.accentColor,
    options: { mode: 'with-margins', pageRangeInput: '1, 3', includeLinks: true },
    loadAsset: async () => null,
    onProgress: (p) => progressEvents.push(p.current),
  });

  assert.deepEqual(marginsRes.exportedPages, [1, 3]);
  const marginsDoc = await PDFDocument.load(marginsRes.pdfBytes);
  assert.equal(marginsDoc.getPageCount(), 2);
  // 400 + 0.25*400 + 0.30*400 = 620
  assert.equal(Math.round(marginsDoc.getPage(0).getSize().width), 620);
  assert.ok(progressEvents.length >= 3);

  // Original bytes untouched
  assert.deepEqual(rawBytes, originalCopy);

  // Cancelamento via AbortController
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(
    exportAnnotatedPdf({
      originalPdfBytes: Uint8Array.from(rawBytes).buffer,
      book,
      booksByHash: { 'book-a': book },
      annotationsByPage,
      links,
      penSettings: settings.penAndMargin,
      appearance: settings.pageAppearance,
      effectiveTheme: 'claro',
      accentColor: settings.accentColor,
      options: { mode: 'original-overlay', pageRangeInput: '1-4', includeLinks: true },
      loadAsset: async () => null,
      signal: ac.signal,
    }),
    (err: unknown) => err instanceof Error && err.name === 'AbortError',
  );
});

test('sanitizeWinAnsiText replaces non-WinAnsi symbols without throwing', () => {
  assert.equal(sanitizeWinAnsiText('→ Livro · p. 3'), '-> Livro · p. 3');
  assert.equal(sanitizeWinAnsiText('שלום αβγ'), '???? ???');
});
