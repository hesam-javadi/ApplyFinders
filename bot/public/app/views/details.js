// Posting details: everything in ItemWithDetails, plus open / save / not relevant.
import { api } from "../api.js";
import * as tg from "../tg.js";
import { countriesLine, deadlineBlock, emit, errorBox, h, icon, metaChips, saveButton, toast } from "../ui.js";

// Same labels and order as the bot's ℹ️ message (fa.details.sections).
// The emoji is shown as the section's icon.
const SECTIONS = [
  ["funding", "💶", "بودجه و بورسیه"],
  ["tuition", "🏷", "شهریه"],
  ["requirements", "✅", "شرایط پذیرش"],
  ["language", "🗣", "مدرک زبان"],
  ["eligibility", "🌍", "چه کسانی می‌توانند درخواست دهند"],
  ["how_to_apply", "📝", "نحوهٔ درخواست و مدارک"],
  ["start", "🗓", "شروع"],
  ["duration", "⏳", "مدت"],
];

const detailsSkeleton = () =>
  h(
    "div.section.hero-card.skel",
    { role: "status", "aria-label": "در حال بارگذاری" },
    h("span.bar.w30"),
    h("span.bar.w90.tall"),
    h("span.bar.w70.tall"),
    h("span.bar.w45"),
    h("span.bar.w60"),
  );

export function detailsView(nav, listItem) {
  const el = h("section.view.details");
  let loaded = null;
  // The primary action, "open the posting", is Telegram's MainButton.
  const showMain = () => {
    if (loaded) tg.setMain({ text: "مشاهده و درخواست در صفحهٔ آگهی", onClick: () => tg.openLink(loaded.url) });
  };
  const view = { el, title: "جزئیات موقعیت", onShow: showMain, onHide: () => tg.setMain(null) };

  async function load() {
    el.replaceChildren(detailsSkeleton());
    try {
      const { item } = await api.posting(listItem.id);
      loaded = item;
      render(item);
      if (el.isConnected && !el.hidden) showMain();
    } catch (e) {
      if (e.kind === "not_found") emit("gone", listItem.id);
      el.replaceChildren(errorBox(e, e.kind === "not_found" ? null : load));
    }
  }

  function render(item) {
    const d = item.details ?? {};
    const where = countriesLine(item);
    const sections = SECTIONS.filter(([k]) => d[k]);
    // replaceChildren() would print a null as the text "null", so drop the empty parts.
    const parts = [
      h(
        "div.section.hero-card",
        null,
        where ? h("p.card-where", null, where) : null,
        h("h2.details-title", { dir: "auto" }, item.title),
        item.institution
          ? h("p.details-inst", null, icon("building", "sm"), h("bdi", { dir: "auto" }, item.institution))
          : null,
        metaChips(item),
        deadlineBlock(item.deadline, d.deadline_note),
        h(
          "div.actions",
          null,
          saveButton(item, true),
          h(
            "button.btn.btn-quiet.grow",
            { type: "button", onclick: () => hide(item) },
            icon("thumbDown", "sm"),
            "مرتبط نیست",
          ),
        ),
      ),
      sections.length
        ? h(
            "div.section.info-list",
            null,
            sections.map(([k, emoji, label]) =>
              h(
                "div.info",
                null,
                h("span.info-icon", { "aria-hidden": "true" }, emoji),
                h("div.info-body", null, h("h3.info-title", null, label), h("p.original", { dir: "auto" }, d[k])),
              ),
            ),
          )
        : null,
      h(
        "p.hint.note",
        null,
        sections.length
          ? "جزئیات بالا عیناً از خود آگهی و به زبان اصلی آن نقل شده است؛ مرجع نهایی صفحهٔ آگهی است. پیش از درخواست، شرایط و مهلت را آنجا بررسی کنید."
          : "جزئیات بیشتری در آگهی پیدا نشد. برای اطلاعات کامل صفحهٔ آگهی را باز کنید.",
      ),
    ];
    el.replaceChildren(...parts.filter(Boolean));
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
