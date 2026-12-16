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
}
