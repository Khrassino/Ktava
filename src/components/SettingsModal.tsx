import React, { useState } from 'react';
import {
  Activity,
  Check,
  Copy,
  Monitor,
  Palette,
  PenTool,
  RotateCcw,
  SlidersHorizontal,
  SunMoon,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import {
  clearDiagnostics,
  formatDiagnosticReport,
  getDiagnostics,
} from '../core/diagnostics';
import {
  AUTO_SAVE_INTERVAL_OPTIONS,
  resolveCursorColors,
} from '../core/annotations';
import {
  ACCENT_PRESETS,
  ALL_TOOLBAR_ITEMS,
  DEFAULT_PAGE_APPEARANCE,
  MARGIN_BACKGROUND_PRESETS,
  THEME_DEFINITIONS,
} from '../core/themes';
import type {
  AnimationIntensity,
  AnnotationShortcuts,
  AppSettings,
  AppTheme,
  CoverSize,
  DrawingCursorColorMode,
  DrawingCursorSettings,
  MarginPattern,
  PageAppearance,
  PenAndMarginSettings,
  PenBarrelAction,
  PressureCurveMode,
  ReaderToolbarItemId,
  UiDensity,
  WorkspaceSessionState,
} from '../types/ktava';
import {
  DRAWING_CURSOR_STYLE_OPTIONS,
  DrawingCursorSvg,
} from './DrawingCursorSvg';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: AppSettings;
  session?: WorkspaceSessionState;
  onUpdateSettings: (next: AppSettings) => void;
  onOpenPenTest: () => void;
}

type SettingsTab =
  | 'tema'
  | 'pagina'
  | 'caneta'
  | 'interface'
  | 'barra'
  | 'diagnostico';

