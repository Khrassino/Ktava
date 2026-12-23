import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeFlipDragProgress,
  computeLeafTransform,
  computeUnderLeafShadow,
  shouldCommitPageFlip,
} from './pageFlipPhysics.ts';

test('computeFlipDragProgress maps gesture direction according to file aesthetic', () => {
  const bookFwd = computeFlipDragProgress('book-cover', -150, 0, 300, 400);
  assert.equal(bookFwd.direction, 'forward');
  assert.ok(bookFwd.progress > 0.65 && bookFwd.progress < 0.75);

  const bookBack = computeFlipDragProgress('book-cover', 120, 0, 300, 400);
  assert.equal(bookBack.direction, 'backward');
  assert.ok(bookBack.progress > 0.5 && bookBack.progress < 0.6);

  const padFwd = computeFlipDragProgress('notepad-lift', 0, -140, 300, 400);
  assert.equal(padFwd.direction, 'forward');
  assert.ok(padFwd.progress > 0.5 && padFwd.progress < 0.6);

  const padBack = computeFlipDragProgress('notepad-lift', 0, 120, 300, 400);
  assert.equal(padBack.direction, 'backward');
  assert.ok(padBack.progress > 0.45 && padBack.progress < 0.55);

  const sheetFwd = computeFlipDragProgress('sheet-peel', -120, -100, 300, 400);
  assert.equal(sheetFwd.direction, 'forward');
  assert.ok(sheetFwd.progress > 0.55 && sheetFwd.progress < 0.7);
});

test('shouldCommitPageFlip respects distance threshold and quick flick velocity', () => {
  assert.equal(shouldCommitPageFlip(0.18, 0.1), false);
  assert.equal(shouldCommitPageFlip(0.32, 0.05), true);
  assert.equal(shouldCommitPageFlip(0.12, 0.6), true);
  assert.equal(shouldCommitPageFlip(0.02, 0.9), false);
});

test('computeLeafTransform produces distinct physical axes per aesthetic', () => {
  const bookMid = computeLeafTransform('book-cover', 0.5);
  assert.equal(bookMid.transformOrigin, 'left center');
  assert.match(bookMid.transform, /rotateY\(-79/);
  assert.ok(bookMid.foldShadowOpacity > 0.3);

  const padMid = computeLeafTransform('notepad-lift', 0.5);
  assert.equal(padMid.transformOrigin, 'center top');
  assert.match(padMid.transform, /rotateX\(71/);

  const stackMid = computeLeafTransform('stack-spread', 0.5);
  assert.equal(stackMid.transformOrigin, 'center bottom');
  assert.match(stackMid.transform, /translate3d\(-48/);

  const sheetMid = computeLeafTransform('sheet-peel', 0.5);
  assert.equal(sheetMid.transformOrigin, 'top left');
  assert.match(sheetMid.transform, /rotateZ\(-14/);
});

test('computeUnderLeafShadow fades smoothly as the covering leaf turns away', () => {
  assert.ok(computeUnderLeafShadow(0) > computeUnderLeafShadow(0.5));
  assert.equal(computeUnderLeafShadow(1), 0);
});
