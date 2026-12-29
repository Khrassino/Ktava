import type {
  AppSettings,
  AssetRecord,
  BookRecord,
  CollectionRecord,
  LinkRecord,
  PageAnnotationRecord,
  PdfAnchorRecord,
  PdfStorageMode,
  SearchIndexPageRecord,
  WorkspaceSessionState,
} from '../types/ktava';
import {
  executeRestorePlanWithRollback,
  type PdfRollbackSnapshot,
  type RestoreExecutionPlan,
} from '../core/backup';
import {
  createDefaultAppSettings,
  createDefaultPenAndMarginSettings,
} from '../core/homeSections';
import {
  normalizeToolbarItems,
  sanitizeAppSettingsCore,
} from '../core/themes';
import {
  createBookAnnotationSummaryAccumulator,
  type BookAnnotationStatsSnapshot,
} from '../core/notebookStyle';
import {
  aggregateBookStorageBreakdowns,
  estimateJsonBytes,
  type StorageOverviewReport,
} from '../core/storageStats';
import { extractSearchExcerpt } from '../core/textNormalization';
import {
  collectVerifiedExistingPdfHashes,
  resolveVerifiedPdfFromSources,
  type HandleReadOutcome,
  type PdfIntegrityFailureReason,
  type PdfStorageSource,
  type SkippedPdfSource,
} from '../core/pdfIntegrity';
import { recordDiagnostic } from '../core/diagnostics';

const ROLLBACK_TEMP_PREFIX = '__ktava_rb_';

const DB_NAME = 'ktava-db';
const DB_VERSION = 2;
const OPFS_DIR_NAME = 'ktava-pdfs';

let dbPromise: Promise<IDBDatabase> | null = null;
let activeDb: IDBDatabase | null = null;

function resetDbConnection(db?: IDBDatabase): void {
  if (!db || activeDb === db) {
    activeDb = null;
    dbPromise = null;
  }
}

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (err) {
      dbPromise = null;
      reject(err);
      return;
    }

    req.onupgradeneeded = (event) => {
      const db = req.result;
      const oldVersion = event.oldVersion ?? 0;

      if (!db.objectStoreNames.contains('books')) {
        db.createObjectStore('books', { keyPath: 'contentHash' });
      }
      if (!db.objectStoreNames.contains('collections')) {
        db.createObjectStore('collections', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('settings')) {
        db.createObjectStore('settings', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('fileHandles')) {
        db.createObjectStore('fileHandles', { keyPath: 'contentHash' });
      }
      if (!db.objectStoreNames.contains('pdfBlobs')) {
        db.createObjectStore('pdfBlobs', { keyPath: 'contentHash' });
      }
      if (!db.objectStoreNames.contains('assets')) {
        db.createObjectStore('assets', { keyPath: 'id' });
      }
      // Etapa 2+: anotações granulares por página [contentHash, pageNumber]
      if (!db.objectStoreNames.contains('pageAnnotations')) {
        const paStore = db.createObjectStore('pageAnnotations', {
          keyPath: ['contentHash', 'pageNumber'],
        });
        paStore.createIndex('byBook', 'contentHash', { unique: false });
      }
      // Etapas 3–4: coleção independente de ligações (intra e entre livros)
      if (!db.objectStoreNames.contains('links')) {
        const linkStore = db.createObjectStore('links', { keyPath: 'id' });
        linkStore.createIndex('byFromBook', 'from.bookHash', { unique: false });
        linkStore.createIndex('byToBook', 'to.bookHash', { unique: false });
      }
      // Etapa 5: índice de busca por página [contentHash, pageNumber]
      // Preserva searchIndex em upgrades futuros (>= v2) em vez de apagá-lo incondicionalmente.
      if (!db.objectStoreNames.contains('searchIndex')) {
        const searchStore = db.createObjectStore('searchIndex', {
          keyPath: ['contentHash', 'pageNumber'],
        });
        searchStore.createIndex('byBook', 'contentHash', { unique: false });
      } else if (oldVersion > 0 && oldVersion < 2) {
        db.deleteObjectStore('searchIndex');
        const searchStore = db.createObjectStore('searchIndex', {
          keyPath: ['contentHash', 'pageNumber'],
        });
        searchStore.createIndex('byBook', 'contentHash', { unique: false });
      }
    };

    req.onblocked = () => {
      recordDiagnostic(
        'storage-error',
        'Abertura do banco local bloqueada por outra aba ou conexão.',
        { context: { dbName: DB_NAME, targetVersion: DB_VERSION } },
      );
    };

    req.onsuccess = () => {
      const db = req.result;
      activeDb = db;
      db.onclose = () => {
        resetDbConnection(db);
        recordDiagnostic(
          'storage-error',
          'Conexão do banco local foi encerrada inesperadamente.',
          { context: { dbName: DB_NAME } },
        );
      };
      db.onversionchange = () => {
        try {
          db.close();
        } finally {
          resetDbConnection(db);
        }
      };
      resolve(db);
    };

    req.onerror = () => {
      resetDbConnection();
      reject(
        req.error ?? new DOMException('Falha ao abrir IndexedDB', 'UnknownError'),
      );
    };
  });
  return dbPromise;
}

function idbReq<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () =>
      reject(
        tx.error ??
          new DOMException('Erro na transação IndexedDB', 'UnknownError'),
      );
    tx.onabort = () =>
      reject(
        tx.error ?? new DOMException('Transação IndexedDB abortada', 'AbortError'),
      );
  });
}

export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (navigator.storage && typeof navigator.storage.persist === 'function') {
      const persisted = await navigator.storage.persisted();
      if (persisted) return true;
      return await navigator.storage.persist();
    }
  } catch {
    // Ignorar se o navegador restringir em contexto não persistente
  }
  return false;
}

export async function loadSettings(): Promise<AppSettings> {
  const db = await openDb();
  const tx = db.transaction('settings', 'readonly');
  const saved = await idbReq<AppSettings | undefined>(
    tx.objectStore('settings').get('app'),
  );
  const defaults = createDefaultAppSettings();
  if (!saved) return defaults;
  const penDefaults = createDefaultPenAndMarginSettings();

  const toolbarItems = normalizeToolbarItems(
    saved.toolbarItems,
    defaults.toolbarItems,
  );

  const merged: AppSettings = {
    ...defaults,
    ...saved,
    pageAppearance: {
      ...defaults.pageAppearance,
      ...(saved.pageAppearance ?? {}),
    },
    homeCardVisibility: {
      ...defaults.homeCardVisibility,
      ...(saved.homeCardVisibility ?? {}),
    },
    penAndMargin: {
      ...penDefaults,
      ...(saved.penAndMargin ?? {}),
      defaultMarginBackgroundColor:
        saved.penAndMargin?.defaultMarginBackgroundColor ??
        penDefaults.defaultMarginBackgroundColor,
      defaultLeftMarginRatio:
        saved.penAndMargin?.defaultLeftMarginRatio ??
        penDefaults.defaultLeftMarginRatio,
      defaultRightMarginRatio:
        saved.penAndMargin?.defaultRightMarginRatio ??
        penDefaults.defaultRightMarginRatio,
      autoSaveInterval:
        saved.penAndMargin?.autoSaveInterval ?? penDefaults.autoSaveInterval,
      cursor: {
        ...penDefaults.cursor,
        ...(saved.penAndMargin?.cursor ?? {}),
      },
      shortcuts: {
        ...penDefaults.shortcuts,
        ...(saved.penAndMargin?.shortcuts ?? {}),
      },
      penPresets:
        Array.isArray(saved.penAndMargin?.penPresets) &&
        saved.penAndMargin.penPresets.length === 3
          ? saved.penAndMargin.penPresets
          : penDefaults.penPresets,
    },
    homeSections:
      Array.isArray(saved.homeSections) && saved.homeSections.length > 0
        ? saved.homeSections
        : defaults.homeSections,
    toolbarItems,
    splitScreen: {
      enabled: Boolean(saved.splitScreen?.enabled),
      secondaryBookHash: saved.splitScreen?.secondaryBookHash ?? null,
      splitRatio:
        typeof saved.splitScreen?.splitRatio === 'number' &&
        Number.isFinite(saved.splitScreen.splitRatio)
          ? Math.max(0.25, Math.min(0.75, saved.splitScreen.splitRatio))
          : 0.5,
    },
  };

  return sanitizeAppSettingsCore(merged, defaults);
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  const db = await openDb();
  const tx = db.transaction('settings', 'readwrite');
  tx.objectStore('settings').put({ ...settings, id: 'app' });
  await txDone(tx);
}

