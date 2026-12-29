// The wall's HLS sessions when things go wrong: a silent provider, a crash, two requests at once.
process.env.HLS_STALL_MS = '4000';
process.env.HLS_RELEASE_MS = '2000';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const childProcess = require('child_process');
const express = require('express');

const stub = (request, exports) => {
  const id = require.resolve(request);
  require.cache[id] = { id, filename: id, loaded: true, exports };
};
const procs = [];
const realSpawn = childProcess.spawn;
childProcess.spawn = (...a) => { const p = realSpawn(...a); procs.push(p); return p; };
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const until = async (check, ms) => { const end = Date.now() + ms; while (!(await check()) && Date.now() < end) await sleep(200); };

const root = path.join(os.tmpdir(), 'iptv-hls-player');
const tag = `hlstest${process.pid}`;
const dirOf = (name) => path.join(root, `${tag}${name}__c__1`);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hls-'));
const video = path.join(tmp, 'in.ts');
childProcess.execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=25', '-f', 'lavfi', '-i', 'sine=440:r=48000',
  '-t', '40', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '25', '-c:a', 'aac', '-f', 'mpegts', video]);
const bytes = fs.readFileSync(video);

// Per channel: how the provider behaves, and how many connections it has open.
const channels = {};
let server;
let provider;
const url = (name, rest = 'index.m3u8') => `http://127.0.0.1:${server.address().port}/hls/${tag}${name}/c/${rest}?source_id=1`;
const segs = (text) => [...text.matchAll(/seg-(\d+)\.ts/g)].map((m) => Number(m[1]));
const poll = async (name) => segs(await (await fetch(url(name))).text());

test.before(async () => {
  provider = http.createServer((req, res) => {
    const c = channels[req.url.slice(1)];
    // Other programs on this Mac probe new ports.
    if (!c) { res.writeHead(404); res.end(); return; }
    c.open += 1; c.connections += 1;
    res.on('close', () => { c.open -= 1; });
    res.writeHead(200, { 'content-type': 'video/mp2t' });
    res.flushHeaders();
    let at = 0;
    const timer = setInterval(() => {
      if (c.silent || at >= bytes.length) return;
      const n = Math.floor((bytes.length / 40) * 0.4 / 188) * 188; // twice real time
      res.write(bytes.subarray(at, at + n)); at += n;
    }, 200);
    res.on('close', () => clearInterval(timer));
  });
  await new Promise((r) => { provider.listen(0, '127.0.0.1', r); });
  stub('../middleware/authMiddleware', { authMiddleware: (req, _res, next) => { req.user = { id: 1 }; next(); }, requireAuth: (_q, _s, next) => next() });
  stub('../routes/streamHelpers', {
    resolveChannel: async ({ sessionId }) => { await sleep(200); return { name: 'Test', url: sessionId.slice(tag.length) }; },
    resolveStreamUrl: async (c) => `http://127.0.0.1:${provider.address().port}/${c.url}`,
    buildFfmpegHttpHeaders: () => ({ userAgent: 'test', extraHeaders: [] })
  });
  const app = express();
  app.use('/hls', require('../routes/streamHls'));
  server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
});
test.after(() => {
  procs.forEach((p) => p.kill('SIGKILL'));
  server.close(); provider.close(); provider.closeAllConnections();
  fs.rmSync(tmp, { recursive: true, force: true });
  Object.keys(channels).forEach((n) => fs.rmSync(dirOf(n), { recursive: true, force: true }));
});
const channel = (name, extra = {}) => { channels[name] = { open: 0, connections: 0, silent: false, ...extra }; return channels[name]; };

