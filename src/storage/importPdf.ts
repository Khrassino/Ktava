import {
  cleanBookTitleFromFileName,
  computeFileSha256,
  PDF_INTEGRITY_MISMATCH_MESSAGE,
} from '../core/hash';
import {
  destroyPdfDocument,
  generateSmartBookCover,
  openPdfDocument,
} from '../pdf/pdfEngine';
import type { BookRecord, NotebookVariant } from '../types/ktava';
import {
  patchBook,
  readPdfForBackupWithStatus,
  rollbackStoredPdf,
  saveBook,
  storePdfBinaryOrHandle,
} from './db';

export interface ImportInput {
  file: File;
  fileHandle?: FileSystemFileHandle | null;
  notebookVariant?: NotebookVariant;
  preferLocalCopy?: boolean;
}

export interface ImportOutcome {
  book: BookRecord;
  alreadyExisted: boolean;
  relinked: boolean;
}

export interface RelinkBookPdfResult {
  status: 'relinked' | 'mismatch';
  book?: BookRecord;
  expectedHash?: string;
  actualHash?: string;
  message?: string;
}

export async function tryOpenFilePickerHandles(options?: {
  multiple?: boolean;
}): Promise<ImportInput[] | null> {
  const picker = (
    window as unknown as {
      showOpenFilePicker?: (opts: {
        multiple?: boolean;
        types?: Array<{
          description: string;
          accept: Record<string, string[]>;
        }>;
      }) => Promise<FileSystemFileHandle[]>;
    }
  ).showOpenFilePicker;

  if (typeof picker !== 'function') {
    return null;
  }

  try {
    const handles = await picker({
      multiple: options?.multiple ?? true,
      types: [
        {
          description: 'Documentos PDF',
          accept: { 'application/pdf': ['.pdf'] },
        },
      ],
    });
    const results: ImportInput[] = [];
    for (const handle of handles) {
      try {
        const file = await handle.getFile();
        results.push({ file, fileHandle: handle });
      } catch {
        // Ignora handle individual inacessível para não abortar os demais
      }
    }
    return results;
  } catch (err) {
    // Se usuário cancelou, retorna array vazio para não abrir o <input> duplicado
    if (err instanceof DOMException && err.name === 'AbortError') {
      return [];
    }
    // Se navegador bloqueou (ex: SecurityError em iframe), retorna null para fallback ao <input>
    return null;
  }
}

export async function extractDroppedPdfInputs(
  dataTransfer: DataTransfer,
): Promise<ImportInput[]> {
  const results: ImportInput[] = [];
  const items = Array.from(dataTransfer.items ?? []);

  for (const item of items) {
    if (item.kind !== 'file') continue;
    const itemWithHandle = item as DataTransferItem & {
      getAsFileSystemHandle?: () => Promise<FileSystemHandle | null>;
    };
    let handle: FileSystemFileHandle | null = null;
    if (typeof itemWithHandle.getAsFileSystemHandle === 'function') {
      try {
        const fsHandle = await itemWithHandle.getAsFileSystemHandle();
        if (fsHandle && fsHandle.kind === 'file') {
          handle = fsHandle as FileSystemFileHandle;
        }
      } catch {
        handle = null;
      }
    }
    let file: File | null = null;
    if (handle) {
      try {
        file = await handle.getFile();
      } catch {
        handle = null;
        file = item.getAsFile();
      }
    } else {
      file = item.getAsFile();
    }
    if (
      file &&
      (file.type === 'application/pdf' ||
        file.name.toLowerCase().endsWith('.pdf'))
    ) {
      results.push({ file, fileHandle: handle });
    }
  }

  if (results.length === 0 && dataTransfer.files.length > 0) {
    for (const file of Array.from(dataTransfer.files)) {
      if (
        file.type === 'application/pdf' ||
        file.name.toLowerCase().endsWith('.pdf')
      ) {
        results.push({ file, fileHandle: null });
      }
    }
  }

  return results;
}

