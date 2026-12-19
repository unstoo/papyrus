import React, { useCallback, useRef, useState } from 'react';
import {
  BookOpen,
  BookText,
  CheckCircle2,
  AlertTriangle,
  MessageSquare,
  Trash2,
  Upload,
  Moon,
  Sun,
  Loader2,
} from 'lucide-react';
import type { BookSummary, HealthResponse } from '@papyrus/shared';
import { api } from '../lib/api';

interface LibraryViewProps {
  books: BookSummary[];
  health: HealthResponse | null;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onOpenBook: (bookId: string) => void;
  onRefresh: () => Promise<void>;
}

export const LibraryView: React.FC<LibraryViewProps> = ({
  books,
  health,
  darkMode,
  onToggleDarkMode,
  onOpenBook,
  onRefresh,
}) => {
  const [dragging, setDragging] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFiles = useCallback(
    async (files: FileList | null) => {
      if (!files || files.length === 0) return;
      const file = files[0];
      if (!file.name.toLowerCase().endsWith('.pdf')) {
        setError('Please select a PDF file (.pdf).');
        return;
      }
      setError(null);
      setImporting(true);
      try {
        const res = await api.importBook(file);
        await onRefresh();
        onOpenBook(res.book.id);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to import PDF');
      } finally {
        setImporting(false);
      }
    },
    [onOpenBook, onRefresh]
  );

  const handleDelete = async (e: React.MouseEvent, book: BookSummary) => {
    e.stopPropagation();
    if (!window.confirm(`Delete "${book.title}" and all its highlights & Q&As?`)) return;
    await api.deleteBook(book.id);
    await onRefresh();
  };

  return (
    <div className="min-h-screen bg-[#F7F4EE] text-[#1F1D1A] dark:bg-[#141311] dark:text-[#ECE8DF]">
      <header className="sticky top-0 z-10 border-b border-stone-200/80 bg-[#F7F4EE]/90 backdrop-blur dark:border-stone-800 dark:bg-[#141311]/90">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-600 text-white shadow-sm">
              <BookOpen className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-semibold tracking-tight">Papyrus</h1>
              <p className="text-xs text-stone-500 dark:text-stone-400">
                Local-first PDF reader & psychology study companion
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {health && (
              <div className="hidden items-center gap-2 text-xs sm:flex">
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-medium ${
                    health.llm.ok
                      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                      : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                  }`}
                  title={health.llm.message}
                >
                  {health.llm.ok ? (
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  ) : (
                    <AlertTriangle className="h-3.5 w-3.5" />
                  )}
                  {health.llm.ok ? `agy ${health.llm.version ?? ''}` : 'agy CLI offline'}
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-medium ${
                    health.embeddings?.ok
                      ? 'bg-violet-100 text-violet-800 dark:bg-violet-950/60 dark:text-violet-300'
                      : 'bg-stone-200/80 text-stone-600 dark:bg-stone-800 dark:text-stone-400'
                  }`}
                  title={health.embeddings?.message}
                >
                  {health.embeddings?.ok ? `Ollama: ${health.embeddings.model}` : 'Embeddings offline'}
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-stone-200/80 px-2.5 py-1 font-medium text-stone-700 dark:bg-stone-800 dark:text-stone-300">
                  <BookText className="h-3.5 w-3.5" />
                  {health.dictionary.packs.length} offline dict packs
                </span>
              </div>
            )}

            <button
              onClick={onToggleDarkMode}
              className="rounded-lg border border-stone-300/80 p-2 text-stone-600 transition hover:bg-stone-200/60 dark:border-stone-700 dark:text-stone-300 dark:hover:bg-stone-800"
              title="Toggle theme"
            >
              {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-6 py-8">
        {/* Dropzone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            void handleFiles(e.dataTransfer.files);
          }}
          onClick={() => !importing && fileInputRef.current?.click()}
          className={`mb-8 flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-10 text-center transition ${
            dragging
              ? 'border-amber-500 bg-amber-50/70 dark:bg-amber-950/20'
              : 'border-stone-300 bg-white/70 hover:border-amber-500/70 hover:bg-white dark:border-stone-700 dark:bg-stone-900/40 dark:hover:bg-stone-900/70'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="application/pdf,.pdf"
            className="hidden"
            onChange={(e) => void handleFiles(e.target.files)}
          />
          {importing ? (
            <div className="flex flex-col items-center gap-2">
              <Loader2 className="h-8 w-8 animate-spin text-amber-600" />
              <p className="text-sm font-medium">Importing & indexing PDF pages locally…</p>
              <p className="text-xs text-stone-500 dark:text-stone-400">
                Extracting text for instant search and MCP context retrieval
              </p>
            </div>
          ) : (
            <>
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
                <Upload className="h-6 w-6" />
              </div>
              <p className="text-sm font-semibold">Drop a PDF book here, or click to import</p>
              <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">
                Stored locally in your Papyrus library · Offline EN→RU & EN→EN dictionary · Context-linked Q&A
              </p>
            </>
          )}
        </div>

        {error && (
          <div className="mb-6 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
            {error}
          </div>
        )}

        {/* Books Grid */}
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-stone-500 dark:text-stone-400">
            Your Library ({books.length})
          </h2>
        </div>

        {books.length === 0 ? (
          <div className="rounded-2xl border border-stone-200/80 bg-white/60 px-6 py-12 text-center text-sm text-stone-500 dark:border-stone-800 dark:bg-stone-900/30 dark:text-stone-400">
            No books imported yet. Drop your first psychology PDF above to start reading.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {books.map((book) => {
              const progress = Math.min(100, Math.round((book.lastPage / Math.max(1, book.pageCount)) * 100));
              return (
                <div
                  key={book.id}
                  onClick={() => onOpenBook(book.id)}
                  className="group relative flex cursor-pointer flex-col justify-between rounded-2xl border border-stone-200/90 bg-white p-5 shadow-xs transition hover:-translate-y-0.5 hover:border-amber-400/70 hover:shadow-md dark:border-stone-800 dark:bg-stone-900/70 dark:hover:border-amber-600/60"
                >
                  <div>
                    <div className="mb-2 flex items-start justify-between gap-2">
                      <h3 className="line-clamp-2 text-base font-semibold leading-snug group-hover:text-amber-700 dark:group-hover:text-amber-400">
                        {book.title}
                      </h3>
                      <button
                        onClick={(e) => void handleDelete(e, book)}
                        className="rounded-lg p-1.5 text-stone-400 opacity-0 transition hover:bg-rose-50 hover:text-rose-600 group-hover:opacity-100 dark:hover:bg-rose-950/40"
                        title="Delete book"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                    {book.author && (
                      <p className="mb-4 line-clamp-1 text-xs text-stone-500 dark:text-stone-400">
                        {book.author}
                      </p>
                    )}
                  </div>

                  <div className="mt-4 space-y-2.5">
                    <div className="flex items-center justify-between text-xs text-stone-500 dark:text-stone-400">
                      <span>
                        Page {book.lastPage} / {book.pageCount}
                      </span>
                      <span>{progress}%</span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-stone-200 dark:bg-stone-800">
                      <div
                        className="h-full rounded-full bg-amber-600 transition-all"
                        style={{ width: `${progress}%` }}
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-2 pt-1 text-xs text-stone-500 dark:text-stone-400">
                      <span className="inline-flex items-center gap-1">
                        <MessageSquare className="h-3.5 w-3.5 text-amber-600" />
                        {book.threadCount} Q&A
                      </span>
                      <span>·</span>
                      <span>{book.highlightCount} highlights</span>
                      {book.embeddingStatus === 'ready' && (
                        <span className="ml-auto rounded-full bg-violet-100 px-2 py-0.5 text-[10px] font-medium text-violet-700 dark:bg-violet-950/50 dark:text-violet-300">
                          Hybrid Ready
                        </span>
                      )}
                      {book.embeddingStatus === 'indexing' && (
                        <span className="ml-auto inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-medium text-amber-700 dark:bg-amber-950/50 dark:text-amber-300">
                          <Loader2 className="h-2.5 w-2.5 animate-spin" />
                          Embed {book.embeddingChunksDone}/{book.embeddingChunksTotal}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
};
