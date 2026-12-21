import { clampSplitRatio } from './blocksAndLinks';
import type {
  BookReadingState,
  BookRecord,
  ReaderTabState,
  WorkspaceSessionState,
} from '../types/ktava';

export function createEmptyWorkspaceSession(): WorkspaceSessionState {
  return {
    version: 1,
    view: 'home',
    tabs: [],
    studyTabId: null,
    referenceTabId: null,
    studyPaneSide: 'left',
    splitRatio: 0.5,
    referenceAnnotationsVisible: false,
    tabReadingStates: {},
    referenceHistory: [],
    updatedAt: Date.now(),
  };
}

export function cloneReadingState(state: BookReadingState): BookReadingState {
  return {
    ...state,
    pageAppearanceOverride: state.pageAppearanceOverride
      ? { ...state.pageAppearanceOverride }
      : undefined,
  };
}

export function findPrimaryTabForBook(
  tabs: ReaderTabState[],
  bookHash: string,
): ReaderTabState | undefined {
  return (
    tabs.find((t) => t.bookHash === bookHash && !t.id.includes('::ref-')) ??
    tabs.find((t) => t.bookHash === bookHash)
  );
}

export function normalizeWorkspaceSession(
  raw: Partial<WorkspaceSessionState> | null | undefined,
  books: BookRecord[],
): WorkspaceSessionState {
  const base = createEmptyWorkspaceSession();
  if (!raw || typeof raw !== 'object') return base;

  const bookMap = new Map(books.map((b) => [b.contentHash, b]));
  const seenIds = new Set<string>();
  const tabs: ReaderTabState[] = [];

  for (const t of Array.isArray(raw.tabs) ? raw.tabs : []) {
    if (!t || typeof t.id !== 'string' || typeof t.bookHash !== 'string') continue;
    if (!bookMap.has(t.bookHash) || seenIds.has(t.id)) continue;
    seenIds.add(t.id);
    tabs.push({
      id: t.id,
      bookHash: t.bookHash,
      addedAt: typeof t.addedAt === 'number' ? t.addedAt : Date.now(),
    });
  }

  const tabIds = new Set(tabs.map((t) => t.id));
  const tabReadingStates: Record<string, BookReadingState> = {};
  for (const tab of tabs) {
    const savedState = raw.tabReadingStates?.[tab.id];
    const book = bookMap.get(tab.bookHash)!;
    tabReadingStates[tab.id] = cloneReadingState(savedState ?? book.readingState);
  }

  let studyTabId =
    raw.studyTabId && tabIds.has(raw.studyTabId) ? raw.studyTabId : null;
  let referenceTabId =
    raw.referenceTabId &&
    tabIds.has(raw.referenceTabId) &&
    raw.referenceTabId !== studyTabId
      ? raw.referenceTabId
      : null;

  if (!studyTabId && tabs.length > 0) {
    const fallback = tabs.find((t) => t.id !== referenceTabId) ?? tabs[0];
    studyTabId = fallback.id;
    if (referenceTabId === studyTabId) referenceTabId = null;
  }

  const view: 'home' | 'reader' =
    raw.view === 'reader' && studyTabId !== null ? 'reader' : 'home';

  const referenceHistory = Array.isArray(raw.referenceHistory)
    ? raw.referenceHistory
        .filter((h) => h && bookMap.has(h.bookHash) && typeof h.tabId === 'string')
        .slice(-20)
    : [];

  return {
    version: 1,
    view,
    tabs,
    studyTabId,
    referenceTabId,
    studyPaneSide: raw.studyPaneSide === 'right' ? 'right' : 'left',
    splitRatio: clampSplitRatio(
      typeof raw.splitRatio === 'number' ? raw.splitRatio : 0.5,
    ),
    referenceAnnotationsVisible: Boolean(raw.referenceAnnotationsVisible),
    tabReadingStates,
    referenceHistory,
    updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : Date.now(),
  };
}

