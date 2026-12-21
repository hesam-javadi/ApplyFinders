// JSON API for the Mini App (bot/public/app/). Contract: /mnt/project-files/mini-app/PLAN.md §4.
// Every request carries "Authorization: tma <initData>"; the user is whoever
// Telegram signed that data for. Nothing in the URL or body names a user.
import type { Api } from "grammy";

import { telegramApi } from "../admin";
import { EUROPE_REGIONS, REGIONS, countryName } from "../data/countries";
import { FIELD_AREAS } from "../data/fields";
import { LEVELS, LEVEL_CODES } from "../data/levels";
import { type DigestMode, type Profile, Store, type User } from "../db";
import type { Env } from "../env";
import { AREA_CODES, COUNTRY_CODES, ITEM_COLUMNS, ORDER, WHERE, binds, countOpen, countOpenByCountry } from "../explore";
import { fa, flag } from "../i18n/fa";
import { todayUtc } from "../ingest";
import { latestItems, markNotRelevant, savePosting, savedItems, unsave } from "../lists";
import { EUROPE } from "../match";
import { parseDetails } from "../digest";
import {
  MAX_KEYWORDS,
  MAX_KEYWORD_LENGTH,
  normalizeCountries,
  normalizeFields,
  normalizeLevels,
  validateKeywords,
} from "../profile";
import { profileScreen, profileSummary } from "../screens";
import { validateInitData } from "./auth";

export const EXPLORE_PAGE_SIZE = 20;
export const MAX_SAVED = 200;
export const MAX_LATEST = 30;
const MAX_PAGE = 1000;
const MAX_BODY_BYTES = 32 * 1024;
const DIGEST_MODES: readonly string[] = ["instant", "daily", "weekly"];

export interface ApiDeps {
  /** Telegram client for the chat message after a profile save. */
  api?: Api;
  /** Milliseconds; for initData age checks. */
  now?: number;
  /** "YYYY-MM-DD"; which postings are still open. */
  today?: string;
  /** Mini App URL for the button under the confirmation message. */
  miniAppUrl?: string;
}

// --- response helpers ---------------------------------------------------------

const HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };

export const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: HEADERS });
const unauthorized = () => json({ error: "unauthorized" }, 401);
const notFound = () => json({ error: "not_found" }, 404);
const badRequest = (message: string = fa.miniApp.badRequest) => json({ error: "bad_request", message }, 400);
const methodNotAllowed = (allow: string) =>
  new Response(JSON.stringify({ error: "method_not_allowed" }), {
    status: 405,
    headers: { ...HEADERS, allow },
  });

class BadRequest extends Error {}

// --- row mapping --------------------------------------------------------------

interface Row {
  id: number;
  url: string;
  title: string;
  institution: string | null;
  country: string | null;
  countries: string | string[] | null;
  level: string | string[];
  funded: number | null;
  deadline: string | null;
  details?: string | null;
  saved?: number;
}

const parseList = (v: string | string[] | null | undefined): string[] => {
  if (Array.isArray(v)) return v;
  try {
    const out: unknown = JSON.parse(v ?? "[]");
    return Array.isArray(out) ? out.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
};

const country = (code: string) => ({ code, fa: countryName(code), flag: flag(code) });

export function toItem(row: Row, saved = row.saved === 1) {
  const tagged = parseList(row.countries);
  const named = tagged.filter((c) => c !== EUROPE);
  const codes = named.length ? named : row.country && row.country !== EUROPE ? [row.country] : [];
  return {
    id: row.id,
    url: row.url,
    title: row.title,
    institution: row.institution,
    countries: codes.map(country),
    severalEuropean: tagged.includes(EUROPE) || row.country === EUROPE,
    levels: parseList(row.level).filter((l) => LEVEL_CODES.includes(l)),
    funded: row.funded === null || row.funded === undefined ? null : row.funded === 1,
    deadline: row.deadline,
    saved,
  };
}

const userState = (u: Pick<User, "onboarded" | "paused" | "digestMode">) => ({
  onboarded: u.onboarded,
  paused: u.paused,
  digestMode: u.digestMode,
});

const publicProfile = (p: Profile) => ({
  levels: p.levels,
  fields: p.fields,
  keywords: p.keywords,
  excludeKeywords: p.excludeKeywords,
  countries: p.countries,
  fundedOnly: p.fundedOnly,
});

export function taxonomy() {
  return {
    levels: LEVELS.map((l) => ({ code: l.code, fa: l.fa })),
    areas: FIELD_AREAS,
    regions: REGIONS.map((r) => ({ code: r.code, fa: r.fa, items: r.items.map((c) => ({ ...c, flag: flag(c.code) })) })),
    europeRegions: EUROPE_REGIONS,
    limits: { maxKeywords: MAX_KEYWORDS, maxKeywordLength: MAX_KEYWORD_LENGTH },
  };
}

// --- request parsing ----------------------------------------------------------

async function readBody(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) throw new BadRequest();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new BadRequest();
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) throw new BadRequest();
  return body as Record<string, unknown>;
}

