/**
 * A light, read-only look at an account before it is added: status, expiry,
 * connections in use, how many live channels it has, and whether one of its
 * streams plays. Nothing is saved.
 *
 * Kept light on purpose, because a bulk add can list 800+ accounts on one panel:
 *  - Xtream, three separate calls so the page can show the account at once:
 *    part 'info' is player_api.php (a few hundred bytes, ~0.1-0.8 s); part
 *    'channels' counts the live-stream list as it downloads, never parsed or
 *    kept, and keeps a few evenly spaced entries to pick a test stream from.
 *    That list is the slow part: 11 MB / 13 s on a 32k-channel panel, because
 *    Xtream has no "how many channels" call, so the page asks for it on only a
 *    couple of accounts per server.
 *  - Stalker: handshake + profile + account info, then ONE page of the channel
 *    list, whose total_items is the channel count and whose channels give the
 *    test pick. One call, then the stream test.
 *  - part 'stream': the IPTV page's own stream test (services/streamTest.js),
 *    so both give the same verdict: this account's channel list as an add would
 *    save it, the page's 5 picks, ffprobe on each with the player's User-Agent,
 *    and the page's pass / partial / failed reading. Never on an account whose
 *    connections are all in use: the test would take one from someone watching.
 *  - Per provider host, across all of the above: one request at a time, at
 *    least HOST_GAP_MS from the end of one to the start of the next. A host
 *    that refuses HOST_REFUSALS times in a row is left alone for
 *    HOST_COOLDOWN_MS, and its checks answer 'Not checked' without contacting it.
 *    On 2026-11-03 a check of 834 accounts on one panel, at 2 lookups + 1
 *    download in flight there, got this connection banned within 40 s: the
 *    panel answered 502 to everything, while other networks still got through.
 */
const fetch = require('node-fetch');
const stalkerService = require('./stalkerService');
const streamTest = require('./streamTest');

const envMs = (name, fallback) => {
  const n = parseInt(process.env[name], 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const STB_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (QtEmbedded; U; Linux; C) AppleWebKit/533.3 (KHTML, like Gecko) MAG200 stbapp ver: 2 rev: 250 Safari/533.3',
  'X-User-Agent': 'Model: MAG250; Link: WiFi',
};
const INFO_TIMEOUT_MS = 15000;
const COUNT_TIMEOUT_MS = 45000;

const HOST_GAP_MS = envMs('ACCOUNT_CHECK_HOST_GAP_MS', 1000);
const HOST_REFUSALS = Math.max(1, envMs('ACCOUNT_CHECK_HOST_REFUSALS', 3));
const HOST_COOLDOWN_MS = envMs('ACCOUNT_CHECK_HOST_COOLDOWN_MS', 10 * 60 * 1000);

// host -> { host, busy, waiting: [], lastEnd, refusals, coolUntil }
const hostStates = new Map();

class HostRefusing extends Error {
  constructor(h) {
    const min = Math.max(1, Math.ceil((h.coolUntil - Date.now()) / 60000));
    super(`${h.host} started refusing requests, probably rate-limiting this connection. Try again in about ${min} min.`);
    this.name = 'HostRefusing';
  }
}

const cancelledError = () => Object.assign(new Error('cancelled'), { name: 'AbortError' });
const coolingDown = (h) => h.coolUntil > Date.now();

function hostState(host) {
  let h = hostStates.get(host);
  if (!h) {
    // Forget hosts long idle with nothing to remember (no streak, no cooldown).
    const now = Date.now();
    hostStates.forEach((s, k) => {
      if (!s.busy && !s.waiting.length && !s.refusals && s.coolUntil <= now && now - s.lastEnd > 60000) hostStates.delete(k);
    });
    h = { host, busy: false, waiting: [], lastEnd: 0, refusals: 0, coolUntil: 0 };
    hostStates.set(host, h);
  }
  return h;
}

/** Hand the host to the next waiting check. (During a cooldown its first request throws at once.) */
function grant(h) {
  if (h.busy) return;
  const w = h.waiting.shift();
  if (!w) return;
  h.busy = true;
  w.resolve();
}

/** Wait until this check has the host to itself (first come, first served). */
function acquire(h, signal) {
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      const i = h.waiting.indexOf(waiter);
      if (i !== -1) { h.waiting.splice(i, 1); reject(cancelledError()); }
    };
    const done = (fn) => (v) => { if (signal) signal.removeEventListener('abort', onAbort); fn(v); };
    const waiter = { resolve: done(resolve), reject: done(reject) };
    if (signal?.aborted) { reject(cancelledError()); return; }
    if (signal) signal.addEventListener('abort', onAbort);
    h.waiting.push(waiter);
    grant(h);
  });
}

