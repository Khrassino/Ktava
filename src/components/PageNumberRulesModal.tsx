import React, { useState } from 'react';
import { Hash, Plus, Trash2, X } from 'lucide-react';
import { formatRulePrintedValue, normalizeOffsetRules } from '../core/pageNumbering';
import type { PageNumberOffsetRule } from '../types/ktava';

interface PageNumberRulesModalProps {
  isOpen: boolean;
  bookTitle: string;
  totalPages: number;
  currentPdfPage: number;
  rules: PageNumberOffsetRule[];
  onSaveRules: (nextRules: PageNumberOffsetRule[]) => void;
  onClose: () => void;
}

function makeRuleId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `pn-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export const PageNumberRulesModal: React.FC<PageNumberRulesModalProps> = ({
  isOpen,
  bookTitle,
  totalPages,
  currentPdfPage,
  rules,
  onSaveRules,
  onClose,
}) => {
  const [draftRules, setDraftRules] = useState<PageNumberOffsetRule[]>(() =>
    normalizeOffsetRules(rules),
  );

  if (!isOpen) return null;

  const handleAddRule = () => {
    const usedStarts = new Set(draftRules.map((r) => r.pdfStartPage));
    let start = Math.max(1, Math.min(totalPages, currentPdfPage));
    while (usedStarts.has(start) && start < totalPages) {
      start++;
    }
    setDraftRules((prev) =>
      [
        ...prev,
        {
          id: makeRuleId(),
          pdfStartPage: start,
          printedStartNumber: 1,
          prefix: '',
        },
      ].sort((a, b) => a.pdfStartPage - b.pdfStartPage),
    );
  };

  const updateRule = (id: string, patch: Partial<PageNumberOffsetRule>) => {
    setDraftRules((prev) =>
      prev.map((r) => (r.id === id ? { ...r, ...patch } : r)),
    );
  };

  const removeRule = (id: string) => {
    setDraftRules((prev) => prev.filter((r) => r.id !== id));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveRules(normalizeOffsetRules(draftRules));
    onClose();
  };

  return (
    <div
      className="kt-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="page-rules-title"
      data-testid="page-number-rules-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        onSubmit={handleSubmit}
        className="kt-modal-panel flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border shadow-2xl"
        style={{
          backgroundColor: 'var(--kt-surface)',
          borderColor: 'var(--kt-border)',
          color: 'var(--kt-text)',
        }}
      >
        <div
          className="flex items-center justify-between border-b px-5 py-3.5"
          style={{ borderColor: 'var(--kt-border)' }}
        >
          <div className="min-w-0">
            <h2
              id="page-rules-title"
              className="flex items-center gap-2 font-display text-base font-semibold"
            >
              <Hash size={16} style={{ color: 'var(--kt-accent)' }} />
              <span>Numeração impressa</span>
            </h2>
            <p
              className="truncate text-xs"
              style={{ color: 'var(--kt-text-muted)' }}
            >
              {bookTitle} ({totalPages} págs. no PDF)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar configuração de numeração"
            className="flex h-8 w-8 items-center justify-center rounded-lg border"
            style={{
              borderColor: 'var(--kt-border)',
              backgroundColor: 'var(--kt-surface-elevated)',
            }}
          >
            <X size={15} />
          </button>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-5 text-xs">
          <p style={{ color: 'var(--kt-text-muted)' }}>
            Defina intervalos para alinhar as páginas do PDF à numeração impressa do livro (ex.: PDF 1042 = impressa 1010). Use impressa inicial <strong>0</strong> quando quiser exibir somente um prefixo como <code>xii</code>.
          </p>

          {draftRules.length === 0 ? (
            <div
              className="rounded-lg border border-dashed p-4 text-center"
              style={{
                borderColor: 'var(--kt-border)',
                color: 'var(--kt-text-muted)',
              }}
            >
              Nenhum intervalo configurado ainda. Sem intervalos, o leitor exibe somente a página do PDF.
            </div>
          ) : (
            <div className="space-y-2.5">
              {draftRules.map((rule) => {
                const preview = formatRulePrintedValue(rule, rule.pdfStartPage);
                return (
                  <div
                    key={rule.id}
                    className="grid grid-cols-12 items-end gap-2 rounded-lg border p-2.5"
                    style={{
                      borderColor: 'var(--kt-border)',
                      backgroundColor: 'var(--kt-surface-elevated)',
                    }}
                  >
                    <label className="col-span-3 space-y-1">
                      <span
                        className="block text-[11px]"
                        style={{ color: 'var(--kt-text-muted)' }}
                      >
                        Início PDF
                      </span>
                      <input
                        type="number"
                        min={1}
                        max={totalPages}
                        value={rule.pdfStartPage}
                        onChange={(e) =>
                          updateRule(rule.id, {
                            pdfStartPage: Math.max(1, Number(e.target.value) || 1),
                          })
                        }
                        className="w-full rounded border px-2 py-1 font-mono-tabular text-xs"
                        style={{
                          backgroundColor: 'var(--kt-surface)',
                          borderColor: 'var(--kt-border)',
                        }}
                      />
                    </label>

                    <label className="col-span-4 space-y-1">
                      <span
                        className="block text-[11px]"
                        style={{ color: 'var(--kt-text-muted)' }}
                      >
                        Impressa inicial
                      </span>
                      <input
                        type="number"
                        min={0}
                        value={rule.printedStartNumber}
                        onChange={(e) =>
                          updateRule(rule.id, {
                            printedStartNumber: Math.max(
                              0,
                              Number(e.target.value) || 0,
                            ),
                          })
                        }
                        className="w-full rounded border px-2 py-1 font-mono-tabular text-xs"
                        style={{
                          backgroundColor: 'var(--kt-surface)',
                          borderColor: 'var(--kt-border)',
                        }}
                      />
                    </label>

                    <label className="col-span-4 space-y-1">
                      <span
                        className="block text-[11px]"
                        style={{ color: 'var(--kt-text-muted)' }}
                      >
                        Prefixo (opcional)
                      </span>
                      <input
                        type="text"
                        placeholder="ex.: xii ou Ap-"
                        value={rule.prefix ?? ''}
                        onChange={(e) =>
                          updateRule(rule.id, { prefix: e.target.value })
                        }
                        className="w-full rounded border px-2 py-1 text-xs"
                        style={{
                          backgroundColor: 'var(--kt-surface)',
                          borderColor: 'var(--kt-border)',
                        }}
                      />
                    </label>

                    <div className="col-span-1 flex justify-end pb-0.5">
                      <button
                        type="button"
                        onClick={() => removeRule(rule.id)}
                        aria-label="Remover intervalo"
                        className="flex h-7 w-7 items-center justify-center rounded text-red-400 hover:bg-black/15"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>

                    <div
                      className="col-span-12 font-mono-tabular text-[11px]"
                      style={{ color: 'var(--kt-text-muted)' }}
                    >
                      Prévia: PDF {rule.pdfStartPage} → Impressa{' '}
                      <strong style={{ color: 'var(--kt-text)' }}>
                        {preview ?? '—'}
                      </strong>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <button
            type="button"
            data-testid="add-page-rule-btn"
            onClick={handleAddRule}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium"
            style={{
              borderColor: 'var(--kt-border)',
              backgroundColor: 'var(--kt-surface-elevated)',
            }}
          >
            <Plus size={13} />
            <span>Adicionar intervalo (a partir da p. {currentPdfPage})</span>
          </button>
        </div>

        <div
          className="flex items-center justify-end gap-2 border-t px-5 py-3"
          style={{ borderColor: 'var(--kt-border)' }}
        >
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border px-3.5 py-1.5 text-xs font-medium"
            style={{ borderColor: 'var(--kt-border)' }}
          >
            Cancelar
          </button>
          <button
            type="submit"
            data-testid="save-page-rules-btn"
            className="rounded-lg px-4 py-1.5 text-xs font-semibold"
            style={{
              backgroundColor: 'var(--kt-accent)',
              color: 'var(--kt-accent-contrast)',
            }}
          >
            Aplicar numeração
          </button>
        </div>
      </form>
    </div>
  );
};
