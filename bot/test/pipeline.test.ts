import { SELF, env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";

import { type Profile, Store, emptyProfile } from "../src/db";
import {
  ITEMS_PER_MESSAGE,
  MAX_MESSAGES_PER_RUN,
  buildDigest,
  isDue,
  sendDigests,
  tehranClock,
} from "../src/digest";
import { faDeadline, flag } from "../src/i18n/fa";
import { insertPostings } from "../src/ingest";
import { type Posting, containsWord, fieldsMatch, matches } from "../src/match";

const TODAY = "2026-12-16";

function post(over: Partial<Posting> = {}): Posting {
  const n = Math.random().toString(36).slice(2);
  return {
    source_id: "test",
    external_id: n,
    url: `https://example.edu/jobs/${n}`,
    title: "PhD position in Machine Learning",
    institution: "KTH Royal Institute of Technology",
    country: "SE",
    countries: [],
    city: "Stockholm",
    level: ["phd"],
    fields: ["cs.ml"],
    keywords: ["machine learning"],
    funded: true,
    deadline: "2027-01-31",
    posted_at: null,
    description: "A fully funded position.",
    fingerprint: n,
    ...over,
  };
}

const profile = (over: Partial<Profile> = {}): Profile => ({
  ...emptyProfile(),
  levels: ["phd"],
  fields: ["cs"],
  ...over,
});

// --- matching -----------------------------------------------------------------

describe("matches", () => {
  const ctx = { today: TODAY };

  it("matches level, area and anywhere", () => {
    expect(matches(profile(), post(), ctx)).toBe(true);
  });

  it("needs a level in common", () => {
    expect(matches(profile({ levels: ["postdoc"] }), post(), ctx)).toBe(false);
  });

  it("respects countries; unknown country only matches 'anywhere'", () => {
    expect(matches(profile({ countries: ["DE"] }), post(), ctx)).toBe(false);
    expect(matches(profile({ countries: ["SE"] }), post(), ctx)).toBe(true);
    expect(matches(profile({ countries: ["SE"] }), post({ country: null }), ctx)).toBe(false);
    expect(matches(profile(), post({ country: null }), ctx)).toBe(true);
  });

  it("funded-only drops self-funded but keeps unknown", () => {
    expect(matches(profile({ fundedOnly: true }), post({ funded: false }), ctx)).toBe(false);
    expect(matches(profile({ fundedOnly: true }), post({ funded: null }), ctx)).toBe(true);
  });

  it("skips deadlines closer than the minimum, keeps unknown deadlines", () => {
    expect(matches(profile(), post({ deadline: "2026-12-20" }), ctx)).toBe(false);
    expect(matches(profile(), post({ deadline: "2026-12-23" }), ctx)).toBe(true);
    expect(matches(profile(), post({ deadline: null }), ctx)).toBe(true);
  });

  it("keyword alone is enough when fields don't match", () => {
    const p = profile({ fields: ["bio"], keywords: ["machine learning"] });
    expect(matches(p, post(), ctx)).toBe(true);
    expect(matches(profile({ fields: ["bio"] }), post(), ctx)).toBe(false);
  });

  it("excluded keywords win", () => {
    expect(matches(profile({ excludeKeywords: ["fully funded"] }), post(), ctx)).toBe(false);
  });

  it("field rules: area covers sub-fields; area-only posting reaches whole-area profiles only", () => {
    expect(fieldsMatch(["cs"], ["cs.ml"])).toBe(true);
    expect(fieldsMatch(["cs.ml"], ["cs.ml", "math"])).toBe(true);
    expect(fieldsMatch(["cs.ml"], ["cs.cv"])).toBe(false);
    expect(fieldsMatch(["cs"], ["cs"])).toBe(true);
    expect(fieldsMatch(["eng.energy"], ["eng"])).toBe(false);
    expect(fieldsMatch(["math"], ["cs"])).toBe(false);
  });

  it("keywords match whole words only", () => {
    expect(containsWord("we study ai safety", "ai")).toBe(true);
    expect(containsWord("we study maintenance", "ai")).toBe(false);
    expect(containsWord("c++ developer", "c++")).toBe(true);
  });
});

// --- ingest endpoint ----------------------------------------------------------

async function addUser(chatId: number, p: Profile, mode = "instant", lastDigest: string | null = null) {
  const store = new Store(env.DB);
  await store.ensureUser(chatId);
  await store.saveProfile(chatId, p);
  await store.finishOnboarding(chatId);
  await env.DB.prepare("UPDATE users SET digest_mode = ?, last_digest_at = ? WHERE chat_id = ?")
    .bind(mode, lastDigest, chatId)
    .run();
}

function ingest(body: unknown, secret = env.INGEST_SECRET) {
  return SELF.fetch("https://bot.test/ingest", {
    method: "POST",
    headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const count = async (sql: string) => (await env.DB.prepare(sql).first<{ n: number }>())?.n;

describe("/ingest", () => {
  beforeEach(async () => {
    await env.DB.batch(
      ["queue", "sent_log", "postings", "profiles", "users", "sources_health"].map((t) =>
        env.DB.prepare(`DELETE FROM ${t}`),
      ),
    );
  });

  it("rejects a wrong secret", async () => {
    expect((await ingest({ postings: [] }, "nope-nope-nope")).status).toBe(401);
  });

  it("stores new postings once, queues matches, skips invalid ones", async () => {
    await addUser(1, profile());
    await addUser(2, profile({ levels: ["postdoc"] }));
    const paused = 3;
    await addUser(paused, profile());
    await new Store(env.DB).setPaused(paused, true);

    const good = post();
    const body = {
      postings: [
        good,
        post({ title: "Postdoc in ML", level: ["postdoc"] }),
        { ...post(), url: "javascript:alert(1)" },
        { ...post(), level: [] },
      ],
      health: [{ source_id: "test", items: 2, error: null }],
    };
    const first = await (await ingest(body)).json();
    expect(first).toEqual({ received: 4, valid: 2, inserted: 2, updated: 0, queued: 2 });
    expect(await count("SELECT COUNT(*) AS n FROM queue WHERE chat_id = 1")).toBe(1);
    expect(await count("SELECT COUNT(*) AS n FROM queue WHERE chat_id = 2")).toBe(1);
    expect(await count("SELECT COUNT(*) AS n FROM queue WHERE chat_id = 3")).toBe(0);

    // Same posting again (e.g. collector state lost): nothing new is queued.
    const again = await (await ingest({ postings: [good] })).json();
    expect(again).toMatchObject({ inserted: 0, queued: 0 });

    const stored = await env.DB.prepare("SELECT level, funded, deadline FROM postings WHERE fingerprint = ?")
      .bind(good.fingerprint)
      .first();
    expect(stored).toEqual({ level: '["phd"]', funded: 1, deadline: "2027-01-31" });

    const health = await env.DB.prepare("SELECT * FROM sources_health").first();
    expect(health).toMatchObject({ source_id: "test", items_last_run: 2, consecutive_failures: 0 });
  });

  it("a broken profile row doesn't block matching for others", async () => {
    await addUser(1, profile());
    await addUser(2, profile());
    await env.DB.prepare("UPDATE profiles SET levels = '[phd,postdoc]' WHERE chat_id = 2").run();
    const res = await ingest({ postings: [post()] });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ inserted: 1, queued: 1 });
  });

  it("a retry still matches postings stored by an attempt that failed before matching", async () => {
    await addUser(1, profile());
    const p = post();
    await insertPostings(env.DB, [p]); // stored, matching never ran
    const retry = await (await ingest({ postings: [p] })).json();
    expect(retry).toMatchObject({ inserted: 0, queued: 1 });
    // ...and only once.
    const third = await (await ingest({ postings: [p] })).json();
    expect(third).toMatchObject({ inserted: 0, queued: 0 });
  });

  it("counts consecutive source failures", async () => {
    for (let i = 0; i < 3; i++) {
      await ingest({ postings: [], health: [{ source_id: "broken", items: 0, error: "HTTP 500" }] });
    }
    const h = await env.DB.prepare("SELECT * FROM sources_health WHERE source_id = 'broken'").first();
    expect(h).toMatchObject({ consecutive_failures: 3, last_error: "HTTP 500", last_ok_at: null });
  });

  it("refuses oversized batches", async () => {
    const many = Array.from({ length: 101 }, () => post());
    expect((await ingest({ postings: many })).status).toBe(413);
  });
});

// --- digest timing and formatting ----------------------------------------------

describe("digest timing (Asia/Tehran)", () => {
  // 2026-12-19 is a Saturday. 05:30 UTC = 09:00 in Tehran.
  const at = (iso: string) => new Date(iso);

  it("reads the Tehran clock", () => {
    expect(tehranClock(at("2026-12-19T05:30:00Z"))).toEqual({ date: "2026-12-19", hour: 9, weekday: "Sat" });
    expect(tehranClock(at("2026-12-18T21:00:00Z")).date).toBe("2026-12-19"); // 00:30 Tehran
  });

  it("instant is always due", () => {
    expect(isDue("instant", "2026-12-19T05:29:00Z", at("2026-12-19T05:30:00Z"))).toBe(true);
  });

  it("daily: from 09:00 Tehran, once per Tehran day", () => {
    expect(isDue("daily", null, at("2026-12-19T05:20:00Z"))).toBe(false); // 08:50
    expect(isDue("daily", null, at("2026-12-19T05:30:00Z"))).toBe(true);
    expect(isDue("daily", "2026-12-19T05:30:00Z", at("2026-12-19T15:00:00Z"))).toBe(false);
    expect(isDue("daily", "2026-12-18T05:30:00Z", at("2026-12-19T05:40:00Z"))).toBe(true);
  });

  it("weekly: Saturdays from 09:00 Tehran", () => {
    expect(isDue("weekly", null, at("2026-12-18T06:00:00Z"))).toBe(false); // Friday
    expect(isDue("weekly", null, at("2026-12-19T06:00:00Z"))).toBe(true);
    expect(isDue("weekly", "2026-12-19T06:00:00Z", at("2026-12-19T12:00:00Z"))).toBe(false);
    expect(isDue("weekly", "2026-12-12T06:00:00Z", at("2026-12-19T06:00:00Z"))).toBe(true);
  });
});

describe("digest formatting", () => {
  it("formats Persian and Gregorian deadlines and flags", () => {
    expect(faDeadline("2027-01-31")).toBe("۱۱ بهمن ۱۴۰۵ (31 Jan 2027)");
    expect(flag("SE")).toBe("🇸🇪");
  });

  it("builds one message per 6 items, escapes HTML, notes dropped items", () => {
    const items = Array.from({ length: 10 }, (_, i) => ({
      ...post({ title: `<script>${i}</script>`, url: 'https://x.edu/a?b="c"&d' }),
      funded: 1,
      level: '["phd","postdoc"]',
    }));
    const msgs = buildDigest("daily", items, 3, TODAY).map((m) => m.text);
    expect(msgs).toHaveLength(2);
    expect(msgs[0]).toContain("خلاصهٔ روزانه: ۱۰ موقعیت تازه");
    expect(msgs[0]).toContain("(۱ از ۲)");
    expect(msgs[0]).toContain("&lt;script&gt;0&lt;/script&gt;");
    expect(msgs[0]).toContain('href="https://x.edu/a?b=&quot;c&quot;&amp;d"');
    expect(msgs[0]).toContain("🇸🇪 سوئد");
    expect(msgs[0]).toContain("دکتری، پسادکتری · 💰 دارای بودجه");
    expect(msgs[0]).toContain("۴۶ روز مانده");
    expect(msgs[0]).not.toContain("/profile");
    expect(msgs[1]).toContain("۳ موقعیت دیگر");
    expect(msgs[1]).toContain("/profile");
    msgs.forEach((m) => expect(m.length).toBeLessThan(4096));
  });
});

// --- sending ------------------------------------------------------------------

describe("sendDigests", () => {
  beforeEach(async () => {
    await env.DB.batch(
      ["queue", "sent_log", "postings", "profiles", "users"].map((t) => env.DB.prepare(`DELETE FROM ${t}`)),
    );
  });

  const NOW = new Date("2026-12-19T06:00:00Z"); // Saturday 09:30 Tehran

  async function queueFor(chatId: number, n: number, over: Partial<Posting> = {}) {
    const res = await ingest({ postings: Array.from({ length: n }, () => post(over)) });
    expect(res.status).toBe(200);
    expect(await count(`SELECT COUNT(*) AS n FROM queue WHERE chat_id = ${chatId}`)).toBeGreaterThan(0);
  }

  it("sends, logs, clears the queue and records the digest time", async () => {
    await addUser(10, profile(), "daily");
    await queueFor(10, 3);
    const sent: [number, string][] = [];
    const r = await sendDigests(env.DB, async (c, m) => void sent.push([c, m]), NOW);
    expect(r).toEqual({ users: 1, messages: 1, blocked: 0 });
    expect(sent[0]![0]).toBe(10);
    expect(await count("SELECT COUNT(*) AS n FROM queue")).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM sent_log WHERE chat_id = 10")).toBe(3);
    const u = await env.DB.prepare("SELECT last_digest_at FROM users WHERE chat_id = 10").first();
    expect(u?.last_digest_at).toBe(NOW.toISOString());

    // Nothing left: a second run sends nothing.
    expect((await sendDigests(env.DB, async () => {}, NOW)).messages).toBe(0);
  });

  it("instant users get 8 now and the rest on the next run", async () => {
    await addUser(11, profile(), "instant");
    await queueFor(11, 10);
    await sendDigests(env.DB, async () => {}, NOW);
    expect(await count("SELECT COUNT(*) AS n FROM queue WHERE chat_id = 11")).toBe(10 - ITEMS_PER_MESSAGE);
    await sendDigests(env.DB, async () => {}, NOW);
    expect(await count("SELECT COUNT(*) AS n FROM queue WHERE chat_id = 11")).toBe(0);
  });

  it("daily users over 24 items get 4 messages (6 per message) and the rest dropped", async () => {
    await addUser(12, profile(), "daily");
    await queueFor(12, 30);
    const msgs: string[] = [];
    await sendDigests(env.DB, async (_c, m) => void msgs.push(m), NOW);
    expect(msgs).toHaveLength(4);
    expect(msgs[3]).toContain("۶ موقعیت دیگر");
    expect(await count("SELECT COUNT(*) AS n FROM queue")).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM sent_log")).toBe(24);
  });

  it("not-yet-due users keep their queue", async () => {
    await addUser(13, profile(), "weekly", "2026-12-18T06:00:00Z");
    await queueFor(13, 2);
    const r = await sendDigests(env.DB, async () => {}, NOW);
    expect(r.messages).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM queue WHERE chat_id = 13")).toBe(2);
  });

  it("pauses users who blocked the bot and keeps their queue", async () => {
    await addUser(14, profile(), "instant");
    await queueFor(14, 1);
    const r = await sendDigests(
      env.DB,
      async () => {
        throw Object.assign(new Error("Forbidden: bot was blocked by the user"), { error_code: 403 });
      },
      NOW,
    );
    expect(r).toEqual({ users: 0, messages: 0, blocked: 1 });
    expect(await count("SELECT paused AS n FROM users WHERE chat_id = 14")).toBe(1);
    expect(await count("SELECT COUNT(*) AS n FROM sent_log")).toBe(0);
  });

  it("drops expired postings without sending them", async () => {
    await addUser(15, profile({ minDaysToDeadline: 0 }), "instant");
    // ingest matches against the real clock, so the deadline must be ahead of it
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    await queueFor(15, 1, { deadline: tomorrow });
    const later = new Date(Date.now() + 3 * 86_400_000);
    const r = await sendDigests(env.DB, async () => {}, later);
    expect(r.messages).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM queue")).toBe(0);
  });

  it("stops at the per-run message budget and continues next run", async () => {
    const users = MAX_MESSAGES_PER_RUN + 5;
    for (let c = 100; c < 100 + users; c++) await addUser(c, profile(), "instant");
    await queueFor(100, 1);
    const first = await sendDigests(env.DB, async () => {}, NOW);
    expect(first.messages).toBe(MAX_MESSAGES_PER_RUN);
    const second = await sendDigests(env.DB, async () => {}, NOW);
    expect(second.messages).toBe(5);
  });
});
