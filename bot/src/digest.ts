// Cron-driven sending: turns each user's queue into Persian digest messages.
//
// Free-plan budget: a Worker invocation may make 50 subrequests, so one run
// sends at most MAX_MESSAGES_PER_RUN messages; the rest go out on the next run
// (the cron fires every 10 minutes).
import { InlineKeyboard } from "grammy";

import { countryName } from "./data/countries";
import { levelName } from "./data/levels";
import type { DigestMode } from "./db";
import { escapeAttr, escapeHtml, fa, faDeadline, faNum, flag, joinFa } from "./i18n/fa";
import { DETAIL_KEYS, type Details, EUROPE, type Posting, daysBetween } from "./match";

export const ITEMS_PER_MESSAGE = 6; // keeps a message under Telegram's 4096 characters with the 💶 line
export const MAX_ITEMS_PER_DIGEST = 24;
export const MAX_MESSAGES_PER_RUN = 35;
const DIGEST_HOUR_TEHRAN = 9;

export type SendFn = (chatId: number, html: string, keyboard?: InlineKeyboard) => Promise<void>;

export interface DigestMessage {
  text: string;
  /** 💾 save / 👎 not relevant / ℹ️ details, one row per item that has an id. */
  keyboard?: InlineKeyboard;
}

export interface RunResult {
  users: number;
  messages: number;
  blocked: number;
}

interface Candidate {
  chat_id: number;
  digest_mode: DigestMode;
  last_digest_at: string | null;
}

interface QueuedRow {
  chat_id: number;
  id: number;
  url: string;
  title: string;
  institution: string | null;
  country: string | null;
  countries: string;
  level: string;
  funded: number | null;
  deadline: string | null;
  details: string;
}

export async function sendDigests(db: D1Database, send: SendFn, now = new Date()): Promise<RunResult> {
  const today = now.toISOString().slice(0, 10);
  const { results: candidates } = await db
    .prepare(
      `SELECT u.chat_id, u.digest_mode, u.last_digest_at FROM users u
       WHERE u.onboarded = 1 AND u.paused = 0
         AND EXISTS (SELECT 1 FROM queue q WHERE q.chat_id = u.chat_id)
       ORDER BY u.last_digest_at IS NOT NULL, u.last_digest_at`,
    )
    .all<Candidate>();
  const due = candidates.filter((c) => isDue(c.digest_mode, c.last_digest_at, now));
  if (!due.length) return { users: 0, messages: 0, blocked: 0 };

  const { results: rows } = await db
    .prepare(
      `SELECT q.chat_id, p.id, p.url, p.title, p.institution, p.country, p.countries, p.level, p.funded, p.deadline, p.details
       FROM queue q JOIN postings p ON p.id = q.posting_id
       WHERE q.chat_id IN (SELECT value FROM json_each(?1))
       ORDER BY q.chat_id, p.deadline IS NULL, p.deadline, p.id`,
    )
    .bind(JSON.stringify(due.map((d) => d.chat_id)))
    .all<QueuedRow>();
  const byUser = new Map<number, QueuedRow[]>();
  for (const r of rows) byUser.set(r.chat_id, [...(byUser.get(r.chat_id) ?? []), r]);

  const sent: [number, number][] = [];
  const removed: [number, number][] = []; // sent, expired or dropped
  const digested: number[] = [];
  const blocked: number[] = [];
  let budget = MAX_MESSAGES_PER_RUN;

  for (const user of due) {
    const all = byUser.get(user.chat_id) ?? [];
    const expired = all.filter((r) => r.deadline && daysBetween(today, r.deadline) < 0);
    removed.push(...expired.map((r): [number, number] => [user.chat_id, r.id]));
    const live = all.filter((r) => !expired.includes(r));
    if (!live.length) continue;

    const instant = user.digest_mode === "instant";
    const limit = instant ? ITEMS_PER_MESSAGE : MAX_ITEMS_PER_DIGEST;
    const items = live.slice(0, limit);
    const dropped = instant ? [] : live.slice(limit); // instant: the rest waits for the next run
    const messages = buildDigest(user.digest_mode, items, dropped.length, today);
    if (messages.length > budget) break; // next run continues from here

    try {
      for (const m of messages) {
        await send(user.chat_id, m.text, m.keyboard);
        budget--;
      }
    } catch (e) {
      const code = (e as { error_code?: number }).error_code;
      if (code === 403) {
        blocked.push(user.chat_id); // user blocked the bot or deleted their account
        continue;
      }
      if (code === 429) break; // rate limited: stop this run, keep everything queued
      console.error("digest send failed", user.chat_id, e);
      continue;
    }
    for (const r of items) sent.push([user.chat_id, r.id]);
    removed.push(...items.map((r): [number, number] => [user.chat_id, r.id]));
    removed.push(...dropped.map((r): [number, number] => [user.chat_id, r.id]));
    digested.push(user.chat_id);
  }

  await db.batch([
    db
      .prepare(
        `INSERT OR IGNORE INTO sent_log (chat_id, posting_id)
         SELECT j.value->>'$[0]', j.value->>'$[1]' FROM json_each(?1) AS j`,
      )
      .bind(JSON.stringify(sent)),
    db
      .prepare(
        `DELETE FROM queue WHERE EXISTS (
           SELECT 1 FROM json_each(?1) AS j
           WHERE j.value->>'$[0]' = queue.chat_id AND j.value->>'$[1]' = queue.posting_id)`,
      )
      .bind(JSON.stringify(removed)),
    db
      .prepare("UPDATE users SET last_digest_at = ?1 WHERE chat_id IN (SELECT value FROM json_each(?2))")
      .bind(now.toISOString(), JSON.stringify(digested)),
    db
      .prepare("UPDATE users SET paused = 1 WHERE chat_id IN (SELECT value FROM json_each(?1))")
      .bind(JSON.stringify(blocked)),
  ]);

  return { users: digested.length, messages: MAX_MESSAGES_PER_RUN - budget, blocked: blocked.length };
}

