// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const prefs = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }));
vi.mock('../../../../services/uiPrefsService', () => ({ default: prefs }));

// eslint-disable-next-line import/first
import WhyDrawer from '../WhyDrawer';
// eslint-disable-next-line import/first
import { THEMES } from './index';
// eslint-disable-next-line import/first
import { makeGrader } from './grades';

const W = { plays: 30, picture: 15, speed: 10, conns: 15, time: 15, usa: 10, near: 5 };
const acct = (id, host, score, readings) => ({
  id, host, login: `u${id}`, score, known: 100, siblings: 0, type: 'xtream',
  signals: { plays: 1, picture: 1, speed: 0.9, conns: 1, time: 1, usa: 0.8, near: 1 },
  readings: { passed: 5, tested: 5, bestHeight: 1080, medianMs: 1400, maxConnections: 5, daysLeft: 400, usaChannels: 800, city: 'Ashburn', country: 'United States', ...readings },
});
const DATA = {
  top: [acct(1, 'fast.tv', 92, { medianMs: 900, noExpiry: true, daysLeft: null }), acct(2, 'slow.tv', 86, { medianMs: 4100, maxConnections: 10 }), acct(3, 'mac.tv', 79, { maxConnections: null })],
  ranked: 3, leftOut: {}, weights: W,
};
const open = (props = {}) => render(<WhyDrawer data={DATA} n={10} onN={() => {}} onClose={() => {}} onJump={vi.fn()} onView={vi.fn()} copied={null} onCopyOne={vi.fn()} {...props} />);

describe('Top accounts themes', () => {
  beforeEach(() => {
    localStorage.clear();
    prefs.get.mockReset().mockResolvedValue(null);
    prefs.set.mockReset().mockResolvedValue('board');
  });
  afterEach(cleanup);

  it('grades say quality: best in list (ties too), weak, and not reported', () => {
    const g = makeGrader(DATA.top);
    expect(g('start', DATA.top[0])).toBe('best');
    expect(g('start', DATA.top[1])).toBe('weak');
    expect(g('streams', DATA.top[1])).toBe('best');
    expect(g('streams', DATA.top[0])).toBe('good');
    expect(g('streams', DATA.top[2])).toBe('unk');
    expect(g('left', DATA.top[0])).toBe('best'); // never expires beats any date
  });

  it('picking a theme shows it and saves it to the login', async () => {
    open();
    const pick = screen.getByRole('combobox', { name: /Theme/ });
    expect(pick.value).toBe('classic');
    fireEvent.change(pick, { target: { value: 'board' } });
    expect(screen.getByText('Streams, start and time left, huge')).toBeTruthy();
    expect(screen.getByLabelText('0.9s to start (best in list)')).toBeTruthy();
    expect(screen.getByLabelText('4.1s to start (weak)')).toBeTruthy();
    expect(prefs.set).toHaveBeenCalledWith('topAccounts.theme', 'board');
    expect(localStorage.getItem('topAccountsTheme')).toBe('board');
  });

  it("opens in the login's saved theme, and an unknown one falls back to Classic", async () => {
    prefs.get.mockResolvedValue('tower');
    open();
    await waitFor(() => expect(screen.getByRole('combobox', { name: /Theme/ }).value).toBe('tower'));
    cleanup();
    prefs.get.mockResolvedValue('gone-theme');
    open();
    await waitFor(() => expect(prefs.get).toHaveBeenCalled());
    expect(screen.getByRole('combobox', { name: /Theme/ }).value).toBe('classic');
  });

  it.each(THEMES.map((t) => [t.name, t.id]))('%s shows every account, and clicking one goes to it', (_name, id) => {
    localStorage.setItem('topAccountsTheme', id);
    const onJump = vi.fn();
    open({ onJump });
    const dialog = screen.getByRole('dialog');
    for (const a of DATA.top) expect(within(dialog).getAllByText(a.host).length).toBeGreaterThan(0);
    fireEvent.click(within(dialog).getAllByText('slow.tv')[0]);
    expect(onJump).toHaveBeenCalledWith(2);
    expect(within(dialog).getAllByRole('button', { name: /View channels of u3/ }).length).toBe(1);
  });
});
