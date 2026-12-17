// POST /ingest — the collector sends new postings (and per-source health).
// Authorization: Bearer <INGEST_SECRET>
//
// Body: { "postings": Posting[] (max 100), "health"?: SourceHealth[] }
// Reply: { received, valid, inserted, updated, queued }
//
// Each step is one SQL statement over a JSON array (json_each), so a request uses
// a handful of D1 queries whatever the batch size.
import type { Profile } from "./db";
import type { Env } from "./env";
import { DETAIL_KEYS, type Details, type Posting, matches } from "./match";
import { newlyFailing, notifyAdmins } from "./admin";
import { bearerMatches } from "./auth";
import { fa } from "./i18n/fa";

export const MAX_POSTINGS_PER_REQUEST = 100;
const MAX_BODY_BYTES = 1_000_000;
const MAX_DESCRIPTION = 1000;
const MAX_DETAIL = 900;

export interface SourceHealth {
  source_id: string;
  items: number;
  error: string | null;
}

export async function handleIngest(request: Request, env: Env, today = todayUtc()): Promise<Response> {
  if (!env.INGEST_SECRET) return json({ error: "INGEST_SECRET is not set" }, 500);
  if (!(await bearerMatches(request, env.INGEST_SECRET))) return json({ error: "unauthorized" }, 401);

  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) return json({ error: "body too large" }, 413);
  let body: { postings?: unknown; health?: unknown };
  try {
    body = JSON.parse(raw);
  } catch {
    return json({ error: "invalid JSON" }, 400);
  }
  const incoming = Array.isArray(body.postings) ? body.postings : [];
  if (incoming.length > MAX_POSTINGS_PER_REQUEST) {
    return json({ error: `at most ${MAX_POSTINGS_PER_REQUEST} postings per request` }, 413);
  }

  const postings = incoming.map(toPosting).filter((p): p is Posting => p !== null);
  const health = Array.isArray(body.health) ? body.health.map(toHealth).filter((h) => h !== null) : [];

  let inserted = 0;
  let updated = 0;
  let queued = 0;
  if (postings.length) {
    ({ inserted, updated } = await upsertPostings(env.DB, postings));
    // Not just the new inserts: also any earlier insert whose matching never
    // finished (e.g. the previous attempt crashed and the collector retried).
    const unmatched = await unmatchedPostings(env.DB, postings);
    queued = await enqueueMatches(env.DB, unmatched, today);
  }
  if (health.length) {
    await recordHealth(env.DB, health);
    // Tell admins once, when a source reaches the failure threshold.
    for (const s of await newlyFailing(env.DB, health.map((h) => h.source_id))) {
      await notifyAdmins(env, fa.admin.alert(s.source_id, s.consecutive_failures, s.last_error ?? ""));
    }
  }

  return json({ received: incoming.length, valid: postings.length, inserted, updated, queued });
}

/** Inserts postings; returns how many were new (see upsertPostings). */
export async function insertPostings(db: D1Database, postings: Posting[]): Promise<number> {
  return (await upsertPostings(db, postings)).inserted;
}

/**
 * Inserts new postings and refreshes ones already stored under the same
 * (source_id, external_id). A clash on fingerprint alone (another source's copy)
 * is skipped. Refreshed rows keep matched_at, so they are not matched again.
 */
