// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const preview = vi.hoisted(() => ({ props: null }));
vi.mock('./PickerPreview', () => ({ default: (p) => { preview.props = p; return <div data-testid="preview">{p.channel.name}</div>; } }));
import ChannelPickerModal from './ChannelPickerModal';

const X = { id: 'x1', sourceId: 1, name: 'Reelz HD', sourceType: 'xtream', sourceName: 'Main', sourceUrl: 'http://Host.tv:80/a', sourceUsername: 'someone', category: 'Movies' };
const S = { id: 's1', sourceId: 2, name: 'Reelz HD', sourceType: 'stalker', sourceMac: '00:1A', sourceUsername: 'x' };
const M = { id: 'm1', sourceId: 3, name: 'Reelz East', sourceType: 'm3u', sourceUrl: 'not a url' };
const FAV = { id: 77, channelId: 'f1', sourceId: 4, name: 'CNN', url: 'http://c', sourceType: 'xtream', sourceName: 'Main' };
let props;
beforeEach(() => {
  preview.props = null;
  props = {
    isOpen: true, isVisible: true, sessionId: 'sess', candidates: [X, S, M], currentQuery: 'reelz', favorites: [FAV],
    onPick: vi.fn(async () => true), onAfterPick: vi.fn(), onSearch: vi.fn(), onToggleFavorite: vi.fn(async () => {}),
    onTestChannel: vi.fn(async (s) => (s === 3 ? { status: 'passed', resolution: '1080p', responseTimeMs: 900 } : { status: 'failed', error: 'no data' })),
    isFavorite: (s, c) => c === 's1', onStatusChange: vi.fn(),
  };
});
afterEach(() => { cleanup(); vi.useRealTimers(); });
const mount = (extra) => render(<ChannelPickerModal {...props} {...extra} />);
const rows = () => [...document.querySelectorAll('ul > li')];
const row = (i) => rows()[i].querySelector('button');
const box = () => screen.getByRole('textbox');
const clear = () => fireEvent.click(screen.getByTitle('Clear input'));

