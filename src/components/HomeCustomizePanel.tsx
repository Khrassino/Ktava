import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  FolderPlus,
  GripVertical,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import {
  areSectionsCustomized,
  createCollectionSection,
  getBooksForSection,
  hasSectionLayoutControls,
  isShowHomeSectionsActive,
  reorderSections,
} from '../core/homeSections';
import type {
  AppSettings,
  BookRecord,
  CollectionRecord,
  HomeSectionConfig,
  SectionLayout,
  SectionSortBy,
} from '../types/ktava';

interface HomeCustomizePanelProps {
  settings: AppSettings;
  books: BookRecord[];
  collections: CollectionRecord[];
  sections: HomeSectionConfig[];
  onUpdateSettings: (next: AppSettings) => void;
  onRestoreDefaults: () => void;
  onResetShelfOrder: () => void;
  onCreateOrganizer: () => void;
  onClose: () => void;
}

const LAYOUT_LABELS: Record<SectionLayout, string> = {
  grade: 'Grade',
  lista: 'Lista',
  carrossel: 'Carrossel',
};

const SORT_LABELS: Record<SectionSortBy, string> = {
  recent: 'Recentes',
  title: 'A–Z',
  frequent: 'Mais lidos',
  added: 'Adicionados',
  progress: 'Progresso',
};

const LIMIT_OPTIONS = [4, 8, 12, 24, 50];

const MiniSwitch: React.FC<{
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  testId?: string;
}> = ({ checked, onChange, label, testId }) => (
  <span className="relative inline-flex shrink-0 items-center">
    <input
      type="checkbox"
      checked={checked}
      aria-label={label}
      data-testid={testId}
      onChange={(e) => onChange(e.target.checked)}
      className="peer sr-only"
    />
    <span className="kt-switch-track" data-checked={checked ? 'true' : 'false'}>
      <span className="kt-switch-thumb" />
    </span>
  </span>
);

