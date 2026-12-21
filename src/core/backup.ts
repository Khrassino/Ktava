import JSZip from 'jszip';
import type {
  AppSettings,
  AssetRecord,
  BookRecord,
  CollectionRecord,
  LinkRecord,
  PageAnnotationRecord,
} from '../types/ktava';

export const BACKUP_FORMAT_VERSION = 'ktava-backup-v1';

export interface BackupManifest {
  format: typeof BACKUP_FORMAT_VERSION;
  createdAt: number;
  includesPdfs: boolean;
  counts: {
    books: number;
    collections: number;
    pageAnnotations: number;
    links: number;
    assets: number;
    pdfs: number;
  };
}

export interface SerializedAssetMeta {
  id: string;
  mimeType: string;
  width: number;
  height: number;
  createdAt: number;
  entryPath: string;
}

export interface BackupArchivePayload {
  manifest: BackupManifest;
  settings: AppSettings | null;
  collections: CollectionRecord[];
  books: BookRecord[];
  pageAnnotations: PageAnnotationRecord[];
  links: LinkRecord[];
  assets: Array<AssetRecord>;
  pdfBuffersByHash: Record<string, ArrayBuffer>;
}

export interface BookRestoreConflictInfo {
  contentHash: string;
  backupBook: BookRecord;
  existingBook: BookRecord;
  backupAnnotatedPages: number;
  existingAnnotatedPages: number;
  backupLinksCount: number;
  existingLinksCount: number;
  hasPdfInBackup: boolean;
}

export interface BackupInspectionReport {
  manifest: BackupManifest;
  booksNew: BookRecord[];
  booksConflict: BookRestoreConflictInfo[];
  collectionsNew: CollectionRecord[];
  collectionsConflict: CollectionRecord[];
  newAnnotationPagesCount: number;
  conflictAnnotationPagesCount: number;
  newLinksCount: number;
  conflictLinksCount: number;
  newAssetsCount: number;
  conflictAssetsCount: number;
  hasSettingsInBackup: boolean;
  pdfsIncludedCount: number;
  hasAnyConflict: boolean;
}

export type RestoreConflictStrategy = 'keep-existing' | 'replace-existing';

export interface RestoreExecutionPlan {
  booksToWrite: BookRecord[];
  collectionsToWrite: CollectionRecord[];
  annotationsToWrite: PageAnnotationRecord[];
  linksToWrite: LinkRecord[];
  assetsToWrite: AssetRecord[];
  pdfsToWrite: Array<{ contentHash: string; buffer: ArrayBuffer }>;
  settingsToWrite: AppSettings | null;
  summary: {
    addedBooks: number;
    updatedBooks: number;
    addedAnnotations: number;
    updatedAnnotations: number;
    addedLinks: number;
    updatedLinks: number;
    addedAssets: number;
    restoredPdfs: number;
  };
}

