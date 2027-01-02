# LumberTier decision log · 2026-12-30

## Historical audit · December 2026

The owner requires preservation of existing mechanics and prohibits speculative rules. No owner-approved scoring specification or worked results were found in either repository. Both AGENTS files agree (backend f578295, frontend 0ac9013). Keep this distinction when extending the product.

| Evidence | Observed behavior | Limit |
| --- | --- | --- |
| Backend 0c6c51f, data/mock.js and routes/lineup.js | Four sample players in A–D. Accepts a picks object and tiebreaker. All totals are zero, sorted ascending. | No scoring or tie formula. Guest identity is a mock. |
| Backend 80c9015, src/routes/leaderboard.js | Orders golfer scores by pos_sort. | Golf results cannot rank fantasy entries. |
| Backend 910d2bb and 20251101 baseline migration | Integer tournament IDs, users, lineups with JSON picks, leaderboard JSON snapshots. | No contest eligibility, pick limits or scoring constraints. The two purse migrations contain comments only. |
| Frontend be082b0, LineupBuilder and research pages | One choice per displayed tier. A–D order, U fallback. Last-eight average, last-four trend, cuts and top-10/25 columns. | No definition of official tiers, U eligibility, form windows or weighting. Inactive app/lineup uses an array example. Active Vite code uses a map. |
| Frontend 2a9c5d and current Leaderboard | Rank ascending, signed totals, zero displayed as E, tiebreaker column and optional 60-second refresh. | Display behavior does not define rank calculation. |

## Historical implementation · superseded where the current rules differ

- PR 2 incorporates backend PR 1 through da5d069 so the handoff branch includes its database, schedule and research dependencies. Do not independently replay those migrations or treat the two PRs as separate installations.
- Store optional supplied tiers on tournament membership. No automatic tier generation. Unassigned fields remain read-only. Fully tiered fields allow local drafts. The server advertises submission_enabled=false. Authenticated, structurally valid submissions return 409 and never write entries. Invalid picks return 400 and anonymous attempts return 401. No guest fallback.
- The newest fantasy snapshot by updated_at then ID supplies ranks and totals. Only entries with entry_id are eligible for display. Unrecognized golfer snapshots return 503. Public names exclude emails. No snapshot yields an empty board. No calculation or live feed is implied.
- Auth uses random single-use links and revocable seven-day bearer sessions. Only digests are stored for tokens. Default link lifetime is 30 minutes. Request limits are one link per address per minute and ten attempts per process per source IP per minute. Validate proxy behavior, retention, browser token storage and sender configuration before rollout. No real email sent in tests.

## Historical questions

Recover the latest rules chat or obtain an approved example tournament with player tiers, picks, raw results, expected totals and ranks. Include tie, cut, WD and DQ cases. Confirm tier construction and picks, eligibility, entry count, lock and edit times, payout rules if applicable, and visibility of picks before publication. Confirm permitted data use. Record the approving source and add fixtures before enabling writes or score calculation.

## Owner-confirmed roster rules · 2026-12-30 · supersedes earlier roster assumptions

**Tiers are locked once released.** Rank by weekly tournament win odds. The shortest-odds 25% are A, middle 50% B and longest-odds 25% C. Odds changes and withdrawals never move another golfer between tiers.

| Tier | Roster | Starters each round | Bench |
| --- | ---: | ---: | ---: |
| A | 2 | 1 | 1 |
| B | 4 | 2 | 2 |
| C | 2 | 1 | 1 |

The eight golfers lock at tournament start. Carry starters forward from the last saved round. A golfer locks as starter or bench at their own tee time each round. Check both sides of any swap. Notify affected managers immediately by email for confirmed pre-start withdrawals. Managers can replace that golfer in the same tier before the tournament begins. No roster replacement after tournament start. This establishes no scoring penalties.

### Delegated choices and operational limits

Round N/4 to nearest integer (half up) for each outside tier and assign the remainder to B. Break equal decimal win odds by stable player ID, ascending lexical order. Require one complete market. Use earliest supplied first-round tee time for the tournament boundary and server clock for enforcement. Use explicit schedule updates for delays. Missing times after start lock conservatively.

The development model uses one explicitly provisioned team per account and tournament. This is not an approved entry limit. GET /api/team/:id supplies roster, starters, round, version and revision. POST /api/lineup/submit accepts these with tournament_id. Reject stale edits. Never auto-enroll or publish odds from sample data. See scoring below. Fees, eligibility and prizes remain open.

## Owner-confirmed scoring · supersedes the placeholder totals

Choose one of the eight rostered golfers as captain before the tournament starts.
The captain locks with the roster. Apply 1.25× to all points the captain earns,
including finish bonuses. Preserve exact quarter points.

For each regulation round, every starter with a finished round earns
max(0, 20 − 2 × (strokes − lowest completed round in the entire field)).
All tied lows earn 20. At a low of 60, a 63 earns 14 and a 73 earns 0.
Benched golfers earn no round points. Missed cuts, withdrawals and DQs do
not erase finished rounds. Missing and unfinished rounds earn nothing.

At the final result, golfers started at least once earn 20 for first, 10
for second including ties, or 5 for third including ties. Sunday bench
status does not disqualify a prior starter. Use official finishing places.
Three golfers tied second receive 10 each and the next place is fifth.
Exclude playoff strokes. Use the post-playoff result to decide the winner.

