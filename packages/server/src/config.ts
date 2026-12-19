import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..', '..');

export const config = {
  host: process.env.PAPYRUS_HOST || '127.0.0.1',
  port: Number(process.env.PAPYRUS_PORT || 4321),
  dataDir: process.env.PAPYRUS_DATA_DIR || path.join(repoRoot, 'data'),
  get booksDir() {
    return path.join(this.dataDir, 'books');
  },
  get attachmentsDir() {
    return path.join(this.dataDir, 'attachments');
  },
  get dbPath() {
    return path.join(this.dataDir, 'papyrus.db');
  },
  get dictDbPath() {
    return path.join(this.dataDir, 'dictionaries.db');
  },
  maxUploadBytes: 200 * 1024 * 1024, // 200 MB
  maxAttachmentBytes: 15 * 1024 * 1024, // 15 MB
  agyBin: process.env.PAPYRUS_AGY_BIN || 'agy',
  agyModel: process.env.PAPYRUS_AGY_MODEL || '',
  agyEffort: process.env.PAPYRUS_AGY_EFFORT || 'medium',
  ollamaUrl: process.env.PAPYRUS_OLLAMA_URL || 'http://127.0.0.1:11434',
  ollamaEmbedModel: process.env.PAPYRUS_OLLAMA_EMBED_MODEL || 'qwen3-embedding:4b',
  repoRoot,
};
