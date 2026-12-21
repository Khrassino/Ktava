import {
  PDFDocument,
  PDFName,
  StandardFonts,
  rgb,
  type PDFFont,
  type PDFPage,
} from 'pdf-lib';
import {
  computeFreehandPolygon,
  resolveStrokeDisplayColor,
  zonePointToBand,
  type BandLayout,
} from './annotations';
import {
  computeBezierCurve,
  formatCrossBookJumpLabel,
  getBlockBandRect,
  getPdfAnchorUnionBandRect,
  getRectHandlePoint,
  pickBestConnectionSides,
} from './blocksAndLinks';
import { formatPrintedPage } from './pageNumbering';
import { getMarginSurfacePalette, getPageSurfaceBackground } from './themes';
import type {
  AppTheme,
  AssetRecord,
  BookRecord,
  LinkEndpoint,
  LinkRecord,
  MarginPattern,
  PageAnnotationRecord,
  PageAppearanceConfig,
  PenAndMarginSettings,
  StrokeRecord,
} from '../types/ktava';

export type PdfExportMode = 'original-overlay' | 'with-margins';

export interface PdfExportOptions {
  mode: PdfExportMode;
  pageRangeInput: string;
  includeLinks: boolean;
}

export interface PdfExportProgress {
  current: number;
  total: number;
  pageNumber: number;
  phase: 'preparing' | 'rendering' | 'finalizing';
}

export interface PageRangeParseResult {
  pages: number[];
  error?: string;
}

export function parseExportPageRange(
  input: string,
  totalPages: number,
): PageRangeParseResult {
  const safeTotal = Math.max(0, Math.floor(totalPages));
  if (safeTotal === 0) {
    return { pages: [], error: 'O livro não possui páginas para exportar.' };
  }

  const trimmed = input.trim();
  if (!trimmed || trimmed.toLowerCase() === 'todas' || trimmed.toLowerCase() === 'all') {
    return {
      pages: Array.from({ length: safeTotal }, (_, i) => i + 1),
    };
  }

  const parts = trimmed
    .split(/[,;]+/)
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length === 0) {
    return {
      pages: Array.from({ length: safeTotal }, (_, i) => i + 1),
    };
  }

  const pageSet = new Set<number>();
  for (const part of parts) {
    const rangeMatch = part.match(/^(\d+)\s*[-–—]\s*(\d+)$/);
    if (rangeMatch) {
      const a = Number(rangeMatch[1]);
      const b = Number(rangeMatch[2]);
      if (!Number.isFinite(a) || !Number.isFinite(b) || a < 1 || b < 1) {
        return {
          pages: [],
          error: `Intervalo inválido: "${part}". Use números a partir de 1.`,
        };
      }
      const start = Math.max(1, Math.min(a, b));
      const end = Math.min(safeTotal, Math.max(a, b));
      if (start > safeTotal) {
        return {
          pages: [],
          error: `A página ${start} ultrapassa o total de ${safeTotal} páginas.`,
        };
      }
      for (let p = start; p <= end; p++) {
        pageSet.add(p);
      }
      continue;
    }

    if (/^\d+$/.test(part)) {
      const p = Number(part);
      if (p < 1 || p > safeTotal) {
        return {
          pages: [],
          error: `Página fora do intervalo (1–${safeTotal}): ${part}.`,
        };
      }
      pageSet.add(p);
      continue;
    }

    return {
      pages: [],
      error: `Formato inválido em "${part}". Exemplos: 1-5, 8, 12-15.`,
    };
  }

  const pages = Array.from(pageSet).sort((a, b) => a - b);
  if (pages.length === 0) {
    return {
      pages: [],
      error: 'Nenhuma página válida encontrada no intervalo informado.',
    };
  }
  return { pages };
}

export interface ExportPageGeometry {
  layout: BandLayout;
  totalWidthPt: number;
  totalHeightPt: number;
  pageOffsetXPt: number;
  pageWidthPt: number;
  pageHeightPt: number;
  leftMarginWidthPt: number;
  rightMarginWidthPt: number;
}

