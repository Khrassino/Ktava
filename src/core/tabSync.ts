import type { PageAnnotationRecord } from '../types/ktava';

export type TabSyncMessage =
  | {
      type: 'page-annotation-saved';
      senderId: string;
      contentHash: string;
      pageNumber: number;
      updatedAt: number;
    }
  | {
      type: 'link-saved';
      senderId: string;
      linkId: string;
      sourceBookHash: string;
      targetBookHash: string;
      updatedAt: number;
    }
  | {
      type: 'link-deleted';
      senderId: string;
      linkId: string;
    }
  | {
      type: 'book-updated';
      senderId: string;
      contentHash: string;
    }
  | {
      type: 'book-removed';
      senderId: string;
      contentHash: string;
    };

export type TabSyncPayload =
  | Omit<Extract<TabSyncMessage, { type: 'page-annotation-saved' }>, 'senderId'>
  | Omit<Extract<TabSyncMessage, { type: 'link-saved' }>, 'senderId'>
  | Omit<Extract<TabSyncMessage, { type: 'link-deleted' }>, 'senderId'>
  | Omit<Extract<TabSyncMessage, { type: 'book-updated' }>, 'senderId'>
  | Omit<Extract<TabSyncMessage, { type: 'book-removed' }>, 'senderId'>;

export type TabSyncListener = (message: TabSyncMessage) => void;

export interface BroadcastChannelLike {
  postMessage: (message: unknown) => void;
  close: () => void;
  onmessage: ((event: { data: unknown }) => void) | null;
}

export type BroadcastChannelFactory = (name: string) => BroadcastChannelLike | null;

export const DEFAULT_TAB_SYNC_CHANNEL_NAME = 'ktava-sync-v1';

function createSenderId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function isValidTabSyncMessage(raw: unknown): raw is TabSyncMessage {
  if (!raw || typeof raw !== 'object') return false;
  const msg = raw as Record<string, unknown>;
  if (typeof msg.senderId !== 'string' || !msg.senderId) return false;
  if (typeof msg.type !== 'string') return false;

  switch (msg.type) {
    case 'page-annotation-saved':
      return (
        typeof msg.contentHash === 'string' &&
        msg.contentHash.length > 0 &&
        typeof msg.pageNumber === 'number' &&
        Number.isInteger(msg.pageNumber) &&
        msg.pageNumber >= 1 &&
        typeof msg.updatedAt === 'number' &&
        Number.isFinite(msg.updatedAt)
      );
    case 'link-saved':
      return (
        typeof msg.linkId === 'string' &&
        msg.linkId.length > 0 &&
        typeof msg.sourceBookHash === 'string' &&
        msg.sourceBookHash.length > 0 &&
        typeof msg.targetBookHash === 'string' &&
        msg.targetBookHash.length > 0 &&
        typeof msg.updatedAt === 'number' &&
        Number.isFinite(msg.updatedAt)
      );
    case 'link-deleted':
      return typeof msg.linkId === 'string' && msg.linkId.length > 0;
    case 'book-updated':
    case 'book-removed':
      return typeof msg.contentHash === 'string' && msg.contentHash.length > 0;
    default:
      return false;
  }
}

export type ExternalPageUpdateDecision = 'apply' | 'conflict' | 'ignore';

/**
 * Decide de forma pura como mesclar uma atualização externa (painel irmão ou
 * outra aba) sobre o cache local de uma página.
 *
 * - Nunca altera uma página cuja leitura falhou (`failedLoad`).
 * - Nunca sobrescreve uma página com edição local pendente (`isDirty`),
 *   sinalizando `conflict` quando a versão externa tem timestamp >= local.
 * - Ignora versões mais antigas que a já presente em memória.
 */
export function shouldApplyExternalPageUpdate(params: {
  local: PageAnnotationRecord | undefined;
  incoming: PageAnnotationRecord;
  isDirty: boolean;
  failedLoad: boolean;
  allowMissingLocal?: boolean;
}): ExternalPageUpdateDecision {
  const {
    local,
    incoming,
    isDirty,
    failedLoad,
    allowMissingLocal = true,
  } = params;

  if (failedLoad) return 'ignore';

  if (local && local.contentHash !== incoming.contentHash) {
    return 'ignore';
  }
  if (local && local.pageNumber !== incoming.pageNumber) {
    return 'ignore';
  }

  if (isDirty) {
    if (!local || incoming.updatedAt >= local.updatedAt) {
      return 'conflict';
    }
    return 'ignore';
  }

  if (!local) {
    return allowMissingLocal ? 'apply' : 'ignore';
  }

  if (incoming === local) return 'ignore';
  if (incoming.updatedAt < local.updatedAt) return 'ignore';

  return 'apply';
}

function defaultChannelFactory(name: string): BroadcastChannelLike | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  try {
    const ch = new BroadcastChannel(name);
    return {
      postMessage: (message: unknown) => ch.postMessage(message),
      close: () => ch.close(),
      get onmessage() {
        return ch.onmessage as ((event: { data: unknown }) => void) | null;
      },
      set onmessage(handler: ((event: { data: unknown }) => void) | null) {
        ch.onmessage = handler;
      },
    };
  } catch {
    return null;
  }
}

/**
 * Canal leve de invalidação entre abas do navegador baseado em BroadcastChannel.
 * Faz no-op silencioso quando BroadcastChannel não está disponível.
 */
export class KtavaTabSyncChannel {
  readonly senderId: string;
  private readonly listeners = new Set<TabSyncListener>();
  private channel: BroadcastChannelLike | null = null;
  private closed = false;

  constructor(
    channelName: string = DEFAULT_TAB_SYNC_CHANNEL_NAME,
    factory: BroadcastChannelFactory = defaultChannelFactory,
    senderId: string = createSenderId(),
  ) {
    this.senderId = senderId;
    this.channel = factory(channelName);
    if (this.channel) {
      this.channel.onmessage = (event) => {
        if (this.closed) return;
        const data = event?.data;
        if (!isValidTabSyncMessage(data)) return;
        if (data.senderId === this.senderId) return;
        for (const listener of this.listeners) {
          listener(data);
        }
      };
    }
  }

  post(payload: TabSyncPayload): void {
    if (this.closed || !this.channel) return;
    const message: TabSyncMessage = {
      ...payload,
      senderId: this.senderId,
    };
    try {
      this.channel.postMessage(message);
    } catch {
      // Falha de broadcast nunca deve interromper persistência local
    }
  }

  subscribe(listener: TabSyncListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.listeners.clear();
    if (this.channel) {
      this.channel.onmessage = null;
      try {
        this.channel.close();
      } catch {
        // Ignora
      }
      this.channel = null;
    }
  }
}

let sharedChannel: KtavaTabSyncChannel | null = null;

export function getTabSyncChannel(): KtavaTabSyncChannel {
  if (!sharedChannel) {
    sharedChannel = new KtavaTabSyncChannel();
  }
  return sharedChannel;
}
