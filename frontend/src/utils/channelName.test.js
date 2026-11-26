import { describe, expect, it } from 'vitest';
import { isDivider, parseChannelName } from './channelName';

// Real names from the catalog, 2026-11-23.
const now = new Date('2026-11-23T21:00:00');
const p = (raw) => {
  const r = parseChannelName(raw, { now });
  return { name: r.name, region: r.region, quality: r.quality, label: r.label, slot: r.slot, stale: r.stale };
};

describe('parseChannelName', () => {
  it('splits region prefixes and quality suffixes off the name', () => {
    expect(p('SP - ESPN 2 HD')).toMatchObject({ name: 'ESPN 2', region: 'SP', quality: 'HD' });
    expect(p('UK - TNT SPORTS ESPN UHD')).toMatchObject({ name: 'TNT SPORTS ESPN', region: 'UK', quality: 'UHD' });
    expect(p('SP - ESPN (ACCN) HD')).toMatchObject({ name: 'ESPN (ACCN)', region: 'SP', quality: 'HD' });
  });

  it('keeps a league label as a label, not a region', () => {
    expect(p('NCAAF 03: ESPNU')).toMatchObject({ name: 'ESPNU', label: 'NCAAF 03', region: null });
  });

  it('reads an event slot: the event, its slot, and whether that date has passed', () => {
    expect(p('US (ESPN 075) | Providence vs. Seton Hall (2026-02-11 19:30:00)'))
      .toMatchObject({ name: 'Providence vs. Seton Hall', region: 'US', slot: 'ESPN 075', stale: true });
    expect(p('US (ESPN+ 002) | US Open: Press Conferences (2026-11-23 12:00:00)')).toMatchObject({ stale: false });
  });

  it("reads the '@ Jul 24 3:30 AM :ESPN+ 01' slot style: event, slot, and stale once the day has passed", () => {
    // Only an UPPERCASE prefix is a league label; a mixed-case one stays in the name.
    expect(p('ESPN Radio: ESPN Radio @ Jul 24 10:00 AM :ESPN+ 08')).toMatchObject({ name: 'ESPN Radio: ESPN Radio', label: null, slot: 'ESPN+ 08', stale: true });
    expect(p('NFL FLAG: Rockford IL Bears vs Ocala FL Bucs @ Jul 24 11:00 AM :ESPN+ 11')).toMatchObject({ name: 'Rockford IL Bears vs Ocala FL Bucs', label: 'NFL FLAG', stale: true });
    expect(p('NBA: Lakers vs Celtics @ Nov 23 7:30 PM :ESPN+ 03')).toMatchObject({ name: 'Lakers vs Celtics', slot: 'ESPN+ 03', stale: false });
    // December is ahead of a November 23 "now", so it is this year's, not stale.
    expect(p('NBA: Finals Preview @ Dec 2 8:00 PM :ESPN+ 09')).toMatchObject({ stale: false });
  });

  it('leaves plain names alone, including ones that end in a word like HD on their own', () => {
    expect(p('Cartoon Toons')).toMatchObject({ name: 'Cartoon Toons', region: null, quality: null });
    expect(p('HD')).toMatchObject({ name: 'HD', quality: null });
  });

  it('drops M3U attributes a broken playlist left in the name, keeping the logo', () => {
    const r = parseChannelName('clasificación | Cámara On Board F1" tvg-logo="http://www.1play.cool:25461/images/bd19.png" group-title="PPV', { now });
    expect(r.name).toBe('clasificación | Cámara On Board F1');
    expect(r.logo).toBe('http://www.1play.cool:25461/images/bd19.png');
  });

  it('decodes URL-encoded names', () => {
    expect(p('0%20FM')).toMatchObject({ name: '0 FM' });
    expect(p('100%')).toMatchObject({ name: '100%' });
  });

  it('knows a divider row from a channel', () => {
    expect(isDivider('##### ESPN PLAY #####')).toBe(true);
    expect(isDivider('=== USA ===')).toBe(true);
    expect(isDivider('ESPN 2')).toBe(false);
  });
});
