export type ShelfDropZone = 'insert-before' | 'inside' | 'insert-after';

export type ShelfEntry<TBook, TCollection> =
  | {
      kind: 'organizer';
      key: string;
      collection: TCollection;
      books: TBook[];
    }
  | {
      kind: 'book';
      key: string;
      book: TBook;
    };

export function organizerShelfKey(collectionId: string): string {
  return `org:${collectionId}`;
}

export function bookShelfKey(contentHash: string): string {
  return `book:${contentHash}`;
}

/**
 * Ordena organizadores e livros avulsos da estante principal preservando a
 * disposição personalizada salva pelo usuário. Novos itens aparecem ao final.
 */
export function orderShelfEntries<
  TBook extends { contentHash: string },
  TCollection extends { id: string },
>(
  organizers: Array<{ collection: TCollection; books: TBook[] }>,
  ungroupedBooks: TBook[],
  savedOrder?: string[],
): Array<ShelfEntry<TBook, TCollection>> {
  const byKey = new Map<string, ShelfEntry<TBook, TCollection>>();
  const defaultKeys: string[] = [];

  for (const org of organizers) {
    const key = organizerShelfKey(org.collection.id);
    byKey.set(key, {
      kind: 'organizer',
      key,
      collection: org.collection,
      books: org.books,
    });
    defaultKeys.push(key);
  }

  for (const book of ungroupedBooks) {
    const key = bookShelfKey(book.contentHash);
    byKey.set(key, {
      kind: 'book',
      key,
      book,
    });
    defaultKeys.push(key);
  }

  const ordered: Array<ShelfEntry<TBook, TCollection>> = [];
  const used = new Set<string>();

  if (Array.isArray(savedOrder)) {
    for (const key of savedOrder) {
      if (used.has(key)) continue;
      const entry = byKey.get(key);
      if (entry) {
        ordered.push(entry);
        used.add(key);
      }
    }
  }

  for (const key of defaultKeys) {
    if (used.has(key)) continue;
    const entry = byKey.get(key);
    if (entry) {
      ordered.push(entry);
      used.add(key);
    }
  }

  return ordered;
}

/**
 * Ordena livros dentro de um organizador específico preservando ordem manual.
 */
export function orderBooksByList<TBook extends { contentHash: string }>(
  books: TBook[],
  savedOrder?: string[],
): TBook[] {
  if (!Array.isArray(savedOrder) || savedOrder.length === 0) {
    return books;
  }
  const byHash = new Map<string, TBook>();
  for (const b of books) byHash.set(b.contentHash, b);

  const ordered: TBook[] = [];
  const used = new Set<string>();
  for (const hash of savedOrder) {
    if (used.has(hash)) continue;
    const book = byHash.get(hash);
    if (book) {
      ordered.push(book);
      used.add(hash);
    }
  }
  for (const b of books) {
    if (!used.has(b.contentHash)) {
      ordered.push(b);
    }
  }
  return ordered;
}

/**
 * Move `sourceKey` para imediatamente antes ou depois de `targetKey`.
 */
export function moveItemInOrder(
  currentKeys: string[],
  sourceKey: string,
  targetKey: string,
  placement: 'before' | 'after',
): string[] {
  if (sourceKey === targetKey) return currentKeys;
  if (!currentKeys.includes(sourceKey) || !currentKeys.includes(targetKey)) {
    return currentKeys;
  }
  const withoutSource = currentKeys.filter((k) => k !== sourceKey);
  const targetIdx = withoutSource.indexOf(targetKey);
  if (targetIdx === -1) return currentKeys;
  const insertAt = placement === 'before' ? targetIdx : targetIdx + 1;
  const next = [...withoutSource];
  next.splice(insertAt, 0, sourceKey);
  return next;
}

/**
 * Decide se passar um item arrastado sobre um organizador indica reordenar
 * (bordas laterais) ou guardar o livro dentro dele (centro).
 */
export function classifyOrganizerDropZone(
  relativeX: number,
  draggingKind: 'book' | 'organizer',
): ShelfDropZone {
  if (draggingKind === 'organizer') {
    return relativeX < 0.5 ? 'insert-before' : 'insert-after';
  }
  if (relativeX < 0.22) return 'insert-before';
  if (relativeX > 0.78) return 'insert-after';
  return 'inside';
}
