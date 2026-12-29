import JSZip from 'jszip';
import {
  PDF_INTEGRITY_MISMATCH_MESSAGE,
  verifyPdfContentHash,
} from './hash';
import {
  createDefaultAppSettings,
  createDefaultPenAndMarginSettings,
} from './homeSections';
import {
  normalizeToolbarItems,
  sanitizeAppSettingsCore,
} from './themes';
import {
  PDF_CRYPTO_UNAVAILABLE_MESSAGE,
  PDF_MISSING_MESSAGE,
  PDF_PERMISSION_REQUIRED_MESSAGE,
} from './pdfIntegrity';
import type {
  AppSettings,
  AssetRecord,
  BookRecord,
  CollectionRecord,
  LinkRecord,
  PageAnnotationRecord,
  PdfStorageMode,
} from '../types/ktava';

export const BACKUP_FORMAT_VERSION = 'ktava-backup-v1';

export type BackupSkippedPdfReason =
  | 'integrity-mismatch'
  | 'permission-required'
  | 'missing'
  | 'crypto-unavailable'
  | 'error';

export interface BackupSkippedPdfEntry {
  contentHash: string;
  title: string;
  fileName: string;
  reason: BackupSkippedPdfReason;
  message: string;
}

export interface BackupPdfLookupResult {
  buffer: ArrayBuffer | null;
  reason?: 'ok' | BackupSkippedPdfReason;
  error?: string;
  usedFallbackSource?: boolean;
}

export const LARGE_BACKUP_WARNING_BYTES = 250 * 1024 * 1024;

export interface BackupSkippedAssetEntry {
  id: string;
  mimeType: string;
  message: string;
}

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
  skippedPdfs?: BackupSkippedPdfEntry[];
  skippedAssets?: BackupSkippedAssetEntry[];
  integrityChecksums?: Record<string, string>;
}

export interface SerializedAssetMeta {
  id: string;
  mimeType: string;
  width: number;
  height: number;
  createdAt: number;
  entryPath: string;
}

export interface BackupMissingPdfEntry {
  contentHash: string;
  title: string;
  fileName: string;
}

export interface BackupMissingAssetEntry {
  id: string;
  entryPath: string;
}

export interface BackupArchiveValidation {
  warnings: string[];
  invalidPdfs: BackupSkippedPdfEntry[];
  missingPdfs: BackupMissingPdfEntry[];
  missingAssets: BackupMissingAssetEntry[];
  corruptAssets: BackupMissingAssetEntry[];
  skippedInManifest: BackupSkippedPdfEntry[];
  skippedAssetsInManifest: BackupSkippedAssetEntry[];
  hasIssues: boolean;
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
  validation: BackupArchiveValidation;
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
  hasInvalidPdfInBackup: boolean;
}

export interface BackupInspectionReport {
  manifest: BackupManifest;
  booksNew: BookRecord[];
  booksConflict: BookRestoreConflictInfo[];
  newBooksWithPdfCount: number;
  newBooksWithoutPdfCount: number;
  missingLocalPdfsRecoverableCount: number;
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
  validation: BackupArchiveValidation;
}

export interface BackupExportPreviewInput {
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
  includePdfs: boolean;
}

export interface BackupExportPreview extends BackupExportPreviewInput {
  estimatedZipBytes: number;
  isLargeBackup: boolean;
}

export function computeBackupExportPreview(
  input: BackupExportPreviewInput,
): BackupExportPreview {
  const estimatedZipBytes =
    Math.max(0, input.metadataBytesEstimate) +
    Math.max(0, input.assetBytesTotal) +
    (input.includePdfs ? Math.max(0, input.pdfBytesTotal) : 0);
  return {
    ...input,
    estimatedZipBytes,
    isLargeBackup: estimatedZipBytes >= LARGE_BACKUP_WARNING_BYTES,
  };
}

export type RestoreConflictStrategy = 'keep-existing' | 'replace-existing';

export interface RestoreExecutionPlan {
  booksToWrite: BookRecord[];
  collectionsToWrite: CollectionRecord[];
  annotationsToWrite: PageAnnotationRecord[];
  linksToWrite: LinkRecord[];
  assetsToWrite: AssetRecord[];
  pdfsToWrite: Array<{ contentHash: string; buffer: ArrayBuffer }>;
  replacedPdfHashes?: string[];
  settingsToWrite: AppSettings | null;
  summary: {
    addedBooks: number;
    updatedBooks: number;
    updatedCollections: number;
    addedAnnotations: number;
    updatedAnnotations: number;
    addedLinks: number;
    updatedLinks: number;
    skippedConflictLinks: number;
    addedAssets: number;
    updatedAssets: number;
    restoredPdfs: number;
  };
}

function defaultBackupSkipMessage(reason: BackupSkippedPdfReason): string {
  switch (reason) {
    case 'integrity-mismatch':
      return PDF_INTEGRITY_MISMATCH_MESSAGE;
    case 'permission-required':
      return PDF_PERMISSION_REQUIRED_MESSAGE;
    case 'crypto-unavailable':
      return PDF_CRYPTO_UNAVAILABLE_MESSAGE;
    case 'missing':
      return PDF_MISSING_MESSAGE;
    default:
      return 'Não foi possível ler o arquivo PDF para inclusão no backup.';
  }
}

async function computeSha256HexOrNull(
  input: ArrayBuffer | Uint8Array,
): Promise<string | null> {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    return null;
  }
  const view =
    input instanceof Uint8Array
      ? input
      : new Uint8Array(input);
  const copy = new Uint8Array(view.byteLength);
  copy.set(view);
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException('Exportação de backup cancelada pelo usuário.', 'AbortError');
  }
}

