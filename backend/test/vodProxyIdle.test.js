/**
 * The VOD proxy ends a response whose provider went silent (2026-11-25), so the
 * player errors and moves to the next copy, but never for a browser that simply
 * stopped reading (backpressure). routes/vodStream.js streamUrlThrough.
 */
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
process.env.VOD_UPSTREAM_IDLE_MS = '600';
const { test, after } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const express = require('express');
const { _streamUrlThrough } = require('../routes/vodStream');

const servers = [];
const listen = (s) => new Promise((r) => { servers.push(s); s.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${s.address().port}`)); });
after(() => { for (const s of servers) s.close(); setTimeout(() => process.exit(0), 100).unref(); });

async function proxyTo(upstreamHandler) {
  const up = await listen(http.createServer(upstreamHandler));
  const app = express();
  app.get('/v', (req, res) => _streamUrlThrough(req, res, `${up}/file.mp4`));
  return `${await listen(http.createServer(app))}/v`;
}

test('a provider that sends some bytes and then goes silent gets cut off, and the player sees the stream end', async () => {
  const url = await proxyTo((req, res) => { res.writeHead(200, { 'content-type': 'video/mp4' }); res.write(Buffer.alloc(1024)); /* then nothing, connection left open */ });
  const t0 = Date.now();
  const outcome = await new Promise((resolve) => {
    http.get(url, (res) => {
      let n = 0;
      res.on('data', (c) => { n += c.length; });
      res.on('end', () => resolve({ how: 'end', n }));
      res.on('error', () => resolve({ how: 'error', n }));
      res.on('aborted', () => resolve({ how: 'aborted', n }));
    }).on('error', () => resolve({ how: 'error' }));
  });
  assert.ok(Date.now() - t0 < 5000, 'cut off within a few seconds of the idle limit');
  assert.strictEqual(outcome.n, 1024);
});

test('a steady provider is never cut off', async () => {
  const url = await proxyTo((req, res) => {
    res.writeHead(200, { 'content-type': 'video/mp4' });
    let i = 0;
    const t = setInterval(() => { res.write(Buffer.alloc(512)); if (++i === 8) { clearInterval(t); res.end(); } }, 300);
  });
  const n = await new Promise((resolve) => http.get(url, (res) => { let k = 0; res.on('data', (c) => { k += c.length; }); res.on('end', () => resolve(k)); }));
  assert.strictEqual(n, 8 * 512, 'all 2.4 s of it arrived though each gap was half the idle limit');
});
