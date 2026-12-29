import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { buildDummyPrograms } from './dummyPrograms';
import { formatProgramTime } from './programTime';

const zone = process.env.TZ;
beforeAll(() => { process.env.TZ = 'America/Phoenix'; vi.useFakeTimers({ now: new Date('2026-01-10T19:00:00Z') }); });
afterAll(() => { process.env.TZ = zone; vi.useRealTimers(); });

it('writes local three-hour blocks as the UTC time its "+0000" promises', () => {
  const programs = buildDummyPrograms({ name: 'Reelz', iptv_channel_id: 'x1' });
  expect(programs).toHaveLength(56);
  // Midnight in Phoenix is 07:00 UTC.
  expect(programs[0]).toMatchObject({ channel_id: 'dummy_x1', title: 'Reelz', start: '20260110070000 +0000', stop: '20260110100000 +0000' });
});

it('shows them, and the server\'s ISO times, on the local clock', () => {
  expect(['20260110070000 +0000', '20260110000000 -0700', '2026-01-10T07:00:00.000Z'].map(formatProgramTime)).toEqual(Array(3).fill('01/10 00:00'));
  expect(['', null, 'soon'].map(formatProgramTime)).toEqual(['', '', '']);
});
