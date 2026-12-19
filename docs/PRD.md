# Papyrus — Product Requirements Document (PRD)

**Version:** 1.0 (MVP)  
**Status:** Ready for Engineering  
**Date:** 2026-12-14  
**Target Platform:** Local-first Web Application (macOS primary; cross-platform browser compatible)

---

## 1. Executive Summary

**Papyrus** is a local-first reading environment that merges a distraction-free PDF reader with a context-aware LLM study companion and an instant offline dictionary. Designed primarily for reading dense non-fiction—such as psychology books, papers, and essays—Papyrus eliminates the friction of copy-pasting passages into external chat windows, prevents token waste on simple vocabulary lookups, and builds a permanent, passage-linked knowledge base of every question and explanation.

---

## 2. Problem Statement

Readers working through conceptually dense books (e.g., psychology, philosophy, cognitive science) frequently encounter:
1. **Context switching overhead:** Copying sentences from a PDF viewer into an external AI chat breaks reading flow and loses surrounding paragraph/chapter context.
2. **Ephemeral explanations:** Answers in a separate chat window are detached from the book. When re-reading a chapter weeks later, the reader cannot see their past questions or insights anchored to the passage.
3. **Token & latency waste on simple lookups:** Asking an LLM for the definition or translation of a single unfamiliar word is slow and burns LLM quota when an offline dictionary would answer instantly.
4. **Input friction while reading:** Typing long conceptual questions interrupts a relaxed reading posture; speaking a quick question is faster and more natural.

---

## 3. Target User & Primary Use Cases

### Persona
A self-directed reader studying psychology and non-fiction books in PDF format on a laptop/desktop, who already has a **Gemini subscription** (accessed via the installed Antigravity CLI, `agy`) and prefers a private, local-first tool where books and notes stay on their machine.

### Core User Journeys

| # | Journey | Expected Experience |
|---|---------|---------------------|
| 1 | **Import & Read a Book** | User drags-and-drops a PDF into Papyrus. It opens in a clean reader, remembers the last read page, and indexes text locally in the background. |
| 2 | **Instant Offline Word Lookup** | User double-clicks or selects a word/short phrase. A floating popover immediately displays offline definitions and/or translation (0 LLM tokens). If the nuance is still unclear, one click escalates to Gemini with the surrounding sentence. |
| 3 | **Text-Based Conceptual Q&A** | User highlights a confusing sentence or paragraph, clicks **Ask** (or presses shortcut), types a question (or picks a quick prompt like *"Explain simply"*, *"Give an everyday example"*, *"Contrast with related concept"*), and receives a streamed answer anchored to that passage. |
| 4 | **Voice-to-Text Question** | User highlights a passage, clicks the **Mic** icon (or holds shortcut), speaks their question aloud, reviews/submits the live transcript, and reads Gemini's text response. |
| 5 | **Context-Linked Knowledge Review** | Previously questioned passages remain subtly highlighted in the PDF. Clicking any highlight re-opens its exact multi-turn Q&A thread. A sidebar also lists all Q&As for the current book, filterable by search or page. |

---

## 4. Functional Requirements (MVP)

### 4.1 Library & Document Management
- **FR-1.1:** Import local PDF files via drag-and-drop or file picker.
- **FR-1.2:** Deduplicate books by file hash so re-importing the same PDF preserves existing highlights and Q&A threads.
- **FR-1.3:** Display a clean Library view showing book title, author (from PDF metadata or filename), reading progress (`Page X / Y`), and count of saved Q&A threads.
- **FR-1.4:** Persist reading state per book (last page, zoom level, sidebar state).
- **FR-1.5:** Extract and index page text locally upon import (for in-book search and LLM/MCP context retrieval).

### 4.2 PDF Reader & Selection UX
- **FR-2.1:** Render PDFs crisply using `PDF.js` with selectable text layer, smooth scrolling / page navigation, zoom controls, and Table of Contents (outline) drawer.
- **FR-2.2:** Selecting text triggers a lightweight **Selection Popover** near the highlight with actions:
  - **Define / Translate** (auto-triggered for 1–3 word selections, manual for longer selections)
  - **Ask Gemini** (opens/focuses the Q&A composer anchored to the selection)
  - **Voice Ask** (immediately starts voice-to-text capture anchored to the selection)
  - **Highlight Only** (saves a colored highlight without asking a question)
- **FR-2.3:** Render persisted highlights directly on the PDF pages. Clicking a highlight opens its linked Q&A thread in the companion panel.
- **FR-2.4:** Support multi-line selections and selections spanning paragraphs within a page (graceful fallback for cross-page selections).