export async function buildBackupZipBlob(params: {
  settings: AppSettings;
  collections: CollectionRecord[];
  books: BookRecord[];
  pageAnnotations: PageAnnotationRecord[];
  links: LinkRecord[];
  assets: AssetRecord[];
  includePdfs: boolean;
  readPdfBuffer?: (book: BookRecord) => Promise<ArrayBuffer | null>;
  onProgress?: (label: string, current: number, total: number) => void;
}): Promise<{ blob: Blob; manifest: BackupManifest }> {
  const {
    settings,
    collections,
    books,
    pageAnnotations,
    links,
    assets,
    includePdfs,
    readPdfBuffer,
    onProgress,
  } = params;

  const zip = new JSZip();
  const totalSteps =
    3 + assets.length + (includePdfs ? books.length : 0);
  let step = 0;

  onProgress?.('Empacotando metadados...', ++step, totalSteps);

  const assetMetas: SerializedAssetMeta[] = [];
  for (const asset of assets) {
    const ext = asset.mimeType.includes('jpeg')
      ? 'jpg'
      : asset.mimeType.includes('webp')
        ? 'webp'
        : 'png';
    const entryPath = `assets/${asset.id}.${ext}`;
    assetMetas.push({
      id: asset.id,
      mimeType: asset.mimeType,
      width: asset.width,
      height: asset.height,
      createdAt: asset.createdAt,
      entryPath,
    });
    const bytes = await asset.blob.arrayBuffer();
    zip.file(entryPath, bytes);
    onProgress?.('Empacotando imagens e recortes...', ++step, totalSteps);
  }

  let pdfCount = 0;
  if (includePdfs && readPdfBuffer) {
    for (const book of books) {
      onProgress?.(`Empacotando PDF: ${book.title}`, ++step, totalSteps);
      try {
        const buf = await readPdfBuffer(book);
        if (buf && buf.byteLength > 0) {
          zip.file(`pdfs/${book.contentHash}.pdf`, buf);
          pdfCount++;
        }
      } catch {
        // Ignora arquivo sem permissão no disco mantendo os metadados e anotações
      }
    }
  }

  onProgress?.('Gravando anotações e ligações...', ++step, totalSteps);

  const manifest: BackupManifest = {
    format: BACKUP_FORMAT_VERSION,
    createdAt: Date.now(),
    includesPdfs: includePdfs && pdfCount > 0,
    counts: {
      books: books.length,
      collections: collections.length,
      pageAnnotations: pageAnnotations.length,
      links: links.length,
      assets: assetMetas.length,
      pdfs: pdfCount,
    },
  };

  zip.file('manifest.json', JSON.stringify(manifest, null, 2));
  zip.file('data/settings.json', JSON.stringify(settings, null, 2));
  zip.file('data/collections.json', JSON.stringify(collections, null, 2));
  zip.file('data/books.json', JSON.stringify(books, null, 2));
  zip.file('data/pageAnnotations.json', JSON.stringify(pageAnnotations, null, 2));
  zip.file('data/links.json', JSON.stringify(links, null, 2));
  zip.file('data/assets.json', JSON.stringify(assetMetas, null, 2));

  onProgress?.('Compactando arquivo zip...', ++step, totalSteps);
  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  return { blob, manifest };
}

export async function parseBackupZipArchive(
  bytes: ArrayBuffer | Uint8Array,
): Promise<BackupArchivePayload> {
  const zip = await JSZip.loadAsync(bytes);
  const manifestFile = zip.file('manifest.json');
  if (!manifestFile) {
    throw new Error('Arquivo inválido: manifesto do backup (manifest.json) ausente.');
  }
  const manifest = JSON.parse(await manifestFile.async('string')) as BackupManifest;
  if (!manifest || manifest.format !== BACKUP_FORMAT_VERSION) {
    throw new Error('Versão de backup não reconhecida pelo Ktava.');
  }

  const readJson = async <T>(path: string, fallback: T): Promise<T> => {
    const f = zip.file(path);
    if (!f) return fallback;
    return JSON.parse(await f.async('string')) as T;
  };

  const settings = await readJson<AppSettings | null>('data/settings.json', null);
  const collections = await readJson<CollectionRecord[]>('data/collections.json', []);
  const books = await readJson<BookRecord[]>('data/books.json', []);
  const pageAnnotations = await readJson<PageAnnotationRecord[]>(
    'data/pageAnnotations.json',
    [],
  );
  const links = await readJson<LinkRecord[]>('data/links.json', []);
  const assetMetas = await readJson<SerializedAssetMeta[]>('data/assets.json', []);

  const assets: AssetRecord[] = [];
  for (const meta of assetMetas) {
    const entry = zip.file(meta.entryPath);
    if (!entry) continue;
    const raw = await entry.async('uint8array');
    const copy = new Uint8Array(raw.byteLength);
    copy.set(raw);
    assets.push({
      id: meta.id,
      mimeType: meta.mimeType,
      width: meta.width,
      height: meta.height,
      createdAt: meta.createdAt,
      blob: new Blob([copy.buffer], { type: meta.mimeType }),
    });
  }

  const pdfBuffersByHash: Record<string, ArrayBuffer> = {};
  for (const book of books) {
    const entry = zip.file(`pdfs/${book.contentHash}.pdf`);
    if (!entry) continue;
    const raw = await entry.async('uint8array');
    const copy = new Uint8Array(raw.byteLength);
    copy.set(raw);
    pdfBuffersByHash[book.contentHash] = copy.buffer;
  }

  return {
    manifest,
    settings,
    collections,
    books,
    pageAnnotations,
    links,
    assets,
    pdfBuffersByHash,
  };
}

