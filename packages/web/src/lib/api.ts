import type {
  AskQuestionInput,
  BookDetail,
  BookSearchResult,
  BookSummary,
  CreateHighlightInput,
  CreateUrlAttachmentInput,
  DictLookupResponse,
  HealthResponse,
  Highlight,
  HighlightAttachment,
  LlmStreamEvent,
  ThreadDetail,
  UpdateAttachmentInput,
  UpdateBookStateInput,
} from '@papyrus/shared';

async function jsonFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const body = (await res.json()) as { error?: string | object };
      if (typeof body.error === 'string') msg = body.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export const api = {
  getHealth: () => jsonFetch<HealthResponse>('/api/health'),

  listBooks: () => jsonFetch<{ books: BookSummary[] }>('/api/books').then((r) => r.books),

  importBook: async (file: File): Promise<{ book: BookDetail; deduplicated: boolean }> => {
    const form = new FormData();
    form.append('file', file);
    return jsonFetch('/api/books/import', { method: 'POST', body: form });
  },

  getBook: (bookId: string) => jsonFetch<BookDetail>(`/api/books/${bookId}`),

  bookFileUrl: (bookId: string) => `/api/books/${bookId}/file`,

  exportMarkdownUrl: (bookId: string) => `/api/books/${bookId}/export`,

  updateBookState: (bookId: string, input: UpdateBookStateInput) =>
    jsonFetch<BookDetail>(`/api/books/${bookId}/state`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    }),

  deleteBook: (bookId: string) =>
    jsonFetch<{ ok: boolean }>(`/api/books/${bookId}`, { method: 'DELETE' }),

  searchBook: (bookId: string, q: string) =>
    jsonFetch<BookSearchResult>(`/api/books/${bookId}/search?q=${encodeURIComponent(q)}`),

  reindexEmbeddings: (bookId: string) =>
    jsonFetch<{ ok: boolean; status: string }>(`/api/books/${bookId}/reindex-embeddings`, {
      method: 'POST',
    }),

  listHighlights: (bookId: string) =>
    jsonFetch<{ highlights: Highlight[] }>(`/api/books/${bookId}/highlights`).then((r) => r.highlights),

  createHighlight: (bookId: string, input: CreateHighlightInput) =>
    jsonFetch<Highlight>(`/api/books/${bookId}/highlights`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    }),

  deleteHighlight: (highlightId: string) =>
    jsonFetch<{ ok: boolean }>(`/api/highlights/${highlightId}`, { method: 'DELETE' }),

  listAttachments: (highlightId: string) =>
    jsonFetch<{ attachments: HighlightAttachment[] }>(`/api/highlights/${highlightId}/attachments`).then(
      (r) => r.attachments
    ),

  uploadAttachmentFile: async (
    highlightId: string,
    file: File,
    annotation = ''
  ): Promise<HighlightAttachment> => {
    const form = new FormData();
    form.append('file', file);
    if (annotation.trim()) {
      form.append('annotation', annotation.trim());
    }
    return jsonFetch<HighlightAttachment>(`/api/highlights/${highlightId}/attachments/file`, {
      method: 'POST',
      body: form,
    });
  },

  createUrlAttachment: (highlightId: string, input: CreateUrlAttachmentInput) =>
    jsonFetch<HighlightAttachment>(`/api/highlights/${highlightId}/attachments/url`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    }),

  updateAttachment: (id: string, input: UpdateAttachmentInput) =>
    jsonFetch<HighlightAttachment>(`/api/attachments/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    }),

  deleteAttachment: (id: string) =>
    jsonFetch<{ ok: boolean }>(`/api/attachments/${id}`, { method: 'DELETE' }),

  attachmentFileUrl: (id: string) => `/api/attachments/${id}/file`,

  getOrCreateThread: (highlightId: string) =>
    jsonFetch<ThreadDetail>(`/api/highlights/${highlightId}/thread`, { method: 'POST' }),

  getThread: (threadId: string) => jsonFetch<ThreadDetail>(`/api/threads/${threadId}`),

  lookupDictionary: (q: string, targetLang = 'ru') =>
    jsonFetch<DictLookupResponse>(
      `/api/dictionary/lookup?q=${encodeURIComponent(q)}&targetLang=${encodeURIComponent(targetLang)}`
    ),

  async *streamAsk(
    threadId: string,
    input: AskQuestionInput,
    signal: AbortSignal
  ): AsyncIterable<LlmStreamEvent> {
    const res = await fetch(`/api/threads/${threadId}/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
      signal,
    });
    if (!res.ok || !res.body) {
      throw new Error(`Ask request failed (${res.status})`);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split('\n\n');
      buffer = parts.pop() ?? '';
      for (const part of parts) {
        const line = part
          .split('\n')
          .find((l) => l.startsWith('data: '));
        if (!line) continue;
        try {
          const ev = JSON.parse(line.slice(6)) as LlmStreamEvent;
          yield ev;
        } catch {
          // skip malformed chunk
        }
      }
    }
  },
};
