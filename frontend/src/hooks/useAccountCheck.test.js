// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  accountKey, connectionCounts, interleaveByHost, isMaxedOut, meetsFreeConnection, isExpired, isNotWorking, isWorking, meetsMinConnections, meetsMinDays, sortedIndexes, useAccountCheck,
} from './useAccountCheck';

const acct = (host, user) => ({ type: 'xtream', server: `http://${host}`, username: user, password: 'p' });

// A check() whose answers the test releases one by one.
function deferredCheck() {
  const pending = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const check = (entry, signal, part) => new Promise((resolve, reject) => {
    inFlight += 1; maxInFlight = Math.max(maxInFlight, inFlight);
    signal.addEventListener('abort', () => { inFlight -= 1; reject(new Error('cancelled')); });
    pending.push({ entry, part, resolve: (v) => { inFlight -= 1; resolve(v); } });
  });
  return { check, pending, max: () => maxInFlight };
}
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

describe('useAccountCheck', () => {
  it('looks up at most 6 accounts at once and fills each result as it lands', async () => {
    const d = deferredCheck();
    const entries = Array.from({ length: 9 }, (_, i) => acct(`h${i}.tv`, `u${i}`));
    const { result } = renderHook(() => useAccountCheck({ check: d.check }));
    act(() => { result.current.start(entries); });
    await flush();
    expect(d.pending).toHaveLength(6);
    expect(result.current.summary).toMatchObject({ total: 9, done: 0, running: true });

    for (let i = 0; i < 9; i += 1) {
      await act(async () => { d.pending[i].resolve({ ok: true, status: i === 2 ? 'Expired' : 'Active', channels: 100 + i }); });
      await flush();
    }
    expect(d.max()).toBe(6);
    expect(result.current.summary).toMatchObject({ total: 9, done: 9, working: 8, problems: 1, running: false });
    expect(result.current.results[accountKey(entries[4])]).toMatchObject({ state: 'done', channels: 104 });
  });

  it('shows each account at once, then fills channel counts in a second pass, 3 at a time', async () => {
    const d = deferredCheck();
    const entries = Array.from({ length: 5 }, (_, i) => acct(`h${i}.tv`, `u${i}`));
    const { result } = renderHook(() => useAccountCheck({ check: d.check }));
    act(() => { result.current.start(entries); });
    await flush();
    const info = d.pending.filter((p) => p.part === 'info');
    expect(info).toHaveLength(5);
    for (const p of info) {
      await act(async () => { p.resolve({ ok: true, status: 'Active', channels: null, channelsPending: true }); });
      await flush();
    }
    // Every account is shown as checked before any count has arrived.
    expect(result.current.summary).toMatchObject({ done: 5, running: false, counting: 5 });
    const counts = () => d.pending.filter((p) => p.part === 'channels');
    expect(counts()).toHaveLength(3);
    for (let i = 0; i < 5; i += 1) {
      await act(async () => { counts()[i].resolve({ channels: 1000 + i }); });
      await flush();
    }
    expect(counts()).toHaveLength(5);
    expect(result.current.summary.counting).toBe(0);
    expect(Object.values(result.current.results).map((r) => r.channels).sort()).toEqual([1000, 1001, 1002, 1003, 1004]);
  });

  it('alternates hosts so one big panel does not hold up the rest', () => {
    const list = [acct('a.tv', '1'), acct('a.tv', '2'), acct('a.tv', '3'), acct('b.tv', '1'), acct('c.tv', '1')];
    expect(interleaveByHost(list).map((e) => `${new URL(e.server).host}/${e.username}`))
      .toEqual(['a.tv/1', 'b.tv/1', 'c.tv/1', 'a.tv/2', 'a.tv/3']);
  });

  it('stop() ends the run: no more requests, late answers are dropped, nothing reads as checking', async () => {
    const d = deferredCheck();
    const entries = Array.from({ length: 8 }, (_, i) => acct(`h${i}.tv`, `u${i}`));
    const { result } = renderHook(() => useAccountCheck({ check: d.check }));
    act(() => { result.current.start(entries); });
    await flush();
    act(() => { result.current.stop(); });
    await flush();
    expect(d.pending).toHaveLength(6);
    expect(result.current.summary.running).toBe(false);
    expect(Object.values(result.current.results).every((r) => r.state === 'stopped')).toBe(true);
  });

  it('a failed request marks only that account', async () => {
    const check = async (e) => {
      if (e.username === 'bad') throw Object.assign(new Error('x'), { response: { data: { error: 'server and credentials are required' } } });
      return { ok: true, status: 'Active' };
    };
    const { result } = renderHook(() => useAccountCheck({ check }));
    const entries = [acct('a.tv', 'bad'), acct('b.tv', 'good')];
    await act(async () => { result.current.start(entries); });
    await flush();
    expect(result.current.results[accountKey(entries[0])]).toMatchObject({ state: 'done', ok: false, error: 'server and credentials are required' });
    expect(result.current.summary).toMatchObject({ working: 1, problems: 1 });
  });

  it('tests one stream per account after its channel count, 2 at a time, with the channel the backend picked', async () => {
    const d = deferredCheck();
    const entries = Array.from({ length: 3 }, (_, i) => acct(`h${i}.tv`, `u${i}`));
    const { result } = renderHook(() => useAccountCheck({ check: d.check }));
    act(() => { result.current.start(entries); });
    await flush();
    const of = (part) => d.pending.filter((p) => p.part === part);
    for (const p of of('info')) {
      await act(async () => { p.resolve({ ok: true, status: 'Active', activeConnections: 0, maxConnections: 2, channelsPending: true }); });
      await flush();
    }
    expect(of('stream')).toHaveLength(0); // nothing is tested before its count lands
    for (const [i, p] of of('channels').entries()) {
      await act(async () => { p.resolve({ channels: 100, streamPending: true, streamPick: { id: String(50 + i), name: `Ch ${50 + i}` } }); });
      await flush();
    }
    expect(of('stream')).toHaveLength(2);
    expect(of('stream')[0].entry).toMatchObject({ username: 'u0', streamPick: { id: '50', name: 'Ch 50' } });
    expect(result.current.summary).toMatchObject({ counting: 0, testing: 3, tested: 0, working: 3 });

    const answers = [
      { stream: 'plays', streamFormat: 'MPEG-TS', streamChannel: 'Ch 50', activeConnections: 0, maxConnections: 2 },
      { stream: 'noVideo', streamReason: 'HTTP 403 Forbidden', streamChannel: 'Ch 51', activeConnections: 0, maxConnections: 2 },
      { stream: 'notTested', streamReason: 'all connections in use', streamChannel: 'Ch 52', activeConnections: 2, maxConnections: 2 },
    ];
    for (let i = 0; i < 3; i += 1) {
      await act(async () => { of('stream')[i].resolve(answers[i]); });
      await flush();
    }
    expect(of('stream')).toHaveLength(3);
    const res = (i) => result.current.results[accountKey(entries[i])];
    expect(res(0)).toMatchObject({ stream: 'plays', streamPending: false, streamTested: true });
    expect(res(1)).toMatchObject({ ok: true, status: 'Active', stream: 'noVideo', streamReason: 'HTTP 403 Forbidden' });
    // The connections seen just before the test replace the lookup's.
    expect(res(2)).toMatchObject({ stream: 'notTested', streamReason: 'all connections in use', activeConnections: 2 });
    expect(result.current.summary).toMatchObject({ testing: 0, tested: 3, working: 2, problems: 1 });
  });

  it('a Stalker account goes from its lookup straight to the stream test', async () => {
    const d = deferredCheck();
    const box = { type: 'stalker', server: 'http://p.tv/c/', mac: '00:1A:79:00:00:01' };
    const { result } = renderHook(() => useAccountCheck({ check: d.check }));
    act(() => { result.current.start([box]); });
    await flush();
    const pick = { cmd: 'ffmpeg http://localhost/ch/2_', name: 'US: CNN HD' };
    await act(async () => { d.pending[0].resolve({ ok: true, status: 'Active', channels: 6855, streamPending: true, streamPick: pick }); });
    await flush();
    expect(d.pending.map((p) => p.part)).toEqual(['info', 'stream']);
    expect(d.pending[1].entry).toMatchObject({ mac: box.mac, streamPick: pick });
    await act(async () => { d.pending[1].resolve({ stream: 'plays', streamFormat: 'MPEG-TS', streamChannel: 'US: CNN HD' }); });
    await flush();
    expect(result.current.results[accountKey(box)]).toMatchObject({ channels: 6855, stream: 'plays', streamPending: false, streamTested: true });
  });

  it('a stream test only ever sets stream fields; a failed request reads "not tested"', async () => {
    const pick = { cmd: 'c', name: 'A' };
    const check = async (e, signal, part) => {
      if (part === 'info') return { ok: true, status: 'Active', channels: 10, streamPending: true, streamPick: pick };
      if (e.mac.endsWith('1')) return { ok: false, status: 'Unreachable', stream: 'noVideo', streamReason: 'HTTP 403 Forbidden' };
      throw new Error('Network Error');
    };
    const boxes = ['1', '2'].map((n) => ({ type: 'stalker', server: `http://p${n}.tv/c/`, mac: `00:1A:79:00:00:0${n}` }));
    const { result } = renderHook(() => useAccountCheck({ check }));
    await act(async () => { result.current.start(boxes); });
    await flush();
    await flush();
    const [a, b] = boxes.map((x) => result.current.results[accountKey(x)]);
    expect(a).toMatchObject({ ok: true, status: 'Active', stream: 'noVideo', streamReason: 'HTTP 403 Forbidden' });
    expect(b).toMatchObject({ ok: true, status: 'Active', stream: 'notTested', streamReason: 'test request failed', streamTested: true });
    expect(isWorking(b)).toBe(true);
  });

  it('one request at a time per server, every lookup first, then at most 2 channel counts; the rest are tested without one', async () => {
    const d = deferredCheck();
    const entries = ['a', 'b', 'c', 'd'].map((u) => acct('one.tv', u));
    const { result } = renderHook(() => useAccountCheck({ check: d.check }));
    act(() => { result.current.start(entries); });
    await flush();
    const answer = async (i, value) => { await act(async () => { d.pending[i].resolve(value); }); await flush(); };
    const active = { ok: true, status: 'Active', activeConnections: 0, maxConnections: 2, channelsPending: true };
    for (let i = 0; i < 4; i += 1) {
      expect(d.pending).toHaveLength(i + 1);
      expect(d.pending[i]).toMatchObject({ part: 'info', entry: { username: 'abcd'[i] } });
      await answer(i, active);
    }
    const res = (u) => result.current.results[accountKey(acct('one.tv', u))];
    expect(res('c')).toMatchObject({ channelsPending: false, channelsSkipped: 'same server', streamPending: true });
    expect(result.current.summary).toMatchObject({ done: 4, counting: 2, testing: 2 });

    expect(d.pending[4]).toMatchObject({ part: 'channels', entry: { username: 'a' } });
    await answer(4, { channels: 900, streamPending: true, streamPick: { id: '7', name: 'Ch 7' } });
    expect(d.pending[5]).toMatchObject({ part: 'channels', entry: { username: 'b' } });
    await answer(5, { channels: 900, streamPending: true, streamPick: { id: '8', name: 'Ch 8' } });
    // Then the stream tests, in the order they became ready: c and d without a pick.
    const tested = [];
    for (let i = 6; i < 10; i += 1) {
      expect(d.pending[i].part).toBe('stream');
      tested.push([d.pending[i].entry.username, d.pending[i].entry.streamPick?.id ?? null]);
      await answer(i, { stream: 'plays', streamFormat: 'MPEG-TS' });
    }
    expect(tested).toEqual([['c', null], ['d', null], ['a', '7'], ['b', '8']]);
    expect(d.pending).toHaveLength(10);
    expect(d.max()).toBe(1);
    expect(result.current.summary).toMatchObject({ counting: 0, counted: 2, testing: 0, tested: 4, working: 4 });
  });

  it('a server that starts refusing: its accounts read "Not checked", not failing, and its earlier refusals are relabeled', async () => {
    const message = 'ban.tv started refusing requests, probably rate-limiting this connection. Try again in about 10 min.';
    const refused = { ok: false, status: 'Unreachable', error: 'server answered HTTP 502', refused: true };
    const answers = {
      a: refused,
      b: { ...refused, hostRefusing: message }, // the refusal that tripped the cooldown
      c: { ok: false, status: 'Not checked', error: message, hostRefusing: message },
      x: refused, // another server: a plain failure
    };
    const entries = [acct('ban.tv', 'a'), acct('ban.tv', 'b'), acct('ban.tv', 'c'), acct('other.tv', 'x')];
    const { result } = renderHook(() => useAccountCheck({ check: async (e) => answers[e.username] }));
    await act(async () => { result.current.start(entries); });
    for (let i = 0; i < 4; i += 1) await flush();
    const res = entries.map((e) => result.current.results[accountKey(e)]);
    expect(res.slice(0, 3).map((r) => [r.status, r.error])).toEqual([['Not checked', message], ['Not checked', message], ['Not checked', message]]);
    expect(res[3]).toMatchObject({ status: 'Unreachable', error: 'server answered HTTP 502' });
    expect(result.current.summary).toMatchObject({ done: 4, working: 0, problems: 1, notChecked: 3 });
    expect(res.map(isNotWorking)).toEqual([false, false, false, true]);
  });

  it('stream refusals before a server started refusing become "not tested"', async () => {
    const message = 'p.tv started refusing requests, probably rate-limiting this connection. Try again in about 10 min.';
    const box = (n) => ({ type: 'stalker', server: 'http://p.tv/c/', mac: `00:1A:79:00:00:0${n}` });
    const check = async (e, signal, part) => {
      if (part === 'info') return { ok: true, status: 'Active', channels: 10, streamPending: true, streamPick: { cmd: 'c', name: 'A' } };
      if (e.mac.endsWith('1')) return { stream: 'noVideo', streamReason: 'HTTP 403 Forbidden', streamRefused: true, streamChannel: 'A' };
      return { stream: 'notTested', streamReason: 'server started refusing requests', hostRefusing: message };
    };
    const { result } = renderHook(() => useAccountCheck({ check }));
    await act(async () => { result.current.start([box(1), box(2)]); });
    for (let i = 0; i < 5; i += 1) await flush();
    const first = result.current.results[accountKey(box(1))];
    expect(first).toMatchObject({ stream: 'notTested', streamReason: 'server started refusing requests' });
    expect(isWorking(first)).toBe(true);
    expect(isNotWorking(first)).toBe(false);
  });

  it('a channel count that fails still gets a stream test (the backend finds a channel), unless the server is refusing', async () => {
    const d = deferredCheck();
    const slow = acct('slow.tv', 'u');
    const ban = acct('ban.tv', 'v');
    const { result } = renderHook(() => useAccountCheck({ check: d.check }));
    act(() => { result.current.start([slow, ban]); });
    await flush();
    const active = { ok: true, status: 'Active', activeConnections: 0, maxConnections: 1, channelsPending: true };
    await act(async () => { d.pending[0].resolve(active); d.pending[1].resolve(active); });
    await flush();
    const counts = d.pending.filter((p) => p.part === 'channels');
    await act(async () => {
      counts.find((p) => p.entry.username === 'u').resolve({ channels: null, channelsError: 'timed out after 45s' });
      counts.find((p) => p.entry.username === 'v').resolve({ channels: null, channelsError: 'refusing', hostRefusing: 'ban.tv started refusing requests' });
    });
    await flush();
    const streams = d.pending.filter((p) => p.part === 'stream');
    expect(streams.map((p) => [p.entry.username, p.entry.streamPick ?? null])).toEqual([['u', null]]);
    const b = result.current.results[accountKey(ban)];
    expect(b.channelsCounted).toBe(true);
    expect(b.streamPending).toBeFalsy();
  });

  it('never two requests to one server at once, while other servers keep going', async () => {
    const inFlight = new Map();
    let maxPerServer = 0;
    const pending = [];
    const check = (entry) => new Promise((resolve) => {
      const host = new URL(entry.server).host;
      inFlight.set(host, (inFlight.get(host) || 0) + 1);
      maxPerServer = Math.max(maxPerServer, inFlight.get(host));
      pending.push({ host, resolve: (v) => { inFlight.set(host, inFlight.get(host) - 1); resolve(v); } });
    });
    const entries = ['1', '2', '3'].flatMap((n) => [acct('a.tv', `a${n}`), acct('b.tv', `b${n}`)]);
    const { result } = renderHook(() => useAccountCheck({ check }));
    act(() => { result.current.start(entries); });
    await flush();
    // a.tv's first lookup hangs; b.tv's three are answered one by one meanwhile.
    for (let i = 0; i < 3; i += 1) {
      const next = pending.find((p) => p.host === 'b.tv' && !p.answered);
      next.answered = true;
      await act(async () => { next.resolve({ ok: true, status: 'Expired' }); });
      await flush();
    }
    expect(pending.filter((p) => p.host === 'b.tv')).toHaveLength(3);
    expect(pending.filter((p) => p.host === 'a.tv')).toHaveLength(1);
    expect(maxPerServer).toBe(1);
  });

  it('with a filter on, counts and tests only the accounts it keeps; loosening it tests the rest', async () => {
    // 2026-12-10: the user filtered to 2+ connections and the tests still ran on every account.
    const d = deferredCheck();
    const entries = [1, 2, 3].map((n) => acct(`h${n}.tv`, `u${n}`));
    const { result } = renderHook(() => useAccountCheck({ check: d.check }));
    act(() => { result.current.setWanted((_e, r) => meetsMinConnections(r, 2)); });
    act(() => { result.current.start(entries); });
    await flush();
    const of = (part) => d.pending.filter((p) => p.part === part);
    for (const [i, p] of of('info').entries()) {
      await act(async () => { p.resolve({ ok: true, status: 'Active', activeConnections: 0, maxConnections: i + 1, channelsPending: true }); });
      await flush();
    }
    expect(of('channels').map((p) => p.entry.username)).toEqual(['u2', 'u3']);
    expect(result.current.summary).toMatchObject({ counting: 2, held: 1 });

    act(() => { result.current.setWanted(null); });
    await flush();
    expect(of('channels').map((p) => p.entry.username)).toEqual(['u2', 'u3', 'u1']);
    expect(result.current.summary).toMatchObject({ counting: 3, held: 0 });
  });

  it('stop() during stream tests leaves nothing reading as testing', async () => {
    const d = deferredCheck();
    const box = { type: 'stalker', server: 'http://p.tv/c/', mac: '00:1A:79:00:00:01' };
    const { result } = renderHook(() => useAccountCheck({ check: d.check }));
    act(() => { result.current.start([box]); });
    await flush();
    await act(async () => { d.pending[0].resolve({ ok: true, status: 'Active', streamPending: true, streamPick: { cmd: 'c', name: 'A' } }); });
    await flush();
    expect(result.current.summary.testing).toBe(1);
    act(() => { result.current.stop(); });
    await flush();
    expect(result.current.summary.testing).toBe(0);
    expect(result.current.results[accountKey(box)]).toMatchObject({ state: 'done', streamPending: false });
  });
});

