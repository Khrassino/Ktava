import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clampPdfZoom,
  computePinchZoom,
  computeScrollForFocalPoint,
  computeWheelZoomFactor,
  MAX_PDF_ZOOM,
  MIN_PDF_ZOOM,
} from './zoom.ts';

test('clampPdfZoom respects min/max bounds and handles non-finite inputs', () => {
  assert.equal(clampPdfZoom(0.1), MIN_PDF_ZOOM);
  assert.equal(clampPdfZoom(8), MAX_PDF_ZOOM);
  assert.equal(clampPdfZoom(1.23456), 1.235);
  assert.equal(clampPdfZoom(Number.NaN), 1);
});

test('computeWheelZoomFactor zooms in on negative deltaY and out on positive deltaY', () => {
  const ctrlMouseZoomIn = computeWheelZoomFactor(-100, 0, true);
  const ctrlMouseZoomOut = computeWheelZoomFactor(100, 0, true);
  assert.ok(ctrlMouseZoomIn > 1.1 && ctrlMouseZoomIn < 1.25);
  assert.ok(ctrlMouseZoomOut < 0.9 && ctrlMouseZoomOut > 0.8);
  assert.equal(computeWheelZoomFactor(0, 0, true), 1);

  // Trackpad pinch (small continuous deltaY with ctrlKey=true) scales smoothly
  const trackpadPinchOut = computeWheelZoomFactor(-10, 0, true);
  assert.ok(trackpadPinchOut > 1.03 && trackpadPinchOut < 1.1);

  // Line deltaMode scales properly
  const lineScroll = computeWheelZoomFactor(-3, 1, true);
  assert.ok(lineScroll > 1.05);
});

test('computePinchZoom scales proportionally to finger spread/pinch distance', () => {
  assert.equal(computePinchZoom(1, 100, 200), 2);
  assert.equal(computePinchZoom(2, 200, 100), 1);
  assert.equal(computePinchZoom(3, 100, 300), MAX_PDF_ZOOM);
  assert.equal(computePinchZoom(0.5, 200, 20), MIN_PDF_ZOOM);
});

test('computeScrollForFocalPoint keeps focal point pinned under pointer or pinch midpoint', () => {
  const res = computeScrollForFocalPoint({
    bandContentLeft: 100,
    bandContentTop: 200,
    bandWidth: 1000,
    bandHeight: 1400,
    fx: 0.5,
    fy: 0.25,
    vx: 400,
    vy: 300,
  });
  // targetContentX = 100 + 500 = 600 -> scrollLeft = 600 - 400 = 200
  // targetContentY = 200 + 350 = 550 -> scrollTop = 550 - 300 = 250
  assert.deepEqual(res, { scrollLeft: 200, scrollTop: 250 });

  const clamped = computeScrollForFocalPoint({
    bandContentLeft: 24,
    bandContentTop: 24,
    bandWidth: 400,
    bandHeight: 600,
    fx: 0.1,
    fy: 0.1,
    vx: 300,
    vy: 300,
  });
  assert.deepEqual(clamped, { scrollLeft: 0, scrollTop: 0 });
});
