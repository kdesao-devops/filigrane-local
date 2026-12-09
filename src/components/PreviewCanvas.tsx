import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Eye, EyeOff, Loader2 } from 'lucide-react';
import type { LoadedDocument, WatermarkSettings } from '../types';
import { renderImageToCanvas, renderPdfPageToCanvas } from '../engine/documentLoader';
import { drawWatermarkOnCanvas, generateCryptoSeed } from '../engine/watermark';

const PREVIEW_MAX_DIM = 1500;

function clearCanvas(canvas: HTMLCanvasElement | null) {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}

export function PreviewCanvas({
  doc, currentPage, onPageChange, settings,
}: {
  doc: LoadedDocument; currentPage: number; onPageChange: (page: number) => void; settings: WatermarkSettings;
}) {
  const displayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const baseCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewSeedRef = useRef<Uint32Array>(generateCryptoSeed());
  const [baseReadyVersion, setBaseReadyVersion] = useState(0);
  const [isRenderingPage, setIsRenderingPage] = useState(false);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [showOriginal, setShowOriginal] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setRenderError(null);

    function replaceBaseCanvas(next: HTMLCanvasElement) {
      clearCanvas(baseCanvasRef.current);
      baseCanvasRef.current = next;
      setBaseReadyVersion((v) => v + 1);
    }

    async function prepareBase() {
      try {
        if (doc.kind === 'image' && doc.image) {
          replaceBaseCanvas(renderImageToCanvas(doc.image, PREVIEW_MAX_DIM));
          setIsRenderingPage(false);
          return;
        }
        if (doc.kind === 'pdf' && doc.pdfBytes) {
          setIsRenderingPage(true);
          const safePage = Math.max(1, Math.min(currentPage, doc.pageCount));
          const { canvas } = await renderPdfPageToCanvas(doc.id, doc.pdfBytes, safePage, {
            targetScale: 1.75,
            maxDimension: PREVIEW_MAX_DIM,
          });
          if (!cancelled) {
            replaceBaseCanvas(canvas);
          } else {
            clearCanvas(canvas);
          }
        }
      } catch (err) {
        if (!cancelled) setRenderError(err instanceof Error ? err.message : 'Erreur de rendu PDF.');
      } finally {
        if (!cancelled) setIsRenderingPage(false);
      }
    }

    void prepareBase();
    return () => {
      cancelled = true;
    };
  }, [doc, currentPage]);

  useEffect(
    () => () => {
      clearCanvas(baseCanvasRef.current);
      baseCanvasRef.current = null;
      clearCanvas(displayCanvasRef.current);
    },
    [],
  );

  useEffect(() => {
    const base = baseCanvasRef.current;
    const display = displayCanvasRef.current;
    if (!base || !display) return;

    const frame = requestAnimationFrame(() => {
      if (display.width !== base.width || display.height !== base.height) {
        display.width = base.width;
        display.height = base.height;
      }
      const ctx = display.getContext('2d');
      if (!ctx) return;

      ctx.clearRect(0, 0, display.width, display.height);
      ctx.drawImage(base, 0, 0);
      if (!showOriginal) drawWatermarkOnCanvas(ctx, display.width, display.height, settings, previewSeedRef.current);
    });

    return () => cancelAnimationFrame(frame);
  }, [baseReadyVersion, settings, showOriginal]);

  return (
    <div className="preview-stage">
      <div className="preview-toolbar">
        <div className="preview-meta">
          <span className="preview-filename" title={doc.name}>{doc.name}</span>
          <span className="preview-badge">
            {doc.kind === 'pdf'
              ? `PDF · ${doc.pageCount} page${doc.pageCount > 1 ? 's' : ''}`
              : `${doc.image?.naturalWidth ?? 0} × ${doc.image?.naturalHeight ?? 0} px`}
          </span>
        </div>

        <button
          type="button"
          className={`btn-ghost btn-sm ${showOriginal ? 'is-active' : ''}`}
          onClick={() => setShowOriginal((v) => !v)}
          title="Comparer avec l'original sans filigrane"
        >
          {showOriginal ? <EyeOff size={15} /> : <Eye size={15} />}
          <span>{showOriginal ? 'Original' : 'Aperçu'}</span>
        </button>
      </div>

      <div className="preview-canvas-wrap">
        {isRenderingPage && (
          <div className="preview-overlay">
            <Loader2 size={24} className="spin" />
            <span>Rendu de la page…</span>
          </div>
        )}

        {renderError ? (
          <div className="preview-error">{renderError}</div>
        ) : (
          <canvas ref={displayCanvasRef} className="preview-canvas" aria-label={`Aperçu du document ${doc.name}`} />
        )}
      </div>

      {doc.pageCount > 1 && (
        <div className="page-nav" role="navigation" aria-label="Pages du PDF">
          <button type="button" className="btn-icon" onClick={() => onPageChange(Math.max(1, currentPage - 1))} disabled={currentPage <= 1} aria-label="Page précédente">
            <ChevronLeft size={18} />
          </button>
          <span className="page-nav-label">Page <strong>{currentPage}</strong> / {doc.pageCount}</span>
          <button type="button" className="btn-icon" onClick={() => onPageChange(Math.min(doc.pageCount, currentPage + 1))} disabled={currentPage >= doc.pageCount} aria-label="Page suivante">
            <ChevronRight size={18} />
          </button>
        </div>
      )}
    </div>
  );
}
