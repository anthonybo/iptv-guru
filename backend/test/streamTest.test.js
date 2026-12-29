/**
 * services/streamTest.js: the IPTV page's stream test, shared with bulk add's
 * Check accounts (2026-11-03). ffprobe is faked through testChannel's `exec`.
 */
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
const { test } = require('node:test');
const assert = require('node:assert');
const { testChannel, pickTestChannels, verdictOf } = require('../services/streamTest');

const URL_WITH_CREDS = 'http://srv.tv:8080/live/alice/s3cret/101.ts';
const channel = { channel_id: 'xtream_101', name: 'US: CNN HD', group_title: 'USA NEWS', stream_url: URL_WITH_CREDS, source_type: 'xtream' };
// ffprobe failing the way it does: exit code 1, its message on stderr.
const failing = (stderr, extra = {}) => async () => { throw Object.assign(new Error(`Command failed: ffprobe ... ${URL_WITH_CREDS}`), { code: 1, stderr, ...extra }); };

test('a channel with a video stream passes, with its resolution', async () => {
  const r = await testChannel(channel, { exec: async () => ({ stdout: JSON.stringify({ streams: [{ codec_name: 'h264', width: 1920, height: 1080 }] }) }) });
  assert.strictEqual(r.status, 'passed');
  assert.strictEqual(r.resolution, '1080p');
});

test('an unusual 4xx (456 on zzportal, 2026-11-03) is a rejected stream, not "HTTP 444"', async () => {
  const r = await testChannel(channel, { exec: failing(`${URL_WITH_CREDS}: Server returned 4XX Client Error, but not one of 40{0,1,3,4}\n`) });
  assert.strictEqual(r.errorType, 'blocked');
  assert.strictEqual(r.error, 'Provider rejected stream (HTTP 4xx — IP block / anti-leech)');
});

test('when ffprobe names the code, the reason carries it', async () => {
  const stderr = `[http @ 0x1] HTTP error 458 Unknown\n${URL_WITH_CREDS}: Server returned 4XX Client Error, but not one of 40{0,1,3,4}\n`;
  const r = await testChannel(channel, { exec: failing(stderr) });
  assert.strictEqual(r.error, 'Provider rejected stream (HTTP 458 — IP block / anti-leech)');
  const r444 = await testChannel(channel, { exec: failing('HTTP error 444 No Response\n') });
  assert.strictEqual(r444.error, 'Provider rejected stream (HTTP 444 — IP block / anti-leech)');
});

test("other failures keep ffprobe's reason without the URL, which holds the username and password", async () => {
  const r = await testChannel(channel, { exec: failing(`${URL_WITH_CREDS}: Input/output error\n`) });
  assert.strictEqual(r.errorType, 'other');
  assert.strictEqual(r.error, 'Input/output error');
  assert.ok(!r.error.includes('s3cret'));
});

test('digits in the address or in ffprobe\'s own labels are not an HTTP status', async () => {
  for (const n of ['401', '403', '404', '444']) {
    const stderr = `[http @ 0x7f${n}0] Stream ends prematurely\nhttp://srv.tv:3${n}/live/al${n}/s-${n}/${n}.ts: Input/output error\n`;
    const r = await testChannel(channel, { exec: failing(stderr) });
    assert.strictEqual(r.errorType, 'other', n);
  }
  const real = await testChannel(channel, { exec: failing('[http @ 0x1] HTTP error 404 Not Found\nhttp://srv.tv:3444/live/a/b/1.ts: Server returned 404 Not Found\n') });
  assert.strictEqual(real.error, 'HTTP 404 Not Found');
});

test('403 is auth, and a killed ffprobe is a timeout', async () => {
  assert.strictEqual((await testChannel(channel, { exec: failing('Server returned 403 Forbidden (access denied)\n') })).error, 'HTTP 403 Forbidden');
  const t = await testChannel(channel, { exec: failing('', { killed: true, signal: 'SIGTERM' }) });
  assert.strictEqual(t.errorType, 'timeout');
});

test('ffprobe that cannot run is our problem: it throws instead of failing the channel', async () => {
  await assert.rejects(
    testChannel(channel, { exec: async () => { throw Object.assign(new Error('spawn ffprobe ENOENT'), { code: 'ENOENT' }); } }),
    (e) => e.isToolingFailure === true,
  );
});

test("the page's verdict: all pass healthy, half or more partial, some degraded, none failing", () => {
  assert.deepStrictEqual([verdictOf(5, 5), verdictOf(3, 5), verdictOf(1, 5), verdictOf(0, 5), verdictOf(0, 0)],
    ['healthy', 'partial', 'degraded', 'failing', 'failing']);
});

test("the page's picks: five, one per category first, no adult category or event feed", () => {
  const rows = [
    { channel_id: 'a', name: 'US: CNN HD', group_title: 'USA NEWS' },
    { channel_id: 'b', name: 'US: Fox News HD', group_title: 'USA NEWS' },
    { channel_id: 'c', name: 'Lakers vs Celtics', group_title: 'USA NEWS' },
    { channel_id: 'd', name: 'Hot Channel', group_title: 'XXX ADULT' },
    { channel_id: 'e', name: 'UK: BBC One', group_title: 'UK' },
    { channel_id: 'f', name: 'Local 1', group_title: '' },
    { channel_id: 'g', name: 'US: ESPN HD', group_title: 'USA SPORTS' },
    { channel_id: 'h', name: 'UK: BBC Two', group_title: 'UK' },
  ];
  // Best of each category (CNN 45, ESPN 45, Local 1 0, BBC One -5 for UK),
  // then the ranking tops it up (Fox 45). With fewer than five eligible
  // channels the page would fall back to all of them, adult included.
  const picks = pickTestChannels(rows).map((c) => c.channel_id);
  assert.deepStrictEqual(picks, ['a', 'g', 'f', 'e', 'b']);
  assert.deepStrictEqual(pickTestChannels(rows).map((c) => c.channel_id), picks, 'the same five every time');
});