export async function buildBackupZipBlob(params: {
  settings: AppSettings;
  collections: CollectionRecord[];
  books: BookRecord[];
  pageAnnotations: PageAnnotationRecord[];
  links: LinkRecord[];
  assets: AssetRecord[];
  includePdfs: boolean;
  signal?: AbortSignal;
  onChunk?: (chunk: Uint8Array) => Promise<void> | void;
  readPdfBuffer?: (book: BookRecord) => Promise<ArrayBuffer | null>;
  readPdfWithStatus?: (book: BookRecord) => Promise<BackupPdfLookupResult>;
  onProgress?: (label: string, current: number, total: number) => void;
}): Promise<{
  blob: Blob;
  manifest: BackupManifest;
  skippedPdfs: BackupSkippedPdfEntry[];
  skippedAssets: BackupSkippedAssetEntry[];
  usedFallbackCount: number;
}> {
  const {
    settings,
    collections,
    books,
    pageAnnotations,
    links,
    assets,
    includePdfs,
    signal,
    onChunk,
    readPdfBuffer,
    readPdfWithStatus,
    onProgress,
  } = params;

  throwIfAborted(signal);

  const zip = new JSZip();
  const totalSteps =
    3 + assets.length + (includePdfs ? books.length : 0);
  let step = 0;

  onProgress?.('Empacotando metadados...', ++step, totalSteps);

  const integrityChecksums: Record<string, string> = {};
  const assetMetas: SerializedAssetMeta[] = [];
  const skippedAssets: BackupSkippedAssetEntry[] = [];

  for (const asset of assets) {
    throwIfAborted(signal);
    const ext = asset.mimeType.includes('jpeg')
      ? 'jpg'
      : asset.mimeType.includes('webp')
        ? 'webp'
        : 'png';
    const entryPath = `assets/${asset.id}.${ext}`;
    try {
      const bytes = await asset.blob.arrayBuffer();
      if (bytes.byteLength === 0) {
        skippedAssets.push({
          id: asset.id,
          mimeType: asset.mimeType,
          message: 'Arquivo de imagem/recorte vazio (0 bytes).',
        });
        onProgress?.('Empacotando imagens e recortes...', ++step, totalSteps);
        continue;
      }
      assetMetas.push({
        id: asset.id,
        mimeType: asset.mimeType,
        width: asset.width,
        height: asset.height,
        createdAt: asset.createdAt,
        entryPath,
      });
      // Imagens já são comprimidas: STORE reduz CPU e pico de RAM
      zip.file(entryPath, bytes, { compression: 'STORE' });
      const checksum = await computeSha256HexOrNull(bytes);
      if (checksum) {
        integrityChecksums[entryPath] = checksum;
      }
    } catch (err) {
      skippedAssets.push({
        id: asset.id,
        mimeType: asset.mimeType,
        message:
          err instanceof Error
            ? err.message
            : 'Falha ao ler os bytes da imagem/recorte.',
      });
    }
    onProgress?.('Empacotando imagens e recortes...', ++step, totalSteps);
  }

  let pdfCount = 0;
  let usedFallbackCount = 0;
  const skippedPdfs: BackupSkippedPdfEntry[] = [];

  if (includePdfs && (readPdfWithStatus || readPdfBuffer)) {
    for (const book of books) {
      throwIfAborted(signal);
      onProgress?.(`Empacotando PDF: ${book.title}`, ++step, totalSteps);
      try {
        const lookup: BackupPdfLookupResult = readPdfWithStatus
          ? await readPdfWithStatus(book)
          : {
              buffer: await readPdfBuffer!(book),
            };

        throwIfAborted(signal);

        if (!lookup.buffer || lookup.buffer.byteLength === 0) {
          const reason: BackupSkippedPdfReason =
            lookup.reason && lookup.reason !== 'ok' ? lookup.reason : 'missing';
          skippedPdfs.push({
            contentHash: book.contentHash,
            title: book.title,
            fileName: book.fileName,
            reason,
            message: lookup.error ?? defaultBackupSkipMessage(reason),
          });
          continue;
        }

        // Defesa em profundidade: mesmo se o caller fornecer um leitor simples,
        // nenhum PDF é incluído no backup sem corresponder ao contentHash.
        const verification = await verifyPdfContentHash(
          lookup.buffer,
          book.contentHash,
        );
        if (!verification.ok) {
          const reason: BackupSkippedPdfReason =
            verification.status === 'crypto-unavailable'
              ? 'crypto-unavailable'
              : 'integrity-mismatch';
          skippedPdfs.push({
            contentHash: book.contentHash,
            title: book.title,
            fileName: book.fileName,
            reason,
            message: defaultBackupSkipMessage(reason),
          });
          continue;
        }

        // PDFs já possuem compressão interna: STORE acelera bastante e reduz uso de RAM
        zip.file(`pdfs/${book.contentHash}.pdf`, lookup.buffer, {
          compression: 'STORE',
        });
        pdfCount++;
        if (lookup.usedFallbackSource) {
          usedFallbackCount++;
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          throw err;
        }
        skippedPdfs.push({
          contentHash: book.contentHash,
          title: book.title,
          fileName: book.fileName,
          reason: 'error',
          message:
            err instanceof Error
              ? err.message
              : defaultBackupSkipMessage('error'),
        });
      }
    }
  }

  throwIfAborted(signal);
  onProgress?.('Gravando anotações e ligações...', ++step, totalSteps);

  const jsonEntries: Array<[string, string]> = [
    ['data/settings.json', JSON.stringify(settings, null, 2)],
    ['data/collections.json', JSON.stringify(collections, null, 2)],
    ['data/books.json', JSON.stringify(books, null, 2)],
    ['data/pageAnnotations.json', JSON.stringify(pageAnnotations, null, 2)],
    ['data/links.json', JSON.stringify(links, null, 2)],
    ['data/assets.json', JSON.stringify(assetMetas, null, 2)],
  ];

  const encoder = new TextEncoder();
  for (const [path, jsonText] of jsonEntries) {
    zip.file(path, jsonText, {
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
    });
    const checksum = await computeSha256HexOrNull(encoder.encode(jsonText));
    if (checksum) {
      integrityChecksums[path] = checksum;
    }
  }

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
    ...(skippedPdfs.length > 0 ? { skippedPdfs } : {}),
    ...(skippedAssets.length > 0 ? { skippedAssets } : {}),
    ...(Object.keys(integrityChecksums).length > 0
      ? { integrityChecksums }
      : {}),
  };

  zip.file('manifest.json', JSON.stringify(manifest, null, 2), {
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  throwIfAborted(signal);
  onProgress?.('Compactando arquivo zip...', ++step, totalSteps);

  const chunks: BlobPart[] = [];
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const helper = zip.generateInternalStream({
      type: 'uint8array',
      streamFiles: true,
    });

    const cleanup = () => {
      signal?.removeEventListener('abort', handleAbort);
    };

    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      try {
        helper.pause();
      } catch {
        // Ignora erro ao pausar stream já encerrado
      }
      cleanup();
      reject(err);
    };

    const handleAbort = () => {
      fail(
        new DOMException(
          'Exportação de backup cancelada pelo usuário.',
          'AbortError',
        ),
      );
    };

    if (signal?.aborted) {
      handleAbort();
      return;
    }
    signal?.addEventListener('abort', handleAbort, { once: true });

    helper
      .on('data', (chunk: Uint8Array) => {
        if (settled) return;
        if (signal?.aborted) {
          handleAbort();
          return;
        }
        if (onChunk) {
          helper.pause();
          Promise.resolve(onChunk(chunk))
            .then(() => {
              if (settled) return;
              if (signal?.aborted) {
                handleAbort();
                return;
              }
              helper.resume();
            })
            .catch(fail);
        } else {
          const copy = new Uint8Array(chunk.byteLength);
          copy.set(chunk);
          chunks.push(copy.buffer);
        }
      })
      .on('error', fail)
      .on('end', () => {
        if (settled) return;
        if (signal?.aborted) {
          handleAbort();
          return;
        }
        settled = true;
        cleanup();
        resolve();
      });

    helper.resume();
  });

  throwIfAborted(signal);
  const blob = onChunk
    ? new Blob([], { type: 'application/zip' })
    : new Blob(chunks, { type: 'application/zip' });

  return { blob, manifest, skippedPdfs, skippedAssets, usedFallbackCount };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSafeIdentifier(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (trimmed.includes('/') || trimmed.includes('\\') || trimmed.includes('..')) {
    return false;
  }
  return true;
}

