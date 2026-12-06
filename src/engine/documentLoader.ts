import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { LoadedDocument } from '../types';

// Worker bundlé localement pour un fonctionnement 100 % hors-ligne sans CDN
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

// Cache des PDFDocumentProxy + loadingTask en mémoire pour une prévisualisation fluide multi-pages
const pdfProxyCache = new Map<
  string,
  {
    loadingTask: pdfjsLib.PDFDocumentLoadingTask;
    proxy: pdfjsLib.PDFDocumentProxy;
  }
>();

export function isHeicFile(file: File): boolean {
  const lowerName = file.name.toLowerCase();
  return (
    file.type === 'image/heic' ||
    file.type === 'image/heif' ||
    lowerName.endsWith('.heic') ||
    lowerName.endsWith('.heif')
  );
}

export function isPdfFile(file: File): boolean {
  return file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
}

function loadImageElement(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Impossible de décoder cette image."));
    img.src = url;
  });
}

async function decodeImageFile(
  file: File,
): Promise<{ img: HTMLImageElement; objectUrl: string; mimeType: string }> {
  const initialUrl = URL.createObjectURL(file);
  try {
    // Safari (iOS/macOS) décode nativement les HEIC, Chrome/Firefox décodent JPEG/PNG/WebP/AVIF/GIF/BMP
    const img = await loadImageElement(initialUrl);
    return {
      img,
      objectUrl: initialUrl,
      mimeType: file.type || 'image/jpeg',
    };
  } catch (err) {
    URL.revokeObjectURL(initialUrl);

    if (isHeicFile(file)) {
      // Conversion locale HEIC -> PNG via heic2any (chargé à la demande et bundlé hors-ligne)
      const { default: heic2any } = await import('heic2any');
      const converted = await heic2any({
        blob: file,
        toType: 'image/png',
        quality: 0.95,
      });
      const blob = Array.isArray(converted) ? converted[0] : converted;
      const convertedUrl = URL.createObjectURL(blob);
      try {
        const img = await loadImageElement(convertedUrl);
        return { img, objectUrl: convertedUrl, mimeType: 'image/png' };
      } catch {
        URL.revokeObjectURL(convertedUrl);
        throw new Error('Échec de la conversion du fichier HEIC.');
      }
    }

    throw err;
  }
}

export async function getPdfProxy(
  docId: string,
  pdfBytes: Uint8Array,
): Promise<pdfjsLib.PDFDocumentProxy> {
  const existing = pdfProxyCache.get(docId);
  if (existing) return existing.proxy;

  // Toujours passer une copie (.slice()) car pdf.js transfère le buffer au Web Worker
  const loadingTask = pdfjsLib.getDocument({
    data: pdfBytes.slice(),
    useWorkerFetch: false,
    enableXfa: false,
  });
  const proxy = await loadingTask.promise;
  pdfProxyCache.set(docId, { loadingTask, proxy });
  return proxy;
}

export function disposeLoadedDocument(doc: LoadedDocument): void {
  if (doc.objectUrl) {
    URL.revokeObjectURL(doc.objectUrl);
  }
  const entry = pdfProxyCache.get(doc.id);
  if (entry) {
    void entry.loadingTask.destroy();
    pdfProxyCache.delete(doc.id);
  }
}

export async function loadDocumentFile(file: File): Promise<LoadedDocument> {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;

  if (isPdfFile(file)) {
    const buffer = await file.arrayBuffer();
    const pdfBytes = new Uint8Array(buffer);
    const proxy = await getPdfProxy(id, pdfBytes);

    return {
      id,
      file,
      name: file.name,
      kind: 'pdf',
      mimeType: 'application/pdf',
      pageCount: proxy.numPages,
      pdfBytes,
    };
  }

  const { img, objectUrl, mimeType } = await decodeImageFile(file);
  return {
    id,
    file,
    name: file.name,
    kind: 'image',
    mimeType,
    pageCount: 1,
    image: img,
    imageWidth: img.naturalWidth,
    imageHeight: img.naturalHeight,
    objectUrl,
  };
}

export interface RenderedPdfPage {
  canvas: HTMLCanvasElement;
  pageWidthPt: number;
  pageHeightPt: number;
}

/**
 * Rend une page PDF sur un canvas hors-écran avec fond blanc.
 * Plafonne la dimension maximale pour rester stable sur iPhone/iOS Safari.
 */
export async function renderPdfPageToCanvas(
  docId: string,
  pdfBytes: Uint8Array,
  pageNumber: number,
  options: { targetScale?: number; maxDimension?: number } = {},
): Promise<RenderedPdfPage> {
  const proxy = await getPdfProxy(docId, pdfBytes);
  const page = await proxy.getPage(pageNumber);

  const baseViewport = page.getViewport({ scale: 1 });
  const targetScale = options.targetScale ?? 2.0;
  const maxDim = options.maxDimension ?? 2400;

  const largestBaseSide = Math.max(baseViewport.width, baseViewport.height);
  const clampedScale =
    largestBaseSide * targetScale > maxDim
      ? maxDim / largestBaseSide
      : targetScale;

  const viewport = page.getViewport({ scale: Math.max(0.5, clampedScale) });

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Contexte Canvas 2D indisponible.');
  }

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  await page.render({
    canvasContext: ctx,
    canvas,
    viewport,
  }).promise;

  return {
    canvas,
    pageWidthPt: baseViewport.width,
    pageHeightPt: baseViewport.height,
  };
}
