import { leagueTeamHistory, benchReceipts, chalkBenchmark } from '../lib/league-stats.js';
import { standings } from '../lib/season.js';
import { cents, linkArchiveTeams, prepareArchive } from '../lib/league-archive.js';
import { registerPractice } from './practice.js';
import { registerCup } from './league-cup.js';
import { registerRoundCalls } from './round-calls.js';
import { registerYardageBook } from './yardage-book.js';
import { rankTournamentResults, scoreTeamGolfers, scoringTrials } from '../lib/scoring.js';

const messageKey = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;
const pngHeader = Buffer.from('89504e470d0a1a0a0000000d49484452','hex');
const pngEnd = Buffer.from('0000000049454e44ae426082','hex');
function validTeamLogo(value) {
  if (typeof value !== 'string' || value.length > 53336 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return false;
  const png = Buffer.from(value,'base64');
  return png.toString('base64') === value && png.length >= 45 && png.length <= 40000 &&
    png.subarray(0,16).equals(pngHeader) && png.readUInt32BE(16) === 96 && png.readUInt32BE(20) === 96 &&
    png.subarray(-12).equals(pngEnd);
}

const id = value => /^[1-9]\d{0,9}$/.test(value) && Number(value) <= 2147483647;
const clean = value => typeof value === 'string' ? value.trim() : '';
const canName = (value, max) => value.length > 0 && value.length <= max;
const emailPattern = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
const unavailable = reply => reply.code(404).send({error:'League or team unavailable'});
const bad = (reply, error) => reply.code(400).send({error});
const teamConflict = reply => reply.code(409).send({error:'Choose a different team name'});

export function registerLeagues(app, account, oneDrive = null) {
  const db = app.pg.pool;
  async function userFor(req, reply) {
    const user = await account(req);
    if (!user) reply.code(401).send({error:'Sign in required'});
    return user;
  }

  async function canonicalLeague() {
    const configured = process.env.LTG_LEAGUE_ID?.trim();
    if (configured && !id(configured)) throw new Error('Invalid LTG_LEAGUE_ID');
    const {rows} = await db.query(`SELECT id FROM ltg_leagues
      WHERE CASE WHEN $1::integer IS NOT NULL THEN id=$1
        ELSE lower(btrim(name)) IN ('the lumber yard','lumber yard') OR
          (SELECT count(*) FROM ltg_leagues)=1 END
      ORDER BY id LIMIT 2`,[configured || null]);
    return rows.length === 1 ? rows[0].id : null;
  }

  async function membership(req, reply) {
    const user = await userFor(req, reply);
    if (!user) return;
    if (!id(req.params.leagueId) || Number(req.params.leagueId) !== await canonicalLeague())
      return void unavailable(reply);
    const {rows:[league]} = await db.query(`SELECT l.id,l.name,l.announcement,l.invitations_open,l.buy_in_cents,
        EXISTS (SELECT 1 FROM ltg_league_archives a WHERE a.league_id=l.id) AS has_history,
        l.commissioner_id=$2 AS commissioner,m.id AS team_id,m.team_name,m.user_id
      FROM ltg_leagues l JOIN ltg_league_members m ON m.league_id=l.id
      WHERE l.id=$1 AND m.user_id=$2`, [req.params.leagueId,user.id]);
    if (!league) unavailable(reply);
    return league;
  }

  async function commissionerFor(req, reply) {
    const league = await membership(req, reply);
    if (!league) return;
    if (!league.commissioner) return void reply.code(403).send({error:'Commissioner access required'});
    return league;
  }

  async function memberTeams(leagueId) {
    const {rows} = await db.query(`SELECT id,team_name FROM ltg_league_members
      WHERE league_id=$1 ORDER BY team_name,id`, [leagueId]);
    return rows;
  }

  async function archiveFor(leagueId) {
    const {rows:[row]} = await db.query('SELECT snapshot FROM ltg_league_archives WHERE league_id=$1', [leagueId]);
    return row?.snapshot;
  }

  registerPractice(app,membership);
  registerCup(app,membership,commissionerFor);
  registerRoundCalls(app,membership);
  registerYardageBook(app,membership);

  if (oneDrive) {
    const path = '/leagues/:leagueId/onedrive';
    app.post(path+'/connect', async (req,reply) => {
      const league = await commissionerFor(req,reply);
      if (!league) return reply;
      if (!oneDrive.applies(league.id) || !league.has_history) return unavailable(reply);
      return {url:await oneDrive.begin(league.user_id)};
    });
    app.get(path+'/callback', async (req,reply) => {
      const league = await commissionerFor(req,reply);
      if (!league) return reply;
      if (!oneDrive.applies(league.id)) return unavailable(reply);
      const settings = '/leagues/'+league.id+'/settings';
      try {
        if (!await oneDrive.complete(league.user_id,req.query.state,req.query.code))
          return reply.redirect(settings+'?onedrive=failed');
        await oneDrive.refresh(league.id);
        return reply.redirect(settings+'?onedrive=connected');
      } catch {
        return reply.redirect(settings+'?onedrive=failed');
      }
    });
    app.post(path+'/refresh', async (req,reply) => {
      const league = await commissionerFor(req,reply);
      if (!league) return reply;
      if (!oneDrive.applies(league.id)) return unavailable(reply);
      await oneDrive.refresh(league.id,{force:true});
      return oneDrive.status();
    });
  }

  app.get('/leagues/:leagueId/team-logos', async (req,reply) => {
    const league = await membership(req,reply);
    if (!league) return reply;
    reply.header('Cache-Control','private, no-store');
    const {rows} = await db.query(`SELECT id,replace(encode(logo_png,'base64'),chr(10),'') AS logo
      FROM ltg_league_members WHERE league_id=$1 AND logo_png IS NOT NULL`, [league.id]);
    return {ownTeamId:league.team_id, logos:Object.fromEntries(rows.map(row => [row.id,row.logo]))};
  });

  const messagesPath = '/leagues/:leagueId/messages';
  async function messageScope(req,reply,league) {
    const {event,round} = req.query;
    if (event === undefined && round === undefined) return {event:null,round:null};
    if (!id(event) || !/^[1-4]$/.test(round)) return void bad(reply,'Choose a tournament round');
    const {rowCount} = await db.query(`SELECT 1 FROM ltg_league_events e JOIN ltg_fields f USING(tournament_id)
      WHERE e.league_id=$1 AND e.tournament_id=$2 AND e.enabled AND f.round_no>=$3
        AND f.starts_at<=clock_timestamp()`,[league.id,event,round]);
    if (!rowCount) return void unavailable(reply);
    return {event,round};
  }

  app.get(messagesPath, async (req,reply) => {
    const league = await membership(req,reply);
    if (!league) return reply;
    const before = req.query?.before;
    if (before !== undefined && !id(before)) return bad(reply,'Invalid page cursor');
    const scope = await messageScope(req,reply,league);
    if (!scope) return reply;
    reply.header('Cache-Control','private, no-store');
    const {rows} = await db.query(`SELECT p.id,p.body,p.created_at AS "createdAt",
        m.id AS "teamId",m.team_name AS "teamName"
      FROM ltg_league_messages p JOIN ltg_league_members m ON m.id=p.member_id
      WHERE m.league_id=$1 AND ($2::integer IS NULL OR p.id<$2)
        AND p.tournament_id IS NOT DISTINCT FROM $3::integer AND p.round_no IS NOT DISTINCT FROM $4::integer
      ORDER BY p.id DESC LIMIT 21`, [league.id,before ?? null,scope.event,scope.round]);
    return {posts:rows.slice(0,20),before:rows.length > 20 ? rows[19].id : null};
  });

  app.post(messagesPath, {bodyLimit:8192}, async (req,reply) => {
    const league = await membership(req,reply);
    if (!league) return reply;
    const body = clean(req.body?.body);
    const key = req.body?.key;
    if (!canName(body,1000) || body.includes('\0')) return bad(reply,'Enter a message up to 1,000 characters');
    if (typeof key !== 'string' || !messageKey.test(key)) return bad(reply,'Invalid message key');
    const scope = await messageScope(req,reply,league);
    if (!scope) return reply;
    reply.header('Cache-Control','private, no-store');
    const {rows:[post]} = await db.query(`INSERT INTO ltg_league_messages(member_id,request_id,body,tournament_id,round_no)
      VALUES ($1,$2,$3,$4,$5) ON CONFLICT (member_id,request_id) DO UPDATE SET request_id=excluded.request_id
      WHERE ltg_league_messages.tournament_id IS NOT DISTINCT FROM excluded.tournament_id
        AND ltg_league_messages.round_no IS NOT DISTINCT FROM excluded.round_no
      RETURNING id,body,created_at AS "createdAt"`, [league.team_id,key,body,scope.event,scope.round]);
    if (!post) return reply.code(409).send({error:'Message belongs to a different thread'});
    return reply.code(201).send({...post,teamId:league.team_id,teamName:league.team_name});
  });

  app.get('/leagues/:leagueId/tournaments/:eventId/rosters', async (req, reply) => {
    const league = await membership(req,reply);
    if (!league) return reply;
    if (!id(req.params.eventId)) return unavailable(reply);
    reply.header('Cache-Control','private, no-store');
    const {rows:[event]} = await db.query(`SELECT t.id,t.name,f.round_no,f.round_sheets,f.cut_after_round,f.withdrawn_in_round,
        r.regulation,r.finishes,r.eagles,r.updated_at,
        (SELECT jsonb_object_agg(round.key, round.value->(m.id::text)) FROM jsonb_each(r.round_budgets) round
          JOIN ltg_teams m ON m.tournament_id=t.id AND m.user_id=$3
          WHERE round.value ? m.id::text) AS bench_budgets,
        COALESCE(f.starts_at<=clock_timestamp(),false) AS revealed
      FROM ltg_league_events e JOIN tournaments t ON t.id=e.tournament_id
      LEFT JOIN ltg_fields f ON f.tournament_id=t.id LEFT JOIN ltg_results r ON r.tournament_id=t.id
      WHERE e.league_id=$1 AND e.tournament_id=$2 AND e.enabled`, [league.id,req.params.eventId,league.user_id]);
    if (!event) return unavailable(reply);
    const summary = {name:event.name, revealed:event.revealed, round:event.round_no,
      scoredRounds:event.regulation?.length ?? 0, final:Boolean(event.finishes), ownTeamId:league.team_id};
    if (!event.revealed) return {...summary,teams:[]};
    const {rows} = await db.query(`SELECT lm.id,lm.team_name,m.roster AS ids,m.starters,m.captain,
        (SELECT jsonb_agg(jsonb_build_object('id',p.player_id,'name',p.name,'tier',f.tiers->>p.player_id)
          ORDER BY p.name) FROM players p WHERE p.player_id=ANY(m.roster)) AS roster
      FROM ltg_league_events e JOIN ltg_fields f ON f.tournament_id=e.tournament_id
      JOIN ltg_teams m ON m.tournament_id=e.tournament_id AND m.version>0
      JOIN ltg_league_members lm ON lm.league_id=e.league_id AND lm.user_id=m.user_id
        AND lm.joined_at<=f.starts_at
      WHERE e.league_id=$1 AND e.tournament_id=$2 AND e.enabled AND f.starts_at<=clock_timestamp()
      ORDER BY lm.team_name,lm.id`, [league.id,event.id]);
    const scored = rows.map(row => ({row, score:summary.scoredRounds ? scoreTeamGolfers({
      id:row.id, roster:row.ids, captain:row.captain, starters:row.starters
    }, event.regulation, event.finishes, {includeDaily:true}) : null}));
    const ranks = new Map(rankTournamentResults(scored.flatMap(({score}) => score ? [score.result] : []))
      .map(result => [result.entry_id,result.rank]));
    const teams = scored.map(({row,score}) => {
      const round = event.finishes ? summary.scoredRounds : event.round_no;
      const latest = Math.max(0,...Object.keys(row.starters).map(Number).filter(n => n<=round));
      const starters = row.starters[latest] ?? [];
      const byGolfer = new Map(score?.golfers.map(golfer => [golfer.id,golfer]));
      return {id:row.id,name:row.team_name,total:score?.result.total ?? null,
        captainPoints:score?.result.captain_points ?? null,
        rank:ranks.get(row.id) ?? null,daily:score?.result.daily ?? [],bonus:event.finishes ? score?.result.bonus ?? null : null,
        roster:(row.roster ?? []).map(golfer => {
          const earned = byGolfer.get(golfer.id);
          return {...golfer,captain:golfer.id===row.captain,starter:starters.includes(golfer.id),
            points:earned?.points ?? null,daily:earned?.daily ?? [],rounds:earned?.rounds ?? [],
            bonus:event.finishes ? earned?.finishBonus ?? null : null};
        })};
    });
    const trials = summary.scoredRounds ? scoringTrials(rows.map(row => ({
      id:row.id, roster:row.ids, captain:row.captain, starters:row.starters
    })),event.regulation,event.finishes,event.eagles) : null;
    const own = rows.find(row => row.id === league.team_id);
    return {...summary,teams,trials,scoresUpdatedAt:event.updated_at,
      chalk:chalkBenchmark(rows,event.regulation,event.finishes),
      bench:own && summary.scoredRounds ? benchReceipts(own,event.regulation,event.round_sheets,
        event.bench_budgets,event.cut_after_round,event.withdrawn_in_round) : []};
  });

  app.get('/leagues/:leagueId/history', async (req, reply) => {
    const league = await membership(req, reply);
    if (!league) return reply;
    reply.header('Cache-Control', 'private, no-store');
    await oneDrive?.refresh(league.id).catch(()=>{});
    const archive = await archiveFor(league.id);
    if (!archive) return { archive:null };
    const teams = linkArchiveTeams(archive.teams, await memberTeams(league.id));
    return { archive:{ snapshotDate:archive.snapshotDate, teams,
      salmonHallOfFame:archive.salmonHallOfFame, results:archive.results ?? [],
      ...(archive.powerRanking ? {powerRanking:archive.powerRanking} : {}) } };
  });

  app.put('/leagues/:leagueId/history', {bodyLimit:128 * 1024}, async (req, reply) => {
    const league = await commissionerFor(req, reply);
    if (!league) return reply;
    const archive = prepareArchive(req.body, await memberTeams(league.id));
    if (!archive) return bad(reply, 'Check the archive file, dates, amounts and team links');
    await db.query(`INSERT INTO ltg_league_archives(league_id,snapshot) VALUES ($1,$2)
      ON CONFLICT (league_id) DO UPDATE SET snapshot=excluded.snapshot`, [league.id,archive]);
    return {ok:true};
  });

  app.get('/leagues/:leagueId/finance', async (req, reply) => {
    const league = await membership(req, reply);
    if (!league) return reply;
    reply.header('Cache-Control', 'private, no-store');
    const archive = await archiveFor(league.id);
    const {rows:events} = await db.query(`SELECT t.id,t.name,s.season,s.segment,e.value_cents AS "valueCents",
        t.status='upcoming' AND COALESCE(f.starts_at,t.start_date::timestamptz)>clock_timestamp() AS editable
      FROM ltg_league_events e JOIN ltg_schedule s USING(tournament_id)
      JOIN tournaments t ON t.id=e.tournament_id LEFT JOIN ltg_fields f ON f.tournament_id=t.id
      WHERE e.league_id=$1 AND e.enabled ORDER BY s.season DESC,s.segment,s.slot`,[league.id]);
    return { buyInCents:league.buy_in_cents, draftValues:archive?.draftValues ?? [],
      awards:archive?.awards ?? [], events };
  });

  app.patch('/leagues/:leagueId/finance', async (req, reply) => {
    const league = await commissionerFor(req, reply);
    if (!league) return reply;
    const value = req.body?.buyInCents;
    if (value !== null && !cents(value)) return bad(reply,'Enter a valid buy-in');
    await db.query('UPDATE ltg_leagues SET buy_in_cents=$1 WHERE id=$2',[value,league.id]);
    return {ok:true};
  });

  app.patch('/leagues/:leagueId/finance/draft/:espnId', async (req, reply) => {
    const league = await commissionerFor(req, reply);
    if (!league) return reply;
    const { espnId } = req.params;
    const value = req.body?.valueCents;
    if (!/^\d{1,16}$/.test(espnId) || (value !== null && !cents(value)))
      return bad(reply,'Enter a valid tournament value');
    const {rowCount} = await db.query(`UPDATE ltg_league_archives a SET snapshot=jsonb_set(snapshot,ARRAY[
        'draftValues', (SELECT (ordinality-1)::text
          FROM jsonb_array_elements(snapshot->'draftValues') WITH ORDINALITY AS rows(item,ordinality)
          WHERE item->>'espnId'=$2), 'valueCents'], $3::jsonb)
      WHERE league_id=$1 AND EXISTS (
        SELECT FROM jsonb_array_elements(snapshot->'draftValues') item WHERE item->>'espnId'=$2
      )`,[league.id,espnId,JSON.stringify(value)]);
    return rowCount ? {ok:true} : unavailable(reply);
  });

  app.patch('/leagues/:leagueId/finance/events/:eventId', async (req, reply) => {
    const league = await commissionerFor(req, reply);
    if (!league) return reply;
    const value = req.body?.valueCents;
    if (!id(req.params.eventId) || (value !== null && !cents(value))) return bad(reply,'Enter a valid tournament value');
    const {rowCount} = await db.query(`UPDATE ltg_league_events e SET value_cents=$3 FROM tournaments t
      LEFT JOIN ltg_fields f ON f.tournament_id=t.id
      WHERE e.league_id=$1 AND e.tournament_id=$2 AND t.id=e.tournament_id AND e.enabled
        AND t.status='upcoming' AND COALESCE(f.starts_at,t.start_date::timestamptz)>clock_timestamp()`,
    [league.id,req.params.eventId,value]);
    return rowCount ? {ok:true} : reply.code(409).send({error:'This tournament has started or is unavailable'});
  });

  app.get('/leagues', async (req, reply) => {
    const user = await userFor(req, reply);
    if (!user) return reply;
    reply.header('Cache-Control','private, no-store');
    const leagueId = await canonicalLeague();
    if (leagueId === null) return {leagues:[],invitations:[]};
    const {rows:leagues} = await db.query(`SELECT l.id,l.name,m.id AS team_id,m.team_name,
        l.commissioner_id=$1 AS commissioner
      FROM ltg_league_members m JOIN ltg_leagues l ON l.id=m.league_id
      WHERE m.user_id=$1 AND l.id=$2`, [user.id,leagueId]);
    const {rows:invitations} = await db.query(`SELECT l.id,l.name
      FROM ltg_league_invites i JOIN ltg_leagues l ON l.id=i.league_id
      WHERE i.email=$1 AND i.revoked_at IS NULL AND l.invitations_open
        AND NOT EXISTS (SELECT 1 FROM ltg_league_members m WHERE m.league_id=l.id AND m.user_id=$2)
      AND l.id=$3`, [user.email,user.id,leagueId]);
    return {leagues,invitations};
  });

  app.post('/leagues/:leagueId/join', async (req, reply) => {
    const user = await userFor(req, reply);
    if (!user) return reply;
    if (!id(req.params.leagueId) || Number(req.params.leagueId) !== await canonicalLeague())
      return unavailable(reply);
    const teamName = clean(req.body?.teamName);
    if (!canName(teamName,50)) return bad(reply,'Enter a team name');
    try {
      const {rows:[member]} = await db.query(`INSERT INTO ltg_league_members(league_id,user_id,team_name)
        SELECT i.league_id,$2,$4 FROM ltg_league_invites i JOIN ltg_leagues l ON l.id=i.league_id
        WHERE i.league_id=$1 AND i.email=$3 AND i.revoked_at IS NULL AND l.invitations_open
        ON CONFLICT (league_id,user_id) DO NOTHING RETURNING id`, [req.params.leagueId,user.id,user.email,teamName]);
      if (member) return reply.code(201).send(member);
      const {rows:[existing]} = await db.query('SELECT id FROM ltg_league_members WHERE league_id=$1 AND user_id=$2',
        [req.params.leagueId,user.id]);
      return existing ?? unavailable(reply);
    } catch (error) {
      if (error.constraint === 'ltg_league_team_names') return teamConflict(reply);
      throw error;
    }
  });

  app.get('/leagues/:leagueId', async (req, reply) => {
    const league = await membership(req, reply);
    if (!league) return reply;
    const {rows:teams} = await db.query(`SELECT m.id,m.team_name,m.logo_png IS NOT NULL AS has_logo,l.commissioner_id=m.user_id AS commissioner
      FROM ltg_league_members m JOIN ltg_leagues l ON l.id=m.league_id
      WHERE m.league_id=$1 ORDER BY m.team_name,m.id`, [league.id]);
    const {rows:years} = await db.query(`SELECT DISTINCT s.season FROM ltg_schedule s
      JOIN ltg_league_events e USING(tournament_id) WHERE e.league_id=$1 AND e.enabled ORDER BY s.season DESC`, [league.id]);
    const seasons = years.map(row => row.season);
    const season = Number(req.query?.season ?? seasons[0]) || null;
    if (req.query?.season !== undefined && !seasons.includes(season))
      return bad(reply,'Choose an available season');
    const {rows} = await db.query(`SELECT s.tournament_id,s.segment,t.name,t.status,f.starts_at,r.regulation,r.finishes,
        COALESCE(jsonb_agg(jsonb_build_object('id',m.id,'manager',lm.id,'roster',m.roster,
          'captain',m.captain,'starters',m.starters)) FILTER(WHERE lm.id IS NOT NULL),'[]') AS teams
      FROM ltg_schedule s JOIN tournaments t ON t.id=s.tournament_id
      JOIN ltg_league_events e ON e.tournament_id=s.tournament_id AND e.league_id=$1 AND e.enabled
      LEFT JOIN ltg_fields f ON f.tournament_id=t.id
      LEFT JOIN ltg_results r ON r.tournament_id=t.id
      LEFT JOIN ltg_teams m ON m.tournament_id=t.id AND m.version>0
      LEFT JOIN ltg_league_members lm ON lm.league_id=$1 AND lm.user_id=m.user_id AND lm.joined_at<=f.starts_at
      WHERE s.season=$2 GROUP BY s.tournament_id,t.id,f.tournament_id,r.tournament_id ORDER BY s.segment,s.slot`,
    [league.id,season]);
    const events = rows.map(({tournament_id,segment,name,status,starts_at,finishes}) =>
      ({id:tournament_id,segment,name,status,startsAt:starts_at,final:Boolean(finishes)}));
    const archive = league.has_history ? await archiveFor(league.id) : null;
    const archiveTeams = archive ? linkArchiveTeams(archive.teams,teams)
      .map(({team, manager, active, memberId}, index) => ({team, manager, active, memberId, record:index+1}))
      .filter(row => row.active && row.memberId === null) : [];
    const {rows:[{has_practice}]} = await db.query(
      'SELECT EXISTS(SELECT 1 FROM ltg_practice_events WHERE league_id=$1) AS has_practice',[league.id]);
    const {user_id,...summary} = league;
    let winRuns = new Map();
    const segmentScores = new Map();
    const boards = standings(rows, (event, results, entries) => {
      if (Date.parse(event.starts_at) > Date.now()) return;
      const advancing = new Map();
      for (const result of results) {
        if (result.rank !== 1) break;
        const manager = entries.get(result.entry_id).manager;
        advancing.set(manager, ((winRuns.get(manager) ?? 0) + 1) % 3);
      }
      if (advancing.size) winRuns = advancing;
      for (const result of results) {
        const manager = entries.get(result.entry_id).manager;
        const key = event.segment + ':' + manager;
        const scores = segmentScores.get(key) ?? [];
        scores.push({id:event.tournament_id, name:event.name, points:result.total});
        segmentScores.set(key,scores);
      }
    });
    boards.slice(1).forEach((board,index) => {
      for (const row of board) {
        const events = segmentScores.get((index+1) + ':' + row.manager) ?? [];
        const firstLow = events.findIndex(event => event.points === row.dropped);
        row.events = events.map((event,eventIndex) => ({...event,dropped:eventIndex === firstLow}));
      }
    });
    const turkeyWatch = teams.filter(team => winRuns.get(team.id) === 2).map(team => team.team_name);
    if (archive) reply.header('Cache-Control', 'private, no-store');
    return {...summary,has_practice,teams,archiveTeams,seasons,season,events,boards,turkeyWatch};
  });

  app.get('/leagues/:leagueId/start-budget', async (req, reply) => {
    const league = await membership(req,reply);
    if (!league) return reply;
    const year = Number(req.query.season);
    const segment = Number(req.query.segment);
    if (!Number.isSafeInteger(year) || year < 2000 || year > 2200 || ![1,2,3].includes(segment))
      return bad(reply,'Choose a season and segment');
    reply.header('Cache-Control','private, no-store');
    const {rows:[budget]} = await db.query(`WITH events AS (
      SELECT s.tournament_id,t.name,t.status,r.finishes,f.tiers
      FROM ltg_league_events e JOIN ltg_schedule s USING(tournament_id)
      JOIN tournaments t ON t.id=s.tournament_id
      LEFT JOIN ltg_fields f ON f.tournament_id=s.tournament_id
      LEFT JOIN ltg_results r ON r.tournament_id=s.tournament_id
      WHERE e.league_id=$1 AND e.enabled AND s.season=$2 AND s.segment=$3
    ), used AS (
      SELECT u.player_id,t.name,u.tournament_id,
        NOT (coalesce(t.status='completed',false) OR w.player_id IS NOT NULL OR
          EXISTS (SELECT 1 FROM jsonb_each(m.starters) a
            WHERE a.value ? u.player_id AND (a.key::int < f.round_no OR
              (a.key::int = f.round_no AND coalesce((f.tee_times->>u.player_id)::timestamptz<=clock_timestamp(),false))))) AS reserved
      FROM ltg_starts u JOIN tournaments t ON t.id=u.tournament_id
      JOIN ltg_fields f ON f.tournament_id=u.tournament_id
      JOIN ltg_teams m ON m.tournament_id=u.tournament_id AND m.user_id=u.user_id
      LEFT JOIN ltg_withdrawal_starts w ON w.team_id=m.id AND w.player_id=u.player_id
      WHERE u.user_id=$4 AND u.season=$2 AND u.segment=$3
    ), golfers AS (
      SELECT player_id FROM used
      UNION
      SELECT jsonb_object_keys(tiers) FROM events WHERE finishes IS NULL AND status IS DISTINCT FROM 'completed'
    ), totals AS (
      SELECT p.player_id,p.name,count(u.tournament_id) FILTER(WHERE NOT u.reserved) AS used,
        count(u.tournament_id) FILTER(WHERE u.reserved) AS reserved
      FROM golfers g JOIN players p ON p.player_id=g.player_id
      LEFT JOIN used u ON u.player_id=g.player_id GROUP BY p.player_id,p.name
    )
    SELECT (SELECT count(*)::int FROM events WHERE finishes IS NULL AND status IS DISTINCT FROM 'completed') AS remaining,
      coalesce((SELECT jsonb_agg(jsonb_build_object('id',player_id,'name',name,'used',used,'reserved',reserved)
        ORDER BY used+reserved DESC,name,player_id) FROM totals),'[]') AS golfers`, [league.id,year,segment,league.user_id]);
    return budget;
  });

  app.get('/leagues/:leagueId/settings', async (req, reply) => {
    const league = await commissionerFor(req, reply);
    if (!league) return reply;
    const {rows:invitations} = await db.query(`SELECT i.id,i.email FROM ltg_league_invites i
      WHERE i.league_id=$1 AND i.revoked_at IS NULL AND NOT EXISTS (
        SELECT 1 FROM ltg_league_members m JOIN users u ON u.id=m.user_id
        WHERE m.league_id=i.league_id AND u.email=i.email)
      ORDER BY i.id`, [league.id]);
    const {rows:events} = await db.query(`SELECT t.id,t.name,s.season,s.segment,
        COALESCE(e.enabled,false) AS selected,
        t.status='upcoming' AND COALESCE(f.starts_at,t.start_date::timestamptz)>clock_timestamp() AS editable
      FROM ltg_schedule s JOIN tournaments t ON t.id=s.tournament_id
      LEFT JOIN ltg_fields f ON f.tournament_id=t.id
      LEFT JOIN ltg_league_events e ON e.tournament_id=t.id AND e.league_id=$1
      WHERE (t.status='upcoming' AND COALESCE(f.starts_at,t.start_date::timestamptz)>clock_timestamp()) OR e.enabled
      ORDER BY s.season DESC,s.segment,s.slot`, [league.id]);
    return {name:league.name, announcement:league.announcement, invitations_open:league.invitations_open, invitations, events,
      teams:await memberTeams(league.id),
      ...(oneDrive?.applies(league.id) && league.has_history ? {oneDrive:await oneDrive.status()} : {})};
  });

  app.patch('/leagues/:leagueId/settings', async (req, reply) => {
    const league = await commissionerFor(req, reply);
    if (!league) return reply;
    const announcement = clean(req.body?.announcement);
    const open = req.body?.invitations_open;
    if (announcement.length > 500 || typeof open !== 'boolean')
      return bad(reply,'Check the announcement and invitations setting');
    await db.query('UPDATE ltg_leagues SET announcement=$1,invitations_open=$2 WHERE id=$3',
      [announcement,open,league.id]);
    return {ok:true};
  });

  app.patch('/leagues/:leagueId/tournaments/:eventId', async (req, reply) => {
    const league = await commissionerFor(req, reply);
    if (!league) return reply;
    const enabled = req.body?.enabled;
    if (!id(req.params.eventId) || typeof enabled !== 'boolean') return bad(reply,'Choose a tournament');
    const {rowCount} = await db.query(`INSERT INTO ltg_league_events(league_id,tournament_id,enabled,value_cents)
      SELECT $1,t.id,$3,(SELECT (item->>'valueCents')::integer
        FROM ltg_league_archives a CROSS JOIN LATERAL jsonb_array_elements(a.snapshot->'draftValues') item
        WHERE a.league_id=$1 AND s.season=2027 AND item->>'espnId'=t.espn_id)
      FROM tournaments t JOIN ltg_schedule s ON s.tournament_id=t.id
      LEFT JOIN ltg_fields f ON f.tournament_id=t.id
      WHERE t.id=$2 AND t.status='upcoming' AND COALESCE(f.starts_at,t.start_date::timestamptz)>clock_timestamp()
      ON CONFLICT(league_id,tournament_id) DO UPDATE SET enabled=excluded.enabled`,
    [league.id,req.params.eventId,enabled]);
    return rowCount ? {ok:true} : reply.code(409).send({error:'This tournament has started or is unavailable'});
  });

  app.post('/leagues/:leagueId/invitations', async (req, reply) => {
    const league = await commissionerFor(req, reply);
    if (!league) return reply;
    const email = clean(req.body?.email).toLowerCase();
    if (email.length > 254 || !emailPattern.test(email)) return bad(reply,'Enter a valid email address');
    const {rows} = await db.query(`INSERT INTO ltg_league_invites(league_id,email)
      SELECT l.id,$1 FROM ltg_leagues l WHERE l.id=$2 AND l.invitations_open
        AND NOT EXISTS (SELECT 1 FROM ltg_league_members m JOIN users u ON u.id=m.user_id
          WHERE m.league_id=l.id AND u.email=$1)
      ON CONFLICT(league_id,email) DO UPDATE SET revoked_at=NULL RETURNING id`, [email,league.id]);
    if (!rows.length) return reply.code(409).send({error:'Invitations are closed or this manager has already joined'});
    return {ok:true};
  });

  app.delete('/leagues/:leagueId/invitations/:inviteId', async (req, reply) => {
    const league = await commissionerFor(req, reply);
    if (!league) return reply;
    if (!id(req.params.inviteId)) return unavailable(reply);
    const result = await db.query(`UPDATE ltg_league_invites SET revoked_at=clock_timestamp()
      WHERE league_id=$1 AND id=$2 AND revoked_at IS NULL`, [league.id,req.params.inviteId]);
    return result.rowCount ? {ok:true} : unavailable(reply);
  });

  app.get('/leagues/:leagueId/teams/:teamId', async (req, reply) => {
    const league = await membership(req, reply);
    if (!league) return reply;
    if (!id(req.params.teamId)) return unavailable(reply);
    const {rows:[team]} = await db.query(`SELECT id,team_name,user_id,joined_at,replace(encode(logo_png,'base64'),chr(10),'') AS logo
      FROM ltg_league_members
      WHERE league_id=$1 AND id=$2`, [league.id,req.params.teamId]);
    if (!team) return unavailable(reply);
    const own = team.user_id === league.user_id;
    const {rows} = await db.query(`SELECT t.id,t.name,s.season,s.segment,(r.finishes IS NOT NULL) AS final,
        captain.name AS captain,m.captain AS captain_id,m.id AS entry_id,r.regulation,r.finishes,
        CASE WHEN r.finishes IS NOT NULL THEN m.starters END AS starters,
        COALESCE((SELECT array_agg(w.player_id) FROM ltg_withdrawal_starts w WHERE w.team_id=m.id),'{}') AS withdrawals,
        COALESCE((SELECT jsonb_agg(jsonb_build_object('id',p.player_id,'name',p.name,'tier',f.tiers->>p.player_id)
          ORDER BY f.tiers->>p.player_id,p.name) FROM players p WHERE p.player_id=ANY(m.roster)),'[]') AS roster
      FROM ltg_teams m JOIN tournaments t ON t.id=m.tournament_id JOIN ltg_schedule s ON s.tournament_id=t.id
      JOIN ltg_league_events e ON e.tournament_id=t.id AND e.league_id=$4 AND e.enabled
      JOIN ltg_fields f ON f.tournament_id=t.id LEFT JOIN ltg_results r ON r.tournament_id=t.id
      LEFT JOIN players captain ON captain.player_id=m.captain
      WHERE m.user_id=$1 AND m.version>0 AND f.starts_at >= $2 AND ($3::boolean OR f.starts_at<=clock_timestamp())
      ORDER BY s.season DESC,s.segment DESC,s.slot DESC`, [team.user_id,team.joined_at,own,league.id]);
    await oneDrive?.refresh(league.id).catch(()=>{});
    const archive = league.has_history ? await archiveFor(league.id) : null;
    const archiveTeams = archive ? linkArchiveTeams(archive.teams, await memberTeams(league.id)) : [];
    const career = archiveTeams.find(row => row.memberId === team.id);
    const longestActiveDrought = archiveTeams.filter(row => row.active && Number.isFinite(row.lastTournamentWin))
      .sort((a,b) => b.lastTournamentWin-a.lastTournamentWin || a.team.localeCompare(b.team))[0];
    reply.header('Cache-Control', 'private, no-store');
    const historicalResults = career ? (archive.results ?? []).filter(result => result.winner === career.manager) : [];
    return {id:team.id,name:team.team_name,logo:team.logo,leagueName:league.name,own,entries:leagueTeamHistory(rows),
      career:career ? {...career,snapshotDate:archive.snapshotDate} : null, historicalResults, hasHistory:league.has_history,
      longestActiveDrought:longestActiveDrought ? {team:longestActiveDrought.team,
        lastTournamentWin:longestActiveDrought.lastTournamentWin} : null};
  });

  app.patch('/leagues/:leagueId/teams/:teamId', async (req, reply) => {
    const league = await membership(req, reply);
    if (!league) return reply;
    if (String(league.team_id) !== req.params.teamId) return unavailable(reply);
    const name = clean(req.body?.name);
    if (!canName(name,50)) return bad(reply,'Enter a team name up to 50 characters');
    try {
      await db.query('UPDATE ltg_league_members SET team_name=$1 WHERE id=$2', [name,league.team_id]);
      return {ok:true};
    } catch (error) {
      if (error.constraint === 'ltg_league_team_names') return teamConflict(reply);
      throw error;
    }
  });

  app.put('/leagues/:leagueId/teams/:teamId/logo', {bodyLimit:60000}, async (req,reply) => {
    const league = await membership(req,reply);
    if (!league) return reply;
    if (String(league.team_id) !== req.params.teamId) return unavailable(reply);
    const logo = req.body?.logo;
    if (!validTeamLogo(logo)) return bad(reply,'Choose a valid team logo');
    await db.query(`UPDATE ltg_league_members SET logo_png=decode($1,'base64')
      WHERE id=$2 AND league_id=$3`, [logo,league.team_id,league.id]);
    return reply.header('Cache-Control','private, no-store').send({ok:true});
  });
}
