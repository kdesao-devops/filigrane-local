import type { WatermarkSettings } from '../types';

const LIGHT_COLOR_THRESHOLD = 0.55;
const FONT_FAMILY =
  '-apple-system, BlinkMacSystemFont, "Helvetica Neue", Helvetica, Arial, sans-serif';
const WEIGHT_CHOICES: Record<WatermarkSettings['fontWeight'], number[]> = {
  normal: [300, 400, 400, 500],
  semibold: [400, 500, 600, 700],
  bold: [600, 700, 700, 800],
};

export const formatFrenchDate = (date = new Date()): string =>
  new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(
    date,
  );

export function getEffectiveWatermarkText(settings: WatermarkSettings): string {
  const base = settings.text.trim();
  return !base ? '' : settings.includeDate ? `${base} - ${formatFrenchDate()}` : base;
}

export function hexToRgb01(hex: string): [number, number, number] {
  const cleaned = hex.replace('#', '').trim();
  const normalized =
    cleaned.length === 3 ? cleaned.replace(/(.)/g, '$1$1') : cleaned.padEnd(6, '0').slice(0, 6);
  const num = parseInt(normalized, 16);
  if (Number.isNaN(num)) return [0.05, 0.18, 0.45];
  return [((num >> 16) & 255) / 255, ((num >> 8) & 255) / 255, (num & 255) / 255];
}

/** Graine cryptographique 128 bits (jamais stockée dans le document exporté). */
export function generateCryptoSeed(): Uint32Array {
  const seed = new Uint32Array(4);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(seed);
  else for (let i = 0; i < 4; i++) seed[i] = (Math.random() * 0xffffffff) >>> 0;
  return seed;
}

/** PRNG 128 bits (sfc32) initialisé depuis une graine cryptographique. */
function createCryptoPrng(seed: Uint32Array): () => number {
  let [a, b, c, d] = seed;
  const next = () => {
    const t = (((a + b) | 0) + (d = (d + 1) | 0)) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (((c << 21) | (c >>> 11)) + t) | 0;
    return (t >>> 0) / 4294967296;
  };
  for (let i = 0; i < 15; i++) next();
  return next;
}

function intersectLinearBound(
  a: number,
  b: number,
  limit: number,
): [number, number] | null {
  if (Math.abs(a) < 1e-9) {
    return Math.abs(b) <= limit ? [-Infinity, Infinity] : null;
  }
  const t1 = (-limit - b) / a;
  const t2 = (limit - b) / a;
  return [Math.min(t1, t2), Math.max(t1, t2)];
}

/** Retourne l'intervalle X visible dans le rectangle du document pour une ligne Y en espace tourné. */
function visibleXRangeForRow(
  y: number,
  halfW: number,
  halfH: number,
  margin: number,
  cos: number,
  sin: number,
): [number, number] | null {
  const rx = intersectLinearBound(cos, y * sin, halfW + margin);
  if (!rx) return null;
  const ry = intersectLinearBound(-sin, y * cos, halfH + margin);
  if (!ry) return null;
  const minX = Math.max(rx[0], ry[0]);
  const maxX = Math.min(rx[1], ry[1]);
  return minX <= maxX ? [minX, maxX] : null;
}

