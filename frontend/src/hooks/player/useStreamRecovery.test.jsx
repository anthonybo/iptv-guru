// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, cleanup } from '@testing-library/react';
import useStreamRecovery from './useStreamRecovery';

// When a stuck stream retries, reloads, restarts or gives up. Every scenario runs on a fake clock and
// writes down each step with its time; the snapshots hold the full timeline, the asserts the decisions.

const T0 = new Date('2026-01-10T12:00:00Z').getTime();
const ref = (current) => ({ current });

const fakeVideo = (over = {}) => {
  const v = { paused: false, ended: false, currentTime: 10, ahead: 0, ...over };
  v.buffered = {
    get length() { return v.ahead > 0 ? 1 : 0; },
    start: () => 0,
    end: () => v.currentTime + v.ahead
  };
  return v;
};

function setup(props = {}, { video = null, player = null } = {}) {
  const trace = [];
  const note = (...line) => trace.push(`${((Date.now() - T0) / 1000).toFixed(2)}s ${line.map(String).join(' ')}`);
  const ctx = { channel: 'ch1' };
  const all = {
    theatreMode: false,
    skipRecovery: false,
    shouldUseResilientProxy: false,
    playbackMethod: 'mpegts-player',
    log: (level, message) => note(`[${level}]`, message),
    cleanupPlayer: () => note('CLEANUP'),
    reinitialize: (method) => note('REINIT', method),
    getChannelId: () => ctx.channel,
    setError: (e) => note('ERROR', e),
    setLoading: (l) => note('LOADING', l),
    setRecoveryStatus: (s) => { if (typeof s !== 'function') note('STATUS', s); },
    videoElementRef: ref(video),
    playerInstanceRef: ref(player && {
      unload: () => { note('UNLOAD'); player.onUnload?.(); },
      load: () => note('LOAD'),
      play: () => { note('PLAY'); return Promise.reject(new Error('blocked')); }
    }),
    currentChannelIdRef: ref('ch1'),
    lastPlayingTimeRef: ref(T0),
    lastKnownCurrentTimeRef: ref(video ? video.currentTime : 0),
    healthCheckIntervalRef: ref(null),
    stallTimerRef: ref(null),
    isInitializingRef: ref(true),
    onStreamDead: (reason) => note('DEAD', JSON.stringify(reason)),
    onStreamError: () => note('STREAM_ERROR'),
    ...props
  };
  const { result, rerender } = renderHook(() => useStreamRecovery(all));
  return { r: result.current, result, rerender, trace, ctx, all, video };
}

const run = (seconds) => vi.advanceTimersByTime(seconds * 1000);
const has = (trace, text) => trace.filter((l) => l.includes(text));
const at = (trace, text) => has(trace, text).map((l) => parseFloat(l));

beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
  window.iptvRecoveryQueue = {
    lastRecoveryTime: 0, activeRecoveries: 0, maxConcurrentRecoveries: 2, pendingRecoveries: [],
    maxPendingRecoveries: 10, globalRecoveryCount: 0, globalRecoveryWindowStart: 0, globalPaused: false
  };
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); delete window.iptvRecoveryQueue; });

