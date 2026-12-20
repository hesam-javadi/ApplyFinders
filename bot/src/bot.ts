import { Bot, type Context, GrammyError } from "grammy";
import type { BotFullInfo } from "grammy/types";

import { EUROPE_REGIONS, REGIONS } from "./data/countries";
import { FIELD_AREAS } from "./data/fields";
import { LEVEL_CODES, type Level } from "./data/levels";
import { type DigestMode, type Profile, type Step, Store, type User } from "./db";
import type { Env } from "./env";
import { adminIds, feedbackStats, notifyAdmins, saveSuggestion, sourcesReport } from "./admin";
import { buildDetails } from "./details";
import type { DigestItem } from "./digest";
import { exploreCallback, regionsScreen } from "./explore";
import { fa } from "./i18n/fa";
import { todayUtc } from "./ingest";
import { latestItems, latestScreen, markNotRelevant, savePosting, savedItems, savedScreen, unsave } from "./lists";
import * as S from "./screens";

const NO_PREVIEW = { is_disabled: true };

export const MAX_KEYWORDS = 20;
const MAX_KEYWORD_LENGTH = 50;

/** Onboarding order. Editing from /profile visits one step and returns. */
export const STEPS: Step[] = [
  "levels",
  "fields",
  "keywords",
  "exclude",
  "countries",
  "funding",
  "frequency",
];

const HTML = { parse_mode: "HTML" as const };

