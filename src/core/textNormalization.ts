const COMBINING_MARKS_REGEX = /\p{Mn}+/gu;
const RTL_SCRIPT_REGEX =
  /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;

export interface NormalizedTextMapping {
  normalizedText: string;
  rawStartMap: number[];
  rawEndMap: number[];
}

function normalizeSingleChar(ch: string): string {
  // Trata travessão/maqaf hebraico (U+05BE) e hífens conectores suaves como espaço de separação na busca
  if (ch === '\u05BE' || ch === '\u00AD') {
    return ch === '\u05BE' ? ' ' : '';
  }

  const decomposed = ch.normalize('NFKD').replace(COMBINING_MARKS_REGEX, '');
  if (!decomposed) return '';

  // Ignora caracteres de formatação bidirecional/zero-width invisíveis ao indexar
  let out = '';
  for (const unit of decomposed) {
    const code = unit.charCodeAt(0);
    if (
      (code >= 0x200b && code <= 0x200f) ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069) ||
      code === 0xfeff
    ) {
      continue;
    }
    const lower = unit.toLowerCase();
    // Equivalência entre sigma final grego (ς) e sigma medial (σ)
    out += lower === 'ς' ? 'σ' : lower;
  }
  return out;
}

/**
 * Normaliza texto para busca ignorando maiúsculas/minúsculas, acentos latinos,
 * diacríticos politônicos gregos e niqqud/cantilação hebraica.
 */
export function normalizeForSearch(input: string): string {
  return normalizeWithRawMap(input).normalizedText;
}

/**
 * Normaliza texto mantendo mapeamento exato de cada caractere normalizado para
 * os índices no texto bruto original, permitindo destacar e extrair trechos sem cortar diacríticos.
 */
export function normalizeWithRawMap(rawText: string): NormalizedTextMapping {
  const rawStartMap: number[] = [];
  const rawEndMap: number[] = [];
  let normalizedText = '';
  let lastWasSpace = true;

  let i = 0;
  while (i < rawText.length) {
    const cp = rawText.codePointAt(i);
    if (cp === undefined) break;
    const charLen = cp > 0xffff ? 2 : 1;
    const rawUnit = rawText.slice(i, i + charLen);

    // Mantém agrupamento de marca combinante colada ao caractere base anterior
    if (/\p{Mn}/u.test(rawUnit)) {
      if (rawEndMap.length > 0 && !lastWasSpace) {
        rawEndMap[rawEndMap.length - 1] = i + charLen;
      }
      i += charLen;
      continue;
    }

    if (/\s/.test(rawUnit)) {
      if (!lastWasSpace && normalizedText.length > 0) {
        normalizedText += ' ';
        rawStartMap.push(i);
        rawEndMap.push(i + charLen);
        lastWasSpace = true;
      }
      i += charLen;
      continue;
    }

    const clean = normalizeSingleChar(rawUnit);
    if (!clean) {
      if (rawEndMap.length > 0 && !lastWasSpace) {
        rawEndMap[rawEndMap.length - 1] = i + charLen;
      }
      i += charLen;
      continue;
    }

    for (const c of clean) {
      if (c === ' ') {
        if (!lastWasSpace && normalizedText.length > 0) {
          normalizedText += ' ';
          rawStartMap.push(i);
          rawEndMap.push(i + charLen);
          lastWasSpace = true;
        }
      } else {
        normalizedText += c;
        rawStartMap.push(i);
        rawEndMap.push(i + charLen);
        lastWasSpace = false;
      }
    }

    i += charLen;
  }

  if (normalizedText.endsWith(' ')) {
    normalizedText = normalizedText.slice(0, -1);
    rawStartMap.pop();
    rawEndMap.pop();
  }

  return { normalizedText, rawStartMap, rawEndMap };
}

export function isRtlText(input: string): boolean {
  if (!input) return false;
  let rtlCount = 0;
  let letterCount = 0;
  for (const ch of input) {
    if (RTL_SCRIPT_REGEX.test(ch)) {
      rtlCount++;
      letterCount++;
    } else if (/\p{L}/u.test(ch)) {
      letterCount++;
    }
  }
  if (rtlCount === 0) return false;
  return rtlCount >= Math.max(1, Math.floor(letterCount * 0.25));
}

