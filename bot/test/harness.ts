// Drives the real bot with fake Telegram updates and records its API calls,
// so nothing is sent to Telegram during tests.
import { env } from "cloudflare:test";
import type { BotFullInfo } from "grammy/types";

import { type BotOptions, createBot } from "../src/bot";

export interface ApiCall {
  method: string;
  payload: Record<string, any>;
}

let updateId = 1;

export function makeHarness(chatId = 111, options: BotOptions = {}) {
  const bot = createBot(env, JSON.parse(env.BOT_INFO!) as BotFullInfo, options);
  const calls: ApiCall[] = [];
  bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload: payload as Record<string, any> });
    const result =
      method === "sendMessage"
        ? { message_id: calls.length, date: 0, chat: { id: chatId, type: "private" }, text: "" }
        : true;
    return { ok: true, result } as any;
  });

  const from = { id: chatId, is_bot: false, first_name: "Test" };
  const chat = { id: chatId, type: "private" as const, first_name: "Test" };

  return {
    bot,
    calls,
    /** Send a text message (commands get a bot_command entity like real clients). */
    async say(text: string) {
      calls.length = 0;
      const cmd = text.startsWith("/") ? text.split(" ")[0]!.length : 0;
      await bot.handleUpdate({
        update_id: updateId++,
        message: {
          message_id: updateId,
          date: 0,
          chat,
          from,
          text,
          ...(cmd ? { entities: [{ type: "bot_command", offset: 0, length: cmd }] } : {}),
        },
      } as any);
      return calls;
    },
    /** Press an inline button. */
    async tap(data: string) {
      calls.length = 0;
      await bot.handleUpdate({
        update_id: updateId++,
        callback_query: {
          id: String(updateId),
          from,
          chat_instance: "ci",
          data,
          message: { message_id: 1, date: 0, chat, text: "previous screen" },
        },
      } as any);
      return calls;
    },
  };
}

/** Text of the last message the bot sent or edited. */
export function lastText(calls: ApiCall[]): string {
  const c = [...calls].reverse().find((x) => x.method === "sendMessage" || x.method === "editMessageText");
  return c?.payload.text ?? "";
}

/** Callback data of every button in the last keyboard the bot showed. */
export function lastButtons(calls: ApiCall[]): string[] {
  const c = [...calls].reverse().find((x) => x.payload.reply_markup);
  const rows: { callback_data: string }[][] = c?.payload.reply_markup?.inline_keyboard ?? [];
  return rows.flat().map((b) => b.callback_data);
}

export function alerts(calls: ApiCall[]): string[] {
  return calls
    .filter((c) => c.method === "answerCallbackQuery" && c.payload.show_alert)
    .map((c) => c.payload.text);
}
