// One-time (and after any change) Telegram setup: webhook, Persian commands,
// descriptions and the Mini App menu button. Run with Node 23.6+ (types are stripped natively):
//
//   $env:TELEGRAM_BOT_TOKEN = "..."; $env:TELEGRAM_WEBHOOK_SECRET = "..."
//   $env:WORKER_URL = "https://applyfinders-bot.<you>.workers.dev"
//   npm run setup:telegram
//
// Prints the BOT_INFO value you can store as a Worker variable to skip getMe calls.
import { fa } from "../src/i18n/fa.ts";

const token = process.env.TELEGRAM_BOT_TOKEN;
const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
const workerUrl = process.env.WORKER_URL?.replace(/\/+$/, "");

if (!token || !secret || !workerUrl) {
  console.error("Set TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET and WORKER_URL first.");
  process.exit(1);
}
if (!/^[A-Za-z0-9_-]{16,256}$/.test(secret)) {
  console.error("TELEGRAM_WEBHOOK_SECRET must be 16-256 characters of A-Z, a-z, 0-9, _ or -.");
  process.exit(1);
}

async function call(method: string, body: Record<string, unknown> = {}) {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = (await res.json()) as { ok: boolean; result?: unknown; description?: string };
  if (!json.ok) throw new Error(`${method} failed: ${json.description}`);
  console.log(`✓ ${method}`);
  return json.result;
}

const me = await call("getMe");
await call("setWebhook", {
  url: `${workerUrl}/telegram`,
  secret_token: secret,
  allowed_updates: ["message", "callback_query"],
  drop_pending_updates: true,
});
await call("setMyCommands", { commands: fa.commands });
await call("setMyDescription", { description: fa.botDescription });
await call("setMyShortDescription", { short_description: fa.botShortDescription });
await call("setChatMenuButton", {
  menu_button: {
    type: "web_app",
    text: fa.miniApp.menuButton,
    web_app: { url: process.env.MINI_APP_URL ?? `${workerUrl}/app/` },
  },
});
const info = (await call("getWebhookInfo")) as { url: string; last_error_message?: string };

console.log(`\nWebhook: ${info.url}`);
if (info.last_error_message) console.log(`Last webhook error: ${info.last_error_message}`);
console.log("\nOptional: store this as the BOT_INFO variable (npx wrangler secret put BOT_INFO):");
console.log(JSON.stringify(me));
