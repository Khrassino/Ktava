import assert from 'node:assert/strict';
import test from 'node:test';
import {
  KTAVA_DB_NAME,
  KTAVA_DB_VERSION,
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
  withMockedNow,
} from './testHelpers.ts';
import type {
  AssetRecord,
  LinkRecord,
  PageAnnotationRecord,
} from '../types/ktava';

// ============================================================================
// 1. Testes da camada de persistência (src/storage/db.ts)
// ============================================================================

test('db: cria, recupera, atualiza e remove PageAnnotationRecord (incluindo página vazia)', async () => {
  const harness = createIsolatedIdbHarness();
  harness.install();
  try {
    const db = await harness.loadFreshDbModule();

    // Página ausente retorna estrutura vazia padrão (updatedAt: 0)
    const missing = await db.loadPageAnnotation('book-a', 1);
    assert.equal(missing.contentHash, 'book-a');
    assert.equal(missing.pageNumber, 1);
    assert.deepEqual(missing.strokes, []);
    assert.deepEqual(missing.blocks, []);
    assert.deepEqual(missing.pdfAnchors, []);
    assert.equal(missing.updatedAt, 0);

    // Criação
    const created = makePageAnnotation('book-a', 1, {
      strokes: [makeStroke('s1')],
      blocks: [makeBlock('b1', { text: 'Nota inicial' })],
      pdfAnchors: [makeAnchor('a1', 1)],
    });
    await db.savePageAnnotation(created);

    const loaded = await db.loadPageAnnotation('book-a', 1);
    assert.equal(loaded.strokes.length, 1);
    assert.equal(loaded.strokes[0].id, 's1');
    assert.equal(loaded.blocks.length, 1);
    assert.equal(loaded.blocks[0].text, 'Nota inicial');
    assert.equal(loaded.pdfAnchors.length, 1);
    assert.equal(loaded.pdfAnchors[0].id, 'a1');

    // Atualização
    const updated = makePageAnnotation('book-a', 1, {
      strokes: [makeStroke('s1'), makeStroke('s2')],
      blocks: [makeBlock('b1', { text: 'Nota editada' })],
      pdfAnchors: [],
    });
    await db.savePageAnnotation(updated);

    const reloaded = await db.loadPageAnnotation('book-a', 1);
    assert.equal(reloaded.strokes.length, 2);
    assert.equal(reloaded.blocks[0].text, 'Nota editada');
    assert.equal(reloaded.pdfAnchors.length, 0);

    // Página vazia é excluída fisicamente da store pageAnnotations
    await db.savePageAnnotation(makePageAnnotation('book-a', 1));
    const raw = await rawGetPageAnnotation(harness.factory, 'book-a', 1);
    assert.equal(raw, undefined);
  } finally {
    harness.restore();
  }
});

test('db: carrega todas as anotações de um livro via índice byBook', async () => {
  const harness = createIsolatedIdbHarness();
  harness.install();
  try {
    const db = await harness.loadFreshDbModule();
    await db.savePageAnnotation(
      makePageAnnotation('book-a', 1, { strokes: [makeStroke('s1')] }),
    );
    await db.savePageAnnotation(
      makePageAnnotation('book-a', 3, { blocks: [makeBlock('b3')] }),
    );
    await db.savePageAnnotation(
      makePageAnnotation('book-b', 2, { strokes: [makeStroke('s2')] }),
    );

    const mapA = await db.loadAllPageAnnotationsForBook('book-a');
    assert.deepEqual(Object.keys(mapA).sort(), ['1', '3']);
    assert.equal(mapA[1].strokes[0].id, 's1');
    assert.equal(mapA[3].blocks[0].id, 'b3');

    const all = await db.loadAllPageAnnotations();
    assert.equal(all.length, 3);
  } finally {
    harness.restore();
  }
});