describe('full recovery', () => {
  it('single view, the player never starts: spaced retries, then gives up', () => {
    const s = setup();
    s.r.attemptRecovery('boom');
    run(300);
    // first retry after 0.5 s, then a 10 s wait for the player plus 1, 2, 3, 5 s
    expect(at(s.trace, 'REINIT').slice(0, 6)).toEqual([0.5, 11.5, 23.5, 36.5, 51.5, 69.5]);
    expect(has(s.trace, 'DEAD')).toHaveLength(1);
    expect(s.trace).toMatchSnapshot();
  });

  it('theatre mode, the player never starts: slower retries and a 15 s wait', () => {
    const s = setup({ theatreMode: true });
    s.r.attemptRecovery('boom');
    run(400);
    expect(at(s.trace, 'REINIT').slice(0, 3)).toEqual([1, 18, 36]);
    expect(has(s.trace, 'DEAD')).toHaveLength(1);
    expect(s.trace).toMatchSnapshot();
    expect(window.iptvRecoveryQueue).toMatchSnapshot();
  });

  it('goes through six retries and three fresh starts when retries fail fast', () => {
    const s = setup();
    for (let i = 0; i < 12; i++) {
      s.r.recoveryTimestampsRef.current = []; // keep the "chronically unstable" guard out of the way
      s.r.isRecoveringRef.current = false;
      s.r.attemptRecovery('err');
      run(9);
      clearTimeout(s.r.recoveryTimeoutRef.current);
    }
    expect(has(s.trace, 'STATUS Reconnecting')).toHaveLength(11);
    expect(has(s.trace, 'STATUS Fresh restart (1/3)')).toHaveLength(2);
    expect(s.trace).toMatchSnapshot();
  });

  it('starts fresh after the retries are used up, waiting 5 s, and stops at three', () => {
    const s = setup();
    s.r.lastErrorTimeRef.current = T0;
    s.r.retryCountRef.current = 6;
    s.r.freshStartCountRef.current = 2;
    s.r.attemptRecovery('err');
    run(5);
    expect(s.trace).toContain('0.00s STATUS Fresh restart (3/3)...');
    expect(at(s.trace, 'REINIT')).toEqual([5]);
    expect(s.all.isInitializingRef.current).toBe(false);
    run(15);
    expect(s.trace).toContain('20.00s DEAD "fresh_start_exhausted"');
    expect(s.trace).toMatchSnapshot();
  });

  it('gives up at once when both budgets are spent', () => {
    const s = setup();
    s.r.lastErrorTimeRef.current = T0;
    s.r.retryCountRef.current = 6;
    s.r.freshStartCountRef.current = 3;
    s.r.attemptRecovery();
    expect(s.trace).toEqual([
      '0.00s [error] Stream failed after 6 retries and 3 fresh starts',
      '0.00s ERROR Stream unavailable. Please try another channel or refresh the page.',
      '0.00s STATUS null', '0.00s [info] Notifying parent: stream dead (reason: )', '0.00s DEAD ""'
    ]);
    expect(s.r.isRecoveringRef.current).toBe(false);
  });

  it('caps the total attempts at 20, or 10 in theatre mode', () => {
    for (const [theatreMode, max] of [[false, 20], [true, 10]]) {
      const s = setup({ theatreMode });
      s.r.totalRecoveryAttemptsRef.current = max - 1;
      s.r.lastErrorTimeRef.current = Date.now();
      s.r.attemptRecovery();
      expect(has(s.trace, 'STATUS Reconnecting (1/6)')).toHaveLength(1);
      s.r.attemptRecovery();
      expect(has(s.trace, `Maximum total recovery attempts (${max}) exceeded`)).toHaveLength(1);
      expect(has(s.trace, 'DEAD')).toHaveLength(1);
    }
  });

  it('calls a stream unstable at the 7th recovery in 60 s, the 5th in 30 s in theatre mode', () => {
    for (const [theatreMode, allowed] of [[false, 6], [true, 4]]) {
      const s = setup({ theatreMode });
      for (let i = 0; i < allowed; i++) expect(s.r.isStreamChronicallyUnstable()).toBe(false);
      expect(s.r.isStreamChronicallyUnstable()).toBe(true);
      expect(s.r.streamUnstableRef.current).toBe(true);
      s.r.attemptRecovery();
      expect(has(s.trace, 'marked as unstable')).toHaveLength(1);
      expect(has(s.trace, 'DEAD')).toHaveLength(1);
    }
  });

  it('forgets old recoveries once the window has passed', () => {
    const s = setup();
    for (let i = 0; i < 6; i++) s.r.isStreamChronicallyUnstable();
    run(60);
    expect(s.r.isStreamChronicallyUnstable()).toBe(false);
  });

  it('skips a duplicate while recovering, and resets every counter after 30 quiet seconds', () => {
    const s = setup();
    s.r.attemptRecovery();
    s.r.attemptRecovery();
    expect(has(s.trace, 'already in progress')).toHaveLength(1);
    s.r.isRecoveringRef.current = false;
    Object.assign(s.r.retryCountRef, { current: 5 });
    Object.assign(s.r.freshStartCountRef, { current: 2 });
    Object.assign(s.r.softRecoveryCountRef, { current: 2 });
    vi.setSystemTime(T0 + 30001);
    s.r.attemptRecovery();
    expect(s.r.retryCountRef.current).toBe(1);
    expect(s.r.freshStartCountRef.current).toBe(0);
    expect(s.r.softRecoveryCountRef.current).toBe(0);
    expect(s.r.totalRecoveryAttemptsRef.current).toBe(0);
  });

  it('drops the retry when the channel changes before it fires', () => {
    const s = setup();
    s.r.attemptRecovery();
    s.ctx.channel = 'ch2';
    run(60);
    expect(has(s.trace, 'REINIT')).toHaveLength(0);
    expect(s.trace.at(-1)).toBe('0.50s STATUS null');
    s.r.attemptRecovery();
    expect(s.trace.at(-1)).toContain('Channel changed, skipping recovery');
  });

  it('auto-test mode reports the error and never retries', () => {
    const s = setup({ skipRecovery: true }, { player: {} });
    s.r.attemptRecovery();
    s.r.attemptSoftRecovery();
    run(60);
    expect(has(s.trace, 'STREAM_ERROR')).toHaveLength(2);
    expect(has(s.trace, 'REINIT')).toHaveLength(0);
    expect(has(s.trace, 'UNLOAD')).toHaveLength(0);
  });

  it('a stream the auto-test settled on is retried like any other, by the functions it started with', () => {
    const s = setup({ skipRecovery: true }, { player: {} });
    s.all.skipRecovery = false; // the test ends while it plays
    s.rerender();
    s.r.attemptRecovery();
    run(60);
    expect(has(s.trace, 'STREAM_ERROR')).toHaveLength(0);
    expect(has(s.trace, 'REINIT').length).toBeGreaterThan(0);
  });

  it('tells the parent the stream is dead only once', () => {
    const s = setup();
    s.r.notifyStreamDead('a');
    s.r.notifyStreamDead('b');
    expect(has(s.trace, 'DEAD')).toEqual(['0.00s DEAD "a"']);
    expect(has(s.trace, 'Skipping duplicate')).toHaveLength(1);
  });
});

