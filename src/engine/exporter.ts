import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';
import type { LoadedDocument, WatermarkSettings } from '../types';
import { renderPdfPageToCanvas } from './documentLoader';
import {
  drawWatermarkOnCanvas,
  getEffectiveWatermarkText,
  hexToRgb01,
} from './watermark';

export interface ExportResult {
  blob: Blob;
  filename: string;
  mimeType: string;
}

const MAX_EXPORT_IMAGE_DIM = 3600; // Sécurité mémoire iOS Safari (~12.9 MP max)

function stripExtension(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx > 0 ? name.slice(0, idx) : name;
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality?: number,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error("Impossible de générer l'image exportée."));
          return;
        }
        resolve(blob);
      },
      mimeType,
      quality,
    );
  });
}

function resolveImageMimeAndExt(
  doc: LoadedDocument,
  exportFormat: WatermarkSettings['exportFormat'],
): { mimeType: string; ext: string } {
  if (exportFormat === 'png') return { mimeType: 'image/png', ext: 'png' };
  if (exportFormat === 'webp') return { mimeType: 'image/webp', ext: 'webp' };
  if (exportFormat === 'jpeg') return { mimeType: 'image/jpeg', ext: 'jpg' };

  // Mode 'auto' : conserver PNG/WebP si source identique, sinon JPEG
  if (doc.mimeType === 'image/png') return { mimeType: 'image/png', ext: 'png' };
  if (doc.mimeType === 'image/webp') return { mimeType: 'image/webp', ext: 'webp' };
  return { mimeType: 'image/jpeg', ext: 'jpg' };
}

function renderWatermarkedImageCanvas(
  img: HTMLImageElement,
  settings: WatermarkSettings,
  fillWhiteBackground: boolean,
): HTMLCanvasElement {
  const naturalW = img.naturalWidth;
  const naturalH = img.naturalHeight;
  const scale =
    Math.max(naturalW, naturalH) > MAX_EXPORT_IMAGE_DIM
      ? MAX_EXPORT_IMAGE_DIM / Math.max(naturalW, naturalH)
      : 1;

  const width = Math.max(1, Math.round(naturalW * scale));
  const height = Math.max(1, Math.round(naturalH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Contexte Canvas 2D indisponible.');

  if (fillWhiteBackground) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
  }

  ctx.drawImage(img, 0, 0, width, height);
  drawWatermarkOnCanvas(ctx, width, height, settings);
  return canvas;
}

/**
 * Remplace les caractères non supportés par l'encodage WinAnsi (pdf-lib StandardFonts).
 * Garde tous les accents français (é, è, ê, à, ç, ù, î, ô, É, À...) et la puce •.
 */
function sanitizeWinAnsiText(input: string): string {
  return input
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u00A0/g, ' ')
    .replace(/[^\x20-\x7E\xA0-\xFF\u2022\u20AC\u0152\u0153\u0178]/g, '');
}

async function exportVectorPdf(
  doc: LoadedDocument,
  settings: WatermarkSettings,
): Promise<Uint8Array> {
  if (!doc.pdfBytes) throw new Error('Données PDF manquantes.');

  const pdfDoc = await PDFDocument.load(doc.pdfBytes.slice(), {
    ignoreEncryption: true,
  });

  const font = await pdfDoc.embedFont(
    settings.fontWeight === 'normal'
      ? StandardFonts.Helvetica
      : StandardFonts.HelveticaBold,
  );

  const effectiveText = sanitizeWinAnsiText(getEffectiveWatermarkText(settings));
  if (effectiveText) {
    const unitText = `${effectiveText}   \u2022   `;
    const [r, g, b] = hexToRgb01(settings.color);
    const color = rgb(r, g, b);
    const angleRad = (settings.angle * Math.PI) / 180;
    const cos = Math.cos(angleRad);
    const sin = Math.sin(angleRad);

    for (const page of pdfDoc.getPages()) {
      const { width, height } = page.getSize();
      const fontSize = Math.max(
        10,
        Math.min(width, height) * 0.032 * settings.fontScale,
      );
      const stepX = Math.max(font.widthOfTextAtSize(unitText, fontSize), fontSize * 2);
      const stepY = Math.max(fontSize * settings.spacing, fontSize * 1.4);
      const diagonal = Math.hypot(width, height);
      const halfSpan = diagonal * 0.65;

      const cx = width / 2;
      const cy = height / 2;

      let rowIndex = 0;
      for (let localY = -halfSpan; localY <= halfSpan + stepY; localY += stepY) {
        const xOffset = (rowIndex % 2) * (stepX / 2);
        for (let localX = -halfSpan - xOffset; localX <= halfSpan + stepX; localX += stepX) {
          // Rotation autour du centre de la page en coordonnées PDF (Y vers le haut)
          const pageX = cx + localX * cos - localY * sin;
          const pageY = cy + localX * sin + localY * cos;

          page.drawText(unitText, {
            x: pageX,
            y: pageY,
            size: fontSize,
            font,
            color,
            opacity: Math.max(0.02, Math.min(1, settings.opacity)),
            rotate: degrees(settings.angle),
          });
        }
        rowIndex++;
      }
    }
  }

  pdfDoc.setProducer('Filigrane Local');
  pdfDoc.setCreator('Filigrane Local');
  return pdfDoc.save();
}

