import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { LoadedDocument } from '../types';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const pdfProxyCache = new Map<
  string,
  { loadingTask: pdfjsLib.PDFDocumentLoadingTask; proxy: pdfjsLib.PDFDocumentProxy }
>();

export const MAX_FILE_SIZE_BYTES = 50 * 1024 * 1024;
export const MAX_PDF_PAGES = 100;
export const MAX_CANVAS_PIXELS = 16_777_216;

export const isHeicFile = (file: File) =>
  /image\/hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name);

export const isPdfFile = (file: File) =>
  file.type === 'application/pdf' || /\.pdf$/i.test(file.name);

export const isSvgFile = (file: File) =>
  /image\/svg\+xml/i.test(file.type) || /\.svgz?$/i.test(file.name);

export function validateIncomingFile(file: File): void {
  if (file.size > MAX_FILE_SIZE_BYTES) {
    throw new Error('Fichier trop volumineux (limite : 50 Mo).');
  }
  if (isSvgFile(file)) {
    throw new Error('Les fichiers SVG ne sont pas pris en charge pour des raisons de sécurité.');
  }
  if (file.type && !isPdfFile(file) && !isHeicFile(file) && !/^image\/(jpeg|jpg|png|webp|gif|avif|bmp)$/i.test(file.type)) {
    throw new Error('Format de fichier non pris en charge.');
  }
}

function loadImageElement(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Impossible de décoder cette image.'));
    img.src = url;
  });
}

async function decodeImageFile(file: File) {
  const initialUrl = URL.createObjectURL(file);
  try {
    return {
      img: await loadImageElement(initialUrl),
      objectUrl: initialUrl,
      mimeType: file.type || 'image/jpeg',
    };
  } catch (err) {
    URL.revokeObjectURL(initialUrl);
    if (!isHeicFile(file)) throw err;

    const { heicTo } = await import('heic-to/csp');
    const converted = await heicTo({ blob: file, type: 'image/png' });
    const convertedUrl = URL.createObjectURL(converted);
    try {
      return { img: await loadImageElement(convertedUrl), objectUrl: convertedUrl, mimeType: 'image/png' };
    } catch {
      URL.revokeObjectURL(convertedUrl);
      throw new Error('Échec de la conversion du fichier HEIC.');
    }
  }
}

async function getPdfProxy(docId: string, pdfBytes: Uint8Array) {
  const existing = pdfProxyCache.get(docId);
  if (existing) return existing.proxy;

  // Copie (.slice()) car pdf.js transfère le buffer au Web Worker
  const loadingTask = pdfjsLib.getDocument({
    data: pdfBytes.slice(),
    useWorkerFetch: false,
    enableXfa: false,
  });
  const proxy = await loadingTask.promise;
  pdfProxyCache.set(docId, { loadingTask, proxy });
  return proxy;
}

function createCanvas(width: number, height: number, fillWhite = false) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Contexte Canvas 2D indisponible.');
  if (fillWhite) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  return { canvas, ctx };
}

export function disposeLoadedDocument(doc: LoadedDocument): void {
  if (doc.objectUrl) URL.revokeObjectURL(doc.objectUrl);
  if (doc.pdfBytes) doc.pdfBytes.fill(0);
  const entry = pdfProxyCache.get(doc.id);
  if (entry) {
    void entry.loadingTask.destroy();
    pdfProxyCache.delete(doc.id);
  }
}

export async function loadDocumentFile(file: File): Promise<LoadedDocument> {
  validateIncomingFile(file);
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  if (isPdfFile(file)) {
    const pdfBytes = new Uint8Array(await file.arrayBuffer());
    const proxy = await getPdfProxy(id, pdfBytes);
    if (proxy.numPages > MAX_PDF_PAGES) {
      const entry = pdfProxyCache.get(id);
      if (entry) {
        void entry.loadingTask.destroy();
        pdfProxyCache.delete(id);
      }
      pdfBytes.fill(0);
      throw new Error(`Ce PDF dépasse la limite de ${MAX_PDF_PAGES} pages.`);
    }
    return { id, name: file.name, kind: 'pdf', mimeType: 'application/pdf', pageCount: proxy.numPages, pdfBytes };
  }
  const { img, objectUrl, mimeType } = await decodeImageFile(file);
  return { id, name: file.name, kind: 'image', mimeType, pageCount: 1, image: img, objectUrl };
}

export function computeSafeScale(width: number, height: number, targetScale: number, maxDimension: number): number {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  const largest = Math.max(safeW, safeH);
  const scaleByDim = largest * targetScale > maxDimension ? maxDimension / largest : targetScale;
  const scaleByArea = Math.sqrt(MAX_CANVAS_PIXELS / (safeW * safeH));
  return Math.max(0.01, Math.min(scaleByDim, scaleByArea));
}

export function renderImageToCanvas(img: HTMLImageElement, maxDimension: number, fillWhite = false) {
  const scale = computeSafeScale(img.naturalWidth, img.naturalHeight, 1, maxDimension);
  const { canvas, ctx } = createCanvas(img.naturalWidth * scale, img.naturalHeight * scale, fillWhite);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas;
}

export async function renderPdfPageToCanvas(
  docId: string,
  pdfBytes: Uint8Array,
  pageNumber: number,
  { targetScale = 2.0, maxDimension = 2400 } = {},
) {
  const page = await (await getPdfProxy(docId, pdfBytes)).getPage(pageNumber);
  const baseViewport = page.getViewport({ scale: 1 });
  const clampedScale = computeSafeScale(baseViewport.width, baseViewport.height, targetScale, maxDimension);
  const viewport = page.getViewport({ scale: clampedScale });
  const { canvas, ctx } = createCanvas(viewport.width, viewport.height, true);
  await page.render({ canvasContext: ctx, canvas, viewport }).promise;
  return { canvas, pageWidthPt: baseViewport.width, pageHeightPt: baseViewport.height };
}