export function openBookInStudy(
  session: WorkspaceSessionState,
  book: BookRecord,
  initialPage?: number,
): WorkspaceSessionState {
  const clampedInitialPage =
    typeof initialPage === 'number' && Number.isFinite(initialPage)
      ? Math.max(1, Math.min(Math.max(1, book.pageCount), Math.round(initialPage)))
      : undefined;

  const withOptionalPage = (state: BookReadingState): BookReadingState =>
    clampedInitialPage !== undefined
      ? { ...state, currentPage: clampedInitialPage, scrollTopRatio: 0 }
      : state;

  const existing = findPrimaryTabForBook(session.tabs, book.contentHash);
  if (existing) {
    if (existing.id === session.referenceTabId) {
      // Se o livro já estiver na CONSULTA e outro estiver em ESTUDO, troca com segurança ou cria aba separada
      const otherTabs = session.tabs.filter((t) => t.id !== existing.id);
      if (otherTabs.length > 0 && session.studyTabId) {
        const swapped = swapStudyAndReferenceRoles(session);
        if (clampedInitialPage === undefined) return swapped;
        return {
          ...swapped,
          tabReadingStates: {
            ...swapped.tabReadingStates,
            [existing.id]: withOptionalPage(
              cloneReadingState(
                swapped.tabReadingStates[existing.id] ?? book.readingState,
              ),
            ),
          },
        };
      }
      return {
        ...session,
        view: 'reader',
        studyTabId: existing.id,
        referenceTabId: null,
        tabReadingStates: {
          ...session.tabReadingStates,
          [existing.id]: withOptionalPage(
            cloneReadingState(
              session.tabReadingStates[existing.id] ?? book.readingState,
            ),
          ),
        },
        updatedAt: Date.now(),
      };
    }
    return {
      ...session,
      view: 'reader',
      studyTabId: existing.id,
      tabReadingStates: {
        ...session.tabReadingStates,
        [existing.id]: withOptionalPage(
          cloneReadingState(
            session.tabReadingStates[existing.id] ?? book.readingState,
          ),
        ),
      },
      updatedAt: Date.now(),
    };
  }

  const tabId = book.contentHash;
  const newTab: ReaderTabState = {
    id: tabId,
    bookHash: book.contentHash,
    addedAt: Date.now(),
  };
  return {
    ...session,
    view: 'reader',
    tabs: [...session.tabs, newTab],
    studyTabId: tabId,
    tabReadingStates: {
      ...session.tabReadingStates,
      [tabId]: withOptionalPage(cloneReadingState(book.readingState)),
    },
    updatedAt: Date.now(),
  };
}

export function openBookInReference(
  session: WorkspaceSessionState,
  book: BookRecord,
  options?: {
    forceNewTab?: boolean;
    pushHistory?: boolean;
    initialReadingState?: Partial<BookReadingState>;
  },
): { session: WorkspaceSessionState; targetTabId: string } {
  const studyTab = session.tabs.find((t) => t.id === session.studyTabId) ?? null;
  const isSameBookAsStudy = studyTab?.bookHash === book.contentHash;

  let targetTab: ReaderTabState | undefined;
  if (!isSameBookAsStudy && !options?.forceNewTab) {
    targetTab = findPrimaryTabForBook(session.tabs, book.contentHash);
  } else if (isSameBookAsStudy && !options?.forceNewTab) {
    targetTab = session.tabs.find(
      (t) => t.bookHash === book.contentHash && t.id !== session.studyTabId,
    );
  }

  let nextTabs = session.tabs;
  let nextReadingStates = { ...session.tabReadingStates };

  if (!targetTab) {
    const needsSecondaryId =
      isSameBookAsStudy ||
      session.tabs.some((t) => t.id === book.contentHash);
    const id = needsSecondaryId
      ? `${book.contentHash}::ref-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`
      : book.contentHash;
    targetTab = {
      id,
      bookHash: book.contentHash,
      addedAt: Date.now(),
    };
    nextTabs = [...session.tabs, targetTab];
    const baseState =
      isSameBookAsStudy && studyTab && session.tabReadingStates[studyTab.id]
        ? session.tabReadingStates[studyTab.id]
        : book.readingState;
    nextReadingStates[id] = cloneReadingState(baseState);
  }

  if (options?.initialReadingState) {
    nextReadingStates[targetTab.id] = {
      ...(nextReadingStates[targetTab.id] ?? cloneReadingState(book.readingState)),
      ...options.initialReadingState,
      annotationMode: false,
    };
  }

  let nextHistory = session.referenceHistory;
  const shouldPushHistory = options?.pushHistory !== false;
  if (
    shouldPushHistory &&
    session.referenceTabId &&
    session.referenceTabId !== targetTab.id
  ) {
    const prevRefTab = session.tabs.find((t) => t.id === session.referenceTabId);
    if (prevRefTab) {
      const prevState =
        session.tabReadingStates[prevRefTab.id] ??
        cloneReadingState(book.readingState);
      nextHistory = [
        ...session.referenceHistory,
        {
          tabId: prevRefTab.id,
          bookHash: prevRefTab.bookHash,
          readingState: cloneReadingState(prevState),
          savedAt: Date.now(),
        },
      ].slice(-20);
    }
  }

  return {
    targetTabId: targetTab.id,
    session: {
      ...session,
      view: 'reader',
      tabs: nextTabs,
      referenceTabId: targetTab.id,
      tabReadingStates: nextReadingStates,
      referenceHistory: nextHistory,
      updatedAt: Date.now(),
    },
  };
}