describe('a tested no-video account', () => {
  const now = 1800000000 * 1000;
  const r = (extra) => ({ state: 'done', ok: true, status: 'Active', expDate: 1800000000 + 60 * 86400, maxConnections: 3, ...extra });
  it('is not working: "Only working", the slider and the connection boxes leave it out; untested ones stay in', () => {
    expect(isWorking(r({ stream: 'noVideo' }))).toBe(false);
    expect(isWorking(r({ stream: 'plays' }))).toBe(true);
    expect(isWorking(r({ stream: 'notTested' }))).toBe(true);
    expect(isWorking(r({ streamPending: true }))).toBe(true);
    expect(meetsMinDays(r({ stream: 'noVideo' }), 30, now)).toBe(false);
    expect(meetsMinDays(r({ stream: 'plays' }), 30, now)).toBe(true);
    expect(meetsMinConnections(r({ stream: 'noVideo' }), 3)).toBe(false);
    expect(meetsMinConnections(r({ stream: 'plays' }), 3)).toBe(true);
    const entries = ['a', 'b'].map((u) => acct(`${u}.tv`, u));
    const results = { [accountKey(entries[0])]: r({ stream: 'noVideo' }), [accountKey(entries[1])]: r({ stream: 'plays', maxConnections: 2 }) };
    expect(connectionCounts(entries, results)).toEqual({ max: 2, atLeast: [1, 1, 1] });
    expect(sortedIndexes(entries, results, 'conns')).toEqual([1, 0]);
  });
});

