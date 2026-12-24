/**
 * Hash determinístico legado, mantido para reconhecer livros importados em
 * contextos nos quais crypto.subtle não estava disponível.
 */
function computeFallbackFileHash(buffer: ArrayBuffer): string {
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

/**
 * Calcula o hash SHA-256 do conteúdo do arquivo PDF para identificá-lo
 * independentemente do nome do arquivo no sistema.
 */
export async function computeFileSha256(buffer: ArrayBuffer): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', buffer);
    const bytes = new Uint8Array(digest);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return computeFallbackFileHash(buffer);
}

/**
 * Confirma que os bytes ainda correspondem à identidade usada para indexar o PDF.
 */
export async function matchesFileSha256(
  buffer: ArrayBuffer,
  expectedHash: string,
): Promise<boolean> {
  const actualHash = expectedHash.startsWith('fb-')
    ? computeFallbackFileHash(buffer)
    : await computeFileSha256(buffer);
  return actualHash === expectedHash;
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
