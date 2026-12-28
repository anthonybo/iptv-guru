// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import useEpisodeFollow from './useEpisodeFollow';

// A show's episode that stalls carries on with the same episode on the next account that has
// it, and picking another account by hand carries on there too (2026-11-26). Before this a
// stalled episode stopped at "Pick another copy", and a pick only reloaded the episode list.
const src = (id, extra = {}) => ({ source_id: id, source_nickname: `acct${id}`, container_extension: 'mp4', play_state: 'plays', ...extra });
const list = (ids) => [{ season_number: 1, episodes: ids.map(([n, sid]) => ({ episode_number: n, episode_stream_id: sid })) }];
const E3 = { seasonNumber: 1, episode_number: 3, episode_stream_id: 103 };

function setup(sources) {
  const calls = { picked: [], played: [], starts: [], notices: [] };
  let d = {
    data: { sources }, slots: null, activeSource: sources[0], activeSourceId: sources[0].source_id,
    seasons: list([[3, 103]]), seasonsFor: sources[0].source_id, episodesLoading: false, episodesError: null,
    userPickedSourceRef: { current: false },
    setActiveSourceId: (id) => calls.picked.push(id),
    setActiveSeason: () => {},
    handlePlayEpisode: (ep) => calls.played.push(ep.episode_stream_id),
  };
  const tried = { current: new Set() };
  const hook = renderHook((p) => useEpisodeFollow(p), {
    initialProps: { d, kind: 'series', tried, setStartAt: (t) => calls.starts.push(t), setPlayNonce: vi.fn(), setNotice: (n) => calls.notices.push(n) },
  });
  const props = () => ({ d, kind: 'series', tried, setStartAt: (t) => calls.starts.push(t), setPlayNonce: vi.fn(), setNotice: (n) => calls.notices.push(n) });
  // The account switch as the page renders it: first the new account with the old list and not
  // yet loading (the fetch starts in an effect), then loading, then the new list.
  const arrive = (id, seasons) => {
    const s = sources.find((x) => x.source_id === id);
    d = { ...d, activeSourceId: id, activeSource: s };
    hook.rerender(props());
    d = { ...d, episodesLoading: true };
    hook.rerender(props());
    d = { ...d, episodesLoading: false, seasons, seasonsFor: id };
    hook.rerender(props());
  };
  return { hook, calls, arrive, tried };
}

describe('episode carries on across accounts', () => {
  it('a stalled episode moves to the next account, skips one without that episode, and plays it on the one that has it', () => {
    const { hook, calls, arrive } = setup([src(1), src(2), src(3)]);
    act(() => { hook.result.current.onEpisodeStuck(E3, 600, 'stalled'); });
    expect(calls.picked).toEqual([2]);
    arrive(2, list([[1, 201], [2, 202]])); // account 2 hasn't S01E03
    expect(calls.played).toEqual([]);
    expect(calls.picked).toEqual([2, 3]);
    arrive(3, list([[3, 303]]));
    expect(calls.played).toEqual([303]);
    expect(calls.starts.at(-1)).toBe(597);
    expect(calls.notices.at(-1)).toBe('acct1 stalled; switched to acct3.');
  });

  it('nothing plays from the old list while the new account is still loading', () => {
    const { hook, calls } = setup([src(1), src(2)]);
    act(() => { hook.result.current.onEpisodeStuck(E3, 100, 'error'); });
    expect(calls.picked).toEqual([2]);
    expect(calls.played).toEqual([]); // the list on hand is still account 1's
  });

  it("the old account's list is never taken for the new one's (it has the same episode, under the old id)", () => {
    const { hook, calls, arrive } = setup([src(1), src(2)]);
    act(() => { hook.result.current.onEpisodeStuck(E3, 100, 'stalled'); });
    arrive(2, list([[3, 203]]));
    expect(calls.played).toEqual([203]);
  });

  it('when no other working account has the episode it reconnects to the same one, twice, then says so', () => {
    const { hook, calls } = setup([src(1), src(2, { play_state: 'fails' })]);
    for (const at of [100, 200]) {
      act(() => { hook.result.current.onEpisodeStuck(E3, at, 'stalled'); });
      expect(calls.picked).toEqual([]);
      expect(calls.notices.at(-1)).toEqual({ text: 'No other working account has S01E03 · reconnecting to acct1' });
      expect(calls.starts.at(-1)).toBe(at - 3);
    }
    act(() => { hook.result.current.onEpisodeStuck(E3, 300, 'stalled'); });
    expect(calls.notices.at(-1)).toEqual({ text: 'acct1 keeps stalling, and no other working account has S01E03.', stuck: true });
  });

  it('North Woods Law, 2026-11-26: the other accounts lack the episode, so it goes back to the first and reconnects', () => {
    const { hook, calls, arrive } = setup([src(655), src(748), src(50)]);
    act(() => { hook.result.current.onEpisodeStuck(E3, 600, 'stalled'); });
    arrive(748, list([[1, 9001]])); // seasons 12-16 only: no S01E03
    arrive(50, list([[1, 9002]]));
    expect(calls.picked).toEqual([748, 50, 655]);
    expect(calls.notices.at(-1)).toEqual({ text: 'No other working account has S01E03 · reconnecting to acct655' });
    expect(calls.starts.at(-1)).toBe(597);
  });

  it('an account picked by hand mid-episode plays the same episode there, from the same spot', () => {
    const { hook, calls, arrive } = setup([src(1), src(2)]);
    act(() => { hook.result.current.onPickAccount(E3, 1200); });
    arrive(2, list([[3, 203]]));
    expect(calls.played).toEqual([203]);
    expect(calls.starts.at(-1)).toBe(1198);
  });
});
