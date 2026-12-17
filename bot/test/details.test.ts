import { SELF, env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";

import { buildDetails } from "../src/details";
import { Store, emptyProfile } from "../src/db";
import { formatItem } from "../src/digest";
import { toPosting } from "../src/ingest";
import { type ApiCall, lastButtons, makeHarness } from "./harness";

let seq = 0;
function raw(over: Record<string, unknown> = {}) {
  const n = `d${++seq}${Math.random().toString(36).slice(2)}`;
  return {
    source_id: "test", external_id: n, url: `https://example.edu/${n}`, title: "MSc in Robotics",
    institution: "TU Munich", country: "DE", countries: ["DE"], level: ["masters"], fields: ["cs.ml"],
    keywords: [], funded: true, deadline: null, fingerprint: n, description: "x", ...over,
  };
}

function ingest(body: unknown) {
  return SELF.fetch("https://bot.test/ingest", {
    method: "POST",
    headers: { authorization: `Bearer ${env.INGEST_SECRET}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const count = async (sql: string) => (await env.DB.prepare(sql).first<{ n: number }>())?.n;
const item = (over: Record<string, unknown> = {}) =>
  ({ id: 7, url: "https://x.edu/a", title: "MSc <AI>", institution: "KTH", country: "SE", countries: '["SE"]',
     level: '["masters"]', funded: 1, deadline: null, details: "{}", ...over }) as any;

beforeEach(async () => {
  await env.DB.batch(
    ["feedback", "saved", "queue", "sent_log", "postings", "profiles", "users"].map((t) => env.DB.prepare(`DELETE FROM ${t}`)),
  );
});

describe("ingest details", () => {
  it("keeps known string keys, trims, cuts long values, ignores the rest", () => {
    const p = toPosting(raw({
      details: { funding: "  EUR 1,400 per month ", tuition: "", language: 5, requirements: "a".repeat(2000),
                 bogus: "x", how_to_apply: ["list"] },
    }))!;
    expect(Object.keys(p.details!).sort()).toEqual(["funding", "requirements"]);
    expect(p.details!.funding).toBe("EUR 1,400 per month");
    expect(p.details!.requirements).toHaveLength(900);
    expect(p.details!.requirements!.endsWith("…")).toBe(true);
    expect(toPosting(raw({ details: "nonsense" }))!.details).toEqual({});
    expect(toPosting(raw({ details: [1, 2] }))!.details).toEqual({});
  });

  it("stores details in the row", async () => {
    const r = raw({ details: { funding: "SEK 34,000/month", junk: "no" } });
    await ingest({ postings: [r] });
    const row = await env.DB.prepare("SELECT details FROM postings WHERE fingerprint = ?").bind(r.fingerprint).first<{ details: string }>();
    expect(JSON.parse(row!.details)).toEqual({ funding: "SEK 34,000/month" });
  });

  it("re-ingesting the same source id updates the row without re-queuing", async () => {
    const store = new Store(env.DB);
    await store.ensureUser(1);
    await store.saveProfile(1, { ...emptyProfile(), levels: ["masters"], fields: ["cs"] });
    await store.finishOnboarding(1);

    const r = raw();
    const first = await (await ingest({ postings: [r] })).json();
    expect(first).toMatchObject({ inserted: 1, updated: 0, queued: 1 });
    await env.DB.prepare("DELETE FROM queue").run();

    const second = await (
      await ingest({ postings: [{ ...r, title: "MSc in Robotics 2027", deadline: "2027-05-15", details: { tuition: "No tuition fees" } }] })
    ).json();
    expect(second).toMatchObject({ inserted: 0, updated: 1, queued: 0 });
    expect(await count("SELECT COUNT(*) AS n FROM postings")).toBe(1);
    expect(await count("SELECT COUNT(*) AS n FROM queue")).toBe(0);
    const row = await env.DB.prepare("SELECT title, deadline, details FROM postings").first<any>();
    expect(row.title).toBe("MSc in Robotics 2027");
    expect(row.deadline).toBe("2027-05-15");
    expect(JSON.parse(row.details)).toEqual({ tuition: "No tuition fees" });

    // A later update without a deadline keeps the known one.
    await ingest({ postings: [{ ...r, deadline: null }] });
    expect((await env.DB.prepare("SELECT deadline FROM postings").first<any>()).deadline).toBe("2027-05-15");
  });

  it("a fingerprint clash from another source is still ignored", async () => {
    const a = raw();
    await ingest({ postings: [a] });
    const res = await (await ingest({ postings: [{ ...a, source_id: "other", title: "Changed" }] })).json();
    expect(res).toMatchObject({ inserted: 0, updated: 0 });
    expect((await env.DB.prepare("SELECT title FROM postings").first<any>()).title).toBe("MSc in Robotics");
  });
});

describe("digest lines", () => {
  it("shows funding, else tuition, and the deadline note", () => {
    const f = formatItem(item({ details: JSON.stringify({ funding: "SEK 34,000/month & travel", tuition: "None", deadline_note: "Winter: 15 May" }) }), 1, "2026-12-17");
    expect(f).toContain("💶 SEK 34,000/month &amp; travel");
    expect(f).not.toContain("🏷");
    expect(f).toContain("⏰ مهلت: Winter: 15 May");
    expect(f).not.toContain("در صفحهٔ آگهی");

    const t = formatItem(item({ details: JSON.stringify({ tuition: "No tuition fees" }) }), 1, "2026-12-17");
    expect(t).toContain("🏷 شهریه: No tuition fees");
    expect(t).toContain("در صفحهٔ آگهی");
  });

  it("the real deadline wins over the note; malformed details do not throw", () => {
    const f = formatItem(item({ deadline: "2027-01-31", details: JSON.stringify({ deadline_note: "ignored" }) }), 1, "2026-12-17");
    expect(f).toContain("روز مانده");
    expect(f).not.toContain("ignored");
    expect(() => formatItem(item({ details: "{not json" }), 1, "2026-12-17")).not.toThrow();
    expect(() => formatItem(item({ details: "[1]" }), 1, "2026-12-17")).not.toThrow();
  });
});

describe("details message", () => {
  const full = {
    funding: "F", tuition: "T", requirements: "R", language: "L", eligibility: "E", how_to_apply: "H", start: "S", duration: "D",
  };

  it("lists sections in order with a link and a save button", () => {
    const m = buildDetails(item({ details: JSON.stringify({ ...full, funding: "a < b" }) }), "2026-12-17");
    const order = ["بودجه و بورسیه", "شهریه", "شرایط پذیرش", "مدرک زبان", "چه کسانی", "نحوهٔ درخواست", "شروع", "مدت"];
    const idx = order.map((s) => m.text.indexOf(s, m.text.indexOf("</a>")));
    expect(idx.every((i) => i > 0)).toBe(true);
    expect([...idx].sort((a, b) => a - b)).toEqual(idx);
    expect(m.text).toContain("a &lt; b");
    expect(m.text).toContain("<b>MSc &lt;AI&gt;</b>");
    expect(m.text).toContain("🔗 صفحهٔ آگهی");
    expect(m.keyboard!.inline_keyboard[0]![0]).toMatchObject({ callback_data: "sv:7" });
  });

  it("stays under 3900 characters with huge, escape-heavy inputs", () => {
    const big = Object.fromEntries(Object.keys(full).map((k) => [k, "<&>".repeat(3000)]));
    const m = buildDetails(item({ title: "T".repeat(900), details: big }), "2026-12-17");
    expect(m.text.length).toBeLessThanOrEqual(3900);
    for (const label of ["بودجه و بورسیه", "مدت"]) expect(m.text).toContain(label);
    expect(m.text).toContain("…");
  });

  it("handles empty and malformed details", () => {
    for (const d of ["{}", "oops", "null"]) {
      const m = buildDetails(item({ details: d }), "2026-12-17");
      expect(m.text).toContain("جزئیات بیشتری در آگهی پیدا نشد");
      expect(m.text).toContain("🔗 صفحهٔ آگهی");
    }
  });
});

describe("dt: callback", () => {
  const sent = (calls: ApiCall[]) => calls.filter((c) => c.method === "sendMessage");

  it("replies with the details message and a save button", async () => {
    const r = raw({ details: { funding: "EUR 1,000/month", how_to_apply: "Apply online" } });
    await ingest({ postings: [r] });
    const id = (await env.DB.prepare("SELECT id FROM postings").first<{ id: number }>())!.id;
    const h = makeHarness(701);
    const calls = await h.tap(`dt:${id}`);
    expect(calls.some((c) => c.method === "answerCallbackQuery")).toBe(true);
    const msg = sent(calls)[0]!;
    expect(msg.payload.text).toContain("EUR 1,000/month");
    expect(msg.payload.text).toContain("Apply online");
    expect(msg.payload.parse_mode).toBe("HTML");
    expect(msg.payload.link_preview_options.is_disabled).toBe(true);
    expect(lastButtons(calls)).toEqual([`sv:${id}`]);
  });

  it("says the posting is gone when it no longer exists", async () => {
    const calls = await makeHarness(702).tap("dt:999999");
    expect(sent(calls)[0]!.payload.text).toContain("دیگر در دسترس نیست");
  });
});