export function inspectBackupAgainstExisting(params: {
  backup: BackupArchivePayload;
  existingBooks: BookRecord[];
  existingCollections: CollectionRecord[];
  existingAnnotations: PageAnnotationRecord[];
  existingLinks: LinkRecord[];
  existingAssetIds: Set<string>;
}): BackupInspectionReport {
  const {
    backup,
    existingBooks,
    existingCollections,
    existingAnnotations,
    existingLinks,
    existingAssetIds,
  } = params;

  const existingBookByHash = new Map(existingBooks.map((b) => [b.contentHash, b]));
  const existingColById = new Map(existingCollections.map((c) => [c.id, c]));
  const existingAnnKeys = new Set(
    existingAnnotations.map((a) => `${a.contentHash}::${a.pageNumber}`),
  );
  const existingLinkIds = new Set(existingLinks.map((l) => l.id));

  const annCountPerBook = (list: PageAnnotationRecord[]) => {
    const map = new Map<string, number>();
    for (const a of list) {
      map.set(a.contentHash, (map.get(a.contentHash) ?? 0) + 1);
    }
    return map;
  };
  const linkCountPerBook = (list: LinkRecord[]) => {
    const map = new Map<string, number>();
    for (const l of list) {
      map.set(l.from.bookHash, (map.get(l.from.bookHash) ?? 0) + 1);
      if (l.to.bookHash !== l.from.bookHash) {
        map.set(l.to.bookHash, (map.get(l.to.bookHash) ?? 0) + 1);
      }
    }
    return map;
  };

  const backupAnnCounts = annCountPerBook(backup.pageAnnotations);
  const existingAnnCounts = annCountPerBook(existingAnnotations);
  const backupLinkCounts = linkCountPerBook(backup.links);
  const existingLinkCounts = linkCountPerBook(existingLinks);

  const booksNew: BookRecord[] = [];
  const booksConflict: BookRestoreConflictInfo[] = [];

  for (const b of backup.books) {
    const existing = existingBookByHash.get(b.contentHash);
    if (!existing) {
      booksNew.push(b);
    } else {
      booksConflict.push({
        contentHash: b.contentHash,
        backupBook: b,
        existingBook: existing,
        backupAnnotatedPages: backupAnnCounts.get(b.contentHash) ?? 0,
        existingAnnotatedPages: existingAnnCounts.get(b.contentHash) ?? 0,
        backupLinksCount: backupLinkCounts.get(b.contentHash) ?? 0,
        existingLinksCount: existingLinkCounts.get(b.contentHash) ?? 0,
        hasPdfInBackup: Boolean(backup.pdfBuffersByHash[b.contentHash]),
      });
    }
  }

  const collectionsNew: CollectionRecord[] = [];
  const collectionsConflict: CollectionRecord[] = [];
  for (const col of backup.collections) {
    if (existingColById.has(col.id)) {
      collectionsConflict.push(col);
    } else {
      collectionsNew.push(col);
    }
  }

  let newAnnotationPagesCount = 0;
  let conflictAnnotationPagesCount = 0;
  for (const ann of backup.pageAnnotations) {
    if (existingAnnKeys.has(`${ann.contentHash}::${ann.pageNumber}`)) {
      conflictAnnotationPagesCount++;
    } else {
      newAnnotationPagesCount++;
    }
  }

  let newLinksCount = 0;
  let conflictLinksCount = 0;
  for (const link of backup.links) {
    if (existingLinkIds.has(link.id)) {
      conflictLinksCount++;
    } else {
      newLinksCount++;
    }
  }

  let newAssetsCount = 0;
  let conflictAssetsCount = 0;
  for (const asset of backup.assets) {
    if (existingAssetIds.has(asset.id)) {
      conflictAssetsCount++;
    } else {
      newAssetsCount++;
    }
  }

  const pdfsIncludedCount = Object.keys(backup.pdfBuffersByHash).length;
  const hasAnyConflict =
    booksConflict.length > 0 ||
    collectionsConflict.length > 0 ||
    conflictAnnotationPagesCount > 0 ||
    conflictLinksCount > 0 ||
    conflictAssetsCount > 0;

  return {
    manifest: backup.manifest,
    booksNew,
    booksConflict,
    collectionsNew,
    collectionsConflict,
    newAnnotationPagesCount,
    conflictAnnotationPagesCount,
    newLinksCount,
    conflictLinksCount,
    newAssetsCount,
    conflictAssetsCount,
    hasSettingsInBackup: Boolean(backup.settings),
    pdfsIncludedCount,
    hasAnyConflict,
  };
}

