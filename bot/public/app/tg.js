// Thin wrapper around Telegram.WebApp. Every call is feature-checked so the app
// also runs in a normal browser (mock mode), where on-page fallbacks stand in
// for Telegram's native BackButton, MainButton and popups.

const WA = window.Telegram?.WebApp;

/** True only when Telegram opened us (initData present). */
export const inTelegram = Boolean(WA && WA.initData);
export const initData = WA?.initData ?? "";

/** Display only (never sent or trusted): the name Telegram shows for this user. */
export const firstName = (inTelegram && WA.initDataUnsafe?.user?.first_name) || "";

const atLeast = (v) => Boolean(inTelegram && WA.isVersionAtLeast?.(v));

export function start() {
  const root = document.documentElement;
  if (inTelegram) root.classList.add("in-tg");
  // Telegram for Android reports its performance class in the user agent;
  // low-end devices get no motion (Telegram's design guidelines).
  if (/Telegram-Android\/[^ ]+ \([^)]*LOW\)/.test(navigator.userAgent)) root.classList.add("low-end");
  if (!WA) return;
  try {
    WA.ready();
    WA.expand();
    if (atLeast("7.7")) WA.disableVerticalSwipes(); // our lists scroll inside the page
    applyColors();
    WA.onEvent?.("themeChanged", applyColors);
  } catch (e) {
    console.warn("Telegram init", e);
  }
}

function applyColors() {
  const dark = WA.colorScheme === "dark";
  document.documentElement.classList.toggle("tg-dark", inTelegram && dark);
  document.documentElement.classList.toggle("tg-light", inTelegram && !dark);
  if (!atLeast("6.1")) return;
  // The page itself sits on secondary_bg (cards are section_bg on top of it),
  // so Telegram's header and bottom bar use the same colour and blend in.
  WA.setHeaderColor("secondary_bg_color");
  WA.setBackgroundColor("secondary_bg_color");
  if (atLeast("7.10")) WA.setBottomBarColor("secondary_bg_color");
}

// --- haptics -----------------------------------------------------------------

export const haptic = {
  selection() {
    if (atLeast("6.1")) WA.HapticFeedback.selectionChanged();
  },
  notify(kind) {
    if (atLeast("6.1")) WA.HapticFeedback.notificationOccurred(kind);
  },
};

// --- links -------------------------------------------------------------------

/** Opens a posting's page outside the Mini App. Only http(s) URLs. */
export function openLink(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return;
  if (inTelegram) WA.openLink(u.href);
  else window.open(u.href, "_blank", "noopener,noreferrer");
}

export function close() {
  if (inTelegram) WA.close();
}

// --- closing confirmation --------------------------------------------------------

export function setClosingConfirmation(on) {
  if (!atLeast("6.2")) return;
  if (on) WA.enableClosingConfirmation();
  else WA.disableClosingConfirmation();
}

// --- popups (with an on-page fallback outside Telegram) ------------------------

export function confirm(message, okText = "بله", cancelText = "انصراف") {
  if (atLeast("6.2")) return new Promise((resolve) => WA.showConfirm(message, (ok) => resolve(Boolean(ok))));
  return pageDialog(message, [
    { text: cancelText, value: false },
    { text: okText, value: true, primary: true },
  ]);
}

export function alert(message) {
  if (atLeast("6.2")) return new Promise((resolve) => WA.showAlert(message, () => resolve()));
  return pageDialog(message, [{ text: "باشه", value: undefined, primary: true }]);
}

function pageDialog(message, buttons) {
  return new Promise((resolve) => {
    const back = document.createElement("div");
    back.className = "dialog-backdrop";
    const box = document.createElement("div");
    box.className = "dialog";
    box.setAttribute("role", "alertdialog");
    box.setAttribute("aria-modal", "true");
    const p = document.createElement("p");
    p.textContent = message;
    const row = document.createElement("div");
    row.className = "dialog-buttons";
    for (const b of buttons) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = b.primary ? "btn btn-primary" : "btn";
      btn.textContent = b.text;
      btn.addEventListener("click", () => {
        back.remove();
        resolve(b.value);
      });
      row.append(btn);
    }
    box.append(p, row);
    back.append(box);
    document.body.append(back);
    row.lastElementChild.focus();
  });
}

// --- BackButton ----------------------------------------------------------------

let backHandler = null;
const pageBack = () => document.getElementById("page-back");

export function setBack(handler) {
  if (backHandler && atLeast("6.1")) WA.BackButton.offClick(backHandler);
  backHandler = handler;
  if (atLeast("6.1")) {
    if (handler) {
      WA.BackButton.onClick(handler);
      WA.BackButton.show();
    } else WA.BackButton.hide();
  } else {
    const btn = pageBack();
    btn.hidden = !handler;
    btn.onclick = handler;
  }
}

// --- MainButton ----------------------------------------------------------------

let mainHandler = null;
const pageMain = () => document.getElementById("page-main");
const pageMainWrap = () => document.getElementById("page-main-wrap");

/** `null` hides it. */
export function setMain(opts) {
  const native = atLeast("6.1");
  if (mainHandler) {
    if (native) WA.MainButton.offClick(mainHandler);
    mainHandler = null;
  }
  if (!opts) {
    if (native) {
      WA.MainButton.hideProgress();
      WA.MainButton.hide();
    } else pageMainWrap().hidden = true;
    document.body.classList.remove("has-main");
    return;
  }
  mainHandler = opts.onClick;
  if (native) {
    WA.MainButton.setParams({ text: opts.text, is_visible: true, is_active: true });
    WA.MainButton.onClick(mainHandler);
  } else {
    const btn = pageMain();
    btn.textContent = opts.text;
    btn.disabled = false;
    pageMainWrap().hidden = false;
    btn.onclick = mainHandler;
    document.body.classList.add("has-main");
  }
}

export function mainProgress(on) {
  if (atLeast("6.1")) {
    if (on) WA.MainButton.showProgress(false);
    else WA.MainButton.hideProgress();
  } else {
    const btn = pageMain();
    btn.disabled = on;
    btn.classList.toggle("busy", on);
  }
}
