#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { buildStemmedFtsQuery } from '@papyrus/shared';
import { z } from 'zod';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultDbPath = path.resolve(__dirname, '..', '..', '..', 'data', 'papyrus.db');
const ollamaUrl = process.env.PAPYRUS_OLLAMA_URL || 'http://127.0.0.1:11434';
const ollamaEmbedModel = process.env.PAPYRUS_OLLAMA_EMBED_MODEL || 'qwen3-embedding:4b';

function resolveDbPath(): string {
  const dbFlagIdx = process.argv.indexOf('--db');
  if (dbFlagIdx !== -1 && process.argv[dbFlagIdx + 1]) {
    return path.resolve(process.argv[dbFlagIdx + 1]);
  }
  return process.env.PAPYRUS_DB_PATH || defaultDbPath;
}

function openReadOnlyDb(dbPath: string): Database.Database {
  if (!fs.existsSync(dbPath)) {
    throw new Error(`Papyrus database not found at ${dbPath}. Start the Papyrus server and import a book first.`);
  }
  return new Database(dbPath, { readonly: true, fileMustExist: true });
}

function normalizeL2(vec: Float32Array): Float32Array {
  let sumSq = 0;
  for (let i = 0; i < vec.length; i++) sumSq += vec[i] * vec[i];
  const norm = Math.sqrt(sumSq);
  if (norm === 0) return vec;
  const out = new Float32Array(vec.length);
  for (let i = 0; i < vec.length; i++) out[i] = vec[i] / norm;
  return out;
}

function dotProduct(a: Float32Array, b: Float32Array): number {
  const len = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < len; i++) sum += a[i] * b[i];
  return sum;
}

