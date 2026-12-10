import type {
  DiagnosticEntry,
  DiagnosticEventKind,
  WorkspaceSessionState,
} from '../types/ktava';

export const DIAGNOSTICS_STORAGE_KEY = 'ktava:diagnostics:v1';
export const SESSION_HEARTBEAT_KEY = 'ktava:session-active:v1';
export const TAB_ALIVE_SESSION_KEY = 'ktava:tab-alive:v1';

const MAX_DIAGNOSTIC_ENTRIES = 60;
const memoryDiagnosticsFallback: DiagnosticEntry[] = [];
let handlersInstalled = false;

function readStorage(key: string): string | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage.getItem(key);
    }
  } catch {
    // Fallback em ambientes sem localStorage
  }
  return null;
}

function writeStorage(key: string, value: string): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(key, value);
    }
  } catch {
    // Ignora cota excedida ou contexto restrito
  }
}

function removeStorage(key: string): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Ignora
  }
}

export function getDiagnostics(): DiagnosticEntry[] {
  const raw = readStorage(DIAGNOSTICS_STORAGE_KEY);
  if (!raw) return [...memoryDiagnosticsFallback];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as DiagnosticEntry[]) : [];
  } catch {
    return [...memoryDiagnosticsFallback];
  }
}

export function recordDiagnostic(
  kind: DiagnosticEventKind,
  message: string,
  options?: {
    stack?: string;
    context?: Record<string, string | number | boolean>;
  },
): DiagnosticEntry {
  const entry: DiagnosticEntry = {
    id: `diag-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: Date.now(),
    kind,
    message: String(message || 'Erro desconhecido').slice(0, 1200),
    stack: options?.stack ? String(options.stack).slice(0, 2400) : undefined,
    context: options?.context,
  };

  const current = getDiagnostics();
  const next = [entry, ...current].slice(0, MAX_DIAGNOSTIC_ENTRIES);
  memoryDiagnosticsFallback.splice(0, memoryDiagnosticsFallback.length, ...next);
  writeStorage(DIAGNOSTICS_STORAGE_KEY, JSON.stringify(next));
  return entry;
}

export function clearDiagnostics(): void {
  memoryDiagnosticsFallback.splice(0, memoryDiagnosticsFallback.length);
  removeStorage(DIAGNOSTICS_STORAGE_KEY);
}

export interface SessionHeartbeat {
  view: 'home' | 'reader';
  tabCount: number;
  studyBookHash: string | null;
  referenceBookHash: string | null;
  ts: number;
}

export function updateSessionHeartbeat(session: WorkspaceSessionState): void {
  const studyTab = session.tabs.find((t) => t.id === session.studyTabId);
  const refTab = session.tabs.find((t) => t.id === session.referenceTabId);
  const payload: SessionHeartbeat = {
    view: session.view,
    tabCount: session.tabs.length,
    studyBookHash: studyTab?.bookHash ?? null,
    referenceBookHash: refTab?.bookHash ?? null,
    ts: Date.now(),
  };
  writeStorage(SESSION_HEARTBEAT_KEY, JSON.stringify(payload));
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      if (session.view === 'reader') {
        window.sessionStorage.setItem(TAB_ALIVE_SESSION_KEY, '1');
      } else {
        window.sessionStorage.removeItem(TAB_ALIVE_SESSION_KEY);
      }
    }
  } catch {
    // Ignora
  }
}

export function getNavigationType(): string {
  try {
    if (typeof performance !== 'undefined' && performance.getEntriesByType) {
      const nav = performance.getEntriesByType('navigation')[0] as
        | PerformanceNavigationTiming
        | undefined;
      if (nav?.type) return nav.type;
    }
  } catch {
    // Ignora
  }
  return 'unknown';
}

export function detectUnexpectedReload(restoredSession: WorkspaceSessionState | null): {
  isUnexpectedReload: boolean;
  reason: string | null;
  navType: string;
} {
  const navType = getNavigationType();
  let hadLiveTabInSessionStorage = false;
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      hadLiveTabInSessionStorage =
        window.sessionStorage.getItem(TAB_ALIVE_SESSION_KEY) === '1';
    }
  } catch {
    // Ignora
  }

  let heartbeat: SessionHeartbeat | null = null;
  const rawHb = readStorage(SESSION_HEARTBEAT_KEY);
  if (rawHb) {
    try {
      heartbeat = JSON.parse(rawHb) as SessionHeartbeat;
    } catch {
      heartbeat = null;
    }
  }

  const sessionWasReader =
    restoredSession?.view === 'reader' || heartbeat?.view === 'reader';

  if (sessionWasReader && (navType === 'reload' || hadLiveTabInSessionStorage)) {
    const reason =
      navType === 'reload'
        ? 'Recarregamento da página detectado enquanto o leitor estava aberto.'
        : 'Reinicialização inesperada da guia detectada durante a leitura.';
    return { isUnexpectedReload: true, reason, navType };
  }

  return { isUnexpectedReload: false, reason: null, navType };
}

export function formatDiagnosticReport(params?: {
  session?: WorkspaceSessionState | null;
  extraNote?: string;
}): string {
  const entries = getDiagnostics();
  const navType = getNavigationType();
  const lines: string[] = [
    '=== Relatório de Diagnóstico Ktava ===',
    `Gerado em: ${new Date().toISOString()}`,
    `Navegação: ${navType}`,
    `User-Agent: ${typeof navigator !== 'undefined' ? navigator.userAgent : 'N/A'}`,
  ];

  const perfMem = (
    typeof performance !== 'undefined'
      ? (performance as unknown as {
          memory?: {
            usedJSHeapSize: number;
            totalJSHeapSize: number;
            jsHeapSizeLimit: number;
          };
        }).memory
      : undefined
  );
  if (perfMem) {
    const mb = (n: number) => `${(n / (1024 * 1024)).toFixed(1)} MB`;
    lines.push(
      `Memória JS: usada=${mb(perfMem.usedJSHeapSize)} / total=${mb(perfMem.totalJSHeapSize)} / limite=${mb(perfMem.jsHeapSizeLimit)}`,
    );
  }

  if (params?.session) {
    lines.push(
      `Sessão atual: view=${params.session.view}, abas=${params.session.tabs.length}, estudo=${params.session.studyTabId ?? 'nenhum'}, consulta=${params.session.referenceTabId ?? 'nenhum'}, ladoEstudo=${params.session.studyPaneSide}`,
    );
  }
  if (params?.extraNote) {
    lines.push(`Observação: ${params.extraNote}`);
  }

  lines.push('');
  lines.push(`Eventos registrados (${entries.length}):`);
  if (entries.length === 0) {
    lines.push('  (nenhum erro ou recarregamento inesperado registrado)');
  } else {
    for (const item of entries) {
      const iso = new Date(item.timestamp).toISOString();
      lines.push(`- [${iso}] (${item.kind}) ${item.message}`);
      if (item.context) {
        lines.push(`    contexto: ${JSON.stringify(item.context)}`);
      }
      if (item.stack) {
        const firstLines = item.stack.split('\n').slice(0, 4).join(' | ');
        lines.push(`    stack: ${firstLines}`);
      }
    }
  }
  return lines.join('\n');
}

export function installGlobalErrorHandlers(): void {
  if (handlersInstalled || typeof window === 'undefined') return;
  handlersInstalled = true;

  window.addEventListener('error', (event) => {
    recordDiagnostic('error', event.message || 'Erro global não tratado', {
      stack: event.error instanceof Error ? event.error.stack : undefined,
      context: {
        filename: event.filename || '',
        lineno: event.lineno || 0,
        colno: event.colno || 0,
      },
    });
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const msg =
      reason instanceof Error
        ? reason.message
        : typeof reason === 'string'
          ? reason
          : 'Promise rejeitada sem tratamento';
    recordDiagnostic('unhandledrejection', msg, {
      stack: reason instanceof Error ? reason.stack : undefined,
    });
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      recordDiagnostic(
        'sw-controller-change',
        'Controlador de Service Worker foi alterado durante a sessão.',
      );
    });
  }
}