test('db: persiste, consulta por livro (sem duplicar self-links), sincroniza e remove links', async () => {
  const harness = createIsolatedIdbHarness();
  harness.install();
  try {
    const db = await harness.loadFreshDbModule();

    const intra = makeLink('l-intra', 'book-a', 'b1', 'book-a', 'a1', {
      label: 'Interno',
    });
    const cross = makeLink('l-cross', 'book-a', 'b2', 'book-b', 'a2', {
      label: 'Entre livros',
    });
    const other = makeLink('l-other', 'book-c', 'b3', 'book-d', 'a3');

    await db.saveLink(intra);
    await db.saveLink(cross);
    await db.saveLink(other);

    const forA = await db.loadLinksForBook('book-a');
    assert.deepEqual(forA.map((l) => l.id).sort(), ['l-cross', 'l-intra']);

    const forB = await db.loadLinksForBook('book-b');
    assert.deepEqual(forB.map((l) => l.id), ['l-cross']);

    // syncBookLinks substitui atomicamente
    const replacement = makeLink('l-new', 'book-a', 'b1', 'book-b', 'a9');
    await db.syncBookLinks(['l-intra', 'l-cross'], [cross, replacement]);

    const afterSync = await db.loadLinksForBook('book-a');
    assert.deepEqual(afterSync.map((l) => l.id).sort(), ['l-cross', 'l-new']);

    await db.deleteLink('l-cross');
    const allRemaining = await db.loadAllLinks();
    assert.deepEqual(allRemaining.map((l) => l.id).sort(), ['l-new', 'l-other']);
  } finally {
    harness.restore();
  }
});

test('db: persiste, recupera (incluindo bytes do Blob) e remove assets', async () => {
  const harness = createIsolatedIdbHarness();
  harness.install();
  try {
    const db = await harness.loadFreshDbModule();
    const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const asset = makeAsset('asset-1', bytes, {
      mimeType: 'image/png',
      width: 320,
      height: 200,
    });

    await db.saveAsset(asset);
    const loaded = await db.loadAsset('asset-1');
    assert.ok(loaded);
    assert.equal(loaded.id, 'asset-1');
    assert.equal(loaded.mimeType, 'image/png');
    assert.equal(loaded.width, 320);
    assert.equal(loaded.height, 200);
    assert.deepEqual(new Uint8Array(await loaded.blob.arrayBuffer()), bytes);

    assert.equal(await db.loadAsset('inexistente'), null);
    assert.equal((await db.loadAllAssets()).length, 1);

    await db.deleteAsset('asset-1');
    assert.equal(await db.loadAsset('asset-1'), null);
    assert.equal((await db.loadAllAssets()).length, 0);
  } finally {
    harness.restore();
  }
});

test('db: preserva livros, anotações, links e assets após fechar e reabrir a conexão', async () => {
  const harness = createIsolatedIdbHarness();
  harness.install();
  try {
    const db1 = await harness.loadFreshDbModule();
    const imgBytes = new Uint8Array([1, 2, 3, 4, 5, 6]);

    await db1.saveBook(makeBook('book-a'));
    await db1.savePageAnnotation(
      makePageAnnotation('book-a', 2, {
        strokes: [makeStroke('s-persist')],
        blocks: [makeBlock('b-persist', { kind: 'clip', assetId: 'asset-persist' })],
        pdfAnchors: [makeAnchor('a-persist', 2)],
      }),
    );
    await db1.saveLink(makeLink('l-persist', 'book-a', 'b-persist', 'book-a', 'a-persist'));
    await db1.saveAsset(makeAsset('asset-persist', imgBytes));

    // Fecha conexões reais e importa uma nova instância do módulo (equivalente a reabrir o app)
    harness.closeAllConnections(false);
    const db2 = await harness.loadFreshDbModule();

    const books = await db2.loadAllBooks();
    assert.equal(books.length, 1);
    assert.equal(books[0].contentHash, 'book-a');

    const ann = await db2.loadPageAnnotation('book-a', 2);
    assert.equal(ann.strokes[0].id, 's-persist');
    assert.equal(ann.blocks[0].assetId, 'asset-persist');
    assert.equal(ann.pdfAnchors[0].id, 'a-persist');

    const links = await db2.loadLinksForBook('book-a');
    assert.equal(links.length, 1);
    assert.equal(links[0].id, 'l-persist');

    const asset = await db2.loadAsset('asset-persist');
    assert.ok(asset);
    assert.deepEqual(new Uint8Array(await asset.blob.arrayBuffer()), imgBytes);
  } finally {
    harness.restore();
  }
});