export const HomeCustomizePanel: React.FC<HomeCustomizePanelProps> = ({
  settings,
  books,
  collections,
  sections,
  onUpdateSettings,
  onRestoreDefaults,
  onResetShelfOrder,
  onCreateOrganizer,
  onClose,
}) => {
  const [expandedSectionId, setExpandedSectionId] = useState<string | null>(null);
  const [draggingIndex, setDraggingIndex] = useState<number | null>(null);
  const [dropTargetIndex, setDropTargetIndex] = useState<number | null>(null);
  const dragAllowedRef = useRef(false);

  const showSections = isShowHomeSectionsActive(settings);
  const hasCustomShelfOrder = (settings.libraryShelfOrder?.length ?? 0) > 0;
  const hasAnyCustomization =
    showSections ||
    hasCustomShelfOrder ||
    areSectionsCustomized(sections) ||
    !settings.homeCardVisibility.showTitle ||
    !settings.homeCardVisibility.showProgress ||
    !settings.homeCardVisibility.showLastRead;

  const availableCollections = useMemo(
    () =>
      collections.filter(
        (col) =>
          !sections.some(
            (s) => s.kind === 'collection' && s.collectionId === col.id,
          ),
      ),
    [collections, sections],
  );

  const commitSections = (
    nextSections: HomeSectionConfig[],
    explicitShow?: boolean,
  ) => {
    onUpdateSettings({
      ...settings,
      showHomeSections: explicitShow ?? showSections,
      homeSections: nextSections,
    });
  };

  const updateSection = (
    sectionId: string,
    patch: Partial<HomeSectionConfig>,
  ) => {
    commitSections(
      sections.map((s) => (s.id === sectionId ? { ...s, ...patch } : s)),
      patch.visible === true ? true : showSections,
    );
  };

  const moveSection = (from: number, to: number) => {
    if (from === to || to < 0 || to >= sections.length) return;
    commitSections(reorderSections(sections, from, to));
  };

  const removeSection = (sectionId: string) => {
    if (expandedSectionId === sectionId) setExpandedSectionId(null);
    commitSections(sections.filter((s) => s.id !== sectionId));
  };

  const addCollectionSection = (col: CollectionRecord) => {
    if (
      sections.some((s) => s.kind === 'collection' && s.collectionId === col.id)
    ) {
      return;
    }
    commitSections([...sections, createCollectionSection(col)], true);
  };

  const getSectionCountLabel = (section: HomeSectionConfig): string => {
    if (section.kind === 'collections_overview') {
      return `${collections.length}`;
    }
    const count = getBooksForSection(section, books).length;
    return `${count}`;
  };

  const getSectionSummary = (section: HomeSectionConfig): string | null => {
    if (!hasSectionLayoutControls(section.kind)) return null;
    return `${LAYOUT_LABELS[section.layout]} · ${SORT_LABELS[section.sortBy]} · ${section.limit}`;
  };

  return (
    <section
      data-testid="home-customize-panel"
      aria-label="Personalizar tela inicial"
      className="kt-tab-panel mb-6 overflow-hidden rounded-xl border backdrop-blur-md"
      style={{
        backgroundColor: 'color-mix(in srgb, var(--kt-surface) 92%, transparent)',
        borderColor: 'var(--kt-border)',
      }}
    >
      {/* Cabeçalho compacto */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5"
        style={{ borderColor: 'color-mix(in srgb, var(--kt-border) 80%, transparent)' }}
      >
        <div className="flex items-center gap-2.5">
          <h2 className="font-display text-sm font-semibold tracking-tight">
            Personalizar início
          </h2>
          {hasAnyCustomization && (
            <button
              type="button"
              data-testid="home-customize-restore-btn"
              onClick={onRestoreDefaults}
              className="kt-btn flex items-center gap-1 rounded-md border border-transparent px-2 py-1 text-[11px] font-medium"
              style={{ color: 'var(--kt-text-muted)' }}
            >
              <RotateCcw size={11} strokeWidth={1.85} />
              <span>Restaurar padrão</span>
            </button>
          )}
        </div>

        <button
          type="button"
          data-testid="home-customize-done-btn"
          onClick={onClose}
          aria-label="Fechar personalização"
          title="Fechar"
          className="kt-btn flex h-7 w-7 items-center justify-center rounded-md border border-transparent"
          style={{ color: 'var(--kt-text-muted)' }}
        >
          <X size={14} strokeWidth={2} />
        </button>
      </div>

      <div className="space-y-3 px-4 py-3">
        {/* Linha 1: Detalhes exibidos nos itens + ordem da estante */}
        <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <span
              className="text-[11px] font-medium"
              style={{ color: 'var(--kt-text-muted)' }}
            >
              Detalhes
            </span>
            <label className="flex cursor-pointer items-center gap-2 text-xs">
              <MiniSwitch
                checked={settings.homeCardVisibility.showTitle}
                label="Mostrar título"
                testId="customize-toggle-title"
                onChange={(showTitle) =>
                  onUpdateSettings({
                    ...settings,
                    homeCardVisibility: {
                      ...settings.homeCardVisibility,
                      showTitle,
                    },
                  })
                }
              />
              <span>Título</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-xs">
              <MiniSwitch
                checked={settings.homeCardVisibility.showProgress}
                label="Mostrar progresso"
                testId="customize-toggle-progress"
                onChange={(showProgress) =>
                  onUpdateSettings({
                    ...settings,
                    homeCardVisibility: {
                      ...settings.homeCardVisibility,
                      showProgress,
                    },
                  })
                }
              />
              <span>Progresso</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-xs">
              <MiniSwitch
                checked={settings.homeCardVisibility.showLastRead}
                label="Mostrar última leitura"
                testId="customize-toggle-lastread"
                onChange={(showLastRead) =>
                  onUpdateSettings({
                    ...settings,
                    homeCardVisibility: {
                      ...settings.homeCardVisibility,
                      showLastRead,
                    },
                  })
                }
              />
              <span>Última leitura</span>
            </label>
          </div>

          {hasCustomShelfOrder && (
            <button
              type="button"
              data-testid="customize-reset-shelf-order"
              onClick={onResetShelfOrder}
              className="kt-btn flex items-center gap-1 rounded-md border border-transparent px-2 py-1 text-[11px] font-medium"
              style={{ color: 'var(--kt-text-muted)' }}
            >
              <RotateCcw size={11} strokeWidth={1.8} />
              <span>Resetar ordem da estante</span>
            </button>
          )}
        </div>

        {/* Linha 2: Seções abaixo da estante (retrátil pelo próprio toggle) */}
        <div
          className="border-t pt-2.5"
          style={{ borderColor: 'color-mix(in srgb, var(--kt-border) 80%, transparent)' }}
        >
          <label className="flex cursor-pointer items-center justify-between gap-4 py-1">
            <div>
              <div className="text-xs font-medium">Seções abaixo da estante</div>
              <div
                className="text-[11px]"
                style={{ color: 'var(--kt-text-muted)' }}
              >
                {showSections
                  ? 'Arraste ou ajuste cada seção para atualizar a visualização abaixo.'
                  : 'Mantém apenas a estante principal limpa.'}
              </div>
            </div>
            <MiniSwitch
              checked={showSections}
              label="Mostrar seções abaixo da estante"
              testId="customize-toggle-show-sections"
              onChange={(checked) =>
                onUpdateSettings({
                  ...settings,
                  showHomeSections: checked,
                })
              }
            />
          </label>

          <div
            className="kt-accordion-grid"
            data-open={showSections ? 'true' : 'false'}
          >
            <div className="kt-accordion-inner">
              <div className="space-y-1 pt-2.5">
                {sections.map((section, index) => {
                  const canConfigure = hasSectionLayoutControls(section.kind);
                  const isExpanded =
                    canConfigure && expandedSectionId === section.id;
                  const isDropTarget =
                    draggingIndex !== null &&
                    dropTargetIndex === index &&
                    draggingIndex !== index;
                  const summary = getSectionSummary(section);

                  return (
                    <div
                      key={section.id}
                      data-testid={`customize-section-row-${section.id}`}
                      draggable
                      onDragStart={(e) => {
                        if (!dragAllowedRef.current) {
                          e.preventDefault();
                          return;
                        }
                        setDraggingIndex(index);
                        e.dataTransfer.effectAllowed = 'move';
                        try {
                          e.dataTransfer.setData('text/plain', section.id);
                        } catch {
                          // ignore
                        }
                      }}
                      onDragEnd={() => {
                        dragAllowedRef.current = false;
                        setDraggingIndex(null);
                        setDropTargetIndex(null);
                      }}
                      onDragOver={(e) => {
                        if (draggingIndex === null) return;
                        e.preventDefault();
                        if (dropTargetIndex !== index) {
                          setDropTargetIndex(index);
                        }
                      }}
                      onDragLeave={(e) => {
                        if (
                          !e.currentTarget.contains(e.relatedTarget as Node | null) &&
                          dropTargetIndex === index
                        ) {
                          setDropTargetIndex(null);
                        }
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        if (draggingIndex !== null && draggingIndex !== index) {
                          moveSection(draggingIndex, index);
                        }
                        dragAllowedRef.current = false;
                        setDraggingIndex(null);
                        setDropTargetIndex(null);
                      }}
                      className="rounded-lg border kt-transition"
                      style={{
                        borderColor: isDropTarget
                          ? 'var(--kt-accent)'
                          : 'color-mix(in srgb, var(--kt-border) 65%, transparent)',
                        backgroundColor: isDropTarget
                          ? 'color-mix(in srgb, var(--kt-accent) 9%, var(--kt-surface-elevated))'
                          : 'color-mix(in srgb, var(--kt-surface-elevated) 55%, transparent)',
                        opacity:
                          draggingIndex === index
                            ? 0.55
                            : section.visible
                              ? 1
                              : 0.62,
                      }}
                    >
                      <div className="flex items-center justify-between gap-2 px-2.5 py-1.5">
                        <div className="flex min-w-0 flex-1 items-center gap-2">
                          <span
                            onMouseDown={() => {
                              dragAllowedRef.current = true;
                            }}
                            onMouseUp={() => {
                              dragAllowedRef.current = false;
                            }}
                            title="Arrastar para reordenar"
                            className="flex h-6 w-5 shrink-0 cursor-grab items-center justify-center active:cursor-grabbing"
                            style={{ color: 'var(--kt-text-muted)' }}
                          >
                            <GripVertical size={13} strokeWidth={1.75} />
                          </span>

                          <button
                            type="button"
                            disabled={!canConfigure}
                            onClick={() =>
                              setExpandedSectionId((prev) =>
                                prev === section.id ? null : section.id,
                              )
                            }
                            className={`flex min-w-0 flex-1 items-center gap-2 text-left ${canConfigure ? 'cursor-pointer' : 'cursor-default'}`}
                          >
                            <span className="truncate text-xs font-medium">
                              {section.title}
                            </span>
                            <span
                              className="shrink-0 font-mono-tabular text-[11px]"
                              style={{ color: 'var(--kt-text-muted)' }}
                            >
                              {getSectionCountLabel(section)}
                            </span>
                            {summary && (
                              <span
                                className="hidden truncate text-[11px] sm:inline"
                                style={{ color: 'var(--kt-text-muted)' }}
                              >
                                · {summary}
                              </span>
                            )}
                          </button>
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          {canConfigure && (
                            <button
                              type="button"
                              aria-expanded={isExpanded}
                              aria-label={`Configurar ${section.title}`}
                              title="Formato, ordem e limite"
                              onClick={() =>
                                setExpandedSectionId((prev) =>
                                  prev === section.id ? null : section.id,
                                )
                              }
                              className="kt-btn flex h-6 w-6 items-center justify-center rounded-md border border-transparent"
                              style={{
                                color: isExpanded
                                  ? 'var(--kt-accent)'
                                  : 'var(--kt-text-muted)',
                              }}
                            >
                              <ChevronDown
                                size={13}
                                strokeWidth={1.85}
                                data-open={isExpanded ? 'true' : 'false'}
                                className="kt-accordion-chevron"
                              />
                            </button>
                          )}

                          <button
                            type="button"
                            disabled={index === 0}
                            onClick={() => moveSection(index, index - 1)}
                            aria-label={`Mover ${section.title} para cima`}
                            title="Subir"
                            className="kt-btn flex h-6 w-6 items-center justify-center rounded-md border border-transparent disabled:opacity-30"
                            style={{ color: 'var(--kt-text-muted)' }}
                          >
                            <ArrowUp size={12} strokeWidth={1.85} />
                          </button>

                          <button
                            type="button"
                            disabled={index === sections.length - 1}
                            onClick={() => moveSection(index, index + 1)}
                            aria-label={`Mover ${section.title} para baixo`}
                            title="Descer"
                            className="kt-btn flex h-6 w-6 items-center justify-center rounded-md border border-transparent disabled:opacity-30"
                            style={{ color: 'var(--kt-text-muted)' }}
                          >
                            <ArrowDown size={12} strokeWidth={1.85} />
                          </button>

                          {section.kind === 'collection' && (
                            <button
                              type="button"
                              onClick={() => removeSection(section.id)}
                              aria-label={`Remover seção ${section.title}`}
                              title="Remover seção"
                              className="kt-btn flex h-6 w-6 items-center justify-center rounded-md border border-transparent text-red-400"
                            >
                              <Trash2 size={12} strokeWidth={1.85} />
                            </button>
                          )}

                          <div className="pl-1">
                            <MiniSwitch
                              checked={section.visible}
                              label={
                                section.visible
                                  ? `Ocultar ${section.title}`
                                  : `Mostrar ${section.title}`
                              }
                              testId={`customize-section-toggle-${section.id}`}
                              onChange={(visible) =>
                                updateSection(section.id, { visible })
                              }
                            />
                          </div>
                        </div>
                      </div>

                      {canConfigure && (
                        <div
                          className="kt-accordion-grid"
                          data-open={isExpanded ? 'true' : 'false'}
                        >
                          <div className="kt-accordion-inner">
                            <div
                              className="flex flex-wrap items-center gap-3 border-t px-3 py-2 text-xs"
                              style={{
                                borderColor:
                                  'color-mix(in srgb, var(--kt-border) 60%, transparent)',
                              }}
                            >
                              <label className="flex items-center gap-1.5">
                                <span
                                  className="text-[11px]"
                                  style={{ color: 'var(--kt-text-muted)' }}
                                >
                                  Formato
                                </span>
                                <select
                                  aria-label={`Formato de ${section.title}`}
                                  value={section.layout}
                                  onChange={(e) =>
                                    updateSection(section.id, {
                                      layout: e.target.value as SectionLayout,
                                    })
                                  }
                                  className="rounded-md border px-2 py-1 text-xs outline-none focus:border-[var(--kt-accent)]"
                                  style={{
                                    backgroundColor: 'var(--kt-surface)',
                                    borderColor: 'var(--kt-border)',
                                    color: 'var(--kt-text)',
                                  }}
                                >
                                  <option value="grade">Grade</option>
                                  <option value="lista">Lista</option>
                                  <option value="carrossel">Carrossel</option>
                                </select>
                              </label>

                              <label className="flex items-center gap-1.5">
                                <span
                                  className="text-[11px]"
                                  style={{ color: 'var(--kt-text-muted)' }}
                                >
                                  Ordem
                                </span>
                                <select
                                  aria-label={`Ordenação de ${section.title}`}
                                  value={section.sortBy}
                                  onChange={(e) =>
                                    updateSection(section.id, {
                                      sortBy: e.target.value as SectionSortBy,
                                    })
                                  }
                                  className="rounded-md border px-2 py-1 text-xs outline-none focus:border-[var(--kt-accent)]"
                                  style={{
                                    backgroundColor: 'var(--kt-surface)',
                                    borderColor: 'var(--kt-border)',
                                    color: 'var(--kt-text)',
                                  }}
                                >
                                  <option value="recent">Recentes</option>
                                  <option value="title">A–Z</option>
                                  <option value="frequent">Mais lidos</option>
                                  <option value="added">Adicionados</option>
                                  <option value="progress">Progresso</option>
                                </select>
                              </label>

                              <label className="flex items-center gap-1.5">
                                <span
                                  className="text-[11px]"
                                  style={{ color: 'var(--kt-text-muted)' }}
                                >
                                  Limite
                                </span>
                                <select
                                  aria-label={`Limite de ${section.title}`}
                                  value={section.limit}
                                  onChange={(e) =>
                                    updateSection(section.id, {
                                      limit: Number(e.target.value),
                                    })
                                  }
                                  className="rounded-md border px-2 py-1 font-mono-tabular text-xs outline-none focus:border-[var(--kt-accent)]"
                                  style={{
                                    backgroundColor: 'var(--kt-surface)',
                                    borderColor: 'var(--kt-border)',
                                    color: 'var(--kt-text)',
                                  }}
                                >
                                  {Array.from(
                                    new Set([...LIMIT_OPTIONS, section.limit]),
                                  )
                                    .sort((a, b) => a - b)
                                    .map((n) => (
                                      <option key={n} value={n}>
                                        {n}
                                      </option>
                                    ))}
                                </select>
                              </label>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}

                {/* Adicionar organizador como seção ou criar novo */}
                <div className="flex flex-wrap items-center gap-1.5 pt-2">
                  {availableCollections.map((col) => (
                    <button
                      key={col.id}
                      type="button"
                      onClick={() => addCollectionSection(col)}
                      className="kt-btn flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium"
                      style={{
                        borderColor: 'var(--kt-border)',
                        backgroundColor: 'var(--kt-surface-elevated)',
                        color: 'var(--kt-text)',
                      }}
                    >
                      <span>+ {col.name}</span>
                    </button>
                  ))}
                  <button
                    type="button"
                    data-testid="customize-new-organizer-btn"
                    onClick={onCreateOrganizer}
                    className="kt-btn flex items-center gap-1.5 rounded-md border border-dashed px-2.5 py-1 text-[11px] font-medium"
                    style={{
                      borderColor: 'var(--kt-border)',
                      color: 'var(--kt-text-muted)',
                    }}
                  >
                    <FolderPlus size={12} strokeWidth={1.8} />
                    <span>Novo organizador</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
