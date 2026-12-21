// Builds the text + inline keyboard for each step. Pure functions: easy to test.
import { InlineKeyboard } from "grammy";

import { EUROPE_REGIONS, REGIONS, countryName } from "./data/countries";
import { FIELD_AREAS, type Group } from "./data/fields";
import { LEVELS, levelName } from "./data/levels";
import type { DigestMode, Profile, User } from "./db";
import { escapeHtml, fa, faNum, joinFa } from "./i18n/fa";

export interface Screen {
  text: string;
  keyboard: InlineKeyboard;
}

const mark = (on: boolean, label: string) => (on ? `✅ ${label}` : label);

/** Keyboard that starts with the Mini App button when its URL is known. */
function withMiniApp(miniAppUrl?: string): InlineKeyboard {
  const kb = new InlineKeyboard();
  return miniAppUrl ? kb.webApp(fa.miniApp.openButton, miniAppUrl).row() : kb;
}

export function welcomeScreen(miniAppUrl?: string): Screen {
  return {
    text: fa.welcome,
    keyboard: withMiniApp(miniAppUrl).text(fa.btn.start, "go").row().text(fa.explore.btn.open, "x"),
  };
}

export function levelsScreen(p: Profile): Screen {
  const kb = new InlineKeyboard();
  LEVELS.forEach((l, i) => {
    kb.text(mark(p.levels.includes(l.code), l.fa), `lv:${l.code}`);
    if (i % 2 === 1) kb.row();
  });
  kb.row().text(fa.btn.next, "lv!");
  return { text: fa.levelsPrompt, keyboard: kb };
}

// --- grouped pickers (fields by area, countries by region) -------------------

function groupBadge(group: Group, selected: string[]): string {
  if (selected.includes(group.code)) return `✅ ${group.fa}`;
  const n = group.items.filter((i) => selected.includes(i.code)).length;
  return n ? `${group.fa} (${faNum(n)})` : group.fa;
}

function groupsKeyboard(groups: Group[], selected: string[], open: string): InlineKeyboard {
  const kb = new InlineKeyboard();
  groups.forEach((g, i) => {
    kb.text(groupBadge(g, selected), `${open}:${g.code}`);
    if (i % 2 === 1) kb.row();
  });
  return kb.row();
}

export function fieldsScreen(p: Profile): Screen {
  const kb = groupsKeyboard(FIELD_AREAS, p.fields, "fa").text(fa.btn.next, "f!");
  return { text: fa.fieldsPrompt, keyboard: kb };
}

export function areaScreen(p: Profile, areaCode: string): Screen {
  const area = FIELD_AREAS.find((a) => a.code === areaCode) ?? FIELD_AREAS[0]!;
  const whole = p.fields.includes(area.code);
  const kb = new InlineKeyboard().text(mark(whole, fa.btn.wholeArea), `fw:${area.code}`).row();
  for (const item of area.items) {
    kb.text(mark(whole || p.fields.includes(item.code), item.fa), `ft:${item.code}`).row();
  }
  kb.text(fa.btn.back, "f<");
  return { text: fa.areaPrompt(area.fa), keyboard: kb };
}

export function keywordsScreen(p: Profile, editing: boolean): Screen {
  const kb = new InlineKeyboard();
  if (p.keywords.length) kb.text(fa.btn.clear, "kw0").row();
  kb.text(editing || p.keywords.length ? fa.btn.keep : fa.btn.skip, "kw-");
  return { text: fa.keywordsPrompt(p.keywords), keyboard: kb };
}

export function excludeScreen(p: Profile, editing: boolean): Screen {
  const kb = new InlineKeyboard();
  if (p.excludeKeywords.length) kb.text(fa.btn.clear, "ex0").row();
  kb.text(editing || p.excludeKeywords.length ? fa.btn.keep : fa.btn.skip, "ex-");
  return { text: fa.excludePrompt(p.excludeKeywords), keyboard: kb };
}

export function countriesScreen(p: Profile): Screen {
  const regionSel = selectedRegions(p.countries);
  const kb = groupsKeyboard(REGIONS, [...p.countries, ...regionSel], "rg");
  const allEurope = EUROPE_REGIONS.every((r) => regionSel.includes(r));
  kb.text(mark(allEurope, fa.btn.allEurope), "ceu")
    .text(mark(p.countries.length === 0, fa.btn.anywhere), "c*")
    .row()
    .text(fa.btn.next, "c!");
  return { text: fa.countriesPrompt, keyboard: kb };
}

