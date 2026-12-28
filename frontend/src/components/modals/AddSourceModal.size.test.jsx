// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const app = vi.hoisted(() => ({ current: null }));
vi.mock('../../contexts/AppContext', () => ({ useAppContext: () => app.current }));
vi.mock('../Toast', () => ({ showToast: vi.fn() }));
vi.mock('../../utils/apiClient', () => ({ default: { post: vi.fn(), get: vi.fn(async () => ({ data: [] })) } }));
vi.mock('../../services/SSEService', () => ({ registerSession: vi.fn(async () => {}) }));
vi.mock('../../services/iptvSourcesService', () => ({ default: { getUserSources: vi.fn(async () => []), decodeText: vi.fn() } }));

// eslint-disable-next-line import/first
import AddSourceModal from './AddSourceModal';

const state = (over = {}) => ({
  showAddModal: true, setShowAddModal: vi.fn(), backgroundLoadings: new Map(), setBackgroundLoadings: vi.fn(),
  bumpSourceListRevision: vi.fn(), setUserSources: vi.fn(), loadingError: null, ...over,
});
// The window is the element carrying the max-width.
const width = () => [...document.querySelectorAll('[class*="max-w-"]')].find((el) => /max-w-(2xl|4xl)/.test(el.className)).className.match(/max-w-(2xl|4xl)/)[0];

describe('Add IPTV Source window size (2026-11-24: it shrank and flashed as a bulk run finished)', () => {
  afterEach(() => { cleanup(); window.sessionStorage.clear(); window.localStorage.removeItem('bulkAddTodo'); });

  it('keeps the Bulk Add size whether or not a run is going, and is narrower on the single-account tabs', async () => {
    app.current = state();
    const { rerender } = render(<AddSourceModal />);
    expect(width()).toBe('max-w-2xl'); // opens on Xtream Login
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Bulk Add' })); });
    expect(width()).toBe('max-w-4xl');

    // A run starts, then finishes: the size does not change.
    app.current = state({ backgroundLoadings: new Map([['bulk-add', { sessionId: 'bulk-add' }]]) });
    rerender(<AddSourceModal />);
    expect(width()).toBe('max-w-4xl');
    app.current = state();
    rerender(<AddSourceModal />);
    expect(width()).toBe('max-w-4xl');

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'MAG/Stalker' })); });
    expect(width()).toBe('max-w-2xl');
  });

  it('eases a size change instead of snapping', () => {
    app.current = state();
    render(<AddSourceModal />);
    const el = [...document.querySelectorAll('[class*="max-w-2xl"]')][0];
    expect(el.className).toMatch(/transition-\[max-width/);
  });
});
