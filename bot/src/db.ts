import { rebuildQueue } from "./backfill";
import type { Level } from "./data/levels";

export type Step =
  | "levels"
  | "fields"
  | "keywords"
  | "exclude"
  | "countries"
  | "funding"
  | "frequency"
  | "done";

export type DigestMode = "instant" | "daily" | "weekly";

export interface User {
  chatId: number;
  step: Step;
  /** True while the user edits one section from /profile instead of onboarding. */
  editing: boolean;
  onboarded: boolean;
  paused: boolean;
  digestMode: DigestMode;
}

export interface Profile {
  levels: Level[];
  fields: string[];
  keywords: string[];
  excludeKeywords: string[];
  countries: string[];
  fundedOnly: boolean;
  minDaysToDeadline: number;
}

export const emptyProfile = (): Profile => ({
  levels: [],
  fields: [],
  keywords: [],
  excludeKeywords: [],
  countries: [],
  fundedOnly: false,
  minDaysToDeadline: 7,
});

const EDIT_PREFIX = "edit:";

interface UserRow {
  chat_id: number;
  step: string;
  onboarded: number;
  paused: number;
  digest_mode: string;
}

interface ProfileRow {
  levels: string;
  fields: string;
  keywords: string;
  exclude_keywords: string;
  countries: string;
  funded_only: number;
  min_days_to_deadline: number;
}

export class Store {
  constructor(private readonly db: D1Database) {}

  async getUser(chatId: number): Promise<User | null> {
    const row = await this.db
      .prepare("SELECT chat_id, step, onboarded, paused, digest_mode FROM users WHERE chat_id = ?")
      .bind(chatId)
      .first<UserRow>();
    if (!row) return null;
    const editing = row.step.startsWith(EDIT_PREFIX);
    return {
      chatId: row.chat_id,
      step: (editing ? row.step.slice(EDIT_PREFIX.length) : row.step) as Step,
      editing,
      onboarded: row.onboarded === 1,
      paused: row.paused === 1,
      digestMode: row.digest_mode as DigestMode,
    };
  }

  /** Creates the user and an empty profile if they don't exist yet. */
  async ensureUser(chatId: number): Promise<User> {
    await this.db.batch([
      this.db.prepare("INSERT OR IGNORE INTO users (chat_id) VALUES (?)").bind(chatId),
      this.db.prepare("INSERT OR IGNORE INTO profiles (chat_id) VALUES (?)").bind(chatId),
    ]);
    return (await this.getUser(chatId))!;
  }

  async setStep(chatId: number, step: Step, editing = false): Promise<void> {
    await this.db
      .prepare("UPDATE users SET step = ?, updated_at = datetime('now') WHERE chat_id = ?")
      .bind(editing ? EDIT_PREFIX + step : step, chatId)
      .run();
  }

  async finishOnboarding(chatId: number): Promise<void> {
    await this.db
      .prepare(
        "UPDATE users SET step = 'done', onboarded = 1, updated_at = datetime('now') WHERE chat_id = ?",
      )
      .bind(chatId)
      .run();
  }

  async setPaused(chatId: number, paused: boolean): Promise<void> {
    await this.db
      .prepare("UPDATE users SET paused = ?, updated_at = datetime('now') WHERE chat_id = ?")
      .bind(paused ? 1 : 0, chatId)
      .run();
  }

  async setDigestMode(chatId: number, mode: DigestMode): Promise<void> {
    await this.db
      .prepare("UPDATE users SET digest_mode = ?, updated_at = datetime('now') WHERE chat_id = ?")
      .bind(mode, chatId)
      .run();
  }

  async getProfile(chatId: number): Promise<Profile> {
    const row = await this.db
      .prepare(
        `SELECT levels, fields, keywords, exclude_keywords, countries, funded_only, min_days_to_deadline
         FROM profiles WHERE chat_id = ?`,
      )
      .bind(chatId)
      .first<ProfileRow>();
    if (!row) return emptyProfile();
    return {
      levels: JSON.parse(row.levels),
      fields: JSON.parse(row.fields),
      keywords: JSON.parse(row.keywords),
      excludeKeywords: JSON.parse(row.exclude_keywords),
      countries: JSON.parse(row.countries),
      fundedOnly: row.funded_only === 1,
      minDaysToDeadline: row.min_days_to_deadline,
    };
  }

  async saveProfile(chatId: number, p: Profile): Promise<void> {
    await this.db
      .prepare(
        `UPDATE profiles SET levels = ?, fields = ?, keywords = ?, exclude_keywords = ?,
           countries = ?, funded_only = ?, min_days_to_deadline = ?
         WHERE chat_id = ?`,
      )
      .bind(
        JSON.stringify(p.levels),
        JSON.stringify(p.fields),
        JSON.stringify(p.keywords),
        JSON.stringify(p.excludeKeywords),
        JSON.stringify(p.countries),
        p.fundedOnly ? 1 : 0,
        p.minDaysToDeadline,
        chatId,
      )
      .run();
  }

  /** Re-matches stored postings against this profile; returns how many are queued. */
  async rebuildQueue(chatId: number, p: Profile, today = new Date().toISOString().slice(0, 10)) {
    return rebuildQueue(this.db, chatId, p, today);
  }

  /** /stop: removes everything stored about this chat. */
  async deleteUser(chatId: number): Promise<void> {
    await this.db.batch(
      ["queue", "sent_log", "saved", "profiles", "users"].map((table) =>
        this.db.prepare(`DELETE FROM ${table} WHERE chat_id = ?`).bind(chatId),
      ),
    );
  }

  async countUsers(): Promise<{ total: number; active: number }> {
    const row = await this.db
      .prepare(
        "SELECT COUNT(*) AS total, SUM(CASE WHEN onboarded = 1 AND paused = 0 THEN 1 ELSE 0 END) AS active FROM users",
      )
      .first<{ total: number; active: number | null }>();
    return { total: row?.total ?? 0, active: row?.active ?? 0 };
  }
}
