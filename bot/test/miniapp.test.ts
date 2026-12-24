import { SELF, env } from "cloudflare:test";
import type { Api } from "grammy";
import { Api as GrammyApi } from "grammy";
import { beforeEach, describe, expect, it } from "vitest";

import { REGIONS } from "../src/data/countries";
import { Store } from "../src/db";
import { type ExploreState, countOpen, openPage } from "../src/explore";
import { fa } from "../src/i18n/fa";
import { insertPostings } from "../src/ingest";
import type { Posting } from "../src/match";
import { handleApi } from "../src/miniapp/api";
import { MAX_AGE_SECONDS, signCheckString, validateInitData } from "../src/miniapp/auth";
import { normalizeFields, parseKeywords, validateKeywords } from "../src/profile";
import { handleSetup } from "../src/setup";
import { makeHarness } from "./harness";

const TOKEN = env.TELEGRAM_BOT_TOKEN;
const NOW = Date.parse("2027-01-10T12:00:00Z");
const NOW_S = NOW / 1000;
const TODAY = "2027-01-10";
const CHAT = 4242;

/** Builds initData the way Telegram does, signed with `token`. */
async function signInitData(
  fields: Record<string, string | undefined> = {},
  token = TOKEN,
): Promise<string> {
  const all: Record<string, string> = {};
  const base: Record<string, string | undefined> = {
    query_id: "AAH-test",
    user: JSON.stringify({ id: CHAT, first_name: "Test", language_code: "fa" }),
    auth_date: String(NOW_S - 60),
    signature: "c2lnbmF0dXJl",
    ...fields,
  };
  for (const [k, v] of Object.entries(base)) if (v !== undefined) all[k] = v;
  const check = Object.keys(all)
    .sort()
    .map((k) => `${k}=${all[k]}`)
    .join("\n");
  const hash = await signCheckString(check, token);
  return new URLSearchParams({ ...all, hash }).toString();
}

/** Records Telegram calls instead of sending them. */
function recordingApi() {
  const calls: { method: string; payload: Record<string, any> }[] = [];
  const api = new GrammyApi(TOKEN);
  api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload: payload as Record<string, any> });
    return { ok: true, result: method === "getMe" ? JSON.parse(env.BOT_INFO!) : method === "getWebhookInfo" ? { url: "" } : true } as any;
  });
  return { api: api as Api, calls };
}

let waits: Promise<unknown>[] = [];
const ctx = { waitUntil: (p: Promise<unknown>) => void waits.push(p) };

