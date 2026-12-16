import { SELF, env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";

import { rebuildQueue } from "../src/backfill";
import { type Profile, Store, emptyProfile } from "../src/db";
import { formatCountries } from "../src/digest";
import { type Posting, countriesMatch, fieldsMatch, matches } from "../src/match";

const ctx = { today: "2026-12-16" };

function post(over: Partial<Posting> = {}): Posting {
  const n = Math.random().toString(36).slice(2);
  return {
    source_id: "erasmus-mundus",
    external_id: n,
    url: `https://example.eu/${n}`,
    title: "Erasmus Mundus Joint Master in Data Science",
    institution: "Erasmus Mundus consortium",
    country: "ES",
    countries: ["ES", "SE"],
    city: null,
    level: ["masters", "scholarship"],
    fields: ["cs.data"],
    keywords: [],
    funded: true,
    deadline: null,
    posted_at: null,
    description: "",
    fingerprint: n,
    ...over,
  };
}

// The user's real profile shape: Master's + scholarships, CS, DACH/Nordic/NL/FR.
const profile = (over: Partial<Profile> = {}): Profile => ({
  ...emptyProfile(),
  levels: ["masters", "scholarship"],
  fields: ["cs.se", "cs.theory", "cs.data", "cs.ml"],
  countries: ["DE", "CH", "NO", "SE", "FI", "IS", "DK", "NL", "LU", "FR"],
  fundedOnly: true,
  ...over,
});

describe("several countries", () => {
  it("matches on any overlap", () => {
    expect(countriesMatch(["SE"], ["ES", "SE"])).toBe(true);
    expect(countriesMatch(["DE"], ["ES", "SE"])).toBe(false);
  });

  it("EU (several European countries) matches European picks only", () => {
    expect(countriesMatch(["DE"], ["EU"])).toBe(true);
    expect(countriesMatch(["US", "CA"], ["EU"])).toBe(false);
  });

  it("falls back to the single country for older postings", () => {
    expect(matches(profile(), post({ countries: [], country: "SE" }), ctx)).toBe(true);
    expect(matches(profile(), post({ countries: [], country: "ES" }), ctx)).toBe(false);
  });

  it("an Erasmus Mundus programme with a Swedish partner reaches the user's profile", () => {
    expect(matches(profile(), post(), ctx)).toBe(true);
    expect(matches(profile(), post({ countries: ["ES", "PT"] }), ctx)).toBe(false);
    expect(matches(profile(), post({ countries: ["EU"], country: null }), ctx)).toBe(true);
  });
});

describe("open-to-all-fields postings", () => {
  it("'all' matches any field choice", () => {
    expect(fieldsMatch(["hum"], ["all"])).toBe(true);
    const scholarship = post({ fields: ["all"], countries: ["SE"], country: "SE", level: ["scholarship"] });
    expect(matches(profile({ fields: ["law"] }), scholarship, ctx)).toBe(true);
  });
});

describe("digest shows countries", () => {
  it("lists up to three with flags, then a count", () => {
    expect(formatCountries({ country: "SE", countries: ["SE"] })).toBe("🇸🇪 سوئد");
    expect(formatCountries({ country: "ES", countries: '["ES","SE","PT","LT"]' })).toBe(
      "🇪🇸 اسپانیا، 🇸🇪 سوئد، 🇵🇹 پرتغال +۱",
    );
    expect(formatCountries({ country: null, countries: ["EU"] })).toBe("🇪🇺 چند کشور اروپایی");
    expect(formatCountries({ country: "SE", countries: [] })).toBe("🇸🇪 سوئد");
  });

  it("names countries outside the onboarding list via the runtime", () => {
    expect(formatCountries({ country: "BR", countries: ["BR"] })).toBe("🇧🇷 برزیل");
  });
});

describe("ingest and backfill store countries", () => {
  beforeEach(async () => {
    await env.DB.batch(
      ["queue", "sent_log", "postings", "profiles", "users"].map((t) => env.DB.prepare(`DELETE FROM ${t}`)),
    );
  });

  it("stores the countries list, queues by it, and backfills EU programmes for European profiles", async () => {
    const store = new Store(env.DB);
    await store.ensureUser(7);
    await store.saveProfile(7, profile());
    await store.finishOnboarding(7);

    const withSweden = post();
    const unknownEurope = post({ countries: ["EU"], country: null, title: "Joint Master in Software Engineering", fields: ["cs.se"] });
    const elsewhere = post({ countries: ["ES", "PT"] });
    const res = await SELF.fetch("https://bot.test/ingest", {
      method: "POST",
      headers: { authorization: `Bearer ${env.INGEST_SECRET}` },
      body: JSON.stringify({ postings: [withSweden, unknownEurope, elsewhere] }),
    });
    expect(await res.json()).toMatchObject({ inserted: 3, queued: 2 });
    const stored = await env.DB.prepare("SELECT countries FROM postings WHERE fingerprint = ?")
      .bind(withSweden.fingerprint)
      .first<{ countries: string }>();
    expect(JSON.parse(stored!.countries)).toEqual(["ES", "SE"]);

    // A rebuild (profile edit) finds the same two through the SQL pre-filter.
    expect(await rebuildQueue(env.DB, 7, profile(), ctx.today)).toBe(2);
    expect(await rebuildQueue(env.DB, 7, profile({ countries: ["US"] }), ctx.today)).toBe(0);
  });
});
