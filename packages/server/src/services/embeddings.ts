import type Database from 'better-sqlite3';

export interface EmbeddingHealth {
  ok: boolean;
  provider: string;
  model: string;
  message?: string;
}

export interface EmbeddingProvider {
  readonly name: string;
  readonly model: string;
  checkHealth(): Promise<EmbeddingHealth>;
  embed(texts: string[]): Promise<Float32Array[]>;
}

export function normalizeL2(vec: Float32Array): Float32Array {
  let sumSq = 0;
  for (let i = 0; i < vec.length; i++) {
    sumSq += vec[i] * vec[i];
  }
  const norm = Math.sqrt(sumSq);
  if (norm === 0) return vec;
  const out = new Float32Array(vec.length);
  for (let i = 0; i < vec.length; i++) {
    out[i] = vec[i] / norm;
  }
  return out;
}

export function dotProduct(a: Float32Array, b: Float32Array): number {
  const len = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < len; i++) {
    sum += a[i] * b[i];
  }
  return sum;
}

export function float32ToBuffer(vec: Float32Array): Buffer {
  return Buffer.from(vec.buffer, vec.byteOffset, vec.byteLength);
}

export function bufferToFloat32(buf: Buffer): Float32Array {
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  return new Float32Array(ab);
}

export interface TextChunk {
  pageNumber: number;
  chunkIndex: number;
  content: string;
}

export function chunkPageText(
  pageNumber: number,
  text: string,
  maxChars = 950,
  overlap = 150
): TextChunk[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  if (clean.length <= maxChars) {
    return [{ pageNumber, chunkIndex: 0, content: clean }];
  }

  const chunks: TextChunk[] = [];
  let start = 0;
  let idx = 0;

  while (start < clean.length) {
    let end = Math.min(clean.length, start + maxChars);
    if (end < clean.length) {
      // Prefer breaking on sentence boundary or whitespace
      const slice = clean.slice(start, end);
      const lastPeriod = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('? '), slice.lastIndexOf('! '));
      if (lastPeriod > maxChars * 0.55) {
        end = start + lastPeriod + 1;
      } else {
        const lastSpace = slice.lastIndexOf(' ');
        if (lastSpace > maxChars * 0.5) {
          end = start + lastSpace;
        }
      }
    }

    const piece = clean.slice(start, end).trim();
    if (piece) {
      chunks.push({ pageNumber, chunkIndex: idx++, content: piece });
    }
    if (end >= clean.length) break;
    start = Math.max(end - overlap, start + 1);
  }

  return chunks;
}

export class OllamaEmbeddingProvider implements EmbeddingProvider {
  readonly name = 'ollama';

  constructor(
    private readonly baseUrl: string,
    public readonly model: string
  ) {}

  async checkHealth(): Promise<EmbeddingHealth> {
    try {
      const res = await fetch(`${this.baseUrl}/api/tags`, {
        signal: AbortSignal.timeout(2500),
      });
      if (!res.ok) {
        return {
          ok: false,
          provider: this.name,
          model: this.model,
          message: `Ollama returned HTTP ${res.status}`,
        };
      }
      const data = (await res.json()) as { models?: Array<{ name: string }> };
      const models = data.models ?? [];
      const installed = models.some(
        (m) => m.name === this.model || m.name.startsWith(`${this.model}:`) || this.model.startsWith(`${m.name}:`)
      );
      if (!installed) {
        return {
          ok: false,
          provider: this.name,
          model: this.model,
          message: `Model "${this.model}" not found in Ollama. Run: ollama pull ${this.model}`,
        };
      }
      return {
        ok: true,
        provider: this.name,
        model: this.model,
        message: `Ollama ${this.model} ready`,
      };
    } catch (err) {
      return {
        ok: false,
        provider: this.name,
        model: this.model,
        message: `Ollama unavailable at ${this.baseUrl}: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  async embed(texts: string[]): Promise<Float32Array[]> {
    if (texts.length === 0) return [];
    const res = await fetch(`${this.baseUrl}/api/embed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: this.model,
        input: texts,
      }),
      signal: AbortSignal.timeout(120_000),
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`Ollama /api/embed failed (${res.status}): ${detail.slice(0, 200)}`);
    }

    const data = (await res.json()) as { embeddings?: number[][] };
    if (!Array.isArray(data.embeddings) || data.embeddings.length !== texts.length) {
      throw new Error('Ollama returned unexpected embeddings payload');
    }

    return data.embeddings.map((arr) => normalizeL2(new Float32Array(arr)));
  }
}

export interface SemanticHit {
  pageNumber: number;
  snippet: string;
  score: number;
}

export class EmbeddingService {
  private readonly queue: string[] = [];
  private processing = false;
  private closed = false;

  constructor(
    private readonly db: Database.Database,
    public readonly provider: EmbeddingProvider
  ) {}

  stop() {
    this.closed = true;
    this.queue.length = 0;
  }

  checkHealth(): Promise<EmbeddingHealth> {
    return this.provider.checkHealth();
  }

