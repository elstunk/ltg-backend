// Only completed regulation rounds enter the baseline. Inputs are full-field
// stroke maps in round order, followed by official final places if available.
export function roundPoints(strokes, low) {
  return Math.max(0, 20 - 2 * (strokes - low));
}

export function scoreTeams(teams, regulation, finishes = null) {
  const rounds = regulation.map(scores => {
    const values = Object.values(scores);
    if (!values.length || values.some(v => !Number.isInteger(v) || v <= 0))
      throw new Error('Invalid completed regulation scores');
    return { scores, low: Math.min(...values) };
  });
  const results = teams.map(team => {
    if (!team.roster.includes(team.captain)) throw new Error('Captain required');
    const multiplier = id => id === team.captain ? 5 : 4;
    const started = new Set();
    let lineup;
    const daily = rounds.map(({ scores, low }, index) => {
      lineup = team.starters[index + 1] ?? lineup;
      if (!Array.isArray(lineup) || new Set(lineup).size !== 4 || lineup.length !== 4 ||
          lineup.some(id => !team.roster.includes(id))) throw new Error('Invalid starting lineup');
      let quarters = 0;
      for (const id of lineup) {
        started.add(id);
        if (Object.hasOwn(scores, id)) quarters += multiplier(id) * roundPoints(scores[id], low);
      }
      return quarters / 4;
    });
    let bonus = 0;
    for (const id of started) {
      const place = finishes?.[id];
      const points = place === 1 ? 20 : place === 2 ? 10 : place === 3 ? 5 : 0;
      bonus += multiplier(id) * points / 4;
    }
    return { entry_id: team.id, user: { name: 'Team ' + team.id }, daily, bonus,
      total: daily.reduce((sum, value) => sum + value, bonus) };
  });
  results.sort((a,b) => b.total - a.total);
  // Display equal totals together without deciding a fantasy tiebreak.
  for (const [i, row] of results.entries()) {
    row.rank = results[i-1]?.total === row.total ? results[i-1].rank : i + 1;
  }
  return results;
}

// Private, trusted import only. Never use row ordering as an official finish.
export async function publishResults(db, tournament, regulation, finishes = null) {
  if (!Array.isArray(regulation) || !regulation.length ||
      regulation.some(r => !r || typeof r !== 'object' || Array.isArray(r)))
    throw new Error('Expected one stroke map per completed round');
  scoreTeams([], regulation);
  if (finishes !== null) {
    const ranks = Object.values(finishes);
    if (Array.isArray(finishes) || typeof finishes !== 'object' ||
        ranks.some(n => !Number.isInteger(n) || n < 1) || ranks.filter(n => n === 1).length !== 1 ||
        ranks.some(n => n <= 3 && ranks.filter(other => other < n).length !== n-1))
      throw new Error('Expected official post-playoff places including ties');
  }
  const result = await db.query(`INSERT INTO ltg_results(tournament_id,regulation,finishes)
    SELECT f.tournament_id,$2::jsonb,$3::jsonb FROM ltg_fields f JOIN tournaments t ON t.id=f.tournament_id
    WHERE f.tournament_id=$1 AND f.starts_at<=clock_timestamp()
      AND jsonb_array_length($2::jsonb)<=f.round_no
      AND ($3::jsonb IS NULL OR t.status='completed')
    ON CONFLICT(tournament_id) DO UPDATE SET regulation=excluded.regulation,
      finishes=excluded.finishes,updated_at=now()
    WHERE jsonb_array_length(excluded.regulation)>=jsonb_array_length(ltg_results.regulation)
      AND (ltg_results.finishes IS NULL OR excluded.finishes IS NOT NULL)
    RETURNING tournament_id`, [tournament,JSON.stringify(regulation),finishes && JSON.stringify(finishes)]);
  if (!result.rows.length) throw new Error('Result publication rejected');
}
