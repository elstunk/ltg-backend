const roundNumber = value => /^[1-4]$/.test(value) ? Number(value) : null;
const tournamentId = value => /^[1-9]\d{0,9}$/.test(value) && Number(value) <= 2147483647;

// Select two still-active golfers from the highest available tiers. The first
// posted tee in the round is the deadline, including golfers outside the pair.
const slate = `
  SELECT min(g.value::timestamptz) AS first_tee,
    (array_agg(g.key ORDER BY f.tiers->>g.key,g.value::timestamptz,g.key)
      FILTER (WHERE NOT g.key=ANY(f.withdrawn) AND NOT (f.cut_after_round ? g.key)))[1:2] AS pair
  FROM jsonb_each_text(f.tee_times) g`;

export function registerRoundCalls(app,membership) {
  const db = app.pg.pool;
  const path = '/leagues/:leagueId/tournaments/:eventId/rounds/:round/call';
  const missing = reply => reply.code(404).send({error:'League round unavailable'});
  const closed = reply => reply.code(409).send({error:'This call has closed or the pairing changed. Refresh before voting.'});

  app.get(path,async (req,reply) => {
    const league = await membership(req,reply);
    if (!league) return reply;
    const round = roundNumber(req.params.round);
    const event = req.params.eventId;
    if (!round || !tournamentId(event)) return missing(reply);
    reply.header('Cache-Control','private, no-store');
    const {rows:[row]} = await db.query(`SELECT s.season,f.round_no,t.status,
      coalesce(call.first_id,CASE WHEN f.round_no=$3 AND options.first_tee>clock_timestamp() AND t.status IN ('upcoming','live') THEN options.pair[1] END) AS first_id,
      coalesce(call.second_id,CASE WHEN f.round_no=$3 AND options.first_tee>clock_timestamp() AND t.status IN ('upcoming','live') THEN options.pair[2] END) AS second_id,
      CASE WHEN f.round_no=$3 THEN least(call.closes_at,options.first_tee) ELSE call.closes_at END AS "closesAt",
      coalesce(t.status IN ('upcoming','live') AND f.round_no=$3 AND options.first_tee IS NOT NULL AND
        least(call.closes_at,options.first_tee)>clock_timestamp(),false) AS open,
      coalesce(r.regulation->($3::int-1),'null'::jsonb) AS strokes
      FROM ltg_league_events e JOIN ltg_schedule s USING(tournament_id)
      JOIN tournaments t ON t.id=e.tournament_id
      JOIN ltg_fields f ON f.tournament_id=e.tournament_id
      CROSS JOIN LATERAL (${slate}) options
      LEFT JOIN ltg_round_calls call ON call.league_id=e.league_id AND call.tournament_id=e.tournament_id AND call.round_no=$3
      LEFT JOIN ltg_results r ON r.tournament_id=e.tournament_id
      WHERE e.league_id=$1 AND e.tournament_id=$2 AND e.enabled AND f.round_no>=$3`,[league.id,event,round]);
    if (!row) return missing(reply);
    const pair = [row.first_id,row.second_id];
    if (pair.some(id => !id)) return {call:null};

    const {rows:players} = await db.query('SELECT player_id AS id,name FROM players WHERE player_id=ANY($1::text[])',[pair]);
    const {rows:votes} = await db.query(`SELECT player_id,count(*)::int AS total,
      bool_or(member_id=$4) AS mine FROM ltg_round_call_votes
      WHERE league_id=$1 AND tournament_id=$2 AND round_no=$3 AND (NOT $5::boolean OR member_id=$4)
      GROUP BY player_id`,[league.id,event,round,league.team_id,row.open]);
    const {rows:tally} = await db.query(`WITH scored AS (
      SELECT vote.member_id,vote.player_id,call.first_id,call.second_id,
        (r.regulation->(call.round_no-1)->>call.first_id)::int AS first,
        (r.regulation->(call.round_no-1)->>call.second_id)::int AS second
      FROM ltg_round_call_votes vote JOIN ltg_round_calls call USING(league_id,tournament_id,round_no)
      JOIN ltg_schedule s USING(tournament_id) JOIN ltg_results r USING(tournament_id)
      JOIN ltg_league_events e USING(league_id,tournament_id)
      JOIN ltg_fields f USING(tournament_id) JOIN tournaments t ON t.id=call.tournament_id
      WHERE vote.league_id=$1 AND s.season=$2 AND e.enabled
        AND (call.closes_at<=clock_timestamp() OR f.round_no>call.round_no OR t.status='completed'
          OR (f.round_no=call.round_no AND EXISTS (SELECT 1 FROM jsonb_each_text(f.tee_times) g
            WHERE g.value::timestamptz<=clock_timestamp())))
    )
    SELECT m.id,m.team_name AS name,count(*)::int AS decided,
      count(*) FILTER (WHERE scored.player_id=CASE WHEN scored.first<scored.second
        THEN scored.first_id ELSE scored.second_id END)::int AS correct
    FROM scored JOIN ltg_league_members m ON m.id=scored.member_id
    WHERE first<>second GROUP BY m.id,m.team_name ORDER BY correct DESC,m.team_name,m.id`,[league.id,row.season]);
    const scored = !row.open && row.strokes && pair.every(id => Number.isInteger(row.strokes[id]));
    const winner = !scored || row.strokes[pair[0]]===row.strokes[pair[1]] ? null :
      pair[row.strokes[pair[0]] < row.strokes[pair[1]] ? 0 : 1];
    return {call:{round,open:row.open,closesAt:row.closesAt,
      pick:votes.find(vote => vote.mine)?.player_id ?? null,
      result:row.open || !row.strokes ? 'pending' : !scored ? 'void' : winner ? 'winner' : 'tie',winner,
      golfers:pair.map(id => ({...players.find(player => player.id===id),strokes:row.open ? null : row.strokes?.[id] ?? null,
        votes:row.open ? null : votes.find(vote => vote.player_id===id)?.total ?? 0})),tally}};
  });

  app.put(path,{bodyLimit:2048},async (req,reply) => {
    const league = await membership(req,reply);
    if (!league) return reply;
    const round = roundNumber(req.params.round);
    const event = req.params.eventId;
    if (!round || !tournamentId(event)) return missing(reply);
    const {player,pair} = req.body ?? {};
    if (!Array.isArray(pair) || pair.length !== 2 || pair.some(id => typeof id !== 'string' || !id) ||
      pair[0]===pair[1] || !pair.includes(player)) return reply.code(400).send({error:'Choose a golfer from the displayed pairing'});
    reply.header('Cache-Control','private, no-store');
    const {rowCount} = await db.query(`WITH frame AS MATERIALIZED (
      SELECT e.league_id,e.tournament_id,f.round_no,options.first_tee,options.pair,
        (options.pair=$5::text[]) AS matches
      FROM ltg_league_events e JOIN ltg_fields f USING(tournament_id)
      JOIN tournaments t ON t.id=e.tournament_id CROSS JOIN LATERAL (${slate}) options
      WHERE e.league_id=$1 AND e.tournament_id=$2 AND e.enabled AND f.round_no=$3
        AND t.status IN ('upcoming','live') AND options.first_tee>clock_timestamp()
      FOR SHARE OF f,e,t
    ), ballot AS (
      INSERT INTO ltg_round_calls(league_id,tournament_id,round_no,first_id,second_id,closes_at)
      SELECT frame.league_id,frame.tournament_id,frame.round_no,($5::text[])[1],($5::text[])[2],frame.first_tee FROM frame
      WHERE frame.matches OR EXISTS (SELECT FROM ltg_round_calls c
        WHERE c.league_id=$1 AND c.tournament_id=$2 AND c.round_no=$3 AND ARRAY[c.first_id,c.second_id]=$5::text[])
      ON CONFLICT (league_id,tournament_id,round_no) DO UPDATE
        SET closes_at=least(ltg_round_calls.closes_at,excluded.closes_at)
        WHERE ARRAY[ltg_round_calls.first_id,ltg_round_calls.second_id]=$5::text[]
        AND least(ltg_round_calls.closes_at,excluded.closes_at)>clock_timestamp()
      RETURNING league_id,tournament_id,round_no,closes_at
    )
    INSERT INTO ltg_round_call_votes(league_id,tournament_id,round_no,member_id,player_id)
    SELECT league_id,tournament_id,round_no,$4,$6 FROM ballot WHERE closes_at>clock_timestamp()
    ON CONFLICT (league_id,tournament_id,round_no,member_id) DO UPDATE SET player_id=excluded.player_id`,
    [league.id,event,round,league.team_id,pair,player]);
    return rowCount ? {ok:true} : closed(reply);
  });
}
