import {
  PDF_INTEGRITY_MISMATCH_MESSAGE,
  verifyPdfContentHash,
  type PdfHashVerificationStatus,
} from './hash';
import type { PdfStorageMode } from '../types/ktava';

export type PdfStorageSource = 'fs-handle' | 'opfs' | 'idb';

export type PdfIntegrityFailureReason =
  | 'missing'
  | 'integrity-mismatch'
  | 'crypto-unavailable'
  | 'permission-required';

export interface SkippedPdfSource {
  source: PdfStorageSource;
  reason:
    | 'integrity-mismatch'
    | 'empty'
    | 'crypto-unavailable'
    | 'unrecognized-format';
}

export interface HandleReadOutcome<THandle = unknown> {
  buffer?: ArrayBuffer | null;
  needsPermission?: boolean;
  handle?: THandle;
  error?: boolean;
}

export interface ResolvedPdfIntegrityResult<THandle = unknown> {
  buffer: ArrayBuffer | null;
  source?: PdfStorageSource;
  needsPermission?: boolean;
  handle?: THandle;
  error?: string;
  failureReason?: PdfIntegrityFailureReason;
  integrityMismatch?: boolean;
  usedFallbackSource?: boolean;
  skippedSources?: SkippedPdfSource[];
}

export const PDF_CRYPTO_UNAVAILABLE_MESSAGE =
  'Não foi possível verificar a integridade SHA-256 deste PDF porque o ambiente atual não disponibiliza suporte criptográfico (crypto.subtle). Abra o Ktava em HTTPS ou no aplicativo desktop.';

export const PDF_MISSING_MESSAGE =
  'Não foi possível localizar o arquivo PDF. Se ele foi movido no disco, reimporte o mesmo arquivo para reconectar.';

export const PDF_PERMISSION_REQUIRED_MESSAGE =
  'Permissão de leitura necessária no arquivo original. Reabra o livro para autorizar o acesso antes de incluir o PDF no backup.';

function mapVerificationFailure(
  status: Exclude<PdfHashVerificationStatus, 'match'>,
): SkippedPdfSource['reason'] {
  if (status === 'mismatch') return 'integrity-mismatch';
  return status;
}

/**
 * Resolve e valida os bytes de um PDF percorrendo em ordem todas as fontes:
 * File System Access API (fs-handle) -> OPFS -> IndexedDB (pdfBlobs).
 * Nenhum buffer é retornado sem corresponder ao `expectedHash` registrado.
 */
