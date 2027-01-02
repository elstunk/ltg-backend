# Ten-manager tournament pilot

Run one real tournament as a private, no-stakes rehearsal with current LTG
rules and scoring. Keep the 2027 season draft separate. The local pilot test
uses a made-up event and fake email.

## Workbook career history

Use the workbook's **Career Record** tab for dated results. The Year column
defines the season, including fall events played in the previous calendar year.
Keep both winners on shared events and retain historical segment labels. The
2026 Most Wins award uses the season from the matching entry on the 2026 tab.
Keep the workbook and private source exports outside the repository.

**Current Loser** stores career totals separately. Tournaments sums Tournament
Value from the manager's start date, with manual totals for two undated entries.
Tournament Wins, Segment Wins and Majors sum their respective Career Record
columns by manager. Win % divides Tournament Wins by Tournaments. Final Group
weights tournament wins at 1.5, segment wins at 3, majors at 3.25 and turkeys at
4.5, subtracts one eighth of the win drought, then divides by Tournaments and
multiplies by 100. This is the prior Final Group calculation preserved in the
workbook's Power Ranking sheet.

For a calculated **Last Tourney Win**, find the manager's latest date with a
positive Tournament Value, then sum Tournament Value on dates after it. This
counts two half-credit rows as one tournament and leaves the drought blank for
a manager without a credited win.

The workbook now calculates Turkey, Carp, the Salmon Hall of Fame and the
power rating. Add a finalized result to the Career Record table. Preserve the
published Salmon baseline and let the live formulas track current droughts and
streaks closed after the baseline. A shared tournament contributes one event
when both credited winners are recorded.

The power rating defaults to 24 months, a 12-month recency half-life, a $50
payout benchmark and an eight-tournament stabilizer. Payouts use a capped
square-root adjustment with half weight. A rating of 100 represents the
equal-share win rate for the active league. Read manager results and the
settings from the live workbook when refreshing the private archive. Keep
member links and commissioner finance settings with the league.

### Personal OneDrive sync

Apply `20270113_onedrive_sync.sql` to the isolated pilot database before
enabling the connection. In Microsoft Entra, register a web app that supports
personal Microsoft accounts. Add this exact web redirect URI.

```
https://ltg-pilot-staging.onrender.com/api/leagues/1/onedrive/callback
```

Add the delegated Microsoft Graph permission `Files.Read`. The sign-in also
requests `offline_access` for refresh tokens. Put the client ID and client
secret value in the private staging service as `LTG_ONEDRIVE_CLIENT_ID` and
`LTG_ONEDRIVE_CLIENT_SECRET`. Set `LTG_ONEDRIVE_LEAGUE_ID=1`, set
`LTG_ONEDRIVE_WORKBOOK_PATH` to the exact path relative to the personal
OneDrive root, and generate a stable 32-byte base64 key for
`LTG_ONEDRIVE_TOKEN_KEY`. Keep that key across deploys. The commissioner
then connects the owning Microsoft account from League settings.

League stats and team pages check for changed workbook versions when opened.
The pilot also starts a check on boot and checks hourly while the service is
running. An hourly scheduled request to `GET /pilot/health` wakes the pilot
after idle periods. The health route returns only readiness. The
authenticated `POST /pilot/onedrive/refresh` route remains available for
operators with the separate `LTG_ONEDRIVE_SYNC_KEY`. The
application checks at most once per five minutes in the background and keeps
the last complete snapshot if a download fails or a workbook save is in
progress. Verify the last successful sync in Commissioner settings. To roll
back, remove the OneDrive client ID from staging and redeploy.

## Before opening access

