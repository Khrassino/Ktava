import React from 'react';
import type { DrawingCursorStyle } from '../types/ktava';

interface DrawingCursorSvgProps {
  cursorStyle: DrawingCursorStyle;
  size: number;
  thickness: number;
  fg: string;
  halo: string;
  className?: string;
  haloGroupRef?: React.RefObject<SVGGElement | null>;
  fgGroupRef?: React.RefObject<SVGGElement | null>;
}

export const DRAWING_CURSOR_STYLE_OPTIONS: Array<{
  id: DrawingCursorStyle;
  label: string;
}> = [
  { id: 'dot', label: 'Ponto' },
  { id: 'dot-ring', label: 'Ponto + círculo' },
  { id: 'crosshair', label: 'Cruz' },
  { id: 'dot-crosshair', label: 'Ponto + cruz' },
  { id: 'x-mark', label: 'X' },
  { id: 'ring', label: 'Círculo' },
];

export const DrawingCursorSvg: React.FC<DrawingCursorSvgProps> = ({
  cursorStyle,
  size,
  thickness,
  fg,
  halo,
  className,
  haloGroupRef,
  fgGroupRef,
}) => {
  const clampedSize = Math.max(8, Math.min(44, size));
  const clampedThickness = Math.max(1, Math.min(4, thickness));
  const pad = Math.ceil(clampedThickness + 4);
  const boxSize = clampedSize + pad * 2;
  const half = boxSize / 2;
  const r = Math.max(3, clampedSize / 2 - clampedThickness * 0.5);
  const dotRadius = Math.max(1.5, Math.min(5, clampedThickness * 1.1 + clampedSize * 0.04));
  const gap = Math.max(3, dotRadius + 2.5);
  const arm = clampedSize / 2;
  const diag = (clampedSize * 0.36);

  const renderShapes = (isHalo: boolean) => {
    const sw = isHalo ? clampedThickness + 2 : clampedThickness;
    const dr = isHalo ? dotRadius + 1 : dotRadius;

    switch (cursorStyle) {
      case 'dot':
        return <circle cx={half} cy={half} r={dr} fill="currentColor" />;

      case 'ring':
        return (
          <circle
            cx={half}
            cy={half}
            r={r}
            fill="none"
            stroke="currentColor"
            strokeWidth={sw}
          />
        );

      case 'dot-ring':
        return (
          <>
            <circle
              cx={half}
              cy={half}
              r={r}
              fill="none"
              stroke="currentColor"
              strokeWidth={sw}
            />
            <circle cx={half} cy={half} r={dr} fill="currentColor" />
          </>
        );

      case 'crosshair':
        return (
          <>
            <line
              x1={half - arm}
              y1={half}
              x2={half + arm}
              y2={half}
              stroke="currentColor"
              strokeWidth={sw}
              strokeLinecap="round"
            />
            <line
              x1={half}
              y1={half - arm}
              x2={half}
              y2={half + arm}
              stroke="currentColor"
              strokeWidth={sw}
              strokeLinecap="round"
            />
          </>
        );

      case 'dot-crosshair':
        return (
          <>
            <line
              x1={half - arm}
              y1={half}
              x2={half - gap}
              y2={half}
              stroke="currentColor"
              strokeWidth={sw}
              strokeLinecap="round"
            />
            <line
              x1={half + gap}
              y1={half}
              x2={half + arm}
              y2={half}
              stroke="currentColor"
              strokeWidth={sw}
              strokeLinecap="round"
            />
            <line
              x1={half}
              y1={half - arm}
              x2={half}
              y2={half - gap}
              stroke="currentColor"
              strokeWidth={sw}
              strokeLinecap="round"
            />
            <line
              x1={half}
              y1={half + gap}
              x2={half}
              y2={half + arm}
              stroke="currentColor"
              strokeWidth={sw}
              strokeLinecap="round"
            />
            <circle cx={half} cy={half} r={dr} fill="currentColor" />
          </>
        );

      case 'x-mark':
        return (
          <>
            <line
              x1={half - diag}
              y1={half - diag}
              x2={half + diag}
              y2={half + diag}
              stroke="currentColor"
              strokeWidth={sw}
              strokeLinecap="round"
            />
            <line
              x1={half + diag}
              y1={half - diag}
              x2={half - diag}
              y2={half + diag}
              stroke="currentColor"
              strokeWidth={sw}
              strokeLinecap="round"
            />
          </>
        );
    }
  };

  return (
    <svg
      width={boxSize}
      height={boxSize}
      viewBox={`0 0 ${boxSize} ${boxSize}`}
      className={className}
      style={{ overflow: 'visible' }}
      aria-hidden="true"
    >
      <g ref={haloGroupRef} style={{ color: halo }}>
        {renderShapes(true)}
      </g>
      <g ref={fgGroupRef} style={{ color: fg }}>
        {renderShapes(false)}
      </g>
    </svg>
  );
};
