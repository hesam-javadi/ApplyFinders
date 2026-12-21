// Shell: bootstrap, bottom tabs and a navigation stack per tab.
// A view is { el, title, onShow?, onHide?, onTab?, canLeave?() → Promise<boolean> }.
import { api, mockMode, setUnauthorizedHandler, MESSAGES } from "./api.js";
import * as tg from "./tg.js";
import { emit, errorBox, faNum, h, icon, on, spinner, state } from "./ui.js";
import { detailsView } from "./views/details.js";
import { exploreView } from "./views/explore.js";
import { latestView, savedView } from "./views/lists.js";
import { profileView } from "./views/profile.js";

const TABS = [
  { name: "explore", label: "کاوش", icon: "compass", make: exploreView },
  { name: "saved", label: "ذخیره‌ها", icon: "bookmark", make: savedView },
  { name: "latest", label: "اخیر", icon: "inbox", make: latestView },
  { name: "profile", label: "پروفایل", icon: "user", make: profileView },
];

const viewsEl = document.getElementById("views");
const titleEl = document.getElementById("title");
const stacks = new Map(TABS.map((t) => [t.name, []]));
let current = null;

const top = () => stacks.get(current)?.at(-1);

function render() {
  const view = top();
  for (const child of viewsEl.children) child.hidden = child !== view.el;
  if (!view.el.isConnected) viewsEl.append(view.el);
  view.el.hidden = false;
  view.el.classList.remove("enter");
  void view.el.offsetWidth; // restart the entrance animation
  view.el.classList.add("enter");
  titleEl.textContent = view.title ?? "";
  document.title = view.title ?? "اپلای‌فایندر";
  tg.setBack(stacks.get(current).length > 1 ? back : null);
  tg.setMain(null);
  viewsEl.scrollTop = view.scroll ?? 0;
  view.onShow?.();
}

function leave() {
  const view = top();
  if (!view) return;
  view.scroll = viewsEl.scrollTop;
  view.onHide?.();
}

export const nav = {
  push(view) {
    leave();
    stacks.get(current).push(view);
    render();
  },
  /** Pops the current view, unless it refuses (unsaved changes). */
  async back(force = false) {
    const stack = stacks.get(current);
    if (stack.length < 2) return;
    const view = stack.at(-1);
    if (!force && view.canLeave && !(await view.canLeave())) return;
    view.onHide?.();
    view.destroy?.();
    view.el.remove();
    stack.pop();
    render();
  },
  /** Swaps the current view for another (onboarding → profile summary). */
  replace(view) {
    const stack = stacks.get(current);
    const old = stack.pop();
    old.onHide?.();
    old.destroy?.();
    old.el.remove();
    stack.push(view);
    render();
  },
  switchTab(name) {
    if (name === current) {
      // Tapping the active tab returns to its first screen.
      const stack = stacks.get(name);
      if (stack.length > 1) {
        (async () => {
          while (stacks.get(name).length > 1) {
            const before = stacks.get(name).length;
            await nav.back();
            if (stacks.get(name).length === before) break;
          }
        })();
      } else {
        viewsEl.scrollTop = 0;
      }
      return;
    }
    leave();
    current = name;
    const stack = stacks.get(name);
    if (!stack.length) stack.push(TABS.find((t) => t.name === name).make(nav));
    for (const b of document.querySelectorAll(".tab")) {
      const active = b.dataset.tab === name;
      b.classList.toggle("active", active);
      if (active) b.setAttribute("aria-current", "page");
      else b.removeAttribute("aria-current");
    }
    render();
    stack.at(-1).onTab?.();
  },
  openDetails(item) {
    nav.push(detailsView(nav, item));
  },
};

async function back() {
  await nav.back();
}

function buildTabs() {
  const bar = document.getElementById("tabbar");
  for (const t of TABS) {
    bar.append(
      h(
        "button.tab",
        { type: "button", "data-tab": t.name, onclick: () => (tg.haptic.selection(), nav.switchTab(t.name)) },
        h("span.tab-icon", { "aria-hidden": "true" }, icon(t.icon)),
        h("span.tab-label", null, t.label),
        t.name === "saved" ? h("span.badge", { id: "saved-badge", hidden: true }) : null,
      ),
    );
  }
  const paintBadge = () => {
    const b = document.getElementById("saved-badge");
    b.hidden = !state.counts.saved;
    b.textContent = faNum(state.counts.saved);
    b.setAttribute("aria-label", `${faNum(state.counts.saved)} مورد`);
  };
  on("counts", paintBadge);
  paintBadge();
}

function showUnauthorized() {
  tg.setBack(null);
  tg.setMain(null);
  tg.setClosingConfirmation(false);
  document
    .getElementById("app")
    .replaceChildren(
      h(
        "div.fatal",
        { role: "alert" },
        h("span.empty-icon", null, icon("lock", "lg")),
        h("h2.empty-title", null, "دسترسی تأیید نشد"),
        h("p", null, MESSAGES.unauthorized),
        tg.inTelegram ? h("button.btn.btn-primary", { type: "button", onclick: tg.close }, "بستن") : null,
      ),
    );
}

async function boot() {
  tg.start();
  setUnauthorizedHandler(showUnauthorized);
  if (mockMode) document.getElementById("mock-banner").hidden = false;
  document.getElementById("page-back").append(icon("back"));
  viewsEl.replaceChildren(spinner());
  let data;
  try {
    data = await api.bootstrap();
  } catch (e) {
    if (e.kind === "unauthorized") return;
    viewsEl.replaceChildren(errorBox(e, () => location.reload()));
    return;
  }
  viewsEl.replaceChildren();
  Object.assign(state, {
    taxonomy: data.taxonomy,
    user: data.user,
    profile: data.profile,
    counts: data.counts,
  });
  buildTabs();
  emit("counts");
  nav.switchTab(data.user.onboarded ? "explore" : "profile");
}

boot();
