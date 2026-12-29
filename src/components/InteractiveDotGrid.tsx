import React, { useEffect, useRef } from 'react';
import type { AnimationIntensity } from '../types/ktava';

interface InteractiveDotGridProps {
  animationIntensity?: AnimationIntensity;
}

interface RgbColor {
  r: number;
  g: number;
  b: number;
}

interface DotPoint {
  homeX: number;
  homeY: number;
  x: number;
  y: number;
  radius: number;
  influence: number;
}

function parseCssColorToRgb(raw: string, fallback: RgbColor): RgbColor {
  const value = raw.trim();
  if (!value) return fallback;

  if (value.startsWith('#')) {
    const hex = value.slice(1);
    if (hex.length === 3) {
      const r = parseInt(hex[0] + hex[0], 16);
      const g = parseInt(hex[1] + hex[1], 16);
      const b = parseInt(hex[2] + hex[2], 16);
      if ([r, g, b].every(Number.isFinite)) return { r, g, b };
    } else if (hex.length >= 6) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      if ([r, g, b].every(Number.isFinite)) return { r, g, b };
    }
  }

  const rgbMatch = value.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i);
  if (rgbMatch) {
    const r = Number(rgbMatch[1]);
    const g = Number(rgbMatch[2]);
    const b = Number(rgbMatch[3]);
    if ([r, g, b].every(Number.isFinite)) return { r, g, b };
  }

  return fallback;
}

