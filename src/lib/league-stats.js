import { roundPoints, scoreTeamGolfers } from './scoring.js';

export function openingRoundBenchReport(team, regulation) {
  const scores = regulation?.[0];
  const starters = team.starters?.[1];
  if (!scores || !starters?.length || !team.roster?.length) return null;
  const low = Math.min(...Object.values(scores));
  const points = golfer => roundPoints(scores[golfer.id],low) * (golfer.id === team.captain ? 1.25 : 1);
  let best = null;
  for (const incoming of team.roster) {
    if (starters.includes(incoming.id) || !Number.isInteger(scores[incoming.id]) ||
      team.withdrawn?.includes(incoming.id) || team.exhausted?.includes(incoming.id)) continue;
    for (const outgoing of team.roster) {
      if (!starters.includes(outgoing.id) || outgoing.tier !== incoming.tier ||
        !Number.isInteger(scores[outgoing.id])) continue;
      const gain = points(incoming) - points(outgoing);
      if (gain > 0 && (!best || gain > best.gain)) {
        best = { incoming:incoming.name, outgoing:outgoing.name, gain };
      }
    }
  }
  return best;
}

export function scoreHistoryGolfers({ entry_id, starters, captain_id, regulation, finishes, withdrawals }, roster) {
  const { result, golfers } = scoreTeamGolfers({
    id:entry_id, roster, starters, captain:captain_id
  }, regulation, finishes);
  return { points:result.total, captainPoints:result.captain_points, golferResults:golfers.map(golfer => ({
    ...golfer, started:golfer.started || withdrawals.includes(golfer.id)
  })) };
}

export function leagueTeamHistory(rows) {
  return rows.map(row => {
    const { regulation, finishes, starters, captain_id, entry_id, withdrawals, ...entry } = row;
    if (!entry.final || !Array.isArray(regulation)) return { ...entry, points:null, golferResults:[] };
    return { ...entry, ...scoreHistoryGolfers(row, entry.roster.map(p => p.id)) };
  });
}
