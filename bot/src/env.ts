export interface Env {
  DB: D1Database;
  TELEGRAM_BOT_TOKEN: string;
  TELEGRAM_WEBHOOK_SECRET: string;
  INGEST_SECRET?: string;
  ADMIN_CHAT_IDS?: string;
  /** Enables POST /admin/setup when set (Authorization: Bearer <ADMIN_SECRET>). */
  ADMIN_SECRET?: string;
  /** Optional: send Telegram API calls elsewhere (tests point it at a closed port). */
  TELEGRAM_API_ROOT?: string;
  /** Optional JSON of getMe's result; saves one Telegram API call per cold start. */
  BOT_INFO?: string;
  /**
   * Optional Mini App address (e.g. "https://applyfinders-bot.<you>.workers.dev/app/").
   * When unset, it is derived from the request's origin.
   */
  MINI_APP_URL?: string;
}

/** The Mini App's address: MINI_APP_URL, else "<origin>/app/" of a request that reached this Worker. */
export function miniAppUrl(env: Pick<Env, "MINI_APP_URL">, requestUrl?: string): string | undefined {
  if (env.MINI_APP_URL) return env.MINI_APP_URL;
  if (!requestUrl) return undefined;
  const origin = new URL(requestUrl).origin;
  // Telegram only opens Mini Apps over HTTPS.
  return origin.startsWith("https://") ? `${origin}/app/` : undefined;
}