export function buildRestoreExecutionPlan(params: {
  backup: BackupArchivePayload;
  existingBooks: BookRecord[];
  existingCollections: CollectionRecord[];
  existingAnnotations: PageAnnotationRecord[];
  existingLinks: LinkRecord[];
  existingAssetIds: Set<string>;
  existingPdfHashes: Set<string>;
  strategy: RestoreConflictStrategy;
  perBookStrategy?: Record<string, RestoreConflictStrategy>;
  restoreSettings: boolean;
}): RestoreExecutionPlan {
  const {
    backup,
    existingBooks,
    existingCollections,
    existingAnnotations,
    existingLinks,
    existingAssetIds,
    existingPdfHashes,
    strategy,
    perBookStrategy,
    restoreSettings,
  } = params;

  const existingBookMap = new Map(existingBooks.map((b) => [b.contentHash, b]));
  const existingColIds = new Set(existingCollections.map((c) => c.id));
  const existingAnnKeys = new Set(
    existingAnnotations.map((a) => `${a.contentHash}::${a.pageNumber}`),
  );
  const existingLinkIds = new Set(existingLinks.map((l) => l.id));

  const strategyForBook = (hash: string): RestoreConflictStrategy =>
    perBookStrategy?.[hash] ?? strategy;

  const booksToWrite: BookRecord[] = [];
  let addedBooks = 0;
  let updatedBooks = 0;

  for (const b of backup.books) {
    const existing = existingBookMap.get(b.contentHash);
    const hasBackupPdf = Boolean(backup.pdfBuffersByHash[b.contentHash]);
    if (!existing) {
      booksToWrite.push({
        ...b,
        storageMode: hasBackupPdf ? 'opfs' : b.storageMode,
      });
      addedBooks++;
    } else if (strategyForBook(b.contentHash) === 'replace-existing') {
      booksToWrite.push({
        ...b,
        storageMode:
          hasBackupPdf && !existingPdfHashes.has(b.contentHash)
            ? 'opfs'
            : existing.storageMode,
      });
      updatedBooks++;
    }
  }

  const collectionsToWrite: CollectionRecord[] = [];
  for (const col of backup.collections) {
    if (!existingColIds.has(col.id) || strategy === 'replace-existing') {
      collectionsToWrite.push(col);
    }
  }

  const annotationsToWrite: PageAnnotationRecord[] = [];
  let addedAnnotations = 0;
  let updatedAnnotations = 0;
  for (const ann of backup.pageAnnotations) {
    const key = `${ann.contentHash}::${ann.pageNumber}`;
    if (!existingAnnKeys.has(key)) {
      annotationsToWrite.push(ann);
      addedAnnotations++;
    } else if (strategyForBook(ann.contentHash) === 'replace-existing') {
      annotationsToWrite.push(ann);
      updatedAnnotations++;
    }
  }

  const linksToWrite: LinkRecord[] = [];
  let addedLinks = 0;
  let updatedLinks = 0;
  for (const link of backup.links) {
    if (!existingLinkIds.has(link.id)) {
      linksToWrite.push(link);
      addedLinks++;
    } else if (
      strategyForBook(link.from.bookHash) === 'replace-existing' ||
      strategyForBook(link.to.bookHash) === 'replace-existing'
    ) {
      linksToWrite.push(link);
      updatedLinks++;
    }
  }

  const assetsToWrite: AssetRecord[] = [];
  let addedAssets = 0;
  for (const asset of backup.assets) {
    if (!existingAssetIds.has(asset.id)) {
      assetsToWrite.push(asset);
      addedAssets++;
    } else if (strategy === 'replace-existing') {
      assetsToWrite.push(asset);
    }
  }

  const pdfsToWrite: Array<{ contentHash: string; buffer: ArrayBuffer }> = [];
  for (const [hash, buffer] of Object.entries(backup.pdfBuffersByHash)) {
    if (!existingPdfHashes.has(hash) || strategyForBook(hash) === 'replace-existing') {
      pdfsToWrite.push({ contentHash: hash, buffer });
    }
  }

  return {
    booksToWrite,
    collectionsToWrite,
    annotationsToWrite,
    linksToWrite,
    assetsToWrite,
    pdfsToWrite,
    settingsToWrite: restoreSettings ? backup.settings : null,
    summary: {
      addedBooks,
      updatedBooks,
      addedAnnotations,
      updatedAnnotations,
      addedLinks,
      updatedLinks,
      addedAssets,
      restoredPdfs: pdfsToWrite.length,
    },
  };
}

