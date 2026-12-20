// Exploration: browse every open posting in one country, apart from the user's
// profile. Stateless: the whole filter (country, level, area, funding, page)
// travels in the buttons' callback data, so nothing is stored and no migration
// is needed. Callback data stays well under Telegram's 64-byte limit.
import { InlineKeyboard } from "grammy";

import { EUROPEAN_COUNTRIES, REGIONS, countryName } from "./data/countries";
import { FIELD_AREAS } from "./data/fields";
import { LEVELS, LEVEL_CODES, levelName } from "./data/levels";
import { BACKFILL_DAYS } from "./backfill";
import { type DigestItem, ITEMS_PER_MESSAGE, formatItem, itemButtons } from "./digest";
import { fa, faNum, flag } from "./i18n/fa";
import { EUROPE } from "./match";

export interface ExploreState {
  country: string;
  /** Level code, or "" for any. */
  level: string;
  /** Field area code ("cs"), or "" for any. */
  area: string;
  fundedOnly: boolean;
  /** 0-based results page. */
  page: number;
}

export interface ExploreScreen {
  text: string;
  keyboard?: InlineKeyboard;
}

const COUNTRY_CODES = new Set(REGIONS.flatMap((r) => r.items.map((c) => c.code)));
const AREA_CODES = new Set(FIELD_AREAS.map((a) => a.code));

/** "DE.phd.cs.1.0"; "-" stands for "any". */
export function encodeState(s: ExploreState): string {
  return [s.country, s.level || "-", s.area || "-", s.fundedOnly ? 1 : 0, s.page].join(".");
}

export function decodeState(raw: string): ExploreState | null {
  const [country = "", level = "", area = "", funded = "", page = ""] = raw.split(".");
  if (!COUNTRY_CODES.has(country)) return null;
  const lv = level === "-" ? "" : level;
  const ar = area === "-" ? "" : area;
  if (lv && !LEVEL_CODES.includes(lv)) return null;
  if (ar && !AREA_CODES.has(ar)) return null;
  const n = Number(page);
  return {
    country,
    level: lv,
    area: ar,
    fundedOnly: funded === "1",
    page: Number.isInteger(n) && n >= 0 ? n : 0,
  };
}

const withFilter = (s: ExploreState, over: Partial<ExploreState>): ExploreState => ({ ...s, page: 0, ...over });

// --- queries ------------------------------------------------------------------

const ITEM_COLUMNS =
  "p.id, p.url, p.title, p.institution, p.country, p.countries, p.level, p.funded, p.deadline, p.details";

/**
 * Open = deadline today or later. Postings without a deadline count as open
 * only while recent (the same window the profile backfill uses), since old
 * ones are usually filled. Postings the user marked 👎 are left out.
 */
const WHERE = `
  ((p.deadline IS NOT NULL AND p.deadline >= ?1)
    OR (p.deadline IS NULL AND p.first_seen_at >= datetime('now', ?2)))
  AND EXISTS (SELECT 1 FROM json_each(CASE WHEN p.countries = '[]' AND p.country IS NOT NULL
                                           THEN json_array(p.country) ELSE p.countries END) c
              WHERE c.value IN (SELECT value FROM json_each(?3)))
  AND (?4 = '' OR EXISTS (SELECT 1 FROM json_each(p.level) l WHERE l.value = ?4))
  AND (?5 = '' OR EXISTS (SELECT 1 FROM json_each(p.fields) f
                          WHERE f.value IN ('all', ?5) OR f.value LIKE ?5 || '.%'))
  AND (?6 = 0 OR p.funded IS NULL OR p.funded = 1)
  AND NOT EXISTS (SELECT 1 FROM feedback fb WHERE fb.chat_id = ?7 AND fb.posting_id = p.id)`;

function binds(s: ExploreState, chatId: number, today: string) {
  // "EU" (several European countries, not known which) shows under every European country.
  const countries = EUROPEAN_COUNTRIES.has(s.country) ? [s.country, EUROPE] : [s.country];
  return [today, `-${BACKFILL_DAYS} days`, JSON.stringify(countries), s.level, s.area, s.fundedOnly ? 1 : 0, chatId];
}

