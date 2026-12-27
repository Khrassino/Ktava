import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeUniqueLinks } from '../core/annotationIntegrity.ts';
import {
  mergeLoadedPages,
  PageAnnotationSyncQueue,
  WorkspaceLinksSyncQueue,
} from '../core/annotationSync.ts';
import { removeLinksForEndpoint } from '../core/blocksAndLinks.ts';
import type { AssetRecord, LinkRecord, PageAnnotationRecord } from '../types/ktava';
import {
  createDeferred,
  createIsolatedIdbHarness,
  makeAnchor,
  makeAsset,
  makeBlock,
  makeBook,
  makeLink,
  makePageAnnotation,
  makeStroke,
  rawGetAllFromStore,
  rawGetPageAnnotation,
} from './testHelpers.ts';

/**
 * Casos A, B1, B2 e C agora exercitam diretamente o coordenador real de
 * produção (`src/core/annotationSync.ts`) sobre `src/storage/db.ts` +
 * `fake-indexeddb`.
 *
 * Os 5 testes de integridade ao final permanecem reproduzindo os defeitos
 * ainda previstos para as Etapas 5/6.
 */

// ============================================================================
// Caso A — Falha de leitura não vira página vazia e bloqueia sobrescrita
// ============================================================================

test('Caso A: falha de leitura em loadPageAnnotation bloqueia edição e preserva anotações existentes', async () => {
  const harness = createIsolatedIdbHarness();
  harness.install();
  try {
    const db = await harness.loadFreshDbModule();
    const bookHash = 'book-case-a';
    await db.saveBook(makeBook(bookHash));
    await db.savePageAnnotation(
      makePageAnnotation(bookHash, 1, {
        strokes: [makeStroke('s-existing-1'), makeStroke('s-existing-2')],
        blocks: [makeBlock('b-existing', { text: 'Anotação importante do usuário' })],
        pdfAnchors: [makeAnchor('a-existing', 1)],
      }),
    );

    // Injeta falha transitória apenas na próxima leitura de pageAnnotations
    const conn = harness.trackedConnections[0];
    const origTx = conn.transaction.bind(conn);
    let failReadOnce = true;
    conn.transaction = ((storeNames: string | Iterable<string>, mode?: IDBTransactionMode) => {
      const tx = origTx(storeNames, mode);
      const origObjectStore = tx.objectStore.bind(tx);
      tx.objectStore = ((name: string) => {
        const store = origObjectStore(name);
        if (name === 'pageAnnotations' && mode === 'readonly' && failReadOnce) {
          failReadOnce = false;
          store.get = () => {
            const fakeReq = {
              result: undefined,
              error: new DOMException('Erro transitório de leitura', 'UnknownError'),
              onsuccess: null as ((ev: Event) => unknown) | null,
              onerror: null as ((ev: Event) => unknown) | null,
            } as unknown as IDBRequest;
            queueMicrotask(() => fakeReq.onerror?.(new Event('error')));
            return fakeReq;
          };
        }
        return store;
      }) as typeof tx.objectStore;
      return tx;
    }) as typeof conn.transaction;

    const failedLoadPages = new Set<number>();
    const queue = new PageAnnotationSyncQueue();
    const cache: Record<number, PageAnnotationRecord> = {};
    const loaded: Record<number, PageAnnotationRecord> = {};

    try {
      loaded[1] = await db.loadPageAnnotation(bookHash, 1);
    } catch {
      failedLoadPages.add(1);
    }

    const { merged } = mergeLoadedPages(
      cache,
      loaded,
      queue.getDirtyPageNumbers(bookHash),
      failedLoadPages,
    );

    // Página com falha de leitura não entra no cache como vazia
    assert.equal(1 in merged, false);
    assert.equal(failedLoadPages.has(1), true);

    // Guarda de edição igual ao ReaderPane: mutação é bloqueada se página falhou
    if (!failedLoadPages.has(1)) {
      const next = makePageAnnotation(bookHash, 1, {
        strokes: [makeStroke('s-new')],
        updatedAt: 1_700_000_002_000,
      });
      queue.markDirty(next);
      await queue.flush(bookHash, db.savePageAnnotation);
    }

    const persisted = await rawGetPageAnnotation(harness.factory, bookHash, 1);
    assert.ok(persisted);
    assert.equal(persisted.blocks.length, 1);
    assert.equal(persisted.blocks[0].id, 'b-existing');
    assert.deepEqual(
      persisted.strokes.map((s) => s.id),
      ['s-existing-1', 's-existing-2'],
    );
    assert.equal(persisted.pdfAnchors[0].id, 'a-existing');
  } finally {
    harness.restore();
  }
});

