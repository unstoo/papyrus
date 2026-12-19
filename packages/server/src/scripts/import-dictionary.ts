/**
 * Import an external offline dictionary pack into data/dictionaries.db.
 *
 * Supported formats:
 *   1. TSV file (.tsv / .txt): `headword<TAB>pos<TAB>definition_or_translation`
 *   2. JSON file (.json): array of `{ headword, pos?, phonetic?, definitions: [{ meaning, translation?, examples? }], synonyms? }`
 *
 * Usage:
 *   pnpm dict:import -- --file /path/to/eng-rus.tsv --pack-id en-ru-freedict --name "FreeDict EN-RU" --source en --target ru
 */
import fs from 'node:fs';
import { config } from '../config.js';
import { openDictionaryDb } from '../db/schema.js';
import { normalizeTerm } from '../services/dictionary.js';

function getArg(flag: string, fallback?: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && process.argv[idx + 1]) return process.argv[idx + 1];
  return fallback;
}

const file = getArg('--file');
const packId = getArg('--pack-id', 'custom-en-ru');
const name = getArg('--name', 'Custom Offline Pack');
const sourceLang = getArg('--source', 'en');
const targetLang = getArg('--target', 'ru');

if (!file) {
  console.error(
    'Usage: pnpm dict:import -- --file <path.tsv|path.json> --pack-id <id> --name "<Name>" --source en --target ru'
  );
  process.exit(1);
}

const raw = fs.readFileSync(file, 'utf8');
const db = openDictionaryDb(config.dictDbPath);

const insertPack = db.prepare(
  'INSERT OR REPLACE INTO dict_packs (id, name, source_lang, target_lang, entry_count) VALUES (?, ?, ?, ?, ?)'
);
const deleteEntries = db.prepare('DELETE FROM dict_entries WHERE pack_id = ?');
const insertEntry = db.prepare(
  'INSERT INTO dict_entries (pack_id, headword, headword_norm, pos, phonetic, definitions_json, synonyms_json) VALUES (?, ?, ?, ?, ?, ?, ?)'
);

let count = 0;

const updatePackCount = db.prepare('UPDATE dict_packs SET entry_count = ? WHERE id = ?');

const tx = db.transaction(() => {
  insertPack.run(packId, name, sourceLang, targetLang, 0);
  deleteEntries.run(packId);

  if (file.endsWith('.json')) {
    const entries = JSON.parse(raw) as Array<{
      headword: string;
      pos?: string;
      phonetic?: string;
      definitions: Array<{ meaning: string; translation?: string; examples?: string[] }>;
      synonyms?: string[];
    }>;
    for (const e of entries) {
      const norm = normalizeTerm(e.headword);
      if (!norm) continue;
      insertEntry.run(
        packId,
        e.headword,
        norm,
        e.pos ?? null,
        e.phonetic ?? null,
        JSON.stringify(e.definitions),
        JSON.stringify(e.synonyms ?? [])
      );
      count++;
    }
  } else {
    const lines = raw.split(/\r?\n/);
    for (const line of lines) {
      if (!line.trim() || line.startsWith('#')) continue;
      const parts = line.split('\t');
      const headword = parts[0]?.trim();
      const pos = parts.length >= 3 ? parts[1]?.trim() || null : null;
      const meaning = (parts.length >= 3 ? parts.slice(2).join(' ') : parts[1])?.trim();
      if (!headword || !meaning) continue;
      const norm = normalizeTerm(headword);
      if (!norm) continue;
      insertEntry.run(
        packId,
        headword,
        norm,
        pos,
        null,
        JSON.stringify([{ meaning, translation: targetLang !== sourceLang ? meaning : undefined }]),
        '[]'
      );
      count++;
    }
  }

  updatePackCount.run(count, packId);
});

tx();
db.close();
console.log(`Imported ${count} entries into pack "${packId}" (${sourceLang}->${targetLang}) at ${config.dictDbPath}`);
