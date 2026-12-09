export interface WatermarkSettings {
  text: string;
  includeDate: boolean;
  color: string;
  opacity: number;
  angle: number;
  fontScale: number;
  spacing: number;
  fontWeight: 'normal' | 'semibold' | 'bold';
  flattenPdf: boolean;
  exportFormat: 'auto' | 'jpeg' | 'png' | 'webp' | 'pdf';
  jpegQuality: number;
}

export interface LoadedDocument {
  id: string;
  name: string;
  kind: 'image' | 'pdf';
  mimeType: string;
  pageCount: number;
  image?: HTMLImageElement;
  pdfBytes?: Uint8Array;
  objectUrl?: string;
}

export const DEFAULT_SETTINGS: WatermarkSettings = {
  text: 'COPIE EXCLUSIVE - NE PAS DIFFUSER',
  includeDate: false,
  color: '#1f1f1f',
  opacity: 0.25,
  angle: 30,
  fontScale: 1.0,
  spacing: 3.2,
  fontWeight: 'semibold',
  flattenPdf: true,
  exportFormat: 'auto',
  jpegQuality: 0.9,
};

export const TEXT_PRESETS = [
  { id: 'exclusive', label: 'Copie exclusive', text: 'COPIE EXCLUSIVE - NE PAS DIFFUSER' },
  { id: 'location', label: 'Dossier location', text: 'UNIQUEMENT POUR DOSSIER DE LOCATION' },
  { id: 'banque', label: 'Banque', text: 'UNIQUEMENT POUR DOSSIER BANCAIRE' },
  { id: 'assurance', label: 'Assurance', text: "UNIQUEMENT POUR DOSSIER D'ASSURANCE" },
  { id: 'emploi', label: 'Candidature / RH', text: 'UNIQUEMENT POUR DOSSIER DE CANDIDATURE' },
  { id: 'admin', label: 'Administration', text: "DOCUMENT RÉSERVÉ À L'ADMINISTRATION" },
] as const;

export const COLOR_SWATCHES = [
  { label: 'Noir', hex: '#1f1f1f' },
  { label: 'Bleu marine', hex: '#0d2e73' },
  { label: 'Anthracite', hex: '#1e293b' },
  { label: 'Bordeaux', hex: '#991b1b' },
  { label: 'Vert forêt', hex: '#14532d' },
  { label: 'Blanc', hex: '#ffffff' },
] as const;

const HEX_COLOR_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const VALID_FONT_WEIGHTS = new Set<WatermarkSettings['fontWeight']>(['normal', 'semibold', 'bold']);
const VALID_EXPORT_FORMATS = new Set<WatermarkSettings['exportFormat']>(['auto', 'jpeg', 'png', 'webp', 'pdf']);

const clampNumber = (val: unknown, min: number, max: number, fallback: number): number =>
  typeof val === 'number' && Number.isFinite(val) ? Math.min(max, Math.max(min, val)) : fallback;

export function sanitizeSettings(raw: unknown): WatermarkSettings {
  if (!raw || typeof raw !== 'object') return DEFAULT_SETTINGS;
  const obj = raw as Record<string, unknown>;
  const legacyHardened = obj.hardenedMode === true;
  const rawColor = typeof obj.color === 'string' ? obj.color.trim() : '';

  return {
    text: typeof obj.text === 'string' ? obj.text.slice(0, 120) : DEFAULT_SETTINGS.text,
    includeDate: typeof obj.includeDate === 'boolean' ? obj.includeDate : DEFAULT_SETTINGS.includeDate,
    color: legacyHardened
      ? DEFAULT_SETTINGS.color
      : HEX_COLOR_RE.test(rawColor)
        ? rawColor
        : DEFAULT_SETTINGS.color,
    opacity: clampNumber(obj.opacity, 0.06, 0.8, DEFAULT_SETTINGS.opacity),
    angle: Math.round(clampNumber(obj.angle, -60, 60, DEFAULT_SETTINGS.angle)),
    fontScale: clampNumber(obj.fontScale, 0.55, 2.0, DEFAULT_SETTINGS.fontScale),
    spacing: clampNumber(obj.spacing, 1.8, 5.5, DEFAULT_SETTINGS.spacing),
    fontWeight: VALID_FONT_WEIGHTS.has(obj.fontWeight as WatermarkSettings['fontWeight'])
      ? (obj.fontWeight as WatermarkSettings['fontWeight'])
      : DEFAULT_SETTINGS.fontWeight,
    flattenPdf: typeof obj.flattenPdf === 'boolean' ? obj.flattenPdf : DEFAULT_SETTINGS.flattenPdf,
    exportFormat: VALID_EXPORT_FORMATS.has(obj.exportFormat as WatermarkSettings['exportFormat'])
      ? (obj.exportFormat as WatermarkSettings['exportFormat'])
      : DEFAULT_SETTINGS.exportFormat,
    jpegQuality: clampNumber(obj.jpegQuality, 0.65, 0.98, DEFAULT_SETTINGS.jpegQuality),
  };
}

/** Exclut le texte libre (potentiellement nominatif / PII) avant persistance dans localStorage. */
export function stripSensitiveSettingsForStorage(
  settings: WatermarkSettings,
): Omit<WatermarkSettings, 'text'> {
  const { text: _omitted, ...safePrefs } = settings;
  return safePrefs;
}

/** Charge les préférences persistées en ignorant tout ancien texte stocké dans localStorage. */
export function sanitizePersistedSettings(raw: unknown): WatermarkSettings {
  const clean = sanitizeSettings(raw);
  return { ...clean, text: DEFAULT_SETTINGS.text };
}
