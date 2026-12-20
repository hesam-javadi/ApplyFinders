import { SELF, env } from "cloudflare:test";
import { describe, expect, it } from "vitest";

import { Store } from "../src/db";
import { alerts, lastButtons, lastText, makeHarness } from "./harness";

const store = () => new Store(env.DB);

async function onboard(h: ReturnType<typeof makeHarness>) {
  await h.say("/start");
  await h.tap("go");
  await h.tap("lv:phd");
  await h.tap("lv:postdoc");
  await h.tap("lv!");
  await h.tap("fa:cs");
  await h.tap("ft:cs.ml");
  await h.tap("f<");
  await h.tap("fw:math");
  await h.tap("f!");
  await h.say("Machine Learning,  robotics ، Battery");
  await h.say("teaching");
  await h.tap("rg:nordic");
  await h.tap("rw:nordic");
  await h.tap("r<");
  await h.tap("rg:dach");
  await h.tap("ct:dach:DE");
  await h.tap("r<");
  await h.tap("c!");
  await h.tap("fu:1");
  return h.tap("fq:weekly");
}

describe("onboarding", () => {
  it("walks through all seven steps and stores the profile", async () => {
    const h = makeHarness(201);
    const start = await h.say("/start");
    expect(lastText(start)).toContain("اپلای‌فایندر");
    expect(lastButtons(start)).toEqual(["go", "x"]);

    const done = await onboard(h);
    expect(lastText(done)).toContain("پروفایلتان ساخته شد");
    expect(lastText(done)).toContain("دکتری، پسادکتری");
    expect(lastText(done)).toContain("یادگیری ماشین و هوش مصنوعی، کل ریاضی و آمار");
    expect(lastText(done)).toContain("کشورهای شمال اروپا، آلمان");
    expect(lastText(done)).toContain("هفتگی");

    const user = await store().getUser(201);
    expect(user).toMatchObject({ onboarded: true, step: "done", digestMode: "weekly", paused: false });
    expect(await store().getProfile(201)).toEqual({
      levels: ["phd", "postdoc"],
      fields: ["cs.ml", "math"],
      keywords: ["machine learning", "robotics", "battery"],
      excludeKeywords: ["teaching"],
      countries: ["SE", "NO", "DK", "FI", "IS", "DE"],
      fundedOnly: true,
      minDaysToDeadline: 7,
    });
  });

  it("requires at least one level", async () => {
    const h = makeHarness(202);
    await h.say("/start");
    await h.tap("go");
    const calls = await h.tap("lv!");
    expect(alerts(calls)).toEqual(["لطفاً حداقل یک مورد را انتخاب کنید."]);
    expect((await store().getUser(202))?.step).toBe("levels");
  });

  it("requires a field or a keyword", async () => {
    const h = makeHarness(203);
    await h.say("/start");
    await h.tap("go");
    await h.tap("lv:phd");
    await h.tap("lv!");
    await h.tap("f!");
    const calls = await h.tap("kw-");
    expect(alerts(calls)[0]).toContain("حداقل یک کلیدواژه لازم است");
    const after = await h.say("quantum computing");
    expect(lastText(after)).toContain("کلیدواژه‌های حذفی");
  });

  it("rejects Persian keywords and asks for English", async () => {
    const h = makeHarness(204);
    await h.say("/start");
    await h.tap("go");
    await h.tap("lv:phd");
    await h.tap("lv!");
    await h.tap("f!");
    const calls = await h.say("یادگیری ماشین");
    expect(lastText(calls)).toContain("انگلیسی");
    expect((await store().getProfile(204)).keywords).toEqual([]);
  });

  it("'anywhere' clears countries and moves on", async () => {
    const h = makeHarness(205);
    await h.say("/start");
    await h.tap("go");
    await h.tap("lv:ra");
    await h.tap("lv!");
    await h.tap("fw:bio");
    await h.tap("f!");
    await h.tap("kw-");
    await h.tap("ex-");
    await h.tap("ceu");
    expect((await store().getProfile(205)).countries.length).toBe(31);
    const calls = await h.tap("c*");
    expect((await store().getProfile(205)).countries).toEqual([]);
    expect(lastText(calls)).toContain("بودجه");
  });
});

