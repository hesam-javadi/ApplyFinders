// Must match LEVELS in collector/applyfinders/models.py.
export const LEVELS = [
  { code: "masters", fa: "کارشناسی ارشد" },
  { code: "phd", fa: "دکتری" },
  { code: "postdoc", fa: "پسادکتری" },
  { code: "ra", fa: "دستیار پژوهشی" },
  { code: "faculty", fa: "هیئت علمی و مدرس" },
  { code: "scholarship", fa: "بورسیه تحصیلی" },
] as const;

export type Level = (typeof LEVELS)[number]["code"];

export const LEVEL_CODES: readonly string[] = LEVELS.map((l) => l.code);

export function levelName(code: string): string {
  return LEVELS.find((l) => l.code === code)?.fa ?? code;
}