const SESSION_MIRROR_KEY = 'ktava:session-mirror:v1';

export function saveWorkspaceSessionSyncMirror(
  session: WorkspaceSessionState,
): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(SESSION_MIRROR_KEY, JSON.stringify(session));
    }
  } catch {
    // Ignora cota excedida
  }
}

export async function loadWorkspaceSession(): Promise<WorkspaceSessionState | null> {
  let idbSession: WorkspaceSessionState | null = null;
  try {
    const db = await openDb();
    const tx = db.transaction('settings', 'readonly');
    const saved = await idbReq<
      (WorkspaceSessionState & { id: string }) | undefined
    >(tx.objectStore('settings').get('session'));
    if (saved && saved.version === 1) {
      idbSession = saved;
    }
  } catch {
    idbSession = null;
  }

  let mirrorSession: WorkspaceSessionState | null = null;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(SESSION_MIRROR_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as WorkspaceSessionState;
        if (parsed && parsed.version === 1) {
          mirrorSession = parsed;
        }
      }
    }
  } catch {
    mirrorSession = null;
  }

  if (!idbSession) return mirrorSession;
  if (!mirrorSession) return idbSession;
  return (mirrorSession.updatedAt ?? 0) >= (idbSession.updatedAt ?? 0)
    ? mirrorSession
    : idbSession;
}

export async function saveWorkspaceSession(
  session: WorkspaceSessionState,
): Promise<void> {
  saveWorkspaceSessionSyncMirror(session);
  try {
    const db = await openDb();
    const tx = db.transaction('settings', 'readwrite');
    tx.objectStore('settings').put({ ...session, id: 'session' });
    await txDone(tx);
  } catch {
    // Espelho síncrono já preservado
  }
}

export async function loadAllBooks(): Promise<BookRecord[]> {
  const db = await openDb();
  const tx = db.transaction('books', 'readonly');
  const all = await idbReq<BookRecord[]>(tx.objectStore('books').getAll());
  return all ?? [];
}

export async function loadBook(contentHash: string): Promise<BookRecord | null> {
  const db = await openDb();
  const tx = db.transaction('books', 'readonly');
  const book = await idbReq<BookRecord | undefined>(
    tx.objectStore('books').get(contentHash),
  );
  return book ?? null;
}

export async function saveBook(book: BookRecord): Promise<void> {
  const db = await openDb();
  const tx = db.transaction('books', 'readwrite');
  tx.objectStore('books').put(book);
  await txDone(tx);
}

/**
 * Atualiza parcialmente um BookRecord dentro de uma única transação readwrite,
 * evitando que gravações completas antigas sobrescrevam metadados concorrentes
 * (como sumário manual, renomeações ou regras de numeração).
 */
export async function patchBook(
  contentHash: string,
  updater: (current: BookRecord) => BookRecord,
): Promise<BookRecord | null> {
  const db = await openDb();
  const tx = db.transaction('books', 'readwrite');
  const store = tx.objectStore('books');
  const done = txDone(tx);
  const current = await idbReq<BookRecord | undefined>(store.get(contentHash));
  if (!current) {
    await done;
    return null;
  }
  const updated = updater(current);
  store.put(updated);
  await done;
  return updated;
}

export async function removeBookFromLibrary(contentHash: string): Promise<void> {
  const db = await openDb();
  // pageAnnotations e links não são alterados aqui (preservados para reimportação).
  const tx = db.transaction(
    ['books', 'fileHandles', 'pdfBlobs', 'searchIndex'],
    'readwrite',
  );
  tx.objectStore('books').delete(contentHash);
  tx.objectStore('fileHandles').delete(contentHash);
  tx.objectStore('pdfBlobs').delete(contentHash);
  // Remove entradas do índice de busca deste livro para não poluir a busca global
  const searchIdx = tx.objectStore('searchIndex').index('byBook');
  const keys = await idbReq<IDBValidKey[]>(searchIdx.getAllKeys(contentHash));
  for (const key of keys ?? []) {
    tx.objectStore('searchIndex').delete(key);
  }
  // Mantém pageAnnotations e links caso o mesmo PDF (mesmo hash) seja reimportado no futuro.
  await txDone(tx);
  await deletePdfFromOpfs(contentHash, (err) => {
    recordDiagnostic(
      'storage-error',
      'Falha ao remover cópia do PDF no OPFS após remover livro da biblioteca.',
      {
        stack: err instanceof Error ? err.stack : undefined,
        context: { contentHash },
      },
    );
  });
}

export async function loadCollections(): Promise<CollectionRecord[]> {
  const db = await openDb();
  const tx = db.transaction('collections', 'readonly');
  const cols = await idbReq<CollectionRecord[]>(
    tx.objectStore('collections').getAll(),
  );
  return (cols ?? []).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
}

export async function saveCollection(collection: CollectionRecord): Promise<void> {
  const db = await openDb();
  const tx = db.transaction('collections', 'readwrite');
  tx.objectStore('collections').put(collection);
  await txDone(tx);
}

export async function renameCollection(
  collectionId: string,
  newName: string,
): Promise<CollectionRecord | null> {
  const trimmed = newName.trim();
  if (!trimmed) return null;
  return updateCollection(collectionId, { name: trimmed });
}

export async function updateCollection(
  collectionId: string,
  patch: Partial<
    Pick<CollectionRecord, 'name' | 'kind' | 'palette' | 'texture' | 'labelCode'>
  >,
): Promise<CollectionRecord | null> {
  const db = await openDb();
  const tx = db.transaction('collections', 'readwrite');
  const store = tx.objectStore('collections');
  const existing = await idbReq<CollectionRecord | undefined>(
    store.get(collectionId),
  );
  if (!existing) return null;
  const nextName =
    patch.name !== undefined ? patch.name.trim() || existing.name : existing.name;
  const updated: CollectionRecord = {
    ...existing,
    ...patch,
    name: nextName,
  };
  store.put(updated);
  await txDone(tx);
  return updated;
}

export async function deleteCollection(collectionId: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(['collections', 'books'], 'readwrite');
  tx.objectStore('collections').delete(collectionId);
  const books = await idbReq<BookRecord[]>(tx.objectStore('books').getAll());
  for (const book of books ?? []) {
    if (book.collectionIds.includes(collectionId)) {
      tx.objectStore('books').put({
        ...book,
        collectionIds: book.collectionIds.filter((id) => id !== collectionId),
      });
    }
  }
  await txDone(tx);
}

// ============================================================================
// Índice de busca textual por livro/página (Etapa 5)
// ============================================================================

export async function loadBookSearchIndex(
  contentHash: string,
): Promise<SearchIndexPageRecord[]> {
  const db = await openDb();
  const tx = db.transaction('searchIndex', 'readonly');
  const list = await idbReq<SearchIndexPageRecord[]>(
    tx.objectStore('searchIndex').index('byBook').getAll(contentHash),
  );
  return (list ?? []).sort((a, b) => a.pageNumber - b.pageNumber);
}

export async function loadBookIndexedPageNumbers(
  contentHash: string,
): Promise<Set<number>> {
  const db = await openDb();
  const tx = db.transaction('searchIndex', 'readonly');
  const keys = await idbReq<Array<[string, number]>>(
    tx
      .objectStore('searchIndex')
      .index('byBook')
      .getAllKeys(contentHash) as unknown as IDBRequest<Array<[string, number]>>,
  );
  const set = new Set<number>();
  for (const k of keys ?? []) {
    if (Array.isArray(k) && typeof k[1] === 'number') {
      set.add(k[1]);
    }
  }
  return set;
}

