# Implementation Report: ADR-0001 — Highlight Image Attachments

- **ADR:** [0001-highlight-image-attachments.md](./0001-highlight-image-attachments.md)
- **Date:** 2026-12-15
- **Status:** Implemented & Verified

---

## 1. Overview

Implemented local-first image attachments (`file` upload / clipboard paste and external `url`) with searchable EN+RU annotations attached directly to PDF highlights (`highlight_id`), fully decoupled from Q&A threads (`threads`) across the database, REST API, MCP server, and web UI.

```mermaid
flowchart LR
  Web["@papyrus/web<br/>SelectionPopover · AttachmentStrip<br/>AddAttachmentModal · AttachmentLightbox"]
  API["@papyrus/server<br/>6 REST Endpoints + AttachmentService"]
  DB["SQLite (papyrus.db)<br/>highlight_attachments + attachments_fts"]
  FS["Disk Storage<br/>data/attachments/&lt;sha256&gt;.&lt;ext&gt;"]
  MCP["@papyrus/mcp-server<br/>list_past_qa"]
  LLM["agy-cli.ts<br/>buildCompanionPrompt"]

  Web --> API
  API --> DB
  API --> FS
  API --> LLM
  MCP --> DB
```

---

## 2. Changes by Package

### 2.1 Shared Contracts (`@papyrus/shared`)
- `packages/shared/src/index.ts`
  - Added Zod schemas and TypeScript types: `AttachmentSourceTypeSchema`, `HighlightAttachmentSchema`, `CreateUrlAttachmentSchema` (restricted to `http:` / `https:`), and `UpdateAttachmentSchema`.
  - Extended `HighlightSchema` with `attachmentCount: number` (default `0`).
  - Extended `BookSearchResult` with an `attachments` array (`attachmentId`, `highlightId`, `pageNumber`, `selectedText`, `snippet`).

### 2.2 Database, Storage & REST API (`@papyrus/server`)
- `packages/server/src/config.ts`
  - Added `attachmentsDir` (`<dataDir>/attachments`) and `maxAttachmentBytes` (15 MB).
- `packages/server/src/db/schema.ts`
  - Added `highlight_attachments` table (`ON DELETE CASCADE` on `books` and `highlights`, mutual-exclusivity `CHECK` on `file_path` vs `external_url`) and index `idx_attachments_highlight(highlight_id, sort_order, created_at)`.
  - Added `attachments_fts` FTS5 virtual table (`tokenize='porter unicode61'`, `content='highlight_attachments'`) with `attachments_ai`, `attachments_ad`, and `attachments_au` triggers indexing both `annotation` and EN+RU `stemmed_annotation`.
  - **Schema note:** The unindexed ID column in `attachments_fts` is named `id` (instead of `attachment_id` in the ADR draft) so it matches `highlight_attachments.id` as required by SQLite FTS5 external-content tables for `snippet()` and `rebuild`.
- `packages/server/src/services/attachments.ts`
  - Implemented `AttachmentService` with:
    - Magic-bytes validation (`detectImageFormat`) for PNG, JPEG, WebP, and GIF; rejects `image/svg+xml` and invalid payloads.
    - 15 MB file-size limit and `http:` / `https:` URL scheme validation.
    - SHA-256 content-addressed file storage (`data/attachments/<sha256>.<ext>`).
    - Reference-counted orphan file cleanup (`cleanupOrphanFiles`) invoked on attachment, highlight, and book deletion.
- `packages/server/src/index.ts`
  - Implemented all 6 REST endpoints:
    - `GET /api/highlights/:highlightId/attachments`
    - `POST /api/highlights/:highlightId/attachments/file` (multipart `file` + optional `annotation`)
    - `POST /api/highlights/:highlightId/attachments/url`
    - `PATCH /api/attachments/:id`
    - `DELETE /api/attachments/:id`
    - `GET /api/attachments/:id/file` (`X-Content-Type-Options: nosniff`, `Cache-Control: private, max-age=31536000, immutable`)
  - Hooked orphan file cleanup into `DELETE /api/highlights/:id` and `DELETE /api/books/:id`.
  - Passed attached image annotations into `llm.streamAnswer` context packet.
- `packages/server/src/services/books.ts`
  - Populated `attachmentCount` in `listHighlights` and `getHighlight`.
  - Integrated `attachments_fts` (with `AND` → `OR` fallback) into `searchBook`.
  - Extended `exportMarkdown` to output `![<alt>](attachments/<file_path>)` for local files and `![<alt>](<external_url>)` for external URLs, followed by `*Image note:* <annotation>`.
