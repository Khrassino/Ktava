import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMergedOutline, flattenOutlineIds } from './outline';
import type { ManualOutlineItem, OutlineNode } from '../types/ktava';

test('buildMergedOutline applies non-destructive renames and nests manual bookmarks cleanly', () => {
  const pdfOutline: OutlineNode[] = [
    {
      id: 'pdf:0',
      title: 'Cap. 1',
      pageNumber: 3,
      children: [
        {
          id: 'pdf:0.0',
          title: 'Seção A',
          pageNumber: 5,
          children: [],
        },
      ],
    },
  ];

  const manual: ManualOutlineItem[] = [
    {
      id: 'man-1',
      title: 'Nota sobre לֵב',
      pageNumber: 6,
      parentId: 'pdf:0',
      createdAt: 100,
    },
    {
      id: 'man-2',
      title: 'Apêndice Grego',
      pageNumber: 40,
      parentId: null,
      createdAt: 200,
    },
  ];

  const merged = buildMergedOutline(
    pdfOutline,
    { 'pdf:0': 'Capítulo Primeiro — Revisado' },
    manual,
  );

  assert.equal(merged.length, 2);
  assert.equal(merged[0].title, 'Capítulo Primeiro — Revisado');
  assert.equal(merged[0].children.length, 2);
  assert.equal(merged[0].children[1].title, 'Nota sobre לֵב');
  assert.equal(merged[0].children[1].isManual, true);
  assert.equal(merged[1].title, 'Apêndice Grego');
  assert.deepEqual(flattenOutlineIds(merged), [
    'pdf:0',
    'pdf:0.0',
    'man-1',
    'man-2',
  ]);
});
