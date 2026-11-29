# BleMap Architecture

## System layers

```mermaid
flowchart LR
  subgraph client [Browser]
    UI[HTML / ES modules]
    Auth[Supabase Auth]
    RT[Realtime + poll]
  end
  subgraph server [Node Express]
    API[REST /api]
    AI[Gemini or heuristic]
    SCR[HN + Reddit scraper]
    MET[Gap score / aggregate metrics]
    EVT[case_events audit]
  end
  subgraph data [Storage]
    DB[(Supabase Postgres)]
    MEM[(In-memory dev)]
  end
  UI --> Auth
  UI --> RT
  RT --> API
  API --> AI
  API --> SCR
  API --> MET
  API --> EVT
  API --> DB
  API --> MEM
  SCR --> AI
  EVT --> DB
```

## Request flows

### Submit (confirm-before-post)

1. `POST /api/submit/analyze` — AI validates and structures text; returns `draftId`.
2. User reviews topic, summary, domain, disclaimer.
3. `POST /api/submit/confirm` — persists case as **pending** (or merges duplicate).
4. Community `POST /api/cases/:id/confirm` — after 5 confirmations → **published** on matrix.

### Prospector (community)

1. `POST /api/research/search` — signed-in user searches Hacker News and Reddit for a **query** (rate-limited). This is not firehose ingest. Reddit official JSON often 403s from servers; search retries then uses the PullPush archive.
2. `POST /api/research/promote` — promote one result into a pending case (or merge a duplicate).
3. `GET /api/cases?view=prospector` — unclaimed published cases sorted by **gap score**, filterable by desk (`domain` / `discipline`). Watch or pursue; post a named **expert opinion** (`POST /api/cases/:id/opinion`). Gap closes only for org `already_served` briefs or a recorded outcome — not amateur solves.

### Scrape (steward / cron)

1. Cron or Archive Steward `POST /api/scrape/run` (or `/api/admin/scrape/run`). Requires `CRON_SECRET` or admin JWT — not community users.
2. [`backend/ingestion/runScrapeJob.js`](../backend/ingestion/runScrapeJob.js) → latest Hacker News (and Reddit if OAuth) → [`promoteSignal`](../backend/ingestion/promoteSignal.js) → pending cases by default (`SCRAPE_PUBLISH_MODE`).
3. Steward UI: Archive desk → **Scraping**. `GET /api/ingestion/status` — last `scrape_runs` summary.

### Live updates

1. Mutations emit `case_events` rows (memory array or Supabase table).
2. `GET /api/activity/recent` and `GET /api/metrics/summary` power Home/Prospector/Matrix UI.
3. Frontend `blemap:data-changed` event bus + 60s polling; Supabase Realtime when `store=supabase`.

### Search

`GET /api/cases` accepts `q`, `domain`, `status`, `lifecycle_state`, `source`, `limit`, `offset` in addition to `view=matrix|prospector|pending`.

## Security

- Mutations require `Authorization: Bearer <supabase_jwt>` (identity from verified JWT only — never `body.user_id`).
- Service role key only on server.
- Public Supabase URL/anon key from environment only (`shared/supabasePublic.js`); `/health` reports `supabase.configured` + optional Gemini deep ping.
- Scraped cases default to **pending** until community confirmations (`SCRAPE_PUBLISH_MODE=pending`).
- Claim uses atomic `UPDATE … WHERE claimed_by IS NULL` (409 on race).
- Admin moderation: `roles.name=admin` + `/api/admin/*` (hide = `archived`).
- Firehose scrape HTTP requires `CRON_SECRET` or Archive Steward (never community).
- Query research (`/api/research/*`) requires a signed-in community JWT and is rate-limited.
- RLS on Supabase per `database/migrations/002_intelligence.sql`.
- `case_events` migration: `database/migrations/005_case_events.sql`.
- Runtime: Main SPA only — see [`docs/RUNTIME.md`](RUNTIME.md).

## Deployment

- **Local:** `npm run dev` (memory store default).
- **Vercel:** `api/index.js` exports Express app; cron hits `/api/scrape/run`.
- **Supabase:** Run migrations 001–005; enable Realtime on `cases`, `case_events`, `scrape_runs`.