async function semanticSearchChunks(
  db: Database.Database,
  bookId: string,
  query: string,
  limit: number
): Promise<Array<{ pageNumber: number; snippet: string; score: number }> | null> {
  let rows: Array<{ page_number: number; content: string; embedding: Buffer; embedding_model: string | null }>;
  try {
    rows = db
      .prepare(
        'SELECT page_number, content, embedding, embedding_model FROM book_chunks WHERE book_id = ? AND embedding IS NOT NULL'
      )
      .all(bookId) as typeof rows;
  } catch {
    return null;
  }
  if (rows.length === 0) return null;

  const model = rows[0].embedding_model || ollamaEmbedModel;
  let queryVec: Float32Array;
  try {
    const res = await fetch(`${ollamaUrl}/api/embed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, input: [query] }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { embeddings?: number[][] };
    if (!data.embeddings?.[0]) return null;
    queryVec = normalizeL2(new Float32Array(data.embeddings[0]));
  } catch {
    return null;
  }

  const bestByPage = new Map<number, { pageNumber: number; snippet: string; score: number }>();
  for (const row of rows) {
    const ab = row.embedding.buffer.slice(row.embedding.byteOffset, row.embedding.byteOffset + row.embedding.byteLength);
    const vec = new Float32Array(ab);
    if (vec.length !== queryVec.length) continue;
    const score = dotProduct(queryVec, vec);
    const prev = bestByPage.get(row.page_number);
    if (!prev || score > prev.score) {
      bestByPage.set(row.page_number, {
        pageNumber: row.page_number,
        snippet: row.content.length > 320 ? row.content.slice(0, 320) + '…' : row.content,
        score,
      });
    }
  }

  return Array.from(bestByPage.values())
    .filter((h) => h.score > 0.25)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

const dbPath = resolveDbPath();

const server = new McpServer({
  name: 'papyrus-books',
  version: '0.2.0',
});

server.tool(
  'get_book_toc',
  'Return the title, author, page count, and table of contents (outline) of a book in Papyrus.',
  {
    bookId: z.string().describe('Papyrus book UUID'),
  },
  async ({ bookId }) => {
    const db = openReadOnlyDb(dbPath);
    try {
      const row = db
        .prepare('SELECT id, title, author, page_count, outline_json FROM books WHERE id = ?')
        .get(bookId) as
        | { id: string; title: string; author: string | null; page_count: number; outline_json: string | null }
        | undefined;

      if (!row) {
        return { content: [{ type: 'text', text: `Book ${bookId} not found.` }], isError: true };
      }

      const payload = {
        id: row.id,
        title: row.title,
        author: row.author,
        pageCount: row.page_count,
        outline: row.outline_json ? JSON.parse(row.outline_json) : [],
      };
      return { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }] };
    } finally {
      db.close();
    }
  }
);

server.tool(
  'get_page_text',
  'Fetch extracted text for a specific page (and optional surrounding window of pages) from a book in Papyrus.',
  {
    bookId: z.string().describe('Papyrus book UUID'),
    pageNumber: z.number().int().positive().describe('1-based page number'),
    window: z.number().int().min(0).max(2).default(0).describe('Number of adjacent pages before/after to include (0-2)'),
  },
  async ({ bookId, pageNumber, window }) => {
    const db = openReadOnlyDb(dbPath);
    try {
      const start = Math.max(1, pageNumber - window);
      const end = pageNumber + window;
      const rows = db
        .prepare(
          `
          SELECT page_number, text_content
          FROM book_pages
          WHERE book_id = ? AND page_number BETWEEN ? AND ?
          ORDER BY page_number ASC
          `
        )
        .all(bookId, start, end) as Array<{ page_number: number; text_content: string }>;

      if (rows.length === 0) {
        return {
          content: [{ type: 'text', text: `No indexed text found for book ${bookId} around page ${pageNumber}.` }],
        };
      }

      const formatted = rows
        .map((r) => `--- Page ${r.page_number} ---\n${r.text_content}`)
        .join('\n\n');
      return { content: [{ type: 'text', text: formatted }] };
    } finally {
      db.close();
    }
  }
);

server.tool(
  'search_book',
  'Hybrid search (stemmed EN/RU FTS5 + local Ollama semantic embeddings with RRF) across all pages of a book in Papyrus.',
  {
    bookId: z.string().describe('Papyrus book UUID'),
    query: z.string().min(1).describe('Search terms or conceptual query (English or Russian)'),
    limit: z.number().int().min(1).max(20).default(8).describe('Max snippets to return'),
  },
  async ({ bookId, query, limit }) => {
    const db = openReadOnlyDb(dbPath);
    try {
      const andQ = buildStemmedFtsQuery(query, 'AND');
      const orQ = buildStemmedFtsQuery(query, 'OR');

      const runFts = (fts: string) => {
        if (!fts) return [] as Array<{ pageNumber: number; snippet: string }>;
        return db
          .prepare(
            `
            SELECT page_number AS pageNumber,
                   snippet(book_pages_fts, 2, '[', ']', '…', 24) AS snippet
            FROM book_pages_fts
            WHERE book_id = ? AND book_pages_fts MATCH ?
            ORDER BY rank
            LIMIT ?
            `
          )
          .all(bookId, fts, limit * 2) as Array<{ pageNumber: number; snippet: string }>;
      };

      let lexical = runFts(andQ);
      if (lexical.length === 0 && orQ && orQ !== andQ) {
        lexical = runFts(orQ);
      }

      const semantic = await semanticSearchChunks(db, bookId, query, limit * 2);

      if (!semantic) {
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({ mode: 'lexical', results: lexical.slice(0, limit) }, null, 2),
            },
          ],
        };
      }

      const K = 60;
      const fused = new Map<
        number,
        { pageNumber: number; snippet: string; matchType: 'hybrid' | 'lexical' | 'semantic'; rrf: number }
      >();

      lexical.forEach((l, rank) => {
        fused.set(l.pageNumber, {
          pageNumber: l.pageNumber,
          snippet: l.snippet,
          matchType: 'lexical',
          rrf: 1 / (K + rank + 1),
        });
      });

      semantic.forEach((s, rank) => {
        const prev = fused.get(s.pageNumber);
        const add = 1 / (K + rank + 1);
        if (prev) {
          prev.matchType = 'hybrid';
          prev.rrf += add;
        } else {
          fused.set(s.pageNumber, {
            pageNumber: s.pageNumber,
            snippet: s.snippet,
            matchType: 'semantic',
            rrf: add,
          });
        }
      });

      const results = Array.from(fused.values())
        .sort((a, b) => b.rrf - a.rrf)
        .slice(0, limit);

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({ mode: 'hybrid', results }, null, 2),
          },
        ],
      };
    } finally {
      db.close();
    }
  }
);

server.tool(
  'list_past_qa',
  'List or search the reader’s previous highlights and Q&A threads in a book so answers can build on earlier discussions.',
  {
    bookId: z.string().describe('Papyrus book UUID'),
    query: z.string().optional().describe('Optional filter query across Q&A messages'),
    limit: z.number().int().min(1).max(20).default(10).describe('Max Q&A threads to return'),
  },
  async ({ bookId, query, limit }) => {
    const db = openReadOnlyDb(dbPath);
    try {
      const highlightIds: string[] = [];

      if (query) {
        const andQ = buildStemmedFtsQuery(query, 'AND');
        const orQ = buildStemmedFtsQuery(query, 'OR');
        const runMsgFts = (fts: string) =>
          fts
            ? (db
                .prepare(
                  `
                  SELECT DISTINCT t.highlight_id AS id
                  FROM messages_fts mf
                  JOIN threads t ON t.id = mf.thread_id
                  WHERE t.book_id = ? AND messages_fts MATCH ?
                  LIMIT ?
                  `
                )
                .all(bookId, fts, limit) as Array<{ id: string }>)
            : [];
        const runAttFts = (fts: string) => {
          if (!fts) return [] as Array<{ id: string }>;
          try {
            return db
              .prepare(
                `
                SELECT DISTINCT af.highlight_id AS id
                FROM attachments_fts af
                WHERE af.book_id = ? AND attachments_fts MATCH ?
                LIMIT ?
                `
              )
              .all(bookId, fts, limit) as Array<{ id: string }>;
          } catch {
            return [];
          }
        };

        let msgRows = runMsgFts(andQ);
        if (msgRows.length === 0 && orQ && orQ !== andQ) msgRows = runMsgFts(orQ);
        let attRows = runAttFts(andQ);
        if (attRows.length === 0 && orQ && orQ !== andQ) attRows = runAttFts(orQ);

        const seen = new Set<string>();
        for (const r of [...msgRows, ...attRows]) {
          if (!seen.has(r.id)) {
            seen.add(r.id);
            highlightIds.push(r.id);
          }
          if (highlightIds.length >= limit) break;
        }
      } else {
        let rows: Array<{ id: string }>;
        try {
          rows = db
            .prepare(
              `
              SELECT h.id
              FROM highlights h
              LEFT JOIN threads t ON t.highlight_id = h.id
              WHERE h.book_id = ?
                AND (
                  t.id IS NOT NULL
                  OR EXISTS (SELECT 1 FROM highlight_attachments a WHERE a.highlight_id = h.id)
                )
              ORDER BY COALESCE(
                t.updated_at,
                (SELECT MAX(a.updated_at) FROM highlight_attachments a WHERE a.highlight_id = h.id),
                h.created_at
              ) DESC
              LIMIT ?
              `
            )
            .all(bookId, limit) as Array<{ id: string }>;
        } catch {
          rows = db
            .prepare('SELECT highlight_id AS id FROM threads WHERE book_id = ? ORDER BY updated_at DESC LIMIT ?')
            .all(bookId, limit) as Array<{ id: string }>;
        }
        highlightIds.push(...rows.map((r) => r.id));
      }

      const results = highlightIds.map((hid) => {
        const meta = db
          .prepare(
            `
            SELECT t.id AS threadId,
                   h.id AS highlightId,
                   h.page_number AS pageNumber,
                   h.chapter_title AS chapterTitle,
                   h.selected_text AS selectedText
            FROM highlights h
            LEFT JOIN threads t ON t.highlight_id = h.id
            WHERE h.id = ?
            `
          )
          .get(hid) as {
          threadId: string | null;
          highlightId: string;
          pageNumber: number;
          chapterTitle: string | null;
          selectedText: string;
        };

        const messages = meta.threadId
          ? (db
              .prepare('SELECT role, content, created_at AS createdAt FROM messages WHERE thread_id = ? ORDER BY created_at ASC')
              .all(meta.threadId) as Array<{ role: string; content: string; createdAt: string }>)
          : [];

        let attachments: Array<{
          id: string;
          sourceType: string;
          originalName: string | null;
          externalUrl: string | null;
          annotation: string;
          createdAt: string;
        }> = [];
        try {
          attachments = db
            .prepare(
              `
              SELECT id,
                     source_type AS sourceType,
                     original_name AS originalName,
                     external_url AS externalUrl,
                     annotation,
                     created_at AS createdAt
              FROM highlight_attachments
              WHERE highlight_id = ?
              ORDER BY sort_order ASC, created_at ASC
              `
            )
            .all(meta.highlightId) as typeof attachments;
        } catch {
          attachments = [];
        }

        return {
          id: meta.threadId ?? meta.highlightId,
          highlightId: meta.highlightId,
          threadId: meta.threadId,
          pageNumber: meta.pageNumber,
          chapterTitle: meta.chapterTitle,
          selectedText: meta.selectedText,
          messages,
          attachments,
        };
      });

      return { content: [{ type: 'text', text: JSON.stringify(results, null, 2) }] };
    } finally {
      db.close();
    }
  }
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error('Papyrus MCP server fatal error:', err);
  process.exit(1);
});
