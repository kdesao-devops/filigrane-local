export interface WatermarkSettings {
  text: string;
  includeDate: boolean;
  color: string; // Hex color, e.g. "#0d2e73"
  opacity: number; // 0.05 to 0.85
  angle: number; // -60 to 60 degrees (positive = ascending bottom-left to top-right, like test.py)
  fontScale: number; // Multiplier around 1.0 (base is 0.032 * min(w, h) like test.py)
  spacing: number; // Vertical line spacing multiplier (base is 3.2 like test.py)
  fontWeight: 'normal' | 'semibold' | 'bold';
  flattenPdf: boolean; // Rasterize PDF pages so the watermark cannot be removed
  exportFormat: 'auto' | 'jpeg' | 'png' | 'webp' | 'pdf';
  jpegQuality: number; // 0.6 to 0.98
}

export interface TextPreset {
  id: string;
  label: string;
  text: string;
}

export interface LoadedDocument {
  id: string;
  file: File;
  name: string;
  kind: 'image' | 'pdf';
  mimeType: string;
  pageCount: number;
  /** For images: decoded ImageBitmap or HTMLImageElement */
  image?: HTMLImageElement;
  imageWidth?: number;
  imageHeight?: number;
  /** For PDFs: raw bytes kept in memory for pdf.js rendering & pdf-lib export */
  pdfBytes?: Uint8Array;
  /** Object URL to revoke on cleanup */
  objectUrl?: string;
}

export const DEFAULT_SETTINGS: WatermarkSettings = {
  text: 'COPIE EXCLUSIVE - NE PAS DIFFUSER',
  includeDate: false,
  color: '#0d2e73', // (0.05, 0.18, 0.45) en RGB — bleu marine profond de test.py
  opacity: 0.25,
  angle: 30,
  fontScale: 1.0,
  spacing: 3.2,
  fontWeight: 'semibold',
  flattenPdf: true,
  exportFormat: 'auto',
  jpegQuality: 0.9,
};

export const TEXT_PRESETS: TextPreset[] = [
  {
    id: 'exclusive',
    label: 'Copie exclusive',
    text: 'COPIE EXCLUSIVE - NE PAS DIFFUSER',
  },
  {
    id: 'location',
    label: 'Dossier location',
    text: 'UNIQUEMENT POUR DOSSIER DE LOCATION',
  },
  {
    id: 'banque',
    label: 'Banque',
    text: 'UNIQUEMENT POUR DOSSIER BANCAIRE',
  },
  {
    id: 'assurance',
    label: 'Assurance',
    text: "UNIQUEMENT POUR DOSSIER D'ASSURANCE",
  },
  {
    id: 'emploi',
    label: 'Candidature / RH',
    text: 'UNIQUEMENT POUR DOSSIER DE CANDIDATURE',
  },
  {
    id: 'admin',
    label: 'Administration',
    text: "DOCUMENT RÉSERVÉ À L'ADMINISTRATION",
  },
];

export const COLOR_SWATCHES = [
  { label: 'Bleu marine', hex: '#0d2e73' },
  { label: 'Anthracite', hex: '#1e293b' },
  { label: 'Bordeaux', hex: '#991b1b' },
  { label: 'Vert forêt', hex: '#14532d' },
  { label: 'Blanc', hex: '#ffffff' },
];
