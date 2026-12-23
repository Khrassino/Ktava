import type { NotebookPalette } from './notebookStyle';

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export interface HslColor {
  h: number; // 0..360
  s: number; // 0..1
  l: number; // 0..1
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function rgbToHsl({ r, g, b }: RgbColor): HslColor {
  const rn = clamp(r / 255, 0, 1);
  const gn = clamp(g / 255, 0, 1);
  const bn = clamp(b / 255, 0, 1);
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  const l = (max + min) / 2;

  if (d === 0) return { h: 0, s: 0, l };

  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) {
    h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
  } else if (max === gn) {
    h = ((bn - rn) / d + 2) / 6;
  } else {
    h = ((rn - gn) / d + 4) / 6;
  }
  return { h: h * 360, s, l };
}

export function hslToRgb({ h, s, l }: HslColor): RgbColor {
  const hn = (((h % 360) + 360) % 360) / 360;
  const sc = clamp(s, 0, 1);
  const lc = clamp(l, 0, 1);

  if (sc === 0) {
    const v = Math.round(lc * 255);
    return { r: v, g: v, b: v };
  }

  const hue2rgb = (p: number, q: number, t: number): number => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };

  const q = lc < 0.5 ? lc * (1 + sc) : lc + sc - lc * sc;
  const p = 2 * lc - q;

  return {
    r: Math.round(hue2rgb(p, q, hn + 1 / 3) * 255),
    g: Math.round(hue2rgb(p, q, hn) * 255),
    b: Math.round(hue2rgb(p, q, hn - 1 / 3) * 255),
  };
}

export function rgbToHex({ r, g, b }: RgbColor): string {
  const toHex = (n: number) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/**
 * Extrai a cor dominante mais representativa de um buffer RGBA de mini-capa.
 * Prioriza cores com saturação real (ex.: uma capa amarela com texto preto
 * retorna o amarelo, não o branco do papel ou o preto do texto).
 */
export function sampleDominantRgbFromImageData(
  data: Uint8ClampedArray,
): RgbColor | null {
  if (!data || data.length < 4) return null;

  // Buckets de matiz (18 faixas de 20°) para evitar que cores opostas se cancelem
  const hueBins = Array.from({ length: 18 }, () => ({
    weight: 0,
    r: 0,
    g: 0,
    b: 0,
  }));

  let neutralWeight = 0;
  let neutralR = 0;
  let neutralG = 0;
  let neutralB = 0;

  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a < 180) continue;

    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const { h, s, l } = rgbToHsl({ r, g, b });

    // Ignora branco quase puro e preto absoluto na escolha do tom principal
    if (s >= 0.16 && l >= 0.08 && l <= 0.92) {
      const satBoost = 0.35 + s * 1.65;
      const lumWeight = 1 - Math.abs(l - 0.52) * 0.72;
      const w = satBoost * Math.max(0.2, lumWeight);
      const binIdx = Math.min(17, Math.floor(h / 20));
      const bin = hueBins[binIdx];
      bin.weight += w;
      bin.r += r * w;
      bin.g += g * w;
      bin.b += b * w;
    } else if (l >= 0.06 && l <= 0.95) {
      const w = 0.6;
      neutralWeight += w;
      neutralR += r * w;
      neutralG += g * w;
      neutralB += b * w;
    }
  }

  let bestBin = hueBins[0];
  for (let i = 1; i < hueBins.length; i++) {
    if (hueBins[i].weight > bestBin.weight) {
      bestBin = hueBins[i];
    }
  }

  // Se houver uma família cromática clara (mesmo em capa editorial com muito fundo claro)
  if (bestBin.weight > 4) {
    return {
      r: Math.round(bestBin.r / bestBin.weight),
      g: Math.round(bestBin.g / bestBin.weight),
      b: Math.round(bestBin.b / bestBin.weight),
    };
  }

  if (neutralWeight > 0) {
    return {
      r: Math.round(neutralR / neutralWeight),
      g: Math.round(neutralG / neutralWeight),
      b: Math.round(neutralB / neutralWeight),
    };
  }

  return null;
}

/**
 * Gera uma paleta completa e harmônica de capa/lombada/elástico/xadrez/ondas
 * a partir de um tom RGB extraído da primeira página do PDF.
 */
