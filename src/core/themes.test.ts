import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computePageCanvasFilter,
  getContrastTextColor,
  getMarginSurfacePalette,
  resolveEffectiveTheme,
  resolveMarginBackgroundColor,
} from './themes';

test('resolveEffectiveTheme respects manual vs system preference', () => {
  const base = {
    theme: 'noite' as const,
    followSystemTheme: false,
    systemLightTheme: 'creme' as const,
    systemDarkTheme: 'escuro' as const,
  };
  assert.equal(resolveEffectiveTheme(base, true), 'noite');
  assert.equal(resolveEffectiveTheme(base, false), 'noite');

  const auto = { ...base, followSystemTheme: true };
  assert.equal(resolveEffectiveTheme(auto, true), 'escuro');
  assert.equal(resolveEffectiveTheme(auto, false), 'creme');
});

test('getContrastTextColor chooses legible foreground for accent colors', () => {
  assert.equal(getContrastTextColor('#18181B'), '#FFFFFF');
  assert.equal(getContrastTextColor('#F4ECD8'), '#18181B');
  assert.equal(getContrastTextColor('#C47F2C'), '#FFFFFF');
});

test('computePageCanvasFilter computes expected filter strings', () => {
  assert.equal(
    computePageCanvasFilter({
      mode: 'original',
      preserveImagesInDark: true,
      brightness: 100,
      contrast: 100,
    }),
    'none',
  );
  const darkFilter = computePageCanvasFilter({
    mode: 'escura',
    preserveImagesInDark: true,
    brightness: 120,
    contrast: 110,
  });
  assert.match(darkFilter, /invert\(0\.9\)/);
  assert.match(darkFilter, /brightness\(1\.200\)/);
  assert.match(darkFilter, /contrast\(1\.100\)/);
});

test('resolveMarginBackgroundColor supports theme, page, and custom hex colors', () => {
  assert.equal(resolveMarginBackgroundColor('theme', 'original', 'claro'), '#F3F3F6');
  assert.equal(resolveMarginBackgroundColor('theme', 'original', 'creme'), '#EFE6D3');
  assert.equal(resolveMarginBackgroundColor('theme', 'original', 'noite'), '#12100D');
  assert.equal(resolveMarginBackgroundColor('theme', 'original', 'escuro'), '#1C1C20');

  assert.equal(resolveMarginBackgroundColor('page', 'creme', 'escuro'), '#F4ECD8');
  assert.equal(resolveMarginBackgroundColor('page', 'escura', 'claro'), '#1A1A1D');

  assert.equal(resolveMarginBackgroundColor('#DCE8F5', 'escura', 'escuro'), '#DCE8F5');
});

test('getMarginSurfacePalette adapts grid, border, and label luminance to active background', () => {
  const lightThemeMargin = getMarginSurfacePalette('escura', 'theme', 'claro');
  assert.equal(lightThemeMargin.isDark, false);
  assert.equal(lightThemeMargin.labelColor, '#3F3F46');

  const darkCustomMargin = getMarginSurfacePalette('original', '#1C1C20', 'claro');
  assert.equal(darkCustomMargin.isDark, true);
  assert.equal(darkCustomMargin.labelColor, '#EAEAF0');
});
