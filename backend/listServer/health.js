/**
 * Which feeds play. Measured 2026-12-29: of a channel's 12 best-ranked feeds, 3 to 5 did; the others'
 * accounts had expired or refused. So this keeps trying feeds in the background until every channel has
 * a few that work, and a TV is sent to one of those.
 *
 * A try opens the channel for about a second. Most accounts allow one viewer, so an account with someone
 * on it, or one a TV was just sent to, is never tried.
 */
const { playableUrl, STB_AGENT, cookieFor } = require('../services/tvLists/stalkerLink');

const AGENT = 'VLC/3.0.20 LibVLC/3.0.20';
const HOUR = 3600e3;
const ENOUGH = 4;                 // working feeds a channel should have
const GOOD_MS = 12 * HOUR;        // a feed that played is trusted this long
const BAD_MS = 24 * HOUR;         // one that didn't is left alone this long
const REFUSED_MS = 24 * HOUR;     // so is a whole account that said no
const ON_TV_MS = 6 * HOUR;        // an account a TV was sent to counts as in use
const keyOf = (f) => `${f.sourceId}|${f.id}`;

/**
 * Opens a feed until its first video arrives: { ok, ms, why }. With `keep` it stays open, and the answer
 * has `video` (an async iterator, the first bytes included) and `close`.
 */
async function tryFeed(feed, account, { signal, ms = 7000, keep = false } = {}) {
  const t = Date.now();
  const stop = new AbortController();
  const close = () => stop.abort();
  let late = false;
  const timer = setTimeout(() => { late = true; close(); }, ms);
  signal?.addEventListener('abort', close, { once: true });
  let kept = false;
  try {
    if (signal?.aborted) throw new Error('stopped');
    const stalker = account.type === 'stalker';
    const url = await playableUrl({ stream_url: feed.url, source_mac: account.mac });
    const res = await fetch(url, { signal: stop.signal, headers: { 'User-Agent': stalker ? STB_AGENT : AGENT, ...(stalker ? { Cookie: cookieFor(account.mac) } : {}) } });
    if (!res.ok) return { ok: false, why: String(res.status) };
    const bytes = res.body[Symbol.asyncIterator]();
    const { value: first, done } = await bytes.next();
    if (done || first[0] !== 0x47) return { ok: false, why: done ? 'empty' : 'not video' }; // 0x47 starts every TS packet
    kept = keep;
    return { ok: true, ms: Date.now() - t, ...(keep ? { close, video: (async function* video() { yield first; yield* { [Symbol.asyncIterator]: () => bytes }; }()) } : {}) };
  } catch (err) {
    return { ok: false, stopped: Boolean(signal?.aborted), why: late ? 'no answer' : err.cause?.code || err.message };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', close);
    if (!kept) close();
  }
}

/** What an account says about itself: 'free', 'full', 'refused', or 'unknown'. */
async function askAccount(a) {
  if (a.type !== 'xtream') return 'unknown';
  try {
    const url = `${String(a.url).trim().replace(/\/+$/, '')}/player_api.php?${new URLSearchParams({ username: a.username, password: a.password })}`;
    const res = await fetch(url, { headers: { 'User-Agent': AGENT }, signal: AbortSignal.timeout(6000) });
    if (res.status === 401 || res.status === 403) return 'refused';
    const u = (await res.json())?.user_info;
    if (!u) return 'unknown';
    if (String(u.auth) === '0' || /expired|banned|disabled/i.test(u.status || '')) return 'refused';
    const max = Number(u.max_connections);
    return max && Number(u.active_cons) >= max ? 'full' : 'free';
  } catch { return 'unknown'; }
}

function health(data) {
  const seen = data.seen;             // "account|channel" -> { ok, at, ms }, and "account" -> { refused }
  const onTv = new Map();             // account -> when a TV was sent to it
  let changed = false;
  const note = (feed, r, now = Date.now()) => {
    seen[keyOf(feed)] = { ok: r.ok, at: now, ...(r.ok ? { ms: r.ms } : { why: r.why }) };
    changed = true;
  };
  const refused = (id, now = Date.now()) => now - (seen[id]?.refused || 0) < REFUSED_MS;
  const inUse = (id, now = Date.now()) => now - (onTv.get(id) || 0) < ON_TV_MS;

  /** Best first: those that played lately (quickest first), then untried, then the ones that failed. */
  function ranked(channel, now = Date.now()) {
    const rank = (f) => {
      const s = seen[keyOf(f)];
      if (s?.ok && now - s.at < 2 * GOOD_MS) return [0, s.ms];
      if (refused(f.sourceId, now)) return [3, 0];
      return s && !s.ok && now - s.at < BAD_MS ? [2, s.at] : [1, 0];
    };
    return channel.feeds.filter((f) => data.accounts[f.sourceId]).map((f, i) => ({ f, i, r: rank(f), busy: inUse(f.sourceId, now) ? 1 : 0 }))
      .sort((a, b) => a.r[0] - b.r[0] || a.busy - b.busy || a.r[1] - b.r[1] || a.i - b.i).map((x) => x.f);
  }
  const working = (channel, now = Date.now()) => channel.feeds.filter((f) => {
    const s = seen[keyOf(f)];
    return s?.ok && now - s.at < GOOD_MS;
  }).length;

  /** One feed worth trying for this channel, or null: enough work, or nothing is left to try now. */
  function next(channel, busy, now = Date.now()) {
    if (working(channel, now) >= ENOUGH) return null;
    return ranked(channel, now).find((f) => {
      const s = seen[keyOf(f)];
      const due = !s || now - s.at > (s.ok ? GOOD_MS : BAD_MS);
      return due && !busy.has(f.sourceId) && !refused(f.sourceId, now) && !inUse(f.sourceId, now);
    }) || null;
  }

  /** One round over all channels, a few at a time; each account has at most one try open. */
  async function round({ atOnce = 4, gapMs = 1500, stopped = () => false } = {}) {
    const busy = new Set();
    const full = new Set();
    const queue = [...new Map(data.channels().map((c) => [c.feeds.map(keyOf).join(), c])).values()]
      .sort((a, b) => working(a) - working(b));
    let tried = 0; let good = 0;
    await Promise.all(Array.from({ length: atOnce }, async () => {
      while (queue.length && !stopped()) {
        const channel = queue.shift();
        const feed = next(channel, new Set([...busy, ...full]));
        if (!feed) continue;
        busy.add(feed.sourceId);
        const state = await askAccount(data.accounts[feed.sourceId]);
        if (state === 'refused') { seen[feed.sourceId] = { refused: Date.now() }; changed = true; }
        else if (state === 'full') full.add(feed.sourceId);
        else if (!inUse(feed.sourceId)) {
          const r = await tryFeed(feed, data.accounts[feed.sourceId]);
          tried += 1; good += r.ok ? 1 : 0;
          note(feed, r);
          await new Promise((done) => { setTimeout(done, gapMs); });
        }
        busy.delete(feed.sourceId);
        queue.push(channel); // until it has enough, or nothing is left
      }
    }));
    return { tried, good };
  }

  return {
    ranked, working, round, note, inUse,
    sentTo: (feed) => onTv.set(feed.sourceId, Date.now()),
    save() {
      if (!changed) return;
      const known = new Set(data.channels().flatMap((c) => c.feeds.flatMap((f) => [keyOf(f), String(f.sourceId)])));
      for (const k of Object.keys(seen)) if (!known.has(k)) delete seen[k];
      data.save('seen');
      changed = false;
    }
  };
}

module.exports = { health, tryFeed, askAccount, keyOf, AGENT, ENOUGH };