describe('the list', () => {
  it('shows one row per account with its type, account and host', () => {
    mount(); clear();
    expect(rows().map((r) => r.textContent)).toEqual([
      expect.stringContaining('Reelz HD@someoneXtream·Main·host.tv·Movies'),
      expect.stringContaining('Reelz HD00:1AStalker·Source 2'),
      expect.stringContaining('Reelz EastM3u·Source 3'),
    ]);
    expect(document.body.textContent).toContain('Showing all 3 live matches · 2 channels across your accounts');
    expect(document.body.textContent).toContain('3 sources');
    expect(props.onStatusChange).toHaveBeenLastCalledWith({ kind: 'idle', text: '3 results' });
  });

  it('narrows as you type and searches on Enter, but not for the same words again', () => {
    mount();
    expect(box().value).toBe('reelz');
    fireEvent.change(box(), { target: { value: 'east' } });
    expect(rows()).toHaveLength(1);
    expect(document.body.textContent).toContain('1 of 3 match');
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(props.onSearch.mock.calls).toEqual([['east']]);
    fireEvent.change(box(), { target: { value: ' REELZ ' } });
    fireEvent.keyDown(box(), { key: 'Enter' });
    fireEvent.change(box(), { target: { value: 'r' } });
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(props.onSearch).toHaveBeenCalledTimes(1);
  });

  it('follows a search made from outside', () => {
    const { rerender } = mount();
    fireEvent.change(box(), { target: { value: 'mine' } });
    rerender(<ChannelPickerModal {...props} currentQuery="nhl" />);
    expect(box().value).toBe('nhl');
  });

  it('opens on Favorites when there is nothing else to show', async () => {
    mount({ candidates: [], currentQuery: null });
    expect(rows()).toHaveLength(1);
    expect(props.onStatusChange).toHaveBeenLastCalledWith({ kind: 'idle', text: '1 favs' });
    await act(async () => { fireEvent.click(row(0)); });
    expect(props.onPick).toHaveBeenCalledWith({
      id: 'f1', sourceId: 4, name: 'CNN', logo: undefined, url: 'http://c', sourceType: 'xtream', sourceUrl: undefined, sourceUsername: undefined, sourceMac: undefined, sourceName: 'Main',
    });
  });

  it('says it is loading, failed, or empty', () => {
    const { rerender } = mount({ loading: true });
    expect(screen.getAllByText('Scanning your sources…')).toHaveLength(2);
    rerender(<ChannelPickerModal {...props} error="timed out" />);
    expect(screen.getByText('timed out')).toBeTruthy();
    expect(props.onStatusChange).toHaveBeenLastCalledWith({ kind: 'error', text: 'Error' });
    rerender(<ChannelPickerModal {...props} candidates={[]} />);
    expect(screen.getByText('No rows match that filter')).toBeTruthy();
    clear();
    expect(screen.getByText('No matching channels')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button').find((b) => b.textContent.startsWith('Favorites')));
    fireEvent.change(box(), { target: { value: 'zzz' } });
    expect(screen.getByText('No favorites match that filter')).toBeTruthy();
  });
});

describe('picking', () => {
  it('blocks a second pick while one is running, and tells the page only when it worked', async () => {
    let finish;
    props.onPick.mockImplementation(() => new Promise((r) => { finish = r; }));
    mount();
    fireEvent.click(row(0));
    expect(row(1).disabled).toBe(true);
    await act(async () => finish(false));
    expect(props.onAfterPick).not.toHaveBeenCalled();
    fireEvent.click(row(1));
    await act(async () => finish(true));
    expect(props.onPick.mock.calls.map((c) => c[0])).toEqual([X, S]);
    expect(props.onAfterPick).toHaveBeenCalledTimes(1);
  });

  it('marks the channel already in the tile', () => {
    mount({ currentChannelId: 'x1', currentSourceId: 1 });
    expect(row(0).disabled).toBe(true);
    expect(within(rows()[0]).getByText('On air')).toBeTruthy();
  });

  it('the heart saves without picking', async () => {
    mount();
    await act(async () => { fireEvent.click(within(rows()[0]).getByLabelText('Add to favorites')); });
    await act(async () => { fireEvent.keyDown(within(rows()[1]).getByLabelText('Remove from favorites'), { key: 'Enter' }); });
    expect(props.onToggleFavorite.mock.calls).toEqual([[X], [S]]);
    expect(props.onPick).not.toHaveBeenCalled();
  });
});

describe('testing', () => {
  it('keeps the verdict on the row, shows the picture, and can add from there', async () => {
    mount();
    await act(async () => { fireEvent.click(within(rows()[2]).getByLabelText('Test Reelz East')); });
    expect(props.onTestChannel).toHaveBeenCalledWith(3, 'm1');
    expect(props.onPick).not.toHaveBeenCalled();
    expect(within(rows()[2]).getByText('1080p')).toBeTruthy();
    expect(preview.props).toMatchObject({ channel: M, sessionId: 'sess', verdict: { status: 'passed' }, adding: false });
    await act(async () => preview.props.onAdd());
    expect(props.onPick).toHaveBeenCalledWith(M);
    act(() => preview.props.onClose());
    expect(screen.queryByTestId('preview')).toBeNull();
  });

  it('Find working walks down the list, skips known dead ones and stops at the first that plays', async () => {
    vi.useFakeTimers();
    mount();
    await act(async () => { fireEvent.click(within(rows()[0]).getByLabelText('Test Reelz HD')); });
    await act(async () => { fireEvent.click(screen.getByText('Find working')); });
    expect(props.onTestChannel.mock.calls).toEqual([[1, 'x1'], [2, 's1'], [3, 'm1']]);
    expect(screen.getByText('Found Reelz East')).toBeTruthy();
    expect(screen.getAllByText('DEAD')).toHaveLength(2);
    act(() => vi.advanceTimersByTime(4000));
    expect(screen.queryByText('Found Reelz East')).toBeNull();
  });

  it('Stop ends the walk after the current test', async () => {
    let finish;
    props.onTestChannel = vi.fn(() => new Promise((r) => { finish = r; }));
    mount();
    fireEvent.click(screen.getByText('Find working'));
    expect(screen.getByTitle('Stop searching').textContent).toBe('Stop1/3');
    fireEvent.click(screen.getByTitle('Stop searching'));
    await act(async () => finish({ status: 'failed' }));
    expect(props.onTestChannel).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Nothing played — try another search')).toBeTruthy();
  });
});

it('can be closed and opened again without breaking', () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  const view = mount();
  view.rerender(<ChannelPickerModal {...props} isOpen={false} />);
  expect(rows()).toHaveLength(0);
  view.rerender(<ChannelPickerModal {...props} />);
  expect(rows()).toHaveLength(3);
  expect(errors).not.toHaveBeenCalled();
  errors.mockRestore();
});
