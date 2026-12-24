// Profile: summary (with pause/resume) and the editor, which doubles as
// onboarding for users who have not finished it.
import { api } from "../api.js";
import { parseKeywordInput, toggleArea, toggleField, toggleRegions } from "../rules.js";
import * as tg from "../tg.js";
import { emit, faNum, flagIcon, h, icon, levelName, state, toast } from "../ui.js";

const FREQUENCIES = [
  ["instant", "فوری", "هر بار که موقعیت تازه پیدا شد"],
  ["daily", "روزانه", "یک پیام در روز"],
  ["weekly", "هفتگی", "یک پیام در هفته"],
];
const MSG = {
  needOneLevel: "لطفاً حداقل یک موقعیت (مقطع) را انتخاب کنید.",
  needFieldOrKeyword: "چون هیچ حوزه‌ای انتخاب نکرده‌اید، حداقل یک کلیدواژه لازم است. یا یک حوزه انتخاب کنید.",
  unsaved: "تغییرات ذخیره نشده‌اند. بدون ذخیره برگردید؟",
};

const backfillText = (n) =>
  n > 0
    ? `🔎 ${faNum(n)} موقعیت باز با پروفایل شما جور است. طبق زمان‌بندی ارسال، در ربات برایتان می‌فرستم.`
    : "🔎 فعلاً موقعیت بازی با این پروفایل پیدا نشد. هر موقعیت تازه‌ای که پیدا شود خبرتان می‌کنم.";

export function profileView(nav) {
  if (state.user.onboarded) return summaryView(nav);
  return editorView(nav, { onboarding: true, onSaved: () => nav.replace(summaryView(nav)) });
}

// --- summary ---------------------------------------------------------------------

function fieldNames(fields) {
  const out = [];
  for (const a of state.taxonomy.areas) {
    if (fields.includes(a.code)) out.push(`همهٔ ${a.fa}`);
    else for (const i of a.items) if (fields.includes(i.code)) out.push(i.fa);
  }
  return out;
}

function countryNames(codes) {
  if (!codes.length) return ["همه‌جا 🌍"];
  const out = [];
  for (const r of state.taxonomy.regions) {
    if (r.items.every((c) => codes.includes(c.code))) out.push(`همهٔ ${r.fa}`);
    else for (const c of r.items) if (codes.includes(c.code)) out.push([flagIcon(c.code), c.fa]);
  }
  return out;
}