function isSafeZipEntryPath(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.startsWith('/') || trimmed.includes('\\') || trimmed.includes('..')) {
    return false;
  }
  return true;
}

function mapVerificationFailureToReason(
  status: string,
): BackupSkippedPdfReason {
  if (status === 'crypto-unavailable') return 'crypto-unavailable';
  if (status === 'empty') return 'missing';
  return 'integrity-mismatch';
}

function describePdfValidationFailure(status: string): string {
  switch (status) {
    case 'crypto-unavailable':
      return PDF_CRYPTO_UNAVAILABLE_MESSAGE;
    case 'empty':
      return 'O arquivo PDF dentro do backup está vazio (0 bytes).';
    case 'unrecognized-format':
      return 'Identificador de conteúdo (contentHash) inválido para verificar o PDF.';
    default:
      return 'O conteúdo do PDF dentro do backup não corresponde ao hash esperado (arquivo corrompido ou alterado).';
  }
}

function assertValidManifest(raw: unknown): BackupManifest {
  if (!isPlainObject(raw)) {
    throw new Error('Arquivo inválido: manifesto do backup (manifest.json) malformado.');
  }
  if (raw.format !== BACKUP_FORMAT_VERSION) {
    throw new Error('Versão de backup não reconhecida pelo Ktava.');
  }
  if (typeof raw.createdAt !== 'number' || !Number.isFinite(raw.createdAt)) {
    throw new Error('Arquivo inválido: data de criação ausente ou inválida no manifest.json.');
  }
  if (typeof raw.includesPdfs !== 'boolean') {
    throw new Error('Arquivo inválido: campo includesPdfs inválido no manifest.json.');
  }
  if (!isPlainObject(raw.counts)) {
    throw new Error('Arquivo inválido: contagens ausentes no manifest.json.');
  }
  const countKeys = [
    'books',
    'collections',
    'pageAnnotations',
    'links',
    'assets',
    'pdfs',
  ] as const;
  for (const key of countKeys) {
    const v = raw.counts[key];
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) {
      throw new Error(
        `Arquivo inválido: contagem "${key}" inválida no manifest.json.`,
      );
    }
  }
  if (raw.skippedPdfs !== undefined && !Array.isArray(raw.skippedPdfs)) {
    throw new Error('Arquivo inválido: campo skippedPdfs inválido no manifest.json.');
  }
  if (raw.skippedAssets !== undefined) {
    if (!Array.isArray(raw.skippedAssets)) {
      throw new Error('Arquivo inválido: campo skippedAssets inválido no manifest.json.');
    }
    for (let i = 0; i < raw.skippedAssets.length; i++) {
      const item = raw.skippedAssets[i];
      if (
        !isPlainObject(item) ||
        typeof item.id !== 'string' ||
        !item.id.trim() ||
        typeof item.mimeType !== 'string' ||
        typeof item.message !== 'string'
      ) {
        throw new Error(
          `Arquivo inválido: entrada ${i + 1} de skippedAssets malformada no manifest.json.`,
        );
      }
    }
  }
  if (raw.integrityChecksums !== undefined) {
    if (!isPlainObject(raw.integrityChecksums)) {
      throw new Error(
        'Arquivo inválido: campo integrityChecksums inválido no manifest.json.',
      );
    }
    const sha256HexRe = /^[0-9a-f]{64}$/i;
    for (const [key, value] of Object.entries(raw.integrityChecksums)) {
      if (typeof value !== 'string' || !sha256HexRe.test(value.trim())) {
        throw new Error(
          `Arquivo inválido: valor de integrityChecksums inválido para "${key}" no manifest.json.`,
        );
      }
    }
  }
  return raw as unknown as BackupManifest;
}