const sleep = (ms, signal) => new Promise((resolve, reject) => {
  const onAbort = () => { clearTimeout(timer); reject(cancelledError()); };
  const timer = setTimeout(() => { if (signal) signal.removeEventListener('abort', onAbort); resolve(); }, ms);
  if (signal) signal.addEventListener('abort', onAbort, { once: true });
});

/** What a provider refusing us looks like: HTTP 403/429/5xx, connection refused or reset, or no answer in time. */
function isRefusal(outcome) {
  if (typeof outcome === 'number') return outcome === 403 || outcome === 429 || outcome >= 500;
  if (!outcome) return false;
  return ['ECONNREFUSED', 'ECONNRESET', 'EPIPE', 'ETIMEDOUT'].includes(outcome.code)
    || outcome.type === 'request-timeout' || outcome.name === 'AbortError';
}

function noteOutcome(h, outcome) {
  if (outcome === undefined) return; // nothing came back to judge by
  if (!isRefusal(outcome)) { h.refusals = 0; return; }
  h.refusals += 1;
  if (h.refusals >= HOST_REFUSALS) {
    h.refusals = 0;
    h.coolUntil = Date.now() + HOST_COOLDOWN_MS;
  }
}

/**
 * ONE request to a host this check holds: HOST_GAP_MS after the previous
 * request to it ended, and never during a cooldown. fn(note) makes the request
 * and calls note() with the HTTP status, or the error when nothing came back.
 */
async function request(h, signal, fn) {
  // Only this check's own requests reach the host while it holds it, so a
  // cooldown can't start during the wait below.
  if (coolingDown(h)) throw new HostRefusing(h);
  const wait = h.lastEnd + HOST_GAP_MS - Date.now();
  if (wait > 0) await sleep(wait, signal);
  if (signal?.aborted) throw cancelledError();
  let outcome;
  const note = (o) => { if (outcome === undefined) outcome = o; };
  try {
    return await fn(note);
  } catch (e) {
    if (e && typeof e === 'object' && isRefusal(outcome)) e.refused = true;
    throw e;
  } finally {
    h.lastEnd = Date.now();
    if (!signal?.aborted) noteOutcome(h, outcome);
  }
}

/** Run one check with the host to itself; `work` gets req(fn) for each request it makes. */
async function onHost(host, signal, work) {
  const h = hostState(host);
  await acquire(h, signal);
  try {
    return await work((fn) => request(h, signal, fn));
  } finally {
    h.busy = false;
    grant(h);
  }
}

/** fetch, telling note() the status, or the error when nothing came back. */
async function fetchNoting(note, url, opts) {
  let r;
  try {
    r = await fetch(url, opts);
  } catch (e) {
    note(e);
    throw e;
  }
  note(r.status);
  return r;
}

