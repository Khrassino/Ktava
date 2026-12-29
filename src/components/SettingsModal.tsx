import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Archive,
  Check,
  ChevronDown,
  Copy,
  HardDrive,
  Palette,
  PenTool,
  RefreshCw,
  RotateCcw,
  SunMoon,
  Trash2,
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
import { createDefaultPenAndMarginSettings } from '../core/homeSections';
import {
  applyPendingPwaUpdate,
  getPwaRuntimeStatus,
  refreshPwaRegistrationSnapshot,
  subscribePwaRuntimeStatus,
  type PwaRuntimeStatus,
} from '../core/pwaStatus';
import {
  formatBytesPtBr,
  type StorageOverviewReport,
} from '../core/storageStats';
import {
  ACCENT_PRESETS,
  ALL_TOOLBAR_ITEMS,
  ANNOTATION_TOOLBAR_LAYOUTS,
  DEFAULT_PAGE_APPEARANCE,
  MARGIN_BACKGROUND_PRESETS,
  THEME_DEFINITIONS,
} from '../core/themes';
import { searchIndexer } from '../pdf/searchIndexer';
import { ToolbarLayoutPreviewSvg } from './ToolbarLayoutPreviewSvg';
import {
  clearRuntimeCachePreservingUserData,
  computeStorageOverviewReport,
  requestPersistentStorage,
} from '../storage/db';
import type {
  AnimationIntensity,
  AnnotationShortcuts,
  AppSettings,
  AppTheme,
  BookRecord,
  CornerStyle,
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
  books: BookRecord[];
  session?: WorkspaceSessionState;
  onUpdateSettings: (next: AppSettings) => void;
  onOpenPenTest: () => void;
  onOpenBackupModal?: (tab: 'backup' | 'restore') => void;
}

type SettingsTab = 'aparencia' | 'leitura' | 'caneta' | 'dados';

const PAGE_APPEARANCE_OPTIONS: Array<{
  id: PageAppearance;
  label: string;
  previewBg: string;
  previewInk: string;
}> = [
  { id: 'original', label: 'Original', previewBg: '#FFFFFF', previewInk: '#18181B' },
  { id: 'creme', label: 'Creme', previewBg: '#F4ECD8', previewInk: '#36291D' },
  { id: 'escura', label: 'Escura', previewBg: '#1A1A1D', previewInk: '#E4E4E8' },
  { id: 'noite', label: 'Noite', previewBg: '#110F0B', previewInk: '#D2C6B2' },
];

const MARGIN_PATTERN_OPTIONS: Array<{ id: MarginPattern; label: string }> = [
  { id: 'liso', label: 'Liso' },
  { id: 'pautado', label: 'Pautado' },
  { id: 'pontilhado', label: 'Pontilhado' },
  { id: 'quadriculado', label: 'Quadriculado' },
];

const COVER_SIZE_LABELS: Record<CoverSize, string> = {
  pequena: 'Pequena',
  media: 'Média',
  grande: 'Grande',
};

const DENSITY_LABELS: Record<UiDensity, string> = {
  compacta: 'Compacta',
  confortavel: 'Confortável',
};

const ANIMATION_LABELS: Record<AnimationIntensity, string> = {
  normal: 'Normal',
  reduzida: 'Reduzida',
  desativada: 'Desativada',
};

const CORNER_STYLE_OPTIONS: Array<{
  id: CornerStyle;
  label: string;
  previewRadius: string;
}> = [
  { id: 'arredondado', label: 'Arredondado', previewRadius: '7px' },
  { id: 'leve', label: 'Leve', previewRadius: '3px' },
  { id: 'reto', label: 'Reto', previewRadius: '0px' },
];

