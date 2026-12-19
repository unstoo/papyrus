import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { stemText } from '@papyrus/shared';

function hasColumn(db: Database.Database, table: string, column: string): boolean {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return cols.some((c) => c.name === column);
}

export function openPapyrusDb(dbPath: string): Database.Database {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS books (
      id TEXT PRIMARY KEY,
      sha256 TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      author TEXT,
      file_path TEXT NOT NULL,
      page_count INTEGER NOT NULL,
      last_page INTEGER NOT NULL DEFAULT 1,
      zoom_level REAL NOT NULL DEFAULT 1.15,
      outline_json TEXT,
      indexed_at TEXT,
      embedding_status TEXT NOT NULL DEFAULT 'pending',
      embedding_model TEXT,
      embedding_chunks_done INTEGER NOT NULL DEFAULT 0,
      embedding_chunks_total INTEGER NOT NULL DEFAULT 0,
      embedding_error TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS book_pages (
      book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      page_number INTEGER NOT NULL,
      text_content TEXT NOT NULL,
      stemmed_content TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (book_id, page_number)
    );

    CREATE TABLE IF NOT EXISTS book_chunks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      page_number INTEGER NOT NULL,
      chunk_index INTEGER NOT NULL,
      content TEXT NOT NULL,
      embedding BLOB,
      embedding_dim INTEGER,
      embedding_model TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_book_chunks_book ON book_chunks(book_id, page_number);

    CREATE TABLE IF NOT EXISTS highlights (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      page_number INTEGER NOT NULL,
      selected_text TEXT NOT NULL,
      prefix_text TEXT NOT NULL DEFAULT '',
      suffix_text TEXT NOT NULL DEFAULT '',
      rects_json TEXT NOT NULL,
      color TEXT NOT NULL DEFAULT 'amber',
      chapter_title TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_highlights_book_page ON highlights(book_id, page_number);

    CREATE TABLE IF NOT EXISTS threads (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      highlight_id TEXT NOT NULL UNIQUE REFERENCES highlights(id) ON DELETE CASCADE,
      title TEXT,
      preset_id TEXT NOT NULL DEFAULT 'psychology_tutor',
      cli_conversation_id TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
      content TEXT NOT NULL,
      stemmed_content TEXT NOT NULL DEFAULT '',
      input_mode TEXT NOT NULL DEFAULT 'text' CHECK (input_mode IN ('text', 'voice', 'preset')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages(thread_id, created_at);

    CREATE TABLE IF NOT EXISTS highlight_attachments (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      highlight_id TEXT NOT NULL REFERENCES highlights(id) ON DELETE CASCADE,
      source_type TEXT NOT NULL CHECK (source_type IN ('file', 'url')),
      file_path TEXT,
      external_url TEXT,
      mime_type TEXT,
      file_size INTEGER,
      original_name TEXT,
      annotation TEXT NOT NULL DEFAULT '',
      stemmed_annotation TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      CHECK (
        (source_type = 'file' AND file_path IS NOT NULL AND external_url IS NULL) OR
        (source_type = 'url'  AND external_url IS NOT NULL AND file_path IS NULL)
      )
    );

    CREATE INDEX IF NOT EXISTS idx_attachments_highlight
      ON highlight_attachments(highlight_id, sort_order, created_at);
  `);

  // Safe migrations for existing papyrus.db files
  if (!hasColumn(db, 'books', 'embedding_status')) {
    db.exec(`
      ALTER TABLE books ADD COLUMN embedding_status TEXT NOT NULL DEFAULT 'pending';
      ALTER TABLE books ADD COLUMN embedding_model TEXT;
      ALTER TABLE books ADD COLUMN embedding_chunks_done INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE books ADD COLUMN embedding_chunks_total INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE books ADD COLUMN embedding_error TEXT;
    `);
  }

  let needsFtsMigration = false;
  if (!hasColumn(db, 'book_pages', 'stemmed_content')) {
    db.exec(`ALTER TABLE book_pages ADD COLUMN stemmed_content TEXT NOT NULL DEFAULT '';`);
    needsFtsMigration = true;
  }
  if (!hasColumn(db, 'messages', 'stemmed_content')) {
    db.exec(`ALTER TABLE messages ADD COLUMN stemmed_content TEXT NOT NULL DEFAULT '';`);
    needsFtsMigration = true;
  }

  // Check if FTS tables exist and have stemmed_content column
  const pagesFtsSql = db
    .prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='book_pages_fts'")
    .get() as { sql: string } | undefined;
  if (!pagesFtsSql || !pagesFtsSql.sql.includes('stemmed_content')) {
    needsFtsMigration = true;
  }

  if (needsFtsMigration) {
    db.exec(`
      DROP TRIGGER IF EXISTS book_pages_ai;
      DROP TRIGGER IF EXISTS book_pages_ad;
      DROP TRIGGER IF EXISTS book_pages_au;
      DROP TABLE IF EXISTS book_pages_fts;

      DROP TRIGGER IF EXISTS messages_ai;
      DROP TRIGGER IF EXISTS messages_ad;
      DROP TRIGGER IF EXISTS messages_au;
      DROP TABLE IF EXISTS messages_fts;
    `);

    // Backfill stemmed_content for existing rows
    const pages = db
      .prepare("SELECT rowid, text_content FROM book_pages WHERE stemmed_content = '' AND text_content != ''")
      .all() as Array<{ rowid: number; text_content: string }>;
    if (pages.length > 0) {
      const upd = db.prepare('UPDATE book_pages SET stemmed_content = ? WHERE rowid = ?');
      const tx = db.transaction(() => {
        for (const p of pages) {
          upd.run(stemText(p.text_content), p.rowid);
        }
      });
      tx();
    }

    const msgs = db
      .prepare("SELECT rowid, content FROM messages WHERE stemmed_content = '' AND content != ''")
      .all() as Array<{ rowid: number; content: string }>;
    if (msgs.length > 0) {
      const upd = db.prepare('UPDATE messages SET stemmed_content = ? WHERE rowid = ?');
      const tx = db.transaction(() => {
        for (const m of msgs) {
          upd.run(stemText(m.content), m.rowid);
        }
      });
      tx();
    }
  }

  db.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS book_pages_fts USING fts5(
      book_id UNINDEXED,
      page_number UNINDEXED,
      text_content,
      stemmed_content,
      content='book_pages',
      content_rowid='rowid',
      tokenize='porter unicode61'
    );

    CREATE TRIGGER IF NOT EXISTS book_pages_ai AFTER INSERT ON book_pages BEGIN
      INSERT INTO book_pages_fts(rowid, book_id, page_number, text_content, stemmed_content)
      VALUES (new.rowid, new.book_id, new.page_number, new.text_content, new.stemmed_content);
    END;

    CREATE TRIGGER IF NOT EXISTS book_pages_ad AFTER DELETE ON book_pages BEGIN
      INSERT INTO book_pages_fts(book_pages_fts, rowid, book_id, page_number, text_content, stemmed_content)
      VALUES ('delete', old.rowid, old.book_id, old.page_number, old.text_content, old.stemmed_content);
    END;

    CREATE TRIGGER IF NOT EXISTS book_pages_au AFTER UPDATE ON book_pages BEGIN
      INSERT INTO book_pages_fts(book_pages_fts, rowid, book_id, page_number, text_content, stemmed_content)
      VALUES ('delete', old.rowid, old.book_id, old.page_number, old.text_content, old.stemmed_content);
      INSERT INTO book_pages_fts(rowid, book_id, page_number, text_content, stemmed_content)
      VALUES (new.rowid, new.book_id, new.page_number, new.text_content, new.stemmed_content);
    END;

    CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
      thread_id UNINDEXED,
      content,
      stemmed_content,
      content='messages',
      content_rowid='rowid',
      tokenize='porter unicode61'
    );

    CREATE TRIGGER IF NOT EXISTS messages_ai AFTER INSERT ON messages BEGIN
      INSERT INTO messages_fts(rowid, thread_id, content, stemmed_content)
      VALUES (new.rowid, new.thread_id, new.content, new.stemmed_content);
    END;

    CREATE TRIGGER IF NOT EXISTS messages_ad AFTER DELETE ON messages BEGIN
      INSERT INTO messages_fts(messages_fts, rowid, thread_id, content, stemmed_content)
      VALUES ('delete', old.rowid, old.thread_id, old.content, old.stemmed_content);
    END;

    CREATE TRIGGER IF NOT EXISTS messages_au AFTER UPDATE ON messages BEGIN
      INSERT INTO messages_fts(messages_fts, rowid, thread_id, content, stemmed_content)
      VALUES ('delete', old.rowid, old.thread_id, old.content, old.stemmed_content);
      INSERT INTO messages_fts(rowid, thread_id, content, stemmed_content)
      VALUES (new.rowid, new.thread_id, new.content, new.stemmed_content);
    END;

    CREATE VIRTUAL TABLE IF NOT EXISTS attachments_fts USING fts5(
      book_id UNINDEXED,
      highlight_id UNINDEXED,
      id UNINDEXED,
      annotation,
      stemmed_annotation,
      content='highlight_attachments',
      content_rowid='rowid',
      tokenize='porter unicode61'
    );

    CREATE TRIGGER IF NOT EXISTS attachments_ai AFTER INSERT ON highlight_attachments BEGIN
      INSERT INTO attachments_fts(rowid, book_id, highlight_id, id, annotation, stemmed_annotation)
      VALUES (new.rowid, new.book_id, new.highlight_id, new.id, new.annotation, new.stemmed_annotation);
    END;

    CREATE TRIGGER IF NOT EXISTS attachments_ad AFTER DELETE ON highlight_attachments BEGIN
      INSERT INTO attachments_fts(attachments_fts, rowid, book_id, highlight_id, id, annotation, stemmed_annotation)
      VALUES ('delete', old.rowid, old.book_id, old.highlight_id, old.id, old.annotation, old.stemmed_annotation);
    END;

    CREATE TRIGGER IF NOT EXISTS attachments_au AFTER UPDATE ON highlight_attachments BEGIN
      INSERT INTO attachments_fts(attachments_fts, rowid, book_id, highlight_id, id, annotation, stemmed_annotation)
      VALUES ('delete', old.rowid, old.book_id, old.highlight_id, old.id, old.annotation, old.stemmed_annotation);
      INSERT INTO attachments_fts(rowid, book_id, highlight_id, id, annotation, stemmed_annotation)
      VALUES (new.rowid, new.book_id, new.highlight_id, new.id, new.annotation, new.stemmed_annotation);
    END;
  `);

  if (needsFtsMigration) {
    db.exec(`
      INSERT INTO book_pages_fts(book_pages_fts) VALUES ('rebuild');
      INSERT INTO messages_fts(messages_fts) VALUES ('rebuild');
    `);
  }

  return db;
}

export function openDictionaryDb(dictDbPath: string): Database.Database {
  fs.mkdirSync(path.dirname(dictDbPath), { recursive: true });
  const db = new Database(dictDbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS dict_packs (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      source_lang TEXT NOT NULL,
      target_lang TEXT NOT NULL,
      entry_count INTEGER NOT NULL DEFAULT 0,
      installed_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS dict_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pack_id TEXT NOT NULL REFERENCES dict_packs(id) ON DELETE CASCADE,
      headword TEXT NOT NULL,
      headword_norm TEXT NOT NULL,
      pos TEXT,
      phonetic TEXT,
      definitions_json TEXT NOT NULL,
      synonyms_json TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_dict_headword_norm ON dict_entries(headword_norm, pack_id);
  `);

  return db;
}