  enqueueBook(bookId: string): void {
    if (this.closed) return;
    if (!this.queue.includes(bookId)) {
      this.queue.push(bookId);
    }
    if (!this.processing) {
      void this.drainQueue();
    }
  }

  enqueuePendingBooks(): void {
    const rows = this.db
      .prepare(
        `
        SELECT id FROM books
        WHERE indexed_at IS NOT NULL
          AND embedding_status IN ('pending', 'indexing', 'unavailable')
        ORDER BY updated_at DESC
        `
      )
      .all() as Array<{ id: string }>;
    for (const r of rows) {
      this.enqueueBook(r.id);
    }
  }

  async indexBookNow(bookId: string): Promise<void> {
    if (this.closed) return;

    const health = await this.provider.checkHealth();
    if (!health.ok) {
      this.db
        .prepare(
          `UPDATE books SET embedding_status = 'unavailable', embedding_error = ? WHERE id = ?`
        )
        .run(health.message ?? 'Ollama unavailable', bookId);
      return;
    }

    const pages = this.db
      .prepare('SELECT page_number, text_content FROM book_pages WHERE book_id = ? ORDER BY page_number ASC')
      .all(bookId) as Array<{ page_number: number; text_content: string }>;

    const allChunks: TextChunk[] = [];
    for (const p of pages) {
      allChunks.push(...chunkPageText(p.page_number, p.text_content));
    }

    this.db
      .prepare(
        `
        UPDATE books
        SET embedding_status = 'indexing',
            embedding_model = ?,
            embedding_chunks_done = 0,
            embedding_chunks_total = ?,
            embedding_error = NULL
        WHERE id = ?
        `
      )
      .run(this.provider.model, allChunks.length, bookId);

    this.db.prepare('DELETE FROM book_chunks WHERE book_id = ?').run(bookId);

    if (allChunks.length === 0) {
      this.db
        .prepare(`UPDATE books SET embedding_status = 'ready' WHERE id = ?`)
        .run(bookId);
      return;
    }

    const insertChunk = this.db.prepare(
      `
      INSERT INTO book_chunks (book_id, page_number, chunk_index, content, embedding, embedding_dim, embedding_model)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      `
    );
    const updateProgress = this.db.prepare(
      `UPDATE books SET embedding_chunks_done = ? WHERE id = ?`
    );

    const BATCH_SIZE = 12;
    let done = 0;

    try {
      for (let i = 0; i < allChunks.length; i += BATCH_SIZE) {
        if (this.closed) return;
        const batch = allChunks.slice(i, i + BATCH_SIZE);
        const vectors = await this.provider.embed(batch.map((c) => c.content));

        if (this.closed) return;
        const tx = this.db.transaction(() => {
          for (let j = 0; j < batch.length; j++) {
            const c = batch[j];
            const vec = vectors[j];
            insertChunk.run(
              bookId,
              c.pageNumber,
              c.chunkIndex,
              c.content,
              float32ToBuffer(vec),
              vec.length,
              this.provider.model
            );
          }
          done += batch.length;
          updateProgress.run(done, bookId);
        });
        tx();
      }

      this.db
        .prepare(`UPDATE books SET embedding_status = 'ready', embedding_error = NULL WHERE id = ?`)
        .run(bookId);
    } catch (err) {
      if (this.closed) return;
      const msg = err instanceof Error ? err.message : String(err);
      this.db
        .prepare(`UPDATE books SET embedding_status = 'error', embedding_error = ? WHERE id = ?`)
        .run(msg.slice(0, 300), bookId);
    }
  }

  async semanticSearch(bookId: string, query: string, limit = 15): Promise<SemanticHit[] | null> {
    const chunkRows = this.db
      .prepare(
        `
        SELECT page_number, content, embedding
        FROM book_chunks
        WHERE book_id = ? AND embedding IS NOT NULL
        `
      )
      .all(bookId) as Array<{ page_number: number; content: string; embedding: Buffer }>;

    if (chunkRows.length === 0) return null;

    let queryVec: Float32Array;
    try {
      const vecs = await this.provider.embed([query]);
      queryVec = vecs[0];
    } catch {
      return null;
    }

    // Score each chunk and keep the best chunk per page
    const bestByPage = new Map<number, SemanticHit>();
    for (const row of chunkRows) {
      const vec = bufferToFloat32(row.embedding);
      if (vec.length !== queryVec.length) continue;
      const score = dotProduct(queryVec, vec);
      const prev = bestByPage.get(row.page_number);
      if (!prev || score > prev.score) {
        bestByPage.set(row.page_number, {
          pageNumber: row.page_number,
          snippet: row.content.length > 260 ? row.content.slice(0, 260) + '…' : row.content,
          score,
        });
      }
    }

    return Array.from(bestByPage.values())
      .filter((h) => h.score > 0.25)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }

  private async drainQueue(): Promise<void> {
    this.processing = true;
    try {
      while (this.queue.length > 0 && !this.closed) {
        const bookId = this.queue.shift()!;
        await this.indexBookNow(bookId);
      }
    } finally {
      this.processing = false;
    }
  }
}
