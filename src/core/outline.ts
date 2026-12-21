import type { ManualOutlineItem, OutlineNode } from '../types/ktava';
import { sanitizeOutlineTitle } from './textNormalization';

function applyRenamesAndManualChildren(
  nodes: OutlineNode[],
  renames: Record<string, string>,
  manualByParent: Map<string | null, ManualOutlineItem[]>,
): OutlineNode[] {
  return nodes.map((node) => {
    const renamedTitle = renames[node.id];
    const childrenFromPdf = applyRenamesAndManualChildren(
      node.children,
      renames,
      manualByParent,
    );
    const manualChildren = (manualByParent.get(node.id) ?? []).map((item) =>
      manualItemToNode(item, manualByParent),
    );
    return {
      ...node,
      title: renamedTitle ? sanitizeOutlineTitle(renamedTitle) : node.title,
      children: [...childrenFromPdf, ...manualChildren],
    };
  });
}

function manualItemToNode(
  item: ManualOutlineItem,
  manualByParent: Map<string | null, ManualOutlineItem[]>,
): OutlineNode {
  const nested = (manualByParent.get(item.id) ?? []).map((child) =>
    manualItemToNode(child, manualByParent),
  );
  return {
    id: item.id,
    title: sanitizeOutlineTitle(item.title),
    pageNumber: Math.max(1, Math.floor(item.pageNumber)),
    isManual: true,
    parentId: item.parentId ?? null,
    children: nested,
  };
}

/**
 * Mescla o sumário original extraído do PDF com renomeações e marcadores manuais
 * salvos separadamente no banco local (sem alterar o PDF).
 */
export function buildMergedOutline(
  pdfOutline: OutlineNode[],
  outlineRenames?: Record<string, string> | null,
  manualItems?: ManualOutlineItem[] | null,
): OutlineNode[] {
  const renames = outlineRenames ?? {};
  const manualList = [...(manualItems ?? [])].sort(
    (a, b) => a.createdAt - b.createdAt,
  );

  const manualIds = new Set(manualList.map((m) => m.id));
  const pdfIds = new Set<string>();
  const collectPdfIds = (list: OutlineNode[]) => {
    for (const n of list) {
      pdfIds.add(n.id);
      if (n.children.length > 0) collectPdfIds(n.children);
    }
  };
  collectPdfIds(pdfOutline);

  const manualByParent = new Map<string | null, ManualOutlineItem[]>();
  for (const item of manualList) {
    const validParent =
      item.parentId &&
      item.parentId !== item.id &&
      (pdfIds.has(item.parentId) || manualIds.has(item.parentId))
        ? item.parentId
        : null;
    const bucket = manualByParent.get(validParent) ?? [];
    bucket.push(item);
    manualByParent.set(validParent, bucket);
  }

  const mergedPdf = applyRenamesAndManualChildren(
    pdfOutline,
    renames,
    manualByParent,
  );
  const topLevelManual = (manualByParent.get(null) ?? []).map((item) =>
    manualItemToNode(item, manualByParent),
  );

  return [...mergedPdf, ...topLevelManual];
}

export function flattenOutlineIds(nodes: OutlineNode[]): string[] {
  const ids: string[] = [];
  const walk = (list: OutlineNode[]) => {
    for (const n of list) {
      ids.push(n.id);
      if (n.children.length > 0) walk(n.children);
    }
  };
  walk(nodes);
  return ids;
}