// ============================================================================
// Caso B — Salvamentos concorrentes e lost update (coordenador real)
// ============================================================================

test('Caso B1: segunda edição feita durante salvamento em andamento permanece na fila dirty e é persistida', async () => {
  const harness = createIsolatedIdbHarness();
  harness.install();
  try {
    const db = await harness.loadFreshDbModule();
    const bookHash = 'book-case-b1';
    const queue = new PageAnnotationSyncQueue();

    queue.markDirty(
      makePageAnnotation(bookHash, 1, {
        blocks: [makeBlock('b1', { text: 'Edição 1' })],
        updatedAt: 1_000,
      }),
    );

    const firstWriteGate = createDeferred<void>();
    const firstWriteStarted = createDeferred<void>();
    let callCount = 0;

    const saveWithGate = async (rec: PageAnnotationRecord) => {
      callCount += 1;
      if (callCount === 1) {
        firstWriteStarted.resolve();
        await firstWriteGate.promise;
      }
      await db.savePageAnnotation(rec);
    };

    const flush1 = queue.flush(bookHash, saveWithGate);
    await firstWriteStarted.promise;

    // Edição 2 chega enquanto Edição 1 está em voo
    queue.markDirty(
      makePageAnnotation(bookHash, 1, {
        blocks: [makeBlock('b1', { text: 'Edição 2 (mais recente)' })],
        updatedAt: 2_000,
      }),
    );

    firstWriteGate.resolve();
    const result1 = await flush1;

    assert.equal(queue.isDirty(bookHash, 1), true);
    assert.deepEqual(result1.remainingDirtyPages, [1]);

    const result2 = await queue.flush(bookHash, saveWithGate);
    assert.deepEqual(result2.remainingDirtyPages, []);
    assert.equal(queue.hasDirtyForBook(bookHash), false);

    const persisted = await rawGetPageAnnotation(harness.factory, bookHash, 1);
    assert.ok(persisted);
    assert.equal(persisted.blocks[0].text, 'Edição 2 (mais recente)');
    assert.equal(persisted.updatedAt, 2_000);
  } finally {
    harness.restore();
  }
});

test('Caso B2: salvamento lento de link não descarta atualização V2 nem ressuscita exclusão posterior', async () => {
  const harness = createIsolatedIdbHarness();
  harness.install();
  try {
    const db = await harness.loadFreshDbModule();
    const queue = new WorkspaceLinksSyncQueue();

    const linkV1 = makeLink('l-race', 'book-a', 'b1', 'book-a', 'a1', {
      label: 'V1',
      updatedAt: 1_000,
    });
    const linkV2 = makeLink('l-race', 'book-a', 'b1', 'book-a', 'a1', {
      label: 'V2',
      updatedAt: 2_000,
    });

    queue.stageUpsert(linkV1);

    const gate = createDeferred<void>();
    const started = createDeferred<void>();
    let first = true;

    const saveWithGate = async (link: LinkRecord) => {
      if (first) {
        first = false;
        started.resolve();
        await gate.promise;
      }
      await db.saveLink(link);
    };

    const flush1 = queue.flush(saveWithGate, db.deleteLink);
    await started.promise;

    // Edição V2 ocorre enquanto V1 está em andamento
    queue.stageUpsert(linkV2);

    gate.resolve();
    const res1 = await flush1;

    assert.equal(queue.isUpsertDirty('l-race'), true);
    assert.equal(res1.remainingDirtyCount, 1);

    await queue.flush(saveWithGate, db.deleteLink);
    let persisted = await rawGetAllFromStore<LinkRecord>(harness.factory, 'links');
    assert.equal(persisted.length, 1);
    assert.equal(persisted[0].label, 'V2');

    // Corrida save × delete: delete durante save V3 não pode ressuscitar o link
    const linkV3 = makeLink('l-race', 'book-a', 'b1', 'book-a', 'a1', {
      label: 'V3',
      updatedAt: 3_000,
    });
    queue.stageUpsert(linkV3);
    const gateDelete = createDeferred<void>();
    const startedV3 = createDeferred<void>();
    const saveV3 = async (link: LinkRecord) => {
      startedV3.resolve();
      await gateDelete.promise;
      await db.saveLink(link);
    };
    const flushV3 = queue.flush(saveV3, db.deleteLink);
    await startedV3.promise;
    queue.stageDelete('l-race');
    gateDelete.resolve();
    await flushV3;

    assert.equal(queue.isDeleteDirty('l-race'), true);
    await queue.flush(db.saveLink, db.deleteLink);
    persisted = await rawGetAllFromStore<LinkRecord>(harness.factory, 'links');
    assert.equal(persisted.length, 0);
  } finally {
    harness.restore();
  }
});

