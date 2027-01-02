import { scoreTeamGolfers } from './scoring.js';

export function leagueTeamHistory(rows) {
  return rows.map(row => {
    const { regulation, finishes, starters, captain_id, entry_id, withdrawals, ...entry } = row;
    if (!entry.final || !Array.isArray(regulation)) return { ...entry, points:null, golferResults:[] };
    const { result, golfers } = scoreTeamGolfers({
      id:entry_id, roster:entry.roster.map(p => p.id), starters, captain:captain_id
    }, regulation, finishes);
    return { ...entry, points:result.total, golferResults:golfers.map(golfer => ({
      ...golfer, started:golfer.started || withdrawals.includes(golfer.id)
    })) };
  });
}
