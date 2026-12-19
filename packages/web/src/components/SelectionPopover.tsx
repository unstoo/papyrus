import React, { useEffect, useState } from 'react';
import { BookText, Highlighter, ImagePlus, Mic, Sparkles, X, Loader2 } from 'lucide-react';
import type { DictLookupResponse, HighlightColor, NormalizedRect } from '@papyrus/shared';
import { api } from '../lib/api';

export interface ActiveSelection {
  pageNumber: number;
  selectedText: string;
  prefixText: string;
  suffixText: string;
  rects: NormalizedRect[];
  anchorX: number;
  anchorY: number;
}

interface SelectionPopoverProps {
  selection: ActiveSelection;
  onDismiss: () => void;
  onHighlightOnly: (color: HighlightColor) => void;
  onAskGemini: (prefillQuestion?: string) => void;
  onVoiceAsk: () => void;
  onAttachImage: () => void;
}

const COLORS: Array<{ id: HighlightColor; bg: string }> = [
  { id: 'amber', bg: 'bg-amber-300' },
  { id: 'mint', bg: 'bg-emerald-300' },
  { id: 'sky', bg: 'bg-sky-300' },
  { id: 'rose', bg: 'bg-rose-300' },
  { id: 'violet', bg: 'bg-violet-300' },
];

