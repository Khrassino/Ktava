import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyPressureCurve,
  bandToZonePoint,
  computeFreehandPolygon,
  detectZoneFromBandX,
  eraseStrokeByArea,
  findStrokesInLasso,
  formatAutoSaveIntervalLabel,
  getAutoSaveIntervalMs,
  hitTestStroke,
  resolveCursorColors,
  resolveStrokeDisplayColor,
  transformStrokeInBand,
  zonePointToBand,
  type BandLayout,
} from './annotations';
import type { DrawingCursorSettings, StrokeRecord } from '../types/ktava';

const baseLayout: BandLayout = {
  leftMarginWidthPx: 200,
  pageWidthPx: 600,
  rightMarginWidthPx: 200,
  pageHeightPx: 800,
  scale: 1,
  rotation: 0,
};

test('detectZoneFromBandX and zonePointToBand round-trip across left, page, right, and 90deg rotation', () => {
  assert.equal(detectZoneFromBandX(50, baseLayout), 'left');
  assert.equal(detectZoneFromBandX(500, baseLayout), 'page');
  assert.equal(detectZoneFromBandX(900, baseLayout), 'right');

  const rotatedLayout: BandLayout = { ...baseLayout, scale: 1.5, rotation: 90 };
  const zp = bandToZonePoint(350, 200, 'page', rotatedLayout);
  const back = zonePointToBand('page', zp.x, zp.y, rotatedLayout);
  assert.ok(Math.abs(back.x - 350) < 0.001);
  assert.ok(Math.abs(back.y - 200) < 0.001);
});

test('resolveStrokeDisplayColor adapts auto ink to page appearance and custom margin bg without mutating saved stroke', () => {
  assert.equal(resolveStrokeDisplayColor('auto', 'original'), '#18181B');
  assert.equal(resolveStrokeDisplayColor('auto', 'escura'), '#EAEAF0');
  assert.equal(resolveStrokeDisplayColor('auto', 'noite'), '#D6C8B2');
  assert.equal(resolveStrokeDisplayColor('#C44536', 'noite'), '#C44536');

  // Margens com fundo personalizado adaptam tinta 'auto' independentemente da aparência da página
  assert.equal(
    resolveStrokeDisplayColor('auto', 'original', 'left', '#1C1C20'),
    '#EAEAF0',
  );
  assert.equal(
    resolveStrokeDisplayColor('auto', 'escura', 'right', '#FAF9F6'),
    '#18181B',
  );
  assert.equal(
    resolveStrokeDisplayColor('auto', 'escura', 'page', '#FAF9F6'),
    '#EAEAF0',
  );
});

test('resolveCursorColors ensures high contrast on white and dark surfaces across color modes', () => {
  const autoCursor: DrawingCursorSettings = {
    style: 'dot-ring',
    size: 18,
    thickness: 1.75,
    colorMode: 'auto',
    customColor: '#C47F2C',
  };
  const onWhite = resolveCursorColors(autoCursor, '#FFFFFF', '#C47F2C');
  assert.equal(onWhite.fg, '#18181B');
  assert.match(onWhite.halo, /255, 255, 255/);

  const onDark = resolveCursorColors(autoCursor, '#1A1A1D', '#C47F2C');
  assert.equal(onDark.fg, '#F4F4F5');
  assert.match(onDark.halo, /10, 10, 14/);

  const accentCursor: DrawingCursorSettings = { ...autoCursor, colorMode: 'accent' };
  assert.equal(resolveCursorColors(accentCursor, '#FFFFFF', '#3B6E9C').fg, '#3B6E9C');

  const customCursor: DrawingCursorSettings = {
    ...autoCursor,
    colorMode: 'custom',
    customColor: '#E11D48',
  };
  assert.equal(resolveCursorColors(customCursor, '#FFFFFF', '#3B6E9C').fg, '#E11D48');
});