export const InteractiveDotGrid: React.FC<InteractiveDotGridProps> = ({
  animationIntensity = 'normal',
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const spacing = 26;
    const baseRadius = 1.15;
    const maxRadiusBoost = animationIntensity === 'reduzida' ? 0.32 : 0.72;
    const interactRadius = animationIntensity === 'reduzida' ? 88 : 118;
    const maxDisplacement = animationIntensity === 'reduzida' ? 1.5 : 3.2;
    const motionDisabled = animationIntensity === 'desativada';

    let width = 0;
    let height = 0;
    let dpr = 1;
    let dots: DotPoint[] = [];

    let baseColor: RgbColor = { r: 154, g: 154, b: 166 };
    let accentColor: RgbColor = { r: 196, g: 127, b: 44 };
    let isDarkTheme = true;

    const pointer = {
      x: -9999,
      y: -9999,
      active: false,
    };

    let rafId: number | null = null;

    const readThemeColors = () => {
      const root = document.documentElement;
      const styles = getComputedStyle(root);
      const themeAttr = root.getAttribute('data-theme');
      isDarkTheme =
        root.classList.contains('dark') ||
        themeAttr === 'escuro' ||
        themeAttr === 'noite';
      baseColor = parseCssColorToRgb(
        styles.getPropertyValue('--kt-text-muted'),
        isDarkTheme ? { r: 154, g: 154, b: 166 } : { r: 110, g: 110, b: 122 },
      );
      accentColor = parseCssColorToRgb(
        styles.getPropertyValue('--kt-accent'),
        { r: 196, g: 127, b: 44 },
      );
    };

    const rebuildGrid = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const cols = Math.ceil(width / spacing) + 1;
      const rows = Math.ceil(height / spacing) + 1;
      const offsetX = (width - (cols - 1) * spacing) / 2;
      const offsetY = (height - (rows - 1) * spacing) / 2;

      dots = [];
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const homeX = offsetX + c * spacing;
          const homeY = offsetY + r * spacing;
          dots.push({
            homeX,
            homeY,
            x: homeX,
            y: homeY,
            radius: baseRadius,
            influence: 0,
          });
        }
      }
    };

    const drawStaticOrFrame = (lerpFactor: number): boolean => {
      ctx.clearRect(0, 0, width, height);

      const baseAlpha = isDarkTheme ? 0.2 : 0.21;
      const interactRadiusSq = interactRadius * interactRadius;
      let needsAnotherFrame = false;

      for (let i = 0; i < dots.length; i++) {
        const dot = dots[i];
        let targetX = dot.homeX;
        let targetY = dot.homeY;
        let targetInfluence = 0;

        if (!motionDisabled && pointer.active) {
          const dx = dot.homeX - pointer.x;
          const dy = dot.homeY - pointer.y;
          const distSq = dx * dx + dy * dy;

          if (distSq < interactRadiusSq && distSq > 0.001) {
            const dist = Math.sqrt(distSq);
            const norm = 1 - dist / interactRadius;
            // Curva suave e contida para interação discreta e minimalista
            const smooth = norm * norm * (3 - 2 * norm);
            const eased = Math.pow(smooth, 1.35);
            targetInfluence = eased;
            const push = eased * maxDisplacement;
            targetX = dot.homeX + (dx / dist) * push;
            targetY = dot.homeY + (dy / dist) * push;
          }
        }

        const targetRadius = baseRadius + targetInfluence * maxRadiusBoost;

        if (motionDisabled) {
          dot.x = dot.homeX;
          dot.y = dot.homeY;
          dot.radius = baseRadius;
          dot.influence = 0;
        } else {
          dot.x += (targetX - dot.x) * lerpFactor;
          dot.y += (targetY - dot.y) * lerpFactor;
          dot.radius += (targetRadius - dot.radius) * lerpFactor;
          dot.influence += (targetInfluence - dot.influence) * lerpFactor;

          if (
            Math.abs(dot.x - targetX) > 0.04 ||
            Math.abs(dot.y - targetY) > 0.04 ||
            Math.abs(dot.influence - targetInfluence) > 0.004
          ) {
            needsAnotherFrame = true;
          } else {
            dot.x = targetX;
            dot.y = targetY;
            dot.radius = targetRadius;
            dot.influence = targetInfluence;
          }
        }

        const t = dot.influence;
        const colorMix = t * 0.42;
        const r = Math.round(baseColor.r + (accentColor.r - baseColor.r) * colorMix);
        const g = Math.round(baseColor.g + (accentColor.g - baseColor.g) * colorMix);
        const b = Math.round(baseColor.b + (accentColor.b - baseColor.b) * colorMix);
        const alpha = baseAlpha + t * (isDarkTheme ? 0.28 : 0.24);

        ctx.beginPath();
        ctx.arc(dot.x, dot.y, dot.radius, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`;
        ctx.fill();
      }

      return needsAnotherFrame;
    };

    const scheduleFrame = () => {
      if (rafId !== null) return;
      const tick = () => {
        rafId = null;
        const lerp = animationIntensity === 'reduzida' ? 0.16 : 0.14;
        const keepGoing = drawStaticOrFrame(lerp);
        if (keepGoing && !motionDisabled) {
          rafId = window.requestAnimationFrame(tick);
        }
      };
      rafId = window.requestAnimationFrame(tick);
    };

    const updatePointerCoords = (clientX: number, clientY: number) => {
      if (motionDisabled) return;
      pointer.x = clientX;
      pointer.y = clientY;
      pointer.active = true;
      scheduleFrame();
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      updatePointerCoords(e.clientX, e.clientY);
    };

    const onMouseMove = (e: MouseEvent) => {
      updatePointerCoords(e.clientX, e.clientY);
    };

    const onPointerLeave = () => {
      pointer.active = false;
      scheduleFrame();
    };

    const onMouseOut = (e: MouseEvent) => {
      if (!e.relatedTarget) {
        onPointerLeave();
      }
    };

    const onResize = () => {
      rebuildGrid();
      drawStaticOrFrame(1);
    };

    const themeObserver = new MutationObserver(() => {
      readThemeColors();
      drawStaticOrFrame(1);
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'class', 'style', 'data-animations'],
    });

    readThemeColors();
    rebuildGrid();
    drawStaticOrFrame(1);

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('mousemove', onMouseMove, { passive: true });
    document.addEventListener('pointerleave', onPointerLeave, { passive: true });
    window.addEventListener('mouseout', onMouseOut, { passive: true });
    window.addEventListener('resize', onResize);

    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      themeObserver.disconnect();
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('pointerleave', onPointerLeave);
      window.removeEventListener('mouseout', onMouseOut);
      window.removeEventListener('resize', onResize);
    };
  }, [animationIntensity]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-testid="interactive-dot-grid"
      className="pointer-events-none fixed inset-0 z-0"
    />
  );
};
