import React, { useEffect, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  ImageOff,
  Loader2,
  Pencil,
  Trash2,
  X,
} from 'lucide-react';
import type { HighlightAttachment } from '@papyrus/shared';
import { api } from '../lib/api';

interface AttachmentLightboxProps {
  attachments: HighlightAttachment[];
  activeId: string;
  onSelectId: (id: string) => void;
  onClose: () => void;
  onUpdated: (attachment: HighlightAttachment) => void;
  onDeleted: (id: string) => void;
}

export const AttachmentLightbox: React.FC<AttachmentLightboxProps> = ({
  attachments,
  activeId,
  onSelectId,
  onClose,
  onUpdated,
  onDeleted,
}) => {
  const index = attachments.findIndex((a) => a.id === activeId);
  const current = index >= 0 ? attachments[index] : null;

  const [imgError, setImgError] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draftAnnotation, setDraftAnnotation] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setImgError(false);
    setEditing(false);
    setError(null);
    if (current) {
      setDraftAnnotation(current.annotation);
    }
  }, [current?.id]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (editing) {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          setDraftAnnotation(current?.annotation ?? '');
          setEditing(false);
        }
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        onClose();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        if (index > 0) {
          onSelectId(attachments[index - 1].id);
        }
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        if (index >= 0 && index < attachments.length - 1) {
          onSelectId(attachments[index + 1].id);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true });
  }, [attachments, current?.annotation, editing, index, onClose, onSelectId]);

  if (!current) return null;

  const src =
    current.sourceType === 'url'
      ? current.externalUrl ?? ''
      : api.attachmentFileUrl(current.id);

  const handleSaveAnnotation = async () => {
    setSaving(true);
    setError(null);
    try {
      const updated = await api.updateAttachment(current.id, { annotation: draftAnnotation });
      onUpdated(updated);
      setEditing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update annotation');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (deleting) return;
    setDeleting(true);
    setError(null);
    try {
      await api.deleteAttachment(current.id);
      onDeleted(current.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete attachment');
      setDeleting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-stone-700 bg-[#1A1917] text-stone-100 shadow-2xl">
        {/* Top Bar */}
        <div className="flex items-center justify-between border-b border-stone-800 px-4 py-3 text-xs">
          <div className="flex min-w-0 items-center gap-2 text-stone-300">
            <span className="truncate font-medium">
              {current.originalName ||
                (current.sourceType === 'url' ? current.externalUrl : 'Attached image')}
            </span>
            {attachments.length > 1 && (
              <span className="shrink-0 rounded bg-stone-800 px-1.5 py-0.5 text-[10px] text-stone-400">
                {index + 1} / {attachments.length}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {src && (
              <a
                href={src}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-lg border border-stone-700 px-2.5 py-1 text-stone-200 transition hover:bg-stone-800"
                title="Open original image in new tab"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Open original
              </a>
            )}
            <button
              type="button"
              disabled={deleting}
              onClick={() => void handleDelete()}
              className="inline-flex items-center gap-1 rounded-lg border border-rose-900/70 bg-rose-950/40 px-2.5 py-1 text-rose-300 transition hover:bg-rose-950 disabled:opacity-40"
              title="Delete image attachment"
            >
              {deleting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Trash2 className="h-3.5 w-3.5" />
              )}
              Delete
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-800 hover:text-white"
              title="Close (Esc)"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Image Stage */}
        <div className="relative flex min-h-[280px] flex-1 items-center justify-center overflow-auto bg-black/50 p-6">
          {index > 0 && (
            <button
              type="button"
              onClick={() => onSelectId(attachments[index - 1].id)}
              className="absolute left-3 top-1/2 -translate-y-1/2 rounded-full bg-black/60 p-2 text-white transition hover:bg-black/85"
              title="Previous image"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
          )}

          {imgError || !src ? (
            <div className="flex max-w-md flex-col items-center gap-3 rounded-xl border border-stone-700 bg-stone-900/80 p-6 text-center">
              <ImageOff className="h-8 w-8 text-stone-400" />
              <p className="text-sm font-medium text-stone-200">
                Image unavailable at link
              </p>
              {current.externalUrl && (
                <a
                  href={current.externalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-700"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Open URL
                </a>
              )}
            </div>
          ) : (
            <img
              src={src}
              alt={current.annotation || current.originalName || 'Attached image'}
              referrerPolicy="no-referrer"
              onError={() => setImgError(true)}
              className="max-h-[60vh] max-w-full rounded-lg object-contain shadow-lg"
            />
          )}

          {index < attachments.length - 1 && (
            <button
              type="button"
              onClick={() => onSelectId(attachments[index + 1].id)}
              className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full bg-black/60 p-2 text-white transition hover:bg-black/85"
              title="Next image"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
          )}
        </div>

        {/* Annotation Footer */}
        <div className="border-t border-stone-800 bg-[#1F1E1B] px-5 py-3.5">
          {error && (
            <p className="mb-2 text-xs text-rose-400">{error}</p>
          )}

          {editing ? (
            <div className="space-y-2">
              <textarea
                rows={3}
                value={draftAnnotation}
                onChange={(e) => setDraftAnnotation(e.target.value)}
                autoFocus
                placeholder="Write a note about this image…"
                className="w-full resize-none rounded-xl border border-stone-700 bg-stone-900 px-3 py-2 text-xs text-stone-100 focus:border-amber-500 focus:outline-none"
              />
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setDraftAnnotation(current.annotation);
                    setEditing(false);
                  }}
                  className="rounded-lg border border-stone-700 px-3 py-1 text-xs text-stone-300 hover:bg-stone-800"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveAnnotation()}
                  className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-3 py-1 text-xs font-medium text-white hover:bg-amber-700 disabled:opacity-40"
                >
                  {saving ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Check className="h-3 w-3" />
                  )}
                  Save note
                </button>
              </div>
            </div>
          ) : (
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <p className="mb-0.5 text-[10px] font-semibold uppercase tracking-wide text-stone-400">
                  Annotation
                </p>
                {current.annotation ? (
                  <p className="whitespace-pre-wrap text-xs leading-relaxed text-stone-200">
                    {current.annotation}
                  </p>
                ) : (
                  <p className="text-xs italic text-stone-500">
                    No annotation yet. Click Edit to add a note.
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setEditing(true)}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-stone-700 px-2.5 py-1 text-xs text-stone-300 transition hover:bg-stone-800"
              >
                <Pencil className="h-3 w-3" />
                Edit
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
