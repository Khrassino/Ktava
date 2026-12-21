import assert from 'node:assert/strict';
import test from 'node:test';
import type { BookRecord } from '../types/ktava.ts';
import {
  closeReaderTab,
  closeReferencePane,
  createEmptyWorkspaceSession,
  normalizeWorkspaceSession,
  openBookInReference,
  openBookInStudy,
  popReferenceHistory,
  selectReaderTab,
  swapStudyAndReferenceRoles,
} from './session.ts';

function makeBook(hash: string, title: string, pageCount = 10): BookRecord {
  return {
    contentHash: hash,
    title,
    fileName: `${hash}.pdf`,
    fileSize: 1000,
    pageCount,
    coverDataUrl: null,
    coverPage: 1,
    isFavorite: false,
    isPinned: false,
    collectionIds: [],
    addedAt: 1,
    lastReadAt: null,
    openCount: 0,
    storageMode: 'idb',
    readingState: {
      currentPage: 1,
      scrollTopRatio: 0,
      zoom: 1,
      zoomMode: 'fit-width',
      rotation: 0,
      viewMode: 'continuous',
      annotationMode: false,
    },
  };
}

test('session manages multiple tabs with max 2 visible (study + reference), preserves hidden positions, swaps roles, and supports same-book second view', () => {
  const b1 = makeBook('b1', 'Livro 1', 20);
  const b2 = makeBook('b2', 'Livro 2', 30);
  const b3 = makeBook('b3', 'Livro 3', 15);
  const books = [b1, b2, b3];

  let s = createEmptyWorkspaceSession();
  s = openBookInStudy(s, b1);
  assert.equal(s.view, 'reader');
  assert.equal(s.studyTabId, 'b1');
  assert.equal(s.referenceTabId, null);

  // Abrir b2 em CONSULTA mantém ambos visíveis
  s = openBookInReference(s, b2).session;
  assert.equal(s.tabs.length, 2);
  assert.equal(s.studyTabId, 'b1');
  assert.equal(s.referenceTabId, 'b2');

  // Abrir b3 em ESTUDO mantém b1 e b2 nas abas e preserva estado de b1 oculto
  s = {
    ...s,
    tabReadingStates: {
      ...s.tabReadingStates,
      b1: { ...s.tabReadingStates.b1, currentPage: 7 },
    },
  };
  s = openBookInStudy(s, b3);
  assert.equal(s.tabs.length, 3);
  assert.equal(s.studyTabId, 'b3');
  assert.equal(s.referenceTabId, 'b2');
  assert.equal(s.tabReadingStates.b1.currentPage, 7);

  // Clicar na aba CONSULTA não muda qual lado é editável (ESTUDO continua b3)
  const afterClickRef = selectReaderTab(s, 'b2');
  assert.equal(afterClickRef.studyTabId, 'b3');
  assert.equal(afterClickRef.referenceTabId, 'b2');

  // Trocar papéis alterna studyTabId <-> referenceTabId e lado visual
  const swapped = swapStudyAndReferenceRoles(s);
  assert.equal(swapped.studyTabId, 'b2');
  assert.equal(swapped.referenceTabId, 'b3');
  assert.equal(swapped.studyPaneSide, 'right');

  // Abrir b1 em CONSULTA empilha histórico e mantém b2 na aba
  const refB1 = openBookInReference(swapped, b1);
  assert.equal(refB1.session.referenceTabId, 'b1');
  assert.equal(refB1.session.referenceHistory.length, 1);
  assert.ok(refB1.session.tabs.some((t) => t.id === 'b3'));

  // Voltar à consulta anterior restaura b3
  const popped = popReferenceHistory(refB1.session, books);
  assert.equal(popped.referenceTabId, 'b3');
  assert.equal(popped.referenceHistory.length, 0);

  // Abrir o mesmo livro do ESTUDO (b2) na CONSULTA cria segunda visualização independente
  const sameBookRef = openBookInReference(popped, b2, {
    initialReadingState: { currentPage: 19 },
  });
  assert.notEqual(sameBookRef.targetTabId, sameBookRef.session.studyTabId);
  assert.equal(sameBookRef.session.studyTabId, 'b2');
  assert.equal(
    sameBookRef.session.tabReadingStates[sameBookRef.targetTabId].currentPage,
    19,
  );
  assert.equal(sameBookRef.session.tabReadingStates.b2.currentPage, 1);

  // Normalização preserva sessão após recarregamento
  const restored = normalizeWorkspaceSession(sameBookRef.session, books);
  assert.equal(restored.view, 'reader');
  assert.equal(restored.studyTabId, 'b2');
  assert.equal(restored.referenceTabId, sameBookRef.targetTabId);

  // Fechar consulta mantém aba aberta
  const closedRef = closeReferencePane(restored);
  assert.equal(closedRef.referenceTabId, null);
  assert.ok(closedRef.tabs.some((t) => t.id === sameBookRef.targetTabId));

  // Fechar todas as abas volta explicitamente à biblioteca
  let closing = closedRef;
  for (const t of [...closing.tabs]) {
    closing = closeReaderTab(closing, t.id);
  }
  assert.equal(closing.view, 'home');
  assert.equal(closing.tabs.length, 0);

  // Abrir diretamente numa página específica (ex.: resultado de busca da biblioteca)
  const direct = openBookInStudy(closing, b2, 14);
  assert.equal(direct.view, 'reader');
  assert.equal(direct.studyTabId, 'b2');
  assert.equal(direct.tabReadingStates.b2.currentPage, 14);
});