export async function parseBackupZipArchive(
  bytes: ArrayBuffer | Uint8Array,
): Promise<BackupArchivePayload> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw new Error(
      'Arquivo inválido ou corrompido: não foi possível abrir o arquivo .zip.',
    );
  }

  const manifestFile = zip.file('manifest.json');
  if (!manifestFile) {
    throw new Error('Arquivo inválido: manifesto do backup (manifest.json) ausente.');
  }

  let rawManifest: unknown;
  try {
    rawManifest = JSON.parse(await manifestFile.async('string'));
  } catch {
    throw new Error(
      'Arquivo de backup corrompido: falha ao interpretar manifest.json.',
    );
  }
  const manifest = assertValidManifest(rawManifest);

  const warnings: string[] = [];
  const invalidPdfs: BackupSkippedPdfEntry[] = [];
  const missingPdfs: BackupMissingPdfEntry[] = [];
  const missingAssets: BackupMissingAssetEntry[] = [];

  const readJson = async <T>(
    path: string,
    fallback: T,
    opts?: { warnIfMissing?: boolean },
  ): Promise<T> => {
    const f = zip.file(path);
    if (!f) {
      if (opts?.warnIfMissing) {
        warnings.push(`Arquivo ausente no backup: ${path}.`);
      }
      return fallback;
    }
    try {
      return JSON.parse(await f.async('string')) as T;
    } catch {
      throw new Error(
        `Arquivo de backup corrompido: falha ao interpretar ${path}.`,
      );
    }
  };

  const rawSettings = await readJson<unknown>('data/settings.json', null, {
    warnIfMissing: true,
  });
  if (rawSettings !== null && !isPlainObject(rawSettings)) {
    throw new Error('Arquivo inválido: data/settings.json deve ser um objeto JSON.');
  }
  const settings = rawSettings as AppSettings | null;

  const rawCollections = await readJson<unknown>('data/collections.json', [], {
    warnIfMissing: true,
  });
  if (!Array.isArray(rawCollections)) {
    throw new Error('Arquivo inválido: data/collections.json deve ser uma lista.');
  }
  const collections: CollectionRecord[] = [];
  const colIndexById = new Map<string, number>();
  for (let i = 0; i < rawCollections.length; i++) {
    const item = rawCollections[i];
    if (!isPlainObject(item) || !isSafeIdentifier(item.id) || typeof item.name !== 'string') {
      throw new Error(
        `Arquivo inválido: organizador malformado em data/collections.json (item ${i + 1}).`,
      );
    }
    const rec = item as unknown as CollectionRecord;
    const prevIdx = colIndexById.get(rec.id);
    if (prevIdx !== undefined) {
      const prevTs = typeof collections[prevIdx].createdAt === 'number' ? collections[prevIdx].createdAt : 0;
      const nextTs = typeof rec.createdAt === 'number' ? rec.createdAt : 0;
      if (nextTs > prevTs) {
        collections[prevIdx] = rec;
        warnings.push(`Organizador duplicado no backup: mantida a versão mais recente de "${rec.name}".`);
      } else {
        warnings.push(`Organizador duplicado ignorado no backup: "${rec.name}".`);
      }
      continue;
    }
    colIndexById.set(rec.id, collections.length);
    collections.push(rec);
  }

  const rawBooks = await readJson<unknown>('data/books.json', [], {
    warnIfMissing: true,
  });
  if (!Array.isArray(rawBooks)) {
    throw new Error('Arquivo inválido: data/books.json deve ser uma lista.');
  }
  const books: BookRecord[] = [];
  const bookIndexByHash = new Map<string, number>();
  const bookTimestamp = (b: BookRecord) => Math.max(b.lastReadAt ?? 0, b.addedAt ?? 0);
  for (let i = 0; i < rawBooks.length; i++) {
    const item = rawBooks[i];
    if (
      !isPlainObject(item) ||
      !isSafeIdentifier(item.contentHash) ||
      typeof item.title !== 'string'
    ) {
      throw new Error(
        `Arquivo inválido: livro malformado em data/books.json (item ${i + 1}).`,
      );
    }
    const rec = item as unknown as BookRecord;
    const prevIdx = bookIndexByHash.get(rec.contentHash);
    if (prevIdx !== undefined) {
      if (bookTimestamp(rec) > bookTimestamp(books[prevIdx])) {
        books[prevIdx] = rec;
        warnings.push(`Livro duplicado no backup: mantida a versão mais recente de "${rec.title}".`);
      } else {
        warnings.push(`Livro duplicado ignorado no backup: "${rec.title}".`);
      }
      continue;
    }
    bookIndexByHash.set(rec.contentHash, books.length);
    books.push(rec);
  }
  const seenBookHashes = new Set(bookIndexByHash.keys());

  const rawAnnotations = await readJson<unknown>('data/pageAnnotations.json', [], {
    warnIfMissing: true,
  });
  if (!Array.isArray(rawAnnotations)) {
    throw new Error('Arquivo inválido: data/pageAnnotations.json deve ser uma lista.');
  }
  const pageAnnotations: PageAnnotationRecord[] = [];
  const annIndexByKey = new Map<string, number>();
  for (let i = 0; i < rawAnnotations.length; i++) {
    const item = rawAnnotations[i];
    if (
      !isPlainObject(item) ||
      !isSafeIdentifier(item.contentHash) ||
      typeof item.pageNumber !== 'number' ||
      !Number.isInteger(item.pageNumber) ||
      item.pageNumber < 1 ||
      !Array.isArray(item.strokes) ||
      !Array.isArray(item.blocks) ||
      !Array.isArray(item.pdfAnchors)
    ) {
      throw new Error(
        `Arquivo inválido: anotação malformada em data/pageAnnotations.json (item ${i + 1}).`,
      );
    }
    const rec = item as unknown as PageAnnotationRecord;
    const annKey = `${rec.contentHash}::${rec.pageNumber}`;
    const prevIdx = annIndexByKey.get(annKey);
    if (prevIdx !== undefined) {
      const prevTs = typeof pageAnnotations[prevIdx].updatedAt === 'number' ? pageAnnotations[prevIdx].updatedAt : 0;
      const nextTs = typeof rec.updatedAt === 'number' ? rec.updatedAt : 0;
      if (nextTs > prevTs) {
        pageAnnotations[prevIdx] = rec;
        warnings.push(
          `Anotação duplicada no backup: mantida a versão mais recente (pág. ${rec.pageNumber} de ${rec.contentHash.slice(0, 8)}).`,
        );
      } else {
        warnings.push(
          `Anotação duplicada ignorada no backup (pág. ${rec.pageNumber} de ${rec.contentHash.slice(0, 8)}).`,
        );
      }
      continue;
    }
    annIndexByKey.set(annKey, pageAnnotations.length);
    pageAnnotations.push(rec);
  }

  const rawLinks = await readJson<unknown>('data/links.json', [], {
    warnIfMissing: true,
  });
  if (!Array.isArray(rawLinks)) {
    throw new Error('Arquivo inválido: data/links.json deve ser uma lista.');
  }
  const links: LinkRecord[] = [];
  const linkIndexById = new Map<string, number>();
  const linkTimestamp = (l: LinkRecord) => Math.max(l.updatedAt ?? 0, l.createdAt ?? 0);
  for (let i = 0; i < rawLinks.length; i++) {
    const item = rawLinks[i];
    if (
      !isPlainObject(item) ||
      !isSafeIdentifier(item.id) ||
      !isPlainObject(item.from) ||
      !isSafeIdentifier(item.from.bookHash) ||
      typeof item.from.pageNumber !== 'number' ||
      !isPlainObject(item.to) ||
      !isSafeIdentifier(item.to.bookHash) ||
      typeof item.to.pageNumber !== 'number'
    ) {
      throw new Error(
        `Arquivo inválido: ligação malformada em data/links.json (item ${i + 1}).`,
      );
    }
    const rec = item as unknown as LinkRecord;
    const prevIdx = linkIndexById.get(rec.id);
    if (prevIdx !== undefined) {
      if (linkTimestamp(rec) > linkTimestamp(links[prevIdx])) {
        links[prevIdx] = rec;
        warnings.push(`Ligação duplicada no backup: mantida a versão mais recente (${rec.id}).`);
      } else {
        warnings.push(`Ligação duplicada ignorada no backup: ${rec.id}.`);
      }
      continue;
    }
    linkIndexById.set(rec.id, links.length);
    links.push(rec);
  }

  const rawAssetMetas = await readJson<unknown>('data/assets.json', [], {
    warnIfMissing: true,
  });
  if (!Array.isArray(rawAssetMetas)) {
    throw new Error('Arquivo inválido: data/assets.json deve ser uma lista.');
  }
  const assetMetas: SerializedAssetMeta[] = [];
  const assetIndexById = new Map<string, number>();
  for (let i = 0; i < rawAssetMetas.length; i++) {
    const item = rawAssetMetas[i];
    if (
      !isPlainObject(item) ||
      !isSafeIdentifier(item.id) ||
      typeof item.mimeType !== 'string' ||
      !isSafeZipEntryPath(item.entryPath)
    ) {
      throw new Error(
        `Arquivo inválido: metadado de imagem malformado em data/assets.json (item ${i + 1}).`,
      );
    }
    const rec = item as unknown as SerializedAssetMeta;
    const prevIdx = assetIndexById.get(rec.id);
    if (prevIdx !== undefined) {
      const prevTs = typeof assetMetas[prevIdx].createdAt === 'number' ? assetMetas[prevIdx].createdAt : 0;
      const nextTs = typeof rec.createdAt === 'number' ? rec.createdAt : 0;
      if (nextTs > prevTs) {
        assetMetas[prevIdx] = rec;
        warnings.push(`Imagem duplicada no backup: mantida a versão mais recente (${rec.id}).`);
      } else {
        warnings.push(`Imagem duplicada ignorada no backup: ${rec.id}.`);
      }
      continue;
    }
    assetIndexById.set(rec.id, assetMetas.length);
    assetMetas.push(rec);
  }

  // P3: verifica checksums SHA-256 dos JSONs se presentes no manifesto
  const checksums = isPlainObject(manifest.integrityChecksums)
    ? (manifest.integrityChecksums as Record<string, string>)
    : null;
  if (checksums) {
    const jsonPaths = [
      'data/settings.json',
      'data/collections.json',
      'data/books.json',
      'data/pageAnnotations.json',
      'data/links.json',
      'data/assets.json',
    ];
    for (const jsonPath of jsonPaths) {
      const expected = checksums[jsonPath];
      const entry = zip.file(jsonPath);
      if (!expected || !entry) continue;
      const rawBytes = await entry.async('uint8array');
      const actual = await computeSha256HexOrNull(rawBytes);
      if (actual && actual.toLowerCase() !== expected.toLowerCase()) {
        warnings.push(
          `Checksum SHA-256 divergente para ${jsonPath}: arquivo pode ter sido alterado ou corrompido.`,
        );
      }
    }
  }

  const corruptAssets: BackupMissingAssetEntry[] = [];
  const assets: AssetRecord[] = [];
  for (const meta of assetMetas) {
    const entry = zip.file(meta.entryPath);
    if (!entry) {
      missingAssets.push({ id: meta.id, entryPath: meta.entryPath });
      continue;
    }
    const raw = await entry.async('uint8array');
    if (raw.byteLength === 0) {
      corruptAssets.push({ id: meta.id, entryPath: meta.entryPath });
      warnings.push(
        `Imagem/recorte vazio (0 bytes) ignorado no backup: ${meta.id}.`,
      );
      continue;
    }
    const copy = new Uint8Array(raw.byteLength);
    copy.set(raw);

    const expectedChecksum = checksums?.[meta.entryPath];
    if (expectedChecksum) {
      const actualChecksum = await computeSha256HexOrNull(copy);
      if (
        actualChecksum &&
        actualChecksum.toLowerCase() !== expectedChecksum.toLowerCase()
      ) {
        corruptAssets.push({ id: meta.id, entryPath: meta.entryPath });
        continue;
      }
    }

    assets.push({
      id: meta.id,
      mimeType: meta.mimeType,
      width: typeof meta.width === 'number' ? meta.width : 0,
      height: typeof meta.height === 'number' ? meta.height : 0,
      createdAt: typeof meta.createdAt === 'number' ? meta.createdAt : 0,
      blob: new Blob([copy.buffer], { type: meta.mimeType }),
    });
  }

  // P3: valida referências (anotações órfãs, ligações órfãs e blocos apontando para imagens ausentes)
  // Executa mesmo se data/books.json estiver vazio para não mascarar registros órfãos.
  let orphanAnns = 0;
  for (const ann of pageAnnotations) {
    if (!seenBookHashes.has(ann.contentHash)) orphanAnns++;
  }
  if (orphanAnns > 0) {
    warnings.push(
      `${orphanAnns} página(s) anotada(s) referenciam livro(s) ausente(s) em data/books.json.`,
    );
  }

  let orphanLinks = 0;
  for (const link of links) {
    if (
      !seenBookHashes.has(link.from.bookHash) ||
      !seenBookHashes.has(link.to.bookHash)
    ) {
      orphanLinks++;
    }
  }
  if (orphanLinks > 0) {
    warnings.push(
      `${orphanLinks} ligação(ões) referenciam livro(s) ausente(s) em data/books.json.`,
    );
  }

  const validAssetIds = new Set(assets.map((a) => a.id));
  let missingAssetRefs = 0;
  for (const ann of pageAnnotations) {
    for (const block of ann.blocks) {
      const assetId = (block as { assetId?: unknown }).assetId;
      if (typeof assetId === 'string' && assetId && !validAssetIds.has(assetId)) {
        missingAssetRefs++;
      }
    }
  }
  if (missingAssetRefs > 0) {
    warnings.push(
      `${missingAssetRefs} bloco(s) de anotação referenciam imagem/recorte não disponível neste backup.`,
    );
  }

  const skippedInManifest: BackupSkippedPdfEntry[] = [];
  if (Array.isArray(manifest.skippedPdfs)) {
    for (const s of manifest.skippedPdfs) {
      if (isPlainObject(s) && typeof s.contentHash === 'string' && typeof s.title === 'string') {
        skippedInManifest.push({
          contentHash: s.contentHash,
          title: s.title,
          fileName: typeof s.fileName === 'string' ? s.fileName : `${s.contentHash}.pdf`,
          reason:
            s.reason === 'integrity-mismatch' ||
            s.reason === 'permission-required' ||
            s.reason === 'missing' ||
            s.reason === 'crypto-unavailable' ||
            s.reason === 'error'
              ? s.reason
              : 'error',
          message:
            typeof s.message === 'string'
              ? s.message
              : defaultBackupSkipMessage('error'),
        });
      }
    }
  }
  const skippedInManifestHashes = new Set(skippedInManifest.map((s) => s.contentHash));

  const skippedAssetsInManifest: BackupSkippedAssetEntry[] = [];
  if (Array.isArray(manifest.skippedAssets)) {
    for (const s of manifest.skippedAssets) {
      if (isPlainObject(s) && typeof s.id === 'string') {
        skippedAssetsInManifest.push({
          id: s.id,
          mimeType: typeof s.mimeType === 'string' ? s.mimeType : 'application/octet-stream',
          message:
            typeof s.message === 'string'
              ? s.message
              : 'Imagem/recorte omitido na exportação.',
        });
      }
    }
  }

  const pdfBuffersByHash: Record<string, ArrayBuffer> = {};
  const expectedPdfPaths = new Set<string>();
  for (const book of books) {
    const pdfPath = `pdfs/${book.contentHash}.pdf`;
    expectedPdfPaths.add(pdfPath);
    const entry = zip.file(pdfPath);
    if (!entry) {
      if (manifest.includesPdfs && !skippedInManifestHashes.has(book.contentHash)) {
        missingPdfs.push({
          contentHash: book.contentHash,
          title: book.title,
          fileName: book.fileName,
        });
      }
      continue;
    }

    const raw = await entry.async('uint8array');
    const copy = new Uint8Array(raw.byteLength);
    copy.set(raw);

    // P0: verifica integridade (SHA-256 ou legado fb-*) de todo PDF do backup
    // antes de aceitar seus bytes para restauração.
    const verification = await verifyPdfContentHash(copy.buffer, book.contentHash);
    if (!verification.ok) {
      invalidPdfs.push({
        contentHash: book.contentHash,
        title: book.title,
        fileName: book.fileName,
        reason: mapVerificationFailureToReason(verification.status),
        message: describePdfValidationFailure(verification.status),
      });
      continue;
    }

    pdfBuffersByHash[book.contentHash] = copy.buffer;
  }

  // Detecta PDFs órfãos dentro da pasta pdfs/ não listados em books.json
  for (const entryName of Object.keys(zip.files)) {
    const zipEntry = zip.files[entryName];
    if (
      !zipEntry.dir &&
      entryName.startsWith('pdfs/') &&
      entryName.endsWith('.pdf') &&
      !expectedPdfPaths.has(entryName)
    ) {
      warnings.push(
        `Arquivo PDF não referenciado em data/books.json foi ignorado: ${entryName}.`,
      );
    }
  }

  // Valida contagens declaradas no manifesto contra os itens efetivamente lidos
  const checkCount = (label: string, expected: number, actual: number) => {
    if (expected !== actual) {
      warnings.push(
        `Contagem divergente no manifesto para ${label}: declarado ${expected}, encontrado ${actual}.`,
      );
    }
  };
  checkCount('livros', manifest.counts.books, books.length);
  checkCount('organizadores', manifest.counts.collections, collections.length);
  checkCount('páginas anotadas', manifest.counts.pageAnnotations, pageAnnotations.length);
  checkCount('ligações', manifest.counts.links, links.length);
  checkCount('imagens', manifest.counts.assets, assetMetas.length);
  checkCount(
    'PDFs válidos',
    manifest.counts.pdfs,
    Object.keys(pdfBuffersByHash).length,
  );

  const hasIssues =
    warnings.length > 0 ||
    invalidPdfs.length > 0 ||
    missingPdfs.length > 0 ||
    missingAssets.length > 0 ||
    corruptAssets.length > 0 ||
    skippedInManifest.length > 0 ||
    skippedAssetsInManifest.length > 0;

  return {
    manifest,
    settings,
    collections,
    books,
    pageAnnotations,
    links,
    assets,
    pdfBuffersByHash,
    validation: {
      warnings,
      invalidPdfs,
      missingPdfs,
      missingAssets,
      corruptAssets,
      skippedInManifest,
      skippedAssetsInManifest,
      hasIssues,
    },
  };
}

