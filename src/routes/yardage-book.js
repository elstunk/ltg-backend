const validRound = value => /^[1-4]$/.test(value);
const validEvent = value => /^[1-9]\d{0,9}$/.test(value) && Number(value)<=2147483647;

const frame = `
  SELECT f.round_no,t.status, r.regulation,
    CASE WHEN f.round_no=1 THEN least(f.starts_at,tee.first_tee) ELSE tee.first_tee END AS first_tee
  FROM ltg_league_events e JOIN ltg_fields f USING(tournament_id)
  JOIN tournaments t ON t.id=e.tournament_id
  CROSS JOIN LATERAL (SELECT min(value::timestamptz) AS first_tee FROM jsonb_each_text(f.tee_times)) tee
  LEFT JOIN ltg_results r ON r.tournament_id=t.id
  WHERE e.league_id=$1 AND e.tournament_id=$2 AND e.enabled AND f.round_no>=$3`;

const ownEntry = `EXISTS (SELECT FROM ltg_teams m JOIN ltg_league_members lm
  ON lm.user_id=m.user_id WHERE m.tournament_id=$2 AND lm.id=$4 AND m.version>0)`;

export function registerYardageBook(app,membership) {
  const db = app.pg.pool;
  const path = '/leagues/:leagueId/tournaments/:eventId/rounds/:round/yardage';
  const missing = reply => reply.code(404).send({error:'League round unavailable'});
  async function scope(req,reply) {
    const league = await membership(req,reply);
    if (!league) return null;
    if (!validRound(req.params.round) || !validEvent(req.params.eventId)) {
      missing(reply);
      return null;
    }
    reply.header('Cache-Control','private, no-store');
    return [league.id,req.params.eventId,Number(req.params.round),league.team_id];
  }
  app.get(path,async (req,reply) => {
    const args = await scope(req,reply);
    if (!args) return reply;
    // Authorization and reveal checks use the same database snapshot as the notes.
    const {rows:[data]} = await db.query(`WITH frame AS (${frame}), state AS (
      SELECT frame.round_no,
        coalesce(jsonb_array_length(regulation)>=$3,false) AS scored,
        least(first_tee, mine.closes_at) AS "closesAt",
        coalesce(frame.round_no=$3 AND status IN ('live','upcoming')
          AND coalesce(jsonb_array_length(regulation),0)<$3 AND first_tee IS NOT NULL
          AND least(first_tee,mine.closes_at)>clock_timestamp() AND ${ownEntry},false) AS editable,
        jsonb_build_object('body',coalesce(mine.body,''),'share',coalesce(mine.share,false),
          'version',coalesce(mine.version,0)) AS mine
      FROM frame LEFT JOIN ltg_yardage_notes mine ON mine.league_id=$1 AND mine.tournament_id=$2
        AND mine.round_no=$3 AND mine.member_id=$4
    )
    SELECT editable,scored,"closesAt",mine,
      CASE WHEN scored THEN (SELECT coalesce(jsonb_agg(jsonb_build_object(
        'teamId',m.id,'name',m.team_name,'body',n.body) ORDER BY m.team_name,m.id),'[]'::jsonb)
        FROM ltg_yardage_notes n JOIN ltg_league_members m ON m.id=n.member_id AND m.league_id=n.league_id
        WHERE n.league_id=$1 AND n.tournament_id=$2 AND n.round_no=$3 AND n.share AND n.body<>'')
      ELSE '[]'::jsonb END AS shared FROM state`,args);
    return data ?? missing(reply);
  });

  app.put(path,{bodyLimit:4096},async (req,reply) => {
    const args = await scope(req,reply);
    if (!args) return reply;
    const {body,share,version} = req.body ?? {};
    if (typeof body!=='string' || [...body].length>500 || body.includes('\0') ||
        typeof share!=='boolean' || !Number.isSafeInteger(version) || version<0 || version>=2147483647)
      return reply.code(400).send({error:'Enter up to 500 characters for your note.'});
    const content=body.trim();
    const {rows:[note]} = await db.query(`WITH frame AS MATERIALIZED (
      ${frame} FOR SHARE OF f,e,t
    ), writable AS (
      SELECT first_tee FROM frame
      WHERE round_no=$3 AND status IN ('live','upcoming') AND coalesce(jsonb_array_length(regulation),0)<$3
        AND first_tee>clock_timestamp() AND ${ownEntry}
    )
    INSERT INTO ltg_yardage_notes(league_id,tournament_id,round_no,member_id,body,share,closes_at)
    SELECT $1,$2,$3,$4,$5,$6,w.first_tee FROM writable w WHERE w.first_tee>clock_timestamp() AND
      ($7=0 OR EXISTS (SELECT FROM ltg_yardage_notes n WHERE n.league_id=$1 AND n.tournament_id=$2
         AND n.round_no=$3 AND n.member_id=$4))
    ON CONFLICT(league_id,tournament_id,round_no,member_id) DO UPDATE SET
      body=excluded.body,share=excluded.share,version=ltg_yardage_notes.version+1,
      closes_at=least(ltg_yardage_notes.closes_at,excluded.closes_at)
    WHERE ltg_yardage_notes.version=$7
      AND least(ltg_yardage_notes.closes_at,excluded.closes_at)>clock_timestamp()
    RETURNING body,share,version`,[...args,content,Boolean(content&&share),version]);
    return note ? {mine:note} : reply.code(409).send({error:'The note changed or first tee has passed. Reload before saving.'});
  });
}
