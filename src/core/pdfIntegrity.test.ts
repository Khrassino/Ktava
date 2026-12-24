import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PDF_INTEGRITY_MISMATCH_MESSAGE,
  computeFileSha256,
  computeLegacyFallbackHash,
} from './hash';
import {
  collectVerifiedExistingPdfHashes,
  resolveVerifiedPdfFromSources,
} from './pdfIntegrity';

function bytesOf(text: string): ArrayBuffer {
  const encoded = new TextEncoder().encode(text);
  return encoded.buffer.slice(
    encoded.byteOffset,
    encoded.byteOffset + encoded.byteLength,
  );
}

test('returns fs-handle when external file hash matches without falling back', async () => {
  const original = bytesOf('%PDF-1.4 valid external file');
  const hash = await computeFileSha256(original);
  let opfsCalled = false;

  const result = await resolveVerifiedPdfFromSources({
    expectedHash: hash,
    storageMode: 'fs-handle',
    readHandle: async () => ({ buffer: original }),
    readOpfs: async () => {
      opfsCalled = true;
      return null;
    },
    readIdb: async () => null,
  });

  assert.equal(result.buffer, original);
  assert.equal(result.source, 'fs-handle');
  assert.equal(result.usedFallbackSource, undefined);
  assert.equal(opfsCalled, false);
});

test('falls back to valid OPFS or IDB copy when external fs-handle is modified', async () => {
  const original = bytesOf('%PDF-1.4 original book');
  const tampered = bytesOf('%PDF-1.4 replaced externally');
  const hash = await computeFileSha256(original);

  const opfsResult = await resolveVerifiedPdfFromSources({
    expectedHash: hash,
    storageMode: 'fs-handle',
    readHandle: async () => ({ buffer: tampered }),
    readOpfs: async () => original,
    readIdb: async () => null,
  });

  assert.equal(opfsResult.source, 'opfs');
  assert.equal(opfsResult.usedFallbackSource, true);
  assert.deepEqual(opfsResult.skippedSources, [
    { source: 'fs-handle', reason: 'integrity-mismatch' },
  ]);

  const idbResult = await resolveVerifiedPdfFromSources({
    expectedHash: hash,
    storageMode: 'fs-handle',
    readHandle: async () => ({ buffer: tampered }),
    readOpfs: async () => bytesOf('%PDF-1.4 corrupted opfs'),
    readIdb: async () => original,
  });

  assert.equal(idbResult.source, 'idb');
  assert.equal(idbResult.usedFallbackSource, true);
  assert.deepEqual(idbResult.skippedSources, [
    { source: 'fs-handle', reason: 'integrity-mismatch' },
    { source: 'opfs', reason: 'integrity-mismatch' },
  ]);
});

test('blocks loading with clear message when no source matches expected hash', async () => {
  const original = bytesOf('%PDF-1.4 original');
  const tampered = bytesOf('%PDF-1.4 tampered');
  const hash = await computeFileSha256(original);

  const result = await resolveVerifiedPdfFromSources({
    expectedHash: hash,
    storageMode: 'fs-handle',
    readHandle: async () => ({ buffer: tampered }),
    readOpfs: async () => null,
    readIdb: async () => null,
  });

  assert.equal(result.buffer, null);
  assert.equal(result.integrityMismatch, true);
  assert.equal(result.failureReason, 'integrity-mismatch');
  assert.equal(result.error, PDF_INTEGRITY_MISMATCH_MESSAGE);
});

test('validates OPFS and IndexedDB sources even when storageMode is internal', async () => {
  const original = bytesOf('%PDF-1.4 internal');
  const tampered = bytesOf('%PDF-1.4 corrupted');
  const hash = await computeFileSha256(original);

  const blockedOpfs = await resolveVerifiedPdfFromSources({
    expectedHash: hash,
    storageMode: 'opfs',
    readHandle: async () => ({}),
    readOpfs: async () => tampered,
    readIdb: async () => null,
  });
  assert.equal(blockedOpfs.buffer, null);
  assert.equal(blockedOpfs.integrityMismatch, true);

  const blockedIdb = await resolveVerifiedPdfFromSources({
    expectedHash: hash,
    storageMode: 'idb',
    readHandle: async () => ({}),
    readOpfs: async () => null,
    readIdb: async () => tampered,
  });
  assert.equal(blockedIdb.buffer, null);
  assert.equal(blockedIdb.integrityMismatch, true);
});

