import { describe, expect, it } from 'vitest';
import { addToTodo, loadTodo, takeFromTodo, toLine, todoByHost } from './bulkTodo';
import { parseBulkSources } from '../../utils/bulkSourceParser';

const memory = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};
const x = (host, user, pass = 'p@ss&1') => ({ type: 'xtream', server: `http://${host}:8080`, username: user, password: pass });

describe('bulk add to-do list', () => {
  it('writes each account back as a line the parser reads the same way, including odd characters and Stalker MACs', () => {
    const entries = [x('a.tv', 'u+1'), { type: 'stalker', server: 'http://s.tv:8080/c/', mac: '00:1A:79:AA:BB:CC' }];
    const back = parseBulkSources(entries.map(toLine).join('\n')).entries;
    expect(back.map(({ type, server, username, password, mac }) => ({ type, server, username, password, mac }))).toEqual([
      { type: 'xtream', server: 'http://a.tv:8080', username: 'u+1', password: 'p@ss&1', mac: undefined },
      { type: 'stalker', server: 'http://s.tv:8080/c/', username: undefined, password: undefined, mac: '00:1A:79:AA:BB:CC' },
    ]);
  });

  it('keeps one copy of each account, groups by server biggest first, and takes accounts off when loaded', () => {
    const s = memory();
    addToTodo([x('a.tv', '1'), x('a.tv', '2'), x('b.tv', '3')], s);
    addToTodo([x('a.tv', '1'), x('a.tv', '4')], s);
    expect(loadTodo(s)).toHaveLength(4);
    expect(todoByHost(loadTodo(s))).toEqual([{ host: 'a.tv:8080', count: 3 }, { host: 'b.tv:8080', count: 1 }]);
    const { taken, items } = takeFromTodo((i) => i.username === '2' || i.username === '3', s);
    expect(taken.map((i) => i.username)).toEqual(['2', '3']);
    expect(items.map((i) => i.username)).toEqual(['1', '4']);
    expect(loadTodo(s).map((i) => i.username)).toEqual(['1', '4']);
    takeFromTodo(() => true, s);
    expect(loadTodo(s)).toEqual([]);
  });
});
