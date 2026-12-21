// Explore: filters + country picker (with counts), then pages of open postings.
import { api } from "../api.js";
import * as tg from "../tg.js";
import { card, empty, errorBox, faNum, h, icon, off, on, skeleton, spinner, state } from "../ui.js";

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
  const levelSel = select("مقطع", "level", [["", "همهٔ مقطع‌ها"], ...t.levels.map((l) => [l.code, l.fa])]);
  const areaSel = select("حوزه", "area", [["", "همهٔ حوزه‌ها"], ...t.areas.map((a) => [a.code, a.fa])]);
  levelSel.prepend(icon("cap", "sm"));
  areaSel.prepend(icon("book", "sm"));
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
    icon("wallet", "sm"),
    "فقط دارای بودجه",
  );
  return h("div.filters", { role: "group", "aria-label": "فیلترها" }, levelSel, areaSel, funded);
}

const keyOf = (f) => `${f.level}|${f.area}|${f.funded}`;

export function exploreView(nav) {
  const filters = { level: "", area: "", funded: false };
  const el = h("section.view.explore");
  const hero = h("div.hero");
  const search = h("input.search-input", {
    type: "search",
    placeholder: "جستجوی کشور…",
    "aria-label": "جستجوی کشور",
    enterkeyhint: "search",
    autocomplete: "off",
    oninput: () => applySearch(),
  });
  const searchBox = h("label.search", null, icon("search", "sm"), search);
  const regionsEl = h("div.regions");
  const view = { el, title: "کاوش", onShow: refresh };
  let loadedKey = null;
  let seq = 0;

  el.append(hero, h("div.sticky-filters", null, filterBar(filters, refresh)), searchBox, regionsEl);

  async function refresh() {
    const key = keyOf(filters);
    if (key === loadedKey) return;
    const mine = ++seq;
    if (!regionsEl.childElementCount || regionsEl.querySelector(".empty")) regionsEl.replaceChildren(spinner());
    else regionsEl.classList.add("stale");
    try {
      const { counts } = await api.exploreCounts(filters);
      if (mine !== seq) return;
      loadedKey = key;
      paint(counts);
    } catch (e) {
      if (mine === seq) regionsEl.replaceChildren(errorBox(e, refresh));
    } finally {
      if (mine === seq) regionsEl.classList.remove("stale");
    }
  }

  // Only the number of countries: summing per-country counts would count a
  // posting once per country it is tagged with (an EU posting ~30 times).
  function paintHero(countries) {
    hero.replaceChildren(
      h("span.hero-icon", null, icon("compass", "lg")),
      h(
        "div",
        null,
        h("p.hero-kicker", null, "موقعیت‌های باز، جدا از پروفایل شما"),
        h("p.hero-number", null, "موقعیت باز در ", h("b", null, faNum(countries)), " کشور"),
        h("p.hero-sub", null, "کشوری را انتخاب کنید تا فهرست را ببینید؛ نزدیک‌ترین مهلت اول."),
      ),
    );
  }

  const tile = (c, n) =>
    h(
      "button.country",
      {
        type: "button",
        "data-name": c.fa,
        "aria-label": `${c.fa}، ${faNum(n)} موقعیت`,
        onclick: () => nav.push(resultsView(nav, c, filters, () => (loadedKey = null))),
      },
      h("span.flag", { "aria-hidden": "true" }, c.flag),
      h("span.country-name", null, c.fa),
      h("span.count", { "aria-hidden": "true" }, faNum(n)),
    );

  function paint(counts) {
    const codes = Object.keys(counts).filter((c) => counts[c] > 0);
    const total = codes.length;
    paintHero(codes.length);
    searchBox.hidden = !total;
    if (!total) {
      regionsEl.replaceChildren(
        empty("با این فیلترها موقعیت بازی پیدا نشد. فیلترها را بازتر کنید.", null, "search", "چیزی پیدا نشد"),
      );
      return;
    }
    const all = state.taxonomy.regions.flatMap((r) => r.items);
    const top = all
      .filter((c) => counts[c.code] > 0)
      .sort((a, b) => counts[b.code] - counts[a.code])
      .slice(0, 6);
    const sections = state.taxonomy.regions
      .map((r) => {
        const open = r.items.filter((c) => counts[c.code] > 0);
        if (!open.length) return null;
        const none = r.items.length - open.length;
        return h(
          "div.region",
          null,
          h("h2.region-title", null, h("span", null, r.fa), h("span.region-count", null, `${faNum(open.length)} کشور`)),
          h(
            "div.country-grid",
            null,
            open.map((c) => tile(c, counts[c.code])),
          ),
          none ? h("p.region-none", null, `${faNum(none)} کشور دیگر این منطقه فعلاً موقعیت بازی ندارد.`) : null,
        );
      })
      .filter(Boolean);
    // replaceChildren() would print a null as the text "null", so drop the empty parts.
    const parts = [
      top.length > 2
        ? h(
            "div.region.top",
            null,
            h("h2.region-title", null, h("span", null, "بیشترین موقعیت")),
            h(
              "div.top-row",
              null,
              top.map((c) => tile(c, counts[c.code])),
            ),
          )
        : null,
      ...sections,
      h("p.search-none", { hidden: true }, "کشوری با این نام پیدا نشد."),
    ];
    regionsEl.replaceChildren(...parts.filter(Boolean));
    applySearch();
  }

  function applySearch() {
    const q = search.value.trim().replace(/ي/g, "ی").replace(/ك/g, "ک");
    const searching = q.length > 0;
    let any = false;
    for (const region of regionsEl.querySelectorAll(".region")) {
      if (region.classList.contains("top")) {
        region.hidden = searching;
        continue;
      }
      let shown = 0;
      for (const t of region.querySelectorAll(".country")) {
        const match = !searching || t.dataset.name.includes(q);
        t.hidden = !match;
        if (match) shown++;
      }
      region.hidden = shown === 0;
      region.querySelector(".region-none")?.toggleAttribute("hidden", searching);
      any ||= shown > 0;
    }
    const none = regionsEl.querySelector(".search-none");
    if (none) none.hidden = any;
  }

  return view;
}

