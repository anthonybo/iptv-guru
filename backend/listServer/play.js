/**
 * Plays a channel: finds a feed that works right now and sends the TV straight to it (a redirect), so the
 * video never passes through here. Feeds are tried best first, the next one starting when one is slow.
 *
 * The TV can't say that a feed stopped, but its app opens the channel again: soon after the last time, that
 * means the feed didn't play for it, and it gets another. If two in a row don't, this passes the video on
 * itself, for apps that don't follow redirects. MAC portals always go that way: they want their own headers.
 */
const { once } = require('events');
const { tryFeed, keyOf } = require('./health');

const AGAIN_MS = 30e3;
const NEXT_MS = 1500;    // a feed this slow gets company
const MAX_TRIES = 10;
const QUIET_MS = 20e3;

/** The first of these feeds to give video: { feed, result }, or null. The others are closed. */
async function firstToPlay(feeds, data, { signal, keepOpen, tried }) {
  const queue = feeds.slice(0, MAX_TRIES);
  const stop = new AbortController();
  const any = AbortSignal.any([stop.signal, signal]);
  return new Promise((resolve) => {
    let open = 0; let timer = null; let done = false;
    const finish = (won) => { if (done) return; done = true; clearTimeout(timer); resolve(won); if (won) stop.abort(); };
    const start = async () => {
      clearTimeout(timer);
      if (done) return;
      if (signal.aborted) { finish(null); return; }
      const feed = queue.shift();
      if (!feed) { if (!open) finish(null); return; }
      open += 1;
      timer = setTimeout(start, NEXT_MS);
      const mine = new AbortController(); // the winner must outlive the others
      const cancel = () => mine.abort();
      any.addEventListener('abort', cancel, { once: true });
      const result = await tryFeed(feed, data.accounts[feed.sourceId], { signal: mine.signal, keep: keepOpen(feed) });
      any.removeEventListener('abort', cancel);
      open -= 1;
      if (!result.stopped) tried(feed, result);
      if (result.ok && !done) finish({ feed, result });
      else { result.close?.(); start(); }
    };
    start();
  });
}

async function relay(result, res, leave) {
  let timer;
  const wait = () => { clearTimeout(timer); timer = setTimeout(leave, QUIET_MS); };
  res.on('close', result.close);
  try {
    res.writeHead(200, { 'Content-Type': 'video/mp2t', 'Cache-Control': 'no-store' });
    wait();
    for await (const bytes of result.video) {
      if (res.destroyed) return;
      if (!res.write(bytes)) await Promise.race([once(res, 'drain'), once(res, 'close')]);
      wait();
    }
  } catch { /* the feed or the TV stopped */ } finally { clearTimeout(timer); result.close(); res.end(); }
}

module.exports = function player({ data, health, log, now = Date.now }) {
  const last = new Map(); // viewer|channel -> { at, feed, fails, bad }
  return async function live(req, res) {
    const channel = req.tvList.channels.find((c) => c.id === Number(req.params.id));
    if (!channel) return res.status(404).json({ error: 'That channel is not in this list' });
    if (req.method === 'HEAD') return res.type('video/mp2t').end();

    const who = `${req.ip}|${req.tvList.id}|${channel.id}`;
    for (const [k, v] of last) if (now() - v.at > 10 * 60e3) last.delete(k);
    let before = last.get(who);
    if (before && now() - before.at < AGAIN_MS) {
      before = { fails: before.fails + 1, bad: new Set(before.bad).add(keyOf(before.feed)) };
    } else before = { fails: 0, bad: new Set() };

    const left = new AbortController();
    res.on('close', () => left.abort());
    const all = health.ranked(channel);
    const feeds = [...all.filter((f) => !before.bad.has(keyOf(f))), ...all.filter((f) => before.bad.has(keyOf(f)))];
    const passOn = (f) => before.fails >= 2 || data.accounts[f.sourceId].type === 'stalker';
    const t = now();
    const won = await firstToPlay(feeds, data, { signal: left.signal, keepOpen: passOn, tried: health.note });
    if (left.signal.aborted) { won?.result.close?.(); return undefined; }
    if (!won) {
      log.warn(`[tv] ${channel.name}: none of ${feeds.length} feeds play`);
      return res.status(503).json({ error: feeds.length ? 'None of this channel\'s feeds play right now' : 'This channel has no feeds' });
    }
    const { feed, result } = won;
    health.sentTo(feed);
    last.set(who, { at: now(), feed, ...before });
    log.info(`[tv] ${channel.name}: account ${feed.sourceId}, found in ${now() - t} ms${before.fails ? `, try ${before.fails + 1}` : ''}${passOn(feed) ? ', passed on from here' : ''}`);
    if (!passOn(feed)) return res.set('Cache-Control', 'no-store').redirect(302, feed.url);
    await relay(result, res, () => { result.close(); res.destroy(); });
    return undefined;
  };
};
