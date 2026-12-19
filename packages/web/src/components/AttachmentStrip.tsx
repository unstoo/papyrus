import React, { useState } from 'react';
import { ImageOff, ImagePlus, Link2, Paperclip } from 'lucide-react';
import type { HighlightAttachment } from '@papyrus/shared';
import { api } from '../lib/api';

interface AttachmentStripProps {
  attachments: HighlightAttachment[];
  loading: boolean;
  onAddClick: () => void;
  onSelectAttachment: (attachment: HighlightAttachment) => void;
}

const AttachmentThumb: React.FC<{
  attachment: HighlightAttachment;
  onClick: () => void;
}> = ({ attachment, onClick }) => {
  const [broken, setBroken] = useState(false);
  const src =
    attachment.sourceType === 'url'
      ? attachment.externalUrl ?? ''
      : api.attachmentFileUrl(attachment.id);

  return (
    <button
      type="button"
      onClick={onClick}
      className="group relative h-14 w-14 shrink-0 overflow-hidden rounded-lg border border-stone-200 bg-stone-100 text-left transition hover:border-amber-500 hover:ring-2 hover:ring-amber-500/20 dark:border-stone-700 dark:bg-stone-800"
      title={attachment.annotation || attachment.originalName || attachment.externalUrl || 'View image'}
    >
      {broken || !src ? (
        <div className="flex h-full w-full flex-col items-center justify-center gap-0.5 p-1 text-stone-400">
          <ImageOff className="h-4 w-4" />
          <span className="text-[9px]">Error</span>
        </div>
      ) : (
        <img
          src={src}
          alt={attachment.annotation || attachment.originalName || 'Attached image'}
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => setBroken(true)}
          className="h-full w-full object-cover transition group-hover:scale-105"
        />
      )}

      {attachment.sourceType === 'url' && (
        <span
          className="absolute right-0.5 top-0.5 rounded bg-black/55 p-0.5 text-white"
          title="External URL"
        >
          <Link2 className="h-2.5 w-2.5" />
        </span>
      )}

      {attachment.annotation && (
        <span
          className="absolute bottom-0 left-0 right-0 truncate bg-black/60 px-1 py-0.5 text-[9px] text-white"
        >
          {attachment.annotation}
        </span>
      )}
    </button>
  );
};

export const AttachmentStrip: React.FC<AttachmentStripProps> = ({
  attachments,
  loading,
  onAddClick,
  onSelectAttachment,
}) => {
  return (
    <div className="border-b border-stone-200 bg-stone-50/70 px-3.5 py-2.5 dark:border-stone-800 dark:bg-stone-900/40">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-stone-600 dark:text-stone-400">
          <Paperclip className="h-3 w-3 text-amber-600 dark:text-amber-400" />
          Attachments ({attachments.length})
        </span>
        <button
          type="button"
          onClick={onAddClick}
          className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2 py-1 text-[11px] font-medium text-stone-700 transition hover:border-amber-400 hover:bg-amber-50 hover:text-amber-800 dark:border-stone-700 dark:bg-stone-800 dark:text-stone-200 dark:hover:border-amber-600 dark:hover:bg-amber-950/40"
        >
          <ImagePlus className="h-3 w-3" />
          Add image
        </button>
      </div>

      {loading ? (
        <p className="mt-2 text-[11px] text-stone-400">Loading attachments…</p>
      ) : attachments.length > 0 ? (
        <div className="mt-2 flex gap-2 overflow-x-auto pb-0.5">
          {attachments.map((att) => (
            <AttachmentThumb
              key={att.id}
              attachment={att}
              onClick={() => onSelectAttachment(att)}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
};
