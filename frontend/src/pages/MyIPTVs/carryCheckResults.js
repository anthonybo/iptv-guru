/**
 * Bulk Add's account check tests streams before an account is added. Those
 * results lived only in the Bulk Add panel, so a freshly added account showed
 * an empty STREAMS cell (2026-11-25: 8 nxtbox.uk accounts tested in the check,
 * all blank once added). This turns the check's results into the row results
 * the account list reads, keyed by the saved account's id.
 *
 * The load's finish event carries no source id, so accounts are matched by
 * type, server host and login (username, or MAC for a portal).
 */

const hostOf = (url) => {
  try { return new URL(url).host.toLowerCase(); } catch (_) { return String(url || '').toLowerCase(); }
};

const loginOf = (type, username, mac) => String(type === 'stalker' ? (mac || '') : (username || '')).toLowerCase();

const matchKey = (type, url, username, mac) => [type, hostOf(url), loginOf(type, username, mac)].join('|');

/** Same classes the page's own Test streams gives. */
const classify = (passed, tested) => {
  if (!tested) return 'error';
  if (passed === tested) return 'passed';
  if (passed === 0) return 'failed';
  return 'partial';
};

/** One check result as the diagnostics the row's pill opens. */
const toDiagnostics = (r) => {
  const results = (r.streamResults || []).map((x) => ({
    channelName: x.name, category: x.category, status: x.status, error: x.error, resolution: x.resolution,
    // Start time and the 4K flag feed Top accounts' "start time" and "best picture" (2026-12-11:
    // dropping them left every Bulk Add-tested account at "Start time unknown").
    responseTime: x.responseTime ?? null, uhd: !!x.uhd,
  }));
  const tested = r.streamSamples || results.length;
  const passed = r.streamPasses ?? results.filter((x) => x.status === 'passed').length;
  const rate = tested ? passed / tested : 0;
  return {
    tested,
    passed,
    failed: tested - passed,
    results,
    errorBreakdown: {},
    suggestions: [],
    overallStatus: rate === 1 ? 'healthy' : rate >= 0.5 ? 'partial' : rate > 0 ? 'degraded' : 'failing',
    fromAccountCheck: true,
  };
};

/**
 * @param {Array<{type,server,username,mac}>} entries accounts that were added
 * @param {(entry) => object|undefined} resultOf the check's result for an entry
 * @param {Array<{id,type,url,username,mac_address}>} sources the saved accounts
 * @returns {Record<string, object>} sourceId -> row test result
 */
export const carryCheckResults = (entries, resultOf, sources) => {
  const byKey = new Map();
  for (const s of sources || []) byKey.set(matchKey(s.type, s.url, s.username, s.mac_address || s.mac), s.id);
  const out = {};
  for (const entry of entries || []) {
    const r = resultOf(entry);
    // Only a test that ran: "not tested" and still-running checks carry nothing.
    if (!r || r.streamPending || (r.stream !== 'plays' && r.stream !== 'noVideo')) continue;
    const id = byKey.get(matchKey(entry.type, entry.server, entry.username, entry.mac));
    if (id == null) continue;
    const diagnostics = toDiagnostics(r);
    out[id] = {
      status: classify(diagnostics.passed, diagnostics.tested),
      passed: diagnostics.passed,
      tested: diagnostics.tested,
      error: r.stream === 'noVideo' ? (r.streamReason || null) : null,
      diagnostics,
      testedAt: r.streamTestedAt || Date.now(),
    };
  }
  return out;
};

export default carryCheckResults;