export function selectReaderTab(
  session: WorkspaceSessionState,
  tabId: string,
): WorkspaceSessionState {
  const tab = session.tabs.find((t) => t.id === tabId);
  if (!tab) return session;
  if (tab.id === session.studyTabId) return session;
  // Clicar na aba da CONSULTA mantém a CONSULTA somente leitura sem torná-la ESTUDO
  if (tab.id === session.referenceTabId) return session;

  return {
    ...session,
    view: 'reader',
    studyTabId: tab.id,
    updatedAt: Date.now(),
  };
}

export function swapStudyAndReferenceRoles(
  session: WorkspaceSessionState,
): WorkspaceSessionState {
  if (!session.studyTabId || !session.referenceTabId) return session;
  return {
    ...session,
    studyTabId: session.referenceTabId,
    referenceTabId: session.studyTabId,
    studyPaneSide: session.studyPaneSide === 'left' ? 'right' : 'left',
    updatedAt: Date.now(),
  };
}

export function popReferenceHistory(
  session: WorkspaceSessionState,
  books: BookRecord[],
): WorkspaceSessionState {
  if (session.referenceHistory.length === 0) return session;
  const copy = [...session.referenceHistory];
  const entry = copy.pop()!;
  const book = books.find((b) => b.contentHash === entry.bookHash);
  if (!book) {
    return {
      ...session,
      referenceHistory: copy,
      updatedAt: Date.now(),
    };
  }

  let nextTabs = session.tabs;
  let targetId = entry.tabId;
  if (!nextTabs.some((t) => t.id === targetId)) {
    const sameIdTaken = nextTabs.some((t) => t.id === targetId);
    if (sameIdTaken || targetId === session.studyTabId) {
      targetId = `${book.contentHash}::ref-${Date.now().toString(36)}`;
    }
    nextTabs = [
      ...nextTabs,
      { id: targetId, bookHash: book.contentHash, addedAt: Date.now() },
    ];
  }

  if (targetId === session.studyTabId) {
    targetId = `${book.contentHash}::ref-${Date.now().toString(36)}`;
    nextTabs = [
      ...nextTabs,
      { id: targetId, bookHash: book.contentHash, addedAt: Date.now() },
    ];
  }

  return {
    ...session,
    tabs: nextTabs,
    referenceTabId: targetId,
    tabReadingStates: {
      ...session.tabReadingStates,
      [targetId]: cloneReadingState(entry.readingState),
    },
    referenceHistory: copy,
    updatedAt: Date.now(),
  };
}

export function closeReferencePane(
  session: WorkspaceSessionState,
): WorkspaceSessionState {
  if (!session.referenceTabId) return session;
  return {
    ...session,
    referenceTabId: null,
    updatedAt: Date.now(),
  };
}

export function closeReaderTab(
  session: WorkspaceSessionState,
  tabId: string,
): WorkspaceSessionState {
  const remaining = session.tabs.filter((t) => t.id !== tabId);
  const nextStates = { ...session.tabReadingStates };
  delete nextStates[tabId];

  if (remaining.length === 0) {
    return {
      ...session,
      view: 'home',
      tabs: [],
      studyTabId: null,
      referenceTabId: null,
      tabReadingStates: nextStates,
      updatedAt: Date.now(),
    };
  }

  let nextStudy = session.studyTabId;
  let nextRef = session.referenceTabId === tabId ? null : session.referenceTabId;

  if (nextStudy === tabId) {
    const candidateStudy =
      remaining.find((t) => t.id !== nextRef) ?? remaining[0];
    nextStudy = candidateStudy.id;
    if (nextRef === nextStudy) {
      nextRef = null;
    }
  }

  return {
    ...session,
    tabs: remaining,
    studyTabId: nextStudy,
    referenceTabId: nextRef,
    tabReadingStates: nextStates,
    updatedAt: Date.now(),
  };
}

export function closeTabsForRemovedBook(
  session: WorkspaceSessionState,
  bookHash: string,
): WorkspaceSessionState {
  let next = session;
  for (const tab of session.tabs) {
    if (tab.bookHash === bookHash) {
      next = closeReaderTab(next, tab.id);
    }
  }
  return {
    ...next,
    referenceHistory: next.referenceHistory.filter((h) => h.bookHash !== bookHash),
  };
}
