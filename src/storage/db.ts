import type {
  AppSettings,
  AssetRecord,
  BookRecord,
  CollectionRecord,
  LinkRecord,
  PageAnnotationRecord,
  PdfStorageMode,
  WorkspaceSessionState,
} from '../types/ktava';
import {
  createDefaultAppSettings,
  createDefaultPenAndMarginSettings,
} from '../core/homeSections';

const DB_NAME = 'ktava-db';
const DB_VERSION = 2;
const OPFS_DIR_NAME = 'ktava-pdfs';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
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
      if (db.objectStoreNames.contains('searchIndex')) {
        db.deleteObjectStore('searchIndex');
      }
      const searchStore = db.createObjectStore('searchIndex', {
        keyPath: ['contentHash', 'pageNumber'],
      });
      searchStore.createIndex('byBook', 'contentHash', { unique: false });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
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
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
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

  // Garante que novos itens padrão da barra (ex: 'annotate') sejam preservados ao atualizar
  const savedToolbar =
    Array.isArray(saved.toolbarItems) && saved.toolbarItems.length > 0
      ? saved.toolbarItems
      : defaults.toolbarItems;
  const toolbarWithAnnotate = savedToolbar.includes('annotate')
    ? savedToolbar
    : [
        ...savedToolbar.filter((i) => i !== 'fullscreen'),
        'annotate' as const,
        ...(savedToolbar.includes('fullscreen') ? ['fullscreen' as const] : []),
      ];

  return {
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
        saved.penAndMargin?.defaultLeftMarginRatio === 0.36
          ? penDefaults.defaultLeftMarginRatio
          : (saved.penAndMargin?.defaultLeftMarginRatio ??
            penDefaults.defaultLeftMarginRatio),
      defaultRightMarginRatio:
        saved.penAndMargin?.defaultRightMarginRatio === 0.36
          ? penDefaults.defaultRightMarginRatio
          : (saved.penAndMargin?.defaultRightMarginRatio ??
            penDefaults.defaultRightMarginRatio),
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
    toolbarItems: toolbarWithAnnotate,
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

export async function saveBook(book: BookRecord): Promise<void> {
  const db = await openDb();
  const tx = db.transaction('books', 'readwrite');
  tx.objectStore('books').put(book);
  await txDone(tx);
}

export async function removeBookFromLibrary(contentHash: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(
    ['books', 'fileHandles', 'pdfBlobs', 'pageAnnotations'],
    'readwrite',
  );
  tx.objectStore('books').delete(contentHash);
  tx.objectStore('fileHandles').delete(contentHash);
  tx.objectStore('pdfBlobs').delete(contentHash);
  // Remove anotações associadas ao livro removido apenas se desejar limpeza,
  // ou mantém caso reimporte pelo mesmo hash? Por segurança, mantém anotações e links se reimportado pelo mesmo hash!
  await txDone(tx);
  await deletePdfFromOpfs(contentHash);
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

export async function savePageAnnotation(
  record: PageAnnotationRecord,
): Promise<void> {
  const db = await openDb();
  const tx = db.transaction('pageAnnotations', 'readwrite');
  if (
    record.strokes.length === 0 &&
    record.blocks.length === 0 &&
    record.pdfAnchors.length === 0
  ) {
    tx.objectStore('pageAnnotations').delete([
      record.contentHash,
      record.pageNumber,
    ]);
  } else {
    tx.objectStore('pageAnnotations').put({
      ...record,
      updatedAt: Date.now(),
    });
  }
  await txDone(tx);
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
  try {
    const fileHandle = await dir.getFileHandle(`${contentHash}.pdf`, {
      create: true,
    });
    const writable = await fileHandle.createWritable();
    await writable.write(buffer);
    await writable.close();
    return true;
  } catch {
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

async function deletePdfFromOpfs(contentHash: string): Promise<void> {
  const dir = await getOpfsDir();
  if (!dir) return;
  try {
    await dir.removeEntry(`${contentHash}.pdf`);
  } catch {
    // Arquivo pode não existir no OPFS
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
    return 'opfs';
  }

  const db = await openDb();
  const tx = db.transaction('pdfBlobs', 'readwrite');
  tx.objectStore('pdfBlobs').put({
    contentHash,
    blob: new Blob([buffer], { type: 'application/pdf' }),
  });
  await txDone(tx);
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

export interface PdfLoadResult {
  buffer: ArrayBuffer | null;
  needsPermission?: boolean;
  handle?: FileSystemFileHandle;
  error?: string;
}

export async function loadPdfBuffer(book: BookRecord): Promise<PdfLoadResult> {
  if (book.storageMode === 'fs-handle') {
    const db = await openDb();
    const tx = db.transaction('fileHandles', 'readonly');
    const record = await idbReq<
      { contentHash: string; handle: FileSystemFileHandle } | undefined
    >(tx.objectStore('fileHandles').get(book.contentHash));

    if (record?.handle) {
      try {
        const permApi = record.handle as FileSystemFileHandle & {
          queryPermission?: (desc: { mode: 'read' }) => Promise<PermissionState>;
          requestPermission?: (desc: { mode: 'read' }) => Promise<PermissionState>;
        };
        let state: PermissionState = 'granted';
        if (typeof permApi.queryPermission === 'function') {
          state = await permApi.queryPermission({ mode: 'read' });
        }
        if (state !== 'granted' && typeof permApi.requestPermission === 'function') {
          try {
            state = await permApi.requestPermission({ mode: 'read' });
          } catch {
            return {
              buffer: null,
              needsPermission: true,
              handle: record.handle,
            };
          }
        }
        if (state !== 'granted') {
          return {
            buffer: null,
            needsPermission: true,
            handle: record.handle,
          };
        }
        const file = await record.handle.getFile();
        return { buffer: await file.arrayBuffer() };
      } catch {
        // Continua para tentar OPFS/IDB caso o arquivo original tenha sido movido
      }
    }
  }

  const opfsBuffer = await readPdfFromOpfs(book.contentHash);
  if (opfsBuffer) {
    return { buffer: opfsBuffer };
  }

  const db = await openDb();
  const tx = db.transaction('pdfBlobs', 'readonly');
  const blobRecord = await idbReq<
    { contentHash: string; blob: Blob } | undefined
  >(tx.objectStore('pdfBlobs').get(book.contentHash));
  if (blobRecord?.blob) {
    return { buffer: await blobRecord.blob.arrayBuffer() };
  }

  return {
    buffer: null,
    error:
      'Não foi possível localizar o arquivo PDF. Se ele foi movido no disco, reimporte o mesmo arquivo para reconectar.',
  };
}
