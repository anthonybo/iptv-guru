/**
 * A proxied live stream is closed only when no video has come for a while, never because it
 * has been playing for long. One timer used to cover the whole stream, so the picture froze
 * at 90 s with both connections left open.
 */
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { PassThrough } = require('node:stream');
const express = require('express');
const H = require('./helpers/streamHarness');
const { fetchForPlayer, closeWhenIdle } = require('../routes/stream/upstream');

const IDLE_MS = 400;
let provider, server, base, silentOpen = 0, idles = 0;
before(async () => {
  provider = await H.startProvider();
  const app = express();
  app.get('/silent-provider', (req, res) => {
    silentOpen += 1; res.on('close', () => { silentOpen -= 1; }); res.write('one chunk, then nothing');
  });
  app.get('/play', async (req, res) => {
    try {
      const up = await fetchForPlayer(req.query.u, {}, res);
      const pass = new PassThrough();
      up.body.on('error', () => pass.destroy());
      closeWhenIdle(pass, res, IDLE_MS, () => { idles += 1; });
      up.body.pipe(pass).pipe(res);
    } catch { res.end(); }
  });
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { provider.close(); server.closeAllConnections(); server.close(); });
const play = (u) => H.request(`${base}/play?u=${encodeURIComponent(u)}`);

test('a stream that keeps sending plays on well past the limit', async () => {
  const res = await play(`${provider.base}/endless/x`);
  await H.sleep(IDLE_MS * 3);
  const at = res.received;
  await H.sleep(200);
  assert.ok(res.received > at, 'still receiving');
  assert.equal(idles, 0);
  res.hangUp();
  assert.ok(await H.until(() => provider.open['/endless/x'] === 0, 2000));
});

test('a stream gone silent closes the player and the provider', async () => {
  const res = await play(`${base}/silent-provider`);
  assert.equal(silentOpen, 1);
  const ended = await Promise.race([res.body.then(() => true), H.sleep(3000).then(() => false)]);
  assert.ok(ended, 'the player is told, so it can reconnect');
  assert.equal(idles, 1);
  assert.ok(await H.until(() => silentOpen === 0, 2000), 'the provider connection is closed too');
});

test('a player that leaves before the provider answers still hangs up on it', async () => {
  let open = 0;
  const slow = require('node:http').createServer((q, r) => { open += 1; r.on('close', () => { open -= 1; }); });
  await new Promise((r) => { slow.listen(0, '127.0.0.1', r); });
  const req = require('node:http').get(`${base}/play?u=${encodeURIComponent(`http://127.0.0.1:${slow.address().port}/`)}`);
  req.on('error', () => {});
  assert.ok(await H.until(() => open === 1, 2000));
  req.destroy();
  assert.ok(await H.until(() => open === 0, 2000));
  slow.close();
});