describe('isNotWorking', () => {
  const done = (extra) => ({ state: 'done', ...extra });
  it('is expired, rejected, unreachable, banned or no video; never untested, not tested, or our own failed request', () => {
    expect(isNotWorking(done({ ok: true, status: 'Expired' }))).toBe(true);
    expect(isNotWorking(done({ ok: true, status: 'Active', expDate: 1700000000 }))).toBe(true);
    expect(isNotWorking(done({ ok: false, status: 'Invalid login' }))).toBe(true);
    expect(isNotWorking(done({ ok: false, status: 'Unreachable' }))).toBe(true);
    expect(isNotWorking(done({ ok: false, status: 'No response' }))).toBe(true);
    expect(isNotWorking(done({ ok: true, status: 'Banned' }))).toBe(true);
    expect(isNotWorking(done({ ok: true, status: 'Active', stream: 'noVideo' }))).toBe(true);

    expect(isNotWorking(done({ ok: true, status: 'Active' }))).toBe(false);
    expect(isNotWorking(done({ ok: true, status: 'Active', streamPending: true }))).toBe(false);
    expect(isNotWorking(done({ ok: true, status: 'Active', stream: 'plays' }))).toBe(false);
    expect(isNotWorking(done({ ok: true, status: 'Active', stream: 'notTested', streamReason: 'all connections in use' }))).toBe(false);
    expect(isNotWorking(done({ ok: false, status: 'Check failed' }))).toBe(false);
    expect(isNotWorking(done({ ok: false, status: 'Not checked', error: 'h.tv started refusing requests' }))).toBe(false);
    ['queued', 'checking', 'stopped'].forEach((state) => expect(isNotWorking({ state })).toBe(false));
    expect(isNotWorking(undefined)).toBe(false);
  });
});