export async function saveSearchIndexPages(
  records: SearchIndexPageRecord[],
): Promise<void> {
  if (records.length === 0) return;
  const db = await openDb();
  const tx = db.transaction('searchIndex', 'readwrite');
  const store = tx.objectStore('searchIndex');
  for (const rec of records) {
    store.put(rec);
  }
  await txDone(tx);
}

export interface LibraryTextSearchHit {
  contentHash: string;
  pageNumber: number;
  snippet: string;
  before: string;
  match: string;
  after: string;
  isRtl: boolean;
}

export async function searchLibraryIndex(
  query: string,
  allowedBookHashes?: Set<string>,
  maxResults = 160,
): Promise<{ hits: LibraryTextSearchHit[]; indexedBooksCount: number }> {
  const db = await openDb();
  const tx = db.transaction('searchIndex', 'readonly');
  const store = tx.objectStore('searchIndex');
  const hits: LibraryTextSearchHit[] = [];
  const seenBooks = new Set<string>();

  await new Promise<void>((resolve, reject) => {
    const req = store.openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) {
        resolve();
        return;
      }
      const rec = cursor.value as SearchIndexPageRecord;
      if (!allowedBookHashes || allowedBookHashes.has(rec.contentHash)) {
        seenBooks.add(rec.contentHash);
        if (hits.length < maxResults && rec.rawText.trim().length > 0) {
          const excerpt = extractSearchExcerpt(
            rec.rawText,
            query,
            rec.normalizedText,
          );
          if (excerpt) {
            hits.push({
              contentHash: rec.contentHash,
              pageNumber: rec.pageNumber,
              snippet: excerpt.snippet,
              before: excerpt.before,
              match: excerpt.match,
              after: excerpt.after,
              isRtl: excerpt.isRtl,
            });
          }
        }
      }
      cursor.continue();
    };
    req.onerror = () => reject(req.error);
  });

  return { hits, indexedBooksCount: seenBooks.size };
}

// ============================================================================
// Anotações granulares por página ([contentHash, pageNumber])
// ============================================================================

export async function loadPageAnnotation(
  contentHash: string,
  pageNumber: number,
): Promise<PageAnnotationRecord> {
  const db = await openDb();
  const tx = db.transaction('pageAnnotations', 'readonly');
  const record = await idbReq<PageAnnotationRecord | undefined>(
    tx.objectStore('pageAnnotations').get([contentHash, pageNumber]),
  );
  if (record) return record;
  return {
    contentHash,
    pageNumber,
    strokes: [],
    blocks: [],
    pdfAnchors: [],
    updatedAt: 0,
  };
}

function resolveLogicalUpdatedAt(updatedAt: number): number {
  return Number.isFinite(updatedAt) && updatedAt > 0 ? updatedAt : Date.now();
}

function applyPageAnnotationWrite(
  store: IDBObjectStore,
  record: PageAnnotationRecord,
  tx: IDBTransaction,
  callbacks?: {
    onSyncError?: (err: unknown) => void;
    onWillApply?: () => void;
    onApplied?: (applied: boolean) => void;
  },
): void {
  const nextUpdatedAt = resolveLogicalUpdatedAt(record.updatedAt);
  const isEmpty =
    record.strokes.length === 0 &&
    record.blocks.length === 0 &&
    record.pdfAnchors.length === 0;
  const getReq = store.get([record.contentHash, record.pageNumber]);
  getReq.onsuccess = () => {
    try {
      const existing = getReq.result as PageAnnotationRecord | undefined;
      if (
        existing &&
        Number.isFinite(existing.updatedAt) &&
        existing.updatedAt > nextUpdatedAt
      ) {
        // Ignora escrita logicamente mais antiga para impedir regressão fora de ordem
        // e evita mutações acopladas (links/assets) via onWillApply.
        callbacks?.onApplied?.(false);
        return;
      }
      callbacks?.onWillApply?.();
      if (isEmpty) {
        store.delete([record.contentHash, record.pageNumber]);
      } else {
        store.put({
          ...record,
          updatedAt: nextUpdatedAt,
        });
      }
      callbacks?.onApplied?.(true);
    } catch (err) {
      callbacks?.onSyncError?.(err);
      try {
        tx.abort();
      } catch {
        // Transação já pode estar abortada
      }
    }
  };
}

export async function savePageAnnotationWithStatus(
  record: PageAnnotationRecord,
): Promise<{ applied: boolean }> {
  const db = await openDb();
  const tx = db.transaction('pageAnnotations', 'readwrite');
  const store = tx.objectStore('pageAnnotations');
  let syncError: unknown = null;
  let applied = false;
  applyPageAnnotationWrite(store, record, tx, {
    onSyncError: (err) => {
      syncError = err;
    },
    onApplied: (wasApplied) => {
      applied = wasApplied;
    },
  });
  try {
    await txDone(tx);
    return { applied };
  } catch (err) {
    throw syncError ?? err;
  }
}

export async function savePageAnnotation(
  record: PageAnnotationRecord,
): Promise<void> {
  await savePageAnnotationWithStatus(record);
}

/**
 * Grava uma página de anotações e aplica adições/exclusões de ligações em uma
 * única transação atômica multi-store (pageAnnotations + links).
 * Caso a gravação da página seja ignorada como logicamente mais antiga,
 * nenhuma mutação de link é aplicada.
 */
export async function savePageAnnotationWithLinks(
  record: PageAnnotationRecord,
  linksToUpsert: LinkRecord[],
  linkIdsToDelete: string[],
): Promise<{ applied: boolean }> {
  const db = await openDb();
  const tx = db.transaction(['pageAnnotations', 'links'], 'readwrite');
  const paStore = tx.objectStore('pageAnnotations');
  const linkStore = tx.objectStore('links');
  let syncError: unknown = null;
  let applied = false;
  applyPageAnnotationWrite(paStore, record, tx, {
    onSyncError: (err) => {
      syncError = err;
    },
    onWillApply: () => {
      for (const id of linkIdsToDelete) {
        linkStore.delete(id);
      }
      for (const link of linksToUpsert) {
        linkStore.put(link);
      }
    },
    onApplied: (wasApplied) => {
      applied = wasApplied;
    },
  });
  try {
    await txDone(tx);
    return { applied };
  } catch (err) {
    throw syncError ?? err;
  }
}

export async function loadLinksForBook(
  contentHash: string,
): Promise<LinkRecord[]> {
  const db = await openDb();
  const tx = db.transaction('links', 'readonly');
  const store = tx.objectStore('links');
  const [fromLinks, toLinks] = await Promise.all([
    idbReq<LinkRecord[]>(store.index('byFromBook').getAll(contentHash)),
    idbReq<LinkRecord[]>(store.index('byToBook').getAll(contentHash)),
  ]);
  const map = new Map<string, LinkRecord>();
  for (const link of [...(fromLinks ?? []), ...(toLinks ?? [])]) {
    map.set(link.id, link);
  }
  return Array.from(map.values());
}

export async function saveLink(link: LinkRecord): Promise<void> {
  const db = await openDb();
  const tx = db.transaction('links', 'readwrite');
  tx.objectStore('links').put(link);
  await txDone(tx);
}

export async function deleteLink(id: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction('links', 'readwrite');
  tx.objectStore('links').delete(id);
  await txDone(tx);
}

export async function syncBookLinks(
  prevIds: string[],
  nextLinks: LinkRecord[],
): Promise<void> {
  const db = await openDb();
  const tx = db.transaction('links', 'readwrite');
  const store = tx.objectStore('links');
  const nextIdSet = new Set(nextLinks.map((l) => l.id));
  for (const id of prevIds) {
    if (!nextIdSet.has(id)) {
      store.delete(id);
    }
  }
  for (const link of nextLinks) {
    store.put(link);
  }
  await txDone(tx);
}

