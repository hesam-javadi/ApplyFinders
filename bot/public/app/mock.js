// In-memory stand-in for the Worker's /api/* (PLAN.md section 4), used when the
// app is opened outside Telegram or with ?mock=1. Nothing leaves the browser.
//
// URL switches (all optional):
//   ?scenario=default | empty | new   which user fixture to load (new = not onboarded)
//   ?fail=401 | 500                   every call fails with that status
//   ?delay=ms                         simulated latency (default 250)
import { normalizeFields, parseKeywordInput } from "./rules.js";

const params = new URLSearchParams(location.search);
const scenario = params.get("scenario") || "default";
const fail = Number(params.get("fail")) || 0;
const delay = Number(params.get("delay") ?? 250);
const PAGE_SIZE = 20;
const EU = "EU";

const load = (name) => fetch(new URL(`./fixtures/${name}.json`, import.meta.url)).then((r) => r.json());

const db = (async () => {
  const [taxonomy, postings, users] = await Promise.all([load("taxonomy"), load("postings"), load("users")]);
  const u = structuredClone(users[scenario] ?? users.default);
  const today = todayUtc();
  for (const p of postings) p.deadline = p.deadlineInDays === null ? null : addDays(today, p.deadlineInDays);
  return {
    taxonomy,
    postings,
    user: u.user,
    profile: u.profile,
    saved: new Set(u.saved),
    latest: u.latest,
    hidden: new Set(),
  };
})();