export function reverseStringCodePoints(input: string): string {
  return Array.from(input).reverse().join('');
}

export interface SearchExcerptMatch {
  snippet: string;
  before: string;
  match: string;
  after: string;
  isRtl: boolean;
}

/**
 * Encontra a primeira ocorrência de `normalizedQuery` dentro de `rawText` (ou via `normalizedText` pré-calculado)
 * tolerando diacríticos latinos/gregos/hebraicos e ordem visual invertida em PDFs RTL legados.
 */
export function extractSearchExcerpt(
  rawText: string,
  query: string,
  precomputedNormalizedText?: string,
  contextChars = 42,
): SearchExcerptMatch | null {
  const normalizedQuery = normalizeForSearch(query);
  if (!normalizedQuery) return null;

  const isQueryRtl = isRtlText(normalizedQuery);
  const visualFallbackQuery =
    isQueryRtl && Array.from(normalizedQuery).length >= 3
      ? reverseStringCodePoints(normalizedQuery)
      : null;

  // Caminho rápido para páginas sem match quando já temos o texto normalizado salvo
  if (precomputedNormalizedText !== undefined) {
    const hasLogical = precomputedNormalizedText.includes(normalizedQuery);
    const hasVisual =
      !hasLogical &&
      visualFallbackQuery !== null &&
      precomputedNormalizedText.includes(visualFallbackQuery);
    if (!hasLogical && !hasVisual) {
      return null;
    }
  }

  const mapped = normalizeWithRawMap(rawText);
  let matchIdx = mapped.normalizedText.indexOf(normalizedQuery);
  let matchedLen = normalizedQuery.length;

  if (matchIdx === -1 && visualFallbackQuery) {
    matchIdx = mapped.normalizedText.indexOf(visualFallbackQuery);
    matchedLen = visualFallbackQuery.length;
  }

  if (matchIdx === -1) return null;

  const rawMatchStart = mapped.rawStartMap[matchIdx] ?? 0;
  const rawMatchEnd =
    mapped.rawEndMap[
      Math.min(mapped.rawEndMap.length - 1, matchIdx + matchedLen - 1)
    ] ?? rawText.length;

  // Avança/recua sem cortar marcas combinantes UTF-16
  let snippetStart = Math.max(0, rawMatchStart - contextChars);
  while (
    snippetStart > 0 &&
    snippetStart < rawMatchStart &&
    /\p{Mn}/u.test(rawText.slice(snippetStart, snippetStart + 1))
  ) {
    snippetStart--;
  }

  let snippetEnd = Math.min(rawText.length, rawMatchEnd + contextChars);
  while (
    snippetEnd < rawText.length &&
    /\p{Mn}/u.test(rawText.slice(snippetEnd, snippetEnd + 1))
  ) {
    snippetEnd++;
  }

  const prefixEllipsis = snippetStart > 0 ? '…' : '';
  const suffixEllipsis = snippetEnd < rawText.length ? '…' : '';

  const before = prefixEllipsis + rawText.slice(snippetStart, rawMatchStart);
  const match = rawText.slice(rawMatchStart, rawMatchEnd);
  const after = rawText.slice(rawMatchEnd, snippetEnd) + suffixEllipsis;
  const snippet = `${before}${match}${after}`.replace(/\s+/g, ' ').trim();

  return {
    snippet,
    before,
    match,
    after,
    isRtl: isQueryRtl || isRtlText(snippet),
  };
}

/**
 * Sanitiza títulos de marcadores/sumário de PDF tolerando hebraico, grego,
 * símbolos tipográficos e caracteres de controle ou codificação defeituosa.
 */
