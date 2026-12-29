// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AppProvider, useAppContext as useApp } from './AppContext';

// Pages have addresses (2026-11-25): a refresh keeps the page; Back/Forward move between pages.
let ctx;
const Probe = () => { ctx = useApp(); return null; };
const mount = () => render(<AppProvider><Probe /></AppProvider>);

afterEach(() => { cleanup(); sessionStorage.clear(); window.history.replaceState(null, '', '/'); });

describe('page addresses', () => {
  it('a refresh keeps the page; switching pages writes it; Back returns', async () => {
    window.history.replaceState(null, '', '/guide');
    mount();
    expect(ctx.activeTab).toBe('guide');
    act(() => ctx.setActiveTab('movies'));
    expect(window.location.pathname).toBe('/movies');
    expect(ctx.activeTab).toBe('movies');
    await act(async () => {
      const returned = new Promise((r) => { window.addEventListener('popstate', r, { once: true }); });
      window.history.back();
      await returned;
    });
    expect(ctx.activeTab).toBe('guide');
  });

  it('an unknown address falls back to My IPTVs and gets its address', () => {
    window.history.replaceState(null, '', '/');
    mount();
    expect(ctx.activeTab).toBe('myiptvs');
    expect(window.location.pathname).toBe('/myiptvs');
  });

  it('a refresh on the Player keeps the live channel being watched', () => {
    window.history.replaceState(null, '', '/player');
    mount();
    act(() => ctx.setSelectedChannel({ id: 'xtream_5', name: 'ESPN' }));
    cleanup();
    mount();
    expect(ctx.selectedChannel).toEqual({ id: 'xtream_5', name: 'ESPN' });
  });

  it('a channel no longer watched is not brought back by a refresh', () => {
    window.history.replaceState(null, '', '/player');
    mount();
    act(() => ctx.setSelectedChannel({ id: 'xtream_5', name: 'ESPN' }));
    act(() => ctx.setSelectedChannel(null));
    cleanup();
    mount();
    expect(ctx.selectedChannel).toBeNull();
  });

  it("a tab that isn't a page (configure) gets no address of its own", () => {
    window.history.replaceState(null, '', '/channels');
    mount();
    const before = window.history.length;
    act(() => ctx.setActiveTab('configure'));
    expect(window.location.pathname).toBe('/channels');
    expect(window.history.length).toBe(before);
  });
});
