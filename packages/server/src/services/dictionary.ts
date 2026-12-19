import type Database from 'better-sqlite3';
import type { DictDefinition, DictEntryResult, DictLookupResponse } from '@papyrus/shared';
import { STARTER_DICTIONARY_ENTRIES } from './dictionary-seed-data.js';

const IRREGULAR_LEMMAS: Record<string, string> = {
  was: 'be',
  were: 'be',
  been: 'be',
  began: 'begin',
  begun: 'begin',
  broke: 'break',
  broken: 'break',
  brought: 'bring',
  built: 'build',
  chose: 'choose',
  chosen: 'choose',
  came: 'come',
  did: 'do',
  done: 'do',
  drew: 'draw',
  drawn: 'draw',
  drove: 'drive',
  driven: 'drive',
  felt: 'feel',
  found: 'find',
  forgave: 'forgive',
  forgiven: 'forgive',
  forgot: 'forget',
  forgotten: 'forget',
  gave: 'give',
  given: 'give',
  went: 'go',
  gone: 'go',
  grew: 'grow',
  grown: 'grow',
  held: 'hold',
  kept: 'keep',
  knew: 'know',
  known: 'know',
  led: 'lead',
  left: 'leave',
  lost: 'lose',
  made: 'make',
  meant: 'mean',
  met: 'meet',
  paid: 'pay',
  ran: 'run',
  said: 'say',
  saw: 'see',
  seen: 'see',
  sought: 'seek',
  sent: 'send',
  shook: 'shake',
  shaken: 'shake',
  showed: 'show',
  shown: 'show',
  spoke: 'speak',
  spoken: 'speak',
  spent: 'spend',
  stood: 'stand',
  struck: 'strike',
  taken: 'take',
  took: 'take',
  taught: 'teach',
  thought: 'think',
  told: 'tell',
  understood: 'understand',
  woke: 'wake',
  woken: 'wake',
  wrote: 'write',
  written: 'write',
  children: 'child',
  mice: 'mouse',
  phenomena: 'phenomenon',
  criteria: 'criterion',
  schemata: 'schema',
  stimuli: 'stimulus',
  biases: 'bias',
  hypotheses: 'hypothesis',
  analyses: 'analysis',
  neuroses: 'neurosis',
  psychoses: 'psychosis',
  diagnoses: 'diagnosis',
};

export function normalizeTerm(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^[^a-z0-9\u0400-\u04FF]+|[^a-z0-9\u0400-\u04FF]+$/gi, '')
    .replace(/\s+/g, ' ');
}

export function generateLemmaCandidates(term: string): string[] {
  const norm = normalizeTerm(term);
  if (!norm) return [];
  const candidates = new Set<string>();

  if (IRREGULAR_LEMMAS[norm]) {
    candidates.add(IRREGULAR_LEMMAS[norm]);
  }

  // Only stem single words
  if (!norm.includes(' ') && norm.length > 3) {
    if (norm.endsWith('ies') && norm.length > 4) {
      candidates.add(norm.slice(0, -3) + 'y');
    }
    if (norm.endsWith('ied') && norm.length > 4) {
      candidates.add(norm.slice(0, -3) + 'y');
    }
    if (norm.endsWith('es') && norm.length > 4) {
      candidates.add(norm.slice(0, -2));
      candidates.add(norm.slice(0, -1));
    }
    if (norm.endsWith('s') && !norm.endsWith('ss') && norm.length > 3) {
      candidates.add(norm.slice(0, -1));
    }
    if (norm.endsWith('ing') && norm.length > 5) {
      const stem = norm.slice(0, -3);
      candidates.add(stem);
      candidates.add(stem + 'e');
      if (stem.length > 2 && stem[stem.length - 1] === stem[stem.length - 2]) {
        candidates.add(stem.slice(0, -1));
      }
    }
    if (norm.endsWith('ed') && norm.length > 4) {
      const stem = norm.slice(0, -2);
      candidates.add(stem);
      candidates.add(stem + 'e');
      if (stem.length > 2 && stem[stem.length - 1] === stem[stem.length - 2]) {
        candidates.add(stem.slice(0, -1));
      }
    }
    if (norm.endsWith('ly') && norm.length > 4) {
      candidates.add(norm.slice(0, -2));
      if (norm.endsWith('ily')) candidates.add(norm.slice(0, -3) + 'y');
    }
    if (norm.endsWith('er') && norm.length > 4) {
      candidates.add(norm.slice(0, -2));
      candidates.add(norm.slice(0, -1));
    }
    if (norm.endsWith('est') && norm.length > 5) {
      candidates.add(norm.slice(0, -3));
      candidates.add(norm.slice(0, -2));
    }
  }

  candidates.delete(norm);
  return Array.from(candidates);
}

interface RawDictRow {
  pack_id: string;
  pack_name: string;
  source_lang: string;
  target_lang: string;
  headword: string;
  pos: string | null;
  phonetic: string | null;
  definitions_json: string;
  synonyms_json: string | null;
}

export class DictionaryService {
  constructor(private readonly db: Database.Database) {}

  ensureStarterPacks(): void {
    const count = (this.db.prepare('SELECT COUNT(*) AS c FROM dict_packs').get() as { c: number }).c;
    if (count > 0) return;
    this.seedStarterPacks();
  }