async function appendDocumentToFlattenedPdf(
  pdfDoc: PDFDocument,
  doc: LoadedDocument,
  settings: WatermarkSettings,
  onStep?: () => void,
): Promise<void> {
  if (doc.kind === 'image' && doc.image) {
    const canvas = renderWatermarkedImageCanvas(doc.image, settings, true);
    const jpegBlob = await canvasToBlob(canvas, 'image/jpeg', settings.jpegQuality);
    const jpegBytes = new Uint8Array(await jpegBlob.arrayBuffer());
    const embedded = await pdfDoc.embedJpg(jpegBytes);

    // Ajuster proprement à une largeur standard ~595 pt (A4) tout en respectant exactement le ratio
    const maxPt = 842;
    const ratio = Math.min(maxPt / canvas.width, maxPt / canvas.height, 1);
    const pageW = Math.round(canvas.width * ratio);
    const pageH = Math.round(canvas.height * ratio);

    const page = pdfDoc.addPage([pageW, pageH]);
    page.drawImage(embedded, { x: 0, y: 0, width: pageW, height: pageH });
    onStep?.();
    return;
  }

  if (doc.kind === 'pdf' && doc.pdfBytes) {
    for (let p = 1; p <= doc.pageCount; p++) {
      const { canvas, pageWidthPt, pageHeightPt } = await renderPdfPageToCanvas(
        doc.id,
        doc.pdfBytes,
        p,
        { targetScale: 2.2, maxDimension: 2400 },
      );

      const ctx = canvas.getContext('2d');
      if (ctx) {
        drawWatermarkOnCanvas(ctx, canvas.width, canvas.height, settings);
      }

      const jpegBlob = await canvasToBlob(canvas, 'image/jpeg', settings.jpegQuality);
      const jpegBytes = new Uint8Array(await jpegBlob.arrayBuffer());
      const embedded = await pdfDoc.embedJpg(jpegBytes);

      const page = pdfDoc.addPage([pageWidthPt, pageHeightPt]);
      page.drawImage(embedded, {
        x: 0,
        y: 0,
        width: pageWidthPt,
        height: pageHeightPt,
      });
      onStep?.();
    }
  }
}

