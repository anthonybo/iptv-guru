/**
 * A provider that goes silent or hangs up part-way through a movie is asked for the rest at the
 * same byte, and the browser gets one unbroken file (2026-12-23). services/vodUpstreamRelay.js.
 */
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
process.env.VOD_UPSTREAM_IDLE_MS = '600';
const { test, after } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const crypto = require('node:crypto');
const express = require('express');
const { _streamUrlThrough } = require('../routes/vodStream');

const FILE = crypto.randomBytes(3 * 1024 * 1024);
const servers = [];
const listen = (s) => new Promise((r) => { servers.push(s); s.listen(0, '127.0.0.1', () => r(s.address().port)); });
after(() => { for (const s of servers) { s.closeAllConnections(); s.close(); } setTimeout(() => process.exit(0), 100).unref(); });

/** behave(n, res, bytes): n = which request this is (1 = first). Returns the ranges asked for. */
async function setup(behave, { ranges = true } = {}) {
  const asked = [];
  let open = 0; let most = 0;
  const up = await listen(http.createServer((q, r) => {
    if (q.url !== '/f.mp4') { r.end(); return; } // something on this Mac probes newly opened ports
    asked.push(q.headers.range || null);
    open += 1; most = Math.max(most, open);
    r.on('close', () => { open -= 1; });
    const m = ranges && /bytes=(\d+)-(\d*)/.exec(q.headers.range || '');
    const start = m ? +m[1] : 0;
    const end = m && m[2] ? +m[2] : FILE.length - 1;
    const bytes = FILE.subarray(start, end + 1);
    r.writeHead(m ? 206 : 200, { 'content-type': 'video/mp4', 'content-length': bytes.length, ...(m ? { 'content-range': `bytes ${start}-${end}/${FILE.length}` } : {}) });
    behave(asked.length, r, bytes);
  }));
  const app = express();
  app.get('/v', (req, res) => _streamUrlThrough(req, res, `http://127.0.0.1:${up}/f.mp4`));
  return { port: await listen(http.createServer(app)), asked, most: () => most };
}
const get = (port, { range, pauseMs = 0 } = {}) => new Promise((resolve) => {
  http.get({ host: '127.0.0.1', port, path: '/v', headers: range ? { range } : {} }, (r) => {
    const got = [];
    const done = (how) => resolve({ how, body: Buffer.concat(got) });
    r.on('data', (c) => { got.push(c); if (pauseMs && got.length === 1) { r.pause(); setTimeout(() => r.resume(), pauseMs); } });
    r.on('end', () => done('end')); r.on('error', () => done('cut'));
  });
});

test('silence part-way: the rest is fetched from the same byte, on one connection at a time', async () => {
  const s = await setup((n, r, b) => { if (n < 3) r.write(b.subarray(0, 700_000)); else r.end(b); });
  const out = await get(s.port, { range: 'bytes=1000-' });
  assert.strictEqual(out.how, 'end');
  assert.ok(out.body.equals(FILE.subarray(1000)), 'every byte, in order');
  assert.deepStrictEqual(s.asked.slice(1), [`bytes=701000-${FILE.length - 1}`, `bytes=1401000-${FILE.length - 1}`]);
  assert.strictEqual(s.most(), 1);
});

test('the provider hanging up part-way is recovered too', async () => {
  const s = await setup((n, r, b) => { if (n === 1) r.write(b.subarray(0, 500_000), () => setTimeout(() => r.destroy(), 50)); else r.end(b); });
  const out = await get(s.port);
  assert.strictEqual(out.how, 'end');
  assert.ok(out.body.equals(FILE));
});

test('a provider that stays dead: the response is cut after a few tries, so the player can switch', async () => {
  const s = await setup((n, r, b) => { if (n === 1) r.write(b.subarray(0, 1000)); });
  const out = await get(s.port);
  assert.strictEqual(out.how, 'cut');
  assert.strictEqual(out.body.length, 1000);
  assert.ok(s.asked.length <= 4);
});

test('a provider that ignores ranges is never spliced in from its first byte', async () => {
  const s = await setup((n, r, b) => { r.write(b.subarray(0, 1000)); }, { ranges: false });
  const out = await get(s.port);
  assert.strictEqual(out.how, 'cut');
  assert.ok(out.body.equals(FILE.subarray(0, 1000)));
});

test('a paused browser is not silence', async () => {
  const s = await setup((n, r, b) => { r.end(b); });
  const out = await get(s.port, { pauseMs: 1500 });
  assert.ok(out.body.equals(FILE));
});