export async function saveAsset(asset: AssetRecord): Promise<void> {
  const db = await openDb();
  const tx = db.transaction('assets', 'readwrite');
  tx.objectStore('assets').put(asset);
  await txDone(tx);
}

export async function loadAsset(id: string): Promise<AssetRecord | null> {
  const db = await openDb();
  const tx = db.transaction('assets', 'readonly');
  const rec = await idbReq<AssetRecord | undefined>(
    tx.objectStore('assets').get(id),
  );
  return rec ?? null;
}

export async function deleteAsset(id: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction('assets', 'readwrite');
  tx.objectStore('assets').delete(id);
  await txDone(tx);
}

/**
 * Grava uma página de anotações e um AssetRecord em uma única transação
 * atômica multi-store (pageAnnotations + assets). Se a gravação da página
 * falhar ou for ignorada como logicamente mais antiga, nenhum asset órfão é gravado.
 */
export async function savePageAnnotationWithAsset(
  record: PageAnnotationRecord,
  asset: AssetRecord,
): Promise<{ applied: boolean }> {
  const db = await openDb();
  const tx = db.transaction(['pageAnnotations', 'assets'], 'readwrite');
  const paStore = tx.objectStore('pageAnnotations');
  const assetStore = tx.objectStore('assets');
  let syncError: unknown = null;
  let applied = false;
  applyPageAnnotationWrite(paStore, record, tx, {
    onSyncError: (err) => {
      syncError = err;
    },
    onWillApply: () => {
      assetStore.put(asset);
    },
    onApplied: (wasApplied) => {
      applied = wasApplied;
    },
  });
  try {
    await txDone(tx);
    return { applied };
  } catch (err) {
    throw syncError ?? err;
  }
}

export interface PendingAnchorCommit {
  contentHash: string;
  pageNumber: number;
  anchor: PdfAnchorRecord;
}

/**
 * Confirma um LinkRecord junto com âncoras pendentes ainda não persistidas
 * em uma única transação atômica multi-store (pageAnnotations + links).
 * Retorna os registros de página atualizados para sincronizar memória e abas.
 */
export async function saveLinkWithAnchors(
  link: LinkRecord,
  pendingAnchors: PendingAnchorCommit[],
): Promise<PageAnnotationRecord[]> {
  const db = await openDb();
  const tx = db.transaction(['pageAnnotations', 'links'], 'readwrite');
  const paStore = tx.objectStore('pageAnnotations');
  const linkStore = tx.objectStore('links');
  const done = txDone(tx);
  // Evita unhandledRejection caso uma chamada síncrona lance erro antes de `await done`
  done.catch(() => {});

  // Agrupa âncoras por (contentHash, pageNumber)
  const grouped = new Map<string, { contentHash: string; pageNumber: number; anchors: PdfAnchorRecord[] }>();
  for (const item of pendingAnchors) {
    const k = `${item.contentHash}:${item.pageNumber}`;
    let entry = grouped.get(k);
    if (!entry) {
      entry = { contentHash: item.contentHash, pageNumber: item.pageNumber, anchors: [] };
      grouped.set(k, entry);
    }
    if (!entry.anchors.some((a) => a.id === item.anchor.id)) {
      entry.anchors.push(item.anchor);
    }
  }

  const updatedPages: PageAnnotationRecord[] = [];
  for (const group of grouped.values()) {
    const existing = await idbReq<PageAnnotationRecord | undefined>(
      paStore.get([group.contentHash, group.pageNumber]),
    );
    const base: PageAnnotationRecord = existing ?? {
      contentHash: group.contentHash,
      pageNumber: group.pageNumber,
      strokes: [],
      blocks: [],
      pdfAnchors: [],
      updatedAt: 0,
    };
    const mergedAnchors = [...base.pdfAnchors];
    for (const anchor of group.anchors) {
      if (!mergedAnchors.some((a) => a.id === anchor.id)) {
        mergedAnchors.push(anchor);
      }
    }
    const nextRecord: PageAnnotationRecord = {
      ...base,
      pdfAnchors: mergedAnchors,
      updatedAt: Math.max(Date.now(), (existing?.updatedAt ?? 0) + 1),
    };
    paStore.put(nextRecord);
    updatedPages.push(nextRecord);
  }

  linkStore.put(link);
  await done;
  return updatedPages;
}

/**
 * Remove com segurança apenas os assets candidatos que não são referenciados
 * por nenhuma página persistida no banco e não estão protegidos (ex.: undo/redo).
 * Percorre pageAnnotations via cursor para evitar carregar todos os traços na RAM.
 */
export async function deleteUnreferencedAssets(
  candidateIds: Iterable<string>,
  protectedIds: ReadonlySet<string> = new Set(),
): Promise<string[]> {
  const candidates = Array.from(new Set(Array.from(candidateIds).filter(Boolean))).filter(
    (id) => !protectedIds.has(id),
  );
  if (candidates.length === 0) return [];
  const candidateSet = new Set(candidates);

  const db = await openDb();
  const tx = db.transaction(['pageAnnotations', 'assets'], 'readwrite');
  const paStore = tx.objectStore('pageAnnotations');
  const assetStore = tx.objectStore('assets');
  const done = txDone(tx);
  done.catch(() => {});

  const referenced = new Set<string>();
  await new Promise<void>((resolve, reject) => {
    const req = paStore.openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) {
        resolve();
        return;
      }
      const page = cursor.value as PageAnnotationRecord;
      for (const blk of page.blocks) {
        if (blk.assetId && candidateSet.has(blk.assetId)) {
          referenced.add(blk.assetId);
        }
      }
      if (referenced.size >= candidateSet.size) {
        resolve();
        return;
      }
      cursor.continue();
    };
    req.onerror = () =>
      reject(req.error ?? new Error('Falha ao verificar referências de assets.'));
  });

  const deleted: string[] = [];
  for (const id of candidates) {
    if (!referenced.has(id) && !protectedIds.has(id)) {
      assetStore.delete(id);
      deleted.push(id);
    }
  }
  await done;
  return deleted;
}

// ============================================================================
// Armazenamento do PDF: File System Access API -> OPFS -> IndexedDB Blob
// ============================================================================

async function getOpfsDir(): Promise<FileSystemDirectoryHandle | null> {
  try {
    if (
      typeof navigator !== 'undefined' &&
      navigator.storage &&
      typeof navigator.storage.getDirectory === 'function'
    ) {
      const root = await navigator.storage.getDirectory();
      return await root.getDirectoryHandle(OPFS_DIR_NAME, { create: true });
    }
  } catch {
    return null;
  }
  return null;
}

async function savePdfToOpfs(
  contentHash: string,
  buffer: ArrayBuffer,
): Promise<boolean> {
  const dir = await getOpfsDir();
  if (!dir) return false;
  let existedBefore = false;
  try {
    await dir.getFileHandle(`${contentHash}.pdf`);
    existedBefore = true;
  } catch {
    existedBefore = false;
  }

  let writable: FileSystemWritableFileStream | null = null;
  try {
    const fileHandle = await dir.getFileHandle(`${contentHash}.pdf`, {
      create: true,
    });
    writable = await fileHandle.createWritable();
    await writable.write(buffer);
    await writable.close();
    writable = null;
    return true;
  } catch {
    if (writable) {
      try {
        await writable.abort();
      } catch {
        // Ignora falha ao abortar stream já interrompido
      }
    }
    if (!existedBefore) {
      await deletePdfFromOpfs(contentHash);
    }
    return false;
  }
}

async function readPdfFromOpfs(contentHash: string): Promise<ArrayBuffer | null> {
  const dir = await getOpfsDir();
  if (!dir) return null;
  try {
    const fileHandle = await dir.getFileHandle(`${contentHash}.pdf`);
    const file = await fileHandle.getFile();
    return await file.arrayBuffer();
  } catch {
    return null;
  }
}

