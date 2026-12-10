import React from 'react';
import type { DrawingCursorStyle } from '../types/ktava';

interface DrawingCursorSvgProps {
  cursorStyle: DrawingCursorStyle;
  size: number;
  thickness: number;
  fg: string;
  halo: string;
  variant?: 'drawing' | 'eraser';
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

export function computeDashedCircleArray(radius: number): string {
  const safeR = Math.max(3, radius);
  const circumference = 2 * Math.PI * safeR;
  const dashCount = Math.max(6, Math.round(circumference / 9));
  const step = circumference / dashCount;
  const dash = Math.max(1.5, step * 0.56);
  const gap = Math.max(1.5, step * 0.44);
  return `${dash.toFixed(2)} ${gap.toFixed(2)}`;
}

export const DrawingCursorSvg: React.FC<DrawingCursorSvgProps> = ({
  cursorStyle,
  size,
  thickness,
  fg,
  halo,
  variant = 'drawing',
  className,
  haloGroupRef,
  fgGroupRef,
}) => {
  const maxSize = variant === 'eraser' ? 96 : 44;
  const clampedSize = Math.max(8, Math.min(maxSize, size));
  const clampedThickness = Math.max(
    1,
    Math.min(variant === 'eraser' ? 2.5 : 4, thickness),
  );
  const pad = Math.ceil(clampedThickness + 4);
  const boxSize = clampedSize + pad * 2;
  const half = boxSize / 2;
  const r = Math.max(3, clampedSize / 2 - clampedThickness * 0.5);
  const dotRadius = Math.max(1.5, Math.min(5, clampedThickness * 1.1 + clampedSize * 0.04));
  const gap = Math.max(3, dotRadius + 2.5);
  const arm = clampedSize / 2;
  const diag = clampedSize * 0.36;
  const eraserDashArray = computeDashedCircleArray(r);

  const renderShapes = (isHalo: boolean) => {
    const sw = isHalo ? clampedThickness + 2 : clampedThickness;
    const dr = isHalo ? dotRadius + 1 : dotRadius;

    if (variant === 'eraser') {
      return (
        <circle
          cx={half}
          cy={half}
          r={r}
          fill="none"
          stroke="currentColor"
          strokeWidth={sw}
          strokeDasharray={eraserDashArray}
          strokeLinecap="round"
        />
      );
    }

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
      data-cursor-variant={variant}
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
