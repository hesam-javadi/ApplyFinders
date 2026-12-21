// Pure profile rules shared by the chat flow (bot.ts) and the Mini App API, so
// both normalize and validate a profile the same way.
import { REGIONS } from "./data/countries";
import { FIELD_AREAS } from "./data/fields";
import { LEVEL_CODES, type Level } from "./data/levels";
import { fa } from "./i18n/fa";

export const MAX_KEYWORDS = 20;
export const MAX_KEYWORD_LENGTH = 50;

const COUNTRY_CODES = new Set(REGIONS.flatMap((r) => r.items.map((c) => c.code)));
const FIELD_CODES = new Set(FIELD_AREAS.flatMap((a) => [a.code, ...a.items.map((i) => i.code)]));

export function toggle<T>(list: T[], item: T): T[] {
  return list.includes(item) ? list.filter((x) => x !== item) : [...list, item];
}

/** Toggle one sub-field. An area code means "the whole area". */
export function toggleField(fields: string[], code: string): string[] {
  const area = FIELD_AREAS.find((a) => a.items.some((i) => i.code === code));
  if (!area) return fields;
  const subCodes = area.items.map((i) => i.code);
  let next: string[];
  if (fields.includes(area.code)) {
    // Unticking one item of a whole area: keep the others.
    next = [...fields.filter((f) => f !== area.code), ...subCodes.filter((c) => c !== code)];
  } else {
    next = toggle(fields, code);
  }
  return collapseAreas(next);
}

export function toggleArea(fields: string[], areaCode: string): string[] {
  const area = FIELD_AREAS.find((a) => a.code === areaCode);
  if (!area) return fields;
  const related = new Set([area.code, ...area.items.map((i) => i.code)]);
  const rest = fields.filter((f) => !related.has(f));
  return fields.includes(area.code) ? rest : [...rest, area.code];
}

/** Select all countries of the given regions, or clear them if all are selected. */
export function toggleRegions(countries: string[], regionCodes: string[]): string[] {
  const codes = REGIONS.filter((r) => regionCodes.includes(r.code)).flatMap((r) =>
    r.items.map((c) => c.code),
  );
  if (codes.every((c) => countries.includes(c))) return countries.filter((c) => !codes.includes(c));
  return [...countries, ...codes.filter((c) => !countries.includes(c))];
}

/** An area whose sub-fields are all selected is stored as the area code. */
function collapseAreas(fields: string[]): string[] {
  let next = fields;
  for (const area of FIELD_AREAS) {
    const subCodes = area.items.map((i) => i.code);
    if (subCodes.every((c) => next.includes(c))) {
      next = [...next.filter((f) => !subCodes.includes(f)), area.code];
    }
  }
  return next;
}

/**
 * A field list as the chat buttons would leave it: known codes only, no
 * duplicates, an area code replaces its sub-fields, and a complete set of
 * sub-fields becomes the area code.
 */
export function normalizeFields(codes: string[]): string[] {
  const known = [...new Set(codes.filter((c) => FIELD_CODES.has(c)))];
  const areas = new Set(known.filter((c) => FIELD_AREAS.some((a) => a.code === c)));
  const withoutCovered = known.filter((c) => areas.has(c) || !areas.has(c.split(".")[0]!));
  return collapseAreas(withoutCovered);
}

export function normalizeLevels(codes: string[]): Level[] {
  return [...new Set(codes.filter((c) => LEVEL_CODES.includes(c)))] as Level[];
}

export function normalizeCountries(codes: string[]): string[] {
  return [...new Set(codes.filter((c) => COUNTRY_CODES.has(c)))];
}

const PERSIAN_LETTERS = /[؀-ۿ]/;
const normalizeWord = (w: string) => w.trim().toLowerCase().replace(/\s+/g, " ");

/**
 * Validates a keyword list (Mini App chips, or words parsed from a chat
 * message): English only, lower-cased, trimmed, deduped, each at most
 * MAX_KEYWORD_LENGTH characters, at most MAX_KEYWORDS words. An empty list is
 * fine here; the chat flow insists on at least one word itself.
 */
export function validateKeywords(list: string[]): { words: string[] } | { error: string } {
  const words = [...new Set(list.map(normalizeWord).filter((w) => w.length > 0))];
  // Persian keyboards type "،" and "؛" as separators; only real letters count as Persian.
  if (words.some((w) => PERSIAN_LETTERS.test(w.replace(/[،؛]/g, "")))) return { error: fa.keywordsNotEnglish };
  if (words.some((w) => w.length > MAX_KEYWORD_LENGTH)) return { error: fa.miniApp.keywordTooLong(MAX_KEYWORD_LENGTH) };
  if (words.length > MAX_KEYWORDS) return { error: fa.keywordsTooMany(MAX_KEYWORDS) };
  return { words };
}

/** Keywords typed in chat, separated by commas, semicolons or new lines. */
export function parseKeywords(text: string): { words: string[] } | { error: string } {
  if (PERSIAN_LETTERS.test(text.replace(/[،؛]/g, ""))) return { error: fa.keywordsNotEnglish };
  // Over-long words in a chat message are dropped silently, as before.
  const parts = text
    .split(/[,،;؛\n]+/)
    .map(normalizeWord)
    .filter((w) => w.length <= MAX_KEYWORD_LENGTH);
  const parsed = validateKeywords(parts);
  if ("error" in parsed) return parsed;
  if (!parsed.words.length) return { error: fa.keywordsEmpty };
  return parsed;
}