async function deletePdfFromOpfs(
  contentHash: string,
  onError?: (err: unknown) => void,
): Promise<void> {
  const dir = await getOpfsDir();
  if (!dir) return;
  try {
    await dir.removeEntry(`${contentHash}.pdf`);
  } catch (err) {
    const errName = (err as { name?: string } | null)?.name;
    if (errName !== 'NotFoundError') {
      onError?.(err);
    }
  }
}

export async function storePdfBinaryOrHandle(params: {
  contentHash: string;
  buffer: ArrayBuffer;
  fileHandle?: FileSystemFileHandle | null;
}): Promise<PdfStorageMode> {
  const { contentHash, buffer, fileHandle } = params;
  if (buffer.byteLength === 0) {
    throw new Error('Falha ao salvar PDF: buffer vazio (0 bytes).');
  }
  await requestPersistentStorage();

  if (fileHandle) {
    try {
      const db = await openDb();
      const tx = db.transaction('fileHandles', 'readwrite');
      tx.objectStore('fileHandles').put({ contentHash, handle: fileHandle });
      await txDone(tx);
      return 'fs-handle';
    } catch {
      // Se falhar ao serializar handle no IndexedDB, salva cópia no OPFS
    }
  }

  const savedInOpfs = await savePdfToOpfs(contentHash, buffer);
  if (savedInOpfs) {
    await deletePdfFromIdb(contentHash);
    return 'opfs';
  }

  const db = await openDb();
  const tx = db.transaction('pdfBlobs', 'readwrite');
  tx.objectStore('pdfBlobs').put({
    contentHash,
    blob: new Blob([buffer], { type: 'application/pdf' }),
  });
  await txDone(tx);
  await deletePdfFromOpfs(contentHash);
  return 'idb';
}

export async function updateFileHandleForBook(
  contentHash: string,
  fileHandle: FileSystemFileHandle,
): Promise<void> {
  const db = await openDb();
  const tx = db.transaction('fileHandles', 'readwrite');
  tx.objectStore('fileHandles').put({ contentHash, handle: fileHandle });
  await txDone(tx);
}

/**
 * Remove o binário/handle recém-gravado caso a persistência de metadados do
 * livro falhe durante a importação, evitando arquivos órfãos no armazenamento.
 */
export async function rollbackStoredPdf(
  contentHash: string,
  writtenMode: PdfStorageMode,
): Promise<void> {
  if (writtenMode === 'fs-handle') {
    await deleteFileHandleForBook(contentHash);
    return;
  }
  if (writtenMode === 'opfs') {
    await deletePdfFromOpfs(contentHash);
    return;
  }
  await deletePdfFromIdb(contentHash);
}

export interface PdfLoadResult {
  buffer: ArrayBuffer | null;
  source?: PdfStorageSource;
  needsPermission?: boolean;
  handle?: FileSystemFileHandle;
  error?: string;
  failureReason?: PdfIntegrityFailureReason;
  integrityMismatch?: boolean;
  usedFallbackSource?: boolean;
  skippedSources?: SkippedPdfSource[];
}

async function readPdfFromIdb(contentHash: string): Promise<ArrayBuffer | null> {
  try {
    const db = await openDb();
    const tx = db.transaction('pdfBlobs', 'readonly');
    const blobRecord = await idbReq<
      { contentHash: string; blob: Blob } | undefined
    >(tx.objectStore('pdfBlobs').get(contentHash));
    if (blobRecord?.blob) {
      return await blobRecord.blob.arrayBuffer();
    }
  } catch {
    return null;
  }
  return null;
}

async function readPdfFromFileHandle(
  contentHash: string,
  allowInteractivePrompt: boolean,
): Promise<HandleReadOutcome<FileSystemFileHandle>> {
  try {
    const db = await openDb();
    const tx = db.transaction('fileHandles', 'readonly');
    const record = await idbReq<
      { contentHash: string; handle: FileSystemFileHandle } | undefined
    >(tx.objectStore('fileHandles').get(contentHash));

    if (!record?.handle) {
      return {};
    }

    const permApi = record.handle as FileSystemFileHandle & {
      queryPermission?: (desc: { mode: 'read' }) => Promise<PermissionState>;
      requestPermission?: (desc: { mode: 'read' }) => Promise<PermissionState>;
    };
    let state: PermissionState = 'granted';
    if (typeof permApi.queryPermission === 'function') {
      state = await permApi.queryPermission({ mode: 'read' });
    }
    if (
      state !== 'granted' &&
      allowInteractivePrompt &&
      typeof permApi.requestPermission === 'function'
    ) {
      try {
        state = await permApi.requestPermission({ mode: 'read' });
      } catch {
        return { needsPermission: true, handle: record.handle };
      }
    }
    if (state !== 'granted') {
      return { needsPermission: true, handle: record.handle };
    }
    const file = await record.handle.getFile();
    return { buffer: await file.arrayBuffer(), handle: record.handle };
  } catch {
    return { error: true };
  }
}

export async function loadPdfBuffer(book: BookRecord): Promise<PdfLoadResult> {
  return resolveVerifiedPdfFromSources<FileSystemFileHandle>({
    expectedHash: book.contentHash,
    storageMode: book.storageMode,
    allowInteractivePermissionPrompt: true,
    fallbackOnPermissionRequired: false,
    readHandle: () => readPdfFromFileHandle(book.contentHash, true),
    readOpfs: () => readPdfFromOpfs(book.contentHash),
    readIdb: () => readPdfFromIdb(book.contentHash),
  });
}

// ============================================================================
// Etapa 6: Backup, Restauração, Relatório de Armazenamento e Limpeza de Cache
// ============================================================================

export async function loadAllPageAnnotations(): Promise<PageAnnotationRecord[]> {
  const db = await openDb();
  const tx = db.transaction('pageAnnotations', 'readonly');
  const all = await idbReq<PageAnnotationRecord[]>(
    tx.objectStore('pageAnnotations').getAll(),
  );
  return all ?? [];
}

/**
 * Percorre pageAnnotations e links via cursor readonly para calcular resumos
 * por livro sem reter todos os registros e vetores de traços em memória.
 */
export async function loadAnnotationStatsSummary(): Promise<BookAnnotationStatsSnapshot> {
  const db = await openDb();
  const tx = db.transaction(['pageAnnotations', 'links'], 'readonly');
  const acc = createBookAnnotationSummaryAccumulator();

  const scanStore = <T>(storeName: string, onValue: (val: T) => void) =>
    new Promise<void>((resolve, reject) => {
      const req = tx.objectStore(storeName).openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          resolve();
          return;
        }
        onValue(cursor.value as T);
        cursor.continue();
      };
      req.onerror = () => reject(req.error ?? new Error(`Falha ao ler ${storeName}`));
    });

  await Promise.all([
    scanStore<PageAnnotationRecord>('pageAnnotations', (ann) => {
      acc.addPageAnnotation(ann);
    }),
    scanStore<LinkRecord>('links', (link) => {
      acc.addLink(link);
    }),
  ]);
  await txDone(tx);
  return acc.finalize();
}

export async function loadAllPageAnnotationsForBook(
  contentHash: string,
): Promise<Record<number, PageAnnotationRecord>> {
  const db = await openDb();
  const tx = db.transaction('pageAnnotations', 'readonly');
  const list = await idbReq<PageAnnotationRecord[]>(
    tx.objectStore('pageAnnotations').index('byBook').getAll(contentHash),
  );
  const map: Record<number, PageAnnotationRecord> = {};
  for (const rec of list ?? []) {
    map[rec.pageNumber] = rec;
  }
  return map;
}

export async function loadAllLinks(): Promise<LinkRecord[]> {
  const db = await openDb();
  const tx = db.transaction('links', 'readonly');
  const all = await idbReq<LinkRecord[]>(tx.objectStore('links').getAll());
  return all ?? [];
}

