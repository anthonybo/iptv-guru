// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { carryCheckResults } from './carryCheckResults';
import useTestResults, { storeTestResults } from './useTestResults';

const portal = (mac) => ({ type: 'stalker', server: 'http://nxtbox.uk:80/c/', mac });
const plays = { stream: 'plays', streamPasses: 4, streamSamples: 5, streamResults: [
  { name: 'BBC One', status: 'passed', resolution: '1080p', responseTime: 1400 },
  { name: 'Sky 4K', status: 'passed', resolution: '2160p', responseTime: 2100, uhd: true },
  { name: 'ITV', status: 'failed', error: 'HTTP 404' },
] };

describe("Bulk Add's stream test carries onto the added account", () => {
  beforeEach(() => localStorage.clear());

  it('matches by type, host and login, and only carries tests that ran', () => {
    const entries = [portal('00:1A:79:00:00:E1'), portal('00:1A:79:00:00:52'), portal('00:1A:79:00:00:4C'),
      { type: 'xtream', server: 'http://iptvgo.cc:8080', username: 'cpryf78', password: 'x' }];
    const checks = {
      '00:1A:79:00:00:E1': plays,
      '00:1A:79:00:00:52': { stream: 'notTested', streamReason: 'all connections in use' },
      '00:1A:79:00:00:4C': { stream: 'noVideo', streamPasses: 0, streamSamples: 5, streamReason: 'HTTP 444' },
      cpryf78: { stream: 'plays', streamPasses: 5, streamSamples: 5 },
    };
    const sources = [
      { id: 11, type: 'stalker', url: 'http://NXTBOX.uk/c', mac_address: '00:1a:79:00:00:e1' },
      { id: 12, type: 'stalker', url: 'http://nxtbox.uk/c', mac_address: '00:1A:79:00:00:52' },
      { id: 13, type: 'stalker', url: 'http://nxtbox.uk:80/c/', mac_address: '00:1A:79:00:00:4C' },
      { id: 14, type: 'xtream', url: 'http://iptvgo.cc:8080', username: 'cpryf78' },
      { id: 15, type: 'xtream', url: 'http://other.host:8080', username: 'cpryf78' },
    ];
    const out = carryCheckResults(entries, (e) => checks[e.mac || e.username], sources);
    expect(Object.keys(out).sort()).toEqual(['11', '13', '14']);
    expect(out[11]).toMatchObject({ status: 'partial', passed: 4, tested: 5 });
    expect(out[11].diagnostics.results[0]).toMatchObject({ channelName: 'BBC One', status: 'passed', responseTime: 1400, uhd: false });
    // Start time and the 4K flag are what Top accounts scores "start time" and "best picture" from.
    expect(out[11].diagnostics.results[1]).toMatchObject({ responseTime: 2100, uhd: true });
    expect(out[13]).toMatchObject({ status: 'failed', passed: 0, tested: 5, error: 'HTTP 444' });
    expect(out[14]).toMatchObject({ status: 'passed', passed: 5, tested: 5 });
  });

  it('an open account list shows them right away, and they are saved for the next visit', () => {
    const { result } = renderHook(() => useTestResults());
    act(() => storeTestResults({ 11: { status: 'passed', passed: 5, tested: 5, testedAt: 1 } }));
    expect(result.current.results[11]).toMatchObject({ status: 'passed' });
    expect(JSON.parse(localStorage.getItem('myiptv:test-results:v1'))[11].passed).toBe(5);
  });
});
