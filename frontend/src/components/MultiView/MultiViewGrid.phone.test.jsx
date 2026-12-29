// @vitest-environment jsdom
import React from 'react';
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('../../IPTVPlayer', () => ({ default: () => <i data-testid="player" /> }));
// eslint-disable-next-line import/first
import MultiViewGrid from './MultiViewGrid';

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); delete window.matchMedia; });

const noop = () => {};
const wideTiles = () => {
  const { container, getAllByTestId } = render(<MultiViewGrid
    sessionId="s" streams={[1, 2, 3].map((n) => ({ id: `xtream_${n}`, sourceId: 5, name: `Channel ${n}` }))}
    loadingStreams={false} streamOrder={{}} mutedStreams={new Set()} streamVolumes={{}} streamQualities={{}}
    findingAlternativeFor={new Set()} layout={{ columns: 2, rows: 2 }} layoutMode="auto" favorites={[]}
    onStreamDead={noop} onFindAlternative={noop} onRefresh={noop} onRemove={noop} onToggleMute={noop} onVolumeChange={noop}
    onQualityDetected={noop} onReorder={noop} setStreams={noop} />);
  expect(getAllByTestId('player')).toHaveLength(3);
  return [...container.querySelectorAll('[style]')].filter((e) => e.style.aspectRatio.replace(/\s/g, '') === '16/9').length;
};

it('on a phone every tile is a whole-width 16:9 picture', () => {
  window.matchMedia = (q) => ({ matches: q.includes('639px'), addEventListener() {}, removeEventListener() {} });
  expect(wideTiles()).toBe(3);
});

it('on a wide screen the tiles keep the chosen grid', () => {
  expect(wideTiles()).toBe(0);
});