export function sanitizeOutlineTitle(rawTitle: unknown): string {
  if (typeof rawTitle !== 'string') return 'Marcador sem título';
  let out = '';
  for (let i = 0; i < rawTitle.length; i++) {
    const code = rawTitle.charCodeAt(i);
    // Remove controles C0/C1 e caractere nulo/BOM
    if (
      code <= 0x1f ||
      (code >= 0x7f && code <= 0x9f) ||
      code === 0xfeff ||
      code === 0xfffd
    ) {
      if (code === 0x09 || code === 0x0a || code === 0x0d) {
        out += ' ';
      }
      continue;
    }
    // Substitui surrogate solitário por nada para evitar quebra em renderização/JSON
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = rawTitle.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += rawTitle[i] + rawTitle[i + 1];
        i++;
      }
      continue;
    }
    if (code >= 0xdc00 && code <= 0xdfff) {
      continue;
    }
    out += rawTitle[i];
  }

  let normalized = out.replace(/\s+/g, ' ').trim();
  try {
    normalized = normalized.normalize('NFC');
  } catch {
    // Mantém string se a normalização falhar
  }
  return normalized || 'Marcador sem título';
}

export interface PdfRawTextItem {
  str: string;
  hasEOL?: boolean;
  width?: number;
  height?: number;
  transform?: number[] | Float32Array;
}

/**
 * Monta o texto bruto de uma página PDF preservando ordem de leitura em linhas
 * LTR e RTL (hebraico/árabe) sem quebrar palavras em runs contíguos.
 */
