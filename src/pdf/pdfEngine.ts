import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist';
import { computePageCanvasFilter } from '../core/themes';
import { isPixelDataBlank } from '../core/hash';
import type { PageAppearanceConfig } from '../types/ktava';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export type PdfDocument = PDFDocumentProxy;

export async function openPdfDocument(buffer: ArrayBuffer): Promise<PDFDocumentProxy> {
  const copy = new Uint8Array(buffer.slice(0));
  const loadingTask = pdfjsLib.getDocument({
    data: copy,
    cMapUrl: '/pdfjs/cmaps/',
    cMapPacked: true,
    standardFontDataUrl: '/pdfjs/standard_fonts/',
    useSystemFonts: true,
  });
  return await loadingTask.promise;
}

export async function destroyPdfDocument(pdf: PDFDocumentProxy): Promise<void> {
  try {
    await pdf.cleanup();
  } catch {
    // Limpeza opcional
  }
  try {
    const maybeDestroy = (pdf as unknown as { destroy?: () => Promise<void> }).destroy;
    if (typeof maybeDestroy === 'function') {
      await maybeDestroy.call(pdf);
    }
  } catch {
    // Documento já encerrado
  }
}

interface ImageBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

function multiplyAffine(m1: number[], m2: number[]): number[] {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function transformPoint(x: number, y: number, m: number[]): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

/**
 * Extrai retângulos de imagens embutidas na página para preservar suas cores
 * originais durante os modos escuros (quando não se trata de página inteira escaneada).
 */
async function extractEmbeddedImageBoxes(
  page: PDFPageProxy,
  viewportTransform: number[],
  canvasWidth: number,
  canvasHeight: number,
): Promise<ImageBox[]> {
  try {
    const opList = await page.getOperatorList();
    const { OPS } = pdfjsLib;
    const stack: number[][] = [];
    let ctm: number[] = [1, 0, 0, 1, 0, 0];
    const boxes: ImageBox[] = [];
    const totalArea = canvasWidth * canvasHeight;

    for (let i = 0; i < opList.fnArray.length; i++) {
      const fn = opList.fnArray[i];
      const args = opList.argsArray[i];

      if (fn === OPS.save) {
        stack.push([...ctm]);
      } else if (fn === OPS.restore) {
        ctm = stack.pop() ?? [1, 0, 0, 1, 0, 0];
      } else if (fn === OPS.transform && Array.isArray(args) && args.length >= 6) {
        ctm = multiplyAffine(ctm, args as number[]);
      } else if (
        fn === OPS.paintImageXObject ||
        fn === OPS.paintInlineImageXObject ||
        fn === OPS.paintImageXObjectRepeat
      ) {
        const m = multiplyAffine(viewportTransform, ctm);
        const corners = [
          transformPoint(0, 0, m),
          transformPoint(1, 0, m),
          transformPoint(0, 1, m),
          transformPoint(1, 1, m),
        ];
        const xs = corners.map((p) => p[0]);
        const ys = corners.map((p) => p[1]);
        const minX = Math.max(0, Math.floor(Math.min(...xs)));
        const minY = Math.max(0, Math.floor(Math.min(...ys)));
        const maxX = Math.min(canvasWidth, Math.ceil(Math.max(...xs)));
        const maxY = Math.min(canvasHeight, Math.ceil(Math.max(...ys)));
        const width = maxX - minX;
        const height = maxY - minY;
        const area = width * height;
        // Ignora micro-ícones (<18px) e ignora páginas inteiras escaneadas (>80% da página)
        if (width >= 18 && height >= 18 && area < totalArea * 0.8) {
          boxes.push({ x: minX, y: minY, width, height });
        }
      }
    }
    return boxes;
  } catch {
    return [];
  }
}

export async function renderPdfPageToCanvas(params: {
  pdf: PDFDocumentProxy;
  pageNumber: number;
  targetCanvas: HTMLCanvasElement;
  scale: number;
  rotation: number;
  appearance: PageAppearanceConfig;
  signal?: AbortSignal;
}): Promise<void> {
  const { pdf, pageNumber, targetCanvas, scale, rotation, appearance, signal } = params;
  if (signal?.aborted) return;

  const page = await pdf.getPage(pageNumber);
  if (signal?.aborted) return;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const pageRotation = (page.rotate + rotation) % 360;
  const renderViewport = page.getViewport({
    scale: scale * dpr,
    rotation: pageRotation,
  });

  const widthPx = Math.max(1, Math.floor(renderViewport.width));
  const heightPx = Math.max(1, Math.floor(renderViewport.height));

  const filterStr = computePageCanvasFilter(appearance);
  const needsDarkImagePreservation =
    (appearance.mode === 'escura' || appearance.mode === 'noite') &&
    appearance.preserveImagesInDark;

  let renderTask: RenderTask | null = null;
  const onAbort = () => {
    try {
      renderTask?.cancel();
    } catch {
      // Cancelamento seguro
    }
  };
  signal?.addEventListener('abort', onAbort, { once: true });

  const scratchCanvas = document.createElement('canvas');
  scratchCanvas.width = widthPx;
  scratchCanvas.height = heightPx;

  try {
    const scratchCtx = scratchCanvas.getContext('2d', { alpha: false });
    if (!scratchCtx) return;

    scratchCtx.fillStyle = '#FFFFFF';
    scratchCtx.fillRect(0, 0, widthPx, heightPx);

    renderTask = page.render({
      canvas: scratchCanvas,
      canvasContext: scratchCtx,
      viewport: renderViewport,
    });
    await renderTask.promise;
    if (signal?.aborted) return;

    if (filterStr === 'none') {
      const targetCtx = targetCanvas.getContext('2d', { alpha: false });
      if (!targetCtx) return;
      targetCanvas.width = widthPx;
      targetCanvas.height = heightPx;
      targetCtx.drawImage(scratchCanvas, 0, 0);
      return;
    }

    const filteredCanvas = document.createElement('canvas');
    filteredCanvas.width = widthPx;
    filteredCanvas.height = heightPx;
    const filteredCtx = filteredCanvas.getContext('2d', { alpha: false });
    if (!filteredCtx) return;

    filteredCtx.save();
    filteredCtx.filter = filterStr;
    filteredCtx.drawImage(scratchCanvas, 0, 0);
    filteredCtx.restore();

    if (needsDarkImagePreservation) {
      const imageBoxes = await extractEmbeddedImageBoxes(
        page,
        renderViewport.transform,
        widthPx,
        heightPx,
      );
      if (signal?.aborted) {
        filteredCanvas.width = 0;
        filteredCanvas.height = 0;
        return;
      }
      for (const box of imageBoxes) {
        const b = Math.max(50, Math.min(150, appearance.brightness)) / 100;
        const c = Math.max(50, Math.min(150, appearance.contrast)) / 100;
        filteredCtx.save();
        filteredCtx.filter =
          b === 1 && c === 1
            ? 'none'
            : `brightness(${b.toFixed(3)}) contrast(${c.toFixed(3)})`;
        filteredCtx.drawImage(
          scratchCanvas,
          box.x,
          box.y,
          box.width,
          box.height,
          box.x,
          box.y,
          box.width,
          box.height,
        );
        filteredCtx.restore();
      }
    }

    if (signal?.aborted) {
      filteredCanvas.width = 0;
      filteredCanvas.height = 0;
      return;
    }

    const targetCtx = targetCanvas.getContext('2d', { alpha: false });
    if (targetCtx) {
      targetCanvas.width = widthPx;
      targetCanvas.height = heightPx;
      targetCtx.drawImage(filteredCanvas, 0, 0);
    }

    filteredCanvas.width = 0;
    filteredCanvas.height = 0;
  } finally {
    scratchCanvas.width = 0;
    scratchCanvas.height = 0;
    signal?.removeEventListener('abort', onAbort);
  }
}

export async function renderThumbnailDataUrl(
  pdf: PDFDocumentProxy,
  pageNumber: number,
  targetWidth = 360,
): Promise<{ dataUrl: string; isBlank: boolean }> {
  const page = await pdf.getPage(pageNumber);
  const baseViewport = page.getViewport({ scale: 1 });
  const scale = targetWidth / Math.max(1, baseViewport.width);
  const viewport = page.getViewport({ scale });

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  if (!ctx) {
    return { dataUrl: '', isBlank: true };
  }
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  await page.render({ canvas, canvasContext: ctx, viewport }).promise;
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const blank = isPixelDataBlank(imgData.data);
  const dataUrl = canvas.toDataURL('image/webp', 0.84);

  canvas.width = 0;
  canvas.height = 0;
  return { dataUrl, isBlank: blank };
}

export async function generateSmartBookCover(
  pdf: PDFDocumentProxy,
  preferredPage?: number,
): Promise<{ coverDataUrl: string; coverPage: number }> {
  const total = pdf.numPages;
  if (preferredPage && preferredPage >= 1 && preferredPage <= total) {
    const thumb = await renderThumbnailDataUrl(pdf, preferredPage);
    return { coverDataUrl: thumb.dataUrl, coverPage: preferredPage };
  }

  const maxScan = Math.min(total, 10);
  let fallbackUrl = '';
  for (let p = 1; p <= maxScan; p++) {
    const thumb = await renderThumbnailDataUrl(pdf, p);
    if (p === 1) fallbackUrl = thumb.dataUrl;
    if (!thumb.isBlank) {
      return { coverDataUrl: thumb.dataUrl, coverPage: p };
    }
  }
  return { coverDataUrl: fallbackUrl, coverPage: 1 };
}
