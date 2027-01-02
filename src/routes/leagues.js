import { leagueTeamHistory } from '../lib/league-stats.js';
import { standings } from '../lib/season.js';

const id = value => /^[1-9]\d{0,9}$/.test(value) && Number(value) <= 2147483647;
const clean = value => typeof value === 'string' ? value.trim() : '';
const canName = (value, max) => value.length > 0 && value.length <= max;
const emailPattern = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
const unavailable = reply => reply.code(404).send({error:'League or team unavailable'});
const bad = (reply, error) => reply.code(400).send({error});
const teamConflict = reply => reply.code(409).send({error:'Choose a different team name'});

export function registerLeagues(app, account) {
  const db = app.pg.pool;
  async function userFor(req, reply) {
    const user = await account(req);
    if (!user) reply.code(401).send({error:'Sign in required'});
    return user;
  }

  async function membership(req, reply) {
    const user = await userFor(req, reply);
    if (!user) return;
    if (!id(req.params.leagueId)) return void unavailable(reply);
    const {rows:[league]} = await db.query(`SELECT l.id,l.name,l.announcement,l.invitations_open,
        l.commissioner_id=$2 AS commissioner,m.id AS team_id,m.user_id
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

  app.get('/leagues', async (req, reply) => {
    const user = await userFor(req, reply);
    if (!user) return reply;
    const {rows:leagues} = await db.query(`SELECT l.id,l.name,m.id AS team_id,m.team_name,
        l.commissioner_id=$1 AS commissioner
      FROM ltg_league_members m JOIN ltg_leagues l ON l.id=m.league_id
      WHERE m.user_id=$1 ORDER BY l.name,l.id`, [user.id]);
    const {rows:invitations} = await db.query(`SELECT l.id,l.name
      FROM ltg_league_invites i JOIN ltg_leagues l ON l.id=i.league_id
      WHERE i.email=$1 AND i.revoked_at IS NULL AND l.invitations_open
        AND NOT EXISTS (SELECT 1 FROM ltg_league_members m WHERE m.league_id=l.id AND m.user_id=$2)
      ORDER BY l.name,l.id`, [user.email,user.id]);
    return {leagues,invitations};
  });

  app.post('/leagues', async (req, reply) => {
    const user = await userFor(req, reply);
    if (!user) return reply;
    const name = clean(req.body?.name);
    const teamName = clean(req.body?.teamName);
    if (!canName(name,60) || !canName(teamName,50)) return bad(reply,'Enter a league name and team name');
    const {rows:[league]} = await db.query(`WITH created AS (
        INSERT INTO ltg_leagues(commissioner_id,name) VALUES($1,$2) RETURNING id
      ) INSERT INTO ltg_league_members(league_id,user_id,team_name)
      SELECT id,$1,$3 FROM created RETURNING league_id AS id`, [user.id,name,teamName]);
    return reply.code(201).send(league);
  });

  app.post('/leagues/:leagueId/join', async (req, reply) => {
    const user = await userFor(req, reply);
    if (!user) return reply;
    if (!id(req.params.leagueId)) return unavailable(reply);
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
    const {rows:teams} = await db.query(`SELECT m.id,m.team_name,l.commissioner_id=m.user_id AS commissioner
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
    const {user_id,...summary} = league;
    return {...summary,teams,seasons,season,events,boards:standings(rows)};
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
    return {name:league.name, announcement:league.announcement, invitations_open:league.invitations_open, invitations, events};
  });

  app.patch('/leagues/:leagueId/settings', async (req, reply) => {
    const league = await commissionerFor(req, reply);
    if (!league) return reply;
    const name = clean(req.body?.name);
    const announcement = clean(req.body?.announcement);
    const open = req.body?.invitations_open;
    if (!canName(name,60) || announcement.length > 500 || typeof open !== 'boolean')
      return bad(reply,'Check the league name, announcement and invitations setting');
    await db.query('UPDATE ltg_leagues SET name=$1,announcement=$2,invitations_open=$3 WHERE id=$4',
      [name,announcement,open,league.id]);
    return {ok:true};
  });

  app.patch('/leagues/:leagueId/tournaments/:eventId', async (req, reply) => {
    const league = await commissionerFor(req, reply);
    if (!league) return reply;
    const enabled = req.body?.enabled;
    if (!id(req.params.eventId) || typeof enabled !== 'boolean') return bad(reply,'Choose a tournament');
    const {rowCount} = await db.query(`INSERT INTO ltg_league_events(league_id,tournament_id,enabled)
      SELECT $1,t.id,$3 FROM tournaments t JOIN ltg_schedule s ON s.tournament_id=t.id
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
    const {rows:[team]} = await db.query(`SELECT id,team_name,user_id,joined_at FROM ltg_league_members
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
    return {id:team.id,name:team.team_name,leagueName:league.name,own,entries:leagueTeamHistory(rows)};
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
}