export async function countOpen(db: D1Database, s: ExploreState, chatId: number, today: string): Promise<number> {
  const row = await db
    .prepare(`SELECT COUNT(*) AS n FROM postings p WHERE ${WHERE}`)
    .bind(...binds(s, chatId, today))
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/** One page of open postings, nearest deadline first, no deadline last. */
export async function openPage(
  db: D1Database,
  s: ExploreState,
  chatId: number,
  today: string,
): Promise<(DigestItem & { id: number })[]> {
  const { results } = await db
    .prepare(
      `SELECT ${ITEM_COLUMNS} FROM postings p WHERE ${WHERE}
       ORDER BY p.deadline IS NULL, p.deadline, p.id DESC
       LIMIT ${ITEMS_PER_MESSAGE} OFFSET ?8`,
    )
    .bind(...binds(s, chatId, today), s.page * ITEMS_PER_MESSAGE)
    .all<DigestItem & { id: number }>();
  return results;
}

// --- screens (pure) -----------------------------------------------------------

const X = fa.explore;
const mark = (on: boolean, label: string) => (on ? `✅ ${label}` : label);
const areaName = (code: string) => FIELD_AREAS.find((a) => a.code === code)?.fa ?? code;

export function regionsScreen(): ExploreScreen {
  const kb = new InlineKeyboard();
  REGIONS.forEach((r, i) => {
    kb.text(r.fa, `xg:${r.code}`);
    if (i % 2 === 1) kb.row();
  });
  return { text: X.pickRegion, keyboard: kb };
}

export function countriesScreen(regionCode: string): ExploreScreen {
  const region = REGIONS.find((r) => r.code === regionCode) ?? REGIONS[0]!;
  const kb = new InlineKeyboard();
  region.items.forEach((c, i) => {
    kb.text(`${flag(c.code)} ${c.fa}`, `xc:${c.code}`);
    if (i % 2 === 1) kb.row();
  });
  kb.row().text(fa.btn.back, "x");
  return { text: X.pickCountry(region.fa), keyboard: kb };
}

function filterLines(s: ExploreState): string {
  return [
    `${X.country}: ${flag(s.country)} ${countryName(s.country)}`,
    `${X.level}: ${s.level ? levelName(s.level) : X.any}`,
    `${X.area}: ${s.area ? areaName(s.area) : X.any}`,
    `${X.funding}: ${s.fundedOnly ? X.fundedOnly : X.any}`,
  ].join("\n");
}

export function filtersScreen(s: ExploreState, total: number): ExploreScreen {
  const st = encodeState(s);
  const kb = new InlineKeyboard()
    .text(X.btn.level(s.level ? levelName(s.level) : X.any), `xl:${st}`)
    .row()
    .text(X.btn.area(s.area ? areaName(s.area) : X.any), `xa:${st}`)
    .row()
    .text(mark(s.fundedOnly, X.btn.fundedOnly), `xf:${encodeState(withFilter(s, { fundedOnly: !s.fundedOnly }))}`)
    .row();
  if (total) kb.text(X.btn.show(total), `xr:${encodeState(withFilter(s, {}))}`).row();
  kb.text(X.btn.changeCountry, "x");
  const text = [X.title, "", filterLines(s), "", total ? X.found(total) : X.noneFound].join("\n");
  return { text, keyboard: kb };
}

export function levelPicker(s: ExploreState): ExploreScreen {
  const kb = new InlineKeyboard().text(mark(!s.level, X.any), `xf:${encodeState(withFilter(s, { level: "" }))}`).row();
  LEVELS.forEach((l, i) => {
    kb.text(mark(s.level === l.code, l.fa), `xf:${encodeState(withFilter(s, { level: l.code }))}`);
    if (i % 2 === 1) kb.row();
  });
  kb.row().text(fa.btn.back, `xf:${encodeState(s)}`);
  return { text: X.pickLevel, keyboard: kb };
}

export function areaPicker(s: ExploreState): ExploreScreen {
  const kb = new InlineKeyboard().text(mark(!s.area, X.any), `xf:${encodeState(withFilter(s, { area: "" }))}`).row();
  FIELD_AREAS.forEach((a, i) => {
    kb.text(mark(s.area === a.code, a.fa), `xf:${encodeState(withFilter(s, { area: a.code }))}`);
    if (i % 2 === 1) kb.row();
  });
  kb.row().text(fa.btn.back, `xf:${encodeState(s)}`);
  return { text: X.pickArea, keyboard: kb };
}

export const pageCount = (total: number) => Math.max(1, Math.ceil(total / ITEMS_PER_MESSAGE));

export function resultsScreen(s: ExploreState, items: DigestItem[], total: number, today: string): ExploreScreen {
  const pages = pageCount(total);
  const first = s.page * ITEMS_PER_MESSAGE + 1;
  const head = X.resultsTitle(`${flag(s.country)} ${countryName(s.country)}`, total, s.page + 1, pages);
  const text = [head, ...items.map((it, j) => formatItem(it, first + j, today)), X.resultsFooter].join("\n\n");

  const kb =
    itemButtons(items, first, [
      { label: "💾", prefix: "sv" },
      { label: "ℹ️", prefix: "dt" },
    ]) ?? new InlineKeyboard();
  kb.row();
  // Right-to-left: "previous" sits on the right, "next" on the left, as the bot's other arrows do.
  if (s.page + 1 < pages) kb.text(X.btn.next, `xr:${encodeState({ ...s, page: s.page + 1 })}`);
  if (pages > 1) kb.text(`${faNum(s.page + 1)}/${faNum(pages)}`, "x_");
  if (s.page > 0) kb.text(X.btn.prev, `xr:${encodeState({ ...s, page: s.page - 1 })}`);
  kb.row().text(X.btn.changeFilters, `xf:${encodeState(withFilter(s, {}))}`);
  return { text, keyboard: kb };
}

// --- callback handling --------------------------------------------------------

/**
 * Renders the screen for an exploration button ("x", "xg:…", "xc:…", "xf:…",
 * "xl:…", "xa:…", "xr:…"). Returns null for "x_" (page counter) or bad data.
 */
export async function exploreCallback(
  db: D1Database,
  chatId: number,
  data: string,
  today: string,
): Promise<ExploreScreen | null> {
  const sep = data.indexOf(":");
  const action = sep < 0 ? data : data.slice(0, sep);
  const arg = sep < 0 ? "" : data.slice(sep + 1);

  if (action === "x") return regionsScreen();
  if (action === "xg") return countriesScreen(arg);
  if (action === "xc") {
    if (!COUNTRY_CODES.has(arg)) return null;
    const s: ExploreState = { country: arg, level: "", area: "", fundedOnly: false, page: 0 };
    return filtersScreen(s, await countOpen(db, s, chatId, today));
  }

  const s = decodeState(arg);
  if (!s) return null;
  switch (action) {
    case "xf":
      return filtersScreen(s, await countOpen(db, s, chatId, today));
    case "xl":
      return levelPicker(s);
    case "xa":
      return areaPicker(s);
    case "xr": {
      const total = await countOpen(db, s, chatId, today);
      if (!total) return filtersScreen(s, 0);
      const page = Math.min(s.page, pageCount(total) - 1);
      const st = { ...s, page };
      return resultsScreen(st, await openPage(db, st, chatId, today), total, today);
    }
  }
  return null;
}
