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