export function computeExportPageGeometry(params: {
  origWidthPt: number;
  origHeightPt: number;
  rotation: 0 | 90 | 180 | 270;
  mode: PdfExportMode;
  leftMarginRatio: number;
  rightMarginRatio: number;
}): ExportPageGeometry {
  const {
    origWidthPt,
    origHeightPt,
    rotation,
    mode,
    leftMarginRatio,
    rightMarginRatio,
  } = params;

  const isRotatedQuarter = rotation === 90 || rotation === 270;
  const pageWidthPt = Math.max(1, isRotatedQuarter ? origHeightPt : origWidthPt);
  const pageHeightPt = Math.max(1, isRotatedQuarter ? origWidthPt : origHeightPt);

  const leftMarginWidthPt =
    mode === 'with-margins'
      ? Math.max(0, pageWidthPt * Math.max(0, leftMarginRatio))
      : 0;
  const rightMarginWidthPt =
    mode === 'with-margins'
      ? Math.max(0, pageWidthPt * Math.max(0, rightMarginRatio))
      : 0;

  const totalWidthPt = leftMarginWidthPt + pageWidthPt + rightMarginWidthPt;
  const layout: BandLayout = {
    leftMarginWidthPx: leftMarginWidthPt,
    pageWidthPx: pageWidthPt,
    rightMarginWidthPx: rightMarginWidthPt,
    pageHeightPx: pageHeightPt,
    scale: 1,
    rotation,
  };

  return {
    layout,
    totalWidthPt,
    totalHeightPt: pageHeightPt,
    pageOffsetXPt: leftMarginWidthPt,
    pageWidthPt,
    pageHeightPt,
    leftMarginWidthPt,
    rightMarginWidthPt,
  };
}

export function parseHexColor(hex: string): { r: number; g: number; b: number } {
  const clean = hex.trim().replace(/^#/, '');
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16) / 255;
    const g = parseInt(clean[1] + clean[1], 16) / 255;
    const b = parseInt(clean[2] + clean[2], 16) / 255;
    if ([r, g, b].every(Number.isFinite)) return { r, g, b };
  }
  if (clean.length >= 6) {
    const r = parseInt(clean.slice(0, 2), 16) / 255;
    const g = parseInt(clean.slice(2, 4), 16) / 255;
    const b = parseInt(clean.slice(4, 6), 16) / 255;
    if ([r, g, b].every(Number.isFinite)) return { r, g, b };
  }
  return { r: 0.1, g: 0.1, b: 0.12 };
}

function toPdfColor(hex: string) {
  const { r, g, b } = parseHexColor(hex);
  return rgb(r, g, b);
}

/**
 * Garante compatibilidade com WinAnsi (Helvetica padrão) caso algum ambiente sem DOM
 * tente escrever texto com caracteres fora da tabela WinAnsi.
 */
export function hasNonWinAnsiChars(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 9 || code === 10 || code === 13) continue;
    if (code >= 32 && code <= 126) continue;
    if (code >= 160 && code <= 255) continue;
    // Alguns símbolos WinAnsi extras (€, •, —, –, “, ”, ‘, ’, …)
    if (
      code === 0x20ac ||
      code === 0x2022 ||
      code === 0x2013 ||
      code === 0x2014 ||
      code === 0x2018 ||
      code === 0x2019 ||
      code === 0x201c ||
      code === 0x201d ||
      code === 0x2026
    ) {
      continue;
    }
    return true;
  }
  return false;
}

export function sanitizeWinAnsiText(text: string): string {
  return text
    .replace(/→/g, '->')
    .replace(/↔/g, '<->')
    .replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF\u2013\u2014\u2018\u2019\u201C\u201D\u2022\u2026\u20AC]/g, '?');
}

function wrapTextLines(
  text: string,
  maxWidth: number,
  fontSize: number,
  font: PDFFont,
): string[] {
  const paragraphs = text.split(/\r?\n/);
  const lines: string[] = [];
  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push('');
      continue;
    }
    let current = words[0];
    for (let i = 1; i < words.length; i++) {
      const candidate = `${current} ${words[i]}`;
      let w = 0;
      try {
        w = font.widthOfTextAtSize(sanitizeWinAnsiText(candidate), fontSize);
      } catch {
        w = candidate.length * fontSize * 0.55;
      }
      if (w <= maxWidth) {
        current = candidate;
      } else {
        lines.push(current);
        current = words[i];
      }
    }
    lines.push(current);
  }
  return lines;
}

async function rasterizeUnicodeTextBlockToPng(params: {
  text: string;
  widthPt: number;
  heightPt: number;
  fontSizePt: number;
  textColorHex: string;
  bgColorHex: string;
  borderColorHex: string;
}): Promise<Uint8Array | null> {
  if (typeof document === 'undefined') return null;
  const scale = 3;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(16, Math.round(params.widthPt * scale));
  canvas.height = Math.max(16, Math.round(params.heightPt * scale));
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.scale(scale, scale);

    ctx.fillStyle = params.bgColorHex;
    ctx.fillRect(0, 0, params.widthPt, params.heightPt);
    ctx.strokeStyle = params.borderColorHex;
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, Math.max(1, params.widthPt - 1), Math.max(1, params.heightPt - 1));

    ctx.fillStyle = params.textColorHex;
    ctx.font = `${params.fontSizePt}px "DM Sans", sans-serif`;
    ctx.textBaseline = 'top';

    const padX = 6;
    const padY = 5;
    const maxW = Math.max(10, params.widthPt - padX * 2);
    const lineHeight = params.fontSizePt * 1.35;
    let y = padY;

    for (const para of params.text.split(/\r?\n/)) {
      const words = para.split(/\s+/).filter(Boolean);
      if (words.length === 0) {
        y += lineHeight;
        continue;
      }
      let line = words[0];
      for (let i = 1; i < words.length; i++) {
        const test = `${line} ${words[i]}`;
        if (ctx.measureText(test).width <= maxW) {
          line = test;
        } else {
          ctx.fillText(line, padX, y, maxW);
          y += lineHeight;
          line = words[i];
          if (y + lineHeight > params.heightPt) break;
        }
      }
      if (y <= params.heightPt - padY) {
        ctx.fillText(line, padX, y, maxW);
        y += lineHeight;
      }
      if (y > params.heightPt) break;
    }

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/png'),
    );
    if (!blob) return null;
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

