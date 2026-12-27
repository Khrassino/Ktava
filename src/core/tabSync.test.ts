import assert from 'node:assert/strict';
import test from 'node:test';
import type { PageAnnotationRecord } from '../types/ktava';
import {
  isValidTabSyncMessage,
  KtavaTabSyncChannel,
  shouldApplyExternalPageUpdate,
  type BroadcastChannelLike,
  type TabSyncMessage,
} from './tabSync';

class FakeBroadcastHub {
  private channels = new Map<string, Set<FakeBroadcastChannel>>();

  register(name: string, ch: FakeBroadcastChannel): void {
    let set = this.channels.get(name);
    if (!set) {
      set = new Set();
      this.channels.set(name, set);
    }
    set.add(ch);
  }

  unregister(name: string, ch: FakeBroadcastChannel): void {
    this.channels.get(name)?.delete(ch);
  }

  dispatch(name: string, sender: FakeBroadcastChannel, data: unknown): void {
    const set = this.channels.get(name);
    if (!set) return;
    for (const ch of set) {
      if (ch === sender) continue;
      ch.onmessage?.({ data });
    }
  }
}

class FakeBroadcastChannel implements BroadcastChannelLike {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  private closed = false;

  constructor(
    private readonly name: string,
    private readonly hub: FakeBroadcastHub,
  ) {
    this.hub.register(name, this);
  }

  postMessage(message: unknown): void {
    if (this.closed) return;
    this.hub.dispatch(this.name, this, message);
  }

  close(): void {
    this.closed = true;
    this.hub.unregister(this.name, this);
  }
}

function makePage(
  contentHash: string,
  pageNumber: number,
  updatedAt: number,
): PageAnnotationRecord {
  return {
    contentHash,
    pageNumber,
    strokes: [],
    blocks: [],
    pdfAnchors: [],
    updatedAt,
  };
}

test('KtavaTabSyncChannel entrega mensagens entre abas e ignora eco próprio', () => {
  const hub = new FakeBroadcastHub();
  const factory = (name: string) => new FakeBroadcastChannel(name, hub);

  const tabA = new KtavaTabSyncChannel('ktava-test', factory, 'tab-a');
  const tabB = new KtavaTabSyncChannel('ktava-test', factory, 'tab-b');

  const receivedByA: TabSyncMessage[] = [];
  const receivedByB: TabSyncMessage[] = [];

  tabA.subscribe((m) => receivedByA.push(m));
  tabB.subscribe((m) => receivedByB.push(m));

  tabA.post({
    type: 'page-annotation-saved',
    contentHash: 'hash-1',
    pageNumber: 3,
    updatedAt: 1000,
  });

  assert.equal(receivedByA.length, 0);
  assert.equal(receivedByB.length, 1);
  assert.deepEqual(receivedByB[0], {
    type: 'page-annotation-saved',
    senderId: 'tab-a',
    contentHash: 'hash-1',
    pageNumber: 3,
    updatedAt: 1000,
  });

  tabA.close();
  tabB.close();
});

test('KtavaTabSyncChannel ignora payloads malformados e permite cancelar inscrição', () => {
  const hub = new FakeBroadcastHub();
  const rawChannels: FakeBroadcastChannel[] = [];
  const factory = (name: string) => {
    const ch = new FakeBroadcastChannel(name, hub);
    rawChannels.push(ch);
    return ch;
  };

  const tabA = new KtavaTabSyncChannel('ktava-test', factory, 'tab-a');
  const tabB = new KtavaTabSyncChannel('ktava-test', factory, 'tab-b');

  const received: TabSyncMessage[] = [];
  const unsubscribe = tabB.subscribe((m) => received.push(m));

  // Payload inválido
  rawChannels[0].postMessage({ type: 'page-annotation-saved', senderId: 'tab-a', pageNumber: -1 });
  rawChannels[0].postMessage(null);
  rawChannels[0].postMessage({ type: 'desconhecido', senderId: 'tab-a' });
  assert.equal(received.length, 0);

  // Mesmo senderId simulado não deve entregar
  rawChannels[0].postMessage({ type: 'book-updated', senderId: 'tab-b', contentHash: 'h1' });
  assert.equal(received.length, 0);

  // Mensagem válida chega e para após unsubscribe
  tabA.post({ type: 'book-updated', contentHash: 'h1' });
  assert.equal(received.length, 1);

  unsubscribe();
  tabA.post({ type: 'book-removed', contentHash: 'h1' });
  assert.equal(received.length, 1);

  tabA.close();
  tabB.close();
});

