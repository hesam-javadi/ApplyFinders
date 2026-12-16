// Admin-only features: source health report, failure alerts, suggestions inbox.
import { Api } from "grammy";

import type { Env } from "./env";
import { escapeHtml, fa, faNum } from "./i18n/fa";

/** Alert when a source has failed this many runs in a row (once, not every run). */
export const ALERT_AFTER_FAILURES = 3;

export function adminIds(env: Pick<Env, "ADMIN_CHAT_IDS">): number[] {
  return (env.ADMIN_CHAT_IDS ?? "")
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n !== 0);
}

/** Telegram API client; TELEGRAM_API_ROOT lets tests and local dev point it elsewhere. */
export function telegramApi(env: Pick<Env, "TELEGRAM_BOT_TOKEN" | "TELEGRAM_API_ROOT">): Api {
  return new Api(env.TELEGRAM_BOT_TOKEN, env.TELEGRAM_API_ROOT ? { apiRoot: env.TELEGRAM_API_ROOT } : undefined);
}

export async function notifyAdmins(env: Env, html: string, api = telegramApi(env)) {
  for (const id of adminIds(env)) {
    try {
      await api.sendMessage(id, html, { parse_mode: "HTML", link_preview_options: { is_disabled: true } });
    } catch (e) {
      console.error("admin notify failed", id, e);
    }
  }
}

interface HealthRow {
  source_id: string;
  last_ok_at: string | null;
  last_error: string | null;
  items_last_run: number;
  consecutive_failures: number;
}

export async function sourcesReport(db: D1Database): Promise<string> {
  const { results } = await db.prepare("SELECT * FROM sources_health ORDER BY source_id").all<HealthRow>();
  if (!results.length) return fa.admin.sourcesEmpty;
  const lines = results.map((r) =>
    r.consecutive_failures
      ? `❌ <b>${escapeHtml(r.source_id)}</b>: ${faNum(r.consecutive_failures)} ${fa.admin.failures}\n` +
        `   <code>${escapeHtml((r.last_error ?? "").slice(0, 150))}</code>`
      : `✅ <b>${escapeHtml(r.source_id)}</b>: ${faNum(r.items_last_run)} ${fa.admin.newItems} · ${r.last_ok_at ?? ""} UTC`,
  );
  return [fa.admin.sourcesTitle, ...lines].join("\n");
}

/** Sources that just reached the alert threshold among those reported now. */
export async function newlyFailing(db: D1Database, sourceIds: string[]): Promise<HealthRow[]> {
  if (!sourceIds.length) return [];
  const { results } = await db
    .prepare(
      `SELECT * FROM sources_health
       WHERE consecutive_failures = ?1 AND source_id IN (SELECT value FROM json_each(?2))`,
    )
    .bind(ALERT_AFTER_FAILURES, JSON.stringify(sourceIds))
    .all<HealthRow>();
  return results;
}

export async function saveSuggestion(db: D1Database, chatId: number, text: string): Promise<void> {
  await db.prepare("INSERT INTO suggestions (chat_id, text) VALUES (?, ?)").bind(chatId, text.slice(0, 1000)).run();
}

export async function feedbackStats(db: D1Database) {
  const row = await db
    .prepare(
      `SELECT (SELECT COUNT(*) FROM saved) AS saved,
              (SELECT COUNT(*) FROM feedback WHERE kind = 'not_relevant') AS not_relevant,
              (SELECT COUNT(*) FROM suggestions) AS suggestions,
              (SELECT COUNT(*) FROM postings) AS postings`,
    )
    .first<{ saved: number; not_relevant: number; suggestions: number; postings: number }>();
  return row ?? { saved: 0, not_relevant: 0, suggestions: 0, postings: 0 };
}
