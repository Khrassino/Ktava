import React, { useEffect, useMemo, useRef, useState } from 'react';
import { getPageSurfaceBackground } from '../core/themes';
import { findMatchingTextRunIndices } from '../core/textNormalization';
import {
  getPageTextRuns,
  renderPdfPageToCanvas,
  type PdfDocument,
  type PdfTextRun,
} from '../pdf/pdfEngine';
import type { PageAppearanceConfig } from '../types/ktava';

export interface PdfTextSelectionPayload {
  pageNumber: number;
  text: string;
  pageRelRect: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
}

interface PdfPageCanvasProps {
  pdf: PdfDocument;
  pageNumber: number;
  widthPx: number;
  heightPx: number;
  scale: number;
  rotation: number;
  appearance: PageAppearanceConfig;
  shouldRender: boolean;
  selectableText?: boolean;
  searchQuery?: string;
  onTextSelection?: (selection: PdfTextSelectionPayload | null) => void;
}

export const PdfPageCanvas: React.FC<PdfPageCanvasProps> = React.memo(({
  pdf,
  pageNumber,
  widthPx,
  heightPx,
  scale,
  rotation,
  appearance,
  shouldRender,
  selectableText = false,
  searchQuery = '',
  onTextSelection,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastRenderedScaleRef = useRef<number | null>(null);
  const lastNonScaleKeyRef = useRef<string>('');
  const [textRuns, setTextRuns] = useState<PdfTextRun[]>([]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    if (!shouldRender) {
      // Libera memória de vídeo/RAM das páginas distantes do viewport
      canvas.width = 0;
      canvas.height = 0;
      lastRenderedScaleRef.current = null;
      return;
    }

    const nonScaleKey = `${pageNumber}|${rotation}|${appearance.mode}|${appearance.preserveImagesInDark}|${appearance.brightness}|${appearance.contrast}`;
    const isScaleOnlyChange =
      lastRenderedScaleRef.current !== null &&
      lastNonScaleKeyRef.current === nonScaleKey &&
      lastRenderedScaleRef.current !== scale;

    const controller = new AbortController();
    const runRender = () => {
      if (controller.signal.aborted) return;
      lastNonScaleKeyRef.current = nonScaleKey;
      lastRenderedScaleRef.current = scale;
      void renderPdfPageToCanvas({
        pdf,
        pageNumber,
        targetCanvas: canvas,
        scale,
        rotation,
        appearance,
        signal: controller.signal,
      }).catch(() => {
        // Cancelamentos de rolagem rápida são esperados
      });
    };

    const timer = isScaleOnlyChange
      ? window.setTimeout(runRender, 100)
      : null;
    if (timer === null) {
      runRender();
    }

    return () => {
      if (timer !== null) {
        window.clearTimeout(timer);
      }
      controller.abort();
      // Libera buffer gráfico de vídeo/RAM ao sair do viewport ou desmontar
      canvas.width = 0;
      canvas.height = 0;
      lastRenderedScaleRef.current = null;
    };
  }, [
    pdf,
    pageNumber,
    scale,
    rotation,
    appearance.mode,
    appearance.preserveImagesInDark,
    appearance.brightness,
    appearance.contrast,
    shouldRender,
  ]);

  const trimmedSearch = searchQuery.trim();
  const needsTextRuns =
    shouldRender && (selectableText || trimmedSearch.length > 0);

  useEffect(() => {
    if (!needsTextRuns) {
      setTextRuns([]);
      return;
    }
    const controller = new AbortController();
    void getPageTextRuns({
      pdf,
      pageNumber,
      rotation,
      signal: controller.signal,
    })
      .then((runs) => {
        if (!controller.signal.aborted) {
          setTextRuns(runs);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setTextRuns([]);
        }
      });
    return () => {
      controller.abort();
    };
  }, [pdf, pageNumber, rotation, needsTextRuns]);

  const searchMatchRuns = useMemo(() => {
    if (!trimmedSearch || textRuns.length === 0) return [];
    const hitIndices = findMatchingTextRunIndices(textRuns, trimmedSearch);
    return hitIndices.map((idx) => textRuns[idx]).filter(Boolean);
  }, [trimmedSearch, textRuns]);

  const handleTextMouseUp = () => {
    if (!selectableText || !onTextSelection || !containerRef.current) return;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) {
      return;
    }
    const text = sel.toString().replace(/\s+/g, ' ').trim();
    if (!text) return;

    const range = sel.getRangeAt(0);
    if (!containerRef.current.contains(range.commonAncestorContainer)) {
      return;
    }

    const containerRect = containerRef.current.getBoundingClientRect();
    const selRect = range.getBoundingClientRect();
    if (containerRect.width <= 0 || containerRect.height <= 0) return;

    const x = Math.max(
      0,
      Math.min(0.98, (selRect.left - containerRect.left) / containerRect.width),
    );
    const y = Math.max(
      0,
      Math.min(0.98, (selRect.top - containerRect.top) / containerRect.height),
    );
    const width = Math.max(
      0.03,
      Math.min(1 - x, selRect.width / containerRect.width),
    );
    const height = Math.max(
      0.02,
      Math.min(1 - y, selRect.height / containerRect.height),
    );

    onTextSelection({
      pageNumber,
      text,
      pageRelRect: { x, y, width, height },
    });
  };

  const bg = getPageSurfaceBackground(appearance.mode);

  return (
    <div
      ref={containerRef}
      data-page-number={pageNumber}
      className="relative mx-auto overflow-hidden rounded-sm border shadow-sm"
      style={{
        width: `${Math.max(1, Math.floor(widthPx))}px`,
        height: `${Math.max(1, Math.floor(heightPx))}px`,
        backgroundColor: bg,
        borderColor: 'var(--kt-border)',
      }}
    >
      {shouldRender && (
        <canvas
          ref={canvasRef}
          aria-label={`Página ${pageNumber}`}
          className="block h-full w-full"
        />
      )}

      {/* Destaques de pesquisa sob demanda */}
      {shouldRender && searchMatchRuns.length > 0 && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-12"
        >
          {searchMatchRuns.map((run, idx) => (
            <div
              key={`${pageNumber}-sr-${idx}`}
              data-testid={`search-match-${pageNumber}`}
              className="absolute rounded-[2px]"
              style={{
                left: `${run.xRatio * 100}%`,
                top: `${run.yTopRatio * 100}%`,
                width: `${run.widthRatio * 100}%`,
                height: `${run.heightRatio * 100}%`,
                backgroundColor: 'rgba(245, 158, 11, 0.34)',
                outline: '1px solid rgba(217, 119, 6, 0.65)',
              }}
            />
          ))}
        </div>
      )}

      {/* Camada transparente selecionável (ativa na CONSULTA e fora de ferramentas de desenho) */}
      {shouldRender && selectableText && textRuns.length > 0 && (
        <div
          data-testid={`pdf-text-layer-${pageNumber}`}
          onMouseUp={handleTextMouseUp}
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute inset-0 z-15 select-text cursor-text overflow-hidden"
        >
          {textRuns.map((run, idx) => (
            <span
              key={`${pageNumber}-tr-${idx}`}
              style={{
                position: 'absolute',
                left: `${run.xRatio * 100}%`,
                top: `${run.yTopRatio * 100}%`,
                width: `${run.widthRatio * 100}%`,
                height: `${run.heightRatio * 100}%`,
                fontSize: `${Math.max(6, run.heightRatio * heightPx * 0.85)}px`,
                lineHeight: 1,
                color: 'transparent',
                whiteSpace: 'pre',
                userSelect: 'text',
              }}
            >
              {run.str}
            </span>
          ))}
        </div>
      )}
    </div>
  );
});
PdfPageCanvas.displayName = 'PdfPageCanvas';
