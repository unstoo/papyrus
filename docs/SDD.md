# Papyrus — Technical Software Design Document (SDD)

**Version:** 1.0 (MVP)  
**Status:** Ready for Implementation  
**Companion Doc:** [PRD.md](./PRD.md)

---

## 1. System Architecture Overview

Papyrus runs as a **local-first web application** consisting of four core components running on the user's machine:

1. **Web Client (React + TypeScript + Vite):** PDF rendering (`PDF.js`), selection/highlight overlays, offline dictionary popover, voice-to-text capture, and streaming Q&A companion panel.
2. **Local API Server (Node.js + TypeScript + Fastify/Express):** Manages SQLite persistence, PDF file storage, text indexing, offline dictionary queries, and LLM orchestration.
3. **Papyrus Local MCP Server (`@modelcontextprotocol/sdk`):** Exposes read-only book & study context tools (`get_selection_context`, `search_book`, `get_page_text`, `get_book_toc`, `list_past_qa`) to the `agy` CLI.
4. **Antigravity CLI Bridge (`AgyCliProvider`):** Spawns the locally authenticated `agy` CLI process (v1.1.7, using the user's Gemini subscription via OAuth), connects it to the Papyrus MCP server, and streams responses back to the browser via Server-Sent Events (SSE).

```mermaid
flowchart LR
    subgraph Browser["Web Client (React + TS)"]
        PDF["PDF.js Viewer + Highlight Overlay"]
        DictUI["Dictionary Popover"]
        Voice["Web Speech API (STT)"]
        ChatUI["Context-Linked Q&A Panel"]
    end

    subgraph LocalServer["Local Backend (Node.js + TS)"]
        API["REST + SSE API"]
        DictSvc["Offline Dictionary Service"]
        Indexer["PDF Text Extractor / Indexer"]
        LLMBridge["AgyCliProvider"]
        DB[("SQLite + FTS5")]
        FS[("Local PDF Storage")]
    end

    subgraph MCP["Local MCP + LLM"]
        MCPServer["Papyrus MCP Server"]
        AgyCLI["Antigravity CLI (agy, OAuth Subscription)"]
    end

    PDF <--> API
    DictUI <--> API
    Voice --> ChatUI
    ChatUI <-->|SSE Stream| API

    API --> DictSvc --> DB
    API --> Indexer --> DB
    API --> FS
    API --> LLMBridge
    LLMBridge <-->|spawn / stdout stream| AgyCLI
    AgyCLI <-->|MCP stdio| MCPServer
    MCPServer --> DB
```

---

## 2. Tech Stack & Project Structure

### Tech Stack
| Layer | Technology | Rationale |
|-------|------------|-----------|
| **Monorepo / Build** | `pnpm` workspaces + TypeScript 5.x | Shared types between client, server, and MCP server |
| **Frontend** | React 19, Vite, Tailwind CSS, `pdfjs-dist`, `react-markdown` | Fast dev loop, crisp PDF rendering, clean typography |
| **Backend** | Node.js 22+, Fastify (or Hono/Express), `zod` | Lightweight local HTTP + SSE streaming |
| **Database** | SQLite via `better-sqlite3` + Drizzle ORM (or raw typed SQL) | Zero-config single-file DB, built-in FTS5 full-text search |
| **PDF Parsing (Server)** | `pdfjs-dist` (Node build) or `pdf-parse` | Extracts per-page text and outline for FTS5 + MCP |
| **MCP Server** | `@modelcontextprotocol/sdk` | Official TS SDK for exposing local book tools to Gemini CLI |
| **Voice Input** | Browser `SpeechRecognition` (`webkitSpeechRecognition`) | Zero-install real-time STT for MVP |

### Repository Layout
```text
papyrus/
├── package.json
├── pnpm-workspace.yaml
├── packages/
│   ├── shared/                 # Shared TypeScript types, Zod schemas, API contracts
│   │   └── src/
│   │       ├── types.ts
│   │       └── schemas.ts
│   ├── mcp-server/             # Local MCP server exposing book/Q&A tools
│   │   └── src/
│   │       ├── index.ts
│   │       └── tools.ts
│   ├── server/                 # Local HTTP + SSE backend
│   │   └── src/
│   │       ├── index.ts
│   │       ├── db/             # SQLite connection, migrations, queries
│   │       ├── services/
│   │       │   ├── books.ts    # PDF import, hashing, text indexing
│   │       │   ├── dictionary.ts
│   │       │   ├── export.ts   # Markdown export
│   │       │   └── llm/
│   │       │       ├── provider.ts        # LLMProvider interface
│   │       │       └── agy-cli.ts         # Antigravity CLI (agy) subprocess bridge
│   │       └── routes/
│   └── web/                    # React + Vite frontend
│       └── src/
│           ├── components/
│           │   ├── Library/
│           │   ├── Reader/     # PDF.js canvas, text layer, highlight overlay
│           │   ├── Dictionary/ # Instant popover
│           │   ├── Companion/  # Q&A threads, streaming markdown, voice button
│           │   └── Layout/
│           ├── hooks/
│           │   ├── useSelectionAnchor.ts
│           │   ├── useVoiceInput.ts
│           │   └── useSseChat.ts
│           └── lib/api.ts
└── data/                       # Git-ignored runtime directory
    ├── papyrus.db              # SQLite database (books, threads, FTS5)
    ├── dictionaries.db         # Separate SQLite DB for offline dictionary packs
    └── books/                  # Stored PDFs named by <sha256>.pdf
```

> **Design Note:** Keeping `dictionaries.db` separate from `papyrus.db` lets users swap, upgrade, or add language packs without bloating or risking their personal reading notes database.

---

## 3. Data Model (SQLite Schema)

### 3.1 Main Database (`data/papyrus.db`)

```sql
-- Books library
CREATE TABLE books (
  id TEXT PRIMARY KEY,              -- UUID v4
  sha256 TEXT NOT NULL UNIQUE,      -- Deduplication key
  title TEXT NOT NULL,
  author TEXT,
  file_path TEXT NOT NULL,          -- Relative path under data/books/
  page_count INTEGER NOT NULL,
  last_page INTEGER NOT NULL DEFAULT 1,
  zoom_level REAL NOT NULL DEFAULT 1.0,
  outline_json TEXT,                -- Extracted PDF Table of Contents (JSON)
  indexed_at TEXT,                  -- ISO timestamp once text extraction finishes
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Extracted page text for fast search & MCP context lookup
CREATE TABLE book_pages (
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  page_number INTEGER NOT NULL,
  text_content TEXT NOT NULL,
  PRIMARY KEY (book_id, page_number)
);

-- FTS5 index over book pages
CREATE VIRTUAL TABLE book_pages_fts USING fts5(
  book_id UNINDEXED,
  page_number UNINDEXED,
  text_content,
  content='book_pages',
  content_rowid='rowid'
);

-- Text anchors / highlights inside a PDF
CREATE TABLE highlights (
  id TEXT PRIMARY KEY,
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  page_number INTEGER NOT NULL,
  selected_text TEXT NOT NULL,
  prefix_text TEXT NOT NULL,        -- ~64 chars before selection (W3C TextQuoteSelector)
  suffix_text TEXT NOT NULL,        -- ~64 chars after selection
  rects_json TEXT NOT NULL,         -- Normalized [0..1] PDF bounding boxes: [{x,y,w,h}]
  color TEXT NOT NULL DEFAULT 'amber',
  chapter_title TEXT,               -- Resolved from book outline at creation time
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Q&A threads linked to a highlight (1 highlight -> 0..1 thread in MVP)
CREATE TABLE threads (
  id TEXT PRIMARY KEY,
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  highlight_id TEXT NOT NULL UNIQUE REFERENCES highlights(id) ON DELETE CASCADE,
  title TEXT,                       -- Auto-derived from first question or selection
  preset_id TEXT NOT NULL DEFAULT 'psychology_tutor',
  cli_conversation_id TEXT,         -- Optional agy --conversation <id> for multi-turn resume
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Individual messages within a thread
CREATE TABLE messages (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
  content TEXT NOT NULL,
  input_mode TEXT NOT NULL DEFAULT 'text' CHECK (input_mode IN ('text', 'voice', 'preset')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- FTS5 index over Q&A messages for searching past notes
CREATE VIRTUAL TABLE messages_fts USING fts5(
  thread_id UNINDEXED,
  content,
  content='messages',
  content_rowid='rowid'
);
```

### 3.2 Offline Dictionary Database (`data/dictionaries.db`)

```sql
CREATE TABLE dict_packs (
  id TEXT PRIMARY KEY,              -- e.g., 'en-en-wiktionary', 'en-es-freedict'
  name TEXT NOT NULL,
  source_lang TEXT NOT NULL,        -- ISO 639-1, e.g., 'en'
  target_lang TEXT NOT NULL,        -- e.g., 'en', 'es', 'de', 'pl'
  entry_count INTEGER NOT NULL,
  installed_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE dict_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pack_id TEXT NOT NULL REFERENCES dict_packs(id) ON DELETE CASCADE,
  headword TEXT NOT NULL,
  headword_norm TEXT NOT NULL,      -- Lowercase, trimmed, diacritics normalized
  pos TEXT,                         -- noun, verb, adj, etc.
  phonetic TEXT,
  definitions_json TEXT NOT NULL,   -- JSON array of { meaning, examples?, translation? }
  synonyms_json TEXT
);

CREATE INDEX idx_dict_headword_norm ON dict_entries(headword_norm, pack_id);
```

---

## 4. Deep-Dive Subsystems

### 4.1 PDF Anchoring & Highlight Rendering

Accurate, zoom-independent highlighting in `PDF.js` requires storing **two complementary selectors** per highlight:

1. **Normalized Geometric Rects (`rects_json`):**
   - When the user selects text in the PDF.js `textLayer`, read `Range.getClientRects()`.
   - Convert each client rect relative to the page container's bounding box, dividing by page width/height to store normalized coordinates in `[0, 1]`.
   - On render, multiply normalized coordinates by the current viewport width/height so highlights scale cleanly at any zoom level (50%–300%).
2. **W3C TextQuoteSelector (`selected_text`, `prefix_text`, `suffix_text`):**
   - Stored alongside rects so that even if a future viewer engine (or EPUB in v2) renders the text differently, the anchor can still be re-located and matched.

**Overlay Architecture:**
- Render highlights as a lightweight pointer-events-enabled SVG/HTML layer positioned directly over the PDF canvas and *under* (or selectively interactive with) the PDF.js text layer so users can both click existing highlights and still select overlapping text.

---

### 4.2 Offline Dictionary Engine (Zero LLM Tokens)

**Lookup Flow:**
1. User selects text in the PDF.
2. If selection is **1–3 words** (and ≤ 40 chars), the frontend immediately fires `GET /api/dictionary/lookup?q=<term>&sourceLang=en&targetLang=<configured>`.
3. Backend normalizes `q` (lowercase, strip punctuation) and checks `dict_entries` by exact `headword_norm`.
4. **Lemmatization fallback:** If no exact match is found, apply lightweight rule-based English lemmatization (e.g., `-ies → -y`, `-ed`, `-ing`, `-s/-es`, irregular verb map) and retry.
5. Returns matched entries grouped by installed pack:
   - **Definition pack (`en-en`):** Bundled English definitions (Wiktionary/WordNet).
   - **Translation pack (`en-ru`):** Offline **English → Russian** pack (FreeDict `eng-rus` / Wiktionary / StarDict imported via `pnpm dict:import <file>`).
6. **Escalation to LLM:** The popover always renders a footer button: `Ask Gemini about "<term>" in context →`, which creates a highlight anchor and opens the Q&A panel pre-seeded with the word and surrounding paragraph.

---

### 4.3 Antigravity CLI (`agy`) + Local MCP Integration

This is the core architectural bridge that allows Papyrus to use the user's **Gemini subscription** without requiring a separate paid API key, while giving Gemini structured access to the book. (`agy` / `antigravity-cli` is the official replacement for the deprecated `gemini-cli`.)

#### Provider Abstraction
```ts
export interface LlmQueryInput {
  bookId: string;
  threadId: string;
  highlightId: string;
  cliConversationId?: string;
  userQuestion: string;
  systemPrompt: string;
  contextPacket: {
    bookTitle: string;
    chapterTitle?: string;
    pageNumber: number;
    selectedText: string;
    surroundingText: string;
  };
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
}

export interface LlmStreamEvent {
  type: 'delta' | 'tool_use' | 'done' | 'error';
  text?: string;
  toolName?: string;
  cliConversationId?: string;
  error?: string;
}

export interface LlmProvider {
  checkHealth(): Promise<{ ok: boolean; authStatus: string; message?: string }>;
  streamAnswer(input: LlmQueryInput, signal: AbortSignal): AsyncIterable<LlmStreamEvent>;
}
```

#### `AgyCliProvider` Implementation Details
- **Authentication:** Relies on the user's existing `agy` CLI OAuth session (signed in with Google account / Gemini subscription). On startup (and via `GET /api/health`), Papyrus verifies `agy --version` and readiness, displaying a clear setup banner if not authenticated.
- **Invocation Strategy:**
  - Spawn `agy` using Node's `child_process.spawn` (`shell: false`, args passed as an array to prevent shell injection).
  - Run non-interactively via `agy -p <prompt>` (with optional `--model <model>`, `--effort low|medium|high`, and `--conversation <id>` on follow-up turns in the same highlight thread).
  - Stream `stdout` chunks into `LlmStreamEvent` (`delta`, `done`) sent to the browser over **SSE**.
  - Attach `AbortSignal` so if the user clicks **Stop generating** or closes the tab, the child process is cleanly terminated (`SIGTERM`).
- **Context Budget & Token Efficiency:**
  - Never send the whole book in the prompt.
  - Send only: (1) compact system prompt (psychology reading companion instructions), (2) book title + chapter + page number, (3) selected text + ±1,200 chars of surrounding text, (4) recent messages in the current thread (if not resuming via `--conversation`).
  - If Gemini needs earlier definitions, chapter summaries, or related passages from the same book, it calls the **Papyrus Local MCP Server**.

#### Papyrus Local MCP Server (`packages/mcp-server`)
Registered in the local Antigravity MCP configuration pointing to `node packages/mcp-server/dist/index.js --db <path-to-papyrus.db>` (stdio transport, read-only SQLite connection).

**Exposed MCP Tools:**
| Tool Name | Input | Purpose |
|-----------|-------|---------|
| `get_book_toc` | `{ bookId }` | Returns the book's table of contents / chapter structure. |
| `get_page_text` | `{ bookId, pageNumber, window?: number }` | Fetches text for a specific page (and optional ±1 adjacent pages). |
| `search_book` | `{ bookId, query, limit?: number }` | Runs SQLite FTS5 search across the entire book to find where a concept was first introduced or defined. |
| `list_past_qa` | `{ bookId, query?: string, limit?: number }` | Retrieves the user's previous questions & answers in this book so Gemini can build on prior explanations. |

> **Security Guardrail:** The MCP server opens `papyrus.db` in **read-only mode** (`readonly: true`), has no filesystem write access, and only queries rows scoped to the requested `bookId`.

---

### 4.4 Voice-to-Text Input Pipeline

1. **Hook (`useVoiceInput.ts`):** Wraps `window.SpeechRecognition || window.webkitSpeechRecognition`.
2. **Configuration:** `continuous: true`, `interimResults: true`, configurable recognition language (defaults to `navigator.language` or user setting).
3. **UX Flow:**
   - User highlights text → clicks Mic button (or presses `V` while selection popover is open).
   - Live interim text streams into the Q&A textarea with a subtle pulsing recording indicator.
   - Clicking Stop (or pressing `Enter`) stops recognition and submits the transcript (or lets the user tweak a word first).
   - `input_mode` is saved as `'voice'` on the message record.
4. **Graceful Degradation:** If `SpeechRecognition` is unavailable (e.g., Firefox without flags), the mic button shows a tooltip explaining browser support (Chrome/Edge/Safari/Arc) and notes local Whisper as a planned v2 option.

---

## 5. REST & SSE API Contract

Base URL: `http://127.0.0.1:4321/api` (bound strictly to `127.0.0.1` — localhost only).

| Method & Endpoint | Description |
|-------------------|-------------|
| `GET /health` | Server status, SQLite status, `agy` CLI availability, installed dictionary packs. |
| `GET /books` | List all imported books with progress and Q&A counts. |
| `POST /books/import` | Multipart upload of a PDF; hashes, stores, extracts metadata/outline, queues FTS5 page indexing. |
| `GET /books/:id` | Get book metadata + outline. |
| `GET /books/:id/file` | Stream raw PDF bytes (`Accept-Ranges: bytes` for fast PDF.js incremental loading). |
| `PATCH /books/:id/state` | Update `last_page` and `zoom_level`. |
| `DELETE /books/:id` | Delete book, PDF file, highlights, and threads. |
| `GET /books/:id/search?q=` | Full-text search across book pages and past Q&As. |
| `GET /books/:id/highlights` | List all highlights (with thread summary) for a book. |
| `POST /books/:id/highlights` | Create a new highlight anchor (`page_number`, `selected_text`, `prefix_text`, `suffix_text`, `rects_json`). |
| `DELETE /highlights/:id` | Delete a highlight and its linked thread. |
| `GET /threads/:id` | Fetch full message history for a highlight's thread. |
| `POST /threads/:id/ask` | **SSE endpoint.** Persists user message, invokes `AgyCliProvider`, streams `delta` / `tool_use` / `done` events, and persists assistant response. |
| `GET /books/:id/export?format=md` | Download all highlights and Q&A threads formatted as Markdown. |
| `GET /dictionary/lookup?q=&targetLang=` | Instant offline dictionary + translation lookup. |

---

## 6. UI/UX Wireframe & Interaction Design

```text
+----------------------------------------------------------------------------------+
|  Papyrus   [ < Library ]   Thinking, Fast and Slow   Page [ 42 ] / 499   [ - + ] |
+---------------------------------------------+------------------------------------+
|                                             | [ Companion ]  [ Notes (18) ] [TOC]|
|                                             +------------------------------------+
|   ...System 1 operates automatically and    |  ANCHORED PASSAGE (p. 42)          |
|   quickly, with little or no effort and     |  "System 1 operates automatically   |
|   no sense of voluntary control.            |   and quickly..."                  |
|                                             |                                    |
|   +-----------------------------------+     |  You (voice):                      |
|   | [Define] [Ask] [Mic] [Highlight]  |     |  How is this different from        |
|   +-----------------------------------+     |  Freud's unconscious?              |
|                                             |                                    |
|   System 2 allocates attention to the       |  Gemini:                           |
|   effortful mental activities that demand   |  Great contrast. While Freud's     |
|   it, including complex computations...     |  unconscious emphasizes repressed  |
|                                             |  drives, Kahneman's System 1 is... |
|                                             |                                    |
|                                             +------------------------------------+
|                                             | [Explain simply] [Give example]    |
|                                             | [ Ask a follow-up...     ] [🎙][→] |
+---------------------------------------------+------------------------------------+
```

### Key UX Principles
- **Reading-first ergonomics:** Warm paper/dark themes, keyboard navigation (`←`/`→`, `/` to search, `Esc` to dismiss popover), collapsible right pane so the book can take 100% width when no Q&A is open.
- **Zero-latency dictionary:** Double-clicking a word never opens the heavy LLM sidebar—only a compact floating card appears.
- **Transparent tool use:** When Gemini calls an MCP tool (e.g., `search_book`), the chat UI shows a subtle pill (`Searching book for "cognitive ease"...`) so the reader knows why it paused for a second.

---

## 7. Security & Local Safety

- **Localhost-only binding:** Backend listens exclusively on `127.0.0.1` (not `0.0.0.0`).
- **Subprocess safety:** `AgyCliProvider` uses `spawn(bin, args, { shell: false })` and passes prompts cleanly without shell expansion.
- **Upload validation:** Validate PDF magic bytes (`%PDF-`) and enforce a sensible max file size (e.g., 200 MB).
- **MCP least privilege:** Papyrus MCP server uses a read-only SQLite connection and exposes no write or shell tools.

---

## 8. Phased Implementation Plan

### Phase 1 — Core Reader & Local Persistence (Foundation)
- Initialize `pnpm` monorepo (`shared`, `server`, `web`, `mcp-server`).
- Implement SQLite schema, migrations, PDF import/hashing, and background page text extraction + FTS5 indexing.
- Build `PDF.js` reader with page navigation, zoom, outline drawer, and persisted reading position.

### Phase 2 — Anchoring & Offline Dictionary
- Implement text selection capture (`Range.getClientRects()` → normalized rects + `TextQuoteSelector`) and highlight overlay rendering.
- Build `dictionaries.db` importer script (bundling a starter English dictionary + FreeDict bilingual pack loader) and `GET /api/dictionary/lookup` with lemmatization.
- Build the floating Selection Popover and Dictionary Card.

### Phase 3 — Antigravity CLI (`agy`) Bridge, Local MCP Server & Streaming Q&A
- Implement `packages/mcp-server` with `get_book_toc`, `get_page_text`, `search_book`, and `list_past_qa`.
- Implement `AgyCliProvider` with stdout streaming, `--conversation` thread resume, `AbortSignal` cancellation, and health/auth checks.
- Build the SSE `/threads/:id/ask` endpoint and the Companion Q&A panel with psychology-focused prompt presets.

### Phase 4 — Voice Input, Search & Export
- Add `useVoiceInput` hook (Web Speech API) and mic controls in both the selection popover and Q&A composer.
- Build the Notes & Q&A Inspector tab with FTS5 search and jump-to-highlight navigation.
- Add Markdown export (`GET /books/:id/export?format=md`) and polish keyboard shortcuts & themes.

---

## 9. Environment Verification Results (2026-12-14)

Checked on target macOS workspace:

| Tool | Status | Details |
|------|--------|---------|
| `node` | Installed | `v22.22.2` (`/Users/unstoo/.nvm/versions/node/v22.22.2/bin/node`) |
| `pnpm` | Installed | `/opt/homebrew/bin/pnpm` |
| `gemini-cli` | **Deprecated** | Deprecated in Homebrew (scheduled for disable on `2026-12-18`); official replacement is `antigravity-cli` (`agy`). |
| `agy` CLI | **Installed (`v1.1.7`) — Primary** | `/Users/unstoo/.local/bin/agy` — supports `-p` (non-interactive prompt), `--conversation <id>` (multi-turn resume), `--model`, and `--effort`. |
| **Dictionary Pair** | **Confirmed** | **English → Russian (`en-ru`)** translation + **English (`en-en`)** definitions. |

### Final Provider Decision
`AgyCliProvider` (wrapping `agy` v1.1.7) is the **primary MVP provider** behind the `LlmProvider` interface, keeping future providers (Gemini API key, Ollama, etc.) cleanly pluggable.
