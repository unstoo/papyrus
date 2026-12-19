import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Download,
  Moon,
  PanelRightClose,
  PanelRightOpen,
  Sun,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { BookDetail, Highlight, HighlightColor, ThreadDetail } from '@papyrus/shared';
import { api } from '../lib/api';
import { PdfReaderCanvas } from './PdfReaderCanvas';
import { SelectionPopover, type ActiveSelection } from './SelectionPopover';
import { CompanionPanel, type SidebarTab } from './CompanionPanel';

interface ReaderViewProps {
  bookId: string;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onBackToLibrary: () => void;
}

export const ReaderView: React.FC<ReaderViewProps> = ({
  bookId,
  darkMode,
  onToggleDarkMode,
  onBackToLibrary,
}) => {
  const [book, setBook] = useState<BookDetail | null>(null);
  const [pageNumber, setPageNumber] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [zoom, setZoom] = useState(1.15);
  const [highlights, setHighlights] = useState<Highlight[]>([]);
  const [selection, setSelection] = useState<ActiveSelection | null>(null);
  const [activeHighlight, setActiveHighlight] = useState<Highlight | null>(null);
  const [activeThread, setActiveThread] = useState<ThreadDetail | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('companion');
  const [draftQuestion, setDraftQuestion] = useState('');
  const [voiceTrigger, setVoiceTrigger] = useState(0);
  const [addImageTrigger, setAddImageTrigger] = useState(0);

  const saveTimerRef = useRef<number | null>(null);

  const loadBook = useCallback(async () => {
    const [b, hs] = await Promise.all([api.getBook(bookId), api.listHighlights(bookId)]);
    setBook(b);
    setPageNumber(b.lastPage);
    setPageInput(String(b.lastPage));
    setZoom(b.zoomLevel || 1.15);
    setHighlights(hs);
  }, [bookId]);

  useEffect(() => {
    void loadBook();
  }, [loadBook]);

  // Poll embedding progress while indexing in background
  useEffect(() => {
    if (!book || (book.embeddingStatus !== 'indexing' && book.embeddingStatus !== 'pending')) {
      return;
    }
    const timer = window.setInterval(() => {
      void api.getBook(book.id).then((updated) => setBook(updated)).catch(() => {});
    }, 2500);
    return () => window.clearInterval(timer);
  }, [book?.id, book?.embeddingStatus]);

  // Persist reading state (debounced)
  useEffect(() => {
    if (!book) return;
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      void api.updateBookState(book.id, { lastPage: pageNumber, zoomLevel: zoom });
    }, 500);
    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    };
  }, [book?.id, pageNumber, zoom]);

  const goToPage = useCallback(
    (target: number) => {
      if (!book) return;
      const clamped = Math.min(Math.max(1, target), book.pageCount);
      setPageNumber(clamped);
      setPageInput(String(clamped));
      setSelection(null);
    },
    [book]
  );

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'Escape') {
        setSelection(null);
      } else if (e.key === 'ArrowRight') {
        goToPage(pageNumber + 1);
      } else if (e.key === 'ArrowLeft') {
        goToPage(pageNumber - 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [goToPage, pageNumber]);

  const createHighlightFromSelection = async (color: HighlightColor = 'amber') => {
    if (!book || !selection) return null;
    const h = await api.createHighlight(book.id, {
      pageNumber: selection.pageNumber,
      selectedText: selection.selectedText,
      prefixText: selection.prefixText,
      suffixText: selection.suffixText,
      rects: selection.rects,
      color,
    });
    setHighlights((prev) => [...prev, h]);
    window.getSelection()?.removeAllRanges();
    setSelection(null);
    return h;
  };

  const openHighlightPanel = async (h: Highlight) => {
    setActiveHighlight(h);
    setSidebarOpen(true);
    setSidebarTab('companion');
    if (h.pageNumber !== pageNumber) {
      goToPage(h.pageNumber);
    }
    if (h.threadId) {
      try {
        const thread = await api.getThread(h.threadId);
        setActiveThread(thread);
      } catch {
        setActiveThread(null);
      }
    } else {
      setActiveThread(null);
    }
  };

  const handleAskGeminiFromSelection = async (prefill?: string) => {
    const h = await createHighlightFromSelection('amber');
    if (!h) return;
    if (prefill) setDraftQuestion(prefill);
    await openHighlightPanel(h);
  };

  const handleVoiceAskFromSelection = async () => {
    const h = await createHighlightFromSelection('amber');
    if (!h) return;
    await openHighlightPanel(h);
    setVoiceTrigger((n) => n + 1);
  };

  const handleAttachImageFromSelection = async () => {
    const h = await createHighlightFromSelection('amber');
    if (!h) return;
    await openHighlightPanel(h);
    setAddImageTrigger((n) => n + 1);
  };

  const handleHighlightAttachmentCountChange = useCallback((highlightId: string, count: number) => {
    setHighlights((prev) =>
      prev.map((h) => (h.id === highlightId ? { ...h, attachmentCount: count } : h))
    );
    setActiveHighlight((prev) =>
      prev && prev.id === highlightId ? { ...prev, attachmentCount: count } : prev
    );
    setActiveThread((prev) =>
      prev && prev.highlightId === highlightId
        ? { ...prev, highlight: { ...prev.highlight, attachmentCount: count } }
        : prev
    );
  }, []);

  const handleDeleteHighlight = async (highlightId: string) => {
    await api.deleteHighlight(highlightId);
    setHighlights((prev) => prev.filter((h) => h.id !== highlightId));
    if (activeHighlight?.id === highlightId) {
      setActiveHighlight(null);
    }
    if (activeThread?.highlightId === highlightId) {
      setActiveThread(null);
    }
  };

  const handleThreadUpdated = (updated: ThreadDetail) => {
    setActiveThread(updated);
    setActiveHighlight((prev) =>
      prev && prev.id === updated.highlightId
        ? {
            ...prev,
            threadId: updated.id,
            messageCount: updated.messages.length,
            lastQuestion:
              updated.messages.find((m) => m.role === 'user')?.content ?? prev.lastQuestion,
          }
        : prev
    );
    setHighlights((prev) =>
      prev.map((h) =>
        h.id === updated.highlightId
          ? {
              ...h,
              threadId: updated.id,
              messageCount: updated.messages.length,
              lastQuestion:
                updated.messages.find((m) => m.role === 'user')?.content ?? h.lastQuestion,
            }
          : h
      )
    );
  };

  if (!book) {
    return (
      <div className="flex h-screen items-center justify-center bg-[#F7F4EE] text-sm text-stone-500 dark:bg-[#141311]">
        Loading book…
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col bg-[#EFECE5] text-[#1F1D1A] dark:bg-[#121110] dark:text-[#ECE8DF]">
      {/* Top Toolbar */}
      <header className="flex h-13 shrink-0 items-center justify-between border-b border-stone-200 bg-white/95 px-4 backdrop-blur dark:border-stone-800 dark:bg-[#191816]/95">
        <div className="flex min-w-0 items-center gap-3">
          <button
            onClick={onBackToLibrary}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-stone-600 transition hover:bg-stone-100 dark:text-stone-300 dark:hover:bg-stone-800"
          >
            <ArrowLeft className="h-4 w-4" />
            Library
          </button>
          <span className="h-4 w-px bg-stone-200 dark:bg-stone-700" />
          <h1 className="truncate text-sm font-semibold">{book.title}</h1>
        </div>

        {/* Center Page & Zoom Controls */}
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 rounded-xl border border-stone-200 bg-stone-50 px-1.5 py-1 dark:border-stone-700 dark:bg-stone-800/70">
            <button
              onClick={() => goToPage(pageNumber - 1)}
              disabled={pageNumber <= 1}
              className="rounded p-1 hover:bg-stone-200/70 disabled:opacity-30 dark:hover:bg-stone-700"
              title="Previous page (←)"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const parsed = Number(pageInput);
                if (!Number.isNaN(parsed)) goToPage(parsed);
              }}
              className="flex items-center gap-1 text-xs"
            >
              <input
                type="text"
                value={pageInput}
                onChange={(e) => setPageInput(e.target.value)}
                className="w-10 rounded bg-white py-0.5 text-center font-medium ring-1 ring-stone-200 focus:outline-none focus:ring-amber-500 dark:bg-stone-900 dark:ring-stone-700"
              />
              <span className="text-stone-500">/ {book.pageCount}</span>
            </form>
            <button
              onClick={() => goToPage(pageNumber + 1)}
              disabled={pageNumber >= book.pageCount}
              className="rounded p-1 hover:bg-stone-200/70 disabled:opacity-30 dark:hover:bg-stone-700"
              title="Next page (→)"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <div className="hidden items-center gap-1 rounded-xl border border-stone-200 bg-stone-50 px-1.5 py-1 sm:flex dark:border-stone-700 dark:bg-stone-800/70">
            <button
              onClick={() => setZoom((z) => Math.max(0.6, +(z - 0.15).toFixed(2)))}
              className="rounded p-1 hover:bg-stone-200/70 dark:hover:bg-stone-700"
              title="Zoom out"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <span className="w-10 text-center text-xs font-medium">{Math.round(zoom * 100)}%</span>
            <button
              onClick={() => setZoom((z) => Math.min(2.5, +(z + 0.15).toFixed(2)))}
              className="rounded p-1 hover:bg-stone-200/70 dark:hover:bg-stone-700"
              title="Zoom in"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Right Controls */}
        <div className="flex items-center gap-1.5">
          <a
            href={api.exportMarkdownUrl(book.id)}
            className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2.5 py-1.5 text-xs font-medium text-stone-600 transition hover:bg-stone-100 dark:border-stone-700 dark:text-stone-300 dark:hover:bg-stone-800"
            title="Export highlights & Q&As as Markdown"
          >
            <Download className="h-3.5 w-3.5" />
            <span className="hidden md:inline">Export MD</span>
          </a>

          <button
            onClick={onToggleDarkMode}
            className="rounded-lg border border-stone-200 p-1.5 text-stone-600 hover:bg-stone-100 dark:border-stone-700 dark:text-stone-300 dark:hover:bg-stone-800"
            title="Toggle theme"
          >
            {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>

          <button
            onClick={() => setSidebarOpen((v) => !v)}
            className="rounded-lg border border-stone-200 p-1.5 text-stone-600 hover:bg-stone-100 dark:border-stone-700 dark:text-stone-300 dark:hover:bg-stone-800"
            title={sidebarOpen ? 'Hide companion sidebar' : 'Show companion sidebar'}
          >
            {sidebarOpen ? (
              <PanelRightClose className="h-4 w-4" />
            ) : (
              <PanelRightOpen className="h-4 w-4" />
            )}
          </button>
        </div>
      </header>

      {/* Main Split Body */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <main
          className="min-w-0 flex-1 overflow-auto px-6 py-8"
          onMouseDown={() => setSelection(null)}
        >
          <PdfReaderCanvas
            fileUrl={api.bookFileUrl(book.id)}
            pageNumber={pageNumber}
            zoom={zoom}
            highlights={highlights}
            activeHighlightId={activeHighlight?.id ?? null}
            onSelectText={setSelection}
            onClickHighlight={(h) => void openHighlightPanel(h)}
          />
        </main>

        {sidebarOpen && (
          <CompanionPanel
            book={book}
            tab={sidebarTab}
            onChangeTab={setSidebarTab}
            highlights={highlights}
            activeHighlight={activeHighlight}
            activeThread={activeThread}
            draftQuestion={draftQuestion}
            onChangeDraftQuestion={setDraftQuestion}
            autoStartVoiceSignal={voiceTrigger}
            autoOpenAddImageSignal={addImageTrigger}
            onSelectHighlight={(h) => void openHighlightPanel(h)}
            onDeleteHighlight={handleDeleteHighlight}
            onHighlightAttachmentCountChange={handleHighlightAttachmentCountChange}
            onJumpToPage={goToPage}
            onThreadUpdated={handleThreadUpdated}
            onReindexEmbeddings={async () => {
              await api.reindexEmbeddings(book.id);
              const updated = await api.getBook(book.id);
              setBook(updated);
            }}
          />
        )}
      </div>

      {selection && (
        <SelectionPopover
          selection={selection}
          onDismiss={() => setSelection(null)}
          onHighlightOnly={(color) => void createHighlightFromSelection(color)}
          onAskGemini={(prefill) => void handleAskGeminiFromSelection(prefill)}
          onVoiceAsk={() => void handleVoiceAskFromSelection()}
          onAttachImage={() => void handleAttachImageFromSelection()}
        />
      )}
    </div>
  );
};
