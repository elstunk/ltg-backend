# LTG Backend

## Local setup

1. Copy `.env.example` to `.env` and use a disposable development database.
2. Install locked dependencies with `npm ci`.
3. Apply `npm run migrate`, then start the server with `npm run dev`.

Use the [pilot runbook](PILOT.md) for staging setup and verification. Keep
application changes on a draft branch until the owner approves release.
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

## Development schedule and research

Install the locked dependencies with npm ci. Use a private DATABASE_URL for the
intended development database and apply npm run migrate using direct Postgres.
The server and npm run sync additionally support NEON_HTTP=1 for Neon HTTPS
access where port 5432 is blocked. The migration runner still uses pg.

Run npm run sync once, or set PGA_DAILY_SYNC=1 on a single backend instance
to refresh on startup and every 24 hours while running. Off by default.
Sleeping hosts cannot guarantee daily refreshes. Never put the database URL
in Vite or commit it. No public write endpoint is required.

The import checks ESPN PGA season scoreboards for events ending in the last
seven days through starts in the next 90 days. It requests date-specific fields
within 14 days of the start. Each event commits separately. Retry a failed run
after checking upstream availability. Missing schedules are not deleted.
Empty or smaller rosters do not unlist absent golfers, so withdrawals can lag.
Team competitions and malformed players require review. ESPN availability and
permitted production use need checking before release.

The research response includes rounds only when 18 positive hole scores sum
to the reported stroke total. A missing round conveys no cut or withdrawal
status. No points, rankings or tiers are derived. Run node --test tests/schedule.test.js
with TEST_DATABASE_URL pointing to a disposable migrated database for the
rollback-based integration check.

## Handoff integration · PR 2

Read RULES.md for evidence, product blockers and the relationship with PR 1.
Migration 20270102_access adds ltg_links, ltg_sessions and nullable membership
tiers. Applied to isolated test Postgres and the Neon development project only.
The active routes are in src/routes. The older routes/auth.js and in-memory
mock handlers remain disconnected. Configure FRONTEND_URL, RESEND_API_KEY
and RESEND_FROM privately for an approved mail environment. Otherwise link
requests return 503. New links use a fragment and POST verification.
GET verification remains for legacy clients. Never log query strings or tokens.

Validation used npm ci --ignore-scripts --no-audit --no-fund in an isolated
copy, npm run migrate and node scripts/check-fresh-db.js on a fresh local
database, then npm test with TEST_DATABASE_URL for rollback-based tests.
Without that variable the two database tests skip. Use a disposable DB only.
Browser integrations are documented in the frontend RECOVERY.md.

Rollback by reverting the application commits on a feature branch and restoring
the prior frontend/API pair. Leave the additive migration and data in place.
Disable mail configuration if needed. No reset, seed, destructive rollback
or production environment change is part of this handoff.

## Roster integration

Migration 20270103_rosters adds private field snapshots, teams and withdrawal alerts.
Applied to disposable PostgreSQL and development Neon only. No teams provisioned in Neon.
src/lib/field.js exposes trusted ingestion functions publish, nextRound and withdrawal.
Provide decimal outright win odds for every listed golfer and zoned tee times. Releasing
a second field for the same tournament fails. Existing ESPN sync does not supply these
inputs. Do not infer withdrawals from missing rows. Call withdrawal on confirmed news.
It queues alerts and attempts delivery immediately. Retry dispatch for unsent rows.
Live mail needs LTG_WITHDRAWAL_MAIL=1, sender settings and approval. No live feed or
retry worker is connected. Only a fake sender was tested. To roll back restore the
previous API and UI together, leave additive tables intact and disable mail.

## Scoring

Migration 20270104_scoring adds captain and ltg_results in development.
Call publishResults(db, tournamentId, regulation, finishes) privately with
chronological maps of player IDs to completed regulation strokes from the
full field, including non-rostered competitors. Only publish after confirming
round completeness. Omit unfinished players. Supply official numeric places
including shared ranks only at finalization. Never infer finishes from feed
order. No live provider is wired. The leaderboard uses these records when
available and preserves legacy snapshot display otherwise. Run npm test
with TEST_DATABASE_URL on disposable PostgreSQL. Roll back the application
pair together and retain the additive migration.

## Season setup

