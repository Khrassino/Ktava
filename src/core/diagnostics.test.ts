import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clearDiagnostics,
  formatDiagnosticReport,
  getDiagnostics,
  recordDiagnostic,
} from './diagnostics.ts';

test('diagnostics logs entries in newest-first order, formats report, and clears cleanly', () => {
  clearDiagnostics();
  assert.equal(getDiagnostics().length, 0);

  recordDiagnostic('unexpected-reload', 'Recarregamento inesperado de teste', {
    context: { tabCount: 2 },
  });
  recordDiagnostic('error', 'Erro simulado de renderização', {
    stack: 'Error: boom\n    at ReaderPane (ReaderPane.tsx:10)',
  });

  const list = getDiagnostics();
  assert.equal(list.length, 2);
  assert.equal(list[0].kind, 'error');
  assert.equal(list[1].kind, 'unexpected-reload');

  const report = formatDiagnosticReport({ extraNote: 'Verificação unitária' });
  assert.ok(report.includes('Relatório de Diagnóstico Ktava'));
  assert.ok(report.includes('Recarregamento inesperado de teste'));
  assert.ok(report.includes('Erro simulado de renderização'));
  assert.ok(report.includes('Verificação unitária'));

  clearDiagnostics();
  assert.equal(getDiagnostics().length, 0);
});
