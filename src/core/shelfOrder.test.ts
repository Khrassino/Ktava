import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bookShelfKey,
  classifyOrganizerDropZone,
  moveItemInOrder,
  orderBooksByList,
  orderShelfEntries,
  organizerShelfKey,
} from './shelfOrder.ts';

test('orderShelfEntries respects custom mixed order, drops stale keys, and appends new items', () => {
  const organizers = [
    { collection: { id: 'c1', name: 'A' }, books: [] },
    { collection: { id: 'c2', name: 'B' }, books: [] },
  ];
  const books = [
    { contentHash: 'h1', title: 'Book 1' },
    { contentHash: 'h2', title: 'Book 2' },
  ];

  const ordered = orderShelfEntries(organizers, books, [
    bookShelfKey('h2'),
    'org:deleted',
    organizerShelfKey('c2'),
    bookShelfKey('h1'),
  ]);

  assert.deepEqual(
    ordered.map((e) => e.key),
    ['book:h2', 'org:c2', 'book:h1', 'org:c1'],
  );
});

test('orderBooksByList orders books inside a collection and appends new ones', () => {
  const books = [
    { contentHash: 'a' },
    { contentHash: 'b' },
    { contentHash: 'c' },
  ];
  assert.deepEqual(
    orderBooksByList(books, ['c', 'missing', 'a']).map((b) => b.contentHash),
    ['c', 'a', 'b'],
  );
});

test('moveItemInOrder inserts source before or after target cleanly', () => {
  const keys = ['org:1', 'book:a', 'org:2', 'book:b'];
  assert.deepEqual(moveItemInOrder(keys, 'book:b', 'org:1', 'before'), [
    'book:b',
    'org:1',
    'book:a',
    'org:2',
  ]);
  assert.deepEqual(moveItemInOrder(keys, 'org:1', 'org:2', 'after'), [
    'book:a',
    'org:2',
    'org:1',
    'book:b',
  ]);
  assert.deepEqual(moveItemInOrder(keys, 'org:1', 'org:1', 'before'), keys);
});

test('classifyOrganizerDropZone separates reorder edges from center drop-inside zone', () => {
  assert.equal(classifyOrganizerDropZone(0.1, 'book'), 'insert-before');
  assert.equal(classifyOrganizerDropZone(0.5, 'book'), 'inside');
  assert.equal(classifyOrganizerDropZone(0.9, 'book'), 'insert-after');
  assert.equal(classifyOrganizerDropZone(0.45, 'organizer'), 'insert-before');
  assert.equal(classifyOrganizerDropZone(0.55, 'organizer'), 'insert-after');
});
