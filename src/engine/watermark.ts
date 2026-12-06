import type { WatermarkSettings } from '../types';

export function formatFrenchDate(date = new Date()): string {
  return new Intl.DateTimeFormat('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date);
}

export function getEffectiveWatermarkText(settings: WatermarkSettings): string {
  const base = settings.text.trim();
  if (!base) return '';
  if (!settings.includeDate) return base;
  return `${base} - ${formatFrenchDate()}`;
}

export function hexToRgb01(hex: string): [number, number, number] {
  const cleaned = hex.replace('#', '').trim();
  const normalized =
    cleaned.length === 3
      ? cleaned
          .split('')
          .map((c) => c + c)
          .join('')
      : cleaned.padEnd(6, '0').slice(0, 6);

  const num = parseInt(normalized, 16);
  if (Number.isNaN(num)) return [0.05, 0.18, 0.45];

  const r = ((num >> 16) & 255) / 255;
  const g = ((num >> 8) & 255) / 255;
  const b = (num & 255) / 255;
  return [r, g, b];
}

function getCssFontWeight(weight: WatermarkSettings['fontWeight']): number {
  switch (weight) {
    case 'normal':
      return 400;
    case 'bold':
      return 700;
    case 'semibold':
    default:
      return 600;
  }
}

/**
 * Dessine un filigrane répété en quinconce et incliné sur un canvas 2D.
 * Reprend la géométrie éprouvée de test.py (taille proportionnelle, quinconce, rotation).
 */
export function drawWatermarkOnCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  settings: WatermarkSettings,
): void {
  const effectiveText = getEffectiveWatermarkText(settings);
  if (!effectiveText || width <= 0 || height <= 0) return;

  const unitText = `${effectiveText}   •   `;
  const minSide = Math.min(width, height);
  const fontSize = Math.max(10, minSide * 0.032 * settings.fontScale);
  const fontWeight = getCssFontWeight(settings.fontWeight);

  ctx.save();
  ctx.font = `${fontWeight} ${fontSize}px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Helvetica, Arial, sans-serif`;
  ctx.fillStyle = settings.color;
  ctx.globalAlpha = Math.max(0.02, Math.min(1, settings.opacity));
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  const measuredWidth = ctx.measureText(unitText).width;
  const stepX = Math.max(measuredWidth, fontSize * 2);
  const stepY = Math.max(fontSize * settings.spacing, fontSize * 1.4);

  const diagonal = Math.hypot(width, height);
  // Couvrir au-delà de la demi-diagonale autour du centre pour remplir tous les coins quel que soit l'angle
  const halfSpan = diagonal * 0.65;

  ctx.translate(width / 2, height / 2);
  // Rotation négative en coordonnées Canvas (Y vers le bas) => texte ascendant bas-gauche vers haut-droite comme test.py
  ctx.rotate((-settings.angle * Math.PI) / 180);

  let rowIndex = 0;
  for (let y = -halfSpan; y <= halfSpan + stepY; y += stepY) {
    const xOffset = (rowIndex % 2) * (stepX / 2);
    for (let x = -halfSpan - xOffset; x <= halfSpan + stepX; x += stepX) {
      ctx.fillText(unitText, x, y);
    }
    rowIndex++;
  }

  ctx.restore();
}