// ============================================================================
// Caso C — Leitura assíncrona não sobrescreve estado recente (mergeLoadedPages)
// ============================================================================

test('Caso C: leitura assíncrona atrasada não sobrescreve anotação criada em memória', async () => {
  const harness = createIsolatedIdbHarness();
  harness.install();
  try {
    const db = await harness.loadFreshDbModule();
    const bookHash = 'book-case-c';

    await db.savePageAnnotation(
      makePageAnnotation(bookHash, 1, {
        strokes: [makeStroke('s-old-db')],
        updatedAt: 1_000,
      }),
    );

    const queue = new PageAnnotationSyncQueue();
    let cache: Record<number, PageAnnotationRecord> = {};

    const readGate = createDeferred<void>();
    const readStarted = createDeferred<void>();

    const loadTask = (async () => {
      const loaded: Record<number, PageAnnotationRecord> = {};
      if (!cache[1]) {
        const rec = await db.loadPageAnnotation(bookHash, 1);
        readStarted.resolve();
        await readGate.promise;
        loaded[1] = rec;
      }

      const { merged } = mergeLoadedPages(
        cache,
        loaded,
        queue.getDirtyPageNumbers(bookHash),
      );
      cache = merged;
    })();

    await readStarted.promise;

    // Nova anotação é criada em memória enquanto a leitura antiga ainda está em voo
    const freshInMemory = makePageAnnotation(bookHash, 1, {
      strokes: [makeStroke('s-old-db'), makeStroke('s-fresh-mem')],
      blocks: [makeBlock('b-fresh-mem', { text: 'Criado durante leitura' })],
      updatedAt: 2_000,
    });
    cache = { ...cache, 1: freshInMemory };
    queue.markDirty(freshInMemory);

    readGate.resolve();
    await loadTask;

    await queue.flush(bookHash, db.savePageAnnotation);
    const persisted = await rawGetPageAnnotation(harness.factory, bookHash, 1);

    assert.ok(persisted);
    assert.equal(persisted.blocks.length, 1);
    assert.equal(persisted.blocks[0].id, 'b-fresh-mem');
    assert.deepEqual(
      persisted.strokes.map((s) => s.id),
      ['s-old-db', 's-fresh-mem'],
    );
  } finally {
    harness.restore();
  }
});

test('Etapa 3: falha de escrita mantém página dirty para nova tentativa sem perda silenciosa', async () => {
  const harness = createIsolatedIdbHarness();
  harness.install();
  try {
    const db = await harness.loadFreshDbModule();
    const bookHash = 'book-retry';
    const queue = new PageAnnotationSyncQueue();
    queue.markDirty(
      makePageAnnotation(bookHash, 2, {
        blocks: [makeBlock('b-retry', { text: 'Preservar após erro' })],
        updatedAt: 5_000,
      }),
    );

    let failOnce = true;
    const result1 = await queue.flush(bookHash, async (rec) => {
      if (failOnce) {
        failOnce = false;
        throw new DOMException('Cota excedida', 'QuotaExceededError');
      }
      await db.savePageAnnotation(rec);
    });

    assert.deepEqual(result1.failedPages, [2]);
    assert.equal(queue.isDirty(bookHash, 2), true);

    const result2 = await queue.flush(bookHash, db.savePageAnnotation);
    assert.deepEqual(result2.failedPages, []);
    assert.deepEqual(result2.savedPages, [2]);
    assert.equal(queue.hasDirtyForBook(bookHash), false);

    const persisted = await rawGetPageAnnotation(harness.factory, bookHash, 2);
    assert.equal(persisted?.blocks[0].text, 'Preservar após erro');
  } finally {
    harness.restore();
  }
});