export function regionScreen(p: Profile, regionCode: string): Screen {
  const region = REGIONS.find((r) => r.code === regionCode) ?? REGIONS[0]!;
  const whole = region.items.every((c) => p.countries.includes(c.code));
  const kb = new InlineKeyboard().text(mark(whole, fa.btn.wholeRegion), `rw:${region.code}`).row();
  region.items.forEach((c, i) => {
    kb.text(mark(p.countries.includes(c.code), c.fa), `ct:${region.code}:${c.code}`);
    if (i % 2 === 1) kb.row();
  });
  kb.row().text(fa.btn.back, "r<");
  return { text: fa.regionPrompt(region.fa), keyboard: kb };
}

/** `current` is given when editing from /profile, so the present choice is ticked. */
export function fundingScreen(current?: boolean): Screen {
  const kb = new InlineKeyboard()
    .text(mark(current === true, fa.btn.fundedOnly), "fu:1")
    .row()
    .text(mark(current === false, fa.btn.anyFunding), "fu:0");
  return { text: fa.fundingPrompt, keyboard: kb };
}

export function frequencyScreen(current?: DigestMode): Screen {
  const kb = new InlineKeyboard()
    .text(mark(current === "instant", fa.btn.instant), "fq:instant")
    .row()
    .text(mark(current === "daily", fa.btn.daily), "fq:daily")
    .row()
    .text(mark(current === "weekly", fa.btn.weekly), "fq:weekly");
  return { text: fa.frequencyPrompt, keyboard: kb };
}

export function profileScreen(user: User, p: Profile, header?: string, miniAppUrl?: string): Screen {
  const text = (header ? `${header}\n\n` : "") + profileSummary(user, p);
  const b = fa.btn;
  const kb = withMiniApp(miniAppUrl)
    .text(b.editLevels, "ed:levels")
    .text(b.editFields, "ed:fields")
    .row()
    .text(b.editKeywords, "ed:keywords")
    .text(b.editExclude, "ed:exclude")
    .row()
    .text(b.editCountries, "ed:countries")
    .text(b.editFunding, "ed:funding")
    .row()
    .text(b.editFrequency, "ed:frequency")
    .text(user.paused ? b.resume : b.pause, "pz")
    .row()
    .text(fa.explore.btn.open, "x");
  return { text, keyboard: kb };
}

export function stopConfirmScreen(): Screen {
  const kb = new InlineKeyboard().text(fa.btn.stopYes, "st:y").row().text(fa.btn.stopNo, "st:n");
  return { text: fa.stopConfirm, keyboard: kb };
}

// --- summary -----------------------------------------------------------------

export function profileSummary(user: Pick<User, "paused" | "digestMode">, p: Profile): string {
  const P = fa.profile;
  const line = (label: string, value: string) => `${label}: ${value}`;
  const list = (items: string[]) => (items.length ? joinFa(items) : P.none);
  const code = (items: string[]) =>
    items.length ? `<code>${escapeHtml(items.join(", "))}</code>` : P.none;

  return [
    P.title,
    "",
    line(P.levels, list(p.levels.map(levelName))),
    line(P.fields, list(fieldNames(p.fields))),
    line(P.keywords, code(p.keywords)),
    line(P.exclude, code(p.excludeKeywords)),
    line(P.countries, p.countries.length ? list(countryNames(p.countries)) : P.anywhere),
    line(P.funding, p.fundedOnly ? P.fundedOnly : P.anyFunding),
    line(P.frequency, fa.frequency[user.digestMode as DigestMode]),
    line(P.status, user.paused ? P.pausedStatus : P.active),
  ].join("\n");
}

function fieldNames(codes: string[]): string[] {
  const out: string[] = [];
  for (const area of FIELD_AREAS) {
    if (codes.includes(area.code)) out.push(fa.profile.wholeArea(area.fa));
    else for (const item of area.items) if (codes.includes(item.code)) out.push(item.fa);
  }
  return out;
}

/** Whole regions collapse to the region name; other countries are listed. */
function countryNames(codes: string[]): string[] {
  const out: string[] = [];
  const covered = new Set<string>();
  for (const region of REGIONS) {
    if (region.items.every((c) => codes.includes(c.code))) {
      out.push(region.fa);
      region.items.forEach((c) => covered.add(c.code));
    }
  }
  for (const c of codes) if (!covered.has(c)) out.push(countryName(c));
  return out;
}

/** Regions whose countries are all selected. */
export function selectedRegions(countries: string[]): string[] {
  return REGIONS.filter((r) => r.items.every((c) => countries.includes(c.code))).map((r) => r.code);
}
