// Persian labels for the collector's field taxonomy
// (collector/applyfinders/taxonomy.yaml). A test checks the codes stay in sync.
// A profile may hold an area code ("cs" = the whole area) or sub-field codes.

export interface Group {
  code: string;
  fa: string;
  items: { code: string; fa: string }[];
}

export const FIELD_AREAS: Group[] = [
  {
    code: "cs",
    fa: "علوم کامپیوتر",
    items: [
      { code: "cs.ml", fa: "یادگیری ماشین و هوش مصنوعی" },
      { code: "cs.cv", fa: "بینایی ماشین و پردازش تصویر" },
      { code: "cs.nlp", fa: "پردازش زبان طبیعی" },
      { code: "cs.robotics", fa: "رباتیک" },
      { code: "cs.security", fa: "امنیت سایبری و رمزنگاری" },
      { code: "cs.systems", fa: "سیستم‌ها و محاسبات توزیع‌شده" },
      { code: "cs.data", fa: "علم داده و پایگاه داده" },
      { code: "cs.hci", fa: "تعامل انسان و کامپیوتر" },
      { code: "cs.theory", fa: "الگوریتم و نظریه محاسبات" },
      { code: "cs.se", fa: "مهندسی نرم‌افزار" },
      { code: "cs.quantum", fa: "محاسبات کوانتومی" },
    ],
  },
  {
    code: "eng",
    fa: "مهندسی",
    items: [
      { code: "eng.electrical", fa: "برق و الکترونیک" },
      { code: "eng.mechanical", fa: "مکانیک" },
      { code: "eng.civil", fa: "عمران" },
      { code: "eng.chemical", fa: "مهندسی شیمی" },
      { code: "eng.materials", fa: "مواد و متالورژی" },
      { code: "eng.aero", fa: "هوافضا" },
      { code: "eng.biomedical", fa: "مهندسی پزشکی" },
      { code: "eng.energy", fa: "انرژی و انرژی‌های تجدیدپذیر" },
      { code: "eng.control", fa: "کنترل و اتوماسیون" },
    ],
  },
  {
    code: "phys",
    fa: "فیزیک و نجوم",
    items: [
      { code: "phys.astro", fa: "نجوم و اخترفیزیک" },
      { code: "phys.condensed", fa: "ماده چگال" },
      { code: "phys.quantum", fa: "فیزیک کوانتومی" },
      { code: "phys.particle", fa: "فیزیک ذرات و هسته‌ای" },
      { code: "phys.optics", fa: "اپتیک و لیزر" },
    ],
  },
  {
    code: "chem",
    fa: "شیمی",
    items: [
      { code: "chem.organic", fa: "شیمی آلی" },
      { code: "chem.inorganic", fa: "شیمی معدنی" },
      { code: "chem.physical", fa: "شیمی فیزیک و محاسباتی" },
      { code: "chem.analytical", fa: "شیمی تجزیه" },
    ],
  },
  {
    code: "math",
    fa: "ریاضی و آمار",
    items: [
      { code: "math.pure", fa: "ریاضی محض" },
      { code: "math.applied", fa: "ریاضی کاربردی و بهینه‌سازی" },
      { code: "math.stats", fa: "آمار و احتمال" },
    ],
  },
  {
    code: "bio",
    fa: "زیست‌شناسی و علوم زیستی",
    items: [
      { code: "bio.molecular", fa: "زیست مولکولی و ژنتیک" },
      { code: "bio.micro", fa: "میکروبیولوژی و ایمنی‌شناسی" },
      { code: "bio.eco", fa: "بوم‌شناسی و تکامل" },
      { code: "bio.neuro", fa: "علوم اعصاب" },
      { code: "bio.compbio", fa: "بیوانفورماتیک" },
      { code: "bio.biotech", fa: "زیست‌فناوری" },
    ],
  },
  {
    code: "med",
    fa: "پزشکی و سلامت",
    items: [
      { code: "med.clinical", fa: "پژوهش بالینی" },
      { code: "med.public", fa: "سلامت عمومی و اپیدمیولوژی" },
      { code: "med.pharma", fa: "داروسازی" },
      { code: "med.nursing", fa: "پرستاری و توانبخشی" },
      { code: "med.dentistry", fa: "دندان‌پزشکی" },
      { code: "med.vet", fa: "دامپزشکی" },
    ],
  },
  {
    code: "earth",
    fa: "علوم زمین و محیط زیست",
    items: [
      { code: "earth.climate", fa: "اقلیم و علوم جو" },
      { code: "earth.geo", fa: "زمین‌شناسی و ژئوفیزیک" },
      { code: "earth.env", fa: "محیط زیست و پایداری" },
      { code: "earth.agri", fa: "کشاورزی و علوم غذایی" },
    ],
  },
  {
    code: "econ",
    fa: "اقتصاد و مدیریت",
    items: [
      { code: "econ.econ", fa: "اقتصاد" },
      { code: "econ.finance", fa: "مالی و حسابداری" },
      { code: "econ.mgmt", fa: "مدیریت و بازاریابی" },
    ],
  },
  {
    code: "social",
    fa: "علوم اجتماعی",
    items: [
      { code: "social.psych", fa: "روان‌شناسی" },
      { code: "social.soc", fa: "جامعه‌شناسی و مردم‌شناسی" },
      { code: "social.pol", fa: "علوم سیاسی و روابط بین‌الملل" },
      { code: "social.edu", fa: "علوم تربیتی" },
      { code: "social.geo", fa: "شهرسازی و جغرافیای انسانی" },
      { code: "social.comm", fa: "ارتباطات و رسانه" },
    ],
  },
  {
    code: "hum",
    fa: "علوم انسانی و هنر",
    items: [
      { code: "hum.history", fa: "تاریخ و باستان‌شناسی" },
      { code: "hum.philosophy", fa: "فلسفه و الهیات" },
      { code: "hum.lang", fa: "زبان‌شناسی و ادبیات" },
      { code: "hum.arts", fa: "هنر، معماری و طراحی" },
    ],
  },
  {
    code: "law",
    fa: "حقوق",
    items: [{ code: "law.law", fa: "حقوق" }],
  },
];