/** Deletes old postings; their queue, sent_log and saved rows go with them (FK cascade). */
export async function cleanup(db: D1Database): Promise<void> {
  await db.prepare("DELETE FROM postings WHERE first_seen_at < datetime('now', '-120 days')").run();
}

// --- timing -------------------------------------------------------------------

const tehranParts = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Tehran",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  hourCycle: "h23",
  weekday: "short",
});

export function tehranClock(at: Date): { date: string; hour: number; weekday: string } {
  const p = Object.fromEntries(tehranParts.formatToParts(at).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour), weekday: p.weekday ?? "" };
}

/** Daily: once per Tehran calendar day from 09:00. Weekly: Saturdays from 09:00. */
export function isDue(mode: DigestMode, lastIso: string | null, now: Date): boolean {
  if (mode === "instant") return true;
  const clock = tehranClock(now);
  if (clock.hour < DIGEST_HOUR_TEHRAN) return false;
  const last = lastIso ? new Date(lastIso) : null;
  if (mode === "daily") return !last || tehranClock(last).date < clock.date;
  return clock.weekday === "Sat" && (!last || now.getTime() - last.getTime() >= 6 * 86_400_000);
}

// --- formatting ---------------------------------------------------------------

export type DigestItem = Pick<QueuedRow, "url" | "title" | "institution" | "country" | "funded" | "deadline"> & {
  id?: number;
  level: string | string[];
  countries?: string | string[];
  details?: string | Details;
};

const MAX_COUNTRIES_SHOWN = 3;

/** "🇸🇪 سوئد، 🇪🇸 اسپانیا +۲" or "🇪🇺 چند کشور اروپایی". */
export function formatCountries(item: Pick<DigestItem, "country" | "countries">): string {
  const raw = item.countries ?? [];
  const list: string[] = (Array.isArray(raw) ? raw : JSON.parse(raw)).filter((c: string) => c !== EUROPE);
  const all = list.length ? list : item.country ? [item.country] : [];
  const europe = (Array.isArray(raw) ? raw : JSON.parse(raw)).includes(EUROPE);
  const shown = all.slice(0, MAX_COUNTRIES_SHOWN).map((c) => `${flag(c)} ${countryName(c)}`);
  if (all.length > MAX_COUNTRIES_SHOWN) shown.push(`+${faNum(all.length - MAX_COUNTRIES_SHOWN)}`);
  if (europe) shown.push(fa.digest.severalEuropean);
  return joinFa(shown).replace(/، \+/, " +");
}