test('wall HLS sessions', { concurrency: true, timeout: 60000 }, async (t) => {
  await Promise.all([
    t.test('a provider that goes quiet gets a new ffmpeg, and the numbers carry on', async () => {
      const c = channel('quiet');
      await poll('quiet');
      await until(async () => (await poll('quiet')).length >= 3, 10000);
      const before = Math.max(...await poll('quiet'));
      c.silent = true;
      const had = c.connections;
      await until(async () => { await poll('quiet'); return c.connections > had; }, 12000);
      assert.ok(c.connections > had, 'never started again');
      c.silent = false;
      await until(async () => Math.max(...await poll('quiet')) > before + 1, 10000);
      assert.ok(Math.max(...await poll('quiet')) > before + 1, 'no new video');
      assert.equal(c.open, 1);
    }),
    t.test('two requests at once share one ffmpeg', async () => {
      const c = channel('two');
      await Promise.all([poll('two'), poll('two')]);
      assert.equal(c.connections, 1);
    }),
    t.test('video left from an hour ago is not shown as live', async () => {
      channel('old', { silent: true });
      const dir = dirOf('old');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'seg-7.ts'), 'old');
      fs.writeFileSync(path.join(dir, 'index.m3u8'), '#EXTM3U\n#EXTINF:2,\nseg-7.ts\n');
      const hourAgo = new Date(Date.now() - 3600e3);
      fs.utimesSync(path.join(dir, 'index.m3u8'), hourAgo, hourAgo);
      assert.deepEqual(await poll('old'), []);
    }),
    t.test('an ffmpeg that exits is replaced and the numbers carry on', async () => {
      channel('exit');
      await poll('exit');
      await until(async () => (await poll('exit')).length >= 3, 10000);
      const seen = await poll('exit');
      const proc = procs.find((p) => p.spawnargs.some((a) => a.includes(`${tag}exit__`)));
      proc.kill('SIGKILL');
      await sleep(300);
      assert.equal((await fetch(url('exit', `seg-${seen.at(-1)}.ts`))).status, 200);
      const after = await poll('exit');
      assert.ok(after.includes(seen.at(-1)), `went from ${seen} to ${after}`);
    }),
    t.test('a closed tile lets go of the account; one still playing keeps it', async () => {
      const closed = channel('closed');
      const kept = channel('kept');
      await Promise.all([poll('closed'), poll('kept')]);
      assert.equal((await fetch(url('closed', 'release'), { method: 'POST' })).status, 200);
      await fetch(url('kept', 'release'), { method: 'POST' });
      for (let i = 0; i < 6; i += 1) { await sleep(500); await poll('kept'); }
      await until(() => closed.open === 0, 2000);
      assert.equal(closed.open, 0);
      assert.equal(fs.existsSync(dirOf('closed')), false);
      assert.equal(kept.open, 1);
    }),
    t.test('a crashed server leaves no ffmpeg behind', async () => {
      const c = channel('crash');
      const child = path.join(tmp, 'crash.js');
      fs.writeFileSync(child, `
        const R = ${JSON.stringify(path.join(__dirname, '..'))};
        const stub = (p, exports) => { const id = require.resolve(R + p); require.cache[id] = { id, filename: id, loaded: true, exports }; };
        stub('/middleware/authMiddleware', { authMiddleware: (q, s, n) => { q.user = { id: 1 }; n(); }, requireAuth: (q, s, n) => n() });
        stub('/routes/streamHelpers', { resolveChannel: async () => ({ url: 'x' }), resolveStreamUrl: async () => 'http://127.0.0.1:${provider.address().port}/crash', buildFfmpegHttpHeaders: () => ({ userAgent: 't', extraHeaders: [] }) });
        const app = require(R + '/node_modules/express')();
        app.use('/hls', require(R + '/routes/streamHls'));
        const s = app.listen(0, '127.0.0.1', async () => { await fetch('http://127.0.0.1:' + s.address().port + '/hls/${tag}crash/c/index.m3u8?source_id=1'); process.exit(1); });`);
      const proc = realSpawn(process.execPath, [child], { stdio: 'ignore' });
      await new Promise((r) => { proc.on('exit', r); });
      assert.equal(c.connections, 1);
      await until(() => c.open === 0, 3000);
      assert.equal(c.open, 0);
    })
  ]);
});
