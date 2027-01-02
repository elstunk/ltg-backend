// Only completed regulation rounds enter the baseline. Inputs are full-field
// stroke maps in round order, followed by official final places if available.
export function roundPoints(strokes, low) {
  return Math.max(0, 20 - 2 * (strokes - low));
}

function completedRounds(regulation) {
  return regulation.map(scores => {
    const values = Object.values(scores);
    if (!values.length || values.some(v => !Number.isInteger(v) || v <= 0))
      throw new Error('Invalid completed regulation scores');
    return { scores, low: Math.min(...values) };
  });
}

function scoreLineup(team, rounds, finishes, includeDaily = false, pointsForRound = roundPoints) {
  if (!team.roster.includes(team.captain)) throw new Error('Captain required');
  let captainQuarters = 0;
  const golfers = new Map(team.roster.map(id => [id, {
    id, started:false, captain:id === team.captain, points:0, roundPoints:0, finishBonus:0, captainExtra:0,
    ...(includeDaily ? {daily:Array(rounds.length).fill(0),rounds:[]} : {})
  }]));
  function award(id, points, component) {
    const golfer = golfers.get(id);
    const quarters = points * (golfer.captain ? 5 : 4);
    golfer.points += quarters / 4;
    golfer[component] += quarters / 4;
    if (golfer.captain) {
      captainQuarters += quarters;
      golfer.captainExtra += points / 4;
    }
    return quarters;
  }
  const started = new Set();
  let lineup;
  const daily = rounds.map(({ scores, low }, index) => {
    lineup = team.starters[index + 1] ?? lineup;
    if (!Array.isArray(lineup) || new Set(lineup).size !== 4 || lineup.length !== 4 ||
        lineup.some(id => !team.roster.includes(id))) throw new Error('Invalid starting lineup');
    if (includeDaily) {
      for (const golfer of golfers.values()) {
        golfer.rounds.push({
          strokes:Object.hasOwn(scores, golfer.id) ? scores[golfer.id] : null,
          started:lineup.includes(golfer.id)
        });
      }
    }
    let quarters = 0;
    for (const id of lineup) {
      started.add(id);
      golfers.get(id).started = true;
      if (Object.hasOwn(scores, id)) {
        const earned = award(id, pointsForRound(scores[id], low, id, index), 'roundPoints');
        quarters += earned;
        if (includeDaily) golfers.get(id).daily[index] = earned / 4;
      }
    }
    return quarters / 4;
  });
  let bonus = 0;
  for (const id of started) {
    const place = finishes?.[id];
    const points = place === 1 ? 20 : place === 2 ? 10 : place === 3 ? 5 : 0;
    bonus += award(id, points, 'finishBonus') / 4;
  }
  return { golfers:[...golfers.values()], result:{ entry_id: team.id, user: { name: 'Team ' + team.id }, daily, bonus,
    captain_points: captainQuarters / 4,
    total: daily.reduce((sum, value) => sum + value, bonus) } };
}

export function scoreTeamGolfers(team, regulation, finishes = null, {includeDaily = false} = {}) {
  return scoreLineup(team, completedRounds(regulation), finishes, includeDaily);
}

export function scoreTeams(teams, regulation, finishes = null) {
  const rounds = completedRounds(regulation);
  return rankTournamentResults(teams.map(team => scoreLineup(team, rounds, finishes).result));
}

export function scoringTrials(teams, regulation, finishes, eagles) {
  const rounds = completedRounds(regulation);
  const score = points => rankTournamentResults(teams.map(team =>
    scoreLineup(team, rounds, finishes, false, points).result));
  return {
    taper:score((strokes, low) => {
      const back = strokes - low;
      return Math.max(0, 20 - 2 * Math.min(8, back) - Math.max(0, back - 8));
    }),
    eagle:hasEagleCounts(regulation, eagles) ? score((strokes, low, id, index) =>
      roundPoints(strokes, low) + 2 * eagles[index][id]) : null
  };
}

