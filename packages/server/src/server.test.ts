import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { stemText, type LlmStreamEvent } from '@papyrus/shared';
import { buildServer } from './index.js';
import { EmbeddingService, normalizeL2, type EmbeddingProvider } from './services/embeddings.js';
import { buildCompanionPrompt } from './services/llm/agy-cli.js';
import type { LlmProvider, LlmQueryInput } from './services/llm/provider.js';

const mockEmbeddings: EmbeddingProvider = {
  name: 'mock-ollama',
  model: 'qwen3-embedding:4b',
  async checkHealth() {
    return { ok: true, provider: 'mock-ollama', model: 'qwen3-embedding:4b', message: 'Mock ready' };
  },
  async embed(texts: string[]) {
    return texts.map((t) => {
      const lower = t.toLowerCase();
      // Simple 3D semantic space: [intuition/system1, memory/freud, geometry/space]
      const v0 = /intuition|automatic|effortless|интуиц|system 1/.test(lower) ? 1 : 0.05;
      const v1 = /freud|repressed|unconscious|вытеснен|психолог/.test(lower) ? 1 : 0.05;
      const v2 = /euclid|geometry|dimension/.test(lower) ? 1 : 0.05;
      return normalizeL2(new Float32Array([v0, v1, v2]));
    });
  },
};

const mockLlm: LlmProvider = {
  name: 'mock-agy',
  async checkHealth() {
    return { ok: true, provider: 'mock-agy', version: 'test', message: 'Mock LLM ready' };
  },
  async *streamAnswer(input): AsyncIterable<LlmStreamEvent> {
    yield { type: 'delta', text: `Explaining "${input.contextPacket.selectedText}": ` };
    yield { type: 'delta', text: `Answer to "${input.userQuestion}".` };
    yield { type: 'done' };
  },
};

function makeTmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'papyrus-test-'));
}

