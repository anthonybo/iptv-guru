// A provider that hangs up every 3 s and sends the last 6 s again on each reconnect, played through
// the wall's real HLS route: every segment must hold its 2 s of frames once.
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

test('what a reconnect sends again is not played again', { timeout: 60000 }, async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'overlap-'));
  const file = path.join(tmp, 'in.ts');
  const SECONDS = 40;
  const FPS = 30;
  childProcess.execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `testsrc2=s=320x180:r=${FPS}`, '-f', 'lavfi', '-i', 'sine=440:r=48000',
    '-t', String(SECONDS), '-c:v', 'libx264', '-preset', 'ultrafast', '-bf', '2', '-g', String(FPS), '-c:a', 'aac', '-output_ts_offset', '60000', '-f', 'mpegts', file]);
  const bytes = fs.readFileSync(file);
  const rate = bytes.length / SECONDS;
  const packet = (n) => Math.floor(n / 188) * 188;
  const started = Date.now();
  const edge = () => Math.min(bytes.length, packet((8 + (Date.now() - started) / 1000) * rate));
  let connections = 0;
  const provider = http.createServer((req, res) => {
    if (req.url !== '/live.ts') { res.writeHead(404); res.end(); return; }
    connections += 1;
    res.writeHead(200, { 'content-type': 'video/mp2t' });
    let at = Math.max(0, packet(edge() - 6 * rate));
    const opened = Date.now();
    const timer = setInterval(() => {
      const to = edge();
      if (to > at) { res.write(bytes.subarray(at, to)); at = to; }
      if (Date.now() - opened > 3000) { clearInterval(timer); res.socket?.destroy(); }
    }, 100);
    res.on('close', () => clearInterval(timer));
  });
  await new Promise((r) => { provider.listen(0, '127.0.0.1', r); });

  stub('../middleware/authMiddleware', { authMiddleware: (req, _res, next) => { req.user = { id: 1 }; next(); }, requireAuth: (_q, _s, next) => next() });
  stub('../routes/streamHelpers', {
    resolveChannel: async () => ({ name: 'Test', url: 'x' }),
    resolveStreamUrl: async () => `http://127.0.0.1:${provider.address().port}/live.ts`,
    buildFfmpegHttpHeaders: () => ({ userAgent: 'test', extraHeaders: [] })
  });
  const session = `overlap${process.pid}`;
  const dir = path.join(os.tmpdir(), 'iptv-hls-player', `${session}__c__1`);
  const app = express();
  app.use('/hls', require('../routes/streamHls'));
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  t.after(() => {
    procs.forEach((p) => p.kill('SIGKILL'));
    server.close(); provider.close(); provider.closeAllConnections();
    fs.rmSync(tmp, { recursive: true, force: true }); fs.rmSync(dir, { recursive: true, force: true });
  });

  const playlist = `http://127.0.0.1:${server.address().port}/hls/${session}/c/index.m3u8?source_id=1`;
  assert.equal((await fetch(playlist)).status, 200);
  await new Promise((r) => { setTimeout(r, 14000); });
  const text = await (await fetch(playlist)).text();
  assert.ok(connections >= 4, `only ${connections} connections`);

  const segments = [...text.matchAll(/seg-(\d+)\.ts/g)].map((m) => `seg-${m[1]}.ts`);
  assert.ok(segments.length >= 6, `only ${segments.length} segments`);
  const times = segments.flatMap((name) => childProcess.execFileSync('ffprobe', ['-v', 'quiet', '-select_streams', 'v:0',
    '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', path.join(dir, name)]).toString().split(/[\s,]+/).filter(Boolean).map(Number))
    .sort((a, b) => a - b);
  const steps = times.slice(1).map((v, i) => v - times[i]);
  assert.equal(steps.filter((s) => s < 0.5 / FPS).length, 0, 'frames squeezed together');
  assert.equal(steps.filter((s) => s > 1.5 / FPS).length, 0, 'frames missing');
});
