# Ten-manager tournament pilot

Run one real tournament as a private, no-stakes rehearsal with current LTG
rules and scoring. Keep the 2027 season draft separate. The local pilot test
uses a made-up event and fake email.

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
  previews and API access restricted to the pilot group at the hosting layer.
- Set `LTG_PILOT_MODE=1` and `LTG_PILOT_EMAILS` to the private, comma-separated
  list of ten distinct manager addresses on the staging backend. This controls
  authentication and entry. The public research and leaderboard endpoints still
  require the hosting access restriction. Verify one invited address and one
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
name and schema. The staging code protects the pages, assets and API.
Manager sign-in and enrollment still require the separate ten-address list.

Staging backend settings are `LTG_PILOT_MODE=1`, `LTG_PILOT_DIST` pointing
to `.pilot-dist`, `FRONTEND_URL` set to the staging HTTPS origin,
and the private `DATABASE_URL`, `LTG_PILOT_EMAILS` and `LTG_PILOT_PASSCODE`.
Generate a random access code of at least 32 characters and share it privately
with the pilot group. Configure `/pilot/health` as the hosting health check.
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
The operator and verifier confirm completeness and use the existing private
field and scoring helpers on staging for the one selected event.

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
Render Free web service with automatic deploys off. The health route passed
over HTTPS. The site gate and anonymous season API returned 401, and the
gate rejected an incorrect code. The connected Neon staging database still
has zero scheduled events and zero teams. The 2027 season remains a draft.

The service has a staging-only Resend key and a verified sender domain.
The ten allowlist slots are reserved addresses until the actual roster is
entered privately in Render. An app-to-inbox test is pending with an invited
tester. The access code is stored in the staging service's environment as
`LTG_PILOT_PASSCODE`. Keep it out of Git and share it through a private
channel. [Render service settings](https://dashboard.render.com/web/srv-dcqq6bflk1mc73c1e43g)
