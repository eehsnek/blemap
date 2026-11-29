# BleMap — 2-minute demo script

## Setup

```bash
npm install && npm run dev
```

For demos/prod durability: set `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` so `/health` shows `store: "supabase"`. Memory store is for unit tests / ephemeral local only — cases wipe on restart.

### Archive Steward (admin) login

1. Open **http://localhost:4000/steward**
2. Sign in with an admin account (promote via SQL after `009_admin_role.sql`)
3. You land on the Archive Steward desk

Open http://localhost:4000

## Script

1. **Matrix** — Show published cases positioned by pain level (Y) and solution existence (X). Hover for gap score and quadrant.

2. **Submit** — Log in → Submit → paste a landlord deposit problem → **Analyze with AI** → review structured output and law disclaimer → **Confirm**.

3. **Validation** — Home → pending case → **Validate** (repeat concept: 5 validations publish to matrix).

4. **Prospector** — Pick a **desk** (Law, Housing, Finance…) → search a specific problem → **Watch** or **Pursue**. Add a named **expert opinion** (role + org required). Amateur solves no longer close the gap.

5. **Steward ingest** — Archive Steward desk → Scraping → **Run ingest scrape** (latest HN firehose, not a user query). New rows land as **pending** until community validation.

## Talking points

- "Problem intelligence" = validate, dedupe, score urgency (gap), not just a forum.
- Community trust = confirm-before-visible + domain disclaimers (scrapes included by default).
- Builder workflow = prospector queue sorted by gap.
