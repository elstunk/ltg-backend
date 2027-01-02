import { scoreTeamGolfers } from './scoring.js';

export function scoreHistoryGolfers({ entry_id, starters, captain_id, regulation, finishes, withdrawals }, roster) {
  const { result, golfers } = scoreTeamGolfers({
    id:entry_id, roster, starters, captain:captain_id
  }, regulation, finishes);
  return { points:result.total, golferResults:golfers.map(golfer => ({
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
