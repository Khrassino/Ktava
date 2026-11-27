import React, { useEffect, useRef } from 'react';
import { getPageSurfaceBackground } from '../core/themes';
import { renderPdfPageToCanvas, type PdfDocument } from '../pdf/pdfEngine';
import type { PageAppearanceConfig } from '../types/ktava';

interface PdfPageCanvasProps {
  pdf: PdfDocument;
  pageNumber: number;
  widthPx: number;
  heightPx: number;
  scale: number;
  rotation: number;
  appearance: PageAppearanceConfig;
  shouldRender: boolean;
}

export const PdfPageCanvas: React.FC<PdfPageCanvasProps> = ({
  pdf,
  pageNumber,
  widthPx,
  heightPx,
  scale,
  rotation,
  appearance,
  shouldRender,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastRenderedScaleRef = useRef<number | null>(null);
  const lastNonScaleKeyRef = useRef<string>('');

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

  const bg = getPageSurfaceBackground(appearance.mode);

  return (
    <div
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
    </div>
  );
};
