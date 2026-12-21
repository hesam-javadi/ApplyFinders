// POST /admin/setup — registers the webhook, Persian commands and descriptions,
// and the Mini App menu button with Telegram, from Cloudflare's network. Useful
// where api.telegram.org is not reachable from your own computer. Protected by ADMIN_SECRET (Bearer token).
import type { Api } from "grammy";

import { telegramApi } from "./admin";
import { bearerMatches } from "./auth";
import { type Env, miniAppUrl } from "./env";
import { fa } from "./i18n/fa";

export async function handleSetup(request: Request, env: Env, api: Api = telegramApi(env)): Promise<Response> {
  if (!env.ADMIN_SECRET) return new Response("ADMIN_SECRET is not set", { status: 404 });
  if (!(await bearerMatches(request, env.ADMIN_SECRET))) {
    return new Response("unauthorized", { status: 401 });
  }

  const webhookUrl = `${new URL(request.url).origin}/telegram`;
  const report: string[] = [];

  const me = await api.getMe();
  report.push(`bot: @${me.username}`);
  await api.setWebhook(webhookUrl, {
    secret_token: env.TELEGRAM_WEBHOOK_SECRET,
    allowed_updates: ["message", "callback_query"],
    drop_pending_updates: true,
  });
  report.push(`webhook: ${webhookUrl}`);
  await api.setMyCommands(fa.commands);
  await api.setMyDescription(fa.botDescription);
  await api.setMyShortDescription(fa.botShortDescription);
  report.push("commands and descriptions: set (Persian)");
  const appUrl = miniAppUrl(env, request.url);
  if (appUrl) {
    // The button next to the chat input that opens the Mini App.
    await api.setChatMenuButton({
      menu_button: { type: "web_app", text: fa.miniApp.menuButton, web_app: { url: appUrl } },
    });
    report.push(`menu button: ${appUrl}`);
  }
  const info = await api.getWebhookInfo();
  if (info.last_error_message) report.push(`last webhook error: ${info.last_error_message}`);
  report.push("", "Optional BOT_INFO value (saves a getMe call per cold start):", JSON.stringify(me));

  return new Response(report.join("\n"), { headers: { "content-type": "text/plain; charset=utf-8" } });
}