function resultsView(nav, country, filters, invalidateCounts) {
  const el = h("section.view");
  const head = h("p.list-head", { role: "status" });
  const list = h("div.list");
  const more = h("button.btn.wide.more", { type: "button", hidden: true, onclick: () => load(page + 1) }, "موقعیت‌های بیشتر");
  const view = { el, title: country.fa };
  // Load the next page by itself when the "more" button scrolls into view.
  const io =
    "IntersectionObserver" in window
      ? new IntersectionObserver((entries) => {
          if (entries.some((e) => e.isIntersecting) && !more.hidden && !more.disabled) load(page + 1);
        })
      : null;
  io?.observe(more);
  let page = 0;
  let total = 0;
  let seq = 0;

  el.append(
    h(
      "div.country-head",
      null,
      h("span.country-head-flag", { "aria-hidden": "true" }, country.flag),
      h("div", null, h("h2", null, country.fa), head),
    ),
    h(
      "div.sticky-filters",
      null,
      filterBar(filters, () => {
        invalidateCounts();
        load(0);
      }),
    ),
    list,
    more,
  );

  async function load(p) {
    const mine = ++seq;
    if (p === 0) {
      list.replaceChildren(skeleton(4));
      head.textContent = "در حال جستجو…";
    }
    more.disabled = true;
    if (p > 0) more.classList.add("busy");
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
          empty(
            "با این فیلترها موقعیت بازی پیدا نشد. فیلترها را بازتر کنید یا کشور دیگری را امتحان کنید.",
            null,
            "search",
            "چیزی پیدا نشد",
          ),
        );
      more.hidden = (page + 1) * (r.pageSize || PAGE_SIZE) >= total;
    } catch (e) {
      if (mine !== seq) return;
      if (p === 0) list.replaceChildren(errorBox(e, () => load(0)));
      else tg.alert(e.message);
    } finally {
      more.disabled = false;
      more.classList.remove("busy");
    }
  }

  function paintHead() {
    head.textContent = total ? `${faNum(total)} موقعیت باز، نزدیک‌ترین مهلت اول` : "موقعیتی پیدا نشد";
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
  view.destroy = () => {
    off("hidden", onHidden);
    io?.disconnect();
  };

  load(0);
  return view;
}