test('supports legacy fb-* identifiers across sources', async () => {
  const original = bytesOf('%PDF-1.4 legacy imported file');
  const legacyHash = computeLegacyFallbackHash(original);

  const result = await resolveVerifiedPdfFromSources({
    expectedHash: legacyHash,
    storageMode: 'fs-handle',
    readHandle: async () => ({ buffer: original }),
    readOpfs: async () => null,
    readIdb: async () => null,
  });

  assert.equal(result.source, 'fs-handle');
  assert.equal(result.buffer, original);
});

test('handles permission-required differently for interactive load vs backup fallback', async () => {
  const original = bytesOf('%PDF-1.4 permission test');
  const hash = await computeFileSha256(original);
  const fakeHandle = { name: 'book.pdf' };

  const interactive = await resolveVerifiedPdfFromSources({
    expectedHash: hash,
    storageMode: 'fs-handle',
    fallbackOnPermissionRequired: false,
    readHandle: async () => ({ needsPermission: true, handle: fakeHandle }),
    readOpfs: async () => original,
    readIdb: async () => null,
  });
  assert.equal(interactive.needsPermission, true);
  assert.equal(interactive.handle, fakeHandle);
  assert.equal(interactive.buffer, null);

  const backupWithCopy = await resolveVerifiedPdfFromSources({
    expectedHash: hash,
    storageMode: 'fs-handle',
    fallbackOnPermissionRequired: true,
    readHandle: async () => ({ needsPermission: true, handle: fakeHandle }),
    readOpfs: async () => original,
    readIdb: async () => null,
  });
  assert.equal(backupWithCopy.source, 'opfs');
  assert.equal(backupWithCopy.usedFallbackSource, true);

  const backupWithoutCopy = await resolveVerifiedPdfFromSources({
    expectedHash: hash,
    storageMode: 'fs-handle',
    fallbackOnPermissionRequired: true,
    readHandle: async () => ({ needsPermission: true, handle: fakeHandle }),
    readOpfs: async () => null,
    readIdb: async () => null,
  });
  assert.equal(backupWithoutCopy.buffer, null);
  assert.equal(backupWithoutCopy.failureReason, 'permission-required');
});

test('returns missing when no storage source has the PDF', async () => {
  const hash = await computeFileSha256(bytesOf('%PDF-1.4 absent'));
  const result = await resolveVerifiedPdfFromSources({
    expectedHash: hash,
    storageMode: 'fs-handle',
    readHandle: async () => ({ error: true }),
    readOpfs: async () => null,
    readIdb: async () => null,
  });
  assert.equal(result.buffer, null);
  assert.equal(result.failureReason, 'missing');
  assert.equal(result.integrityMismatch, undefined);
});

test('collectVerifiedExistingPdfHashes excludes corrupted >0 byte PDFs and keeps valid ones', async () => {
  const validOpfs = bytesOf('%PDF-1.4 valid opfs');
  const validIdb = bytesOf('%PDF-1.4 valid idb');
  const corrupted = bytesOf('%PDF-1.4 CORRUPTED NON EMPTY');
  const hashValidOpfs = await computeFileSha256(validOpfs);
  const hashCorruptedOpfsValidIdb = await computeFileSha256(validIdb);
  const hashCorruptedOnly = await computeFileSha256(bytesOf('%PDF-1.4 expected missing'));

  const verified = await collectVerifiedExistingPdfHashes({
    opfsHashes: [hashValidOpfs, hashCorruptedOpfsValidIdb, hashCorruptedOnly],
    idbHashes: [hashCorruptedOpfsValidIdb, hashCorruptedOnly],
    readOpfsBuffer: async (hash) => {
      if (hash === hashValidOpfs) return validOpfs;
      return corrupted;
    },
    readIdbBuffer: async (hash) => {
      if (hash === hashCorruptedOpfsValidIdb) return validIdb;
      return corrupted;
    },
  });

  assert.equal(verified.has(hashValidOpfs), true);
  assert.equal(verified.has(hashCorruptedOpfsValidIdb), true);
  assert.equal(verified.has(hashCorruptedOnly), false);
});

