import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import iptvSourcesService from '../services/iptvSourcesService';

// Bulk add's "Check accounts": looks up each pasted account without adding it.
// Three passes, because they cost very different amounts:
//  - the account (status, expiry, connections): a few hundred bytes, ~1 s;
//  - the channel count: Xtream has no count call, so it means downloading the
//    whole list (11 MB / 13 s on a big panel). Only COUNTS_PER_HOST accounts
//    per server are counted: accounts on one server mostly share its lineup,
//    and the rest read "not counted (same server)";
//  - one test stream per working account, read just long enough to see video
//    (Stalker goes straight here: its lookup already counted channels).
// One request at a time per server, lookups first. The backend spaces each
// server's requests about a second apart (after 834 accounts on one panel got
// this connection banned), so a second request to the same server would only
// wait there, holding one of the few connections the browser allows.
const MAX_IN_FLIGHT = 6; // the browser's connections to one origin
const PART_LIMIT = { channels: 3, stream: 2 }; // so lookups always have room
const COUNTS_PER_HOST = 2;

export const accountKey = (e) => [e.type, e.server, e.username || '', e.mac || ''].join('|');

const hostOf = (server) => {
  try { return new URL(server).host; } catch (_) { return server; }
};

// Alternate hosts so the first few requests don't all queue behind one panel.
export function interleaveByHost(entries) {
  const byHost = new Map();
  entries.forEach((e) => {
    const h = hostOf(e.server);
    if (!byHost.has(h)) byHost.set(h, []);
    byHost.get(h).push(e);
  });
  const lists = [...byHost.values()];
  const out = [];
  for (let i = 0; out.length < entries.length; i += 1) {
    lists.forEach((l) => { if (i < l.length) out.push(l[i]); });
  }
  return out;
}

/** The provider says Expired, or the expiry date has passed. */
export const isExpired = (r, now = Date.now()) => Boolean(
  r && r.state === 'done' && (r.status === 'Expired' || (r.expDate && r.expDate * 1000 < now))
);

/** An account counts as usable when it logged in, is Active, and its test stream (if one ran) had video. */
export const isWorking = (r) => Boolean(r && r.state === 'done' && r.ok && r.status === 'Active' && r.stream !== 'noVideo');

/** Its server was refusing requests, so the account was never looked at: no verdict either way. */
export const isNotChecked = (r) => Boolean(r && r.state === 'done' && r.status === 'Not checked');

/**
 * "Remove not working": checked and found dead (expired, login rejected,
 * unreachable, banned, or no video on its test stream). Accounts not checked
 * or not tested yet stay, and so do ones whose check request itself failed.
 */
export const isNotWorking = (r) => {
  if (!r || r.state !== 'done' || isNotChecked(r)) return false;
  if (isExpired(r)) return true;
  if (!r.ok) return r.status !== 'Check failed' && r.status !== 'Cancelled';
  return r.status !== 'Active' || r.stream === 'noVideo';
};

/**
 * The expiry slider: with minDays > 0, only working accounts that last at
 * least that many more days pass. No expiry always passes; 0 lets everything through.
 */
export const meetsMinDays = (r, minDays, now = Date.now()) => {
  if (!minDays) return true;
  if (!isWorking(r)) return false;
  if (r.expDate == null) return true;
  return (r.expDate * 1000 - now) / 86400000 >= minDays;
};

/**
 * The connection checkboxes: each max-connections value among working accounts,
 * most first, with how many accounts have it. `null` = the portal didn't say
 * (Stalker never does).
 */
export function connectionOptions(entries, results) {
  const counts = new Map();
  entries.forEach((e) => {
    const r = results[accountKey(e)];
    if (!isWorking(r)) return;
    const v = r.maxConnections ?? null;
    counts.set(v, (counts.get(v) || 0) + 1);
  });
  return [...counts.entries()]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => (b.value ?? -1) - (a.value ?? -1));
}

/** Passes when nothing is ticked, or the account's max connections is ticked. */
export const meetsConnections = (r, ticked) => {
  if (!ticked || ticked.size === 0) return true;
  return isWorking(r) && ticked.has(r.maxConnections ?? null);
};

/** The first stream test in flight: its account and how far it has got. */
function testingNow(results) {
  const key = Object.keys(results).find((k) => results[k].streamPending && results[k].streamProgress);
  if (!key) return null;
  const [type, , username, mac] = key.split('|');
  return { label: type === 'stalker' ? mac : username, ...results[key].streamProgress };
}

const defaultCheck = (e, signal, part, opts) => iptvSourcesService.checkAccount(e, signal, part, opts);

