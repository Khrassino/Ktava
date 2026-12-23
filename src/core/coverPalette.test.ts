import test from 'node:test';
import assert from 'node:assert/strict';
import {
  derivePaletteFromRgb,
  rgbToHsl,
  sampleDominantRgbFromImageData,
} from './coverPalette.ts';

function parseHex(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '');
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

test('sampleDominantRgbFromImageData favors saturated yellow cover tone over white paper and dark text', () => {
  // 20 pixels: 12 yellow, 4 white, 4 black
  const arr = new Uint8ClampedArray(20 * 4);
  for (let i = 0; i < 12; i++) {
    arr[i * 4 + 0] = 242;
    arr[i * 4 + 1] = 198;
    arr[i * 4 + 2] = 48;
    arr[i * 4 + 3] = 255;
  }
  for (let i = 12; i < 16; i++) {
    arr[i * 4 + 0] = 250;
    arr[i * 4 + 1] = 250;
    arr[i * 4 + 2] = 250;
    arr[i * 4 + 3] = 255;
  }
  for (let i = 16; i < 20; i++) {
    arr[i * 4 + 0] = 20;
    arr[i * 4 + 1] = 20;
    arr[i * 4 + 2] = 20;
    arr[i * 4 + 3] = 255;
  }

  const dominant = sampleDominantRgbFromImageData(arr);
  assert.ok(dominant);
  const hsl = rgbToHsl(dominant);
  assert.ok(hsl.h >= 38 && hsl.h <= 56, `Expected yellow hue, got ${hsl.h}`);
});

test('derivePaletteFromRgb preserves hue family for yellow and blue covers', () => {
  const yellowPalette = derivePaletteFromRgb({ r: 238, g: 194, b: 42 });
  const yellowHsl = rgbToHsl(parseHex(yellowPalette.base));
  assert.ok(yellowHsl.h >= 35 && yellowHsl.h <= 60);
  assert.equal(yellowPalette.checkColors.length, 4);
  assert.equal(yellowPalette.waveColors.length, 3);
  assert.equal(yellowPalette.name, 'adaptada');

  const bluePalette = derivePaletteFromRgb({ r: 42, g: 98, b: 196 });
  const blueHsl = rgbToHsl(parseHex(bluePalette.base));
  assert.ok(blueHsl.h >= 200 && blueHsl.h <= 240);
  assert.match(bluePalette.spine, /^#[0-9a-f]{6}$/i);
  assert.match(bluePalette.elasticColor, /^#[0-9a-f]{6}$/i);
});

test('sampleDominantRgbFromImageData returns null for empty or fully transparent input', () => {
  assert.equal(sampleDominantRgbFromImageData(new Uint8ClampedArray(0)), null);
  const transparent = new Uint8ClampedArray([255, 0, 0, 0, 0, 255, 0, 0]);
  assert.equal(sampleDominantRgbFromImageData(transparent), null);
});
