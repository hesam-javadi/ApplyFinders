import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";

import { ALERT_AFTER_FAILURES, newlyFailing } from "../src/admin";
import { type Profile, Store, emptyProfile } from "../src/db";
import { type DigestMessage, buildDigest } from "../src/digest";
import { insertPostings } from "../src/ingest";
import type { Posting } from "../src/match";
import { sendReminders } from "../src/reminders";
import { type ApiCall, lastButtons, lastText, makeHarness } from "./harness";

function post(over: Partial<Posting> = {}): Posting {
  const n = Math.random().toString(36).slice(2);
  return {
    source_id: "test", external_id: n, url: `https://example.edu/${n}`, title: `PhD position ${n}`,
    institution: "KTH", country: "SE", countries: ["SE"], city: null, level: ["phd"], fields: ["cs.ml"],
    keywords: [], funded: true, deadline: "2027-02-01", posted_at: null, description: "", fingerprint: n,
    ...over,
  };
}

async function store(p: Posting): Promise<number> {
  await insertPostings(env.DB, [p]);
  const row = await env.DB.prepare("SELECT id FROM postings WHERE fingerprint = ?").bind(p.fingerprint).first<{ id: number }>();
  return row!.id;
}

async function onboardedUser(chatId: number, p: Partial<Profile> = {}) {
  const s = new Store(env.DB);
  await s.ensureUser(chatId);
  await s.saveProfile(chatId, { ...emptyProfile(), levels: ["phd"], fields: ["cs"], ...p });
  await s.finishOnboarding(chatId);
}

const answers = (calls: ApiCall[]) =>
  calls.filter((c) => c.method === "answerCallbackQuery").map((c) => c.payload.text);
const count = async (sql: string) => (await env.DB.prepare(sql).first<{ n: number }>())?.n;

beforeEach(async () => {
  await env.DB.batch(
    ["feedback", "saved", "suggestions", "queue", "sent_log", "postings", "profiles", "users", "sources_health"].map(
      (t) => env.DB.prepare(`DELETE FROM ${t}`),
    ),
  );
});

describe("digest buttons", () => {
  it("save, not-relevant and details buttons per item, one item per row, numbered across messages", () => {
    const items = Array.from({ length: 10 }, (_, i) => ({ ...post(), id: 100 + i, funded: 1, level: '["phd"]' }));
    const [first, second] = buildDigest("daily", items, 0, "2026-12-16");
    const data = (kb: DigestMessage["keyboard"]) => kb!.inline_keyboard.flat().map((b) => ("callback_data" in b ? b.callback_data : ""));
    const labels = (kb: DigestMessage["keyboard"]) => kb!.inline_keyboard.flat().map((b) => b.text);
    expect(data(first!.keyboard).slice(0, 4)).toEqual(["sv:100", "nr:100", "dt:100", "sv:101"]);
    expect(data(first!.keyboard)).toHaveLength(18);
    expect(labels(second!.keyboard)[0]).toBe("💾 ۷"); // numbering continues on page 2
    expect(first!.keyboard!.inline_keyboard[0]).toHaveLength(3); // one item per row
  });
});

describe("save, not relevant, /saved, /latest", () => {
  it("saves once, reports duplicates and missing postings", async () => {
    const id = await store(post());
    const h = makeHarness(501);
    expect(answers(await h.tap(`sv:${id}`))[0]).toContain("ذخیره شد");
    expect(answers(await h.tap(`sv:${id}`))[0]).toContain("قبلاً");
    expect(answers(await h.tap("sv:999999"))[0]).toContain("در دسترس نیست");
    expect(await count("SELECT COUNT(*) AS n FROM saved WHERE chat_id = 501")).toBe(1);
  });

  it("records not-relevant feedback", async () => {
    const id = await store(post());
    const h = makeHarness(502);
    expect(answers(await h.tap(`nr:${id}`))[0]).toContain("ثبت شد");
    expect(await count("SELECT COUNT(*) AS n FROM feedback WHERE chat_id = 502 AND kind = 'not_relevant'")).toBe(1);
  });

  it("/saved lists by nearest deadline with remove buttons; 🗑 removes and refreshes", async () => {
    const later = await store(post({ title: "Later deadline", deadline: "2027-03-01" }));
    const sooner = await store(post({ title: "Sooner deadline", deadline: "2027-01-10" }));
    const h = makeHarness(503);
    expect(lastText(await h.say("/saved"))).toContain("هنوز موقعیتی ذخیره نکرده‌اید");
    await h.tap(`sv:${later}`);
    await h.tap(`sv:${sooner}`);
    const list = await h.say("/saved");
    const text = lastText(list);
    expect(text.indexOf("Sooner deadline")).toBeLessThan(text.indexOf("Later deadline"));
    expect(lastButtons(list)).toEqual([`us:${sooner}`, `dt:${sooner}`, `us:${later}`, `dt:${later}`]);
    const after = await h.tap(`us:${sooner}`);
    expect(lastText(after)).not.toContain("Sooner deadline");
    expect(lastButtons(after)).toEqual([`us:${later}`, `dt:${later}`]);
  });

  it("/latest shows what was sent, newest first, with save buttons", async () => {
    const h = makeHarness(504);
    expect(lastText(await h.say("/latest"))).toContain("هنوز موقعیتی برایتان فرستاده نشده");
    const a = await store(post({ title: "First sent" }));
    const b = await store(post({ title: "Second sent" }));
    await new Store(env.DB).ensureUser(504);
    await env.DB.batch([
      env.DB.prepare("INSERT INTO sent_log (chat_id, posting_id, sent_at) VALUES (504, ?, '2026-12-15 10:00:00')").bind(a),
      env.DB.prepare("INSERT INTO sent_log (chat_id, posting_id, sent_at) VALUES (504, ?, '2026-12-16 10:00:00')").bind(b),
    ]);
    const calls = await h.say("/latest");
    expect(lastText(calls).indexOf("Second sent")).toBeLessThan(lastText(calls).indexOf("First sent"));
    expect(lastButtons(calls)).toEqual([`sv:${b}`, `nr:${b}`, `dt:${b}`, `sv:${a}`, `nr:${a}`, `dt:${a}`]);
  });
});

