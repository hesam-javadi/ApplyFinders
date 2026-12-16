import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";

import { parseKeywords, toggleArea, toggleField, toggleRegions } from "../src/bot";
import { REGIONS } from "../src/data/countries";
import { FIELD_AREAS } from "../src/data/fields";
import { LEVEL_CODES } from "../src/data/levels";
import { emptyProfile } from "../src/db";
import { faNum } from "../src/i18n/fa";
import { profileSummary } from "../src/screens";

describe("in sync with the collector", () => {
  it("has a Persian label for exactly the collector's field codes", () => {
    const botCodes = FIELD_AREAS.flatMap((a) => [a.code, ...a.items.map((i) => i.code)]);
    expect(botCodes.sort()).toEqual([...env.COLLECTOR_FIELD_CODES].sort());
  });

  it("has the collector's levels", () => {
    expect([...LEVEL_CODES].sort()).toEqual([...env.COLLECTOR_LEVEL_CODES].sort());
  });

  it("uses unique two-letter country codes", () => {
    const codes = REGIONS.flatMap((r) => r.items.map((c) => c.code));
    expect(new Set(codes).size).toBe(codes.length);
    codes.forEach((c) => expect(c).toMatch(/^[A-Z]{2}$/));
  });
});

describe("field toggles", () => {
  it("collapses to the area code when every sub-field is picked", () => {
    let f: string[] = [];
    for (const code of ["math.pure", "math.applied", "math.stats"]) f = toggleField(f, code);
    expect(f).toEqual(["math"]);
  });

  it("unticking one sub-field of a whole area keeps the others", () => {
    expect(toggleField(["math"], "math.pure")).toEqual(["math.applied", "math.stats"]);
  });

  it("area toggle replaces its sub-fields, and clears on second tap", () => {
    expect(toggleArea(["cs.ml", "math.pure"], "cs")).toEqual(["math.pure", "cs"]);
    expect(toggleArea(["math.pure", "cs"], "cs")).toEqual(["math.pure"]);
  });

  it("ignores unknown codes", () => {
    expect(toggleField(["cs"], "nope.x")).toEqual(["cs"]);
    expect(toggleArea(["cs"], "nope")).toEqual(["cs"]);
  });
});

describe("country toggles", () => {
  it("selects a whole region and clears it again", () => {
    const on = toggleRegions(["US"], ["dach"]);
    expect(on).toEqual(["US", "DE", "AT", "CH"]);
    expect(toggleRegions(on, ["dach"])).toEqual(["US"]);
  });

  it("partial region selection gets completed, not cleared", () => {
    expect(toggleRegions(["DE"], ["dach"])).toEqual(["DE", "AT", "CH"]);
  });
});

describe("keywords", () => {
  it("splits on commas (Latin and Persian), trims, lowercases, dedupes", () => {
    expect(parseKeywords("Deep  Learning, robotics،ROBOTICS;\nbattery")).toEqual({
      words: ["deep learning", "robotics", "battery"],
    });
  });

  it("refuses Persian text, empty input and too many words", () => {
    expect(parseKeywords("رباتیک")).toHaveProperty("error");
    expect(parseKeywords(" , ,")).toHaveProperty("error");
    expect(parseKeywords(Array.from({ length: 21 }, (_, i) => `w${i}`).join(","))).toHaveProperty("error");
  });
});

describe("Persian formatting", () => {
  it("converts digits", () => {
    expect(faNum(2027)).toBe("۲۰۲۷");
    expect(faNum("7 days")).toBe("۷ days");
  });

  it("summary escapes HTML in user keywords and says anywhere for no countries", () => {
    const p = { ...emptyProfile(), keywords: ["<b>x</b>"] };
    const text = profileSummary({ paused: false, digestMode: "daily" }, p);
    expect(text).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(text).toContain("همه‌جا");
    expect(text).toContain("روزانه");
  });
});
