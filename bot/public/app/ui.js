// DOM helpers, Persian formatting and the posting card shared by every list.
// Server text is only ever set with textContent (never innerHTML).
import { api } from "./api.js";
import { haptic } from "./tg.js";
import { faDigits } from "./rules.js";
import { icon } from "./icons.js";

export { icon };

/** h("div.card", {onclick}, child, "text") */
export function h(tag, attrs, ...children) {
  const [name, ...classes] = tag.split(".");
  const el = document.createElement(name || "div");
  if (classes.length) el.className = classes.join(" ");
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className += ` ${v}`;
    else if (k in el && k !== "list" && typeof v !== "string") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : String(c));
  }
  return el;
}

export const faNum = faDigits;

/**
 * A country's flag as a bundled image (flags/<ISO code>.svg, "EU" included).
 * Not the emoji: Windows has no flag emoji and shows the letters "DE" instead.
 * Decorative, since the country's name is always next to it.
 */
export function flagIcon(code) {
  return h("img.flag", {
    src: `flags/${encodeURIComponent(code)}.svg`,
    alt: "",
    loading: "lazy",
    onerror: (ev) => ev.target.remove(),
  });
}

// --- shared state ------------------------------------------------------------

export const state = {
  /** Set from /api/bootstrap. */
  taxonomy: null,
  user: null,
  profile: null,
  counts: { saved: 0, latest: 0 },
};

const listeners = new Map();
export function on(event, fn) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event).add(fn);
}
export function off(event, fn) {
  listeners.get(event)?.delete(fn);
}
export function emit(event, ...args) {
  for (const fn of listeners.get(event) ?? []) fn(...args);
}

export const levelName = (code) => state.taxonomy?.levels.find((l) => l.code === code)?.fa ?? code;

// --- dates -------------------------------------------------------------------

const persianDate = new Intl.DateTimeFormat("fa-IR-u-ca-persian-nu-arabext", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Same as the bot's faDeadline: "۱۱ بهمن ۱۴۰۵ (31 Jan 2027)", as [persian, gregorian]. */
export function faDeadline(iso) {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return [iso, ""];
  return [persianDate.format(d), `${d.getUTCDate()} ${MONTHS_EN[d.getUTCMonth()]} ${d.getUTCFullYear()}`];
}

/** Whole days from today (UTC, like the bot) to the deadline. */
export function daysLeft(iso) {
  const today = new Date().toISOString().slice(0, 10);
  return Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
}

/** The Persian date, e.g. "۲ دی ۱۴۰۵". */
export function shortDeadline(iso) {
  return faDeadline(iso)[0];
}

/**
 * Deadline urgency, used for colour and wording everywhere:
 * past | today | urgent (≤ 7 days) | soon (≤ 30) | later | none.
 */
export function urgency(iso) {
  if (!iso) return "none";
  const n = daysLeft(iso);
  if (n < 0) return "past";
  if (n === 0) return "today";
  if (n <= 7) return "urgent";
  if (n <= 30) return "soon";
  return "later";
}

export function daysLeftText(iso) {
  const n = daysLeft(iso);
  if (n < 0) return "مهلت گذشته";
  if (n === 0) return "امروز آخرین روز";
  if (n === 1) return "فردا آخرین روز";
  return `${faNum(n)} روز مانده`;
}

/** Compact deadline badge for cards. */
export function dueBadge(iso) {
  const u = urgency(iso);
  if (u === "none") return h("span.due.none", null, icon("clock", "sm"), "مهلت در صفحهٔ آگهی");
  return h(
    `span.due.${u}`,
    null,
    icon(u === "past" ? "clock" : "hourglass", "sm"),
    h("b", null, daysLeftText(iso)),
    h("span.due-date", null, shortDeadline(iso)),
  );
}

/** Full deadline block for the details view (Persian + Gregorian date). */
export function deadlineBlock(iso, note) {
  const u = urgency(iso);
  const [fa, en] = iso ? faDeadline(iso) : ["", ""];
  return h(
    `div.deadline-block.${u}`,
    null,
    h("span.deadline-icon", null, icon(u === "past" || u === "none" ? "clock" : "hourglass")),
    h(
      "div.deadline-text",
      null,
      h("span.deadline-label", null, "مهلت درخواست"),
      iso
        ? h("b.deadline-main", null, fa, en ? h("bdi.deadline-en", { dir: "ltr" }, en) : null)
        : h("b.deadline-main", null, "در صفحهٔ آگهی"),
      note ? h("span.deadline-note", null, h("bdi", { dir: "auto" }, note)) : null,
    ),
    iso ? h("span.deadline-left", null, daysLeftText(iso)) : null,
  );
}

export function fundedText(funded) {
  if (funded === true) return "دارای بودجه";
  if (funded === false) return "بدون بودجه";
  return "بودجه نامشخص";
}

// --- toast -------------------------------------------------------------------

let toastTimer;
export function toast(message, iconName = null) {
  const el = document.getElementById("toast");
  el.replaceChildren(...(iconName ? [icon(iconName, "sm")] : []), h("span", null, message));
  el.hidden = false;
  el.classList.remove("show");
  void el.offsetWidth;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), Math.min(6000, 2200 + message.length * 30));
}

