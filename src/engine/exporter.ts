import { BlendMode, PDFDocument, PDFName, StandardFonts, degrees, rgb } from 'pdf-lib';
import type { LoadedDocument, WatermarkSettings } from '../types';
import { renderImageToCanvas, renderPdfPageToCanvas } from './documentLoader';
import { buildWatermarkLayout, drawWatermarkOnCanvas, getEffectiveWatermarkText } from './watermark';

export interface ExportResult {
  blob: Blob;
  filename: string;
  mimeType: string;
}

const MAX_EXPORT_IMAGE_DIM = 3600;
const MAX_EXPORT_PAGES = 100;
const IMAGE_FORMATS = {
  png: { mimeType: 'image/png', ext: 'png' },
  webp: { mimeType: 'image/webp', ext: 'webp' },
  jpeg: { mimeType: 'image/jpeg', ext: 'jpg' },
} as const;

const stripExtension = (name: string) => {
  const idx = name.lastIndexOf('.');
  return idx > 0 ? name.slice(0, idx) : name;
};

export function sanitizeFilenameBase(name: string): string {
  const base = stripExtension(name)
    .replace(/[\u0000-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g, '')
    .replace(/[\\/:"*?<>|]+/g, '_')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 100);
  return base || 'document';
}

function assertEffectiveWatermarkText(settings: WatermarkSettings): string {
  const text = getEffectiveWatermarkText(settings);
  if (!text) throw new Error('Le texte du filigrane ne peut pas être vide.');
  return text;
}

const pdfResult = (bytes: Uint8Array, filename: string): ExportResult => ({
  blob: new Blob([bytes.buffer as ArrayBuffer], { type: 'application/pdf' }),
  filename,
  mimeType: 'application/pdf',
});

const applyWatermark = (canvas: HTMLCanvasElement, settings: WatermarkSettings) => {
  const ctx = canvas.getContext('2d');
  if (ctx) drawWatermarkOnCanvas(ctx, canvas.width, canvas.height, settings);
};

function canvasToBlob(canvas: HTMLCanvasElement, mimeType: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Impossible de générer l'image exportée."))),
      mimeType,
      quality,
    );
  });
}

function resolveImageMimeAndExt(doc: LoadedDocument, format: WatermarkSettings['exportFormat']) {
  if (format === 'png' || format === 'webp' || format === 'jpeg') return IMAGE_FORMATS[format];
  if (doc.mimeType === 'image/png') return IMAGE_FORMATS.png;
  if (doc.mimeType === 'image/webp') return IMAGE_FORMATS.webp;
  return IMAGE_FORMATS.jpeg;
}

const normalizeWinAnsiText = (input: string) =>
  input
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u00A0/g, ' ');

const WIN_ANSI_UNSUPPORTED_RE = /[^\x20-\x7E\xA0-\xFF\u2022\u20AC\u0152\u0153\u0178]/g;