describe('several tiles at once', () => {
  it('queues a recovery behind one started under 500 ms ago, then runs it', () => {
    const a = setup({ theatreMode: true });
    const b = setup({ theatreMode: true });
    a.r.attemptRecovery();
    b.r.attemptRecovery();
    expect(window.iptvRecoveryQueue.pendingRecoveries).toHaveLength(1);
    expect(has(b.trace, 'STATUS')).toHaveLength(0);
    run(0.75); // 500 ms gap plus half of the 500 ms jitter
    expect(window.iptvRecoveryQueue.pendingRecoveries).toHaveLength(0);
    expect(window.iptvRecoveryQueue.activeRecoveries).toBe(2);
    expect(at(b.trace, 'STATUS Reconnecting (1/6)')).toEqual([0.75]);
  });

  it('drops the attempt when ten are already waiting, for both kinds of recovery', () => {
    const s = setup({ theatreMode: true }, { player: {} });
    window.iptvRecoveryQueue.activeRecoveries = 2;
    window.iptvRecoveryQueue.pendingRecoveries = Array(10).fill(0);
    s.r.attemptRecovery();
    s.r.attemptSoftRecovery();
    expect(has(s.trace, 'Too many pending')).toHaveLength(2);
    expect(s.r.isRecoveringRef.current).toBe(false);
  });

  it('queues a soft recovery the same way', () => {
    const s = setup({ theatreMode: true }, { player: {} });
    window.iptvRecoveryQueue.lastRecoveryTime = T0;
    s.r.attemptSoftRecovery('stall');
    run(3);
    expect(s.trace).toMatchSnapshot();
  });

  it('stops everything after 16 recoveries in 30 s, and while paused', () => {
    window.iptvRecoveryQueue.globalRecoveryWindowStart = T0;
    window.iptvRecoveryQueue.globalRecoveryCount = 16;
    const s = setup({ theatreMode: true });
    s.r.attemptRecovery();
    expect(s.trace).toContain('0.00s ERROR Too many stream failures. Please wait or refresh the page.');
    expect(window.iptvRecoveryQueue.globalPaused).toBe(true);
    const other = setup({ theatreMode: true }, { player: {} });
    other.r.attemptSoftRecovery();
    expect(other.trace).toContain('0.00s ERROR Multiple streams failing. Please wait or refresh the page.');
    expect(has(other.trace, 'DEAD')).toHaveLength(1);
  });

  it('single view ignores the shared pause', () => {
    window.iptvRecoveryQueue.globalPaused = true;
    const s = setup();
    s.r.attemptRecovery();
    expect(has(s.trace, 'STATUS Reconnecting (1/6)')).toHaveLength(1);
  });

  it('clearRecoveryState frees the shared slot only in theatre mode', () => {
    window.iptvRecoveryQueue.activeRecoveries = 2;
    const single = setup();
    single.r.clearRecoveryState(true);
    expect(window.iptvRecoveryQueue.activeRecoveries).toBe(2);
    const wall = setup({ theatreMode: true });
    wall.r.clearRecoveryState();
    expect(window.iptvRecoveryQueue.activeRecoveries).toBe(2);
    wall.r.isRecoveringRef.current = true;
    wall.r.clearRecoveryState();
    expect(window.iptvRecoveryQueue.activeRecoveries).toBe(1);
  });
});

