/**
 * What the background guide sync (one row of epg_sync_runs) means for each source in the list.
 */

/** The enabled source the current step is about: "Loading <name>", "Waiting … (<name>)". */
export function sourceInStep(step, sources) {
  if (!step) return null;
  return sources
    .filter((s) => s.enabled !== false && s.name && (step.endsWith(` ${s.name}`) || step.endsWith(`(${s.name})`)))
    .sort((a, b) => b.name.length - a.name.length)[0] || null;
}

/** The refresh window's state for a run. `finished` once it no longer runs. */
export function syncProgress(run, sources, { finished = false } = {}) {
  const outcomes = run?.sources || [];
  const active = finished ? null : sourceInStep(run?.step, sources);
  const rows = sources.map((source) => {
    const row = { ...source, name: source.name || 'Unknown', status: 'pending', channels: null, programs: null, error: null };
    if (source.enabled === false) return { ...row, status: 'disabled' };
    const outcome = outcomes.find((o) => o.name === source.name);
    if (outcome?.status === 'failed') return { ...row, status: 'failed', error: outcome.error || 'Failed' };
    if (outcome) {
      // An unchanged source reports no counts: the ones already listed still hold.
      return {
        ...row, status: 'complete',
        channels: outcome.channels ?? source.channelCount ?? source.channel_count ?? null,
        programs: outcome.programs ?? source.programCount ?? source.program_count ?? null
      };
    }
    return source === active ? { ...row, status: 'refreshing' } : row;
  });
  const total = rows.filter((s) => s.status !== 'disabled').length;
  return {
    status: finished ? 'complete' : 'refreshing',
    sources: rows,
    currentSource: finished ? total : Math.min(total, outcomes.length + (active ? 1 : 0)),
    totalSources: total,
    currentSourceName: active?.name || null,
    currentMessage: finished ? run?.summary || 'Guide update finished' : run?.step || 'Starting',
    error: finished && run?.status === 'failed' ? run.summary || 'The guide update failed' : null
  };
}
