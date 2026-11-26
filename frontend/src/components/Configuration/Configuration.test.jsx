// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Regression cover for Configuration (the Add IPTV Source tabs) after its
// split into components/Configuration/*. The load path is mocked end to end:
// session → SSE registration → POST /load → LoadingProgress.

const api = vi.hoisted(() => ({ post: vi.fn(), get: vi.fn() }));
const session = vi.hoisted(() => ({ init: vi.fn() }));
const sse = vi.hoisted(() => ({ registerSession: vi.fn() }));
vi.mock('../../utils/apiClient', () => ({ default: api }));
vi.mock('../../utils/sessionManager', () => ({ default: session }));
vi.mock('../../services/SSEService', () => ({ registerSession: sse.registerSession }));
// For the EPG Summary bug test below: once Configuration imports axios, this is what it gets.
vi.mock('axios', () => ({ default: { get: vi.fn(async () => ({ data: { summary: 'ok' } })) } }));
vi.mock('../../LoadingProgress', () => ({
  default: ({ sessionId, onComplete, onCancel }) => (
    <div data-testid="loading-progress">
      Loading session {sessionId}
      <button type="button" onClick={() => onComplete({ done: true, sessionId })}>finish</button>
      <button type="button" onClick={onCancel}>cancel</button>
    </div>
  ),
}));
vi.mock('../BulkAddSources', () => ({
  default: ({ incomingText }) => <div data-testid="bulk-add">Bulk add stub {incomingText?.text || ''}</div>,
}));

// eslint-disable-next-line import/first
import Configuration from '../../Configuration';

const ALL = ['xtream', 'stalker', 'bulk', 'epg'];
const loadXtream = () => screen.getByRole('button', { name: /Load Xtream Channels/ });
const loadStalker = () => screen.getByRole('button', { name: /Load MAG\/Stalker Channels/ });
const formEntries = () => Object.fromEntries([...api.post.mock.calls[0][1].entries()]);

