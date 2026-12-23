import * as pdfjsLib from 'pdfjs-dist';
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist';
import { computePageCanvasFilter } from '../core/themes';
import { rotateNormalizedPoint } from '../core/annotations';
import { isPixelDataBlank } from '../core/hash';
import {
  assemblePdfTextItems,
  extractSearchExcerpt,
  sanitizeOutlineTitle,
  type PdfRawTextItem,
} from '../core/textNormalization';
import type { OutlineNode, PageAppearanceConfig } from '../types/ktava';

pdfjsLib.GlobalWorkerOptions.workerSrc = '/pdfjs/pdf.worker.min.mjs';

export type PdfDocument = PDFDocumentProxy;

// Mantém a tarefa de carregamento associada ao proxy para encerrar também o worker.
const pdfLoadingTasks = new WeakMap<
  PDFDocumentProxy,
  ReturnType<typeof pdfjsLib.getDocument>
>();

export async function openPdfDocument(
  buffer: ArrayBuffer,
  signal?: AbortSignal,
): Promise<PDFDocumentProxy> {
  const bytes = new Uint8Array(buffer);
  const loadingTask = pdfjsLib.getDocument({
    data: bytes,
    cMapUrl: '/pdfjs/cmaps/',
    cMapPacked: true,
    standardFontDataUrl: '/pdfjs/standard_fonts/',
    useSystemFonts: true,
  });
  const onAbort = () => {
    try {
      void loadingTask.destroy();
    } catch {
      // Cancelamento seguro
    }
  };
  if (signal?.aborted) {
    onAbort();
    throw new Error('Carregamento do PDF cancelado.');
  }
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const pdf = await loadingTask.promise;
    pdfLoadingTasks.set(pdf, loadingTask);
    return pdf;
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }
}

export async function destroyPdfDocument(pdf: PDFDocumentProxy): Promise<void> {
  const loadingTask = pdfLoadingTasks.get(pdf);
  if (loadingTask) {
    pdfLoadingTasks.delete(pdf);
    try {
      await loadingTask.destroy();
      return;
    } catch {
      // Tenta ao menos liberar os recursos do documento se o encerramento falhar.
    }
  }

  try {
    await pdf.cleanup();
  } catch {
    // Documento já encerrado ou limpeza indisponível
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

    if (!needsDarkImagePreservation) {
      const targetCtx = targetCanvas.getContext('2d', { alpha: false });
      if (!targetCtx) return;
      targetCanvas.width = widthPx;
      targetCanvas.height = heightPx;
      targetCtx.save();
      targetCtx.filter = filterStr;
      targetCtx.drawImage(scratchCanvas, 0, 0);
      targetCtx.restore();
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
    try {
      page.cleanup();
    } catch {
      // Limpeza opcional
    }
  }
}

export async function renderThumbnailDataUrl(
  pdf: PDFDocumentProxy,
  pageNumber: number,
  targetWidth = 360,
): Promise<{ dataUrl: string; isBlank: boolean }> {
  const page = await pdf.getPage(pageNumber);
  const canvas = document.createElement('canvas');
  try {
    const baseViewport = page.getViewport({ scale: 1 });
    const scale = targetWidth / Math.max(1, baseViewport.width);
    const viewport = page.getViewport({ scale });

    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    const ctx = canvas.getContext('2d', {
      alpha: false,
      willReadFrequently: true,
    });
    if (!ctx) {
      return { dataUrl: '', isBlank: true };
    }
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvas, canvasContext: ctx, viewport }).promise;
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const blank = isPixelDataBlank(imgData.data);
    const dataUrl = canvas.toDataURL('image/webp', 0.84);
    return { dataUrl, isBlank: blank };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    try {
      page.cleanup();
    } catch {
      // Limpeza opcional
    }
  }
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

/**
 * Extrai texto selecionável de um PDF dentro de um retângulo normalizado (0..1, orientado conforme rotação atual).
 */