export function assemblePdfTextItems(items: PdfRawTextItem[]): string {
  if (!items || items.length === 0) return '';

  interface IndexedSpan {
    str: string;
    hasEOL: boolean;
    x: number;
    y: number;
    width: number;
    height: number;
    hasGeom: boolean;
  }

  const spans: IndexedSpan[] = [];
  for (const it of items) {
    if (!it || typeof it.str !== 'string') continue;
    if (!it.str && !it.hasEOL) continue;
    const tr = it.transform;
    const hasGeom = Boolean(tr && tr.length >= 6);
    const x = hasGeom ? Number(tr![4]) : 0;
    const y = hasGeom ? Number(tr![5]) : 0;
    const h = Math.max(
      4,
      it.height && Number.isFinite(it.height)
        ? Math.abs(it.height)
        : hasGeom
          ? Math.hypot(Number(tr![0]), Number(tr![1])) || 10
          : 10,
    );
    const w =
      it.width && Number.isFinite(it.width) && it.width > 0 ? it.width : 0;
    spans.push({
      str: it.str,
      hasEOL: Boolean(it.hasEOL),
      x,
      y,
      width: w,
      height: h,
      hasGeom,
    });
  }

  if (spans.length === 0) return '';

  const allHaveGeom = spans.every((s) => s.hasGeom);
  if (!allHaveGeom) {
    return spans
      .map((s) => s.str)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // Agrupa em linhas por proximidade vertical de baseline (y) ou flag hasEOL
  const lines: IndexedSpan[][] = [];
  let currentLine: IndexedSpan[] = [];
  let currentBaselineY = spans[0].y;
  let currentHeight = spans[0].height;

  for (const sp of spans) {
    const tol = Math.max(4, Math.min(currentHeight, sp.height) * 0.55);
    if (
      currentLine.length > 0 &&
      Math.abs(sp.y - currentBaselineY) > tol
    ) {
      lines.push(currentLine);
      currentLine = [sp];
      currentBaselineY = sp.y;
      currentHeight = sp.height;
    } else {
      currentLine.push(sp);
      currentBaselineY =
        (currentBaselineY * (currentLine.length - 1) + sp.y) /
        currentLine.length;
    }
    if (sp.hasEOL) {
      lines.push(currentLine);
      currentLine = [];
      currentBaselineY = sp.y;
      currentHeight = sp.height;
    }
  }
  if (currentLine.length > 0) {
    lines.push(currentLine);
  }

  const lineStrings: string[] = [];
  for (const line of lines) {
    const joinedRough = line.map((s) => s.str).join('');
    if (!joinedRough.trim()) continue;
    const rtl = isRtlText(joinedRough);
    const ordered = [...line].sort((a, b) => (rtl ? b.x - a.x : a.x - b.x));

    let text = '';
    let prevEndEdge: number | null = null;
    for (const sp of ordered) {
      if (!sp.str) continue;
      if (!text) {
        text = sp.str;
      } else {
        const alreadySpaced = text.endsWith(' ') || sp.str.startsWith(' ');
        let gapNeedsSpace = false;
        if (!alreadySpaced && prevEndEdge !== null) {
          const gap = rtl
            ? prevEndEdge - (sp.x + sp.width)
            : sp.x - prevEndEdge;
          if (gap > sp.height * 0.18) {
            gapNeedsSpace = true;
          }
        }
        text += (gapNeedsSpace ? ' ' : '') + sp.str;
      }
      prevEndEdge = rtl ? sp.x : sp.x + sp.width;
    }

    const cleaned = text.replace(/\s+/g, ' ').trim();
    if (cleaned) {
      lineStrings.push(cleaned);
    }
  }

  return lineStrings.join(' ').replace(/\s+/g, ' ').trim();
}

/**
 * Dado os runs textuais de uma página e o termo de busca, retorna os índices
 * dos runs que participam de qualquer ocorrência (tolerando acentos, diacríticos
 * gregos/hebraicos, quebra de palavra entre runs e RTL visual legado).
 */
export function findMatchingTextRunIndices(
  runs: Array<{ str: string }>,
  query: string,
): number[] {
  const normalizedQuery = normalizeForSearch(query);
  if (!normalizedQuery || runs.length === 0) return [];

  const isQueryRtl = isRtlText(normalizedQuery);
  const queries = [normalizedQuery];
  if (isQueryRtl && Array.from(normalizedQuery).length >= 3) {
    queries.push(reverseStringCodePoints(normalizedQuery));
  }

  const runRanges: Array<{ index: number; start: number; end: number }> = [];
  let joinedNorm = '';

  for (let i = 0; i < runs.length; i++) {
    const normRun = normalizeForSearch(runs[i].str);
    if (!normRun) continue;
    if (joinedNorm.length > 0 && !joinedNorm.endsWith(' ')) {
      joinedNorm += ' ';
    }
    const start = joinedNorm.length;
    joinedNorm += normRun;
    runRanges.push({ index: i, start, end: joinedNorm.length });
  }

  // Também testa concatenação preservando apenas espaços explicitamente presentes nos runs
  const compactRunRanges: Array<{ index: number; start: number; end: number }> = [];
  let compactNorm = '';
  let hadTrailingSpace = false;
  for (let i = 0; i < runs.length; i++) {
    const rawStr = runs[i].str;
    const normRun = normalizeForSearch(rawStr);
    if (!normRun) {
      if (/\s/.test(rawStr)) hadTrailingSpace = true;
      continue;
    }
    const hasLeadingSpace = /^\s/.test(rawStr);
    if (
      compactNorm.length > 0 &&
      (hadTrailingSpace || hasLeadingSpace) &&
      !compactNorm.endsWith(' ')
    ) {
      compactNorm += ' ';
    }
    const start = compactNorm.length;
    compactNorm += normRun;
    compactRunRanges.push({ index: i, start, end: compactNorm.length });
    hadTrailingSpace = /\s$/.test(rawStr);
  }

  const matchedSet = new Set<number>();

  const markOverlaps = (
    haystack: string,
    ranges: Array<{ index: number; start: number; end: number }>,
    q: string,
  ) => {
    let from = 0;
    while (from < haystack.length) {
      const idx = haystack.indexOf(q, from);
      if (idx === -1) break;
      const hitEnd = idx + q.length;
      for (const r of ranges) {
        if (r.end > idx && r.start < hitEnd) {
          matchedSet.add(r.index);
        }
      }
      from = idx + Math.max(1, q.length);
    }
  };

  for (const q of queries) {
    markOverlaps(joinedNorm, runRanges, q);
    if (matchedSet.size === 0) {
      markOverlaps(compactNorm, compactRunRanges, q);
    }
  }

  return Array.from(matchedSet).sort((a, b) => a - b);
}