export function buildWatermarkLayout(
  width: number,
  height: number,
  text: string,
  settings: WatermarkSettings,
  measure: (text: string, fontSize: number, fontWeight: number) => number,
  seed: Uint32Array = generateCryptoSeed(),
) {
  const waves: Array<{
    isLight: boolean;
    alpha: number;
    lineWidth: number;
    points: Array<[number, number]>;
  }> = [];
  const words: Array<{
    text: string;
    fontSize: number;
    fontWeight: number;
    width: number;
    x: number;
    y: number;
    angleRad: number;
    bodyColor: [number, number, number];
    bodyAlpha: number;
    bodyIsLight: boolean;
    echoTone: number;
    echoAlpha: number;
    echoDx: number;
    echoDy: number;
    hasOutline: boolean;
    outlineAlpha: number;
    outlineWidth: number;
  }> = [];
  if (!text || width <= 0 || height <= 0) return { waves, words };

  const rand = createCryptoPrng(seed);
  const minSide = Math.min(width, height);
  const halfW = width / 2;
  const halfH = height / 2;
  const halfSpan = Math.hypot(width, height) * 0.65;
  const angleRad = (settings.angle * Math.PI) / 180;
  const cos = Math.cos(angleRad);
  const sin = Math.sin(angleRad);
  const maxY = halfW * Math.abs(sin) + halfH * Math.abs(cos);

  const baseFontSize = Math.max(10, minSide * 0.032 * settings.fontScale, halfSpan * 0.012);
  const baseAlpha = Math.max(0.02, Math.min(1, settings.opacity));
  const baseStepX = Math.max(measure(`${text}   •   `, baseFontSize, 600), baseFontSize * 2);
  const baseStepY = Math.max(baseFontSize * settings.spacing, baseFontSize * 1.4);
  const freqScale = 800 / Math.max(minSide, 300);

  const weightChoices = WEIGHT_CHOICES[settings.fontWeight] ?? WEIGHT_CHOICES.semibold;
  const [r, g, b] = hexToRgb01(settings.color);
  const bodyIsLight = 0.299 * r + 0.587 * g + 0.114 * b > LIGHT_COLOR_THRESHOLD;

  const MAX_WAVES = 200;
  const MAX_WORDS = 4000;

  // Phase 1 : fines lignes ondulées de sécurité (bornées aux coordonnées visibles)
  const waveMargin = baseFontSize * 1.5;
  const totalWaveSpanY = 2 * (maxY + waveMargin);
  const waveStepY = Math.max(baseStepY * 0.5, totalWaveSpanY / (MAX_WAVES - 2));
  for (let wy = -maxY - waveMargin; wy <= maxY + waveMargin && waves.length < MAX_WAVES; wy += waveStepY) {
    const xRange = visibleXRangeForRow(wy, halfW, halfH, waveMargin, cos, sin);
    if (!xRange) continue;
    const [wxMin, wxMax] = xRange;
    const amp = baseFontSize * (0.18 + rand() * 0.25);
    const freq = (0.006 + rand() * 0.008) * freqScale;
    const phase = rand() * Math.PI * 2;
    const points: Array<[number, number]> = [];
    const segSpan = wxMax - wxMin;
    const waveStepX = Math.max(18, Math.ceil(segSpan / 250));
    for (let wx = wxMin; wx <= wxMax; wx += waveStepX) {
      points.push([wx, wy + Math.sin(wx * freq + phase) * amp]);
    }
    if (points.length === 0 || points[points.length - 1][0] < wxMax) {
      points.push([wxMax, wy + Math.sin(wxMax * freq + phase) * amp]);
    }
    waves.push({
      isLight: rand() > 0.5,
      alpha: Math.min(0.32, baseAlpha * 0.42),
      lineWidth: Math.max(0.8, baseFontSize * 0.032),
      points,
    });
  }

  // Phase 2 : texte mot par mot, non périodique, avec culling et densité adaptative
  const wordList = [...text.split(/\s+/).filter(Boolean), '•'];
  const avgWordWidth =
    wordList.reduce((acc, w) => acc + Math.max(measure(w, baseFontSize, 600), baseFontSize * 0.4), 0) /
    wordList.length;
  const avgCellW = avgWordWidth + baseFontSize * 0.58;
  const estVisibleWords = ((width * height) / Math.max(1, avgCellW * baseStepY)) * 1.35;
  const densityScale = estVisibleWords > MAX_WORDS * 0.85 ? Math.sqrt(estVisibleWords / (MAX_WORDS * 0.85)) : 1;
  const effectiveStepY = baseStepY * densityScale;
  const extraGapX = (densityScale - 1) * avgCellW;
  const rowMargin = baseFontSize * 2.2;

  for (let y = -maxY - rowMargin; y <= maxY + rowMargin && words.length < MAX_WORDS; ) {
    const rowJitterY = effectiveStepY * (0.78 + rand() * 0.44);
    const rowWaveAmp = baseFontSize * (0.22 + rand() * 0.25);
    const rowWaveFreq = (0.004 + rand() * 0.005) * freqScale;
    const rowWavePhase = rand() * Math.PI * 2;
    const xRange = visibleXRangeForRow(y, halfW, halfH, rowMargin + avgWordWidth, cos, sin);

    if (xRange) {
      const [rowMinX, rowMaxX] = xRange;
      let x = rowMinX - rand() * Math.min(baseStepX, avgCellW * 2);
      let wordIdx = Math.floor(rand() * wordList.length);

      while (x <= rowMaxX && words.length < MAX_WORDS) {
        const word = wordList[wordIdx++ % wordList.length];
        const fontSize = Math.round(baseFontSize * (0.86 + rand() * 0.28) * 10) / 10;
        const fontWeight = weightChoices[Math.floor(rand() * weightChoices.length)] ?? 600;
        const wordWidth = measure(word, fontSize, fontWeight);
        const shade = (rand() - 0.5) * 34;
        const tint = (c: number) => Math.round(Math.max(0, Math.min(255, c * 255 + shade)));
        const echoOffset = () =>
          (rand() > 0.5 ? 1 : -1) * Math.max(0.9, fontSize * (0.035 + rand() * 0.03));

        const wordCenterX = x + wordWidth / 2;
        const wordCenterY =
          y + Math.sin(x * rowWaveFreq + rowWavePhase) * rowWaveAmp + (rand() - 0.5) * baseFontSize * 0.35;
        const docX = wordCenterX * cos + wordCenterY * sin;
        const docY = -wordCenterX * sin + wordCenterY * cos;
        const wordMargin = Math.hypot(wordWidth / 2, fontSize) + fontSize * 0.5;

        if (Math.abs(docX) <= halfW + wordMargin && Math.abs(docY) <= halfH + wordMargin) {
          words.push({
            text: word,
            fontSize,
            fontWeight,
            width: wordWidth,
            x: wordCenterX,
            y: wordCenterY,
            angleRad: ((rand() - 0.5) * 11 * Math.PI) / 180,
            bodyColor: [tint(r), tint(g), tint(b)],
            bodyAlpha: Math.min(0.88, baseAlpha * 1.18 * (0.78 + rand() * 0.6)),
            bodyIsLight,
            echoTone: bodyIsLight ? Math.round(14 + rand() * 34) : Math.round(215 + rand() * 35),
            echoAlpha: Math.min(0.72, baseAlpha * 0.72 * (0.8 + rand() * 0.45)),
            echoDx: echoOffset(),
            echoDy: echoOffset(),
            hasOutline: rand() < 0.35,
            outlineAlpha: Math.min(0.55, baseAlpha * 0.9),
            outlineWidth: Math.max(0.7, fontSize * 0.028),
          });
        }
        x += wordWidth + fontSize * (0.32 + rand() * 0.52) + extraGapX;
      }
    }
    y += rowJitterY;
  }

  return { waves, words };
}

