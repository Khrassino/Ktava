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
  classifyBackupCompletion,
  computeBackupExportPreview,
  inspectBackupAgainstExisting,
  parseBackupZipArchive,
  type BackupArchivePayload,
  type BackupInspectionReport,
  type BackupSkippedAssetEntry,
  type BackupSkippedPdfEntry,
  type RestoreConflictStrategy,
} from '../core/backup';
import { formatBytesPtBr } from '../core/storageStats';
import {
  applyBackupRestorePlan,
  getExistingPdfHashes,
  inspectLocalBackupReadiness,
  loadAllAssets,
  loadAllBooks,
  loadAllLinks,
  loadAllPageAnnotations,
  loadCollections,
  loadSettings,
  readPdfForBackupWithStatus,
  type LocalBackupReadiness,
} from '../storage/db';
import type {
  AppSettings,
  BookRecord,
  CollectionRecord,
} from '../types/ktava';

export interface BackupCompletedInfo {
  timestamp: number;
  isComplete: boolean;
  shouldUpdateLastBackupAt: boolean;
  shouldUpdateLastPartialBackupAt: boolean;
  shouldClearReminderDismissal: boolean;
  saveMethod: 'picker' | 'download';
}

interface SavePickerWindow extends Window {
  showSaveFilePicker?: (options?: {
    suggestedName?: string;
    types?: Array<{
      description?: string;
      accept: Record<string, string[]>;
    }>;
  }) => Promise<{
    createWritable: () => Promise<{
      write: (data: Blob | Uint8Array) => Promise<void>;
      close: () => Promise<void>;
      abort?: () => Promise<void>;
    }>;
  }>;
}

async function saveZipToDisk(
  blob: Blob,
  fileName: string,
): Promise<{ saved: boolean; method: 'picker' | 'download' }> {
  const pickerWin = window as SavePickerWindow;
  if (typeof pickerWin.showSaveFilePicker === 'function') {
    try {
      const handle = await pickerWin.showSaveFilePicker({
        suggestedName: fileName,
        types: [
          {
            description: 'Backup do Ktava (.zip)',
            accept: { 'application/zip': ['.zip'] },
          },
        ],
      });
      const writable = await handle.createWritable();
      try {
        await writable.write(blob);
        await writable.close();
      } catch (err) {
        try {
          await writable.abort?.();
        } catch {
          // Ignora falha ao abortar stream
        }
        throw err;
      }
      return { saved: true, method: 'picker' };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return { saved: false, method: 'picker' };
      }
      // Se o seletor falhar por restrição de iframe/ambiente, cai no download padrão
    }
  }

  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  return { saved: true, method: 'download' };
}

interface BackupRestoreModalProps {
  isOpen: boolean;
  initialTab?: 'backup' | 'restore';
  books: BookRecord[];
  collections: CollectionRecord[];
  settings: AppSettings;
  onBeforeAction?: () => Promise<void>;
  onClose: () => void;
  onBackupCompleted: (info: BackupCompletedInfo) => void | Promise<void>;
  onRestoreApplied: () => Promise<void>;
}

