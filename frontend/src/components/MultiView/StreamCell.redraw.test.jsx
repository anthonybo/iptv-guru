// @vitest-environment jsdom
import React from 'react';
import { cleanup, render, screen, fireEvent } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ renders: 0, player: null }));
vi.mock('../../IPTVPlayer', () => ({ default: (p) => { h.renders += 1; h.player = p; return null; } }));
vi.mock('./TileScoreline', () => ({ default: ({ event }) => <i data-testid="score">{event.home_score}</i> }));
vi.mock('./TileOSD', () => ({ default: (p) => <button onClick={p.onRefresh}>{p.stream.name}{p.onShowFeeds ? ' feeds' : ''}</button> }));
import { SortableStreamCell } from './StreamCell';

const stream = { id: 'a', sourceId: 1, name: 'ESPN' };
const base = { stream, streamKey: '1_a_', sessionId: 's', isTheatreMode: false, isMuted: true, onRemove: () => {}, onRefresh: () => {} };
afterEach(() => { cleanup(); h.renders = 0; });

describe('a tile redraws only for what it shows', () => {
  it('ignores a new but equal ad-signal list and recreated handlers', () => {
    const { rerender } = render(<SortableStreamCell {...base} adSignals={['logo']} />);
    rerender(<SortableStreamCell {...base} adSignals={['logo']} onRemove={() => {}} onRefresh={() => {}} />);
    expect(h.renders).toBe(1);
  });
  it('still calls the newest handler, and gives the player the same one', () => {
    const old = vi.fn(), now = vi.fn();
    const { rerender } = render(<SortableStreamCell {...base} onRefresh={old} onStreamDead={old} />);
    const given = h.player.onStreamDead;
    rerender(<SortableStreamCell {...base} onRefresh={now} onStreamDead={now} />);
    fireEvent.click(screen.getByRole('button'));
    h.player.onStreamDead('stalled');
    expect(old).not.toHaveBeenCalled();
    expect(now.mock.calls.at(-1)).toEqual(['stalled']);
    expect(now).toHaveBeenCalledTimes(2);
    expect(h.player.onStreamDead).toBe(given);
  });
  it('shows a new score, a new name, and a button that appears', () => {
    const { rerender } = render(<SortableStreamCell {...base} liveEvent={{ home_score: 1 }} />);
    rerender(<SortableStreamCell {...base} liveEvent={{ home_score: 2 }} />);
    expect(screen.getByTestId('score').textContent).toBe('2');
    rerender(<SortableStreamCell {...base} stream={{ ...stream, name: 'TNT' }} onShowFeeds={() => {}} />);
    expect(screen.getByRole('button').textContent).toBe('TNT feeds');
  });
});