- `packages/server/src/services/llm/provider.ts` & `packages/server/src/services/llm/agy-cli.ts`
  - Added `attachmentAnnotations?: string[]` to `LlmQueryInput.contextPacket` and appended a compact `[ATTACHED IMAGE ANNOTATIONS]` section in `buildCompanionPrompt`.

### 2.3 MCP Server (`@papyrus/mcp-server`)
- `packages/mcp-server/src/index.ts`
  - Updated `list_past_qa` to query from `highlights` with `LEFT JOIN threads` so highlights with image attachments/annotations are returned even when no Q&A thread exists.
  - Added `attachments` array (`id`, `sourceType`, `originalName`, `externalUrl`, `annotation`, `createdAt`) to each returned item and included `attachments_fts` matches when filtering by `query`.

### 2.4 Frontend UI (`@papyrus/web`)
- `packages/web/src/lib/api.ts`: Added client methods for listing, uploading, attaching URLs, updating, deleting, and serving attachments.
- `packages/web/src/components/SelectionPopover.tsx`: Added the **Image** action button next to *Ask Gemini*, *Voice*, and *Define*.
- `packages/web/src/components/AttachmentStrip.tsx`: Compact **Attachments (N)** strip below the active passage quote with scrollable thumbnails, external-link badge, caption preview, and `+ Add image` button.
- `packages/web/src/components/AddAttachmentModal.tsx`: Two-tab modal (**File / Paste** with drag-and-drop, file picker, and `⌘V` clipboard image paste; **Image URL** with live preview and hotlink-error fallback) + multiline annotation input.
- `packages/web/src/components/AttachmentLightbox.tsx`: Fullscreen viewer with keyboard navigation (`←`/`→`/`Esc`), `referrerPolicy="no-referrer"`, broken-link fallback ("Image unavailable at link — Open URL"), inline annotation editing, open original link, and delete button.
- `packages/web/src/components/CompanionPanel.tsx` & `packages/web/src/components/ReaderView.tsx`:
  - Decoupled `activeHighlight` from `activeThread` so attaching an image or selecting a highlight without Q&A does not create an empty `threads` record; threads are created lazily on first question submission.
  - Displayed `attachmentCount` badges on highlight cards in the **Notes** tab and added **In image annotations** search results.

---

## 3. Post-Review Fixes Applied

1. **Keyboard event isolation in Lightbox & Modal:** Switched `keydown` listeners in `AttachmentLightbox.tsx` and `AddAttachmentModal.tsx` to `{ capture: true }` with `preventDefault()`, `stopPropagation()`, and `stopImmediatePropagation()`, preventing `←`/`→` in the lightbox from turning background PDF pages in `ReaderView.tsx` and allowing `Escape` to exit annotation edit mode cleanly.
2. **Thread-independent UI & MCP queries:** Refactored `ReaderView.tsx` and `CompanionPanel.tsx` to track `activeHighlight` independently of `activeThread` (creating threads lazily on first message), and updated `list_past_qa` in `packages/mcp-server/src/index.ts` to join from `highlights` via `LEFT JOIN threads`.

---

## 4. Verification

### 4.1 Integration Tests (`packages/server/src/server.test.ts`)
Ran `node --import tsx --test packages/server/src/server.test.ts` — **3/3 tests passed**:
- Valid PNG multipart upload + Russian annotation persistence + disk storage check.
- `GET /api/attachments/:id/file` payload equality, `Content-Type: image/png`, `X-Content-Type-Options: nosniff`, and `Cache-Control: immutable`.
- `400` rejection of SVG (`image/svg+xml`) and forged non-PNG files.
- External `https://` URL attachment creation and `400` rejection of `javascript:` URLs.
- `attachmentCount` tracking on highlight list responses.
- Annotation editing via `PATCH /api/attachments/:id`.
- Russian morphological FTS5 search (`"мандала"` matching `"Схема архетипической мандалы самости"`).
- Markdown export containing both `attachments/<sha256>.png` and external URL links + annotations.
- LLM prompt containing `[ATTACHED IMAGE ANNOTATIONS]`.
- SHA-256 deduplication across highlights and reference-counted orphan file deletion on `DELETE /api/attachments/:id` and cascading `DELETE /api/highlights/:id`.

### 4.2 Typecheck & Production Builds
- `@papyrus/shared`: `tsc -p packages/shared/tsconfig.json` — **PASS**
- `@papyrus/mcp-server`: `tsc -p packages/mcp-server/tsconfig.json` — **PASS**
- `@papyrus/server`: `tsc -p packages/server/tsconfig.json` — **PASS**
- `@papyrus/web`: `tsc -p packages/web/tsconfig.json --noEmit` + `vite build packages/web` — **PASS**
