// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { classifyLeague, shortLeagueLabel, themeFor } from './AllGames/leagueTheme';
import { shortenErr, stripChannelNumber, formatAge } from './Breaking/breakingText';
import { buildTopLevel, decodeDrag, encodeDrag, hostOf, subtitleFor } from './FavStrip/favStripHelpers';
import { credLabel, favoriteToChannel, typeLabel } from './ChannelPicker/pickerHelpers';

describe('league theme', () => {
  it('finds the sport inside a longer name, and falls back for an unknown one', () => {
    expect(themeFor('Soccer (Women\'s)', null).color).toBe(themeFor('soccer', null).color);
    expect(themeFor('curling', 'X').color).toBe(themeFor(null, 'X').color);
    expect(themeFor('baseball', 'MLB')).toMatchObject({ league: 'MLB', tier: classifyLeague('MLB') });
  });
  it('tells college from pro', () => {
    expect(classifyLeague("NCAA Men's Basketball")).toBe('college');
    expect(classifyLeague('NBA')).not.toBe('college');
  });
  it('shortens league names to fit the badge', () => {
    expect(shortLeagueLabel('NCAA Baseball', 'college')).toBe('NCAA');
    expect(shortLeagueLabel('UEFA Europa League', 'x')).toBe('UEL');
    expect(shortLeagueLabel('Exactly 14 chr', 'x')).toBe('EXACTLY 14 CHR');
    expect(shortLeagueLabel('Fifteen letters', 'x')).toBe('FIFTEEN LETTE…');
    expect(shortLeagueLabel(null, 'x', 'TAG')).toBe('TAG');
  });
});

describe('breaking text', () => {
  it('shortens source errors', () => {
    expect([null, 'HTTP 429', 'got 503 back', 'socket hang up now'].map(shortenErr)).toEqual(['err', '429 rate', '503', 'socket hang ']);
  });
  it('drops a station number, not one that is part of the brand', () => {
    expect(['KCAL 9 LA', 'ABC7', 'FS1', 'ESPN 2', null].map(stripChannelNumber)).toEqual(['KCAL LA', 'ABC', 'FS1', 'ESPN 2', null]);
  });
  it('gives an age in the largest whole unit', () => {
    expect([0, 59, 60, 3599, 3600].map((s) => formatAge(Date.now() - s * 1000 - 5))).toEqual(['0s', '59s', '1m', '59m', '1h']);
    expect(formatAge(null)).toBe('—');
  });
});

describe('favorites strip', () => {
  it('interleaves chips and folders by position and orders a folder by its own positions', () => {
    const top = buildTopLevel(
      [{ id: 1, position: 3 }, { id: 2, position: 0, folderId: 8, folderPosition: 1 }, { id: 3, position: 9, folderId: 8, folderPosition: 0 }, { id: 4 }, { id: 5, folderId: 99 }],
      [{ id: 8, position: 1 }, { id: 9, position: 2 }]
    );
    expect(top.map((t) => (t.kind === 'chip' ? t.fav.id : [t.folder.id, t.children.map((c) => c.id)]))).toEqual([4, [8, [3, 2]], [9, []], 1]);
  });
  it('reads its own drags and ignores anything else', () => {
    const ev = (text) => ({ dataTransfer: { getData: (t) => (t === 'text/plain' ? text : '') } });
    expect(decodeDrag(ev(encodeDrag({ kind: 'chip', favId: 1 })))).toEqual({ kind: 'chip', favId: 1 });
    expect(['', 'http://x', '5'].map((t) => decodeDrag(ev(t)))).toEqual([null, null, null]);
  });
  it('labels an account', () => {
    expect(subtitleFor({ sourceType: 'stalker', sourceMac: 'M', sourceUsername: 'u' })).toBe('M');
    expect(subtitleFor({ sourceUsername: 'u' })).toBe('@u');
    expect(subtitleFor({})).toBe('Source');
    expect([hostOf('http://A.tv:81/x'), hostOf('nope'), hostOf(null)]).toEqual(['a.tv:81', null, null]);
  });
});

describe('channel picker', () => {
  it('turns a favorite back into its channel, using the channel id and not the row id', () => {
    expect(favoriteToChannel({ id: 77, channelId: 'c1', sourceId: 4, name: 'CNN' })).toMatchObject({ id: 'c1', sourceId: 4, name: 'CNN' });
  });
  it('labels accounts and types', () => {
    expect(credLabel({ sourceType: 'stalker', sourceMac: 'M', sourceUsername: 'u' })).toEqual({ kind: 'mac', text: 'M' });
    expect(credLabel({ sourceUsername: 'x'.repeat(31) })).toEqual({ kind: 'user', text: `${'x'.repeat(29)}…` });
    expect(credLabel({})).toBeNull();
    expect([typeLabel('m3u'), typeLabel(null)]).toEqual(['M3u', 'Source']);
  });
});
