// Posting details: everything in ItemWithDetails, plus open / save / not relevant.
import { api } from "../api.js";
import * as tg from "../tg.js";
import { countriesLine, deadlineEl, emit, errorBox, h, metaChips, saveButton, spinner, toast } from "../ui.js";

// Same labels and order as the bot's ℹ️ message (fa.details.sections).
const SECTIONS = [
  ["funding", "💶 بودجه و بورسیه"],
  ["tuition", "🏷 شهریه"],
  ["requirements", "✅ شرایط پذیرش"],
  ["language", "🗣 مدرک زبان"],
  ["eligibility", "🌍 چه کسانی می‌توانند درخواست دهند"],
  ["how_to_apply", "📝 نحوهٔ درخواست و مدارک"],
  ["start", "🗓 شروع"],
  ["duration", "⏳ مدت"],
];

export function detailsView(nav, listItem) {
  const el = h("section.view.details");
  const view = { el, title: "جزئیات موقعیت" };

  async function load() {
    el.replaceChildren(spinner());
    try {
      const { item } = await api.posting(listItem.id);
      render(item);
    } catch (e) {
      if (e.kind === "not_found") emit("gone", listItem.id);
      el.replaceChildren(errorBox(e, e.kind === "not_found" ? null : load));
    }
  }

  function render(item) {
    const d = item.details ?? {};
    const where = countriesLine(item);
    const sections = SECTIONS.filter(([k]) => d[k]);
    el.replaceChildren(
      h(
        "div.section",
        null,
        h("h2.details-title", { dir: "auto" }, item.title),
        item.institution ? h("p.card-inst", { dir: "auto" }, "🏛 ", h("bdi", null, item.institution)) : null,
        where ? h("p.card-where", null, where) : null,
        metaChips(item),
        deadlineEl("p", item.deadline, "⏳ "),
        d.deadline_note ? h("p.hint", null, "⏰ ", h("bdi", { dir: "auto" }, d.deadline_note)) : null,
        h(
          "div.actions",
          null,
          h("button.btn.btn-primary.grow", { type: "button", onclick: () => tg.openLink(item.url) }, "🔗 صفحهٔ آگهی"),
          saveButton(item),
        ),
      ),
      ...sections.map(([k, label]) =>
        h("div.section", null, h("h3.section-title", null, label), h("p.original", { dir: "auto" }, d[k])),
      ),
      h(
        "p.hint.note",
        null,
        sections.length
          ? "جزئیات بالا عیناً از خود آگهی و به زبان اصلی آن نقل شده است؛ مرجع نهایی صفحهٔ آگهی است. پیش از درخواست، شرایط و مهلت را آنجا بررسی کنید."
          : "جزئیات بیشتری در آگهی پیدا نشد. برای اطلاعات کامل صفحهٔ آگهی را باز کنید.",
      ),
      h("button.btn.btn-danger.wide", { type: "button", onclick: () => hide(item) }, "👎 مرتبط نیست"),
    );
  }

  async function hide(item) {
    const yes = await tg.confirm("این موقعیت دیگر در کاوش نشان داده نشود؟ این کار کمک می‌کند پیشنهادها بهتر شوند.");
    if (!yes) return;
    try {
      await api.hide(item.id);
      tg.haptic.notify("success");
      // Like 👎 in the chat: leaves Explore, stays in Saved/Latest.
      emit("hidden", item.id);
      toast("ممنون، ثبت شد 👍");
      nav.back(true);
    } catch (e) {
      tg.haptic.notify("error");
      toast(e.message);
    }
  }

  load();
  return view;
}