test('health, offline EN-RU/EN-EN dictionary lookup, and lemmatization', async () => {
  const dir = makeTmpDir();
  const app = buildServer({
    dbPath: path.join(dir, 'papyrus.db'),
    dictDbPath: path.join(dir, 'dictionaries.db'),
    booksDir: path.join(dir, 'books'),
    llmProvider: mockLlm,
    embeddingProvider: mockEmbeddings,
    skipBackgroundEmbeddings: true,
  });

  try {
    const healthRes = await app.inject({ method: 'GET', url: '/api/health' });
    assert.equal(healthRes.statusCode, 200);
    const health = healthRes.json();
    assert.equal(health.status, 'ok');
    assert.equal(health.dictionary.packs.length, 2);

    // Exact match
    const exactRes = await app.inject({
      method: 'GET',
      url: '/api/dictionary/lookup?q=heuristic&targetLang=ru',
    });
    assert.equal(exactRes.statusCode, 200);
    const exact = exactRes.json();
    assert.equal(exact.matchedTerm, 'heuristic');
    assert.equal(exact.lemmatized, false);
    assert.ok(exact.entries.some((e: { targetLang: string }) => e.targetLang === 'ru'));
    assert.ok(exact.entries.some((e: { targetLang: string }) => e.targetLang === 'en'));

    // Inflected form -> lemmatization ("repressed" -> "repress")
    const lemmaRes = await app.inject({
      method: 'GET',
      url: '/api/dictionary/lookup?q=repressed&targetLang=ru',
    });
    assert.equal(lemmaRes.statusCode, 200);
    const lemma = lemmaRes.json();
    assert.equal(lemma.matchedTerm, 'repress');
    assert.equal(lemma.lemmatized, true);
    assert.ok(lemma.entries.length >= 2);
  } finally {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('highlights, context-linked SSE Q&A persistence, search, and Markdown export', async () => {
  const dir = makeTmpDir();
  const dbPath = path.join(dir, 'papyrus.db');
  const app = buildServer({
    dbPath,
    dictDbPath: path.join(dir, 'dictionaries.db'),
    booksDir: path.join(dir, 'books'),
    llmProvider: mockLlm,
    embeddingProvider: mockEmbeddings,
    skipBackgroundEmbeddings: true,
  });

  try {
    // Seed a book directly in SQLite to test highlight/thread/search/export flows
    const Database = (await import('better-sqlite3')).default;
    const rawDb = new Database(dbPath);
    const bookId = 'book-test-1';
    rawDb
      .prepare(
        `INSERT INTO books (id, sha256, title, author, file_path, page_count, last_page)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(bookId, 'abc123', 'Thinking, Fast and Slow', 'Daniel Kahneman', 'abc123.pdf', 10, 1);
    rawDb
      .prepare('INSERT INTO book_pages (book_id, page_number, text_content, stemmed_content) VALUES (?, ?, ?, ?)')
      .run(
        bookId,
        1,
        'System 1 operates automatically and quickly, with little or no effort and no sense of voluntary control.',
        stemText('System 1 operates automatically and quickly, with little or no effort and no sense of voluntary control.')
      );
    rawDb
      .prepare('INSERT INTO book_pages (book_id, page_number, text_content, stemmed_content) VALUES (?, ?, ?, ?)')
      .run(
        bookId,
        2,
        'Психология изучает бессознательное вытеснение и когнитивные процессы.',
        stemText('Психология изучает бессознательное вытеснение и когнитивные процессы.')
      );
    rawDb.close();

    // Create highlight
    const hlRes = await app.inject({
      method: 'POST',
      url: `/api/books/${bookId}/highlights`,
      payload: {
        pageNumber: 1,
        selectedText: 'System 1 operates automatically',
        prefixText: '',
        suffixText: ' and quickly',
        rects: [{ x: 0.1, y: 0.2, w: 0.5, h: 0.04 }],
        color: 'amber',
      },
    });
    assert.equal(hlRes.statusCode, 201);
    const highlight = hlRes.json();

    // Create thread for highlight
    const threadRes = await app.inject({
      method: 'POST',
      url: `/api/highlights/${highlight.id}/thread`,
    });
    assert.equal(threadRes.statusCode, 200);
    const thread = threadRes.json();

    // Stream Q&A via SSE
    const askRes = await app.inject({
      method: 'POST',
      url: `/api/threads/${thread.id}/ask`,
      payload: {
        question: 'How does this differ from System 2?',
        inputMode: 'voice',
        presetId: 'psychology_tutor',
      },
    });
    assert.equal(askRes.statusCode, 200);
    assert.match(askRes.body, /System 1 operates automatically/);
    assert.match(askRes.body, /"type":"done"/);

    // Verify persisted messages
    const getThreadRes = await app.inject({
      method: 'GET',
      url: `/api/threads/${thread.id}`,
    });
    assert.equal(getThreadRes.statusCode, 200);
    const savedThread = getThreadRes.json();
    assert.equal(savedThread.messages.length, 2);
    assert.equal(savedThread.messages[0].inputMode, 'voice');
    assert.equal(savedThread.messages[1].role, 'assistant');

    // Verify FTS5 search across pages & Q&A notes
    const searchRes = await app.inject({
      method: 'GET',
      url: `/api/books/${bookId}/search?q=System`,
    });
    assert.equal(searchRes.statusCode, 200);
    const search = searchRes.json();
    assert.equal(search.pages.length, 1);
    assert.equal(search.notes.length, 2);

    // Verify Markdown export
    const exportRes = await app.inject({
      method: 'GET',
      url: `/api/books/${bookId}/export`,
    });
    assert.equal(exportRes.statusCode, 200);
    assert.match(exportRes.body, /# Thinking, Fast and Slow/);
    assert.match(exportRes.body, /System 1 operates automatically/);
    assert.match(exportRes.body, /How does this differ from System 2\?/);

    // Verify Russian morphological stemming in FTS5 ("психологии" -> matches "Психология")
    const ruStemRes = await app.inject({
      method: 'GET',
      url: `/api/books/${bookId}/search?q=${encodeURIComponent('психологии')}`,
    });
    assert.equal(ruStemRes.statusCode, 200);
    const ruStem = ruStemRes.json();
    assert.equal(ruStem.pages.length, 1);
    assert.equal(ruStem.pages[0].pageNumber, 2);

    // Index embeddings and verify cross-lingual semantic hybrid search
    const rawDb2 = new Database(dbPath);
    const embedSvc = new EmbeddingService(rawDb2, mockEmbeddings);
    await embedSvc.indexBookNow(bookId);
    rawDb2.close();

    // Query in Russian ("интуиция") should semantically find English Page 1 ("System 1 operates automatically...")
    const hybridRes = await app.inject({
      method: 'GET',
      url: `/api/books/${bookId}/search?q=${encodeURIComponent('интуиция')}`,
    });
    assert.equal(hybridRes.statusCode, 200);
    const hybrid = hybridRes.json();
    assert.equal(hybrid.mode, 'hybrid');
    assert.ok(hybrid.pages.some((p: { pageNumber: number; matchType: string }) => p.pageNumber === 1 && p.matchType === 'semantic'));
  } finally {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Minimal valid 1x1 transparent PNG
const VALID_PNG_BYTES = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex'
);

function buildMultipartPayload(fields: Array<{ name: string; value?: string; filename?: string; contentType?: string; data?: Buffer }>) {
  const boundary = '----PapyrusTestBoundary7MA4YWxkTrZu0gW';
  const chunks: Buffer[] = [];
  for (const field of fields) {
    chunks.push(Buffer.from(`--${boundary}\r\n`));
    if (field.data !== undefined) {
      chunks.push(
        Buffer.from(
          `Content-Disposition: form-data; name="${field.name}"; filename="${field.filename ?? 'file.bin'}"\r\n` +
            `Content-Type: ${field.contentType ?? 'application/octet-stream'}\r\n\r\n`
        )
      );
      chunks.push(field.data);
      chunks.push(Buffer.from('\r\n'));
    } else {
      chunks.push(Buffer.from(`Content-Disposition: form-data; name="${field.name}"\r\n\r\n`));
      chunks.push(Buffer.from(`${field.value ?? ''}\r\n`));
    }
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return {
    payload: Buffer.concat(chunks),
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
  };
}

test('highlight image attachments: file upload, validation, URL, editing, RU FTS5 search, Markdown export, LLM prompt, and orphan cleanup', async () => {
  const dir = makeTmpDir();
  const dbPath = path.join(dir, 'papyrus.db');
  const attachmentsDir = path.join(dir, 'attachments');

  let capturedLlmInput: LlmQueryInput | null = null;
  const capturingLlm: LlmProvider = {
    name: 'mock-agy-capture',
    async checkHealth() {
      return { ok: true, provider: 'mock-agy-capture', version: 'test', message: 'Mock ready' };
    },
    async *streamAnswer(input): AsyncIterable<LlmStreamEvent> {
      capturedLlmInput = input;
      yield { type: 'delta', text: 'Noted your image annotations.' };
      yield { type: 'done' };
    },
  };

  const app = buildServer({
    dbPath,
    dictDbPath: path.join(dir, 'dictionaries.db'),
    booksDir: path.join(dir, 'books'),
    attachmentsDir,
    llmProvider: capturingLlm,
    embeddingProvider: mockEmbeddings,
    skipBackgroundEmbeddings: true,
  });

  try {
    const Database = (await import('better-sqlite3')).default;
    const rawDb = new Database(dbPath);
    const bookId = 'book-att-1';
    rawDb
      .prepare(
        `INSERT INTO books (id, sha256, title, author, file_path, page_count, last_page)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(bookId, 'def456', 'Man and His Symbols', 'Carl Jung', 'def456.pdf', 5, 1);
    rawDb
      .prepare('INSERT INTO book_pages (book_id, page_number, text_content, stemmed_content) VALUES (?, ?, ?, ?)')
      .run(
        bookId,
        1,
        'The mandala is an archetypal symbol of wholeness and the Self.',
        stemText('The mandala is an archetypal symbol of wholeness and the Self.')
      );
    rawDb.close();

    // Create two highlights
    const hl1Res = await app.inject({
      method: 'POST',
      url: `/api/books/${bookId}/highlights`,
      payload: {
        pageNumber: 1,
        selectedText: 'The mandala is an archetypal symbol of wholeness',
        prefixText: '',
        suffixText: '',
        rects: [{ x: 0.1, y: 0.2, w: 0.6, h: 0.04 }],
        color: 'amber',
      },
    });
    assert.equal(hl1Res.statusCode, 201);
    const hl1 = hl1Res.json();
    assert.equal(hl1.attachmentCount, 0);

    const hl2Res = await app.inject({
      method: 'POST',
      url: `/api/books/${bookId}/highlights`,
      payload: {
        pageNumber: 1,
        selectedText: 'symbol of wholeness and the Self',
        prefixText: '',
        suffixText: '',
        rects: [{ x: 0.1, y: 0.3, w: 0.5, h: 0.04 }],
        color: 'mint',
      },
    });
    assert.equal(hl2Res.statusCode, 201);
    const hl2 = hl2Res.json();

    // 1. Reject SVG upload (XSS prevention)
    const svgForm = buildMultipartPayload([
      {
        name: 'file',
        filename: 'evil.svg',
        contentType: 'image/svg+xml',
        data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
      },
    ]);
    const svgRes = await app.inject({
      method: 'POST',
      url: `/api/highlights/${hl1.id}/attachments/file`,
      payload: svgForm.payload,
      headers: svgForm.headers,
    });
    assert.equal(svgRes.statusCode, 400);

    // 2. Reject invalid non-image bytes claiming to be PNG
    const badForm = buildMultipartPayload([
      {
        name: 'file',
        filename: 'fake.png',
        contentType: 'image/png',
        data: Buffer.from('not a real png image at all'),
      },
    ]);
    const badRes = await app.inject({
      method: 'POST',
      url: `/api/highlights/${hl1.id}/attachments/file`,
      payload: badForm.payload,
      headers: badForm.headers,
    });
    assert.equal(badRes.statusCode, 400);

    // 3. Upload valid PNG with Russian annotation
    const pngForm = buildMultipartPayload([
      { name: 'annotation', value: 'Схема архетипической мандалы самости' },
      {
        name: 'file',
        filename: 'mandala.png',
        contentType: 'image/png',
        data: VALID_PNG_BYTES,
      },
    ]);
    const uploadRes = await app.inject({
      method: 'POST',
      url: `/api/highlights/${hl1.id}/attachments/file`,
      payload: pngForm.payload,
      headers: pngForm.headers,
    });
    assert.equal(uploadRes.statusCode, 201);
    const fileAtt = uploadRes.json();
    assert.equal(fileAtt.sourceType, 'file');
    assert.equal(fileAtt.mimeType, 'image/png');
    assert.equal(fileAtt.annotation, 'Схема архетипической мандалы самости');
    assert.ok(fileAtt.filePath?.endsWith('.png'));

    const storedPath = path.join(attachmentsDir, fileAtt.filePath);
    assert.ok(fs.existsSync(storedPath), 'Uploaded PNG should exist on disk');

    // Verify serving file with security + cache headers
    const serveRes = await app.inject({
      method: 'GET',
      url: `/api/attachments/${fileAtt.id}/file`,
    });
    assert.equal(serveRes.statusCode, 200);
    assert.equal(serveRes.headers['content-type'], 'image/png');
    assert.equal(serveRes.headers['x-content-type-options'], 'nosniff');
    assert.match(String(serveRes.headers['cache-control']), /immutable/);
    assert.deepEqual(serveRes.rawPayload, VALID_PNG_BYTES);

    // 4. Reject unsafe URL scheme (javascript:)
    const badUrlRes = await app.inject({
      method: 'POST',
      url: `/api/highlights/${hl1.id}/attachments/url`,
      payload: { url: 'javascript:alert(1)', annotation: 'bad' },
    });
    assert.equal(badUrlRes.statusCode, 400);

    // 5. Add valid HTTPS URL attachment
    const urlRes = await app.inject({
      method: 'POST',
      url: `/api/highlights/${hl1.id}/attachments/url`,
      payload: {
        url: 'https://example.com/jung-mandala.jpg',
        annotation: 'Tibetan mandala reference',
      },
    });
    assert.equal(urlRes.statusCode, 201);
    const urlAtt = urlRes.json();
    assert.equal(urlAtt.sourceType, 'url');
    assert.equal(urlAtt.externalUrl, 'https://example.com/jung-mandala.jpg');

    // Verify highlight attachmentCount updated to 2
    const listHlRes = await app.inject({
      method: 'GET',
      url: `/api/books/${bookId}/highlights`,
    });
    assert.equal(listHlRes.statusCode, 200);
    const foundHl1 = listHlRes.json().highlights.find((h: { id: string }) => h.id === hl1.id);
    assert.equal(foundHl1.attachmentCount, 2);

    // 6. Edit annotation via PATCH
    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/attachments/${urlAtt.id}`,
      payload: { annotation: 'Updated Tibetan mandala painting' },
    });
    assert.equal(patchRes.statusCode, 200);
    assert.equal(patchRes.json().annotation, 'Updated Tibetan mandala painting');

    // 7. FTS5 search by Russian morphological form ("мандала" matches "мандалы")
    const ruSearchRes = await app.inject({
      method: 'GET',
      url: `/api/books/${bookId}/search?q=${encodeURIComponent('мандала')}`,
    });
    assert.equal(ruSearchRes.statusCode, 200);
    const ruSearch = ruSearchRes.json();
    assert.equal(ruSearch.attachments.length, 1);
    assert.equal(ruSearch.attachments[0].attachmentId, fileAtt.id);
    assert.equal(ruSearch.attachments[0].highlightId, hl1.id);

    // 8. Markdown export includes both file & URL attachments + annotations
    const exportRes = await app.inject({
      method: 'GET',
      url: `/api/books/${bookId}/export`,
    });
    assert.equal(exportRes.statusCode, 200);
    assert.match(exportRes.body, new RegExp(`attachments/${fileAtt.filePath}`));
    assert.match(exportRes.body, /https:\/\/example\.com\/jung-mandala\.jpg/);
    assert.match(exportRes.body, /Updated Tibetan mandala painting/);

    // 9. LLM prompt context includes attached image annotations
    const threadRes = await app.inject({
      method: 'POST',
      url: `/api/highlights/${hl1.id}/thread`,
    });
    const thread = threadRes.json();
    const askRes = await app.inject({
      method: 'POST',
      url: `/api/threads/${thread.id}/ask`,
      payload: { question: 'How does this relate to my images?' },
    });
    assert.equal(askRes.statusCode, 200);
    assert.ok(capturedLlmInput);
    const prompt = buildCompanionPrompt(capturedLlmInput);
    assert.match(prompt, /\[ATTACHED IMAGE ANNOTATIONS\]/);
    assert.match(prompt, /Схема архетипической мандалы самости/);
    assert.match(prompt, /Updated Tibetan mandala painting/);

    // 10. SHA-256 deduplication and orphan cleanup
    const dupForm = buildMultipartPayload([
      {
        name: 'file',
        filename: 'mandala-copy.png',
        contentType: 'image/png',
        data: VALID_PNG_BYTES,
      },
    ]);
    const dupRes = await app.inject({
      method: 'POST',
      url: `/api/highlights/${hl2.id}/attachments/file`,
      payload: dupForm.payload,
      headers: dupForm.headers,
    });
    assert.equal(dupRes.statusCode, 201);
    const dupAtt = dupRes.json();
    assert.equal(dupAtt.filePath, fileAtt.filePath, 'Identical PNG should deduplicate by SHA-256');

    // Deleting first attachment should keep file on disk because hl2 still references it
    const del1 = await app.inject({ method: 'DELETE', url: `/api/attachments/${fileAtt.id}` });
    assert.equal(del1.statusCode, 200);
    assert.ok(fs.existsSync(storedPath), 'Shared file must remain on disk while still referenced');

    // Deleting hl2 (cascade) should remove the last reference and delete the orphan file from disk
    const delHl2 = await app.inject({ method: 'DELETE', url: `/api/highlights/${hl2.id}` });
    assert.equal(delHl2.statusCode, 200);
    assert.ok(!fs.existsSync(storedPath), 'Orphan file should be deleted when last reference is removed');
  } finally {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