describe('soft recovery', () => {
  for (const theatreMode of [false, true]) {
    it(`reloads the same player three times, then rebuilds it (theatre ${theatreMode})`, () => {
      const s = setup({ theatreMode }, { player: {} });
      s.r.attemptSoftRecovery('stall');
      run(60);
      const first = theatreMode ? 1 : 0.5;
      const gap = theatreMode ? 11 : 8.5;
      expect(at(s.trace, 's LOAD').slice(0, 3)).toEqual([first, first + gap, first + 2 * gap]);
      expect(at(s.trace, 'REINIT')[0]).toBeGreaterThan(first + 2 * gap);
      expect(s.trace).toMatchSnapshot();
    });
  }

  it('with no player goes straight to full recovery', () => {
    const s = setup();
    s.r.attemptSoftRecovery('stall');
    expect(has(s.trace, 'falling back to full recovery')).toHaveLength(1);
    expect(has(s.trace, 'STATUS Reconnecting (1/6)')).toHaveLength(1);
  });

  it('rebuilds when the player is destroyed before the reload, or when unload throws', () => {
    const gone = setup({}, { player: {} });
    gone.r.attemptSoftRecovery('stall');
    gone.all.playerInstanceRef.current = null;
    run(1);
    expect(has(gone.trace, 'destroyed during soft recovery')).toHaveLength(1);
    expect(at(gone.trace, 'REINIT')).toEqual([1]);

    const broken = setup({}, { player: { onUnload: () => { throw new Error('nope'); } } });
    broken.r.attemptSoftRecovery('stall');
    expect(has(broken.trace, 'Soft recovery failed with exception')).toHaveLength(1);
    expect(has(broken.trace, 'STATUS Reconnecting (1/6)')).toHaveLength(1);
  });

  it('stops when the channel changes before the reload', () => {
    const s = setup({}, { player: {} });
    s.r.attemptSoftRecovery('stall');
    s.ctx.channel = 'ch2';
    run(20);
    expect(has(s.trace, 's LOAD')).toHaveLength(0);
    expect(s.trace.at(-1)).toBe('0.50s STATUS null');
  });
});

