import React from 'react';
import type { AnnotationToolbarLayout } from '../types/ktava';

interface ToolbarLayoutPreviewSvgProps {
  layout: AnnotationToolbarLayout;
  active?: boolean;
}

export const ToolbarLayoutPreviewSvg: React.FC<ToolbarLayoutPreviewSvgProps> = ({
  layout,
  active = false,
}) => {
  const accent = active ? 'var(--kt-accent)' : 'var(--kt-text-muted)';
  const accentSoft = active
    ? 'color-mix(in srgb, var(--kt-accent) 26%, transparent)'
    : 'color-mix(in srgb, var(--kt-text) 10%, transparent)';
  const frameBg = 'var(--kt-bg)';
  const barBg = 'var(--kt-surface-elevated)';
  const border = active ? 'var(--kt-accent)' : 'var(--kt-border)';
  const muted = 'color-mix(in srgb, var(--kt-text-muted) 45%, transparent)';
  const pageBg = 'color-mix(in srgb, var(--kt-text) 8%, var(--kt-surface))';

  return (
    <svg
      viewBox="0 0 120 66"
      className="h-auto w-full rounded-md"
      aria-hidden="true"
      style={{
        backgroundColor: frameBg,
        border: `1px solid ${border}`,
      }}
    >
      {/* Barra superior do leitor (presente em todos os layouts) */}
      <rect x="4" y="4" width="112" height="9" rx="2" fill={barBg} />
      <rect x="8" y="7" width="16" height="3" rx="1" fill={muted} />
      <rect x="44" y="7" width="24" height="3" rx="1" fill={muted} />
      <rect x="94" y="7" width="18" height="3" rx="1" fill={muted} />

      {layout === 'classica' && (
        <>
          <rect x="4" y="16" width="112" height="10" rx="2" fill={barBg} />
          <rect x="7" y="19" width="7" height="4" rx="1" fill={accent} />
          <rect x="16" y="19" width="7" height="4" rx="1" fill={accentSoft} />
          <rect x="25" y="19" width="7" height="4" rx="1" fill={accentSoft} />
          <rect x="36" y="19" width="14" height="4" rx="1" fill={muted} />
          <rect x="53" y="19" width="20" height="4" rx="1" fill={muted} />
          <rect x="76" y="19" width="14" height="4" rx="1" fill={muted} />
          <rect x="97" y="19" width="15" height="4" rx="1" fill={muted} />
          {/* Área da página */}
          <rect x="28" y="30" width="64" height="32" rx="2" fill={pageBg} />
          <rect x="36" y="38" width="48" height="3" rx="1" fill={muted} />
          <rect x="36" y="44" width="38" height="2.5" rx="1" fill={muted} />
          <rect x="36" y="50" width="44" height="2.5" rx="1" fill={muted} />
        </>
      )}

      {layout === 'organizada' && (
        <>
          <rect x="4" y="16" width="112" height="10" rx="2" fill={barBg} />
          {/* Grupo 1 */}
          <rect x="7" y="19" width="5" height="4" rx="1" fill={accent} />
          <rect x="14" y="19" width="5" height="4" rx="1" fill={accentSoft} />
          <rect x="21" y="19" width="7" height="4" rx="1" fill={muted} />
          <line x1="31" y1="18.5" x2="31" y2="23.5" stroke={muted} strokeWidth="0.8" />
          {/* Grupo 2 */}
          <rect x="34" y="19" width="18" height="4" rx="1" fill={muted} />
          <line x1="55" y1="18.5" x2="55" y2="23.5" stroke={muted} strokeWidth="0.8" />
          {/* Grupo 3 (Undo/Redo) */}
          <rect x="58" y="19" width="9" height="4" rx="1" fill={muted} />
          <line x1="70" y1="18.5" x2="70" y2="23.5" stroke={muted} strokeWidth="0.8" />
          {/* Grupo 4 (Cor + Espessura) */}
          <circle cx="76" cy="21" r="2" fill={accent} />
          <circle cx="82" cy="21" r="2" fill="#EAB308" opacity="0.8" />
          <circle cx="88" cy="21" r="2" fill="#3B82F6" opacity="0.8" />
          <rect x="94" y="19" width="18" height="4" rx="1" fill={muted} />
          {/* Área da página */}
          <rect x="28" y="30" width="64" height="32" rx="2" fill={pageBg} />
          <rect x="36" y="38" width="48" height="3" rx="1" fill={muted} />
          <rect x="36" y="44" width="38" height="2.5" rx="1" fill={muted} />
          <rect x="36" y="50" width="44" height="2.5" rx="1" fill={muted} />
        </>
      )}

      {layout === 'minimalista' && (
        <>
          {/* Faixa central compacta */}
          <rect x="24" y="16" width="72" height="9" rx="2.5" fill={barBg} />
          <rect x="28" y="18.5" width="5" height="4" rx="1" fill={accent} />
          <rect x="35" y="18.5" width="5" height="4" rx="1" fill={accentSoft} />
          <rect x="42" y="18.5" width="7" height="4" rx="1" fill={muted} />
          <line x1="52" y1="18" x2="52" y2="23" stroke={muted} strokeWidth="0.8" />
          <rect x="55" y="18.5" width="16" height="4" rx="1" fill={muted} />
          <line x1="74" y1="18" x2="74" y2="23" stroke={muted} strokeWidth="0.8" />
          <rect x="77" y="18.5" width="14" height="4" rx="1" fill={accentSoft} />
          {/* Mais espaço vertical para leitura */}
          <rect x="26" y="29" width="68" height="33" rx="2" fill={pageBg} />
          <rect x="34" y="37" width="52" height="3" rx="1" fill={muted} />
          <rect x="34" y="43" width="42" height="2.5" rx="1" fill={muted} />
          <rect x="34" y="49" width="48" height="2.5" rx="1" fill={muted} />
          <rect x="34" y="55" width="32" height="2.5" rx="1" fill={muted} />
        </>
      )}

      {layout === 'contextual' && (
        <>
          {/* Área da página ocupando toda altura */}
          <rect x="32" y="17" width="64" height="45" rx="2" fill={pageBg} />
          <rect x="40" y="35" width="48" height="3" rx="1" fill={muted} />
          <rect x="40" y="41" width="36" height="2.5" rx="1" fill={muted} />
          <rect x="40" y="47" width="44" height="2.5" rx="1" fill={muted} />
          <rect x="40" y="53" width="28" height="2.5" rx="1" fill={muted} />
          {/* Dock lateral esquerdo */}
          <rect x="4" y="16" width="18" height="46" rx="3" fill={barBg} stroke={border} strokeWidth="0.7" />
          <rect x="7" y="19" width="12" height="4" rx="1" fill={accent} />
          <rect x="7" y="26" width="12" height="3.5" rx="1" fill={accentSoft} />
          <rect x="7" y="32" width="12" height="3.5" rx="1" fill={muted} />
          <rect x="7" y="38" width="12" height="3.5" rx="1" fill={muted} />
          <rect x="7" y="44" width="12" height="3.5" rx="1" fill={muted} />
          <rect x="7" y="54" width="12" height="4" rx="1" fill={muted} />
          {/* Pílula contextual flutuante */}
          <rect
            x="38"
            y="19"
            width="52"
            height="10"
            rx="3.5"
            fill={barBg}
            stroke={border}
            strokeWidth="0.8"
          />
          <circle cx="44" cy="24" r="2" fill={accent} />
          <circle cx="50" cy="24" r="2" fill="#EAB308" opacity="0.85" />
          <circle cx="56" cy="24" r="2" fill="#3B82F6" opacity="0.85" />
          <line x1="61" y1="21.5" x2="61" y2="26.5" stroke={muted} strokeWidth="0.8" />
          <rect x="65" y="22.5" width="14" height="3" rx="1" fill={muted} />
          <rect x="82" y="22.5" width="4" height="3" rx="0.8" fill={muted} />
        </>
      )}
    </svg>
  );
};
