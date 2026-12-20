import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";

import { LEVELS } from "../src/data/levels";
import { FIELD_AREAS } from "../src/data/fields";
import { type ExploreState, countOpen, decodeState, encodeState, openPage } from "../src/explore";
import { insertPostings } from "../src/ingest";
import type { Posting } from "../src/match";
import { lastButtons, lastText, makeHarness } from "./harness";

const TODAY = "2027-01-10";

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

const state = (over: Partial<ExploreState> = {}): ExploreState => ({
  country: "DE", level: "", area: "", fundedOnly: false, page: 0, ...over,
});

beforeEach(async () => {
  await env.DB.batch(
    ["feedback", "saved", "queue", "sent_log", "postings", "profiles", "users"].map((t) =>
      env.DB.prepare(`DELETE FROM ${t}`),
    ),
  );
});

describe("explore state", () => {
  it("round-trips through callback data", () => {
    const s = state({ level: "phd", area: "cs", fundedOnly: true, page: 3 });
    expect(encodeState(s)).toBe("DE.phd.cs.1.3");
    expect(decodeState(encodeState(s))).toEqual(s);
    expect(decodeState("DE.-.-.0.0")).toEqual(state());
  });

  it("rejects unknown codes", () => {
    expect(decodeState("XX.-.-.0.0")).toBeNull();
    expect(decodeState("DE.bogus.-.0.0")).toBeNull();
    expect(decodeState("DE.-.bogus.0.0")).toBeNull();
  });

  it("keeps the longest callback data under Telegram's 64 bytes", () => {
    const longestLevel = LEVELS.map((l) => l.code).sort((a, b) => b.length - a.length)[0]!;
    const longestArea = FIELD_AREAS.map((a) => a.code).sort((a, b) => b.length - a.length)[0]!;
    const data = `xr:${encodeState(state({ level: longestLevel, area: longestArea, fundedOnly: true, page: 9999 }))}`;
    expect(new TextEncoder().encode(data).length).toBeLessThanOrEqual(64);
  });
});

describe("open postings query", () => {
  it("shows only open postings in the chosen country", async () => {
    const open = await store(post({ title: "open" }));
    await store(post({ title: "expired", deadline: "2027-01-09" }));
    const dueToday = await store(post({ title: "due today", deadline: TODAY }));
    await store(post({ title: "sweden", country: "SE", countries: ["SE"] }));
    const europe = await store(post({ title: "several european", country: null, countries: ["EU"] }));
    const multi = await store(post({ title: "multi", country: "FR", countries: ["FR", "DE"] }));
    const noDeadline = await store(post({ title: "no deadline", deadline: null }));
    const old = await store(post({ title: "old, no deadline", deadline: null }));
    await env.DB.prepare("UPDATE postings SET first_seen_at = datetime('now', '-90 days') WHERE id = ?").bind(old).run();

    const ids = (await openPage(env.DB, state(), 1, TODAY)).map((r) => r.id);
    expect(ids.sort()).toEqual([open, dueToday, europe, multi, noDeadline].sort());
    expect(await countOpen(env.DB, state(), 1, TODAY)).toBe(5);

    // "Several European countries" does not show under a non-European country.
    await store(post({ country: "US", countries: ["US"] }));
    expect(await countOpen(env.DB, state({ country: "US" }), 1, TODAY)).toBe(1);
  });

  it("filters by level, field area and funding", async () => {
    await store(post({ level: ["phd"], fields: ["cs.ml"], funded: true }));
    await store(post({ level: ["masters"], fields: ["cs"], funded: false }));
    await store(post({ level: ["postdoc"], fields: ["bio.genetics"], funded: null }));
    await store(post({ level: ["scholarship"], fields: ["all"], funded: true }));

    const n = (over: Partial<ExploreState>) => countOpen(env.DB, state(over), 1, TODAY);
    expect(await n({})).toBe(4);
    expect(await n({ level: "phd" })).toBe(1);
    expect(await n({ area: "cs" })).toBe(3); // cs.ml, cs and "all"
    expect(await n({ area: "bio" })).toBe(2);
    expect(await n({ fundedOnly: true })).toBe(3); // unknown funding stays, as in profile matching
    expect(await n({ level: "masters", fundedOnly: true })).toBe(0);
  });

  it("hides postings the user marked not relevant", async () => {
    const id = await store(post());
    await store(post());
    await env.DB.batch([
      env.DB.prepare("INSERT INTO users (chat_id) VALUES (7)"),
      env.DB.prepare("INSERT INTO feedback (chat_id, posting_id, kind) VALUES (7, ?, 'not_relevant')").bind(id),
    ]);
    expect(await countOpen(env.DB, state(), 7, TODAY)).toBe(1);
    expect(await countOpen(env.DB, state(), 8, TODAY)).toBe(2);
  });

  it("pages by nearest deadline, no deadline last", async () => {
    for (let d = 20; d >= 11; d--) await store(post({ title: `d${d}`, deadline: `2027-01-${d}` }));
    await store(post({ title: "none", deadline: null }));
    const page1 = await openPage(env.DB, state(), 1, TODAY);
    const page2 = await openPage(env.DB, state({ page: 1 }), 1, TODAY);
    expect(page1.map((r) => r.title)).toEqual(["d11", "d12", "d13", "d14", "d15", "d16"]);
    expect(page2.map((r) => r.title)).toEqual(["d17", "d18", "d19", "d20", "none"]);
  });
});

