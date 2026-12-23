import { cleanBookTitleFromFileName, computeFileSha256 } from '../core/hash';
import {
  destroyPdfDocument,
  generateSmartBookCover,
  openPdfDocument,
} from '../pdf/pdfEngine';
import type { BookRecord, NotebookVariant } from '../types/ktava';
import {
  saveBook,
  storePdfBinaryOrHandle,
  updateFileHandleForBook,
} from './db';

export interface ImportInput {
  file: File;
  fileHandle?: FileSystemFileHandle | null;
  notebookVariant?: NotebookVariant;
}

export interface ImportOutcome {
  book: BookRecord;
  alreadyExisted: boolean;
}

export async function tryOpenFilePickerHandles(): Promise<ImportInput[] | null> {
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
      multiple: true,
      types: [
        {
          description: 'Documentos PDF',
          accept: { 'application/pdf': ['.pdf'] },
        },
      ],
    });
    const results: ImportInput[] = [];
    for (const handle of handles) {
      const file = await handle.getFile();
      results.push({ file, fileHandle: handle });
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
    const file = handle ? await handle.getFile() : item.getAsFile();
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
  const { file, fileHandle, notebookVariant } = input;
  const buffer = await file.arrayBuffer();
  const contentHash = await computeFileSha256(buffer);

  const existing = existingBooks.find((b) => b.contentHash === contentHash);
  if (existing) {
    if (fileHandle) {
      await updateFileHandleForBook(contentHash, fileHandle);
    }
    return { book: existing, alreadyExisted: true };
  }

  if (buffer.byteLength === 0) {
    throw new Error('O arquivo PDF selecionado está vazio (0 bytes).');
  }

  const pdf = await openPdfDocument(buffer.slice(0));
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
    const storageMode = await storePdfBinaryOrHandle({
      contentHash,
      buffer,
      fileHandle,
    });

    const book: BookRecord = {
      contentHash,
      title: title || 'Documento sem título',
      ...(author ? { author } : {}),
      fileName: file.name,
      fileSize: file.size,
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
      storageMode,
      readingState: {
        currentPage: 1,
        scrollTopRatio: 0,
        zoom: 1,
        zoomMode: 'fit-width',
        rotation: 0,
        viewMode: 'continuous',
      },
    };

    await saveBook(book);
    return { book, alreadyExisted: false };
  } finally {
    await destroyPdfDocument(pdf);
  }
}