test('db: propaga falhas de leitura sem retornar página vazia falsamente', async () => {
  const harness = createIsolatedIdbHarness();
  harness.install();
  try {
    const db = await harness.loadFreshDbModule();
    await db.savePageAnnotation(
      makePageAnnotation('book-a', 1, { strokes: [makeStroke('s-orig')] }),
    );

    const conn = harness.trackedConnections[0];
    const origTx = conn.transaction.bind(conn);
    conn.transaction = ((storeNames: string | Iterable<string>, mode?: IDBTransactionMode) => {
      const tx = origTx(storeNames, mode);
      const origObjectStore = tx.objectStore.bind(tx);
      tx.objectStore = ((name: string) => {
        const store = origObjectStore(name);
        if (name === 'pageAnnotations' && mode === 'readonly') {
          store.get = () => {
            const fakeReq = {
              result: undefined,
              error: new DOMException('Falha simulada de leitura', 'UnknownError'),
              onsuccess: null as ((ev: Event) => unknown) | null,
              onerror: null as ((ev: Event) => unknown) | null,
            } as unknown as IDBRequest;
            queueMicrotask(() => {
              fakeReq.onerror?.(new Event('error'));
            });
            return fakeReq;
          };
        }
        return store;
      }) as typeof tx.objectStore;
      return tx;
    }) as typeof conn.transaction;

    await assert.rejects(() => db.loadPageAnnotation('book-a', 1), /Falha simulada/);
  } finally {
    harness.restore();
  }
});

test('db: propaga falha de escrita (QuotaExceededError) e preserva registro anterior', async () => {
  const harness = createIsolatedIdbHarness();
  harness.install();
  try {
    const db = await harness.loadFreshDbModule();
    await db.savePageAnnotation(
      makePageAnnotation('book-a', 1, { blocks: [makeBlock('b-orig', { text: 'Original' })] }),
    );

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
            throw new DOMException('Cota excedida', 'QuotaExceededError');
          };
        }
        return store;
      }) as typeof tx.objectStore;
      return tx;
    }) as typeof conn.transaction;

    await assert.rejects(
      () =>
        db.savePageAnnotation(
          makePageAnnotation('book-a', 1, { blocks: [makeBlock('b-new', { text: 'Novo' })] }),
        ),
      /Cota excedida|QuotaExceededError/,
    );

    const persisted = await rawGetPageAnnotation(harness.factory, 'book-a', 1);
    assert.ok(persisted);
    assert.equal(persisted.blocks[0].id, 'b-orig');
    assert.equal(persisted.blocks[0].text, 'Original');
  } finally {
    harness.restore();
  }
});

test('db: rejeita e faz rollback quando a transação de escrita é abortada', async () => {
  const harness = createIsolatedIdbHarness();
  harness.install();
  try {
    const db = await harness.loadFreshDbModule();
    await db.savePageAnnotation(
      makePageAnnotation('book-a', 1, { strokes: [makeStroke('s-keep')] }),
    );

    const conn = harness.trackedConnections[0];
    const origTx = conn.transaction.bind(conn);
    conn.transaction = ((storeNames: string | Iterable<string>, mode?: IDBTransactionMode) => {
      const tx = origTx(storeNames, mode);
      const origObjectStore = tx.objectStore.bind(tx);
      tx.objectStore = ((name: string) => {
        const store = origObjectStore(name);
        if (name === 'pageAnnotations' && mode === 'readwrite') {
          const origPut = store.put.bind(store);
          store.put = (value: unknown, key?: IDBValidKey) => {
            const req = origPut(value, key);
            tx.abort();
            return req;
          };
        }
        return store;
      }) as typeof tx.objectStore;
      return tx;
    }) as typeof conn.transaction;

    await assert.rejects(() =>
      db.savePageAnnotation(
        makePageAnnotation('book-a', 1, { strokes: [makeStroke('s-aborted')] }),
      ),
    );

    const persisted = await rawGetPageAnnotation(harness.factory, 'book-a', 1);
    assert.ok(persisted);
    assert.deepEqual(
      persisted.strokes.map((s) => s.id),
      ['s-keep'],
    );
  } finally {
    harness.restore();
  }
});

// ============================================================================
// 2. Caso D — Ciclo de vida do IndexedDB (DEFEITOS CONHECIDOS — falhas esperadas)
// ============================================================================

