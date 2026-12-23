import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ADD_IMPORT_PRESETS,
  buildBookAnnotationSummaries,
  computeProximityOpenAmount,
  getNotebookEphemeraLevel,
  getNotebookMotionFamily,
  getNotebookVariantLabel,
  NOTEBOOK_VARIANTS,
  pickNotebookPalette,
  pickNotebookVariant,
  resolveImportPresetVariant,
} from './notebookStyle.ts';
import type { LinkRecord, PageAnnotationRecord } from '../types/ktava.ts';

test('pickNotebookPalette returns deterministic valid palette entries', () => {
  const a = pickNotebookPalette('abc-123');
  const b = pickNotebookPalette('abc-123');
  assert.deepEqual(a, b);
  assert.match(a.base, /^#/);
  assert.match(a.spine, /^#/);
});

test('pickNotebookVariant defaults to arredondada and respects explicit overrides', () => {
  assert.equal(pickNotebookVariant('any-seed'), 'arredondada');
  assert.equal(pickNotebookVariant('any-seed', 'pilha'), 'pilha');
  assert.equal(pickNotebookVariant('any-seed', 'folha'), 'folha');
  assert.equal(pickNotebookVariant('any-seed', 'destacavel'), 'destacavel');
  assert.equal(getNotebookVariantLabel('arredondada'), 'Arredondada');
  assert.equal(getNotebookVariantLabel('destacavel'), 'Destacável');
  assert.equal(NOTEBOOK_VARIANTS.length, 8);
});

test('ADD_IMPORT_PRESETS maps arquivo, nota, and livro to distinct aesthetics', () => {
  assert.equal(ADD_IMPORT_PRESETS.length, 3);
  assert.equal(resolveImportPresetVariant('arquivo'), 'arredondada');
  assert.equal(resolveImportPresetVariant('nota'), 'destacavel');
  assert.equal(resolveImportPresetVariant('livro'), 'couro');
});

test('getNotebookMotionFamily classifies books, stacks, and loose sheets accurately', () => {
  assert.equal(getNotebookMotionFamily('arredondada'), 'book');
  assert.equal(getNotebookMotionFamily('couro'), 'book');
  assert.equal(getNotebookMotionFamily('espiral'), 'book');
  assert.equal(getNotebookMotionFamily('elastico'), 'book');
  assert.equal(getNotebookMotionFamily('tecido'), 'book');
  assert.equal(getNotebookMotionFamily('pilha'), 'stack');
  assert.equal(getNotebookMotionFamily('folha'), 'sheet');
  assert.equal(getNotebookMotionFamily('destacavel'), 'sheet');
});

test('computeProximityOpenAmount eases smoothly from 0 at edge to 1 inside book', () => {
  assert.equal(computeProximityOpenAmount(500, 500, 0, 0, 260, false), 0);
  assert.equal(computeProximityOpenAmount(0, 0, 0, 0, 260, true), 1);
  assert.equal(computeProximityOpenAmount(0, 0, 100, 100, 0, false), 0);

  const far = computeProximityOpenAmount(220, 0, 0, 0, 260, false);
  const mid = computeProximityOpenAmount(130, 0, 0, 0, 260, false);
  const near = computeProximityOpenAmount(40, 0, 0, 0, 260, false);

  assert.ok(far > 0 && far < mid);
  assert.ok(Math.abs(mid - 0.5) < 0.001);
  assert.ok(near > mid && near < 1);
});

test('getNotebookEphemeraLevel maps annotation totals and annotated pages across levels 0..5', () => {
  assert.equal(getNotebookEphemeraLevel(0), 0);
  assert.equal(getNotebookEphemeraLevel(1), 1);
  assert.equal(getNotebookEphemeraLevel(2), 1);
  assert.equal(getNotebookEphemeraLevel(3), 2);
  assert.equal(getNotebookEphemeraLevel(6), 2);
  assert.equal(getNotebookEphemeraLevel(7), 3);
  assert.equal(getNotebookEphemeraLevel(14), 3);
  assert.equal(getNotebookEphemeraLevel(15), 4);
  assert.equal(getNotebookEphemeraLevel(29), 4);
  assert.equal(getNotebookEphemeraLevel(30), 5);
  assert.equal(getNotebookEphemeraLevel(120), 5);
  // Espalhar anotações por várias páginas aumenta o nível progressivamente
  assert.ok(getNotebookEphemeraLevel(6, 5) > getNotebookEphemeraLevel(6, 1));
});

test('buildBookAnnotationSummaries aggregates strokes, blocks, anchors, colors, and cross-book links', () => {
  const pageAnnotations: PageAnnotationRecord[] = [
    {
      contentHash: 'book-a',
      pageNumber: 5,
      strokes: [
        {
          id: 's1',
          tool: 'highlighter',
          zone: 'page',
          color: '#EAB308',
          baseWidth: 16,
          points: [],
          createdAt: 1,
        },
        {
          id: 's2',
          tool: 'pen',
          zone: 'right',
          color: 'auto',
          baseWidth: 2,
          points: [],
          createdAt: 2,
        },
      ],
      blocks: [
        {
          id: 'b1',
          kind: 'text',
          zone: 'right',
          x: 0.1,
          y: 0.1,
          width: 0.4,
          height: 0.2,
          text: 'Nota',
          createdAt: 3,
          updatedAt: 3,
        },
      ],
      pdfAnchors: [],
      updatedAt: 3,
    },
    {
      contentHash: 'book-a',
      pageNumber: 2,
      strokes: [],
      blocks: [],
      pdfAnchors: [],
      updatedAt: 4,
    },
  ];

  const links: LinkRecord[] = [
    {
      id: 'l1',
      from: { bookHash: 'book-a', pageNumber: 5, itemType: 'block', itemId: 'b1' },
      to: { bookHash: 'book-b', pageNumber: 1, itemType: 'pdf-anchor', itemId: 'a1' },
      color: '#38BDF8',
      createdAt: 5,
      updatedAt: 5,
    },
  ];

  const map = buildBookAnnotationSummaries(pageAnnotations, links);
  const a = map.get('book-a');
  const b = map.get('book-b');

  assert.ok(a);
  assert.equal(a.annotatedPagesCount, 1);
  assert.equal(a.strokesCount, 2);
  assert.equal(a.blocksCount, 1);
  assert.equal(a.linksCount, 1);
  assert.equal(a.totalCount, 4);
  assert.equal(a.firstAnnotatedPage, 5);
  assert.deepEqual(a.sampleColors, ['#EAB308']);

  assert.ok(b);
  assert.equal(b.linksCount, 1);
  assert.equal(b.totalCount, 1);
  assert.equal(b.annotatedPagesCount, 0);
});