  seedStarterPacks(): { enEnCount: number; enRuCount: number } {
    const insertPack = this.db.prepare(
      `
      INSERT OR REPLACE INTO dict_packs (id, name, source_lang, target_lang, entry_count)
      VALUES (?, ?, ?, ?, ?)
      `
    );
    const deleteEntries = this.db.prepare('DELETE FROM dict_entries WHERE pack_id = ?');
    const insertEntry = this.db.prepare(
      `
      INSERT INTO dict_entries (pack_id, headword, headword_norm, pos, phonetic, definitions_json, synonyms_json)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      `
    );

    const enEnPackId = 'en-en-papyrus-starter';
    const enRuPackId = 'en-ru-papyrus-starter';

    const tx = this.db.transaction(() => {
      insertPack.run(
        enEnPackId,
        'Papyrus Starter English (Psychology & Academic)',
        'en',
        'en',
        STARTER_DICTIONARY_ENTRIES.length
      );
      insertPack.run(
        enRuPackId,
        'Papyrus Starter English → Russian',
        'en',
        'ru',
        STARTER_DICTIONARY_ENTRIES.length
      );

      deleteEntries.run(enEnPackId);
      deleteEntries.run(enRuPackId);

      for (const item of STARTER_DICTIONARY_ENTRIES) {
        const norm = normalizeTerm(item.headword);
        const enDefs: DictDefinition[] = item.definitions.map((d) => ({
          meaning: d.en,
          examples: d.example ? [d.example] : undefined,
        }));
        const ruDefs: DictDefinition[] = item.definitions.map((d) => ({
          meaning: d.ru,
          translation: d.ru,
        }));

        insertEntry.run(
          enEnPackId,
          item.headword,
          norm,
          item.pos,
          item.phonetic ?? null,
          JSON.stringify(enDefs),
          JSON.stringify(item.synonyms ?? [])
        );

        insertEntry.run(
          enRuPackId,
          item.headword,
          norm,
          item.pos,
          item.phonetic ?? null,
          JSON.stringify(ruDefs),
          JSON.stringify(item.synonyms ?? [])
        );
      }
    });

    tx();
    return {
      enEnCount: STARTER_DICTIONARY_ENTRIES.length,
      enRuCount: STARTER_DICTIONARY_ENTRIES.length,
    };
  }

  listPacks() {
    return this.db
      .prepare(
        `
        SELECT id, name, source_lang AS sourceLang, target_lang AS targetLang, entry_count AS entryCount
        FROM dict_packs
        ORDER BY target_lang DESC, name ASC
        `
      )
      .all() as Array<{
      id: string;
      name: string;
      sourceLang: string;
      targetLang: string;
      entryCount: number;
    }>;
  }

  lookup(rawQuery: string, targetLang?: string): DictLookupResponse {
    const norm = normalizeTerm(rawQuery);
    if (!norm) {
      return { query: rawQuery, matchedTerm: null, lemmatized: false, entries: [] };
    }

    const exact = this.queryExact(norm, targetLang);
    if (exact.length > 0) {
      return { query: rawQuery, matchedTerm: norm, lemmatized: false, entries: exact };
    }

    for (const candidate of generateLemmaCandidates(norm)) {
      const hits = this.queryExact(candidate, targetLang);
      if (hits.length > 0) {
        return { query: rawQuery, matchedTerm: candidate, lemmatized: true, entries: hits };
      }
    }

    return { query: rawQuery, matchedTerm: null, lemmatized: false, entries: [] };
  }

  private queryExact(headwordNorm: string, targetLang?: string): DictEntryResult[] {
    const sql = targetLang
      ? `
        SELECT e.pack_id, p.name AS pack_name, p.source_lang, p.target_lang,
               e.headword, e.pos, e.phonetic, e.definitions_json, e.synonyms_json
        FROM dict_entries e
        JOIN dict_packs p ON p.id = e.pack_id
        WHERE e.headword_norm = ? AND (p.target_lang = ? OR p.target_lang = 'en')
        ORDER BY CASE WHEN p.target_lang = ? THEN 0 ELSE 1 END, p.name ASC
        LIMIT 20
        `
      : `
        SELECT e.pack_id, p.name AS pack_name, p.source_lang, p.target_lang,
               e.headword, e.pos, e.phonetic, e.definitions_json, e.synonyms_json
        FROM dict_entries e
        JOIN dict_packs p ON p.id = e.pack_id
        WHERE e.headword_norm = ?
        ORDER BY CASE WHEN p.target_lang = 'ru' THEN 0 ELSE 1 END, p.name ASC
        LIMIT 20
        `;

    const rows = (
      targetLang
        ? this.db.prepare(sql).all(headwordNorm, targetLang, targetLang)
        : this.db.prepare(sql).all(headwordNorm)
    ) as RawDictRow[];

    return rows.map((row) => ({
      packId: row.pack_id,
      packName: row.pack_name,
      sourceLang: row.source_lang,
      targetLang: row.target_lang,
      headword: row.headword,
      pos: row.pos,
      phonetic: row.phonetic,
      definitions: JSON.parse(row.definitions_json),
      synonyms: row.synonyms_json ? JSON.parse(row.synonyms_json) : [],
    }));
  }
}
