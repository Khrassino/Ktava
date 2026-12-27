import type { LinkRecord, PageAnnotationRecord } from '../types/ktava';

interface DirtyPageEntry {
  bookHash: string;
  pageNumber: number;
  revision: number;
  record: PageAnnotationRecord;
}

export interface PageFlushResult {
  savedPages: number[];
  savedRecords: Array<{ pageNumber: number; updatedAt: number }>;
  failedPages: number[];
  remainingDirtyPages: number[];
  error: unknown | null;
}

function pageKey(bookHash: string, pageNumber: number): string {
  return `${bookHash}:${pageNumber}`;
}

/**
 * Gera um timestamp lógico estritamente monotônico em relação à revisão
 * anterior conhecida, evitando que duas edições no mesmo milissegundo
 * tenham a mais recente descartada como antiga.
 */
export function nextLogicalTimestamp(
  previousUpdatedAt = 0,
  now: number = Date.now(),
): number {
  const prev =
    Number.isFinite(previousUpdatedAt) && previousUpdatedAt > 0
      ? previousUpdatedAt
      : 0;
  return Math.max(now, prev + 1);
}

/**
 * Coordenador serializado por revisão para salvamento de PageAnnotationRecord.
 *
 * Resolve:
 * - Caso B1 (lost update): só remove a página da fila dirty se a revisão atual
 *   ainda corresponder exatamente à revisão que acabou de ser persistida.
 * - Escritas fora de ordem: encadeia flushes do mesmo livro em fila serial.
 * - Troca de livro no mesmo slot: mantém o snapshot dirty vinculado ao bookHash.
 * - Falha de escrita: mantém a página suja para nova tentativa e reporta o erro.
 */
export class PageAnnotationSyncQueue {
  private nextRevision = 0;
  private readonly dirty = new Map<string, DirtyPageEntry>();
  private readonly activeFlushByBook = new Map<string, Promise<PageFlushResult>>();

  markDirty(record: PageAnnotationRecord): number {
    this.nextRevision += 1;
    const revision = this.nextRevision;
    const key = pageKey(record.contentHash, record.pageNumber);
    this.dirty.set(key, {
      bookHash: record.contentHash,
      pageNumber: record.pageNumber,
      revision,
      record,
    });
    return revision;
  }

  isDirty(bookHash: string, pageNumber: number): boolean {
    return this.dirty.has(pageKey(bookHash, pageNumber));
  }

  hasDirtyForBook(bookHash: string): boolean {
    for (const entry of this.dirty.values()) {
      if (entry.bookHash === bookHash) return true;
    }
    return false;
  }

  getDirtyPageNumbers(bookHash: string): Set<number> {
    const pages = new Set<number>();
    for (const entry of this.dirty.values()) {
      if (entry.bookHash === bookHash) {
        pages.add(entry.pageNumber);
      }
    }
    return pages;
  }

  getSnapshotForBook(bookHash: string): DirtyPageEntry[] {
    const list: DirtyPageEntry[] = [];
    for (const entry of this.dirty.values()) {
      if (entry.bookHash === bookHash) {
        list.push(entry);
      }
    }
    return list;
  }

  clearBook(bookHash: string): void {
    for (const [key, entry] of this.dirty.entries()) {
      if (entry.bookHash === bookHash) {
        this.dirty.delete(key);
      }
    }
  }

  /**
   * Remove uma página da fila dirty quando uma gravação atômica externa já
   * persistiu uma versão com timestamp lógico igual ou mais recente.
   */
  clearPageIfNotNewer(
    bookHash: string,
    pageNumber: number,
    persistedUpdatedAt: number,
  ): void {
    const key = pageKey(bookHash, pageNumber);
    const entry = this.dirty.get(key);
    if (entry && entry.record.updatedAt <= persistedUpdatedAt) {
      this.dirty.delete(key);
    }
  }