describe("deadline reminders", () => {
  const at9 = new Date("2026-12-16T05:40:00Z"); // 09:10 Tehran

  async function savedWithDeadline(chatId: number, deadline: string) {
    await onboardedUser(chatId);
    const id = await store(post({ deadline, title: `Due ${deadline}` }));
    await env.DB.prepare("INSERT INTO saved (chat_id, posting_id) VALUES (?, ?)").bind(chatId, id).run();
    return id;
  }

  it("reminds once within 7 days, again on the last day, never twice for the same stage", async () => {
    await savedWithDeadline(601, "2026-12-21"); // 5 days left
    const sent: string[] = [];
    const send = async (_c: number, html: string) => void sent.push(html);

    expect((await sendReminders(env.DB, send, at9, 10)).messages).toBe(1);
    expect(sent[0]).toContain("یادآوری مهلت");
    expect(sent[0]).toContain("۵ روز مانده");
    expect((await sendReminders(env.DB, send, at9, 10)).messages).toBe(0); // 7-day stage done

    const dayBefore = new Date("2026-12-20T06:00:00Z");
    expect((await sendReminders(env.DB, send, dayBefore, 10)).messages).toBe(1);
    expect(sent[1]).toContain("۱ روز مانده");
    expect((await sendReminders(env.DB, send, dayBefore, 10)).messages).toBe(0);
  });

  it("nothing before 09:00 Tehran, nothing for far or past deadlines, respects budget", async () => {
    await savedWithDeadline(602, "2026-12-18");
    await savedWithDeadline(603, "2027-02-01"); // far away
    await savedWithDeadline(604, "2026-12-10"); // passed
    const send = async () => {};
    expect((await sendReminders(env.DB, send, new Date("2026-12-16T04:00:00Z"), 10)).messages).toBe(0);
    expect((await sendReminders(env.DB, send, at9, 0)).messages).toBe(0);
    expect((await sendReminders(env.DB, send, at9, 10)).messages).toBe(1);
  });

  it("reports users who blocked the bot", async () => {
    await savedWithDeadline(605, "2026-12-19");
    const r = await sendReminders(env.DB, async () => {
      throw Object.assign(new Error("blocked"), { error_code: 403 });
    }, at9, 10);
    expect(r.blocked).toEqual([605]);
  });
});

describe("suggestions and admin", () => {
  it("/suggest stores the text and notifies admins; empty shows usage", async () => {
    const h = makeHarness(701);
    expect(lastText(await h.say("/suggest"))).toContain("/suggest https://");
    const calls = await h.say("/suggest https://jobs.example.edu/rss");
    expect(await count("SELECT COUNT(*) AS n FROM suggestions WHERE chat_id = 701")).toBe(1);
    const toAdmin = calls.find((c) => c.method === "sendMessage" && c.payload.chat_id === 900);
    expect(toAdmin?.payload.text).toContain("https://jobs.example.edu/rss");
    expect(calls.some((c) => c.method === "sendMessage" && c.payload.chat_id === 701)).toBe(true);
  });

  it("/sources is admin-only and shows health", async () => {
    await env.DB.prepare(
      "INSERT INTO sources_health (source_id, last_ok_at, items_last_run, consecutive_failures, last_error) VALUES ('ok-src', '2026-12-16 09:00:00', 12, 0, NULL), ('bad-src', NULL, 0, 2, 'HTTP 500')",
    ).run();
    expect(lastText(await makeHarness(702).say("/sources"))).toContain("متوجه نشدم");
    const text = lastText(await makeHarness(900).say("/sources"));
    expect(text).toContain("✅ <b>ok-src</b>: ۱۲");
    expect(text).toContain("❌ <b>bad-src</b>: ۲");
    expect(text).toContain("HTTP 500");
  });

  it("alerts only when a source reaches the threshold, not on every later failure", async () => {
    for (let i = 1; i <= ALERT_AFTER_FAILURES + 1; i++) {
      await env.DB.prepare(
        `INSERT INTO sources_health (source_id, last_error, consecutive_failures) VALUES ('flaky', 'boom', 1)
         ON CONFLICT (source_id) DO UPDATE SET consecutive_failures = consecutive_failures + 1`,
      ).run();
      const hit = (await newlyFailing(env.DB, ["flaky"])).length;
      expect(hit).toBe(i === ALERT_AFTER_FAILURES ? 1 : 0);
    }
  });
});
