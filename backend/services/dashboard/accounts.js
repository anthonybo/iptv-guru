/** The accounts as the dashboard shows them: one state each, and when they end. */
const pg = require('../postgresService');
const { expiryMs } = require('../../utils/sourceHealth');

const DAY = 864e5;
const STATES = ['good', 'part', 'bad', 'over', 'none'];
const hostOf = (url) => { try { return new URL(/^https?:/i.test(url) ? url : `http://${url}`).hostname; } catch { return 'Unknown server'; } };

function stateOf({ ends, tested, passed }, now) {
  if (ends !== null && ends <= now) return 'over';
  if (!tested) return 'none';
  if (!passed) return 'bad';
  return passed < tested ? 'part' : 'good';
}

async function read(userId, now = Date.now()) {
  const { rows } = await pg.query(`
    SELECT i.id, i.nickname, i.url, i.type, i.exp_date, i.last_refresh_status, i.last_successful_refresh, t.passed, t.tested, t.best_height, t.tested_at,
           c.channels, c.hd_channels, c.uhd_channels
      FROM iptv_sources i LEFT JOIN source_stream_tests t ON t.source_id = i.id LEFT JOIN source_content_stats c ON c.source_id = i.id
     WHERE i.user_id = $1 ORDER BY i.id`, [userId]);
  return rows.map((r) => {
    const a = {
      id: r.id, name: r.nickname || null, server: hostOf(r.url), ends: expiryMs(r.exp_date), passed: r.passed || 0, tested: r.tested || 0, height: r.best_height || null,
      testedAt: r.tested_at ? +new Date(r.tested_at) : null, channels: r.channels || 0, hd: r.hd_channels || 0, uhd: r.uhd_channels || 0,
      refused: ['error', 'rate_limited'].includes(r.last_refresh_status), updatedAt: r.last_successful_refresh ? +new Date(r.last_successful_refresh) : null
    };
    return { ...a, state: stateOf(a, now) };
  });
}

const total = (list, key) => list.reduce((n, a) => n + a[key], 0);

function sumUp(list, now = Date.now()) {
  const soon = list.filter((a) => a.ends > now && a.ends <= now + 7 * DAY).sort((a, b) => a.ends - b.ends);
  const servers = new Map();
  for (const a of list) servers.set(a.server, (servers.get(a.server) || 0) + a.channels);
  return {
    total: list.length,
    states: Object.fromEntries(STATES.map((s) => [s, list.filter((a) => a.state === s).length])),
    soon: soon.length, first: soon[0] ? { name: soon[0].name || soon[0].server, ends: soon[0].ends } : null,
    month: list.filter((a) => a.ends > now && a.ends <= now + 30 * DAY).length,
    refused: list.filter((a) => a.refused && a.state !== 'over').length,
    weeks: Array.from({ length: 13 }, (_, i) => list.filter((a) => a.ends > now + i * 7 * DAY && a.ends <= now + (i + 1) * 7 * DAY).length),
    channels: { total: total(list, 'channels'), hd: total(list, 'hd'), uhd: total(list, 'uhd'), servers: [...servers].map(([name, channels]) => ({ name, channels })).sort((a, b) => b.channels - a.channels).slice(0, 12) }
  };
}

module.exports = { read, sumUp, stateOf };