// ============================================================================
// Integridade entre estruturas — Etapa 6 (exclusão atômica, rollback, GC e âncoras tardias)
// ============================================================================

test('Etapa 6: excluir bloco mesmo com bookLinksRef vazio carrega links do IDB e remove em cascata', async () => {
  const harness = createIsolatedIdbHarness();
  harness.install();
  try {
    const db = await harness.loadFreshDbModule();
    const bookHash = 'book-int-1';
    await db.saveBook(makeBook(bookHash));
    await db.savePageAnnotation(
      makePageAnnotation(bookHash, 1, {
        blocks: [makeBlock('blk-1')],
        pdfAnchors: [makeAnchor('anc-1', 1)],
      }),
    );
    await db.saveLink(makeLink('lnk-1', bookHash, 'blk-1', bookHash, 'anc-1'));

    // Espelho do fluxo real em ReaderPane.deleteEndpointAtomically:
    // mesmo que bookLinksRef ainda esteja vazio, consulta loadLinksForBook antes da exclusão
    const bookLinksRef = { current: [] as LinkRecord[] };
    const dbLinks = await db.loadLinksForBook(bookHash);
    const allLinks = mergeUniqueLinks(dbLinks, bookLinksRef.current);
    const { removed } = removeLinksForEndpoint(
      allLinks,
      bookHash,
      'block',
      'blk-1',
    );

    await db.savePageAnnotationWithLinks(
      makePageAnnotation(bookHash, 1, {
        blocks: [],
        pdfAnchors: [makeAnchor('anc-1', 1)],
        updatedAt: Date.now() + 10,
      }),
      [],
      removed.map((l) => l.id),
    );

    const remainingLinks = await rawGetAllFromStore<LinkRecord>(harness.factory, 'links');
    assert.equal(remainingLinks.length, 0);
  } finally {
    harness.restore();
  }
});

test('Etapa 6: falha parcial na exclusão de bloco e link faz rollback atômico via savePageAnnotationWithLinks', async () => {
  const harness = createIsolatedIdbHarness();
  harness.install();
  try {
    const db = await harness.loadFreshDbModule();
    const bookHash = 'book-int-2';
    await db.saveBook(makeBook(bookHash));
    await db.savePageAnnotation(
      makePageAnnotation(bookHash, 1, {
        blocks: [makeBlock('blk-1')],
        pdfAnchors: [makeAnchor('anc-1', 1)],
        updatedAt: 100,
      }),
    );
    const link = makeLink('lnk-partial', bookHash, 'blk-1', bookHash, 'anc-1');
    await db.saveLink(link);

    const conn = harness.trackedConnections[0];
    const origTx = conn.transaction.bind(conn);
    conn.transaction = ((storeNames: string | Iterable<string>, mode?: IDBTransactionMode) => {
      const tx = origTx(storeNames, mode);
      const origObjectStore = tx.objectStore.bind(tx);
      tx.objectStore = ((name: string) => {
        const store = origObjectStore(name);
        if (name === 'links' && mode === 'readwrite') {
          store.delete = () => {
            tx.abort();
            throw new DOMException('Falha ao excluir link', 'AbortError');
          };
        }
        return store;
      }) as typeof tx.objectStore;
      return tx;
    }) as typeof conn.transaction;

    await assert.rejects(() =>
      db.savePageAnnotationWithLinks(
        makePageAnnotation(bookHash, 1, {
          blocks: [],
          pdfAnchors: [makeAnchor('anc-1', 1)],
          updatedAt: 200,
        }),
        [],
        [link.id],
      ),
    );

    const persistedPage = await rawGetPageAnnotation(harness.factory, bookHash, 1);
    const remainingLinks = await rawGetAllFromStore<LinkRecord>(harness.factory, 'links');
    assert.equal(Boolean(persistedPage?.blocks.some((b) => b.id === 'blk-1')), true);
    assert.equal(remainingLinks.length, 1);
  } finally {
    harness.restore();
  }
});