describe("after onboarding", () => {
  it("/profile shows the summary with edit buttons", async () => {
    const h = makeHarness(301);
    await onboard(h);
    const calls = await h.say("/profile");
    expect(lastText(calls)).toContain("پروفایل شما");
    expect(lastButtons(calls)).toContain("ed:countries");
    expect(lastButtons(calls)).toContain("pz");
  });

  it("editing one section returns to the profile", async () => {
    const h = makeHarness(302);
    await onboard(h);
    await h.say("/profile");
    const edit = await h.tap("ed:funding");
    expect(lastButtons(edit)).toEqual(["fu:1", "fu:0"]);
    expect(edit.find((c) => c.method === "editMessageText")?.payload.reply_markup.inline_keyboard[0][0].text)
      .toMatch(/^✅/); // current choice is ticked
    const back = await h.tap("fu:0");
    expect(lastText(back)).toContain("ذخیره شد");
    expect(lastText(back)).toContain("همه موقعیت‌ها");
    expect(await store().getUser(302)).toMatchObject({ step: "done", editing: false });
    expect((await store().getProfile(302)).fundedOnly).toBe(false);
  });

  it("editing keywords by text returns to the profile", async () => {
    const h = makeHarness(303);
    await onboard(h);
    await h.tap("ed:keywords");
    const calls = await h.say("protein design");
    expect(lastText(calls)).toContain("ذخیره شد");
    expect((await store().getProfile(303)).keywords).toEqual(["protein design"]);
  });

  it("pause and resume", async () => {
    const h = makeHarness(304);
    await onboard(h);
    expect(lastText(await h.say("/pause"))).toContain("متوقف");
    expect((await store().getUser(304))?.paused).toBe(true);
    await h.say("/resume");
    expect((await store().getUser(304))?.paused).toBe(false);
    await h.say("/profile");
    await h.tap("pz");
    expect((await store().getUser(304))?.paused).toBe(true);
  });

  it("/stop asks first, then deletes everything", async () => {
    const h = makeHarness(305);
    await onboard(h);
    await h.say("/stop");
    await h.tap("st:n");
    expect(await store().getUser(305)).not.toBeNull();
    await h.say("/stop");
    const calls = await h.tap("st:y");
    expect(lastText(calls)).toContain("پاک شد");
    expect(await store().getUser(305)).toBeNull();
    const profiles = await env.DB.prepare("SELECT COUNT(*) AS n FROM profiles WHERE chat_id = 305").first<{
      n: number;
    }>();
    expect(profiles?.n).toBe(0);
  });

  it("/start again shows the profile instead of restarting", async () => {
    const h = makeHarness(306);
    await onboard(h);
    const calls = await h.say("/start");
    expect(lastText(calls)).toContain("خوش برگشتید");
    expect((await store().getProfile(306)).levels).toEqual(["phd", "postdoc"]);
  });

  it("unknown text gets a hint; /stats is admin-only", async () => {
    const h = makeHarness(307);
    await onboard(h);
    expect(lastText(await h.say("hello?"))).toContain("/help");
    expect(lastText(await h.say("/stats"))).toContain("متوجه نشدم");
    const admin = makeHarness(900);
    await admin.say("/start");
    expect(lastText(await admin.say("/stats"))).toContain("کاربران");
  });
});

describe("worker routes", () => {
  const update = JSON.stringify({
    update_id: 1,
    message: { message_id: 1, date: 0, chat: { id: -5, type: "group", title: "g" }, text: "hi" },
  });

  it("rejects webhook calls without the right secret", async () => {
    const none = await SELF.fetch("https://bot.test/telegram", { method: "POST", body: update });
    expect(none.status).toBe(401);
    const wrong = await SELF.fetch("https://bot.test/telegram", {
      method: "POST",
      body: update,
      headers: { "X-Telegram-Bot-Api-Secret-Token": "nope" },
    });
    expect(wrong.status).toBe(401);
  });

  it("accepts the right secret (group message is ignored, nothing sent)", async () => {
    const res = await SELF.fetch("https://bot.test/telegram", {
      method: "POST",
      body: update,
      headers: {
        "content-type": "application/json",
        "X-Telegram-Bot-Api-Secret-Token": env.TELEGRAM_WEBHOOK_SECRET,
      },
    });
    expect(res.status).toBe(200);
  });

  it("/admin/setup needs the admin secret", async () => {
    const none = await SELF.fetch("https://bot.test/admin/setup", { method: "POST" });
    expect(none.status).toBe(401);
    const wrong = await SELF.fetch("https://bot.test/admin/setup", {
      method: "POST",
      headers: { authorization: "Bearer wrong-but-same-length-as-secret!" },
    });
    expect(wrong.status).toBe(401);
  });

  it("health check, ingest needs its secret, 404", async () => {
    expect((await SELF.fetch("https://bot.test/")).status).toBe(200);
    expect((await SELF.fetch("https://bot.test/ingest", { method: "POST" })).status).toBe(401);
    expect((await SELF.fetch("https://bot.test/nope")).status).toBe(404);
  });
});