export function createBot(env: Env, botInfo?: BotFullInfo): Bot {
  const bot = new Bot(env.TELEGRAM_BOT_TOKEN, { botInfo });
  const store = new Store(env.DB);
  const admins = new Set(adminIds(env));

  // Private chats only: in groups the bot stays silent.
  bot.use(async (ctx, next) => {
    if (ctx.chat && ctx.chat.type !== "private") return;
    await next();
  });

  // --- commands ----------------------------------------------------------------

  bot.command("start", async (ctx) => {
    const user = await store.ensureUser(ctx.chat.id);
    if (user.onboarded) {
      await store.setStep(user.chatId, "done");
      const s = S.profileScreen(user, await store.getProfile(user.chatId), fa.welcomeBack);
      await ctx.reply(s.text, { ...HTML, reply_markup: s.keyboard });
      return;
    }
    const s = S.welcomeScreen();
    await ctx.reply(s.text, { ...HTML, reply_markup: s.keyboard });
  });

  bot.command("profile", async (ctx) => {
    const user = await store.getUser(ctx.chat.id);
    if (!user?.onboarded) return void (await ctx.reply(fa.notOnboarded));
    await store.setStep(user.chatId, "done");
    const s = S.profileScreen(user, await store.getProfile(user.chatId));
    await ctx.reply(s.text, { ...HTML, reply_markup: s.keyboard });
  });

  bot.command(["pause", "resume"], async (ctx) => {
    const user = await store.getUser(ctx.chat.id);
    if (!user?.onboarded) return void (await ctx.reply(fa.notOnboarded));
    const pause = ctx.message?.text.startsWith("/pause") ?? false;
    await store.setPaused(user.chatId, pause);
    await ctx.reply(pause ? fa.paused : fa.resumed);
  });

  bot.command("stop", async (ctx) => {
    const s = S.stopConfirmScreen();
    await ctx.reply(s.text, { ...HTML, reply_markup: s.keyboard });
  });

  bot.command("help", (ctx) => ctx.reply(fa.help, HTML));

  bot.command("stats", async (ctx) => {
    if (!admins.has(ctx.chat.id)) return void (await ctx.reply(fa.unknown));
    const { total, active } = await store.countUsers();
    await ctx.reply(`${fa.stats(total, active)}\n${fa.statsMore(await feedbackStats(env.DB))}`);
  });

  bot.command("sources", async (ctx) => {
    if (!admins.has(ctx.chat.id)) return void (await ctx.reply(fa.unknown));
    await ctx.reply(await sourcesReport(env.DB), HTML);
  });

  bot.command("latest", async (ctx) => {
    const s = latestScreen(await latestItems(env.DB, ctx.chat.id), todayUtc());
    await ctx.reply(s.text, { ...HTML, reply_markup: s.keyboard, link_preview_options: NO_PREVIEW });
  });

  bot.command("saved", async (ctx) => {
    const { items, total } = await savedItems(env.DB, ctx.chat.id);
    const s = savedScreen(items, total, todayUtc());
    await ctx.reply(s.text, { ...HTML, reply_markup: s.keyboard, link_preview_options: NO_PREVIEW });
  });

  bot.command("explore", async (ctx) => {
    const s = regionsScreen();
    await ctx.reply(s.text, { ...HTML, reply_markup: s.keyboard });
  });

  bot.command("suggest", async (ctx) => {
    const text = ctx.match.trim();
    if (!text) return void (await ctx.reply(fa.suggest.usage, HTML));
    await saveSuggestion(env.DB, ctx.chat.id, text);
    await ctx.reply(fa.suggest.thanks);
    await notifyAdmins(env, fa.suggest.adminNote(ctx.chat.id, text), ctx.api);
  });

  // --- buttons -----------------------------------------------------------------

  bot.on("callback_query:data", async (ctx) => {
    const chatId = ctx.chat?.id ?? ctx.from.id;
    const data = ctx.callbackQuery.data;
    const [action = "", arg = "", arg2 = ""] = data.split(":");

    // 🔭 Exploration: browse open postings by country and filters. Works without a profile.
    if (action === "x" || /^x[gcflar_]$/.test(action)) {
      await ctx.answerCallbackQuery();
      const s = await exploreCallback(env.DB, chatId, data, todayUtc());
      if (s) await edit(ctx, { ...s, noPreview: true });
      return;
    }

    // ℹ️ full details of one posting, as a new message.
    if (action === "dt") {
      const id = Number(arg);
      if (!Number.isInteger(id)) return void (await ctx.answerCallbackQuery());
      await ctx.answerCallbackQuery();
      const item = await env.DB
        .prepare(
          `SELECT id, url, title, institution, country, countries, level, funded, deadline, details
           FROM postings WHERE id = ?`,
        )
        .bind(id)
        .first<DigestItem>();
      if (!item) return void (await ctx.reply(fa.lists.gone));
      const m = buildDetails(item, todayUtc());
      await ctx.reply(m.text, { ...HTML, reply_markup: m.keyboard, link_preview_options: NO_PREVIEW });
      return;
    }

    // Buttons under posting lists: 💾 save, 👎 not relevant, 🗑 remove from /saved.
    if (action === "sv" || action === "nr" || action === "us") {
      const id = Number(arg);
      if (!Number.isInteger(id)) return void (await ctx.answerCallbackQuery());
      await store.ensureUser(chatId);
      if (action === "sv") {
        const r = await savePosting(env.DB, chatId, id);
        const text = r === "saved" ? fa.lists.savedOk : r === "already" ? fa.lists.alreadySaved : fa.lists.gone;
        return void (await ctx.answerCallbackQuery({ text }));
      }
      if (action === "nr") {
        const ok = await markNotRelevant(env.DB, chatId, id);
        return void (await ctx.answerCallbackQuery({ text: ok ? fa.lists.notRelevantOk : fa.lists.gone }));
      }
      await unsave(env.DB, chatId, id);
      await ctx.answerCallbackQuery({ text: fa.lists.removed });
      const { items, total } = await savedItems(env.DB, chatId);
      await edit(ctx, savedScreen(items, total, todayUtc()));
      return;
    }

    if (action === "st") {
      // /stop confirmation works even for users who never finished onboarding.
      if (arg === "y") await store.deleteUser(chatId);
      await ctx.answerCallbackQuery();
      await edit(ctx, { text: arg === "y" ? fa.stopped : fa.stopCancelled });
      return;
    }

    const user = await store.ensureUser(chatId);
    const p = await store.getProfile(chatId);
    const go = (step: Step) => showStep(ctx, store, user, p, step);
    const next = (from: Step) => advance(ctx, store, user, p, from, "edit");
    const alert = (text: string) => ctx.answerCallbackQuery({ text, show_alert: true });

    switch (action) {
      case "go":
        await store.setStep(chatId, "levels");
        await go("levels");
        break;

      // levels
      case "lv":
        if (LEVEL_CODES.includes(arg)) {
          p.levels = toggle(p.levels, arg as Level);
          await store.saveProfile(chatId, p);
        }
        await go("levels");
        break;
      case "lv!":
        if (!p.levels.length) return void (await alert(fa.needOneLevel));
        await next("levels");
        break;

      // fields
      case "fa":
        await show(ctx, S.areaScreen(p, arg));
        break;
      case "ft":
        p.fields = toggleField(p.fields, arg);
        await store.saveProfile(chatId, p);
        await show(ctx, S.areaScreen(p, arg.split(".")[0]!));
        break;
      case "fw":
        p.fields = toggleArea(p.fields, arg);
        await store.saveProfile(chatId, p);
        await show(ctx, S.areaScreen(p, arg));
        break;
      case "f<":
        await go("fields");
        break;
      case "f!":
        await next("fields");
        break;

      // keywords
      case "kw0":
        p.keywords = [];
        await store.saveProfile(chatId, p);
        await go("keywords");
        break;
      case "kw-":
        if (!p.fields.length && !p.keywords.length) return void (await alert(fa.needFieldOrKeyword));
        await next("keywords");
        break;
      case "ex0":
        p.excludeKeywords = [];
        await store.saveProfile(chatId, p);
        await go("exclude");
        break;
      case "ex-":
        await next("exclude");
        break;

      // countries
      case "rg":
        await show(ctx, S.regionScreen(p, arg));
        break;
      case "ct":
        p.countries = toggle(p.countries, arg2);
        await store.saveProfile(chatId, p);
        await show(ctx, S.regionScreen(p, arg));
        break;
      case "rw":
        p.countries = toggleRegions(p.countries, [arg]);
        await store.saveProfile(chatId, p);
        await show(ctx, S.regionScreen(p, arg));
        break;
      case "ceu":
        p.countries = toggleRegions(p.countries, EUROPE_REGIONS);
        await store.saveProfile(chatId, p);
        await go("countries");
        break;
      case "c*":
        p.countries = [];
        await store.saveProfile(chatId, p);
        await next("countries");
        break;
      case "r<":
        await go("countries");
        break;
      case "c!":
        await next("countries");
        break;

      // funding, frequency
      case "fu":
        p.fundedOnly = arg === "1";
        await store.saveProfile(chatId, p);
        await next("funding");
        break;
      case "fq":
        if (["instant", "daily", "weekly"].includes(arg)) {
          await store.setDigestMode(chatId, arg as DigestMode);
          user.digestMode = arg as DigestMode;
        }
        await next("frequency");
        break;

      // profile
      case "ed":
        if (!STEPS.includes(arg as Step)) break;
        await store.setStep(chatId, arg as Step, true);
        user.editing = true;
        await go(arg as Step);
        break;
      case "pz":
        user.paused = !user.paused;
        await store.setPaused(chatId, user.paused);
        await show(ctx, S.profileScreen(user, p));
        break;
    }
    // Harmless if an alert above already answered: Telegram ignores the second one.
    await ctx.answerCallbackQuery().catch(() => {});
  });

  // --- free text: keywords, or anything else -----------------------------------

  bot.on("message:text", async (ctx) => {
    const user = await store.getUser(ctx.chat.id);
    if (!user) return void (await ctx.reply(fa.notOnboarded));

    if (user.step === "keywords" || user.step === "exclude") {
      const parsed = parseKeywords(ctx.message.text);
      if ("error" in parsed) return void (await ctx.reply(parsed.error, HTML));
      const p = await store.getProfile(user.chatId);
      if (user.step === "keywords") p.keywords = parsed.words;
      else p.excludeKeywords = parsed.words;
      await store.saveProfile(user.chatId, p);
      await ctx.reply(fa.keywordsSaved(parsed.words), HTML);
      await advance(ctx, store, user, p, user.step, "send");
      return;
    }
    await ctx.reply(user.onboarded ? fa.unknown : fa.useButtons);
  });

  bot.catch((err) => {
    console.error("bot error", err.error);
  });

  return bot;
}

