// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, createEvent, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FavoritesStrip, { computePresetCounts } from './FavoritesStrip';

const fav = (id, position, extra) => ({ id, name: `Ch ${id}`, sourceType: 'xtream', sourceId: 1, channelId: `c${id}`, sourceUsername: 'u', sourceUrl: 'http://H.tv/x', position, ...extra });
// Strip order: chip 1, folder 10 (chips 4 and 3), chip 2
const FAVS = [fav(1, 0), fav(2, 2), fav(3, 0, { folderId: 10, folderPosition: 1, lastPlayedAt: '2026-01-02' }), fav(4, 0, { folderId: 10, folderPosition: 0, lastPlayedAt: '2026-01-01' })];
const FOLDERS = [{ id: 10, name: 'News', position: 1 }];
let props;
beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const f = (v) => vi.fn(async () => v);
  props = {
    favorites: FAVS, folders: FOLDERS, streams: [], streamOrder: {}, onPlay: f(true), onRemove: f(), onCreateFolder: f(11), onRenameFolder: f(),
    onDeleteFolder: f(), onMoveFavorite: f(), onReorderTopLevel: f({ ok: true }),
  };
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const mount = (extra) => render(<FavoritesStrip {...props} {...extra} />);
const chip = (id) => [...document.querySelectorAll('button[draggable]')].find((b) => b.textContent.includes(`Ch ${id}`));
const folder = (id = 10) => document.querySelector(`[data-folder-chip-id="${id}"]`);
const text = (el) => el.textContent.replace(/\u00a0/g, ' ');
const gap = (i) => document.querySelector(`[data-drop-separator-position="${i}"]`);
const transfer = () => { const d = {}; return { setData: (k, v) => { d[k] = v; }, getData: (k) => d[k] || '', effectAllowed: '', dropEffect: '' }; };
const drag = async (from, to) => {
  const dataTransfer = transfer();
  fireEvent.dragStart(from, { dataTransfer });
  fireEvent.dragEnter(to, { dataTransfer });
  const over = createEvent.dragOver(to, { dataTransfer });
  fireEvent(to, over);
  expect(over.defaultPrevented).toBe(true);          // or the browser never sends the drop
  await act(async () => { fireEvent.drop(to, { dataTransfer }); });
  return dataTransfer;
};

describe('the strip', () => {
  it('puts chips and folders in one order and counts them', () => {
    mount();
    expect([...document.querySelectorAll('button[draggable], [data-folder-chip-id]')].map((e) => text(e))).toEqual(['CCh 1', 'CNews[ 02 ]', 'CCh 2']);
    expect(computePresetCounts(FAVS, FOLDERS)).toEqual({ topLevelCount: 3, totalChannelCount: 4, folderCount: 1 });
    expect(computePresetCounts()).toEqual({ topLevelCount: 0, totalChannelCount: 0, folderCount: 0 });
  });

  it('invites you to save something when it is empty', () => {
    mount({ favorites: [], folders: [] });
    expect(screen.getByText(/No presets yet/)).toBeTruthy();
  });

  it('plays a chip, one at a time', async () => {
    let finish;
    props.onPlay.mockImplementation(() => new Promise((r) => { finish = r; }));
    mount();
    fireEvent.click(chip(1)); fireEvent.click(chip(2));
    expect(props.onPlay.mock.calls).toEqual([[FAVS[0]]]);
    await act(async () => finish(true));
    fireEvent.click(chip(2));
    expect(props.onPlay).toHaveBeenLastCalledWith(FAVS[1]);
  });

  it('shows which tile a channel is in, and does not play it again', () => {
    mount({ streams: [{ sourceId: 1, id: 'c1' }, { sourceId: 1, id: 'c2' }], streamOrder: { '1_c1_': 3 } });
    expect(chip(1).textContent).toContain('#4');
    expect(chip(2).textContent).toContain('#2');
    expect(chip(1).title).toBe('Playing in tile 4 · @u · h.tv');
    fireEvent.click(chip(1));
    expect(props.onPlay).not.toHaveBeenCalled();
  });

  it('removes a chip without playing it', async () => {
    mount();
    await act(async () => { fireEvent.click(within(chip(1)).getByTitle('Remove from presets')); });
    expect(props.onRemove).toHaveBeenCalledWith(1);
    expect(props.onPlay).not.toHaveBeenCalled();
  });

  it('a folder plays its most recently played channel', async () => {
    mount();
    await act(async () => { fireEvent.click(screen.getByTitle(/^News — 2 channels/)); });
    expect(props.onPlay).toHaveBeenCalledWith(FAVS[2]);
  });
});

