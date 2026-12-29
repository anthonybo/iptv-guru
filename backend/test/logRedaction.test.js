/** The last point where a provider login can be kept out of the log files. */
const { test } = require('node:test');
const assert = require('node:assert');
const { redact } = require('../config/logger');

test('no login survives in any form a provider address takes', () => {
  const lines = [
    'Streaming from http://host.tv:8080/live/USERX/PASSX/123.ts',
    'Streaming from http://host.tv:8080/USERX/PASSX/123',
    'Streaming from http://host.tv:8080/USERX/PASSX/123.ts?token=PASSX...',
    'from: http://host.tv/live/USERX/PAS...', // cut off by substring()
    'http://host.tv/timeshift/USERX/PASSX/60/2026-01-01:10-00/5.ts',
    'http://USERX:PASSX@host.tv/list.m3u',
    'http://host.tv/player_api.php?username=USERX&password=PASSX&action=x',
    'GET /movie/USERX/PASSX/9.mp4',
    'http://host.tv/play/live.php?mac=x&stream=5&play_token=PASSX'
  ];
  for (const line of lines) {
    assert.doesNotMatch(redact(line), /USERX|PASSX|PAS\.\.\./, line);
    if (line.includes('host.tv')) assert.match(redact(line), /host\.tv/, 'still says which provider');
  }
  assert.doesNotMatch(redact('portal.php?mac=00%3A1A%3A79%3AAA%3ABB%3ACC&x=1'), /AA%3ABB/);
});

test('leaves ordinary addresses readable', () => {
  for (const line of ['GET /api/live-events/current 200', 'http://localhost:5001/api/stream/abc', 'https://epg.pw/xmltv/epg_US.xml.gz']) {
    assert.strictEqual(redact(line), line);
  }
});

test('a TV opening a channel of the user\'s own list leaves no login in the access log', () => {
  const { redact } = require('../config/logger');
  assert.equal(redact('GET /den/secret/41.ts 200 - 5 ms'), 'GET /[redacted]/[redacted]/41.ts 200 - 5 ms');
  assert.equal(redact('[REQUEST] GET /live/den/secret/41 from ::1'), '[REQUEST] GET /live/[redacted]/[redacted]/41 from ::1');
  assert.equal(redact('GET /api/things/12 200'), 'GET /api/things/12 200');
});
