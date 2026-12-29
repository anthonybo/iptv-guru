// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import useTileOrder from './useTileOrder';

afterEach(cleanup);
const STREAMS = ['a', 'b', 'c', 'd'].map((id) => ({ sourceId: 1, id }));
const key = (id) => `1_${id}_`;
const shown = (r) => STREAMS.map((s) => s.id).sort((x, y) => r.current.streamOrder[key(x)] - r.current.streamOrder[key(y)]).join('');
const drop = (r, from, to) => act(() => r.current.handleDragEnd({ active: { id: key(from) }, over: to && { id: key(to) } }));

it('moves a tile to where it was dropped and shifts the ones between', () => {
  const { result: r } = renderHook(() => useTileOrder(STREAMS));
  act(() => r.current.handleDragStart({ active: { id: key('a') } }));
  expect(r.current.activeId).toBe(key('a'));
  drop(r, 'a', 'c');
  expect(r.current.activeId).toBeNull();
  expect(shown(r)).toBe('bcad');
  drop(r, 'd', 'b');
  expect(shown(r)).toBe('dbca');
});

it('changes nothing when a tile is dropped on itself or outside', () => {
  const { result: r } = renderHook(() => useTileOrder(STREAMS));
  drop(r, 'a', 'a'); drop(r, 'a', null);
  expect(r.current.streamOrder).toEqual({});
});
