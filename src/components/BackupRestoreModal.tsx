import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Check,
  Download,
  Loader2,
  Upload,
  X,
} from 'lucide-react';
import {
  buildBackupZipBlob,
  buildRestoreExecutionPlan,
  inspectBackupAgainstExisting,
  parseBackupZipArchive,
  type BackupArchivePayload,
  type BackupInspectionReport,
  type RestoreConflictStrategy,
} from '../core/backup';
import {
  applyBackupRestorePlan,
  getExistingPdfHashes,
  loadAllAssets,
  loadAllLinks,
  loadAllPageAnnotations,
  readPdfBufferForBackup,
} from '../storage/db';
import type {
  AppSettings,
  BookRecord,
  CollectionRecord,
} from '../types/ktava';

interface BackupRestoreModalProps {
  isOpen: boolean;
  initialTab?: 'backup' | 'restore';
  books: BookRecord[];
  collections: CollectionRecord[];
  settings: AppSettings;
  onClose: () => void;
  onBackupCompleted: (timestamp: number) => void;
  onRestoreApplied: () => Promise<void>;
}

export const BackupRestoreModal: React.FC<BackupRestoreModalProps> = ({
  isOpen,
  initialTab = 'backup',
  books,
  collections,
  settings,
  onClose,
  onBackupCompleted,
  onRestoreApplied,
}) => {
  const [tab, setTab] = useState<'backup' | 'restore'>(initialTab);
  const [includePdfs, setIncludePdfs] = useState(true);
  const [isWorking, setIsWorking] = useState(false);
  const [progressLabel, setProgressLabel] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [parsedArchive, setParsedArchive] = useState<BackupArchivePayload | null>(
    null,
  );
  const [inspection, setInspection] = useState<BackupInspectionReport | null>(
    null,
  );
  const [strategy, setStrategy] =
    useState<RestoreConflictStrategy>('keep-existing');
  const [perBookStrategy, setPerBookStrategy] = useState<
    Record<string, RestoreConflictStrategy>
  >({});
  const [restoreSettings, setRestoreSettings] = useState(true);

  const zipInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      setTab(initialTab);
      setErrorMsg(null);
      setSuccessMsg(null);
      setProgressLabel(null);
      setParsedArchive(null);
      setInspection(null);
      setPerBookStrategy({});
      setStrategy('keep-existing');
    }
  }, [isOpen, initialTab]);

  if (!isOpen) return null;

  const handleExportBackup = async () => {
    setIsWorking(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const [annotations, links, assets] = await Promise.all([
        loadAllPageAnnotations(),
        loadAllLinks(),
        loadAllAssets(),
      ]);

      const { blob, manifest } = await buildBackupZipBlob({
        settings,
        collections,
        books,
        pageAnnotations: annotations,
        links,
        assets,
        includePdfs,
        readPdfBuffer: readPdfBufferForBackup,
        onProgress: (label, cur, tot) => {
          setProgressLabel(`${label} (${cur}/${tot})`);
        },
      });

      const dateTag = new Date().toISOString().slice(0, 10);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `ktava-backup-${dateTag}.zip`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);

      onBackupCompleted(Date.now());
      setSuccessMsg(
        `Backup salvo (${manifest.counts.books} livros, ${manifest.counts.pageAnnotations} págs. anotadas, ${manifest.counts.links} ligações, ${manifest.counts.pdfs} PDFs).`,
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Falha ao gerar arquivo de backup.',
      );
    } finally {
      setProgressLabel(null);
      setIsWorking(false);
    }
  };

  const handleSelectBackupFile = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setIsWorking(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    setParsedArchive(null);
    setInspection(null);
    setProgressLabel('Lendo arquivo de backup...');

    try {
      const bytes = await file.arrayBuffer();
      const archive = await parseBackupZipArchive(bytes);
      const [existingAnns, existingLinks, existingAssets] = await Promise.all([
        loadAllPageAnnotations(),
        loadAllLinks(),
        loadAllAssets(),
      ]);

      const report = inspectBackupAgainstExisting({
        backup: archive,
        existingBooks: books,
        existingCollections: collections,
        existingAnnotations: existingAnns,
        existingLinks,
        existingAssetIds: new Set(existingAssets.map((a) => a.id)),
      });

      setParsedArchive(archive);
      setInspection(report);
      setPerBookStrategy({});
      setRestoreSettings(report.hasSettingsInBackup);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Não foi possível ler o arquivo zip de backup.',
      );
    } finally {
      setProgressLabel(null);
      setIsWorking(false);
    }
  };

  const handleApplyRestore = async () => {
    if (!parsedArchive || !inspection) return;
    setIsWorking(true);
    setErrorMsg(null);
    setProgressLabel('Aplicando restauração...');

    try {
      const [existingAnns, existingLinks, existingAssets, existingPdfHashes] =
        await Promise.all([
          loadAllPageAnnotations(),
          loadAllLinks(),
          loadAllAssets(),
          getExistingPdfHashes(),
        ]);

      const plan = buildRestoreExecutionPlan({
        backup: parsedArchive,
        existingBooks: books,
        existingCollections: collections,
        existingAnnotations: existingAnns,
        existingLinks,
        existingAssetIds: new Set(existingAssets.map((a) => a.id)),
        existingPdfHashes,
        strategy,
        perBookStrategy,
        restoreSettings,
      });

      await applyBackupRestorePlan(plan);
      await onRestoreApplied();

      setSuccessMsg(
        `Restauração concluída: ${plan.summary.addedBooks} livros novos, ${plan.summary.updatedBooks} atualizados, ${plan.summary.addedAnnotations + plan.summary.updatedAnnotations} páginas anotadas, ${plan.summary.addedLinks + plan.summary.updatedLinks} ligações, ${plan.summary.restoredPdfs} PDFs gravados.`,
      );
      setParsedArchive(null);
      setInspection(null);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Falha ao gravar os dados restaurados.',
      );
    } finally {
      setProgressLabel(null);
      setIsWorking(false);
    }
  };

  return (
    <div
      className="kt-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="backup-restore-title"
      data-testid="backup-restore-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isWorking) onClose();
      }}
    >
      <div
        className="kt-modal-panel flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border shadow-2xl"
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
            <Archive size={18} style={{ color: 'var(--kt-accent)' }} />
            <div>
              <h2
                id="backup-restore-title"
                className="font-display text-base font-semibold"
              >
                Backup e restauração (.zip)
              </h2>
              <p className="text-xs" style={{ color: 'var(--kt-text-muted)' }}>
                Exporte ou restaure sua biblioteca inteira em um único arquivo local.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isWorking}
            onClick={onClose}
            aria-label="Fechar janela de backup"
            className="kt-btn flex h-8 w-8 items-center justify-center rounded-lg border disabled:opacity-40"
            style={{
              borderColor: 'var(--kt-border)',
              backgroundColor: 'var(--kt-surface-elevated)',
            }}
          >
            <X size={15} />
          </button>
        </div>

        <div
          className="flex gap-1 border-b px-5 pt-2.5 pb-2"
          style={{ borderColor: 'var(--kt-border)' }}
        >
          <button
            type="button"
            data-testid="backup-tab-btn"
            onClick={() => {
              setTab('backup');
              setErrorMsg(null);
            }}
            aria-pressed={tab === 'backup'}
            data-surface-tint="true"
            className="kt-option rounded-lg border px-3 py-1.5 text-xs font-semibold"
            style={{
              borderColor:
                tab === 'backup' ? 'var(--kt-accent)' : 'transparent',
              backgroundColor:
                tab === 'backup'
                  ? 'var(--kt-surface-elevated)'
                  : 'transparent',
            }}
          >
            Fazer backup
          </button>
          <button
            type="button"
            data-testid="restore-tab-btn"
            onClick={() => {
              setTab('restore');
              setErrorMsg(null);
            }}
            aria-pressed={tab === 'restore'}
            data-surface-tint="true"
            className="kt-option rounded-lg border px-3 py-1.5 text-xs font-semibold"
            style={{
              borderColor:
                tab === 'restore' ? 'var(--kt-accent)' : 'transparent',
              backgroundColor:
                tab === 'restore'
                  ? 'var(--kt-surface-elevated)'
                  : 'transparent',
            }}
          >
            Restaurar backup
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          {tab === 'backup' ? (
            <div key="backup-tab" className="kt-tab-panel space-y-4">
              <div
                className="rounded-lg border p-3.5"
                style={{
                  borderColor: 'var(--kt-border)',
                  backgroundColor: 'var(--kt-surface-elevated)',
                }}
              >
                <div className="font-semibold">Itens incluídos no arquivo .zip</div>
                <p
                  className="mt-1 leading-relaxed"
                  style={{ color: 'var(--kt-text-muted)' }}
                >
                  Anotações de todas as páginas, ligações, imagens e recortes, coleções, marcadores manuais do sumário, regras de numeração impressa, configurações de interface e estado da biblioteca (
                  <span className="font-mono-tabular">{books.length}</span> livros,{' '}
                  <span className="font-mono-tabular">{collections.length}</span>{' '}
                  coleções).
                </p>
              </div>

              <label
                className="kt-option-row flex cursor-pointer items-center justify-between gap-3 rounded-lg border px-3.5 py-3"
                style={{ borderColor: 'var(--kt-border)' }}
              >
                <div>
                  <div className="font-semibold">
                    Incluir arquivos PDF completos no backup
                  </div>
                  <div style={{ color: 'var(--kt-text-muted)' }}>
                    Recomendado para migrar para outro computador ou restaurar offline. Aumenta o tamanho do .zip conforme os PDFs armazenados.
                  </div>
                </div>
                <input
                  type="checkbox"
                  data-testid="backup-include-pdfs-checkbox"
                  checked={includePdfs}
                  onChange={(e) => setIncludePdfs(e.target.checked)}
                  className="h-4 w-4 accent-[var(--kt-accent)]"
                />
              </label>

              {settings.lastBackupAt && (
                <p
                  className="font-mono-tabular text-[11px]"
                  style={{ color: 'var(--kt-text-muted)' }}
                >
                  Último backup realizado em:{' '}
                  {new Date(settings.lastBackupAt).toLocaleString('pt-BR')}
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              <input
                ref={zipInputRef}
                type="file"
                accept=".zip,application/zip"
                data-testid="restore-zip-input"
                onChange={(e) => void handleSelectBackupFile(e)}
                className="hidden"
              />

              <div className="flex flex-wrap items-center justify-between gap-2">
                <p style={{ color: 'var(--kt-text-muted)' }}>
                  Selecione um arquivo <span className="font-mono">.zip</span>{' '}
                  gerado pelo Ktava. Os livros são identificados pelo hash de conteúdo antes de qualquer gravação.
                </p>
                <button
                  type="button"
                  disabled={isWorking}
                  data-testid="pick-restore-zip-btn"
                  onClick={() => zipInputRef.current?.click()}
                  className="flex items-center gap-1.5 rounded-lg border px-3 py-2 font-medium"
                  style={{
                    borderColor: 'var(--kt-accent)',
                    backgroundColor: 'var(--kt-surface-elevated)',
                  }}
                >
                  <Upload size={14} />
                  <span>Escolher arquivo .zip</span>
                </button>
              </div>

              {inspection && parsedArchive && (
                <div
                  data-testid="restore-inspection-report"
                  className="space-y-4 rounded-xl border p-4"
                  style={{
                    borderColor: 'var(--kt-border)',
                    backgroundColor: 'var(--kt-surface-elevated)',
                  }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2.5" style={{ borderColor: 'var(--kt-border)' }}>
                    <div>
                      <div className="text-sm font-semibold">
                        Prévia da restauração
                      </div>
                      <div
                        className="font-mono-tabular text-[11px]"
                        style={{ color: 'var(--kt-text-muted)' }}
                      >
                        Criado em{' '}
                        {new Date(
                          inspection.manifest.createdAt,
                        ).toLocaleString('pt-BR')}
                      </div>
                    </div>
                    <div className="font-mono-tabular text-[11px]">
                      {inspection.pdfsIncludedCount} PDF(s) no arquivo
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <div className="rounded-lg border p-2.5" style={{ borderColor: 'var(--kt-border)', backgroundColor: 'var(--kt-surface)' }}>
                      <div style={{ color: 'var(--kt-text-muted)' }}>Novos livros</div>
                      <div className="mt-0.5 font-mono-tabular text-sm font-semibold">
                        {inspection.booksNew.length}
                      </div>
                    </div>
                    <div className="rounded-lg border p-2.5" style={{ borderColor: 'var(--kt-border)', backgroundColor: 'var(--kt-surface)' }}>
                      <div style={{ color: 'var(--kt-text-muted)' }}>Em conflito</div>
                      <div className="mt-0.5 font-mono-tabular text-sm font-semibold">
                        {inspection.booksConflict.length}
                      </div>
                    </div>
                    <div className="rounded-lg border p-2.5" style={{ borderColor: 'var(--kt-border)', backgroundColor: 'var(--kt-surface)' }}>
                      <div style={{ color: 'var(--kt-text-muted)' }}>Págs. anotadas</div>
                      <div className="mt-0.5 font-mono-tabular text-sm font-semibold">
                        +{inspection.newAnnotationPagesCount} /{' '}
                        {inspection.conflictAnnotationPagesCount} conf.
                      </div>
                    </div>
                    <div className="rounded-lg border p-2.5" style={{ borderColor: 'var(--kt-border)', backgroundColor: 'var(--kt-surface)' }}>
                      <div style={{ color: 'var(--kt-text-muted)' }}>Ligações</div>
                      <div className="mt-0.5 font-mono-tabular text-sm font-semibold">
                        +{inspection.newLinksCount} /{' '}
                        {inspection.conflictLinksCount} conf.
                      </div>
                    </div>
                  </div>

                  {inspection.hasAnyConflict ? (
                    <div className="space-y-3">
                      <div className="flex items-start gap-2 rounded-lg border px-3 py-2" style={{ borderColor: 'var(--kt-accent)', backgroundColor: 'var(--kt-surface)' }}>
                        <AlertTriangle
                          size={15}
                          className="mt-0.5 shrink-0"
                          style={{ color: '#f59e0b' }}
                        />
                        <div>
                          <div className="font-semibold">
                            Conflitos detectados por hash de livro ou identificador
                          </div>
                          <p style={{ color: 'var(--kt-text-muted)' }}>
                            Escolha como tratar itens que já existem neste dispositivo antes de confirmar.
                          </p>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <button
                          type="button"
                          data-testid="restore-strategy-keep"
                          onClick={() => {
                            setStrategy('keep-existing');
                            setPerBookStrategy({});
                          }}
                          aria-pressed={strategy === 'keep-existing'}
                          className="rounded-lg border p-2.5 text-left"
                          style={{
                            borderColor:
                              strategy === 'keep-existing'
                                ? 'var(--kt-accent)'
                                : 'var(--kt-border)',
                            backgroundColor: 'var(--kt-surface)',
                          }}
                        >
                          <div className="font-semibold">
                            Manter existentes + adicionar novos
                          </div>
                          <div style={{ color: 'var(--kt-text-muted)' }}>
                            Preserva livros, anotações e ligações locais atuais e importa apenas o que falta.
                          </div>
                        </button>

                        <button
                          type="button"
                          data-testid="restore-strategy-replace"
                          onClick={() => {
                            setStrategy('replace-existing');
                            setPerBookStrategy({});
                          }}
                          aria-pressed={strategy === 'replace-existing'}
                          className="rounded-lg border p-2.5 text-left"
                          style={{
                            borderColor:
                              strategy === 'replace-existing'
                                ? 'var(--kt-accent)'
                                : 'var(--kt-border)',
                            backgroundColor: 'var(--kt-surface)',
                          }}
                        >
                          <div className="font-semibold">
                            Substituir conflitos pelo backup
                          </div>
                          <div style={{ color: 'var(--kt-text-muted)' }}>
                            Atualiza metadados, anotações e ligações em conflito usando a versão do backup.
                          </div>
                        </button>
                      </div>

                      {inspection.booksConflict.length > 0 && (
                        <div className="max-h-44 space-y-1.5 overflow-y-auto pr-1">
                          {inspection.booksConflict.map((c) => {
                            const eff = perBookStrategy[c.contentHash] ?? strategy;
                            return (
                              <div
                                key={c.contentHash}
                                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-2.5 py-2"
                                style={{
                                  borderColor: 'var(--kt-border)',
                                  backgroundColor: 'var(--kt-surface)',
                                }}
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="truncate font-semibold">
                                    {c.existingBook.title}
                                  </div>
                                  <div
                                    className="font-mono-tabular text-[11px]"
                                    style={{ color: 'var(--kt-text-muted)' }}
                                  >
                                    Hash {c.contentHash.slice(0, 8)} · Local:{' '}
                                    {c.existingAnnotatedPages}p anot. · Backup:{' '}
                                    {c.backupAnnotatedPages}p anot.
                                  </div>
                                </div>
                                <select
                                  aria-label={`Ação para ${c.existingBook.title}`}
                                  value={eff}
                                  onChange={(e) =>
                                    setPerBookStrategy((prev) => ({
                                      ...prev,
                                      [c.contentHash]: e.target
                                        .value as RestoreConflictStrategy,
                                    }))
                                  }
                                  className="rounded border px-2 py-1 text-[11px]"
                                  style={{
                                    borderColor: 'var(--kt-border)',
                                    backgroundColor:
                                      'var(--kt-surface-elevated)',
                                  }}
                                >
                                  <option value="keep-existing">
                                    Manter local
                                  </option>
                                  <option value="replace-existing">
                                    Substituir
                                  </option>
                                </select>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 text-xs">
                      <Check size={14} style={{ color: 'var(--kt-accent)' }} />
                      <span>
                        Nenhum conflito encontrado. Todos os itens do backup podem ser adicionados com segurança.
                      </span>
                    </div>
                  )}

                  {inspection.hasSettingsInBackup && (
                    <label className="flex cursor-pointer items-center gap-2 pt-1">
                      <input
                        type="checkbox"
                        checked={restoreSettings}
                        onChange={(e) => setRestoreSettings(e.target.checked)}
                        className="h-3.5 w-3.5 accent-[var(--kt-accent)]"
                      />
                      <span>
                        Restaurar também preferências de tema, caneta e seções iniciais
                      </span>
                    </label>
                  )}
                </div>
              )}
            </div>
          )}

          {isWorking && progressLabel && (
            <div
              className="flex items-center gap-2 rounded-lg border px-3 py-2"
              style={{
                borderColor: 'var(--kt-accent)',
                backgroundColor: 'var(--kt-surface-elevated)',
              }}
            >
              <Loader2 size={14} className="animate-spin" />
              <span>{progressLabel}</span>
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              className="rounded-lg border px-3 py-2 text-red-400"
              style={{
                borderColor: 'var(--kt-border)',
                backgroundColor: 'var(--kt-surface-elevated)',
              }}
            >
              {errorMsg}
            </div>
          )}

          {successMsg && (
            <div
              role="status"
              data-testid="backup-restore-success"
              className="flex items-center gap-2 rounded-lg border px-3 py-2.5"
              style={{
                borderColor: 'var(--kt-accent)',
                backgroundColor: 'var(--kt-surface-elevated)',
              }}
            >
              <Check size={14} style={{ color: 'var(--kt-accent)' }} />
              <span>{successMsg}</span>
            </div>
          )}
        </div>

        <div
          className="flex items-center justify-end gap-2 border-t px-5 py-3.5"
          style={{ borderColor: 'var(--kt-border)' }}
        >
          <button
            type="button"
            disabled={isWorking}
            onClick={onClose}
            className="kt-btn rounded-lg border px-4 py-2 text-xs font-medium disabled:opacity-45"
            style={{ borderColor: 'var(--kt-border)' }}
          >
            Fechar
          </button>

          {tab === 'backup' ? (
            <button
              type="button"
              disabled={isWorking}
              data-testid="export-backup-btn"
              onClick={() => void handleExportBackup()}
              className="kt-btn-primary flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold disabled:opacity-45"
              style={{
                backgroundColor: 'var(--kt-accent)',
                color: 'var(--kt-accent-contrast)',
              }}
            >
              <Download size={14} />
              <span>Exportar backup (.zip)</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={isWorking || !inspection}
              data-testid="apply-restore-btn"
              onClick={() => void handleApplyRestore()}
              className="kt-btn-primary flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold disabled:opacity-45"
              style={{
                backgroundColor: 'var(--kt-accent)',
                color: 'var(--kt-accent-contrast)',
              }}
            >
              <Check size={14} />
              <span>Aplicar restauração</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
