import assert from 'node:assert/strict';
import test from 'node:test';
import type {
  BlockRecord,
  LinkRecord,
  PageAnnotationRecord,
  PdfAnchorRecord,
} from '../types/ktava';
import {
  collectAssetIdsFromBlocks,
  findOrphanAnchorIds,
  findOrphanAssetIds,
  mergeUniqueLinks,
} from './annotationIntegrity';

function makeBlock(id: string, assetId?: string): BlockRecord {
  return {
    id,
    kind: assetId ? 'clip' : 'text',
    zone: 'right',
    x: 0.1,
    y: 0.1,
    width: 0.5,
    height: 0.2,
    assetId,
    createdAt: 1,
    updatedAt: 1,
  };
}

function makeAnchor(id: string, pageNumber = 1): PdfAnchorRecord {
  return {
    id,
    pageNumber,
    rects: [{ x: 0.1, y: 0.1, width: 0.2, height: 0.05 }],
    createdAt: 1,
  };
}

function makeLink(
  id: string,
  fromId: string,
  toId: string,
  updatedAt = 1,
): LinkRecord {
  return {
    id,
    from: { bookHash: 'b1', pageNumber: 1, itemType: 'block', itemId: fromId },
    to: { bookHash: 'b1', pageNumber: 1, itemType: 'pdf-anchor', itemId: toId },
    createdAt: 1,
    updatedAt,
  };
}

function makePage(
  contentHash: string,
  pageNumber: number,
  blocks: BlockRecord[],
  pdfAnchors: PdfAnchorRecord[] = [],
): PageAnnotationRecord {
  return {
    contentHash,
    pageNumber,
    strokes: [],
    blocks,
    pdfAnchors,
    updatedAt: 1,
  };
}

test('collectAssetIdsFromBlocks extrai somente blocos com assetId', () => {
  const ids = collectAssetIdsFromBlocks([
    makeBlock('b1'),
    makeBlock('b2', 'a1'),
    makeBlock('b3', 'a2'),
  ]);
  assert.deepEqual(ids, ['a1', 'a2']);
});

test('findOrphanAssetIds respeita referências entre livros e IDs protegidos pelo undo', () => {
  const pages = [
    makePage('book-a', 1, [makeBlock('blk-1', 'asset-used-a')]),
    makePage('book-b', 2, [makeBlock('blk-2', 'asset-used-b')]),
  ];
  const protectedIds = new Set(['asset-in-undo']);

  const orphans = findOrphanAssetIds(
    ['asset-used-a', 'asset-used-b', 'asset-in-undo', 'asset-orphan', 'asset-orphan'],
    pages,
    protectedIds,
  );
  assert.deepEqual(orphans, ['asset-orphan']);
});

test('findOrphanAnchorIds identifica âncoras sem link associado', () => {
  const anchors = [makeAnchor('anc-linked'), makeAnchor('anc-orphan')];
  const links = [makeLink('lnk-1', 'blk-1', 'anc-linked')];
  assert.deepEqual(findOrphanAnchorIds(anchors, links), ['anc-orphan']);
});

test('mergeUniqueLinks deduplica por id preservando a versão mais recente', () => {
  const v1 = makeLink('lnk-1', 'b1', 'a1', 10);
  const v2 = makeLink('lnk-1', 'b1', 'a1', 50);
  const other = makeLink('lnk-2', 'b2', 'a2', 20);
  const merged = mergeUniqueLinks([v1, other], [v2]);
  assert.equal(merged.length, 2);
  assert.equal(merged.find((l) => l.id === 'lnk-1')?.updatedAt, 50);
});