  async flush(
    bookHash: string,
    persist: (
      record: PageAnnotationRecord,
    ) => Promise<void | { applied: boolean }>,
  ): Promise<PageFlushResult> {
    const prev = this.activeFlushByBook.get(bookHash);
    const run = async (): Promise<PageFlushResult> => {
      const batch = this.getSnapshotForBook(bookHash);
      if (batch.length === 0) {
        return {
          savedPages: [],
          savedRecords: [],
          failedPages: [],
          remainingDirtyPages: [],
          error: null,
        };
      }

      const savedPages: number[] = [];
      const savedRecords: Array<{ pageNumber: number; updatedAt: number }> = [];
      const failedPages: number[] = [];
      let firstError: unknown | null = null;

      await Promise.all(
        batch.map(async (entry) => {
          const key = pageKey(entry.bookHash, entry.pageNumber);
          try {
            const res = await persist(entry.record);
            const wasApplied = !res || res.applied !== false;
            if (wasApplied) {
              savedPages.push(entry.pageNumber);
              savedRecords.push({
                pageNumber: entry.pageNumber,
                updatedAt: entry.record.updatedAt,
              });
            }
            const current = this.dirty.get(key);
            if (current && current.revision === entry.revision) {
              this.dirty.delete(key);
            }
          } catch (err) {
            failedPages.push(entry.pageNumber);
            if (firstError === null) {
              firstError = err;
            }
          }
        }),
      );

      return {
        savedPages,
        savedRecords,
        failedPages,
        remainingDirtyPages: Array.from(this.getDirtyPageNumbers(bookHash)),
        error: firstError,
      };
    };

    const nextPromise = prev ? prev.then(run, run) : run();
    this.activeFlushByBook.set(bookHash, nextPromise);
    try {
      return await nextPromise;
    } finally {
      if (this.activeFlushByBook.get(bookHash) === nextPromise) {
        this.activeFlushByBook.delete(bookHash);
      }
    }
  }
}

/**
 * Mescla páginas recém-lidas do IndexedDB sem sobrescrever páginas já presentes
 * em memória, páginas com edições pendentes (dirty) ou páginas cuja leitura falhou.
 * Resolve Caso C e reforça Caso A.
 */
export function mergeLoadedPages(
  currentCache: Record<number, PageAnnotationRecord>,
  loadedPages: Record<number, PageAnnotationRecord>,
  dirtyPageNumbers: ReadonlySet<number>,
  failedPageNumbers: ReadonlySet<number> = new Set(),
): { merged: Record<number, PageAnnotationRecord>; addedAny: boolean } {
  const merged: Record<number, PageAnnotationRecord> = { ...currentCache };
  let addedAny = false;
  for (const [keyStr, record] of Object.entries(loadedPages)) {
    const pageNumber = Number(keyStr);
    if (
      pageNumber in merged ||
      dirtyPageNumbers.has(pageNumber) ||
      failedPageNumbers.has(pageNumber)
    ) {
      continue;
    }
    merged[pageNumber] = record;
    addedAny = true;
  }
  return { merged, addedAny };
}

interface DirtyLinkUpsertEntry {
  link: LinkRecord;
  revision: number;
}

interface DirtyLinkDeleteEntry {
  id: string;
  revision: number;
}

export interface LinkFlushResult {
  savedIds: string[];
  deletedIds: string[];
  failedIds: string[];
  remainingDirtyCount: number;
  error: unknown | null;
}

/**
 * Coordenador serializado por revisão para upsert/delete de LinkRecord.
 *
 * Resolve:
 * - Caso B2 (lost update): só remove da fila dirty se a revisão atual bater
 *   com a revisão persistida.
 * - Corrida save × delete: um saveLink(L) antigo e lento não ressuscita L
 *   após um deleteLink(L) mais recente.
 * - Falha de escrita: mantém a alteração pendente para retry e reporta o erro.
 */
