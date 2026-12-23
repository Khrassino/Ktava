import React, { useState } from 'react';
import { Trash2, X } from 'lucide-react';
import {
  deriveDefaultLabelCode,
  ORGANIZER_KINDS,
  ORGANIZER_PALETTES,
  ORGANIZER_TEXTURES,
  resolveOrganizerKind,
  resolveOrganizerTexture,
} from '../core/organizerStyle';
import type {
  AnimationIntensity,
  BookRecord,
  CollectionRecord,
  OrganizerKind,
  OrganizerPaletteId,
  OrganizerTexture,
} from '../types/ktava';
import { OrganizerCard } from './OrganizerCard';

interface OrganizerModalProps {
  mode: 'create' | 'edit';
  initialCollection?: CollectionRecord | null;
  previewBooks?: BookRecord[];
  animationIntensity?: AnimationIntensity;
  onClose: () => void;
  onSave: (data: {
    name: string;
    kind: OrganizerKind;
    palette: OrganizerPaletteId;
    texture: OrganizerTexture;
    labelCode?: string;
  }) => Promise<void> | void;
  onDelete?: (collectionId: string) => Promise<void> | void;
}

export const OrganizerModal: React.FC<OrganizerModalProps> = ({
  mode,
  initialCollection,
  previewBooks = [],
  animationIntensity = 'normal',
  onClose,
  onSave,
  onDelete,
}) => {
  const [name, setName] = useState(initialCollection?.name ?? '');
  const [kind, setKind] = useState<OrganizerKind>(
    resolveOrganizerKind(initialCollection?.kind),
  );
  const [palette, setPalette] = useState<OrganizerPaletteId>(
    initialCollection?.palette ?? 'kraft',
  );
  const [texture, setTexture] = useState<OrganizerTexture>(
    resolveOrganizerTexture(initialCollection?.texture),
  );
  const [labelCode, setLabelCode] = useState(initialCollection?.labelCode ?? '');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const previewRecord: CollectionRecord = {
    id: initialCollection?.id ?? 'preview',
    name: name.trim() || 'Nova coleção',
    createdAt: initialCollection?.createdAt ?? Date.now(),
    kind,
    palette,
    texture,
    labelCode: labelCode.trim() || undefined,
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    setIsSubmitting(true);
    try {
      await onSave({
        name: trimmed,
        kind,
        palette,
        texture,
        labelCode: labelCode.trim() || undefined,
      });
      onClose();
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={mode === 'create' ? 'Novo organizador' : 'Personalizar organizador'}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        onSubmit={handleSubmit}
        data-testid="organizer-modal"
        className="kt-modal-panel flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border shadow-2xl"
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
          <h2 className="font-display text-base font-semibold">
            {mode === 'create' ? 'Novo organizador' : 'Personalizar organizador'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="kt-btn flex h-8 w-8 items-center justify-center rounded-lg border border-transparent"
            style={{ color: 'var(--kt-text-muted)' }}
          >
            <X size={16} />
          </button>
        </div>

        <div className="grid flex-1 gap-6 overflow-y-auto p-5 md:grid-cols-[220px_1fr]">
          {/* Pré-visualização ao vivo */}
          <div className="flex flex-col items-center justify-center rounded-xl border p-4"
            style={{
              backgroundColor: 'var(--kt-bg)',
              borderColor: 'var(--kt-border)',
            }}
          >
            <div className="w-[170px]">
              <OrganizerCard
                collection={previewRecord}
                books={previewBooks}
                size="sm"
                animationIntensity={animationIntensity}
              />
            </div>
            <span
              className="mt-2 text-center text-[11px]"
              style={{ color: 'var(--kt-text-muted)' }}
            >
              Passe o mouse para testar a abertura
            </span>
          </div>

          {/* Controles de personalização */}
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-[1fr_110px]">
              <label className="space-y-1.5">
                <span className="text-xs font-medium">Nome</span>
                <input
                  type="text"
                  autoFocus
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ex: Matemática, Leitura 2026..."
                  aria-label="Nome do organizador"
                  className="w-full rounded-lg border px-3 py-2 text-sm outline-none focus:border-[var(--kt-accent)]"
                  style={{
                    backgroundColor: 'var(--kt-surface-elevated)',
                    borderColor: 'var(--kt-border)',
                    color: 'var(--kt-text)',
                  }}
                />
              </label>

              <label className="space-y-1.5">
                <span className="text-xs font-medium">Sigla</span>
                <input
                  type="text"
                  maxLength={6}
                  value={labelCode}
                  onChange={(e) => setLabelCode(e.target.value.toUpperCase())}
                  placeholder={deriveDefaultLabelCode(name || 'GRP')}
                  aria-label="Sigla da etiqueta"
                  className="w-full rounded-lg border px-3 py-2 font-mono text-sm uppercase outline-none focus:border-[var(--kt-accent)]"
                  style={{
                    backgroundColor: 'var(--kt-surface-elevated)',
                    borderColor: 'var(--kt-border)',
                    color: 'var(--kt-text)',
                  }}
                />
              </label>
            </div>

            {/* Formato: Pasta, Caixa ou Box */}
            <div className="space-y-1.5">
              <span className="text-xs font-medium">Formato</span>
              <div className="grid grid-cols-3 gap-2">
                {ORGANIZER_KINDS.map((opt) => {
                  const active = kind === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      data-testid={`organizer-kind-${opt.id}`}
                      onClick={() => setKind(opt.id)}
                      aria-pressed={active}
                      className="kt-option flex flex-col items-start rounded-xl border p-2.5 text-left"
                      style={{
                        borderColor: active ? 'var(--kt-accent)' : 'var(--kt-border)',
                        backgroundColor: active
                          ? 'color-mix(in srgb, var(--kt-accent) 12%, var(--kt-surface-elevated))'
                          : 'var(--kt-surface-elevated)',
                      }}
                    >
                      <span className="text-xs font-semibold">{opt.label}</span>
                      <span
                        className="mt-0.5 text-[10px] leading-snug"
                        style={{ color: 'var(--kt-text-muted)' }}
                      >
                        {opt.id === 'pasta'
                          ? 'Aba superior'
                          : opt.id === 'caixa'
                            ? 'Tampa móvel'
                            : 'Lombadas à vista'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Paleta de escritório */}
            <div className="space-y-1.5">
              <span className="text-xs font-medium">Cor / Material</span>
              <div className="grid grid-cols-4 gap-2">
                {ORGANIZER_PALETTES.map((p) => {
                  const active = palette === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      data-testid={`organizer-palette-${p.id}`}
                      onClick={() => setPalette(p.id)}
                      aria-pressed={active}
                      className="kt-option flex items-center gap-2 rounded-lg border px-2 py-1.5 text-left text-[11px] font-medium"
                      style={{
                        borderColor: active ? 'var(--kt-accent)' : 'var(--kt-border)',
                        backgroundColor: active
                          ? 'var(--kt-surface-elevated)'
                          : 'transparent',
                      }}
                    >
                      <span
                        className="h-4 w-4 shrink-0 rounded-full border border-black/25"
                        style={{ backgroundColor: p.base }}
                      />
                      <span className="truncate">{p.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Textura */}
            <div className="space-y-1.5">
              <span className="text-xs font-medium">Acabamento</span>
              <div className="grid grid-cols-3 gap-2">
                {ORGANIZER_TEXTURES.map((t) => {
                  const active = texture === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setTexture(t.id)}
                      aria-pressed={active}
                      className="kt-option rounded-lg border px-2.5 py-1.5 text-xs font-medium"
                      style={{
                        borderColor: active ? 'var(--kt-accent)' : 'var(--kt-border)',
                        backgroundColor: active
                          ? 'color-mix(in srgb, var(--kt-accent) 12%, var(--kt-surface-elevated))'
                          : 'transparent',
                      }}
                    >
                      {t.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        <div
          className="flex flex-wrap items-center justify-between gap-2 border-t px-5 py-3.5"
          style={{ borderColor: 'var(--kt-border)' }}
        >
          {mode === 'edit' && initialCollection && onDelete ? (
            <button
              type="button"
              onClick={() => {
                void onDelete(initialCollection.id);
                onClose();
              }}
              className="kt-btn flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium text-red-400"
              style={{
                borderColor: 'var(--kt-border)',
                backgroundColor: 'var(--kt-surface-elevated)',
              }}
            >
              <Trash2 size={13} />
              <span>Apagar</span>
            </button>
          ) : (
            <span />
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="kt-btn rounded-lg border px-3.5 py-1.5 text-xs font-medium"
              style={{ borderColor: 'var(--kt-border)' }}
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={!name.trim() || isSubmitting}
              className="kt-btn-primary rounded-lg px-4 py-1.5 text-xs font-semibold disabled:opacity-50"
              style={{
                backgroundColor: 'var(--kt-accent)',
                color: 'var(--kt-accent-contrast)',
              }}
            >
              {mode === 'create' ? 'Criar organizador' : 'Salvar alterações'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
