import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatCompactPageBadge,
  formatPrintedPage,
  parsePageJumpInput,
  resolvePrintedToPdfPage,
} from './pageNumbering';
import type { PageNumberOffsetRule } from '../types/ktava';

const SAMPLE_RULES: PageNumberOffsetRule[] = [
  { id: 'r1', pdfStartPage: 4, printedStartNumber: 0, prefix: 'xii' },
  { id: 'r2', pdfStartPage: 5, printedStartNumber: 1, prefix: 'Intro-' },
  { id: 'r3', pdfStartPage: 1042, printedStartNumber: 1010 },
];

test('formatPrintedPage handles front-matter before rules, single prefix label, prefixed interval, and large offset (PDF 1042 = printed 1010)', () => {
  assert.equal(formatPrintedPage(2, SAMPLE_RULES).printedLabel, null);
  assert.equal(formatPrintedPage(4, SAMPLE_RULES).printedLabel, 'xii');
  assert.equal(formatPrintedPage(5, SAMPLE_RULES).printedLabel, 'Intro-1');
  assert.equal(formatPrintedPage(8, SAMPLE_RULES).printedLabel, 'Intro-4');
  assert.equal(formatPrintedPage(1042, SAMPLE_RULES).printedLabel, '1010');
  assert.equal(formatPrintedPage(1050, SAMPLE_RULES).printedLabel, '1018');
});

test('resolvePrintedToPdfPage resolves prefixed, Roman/label, and unprefixed printed page inputs accurately', () => {
  const r1 = resolvePrintedToPdfPage('xii', 1200, SAMPLE_RULES);
  assert.equal(r1?.pdfPage, 4);

  const r2 = resolvePrintedToPdfPage('intro-3', 1200, SAMPLE_RULES);
  assert.equal(r2?.pdfPage, 7);

  const r3 = resolvePrintedToPdfPage('1010', 1200, SAMPLE_RULES);
  assert.equal(r3?.pdfPage, 1042);
  assert.equal(r3?.printedLabel, '1010');

  assert.equal(resolvePrintedToPdfPage('9999', 1200, SAMPLE_RULES), null);
});

test('parsePageJumpInput accepts both PDF and printed page numbers and reports which numbering is active', () => {
  const autoPrinted = parsePageJumpInput('1010', 1200, SAMPLE_RULES, 'auto');
  assert.equal(autoPrinted?.usedKind, 'printed');
  assert.equal(autoPrinted?.pdfPage, 1042);
  assert.equal(autoPrinted?.ambiguousWithPdfPage, 1010);

  const forcedPdf = parsePageJumpInput('pdf:1010', 1200, SAMPLE_RULES, 'auto');
  assert.equal(forcedPdf?.usedKind, 'pdf');
  assert.equal(forcedPdf?.pdfPage, 1010);

  const prefPdf = parsePageJumpInput('1010', 1200, SAMPLE_RULES, 'pdf');
  assert.equal(prefPdf?.usedKind, 'pdf');
  assert.equal(prefPdf?.pdfPage, 1010);
  assert.equal(prefPdf?.ambiguousWithPrintedPdfPage, 1042);

  const prefixOnly = parsePageJumpInput('xii', 1200, SAMPLE_RULES, 'pdf');
  assert.equal(prefixOnly?.usedKind, 'printed');
  assert.equal(prefixOnly?.pdfPage, 4);

  assert.equal(
    formatCompactPageBadge(1042, 1200, SAMPLE_RULES),
    'Imp. 1010 · PDF 1042/1200',
  );
  assert.equal(
    formatCompactPageBadge(2, 1200, SAMPLE_RULES),
    'p. 2/1200',
  );
});