test('Caso D1: openDb permite nova tentativa após falha na abertura inicial', async () => {
  const harness = createIsolatedIdbHarness();
  harness.install();
  try {
    const realOpen = harness.factory.open.bind(harness.factory);
    let failNextOpen = true;
    harness.factory.open = ((name: string, version?: number) => {
      if (failNextOpen) {
        failNextOpen = false;
        const fakeReq = {
          result: undefined,
          error: new DOMException('Falha transitória ao abrir IDB', 'UnknownError'),
          onupgradeneeded: null as ((ev: IDBVersionChangeEvent) => unknown) | null,
          onsuccess: null as ((ev: Event) => unknown) | null,
          onerror: null as ((ev: Event) => unknown) | null,
          onblocked: null as ((ev: Event) => unknown) | null,
        } as unknown as IDBOpenDBRequest;
        queueMicrotask(() => {
          fakeReq.onerror?.(new Event('error'));
        });
        return fakeReq;
      }
      return realOpen(name, version);
    }) as typeof harness.factory.open;

    const db = await harness.loadFreshDbModule();

    // 1ª tentativa falha
    await assert.rejects(() => db.loadPageAnnotation('book-a', 1), /Falha transitória/);

    // 2ª tentativa deveria reabrir o banco e concluir com sucesso
    const rec = await (async () => {
      try {
        return await db.loadPageAnnotation('book-a', 1);
      } catch (err) {
        assert.fail(
          `openDb() manteve a Promise rejeitada em cache e impediu nova tentativa de conexão (${String(err)})`,
        );
      }
    })();
    assert.equal(rec.pageNumber, 1);
    assert.equal(rec.updatedAt, 0);
  } finally {
    harness.restore();
  }
});

test('Caso D2: openDb reabre a conexão após fechamento inesperado (close)', async () => {
  const harness = createIsolatedIdbHarness();
  harness.install();
  try {
    const db = await harness.loadFreshDbModule();
    await db.savePageAnnotation(
      makePageAnnotation('book-a', 1, { strokes: [makeStroke('s1')] }),
    );

    // Simula fechamento inesperado pelo navegador (dispara close)
    harness.closeAllConnections(true);

    // Chamada seguinte deve detectar conexão fechada, limpar dbPromise e reabrir
    const rec = await (async () => {
      try {
        return await db.loadPageAnnotation('book-a', 1);
      } catch (err) {
        assert.fail(
          `openDb() não limpa dbPromise no evento close e falhou em conexão fechada (${String(err)})`,
        );
      }
    })();
    assert.equal(rec.strokes[0].id, 's1');
  } finally {
    harness.restore();
  }
});

test('Caso D3: conexão aberta responde a versionchange fechando-se para não bloquear upgrade', async () => {
  const harness = createIsolatedIdbHarness();
  harness.install();
  let upgradedDb: IDBDatabase | null = null;
  try {
    const db = await harness.loadFreshDbModule();
    await db.loadPageAnnotation('book-a', 1);

    const outcome = await new Promise<'upgraded' | 'blocked'>((resolve, reject) => {
      const upgradeReq = harness.factory.open(KTAVA_DB_NAME, KTAVA_DB_VERSION + 1);
      upgradeReq.onblocked = () => resolve('blocked');
      upgradeReq.onerror = () => reject(upgradeReq.error);
      upgradeReq.onsuccess = () => {
        upgradedDb = upgradeReq.result;
        resolve('upgraded');
      };
    });

    assert.equal(
      outcome,
      'upgraded',
      'Upgrade v2→v3 ficou bloqueado porque openDb() não registra handler onversionchange para fechar a conexão antiga',
    );
  } finally {
    if (upgradedDb !== null) {
      (upgradedDb as IDBDatabase).close();
    }
    harness.restore();
  }
});

test('Caso D4: openDb registra handler onblocked quando outra conexão impede a abertura', async () => {
  const harness = createIsolatedIdbHarness();
  harness.install();

  // Pré-cria conexão v1 aberta para bloquear upgrade v2 disparado por db.ts
  const blockerDb = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = harness.factory.open(KTAVA_DB_NAME, 1);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => resolve(req.result);
  });

  try {
    const db = await harness.loadFreshDbModule();
    const pendingOpen = db.loadPageAnnotation('book-a', 1);

    // Aguarda evento blocked de forma determinística
    await new Promise<void>((resolve) => {
      const req = harness.lastOpenRequest;
      assert.ok(req, 'open() deveria ter sido invocado');
      req.addEventListener('blocked', () => resolve(), { once: true });
    });

    const hasOnBlockedHandler = harness.lastOpenRequest?.onblocked !== null;
    // Libera o bloqueio para não deixar a Promise pendente ao sair do teste
    blockerDb.close();
    await pendingOpen;

    assert.equal(
      hasOnBlockedHandler,
      true,
      'openDb() não define req.onblocked; abertura bloqueada fica travada silenciosamente',
    );
  } finally {
    try {
      blockerDb.close();
    } catch {
      // já fechado
    }
    harness.restore();
  }
});