export const SelectionPopover: React.FC<SelectionPopoverProps> = ({
  selection,
  onDismiss,
  onHighlightOnly,
  onAskGemini,
  onVoiceAsk,
  onAttachImage,
}) => {
  const wordCount = selection.selectedText.trim().split(/\s+/).filter(Boolean).length;
  const shouldAutoDefine = wordCount <= 3 && selection.selectedText.length <= 42;

  const [showDict, setShowDict] = useState(shouldAutoDefine);
  const [dictLoading, setDictLoading] = useState(false);
  const [dictData, setDictData] = useState<DictLookupResponse | null>(null);

  useEffect(() => {
    setShowDict(shouldAutoDefine);
    setDictData(null);
  }, [selection.selectedText, shouldAutoDefine]);

  useEffect(() => {
    if (!showDict) return;
    let cancelled = false;
    setDictLoading(true);
    api
      .lookupDictionary(selection.selectedText, 'ru')
      .then((res) => {
        if (!cancelled) setDictData(res);
      })
      .catch(() => {
        if (!cancelled) setDictData(null);
      })
      .finally(() => {
        if (!cancelled) setDictLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [showDict, selection.selectedText]);

  // Clamp position within viewport
  const left = Math.min(Math.max(16, selection.anchorX - 185), window.innerWidth - 390);
  const top = Math.max(64, selection.anchorY - (showDict ? 230 : 62));

  return (
    <div
      style={{ left, top }}
      className="fixed z-50 w-[372px] rounded-2xl border border-stone-200 bg-white/95 p-2 shadow-xl backdrop-blur dark:border-stone-700 dark:bg-stone-900/95"
      onMouseDown={(e) => e.stopPropagation()}
    >
      {/* Action Bar */}
      <div className="flex items-center justify-between gap-1">
        <div className="flex items-center gap-1">
          <button
            onClick={() => onAskGemini()}
            className="inline-flex items-center gap-1 rounded-xl bg-amber-600 px-2.5 py-1.5 text-xs font-medium text-white transition hover:bg-amber-700"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Ask Gemini
          </button>

          <button
            onClick={onVoiceAsk}
            className="inline-flex items-center gap-1 rounded-xl border border-stone-200 px-2 py-1.5 text-xs font-medium text-stone-700 transition hover:bg-stone-100 dark:border-stone-700 dark:text-stone-200 dark:hover:bg-stone-800"
            title="Ask with voice"
          >
            <Mic className="h-3.5 w-3.5 text-amber-600" />
            Voice
          </button>

          <button
            onClick={onAttachImage}
            className="inline-flex items-center gap-1 rounded-xl border border-stone-200 px-2 py-1.5 text-xs font-medium text-stone-700 transition hover:bg-stone-100 dark:border-stone-700 dark:text-stone-200 dark:hover:bg-stone-800"
            title="Attach an image with annotation to this passage"
          >
            <ImagePlus className="h-3.5 w-3.5 text-amber-600" />
            Image
          </button>

          <button
            onClick={() => setShowDict((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-xl border px-2 py-1.5 text-xs font-medium transition ${
              showDict
                ? 'border-amber-400 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
                : 'border-stone-200 text-stone-700 hover:bg-stone-100 dark:border-stone-700 dark:text-stone-200 dark:hover:bg-stone-800'
            }`}
            title="Offline EN-RU / EN-EN dictionary (0 LLM tokens)"
          >
            <BookText className="h-3.5 w-3.5" />
            Define
          </button>
        </div>

        <button
          onClick={onDismiss}
          className="rounded-lg p-1 text-stone-400 hover:bg-stone-100 hover:text-stone-700 dark:hover:bg-stone-800"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Highlight color dots */}
      <div className="mt-2 flex items-center justify-between border-t border-stone-100 pt-2 dark:border-stone-800">
        <span className="inline-flex items-center gap-1 text-[11px] text-stone-500 dark:text-stone-400">
          <Highlighter className="h-3 w-3" /> Highlight
        </span>
        <div className="flex items-center gap-1.5">
          {COLORS.map((c) => (
            <button
              key={c.id}
              onClick={() => onHighlightOnly(c.id)}
              className={`h-4 w-4 rounded-full ${c.bg} ring-1 ring-black/15 transition hover:scale-110`}
              title={`Highlight (${c.id})`}
            />
          ))}
        </div>
      </div>

      {/* Offline Dictionary Card */}
      {showDict && (
        <div className="mt-2 max-h-56 overflow-y-auto rounded-xl bg-stone-50 p-2.5 text-xs dark:bg-stone-800/70">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="font-semibold text-stone-800 dark:text-stone-100">
              {selection.selectedText.slice(0, 40)}
            </span>
            <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-medium text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
              Offline · 0 tokens
            </span>
          </div>

          {dictLoading ? (
            <div className="flex items-center gap-1.5 py-2 text-stone-500">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Looking up…
            </div>
          ) : dictData && dictData.entries.length > 0 ? (
            <div className="space-y-2">
              {dictData.lemmatized && dictData.matchedTerm && (
                <p className="text-[11px] italic text-stone-500">
                  Base form: <span className="font-medium">{dictData.matchedTerm}</span>
                </p>
              )}
              {dictData.entries.map((entry, idx) => (
                <div
                  key={`${entry.packId}-${idx}`}
                  className="border-t border-stone-200/70 pt-1.5 first:border-t-0 first:pt-0 dark:border-stone-700"
                >
                  <div className="mb-0.5 flex items-center gap-1.5">
                    <span className="rounded bg-stone-200 px-1 py-0.2 text-[10px] font-semibold uppercase text-stone-700 dark:bg-stone-700 dark:text-stone-200">
                      {entry.sourceLang}→{entry.targetLang}
                    </span>
                    {entry.pos && <span className="italic text-stone-500">{entry.pos}</span>}
                    {entry.phonetic && <span className="text-stone-400">{entry.phonetic}</span>}
                  </div>
                  {entry.definitions.map((d, dIdx) => (
                    <p key={dIdx} className="leading-relaxed text-stone-700 dark:text-stone-200">
                      {d.meaning}
                    </p>
                  ))}
                </div>
              ))}
            </div>
          ) : (
            <p className="py-1 text-stone-500 dark:text-stone-400">
              Not in installed offline dictionary packs.
            </p>
          )}

          <button
            onClick={() =>
              onAskGemini(
                `What does "${selection.selectedText.trim()}" mean in this exact psychological context? Include a concise Russian equivalent if helpful.`
              )
            }
            className="mt-2.5 flex w-full items-center justify-center gap-1 rounded-lg border border-amber-300 bg-amber-50/80 py-1.5 text-[11px] font-medium text-amber-800 transition hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
          >
            <Sparkles className="h-3 w-3" />
            Still unclear? Ask Gemini in context
          </button>
        </div>
      )}
    </div>
  );
};