describe('sortedIndexes', () => {
  const entries = ['a', 'b', 'c', 'd', 'e'].map((u) => acct(`${u}.tv`, u));
  const r = (ok, status, expDate, maxConnections) => ({ state: 'done', ok, status, expDate, maxConnections });
  const results = {
    [accountKey(entries[0])]: r(true, 'Active', 2000000000, 2),
    [accountKey(entries[1])]: r(true, 'Expired', 1700000000, 9),
    [accountKey(entries[2])]: r(true, 'Active', 1900000000, 5),
    [accountKey(entries[3])]: r(true, 'Active', null, 2), // no expiry
    // e: not checked
  };
  const names = (mode) => sortedIndexes(entries, results, mode).map((i) => entries[i].username).join('');

  it('keeps pasted order by default', () => expect(names('pasted')).toBe('abcde'));
  it('sorts by expiry; no expiry counts as latest; dead and unchecked go last', () => {
    expect(names('expLatest')).toBe('dacbe');
    expect(names('expSoonest')).toBe('cadbe');
  });
  it('sorts by connections, breaking ties by expiry', () => {
    expect(names('conns')).toBe('cadbe'); // a and d tie on 2: pasted order
    expect(names('connsThenExp')).toBe('cdabe'); // tie broken: d (no expiry) before a
  });
  it('sorts by expiry then connections', () => expect(names('expThenConns')).toBe('dacbe'));
});