Apply migrations 20270105 through 20270107 in order. Publish once before
enrollment using schedule from src/lib/season.js with a four-digit year and
three arrays of distinct tournament IDs. Each segment accepts 7–10 IDs, with
an eleventh slot available in 2027 Segment 3. To roll back the app before
publication, retain the schema migration.
Use only an owner-confirmed schedule. Existing PGA dates are research data.

GET /api/seasons and /api/seasons/:year return published years, schedule
and finalized standings. Manager labels are anonymous per season. An authenticated
manager may POST /api/team/:id/join for an upcoming published event with frozen
tiers before first tee. No retroactive entry. No automatic charges or enrollment.
This replaces manual provisioning for those scheduled tournaments.

Saved starts reserve availability, including in future events, so overlapping
edits cannot schedule four uses. Editing away all starts before lock releases
the reservation unless a withdrawal occurred in a starting seat. Captains
and bench seats alone consume no use. A player at the cap may sit on the
bench. Database checks serialize saves for a manager and ignore repeat rounds.
Record withdrawals only on trusted confirmation. The alert path remains opt-in.

Run npm test with TEST_DATABASE_URL pointing to a disposable migrated DB.
Tests use synthetic schedule rows inside rolled-back transactions. Rollback
by restoring the prior app pair, leaving additive tables intact. The cap
trigger remains active for scheduled events. No production changes.

### Local mobile tournament regression

The frontend's tests/mobile_tournament.py starts tests/mobile-fixture.mjs as a subprocess.
Use only a migrated disposable ltg_handoff database on a private Unix socket under /tmp.
The fixture runs the access, tournament and leaderboard routes on loopback with fake
mail and synthetic events in a rolled-back transaction. PostgreSQL sequences can still
advance. Never register the fixture redirect in the application. See frontend RECOVERY.md
for the paired run. This checks the application logic without testing live feeds,
real email delivery or deployment configuration.

### Sign-in from a lineup

The link request may include an event ID. The sender includes a valid numeric
event ID in the fragment of the existing verification URL so the frontend can
resume the lineup. This does not grant access or affect token verification. Links
without an event ID retain their home destination. The browser fixture covers the
return to the tournament and tests/access.test.js checks that URL input cannot
replace the configured frontend origin.

### Confirmed golfer status and bench swaps

Migration 20270108 records the round of a withdrawal and the round after which
an official cut was confirmed. Call the private `confirmCut(db, tournament,
playerIds, afterRound)` helper with official cut decisions before advancing
the field to the next round. A repeated confirmation leaves the revision
unchanged. Missing results and missing tee times are insufficient evidence
to mark a golfer as cut or withdrawn.

The team endpoint returns confirmed cut IDs. An affected starter with no tee
time may be benched in a later round when the cut or withdrawal was recorded
in an earlier round. A recorded tee time still locks either side of a change.
All incoming starters still need to qualify under the existing roster, tier
and segment-use rules. Pre-start withdrawal email continues through its
existing delivery setting.

The status migration was tested on disposable PostgreSQL. The trusted live
status feed remains to be connected. To undo the feature before rollout,
revert the application commits and retain the new columns.

### Single-league pilot and scoring trials

Configure `LTG_LEAGUE_ID` only when a deployment needs to pin the existing
Lumber Yard row by ID. Otherwise a unique Lumber Yard name or the sole league
row is used. The service no longer accepts league creation through the API.

Call `confirmCut` with confirmed cut golfers before `nextRound` publishes the
new tee sheet. The round update applies opted-in swaps transactionally.
Publish verified counts with
`publishResults(db, tournamentId, regulation, finishes, {eagles})`.
Supply one map per completed regulation round, including zero counts for
every golfer who completed that round. Count eagles and better, excluding
playoff holes. The separate eagle standings require complete coverage.

### Chalk, Bench Receipt and Yardage Book

The tournament roster response supplies a round-by-round Chalk benchmark
after first tee. Tied popularity counts use player ID order. Chalk follows the
most-picked captain for the tournament, and uses normal LTG starter and finish
scoring on the golfers chosen for each round.

The receipt uses tee sheets recorded by `publish` and `nextRound`, plus the
manager’s other segment uses and reservations when the round was first scored.
Score corrections keep those snapshots. If the historical records are missing,
the receipt cannot establish an eligible swap.

Yardage Book notes are private at creation. Members can opt in to sharing
a note when scores for its round are published. Edits close at the first
confirmed tee time and can be cleared before then by saving a blank note.