export async function importPdfFile(
  input: ImportInput,
  existingBooks: BookRecord[],
): Promise<ImportOutcome> {
  const { file, fileHandle, notebookVariant, preferLocalCopy = false } = input;
  const buffer = await file.arrayBuffer();

  if (buffer.byteLength === 0) {
    throw new Error('O arquivo PDF selecionado está vazio (0 bytes).');
  }

  const contentHash = await computeFileSha256(buffer);
  const existing = existingBooks.find((b) => b.contentHash === contentHash);

  if (existing) {
    let relinked = false;
    let updatedBook = existing;

    // Se o livro já existe, reconecta handle ou restaura cópia interna ausente/corrompida
    const effectiveHandle = preferLocalCopy ? null : fileHandle;
    const status = await readPdfForBackupWithStatus(existing);
    const needsRepair = status.reason !== 'ok';

    const shouldRelinkHandle = Boolean(
      effectiveHandle && existing.storageMode === 'fs-handle',
    );
    if (shouldRelinkHandle || needsRepair) {
      const nextMode = await storePdfBinaryOrHandle({
        contentHash,
        buffer,
        fileHandle: effectiveHandle,
      });
      const patched = await patchBook(contentHash, (curr) => ({
        ...curr,
        storageMode: nextMode,
        fileName: file.name,
        fileSize: buffer.byteLength,
      }));
      if (patched) {
        updatedBook = patched;
      } else {
        updatedBook = {
          ...existing,
          storageMode: nextMode,
          fileName: file.name,
          fileSize: buffer.byteLength,
        };
      }
      relinked = true;
    }

    return { book: updatedBook, alreadyExisted: true, relinked };
  }

  const pdf = await openPdfDocument(buffer.slice(0));
  let storedMode: BookRecord['storageMode'] | null = null;
  try {
    const pageCount = pdf.numPages;
    let title = cleanBookTitleFromFileName(file.name);
    let author: string | undefined;
    try {
      const meta = await pdf.getMetadata();
      const info = meta?.info as { Title?: unknown; Author?: unknown } | undefined;
      const infoTitle = info?.Title;
      if (typeof infoTitle === 'string' && infoTitle.trim().length > 2) {
        const trimmed = infoTitle.trim();
        // Evita títulos genéricos gerados por conversores
        if (!/^untitled$/i.test(trimmed) && !/^microsoft word/i.test(trimmed)) {
          title = trimmed;
        }
      }
      const infoAuthor = info?.Author;
      if (typeof infoAuthor === 'string' && infoAuthor.trim().length > 1) {
        const trimmedAuthor = infoAuthor.trim();
        if (!/^unknown$/i.test(trimmedAuthor) && !/^anonymous$/i.test(trimmedAuthor)) {
          author = trimmedAuthor;
        }
      }
    } catch {
      // Metadados opcionais
    }

    const { coverDataUrl, coverPage } = await generateSmartBookCover(pdf);
    storedMode = await storePdfBinaryOrHandle({
      contentHash,
      buffer,
      fileHandle: preferLocalCopy ? null : fileHandle,
    });

    const book: BookRecord = {
      contentHash,
      title: title || 'Documento sem título',
      ...(author ? { author } : {}),
      fileName: file.name,
      fileSize: buffer.byteLength,
      pageCount,
      coverDataUrl,
      coverPage,
      ...(notebookVariant ? { notebookVariant } : {}),
      isFavorite: false,
      isPinned: false,
      collectionIds: [],
      addedAt: Date.now(),
      lastReadAt: null,
      openCount: 0,
      storageMode: storedMode,
      readingState: {
        currentPage: 1,
        scrollTopRatio: 0,
        zoom: 1,
        zoomMode: 'fit-width',
        rotation: 0,
        viewMode: 'continuous',
      },
    };

    try {
      await saveBook(book);
    } catch (saveErr) {
      await rollbackStoredPdf(contentHash, storedMode);
      throw saveErr;
    }

    return { book, alreadyExisted: false, relinked: false };
  } finally {
    await destroyPdfDocument(pdf);
  }
}

/**
 * Reconecta o arquivo PDF de um livro existente validando o SHA-256 para
 * preservar a associação exata das anotações, ligações e assets.
 */
export async function relinkBookPdf(
  book: BookRecord,
  input: ImportInput,
): Promise<RelinkBookPdfResult> {
  const { file, fileHandle, preferLocalCopy = false } = input;
  const buffer = await file.arrayBuffer();

  if (buffer.byteLength === 0) {
    throw new Error('O arquivo PDF selecionado está vazio (0 bytes).');
  }

  const actualHash = await computeFileSha256(buffer);
  if (actualHash.toLowerCase() !== book.contentHash.toLowerCase()) {
    return {
      status: 'mismatch',
      expectedHash: book.contentHash,
      actualHash,
      message: PDF_INTEGRITY_MISMATCH_MESSAGE,
    };
  }

  const pdf = await openPdfDocument(buffer.slice(0));
  try {
    const nextMode = await storePdfBinaryOrHandle({
      contentHash: book.contentHash,
      buffer,
      fileHandle: preferLocalCopy ? null : fileHandle,
    });
    const patched = await patchBook(book.contentHash, (curr) => ({
      ...curr,
      storageMode: nextMode,
      fileName: file.name,
      fileSize: buffer.byteLength,
    }));
    const updated: BookRecord = patched ?? {
      ...book,
      storageMode: nextMode,
      fileName: file.name,
      fileSize: buffer.byteLength,
    };
    return { status: 'relinked', book: updated };
  } finally {
    await destroyPdfDocument(pdf);
  }
}