export async function resolveVerifiedPdfFromSources<THandle = unknown>(params: {
  expectedHash: string;
  storageMode: PdfStorageMode;
  allowInteractivePermissionPrompt?: boolean;
  readHandle: () => Promise<HandleReadOutcome<THandle>>;
  readOpfs: () => Promise<ArrayBuffer | null>;
  readIdb: () => Promise<ArrayBuffer | null>;
  /**
   * Quando verdadeiro (ex: backup), mesmo que o handle peça permissão,
   * tenta recuperar uma cópia interna válida no OPFS/IndexedDB antes de falhar.
   */
  fallbackOnPermissionRequired?: boolean;
}): Promise<ResolvedPdfIntegrityResult<THandle>> {
  const {
    expectedHash,
    storageMode,
    readHandle,
    readOpfs,
    readIdb,
    fallbackOnPermissionRequired = false,
  } = params;

  const skippedSources: SkippedPdfSource[] = [];
  let sawIntegrityMismatch = false;
  let sawCryptoUnavailable = false;
  let sawPermissionRequired = false;
  let handleFailed = false;
  let pendingHandle: THandle | undefined;

  const tryValidate = async (
    source: PdfStorageSource,
    buffer: ArrayBuffer,
  ): Promise<boolean> => {
    const check = await verifyPdfContentHash(buffer, expectedHash);
    if (check.ok || check.status === 'match') {
      return true;
    }
    const reason = mapVerificationFailure(check.status);
    skippedSources.push({ source, reason });
    if (reason === 'crypto-unavailable') {
      sawCryptoUnavailable = true;
    } else {
      sawIntegrityMismatch = true;
    }
    return false;
  };

  // 1. File System Access API (quando o livro está vinculado a arquivo externo)
  if (storageMode === 'fs-handle') {
    let outcome: HandleReadOutcome<THandle>;
    try {
      outcome = await readHandle();
    } catch {
      outcome = { error: true };
    }

    if (outcome.needsPermission && outcome.handle !== undefined) {
      if (!fallbackOnPermissionRequired) {
        return {
          buffer: null,
          needsPermission: true,
          handle: outcome.handle,
          failureReason: 'permission-required',
        };
      }
      sawPermissionRequired = true;
      pendingHandle = outcome.handle;
    } else if (outcome.buffer) {
      const ok = await tryValidate('fs-handle', outcome.buffer);
      if (ok) {
        return { buffer: outcome.buffer, source: 'fs-handle' };
      }
      handleFailed = true;
    } else if (outcome.error) {
      handleFailed = true;
    }
  }

  // 2. Origin Private File System (OPFS)
  try {
    const opfsBuffer = await readOpfs();
    if (opfsBuffer) {
      const ok = await tryValidate('opfs', opfsBuffer);
      if (ok) {
        const usedFallbackSource =
          storageMode === 'fs-handle' &&
          (handleFailed || sawPermissionRequired || skippedSources.length > 0);
        return {
          buffer: opfsBuffer,
          source: 'opfs',
          usedFallbackSource,
          ...(skippedSources.length > 0 ? { skippedSources } : {}),
        };
      }
    }
  } catch {
    // Segue para verificar IndexedDB
  }

  // 3. IndexedDB (pdfBlobs)
  try {
    const idbBuffer = await readIdb();
    if (idbBuffer) {
      const ok = await tryValidate('idb', idbBuffer);
      if (ok) {
        const usedFallbackSource =
          (storageMode === 'fs-handle' &&
            (handleFailed || sawPermissionRequired)) ||
          skippedSources.length > 0;
        return {
          buffer: idbBuffer,
          source: 'idb',
          usedFallbackSource,
          ...(skippedSources.length > 0 ? { skippedSources } : {}),
        };
      }
    }
  } catch {
    // Nenhuma fonte interna válida disponível
  }

  if (sawIntegrityMismatch) {
    return {
      buffer: null,
      integrityMismatch: true,
      failureReason: 'integrity-mismatch',
      error: PDF_INTEGRITY_MISMATCH_MESSAGE,
      skippedSources,
    };
  }

  if (sawCryptoUnavailable) {
    return {
      buffer: null,
      failureReason: 'crypto-unavailable',
      error: PDF_CRYPTO_UNAVAILABLE_MESSAGE,
      skippedSources,
    };
  }

  if (sawPermissionRequired) {
    return {
      buffer: null,
      needsPermission: true,
      ...(pendingHandle !== undefined ? { handle: pendingHandle } : {}),
      failureReason: 'permission-required',
      error: PDF_PERMISSION_REQUIRED_MESSAGE,
    };
  }

  return {
    buffer: null,
    failureReason: 'missing',
    error: PDF_MISSING_MESSAGE,
  };
}

/**
 * Filtra hashes candidatos no OPFS e IndexedDB mantendo apenas aqueles
 * que possuem ao menos uma cópia local não vazia e com hash íntegro.
 */
export async function collectVerifiedExistingPdfHashes(params: {
  opfsHashes: Iterable<string>;
  idbHashes: Iterable<string>;
  readOpfsBuffer: (contentHash: string) => Promise<ArrayBuffer | null>;
  readIdbBuffer: (contentHash: string) => Promise<ArrayBuffer | null>;
}): Promise<Set<string>> {
  const { opfsHashes, idbHashes, readOpfsBuffer, readIdbBuffer } = params;
  const opfsSet = new Set(opfsHashes);
  const idbSet = new Set(idbHashes);
  const allCandidates = new Set<string>([...opfsSet, ...idbSet]);
  const verified = new Set<string>();

  for (const hash of allCandidates) {
    let ok = false;
    if (opfsSet.has(hash)) {
      try {
        const buf = await readOpfsBuffer(hash);
        if (buf && buf.byteLength > 0) {
          const check = await verifyPdfContentHash(buf, hash);
          if (check.ok) {
            ok = true;
          }
        }
      } catch {
        // Segue para tentar cópia no IndexedDB
      }
    }

    if (!ok && idbSet.has(hash)) {
      try {
        const buf = await readIdbBuffer(hash);
        if (buf && buf.byteLength > 0) {
          const check = await verifyPdfContentHash(buf, hash);
          if (check.ok) {
            ok = true;
          }
        }
      } catch {
        // Cópia inválida ou inacessível
      }
    }

    if (ok) {
      verified.add(hash);
    }
  }

  return verified;
}

