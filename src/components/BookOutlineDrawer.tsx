import React, { useMemo, useState } from 'react';
import {
  BookMarked,
  Check,
  ChevronDown,
  ChevronRight,
  FolderPlus,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { formatPrintedPage } from '../core/pageNumbering';
import { buildMergedOutline } from '../core/outline';
import type {
  ManualOutlineItem,
  OutlineNode,
  PageNumberOffsetRule,
} from '../types/ktava';

interface BookOutlineDrawerProps {
  isOpen: boolean;
  pdfOutline: OutlineNode[];
  isLoadingOutline: boolean;
  outlineRenames?: Record<string, string>;
  manualOutlineItems?: ManualOutlineItem[];
  pageNumberRules?: PageNumberOffsetRule[];
  currentPage: number;
  totalPages: number;
  onJumpToPage: (pageNumber: number) => void;
  onRenameOutlineNode: (nodeId: string, isManual: boolean, nextTitle: string) => void;
  onResetPdfOutlineRename: (nodeId: string) => void;
  onAddManualOutlineItem: (params: {
    title: string;
    pageNumber: number;
    parentId?: string | null;
  }) => void;
  onDeleteManualOutlineItem: (itemId: string) => void;
  onClose: () => void;
}

export const BookOutlineDrawer: React.FC<BookOutlineDrawerProps> = ({
  isOpen,
  pdfOutline,
  isLoadingOutline,
  outlineRenames,
  manualOutlineItems,
  pageNumberRules,
  currentPage,
  totalPages,
  onJumpToPage,
  onRenameOutlineNode,
  onResetPdfOutlineRename,
  onAddManualOutlineItem,
  onDeleteManualOutlineItem,
  onClose,
}) => {
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [editingNodeId, setEditingNodeId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [showAddForm, setShowAddForm] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newPage, setNewPage] = useState(String(currentPage));
  const [newParentId, setNewParentId] = useState<string | null>(null);

  const mergedTree = useMemo(
    () => buildMergedOutline(pdfOutline, outlineRenames, manualOutlineItems),
    [pdfOutline, outlineRenames, manualOutlineItems],
  );

  if (!isOpen) return null;

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const openAddForm = (parentId: string | null = null) => {
    setNewParentId(parentId);
    setNewTitle('');
    setNewPage(String(currentPage));
    setShowAddForm(true);
    if (parentId) {
      setExpandedIds((prev) => new Set(prev).add(parentId));
    }
  };

  const handleSubmitNew = (e: React.FormEvent) => {
    e.preventDefault();
    const parsedPage = Math.max(
      1,
      Math.min(totalPages, parseInt(newPage, 10) || currentPage),
    );
    const title = newTitle.trim() || `Marcador p. ${parsedPage}`;
    onAddManualOutlineItem({
      title,
      pageNumber: parsedPage,
      parentId: newParentId,
    });
    setShowAddForm(false);
    setNewTitle('');
    setNewParentId(null);
  };

  const commitRename = (node: OutlineNode) => {
    const trimmed = editingTitle.trim();
    if (trimmed) {
      onRenameOutlineNode(node.id, Boolean(node.isManual), trimmed);
    }
    setEditingNodeId(null);
  };

  const renderNode = (node: OutlineNode, depth: number) => {
    const hasChildren = node.children.length > 0;
    const isExpanded = expandedIds.has(node.id);
    const isEditing = editingNodeId === node.id;
    const isActive = node.pageNumber === currentPage;
    const isRenamedPdf = !node.isManual && Boolean(outlineRenames?.[node.id]);

    const printed =
      node.pageNumber !== null
        ? formatPrintedPage(node.pageNumber, pageNumberRules).printedLabel
        : null;

    return (
      <div key={node.id} data-testid={`outline-node-${node.id}`}>
        <div
          className="group relative flex items-center gap-1 rounded-md px-1.5 py-1 text-xs kt-transition hover:bg-black/10"
          style={{
            paddingLeft: `${6 + depth * 14}px`,
            backgroundColor: isActive
              ? 'color-mix(in srgb, var(--kt-accent) 14%, transparent)'
              : undefined,
            color: isActive ? 'var(--kt-accent)' : 'var(--kt-text)',
          }}
        >
          {hasChildren ? (
            <button
              type="button"
              onClick={() => toggleExpand(node.id)}
              aria-label={isExpanded ? 'Recolher nível' : 'Expandir nível'}
              aria-expanded={isExpanded}
              className="flex h-5 w-5 shrink-0 items-center justify-center rounded hover:bg-black/10"
              style={{ color: 'var(--kt-text-muted)' }}
            >
              {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            </button>
          ) : (
            <span className="w-5 shrink-0" />
          )}

          {isEditing ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                commitRename(node);
              }}
              className="flex min-w-0 flex-1 items-center gap-1"
            >
              <input
                type="text"
                autoFocus
                dir="auto"
                value={editingTitle}
                onChange={(e) => setEditingTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.stopPropagation();
                    setEditingNodeId(null);
                  }
                }}
                aria-label="Editar título do marcador"
                className="min-w-0 flex-1 rounded border px-1.5 py-0.5 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--kt-surface)',
                  borderColor: 'var(--kt-accent)',
                  color: 'var(--kt-text)',
                }}
              />
              <button
                type="submit"
                aria-label="Salvar título do marcador"
                className="flex h-5 w-5 items-center justify-center rounded"
                style={{ color: 'var(--kt-accent)' }}
              >
                <Check size={12} />
              </button>
            </form>
          ) : (
            <button
              type="button"
              disabled={node.pageNumber === null}
              onClick={() => {
                if (node.pageNumber !== null) {
                  onJumpToPage(node.pageNumber);
                }
              }}
              title={node.title}
              className="flex min-w-0 flex-1 items-baseline justify-between gap-2 text-left disabled:opacity-60"
            >
              <span dir="auto" className="truncate font-medium">
                {node.title}
                {node.isManual && (
                  <span
                    className="ml-1.5 text-[10px] font-normal"
                    style={{ color: 'var(--kt-text-muted)' }}
                  >
                    (manual)
                  </span>
                )}
              </span>
              {node.pageNumber !== null && (
                <span
                  className="shrink-0 font-mono-tabular text-[10px]"
                  style={{ color: 'var(--kt-text-muted)' }}
                  title={`Página do PDF: ${node.pageNumber}`}
                >
                  {printed ? `${printed} (${node.pageNumber})` : node.pageNumber}
                </span>
              )}
            </button>
          )}

          {!isEditing && (
            <div
              className="pointer-events-none absolute top-1/2 right-1 flex -translate-y-1/2 items-center gap-0.5 rounded border px-0.5 opacity-0 shadow-sm kt-transition group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100"
              style={{
                backgroundColor: 'var(--kt-surface-elevated)',
                borderColor: 'var(--kt-border)',
              }}
            >
              <button
                type="button"
                onClick={() => {
                  setEditingNodeId(node.id);
                  setEditingTitle(node.title);
                }}
                aria-label={`Renomear ${node.title}`}
                title="Renomear marcador (salvo à parte)"
                className="flex h-5 w-5 items-center justify-center rounded hover:bg-black/15"
                style={{ color: 'var(--kt-text-muted)' }}
              >
                <Pencil size={11} />
              </button>
              {isRenamedPdf && (
                <button
                  type="button"
                  onClick={() => onResetPdfOutlineRename(node.id)}
                  aria-label="Restaurar nome original do PDF"
                  title="Restaurar título original do PDF"
                  className="flex h-5 w-5 items-center justify-center rounded hover:bg-black/15"
                  style={{ color: 'var(--kt-text-muted)' }}
                >
                  <RotateCcw size={11} />
                </button>
              )}
              <button
                type="button"
                onClick={() => openAddForm(node.id)}
                aria-label={`Adicionar subitem em ${node.title}`}
                title="Adicionar sub-marcador manual"
                className="flex h-5 w-5 items-center justify-center rounded hover:bg-black/15"
                style={{ color: 'var(--kt-text-muted)' }}
              >
                <FolderPlus size={11} />
              </button>
              {node.isManual && (
                <button
                  type="button"
                  onClick={() => onDeleteManualOutlineItem(node.id)}
                  aria-label={`Excluir marcador manual ${node.title}`}
                  title="Excluir marcador manual"
                  className="flex h-5 w-5 items-center justify-center rounded text-red-400 hover:bg-black/15"
                >
                  <Trash2 size={11} />
                </button>
              )}
            </div>
          )}
        </div>

        {hasChildren && isExpanded && (
          <div>{node.children.map((child) => renderNode(child, depth + 1))}</div>
        )}
      </div>
    );
  };

  return (
    <aside
      data-testid="outline-drawer"
      aria-label="Sumário e marcadores do livro"
      className="kt-drawer-in z-25 flex h-full w-64 shrink-0 flex-col border-r sm:w-72"
      style={{
        backgroundColor: 'var(--kt-surface)',
        borderColor: 'var(--kt-border)',
        color: 'var(--kt-text)',
      }}
    >
      <div
        className="flex items-center justify-between gap-2 border-b px-3 py-2"
        style={{ borderColor: 'var(--kt-border)' }}
      >
        <div className="flex items-center gap-1.5 text-xs font-semibold">
          <BookMarked size={14} style={{ color: 'var(--kt-accent)' }} />
          <span>Sumário</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            data-testid="add-manual-bookmark-btn"
            onClick={() => openAddForm(null)}
            title="Criar marcador manual na página atual"
            className="flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-medium"
            style={{
              borderColor: 'var(--kt-border)',
              backgroundColor: 'var(--kt-surface-elevated)',
            }}
          >
            <Plus size={11} />
            <span>Marcador</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Recolher painel de sumário"
            title="Recolher sumário"
            className="flex h-6 w-6 items-center justify-center rounded hover:bg-black/10"
            style={{ color: 'var(--kt-text-muted)' }}
          >
            <X size={13} />
          </button>
        </div>
      </div>

      {showAddForm && (
        <form
          onSubmit={handleSubmitNew}
          data-testid="manual-bookmark-form"
          className="space-y-2 border-b p-2.5 text-xs"
          style={{
            borderColor: 'var(--kt-border)',
            backgroundColor: 'var(--kt-surface-elevated)',
          }}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium">
              {newParentId ? 'Novo sub-marcador' : 'Novo marcador manual'}
            </span>
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              aria-label="Cancelar marcador"
              style={{ color: 'var(--kt-text-muted)' }}
            >
              <X size={12} />
            </button>
          </div>
          <input
            type="text"
            autoFocus
            dir="auto"
            placeholder="Título do marcador (ex.: Cap. II — Exegese)"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            className="w-full rounded border px-2 py-1 text-xs outline-none"
            style={{
              backgroundColor: 'var(--kt-surface)',
              borderColor: 'var(--kt-border)',
              color: 'var(--kt-text)',
            }}
          />
          <div className="flex items-center justify-between gap-2">
            <label className="flex items-center gap-1.5 text-[11px]">
              <span style={{ color: 'var(--kt-text-muted)' }}>Pág. PDF:</span>
              <input
                type="number"
                min={1}
                max={totalPages}
                value={newPage}
                onChange={(e) => setNewPage(e.target.value)}
                className="w-16 rounded border px-1.5 py-0.5 font-mono-tabular text-xs"
                style={{
                  backgroundColor: 'var(--kt-surface)',
                  borderColor: 'var(--kt-border)',
                }}
              />
            </label>
            <button
              type="submit"
              className="rounded px-2.5 py-1 text-[11px] font-semibold"
              style={{
                backgroundColor: 'var(--kt-accent)',
                color: 'var(--kt-accent-contrast)',
              }}
            >
              Salvar
            </button>
          </div>
        </form>
      )}

      <div className="flex-1 overflow-y-auto p-2">
        {isLoadingOutline ? (
          <p className="px-2 py-3 text-xs" style={{ color: 'var(--kt-text-muted)' }}>
            Lendo sumário do PDF...
          </p>
        ) : mergedTree.length === 0 ? (
          <div
            data-testid="empty-outline-notice"
            className="space-y-2.5 rounded-lg border border-dashed p-3 text-xs"
            style={{
              borderColor: 'var(--kt-border)',
              color: 'var(--kt-text-muted)',
            }}
          >
            <p className="leading-relaxed">
              Este livro não possui sumário embutido no arquivo PDF.
            </p>
            <button
              type="button"
              onClick={() => openAddForm(null)}
              className="flex w-full items-center justify-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium"
              style={{
                borderColor: 'var(--kt-accent)',
                backgroundColor: 'var(--kt-surface-elevated)',
                color: 'var(--kt-text)',
              }}
            >
              <Plus size={12} />
              <span>Criar marcador na página {currentPage}</span>
            </button>
          </div>
        ) : (
          <div className="space-y-0.5">
            {pdfOutline.length === 0 && (
              <p
                className="mb-2 px-1.5 text-[11px]"
                style={{ color: 'var(--kt-text-muted)' }}
              >
                Sem sumário embutido — exibindo seus marcadores manuais.
              </p>
            )}
            {mergedTree.map((node) => renderNode(node, 0))}
          </div>
        )}
      </div>
    </aside>
  );
};