function postingId(v: unknown): number {
  const n = typeof v === "string" && /^\d+$/.test(v) ? Number(v) : v;
  if (typeof n !== "number" || !Number.isSafeInteger(n) || n <= 0) throw new BadRequest();
  return n;
}

function stringList(v: unknown): string[] {
  if (!Array.isArray(v) || v.length > 500 || !v.every((x) => typeof x === "string")) throw new BadRequest();
  return v as string[];
}

/** level / area / funded query parameters, shared by both explore endpoints. */
function exploreFilters(q: URLSearchParams) {
  const level = q.get("level") ?? "";
  const area = q.get("area") ?? "";
  const funded = q.get("funded") ?? "0";
  if (level && !LEVEL_CODES.includes(level)) throw new BadRequest();
  if (area && !AREA_CODES.has(area)) throw new BadRequest();
  if (funded !== "0" && funded !== "1") throw new BadRequest();
  return { level, area, fundedOnly: funded === "1" };
}

// --- handler ------------------------------------------------------------------

/** Handles /api/*. `ctx` lets the chat confirmation go out after the response. */
export async function handleApi(
  request: Request,
  env: Env,
  ctx: Pick<ExecutionContext, "waitUntil">,
  deps: ApiDeps = {},
): Promise<Response> {
  const header = request.headers.get("authorization") ?? "";
  const raw = /^tma /i.test(header) ? header.slice(4).trim() : "";
  const auth = await validateInitData(raw, env.TELEGRAM_BOT_TOKEN, deps.now ?? Date.now());
  if (!auth) return unauthorized();

  try {
    return await route(request, env, ctx, deps, auth.userId);
  } catch (e) {
    if (e instanceof BadRequest) return badRequest(e.message || undefined);
    console.error("miniapp api error", e);
    return json({ error: "internal" }, 500);
  }
}

async function route(
  request: Request,
  env: Env,
  ctx: Pick<ExecutionContext, "waitUntil">,
  deps: ApiDeps,
  chatId: number,
): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "");
  const method = request.method;
  const db = env.DB;
  const store = new Store(db);
  const today = deps.today ?? todayUtc();
  // A first-time user (opened the app before /start) gets a row, like the chat flow does.
  const user = await store.ensureUser(chatId);

  const only = (allowed: string, run: () => Promise<Response>) =>
    method === allowed ? run() : Promise.resolve(methodNotAllowed(allowed));

  switch (path) {
    case "/api/bootstrap":
      return only("GET", async () => {
        const [profile, counts] = await Promise.all([
          store.getProfile(chatId),
          db
            .prepare(
              `SELECT (SELECT COUNT(*) FROM saved WHERE chat_id = ?1) AS saved,
                      (SELECT COUNT(*) FROM sent_log WHERE chat_id = ?1) AS latest`,
            )
            .bind(chatId)
            .first<{ saved: number; latest: number }>(),
        ]);
        return json({
          user: userState(user),
          profile: publicProfile(profile),
          taxonomy: taxonomy(),
          counts: { saved: counts?.saved ?? 0, latest: Math.min(counts?.latest ?? 0, MAX_LATEST) },
        });
      });

    case "/api/explore":
      return only("GET", async () => {
        const q = url.searchParams;
        const countryCode = q.get("country") ?? "";
        if (!COUNTRY_CODES.has(countryCode)) throw new BadRequest();
        const pageRaw = q.get("page") ?? "0";
        if (!/^\d+$/.test(pageRaw) || Number(pageRaw) > MAX_PAGE) throw new BadRequest();
        const s = { country: countryCode, ...exploreFilters(q), page: Number(pageRaw) };
        // Same WHERE, binds and order as /explore in chat; only the page size and `saved` differ.
        const [total, page] = await Promise.all([
          countOpen(db, s, chatId, today),
          db
            .prepare(
              `SELECT ${ITEM_COLUMNS}, (sv.posting_id IS NOT NULL) AS saved
               FROM postings p LEFT JOIN saved sv ON sv.chat_id = ?7 AND sv.posting_id = p.id
               WHERE ${WHERE} ORDER BY ${ORDER} LIMIT ?8 OFFSET ?9`,
            )
            .bind(...binds(s, chatId, today), EXPLORE_PAGE_SIZE, s.page * EXPLORE_PAGE_SIZE)
            .all<Row>(),
        ]);
        return json({ total, page: s.page, pageSize: EXPLORE_PAGE_SIZE, items: page.results.map((r) => toItem(r)) });
      });

    case "/api/explore/counts":
      return only("GET", async () => {
        const counts = await countOpenByCountry(db, exploreFilters(url.searchParams), chatId, today);
        return json({ counts });
      });

    case "/api/saved":
      if (method === "GET") {
        const { items, total } = await savedItems(db, chatId, MAX_SAVED);
        return json({ total, items: items.map((r) => toItem(r as Row, true)) });
      }
      if (method === "POST") {
        const id = postingId((await readBody(request)).id);
        const result = await savePosting(db, chatId, id);
        return result === "gone" ? notFound() : json({ result });
      }
      return methodNotAllowed("GET, POST");

    case "/api/latest":
      return only("GET", async () => {
        const items = await latestItems(db, chatId, MAX_LATEST);
        return json({ items: items.map((r) => toItem(r as Row)) });
      });

    case "/api/hidden":
      return only("POST", async () => {
        const id = postingId((await readBody(request)).id);
        return (await markNotRelevant(db, chatId, id)) ? json({ ok: true }) : notFound();
      });

    case "/api/profile":
      return only("PUT", () => saveProfile(request, env, store, user, ctx, deps, today));

    case "/api/paused":
      return only("PUT", async () => {
        const body = await readBody(request);
        if (typeof body.paused !== "boolean") throw new BadRequest();
        if (!user.onboarded) throw new BadRequest(fa.miniApp.needOnboarding);
        await store.setPaused(chatId, body.paused);
        return json({ user: userState({ ...user, paused: body.paused }) });
      });
  }

  const saved = path.match(/^\/api\/saved\/([^/]+)$/);
  if (saved) {
    return only("DELETE", async () => {
      await unsave(db, chatId, postingId(saved[1]));
      return json({ ok: true });
    });
  }

  const posting = path.match(/^\/api\/postings\/([^/]+)$/);
  if (posting) {
    return only("GET", async () => {
      const row = await db
        .prepare(
          `SELECT ${ITEM_COLUMNS}, (sv.posting_id IS NOT NULL) AS saved
           FROM postings p LEFT JOIN saved sv ON sv.chat_id = ?1 AND sv.posting_id = p.id
           WHERE p.id = ?2`,
        )
        .bind(chatId, postingId(posting[1]))
        .first<Row>();
      if (!row) return notFound();
      return json({ item: { ...toItem(row), details: parseDetails(row.details) } });
    });
  }

  return notFound();
}

