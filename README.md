# Papyrus

A local-first PDF reading environment with an integrated **Gemini** study companion (via `agy` CLI + local MCP) and an instant offline **EN → RU / EN → EN** dictionary.

- **Specs:** [PRD.md](./docs/PRD.md) · [SDD.md](./docs/SDD.md)

## Quick Start

```bash
pnpm install
pnpm build
pnpm dev
```

Open **http://127.0.0.1:5173** in Chrome, Safari, Edge, or Arc.

- Backend API runs locally at `http://127.0.0.1:4321`
- Data stays locally under `./data/` (`papyrus.db`, `dictionaries.db`, and `books/`)

## Local MCP Server Setup (for `agy` / Antigravity)

Build the MCP server once (`pnpm build`), then register `papyrus-books` in your Antigravity MCP config:

```json
{
  "mcpServers": {
    "papyrus-books": {
      "command": "node",
      "args": [
        "/Users/unstoo/Documents/papyrus/packages/mcp-server/dist/index.js",
        "--db",
        "/Users/unstoo/Documents/papyrus/data/papyrus.db"
      ]
    }
  }
}
```

Exposed read-only tools:
- `get_book_toc` — book metadata and table of contents
- `get_page_text` — page text with optional ±2 adjacent page window
- `search_book` — SQLite FTS5 search across the entire PDF
- `list_past_qa` — reader's previous highlights and Q&A threads in the book

## Offline Dictionary Packs (EN → EN & EN → RU)

Papyrus automatically seeds a starter **English → Russian** and **English → English** psychology/academic dictionary on first run.

To import a larger offline dictionary (e.g., FreeDict `eng-rus` converted to TSV `headword\tpos\ttranslation` or JSON):

```bash
pnpm dict:import -- \
  --file /path/to/eng-rus.tsv \
  --pack-id en-ru-freedict \
  --name "FreeDict English → Russian" \
  --source en \
  --target ru
```

## Scripts

- `pnpm dev` — run backend (`4321`) + web client (`5173`) together
- `pnpm build` — build all packages (`shared`, `mcp-server`, `server`, `web`)
- `pnpm typecheck` — TypeScript check across all packages
- `pnpm test` — run server & dictionary integration tests