// --- flow ---------------------------------------------------------------------

function screenFor(step: Step, user: User, p: Profile): S.Screen {
  switch (step) {
    case "levels":
      return S.levelsScreen(p);
    case "fields":
      return S.fieldsScreen(p);
    case "keywords":
      return S.keywordsScreen(p, user.editing);
    case "exclude":
      return S.excludeScreen(p, user.editing);
    case "countries":
      return S.countriesScreen(p);
    case "funding":
      return S.fundingScreen(user.editing ? p.fundedOnly : undefined);
    case "frequency":
      return S.frequencyScreen(user.editing ? user.digestMode : undefined);
    case "done":
      return S.profileScreen(user, p);
  }
}

async function showStep(ctx: Context, store: Store, user: User, p: Profile, step: Step) {
  await show(ctx, screenFor(step, user, p));
}

/** Moves past `from`: next onboarding step, or back to the profile when editing. */
async function advance(
  ctx: Context,
  store: Store,
  user: User,
  p: Profile,
  from: Step,
  mode: "edit" | "send",
) {
  const render = (s: { text: string; keyboard?: S.Screen["keyboard"] }) =>
    mode === "edit" ? edit(ctx, s) : send(ctx, s);

  if (user.editing || user.onboarded) {
    await store.setStep(user.chatId, "done");
    user.editing = false;
    // Frequency doesn't change which postings match; everything else does.
    const header =
      from === "frequency"
        ? fa.saved
        : `${fa.saved}\n${fa.backfill(await store.rebuildQueue(user.chatId, p))}`;
    await render(S.profileScreen(user, p, header));
    return;
  }
  const nextStep = STEPS[STEPS.indexOf(from) + 1];
  if (!nextStep) {
    await store.finishOnboarding(user.chatId);
    user.onboarded = true;
    const found = await store.rebuildQueue(user.chatId, p);
    await render({ text: `${fa.done(S.profileSummary(user, p))}\n\n${fa.backfill(found)}` });
    return;
  }
  await store.setStep(user.chatId, nextStep);
  await render(screenFor(nextStep, user, p));
}

