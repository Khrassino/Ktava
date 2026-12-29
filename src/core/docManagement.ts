import type {
  CollectionRecord,
  PdfStorageMode,
} from '../types/ktava';

export const ALLOWED_CUSTOM_COVER_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
] as const;

export const MAX_CUSTOM_COVER_BYTES = 2 * 1024 * 1024; // 2 MB

export type ImportItemOutcomeStatus =
  | 'imported'
  | 'duplicate'
  | 'relinked'
  | 'failed';

export interface ImportItemResult {
  fileName: string;
  status: ImportItemOutcomeStatus;
  title?: string;
  error?: string;
}

export interface BatchImportSummary {
  importedCount: number;
  duplicateCount: number;
  relinkedCount: number;
  failedCount: number;
  hasErrors: boolean;
  message: string;
  failedDetails: string[];
}

export function normalizeCollectionNameKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR');
}

export function findDuplicateCollection(
  collections: CollectionRecord[],
  candidateName: string,
  excludeId?: string,
): CollectionRecord | null {
  const key = normalizeCollectionNameKey(candidateName);
  if (!key) return null;
  for (const col of collections) {
    if (excludeId && col.id === excludeId) continue;
    if (normalizeCollectionNameKey(col.name) === key) {
      return col;
    }
  }
  return null;
}

export function validateCustomCoverFile(file: {
  type: string;
  size: number;
}): { ok: true } | { ok: false; error: string } {
  const normalizedType = file.type.trim().toLowerCase();
  if (
    !(ALLOWED_CUSTOM_COVER_MIME_TYPES as readonly string[]).includes(
      normalizedType,
    )
  ) {
    return {
      ok: false,
      error: 'Formato inválido. Selecione uma imagem PNG, JPEG ou WebP.',
    };
  }
  if (file.size <= 0) {
    return {
      ok: false,
      error: 'O arquivo de imagem selecionado está vazio.',
    };
  }
  if (file.size > MAX_CUSTOM_COVER_BYTES) {
    return {
      ok: false,
      error: 'A imagem da capa deve ter no máximo 2 MB.',
    };
  }
  return { ok: true };
}

export function formatStorageModeLabel(mode: PdfStorageMode): string {
  switch (mode) {
    case 'fs-handle':
      return 'Arquivo vinculado no computador';
    case 'opfs':
      return 'Cópia local (OPFS)';
    case 'idb':
      return 'Cópia local (IndexedDB)';
  }
}

export function formatStorageModeDescription(mode: PdfStorageMode): string {
  switch (mode) {
    case 'fs-handle':
      return 'Lê o PDF diretamente do arquivo original selecionado no disco.';
    case 'opfs':
      return 'Cópia armazenada no sistema de arquivos privado do navegador.';
    case 'idb':
      return 'Cópia armazenada diretamente no banco local do navegador.';
  }
}

export function formatBatchImportSummary(
  results: ImportItemResult[],
): BatchImportSummary | null {
  if (results.length === 0) return null;

  let importedCount = 0;
  let duplicateCount = 0;
  let relinkedCount = 0;
  let failedCount = 0;
  const failedDetails: string[] = [];

  for (const item of results) {
    if (item.status === 'imported') {
      importedCount++;
    } else if (item.status === 'duplicate') {
      duplicateCount++;
    } else if (item.status === 'relinked') {
      relinkedCount++;
    } else {
      failedCount++;
      failedDetails.push(
        item.error ? `${item.fileName}: ${item.error}` : item.fileName,
      );
    }
  }

  const parts: string[] = [];
  if (importedCount > 0) {
    parts.push(
      importedCount === 1
        ? '1 PDF importado'
        : `${importedCount} PDFs importados`,
    );
  }
  if (relinkedCount > 0) {
    parts.push(
      relinkedCount === 1
        ? '1 arquivo reconectado'
        : `${relinkedCount} arquivos reconectados`,
    );
  }
  if (duplicateCount > 0) {
    parts.push(
      duplicateCount === 1
        ? '1 documento já estava na biblioteca'
        : `${duplicateCount} documentos já estavam na biblioteca`,
    );
  }
  if (failedCount > 0) {
    parts.push(
      failedCount === 1
        ? '1 arquivo falhou'
        : `${failedCount} arquivos falharam`,
    );
  }

  const message =
    failedCount === 1 && importedCount === 0 && relinkedCount === 0 && duplicateCount === 0
      ? `Falha ao importar PDF: ${failedDetails[0]}`
      : `${parts.join(' · ')}.`;

  return {
    importedCount,
    duplicateCount,
    relinkedCount,
    failedCount,
    hasErrors: failedCount > 0,
    message,
    failedDetails,
  };
}
