import assert from 'node:assert/strict';
import test from 'node:test';
import {
  nextLogicalTimestamp,
  PageAnnotationSyncQueue,
} from './annotationSync.ts';
import type { PageAnnotationRecord } from '../types/ktava';

function makeRecord(
  contentHash: string,
  pageNumber: number,
  updatedAt: number,
  text = 'nota',
): PageAnnotationRecord {
  return {
    contentHash,
    pageNumber,
    strokes: [],
    blocks: [
      {
        id: 'b1',
        kind: 'text',
        zone: 'right',
        x: 0.1,
        y: 0.1,
        width: 0.5,
        height: 0.2,
        text,
        createdAt: 1,
        updatedAt,
      },
    ],
    pdfAnchors: [],
    updatedAt,
  };
}

test('nextLogicalTimestamp é estritamente monotônico mesmo no mesmo milissegundo ou com relógio atrasado', () => {
  assert.equal(nextLogicalTimestamp(0, 1000), 1000);
  assert.equal(nextLogicalTimestamp(1000, 1000), 1001);
  assert.equal(nextLogicalTimestamp(1005, 1000), 1006);
  assert.equal(nextLogicalTimestamp(1000, 2000), 2000);
  assert.equal(nextLogicalTimestamp(Number.NaN, 1500), 1500);
});

test('PageAnnotationSyncQueue.flush não inclui em savedPages/savedRecords uma escrita ignorada como stale', async () => {
  const queue = new PageAnnotationSyncQueue();
  queue.markDirty(makeRecord('book-1', 2, 100, 'versao antiga'));

  const result = await queue.flush('book-1', async () => ({ applied: false }));
  assert.deepEqual(result.savedPages, []);
  assert.deepEqual(result.savedRecords, []);
  assert.deepEqual(result.failedPages, []);
  assert.deepEqual(result.remainingDirtyPages, []);
  assert.equal(queue.hasDirtyForBook('book-1'), false);
});

test('PageAnnotationSyncQueue.flush preserva revisão mais nova se edição ocorrer enquanto escrita stale retorna', async () => {
  const queue = new PageAnnotationSyncQueue();
  queue.markDirty(makeRecord('book-1', 2, 100, 'v1'));

  let resolvePersist!: (v: { applied: boolean }) => void;
  const persistPromise = new Promise<{ applied: boolean }>((r) => {
    resolvePersist = r;
  });

  const flushPromise = queue.flush('book-1', () => persistPromise);
  queue.markDirty(makeRecord('book-1', 2, 300, 'v2'));
  resolvePersist({ applied: false });

  const result = await flushPromise;
  assert.deepEqual(result.savedPages, []);
  assert.deepEqual(result.remainingDirtyPages, [2]);
  assert.equal(queue.isDirty('book-1', 2), true);
});
