// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const svc = vi.hoisted(() => ({ get: vi.fn(), saveTests: vi.fn() }));
vi.mock('../../../services/topAccountsService', () => ({ default: svc }));

// eslint-disable-next-line import/first
import TopAccountsDock from './index';
// eslint-disable-next-line import/first
import { moveBrowserTestsOnce } from './useTopAccounts';

const W = { plays: 30, picture: 15, speed: 10, conns: 15, time: 15, usa: 10, near: 5 };
const acct = (id, host, score, over = {}) => ({
  id, host, login: `u${id}`, score, known: 100, siblings: 0, type: 'xtream',
  signals: { plays: 1, picture: 1, speed: 0.9, conns: 1, time: 1, usa: 0.8, near: 1 },
  readings: { passed: 5, tested: 5, bestHeight: 1080, medianMs: 1400, maxConnections: 10, daysLeft: 493, usaChannels: 777, uhdChannels: 0, city: 'Ashburn', country: 'United States' },
  ...over,
});
const DATA = {
  top: [
    acct(182, '1tv41.icu', 98, { siblings: 3 }),
    acct(885, 'kstv.us', 88, { known: 85, siblings: 126, signals: { plays: 1, picture: 1, speed: 1, conns: 1, time: null, usa: 0.8, near: 1 }, readings: { passed: 5, tested: 5, bestHeight: 1080, medianMs: 1100, maxConnections: 5, daysLeft: null, usaChannels: 777, city: 'Ashburn', country: 'United States' } }),
  ],
  ranked: 354, leftOut: { expired: 40, noVideo: 20, inactive: 3, disabled: 0 }, untested: 2, untestedIds: [7, 9], weights: W,
};