### 4.3 Offline Dictionary & Translation (Zero LLM Tokens)
- **FR-3.1:** Provide instant (<50ms) local dictionary lookup for English definitions (part of speech, pronunciation, definitions, examples).
- **FR-3.2:** Ship/import an offline **English → Russian (`EN → RU`)** bilingual translation pack (e.g., FreeDict / Wiktionary / StarDict imported into local SQLite) so users get instant EN→RU translations and EN→EN definitions without network calls or LLM tokens, with architecture supporting additional language packs later.
- **FR-3.3:** Handle basic inflections/lemmatization (e.g., looking up *"repressed"* finds *"repress"*).
- **FR-3.4:** Include a **"Still unclear? Ask Gemini in context"** button in the dictionary popover that passes the word + surrounding sentence to the LLM companion.

### 4.4 LLM Companion (Gemini Subscription via `agy` + Local MCP)
- **FR-4.1:** Integrate with the user's **Gemini subscription** via the locally installed **Antigravity CLI (`agy` v1.1.7)**—the official replacement for the deprecated `gemini-cli`—managed by Papyrus's local backend.
- **FR-4.2:** Expose a **local MCP server** from Papyrus so Gemini (via `agy`) can autonomously query book context (surrounding paragraphs, table of contents, search across the book, past Q&A threads) without manually pasting or sending the entire PDF on every prompt.
- **FR-4.3:** Automatically attach structured context to every new question:
  - Book title & current chapter/section (if outline exists)
  - Exact selected text
  - Surrounding text window (preceding and following paragraphs)
- **FR-4.4:** Support multi-turn follow-up questions within the same highlight-anchored thread (persisting `agy --conversation <id>` per thread).
- **FR-4.5:** Stream responses token-by-token into the UI with Markdown rendering (headings, bullet lists, bold terms, blockquotes).
- **FR-4.6:** Provide configurable **Reading Companion Presets** (e.g., *Psychology Tutor*: clear conceptual explanations, real-world examples, clinical vs. everyday distinctions, concise by default).
- **FR-4.7:** Display clear status indicators for `agy` CLI auth/availability and actionable setup instructions if the user is not signed in.

### 4.5 Voice-to-Text Input
- **FR-5.1:** Allow users to dictate questions via a microphone button (and keyboard shortcut) using the browser's Web Speech API (`SpeechRecognition`).
- **FR-5.2:** Display live interim transcription in the question input box; allow the user to edit before sending or enable an optional "auto-send on pause" toggle.
- **FR-5.3:** Gracefully disable/hide voice controls with a clear tooltip if the browser lacks microphone permission or Web Speech API support.

### 4.6 Context-Linked Storage & Export
- **FR-6.1:** Store all books metadata, highlights, anchors, and Q&A conversations in a local SQLite database.
- **FR-6.2:** Provide a **Notes & Q&A Inspector** tab in the sidebar to browse and full-text search all Q&As in the current book (clicking jumps straight to the highlighted page and scrolls to the anchor).
- **FR-6.3:** Allow exporting a book's highlights and Q&A threads to a clean **Markdown** file (compatible with Obsidian/Notion/plain text).

---

## 5. Non-Functional Requirements

- **Local-First & Privacy:** All PDFs, highlights, Q&As, and dictionary data stay on the local filesystem. Only the specific prompt + context sent to Gemini leaves the machine via the user's authenticated `agy` CLI.
- **Performance:**
  - Dictionary lookup: `< 50 ms` p95.
  - PDF page render: `< 150 ms` for typical text-heavy psychology books.
  - First streamed LLM token: bounded by `agy` CLI startup/network latency (target minimal overhead from Papyrus backend).
- **Resilience:** If `agy` CLI is offline or rate-limited, the PDF reader, highlights, past Q&As, and offline dictionary remain 100% functional.
- **Extensibility:** Architecture must cleanly separate the document viewer interface (to add EPUB/Markdown in v2) and the LLM provider interface (to add Gemini API key or local Ollama models later).

---

## 6. Out of Scope for MVP (Planned for v2+)

- EPUB, MOBI, and web article formats (v2).
- Spoken TTS audio replies / real-time voice conversation loop (v2).
- Local Whisper STT fallback for offline/non-Chromium browsers (v2).
- OCR for scanned image-only PDFs (MVP will detect image-only PDFs and show a clear notice).
- Cloud sync, multi-user accounts, or mobile native apps.
- Spaced repetition / flashcard generation (Anki export) from saved Q&As (v2).

---

## 7. Success Criteria (Definition of Done for MVP)

1. User can import a 300+ page psychology PDF, navigate smoothly, and resume where they left off after restarting the app.
2. Double-clicking a word shows an offline definition/translation in under 100ms without invoking Gemini.
3. Highlighting a paragraph and asking a question via **text** or **voice** streams a context-aware answer from Gemini via `agy` CLI (with local MCP tools available) and persists the Q&A linked to that exact highlight.
4. Re-opening the book shows all past highlights; clicking any highlight opens its full Q&A thread.
5. User can search past Q&As in the book and export them to Markdown.