describe("explore flow", () => {
  it("picks a country, filters and pages through results", async () => {
    for (let i = 0; i < 8; i++) await store(post({ title: `Germany ${i}`, deadline: "2099-01-01" }));
    await store(post({ title: "Masters in Berlin", level: ["masters"], deadline: "2099-01-01" }));
    const h = makeHarness(301);

    const start = await h.say("/explore");
    expect(lastText(start)).toContain("کاوش موقعیت‌ها");
    expect(lastButtons(start)).toContain("xg:dach");

    const countries = await h.tap("xg:dach");
    expect(lastButtons(countries)).toContain("xc:DE");

    const filters = await h.tap("xc:DE");
    expect(lastText(filters)).toContain("آلمان");
    expect(lastText(filters)).toContain("۹ موقعیت باز");
    expect(lastButtons(filters)).toContain("xr:DE.-.-.0.0");

    const levels = await h.tap("xl:DE.-.-.0.0");
    expect(lastButtons(levels)).toContain("xf:DE.phd.-.0.0");
    const phd = await h.tap("xf:DE.phd.-.0.0");
    expect(lastText(phd)).toContain("۸ موقعیت باز");

    const page1 = await h.tap("xr:DE.phd.-.0.0");
    expect(lastText(page1)).toContain("صفحهٔ ۱ از ۲");
    expect(lastText(page1)).not.toContain("Masters in Berlin");
    const buttons = lastButtons(page1);
    expect(buttons.filter((b) => b.startsWith("sv:"))).toHaveLength(6);
    expect(buttons).toContain("xr:DE.phd.-.0.1");
    expect(buttons).not.toContain("xr:DE.phd.-.0.-1");

    const page2 = await h.tap("xr:DE.phd.-.0.1");
    expect(lastText(page2)).toContain("صفحهٔ ۲ از ۲");
    expect(lastButtons(page2).filter((b) => b.startsWith("sv:"))).toHaveLength(2);
    expect(lastButtons(page2)).toContain("xr:DE.phd.-.0.0");

    // A page past the end (postings expired meanwhile) shows the last page.
    const far = await h.tap("xr:DE.phd.-.0.9");
    expect(lastText(far)).toContain("صفحهٔ ۲ از ۲");
  });

  it("says so when nothing matches, without a results button", async () => {
    const h = makeHarness(302);
    const filters = await h.tap("xc:JP");
    expect(lastText(filters)).toContain("موقعیت بازی پیدا نشد");
    expect(lastButtons(filters).some((b) => b.startsWith("xr:"))).toBe(false);
  });

  it("ignores tampered callback data", async () => {
    const h = makeHarness(303);
    const calls = await h.tap("xr:ZZ.-.-.0.0");
    expect(calls.map((c) => c.method)).toEqual(["answerCallbackQuery"]);
  });
});
