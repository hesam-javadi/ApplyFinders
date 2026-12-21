// Saved and Latest tabs. Both reload each time their tab is opened.
import { api } from "../api.js";
import { card, emit, empty, errorBox, faNum, h, skeleton, state, urgency } from "../ui.js";

// Saved postings are grouped by how close their deadline is.
const GROUPS = [
  [["today", "urgent"], "این هفته"],
  [["soon"], "تا یک ماه دیگر"],
  [["later"], "بعدتر"],
  [["none"], "بدون تاریخ مشخص"],
  [["past"], "مهلت گذشته"],
];

function listView(nav, { title, fetch, empty: emptyState, heading, grouped = false }) {
  const el = h("section.view");
  const view = { el, title, onTab: load };
  let seq = 0;

  async function load() {
    const mine = ++seq;
    if (!el.childElementCount) el.replaceChildren(skeleton(3));
    try {
      const { items, total } = await fetch();
      if (mine !== seq) return;
      if (!items.length) {
        el.replaceChildren(
          empty(
            emptyState.text,
            { text: "کاوش موقعیت‌ها", onClick: () => nav.switchTab("explore") },
            emptyState.icon,
            emptyState.title,
          ),
        );
        return;
      }
      const body = grouped
        ? GROUPS.map(([keys, label]) => {
            const group = items.filter((it) => keys.includes(urgency(it.deadline)));
            if (!group.length) return null;
            return h(
              "div.group-block",
              null,
              h("h2.list-group-title", null, label, h("span", null, faNum(group.length))),
              h(
                "div.list",
                null,
                group.map((it) => card(it, nav.openDetails)),
              ),
            );
          })
        : [
            h(
              "div.list",
              null,
              items.map((it) => card(it, nav.openDetails)),
            ),
          ];
      el.replaceChildren(h("p.list-head", null, heading(total ?? items.length)), ...body.filter(Boolean));
    } catch (e) {
      if (mine === seq) el.replaceChildren(errorBox(e, load));
    }
  }
  return { view };
}

export function savedView(nav) {
  const { view } = listView(nav, {
    title: "ذخیره‌ها",
    grouped: true,
    fetch: async () => {
      const r = await api.saved();
      state.counts.saved = r.total;
      emit("counts");
      return r;
    },
    empty: {
      icon: "bookmark",
      title: "هنوز چیزی ذخیره نکرده‌اید",
      text: "در کاوش یا جزئیات هر موقعیت، دکمهٔ ذخیره را بزنید تا اینجا بیاید. ۷ روز و ۱ روز مانده به مهلت، در ربات یادآوری می‌کنم.",
    },
    heading: (n) => `${faNum(n)} موقعیت ذخیره‌شده، نزدیک‌ترین مهلت اول`,
  });
  // An unsaved card stays (so it can be re-saved) until the tab is opened again.
  return view;
}

export function latestView(nav) {
  const { view } = listView(nav, {
    title: "اخیر",
    fetch: api.latest,
    empty: {
      icon: "inbox",
      title: "هنوز چیزی فرستاده نشده",
      text: "هر موقعیت تازه‌ای که با پروفایلتان جور باشد در ربات برایتان می‌فرستم و اینجا هم می‌آید.",
    },
    heading: (n) => `${faNum(n)} موقعیت آخری که برایتان فرستادم، تازه‌ترین اول`,
  });
  return view;
}