export async function upsertPostings(
  db: D1Database,
  postings: Posting[],
): Promise<{ inserted: number; updated: number }> {
  const before = await db.prepare("SELECT COALESCE(MAX(id), 0) AS m FROM postings").first<{ m: number }>();
  const { results } = await db
    .prepare(
      `INSERT INTO postings (source_id, external_id, url, title, institution, country, countries, city,
         level, fields, keywords, funded, deadline, posted_at, description, fingerprint, details)
       SELECT j.value->>'$.source_id', j.value->>'$.external_id', j.value->>'$.url',
              j.value->>'$.title', j.value->>'$.institution', j.value->>'$.country',
              j.value->'$.countries',
              j.value->>'$.city', j.value->'$.level', j.value->'$.fields', j.value->'$.keywords',
              j.value->>'$.funded', j.value->>'$.deadline', j.value->>'$.posted_at',
              j.value->>'$.description', j.value->>'$.fingerprint',
              COALESCE(j.value->'$.details', '{}')
       FROM json_each(?1) AS j WHERE true
       ON CONFLICT (source_id, external_id) DO UPDATE SET
         url = excluded.url,
         title = excluded.title,
         description = excluded.description,
         details = excluded.details,
         deadline = COALESCE(excluded.deadline, postings.deadline),
         funded = COALESCE(excluded.funded, postings.funded)
       ON CONFLICT DO NOTHING
       RETURNING id`,
    )
    .bind(JSON.stringify(postings))
    .all<{ id: number }>();
  const floor = before?.m ?? 0;
  const inserted = results.filter((r) => r.id > floor).length;
  return { inserted, updated: results.length - inserted };
}

/** Postings from this batch that are stored but not yet matched, with their ids. */
async function unmatchedPostings(db: D1Database, postings: Posting[]): Promise<Posting[]> {
  const { results } = await db
    .prepare(
      `SELECT id, fingerprint FROM postings
       WHERE matched_at IS NULL AND fingerprint IN (SELECT value FROM json_each(?1))`,
    )
    .bind(JSON.stringify(postings.map((p) => p.fingerprint)))
    .all<{ id: number; fingerprint: string }>();
  const byFingerprint = new Map(postings.map((p) => [p.fingerprint, p]));
  return results.flatMap((r) => {
    const p = byFingerprint.get(r.fingerprint);
    return p ? [{ ...p, id: r.id }] : [];
  });
}

interface ProfileRow {
  chat_id: number;
  levels: string;
  fields: string;
  keywords: string;
  exclude_keywords: string;
  countries: string;
  funded_only: number;
  min_days_to_deadline: number;
}

/** Queues matches and marks the postings as matched, in one transaction. */
export async function enqueueMatches(db: D1Database, postings: Posting[], today: string): Promise<number> {
  if (!postings.length) return 0;
  const { results } = await db
    .prepare(
      `SELECT p.* FROM profiles p JOIN users u USING (chat_id)
       WHERE u.onboarded = 1 AND u.paused = 0`,
    )
    .all<ProfileRow>();

  const pairs: [number, number][] = [];
  for (const row of results) {
    const profile = rowToProfile(row);
    if (!profile) {
      console.error("skipping unreadable profile", row.chat_id);
      continue;
    }
    for (const post of postings) {
      if (post.id !== undefined && matches(profile, post, { today })) pairs.push([row.chat_id, post.id]);
    }
  }
  await db.batch([
    db
      .prepare(
        `INSERT OR IGNORE INTO queue (chat_id, posting_id)
         SELECT j.value->>'$[0]', j.value->>'$[1]' FROM json_each(?1) AS j`,
      )
      .bind(JSON.stringify(pairs)),
    db
      .prepare(
        "UPDATE postings SET matched_at = datetime('now') WHERE id IN (SELECT value FROM json_each(?1))",
      )
      .bind(JSON.stringify(postings.map((p) => p.id))),
  ]);
  return pairs.length;
}

async function recordHealth(db: D1Database, health: SourceHealth[]) {
  await db
    .prepare(
      `INSERT INTO sources_health (source_id, last_ok_at, last_error, items_last_run, consecutive_failures)
       SELECT j.value->>'$.source_id',
              CASE WHEN j.value->>'$.error' IS NULL THEN datetime('now') END,
              j.value->>'$.error', j.value->>'$.items',
              CASE WHEN j.value->>'$.error' IS NULL THEN 0 ELSE 1 END
       FROM json_each(?1) AS j WHERE true
       ON CONFLICT (source_id) DO UPDATE SET
         last_ok_at = COALESCE(excluded.last_ok_at, sources_health.last_ok_at),
         last_error = excluded.last_error,
         items_last_run = excluded.items_last_run,
         consecutive_failures = CASE WHEN excluded.last_error IS NULL THEN 0
                                     ELSE sources_health.consecutive_failures + 1 END`,
    )
    .bind(JSON.stringify(health))
    .run();
}

