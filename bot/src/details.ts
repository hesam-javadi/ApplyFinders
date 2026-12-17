// The ℹ️ "details" message: everything we know about one posting, in Persian
// labels around the posting's original-language text.
import { InlineKeyboard } from "grammy";

import { levelName } from "./data/levels";
import { cut, deadlineLine, formatCountries, fundedText, parseDetails } from "./digest";
import { escapeAttr, escapeHtml, fa, joinFa } from "./i18n/fa";
import type { DetailKey } from "./match";
import type { DigestItem } from "./digest";

export const MAX_DETAILS_MESSAGE = 3900;
const MIN_SECTION = 20;

const ORDER: Exclude<DetailKey, "deadline_note">[] = [
  "funding",
  "tuition",
  "requirements",
  "language",
  "eligibility",
  "how_to_apply",
  "start",
  "duration",
];

export function buildDetails(item: DigestItem, today: string): { text: string; keyboard?: InlineKeyboard } {
  const details = parseDetails(item.details);
  const levels: string[] = Array.isArray(item.level) ? item.level : safeList(item.level);
  const where = [item.institution ? `🏛 ${escapeHtml(cut(item.institution, 90))}` : "", formatCountries(item)].filter(
    Boolean,
  );
  const head = [
    `<a href="${escapeAttr(item.url)}"><b>${escapeHtml(cut(item.title, 160))}</b></a>`,
    ...(where.length ? [where.join(" · ")] : []),
    `🎓 ${joinFa(levels.map(levelName))} · ${fundedText(item)}`,
    deadlineLine(item, details, today),
  ].join("\n");
  const link = `<a href="${escapeAttr(item.url)}">${fa.details.link}</a>`;

  const sections = ORDER.flatMap((key) => (details[key] ? [{ key, text: details[key]! }] : []));
  const render = () => {
    const body = sections.map((s) => `<b>${fa.details.sections[s.key]}</b>\n${escapeHtml(s.text)}`);
    const tail = sections.length ? [fa.details.note, link] : [fa.details.none, link];
    return [head, ...body, ...tail].join("\n\n");
  };

  let text = render();
  while (text.length > MAX_DETAILS_MESSAGE) {
    const longest = sections.reduce((a, b) => (b.text.length > a.text.length ? b : a), sections[0]!);
    if (!longest || longest.text.length <= MIN_SECTION) break;
    const over = text.length - MAX_DETAILS_MESSAGE;
    longest.text = cut(longest.text, Math.max(MIN_SECTION, longest.text.length - over));
    text = render();
  }

  const keyboard = item.id !== undefined ? new InlineKeyboard().text(fa.details.save, `sv:${item.id}`) : undefined;
  return { text, keyboard };
}

function safeList(raw: string): string[] {
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}
