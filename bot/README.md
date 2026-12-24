# ApplyFinders bot

Persian Telegram bot on Cloudflare Workers (free plan) with a D1 database. Users build a profile through a 7-step onboarding: level, fields, keywords, excluded keywords, countries, funding, frequency. The collector sends new postings to `/ingest`. The bot matches them against every profile and sends Persian digests.

All user-facing text is in [src/i18n/fa.ts](src/i18n/fa.ts).

## How postings reach users

1. GitHub Actions runs the collector every 4 hours (`.github/workflows/collect.yml`).
2. The collector POSTs new postings to `/ingest`, in batches of 50, with `Authorization: Bearer <INGEST_SECRET>`.
3. The Worker stores them; duplicates are ignored by fingerprint and by source + id. It then matches each new posting against active profiles ([src/match.ts](src/match.ts)) and queues the matches. Each posting is marked as matched, so a retried request finishes any matching that didn't happen.
4. A Cron Trigger runs every 10 minutes ([src/digest.ts](src/digest.ts)):
   - **Instant** users get up to 8 postings per run.
   - **Daily** users get one digest per day from 09:00 Tehran time.
   - **Weekly** users get theirs on Saturdays from 09:00 Tehran time.
   - A daily or weekly digest has up to 24 postings in up to 3 messages. Anything beyond that is dropped, with a note suggesting a narrower profile.
   - Postings whose deadline has passed are removed without being sent.
   - Users who blocked the bot are paused.

Matching rules:
- The level must be one of the user's.
- At least one of the posting's countries must be in the user's list, unless they chose anywhere. Erasmus Mundus programmes run in several countries. "EU" (several European countries, exact ones unknown) matches anyone who picked a European country.
- "Funded only" excludes postings marked self-funded. Unknown funding still passes, because most funded ads don't use exact wording.
- The deadline must be at least 7 days away.
- The posting must fit a chosen field (a whole area covers its sub-fields; postings tagged `all`, like general scholarships, fit every field) or contain a keyword. Any excluded keyword rules it out.

**Profile changes re-match** ([src/backfill.ts](src/backfill.ts)). Finishing onboarding or saving an edit rebuilds the user's queue from postings collected in the last 60 days: still open, not already sent, up to 24. The bot replies with how many it found.

Each cron run sends at most 35 messages, to stay under the free plan's 50 outgoing requests per run. Anything left over goes out on the next run.

To see a digest's Persian layout without Telegram, use [scripts/preview-digest.ts](scripts/preview-digest.ts).

## Commands (shown to users in Persian)

| Command | What it does |
|---|---|
| `/start` | Onboarding, or the profile if already done |
| `/profile` | Profile summary with an edit button per section, plus pause/resume |
| `/latest` | The last 8 postings sent to the user, with save buttons |
| `/saved` | Saved postings, nearest deadline first, each with a 🗑 remove button |
| `/explore` | Exploration: pick a country, optionally filter by level, field area and "funded only", and page through every open posting there (6 per page, with 💾 and ℹ️). Independent of the profile; also on the welcome and /profile screens |
| `/suggest <url or text>` | Suggest a source; stored, and forwarded to admins |
| `/pause`, `/resume` | Stop or restart notifications |
| `/stop` | Asks for confirmation, then deletes everything stored about the user |
| `/help` | Help |
| `/stats` | Admin only: users, postings, saves, "not relevant" taps, suggestions |
| `/sources` | Admin only: each source's last run, new items, consecutive failures |

Exploration (`src/explore.ts`) is stateless: the filter travels in the buttons' callback data (`xr:DE.phd.cs.1.0` = country, level, area, funded only, page), so it needs no table or migration. "Open" means a deadline of today or later, or no deadline and first seen in the last 60 days. A European country also shows postings tagged "several European countries". Postings the user marked 👎 are hidden.

Under every digest message, each item has **💾 save**, **👎 not relevant** and **ℹ️ details** buttons (one item per row). ℹ️ sends a new message with the posting's details (funding, tuition, requirements, language, eligibility, how to apply, start, duration), quoted in the ad's original language; it also appears in /saved and /latest. Details live in the `postings.details` JSON column (migration 0005) and are sent by the collector in each posting's `details` object.

Re-sending a posting with the same `source_id` + `external_id` updates it (url, title, description, details; deadline and funded only when the new value is not empty) instead of ignoring it. Updated rows are not matched or queued again, and `/ingest` replies with `inserted` (new rows only) and `updated`. Saved postings with a deadline get a reminder once when 7 days or fewer remain and again on the last day, from 09:00 Tehran time. "Not relevant" taps are stored in `feedback` for tuning the matching later.