export async function extractTextInNormalizedRect(params: {
  pdf: PDFDocumentProxy;
  pageNumber: number;
  normRect: { x: number; y: number; width: number; height: number };
  rotation: number;
}): Promise<string> {
  const { pdf, pageNumber, normRect, rotation } = params;
  const page = await pdf.getPage(pageNumber);
  try {
    const normalizedRotation = (((rotation % 360) + 360) % 360) as
      | 0
      | 90
      | 180
      | 270;
    const pageRotation = (page.rotate + normalizedRotation) % 360;
    const viewport = page.getViewport({ scale: 1, rotation: pageRotation });
    const textContent = await page.getTextContent();

    const rp0 = rotateNormalizedPoint(normRect.x, normRect.y, normalizedRotation);
    const rp1 = rotateNormalizedPoint(
      normRect.x + normRect.width,
      normRect.y + normRect.height,
      normalizedRotation,
    );
    const rx0 = Math.min(rp0.x, rp1.x);
    const ry0 = Math.min(rp0.y, rp1.y);
    const rx1 = Math.max(rp0.x, rp1.x);
    const ry1 = Math.max(rp0.y, rp1.y);

    interface ExtractedSpan {
      text: string;
      x: number;
      y: number;
      h: number;
    }

    const hits: ExtractedSpan[] = [];
    for (const item of textContent.items) {
      if (!('str' in item) || typeof item.str !== 'string') continue;
      if (!item.str.trim()) continue;
      const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
      const fontHeight = Math.max(
        4,
        Math.hypot(tx[2], tx[3]) || Math.abs(item.height || 10),
      );
      const spanWidth = Math.max(
        2,
        item.width || item.str.length * fontHeight * 0.45,
      );
      const x0 = tx[4] / Math.max(1, viewport.width);
      const yBottom = tx[5] / Math.max(1, viewport.height);
      const yTop = (tx[5] - fontHeight) / Math.max(1, viewport.height);
      const x1 = (tx[4] + spanWidth) / Math.max(1, viewport.width);

      const overlaps = x1 >= rx0 && x0 <= rx1 && yBottom >= ry0 && yTop <= ry1;
      if (overlaps) {
        hits.push({
          text: item.str,
          x: tx[4],
          y: tx[5],
          h: fontHeight,
        });
      }
    }

    if (hits.length === 0) return '';

    hits.sort((a, b) => {
      if (Math.abs(a.y - b.y) > Math.min(a.h, b.h) * 0.55) {
        return a.y - b.y;
      }
      return a.x - b.x;
    });

    const lines: string[] = [];
    let currentLine = hits[0].text;
    let lastY = hits[0].y;
    let lastH = hits[0].h;

    for (let i = 1; i < hits.length; i++) {
      const item = hits[i];
      if (Math.abs(item.y - lastY) > Math.max(6, lastH * 0.6)) {
        lines.push(currentLine.trim());
        currentLine = item.text;
      } else {
        const needsSpace =
          currentLine.length > 0 &&
          !currentLine.endsWith(' ') &&
          !item.text.startsWith(' ');
        currentLine += (needsSpace ? ' ' : '') + item.text;
      }
      lastY = item.y;
      lastH = item.h;
    }
    if (currentLine.trim()) {
      lines.push(currentLine.trim());
    }

    return lines.join('\n').trim();
  } finally {
    try {
      page.cleanup();
    } catch {
      // Limpeza opcional
    }
  }
}

/**
 * Gera imagem rasterizada nítida (cores originais do PDF) de uma região retangular normalizada.
 */