// ============================================================================
// 3. Caso E — Timestamp lógico (DEFEITOS CONHECIDOS — falhas esperadas)
// ============================================================================

test('Caso E1: savePageAnnotation preserva o updatedAt lógico informado', async () => {
  const harness = createIsolatedIdbHarness();
  harness.install();
  const clock = withMockedNow(1_700_000_099_999);
  try {
    const db = await harness.loadFreshDbModule();
    const logicalTs = 1_700_000_001_000;

    await db.savePageAnnotation(
      makePageAnnotation('book-a', 1, {
        strokes: [makeStroke('s1')],
        updatedAt: logicalTs,
      }),
    );

    const persisted = await rawGetPageAnnotation(harness.factory, 'book-a', 1);
    assert.ok(persisted);
    assert.equal(
      persisted.updatedAt,
      logicalTs,
      `updatedAt lógico (${logicalTs}) foi sobrescrito por Date.now() (${persisted.updatedAt})`,
    );
  } finally {
    clock.restore();
    harness.restore();
  }
});

test('Caso E2: escritas fora de ordem não deixam edição logicamente mais antiga vencer', async () => {
  const harness = createIsolatedIdbHarness();
  harness.install();
  const clock = withMockedNow(1_700_000_010_000);
  try {
    // Duas instâncias independentes gravando no mesmo banco (simula escrita atrasada / outra aba)
    const writerA = await harness.loadFreshDbModule();
    const writerB = await harness.loadFreshDbModule();

    const olderEdit = makePageAnnotation('book-a', 1, {
      blocks: [makeBlock('b-v1', { text: 'Versão antiga (T=1000)' })],
      updatedAt: 1_000,
    });
    const newerEdit = makePageAnnotation('book-a', 1, {
      blocks: [makeBlock('b-v2', { text: 'Versão recente (T=2000)' })],
      updatedAt: 2_000,
    });

    // Edição mais recente (T=2000) conclui primeiro no instante de relógio 20000
    clock.setNow(20_000);
    await writerB.savePageAnnotation(newerEdit);

    // Edição mais antiga (T=1000) conclui depois no instante de relógio 25000
    clock.setNow(25_000);
    await writerA.savePageAnnotation(olderEdit);

    const persisted = await rawGetPageAnnotation(harness.factory, 'book-a', 1);
    assert.ok(persisted);
    assert.equal(
      persisted.blocks[0].id,
      'b-v2',
      'Escrita logicamente mais antiga (T=1000) sobrescreveu a edição mais recente (T=2000)',
    );
    assert.equal(persisted.updatedAt, 2_000);
  } finally {
    clock.restore();
    harness.restore();
  }
});

// ============================================================================
// 4. Integridade entre estruturas (nível armazenamento)
// ============================================================================

test('integridade: removeBookFromLibrary preserva pageAnnotations e links para eventual reimportação', async () => {
  const harness = createIsolatedIdbHarness();
  harness.install();
  try {
    const db = await harness.loadFreshDbModule();
    await db.saveBook(makeBook('book-a'));
    await db.savePageAnnotation(
      makePageAnnotation('book-a', 1, {
        blocks: [makeBlock('b1')],
        pdfAnchors: [makeAnchor('a1', 1)],
      }),
    );
    await db.saveLink(makeLink('l1', 'book-a', 'b1', 'book-a', 'a1'));

    await db.removeBookFromLibrary('book-a');

    assert.equal((await db.loadAllBooks()).length, 0);
    const ann = await db.loadPageAnnotation('book-a', 1);
    assert.equal(ann.blocks[0].id, 'b1');
    const links = await db.loadLinksForBook('book-a');
    assert.equal(links[0].id, 'l1');
  } finally {
    harness.restore();
  }
});