- Treat the old Render credential as exposed. Render reported suspension
  in November 2025 and a 14-day grace period. The exact resource is now
  absent from the connected workspace. Those checks support retirement,
  but final deletion has not been confirmed. Keep that database and its
  credentials out of staging. If the resource is found in another workspace,
  revoke the old credential through Render. Track default-branch cleanup
  in [the security-only PR](https://github.com/elstunk/ltg-backend/pull/3).
- Use an isolated staging frontend, backend and PostgreSQL database. Apply the
  migrations in order and verify the backend reads the staging schema. Keep
  the pilot database separate. The staging server checks invited sessions
  before returning tournament data.
- Set `LTG_PILOT_MODE=1` and `LTG_PILOT_EMAILS` to the private, comma-separated
  list of ten distinct manager addresses on the staging backend. This controls
  authentication and entry. In staging, research and leaderboards also require
  a valid session cookie for an invited account. Verify one invited address and one
  excluded address with an approved email sender.
- Select a single tournament and get permission to use its live field, outright
  odds, zoned tee times, golfer status and official results. Use a separate
  staging schedule entry for that event. Set the field tiers from the frozen
  market before managers join. Assign one operator and one score checker.

## Rehearsal

1. Have ten managers sign in on phones, join the same event, and save their
   rosters, starters and captains. Confirm ten distinct entries.
2. Check a pre-start withdrawal and pickup before first tee. Verify that only
   the affected manager sees the relevant lineup alert.
3. On a round change, confirm starters carry over. Check an official cut and
   an available same-tier bench swap. Confirm that a golfer whose tee time
   passed cannot be swapped in.
4. Rehearse a delayed or corrected feed in staging. Record when the operator
   received the change and when a manager could see or act on it.
5. Independently calculate the round lows, captain points, shared finishes
   and final team scores from the official results. Reconcile them against
   the leaderboard before sharing the outcome with the group.

## Local check

Run `npm test` with `TEST_DATABASE_URL` pointing at a migrated disposable
database. The pilot test creates ten competing entries in a rolled-back
transaction and uses an injected sender. It checks that an excluded address
gets no message and that all ten managers reach the final board. The frontend
mobile tournament test separately checks the alert, swap and lock flow.

## Staging package

The isolated Neon Free project is named **LumberTier Golf Pilot Staging**.
Its database is `ltg_pilot`. The schema is migrated and the schedule is empty.
On a dedicated Render Free web service use Node 22, the backend draft
branch, build command `bash scripts/build-pilot.sh`, and start command
`node scripts/pilot-server.js`. The build compiles the pinned frontend
commit with a same-origin API and puts the result in `.pilot-dist`.
The server serves the frontend and API together, and checks the database
name and schema. The sign-in page and its static assets are available before login. Tournament
pages and APIs require an invited email session.

Staging backend settings are `LTG_PILOT_MODE=1`, `LTG_PILOT_DIST` pointing
to `.pilot-dist`, `FRONTEND_URL` set to the staging HTTPS origin,
and the private `DATABASE_URL` and `LTG_PILOT_EMAILS`. Configure `/pilot/health` as the hosting health check.
Keep automatic deployments off. Leave the existing production service as is.
Render Free web services share workspace allowances. Verify available
bandwidth, build minutes and instance hours in Render Billing → Included Usage
before provisioning. A free
service can sleep between visits, so test the cold-start experience.

## Email and golf data costs

- Resend Free supports 100 email recipients per day and 3,000 per month.
  The existing `lumbertiergolf.com` sender domain is verified. For staging,
  install a domain-scoped sending key in `RESEND_API_KEY` and use a sender
  on that domain in `RESEND_FROM`. Keep withdrawal email disabled until
  the owner approves it. Verify sign-in delivery with an approved test
  recipient before inviting the ten managers.
- Cheapest data path for one event is an operator-assisted pilot using a
  permitted source. Obtain one complete pre-event outright market and verified
  tee times, then manually confirm cuts, withdrawals and official finishes
  throughout the event. Enter the full-field completed round scores. Keep a
  timestamped record of the source and changes. This takes operator time and
  source permission, and can avoid a recurring API charge.
- For automation, ask Sportradar about a one-event evaluation that permits
  sharing scores with the pilot group. Its Golf API documents live scores and
  tee times. Confirm cut and withdrawal fields and obtain a separate outright
  odds source if needed. Data Golf lists Scratch Plus at $30 per month and
  documents API access, live data and odds tools. Confirm the required live
  fields and private-league usage terms before subscribing.
- The public ESPN endpoint was suitable for local research and historical
  replay. Its public availability does not establish permission for a hosted
  feed. Its importer also lacks the complete odds and verified status inputs
  required for contest operation.

References: [Render Free services](https://render.com/docs/free),
[Neon plans](https://neon.com/docs/introduction/plans),
[Resend quotas](https://resend.com/docs/knowledge-base/account-quotas-and-limits),
[Sportradar Golf API](https://developer.sportradar.com/golf/reference/golf-overview),
[Data Golf pricing](https://datagolf.com/subscribe).

## Manual intake for the first tournament

### Local acceptance and owner handoff

Run the frontend's `tests/mobile_tournament.py` using the disposable Postgres
and loopback setup in frontend `RECOVERY.md`. It connects a fake sign-in to
actual tournament saves and private league standings, including the pre-tee
reveal boundary, a second member's roster, and the dropped-score difference.
Run `npm test` with `TEST_DATABASE_URL` pointed at a disposable database for
the separate ten-manager access and rules checks.

Before the private no-stakes pilot, confirm the invited recipients, authorize
a hosted sign-in delivery check to one address, and name the operator who will
record the permitted data sources and post official updates. The American
Express needs a complete outright market and verified tee sheet before the
operator releases the field. Keep the 2027 schedule draft separate.

Copy [the empty intake file](fixtures/pilot/intake.example.json) to a local
file outside Git. Enter the event name, provider or official source reference
in `event.source`, and the earliest zoned first-round tee time in
`event.opens`. Each golfer entry has `id`, `name`, decimal `winOdds` and
zoned `teeTime`. Enter a single complete market before freezing tiers.

Add each completed regulation round in order. A round has a `source`, a
`strokes` list of `{id, strokes}`, and an optional `status` list of
`{id, kind, source, confirmedAt}`. Enter `cut` or `withdrawn` only when
confirmed. Use the full field's completed rounds so the low is correct.
Keep additional tee time sheets by round with IDs and zoned tee times for
the operator to use when advancing. Each final finish has `id`, `place`
and `source`. Use the official place after any playoff. Exclude playoff
strokes from regulation rounds.

Run `node scripts/check-pilot-input.js path/to/pilot.json` to check formatting,
tier counts and supplied round lows. This command has no database connection.
The operator and verifier confirm completeness. Run
`node scripts/prepare-pilot-event.js path/to/pilot.json` to preview the
pre-tournament field. Once the event and market are confirmed, set
`LTG_PILOT_MODE=1` and use the dedicated `ltg_pilot` connection, then rerun
with `--apply`. The tool freezes the field and returns the lineup path.
It creates one staging-only schedule entry in season 2096 and rejects a
second registration. Use the existing private round and scoring helpers
for confirmed updates after the event starts.

Resend accepted the project sender and marked a message to its synthetic
delivery-test address as delivered. A staging application key and test from
the hosted app still need verification.

Data Golf's $30 monthly Scratch Plus plan includes API access to current
endpoints, odds screens and its own predictions and live model. Its field
updates API covers upcoming tee times and withdrawals. The monthly plan
excludes historical archive API endpoints. The $270 annual Scratch Plus
plan adds those archives. Confirm final cut timing, score corrections and
permission for private league use before paying.

The published [Data Golf terms](https://datagolf.com/terms-and-conditions)
describe website and API access as personal and non-commercial and prohibit
redistributing or transferring content. Get written permission covering
the private league's intended use before buying or connecting the feed.

## Hosted staging

[Private staging](https://ltg-pilot-staging.onrender.com) is on a dedicated
Render Free web service with automatic deploys off. The 2027 season
remains a draft and the pilot event will be entered manually.

The service uses the verified sender domain and a staging-only Resend key.
The first tester is on the allowlist. Keep the other nine slots reserved
until their addresses are entered privately. Visiting staging opens the
email sign-in page. Only a verified invite creates a cookie that can open
private tournament pages or API routes. The first tester confirmed
that staged email sign-in works. [Render service settings](https://dashboard.render.com/web/srv-dcqq6bflk1mc73c1e43g)

## Private league rehearsal

The league draft adds private membership, team names, commissioner
announcements, invitations and a choice of tournaments from the available
official schedule. A league invitation appears after an eligible manager signs
in. Private pilot admission still uses the separate staging allowlist.

League standings count selected events for members who joined by first tee.
The existing tournament lineup and golfer usage apply across the leagues a
manager belongs to. Other members see a team's roster and captain after first
tee. Team pages summarize finalized league events with roster appearances,
tournaments started, captain selections, points earned and extra captain
points. These totals use the tournament scoring rules.

For a league staging rollout, apply the league migration to the isolated
staging database and run the frontend build against the matching API. Rehearse
against a disposable field with at least two allowed managers. Tournament
selection uses the existing published schedule table. The 2027 season remains
draft and the league feature does not publish it.

The lineup uses `GET /api/team/golfers/:playerId/history` to load the signed-in
manager's finalized tournament contributions. The route serves private,
non-cacheable data from the existing roster, withdrawal and scoring records.
It needs no additional migration. Verify the 320px lineup flow with the
matching frontend before a staging rollout.

## Lumber History and Finance

Apply the archive migration before deploying the matching frontend. Each
archive belongs to one league. Only that league's members can read it and
only its commissioner can replace the snapshot or set dollar values.
Use a contact-free JSON export from the Career Record sheet and the
Salmon Hall of Fame. Keep the populated export out of the public repositories.
Attach career records to membership IDs when available. An exact active team
name can match a later signup. Renaming a linked team preserves its career record.

Historical awards are labeled by source year. Proposed tournament values
by ESPN ID can be edited before schedule publication and are copied into the
league event at first selection. Clear an amount to represent an unset
price. A zero amount is valid. Changing a selected event's value requires
commissioner access and is available until first tee. No payments, balances,
fee collection or automatic payout calculations are implemented.

### Historical roster and results rehearsal

The 2026 Career Record rows are stored as dated historical outcomes with the
workbook winner, payout and category. These rows do not create tournament
scores or schedule entries. Populate the private league's team section using
active but unlinked workbook records. Unlinked teams have archive pages without
memberships, invitations, emails or phone numbers. When a manager joins under
a matching team name, the archive record can link to the signed-in team.

## 2026 Masters practice replay

The private league replay uses the 91-player 2026 Masters field. Completed
round counts are 91, 91, 54 and 54, with full-field lows of 67, 65, 65 and 66.
The practice fixture uses historical round totals and final places. The tier
draw and 11 opposing lineups are generated independently of those scores.
The practice tier draw has the normal tier sizes and does not represent
historical win odds.

Each league member's replay has its own saved progress. Playing round one
locks the eight-golfer roster and captain. Before each later reveal,
the manager can move eligible golfers between starter and bench positions.
Each reveal uses the standard LTG scoring engine. Finish bonuses appear at
the end. The replay is independent of scheduled tournaments, season
standings, prizes, and roster-use limits. It does not create sample users
or send invitations.

Apply the replay migration and provision the one-time fixture only in the
private pilot database. Keep the populated fixture outside the public
repositories. The render build needs the matching frontend pin. Roll back
the Render revision if needed. The practice tables can stay in place without
affecting regular event records.

[2026 Masters result](https://www.espn.com/golf/leaderboard/_/tournamentId/401811941)

### Compare rosters

The replay includes each team's cumulative golfer contributions in the
round standings. The separate league comparison endpoint lists submitted
rosters only for members of that league and only after the tournament's
first tee. It reuses the scoring engine for completed rounds and includes
finish bonuses after official publication. Neither comparison writes picks
or results.

## League community

Apply migration `20270112_league_community.sql` only to the isolated staging
database for the pilot. It adds a league message table and an optional logo
column. Members can read and post messages in their own league. The server
attributes each post to the signed-in member, lists 20 posts at a time and
deduplicates submission retries. Each manager can save a 96-by-96 PNG logo
for their own team. The browser converts the original image before upload.

The golf headlines endpoint reads ESPN's public PGA news feed and caches up
to three story links. It sends no account or league data to ESPN. If the
feed is unavailable, the page keeps its links to ESPN and the official X
accounts. Roll back by restoring the previous application build and retaining
the new schema and posts.
