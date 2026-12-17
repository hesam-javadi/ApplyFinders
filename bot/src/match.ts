// Decides whether one posting fits one profile. Pure: no database, no clock.
import { EUROPEAN_COUNTRIES } from "./data/countries";
import type { Profile } from "./db";

/** In Posting.countries: "several European countries, not known which". */
export const EUROPE = "EU";

export const DETAIL_KEYS = [
  "funding",
  "tuition",
  "requirements",
  "language",
  "eligibility",
  "how_to_apply",
  "start",
  "duration",
  "deadline_note",
] as const;
export type DetailKey = (typeof DETAIL_KEYS)[number];
export type Details = Partial<Record<DetailKey, string>>;

export interface Posting {
  id?: number;
  source_id: string;
  external_id: string;
  url: string;
  title: string;
  institution: string | null;
  country: string | null;
  /** All countries it runs in; may contain EUROPE. Empty: use `country`. */
  countries: string[];
  city: string | null;
  level: string[];
  fields: string[];
  keywords: string[];
  funded: boolean | null;
  deadline: string | null; // YYYY-MM-DD
  posted_at: string | null;
  description: string;
  fingerprint: string;
  details?: Details;
}

export interface MatchContext {
  /** Today's date, YYYY-MM-DD (UTC). */
  today: string;
}

export function matches(p: Profile, post: Posting, ctx: MatchContext): boolean {
  if (!post.level.some((l) => (p.levels as string[]).includes(l))) return false;

  if (p.countries.length && !countriesMatch(p.countries, postingCountries(post))) return false;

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
  if (postingFields.includes("all")) return true; // e.g. a scholarship open to every field
  return postingFields.some((pf) => profileFields.includes(pf) || profileFields.includes(pf.split(".")[0]!));
}

export function postingCountries(post: Pick<Posting, "country" | "countries">): string[] {
  if (post.countries.length) return post.countries;
  return post.country ? [post.country] : [];
}

/** Any overlap; EUROPE matches anyone who picked a European country. */
export function countriesMatch(profileCountries: string[], postingCountries: string[]): boolean {
  return postingCountries.some((c) =>
    c === EUROPE ? profileCountries.some((pc) => EUROPEAN_COUNTRIES.has(pc)) : profileCountries.includes(c),
  );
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