// --- save toggle ---------------------------------------------------------------

/** Saves or unsaves, keeps every card of the same posting in sync. */
export async function toggleSave(id, saved) {
  const want = !saved;
  emit("saved", id, want);
  haptic.selection();
  try {
    if (want) await api.save(id);
    else await api.unsave(id);
    state.counts.saved += want ? 1 : -1;
    emit("counts");
    toast(want ? "به ذخیره‌ها اضافه شد" : "از ذخیره‌ها حذف شد", want ? "bookmark" : null);
  } catch (e) {
    emit("saved", id, saved);
    if (e.kind === "not_found") emit("gone", id);
    toast(e.message);
  }
}

export function saveButton(item, withLabel = false) {
  const btn = h(`button.save-btn${withLabel ? ".labelled" : ""}`, { type: "button", "data-save-id": item.id });
  const label = withLabel ? h("span") : null;
  btn.append(icon("bookmark"), ...(label ? [label] : []));
  const paint = (saved) => {
    item.saved = saved;
    btn.classList.toggle("on", saved);
    btn.setAttribute("aria-pressed", String(saved));
    btn.setAttribute("aria-label", saved ? "حذف از ذخیره‌ها" : "ذخیره");
    if (label) label.textContent = saved ? "ذخیره شده" : "ذخیره";
  };
  paint(item.saved);
  btn.addEventListener("click", (ev) => {
    ev.stopPropagation();
    btn.classList.remove("pop");
    void btn.offsetWidth; // restart the little "pop" animation
    btn.classList.add("pop");
    toggleSave(item.id, item.saved);
  });
  btn._paint = paint;
  return btn;
}

on("saved", (id, saved) => {
  for (const btn of document.querySelectorAll(`[data-save-id="${Number(id)}"]`)) btn._paint?.(saved);
});
on("gone", (id) => {
  for (const el of document.querySelectorAll(`[data-item-id="${Number(id)}"]`)) el.remove();
});

// --- posting card ----------------------------------------------------------------

const MAX_COUNTRIES = 3;

/** [flag] آلمان، [flag] هلند +۱, or null with no single countries. */
export function countriesLine(item) {
  if (!item.countries.length) return null;
  const shown = item.countries.slice(0, MAX_COUNTRIES);
  const parts = shown.flatMap((c, i) => [i ? "، " : null, flagIcon(c.code), c.fa]);
  if (item.countries.length > MAX_COUNTRIES) parts.push(` +${faNum(item.countries.length - MAX_COUNTRIES)}`);
  return parts;
}

const severalEuropean = () => [flagIcon("EU"), "چند کشور اروپایی"];

export function metaChips(item) {
  const fundedClass = item.funded === true ? ".good" : item.funded === false ? ".muted" : ".unknown";
  return h(
    "div.chips",
    null,
    item.levels.map((l) => h("span.chip", null, levelName(l))),
    h(`span.chip${fundedClass}`, null, item.funded === true ? "💶 " : "", fundedText(item.funded)),
    // With no single countries the "several European countries" note is already the card's place line.
    item.severalEuropean && item.countries.length ? h("span.chip.eu", null, severalEuropean()) : null,
  );
}

export function card(item, onOpen) {
  const where = countriesLine(item);
  return h(
    "article.card",
    { "data-item-id": item.id },
    h(
      "button.card-main",
      { type: "button", onclick: () => onOpen(item) },
      // Always present: it keeps the title clear of the save button in the corner.
      h("span.card-where", null, where ?? (item.severalEuropean ? severalEuropean() : null)),
      h("span.card-title", { dir: "auto" }, item.title),
      item.institution ? h("span.card-inst", { dir: "auto" }, item.institution) : null,
      metaChips(item),
      h("span.card-foot", null, dueBadge(item.deadline)),
    ),
    saveButton(item),
  );
}

// --- states ------------------------------------------------------------------

export const spinner = () => h("div.loading", { role: "status", "aria-label": "در حال بارگذاری" }, h("span.spin"));

/** Placeholder cards while a list loads. */
export function skeleton(n = 3) {
  return h(
    "div.list",
    { role: "status", "aria-label": "در حال بارگذاری" },
    Array.from({ length: n }, () =>
      h(
        "div.card.skel",
        { "aria-hidden": "true" },
        h("span.bar.w30"),
        h("span.bar.w90.tall"),
        h("span.bar.w60"),
        h("span.bar.w45"),
      ),
    ),
  );
}

export function empty(text, action, iconName = "search", title = null) {
  return h(
    "div.empty",
    null,
    h("span.empty-icon", null, icon(iconName, "lg")),
    title ? h("h2.empty-title", null, title) : null,
    h("p", null, text),
    action ? h("button.btn.btn-primary", { type: "button", onclick: action.onClick }, action.text) : null,
  );
}

export function errorBox(e, retry) {
  return h(
    "div.empty.error",
    { role: "alert" },
    h("span.empty-icon", null, icon("alert", "lg")),
    h("p", null, e?.message || "مشکلی پیش آمد."),
    retry && e?.kind !== "unauthorized" ? h("button.btn", { type: "button", onclick: retry }, "تلاش دوباره") : null,
  );
}
