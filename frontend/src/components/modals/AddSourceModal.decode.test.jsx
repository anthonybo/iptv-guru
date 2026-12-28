// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const app = vi.hoisted(() => ({ current: null }));
vi.mock('../../contexts/AppContext', () => ({ useAppContext: () => app.current }));
vi.mock('../Toast', () => ({ showToast: vi.fn() }));
vi.mock('../../utils/apiClient', () => ({ default: { post: vi.fn(), get: vi.fn(async () => ({ data: [] })) } }));
vi.mock('../../services/SSEService', () => ({ registerSession: vi.fn(async () => {}) }));
vi.mock('../../services/iptvSourcesService', () => ({
  default: { getUserSources: vi.fn(async () => []), decodeText: vi.fn() },
}));

// eslint-disable-next-line import/first
import AddSourceModal from './AddSourceModal';
// eslint-disable-next-line import/first
import iptvSourcesService from '../../services/iptvSourcesService';

const LIST = 'http://srv.tv:8080/get.php?username=alice&password=one&type=m3u_plus\nhttp://srv.tv:8080/get.php?username=bob&password=two&type=m3u_plus';

function appState(over = {}) {
  return {
    showAddModal: true,
    setShowAddModal: vi.fn(),
    backgroundLoadings: new Map(),
    setBackgroundLoadings: vi.fn(),
    bumpSourceListRevision: vi.fn(),
    setUserSources: vi.fn(),
    loadingError: null,
    ...over,
  };
}

async function decodeInPanel() {
  fireEvent.click(screen.getByRole('button', { name: 'Decode' }));
  const panel = screen.getByRole('region', { name: 'Decode' });
  fireEvent.change(within(panel).getByLabelText('Text to decode'), { target: { value: 'aHR0cHM6Ly9wYXN0ZS5zaC9NcUp2QnF2RiM0' } });
  await act(async () => { fireEvent.click(within(panel).getByRole('button', { name: 'Decode' })); });
  return panel;
}

const bulkBox = () => screen.queryByPlaceholderText(/Paste any mix/);

describe('Add IPTV Source: Decode', () => {
  afterEach(() => { cleanup(); window.sessionStorage.clear(); window.localStorage.removeItem('bulkAddTodo'); vi.clearAllMocks(); });

  it('Bulk Add points to Decode: a link by the instructions, and a prompt when the paste looks encoded', async () => {
    // 2026-12-11: the header button was easy to forget.
    app.current = appState();
    render(<AddSourceModal />);
    fireEvent.click(screen.getByRole('button', { name: 'Bulk Add' }));
    expect(screen.queryByRole('note')).toBeNull();
    fireEvent.change(bulkBox(), { target: { value: 'https://paste.sh/MqJvBqvF#3abc' } });
    expect(screen.getByRole('note').textContent).toMatch(/looks encoded/);
    fireEvent.click(screen.getByRole('button', { name: 'Open Decode' }));
    expect(screen.getByRole('region', { name: 'Decode' })).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Decode' })[0]); // the header button closes it
    expect(screen.queryByRole('region', { name: 'Decode' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Encoded paste\? Decode it/ }));
    expect(screen.getByRole('region', { name: 'Decode' })).toBeTruthy();
  });

  it('a normal account list gets no encoded-paste prompt', () => {
    app.current = appState();
    render(<AddSourceModal />);
    fireEvent.click(screen.getByRole('button', { name: 'Bulk Add' }));
    fireEvent.change(bulkBox(), { target: { value: LIST } });
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('sits outside the tabs, and Send to Bulk Add opens Bulk Add with the text in it once', async () => {
    iptvSourcesService.decodeText.mockResolvedValue({ steps: [{ kind: 'base64', text: 'https://paste.sh/a#b' }], text: 'https://paste.sh/a#b', pastes: [{ url: 'https://paste.sh/a#b', ok: true, text: LIST }] });
    app.current = appState();
    // StrictMode, as in src/index.js: it runs mount effects twice.
    render(<React.StrictMode><AddSourceModal /></React.StrictMode>);
    expect(bulkBox()).toBeNull(); // opens on Xtream Login

    const panel = await decodeInPanel();
    await act(async () => { fireEvent.click(within(panel).getByRole('button', { name: 'Send to Bulk Add' })); });

    expect(screen.queryByRole('region', { name: 'Decode' })).toBeNull();
    expect(bulkBox().value).toBe(LIST);
  });

  it('goes below what is already in the Bulk Add box', async () => {
    iptvSourcesService.decodeText.mockResolvedValue({ steps: [{ kind: 'base64', text: LIST }], text: LIST, pastes: [] });
    app.current = appState();
    render(<AddSourceModal />);
    fireEvent.click(screen.getByRole('button', { name: 'Bulk Add' }));
    fireEvent.change(bulkBox(), { target: { value: 'http://other.tv:80/get.php?username=c&password=d\n\n' } });

    const panel = await decodeInPanel();
    await act(async () => { fireEvent.click(within(panel).getByRole('button', { name: 'Send to Bulk Add' })); });
    expect(bulkBox().value).toBe(`http://other.tv:80/get.php?username=c&password=d\n${LIST}`);
  });

  it('is used up once Bulk Add has it: reopening the window does not add it again', async () => {
    iptvSourcesService.decodeText.mockResolvedValue({ steps: [{ kind: 'base64', text: LIST }], text: LIST, pastes: [] });
    app.current = appState();
    const { rerender } = render(<AddSourceModal />);
    const panel = await decodeInPanel();
    await act(async () => { fireEvent.click(within(panel).getByRole('button', { name: 'Send to Bulk Add' })); });
    expect(bulkBox().value).toBe(LIST);
    fireEvent.click(screen.getByRole('button', { name: 'Decode' })); // left open when the window closes

    app.current = appState({ showAddModal: false });
    rerender(<AddSourceModal />);
    app.current = appState();
    rerender(<AddSourceModal />);
    expect(bulkBox()).toBeNull();
    expect(screen.queryByRole('region', { name: 'Decode' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Bulk Add' }));
    // Bulk Add keeps its list across closing the window (BulkAdd/bulkDraft.js): once, not twice.
    expect(bulkBox().value).toBe(LIST);
  });

  it('while an account is being added from another tab, Send to Bulk Add waits; a bulk add alone does not block it', async () => {
    iptvSourcesService.decodeText.mockResolvedValue({ steps: [{ kind: 'base64', text: LIST }], text: LIST, pastes: [] });
    app.current = appState({ backgroundLoadings: new Map([['sess-1', { sessionId: 'sess-1' }]]) });
    const { rerender } = render(<AddSourceModal />);
    const panel = await decodeInPanel();
    expect(within(panel).getByRole('button', { name: 'Send to Bulk Add' }).disabled).toBe(true);

    app.current = appState({ backgroundLoadings: new Map([['bulk-add', { sessionId: 'bulk-add' }]]) });
    rerender(<AddSourceModal />);
    expect(within(screen.getByRole('region', { name: 'Decode' })).getByRole('button', { name: 'Send to Bulk Add' }).disabled).toBe(false);
  });
});