async function exportVectorPdf(doc: LoadedDocument, settings: WatermarkSettings): Promise<Uint8Array> {
  if (!doc.pdfBytes) throw new Error('Données PDF manquantes.');
  const rawText = assertEffectiveWatermarkText(settings);
  const normalized = normalizeWinAnsiText(rawText).trim();
  const text = normalized.replace(WIN_ANSI_UNSUPPORTED_RE, '').trim();
  if (!text || normalized.replace(/\s+/g, '') !== text.replace(/\s+/g, '')) {
    throw new Error(
      'Le texte du filigrane contient des caractères non pris en charge en PDF vectoriel. Activez « Aplatir le PDF ».',
    );
  }

  let srcPdf: PDFDocument;
  try {
    srcPdf = await PDFDocument.load(doc.pdfBytes.slice());
  } catch (err) {
    if (err instanceof Error && /encrypt/i.test(err.message)) {
      throw new Error(
        'Ce PDF est protégé/chiffré. Activez « Aplatir le PDF » pour le filigraner en toute sécurité.',
      );
    }
    throw err;
  }

  // Supprimer les métadonnées et contenus actifs par page avant la copie
  for (const srcPage of srcPdf.getPages()) {
    srcPage.node.delete(PDFName.of('Metadata'));
    srcPage.node.delete(PDFName.of('AA'));
    srcPage.node.delete(PDFName.of('Annots'));
  }

  // Reconstruire un PDF propre afin d'éliminer les objets indirects orphelins
  // (flux XMP, /Names/JavaScript, /EmbeddedFiles, /AcroForm, /OpenAction, /Info d'origine)
  const pdfDoc = await PDFDocument.create();
  const copiedPages = await pdfDoc.copyPages(srcPdf, srcPdf.getPageIndices());
  for (const copiedPage of copiedPages) {
    copiedPage.node.delete(PDFName.of('Annots'));
    pdfDoc.addPage(copiedPage);
  }

  const regular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontFor = (w: number) => (w >= 600 ? bold : regular);
  const gray = (t: number) => rgb(t / 255, t / 255, t / 255);

  for (const page of pdfDoc.getPages()) {
    const box = page.getCropBox();
    const { x: boxX, y: boxY, width, height } = box;
    const pageRotation = ((page.getRotation().angle % 360) + 360) % 360;
    const effectiveAngle = settings.angle + pageRotation;
    const angleRad = (effectiveAngle * Math.PI) / 180;
    const [cos, sin] = [Math.cos(angleRad), Math.sin(angleRad)];

    const { waves, words } = buildWatermarkLayout(
      width,
      height,
      text,
      { ...settings, angle: effectiveAngle },
      (str, size, w) => fontFor(w).widthOfTextAtSize(str, size),
    );
    const toBox = (x: number, y: number): [number, number] => [
      width / 2 + x * cos + y * sin,
      height / 2 - x * sin + y * cos,
    ];

    for (const wave of waves) {
      const path = wave.points
        .map(([x, y], i) => {
          const [px, py] = toBox(x, y);
          return `${i === 0 ? 'M' : 'L'}${px.toFixed(2)} ${py.toFixed(2)}`;
        })
        .join(' ');
      page.drawSvgPath(path, {
        x: boxX,
        y: boxY + height,
        borderColor: gray(wave.isLight ? 216 : 38),
        borderWidth: wave.lineWidth,
        borderOpacity: wave.alpha,
        blendMode: wave.isLight ? BlendMode.Screen : BlendMode.Multiply,
      });
    }

    for (const word of words) {
      const [wCos, wSin] = [Math.cos(word.angleRad), Math.sin(word.angleRad)];
      const draw = (dx: number, dy: number, color: ReturnType<typeof rgb>, opacity: number, blendMode: BlendMode) => {
        const [ox, oy] = [dx - word.width / 2, dy + word.fontSize * 0.35];
        const [px, py] = toBox(word.x + ox * wCos - oy * wSin, word.y + ox * wSin + oy * wCos);
        page.drawText(word.text, {
          x: boxX + px,
          y: boxY + height - py,
          size: word.fontSize,
          font: fontFor(word.fontWeight),
          color,
          opacity,
          blendMode,
          rotate: degrees(effectiveAngle - (word.angleRad * 180) / Math.PI),
        });
      };

      draw(word.echoDx, word.echoDy, gray(word.echoTone), word.echoAlpha, word.bodyIsLight ? BlendMode.Multiply : BlendMode.Screen);
      const [r, g, b] = word.bodyColor;
      draw(0, 0, rgb(r / 255, g / 255, b / 255), word.bodyAlpha, word.bodyIsLight ? BlendMode.Normal : BlendMode.Multiply);
    }
  }

  pdfDoc.setTitle('');
  pdfDoc.setAuthor('');
  pdfDoc.setSubject('');
  pdfDoc.setKeywords([]);
  pdfDoc.setProducer('Filigrane Local');
  pdfDoc.setCreator('Filigrane Local');
  return pdfDoc.save();
}

function releaseCanvas(canvas: HTMLCanvasElement): void {
  canvas.width = 0;
  canvas.height = 0;
}

async function watermarkAndEmbedPage(
  pdfDoc: PDFDocument,
  canvas: HTMLCanvasElement,
  pageW: number,
  pageH: number,
  settings: WatermarkSettings,
) {
  try {
    applyWatermark(canvas, settings);
    const jpegBlob = await canvasToBlob(canvas, 'image/jpeg', settings.jpegQuality);
    const embedded = await pdfDoc.embedJpg(new Uint8Array(await jpegBlob.arrayBuffer()));
    pdfDoc.addPage([pageW, pageH]).drawImage(embedded, { x: 0, y: 0, width: pageW, height: pageH });
  } finally {
    releaseCanvas(canvas);
  }
}

