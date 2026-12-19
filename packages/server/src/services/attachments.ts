import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import {
  stemText,
  type AttachmentSourceType,
  type CreateUrlAttachmentInput,
  type HighlightAttachment,
  type UpdateAttachmentInput,
} from '@papyrus/shared';

interface AttachmentRow {
  id: string;
  book_id: string;
  highlight_id: string;
  source_type: AttachmentSourceType;
  file_path: string | null;
  external_url: string | null;
  mime_type: string | null;
  file_size: number | null;
  original_name: string | null;
  annotation: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface DetectedImageFormat {
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';
  ext: 'png' | 'jpg' | 'webp' | 'gif';
}

export function detectImageFormat(buffer: Buffer): DetectedImageFormat | null {
  if (buffer.length < 12) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { mimeType: 'image/png', ext: 'png' };
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mimeType: 'image/jpeg', ext: 'jpg' };
  }

  // WebP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { mimeType: 'image/webp', ext: 'webp' };
  }

  // GIF: GIF87a or GIF89a
  const header6 = buffer.subarray(0, 6).toString('ascii');
  if (header6 === 'GIF87a' || header6 === 'GIF89a') {
    return { mimeType: 'image/gif', ext: 'gif' };
  }

  return null;
}

function mapAttachment(row: AttachmentRow): HighlightAttachment {
  return {
    id: row.id,
    bookId: row.book_id,
    highlightId: row.highlight_id,
    sourceType: row.source_type,
    filePath: row.file_path,
    externalUrl: row.external_url,
    mimeType: row.mime_type,
    fileSize: row.file_size,
    originalName: row.original_name,
    annotation: row.annotation,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class AttachmentService {
  constructor(
    private readonly db: Database.Database,
    private readonly attachmentsDir: string,
    private readonly maxAttachmentBytes = 15 * 1024 * 1024
  ) {
    fs.mkdirSync(this.attachmentsDir, { recursive: true });
  }

  listByHighlight(highlightId: string): HighlightAttachment[] {
    const rows = this.db
      .prepare(
        `
        SELECT *
        FROM highlight_attachments
        WHERE highlight_id = ?
        ORDER BY sort_order ASC, created_at ASC
        `
      )
      .all(highlightId) as AttachmentRow[];
    return rows.map(mapAttachment);
  }

  getAttachment(id: string): HighlightAttachment | null {
    const row = this.db
      .prepare('SELECT * FROM highlight_attachments WHERE id = ?')
      .get(id) as AttachmentRow | undefined;
    return row ? mapAttachment(row) : null;
  }

  createFromFile(
    highlightId: string,
    buffer: Buffer,
    originalName: string,
    annotation = ''
  ): HighlightAttachment {
    const hl = this.db
      .prepare('SELECT id, book_id FROM highlights WHERE id = ?')
      .get(highlightId) as { id: string; book_id: string } | undefined;
    if (!hl) {
      throw new Error('Highlight not found');
    }

    if (buffer.length === 0) {
      throw new Error('Uploaded image file is empty');
    }
    if (buffer.length > this.maxAttachmentBytes) {
      throw new Error(
        `Image exceeds maximum allowed size of ${Math.round(this.maxAttachmentBytes / (1024 * 1024))} MB`
      );
    }

    const format = detectImageFormat(buffer);
    if (!format) {
      throw new Error('Unsupported image format. Only PNG, JPEG, WebP, and GIF images are allowed (SVG is not permitted).');
    }

    const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
    const fileName = `${sha256}.${format.ext}`;
    const fullPath = path.join(this.attachmentsDir, fileName);
    if (!fs.existsSync(fullPath)) {
      fs.writeFileSync(fullPath, buffer);
    }

    const id = crypto.randomUUID();
    const trimmedAnnotation = annotation.trim().slice(0, 4000);
    const nextOrder = (
      this.db
        .prepare('SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order FROM highlight_attachments WHERE highlight_id = ?')
        .get(highlightId) as { next_order: number }
    ).next_order;

    const cleanName = path.basename(originalName || `image.${format.ext}`).slice(0, 255);

    this.db
      .prepare(
        `
        INSERT INTO highlight_attachments (
          id, book_id, highlight_id, source_type, file_path, external_url,
          mime_type, file_size, original_name, annotation, stemmed_annotation, sort_order
        )
        VALUES (?, ?, ?, 'file', ?, NULL, ?, ?, ?, ?, ?, ?)
        `
      )
      .run(
        id,
        hl.book_id,
        highlightId,
        fileName,
        format.mimeType,
        buffer.length,
        cleanName,
        trimmedAnnotation,
        stemText(trimmedAnnotation),
        nextOrder
      );

    this.db.prepare("UPDATE books SET updated_at = datetime('now') WHERE id = ?").run(hl.book_id);
    return this.getAttachment(id)!;
  }

  createFromUrl(highlightId: string, input: CreateUrlAttachmentInput): HighlightAttachment {
    const hl = this.db
      .prepare('SELECT id, book_id FROM highlights WHERE id = ?')
      .get(highlightId) as { id: string; book_id: string } | undefined;
    if (!hl) {
      throw new Error('Highlight not found');
    }

    let parsed: URL;
    try {
      parsed = new URL(input.url);
    } catch {
      throw new Error('Invalid image URL');
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('Only http:// and https:// URLs are allowed');
    }

    const id = crypto.randomUUID();
    const trimmedAnnotation = (input.annotation ?? '').trim().slice(0, 4000);
    const nextOrder = (
      this.db
        .prepare('SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order FROM highlight_attachments WHERE highlight_id = ?')
        .get(highlightId) as { next_order: number }
    ).next_order;

    this.db
      .prepare(
        `
        INSERT INTO highlight_attachments (
          id, book_id, highlight_id, source_type, file_path, external_url,
          mime_type, file_size, original_name, annotation, stemmed_annotation, sort_order
        )
        VALUES (?, ?, ?, 'url', NULL, ?, NULL, NULL, NULL, ?, ?, ?)
        `
      )
      .run(
        id,
        hl.book_id,
        highlightId,
        parsed.toString(),
        trimmedAnnotation,
        stemText(trimmedAnnotation),
        nextOrder
      );

    this.db.prepare("UPDATE books SET updated_at = datetime('now') WHERE id = ?").run(hl.book_id);
    return this.getAttachment(id)!;
  }

  updateAttachment(id: string, input: UpdateAttachmentInput): HighlightAttachment | null {
    const existing = this.getAttachment(id);
    if (!existing) return null;

    const annotation = input.annotation !== undefined ? input.annotation.trim() : existing.annotation;
    const sortOrder = input.sortOrder !== undefined ? input.sortOrder : existing.sortOrder;

    this.db
      .prepare(
        `
        UPDATE highlight_attachments
        SET annotation = ?, stemmed_annotation = ?, sort_order = ?, updated_at = datetime('now')
        WHERE id = ?
        `
      )
      .run(annotation, stemText(annotation), sortOrder, id);

    return this.getAttachment(id);
  }

  deleteAttachment(id: string): boolean {
    const row = this.db
      .prepare('SELECT file_path FROM highlight_attachments WHERE id = ?')
      .get(id) as { file_path: string | null } | undefined;
    if (!row) return false;

    const res = this.db.prepare('DELETE FROM highlight_attachments WHERE id = ?').run(id);
    if (res.changes > 0 && row.file_path) {
      this.cleanupOrphanFiles([row.file_path]);
    }
    return res.changes > 0;
  }

  getFilePathsForHighlight(highlightId: string): string[] {
    const rows = this.db
      .prepare('SELECT DISTINCT file_path FROM highlight_attachments WHERE highlight_id = ? AND file_path IS NOT NULL')
      .all(highlightId) as Array<{ file_path: string }>;
    return rows.map((r) => r.file_path);
  }

  getFilePathsForBook(bookId: string): string[] {
    const rows = this.db
      .prepare('SELECT DISTINCT file_path FROM highlight_attachments WHERE book_id = ? AND file_path IS NOT NULL')
      .all(bookId) as Array<{ file_path: string }>;
    return rows.map((r) => r.file_path);
  }

  cleanupOrphanFiles(filePaths: string[]): void {
    const unique = new Set(filePaths.filter(Boolean));
    const countStmt = this.db.prepare('SELECT COUNT(*) AS cnt FROM highlight_attachments WHERE file_path = ?');
    for (const filePath of unique) {
      const { cnt } = countStmt.get(filePath) as { cnt: number };
      if (cnt === 0) {
        const fullPath = path.join(this.attachmentsDir, path.basename(filePath));
        if (fs.existsSync(fullPath)) {
          try {
            fs.unlinkSync(fullPath);
          } catch {
            // Ignore cleanup errors
          }
        }
      }
    }
  }

  getAttachmentFile(id: string): {
    fullPath: string;
    mimeType: string;
    fileSize: number;
    originalName: string | null;
  } | null {
    const row = this.db
      .prepare('SELECT source_type, file_path, mime_type, file_size, original_name FROM highlight_attachments WHERE id = ?')
      .get(id) as
      | {
          source_type: AttachmentSourceType;
          file_path: string | null;
          mime_type: string | null;
          file_size: number | null;
          original_name: string | null;
        }
      | undefined;

    if (!row || row.source_type !== 'file' || !row.file_path) {
      return null;
    }

    const fullPath = path.join(this.attachmentsDir, path.basename(row.file_path));
    if (!fs.existsSync(fullPath)) {
      return null;
    }

    const stat = fs.statSync(fullPath);
    return {
      fullPath,
      mimeType: row.mime_type || 'application/octet-stream',
      fileSize: stat.size,
      originalName: row.original_name,
    };
  }
}
