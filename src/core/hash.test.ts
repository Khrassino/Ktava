import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanBookTitleFromFileName,
  computeFileSha256,
  isPixelDataBlank,
  matchesFileSha256,
} from './hash';

test('computeFileSha256 generates identical hashes for identical bytes regardless of filename', async () => {
  const data = new TextEncoder().encode('%PDF-1.4 sample content').buffer;
  const h1 = await computeFileSha256(data);
  const h2 = await computeFileSha256(data);
  assert.equal(h1, h2);
  assert.equal(h1.length, 64);
});

test('isPixelDataBlank detects blank white canvas vs non-blank content', () => {
  const white = new Uint8ClampedArray(100 * 4).fill(255);
  assert.equal(isPixelDataBlank(white, 1), true);

  const withText = new Uint8ClampedArray(100 * 4).fill(255);
  for (let i = 0; i < 20; i++) {
    const idx = i * 4;
    withText[idx] = 20;
    withText[idx + 1] = 20;
    withText[idx + 2] = 20;
  }
  assert.equal(isPixelDataBlank(withText, 1), false);
});

test('cleanBookTitleFromFileName formats file names cleanly', () => {
  assert.equal(
    cleanBookTitleFromFileName('Dicionario_Biblico_Edicao_2.pdf'),
    'Dicionario Biblico Edicao 2',
  );
});


test('matchesFileSha256 rejects bytes that no longer match the stored PDF identity', async () => {
  const original = new TextEncoder().encode('%PDF-1.4 original').buffer;
  const changed = new TextEncoder().encode('%PDF-1.4 modified').buffer;
  const expectedHash = await computeFileSha256(original);

  assert.equal(await matchesFileSha256(original, expectedHash), true);
  assert.equal(await matchesFileSha256(changed, expectedHash), false);
  assert.equal(
    await matchesFileSha256(original, 'fb-11-810bbb1d-9ca3093'),
    true,
  );
});
