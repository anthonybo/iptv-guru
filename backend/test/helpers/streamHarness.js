/**
 * Drives the streaming routers over real HTTP with nothing real behind them:
 * a fake provider on localhost, a fake ffmpeg, and stubbed lookups. No Postgres,
 * no provider, no port 5001.
 *
 * Order matters: call stub() for a module before requiring anything that uses it.
 */
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const stub = (request, exports) => {
  const id = require.resolve(path.join(__dirname, '../..', request));
  require.cache[id] = { id, filename: id, loaded: true, exports };
  return exports;
};
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const until = async (check, ms = 5000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await check()) return true; await sleep(20); }
  return Boolean(await check());
};
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** metricsService stand-in: records what streaming reports. */
const fakeMetrics = () => {
  const m = {
    starts: [], ends: [], bytes: 0,
    trackStreamStart: (key, info) => m.starts.push({ key, ...info }),
    trackStreamEnd: (key) => m.ends.push(key),
    trackBandwidth: (key, sent) => { m.bytes += sent; }
  };
  return m;
};

/**
 * Fake provider. Paths:
 *   /finite/*      64 KB of known bytes, then ends
 *   /endless/*     a chunk every 20 ms until the client goes away
 *   /status/N/*    HTTP N
 *   /portal.php    Stalker create_link; answers with `provider.portalCmd`
 * `provider.requests` keeps every request; `provider.open` counts live connections per path.
 */
const FINITE = Buffer.alloc(64 * 1024, (i) => i).map((_, i) => (i * 7) % 251);
const startProvider = async () => {
  const provider = { requests: [], open: {}, portalCmd: '', portalStatus: 200 };
  const server = http.createServer((req, res) => {
    const p = req.url.split('?')[0];
    provider.requests.push({ path: p, url: req.url, headers: req.headers });
    provider.open[p] = (provider.open[p] || 0) + 1;
    res.on('close', () => { provider.open[p] -= 1; });
    if (p.startsWith('/finite')) { res.writeHead(200, { 'content-type': 'video/mp2t' }); res.end(FINITE); return; }
    // Takes a while to answer, like a provider opening a channel.
    if (p.startsWith('/slow')) { const t = setTimeout(() => { res.writeHead(200); res.write('x'); }, 400); res.on('close', () => clearTimeout(t)); return; }
    if (p.startsWith('/endless')) {
      res.writeHead(200, { 'content-type': 'video/mp2t' });
      res.write(Buffer.alloc(1880, 0x47));
      const t = setInterval(() => res.write(Buffer.alloc(1880, 0x47)), 20);
      res.on('close', () => clearInterval(t));
      return;
    }
    if (p.startsWith('/status/')) { res.writeHead(Number(p.split('/')[2])); res.end('no'); return; }
    if (p === '/portal.php') {
      res.writeHead(provider.portalStatus, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ js: { cmd: provider.portalCmd } }));
      return;
    }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  provider.base = `http://127.0.0.1:${server.address().port}`;
  provider.host = `127.0.0.1:${server.address().port}`;
  provider.seen = (p) => provider.requests.filter((r) => r.path === p);
  provider.close = () => { server.closeAllConnections(); server.close(); };
  return provider;
};

/**
 * Fake ffmpeg, first on PATH and in FFMPEG_PATH. Logs {pid, args} per run.
 * TS mode (last arg pipe:1): copies the -i URL to stdout; an HTTP error is
 * reported on stderr the way ffmpeg does and the process hangs around, like
 * ffmpeg between retries. HLS mode: writes a playlist and one segment.
 */
const installFakeFfmpeg = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-ffmpeg-'));
  const log = path.join(dir, 'runs.jsonl');
  const bin = path.join(dir, 'ffmpeg');
  fs.writeFileSync(log, '');
  fs.writeFileSync(bin, `#!${process.execPath}
const fs = require('fs'), http = require('http'), path = require('path');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ pid: process.pid, args }) + '\\n');
const url = args[args.indexOf('-i') + 1], out = args[args.length - 1];
setInterval(() => {}, 1000);
if (out === 'pipe:1') {
  http.get(url, (r) => {
    if (r.statusCode >= 400) { process.stderr.write('[http @ 0x1] HTTP error ' + r.statusCode + ' Nope\\n'); r.resume(); return; }
    r.pipe(process.stdout, { end: false });
    r.on('end', () => setTimeout(() => process.exit(0), 50));
  });
} else {
  fs.writeFileSync(path.join(path.dirname(out), 'segment000.ts'), 'SEGMENT');
  fs.writeFileSync(out, '#EXTM3U\\n#EXTINF:4.0,\\nsegment000.ts\\n');
}
`);
  fs.chmodSync(bin, 0o755);
  process.env.FFMPEG_PATH = bin;
  process.env.PATH = `${dir}${path.delimiter}${process.env.PATH}`;
  return {
    runs: () => fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)),
    killAll() { for (const r of this.runs()) { if (alive(r.pid)) { try { process.kill(r.pid, 'SIGKILL'); } catch { /* gone */ } } } },
    remove: () => fs.rmSync(dir, { recursive: true, force: true })
  };
};

/** One request. `body` resolves when the response ends; `hangUp()` drops the connection like a closed player. */
const request = (url, { method = 'GET', headers = {}, insecureHTTPParser = false } = {}) => new Promise((resolve, reject) => {
  const req = http.request(url, { method, headers, agent: false, insecureHTTPParser }, (res) => {
    const out = { status: res.statusCode, headers: res.headers, received: 0, ended: false, hangUp: () => req.destroy() };
    const chunks = [];
    res.on('data', (c) => { chunks.push(c); out.received += c.length; });
    res.on('error', () => {});
    out.body = new Promise((done) => { res.on('close', () => { out.ended = res.complete; done(Buffer.concat(chunks)); }); });
    out.text = async () => (await out.body).toString();
    out.json = async () => JSON.parse(await out.text());
    resolve(out);
  });
  req.on('error', reject);
  req.end();
});

/**
 * The same with a lenient parser, body as JSON. Errors sent after the streaming headers were set carry
 * both Transfer-Encoding: chunked and Content-Length, which strict clients (Node's, so also a Node
 * proxy) refuse to parse; browsers go by the chunks.
 */
const rawJson = async (url) => {
  const res = await request(url, { insecureHTTPParser: true });
  return { status: res.status, headers: res.headers, body: await res.json() };
};

/** Every registration of a router in order: "GET /path [first middleware]". */
const routesOf = (router) => router.stack.map((l) => (l.route
  ? `${Object.keys(l.route.methods).map((m) => m.toUpperCase()).join('|')} ${l.route.path}${l.route.stack.length > 1 ? ` [${l.route.stack.slice(0, -1).map((s) => s.name).join(',')}]` : ''}`
  : `USE ${l.name}`));

module.exports = { stub, sleep, until, alive, fakeMetrics, startProvider, installFakeFfmpeg, request, rawJson, routesOf, FINITE };