export async function exportSingleDocument(
  doc: LoadedDocument,
  settings: WatermarkSettings,
  currentPage: number,
  onProgress?: (completed: number, total: number) => void,
): Promise<ExportResult> {
  const baseName = stripExtension(doc.name);

  // Cas 1 : Export PDF demandé (soit PDF source en mode auto/pdf, soit image convertie en PDF)
  const shouldExportPdf =
    settings.exportFormat === 'pdf' ||
    (settings.exportFormat === 'auto' && doc.kind === 'pdf');

  if (shouldExportPdf) {
    if (doc.kind === 'pdf' && !settings.flattenPdf) {
      onProgress?.(0, 1);
      const bytes = await exportVectorPdf(doc, settings);
      onProgress?.(1, 1);
      return {
        blob: new Blob([bytes.buffer as ArrayBuffer], { type: 'application/pdf' }),
        filename: `${baseName}_filigrane.pdf`,
        mimeType: 'application/pdf',
      };
    }

    const pdfDoc = await PDFDocument.create();
    pdfDoc.setProducer('Filigrane Local');
    pdfDoc.setCreator('Filigrane Local');

    let done = 0;
    const total = doc.pageCount;
    onProgress?.(0, total);
    await appendDocumentToFlattenedPdf(pdfDoc, doc, settings, () => {
      done += 1;
      onProgress?.(done, total);
    });

    const bytes = await pdfDoc.save();
    return {
      blob: new Blob([bytes.buffer as ArrayBuffer], { type: 'application/pdf' }),
      filename: `${baseName}_filigrane.pdf`,
      mimeType: 'application/pdf',
    };
  }

  // Cas 2 : Export en image (JPEG, PNG ou WebP)
  const { mimeType, ext } = resolveImageMimeAndExt(doc, settings.exportFormat);
  const needsWhiteBg = mimeType === 'image/jpeg';

  if (doc.kind === 'image' && doc.image) {
    onProgress?.(0, 1);
    const canvas = renderWatermarkedImageCanvas(doc.image, settings, needsWhiteBg);
    const blob = await canvasToBlob(
      canvas,
      mimeType,
      mimeType === 'image/png' ? undefined : settings.jpegQuality,
    );
    onProgress?.(1, 1);
    return {
      blob,
      filename: `${baseName}_filigrane.${ext}`,
      mimeType,
    };
  }

  if (doc.kind === 'pdf' && doc.pdfBytes) {
    onProgress?.(0, 1);
    const safePage = Math.max(1, Math.min(currentPage, doc.pageCount));
    const { canvas } = await renderPdfPageToCanvas(doc.id, doc.pdfBytes, safePage, {
      targetScale: 2.4,
      maxDimension: 2600,
    });
    const ctx = canvas.getContext('2d');
    if (ctx) {
      drawWatermarkOnCanvas(ctx, canvas.width, canvas.height, settings);
    }
    const blob = await canvasToBlob(
      canvas,
      mimeType,
      mimeType === 'image/png' ? undefined : settings.jpegQuality,
    );
    onProgress?.(1, 1);
    const pageSuffix = doc.pageCount > 1 ? `_p${safePage}` : '';
    return {
      blob,
      filename: `${baseName}${pageSuffix}_filigrane.${ext}`,
      mimeType,
    };
  }

  throw new Error('Type de document non supporté.');
}

/**
 * Fusionne tous les documents chargés (images + PDF) en un seul PDF aplati et filigrané.
 * Idéal pour regrouper recto + verso d'une pièce d'identité ou un dossier complet.
 */
export async function exportMergedPdf(
  docs: LoadedDocument[],
  settings: WatermarkSettings,
  onProgress?: (completed: number, total: number) => void,
): Promise<ExportResult> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setProducer('Filigrane Local');
  pdfDoc.setCreator('Filigrane Local');

  const totalPages = docs.reduce((sum, d) => sum + d.pageCount, 0);
  let done = 0;
  onProgress?.(0, totalPages);

  for (const doc of docs) {
    await appendDocumentToFlattenedPdf(pdfDoc, doc, settings, () => {
      done += 1;
      onProgress?.(done, totalPages);
    });
  }

  const bytes = await pdfDoc.save();
  const baseName =
    docs.length === 1 ? stripExtension(docs[0].name) : 'dossier_filigrane';

  return {
    blob: new Blob([bytes.buffer as ArrayBuffer], { type: 'application/pdf' }),
    filename: docs.length === 1 ? `${baseName}_filigrane.pdf` : `${baseName}.pdf`,
    mimeType: 'application/pdf',
  };
}

export function triggerDownload(result: ExportResult): void {
  const url = URL.createObjectURL(result.blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = result.filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Laisser le temps au navigateur mobile de démarrer le téléchargement
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function canShareFile(mimeType = 'application/pdf'): boolean {
  if (typeof navigator === 'undefined' || !navigator.share || !navigator.canShare) {
    return false;
  }
  try {
    const ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/jpeg' ? 'jpg' : 'pdf';
    const testFile = new File(['test'], `test.${ext}`, { type: mimeType });
    return navigator.canShare({ files: [testFile] });
  } catch {
    return false;
  }
}

export type ShareOutcome = 'shared' | 'cancelled' | 'needs_gesture' | 'unsupported';

export async function triggerNativeShare(result: ExportResult): Promise<ShareOutcome> {
  if (typeof navigator === 'undefined' || !navigator.share) {
    return 'unsupported';
  }
  const file = new File([result.blob], result.filename, { type: result.mimeType });
  if (navigator.canShare && !navigator.canShare({ files: [file] })) {
    return 'unsupported';
  }
  try {
    await navigator.share({
      files: [file],
      title: result.filename,
    });
    return 'shared';
  } catch (err) {
    if (err instanceof DOMException) {
      if (err.name === 'AbortError') return 'cancelled';
      // Sur iOS Safari, si le calcul PDF a duré trop longtemps, le geste utilisateur expire :
      // on renvoie 'needs_gesture' pour proposer un tap instantané qui ouvre la feuille de partage.
      if (err.name === 'NotAllowedError') return 'needs_gesture';
    }
    return 'unsupported';
  }
}