/** fetch with a deadline that also covers reading the body, and the caller's abort. */
async function withDeadline(ms, signal, fn) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  const onAbort = () => ctrl.abort();
  if (signal) signal.addEventListener('abort', onAbort);
  try {
    return await fn(ctrl.signal);
  } catch (e) {
    if (ctrl.signal.aborted && !signal?.aborted) throw new Error(`timed out after ${Math.round(ms / 1000)}s`);
    throw e;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

const STREAM_ID_KEY = Buffer.from('"stream_id"');
const SAMPLE_MAX = 64; // entries kept to pick a test stream from
const ENTRY_MAX = 4096; // bytes either side of a "stream_id" that can belong to its entry
const CARRY_MAX = 64 * 1024;

/** The fields a test pick needs from one get_live_streams entry around `at`. */
function readListEntry(buf, at) {
  const idAt = at + STREAM_ID_KEY.length;
  const id = /^\s*:\s*"?(\d+)/.exec(buf.toString('latin1', idAt, idAt + 24));
  if (!id) return null;
  let start = buf.lastIndexOf(0x7b, at); // '{'
  if (start === -1 || at - start > ENTRY_MAX) start = Math.max(0, at - ENTRY_MAX);
  let end = buf.indexOf(0x7d, at); // '}'
  if (end === -1 || end - at > ENTRY_MAX) end = Math.min(buf.length, at + ENTRY_MAX);
  const text = buf.toString('utf8', start, end);
  const raw = /"name"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(text);
  let name = '';
  if (raw) { try { name = JSON.parse(`"${raw[1]}"`); } catch (_) { name = raw[1]; } }
  return {
    id: id[1],
    name,
    adult: /"is_adult"\s*:\s*"?1/.test(text),
    radio: /"stream_type"\s*:\s*"radio/.test(text),
  };
}

/**
 * Read a get_live_streams body once: count its entries ("stream_id" keys) and
 * keep up to SAMPLE_MAX evenly spaced ones to choose a test stream from. The
 * list is never parsed or held: keys are found with Buffer.indexOf, and only
 * the sampled entries are decoded.
 */
async function scanLiveStreams(body) {
  let count = 0;
  let step = 1;
  let samples = [];
  let carry = Buffer.alloc(0);
  // Every key that starts before `end`. Callers choose `end` so no key can
  // straddle it, and carry the bytes after it into the next chunk.
  const scan = (buf, end) => {
    for (let i = buf.indexOf(STREAM_ID_KEY); i !== -1 && i < end; i = buf.indexOf(STREAM_ID_KEY, i + STREAM_ID_KEY.length)) {
      if (count % step === 0) {
        const entry = readListEntry(buf, i);
        if (entry) samples.push({ ...entry, index: count });
        if (samples.length > SAMPLE_MAX) {
          step *= 2;
          samples = samples.filter((s) => s.index % step === 0);
        }
      }
      count += 1;
    }
  };
  for await (const chunk of body) {
    const buf = carry.length ? Buffer.concat([carry, chunk]) : chunk;
    // Scan up to the last '}' so each sampled entry is whole...
    let end = buf.lastIndexOf(0x7d) + 1;
    // ...unless there is none for a long way (not a list of objects): then
    // keep just enough bytes to finish a split key, as a plain count would.
    if (end === 0 && buf.length > CARRY_MAX) end = buf.length - (STREAM_ID_KEY.length - 1);
    scan(buf, end);
    carry = Buffer.from(buf.subarray(end));
  }
  scan(carry, carry.length);
  return { count, samples };
}

// Channel preferences of the source stream test (routes/iptvSources.js,
// POST /sources/:id/test-streams), so a "plays" here predicts what that test
// says once the account is added. Its group-based exclusions are applied to
// the name: the Xtream list carries only category ids.
const PREFERRED = [
  /\bUS\b/i, /\bUSA\b/i, /\bUnited States\b/i, /\bAmerica\b/i,
  /\bCBS\b/i, /\bNBC\b/i, /\bABC\b/i, /\bFOX\b/i, /\bESPN\b/i,
  /\bCNN\b/i, /\bHBO\b/i, /\bShowtime\b/i, /\bNFL\b/i, /\bNBA\b/i,
  /\bMLB\b/i, /\bNHL\b/i, /\bHD\b/i, /\bFHD\b/i,
];
const EVENT_NAME_RE = /(\s+(?:vs\.?|v)\s+|\bppv\b|\bevent(?:o|os)?\b|\b\d{1,2}[/-]\d{1,2}\b)/i;
const EXCLUDED_GROUP_RE = /(adult|xxx|porn|webcam|evento|event\s*of|ppv)/i;
// "##### USA #####" style headings: listed like channels, never play, and
// score high on the patterns above.
const SEPARATOR_RE = /([#=*~])\1\1|[-_]{4,}/;

const scoreName = (name) => {
  let score = 0;
  PREFERRED.forEach((p) => { if (p.test(name)) score += 10; });
  if (/HD|FHD|4K/i.test(name)) score += 5;
  if (/\b(UK|CA|MX|AR|BR|DE|FR|IT|ES|PT|RU|IN|PK)\b/i.test(name)) score -= 5;
  return score;
};

/**
 * The one channel (or category) to test: the best by the stream test's
 * preferences, nearest the middle of the list on a tie (so never just channel
 * 1). Events, adult, radio and heading entries are skipped while anything else is left.
 * @param {{index:number, name:string, adult?:boolean, radio?:boolean}[]} samples
 * @param {number} total entries in the whole list (for "the middle")
 */
function pickTestStream(samples, total) {
  const usable = samples.filter((s) => !s.radio && !SEPARATOR_RE.test(s.name));
  const representative = usable.filter((s) => !s.adult && !EXCLUDED_GROUP_RE.test(s.name) && !EVENT_NAME_RE.test(s.name));
  const pool = representative.length ? representative : usable;
  const mid = total / 2;
  let best = null;
  pool.forEach((s) => {
    const score = scoreName(s.name);
    if (!best || score > best.score
      || (score === best.score && Math.abs(s.index - mid) < Math.abs(best.sample.index - mid))) best = { score, sample: s };
  });
  return best ? best.sample : null;
}

const notTested = (streamReason) => ({ stream: 'notTested', streamReason });

const toInt = (v) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : null;
};

const xtreamRequest = ({ server, username, password }) => ({
  base: server.endsWith('/') ? server : `${server}/`,
  creds: `username=${encodeURIComponent(username)}&password=${encodeURIComponent(password)}`,
  headers: { 'User-Agent': BROWSER_UA, Accept: 'application/json, */*' },
});

/** get_live_streams (whole list, or one category) scanned: { count, samples }. */
function scanXtreamList(entry, signal, note, { categoryId, timeoutMs }) {
  const { base, creds, headers } = xtreamRequest(entry);
  const only = categoryId != null ? `&category_id=${encodeURIComponent(categoryId)}` : '';
  return withDeadline(timeoutMs, signal, async (s) => {
    const r = await fetchNoting(note, `${base}player_api.php?${creds}&action=get_live_streams${only}`, { headers, signal: s });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return scanLiveStreams(r.body);
  });
}

async function countXtreamChannels(entry, signal, note) {
  try {
    const { count, samples } = await scanXtreamList(entry, signal, note, { timeoutMs: COUNT_TIMEOUT_MS });
    const result = { channels: count };
    const pick = pickTestStream(samples, count);
    if (pick) {
      result.streamPending = true;
      result.streamPick = { id: pick.id, name: pick.name };
    }
    return result;
  } catch (e) {
    if (signal?.aborted) throw e;
    return { channels: null, channelsError: e.message };
  }
}

async function lookupXtream(entry, signal, note) {
  const { base, creds, headers } = xtreamRequest(entry);

  const data = await withDeadline(INFO_TIMEOUT_MS, signal, async (s) => {
    const r = await fetchNoting(note, `${base}player_api.php?${creds}`, { headers, signal: s });
    if (!r.ok) throw new Error(`server answered HTTP ${r.status}`);
    const text = await r.text();
    try { return JSON.parse(text); } catch (_) { throw new Error('not an Xtream server (reply was not JSON)'); }
  });
  const ui = data && data.user_info;
  if (!ui || String(ui.auth) === '0') return { ok: false, status: 'Invalid login', error: 'Username or password was rejected' };

  const status = ui.status || 'Unknown';
  const result = {
    ok: true,
    status,
    expDate: toInt(ui.exp_date) || null, // null = no expiry
    isTrial: String(ui.is_trial) === '1',
    activeConnections: toInt(ui.active_cons),
    maxConnections: toInt(ui.max_connections),
    channels: null,
  };
  // Expired or banned accounts can't list streams: nothing to count later.
  if (status === 'Active') result.channelsPending = true;
  return result;
}

const stbHeaders = (mac) => ({
  ...STB_HEADERS,
  Cookie: `mac=${stalkerService.normalizeMacAddress(mac)}; stb_lang=en; timezone=America/New_York`,
});

/** The portal handshake, noting how the portal answered for the host's refusal count. */
async function stalkerLogin({ server, mac }, note) {
  try {
    const session = await stalkerService.authenticateStalker(server, mac);
    note(200);
    return session;
  } catch (e) {
    const status = /failed: (\d{3})\b/.exec(e.message || '');
    note(status ? Number(status[1]) : e);
    throw e;
  }
}

async function checkStalker(entry, req, signal) {
  const { mac } = entry;
  const { token, baseUrl } = await req((note) => stalkerLogin(entry, note));
  if (signal?.aborted) throw cancelledError();
  await req(() => stalkerService.getStalkerProfile(baseUrl, mac, token));
  const headers = { ...stbHeaders(mac), Authorization: `Bearer ${token}` };
  // The portal's `js` payload, or null when it answered with nothing. A portal
  // that no longer recognises the MAC often answers 200 with an empty body.
  const portalJs = (query) => req((note) => withDeadline(INFO_TIMEOUT_MS, signal, async (s) => {
    const r = await fetchNoting(note, `${baseUrl}portal.php?${query}&JsHttpRequest=1-xml`, { headers, signal: s });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const text = await r.text();
    try { return JSON.parse(text)?.js || null; } catch (_) { return null; }
  }));

  // Not stalkerService.getStalkerAccountInfo: it reports 'Active' when the
  // portal sends nothing, which is the case this check exists to catch.
  const info = await portalJs('type=account_info&action=get_main_info');
  if (!info || typeof info !== 'object') {
    return { ok: false, status: 'No response', error: 'Portal logged in but sent no account data (MAC may be inactive)' };
  }
  const expRaw = info.end_date || info.exp_date || info.expire_billing_date || info.phone || null;
  const result = {
    ok: true,
    status: info.account_status || info.status || 'Active',
    expDate: stalkerService.parseExpiryToSeconds(expRaw) || null,
    isTrial: info.is_trial === '1' || info.is_trial === true,
    activeConnections: null, // Stalker portals don't report these
    maxConnections: null,
    channels: null,
  };
  try {
    const list = await portalJs('type=itv&action=get_ordered_list&genre=*&fav=0&sortby=number&p=1');
    result.channels = toInt(list?.total_items);
    if (result.channels === null) result.channelsError = 'portal sent no channel list';
    // The test pick comes from this same page: no extra request.
    const page = Array.isArray(list?.data) ? list.data : [];
    const pick = result.status === 'Active' && result.channels > 0 && pickTestStream(
      page
        .map((ch, index) => ({ index, name: String(ch?.name || ''), cmd: typeof ch?.cmd === 'string' ? ch.cmd.trim() : '', adult: String(ch?.censored) === '1' }))
        .filter((ch) => ch.cmd),
      page.length,
    );
    if (pick) {
      result.streamPending = true;
      result.streamPick = { cmd: pick.cmd, name: pick.name };
    }
  } catch (e) {
    if (signal?.aborted) throw e;
    result.channelsError = e.message; // the account itself was read: keep it
  }
  return result;
}

const passOn = (e, signal) => e instanceof HostRefusing || signal?.aborted;

/**
 * This account's live channels as an add would save them (services/
 * detailedProgressService.js): category names, then the whole live list, each
 * with the stream URL the add stores. Two paced requests.
 */
async function xtreamChannelsForTest(entry, req, signal) {
  const { base, creds, headers } = xtreamRequest(entry);
  const list = (action) => req((note) => withDeadline(COUNT_TIMEOUT_MS, signal, async (s) => {
    const r = await fetchNoting(note, `${base}player_api.php?${creds}&action=${action}`, { headers, signal: s });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const rows = JSON.parse(await r.text());
    return Array.isArray(rows) ? rows : [];
  }));
  const names = new Map((await list('get_live_categories')).map((c) => [String(c?.category_id), String(c?.category_name || '')]));
  return (await list('get_live_streams'))
    .filter((ch) => ch && ch.stream_id != null && ch.stream_id !== '')
    .map((ch) => ({
      channel_id: `xtream_${ch.stream_id}`,
      name: String(ch.name || ''),
      group_title: names.get(String(ch.category_id)) || '',
      stream_url: `${base}live/${entry.username}/${entry.password}/${ch.stream_id}.ts`,
      source_type: 'xtream',
    }));
}

/**
 * A Stalker account's channels as the add stores them (a create_link URL each),
 * from the first page of its list plus genre names. The page's test then takes
 * a fresh link for each pick, as it does for an added account.
 */
async function stalkerChannelsForTest(entry, req, signal) {
  const { token, baseUrl } = await req((note) => stalkerLogin(entry, note));
  if (signal?.aborted) throw cancelledError();
  await req(() => stalkerService.getStalkerProfile(baseUrl, entry.mac, token));
  const headers = { ...stbHeaders(entry.mac), Authorization: `Bearer ${token}` };
  const portalJs = (query) => req((note) => withDeadline(INFO_TIMEOUT_MS, signal, async (s) => {
    const r = await fetchNoting(note, `${baseUrl}portal.php?${query}&JsHttpRequest=1-xml`, { headers, signal: s });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    try { return JSON.parse(await r.text())?.js ?? null; } catch (_) { return null; }
  }));
  const genres = await portalJs('type=itv&action=get_genres');
  const names = new Map((Array.isArray(genres) ? genres : []).map((g) => [String(g?.id), String(g?.title || '')]));
  const page = await portalJs('type=itv&action=get_ordered_list&genre=*&fav=0&sortby=number&p=1');
  const mac = stalkerService.normalizeMacAddress(entry.mac);
  return (Array.isArray(page?.data) ? page.data : [])
    .filter((ch) => ch && typeof ch.cmd === 'string' && ch.cmd.trim())
    .map((ch) => ({
      channel_id: `stalker_${ch.id}`,
      name: String(ch.name || ''),
      group_title: names.get(String(ch.tv_genre_id)) || '',
      stream_url: `${baseUrl}portal.php?type=itv&action=create_link&cmd=${encodeURIComponent(ch.cmd.trim())}&series=&forced_storage=&disable_ad=0&download=0&JsHttpRequest=1-xml`,
      source_type: 'stalker',
      source_mac: mac,
    }));
}

/**
 * How one channel's result counts toward the host's cooldown: only a failure
 * to connect, 429 or 5xx. A 403 / 404 / 4xx or a dead channel is the server
 * answering; counting those would pause a healthy server after one account
 * whose channels are geo-blocked.
 */
function streamOutcome(result) {
  if (result.status === 'passed') return 200;
  if (result.errorType === 'connection') return { code: 'ECONNREFUSED' };
  const code = /HTTP (\d{3})\b/.exec(result.error || '');
  if (code && (Number(code[1]) === 429 || Number(code[1]) >= 500)) return Number(code[1]);
  if (/\b5XX\b/i.test(result.error || '')) return 500;
  return 'answered';
}

/** The page's reading of its per-channel results (frontend MyIPTVs classify). */
function streamVerdict(results) {
  const passes = results.filter((r) => r.status === 'passed').length;
  const reasons = new Map();
  results.filter((r) => r.status !== 'passed').forEach((r) => {
    const why = r.error || 'failed';
    reasons.set(why, (reasons.get(why) || 0) + 1);
  });
  const commonest = [...reasons.entries()].sort((x, y) => y[1] - x[1])[0];
  return {
    stream: passes > 0 ? 'plays' : 'noVideo',
    streamStatus: streamTest.verdictOf(passes, results.length),
    streamPasses: passes,
    streamSamples: results.length,
    ...(commonest ? { streamReason: commonest[0] } : {}),
    streamResults: results.map((r) => ({
      name: r.channelName, category: r.category, status: r.status, error: r.error, resolution: r.resolution,
      responseTime: r.responseTime ?? null,
    })),
  };
}

/** The page's test on `rows`: its picks, ffprobe on each, one paced request at a time. */
/**
 * The page's test on `rows`: its picks, ffprobe on each, one paced request at a
 * time. `progress({ done, total, channel })` after each channel, so the page can
 * show a test that takes 10-40 s moving.
 */
async function runPageStreamTest(rows, req, signal, progress) {
  const tooling = await streamTest.checkProbeTooling();
  if (!tooling.ok) return notTested(`stream testing unavailable: ${tooling.error}`);
  const picks = streamTest.pickTestChannels(rows);
  if (!picks.length) return notTested('no channel to test');
  const results = [];
  progress({ done: 0, total: picks.length, channel: picks[0].name });
  for (const ch of picks) {
    if (signal?.aborted) throw cancelledError();
    try {
      results.push(await req(async (note) => {
        const r = await streamTest.testChannel(ch);
        note(streamOutcome(r));
        return r;
      }));
      const next = picks[results.length];
      progress({ done: results.length, total: picks.length, channel: next ? next.name : null });
    } catch (e) {
      if (e?.isToolingFailure) return notTested(`stream testing unavailable: ${e.message}`);
      throw e;
    }
  }
  const verdict = streamVerdict(results);
  // One 4K channel too, when the account lists any: it only answers whether 4K
  // plays (best picture), so it is not in the plays count. A failure here never
  // fails the test.
  const uhdChannel = streamTest.pickUhdChannel(rows, picks);
  if (uhdChannel && !signal?.aborted) {
    try {
      const r = await req(async (note) => {
        const res = await streamTest.testChannel(uhdChannel);
        note(streamOutcome(res));
        return res;
      });
      verdict.streamResults.push({
        name: r.channelName, category: r.category, status: r.status, error: r.error, resolution: r.resolution,
        responseTime: r.responseTime ?? null, uhd: true,
      });
    } catch (e) {
      if (e?.isToolingFailure) return notTested(`stream testing unavailable: ${e.message}`);
      if (signal?.aborted) throw e;
    }
  }
  return verdict;
}

async function testXtreamStream(entry, req, signal, progress) {
  // Connections now, not as of the lookup minutes ago: testing a full account
  // would take a connection from someone watching.
  let info;
  try {
    info = await req((note) => lookupXtream(entry, signal, note));
  } catch (e) {
    if (passOn(e, signal)) throw e;
    return notTested('account lookup failed');
  }
  if (!info.ok) return notTested('login rejected');
  if (info.status !== 'Active') return notTested(`account is ${info.status}`);
  const conns = { activeConnections: info.activeConnections, maxConnections: info.maxConnections };
  if (conns.activeConnections != null && conns.maxConnections != null && conns.activeConnections >= conns.maxConnections) {
    return { ...notTested('all connections in use'), ...conns };
  }
  let rows;
  progress({ stage: 'listing channels' });
  try {
    rows = await xtreamChannelsForTest(entry, req, signal);
  } catch (e) {
    if (passOn(e, signal)) throw e;
    return { ...notTested('could not list its channels'), ...conns };
  }
  return { ...(await runPageStreamTest(rows, req, signal, progress)), channels: rows.length, ...conns };
}

async function testStalkerStream(entry, req, signal, progress) {
  let rows;
  progress({ stage: 'listing channels' });
  try {
    rows = await stalkerChannelsForTest(entry, req, signal);
  } catch (e) {
    if (passOn(e, signal)) throw e;
    return notTested('portal login failed');
  }
  return runPageStreamTest(rows, req, signal, progress);
}

function runPart(entry, part, req, signal, progress) {
  if (signal?.aborted) throw cancelledError();
  if (part === 'stream') {
    return entry.type === 'stalker' ? testStalkerStream(entry, req, signal, progress) : testXtreamStream(entry, req, signal, progress);
  }
  if (part === 'channels') return req((note) => countXtreamChannels(entry, signal, note));
  return entry.type === 'stalker' ? checkStalker(entry, req, signal) : req((note) => lookupXtream(entry, signal, note));
}

/** The answer for a check not made because its host is cooling down. `hostRefusing` carries the message. */
function notChecked(part, message) {
  if (part === 'stream') return { ...notTested('server started refusing requests'), hostRefusing: message };
  if (part === 'channels') return { channels: null, channelsError: message, hostRefusing: message };
  return { ok: false, status: 'Not checked', error: message, hostRefusing: message };
}

/**
 * @param {{type:'xtream'|'stalker', server:string, username?:string, password?:string, mac?:string,
 *          streamPick?:{id?:string, cmd?:string, name?:string}}} entry
 * @param {AbortSignal} [signal] aborted when the browser gives up on the request
 * @param {{part?: 'info'|'channels'|'stream'}} [opts] 'info' (default): the account, plus
 *   `channelsPending: true` when an Xtream channel count is still to fetch, or
 *   (Stalker) `streamPending` + `streamPick` when a stream is still to test.
 *   'channels': only { channels, channelsError } for an Xtream account, plus
 *   `streamPending` + `streamPick` (the channel to test).
 *   'stream': only { stream, streamReason, streamFormat, streamChannel }, for
 *   the `streamPick` handed back (Xtream without one picks its own); Xtream
 *   adds the connections it saw just before.
 *   Any part, while its host is cooling down: answered at once, without a
 *   request, as 'Not checked' (info) / not counted / not tested, with
 *   `hostRefusing` set to the reason. Failures that were refusals carry
 *   `refused` (account) or `streamRefused` (stream).
 */
async function checkAccount(entry, signal, { part = 'info', onProgress } = {}) {
  // A listener that throws must not fail the check.
  const progress = (p) => { try { if (onProgress) onProgress(p); } catch (_) { /* ignore */ } };
  let host = null;
  try { host = new URL(entry.server).host; } catch (_) { /* answered below */ }
  if (!host) return part === 'stream' ? notTested('server is not a valid URL') : { ok: false, status: 'Bad server', error: 'Server is not a valid URL' };
  const kind = part === 'stream' ? 'stream' : part === 'channels' && entry.type !== 'stalker' ? 'channels' : 'info';
  const refusing = () => {
    const h = hostStates.get(host);
    return h && coolingDown(h) ? new HostRefusing(h).message : null;
  };
  try {
    const result = await onHost(host, signal, (req) => runPart(entry, kind, req, signal, progress));
    // This check's own last request may have tripped the cooldown.
    const message = refusing();
    return message ? { ...result, hostRefusing: message } : result;
  } catch (e) {
    if (e instanceof HostRefusing) return notChecked(kind, e.message);
    if (kind === 'stream') return notTested(signal?.aborted ? 'cancelled' : 'test failed');
    if (signal?.aborted) return kind === 'channels' ? { channels: null, channelsError: 'cancelled' } : { ok: false, status: 'Cancelled', error: 'cancelled' };
    if (kind === 'channels') return { channels: null, channelsError: e.message };
    const message = refusing();
    return {
      ok: false,
      status: 'Unreachable',
      error: e.message,
      ...(e.refused ? { refused: true } : {}),
      ...(message ? { hostRefusing: message } : {}),
    };
  }
}

module.exports = {
  checkAccount,
  _test: { scanLiveStreams, pickTestStream, hostStates, streamOutcome },
};