test('Etapa 6: falha ao gravar bloco de recorte reverte o AssetRecord atomicamente', async () => {
  const harness = createIsolatedIdbHarness();
  harness.install();
  try {
    const db = await harness.loadFreshDbModule();
    const bookHash = 'book-int-3';
    await db.saveBook(makeBook(bookHash));

    const conn = harness.trackedConnections[0];
    const origTx = conn.transaction.bind(conn);
    conn.transaction = ((storeNames: string | Iterable<string>, mode?: IDBTransactionMode) => {
      const tx = origTx(storeNames, mode);
      const origObjectStore = tx.objectStore.bind(tx);
      tx.objectStore = ((name: string) => {
        const store = origObjectStore(name);
        if (name === 'pageAnnotations' && mode === 'readwrite') {
          store.put = () => {
            tx.abort();
            throw new DOMException('Falha ao salvar bloco', 'QuotaExceededError');
          };
        }
        return store;
      }) as typeof tx.objectStore;
      return tx;
    }) as typeof conn.transaction;

    await assert.rejects(() =>
      db.savePageAnnotationWithAsset(
        makePageAnnotation(bookHash, 1, {
          blocks: [makeBlock('blk-clip', { kind: 'clip', assetId: 'orphan-asset-1' })],
          updatedAt: 100,
        }),
        makeAsset('orphan-asset-1'),
      ),
    );

    const allAssets = await rawGetAllFromStore<AssetRecord>(harness.factory, 'assets');
    assert.equal(allAssets.length, 0);
  } finally {
    harness.restore();
  }
});

test('Etapa 6: deleteUnreferencedAssets remove asset órfão mas protege assets ainda no undo/redo ou em uso', async () => {
  const harness = createIsolatedIdbHarness();
  harness.install();
  try {
    const db = await harness.loadFreshDbModule();
    const bookHash = 'book-int-4';
    await db.saveBook(makeBook(bookHash));
    await db.saveAsset(makeAsset('asset-clip-delete'));
    await db.saveAsset(makeAsset('asset-still-undo'));
    await db.saveAsset(makeAsset('asset-still-used'));
    await db.savePageAnnotation(
      makePageAnnotation(bookHash, 1, {
        blocks: [
          makeBlock('blk-clip-del', { kind: 'clip', assetId: 'asset-clip-delete' }),
          makeBlock('blk-clip-used', { kind: 'clip', assetId: 'asset-still-used' }),
        ],
        updatedAt: 100,
      }),
    );

    // Exclui blk-clip-del da página persistida
    await db.savePageAnnotation(
      makePageAnnotation(bookHash, 1, {
        blocks: [makeBlock('blk-clip-used', { kind: 'clip', assetId: 'asset-still-used' })],
        updatedAt: 200,
      }),
    );

    // Enquanto protegido pelo undo, asset-still-undo é preservado
    const deletedFirstPass = await db.deleteUnreferencedAssets(
      ['asset-clip-delete', 'asset-still-undo', 'asset-still-used'],
      new Set(['asset-still-undo']),
    );
    assert.deepEqual(deletedFirstPass, ['asset-clip-delete']);

    // Quando sai do undo (ex.: troca de livro/descarte), pode ser coletado com segurança
    const deletedSecondPass = await db.deleteUnreferencedAssets(
      ['asset-still-undo', 'asset-still-used'],
      new Set(),
    );
    assert.deepEqual(deletedSecondPass, ['asset-still-undo']);

    const remainingAssets = await rawGetAllFromStore<AssetRecord>(harness.factory, 'assets');
    assert.deepEqual(
      remainingAssets.map((a) => a.id),
      ['asset-still-used'],
    );
  } finally {
    harness.restore();
  }
});