function summaryView(nav) {
  const el = h("section.view.profile");
  const view = { el, title: "پروفایل", onShow: paint };

  function row(iconName, label, values, { ltr = false, empty = "—" } = {}) {
    return h(
      "div.prow",
      null,
      h("span.prow-icon", null, icon(iconName, "sm")),
      h(
        "div.prow-body",
        null,
        h("span.prow-label", null, label),
        values.length
          ? h(
              "div.chips.tight",
              ltr ? { dir: "ltr" } : null,
              values.map((v) => h("span.chip", null, v)),
            )
          : h("span.prow-empty", null, empty),
      ),
    );
  }

  function paint() {
    const p = state.profile;
    const u = state.user;
    const sw = h("input", {
      type: "checkbox",
      role: "switch",
      checked: !u.paused,
      "aria-label": "ارسال موقعیت‌ها",
      onchange: async (ev) => {
        const paused = !ev.target.checked;
        tg.haptic.selection();
        sw.disabled = true;
        try {
          const r = await api.setPaused(paused);
          state.user = r.user;
          toast(paused ? "ارسال موقعیت‌ها متوقف شد" : "ارسال موقعیت‌ها دوباره فعال شد", paused ? null : "bell");
          paint();
        } catch (e) {
          ev.target.checked = !paused;
          tg.haptic.notify("error");
          toast(e.message);
        } finally {
          sw.disabled = false;
        }
      },
    });
    const freq = FREQUENCIES.find((f) => f[0] === u.digestMode);
    el.replaceChildren(
      h(
        "div.section.me",
        null,
        h("span.avatar", { "aria-hidden": "true" }, tg.firstName ? tg.firstName.slice(0, 1) : icon("user")),
        h(
          "div.me-text",
          null,
          h("b.me-name", { dir: "auto" }, tg.firstName || "پروفایل من"),
          h(
            "span.me-status",
            { class: u.paused ? "paused" : "active" },
            h("span.dot", { "aria-hidden": "true" }),
            u.paused ? "ارسال متوقف است" : `ارسال فعال، ${freq?.[1] ?? u.digestMode}`,
          ),
        ),
      ),
      h(
        "div.section",
        null,
        h(
          "label.switch-row",
          null,
          h(
            "span",
            null,
            h("b", null, "فرستادن موقعیت‌های تازه"),
            h(
              "small.hint",
              null,
              u.paused
                ? "خاموش است؛ موقعیت تازه‌ای در ربات برایتان فرستاده نمی‌شود."
                : "موقعیت‌های جور با پروفایل در ربات برایتان فرستاده می‌شود.",
            ),
          ),
          sw,
        ),
      ),
      h("h2.section-head", null, "چه چیزی برایتان می‌فرستم"),
      h(
        "div.section.plist",
        null,
        row("cap", "موقعیت", p.levels.map(levelName)),
        row("book", "حوزه", fieldNames(p.fields), { empty: "فقط با کلیدواژه" }),
        row("key", "کلیدواژه‌ها", p.keywords, { ltr: true, empty: "ندارد" }),
        row("ban", "کلیدواژه‌های حذفی", p.excludeKeywords, { ltr: true, empty: "ندارد" }),
        row("globe", "کشورها", countryNames(p.countries)),
        row("wallet", "بودجه", [p.fundedOnly ? "فقط دارای بودجه" : "همهٔ موقعیت‌ها"]),
        row("bell", "زمان ارسال", [freq ? `${freq[1]}: ${freq[2]}` : u.digestMode]),
      ),
      h(
        "button.btn.btn-primary.wide",
        {
          type: "button",
          onclick: () => nav.push(editorView(nav, { onboarding: false, onSaved: () => nav.back(true) })),
        },
        icon("pencil", "sm"),
        "ویرایش پروفایل",
      ),
      h("p.hint.note.center", null, "برای حذف حساب و همهٔ اطلاعات، در گفتگو با ربات /stop را بفرستید."),
    );
  }

  return view;
}

// --- editor ------------------------------------------------------------------------

const canon = (p, mode) =>
  JSON.stringify([
    [...p.levels].sort(),
    [...p.fields].sort(),
    [...p.keywords].sort(),
    [...p.excludeKeywords].sort(),
    [...p.countries].sort(),
    p.fundedOnly,
    mode,
  ]);

