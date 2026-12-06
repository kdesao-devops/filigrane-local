import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Eye, EyeOff, Loader2 } from 'lucide-react';
import type { LoadedDocument, WatermarkSettings } from '../types';
import { renderPdfPageToCanvas } from '../engine/documentLoader';
import { drawWatermarkOnCanvas } from '../engine/watermark';

interface PreviewCanvasProps {
  doc: LoadedDocument;
  currentPage: number;
  onPageChange: (page: number) => void;
  settings: WatermarkSettings;
}

const PREVIEW_MAX_DIM = 1500;

export function PreviewCanvas({
  doc,
  currentPage,
  onPageChange,
  settings,
}: PreviewCanvasProps) {
  const displayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const baseCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [baseReadyVersion, setBaseReadyVersion] = useState(0);
  const [isRenderingPage, setIsRenderingPage] = useState(false);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [showOriginal, setShowOriginal] = useState(false);

  // 1. Préparer le canvas de base (sans filigrane) uniquement quand le fichier ou la page change
  useEffect(() => {
    let cancelled = false;
    setRenderError(null);

    async function prepareBaseCanvas() {
      if (doc.kind === 'image' && doc.image) {
        const img = doc.image;
        const scale =
          Math.max(img.naturalWidth, img.naturalHeight) > PREVIEW_MAX_DIM
            ? PREVIEW_MAX_DIM / Math.max(img.naturalWidth, img.naturalHeight)
            : 1;

        const w = Math.max(1, Math.round(img.naturalWidth * scale));
        const h = Math.max(1, Math.round(img.naturalHeight * scale));

        const offscreen = document.createElement('canvas');
        offscreen.width = w;
        offscreen.height = h;
        const ctx = offscreen.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, w, h);
        }

        if (!cancelled) {
          baseCanvasRef.current = offscreen;
          setBaseReadyVersion((v) => v + 1);
          setIsRenderingPage(false);
        }
        return;
      }

      if (doc.kind === 'pdf' && doc.pdfBytes) {
        setIsRenderingPage(true);
        try {
          const safePage = Math.max(1, Math.min(currentPage, doc.pageCount));
          const { canvas } = await renderPdfPageToCanvas(
            doc.id,
            doc.pdfBytes,
            safePage,
            { targetScale: 1.75, maxDimension: PREVIEW_MAX_DIM },
          );
          if (!cancelled) {
            baseCanvasRef.current = canvas;
            setBaseReadyVersion((v) => v + 1);
          }
        } catch (err) {
          if (!cancelled) {
            setRenderError(
              err instanceof Error ? err.message : 'Erreur de rendu PDF.',
            );
          }
        } finally {
          if (!cancelled) {
            setIsRenderingPage(false);
          }
        }
      }
    }

    void prepareBaseCanvas();
    return () => {
      cancelled = true;
    };
  }, [doc, currentPage]);

  // 2. Superposer le filigrane en temps réel (60fps) à chaque changement de réglage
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

      if (!showOriginal) {
        drawWatermarkOnCanvas(ctx, display.width, display.height, settings);
      }
    });

    return () => cancelAnimationFrame(frame);
  }, [baseReadyVersion, settings, showOriginal]);

  return (
    <div className="preview-stage">
      <div className="preview-toolbar">
        <div className="preview-meta">
          <span className="preview-filename" title={doc.name}>
            {doc.name}
          </span>
          <span className="preview-badge">
            {doc.kind === 'pdf'
              ? `PDF · ${doc.pageCount} page${doc.pageCount > 1 ? 's' : ''}`
              : `${doc.imageWidth ?? 0} × ${doc.imageHeight ?? 0} px`}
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
          <canvas
            ref={displayCanvasRef}
            className="preview-canvas"
            aria-label={`Aperçu du document ${doc.name}`}
          />
        )}
      </div>

      {doc.pageCount > 1 && (
        <div className="page-nav" role="navigation" aria-label="Pages du PDF">
          <button
            type="button"
            className="btn-icon"
            onClick={() => onPageChange(Math.max(1, currentPage - 1))}
            disabled={currentPage <= 1}
            aria-label="Page précédente"
          >
            <ChevronLeft size={18} />
          </button>
          <span className="page-nav-label">
            Page <strong>{currentPage}</strong> / {doc.pageCount}
          </span>
          <button
            type="button"
            className="btn-icon"
            onClick={() => onPageChange(Math.min(doc.pageCount, currentPage + 1))}
            disabled={currentPage >= doc.pageCount}
            aria-label="Page suivante"
          >
            <ChevronRight size={18} />
          </button>
        </div>
      )}
    </div>
  );
}