**Admins** are the chat ids in the `ADMIN_CHAT_IDS` secret (comma-separated). They get `/stats` and `/sources`, an alert when a source fails 3 collector runs in a row (once, not every run), and each `/suggest`.

Only the Telegram chat id is stored about a person. No names and no usernames. The bot ignores group chats.

## Develop and test

```powershell
npm install
npm test
npm run typecheck
```

Tests run inside the real Workers runtime with a local D1. Fake Telegram updates go in, and the bot's API calls are recorded instead of sent. A test also checks that the field codes and levels match the collector's.

Local server (needs `.dev.vars`, copied from `.dev.vars.example`):

```powershell
npm run db:migrate:local
npm run dev
```

## Deploy (free, about 15 minutes)

You need a Telegram account and a free Cloudflare account. Run everything below in this `bot` folder.

**1. Create the bot.** In Telegram, open @BotFather, send `/newbot`, and pick a name and username. Keep the token it gives you private.

**2. Log in to Cloudflare** (opens a browser):

```powershell
npx wrangler login
```

**3. Create the database.** Copy the `database_id` it prints into `wrangler.jsonc`, replacing the zeros:

```powershell
npx wrangler d1 create applyfinders
```

```powershell
npm run db:migrate:remote
```

**4. Generate three random secrets.** This prints three different 64-character values; keep them somewhere safe:

```powershell
1..3 | ForEach-Object { $b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); ($b | ForEach-Object { $_.ToString("x2") }) -join "" }
```

**5. Store the secrets in Cloudflare.** Each command asks for the value; paste it:

```powershell
npx wrangler secret put TELEGRAM_BOT_TOKEN
```

```powershell
npx wrangler secret put TELEGRAM_WEBHOOK_SECRET
```

```powershell
npx wrangler secret put ADMIN_SECRET
```

```powershell
npx wrangler secret put INGEST_SECRET
```

**6. Deploy.** It prints your Worker's URL, like `https://applyfinders-bot.<your-subdomain>.workers.dev`:

```powershell
npm run deploy
```

**7. Connect Telegram to the Worker.** Cloudflare makes this call to Telegram for you, so it works even where `api.telegram.org` is blocked locally. Use your Worker URL and your `ADMIN_SECRET`:

```powershell
curl.exe -X POST -H "Authorization: Bearer <ADMIN_SECRET>" https://applyfinders-bot.<your-subdomain>.workers.dev/admin/setup
```

It sets the webhook and the Persian command list and descriptions, and prints a `BOT_INFO` value. Optionally store it with `npx wrangler secret put BOT_INFO` to save one Telegram call per cold start.

Alternative from a machine that can reach Telegram: set `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` and `WORKER_URL` as environment variables, then run `npm run setup:telegram`.

**8. Try it.** Open your bot in Telegram and send `/start`. To see `/stats`, put your chat id in `ADMIN_CHAT_IDS` in `wrangler.jsonc` and deploy again.

**9. Connect the collector.** Put the project on GitHub; a public repo gets unlimited free Actions minutes. In the repo's Settings → Secrets and variables → Actions, add two secrets:
- `INGEST_URL`: `https://applyfinders-bot.<your-subdomain>.workers.dev/ingest`
- `INGEST_SECRET`: the same value you gave the Worker in step 5.

Then open the Actions tab, choose **Collect positions**, and click **Run workflow** to test it. From then on it runs every 4 hours.

The first run sends everything currently listed (a few hundred postings), so users who finished onboarding may get a large first digest. Daily and weekly digests cap that at 24 per user.

**10. Optional: deploy from GitHub.** The **Deploy bot** workflow deploys on every push to `main` that touches `bot/`, and can be run by hand from the Actions tab, so you don't need wrangler on your own computer. It runs the tests, applies D1 migrations, deploys, and re-registers the Telegram commands. Add these Actions secrets:
- `CLOUDFLARE_API_TOKEN`: Cloudflare dashboard → My Profile → API Tokens → Create Token → "Edit Cloudflare Workers" template, then add the permission Account → D1 → Edit.
- `CLOUDFLARE_ACCOUNT_ID`: shown on the dashboard's Workers & Pages overview page.
- `ADMIN_SECRET` (optional): the Worker's `ADMIN_SECRET`; without it the command list isn't refreshed.

Until the Cloudflare secrets exist the workflow skips with a notice.

## Mini App

A Persian Mini App inside the bot (Explore, Saved, Latest, posting details, profile editor). It costs nothing extra: it runs on this same Worker.