function editorView(nav, { onboarding, onSaved }) {
  const t = state.taxonomy;
  const draft = structuredClone(state.profile);
  let mode = state.user.digestMode;
  const original = canon(draft, mode);
  let saving = false;
  const painters = [];
  const commits = [];
  const repaint = () => {
    for (const p of painters) p();
    updateMain();
  };
  const isDirty = () => canon(draft, mode) !== original;

  const el = h("section.view.editor");
  const view = {
    el,
    title: onboarding ? "ساخت پروفایل" : "ویرایش پروفایل",
    onShow: updateMain,
    onHide: () => tg.setMain(null),
    canLeave: async () => !isDirty() || (await tg.confirm(MSG.unsaved, "بله، برگرد", "ماندن")),
    destroy: () => tg.setClosingConfirmation(false),
  };

  // A pressed/unpressed chip whose state comes from `isOn`.
  const chip = (text, isOn, onTap, extraClass = "") => {
    const b = h(
      `button.toggle-chip${extraClass}`,
      {
        type: "button",
        onclick: () => {
          onTap();
          tg.haptic.selection();
          repaint();
        },
      },
      text,
    );
    painters.push(() => b.setAttribute("aria-pressed", String(isOn())));
    return b;
  };

  let step = 0;
  const section = (iconName, title, hint, ...body) =>
    h(
      "fieldset.section.esec",
      null,
      h(
        "legend.section-title",
        null,
        onboarding ? h("span.step", { "aria-hidden": "true" }, faNum(++step)) : h("span.step.ic-step", null, icon(iconName, "sm")),
        h("span", null, title),
      ),
      hint ? h("p.hint", null, hint) : null,
      ...body,
    );

  // Group (area / region) with a "whole group" chip and its items.
  const group = (g, wholeText, isWhole, toggleWhole, isItemOn, toggleItem, countSelected) => {
    const count = h("span.group-count");
    painters.push(() => {
      const n = countSelected();
      count.textContent = isWhole() ? "همه" : n ? faNum(n) : "";
    });
    return h(
      "details.group",
      null,
      h("summary", null, h("span", null, g.fa), count),
      h(
        "div.chips.wrap",
        null,
        chip(wholeText, isWhole, toggleWhole, ".whole"),
        g.items.map((i) =>
          chip(
            [i.flag ? flagIcon(i.code) : null, i.fa],
            () => isItemOn(i.code),
            () => toggleItem(i.code),
          ),
        ),
      ),
    );
  };

  const keywordBox = (key, label, placeholder) => {
    const chips = h("div.chips.wrap", { dir: "ltr" });
    const error = h("p.field-error", { role: "alert", hidden: true });
    const input = h("input.text", {
      type: "text",
      dir: "ltr",
      lang: "en",
      autocomplete: "off",
      autocapitalize: "off",
      enterkeyhint: "done",
      placeholder,
      "aria-label": label,
      onkeydown: (ev) => {
        if (ev.key === "Enter") {
          ev.preventDefault();
          commit();
        }
      },
      oninput: () => {
        error.hidden = true;
        if (/[,،;؛]/.test(input.value)) commit();
      },
      onblur: () => commit(),
    });
    function commit() {
      if (!input.value.trim()) return true;
      const r = parseKeywordInput(input.value, draft[key], t.limits);
      if (r.error) {
        error.textContent = r.error;
        error.hidden = false;
        tg.haptic.notify("error");
        return false;
      }
      draft[key] = r.words;
      input.value = "";
      repaint();
      return true;
    }
    commits.push(commit);
    painters.push(() =>
      chips.replaceChildren(
        ...draft[key].map((w) =>
          h(
            "span.kw",
            null,
            w,
            h(
              "button.kw-x",
              {
                type: "button",
                "aria-label": `حذف ${w}`,
                onclick: () => {
                  draft[key] = draft[key].filter((x) => x !== w);
                  tg.haptic.selection();
                  repaint();
                },
              },
              icon("close", "xs"),
            ),
          ),
        ),
      ),
    );
    return h("div.kw-box", null, chips, input, error);
  };

  const europeCodes = t.regions
    .filter((r) => t.europeRegions.includes(r.code))
    .flatMap((r) => r.items.map((c) => c.code));

  el.append(
    ...[
      onboarding
        ? h(
            "div.intro",
            null,
            h("span.hero-icon", null, icon("sparkle", "lg")),
            h("h2", null, tg.firstName ? `سلام ${tg.firstName}! 👋` : "سلام! 👋"),
            h(
              "p",
              null,
              "چند انتخاب کوتاه تا پروفایلتان ساخته شود. از این به بعد فقط موقعیت‌هایی را برایتان می‌فرستم که با شرایط شما جور باشد. بعداً هم همه‌چیز را می‌توانید تغییر دهید.",
            ),
          )
        : null,
      section(
        "cap",
        "دنبال چه موقعیتی هستید؟",
        "هر تعداد که لازم است انتخاب کنید.",
        h(
          "div.chips.wrap",
          null,
          t.levels.map((l) =>
            chip(
              l.fa,
              () => draft.levels.includes(l.code),
              () => {
                draft.levels = draft.levels.includes(l.code)
                  ? draft.levels.filter((x) => x !== l.code)
                  : [...draft.levels, l.code];
              },
            ),
          ),
        ),
      ),
      section(
        "book",
        "رشته یا حوزهٔ کاری",
        "یک حوزه را باز کنید و زیرشاخه‌ها را انتخاب کنید، یا «کل این حوزه» را بزنید.",
        t.areas.map((a) =>
          group(
            a,
            "کل این حوزه",
            () => draft.fields.includes(a.code),
            () => (draft.fields = toggleArea(t.areas, draft.fields, a.code)),
            (code) => draft.fields.includes(a.code) || draft.fields.includes(code),
            (code) => (draft.fields = toggleField(t.areas, draft.fields, code)),
            () => a.items.filter((i) => draft.fields.includes(i.code)).length,
          ),
        ),
      ),
      section(
        "key",
        "کلیدواژه‌ها (اختیاری)",
        "به انگلیسی بنویسید و Enter یا کاما بزنید. موقعیتی فرستاده می‌شود که با حوزه‌هایتان جور باشد یا یکی از این کلیدواژه‌ها در آن آمده باشد.",
        keywordBox("keywords", "کلیدواژه‌ها", "machine learning, robotics"),
      ),
      section(
        "ban",
        "کلیدواژه‌های حذفی (اختیاری)",
        "آگهی‌هایی که این کلمات را داشته باشند فرستاده نمی‌شوند.",
        keywordBox("excludeKeywords", "کلیدواژه‌های حذفی", "teaching, part-time"),
      ),
      section(
        "globe",
        "در کدام کشورها؟",
        "یک منطقه را باز کنید و کشورها را انتخاب کنید، یا «همه‌جا» را بزنید.",
        h(
          "div.chips.wrap",
          null,
          chip(
            "🌍 همه‌جا",
            () => draft.countries.length === 0,
            () => (draft.countries = []),
          ),
          chip(
            [flagIcon("EU"), "همهٔ اروپا"],
            () => europeCodes.every((c) => draft.countries.includes(c)),
            () => (draft.countries = toggleRegions(t.regions, draft.countries, t.europeRegions)),
          ),
        ),
        t.regions.map((r) =>
          group(
            r,
            "کل این منطقه",
            () => r.items.every((c) => draft.countries.includes(c.code)),
            () => (draft.countries = toggleRegions(t.regions, draft.countries, [r.code])),
            (code) => draft.countries.includes(code),
            (code) =>
              (draft.countries = draft.countries.includes(code)
                ? draft.countries.filter((c) => c !== code)
                : [...draft.countries, code]),
            () => r.items.filter((c) => draft.countries.includes(c.code)).length,
          ),
        ),
      ),
      section("wallet", "بودجه", null, fundedSwitch()),
      section("bell", "هر چند وقت یک‌بار بفرستم؟", null, frequencyRadios()),
    ].filter(Boolean),
  );

  function fundedSwitch() {
    const input = h("input", {
      type: "checkbox",
      role: "switch",
      onchange: (ev) => {
        draft.fundedOnly = ev.target.checked;
        tg.haptic.selection();
        repaint();
      },
    });
    painters.push(() => (input.checked = draft.fundedOnly));
    return h(
      "label.switch-row",
      null,
      h("span", null, "فقط موقعیت‌های دارای بودجه", h("small.hint", null, "حقوق، کمک‌هزینه یا بورسیه")),
      input,
    );
  }

  function frequencyRadios() {
    return h(
      "div.radios",
      { role: "radiogroup" },
      FREQUENCIES.map(([value, label, hint]) => {
        const input = h("input", {
          type: "radio",
          name: `freq-${onboarding ? "o" : "e"}`,
          value,
          onchange: () => {
            mode = value;
            tg.haptic.selection();
            repaint();
          },
        });
        painters.push(() => (input.checked = mode === value));
        return h("label.radio-card", null, input, h("span", null, h("b", null, label), h("small.hint", null, hint)));
      }),
    );
  }

  function updateMain() {
    const dirty = isDirty();
    tg.setClosingConfirmation(dirty);
    if (!el.isConnected || el.hidden) return;
    if (onboarding || dirty) tg.setMain({ text: onboarding ? "شروع ✨" : "ذخیره تغییرات", onClick: save });
    else tg.setMain(null);
  }

  async function save() {
    if (saving) return;
    if (!commits.every((c) => c())) return;
    let problem = null;
    if (!draft.levels.length) problem = MSG.needOneLevel;
    else if (!draft.fields.length && !draft.keywords.length) problem = MSG.needFieldOrKeyword;
    if (problem) {
      tg.haptic.notify("error");
      await tg.alert(problem);
      return;
    }
    saving = true;
    tg.mainProgress(true);
    try {
      const r = await api.saveProfile(draft, mode);
      state.profile = r.profile;
      state.user = r.user;
      tg.mainProgress(false);
      tg.setMain(null);
      tg.setClosingConfirmation(false);
      tg.haptic.notify("success");
      emit("profile");
      toast(`${onboarding ? "پروفایلتان ساخته شد!" : "ذخیره شد."} ${backfillText(r.queued)}`, "check");
      onSaved();
    } catch (e) {
      tg.mainProgress(false);
      tg.haptic.notify("error");
      await tg.alert(e.message);
    } finally {
      saving = false;
    }
  }

  repaint();
  return view;
}
