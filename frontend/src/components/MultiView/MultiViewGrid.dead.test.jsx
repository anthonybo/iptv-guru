// @vitest-environment jsdom
import React from 'react';
import { render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const players = vi.hoisted(() => []);
vi.mock('../../IPTVPlayer', () => ({ default: (props) => { players.push(props); return null; } }));
import MultiViewGrid from './MultiViewGrid';

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => vi.unstubAllGlobals());

it('passes on why a tile died: without it, a slow computer got good channels replaced', () => {
  const tile = { id: 'xtream_1', sourceId: 5, name: 'US | Reelz' };
  const onStreamDead = vi.fn();
  const noop = () => {};
  render(<MultiViewGrid
    sessionId="s" streams={[tile]} loadingStreams={false} mutedStreams={new Set()} streamVolumes={{}} streamQualities={{}}
    findingAlternativeFor={new Set()} layout={{ columns: 1, rows: 1 }} layoutMode="auto" favorites={[]}
    onStreamDead={onStreamDead} onFindAlternative={noop} onRefresh={noop} onRemove={noop} onToggleMute={noop} onVolumeChange={noop}
    onQualityDetected={noop} onReorder={noop} setStreams={noop} />);
  expect(players.length).toBeGreaterThan(0);
  players.at(-1).onStreamDead('local_stall');
  expect(onStreamDead).toHaveBeenCalledWith(tile, 'local_stall');
});
