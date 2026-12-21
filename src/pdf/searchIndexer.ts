import {
  loadBookIndexedPageNumbers,
  loadBookSearchIndex,
  loadPdfBuffer,
  saveSearchIndexPages,
} from '../storage/db';
import type { BookRecord } from '../types/ktava';
import type {
  SearchWorkerRequest,
  SearchWorkerResponse,
} from './searchIndex.worker';

export type IndexerPauseReason = 'writing' | 'scrolling' | 'manual' | null;

export interface BookIndexProgress {
  contentHash: string;
  indexedPages: number;
  totalPages: number;
  scannedPages: number;
  done: boolean;
}

export interface SearchIndexerSnapshot {
  state: 'idle' | 'indexing' | 'paused' | 'done' | 'error';
  pauseReason: IndexerPauseReason;
  activeBookHash: string | null;
  queueLength: number;
  byBook: Record<string, BookIndexProgress>;
  lastError: string | null;
}

type IndexerListener = (snapshot: SearchIndexerSnapshot) => void;

class BackgroundSearchIndexer {
  private worker: Worker | null = null;
  private listeners = new Set<IndexerListener>();
  private queue: BookRecord[] = [];
  private activeBook: BookRecord | null = null;
  private activeJobId = 0;
  private isProcessing = false;
  private lastError: string | null = null;

  private byBook: Record<string, BookIndexProgress> = {};
  private manualPause = false;
  private writingHold = false;
  private transientHoldTimers = new Map<'writing' | 'scrolling', number>();
  private resumeWaiters: Array<() => void> = [];
  private activeJobResolver: (() => void) | null = null;
  private idleTerminateTimer: number | null = null;

  private clearIdleTerminateTimer() {
    if (this.idleTerminateTimer !== null) {
      window.clearTimeout(this.idleTerminateTimer);
      this.idleTerminateTimer = null;
    }
  }

  private scheduleIdleTerminate() {
    this.clearIdleTerminateTimer();
    if (!this.worker || this.isProcessing || this.queue.length > 0) return;
    this.idleTerminateTimer = window.setTimeout(() => {
      this.idleTerminateTimer = null;
      if (!this.isProcessing && this.queue.length === 0 && !this.activeBook && this.worker) {
        this.worker.terminate();
        this.worker = null;
      }
    }, 1500);
  }

  private getPauseReason(): IndexerPauseReason {
    if (this.manualPause) return 'manual';
    if (this.writingHold || this.transientHoldTimers.has('writing')) {
      return 'writing';
    }
    if (this.transientHoldTimers.has('scrolling')) {
      return 'scrolling';
    }
    return null;
  }

  private getEffectiveState(): SearchIndexerSnapshot['state'] {
    if (this.getPauseReason() && (this.isProcessing || this.queue.length > 0)) {
      return 'paused';
    }
    if (this.isProcessing || this.activeBook) return 'indexing';
    if (this.lastError && Object.keys(this.byBook).length === 0) return 'error';
    const values = Object.values(this.byBook);
    if (values.length > 0 && values.every((b) => b.done)) return 'done';
    return 'idle';
  }

  public getSnapshot(): SearchIndexerSnapshot {
    return {
      state: this.getEffectiveState(),
      pauseReason: this.getPauseReason(),
      activeBookHash: this.activeBook?.contentHash ?? null,
      queueLength: this.queue.length,
      byBook: { ...this.byBook },
      lastError: this.lastError,
    };
  }