describe('isExpired', () => {
  const now = 1800000000 * 1000;
  it('is expired when the provider says so or the date has passed; not for no-expiry or failures', () => {
    expect(isExpired({ state: 'done', ok: true, status: 'Expired', expDate: null }, now)).toBe(true);
    expect(isExpired({ state: 'done', ok: true, status: 'Active', expDate: 1700000000 }, now)).toBe(true);
    expect(isExpired({ state: 'done', ok: true, status: 'Active', expDate: 1900000000 }, now)).toBe(false);
    expect(isExpired({ state: 'done', ok: true, status: 'Active', expDate: null }, now)).toBe(false);
    expect(isExpired({ state: 'done', ok: false, status: 'Unreachable' }, now)).toBe(false);
    expect(isExpired({ state: 'checking' }, now)).toBe(false);
  });
});

describe('meetsMinDays', () => {
  const now = 1800000000 * 1000;
  const day = 86400;
  const ok = (expDate) => ({ state: 'done', ok: true, status: 'Active', expDate });
  it('passes accounts lasting at least N more days; no expiry passes; dead and unchecked do not', () => {
    expect(meetsMinDays(ok(1800000000 + 60 * day), 50, now)).toBe(true);
    expect(meetsMinDays(ok(1800000000 + 40 * day), 50, now)).toBe(false);
    expect(meetsMinDays(ok(null), 365, now)).toBe(true);
    expect(meetsMinDays({ state: 'done', ok: true, status: 'Expired', expDate: null }, 1, now)).toBe(false);
    expect(meetsMinDays(undefined, 1, now)).toBe(false);
    expect(meetsMinDays(undefined, 0, now)).toBe(true);
  });
});