export async function loadAllAssets(): Promise<AssetRecord[]> {
  const db = await openDb();
  const tx = db.transaction('assets', 'readonly');
  const all = await idbReq<AssetRecord[]>(tx.objectStore('assets').getAll());
  return all ?? [];
}

export interface PdfBackupReadResult {
  buffer: ArrayBuffer | null;
  source?: PdfStorageSource;
  reason?: 'ok' | PdfIntegrityFailureReason | 'error';
  error?: string;
  usedFallbackSource?: boolean;
  skippedSources?: SkippedPdfSource[];
}

/**
 * Lê e verifica a integridade do PDF para backup sem disparar prompts
 * interativos de permissão. Caso o handle externo esteja alterado ou sem
 * permissão, procura uma cópia interna válida no OPFS ou IndexedDB.
 */
export async function readPdfForBackupWithStatus(
  book: BookRecord,
): Promise<PdfBackupReadResult> {
  const result = await resolveVerifiedPdfFromSources<FileSystemFileHandle>({
    expectedHash: book.contentHash,
    storageMode: book.storageMode,
    allowInteractivePermissionPrompt: false,
    fallbackOnPermissionRequired: true,
    readHandle: () => readPdfFromFileHandle(book.contentHash, false),
    readOpfs: () => readPdfFromOpfs(book.contentHash),
    readIdb: () => readPdfFromIdb(book.contentHash),
  });

  if (result.buffer) {
    return {
      buffer: result.buffer,
      source: result.source,
      reason: 'ok',
      usedFallbackSource: result.usedFallbackSource,
      skippedSources: result.skippedSources,
    };
  }

  return {
    buffer: null,
    reason: result.failureReason ?? 'missing',
    error: result.error,
    skippedSources: result.skippedSources,
  };
}

/**
 * Lê o PDF verificado para backup sem disparar prompts interativos de permissão.
 */
export async function readPdfBufferForBackup(
  book: BookRecord,
): Promise<ArrayBuffer | null> {
  const result = await readPdfForBackupWithStatus(book);
  return result.buffer;
}

export async function getExistingPdfHashes(): Promise<Set<string>> {
  const opfsHashes: string[] = [];
  try {
    const dir = await getOpfsDir();
    if (dir) {
      const iterableDir = dir as unknown as {
        keys?: () => AsyncIterable<string>;
      };
      if (typeof iterableDir.keys === 'function') {
        for await (const name of iterableDir.keys()) {
          if (!name.endsWith('.pdf') || name.startsWith(ROLLBACK_TEMP_PREFIX)) {
            continue;
          }
          opfsHashes.push(name.slice(0, -4));
        }
      }
    }
  } catch {
    // Ignora falha ao listar OPFS
  }

  const idbHashes: string[] = [];
  try {
    const db = await openDb();
    const tx = db.transaction('pdfBlobs', 'readonly');
    const keys = await idbReq<IDBValidKey[]>(tx.objectStore('pdfBlobs').getAllKeys());
    for (const key of keys ?? []) {
      if (typeof key === 'string' && !key.startsWith(ROLLBACK_TEMP_PREFIX)) {
        idbHashes.push(key);
      }
    }
  } catch {
    // Ignora
  }

  return collectVerifiedExistingPdfHashes({
    opfsHashes,
    idbHashes,
    readOpfsBuffer: (hash) => readPdfFromOpfs(hash),
    readIdbBuffer: (hash) => readPdfFromIdb(hash),
  });
}

export async function computeStorageOverviewReport(
  books: BookRecord[],
): Promise<StorageOverviewReport> {
  const db = await openDb();

  // 1. Medir tamanho real de armazenamento de PDFs locais (OPFS + IDB)
  const pdfBytesByBook: Record<string, number> = {};
  try {
    const dir = await getOpfsDir();
    if (dir) {
      for (const book of books) {
        try {
          const fh = await dir.getFileHandle(`${book.contentHash}.pdf`);
          const file = await fh.getFile();
          pdfBytesByBook[book.contentHash] = file.size;
        } catch {
          // Não está no OPFS
        }
      }
    }
  } catch {
    // OPFS indisponível
  }

  const pdfBlobTx = db.transaction('pdfBlobs', 'readonly');
  const blobRecords = await idbReq<Array<{ contentHash: string; blob: Blob }>>(
    pdfBlobTx.objectStore('pdfBlobs').getAll(),
  );
  for (const rec of blobRecords ?? []) {
    if (rec?.contentHash?.startsWith(ROLLBACK_TEMP_PREFIX)) continue;
    if (!pdfBytesByBook[rec.contentHash]) {
      pdfBytesByBook[rec.contentHash] = rec.blob?.size ?? 0;
    }
  }
  for (const book of books) {
    if (pdfBytesByBook[book.contentHash] === undefined) {
      // Para fs-handle sem cópia no navegador, exibe 0 de cota de origem (ou tamanho se armazenado internamente)
      pdfBytesByBook[book.contentHash] =
        book.storageMode === 'fs-handle' ? 0 : Math.max(0, book.fileSize || 0);
    }
  }

  // 2. Medir anotações e ativos por livro
  const [annotations, assets, searchRecords] = await Promise.all([
    loadAllPageAnnotations(),
    loadAllAssets(),
    (async () => {
      const tx = db.transaction('searchIndex', 'readonly');
      return (
        (await idbReq<SearchIndexPageRecord[]>(
          tx.objectStore('searchIndex').getAll(),
        )) ?? []
      );
    })(),
  ]);

  const assetSizeById = new Map<string, number>();
  for (const a of assets) {
    assetSizeById.set(a.id, a.blob?.size ?? 0);
  }

  const annotationStatsByBook: Record<
    string,
    { bytes: number; pagesCount: number }
  > = {};
  const assetIdsByBook = new Map<string, Set<string>>();

  for (const ann of annotations) {
    const prev = annotationStatsByBook[ann.contentHash] ?? {
      bytes: 0,
      pagesCount: 0,
    };
    prev.bytes += estimateJsonBytes(ann);
    prev.pagesCount += 1;
    annotationStatsByBook[ann.contentHash] = prev;

    for (const blk of ann.blocks) {
      if (blk.assetId) {
        let set = assetIdsByBook.get(ann.contentHash);
        if (!set) {
          set = new Set<string>();
          assetIdsByBook.set(ann.contentHash, set);
        }
        set.add(blk.assetId);
      }
    }
  }

  const assetBytesByBook: Record<string, number> = {};
  for (const [hash, ids] of assetIdsByBook.entries()) {
    let sum = 0;
    for (const id of ids) {
      sum += assetSizeById.get(id) ?? 0;
    }
    assetBytesByBook[hash] = sum;
  }

  // 3. Medir índice de busca por livro
  const searchStatsByBook: Record<string, { bytes: number; pagesCount: number }> =
    {};
  let searchIndexTotalBytes = 0;
  for (const rec of searchRecords) {
    const bytes = estimateJsonBytes(rec);
    searchIndexTotalBytes += bytes;
    const prev = searchStatsByBook[rec.contentHash] ?? {
      bytes: 0,
      pagesCount: 0,
    };
    prev.bytes += bytes;
    prev.pagesCount += 1;
    searchStatsByBook[rec.contentHash] = prev;
  }

  const breakdown = aggregateBookStorageBreakdowns({
    books,
    pdfBytesByBook,
    annotationStatsByBook,
    assetBytesByBook,
    searchStatsByBook,
  });

  // 4. Medir CacheStorage (Service Worker / offline cache)
  let cacheStorageBytes = 0;
  try {
    if (typeof caches !== 'undefined') {
      const names = await caches.keys();
      for (const name of names) {
        const cache = await caches.open(name);
        const requests = await cache.keys();
        for (const req of requests) {
          const resp = await cache.match(req);
          if (resp) {
            const cl = resp.headers.get('content-length');
            if (cl && /^\d+$/.test(cl)) {
              cacheStorageBytes += Number(cl);
            } else {
              const buf = await resp.clone().arrayBuffer();
              cacheStorageBytes += buf.byteLength;
            }
          }
        }
      }
    }
  } catch {
    // CacheStorage inacessível em contexto restrito
  }

  // 5. Estimativa global e status de persistência
  let persisted: boolean | null = null;
  let quotaBytes: number | null = null;
  let usageBytes: number | null = null;
  try {
    if (navigator.storage) {
      if (typeof navigator.storage.persisted === 'function') {
        persisted = await navigator.storage.persisted();
      }
      if (typeof navigator.storage.estimate === 'function') {
        const est = await navigator.storage.estimate();
        quotaBytes = typeof est.quota === 'number' ? est.quota : null;
        usageBytes = typeof est.usage === 'number' ? est.usage : null;
      }
    }
  } catch {
    // Ignorar
  }

  const userDataTotalBytes = breakdown.reduce(
    (sum, b) => sum + b.pdfBytes + b.annotationsBytes + b.assetsBytes,
    0,
  );

  return {
    persisted,
    quotaBytes,
    usageBytes,
    cacheStorageBytes,
    searchIndexTotalBytes,
    userDataTotalBytes,
    books: breakdown,
  };
}