export function inspectBackupAgainstExisting(params: {
  backup: BackupArchivePayload;
  existingBooks: BookRecord[];
  existingCollections: CollectionRecord[];
  existingAnnotations: PageAnnotationRecord[];
  existingLinks: LinkRecord[];
  existingAssetIds: Set<string>;
  existingPdfHashes?: Set<string>;
}): BackupInspectionReport {
  const {
    backup,
    existingBooks,
    existingCollections,
    existingAnnotations,
    existingLinks,
    existingAssetIds,
    existingPdfHashes,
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

  const invalidPdfHashes = new Set(
    backup.validation.invalidPdfs.map((item) => item.contentHash),
  );
  const booksNew: BookRecord[] = [];
  const booksConflict: BookRestoreConflictInfo[] = [];
  let newBooksWithPdfCount = 0;
  let newBooksWithoutPdfCount = 0;
  let missingLocalPdfsRecoverableCount = 0;

  for (const b of backup.books) {
    const existing = existingBookByHash.get(b.contentHash);
    const hasPdfInBackup = Boolean(backup.pdfBuffersByHash[b.contentHash]);
    if (!existing) {
      booksNew.push(b);
      if (hasPdfInBackup) {
        newBooksWithPdfCount++;
      } else {
        newBooksWithoutPdfCount++;
      }
    } else {
      if (hasPdfInBackup && existingPdfHashes && !existingPdfHashes.has(b.contentHash)) {
        missingLocalPdfsRecoverableCount++;
      }
      booksConflict.push({
        contentHash: b.contentHash,
        backupBook: b,
        existingBook: existing,
        backupAnnotatedPages: backupAnnCounts.get(b.contentHash) ?? 0,
        existingAnnotatedPages: existingAnnCounts.get(b.contentHash) ?? 0,
        backupLinksCount: backupLinkCounts.get(b.contentHash) ?? 0,
        existingLinksCount: existingLinkCounts.get(b.contentHash) ?? 0,
        hasPdfInBackup,
        hasInvalidPdfInBackup: invalidPdfHashes.has(b.contentHash),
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
    newBooksWithPdfCount,
    newBooksWithoutPdfCount,
    missingLocalPdfsRecoverableCount,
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
    validation: backup.validation,
  };
}

/**
 * Mescla preferências vindas do backup com os padrões atuais do Ktava,
 * preservando sempre o histórico de backup deste dispositivo.
 */
export function mergeRestoredAppSettings(
  backupSettings: AppSettings,
  localSettings?: AppSettings | null,
): AppSettings {
  const defaults = createDefaultAppSettings();
  const penDefaults = createDefaultPenAndMarginSettings();

  const toolbarItems = normalizeToolbarItems(
    backupSettings.toolbarItems,
    defaults.toolbarItems,
  );

  const merged: AppSettings = {
    ...defaults,
    ...backupSettings,
    pageAppearance: {
      ...defaults.pageAppearance,
      ...(backupSettings.pageAppearance ?? {}),
    },
    homeCardVisibility: {
      ...defaults.homeCardVisibility,
      ...(backupSettings.homeCardVisibility ?? {}),
    },
    penAndMargin: {
      ...penDefaults,
      ...(backupSettings.penAndMargin ?? {}),
      cursor: {
        ...penDefaults.cursor,
        ...(backupSettings.penAndMargin?.cursor ?? {}),
      },
      shortcuts: {
        ...penDefaults.shortcuts,
        ...(backupSettings.penAndMargin?.shortcuts ?? {}),
      },
      penPresets:
        Array.isArray(backupSettings.penAndMargin?.penPresets) &&
        backupSettings.penAndMargin.penPresets.length === 3
          ? backupSettings.penAndMargin.penPresets
          : penDefaults.penPresets,
    },
    showHomeSections:
      typeof backupSettings.showHomeSections === 'boolean'
        ? backupSettings.showHomeSections
        : undefined,
    homeSections:
      Array.isArray(backupSettings.homeSections) && backupSettings.homeSections.length > 0
        ? backupSettings.homeSections
        : defaults.homeSections,
    sidebarAutoCollapse:
      typeof backupSettings.sidebarAutoCollapse === 'boolean'
        ? backupSettings.sidebarAutoCollapse
        : (localSettings?.sidebarAutoCollapse ?? defaults.sidebarAutoCollapse),
    cornerStyle:
      backupSettings.cornerStyle === 'arredondado' ||
      backupSettings.cornerStyle === 'leve' ||
      backupSettings.cornerStyle === 'reto'
        ? backupSettings.cornerStyle
        : (localSettings?.cornerStyle ?? defaults.cornerStyle),
    toolbarItems,
    splitScreen: {
      enabled: Boolean(backupSettings.splitScreen?.enabled),
      secondaryBookHash: backupSettings.splitScreen?.secondaryBookHash ?? null,
      splitRatio:
        typeof backupSettings.splitScreen?.splitRatio === 'number' &&
        Number.isFinite(backupSettings.splitScreen.splitRatio)
          ? Math.max(0.25, Math.min(0.75, backupSettings.splitScreen.splitRatio))
          : 0.5,
    },
    // Controle de backup pertence ao dispositivo atual e nunca é sobrescrito pelo arquivo restaurado.
    lastBackupAt: localSettings?.lastBackupAt ?? null,
    lastPartialBackupAt: localSettings?.lastPartialBackupAt ?? null,
    lastBackupSaveMethod: localSettings?.lastBackupSaveMethod ?? null,
    backupReminderDismissedAt: localSettings?.backupReminderDismissedAt ?? null,
  };

  return sanitizeAppSettingsCore(merged, defaults);
}

export function buildRestoreExecutionPlan(params: {
  backup: BackupArchivePayload;
  existingBooks: BookRecord[];
  existingCollections: CollectionRecord[];
  existingAnnotations: PageAnnotationRecord[];
  existingLinks: LinkRecord[];
  existingAssetIds: Set<string>;
  existingPdfHashes: Set<string>;
  existingSettings?: AppSettings | null;
  strategy: RestoreConflictStrategy;
  perBookStrategy?: Record<string, RestoreConflictStrategy>;
  replaceCollections?: boolean;
  replaceAssets?: boolean;
  replaceCrossBookLinks?: boolean;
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
    existingSettings = null,
    strategy,
    perBookStrategy,
    replaceCollections,
    replaceAssets,
    replaceCrossBookLinks = false,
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

  const hasPerBookKeepOverride = Object.values(perBookStrategy ?? {}).some(
    (s) => s === 'keep-existing',
  );
  const shouldReplaceCollections =
    replaceCollections ?? (strategy === 'replace-existing' && !hasPerBookKeepOverride);
  const shouldReplaceAssets =
    replaceAssets ?? (strategy === 'replace-existing' && !hasPerBookKeepOverride);

  const booksToWrite: BookRecord[] = [];
  let addedBooks = 0;
  let updatedBooks = 0;

  for (const b of backup.books) {
    const existing = existingBookMap.get(b.contentHash);
    const hasBackupPdf = Boolean(backup.pdfBuffersByHash[b.contentHash]);
    if (!existing) {
      // Sem handle no backup: evita manter 'fs-handle' enganoso quando não há arquivo local.
      // Se houver PDF no backup, applyBackupRestorePlan sobrescreve storageMode com o modo real gravado.
      const initialStorageMode: PdfStorageMode = hasBackupPdf
        ? 'opfs'
        : b.storageMode === 'fs-handle'
          ? 'idb'
          : b.storageMode;
      booksToWrite.push({
        ...b,
        storageMode: initialStorageMode,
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
  let updatedCollections = 0;
  for (const col of backup.collections) {
    if (!existingColIds.has(col.id)) {
      collectionsToWrite.push(col);
    } else if (shouldReplaceCollections) {
      collectionsToWrite.push(col);
      updatedCollections++;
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
  let skippedConflictLinks = 0;
  for (const link of backup.links) {
    if (!existingLinkIds.has(link.id)) {
      linksToWrite.push(link);
      addedLinks++;
      continue;
    }

    const fromReplace = strategyForBook(link.from.bookHash) === 'replace-existing';
    const toReplace = strategyForBook(link.to.bookHash) === 'replace-existing';
    const isSameBook = link.from.bookHash === link.to.bookHash;
    const fromExistsLocally = existingBookMap.has(link.from.bookHash);
    const toExistsLocally = existingBookMap.has(link.to.bookHash);

    const shouldReplaceLink =
      (isSameBook && fromReplace) ||
      (fromReplace && toReplace) ||
      (fromReplace && !toExistsLocally) ||
      (toReplace && !fromExistsLocally) ||
      (replaceCrossBookLinks && (fromReplace || toReplace));

    if (shouldReplaceLink) {
      linksToWrite.push(link);
      updatedLinks++;
    } else if (fromReplace || toReplace) {
      skippedConflictLinks++;
    }
  }

  const assetsToWrite: AssetRecord[] = [];
  let addedAssets = 0;
  let updatedAssets = 0;
  for (const asset of backup.assets) {
    if (!existingAssetIds.has(asset.id)) {
      assetsToWrite.push(asset);
      addedAssets++;
    } else if (shouldReplaceAssets) {
      assetsToWrite.push(asset);
      updatedAssets++;
    }
  }

  const invalidPdfHashes = new Set(
    backup.validation.invalidPdfs.map((item) => item.contentHash),
  );
  const pdfsToWrite: Array<{ contentHash: string; buffer: ArrayBuffer }> = [];
  const replacedPdfHashes: string[] = [];
  for (const [hash, buffer] of Object.entries(backup.pdfBuffersByHash)) {
    if (invalidPdfHashes.has(hash)) continue;
    const isReplace = strategyForBook(hash) === 'replace-existing';
    if (!existingPdfHashes.has(hash) || isReplace) {
      pdfsToWrite.push({ contentHash: hash, buffer });
      if (isReplace) {
        replacedPdfHashes.push(hash);
      }
    }
  }

  return {
    booksToWrite,
    collectionsToWrite,
    annotationsToWrite,
    linksToWrite,
    assetsToWrite,
    pdfsToWrite,
    replacedPdfHashes,
    settingsToWrite:
      restoreSettings && backup.settings
        ? mergeRestoredAppSettings(backup.settings, existingSettings)
        : null,
    summary: {
      addedBooks,
      updatedBooks,
      updatedCollections,
      addedAnnotations,
      updatedAnnotations,
      addedLinks,
      updatedLinks,
      skippedConflictLinks,
      addedAssets,
      updatedAssets,
      restoredPdfs: pdfsToWrite.length,
    },
  };
}

/**
 * Ajusta o storageMode dos livros a gravar conforme o destino real onde cada
 * PDF foi persistido ('opfs' ou 'idb').
 */
export function reconcileRestoredBookStorageModes(
  booksToWrite: BookRecord[],
  actualPdfStorageModes: ReadonlyMap<string, PdfStorageMode>,
): BookRecord[] {
  return booksToWrite.map((book) => {
    const realMode = actualPdfStorageModes.get(book.contentHash);
    if (!realMode || book.storageMode === realMode) {
      return book;
    }
    return {
      ...book,
      storageMode: realMode,
    };
  });
}

export interface PdfRollbackSnapshot {
  contentHash: string;
  hadOpfs: boolean;
  hadIdb: boolean;
  backupOpfsName?: string;
  backupIdbKeyForOpfs?: string;
  backupIdbKeyForIdb?: string;
}

export interface AtomicRestoreAdapter {
  snapshotPdf: (contentHash: string) => Promise<PdfRollbackSnapshot>;
  writePdf: (contentHash: string, buffer: ArrayBuffer) => Promise<PdfStorageMode>;
  rollbackPdf: (snapshot: PdfRollbackSnapshot) => Promise<void>;
  commitMetadata: (booksToWrite: BookRecord[]) => Promise<void>;
  cleanupSnapshot?: (snapshot: PdfRollbackSnapshot) => Promise<void>;
  cleanupStalePdfSources?: (
    contentHash: string,
    writtenMode: PdfStorageMode,
    opts: { removeFileHandle: boolean },
  ) => Promise<void>;
}

/**
 * Executa a restauração com defesa em profundidade:
 * 1. Verifica novamente o hash de todos os PDFs antes de gravar qualquer byte.
 * 2. Salva snapshots leves (fora da RAM) apenas dos PDFs que serão substituídos.
 * 3. Persiste PDFs registrando o storageMode real ('opfs' ou 'idb').
 * 4. Comita metadados/anotações no IndexedDB; em falha, reverte os PDFs gravados.
 * 5. Somente após o commit bem-sucedido, remove snapshots temporários e cópias
 *    obsoletas em opfs/pdfBlobs/fileHandles.
 */
export async function executeRestorePlanWithRollback(
  plan: RestoreExecutionPlan,
  adapter: AtomicRestoreAdapter,
): Promise<Map<string, PdfStorageMode>> {
  // 1. Defesa em profundidade: nenhum PDF corrompido é gravado sobre dados locais.
  for (const pdfItem of plan.pdfsToWrite) {
    const check = await verifyPdfContentHash(pdfItem.buffer, pdfItem.contentHash);
    if (!check.ok) {
      throw new Error(
        `Restauração cancelada antes de alterar seus dados: ${describePdfValidationFailure(check.status)}`,
      );
    }
  }

  const snapshots: PdfRollbackSnapshot[] = [];
  const actualModes = new Map<string, PdfStorageMode>();
  const replacedSet = new Set(plan.replacedPdfHashes ?? []);

  try {
    // 2. Grava PDFs guardando apenas metadados de snapshot (sem manter buffers na RAM).
    for (const pdfItem of plan.pdfsToWrite) {
      const snap = await adapter.snapshotPdf(pdfItem.contentHash);
      snapshots.push(snap);
      const writtenMode = await adapter.writePdf(
        pdfItem.contentHash,
        pdfItem.buffer,
      );
      actualModes.set(pdfItem.contentHash, writtenMode);
    }

    // 3. Reconcilia storageMode real dos livros e comita metadados em transação única.
    const reconciledBooks = reconcileRestoredBookStorageModes(
      plan.booksToWrite,
      actualModes,
    );
    await adapter.commitMetadata(reconciledBooks);
  } catch (err) {
    // 4. Rollback best-effort em ordem inversa para restaurar estado anterior.
    let rollbackFailures = 0;
    for (let i = snapshots.length - 1; i >= 0; i--) {
      try {
        await adapter.rollbackPdf(snapshots[i]);
      } catch {
        rollbackFailures++;
      }
    }
    if (rollbackFailures > 0) {
      const baseMessage =
        err instanceof Error ? err.message : 'Falha durante a restauração.';
      throw new Error(
        `${baseMessage} Atenção: ${rollbackFailures} arquivo(s) PDF não puderam ser revertidos automaticamente — verifique sua biblioteca antes de continuar.`,
      );
    }
    throw err;
  }

  // 5. Commit confirmado: limpa snapshots temporários e cópias antigas redundantes/obsoletas.
  if (adapter.cleanupSnapshot) {
    for (const snap of snapshots) {
      try {
        await adapter.cleanupSnapshot(snap);
      } catch {
        // Limpeza de temporário é best-effort após sucesso do commit
      }
    }
  }
  if (adapter.cleanupStalePdfSources) {
    for (const [contentHash, writtenMode] of actualModes.entries()) {
      try {
        await adapter.cleanupStalePdfSources(contentHash, writtenMode, {
          removeFileHandle: replacedSet.has(contentHash),
        });
      } catch {
        // Limpeza pós-commit é best-effort para não relatar erro em restauração já concluída
      }
    }
  }

  return actualModes;
}

export const BACKUP_REMINDER_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;
export const BACKUP_REMINDER_SNOOZE_MS = 3 * 24 * 60 * 60 * 1000;

export interface BackupReminderDecision {
  shouldRemind: boolean;
  daysSinceBackup: number | null;
  reason: string;
}

export interface BackupCompletionClassification {
  shouldUpdateLastBackupAt: boolean;
  shouldUpdateLastPartialBackupAt: boolean;
  shouldClearReminderDismissal: boolean;
  isComplete: boolean;
}

/**
 * Define como registrar o resultado de uma exportação de backup:
 * apenas backups confirmados com PDFs incluídos e zero omissões atualizam
 * lastBackupAt e silenciam o lembrete de cópia de segurança.
 */
export function classifyBackupCompletion(params: {
  includePdfs: boolean;
  skippedPdfsCount: number;
  skippedAssetsCount?: number;
  saveConfirmed: boolean;
}): BackupCompletionClassification {
  const {
    includePdfs,
    skippedPdfsCount,
    skippedAssetsCount = 0,
    saveConfirmed,
  } = params;
  if (!saveConfirmed) {
    return {
      shouldUpdateLastBackupAt: false,
      shouldUpdateLastPartialBackupAt: false,
      shouldClearReminderDismissal: false,
      isComplete: false,
    };
  }
  const isComplete =
    includePdfs && skippedPdfsCount === 0 && skippedAssetsCount === 0;
  return {
    shouldUpdateLastBackupAt: isComplete,
    shouldUpdateLastPartialBackupAt: !isComplete,
    shouldClearReminderDismissal: isComplete,
    isComplete,
  };
}

export function evaluateBackupReminder(params: {
  booksCount: number;
  annotatedPagesCount: number;
  linksCount: number;
  lastBackupAt?: number | null;
  lastPartialBackupAt?: number | null;
  dismissedAt?: number | null;
  now?: number;
}): BackupReminderDecision {
  const {
    booksCount,
    annotatedPagesCount,
    linksCount,
    lastBackupAt = null,
    lastPartialBackupAt = null,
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
      reason: lastPartialBackupAt
        ? 'Apenas um backup parcial ou sem PDFs foi exportado. Faça um backup completo.'
        : 'Você ainda não exportou uma cópia de segurança dos seus estudos.',
    };
  }

  const elapsed = now - lastBackupAt;
  const days = Math.floor(elapsed / (24 * 60 * 60 * 1000));
  if (elapsed >= BACKUP_REMINDER_INTERVAL_MS) {
    return {
      shouldRemind: true,
      daysSinceBackup: days,
      reason: `Último backup completo há ${days} ${days === 1 ? 'dia' : 'dias'}.`,
    };
  }

  return {
    shouldRemind: false,
    daysSinceBackup: days,
    reason: 'Backup recente registrado.',
  };
}
