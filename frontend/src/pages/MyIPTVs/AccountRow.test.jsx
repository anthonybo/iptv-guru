// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AccountRow from './AccountRow';
import { formatExpDate } from './utils';

// Regression cover for the AccountRow split into accountRow/* (ActionStrip,
// AccountDetails, StreamsCell, useRefreshMenu, useBundledEpg, parts).

const DAY = 86400;
const inDays = (d) => String(Math.round(Date.now() / 1000) + d * DAY);

const XTREAM = {
  id: 11, type: 'xtream', url: 'http://alpha.tv:8080', username: 'alice', password: 'pw1',
  channel_count: 12345, exp_date: inDays(200), active_connections: 1, max_connections: 3,
  last_refresh_status: 'success', account_status: 'Active', bundled_epg_status: 'ok',
  bundled_epg_channel_count: 10, bundled_epg_program_count: 20,
};
const STALKER = {
  id: 22, type: 'stalker', url: 'http://mag.portal.tv/c/', mac_address: '00:1A:79:AA:BB:CC',
  channel_count: 800, exp_date: null, last_refresh_status: 'success',
};
const M3U = {
  id: 33, type: 'm3u', url: 'http://lists.example.com/list.m3u', name: 'My playlist', channel_count: 42,
  last_refresh_status: 'success',
};

const handlers = () => ({
  onEdit: vi.fn(),
  onDelete: vi.fn().mockResolvedValue(undefined),
  onViewChannels: vi.fn(),
  onRefreshAccountInfo: vi.fn().mockResolvedValue(undefined),
  onRefreshSource: vi.fn(),
  onEditCredentials: vi.fn().mockResolvedValue(undefined),
  onTestStreams: vi.fn().mockResolvedValue(undefined),
  onShowDiagnostics: vi.fn(),
});

const rowToggle = (container) => container.querySelector('[data-source-id] > [role="button"]');

