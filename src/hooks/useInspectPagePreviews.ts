import { useEffect, useRef, useState } from 'react';
import {
  destroyPdfDocument,
  openPdfDocument,
  renderPdfPageToCanvas,
} from '../pdf/pdfEngine';
import { loadPdfBuffer } from '../storage/db';
import type { BookRecord } from '../types/ktava';

const DEFAULT_APPEARANCE = {
  mode: 'original' as const,
  preserveImagesInDark: true,
  brightness: 100,
  contrast: 100,
};

export interface InspectPagePreviewState {
  pages: Record<number, string>;
  loading: boolean;
  unavailable: boolean;
}

/**
 * Renderiza sob demanda até `maxPages` páginas reais do PDF quando o usuário
 * clica para abrir e folhear a pré-visualização na janela de inspeção.
 */
export function useInspectPagePreviews(
  book: BookRecord | null,
  enabled: boolean,
  maxPages: number,
): InspectPagePreviewState {
  const cacheRef = useRef<Record<string, Record<number, string>>>({});
  const [state, setState] = useState<InspectPagePreviewState>({
    pages: {},
    loading: false,
    unavailable: false,
  });

  useEffect(() => {
    if (!book) {
      setState({ pages: {}, loading: false, unavailable: false });
      return;
    }

    const cached = cacheRef.current[book.contentHash] ?? {};
    const initialPages: Record<number, string> = { ...cached };
    if (book.coverDataUrl && !initialPages[1]) {
      initialPages[1] = book.coverDataUrl;
    }

    if (!enabled || maxPages < 2) {
      setState({ pages: initialPages, loading: false, unavailable: false });
      return;
    }

    const allCached = Array.from({ length: maxPages }, (_, idx) => idx + 1).every(
      (pageNum) => Boolean(initialPages[pageNum]),
    );
    if (allCached) {
      setState({ pages: initialPages, loading: false, unavailable: false });
      return;
    }

    const controller = new AbortController();
    let pdf: Awaited<ReturnType<typeof openPdfDocument>> | null = null;

    setState({ pages: initialPages, loading: true, unavailable: false });

    const run = async () => {
      try {
        const loaded = await loadPdfBuffer(book);
        if (controller.signal.aborted) return;
        if (!loaded.buffer) {
          setState({
            pages: initialPages,
            loading: false,
            unavailable: true,
          });
          return;
        }

        pdf = await openPdfDocument(loaded.buffer, controller.signal);
        if (controller.signal.aborted) return;

        const targetCount = Math.min(maxPages, pdf.numPages);
        const nextPages: Record<number, string> = { ...initialPages };
        const offscreen = document.createElement('canvas');

        for (let pageNum = 1; pageNum <= targetCount; pageNum++) {
          if (controller.signal.aborted) return;
          if (cached[pageNum]) continue;

          const pdfPage = await pdf.getPage(pageNum);
          if (controller.signal.aborted) return;
          const baseVp = pdfPage.getViewport({ scale: 1 });
          const targetWidth = 440;
          const scale = Math.max(0.5, Math.min(2.2, targetWidth / Math.max(1, baseVp.width)));

          await renderPdfPageToCanvas({
            pdf,
            pageNumber: pageNum,
            targetCanvas: offscreen,
            scale,
            rotation: 0,
            appearance: DEFAULT_APPEARANCE,
            signal: controller.signal,
          });
          if (controller.signal.aborted) return;

          nextPages[pageNum] = offscreen.toDataURL('image/jpeg', 0.86);
          cacheRef.current[book.contentHash] = { ...nextPages };
          setState({
            pages: { ...nextPages },
            loading: pageNum < targetCount,
            unavailable: false,
          });
        }

        setState({
          pages: { ...nextPages },
          loading: false,
          unavailable: false,
        });
      } catch {
        if (!controller.signal.aborted) {
          setState({
            pages: initialPages,
            loading: false,
            unavailable: true,
          });
        }
      } finally {
        if (pdf) {
          void destroyPdfDocument(pdf);
        }
      }
    };

    void run();

    return () => {
      controller.abort();
      if (pdf) {
        void destroyPdfDocument(pdf);
      }
    };
  }, [book, enabled, maxPages]);

  return state;
}
