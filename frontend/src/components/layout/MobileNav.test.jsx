// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../Sidebar', () => ({
  NAV_ITEMS: [
    { id: 'myiptvs', label: 'My IPTVs', countKey: 'userSourcesCount', icon: <svg /> },
    { id: 'guide', label: 'Guide', icon: <svg /> },
    { id: 'liveevents', label: 'Live Events', icon: <svg /> },
    { id: 'movies', label: 'Movies', icon: <svg /> },
    { id: 'series', label: 'TV Series', icon: <svg /> },
    { id: 'channels', label: 'Channels', countKey: 'totalChannels', icon: <svg /> },
  ],
}));
// eslint-disable-next-line import/first
import MobileNav from './MobileNav';

afterEach(cleanup);

// 2026-11-28: phones lost 56 of 390px to the desktop rail on every page.
describe('phone navigation', () => {
  it('has the four places to watch plus More; the current one is marked', () => {
    render(<MobileNav activeTab="guide" setActiveTab={() => {}} />);
    const bar = screen.getByRole('navigation', { name: 'Primary navigation' });
    expect(within(bar).getAllByRole('button').map((b) => b.textContent)).toEqual(['Movies', 'TV', 'Guide', 'Live', 'More']);
    expect(within(bar).getByRole('button', { name: 'Guide' }).getAttribute('aria-current')).toBe('page');
  });

  it('More opens every page with its count; picking one goes there and closes; Esc closes', () => {
    const go = vi.fn();
    render(<MobileNav activeTab="movies" setActiveTab={go} counts={{ totalChannels: 6238917, userSourcesCount: 417 }} />);
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    const sheet = screen.getByRole('dialog', { name: 'All pages' });
    expect(within(sheet).getByRole('button', { name: /Channels/ }).textContent).toContain('6239k');
    expect(within(sheet).getByRole('button', { name: /My IPTVs/ }).textContent).toContain('417');
    fireEvent.click(within(sheet).getByRole('button', { name: /Channels/ }));
    expect(go).toHaveBeenCalledWith('channels');
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('More is lit when the page is not one of the four', () => {
    render(<MobileNav activeTab="channels" setActiveTab={() => {}} />);
    expect(screen.getByRole('button', { name: 'More' }).className).toContain('text-cyan-300');
  });
});
