// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityBell, ToastContainer, activity, showToast } from './Toast';

// Notifications as a quiet activity log (2026-11-24): toasts used to stack
// top-centre over the Multi-View tiles' title strips.
const App = () => (<><aside style={{ width: 56 }}><ActivityBell /></aside><ToastContainer /></>);
const bell = () => screen.getByRole('button', { name: /^Activity/ });

describe('Activity log and pop', () => {
  beforeEach(() => { sessionStorage.clear(); act(() => activity.clear()); });
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it("successes and info don't pop: they go to the log, and the bell counts them", () => {
    render(<App />);
    act(() => { showToast('Stream refreshed', 'success'); showToast('Feed dropped, trying feed 2 of 6', 'info'); });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(bell().getAttribute('aria-label')).toBe('Activity, 2 new');
    fireEvent.click(bell());
    const log = screen.getByRole('dialog', { name: 'Activity' });
    expect(within(log).getByText('Stream refreshed')).toBeTruthy();
    expect(within(log).getByText('Feed dropped, trying feed 2 of 6')).toBeTruthy();
    expect(bell().getAttribute('aria-label')).toBe('Activity');
  });

  it('a failure pops, small, and stays in the log after it is dismissed', () => {
    render(<App />);
    act(() => showToast('No working stream for that game right now', 'error'));
    const pop = screen.getByRole('alert');
    expect(pop.textContent).toMatch(/No working stream/);
    fireEvent.click(within(pop).getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(bell());
    expect(within(screen.getByRole('dialog', { name: 'Activity' })).getByText(/No working stream/)).toBeTruthy();
  });

  it('a repeat folds into ×N instead of stacking', () => {
    render(<App />);
    act(() => { showToast('Failed to find alternative', 'error'); showToast('Failed to find alternative', 'error'); showToast('Failed to find alternative', 'error'); });
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(within(screen.getByRole('alert')).getByText('×3')).toBeTruthy();
    expect(activity.get().entries).toHaveLength(1);
  });

  it("a success never pops, even with an action: the bell rings and the action waits in the log", () => {
    const onClick = vi.fn();
    render(<App />);
    act(() => showToast('prozpan.live · 5 of 5 streams play', 'success', 3000, { label: 'View Details', onClick }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(document.querySelector('[class*="bellRing"]')).toBeTruthy();
    fireEvent.click(bell());
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Activity' })).getByRole('button', { name: 'View Details' }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('a failure with an action pops on one line with the action as a link', () => {
    const onClick = vi.fn();
    render(<App />);
    act(() => showToast('No working stream for that game right now', 'error', 3000, { label: 'Find another game', onClick }));
    const pop = screen.getByRole('alert');
    fireEvent.click(within(pop).getByRole('button', { name: 'Find another game' }));
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('the pop leaves on its own, but not while the pointer is on it', () => {
    vi.useFakeTimers();
    render(<App />);
    act(() => showToast('Search failed', 'error'));
    const pop = screen.getByRole('alert');
    fireEvent.mouseEnter(pop);
    act(() => { vi.advanceTimersByTime(10000); });
    expect(screen.getByRole('alert')).toBeTruthy();
    fireEvent.mouseLeave(pop);
    act(() => { vi.advanceTimersByTime(6100); });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('the log survives a reload of the page (this browser session)', () => {
    act(() => showToast('Added 2 to Multi-View', 'success'));
    expect(JSON.parse(sessionStorage.getItem('activity-log:v1')).entries[0].message).toBe('Added 2 to Multi-View');
  });
});