function hasEagleCounts(regulation, eagles) {
  return Array.isArray(eagles) && eagles.length === regulation.length && regulation.every((scores,index) => {
    const counts = eagles[index];
    return counts && typeof counts === 'object' && !Array.isArray(counts) &&
      Object.keys(counts).length === Object.keys(scores).length && Object.keys(scores).every(id =>
        Object.hasOwn(counts,id) && Number.isInteger(counts[id]) && counts[id] >= 0 && counts[id] <= 18);
  });
}

export function rankTournamentResults(results) {
  const compare = (a,b) => b.total - a.total || b.captain_points - a.captain_points;
  results.sort(compare);
  for (const [i, row] of results.entries()) {
    row.rank = i > 0 && compare(results[i-1], row) === 0 ? results[i-1].rank : i + 1;
  }
  return results;
}

// Private, trusted import only. Never use row ordering as an official finish.
export async function publishResults(db, tournament, regulation, finishes = null, { eagles = null } = {}) {
  if (!Array.isArray(regulation) || !regulation.length ||
      regulation.some(r => !r || typeof r !== 'object' || Array.isArray(r)))
    throw new Error('Expected one stroke map per completed round');
  scoreTeams([], regulation);
  if (eagles !== null && !hasEagleCounts(regulation, eagles))
    throw new Error('Expected eagle counts for every completed round');
  if (finishes !== null) {
    const ranks = Object.values(finishes);
    if (Array.isArray(finishes) || typeof finishes !== 'object' ||
        ranks.some(n => !Number.isInteger(n) || n < 1) || ranks.filter(n => n === 1).length !== 1 ||
        ranks.some(n => n <= 3 && ranks.filter(other => other < n).length !== n-1))
      throw new Error('Expected official post-playoff places including ties');
  }
  const result = await db.query(`WITH budgets AS (
      SELECT coalesce(jsonb_object_agg(team.id::text,coalesce(uses.counts,'{}'::jsonb)),'{}'::jsonb) AS snapshot
      FROM ltg_teams team LEFT JOIN LATERAL (
        SELECT jsonb_object_agg(player_id,used) AS counts FROM (
          SELECT u.player_id,count(*)::int AS used
          FROM ltg_schedule s JOIN ltg_starts u USING(season,segment)
          WHERE s.tournament_id=$1 AND u.tournament_id<>$1 AND u.user_id=team.user_id
            AND u.player_id=ANY(team.roster) GROUP BY u.player_id
        ) usage
      ) uses ON true WHERE team.tournament_id=$1 AND team.version>0
    ), by_round AS (
      SELECT coalesce(jsonb_object_agg(n::text,budgets.snapshot),'{}'::jsonb) AS value
      FROM budgets CROSS JOIN generate_series(
        coalesce((SELECT jsonb_array_length(regulation) FROM ltg_results WHERE tournament_id=$1),0)+1,
        jsonb_array_length($2::jsonb)) n
    )
    INSERT INTO ltg_results(tournament_id,regulation,finishes,eagles,round_budgets)
    SELECT f.tournament_id,$2::jsonb,$3::jsonb,$4::jsonb,by_round.value FROM ltg_fields f JOIN tournaments t ON t.id=f.tournament_id CROSS JOIN by_round
    WHERE f.tournament_id=$1 AND f.starts_at<=clock_timestamp()
      AND jsonb_array_length($2::jsonb)<=f.round_no
      AND ($3::jsonb IS NULL OR t.status='completed')
    ON CONFLICT(tournament_id) DO UPDATE SET regulation=excluded.regulation,
      finishes=excluded.finishes,eagles=CASE
        WHEN excluded.eagles IS NULL AND excluded.regulation=ltg_results.regulation THEN ltg_results.eagles
        ELSE excluded.eagles END,round_budgets=excluded.round_budgets || ltg_results.round_budgets,
      updated_at=now()
    WHERE jsonb_array_length(excluded.regulation)>=jsonb_array_length(ltg_results.regulation)
      AND (ltg_results.finishes IS NULL OR excluded.finishes IS NOT NULL)
    RETURNING tournament_id`, [tournament,JSON.stringify(regulation),finishes && JSON.stringify(finishes),eagles && JSON.stringify(eagles)]);
  if (!result.rows.length) throw new Error('Result publication rejected');
}
