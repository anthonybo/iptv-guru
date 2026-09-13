import { describe, it, expect } from 'vitest';
import { getSourceBucket } from './utils';

const DAY = 24 * 60 * 60 * 1000;
const expIn = (days) => String(Math.round((Date.now() + days * DAY) / 1000));
const freshTest = (status) => ({ status, testedAt: Date.now() });
const staleTest = (status) => ({ status, testedAt: Date.now() - 60 * 60 * 1000 });

describe('getSourceBucket', () => {
  it('sends a healthy source to working', () => {
    expect(getSourceBucket({ last_refresh_status: 'success', exp_date: expIn(30) })).toBe('working');
  });

  it('sends an errored source to failing', () => {
    expect(getSourceBucket({ last_refresh_status: 'error', exp_date: expIn(30) })).toBe('failing');
  });

  it('sends a rate-limited source to throttled', () => {
    expect(getSourceBucket({ last_refresh_status: 'rate_limited', exp_date: expIn(30) })).toBe('throttled');
  });

  // Expiry outranks everything — it is the reason the source fails.
  it('puts an expired source in expired even when it is also failing', () => {
    expect(getSourceBucket({ last_refresh_status: 'error', exp_date: expIn(-5) })).toBe('expired');
  });

  it('puts an expired source in expired even when it is also throttled', () => {
    expect(getSourceBucket({ last_refresh_status: 'rate_limited', exp_date: expIn(-5) })).toBe('expired');
  });

  it('puts an expired source in expired even when it still refreshes fine', () => {
    expect(getSourceBucket({ last_refresh_status: 'success', exp_date: expIn(-1) })).toBe('expired');
  });

  it('treats a source with no expiry date (stalker/m3u) by health alone', () => {
    expect(getSourceBucket({ last_refresh_status: 'success', exp_date: null })).toBe('working');
    expect(getSourceBucket({ last_refresh_status: 'success', exp_date: 'null' })).toBe('working');
  });

  // The behaviour the user asked about: does a retest move a row?
  describe('retesting', () => {
    it('moves a failing source to working when a fresh test passes', () => {
      const src = { last_refresh_status: 'error', failure_count: 2, exp_date: expIn(30) };
      expect(getSourceBucket(src)).toBe('failing');
      expect(getSourceBucket(src, freshTest('passed'))).toBe('working');
    });

    it('keeps a failing source in failing when the test also fails', () => {
      const src = { last_refresh_status: 'error', exp_date: expIn(30) };
      expect(getSourceBucket(src, freshTest('failed'))).toBe('failing');
    });

    // Partial = some streams work. That is not something to fix, so it sits
    // with Working even though the row dot stays amber.
    it('moves a failing source to working on a fresh partial pass', () => {
      const src = { last_refresh_status: 'error', exp_date: expIn(30) };
      expect(getSourceBucket(src)).toBe('failing');
      expect(getSourceBucket(src, freshTest('partial'))).toBe('working');
    });

    it('ignores a stale partial', () => {
      const src = { last_refresh_status: 'error', exp_date: expIn(30) };
      expect(getSourceBucket(src, staleTest('partial'))).toBe('failing');
    });

    it('leaves a failed retest in failing', () => {
      const src = { last_refresh_status: 'success', exp_date: expIn(30) };
      expect(getSourceBucket(src, freshTest('failed'))).toBe('failing');
    });

    it('ignores a stale passing test', () => {
      const src = { last_refresh_status: 'error', failure_count: 3, exp_date: expIn(30) };
      expect(getSourceBucket(src, staleTest('passed'))).toBe('failing');
    });

    // A stream test cannot clear a refresh-endpoint throttle.
    it('keeps a throttled source in throttled even when a fresh test passes', () => {
      const src = { last_refresh_status: 'rate_limited', exp_date: expIn(30) };
      expect(getSourceBucket(src, freshTest('passed'))).toBe('throttled');
    });

    it('moves a throttled source to working once a refresh succeeds', () => {
      const throttled = { last_refresh_status: 'rate_limited', exp_date: expIn(30) };
      expect(getSourceBucket(throttled)).toBe('throttled');
      const refreshed = { ...throttled, last_refresh_status: 'success', failure_count: 0 };
      expect(getSourceBucket(refreshed)).toBe('working');
    });

    it('keeps an expired source in expired even when a fresh test passes', () => {
      const src = { last_refresh_status: 'success', exp_date: expIn(-3) };
      expect(getSourceBucket(src, freshTest('passed'))).toBe('expired');
    });
  });

  it('partitions a mixed list with no source counted twice', () => {
    const list = [
      { id: 1, last_refresh_status: 'success',      exp_date: expIn(30) },
      { id: 2, last_refresh_status: 'error',        exp_date: expIn(30) },
      { id: 3, last_refresh_status: 'rate_limited', exp_date: expIn(30) },
      { id: 4, last_refresh_status: 'error',        exp_date: expIn(-5) },
      { id: 5, last_refresh_status: 'success',      exp_date: null },
    ];
    const counts = list.reduce((acc, s) => {
      const b = getSourceBucket(s);
      acc[b] = (acc[b] || 0) + 1;
      return acc;
    }, {});
    expect(counts).toEqual({ working: 2, failing: 1, throttled: 1, expired: 1 });
    expect(Object.values(counts).reduce((a, b) => a + b, 0)).toBe(list.length);
  });
});
