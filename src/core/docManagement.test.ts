import assert from 'node:assert/strict';
import test from 'node:test';
import {
  findDuplicateCollection,
  formatBatchImportSummary,
  formatStorageModeLabel,
  MAX_CUSTOM_COVER_BYTES,
  normalizeCollectionNameKey,
  validateCustomCoverFile,
} from './docManagement';
import type { CollectionRecord } from '../types/ktava';

const makeCollection = (id: string, name: string): CollectionRecord => ({
  id,
  name,
  createdAt: 1,
});

test('normalizeCollectionNameKey and findDuplicateCollection ignore case and extra spaces', () => {
  assert.equal(normalizeCollectionNameKey('  Teologia   Bíblica '), 'teologia bíblica');
  const collections = [
    makeCollection('c1', 'Teologia Bíblica'),
    makeCollection('c2', 'História'),
  ];
  assert.equal(
    findDuplicateCollection(collections, 'teologia   bíblica')?.id,
    'c1',
  );
  assert.equal(
    findDuplicateCollection(collections, 'Teologia Bíblica', 'c1'),
    null,
  );
  assert.equal(findDuplicateCollection(collections, 'Filosofia'), null);
});

test('validateCustomCoverFile accepts valid formats within limit and rejects invalid ones', () => {
  assert.deepEqual(validateCustomCoverFile({ type: 'image/png', size: 1024 }), {
    ok: true,
  });
  assert.deepEqual(validateCustomCoverFile({ type: 'image/jpeg', size: MAX_CUSTOM_COVER_BYTES }), {
    ok: true,
  });
  assert.equal(
    validateCustomCoverFile({ type: 'image/gif', size: 1024 }).ok,
    false,
  );
  assert.equal(
    validateCustomCoverFile({ type: 'image/webp', size: 0 }).ok,
    false,
  );
  assert.equal(
    validateCustomCoverFile({
      type: 'image/png',
      size: MAX_CUSTOM_COVER_BYTES + 1,
    }).ok,
    false,
  );
});

test('formatStorageModeLabel returns clear pt-BR descriptions', () => {
  assert.equal(formatStorageModeLabel('fs-handle'), 'Arquivo vinculado no computador');
  assert.equal(formatStorageModeLabel('opfs'), 'Cópia local (OPFS)');
  assert.equal(formatStorageModeLabel('idb'), 'Cópia local (IndexedDB)');
});

test('formatBatchImportSummary summarizes mixed outcomes and single errors', () => {
  assert.equal(formatBatchImportSummary([]), null);

  const singleErr = formatBatchImportSummary([
    { fileName: 'corrompido.pdf', status: 'failed', error: 'arquivo vazio' },
  ]);
  assert.equal(singleErr?.hasErrors, true);
  assert.equal(singleErr?.message, 'Falha ao importar PDF: corrompido.pdf: arquivo vazio');

  const mixed = formatBatchImportSummary([
    { fileName: 'novo.pdf', status: 'imported' },
    { fileName: 'mesmo.pdf', status: 'duplicate' },
    { fileName: 'movido.pdf', status: 'relinked' },
    { fileName: 'ruim.pdf', status: 'failed', error: 'PDF inválido' },
  ]);
  assert.equal(mixed?.importedCount, 1);
  assert.equal(mixed?.duplicateCount, 1);
  assert.equal(mixed?.relinkedCount, 1);
  assert.equal(mixed?.failedCount, 1);
  assert.equal(mixed?.hasErrors, true);
  assert.match(mixed!.message, /1 PDF importado/);
  assert.match(mixed!.message, /1 arquivo reconectado/);
  assert.match(mixed!.message, /1 documento já estava na biblioteca/);
  assert.match(mixed!.message, /1 arquivo falhou/);
});
