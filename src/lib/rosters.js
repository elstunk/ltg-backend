export function rankField(odds) {
  if (!Array.isArray(odds) || odds.length < 8 ||
    odds.some(p => typeof p?.player_id !== 'string' || !p.player_id.trim() ||
      !Number.isFinite(p.decimal) || p.decimal <= 1) ||
    new Set(odds.map(p => p.player_id)).size !== odds.length)
    throw new Error('A complete, unique decimal outright market is required');
  const quarter = Math.round(odds.length / 4);
  return Object.fromEntries([...odds].sort((a,b) => a.decimal - b.decimal ||
    (a.player_id < b.player_id ? -1 : 1)).map(({ player_id }, i) =>
    [player_id, i < quarter ? 'A' : i >= odds.length - quarter ? 'C' : 'B']));
}

export function current(team, now) {
  const round = team.round_no;
  const previous = Math.max(0, ...Object.keys(team.starters).map(Number).filter(n => n <= round));
  const rosterLocked = now >= Date.parse(team.starts_at) || round > 1 || team.status === 'live';
  const cut = Object.keys(team.cut_after_round ?? {});
  const noTeeBench = Object.keys(team.tiers).filter(id => !Number.isFinite(Date.parse(team.tee_times[id])) &&
    (team.cut_after_round?.[id] < round || (team.withdrawn_in_round?.[id] < round && team.withdrawn.includes(id))));
  const locked = Object.keys(team.tiers).filter(id => {
    const time = Date.parse(team.tee_times[id]);
    return (!Number.isFinite(time) && rosterLocked && !noTeeBench.includes(id)) || time <= now;
  });
  return { captain: team.captain, teamId: team.id, startsAt: team.starts_at, roster: team.roster, starters: team.starters[previous] || [], round,
    rosterLocked, locked, cut, noTeeBench, withdrawn: team.withdrawn, version: team.version, revision: team.revision,
    cutProtection:team.cut_protection, cutPriority:team.cut_priority, cutSwaps:team.cut_swaps };
}

export function cutCheck(team, lineup, budget) {
  const cuts = lineup.roster.filter(id => lineup.cut.includes(id));
  if (!lineup.roster.length || !lineup.cut.length) return null;
  const complete = team.status === 'completed';
  return { round:lineup.round, complete, cuts:cuts.map(id => {
    const afterRound = team.cut_after_round[id];
    const starter = lineup.starters.includes(id);
    const protection = (lineup.cutSwaps ?? []).find(swap => swap.outgoing === id) ?? null;
    const options = [];
    let awaitingTee = false;
    if (starter && !complete && lineup.round > afterRound && !lineup.locked.includes(id)) {
      const outgoingTee = Date.parse(team.tee_times[id]);
      for (const incoming of lineup.roster) {
        if (team.tiers[incoming] !== team.tiers[id] || lineup.starters.includes(incoming) ||
          cuts.includes(incoming) || lineup.withdrawn.includes(incoming) ||
          (budget.otherStarts?.[incoming] ?? 0) >= 3) continue;
        const tee = Date.parse(team.tee_times[incoming]);
        if (!Number.isFinite(tee)) awaitingTee = true;
        if (!lineup.locked.includes(incoming) && Number.isFinite(tee)) {
          options.push({id:incoming, locksAt:new Date(Math.min(tee,
            Number.isFinite(outgoingTee) ? outgoingTee : tee)).toISOString()});
        }
      }
    }
    return {id, afterRound, starter, protection, options, awaitingTee, locked:lineup.locked.includes(id)};
  }) };
}

function valid(ids, tiers, counts) {
  return Array.isArray(ids) && ids.length === counts[1] * 2 && new Set(ids).size === ids.length &&
    ids.every(id => typeof id === 'string' && Object.hasOwn(tiers, id)) &&
    ['A','B','C'].every((tier,i) => ids.filter(id => tiers[id] === tier).length === counts[i]);
}

export function validate(team, change, now) {
  const old = current(team, now);
  const { roster, starters } = change;
  if (old.round !== change.round || old.version !== change.version || old.revision !== change.revision ||
      team.status === 'completed') return 'Round or team changed. Reload.';
  if (!valid(roster, team.tiers, [2,4,2]) || !valid(starters, team.tiers, [1,2,1]) ||
      starters.some(id => !roster.includes(id))) return 'Check roster and starter counts.';
  if (!roster.includes(change.captain)) return 'Choose a captain from your roster.';
  if (old.rosterLocked && change.captain !== team.captain) return 'Captain locked.';
  if (old.rosterLocked && (old.roster.length !== 8 || roster.some(id => !old.roster.includes(id))))
    return 'Tournament roster locked.';
  if (starters.some(id => (old.withdrawn.includes(id) || old.cut.includes(id)) && !old.starters.includes(id)))
    return 'Cut or withdrawn golfers cannot be started.';
  if (!old.rosterLocked && roster.some(id => old.withdrawn.includes(id)))
    return 'Replace the withdrawn golfer before saving.';
  if (old.locked.some(id => old.starters.includes(id) !== starters.includes(id)))
    return 'A golfer has already locked or has no confirmed tee time.';
  return null;
}
