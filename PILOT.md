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
Build the frontend from its tested draft commit with `VITE_API_URL=/ npm run
build`. Use `node scripts/pilot-server.js` on a dedicated staging service.
The server serves the frontend and API together, and checks the database
name and schema. The staging code protects the pages, assets and API.
Manager sign-in and enrollment still require the separate ten-address list.

Staging backend settings are `LTG_PILOT_MODE=1`, `LTG_PILOT_DIST` pointing
to the Vite dist directory, `FRONTEND_URL` set to the staging HTTPS origin,
and the private `DATABASE_URL`, `LTG_PILOT_EMAILS` and `LTG_PILOT_PASSCODE`.
Generate a random access code of at least 32 characters and share it privately
with the pilot group. Configure `/pilot/health` as the hosting health check.
Keep automatic deployments off. Leave the existing production service as is.
Render Free web services share workspace allowances. Verify available
bandwidth, build minutes and instance hours before provisioning. A free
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
