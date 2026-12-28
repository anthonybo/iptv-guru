import { describe, expect, it, vi } from 'vitest';
import { channelSearchName, channelSearchRequest, isSameChannel, planChannelSearch } from './channelSearch';

describe('channelSearchName', () => {
  it.each([
    ['US | Reelz', 'Reelz'], ['US Reelz ', 'Reelz'], ['US REELZ', 'REELZ'], ['Reelz Channel', 'Reelz'],
    ['US - REELZ HD ◉', 'REELZ'], ['US: REELZ ᴿᴬᵂ', 'REELZ'], ['USA : Reelz | HD', 'Reelz'], ['Reelz HD US', 'Reelz'],
    ['USA | REELZ HD 1080P (TCH+) [638]', 'REELZ'], ['Usa: VIP Reelz Channel HD', 'Reelz'], ['AT&T: REELZ ᴿᴬᵂ', 'REELZ'],
    ['US| REELZ Famous & Infamous FHD ▪ᴘʟᴇx▪', 'REELZ Famous Infamous'],
    ['USA Network', 'USA Network'], ['UK: Sky Sports F1 FHD', 'Sky Sports F1'], ['ESPN+', 'ESPN+'], ['US: A&E HD', 'A&E'],
    ['24/7 | The Office', 'The Office'], ['USA', 'USA'], ['', '']
  ])('%s → %s', (raw, want) => expect(channelSearchName(raw)).toBe(want));

  it('leaves a game alone', () => {
    expect(channelSearchRequest('Minnesota Wild at Edmonton Oilers')).toEqual({
      query: 'Minnesota Wild at Edmonton Oilers', isChannel: false, region: null, mode: 'event'
    });
  });
  it('asks for a channel by brand, except names brand mode would throw away', () => {
    expect(channelSearchRequest('US | Reelz')).toEqual({ query: 'Reelz', isChannel: true, region: 'us', mode: 'brand' });
    expect(channelSearchRequest('24/7 | The Office').mode).toBe('event');
  });
});

describe('isSameChannel', () => {
  it.each([
    ['CA HBO', 'HBO'], ['BRASIL | HBO HD', 'HBO'], ['LATINO - HBO', 'HBO'], ['EX-YU: HBO', 'HBO'], ['(RO) CNN', 'CNN'], ['CNN FHD UK', 'CNN'],
    ['DEPORTES: ESPN | MX', 'ESPN'], ['NCAAF 01: ESPN', 'ESPN'], ['24/7 Star Trek: Discovery', 'Discovery'], ['AMC +', 'AMC']
  ])('%s is not the US %s', (name, wanted) => expect(isSameChannel(name, wanted, 'us')).toBe(false));
  it.each([
    ['ReelzChannel HD', 'Reelz'], ['US - USA NETWORK EAST HD', 'USA Network'], ['USA : Reelz | HD', 'Reelz'], ['Reelz HD US', 'Reelz'], ['(US) CNN', 'CNN'], ['HD | CNN', 'CNN']
  ])('%s is the US %s', (name, wanted) => expect(isSameChannel(name, wanted, 'us')).toBe(true));
  it('finds another copy of an all-day show', () => expect(isSameChannel('24/7: The Office', 'The Office', null, true)).toBe(true));
  it('refuses dividers and copies for another country', () => {
    expect(isSameChannel('##### HBO #####', 'HBO')).toBe(false);
    expect(isSameChannel('AR: HBO', 'HBO', 'us')).toBe(false);
    expect(isSameChannel('AR: HBO', 'HBO')).toBe(true);
    ['USA: HBO HD', 'HBO', 'US| HBO'].forEach((n) => expect(isSameChannel(n, 'HBO', 'us')).toBe(true));
  });
  it('knows other spellings from sister channels', () => {
    ['USA Reelz', 'US| REELZ HD', 'Reelz Channel.', '|USA| REELZ CHANNEL'].forEach((n) => expect(isSameChannel(n, 'Reelz')).toBe(true));
    ['REELZ Famous & Infamous', '24/7 | REELZ Famous & Infamous'].forEach((n) => expect(isSameChannel(n, 'Reelz')).toBe(false));
    expect(isSameChannel('US: ESPN 2 HD', 'ESPN')).toBe(false);
    expect(isSameChannel('REELZ FAMOUS AND INFAMOUS', 'Reelz Famous & Infamous')).toBe(true);
  });
});

describe('planChannelSearch', () => {
  const reelz = { query: 'Reelz', mode: 'brand', region: 'us' };
  it('excludes sister channels and keeps asking until the real one shows up', async () => {
    const list = vi.fn()
      .mockResolvedValueOnce([{ name: 'REELZ Famous & Infamous' }])
      .mockResolvedValueOnce([{ name: 'US: REELZ FAMUS HD' }, { name: 'USA Reelz' }])
      .mockResolvedValueOnce([{ name: 'USA Reelz' }]);
    expect(await planChannelSearch(reelz, list)).toEqual({
      query: 'Reelz', mode: 'brand', excludeChannelNames: ['REELZ Famous & Infamous', 'US: REELZ FAMUS HD']
    });
  });
  it('tries the usual spellings when the bare name finds nothing', async () => {
    const list = vi.fn(async (b) => (b.aliases ? [{ name: 'USA: ESPN HD' }] : []));
    const plan = await planChannelSearch({ query: 'ESPN', mode: 'brand', region: 'us' }, list);
    expect(plan.query).toBe('US: ESPN');
    expect(plan.aliases).toContain('USA ESPN');
  });
  it('says so when there is no other copy', async () => {
    const list = vi.fn().mockResolvedValue([]);
    expect(await planChannelSearch(reelz, list)).toBeNull();
    expect(list).toHaveBeenCalledTimes(2);
  });
});