describe('AccountRow', () => {
  let writeText;
  beforeEach(() => {
    writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  });
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it('xtream: shows login, channel count, expiry date and connections', () => {
    render(<AccountRow source={XTREAM} {...handlers()} />);
    expect(screen.getByText('alice')).toBeTruthy();
    expect(screen.getByText((12345).toLocaleString())).toBeTruthy();
    expect(screen.getByText(formatExpDate(XTREAM.exp_date))).toBeTruthy();
    expect(screen.getByTitle(/^Expires in 20\d days$/)).toBeTruthy();
    expect(screen.getByText('1/3')).toBeTruthy();
    expect(screen.getByTitle('1/3 concurrent connections in use')).toBeTruthy();
    // xtream gets refresh, test, credentials, rename, delete + EPG dot
    expect(screen.getByRole('button', { name: 'Refresh this account…' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Test streams' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Edit credentials' })).toBeTruthy();
    expect(screen.getByLabelText('EPG OK · 10 ch · 20 prog')).toBeTruthy();
  });

  it('stalker: labels the row by MAC, has no expiry/credentials editor, still refresh + test', () => {
    render(<AccountRow source={STALKER} {...handlers()} />);
    expect(screen.getByText('00:1A:79:AA:BB:CC')).toBeTruthy();
    expect(screen.getByText('800')).toBeTruthy();
    expect(screen.getByTitle('No expiration on file')).toBeTruthy();
    expect(screen.getByTitle('Connection limit unknown')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Refresh this account…' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Edit credentials' })).toBeNull();
  });

  it('m3u: labels by name, no refresh/test buttons, still rename/delete/view', () => {
    render(<AccountRow source={M3U} {...handlers()} />);
    expect(screen.getByText('My playlist')).toBeTruthy();
    expect(screen.getByText('42')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Refresh/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Test streams' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Rename' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeTruthy();
    expect(screen.getByTitle('View channels')).toBeTruthy();
  });

  it('a nickname shows above the login', () => {
    render(<AccountRow source={{ ...XTREAM, nickname: 'Living room' }} {...handlers()} />);
    expect(screen.getByText('Living room')).toBeTruthy();
    expect(screen.getByText('alice')).toBeTruthy();
  });

  it('clicking the row expands details (username, password, account status); clicking again collapses', () => {
    const { container } = render(<AccountRow source={XTREAM} {...handlers()} />);
    expect(screen.queryByText('Password')).toBeNull();
    fireEvent.click(rowToggle(container));
    expect(screen.getByText('Username')).toBeTruthy();
    expect(screen.getByText('Password')).toBeTruthy();
    expect(screen.getByText('pw1')).toBeTruthy();
    expect(screen.getByText('Active')).toBeTruthy();
    fireEvent.click(rowToggle(container));
    expect(screen.queryByText('Password')).toBeNull();
  });

  it('Enter on the row expands it too; stalker details show the MAC', () => {
    const { container } = render(<AccountRow source={STALKER} {...handlers()} />);
    fireEvent.keyDown(rowToggle(container), { key: 'Enter' });
    expect(screen.getByText('MAC')).toBeTruthy();
  });

  it('expanded details explain a failed stream test', () => {
    const { container } = render(
      <AccountRow source={XTREAM} testResult={{ status: 'failed', passed: 0, tested: 5, error: 'timeout' }} {...handlers()} />,
    );
    fireEvent.click(rowToggle(container));
    expect(screen.getByText('0/5 played')).toBeTruthy();
    expect(screen.getByText('timeout')).toBeTruthy();
  });

  it('delete asks for confirmation before calling onDelete, and Cancel backs out', async () => {
    const h = handlers();
    render(<AccountRow source={XTREAM} {...h} />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(h.onDelete).not.toHaveBeenCalled();
    expect(screen.getByText('Delete this account? This cannot be undone.')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText('Delete this account? This cannot be undone.')).toBeNull();
    expect(h.onDelete).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    // Two "Delete" buttons now: the trash icon and the confirm button (text).
    const confirm = screen.getAllByRole('button', { name: 'Delete' }).find((b) => b.textContent === 'Delete');
    await act(async () => { fireEvent.click(confirm); });
    expect(h.onDelete).toHaveBeenCalledTimes(1);
    expect(h.onDelete).toHaveBeenCalledWith(11);
  });

  it('copy writes the credentials text (server, login, password, M3U link) to the clipboard', async () => {
    render(<AccountRow source={XTREAM} {...handlers()} />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copy login info' })); });
    expect(writeText).toHaveBeenCalledTimes(1);
    const text = writeText.mock.calls[0][0];
    expect(text).toMatch(/^alpha\.tv — alice/);
    expect(text).toContain('Type: Xtream');
    expect(text).toContain('Server: http://alpha.tv:8080');
    expect(text).toContain('Username: alice');
    expect(text).toContain('Password: pw1');
    expect(text).toContain('M3U: http://alpha.tv:8080/get.php?username=alice&password=pw1&type=m3u_plus&output=ts');
    await waitFor(() => expect(screen.getByTitle('Copied to clipboard')).toBeTruthy());
  });

  it('copy for a stalker source heads the text with the MAC', async () => {
    render(<AccountRow source={STALKER} {...handlers()} />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copy login info' })); });
    expect(writeText.mock.calls[0][0]).toMatch(/^mag\.portal\.tv — 00:1A:79:AA:BB:CC/);
  });

  it('the refresh menu opens and each option calls onRefreshSource with its mode, then closes', () => {
    const h = handlers();
    render(<AccountRow source={XTREAM} {...h} />);
    expect(screen.queryByRole('menu')).toBeNull();
    const cases = [['Everything', 'all'], ['Channels', 'channels'], ['Movies', 'movies'], ['TV Series', 'series']];
    for (const [label, mode] of cases) {
      fireEvent.click(screen.getByRole('button', { name: 'Refresh this account…' }));
      const menu = screen.getByRole('menu', { name: 'Refresh this account' });
      fireEvent.click(within(menu).getByRole('menuitem', { name: new RegExp(`^${label}`) }));
      expect(h.onRefreshSource).toHaveBeenLastCalledWith(XTREAM, mode);
      expect(screen.queryByRole('menu')).toBeNull();
    }
    expect(h.onRefreshSource).toHaveBeenCalledTimes(4);
    expect(h.onRefreshAccountInfo).not.toHaveBeenCalled();
  });

  it('Escape closes the refresh menu without refreshing', () => {
    const h = handlers();
    render(<AccountRow source={XTREAM} {...h} />);
    fireEvent.click(screen.getByRole('button', { name: 'Refresh this account…' }));
    expect(screen.getByRole('menu')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(h.onRefreshSource).not.toHaveBeenCalled();
  });

  it('without onRefreshSource the refresh button refreshes account info directly', async () => {
    const h = handlers();
    delete h.onRefreshSource;
    render(<AccountRow source={XTREAM} {...h} />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Refresh' })); });
    expect(h.onRefreshAccountInfo).toHaveBeenCalledWith(11);
  });

  it('Test streams calls onTestStreams with the source id', async () => {
    const h = handlers();
    render(<AccountRow source={XTREAM} {...h} />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Test streams' })); });
    expect(h.onTestStreams).toHaveBeenCalledWith(11);
  });

  it('View channels calls onViewChannels with the source and does not expand the row', () => {
    const h = handlers();
    render(<AccountRow source={XTREAM} {...h} />);
    fireEvent.click(screen.getByTitle('View channels'));
    expect(h.onViewChannels).toHaveBeenCalledWith(XTREAM);
    expect(screen.queryByText('Password')).toBeNull();
  });

  it('a stream-test pill shows passed/tested and opens diagnostics', () => {
    const h = handlers();
    const diagnostics = { passed: 4, tested: 5 };
    render(<AccountRow source={XTREAM} testResult={{ status: 'partial', passed: 4, tested: 5, diagnostics }} {...h} />);
    fireEvent.click(screen.getByText('4/5'));
    expect(h.onShowDiagnostics).toHaveBeenCalledWith(XTREAM, diagnostics);
  });

  it('rename edits the nickname and saves it on Enter', async () => {
    const h = handlers();
    render(<AccountRow source={XTREAM} {...h} />);
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'Kitchen' } });
    await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }); });
    expect(h.onEdit).toHaveBeenCalledWith(11, 'Kitchen');
  });
});
