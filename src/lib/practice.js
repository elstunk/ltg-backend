import { createHash } from 'node:crypto';
import { rankField, validate } from './rosters.js';
import { chalkBenchmark } from './league-stats.js';
import { scoreTeamGolfers, scoreTeams, scoringTrials } from './scoring.js';

const empty = { roster:[], captain:null, starters:{}, played:0 };
const tiersInOrder = ['A','B','C'];
const startersPerTier = [1,2,1];
const bySeed = (seed, golfers) => golfers.map(id =>
  [id,createHash('sha256').update(JSON.stringify([seed,id])).digest('hex')]
).sort((a,b) => a[1].localeCompare(b[1])).map(([id]) => id);

function playable(fixture, round) {
  if (round < 3) return new Set(fixture.golfers.map(golfer => golfer.id));
  // Only show known weekend non-participation once the two opening rounds
  // have been revealed. A golfer who played any weekend round remains selectable.
  return new Set(fixture.rounds.slice(2).flatMap(scores => Object.keys(scores)));
}

export function practiceTiers(fixture) {
  return rankField(bySeed(fixture.key,fixture.golfers.map(golfer => golfer.id))
    .map((player_id,index) => ({player_id,decimal:index + 2})));
}

function sampleEntry(fixture, tiers, name, index, through) {
  const order = bySeed([fixture.key,name,index],fixture.golfers.map(golfer => golfer.id));
  const picks = tiersInOrder.map((tier,i) => order.filter(id => tiers[id] === tier).slice(0,startersPerTier[i]*2));
  const starters = {};
  for (let round=1; round<=through; round++) {
    const available = playable(fixture,round);
    starters[round] = picks.flatMap((pool,i) => [
      ...pool.filter(id => available.has(id)), ...pool.filter(id => !available.has(id))
    ].slice(0,startersPerTier[i]));
  }
  return { id:index+1, roster:picks.flat(), captain:order.find(id => starters[1].includes(id)), starters };
}

export function advancePractice(fixture, stored, change, {reveal = true} = {}) {
  const progress = stored?.progress ?? empty;
  if (!reveal && progress.played) return {error:'The practice tournament has already started.'};
  const round = progress.played + 1;
  if (round > fixture.rounds.length) return {error:'This replay is finished.'};
  const tiers = practiceTiers(fixture);
  const now = Date.now();
  const nextTee = new Date(now + 60000).toISOString();
  const available = playable(fixture,round);
  const version = stored?.version ?? 0;
  const error = validate({
    ...progress, tiers, round_no:round, version, revision:1, withdrawn:[],
    cut_after_round:Object.fromEntries(Object.keys(tiers).filter(id => !available.has(id)).map(id => [id,2])),
    tee_times:Object.fromEntries(Object.keys(tiers).map(id => [id,nextTee])),
    starts_at:nextTee,status:round === 1 ? 'upcoming' : 'live'
  }, {...change, revision:1}, now);
  if (error) return {error};
  return { progress:{ roster:change.roster, captain:change.captain, played:reveal ? round : 0,
    starters:{...progress.starters,[round]:change.starters} } };
}

export function practiceView(fixture, stored, teamName) {
  const progress = stored?.progress ?? empty;
  const { played, starters } = progress;
  const finished = played >= fixture.rounds.length;
  const available = playable(fixture,played + 1);
  const tiers = practiceTiers(fixture);
  const golfers = fixture.golfers.map(golfer => ({
    id:golfer.id,name:golfer.name,tier:tiers[golfer.id],unavailable:!available.has(golfer.id)
  }));
  const names = [teamName,...fixture.opponents];
  const roundScores = fixture.rounds.slice(0,played);
  const golferRounds = Object.fromEntries(golfers.map(({id}) => [
    id, roundScores.map(scores => scores[id] ?? null)
  ]));
  const finishResults = finished ? fixture.finishes : null;
  const lows = roundScores.map(round => Math.min(...Object.values(round)));
  const teams = played ? [
    {id:0,...progress},
    ...fixture.opponents.map((name,index) => sampleEntry(fixture,tiers,name,index,played))
  ] : [];
  const leaderboard = played ? scoreTeams(teams,roundScores,finishResults).map(row => {
    const team = teams[row.entry_id];
    const { captain, roster, starters } = team;
    const lastStarters = starters[played];
    const earned = new Map(scoreTeamGolfers(team,roundScores,finishResults,{includeDaily:true})
      .golfers.map(golfer => [golfer.id,golfer]));
    return { id:row.entry_id, name:names[row.entry_id], rank:row.rank, total:row.total,
      captainPoints:row.captain_points, daily:row.daily, bonus:row.bonus,
      roster:roster.map(id => {
        const golfer = earned.get(id);
        return {id,captain:id === captain,starter:lastStarters.includes(id),points:golfer.points,
          daily:golfer.daily,rounds:golfer.rounds,bonus:finished ? golfer.finishBonus : null};
      }) };
  }) : [];
  const byId = new Map(golfers.map(golfer => [golfer.id,golfer]));
  const chalk = chalkBenchmark(teams.map(team => ({...team,
    roster:team.roster.map(id => { const {name,tier} = byId.get(id); return {id,name,tier}; })
  })),roundScores,finishResults);
  const own = leaderboard.find(team => team.id === 0);
  const golferPoints = Object.fromEntries((own?.roster ?? []).map(golfer => [golfer.id,golfer.points]));
  return { title:fixture.title, source:fixture.source, golfers, teams:names, roundCount:fixture.rounds.length,
    version:stored?.version ?? 0, played, finished, lows, leaderboard, chalk,
    trials:played ? scoringTrials(teams,roundScores,finishResults,null) : null,
    roster:progress.roster, captain:progress.captain, starters:starters[played || 1] ?? [], golferPoints, golferRounds };
}
