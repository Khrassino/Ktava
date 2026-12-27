import { IDBFactory } from 'fake-indexeddb';
import type * as DbModule from './db.ts';
import type {
  AssetRecord,
  BlockRecord,
  BookRecord,
  LinkRecord,
  PageAnnotationRecord,
  PdfAnchorRecord,
  StrokeRecord,
} from '../types/ktava';

export const KTAVA_DB_NAME = 'ktava-db';
export const KTAVA_DB_VERSION = 2;

let moduleInstanceSeq = 0;

export interface Deferred<T = void> {
  promise: Promise<T>;
  resolve: (value: T | PromiseLike<T>) => void;
  reject: (reason?: unknown) => void;
}

export function createDeferred<T = void>(): Deferred<T> {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

export interface TestDbHarness {
  factory: IDBFactory;
  trackedConnections: IDBDatabase[];
  lastOpenRequest: IDBOpenDBRequest | null;
  openCount: number;
  install(): void;
  restore(): void;
  loadFreshDbModule(): Promise<typeof DbModule>;
  closeAllConnections(dispatchCloseEvent?: boolean): void;
}

/**
 * Cria um ambiente IndexedDB isolado em memória (fake-indexeddb) com
 * rastreamento determinístico de requisições de abertura e conexões.
 * Nunca acessa dados reais do usuário.
 */
export function createIsolatedIdbHarness(): TestDbHarness {
  const factory = new IDBFactory();
  const originalGlobalIdb = globalThis.indexedDB;
  const originalOpen = factory.open.bind(factory);

  const harness: TestDbHarness = {
    factory,
    trackedConnections: [],
    lastOpenRequest: null,
    openCount: 0,

    install() {
      factory.open = ((name: string, version?: number) => {
        harness.openCount += 1;
        const req = originalOpen(name, version);
        harness.lastOpenRequest = req;
        req.addEventListener('success', () => {
          const db = req.result;
          if (!harness.trackedConnections.includes(db)) {
            harness.trackedConnections.push(db);
          }
        });
        return req;
      }) as typeof factory.open;

      Object.defineProperty(globalThis, 'indexedDB', {
        value: factory,
        configurable: true,
        writable: true,
      });
    },

    restore() {
      harness.closeAllConnections(false);
      factory.open = originalOpen;
      if (originalGlobalIdb === undefined) {
        Reflect.deleteProperty(globalThis, 'indexedDB');
      } else {
        Object.defineProperty(globalThis, 'indexedDB', {
          value: originalGlobalIdb,
          configurable: true,
          writable: true,
        });
      }
    },

    async loadFreshDbModule() {
      moduleInstanceSeq += 1;
      const specifier = `./db.ts?test_instance=${moduleInstanceSeq}`;
      return (await import(specifier)) as typeof DbModule;
    },

    closeAllConnections(dispatchCloseEvent = false) {
      for (const db of harness.trackedConnections) {
        try {
          db.close();
        } catch {
          // Conexão já pode estar fechada
        }
        if (dispatchCloseEvent) {
          try {
            db.dispatchEvent(new Event('close'));
          } catch {
            // fake-indexeddb exige `initialized: true` e constantes de fase em FakeEventTarget.dispatchEvent
            try {
              const fakeCloseEvent: {
                type: string;
                initialized: boolean;
                dispatched: boolean;
                bubbles: boolean;
                canceled: boolean;
                propagationStopped: boolean;
                eventPath: EventTarget[];
                NONE: number;
                CAPTURING_PHASE: number;
                AT_TARGET: number;
                BUBBLING_PHASE: number;
                stopPropagation: () => void;
                preventDefault: () => void;
              } = {
                type: 'close',
                initialized: true,
                dispatched: false,
                bubbles: false,
                canceled: false,
                propagationStopped: false,
                eventPath: [],
                NONE: 0,
                CAPTURING_PHASE: 1,
                AT_TARGET: 2,
                BUBBLING_PHASE: 3,
                stopPropagation() {
                  fakeCloseEvent.propagationStopped = true;
                },
                preventDefault() {
                  fakeCloseEvent.canceled = true;
                },
              };
              db.dispatchEvent(fakeCloseEvent as unknown as Event);
            } catch {
              // Ignora se o ambiente não suportar dispatchEvent
            }
          }
        }
      }
      harness.trackedConnections = [];
    },
  };

  return harness;
}

/**
 * Permite controlar deterministicamente o relógio `Date.now()` durante um teste.
 */
export function withMockedNow(
  initialNow: number,
): { setNow: (value: number) => void; restore: () => void } {
  const originalNow = Date.now;
  let current = initialNow;
  Date.now = () => current;
  return {
    setNow(value: number) {
      current = value;
    },
    restore() {
      Date.now = originalNow;
    },
  };
}

export function makeBook(
  contentHash: string,
  overrides: Partial<BookRecord> = {},
): BookRecord {
  return {
    contentHash,
    title: `Livro ${contentHash}`,
    fileName: `${contentHash}.pdf`,
    fileSize: 1024,
    pageCount: 10,
    coverDataUrl: null,
    coverPage: 1,
    isFavorite: false,
    isPinned: false,
    collectionIds: [],
    addedAt: 1_700_000_000_000,
    lastReadAt: null,
    openCount: 1,
    storageMode: 'idb',
    readingState: {
      currentPage: 1,
      scrollTopRatio: 0,
      zoom: 1,
      zoomMode: 'fit-width',
      rotation: 0,
      viewMode: 'continuous',
    },
    ...overrides,
  };
}

export function makeStroke(
  id: string,
  overrides: Partial<StrokeRecord> = {},
): StrokeRecord {
  return {
    id,
    zone: 'page',
    tool: 'pen',
    color: '#111111',
    baseWidth: 2,
    points: [
      { x: 0.1, y: 0.2, pressure: 0.5 },
      { x: 0.3, y: 0.4, pressure: 0.6 },
    ],
    createdAt: 1_700_000_001_000,
    ...overrides,
  };
}

export function makeBlock(
  id: string,
  overrides: Partial<BlockRecord> = {},
): BlockRecord {
  return {
    id,
    kind: 'text',
    zone: 'left',
    x: 0.1,
    y: 0.2,
    width: 0.7,
    height: 0.15,
    text: `Bloco ${id}`,
    createdAt: 1_700_000_001_000,
    updatedAt: 1_700_000_001_000,
    ...overrides,
  };
}

export function makeAnchor(
  id: string,
  pageNumber = 1,
  overrides: Partial<PdfAnchorRecord> = {},
): PdfAnchorRecord {
  return {
    id,
    pageNumber,
    rects: [{ x: 0.15, y: 0.25, width: 0.4, height: 0.05 }],
    excerpt: `Trecho ${id}`,
    createdAt: 1_700_000_001_000,
    ...overrides,
  };
}

export function makePageAnnotation(
  contentHash: string,
  pageNumber: number,
  overrides: Partial<PageAnnotationRecord> = {},
): PageAnnotationRecord {
  return {
    contentHash,
    pageNumber,
    strokes: [],
    blocks: [],
    pdfAnchors: [],
    updatedAt: 1_700_000_001_000,
    ...overrides,
  };
}

export function makeLink(
  id: string,
  fromBook: string,
  fromItemId: string,
  toBook: string,
  toItemId: string,
  overrides: Partial<LinkRecord> = {},
): LinkRecord {
  return {
    id,
    from: {
      bookHash: fromBook,
      pageNumber: 1,
      itemType: 'block',
      itemId: fromItemId,
    },
    to: {
      bookHash: toBook,
      pageNumber: 1,
      itemType: 'pdf-anchor',
      itemId: toItemId,
    },
    createdAt: 1_700_000_001_000,
    updatedAt: 1_700_000_001_000,
    ...overrides,
  };
}

export function makeAsset(
  id: string,
  bytes: Uint8Array = new Uint8Array([137, 80, 78, 71]),
  overrides: Partial<AssetRecord> = {},
): AssetRecord {
  const mimeType = overrides.mimeType ?? 'image/png';
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return {
    id,
    mimeType,
    blob: new Blob([copy.buffer], { type: mimeType }),
    width: 120,
    height: 80,
    createdAt: 1_700_000_001_000,
    ...overrides,
  };
}

/**
 * Lê diretamente um registro no IndexedDB (sem passar pelo cache/lógica de `db.ts`)
 * para validar exatamente o que ficou persistido em disco/memória.
 */
export async function rawGetPageAnnotation(
  factory: IDBFactory,
  contentHash: string,
  pageNumber: number,
): Promise<PageAnnotationRecord | undefined> {
  return new Promise((resolve, reject) => {
    const req = factory.open(KTAVA_DB_NAME, KTAVA_DB_VERSION);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction('pageAnnotations', 'readonly');
      const getReq = tx.objectStore('pageAnnotations').get([contentHash, pageNumber]);
      getReq.onerror = () => {
        db.close();
        reject(getReq.error);
      };
      getReq.onsuccess = () => {
        const result = getReq.result as PageAnnotationRecord | undefined;
        tx.oncomplete = () => {
          db.close();
          resolve(result);
        };
      };
    };
  });
}

export async function rawGetAllFromStore<T>(
  factory: IDBFactory,
  storeName: string,
): Promise<T[]> {
  return new Promise((resolve, reject) => {
    const req = factory.open(KTAVA_DB_NAME, KTAVA_DB_VERSION);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction(storeName, 'readonly');
      const getReq = tx.objectStore(storeName).getAll();
      getReq.onerror = () => {
        db.close();
        reject(getReq.error);
      };
      getReq.onsuccess = () => {
        const result = (getReq.result ?? []) as T[];
        tx.oncomplete = () => {
          db.close();
          resolve(result);
        };
      };
    };
  });
}