describe('Top accounts dock', () => {
  beforeEach(() => {
    localStorage.clear();
    svc.get.mockReset().mockResolvedValue(DATA);
    svc.saveTests.mockReset().mockResolvedValue({ saved: 0 });
  });
  afterEach(cleanup);

  it('shows the top accounts in order and goes to one when clicked', async () => {
    const onJump = vi.fn();
    render(<TopAccountsDock changeKey="a" onJump={onJump} />);
    const chip = await screen.findByRole('button', { name: /1tv41\.icu/ });
    expect(screen.getByText('Top 5')).toBeTruthy();
    const order = screen.getAllByRole('button').map((b) => b.textContent).filter((t) => /\.(icu|us)/.test(t));
    expect(order).toHaveLength(2);
    expect(order[0]).toMatch(/^1.*98.*1tv41\.icu$/);
    expect(order[1]).toMatch(/^2.*88.*kstv\.us$/);
    fireEvent.click(chip);
    expect(onJump).toHaveBeenCalledWith(182);
  });

  it('the drawer shows what each score is made of and what is unknown, and asks nothing of the user', async () => {
    render(<TopAccountsDock changeKey="a" />);
    fireEvent.click(await screen.findByRole('button', { name: /^Top \d+/ }));
    const d = screen.getByRole('dialog', { name: 'Top 2 accounts' });
    expect(within(d).getAllByText('1080p best tested')).toHaveLength(2);
    expect(within(d).getByText('1.4 yr left')).toBeTruthy();
    expect(within(d).getByText('Expiry unknown')).toBeTruthy();
    expect(within(d).getByText(/expiry not listed · score trimmed 15% for it/)).toBeTruthy();
    expect(within(d).getByText('+126 more accounts on kstv.us, ranked below it')).toBeTruthy();
    expect(within(d).getByText(/Left out: 40 expired, 20 no video on the last test, 3 not active/)).toBeTruthy();
    expect(within(d).queryByRole('button', { name: 'Test them' })).toBeNull();
    expect(within(d).getByText(/Only accounts that played in a stream test this week are listed/)).toBeTruthy();
  });

  it('says when a stream test is old enough to count less', async () => {
    svc.get.mockReset().mockResolvedValue({ ...DATA, top: [acct(1, 'old.tv', 70, { known: 80, readings: { ...DATA.top[0].readings, testedAt: new Date(Date.now() - 73 * 864e5).toISOString() } })] });
    render(<TopAccountsDock changeKey="a" />);
    fireEvent.click(await screen.findByRole('button', { name: /^Top \d+/ }));
    expect(screen.getByText('stream test 73 days old · score trimmed 20% for it')).toBeTruthy();
  });

  it('a tested account missing only its start time does not read as untested', async () => {
    svc.get.mockReset().mockResolvedValue({ ...DATA, top: [acct(1086, '193.109.108.18', 81, { known: 90, signals: { ...DATA.top[0].signals, speed: null }, readings: { ...DATA.top[0].readings, medianMs: null, testedAt: new Date().toISOString() } })] });
    render(<TopAccountsDock changeKey="a" />);
    fireEvent.click(await screen.findByRole('button', { name: /^Top \d+/ }));
    expect(screen.getByText('start time not measured · score trimmed 10% for it')).toBeTruthy();
    expect(screen.queryByText(/not stream-tested/)).toBeNull();
  });

  it('an account that never expires says so instead of "Expiry unknown"', async () => {
    svc.get.mockReset().mockResolvedValue({ ...DATA, top: [acct(1038, 'portal5458.com', 95, { readings: { ...DATA.top[0].readings, daysLeft: null, noExpiry: true } })] });
    render(<TopAccountsDock changeKey="a" />);
    fireEvent.click(await screen.findByRole('button', { name: /^Top \d+/ }));
    expect(screen.getByText('Never expires')).toBeTruthy();
    expect(screen.queryByText('Expiry unknown')).toBeNull();
  });

  it('a MAC login says its one stream is assumed', async () => {
    svc.get.mockReset().mockResolvedValue({ ...DATA, top: [acct(1024, 'nxtbox.uk', 71, { type: 'stalker', readings: { ...DATA.top[0].readings, maxConnections: 1, connectionsAssumed: true } })] });
    render(<TopAccountsDock changeKey="a" />);
    fireEvent.click(await screen.findByRole('button', { name: /^Top \d+/ }));
    expect(screen.getByText('1 stream at once (MAC)')).toBeTruthy();
  });

  it('Escape closes the drawer, and 10 asks for ten (remembered)', async () => {
    render(<TopAccountsDock changeKey="a" />);
    fireEvent.click(await screen.findByRole('button', { name: /^Top \d+/ }));
    fireEvent.click(screen.getByRole('button', { name: '10' }));
    await waitFor(() => expect(svc.get).toHaveBeenLastCalledWith({ n: 10 }, expect.anything()));
    expect(localStorage.getItem('myiptv:top-accounts-n:v1')).toBe('10');
    act(() => { fireEvent.keyDown(window, { key: 'Escape' }); });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it("says so when ranking fails, and doesn't pretend", async () => {
    svc.get.mockReset().mockRejectedValue(new Error('Ranking accounts failed'));
    render(<TopAccountsDock changeKey="a" />);
    expect(await screen.findByText(/Couldn't rank accounts: Ranking accounts failed/)).toBeTruthy();
  });

  it("moves the browser's finished tests to the server once, skipping ones still running", async () => {
    localStorage.setItem('myiptv:test-results:v1', JSON.stringify({
      1: { status: 'passed', passed: 5, tested: 5, testedAt: 1 }, 2: { status: 'testing' }, 3: { status: 'error' },
    }));
    await moveBrowserTestsOnce();
    expect(svc.saveTests).toHaveBeenCalledTimes(1);
    expect(Object.keys(svc.saveTests.mock.calls[0][0])).toEqual(['1']);
    await moveBrowserTestsOnce();
    expect(svc.saveTests).toHaveBeenCalledTimes(1);
  });

  describe('copying login info', () => {
    const SOURCES = {
      182: { id: 182, type: 'xtream', url: 'http://1tv41.icu:8080', username: 'v85hzK', password: 'pw1', max_connections: 10 },
      885: { id: 885, type: 'xtream', url: 'http://kstv.us', username: 'XkxvbbtkE', password: 'pw2' },
    };
    let written;
    beforeEach(() => {
      written = [];
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn(async (t) => { written.push(t); }) } });
    });

    it('copies one account from its chip, the same block the row gives, with its rank', async () => {
      render(<TopAccountsDock changeKey="a" getSource={(id) => SOURCES[id]} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Copy login for u885' }));
      await waitFor(() => expect(written).toHaveLength(1));
      expect(written[0]).toMatch(/^#2 · score 88\n/);
      expect(written[0]).toMatch(/Username: XkxvbbtkE/);
      expect(written[0]).toMatch(/M3U: http:\/\/kstv\.us\/get\.php\?username=XkxvbbtkE&password=pw2/);
      expect(await screen.findByTitle('Copied to clipboard')).toBeTruthy();
    });

    it('Copy all copies every ranked account in order', async () => {
      render(<TopAccountsDock changeKey="a" getSource={(id) => SOURCES[id]} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Copy all' }));
      await waitFor(() => expect(written).toHaveLength(1));
      const blocks = written[0].split('\n\n──────────\n\n');
      expect(blocks).toHaveLength(2);
      expect(blocks[0]).toMatch(/^#1 · score 98\n1tv41\.icu/);
      expect(blocks[1]).toMatch(/^#2 · score 88\nkstv\.us/);
      expect(await screen.findByRole('button', { name: /Copied 2/ })).toBeTruthy();
    });

    it("the drawer's copy button copies without jumping to the account", async () => {
      const onJump = vi.fn();
      render(<TopAccountsDock changeKey="a" onJump={onJump} getSource={(id) => SOURCES[id]} />);
      fireEvent.click(await screen.findByRole('button', { name: /^Top \d+/ }));
      const d = screen.getByRole('dialog');
      fireEvent.click(within(d).getByRole('button', { name: 'Copy login for u182' }));
      await waitFor(() => expect(written).toHaveLength(1));
      expect(onJump).not.toHaveBeenCalled();
      expect(screen.getByRole('dialog')).toBeTruthy();
      fireEvent.click(within(d).getByRole('button', { name: 'Copy all' }));
      await waitFor(() => expect(written).toHaveLength(2));
    });
  });

  describe('verifying and more', () => {
    it('while the server tests would-be top accounts the dock says so, and keeps asking', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        svc.get.mockReset()
          .mockResolvedValueOnce({ ...DATA, top: [], verifying: { running: true, done: 1, total: 6, current: 'tvmate.icu' } })
          .mockResolvedValue({ ...DATA, verifying: { running: false } });
        render(<TopAccountsDock changeKey="a" />);
        expect(await screen.findByText('Testing 2 of 6 · tvmate.icu')).toBeTruthy();
        expect(screen.getByText('Testing accounts to find the ones that play…')).toBeTruthy();
        await act(async () => {}); // the 3 s timer starts in an effect: let it run before moving the clock
        await act(async () => { vi.advanceTimersByTime(3100); });
        expect(await screen.findByRole('button', { name: /1tv41\.icu/ }, { timeout: 8000 })).toBeTruthy();
        expect(screen.queryByText(/^Testing \d/)).toBeNull();
        const calls = svc.get.mock.calls.length;
        await act(async () => { vi.advanceTimersByTime(10000); });
        expect(svc.get.mock.calls.length).toBe(calls);
      } finally { vi.useRealTimers(); }
    }, 20000);

    it('there are no manual test buttons any more', async () => {
      render(<TopAccountsDock changeKey="a" />);
      await screen.findByRole('button', { name: /1tv41\.icu/ });
      expect(screen.queryByRole('button', { name: /Re-test/ })).toBeNull();
    });

    it('Show 5 more asks for five more', async () => {
      render(<TopAccountsDock changeKey="a" />);
      fireEvent.click(await screen.findByRole('button', { name: /^Top \d+/ }));
      fireEvent.click(screen.getByRole('button', { name: 'Show 5 more' }));
      await waitFor(() => expect(svc.get).toHaveBeenLastCalledWith({ n: 10 }, expect.anything()));
    });
  });

  it('"Top N" opens the drawer (there is no separate button for it)', async () => {
    render(<TopAccountsDock changeKey="a" />);
    fireEvent.click(await screen.findByRole('button', { name: /^Top 5/ }));
    expect(screen.getByRole('dialog', { name: /^Top \d+ accounts/ })).toBeTruthy();
    expect(screen.queryAllByRole('button', { name: /^Why these/ })).toHaveLength(0);
  });

  it('a 4K result reads as 4K, and the tooltip counts the 4K channels', async () => {
    svc.get.mockReset().mockResolvedValue({ ...DATA, top: [acct(5, 'uhd.tv', 90, { readings: { ...DATA.top[0].readings, bestHeight: 2160, uhdChannels: 120 } })] });
    render(<TopAccountsDock changeKey="a" />);
    fireEvent.click(await screen.findByRole('button', { name: /^Top \d+/ }));
    const el = within(screen.getByRole('dialog')).getByText('4K best tested').closest('[aria-describedby]');
    expect(document.getElementById(el.getAttribute('aria-describedby')).textContent).toMatch(/It lists 120 4K channels/);
  });

  it('the ? next to the title explains how the list is picked', async () => {
    render(<TopAccountsDock changeKey="a" />);
    fireEvent.click(await screen.findByRole('button', { name: /^Top \d+/ }));
    const trigger = screen.getByLabelText('How these are picked').parentElement;
    expect(document.getElementById(trigger.getAttribute('aria-describedby')).textContent).toMatch(/best account on each server/);
  });

  it('each reading says plainly what it is, and its hover explains it', async () => {
    render(<TopAccountsDock changeKey="a" />);
    fireEvent.click(await screen.findByRole('button', { name: /^Top \d+/ }));
    const d = screen.getByRole('dialog');
    const tip = (label) => {
      const trigger = within(d).getAllByText(label)[0].closest('[aria-describedby]');
      return document.getElementById(trigger.getAttribute('aria-describedby')).textContent;
    };
    expect(within(d).getAllByText('5/5 channels played')).toHaveLength(2);
    expect(tip('5/5 channels played')).toMatch(/5 of the 5 channels tried played video.*Worth up to 30 of the 100 points/);
    expect(within(d).getByText('10 streams at once')).toBeTruthy();
    expect(tip('10 streams at once')).toMatch(/allows 10 streams at the same time on this account \(its max connections\)/);
    expect(tip('Expiry unknown')).toMatch(/lists no expiry date/);
    expect(within(d).getAllByText('Server in Ashburn, US')).toHaveLength(2);
    expect(tip('1080p best tested')).toMatch(/sharpest channel that played in its stream test was 1080p\. It lists no 4K channels/);
  });

  it('View on a chip or a drawer row opens that account\'s channels', async () => {
    const onView = vi.fn(); const onJump = vi.fn();
    render(<TopAccountsDock changeKey="a" onView={onView} onJump={onJump} />);
    fireEvent.click(await screen.findByRole('button', { name: 'View channels of u885' }));
    expect(onView).toHaveBeenLastCalledWith(885);
    fireEvent.click(screen.getByRole('button', { name: /^Top \d+/ }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'View channels of u182' }));
    expect(onView).toHaveBeenLastCalledWith(182);
    expect(onJump).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