/** Null if the row can't be read, so one bad row can't block matching for everyone. */
export function rowToProfile(row: Omit<ProfileRow, "chat_id">): Profile | null {
  try {
    const list = (s: string) => {
      const v: unknown = JSON.parse(s);
      if (!Array.isArray(v)) throw new Error("not a list");
      return v.filter((x): x is string => typeof x === "string");
    };
    return {
      levels: list(row.levels) as Profile["levels"],
      fields: list(row.fields),
      keywords: list(row.keywords),
      excludeKeywords: list(row.exclude_keywords),
      countries: list(row.countries),
      fundedOnly: row.funded_only === 1,
      minDaysToDeadline: row.min_days_to_deadline,
    };
  } catch {
    return null;
  }
}

// --- validation -----------------------------------------------------------------

const str = (v: unknown, max: number): string | null =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;
const strList = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 50) : [];
const isoDate = (v: unknown): string | null =>
  typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null;

/** Keeps the known detail keys whose values are non-empty strings; never throws. */
export function toDetails(v: unknown): Details {
  const out: Details = {};
  if (typeof v !== "object" || v === null || Array.isArray(v)) return out;
  const o = v as Record<string, unknown>;
  for (const key of DETAIL_KEYS) {
    const val = o[key];
    if (typeof val !== "string" || !val.trim()) continue;
    const t = val.trim();
    out[key] = t.length > MAX_DETAIL ? `${t.slice(0, MAX_DETAIL - 1)}…` : t;
  }
  return out;
}

/** Returns a clean Posting, or null if required fields are missing or unsafe. */
export function toPosting(v: unknown): Posting | null {
  if (typeof v !== "object" || v === null) return null;
  const o = v as Record<string, unknown>;
  const url = str(o.url, 2000);
  const source_id = str(o.source_id, 100);
  const external_id = str(o.external_id, 200);
  const title = str(o.title, 500);
  const fingerprint = str(o.fingerprint, 100);
  if (!url || !/^https?:\/\//i.test(url) || !source_id || !external_id || !title || !fingerprint) {
    return null;
  }
  const level = strList(o.level);
  if (!level.length) return null; // non-academic; nobody could match it
  const raw = str(o.country, 2);
  const country = raw && /^[A-Z]{2}$/.test(raw) ? raw : null;
  // ISO codes, or "EU" (several European countries); older collectors send none.
  const countries = strList(o.countries).filter((c) => /^[A-Z]{2}$/.test(c)).slice(0, 30);
  if (country && !countries.includes(country)) countries.unshift(country);
  return {
    source_id,
    external_id,
    url,
    title,
    institution: str(o.institution, 300),
    country,
    countries,
    city: str(o.city, 200),
    level,
    fields: strList(o.fields),
    keywords: strList(o.keywords),
    funded: typeof o.funded === "boolean" ? o.funded : null,
    deadline: isoDate(o.deadline),
    posted_at: typeof o.posted_at === "string" ? o.posted_at.slice(0, 40) : null,
    description: typeof o.description === "string" ? o.description.slice(0, MAX_DESCRIPTION) : "",
    fingerprint,
    details: toDetails(o.details),
  };
}

function toHealth(v: unknown): SourceHealth | null {
  if (typeof v !== "object" || v === null) return null;
  const o = v as Record<string, unknown>;
  const source_id = str(o.source_id, 100);
  if (!source_id) return null;
  return {
    source_id,
    items: typeof o.items === "number" ? o.items : 0,
    error: str(o.error, 500),
  };
}

export function todayUtc(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}
