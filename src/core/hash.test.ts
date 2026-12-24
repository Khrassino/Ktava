import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanBookTitleFromFileName,
  computeFileSha256,
  computeLegacyFallbackHash,
  isLegacyFallbackHash,
  isPixelDataBlank,
  isSha256Hash,
  verifyPdfContentHash,
} from './hash';

test('computeFileSha256 generates identical hashes for identical bytes regardless of filename', async () => {
  const data = new TextEncoder().encode('%PDF-1.4 sample content').buffer;
  const h1 = await computeFileSha256(data);
  const h2 = await computeFileSha256(data);
  assert.equal(h1, h2);
  assert.equal(h1.length, 64);
  assert.equal(isSha256Hash(h1), true);
  assert.equal(isLegacyFallbackHash(h1), false);
});

test('verifyPdfContentHash validates SHA-256 hashes and rejects modified or empty bytes', async () => {
  const original = new TextEncoder().encode('%PDF-1.4 original doc').buffer;
  const modified = new TextEncoder().encode('%PDF-1.4 modified doc').buffer;
  const hash = await computeFileSha256(original);

  const ok = await verifyPdfContentHash(original, hash);
  assert.equal(ok.ok, true);
  assert.equal(ok.status, 'match');
  assert.equal(ok.algorithm, 'sha256');

  const upperOk = await verifyPdfContentHash(original, hash.toUpperCase());
  assert.equal(upperOk.ok, true);

  const bad = await verifyPdfContentHash(modified, hash);
  assert.equal(bad.ok, false);
  assert.equal(bad.status, 'mismatch');
  assert.equal(bad.algorithm, 'sha256');

  const empty = await verifyPdfContentHash(new ArrayBuffer(0), hash);
  assert.equal(empty.ok, false);
  assert.equal(empty.status, 'empty');
});

test('verifyPdfContentHash preserves full compatibility with legacy fallback fb-* hashes', async () => {
  const original = new TextEncoder().encode('%PDF-1.4 legacy document').buffer;
  const modified = new TextEncoder().encode('%PDF-1.4 legacy documenX').buffer;
  const legacyId = computeLegacyFallbackHash(original);

  assert.equal(isLegacyFallbackHash(legacyId), true);
  assert.equal(isSha256Hash(legacyId), false);

  // Deve validar corretamente mesmo quando crypto.subtle está disponível
  const ok = await verifyPdfContentHash(original, legacyId);
  assert.equal(ok.ok, true);
  assert.equal(ok.status, 'match');
  assert.equal(ok.algorithm, 'legacy');

  const bad = await verifyPdfContentHash(modified, legacyId);
  assert.equal(bad.ok, false);
  assert.equal(bad.status, 'mismatch');
  assert.equal(bad.algorithm, 'legacy');

  const unknown = await verifyPdfContentHash(original, 'not-a-valid-hash');
  assert.equal(unknown.ok, false);
  assert.equal(unknown.status, 'unrecognized-format');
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
