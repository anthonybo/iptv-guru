// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const stats = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../../../services/sourceStatsService', () => ({ default: stats }));

// eslint-disable-next-line import/first
import ServerLine from './ServerLine';
// eslint-disable-next-line import/first
import HealthMap from './HealthMap';
// eslint-disable-next-line import/first
import ServerSplit from './ServerSplit';
// eslint-disable-next-line import/first
import ViewSwitch, { readView, saveView } from './ViewSwitch';

const src = (id, over = {}) => ({ id, type: 'xtream', url: 'http://x.tv', username: `u${id}`, channel_count: 1000, last_refresh_status: 'success', ...over });
const group = (key, sources) => ({ key, domain: key, type: 'xtream', sources });
const GROUPS = [
  group('big.tv', [src(1), src(2), src(3)]),
  group('broken.tv', [src(4, { last_refresh_status: 'error' })]),
  group('mixed.tv', [src(5), src(6, { last_refresh_status: 'error' })]),
];
const lineProps = (g) => ({ group: g, sources: g.sources, refreshStatus: {}, testResults: {}, collapsed: true, onToggle: vi.fn(), testProgress: { done: 0, total: 0 } });

describe('My IPTV Sources views', () => {
  beforeEach(() => {
    localStorage.clear();
    stats.get.mockReset().mockResolvedValue({ stats: [
      { id: 1, counted: true, uhdChannels: 0, score: 70 }, { id: 2, counted: true, uhdChannels: 0, score: 84 },
      { id: 4, counted: true, uhdChannels: 900, score: null }, { id: 5, counted: true, uhdChannels: 10, score: 60 },
    ] });
  });
  afterEach(cleanup);

  it('a server line says plainly how its accounts are doing, and opens on click or Enter', () => {
    const p = lineProps(GROUPS[0]);
    const { rerender } = render(<ServerLine {...p} />);
    expect(screen.getByText('All 3 work')).toBeTruthy();
    const line = screen.getByRole('button', { expanded: false });
    fireEvent.click(line);
    fireEvent.keyDown(line, { key: 'Enter' });
    expect(p.onToggle).toHaveBeenCalledTimes(2);
    rerender(<ServerLine {...lineProps(GROUPS[2])} />);
    expect(screen.getByText('1 needs you')).toBeTruthy();
    rerender(<ServerLine {...lineProps(GROUPS[1])} />);
    expect(screen.getByText('Not working')).toBeTruthy();
  });

  it("a server line's buttons act without opening it", () => {
    const p = { ...lineProps(GROUPS[0]), onTestAll: vi.fn(), onRefreshAll: vi.fn() };
    render(<ServerLine {...p} />);
    fireEvent.click(screen.getByRole('button', { name: 'Test streams for all 3' }));
    fireEvent.click(screen.getByRole('button', { name: 'Refresh all 3 on big.tv' }));
    expect(p.onTestAll).toHaveBeenCalled();
    expect(p.onRefreshAll).toHaveBeenCalled();
    expect(p.onToggle).not.toHaveBeenCalled();
  });

  it('the map sizes by what you choose (remembered) and opens the clicked server below it', async () => {
    render(<HealthMap groups={GROUPS} refreshStatus={{}} testResults={{}} renderSelected={(g) => <div>card for {g.domain}</div>} />);
    const tile = (name) => screen.getByRole('button', { name: new RegExp(`^${name.replace('.', '\\.')}`) });
    expect(tile('big.tv').style.gridColumn).toBe('span 4'); // most accounts
    fireEvent.click(screen.getByRole('button', { name: '4K channels' }));
    await waitFor(() => expect(tile('broken.tv').style.gridColumn).toBe('span 4'));
    expect(tile('big.tv').style.gridColumn).toBe('span 1'); // no 4K
    expect(localStorage.getItem('myiptv:map-measure:v1')).toBe('uhd');
    fireEvent.click(screen.getByRole('button', { name: 'Smart' }));
    expect(within(tile('big.tv')).getByText('best 84')).toBeTruthy(); // its best account, not a sum
    fireEvent.click(tile('mixed.tv'));
    expect(screen.getByText('card for mixed.tv')).toBeTruthy();
  });

  it('movies: a server none of whose accounts are counted yet says so instead of showing 0', async () => {
    stats.get.mockResolvedValue({ stats: [
      // 1: shows stored, movies not (a failed movie download): its 0 movies is not a real 0
      { id: 1, counted: true, movies: 0, series: 900, moviesCounted: false, seriesCounted: true, vodCounted: false },
      { id: 2, counted: true, movies: 0, moviesCounted: false, seriesCounted: false, vodCounted: false },
      { id: 3, counted: true, movies: 0, moviesCounted: false, seriesCounted: false, vodCounted: false },
      { id: 4, counted: true, movies: 0, moviesCounted: null, seriesCounted: null, vodCounted: null }, // not working: never counted, not "waiting"
      { id: 5, counted: true, movies: 12000, moviesCounted: true, seriesCounted: true, vodCounted: true },
      { id: 6, counted: true, movies: 0, moviesCounted: false, seriesCounted: false, vodCounted: false },
    ] });
    render(<HealthMap groups={GROUPS} refreshStatus={{}} testResults={{}} renderSelected={() => null} />);
    fireEvent.click(screen.getByRole('button', { name: 'Movies' }));
    const tile = (name) => screen.getByRole('button', { name: new RegExp(`^${name.replace('.', '\\.')}`) });
    await waitFor(() => expect(within(tile('big.tv')).getByText('not counted')).toBeTruthy());
    expect(within(tile('mixed.tv')).getByText('12k')).toBeTruthy(); // one counted account is enough
    expect(screen.getByText(/still being counted for 4 working accounts/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'TV shows' }));
    await waitFor(() => expect(within(tile('big.tv')).getByText('900')).toBeTruthy()); // its shows are known
  });

  it('split: picks the first server, filters by name or login, and "Need you" keeps only servers with failures', () => {
    render(<ServerSplit groups={GROUPS} refreshStatus={{}} testResults={{}} renderSelected={(g) => <div>card for {g.domain}</div>} />);
    expect(screen.getByText('card for big.tv')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Need you 2/ }));
    expect(screen.queryByRole('button', { name: /^big\.tv/ })).toBeNull();
    expect(screen.getByText('card for broken.tv')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /All 3/ }));
    fireEvent.change(screen.getByLabelText('Filter servers or logins'), { target: { value: 'u6' } });
    expect(screen.getByText('card for mixed.tv')).toBeTruthy();
  });

  it('the view choice defaults to Servers and is remembered', () => {
    expect(readView()).toBe('servers');
    saveView('map');
    expect(readView()).toBe('map');
    const onChange = vi.fn();
    render(<ViewSwitch value="map" onChange={onChange} />);
    expect(screen.getByRole('button', { name: /Map/ }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: /Split/ }));
    expect(onChange).toHaveBeenCalledWith('split');
  });
});
