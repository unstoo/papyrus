import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  buildStemmedFtsQuery,
  stemText,
  type BookDetail,
  type BookSearchResult,
  type BookSummary,
  type CreateHighlightInput,
  type EmbeddingStatus,
  type Highlight,
  type OutlineItem,
  type UpdateBookStateInput,
} from '@papyrus/shared';
import type { EmbeddingService } from './embeddings.js';

interface BookRow {
  id: string;
  sha256: string;
  title: string;
  author: string | null;
  file_path: string;
  page_count: number;
  last_page: number;
  zoom_level: number;
  outline_json: string | null;
  indexed_at: string | null;
  embedding_status: EmbeddingStatus;
  embedding_model: string | null;
  embedding_chunks_done: number;
  embedding_chunks_total: number;
  created_at: string;
  updated_at: string;
  highlight_count?: number;
  thread_count?: number;
}

interface HighlightRow {
  id: string;
  book_id: string;
  page_number: number;
  selected_text: string;
  prefix_text: string;
  suffix_text: string;
  rects_json: string;
  color: Highlight['color'];
  chapter_title: string | null;
  thread_id: string | null;
  message_count: number;
  attachment_count: number;
  last_question: string | null;
  created_at: string;
}

function mapBookSummary(row: BookRow): BookSummary {
  return {
    id: row.id,
    sha256: row.sha256,
    title: row.title,
    author: row.author,
    pageCount: row.page_count,
    lastPage: row.last_page,
    zoomLevel: row.zoom_level,
    indexedAt: row.indexed_at,
    embeddingStatus: row.embedding_status ?? 'pending',
    embeddingModel: row.embedding_model ?? null,
    embeddingChunksDone: row.embedding_chunks_done ?? 0,
    embeddingChunksTotal: row.embedding_chunks_total ?? 0,
    highlightCount: row.highlight_count ?? 0,
    threadCount: row.thread_count ?? 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapHighlight(row: HighlightRow): Highlight {
  return {
    id: row.id,
    bookId: row.book_id,
    pageNumber: row.page_number,
    selectedText: row.selected_text,
    prefixText: row.prefix_text,
    suffixText: row.suffix_text,
    rects: JSON.parse(row.rects_json),
    color: row.color,
    chapterTitle: row.chapter_title,
    threadId: row.thread_id,
    messageCount: row.message_count ?? 0,
    attachmentCount: row.attachment_count ?? 0,
    lastQuestion: row.last_question ?? null,
    createdAt: row.created_at,
  };
}

async function resolveOutlineItems(
  pdfDoc: pdfjsLib.PDFDocumentProxy,
  rawItems: Awaited<ReturnType<pdfjsLib.PDFDocumentProxy['getOutline']>>
): Promise<OutlineItem[]> {
  if (!rawItems || rawItems.length === 0) return [];
  const results: OutlineItem[] = [];
  for (const item of rawItems) {
    let pageNumber: number | null = null;
    try {
      let dest = item.dest;
      if (typeof dest === 'string') {
        dest = await pdfDoc.getDestination(dest);
      }
      if (Array.isArray(dest) && dest[0]) {
        const pageIndex = await pdfDoc.getPageIndex(dest[0] as never);
        pageNumber = pageIndex + 1;
      }
    } catch {
      pageNumber = null;
    }
    const children = item.items?.length
      ? await resolveOutlineItems(pdfDoc, item.items)
      : [];
    results.push({
      title: item.title || 'Untitled section',
      pageNumber,
      items: children,
    });
  }
  return results;
}

export function sanitizeFtsQuery(raw: string): string {
  const tokens = raw
    .trim()
    .split(/\s+/)
    .map((t) => t.replace(/[^a-zA-Z0-9\u0400-\u04FF_-]/g, ''))
    .filter(Boolean);
  if (tokens.length === 0) return '';
  return tokens.map((t) => `"${t}"*`).join(' AND ');
}

export class BookService {
  constructor(
    private readonly db: Database.Database,
    private readonly booksDir: string
  ) {
    fs.mkdirSync(this.booksDir, { recursive: true });
  }

  listBooks(): BookSummary[] {
    const rows = this.db
      .prepare(
        `
        SELECT b.*,
          (SELECT COUNT(*) FROM highlights h WHERE h.book_id = b.id) AS highlight_count,
          (SELECT COUNT(*) FROM threads t WHERE t.book_id = b.id) AS thread_count
        FROM books b
        ORDER BY b.updated_at DESC
        `
      )
      .all() as BookRow[];
    return rows.map(mapBookSummary);
  }

  getBook(bookId: string): BookDetail | null {
    const row = this.db
      .prepare(
        `
        SELECT b.*,
          (SELECT COUNT(*) FROM highlights h WHERE h.book_id = b.id) AS highlight_count,
          (SELECT COUNT(*) FROM threads t WHERE t.book_id = b.id) AS thread_count
        FROM books b
        WHERE b.id = ?
        `
      )
      .get(bookId) as BookRow | undefined;
    if (!row) return null;
    return {
      ...mapBookSummary(row),
      outline: row.outline_json ? JSON.parse(row.outline_json) : [],
    };
  }

  getBookFilePath(bookId: string): string | null {
    const row = this.db
      .prepare('SELECT file_path FROM books WHERE id = ?')
      .get(bookId) as { file_path: string } | undefined;
    if (!row) return null;
    return path.join(this.booksDir, path.basename(row.file_path));
  }

  async importPdf(buffer: Buffer, originalFilename: string): Promise<{ book: BookDetail; deduplicated: boolean }> {
    if (buffer.length < 5 || buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
      throw new Error('Invalid PDF file: missing %PDF- header');
    }

    const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
    const existing = this.db
      .prepare('SELECT id FROM books WHERE sha256 = ?')
      .get(sha256) as { id: string } | undefined;

    if (existing) {
      const book = this.getBook(existing.id);
      if (book) return { book, deduplicated: true };
    }

    const fileName = `${sha256}.pdf`;
    const filePath = path.join(this.booksDir, fileName);
    fs.writeFileSync(filePath, buffer);

    const loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(buffer),
      useSystemFonts: true,
      disableFontFace: true,
    });
    const pdfDoc = await loadingTask.promise;
    const pageCount = pdfDoc.numPages;

    let title = path.basename(originalFilename, path.extname(originalFilename)).replace(/[_-]+/g, ' ').trim();
    let author: string | null = null;
    try {
      const meta = await pdfDoc.getMetadata();
      const info = meta.info as Record<string, unknown> | undefined;
      if (info && typeof info.Title === 'string' && info.Title.trim()) {
        title = info.Title.trim();
      }
      if (info && typeof info.Author === 'string' && info.Author.trim()) {
        author = info.Author.trim();
      }
    } catch {
      // Fall back to filename
    }

    let outline: OutlineItem[] = [];
    try {
      const rawOutline = await pdfDoc.getOutline();
      outline = await resolveOutlineItems(pdfDoc, rawOutline);
    } catch {
      outline = [];
    }

    const bookId = crypto.randomUUID();
    this.db
      .prepare(
        `
        INSERT INTO books (id, sha256, title, author, file_path, page_count, outline_json)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        `
      )
      .run(bookId, sha256, title || 'Untitled Book', author, fileName, pageCount, JSON.stringify(outline));

    // Extract page text and index into FTS5 (with EN+RU stemmed content)
    const insertPage = this.db.prepare(
      'INSERT OR REPLACE INTO book_pages (book_id, page_number, text_content, stemmed_content) VALUES (?, ?, ?, ?)'
    );

    const pages: Array<{ pageNumber: number; text: string }> = [];
    for (let p = 1; p <= pageCount; p++) {
      try {
        const page = await pdfDoc.getPage(p);
        const content = await page.getTextContent();
        const text = content.items
          .map((item) => ('str' in item ? item.str : ''))
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();
        pages.push({ pageNumber: p, text });
      } catch {
        pages.push({ pageNumber: p, text: '' });
      }
    }

    const indexTx = this.db.transaction(() => {
      for (const page of pages) {
        insertPage.run(bookId, page.pageNumber, page.text, stemText(page.text));
      }
      this.db
        .prepare("UPDATE books SET indexed_at = datetime('now'), updated_at = datetime('now') WHERE id = ?")
        .run(bookId);
    });
    indexTx();

    await pdfDoc.destroy();

    const book = this.getBook(bookId)!;
    return { book, deduplicated: false };
  }

  updateBookState(bookId: string, input: UpdateBookStateInput): BookDetail | null {
    const existing = this.getBook(bookId);
    if (!existing) return null;

    const lastPage = input.lastPage
      ? Math.min(Math.max(1, input.lastPage), existing.pageCount)
      : existing.lastPage;
    const zoomLevel = input.zoomLevel ?? existing.zoomLevel;
    const title = input.title ?? existing.title;
    const author = input.author !== undefined ? input.author : existing.author;

    this.db
      .prepare(
        `
        UPDATE books
        SET last_page = ?, zoom_level = ?, title = ?, author = ?, updated_at = datetime('now')
        WHERE id = ?
        `
      )
      .run(lastPage, zoomLevel, title, author, bookId);

    return this.getBook(bookId);
  }

  deleteBook(bookId: string): boolean {
    const filePath = this.getBookFilePath(bookId);
    const result = this.db.prepare('DELETE FROM books WHERE id = ?').run(bookId);
    if (result.changes > 0 && filePath && fs.existsSync(filePath)) {
      try {
        fs.unlinkSync(filePath);
      } catch {
        // Ignore cleanup errors
      }
    }
    return result.changes > 0;
  }

  listHighlights(bookId: string): Highlight[] {
    const rows = this.db
      .prepare(
        `
        SELECT h.*,
          t.id AS thread_id,
          (SELECT COUNT(*) FROM messages m WHERE m.thread_id = t.id) AS message_count,
          (SELECT COUNT(*) FROM highlight_attachments a WHERE a.highlight_id = h.id) AS attachment_count,
          (SELECT m.content FROM messages m WHERE m.thread_id = t.id AND m.role = 'user' ORDER BY m.created_at ASC LIMIT 1) AS last_question
        FROM highlights h
        LEFT JOIN threads t ON t.highlight_id = h.id
        WHERE h.book_id = ?
        ORDER BY h.page_number ASC, h.created_at ASC
        `
      )
      .all(bookId) as HighlightRow[];
    return rows.map(mapHighlight);
  }

  getHighlight(highlightId: string): Highlight | null {
    const row = this.db
      .prepare(
        `
        SELECT h.*,
          t.id AS thread_id,
          (SELECT COUNT(*) FROM messages m WHERE m.thread_id = t.id) AS message_count,
          (SELECT COUNT(*) FROM highlight_attachments a WHERE a.highlight_id = h.id) AS attachment_count,
          (SELECT m.content FROM messages m WHERE m.thread_id = t.id AND m.role = 'user' ORDER BY m.created_at ASC LIMIT 1) AS last_question
        FROM highlights h
        LEFT JOIN threads t ON t.highlight_id = h.id
        WHERE h.id = ?
        `
      )
      .get(highlightId) as HighlightRow | undefined;
    return row ? mapHighlight(row) : null;
  }

  createHighlight(bookId: string, input: CreateHighlightInput): Highlight {
    const id = crypto.randomUUID();
    const book = this.getBook(bookId);
    if (!book) throw new Error('Book not found');

    const chapterTitle = input.chapterTitle ?? this.resolveChapterForPage(book.outline, input.pageNumber);

    this.db
      .prepare(
        `
        INSERT INTO highlights (id, book_id, page_number, selected_text, prefix_text, suffix_text, rects_json, color, chapter_title)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `
      )
      .run(
        id,
        bookId,
        input.pageNumber,
        input.selectedText,
        input.prefixText,
        input.suffixText,
        JSON.stringify(input.rects),
        input.color,
        chapterTitle
      );

    this.db.prepare("UPDATE books SET updated_at = datetime('now') WHERE id = ?").run(bookId);
    return this.getHighlight(id)!;
  }

  deleteHighlight(highlightId: string): boolean {
    const result = this.db.prepare('DELETE FROM highlights WHERE id = ?').run(highlightId);
    return result.changes > 0;
  }

  getSurroundingText(bookId: string, pageNumber: number, selectedText: string): string {
    const rows = this.db
      .prepare(
        `
        SELECT page_number, text_content
        FROM book_pages
        WHERE book_id = ? AND page_number BETWEEN ? AND ?
        ORDER BY page_number ASC
        `
      )
      .all(bookId, Math.max(1, pageNumber - 1), pageNumber + 1) as Array<{
      page_number: number;
      text_content: string;
    }>;

    const current = rows.find((r) => r.page_number === pageNumber)?.text_content ?? '';
    if (!current) return selectedText;

    const normCurrent = current.toLowerCase();
    const normSelected = selectedText.replace(/\s+/g, ' ').trim().toLowerCase();
    const idx = normCurrent.indexOf(normSelected.slice(0, Math.min(80, normSelected.length)));

    if (idx === -1) {
      return current.slice(0, 2400);
    }

    const start = Math.max(0, idx - 1100);
    const end = Math.min(current.length, idx + selectedText.length + 1100);
    return current.slice(start, end);
  }

  async searchBook(
    bookId: string,
    query: string,
    embeddings?: EmbeddingService
  ): Promise<BookSearchResult> {
    const trimmed = query.trim();
    if (!trimmed) return { mode: 'lexical', pages: [], notes: [], attachments: [] };

    const andQuery = buildStemmedFtsQuery(trimmed, 'AND');
    const orQuery = buildStemmedFtsQuery(trimmed, 'OR');

    const runPageFts = (ftsQ: string) => {
      if (!ftsQ) return [] as Array<{ pageNumber: number; snippet: string }>;
      return this.db
        .prepare(
          `
          SELECT page_number AS pageNumber,
                 snippet(book_pages_fts, 2, '[[', ']]', '…', 22) AS snippet
          FROM book_pages_fts
          WHERE book_id = ? AND book_pages_fts MATCH ?
          ORDER BY rank
          LIMIT 25
          `
        )
        .all(bookId, ftsQ) as Array<{ pageNumber: number; snippet: string }>;
    };

    const runNotesFts = (ftsQ: string) => {
      if (!ftsQ) return [] as BookSearchResult['notes'];
      return this.db
        .prepare(
          `
          SELECT t.id AS threadId,
                 h.id AS highlightId,
                 h.page_number AS pageNumber,
                 h.selected_text AS selectedText,
                 snippet(messages_fts, 1, '[[', ']]', '…', 22) AS snippet
          FROM messages_fts
          JOIN threads t ON t.id = messages_fts.thread_id
          JOIN highlights h ON h.id = t.highlight_id
          WHERE t.book_id = ? AND messages_fts MATCH ?
          ORDER BY rank
          LIMIT 25
          `
        )
        .all(bookId, ftsQ) as BookSearchResult['notes'];
    };

    const runAttachmentsFts = (ftsQ: string) => {
      if (!ftsQ) return [] as BookSearchResult['attachments'];
      return this.db
        .prepare(
          `
          SELECT a.id AS attachmentId,
                 h.id AS highlightId,
                 h.page_number AS pageNumber,
                 h.selected_text AS selectedText,
                 snippet(attachments_fts, 3, '[[', ']]', '…', 22) AS snippet
          FROM attachments_fts
          JOIN highlight_attachments a ON a.rowid = attachments_fts.rowid
          JOIN highlights h ON h.id = a.highlight_id
          WHERE attachments_fts.book_id = ? AND attachments_fts MATCH ?
          ORDER BY rank
          LIMIT 25
          `
        )
        .all(bookId, ftsQ) as BookSearchResult['attachments'];
    };

    let lexicalPages = runPageFts(andQuery);
    if (lexicalPages.length === 0 && orQuery && orQuery !== andQuery) {
      lexicalPages = runPageFts(orQuery);
    }

    let notes = runNotesFts(andQuery);
    if (notes.length === 0 && orQuery && orQuery !== andQuery) {
      notes = runNotesFts(orQuery);
    }

    let attachments = runAttachmentsFts(andQuery);
    if (attachments.length === 0 && orQuery && orQuery !== andQuery) {
      attachments = runAttachmentsFts(orQuery);
    }

    // Semantic vector search + Reciprocal Rank Fusion (RRF)
    const semanticHits = embeddings ? await embeddings.semanticSearch(bookId, trimmed, 20) : null;

    if (!semanticHits) {
      return {
        mode: 'lexical',
        pages: lexicalPages.map((p) => ({
          pageNumber: p.pageNumber,
          snippet: p.snippet,
          matchType: 'lexical',
        })),
        notes,
        attachments,
      };
    }

    const K = 60;
    const fused = new Map<
      number,
      {
        pageNumber: number;
        snippet: string;
        hasLexical: boolean;
        hasSemantic: boolean;
        rrfScore: number;
      }
    >();

    lexicalPages.forEach((p, rank) => {
      fused.set(p.pageNumber, {
        pageNumber: p.pageNumber,
        snippet: p.snippet,
        hasLexical: true,
        hasSemantic: false,
        rrfScore: 1 / (K + rank + 1),
      });
    });

    semanticHits.forEach((s, rank) => {
      const existing = fused.get(s.pageNumber);
      const addScore = 1 / (K + rank + 1);
      if (existing) {
        existing.hasSemantic = true;
        existing.rrfScore += addScore;
      } else {
        fused.set(s.pageNumber, {
          pageNumber: s.pageNumber,
          snippet: s.snippet,
          hasLexical: false,
          hasSemantic: true,
          rrfScore: addScore,
        });
      }
    });

    const pages: BookSearchResult['pages'] = Array.from(fused.values())
      .sort((a, b) => b.rrfScore - a.rrfScore)
      .slice(0, 25)
      .map((item) => ({
        pageNumber: item.pageNumber,
        snippet: item.snippet,
        matchType:
          item.hasLexical && item.hasSemantic
            ? 'hybrid'
            : item.hasSemantic
              ? 'semantic'
              : 'lexical',
        score: Number(item.rrfScore.toFixed(4)),
      }));

    return { mode: 'hybrid', pages, notes, attachments };
  }

  exportMarkdown(bookId: string): string | null {
    const book = this.getBook(bookId);
    if (!book) return null;

    const highlights = this.listHighlights(bookId);
    const lines: string[] = [
      `# ${book.title}`,
      book.author ? `*Author:* ${book.author}` : '',
      `*Exported from Papyrus:* ${new Date().toISOString().slice(0, 10)}`,
      '',
      '---',
      '',
    ].filter((l) => l !== undefined);

    if (highlights.length === 0) {
      lines.push('_No highlights or Q&A threads saved yet._');
      return lines.join('\n');
    }

    const getMessages = this.db.prepare(
      'SELECT role, content, input_mode, created_at FROM messages WHERE thread_id = ? ORDER BY created_at ASC'
    );
    const getAttachments = this.db.prepare(
      'SELECT source_type, file_path, external_url, original_name, annotation FROM highlight_attachments WHERE highlight_id = ? ORDER BY sort_order ASC, created_at ASC'
    );

    for (const h of highlights) {
      const heading = h.chapterTitle
        ? `## Page ${h.pageNumber} — ${h.chapterTitle}`
        : `## Page ${h.pageNumber}`;
      lines.push(heading, '');
      lines.push(`> ${h.selectedText.replace(/\n/g, '\n> ')}`, '');

      const atts = getAttachments.all(h.id) as Array<{
        source_type: 'file' | 'url';
        file_path: string | null;
        external_url: string | null;
        original_name: string | null;
        annotation: string;
      }>;
      for (const a of atts) {
        const rawAlt = a.annotation || a.original_name || 'Attached image';
        const safeAlt = rawAlt.replace(/[\r\n]+/g, ' ').replace(/[\[\]]/g, '').trim();
        const imgTarget = a.source_type === 'url' ? a.external_url : `attachments/${a.file_path}`;
        if (imgTarget) {
          lines.push(`![${safeAlt}](${imgTarget})`, '');
          if (a.annotation) {
            lines.push(`*Image note:* ${a.annotation}`, '');
          }
        }
      }

      if (h.threadId) {
        const msgs = getMessages.all(h.threadId) as Array<{
          role: string;
          content: string;
          input_mode: string;
          created_at: string;
        }>;
        for (const m of msgs) {
          if (m.role === 'user') {
            const tag = m.input_mode === 'voice' ? ' *(voice)*' : '';
            lines.push(`**Q${tag}:** ${m.content}`, '');
          } else if (m.role === 'assistant') {
            lines.push(`**A:**`, '', m.content, '');
          }
        }
      }

      lines.push('---', '');
    }

    return lines.join('\n');
  }

  private resolveChapterForPage(outline: OutlineItem[], pageNumber: number): string | null {
    let best: string | null = null;
    const walk = (items: OutlineItem[]) => {
      for (const item of items) {
        if (item.pageNumber !== null && item.pageNumber <= pageNumber) {
          best = item.title;
        }
        if (item.items.length > 0) {
          walk(item.items);
        }
      }
    };
    walk(outline);
    return best;
  }
}