Owner-confirmed tournament tiebreaker: higher captain points win when team
totals match. Compare the captain’s full weighted contribution, including
eligible finish bonuses. Never add it to the total twice. For now, teams tied
on both measures share the finish. Segment and overall standings retain
shared ranks for equal totals without a cumulative captain tiebreaker.

## Owner-confirmed season and availability · 2026-12-30

- Each season has three independent segments of 7–10 tournaments each. Aim for similar segment sizes. KY has not finalized this year's tournament list. Do not infer membership from a PGA calendar.
- Each manager may use the same golfer in at most three tournaments per segment. Reset at every segment boundary. Count one use for starting at least one round, regardless of how many rounds the golfer starts. Captaining never adds a use. A rostered golfer benched throughout consumes zero.
- A withdrawal counts if the golfer occupied a starting seat when withdrawn or started earlier. A withdrawal entirely on the bench consumes zero. No completed round or minimum score is required for usage. Usage is independent of fantasy points and score drops.
- Show uses and remaining availability alongside golfers. Prevent a fourth start in a different event. A golfer may keep starting in the same tournament on their third use.
- Segment competitions use cumulative tournament points and drop one lowest tournament score per manager per segment, including only one when the low is tied. Overall standings count every tournament score across all three segments, including scores dropped from segment standings. No overall drops. Allow midseason entry.
- Preserve the tournament scoring, captain, frozen tiers, lineup and withdrawal rules above.

### Working interpretations to review

Count finalized entries only. For late entrants do not synthesize scores for weeks before entry. Show the drop provisionally as results arrive, including when the only available score is the lowest. No extra fantasy tie decision or payout rule. Annual event assignments remain pending.

## Owner-confirmed PGA Tour schedule policy

Include the FedExCup Playoffs. Exclude the Zurich Classic of New Orleans
and Ryder Cup. Use standard LTG scoring for every tournament, including
majors, signature events and playoffs. No event multipliers. The captain
multiplier still applies. FedExCup events are distinct from extra holes
used to decide a tournament winner.

### 2027 proposal only

See [the 31-event draft](SCHEDULE-2027.md). KY confirmed keeping GO by Raymond
James, omitting the four opposite-field events listed in the draft, and allowing
11 events in Segment 3 for 2027. The 10-event maximum still applies to the other
segments. The schedule remains unpublished.
Research calendar inclusion does not enroll an event in LTG.

## The Lumber Yard career records

The commissioner confirmed that a Turkey is three consecutive tournament
wins. A Carp is a completed season the manager played from the start without
a tournament win. The Salmon Hall of Fame preserves published records and
tracks active and completed winless streaks from Career Record.

The Power ranking replaces the old Final Group formula. The default lookback
is 24 months with a 12-month recency half-life. It applies a capped adjustment
for tournament payouts and a stabilizer for small samples. A rating of 100
is the league benchmark. These figures describe career and recent performance.

The Lumber Yard buy-in is $250 per manager. Tournament dollar values are
commissioner settings. Fantasy points, golfer use and standings follow the
competition rules above. The 2027 draft values use verified matches to 2026 workbook
payouts. Leave unmatched events unset. The schedule remains unpublished.

## Archived Yahoo Fantasy Golf reference

Preserve the old Yahoo Golf rules as historical source material when updating
the Lumber Yard. Yahoo's archived help documents the A/B/C roster, daily
foursome, carryover, low-round points and final finish bonus. It also records
a 2 a.m. Pacific lineup deadline and a ten-tournament season cap. LumberTier
uses the owner-confirmed individual tee locks, three-use segment limit,
captain multiplier and dropped-score rules above.

- [Yahoo roster composition](https://web.archive.org/web/20071227212617/http://help.yahoo.com:80/l/us/yahoo/golf/rules/grules-05.html)
- [Yahoo active foursome and deadline](https://web.archive.org/web/20080105090154/http://help.yahoo.com:80/l/us/yahoo/golf/rules/grules-07.html)
- [Yahoo scoring and finish bonuses](https://web.archive.org/web/20071223175734/http://help.yahoo.com:80/l/us/yahoo/golf/scoring/golf-03.html)
- [Yahoo maximum starts](https://web.archive.org/web/20071222041058/http://help.yahoo.com:80/l/us/yahoo/golf/rules/grules-06.html)

## 2026 replay follow-up · private pilot

The Lumber Yard is the single invitation-only league. Existing accounts,
team records and commissioner invitations remain in use.

Managers can opt in to cut protection per saved tournament lineup. At official
round advance a confirmed cut starter can be replaced by an eligible same-tier
alternate. The manager can set their first Tier B alternate. The move respects
tee locks and segment uses, leaves earlier rounds intact, and records both
golfers on the lineup. This applies only to confirmed cuts.

The tournament’s Scoring trials panel shows two independent comparisons on
the same submitted lineups. The eight-stroke taper charges one point for each
stroke beyond eight back, with the same zero floor. The eagle trial adds two
points per eagle or better in a completed starter round, with captain weighting.
The eagle trial waits for verified hole counts. Official scores calculate
directly from the current round, finish and captain rules.
