import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import type { LoadedDocument } from '../types';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const pdfProxyCache = new Map<
  string,
  { loadingTask: pdfjsLib.PDFDocumentLoadingTask; proxy: pdfjsLib.PDFDocumentProxy }
>();

export const MAX_FILE_SIZE_BYTES = 50 * 1024 * 1024;
export const MAX_PDF_PAGES = 100;
export const MAX_CANVAS_PIXELS = 16_777_216;

const ALLOWED_MIME_RE = /^image\/(jpeg|jpg|png|webp|gif|avif|bmp)$/i;
const GENERIC_MIME_RE = /^application\/octet-stream$/i;
const ALLOWED_EXT_RE = /\.(pdf|jpe?g|png|webp|gif|avif|bmp|hei[cf])$/i;
const HAS_EXT_RE = /\.[a-z0-9]{1,8}$/i;
const HEIC_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1']);
const AVIF_BRANDS = new Set(['avif', 'avis']);

const SIGNATURE_MIME = {
  pdf: 'application/pdf',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  heic: 'image/heic',
  avif: 'image/avif',
} as const;

export type ValidFileSignature = keyof typeof SIGNATURE_MIME;

export const isHeicFile = (file: File) =>
  /image\/hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name);

export const isPdfFile = (file: File) =>
  file.type === 'application/pdf' || /\.pdf$/i.test(file.name);

export const isSvgFile = (file: File) =>
  /image\/svg\+xml/i.test(file.type) || /\.svgz?$/i.test(file.name);

export function validateIncomingFile(file: File): void {
  if (file.size === 0) {
    throw new Error('Le fichier est vide.');
  }
  if (file.size > MAX_FILE_SIZE_BYTES) {
    throw new Error('Fichier trop volumineux (limite : 50 Mo).');
  }
  if (isSvgFile(file)) {
    throw new Error('Les fichiers SVG ne sont pas pris en charge pour des raisons de sécurité.');
  }
  const hasSpecificMime = Boolean(file.type) && !GENERIC_MIME_RE.test(file.type);
  if (hasSpecificMime) {
    if (!isPdfFile(file) && !isHeicFile(file) && !ALLOWED_MIME_RE.test(file.type)) {
      throw new Error('Format de fichier non pris en charge.');
    }
  } else if (HAS_EXT_RE.test(file.name) && !ALLOWED_EXT_RE.test(file.name)) {
    // Les fichiers sans extension (fréquents sur Android content://) passent vers la validation des magic bytes
    throw new Error('Format de fichier non pris en charge.');
  }
}

function readAscii(bytes: Uint8Array, start: number, len: number): string {
  let out = '';
  const end = Math.min(bytes.length, start + len);
  for (let i = start; i < end; i++) out += String.fromCharCode(bytes[i]);
  return out;
}

