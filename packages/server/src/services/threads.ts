import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import { stemText, type CompanionPresetId, type InputMode, type ThreadDetail, type ThreadMessage } from '@papyrus/shared';
import type { BookService } from './books.js';

interface ThreadRow {
  id: string;
  book_id: string;
  highlight_id: string;
  title: string | null;
  preset_id: CompanionPresetId;
  cli_conversation_id: string | null;
  created_at: string;
  updated_at: string;
}

interface MessageRow {
  id: string;
  thread_id: string;
  role: ThreadMessage['role'];
  content: string;
  input_mode: InputMode;
  created_at: string;
}

export class ThreadService {
  constructor(
    private readonly db: Database.Database,
    private readonly books: BookService
  ) {}

  getOrCreateThreadForHighlight(highlightId: string, presetId: CompanionPresetId = 'psychology_tutor'): ThreadDetail {
    const existing = this.db
      .prepare('SELECT id FROM threads WHERE highlight_id = ?')
      .get(highlightId) as { id: string } | undefined;

    if (existing) {
      return this.getThread(existing.id)!;
    }

    const highlight = this.books.getHighlight(highlightId);
    if (!highlight) throw new Error('Highlight not found');

    const id = crypto.randomUUID();
    const title = highlight.selectedText.slice(0, 80);

    this.db
      .prepare(
        `
        INSERT INTO threads (id, book_id, highlight_id, title, preset_id)
        VALUES (?, ?, ?, ?, ?)
        `
      )
      .run(id, highlight.bookId, highlightId, title, presetId);

    return this.getThread(id)!;
  }

  getThread(threadId: string): ThreadDetail | null {
    const row = this.db.prepare('SELECT * FROM threads WHERE id = ?').get(threadId) as ThreadRow | undefined;
    if (!row) return null;

    const highlight = this.books.getHighlight(row.highlight_id);
    if (!highlight) return null;

    const msgRows = this.db
      .prepare('SELECT * FROM messages WHERE thread_id = ? ORDER BY created_at ASC, rowid ASC')
      .all(threadId) as MessageRow[];

    return {
      id: row.id,
      bookId: row.book_id,
      highlightId: row.highlight_id,
      title: row.title,
      presetId: row.preset_id,
      cliConversationId: row.cli_conversation_id,
      highlight,
      messages: msgRows.map((m) => ({
        id: m.id,
        threadId: m.thread_id,
        role: m.role,
        content: m.content,
        inputMode: m.input_mode,
        createdAt: m.created_at,
      })),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  addMessage(threadId: string, role: ThreadMessage['role'], content: string, inputMode: InputMode = 'text'): ThreadMessage {
    const id = crypto.randomUUID();
    this.db
      .prepare(
        `
        INSERT INTO messages (id, thread_id, role, content, stemmed_content, input_mode)
        VALUES (?, ?, ?, ?, ?, ?)
        `
      )
      .run(id, threadId, role, content, stemText(content), inputMode);

    this.db
      .prepare("UPDATE threads SET updated_at = datetime('now') WHERE id = ?")
      .run(threadId);

    const row = this.db.prepare('SELECT * FROM messages WHERE id = ?').get(id) as MessageRow;
    return {
      id: row.id,
      threadId: row.thread_id,
      role: row.role,
      content: row.content,
      inputMode: row.input_mode,
      createdAt: row.created_at,
    };
  }

  updatePreset(threadId: string, presetId: CompanionPresetId): void {
    this.db
      .prepare("UPDATE threads SET preset_id = ?, updated_at = datetime('now') WHERE id = ?")
      .run(presetId, threadId);
  }
}