async function buildFlattenedPdf(
  docs: LoadedDocument[],
  settings: WatermarkSettings,
  filename: string,
  onProgress?: (completed: number, total: number) => void,
): Promise<ExportResult> {
  assertEffectiveWatermarkText(settings);
  const total = docs.reduce((sum, d) => sum + d.pageCount, 0);
  if (total > MAX_EXPORT_PAGES) {
    throw new Error(`L'export est limité à ${MAX_EXPORT_PAGES} pages maximum pour protéger la mémoire de l'appareil.`);
  }

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setProducer('Filigrane Local');
  pdfDoc.setCreator('Filigrane Local');

  let done = 0;
  onProgress?.(0, total);

  for (const doc of docs) {
    if (doc.kind === 'image' && doc.image) {
      const canvas = renderImageToCanvas(doc.image, MAX_EXPORT_IMAGE_DIM, true);
      const ratio = Math.min(842 / canvas.width, 842 / canvas.height, 1);
      await watermarkAndEmbedPage(
        pdfDoc,
        canvas,
        Math.round(canvas.width * ratio),
        Math.round(canvas.height * ratio),
        settings,
      );
      onProgress?.(++done, total);
    } else if (doc.kind === 'pdf' && doc.pdfBytes) {
      for (let p = 1; p <= doc.pageCount; p++) {
        const { canvas, pageWidthPt, pageHeightPt } = await renderPdfPageToCanvas(doc.id, doc.pdfBytes, p, {
          targetScale: 2.2,
          maxDimension: 2400,
        });
        await watermarkAndEmbedPage(pdfDoc, canvas, pageWidthPt, pageHeightPt, settings);
        onProgress?.(++done, total);
      }
    }
  }

  return pdfResult(await pdfDoc.save(), filename);
}

export async function exportSingleDocument(
  doc: LoadedDocument,
  settings: WatermarkSettings,
  currentPage: number,
  onProgress?: (completed: number, total: number) => void,
): Promise<ExportResult> {
  assertEffectiveWatermarkText(settings);
  const baseName = sanitizeFilenameBase(doc.name);
  const shouldExportPdf =
    settings.exportFormat === 'pdf' || (settings.exportFormat === 'auto' && doc.kind === 'pdf');

  if (shouldExportPdf) {
    const filename = `${baseName}_filigrane.pdf`;
    if (doc.kind === 'pdf' && !settings.flattenPdf) {
      onProgress?.(0, 1);
      const bytes = await exportVectorPdf(doc, settings);
      onProgress?.(1, 1);
      return pdfResult(bytes, filename);
    }
    return buildFlattenedPdf([doc], settings, filename, onProgress);
  }

  const { mimeType, ext } = resolveImageMimeAndExt(doc, settings.exportFormat);
  let canvas: HTMLCanvasElement;
  let pageSuffix = '';

  onProgress?.(0, 1);
  if (doc.kind === 'image' && doc.image) {
    canvas = renderImageToCanvas(doc.image, MAX_EXPORT_IMAGE_DIM, mimeType === 'image/jpeg');
  } else if (doc.kind === 'pdf' && doc.pdfBytes) {
    const safePage = Math.max(1, Math.min(currentPage, doc.pageCount));
    ({ canvas } = await renderPdfPageToCanvas(doc.id, doc.pdfBytes, safePage, {
      targetScale: 2.4,
      maxDimension: 2600,
    }));
    if (doc.pageCount > 1) pageSuffix = `_p${safePage}`;
  } else {
    throw new Error('Type de document non supporté.');
  }

  try {
    applyWatermark(canvas, settings);
    const blob = await canvasToBlob(canvas, mimeType, mimeType === 'image/png' ? undefined : settings.jpegQuality);
    onProgress?.(1, 1);
    return { blob, filename: `${baseName}${pageSuffix}_filigrane.${ext}`, mimeType };
  } finally {
    releaseCanvas(canvas);
  }
}

export function exportMergedPdf(
  docs: LoadedDocument[],
  settings: WatermarkSettings,
  onProgress?: (completed: number, total: number) => void,
): Promise<ExportResult> {
  const filename =
    docs.length === 1 ? `${sanitizeFilenameBase(docs[0].name)}_filigrane.pdf` : 'dossier_filigrane.pdf';
  return buildFlattenedPdf(docs, settings, filename, onProgress);
}

export function triggerDownload(result: ExportResult): void {
  const url = URL.createObjectURL(result.blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: result.filename, rel: 'noopener' });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function canShareFile(mimeType = 'application/pdf'): boolean {
  if (typeof navigator === 'undefined' || !navigator.share || !navigator.canShare) return false;
  try {
    const ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/jpeg' ? 'jpg' : 'pdf';
    return navigator.canShare({ files: [new File(['test'], `test.${ext}`, { type: mimeType })] });
  } catch {
    return false;
  }
}

export async function triggerNativeShare(
  result: ExportResult,
): Promise<'shared' | 'cancelled' | 'needs_gesture' | 'unsupported'> {
  if (typeof navigator === 'undefined' || !navigator.share) return 'unsupported';
  const file = new File([result.blob], result.filename, { type: result.mimeType });
  if (navigator.canShare && !navigator.canShare({ files: [file] })) return 'unsupported';

  try {
    await navigator.share({ files: [file], title: result.filename });
    return 'shared';
  } catch (err) {
    if (err instanceof DOMException) {
      if (err.name === 'AbortError') return 'cancelled';
      if (err.name === 'NotAllowedError') return 'needs_gesture';
    }
    return 'unsupported';
  }
}