test('integridade: relações válidas entre books, pageAnnotations, blocos, links e assets', async () => {
  const harness = createIsolatedIdbHarness();
  harness.install();
  try {
    const db = await harness.loadFreshDbModule();
    await db.saveBook(makeBook('book-a'));
    await db.saveAsset(makeAsset('asset-img-1'));
    await db.savePageAnnotation(
      makePageAnnotation('book-a', 1, {
        blocks: [
          makeBlock('b-text'),
          makeBlock('b-img', { kind: 'clip', assetId: 'asset-img-1' }),
        ],
        pdfAnchors: [makeAnchor('a-1', 1)],
      }),
    );
    await db.saveLink(makeLink('l-1', 'book-a', 'b-img', 'book-a', 'a-1'));

    const allAnns = await rawGetAllFromStore<PageAnnotationRecord>(
      harness.factory,
      'pageAnnotations',
    );
    const allLinks = await rawGetAllFromStore<LinkRecord>(harness.factory, 'links');
    const allAssets = await rawGetAllFromStore<AssetRecord>(harness.factory, 'assets');

    const assetIds = new Set(allAssets.map((a) => a.id));
    const blockIdsByBookPage = new Set<string>();
    const anchorIdsByBookPage = new Set<string>();

    for (const ann of allAnns) {
      for (const blk of ann.blocks) {
        blockIdsByBookPage.add(`${ann.contentHash}:${ann.pageNumber}:${blk.id}`);
        if (blk.assetId) {
          assert.equal(assetIds.has(blk.assetId), true, `Asset ausente para bloco ${blk.id}`);
        }
      }
      for (const anc of ann.pdfAnchors) {
        anchorIdsByBookPage.add(`${ann.contentHash}:${ann.pageNumber}:${anc.id}`);
      }
    }

    for (const link of allLinks) {
      const fromKey = `${link.from.bookHash}:${link.from.pageNumber}:${link.from.itemId}`;
      const toKey = `${link.to.bookHash}:${link.to.pageNumber}:${link.to.itemId}`;
      assert.equal(
        link.from.itemType === 'block'
          ? blockIdsByBookPage.has(fromKey)
          : anchorIdsByBookPage.has(fromKey),
        true,
        `Endpoint from órfão no link ${link.id}`,
      );
      assert.equal(
        link.to.itemType === 'block'
          ? blockIdsByBookPage.has(toKey)
          : anchorIdsByBookPage.has(toKey),
        true,
        `Endpoint to órfão no link ${link.id}`,
      );
    }
  } finally {
    harness.restore();
  }
});

test('db (Etapa 2): patchBook atualiza parcialmente sem perder campos concorrentes', async () => {
  const harness = createIsolatedIdbHarness();
  harness.install();
  try {
    const db = await harness.loadFreshDbModule();
    await db.saveBook(
      makeBook('book-patch', {
        manualOutlineItems: [
          { id: 'm1', title: 'Capítulo 1', pageNumber: 1, createdAt: 1000 },
        ],
        outlineRenames: { 'pdf-1': 'Introdução revisada' },
      }),
    );

    const updated = await db.patchBook('book-patch', (curr) => ({
      ...curr,
      readingState: { ...curr.readingState, currentPage: 7 },
    }));

    assert.ok(updated);
    assert.equal(updated.readingState.currentPage, 7);
    assert.equal(updated.manualOutlineItems?.[0].title, 'Capítulo 1');
    assert.equal(updated.outlineRenames?.['pdf-1'], 'Introdução revisada');

    const missing = await db.patchBook('nao-existe', (curr) => curr);
    assert.equal(missing, null);
  } finally {
    harness.restore();
  }
});