export async function captureClipImageFromPage(params: {
  pdf: PDFDocumentProxy;
  pageNumber: number;
  normRect: { x: number; y: number; width: number; height: number };
  rotation: number;
}): Promise<{ blob: Blob; width: number; height: number }> {
  const { pdf, pageNumber, normRect, rotation } = params;
  const page = await pdf.getPage(pageNumber);
  const fullCanvas = document.createElement('canvas');
  const cropCanvas = document.createElement('canvas');
  try {
    const normalizedRotation = (((rotation % 360) + 360) % 360) as
      | 0
      | 90
      | 180
      | 270;
    const pageRotation = (page.rotate + normalizedRotation) % 360;
    const renderScale = 2.0;
    const viewport = page.getViewport({
      scale: renderScale,
      rotation: pageRotation,
    });

    fullCanvas.width = Math.max(1, Math.floor(viewport.width));
    fullCanvas.height = Math.max(1, Math.floor(viewport.height));
    const fullCtx = fullCanvas.getContext('2d', { alpha: false });
    if (!fullCtx) {
      throw new Error('Contexto 2D indisponível para recorte.');
    }
    fullCtx.fillStyle = '#FFFFFF';
    fullCtx.fillRect(0, 0, fullCanvas.width, fullCanvas.height);

    await page.render({
      canvas: fullCanvas,
      canvasContext: fullCtx,
      viewport,
    }).promise;

    const rp0 = rotateNormalizedPoint(normRect.x, normRect.y, normalizedRotation);
    const rp1 = rotateNormalizedPoint(
      normRect.x + normRect.width,
      normRect.y + normRect.height,
      normalizedRotation,
    );
    const rotRectX = Math.max(0, Math.min(rp0.x, rp1.x));
    const rotRectY = Math.max(0, Math.min(rp0.y, rp1.y));
    const rotRectW = Math.max(0.01, Math.abs(rp1.x - rp0.x));
    const rotRectH = Math.max(0.01, Math.abs(rp1.y - rp0.y));

    const sx = Math.max(0, Math.floor(rotRectX * fullCanvas.width));
    const sy = Math.max(0, Math.floor(rotRectY * fullCanvas.height));
    const sw = Math.max(
      16,
      Math.min(fullCanvas.width - sx, Math.ceil(rotRectW * fullCanvas.width)),
    );
    const sh = Math.max(
      16,
      Math.min(fullCanvas.height - sy, Math.ceil(rotRectH * fullCanvas.height)),
    );

    cropCanvas.width = sw;
    cropCanvas.height = sh;
    const cropCtx = cropCanvas.getContext('2d', { alpha: false });
    if (!cropCtx) {
      throw new Error('Contexto 2D indisponível para recorte.');
    }
    cropCtx.drawImage(fullCanvas, sx, sy, sw, sh, 0, 0, sw, sh);

    const blob = await new Promise<Blob>((resolve, reject) => {
      cropCanvas.toBlob(
        (b) => {
          if (b) resolve(b);
          else reject(new Error('Falha ao codificar imagem recortada.'));
        },
        'image/png',
      );
    });

    return { blob, width: sw, height: sh };
  } finally {
    fullCanvas.width = 0;
    fullCanvas.height = 0;
    cropCanvas.width = 0;
    cropCanvas.height = 0;
    try {
      page.cleanup();
    } catch {
      // Limpeza opcional
    }
  }
}

export interface PdfTextRun {
  str: string;
  xRatio: number;
  yTopRatio: number;
  widthRatio: number;
  heightRatio: number;
}

export async function getPageTextRuns(params: {
  pdf: PDFDocumentProxy;
  pageNumber: number;
  rotation: number;
  signal?: AbortSignal;
}): Promise<PdfTextRun[]> {
  const { pdf, pageNumber, rotation, signal } = params;
  if (signal?.aborted) return [];
  const page = await pdf.getPage(pageNumber);
  try {
    if (signal?.aborted) return [];
    const normalizedRotation = (((rotation % 360) + 360) % 360) as
      | 0
      | 90
      | 180
      | 270;
    const pageRotation = (page.rotate + normalizedRotation) % 360;
    const viewport = page.getViewport({ scale: 1, rotation: pageRotation });
    const textContent = await page.getTextContent();
    if (signal?.aborted) return [];

    const vw = Math.max(1, viewport.width);
    const vh = Math.max(1, viewport.height);
    const runs: PdfTextRun[] = [];
    for (const item of textContent.items) {
      if (!('str' in item) || typeof item.str !== 'string') continue;
      if (!item.str) continue;
      const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
      const fontHeight = Math.max(
        4,
        Math.hypot(tx[2], tx[3]) || Math.abs(item.height || 10),
      );
      const spanWidth = Math.max(
        2,
        item.width || item.str.length * fontHeight * 0.45,
      );
      runs.push({
        str: item.str,
        xRatio: Math.max(0, Math.min(1, tx[4] / vw)),
        yTopRatio: Math.max(0, Math.min(1, (tx[5] - fontHeight) / vh)),
        widthRatio: Math.max(0.004, Math.min(1, spanWidth / vw)),
        heightRatio: Math.max(0.008, Math.min(0.25, (fontHeight * 1.15) / vh)),
      });
    }
    return runs;
  } finally {
    try {
      page.cleanup();
    } catch {
      // Limpeza opcional
    }
  }
}

