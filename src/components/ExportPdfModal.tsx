import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Download, FileOutput, Loader2, X } from 'lucide-react';
import {
  exportAnnotatedPdf,
  parseExportPageRange,
  type PdfExportMode,
  type PdfExportProgress,
} from '../core/pdfExport';
import {
  loadAllPageAnnotationsForBook,
  loadAsset,
  loadLinksForBook,
  loadPdfBuffer,
} from '../storage/db';
import type {
  AppSettings,
  AppTheme,
  BookRecord,
  PageAppearanceConfig,
} from '../types/ktava';

interface ExportPdfModalProps {
  isOpen: boolean;
  book: BookRecord | null;
  booksByHash: Record<string, BookRecord>;
  currentPage: number;
  appearance: PageAppearanceConfig;
  effectiveTheme: AppTheme;
  settings: AppSettings;
  onBeforeExport?: () => Promise<void>;
  onClose: () => void;
}

type RangePreset = 'all' | 'current' | 'custom';

function slugifyFileName(title: string): string {
  const base = title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base || 'documento';
}

export const ExportPdfModal: React.FC<ExportPdfModalProps> = ({
  isOpen,
  book,
  booksByHash,
  currentPage,
  appearance,
  effectiveTheme,
  settings,
  onBeforeExport,
  onClose,
}) => {
  const [mode, setMode] = useState<PdfExportMode>('with-margins');
  const [rangePreset, setRangePreset] = useState<RangePreset>('all');
  const [customRange, setCustomRange] = useState('1-5');
  const [includeLinks, setIncludeLinks] = useState(true);
  const [isExporting, setIsExporting] = useState(false);
  const [progress, setProgress] = useState<PdfExportProgress | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [doneSummary, setDoneSummary] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (isOpen) {
      setErrorMsg(null);
      setDoneSummary(null);
      setProgress(null);
      setCustomRange(
        book && book.pageCount > 1
          ? `1-${Math.min(5, book.pageCount)}`
          : '1',
      );
    }
    return () => {
      abortRef.current?.abort();
    };
  }, [isOpen, book?.contentHash, book?.pageCount]);

  const effectiveRangeInput = useMemo(() => {
    if (rangePreset === 'all') return 'todas';
    if (rangePreset === 'current') return String(Math.max(1, currentPage));
    return customRange;
  }, [rangePreset, currentPage, customRange]);

  const parsedRange = useMemo(() => {
    if (!book) return { pages: [], error: 'Livro inválido.' };
    return parseExportPageRange(effectiveRangeInput, book.pageCount);
  }, [book, effectiveRangeInput]);

  if (!isOpen || !book) return null;

  const handleCancelExport = () => {
    abortRef.current?.abort();
  };

  const handleExport = async () => {
    if (isExporting) return;
    if (parsedRange.error || parsedRange.pages.length === 0) {
      setErrorMsg(parsedRange.error ?? 'Informe um intervalo válido.');
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setIsExporting(true);
    setErrorMsg(null);
    setDoneSummary(null);
    setProgress({
      current: 0,
      total: parsedRange.pages.length,
      pageNumber: parsedRange.pages[0] ?? 1,
      phase: 'preparing',
    });

    try {
      if (onBeforeExport) {
        await onBeforeExport();
      }
      if (controller.signal.aborted) {
        throw new DOMException('Exportação cancelada.', 'AbortError');
      }

      const [pdfRes, annotationsByPage, links] = await Promise.all([
        loadPdfBuffer(book),
        loadAllPageAnnotationsForBook(book.contentHash),
        includeLinks ? loadLinksForBook(book.contentHash) : Promise.resolve([]),
      ]);

      if (!pdfRes.buffer) {
        throw new Error(
          pdfRes.error ??
            'Não foi possível ler o arquivo PDF original para exportar.',
        );
      }

      const { pdfBytes, exportedPages } = await exportAnnotatedPdf({
        originalPdfBytes: pdfRes.buffer,
        book,
        booksByHash,
        annotationsByPage,
        links,
        penSettings: settings.penAndMargin,
        appearance,
        effectiveTheme,
        accentColor: settings.accentColor,
        options: {
          mode,
          pageRangeInput: effectiveRangeInput,
          includeLinks,
        },
        loadAsset,
        onProgress: (p) => setProgress(p),
        signal: controller.signal,
      });

      const stableCopy = new Uint8Array(pdfBytes.byteLength);
      stableCopy.set(pdfBytes);
      const blob = new Blob([stableCopy.buffer], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${slugifyFileName(book.title)}-anotado.pdf`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);

      setDoneSummary(
        `Novo PDF gerado com ${exportedPages.length} ${exportedPages.length === 1 ? 'página' : 'páginas'}. O original não foi modificado.`,
      );
    } catch (err) {
      if (
        (err instanceof DOMException && err.name === 'AbortError') ||
        controller.signal.aborted
      ) {
        setErrorMsg('Exportação cancelada pelo usuário.');
      } else {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Falha ao gerar o novo arquivo PDF.',
        );
      }
    } finally {
      abortRef.current = null;
      setIsExporting(false);
    }
  };

  const pct =
    progress && progress.total > 0
      ? Math.min(100, Math.round((progress.current / progress.total) * 100))
      : 0;

  return (
    <div
      className="kt-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-pdf-modal-title"
      data-testid="export-pdf-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isExporting) onClose();
      }}
    >
      <div
        className="kt-modal-panel flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border shadow-2xl"
        style={{
          backgroundColor: 'var(--kt-surface)',
          borderColor: 'var(--kt-border)',
          color: 'var(--kt-text)',
        }}
      >
        <div
          className="flex items-center justify-between border-b px-5 py-4"
          style={{ borderColor: 'var(--kt-border)' }}
        >
          <div className="flex items-center gap-2.5">
            <FileOutput size={18} style={{ color: 'var(--kt-accent)' }} />
            <div>
              <h2
                id="export-pdf-modal-title"
                className="font-display text-base font-semibold"
              >
                Exportar novo PDF anotado
              </h2>
              <p className="text-xs" style={{ color: 'var(--kt-text-muted)' }}>
                Gera uma cópia independente sem alterar o arquivo original.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isExporting}
            onClick={onClose}
            aria-label="Fechar exportação de PDF"
            className="kt-btn flex h-8 w-8 items-center justify-center rounded-lg border disabled:opacity-40"
            style={{
              borderColor: 'var(--kt-border)',
              backgroundColor: 'var(--kt-surface-elevated)',
            }}
          >
            <X size={15} />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          <div
            className="rounded-lg border px-3.5 py-2.5 text-xs"
            style={{
              borderColor: 'var(--kt-border)',
              backgroundColor: 'var(--kt-surface-elevated)',
            }}
          >
            <div className="font-semibold">{book.title}</div>
            <div
              className="mt-0.5 font-mono-tabular"
              style={{ color: 'var(--kt-text-muted)' }}
            >
              {book.pageCount} páginas · página atual: {currentPage}
            </div>
          </div>

          <section className="space-y-2.5">
            <h3 className="text-xs font-semibold tracking-wide uppercase" style={{ color: 'var(--kt-text-muted)' }}>
              Formato das páginas exportadas
            </h3>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <button
                type="button"
                disabled={isExporting}
                data-testid="export-mode-original-overlay"
                onClick={() => setMode('original-overlay')}
                aria-pressed={mode === 'original-overlay'}
                data-surface-tint="true"
                className="kt-option flex flex-col items-start gap-1 rounded-lg border p-3 text-left"
                style={{
                  borderColor:
                    mode === 'original-overlay'
                      ? 'var(--kt-accent)'
                      : 'var(--kt-border)',
                  backgroundColor:
                    mode === 'original-overlay'
                      ? 'var(--kt-surface-elevated)'
                      : 'transparent',
                }}
              >
                <span className="text-xs font-semibold">
                  Página original + anotações
                </span>
                <span
                  className="text-[11px] leading-relaxed"
                  style={{ color: 'var(--kt-text-muted)' }}
                >
                  Mantém as dimensões originais do PDF e desenha traços, blocos e recortes sobre a página.
                </span>
              </button>

              <button
                type="button"
                disabled={isExporting}
                data-testid="export-mode-with-margins"
                onClick={() => setMode('with-margins')}
                aria-pressed={mode === 'with-margins'}
                data-surface-tint="true"
                className="kt-option flex flex-col items-start gap-1 rounded-lg border p-3 text-left"
                style={{
                  borderColor:
                    mode === 'with-margins'
                      ? 'var(--kt-accent)'
                      : 'var(--kt-border)',
                  backgroundColor:
                    mode === 'with-margins'
                      ? 'var(--kt-surface-elevated)'
                      : 'transparent',
                }}
              >
                <span className="text-xs font-semibold">
                  Páginas alargadas com margens
                </span>
                <span
                  className="text-[11px] leading-relaxed"
                  style={{ color: 'var(--kt-text-muted)' }}
                >
                  Alarga cada página incluindo as duas margens, notas, recortes e padrão configurado.
                </span>
              </button>
            </div>
          </section>

          <section className="space-y-2.5">
            <h3 className="text-xs font-semibold tracking-wide uppercase" style={{ color: 'var(--kt-text-muted)' }}>
              Intervalo de páginas
            </h3>
            <div className="flex flex-wrap gap-2">
              {(
                [
                  { id: 'all', label: `Todas (1–${book.pageCount})` },
                  { id: 'current', label: `Página atual (${currentPage})` },
                  { id: 'custom', label: 'Intervalo personalizado' },
                ] as Array<{ id: RangePreset; label: string }>
              ).map((opt) => {
                const active = rangePreset === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={isExporting}
                    data-testid={`export-range-${opt.id}`}
                    onClick={() => setRangePreset(opt.id)}
                    aria-pressed={active}
                    data-surface-tint="true"
                    className="kt-option rounded-lg border px-3 py-1.5 text-xs font-medium"
                    style={{
                      borderColor: active
                        ? 'var(--kt-accent)'
                        : 'var(--kt-border)',
                      backgroundColor: active
                        ? 'var(--kt-surface-elevated)'
                        : 'transparent',
                    }}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            {rangePreset === 'custom' && (
              <div className="space-y-1">
                <input
                  type="text"
                  disabled={isExporting}
                  data-testid="export-custom-range-input"
                  value={customRange}
                  onChange={(e) => setCustomRange(e.target.value)}
                  placeholder="Ex.: 1-5, 8, 12-16"
                  aria-label="Intervalo personalizado de páginas"
                  className="w-full rounded-lg border px-3 py-2 font-mono-tabular text-xs"
                  style={{
                    backgroundColor: 'var(--kt-surface-elevated)',
                    borderColor: parsedRange.error
                      ? '#ef4444'
                      : 'var(--kt-border)',
                  }}
                />
                <p
                  className="text-[11px] font-mono-tabular"
                  style={{
                    color: parsedRange.error
                      ? '#f87171'
                      : 'var(--kt-text-muted)',
                  }}
                >
                  {parsedRange.error
                    ? parsedRange.error
                    : `${parsedRange.pages.length} ${parsedRange.pages.length === 1 ? 'página selecionada' : 'páginas selecionadas'}.`}
                </p>
              </div>
            )}
          </section>

          <label className="kt-option-row flex cursor-pointer items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-xs" style={{ borderColor: 'var(--kt-border)' }}>
            <div>
              <div className="font-medium">Incluir ligações e referências</div>
              <div style={{ color: 'var(--kt-text-muted)' }}>
                Desenha curvas quando as duas pontas estiverem no intervalo e rótulos de livro/página nos demais casos.
              </div>
            </div>
            <input
              type="checkbox"
              disabled={isExporting}
              checked={includeLinks}
              onChange={(e) => setIncludeLinks(e.target.checked)}
              className="h-4 w-4 accent-[var(--kt-accent)]"
            />
          </label>

          {isExporting && progress && (
            <div
              data-testid="export-progress-box"
              className="space-y-2 rounded-lg border p-3 text-xs"
              style={{
                borderColor: 'var(--kt-accent)',
                backgroundColor: 'var(--kt-surface-elevated)',
              }}
            >
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-medium">
                  <Loader2 size={13} className="animate-spin" />
                  <span>
                    {progress.phase === 'finalizing'
                      ? 'Finalizando documento PDF...'
                      : progress.phase === 'preparing'
                        ? 'Preparando páginas...'
                        : `Exportando página ${progress.pageNumber} (${progress.current}/${progress.total})`}
                  </span>
                </span>
                <span className="font-mono-tabular">{pct}%</span>
              </div>
              <div
                className="h-1.5 w-full overflow-hidden rounded-full"
                style={{ backgroundColor: 'var(--kt-border)' }}
              >
                <div
                  className="h-full transition-all"
                  style={{
                    width: `${pct}%`,
                    backgroundColor: 'var(--kt-accent)',
                  }}
                />
              </div>
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              className="rounded-lg border px-3 py-2 text-xs text-red-400"
              style={{
                borderColor: 'var(--kt-border)',
                backgroundColor: 'var(--kt-surface-elevated)',
              }}
            >
              {errorMsg}
            </div>
          )}

          {doneSummary && (
            <div
              role="status"
              data-testid="export-done-banner"
              className="flex items-center gap-2 rounded-lg border px-3 py-2.5 text-xs"
              style={{
                borderColor: 'var(--kt-accent)',
                backgroundColor: 'var(--kt-surface-elevated)',
              }}
            >
              <Check size={14} style={{ color: 'var(--kt-accent)' }} />
              <span>{doneSummary}</span>
            </div>
          )}
        </div>

        <div
          className="flex items-center justify-end gap-2 border-t px-5 py-3.5"
          style={{ borderColor: 'var(--kt-border)' }}
        >
          {isExporting ? (
            <button
              type="button"
              data-testid="cancel-export-btn"
              onClick={handleCancelExport}
              className="kt-btn rounded-lg border px-4 py-2 text-xs font-medium text-red-400"
              style={{ borderColor: 'var(--kt-border)' }}
            >
              Cancelar exportação
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={onClose}
                className="kt-btn rounded-lg border px-4 py-2 text-xs font-medium"
                style={{ borderColor: 'var(--kt-border)' }}
              >
                Fechar
              </button>
              <button
                type="button"
                data-testid="start-export-btn"
                disabled={Boolean(parsedRange.error) || parsedRange.pages.length === 0}
                onClick={() => void handleExport()}
                className="kt-btn-primary flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold disabled:opacity-45"
                style={{
                  backgroundColor: 'var(--kt-accent)',
                  color: 'var(--kt-accent-contrast)',
                }}
              >
                <Download size={14} />
                <span>Gerar PDF</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
