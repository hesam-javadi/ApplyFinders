# ApplyFinders collector

Fetches academic positions from the sources in [sources.yaml](sources.yaml), turns them into one common shape, classifies them (level, field, funding, country), drops duplicates and non-academic jobs, and prints only what's new since the last run.

## Setup

Needs [uv](https://docs.astral.sh/uv/) and Python 3.12+.

```powershell
uv sync
```

## Run

```powershell
uv run python -m applyfinders.run --dry-run --max-pages 1
```

- New postings go to stdout as JSON lines (or `--out file.jsonl`). A summary per source goes to stderr.
- Without `--dry-run`, seen postings are remembered in `state/seen.sqlite`, so the next run prints only newer ones.
- `--only jobsacuk varbi-kth` runs only those sources.
- `--ingest` sends new postings and per-source health to the bot instead of printing them. It needs the `INGEST_URL` and `INGEST_SECRET` environment variables. The seen-state is saved only when sending succeeds, so a failed upload is retried next run. GitHub Actions runs this every 4 hours (`.github/workflows/collect.yml`).
- Optional: set `APPLYFINDERS_CONTACT_URL` (e.g. your repo URL) so site owners can see who the bot is.
- A source may set `funded: true` in `defaults` when every post on it is paid (e.g. Swedish university portals). It only fills unknown values.

## Test

```powershell
uv run pytest
```

Tests use saved pages in `tests/fixtures/` and never touch the network.

## Adding coverage

| You want to add | Do this |
|---|---|
| A site with an RSS/Atom feed | Add an `adapter: rss` entry to `sources.yaml` |
| Another university on Varbi | Copy a `varbi-*` entry and change the subdomain |
| A job board with a sitemap whose job pages carry schema.org JobPosting | Add an `adapter: sitemap_jobposting` entry (sitemap URL + `url_pattern` with the job id as group 1) |
| A programme or scholarship with a yearly round | Add a checked entry to `curated.yaml` |
| A new aggregator or recruitment platform | Write `applyfinders/adapters/<name>.py`, register it, add fixture tests |
| Field keywords in another language | Add `applyfinders/taxonomy.<lang>.yaml` (see `taxonomy.sv.yaml`) |

Always check the site's `robots.txt` and terms first. The fetcher refuses URLs that `robots.txt` disallows.

## Layout

```
applyfinders/
  adapters/      one file per source type: rss (generic), varbi (RSS + deadlines),
                 sitemap_jobposting (any sitemap + schema.org JobPosting),
                 jobsacuk, euraxess, erasmus_mundus (EU joint Master's),
                 studyinsweden (scholarships), curated (curated.yaml)
  jsonld.py      schema.org JobPosting reader
  institutions.py university name -> country via ROR (ror.org)
  http.py        polite fetcher: user agent, robots.txt, delay, retries
  robots.py      robots.txt matcher with * and $ wildcards
  pipeline.py    country, defaults, classification, fingerprint
  classify.py    level / field / funding rules (multilingual)
  geo.py         country names and cities -> ISO codes
  taxonomy*.yaml field codes and keywords
  store.py       SQLite memory of seen postings
  run.py         command-line entry point
```

## Postings in several countries, or open to all fields

- `countries` lists every country a posting runs in; `country` is the main one. `EU` means "several European countries, exact ones unknown".
- Erasmus Mundus programmes get real countries from their partner universities, looked up in [ROR](https://ror.org), but only for the newest 30 programmes (the RSS feed lists universities for those). The rest are tagged `EU`, because the catalogue's country filter works only in a browser and the Erasmus+ project pages refuse bots.
- `fields: ["all"]` marks postings open to every field, such as general scholarships. The tag stays only if the classifier finds no field in the title.

## Known limits

- Varbi deadlines come from each ad's page, read once when the ad is new (40 pages per university per run at most). Ads seen before this was added have none.
- Erasmus Mundus programmes have no single deadline in the catalogue (each consortium sets its own, usually October to February).
- Field keywords exist only in English and Swedish. Titles in other languages get level tags but often no field tags.
- EURAXESS is disabled: its `robots.txt` started blocking `/jobs/*` on 2026-12-15.
