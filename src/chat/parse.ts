import type { Option } from './components.js';

/**
 * Our own reading of typed answers, tried before any AI: exact labels, known aliases, yes/no and
 * lists. Cheap, predictable and testable; the AI is only a fallback for what this can't read.
 */

/** Lower case, accents and punctuation removed, single spaces. Keeps currency symbols. */
export function normalize(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^\p{L}\p{N}₦$£€\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const YES = new Set([
  'yes',
  'y',
  'yeah',
  'yea',
  'yep',
  'yup',
  'sure',
  'ok',
  'okay',
  'correct',
  'right',
  'true',
  'i do',
  'i have',
  'ehen',
  'yes please',
  'of course',
]);
const NO = new Set([
  'no',
  'n',
  'nope',
  'nah',
  'not really',
  'false',
  'i dont',
  'i do not',
  'i have not',
  'no thanks',
]);
const NONE = new Set(['none', 'none of these', 'nothing', 'no', 'nope', 'nah', 'n a', 'na']);

/** Aliases that are also everyday words ("let us"), so they only count as the whole answer. */
const COMMON_WORDS = new Set(['us', 'na', 'no', 'in', 'on', 'so', 'a', 'i', '$']);

export const isNone = (text: string): boolean => NONE.has(normalize(text));

export type Match =
  { kind: 'one'; value: string } | { kind: 'many'; values: string[] } | { kind: 'none' };

/** Whole-word search: does `haystack` contain `needle` as a run of words? */
function containsWords(haystack: string, needle: string): boolean {
  return needle.length > 0 && ` ${haystack} `.includes(` ${needle} `);
}

/**
 * Matches typed text to one option: by value or label, an alias, yes/no, then by partial or
 * contained label. Several partial matches come back as `many` so the caller can narrow them down.
 */
export function matchOption(
  text: string,
  options: Option[],
  aliases: Record<string, string> = {},
): Match {
  const n = normalize(text);
  if (!n) return { kind: 'none' };
  const values = new Set(options.map((o) => o.value));
  const labelled = options.map((o) => ({ value: o.value, label: normalize(o.label) }));

  const exact = labelled.find((o) => o.label === n || normalize(o.value) === n);
  if (exact) return { kind: 'one', value: exact.value };

  const alias = aliases[n];
  if (alias && values.has(alias)) return { kind: 'one', value: alias };

  if (values.has('yes') && YES.has(n)) return { kind: 'one', value: 'yes' };
  if (values.has('no') && NO.has(n)) return { kind: 'one', value: 'no' };

  // "uni" → United Kingdom, United States …; "kingdom" → United Kingdom.
  const partial = labelled.filter((o) => o.label.startsWith(n) || containsWords(o.label, n));
  if (partial.length === 1) return { kind: 'one', value: partial[0].value };
  if (partial.length > 1) return { kind: 'many', values: partial.map((o) => o.value) };

  // "I live in the United Kingdom" → the longest label (or long alias) inside the text.
  const inside = [
    ...labelled.filter((o) => containsWords(n, o.label)),
    ...Object.entries(aliases)
      .filter(
        ([word, value]) => !COMMON_WORDS.has(word) && values.has(value) && containsWords(n, word),
      )
      .map(([word, value]) => ({ value, label: word })),
  ].sort((a, b) => b.label.length - a.label.length);
  if (inside.length > 0) {
    const longest = inside.filter((o) => o.label.length === inside[0].label.length);
    const distinct = [...new Set(longest.map((o) => o.value))];
    return distinct.length === 1
      ? { kind: 'one', value: distinct[0] }
      : { kind: 'many', values: distinct };
  }
  return { kind: 'none' };
}

/** Splits "USD, GBP and euro" into ["USD", "GBP", "euro"]. */
export function splitList(text: string): string[] {
  return text
    .split(/,|;|\/|&|\+|\band\b|\bplus\b|\balso\b/i)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Matches each item of a typed list. Returns the values, or `undefined` if any item can't be
 * matched to exactly one option, so the caller asks again rather than guessing.
 */
export function matchList(
  text: string,
  options: Option[],
  aliases: Record<string, string> = {},
): string[] | undefined {
  const found: string[] = [];
  for (const item of splitList(text)) {
    const m = matchOption(item, options, aliases);
    if (m.kind !== 'one') return undefined;
    if (!found.includes(m.value)) found.push(m.value);
  }
  return found.length > 0 ? found : undefined;
}