test('Etapa 6: âncoras pendentes só são persistidas junto com o link via saveLinkWithAnchors (sem órfãos ao cancelar)', async () => {
  const harness = createIsolatedIdbHarness();
  harness.install();
  try {
    const db = await harness.loadFreshDbModule();
    const bookHash = 'book-int-5';
    await db.saveBook(makeBook(bookHash));

    // 1. Cancelamento: âncora pendente fica só em memória (não gravada no IDB)
    const pendingAnchor = makeAnchor('anc-pending-1', 1);
    const beforeCancel = await rawGetPageAnnotation(harness.factory, bookHash, 1);
    assert.equal(beforeCancel, undefined);

    // 2. Confirmação: grava link e âncora pendente atomicamente em saveLinkWithAnchors
    const newLink = makeLink('lnk-atomic-1', bookHash, 'blk-src', bookHash, pendingAnchor.id);
    const updatedPages = await db.saveLinkWithAnchors(newLink, [
      { contentHash: bookHash, pageNumber: 1, anchor: pendingAnchor },
    ]);
    assert.equal(updatedPages.length, 1);
    assert.equal(
      updatedPages[0].pdfAnchors.some((a) => a.id === pendingAnchor.id),
      true,
    );

    const persisted = await rawGetPageAnnotation(harness.factory, bookHash, 1);
    const links = await rawGetAllFromStore<LinkRecord>(harness.factory, 'links');
    assert.equal(links.length, 1);
    assert.equal(persisted?.pdfAnchors.some((a) => a.id === pendingAnchor.id), true);

    // 3. Falha na gravação do link não deixa âncora órfã
    const badAnchor = makeAnchor('anc-rollback-1', 1);
    const conn = harness.trackedConnections[0];
    const origTx = conn.transaction.bind(conn);
    conn.transaction = ((storeNames: string | Iterable<string>, mode?: IDBTransactionMode) => {
      const tx = origTx(storeNames, mode);
      const origObjectStore = tx.objectStore.bind(tx);
      tx.objectStore = ((name: string) => {
        const store = origObjectStore(name);
        if (name === 'links' && mode === 'readwrite') {
          store.put = () => {
            tx.abort();
            throw new DOMException('Falha ao gravar link', 'AbortError');
          };
        }
        return store;
      }) as typeof tx.objectStore;
      return tx;
    }) as typeof conn.transaction;

    await assert.rejects(() =>
      db.saveLinkWithAnchors(
        makeLink('lnk-fail', bookHash, 'blk-src', bookHash, badAnchor.id),
        [{ contentHash: bookHash, pageNumber: 1, anchor: badAnchor }],
      ),
    );

    const afterRollback = await rawGetPageAnnotation(harness.factory, bookHash, 1);
    assert.equal(
      afterRollback?.pdfAnchors.some((a) => a.id === badAnchor.id),
      false,
    );
  } finally {
    harness.restore();
  }
});

test('Auditoria P1: escrita stale em savePageAnnotationWithLinks não altera links', async () => {
  const harness = createIsolatedIdbHarness();
  harness.install();
  try {
    const db = await harness.loadFreshDbModule();
    const bookHash = 'book-stale-links';
    await db.saveBook(makeBook(bookHash));
    await db.savePageAnnotation(
      makePageAnnotation(bookHash, 1, {
        blocks: [makeBlock('blk-keep')],
        pdfAnchors: [makeAnchor('anc-keep', 1)],
        updatedAt: 5_000,
      }),
    );
    const existingLink = makeLink('lnk-keep', bookHash, 'blk-keep', bookHash, 'anc-keep');
    await db.saveLink(existingLink);

    const extraLink = makeLink('lnk-stale-add', bookHash, 'blk-keep', bookHash, 'anc-keep');
    const result = await db.savePageAnnotationWithLinks(
      makePageAnnotation(bookHash, 1, {
        blocks: [],
        pdfAnchors: [makeAnchor('anc-keep', 1)],
        updatedAt: 4_000,
      }),
      [extraLink],
      [existingLink.id],
    );

    assert.equal(result.applied, false);
    const page = await rawGetPageAnnotation(harness.factory, bookHash, 1);
    const links = await rawGetAllFromStore<LinkRecord>(harness.factory, 'links');
    assert.equal(page?.blocks.length, 1);
    assert.equal(page?.updatedAt, 5_000);
    assert.deepEqual(
      links.map((l) => l.id),
      ['lnk-keep'],
    );
  } finally {
    harness.restore();
  }
});

test('Auditoria P1: escrita stale em savePageAnnotationWithAsset não cria asset órfão', async () => {
  const harness = createIsolatedIdbHarness();
  harness.install();
  try {
    const db = await harness.loadFreshDbModule();
    const bookHash = 'book-stale-asset';
    await db.saveBook(makeBook(bookHash));
    await db.savePageAnnotation(
      makePageAnnotation(bookHash, 1, {
        blocks: [makeBlock('blk-newer')],
        updatedAt: 5_000,
      }),
    );

    const result = await db.savePageAnnotationWithAsset(
      makePageAnnotation(bookHash, 1, {
        blocks: [
          makeBlock('blk-newer'),
          makeBlock('blk-stale-clip', { kind: 'clip', assetId: 'ast-stale-orphan' }),
        ],
        updatedAt: 4_000,
      }),
      makeAsset('ast-stale-orphan'),
    );

    assert.equal(result.applied, false);
    const assets = await rawGetAllFromStore<AssetRecord>(harness.factory, 'assets');
    assert.equal(assets.length, 0);
    const page = await rawGetPageAnnotation(harness.factory, bookHash, 1);
    assert.equal(page?.blocks.length, 1);
    assert.equal(page?.updatedAt, 5_000);
  } finally {
    harness.restore();
  }
});

