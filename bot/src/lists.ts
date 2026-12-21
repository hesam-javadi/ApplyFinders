// Saved postings, "not relevant" feedback, /saved and /latest.
import type { InlineKeyboard } from "grammy";

import { type DigestItem, ITEMS_PER_MESSAGE, formatItem, itemButtons } from "./digest";
import { fa, faNum } from "./i18n/fa";

export type SaveResult = "saved" | "already" | "gone";

const ITEM_COLUMNS = "p.id, p.url, p.title, p.institution, p.country, p.countries, p.level, p.funded, p.deadline, p.details";

export async function savePosting(db: D1Database, chatId: number, postingId: number): Promise<SaveResult> {
  const exists = await db.prepare("SELECT 1 FROM postings WHERE id = ?").bind(postingId).first();
  if (!exists) return "gone";
  const r = await db
    .prepare("INSERT OR IGNORE INTO saved (chat_id, posting_id) VALUES (?, ?)")
    .bind(chatId, postingId)
    .run();
  return r.meta.changes ? "saved" : "already";
}

export async function unsave(db: D1Database, chatId: number, postingId: number): Promise<void> {
  await db.prepare("DELETE FROM saved WHERE chat_id = ? AND posting_id = ?").bind(chatId, postingId).run();
}

export async function markNotRelevant(db: D1Database, chatId: number, postingId: number): Promise<boolean> {
  const exists = await db.prepare("SELECT 1 FROM postings WHERE id = ?").bind(postingId).first();
  if (!exists) return false;
  await db
    .prepare("INSERT OR IGNORE INTO feedback (chat_id, posting_id, kind) VALUES (?, ?, 'not_relevant')")
    .bind(chatId, postingId)
    .run();
  return true;
}

/** Saved postings, nearest deadline first (no deadline last), and how many in total. */
export async function savedItems(db: D1Database, chatId: number, limit = ITEMS_PER_MESSAGE) {
  const total = await db
    .prepare("SELECT COUNT(*) AS n FROM saved WHERE chat_id = ?")
    .bind(chatId)
    .first<{ n: number }>();
  const { results } = await db
    .prepare(
      `SELECT ${ITEM_COLUMNS} FROM saved s JOIN postings p ON p.id = s.posting_id
       WHERE s.chat_id = ? ORDER BY p.deadline IS NULL, p.deadline, s.saved_at DESC LIMIT ?`,
    )
    .bind(chatId, limit)
    .all<DigestItem & { id: number }>();
  return { items: results, total: total?.n ?? 0 };
}

/** The most recent postings sent to this user, with whether each is saved. */
export async function latestItems(db: D1Database, chatId: number, limit = ITEMS_PER_MESSAGE) {
  const { results } = await db
    .prepare(
      `SELECT ${ITEM_COLUMNS}, (sv.posting_id IS NOT NULL) AS saved
       FROM sent_log s JOIN postings p ON p.id = s.posting_id
       LEFT JOIN saved sv ON sv.chat_id = s.chat_id AND sv.posting_id = p.id
       WHERE s.chat_id = ? ORDER BY s.sent_at DESC, p.id DESC LIMIT ?`,
    )
    .bind(chatId, limit)
    .all<DigestItem & { id: number; saved: number }>();
  return results;
}

export function savedScreen(
  items: DigestItem[],
  total: number,
  today: string,
): { text: string; keyboard?: InlineKeyboard } {
  if (!items.length) return { text: fa.lists.savedEmpty };
  const more = total > items.length ? `\n${fa.lists.savedMore(total - items.length)}` : "";
  return {
    text: [fa.lists.savedTitle(total), ...items.map((it, i) => formatItem(it, i + 1, today)), fa.lists.savedFooter + more].join(
      "\n\n",
    ),
    keyboard: itemButtons(items, 1, [
      { label: "🗑", prefix: "us" },
      { label: "ℹ️", prefix: "dt" },
    ]),
  };
}

export function latestScreen(items: DigestItem[], today: string): { text: string; keyboard?: InlineKeyboard } {
  if (!items.length) return { text: fa.lists.latestEmpty };
  return {
    text: [fa.lists.latestTitle(faNum(items.length)), ...items.map((it, i) => formatItem(it, i + 1, today))].join(
      "\n\n",
    ),
    keyboard: itemButtons(items, 1),
  };
}