export class WorkspaceLinksSyncQueue {
  private nextRevision = 0;
  private readonly upserts = new Map<string, DirtyLinkUpsertEntry>();
  private readonly deletes = new Map<string, DirtyLinkDeleteEntry>();
  private activeFlush: Promise<LinkFlushResult> | null = null;

  stageUpsert(link: LinkRecord): number {
    this.nextRevision += 1;
    const revision = this.nextRevision;
    this.deletes.delete(link.id);
    this.upserts.set(link.id, { link, revision });
    return revision;
  }

  stageDelete(id: string): number {
    this.nextRevision += 1;
    const revision = this.nextRevision;
    this.upserts.delete(id);
    this.deletes.set(id, { id, revision });
    return revision;
  }

  /**
   * Remove IDs das filas dirty quando uma transação atômica externa já
   * aplicou a exclusão ou criação diretamente no IndexedDB.
   */
  clearIds(ids: Iterable<string>): void {
    for (const id of ids) {
      this.upserts.delete(id);
      this.deletes.delete(id);
    }
  }

  hasDirty(): boolean {
    return this.upserts.size > 0 || this.deletes.size > 0;
  }

  getDirtyCount(): number {
    return this.upserts.size + this.deletes.size;
  }

  isUpsertDirty(id: string): boolean {
    return this.upserts.has(id);
  }

  isDeleteDirty(id: string): boolean {
    return this.deletes.has(id);
  }

  getDirtyUpsertLinks(): LinkRecord[] {
    return Array.from(this.upserts.values(), (entry) => entry.link);
  }

  mergeLoadedLinks(loadedLists: LinkRecord[][]): LinkRecord[] {
    const map = new Map<string, LinkRecord>();
    for (const list of loadedLists) {
      for (const link of list) {
        if (!this.deletes.has(link.id)) {
          map.set(link.id, link);
        }
      }
    }
    for (const entry of this.upserts.values()) {
      if (!this.deletes.has(entry.link.id)) {
        map.set(entry.link.id, entry.link);
      }
    }
    return Array.from(map.values());
  }

  async flush(
    persistUpsert: (link: LinkRecord) => Promise<void>,
    persistDelete: (id: string) => Promise<void>,
  ): Promise<LinkFlushResult> {
    const prev = this.activeFlush;
    const run = async (): Promise<LinkFlushResult> => {
      const upsertBatch = Array.from(this.upserts.values());
      const deleteBatch = Array.from(this.deletes.values());
      if (upsertBatch.length === 0 && deleteBatch.length === 0) {
        return {
          savedIds: [],
          deletedIds: [],
          failedIds: [],
          remainingDirtyCount: 0,
          error: null,
        };
      }

      const savedIds: string[] = [];
      const deletedIds: string[] = [];
      const failedIds: string[] = [];
      let firstError: unknown | null = null;

      await Promise.all([
        ...upsertBatch.map(async (entry) => {
          try {
            await persistUpsert(entry.link);
            savedIds.push(entry.link.id);
            const current = this.upserts.get(entry.link.id);
            if (current && current.revision === entry.revision) {
              this.upserts.delete(entry.link.id);
            }
          } catch (err) {
            failedIds.push(entry.link.id);
            if (firstError === null) firstError = err;
          }
        }),
        ...deleteBatch.map(async (entry) => {
          try {
            await persistDelete(entry.id);
            deletedIds.push(entry.id);
            const current = this.deletes.get(entry.id);
            if (current && current.revision === entry.revision) {
              this.deletes.delete(entry.id);
            }
          } catch (err) {
            failedIds.push(entry.id);
            if (firstError === null) firstError = err;
          }
        }),
      ]);

      return {
        savedIds,
        deletedIds,
        failedIds,
        remainingDirtyCount: this.getDirtyCount(),
        error: firstError,
      };
    };

    const nextPromise = prev ? prev.then(run, run) : run();
    this.activeFlush = nextPromise;
    try {
      return await nextPromise;
    } finally {
      if (this.activeFlush === nextPromise) {
        this.activeFlush = null;
      }
    }
  }
}
