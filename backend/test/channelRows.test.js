/**
 * Adding an account must keep every channel. The add paths keyed rows by EPG id,
 * so channels sharing one ("SE: Svt1 HD" / "SE: Svt1 FHD", both svt1.se)
 * collapsed into one: 5,234 of 32,596 channels lost on one account.
 */
const { test } = require('node:test');
const assert = require('node:assert');
const { toDbChannel } = require('../utils/channelRows');

// The shape detailedProgressService builds from get_live_streams.
const xtream = (streamId, name, epg) => ({
  id: `xtream_${streamId}`, name, url: `http://h/live/u/p/${streamId}.ts`,
  groupTitle: 'SE', epgChannelId: epg, tvgId: epg, streamId,
});
const source = { type: 'xtream', url: 'http://h', username: 'u', password: 'p' };

test('channels that share an EPG id keep their own ids, so none are dropped as duplicates', () => {
  const rows = [xtream(1, 'SE: Svt1 HD', 'svt1.se'), xtream(2, 'SE: Svt1 FHD', 'svt1.se'), xtream(3, 'SE: Kanal 5', '')]
    .map((ch) => toDbChannel(ch, source));
  assert.deepStrictEqual(rows.map((r) => r.id), ['xtream_1', 'xtream_2', 'xtream_3']);
  assert.deepStrictEqual(rows.map((r) => r.tvg_id), ['svt1.se', 'svt1.se', '']);
  assert.strictEqual(new Set(rows.map((r) => r.id)).size, 3);
});

test('a channel without its own id still falls back to its EPG id, then its name', () => {
  assert.strictEqual(toDbChannel({ name: 'A', tvgId: 'a.us' }, source).id, 'a.us');
  assert.strictEqual(toDbChannel({ name: 'B' }, source).id, 'B');
});
