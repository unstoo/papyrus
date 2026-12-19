/**
 * Lightweight, zero-dependency English + Russian stemmer (Snowball-inspired)
 * used symmetrically at index time and query time for SQLite FTS5.
 */

const RU_VOWELS = /[аеиоуыэюя]/;
const RU_PERFECTIVE_GERUND = /((ив|ивши|ившись|ыв|ывши|ывшись)|((?<=[ая])(в|вши|вшись)))$/;
const RU_ADJECTIVE = /(ее|ие|ые|ое|ими|ыми|ей|ий|ый|ой|ем|им|ым|ом|его|ого|ему|ому|их|ых|ую|юю|ая|яя|ою|ею)$/;
const RU_PARTICIPLE = /((ивш|ывш|ующ)|((?<=[ая])(ем|нн|вш|ющ|щ)))$/;
const RU_REFLEXIVE = /(с[яь])$/;
const RU_VERB =
  /((ила|ыла|ена|ейте|уйте|ите|или|ыли|ей|уй|ил|ыл|им|ым|ен|ило|ыло|ено|ят|ует|уют|ит|ыт|ены|ить|ыть|ишь|ую|ю)|((?<=[ая])(ла|на|ете|йте|ли|й|л|ем|н|ло|но|ет|ют|ны|ть|ешь|нно)))$/;
const RU_NOUN =
  /(а|ев|ов|ие|ье|е|иями|ями|ами|еи|ии|и|ией|ей|ой|ий|й|иям|ям|ием|ем|ам|ом|о|у|ах|иях|ях|ы|ь|ию|ью|ю|ия|ья|я)$/;
const RU_DERIVATIONAL = /[^аеиоуыэюя][аеиоуыэюя]+[^аеиоуыэюя]+[аеиоуыэюя].*(?<=о)сть?$/;
const RU_SUPERLATIVE = /(ейше|ейш)$/;

export function stemRussianWord(raw: string): string {
  let word = raw.toLowerCase().replace(/ё/g, 'е');
  if (word.length < 4) return word;

  const vowelMatch = RU_VOWELS.exec(word);
  if (!vowelMatch) return word;

  const rvIndex = vowelMatch.index + 1;
  const start = word.slice(0, rvIndex);
  let rv = word.slice(rvIndex);
  if (!rv) return word;

  // Step 1
  if (RU_PERFECTIVE_GERUND.test(rv)) {
    rv = rv.replace(RU_PERFECTIVE_GERUND, '');
  } else {
    rv = rv.replace(RU_REFLEXIVE, '');
    if (RU_ADJECTIVE.test(rv)) {
      rv = rv.replace(RU_ADJECTIVE, '');
      rv = rv.replace(RU_PARTICIPLE, '');
    } else if (RU_VERB.test(rv)) {
      rv = rv.replace(RU_VERB, '');
    } else {
      rv = rv.replace(RU_NOUN, '');
    }
  }

  // Step 2: trailing и
  rv = rv.replace(/и$/, '');

  // Step 3: derivational
  if (RU_DERIVATIONAL.test(start + rv)) {
    rv = rv.replace(/ость?$/, '');
  }

  // Step 4: superlative / double н / trailing ь
  if (RU_SUPERLATIVE.test(rv)) {
    rv = rv.replace(RU_SUPERLATIVE, '');
    rv = rv.replace(/нн$/, 'н');
  } else if (/нн$/.test(rv)) {
    rv = rv.replace(/нн$/, 'н');
  } else {
    rv = rv.replace(/ь$/, '');
  }

  const result = start + rv;
  return result.length >= 2 ? result : word;
}

export function stemEnglishWord(raw: string): string {
  let word = raw.toLowerCase();
  if (word.length < 4) return word;

  if (word.endsWith('ies') && word.length > 4) return word.slice(0, -3) + 'y';
  if (word.endsWith('ied') && word.length > 4) return word.slice(0, -3) + 'y';
  if (word.endsWith('ation') && word.length > 7) return word.slice(0, -5);
  if (word.endsWith('ition') && word.length > 7) return word.slice(0, -5);
  if (word.endsWith('ment') && word.length > 6) return word.slice(0, -4);
  if (word.endsWith('ness') && word.length > 6) return word.slice(0, -4);
  if (word.endsWith('ity') && word.length > 5) return word.slice(0, -3);
  if (word.endsWith('ing') && word.length > 5) {
    const base = word.slice(0, -3);
    if (base.length > 2 && base[base.length - 1] === base[base.length - 2]) {
      return base.slice(0, -1);
    }
    return base;
  }
  if (word.endsWith('ed') && word.length > 4) {
    const base = word.slice(0, -2);
    if (base.length > 2 && base[base.length - 1] === base[base.length - 2]) {
      return base.slice(0, -1);
    }
    return base;
  }
  if (word.endsWith('es') && word.length > 4) return word.slice(0, -2);
  if (word.endsWith('s') && !word.endsWith('ss') && !word.endsWith('us') && word.length > 3) {
    return word.slice(0, -1);
  }
  return word;
}

const CYRILLIC_RE = /[\u0400-\u04FF]/;

export function stemToken(token: string): string {
  const clean = token.toLowerCase().replace(/[^a-z0-9\u0400-\u04FF]/g, '');
  if (!clean) return '';
  if (CYRILLIC_RE.test(clean)) {
    return stemRussianWord(clean);
  }
  return stemEnglishWord(clean);
}

export function stemText(text: string): string {
  if (!text) return '';
  const tokens = text.split(/[^a-zA-Z0-9\u0400-\u04FF]+/);
  const out: string[] = [];
  for (const t of tokens) {
    if (!t) continue;
    const stemmed = stemToken(t);
    if (stemmed) out.push(stemmed);
  }
  return out.join(' ');
}

export function buildStemmedFtsQuery(raw: string, operator: 'AND' | 'OR' = 'AND'): string {
  const rawTokens = raw.trim().split(/[^a-zA-Z0-9\u0400-\u04FF]+/).filter(Boolean);
  const terms: string[] = [];
  const seen = new Set<string>();

  for (const t of rawTokens) {
    const stemmed = stemToken(t);
    if (!stemmed || seen.has(stemmed)) continue;
    seen.add(stemmed);
    terms.push(`"${stemmed}"*`);
  }

  if (terms.length === 0) return '';
  return terms.join(` ${operator} `);
}