test('applyPressureCurve differentiates suave, linear, and firme curves', () => {
  const suave = applyPressureCurve(0.25, 'suave');
  const linear = applyPressureCurve(0.25, 'linear');
  const firme = applyPressureCurve(0.25, 'firme');
  assert.ok(suave > linear && linear > firme);
});

test('computeFreehandPolygon generates valid smooth outline points', () => {
  const stroke: StrokeRecord = {
    id: 's1',
    zone: 'right',
    tool: 'pen',
    color: 'auto',
    baseWidth: 2.5,
    points: [
      { x: 0.1, y: 0.1, pressure: 0.3 },
      { x: 0.3, y: 0.15, pressure: 0.7 },
      { x: 0.5, y: 0.2, pressure: 0.9 },
    ],
    createdAt: 1,
  };
  const poly = computeFreehandPolygon(stroke, baseLayout, {
    smoothing: 0.55,
    pressureCurve: 'linear',
    useTilt: true,
  });
  assert.ok(poly.length > 4);
});

test('hitTestStroke and eraseStrokeByArea split strokes cleanly', () => {
  const stroke: StrokeRecord = {
    id: 's2',
    zone: 'left',
    tool: 'pen',
    color: 'auto',
    baseWidth: 2,
    points: [
      { x: 0.1, y: 0.2, pressure: 0.5 },
      { x: 0.2, y: 0.2, pressure: 0.5 },
      { x: 0.5, y: 0.2, pressure: 0.5 },
      { x: 0.8, y: 0.2, pressure: 0.5 },
      { x: 0.9, y: 0.2, pressure: 0.5 },
    ],
    createdAt: 1,
  };
  assert.equal(hitTestStroke(100, 160, stroke, baseLayout, 10), true);
  assert.equal(hitTestStroke(100, 400, stroke, baseLayout, 10), false);

  let nextId = 1;
  const split = eraseStrokeByArea(
    stroke,
    100, // 0.5 * 200
    160, // 0.2 * 800
    baseLayout,
    20,
    () => `split-${nextId++}`,
  );
  assert.equal(split.length, 2);
});

test('findStrokesInLasso selects strokes and transformStrokeInBand translates across zones', () => {
  const stroke: StrokeRecord = {
    id: 's3',
    zone: 'page',
    tool: 'pen',
    color: 'auto',
    baseWidth: 2,
    points: [
      { x: 0.1, y: 0.1, pressure: 0.5 },
      { x: 0.15, y: 0.15, pressure: 0.5 },
    ],
    createdAt: 1,
  };
  const lasso = [
    { x: 240, y: 60 },
    { x: 320, y: 60 },
    { x: 320, y: 150 },
    { x: 240, y: 150 },
  ];
  const ids = findStrokesInLasso([stroke], lasso, baseLayout);
  assert.deepEqual(ids, ['s3']);

  const moved = transformStrokeInBand(stroke, baseLayout, (bx, by) => ({
    x: bx - 150, // Move da página para a margem esquerda
    y: by,
  }));
  assert.equal(moved.zone, 'left');
});

test('getAutoSaveIntervalMs and formatAutoSaveIntervalLabel cover instant, 5m, 10m, and 15m options', () => {
  assert.equal(getAutoSaveIntervalMs('instant'), 350);
  assert.equal(getAutoSaveIntervalMs('5m'), 300_000);
  assert.equal(getAutoSaveIntervalMs('10m'), 600_000);
  assert.equal(getAutoSaveIntervalMs('15m'), 900_000);

  assert.equal(formatAutoSaveIntervalLabel('instant'), 'Instantâneo');
  assert.equal(formatAutoSaveIntervalLabel('5m'), 'A cada 5 min');
  assert.equal(formatAutoSaveIntervalLabel('10m'), 'A cada 10 min');
  assert.equal(formatAutoSaveIntervalLabel('15m'), 'A cada 15 min');
});