/**
 * Limpa caches regeneráveis (CacheStorage do navegador e índice de busca em IndexedDB)
 * SEM apagar livros, PDFs, anotações, ligações, recortes, coleções ou sessão.
 */
export async function clearRuntimeCachePreservingUserData(): Promise<{
  clearedCachesCount: number;
  clearedSearchIndexPages: number;
}> {
  let clearedCachesCount = 0;
  try {
    if (typeof caches !== 'undefined') {
      const names = await caches.keys();
      for (const name of names) {
        const deleted = await caches.delete(name);
        if (deleted) clearedCachesCount++;
      }
    }
  } catch {
    // Ignora indisponibilidade de CacheStorage
  }

  const db = await openDb();
  const countTx = db.transaction('searchIndex', 'readonly');
  const clearedSearchIndexPages = await idbReq<number>(
    countTx.objectStore('searchIndex').count(),
  );

  const clearTx = db.transaction('searchIndex', 'readwrite');
  clearTx.objectStore('searchIndex').clear();
  await txDone(clearTx);

  return {
    clearedCachesCount,
    clearedSearchIndexPages: clearedSearchIndexPages ?? 0,
  };
}

async function readPdfBlobRecordFromIdb(
  contentHash: string,
): Promise<Blob | null> {
  try {
    const db = await openDb();
    const tx = db.transaction('pdfBlobs', 'readonly');
    const blobRecord = await idbReq<
      { contentHash: string; blob: Blob } | undefined
    >(tx.objectStore('pdfBlobs').get(contentHash));
    return blobRecord?.blob ?? null;
  } catch {
    return null;
  }
}

async function deletePdfFromIdb(contentHash: string): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction('pdfBlobs', 'readwrite');
    tx.objectStore('pdfBlobs').delete(contentHash);
    await txDone(tx);
  } catch {
    // Ignora falha ao remover registro no rollback/limpeza
  }
}

async function deleteFileHandleForBook(contentHash: string): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction('fileHandles', 'readwrite');
    tx.objectStore('fileHandles').delete(contentHash);
    await txDone(tx);
  } catch {
    // Ignora falha ao limpar handle obsoleto
  }
}

async function saveTempPdfInOpfs(
  tempName: string,
  buffer: ArrayBuffer,
): Promise<boolean> {
  const dir = await getOpfsDir();
  if (!dir) return false;
  let writable: FileSystemWritableFileStream | null = null;
  try {
    const fh = await dir.getFileHandle(tempName, { create: true });
    writable = await fh.createWritable();
    await writable.write(buffer);
    await writable.close();
    writable = null;
    return true;
  } catch {
    if (writable) {
      try {
        await writable.abort();
      } catch {
        // Ignora
      }
    }
    try {
      await dir.removeEntry(tempName);
    } catch {
      // Ignora
    }
    return false;
  }
}

async function readTempPdfFromOpfs(tempName: string): Promise<ArrayBuffer | null> {
  const dir = await getOpfsDir();
  if (!dir) return null;
  try {
    const fh = await dir.getFileHandle(tempName);
    const file = await fh.getFile();
    return await file.arrayBuffer();
  } catch {
    return null;
  }
}

async function deleteTempPdfFromOpfs(tempName: string): Promise<void> {
  const dir = await getOpfsDir();
  if (!dir) return;
  try {
    await dir.removeEntry(tempName);
  } catch {
    // Ignora se já removido
  }
}

async function cleanupRollbackTempEntries(
  snapshot: PdfRollbackSnapshot,
): Promise<void> {
  if (snapshot.backupOpfsName) {
    await deleteTempPdfFromOpfs(snapshot.backupOpfsName);
  }
  if (snapshot.backupIdbKeyForOpfs) {
    await deletePdfFromIdb(snapshot.backupIdbKeyForOpfs);
  }
  if (snapshot.backupIdbKeyForIdb) {
    await deletePdfFromIdb(snapshot.backupIdbKeyForIdb);
  }
}