async function assetBlobToEmbeddableBytes(
  asset: AssetRecord,
): Promise<{ kind: 'png' | 'jpg'; bytes: Uint8Array } | null> {
  const raw = new Uint8Array(await asset.blob.arrayBuffer());
  const mime = (asset.mimeType || asset.blob.type || '').toLowerCase();
  if (mime.includes('png')) {
    return { kind: 'png', bytes: raw };
  }
  if (mime.includes('jpeg') || mime.includes('jpg')) {
    return { kind: 'jpg', bytes: raw };
  }
  if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') {
    return null;
  }
  const canvas = document.createElement('canvas');
  try {
    const bitmap = await createImageBitmap(asset.blob);
    try {
      canvas.width = Math.max(1, bitmap.width);
      canvas.height = Math.max(1, bitmap.height);
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(bitmap, 0, 0);
      const pngBlob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/png'),
      );
      if (!pngBlob) return null;
      return { kind: 'png', bytes: new Uint8Array(await pngBlob.arrayBuffer()) };
    } finally {
      bitmap.close();
    }
  } catch {
    return null;
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

function drawMarginBackdrop(params: {
  page: PDFPage;
  xPt: number;
  widthPt: number;
  heightPt: number;
  pattern: MarginPattern;
  bgHex: string;
  lineHex: string;
  isLeft: boolean;
}) {
  const { page, xPt, widthPt, heightPt, pattern, bgHex, lineHex, isLeft } = params;
  if (widthPt <= 0.5) return;

  page.drawRectangle({
    x: xPt,
    y: 0,
    width: widthPt,
    height: heightPt,
    color: toPdfColor(bgHex),
  });

  const lineColor = toPdfColor(lineHex);
  const step = 22;

  if (pattern === 'pautado' || pattern === 'quadriculado') {
    for (let y = step; y < heightPt; y += step) {
      page.drawLine({
        start: { x: xPt, y: heightPt - y },
        end: { x: xPt + widthPt, y: heightPt - y },
        color: lineColor,
        thickness: 0.45,
        opacity: 0.35,
      });
    }
  }

  if (pattern === 'quadriculado') {
    for (let x = step; x < widthPt; x += step) {
      page.drawLine({
        start: { x: xPt + x, y: 0 },
        end: { x: xPt + x, y: heightPt },
        color: lineColor,
        thickness: 0.45,
        opacity: 0.35,
      });
    }
  }

  if (pattern === 'pontilhado') {
    for (let y = step; y < heightPt; y += step) {
      for (let x = step * 0.7; x < widthPt - 4; x += step) {
        page.drawCircle({
          x: xPt + x,
          y: heightPt - y,
          size: 0.8,
          color: lineColor,
          opacity: 0.45,
        });
      }
    }
  }

  // Divisória sutil entre margem e página original
  const borderX = isLeft ? xPt + widthPt : xPt;
  page.drawLine({
    start: { x: borderX, y: 0 },
    end: { x: borderX, y: heightPt },
    color: lineColor,
    thickness: 0.7,
    opacity: 0.6,
  });
}

function drawVectorStrokeOnPdfPage(params: {
  page: PDFPage;
  stroke: StrokeRecord;
  layout: BandLayout;
  penSettings: PenAndMarginSettings;
  appearance: PageAppearanceConfig;
  marginBgHex: string;
}) {
  const { page, stroke, layout, penSettings, appearance, marginBgHex } = params;
  if (stroke.points.length === 0) return;

  const resolvedHex = resolveStrokeDisplayColor(
    stroke.color,
    appearance.mode,
    stroke.zone,
    marginBgHex,
  );
  const color = toPdfColor(resolvedHex);
  const isHighlighter = stroke.tool === 'highlighter';
  const opacity = isHighlighter ? 0.38 : 0.96;

  if (stroke.tool === 'line' && stroke.points.length >= 2) {
    const p0 = zonePointToBand(stroke.zone, stroke.points[0].x, stroke.points[0].y, layout);
    const p1 = zonePointToBand(
      stroke.zone,
      stroke.points[stroke.points.length - 1].x,
      stroke.points[stroke.points.length - 1].y,
      layout,
    );
    page.drawLine({
      start: { x: p0.x, y: layout.pageHeightPx - p0.y },
      end: { x: p1.x, y: layout.pageHeightPx - p1.y },
      color,
      thickness: Math.max(0.75, stroke.baseWidth),
      opacity,
    });
    return;
  }

  if (stroke.tool === 'rect' && stroke.points.length >= 2) {
    const p0 = zonePointToBand(stroke.zone, stroke.points[0].x, stroke.points[0].y, layout);
    const p1 = zonePointToBand(
      stroke.zone,
      stroke.points[stroke.points.length - 1].x,
      stroke.points[stroke.points.length - 1].y,
      layout,
    );
    const left = Math.min(p0.x, p1.x);
    const top = Math.min(p0.y, p1.y);
    const w = Math.max(1, Math.abs(p1.x - p0.x));
    const h = Math.max(1, Math.abs(p1.y - p0.y));
    page.drawRectangle({
      x: left,
      y: layout.pageHeightPx - top - h,
      width: w,
      height: h,
      borderColor: color,
      borderWidth: Math.max(0.75, stroke.baseWidth),
      borderOpacity: opacity,
    });
    return;
  }

  if (stroke.tool === 'ellipse' && stroke.points.length >= 2) {
    const p0 = zonePointToBand(stroke.zone, stroke.points[0].x, stroke.points[0].y, layout);
    const p1 = zonePointToBand(
      stroke.zone,
      stroke.points[stroke.points.length - 1].x,
      stroke.points[stroke.points.length - 1].y,
      layout,
    );
    const cx = (p0.x + p1.x) / 2;
    const cy = (p0.y + p1.y) / 2;
    const rx = Math.max(1, Math.abs(p1.x - p0.x) / 2);
    const ry = Math.max(1, Math.abs(p1.y - p0.y) / 2);
    page.drawEllipse({
      x: cx,
      y: layout.pageHeightPx - cy,
      xScale: rx,
      yScale: ry,
      borderColor: color,
      borderWidth: Math.max(0.75, stroke.baseWidth),
      borderOpacity: opacity,
    });
    return;
  }

  const polygon = computeFreehandPolygon(stroke, layout, {
    smoothing: penSettings.smoothing,
    pressureCurve: penSettings.pressureCurve,
    useTilt: penSettings.useTilt,
  });
  if (polygon.length < 3) {
    const p0 = zonePointToBand(stroke.zone, stroke.points[0].x, stroke.points[0].y, layout);
    page.drawCircle({
      x: p0.x,
      y: layout.pageHeightPx - p0.y,
      size: Math.max(1, stroke.baseWidth * 0.5),
      color,
      opacity,
    });
    return;
  }

  // Constrói contorno SVG em coordenadas de banda (topo-esquerda) e desenha via drawSvgPath
  // com y = pageHeightPx para manter eixo Y exato.
  const segments: string[] = [];
  segments.push(`M ${polygon[0][0].toFixed(2)} ${polygon[0][1].toFixed(2)}`);
  for (let i = 1; i < polygon.length; i++) {
    const [x0, y0] = polygon[i - 1];
    const [x1, y1] = polygon[i];
    const mx = ((x0 + x1) / 2).toFixed(2);
    const my = ((y0 + y1) / 2).toFixed(2);
    segments.push(`Q ${x0.toFixed(2)} ${y0.toFixed(2)} ${mx} ${my}`);
  }
  segments.push('Z');

  page.drawSvgPath(segments.join(' '), {
    x: 0,
    y: layout.pageHeightPx,
    color,
    opacity,
  });
}

function resolveEndpointBandRect(
  ep: LinkEndpoint,
  pageAnnotation: PageAnnotationRecord | undefined,
  layout: BandLayout,
  mode: PdfExportMode,
) {
  if (!pageAnnotation) return null;
  if (ep.itemType === 'block') {
    const blk = pageAnnotation.blocks.find((b) => b.id === ep.itemId);
    if (!blk) return null;
    if (mode === 'original-overlay' && blk.zone !== 'page') {
      return null;
    }
    return getBlockBandRect(blk, layout);
  }
  const anc = pageAnnotation.pdfAnchors.find((a) => a.id === ep.itemId);
  if (!anc) return null;
  return getPdfAnchorUnionBandRect(anc, layout);
}

function drawEndpointChip(params: {
  page: PDFPage;
  font: PDFFont;
  xBand: number;
  yBand: number;
  pageWidthPt: number;
  pageHeightPt: number;
  label: string;
  colorHex: string;
}) {
  const { page, font, xBand, yBand, pageWidthPt, pageHeightPt, label, colorHex } = params;
  const safeText = sanitizeWinAnsiText(label);
  const fontSize = 7.5;
  let textW = safeText.length * 4.2;
  try {
    textW = font.widthOfTextAtSize(safeText, fontSize);
  } catch {
    // fallback
  }
  const boxW = Math.min(180, textW + 12);
  const boxH = 14;
  const clampedX = Math.max(4, Math.min(pageWidthPt - boxW - 4, xBand - boxW / 2));
  const clampedYBand = Math.max(4, Math.min(pageHeightPt - boxH - 4, yBand));
  const pdfY = pageHeightPt - clampedYBand - boxH;

  page.drawRectangle({
    x: clampedX,
    y: pdfY,
    width: boxW,
    height: boxH,
    color: rgb(0.98, 0.97, 0.94),
    borderColor: toPdfColor(colorHex),
    borderWidth: 0.75,
    opacity: 0.94,
  });
  page.drawText(safeText, {
    x: clampedX + 6,
    y: pdfY + 4,
    size: fontSize,
    font,
    color: rgb(0.14, 0.14, 0.16),
    maxWidth: boxW - 10,
  });
}

export async function exportAnnotatedPdf(params: {
  originalPdfBytes: ArrayBuffer;
  book: BookRecord;
  booksByHash: Record<string, BookRecord>;
  annotationsByPage: Record<number, PageAnnotationRecord>;
  links: LinkRecord[];
  penSettings: PenAndMarginSettings;
  appearance: PageAppearanceConfig;
  effectiveTheme: AppTheme;
  accentColor: string;
  options: PdfExportOptions;
  loadAsset: (assetId: string) => Promise<AssetRecord | null>;
  onProgress?: (progress: PdfExportProgress) => void;
  signal?: AbortSignal;
}): Promise<{ pdfBytes: Uint8Array; exportedPages: number[] }> {
  const {
    originalPdfBytes,
    book,
    booksByHash,
    annotationsByPage,
    links,
    penSettings,
    appearance,
    effectiveTheme,
    accentColor,
    options,
    loadAsset,
    onProgress,
    signal,
  } = params;

  if (signal?.aborted) {
    throw new DOMException('Exportação cancelada.', 'AbortError');
  }

  onProgress?.({
    current: 0,
    total: 1,
    pageNumber: 1,
    phase: 'preparing',
  });

  // Lê o PDF original sem jamais alterar o buffer fonte (slice evita detach)
  const sourceDoc = await PDFDocument.load(originalPdfBytes.slice(0), {
    ignoreEncryption: true,
  });
  const totalPages = sourceDoc.getPageCount();
  const parsedRange = parseExportPageRange(options.pageRangeInput, totalPages);
  if (parsedRange.error || parsedRange.pages.length === 0) {
    throw new Error(parsedRange.error ?? 'Intervalo de páginas inválido.');
  }

  const exportedPages = parsedRange.pages;
  const exportedSet = new Set(exportedPages);
  const outDoc = await PDFDocument.create();
  const helvetica = await outDoc.embedFont(StandardFonts.Helvetica);

  const rotation = (book.readingState.rotation ?? 0) as 0 | 90 | 180 | 270;
  const leftMarginRatio =
    book.readingState.leftMarginRatio ?? penSettings.defaultLeftMarginRatio;
  const rightMarginRatio =
    book.readingState.rightMarginRatio ?? penSettings.defaultRightMarginRatio;
  const marginPattern: MarginPattern =
    book.readingState.marginPattern ?? penSettings.defaultMarginPattern;
  const marginBgSetting =
    book.readingState.marginBackgroundColor ??
    penSettings.defaultMarginBackgroundColor;
  const marginPalette = getMarginSurfacePalette(
    appearance.mode,
    marginBgSetting,
    effectiveTheme,
  );
  const marginLineHex = marginPalette.isDark ? '#8C8C98' : '#71717A';
  const pageSurfaceBg = getPageSurfaceBackground(appearance.mode);

  const exportedPageMap = new Map<number, { page: PDFPage; geometry: ExportPageGeometry }>();
  const embeddedAssetCache = new Map<
    string,
    Awaited<ReturnType<typeof outDoc.embedPng>> | null
  >();

  for (let idx = 0; idx < exportedPages.length; idx++) {
    if (signal?.aborted) {
      throw new DOMException('Exportação cancelada.', 'AbortError');
    }

    const pageNum = exportedPages[idx];
    onProgress?.({
      current: idx + 1,
      total: exportedPages.length,
      pageNumber: pageNum,
      phase: 'rendering',
    });

    const srcPage = sourceDoc.getPage(pageNum - 1);
    const { width: origW, height: origH } = srcPage.getSize();
    const geometry = computeExportPageGeometry({
      origWidthPt: origW,
      origHeightPt: origH,
      rotation,
      mode: options.mode,
      leftMarginRatio,
      rightMarginRatio,
    });

    const newPage = outDoc.addPage([geometry.totalWidthPt, geometry.totalHeightPt]);

    if (options.mode === 'with-margins') {
      drawMarginBackdrop({
        page: newPage,
        xPt: 0,
        widthPt: geometry.leftMarginWidthPt,
        heightPt: geometry.totalHeightPt,
        pattern: marginPattern,
        bgHex: marginPalette.bg,
        lineHex: marginLineHex,
        isLeft: true,
      });
      drawMarginBackdrop({
        page: newPage,
        xPt: geometry.pageOffsetXPt + geometry.pageWidthPt,
        widthPt: geometry.rightMarginWidthPt,
        heightPt: geometry.totalHeightPt,
        pattern: marginPattern,
        bgHex: marginPalette.bg,
        lineHex: marginLineHex,
        isLeft: false,
      });
    }

    // Incorpora a página original sem alterá-la
    const embeddedSrc = await outDoc.embedPage(srcPage);
    if (rotation === 0) {
      newPage.drawPage(embeddedSrc, {
        x: geometry.pageOffsetXPt,
        y: 0,
        width: geometry.pageWidthPt,
        height: geometry.pageHeightPt,
      });
    } else if (rotation === 90) {
      newPage.drawPage(embeddedSrc, {
        x: geometry.pageOffsetXPt + geometry.pageWidthPt,
        y: 0,
        width: origW,
        height: origH,
        rotate: { type: 'degrees', angle: 90 } as never,
      });
    } else if (rotation === 180) {
      newPage.drawPage(embeddedSrc, {
        x: geometry.pageOffsetXPt + geometry.pageWidthPt,
        y: geometry.pageHeightPt,
        width: origW,
        height: origH,
        rotate: { type: 'degrees', angle: 180 } as never,
      });
    } else if (rotation === 270) {
      newPage.drawPage(embeddedSrc, {
        x: geometry.pageOffsetXPt,
        y: geometry.pageHeightPt,
        width: origW,
        height: origH,
        rotate: { type: 'degrees', angle: 270 } as never,
      });
    }

    const ann = annotationsByPage[pageNum];
    if (ann) {
      // 1. Traços vetoriais (respeitando modo original vs com margens)
      for (const stroke of ann.strokes) {
        if (options.mode === 'original-overlay' && stroke.zone !== 'page') {
          continue;
        }
        drawVectorStrokeOnPdfPage({
          page: newPage,
          stroke,
          layout: geometry.layout,
          penSettings,
          appearance,
          marginBgHex: marginPalette.bg,
        });
      }

      // 2. Âncoras de texto destacado no PDF
      for (const anc of ann.pdfAnchors) {
        const union = getPdfAnchorUnionBandRect(anc, geometry.layout);
        if (!union) continue;
        newPage.drawRectangle({
          x: union.left,
          y: geometry.totalHeightPt - union.top - union.height,
          width: union.width,
          height: union.height,
          color: toPdfColor(accentColor || '#C47F2C'),
          opacity: 0.14,
          borderColor: toPdfColor(accentColor || '#C47F2C'),
          borderWidth: 0.6,
          borderOpacity: 0.45,
        });
      }

      // 3. Blocos de texto, imagens e recortes
      for (const block of ann.blocks) {
        if (options.mode === 'original-overlay' && block.zone !== 'page') {
          continue;
        }
        const rect = getBlockBandRect(block, geometry.layout);
        const pdfY = geometry.totalHeightPt - rect.top - rect.height;

        if (block.kind === 'text') {
          const textValue = block.text?.trim() ?? '';
          const blockBg =
            block.zone === 'page' ? pageSurfaceBg : marginPalette.bg;
          const borderHex = accentColor || '#8A7E72';
          const textHex =
            block.zone === 'page' ? '#18181B' : marginPalette.labelColor;

          if (textValue && hasNonWinAnsiChars(textValue)) {
            const pngBytes = await rasterizeUnicodeTextBlockToPng({
              text: textValue,
              widthPt: rect.width,
              heightPt: rect.height,
              fontSizePt: Math.max(8, Math.min(20, block.fontSize ?? 11)),
              textColorHex: textHex,
              bgColorHex: blockBg,
              borderColorHex: borderHex,
            });
            if (pngBytes) {
              const img = await outDoc.embedPng(pngBytes);
              newPage.drawImage(img, {
                x: rect.left,
                y: pdfY,
                width: rect.width,
                height: rect.height,
              });
              continue;
            }
          }

          newPage.drawRectangle({
            x: rect.left,
            y: pdfY,
            width: rect.width,
            height: rect.height,
            color: toPdfColor(blockBg),
            borderColor: toPdfColor(borderHex),
            borderWidth: 0.75,
            opacity: 0.95,
          });

          if (textValue) {
            const fontSize = Math.max(8, Math.min(18, block.fontSize ?? 11));
            const lines = wrapTextLines(
              textValue,
              Math.max(12, rect.width - 10),
              fontSize,
              helvetica,
            );
            const lineHeight = fontSize * 1.3;
            let cursorY = geometry.totalHeightPt - rect.top - fontSize - 5;
            for (const line of lines) {
              if (cursorY < pdfY + 3) break;
              newPage.drawText(sanitizeWinAnsiText(line), {
                x: rect.left + 5,
                y: cursorY,
                size: fontSize,
                font: helvetica,
                color: toPdfColor(textHex),
              });
              cursorY -= lineHeight;
            }
          }
        } else if ((block.kind === 'image' || block.kind === 'clip') && block.assetId) {
          let embedded = embeddedAssetCache.get(block.assetId);
          if (embedded === undefined) {
            const asset = await loadAsset(block.assetId);
            if (asset) {
              const converted = await assetBlobToEmbeddableBytes(asset);
              if (converted) {
                embedded =
                  converted.kind === 'png'
                    ? await outDoc.embedPng(converted.bytes)
                    : await outDoc.embedJpg(converted.bytes);
              } else {
                embedded = null;
              }
            } else {
              embedded = null;
            }
            embeddedAssetCache.set(block.assetId, embedded);
          }

          if (embedded) {
            newPage.drawImage(embedded, {
              x: rect.left,
              y: pdfY,
              width: rect.width,
              height: rect.height,
            });
            newPage.drawRectangle({
              x: rect.left,
              y: pdfY,
              width: rect.width,
              height: rect.height,
              borderColor: toPdfColor(accentColor || '#8A7E72'),
              borderWidth: 0.6,
              borderOpacity: 0.55,
            });
          }
        }
      }
    }

    exportedPageMap.set(pageNum, { page: newPage, geometry });

    // Cede controle para manter a interface responsiva e permitir cancelamento imediato
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }

  // 4. Ligações: curvas quando ambas as pontas estão no intervalo; caso contrário rótulo livro + página
  if (options.includeLinks && links.length > 0) {
    for (const link of links) {
      if (signal?.aborted) {
        throw new DOMException('Exportação cancelada.', 'AbortError');
      }
      const fromMatchesBook = link.from.bookHash === book.contentHash;
      const toMatchesBook = link.to.bookHash === book.contentHash;
      if (!fromMatchesBook && !toMatchesBook) continue;

      const bothSameBook = fromMatchesBook && toMatchesBook;
      const bothInRange =
        bothSameBook &&
        exportedSet.has(link.from.pageNumber) &&
        exportedSet.has(link.to.pageNumber);

      const linkColorHex = link.color || accentColor || '#C47F2C';
      const linkColor = toPdfColor(linkColorHex);

      if (bothInRange && link.from.pageNumber === link.to.pageNumber) {
        const entry = exportedPageMap.get(link.from.pageNumber);
        if (!entry) continue;
        const ann = annotationsByPage[link.from.pageNumber];
        const rA = resolveEndpointBandRect(
          link.from,
          ann,
          entry.geometry.layout,
          options.mode,
        );
        const rB = resolveEndpointBandRect(
          link.to,
          ann,
          entry.geometry.layout,
          options.mode,
        );
        if (rA && rB) {
          const { fromSide, toSide } = pickBestConnectionSides(rA, rB);
          const p0 = getRectHandlePoint(rA, fromSide);
          const p1 = getRectHandlePoint(rB, toSide);
          const curve = computeBezierCurve(p0, fromSide, p1, toSide);
          entry.page.drawSvgPath(curve.d, {
            x: 0,
            y: entry.geometry.totalHeightPt,
            borderColor: linkColor,
            borderWidth: 1.75,
            borderOpacity: 0.9,
          });
          entry.page.drawCircle({
            x: p0.x,
            y: entry.geometry.totalHeightPt - p0.y,
            size: 2.8,
            color: linkColor,
          });
          entry.page.drawCircle({
            x: p1.x,
            y: entry.geometry.totalHeightPt - p1.y,
            size: 2.8,
            color: linkColor,
          });
          if (link.label) {
            drawEndpointChip({
              page: entry.page,
              font: helvetica,
              xBand: curve.midX,
              yBand: curve.midY - 7,
              pageWidthPt: entry.geometry.totalWidthPt,
              pageHeightPt: entry.geometry.totalHeightPt,
              label: link.label,
              colorHex: linkColorHex,
            });
          }
          continue;
        }
      }

      // Pontas em páginas diferentes do mesmo intervalo OU fora do intervalo/livro
      const endpoints: Array<{
        ep: LinkEndpoint;
        partner: LinkEndpoint;
        isSameBookPartnerInRange: boolean;
      }> = [];
      if (fromMatchesBook && exportedSet.has(link.from.pageNumber)) {
        endpoints.push({
          ep: link.from,
          partner: link.to,
          isSameBookPartnerInRange:
            link.to.bookHash === book.contentHash &&
            exportedSet.has(link.to.pageNumber),
        });
      }
      if (toMatchesBook && exportedSet.has(link.to.pageNumber)) {
        endpoints.push({
          ep: link.to,
          partner: link.from,
          isSameBookPartnerInRange:
            link.from.bookHash === book.contentHash &&
            exportedSet.has(link.from.pageNumber),
        });
      }

      for (const item of endpoints) {
        const entry = exportedPageMap.get(item.ep.pageNumber);
        if (!entry) continue;
        const ann = annotationsByPage[item.ep.pageNumber];
        const rect = resolveEndpointBandRect(
          item.ep,
          ann,
          entry.geometry.layout,
          options.mode,
        );
        const anchorX = rect ? rect.left + rect.width / 2 : entry.geometry.totalWidthPt - 64;
        const anchorY = rect ? Math.max(8, rect.top - 16) : 20;

        if (item.isSameBookPartnerInRange) {
          // Ambas as pontas estão no intervalo exportado, em páginas distintas:
          // desenha arco indicador de curva + página destino + anotação PDF GoTo clicável.
          const targetEntry = exportedPageMap.get(item.partner.pageNumber);
          const goesForward = item.partner.pageNumber > item.ep.pageNumber;
          const endY = goesForward
            ? Math.min(entry.geometry.totalHeightPt - 10, anchorY + 18)
            : Math.max(10, anchorY - 18);
          const ctrlX = Math.min(entry.geometry.totalWidthPt - 12, anchorX + 26);
          const arcPath = `M ${anchorX.toFixed(1)} ${(anchorY + 8).toFixed(1)} Q ${ctrlX.toFixed(1)} ${((anchorY + endY) / 2).toFixed(1)}, ${(anchorX + 18).toFixed(1)} ${endY.toFixed(1)}`;
          entry.page.drawSvgPath(arcPath, {
            x: 0,
            y: entry.geometry.totalHeightPt,
            borderColor: linkColor,
            borderWidth: 1.5,
            borderOpacity: 0.9,
          });
          entry.page.drawCircle({
            x: anchorX,
            y: entry.geometry.totalHeightPt - (anchorY + 8),
            size: 2.5,
            color: linkColor,
          });

          const printedPartner = formatPrintedPage(
            item.partner.pageNumber,
            book.pageNumberRules,
          );
          const pageText = printedPartner
            ? `${printedPartner} (PDF ${item.partner.pageNumber})`
            : `p. ${item.partner.pageNumber}`;
          const labelText = link.label
            ? `${link.label} · ${pageText}`
            : `Ligação -> ${pageText}`;

          drawEndpointChip({
            page: entry.page,
            font: helvetica,
            xBand: anchorX + 36,
            yBand: endY - 7,
            pageWidthPt: entry.geometry.totalWidthPt,
            pageHeightPt: entry.geometry.totalHeightPt,
            label: labelText,
            colorHex: linkColorHex,
          });

          if (targetEntry) {
            try {
              const linkAnnot = outDoc.context.obj({
                Type: 'Annot',
                Subtype: 'Link',
                Rect: [
                  Math.max(0, anchorX - 24),
                  Math.max(0, entry.geometry.totalHeightPt - endY - 14),
                  Math.min(entry.geometry.totalWidthPt, anchorX + 96),
                  Math.min(entry.geometry.totalHeightPt, entry.geometry.totalHeightPt - endY + 8),
                ],
                Border: [0, 0, 0],
                Dest: [targetEntry.page.ref, PDFName.of('Fit')],
              });
              const ref = outDoc.context.register(linkAnnot);
              entry.page.node.addAnnot(ref);
            } catch {
              // Link visual preservado mesmo se anotação PDF GoTo não aplicar
            }
          }
        } else {
          // Ponta parceira fora do intervalo ou em outro livro -> rótulo com livro e página
          const partnerBook = booksByHash[item.partner.bookHash];
          const printedPartner = formatPrintedPage(
            item.partner.pageNumber,
            partnerBook?.pageNumberRules,
          );
          const rawLabel = formatCrossBookJumpLabel(
            partnerBook?.title ?? 'Outro livro',
            item.partner.pageNumber,
            24,
          );
          const fullLabel = printedPartner
            ? `${rawLabel} (${printedPartner})`
            : rawLabel;

          drawEndpointChip({
            page: entry.page,
            font: helvetica,
            xBand: anchorX,
            yBand: anchorY,
            pageWidthPt: entry.geometry.totalWidthPt,
            pageHeightPt: entry.geometry.totalHeightPt,
            label: link.label ? `${link.label} · ${fullLabel}` : fullLabel,
            colorHex: linkColorHex,
          });
        }
      }
    }
  }

  onProgress?.({
    current: exportedPages.length,
    total: exportedPages.length,
    pageNumber: exportedPages[exportedPages.length - 1] ?? 1,
    phase: 'finalizing',
  });

  if (signal?.aborted) {
    throw new DOMException('Exportação cancelada.', 'AbortError');
  }

  outDoc.setTitle(sanitizeWinAnsiText(`${book.title} (Anotado)`));
  outDoc.setProducer('Ktava');
  outDoc.setCreator('Ktava');

  const pdfBytes = await outDoc.save();
  return { pdfBytes, exportedPages };
}
