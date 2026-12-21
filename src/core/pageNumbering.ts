import type { PageNumberOffsetRule } from '../types/ktava';

export interface PrintedPageFormat {
  pdfPage: number;
  printedLabel: string | null;
  rule: PageNumberOffsetRule | null;
}

export type PageJumpKind = 'pdf' | 'printed';

export interface PageJumpResolution {
  pdfPage: number;
  usedKind: PageJumpKind;
  printedLabel: string | null;
  ambiguousWithPdfPage: number | null;
  ambiguousWithPrintedPdfPage: number | null;
}

export function normalizeOffsetRules(
  rules?: PageNumberOffsetRule[] | null,
): PageNumberOffsetRule[] {
  if (!rules || rules.length === 0) return [];
  const deduped = new Map<number, PageNumberOffsetRule>();
  for (const r of rules) {
    if (!Number.isFinite(r.pdfStartPage) || r.pdfStartPage < 1) continue;
    const pdfStartPage = Math.floor(r.pdfStartPage);
    const printedStartNumber = Number.isFinite(r.printedStartNumber)
      ? Math.floor(r.printedStartNumber)
      : 1;
    const prefix = r.prefix?.trim() ? r.prefix.trim() : undefined;
    deduped.set(pdfStartPage, {
      id: r.id,
      pdfStartPage,
      printedStartNumber,
      prefix,
    });
  }
  return Array.from(deduped.values()).sort(
    (a, b) => a.pdfStartPage - b.pdfStartPage,
  );
}

export function formatRulePrintedValue(
  rule: PageNumberOffsetRule,
  pdfPage: number,
): string | null {
  if (pdfPage < rule.pdfStartPage) return null;
  const offset = pdfPage - rule.pdfStartPage;
  const prefix = rule.prefix?.trim() ?? '';

  // Quando printedStartNumber <= 0 com prefixo textual (ex.: prefix "xii", start 0),
  // a primeira página recebe o prefixo literal e eventuais páginas seguintes recebem prefixo + deslocamento.
  if (rule.printedStartNumber <= 0) {
    if (!prefix) {
      return String(Math.max(1, 1 + offset));
    }
    return offset === 0 ? prefix : `${prefix}+${offset}`;
  }

  const num = rule.printedStartNumber + offset;
  return prefix ? `${prefix}${num}` : String(num);
}

export function formatPrintedPage(
  pdfPage: number,
  rules?: PageNumberOffsetRule[] | null,
): PrintedPageFormat {
  const safePdfPage = Math.max(1, Math.floor(pdfPage));
  const sorted = normalizeOffsetRules(rules);
  if (sorted.length === 0) {
    return { pdfPage: safePdfPage, printedLabel: null, rule: null };
  }

  let matched: PageNumberOffsetRule | null = null;
  for (const rule of sorted) {
    if (rule.pdfStartPage <= safePdfPage) {
      matched = rule;
    } else {
      break;
    }
  }

  if (!matched) {
    return { pdfPage: safePdfPage, printedLabel: null, rule: null };
  }

  return {
    pdfPage: safePdfPage,
    printedLabel: formatRulePrintedValue(matched, safePdfPage),
    rule: matched,
  };
}

export function formatCompactPageBadge(
  pdfPage: number,
  totalPages: number,
  rules?: PageNumberOffsetRule[] | null,
): string {
  const { printedLabel } = formatPrintedPage(pdfPage, rules);
  if (printedLabel) {
    return `Imp. ${printedLabel} · PDF ${pdfPage}/${totalPages}`;
  }
  return `p. ${pdfPage}/${totalPages}`;
}

export function resolvePrintedToPdfPage(
  rawInput: string,
  totalPdfPages: number,
  rules?: PageNumberOffsetRule[] | null,
): { pdfPage: number; printedLabel: string } | null {
  const clean = rawInput.trim().toLocaleLowerCase('pt-BR');
  if (!clean || totalPdfPages < 1) return null;

  const sorted = normalizeOffsetRules(rules);
  if (sorted.length === 0) return null;

  for (let i = 0; i < sorted.length; i++) {
    const rule = sorted[i];
    const nextStart = sorted[i + 1]?.pdfStartPage ?? totalPdfPages + 1;
    const rangeEnd = Math.min(totalPdfPages, nextStart - 1);
    if (rule.pdfStartPage > rangeEnd) continue;

    const prefixLower = (rule.prefix?.trim() ?? '').toLocaleLowerCase('pt-BR');

    if (rule.printedStartNumber <= 0) {
      for (let p = rule.pdfStartPage; p <= rangeEnd; p++) {
        const label = formatRulePrintedValue(rule, p);
        if (label && label.toLocaleLowerCase('pt-BR') === clean) {
          return { pdfPage: p, printedLabel: label };
        }
      }
      continue;
    }

    const rangeLen = rangeEnd - rule.pdfStartPage + 1;
    const minPrinted = rule.printedStartNumber;
    const maxPrinted = rule.printedStartNumber + rangeLen - 1;

    let numericCandidate: number | null = null;
    if (prefixLower) {
      if (clean.startsWith(prefixLower)) {
        const rest = clean.slice(prefixLower.length).trim();
        if (/^\d+$/.test(rest)) {
          numericCandidate = parseInt(rest, 10);
        }
      } else if (/^\d+$/.test(clean)) {
        // Também permite digitar só o número se não houver ambiguidade melhor sem prefixo
        numericCandidate = parseInt(clean, 10);
      }
    } else if (/^\d+$/.test(clean)) {
      numericCandidate = parseInt(clean, 10);
    }

    if (
      numericCandidate !== null &&
      numericCandidate >= minPrinted &&
      numericCandidate <= maxPrinted
    ) {
      // Se o intervalo tem prefixo e usuário digitou sem prefixo, só usa caso nenhum intervalo sem prefixo case depois;
      // mas como prefixLower é verificado primeiro quando coincide, vamos checar match exato primeiro.
      if (!prefixLower || clean.startsWith(prefixLower)) {
        const pdfPage =
          rule.pdfStartPage + (numericCandidate - rule.printedStartNumber);
        const printedLabel = formatRulePrintedValue(rule, pdfPage) ?? clean;
        return { pdfPage, printedLabel };
      }
    }
  }

  // Segunda passagem: permite número puro casar com regra que tinha prefixo caso não tenha casado exato acima
  if (/^\d+$/.test(clean)) {
    const num = parseInt(clean, 10);
    for (let i = 0; i < sorted.length; i++) {
      const rule = sorted[i];
      if (rule.printedStartNumber <= 0) continue;
      const nextStart = sorted[i + 1]?.pdfStartPage ?? totalPdfPages + 1;
      const rangeEnd = Math.min(totalPdfPages, nextStart - 1);
      if (rule.pdfStartPage > rangeEnd) continue;
      const maxPrinted =
        rule.printedStartNumber + (rangeEnd - rule.pdfStartPage);
      if (num >= rule.printedStartNumber && num <= maxPrinted) {
        const pdfPage = rule.pdfStartPage + (num - rule.printedStartNumber);
        const printedLabel = formatRulePrintedValue(rule, pdfPage) ?? clean;
        return { pdfPage, printedLabel };
      }
    }
  }

  return null;
}