async function show(ctx: Context, s: S.Screen) {
  await edit(ctx, s);
}

async function edit(ctx: Context, s: { text: string; keyboard?: S.Screen["keyboard"]; noPreview?: boolean }) {
  try {
    await ctx.editMessageText(s.text, {
      ...HTML,
      reply_markup: s.keyboard,
      ...(s.noPreview ? { link_preview_options: NO_PREVIEW } : {}),
    });
  } catch (e) {
    // Double taps re-render the same content; Telegram rejects that harmlessly.
    if (e instanceof GrammyError && e.description.includes("message is not modified")) return;
    throw e;
  }
}

async function send(ctx: Context, s: { text: string; keyboard?: S.Screen["keyboard"] }) {
  await ctx.reply(s.text, { ...HTML, reply_markup: s.keyboard });
}

// --- pure helpers (exported for tests) ----------------------------------------

export function toggle<T>(list: T[], item: T): T[] {
  return list.includes(item) ? list.filter((x) => x !== item) : [...list, item];
}

/** Toggle one sub-field. An area code means "the whole area". */
export function toggleField(fields: string[], code: string): string[] {
  const area = FIELD_AREAS.find((a) => a.items.some((i) => i.code === code));
  if (!area) return fields;
  const subCodes = area.items.map((i) => i.code);
  let next: string[];
  if (fields.includes(area.code)) {
    // Unticking one item of a whole area: keep the others.
    next = [...fields.filter((f) => f !== area.code), ...subCodes.filter((c) => c !== code)];
  } else {
    next = toggle(fields, code);
  }
  if (subCodes.every((c) => next.includes(c))) {
    next = [...next.filter((f) => !subCodes.includes(f)), area.code];
  }
  return next;
}

export function toggleArea(fields: string[], areaCode: string): string[] {
  const area = FIELD_AREAS.find((a) => a.code === areaCode);
  if (!area) return fields;
  const related = new Set([area.code, ...area.items.map((i) => i.code)]);
  const rest = fields.filter((f) => !related.has(f));
  return fields.includes(area.code) ? rest : [...rest, area.code];
}

/** Select all countries of the given regions, or clear them if all are selected. */
export function toggleRegions(countries: string[], regionCodes: string[]): string[] {
  const codes = REGIONS.filter((r) => regionCodes.includes(r.code)).flatMap((r) =>
    r.items.map((c) => c.code),
  );
  if (codes.every((c) => countries.includes(c))) return countries.filter((c) => !codes.includes(c));
  return [...countries, ...codes.filter((c) => !countries.includes(c))];
}

export function parseKeywords(text: string): { words: string[] } | { error: string } {
  // Persian keyboards type "،" and "؛" as separators; only real letters count as Persian.
  if (/[؀-ۿ]/.test(text.replace(/[،؛]/g, ""))) return { error: fa.keywordsNotEnglish };
  const words = [
    ...new Set(
      text
        .split(/[,،;؛\n]+/)
        .map((w) => w.trim().toLowerCase().replace(/\s+/g, " "))
        .filter((w) => w.length > 0 && w.length <= MAX_KEYWORD_LENGTH),
    ),
  ];
  if (!words.length) return { error: fa.keywordsEmpty };
  if (words.length > MAX_KEYWORDS) return { error: fa.keywordsTooMany(MAX_KEYWORDS) };
  return { words };
}
