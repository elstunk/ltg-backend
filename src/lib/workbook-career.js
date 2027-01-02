import readXlsxFile from 'read-excel-file/node';
import { prepareArchive } from './league-archive.js';

const DAY = 86400000;
const key = value => String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
const clean = value => typeof value === 'string' ? value.trim() : '';
function serialDate(value) {
  if (value instanceof Date && Number.isFinite(value.valueOf())) return Math.floor(value.valueOf()/DAY);
  if (Number.isFinite(value) && value>0) return Math.floor(value)-25569;
  if (typeof value!=='string') return null;
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value.trim());
  const standardized = us ? us[3]+'-'+us[1].padStart(2,'0')+'-'+us[2].padStart(2,'0') : value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(standardized)) return null;
  const date = Date.parse(standardized);
  return Number.isFinite(date) && new Date(date).toISOString().slice(0,10)===standardized ? date/DAY : null;
}
const iso = day => new Date(day * DAY).toISOString().slice(0,10);
const signature = row => JSON.stringify([row.date,row.kind,key(row.name),key(row.winner)]);
const eventKey = row => JSON.stringify([row.date,key(row.name)]);
function fail(message) { throw new Error(message); }

function rowsAfter(rows, marker) {
  const header = rows.findIndex(row => row.includes(marker));
  if (header === -1) fail('The workbook has an unexpected format.');
  return rows.slice(header + 1);
}

export async function readCareerWorkbook(buffer) {
  const [record, roster, power] = await Promise.all(
    ['Career Record','Current Loser','Power Ranking'].map(sheet => readXlsxFile(buffer,{sheet})));
  const results = rowsAfter(record,'Tournament Value').filter(row => row.some(value => value != null));
  const header = roster.findIndex(row => row.includes('Last Tourney Win'));
  const hall = roster.findIndex(row => row.includes('Tourneys') && row.includes('Loser'));
  if (header<0 || hall<=header) fail('The workbook is missing Current Loser or Hall of Fame headings.');
  const managers = roster.slice(header+1,hall).filter(row => ['y','n'].includes(key(row[10])));
  const startColumn = roster[hall].findIndex(value=>/^(first loss|start(?: date)?|from)$/.test(key(value)));
  const endColumn = roster[hall].findIndex(value=>/^(last loss|end(?: date)?|through|to)$/.test(key(value)));
  const hallDates = roster.slice(hall+1,hall+11).flatMap(row=>{
    const [,manager,status,tournaments] = row;
    const first = serialDate(row[startColumn<0?4:startColumn]);
    const last = serialDate(row[endColumn<0?5:endColumn]);
    if (!clean(manager) || !Number.isSafeInteger(tournaments) || first==null ||
        (last!=null && last<first)) return [];
    return [{manager:clean(manager),status:key(status),tournaments,startedOn:iso(first),...(last==null?{}:{endedOn:iso(last)})}];
  });
  const settings = power.slice(1,6).map(row => row[1]);
  if (!results.length || !managers.length || settings.length !== 5 ||
      settings.some(value => !Number.isFinite(value))) fail('The workbook is missing career rows or ranking settings.');
  return {results, managers, settings, hallDates};
}

function subtractMonths(day,months) {
  const date = new Date(day * DAY);
  const dayOfMonth = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() - months);
  const last = new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,0)).getUTCDate();
  date.setUTCDate(Math.min(dayOfMonth,last));
  return Math.floor(date.valueOf() / DAY);
}