test('db (Etapa 2): savePageAnnotationWithLinks grava e faz rollback atomicamente entre pageAnnotations e links', async () => {
  const harness = createIsolatedIdbHarness();
  harness.install();
  try {
    const db = await harness.loadFreshDbModule();
    await db.saveBook(makeBook('book-atomic'));
    await db.savePageAnnotation(
      makePageAnnotation('book-atomic', 1, {
        blocks: [makeBlock('blk-1')],
        pdfAnchors: [makeAnchor('anc-1', 1)],
        updatedAt: 1_000,
      }),
    );
    await db.saveLink(makeLink('lnk-1', 'book-atomic', 'blk-1', 'book-atomic', 'anc-1'));

    // Injeta falha ao remover link dentro da transação multi-store
    const conn = harness.trackedConnections[0];
    const origTx = conn.transaction.bind(conn);
    let failOnce = true;
    conn.transaction = ((storeNames: string | Iterable<string>, mode?: IDBTransactionMode) => {
      const tx = origTx(storeNames, mode);
      const origObjectStore = tx.objectStore.bind(tx);
      tx.objectStore = ((name: string) => {
        const store = origObjectStore(name);
        if (name === 'links' && mode === 'readwrite' && failOnce) {
          failOnce = false;
          store.delete = () => {
            tx.abort();
            throw new DOMException('Falha simulada em links', 'AbortError');
          };
        }
        return store;
      }) as typeof tx.objectStore;
      return tx;
    }) as typeof conn.transaction;

    await assert.rejects(() =>
      db.savePageAnnotationWithLinks(
        makePageAnnotation('book-atomic', 1, {
          blocks: [],
          pdfAnchors: [makeAnchor('anc-1', 1)],
          updatedAt: 2_000,
        }),
        [],
        ['lnk-1'],
      ),
    );

    // Ambos devem ter sofrido rollback: bloco e link continuam presentes
    const afterAbort = await rawGetPageAnnotation(harness.factory, 'book-atomic', 1);
    const linksAfterAbort = await rawGetAllFromStore<LinkRecord>(harness.factory, 'links');
    assert.equal(afterAbort?.blocks[0].id, 'blk-1');
    assert.equal(linksAfterAbort.length, 1);

    // Agora executa sem erro: ambos são atualizados atomicamente
    await db.savePageAnnotationWithLinks(
      makePageAnnotation('book-atomic', 1, {
        blocks: [],
        pdfAnchors: [makeAnchor('anc-1', 1)],
        updatedAt: 2_000,
      }),
      [],
      ['lnk-1'],
    );
    const afterOk = await rawGetPageAnnotation(harness.factory, 'book-atomic', 1);
    const linksAfterOk = await rawGetAllFromStore<LinkRecord>(harness.factory, 'links');
    assert.equal(afterOk?.blocks.length, 0);
    assert.equal(linksAfterOk.length, 0);
  } finally {
    harness.restore();
  }
});

test('db (Etapa 2): exclusão de página vazia atrasada não apaga edição logicamente mais recente', async () => {
  const harness = createIsolatedIdbHarness();
  harness.install();
  try {
    const db = await harness.loadFreshDbModule();
    await db.savePageAnnotation(
      makePageAnnotation('book-empty-guard', 1, {
        blocks: [makeBlock('blk-new', { text: 'Mais recente' })],
        updatedAt: 2_000,
      }),
    );
    await db.savePageAnnotation(
      makePageAnnotation('book-empty-guard', 1, {
        strokes: [],
        blocks: [],
        pdfAnchors: [],
        updatedAt: 1_000,
      }),
    );
    const persisted = await rawGetPageAnnotation(harness.factory, 'book-empty-guard', 1);
    assert.ok(persisted);
    assert.equal(persisted.blocks[0].id, 'blk-new');
    assert.equal(persisted.updatedAt, 2_000);
  } finally {
    harness.restore();
  }
});

test('db (Etapa 7): loadAnnotationStatsSummary via cursor equivale a buildBookAnnotationSummaries', async () => {
  const harness = createIsolatedIdbHarness();
  harness.install();
  try {
    const db = await harness.loadFreshDbModule();
    const { buildBookAnnotationSummaries } = await import('../core/notebookStyle.ts');

    const annA5 = makePageAnnotation('book-a', 5, {
      strokes: [
        makeStroke('s1', { color: '#111111' }),
        makeStroke('s2', { color: 'auto' }),
        makeStroke('s3', { color: '#222222' }),
      ],
      blocks: [makeBlock('b1', { text: 'Nota' })],
    });
    const annA2 = makePageAnnotation('book-a', 2, {
      strokes: [
        makeStroke('s4', { color: '#333333' }),
        makeStroke('s5', { color: '#444444' }),
        makeStroke('s6', { color: '#555555' }),
      ],
      pdfAnchors: [makeAnchor('a1', 2)],
    });
    const annB1 = makePageAnnotation('book-b', 1, {
      blocks: [makeBlock('b2', { text: 'Outra nota' })],
    });
    const linkAB = makeLink('lnk-ab', 'book-a', 'b1', 'book-b', 'b2', {
      from: { itemType: 'block', bookHash: 'book-a', pageNumber: 5, itemId: 'b1' },
      to: { itemType: 'block', bookHash: 'book-b', pageNumber: 1, itemId: 'b2' },
    });
    const linkAA = makeLink('lnk-aa', 'book-a', 'b1', 'book-a', 'a1', {
      from: { itemType: 'block', bookHash: 'book-a', pageNumber: 5, itemId: 'b1' },
      to: { itemType: 'pdf-anchor', bookHash: 'book-a', pageNumber: 2, itemId: 'a1' },
    });

    await db.savePageAnnotation(annA5);
    await db.savePageAnnotation(annA2);
    await db.savePageAnnotation(annB1);
    await db.saveLink(linkAB);
    await db.saveLink(linkAA);

    const stats = await db.loadAnnotationStatsSummary();
    const expected = buildBookAnnotationSummaries([annA2, annA5, annB1], [linkAA, linkAB]);

    assert.equal(stats.nonEmptyPagesCount, 3);
    assert.equal(stats.linksCount, 2);
    assert.deepEqual(
      Object.fromEntries(stats.summaries.entries()),
      Object.fromEntries(expected.entries()),
    );
    const sumA = stats.summaries.get('book-a')!;
    assert.equal(sumA.firstAnnotatedPage, 2);
    assert.equal(sumA.sampleColors.length, 4);
    assert.equal(sumA.sampleColors.includes('auto'), false);
    assert.equal(sumA.linksCount, 2);
    const sumB = stats.summaries.get('book-b')!;
    assert.equal(sumB.linksCount, 1);
    assert.equal(sumB.annotatedPagesCount, 1);
  } finally {
    harness.restore();
  }
});