export function drawWatermarkOnCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  settings: WatermarkSettings,
  seed?: Uint32Array,
): void {
  const setFont = (size: number, weight: number) => {
    ctx.font = `${weight} ${size.toFixed(1)}px ${FONT_FAMILY}`;
  };

  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  const { waves, words } = buildWatermarkLayout(
    width,
    height,
    getEffectiveWatermarkText(settings),
    settings,
    (text, size, weight) => (setFont(size, weight), ctx.measureText(text).width),
    seed,
  );

  ctx.translate(width / 2, height / 2);
  ctx.rotate((-settings.angle * Math.PI) / 180);

  for (const wave of waves) {
    ctx.globalCompositeOperation = wave.isLight ? 'screen' : 'multiply';
    ctx.strokeStyle = wave.isLight ? '#d8d8d8' : '#262626';
    ctx.globalAlpha = wave.alpha;
    ctx.lineWidth = wave.lineWidth;
    ctx.beginPath();
    wave.points.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
    ctx.stroke();
  }

  for (const word of words) {
    const left = -word.width / 2;
    const echoColor = `rgb(${word.echoTone},${word.echoTone},${word.echoTone})`;
    ctx.save();
    ctx.translate(word.x, word.y);
    ctx.rotate(word.angleRad);
    setFont(word.fontSize, word.fontWeight);

    ctx.globalCompositeOperation = word.bodyIsLight ? 'multiply' : 'screen';
    ctx.fillStyle = echoColor;
    ctx.globalAlpha = word.echoAlpha;
    ctx.fillText(word.text, left + word.echoDx, word.echoDy);

    ctx.globalCompositeOperation = word.bodyIsLight ? 'source-over' : 'multiply';
    ctx.fillStyle = `rgb(${word.bodyColor.join(',')})`;
    ctx.globalAlpha = word.bodyAlpha;
    ctx.fillText(word.text, left, 0);

    if (word.hasOutline) {
      ctx.globalCompositeOperation = 'overlay';
      ctx.strokeStyle = echoColor;
      ctx.lineWidth = word.outlineWidth;
      ctx.globalAlpha = word.outlineAlpha;
      ctx.strokeText(word.text, left, 0);
    }
    ctx.restore();
  }

  ctx.restore();
}