export interface PdfSearchMatch {
  pageNumber: number;
  snippet: string;
  before: string;
  match: string;
  after: string;
  isRtl: boolean;
}

export interface PdfSearchResponse {
  matches: PdfSearchMatch[];
  emptyTextPagesCount: number;
  totalPagesScanned: number;
}

export async function searchPdfDocumentText(
  pdf: PDFDocumentProxy,
  query: string,
  signal?: AbortSignal,
): Promise<PdfSearchResponse> {
  if (!query.trim()) {
    return { matches: [], emptyTextPagesCount: 0, totalPagesScanned: 0 };
  }

  const matches: PdfSearchMatch[] = [];
  let emptyTextPagesCount = 0;
  let totalPagesScanned = 0;

  for (let p = 1; p <= pdf.numPages; p++) {
    if (signal?.aborted) break;
    const page = await pdf.getPage(p);
    try {
      const content = await page.getTextContent();
      totalPagesScanned++;
      const rawText = assemblePdfTextItems(content.items as PdfRawTextItem[]);
      if (!rawText) {
        emptyTextPagesCount++;
        continue;
      }
      const hit = extractSearchExcerpt(rawText, query);
      if (hit) {
        matches.push({
          pageNumber: p,
          snippet: hit.snippet,
          before: hit.before,
          match: hit.match,
          after: hit.after,
          isRtl: hit.isRtl,
        });
      }
    } finally {
      try {
        page.cleanup();
      } catch {
        // Limpeza opcional
      }
    }
  }
  return { matches, emptyTextPagesCount, totalPagesScanned };
}

/**
 * Extrai o sumário (marcadores) embutido no PDF usando pdf.getOutline(),
 * resolvendo destinos para número de página 1-based e tolerando codificações diversas.
 */
export async function extractPdfOutline(
  pdf: PDFDocumentProxy,
  signal?: AbortSignal,
): Promise<OutlineNode[]> {
  try {
    const rawOutline = await pdf.getOutline();
    if (!rawOutline || rawOutline.length === 0 || signal?.aborted) {
      return [];
    }

    const resolveDestPage = async (dest: unknown): Promise<number | null> => {
      try {
        let resolvedDest = dest;
        if (typeof resolvedDest === 'string') {
          resolvedDest = await pdf.getDestination(resolvedDest);
        }
        if (Array.isArray(resolvedDest) && resolvedDest.length > 0) {
          const ref = resolvedDest[0];
          if (typeof ref === 'number' && Number.isFinite(ref)) {
            return Math.max(1, Math.min(pdf.numPages, Math.floor(ref) + 1));
          }
          if (typeof ref === 'object' && ref !== null) {
            const pageIdx = await pdf.getPageIndex(
              ref as Parameters<PDFDocumentProxy['getPageIndex']>[0],
            );
            if (Number.isFinite(pageIdx)) {
              return Math.max(1, Math.min(pdf.numPages, pageIdx + 1));
            }
          }
        }
      } catch {
        // Destino inválido ou externo ignorado sem derrubar o sumário
      }
      return null;
    };

    const convertLevel = async (
      items: NonNullable<Awaited<ReturnType<PDFDocumentProxy['getOutline']>>>,
      pathPrefix: string,
    ): Promise<OutlineNode[]> => {
      const result: OutlineNode[] = [];
      for (let i = 0; i < items.length; i++) {
        if (signal?.aborted) break;
        const rawItem = items[i];
        const nodeId = pathPrefix ? `${pathPrefix}.${i}` : `pdf:${i}`;
        const pageNumber = rawItem.dest
          ? await resolveDestPage(rawItem.dest)
          : null;
        const children =
          Array.isArray(rawItem.items) && rawItem.items.length > 0
            ? await convertLevel(rawItem.items, nodeId)
            : [];
        result.push({
          id: nodeId,
          title: sanitizeOutlineTitle(rawItem.title),
          pageNumber,
          isManual: false,
          children,
        });
      }
      return result;
    };

    return await convertLevel(rawOutline, '');
  } catch {
    return [];
  }
}

