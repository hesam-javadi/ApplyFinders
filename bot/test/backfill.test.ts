import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";

import { MAX_BACKFILL, rebuildQueue } from "../src/backfill";
import { type Profile, Store, emptyProfile } from "../src/db";
import { insertPostings } from "../src/ingest";
import type { Posting } from "../src/match";
import { lastText, makeHarness } from "./harness";

const TODAY = "2026-12-16";

function post(over: Partial<Posting> = {}): Posting {
  const n = Math.random().toString(36).slice(2);
  return {
    source_id: "test",
    external_id: n,
    url: `https://example.edu/${n}`,
    title: "PhD position in Machine Learning",
    institution: "KTH",
    country: "SE",
    countries: [],
    city: null,
    level: ["phd"],
    fields: ["cs.ml"],
    keywords: [],
    funded: true,
    deadline: "2027-02-01",
    posted_at: null,
    description: "",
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

const queued = async (chatId: number) =>
  (await env.DB.prepare("SELECT posting_id FROM queue WHERE chat_id = ? ORDER BY posting_id").bind(chatId).all<{
    posting_id: number;
  }>()).results.map((r) => r.posting_id);

async function idOf(p: Posting) {
  const row = await env.DB.prepare("SELECT id FROM postings WHERE fingerprint = ?").bind(p.fingerprint).first<{
    id: number;
  }>();
  return row!.id;
}

describe("rebuildQueue", () => {
  beforeEach(async () => {
    await env.DB.batch(
      ["queue", "sent_log", "postings", "profiles", "users"].map((t) => env.DB.prepare(`DELETE FROM ${t}`)),
    );
    await new Store(env.DB).ensureUser(1);
  });

  it("queues stored postings that match, skipping sent, expired, self-funded and other countries", async () => {
    const good = post();
    const sent = post();
    const expired = post({ deadline: "2026-12-18" }); // closer than 7 days
    const unfunded = post({ funded: false });
    const elsewhere = post({ country: "US" });
    const wrongLevel = post({ level: ["faculty"] });
    await insertPostings(env.DB, [good, sent, expired, unfunded, elsewhere, wrongLevel]);
    await env.DB.prepare("INSERT INTO sent_log (chat_id, posting_id) VALUES (1, ?)").bind(await idOf(sent)).run();

    const n = await rebuildQueue(env.DB, 1, profile({ fundedOnly: true, countries: ["SE"] }), TODAY);
    expect(n).toBe(1);
    expect(await queued(1)).toEqual([await idOf(good)]);
  });

  it("drops queued postings that no longer match after a change", async () => {
    const ml = post();
    const bio = post({ fields: ["bio.eco"], title: "PhD in Ecology" });
    await insertPostings(env.DB, [ml, bio]);
    await rebuildQueue(env.DB, 1, profile({ fields: ["cs", "bio"] }), TODAY);
    expect((await queued(1)).length).toBe(2);
    await rebuildQueue(env.DB, 1, profile({ fields: ["bio"] }), TODAY);
    expect(await queued(1)).toEqual([await idOf(bio)]);
  });

  it("ignores postings older than the backfill window", async () => {
    const old = post();
    await insertPostings(env.DB, [old]);
    await env.DB.prepare("UPDATE postings SET first_seen_at = datetime('now', '-90 days')").run();
    expect(await rebuildQueue(env.DB, 1, profile(), TODAY)).toBe(0);
  });

  it("caps the backfill", async () => {
    await insertPostings(env.DB, Array.from({ length: MAX_BACKFILL + 10 }, () => post()));
    expect(await rebuildQueue(env.DB, 1, profile(), TODAY)).toBe(MAX_BACKFILL);
  });
});

describe("bot uses it", () => {
  beforeEach(async () => {
    await env.DB.batch(
      ["queue", "sent_log", "postings", "profiles", "users"].map((t) => env.DB.prepare(`DELETE FROM ${t}`)),
    );
  });

  it("finishing onboarding reports and queues existing matches; editing re-matches", async () => {
    await insertPostings(env.DB, [post(), post({ level: ["masters"], title: "MSc scholarship in AI" })]);
    const h = makeHarness(42);
    await h.say("/start");
    await h.tap("go");
    await h.tap("lv:phd");
    await h.tap("lv!");
    await h.tap("fw:cs");
    await h.tap("f!");
    await h.tap("kw-");
    await h.tap("ex-");
    await h.tap("c*");
    await h.tap("fu:1");
    const done = await h.tap("fq:instant");
    expect(lastText(done)).toContain("۱ موقعیت باز");
    expect((await queued(42)).length).toBe(1);

    await h.tap("ed:levels");
    await h.tap("lv:masters");
    const saved = await h.tap("lv!");
    expect(lastText(saved)).toContain("۲ موقعیت باز");
    expect((await queued(42)).length).toBe(2);
  });

  it("says so when nothing matches yet", async () => {
    const h = makeHarness(43);
    await h.say("/start");
    await h.tap("go");
    await h.tap("lv:masters");
    await h.tap("lv!");
    await h.tap("fw:law");
    await h.tap("f!");
    await h.tap("kw-");
    await h.tap("ex-");
    await h.tap("c*");
    await h.tap("fu:0");
    expect(lastText(await h.tap("fq:daily"))).toContain("فعلاً موقعیت بازی");
  });
});