  public subscribe(listener: IndexerListener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit() {
    const snap = this.getSnapshot();
    for (const l of this.listeners) {
      l(snap);
    }
  }

  private ensureWorker(): Worker | null {
    this.clearIdleTerminateTimer();
    if (typeof Worker === 'undefined') return null;
    if (this.worker) return this.worker;
    try {
      const worker = new Worker(
        new URL('./searchIndex.worker.ts', import.meta.url),
        { type: 'module' },
      );
      worker.onmessage = (event: MessageEvent<SearchWorkerResponse>) => {
        void this.handleWorkerMessage(event.data);
      };
      worker.onerror = () => {
        this.lastError = 'Falha no processo em segundo plano.';
        this.finishActiveJob();
      };
      this.worker = worker;
      return worker;
    } catch {
      return null;
    }
  }

  private postToWorker(msg: SearchWorkerRequest, transfer?: Transferable[]) {
    if (!this.worker) return;
    if (transfer && transfer.length > 0) {
      this.worker.postMessage(msg, transfer);
    } else {
      this.worker.postMessage(msg);
    }
  }

  private syncWorkerPauseState() {
    const paused = this.getPauseReason() !== null;
    this.postToWorker({ type: paused ? 'pause' : 'resume' });
    if (!paused) {
      const pending = this.resumeWaiters;
      this.resumeWaiters = [];
      for (const fn of pending) fn();
    }
    this.emit();
  }

  public pauseForActivity(
    reason: 'writing' | 'scrolling',
    holdMs = 850,
  ): void {
    const prev = this.transientHoldTimers.get(reason);
    if (prev !== undefined) {
      window.clearTimeout(prev);
    }
    const timer = window.setTimeout(() => {
      this.transientHoldTimers.delete(reason);
      this.syncWorkerPauseState();
    }, holdMs);
    this.transientHoldTimers.set(reason, timer);
    this.syncWorkerPauseState();
  }

  public setWritingHold(active: boolean): void {
    if (this.writingHold === active) return;
    this.writingHold = active;
    this.syncWorkerPauseState();
  }

  public setManualPause(paused: boolean): void {
    this.manualPause = paused;
    this.syncWorkerPauseState();
  }

  public async refreshBookStats(books: BookRecord[]): Promise<void> {
    for (const book of books) {
      if (book.pageCount <= 0) continue;
      try {
        const records = await loadBookSearchIndex(book.contentHash);
        const totalPages = book.pageCount;
        const indexedPages = Math.min(totalPages, records.length);
        const scannedPages = records.filter(
          (r) => r.rawText.trim().length === 0,
        ).length;
        this.byBook[book.contentHash] = {
          contentHash: book.contentHash,
          indexedPages,
          totalPages,
          scannedPages,
          done: indexedPages >= totalPages,
        };
      } catch {
        // Ignora erro pontual de leitura
      }
    }
    this.emit();
  }

  public enqueueBooks(
    books: BookRecord[],
    priorityBookHash?: string | null,
  ): void {
    if (books.length === 0) return;

    const validBooks = books.filter((b) => b.pageCount > 0);
    const ordered = [...validBooks].sort((a, b) => {
      if (priorityBookHash) {
        if (a.contentHash === priorityBookHash) return -1;
        if (b.contentHash === priorityBookHash) return 1;
      }
      return (b.lastReadAt ?? 0) - (a.lastReadAt ?? 0);
    });

    const activeHash = this.activeBook?.contentHash ?? null;
    const queuedHashes = new Set(this.queue.map((b) => b.contentHash));

    for (const b of ordered) {
      if (!this.byBook[b.contentHash]) {
        this.byBook[b.contentHash] = {
          contentHash: b.contentHash,
          indexedPages: 0,
          totalPages: b.pageCount,
          scannedPages: 0,
          done: false,
        };
      }
      if (b.contentHash === activeHash) continue;
      if (this.byBook[b.contentHash]?.done) continue;
      if (!queuedHashes.has(b.contentHash)) {
        this.queue.push(b);
        queuedHashes.add(b.contentHash);
      }
    }

    // Move livro prioritário para o início da fila caso ainda esteja aguardando
    if (priorityBookHash && activeHash !== priorityBookHash) {
      const idx = this.queue.findIndex(
        (b) => b.contentHash === priorityBookHash,
      );
      if (idx > 0) {
        const [item] = this.queue.splice(idx, 1);
        this.queue.unshift(item);
      }
    }

    this.emit();
    if (!this.isProcessing) {
      void this.processQueue();
    }
  }

  private waitUntilUnpaused(): Promise<void> {
    if (this.getPauseReason() === null) return Promise.resolve();
    return new Promise((resolve) => {
      this.resumeWaiters.push(resolve);
    });
  }

  private async processQueue(): Promise<void> {
    if (this.isProcessing) return;
    this.isProcessing = true;
    this.emit();

    try {
      while (this.queue.length > 0) {
        await this.waitUntilUnpaused();
        const nextBook = this.queue.shift();
        if (!nextBook) continue;

        const existingSet = await loadBookIndexedPageNumbers(
          nextBook.contentHash,
        );
        const missingPages: number[] = [];
        for (let p = 1; p <= nextBook.pageCount; p++) {
          if (!existingSet.has(p)) missingPages.push(p);
        }

        if (missingPages.length === 0) {
          const allRecords = await loadBookSearchIndex(nextBook.contentHash);
          this.byBook[nextBook.contentHash] = {
            contentHash: nextBook.contentHash,
            indexedPages: nextBook.pageCount,
            totalPages: nextBook.pageCount,
            scannedPages: allRecords.filter(
              (r) => r.rawText.trim().length === 0,
            ).length,
            done: true,
          };
          this.emit();
          continue;
        }

        const loaded = await loadPdfBuffer(nextBook);
        if (!loaded.buffer) {
          // Arquivo vinculado ainda sem permissão nesta sessão ou movido: pula sem bloquear fila
          continue;
        }

        const worker = this.ensureWorker();
        if (!worker) {
          this.lastError = 'Web Worker indisponível neste navegador.';
          break;
        }

        const prevRecords = await loadBookSearchIndex(nextBook.contentHash);
        this.byBook[nextBook.contentHash] = {
          contentHash: nextBook.contentHash,
          indexedPages: prevRecords.length,
          totalPages: nextBook.pageCount,
          scannedPages: prevRecords.filter(
            (r) => r.rawText.trim().length === 0,
          ).length,
          done: false,
        };

        this.activeBook = nextBook;
        this.activeJobId++;
        const jobId = this.activeJobId;
        this.lastError = null;
        this.emit();

        if (this.getPauseReason() !== null) {
          this.postToWorker({ type: 'pause' });
        }

        const copyBuffer = loaded.buffer.slice(0);
        await new Promise<void>((resolve) => {
          this.activeJobResolver = resolve;
          this.postToWorker(
            {
              type: 'index-book',
              jobId,
              contentHash: nextBook.contentHash,
              buffer: copyBuffer,
              missingPages,
            },
            [copyBuffer],
          );
        });
      }
    } finally {
      this.activeBook = null;
      this.isProcessing = false;
      this.emit();
      this.scheduleIdleTerminate();
    }
  }

  private async handleWorkerMessage(msg: SearchWorkerResponse): Promise<void> {
    if (!msg || msg.jobId !== this.activeJobId) return;

    if (msg.type === 'batch') {
      try {
        await saveSearchIndexPages(msg.records);
        const cur = this.byBook[msg.contentHash] ?? {
          contentHash: msg.contentHash,
          indexedPages: 0,
          totalPages: this.activeBook?.pageCount ?? msg.records.length,
          scannedPages: 0,
          done: false,
        };
        const emptyInBatch = msg.records.filter(
          (r) => r.rawText.trim().length === 0,
        ).length;
        const nextIndexed = Math.min(
          cur.totalPages,
          cur.indexedPages + msg.records.length,
        );
        this.byBook[msg.contentHash] = {
          ...cur,
          indexedPages: nextIndexed,
          scannedPages: cur.scannedPages + emptyInBatch,
          done: nextIndexed >= cur.totalPages,
        };
        this.emit();
      } catch {
        // Segue fila mesmo se uma página falhar ao salvar
      }
      return;
    }

    if (msg.type === 'complete') {
      const cur = this.byBook[msg.contentHash];
      if (cur) {
        this.byBook[msg.contentHash] = {
          ...cur,
          indexedPages: cur.totalPages,
          done: true,
        };
      }
      this.finishActiveJob();
      return;
    }

    if (msg.type === 'error') {
      this.lastError = msg.message;
      this.finishActiveJob();
    }
  }

  private finishActiveJob() {
    const resolve = this.activeJobResolver;
    this.activeJobResolver = null;
    this.activeBook = null;
    this.emit();
    resolve?.();
  }
}

export const searchIndexer = new BackgroundSearchIndexer();
