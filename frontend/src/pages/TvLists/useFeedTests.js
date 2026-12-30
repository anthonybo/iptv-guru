import { useCallback, useEffect, useRef, useState } from 'react';
import catalog from '../../services/channelCatalogService';
import { showToast } from '../../components/Toast';
import { errorText } from './api';

const REST_MS = 1000;
export const TRIES = 6; // as many feeds as a TV tries before it gives up
const plays = (r) => r?.status === 'ok' || r?.status === 'slow';
const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });
let remembered = {}; // kept while the app is open, so leaving the page doesn't lose them
export const forgetTests = () => { remembered = {}; };

/**
 * Stream tests, one at a time, in the order asked for. A row is one feed ({ key, sourceId, id }), or
 * a Guide channel ({ key, feedsOf }): its feeds are tried in turn until one plays, TRIES at a time.
 * `beforeEach(feed)` may close a preview on the same account and answer true: many accounts allow
 * one connection, so the test then waits a moment for it to be let go.
 */
export function useFeedTests(beforeEach) {
  const [results, setResults] = useState(remembered); // key -> { status, resolution, error, testedAt, feed?, tried? }
  const [run, setRun] = useState({ now: null, name: '', step: '', waiting: [] });
  const [last, setLast] = useState(null); // what the run that just ended said: { name, result } or { name, of, played }
  const queue = useRef([]);
  const ctrl = useRef(null);
  const before = useRef(beforeEach);
  before.current = beforeEach;

  const keep = useCallback((key, r) => { remembered = { ...remembered, [key]: r }; setResults(remembered); }, []);

  const testFeed = useCallback(async (feed, signal) => {
    if (before.current?.(feed)) await pause(REST_MS);
    if (signal.aborted) return null;
    let out = null;
    await catalog.test([{ sourceId: feed.sourceId, channelId: feed.id }], { signal, onResult: (r) => { out = r; } });
    return out;
  }, []);

  const testChannel = useCallback(async (row, signal, say) => {
    const all = await row.feedsOf();
    const last = remembered[row.key];
    const from = last?.status === 'failed' && last.tried < all.length ? last.tried : 0; // go on where it gave up
    const feeds = all.slice(from, from + TRIES);
    for (const [i, feed] of feeds.entries()) {
      say(feeds.length > 1 ? `feed ${from + i + 1} of ${from + feeds.length}` : '');
      const r = await testFeed(feed, signal);
      if (signal.aborted) return null;
      if (plays(r)) return { ...r, feed };
    }
    const tried = from + feeds.length;
    return { status: 'failed', tried, testedAt: new Date(), error: !all.length ? 'No feeds' : tried < all.length ? `None of the first ${tried} feeds played` : all.length === 1 ? 'Its feed didn’t play' : `None of its ${tried} best feeds played` };
  }, [testFeed]);

  const test = useCallback(async (rows) => {
    const asked = new Set([...queue.current.map((r) => r.key), ctrl.current?.key]);
    queue.current.push(...rows.filter((r) => !asked.has(r.key)));
    const waiting = () => queue.current.map((r) => r.key);
    if (ctrl.current) { setRun((s) => ({ ...s, waiting: waiting() })); return; }
    setLast(null);
    const said = [];
    while (queue.current.length) {
      const row = queue.current.shift();
      const mine = Object.assign(new AbortController(), { key: row.key });
      ctrl.current = mine;
      const say = (step) => setRun({ now: row.key, name: row.name, step, waiting: waiting() });
      say('');
      try {
        const r = row.feedsOf ? await testChannel(row, mine.signal, say) : await testFeed(row, mine.signal);
        if (r && !mine.signal.aborted) { keep(row.key, r); said.push({ name: row.name, result: r }); }
      } catch (e) {
        if (!mine.signal.aborted) { showToast(`The test stopped: ${errorText(e)}`, 'error'); queue.current = []; }
      }
    }
    ctrl.current = null;
    if (said.length) setLast(said.length === 1 ? said[0] : { of: said.length, played: said.filter((s) => plays(s.result)).length });
    setRun({ now: null, name: '', step: '', waiting: [] });
  }, [keep, testChannel, testFeed]);

  const stop = useCallback(() => { queue.current = []; ctrl.current?.abort(); }, []);
  useEffect(() => stop, [stop]);
  const dismiss = useCallback(() => setLast(null), []);
  return { results, run, last, test, stop, dismiss };
}