const PAGE_APPEARANCE_OPTIONS: Array<{
  id: PageAppearance;
  label: string;
  desc: string;
  previewBg: string;
  previewInk: string;
}> = [
  {
    id: 'original',
    label: 'Original',
    desc: 'Cores fiéis ao arquivo PDF.',
    previewBg: '#FFFFFF',
    previewInk: '#18181B',
  },
  {
    id: 'creme',
    label: 'Creme',
    desc: 'Tom suave de papel amarelado.',
    previewBg: '#F4ECD8',
    previewInk: '#36291D',
  },
  {
    id: 'escura',
    label: 'Escura',
    desc: 'Fundo escuro com texto claro.',
    previewBg: '#1A1A1D',
    previewInk: '#E4E4E8',
  },
  {
    id: 'noite',
    label: 'Noite',
    desc: 'Baixo brilho quente sem luz azul.',
    previewBg: '#110F0B',
    previewInk: '#D2C6B2',
  },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  settings,
  session,
  onUpdateSettings,
  onOpenPenTest,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTab>('tema');
  const [diagVersion, setDiagVersion] = useState(0);
  const [copiedDiag, setCopiedDiag] = useState(false);

  if (!isOpen) return null;

  const updatePageAppearance = (
    patch: Partial<AppSettings['pageAppearance']>,
  ) => {
    onUpdateSettings({
      ...settings,
      pageAppearance: {
        ...settings.pageAppearance,
        ...patch,
      },
    });
  };

  const updatePenAndMargin = (patch: Partial<PenAndMarginSettings>) => {
    onUpdateSettings({
      ...settings,
      penAndMargin: {
        ...settings.penAndMargin,
        ...patch,
      },
    });
  };

  const updateCursorSettings = (patch: Partial<DrawingCursorSettings>) => {
    updatePenAndMargin({
      cursor: {
        ...settings.penAndMargin.cursor,
        ...patch,
      },
    });
  };

  const lightPreviewCursor = resolveCursorColors(
    settings.penAndMargin.cursor,
    '#FFFFFF',
    settings.accentColor,
  );
  const darkPreviewCursor = resolveCursorColors(
    settings.penAndMargin.cursor,
    '#1A1A1D',
    settings.accentColor,
  );

  const updateShortcut = (
    key: keyof AnnotationShortcuts,
    rawValue: string,
  ) => {
    const cleaned = rawValue.trim().slice(-1).toLowerCase();
    if (!cleaned) return;
    onUpdateSettings({
      ...settings,
      penAndMargin: {
        ...settings.penAndMargin,
        shortcuts: {
          ...settings.penAndMargin.shortcuts,
          [key]: cleaned,
        },
      },
    });
  };

  const toggleToolbarItem = (id: ReaderToolbarItemId) => {
    const exists = settings.toolbarItems.includes(id);
    const next = exists
      ? settings.toolbarItems.filter((item) => item !== id)
      : [...settings.toolbarItems, id];
    onUpdateSettings({ ...settings, toolbarItems: next });
  };

  const tabs: Array<{ id: SettingsTab; label: string; icon: React.ReactNode }> = [
    { id: 'tema', label: 'Tema e cores', icon: <Palette size={15} strokeWidth={1.75} /> },
    { id: 'pagina', label: 'Páginas do PDF', icon: <SunMoon size={15} strokeWidth={1.75} /> },
    { id: 'caneta', label: 'Caneta e margens', icon: <PenTool size={15} strokeWidth={1.75} /> },
    { id: 'interface', label: 'Interface e capas', icon: <SlidersHorizontal size={15} strokeWidth={1.75} /> },
    { id: 'barra', label: 'Barra do leitor', icon: <Wrench size={15} strokeWidth={1.75} /> },
    { id: 'diagnostico', label: 'Diagnóstico', icon: <Activity size={15} strokeWidth={1.75} /> },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border kt-transition"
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
          <div>
            <h2 id="settings-modal-title" className="font-display text-lg font-semibold">
              Configurações
            </h2>
            <p className="text-xs" style={{ color: 'var(--kt-text-muted)' }}>
              Todas as preferências são salvas localmente e aplicadas imediatamente.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar configurações"
            title="Fechar"
            className="flex h-9 w-9 items-center justify-center rounded-lg border kt-transition hover:opacity-80"
            style={{
              borderColor: 'var(--kt-border)',
              backgroundColor: 'var(--kt-surface-elevated)',
              color: 'var(--kt-text)',
            }}
          >
            <X size={16} strokeWidth={1.75} />
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          <nav
            aria-label="Categorias de configurações"
            className="flex shrink-0 gap-1 overflow-x-auto border-b p-3 md:w-52 md:flex-col md:border-r md:border-b-0"
            style={{ borderColor: 'var(--kt-border)' }}
          >
            {tabs.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium whitespace-nowrap kt-transition"
                  style={{
                    backgroundColor: active ? 'var(--kt-surface-elevated)' : 'transparent',
                    color: active ? 'var(--kt-text)' : 'var(--kt-text-muted)',
                    border: active ? '1px solid var(--kt-border)' : '1px solid transparent',
                  }}
                >
                  {tab.icon}
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="flex-1 overflow-y-auto p-5 space-y-6">
            {activeTab === 'tema' && (
              <>
                <section className="space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="text-sm font-semibold">Tema da interface</h3>
                      <p className="text-xs" style={{ color: 'var(--kt-text-muted)' }}>
                        Altera somente a visualização, sem modificar arquivos nem cores salvas.
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {(['escuro', 'noite', 'claro', 'creme'] as AppTheme[]).map((themeId) => {
                      const def = THEME_DEFINITIONS[themeId];
                      const selected =
                        !settings.followSystemTheme && settings.theme === themeId;
                      return (
                        <button
                          key={themeId}
                          type="button"
                          onClick={() =>
                            onUpdateSettings({
                              ...settings,
                              followSystemTheme: false,
                              theme: themeId,
                            })
                          }
                          aria-pressed={selected}
                          className="flex flex-col items-start gap-2 rounded-lg border p-3 text-left kt-transition"
                          style={{
                            backgroundColor: def.bg,
                            color: def.text,
                            borderColor: selected ? 'var(--kt-accent)' : def.border,
                            boxShadow: selected ? '0 0 0 1px var(--kt-accent)' : 'none',
                          }}
                        >
                          <div className="flex w-full items-center justify-between">
                            <span className="text-sm font-semibold">{def.label}</span>
                            {selected && (
                              <span
                                className="flex h-4 w-4 items-center justify-center rounded-full"
                                style={{
                                  backgroundColor: 'var(--kt-accent)',
                                  color: 'var(--kt-accent-contrast)',
                                }}
                              >
                                <Check size={11} strokeWidth={2.5} />
                              </span>
                            )}
                          </div>
                          <span className="text-[11px] leading-snug opacity-80">
                            {def.description}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>

                <section
                  className="space-y-3 border-t pt-5"
                  style={{ borderColor: 'var(--kt-border)' }}
                >
                  <label className="flex cursor-pointer items-center justify-between gap-4">
                    <div className="flex items-center gap-2.5">
                      <Monitor size={16} strokeWidth={1.75} style={{ color: 'var(--kt-text-muted)' }} />
                      <div>
                        <div className="text-sm font-medium">Seguir tema do sistema</div>
                        <div className="text-xs" style={{ color: 'var(--kt-text-muted)' }}>
                          Alterna automaticamente entre claro e escuro conforme o Windows.
                        </div>
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.followSystemTheme}
                      onChange={(e) =>
                        onUpdateSettings({
                          ...settings,
                          followSystemTheme: e.target.checked,
                        })
                      }
                      className="h-4 w-4 accent-[var(--kt-accent)]"
                    />
                  </label>

                  {settings.followSystemTheme && (
                    <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-2">
                      <label className="flex flex-col gap-1.5 text-xs">
                        <span style={{ color: 'var(--kt-text-muted)' }}>
                          Quando o sistema estiver claro
                        </span>
                        <select
                          value={settings.systemLightTheme}
                          onChange={(e) =>
                            onUpdateSettings({
                              ...settings,
                              systemLightTheme: e.target.value as 'claro' | 'creme',
                            })
                          }
                          className="rounded-lg border px-3 py-2 text-sm"
                          style={{
                            backgroundColor: 'var(--kt-surface-elevated)',
                            borderColor: 'var(--kt-border)',
                            color: 'var(--kt-text)',
                          }}
                        >
                          <option value="claro">Claro</option>
                          <option value="creme">Creme</option>
                        </select>
                      </label>

                      <label className="flex flex-col gap-1.5 text-xs">
                        <span style={{ color: 'var(--kt-text-muted)' }}>
                          Quando o sistema estiver escuro
                        </span>
                        <select
                          value={settings.systemDarkTheme}
                          onChange={(e) =>
                            onUpdateSettings({
                              ...settings,
                              systemDarkTheme: e.target.value as 'escuro' | 'noite',
                            })
                          }
                          className="rounded-lg border px-3 py-2 text-sm"
                          style={{
                            backgroundColor: 'var(--kt-surface-elevated)',
                            borderColor: 'var(--kt-border)',
                            color: 'var(--kt-text)',
                          }}
                        >
                          <option value="escuro">Escuro</option>
                          <option value="noite">Noite</option>
                        </select>
                      </label>
                    </div>
                  )}
                </section>

                <section
                  className="space-y-3 border-t pt-5"
                  style={{ borderColor: 'var(--kt-border)' }}
                >
                  <div>
                    <h3 className="text-sm font-semibold">Cor de destaque</h3>
                    <p className="text-xs" style={{ color: 'var(--kt-text-muted)' }}>
                      Aplicada em botões principais, seleções e indicadores de progresso.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    {ACCENT_PRESETS.map((preset) => {
                      const active =
                        settings.accentColor.toLowerCase() === preset.value.toLowerCase();
                      return (
                        <button
                          key={preset.value}
                          type="button"
                          onClick={() =>
                            onUpdateSettings({ ...settings, accentColor: preset.value })
                          }
                          title={preset.name}
                          aria-label={`Cor de destaque ${preset.name}`}
                          aria-pressed={active}
                          className="flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium kt-transition"
                          style={{
                            borderColor: active ? 'var(--kt-accent)' : 'var(--kt-border)',
                            backgroundColor: 'var(--kt-surface-elevated)',
                          }}
                        >
                          <span
                            className="h-3.5 w-3.5 rounded-full"
                            style={{ backgroundColor: preset.value }}
                          />
                          <span>{preset.name}</span>
                        </button>
                      );
                    })}
                    <label
                      className="flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium"
                      style={{
                        borderColor: 'var(--kt-border)',
                        backgroundColor: 'var(--kt-surface-elevated)',
                      }}
                    >
                      <input
                        type="color"
                        aria-label="Escolher cor personalizada"
                        value={settings.accentColor}
                        onChange={(e) =>
                          onUpdateSettings({ ...settings, accentColor: e.target.value })
                        }
                        className="h-4 w-5 cursor-pointer border-0 bg-transparent p-0"
                      />
                      <span>Personalizada</span>
                    </label>
                  </div>
                </section>
              </>
            )}

            {activeTab === 'pagina' && (
              <>
                <section className="space-y-3">
                  <div>
                    <h3 className="text-sm font-semibold">Aparência padrão das páginas do PDF</h3>
                    <p className="text-xs" style={{ color: 'var(--kt-text-muted)' }}>
                      Independente do tema da interface. Não altera o PDF original.
                    </p>
                  </div>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {PAGE_APPEARANCE_OPTIONS.map((opt) => {
                      const active = settings.pageAppearance.mode === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => updatePageAppearance({ mode: opt.id })}
                          aria-pressed={active}
                          className="flex flex-col items-start gap-2 rounded-lg border p-3 text-left kt-transition"
                          style={{
                            backgroundColor: opt.previewBg,
                            color: opt.previewInk,
                            borderColor: active ? 'var(--kt-accent)' : 'var(--kt-border)',
                            boxShadow: active ? '0 0 0 1px var(--kt-accent)' : 'none',
                          }}
                        >
                          <span className="text-sm font-semibold">{opt.label}</span>
                          <span className="text-[11px] leading-snug opacity-80">
                            {opt.desc}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>

                <section
                  className="space-y-4 border-t pt-5"
                  style={{ borderColor: 'var(--kt-border)' }}
                >
                  <label className="flex cursor-pointer items-center justify-between gap-4">
                    <div>
                      <div className="text-sm font-medium">
                        Preservar cores de fotos e imagens nos modos escuros
                      </div>
                      <div className="text-xs" style={{ color: 'var(--kt-text-muted)' }}>
                        Mantém ilustrações e fotografias com cores reais mesmo com fundo escuro ou noite.
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.pageAppearance.preserveImagesInDark}
                      onChange={(e) =>
                        updatePageAppearance({ preserveImagesInDark: e.target.checked })
                      }
                      className="h-4 w-4 accent-[var(--kt-accent)]"
                    />
                  </label>

                  <div className="space-y-3 pt-2">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-medium">
                        Ajuste para páginas escaneadas
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          updatePageAppearance({
                            brightness: DEFAULT_PAGE_APPEARANCE.brightness,
                            contrast: DEFAULT_PAGE_APPEARANCE.contrast,
                          })
                        }
                        className="flex items-center gap-1.5 text-xs hover:underline"
                        style={{ color: 'var(--kt-text-muted)' }}
                      >
                        <RotateCcw size={12} />
                        <span>Restaurar 100%</span>
                      </button>
                    </div>

                    <label className="flex flex-col gap-1.5 text-xs">
                      <div className="flex justify-between">
                        <span style={{ color: 'var(--kt-text-muted)' }}>Brilho</span>
                        <span className="font-mono-tabular">
                          {settings.pageAppearance.brightness}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={50}
                        max={150}
                        step={5}
                        value={settings.pageAppearance.brightness}
                        onChange={(e) =>
                          updatePageAppearance({ brightness: Number(e.target.value) })
                        }
                        className="accent-[var(--kt-accent)]"
                      />
                    </label>

                    <label className="flex flex-col gap-1.5 text-xs">
                      <div className="flex justify-between">
                        <span style={{ color: 'var(--kt-text-muted)' }}>Contraste</span>
                        <span className="font-mono-tabular">
                          {settings.pageAppearance.contrast}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={50}
                        max={150}
                        step={5}
                        value={settings.pageAppearance.contrast}
                        onChange={(e) =>
                          updatePageAppearance({ contrast: Number(e.target.value) })
                        }
                        className="accent-[var(--kt-accent)]"
                      />
                    </label>
                  </div>
                </section>
              </>
            )}

            {activeTab === 'caneta' && (
              <div className="space-y-6">
                <section className="space-y-3">
                  <div>
                    <h3 className="text-sm font-semibold">Margens contínuas padrão</h3>
                    <p className="text-xs" style={{ color: 'var(--kt-text-muted)' }}>
                      Largura finita nos dois lados da página quando o modo de anotação estiver ativo.
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {([
                      { id: 'liso', label: 'Liso' },
                      { id: 'pautado', label: 'Pautado' },
                      { id: 'pontilhado', label: 'Pontilhado' },
                      { id: 'quadriculado', label: 'Quadriculado' },
                    ] as Array<{ id: MarginPattern; label: string }>).map((opt) => {
                      const active = settings.penAndMargin.defaultMarginPattern === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() =>
                            updatePenAndMargin({ defaultMarginPattern: opt.id })
                          }
                          aria-pressed={active}
                          className="rounded-lg border px-3 py-2 text-xs font-medium kt-transition"
                          style={{
                            borderColor: active ? 'var(--kt-accent)' : 'var(--kt-border)',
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

                  <div className="space-y-2 border-t pt-4" style={{ borderColor: 'var(--kt-border)' }}>
                    <span className="text-xs font-medium" style={{ color: 'var(--kt-text-muted)' }}>
                      Cor de fundo padrão das margens
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      {MARGIN_BACKGROUND_PRESETS.map((preset) => {
                        const active =
                          settings.penAndMargin.defaultMarginBackgroundColor ===
                          preset.id;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() =>
                              updatePenAndMargin({
                                defaultMarginBackgroundColor: preset.id,
                              })
                            }
                            aria-pressed={active}
                            className="flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium kt-transition"
                            style={{
                              borderColor: active
                                ? 'var(--kt-accent)'
                                : 'var(--kt-border)',
                              backgroundColor: active
                                ? 'var(--kt-surface-elevated)'
                                : 'transparent',
                            }}
                          >
                            {preset.swatch && (
                              <span
                                className="h-3 w-3 rounded-full border"
                                style={{
                                  backgroundColor: preset.swatch,
                                  borderColor: 'var(--kt-border)',
                                }}
                              />
                            )}
                            <span>{preset.label}</span>
                          </button>
                        );
                      })}
                      <label
                        className="flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-medium"
                        style={{
                          borderColor:
                            settings.penAndMargin.defaultMarginBackgroundColor.startsWith(
                              '#',
                            ) &&
                            !MARGIN_BACKGROUND_PRESETS.some(
                              (p) =>
                                p.id ===
                                settings.penAndMargin.defaultMarginBackgroundColor,
                            )
                              ? 'var(--kt-accent)'
                              : 'var(--kt-border)',
                          backgroundColor: 'var(--kt-surface-elevated)',
                        }}
                      >
                        <input
                          type="color"
                          aria-label="Cor personalizada de fundo padrão das margens"
                          value={
                            settings.penAndMargin.defaultMarginBackgroundColor.startsWith(
                              '#',
                            )
                              ? settings.penAndMargin.defaultMarginBackgroundColor
                              : '#1C1C20'
                          }
                          onChange={(e) =>
                            updatePenAndMargin({
                              defaultMarginBackgroundColor: e.target.value,
                            })
                          }
                          className="h-4 w-5 cursor-pointer border-0 bg-transparent p-0"
                        />
                        <span>Personalizada</span>
                      </label>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-2">
                    <label className="flex flex-col gap-1.5 text-xs">
                      <div className="flex justify-between">
                        <span style={{ color: 'var(--kt-text-muted)' }}>
                          Margem esquerda padrão
                        </span>
                        <span className="font-mono-tabular">
                          {Math.round(settings.penAndMargin.defaultLeftMarginRatio * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.2}
                        max={1.6}
                        step={0.05}
                        value={settings.penAndMargin.defaultLeftMarginRatio}
                        onChange={(e) =>
                          updatePenAndMargin({
                            defaultLeftMarginRatio: Number(e.target.value),
                          })
                        }
                        className="accent-[var(--kt-accent)]"
                      />
                    </label>

                    <label className="flex flex-col gap-1.5 text-xs">
                      <div className="flex justify-between">
                        <span style={{ color: 'var(--kt-text-muted)' }}>
                          Margem direita padrão
                        </span>
                        <span className="font-mono-tabular">
                          {Math.round(settings.penAndMargin.defaultRightMarginRatio * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.2}
                        max={1.6}
                        step={0.05}
                        value={settings.penAndMargin.defaultRightMarginRatio}
                        onChange={(e) =>
                          updatePenAndMargin({
                            defaultRightMarginRatio: Number(e.target.value),
                          })
                        }
                        className="accent-[var(--kt-accent)]"
                      />
                    </label>
                  </div>
                </section>

                <section
                  className="space-y-4 border-t pt-5"
                  style={{ borderColor: 'var(--kt-border)' }}
                >
                  <div>
                    <h3 className="text-sm font-semibold">Ponteiro de desenho</h3>
                    <p className="text-xs" style={{ color: 'var(--kt-text-muted)' }}>
                      Personalize formato, tamanho e espessura. No modo automático, adapta o contraste aos temas claros e escuros.
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div
                      className="flex h-16 items-center justify-center rounded-lg border"
                      style={{ backgroundColor: '#FFFFFF', borderColor: 'var(--kt-border)' }}
                    >
                      <DrawingCursorSvg
                        cursorStyle={settings.penAndMargin.cursor.style}
                        size={Math.min(36, settings.penAndMargin.cursor.size)}
                        thickness={settings.penAndMargin.cursor.thickness}
                        fg={lightPreviewCursor.fg}
                        halo={lightPreviewCursor.halo}
                      />
                    </div>
                    <div
                      className="flex h-16 items-center justify-center rounded-lg border"
                      style={{ backgroundColor: '#1A1A1D', borderColor: 'var(--kt-border)' }}
                    >
                      <DrawingCursorSvg
                        cursorStyle={settings.penAndMargin.cursor.style}
                        size={Math.min(36, settings.penAndMargin.cursor.size)}
                        thickness={settings.penAndMargin.cursor.thickness}
                        fg={darkPreviewCursor.fg}
                        halo={darkPreviewCursor.halo}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {DRAWING_CURSOR_STYLE_OPTIONS.map((opt) => {
                      const active = settings.penAndMargin.cursor.style === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => updateCursorSettings({ style: opt.id })}
                          aria-pressed={active}
                          className="rounded-lg border px-3 py-2 text-xs font-medium kt-transition"
                          style={{
                            borderColor: active ? 'var(--kt-accent)' : 'var(--kt-border)',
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

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="flex flex-col gap-1.5 text-xs">
                      <div className="flex justify-between">
                        <span style={{ color: 'var(--kt-text-muted)' }}>Tamanho</span>
                        <span className="font-mono-tabular">
                          {settings.penAndMargin.cursor.size}px
                        </span>
                      </div>
                      <input
                        type="range"
                        min={8}
                        max={44}
                        step={2}
                        value={settings.penAndMargin.cursor.size}
                        onChange={(e) =>
                          updateCursorSettings({ size: Number(e.target.value) })
                        }
                        className="accent-[var(--kt-accent)]"
                      />
                    </label>

                    <label className="flex flex-col gap-1.5 text-xs">
                      <div className="flex justify-between">
                        <span style={{ color: 'var(--kt-text-muted)' }}>Espessura</span>
                        <span className="font-mono-tabular">
                          {settings.penAndMargin.cursor.thickness
                            .toFixed(2)
                            .replace(/\.00$/, '')}
                          px
                        </span>
                      </div>
                      <input
                        type="range"
                        min={1}
                        max={4}
                        step={0.25}
                        value={settings.penAndMargin.cursor.thickness}
                        onChange={(e) =>
                          updateCursorSettings({
                            thickness: Number(e.target.value),
                          })
                        }
                        className="accent-[var(--kt-accent)]"
                      />
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {([
                      { id: 'auto', label: 'Cor automática (contraste)' },
                      { id: 'accent', label: 'Cor de destaque' },
                      { id: 'custom', label: 'Cor personalizada' },
                    ] as Array<{ id: DrawingCursorColorMode; label: string }>).map(
                      (opt) => {
                        const active =
                          settings.penAndMargin.cursor.colorMode === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() =>
                              updateCursorSettings({ colorMode: opt.id })
                            }
                            aria-pressed={active}
                            className="rounded-lg border px-3 py-1.5 text-xs font-medium kt-transition"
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
                      },
                    )}
                    {settings.penAndMargin.cursor.colorMode === 'custom' && (
                      <input
                        type="color"
                        aria-label="Cor personalizada do ponteiro"
                        value={settings.penAndMargin.cursor.customColor}
                        onChange={(e) =>
                          updateCursorSettings({ customColor: e.target.value })
                        }
                        className="h-7 w-9 cursor-pointer rounded border bg-transparent p-0"
                      />
                    )}
                  </div>
                </section>

                <section
                  className="space-y-4 border-t pt-5"
                  style={{ borderColor: 'var(--kt-border)' }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold">Caneta e mesa digitalizadora</h3>
                      <p className="text-xs" style={{ color: 'var(--kt-text-muted)' }}>
                        Ajuste pressão, suavização e troca rápida para mesas sem tela própria.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={onOpenPenTest}
                      className="flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium kt-transition"
                      style={{
                        borderColor: 'var(--kt-accent)',
                        backgroundColor: 'var(--kt-surface-elevated)',
                      }}
                    >
                      <PenTool size={13} strokeWidth={1.75} />
                      <span>Abrir tela de teste da caneta</span>
                    </button>
                  </div>

                  <div className="space-y-2">
                    <span className="text-xs font-medium" style={{ color: 'var(--kt-text-muted)' }}>
                      Curva de pressão
                    </span>
                    <div className="grid grid-cols-3 gap-2">
                      {([
                        { id: 'suave', label: 'Suave' },
                        { id: 'linear', label: 'Linear' },
                        { id: 'firme', label: 'Firme' },
                      ] as Array<{ id: PressureCurveMode; label: string }>).map((opt) => {
                        const active = settings.penAndMargin.pressureCurve === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => updatePenAndMargin({ pressureCurve: opt.id })}
                            aria-pressed={active}
                            className="rounded-lg border px-3 py-2 text-xs font-medium kt-transition"
                            style={{
                              borderColor: active ? 'var(--kt-accent)' : 'var(--kt-border)',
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
                  </div>

                  <label className="flex flex-col gap-1.5 text-xs">
                    <div className="flex justify-between">
                      <span style={{ color: 'var(--kt-text-muted)' }}>
                        Suavização do traço
                      </span>
                      <span className="font-mono-tabular">
                        {Math.round(settings.penAndMargin.smoothing * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={settings.penAndMargin.smoothing}
                      onChange={(e) =>
                        updatePenAndMargin({ smoothing: Number(e.target.value) })
                      }
                      className="accent-[var(--kt-accent)]"
                    />
                  </label>

                  <label className="flex flex-col gap-1.5 text-xs">
                    <div className="flex justify-between">
                      <span style={{ color: 'var(--kt-text-muted)' }}>
                        Tamanho da borracha (ponteiro em círculo tracejado)
                      </span>
                      <span className="font-mono-tabular">
                        {settings.penAndMargin.eraserRadius}px
                      </span>
                    </div>
                    <input
                      type="range"
                      min={4}
                      max={44}
                      step={2}
                      value={settings.penAndMargin.eraserRadius}
                      onChange={(e) =>
                        updatePenAndMargin({ eraserRadius: Number(e.target.value) })
                      }
                      className="accent-[var(--kt-accent)]"
                    />
                  </label>

                  <label className="flex cursor-pointer items-center justify-between gap-4">
                    <div>
                      <div className="text-sm font-medium">Usar inclinação da caneta</div>
                      <div className="text-xs" style={{ color: 'var(--kt-text-muted)' }}>
                        Altera levemente a espessura conforme a inclinação (tilt) suportada pela mesa.
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.penAndMargin.useTilt}
                      onChange={(e) =>
                        updatePenAndMargin({ useTilt: e.target.checked })
                      }
                      className="h-4 w-4 accent-[var(--kt-accent)]"
                    />
                  </label>

                  <label className="flex cursor-pointer items-center justify-between gap-4">
                    <div>
                      <div className="text-sm font-medium">Rejeição de palma</div>
                      <div className="text-xs" style={{ color: 'var(--kt-text-muted)' }}>
                        Ignora toques acidentais na tela enquanto a caneta estiver ativa.
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.penAndMargin.palmRejection}
                      onChange={(e) =>
                        updatePenAndMargin({ palmRejection: e.target.checked })
                      }
                      className="h-4 w-4 accent-[var(--kt-accent)]"
                    />
                  </label>

                  <label className="flex flex-col gap-1.5 text-xs">
                    <span style={{ color: 'var(--kt-text-muted)' }}>
                      Ação do botão lateral da caneta (ou clique direito)
                    </span>
                    <select
                      value={settings.penAndMargin.barrelAction}
                      onChange={(e) =>
                        updatePenAndMargin({
                          barrelAction: e.target.value as PenBarrelAction,
                        })
                      }
                      className="rounded-lg border px-3 py-2 text-sm"
                      style={{
                        backgroundColor: 'var(--kt-surface-elevated)',
                        borderColor: 'var(--kt-border)',
                        color: 'var(--kt-text)',
                      }}
                    >
                      <option value="radial">Abrir menu radial de troca rápida</option>
                      <option value="eraser">Alternar para borracha enquanto pressionado</option>
                      <option value="pan">Mover página enquanto pressionado</option>
                    </select>
                  </label>

                  <div className="space-y-2 border-t pt-4" style={{ borderColor: 'var(--kt-border)' }}>
                    <div>
                      <span className="text-xs font-medium" style={{ color: 'var(--kt-text-muted)' }}>
                        Salvamento automático das anotações
                      </span>
                      <p className="text-[11px]" style={{ color: 'var(--kt-text-muted)' }}>
                        Alterações pendentes também são salvas automaticamente ao trocar de livro ou fechar o leitor.
                      </p>
                    </div>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      {AUTO_SAVE_INTERVAL_OPTIONS.map((opt) => {
                        const active = settings.penAndMargin.autoSaveInterval === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() =>
                              updatePenAndMargin({ autoSaveInterval: opt.id })
                            }
                            aria-pressed={active}
                            className="rounded-lg border px-2.5 py-2 text-xs font-medium kt-transition"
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
                  </div>
                </section>

                <section
                  className="space-y-3 border-t pt-5"
                  style={{ borderColor: 'var(--kt-border)' }}
                >
                  <div>
                    <h3 className="text-sm font-semibold">Atalhos de troca rápida (1 tecla)</h3>
                    <p className="text-xs" style={{ color: 'var(--kt-text-muted)' }}>
                      Personalize teclas únicas para alternar ferramentas durante o uso da caneta.
                    </p>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                    {([
                      { key: 'pen', label: 'Caneta' },
                      { key: 'highlighter', label: 'Marca-texto' },
                      { key: 'eraser', label: 'Borracha' },
                      { key: 'lasso', label: 'Laço' },
                      { key: 'text', label: 'Bloco de texto' },
                      { key: 'clip', label: 'Recorte' },
                      { key: 'pan', label: 'Mover' },
                      { key: 'line', label: 'Linha' },
                      { key: 'rect', label: 'Retângulo' },
                      { key: 'ellipse', label: 'Elipse' },
                    ] as Array<{ key: keyof AnnotationShortcuts; label: string }>).map(
                      (item) => (
                        <label
                          key={item.key}
                          className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs"
                          style={{
                            borderColor: 'var(--kt-border)',
                            backgroundColor: 'var(--kt-surface-elevated)',
                          }}
                        >
                          <span className="whitespace-nowrap">{item.label}</span>
                          <input
                            type="text"
                            maxLength={1}
                            aria-label={`Atalho para ${item.label}`}
                            value={settings.penAndMargin.shortcuts[item.key].toUpperCase()}
                            onChange={(e) => updateShortcut(item.key, e.target.value)}
                            className="h-6 w-8 rounded border text-center font-mono-tabular text-xs font-semibold uppercase"
                            style={{
                              borderColor: 'var(--kt-border)',
                              backgroundColor: 'var(--kt-surface)',
                              color: 'var(--kt-text)',
                            }}
                          />
                        </label>
                      ),
                    )}
                  </div>
                </section>
              </div>
            )}

            {activeTab === 'interface' && (
              <div className="space-y-6">
                <section className="space-y-2.5">
                  <h3 className="text-sm font-semibold">Tamanho das capas</h3>
                  <div className="grid grid-cols-3 gap-2">
                    {([
                      { id: 'pequena', label: 'Pequena' },
                      { id: 'media', label: 'Média' },
                      { id: 'grande', label: 'Grande' },
                    ] as Array<{ id: CoverSize; label: string }>).map((opt) => {
                      const active = settings.coverSize === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() =>
                            onUpdateSettings({ ...settings, coverSize: opt.id })
                          }
                          aria-pressed={active}
                          className="rounded-lg border px-3 py-2 text-sm font-medium kt-transition"
                          style={{
                            borderColor: active ? 'var(--kt-accent)' : 'var(--kt-border)',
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
                </section>

                <section
                  className="space-y-2.5 border-t pt-5"
                  style={{ borderColor: 'var(--kt-border)' }}
                >
                  <h3 className="text-sm font-semibold">Densidade da interface</h3>
                  <div className="grid grid-cols-2 gap-2">
                    {([
                      { id: 'compacta', label: 'Compacta' },
                      { id: 'confortavel', label: 'Confortável' },
                    ] as Array<{ id: UiDensity; label: string }>).map((opt) => {
                      const active = settings.density === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() =>
                            onUpdateSettings({ ...settings, density: opt.id })
                          }
                          aria-pressed={active}
                          className="rounded-lg border px-3 py-2 text-sm font-medium kt-transition"
                          style={{
                            borderColor: active ? 'var(--kt-accent)' : 'var(--kt-border)',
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
                </section>

                <section
                  className="space-y-2.5 border-t pt-5"
                  style={{ borderColor: 'var(--kt-border)' }}
                >
                  <div>
                    <h3 className="text-sm font-semibold">Intensidade das animações</h3>
                    <p className="text-xs" style={{ color: 'var(--kt-text-muted)' }}>
                      Transições sutis de interface. Também respeita a preferência do sistema.
                    </p>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {([
                      { id: 'normal', label: 'Normal (200ms)' },
                      { id: 'reduzida', label: 'Reduzida (120ms)' },
                      { id: 'desativada', label: 'Desativada' },
                    ] as Array<{ id: AnimationIntensity; label: string }>).map((opt) => {
                      const active = settings.animationIntensity === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() =>
                            onUpdateSettings({
                              ...settings,
                              animationIntensity: opt.id,
                            })
                          }
                          aria-pressed={active}
                          className="rounded-lg border px-3 py-2 text-xs font-medium kt-transition"
                          style={{
                            borderColor: active ? 'var(--kt-accent)' : 'var(--kt-border)',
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
                </section>
              </div>
            )}

            {activeTab === 'barra' && (
              <section className="space-y-3">
                <div>
                  <h3 className="text-sm font-semibold">Itens visíveis na barra do leitor</h3>
                  <p className="text-xs" style={{ color: 'var(--kt-text-muted)' }}>
                    Escolha quais controles aparecem na barra superior durante a leitura.
                  </p>
                </div>
                <div className="space-y-2">
                  {ALL_TOOLBAR_ITEMS.map((item) => {
                    const checked = settings.toolbarItems.includes(item.id);
                    return (
                      <label
                        key={item.id}
                        className="flex cursor-pointer items-center justify-between rounded-lg border px-3.5 py-2.5"
                        style={{
                          borderColor: 'var(--kt-border)',
                          backgroundColor: 'var(--kt-surface-elevated)',
                        }}
                      >
                        <span className="text-sm">{item.label}</span>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleToolbarItem(item.id)}
                          className="h-4 w-4 accent-[var(--kt-accent)]"
                        />
                      </label>
                    );
                  })}
                </div>
              </section>
            )}

            {activeTab === 'diagnostico' && (() => {
              void diagVersion;
              const entries = getDiagnostics();
              return (
                <section className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold">
                        Diagnóstico local e sessão
                      </h3>
                      <p className="text-xs" style={{ color: 'var(--kt-text-muted)' }}>
                        Registro salvo apenas neste dispositivo com erros, falhas de armazenamento e recarregamentos inesperados.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const text = formatDiagnosticReport({ session });
                          void navigator.clipboard?.writeText(text).then(() => {
                            setCopiedDiag(true);
                            window.setTimeout(() => setCopiedDiag(false), 2500);
                          });
                        }}
                        className="flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium kt-transition"
                        style={{
                          borderColor: 'var(--kt-accent)',
                          backgroundColor: 'var(--kt-surface-elevated)',
                          color: 'var(--kt-text)',
                        }}
                      >
                        {copiedDiag ? <Check size={13} /> : <Copy size={13} />}
                        <span>
                          {copiedDiag ? 'Relatório copiado' : 'Copiar relatório'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          clearDiagnostics();
                          setDiagVersion((v) => v + 1);
                        }}
                        className="flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium kt-transition hover:opacity-80"
                        style={{
                          borderColor: 'var(--kt-border)',
                          color: 'var(--kt-text-muted)',
                        }}
                      >
                        <Trash2 size={13} />
                        <span>Limpar registro</span>
                      </button>
                    </div>
                  </div>

                  {session && (
                    <div
                      className="rounded-lg border px-3.5 py-2.5 text-xs"
                      style={{
                        borderColor: 'var(--kt-border)',
                        backgroundColor: 'var(--kt-surface-elevated)',
                      }}
                    >
                      <span className="font-medium">Sessão atual:</span>{' '}
                      <span>
                        {session.view === 'reader' ? 'Leitor' : 'Biblioteca'} ·{' '}
                        {session.tabs.length} aba(s) · papel esquerdo{' '}
                        {session.studyPaneSide === 'left' ? 'Estudo' : 'Consulta'}
                      </span>
                    </div>
                  )}

                  {entries.length === 0 ? (
                    <div
                      className="rounded-lg border px-4 py-6 text-center text-xs"
                      style={{
                        borderColor: 'var(--kt-border)',
                        color: 'var(--kt-text-muted)',
                      }}
                    >
                      Nenhum erro ou recarregamento inesperado registrado localmente.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {entries.map((entry) => (
                        <div
                          key={entry.id}
                          className="rounded-lg border px-3 py-2 text-xs"
                          style={{
                            borderColor: 'var(--kt-border)',
                            backgroundColor: 'var(--kt-surface-elevated)',
                          }}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-[11px] font-semibold">
                              {entry.kind}
                            </span>
                            <span
                              className="font-mono text-[10px]"
                              style={{ color: 'var(--kt-text-muted)' }}
                            >
                              {new Date(entry.timestamp).toLocaleString('pt-BR')}
                            </span>
                          </div>
                          <p className="mt-1 break-words">{entry.message}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              );
            })()}
          </div>
        </div>
      </div>
    </div>
  );
};
