import { webhookCallback } from "grammy";

import { telegramApi } from "./admin";
import type { BotFullInfo } from "grammy/types";

import { createBot } from "./bot";
import { MAX_MESSAGES_PER_RUN, type SendFn, cleanup, sendDigests } from "./digest";
import { sendReminders } from "./reminders";
import { type Env, miniAppUrl } from "./env";
import { handleIngest } from "./ingest";
import { handleApi } from "./miniapp/api";
import { handleSetup } from "./setup";

// Cached per isolate so getMe runs once per cold start, not per update.
let botInfo: BotFullInfo | undefined;

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    // Mini App API (the app's static files under /app/ are served by Workers Static Assets).
    if (url.pathname.startsWith("/api/")) {
      return handleApi(request, env, ctx, { miniAppUrl: miniAppUrl(env, request.url) });
    }

    if (url.pathname === "/telegram" && request.method === "POST") {
      // Without a secret, anyone could post fake updates; refuse to run.
      if (!env.TELEGRAM_WEBHOOK_SECRET || !env.TELEGRAM_BOT_TOKEN) {
        return new Response("bot not configured", { status: 500 });
      }
      if (!botInfo && env.BOT_INFO) botInfo = JSON.parse(env.BOT_INFO) as BotFullInfo;
      const bot = createBot(env, botInfo, { miniAppUrl: miniAppUrl(env, request.url) });
      if (!botInfo) {
        await bot.init();
        botInfo = bot.botInfo;
      }
      // Checks the X-Telegram-Bot-Api-Secret-Token header; 401 on mismatch.
      const handle = webhookCallback(bot, "cloudflare-mod", {
        secretToken: env.TELEGRAM_WEBHOOK_SECRET,
      });
      return handle(request);
    }

    if (url.pathname === "/admin/setup" && request.method === "POST") {
      return handleSetup(request, env);
    }

    if (url.pathname === "/ingest" && request.method === "POST") {
      return handleIngest(request, env);
    }

    if (url.pathname === "/" && request.method === "GET") {
      return new Response("ApplyFinders bot is running.");
    }

    return new Response("not found", { status: 404 });
  },

  // Cron Trigger (see wrangler.jsonc): send due digests, then tidy up.
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(runScheduled(env));
  },
} satisfies ExportedHandler<Env>;

export async function runScheduled(env: Env, now = new Date()) {
  if (!env.TELEGRAM_BOT_TOKEN) return;
  const api = telegramApi(env);
  const send: SendFn = async (chatId, html, keyboard) => {
    await api.sendMessage(chatId, html, {
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
      reply_markup: keyboard,
    });
  };
  const result = await sendDigests(env.DB, send, now);
  if (result.messages || result.blocked) console.log("digests", JSON.stringify(result));
  // Reminders share the run's message budget with digests.
  const reminders = await sendReminders(env.DB, send, now, MAX_MESSAGES_PER_RUN - result.messages);
  if (reminders.blocked.length) {
    await env.DB.prepare("UPDATE users SET paused = 1 WHERE chat_id IN (SELECT value FROM json_each(?))")
      .bind(JSON.stringify(reminders.blocked))
      .run();
  }
  // Once a day is plenty; the minute check keeps it to one of the 144 daily runs.
  if (now.getUTCHours() === 0 && now.getUTCMinutes() < 10) await cleanup(env.DB);
}
