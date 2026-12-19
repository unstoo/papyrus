import React, { useEffect, useRef, useState } from 'react';
import { ImageOff, ImagePlus, Link2, Loader2, Upload, X } from 'lucide-react';
import type { HighlightAttachment } from '@papyrus/shared';
import { api } from '../lib/api';

interface AddAttachmentModalProps {
  highlightId: string;
  passagePreview: string;
  onClose: () => void;
  onAdded: (attachment: HighlightAttachment) => void;
}

type TabMode = 'file' | 'url';

const ALLOWED_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const MAX_BYTES = 15 * 1024 * 1024;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const AddAttachmentModal: React.FC<AddAttachmentModalProps> = ({
  highlightId,
  passagePreview,
  onClose,
  onAdded,
}) => {
  const [tab, setTab] = useState<TabMode>('file');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [filePreviewUrl, setFilePreviewUrl] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  const [urlInput, setUrlInput] = useState('');
  const [urlPreviewError, setUrlPreviewError] = useState(false);

  const [annotation, setAnnotation] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const acceptFile = (file: File) => {
    setError(null);
    if (file.type && !ALLOWED_TYPES.has(file.type)) {
      setError('Only PNG, JPEG, WebP, and GIF images are supported (SVG is not allowed).');
      return;
    }
    if (file.size > MAX_BYTES) {
      setError('Image is larger than the 15 MB limit.');
      return;
    }
    setSelectedFile(file);
  };

  // Manage object URL for selected file preview
  useEffect(() => {
    if (!selectedFile) {
      setFilePreviewUrl(null);
      return;
    }
    const objUrl = URL.createObjectURL(selectedFile);
    setFilePreviewUrl(objUrl);
    return () => URL.revokeObjectURL(objUrl);
  }, [selectedFile]);

  // Support Cmd+V / Ctrl+V clipboard image paste anywhere in the modal
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            setTab('file');
            acceptFile(file);
            return;
          }
        }
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        onClose();
      }
    };
    window.addEventListener('paste', onPaste);
    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => {
      window.removeEventListener('paste', onPaste);
      window.removeEventListener('keydown', onKeyDown, { capture: true });
    };
  }, [onClose]);

  const trimmedUrl = urlInput.trim();
  const isValidHttpUrl = (() => {
    if (!trimmedUrl) return false;
    try {
      const parsed = new URL(trimmedUrl);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  })();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);

    if (tab === 'file') {
      if (!selectedFile) {
        setError('Choose, drop, or paste an image file first.');
        return;
      }
      setSubmitting(true);
      try {
        const created = await api.uploadAttachmentFile(highlightId, selectedFile, annotation);
        onAdded(created);
        onClose();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to upload image');
      } finally {
        setSubmitting(false);
      }
    } else {
      if (!isValidHttpUrl) {
        setError('Enter a valid http:// or https:// image URL.');
        return;
      }
      setSubmitting(true);
      try {
        const created = await api.createUrlAttachment(highlightId, {
          url: trimmedUrl,
          annotation: annotation.trim(),
        });
        onAdded(created);
        onClose();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to attach image URL');
      } finally {
        setSubmitting(false);
      }
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg rounded-2xl border border-stone-200 bg-white shadow-2xl dark:border-stone-700 dark:bg-[#1C1B18]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-stone-200 px-5 py-3.5 dark:border-stone-800">
          <div className="flex items-center gap-2">
            <ImagePlus className="h-4 w-4 text-amber-600 dark:text-amber-400" />
            <h2 className="text-sm font-semibold text-stone-800 dark:text-stone-100">
              Attach Image to Passage
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-stone-400 hover:bg-stone-100 hover:text-stone-700 dark:hover:bg-stone-800 dark:hover:text-stone-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4 p-5">
          {/* Quoted passage */}
          <p className="line-clamp-2 border-l-2 border-amber-500 pl-2.5 text-xs italic text-stone-600 dark:text-stone-400">
            “{passagePreview}”
          </p>

          {/* Source tabs */}
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-stone-100 p-1 dark:bg-stone-800/80">
            <button
              type="button"
              onClick={() => {
                setTab('file');
                setError(null);
              }}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-medium transition ${
                tab === 'file'
                  ? 'bg-white text-stone-900 shadow-xs dark:bg-stone-700 dark:text-stone-100'
                  : 'text-stone-500 hover:text-stone-800 dark:text-stone-400 dark:hover:text-stone-200'
              }`}
            >
              <Upload className="h-3.5 w-3.5" />
              File / Paste
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('url');
                setError(null);
              }}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-medium transition ${
                tab === 'url'
                  ? 'bg-white text-stone-900 shadow-xs dark:bg-stone-700 dark:text-stone-100'
                  : 'text-stone-500 hover:text-stone-800 dark:text-stone-400 dark:hover:text-stone-200'
              }`}
            >
              <Link2 className="h-3.5 w-3.5" />
              Image URL
            </button>
          </div>

          {/* File tab */}
          {tab === 'file' && (
            <div>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) acceptFile(file);
                }}
              />

              {selectedFile && filePreviewUrl ? (
                <div className="relative overflow-hidden rounded-xl border border-stone-200 bg-stone-50 p-3 dark:border-stone-700 dark:bg-stone-900/50">
                  <img
                    src={filePreviewUrl}
                    alt="Preview"
                    className="mx-auto max-h-48 rounded-lg object-contain"
                  />
                  <div className="mt-2 flex items-center justify-between text-[11px] text-stone-500 dark:text-stone-400">
                    <span className="truncate">
                      {selectedFile.name} ({formatBytes(selectedFile.size)})
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedFile(null);
                        if (fileInputRef.current) fileInputRef.current.value = '';
                      }}
                      className="ml-2 shrink-0 text-rose-600 hover:underline dark:text-rose-400"
                    >
                      Remove
                    </button>
                  </div>
                </div>
              ) : (
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragging(false);
                    const file = e.dataTransfer.files?.[0];
                    if (file) acceptFile(file);
                  }}
                  onClick={() => fileInputRef.current?.click()}
                  className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-4 py-8 text-center transition ${
                    dragging
                      ? 'border-amber-500 bg-amber-50/60 dark:bg-amber-950/20'
                      : 'border-stone-300 bg-stone-50/70 hover:border-amber-400 dark:border-stone-700 dark:bg-stone-900/40'
                  }`}
                >
                  <Upload className="mb-2 h-6 w-6 text-stone-400" />
                  <p className="text-xs font-medium text-stone-700 dark:text-stone-200">
                    Drop an image here, click to browse, or press{' '}
                    <kbd className="rounded border border-stone-300 bg-white px-1.5 py-0.5 text-[10px] font-semibold dark:border-stone-600 dark:bg-stone-800">
                      ⌘V
                    </kbd>
                  </p>
                  <p className="mt-1 text-[11px] text-stone-400">
                    PNG, JPEG, WebP, GIF · up to 15 MB
                  </p>
                </div>
              )}
            </div>
          )}

          {/* URL tab */}
          {tab === 'url' && (
            <div className="space-y-2.5">
              <input
                type="url"
                value={urlInput}
                onChange={(e) => {
                  setUrlInput(e.target.value);
                  setUrlPreviewError(false);
                }}
                placeholder="https://example.com/diagram.png"
                className="w-full rounded-xl border border-stone-200 bg-stone-50 px-3 py-2 text-xs focus:border-amber-500 focus:outline-none dark:border-stone-700 dark:bg-stone-900/70"
              />

              {isValidHttpUrl && (
                <div className="overflow-hidden rounded-xl border border-stone-200 bg-stone-50 p-3 dark:border-stone-700 dark:bg-stone-900/50">
                  {urlPreviewError ? (
                    <div className="flex flex-col items-center justify-center gap-1 py-6 text-center text-xs text-stone-500 dark:text-stone-400">
                      <ImageOff className="h-5 w-5 text-stone-400" />
                      <span>Preview unavailable (the host may block hotlinking, or URL is unreachable).</span>
                      <span className="text-[11px] text-stone-400">You can still save the link.</span>
                    </div>
                  ) : (
                    <img
                      src={trimmedUrl}
                      alt="URL preview"
                      referrerPolicy="no-referrer"
                      onError={() => setUrlPreviewError(true)}
                      className="mx-auto max-h-48 rounded-lg object-contain"
                    />
                  )}
                </div>
              )}
            </div>
          )}

          {/* Annotation */}
          <div>
            <label className="mb-1 block text-xs font-medium text-stone-700 dark:text-stone-300">
              Annotation <span className="font-normal text-stone-400">(optional)</span>
            </label>
            <textarea
              rows={3}
              value={annotation}
              onChange={(e) => setAnnotation(e.target.value)}
              placeholder="Explain why this image relates to the passage (searchable in EN & RU)…"
              className="w-full resize-none rounded-xl border border-stone-200 bg-stone-50 px-3 py-2 text-xs focus:border-amber-500 focus:outline-none dark:border-stone-700 dark:bg-stone-900/70"
            />
          </div>

          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
              {error}
            </div>
          )}

          {/* Actions */}
          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-stone-200 px-3.5 py-2 text-xs font-medium text-stone-600 transition hover:bg-stone-100 dark:border-stone-700 dark:text-stone-300 dark:hover:bg-stone-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || (tab === 'file' ? !selectedFile : !isValidHttpUrl)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-4 py-2 text-xs font-medium text-white transition hover:bg-amber-700 disabled:opacity-40"
            >
              {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Attach image
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
