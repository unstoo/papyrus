import React, { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import {
  BookMarked,
  Image as ImageIcon,
  ListTree,
  MessageSquare,
  Mic,
  MicOff,
  Search,
  Send,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import {
  COMPANION_PRESETS,
  QUICK_PROMPTS,
  type BookDetail,
  type BookSearchResult,
  type CompanionPresetId,
  type Highlight,
  type HighlightAttachment,
  type OutlineItem,
  type ThreadDetail,
} from '@papyrus/shared';
import { api } from '../lib/api';
import { useVoiceInput } from '../hooks/useVoiceInput';
import { AttachmentStrip } from './AttachmentStrip';
import { AddAttachmentModal } from './AddAttachmentModal';
import { AttachmentLightbox } from './AttachmentLightbox';

export type SidebarTab = 'companion' | 'notes' | 'toc';

interface CompanionPanelProps {
  book: BookDetail;
  tab: SidebarTab;
  onChangeTab: (tab: SidebarTab) => void;
  highlights: Highlight[];
  activeHighlight: Highlight | null;
  activeThread: ThreadDetail | null;
  draftQuestion: string;
  onChangeDraftQuestion: (v: string) => void;
  autoStartVoiceSignal: number;
  autoOpenAddImageSignal: number;
  onSelectHighlight: (h: Highlight) => void;
  onDeleteHighlight: (highlightId: string) => Promise<void>;
  onHighlightAttachmentCountChange: (highlightId: string, count: number) => void;
  onJumpToPage: (pageNumber: number) => void;
  onThreadUpdated: (thread: ThreadDetail) => void;
  onReindexEmbeddings: () => Promise<void>;
}

export const CompanionPanel: React.FC<CompanionPanelProps> = ({
  book,
  tab,
  onChangeTab,
  highlights,
  activeHighlight,
  activeThread,
  draftQuestion,
  onChangeDraftQuestion,
  autoStartVoiceSignal,
  autoOpenAddImageSignal,
  onSelectHighlight,
  onDeleteHighlight,
  onHighlightAttachmentCountChange,
  onJumpToPage,
  onThreadUpdated,
  onReindexEmbeddings,
}) => {
  const [presetId, setPresetId] = useState<CompanionPresetId>('psychology_tutor');
  const [streaming, setStreaming] = useState(false);
  const [streamText, setStreamText] = useState('');
  const [streamError, setStreamError] = useState<string | null>(null);
  const [usedVoiceForDraft, setUsedVoiceForDraft] = useState(false);
  const [voiceLang, setVoiceLang] = useState<'en-US' | 'ru-RU'>('en-US');

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<BookSearchResult | null>(null);
  const [searching, setSearching] = useState(false);

  const [attachments, setAttachments] = useState<HighlightAttachment[]>([]);
  const [attachmentsLoading, setAttachmentsLoading] = useState(false);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [lightboxAttachmentId, setLightboxAttachmentId] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const voice = useVoiceInput({
    lang: voiceLang,
    onTranscript: (text) => {
      onChangeDraftQuestion(text);
      setUsedVoiceForDraft(true);
    },
  });

  useEffect(() => {
    if (activeThread) {
      setPresetId(activeThread.presetId);
      setStreamError(null);
    } else if (activeHighlight) {
      setStreamError(null);
    }
  }, [activeThread?.id, activeThread?.presetId, activeHighlight?.id]);

  useEffect(() => {
    if (autoStartVoiceSignal > 0 && activeHighlight && voice.supported) {
      voice.start(draftQuestion);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStartVoiceSignal]);

  useEffect(() => {
    if (!activeHighlight?.id) {
      setAttachments([]);
      setLightboxAttachmentId(null);
      setAddModalOpen(false);
      return;
    }
    let cancelled = false;
    setAttachmentsLoading(true);
    api
      .listAttachments(activeHighlight.id)
      .then((list) => {
        if (!cancelled) setAttachments(list);
      })
      .catch(() => {
        if (!cancelled) setAttachments([]);
      })
      .finally(() => {
        if (!cancelled) setAttachmentsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeHighlight?.id]);

  useEffect(() => {
    if (autoOpenAddImageSignal > 0 && activeHighlight) {
      setAddModalOpen(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoOpenAddImageSignal]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeThread?.messages.length, streamText]);

  const sendQuestion = async (questionText: string, mode: 'text' | 'voice' | 'preset') => {
    if (!activeHighlight || !questionText.trim() || streaming) return;
    if (voice.listening) voice.stop();

    const trimmed = questionText.trim();
    onChangeDraftQuestion('');
    setUsedVoiceForDraft(false);
    setStreamError(null);
    setStreamText('');
    setStreaming(true);

    let thread = activeThread;
    if (!thread || thread.highlightId !== activeHighlight.id) {
      try {
        thread = await api.getOrCreateThread(activeHighlight.id);
      } catch (err) {
        setStreamError(err instanceof Error ? err.message : 'Failed to start thread');
        setStreaming(false);
        return;
      }
    }

    // Optimistically show user message
    const optimisticThread: ThreadDetail = {
      ...thread,
      presetId,
      messages: [
        ...thread.messages,
        {
          id: `temp-${Date.now()}`,
          threadId: thread.id,
          role: 'user',
          content: trimmed,
          inputMode: mode,
          createdAt: new Date().toISOString(),
        },
      ],
    };
    onThreadUpdated(optimisticThread);

    const controller = new AbortController();
    abortRef.current = controller;

    let acc = '';
    try {
      for await (const ev of api.streamAsk(
        thread.id,
        { question: trimmed, inputMode: mode, presetId },
        controller.signal
      )) {
        if (ev.type === 'delta' && ev.text) {
          acc += ev.text;
          setStreamText(acc);
        } else if (ev.type === 'error') {
          setStreamError(ev.error || 'LLM error');
        } else if (ev.type === 'done') {
          const refreshed = await api.getThread(thread.id);
          onThreadUpdated(refreshed);
        }
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        setStreamError(err instanceof Error ? err.message : 'Connection interrupted');
      }
    } finally {
      setStreaming(false);
      setStreamText('');
      abortRef.current = null;
    }
  };

  const handleStop = () => {
    abortRef.current?.abort();
  };

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) {
      setSearchResults(null);
      return;
    }
    setSearching(true);
    try {
      const res = await api.searchBook(book.id, searchQuery.trim());
      setSearchResults(res);
    } finally {
      setSearching(false);
    }
  };

  const renderOutline = (items: OutlineItem[], depth = 0) => (
    <ul className={depth > 0 ? 'ml-3 border-l border-stone-200 pl-2 dark:border-stone-800' : 'space-y-0.5'}>
      {items.map((item, idx) => (
        <li key={`${depth}-${idx}-${item.title}`}>
          <button
            disabled={item.pageNumber === null}
            onClick={() => item.pageNumber && onJumpToPage(item.pageNumber)}
            className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-xs transition hover:bg-stone-100 disabled:opacity-50 dark:hover:bg-stone-800"
          >
            <span className="line-clamp-1">{item.title}</span>
            {item.pageNumber !== null && (
              <span className="ml-2 shrink-0 text-[11px] text-stone-400">p. {item.pageNumber}</span>
            )}
          </button>
          {item.items.length > 0 && renderOutline(item.items, depth + 1)}
        </li>
      ))}
    </ul>
  );

  return (
    <aside className="flex h-full w-[400px] shrink-0 flex-col border-l border-stone-200 bg-white dark:border-stone-800 dark:bg-[#191816]">
      {/* Tabs */}
      <div className="flex border-b border-stone-200 px-2 pt-2 dark:border-stone-800">
        {[
          { id: 'companion' as const, label: 'Companion', icon: Sparkles },
          { id: 'notes' as const, label: `Notes (${highlights.length})`, icon: BookMarked },
          { id: 'toc' as const, label: 'Contents', icon: ListTree },
        ].map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => onChangeTab(t.id)}
              className={`flex flex-1 items-center justify-center gap-1.5 border-b-2 pb-2.5 pt-1 text-xs font-medium transition ${
                active
                  ? 'border-amber-600 text-amber-700 dark:text-amber-400'
                  : 'border-transparent text-stone-500 hover:text-stone-800 dark:text-stone-400 dark:hover:text-stone-200'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* COMPANION TAB */}
      {tab === 'companion' && (
        <div className="flex min-h-0 flex-1 flex-col">
          {!activeHighlight ? (
            <div className="flex flex-1 flex-col items-center justify-center px-6 text-center text-sm text-stone-500 dark:text-stone-400">
              <Sparkles className="mb-3 h-8 w-8 text-amber-500/70" />
              <p className="font-medium text-stone-700 dark:text-stone-200">
                Select any passage in the PDF
              </p>
              <p className="mt-1 text-xs leading-relaxed">
                Highlight a confusing sentence or concept to ask Gemini via text or voice. Double-click a single word for instant offline EN→RU lookup.
              </p>
            </div>
          ) : (
            <>
              {/* Anchored passage header */}
              <div className="border-b border-stone-200 bg-amber-50/50 p-3.5 dark:border-stone-800 dark:bg-amber-950/15">
                <div className="mb-1.5 flex items-center justify-between text-[11px] text-stone-500 dark:text-stone-400">
                  <button
                    onClick={() => onJumpToPage(activeHighlight.pageNumber)}
                    className="font-medium text-amber-700 hover:underline dark:text-amber-400"
                  >
                    Page {activeHighlight.pageNumber}
                    {activeHighlight.chapterTitle ? ` · ${activeHighlight.chapterTitle}` : ''}
                  </button>
                  <select
                    value={presetId}
                    onChange={(e) => setPresetId(e.target.value as CompanionPresetId)}
                    className="rounded-md border border-stone-200 bg-white px-1.5 py-0.5 text-[11px] text-stone-700 dark:border-stone-700 dark:bg-stone-800 dark:text-stone-200"
                    title="Reading Companion Persona"
                  >
                    {Object.values(COMPANION_PRESETS).map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>
                <blockquote className="line-clamp-4 border-l-2 border-amber-500 pl-2.5 text-xs italic leading-relaxed text-stone-700 dark:text-stone-300">
                  “{activeHighlight.selectedText}”
                </blockquote>
              </div>

              {/* Image Attachments Strip */}
              <AttachmentStrip
                attachments={attachments}
                loading={attachmentsLoading}
                onAddClick={() => setAddModalOpen(true)}
                onSelectAttachment={(att) => setLightboxAttachmentId(att.id)}
              />

              {/* Messages */}
              <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
                {(!activeThread || activeThread.messages.length === 0) && !streaming && (
                  <div className="space-y-2">
                    <p className="text-xs text-stone-500 dark:text-stone-400">
                      Quick prompts for this passage:
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {QUICK_PROMPTS.map((qp) => (
                        <button
                          key={qp.id}
                          onClick={() => void sendQuestion(qp.prompt, 'preset')}
                          className="rounded-full border border-stone-200 bg-stone-50 px-2.5 py-1 text-xs text-stone-700 transition hover:border-amber-400 hover:bg-amber-50 dark:border-stone-700 dark:bg-stone-800 dark:text-stone-200 dark:hover:border-amber-600"
                        >
                          {qp.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {(activeThread?.messages ?? []).map((m) => (
                  <div
                    key={m.id}
                    className={
                      m.role === 'user'
                        ? 'ml-6 rounded-2xl rounded-tr-sm bg-amber-600 px-3.5 py-2.5 text-xs leading-relaxed text-white'
                        : 'rounded-2xl rounded-tl-sm border border-stone-200/80 bg-stone-50 px-3.5 py-3 text-xs text-stone-800 dark:border-stone-800 dark:bg-stone-900/70 dark:text-stone-200'
                    }
                  >
                    {m.role === 'user' ? (
                      <div>
                        {m.inputMode === 'voice' && (
                          <span className="mb-1 inline-flex items-center gap-1 rounded bg-white/20 px-1.5 py-0.5 text-[10px]">
                            <Mic className="h-2.5 w-2.5" /> voice
                          </span>
                        )}
                        <p className="whitespace-pre-wrap">{m.content}</p>
                      </div>
                    ) : (
                      <div className="papyrus-prose">
                        <ReactMarkdown
                          remarkPlugins={[remarkGfm, remarkMath]}
                          rehypePlugins={[rehypeKatex]}
                        >
                          {m.content}
                        </ReactMarkdown>
                      </div>
                    )}
                  </div>
                ))}

                {streaming && (
                  <div className="rounded-2xl rounded-tl-sm border border-amber-200 bg-amber-50/40 px-3.5 py-3 text-xs text-stone-800 dark:border-amber-900/60 dark:bg-amber-950/20 dark:text-stone-200">
                    {streamText ? (
                      <div className="papyrus-prose">
                        <ReactMarkdown
                          remarkPlugins={[remarkGfm, remarkMath]}
                          rehypePlugins={[rehypeKatex]}
                        >
                          {streamText}
                        </ReactMarkdown>
                      </div>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-amber-700 dark:text-amber-400">
                        <Sparkles className="h-3.5 w-3.5 animate-pulse" />
                        Thinking with book context…
                      </span>
                    )}
                  </div>
                )}

                {streamError && (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
                    {streamError}
                  </div>
                )}

                <div ref={messagesEndRef} />
              </div>

              {/* Composer */}
              <div className="border-t border-stone-200 p-3 dark:border-stone-800">
                {voice.error && (
                  <p className="mb-1.5 text-[11px] text-rose-600 dark:text-rose-400">{voice.error}</p>
                )}
                {voice.listening && (
                  <div className="mb-1.5 flex items-center justify-between rounded-lg bg-rose-50 px-2.5 py-1 text-[11px] text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      <span className="h-2 w-2 animate-pulse rounded-full bg-rose-500" />
                      Listening ({voiceLang})…
                    </span>
                    <button onClick={voice.stop} className="underline">
                      Stop
                    </button>
                  </div>
                )}

                <div className="flex items-end gap-1.5">
                  <textarea
                    rows={2}
                    value={draftQuestion}
                    onChange={(e) => onChangeDraftQuestion(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        void sendQuestion(draftQuestion, usedVoiceForDraft ? 'voice' : 'text');
                      }
                    }}
                    placeholder="Ask about this passage… (Enter to send)"
                    className="min-h-[44px] flex-1 resize-none rounded-xl border border-stone-200 bg-stone-50 px-3 py-2 text-xs focus:border-amber-500 focus:outline-none dark:border-stone-700 dark:bg-stone-800/80"
                  />

                  <div className="flex flex-col gap-1">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setVoiceLang((l) => (l === 'en-US' ? 'ru-RU' : 'en-US'))}
                        className="rounded-lg border border-stone-200 px-1.5 py-1 text-[10px] font-semibold text-stone-500 hover:bg-stone-100 dark:border-stone-700 dark:text-stone-400 dark:hover:bg-stone-800"
                        title="Switch voice recognition language (EN / RU)"
                      >
                        {voiceLang === 'en-US' ? 'EN' : 'RU'}
                      </button>
                      <button
                        type="button"
                        disabled={!voice.supported}
                        onClick={() => (voice.listening ? voice.stop() : voice.start(draftQuestion))}
                        className={`rounded-lg p-1.5 transition ${
                          voice.listening
                            ? 'bg-rose-600 text-white'
                            : 'border border-stone-200 text-stone-600 hover:bg-stone-100 disabled:opacity-40 dark:border-stone-700 dark:text-stone-300 dark:hover:bg-stone-800'
                        }`}
                        title={
                          voice.supported
                            ? voice.listening
                              ? 'Stop voice input'
                              : 'Speak question'
                            : 'Voice input requires Chrome/Safari/Edge'
                        }
                      >
                        {voice.listening ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
                      </button>
                    </div>

                    {streaming ? (
                      <button
                        type="button"
                        onClick={handleStop}
                        className="flex items-center justify-center rounded-lg bg-stone-800 py-1.5 text-white hover:bg-stone-700 dark:bg-stone-200 dark:text-stone-900"
                        title="Stop generating"
                      >
                        <Square className="h-3.5 w-3.5 fill-current" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={!draftQuestion.trim()}
                        onClick={() =>
                          void sendQuestion(draftQuestion, usedVoiceForDraft ? 'voice' : 'text')
                        }
                        className="flex items-center justify-center rounded-lg bg-amber-600 py-1.5 text-white transition hover:bg-amber-700 disabled:opacity-40"
                        title="Send question"
                      >
                        <Send className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* NOTES & SEARCH TAB */}
      {tab === 'notes' && (
        <div className="flex min-h-0 flex-1 flex-col">
          <form onSubmit={(e) => void handleSearch(e)} className="border-b border-stone-200 p-3 dark:border-stone-800">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-stone-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search book (EN/RU, keywords or meaning)…"
                className="w-full rounded-xl border border-stone-200 bg-stone-50 py-2 pl-8 pr-3 text-xs focus:border-amber-500 focus:outline-none dark:border-stone-700 dark:bg-stone-800/80"
              />
            </div>
            <div className="mt-2 flex items-center justify-between text-[11px] text-stone-500 dark:text-stone-400">
              <span>
                {book.embeddingStatus === 'ready' && `Hybrid search ready (${book.embeddingModel ?? 'Ollama'})`}
                {book.embeddingStatus === 'indexing' &&
                  `Indexing vectors: ${book.embeddingChunksDone}/${book.embeddingChunksTotal} chunks…`}
                {book.embeddingStatus === 'pending' && 'Queued for vector indexing…'}
                {(book.embeddingStatus === 'unavailable' || book.embeddingStatus === 'error') &&
                  'Lexical FTS5 mode (Ollama unavailable)'}
              </span>
              {book.embeddingStatus !== 'indexing' && (
                <button
                  type="button"
                  onClick={() => void onReindexEmbeddings()}
                  className="text-amber-700 hover:underline dark:text-amber-400"
                >
                  {book.embeddingStatus === 'ready' ? 'Re-index' : 'Index vectors'}
                </button>
              )}
            </div>
          </form>

          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
            {searching && <p className="text-xs text-stone-500">Searching…</p>}

            {searchResults && (
              <div className="space-y-3 border-b border-stone-200 pb-3 dark:border-stone-800">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-stone-500">
                      Search Results
                    </span>
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                        searchResults.mode === 'hybrid'
                          ? 'bg-violet-100 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300'
                          : 'bg-stone-200 text-stone-600 dark:bg-stone-800 dark:text-stone-300'
                      }`}
                    >
                      {searchResults.mode === 'hybrid' ? 'Hybrid FTS5 + Vector' : 'FTS5 Lexical'}
                    </span>
                  </div>
                  <button
                    onClick={() => {
                      setSearchQuery('');
                      setSearchResults(null);
                    }}
                    className="text-[11px] text-amber-700 hover:underline dark:text-amber-400"
                  >
                    Clear
                  </button>
                </div>

                {searchResults.notes.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-medium text-stone-500">In your Q&As</p>
                    {searchResults.notes.map((n, i) => (
                      <button
                        key={`${n.threadId}-${i}`}
                        onClick={() => {
                          const h = highlights.find((x) => x.id === n.highlightId);
                          if (h) onSelectHighlight(h);
                        }}
                        className="w-full rounded-xl border border-amber-200 bg-amber-50/50 p-2.5 text-left text-xs hover:bg-amber-50 dark:border-amber-900/50 dark:bg-amber-950/20"
                      >
                        <div className="mb-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-400">
                          Page {n.pageNumber}
                        </div>
                        <p className="line-clamp-2 text-stone-700 dark:text-stone-300">
                          {n.snippet.replace(/\[\[|\]\]/g, '')}
                        </p>
                      </button>
                    ))}
                  </div>
                )}

                {searchResults.attachments && searchResults.attachments.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-medium text-stone-500">In image annotations</p>
                    {searchResults.attachments.map((a) => (
                      <button
                        key={a.attachmentId}
                        onClick={() => {
                          const h = highlights.find((x) => x.id === a.highlightId);
                          if (h) onSelectHighlight(h);
                        }}
                        className="w-full rounded-xl border border-emerald-200 bg-emerald-50/50 p-2.5 text-left text-xs hover:bg-emerald-50 dark:border-emerald-900/50 dark:bg-emerald-950/20"
                      >
                        <div className="mb-0.5 flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                          <ImageIcon className="h-3 w-3" />
                          Page {a.pageNumber}
                        </div>
                        <p className="line-clamp-2 text-stone-700 dark:text-stone-300">
                          {a.snippet.replace(/\[\[|\]\]/g, '')}
                        </p>
                      </button>
                    ))}
                  </div>
                )}

                {searchResults.pages.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-medium text-stone-500">In book pages</p>
                    {searchResults.pages.map((p, i) => (
                      <button
                        key={`${p.pageNumber}-${i}`}
                        onClick={() => onJumpToPage(p.pageNumber)}
                        className="w-full rounded-xl border border-stone-200 p-2.5 text-left text-xs hover:bg-stone-50 dark:border-stone-800 dark:hover:bg-stone-800/60"
                      >
                        <div className="mb-0.5 flex items-center justify-between text-[11px]">
                          <span className="font-medium text-stone-500">Page {p.pageNumber}</span>
                          <span
                            className={`rounded px-1.5 py-0.2 text-[10px] font-medium ${
                              p.matchType === 'hybrid'
                                ? 'bg-violet-100 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300'
                                : p.matchType === 'semantic'
                                  ? 'bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300'
                                  : 'bg-stone-100 text-stone-600 dark:bg-stone-800 dark:text-stone-400'
                            }`}
                          >
                            {p.matchType}
                          </span>
                        </div>
                        <p className="line-clamp-2 text-stone-700 dark:text-stone-300">
                          {p.snippet.replace(/\[\[|\]\]/g, '')}
                        </p>
                      </button>
                    ))}
                  </div>
                )}

                {searchResults.pages.length === 0 &&
                  searchResults.notes.length === 0 &&
                  (!searchResults.attachments || searchResults.attachments.length === 0) && (
                    <p className="text-xs text-stone-500">No matches found.</p>
                  )}
              </div>
            )}

            {highlights.length === 0 ? (
              <p className="py-8 text-center text-xs text-stone-500">
                No highlights or Q&As yet. Select text in the book to start building your study notes.
              </p>
            ) : (
              highlights.map((h) => (
                <div
                  key={h.id}
                  onClick={() => onSelectHighlight(h)}
                  className={`group cursor-pointer rounded-xl border p-3 transition ${
                    activeHighlight?.id === h.id
                      ? 'border-amber-500 bg-amber-50/50 dark:bg-amber-950/20'
                      : 'border-stone-200/80 hover:border-amber-400/70 dark:border-stone-800'
                  }`}
                >
                  <div className="mb-1 flex items-center justify-between text-[11px] text-stone-500">
                    <span className="font-medium text-amber-700 dark:text-amber-400">
                      Page {h.pageNumber}
                    </span>
                    <div className="flex items-center gap-2">
                      {h.attachmentCount > 0 && (
                        <span
                          className="inline-flex items-center gap-0.5 text-amber-700 dark:text-amber-400"
                          title={`${h.attachmentCount} attached image${h.attachmentCount === 1 ? '' : 's'}`}
                        >
                          <ImageIcon className="h-3 w-3" /> {h.attachmentCount}
                        </span>
                      )}
                      {h.messageCount > 0 && (
                        <span className="inline-flex items-center gap-0.5">
                          <MessageSquare className="h-3 w-3" /> {h.messageCount}
                        </span>
                      )}
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          void onDeleteHighlight(h.id);
                        }}
                        className="rounded p-0.5 text-stone-400 opacity-0 hover:text-rose-600 group-hover:opacity-100"
                        title="Delete highlight"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                  <p className="line-clamp-2 text-xs italic text-stone-700 dark:text-stone-300">
                    “{h.selectedText}”
                  </p>
                  {h.lastQuestion && (
                    <p className="mt-1.5 line-clamp-1 text-[11px] font-medium text-stone-500 dark:text-stone-400">
                      Q: {h.lastQuestion}
                    </p>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TOC TAB */}
      {tab === 'toc' && (
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {book.outline.length === 0 ? (
            <p className="py-8 text-center text-xs text-stone-500">
              This PDF does not include an embedded table of contents.
            </p>
          ) : (
            renderOutline(book.outline)
          )}
        </div>
      )}

      {/* Add Attachment Modal */}
      {addModalOpen && activeHighlight && (
        <AddAttachmentModal
          highlightId={activeHighlight.id}
          passagePreview={activeHighlight.selectedText}
          onClose={() => setAddModalOpen(false)}
          onAdded={(created) => {
            setAttachments((prev) => {
              const next = [...prev, created];
              onHighlightAttachmentCountChange(activeHighlight.id, next.length);
              return next;
            });
          }}
        />
      )}

      {/* Lightbox Viewer */}
      {lightboxAttachmentId && activeHighlight && (
        <AttachmentLightbox
          attachments={attachments}
          activeId={lightboxAttachmentId}
          onSelectId={setLightboxAttachmentId}
          onClose={() => setLightboxAttachmentId(null)}
          onUpdated={(updated) => {
            setAttachments((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
          }}
          onDeleted={(deletedId) => {
            setAttachments((prev) => {
              const next = prev.filter((a) => a.id !== deletedId);
              onHighlightAttachmentCountChange(activeHighlight.id, next.length);
              if (next.length === 0) {
                setLightboxAttachmentId(null);
              } else {
                setLightboxAttachmentId(next[0].id);
              }
              return next;
            });
          }}
        />
      )}
    </aside>
  );
};
