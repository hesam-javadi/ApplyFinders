# ApplyFinders — Development Plan

A Telegram bot that finds new academic positions (Master's, PhD, postdoc, research assistant, funded scholarships) across many countries and notifies each user only about the ones that match their profile.

Constraint: **$0 running cost.** No paid server, no paid database, no paid APIs.

---

## 1. The core design problem: how to stay general

If you write one scraper per university, you will end up with 5 universities and a broken bot. There are tens of thousands of universities, and every site changes its HTML.

The way out is to **never target a university directly** unless you have to. Collect positions from layers that each cover many institutions at once, ordered from most general to least:

| Layer | What it is | Coverage per adapter | Effort |
|---|---|---|---|
| **1. Aggregators** | Sites that already collect positions from many universities | Hundreds–thousands of institutions, often whole regions | Low (RSS/API/one HTML layout) |
| **2. Recruitment platforms (ATS)** | Hiring software that many universities share | Every university using that platform | Medium (one adapter per platform) |
| **3. Generic extractors** | Standards that any site may follow: RSS/Atom feeds, `schema.org/JobPosting` JSON-LD, sitemaps | Any site that follows the standard | Medium, written once |
| **4. Custom scrapers** | Hand-written for one specific site | One site | High, last resort only |

**Rule:** a new country or university is added as **configuration** (a row in `sources.yaml` pointing to an existing adapter), not as new code. New code is only needed for a new *platform*.

### 1.1 Layer 1 — Aggregators (start here)

Candidates to evaluate in Phase 0 (check each one's RSS/API availability, terms of use and `robots.txt` — these change over time, so verify before building):

- **EURAXESS** — EU Commission portal; PhD/postdoc/researcher jobs across all of Europe plus partner countries.
- **FindAPhD / FindAMasters / FindAPostDoc** — global, strong UK/EU coverage, discipline-filtered feeds.
- **jobs.ac.uk** — UK and international academic jobs, RSS per category.
- **AcademicPositions** — Europe-heavy, many countries.
- **Nature Careers**, **Times Higher Education Jobs**, **HigherEdJobs** (US), **Inside Higher Ed Careers** (US).
- **ScholarshipDB**, **ScholarshipPortal**, **DAAD scholarship database** (Germany), **Study in Europe**-style portals for funded Master's.
- **AcademicTransfer** (Netherlands), **Jobbnorge** (Norway; also an ATS), **Varbi** (Sweden; also an ATS).
- **MathJobs / EconJobMarket / H-Net / PhilJobs** for discipline-specific coverage later.

Starting with 3–4 aggregators (e.g. EURAXESS + FindAPhD + jobs.ac.uk + AcademicPositions) already covers thousands of universities in dozens of countries.

### 1.2 Layer 2 — Recruitment platforms (ATS)

Many universities don't build their own job sites; they rent one. One adapter per platform unlocks every university on it:

- **Varbi** (most Swedish universities), **Jobbnorge** (Norwegian/Nordic), **ReachMee**
- **Workday** (many US/UK/Australian universities; has a JSON endpoint behind its job pages)
- **SAP SuccessFactors**, **Oracle Taleo / Oracle Recruiting Cloud**, **PeopleAdmin**, **Interfolio** (US faculty hiring), **TalentLink / Lumesse**

Adding a university then becomes:

```yaml
- id: kth
  adapter: varbi
  params: { org: kth }
  country: SE
```

### 1.3 Layer 3 — Generic extractors

Written once, usable on any URL:

- **RSS/Atom adapter** — takes any feed URL.
- **JSON-LD `JobPosting` adapter** — many job pages embed structured data for Google for Jobs (title, institution, location, `validThrough` deadline, `datePosted`). Parse with `extruct`. This gives clean fields with no site-specific code.
- **Sitemap adapter** — reads `sitemap.xml`, finds new URLs matching a pattern, then runs the JSON-LD extractor on them.

### 1.4 Layer 4 — Custom scrapers

Only for high-value sources that offer none of the above. Keep each one small and isolated so one site breaking never breaks the run.

### 1.5 About the word "position"

"New university application position" can mean two different things:

- **Positions/vacancies** (funded PhD, postdoc, RA, scholarship-funded Master's) — published continuously, ideal for "new item" notifications. **This plan targets these.**
- **Admission rounds** (a program opens applications for next intake) — mostly yearly, better handled later as "deadline reminders" from a curated program list. Listed as a Phase 5 extension.

---

## 2. Free architecture

```
 ┌───────────────────────────── GitHub (free) ─────────────────────────────┐
 │  GitHub Actions cron (every 3–6 h)                                       │
 │   Python collector:                                                      │
 │   sources.yaml → adapters → normalize → classify → dedupe                │
 │                          │                                               │
 └──────────────────────────┼───────────────────────────────────────────────┘
                            │ HTTPS POST /ingest (shared secret)
                            ▼
 ┌──────────────────────── Cloudflare (free) ──────────────────────────────┐
 │  Worker (TypeScript + grammY)                                            │
 │   • /telegram  ← Telegram webhook: /start, profile setup, settings      │
 │   • /ingest    ← new postings from the collector                         │
 │   • matcher: postings × user profiles → notification queue               │
 │   • Cron Trigger: drains the queue, sends messages within rate limits    │
 │  D1 (SQLite): users, profiles, postings, sent_log, sources_health        │
 └──────────────────────────────────────────────────────────────────────────┘
                            │
                            ▼
                     Telegram Bot API
```

### Why this split

- **Bot must answer instantly** (user taps a button) → needs an always-on HTTPS endpoint → **Cloudflare Workers** free tier (100k requests/day, webhook-based, no cold-start sleep like Render/Fly free tiers).
- **Scraping needs Python libraries, time and memory** → **GitHub Actions** (free for public repos; 2,000 min/month for private repos — a 5-minute run every 4 h ≈ 900 min/month, which fits).
- **Database** → **Cloudflare D1** (free SQLite, 5 GB, plenty). Doesn't expire or pause like Supabase free (pauses after inactivity) or Render free Postgres (deleted after 30 days).

### Free-tier gotchas to plan for

- GitHub disables scheduled workflows in a **public repo after 60 days with no commits**. Fix: the workflow commits a small `state/last_run.json`, or a monthly keep-alive commit.
- GitHub cron is **best-effort** — runs can be delayed by 10–30 minutes. Fine for this use case.
- Workers free: **10 ms CPU per request**. Matching must be cheap (SQL filters + simple keyword checks), and sending should be batched in the Cron Trigger rather than done inside `/ingest`.
- Telegram limits: ~**30 messages/second overall**, **1 message/second per chat**. Send **digests** (one message with up to N postings) instead of one message per posting.
- Secrets: `TELEGRAM_BOT_TOKEN`, `INGEST_SECRET`, `TELEGRAM_WEBHOOK_SECRET` live in Worker secrets and GitHub Actions secrets — never in the repo.

### Alternative if you want one language only

Run everything in Python on GitHub Actions and have the bot answer via `getUpdates` polling each run. Costs nothing and is simpler, but users wait up to the cron interval for any reply to `/start`. Acceptable for a private prototype, not for real users. The recommended split above is worth the second language.

---

## 3. Data model

### 3.1 Normalized posting (what every adapter must output)

```python
@dataclass
class Posting:
    source_id: str          # "euraxess", "varbi:kth"
    external_id: str        # id in the source, or hash of URL
    url: str                # canonical apply/details URL
    title: str
    institution: str | None
    country: str | None     # ISO 3166-1 alpha-2, e.g. "DE"
    city: str | None
    level: list[str]        # ["phd"], ["masters"], ["postdoc"], ["ra"], ["faculty"], ["scholarship"]
    fields: list[str]       # taxonomy codes, e.g. ["cs.ml", "eng.electrical"]
    keywords: list[str]     # free-text tags extracted from title/description
    funded: bool | None
    language: str | None    # language of instruction/work if known
    deadline: date | None
    posted_at: datetime | None
    description: str        # trimmed, max ~2 KB
    fingerprint: str        # for cross-source dedupe (see 5.3)
```

### 3.2 D1 tables

```sql
users(chat_id PK, lang, created_at, paused, digest_mode, last_digest_at)
profiles(chat_id FK, levels JSON, fields JSON, keywords JSON, exclude_keywords JSON,
         countries JSON, funded_only BOOL, min_days_to_deadline INT)
postings(id PK, source_id, external_id, url, title, institution, country, level JSON,
         fields JSON, keywords JSON, funded, deadline, posted_at, fingerprint UNIQUE,
         first_seen_at)
sent_log(chat_id, posting_id, sent_at, PRIMARY KEY(chat_id, posting_id))
queue(chat_id, posting_id, created_at)            -- matched, not yet sent
saved(chat_id, posting_id, saved_at)              -- user bookmarks
sources_health(source_id PK, last_ok_at, last_error, items_last_run, consecutive_failures)
```

`sent_log` primary key guarantees a user never receives the same posting twice.

---

## 4. Bot user experience

**The bot speaks Persian (فارسی).** Every message, button, command description and digest label is Persian and right-to-left. Postings themselves stay in their original language (mostly English), because translating titles would lose precision; the labels around them (level, country, deadline, funded) are Persian. Keep all UI strings in `bot/src/locales/fa.ts` so another language can be added later without touching handlers.

Persian-specific details:
- Persian names for every taxonomy field and country (a `fa` label next to each code).
- Deadlines shown in both calendars, e.g. `۱۱ بهمن ۱۴۰۵ (31 Jan 2027)`, with Persian digits.
- Keywords are typed in English, because they're matched against English postings. Onboarding says so and gives examples.
- Use Telegram HTML parse mode and put English titles on their own line so RTL/LTR mixing stays readable.

Onboarding with inline keyboards (no typing required except keywords):

1. `/start` → Persian welcome and a short explanation of what the bot does.
2. **Level**: Master's / PhD / Postdoc / Research assistant / Scholarships (multi-select).
3. **Field**: pick broad area → sub-fields from the taxonomy (multi-select).
4. **Keywords** (optional): "machine learning, robotics"; plus **exclude** keywords.
5. **Countries**: region presets (EU, Nordics, North America, Anywhere) + individual countries.
6. **Funding**: funded only / any.
7. **Frequency**: instant (each collector run) / daily digest / weekly digest.

Commands:

- `/profile` — show and edit the profile
- `/latest` — last 10 matches now
- `/saved` — bookmarked postings
- `/pause`, `/resume`
- `/stop` — delete all user data (also good privacy practice)
- `/feedback` — free text to the admin
- Admin only: `/stats`, `/sources` (health of each source)

Each notification item: title, institution, country flag, level, deadline, "funded" badge, and buttons **Open** (URL), **Save**, **Not relevant** (stored, later used to tune matching).

---

## 5. Processing pipeline (collector, Python)

```
for each enabled source in sources.yaml:
    raw_items = adapter.fetch(params)        # with timeout, retries, polite delay
    for item in raw_items:
        p = adapter.to_posting(item)
        p = normalize(p)                     # country codes, dates, clean text
        p = classify(p)                      # level, fields, funded, keywords
        p.fingerprint = fingerprint(p)
    report health
POST new postings (not seen in local cache) to Worker /ingest in batches of 100
```

### 5.1 Normalization

- Countries: map names/cities to ISO codes (`pycountry` + a small city→country table for common cases).
- Dates: `dateparser` handles many formats and languages.
- Text: strip HTML (`selectolax`), collapse whitespace, cut description to ~2 KB.

### 5.2 Classification (rule-based first)

- **Level**: regex over title + description: `PhD|doctoral|Doktorand|doctorant` → phd; `postdoc|post-doctoral` → postdoc; `master|MSc|MA ` → masters; etc. Include common words in German, French, Dutch, Swedish, Spanish, Italian, since aggregators carry non-English titles.
- **Field**: keyword dictionary per taxonomy node (e.g. `cs.ml`: "machine learning", "deep learning", "neural network"…). Start from a simple two-level taxonomy (~15 areas, ~100 sub-fields). Many aggregators already provide a discipline category — map theirs to yours.
- **Funded**: "fully funded", "salary", "stipend", "studentship", "TV-L", "employment" → true; "self-funded" → false.

Optional later (still free): use a free-tier LLM API (e.g. Gemini or Groq free tiers) only for postings the rules couldn't classify, with a strict daily cap so you never hit a paid limit. The bot must work without it.

### 5.3 Deduplication

The same PhD position often appears on EURAXESS, FindAPhD and the university site.

- Exact: `(source_id, external_id)` unique.
- Cross-source: `fingerprint = sha1(normalize(title) + normalize(institution) + deadline)`; on collision keep the record with the most fields filled and merge URLs.
- Later: fuzzy match (`rapidfuzz` ratio > 90 on title within same institution) for near-duplicates.

### 5.4 Matching (Worker, on `/ingest`)

SQL does the coarse filter, JS does the fine filter:

```
candidates = users whose profile.levels ∩ posting.level ≠ ∅
             AND (profile.countries empty OR posting.country ∈ profile.countries)
             AND (NOT funded_only OR posting.funded = 1)
             AND NOT paused
for each candidate:
    if fields overlap OR any keyword in title/description
       and no exclude keyword
       and deadline is None or deadline - today ≥ min_days_to_deadline:
        INSERT OR IGNORE INTO queue
```

### 5.5 Being a polite scraper

- Respect `robots.txt` and each site's terms; prefer RSS/API where offered.
- Identify with a generic User-Agent (e.g. `ApplyFindersBot/0.1 (+<your repo URL>)`), ≥2 s between requests per host, conditional requests (`ETag`/`If-Modified-Since`).
- Store only what's needed to notify (title, short description, link). Always send users to the original page — don't republish full listings.

---

## 6. Repository layout

```
ApplyFinders/
├─ collector/                    # Python 3.12
│  ├─ pyproject.toml
│  ├─ applyfinders/
│  │  ├─ models.py               # Posting dataclass
│  │  ├─ adapters/
│  │  │  ├─ base.py              # Adapter interface: fetch(), to_posting()
│  │  │  ├─ rss.py               # generic
│  │  │  ├─ jsonld.py            # generic schema.org JobPosting
│  │  │  ├─ sitemap.py           # generic
│  │  │  ├─ euraxess.py          # aggregator
│  │  │  ├─ findaphd.py          # aggregator
│  │  │  ├─ varbi.py             # ATS platform
│  │  │  └─ workday.py           # ATS platform
│  │  ├─ normalize.py
│  │  ├─ classify.py
│  │  ├─ taxonomy.yaml           # fields + keyword dictionaries
│  │  ├─ dedupe.py
│  │  ├─ ingest_client.py        # POST to Worker
│  │  └─ run.py                  # entry point
│  ├─ sources.yaml               # ← adding coverage = editing this file
│  └─ tests/
│     ├─ fixtures/               # saved HTML/RSS samples per adapter
│     └─ test_*.py
├─ bot/                          # Cloudflare Worker, TypeScript
│  ├─ wrangler.toml
│  ├─ package.json
│  ├─ migrations/0001_init.sql   # D1 schema
│  └─ src/
│     ├─ index.ts                # routes: /telegram, /ingest, scheduled()
│     ├─ bot.ts                  # grammY handlers, onboarding flow
│     ├─ match.ts
│     ├─ send.ts                 # digest builder + rate-limited sender
│     └─ db.ts
├─ .github/workflows/
│  ├─ collect.yml                # cron: run collector
│  ├─ test.yml                   # pytest + vitest on PRs
│  └─ deploy-bot.yml             # wrangler deploy on push to main
└─ PLAN.md
```

### Tech choices

- **Collector**: Python 3.12, `httpx`, `feedparser`, `selectolax`, `extruct`, `dateparser`, `pycountry`, `rapidfuzz`, `pydantic`, `pytest`. A small SQLite file in the Actions cache (or committed to a `state` branch) remembers seen IDs so only new items are sent to the Worker.
- **Bot**: TypeScript, **grammY** (runs natively on Workers), `wrangler`, D1, `vitest`.

---

## 7. Phased roadmap

Each phase ends with something working.

### Phase 0 — Source research (2–3 days)
- For each candidate in 1.1 and 1.2: is there RSS/API/JSON-LD? How many items/day? Which countries? Terms of use and `robots.txt`?
- Write findings in `docs/sources.md`; pick the 3–4 best aggregators for MVP.
- Save sample responses as test fixtures.
- **Done when:** a ranked source list with access method per source.

### Phase 1 — Collector MVP, local only (1 week)
- `Posting` model, adapter interface, RSS adapter, 2 aggregator adapters.
- Normalize + rule-based classify (levels only, plus a first field dictionary).
- `run.py` prints new postings as JSON; fixture-based tests per adapter.
- **Done when:** `python -m applyfinders.run` lists today's new PhD/postdoc positions from 2+ sources with correct country, level and deadline.
- **Status (2026-12-15): done**, see [collector/README.md](collector/README.md). Live run: ~320 academic postings from jobs.ac.uk plus 5 Swedish universities through Varbi RSS. 75 offline tests.
  - What the source checks found: Nature Careers and Times Higher Education block their RSS in `robots.txt`. FindAPhD and AcademicPositions return 403 to bots. EURAXESS started blocking `/jobs/*` the same day (adapter kept, disabled). The source list in 1.1 is still a list of candidates, not a promise.
  - Gaps carried to Phase 4: Varbi deadlines (need job pages), field keywords beyond English/Swedish, more sources (AcademicTransfer, more Varbi universities, AcademicJobsOnline).

### Phase 2 — Bot skeleton (1 week)
- Create bot with @BotFather; Cloudflare account; D1 database; `wrangler` project.
- `/start` onboarding with inline keyboards, store profile in D1; `/profile`, `/stop`.
- Set webhook with `secret_token`; verify `X-Telegram-Bot-Api-Secret-Token` header on every request.
- **Done when:** you can onboard yourself and see your profile saved.
- **Status (2026-12-15): code done, not yet deployed**, see [bot/README.md](bot/README.md). 7-step Persian onboarding, `/profile` with per-section editing, `/pause`, `/resume`, `/stop` (deletes all data), `/help`, admin `/stats`. 29 tests run in the Workers runtime with a local D1. A local `wrangler dev` run confirmed the secret check and the database writes.
  - Added `POST /admin/setup`, so the webhook and Persian commands are registered from Cloudflare. That avoids needing to reach `api.telegram.org` from the developer machine, where it is blocked.
  - Remaining for "done": create the bot and Cloudflare account, deploy, and onboard yourself (bot/README.md steps 1–8).

### Phase 3 — End-to-end pipeline (1 week)
- `/ingest` endpoint (checks `INGEST_SECRET`), matcher, queue, `scheduled()` sender with digests and rate limiting.
- `collect.yml` GitHub Action on cron; seen-ID state persisted between runs.
- **Done when:** a real new posting reaches your Telegram automatically, with no computer of yours turned on.
- **Status (2026-12-16): code done, not yet deployed.**
  - Built: `/ingest`, matching, queue, a 10-minute cron sending Persian digests (instant, daily or weekly, timed in Tehran time), source health, the `--ingest` collector flag, and the `collect.yml` and `test.yml` workflows. 57 bot tests and 80 collector tests pass.
  - Local end-to-end: the live collector sent 309 real postings into a local Worker. All were stored and matched, and 43 were queued for a test PhD/postdoc ML+energy profile.
  - That run found and fixed two bugs: retries skipped matching after a failure, and one corrupt profile row blocked ingest for everyone. It also tightened field matching.
  - Not checked: actual delivery through Telegram (unreachable from the dev machine) and the GitHub workflow (no repo yet). Both are covered by the deploy steps in bot/README.md (steps 1–9).
  - Known gaps for Phase 4: Varbi postings have no deadline; field tags for languages other than English and Swedish.

### Phase 4 — Coverage & quality (ongoing, 2–3 weeks)
- JSON-LD and sitemap generic adapters.
- First ATS adapters (Varbi, Jobbnorge, Workday) + `sources.yaml` entries for universities on them.
- Remaining aggregators; cross-source dedupe; full field taxonomy.
- `sources_health` + admin `/sources`; Action fails loudly (and messages the admin) when a source returns 0 items for 3 runs in a row.
- **Done when:** 8+ sources, dedupe works, broken sources are reported automatically.
- **Status (2026-12-16): first round done** (Master's and scholarships, because the first live run showed the owner's own profile matched nothing).
  - New sources: Erasmus Mundus catalogue (200 EU-funded joint Master's, countries via ROR for the newest 30) and Study in Sweden scholarships (32 open to Iranian applicants). That makes 8 enabled sources.
  - Postings can now be in several countries, and can be open to all fields.
  - Profile changes re-match postings already collected.
  - Checked and rejected: MastersPortal, ScholarshipPortal, EURAXESS funding, Erasmus+ project pages (all 403), ScholarshipDB (TLS), DAAD (browser-only API).
- **Status (2026-12-16): second round done.**
  - Generic `sitemap_jobposting` adapter (sitemap + schema.org JobPosting). It brings back Nature Careers and Times Higher Education through the sitemaps and job pages their robots.txt allows, with exact deadlines and countries.
  - Varbi deadlines read from each new ad's page.
  - `curated` adapter for hand-checked yearly rounds (the list starts empty).
  - Admin `/sources`, and an alert after 3 consecutive failures of a source.
  - GitHub Actions moved to Node 24 versions.
  - Rejected Master's sources: MastersPortal, ScholarshipPortal, FindAMasters (403 to bots), Study.eu search (robots.txt), universityadmissions.se search (robots.txt), Opintopolku search (robots.txt), scholarship-positions.com (redirects away), Opportunity Desk (no full text in the feed).

### Phase 5 — Polish & growth
- `/latest`, `/saved`, "Not relevant" feedback, deadline reminders for saved postings (7 days and 1 day before).
- Optional English UI in addition to Persian.
- Admission-round reminders from a curated program list (section 1.5).
- Optional free LLM classification for unclassified postings.
- Let users suggest sources (`/suggest <url>`) → admin reviews → becomes a `sources.yaml` line.
- **Status (2026-12-16): done**, except the two optional items.
  - Built: 💾/👎 buttons under every digest item; `/saved` with 🗑 and deadline reminders 7 days and 1 day ahead; `/latest`; `/suggest` stored and forwarded to admins; the `curated` adapter for yearly admission rounds.
  - Skipped on purpose: an English UI (the bot is Persian by decision) and LLM classification (it would need an API key or account; the rule-based classifier stays free).

### Phase 6 — More Master's sources and details for applicants
- **Status (2026-12-17): built.**
  - New sources: DAAD International Programmes (~1,800 German Master's programmes with application periods), Scholars4Dev (scholarships, filtered by eligible nationality group), and 35 official scholarship/admission pages in `curated.yaml`, watched for their next deadline.
  - Erasmus Mundus and Study in Sweden now read each programme's own site for its deadline and details; the 200 + 32 postings already stored are back-filled with one `refresh` run of the Collect workflow.
  - Every posting carries `details` (funding, tuition, requirements, language, eligibility, how to apply, start, duration, deadline note). Digests show the amount or tuition and a deadline note; the new ℹ️ button shows all details. `/ingest` now updates postings it already has instead of ignoring them.
  - Fields made specific: 43 new sub-fields split off broad ones (e.g. "art, architecture and design" → architecture, industrial/product design, graphic design, fashion/interior, music, film/theatre, art history, fine arts). Old codes stay valid with a narrower meaning; migration 0006 gives profiles that had an old code the codes split off from it.
  - Japan and China: 21 official pages watched (MEXT, JASSO/Study in Japan, Kobe ADB-Japan, JJ/WBGSP, Rotary Yoneyama, Honjo, UTokyo, Kyoto, Osaka, Tohoku, Kyushu, Tsukuba, Hiroshima, Waseda, OIST; Yenching, ANSO, Tsinghua). Not usable: Campus China/CSC (HTTP 412 to bots), JREC-IN (results load separately, no feed or sitemap), most Chinese university international offices (no response or no dates on the page).

### Phase 7 — Telegram Mini App
- **Status (2026-12-21): in progress.** A Persian Mini App (Explore, Saved, Latest, details, profile editor) on the same Worker: static files via Workers Static Assets under `/app/`, a JSON API under `/api/*` authenticated with Telegram's signed initData, and launch buttons (menu button, welcome and `/profile`). No new services, no migration. Built in two parts (Worker/API and frontend); see `bot/README.md` → Mini App.

---

## 8. Testing strategy

- **Adapters**: fixture tests — saved RSS/HTML/JSON in `tests/fixtures`, assert parsed fields. Never hit the network in unit tests.
- **Classifier**: table of `(title, description) → expected level/fields` covering several languages; grow it every time a misclassification is reported.
- **Matcher**: vitest with an in-memory D1 (Miniflare) — profiles × postings → expected queue rows.
- **Live smoke test**: a manual `workflow_dispatch` Action that runs each adapter once against the real site and reports item counts.

---

## 9. Risks and how this plan handles them

| Risk | Mitigation |
|---|---|
| Sites change HTML | Prefer RSS/API/JSON-LD; isolate each adapter; health tracking + alerts |
| A source blocks scraping / forbids it | Check terms first; polite rate limits; drop the source if refused |
| Duplicate notifications | `sent_log` PK + fingerprint dedupe |
| Bad matches annoy users | Rules + exclude keywords + "Not relevant" feedback loop |
| Free tier changes | Keep collector platform-agnostic (any cron + Python); Worker code is small enough to move |
| GitHub disables cron | Keep-alive commit |
| Telegram spam limits | Digests, per-chat throttling, queue drained by Cron Trigger |

---

## 10. First concrete steps (today)

1. Create a GitHub repo (public = unlimited Actions minutes).
2. Create the bot with @BotFather; keep the token secret.
3. Create a free Cloudflare account; `npm create cloudflare@latest bot` and `npx wrangler d1 create applyfinders`.
4. Start Phase 0: open EURAXESS, FindAPhD, jobs.ac.uk and AcademicPositions; for each, find the RSS/API, note its terms, save one sample response into `collector/tests/fixtures/`.
5. Scaffold `collector/` with the `Posting` model and the RSS adapter.