function todayUtc() {
  return new Date().toISOString().slice(0, 10);
}
function addDays(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const ok = (body) => ({ status: 200, body });
const err = (status, error, message) => ({ status, body: message ? { error, message } : { error } });

export async function handle(method, path, body) {
  await new Promise((r) => setTimeout(r, delay));
  if (fail) return err(fail, fail === 401 ? "unauthorized" : "server_error");
  const s = await db;
  const url = new URL(path, location.origin);
  const q = url.searchParams;
  const parts = url.pathname.replace(/^\/api\//, "").split("/");
  const route = `${method} ${parts[0]}${parts[1] ? "/:x" : ""}`;
  const countryIndex = new Map(s.taxonomy.regions.flatMap((r) => r.items.map((c) => [c.code, c])));
  const european = new Set(
    s.taxonomy.regions
      .filter((r) => s.taxonomy.europeRegions.includes(r.code))
      .flatMap((r) => r.items.map((c) => c.code)),
  );

  const toItem = (p) => ({
    id: p.id,
    url: p.url,
    title: p.title,
    institution: p.institution,
    countries: p.countries.filter((c) => c !== EU).map((c) => countryIndex.get(c) ?? { code: c, fa: c, flag: "" }),
    severalEuropean: p.countries.includes(EU),
    levels: p.levels,
    funded: p.funded,
    deadline: p.deadline,
    saved: s.saved.has(p.id),
  });
  const byId = (id) => s.postings.find((p) => p.id === Number(id));
  const byDeadline = (a, b) =>
    (a.deadline === null) - (b.deadline === null) || (a.deadline ?? "").localeCompare(b.deadline ?? "") || b.id - a.id;

  const openMatches = (filters) => {
    const today = todayUtc();
    return s.postings.filter(
      (p) =>
        (p.deadline === null || p.deadline >= today) &&
        !s.hidden.has(p.id) &&
        (!filters.level || p.levels.includes(filters.level)) &&
        (!filters.area || p.fields.some((f) => f === filters.area || f.startsWith(`${filters.area}.`))) &&
        (!filters.funded || p.funded !== false),
    );
  };
  const inCountry = (p, code) => p.countries.includes(code) || (european.has(code) && p.countries.includes(EU));
  const filters = { level: q.get("level") || "", area: q.get("area") || "", funded: q.get("funded") === "1" };

  switch (route) {
    case "GET bootstrap":
      return ok({
        user: s.user,
        profile: s.profile,
        taxonomy: s.taxonomy,
        counts: { saved: s.saved.size, latest: s.latest.length },
      });

    case "GET explore": {
      const country = q.get("country");
      if (!countryIndex.has(country)) return err(400, "bad_request", "کشور نامعتبر است.");
      const page = Math.max(0, Number(q.get("page")) || 0);
      const all = openMatches(filters)
        .filter((p) => inCountry(p, country))
        .sort(byDeadline);
      return ok({
        total: all.length,
        page,
        pageSize: PAGE_SIZE,
        items: all.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map(toItem),
      });
    }

    case "GET explore/:x": {
      if (parts[1] !== "counts") break;
      const matches = openMatches(filters);
      const counts = {};
      for (const code of countryIndex.keys()) {
        const n = matches.filter((p) => inCountry(p, code)).length;
        if (n) counts[code] = n;
      }
      return ok({ counts });
    }

    case "GET saved": {
      const items = s.postings.filter((p) => s.saved.has(p.id)).sort(byDeadline);
      return ok({ total: items.length, items: items.slice(0, 200).map(toItem) });
    }

    case "GET latest":
      return ok({ items: s.latest.map(byId).filter(Boolean).slice(0, 30).map(toItem) });

    case "GET postings/:x": {
      const p = byId(parts[1]);
      return p ? ok({ item: { ...toItem(p), details: p.details } }) : err(404, "not_found");
    }

    case "POST saved": {
      const p = byId(body?.id);
      if (!p) return err(404, "not_found");
      const already = s.saved.has(p.id);
      s.saved.add(p.id);
      return ok({ result: already ? "already" : "saved" });
    }

    case "DELETE saved/:x":
      s.saved.delete(Number(parts[1]));
      return ok({ ok: true });

    case "POST hidden": {
      const p = byId(body?.id);
      if (!p) return err(404, "not_found");
      s.hidden.add(p.id);
      return ok({ ok: true });
    }

    case "PUT profile":
      return saveProfile(s, body);

    case "PUT paused":
      if (!s.user.onboarded) return err(400, "bad_request", "هنوز پروفایلی نساخته‌اید.");
      s.user.paused = Boolean(body?.paused);
      return ok({ user: s.user });
  }
  return err(404, "not_found");
}

function saveProfile(s, body) {
  const t = s.taxonomy;
  const p = body?.profile;
  if (!p || !["instant", "daily", "weekly"].includes(body.digestMode))
    return err(400, "bad_request", "درخواست نامعتبر است.");
  const levelCodes = t.levels.map((l) => l.code);
  const countryCodes = new Set(t.regions.flatMap((r) => r.items.map((c) => c.code)));
  const levels = [...new Set(p.levels)].filter((l) => levelCodes.includes(l));
  const fields = normalizeFields(t.areas, p.fields ?? []);
  const countries = [...new Set(p.countries)].filter((c) => countryCodes.has(c));
  if (!levels.length) return err(400, "bad_request", "لطفاً حداقل یک مورد را انتخاب کنید.");
  const kw = parseKeywordInput((p.keywords ?? []).join(","), [], t.limits);
  if (kw.error) return err(400, "bad_request", kw.error);
  const ex = parseKeywordInput((p.excludeKeywords ?? []).join(","), [], t.limits);
  if (ex.error) return err(400, "bad_request", ex.error);
  if (!fields.length && !kw.words.length) {
    return err(
      400,
      "bad_request",
      "چون هیچ حوزه‌ای انتخاب نکرده‌اید، حداقل یک کلیدواژه لازم است. یا برگردید و یک حوزه انتخاب کنید.",
    );
  }
  s.profile = {
    levels,
    fields,
    keywords: kw.words,
    excludeKeywords: ex.words,
    countries,
    fundedOnly: Boolean(p.fundedOnly),
  };
  s.user = { ...s.user, onboarded: true, digestMode: body.digestMode };
  // A rough re-match, enough to show a number.
  const today = todayUtc();
  const queued = s.postings.filter(
    (x) =>
      (x.deadline === null || x.deadline >= today) &&
      x.levels.some((l) => levels.includes(l)) &&
      (!countries.length || x.countries.some((c) => countries.includes(c))) &&
      (!s.profile.fundedOnly || x.funded !== false) &&
      (x.fields.some((f) => fields.includes(f) || fields.includes(f.split(".")[0])) ||
        kw.words.some((w) => x.title.toLowerCase().includes(w))),
  ).length;
  return ok({ user: s.user, profile: s.profile, queued });
}
