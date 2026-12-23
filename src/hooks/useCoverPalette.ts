import { useEffect, useMemo, useState } from 'react';
import {
  extractCoverPalette,
  getCachedCoverPalette,
} from '../core/coverPalette';
import {
  pickNotebookPalette,
  type NotebookPalette,
} from '../core/notebookStyle';

/**
 * Retorna uma paleta harmônica derivada da primeira página do PDF (capa),
 * mantendo o cache síncrono para evitar flashes visuais ao renderizar a estante.
 */
export function useCoverPalette(
  contentHash: string,
  coverDataUrl: string | null | undefined,
): NotebookPalette {
  const fallback = useMemo(
    () => pickNotebookPalette(contentHash),
    [contentHash],
  );

  const [resolved, setResolved] = useState<{
    url: string | null | undefined;
    palette: NotebookPalette | null;
  }>(() => ({
    url: coverDataUrl,
    palette: getCachedCoverPalette(coverDataUrl),
  }));

  useEffect(() => {
    if (!coverDataUrl) {
      setResolved({ url: coverDataUrl, palette: null });
      return;
    }

    const cached = getCachedCoverPalette(coverDataUrl);
    if (cached) {
      setResolved({ url: coverDataUrl, palette: cached });
      return;
    }

    let cancelled = false;
    void extractCoverPalette(coverDataUrl).then((palette) => {
      if (cancelled || !palette) return;
      setResolved({ url: coverDataUrl, palette });
    });

    return () => {
      cancelled = true;
    };
  }, [coverDataUrl]);

  if (coverDataUrl && resolved.url === coverDataUrl && resolved.palette) {
    return resolved.palette;
  }

  return fallback;
}
