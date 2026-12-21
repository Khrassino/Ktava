export interface PwaRuntimeStatus {
  supported: boolean;
  registered: boolean;
  offlineReady: boolean;
  needRefresh: boolean;
  scope: string | null;
}

const status: PwaRuntimeStatus = {
  supported: typeof navigator !== 'undefined' && 'serviceWorker' in navigator,
  registered: false,
  offlineReady: false,
  needRefresh: false,
  scope: null,
};

const listeners = new Set<() => void>();
let applyUpdateFn: ((reloadPage?: boolean) => Promise<void>) | null = null;

function notify() {
  for (const cb of listeners) {
    cb();
  }
}

export function setPwaRuntimeStatus(patch: Partial<PwaRuntimeStatus>): void {
  Object.assign(status, patch);
  notify();
}

export function setPwaUpdateHandler(
  fn: ((reloadPage?: boolean) => Promise<void>) | null,
): void {
  applyUpdateFn = fn;
}

export function getPwaRuntimeStatus(): PwaRuntimeStatus {
  return { ...status };
}

export function subscribePwaRuntimeStatus(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export async function refreshPwaRegistrationSnapshot(): Promise<PwaRuntimeStatus> {
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        status.registered = true;
        status.scope = reg.scope;
        if (reg.active) {
          status.offlineReady = true;
        }
      }
    } catch {
      // Ignora em ambiente sem SW
    }
  }
  notify();
  return getPwaRuntimeStatus();
}

export async function applyPendingPwaUpdate(): Promise<void> {
  if (applyUpdateFn) {
    await applyUpdateFn(true);
  }
}