async function call(
  method: string,
  path: string,
  body?: unknown,
  opts: { initData?: string; api?: Api } = {},
) {
  const initData = opts.initData ?? (await signInitData());
  const req = new Request(`https://bot.test${path}`, {
    method,
    headers: { authorization: `tma ${initData}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const res = await handleApi(req, env, ctx, {
    now: NOW,
    today: TODAY,
    api: opts.api ?? recordingApi().api,
    miniAppUrl: "https://bot.test/app/",
  });
  return { status: res.status, headers: res.headers, body: (await res.json()) as any };
}

function post(over: Partial<Posting> = {}): Posting {
  const n = Math.random().toString(36).slice(2);
  return {
    source_id: "test", external_id: n, url: `https://example.edu/${n}`, title: `PhD position ${n}`,
    institution: "TU Munich", country: "DE", countries: ["DE"], city: null, level: ["phd"], fields: ["cs.ml"],
    keywords: [], funded: true, deadline: "2027-02-01", posted_at: null, description: "", fingerprint: n,
    ...over,
  };
}

async function store(p: Posting): Promise<number> {
  await insertPostings(env.DB, [p]);
  const row = await env.DB.prepare("SELECT id FROM postings WHERE fingerprint = ?").bind(p.fingerprint).first<{ id: number }>();
  return row!.id;
}

const goodProfile = {
  levels: ["phd"],
  fields: ["cs"],
  keywords: ["Machine Learning"],
  excludeKeywords: [],
  countries: ["DE"],
  fundedOnly: true,
};

beforeEach(async () => {
  waits = [];
  await env.DB.batch(
    ["feedback", "saved", "queue", "sent_log", "postings", "profiles", "users"].map((t) =>
      env.DB.prepare(`DELETE FROM ${t}`),
    ),
  );
});

// --- initData -----------------------------------------------------------------

describe("validateInitData", () => {
  it("accepts data Telegram signed for this bot, keeping `signature` in the check string", async () => {
    expect(await validateInitData(await signInitData(), TOKEN, NOW)).toEqual({ userId: CHAT });
  });

  it("rejects a tampered field", async () => {
    const raw = (await signInitData()).replace(encodeURIComponent(`"id":${CHAT}`), encodeURIComponent(`"id":1`));
    expect(raw).not.toBe(await signInitData());
    expect(await validateInitData(raw, TOKEN, NOW)).toBeNull();
  });

  it("rejects data that drops the signature field after signing", async () => {
    const params = new URLSearchParams(await signInitData());
    params.delete("signature");
    expect(await validateInitData(params.toString(), TOKEN, NOW)).toBeNull();
  });

  it("rejects another bot's token", async () => {
    expect(await validateInitData(await signInitData({}, "999:other-token"), TOKEN, NOW)).toBeNull();
  });

  it("rejects data older than 24 hours, and accepts it just inside the window", async () => {
    const old = await signInitData({ auth_date: String(NOW_S - MAX_AGE_SECONDS - 1) });
    expect(await validateInitData(old, TOKEN, NOW)).toBeNull();
    const edge = await signInitData({ auth_date: String(NOW_S - MAX_AGE_SECONDS + 5) });
    expect(await validateInitData(edge, TOKEN, NOW)).toEqual({ userId: CHAT });
  });

  it("rejects an auth_date far in the future", async () => {
    expect(await validateInitData(await signInitData({ auth_date: String(NOW_S + 3600) }), TOKEN, NOW)).toBeNull();
  });

  it("rejects signed data without a user (e.g. keyboard-button launches)", async () => {
    expect(await validateInitData(await signInitData({ user: undefined }), TOKEN, NOW)).toBeNull();
    expect(await validateInitData(await signInitData({ user: "{}" }), TOKEN, NOW)).toBeNull();
  });

  it("rejects garbage", async () => {
    for (const raw of ["", "hash=abc", "user=1", "a=1&a=2&hash=" + "0".repeat(64)]) {
      expect(await validateInitData(raw, TOKEN, NOW)).toBeNull();
    }
  });
});

// --- auth on the endpoints ----------------------------------------------------

describe("API auth", () => {
  it("answers 401 without, or with bad, initData", async () => {
    for (const header of [undefined, "Bearer x", "tma ", `tma ${await signInitData({}, "1:wrong")}`]) {
      const res = await handleApi(
        new Request("https://bot.test/api/bootstrap", { headers: header ? { authorization: header } : {} }),
        env,
        ctx,
        { now: NOW },
      );
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "unauthorized" });
    }
  });

  it("routes /api/* through the Worker with JSON and no-store", async () => {
    const res = await SELF.fetch("https://bot.test/api/bootstrap");
    expect(res.status).toBe(401);
    expect(res.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("keeps GET / as the Worker's health text", async () => {
    expect(await (await SELF.fetch("https://bot.test/")).text()).toBe("ApplyFinders bot is running.");
  });

  it("answers 404 for unknown routes and 405 for wrong methods", async () => {
    expect((await call("GET", "/api/nope")).status).toBe(404);
    const r = await call("POST", "/api/bootstrap", {});
    expect(r.status).toBe(405);
    expect((await call("PUT", "/api/saved", {})).status).toBe(405);
  });
});

// --- endpoints ----------------------------------------------------------------

describe("GET /api/bootstrap", () => {
  it("creates a first-time user and returns state, profile, taxonomy and counts", async () => {
    const r = await call("GET", "/api/bootstrap");
    expect(r.status).toBe(200);
    expect(r.body.user).toEqual({ onboarded: false, paused: false, digestMode: expect.any(String) });
    expect(r.body.profile).toEqual({ levels: [], fields: [], keywords: [], excludeKeywords: [], countries: [], fundedOnly: false });
    expect(r.body.counts).toEqual({ saved: 0, latest: 0 });
    const t = r.body.taxonomy;
    expect(t.levels[0]).toEqual({ code: "masters", fa: expect.any(String) });
    expect(t.areas.length).toBeGreaterThan(3);
    expect(t.regions.flatMap((g: any) => g.items).find((c: any) => c.code === "DE")).toEqual({ code: "DE", fa: "آلمان", flag: "🇩🇪" });
    expect(t.europeRegions).toContain("dach");
    expect(t.limits).toEqual({ maxKeywords: 20, maxKeywordLength: 50 });
    expect(await new Store(env.DB).getUser(CHAT)).not.toBeNull();
  });
});

describe("explore", () => {
  it("has a bundled flag image for every country, and for the EU", () => {
    const codes = [...REGIONS.flatMap((r) => r.items.map((c) => c.code)), "EU"];
    expect(codes.filter((c) => !env.MINI_APP_FLAGS.includes(`${c}.svg`))).toEqual([]);
  });

  it("lists open postings with the Item shape and saved flags", async () => {
    const id = await store(post({ title: "Funded PhD", countries: ["DE", "AT", "EU"], level: ["phd", "ra"], deadline: "2027-01-20" }));
    await store(post({ deadline: "2027-01-01" })); // closed
    await call("POST", "/api/saved", { id });
    const r = await call("GET", "/api/explore?country=DE");
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ total: 1, page: 0, pageSize: 20 });
    expect(r.body.items).toEqual([
      {
        id,
        url: expect.stringMatching(/^https:/),
        title: "Funded PhD",
        institution: "TU Munich",
        countries: [
          { code: "DE", fa: "آلمان", flag: "🇩🇪" },
          { code: "AT", fa: "اتریش", flag: "🇦🇹" },
        ],
        severalEuropean: true,
        levels: ["phd", "ra"],
        funded: true,
        deadline: "2027-01-20",
        saved: true,
      },
    ]);
  });

  it("matches the chat /explore results for the same filters", async () => {
    for (let i = 0; i < 30; i++) {
      await store(
        post({
          countries: i % 3 ? ["DE"] : ["EU"],
          level: i % 2 ? ["phd"] : ["postdoc"],
          fields: i % 4 ? ["cs.ml"] : ["bio.genetics"],
          funded: i % 5 ? true : null,
          deadline: i % 7 ? `2027-0${(i % 8) + 2}-1${i % 9}` : null,
        }),
      );
    }
    const hidden = await store(post());
    await call("POST", "/api/hidden", { id: hidden });
    const cases: Omit<ExploreState, "page">[] = [
      { country: "DE", level: "", area: "", fundedOnly: false },
      { country: "DE", level: "phd", area: "cs", fundedOnly: true },
      { country: "FR", level: "", area: "", fundedOnly: false },
      { country: "US", level: "", area: "", fundedOnly: false },
    ];
    for (const c of cases) {
      const q = new URLSearchParams({ country: c.country, level: c.level, area: c.area, funded: c.fundedOnly ? "1" : "0" });
      const api = await call("GET", `/api/explore?${q}`);
      const s = { ...c, page: 0 };
      expect(api.body.total).toBe(await countOpen(env.DB, s, CHAT, TODAY));
      const chat = await openPage(env.DB, s, CHAT, TODAY, 20);
      expect(api.body.items.map((x: any) => x.id)).toEqual(chat.map((x) => x.id));
      expect(api.body.items.map((x: any) => x.id)).not.toContain(hidden);
    }
    const page1 = await call("GET", "/api/explore?country=DE&page=1");
    expect(page1.body.items.map((x: any) => x.id)).toEqual(
      (await openPage(env.DB, { country: "DE", level: "", area: "", fundedOnly: false, page: 1 }, CHAT, TODAY, 20)).map((x) => x.id),
    );
  });

  it("rejects bad filters with 400 and a Persian message", async () => {
    for (const q of ["", "country=XX", "country=DE&level=bogus", "country=DE&area=bogus", "country=DE&funded=2", "country=DE&page=-1"]) {
      const r = await call("GET", `/api/explore?${q}`);
      expect(r.status, q).toBe(400);
      expect(r.body).toEqual({ error: "bad_request", message: fa.miniApp.badRequest });
    }
  });

  it("counts open postings per country in one query, EU once per European country", async () => {
    await store(post({ countries: ["DE"] }));
    await store(post({ countries: ["DE", "EU"] }));
    await store(post({ countries: ["EU"] }));
    await store(post({ countries: ["US"], level: ["postdoc"] }));
    await store(post({ countries: [], country: "FR" }));
    const r = await call("GET", "/api/explore/counts");
    expect(r.status).toBe(200);
    expect(r.body.counts.DE).toBe(3);
    expect(r.body.counts.FR).toBe(3); // own posting + two tagged EU
    expect(r.body.counts.SE).toBe(2);
    expect(r.body.counts.US).toBe(1);
    expect(r.body.counts.CA).toBeUndefined();
    // Each count equals the explore total for that country.
    for (const code of ["DE", "FR", "SE", "US"]) {
      expect((await call("GET", `/api/explore?country=${code}`)).body.total).toBe(r.body.counts[code]);
    }
    expect((await call("GET", "/api/explore/counts?level=phd")).body.counts.US).toBeUndefined();
    expect((await call("GET", "/api/explore/counts?level=nope")).status).toBe(400);
  });
});

describe("saved, hidden, latest, details", () => {
  it("saves, lists, removes, and is idempotent", async () => {
    const late = await store(post({ deadline: "2027-03-01" }));
    const soon = await store(post({ deadline: "2027-01-15" }));
    const none = await store(post({ deadline: null }));
    expect((await call("POST", "/api/saved", { id: late })).body).toEqual({ result: "saved" });
    expect((await call("POST", "/api/saved", { id: late })).body).toEqual({ result: "already" });
    await call("POST", "/api/saved", { id: none });
    await call("POST", "/api/saved", { id: soon });
    const list = await call("GET", "/api/saved");
    expect(list.body.total).toBe(3);
    expect(list.body.items.map((x: any) => x.id)).toEqual([soon, late, none]);
    expect(list.body.items.every((x: any) => x.saved)).toBe(true);
    expect((await call("DELETE", `/api/saved/${late}`)).body).toEqual({ ok: true });
    expect((await call("DELETE", `/api/saved/${late}`)).body).toEqual({ ok: true });
    expect((await call("GET", "/api/bootstrap")).body.counts.saved).toBe(2);
  });

  it("404s for postings that are gone, 400 for bad ids", async () => {
    expect((await call("POST", "/api/saved", { id: 999999 })).status).toBe(404);
    expect((await call("POST", "/api/hidden", { id: 999999 })).status).toBe(404);
    expect((await call("GET", "/api/postings/999999")).body).toEqual({ error: "not_found" });
    expect((await call("POST", "/api/saved", { id: "x" })).status).toBe(400);
    expect((await call("POST", "/api/saved", { id: -1 })).status).toBe(400);
    expect((await call("DELETE", "/api/saved/abc")).status).toBe(400);
    expect((await call("GET", "/api/postings/1.5")).status).toBe(400);
  });

  it("hides a posting from explore (same as 👎)", async () => {
    const id = await store(post());
    expect((await call("POST", "/api/hidden", { id })).body).toEqual({ ok: true });
    expect((await call("GET", "/api/explore?country=DE")).body.total).toBe(0);
    const fb = await env.DB.prepare("SELECT kind FROM feedback WHERE chat_id = ? AND posting_id = ?").bind(CHAT, id).first();
    expect(fb).toEqual({ kind: "not_relevant" });
  });

  it("lists the latest sent postings, newest first, with saved flags", async () => {
    const a = await store(post());
    const b = await store(post());
    await call("GET", "/api/bootstrap"); // creates the user row sent_log refers to
    await env.DB.batch([
      env.DB.prepare("INSERT INTO sent_log (chat_id, posting_id, sent_at) VALUES (?, ?, '2027-01-01 10:00:00')").bind(CHAT, a),
      env.DB.prepare("INSERT INTO sent_log (chat_id, posting_id, sent_at) VALUES (?, ?, '2027-01-02 10:00:00')").bind(CHAT, b),
    ]);
    await call("POST", "/api/saved", { id: a });
    const r = await call("GET", "/api/latest");
    expect(r.body.items.map((x: any) => [x.id, x.saved])).toEqual([[b, false], [a, true]]);
    expect((await call("GET", "/api/bootstrap")).body.counts.latest).toBe(2);
  });

  it("returns details in the original language", async () => {
    const id = await store(post({ details: { funding: "Full salary (TV-L E13)", language: "English" }, funded: null }));
    const r = await call("GET", `/api/postings/${id}`);
    expect(r.body.item).toMatchObject({ id, funded: null, saved: false, details: { funding: "Full salary (TV-L E13)", language: "English" } });
    const empty = await store(post());
    expect((await call("GET", `/api/postings/${empty}`)).body.item.details).toEqual({});
  });
});

describe("PUT /api/profile", () => {
  it("onboards a first-time user, re-matches, and confirms in chat", async () => {
    await store(post({ title: "Machine learning PhD", fields: ["cs.ml"] }));
    const rec = recordingApi();
    const r = await call("PUT", "/api/profile", { profile: goodProfile, digestMode: "daily" }, { api: rec.api });
    expect(r.status).toBe(200);
    expect(r.body.user).toEqual({ onboarded: true, paused: false, digestMode: "daily" });
    expect(r.body.profile).toEqual({ ...goodProfile, keywords: ["machine learning"] });
    expect(r.body.queued).toBe(1);
    const queued = await env.DB.prepare("SELECT COUNT(*) AS n FROM queue WHERE chat_id = ?").bind(CHAT).first<{ n: number }>();
    expect(queued!.n).toBe(1);
    const user = await new Store(env.DB).getUser(CHAT);
    expect(user).toMatchObject({ onboarded: true, step: "done", digestMode: "daily" });

    await Promise.all(waits);
    const sent = rec.calls.filter((c) => c.method === "sendMessage");
    expect(sent).toHaveLength(1);
    expect(sent[0]!.payload.chat_id).toBe(CHAT);
    expect(sent[0]!.payload.text).toContain("پروفایلتان ساخته شد");
    expect(sent[0]!.payload.text).toContain(fa.backfill(1));
  });

  it("for an onboarded user sends the chat's 'saved' confirmation with the app button", async () => {
    await call("PUT", "/api/profile", { profile: goodProfile, digestMode: "daily" });
    const rec = recordingApi();
    waits = [];
    const r = await call("PUT", "/api/profile", { profile: { ...goodProfile, countries: [] }, digestMode: "weekly" }, { api: rec.api });
    expect(r.body.user.digestMode).toBe("weekly");
    await Promise.all(waits);
    const msg = rec.calls.find((c) => c.method === "sendMessage")!;
    expect(msg.payload.text.startsWith(`${fa.saved}\n${fa.backfill(0)}`)).toBe(true);
    expect(msg.payload.reply_markup.inline_keyboard[0][0]).toEqual({ text: fa.miniApp.openButton, web_app: { url: "https://bot.test/app/" } });
  });

  it("still succeeds when the chat message can't be sent", async () => {
    const failing = new GrammyApi(TOKEN);
    failing.config.use(async () => {
      throw new Error("telegram down");
    });
    const r = await call("PUT", "/api/profile", { profile: goodProfile, digestMode: "instant" }, { api: failing as Api });
    expect(r.status).toBe(200);
    await Promise.all(waits);
  });

  it("normalizes like the chat flow and keeps minDaysToDeadline", async () => {
    await env.DB.batch([
      env.DB.prepare("INSERT INTO users (chat_id) VALUES (?)").bind(CHAT),
      env.DB.prepare("INSERT INTO profiles (chat_id, min_days_to_deadline) VALUES (?, 3)").bind(CHAT),
    ]);
    const r = await call("PUT", "/api/profile", {
      profile: {
        levels: ["phd", "phd", "bogus"],
        fields: ["cs", "cs.ml", "nope", "bio.genetics"],
        keywords: ["  Deep   Learning ", "deep learning"],
        excludeKeywords: ["Teaching"],
        countries: ["DE", "DE", "XX"],
        fundedOnly: false,
      },
      digestMode: "weekly",
    });
    expect(r.status).toBe(200);
    expect(r.body.profile).toEqual({
      levels: ["phd"],
      fields: ["cs", "bio.genetics"],
      keywords: ["deep learning"],
      excludeKeywords: ["teaching"],
      countries: ["DE"],
      fundedOnly: false,
    });
    expect((await new Store(env.DB).getProfile(CHAT)).minDaysToDeadline).toBe(3);
  });

  it("rejects invalid profiles with the chat's Persian messages", async () => {
    const bad = async (profile: unknown, digestMode: unknown = "daily") => {
      const r = await call("PUT", "/api/profile", { profile, digestMode });
      expect(r.status).toBe(400);
      expect(r.body.error).toBe("bad_request");
      return r.body.message;
    };
    expect(await bad({ ...goodProfile, levels: ["bogus"] })).toBe(fa.needOneLevel);
    expect(await bad({ ...goodProfile, fields: [], keywords: [] })).toBe(fa.needFieldOrKeyword);
    expect(await bad({ ...goodProfile, keywords: ["یادگیری"] })).toBe(fa.keywordsNotEnglish);
    expect(await bad({ ...goodProfile, excludeKeywords: ["x".repeat(51)] })).toBe(fa.miniApp.keywordTooLong(50));
    expect(await bad({ ...goodProfile, keywords: Array.from({ length: 21 }, (_, i) => `k${i}`) })).toBe(fa.keywordsTooMany(20));
    expect(await bad(goodProfile, "hourly")).toBe(fa.miniApp.badRequest);
    expect(await bad({ ...goodProfile, fundedOnly: "yes" })).toBe(fa.miniApp.badRequest);
    expect(await bad({ ...goodProfile, levels: "phd" })).toBe(fa.miniApp.badRequest);
    expect(await bad(null)).toBe(fa.miniApp.badRequest);
    expect(await new Store(env.DB).getUser(CHAT)).toMatchObject({ onboarded: false });
  });
});

describe("PUT /api/paused", () => {
  it("needs an onboarded user, then pauses and resumes", async () => {
    expect((await call("PUT", "/api/paused", { paused: true })).status).toBe(400);
    await call("PUT", "/api/profile", { profile: goodProfile, digestMode: "daily" });
    expect((await call("PUT", "/api/paused", { paused: true })).body.user).toMatchObject({ paused: true });
    expect((await new Store(env.DB).getUser(CHAT))!.paused).toBe(true);
    expect((await call("PUT", "/api/paused", { paused: false })).body.user).toMatchObject({ paused: false });
    expect((await call("PUT", "/api/paused", { paused: "no" })).status).toBe(400);
  });
});

// --- shared rules ---------------------------------------------------------------

describe("profile rules", () => {
  it("normalizeFields matches the toggle helpers", () => {
    expect(normalizeFields(["cs.ml", "cs"])).toEqual(["cs"]);
    expect(normalizeFields(["x", "cs.ml", "cs.ml"])).toEqual(["cs.ml"]);
  });

  it("parseKeywords keeps its chat behaviour", () => {
    expect(parseKeywords("AI, ML ، x" + "y".repeat(60))).toEqual({ words: ["ai", "ml"] });
    expect(parseKeywords(" , ")).toEqual({ error: fa.keywordsEmpty });
    expect(validateKeywords([])).toEqual({ words: [] });
  });
});

// --- launch points ----------------------------------------------------------------

describe("launch buttons", () => {
  it("/admin/setup sets the Mini App menu button", async () => {
    const rec = recordingApi();
    const res = await handleSetup(
      new Request("https://bot.example.workers.dev/admin/setup", {
        method: "POST",
        headers: { authorization: `Bearer ${env.ADMIN_SECRET}` },
      }),
      env,
      rec.api,
    );
    expect(res.status).toBe(200);
    const menu = rec.calls.find((c) => c.method === "setChatMenuButton");
    expect(menu?.payload).toEqual({
      menu_button: { type: "web_app", text: fa.miniApp.menuButton, web_app: { url: "https://bot.example.workers.dev/app/" } },
    });
  });

  it("puts the app button on the welcome and /profile screens when the URL is known", async () => {
    const h = makeHarness(777, { miniAppUrl: "https://bot.test/app/" });
    const welcome = await h.say("/start");
    const kb = welcome.find((c) => c.method === "sendMessage")!.payload.reply_markup.inline_keyboard;
    expect(kb[0][0]).toEqual({ text: fa.miniApp.openButton, web_app: { url: "https://bot.test/app/" } });
    await new Store(env.DB).finishOnboarding(777);
    const profile = await h.say("/profile");
    expect(profile.find((c) => c.method === "sendMessage")!.payload.reply_markup.inline_keyboard[0][0].web_app).toEqual({
      url: "https://bot.test/app/",
    });
  });

  it("leaves the button out when the URL is unknown", async () => {
    const h = makeHarness(778);
    const welcome = await h.say("/start");
    const kb = welcome.find((c) => c.method === "sendMessage")!.payload.reply_markup.inline_keyboard;
    expect(kb.flat().some((b: any) => b.web_app)).toBe(false);
  });

  it("mentions the app in /help", async () => {
    const h = makeHarness(779);
    const help = await h.say("/help");
    expect(help[0]!.payload.text).toContain("برنامه");
  });
});
