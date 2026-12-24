const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;
const LEGACY_FALLBACK_RE = /^fb-[0-9a-f]+-[0-9a-f]+-[0-9a-f]+$/i;

export const PDF_INTEGRITY_MISMATCH_MESSAGE =
  'O arquivo PDF foi alterado ou substituído desde a importação original. Para preservar a associação das suas anotações ao documento original, reimporte-o como um novo documento.';

export type PdfHashAlgorithm = 'sha256' | 'legacy' | 'unknown';

export type PdfHashVerificationStatus =
  | 'match'
  | 'mismatch'
  | 'empty'
  | 'crypto-unavailable'
  | 'unrecognized-format';

export interface PdfHashVerificationResult {
  ok: boolean;
  status: PdfHashVerificationStatus;
  algorithm: PdfHashAlgorithm;
  actualHash: string | null;
}

export function isSha256Hash(hash: string): boolean {
  return SHA256_HEX_RE.test(hash.trim());
}

export function isLegacyFallbackHash(hash: string): boolean {
  return LEGACY_FALLBACK_RE.test(hash.trim());
}

/**
 * Calcula o identificador alternativo determinístico usado quando
 * crypto.subtle não está disponível. Mantido intacto para compatibilidade
 * com documentos legados já importados.
 */
export function computeLegacyFallbackHash(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  const step = Math.max(1, Math.floor(bytes.length / 65536));
  for (let i = 0; i < bytes.length; i += step) {
    h1 ^= bytes[i];
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= bytes[i] + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `fb-${bytes.length.toString(16)}-${(h1 >>> 0).toString(16)}-${(h2 >>> 0).toString(16)}`;
}

async function computeSha256Hex(buffer: ArrayBuffer): Promise<string | null> {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    return null;
  }
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  const bytes = new Uint8Array(digest);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Calcula o hash SHA-256 do conteúdo do arquivo PDF para identificá-lo
 * independentemente do nome do arquivo no sistema.
 */
export async function computeFileSha256(buffer: ArrayBuffer): Promise<string> {
  const sha256 = await computeSha256Hex(buffer);
  if (sha256) {
    return sha256;
  }
  // Fallback determinístico caso crypto.subtle não esteja disponível em contexto inseguro
  return computeLegacyFallbackHash(buffer);
}

/**
 * Verifica se os bytes recuperados do PDF correspondem ao contentHash
 * registrado, reconhecendo tanto hashes SHA-256 quanto identificadores
 * legados no formato `fb-...`.
 */
export async function verifyPdfContentHash(
  buffer: ArrayBuffer,
  expectedHash: string,
): Promise<PdfHashVerificationResult> {
  const normalizedExpected = expectedHash.trim();
  const algorithm: PdfHashAlgorithm = isLegacyFallbackHash(normalizedExpected)
    ? 'legacy'
    : isSha256Hash(normalizedExpected)
      ? 'sha256'
      : 'unknown';

  if (buffer.byteLength === 0) {
    return {
      ok: false,
      status: 'empty',
      algorithm,
      actualHash: null,
    };
  }

  if (algorithm === 'legacy') {
    const actualHash = computeLegacyFallbackHash(buffer);
    const ok = actualHash.toLowerCase() === normalizedExpected.toLowerCase();
    return {
      ok,
      status: ok ? 'match' : 'mismatch',
      algorithm,
      actualHash,
    };
  }

  if (algorithm === 'sha256') {
    const actualHash = await computeSha256Hex(buffer);
    if (!actualHash) {
      return {
        ok: false,
        status: 'crypto-unavailable',
        algorithm,
        actualHash: null,
      };
    }
    const ok = actualHash.toLowerCase() === normalizedExpected.toLowerCase();
    return {
      ok,
      status: ok ? 'match' : 'mismatch',
      algorithm,
      actualHash,
    };
  }

  return {
    ok: false,
    status: 'unrecognized-format',
    algorithm: 'unknown',
    actualHash: null,
  };
}

/**
 * Verifica se uma página renderizada em canvas está visualmente em branco
 * (alta luminância uniforme / baixa variância), usada para pular capas vazias.
 */
export function isPixelDataBlank(
  data: Uint8ClampedArray,
  sampleStep = 16,
): boolean {
  let nonWhiteCount = 0;
  let totalSamples = 0;
  for (let i = 0; i < data.length; i += 4 * sampleStep) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const a = data[i + 3];
    if (a < 10) continue;
    totalSamples++;
    // Considera pixel "com tinta" qualquer ponto abaixo do limiar de papel branco
    if (r < 238 || g < 238 || b < 238) {
      nonWhiteCount++;
    }
  }
  if (totalSamples === 0) return true;
  const inkRatio = nonWhiteCount / totalSamples;
  return inkRatio < 0.004;
}

export function cleanBookTitleFromFileName(fileName: string): string {
  return fileName
    .replace(/\.pdf$/i, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
