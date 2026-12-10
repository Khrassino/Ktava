import assert from 'node:assert/strict';
import test from 'node:test';
import {
  bandPxRectToZoneRect,
  clampSplitRatio,
  computeBezierCurve,
  endpointKey,
  endpointsEqual,
  formatCrossBookJumpLabel,
  getLinkPartner,
  getRectHandlePoint,
  hasDuplicateLink,
  isCrossBookLink,
  isRectVisibleInViewport,
  pickBestConnectionSides,
  removeLinksForEndpoint,
  zoneRectToBandPx,
} from './blocksAndLinks.ts';
import type { BandLayout } from './annotations.ts';
import type { LinkRecord } from '../types/ktava.ts';

const SAMPLE_LAYOUT: BandLayout = {
  leftMarginWidthPx: 300,
  pageWidthPx: 600,
  rightMarginWidthPx: 300,
  pageHeightPx: 800,
  scale: 1,
  rotation: 0,
};

test('zoneRectToBandPx and bandPxRectToZoneRect round-trip cleanly across margins and rotated pages', () => {
  const leftRect = zoneRectToBandPx(
    'left',
    { x: 0.1, y: 0.2, width: 0.7, height: 0.15 },
    SAMPLE_LAYOUT,
  );
  assert.equal(Math.round(leftRect.left), 30);
  assert.equal(Math.round(leftRect.top), 160);
  assert.equal(Math.round(leftRect.width), 210);
  assert.equal(Math.round(leftRect.height), 120);

  const backLeft = bandPxRectToZoneRect(leftRect, 'left', SAMPLE_LAYOUT);
  assert.ok(Math.abs(backLeft.x - 0.1) < 0.01);
  assert.ok(Math.abs(backLeft.y - 0.2) < 0.01);
  assert.ok(Math.abs(backLeft.width - 0.7) < 0.01);
  assert.ok(Math.abs(backLeft.height - 0.15) < 0.01);

  const rotatedLayout: BandLayout = { ...SAMPLE_LAYOUT, rotation: 90 };
  const pageRect = zoneRectToBandPx(
    'page',
    { x: 0.1, y: 0.2, width: 0.3, height: 0.2 },
    rotatedLayout,
  );
  const backPage = bandPxRectToZoneRect(pageRect, 'page', rotatedLayout);
  assert.ok(Math.abs(backPage.x - 0.1) < 0.02);
  assert.ok(Math.abs(backPage.y - 0.2) < 0.02);
});

test('pickBestConnectionSides and computeBezierCurve produce facing edges and valid midpoint', () => {
  const leftBlock = { left: 40, top: 100, width: 180, height: 80 };
  const pageAnchor = { left: 420, top: 130, width: 200, height: 40 };

  const sides = pickBestConnectionSides(leftBlock, pageAnchor);
  assert.deepEqual(sides, { fromSide: 'right', toSide: 'left' });

  const p0 = getRectHandlePoint(leftBlock, sides.fromSide);
  const p1 = getRectHandlePoint(pageAnchor, sides.toSide);
  const curve = computeBezierCurve(p0, sides.fromSide, p1, sides.toSide);

  assert.ok(curve.d.startsWith('M '));
  assert.ok(curve.d.includes(' C '));
  assert.ok(curve.midX > p0.x && curve.midX < p1.x);
});

test('removeLinksForEndpoint removes all attached links without mutating unrelated links', () => {
  const links: LinkRecord[] = [
    {
      id: 'l1',
      from: { bookHash: 'b1', pageNumber: 1, itemType: 'block', itemId: 'blk-1' },
      to: { bookHash: 'b1', pageNumber: 1, itemType: 'pdf-anchor', itemId: 'anc-1' },
      createdAt: 1,
      updatedAt: 1,
    },
    {
      id: 'l2',
      from: { bookHash: 'b1', pageNumber: 2, itemType: 'block', itemId: 'blk-2' },
      to: { bookHash: 'b1', pageNumber: 2, itemType: 'block', itemId: 'blk-3' },
      createdAt: 2,
      updatedAt: 2,
    },
  ];

  assert.equal(endpointsEqual(links[0].from, links[0].from), true);
  assert.equal(endpointsEqual(links[0].from, links[0].to), false);

  const { remaining, removed } = removeLinksForEndpoint(links, 'b1', 'block', 'blk-1');
  assert.equal(removed.length, 1);
  assert.equal(removed[0].id, 'l1');
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].id, 'l2');
});

test('Stage 4 helpers clamp split ratio, identify cross-book links, check viewport bounds, and format labels', () => {
  assert.equal(clampSplitRatio(0.1), 0.25);
  assert.equal(clampSplitRatio(0.9), 0.75);
  assert.equal(clampSplitRatio(Number.NaN), 0.5);
  assert.equal(clampSplitRatio(0.42), 0.42);

  const crossLink: LinkRecord = {
    id: 'x1',
    from: { bookHash: 'book-a', pageNumber: 2, itemType: 'block', itemId: 'blk-a' },
    to: { bookHash: 'book-b', pageNumber: 5, itemType: 'pdf-anchor', itemId: 'anc-b' },
    createdAt: 1,
    updatedAt: 1,
  };
  assert.equal(isCrossBookLink(crossLink), true);
  assert.equal(
    endpointKey(crossLink.to),
    'book-b:5:pdf-anchor:anc-b',
  );

  const vp = { left: 100, top: 100, right: 600, bottom: 700 };
  assert.equal(
    isRectVisibleInViewport({ left: 120, top: 200, width: 140, height: 80 }, vp),
    true,
  );
  assert.equal(
    isRectVisibleInViewport({ left: 120, top: 820, width: 140, height: 80 }, vp),
    false,
  );

  assert.equal(formatCrossBookJumpLabel('Crítica da Razão Pura', 12), '→ Crítica da Razão… · p.12');
  assert.equal(formatCrossBookJumpLabel('Fédon', 4), '→ Fédon · p.4');
  assert.equal(formatCrossBookJumpLabel(undefined, 4), '→ p.4');

  assert.equal(endpointsEqual(getLinkPartner(crossLink, crossLink.from)!, crossLink.to), true);
  assert.equal(endpointsEqual(getLinkPartner(crossLink, crossLink.to)!, crossLink.from), true);
  assert.equal(hasDuplicateLink([crossLink], crossLink.from, crossLink.to), true);
  assert.equal(hasDuplicateLink([crossLink], crossLink.to, crossLink.from), true);
  assert.equal(
    hasDuplicateLink(
      [crossLink],
      crossLink.from,
      { bookHash: 'book-b', pageNumber: 6, itemType: 'block', itemId: 'other' },
    ),
    false,
  );
});