export const BackupRestoreModal: React.FC<BackupRestoreModalProps> = ({
  isOpen,
  initialTab = 'backup',
  books,
  collections,
  settings,
  onBeforeAction,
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
  const [skippedPdfs, setSkippedPdfs] = useState<BackupSkippedPdfEntry[]>([]);
  const [skippedAssets, setSkippedAssets] = useState<BackupSkippedAssetEntry[]>(
    [],
  );
  const [usedFallbackCount, setUsedFallbackCount] = useState(0);
  const [isExporting, setIsExporting] = useState(false);
  const [readiness, setReadiness] = useState<LocalBackupReadiness | null>(null);
  const [isLoadingReadiness, setIsLoadingReadiness] = useState(false);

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
  const [replaceCollections, setReplaceCollections] = useState(false);
  const [replaceAssets, setReplaceAssets] = useState(false);
  const [restoreSettings, setRestoreSettings] = useState(true);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [lastExportWasPartial, setLastExportWasPartial] = useState(false);

  const zipInputRef = useRef<HTMLInputElement | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (isOpen) {
      setTab(initialTab);
      setErrorMsg(null);
      setSuccessMsg(null);
      setInfoMsg(null);
      setLastExportWasPartial(false);
      setSkippedPdfs([]);
      setSkippedAssets([]);
      setUsedFallbackCount(0);
      setIsExporting(false);
      setProgressLabel(null);
      setParsedArchive(null);
      setInspection(null);
      setPerBookStrategy({});
      setStrategy('keep-existing');
      setReplaceCollections(false);
      setReplaceAssets(false);
    } else {
      exportAbortRef.current?.abort();
      exportAbortRef.current = null;
    }
  }, [isOpen, initialTab]);

  useEffect(() => {
    if (!isOpen || tab !== 'backup') return;
    let cancelled = false;
    setIsLoadingReadiness(true);
    void inspectLocalBackupReadiness()
      .then((result) => {
        if (!cancelled) {
          setReadiness(result);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setReadiness(null);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoadingReadiness(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, tab]);

  useEffect(() => {
    return () => {
      exportAbortRef.current?.abort();
      exportAbortRef.current = null;
    };
  }, []);

  if (!isOpen) return null;

  const handleExportBackup = async () => {
    const abortController = new AbortController();
    exportAbortRef.current = abortController;
    setIsWorking(true);
    setIsExporting(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    setInfoMsg(null);
    setLastExportWasPartial(false);
    setSkippedPdfs([]);
    setSkippedAssets([]);
    setUsedFallbackCount(0);
    try {
      await onBeforeAction?.();
      // P1: lê todos os registros frescos do IndexedDB para evitar snapshot misto com props
      const [
        freshBooks,
        freshCollections,
        freshSettings,
        annotations,
        links,
        assets,
      ] = await Promise.all([
        loadAllBooks(),
        loadCollections(),
        loadSettings(),
        loadAllPageAnnotations(),
        loadAllLinks(),
        loadAllAssets(),
      ]);

      const dateTag = new Date().toISOString().slice(0, 10);
      const fileName = `ktava-backup-${dateTag}.zip`;

      // Quando showSaveFilePicker está disponível, abre o destino antes e grava em streaming
      // para evitar acumular o backup inteiro em RAM.
      const pickerWin = window as SavePickerWindow;
      let streamWritable: {
        write: (data: Blob | Uint8Array) => Promise<void>;
        close: () => Promise<void>;
        abort?: () => Promise<void>;
      } | null = null;
      let usedPicker = false;

      if (typeof pickerWin.showSaveFilePicker === 'function') {
        try {
          const handle = await pickerWin.showSaveFilePicker({
            suggestedName: fileName,
            types: [
              {
                description: 'Backup do Ktava (.zip)',
                accept: { 'application/zip': ['.zip'] },
              },
            ],
          });
          streamWritable = await handle.createWritable();
          usedPicker = true;
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') {
            setInfoMsg(
              'Exportação cancelada. O arquivo não foi salvo e o registro do último backup não foi alterado.',
            );
            return;
          }
          // Se o seletor falhar por restrição de iframe/ambiente, cai no fallback Blob/download
          streamWritable = null;
          usedPicker = false;
        }
      }

      let buildResult: Awaited<ReturnType<typeof buildBackupZipBlob>>;
      try {
        buildResult = await buildBackupZipBlob({
          settings: freshSettings,
          collections: freshCollections,
          books: freshBooks,
          pageAnnotations: annotations,
          links,
          assets,
          includePdfs,
          signal: abortController.signal,
          ...(streamWritable
            ? {
                onChunk: async (chunk: Uint8Array) => {
                  await streamWritable!.write(chunk);
                },
              }
            : {}),
          readPdfWithStatus: readPdfForBackupWithStatus,
          onProgress: (label, cur, tot) => {
            setProgressLabel(`${label} (${cur}/${tot})`);
          },
        });
      } catch (err) {
        if (streamWritable) {
          try {
            await streamWritable.abort?.();
          } catch {
            // Ignora falha ao abortar stream
          }
        }
        throw err;
      }

      const {
        blob,
        manifest,
        skippedPdfs: omittedPdfs,
        skippedAssets: omittedAssets,
        usedFallbackCount: fallbackCount,
      } = buildResult;

      if (abortController.signal.aborted) {
        if (streamWritable) {
          try {
            await streamWritable.abort?.();
          } catch {
            // Ignora
          }
        }
        setInfoMsg(
          'Exportação cancelada. Nenhum arquivo foi salvo e o registro do último backup não foi alterado.',
        );
        return;
      }

      let saveResult: { saved: boolean; method: 'picker' | 'download' };
      if (streamWritable && usedPicker) {
        await streamWritable.close();
        saveResult = { saved: true, method: 'picker' };
      } else {
        saveResult = await saveZipToDisk(blob, fileName);
      }

      if (!saveResult.saved) {
        setInfoMsg(
          'Exportação cancelada. O arquivo não foi salvo e o registro do último backup não foi alterado.',
        );
        return;
      }

      const completion = classifyBackupCompletion({
        includePdfs,
        skippedPdfsCount: omittedPdfs.length,
        skippedAssetsCount: omittedAssets.length,
        saveConfirmed: saveResult.saved,
      });

      await onBackupCompleted({
        timestamp: Date.now(),
        isComplete: completion.isComplete,
        shouldUpdateLastBackupAt: completion.shouldUpdateLastBackupAt,
        shouldUpdateLastPartialBackupAt:
          completion.shouldUpdateLastPartialBackupAt,
        shouldClearReminderDismissal: completion.shouldClearReminderDismissal,
        saveMethod: saveResult.method,
      });
      setSkippedPdfs(omittedPdfs);
      setSkippedAssets(omittedAssets);
      setUsedFallbackCount(fallbackCount);
      setLastExportWasPartial(!completion.isComplete);

      const fallbackSuffix =
        fallbackCount > 0
          ? ` ${fallbackCount} PDF(s) recuperado(s) de cópia interna válida.`
          : '';
      const assetSkipSuffix =
        omittedAssets.length > 0
          ? ` ${omittedAssets.length} imagem(ns)/recorte(s) omitido(s).`
          : '';
      const methodSuffix =
        saveResult.method === 'download'
          ? ' Download iniciado — confirme que o arquivo foi salvo no seu computador.'
          : '';

      if (omittedPdfs.length > 0 || omittedAssets.length > 0) {
        setSuccessMsg(
          `Backup parcial salvo com ressalvas (${manifest.counts.books} livros, ${manifest.counts.collections} organizadores, ${manifest.counts.pageAnnotations} págs. anotadas, ${manifest.counts.links} ligações, ${manifest.counts.pdfs} PDFs incluídos${omittedPdfs.length > 0 ? `, ${omittedPdfs.length} PDF(s) omitido(s)` : ''}).${assetSkipSuffix}${fallbackSuffix}${methodSuffix}`,
        );
      } else if (!includePdfs) {
        setSuccessMsg(
          `Backup de metadados salvo sem PDFs (${manifest.counts.books} livros, ${manifest.counts.collections} organizadores, ${manifest.counts.pageAnnotations} págs. anotadas, ${manifest.counts.links} ligações). O lembrete de backup completo permanece ativo.${methodSuffix}`,
        );
      } else {
        setSuccessMsg(
          `Backup completo salvo (${manifest.counts.books} livros, ${manifest.counts.collections} organizadores, ${manifest.counts.pageAnnotations} págs. anotadas, ${manifest.counts.links} ligações, ${manifest.counts.assets} imagens, ${manifest.counts.pdfs} PDFs).${fallbackSuffix}${methodSuffix}`,
        );
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setInfoMsg(
          'Exportação cancelada. Nenhum arquivo foi salvo e o registro do último backup não foi alterado.',
        );
      } else {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Falha ao gerar arquivo de backup.',
        );
      }
    } finally {
      exportAbortRef.current = null;
      setProgressLabel(null);
      setIsExporting(false);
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
    setInfoMsg(null);
    setParsedArchive(null);
    setInspection(null);
    setProgressLabel('Lendo arquivo de backup...');

    try {
      const bytes = await file.arrayBuffer();
      const archive = await parseBackupZipArchive(bytes);
      const [
        existingBooks,
        existingCols,
        existingAnns,
        existingLinks,
        existingAssets,
        existingPdfHashes,
      ] = await Promise.all([
        loadAllBooks(),
        loadCollections(),
        loadAllPageAnnotations(),
        loadAllLinks(),
        loadAllAssets(),
        getExistingPdfHashes(),
      ]);

      const report = inspectBackupAgainstExisting({
        backup: archive,
        existingBooks,
        existingCollections: existingCols,
        existingAnnotations: existingAnns,
        existingLinks,
        existingAssetIds: new Set(existingAssets.map((a) => a.id)),
        existingPdfHashes,
      });

      setParsedArchive(archive);
      setInspection(report);
      setStrategy('keep-existing');
      setPerBookStrategy({});
      setReplaceCollections(false);
      setReplaceAssets(false);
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
    setInfoMsg(null);
    setProgressLabel('Aplicando restauração...');

    try {
      await onBeforeAction?.();
      const [
        existingBooks,
        existingCols,
        existingSettings,
        existingAnns,
        existingLinks,
        existingAssets,
        existingPdfHashes,
      ] = await Promise.all([
        loadAllBooks(),
        loadCollections(),
        loadSettings(),
        loadAllPageAnnotations(),
        loadAllLinks(),
        loadAllAssets(),
        getExistingPdfHashes(),
      ]);

      const plan = buildRestoreExecutionPlan({
        backup: parsedArchive,
        existingBooks,
        existingCollections: existingCols,
        existingAnnotations: existingAnns,
        existingLinks,
        existingAssetIds: new Set(existingAssets.map((a) => a.id)),
        existingPdfHashes,
        existingSettings,
        strategy,
        perBookStrategy,
        replaceCollections,
        replaceAssets,
        restoreSettings,
      });

      await applyBackupRestorePlan(plan);
      await onRestoreApplied();

      const blockedSuffix =
        inspection.validation.invalidPdfs.length > 0
          ? ` ${inspection.validation.invalidPdfs.length} PDF(s) corrompido(s)/incompatível(is) foi(ram) bloqueado(s) para proteger seus dados locais.`
          : '';
      const keptLinksSuffix =
        plan.summary.skippedConflictLinks > 0
          ? ` ${plan.summary.skippedConflictLinks} ligação(ões) entre livros com escolhas diferentes foram preservadas localmente.`
          : '';
      const addedCollectionsCount = Math.max(
        0,
        plan.collectionsToWrite.length - plan.summary.updatedCollections,
      );
      const totalCollectionsApplied =
        addedCollectionsCount + plan.summary.updatedCollections;
      const totalAssetsApplied =
        plan.summary.addedAssets + plan.summary.updatedAssets;

      setSuccessMsg(
        `Restauração concluída: ${plan.summary.addedBooks} livros novos, ${plan.summary.updatedBooks} atualizados, ${totalCollectionsApplied} organizadores, ${plan.summary.addedAnnotations + plan.summary.updatedAnnotations} páginas anotadas, ${plan.summary.addedLinks + plan.summary.updatedLinks} ligações, ${totalAssetsApplied} imagens/recortes, ${plan.summary.restoredPdfs} PDFs gravados.${blockedSuffix}${keptLinksSuffix}`,
      );
      setParsedArchive(null);
      setInspection(null);
      void inspectLocalBackupReadiness()
        .then(setReadiness)
        .catch(() => {});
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
              setSuccessMsg(null);
              setInfoMsg(null);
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
              setSuccessMsg(null);
              setInfoMsg(null);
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
              {(() => {
                const exportPreview = readiness
                  ? computeBackupExportPreview({
                      ...readiness,
                      includePdfs,
                    })
                  : null;
                return (
                  <>
                    <div
                      data-testid="backup-readiness-preview"
                      className="space-y-3 rounded-lg border p-3.5"
                      style={{
                        borderColor: 'var(--kt-border)',
                        backgroundColor: 'var(--kt-surface-elevated)',
                      }}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="font-semibold">
                          Itens incluídos no arquivo .zip
                        </div>
                        {exportPreview && (
                          <div
                            className="font-mono-tabular text-[11px]"
                            style={{ color: 'var(--kt-text-muted)' }}
                          >
                            Tamanho estimado:{' '}
                            <span
                              className="font-semibold"
                              style={{ color: 'var(--kt-text)' }}
                            >
                              {formatBytesPtBr(exportPreview.estimatedZipBytes)}
                            </span>
                          </div>
                        )}
                      </div>

                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                        <div
                          className="rounded-lg border px-2.5 py-2"
                          style={{
                            borderColor: 'var(--kt-border)',
                            backgroundColor: 'var(--kt-surface)',
                          }}
                        >
                          <div
                            className="text-[11px]"
                            style={{ color: 'var(--kt-text-muted)' }}
                          >
                            Livros
                          </div>
                          <div className="mt-0.5 font-mono-tabular text-sm font-semibold">
                            {readiness ? readiness.booksCount : books.length}
                          </div>
                        </div>
                        <div
                          className="rounded-lg border px-2.5 py-2"
                          style={{
                            borderColor: 'var(--kt-border)',
                            backgroundColor: 'var(--kt-surface)',
                          }}
                        >
                          <div
                            className="text-[11px]"
                            style={{ color: 'var(--kt-text-muted)' }}
                          >
                            Organizadores
                          </div>
                          <div className="mt-0.5 font-mono-tabular text-sm font-semibold">
                            {readiness
                              ? readiness.collectionsCount
                              : collections.length}
                          </div>
                        </div>
                        <div
                          className="rounded-lg border px-2.5 py-2"
                          style={{
                            borderColor: 'var(--kt-border)',
                            backgroundColor: 'var(--kt-surface)',
                          }}
                        >
                          <div
                            className="text-[11px]"
                            style={{ color: 'var(--kt-text-muted)' }}
                          >
                            Págs. anotadas
                          </div>
                          <div className="mt-0.5 font-mono-tabular text-sm font-semibold">
                            {readiness ? readiness.annotatedPagesCount : '—'}
                          </div>
                        </div>
                        <div
                          className="rounded-lg border px-2.5 py-2"
                          style={{
                            borderColor: 'var(--kt-border)',
                            backgroundColor: 'var(--kt-surface)',
                          }}
                        >
                          <div
                            className="text-[11px]"
                            style={{ color: 'var(--kt-text-muted)' }}
                          >
                            Ligações
                          </div>
                          <div className="mt-0.5 font-mono-tabular text-sm font-semibold">
                            {readiness ? readiness.linksCount : '—'}
                          </div>
                        </div>
                        <div
                          className="rounded-lg border px-2.5 py-2"
                          style={{
                            borderColor: 'var(--kt-border)',
                            backgroundColor: 'var(--kt-surface)',
                          }}
                        >
                          <div
                            className="text-[11px]"
                            style={{ color: 'var(--kt-text-muted)' }}
                          >
                            Imagens
                          </div>
                          <div className="mt-0.5 font-mono-tabular text-sm font-semibold">
                            {readiness ? readiness.assetsCount : '—'}
                          </div>
                        </div>
                      </div>

                      {readiness && (
                        <div
                          className="flex flex-wrap gap-x-4 gap-y-1 font-mono-tabular text-[11px]"
                          style={{ color: 'var(--kt-text-muted)' }}
                        >
                          <span>
                            PDFs prontos localmente:{' '}
                            <span style={{ color: 'var(--kt-text)' }}>
                              {readiness.pdfsReadyCount}
                            </span>
                            {readiness.pdfBytesTotal > 0
                              ? ` (${formatBytesPtBr(readiness.pdfBytesTotal)})`
                              : ''}
                          </span>
                          {readiness.pdfsNeedingPermissionCount > 0 && (
                            <span style={{ color: '#f59e0b' }}>
                              Precisam de permissão:{' '}
                              {readiness.pdfsNeedingPermissionCount}
                            </span>
                          )}
                          {readiness.pdfsMissingCount > 0 && (
                            <span style={{ color: '#f59e0b' }}>
                              Não localizados: {readiness.pdfsMissingCount}
                            </span>
                          )}
                        </div>
                      )}

                      {isLoadingReadiness && !readiness && (
                        <div
                          className="text-[11px]"
                          style={{ color: 'var(--kt-text-muted)' }}
                        >
                          Verificando armazenamento local...
                        </div>
                      )}

                      <p
                        className="text-[11px] leading-relaxed"
                        style={{ color: 'var(--kt-text-muted)' }}
                      >
                        Inclui também marcadores manuais do sumário, regras de numeração impressa e preferências de interface.{' '}
                        <span style={{ color: 'var(--kt-text)' }}>
                          Não inclui:
                        </span>{' '}
                        sessão aberta (abas e tela dividida), permissões de arquivos externos (<span className="font-mono">fs-handle</span>), posição da barra flutuante e índice de busca regenerável.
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
                          Recomendado para migrar para outro computador ou restaurar offline.
                          {readiness && readiness.pdfBytesTotal > 0
                            ? ` Adiciona cerca de ${formatBytesPtBr(readiness.pdfBytesTotal)} ao .zip.`
                            : ' Aumenta o tamanho do .zip conforme os PDFs armazenados.'}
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

                    {exportPreview?.isLargeBackup && (
                      <div
                        role="status"
                        data-testid="backup-large-warning"
                        className="flex items-start gap-2 rounded-lg border px-3.5 py-2.5"
                        style={{
                          borderColor: 'rgba(245, 158, 11, 0.55)',
                          backgroundColor: 'var(--kt-surface-elevated)',
                        }}
                      >
                        <AlertTriangle
                          size={14}
                          className="mt-0.5 shrink-0"
                          style={{ color: '#f59e0b' }}
                        />
                        <div style={{ color: 'var(--kt-text-muted)' }}>
                          <span
                            className="font-semibold"
                            style={{ color: '#f59e0b' }}
                          >
                            Backup grande ({formatBytesPtBr(exportPreview.estimatedZipBytes)}):
                          </span>{' '}
                          a geração do arquivo .zip ocorre em memória no navegador e pode levar mais tempo. Mantenha esta aba aberta até concluir.
                        </div>
                      </div>
                    )}

                    {(settings.lastBackupAt || settings.lastPartialBackupAt) && (
                      <div
                        className="space-y-0.5 font-mono-tabular text-[11px]"
                        style={{ color: 'var(--kt-text-muted)' }}
                      >
                        {settings.lastBackupAt && (
                          <p>
                            Último backup completo em:{' '}
                            {new Date(settings.lastBackupAt).toLocaleString(
                              'pt-BR',
                            )}
                          </p>
                        )}
                        {settings.lastPartialBackupAt && (
                          <p>
                            Último backup parcial/sem PDFs em:{' '}
                            {new Date(
                              settings.lastPartialBackupAt,
                            ).toLocaleString('pt-BR')}
                          </p>
                        )}
                      </div>
                    )}
                  </>
                );
              })()}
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
                      {inspection.booksNew.length > 0 && (
                        <div
                          className="mt-0.5 font-mono-tabular text-[10px]"
                          style={{ color: 'var(--kt-text-muted)' }}
                        >
                          {inspection.newBooksWithPdfCount} com PDF
                          {inspection.newBooksWithoutPdfCount > 0
                            ? ` · ${inspection.newBooksWithoutPdfCount} sem PDF`
                            : ''}
                        </div>
                      )}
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

                  {inspection.missingLocalPdfsRecoverableCount > 0 && (
                    <div
                      data-testid="restore-recoverable-pdfs-notice"
                      className="rounded-lg border px-3 py-2 text-[11px]"
                      style={{
                        borderColor: 'var(--kt-border)',
                        backgroundColor: 'var(--kt-surface)',
                        color: 'var(--kt-text-muted)',
                      }}
                    >
                      <span
                        className="font-semibold"
                        style={{ color: 'var(--kt-text)' }}
                      >
                        {inspection.missingLocalPdfsRecoverableCount === 1
                          ? '1 PDF ausente localmente será recuperado:'
                          : `${inspection.missingLocalPdfsRecoverableCount} PDFs ausentes localmente serão recuperados:`}
                      </span>{' '}
                      mesmo mantendo os itens existentes, o Ktava restaurará cópias válidas que estiverem faltando neste dispositivo.
                    </div>
                  )}

                  {inspection.validation.hasIssues && (
                    <div
                      role="alert"
                      data-testid="restore-validation-warnings"
                      className="space-y-2.5 rounded-lg border px-3.5 py-3"
                      style={{
                        borderColor:
                          inspection.validation.invalidPdfs.length > 0
                            ? 'rgba(239, 68, 68, 0.55)'
                            : 'rgba(245, 158, 11, 0.55)',
                        backgroundColor: 'var(--kt-surface)',
                      }}
                    >
                      <div className="flex items-start gap-2">
                        <AlertTriangle
                          size={15}
                          className="mt-0.5 shrink-0"
                          style={{
                            color:
                              inspection.validation.invalidPdfs.length > 0
                                ? '#ef4444'
                                : '#f59e0b',
                          }}
                        />
                        <div className="space-y-0.5">
                          <div
                            className="font-semibold"
                            style={{
                              color:
                                inspection.validation.invalidPdfs.length > 0
                                  ? '#ef4444'
                                  : '#f59e0b',
                            }}
                          >
                            Alertas de integridade detectados neste arquivo .zip
                          </div>
                          <p style={{ color: 'var(--kt-text-muted)' }}>
                            {inspection.validation.invalidPdfs.length > 0
                              ? 'Arquivos PDF inválidos ou alterados foram bloqueados e não sobrescreverão cópias locais válidas.'
                              : 'Revise os avisos abaixo antes de confirmar a restauração.'}
                          </p>
                        </div>
                      </div>

                      {inspection.validation.invalidPdfs.length > 0 && (
                        <div className="space-y-1 pl-6">
                          <div className="font-semibold text-red-400">
                            {inspection.validation.invalidPdfs.length === 1
                              ? '1 PDF corrompido ou com hash incompatível (bloqueado):'
                              : `${inspection.validation.invalidPdfs.length} PDFs corrompidos ou com hash incompatível (bloqueados):`}
                          </div>
                          <ul className="max-h-28 space-y-1 overflow-y-auto">
                            {inspection.validation.invalidPdfs.map((item) => (
                              <li key={`inv-${item.contentHash}`} className="leading-snug">
                                <span className="font-semibold">{item.title}</span>{' '}
                                <span style={{ color: 'var(--kt-text-muted)' }}>
                                  ({item.fileName}) — {item.message}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {inspection.validation.missingPdfs.length > 0 && (
                        <div className="space-y-1 pl-6">
                          <div className="font-semibold" style={{ color: '#f59e0b' }}>
                            {inspection.validation.missingPdfs.length === 1
                              ? '1 PDF esperado não foi encontrado neste .zip:'
                              : `${inspection.validation.missingPdfs.length} PDFs esperados não foram encontrados neste .zip:`}
                          </div>
                          <ul className="max-h-24 space-y-1 overflow-y-auto">
                            {inspection.validation.missingPdfs.map((item) => (
                              <li key={`miss-${item.contentHash}`} className="leading-snug">
                                <span className="font-semibold">{item.title}</span>{' '}
                                <span style={{ color: 'var(--kt-text-muted)' }}>
                                  ({item.fileName})
                                </span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {inspection.validation.skippedInManifest.length > 0 && (
                        <div className="space-y-1 pl-6">
                          <div className="font-semibold" style={{ color: '#f59e0b' }}>
                            {inspection.validation.skippedInManifest.length === 1
                              ? '1 PDF já havia sido omitido quando este backup foi gerado:'
                              : `${inspection.validation.skippedInManifest.length} PDFs já haviam sido omitidos quando este backup foi gerado:`}
                          </div>
                          <ul className="max-h-24 space-y-1 overflow-y-auto">
                            {inspection.validation.skippedInManifest.map((item) => (
                              <li key={`skip-${item.contentHash}`} className="leading-snug">
                                <span className="font-semibold">{item.title}</span>{' '}
                                <span style={{ color: 'var(--kt-text-muted)' }}>
                                  ({item.fileName}) — {item.message}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {inspection.validation.missingAssets.length > 0 && (
                        <div className="pl-6" style={{ color: 'var(--kt-text-muted)' }}>
                          <span className="font-semibold" style={{ color: '#f59e0b' }}>
                            {inspection.validation.missingAssets.length === 1
                              ? '1 imagem/recorte referenciado está ausente no .zip.'
                              : `${inspection.validation.missingAssets.length} imagens/recortes referenciados estão ausentes no .zip.`}
                          </span>
                        </div>
                      )}

                      {inspection.validation.corruptAssets.length > 0 && (
                        <div className="space-y-1 pl-6">
                          <div className="font-semibold text-red-400">
                            {inspection.validation.corruptAssets.length === 1
                              ? '1 imagem/recorte com checksum inválido (bloqueado):'
                              : `${inspection.validation.corruptAssets.length} imagens/recortes com checksum inválido (bloqueados):`}
                          </div>
                          <ul className="max-h-24 space-y-1 overflow-y-auto">
                            {inspection.validation.corruptAssets.map((item) => (
                              <li key={`cass-${item.id}`} className="leading-snug">
                                <span className="font-mono">{item.id}</span>{' '}
                                <span style={{ color: 'var(--kt-text-muted)' }}>
                                  ({item.entryPath})
                                </span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {inspection.validation.skippedAssetsInManifest.length > 0 && (
                        <div className="space-y-1 pl-6">
                          <div className="font-semibold" style={{ color: '#f59e0b' }}>
                            {inspection.validation.skippedAssetsInManifest.length === 1
                              ? '1 imagem/recorte já havia sido omitido quando este backup foi gerado:'
                              : `${inspection.validation.skippedAssetsInManifest.length} imagens/recortes já haviam sido omitidos quando este backup foi gerado:`}
                          </div>
                          <ul className="max-h-24 space-y-1 overflow-y-auto">
                            {inspection.validation.skippedAssetsInManifest.map((item) => (
                              <li key={`skip-ass-${item.id}`} className="leading-snug">
                                <span className="font-mono">{item.id}</span>{' '}
                                <span style={{ color: 'var(--kt-text-muted)' }}>
                                  — {item.message}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {inspection.validation.warnings.length > 0 && (
                        <ul className="ml-6 max-h-24 list-disc space-y-0.5 overflow-y-auto pl-4" style={{ color: 'var(--kt-text-muted)' }}>
                          {inspection.validation.warnings.map((w, idx) => (
                            <li key={`warn-${idx}`}>{w}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}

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
                            setReplaceCollections(false);
                            setReplaceAssets(false);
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
                            setReplaceCollections(true);
                            setReplaceAssets(true);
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
                                    {c.backupAnnotatedPages}p anot.{' '}
                                    {c.hasInvalidPdfInBackup ? (
                                      <span className="ml-1.5 font-sans font-semibold text-red-400">
                                        · PDF inválido no backup (bloqueado)
                                      </span>
                                    ) : c.hasPdfInBackup ? (
                                      <span
                                        className="ml-1.5 font-sans font-medium"
                                        style={{ color: 'var(--kt-accent)' }}
                                      >
                                        · PDF incluso
                                      </span>
                                    ) : (
                                      <span
                                        className="ml-1.5 font-sans"
                                        style={{ color: '#f59e0b' }}
                                      >
                                        · Sem PDF no backup
                                      </span>
                                    )}
                                  </div>
                                </div>
                                <select
                                  aria-label={`Ação para ${c.existingBook.title}`}
                                  value={eff}
                                  onChange={(e) => {
                                    const nextVal = e.target
                                      .value as RestoreConflictStrategy;
                                    setPerBookStrategy((prev) => ({
                                      ...prev,
                                      [c.contentHash]: nextVal,
                                    }));
                                    if (nextVal === 'keep-existing') {
                                      setReplaceCollections(false);
                                      setReplaceAssets(false);
                                    }
                                  }}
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

                      {(inspection.collectionsConflict.length > 0 ||
                        inspection.conflictAssetsCount > 0) && (
                        <div
                          className="space-y-1.5 rounded-lg border px-3 py-2.5"
                          style={{
                            borderColor: 'var(--kt-border)',
                            backgroundColor: 'var(--kt-surface)',
                          }}
                        >
                          {inspection.collectionsConflict.length > 0 && (
                            <label className="flex cursor-pointer items-center gap-2">
                              <input
                                type="checkbox"
                                data-testid="restore-replace-collections-checkbox"
                                checked={replaceCollections}
                                onChange={(e) =>
                                  setReplaceCollections(e.target.checked)
                                }
                                className="h-3.5 w-3.5 accent-[var(--kt-accent)]"
                              />
                              <span>
                                Substituir também{' '}
                                {inspection.collectionsConflict.length}{' '}
                                {inspection.collectionsConflict.length === 1
                                  ? 'organizador em conflito'
                                  : 'organizadores em conflito'}
                              </span>
                            </label>
                          )}
                          {inspection.conflictAssetsCount > 0 && (
                            <label className="flex cursor-pointer items-center gap-2">
                              <input
                                type="checkbox"
                                data-testid="restore-replace-assets-checkbox"
                                checked={replaceAssets}
                                onChange={(e) =>
                                  setReplaceAssets(e.target.checked)
                                }
                                className="h-3.5 w-3.5 accent-[var(--kt-accent)]"
                              />
                              <span>
                                Substituir também{' '}
                                {inspection.conflictAssetsCount}{' '}
                                {inspection.conflictAssetsCount === 1
                                  ? 'imagem/recorte em conflito'
                                  : 'imagens/recortes em conflito'}
                              </span>
                            </label>
                          )}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 text-xs">
                      <Check size={14} style={{ color: 'var(--kt-accent)' }} />
                      <span>
                        {inspection.validation.hasIssues
                          ? 'Nenhum conflito com itens locais. Apenas os dados e PDFs válidos serão restaurados.'
                          : 'Nenhum conflito encontrado. Todos os itens do backup podem ser adicionados com segurança.'}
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

          {infoMsg && (
            <div
              role="status"
              data-testid="backup-info-notice"
              className="rounded-lg border px-3 py-2"
              style={{
                borderColor: 'var(--kt-border)',
                backgroundColor: 'var(--kt-surface-elevated)',
                color: 'var(--kt-text-muted)',
              }}
            >
              {infoMsg}
            </div>
          )}

          {successMsg && (
            <div
              role="status"
              data-testid="backup-restore-success"
              className="flex items-center gap-2 rounded-lg border px-3 py-2.5"
              style={{
                borderColor:
                  skippedPdfs.length > 0 ||
                  skippedAssets.length > 0 ||
                  lastExportWasPartial
                    ? '#f59e0b'
                    : 'var(--kt-accent)',
                backgroundColor: 'var(--kt-surface-elevated)',
              }}
            >
              {skippedPdfs.length > 0 ||
              skippedAssets.length > 0 ||
              lastExportWasPartial ? (
                <AlertTriangle
                  size={14}
                  className="shrink-0"
                  style={{ color: '#f59e0b' }}
                />
              ) : (
                <Check
                  size={14}
                  className="shrink-0"
                  style={{ color: 'var(--kt-accent)' }}
                />
              )}
              <span>{successMsg}</span>
            </div>
          )}

          {tab === 'backup' && skippedPdfs.length > 0 && (
            <div
              role="alert"
              data-testid="backup-skipped-pdfs-warning"
              className="space-y-2 rounded-lg border px-3.5 py-3"
              style={{
                borderColor: 'rgba(245, 158, 11, 0.55)',
                backgroundColor: 'var(--kt-surface-elevated)',
              }}
            >
              <div className="flex items-start gap-2">
                <AlertTriangle
                  size={14}
                  className="mt-0.5 shrink-0"
                  style={{ color: '#f59e0b' }}
                />
                <div className="space-y-0.5">
                  <div className="font-semibold" style={{ color: '#f59e0b' }}>
                    {skippedPdfs.length === 1
                      ? '1 arquivo PDF não foi incluído no backup'
                      : `${skippedPdfs.length} arquivos PDF não foram incluídos no backup`}
                  </div>
                  <p style={{ color: 'var(--kt-text-muted)' }}>
                    Os metadados e anotações foram mantidos no arquivo .zip, mas os arquivos abaixo não puderam ser verificados ou recuperados:
                  </p>
                </div>
              </div>
              <ul className="max-h-36 space-y-1.5 overflow-y-auto pl-6">
                {skippedPdfs.map((item) => (
                  <li key={item.contentHash} className="leading-snug">
                    <span className="font-semibold">{item.title}</span>{' '}
                    <span style={{ color: 'var(--kt-text-muted)' }}>
                      ({item.fileName}) —{' '}
                      {item.reason === 'integrity-mismatch'
                        ? 'arquivo alterado desde a importação (hash incompatível)'
                        : item.reason === 'permission-required'
                          ? 'permissão de leitura necessária no arquivo original'
                          : item.reason === 'crypto-unavailable'
                            ? 'verificação SHA-256 indisponível neste ambiente'
                            : item.reason === 'missing'
                              ? 'arquivo não localizado neste dispositivo'
                              : 'erro ao ler o arquivo'}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {tab === 'backup' && skippedAssets.length > 0 && (
            <div
              role="alert"
              data-testid="backup-skipped-assets-warning"
              className="space-y-2 rounded-lg border px-3.5 py-3"
              style={{
                borderColor: 'rgba(245, 158, 11, 0.55)',
                backgroundColor: 'var(--kt-surface-elevated)',
              }}
            >
              <div className="flex items-start gap-2">
                <AlertTriangle
                  size={14}
                  className="mt-0.5 shrink-0"
                  style={{ color: '#f59e0b' }}
                />
                <div className="space-y-0.5">
                  <div className="font-semibold" style={{ color: '#f59e0b' }}>
                    {skippedAssets.length === 1
                      ? '1 imagem/recorte não foi incluído no backup'
                      : `${skippedAssets.length} imagens/recortes não foram incluídos no backup`}
                  </div>
                  <p style={{ color: 'var(--kt-text-muted)' }}>
                    O restante do backup foi exportado, mas os itens abaixo não puderam ser lidos:
                  </p>
                </div>
              </div>
              <ul className="max-h-28 space-y-1 overflow-y-auto pl-6">
                {skippedAssets.map((item) => (
                  <li key={item.id} className="leading-snug">
                    <span className="font-mono">{item.id}</span>{' '}
                    <span style={{ color: 'var(--kt-text-muted)' }}>
                      — {item.message}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {usedFallbackCount > 0 && skippedPdfs.length === 0 && (
            <p
              className="text-[11px]"
              style={{ color: 'var(--kt-text-muted)' }}
            >
              {usedFallbackCount === 1
                ? '1 PDF foi recuperado de uma cópia interna válida (OPFS/IndexedDB).'
                : `${usedFallbackCount} PDFs foram recuperados de cópias internas válidas (OPFS/IndexedDB).`}
            </p>
          )}
        </div>

        <div
          className="flex items-center justify-end gap-2 border-t px-5 py-3.5"
          style={{ borderColor: 'var(--kt-border)' }}
        >
          {isExporting ? (
            <button
              type="button"
              data-testid="cancel-backup-btn"
              onClick={() => exportAbortRef.current?.abort()}
              className="kt-btn rounded-lg border px-4 py-2 text-xs font-medium"
              style={{
                borderColor: 'rgba(245, 158, 11, 0.55)',
                color: '#f59e0b',
              }}
            >
              Cancelar
            </button>
          ) : (
            <button
              type="button"
              disabled={isWorking}
              onClick={onClose}
              className="kt-btn rounded-lg border px-4 py-2 text-xs font-medium disabled:opacity-45"
              style={{ borderColor: 'var(--kt-border)' }}
            >
              Fechar
            </button>
          )}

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