export function deriveCareerArchive(workbook, previous, members, snapshotDate) {
  if (!previous?.results?.length) fail('Import the league archive before connecting the workbook.');
  const oldResults = new Map(previous.results.map(row => [signature(row),row]));
  const inputs = workbook.results.map(([season,start,name,segment,payout,winner,tournament,segmentWin,major]) => {
    const day = serialDate(start);
    const kind = tournament > 0 || major > 0 ? 'event' : segmentWin > 0 ? 'segment' : 'award';
    if (day == null || !clean(name) || !clean(winner) || !Number.isInteger(season) ||
        !Number.isFinite(payout) || payout < 0 || ![tournament,segmentWin,major].every(v=>Number.isFinite(v)&&v>=0))
      fail('Career Record contains an incomplete or invalid result.');
    const row = {date:iso(day),kind,name:clean(name),winner:clean(winner),season,payoutCents:Math.round(payout*100),
      segment:kind === 'award' ? null : key(segment)==='covid' ? 'Covid' : Number(segment),major:major>0};
    row.season = oldResults.get(signature(row))?.season ?? row.season;
    return {row,day,tournament,segmentWin,major};
  });
  const existingSignatures = new Set(inputs.map(({row}) => signature(row)));
  if (existingSignatures.size !== inputs.length || [...oldResults.keys()].some(id=>!existingSignatures.has(id)))
    fail('Career Record has duplicate rows or is missing archived results.');

  const tournaments = new Map();
  for (const {row,day,tournament} of inputs) {
    if (!tournament) continue;
    const id = eventKey(row);
    if (!tournaments.has(id)) tournaments.set(id,{row,day,credits:0,payout:0,winners:new Map()});
    const event = tournaments.get(id);
    event.credits += tournament;
    event.payout += row.payoutCents;
    event.winners.set(key(row.winner),tournament);
  }
  const events = [...tournaments.values()].sort((a,b)=>a.day-b.day || a.row.name.localeCompare(b.row.name));
  if (!events.length || events.some(event=>event.credits!==1)) fail('Every finalized tournament needs one total win credit.');
  for (const entry of inputs) if (entry.tournament && tournaments.get(eventKey(entry.row)).winners.size > 1)
    entry.row.shared = true;

  const last = events.at(-1).day;
  const [lookbackMonths,halfLifeMonths,payoutInfluence,payoutBenchmark,stabilizer] = workbook.settings;
  const powerRanking = {asOf:iso(last),lookbackMonths,halfLifeMonths,payoutInfluence,
    payoutBenchmarkCents:Math.round(payoutBenchmark*100),stabilizer};
  if (!Number.isInteger(lookbackMonths) || lookbackMonths<1 || lookbackMonths>120 ||
      !Number.isInteger(halfLifeMonths) || halfLifeMonths<0 || payoutInfluence<0 || payoutInfluence>1 ||
      payoutBenchmark<=0 || stabilizer<0) fail('Check the Power Ranking settings in Excel.');
  const window = subtractMonths(last,lookbackMonths);
  const activeManagers = workbook.managers.filter(row=>key(row[10])==='y').length;
  const oldTeams = new Map(previous.teams.map(row=>[key(row.manager),row]));
  const rosterKeys = new Set(workbook.managers.map(row=>key(row[1])));
  if (!activeManagers || rosterKeys.size !== workbook.managers.length ||
      [...oldTeams.keys()].some(manager=>!rosterKeys.has(manager))) fail('Current Loser is missing a league manager.');

  const prior = previous.salmonBaseline ?? {
    through:previous.results.filter(row=>row.kind==='event').map(row=>row.date).sort().at(-1),
    rows:previous.salmonHallOfFame.filter(row=>row.status!=='ACTIVE')
  };
  const streaks = prior.rows.map(row=>{
    const dated = workbook.hallDates?.find(entry=>key(entry.manager)===key(row.manager) &&
      entry.tournaments===row.tournaments && entry.status!=='active');
    return dated ? {...row,startedOn:dated.startedOn,...(dated.endedOn?{endedOn:dated.endedOn}:{})} : row;
  });
  const baselineRows = [...streaks];
  const seasons = new Map();
  for (const event of events) {
    const {season,name} = event.row;
    if (!seasons.has(season)) seasons.set(season,{first:event.day,complete:false});
    if (/^Tour Champ/i.test(name)) seasons.get(season).complete = true;
  }

  const teams = workbook.managers.map(([start,manager,team,,,,,,,,status]) => {
    const id = key(manager);
    const old = oldTeams.get(id);
    const joined = serialDate(start);
    const active = key(status) === 'y';
    if (!id || !clean(team) || (active && joined == null)) fail('Current Loser requires a name and date for every active manager.');
    const owned = inputs.filter(entry=>key(entry.row.winner)===id);
    const total = field => owned.reduce((n,row)=>n+row[field],0);
    let drought = 0, droughtStart, droughtEnd, lastWin = null, winRun = 0, turkey = 0, weightedWins = 0, exposure = 0;
    const winSeasons = new Set();
    let played = 0;
    for (const event of events) {
      const won = event.winners.get(id) ?? 0;
      if (won) {
        winSeasons.add(event.row.season);
        if (++winRun === 3) { turkey++; winRun = 0; }
      } else winRun = 0;
      if (joined == null || event.day<joined) continue;
      played++;
      if (won) {
        lastWin = event.day;
        if (drought && event.row.date>prior.through)
          streaks.push({manager:clean(manager),status:'Complete',tournaments:drought,startedOn:iso(droughtStart),endedOn:iso(droughtEnd)});
        drought = 0;
      } else {
        if (!drought) droughtStart = event.day;
        droughtEnd = event.day;
        drought++;
      }
      if (event.day<window) continue;
      const adjustment = Math.max(.75,Math.min(2,Math.sqrt(event.payout/powerRanking.payoutBenchmarkCents)));
      const decay = halfLifeMonths ? .5**((last-event.day)/(halfLifeMonths*365.25/12)) : 1;
      const weight = (1+payoutInfluence*(adjustment-1))*decay;
      exposure += weight;
      weightedWins += won*weight;
    }
    if (active && drought) streaks.push({manager:clean(manager),status:'ACTIVE',tournaments:drought,startedOn:iso(droughtStart)});
    const tournamentWins = total('tournament');
    const tournamentsPlayed = active ? played : old?.tournaments ?? played;
    return {...old,manager:clean(manager),team:old?.team ?? clean(team),active,startDate:joined==null?null:iso(joined),
      tournaments:tournamentsPlayed,tournamentWins,winRate:tournamentsPlayed?tournamentWins/tournamentsPlayed:null,
      segmentWins:total('segmentWin'),majors:total('major'),turkey,
      lastTournamentWin:active ? lastWin==null ? null : events.filter(event=>event.day>lastWin).length : old?.lastTournamentWin ?? null,
      carp:active ? [...seasons].filter(([year,season])=>season.complete && joined<=season.first && !winSeasons.has(year)).length : old?.carp ?? null,
      powerRating:active && exposure ? 100*(weightedWins*activeManagers+stabilizer)/(exposure+stabilizer) : null};
  });
  streaks.sort((a,b)=>b.tournaments-a.tournaments || a.manager.localeCompare(b.manager));
  const salmonHallOfFame = streaks.slice(0,10).map(row=>({...row,
    status:row.status==='ACTIVE'?'ACTIVE':row.tournaments===streaks[0].tournaments?'Record':'Complete'}));
  const next = prepareArchive({...previous,snapshotDate,results:inputs.map(x=>x.row),teams,salmonHallOfFame,powerRanking},members);
  if (!next) fail('The workbook results did not pass league validation.');
  return {...next,salmonBaseline:{...prior,rows:baselineRows}};
}
