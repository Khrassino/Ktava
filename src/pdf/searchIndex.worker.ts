import * as pdfjsLib from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  assemblePdfTextItems,
  isRtlText,
  normalizeForSearch,
  type PdfRawTextItem,
} from '../core/textNormalization';
import type { SearchIndexPageRecord } from '../types/ktava';

pdfjsLib.GlobalWorkerOptions.workerSrc =
  typeof self !== 'undefined' && self.location
    ? new URL('/pdfjs/pdf.worker.min.mjs', self.location.href).href
    : '/pdfjs/pdf.worker.min.mjs';

export type SearchWorkerRequest =
  | {
      type: 'index-book';
      jobId: number;
      contentHash: string;
      buffer: ArrayBuffer;
      missingPages: number[];
    }
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'cancel'; jobId?: number };

export type SearchWorkerResponse =
  | {
      type: 'batch';
      jobId: number;
      contentHash: string;
      records: SearchIndexPageRecord[];
    }
  | {
      type: 'complete';
      jobId: number;
      contentHash: string;
    }
  | {
      type: 'error';
      jobId: number;
      contentHash: string;
      message: string;
    };

let currentJobId = 0;
let isPaused = false;
let resumeResolvers: Array<() => void> = [];

function waitWhilePaused(jobId: number): Promise<boolean> {
  if (currentJobId !== jobId) return Promise.resolve(false);
  if (!isPaused) return Promise.resolve(true);
  return new Promise<boolean>((resolve) => {
    resumeResolvers.push(() => {
      resolve(currentJobId === jobId);
    });
  });
}

function flushResumeWaiters() {
  const pending = resumeResolvers;
  resumeResolvers = [];
  for (const fn of pending) {
    fn();
  }
}

async function runIndexJob(params: {
  jobId: number;
  contentHash: string;
  buffer: ArrayBuffer;
  missingPages: number[];
}) {
  const { jobId, contentHash, buffer, missingPages } = params;
  let pdf: PDFDocumentProxy | null = null;
  let loadingTask: ReturnType<typeof pdfjsLib.getDocument> | null = null;
  let batch: SearchIndexPageRecord[] = [];
  const BATCH_SIZE = 6;

  try {
    const origin =
      typeof self !== 'undefined' && self.location ? self.location.href : '';
    const cMapUrl = origin
      ? new URL('/pdfjs/cmaps/', origin).href
      : '/pdfjs/cmaps/';
    const standardFontDataUrl = origin
      ? new URL('/pdfjs/standard_fonts/', origin).href
      : '/pdfjs/standard_fonts/';

    loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(buffer),
      cMapUrl,
      cMapPacked: true,
      standardFontDataUrl,
      useSystemFonts: true,
      verbosity: pdfjsLib.VerbosityLevel.ERRORS,
      disableWorkerRendering: true,
    });
    pdf = await loadingTask.promise;

    for (const pageNum of missingPages) {
      if (currentJobId !== jobId) break;
      const canContinue = await waitWhilePaused(jobId);
      if (!canContinue || currentJobId !== jobId) break;

      const page = await pdf.getPage(pageNum);
      try {
        const content = await page.getTextContent();
        const rawText = assemblePdfTextItems(
          content.items as PdfRawTextItem[],
        );
        const normalizedText = rawText ? normalizeForSearch(rawText) : '';
        const isRtl = rawText ? isRtlText(rawText) : false;

        batch.push({
          contentHash,
          pageNumber: pageNum,
          rawText,
          normalizedText,
          isRtl,
        });
      } finally {
        try {
          page.cleanup();
        } catch {
          // Limpeza opcional
        }
      }

      if (batch.length >= BATCH_SIZE) {
        self.postMessage({
          type: 'batch',
          jobId,
          contentHash,
          records: batch,
        } satisfies SearchWorkerResponse);
        batch = [];
        // Cede controle ao event loop para processar mensagens de pause/cancel imediatamente
        await new Promise((r) => setTimeout(r, 4));
      }
    }

    if (batch.length > 0 && currentJobId === jobId) {
      self.postMessage({
        type: 'batch',
        jobId,
        contentHash,
        records: batch,
      } satisfies SearchWorkerResponse);
      batch = [];
    }

    if (currentJobId === jobId) {
      self.postMessage({
        type: 'complete',
        jobId,
        contentHash,
      } satisfies SearchWorkerResponse);
    }
  } catch (err) {
    if (currentJobId === jobId) {
      self.postMessage({
        type: 'error',
        jobId,
        contentHash,
        message:
          err instanceof Error
            ? err.message
            : 'Falha ao indexar texto do PDF.',
      } satisfies SearchWorkerResponse);
    }
  } finally {
    if (loadingTask) {
      try {
        await loadingTask.destroy();
      } catch {
        // Se a tarefa já falhou ou foi encerrada, tenta liberar o proxy.
        if (pdf) {
          try {
            await pdf.cleanup();
          } catch {
            // Ignora
          }
        }
      }
    }
  }
}

self.onmessage = (event: MessageEvent<SearchWorkerRequest>) => {
  const msg = event.data;
  if (!msg) return;

  if (msg.type === 'pause') {
    isPaused = true;
    return;
  }

  if (msg.type === 'resume') {
    isPaused = false;
    flushResumeWaiters();
    return;
  }

  if (msg.type === 'cancel') {
    if (msg.jobId === undefined || msg.jobId === currentJobId) {
      currentJobId++;
      flushResumeWaiters();
    }
    return;
  }

  if (msg.type === 'index-book') {
    currentJobId = msg.jobId;
    void runIndexJob({
      jobId: msg.jobId,
      contentHash: msg.contentHash,
      buffer: msg.buffer,
      missingPages: msg.missingPages,
    });
  }
};