async function saveProfile(
  request: Request,
  env: Env,
  store: Store,
  user: User,
  ctx: Pick<ExecutionContext, "waitUntil">,
  deps: ApiDeps,
  today: string,
): Promise<Response> {
  const body = await readBody(request);
  const raw = body.profile as Record<string, unknown> | undefined;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new BadRequest();
  const digestMode = body.digestMode;
  if (typeof digestMode !== "string" || !DIGEST_MODES.includes(digestMode)) throw new BadRequest();
  if (typeof raw.fundedOnly !== "boolean") throw new BadRequest();

  const levels = normalizeLevels(stringList(raw.levels));
  const fields = normalizeFields(stringList(raw.fields));
  const countries = normalizeCountries(stringList(raw.countries));
  const keywords = validateKeywords(stringList(raw.keywords));
  if ("error" in keywords) throw new BadRequest(keywords.error);
  const exclude = validateKeywords(stringList(raw.excludeKeywords));
  if ("error" in exclude) throw new BadRequest(exclude.error);
  if (!levels.length) throw new BadRequest(fa.needOneLevel);
  if (!fields.length && !keywords.words.length) throw new BadRequest(fa.needFieldOrKeyword);

  const chatId = user.chatId;
  const current = await store.getProfile(chatId);
  const p: Profile = {
    levels,
    fields,
    keywords: keywords.words,
    excludeKeywords: exclude.words,
    countries,
    fundedOnly: raw.fundedOnly,
    // Not editable in the app; keep what is stored.
    minDaysToDeadline: current.minDaysToDeadline,
  };
  const firstTime = !user.onboarded;
  await store.saveProfile(chatId, p);
  await store.setDigestMode(chatId, digestMode as DigestMode);
  if (firstTime) await store.finishOnboarding(chatId);
  else await store.setStep(chatId, "done");
  const queued = await store.rebuildQueue(chatId, p, today);
  const after: User = { ...user, step: "done", editing: false, onboarded: true, digestMode: digestMode as DigestMode };

  // Same confirmation the chat flow sends, so the chat history stays consistent.
  const message = firstTime
    ? { text: `${fa.done(profileSummary(after, p))}\n\n${fa.backfill(queued)}`, keyboard: undefined }
    : profileScreen(after, p, `${fa.saved}\n${fa.backfill(queued)}`, deps.miniAppUrl);
  ctx.waitUntil(
    (async () => {
      try {
        await (deps.api ?? telegramApi(env)).sendMessage(chatId, message.text, {
          parse_mode: "HTML",
          reply_markup: message.keyboard,
        });
      } catch (e) {
        console.error("miniapp: confirmation message failed", chatId, e);
      }
    })(),
  );

  return json({ user: userState(after), profile: publicProfile(p), queued });
}