export async function applyBackupRestorePlan(
  plan: RestoreExecutionPlan,
): Promise<void> {
  await executeRestorePlanWithRollback(plan, {
    snapshotPdf: async (contentHash): Promise<PdfRollbackSnapshot> => {
      const snap: PdfRollbackSnapshot = {
        contentHash,
        hadOpfs: false,
        hadIdb: false,
      };

      const prevOpfsBuffer = await readPdfFromOpfs(contentHash);
      if (prevOpfsBuffer && prevOpfsBuffer.byteLength > 0) {
        snap.hadOpfs = true;
        const tempOpfsName = `${ROLLBACK_TEMP_PREFIX}${contentHash}.pdf`;
        const savedTempOpfs = await saveTempPdfInOpfs(
          tempOpfsName,
          prevOpfsBuffer,
        );
        if (savedTempOpfs) {
          snap.backupOpfsName = tempOpfsName;
        } else {
          const tempIdbKey = `${ROLLBACK_TEMP_PREFIX}opfs__${contentHash}`;
          const db = await openDb();
          const tx = db.transaction('pdfBlobs', 'readwrite');
          tx.objectStore('pdfBlobs').put({
            contentHash: tempIdbKey,
            blob: new Blob([prevOpfsBuffer], { type: 'application/pdf' }),
          });
          await txDone(tx);
          snap.backupIdbKeyForOpfs = tempIdbKey;
        }
      }

      const prevIdbBlob = await readPdfBlobRecordFromIdb(contentHash);
      if (prevIdbBlob && prevIdbBlob.size > 0) {
        snap.hadIdb = true;
        const tempIdbKey = `${ROLLBACK_TEMP_PREFIX}idb__${contentHash}`;
        const db = await openDb();
        const tx = db.transaction('pdfBlobs', 'readwrite');
        tx.objectStore('pdfBlobs').put({
          contentHash: tempIdbKey,
          blob: prevIdbBlob,
        });
        await txDone(tx);
        snap.backupIdbKeyForIdb = tempIdbKey;
      }

      return snap;
    },
    writePdf: async (contentHash, buffer) =>
      storePdfBinaryOrHandle({
        contentHash,
        buffer,
        fileHandle: null,
      }),
    rollbackPdf: async (snapshot) => {
      try {
        if (snapshot.hadOpfs) {
          const prevOpfsBuffer = snapshot.backupOpfsName
            ? await readTempPdfFromOpfs(snapshot.backupOpfsName)
            : snapshot.backupIdbKeyForOpfs
              ? await readPdfFromIdb(snapshot.backupIdbKeyForOpfs)
              : null;

          if (prevOpfsBuffer && prevOpfsBuffer.byteLength > 0) {
            const restoredInOpfs = await savePdfToOpfs(
              snapshot.contentHash,
              prevOpfsBuffer,
            );
            if (!restoredInOpfs) {
              // Se o OPFS falhar no rollback, remove a entrada possivelmente alterada
              // para não mascarar o fallback no IndexedDB (pdfBlobs).
              await deletePdfFromOpfs(snapshot.contentHash);
              const db = await openDb();
              const tx = db.transaction('pdfBlobs', 'readwrite');
              tx.objectStore('pdfBlobs').put({
                contentHash: snapshot.contentHash,
                blob: new Blob([prevOpfsBuffer], {
                  type: 'application/pdf',
                }),
              });
              await txDone(tx);
              return;
            }
          } else {
            await deletePdfFromOpfs(snapshot.contentHash);
          }
        } else {
          await deletePdfFromOpfs(snapshot.contentHash);
        }

        if (snapshot.hadIdb && snapshot.backupIdbKeyForIdb) {
          const prevIdbBlob = await readPdfBlobRecordFromIdb(
            snapshot.backupIdbKeyForIdb,
          );
          if (prevIdbBlob && prevIdbBlob.size > 0) {
            const db = await openDb();
            const tx = db.transaction('pdfBlobs', 'readwrite');
            tx.objectStore('pdfBlobs').put({
              contentHash: snapshot.contentHash,
              blob: prevIdbBlob,
            });
            await txDone(tx);
          } else {
            await deletePdfFromIdb(snapshot.contentHash);
          }
        } else {
          await deletePdfFromIdb(snapshot.contentHash);
        }
      } finally {
        await cleanupRollbackTempEntries(snapshot);
      }
    },
    cleanupSnapshot: cleanupRollbackTempEntries,
    cleanupStalePdfSources: async (contentHash, writtenMode, opts) => {
      if (writtenMode === 'opfs') {
        await deletePdfFromIdb(contentHash);
      } else if (writtenMode === 'idb') {
        await deletePdfFromOpfs(contentHash);
      }
      if (opts.removeFileHandle) {
        await deleteFileHandleForBook(contentHash);
      }
    },
    commitMetadata: async (reconciledBooks) => {
      const db = await openDb();
      const storeNames: string[] = [
        'books',
        'collections',
        'pageAnnotations',
        'links',
        'assets',
      ];
      if (plan.settingsToWrite) {
        storeNames.push('settings');
      }

      const tx = db.transaction(storeNames, 'readwrite');
      const booksStore = tx.objectStore('books');
      for (const b of reconciledBooks) {
        booksStore.put(b);
      }
      const colsStore = tx.objectStore('collections');
      for (const c of plan.collectionsToWrite) {
        colsStore.put(c);
      }
      const annStore = tx.objectStore('pageAnnotations');
      for (const a of plan.annotationsToWrite) {
        annStore.put(a);
      }
      const linksStore = tx.objectStore('links');
      for (const l of plan.linksToWrite) {
        linksStore.put(l);
      }
      const assetsStore = tx.objectStore('assets');
      for (const asset of plan.assetsToWrite) {
        assetsStore.put(asset);
      }
      if (plan.settingsToWrite) {
        tx.objectStore('settings').put({ ...plan.settingsToWrite, id: 'app' });
      }
      await txDone(tx);
    },
  });
}

export interface LocalBackupReadiness {
  booksCount: number;
  collectionsCount: number;
  annotatedPagesCount: number;
  linksCount: number;
  assetsCount: number;
  pdfsReadyCount: number;
  pdfsNeedingPermissionCount: number;
  pdfsMissingCount: number;
  pdfBytesTotal: number;
  assetBytesTotal: number;
  metadataBytesEstimate: number;
}

/**
 * Inspeciona rapidamente o armazenamento local (sem prompts interativos nem
 * leitura integral de bytes) para exibir uma prévia fiel antes do backup.
 */
export async function inspectLocalBackupReadiness(): Promise<LocalBackupReadiness> {
  const [books, collections, annotations, links, assets, settings] =
    await Promise.all([
      loadAllBooks(),
      loadCollections(),
      loadAllPageAnnotations(),
      loadAllLinks(),
      loadAllAssets(),
      loadSettings(),
    ]);

  let opfsDir: FileSystemDirectoryHandle | null = null;
  try {
    opfsDir = await getOpfsDir();
  } catch {
    opfsDir = null;
  }

  const db = await openDb();
  const idbSizeByHash = new Map<string, number>();
  try {
    const tx = db.transaction('pdfBlobs', 'readonly');
    const records = await idbReq<Array<{ contentHash: string; blob: Blob }>>(
      tx.objectStore('pdfBlobs').getAll(),
    );
    for (const r of records ?? []) {
      if (
        r?.contentHash &&
        !r.contentHash.startsWith(ROLLBACK_TEMP_PREFIX) &&
        r.blob?.size > 0
      ) {
        idbSizeByHash.set(r.contentHash, r.blob.size);
      }
    }
  } catch {
    // Ignora falha ao medir pdfBlobs
  }

  const handleByHash = new Map<string, FileSystemFileHandle>();
  try {
    const tx = db.transaction('fileHandles', 'readonly');
    const records = await idbReq<
      Array<{ contentHash: string; handle: FileSystemFileHandle }>
    >(tx.objectStore('fileHandles').getAll());
    for (const r of records ?? []) {
      if (r?.contentHash && r.handle) {
        handleByHash.set(r.contentHash, r.handle);
      }
    }
  } catch {
    // Ignora falha ao listar fileHandles
  }

  let pdfsReadyCount = 0;
  let pdfsNeedingPermissionCount = 0;
  let pdfsMissingCount = 0;
  let pdfBytesTotal = 0;

  for (const book of books) {
    let foundReadySize: number | null = null;
    let needsPermission = false;

    // 1. Verifica handle externo (somente queryPermission, sem abrir diálogo)
    const handle = handleByHash.get(book.contentHash);
    if (handle) {
      try {
        const permApi = handle as FileSystemFileHandle & {
          queryPermission?: (desc: { mode: 'read' }) => Promise<PermissionState>;
        };
        const state: PermissionState =
          typeof permApi.queryPermission === 'function'
            ? await permApi.queryPermission({ mode: 'read' })
            : 'granted';
        if (state === 'granted') {
          const file = await handle.getFile();
          if (file.size > 0) {
            foundReadySize = file.size;
          }
        } else {
          needsPermission = true;
        }
      } catch {
        // Handle inválido/removido — tenta cópias internas abaixo
      }
    }

    // 2. Verifica OPFS
    if (foundReadySize === null && opfsDir) {
      try {
        const fh = await opfsDir.getFileHandle(`${book.contentHash}.pdf`);
        const file = await fh.getFile();
        if (file.size > 0) {
          foundReadySize = file.size;
        }
      } catch {
        // Não está no OPFS
      }
    }

    // 3. Verifica IndexedDB (pdfBlobs)
    if (foundReadySize === null) {
      const idbSize = idbSizeByHash.get(book.contentHash);
      if (idbSize && idbSize > 0) {
        foundReadySize = idbSize;
      }
    }

    if (foundReadySize !== null) {
      pdfsReadyCount++;
      pdfBytesTotal += foundReadySize;
    } else if (needsPermission) {
      pdfsNeedingPermissionCount++;
    } else {
      pdfsMissingCount++;
    }
  }

  let assetBytesTotal = 0;
  for (const asset of assets) {
    assetBytesTotal += asset.blob?.size ?? 0;
  }

  const metadataBytesEstimate =
    estimateJsonBytes(settings) +
    estimateJsonBytes(collections) +
    estimateJsonBytes(books) +
    estimateJsonBytes(annotations) +
    estimateJsonBytes(links) +
    assets.length * 180;

  return {
    booksCount: books.length,
    collectionsCount: collections.length,
    annotatedPagesCount: annotations.length,
    linksCount: links.length,
    assetsCount: assets.length,
    pdfsReadyCount,
    pdfsNeedingPermissionCount,
    pdfsMissingCount,
    pdfBytesTotal,
    assetBytesTotal,
    metadataBytesEstimate,
  };
}
