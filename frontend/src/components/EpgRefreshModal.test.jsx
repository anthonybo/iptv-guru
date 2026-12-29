// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import EpgRefreshModal from './EpgRefreshModal';

const sources = [
  { id: 1, name: 'Alpha', url: 'https://www.a.com/x.xml', status: 'complete', channels: 1200, programs: 34000 },
  { id: 2, name: 'Beta', url: 'http://b.org/x.xml', status: 'pending', verified: false },
  { id: 3, name: 'Gamma', url: 'c.net/y', status: 'failed', error: 'timed out' },
  { id: 4, name: 'Delta', enabled: false }
];
const progress = (over = {}) => ({ status: 'refreshing', sources, currentSource: 2, totalSources: 3, currentMessage: '', error: null, ...over });
const show = (over, onClose = () => {}) => render(<EpgRefreshModal isOpen onClose={onClose} progress={progress(over)} />);
const row = (name) => screen.getAllByText(name).map((n) => n.closest('li')).find(Boolean);
const chip = (name) => row(name).querySelector('span.rounded-md').textContent;
const strip = () => document.querySelector('.px-4.pt-3').textContent;

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-01-10T12:00:00Z') });
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => { cleanup(); vi.useRealTimers(); delete Element.prototype.scrollIntoView; });

describe('EpgRefreshModal', () => {
  it('shows nothing while closed, and survives no progress at all', () => {
    const { container, rerender } = render(<EpgRefreshModal isOpen={false} progress={progress()} />);
    expect(container.innerHTML).toBe('');
    rerender(<EpgRefreshModal isOpen />);
    expect(screen.getByText('Scanning configuration')).toBeTruthy();
  });

  it('gives each source its state, host and counts', () => {
    show();
    expect(['Alpha', 'Beta', 'Gamma', 'Delta'].map(chip)).toEqual(['COMPLETE', 'PENDING', 'FAILED', 'DISABLED']);
    expect(row('Alpha').textContent).toContain('a.com1,200·34,000prog');
    expect(row('Beta').textContent).toContain('Unverified');
    expect(row('Gamma').textContent).toContain('c.net');
    expect(row('Delta').textContent).toContain('no host');
    expect(screen.getByText('1 ok')).toBeTruthy();
    expect(screen.getByText('1 fail')).toBeTruthy();
    expect(screen.getByText('1 queue')).toBeTruthy();
    expect(screen.getByText(/sources · 67%/)).toBeTruthy();
  });

  it.each([
    ['[Beta] Parsed 5,450 channels, 110,000 programs (streaming)', 'Parsing XMLTVBeta5,450ch·110,000prog'],
    ['[Beta] Inserted 2,866 channels', 'Inserting channelsBetainserting2,866channels'],
    ['[Beta] Downloaded 150.80 MB...', 'DownloadingBeta150.80MB downloaded'],
    ['Processing source 2/3: Beta', 'WorkingBeta'],
    ['Downloading Beta...', 'WorkingBeta'],
    ['Parsing Beta...', 'WorkingBeta'],
    ['Clearing old data for Beta...', 'WorkingBeta'],
    ['✓ Completed Beta: 1 channels, 2 programs', 'WorkingBeta'],
    ['✗ Failed Beta: broken', 'WorkingBeta']
  ])('reads "%s"', (currentMessage, text) => {
    show({ currentMessage });
    expect(strip()).toBe(text);
    expect(chip('Beta')).toBe('LOADING'); // the named row lights up though its stored state is still pending
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'smooth' });
  });

  it('falls back to the last known name, then to the raw message', () => {
    show({ currentMessage: 'odd news', currentSourceName: 'Beta' });
    expect(strip()).toBe('WorkingBeta');
    cleanup();
    show({ currentMessage: 'odd news' });
    expect(strip()).toBe('Workingodd news');
  });

  it('never relights a finished or failed row', () => {
    show({ currentMessage: '[Alpha] Inserted 5 channels' });
    expect(chip('Alpha')).toBe('COMPLETE');
  });

  it('names the other phases', () => {
    for (const [over, text] of [
      [{ status: 'starting' }, 'InitialisingResolving configured sources…'],
      [{ status: 'polling' }, "Awaiting backendParser still running — backend hasn't streamed completion yet"],
      [{ status: 'complete' }, 'Refresh completeAll sources processed'],
      [{ error: 'no disk' }, 'Refresh failedno disk']
    ]) { show(over); expect(strip()).toBe(text); cleanup(); }
  });

  it('counts the time while active, stops on complete, and restarts after closing', () => {
    const { rerender } = show();
    act(() => { vi.advanceTimersByTime(65000); });
    expect(screen.getAllByText('01:05')).toHaveLength(2);
    rerender(<EpgRefreshModal isOpen progress={progress({ status: 'complete' })} />);
    act(() => { vi.advanceTimersByTime(65000); });
    expect(screen.getAllByText('01:05')).toHaveLength(2);
    expect(vi.getTimerCount()).toBe(0);
    rerender(<EpgRefreshModal isOpen={false} progress={progress({ status: 'complete' })} />);
    rerender(<EpgRefreshModal isOpen progress={progress({ status: 'complete' })} />);
    expect(screen.queryByText('01:05')).toBeNull();
  });

  it('counts from the moment it opens, also when it was closed as "starting"', () => {
    const { rerender } = render(<EpgRefreshModal isOpen={false} onClose={() => {}} progress={progress({ status: 'starting' })} />);
    act(() => { vi.advanceTimersByTime(60000); });
    rerender(<EpgRefreshModal isOpen onClose={() => {}} progress={progress({ status: 'starting' })} />);
    act(() => { vi.advanceTimersByTime(5000); });
    expect(screen.getAllByText('00:05')).toHaveLength(2);
  });

  it('shrinks to a dock and back', () => {
    show({ currentMessage: '[Beta] Inserted 5 channels' });
    fireEvent.click(screen.getByTitle('Minimize'));
    expect(screen.getByRole('button', { name: /EPG Refresh/ }).textContent).toBe('EPG Refresh00:002 / 3on Beta');
    fireEvent.click(screen.getByTitle('Expand'));
    expect(screen.getByText('Overall progress')).toBeTruthy();
  });

  it('closes from Done, the cross, or Dismiss after a failure', () => {
    const onClose = vi.fn();
    show({ status: 'complete' }, onClose);
    expect(screen.queryByTitle('Minimize')).toBeNull();
    fireEvent.click(screen.getByText('Done'));
    fireEvent.click(screen.getByTitle('Close'));
    cleanup();
    show({ error: 'no disk' }, onClose);
    fireEvent.click(screen.getByText('Dismiss'));
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it('opens the full error of a failed row', () => {
    show();
    fireEvent.click(screen.getByTitle('Show full error'));
    expect(screen.getAllByText('timed out')).toHaveLength(2);
    // In the flow of the row: the row clips anything placed outside it.
    expect(screen.getAllByText('timed out')[1].className).not.toContain('absolute');
    fireEvent.click(screen.getByTitle('Collapse'));
    expect(screen.getAllByText('timed out')).toHaveLength(1);
  });

  it('names the source from the background sync\'s own steps, and spins only its icon', () => {
    for (const verb of ['Checking', 'Downloading', 'Reading', 'Loading']) {
      show({ currentMessage: `${verb} Beta` });
      expect(chip('Beta')).toBe('LOADING');
      const icon = row('Beta').querySelector('svg.animate-spin');
      expect(icon).toBeTruthy();
      expect(icon.parentElement.getAttribute('style')).toBeNull();
      cleanup();
    }
  });
});