const KtSwitch: React.FC<{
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

const SettingToggleRow: React.FC<{
  title: string;
  description?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  testId?: string;
}> = ({ title, description, checked, onChange, testId }) => (
  <label className="kt-option-row -mx-2 flex cursor-pointer items-center justify-between gap-4 rounded-lg px-2 py-2">
    <div className="min-w-0">
      <div className="text-[13px] font-medium leading-tight">{title}</div>
      {description && (
        <div
          className="mt-0.5 text-[11px] leading-snug"
          style={{ color: 'var(--kt-text-muted)' }}
        >
          {description}
        </div>
      )}
    </div>
    <KtSwitch checked={checked} onChange={onChange} label={title} testId={testId} />
  </label>
);

const CollapsibleSection: React.FC<{
  id: string;
  title: string;
  summary?: string;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}> = ({ id, title, summary, open, onToggle, children }) => (
  <div
    className="border-t"
    style={{ borderColor: 'color-mix(in srgb, var(--kt-border) 80%, transparent)' }}
  >
    <button
      type="button"
      data-testid={`settings-accordion-${id}`}
      aria-expanded={open}
      aria-controls={`settings-section-${id}`}
      onClick={onToggle}
      className="-mx-2 flex w-[calc(100%+16px)] items-center justify-between gap-3 rounded-lg border border-transparent px-2 py-2.5 text-left hover:bg-white/[0.04]"
    >
      <span className="truncate text-[13px] font-medium">{title}</span>
      <span className="flex shrink-0 items-center gap-2">
        {summary && (
          <span
            className="font-mono-tabular text-[11px]"
            style={{ color: 'var(--kt-text-muted)' }}
          >
            {summary}
          </span>
        )}
        <ChevronDown
          size={14}
          strokeWidth={1.8}
          data-open={open ? 'true' : 'false'}
          className="kt-accordion-chevron shrink-0"
          style={{ color: open ? 'var(--kt-accent)' : 'var(--kt-text-muted)' }}
        />
      </span>
    </button>
    <div
      id={`settings-section-${id}`}
      className="kt-accordion-grid"
      data-open={open ? 'true' : 'false'}
    >
      <div className="kt-accordion-inner">
        <div className="space-y-3 pt-1 pb-3.5">{children}</div>
      </div>
    </div>
  </div>
);

function SegmentedRow<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
}: {
  options: Array<{ id: T; label: string }>;
  value: T;
  onChange: (next: T) => void;
  ariaLabel: string;
}) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className="flex flex-wrap gap-1 rounded-lg p-0.5"
      style={{ backgroundColor: 'color-mix(in srgb, var(--kt-surface-elevated) 75%, transparent)' }}
    >
      {options.map((opt) => {
        const active = value === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(opt.id)}
            className="min-w-0 flex-1 rounded-md border px-2.5 py-1.5 text-center text-xs font-medium whitespace-nowrap"
            style={{
              backgroundColor: active ? 'var(--kt-surface)' : 'transparent',
              borderColor: active
                ? 'color-mix(in srgb, var(--kt-accent) 45%, var(--kt-border))'
                : 'transparent',
              color: active ? 'var(--kt-text)' : 'var(--kt-text-muted)',
              boxShadow: active ? '0 1px 2px rgba(0,0,0,0.2)' : 'none',
            }}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  settings,
  books,
  session,
  onUpdateSettings,
  onOpenPenTest,
  onOpenBackupModal,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTab>('aparencia');
  const [hoveredTab, setHoveredTab] = useState<SettingsTab | null>(null);
  const [diagVersion, setDiagVersion] = useState(0);
  const [copiedDiag, setCopiedDiag] = useState<'idle' | 'ok' | 'error'>('idle');
  const [shortcutFeedback, setShortcutFeedback] = useState<string | null>(null);

  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    sistema: settings.followSystemTheme,
    biblioteca: false,
    imagemPdf: false,
    barraLayout: false,
    barraItens: false,
    margens: false,
    ponteiro: false,
    atalhos: false,
    usoLivros: false,
    cacheOffline: false,
    diagnostico: false,
  });

  const navRef = useRef<HTMLElement | null>(null);
  const tabRefs = useRef<Partial<Record<SettingsTab, HTMLButtonElement | null>>>({});
  const [activeRect, setActiveRect] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
    ready: boolean;
  }>({ left: 0, top: 0, width: 0, height: 0, ready: false });
  const [hoverRect, setHoverRect] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
    visible: boolean;
  }>({ left: 0, top: 0, width: 0, height: 0, visible: false });

  const [storageReport, setStorageReport] = useState<StorageOverviewReport | null>(
    null,
  );
  const [isLoadingStorage, setIsLoadingStorage] = useState(false);
  const [isClearingCache, setIsClearingCache] = useState(false);
  const [cacheNotice, setCacheNotice] = useState<string | null>(null);
  const [pwaStatus, setPwaStatus] = useState<PwaRuntimeStatus>(() =>
    getPwaRuntimeStatus(),
  );

  const toggleSection = (key: string) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const measureTabRect = useCallback((tabId: SettingsTab) => {
    const el = tabRefs.current[tabId];
    if (!el) return null;
    return {
      left: el.offsetLeft,
      top: el.offsetTop,
      width: el.offsetWidth,
      height: el.offsetHeight,
    };
  }, []);

  useLayoutEffect(() => {
    if (!isOpen) return;
    const rect = measureTabRect(activeTab);
    if (rect) {
      setActiveRect({ ...rect, ready: true });
    }
  }, [isOpen, activeTab, measureTabRect]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen) {
      setHoveredTab(null);
      setHoverRect((prev) => ({ ...prev, visible: false }));
      return;
    }
    const onResize = () => {
      const rect = measureTabRect(activeTab);
      if (rect) setActiveRect({ ...rect, ready: true });
      if (hoveredTab) {
        const hRect = measureTabRect(hoveredTab);
        if (hRect) setHoverRect({ ...hRect, visible: true });
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [isOpen, activeTab, hoveredTab, measureTabRect]);

  const handleTabHover = (tabId: SettingsTab) => {
    setHoveredTab(tabId);
    const rect = measureTabRect(tabId);
    if (rect) {
      setHoverRect({ ...rect, visible: true });
    }
  };

  const handleNavMouseLeave = () => {
    setHoveredTab(null);
    setHoverRect((prev) => ({ ...prev, visible: false }));
  };

  const loadStorageStats = useCallback(async () => {
    setIsLoadingStorage(true);
    try {
      const report = await computeStorageOverviewReport(books);
      setStorageReport(report);
    } finally {
      setIsLoadingStorage(false);
    }
  }, [books]);

  useEffect(() => {
    if (!isOpen || activeTab !== 'dados') return;
    void loadStorageStats();
    void refreshPwaRegistrationSnapshot().then(setPwaStatus);
    return subscribePwaRuntimeStatus(() => {
      setPwaStatus(getPwaRuntimeStatus());
    });
  }, [isOpen, activeTab, loadStorageStats]);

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

  const SHORTCUT_LABELS: Record<keyof AnnotationShortcuts, string> = {
    pen: 'Caneta',
    highlighter: 'Marca-texto',
    eraser: 'Borracha',
    lasso: 'Laço',
    text: 'Texto',
    clip: 'Recorte',
    pan: 'Mover',
    line: 'Linha',
    rect: 'Retângulo',
    ellipse: 'Elipse',
  };

  const assignShortcutKey = (
    key: keyof AnnotationShortcuts,
    rawKey: string,
  ) => {
    const cleaned = rawKey.trim().toLowerCase();
    if (cleaned.length !== 1) return;
    if (cleaned === '1' || cleaned === '2' || cleaned === '3') {
      setShortcutFeedback(
        'As teclas 1, 2 e 3 já são reservadas para as canetas rápidas.',
      );
      return;
    }
    const conflict = (
      Object.keys(settings.penAndMargin.shortcuts) as Array<keyof AnnotationShortcuts>
    ).find(
      (other) =>
        other !== key &&
        settings.penAndMargin.shortcuts[other].toLowerCase() === cleaned,
    );
    if (conflict) {
      setShortcutFeedback(
        `A tecla "${cleaned.toUpperCase()}" já está em uso por ${SHORTCUT_LABELS[conflict]}.`,
      );
      return;
    }
    setShortcutFeedback(null);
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

  const tabs: Array<{ id: SettingsTab; label: string; icon: React.ReactNode }> = [
    { id: 'aparencia', label: 'Aparência', icon: <Palette size={14} strokeWidth={1.8} /> },
    { id: 'leitura', label: 'Leitura', icon: <SunMoon size={14} strokeWidth={1.8} /> },
    { id: 'caneta', label: 'Caneta', icon: <PenTool size={14} strokeWidth={1.8} /> },
    { id: 'dados', label: 'Dados', icon: <HardDrive size={14} strokeWidth={1.8} /> },
  ];

  const currentToolbarLayout = settings.annotationToolbarLayout ?? 'classica';
  const currentToolbarLayoutLabel =
    ANNOTATION_TOOLBAR_LAYOUTS.find((l) => l.id === currentToolbarLayout)?.label ??
    'Clássica';
  const currentMarginLabel =
    MARGIN_PATTERN_OPTIONS.find((m) => m.id === settings.penAndMargin.defaultMarginPattern)
      ?.label ?? 'Pautado';
  const currentCursorLabel =
    DRAWING_CURSOR_STYLE_OPTIONS.find(
      (c) => c.id === settings.penAndMargin.cursor.style,
    )?.label ?? 'Ponto';

  void diagVersion;
  const diagEntries = getDiagnostics();

  return (
    <div
      className="kt-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="kt-modal-panel flex max-h-[82vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border shadow-2xl"
        style={{
          backgroundColor: 'var(--kt-surface)',
          borderColor: 'var(--kt-border)',
          color: 'var(--kt-text)',
        }}
      >
        {/* Cabeçalho compacto */}
        <div
          className="flex items-center justify-between border-b px-4 py-3"
          style={{ borderColor: 'var(--kt-border)' }}
        >
          <h2 id="settings-modal-title" className="font-display text-base font-semibold tracking-tight">
            Configurações
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar configurações"
            title="Fechar"
            className="kt-btn flex h-7 w-7 items-center justify-center rounded-md border border-transparent"
            style={{ color: 'var(--kt-text-muted)' }}
          >
            <X size={15} strokeWidth={1.85} />
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          {/* Navegação lateral minimalista */}
          <nav
            ref={navRef}
            aria-label="Categorias de configurações"
            onMouseLeave={handleNavMouseLeave}
            onBlurCapture={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                handleNavMouseLeave();
              }
            }}
            className="relative flex shrink-0 gap-1 overflow-x-auto border-b p-2 md:w-40 md:flex-col md:border-r md:border-b-0 md:p-2.5"
            style={{ borderColor: 'var(--kt-border)' }}
          >
            <div
              aria-hidden="true"
              data-testid="settings-hover-indicator"
              className="pointer-events-none absolute top-0 left-0 rounded-md"
              style={{
                width: `${hoverRect.width}px`,
                height: `${hoverRect.height}px`,
                transform: `translate3d(${hoverRect.left}px, ${hoverRect.top}px, 0)`,
                opacity: hoverRect.visible ? 1 : 0,
                backgroundColor: 'var(--kt-hover-bg)',
                transitionProperty: 'transform, width, height, opacity',
                transitionDuration: 'var(--kt-anim-ms)',
                transitionTimingFunction: 'var(--kt-ease-out)',
              }}
            />

            <div
              aria-hidden="true"
              data-testid="settings-active-indicator"
              className="pointer-events-none absolute top-0 left-0 rounded-md"
              style={{
                width: `${activeRect.width}px`,
                height: `${activeRect.height}px`,
                transform: `translate3d(${activeRect.left}px, ${activeRect.top}px, 0)`,
                opacity: activeRect.ready ? 1 : 0,
                backgroundColor: 'color-mix(in srgb, var(--kt-accent) 13%, var(--kt-surface-elevated))',
                transitionProperty: 'transform, width, height, opacity',
                transitionDuration: 'var(--kt-anim-ms)',
                transitionTimingFunction: 'var(--kt-ease-out)',
              }}
            />

            {tabs.map((tab) => {
              const active = activeTab === tab.id;
              const isHovered = hoveredTab === tab.id;
              return (
                <button
                  key={tab.id}
                  ref={(el) => {
                    tabRefs.current[tab.id] = el;
                  }}
                  type="button"
                  data-testid={`settings-tab-${tab.id}`}
                  onClick={() => setActiveTab(tab.id)}
                  onMouseEnter={() => handleTabHover(tab.id)}
                  onFocus={() => handleTabHover(tab.id)}
                  aria-current={active ? 'page' : undefined}
                  className="kt-nav-item flex items-center gap-2 rounded-md border border-transparent px-2.5 py-1.5 text-left text-[13px] font-medium whitespace-nowrap"
                  style={{
                    color: active || isHovered ? 'var(--kt-text)' : 'var(--kt-text-muted)',
                  }}
                >
                  <span
                    className="flex shrink-0 items-center"
                    style={{ color: active ? 'var(--kt-accent)' : undefined }}
                  >
                    {tab.icon}
                  </span>
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Conteúdo */}
          <div className="flex-1 overflow-y-auto px-5 py-4">
            <div key={activeTab} className="kt-tab-panel space-y-4">
              {activeTab === 'aparencia' && (
                <>
                  {/* Tema */}
                  <section className="space-y-2">
                    <div className="text-xs font-medium" style={{ color: 'var(--kt-text-muted)' }}>
                      Tema
                    </div>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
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
                            className="kt-option flex items-center gap-2 rounded-lg border px-2.5 py-2 text-left"
                            style={{
                              backgroundColor: def.bg,
                              color: def.text,
                              borderColor: selected ? 'var(--kt-accent)' : def.border,
                              boxShadow: selected ? '0 0 0 1px var(--kt-accent)' : 'none',
                            }}
                          >
                            <span
                              className="h-3 w-3 shrink-0 rounded-full border"
                              style={{
                                backgroundColor: selected ? 'var(--kt-accent)' : def.surfaceElevated,
                                borderColor: selected ? 'var(--kt-accent)' : def.border,
                              }}
                            />
                            <span className="truncate text-xs font-medium">{def.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </section>

                  {/* Cor de destaque compacta */}
                  <section className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                    <span className="text-xs font-medium" style={{ color: 'var(--kt-text-muted)' }}>
                      Destaque
                    </span>
                    <div className="flex items-center gap-2">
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
                            className="kt-option flex h-6 w-6 items-center justify-center rounded-full border"
                            style={{
                              backgroundColor: preset.value,
                              borderColor: active ? 'var(--kt-text)' : 'transparent',
                              boxShadow: active
                                ? '0 0 0 2px var(--kt-surface), 0 0 0 3.5px var(--kt-accent)'
                                : 'none',
                            }}
                          >
                            {active && <Check size={11} strokeWidth={3} color="#FFFFFF" />}
                          </button>
                        );
                      })}
                      {(() => {
                        const isCustomAccent = !ACCENT_PRESETS.some(
                          (preset) =>
                            preset.value.toLowerCase() ===
                            settings.accentColor.toLowerCase(),
                        );
                        return (
                          <label
                            title={
                              isCustomAccent
                                ? `Cor personalizada (${settings.accentColor.toUpperCase()})`
                                : 'Cor personalizada'
                            }
                            className="kt-option flex h-6 w-6 cursor-pointer items-center justify-center overflow-hidden rounded-full border"
                            style={{
                              borderColor: isCustomAccent ? 'var(--kt-text)' : 'var(--kt-border)',
                              background: isCustomAccent
                                ? settings.accentColor
                                : 'conic-gradient(#c44536, #c47f2c, #4b7a5a, #3b6e9c, #7b527a, #c44536)',
                              boxShadow: isCustomAccent
                                ? '0 0 0 2px var(--kt-surface), 0 0 0 3.5px var(--kt-accent)'
                                : 'none',
                            }}
                          >
                            <input
                              type="color"
                              aria-label="Escolher cor personalizada"
                              value={settings.accentColor}
                              onChange={(e) =>
                                onUpdateSettings({ ...settings, accentColor: e.target.value })
                              }
                              className="h-8 w-8 cursor-pointer opacity-0"
                            />
                          </label>
                        );
                      })()}
                    </div>
                  </section>

                  {/* Estilo de cantos */}
                  <section className="space-y-2 border-t pt-3" style={{ borderColor: 'color-mix(in srgb, var(--kt-border) 80%, transparent)' }}>
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium" style={{ color: 'var(--kt-text-muted)' }}>
                        Cantos
                      </span>
                    </div>
                    <div
                      role="group"
                      aria-label="Arredondamento dos cantos"
                      className="grid grid-cols-3 gap-2"
                    >
                      {CORNER_STYLE_OPTIONS.map((opt) => {
                        const active = (settings.cornerStyle ?? 'arredondado') === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            data-testid={`settings-corner-${opt.id}`}
                            aria-pressed={active}
                            title={
                              opt.id === 'leve'
                                ? 'Levemente arredondado'
                                : opt.label
                            }
                            onClick={() =>
                              onUpdateSettings({ ...settings, cornerStyle: opt.id })
                            }
                            className="kt-option flex flex-col items-center gap-1.5 rounded-lg border px-2 py-2.5 text-center"
                            style={{
                              backgroundColor: active
                                ? 'color-mix(in srgb, var(--kt-accent) 12%, var(--kt-surface-elevated))'
                                : 'var(--kt-surface-elevated)',
                              borderColor: active ? 'var(--kt-accent)' : 'var(--kt-border)',
                              color: active ? 'var(--kt-text)' : 'var(--kt-text-muted)',
                              boxShadow: active ? '0 0 0 1px var(--kt-accent)' : 'none',
                            }}
                          >
                            <span
                              aria-hidden="true"
                              data-preserve-corner-preview="true"
                              className="h-5 w-8 border-2"
                              style={{
                                borderRadius: opt.previewRadius,
                                borderColor: active ? 'var(--kt-accent)' : 'var(--kt-text-muted)',
                                backgroundColor: active
                                  ? 'color-mix(in srgb, var(--kt-accent) 22%, transparent)'
                                  : 'transparent',
                              }}
                            />
                            <span className="text-[11px] font-medium leading-none whitespace-nowrap">
                              {opt.label}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </section>

                  {/* Barra lateral retrátil */}
                  <div
                    className="border-t pt-2"
                    style={{ borderColor: 'color-mix(in srgb, var(--kt-border) 80%, transparent)' }}
                  >
                    <SettingToggleRow
                      title="Barra lateral retrátil"
                      description="Recolhe para ícones e expande ao passar o mouse na tela inicial."
                      checked={settings.sidebarAutoCollapse ?? true}
                      onChange={(checked) =>
                        onUpdateSettings({ ...settings, sidebarAutoCollapse: checked })
                      }
                      testId="settings-sidebar-autocollapse"
                    />
                  </div>

                  {/* Seções retráteis */}
                  <div>
                    <CollapsibleSection
                      id="sistema"
                      title="Seguir tema do sistema"
                      summary={settings.followSystemTheme ? 'Ativo' : 'Manual'}
                      open={Boolean(openSections.sistema)}
                      onToggle={() => toggleSection('sistema')}
                    >
                      <SettingToggleRow
                        title="Alternar automaticamente"
                        checked={settings.followSystemTheme}
                        onChange={(checked) =>
                          onUpdateSettings({ ...settings, followSystemTheme: checked })
                        }
                      />
                      <div className="grid grid-cols-2 gap-2.5">
                        <label className="flex flex-col gap-1 text-[11px]">
                          <span style={{ color: 'var(--kt-text-muted)' }}>Sistema claro</span>
                          <select
                            value={settings.systemLightTheme}
                            onChange={(e) =>
                              onUpdateSettings({
                                ...settings,
                                systemLightTheme: e.target.value as 'claro' | 'creme',
                              })
                            }
                            className="rounded-md border px-2.5 py-1.5 text-xs"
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
                        <label className="flex flex-col gap-1 text-[11px]">
                          <span style={{ color: 'var(--kt-text-muted)' }}>Sistema escuro</span>
                          <select
                            value={settings.systemDarkTheme}
                            onChange={(e) =>
                              onUpdateSettings({
                                ...settings,
                                systemDarkTheme: e.target.value as 'escuro' | 'noite',
                              })
                            }
                            className="rounded-md border px-2.5 py-1.5 text-xs"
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
                    </CollapsibleSection>

                    <CollapsibleSection
                      id="biblioteca"
                      title="Biblioteca e movimento"
                      summary={`${COVER_SIZE_LABELS[settings.coverSize]} · ${DENSITY_LABELS[settings.density]} · ${ANIMATION_LABELS[settings.animationIntensity]}`}
                      open={Boolean(openSections.biblioteca)}
                      onToggle={() => toggleSection('biblioteca')}
                    >
                      <div className="space-y-1.5">
                        <span className="text-[11px]" style={{ color: 'var(--kt-text-muted)' }}>
                          Tamanho das capas
                        </span>
                        <SegmentedRow<CoverSize>
                          ariaLabel="Tamanho das capas"
                          value={settings.coverSize}
                          onChange={(coverSize) => onUpdateSettings({ ...settings, coverSize })}
                          options={[
                            { id: 'pequena', label: 'Pequena' },
                            { id: 'media', label: 'Média' },
                            { id: 'grande', label: 'Grande' },
                          ]}
                        />
                      </div>

                      <div className="space-y-1.5">
                        <span className="text-[11px]" style={{ color: 'var(--kt-text-muted)' }}>
                          Densidade
                        </span>
                        <SegmentedRow<UiDensity>
                          ariaLabel="Densidade da interface"
                          value={settings.density}
                          onChange={(density) => onUpdateSettings({ ...settings, density })}
                          options={[
                            { id: 'compacta', label: 'Compacta' },
                            { id: 'confortavel', label: 'Confortável' },
                          ]}
                        />
                      </div>

                      <div className="space-y-1.5">
                        <span className="text-[11px]" style={{ color: 'var(--kt-text-muted)' }}>
                          Animações
                        </span>
                        <SegmentedRow<AnimationIntensity>
                          ariaLabel="Intensidade das animações"
                          value={settings.animationIntensity}
                          onChange={(animationIntensity) =>
                            onUpdateSettings({ ...settings, animationIntensity })
                          }
                          options={[
                            { id: 'normal', label: 'Normal' },
                            { id: 'reduzida', label: 'Reduzida' },
                            { id: 'desativada', label: 'Desativada' },
                          ]}
                        />
                      </div>
                    </CollapsibleSection>
                  </div>
                </>
              )}

              {activeTab === 'leitura' && (
                <>
                  <section className="space-y-2">
                    <div className="text-xs font-medium" style={{ color: 'var(--kt-text-muted)' }}>
                      Aparência da página
                    </div>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      {PAGE_APPEARANCE_OPTIONS.map((opt) => {
                        const active = settings.pageAppearance.mode === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => updatePageAppearance({ mode: opt.id })}
                            aria-pressed={active}
                            className="kt-option flex items-center justify-center rounded-lg border px-2.5 py-2.5 text-xs font-semibold"
                            style={{
                              backgroundColor: opt.previewBg,
                              color: opt.previewInk,
                              borderColor: active ? 'var(--kt-accent)' : 'var(--kt-border)',
                              boxShadow: active ? '0 0 0 1px var(--kt-accent)' : 'none',
                            }}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </section>

                  <div
                    className="border-t pt-2"
                    style={{ borderColor: 'color-mix(in srgb, var(--kt-border) 80%, transparent)' }}
                  >
                    <SettingToggleRow
                      title="Preservar imagens no modo escuro"
                      description="Mantém cores originais de fotos e gráficos."
                      checked={settings.pageAppearance.preserveImagesInDark}
                      onChange={(preserveImagesInDark) =>
                        updatePageAppearance({ preserveImagesInDark })
                      }
                    />
                  </div>

                  <div>
                    <CollapsibleSection
                      id="imagemPdf"
                      title="Brilho e contraste"
                      summary={`${settings.pageAppearance.brightness}% · ${settings.pageAppearance.contrast}%`}
                      open={Boolean(openSections.imagemPdf)}
                      onToggle={() => toggleSection('imagemPdf')}
                    >
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() =>
                            updatePageAppearance({
                              brightness: DEFAULT_PAGE_APPEARANCE.brightness,
                              contrast: DEFAULT_PAGE_APPEARANCE.contrast,
                            })
                          }
                          className="flex items-center gap-1 rounded-md border border-transparent px-1.5 py-0.5 text-[11px] hover:underline"
                          style={{ color: 'var(--kt-text-muted)' }}
                        >
                          <RotateCcw size={11} />
                          <span>Restaurar 100%</span>
                        </button>
                      </div>
                      <label className="flex flex-col gap-1 text-xs">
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
                      <label className="flex flex-col gap-1 text-xs">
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
                    </CollapsibleSection>

                    <CollapsibleSection
                      id="barraLayout"
                      title="Disposição da barra de anotação"
                      summary={currentToolbarLayoutLabel}
                      open={Boolean(openSections.barraLayout)}
                      onToggle={() => toggleSection('barraLayout')}
                    >
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {ANNOTATION_TOOLBAR_LAYOUTS.map((opt) => {
                          const active = currentToolbarLayout === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              data-testid={`settings-toolbar-layout-${opt.id}`}
                              aria-pressed={active}
                              onClick={() =>
                                onUpdateSettings({
                                  ...settings,
                                  annotationToolbarLayout: opt.id,
                                })
                              }
                              className="kt-option flex flex-col gap-1.5 rounded-lg border p-2.5 text-left"
                              style={{
                                borderColor: active ? 'var(--kt-accent)' : 'var(--kt-border)',
                                backgroundColor: active
                                  ? 'var(--kt-accent-soft)'
                                  : 'var(--kt-surface-elevated)',
                              }}
                            >
                              <ToolbarLayoutPreviewSvg layout={opt.id} active={active} />
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-semibold">{opt.label}</span>
                                {active && (
                                  <Check size={13} style={{ color: 'var(--kt-accent)' }} />
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </CollapsibleSection>

                    <CollapsibleSection
                      id="barraItens"
                      title="Itens da barra do leitor"
                      summary={`${settings.toolbarItems.length}/${ALL_TOOLBAR_ITEMS.length}`}
                      open={Boolean(openSections.barraItens)}
                      onToggle={() => toggleSection('barraItens')}
                    >
                      {settings.toolbarItems.length < ALL_TOOLBAR_ITEMS.length && (
                        <div className="flex items-center justify-between gap-2 pb-1">
                          <span className="text-[11px]" style={{ color: 'var(--kt-text-muted)' }}>
                            {settings.toolbarItems.length === 0
                              ? 'Somente Sumário, Buscar e Leitura ficam visíveis.'
                              : 'Personalizado.'}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateSettings({
                                ...settings,
                                toolbarItems: ALL_TOOLBAR_ITEMS.map((item) => item.id),
                              })
                            }
                            className="flex items-center gap-1 rounded-md border border-transparent px-1.5 py-0.5 text-[11px] hover:underline"
                            style={{ color: 'var(--kt-text-muted)' }}
                          >
                            <RotateCcw size={11} />
                            <span>Restaurar padrão</span>
                          </button>
                        </div>
                      )}
                      <div className="divide-y" style={{ borderColor: 'var(--kt-border)' }}>
                        {ALL_TOOLBAR_ITEMS.map((item) => (
                          <SettingToggleRow
                            key={item.id}
                            title={item.label}
                            checked={settings.toolbarItems.includes(item.id)}
                            onChange={() => toggleToolbarItem(item.id)}
                          />
                        ))}
                      </div>
                    </CollapsibleSection>
                  </div>
                </>
              )}

              {activeTab === 'caneta' && (
                <>
                  <section className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium" style={{ color: 'var(--kt-text-muted)' }}>
                        Traço e salvamento
                      </span>
                      <button
                        type="button"
                        onClick={onOpenPenTest}
                        className="kt-btn flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium"
                        style={{
                          borderColor: 'var(--kt-border)',
                          backgroundColor: 'var(--kt-surface-elevated)',
                        }}
                      >
                        <PenTool size={11} strokeWidth={1.8} />
                        <span>Testar caneta</span>
                      </button>
                    </div>

                    <div className="space-y-1">
                      <span className="text-[11px]" style={{ color: 'var(--kt-text-muted)' }}>
                        Curva de pressão
                      </span>
                      <SegmentedRow<PressureCurveMode>
                        ariaLabel="Curva de pressão"
                        value={settings.penAndMargin.pressureCurve}
                        onChange={(pressureCurve) => updatePenAndMargin({ pressureCurve })}
                        options={[
                          { id: 'suave', label: 'Suave' },
                          { id: 'linear', label: 'Linear' },
                          { id: 'firme', label: 'Firme' },
                        ]}
                      />
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label className="flex flex-col gap-1 text-xs">
                        <div className="flex justify-between">
                          <span style={{ color: 'var(--kt-text-muted)' }}>Suavização</span>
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
                      <label className="flex flex-col gap-1 text-xs">
                        <div className="flex justify-between">
                          <span style={{ color: 'var(--kt-text-muted)' }}>Borracha</span>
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
                    </div>

                    <div className="space-y-0.5 pt-0.5">
                      <SettingToggleRow
                        title="Inclinação da caneta"
                        checked={settings.penAndMargin.useTilt}
                        onChange={(useTilt) => updatePenAndMargin({ useTilt })}
                      />
                      <SettingToggleRow
                        title="Rejeição de palma"
                        checked={settings.penAndMargin.palmRejection}
                        onChange={(palmRejection) => updatePenAndMargin({ palmRejection })}
                      />
                    </div>

                    <div className="space-y-2.5 pt-0.5">
                      <label className="flex items-center justify-between gap-4 text-xs">
                        <span className="text-[13px] font-medium">Botão lateral</span>
                        <select
                          value={settings.penAndMargin.barrelAction}
                          onChange={(e) =>
                            updatePenAndMargin({
                              barrelAction: e.target.value as PenBarrelAction,
                            })
                          }
                          className="rounded-md border px-2.5 py-1.5 text-xs"
                          style={{
                            backgroundColor: 'var(--kt-surface-elevated)',
                            borderColor: 'var(--kt-border)',
                            color: 'var(--kt-text)',
                          }}
                        >
                          <option value="radial">Menu radial</option>
                          <option value="eraser">Borracha temporária</option>
                          <option value="pan">Mover página</option>
                        </select>
                      </label>

                      <div className="space-y-1">
                        <span className="text-[11px]" style={{ color: 'var(--kt-text-muted)' }}>
                          Salvamento automático
                        </span>
                        <SegmentedRow
                          ariaLabel="Salvamento automático"
                          value={settings.penAndMargin.autoSaveInterval}
                          onChange={(autoSaveInterval) =>
                            updatePenAndMargin({ autoSaveInterval })
                          }
                          options={AUTO_SAVE_INTERVAL_OPTIONS.map((o) => ({
                            id: o.id,
                            label:
                              o.id === 'instant'
                                ? 'Imediato'
                                : o.label.replace('A cada ', ''),
                          }))}
                        />
                      </div>
                    </div>
                  </section>

                  <div>
                    <CollapsibleSection
                      id="margens"
                      title="Margens contínuas padrão"
                      summary={`${currentMarginLabel} · ${Math.round(settings.penAndMargin.defaultLeftMarginRatio * 100)}% / ${Math.round(settings.penAndMargin.defaultRightMarginRatio * 100)}%`}
                      open={Boolean(openSections.margens)}
                      onToggle={() => toggleSection('margens')}
                    >
                      <SegmentedRow<MarginPattern>
                        ariaLabel="Padrão das margens"
                        value={settings.penAndMargin.defaultMarginPattern}
                        onChange={(defaultMarginPattern) =>
                          updatePenAndMargin({ defaultMarginPattern })
                        }
                        options={MARGIN_PATTERN_OPTIONS}
                      />

                      <div className="flex flex-wrap items-center gap-1.5">
                        {MARGIN_BACKGROUND_PRESETS.map((preset) => {
                          const active =
                            settings.penAndMargin.defaultMarginBackgroundColor === preset.id;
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
                              data-surface-tint="true"
                              className="kt-option flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium"
                              style={{
                                borderColor: active ? 'var(--kt-accent)' : 'var(--kt-border)',
                                backgroundColor: active
                                  ? 'var(--kt-surface-elevated)'
                                  : 'transparent',
                              }}
                            >
                              {preset.swatch && (
                                <span
                                  className="h-2.5 w-2.5 rounded-full border"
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
                        {(() => {
                          const isCustomMarginBg = !MARGIN_BACKGROUND_PRESETS.some(
                            (preset) =>
                              preset.id.toLowerCase() ===
                              settings.penAndMargin.defaultMarginBackgroundColor.toLowerCase(),
                          );
                          return (
                            <label
                              aria-pressed={isCustomMarginBg}
                              className="kt-option flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium"
                              style={{
                                borderColor: isCustomMarginBg ? 'var(--kt-accent)' : 'var(--kt-border)',
                                backgroundColor: isCustomMarginBg
                                  ? 'var(--kt-surface-elevated)'
                                  : 'transparent',
                              }}
                            >
                              <input
                                type="color"
                                aria-label="Cor personalizada de fundo padrão das margens"
                                value={
                                  settings.penAndMargin.defaultMarginBackgroundColor.startsWith('#')
                                    ? settings.penAndMargin.defaultMarginBackgroundColor
                                    : '#1C1C20'
                                }
                                onChange={(e) =>
                                  updatePenAndMargin({
                                    defaultMarginBackgroundColor: e.target.value,
                                  })
                                }
                                className="h-3.5 w-4 cursor-pointer border-0 bg-transparent p-0"
                              />
                              <span>Outra</span>
                            </label>
                          );
                        })()}
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <label className="flex flex-col gap-1 text-xs">
                          <div className="flex justify-between">
                            <span style={{ color: 'var(--kt-text-muted)' }}>Esquerda</span>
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
                        <label className="flex flex-col gap-1 text-xs">
                          <div className="flex justify-between">
                            <span style={{ color: 'var(--kt-text-muted)' }}>Direita</span>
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
                    </CollapsibleSection>

                    <CollapsibleSection
                      id="ponteiro"
                      title="Ponteiro de desenho"
                      summary={`${currentCursorLabel} · ${settings.penAndMargin.cursor.size}px`}
                      open={Boolean(openSections.ponteiro)}
                      onToggle={() => toggleSection('ponteiro')}
                    >
                      <div className="grid grid-cols-2 gap-2">
                        <div
                          className="flex h-12 items-center justify-center rounded-lg border"
                          style={{ backgroundColor: '#FFFFFF', borderColor: 'var(--kt-border)' }}
                        >
                          <DrawingCursorSvg
                            cursorStyle={settings.penAndMargin.cursor.style}
                            size={Math.min(32, settings.penAndMargin.cursor.size)}
                            thickness={settings.penAndMargin.cursor.thickness}
                            fg={lightPreviewCursor.fg}
                            halo={lightPreviewCursor.halo}
                          />
                        </div>
                        <div
                          className="flex h-12 items-center justify-center rounded-lg border"
                          style={{ backgroundColor: '#1A1A1D', borderColor: 'var(--kt-border)' }}
                        >
                          <DrawingCursorSvg
                            cursorStyle={settings.penAndMargin.cursor.style}
                            size={Math.min(32, settings.penAndMargin.cursor.size)}
                            thickness={settings.penAndMargin.cursor.thickness}
                            fg={darkPreviewCursor.fg}
                            halo={darkPreviewCursor.halo}
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                        {DRAWING_CURSOR_STYLE_OPTIONS.map((opt) => {
                          const active = settings.penAndMargin.cursor.style === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => updateCursorSettings({ style: opt.id })}
                              aria-pressed={active}
                              data-surface-tint="true"
                              className="kt-option rounded-md border px-2 py-1.5 text-[11px] font-medium"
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

                      <div className="grid grid-cols-2 gap-3">
                        <label className="flex flex-col gap-1 text-xs">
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
                        <label className="flex flex-col gap-1 text-xs">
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
                              updateCursorSettings({ thickness: Number(e.target.value) })
                            }
                            className="accent-[var(--kt-accent)]"
                          />
                        </label>
                      </div>

                      <div className="flex items-center gap-2">
                        <div className="min-w-0 flex-1">
                          <SegmentedRow<DrawingCursorColorMode>
                            ariaLabel="Cor do ponteiro"
                            value={settings.penAndMargin.cursor.colorMode}
                            onChange={(colorMode) => updateCursorSettings({ colorMode })}
                            options={[
                              { id: 'auto', label: 'Auto' },
                              { id: 'accent', label: 'Destaque' },
                              { id: 'custom', label: 'Custom' },
                            ]}
                          />
                        </div>
                        {settings.penAndMargin.cursor.colorMode === 'custom' && (
                          <input
                            type="color"
                            aria-label="Cor personalizada do ponteiro"
                            value={settings.penAndMargin.cursor.customColor}
                            onChange={(e) =>
                              updateCursorSettings({ customColor: e.target.value })
                            }
                            className="h-7 w-9 shrink-0 cursor-pointer rounded border bg-transparent p-0"
                            style={{ borderColor: 'var(--kt-border)' }}
                          />
                        )}
                      </div>
                    </CollapsibleSection>

                    <CollapsibleSection
                      id="atalhos"
                      title="Atalhos de teclado"
                      summary="10 teclas"
                      open={Boolean(openSections.atalhos)}
                      onToggle={() => toggleSection('atalhos')}
                    >
                      <div className="flex items-center justify-between gap-2 pb-1">
                        <span className="text-[11px]" style={{ color: 'var(--kt-text-muted)' }}>
                          Pressione uma tecla no campo para substituir.
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setShortcutFeedback(null);
                            updatePenAndMargin({
                              shortcuts: createDefaultPenAndMarginSettings().shortcuts,
                            });
                          }}
                          className="flex shrink-0 items-center gap-1 rounded-md border border-transparent px-1.5 py-0.5 text-[11px] hover:underline"
                          style={{ color: 'var(--kt-text-muted)' }}
                        >
                          <RotateCcw size={11} />
                          <span>Restaurar padrões</span>
                        </button>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                        {(
                          Object.keys(SHORTCUT_LABELS) as Array<keyof AnnotationShortcuts>
                        ).map((key) => (
                          <label
                            key={key}
                            className="kt-option-row flex items-center justify-between gap-2 rounded-md px-2 py-1 text-xs"
                            style={{ backgroundColor: 'color-mix(in srgb, var(--kt-surface-elevated) 55%, transparent)' }}
                          >
                            <span className="truncate">{SHORTCUT_LABELS[key]}</span>
                            <input
                              type="text"
                              readOnly
                              data-testid={`shortcut-input-${key}`}
                              aria-label={`Atalho para ${SHORTCUT_LABELS[key]}`}
                              value={settings.penAndMargin.shortcuts[key].toUpperCase()}
                              onKeyDown={(e) => {
                                if (e.key === 'Tab' || e.key === 'Escape' || e.metaKey || e.ctrlKey || e.altKey) {
                                  return;
                                }
                                if (e.key.length === 1) {
                                  e.preventDefault();
                                  assignShortcutKey(key, e.key);
                                }
                              }}
                              className="h-6 w-7 shrink-0 cursor-pointer rounded border text-center font-mono-tabular text-[11px] font-semibold uppercase"
                              style={{
                                borderColor: 'var(--kt-border)',
                                backgroundColor: 'var(--kt-surface)',
                                color: 'var(--kt-text)',
                              }}
                            />
                          </label>
                        ))}
                      </div>
                      {shortcutFeedback && (
                        <p role="alert" className="text-[11px] text-amber-400">
                          {shortcutFeedback}
                        </p>
                      )}
                    </CollapsibleSection>
                  </div>
                </>
              )}

              {activeTab === 'dados' && (
                <div className="space-y-4 text-xs" data-testid="storage-settings-panel">
                  {/* Resumo limpo sem caixas pesadas */}
                  <section className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium" style={{ color: 'var(--kt-text-muted)' }}>
                        Armazenamento local
                      </span>
                      <div className="flex items-center gap-1.5">
                        {onOpenBackupModal && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                onClose();
                                onOpenBackupModal('backup');
                              }}
                              className="kt-btn flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium"
                              style={{
                                borderColor: 'var(--kt-border)',
                                backgroundColor: 'var(--kt-surface-elevated)',
                              }}
                            >
                              <Archive size={12} />
                              <span>Backup</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                onClose();
                                onOpenBackupModal('restore');
                              }}
                              className="kt-btn rounded-md border px-2.5 py-1 text-[11px] font-medium"
                              style={{
                                borderColor: 'var(--kt-border)',
                                backgroundColor: 'var(--kt-surface-elevated)',
                              }}
                            >
                              Restaurar
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => void loadStorageStats()}
                          disabled={isLoadingStorage}
                          title="Atualizar uso"
                          aria-label="Atualizar uso de armazenamento"
                          className="kt-btn flex h-7 w-7 items-center justify-center rounded-md border"
                          style={{
                            borderColor: 'var(--kt-border)',
                            backgroundColor: 'var(--kt-surface-elevated)',
                          }}
                        >
                          <RefreshCw
                            size={12}
                            className={isLoadingStorage ? 'animate-spin' : ''}
                          />
                        </button>
                      </div>
                    </div>

                    {storageReport && (
                      <div
                        className="grid grid-cols-2 gap-x-4 gap-y-2 border-y py-3 sm:grid-cols-4"
                        style={{ borderColor: 'color-mix(in srgb, var(--kt-border) 80%, transparent)' }}
                      >
                        <div>
                          <div className="text-[11px]" style={{ color: 'var(--kt-text-muted)' }}>
                            Dados
                          </div>
                          <div className="mt-0.5 font-mono-tabular text-sm font-semibold">
                            {formatBytesPtBr(storageReport.userDataTotalBytes)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px]" style={{ color: 'var(--kt-text-muted)' }}>
                            Índice
                          </div>
                          <div className="mt-0.5 font-mono-tabular text-sm font-semibold">
                            {formatBytesPtBr(storageReport.searchIndexTotalBytes)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px]" style={{ color: 'var(--kt-text-muted)' }}>
                            Cache
                          </div>
                          <div className="mt-0.5 font-mono-tabular text-sm font-semibold">
                            {formatBytesPtBr(storageReport.cacheStorageBytes)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px]" style={{ color: 'var(--kt-text-muted)' }}>
                            Uso / Cota
                          </div>
                          <div className="mt-0.5 font-mono-tabular text-sm font-semibold">
                            {storageReport.usageBytes !== null
                              ? formatBytesPtBr(storageReport.usageBytes)
                              : '—'}
                          </div>
                          {storageReport.quotaBytes !== null && (
                            <div
                              className="font-mono-tabular text-[10px]"
                              style={{ color: 'var(--kt-text-muted)' }}
                            >
                              de {formatBytesPtBr(storageReport.quotaBytes)}
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium">Persistência do navegador</div>
                        <div
                          data-testid="storage-persisted-badge"
                          className="text-[11px]"
                          style={{
                            color: storageReport?.persisted
                              ? 'var(--kt-accent)'
                              : 'var(--kt-text-muted)',
                          }}
                        >
                          {storageReport?.persisted === true
                            ? 'Concedida'
                            : storageReport?.persisted === false
                              ? 'Não concedida'
                              : 'Verificando...'}
                        </div>
                      </div>
                      {storageReport?.persisted === false && (
                        <button
                          type="button"
                          data-testid="request-persistent-storage-btn"
                          onClick={async () => {
                            const granted = await requestPersistentStorage();
                            setCacheNotice(
                              granted
                                ? 'Armazenamento persistente concedido.'
                                : 'Modo padrão mantido pelo navegador.',
                            );
                            await loadStorageStats();
                          }}
                          className="kt-btn shrink-0 rounded-md border px-2.5 py-1 text-[11px] font-medium"
                          style={{
                            borderColor: 'var(--kt-accent)',
                            backgroundColor: 'var(--kt-surface-elevated)',
                          }}
                        >
                          Solicitar
                        </button>
                      )}
                    </div>

                    {cacheNotice && (
                      <div
                        role="status"
                        data-testid="clear-cache-notice"
                        className="rounded-md border px-3 py-2 text-[11px]"
                        style={{
                          borderColor: 'var(--kt-accent)',
                          backgroundColor: 'var(--kt-accent-soft)',
                        }}
                      >
                        {cacheNotice}
                      </div>
                    )}
                  </section>

                  <div>
                    <CollapsibleSection
                      id="usoLivros"
                      title="Uso por livro"
                      summary={`${storageReport?.books.length ?? books.length} ${
                        (storageReport?.books.length ?? books.length) === 1 ? 'livro' : 'livros'
                      }`}
                      open={Boolean(openSections.usoLivros)}
                      onToggle={() => toggleSection('usoLivros')}
                    >
                      {!storageReport || storageReport.books.length === 0 ? (
                        <p className="text-[11px]" style={{ color: 'var(--kt-text-muted)' }}>
                          Nenhum livro importado.
                        </p>
                      ) : (
                        <div
                          className="overflow-x-auto rounded-lg border"
                          style={{ borderColor: 'var(--kt-border)' }}
                        >
                          <table className="w-full text-left text-[11px]">
                            <thead>
                              <tr
                                className="border-b"
                                style={{
                                  borderColor: 'var(--kt-border)',
                                  color: 'var(--kt-text-muted)',
                                }}
                              >
                                <th className="px-2.5 py-1.5 font-medium">Livro</th>
                                <th className="px-2.5 py-1.5 text-right font-medium">PDF</th>
                                <th className="px-2.5 py-1.5 text-right font-medium">Anot.</th>
                                <th className="px-2.5 py-1.5 text-right font-medium">Total</th>
                              </tr>
                            </thead>
                            <tbody>
                              {storageReport.books.map((row) => (
                                <tr
                                  key={row.contentHash}
                                  data-testid={`storage-book-row-${row.contentHash}`}
                                  className="kt-table-row border-b last:border-b-0"
                                  style={{ borderColor: 'var(--kt-border)' }}
                                >
                                  <td className="max-w-[180px] truncate px-2.5 py-1.5 font-medium">
                                    {row.title}
                                  </td>
                                  <td className="px-2.5 py-1.5 text-right font-mono-tabular">
                                    {row.storageMode === 'fs-handle' && row.pdfBytes === 0
                                      ? 'Disco'
                                      : formatBytesPtBr(row.pdfBytes)}
                                  </td>
                                  <td className="px-2.5 py-1.5 text-right font-mono-tabular">
                                    {formatBytesPtBr(row.annotationsBytes + row.assetsBytes)}
                                  </td>
                                  <td className="px-2.5 py-1.5 text-right font-mono-tabular font-semibold">
                                    {formatBytesPtBr(row.totalBytes)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </CollapsibleSection>

                    <CollapsibleSection
                      id="cacheOffline"
                      title="Modo offline e cache"
                      summary={pwaStatus.offlineReady || pwaStatus.registered ? 'Ativo' : 'Padrão'}
                      open={Boolean(openSections.cacheOffline)}
                      onToggle={() => toggleSection('cacheOffline')}
                    >
                      <p
                        data-testid="pwa-offline-status"
                        className="text-[11px] leading-relaxed"
                        style={{ color: 'var(--kt-text-muted)' }}
                      >
                        {pwaStatus.offlineReady || pwaStatus.registered
                          ? 'Pronto para abrir sem internet após o primeiro carregamento.'
                          : 'Modo offline disponível em produção.'}
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        {pwaStatus.needRefresh && (
                          <button
                            type="button"
                            onClick={() => void applyPendingPwaUpdate()}
                            className="kt-btn-primary rounded-md px-2.5 py-1 text-[11px] font-semibold"
                            style={{
                              backgroundColor: 'var(--kt-accent)',
                              color: 'var(--kt-accent-contrast)',
                            }}
                          >
                            Atualizar cache
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isClearingCache}
                          data-testid="clear-cache-btn"
                          onClick={async () => {
                            setIsClearingCache(true);
                            try {
                              const res = await clearRuntimeCachePreservingUserData();
                              await searchIndexer.refreshBookStats(books);
                              await loadStorageStats();
                              setCacheNotice(
                                `Cache limpo: ${res.clearedCachesCount} bloco(s) e ${res.clearedSearchIndexPages} pág(s). liberadas.`,
                              );
                            } finally {
                              setIsClearingCache(false);
                            }
                          }}
                          className="kt-btn flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium"
                          style={{
                            borderColor: 'var(--kt-border)',
                            backgroundColor: 'var(--kt-surface-elevated)',
                          }}
                        >
                          <Trash2 size={12} />
                          <span>{isClearingCache ? 'Limpando...' : 'Limpar cache e índice'}</span>
                        </button>
                      </div>
                    </CollapsibleSection>

                    <CollapsibleSection
                      id="diagnostico"
                      title="Diagnóstico local"
                      summary={`${diagEntries.length} ${diagEntries.length === 1 ? 'evento' : 'eventos'}`}
                      open={Boolean(openSections.diagnostico)}
                      onToggle={() => toggleSection('diagnostico')}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        {session ? (
                          <span className="text-[11px]" style={{ color: 'var(--kt-text-muted)' }}>
                            {session.view === 'reader' ? 'Leitor' : 'Biblioteca'} ·{' '}
                            {session.tabs.length} aba(s)
                          </span>
                        ) : (
                          <span />
                        )}
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              const text = formatDiagnosticReport({ session });
                              if (!navigator.clipboard?.writeText) {
                                setCopiedDiag('error');
                                window.setTimeout(() => setCopiedDiag('idle'), 2500);
                                return;
                              }
                              void navigator.clipboard
                                .writeText(text)
                                .then(() => {
                                  setCopiedDiag('ok');
                                  window.setTimeout(() => setCopiedDiag('idle'), 2500);
                                })
                                .catch(() => {
                                  setCopiedDiag('error');
                                  window.setTimeout(() => setCopiedDiag('idle'), 2500);
                                });
                            }}
                            className="kt-btn flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium"
                            style={{
                              borderColor: 'var(--kt-border)',
                              backgroundColor: 'var(--kt-surface-elevated)',
                            }}
                          >
                            {copiedDiag === 'ok' ? <Check size={11} /> : <Copy size={11} />}
                            <span>
                              {copiedDiag === 'ok'
                                ? 'Copiado'
                                : copiedDiag === 'error'
                                  ? 'Falha ao copiar'
                                  : 'Copiar'}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              clearDiagnostics();
                              setDiagVersion((v) => v + 1);
                            }}
                            className="kt-btn flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium"
                            style={{
                              borderColor: 'var(--kt-border)',
                              color: 'var(--kt-text-muted)',
                            }}
                          >
                            <Trash2 size={11} />
                            <span>Limpar</span>
                          </button>
                        </div>
                      </div>

                      {diagEntries.length === 0 ? (
                        <p className="text-[11px]" style={{ color: 'var(--kt-text-muted)' }}>
                          Nenhum erro registrado neste dispositivo.
                        </p>
                      ) : (
                        <div className="space-y-1.5">
                          {diagEntries.map((entry) => (
                            <div
                              key={entry.id}
                              className="rounded-md border px-2.5 py-1.5 text-[11px]"
                              style={{
                                borderColor: 'var(--kt-border)',
                                backgroundColor: 'var(--kt-surface-elevated)',
                              }}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-mono font-semibold">{entry.kind}</span>
                                <span
                                  className="font-mono text-[10px]"
                                  style={{ color: 'var(--kt-text-muted)' }}
                                >
                                  {new Date(entry.timestamp).toLocaleString('pt-BR')}
                                </span>
                              </div>
                              <p className="mt-0.5 break-words">{entry.message}</p>
                            </div>
                          ))}
                        </div>
                      )}
                    </CollapsibleSection>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