export function useAccountCheck({ check = defaultCheck } = {}) {
  const [results, setResults] = useState({});
  const runRef = useRef(null);

  const stop = useCallback(() => {
    if (!runRef.current) return;
    runRef.current.abort();
    runRef.current = null;
    // Unfinished rows become "stopped" so the summary doesn't read as still checking.
    setResults((prev) => {
      const next = { ...prev };
      Object.keys(next).forEach((k) => {
        if (next[k].state !== 'done') next[k] = { state: 'stopped' };
        else if (next[k].channelsPending || next[k].streamPending) next[k] = { ...next[k], channelsPending: false, streamPending: false };
      });
      return next;
    });
  }, []);

  const clear = useCallback(() => {
    stop();
    setResults({});
  }, [stop]);

  const start = useCallback((entries) => {
    stop();
    const ctrl = new AbortController();
    runRef.current = ctrl;
    const { signal } = ctrl;
    const seen = new Set();
    const unique = entries.filter((e) => {
      const k = accountKey(e);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    const queue = interleaveByHost(unique);
    setResults(Object.fromEntries(queue.map((e) => [accountKey(e), { state: 'queued' }])));

    const put = (key, value) => {
      if (signal.aborted) return;
      setResults((prev) => ({ ...prev, [key]: typeof value === 'function' ? value(prev[key]) : value }));
    };

    // Per server: the jobs waiting for it, by pass, and whether one is in flight.
    const hosts = new Map();
    queue.forEach((e) => {
      const name = hostOf(e.server);
      if (!hosts.has(name)) hosts.set(name, { busy: false, counted: 0, keys: [], jobs: { info: [], channels: [], stream: [] } });
      const h = hosts.get(name);
      h.keys.push(accountKey(e));
      h.jobs.info.push(e);
    });

    // A server that started refusing: its earlier refusals said nothing about the accounts either.
    const relabelRefused = (h, message) => {
      if (signal.aborted) return;
      setResults((prev) => {
        let next = prev;
        h.keys.forEach((k) => {
          const r = prev[k];
          if (!r || r.state !== 'done' || !(r.refused || r.streamRefused)) return;
          let u = { ...r, refused: false, streamRefused: false };
          if (r.refused) u = { ...u, status: 'Not checked', error: message };
          if (r.streamRefused) u = { ...u, stream: 'notTested', streamReason: 'server started refusing requests' };
          if (next === prev) next = { ...prev };
          next[k] = u;
        });
        return next;
      });
    };

    // Pass 1: the account itself. Working Xtream accounts go on to a channel
    // count (the first few per server) or straight to a stream test.
    const lookUp = async (h, entry) => {
      const key = accountKey(entry);
      put(key, { state: 'checking' });
      let r;
      try {
        r = await check(entry, signal, 'info');
      } catch (err) {
        put(key, { state: 'done', ok: false, status: 'Check failed', error: err?.response?.data?.error || err?.message || 'Check failed' });
        return;
      }
      put(key, { state: 'done', ...r });
      if (r?.hostRefusing) relabelRefused(h, r.hostRefusing);
      if (r?.channelsPending) {
        if (h.counted < COUNTS_PER_HOST) {
          h.counted += 1;
          h.jobs.channels.push(entry);
        } else {
          // The backend finds this account a channel to test on its own.
          put(key, (prev) => ({ ...prev, channelsPending: false, channelsSkipped: 'same server', streamPending: true }));
          h.jobs.stream.push(entry);
        }
      } else if (r?.streamPending && r.streamPick) {
        h.jobs.stream.push({ ...entry, streamPick: r.streamPick });
      }
    };

    // Pass 2: the channel count, which also picks the channel to test.
    const count = async (h, entry) => {
      const key = accountKey(entry);
      let c;
      try {
        c = await check(entry, signal, 'channels');
      } catch (err) {
        c = { channels: null, channelsError: err?.message || 'count failed' };
      }
      const pick = c.streamPending && c.streamPick ? c.streamPick : null;
      // No pick from a failed count: the backend can still find a channel itself.
      const test = Boolean(pick) || (c.channels == null && !c.hostRefusing);
      put(key, (prev) => ({
        ...prev, channels: c.channels ?? null, channelsError: c.channelsError, channelsPending: false, channelsCounted: true,
        ...(test ? { streamPending: true } : {}),
      }));
      if (c.hostRefusing) relabelRefused(h, c.hostRefusing);
      if (test) h.jobs.stream.push(pick ? { ...entry, streamPick: pick } : entry);
    };

    // Pass 3: one test stream. Only stream fields are taken from the answer:
    // a failed test never rewrites the account's status.
    const testStream = async (h, entry) => {
      const key = accountKey(entry);
      let s;
      try {
        // Each channel as it finishes, so a 10-40 s test shows moving.
        s = await check(entry, signal, 'stream', {
          onProgress: (p) => put(key, (prev) => ({ ...prev, streamProgress: p })),
        });
      } catch (err) {
        s = { stream: 'notTested', streamReason: 'test request failed' };
      }
      put(key, (prev) => ({
        ...prev,
        stream: s?.stream || 'notTested',
        streamReason: s?.streamReason,
        streamFormat: s?.streamFormat,
        streamChannel: s?.streamChannel, // only when a stream was actually tried
        streamRefused: Boolean(s?.streamRefused),
        // The IPTV page's test (services/streamTest.js): passes of its picks, and each channel.
        streamStatus: s?.streamStatus,
        streamPasses: s?.streamPasses,
        streamSamples: s?.streamSamples,
        streamResults: s?.streamResults,
        // It read the account's own list, so an account left uncounted gets its count.
        ...(s?.channels != null && prev.channels == null ? { channels: s.channels, channelsSkipped: undefined } : {}),
        // The connections the backend saw just before testing are newer than the lookup's.
        ...(s?.maxConnections != null ? { activeConnections: s.activeConnections, maxConnections: s.maxConnections } : {}),
        streamPending: false,
        streamProgress: undefined,
        streamTested: true,
      }));
      if (s?.hostRefusing) relabelRefused(h, s.hostRefusing);
    };

    const PASSES = [['info', lookUp], ['channels', count], ['stream', testStream]];
    const running = { all: 0, info: 0, channels: 0, stream: 0 };
    let turn = 0;
    // Start whatever can start: a free server's earliest pass first, servers in turn.
    const pump = () => {
      if (signal.aborted) return;
      const list = [...hosts.values()];
      let last = -1;
      for (let n = 0; n < list.length && running.all < MAX_IN_FLIGHT; n += 1) {
        const i = (turn + n) % list.length;
        const h = list[i];
        const pass = h.busy ? null : PASSES.find(([part]) => h.jobs[part].length && running[part] < (PART_LIMIT[part] ?? MAX_IN_FLIGHT));
        if (pass) {
          const [part, run] = pass;
          h.busy = true;
          running.all += 1;
          running[part] += 1;
          last = i;
          run(h, h.jobs[part].shift()).catch(() => {}).finally(() => {
            h.busy = false;
            running.all -= 1;
            running[part] -= 1;
            pump();
          });
        }
      }
      if (last !== -1) turn = last + 1;
    };
    pump();
  }, [check, stop]);

  useEffect(() => stop, [stop]);

  const summary = useMemo(() => {
    const values = Object.values(results);
    const done = values.filter((r) => r.state === 'done');
    return {
      total: values.length,
      done: done.length,
      working: done.filter(isWorking).length,
      // Not checked (server refusing) is neither working nor failing.
      problems: done.filter((r) => !isWorking(r) && !isNotChecked(r)).length,
      notChecked: done.filter(isNotChecked).length,
      running: values.some((r) => r.state === 'queued' || r.state === 'checking'),
      counting: done.filter((r) => r.channelsPending).length,
      counted: done.filter((r) => r.channelsCounted).length,
      testing: done.filter((r) => r.streamPending).length,
      tested: done.filter((r) => r.streamTested).length,
      // Channels done of the tests in flight, as a fraction of an account each.
      testingFraction: done.reduce((n, r) => n + (r.streamPending && r.streamProgress?.total
        ? Math.min(1, r.streamProgress.done / r.streamProgress.total) : 0), 0),
      testingNow: testingNow(results),
    };
  }, [results]);

  return { results, start, stop, clear, summary };
}

// Sort choices for the preview. Each is a list of [field, direction] keys
// applied in order; ties keep the pasted order.
export const SORTS = {
  pasted: { label: 'Pasted order', keys: [] },
  expLatest: { label: 'Expires latest', keys: [['exp', 'desc']] },
  expSoonest: { label: 'Expires soonest', keys: [['exp', 'asc']] },
  conns: { label: 'Most connections', keys: [['max', 'desc']] },
  connsThenExp: { label: 'Most connections, then latest expiry', keys: [['max', 'desc'], ['exp', 'desc']] },
  expThenConns: { label: 'Latest expiry, then most connections', keys: [['exp', 'desc'], ['max', 'desc']] },
  channels: { label: 'Most channels', keys: [['channels', 'desc']] },
};

const sortValue = (r, field) => {
  if (field === 'exp') return r.expDate == null ? Infinity : r.expDate; // no expiry = lasts longest
  if (field === 'max') return r.maxConnections ?? -1;
  return r.channels ?? -1;
};

/**
 * Indexes of `entries` in display order. Any sort other than pasted order puts
 * working accounts first; expired, failing and unchecked ones go last.
 */
export function sortedIndexes(entries, results, mode) {
  const keys = (SORTS[mode] || SORTS.pasted).keys;
  const idx = entries.map((_, i) => i);
  if (!keys.length) return idx;
  const res = entries.map((e) => results[accountKey(e)]);
  return idx.sort((a, b) => {
    const wa = isWorking(res[a]);
    const wb = isWorking(res[b]);
    if (wa !== wb) return wa ? -1 : 1;
    if (wa) {
      for (const [field, dir] of keys) {
        const va = sortValue(res[a], field);
        const vb = sortValue(res[b], field);
        if (va !== vb) return dir === 'asc' ? (va < vb ? -1 : 1) : (va > vb ? -1 : 1);
      }
    }
    return a - b;
  });
}