test('db (doc mgmt): rollbackStoredPdf remove blob IDB e fileHandle recém-gravados', async () => {
  const harness = createIsolatedIdbHarness();
  harness.install();
  try {
    const db = await harness.loadFreshDbModule();
    const { computeFileSha256 } = await import('../core/hash.ts');
    const bytes = new TextEncoder().encode('%PDF-1.4\nrollback-test\n%%EOF');
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    const hash = await computeFileSha256(buffer);

    const idbMode = await db.storePdfBinaryOrHandle({
      contentHash: hash,
      buffer,
    });
    assert.equal(idbMode, 'idb');
    assert.equal((await db.getExistingPdfHashes()).has(hash), true);

    await db.rollbackStoredPdf(hash, 'idb');
    assert.equal((await db.getExistingPdfHashes()).has(hash), false);

    const fakeHandle = {
      kind: 'file',
      name: 'livro.pdf',
    } as unknown as FileSystemFileHandle;
    const handleMode = await db.storePdfBinaryOrHandle({
      contentHash: hash,
      buffer,
      fileHandle: fakeHandle,
    });
    assert.equal(handleMode, 'fs-handle');
    await db.rollbackStoredPdf(hash, 'fs-handle');

    const loadRes = await db.loadPdfBuffer({
      contentHash: hash,
      title: 'Teste',
      fileName: 'livro.pdf',
      fileSize: bytes.byteLength,
      pageCount: 1,
      coverDataUrl: null,
      coverPage: 1,
      isFavorite: false,
      isPinned: false,
      collectionIds: [],
      addedAt: 1,
      lastReadAt: null,
      openCount: 0,
      storageMode: 'fs-handle',
      readingState: {
        currentPage: 1,
        scrollTopRatio: 0,
        zoom: 1,
        zoomMode: 'fit-width',
        rotation: 0,
        viewMode: 'continuous',
      },
    });
    assert.equal(loadRes.buffer, null);
    assert.equal(loadRes.failureReason, 'missing');
  } finally {
    harness.restore();
  }
});

test('db (doc mgmt): deleteCollection remove vínculo dos livros mantendo demais coleções', async () => {
  const harness = createIsolatedIdbHarness();
  harness.install();
  try {
    const db = await harness.loadFreshDbModule();
    await db.saveCollection({ id: 'col-1', name: 'Teologia', createdAt: 1 });
    await db.saveCollection({ id: 'col-2', name: 'História', createdAt: 2 });
    await db.saveBook({
      contentHash: 'book-cols',
      title: 'Livro Teste',
      fileName: 'teste.pdf',
      fileSize: 100,
      pageCount: 3,
      coverDataUrl: null,
      coverPage: 1,
      isFavorite: false,
      isPinned: false,
      collectionIds: ['col-1', 'col-2'],
      addedAt: 1,
      lastReadAt: null,
      openCount: 0,
      storageMode: 'idb',
      readingState: {
        currentPage: 1,
        scrollTopRatio: 0,
        zoom: 1,
        zoomMode: 'fit-width',
        rotation: 0,
        viewMode: 'continuous',
      },
    });

    await db.deleteCollection('col-1');
    const cols = await db.loadCollections();
    assert.deepEqual(
      cols.map((c) => c.id),
      ['col-2'],
    );
    const updatedBook = await db.loadBook('book-cols');
    assert.deepEqual(updatedBook?.collectionIds, ['col-2']);
  } finally {
    harness.restore();
  }
});
