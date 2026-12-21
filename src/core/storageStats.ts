import type { BookRecord } from '../types/ktava';

export interface BookStorageBreakdown {
  contentHash: string;
  title: string;
  storageMode: BookRecord['storageMode'];
  pdfBytes: number;
  annotationsBytes: number;
  assetsBytes: number;
  searchIndexBytes: number;
  totalBytes: number;
  annotatedPagesCount: number;
  indexedPagesCount: number;
}

export interface StorageOverviewReport {
  persisted: boolean | null;
  quotaBytes: number | null;
  usageBytes: number | null;
  cacheStorageBytes: number;
  searchIndexTotalBytes: number;
  userDataTotalBytes: number;
  books: BookStorageBreakdown[];
}

export function formatBytesPtBr(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1).replace('.', ',')} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(mb >= 100 ? 0 : 1).replace('.', ',')} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2).replace('.', ',')} GB`;
}

export function estimateJsonBytes(value: unknown): number {
  try {
    const json = JSON.stringify(value);
    return new TextEncoder().encode(json).byteLength;
  } catch {
    return 0;
  }
}

export function aggregateBookStorageBreakdowns(params: {
  books: BookRecord[];
  pdfBytesByBook: Record<string, number>;
  annotationStatsByBook: Record<string, { bytes: number; pagesCount: number }>;
  assetBytesByBook: Record<string, number>;
  searchStatsByBook: Record<string, { bytes: number; pagesCount: number }>;
}): BookStorageBreakdown[] {
  const {
    books,
    pdfBytesByBook,
    annotationStatsByBook,
    assetBytesByBook,
    searchStatsByBook,
  } = params;

  const rows: BookStorageBreakdown[] = books.map((book) => {
    const pdfBytes = Math.max(0, pdfBytesByBook[book.contentHash] ?? 0);
    const annStat = annotationStatsByBook[book.contentHash];
    const annotationsBytes = Math.max(0, annStat?.bytes ?? 0);
    const assetsBytes = Math.max(0, assetBytesByBook[book.contentHash] ?? 0);
    const searchStat = searchStatsByBook[book.contentHash];
    const searchIndexBytes = Math.max(0, searchStat?.bytes ?? 0);
    const totalBytes = pdfBytes + annotationsBytes + assetsBytes + searchIndexBytes;

    return {
      contentHash: book.contentHash,
      title: book.title,
      storageMode: book.storageMode,
      pdfBytes,
      annotationsBytes,
      assetsBytes,
      searchIndexBytes,
      totalBytes,
      annotatedPagesCount: annStat?.pagesCount ?? 0,
      indexedPagesCount: searchStat?.pagesCount ?? 0,
    };
  });

  rows.sort((a, b) => b.totalBytes - a.totalBytes || a.title.localeCompare(b.title, 'pt-BR'));
  return rows;
}
