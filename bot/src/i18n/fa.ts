// All user-facing text. Persian, right-to-left. HTML parse mode.
// To add another language later, copy this file and pick by user setting.

const FA_DIGITS = "۰۱۲۳۴۵۶۷۸۹";

/** 2027 -> "۲۰۲۷" */
export function faNum(n: number | string): string {
  return String(n).replace(/[0-9]/g, (d) => FA_DIGITS[Number(d)]!);
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Persian list separator. */
export const joinFa = (items: string[]) => items.join("، ");

const persianDate = new Intl.DateTimeFormat("fa-IR-u-ca-persian-nu-arabext", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2027-01-31" -> "۱۱ بهمن ۱۴۰۵ (31 Jan 2027)" */
export function faDeadline(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  const gregorian = `${d.getUTCDate()} ${MONTHS_EN[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  return `${persianDate.format(d)} (${gregorian})`;
}

/** "SE" -> "🇸🇪" */
export function flag(code: string): string {
  if (!/^[A-Z]{2}$/.test(code)) return "";
  return String.fromCodePoint(...[...code].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}

/** Escapes text for use inside an HTML attribute value. */
export const escapeAttr = (s: string) => escapeHtml(s).replace(/"/g, "&quot;");

const TOTAL_STEPS = 7;
const stepOf = (n: number) => `<b>مرحلهٔ ${faNum(n)} از ${faNum(TOTAL_STEPS)}</b>`;

export const fa = {
  welcome:
    "سلام! 👋\n\n" +
    "من <b>اپلای‌فایندر</b> هستم. موقعیت‌های تازهٔ تحصیلی و پژوهشی دانشگاه‌های دنیا " +
    "(دکتری، پسادکتری، ارشد بورسیه‌دار، دستیار پژوهشی و هیئت علمی) را جمع می‌کنم " +
    "و فقط آن‌هایی را برایتان می‌فرستم که با شرایط شما جور باشد.\n\n" +
    "چند سؤال کوتاه می‌پرسم تا پروفایلتان ساخته شود. " +
    "بعداً هم با /profile همه‌چیز را می‌توانید تغییر دهید.",
  welcomeBack:
    "خوش برگشتید! 👋 پروفایلتان این است. برای تغییر هر بخش، دکمهٔ همان بخش را بزنید.",

  levelsPrompt:
    `${stepOf(1)}\n\nدنبال چه موقعیتی هستید؟\n` +
    "هر تعداد که لازم است انتخاب کنید و بعد «ادامه» را بزنید.",
  fieldsPrompt:
    `${stepOf(2)}\n\nرشته یا حوزهٔ کاری‌تان چیست؟\n` +
    "یک حوزه را باز کنید و زیرشاخه‌ها را انتخاب کنید، یا «کل این حوزه» را بزنید.",
  areaPrompt: (area: string) =>
    `حوزهٔ <b>${area}</b>\n\nزیرشاخه‌های مورد نظرتان را انتخاب کنید، یا «کل این حوزه» را بزنید.`,
  keywordsPrompt: (current: string[]) =>
    `${stepOf(3)}\n\n<b>کلیدواژه‌ها</b> (اختیاری)\n\n` +
    "اگر موضوع مشخصی در نظر دارید، کلیدواژه‌ها را <b>به انگلیسی</b> و جدا با کاما بفرستید؛ " +
    "چون بیشتر آگهی‌ها انگلیسی‌اند.\n" +
    "مثال: <code>machine learning, robotics, battery</code>\n\n" +
    "موقعیتی برایتان فرستاده می‌شود که با حوزه‌های انتخابی‌تان جور باشد " +
    "یا یکی از این کلیدواژه‌ها در آن آمده باشد." +
    currentLine(current),
  excludePrompt: (current: string[]) =>
    `${stepOf(4)}\n\n<b>کلیدواژه‌های حذفی</b> (اختیاری)\n\n` +
    "آگهی‌هایی که این کلمات را داشته باشند برایتان فرستاده نمی‌شوند. " +
    "به انگلیسی و جدا با کاما بفرستید.\n" +
    "مثال: <code>teaching, part-time</code>" +
    currentLine(current),
  countriesPrompt:
    `${stepOf(5)}\n\nدر کدام کشورها؟\n` +
    "یک منطقه را باز کنید و کشورها را انتخاب کنید، یا «همه‌جا» را بزنید.",
  regionPrompt: (region: string) =>
    `منطقهٔ <b>${region}</b>\n\nکشورهای مورد نظرتان را انتخاب کنید، یا «کل این منطقه» را بزنید.`,
  fundingPrompt:
    `${stepOf(6)}\n\nفقط موقعیت‌های <b>دارای بودجه</b> (حقوق، کمک‌هزینه یا بورسیه) را بفرستم؟`,
  frequencyPrompt:
    `${stepOf(7)}\n\nهر چند وقت یک‌بار موقعیت‌های تازه را برایتان بفرستم؟`,
  done: (summary: string) =>
    `✅ <b>پروفایلتان ساخته شد!</b>\n\n${summary}\n\n` +
    "از این به بعد موقعیت‌های تازه‌ای را که با شرایطتان جور باشد برایتان می‌فرستم. " +
    "هر وقت خواستید، با /profile تنظیمات را تغییر دهید.",
  saved: "ذخیره شد ✅",
  backfill: (n: number) =>
    n > 0
      ? `🔎 ${faNum(n)} موقعیت باز با پروفایل شما جور است. طبق زمان‌بندی ارسال، برایتان می‌فرستم.`
      : "🔎 فعلاً موقعیت بازی با این پروفایل پیدا نشد. هر موقعیت تازه‌ای که پیدا شود خبرتان می‌کنم.",

  keywordsSaved: (words: string[]) => `ثبت شد: <code>${escapeHtml(words.join(", "))}</code>`,
  keywordsNotEnglish:
    "لطفاً کلیدواژه‌ها را به <b>انگلیسی</b> بنویسید؛ آگهی‌ها انگلیسی‌اند و کلمات فارسی در آن‌ها پیدا نمی‌شوند.",
  keywordsEmpty: "کلیدواژه‌ای پیدا نکردم. کلمات را جدا با کاما بفرستید.",
  keywordsTooMany: (max: number) => `حداکثر ${faNum(max)} کلیدواژه می‌توانید ثبت کنید.`,

  needOneLevel: "لطفاً حداقل یک مورد را انتخاب کنید.",
  needFieldOrKeyword:
    "چون هیچ حوزه‌ای انتخاب نکرده‌اید، حداقل یک کلیدواژه لازم است. یا برگردید و یک حوزه انتخاب کنید.",
  useButtons: "لطفاً از دکمه‌های پیام بالا استفاده کنید 👆",
  unknown: "متوجه نشدم 🤔 برای دیدن دستورها /help را بزنید.",
  notOnboarded: "هنوز پروفایلی نساخته‌اید. برای شروع /start را بزنید.",

  paused: "ارسال موقعیت‌ها متوقف شد ⏸\nهر وقت خواستید، /resume را بزنید.",
  resumed: "ارسال موقعیت‌ها دوباره فعال شد ▶️",
  stopConfirm:
    "مطمئنید؟ 🗑\n\nهمهٔ اطلاعات شما (پروفایل و موقعیت‌های ذخیره‌شده) پاک می‌شود " +
    "و دیگر پیامی برایتان نمی‌فرستم.",
  stopped: "اطلاعات شما پاک شد. اگر روزی برگشتید، /start را بزنید. موفق باشید! 🌱",
  stopCancelled: "باشد، چیزی پاک نشد 🙂",

  help:
    "<b>راهنما</b>\n\n" +
    "/start — شروع و ساخت پروفایل\n" +
    "/profile — دیدن و ویرایش پروفایل\n" +
    "/latest — آخرین موقعیت‌هایی که برایتان فرستاده شد\n" +
    "/saved — موقعیت‌های ذخیره‌شده (با یادآوری مهلت)\n" +
    "/explore — کاوش همهٔ موقعیت‌های باز یک کشور، با فیلتر مقطع، حوزه و بودجه\n" +
    "/suggest — پیشنهاد یک سایت یا منبع تازه\n" +
    "/pause — توقف موقت ارسال موقعیت‌ها\n" +
    "/resume — ادامهٔ ارسال\n" +
    "/stop — حذف حساب و همهٔ اطلاعات\n" +
    "/help — همین راهنما\n\n" +
    "📱 دکمهٔ «برنامه» کنار کادر پیام، همین کارها را در یک برنامهٔ کوچک داخل تلگرام انجام می‌دهد.\n\n" +
    "زیر هر پیام موقعیت‌ها: 💾 ذخیره (۷ روز و ۱ روز مانده به مهلت یادآوری می‌کنم) و " +
    "👎 نامرتبط (کمک می‌کند پیشنهادها بهتر شوند) و ℹ️ جزئیات (بودجه، شهریه، شرایط و نحوهٔ درخواست).\n\n" +
    "موقعیت‌ها از سایت‌های رسمی دانشگاه‌ها و پایگاه‌های آگهی دانشگاهی جمع می‌شوند. " +
    "همیشه شرایط و مهلت را در صفحهٔ اصلی آگهی بررسی کنید.",
  stats: (total: number, active: number) =>
    `👥 کاربران: ${faNum(total)}\n✅ فعال: ${faNum(active)}`,
  statsMore: (s: { saved: number; not_relevant: number; suggestions: number; postings: number }) =>
    `📄 موقعیت‌های ذخیره‌شده در پایگاه: ${faNum(s.postings)}\n` +
    `💾 ذخیره‌ها: ${faNum(s.saved)}\n👎 نامرتبط: ${faNum(s.not_relevant)}\n📮 پیشنهادها: ${faNum(s.suggestions)}`,

  lists: {
    savedTitle: (n: number) => `💾 <b>موقعیت‌های ذخیره‌شدهٔ شما (${faNum(n)})</b>`,
    savedEmpty: "هنوز موقعیتی ذخیره نکرده‌اید. زیر هر پیام موقعیت‌ها، دکمهٔ 💾 را بزنید.",
    savedFooter: "🗑 = حذف از فهرست. ۷ روز و ۱ روز مانده به هر مهلت یادآوری می‌کنم.",
    savedMore: (n: number) => `و ${faNum(n)} موقعیت دیگر با مهلت دورتر.`,
    latestTitle: (n: string) => `🕘 <b>${n} موقعیت آخری که برایتان فرستادم</b>`,
    latestEmpty: "هنوز موقعیتی برایتان فرستاده نشده. هر موقعیت تازه‌ای که با پروفایلتان جور باشد خبرتان می‌کنم.",
    savedOk: "ذخیره شد 💾 فهرست: /saved",
    alreadySaved: "قبلاً ذخیره شده بود 💾",
    removed: "از فهرست حذف شد 🗑",
    notRelevantOk: "ممنون، ثبت شد 👍",
    gone: "این موقعیت دیگر در دسترس نیست.",
  },

  explore: {
    title: "🔭 <b>کاوش موقعیت‌ها</b>",
    pickRegion:
      "🔭 <b>کاوش موقعیت‌ها</b>\n\n" +
      "همهٔ موقعیت‌های باز (مهلت‌نگذشته) یک کشور را ببینید، جدا از پروفایلتان.\n\n" +
      "اول منطقه را انتخاب کنید:",
    pickCountry: (region: string) => `🔭 کشور مورد نظر در «${region}» را انتخاب کنید:`,
    pickLevel: "🎓 مقطع را انتخاب کنید:",
    pickArea: "📚 حوزه را انتخاب کنید:",
    country: "🌍 کشور",
    level: "🎓 مقطع",
    area: "📚 حوزه",
    funding: "💶 بودجه",
    any: "همه",
    fundedOnly: "فقط دارای بودجه",
    found: (n: number) => `${faNum(n)} موقعیت باز پیدا شد.`,
    noneFound: "با این فیلترها موقعیت بازی پیدا نشد. فیلترها را بازتر کنید یا کشور دیگری را امتحان کنید.",
    resultsTitle: (country: string, total: number, page: number, pages: number) =>
      `🔭 <b>موقعیت‌های باز در ${country}</b> (${faNum(total)})` +
      (pages > 1 ? `\nصفحهٔ ${faNum(page)} از ${faNum(pages)}` : ""),
    resultsFooter: "💾 = ذخیره · ℹ️ = جزئیات کامل",
    btn: {
      open: "🔭 کاوش موقعیت‌های باز یک کشور",
      level: (v: string) => `🎓 مقطع: ${v}`,
      area: (v: string) => `📚 حوزه: ${v}`,
      fundedOnly: "💶 فقط دارای بودجه",
      show: (n: number) => `🔍 دیدن ${faNum(n)} موقعیت`,
      changeCountry: "🌍 تغییر کشور",
      changeFilters: "⚙️ تغییر فیلترها",
      next: "بعدی ⬅️",
      prev: "➡️ قبلی",
    },
  },

  miniApp: {
    /** Menu button next to the chat input (keep it short). */
    menuButton: "🔎 برنامه",
    openButton: "📱 باز کردن برنامه",
    keywordTooLong: (max: number) => `هر کلیدواژه حداکثر ${faNum(max)} حرف می‌تواند باشد.`,
    badRequest: "درخواست نامعتبر است. لطفاً دوباره تلاش کنید.",
    needOnboarding: "اول پروفایلتان را کامل کنید.",
  },

  reminders: {
    title: "⏰ <b>یادآوری مهلت موقعیت‌های ذخیره‌شده</b>",
    footer: "فهرست کامل: /saved",
  },

  suggest: {
    usage:
      "نشانی سایت یا توضیح منبع را بعد از دستور بنویسید، مثلاً:\n<code>/suggest https://www.example.edu/jobs</code>",
    thanks: "ممنون! پیشنهادتان ثبت شد و بررسی می‌شود 🙏",
    adminNote: (chatId: number, text: string) => `📮 <b>پیشنهاد منبع</b> (از ${chatId}):\n${escapeHtml(text)}`,
  },

  admin: {
    sourcesTitle: "📡 <b>وضعیت منابع</b> (آخرین اجرای جمع‌آوری)",
    sourcesEmpty: "هنوز گزارشی از جمع‌آوری نرسیده.",
    failures: "خطای پیاپی",
    newItems: "مورد تازه",
    alert: (source: string, n: number, error: string) =>
      `🚨 <b>منبع ${escapeHtml(source)}</b> در ${faNum(n)} اجرای پیاپی خطا داده:\n<code>${escapeHtml(error.slice(0, 300))}</code>`,
  },

  profile: {
    title: "📋 <b>پروفایل شما</b>",
    levels: "🎓 موقعیت",
    fields: "📚 حوزه",
    keywords: "🔑 کلیدواژه‌ها",
    exclude: "🚫 کلیدواژه‌های حذفی",
    countries: "🌍 کشورها",
    funding: "💰 بودجه",
    frequency: "⏰ ارسال",
    status: "📶 وضعیت",
    none: "—",
    anywhere: "همه‌جا",
    wholeArea: (area: string) => `کل ${area}`,
    fundedOnly: "فقط دارای بودجه",
    anyFunding: "همه موقعیت‌ها",
    active: "فعال",
    pausedStatus: "متوقف",
  },

  digest: {
    header: {
      instant: (n: number) => `🆕 <b>${faNum(n)} موقعیت تازه برای شما</b>`,
      daily: (n: number) => `📬 <b>خلاصهٔ روزانه: ${faNum(n)} موقعیت تازه</b>`,
      weekly: (n: number) => `📬 <b>خلاصهٔ هفتگی: ${faNum(n)} موقعیت تازه</b>`,
    },
    page: (i: number, total: number) => ` (${faNum(i)} از ${faNum(total)})`,
    funded: "💰 دارای بودجه",
    unfunded: "💰 بدون بودجه",
    fundingUnknown: "💰 بودجه: نامشخص",
    deadline: (date: string, days: number) => `⏳ مهلت: ${date} · ${faNum(days)} روز مانده`,
    noDeadline: "⏳ مهلت: در صفحهٔ آگهی",
    deadlineNote: (note: string) => `⏰ مهلت: ${note}`,
    tuition: "🏷 شهریه",
    severalEuropean: "🇪🇺 چند کشور اروپایی",
    dropped: (n: number) =>
      `➕ ${faNum(n)} موقعیت دیگر هم بود که جا نشد. ` +
      "اگر تعدادشان زیاد است، با /profile حوزه یا کشورها را محدودتر کنید.",
    footer:
      "شرایط و مهلت را همیشه در صفحهٔ اصلی آگهی بررسی کنید.\n" +
      "💾 ذخیره (با یادآوری مهلت) · 👎 نامرتبط · ℹ️ جزئیات بیشتر · تنظیمات: /profile",
  },

  details: {
    sections: {
      funding: "💶 بودجه و بورسیه",
      tuition: "🏷 شهریه",
      requirements: "✅ شرایط پذیرش",
      language: "🗣 مدرک زبان",
      eligibility: "🌍 چه کسانی می‌توانند درخواست دهند",
      how_to_apply: "📝 نحوهٔ درخواست و مدارک",
      start: "🗓 شروع",
      duration: "⏳ مدت",
    },
    none: "جزئیات بیشتری در آگهی پیدا نشد. برای اطلاعات کامل صفحهٔ آگهی را باز کنید.",
    note: "جزئیات بالا عیناً از خود آگهی و به زبان اصلی آن نقل شده است؛ مرجع نهایی صفحهٔ آگهی است. پیش از درخواست، شرایط و مهلت را آنجا بررسی کنید.",
    link: "🔗 صفحهٔ آگهی",
    save: "💾 ذخیره",
  },

  frequency: {
    instant: "فوری",
    daily: "روزانه",
    weekly: "هفتگی",
  },

  btn: {
    start: "شروع ✨",
    next: "ادامه ⬅️",
    back: "➡️ بازگشت",
    done: "تمام ✅",
    wholeArea: "کل این حوزه",
    wholeRegion: "کل این منطقه",
    anywhere: "همه‌جا 🌍",
    allEurope: "همهٔ اروپا 🇪🇺",
    skip: "رد شدن ⬅️",
    keep: "بدون تغییر ⬅️",
    clear: "پاک کردن همه 🗑",
    fundedOnly: "بله، فقط دارای بودجه",
    anyFunding: "نه، همه را بفرست",
    instant: "فوری (هر بار که موقعیت تازه پیدا شد)",
    daily: "روزانه (یک پیام در روز)",
    weekly: "هفتگی (یک پیام در هفته)",
    editLevels: "✏️ موقعیت",
    editFields: "✏️ حوزه",
    editKeywords: "✏️ کلیدواژه‌ها",
    editExclude: "✏️ کلیدواژه‌های حذفی",
    editCountries: "✏️ کشورها",
    editFunding: "✏️ بودجه",
    editFrequency: "✏️ زمان ارسال",
    pause: "⏸ توقف موقت",
    resume: "▶️ ادامهٔ ارسال",
    stopYes: "بله، همه را پاک کن",
    stopNo: "نه، منصرف شدم",
  },

  commands: [
    { command: "start", description: "شروع و ساخت پروفایل" },
    { command: "profile", description: "دیدن و ویرایش پروفایل" },
    { command: "latest", description: "آخرین موقعیت‌های فرستاده‌شده" },
    { command: "saved", description: "موقعیت‌های ذخیره‌شده" },
    { command: "explore", description: "کاوش موقعیت‌های باز یک کشور" },
    { command: "suggest", description: "پیشنهاد منبع تازه" },
    { command: "pause", description: "توقف موقت ارسال" },
    { command: "resume", description: "ادامهٔ ارسال" },
    { command: "stop", description: "حذف حساب و همهٔ اطلاعات" },
    { command: "help", description: "راهنما" },
  ],
  botDescription:
    "موقعیت‌های تازهٔ دکتری، پسادکتری، ارشد بورسیه‌دار و دستیار پژوهشی در دانشگاه‌های دنیا، " +
    "متناسب با رشته و کشورهای مورد نظر شما. برای شروع /start را بزنید.",
  botShortDescription: "موقعیت‌های تازهٔ تحصیلی و پژوهشی دانشگاه‌های دنیا، متناسب با شما",
};

function currentLine(current: string[]): string {
  return current.length
    ? `\n\nفعلاً ثبت‌شده: <code>${escapeHtml(current.join(", "))}</code>`
    : "";
}
