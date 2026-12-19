import React, { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { Highlight, HighlightColor, NormalizedRect } from '@papyrus/shared';
import type { ActiveSelection } from './SelectionPopover';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const HIGHLIGHT_STYLES: Record<HighlightColor, string> = {
  amber: 'bg-amber-300/40 hover:bg-amber-300/60 border-b-2 border-amber-500/70',
  mint: 'bg-emerald-300/35 hover:bg-emerald-300/55 border-b-2 border-emerald-500/70',
  sky: 'bg-sky-300/35 hover:bg-sky-300/55 border-b-2 border-sky-500/70',
  rose: 'bg-rose-300/35 hover:bg-rose-300/55 border-b-2 border-rose-500/70',
  violet: 'bg-violet-300/35 hover:bg-violet-300/55 border-b-2 border-violet-500/70',
};

interface PdfReaderCanvasProps {
  fileUrl: string;
  pageNumber: number;
  zoom: number;
  highlights: Highlight[];
  activeHighlightId: string | null;
  onNumPagesLoaded?: (numPages: number) => void;
  onSelectText: (sel: ActiveSelection | null) => void;
  onClickHighlight: (highlight: Highlight) => void;
}

export const PdfReaderCanvas: React.FC<PdfReaderCanvasProps> = ({
  fileUrl,
  pageNumber,
  zoom,
  highlights,
  activeHighlightId,
  onNumPagesLoaded,
  onSelectText,
  onClickHighlight,
}) => {
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pageSize, setPageSize] = useState<{ width: number; height: number }>({ width: 0, height: 0 });
  const [isImageOnlyPage, setIsImageOnlyPage] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textLayerRef = useRef<HTMLDivElement>(null);

  // Load PDF document
  useEffect(() => {
    let destroyed = false;
    setLoadError(null);
    const task = pdfjsLib.getDocument({ url: fileUrl });
    task.promise
      .then((doc) => {
        if (destroyed) {
          void doc.destroy();
          return;
        }
        setPdfDoc(doc);
        onNumPagesLoaded?.(doc.numPages);
      })
      .catch((err) => {
        if (!destroyed) {
          setLoadError(err instanceof Error ? err.message : 'Failed to load PDF');
        }
      });

    return () => {
      destroyed = true;
      void task.destroy();
    };
  }, [fileUrl, onNumPagesLoaded]);

  // Render current page + text layer
  useEffect(() => {
    if (!pdfDoc) return;
    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;
    let textLayer: pdfjsLib.TextLayer | null = null;

    async function render() {
      const page = await pdfDoc!.getPage(pageNumber);
      if (cancelled) return;

      const viewport = page.getViewport({ scale: zoom });
      const dpr = window.devicePixelRatio || 1;
      const canvas = canvasRef.current;
      const textDiv = textLayerRef.current;
      if (!canvas || !textDiv) return;

      setPageSize({ width: viewport.width, height: viewport.height });

      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      renderTask = page.render({ canvasContext: ctx, viewport });
      await renderTask.promise;
      if (cancelled) return;

      // Render selectable text layer
      textDiv.innerHTML = '';
      textDiv.style.width = `${viewport.width}px`;
      textDiv.style.height = `${viewport.height}px`;
      textDiv.style.setProperty('--scale-factor', String(zoom));

      const textContent = await page.getTextContent();
      if (cancelled) return;

      setIsImageOnlyPage(textContent.items.length === 0);

      textLayer = new pdfjsLib.TextLayer({
        textContentSource: textContent,
        container: textDiv,
        viewport,
      });
      await textLayer.render();
    }

    render().catch(() => {
      // Ignore cancellation errors during rapid page/zoom changes
    });

    return () => {
      cancelled = true;
      renderTask?.cancel();
      textLayer?.cancel();
    };
  }, [pdfDoc, pageNumber, zoom]);

  const handleMouseUp = () => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !containerRef.current) {
      return;
    }
    const text = sel.toString().replace(/\s+/g, ' ').trim();
    if (!text) return;

    const range = sel.getRangeAt(0);
    if (!containerRef.current.contains(range.commonAncestorContainer)) {
      return;
    }

    const containerRect = containerRef.current.getBoundingClientRect();
    if (containerRect.width === 0 || containerRect.height === 0) return;

    const rawRects = Array.from(range.getClientRects()).filter((r) => r.width > 1 && r.height > 1);
    if (rawRects.length === 0) return;

    const rects: NormalizedRect[] = rawRects.map((r) => ({
      x: Math.min(1, Math.max(0, (r.left - containerRect.left) / containerRect.width)),
      y: Math.min(1, Math.max(0, (r.top - containerRect.top) / containerRect.height)),
      w: Math.min(1, Math.max(0, r.width / containerRect.width)),
      h: Math.min(1, Math.max(0, r.height / containerRect.height)),
    }));

    // Extract prefix/suffix from page textLayer text for W3C TextQuoteSelector
    const fullText = (textLayerRef.current?.textContent || '').replace(/\s+/g, ' ');
    const idx = fullText.toLowerCase().indexOf(text.toLowerCase().slice(0, 60));
    const prefixText = idx > 0 ? fullText.slice(Math.max(0, idx - 64), idx) : '';
    const suffixText =
      idx >= 0 ? fullText.slice(idx + text.length, idx + text.length + 64) : '';

    const firstRect = rawRects[0];
    onSelectText({
      pageNumber,
      selectedText: text,
      prefixText,
      suffixText,
      rects,
      anchorX: firstRect.left + firstRect.width / 2,
      anchorY: firstRect.top,
    });
  };

  const pageHighlights = highlights.filter((h) => h.pageNumber === pageNumber);

  if (loadError) {
    return (
      <div className="rounded-xl border border-rose-200 bg-rose-50 px-6 py-8 text-sm text-rose-700">
        {loadError}
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center">
      {isImageOnlyPage && (
        <div className="mb-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-xs text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
          This page appears to be a scanned image without an embedded text layer. Text selection is unavailable on image-only pages.
        </div>
      )}

      <div
        ref={containerRef}
        onMouseUp={handleMouseUp}
        style={{
          width: pageSize.width || undefined,
          height: pageSize.height || undefined,
        }}
        className="relative overflow-hidden rounded-lg bg-white shadow-lg ring-1 ring-stone-300/70 dark:ring-stone-700"
      >
        <canvas ref={canvasRef} className="block" />

        {/* Selectable PDF.js Text Layer */}
        <div ref={textLayerRef} className="papyrus-text-layer textLayer" />

        {/* Persisted Highlight Overlay */}
        <div className="pointer-events-none absolute inset-0 z-[3]">
          {pageHighlights.map((h) => {
            const isActive = h.id === activeHighlightId;
            return h.rects.map((r, idx) => (
              <button
                key={`${h.id}-${idx}`}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onClickHighlight(h);
                }}
                title={h.lastQuestion ? `Q: ${h.lastQuestion}` : 'Click to open Companion Q&A'}
                style={{
                  left: `${r.x * 100}%`,
                  top: `${r.y * 100}%`,
                  width: `${r.w * 100}%`,
                  height: `${r.h * 100}%`,
                }}
                className={`pointer-events-auto absolute cursor-pointer rounded-[2px] transition ${
                  HIGHLIGHT_STYLES[h.color]
                } ${isActive ? 'ring-2 ring-amber-600 ring-offset-1' : ''}`}
              />
            ));
          })}
        </div>
      </div>
    </div>
  );
};