- **Static files**: `public/app/` (plain HTML/CSS/JS, no build step), served by Workers Static Assets at `https://<worker>/app/`. Asset requests are free and don't count as Worker requests. `wrangler.jsonc`'s `assets` block sends `/api/*` to the Worker first; paths without a file (`/`, `/telegram`, `/ingest`, `/admin/setup`) fall through to the Worker as before. Don't put an `index.html` at the root of `public/`, or it would replace `GET /`.
- **Flags**: `public/app/flags/<ISO code>.svg`, from [country-flag-icons](https://www.npmjs.com/package/country-flag-icons) 1.6.20 (MIT). The app shows these instead of flag emoji, which Windows doesn't have (it shows the letters, such as DE).
- **Auth**: every API call sends `Authorization: tma <Telegram.WebApp.initData>`. `src/miniapp/auth.ts` checks Telegram's HMAC-SHA256 signature with the bot token (constant-time) and rejects data older than 24 hours. The user is `user.id` from that signed data, which is also their chat id; no endpoint takes a user id from the URL or body. Invalid or missing data: `401 {"error":"unauthorized"}`.
- **API** (`src/miniapp/api.ts`, JSON, `cache-control: no-store`):

  | Endpoint | What it does |
  |---|---|
  | `GET /api/bootstrap` | user state, profile, taxonomy (levels, areas, regions with flags), saved/latest counts |
  | `GET /api/explore?country=DE&level=&area=&funded=0&page=0` | 20 open postings per page; same SQL as `/explore` in chat |
  | `GET /api/explore/counts?level=&area=&funded=0` | open postings per country for the country picker |
  | `GET /api/saved`, `POST /api/saved {id}`, `DELETE /api/saved/:id` | saved postings (nearest deadline first) |
  | `GET /api/latest` | last 30 postings sent to the user |
  | `GET /api/postings/:id` | one posting with its details |
  | `POST /api/hidden {id}` | "not relevant", same as 👎 |
  | `PUT /api/profile {profile, digestMode}` | validate, normalize and save like the chat flow, finish onboarding, re-match; also sends the usual confirmation in chat |
  | `PUT /api/paused {paused}` | pause or resume (onboarded users only) |

  Errors: `400 {"error":"bad_request","message":"<Persian>"}`, `404 {"error":"not_found"}`, `405`.
- **Launch points**: `/admin/setup` (run by the deploy workflow) sets the menu button next to the chat input ("🔎 برنامه") to `<worker>/app/`. The welcome and `/profile` messages get a "📱 باز کردن برنامه" button. The address is `MINI_APP_URL` if set, else derived from the Worker's own origin.
- **Optional manual step**: in @BotFather → your bot → Bot Settings → Configure Mini App, set the URL to `https://<worker>/app/`. That adds a "Launch app" button to the bot's profile and enables `t.me/<bot>?startapp` links.
- **Local check**: `npm run dev`, then open `http://localhost:8787/app/?mock=1` for the app with sample data, or call the API with initData signed with the token in `.dev.vars`.

## Free-plan limits that matter

- 100,000 Worker requests per day. Each button tap is one request; each collector run makes about 8.
- 10 ms CPU per request. The handlers do a few small D1 queries. Matching 50 postings against a few thousand profiles is the heaviest step; keep an eye on it as users grow.
- 50 outgoing requests per invocation, which is why a cron run sends at most 35 messages.
- D1: 5 GB storage, 5 million rows read per day. Postings older than 120 days are deleted daily.

## Layout

```
src/
  index.ts      routes: /telegram (webhook), /admin/setup, /ingest, /api/* (Mini App), /; cron handler
  bot.ts        commands, buttons, onboarding flow
  profile.ts    profile rules shared by chat and Mini App: toggles, normalization, keywords
  miniapp/      Mini App API (api.ts) and Telegram initData validation (auth.ts)
  screens.ts    text + keyboard for every step (pure functions)
  db.ts         D1 access: users, profiles
  ingest.ts     /ingest: validate, store, match, queue, source health
  match.ts      does a posting fit a profile (pure)
  digest.ts     cron: who is due, Persian digest formatting, sending
  auth.ts       constant-time Bearer secret check
  i18n/fa.ts    all Persian text, Persian dates and digits
  data/         levels, fields (Persian labels for collector codes), countries by region
  setup.ts      Telegram webhook/commands setup run from Cloudflare
public/app/     Mini App static files (served by Workers Static Assets)
migrations/     D1 schema
scripts/        setup-telegram.ts (local alternative to /admin/setup), preview-digest.ts
test/           Workers-runtime tests
```