export function buildDigest(
  mode: DigestMode,
  items: DigestItem[],
  dropped: number,
  today: string,
): DigestMessage[] {
  const pages: DigestItem[][] = [];
  for (let i = 0; i < items.length; i += ITEMS_PER_MESSAGE) pages.push(items.slice(i, i + ITEMS_PER_MESSAGE));
  return pages.map((page, i) => {
    const first = i * ITEMS_PER_MESSAGE + 1;
    const head =
      fa.digest.header[mode](items.length) + (pages.length > 1 ? fa.digest.page(i + 1, pages.length) : "");
    const body = page.map((item, j) => formatItem(item, first + j, today));
    const last = i === pages.length - 1;
    const tail = last ? [...(dropped ? [fa.digest.dropped(dropped)] : []), fa.digest.footer] : [];
    return { text: [head, ...body, ...tail].join("\n\n"), keyboard: itemButtons(page, first) };
  });
}

/** [💾 ۱][👎 ۱][ℹ️ ۱] per row (two items per row when only two buttons); numbers match the message. */
export function itemButtons(
  items: Pick<DigestItem, "id">[],
  first: number,
  actions: { label: string; prefix: string }[] = [
    { label: "💾", prefix: "sv" },
    { label: "👎", prefix: "nr" },
    { label: "ℹ️", prefix: "dt" },
  ],
): InlineKeyboard | undefined {
  const kb = new InlineKeyboard();
  let any = false;
  items.forEach((item, j) => {
    if (item.id === undefined) return;
    any = true;
    for (const a of actions) kb.text(`${a.label} ${faNum(first + j)}`, `${a.prefix}:${item.id}`);
    if (actions.length > 2 || j % 2 === 1) kb.row();
  });
  return any ? kb : undefined;
}

export function formatItem(item: DigestItem, n: number, today: string): string {
  const levels: string[] = Array.isArray(item.level) ? item.level : JSON.parse(item.level);
  const where = [
    item.institution ? `🏛 ${escapeHtml(cut(item.institution, 90))}` : "",
    formatCountries(item),
  ].filter(Boolean);
  const details = parseDetails(item.details);
  return [
    `<b>${faNum(n)}.</b> <a href="${escapeAttr(item.url)}">${escapeHtml(cut(item.title, 160))}</a>`,
    ...(where.length ? [where.join(" · ")] : []),
    `🎓 ${joinFa(levels.map(levelName))} · ${fundedText(item)}`,
    ...(details.funding
      ? [`💶 ${escapeHtml(cut(details.funding, 110))}`]
      : details.tuition
        ? [`${fa.digest.tuition}: ${escapeHtml(cut(details.tuition, 90))}`]
        : []),
    deadlineLine(item, details, today),
  ].join("\n");
}

export function fundedText(item: Pick<DigestItem, "funded">): string {
  return item.funded === 1 ? fa.digest.funded : item.funded === 0 ? fa.digest.unfunded : fa.digest.fundingUnknown;
}

export function deadlineLine(item: Pick<DigestItem, "deadline">, details: Details, today: string): string {
  if (item.deadline) return fa.digest.deadline(faDeadline(item.deadline), daysBetween(today, item.deadline));
  if (details.deadline_note) return fa.digest.deadlineNote(escapeHtml(cut(details.deadline_note, 110)));
  return fa.digest.noDeadline;
}

/** Detail keys with non-empty string values; {} for anything unreadable. */
export function parseDetails(raw: string | Details | undefined | null): Details {
  try {
    const v: unknown = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (typeof v !== "object" || v === null || Array.isArray(v)) return {};
    const o = v as Record<string, unknown>;
    const out: Details = {};
    for (const k of DETAIL_KEYS) if (typeof o[k] === "string" && o[k].trim()) out[k] = o[k];
    return out;
  } catch {
    return {};
  }
}

export const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

export type { Posting };
