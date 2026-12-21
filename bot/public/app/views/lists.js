// Saved and Latest tabs. Both reload each time their tab is opened.
import { api } from "../api.js";
import { card, emit, empty, errorBox, faNum, h, spinner, state } from "../ui.js";

function listView(nav, { title, fetch, emptyText, heading }) {
  const el = h("section.view");
  const view = { el, title, onTab: load };
  let seq = 0;

  async function load() {
    const mine = ++seq;
    if (!el.childElementCount) el.replaceChildren(spinner());
    try {
      const { items, total } = await fetch();
      if (mine !== seq) return;
      if (!items.length) {
        el.replaceChildren(empty(emptyText, { text: "🔭 کاوش موقعیت‌ها", onClick: () => nav.switchTab("explore") }));
        return;
      }
      el.replaceChildren(
        h("p.list-head", null, heading(total ?? items.length)),
        h(
          "div.list",
          null,
          items.map((it) => card(it, nav.openDetails)),
        ),
      );
    } catch (e) {
      if (mine === seq) el.replaceChildren(errorBox(e, load));
    }
  }
  return { view };
}

export function savedView(nav) {
  const { view } = listView(nav, {
    title: "ذخیره‌ها",
    fetch: async () => {
      const r = await api.saved();
      state.counts.saved = r.total;
      emit("counts");
      return r;
    },
    emptyText:
      "هنوز موقعیتی ذخیره نکرده‌اید. در کاوش یا جزئیات هر موقعیت، ☆ را بزنید تا اینجا بیاید. ۷ روز و ۱ روز مانده به مهلت در ربات یادآوری می‌کنم.",
    heading: (n) => `${faNum(n)} موقعیت ذخیره‌شده · نزدیک‌ترین مهلت اول`,
  });
  // An unsaved card stays (so it can be re-saved) until the tab is opened again.
  return view;
}

export function latestView(nav) {
  const { view } = listView(nav, {
    title: "اخیر",
    fetch: api.latest,
    emptyText: "هنوز موقعیتی برایتان فرستاده نشده. هر موقعیت تازه‌ای که با پروفایلتان جور باشد خبرتان می‌کنم.",
    heading: (n) => `${faNum(n)} موقعیت آخری که برایتان فرستادم`,
  });
  return view;
}
