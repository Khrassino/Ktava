import type { NotebookVariant } from '../types/ktava';

export const MAX_INSPECT_PREVIEW_PAGES = 4;

export type InspectOpenAnimation =
  | 'book-cover'
  | 'stack-spread'
  | 'sheet-peel'
  | 'notepad-lift'
  | 'none';

export interface InspectPreviewSpec {
  maxPages: number;
  canOpen: boolean;
  animation: InspectOpenAnimation;
}

/**
 * Define quantas páginas podem ser folheadas na inspeção e qual animação
 * específica de abertura combina com o estilo visual do arquivo.
 * Arquivos com 1 página (ou menos) permanecem estáticos, sem animação de abertura.
 */
export function resolveInspectPreviewSpec(
  pageCount: number,
  variant: NotebookVariant,
): InspectPreviewSpec {
  const safeCount = Number.isFinite(pageCount) ? Math.floor(pageCount) : 0;
  const maxPages = Math.min(MAX_INSPECT_PREVIEW_PAGES, Math.max(0, safeCount));

  if (maxPages < 2) {
    return {
      maxPages: Math.max(0, maxPages),
      canOpen: false,
      animation: 'none',
    };
  }

  let animation: InspectOpenAnimation = 'book-cover';
  if (variant === 'pilha') {
    animation = 'stack-spread';
  } else if (variant === 'folha') {
    animation = 'sheet-peel';
  } else if (variant === 'destacavel') {
    animation = 'notepad-lift';
  }

  return {
    maxPages,
    canOpen: true,
    animation,
  };
}

export function clampInspectPage(page: number, maxPages: number): number {
  const limit = Math.max(1, Math.floor(maxPages));
  const safePage = Number.isFinite(page) ? Math.floor(page) : 1;
  return Math.min(limit, Math.max(1, safePage));
}

export function getInspectActionHint(
  spec: InspectPreviewSpec,
  isOpen: boolean,
  currentPage: number,
): string {
  if (!spec.canOpen) {
    return spec.maxPages === 1 ? '1 página' : 'Prévia indisponível';
  }
  if (!isOpen) {
    return `Clique na capa para folhear (até ${spec.maxPages} págs.)`;
  }
  return `Página ${clampInspectPage(currentPage, spec.maxPages)} de ${spec.maxPages}`;
}