describe('dragging', () => {
  it('a chip onto a chip makes a folder and asks for its name', async () => {
    const { rerender } = mount();
    const dt = await drag(chip(1), chip(2));
    expect(JSON.parse(dt.getData('text/plain'))).toEqual({ kind: 'chip', favId: 1, fromFolderId: null });
    expect(props.onCreateFolder).toHaveBeenCalledWith({ name: 'Ch 2', memberIds: [2, 1] });
    rerender(<FavoritesStrip {...props} folders={[...FOLDERS, { id: 11, name: 'Ch 2', position: 5 }]} />);
    const box = within(folder(11)).getByRole('textbox');
    fireEvent.change(box, { target: { value: ' Sports ' } });
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }); });
    expect(props.onRenameFolder).toHaveBeenCalledWith(11, 'Sports');
  });

  it('a chip onto a folder joins it', async () => {
    mount();
    await drag(chip(1), folder());
    expect(props.onMoveFavorite).toHaveBeenCalledWith(1, { folderId: 10, position: -1 });
  });

  const C1 = { kind: 'chip', id: 1 }, C2 = { kind: 'chip', id: 2 }, F = { kind: 'folder', id: 10 };
  it.each([
    ['the first chip to the end', () => chip(1), () => gap(3), [F, C2, C1]],
    ['the first chip past the folder', () => chip(1), () => gap(2), [F, C1, C2]],
    ['the last chip to the front', () => chip(2), () => gap(0), [C2, C1, F]],
    ['a folder onto a chip', () => folder(), () => chip(1), [F, C1, C2]],
    ['a folder to the end', () => folder(), () => gap(3), [C1, C2, F]],
  ])('reorders %s', async (_, from, to, order) => {
    mount();
    await drag(from(), to());
    expect(props.onReorderTopLevel.mock.calls).toEqual([[order]]);
    expect(props.onCreateFolder).not.toHaveBeenCalled();
  });

  it('does nothing when dropped where it already is, or on itself', async () => {
    mount();
    await drag(chip(1), gap(0)); await drag(chip(1), gap(1)); await drag(chip(1), chip(1));
    await drag(folder(), folder());
    [props.onReorderTopLevel, props.onCreateFolder, props.onMoveFavorite].forEach((f) => expect(f).not.toHaveBeenCalled());
  });

  it('marks the target only while something is over it', () => {
    mount();
    const dataTransfer = transfer();
    fireEvent.dragStart(chip(1), { dataTransfer });
    fireEvent.dragEnter(chip(2), { dataTransfer });
    fireEvent.dragEnter(chip(2).firstChild, { dataTransfer });    // into a child, still inside
    fireEvent.dragLeave(chip(2).firstChild, { dataTransfer });
    expect(chip(2).textContent).toContain('+ GRP');
    fireEvent.dragLeave(chip(2), { dataTransfer });
    expect(chip(2).textContent).not.toContain('+ GRP');
    fireEvent.dragEnter(folder(), { dataTransfer });
    expect(folder().textContent).toContain('+ ADD');
    fireEvent.dragEnd(chip(1));
    expect(text(folder())).toContain('[ 02 ]');
  });
});

describe('an open folder', () => {
  const open = (extra) => { mount(extra); fireEvent.click(within(folder()).getByTitle('Expand folder')); return screen.getByRole('dialog', { name: 'News preset folder' }); };
  const line = (d, id) => within(d).getAllByRole('listitem').find((l) => l.textContent.includes(`Ch ${id}`));

  it('lists its channels in order, outside the strip, and closes on Escape or a click elsewhere', () => {
    let d = open();
    expect(d.parentElement).toBe(document.body);
    expect(within(d).getAllByRole('listitem').map((l) => l.textContent)).toEqual(['CCh 4@u · h.tv', 'CCh 3@u · h.tv']);
    fireEvent.mouseDown(d); fireEvent.mouseDown(folder());
    expect(screen.queryByRole('dialog')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByTitle('Expand folder'));
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('plays a channel and closes; moves one out; removes one', async () => {
    let d = open();
    await act(async () => { fireEvent.click(within(line(d, 3)).getByTitle('Move out of folder')); });
    expect(props.onMoveFavorite).toHaveBeenCalledWith(3, { folderId: null, position: -1 });
    await act(async () => { fireEvent.click(within(line(d, 4)).getByTitle('Remove preset entirely')); });
    expect(props.onRemove).toHaveBeenCalledWith(4);
    await act(async () => { fireEvent.click(within(line(d, 4)).getByTitle('Play Ch 4')); });
    expect(props.onPlay).toHaveBeenCalledWith(FAVS[3]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('renames, and asks before deleting', async () => {
    const d = open();
    fireEvent.click(within(d).getByTitle('Click to rename'));
    fireEvent.change(within(d).getByRole('textbox'), { target: { value: 'Local' } });
    await act(async () => { fireEvent.keyDown(within(d).getByRole('textbox'), { key: 'Enter' }); });
    expect(props.onRenameFolder).toHaveBeenCalledWith(10, 'Local');
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await act(async () => { fireEvent.click(within(d).getByTitle(/^Delete folder/)); });
    expect(confirm).toHaveBeenCalledWith('Delete folder "News"? Its 2 presets will return to the strip.');
    expect(props.onDeleteFolder).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    await act(async () => { fireEvent.click(within(d).getByTitle(/^Delete folder/)); });
    expect(props.onDeleteFolder).toHaveBeenCalledWith(10);
  });

  it.each([
    ['the empty strip', () => gap(0).parentElement, { folderId: null, position: -1 }],
    ['a gap', () => gap(2), { folderId: null, position: 2 }],
    ['before a chip', () => chip(2), { folderId: null, position: 2 }],
    ['another folder', () => folder(12), { folderId: 12, position: -1 }],
  ])('dragging a channel out onto %s moves it there', async (_, to, target) => {
    const d = open({ folders: [...FOLDERS, { id: 12, name: 'Other', position: 9 }] });
    await drag(line(d, 3).firstChild, to());
    expect(props.onMoveFavorite.mock.calls).toEqual([[3, target]]);
  });

  it('dropping it back on its own folder does nothing', async () => {
    const d = open();
    await drag(line(d, 3).firstChild, folder());
    expect(props.onMoveFavorite).not.toHaveBeenCalled();
  });
});