describe('health check', () => {
  const frozen = (props, ahead, seconds, player = {}) => {
    const s = setup(props, { video: fakeVideo({ ahead }), player });
    s.r.startHealthCheck();
    run(seconds);
    return s;
  };

  for (const theatreMode of [false, true]) for (const shouldUseResilientProxy of [false, true]) for (const ahead of [0, 5]) {
    it(`frozen picture: theatre ${theatreMode}, resilient ${shouldUseResilientProxy}, ${ahead} s buffered`, () => {
      // A nudge moves the playhead, so undo it each second: the picture stays where it is.
      const s = setup({ theatreMode, shouldUseResilientProxy }, { video: fakeVideo({ ahead }), player: {} });
      s.r.startHealthCheck();
      for (let i = 0; i < 40; i++) { run(1); s.video.currentTime = 10; }
      expect(s.trace).toMatchSnapshot();
      if (ahead === 0) expect(at(s.trace, 'DEAD "buffer_drained"')).toEqual([9]);
      else if (shouldUseResilientProxy) expect(at(s.trace, 'DEAD "stale"')).toEqual([15]);
      else expect(at(s.trace, 'UNLOAD')[0]).toBe(9);
    });
  }

  it('nudges only when there is picture ahead, by 0.1 s from 4 s of freeze', () => {
    const s = frozen({}, 5, 6);
    expect(s.video.currentTime).toBeCloseTo(10.1);
    expect(has(s.trace, 'nudge 1/2')).toHaveLength(1);
    expect(has(frozen({}, 0, 6).trace, 'nudge')).toHaveLength(0);
    expect(has(frozen({}, 0.1, 6).trace, 'nudge')).toHaveLength(0);
  });

  it('leaves a paused video alone', () => {
    const s = setup({}, { video: fakeVideo({ paused: true }), player: {} });
    s.r.startHealthCheck();
    run(120);
    expect(s.trace).toHaveLength(1);
  });

  it('an ended stream: asks for another copy through the proxy, reloads otherwise', () => {
    const proxied = setup({ shouldUseResilientProxy: true }, { video: fakeVideo({ ended: true }), player: {} });
    proxied.r.startHealthCheck();
    run(3);
    expect(proxied.trace).toContain('3.00s ERROR Stream ended. Finding alternative...');
    expect(proxied.trace).toContain('3.00s DEAD "ended"');
    vi.setSystemTime(T0);
    const direct = setup({}, { video: fakeVideo({ ended: true }), player: {} });
    direct.r.startHealthCheck();
    run(3);
    expect(at(direct.trace, 'UNLOAD')).toEqual([3]);
    expect(has(direct.trace, 'DEAD')).toHaveLength(0);
  });

  it('a moving picture clears the recovery and gives the next freeze a full quota', () => {
    const s = setup({}, { video: fakeVideo({ ahead: 5 }), player: {} });
    s.r.isRecoveringRef.current = true;
    s.r.recoveryTimeoutRef.current = setTimeout(() => s.trace.push('late timeout'), 5000);
    s.r.startHealthCheck();
    s.video.currentTime = 12;
    run(3);
    expect(s.r.isRecoveringRef.current).toBe(false);
    expect(s.r.recoveryTimeoutRef.current).toBe(null);
    expect(s.all.lastKnownCurrentTimeRef.current).toBe(12);
    expect(s.all.lastPlayingTimeRef.current).toBe(T0 + 3000);
    run(6);
    expect(s.trace).toMatchSnapshot();
    expect(s.trace).not.toContain('late timeout');
  });

  it('stops on a channel change, and starting again replaces the old timer', () => {
    const s = setup({}, { video: fakeVideo(), player: {} });
    s.r.startHealthCheck();
    s.r.startHealthCheck();
    expect(vi.getTimerCount()).toBe(1);
    s.ctx.channel = 'ch2';
    run(3);
    expect(vi.getTimerCount()).toBe(0);
    expect(s.all.healthCheckIntervalRef.current).toBe(null);
  });

  it('notes a paused timer instead of a frozen stream', () => {
    const s = setup({}, { video: fakeVideo({ paused: true }) });
    s.r.startHealthCheck();
    run(3);
    vi.setSystemTime(T0 + 60000);
    run(3);
    expect(has(s.trace, 'likely tab-background throttling')).toHaveLength(1);
  });
});

it('keeps the same refs across renders and exposes every one the player uses', () => {
  const s = setup();
  const before = s.result.current;
  s.rerender();
  const after = s.result.current;
  expect(Object.keys(after)).toEqual([
    'attemptRecovery', 'attemptSoftRecovery', 'clearRecoveryState', 'startHealthCheck', 'notifyStreamDead',
    'isStreamChronicallyUnstable', 'retryCountRef', 'retryTimerRef', 'lastErrorTimeRef', 'freshStartCountRef',
    'isRecoveringRef', 'recoveryTimeoutRef', 'hasCalledOnStreamDeadRef', 'totalRecoveryAttemptsRef',
    'recoveryTimestampsRef', 'streamUnstableRef', 'softRecoveryCountRef', 'failureCountRef'
  ]);
  for (const k of Object.keys(after)) if (k.endsWith('Ref')) expect(after[k]).toBe(before[k]);
});