describe('Configuration (Add IPTV Source tabs)', () => {
  beforeEach(() => {
    localStorage.clear();
    api.post.mockReset().mockResolvedValue({ data: { success: true } });
    api.get.mockReset();
    session.init.mockReset().mockResolvedValue('sess-1');
    sse.registerSession.mockReset().mockResolvedValue(undefined);
  });
  afterEach(cleanup);

  it('shows every allowed tab and opens on the first; onTabChange follows each switch', () => {
    const onTabChange = vi.fn();
    render(<Configuration allowedTabs={ALL} onTabChange={onTabChange} />);
    ['Xtream Login', 'MAG/Stalker', 'Bulk Add', 'EPG Sources'].forEach((name) => screen.getByRole('button', { name }));
    expect(onTabChange).toHaveBeenLastCalledWith('xtream');
    expect(screen.getByPlaceholderText('http://example.com:8080')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'MAG/Stalker' }));
    expect(onTabChange).toHaveBeenLastCalledWith('stalker');
    expect(screen.getByPlaceholderText('http://portal.url/stalker_portal/')).toBeTruthy();
    expect(screen.getByPlaceholderText('00:1A:79:XX:XX:XX')).toBeTruthy();
    expect(screen.queryByPlaceholderText('http://example.com:8080')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Bulk Add' }));
    expect(onTabChange).toHaveBeenLastCalledWith('bulk');
    expect(screen.getByTestId('bulk-add')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'EPG Sources' }));
    expect(onTabChange).toHaveBeenLastCalledWith('epg');
    expect(screen.getByPlaceholderText('https://example.com/guide.xml or .gz')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Load EPG Sources' })).toBeTruthy();
    expect(onTabChange).toHaveBeenCalledTimes(4);
  });

  it('honours initialTab and hides the tab bar when only one tab is allowed', () => {
    const { unmount } = render(<Configuration allowedTabs={ALL} initialTab="stalker" />);
    expect(screen.getByPlaceholderText('00:1A:79:XX:XX:XX')).toBeTruthy();
    unmount();
    render(<Configuration allowedTabs={['epg']} />);
    expect(screen.queryByRole('button', { name: 'Xtream Login' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Load EPG Sources' })).toBeTruthy();
  });

  it('Xtream: Load stays disabled until server, username and password are all filled; a bad URL is flagged', () => {
    render(<Configuration allowedTabs={ALL} />);
    expect(loadXtream().disabled).toBe(true);
    fireEvent.change(screen.getByPlaceholderText('http://example.com:8080'), { target: { value: 'not a url' } });
    expect(screen.getByText('Looks malformed — expected http://host:port')).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText('http://example.com:8080'), { target: { value: 'http://line.tv:8080' } });
    expect(screen.queryByText('Looks malformed — expected http://host:port')).toBeNull();
    fireEvent.change(screen.getByPlaceholderText('Your Xtream username'), { target: { value: 'bob' } });
    expect(loadXtream().disabled).toBe(true);
    fireEvent.change(screen.getByPlaceholderText('Your Xtream password'), { target: { value: 's3cret' } });
    expect(loadXtream().disabled).toBe(false);
  });

  it('Xtream: Load posts the entered credentials to /load, saves them, and hands over to the progress screen', async () => {
    const onLoadingChange = vi.fn();
    const onLoad = vi.fn();
    render(<Configuration allowedTabs={ALL} onLoadingChange={onLoadingChange} onLoad={onLoad} />);
    fireEvent.change(screen.getByPlaceholderText('http://example.com:8080'), { target: { value: 'http://line.tv:8080' } });
    fireEvent.change(screen.getByPlaceholderText('Your Xtream username'), { target: { value: 'bob' } });
    fireEvent.change(screen.getByPlaceholderText('Your Xtream password'), { target: { value: 's3cret' } });
    await act(async () => { fireEvent.click(loadXtream()); });

    expect(session.init).toHaveBeenCalled();
    expect(sse.registerSession).toHaveBeenCalledWith('sess-1');
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(api.post.mock.calls[0][0]).toBe('/load');
    expect(formEntries()).toEqual({
      sessionId: 'sess-1', xtreamUsername: 'bob', xtreamPassword: 's3cret', xtreamServer: 'http://line.tv:8080',
    });
    expect(localStorage.getItem('xtreamServer')).toBe('http://line.tv:8080');
    expect(localStorage.getItem('xtreamUsername')).toBe('bob');
    expect(screen.getByTestId('loading-progress').textContent).toContain('Loading session sess-1');
    expect(onLoadingChange).toHaveBeenLastCalledWith(true, 'sess-1', 'Channels are loading. Sit tight!', 'success');

    fireEvent.click(screen.getByRole('button', { name: 'finish' }));
    expect(onLoad).toHaveBeenCalledWith({ done: true, sessionId: 'sess-1' });
    expect(screen.getByText('Processing complete')).toBeTruthy();
  });

  it('Xtream: an M3U fallback URL is sent along with the credentials', async () => {
    render(<Configuration allowedTabs={ALL} />);
    fireEvent.change(screen.getByPlaceholderText('http://example.com:8080'), { target: { value: 'http://line.tv' } });
    fireEvent.change(screen.getByPlaceholderText('Your Xtream username'), { target: { value: 'bob' } });
    fireEvent.change(screen.getByPlaceholderText('Your Xtream password'), { target: { value: 'pw' } });
    fireEvent.click(screen.getByRole('button', { name: /M3U Fallback/ }));
    fireEvent.change(screen.getByPlaceholderText('https://example.com/playlist.m3u'), { target: { value: '  http://lists.tv/a.m3u ' } });
    await act(async () => { fireEvent.click(loadXtream()); });
    expect(formEntries().m3uUrl).toBe('http://lists.tv/a.m3u');
  });

  it('Xtream: a server-side failure shows the error and keeps the form', async () => {
    api.post.mockResolvedValueOnce({ data: { success: false, error: 'Bad credentials' } });
    render(<Configuration allowedTabs={ALL} />);
    fireEvent.change(screen.getByPlaceholderText('http://example.com:8080'), { target: { value: 'http://line.tv' } });
    fireEvent.change(screen.getByPlaceholderText('Your Xtream username'), { target: { value: 'bob' } });
    fireEvent.change(screen.getByPlaceholderText('Your Xtream password'), { target: { value: 'pw' } });
    await act(async () => { fireEvent.click(loadXtream()); });
    expect(screen.getByText('Error: Bad credentials')).toBeTruthy();
    expect(screen.queryByTestId('loading-progress')).toBeNull();
    expect(screen.getByPlaceholderText('Your Xtream username').value).toBe('bob');
  });

  // The "Restored" chip is decided when the panel mounts, and the saved values
  // land in an effect after the first render, so (as before the split) it shows
  // once the panel is re-mounted, e.g. after visiting another tab.
  it('Xtream: saved credentials are restored and Clear empties them', () => {
    localStorage.setItem('xtreamServer', 'http://saved.tv');
    localStorage.setItem('xtreamUsername', 'saveduser');
    localStorage.setItem('xtreamPassword', 'savedpw');
    render(<Configuration allowedTabs={ALL} />);
    expect(screen.getByPlaceholderText('Your Xtream username').value).toBe('saveduser');
    expect(loadXtream().disabled).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'MAG/Stalker' }));
    fireEvent.click(screen.getByRole('button', { name: 'Xtream Login' }));
    fireEvent.click(screen.getByTitle('Clear the saved credentials'));
    expect(screen.getByPlaceholderText('Your Xtream username').value).toBe('');
    expect(loadXtream().disabled).toBe(true);
  });

  it('MAG/Stalker: MAC is normalised and validated; Load posts portal + MAC', async () => {
    render(<Configuration allowedTabs={ALL} initialTab="stalker" />);
    expect(loadStalker().disabled).toBe(true);
    fireEvent.change(screen.getByPlaceholderText('http://portal.url/stalker_portal/'), { target: { value: 'http://mag.tv/c/' } });
    fireEvent.change(screen.getByPlaceholderText('00:1A:79:XX:XX:XX'), { target: { value: '001a79' } });
    expect(screen.getByText('Incomplete · 6/12 hex chars')).toBeTruthy();
    expect(loadStalker().disabled).toBe(true);
    fireEvent.change(screen.getByPlaceholderText('00:1A:79:XX:XX:XX'), { target: { value: '00:1a:79:aa:bb:cc' } });
    expect(screen.getByText('Valid MAC · 6 octets')).toBeTruthy();
    expect(loadStalker().disabled).toBe(false);
    await act(async () => { fireEvent.click(loadStalker()); });
    const sent = formEntries();
    expect(sent.portalUrl).toBe('http://mag.tv/c/');
    expect(sent.macAddress.toUpperCase()).toBe('00:1A:79:AA:BB:CC');
    expect(localStorage.getItem('stalkerPortalUrl')).toBe('http://mag.tv/c/');
  });

  it('EPG Sources: empty URL is refused; a URL is posted to /user-epg-sources with a name from the file', async () => {
    const onEpg = vi.fn();
    window.addEventListener('epgSourcesUpdated', onEpg);
    render(<Configuration allowedTabs={ALL} initialTab="epg" />);
    fireEvent.click(screen.getByRole('button', { name: 'Load EPG Sources' }));
    expect(screen.getByText('Enter an EPG URL before loading.')).toBeTruthy();
    expect(api.post).not.toHaveBeenCalled();

    fireEvent.change(screen.getByPlaceholderText('https://example.com/guide.xml or .gz'), { target: { value: 'https://epg.tv/guides/us.xml.gz' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Load EPG Sources' })); });
    expect(api.post).toHaveBeenCalledWith('/user-epg-sources', expect.objectContaining({ url: 'https://epg.tv/guides/us.xml.gz', name: 'us.xml', enabled: true }));
    expect(screen.getByText('EPG source added successfully!')).toBeTruthy();
    expect(screen.getByPlaceholderText('https://example.com/guide.xml or .gz').value).toBe('');
    expect(onEpg).toHaveBeenCalled();
    window.removeEventListener('epgSourcesUpdated', onEpg);
  });

  it('EPG Sources: a 409 says the source already exists', async () => {
    api.post.mockRejectedValueOnce({ response: { status: 409, data: { error: 'dup' } } });
    render(<Configuration allowedTabs={ALL} initialTab="epg" />);
    fireEvent.change(screen.getByPlaceholderText('https://example.com/guide.xml or .gz'), { target: { value: 'https://epg.tv/a.xml' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Load EPG Sources' })); });
    expect(screen.getByText('This EPG source already exists in your list.')).toBeTruthy();
  });

  it('a bulk paste from Decode opens the Bulk Add tab with the text', () => {
    render(<Configuration allowedTabs={ALL} bulkPaste={{ text: 'http://a.tv u p', nonce: 1 }} />);
    expect(screen.getByTestId('bulk-add').textContent).toContain('http://a.tv u p');
  });

  // Was broken before 2026-11-25: it called an un-imported `axios`, so it
  // always failed with "axios is not defined". It goes through apiClient now.
  it('EPG Summary loads the summary and hands it to onLoad', async () => {
    const onLoad = vi.fn();
    api.get.mockImplementation(async (url) => (url === '/epg-summary' ? { data: { summary: 'ok' } } : { data: {} }));
    render(<Configuration allowedTabs={ALL} onLoad={onLoad} />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'EPG Summary' })); });
    await waitFor(() => expect(onLoad).toHaveBeenCalledWith({ summary: 'ok' }), { timeout: 300 });
    expect(screen.queryByText(/axios is not defined/)).toBeNull();
  });
});
