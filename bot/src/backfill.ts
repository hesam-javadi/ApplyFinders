// When a profile is created or changed, rebuild that user's queue from postings
// already stored. Without this, new criteria would only apply to postings that
// arrive later, and a new user would wait hours for a first message.
import { EUROPEAN_COUNTRIES } from "./data/countries";
import type { Profile } from "./db";
import { EUROPE, type Posting, matches } from "./match";

export const BACKFILL_DAYS = 60;
export const MAX_BACKFILL = 24;
const MAX_CANDIDATES = 1000;

interface Row {
  id: number;
  source_id: string;
  external_id: string;
  url: string;
  title: string;
  institution: string | null;
  country: string | null;
  countries: string;
  city: string | null;
  level: string;
  fields: string;
  keywords: string;
  funded: number | null;
  deadline: string | null;
  posted_at: string | null;
  description: string;
  fingerprint: string;
}

/**
 * Replaces the user's queue with stored postings that match the profile now:
 * recent, still open, not sent before. Returns how many were queued.
 * SQL does the cheap filters (level, country, funding, deadline, sent) so the
 * JavaScript matcher only sees plausible rows; Workers' free plan allows 10 ms CPU.
 */
export async function rebuildQueue(db: D1Database, chatId: number, p: Profile, today: string): Promise<number> {
  const minDeadline = addDays(today, p.minDaysToDeadline);
  const { results } = await db
    .prepare(
      `SELECT p.* FROM postings p
       WHERE p.first_seen_at >= datetime('now', ?1)
         AND (p.deadline IS NULL OR p.deadline >= ?2)
         AND EXISTS (SELECT 1 FROM json_each(p.level) l WHERE l.value IN (SELECT value FROM json_each(?3)))
         AND (?7 = 1 OR EXISTS (
               SELECT 1 FROM json_each(CASE WHEN p.countries = '[]' AND p.country IS NOT NULL
                                            THEN json_array(p.country) ELSE p.countries END) c
               WHERE c.value IN (SELECT value FROM json_each(?4))))
         AND (?5 = 0 OR p.funded IS NULL OR p.funded = 1)
         AND NOT EXISTS (SELECT 1 FROM sent_log s WHERE s.chat_id = ?6 AND s.posting_id = p.id)
       ORDER BY p.id DESC
       LIMIT ${MAX_CANDIDATES}`,
    )
    .bind(
      `-${BACKFILL_DAYS} days`,
      minDeadline,
      JSON.stringify(p.levels),
      // A European country in the profile also lets "EU" (several European countries) through.
      JSON.stringify(p.countries.some((c) => EUROPEAN_COUNTRIES.has(c)) ? [...p.countries, EUROPE] : p.countries),
      p.fundedOnly ? 1 : 0,
      chatId,
      p.countries.length === 0 ? 1 : 0,
    )
    .all<Row>();

  const matched = results
    .map(toPosting)
    .filter((post) => matches(p, post, { today }))
    .slice(0, MAX_BACKFILL);

  await db.batch([
    db.prepare("DELETE FROM queue WHERE chat_id = ?").bind(chatId),
    db
      .prepare(
        `INSERT OR IGNORE INTO queue (chat_id, posting_id)
         SELECT ?1, value FROM json_each(?2)`,
      )
      .bind(chatId, JSON.stringify(matched.map((m) => m.id))),
  ]);
  return matched.length;
}

function toPosting(r: Row): Posting {
  return {
    ...r,
    countries: JSON.parse(r.countries),
    level: JSON.parse(r.level),
    fields: JSON.parse(r.fields),
    keywords: JSON.parse(r.keywords),
    funded: r.funded === null ? null : r.funded === 1,
  };
}

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
