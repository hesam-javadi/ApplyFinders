// DOM helpers, Persian formatting and the posting card shared by every list.
// Server text is only ever set with textContent (never innerHTML).
import { api } from "./api.js";
import { haptic } from "./tg.js";
import { faDigits } from "./rules.js";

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

/** The deadline line; the Gregorian date is isolated so it doesn't scramble in RTL. */
export function deadlineEl(tag, iso, prefix = "") {
  if (!iso) return h(tag, { class: "deadline" }, prefix, "مهلت: در صفحهٔ آگهی");
  const n = daysLeft(iso);
  const [fa, en] = faDeadline(iso);
  const date = [fa, en ? " (" : "", en ? h("bdi", { dir: "ltr" }, en) : null, en ? ")" : ""];
  if (n < 0) return h(tag, { class: "deadline past" }, prefix, "مهلت گذشته: ", ...date);
  const left = n === 0 ? "امروز آخرین روز است" : `${faNum(n)} روز مانده`;
  return h(tag, { class: n <= 7 ? "deadline urgent" : "deadline" }, prefix, "مهلت: ", ...date, " · ", left);
}

export function fundedText(funded) {
  if (funded === true) return "دارای بودجه";
  if (funded === false) return "بدون بودجه";
  return "بودجه: نامشخص";
}

// --- toast -------------------------------------------------------------------

let toastTimer;
export function toast(message) {
  const el = document.getElementById("toast");
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 3200);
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
    toast(want ? "ذخیره شد 💾" : "از ذخیره‌ها حذف شد");
  } catch (e) {
    emit("saved", id, saved);
    if (e.kind === "not_found") emit("gone", id);
    toast(e.message);
  }
}

export function saveButton(item) {
  const btn = h("button.icon-btn.save-btn", { type: "button", "data-save-id": item.id });
  const paint = (saved) => {
    item.saved = saved;
    btn.classList.toggle("on", saved);
    btn.setAttribute("aria-pressed", String(saved));
    btn.setAttribute("aria-label", saved ? "حذف از ذخیره‌ها" : "ذخیره");
    btn.textContent = saved ? "★" : "☆";
  };
  paint(item.saved);
  btn.addEventListener("click", (ev) => {
    ev.stopPropagation();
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

export function countriesLine(item) {
  const parts = item.countries.slice(0, MAX_COUNTRIES).map((c) => `${c.flag} ${c.fa}`.trim());
  if (item.countries.length > MAX_COUNTRIES) parts.push(`+${faNum(item.countries.length - MAX_COUNTRIES)}`);
  return parts.join("، ");
}

export function metaChips(item) {
  const funded = h(
    "span.chip",
    { class: item.funded === true ? "good" : item.funded === false ? "muted" : "" },
    fundedText(item.funded),
  );
  return h(
    "div.chips",
    null,
    item.levels.map((l) => h("span.chip", null, levelName(l))),
    funded,
    item.severalEuropean ? h("span.chip.eu", null, "🇪🇺 چند کشور اروپایی") : null,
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
      h("span.card-title", { dir: "auto" }, item.title),
      item.institution ? h("span.card-inst", { dir: "auto" }, item.institution) : null,
      where ? h("span.card-where", null, where) : null,
      metaChips(item),
      deadlineEl("span", item.deadline),
    ),
    saveButton(item),
  );
}

// --- states ------------------------------------------------------------------

export const spinner = () => h("div.loading", { role: "status", "aria-label": "در حال بارگذاری" }, h("span.spin"));

export function empty(text, action) {
  return h(
    "div.empty",
    null,
    h("p", null, text),
    action ? h("button.btn.btn-primary", { type: "button", onclick: action.onClick }, action.text) : null,
  );
}

export function errorBox(e, retry) {
  return h(
    "div.empty.error",
    { role: "alert" },
    h("p", null, e?.message || "مشکلی پیش آمد."),
    retry && e?.kind !== "unauthorized" ? h("button.btn", { type: "button", onclick: retry }, "تلاش دوباره") : null,
  );
}