test('Auditoria P0: flush prévio antes de saveLinkWithAnchors preserva edições sujas e anexa âncora', async () => {
  const harness = createIsolatedIdbHarness();
  harness.install();
  try {
    const db = await harness.loadFreshDbModule();
    const bookHash = 'book-flush-before-link';
    await db.saveBook(makeBook(bookHash));
    await db.savePageAnnotation(
      makePageAnnotation(bookHash, 1, {
        strokes: [makeStroke('s-initial')],
        updatedAt: 1_000,
      }),
    );

    // Simula edição suja feita em memória (ainda não persistida) com timestamp monotônico
    const queue = new PageAnnotationSyncQueue();
    const dirtyEdit = makePageAnnotation(bookHash, 1, {
      strokes: [makeStroke('s-initial'), makeStroke('s-dirty-new')],
      blocks: [makeBlock('blk-dirty', { text: 'Texto recém-digitado' })],
      updatedAt: 2_000,
    });
    queue.markDirty(dirtyEdit);

    // Fluxo corrigido de handleConfirmLinkCreation: flush ANTES de saveLinkWithAnchors
    const flushRes = await queue.flush(bookHash, db.savePageAnnotationWithStatus);
    assert.deepEqual(flushRes.savedPages, [1]);
    assert.equal(queue.hasDirtyForBook(bookHash), false);

    const anchor = makeAnchor('anc-new', 1);
    const link = makeLink('lnk-new', bookHash, 'blk-dirty', bookHash, anchor.id);
    const updatedPages = await db.saveLinkWithAnchors(link, [
      { contentHash: bookHash, pageNumber: 1, anchor },
    ]);

    assert.equal(updatedPages.length, 1);
    const persisted = await rawGetPageAnnotation(harness.factory, bookHash, 1);
    assert.equal(persisted?.strokes.length, 2);
    assert.equal(persisted?.blocks[0].text, 'Texto recém-digitado');
    assert.equal(persisted?.pdfAnchors.some((a) => a.id === 'anc-new'), true);
    const links = await rawGetAllFromStore<LinkRecord>(harness.factory, 'links');
    assert.equal(links.length, 1);
  } finally {
    harness.restore();
  }
});

test('Auditoria P0: deleteUnreferencedAssets após flush de Undo preserva asset restaurado', async () => {
  const harness = createIsolatedIdbHarness();
  harness.install();
  try {
    const db = await harness.loadFreshDbModule();
    const bookHash = 'book-undo-gc';
    await db.saveBook(makeBook(bookHash));
    await db.saveAsset(makeAsset('ast-undo-keep'));
    await db.savePageAnnotation(
      makePageAnnotation(bookHash, 1, {
        blocks: [],
        pdfAnchors: [makeAnchor('a-temp', 1)],
        updatedAt: 2_000,
      }),
    );

    // Undo restaurou o bloco com ast-undo-keep apenas em memória (dirty)
    const queue = new PageAnnotationSyncQueue();
    queue.markDirty(
      makePageAnnotation(bookHash, 1, {
        blocks: [makeBlock('blk-restored', { kind: 'clip', assetId: 'ast-undo-keep' })],
        updatedAt: 3_000,
      }),
    );

    // Fluxo corrigido de troca de livro/unmount: flush primeiro, GC depois
    const flushRes = await queue.flush(bookHash, db.savePageAnnotationWithStatus);
    assert.equal(flushRes.failedPages.length, 0);
    assert.equal(flushRes.remainingDirtyPages.length, 0);

    const deleted = await db.deleteUnreferencedAssets(['ast-undo-keep'], new Set());
    assert.deepEqual(deleted, []);

    const remainingAssets = await rawGetAllFromStore<AssetRecord>(harness.factory, 'assets');
    assert.deepEqual(
      remainingAssets.map((a) => a.id),
      ['ast-undo-keep'],
    );
  } finally {
    harness.restore();
  }
});
