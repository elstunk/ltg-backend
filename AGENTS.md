# LumberTier Golf — agent operating instructions

Status: recovered baseline, 2026-12-30. This is not an approved complete game rulebook.

## Mission
Build LumberTier Golf (LTG), a tier-based fantasy golf product. The Lumber Yard is the homepage; Caddy is the assistant concept. KY is the product owner. Preserve existing work; do not restart or change game mechanics merely to simplify implementation.

## Required workflow
- Read actual repository files, git status, history, migrations, tests and existing documentation before editing. Inspect the companion repository if accessible. Record missing access rather than guessing.
- Work on a feature branch, never directly on main for application changes. Use draft pull requests, small coherent commits, regression tests, and preview builds. No production deployment, merge, DNS change, paid resource creation or destructive database action without owner approval.
- Never run seed, reset, dedupe or migrations against production without explicit approval and a verified backup/rollback plan. The backend README contains legacy reset/seed instructions; these are NOT authorization.
- Never expose secrets, tokens, database URLs or personal email addresses. Use environment variables and sanitized fixtures. Both repos are public; do not commit private data.
- Report actual commands and results, untested paths, blockers, assumptions, and rollback steps. Health endpoints do not prove database connectivity. Do not claim tests passed unless run.
- Work independently on reversible technical repairs. Escalate unresolved product rules rather than inventing them. Keep a decision log and distinguish owner-approved rules from observed implementation.

## Recovered game behavior (not final rules)
Source: frontend src/pages/lineup/LineupBuilder.jsx and src/pages/leaderboard/Leaderboard.jsx, main, inspected 2026-12-30.
- Existing UI groups players by tier, with A/B/C/D intended order; missing tiers currently become U. One selection per displayed tier, keyed by player_id. This does not establish that U is a valid contest tier or that every contest must have exactly four picks.
- Draft key: ltg_lineup_draft_${tournamentId}. Submission contract expected: POST /api/lineup/submit with tournament_id and picks object; optional bearer token from ltg_session. Existing draft logic has bugs; do not treat those as rules.
- Fantasy leaderboard expects entry_id, user, total, rank, tiebreaker, picks A-D, updated_at; default rank ascending, refresh every 60 seconds. Signed golf-style total display is evidence of presentation only, not scoring formula. Do not expose participant email publicly.
- Research expects player_form with player_id, name, tier, last8_avg, last4_trend, cuts_made; inspect full research component for additional fields.
- UNKNOWN: exact scoring and weighting, ranking/tie resolution, cut/withdrawal/DQ penalties, tier assignment and sizes, required picks, lineup lock/edit rules, contest membership, fees/prizes, data licensing. Recover from historical source, migrations, tests and owner-approved docs; record conflicts. Do not implement speculative scoring or enforce guessed rules.

## Technical baseline
- Repositories: elstunk/ltg-frontend and elstunk/ltg-backend.
- Frontend is Vite + React 18 + React Router 6; stray Next.js app/ files are not the active entrypoint. Inspect before removing. Active src/main.jsx. VITE_API_URL is frontend API configuration; consolidate duplicated clients carefully.
- Backend Node >=20, ESM Fastify + PostgreSQL; server.js registers player, tournament and leaderboard routes under /api. Render backend; Vercel frontend project ltg-frontend (Vite, Node 22). Resend domain lumbertiergolf.com verified for sending. Domains lumbertier.golf and lumbertiergolf.com; do not change DNS. Netlify project association unverified. Current database provider/connectivity unverified; historical Render free DB suspension notice is not proof of deletion.
- API mismatch: GET /api/tournaments backend returns raw array; original frontend expected tournaments wrapper. Draft frontend PR #1 addresses both formats, removes silent demo fallback, adds loading/empty/error/retry. Build/browser validation pending.
- Frontend expects GET /api/tournament/:id/research, POST /api/lineup/submit and GET /api/auth/verify-link; active backend registration did not establish these routes. Inspect current code before restoring.
- GET /api/leaderboard/:id backend returns raw DB rows, frontend expects fantasy entry envelope. Do not equate golfer leaderboard with fantasy entry leaderboard.
- Backend package test script references vitest but dependency was missing when inspected. Verify lockfiles and use reproducible installs. Frontend build: npm run build. Add focused tests with documented fixtures.

## Design baseline
Existing UI uses system-ui, rounded cards, white/near-white surfaces, #111 dark text, #2a5cff blue accent, featured blue-to-dark gradient, #b00020 error. This is observed implementation, NOT approved final brand guide. Preserve terminology, improve accessibility and mobile layout; recover original brand assets before redesign.

## Immediate task order
1. Validate frontend draft PR #1 (branch caddy/tournament-list-recovery); inspect diff, install dependencies, build, test array/wrapper/empty/error/retry and navigation. Fix defects on branch; no merge.
2. Audit backend schema/migrations/history and actual nonproduction DB connectivity; identify authoritative rules and API contracts.
3. Restore research and lineup data contracts; fix stale drafts, empty-tier completion and invalid picks; do not guess contest rules.
4. Recover scoring specification and test fixtures before implementing scoring; restore fantasy leaderboard and authentication safely.
5. Maintain docs and decision log; verify previews and end-to-end flows before requesting production approval.

## Handoff
For each task, provide changed files, commit/PR links, tests actually run, remaining risks and owner decisions needed. This document is a recovered baseline; extend it with evidence and approved decisions, never silently promote assumptions to official rules.

## Integration update
Read RULES.md and README.md before continuing. The recovered baseline above is historical. PR 2 includes the PR 1 database work. The scoring and contest policy gaps remain unresolved.

The owner-confirmed roster section in RULES.md supersedes one-pick examples. Tiers are locked once released. Use the owner-confirmed scoring section of RULES.md and tests/scoring.test.js.

For season play read RULES.md, including the owner-confirmed season section. Do not infer an LTG season from all imported PGA events. Preserve segment-specific golfer availability independently of points.
