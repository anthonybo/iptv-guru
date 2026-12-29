// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AllGamesModal from './AllGamesModal';

const LIVE = { event_id: 'l', sport_type: 'baseball', league_name: 'MLB', away_team: 'Texas Rangers', home_team: 'Los Angeles Angels', away_score: 2, home_score: 0, is_live: true, game_clock: 'Top 3rd', broadcasts: ['ESPN', 'FS1'] };
const SOON = { event_id: 's', sport_type: 'basketball', league_name: "NCAA Men's Basketball", away_team: 'Duke', home_team: 'UNC', event_start: '2026-12-28T20:30:00', broadcasts: [], aiBroadcasts: ['ACC Network'] };
const DONE = { event_id: 'f', sport_type: 'soccer', league_name: 'UEFA Champions League', away_team: 'Arsenal', home_team: 'Real Madrid', away_score: 1, home_score: 3, status_type: 'STATUS_FULL_TIME' };
const OPEN = { event_id: 't', sport_type: 'tennis', league_name: 'Some Very Long Regional Trophy', away_team: 'Unknown', home_team: 'TBD', event_name: 'Roland Garros', event_start: '2026-12-28T21:00:00' };

let reply, props;
beforeEach(() => {
  localStorage.setItem('auth_token', 'tok');
  reply = { success: true, events: [LIVE, SOON, DONE, OPEN], aiEnabled: true };
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(reply), { status: reply.status || 200 })));
  props = { isOpen: true, onPick: vi.fn(), onPickBroadcaster: vi.fn(), onAfterPick: vi.fn(), onStatusChange: vi.fn() };
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { cleanup(); localStorage.clear(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const mount = async (extra) => {
  const view = render(<AllGamesModal {...props} {...extra} />);
  await act(async () => {});
  return view;
};
const rows = () => [...document.querySelectorAll('li.group')];
const row = (text) => rows().find((r) => r.textContent.includes(text));
const button = (el, name) => within(el).getByRole('button', { name });
const filter = (name) => screen.getAllByRole('button').find((b) => b.textContent.startsWith(name));

describe('the slate', () => {
  it('asks for today and shows every game with its league, state, score and carriers', async () => {
    await mount();
    const d = new Date(), today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    expect(fetch.mock.calls).toEqual([[`/api/live-events/today?date=${today}`, { headers: { Authorization: 'Bearer tok' } }]]);
    expect(rows()).toHaveLength(4);
    expect(row('Rangers').textContent).toContain('BASEBALLMLBTop 3rd');
    expect(row('Rangers').textContent).toContain('Los Angeles Angels0ESPNFS1');
    expect(row('Duke').textContent).toContain('BASKETBALLNCAA');
    expect(row('Duke').textContent).toContain('✦ AIACC Network');
    expect(row('Duke').textContent).toMatch(/8:30.PM/);
    expect(row('Arsenal').textContent).toContain('SOCCERUCLFINAL');
    expect(row('Arsenal').textContent).toContain('No broadcaster data');
    expect(screen.getByText('✦ AI MATCHING ON')).toBeTruthy();
    expect(['ALL', 'LIVE', 'SCHEDULED', 'FINAL'].map((n) => filter(n).textContent)).toEqual(['ALL4', 'LIVE1', 'SCHEDULED2', 'FINAL1']);
    expect(props.onStatusChange.mock.calls.map((c) => c[0].text)).toEqual(expect.arrayContaining(['Loading slate…', '1 live · 4 today']));
  });

  it('shows an event without teams under its own name, once', async () => {
    await mount();
    const r = row('Roland Garros');
    expect(r.textContent).not.toContain('Unknown');
    expect(r.querySelectorAll('[title="Roland Garros"]')).toHaveLength(1);
    expect(r.textContent).toContain('SOME VERY LON…');
  });

  it('dims the loser of a finished game', async () => {
    await mount();
    const r = row('Arsenal');
    expect(within(r).getByText('Arsenal').style.color).toBe('rgb(148, 163, 184)');
    expect(within(r).getByText('Real Madrid').style.fontWeight).toBe('700');
  });

  it('filters by state, sport and words in any order', async () => {
    await mount();
    fireEvent.click(filter('LIVE'));
    expect(rows()).toHaveLength(1);
    fireEvent.click(filter('ALL'));
    fireEvent.click(screen.getByRole('button', { name: 'soccer' }));
    expect(rows().map((r) => r.textContent.includes('Arsenal'))).toEqual([true]);
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    const box = screen.getByPlaceholderText(/Team, league/);
    fireEvent.change(box, { target: { value: 'angels RANGERS' } });
    expect(rows()).toHaveLength(1);
    fireEvent.change(box, { target: { value: 'fs1' } });
    expect(rows()).toHaveLength(1);
    fireEvent.change(box, { target: { value: 'rangers duke' } });
    expect(screen.getByText('NO MATCHES')).toBeTruthy();
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(rows()).toHaveLength(4);
  });

  it('REFRESH updates the scores first, then reads the slate again even if that failed', async () => {
    await mount();
    fetch.mockRejectedValueOnce(new Error('down'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    reply = { success: true, events: [] };
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /REFRESH/ })); });
    expect(fetch.mock.calls[1]).toEqual(['/api/live-events/refresh-scores', { method: 'POST', headers: { Authorization: 'Bearer tok' } }]);
    expect(fetch.mock.calls[2][0]).toContain('/today?date=');
    expect(screen.getByText('NO GAMES TODAY')).toBeTruthy();
  });

  it('says what went wrong', async () => {
    reply = { success: false, error: 'boom', status: 500 };
    await mount();
    expect(screen.getByText('boom')).toBeTruthy();
    expect(props.onStatusChange).toHaveBeenLastCalledWith({ kind: 'error', text: 'Error' });
    cleanup(); localStorage.clear(); fetch.mockClear();
    await mount();
    expect(screen.getByText('Authentication required')).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('renders nothing while closed', async () => {
    const { container } = await mount({ isOpen: false });
    expect(container.innerHTML).toBe('');
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('Play', () => {
  it('follows the search, then minimizes when a stream was added', async () => {
    let finish;
    props.onPick.mockImplementation(() => new Promise((r) => { finish = r; }));
    await mount();
    fireEvent.click(button(row('Rangers'), 'PLAY'));
    const [event, signal, progress] = props.onPick.mock.calls[0];
    expect(event).toEqual(LIVE);
    expect(signal.aborted).toBe(false);
    expect(button(row('Duke'), 'PLAY').disabled).toBe(true);
    expect(button(row('Duke'), 'ACC Network').disabled).toBe(true);
    expect(screen.getByRole('status').textContent).toBe('Starting search.');
    act(() => progress({ phase: 'start', maxBatches: 4, epgFirst: true }));
    expect(screen.getByRole('status').textContent).toBe('Checking the TV guide.');
    act(() => progress({ phase: 'querying', batch: 2, tested: 3 }));
    expect(screen.getByRole('status').textContent).toBe('Finding channels, batch 2 of 4.');
    act(() => progress({ phase: 'fetched', batch: 2 }));
    act(() => progress({ phase: 'probing', batch: 2, names: ['FEED A', 'FEED B'], position: 1, total: 4, tested: 3 }));
    expect(screen.getByRole('status').textContent).toBe('Testing streams, batch 2 of 4.');
    expect(row('Rangers').textContent).toContain('Testing nowFEED A  +1 more');
    expect(row('Rangers').textContent).toContain('BATCH 2/43 STREAMS TESTED');
    await act(async () => finish({ success: true, channelName: ' Kings feed ', quality: 720, tested: 5 }));
    expect(screen.getByRole('status').textContent).toBe('Found  Kings feed . 5 streams tested.');
    expect(row('Rangers').textContent).toContain('STREAM FOUNDKings feed  ·  720p');
    expect(props.onAfterPick).toHaveBeenCalledTimes(1);
  });

  it('keeps a failure on screen to retry or dismiss', async () => {
    props.onPick.mockResolvedValue({ success: false, message: 'Nothing carried it' });
    await mount();
    await act(async () => { fireEvent.click(button(row('Rangers'), 'PLAY')); });
    expect(row('Rangers').textContent).toContain('NO WORKING STREAMNothing carried it');
    expect(props.onAfterPick).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(button(row('Rangers'), 'SEARCH AGAIN')); });
    expect(props.onPick).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByLabelText('Dismiss search result'));
    expect(row('Rangers').textContent).not.toContain('NO WORKING STREAM');
  });

  it('Cancel stops the search', async () => {
    props.onPick.mockImplementation((e, signal) => new Promise((r) => signal.addEventListener('abort', () => r({ success: false, cancelled: true }))));
    await mount();
    fireEvent.click(button(row('Rangers'), 'PLAY'));
    await act(async () => { fireEvent.click(button(row('Rangers'), 'CANCEL')); });
    expect(row('Rangers').textContent).toContain('SEARCH CANCELLED');
    expect(button(row('Rangers'), 'PLAY').disabled).toBe(false);
  });

  it('counts the seconds', async () => {
    vi.useFakeTimers();
    props.onPick.mockImplementation(() => new Promise(() => {}));
    await mount();
    fireEvent.click(button(row('Rangers'), 'PLAY'));
    act(() => vi.advanceTimersByTime(65000));
    expect(screen.getByLabelText('1:05 elapsed')).toBeTruthy();
  });

  it('a carrier chip looks for that channel, with its own cancel', async () => {
    let finish;
    props.onPickBroadcaster.mockImplementation(() => new Promise((r) => { finish = r; }));
    await mount();
    fireEvent.click(button(row('Rangers'), 'ESPN'));
    expect(props.onPickBroadcaster).toHaveBeenCalledWith('ESPN', expect.any(AbortSignal));
    expect(button(row('Rangers'), 'FS1').disabled).toBe(true);
    fireEvent.click(within(row('Rangers')).getByTitle('Cancel this search'));
    expect(props.onPickBroadcaster.mock.calls[0][1].aborted).toBe(true);
    await act(async () => finish(false));
    await act(async () => { fireEvent.click(button(row('Duke'), 'ACC Network')); });
    expect(props.onPickBroadcaster).toHaveBeenLastCalledWith('ACC Network', expect.any(AbortSignal));
    expect(props.onPick).not.toHaveBeenCalled();
  });
});
