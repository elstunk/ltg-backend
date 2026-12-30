# LTG Backend

## Setup
1. Copy `.env.example` to `.env` and fill values (`DATABASE_URL`, etc.)
2. Install deps: `npm install`

## Run
- Local: `npm run dev`
- Seed DB: `npm run seed`
- Dev reset (temporary): `/api/admin/reset?token=ADMIN_TOKEN`

## Deploy
Push to `main` — Render auto-deploys.
## Fresh PostgreSQL setup without sample data

Use a new empty database. For Neon, use the direct connection URL with TLS enabled
in a private DATABASE_URL environment variable. Run npm run migrate from the
backend root. The migration runner records applied files in schema_migrations.
Skip db:setup and seed because they load demo data. Do not combine the legacy
sql or db schema files with the migrations.

For a disposable test database only, set TEST_DATABASE_URL to its migrated URL
and run node scripts/check-fresh-db.js. The check expects empty tables, uses
Fastify injection and rolls back its fixtures. A new database has no real
tournaments or player research. Keep the production binding unchanged until
the data import and cutover have been approved.

## 2026 major championship fields

Development only. Apply migrations first. To reproduce the import, save the public
ESPN PGA scoreboard responses in a private temporary directory with these names.

```sh
directory=$(mktemp -d)
for date in 20260412 20260517 20260621 20260719; do
  curl -fsS "https://site.api.espn.com/apis/site/v2/sports/golf/pga/scoreboard?dates=$date" -o "$directory/g$date.json"
done
node scripts/major-fields.mjs "$directory" > "$directory/fields.sql"
```

Review the SQL and run it in a single transaction in the intended development
database with standard_conforming_strings enabled. Only use trusted ESPN responses.
The importer checks event IDs, completion, dates and field sizes. Existing events
are skipped. This is a one-time snapshot, not a sync or an update of existing fields.
The migration adds no data by itself. Player IDs use the espn: prefix. Country is
the ESPN flag label. The four events have 559 entries and 283 distinct players.

GET /api/tournament/:id/research returns meta, field_only=true and player_form
with names, IDs and countries. No tiers, rankings, fantasy scores or inferred form
are supplied. Empty fields return an empty array. Missing events return 404.