export function detectFileSignature(
  header: Uint8Array,
): 'pdf' | 'jpeg' | 'png' | 'gif' | 'webp' | 'bmp' | 'heic' | 'avif' | 'svg_or_markup' | 'unknown' {
  if (header.length < 4) return 'unknown';

  // Détection explicite de SVG / XML / HTML même renommé ou sans MIME
  const textHead = readAscii(header, 0, Math.min(header.length, 256))
    .replace(/^\u00EF\u00BB\u00BF/, '')
    .trimStart();
  if (/^(<\?xml\b|<svg\b|<!doctype\s+(svg|html)\b|<html\b|<script\b)/i.test(textHead)) {
    return 'svg_or_markup';
  }

  // PDF : signature %PDF- dans les premiers octets
  const pdfLimit = Math.min(header.length - 5, 64);
  for (let i = 0; i <= pdfLimit; i++) {
    if (
      header[i] === 0x25 &&
      header[i + 1] === 0x50 &&
      header[i + 2] === 0x44 &&
      header[i + 3] === 0x46 &&
      header[i + 4] === 0x2d
    ) {
      return 'pdf';
    }
  }

  // JPEG : FF D8 FF
  if (header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) return 'jpeg';

  // PNG : 89 50 4E 47 0D 0A 1A 0A
  if (
    header.length >= 8 &&
    header[0] === 0x89 &&
    header[1] === 0x50 &&
    header[2] === 0x4e &&
    header[3] === 0x47 &&
    header[4] === 0x0d &&
    header[5] === 0x0a &&
    header[6] === 0x1a &&
    header[7] === 0x0a
  ) {
    return 'png';
  }

  // GIF : GIF87a / GIF89a
  if (header.length >= 6) {
    const gifSig = readAscii(header, 0, 6);
    if (gifSig === 'GIF87a' || gifSig === 'GIF89a') return 'gif';
  }

  // WebP : RIFF....WEBP
  if (header.length >= 12 && readAscii(header, 0, 4) === 'RIFF' && readAscii(header, 8, 4) === 'WEBP') {
    return 'webp';
  }

  // BMP : BM
  if (header[0] === 0x42 && header[1] === 0x4d) return 'bmp';

  // ISO BMFF (HEIC / HEIF / AVIF) : ....ftyp<brand>
  if (header.length >= 12 && readAscii(header, 4, 4) === 'ftyp') {
    const major = readAscii(header, 8, 4).toLowerCase();
    if (HEIC_BRANDS.has(major)) return 'heic';
    if (AVIF_BRANDS.has(major)) return 'avif';
    const boxSize = Math.min(
      header.length,
      ((header[0] << 24) | (header[1] << 16) | (header[2] << 8) | header[3]) >>> 0 || header.length,
    );
    for (let offset = 16; offset + 4 <= boxSize; offset += 4) {
      const brand = readAscii(header, offset, 4).toLowerCase();
      if (HEIC_BRANDS.has(brand)) return 'heic';
      if (AVIF_BRANDS.has(brand)) return 'avif';
    }
  }

  return 'unknown';
}

export function validateFileMagicBytes(header: Uint8Array): ValidFileSignature {
  const sig = detectFileSignature(header);
  if (sig === 'svg_or_markup') {
    throw new Error('Les fichiers SVG ne sont pas pris en charge pour des raisons de sécurité.');
  }
  if (sig === 'unknown') {
    throw new Error('Format de fichier non reconnu ou non pris en charge.');
  }
  return sig;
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

async function decodeImageFile(file: File, detectedSig: Exclude<ValidFileSignature, 'pdf'>) {
  const resolvedMime = SIGNATURE_MIME[detectedSig];
  const blobForDecode =
    !file.type || GENERIC_MIME_RE.test(file.type) ? new Blob([file], { type: resolvedMime }) : file;
  const initialUrl = URL.createObjectURL(blobForDecode);
  try {
    return {
      img: await loadImageElement(initialUrl),
      objectUrl: initialUrl,
      mimeType: resolvedMime,
    };
  } catch (err) {
    URL.revokeObjectURL(initialUrl);
    if (detectedSig !== 'heic' && !isHeicFile(file)) throw err;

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
    maxImageSize: MAX_CANVAS_PIXELS,
  });
  try {
    const proxy = await loadingTask.promise;
    pdfProxyCache.set(docId, { loadingTask, proxy });
    return proxy;
  } catch (err) {
    void loadingTask.destroy();
    throw err;
  }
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
  const header = new Uint8Array(await file.slice(0, 512).arrayBuffer());
  const detectedSig = validateFileMagicBytes(header);

  const id =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;

  if (detectedSig === 'pdf') {
    const pdfBytes = new Uint8Array(await file.arrayBuffer());
    let proxy: pdfjsLib.PDFDocumentProxy;
    try {
      proxy = await getPdfProxy(id, pdfBytes);
    } catch (err) {
      pdfBytes.fill(0);
      throw err;
    }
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
  const { img, objectUrl, mimeType } = await decodeImageFile(file, detectedSig);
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
