import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_INSPECT_PREVIEW_PAGES,
  clampInspectPage,
  getInspectActionHint,
  resolveInspectPreviewSpec,
} from './inspectPreview.ts';

test('resolveInspectPreviewSpec caps previewable pages at 4 and chooses style-specific animation', () => {
  assert.deepEqual(resolveInspectPreviewSpec(42, 'couro'), {
    maxPages: MAX_INSPECT_PREVIEW_PAGES,
    canOpen: true,
    animation: 'book-cover',
  });
  assert.deepEqual(resolveInspectPreviewSpec(12, 'espiral'), {
    maxPages: 4,
    canOpen: true,
    animation: 'book-cover',
  });
  assert.deepEqual(resolveInspectPreviewSpec(3, 'pilha'), {
    maxPages: 3,
    canOpen: true,
    animation: 'stack-spread',
  });
  assert.deepEqual(resolveInspectPreviewSpec(2, 'folha'), {
    maxPages: 2,
    canOpen: true,
    animation: 'sheet-peel',
  });
  assert.deepEqual(resolveInspectPreviewSpec(10, 'destacavel'), {
    maxPages: 4,
    canOpen: true,
    animation: 'notepad-lift',
  });
});

test('resolveInspectPreviewSpec disables open animation for single-page or empty documents', () => {
  assert.deepEqual(resolveInspectPreviewSpec(1, 'couro'), {
    maxPages: 1,
    canOpen: false,
    animation: 'none',
  });
  assert.deepEqual(resolveInspectPreviewSpec(0, 'destacavel'), {
    maxPages: 0,
    canOpen: false,
    animation: 'none',
  });
});

test('clampInspectPage keeps page numbers within valid preview range', () => {
  assert.equal(clampInspectPage(0, 4), 1);
  assert.equal(clampInspectPage(2, 4), 2);
  assert.equal(clampInspectPage(9, 4), 4);
  assert.equal(clampInspectPage(3, 2), 2);
});

test('getInspectActionHint returns concise Portuguese hints per state', () => {
  const single = resolveInspectPreviewSpec(1, 'arredondada');
  assert.equal(getInspectActionHint(single, false, 1), '1 página');

  const multi = resolveInspectPreviewSpec(3, 'pilha');
  assert.equal(
    getInspectActionHint(multi, false, 1),
    'Clique na capa para folhear (até 3 págs.)',
  );
  assert.equal(getInspectActionHint(multi, true, 2), 'Página 2 de 3');
});
