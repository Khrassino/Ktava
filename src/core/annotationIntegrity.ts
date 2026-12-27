import type {
  BlockRecord,
  LinkRecord,
  PageAnnotationRecord,
  PdfAnchorRecord,
} from '../types/ktava';

/**
 * Extrai todos os IDs de assets referenciados por uma lista de blocos.
 */
export function collectAssetIdsFromBlocks(blocks: readonly BlockRecord[]): string[] {
  const ids: string[] = [];
  for (const blk of blocks) {
    if (blk.assetId) {
      ids.push(blk.assetId);
    }
  }
  return ids;
}

/**
 * Extrai todos os IDs de assets referenciados por um conjunto de páginas de anotação.
 */
export function collectReferencedAssetIds(
  pages: readonly PageAnnotationRecord[],
): Set<string> {
  const refs = new Set<string>();
  for (const page of pages) {
    for (const blk of page.blocks) {
      if (blk.assetId) {
        refs.add(blk.assetId);
      }
    }
  }
  return refs;
}

/**
 * Calcula quais IDs candidatos de assets estão órfãos (não referenciados em
 * nenhuma página persistida e nem protegidos por histórico de desfazer/refazer).
 */
export function findOrphanAssetIds(
  candidateAssetIds: Iterable<string>,
  allPages: readonly PageAnnotationRecord[],
  protectedAssetIds: ReadonlySet<string> = new Set(),
): string[] {
  const referenced = collectReferencedAssetIds(allPages);
  const orphans = new Set<string>();
  for (const id of candidateAssetIds) {
    if (!id) continue;
    if (referenced.has(id)) continue;
    if (protectedAssetIds.has(id)) continue;
    orphans.add(id);
  }
  return Array.from(orphans);
}

/**
 * Calcula âncoras de PDF não referenciadas por nenhum link ativo.
 */
export function findOrphanAnchorIds(
  anchors: readonly PdfAnchorRecord[],
  links: readonly LinkRecord[],
): string[] {
  const referenced = new Set<string>();
  for (const link of links) {
    if (link.from.itemType === 'pdf-anchor') referenced.add(link.from.itemId);
    if (link.to.itemType === 'pdf-anchor') referenced.add(link.to.itemId);
  }
  return anchors.filter((a) => !referenced.has(a.id)).map((a) => a.id);
}

/**
 * Mescla duas listas de links sem duplicatas por `id`, preservando o registro
 * com `updatedAt` mais recente.
 */
export function mergeUniqueLinks(
  first: readonly LinkRecord[],
  second: readonly LinkRecord[],
): LinkRecord[] {
  const map = new Map<string, LinkRecord>();
  for (const link of [...first, ...second]) {
    const existing = map.get(link.id);
    if (!existing || link.updatedAt >= existing.updatedAt) {
      map.set(link.id, link);
    }
  }
  return Array.from(map.values());
}
