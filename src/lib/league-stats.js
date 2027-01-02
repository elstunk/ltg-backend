import { roundPoints, scoreTeamGolfers } from './scoring.js';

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

const roundStarters = (team, round) =>
  team.starters[Math.max(0,...Object.keys(team.starters).map(Number).filter(n => n<=round))] ?? [];

export function chalkBenchmark(teams, regulation, finishes) {
  if (teams.length < 2 || !regulation?.length) return null;
  const golfers = new Map(teams.flatMap(team => team.roster.map(golfer => [golfer.id,golfer])));
  const rank = counts => [...counts].sort(([a,x],[b,y]) => y-x || (a<b ? -1 : a>b ? 1 : 0));
  const captainVotes = new Map();
  for (const team of teams) captainVotes.set(team.captain,(captainVotes.get(team.captain) ?? 0)+1);
  const captain = rank(captainVotes)[0][0];
  const starters = {};
  const countsByRound = [];
  for (let round=1; round<=regulation.length; round++) {
    const counts = new Map();
    for (const team of teams)
      for (const id of roundStarters(team,round)) counts.set(id,(counts.get(id) ?? 0)+1);
    const ranked = rank(counts);
    const picks = [['A',1],['B',2],['C',1]].flatMap(([tier,size]) =>
      ranked.filter(([id]) => golfers.get(id)?.tier===tier).slice(0,size).map(([id]) => id));
    if (picks.length!==4) return null;
    starters[round]=picks;
    countsByRound.push(counts);
  }
  const roster = [...new Set([captain,...Object.values(starters).flat()])];
  const {result,golfers:scored} = scoreTeamGolfers({id:0,roster,starters,captain},regulation,finishes,{includeDaily:true});
  const byId = new Map(scored.map(golfer => [golfer.id,golfer]));
  return {
    total:result.total, bonus:finishes ? result.bonus : null, captain:golfers.get(captain)?.name,
    rounds:result.daily.map((total,index) => ({
      round:index+1,total,golfers:starters[index+1].map(id => ({
        ...golfers.get(id), votes:countsByRound[index].get(id), points:byId.get(id).daily[index],
        captain:id===captain
      }))
    }))
  };
}

export function benchReceipts(team, regulation, sheets, budgets, cuts, withdrawals) {
  return regulation.map((scores,index) => {
    const round = index+1;
    const sheet = sheets?.[round];
    const budget = budgets?.[round];
    const openedAt = Date.parse(sheet?.openedAt);
    if (!Number.isFinite(openedAt) || !budget) return {round,verified:false};
    const starters = roundStarters(team,round);
    const earlier = [];
    for (let previous=1; previous<round; previous++) earlier.push(...roundStarters(team,previous));
    const low = Math.min(...Object.values(scores));
    const points = id => Object.hasOwn(scores,id) ?
      roundPoints(scores[id],low)*(id===team.captain ? 1.25 : 1) : 0;
    const activeTee = id => Date.parse(sheet.teeTimes[id])>openedAt;
    const beforeRound = id => cuts?.[id]<round || withdrawals?.[id]<round;
    let best = null;
    for (const incoming of team.roster) {
      const id = incoming.id;
      const used = budget[id] ?? 0;
      if (starters.includes(id) || !Number.isInteger(scores[id]) || !activeTee(id) ||
          beforeRound(id) || withdrawals?.[id]===round || used>=3) continue;
      for (const outgoing of team.roster) {
        if (!starters.includes(outgoing.id) || incoming.tier!==outgoing.tier) continue;
        if (!activeTee(outgoing.id) &&
            !(beforeRound(outgoing.id) && !Object.hasOwn(sheet.teeTimes,outgoing.id))) continue;
        const brought = points(id);
        const replaced = points(outgoing.id);
        const gain = brought-replaced;
        const costsStart = !earlier.includes(id);
        if (gain>0 && (!best || gain>best.gain || (gain===best.gain && best.costsStart && !costsStart))) {
          best = {incoming:incoming.name,outgoing:outgoing.name,gain,brought,replaced,costsStart,
            remaining:3-used-Number(costsStart)};
        }
      }
    }
    return {round,verified:true,best};
  });
}
