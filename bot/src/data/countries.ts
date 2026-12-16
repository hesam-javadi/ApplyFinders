import type { Group } from "./fields";

// Regions shown during onboarding. Codes are ISO 3166-1 alpha-2, as the collector
// writes them. A profile stores country codes only; an empty list means anywhere.
export const REGIONS: Group[] = [
  {
    code: "nordic",
    fa: "کشورهای شمال اروپا",
    items: [
      { code: "SE", fa: "سوئد" },
      { code: "NO", fa: "نروژ" },
      { code: "DK", fa: "دانمارک" },
      { code: "FI", fa: "فنلاند" },
      { code: "IS", fa: "ایسلند" },
    ],
  },
  {
    code: "dach",
    fa: "آلمان، اتریش و سوئیس",
    items: [
      { code: "DE", fa: "آلمان" },
      { code: "AT", fa: "اتریش" },
      { code: "CH", fa: "سوئیس" },
    ],
  },
  {
    code: "west",
    fa: "هلند، بلژیک و فرانسه",
    items: [
      { code: "NL", fa: "هلند" },
      { code: "BE", fa: "بلژیک" },
      { code: "LU", fa: "لوکزامبورگ" },
      { code: "FR", fa: "فرانسه" },
    ],
  },
  {
    code: "ukie",
    fa: "بریتانیا و ایرلند",
    items: [
      { code: "GB", fa: "بریتانیا" },
      { code: "IE", fa: "ایرلند" },
    ],
  },
  {
    code: "south",
    fa: "جنوب اروپا",
    items: [
      { code: "IT", fa: "ایتالیا" },
      { code: "ES", fa: "اسپانیا" },
      { code: "PT", fa: "پرتغال" },
      { code: "GR", fa: "یونان" },
      { code: "CY", fa: "قبرس" },
      { code: "MT", fa: "مالت" },
    ],
  },
  {
    code: "east",
    fa: "اروپای مرکزی و شرقی",
    items: [
      { code: "PL", fa: "لهستان" },
      { code: "CZ", fa: "جمهوری چک" },
      { code: "SK", fa: "اسلواکی" },
      { code: "HU", fa: "مجارستان" },
      { code: "SI", fa: "اسلوونی" },
      { code: "HR", fa: "کرواسی" },
      { code: "EE", fa: "استونی" },
      { code: "LV", fa: "لتونی" },
      { code: "LT", fa: "لیتوانی" },
      { code: "RO", fa: "رومانی" },
      { code: "BG", fa: "بلغارستان" },
    ],
  },
  {
    code: "na",
    fa: "آمریکای شمالی",
    items: [
      { code: "US", fa: "آمریکا" },
      { code: "CA", fa: "کانادا" },
    ],
  },
  {
    code: "apac",
    fa: "آسیا و اقیانوسیه",
    items: [
      { code: "AU", fa: "استرالیا" },
      { code: "NZ", fa: "نیوزیلند" },
      { code: "JP", fa: "ژاپن" },
      { code: "KR", fa: "کره جنوبی" },
      { code: "CN", fa: "چین" },
      { code: "HK", fa: "هنگ‌کنگ" },
      { code: "TW", fa: "تایوان" },
      { code: "SG", fa: "سنگاپور" },
      { code: "MY", fa: "مالزی" },
    ],
  },
  {
    code: "me",
    fa: "ترکیه و خاورمیانه",
    items: [
      { code: "TR", fa: "ترکیه" },
      { code: "AE", fa: "امارات" },
      { code: "QA", fa: "قطر" },
      { code: "SA", fa: "عربستان" },
      { code: "OM", fa: "عمان" },
    ],
  },
];

/** Regions that make up the "all of Europe" shortcut. */
export const EUROPE_REGIONS = ["nordic", "dach", "west", "ukie", "south", "east"];

export const EUROPEAN_COUNTRIES: ReadonlySet<string> = new Set(
  REGIONS.filter((r) => EUROPE_REGIONS.includes(r.code)).flatMap((r) => r.items.map((c) => c.code)),
);

const faRegionNames = new Intl.DisplayNames(["fa"], { type: "region" });

/** Persian country name: our own list first, then the runtime's (ICU) names. */
export function countryName(code: string): string {
  for (const region of REGIONS) {
    const found = region.items.find((c) => c.code === code);
    if (found) return found.fa;
  }
  try {
    return faRegionNames.of(code) ?? code;
  } catch {
    return code;
  }
}