export function parsePageJumpInput(
  rawInput: string,
  totalPdfPages: number,
  rules?: PageNumberOffsetRule[] | null,
  preferredKind: PageJumpKind | 'auto' = 'auto',
): PageJumpResolution | null {
  const trimmed = rawInput.trim();
  if (!trimmed || totalPdfPages < 1) return null;

  const lower = trimmed.toLocaleLowerCase('pt-BR');
  let forcedKind: PageJumpKind | null = null;
  let valueStr = trimmed;

  if (/^(pdf|p)\s*:\s*\d+$/i.test(lower)) {
    forcedKind = 'pdf';
    valueStr = lower.replace(/^(pdf|p)\s*:\s*/, '');
  } else if (/^(imp|impressa|i)\s*:\s*.+$/i.test(lower)) {
    forcedKind = 'printed';
    valueStr = trimmed.replace(/^(imp|impressa|i)\s*:\s*/i, '');
  }

  const numericOnly = /^\d+$/.test(valueStr) ? parseInt(valueStr, 10) : null;
  const pdfCandidate =
    numericOnly !== null && numericOnly >= 1 && numericOnly <= totalPdfPages
      ? numericOnly
      : null;

  const printedCandidate = resolvePrintedToPdfPage(
    valueStr,
    totalPdfPages,
    rules,
  );

  if (forcedKind === 'pdf') {
    if (pdfCandidate === null) return null;
    return {
      pdfPage: pdfCandidate,
      usedKind: 'pdf',
      printedLabel: formatPrintedPage(pdfCandidate, rules).printedLabel,
      ambiguousWithPdfPage: null,
      ambiguousWithPrintedPdfPage: printedCandidate?.pdfPage ?? null,
    };
  }

  if (forcedKind === 'printed') {
    if (!printedCandidate) return null;
    return {
      pdfPage: printedCandidate.pdfPage,
      usedKind: 'printed',
      printedLabel: printedCandidate.printedLabel,
      ambiguousWithPdfPage: pdfCandidate,
      ambiguousWithPrintedPdfPage: null,
    };
  }

  if (preferredKind === 'pdf') {
    if (pdfCandidate !== null) {
      return {
        pdfPage: pdfCandidate,
        usedKind: 'pdf',
        printedLabel: formatPrintedPage(pdfCandidate, rules).printedLabel,
        ambiguousWithPdfPage: null,
        ambiguousWithPrintedPdfPage:
          printedCandidate && printedCandidate.pdfPage !== pdfCandidate
            ? printedCandidate.pdfPage
            : null,
      };
    }
    if (printedCandidate) {
      return {
        pdfPage: printedCandidate.pdfPage,
        usedKind: 'printed',
        printedLabel: printedCandidate.printedLabel,
        ambiguousWithPdfPage: null,
        ambiguousWithPrintedPdfPage: null,
      };
    }
    return null;
  }

  // 'auto' ou 'printed': prioriza numeração impressa quando houver regra correspondente
  if (printedCandidate) {
    return {
      pdfPage: printedCandidate.pdfPage,
      usedKind: 'printed',
      printedLabel: printedCandidate.printedLabel,
      ambiguousWithPdfPage:
        pdfCandidate !== null && pdfCandidate !== printedCandidate.pdfPage
          ? pdfCandidate
          : null,
      ambiguousWithPrintedPdfPage: null,
    };
  }

  if (pdfCandidate !== null) {
    return {
      pdfPage: pdfCandidate,
      usedKind: 'pdf',
      printedLabel: formatPrintedPage(pdfCandidate, rules).printedLabel,
      ambiguousWithPdfPage: null,
      ambiguousWithPrintedPdfPage: null,
    };
  }

  return null;
}
