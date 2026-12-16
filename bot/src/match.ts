// Decides whether one posting fits one profile. Pure: no database, no clock.
import type { Profile } from "./db";

export interface Posting {
  id?: number;
  source_id: string;
  external_id: string;
  url: string;
  title: string;
  institution: string | null;
  country: string | null;
  city: string | null;
  level: string[];
  fields: string[];
  keywords: string[];
  funded: boolean | null;
  deadline: string | null; // YYYY-MM-DD
  posted_at: string | null;
  description: string;
  fingerprint: string;
}

export interface MatchContext {
  /** Today's date, YYYY-MM-DD (UTC). */
  today: string;
}

export function matches(p: Profile, post: Posting, ctx: MatchContext): boolean {
  if (!post.level.some((l) => (p.levels as string[]).includes(l))) return false;

  if (p.countries.length && !(post.country && p.countries.includes(post.country))) return false;

  // "Funded only" drops postings that say they are self-funded. Unknown funding
  // stays: most funded ads don't use the exact words the classifier looks for.
  if (p.fundedOnly && post.funded === false) return false;

  if (post.deadline) {
    const days = daysBetween(ctx.today, post.deadline);
    if (days < p.minDaysToDeadline) return false;
  }

  const text = `${post.title}\n${post.description}\n${post.keywords.join("\n")}`.toLowerCase();
  if (p.excludeKeywords.some((k) => containsWord(text, k))) return false;

  if (!p.fields.length && !p.keywords.length) return true;
  return fieldsMatch(p.fields, post.fields) || p.keywords.some((k) => containsWord(text, k));
}

/**
 * Profile "cs" (whole area) matches posting "cs.ml"; profile "cs.ml" matches posting "cs.ml".
 * A posting tagged only with the area ("eng": no sub-field found, often from a
 * department name) reaches only whole-area profiles. Live data showed that letting
 * it reach every sub-field fan sends "fire safety" ads to energy researchers.
 */
export function fieldsMatch(profileFields: string[], postingFields: string[]): boolean {
  return postingFields.some((pf) => profileFields.includes(pf) || profileFields.includes(pf.split(".")[0]!));
}

/** Whole-word (or whole-phrase) match, case-insensitive; `text` must be lowercase. */
export function containsWord(text: string, word: string): boolean {
  const w = word.toLowerCase().trim();
  if (!w) return false;
  const escaped = w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^a-z0-9])${escaped}($|[^a-z0-9])`).test(text);
}

export function daysBetween(fromIso: string, toIso: string): number {
  const ms = Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`);
  return Math.round(ms / 86_400_000);
}