export function derivePaletteFromRgb(rgb: RgbColor): NotebookPalette {
  const hsl = rgbToHsl(rgb);
  const isNeutral = hsl.s < 0.14;
  const h = isNeutral ? 36 : hsl.h;
  const baseSat = isNeutral ? clamp(hsl.s, 0.08, 0.18) : clamp(hsl.s, 0.34, 0.78);
  const baseLum = isNeutral
    ? clamp(hsl.l, 0.24, 0.72)
    : clamp(hsl.l, 0.28, 0.62);

  const baseRgb = hslToRgb({ h, s: baseSat, l: baseLum });
  const spineRgb = hslToRgb({
    h,
    s: clamp(baseSat + 0.06, 0.1, 0.85),
    l: clamp(baseLum - 0.16, 0.14, 0.46),
  });
  const softRgb = hslToRgb({
    h,
    s: clamp(baseSat * 0.72, 0.1, 0.58),
    l: clamp(Math.max(baseLum + 0.18, 0.68), 0.62, 0.84),
  });
  const softInkRgb = hslToRgb({
    h,
    s: clamp(baseSat * 0.85, 0.18, 0.65),
    l: 0.17,
  });
  const accentBandRgb = hslToRgb({
    h: (h + 10) % 360,
    s: clamp(baseSat + 0.08, 0.18, 0.86),
    l: clamp(baseLum - 0.04, 0.24, 0.56),
  });
  const elasticRgb = hslToRgb({
    h,
    s: clamp(baseSat + 0.08, 0.16, 0.78),
    l: clamp(baseLum - 0.12, 0.18, 0.42),
  });
  const highlightRgb = hslToRgb({
    h,
    s: clamp(baseSat * 0.7, 0.12, 0.7),
    l: clamp(baseLum + 0.28, 0.72, 0.94),
  });
  const shadowRgb = hslToRgb({
    h,
    s: clamp(baseSat * 0.8, 0.1, 0.6),
    l: 0.08,
  });
  const stitchRgb = hslToRgb({
    h,
    s: clamp(baseSat * 0.55, 0.08, 0.6),
    l: baseLum > 0.5 ? 0.16 : 0.9,
  });

  // Paleta de xadrez bem contrastada na mesma família cromática da capa
  const check1 = rgbToHex(baseRgb);
  const check2 = rgbToHex(hslToRgb({ h, s: clamp(baseSat * 0.45, 0.08, 0.45), l: 0.9 }));
  const check3 = rgbToHex(hslToRgb({ h: (h + 16) % 360, s: clamp(baseSat * 0.78, 0.16, 0.72), l: clamp(baseLum + 0.14, 0.46, 0.74) }));
  const check4 = rgbToHex(spineRgb);

  // Paleta de ondas em 3 camadas orgânicas usando o próprio tom da capa
  const wave1 = rgbToHex(spineRgb);
  const wave2 = rgbToHex(baseRgb);
  const wave3 = rgbToHex(hslToRgb({ h: (h + 14) % 360, s: clamp(baseSat * 0.65, 0.12, 0.68), l: clamp(Math.max(baseLum + 0.22, 0.72), 0.66, 0.88) }));

  const ink = baseLum > 0.56 ? rgbToHex(softInkRgb) : '#F8F6F1';

  return {
    name: 'adaptada',
    base: rgbToHex(baseRgb),
    spine: rgbToHex(spineRgb),
    edgeHighlight: `rgba(${highlightRgb.r}, ${highlightRgb.g}, ${highlightRgb.b}, 0.28)`,
    edgeShadow: `rgba(${shadowRgb.r}, ${shadowRgb.g}, ${shadowRgb.b}, 0.58)`,
    stitch: `rgba(${stitchRgb.r}, ${stitchRgb.g}, ${stitchRgb.b}, ${baseLum > 0.5 ? 0.46 : 0.48})`,
    ink,
    softSurface: rgbToHex(softRgb),
    softInk: rgbToHex(softInkRgb),
    accentBand: rgbToHex(accentBandRgb),
    elasticColor: rgbToHex(elasticRgb),
    checkColors: [check1, check2, check3, check4],
    waveColors: [wave1, wave2, wave3],
  };
}

const paletteCache = new Map<string, NotebookPalette>();

function buildCacheKey(dataUrl: string): string {
  return `${dataUrl.length}:${dataUrl.slice(0, 48)}:${dataUrl.slice(-48)}`;
}

export function getCachedCoverPalette(dataUrl: string | null | undefined): NotebookPalette | null {
  if (!dataUrl) return null;
  return paletteCache.get(buildCacheKey(dataUrl)) ?? null;
}

export async function extractCoverPalette(
  dataUrl: string,
): Promise<NotebookPalette | null> {
  if (!dataUrl || typeof document === 'undefined') return null;

  const key = buildCacheKey(dataUrl);
  const cached = paletteCache.get(key);
  if (cached) return cached;

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('cover-load-error'));
      el.src = dataUrl;
    });

    const w = 28;
    const h = 36;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;

    ctx.drawImage(img, 0, 0, w, h);
    const imageData = ctx.getImageData(0, 0, w, h).data;
    const dominant = sampleDominantRgbFromImageData(imageData);
    if (!dominant) return null;

    const palette = derivePaletteFromRgb(dominant);
    paletteCache.set(key, palette);
    return palette;
  } catch {
    return null;
  }
}
