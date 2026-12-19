import { config } from '../config.js';
import { openDictionaryDb } from '../db/schema.js';
import { DictionaryService } from '../services/dictionary.js';

const db = openDictionaryDb(config.dictDbPath);
const service = new DictionaryService(db);
const result = service.seedStarterPacks();
console.log(
  `Seeded offline starter dictionaries at ${config.dictDbPath}: EN-EN (${result.enEnCount} entries), EN-RU (${result.enRuCount} entries).`
);
db.close();
