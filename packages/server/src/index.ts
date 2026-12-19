import fs from 'node:fs';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import {
  AskQuestionSchema,
  COMPANION_PRESETS,
  CreateHighlightSchema,
  CreateUrlAttachmentSchema,
  UpdateAttachmentSchema,
  UpdateBookStateSchema,
  type HealthResponse,
  type LlmStreamEvent,
} from '@papyrus/shared';
import { config } from './config.js';
import { openDictionaryDb, openPapyrusDb } from './db/schema.js';
import { AttachmentService } from './services/attachments.js';
import { BookService } from './services/books.js';
import { DictionaryService } from './services/dictionary.js';
import {
  EmbeddingService,
  OllamaEmbeddingProvider,
  type EmbeddingProvider,
} from './services/embeddings.js';
import { AgyCliProvider } from './services/llm/agy-cli.js';
import type { LlmProvider } from './services/llm/provider.js';
import { ThreadService } from './services/threads.js';

export interface BuildServerOptions {
  dbPath?: string;
  dictDbPath?: string;
  booksDir?: string;
  attachmentsDir?: string;
  llmProvider?: LlmProvider;
  embeddingProvider?: EmbeddingProvider;
  skipBackgroundEmbeddings?: boolean;
}

export function buildServer(opts: BuildServerOptions = {}) {
  const db = openPapyrusDb(opts.dbPath ?? config.dbPath);
  const dictDb = openDictionaryDb(opts.dictDbPath ?? config.dictDbPath);

  const books = new BookService(db, opts.booksDir ?? config.booksDir);
  const attachments = new AttachmentService(
    db,
    opts.attachmentsDir ?? config.attachmentsDir,
    config.maxAttachmentBytes
  );
  const dictionary = new DictionaryService(dictDb);
  dictionary.ensureStarterPacks();

  const embeddingProvider: EmbeddingProvider =
    opts.embeddingProvider ?? new OllamaEmbeddingProvider(config.ollamaUrl, config.ollamaEmbedModel);
  const embeddings = new EmbeddingService(db, embeddingProvider);
  if (!opts.skipBackgroundEmbeddings) {
    embeddings.enqueuePendingBooks();
  }

  const threads = new ThreadService(db, books);
  const llm: LlmProvider =
    opts.llmProvider ??
    new AgyCliProvider({
      bin: config.agyBin,
      model: config.agyModel || undefined,
      effort: config.agyEffort || undefined,
      cwd: config.repoRoot,
    });

  const app = Fastify({ logger: false });

  app.register(cors, {
    origin: true,
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
  });

  app.register(multipart, {
    limits: {
      fileSize: config.maxUploadBytes,
      files: 1,
    },
  });

  app.addHook('onClose', async () => {
    embeddings.stop();
    db.close();
    dictDb.close();
  });

  // Health
  app.get('/api/health', async (): Promise<HealthResponse> => {
    const [llmHealth, embedHealth] = await Promise.all([
      llm.checkHealth(),
      embeddings.checkHealth(),
    ]);
    return {
      status: 'ok',
      database: {
        ok: true,
        booksCount: books.listBooks().length,
      },
      dictionary: {
        ok: true,
        packs: dictionary.listPacks(),
      },
      llm: llmHealth,
      embeddings: embedHealth,
    };
  });

  // Books
  app.get('/api/books', async () => {
    return { books: books.listBooks() };
  });

  app.post('/api/books/import', async (request, reply) => {
    const file = await request.file();
    if (!file) {
      return reply.code(400).send({ error: 'No PDF file uploaded' });
    }
    const buffer = await file.toBuffer();
    try {
      const result = await books.importPdf(buffer, file.filename || 'book.pdf');
      if (!result.deduplicated || result.book.embeddingStatus !== 'ready') {
        embeddings.enqueueBook(result.book.id);
      }
      return reply.code(result.deduplicated ? 200 : 201).send(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to import PDF';
      return reply.code(400).send({ error: msg });
    }
  });

  app.get<{ Params: { id: string } }>('/api/books/:id', async (request, reply) => {
    const book = books.getBook(request.params.id);
    if (!book) return reply.code(404).send({ error: 'Book not found' });
    return book;
  });

  app.get<{ Params: { id: string } }>('/api/books/:id/file', async (request, reply) => {
    const filePath = books.getBookFilePath(request.params.id);
    if (!filePath || !fs.existsSync(filePath)) {
      return reply.code(404).send({ error: 'Book file not found' });
    }
    const stat = fs.statSync(filePath);
    const range = request.headers.range;

    reply.header('Content-Type', 'application/pdf');
    reply.header('Accept-Ranges', 'bytes');

    if (range) {
      const match = /bytes=(\d*)-(\d*)/.exec(range);
      if (match) {
        const start = match[1] ? Number(match[1]) : 0;
        const end = match[2] ? Math.min(Number(match[2]), stat.size - 1) : stat.size - 1;
        if (start <= end && start < stat.size) {
          reply.code(206);
          reply.header('Content-Range', `bytes ${start}-${end}/${stat.size}`);
          reply.header('Content-Length', String(end - start + 1));
          return reply.send(fs.createReadStream(filePath, { start, end }));
        }
      }
    }

    reply.header('Content-Length', String(stat.size));
    return reply.send(fs.createReadStream(filePath));
  });

  app.patch<{ Params: { id: string } }>('/api/books/:id/state', async (request, reply) => {
    const parsed = UpdateBookStateSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.flatten() });
    }
    const updated = books.updateBookState(request.params.id, parsed.data);
    if (!updated) return reply.code(404).send({ error: 'Book not found' });
    return updated;
  });

  app.delete<{ Params: { id: string } }>('/api/books/:id', async (request, reply) => {
    const attachmentPaths = attachments.getFilePathsForBook(request.params.id);
    const deleted = books.deleteBook(request.params.id);
    if (!deleted) return reply.code(404).send({ error: 'Book not found' });
    attachments.cleanupOrphanFiles(attachmentPaths);
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>('/api/books/:id/reindex-embeddings', async (request, reply) => {
    const book = books.getBook(request.params.id);
    if (!book) return reply.code(404).send({ error: 'Book not found' });
    embeddings.enqueueBook(book.id);
    return { ok: true, bookId: book.id, status: 'queued' };
  });

  app.get<{ Params: { id: string }; Querystring: { q?: string } }>(
    '/api/books/:id/search',
    async (request, reply) => {
      const book = books.getBook(request.params.id);
      if (!book) return reply.code(404).send({ error: 'Book not found' });
      return books.searchBook(request.params.id, request.query.q ?? '', embeddings);
    }
  );

  app.get<{ Params: { id: string } }>('/api/books/:id/export', async (request, reply) => {
    const book = books.getBook(request.params.id);
    if (!book) return reply.code(404).send({ error: 'Book not found' });
    const md = books.exportMarkdown(request.params.id)!;
    const safeName = book.title.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 60) || 'papyrus-notes';
    reply.header('Content-Type', 'text/markdown; charset=utf-8');
    reply.header('Content-Disposition', `attachment; filename="${safeName}.md"`);
    return md;
  });

  // Highlights
  app.get<{ Params: { id: string } }>('/api/books/:id/highlights', async (request, reply) => {
    const book = books.getBook(request.params.id);
    if (!book) return reply.code(404).send({ error: 'Book not found' });
    return { highlights: books.listHighlights(request.params.id) };
  });

  app.post<{ Params: { id: string } }>('/api/books/:id/highlights', async (request, reply) => {
    const parsed = CreateHighlightSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.flatten() });
    }
    try {
      const highlight = books.createHighlight(request.params.id, parsed.data);
      return reply.code(201).send(highlight);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create highlight';
      return reply.code(404).send({ error: msg });
    }
  });

  app.delete<{ Params: { id: string } }>('/api/highlights/:id', async (request, reply) => {
    const attachmentPaths = attachments.getFilePathsForHighlight(request.params.id);
    const ok = books.deleteHighlight(request.params.id);
    if (!ok) return reply.code(404).send({ error: 'Highlight not found' });
    attachments.cleanupOrphanFiles(attachmentPaths);
    return { ok: true };
  });

  // Highlight Image Attachments
  app.get<{ Params: { highlightId: string } }>(
    '/api/highlights/:highlightId/attachments',
    async (request, reply) => {
      const highlight = books.getHighlight(request.params.highlightId);
      if (!highlight) return reply.code(404).send({ error: 'Highlight not found' });
      return { attachments: attachments.listByHighlight(request.params.highlightId) };
    }
  );

  app.post<{ Params: { highlightId: string } }>(
    '/api/highlights/:highlightId/attachments/file',
    async (request, reply) => {
      const highlight = books.getHighlight(request.params.highlightId);
      if (!highlight) return reply.code(404).send({ error: 'Highlight not found' });

      let fileBuffer: Buffer | null = null;
      let originalName = 'image';
      let annotation = '';

      try {
        for await (const part of request.parts()) {
          if (part.type === 'file') {
            originalName = part.filename || originalName;
            fileBuffer = await part.toBuffer();
          } else if (part.fieldname === 'annotation' && typeof part.value === 'string') {
            annotation = part.value;
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to parse multipart upload';
        return reply.code(400).send({ error: msg });
      }

      if (!fileBuffer) {
        return reply.code(400).send({ error: 'No image file uploaded' });
      }

      try {
        const created = attachments.createFromFile(
          request.params.highlightId,
          fileBuffer,
          originalName,
          annotation
        );
        return reply.code(201).send(created);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to save attachment';
        return reply.code(400).send({ error: msg });
      }
    }
  );

  app.post<{ Params: { highlightId: string } }>(
    '/api/highlights/:highlightId/attachments/url',
    async (request, reply) => {
      const parsed = CreateUrlAttachmentSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.flatten() });
      }
      try {
        const created = attachments.createFromUrl(request.params.highlightId, parsed.data);
        return reply.code(201).send(created);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to attach image URL';
        const status = msg === 'Highlight not found' ? 404 : 400;
        return reply.code(status).send({ error: msg });
      }
    }
  );

  app.patch<{ Params: { id: string } }>('/api/attachments/:id', async (request, reply) => {
    const parsed = UpdateAttachmentSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.flatten() });
    }
    const updated = attachments.updateAttachment(request.params.id, parsed.data);
    if (!updated) return reply.code(404).send({ error: 'Attachment not found' });
    return updated;
  });

  app.delete<{ Params: { id: string } }>('/api/attachments/:id', async (request, reply) => {
    const ok = attachments.deleteAttachment(request.params.id);
    if (!ok) return reply.code(404).send({ error: 'Attachment not found' });
    return { ok: true };
  });

  app.get<{ Params: { id: string } }>('/api/attachments/:id/file', async (request, reply) => {
    const file = attachments.getAttachmentFile(request.params.id);
    if (!file) return reply.code(404).send({ error: 'Attachment file not found' });

    reply.header('Content-Type', file.mimeType);
    reply.header('Content-Length', String(file.fileSize));
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Cache-Control', 'private, max-age=31536000, immutable');
    return reply.send(fs.createReadStream(file.fullPath));
  });

  // Threads & SSE Q&A
  app.post<{ Params: { highlightId: string } }>(
    '/api/highlights/:highlightId/thread',
    async (request, reply) => {
      try {
        const thread = threads.getOrCreateThreadForHighlight(request.params.highlightId);
        return thread;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Highlight not found';
        return reply.code(404).send({ error: msg });
      }
    }
  );

  app.get<{ Params: { id: string } }>('/api/threads/:id', async (request, reply) => {
    const thread = threads.getThread(request.params.id);
    if (!thread) return reply.code(404).send({ error: 'Thread not found' });
    return thread;
  });

  app.post<{ Params: { id: string } }>('/api/threads/:id/ask', async (request, reply) => {
    const parsed = AskQuestionSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.flatten() });
    }

    const thread = threads.getThread(request.params.id);
    if (!thread) return reply.code(404).send({ error: 'Thread not found' });

    const book = books.getBook(thread.bookId);
    if (!book) return reply.code(404).send({ error: 'Book not found' });

    const presetId = parsed.data.presetId ?? thread.presetId;
    if (parsed.data.presetId && parsed.data.presetId !== thread.presetId) {
      threads.updatePreset(thread.id, parsed.data.presetId);
    }

    const priorHistory = thread.messages
      .filter((m): m is typeof m & { role: 'user' | 'assistant' } => m.role === 'user' || m.role === 'assistant')
      .map((m) => ({ role: m.role, content: m.content }));

    threads.addMessage(thread.id, 'user', parsed.data.question, parsed.data.inputMode);

    reply.hijack();
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
      'Access-Control-Allow-Origin': request.headers.origin || '*',
    });
    reply.raw.flushHeaders?.();

    const writeEvent = (ev: LlmStreamEvent) => {
      if (!reply.raw.writableEnded) {
        reply.raw.write(`data: ${JSON.stringify(ev)}\n\n`);
      }
    };

    const controller = new AbortController();
    reply.raw.on('close', () => {
      if (!reply.raw.writableEnded) {
        controller.abort();
      }
    });

    const surroundingText = books.getSurroundingText(
      book.id,
      thread.highlight.pageNumber,
      thread.highlight.selectedText
    );
    const attachmentAnnotations = attachments
      .listByHighlight(thread.highlightId)
      .map((a) => a.annotation.trim())
      .filter(Boolean);

    let fullAssistantText = '';
    try {
      for await (const ev of llm.streamAnswer(
        {
          bookId: book.id,
          threadId: thread.id,
          highlightId: thread.highlightId,
          cliConversationId: thread.cliConversationId,
          userQuestion: parsed.data.question,
          systemPrompt: COMPANION_PRESETS[presetId].systemPrompt,
          contextPacket: {
            bookTitle: book.title,
            author: book.author,
            chapterTitle: thread.highlight.chapterTitle,
            pageNumber: thread.highlight.pageNumber,
            selectedText: thread.highlight.selectedText,
            surroundingText,
            attachmentAnnotations,
          },
          history: priorHistory,
        },
        controller.signal
      )) {
        if (ev.type === 'delta' && ev.text) {
          fullAssistantText += ev.text;
          writeEvent(ev);
        } else if (ev.type === 'tool_use') {
          writeEvent(ev);
        } else if (ev.type === 'error') {
          writeEvent(ev);
        } else if (ev.type === 'done') {
          let messageId: string | undefined;
          if (fullAssistantText.trim()) {
            const saved = threads.addMessage(thread.id, 'assistant', fullAssistantText.trim(), 'text');
            messageId = saved.id;
          }
          writeEvent({ type: 'done', threadId: thread.id, messageId });
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unexpected LLM stream error';
      writeEvent({ type: 'error', error: msg });
    } finally {
      reply.raw.end();
    }
  });

  // Offline dictionary
  app.get<{ Querystring: { q?: string; targetLang?: string } }>(
    '/api/dictionary/lookup',
    async (request) => {
      return dictionary.lookup(request.query.q ?? '', request.query.targetLang || 'ru');
    }
  );

  return app;
}

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  const app = buildServer();
  app
    .listen({ host: config.host, port: config.port })
    .then(() => {
      console.log(`Papyrus server listening at http://${config.host}:${config.port}`);
    })
    .catch((err) => {
      console.error('Failed to start Papyrus server:', err);
      process.exit(1);
    });
}
