// Explore: filters + country picker (with counts), then pages of open postings.
import { api } from "../api.js";
import * as tg from "../tg.js";
import { card, empty, errorBox, faNum, h, off, on, spinner, state } from "../ui.js";

const PAGE_SIZE = 20;

function filterBar(filters, onChange) {
  const t = state.taxonomy;
  const select = (label, key, options) =>
    h(
      "label.select-chip",
      null,
      h("span.sr-only", null, label),
      h(
        "select",
        {
          "aria-label": label,
          onchange: (ev) => {
            filters[key] = ev.target.value;
            ev.target.parentElement.classList.toggle("on", Boolean(ev.target.value));
            tg.haptic.selection();
            onChange();
          },
        },
        options.map(([value, text]) => h("option", { value, selected: filters[key] === value }, text)),
      ),
    );
  const levelSel = select("مقطع", "level", [["", "🎓 همهٔ مقطع‌ها"], ...t.levels.map((l) => [l.code, `🎓 ${l.fa}`])]);
  const areaSel = select("حوزه", "area", [["", "📚 همهٔ حوزه‌ها"], ...t.areas.map((a) => [a.code, `📚 ${a.fa}`])]);
  levelSel.classList.toggle("on", Boolean(filters.level));
  areaSel.classList.toggle("on", Boolean(filters.area));
  const funded = h(
    "button.toggle-chip",
    {
      type: "button",
      "aria-pressed": String(filters.funded),
      onclick: () => {
        filters.funded = !filters.funded;
        funded.setAttribute("aria-pressed", String(filters.funded));
        tg.haptic.selection();
        onChange();
      },
    },
    "💶 فقط دارای بودجه",
  );
  return h("div.filters", { role: "group", "aria-label": "فیلترها" }, levelSel, areaSel, funded);
}

const keyOf = (f) => `${f.level}|${f.area}|${f.funded}`;

export function exploreView(nav) {
  const filters = { level: "", area: "", funded: false };
  const el = h("section.view");
  const regionsEl = h("div");
  const view = { el, title: "کاوش موقعیت‌ها", onShow: refresh };
  let loadedKey = null;
  let seq = 0;

  el.append(
    h("p.hint", null, "همهٔ موقعیت‌های باز (مهلت‌نگذشته) یک کشور را ببینید، جدا از پروفایلتان."),
    filterBar(filters, refresh),
    regionsEl,
  );

  async function refresh() {
    const key = keyOf(filters);
    if (key === loadedKey) return;
    const mine = ++seq;
    regionsEl.replaceChildren(spinner());
    try {
      const { counts } = await api.exploreCounts(filters);
      if (mine !== seq) return;
      loadedKey = key;
      paint(counts);
    } catch (e) {
      if (mine === seq) regionsEl.replaceChildren(errorBox(e, refresh));
    }
  }

  function paint(counts) {
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    if (!total) {
      regionsEl.replaceChildren(empty("با این فیلترها موقعیت بازی پیدا نشد. فیلترها را بازتر کنید."));
      return;
    }
    regionsEl.replaceChildren(
      ...state.taxonomy.regions.map((r) =>
        h(
          "div.section",
          null,
          h("h2.section-title", null, r.fa),
          h(
            "div.country-grid",
            null,
            r.items.map((c) => {
              const n = counts[c.code] ?? 0;
              return h(
                "button.country",
                {
                  type: "button",
                  disabled: n === 0,
                  "aria-label": `${c.fa}، ${faNum(n)} موقعیت`,
                  onclick: () => nav.push(resultsView(nav, c, filters, () => (loadedKey = null))),
                },
                h("span.flag", { "aria-hidden": "true" }, c.flag),
                h("span.country-name", null, c.fa),
                h("span.count", { "aria-hidden": "true" }, faNum(n)),
              );
            }),
          ),
        ),
      ),
    );
  }

  return view;
}

function resultsView(nav, country, filters, invalidateCounts) {
  const el = h("section.view");
  const head = h("p.list-head", { role: "status" });
  const list = h("div.list");
  const more = h("button.btn.wide", { type: "button", hidden: true, onclick: () => load(page + 1) }, "بیشتر");
  const view = { el, title: `${country.flag} ${country.fa}` };
  let page = 0;
  let total = 0;
  let seq = 0;

  el.append(
    filterBar(filters, () => {
      invalidateCounts();
      load(0);
    }),
    head,
    list,
    more,
  );

  async function load(p) {
    const mine = ++seq;
    if (p === 0) {
      list.replaceChildren(spinner());
      head.textContent = "";
    }
    more.disabled = true;
    try {
      const r = await api.explore({ country: country.code, ...filters, page: p });
      if (mine !== seq) return;
      if (p === 0) list.replaceChildren();
      page = r.page;
      total = r.total;
      list.append(...r.items.map((it) => card(it, nav.openDetails)));
      paintHead();
      if (!total)
        list.replaceChildren(
          empty("با این فیلترها موقعیت بازی پیدا نشد. فیلترها را بازتر کنید یا کشور دیگری را امتحان کنید."),
        );
      more.hidden = (page + 1) * (r.pageSize || PAGE_SIZE) >= total;
    } catch (e) {
      if (mine !== seq) return;
      if (p === 0) list.replaceChildren(errorBox(e, () => load(0)));
      else tg.alert(e.message);
    } finally {
      more.disabled = false;
    }
  }

  function paintHead() {
    head.textContent = total ? `${faNum(total)} موقعیت باز پیدا شد · نزدیک‌ترین مهلت اول` : "";
  }

  const onHidden = (id) => {
    const c = list.querySelector(`[data-item-id="${Number(id)}"]`);
    if (!c) return;
    c.remove();
    total = Math.max(0, total - 1);
    paintHead();
    invalidateCounts();
  };
  on("hidden", onHidden);
  view.destroy = () => off("hidden", onHidden);

  load(0);
  return view;
}