describe('Hide maxed out', () => {
  const r = (active, max, extra) => ({ state: 'done', ok: true, status: 'Active', activeConnections: active, maxConnections: max, ...extra });
  it('is every connection in use; unreported connections and free ones are not', () => {
    expect([r(1, 1), r(2, 2), r(3, 2), r(0, 1), r(1, 2), r(0, null), r(undefined, 1)].map(isMaxedOut))
      .toEqual([true, true, true, false, false, false, false]);
  });
  it('with the filter on, only working accounts with a free connection pass; off, everything does', () => {
    expect(meetsFreeConnection(r(1, 1), true)).toBe(false);
    expect(meetsFreeConnection(r(0, 1), true)).toBe(true);
    expect(meetsFreeConnection(r(0, 1, { status: 'Expired' }), true)).toBe(false);
    expect(meetsFreeConnection(r(1, 1), false)).toBe(true);
    expect(meetsFreeConnection(undefined, false)).toBe(true);
  });
});

describe('connection filter', () => {
  const entries = ['a', 'b', 'c', 'd', 'e', 'f'].map((u) => acct(`${u}.tv`, u));
  const on = (max) => ({ state: 'done', ok: true, status: 'Active', maxConnections: max });
  const results = {
    [accountKey(entries[0])]: on(5),
    [accountKey(entries[1])]: on(3),
    [accountKey(entries[2])]: on(5),
    [accountKey(entries[3])]: on(null), // Stalker: not reported
    [accountKey(entries[4])]: { state: 'done', ok: true, status: 'Expired', maxConnections: 9 },
    // f: not checked yet
  };
  it('counts the working accounts allowing at least each number of connections, up to the most any allows', () => {
    // a 5, b 3, c 5, d unknown (counts as 0); the expired and unchecked ones aren't counted.
    expect(connectionCounts(entries, results)).toEqual({ max: 5, atLeast: [4, 3, 3, 3, 2, 2] });
  });
  it('0 shows everything; N shows working accounts allowing N or more; unknown is left out', () => {
    expect(meetsMinConnections(results[accountKey(entries[1])], 0)).toBe(true);
    expect(meetsMinConnections(undefined, 0)).toBe(true);
    expect(entries.map((e) => meetsMinConnections(results[accountKey(e)], 3))).toEqual([true, true, true, false, false, false]);
    expect(entries.map((e) => meetsMinConnections(results[accountKey(e)], 4))).toEqual([true, false, true, false, false, false]);
  });
});
