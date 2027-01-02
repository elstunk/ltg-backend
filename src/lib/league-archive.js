const nameKey = name => name.trim().toLowerCase().replace(/\s+/g, ' ');
const text = value => typeof value === 'string' && value.trim().length > 0 &&
  value.length <= 100 && !/[@\r\n]|\b(?:\+?1[ .-]?)?\(?\d{3}\)?[ .-]?\d{3}[ .-]?\d{4}\b/.test(value);
const count = value => Number.isSafeInteger(value) && value >= 0;
const decimal = value => Number.isFinite(value) && value >= 0;
export const cents = value => count(value) && value <= 99999999;
const date = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
const numbers = {
  lastTournamentWin:count, tournaments:count, tournamentWins:decimal, winRate:value => decimal(value) && value <= 1,
  segmentWins:count, majors:count, turkey:count, carp:count, finalGroup:decimal
};

export function prepareArchive(body, members) {
  if (!date(body?.snapshotDate) || !Array.isArray(body.teams) || !body.teams.length || body.teams.length > 250 ||
    !Array.isArray(body.salmonHallOfFame) || body.salmonHallOfFame.length > 250) return null;
  const { snapshotDate } = body;
  const seen = new Set();
  const linked = new Set();
  const teams = [];
  for (const row of body.teams) {
    if (!text(row?.manager) || !text(row.team) || typeof row.active !== 'boolean' ||
      (row.startDate != null && !date(row.startDate)) || seen.has(nameKey(row.team))) return null;
    seen.add(nameKey(row.team));
    const { manager, team, active, startDate = null, memberId = null } = row;
    if (memberId !== null && (!members.some(member => member.id === memberId) || linked.has(memberId))) return null;
    if (memberId !== null) linked.add(memberId);
    const career = { manager, team, active, startDate, memberId };
    for (const [key, valid] of Object.entries(numbers)) {
      const value = row[key] ?? null;
      if (value !== null && !valid(value)) return null;
      career[key] = value;
    }
    if (row.powerRating != null && !decimal(row.powerRating)) return null;
    if (row.powerRating != null) career.powerRating = row.powerRating;
    teams.push(career);
  }
  const powerRanking = body.powerRanking;
  if (powerRanking != null && (!date(powerRanking.asOf) || !count(powerRanking.lookbackMonths) ||
    powerRanking.lookbackMonths === 0 || !count(powerRanking.halfLifeMonths) ||
    !decimal(powerRanking.payoutInfluence) || powerRanking.payoutInfluence > 1 ||
    !cents(powerRanking.payoutBenchmarkCents) || powerRanking.payoutBenchmarkCents === 0 ||
    !decimal(powerRanking.stabilizer))) return null;
  const salmonHallOfFame = [];
  for (const row of body.salmonHallOfFame) {
    if (!text(row?.manager) || !['Record','Complete','ACTIVE'].includes(row.status) || !count(row.tournaments) ||
      (row.startedOn != null && !date(row.startedOn)) ||
      (row.endedOn != null && (!date(row.endedOn) || !row.startedOn ||
        row.endedOn < row.startedOn || row.status === 'ACTIVE'))) return null;
    const { manager, status, tournaments, startedOn, endedOn } = row;
    salmonHallOfFame.push({ manager, status, tournaments,
      ...(startedOn ? {startedOn} : {}), ...(endedOn ? {endedOn} : {}) });
  }
  const draftValues = [];
  const draftIds = new Set();
  if (!Array.isArray(body.draftValues ?? []) || (body.draftValues?.length ?? 0) > 100) return null;
  for (const row of body.draftValues ?? []) {
    if (!text(row?.name) || typeof row.espnId !== 'string' || !/^\d{1,16}$/.test(row.espnId) ||
      draftIds.has(row.espnId) || ![1,2,3].includes(row.segment) ||
      (row.valueCents !== null && !cents(row.valueCents)) ||
      (row.sourceEvent != null && (!text(row.sourceEvent) || !cents(row.sourceCents)))) return null;
    const { espnId, name, segment, valueCents, sourceEvent = null, sourceCents = null } = row;
    draftIds.add(espnId);
    draftValues.push({ espnId, name, segment, valueCents, sourceEvent, sourceCents });
  }
  const awards = [];
  if (!Array.isArray(body.awards ?? []) || (body.awards?.length ?? 0) > 30) return null;
  for (const row of body.awards ?? []) {
    if (!text(row?.name) || !cents(row.cents)) return null;
    awards.push({ name:row.name, cents:row.cents });
  }
  const results = [];
  const resultKeys = new Set();
  if (!Array.isArray(body.results ?? []) || (body.results?.length ?? 0) > 500) return null;
  for (const row of body.results ?? []) {
    if (!text(row?.name) || !text(row.winner) || !date(row.date) || !cents(row.payoutCents) ||
      !['event','segment','award'].includes(row.kind) || typeof row.major !== 'boolean' ||
      (row.season !== undefined && (!Number.isInteger(row.season) || row.season < 1900 || row.season > 9999)) ||
      (row.shared !== undefined && typeof row.shared !== 'boolean') ||
      (row.kind === 'award' ? row.segment !== null :
        ![1,2,3,4].includes(row.segment) && !(row.kind === 'event' && row.segment === 'Covid')) ||
      (row.major && row.kind !== 'event')) return null;
    const key = JSON.stringify([row.date, nameKey(row.name), row.kind, nameKey(row.winner)]);
    if (resultKeys.has(key)) return null;
    resultKeys.add(key);
    const { name, winner, date:playedOn, payoutCents, kind, segment, major } = row;
    results.push({ name, winner, date:playedOn, payoutCents, kind, segment, major,
      ...(row.season === undefined ? {} : {season:row.season}), ...(row.shared ? {shared:true} : {}) });
  }
  results.sort((a,b) => a.date.localeCompare(b.date));
  return { snapshotDate, teams:linkArchiveTeams(teams,members), salmonHallOfFame, draftValues, awards, results,
    ...(powerRanking == null ? {} : {powerRanking:{
      asOf:powerRanking.asOf, lookbackMonths:powerRanking.lookbackMonths, halfLifeMonths:powerRanking.halfLifeMonths,
      payoutInfluence:powerRanking.payoutInfluence, payoutBenchmarkCents:powerRanking.payoutBenchmarkCents,
      stabilizer:powerRanking.stabilizer
    }})
  };
}

// Exact names can resolve records for managers who joined after the import.
// An already linked member ID takes precedence, including after a team rename.
export function linkArchiveTeams(teams, members) {
  const linked = new Set(teams.map(row => row.memberId).filter(id => id !== null));
  return teams.map(row => {
    if (row.memberId !== null || !row.active) return row;
    const matches = members.filter(member => nameKey(member.team_name) === nameKey(row.team));
    if (matches.length !== 1 || linked.has(matches[0].id)) return row;
    return { ...row, memberId:matches[0].id };
  });
}
