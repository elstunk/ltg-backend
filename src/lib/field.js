import { rankField } from './rosters.js';

// Private ingestion helpers. Never infer withdrawals from a missing feed row.
export async function publish(db, tournament, odds, teeTimes) {
  const tiers = rankField(odds);
  const times = Object.keys(tiers).map(id => teeTimes[id]);
  if (times.some(t => typeof t !== 'string' || !/(Z|[+-]\d\d:\d\d)$/.test(t) || !Number.isFinite(Date.parse(t))))
    throw new Error('Missing zoned first-round tee time');
  const start = new Date(Math.min(...times.map(Date.parse))).toISOString();
  const result = await db.query(`INSERT INTO ltg_fields(tournament_id,starts_at,tiers,tee_times,round_sheets)
    SELECT $1,$2,$3,$4,jsonb_build_object('1',jsonb_build_object(
      'openedAt',clock_timestamp(),'teeTimes',$4::jsonb)) WHERE $2::timestamptz>clock_timestamp()
    AND (SELECT array_agg(player_id ORDER BY player_id) FROM tournament_players
      WHERE tournament_id=$1 AND listed)=(SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys($3::jsonb) AS key)
    ON CONFLICT DO NOTHING RETURNING tournament_id`, [tournament,start,JSON.stringify(tiers),JSON.stringify(teeTimes)]);
  if (!result.rows.length) throw new Error('Field already frozen, incomplete or started');
}

export async function withdrawal(db, tournament, player, send = sendAlert) {
  await db.query(`WITH affected AS (
    UPDATE ltg_fields f SET withdrawn=array_append(withdrawn,$2),
      withdrawn_in_round=withdrawn_in_round || jsonb_build_object($2::text,f.round_no),
      revision=revision+1
    FROM tournaments t WHERE f.tournament_id=$1 AND t.id=$1 AND f.tiers ? $2
      AND NOT ($2=ANY(withdrawn))
    RETURNING f.tournament_id,f.round_no,
      (f.round_no=1 AND f.starts_at>clock_timestamp() AND t.status='upcoming') AS before_start
  ), recorded AS (
    INSERT INTO ltg_withdrawal_starts(team_id,player_id)
    SELECT m.id,$2 FROM ltg_teams m JOIN affected a USING(tournament_id)
    WHERE (SELECT value FROM jsonb_each(m.starters)
      WHERE key::int<=a.round_no ORDER BY key::int DESC LIMIT 1) ? $2
    ON CONFLICT DO NOTHING
  ) INSERT INTO ltg_withdrawal_alerts(team_id,player_id)
    SELECT m.id,$2 FROM ltg_teams m JOIN affected USING(tournament_id)
    WHERE before_start AND $2=ANY(m.roster) ON CONFLICT DO NOTHING`, [tournament,player]);
  return dispatch(db, send);
}

// Record an official cut during the completed round, before advancing the field.
export async function confirmCut(db, tournament, players, afterRound) {
  if (!Number.isInteger(afterRound) || afterRound < 1 ||
      !Array.isArray(players) || !players.length ||
      players.some(id => typeof id !== 'string' || !id) ||
      new Set(players).size !== players.length)
    throw new Error('Expected confirmed cut golfers and the completed round');
  const { rows } = await db.query(`UPDATE ltg_fields f SET cut_after_round=cut_after_round ||
      (SELECT jsonb_object_agg(id,f.round_no) FROM unnest($2::text[]) id
       WHERE NOT f.cut_after_round ? id), revision=revision+1
    FROM tournaments t WHERE f.tournament_id=$1 AND t.id=f.tournament_id
      AND t.status<>'completed' AND f.starts_at<=clock_timestamp() AND f.round_no=$3
      AND f.tiers ?& $2 AND NOT (f.withdrawn && $2)
      AND EXISTS (SELECT FROM unnest($2::text[]) id WHERE NOT f.cut_after_round ? id)
    RETURNING f.tournament_id`, [tournament, players, afterRound]);
  return Boolean(rows.length);
}

export async function dispatch(db, send = sendAlert) {
  const { rows } = await db.query(`SELECT a.team_id,a.player_id,u.email,p.name,t.name AS event
    FROM ltg_withdrawal_alerts a JOIN ltg_teams m ON m.id=a.team_id
    JOIN users u ON u.id=m.user_id JOIN players p ON p.player_id=a.player_id
    JOIN ltg_fields f ON f.tournament_id=m.tournament_id JOIN tournaments t ON t.id=f.tournament_id
    WHERE a.sent_at IS NULL AND f.starts_at>clock_timestamp() AND f.round_no=1
      AND t.status='upcoming' AND a.player_id=ANY(m.roster)`);
  for (const row of rows) {
    const key = 'withdrawal-' + row.team_id + '-' + row.player_id;
    await send({ to: row.email, subject: 'LumberTier Golf withdrawal alert',
      text: row.name + ' withdrew from ' + row.event + '. Replace this golfer with another in the same tier before the tournament starts.' }, key);
    await db.query('UPDATE ltg_withdrawal_alerts SET sent_at=now() WHERE team_id=$1 AND player_id=$2', [row.team_id,row.player_id]);
  }
}

// Only advance from a trusted schedule. A missing tee time cannot unlock a golfer.
export async function nextRound(db, tournament, round, times) {
  if (!Number.isInteger(round) || round < 2 || !times || !Object.keys(times).length ||
    Object.values(times).some(t => typeof t !== 'string' || !/(Z|[+-]\d\d:\d\d)$/.test(t) ||
      !Number.isFinite(Date.parse(t)))) throw new Error('Invalid round schedule');
  const result = await db.query(`UPDATE ltg_fields SET round_no=$2,tee_times=$3,revision=revision+1,
      round_sheets=round_sheets || jsonb_build_object($2::int::text,jsonb_build_object(
        'openedAt',clock_timestamp(),'teeTimes',$3::jsonb))
    WHERE tournament_id=$1 AND round_no=$2-1 AND starts_at<=clock_timestamp()
    AND EXISTS (SELECT FROM tournaments WHERE id=$1 AND status<>'completed')
    AND NOT EXISTS (SELECT FROM jsonb_object_keys($3::jsonb) AS key WHERE NOT tiers ? key)
    RETURNING round_no`, [tournament,round,JSON.stringify(times)]);
  if (!result.rows.length) throw new Error('Round advance rejected');
}

export async function sendAlert(message, key) {
  const { LTG_WITHDRAWAL_MAIL, RESEND_API_KEY, RESEND_FROM } = process.env;
  if (LTG_WITHDRAWAL_MAIL !== '1' || !RESEND_API_KEY || !RESEND_FROM)
    throw new Error('Withdrawal delivery disabled');
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST', signal: AbortSignal.timeout(10000),
    headers: { Authorization: 'Bearer ' + RESEND_API_KEY, 'Content-Type': 'application/json',
      'Idempotency-Key': key },
    body: JSON.stringify({ ...message, from: RESEND_FROM })
  });
  if (!response.ok) throw new Error('Withdrawal delivery failed');
}
