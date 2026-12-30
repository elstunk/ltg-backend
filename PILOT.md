# Ten-manager tournament pilot

Run one real tournament as a private, no-stakes rehearsal with current LTG
rules and scoring. Keep the 2027 season draft separate. The local pilot test
uses a made-up event and fake email.

## Before opening access

- Confirm the old Render database credential has been revoked or that the
  database was retired. The prior URL was committed to the public backend
  repository. The connected Render workspace has no matching resource.
  Remove any remaining tracked credential file from the default branch and
  store replacement credentials through the hosting provider's secret settings.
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
