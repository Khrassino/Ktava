import type { InspectOpenAnimation } from './inspectPreview';

export type FlipDirection = 'forward' | 'backward';

export interface DragFlipSnapshot {
  progress: number; // 0..1
  direction: FlipDirection;
}

export interface LeafVisualStyle {
  transform: string;
  transformOrigin: string;
  opacity: number;
  foldShadowOpacity: number;
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/**
 * Converte o deslocamento do ponteiro em progresso contínuo (0..1) de virada
 * de página conforme o estilo do arquivo:
 * - destacavel (bloco de notas): arrastar de baixo para cima avança; de cima para baixo volta.
 * - folha: arrastar diagonalmente para cima/esquerda avança.
 * - book-cover / pilha: arrastar para a esquerda avança; para a direita volta.
 */
export function computeFlipDragProgress(
  animation: InspectOpenAnimation,
  dx: number,
  dy: number,
  stageWidth: number,
  stageHeight: number,
): DragFlipSnapshot {
  const safeW = Math.max(120, stageWidth);
  const safeH = Math.max(160, stageHeight);

  if (animation === 'notepad-lift') {
    const raw = -dy / (safeH * 0.62);
    if (raw >= 0) {
      return { direction: 'forward', progress: clamp01(raw) };
    }
    return { direction: 'backward', progress: clamp01(-raw) };
  }

  if (animation === 'sheet-peel') {
    const projected = (-dx * 0.72 + -dy * 0.58) / (safeW * 0.78);
    if (projected >= 0) {
      return { direction: 'forward', progress: clamp01(projected) };
    }
    return { direction: 'backward', progress: clamp01(-projected) };
  }

  // book-cover e stack-spread
  const raw = -dx / (safeW * 0.72);
  if (raw >= 0) {
    return { direction: 'forward', progress: clamp01(raw) };
  }
  return { direction: 'backward', progress: clamp01(-raw) };
}

/**
 * Decide ao soltar o ponteiro se a página conclui a virada ou retorna ao lugar.
 */
export function shouldCommitPageFlip(
  progress: number,
  velocity: number,
  threshold = 0.26,
): boolean {
  if (velocity >= 0.45 && progress >= 0.08) return true;
  return progress >= threshold;
}

/**
 * Calcula a transformação física contínua de uma folha (`p = 0` parada, `p = 1` virada).
 */
export function computeLeafTransform(
  animation: InspectOpenAnimation,
  progress: number,
): LeafVisualStyle {
  const p = clamp01(progress);
  const foldShadowOpacity = Number((Math.sin(p * Math.PI) * 0.34).toFixed(3));

  switch (animation) {
    case 'notepad-lift': {
      // Folha destacável presa no topo: levanta de baixo para cima com leve arco frontal
      const rotX = p * 142;
      const liftY = -p * 6;
      const liftZ = Math.sin(p * Math.PI) * 34;
      const scaleX = 1 + Math.sin(p * Math.PI) * 0.035;
      const opacity = p <= 0.78 ? 1 : clamp01(1 - (p - 0.78) / 0.22);
      return {
        transform: `translate3d(0, ${liftY.toFixed(2)}%, ${liftZ.toFixed(1)}px) rotateX(${rotX.toFixed(2)}deg) scaleX(${scaleX.toFixed(3)})`,
        transformOrigin: 'center top',
        opacity: Number(opacity.toFixed(3)),
        foldShadowOpacity,
      };
    }

    case 'sheet-peel': {
      // Folha solta perfurada: vira pela ponta superior esquerda com curva diagonal
      const tx = -p * 48;
      const ty = -p * 30;
      const tz = Math.sin(p * Math.PI) * 28;
      const rotZ = -p * 28;
      const rotY = -p * 42;
      const opacity = p <= 0.68 ? 1 : clamp01(1 - (p - 0.68) / 0.32);
      return {
        transform: `translate3d(${tx.toFixed(2)}%, ${ty.toFixed(2)}%, ${tz.toFixed(1)}px) rotateY(${rotY.toFixed(2)}deg) rotateZ(${rotZ.toFixed(2)}deg)`,
        transformOrigin: 'top left',
        opacity: Number(opacity.toFixed(3)),
        foldShadowOpacity,
      };
    }

    case 'stack-spread': {
      // Pilha de papéis: desliza a folha superior para o lado com leve elevação e rotação
      const tx = -p * 96;
      const ty = -Math.sin(p * Math.PI) * 6;
      const tz = Math.sin(p * Math.PI) * 20;
      const rotZ = -p * 11;
      const scale = 1 - p * 0.05;
      const opacity = p <= 0.68 ? 1 : clamp01(1 - (p - 0.68) / 0.32);
      return {
        transform: `translate3d(${tx.toFixed(2)}%, ${ty.toFixed(2)}%, ${tz.toFixed(1)}px) rotate(${rotZ.toFixed(2)}deg) scale(${scale.toFixed(3)})`,
        transformOrigin: 'center bottom',
        opacity: Number(opacity.toFixed(3)),
        foldShadowOpacity: Number((Math.sin(p * Math.PI) * 0.22).toFixed(3)),
      };
    }

    case 'book-cover':
    default: {
      // Livro/caderno: dobra pela lombada esquerda girando em 3D com arco suave
      const rotY = -p * 158;
      const liftZ = Math.sin(p * Math.PI) * 32;
      const skewY = -Math.sin(p * Math.PI) * 2.5;
      const opacity = p <= 0.8 ? 1 : clamp01(1 - (p - 0.8) / 0.2);
      return {
        transform: `translate3d(0, 0, ${liftZ.toFixed(1)}px) rotateY(${rotY.toFixed(2)}deg) skewY(${skewY.toFixed(2)}deg)`,
        transformOrigin: 'left center',
        opacity: Number(opacity.toFixed(3)),
        foldShadowOpacity,
      };
    }
  }
}

/**
 * Calcula a sombra suave projetada sobre a folha imediatamente abaixo.
 */
export function computeUnderLeafShadow(activeTurnProgress: number): number {
  const p = clamp01(activeTurnProgress);
  return Number(((1 - p) * 0.24).toFixed(3));
}
