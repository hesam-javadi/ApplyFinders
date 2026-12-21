// Profile rules shared by the editor and mock.js. They mirror the chat flow
// (toggleField / toggleArea / toggleRegions / parseKeywords in src/bot.ts) so
// the app behaves like the bot; the server stays the authority.

const toggle = (list, code) => (list.includes(code) ? list.filter((c) => c !== code) : [...list, code]);

export function toggleField(areas, fields, code) {
  const area = areas.find((a) => a.items.some((i) => i.code === code));
  if (!area) return fields;
  const subCodes = area.items.map((i) => i.code);
  let next;
  if (fields.includes(area.code)) {
    // Unticking one item of a whole area: keep the others.
    next = [...fields.filter((f) => f !== area.code), ...subCodes.filter((c) => c !== code)];
  } else {
    next = toggle(fields, code);
  }
  if (subCodes.every((c) => next.includes(c))) next = [...next.filter((f) => !subCodes.includes(f)), area.code];
  return next;
}

export function toggleArea(areas, fields, areaCode) {
  const area = areas.find((a) => a.code === areaCode);
  if (!area) return fields;
  const related = new Set([area.code, ...area.items.map((i) => i.code)]);
  const rest = fields.filter((f) => !related.has(f));
  return fields.includes(area.code) ? rest : [...rest, area.code];
}

/** Select all countries of the given regions, or clear them if all are selected. */
export function toggleRegions(regions, countries, regionCodes) {
  const codes = regions.filter((r) => regionCodes.includes(r.code)).flatMap((r) => r.items.map((c) => c.code));
  if (codes.every((c) => countries.includes(c))) return countries.filter((c) => !codes.includes(c));
  return [...countries, ...codes.filter((c) => !countries.includes(c))];
}

/** Unknown codes dropped, deduped, a whole area replaces its sub-fields. */
export function normalizeFields(areas, fields) {
  const out = [];
  for (const area of areas) {
    const subs = area.items.filter((i) => fields.includes(i.code)).map((i) => i.code);
    if (fields.includes(area.code) || subs.length === area.items.length) out.push(area.code);
    else out.push(...subs);
  }
  return out;
}

const PERSIAN_LETTERS = /[\u0600-\u06FF]/;

/**
 * Splits typed text into keywords, the way the bot reads them.
 * Returns { words } or { error } (Persian message).
 */
export function parseKeywordInput(text, existing, limits) {
  if (PERSIAN_LETTERS.test(text.replace(/[،؛]/g, ""))) {
    return {
      error: "لطفاً کلیدواژه‌ها را به انگلیسی بنویسید؛ آگهی‌ها انگلیسی‌اند و کلمات فارسی در آن‌ها پیدا نمی‌شوند.",
    };
  }
  const words = text
    .split(/[,،;؛\n]+/)
    .map((w) => w.trim().toLowerCase().replace(/\s+/g, " "))
    .filter(Boolean);
  if (words.some((w) => w.length > limits.maxKeywordLength)) {
    return { error: `هر کلیدواژه حداکثر ${faDigits(limits.maxKeywordLength)} حرف می‌تواند باشد.` };
  }
  const merged = [...new Set([...existing, ...words])];
  if (merged.length > limits.maxKeywords) {
    return { error: `حداکثر ${faDigits(limits.maxKeywords)} کلیدواژه می‌توانید ثبت کنید.` };
  }
  return { words: merged };
}

const FA_DIGITS = "۰۱۲۳۴۵۶۷۸۹";
export const faDigits = (n) => String(n).replace(/[0-9]/g, (d) => FA_DIGITS[Number(d)]);