test('KtavaTabSyncChannel faz no-op quando BroadcastChannel está indisponível', () => {
  const channel = new KtavaTabSyncChannel('ktava-test', () => null, 'tab-only');
  assert.doesNotThrow(() => {
    channel.post({ type: 'link-deleted', linkId: 'lnk-1' });
    const unsub = channel.subscribe(() => {});
    unsub();
    channel.close();
  });
});

test('isValidTabSyncMessage valida todos os tipos suportados', () => {
  assert.equal(
    isValidTabSyncMessage({
      type: 'link-saved',
      senderId: 's1',
      linkId: 'l1',
      sourceBookHash: 'b1',
      targetBookHash: 'b2',
      updatedAt: 50,
    }),
    true,
  );
  assert.equal(
    isValidTabSyncMessage({
      type: 'link-deleted',
      senderId: 's1',
      linkId: 'l1',
    }),
    true,
  );
  assert.equal(
    isValidTabSyncMessage({
      type: 'book-updated',
      senderId: 's1',
      contentHash: 'b1',
    }),
    true,
  );
  assert.equal(
    isValidTabSyncMessage({
      type: 'book-removed',
      senderId: 's1',
      contentHash: '',
    }),
    false,
  );
});

test('shouldApplyExternalPageUpdate aplica versões novas e protege páginas sujas ou com falha', () => {
  const localV1 = makePage('book-1', 2, 100);
  const incomingV2 = makePage('book-1', 2, 200);
  const incomingOlder = makePage('book-1', 2, 50);

  // Cache limpo recebe versão mais nova
  assert.equal(
    shouldApplyExternalPageUpdate({
      local: localV1,
      incoming: incomingV2,
      isDirty: false,
      failedLoad: false,
    }),
    'apply',
  );

  // Cache limpo ignora versão mais antiga
  assert.equal(
    shouldApplyExternalPageUpdate({
      local: localV1,
      incoming: incomingOlder,
      isDirty: false,
      failedLoad: false,
    }),
    'ignore',
  );

  // Mesma referência é ignorada
  assert.equal(
    shouldApplyExternalPageUpdate({
      local: localV1,
      incoming: localV1,
      isDirty: false,
      failedLoad: false,
    }),
    'ignore',
  );

  // Página suja sinaliza conflito e não sobrescreve edição local
  assert.equal(
    shouldApplyExternalPageUpdate({
      local: localV1,
      incoming: incomingV2,
      isDirty: true,
      failedLoad: false,
    }),
    'conflict',
  );

  // Página suja ignora versão externa mais antiga
  assert.equal(
    shouldApplyExternalPageUpdate({
      local: localV1,
      incoming: incomingOlder,
      isDirty: true,
      failedLoad: false,
    }),
    'ignore',
  );

  // Página com falha de leitura sempre ignora
  assert.equal(
    shouldApplyExternalPageUpdate({
      local: undefined,
      incoming: incomingV2,
      isDirty: false,
      failedLoad: true,
    }),
    'ignore',
  );

  // Sem cache local: respeita allowMissingLocal
  assert.equal(
    shouldApplyExternalPageUpdate({
      local: undefined,
      incoming: incomingV2,
      isDirty: false,
      failedLoad: false,
      allowMissingLocal: false,
    }),
    'ignore',
  );
  assert.equal(
    shouldApplyExternalPageUpdate({
      local: undefined,
      incoming: incomingV2,
      isDirty: false,
      failedLoad: false,
      allowMissingLocal: true,
    }),
    'apply',
  );

  // Livro diferente é ignorado
  assert.equal(
    shouldApplyExternalPageUpdate({
      local: localV1,
      incoming: makePage('book-2', 2, 300),
      isDirty: false,
      failedLoad: false,
    }),
    'ignore',
  );
});