export const BACKUP_REMINDER_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;
export const BACKUP_REMINDER_SNOOZE_MS = 3 * 24 * 60 * 60 * 1000;

export interface BackupReminderDecision {
  shouldRemind: boolean;
  daysSinceBackup: number | null;
  reason: string;
}

export function evaluateBackupReminder(params: {
  booksCount: number;
  annotatedPagesCount: number;
  linksCount: number;
  lastBackupAt?: number | null;
  dismissedAt?: number | null;
  now?: number;
}): BackupReminderDecision {
  const {
    booksCount,
    annotatedPagesCount,
    linksCount,
    lastBackupAt = null,
    dismissedAt = null,
    now = Date.now(),
  } = params;

  const hasMeaningfulData =
    booksCount > 0 &&
    (annotatedPagesCount > 0 || linksCount > 0 || booksCount >= 2);
  if (!hasMeaningfulData) {
    return {
      shouldRemind: false,
      daysSinceBackup: null,
      reason: 'Biblioteca ainda sem volume relevante para lembrete.',
    };
  }

  if (dismissedAt && now - dismissedAt < BACKUP_REMINDER_SNOOZE_MS) {
    return {
      shouldRemind: false,
      daysSinceBackup: lastBackupAt
        ? Math.floor((now - lastBackupAt) / (24 * 60 * 60 * 1000))
        : null,
      reason: 'Lembrete adiado recentemente pelo usuário.',
    };
  }

  if (!lastBackupAt) {
    return {
      shouldRemind: true,
      daysSinceBackup: null,
      reason: 'Você ainda não exportou uma cópia de segurança dos seus estudos.',
    };
  }

  const elapsed = now - lastBackupAt;
  const days = Math.floor(elapsed / (24 * 60 * 60 * 1000));
  if (elapsed >= BACKUP_REMINDER_INTERVAL_MS) {
    return {
      shouldRemind: true,
      daysSinceBackup: days,
      reason: `Último backup há ${days} ${days === 1 ? 'dia' : 'dias'}.`,
    };
  }

  return {
    shouldRemind: false,
    daysSinceBackup: days,
    reason: 'Backup recente registrado.',
  };
}
