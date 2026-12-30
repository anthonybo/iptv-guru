/** The list server (listServer/) over real HTTP, with a made-up provider: no database, no main app. */
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { store } = require('../listServer/store');
const { create, guideDue } = require('../listServer');
const { refresh, readGuide, timeOf } = require('../listServer/guide');
const { health: healthOf, keyOf } = require('../listServer/health');

const HOUR = 3600e3;
const quiet = { info() {}, warn() {}, error() {} };
const packet = Buffer.alloc(188 * 20, 0x47);
const stamp = (t) => `${new Date(t).toISOString().replace(/\D/g, '').slice(0, 14)} +0000`;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lists-'));
let provider; let base; let data; let server; let root; let health;
let asked; let open = 0; let most; let accountSays;

const feed = (sourceId, kind) => ({ sourceId, id: `${kind}${sourceId}`, url: `${base}/${kind}/${sourceId}` });
function put(feeds, more = {}) {
  const accounts = {};
  for (const f of feeds) accounts[f.sourceId] = { type: 'xtream', url: base, username: `u${f.sourceId}`, password: 'p' };
  fs.writeFileSync(path.join(dir, 'lists.json'), JSON.stringify({
    lists: [{ id: 1, name: 'Den', logins: [{ username: 'den', password: 'pw' }, { username: 'gran', password: 'pw2' }], created_at: '2026-01-01T00:00:00Z', channels: [
      { id: 7, number: 1, name: 'News', logo: null, category: 'News', epg_source_id: 'g', epg_channel_id: 'news.us', feeds },
      { id: 8, number: 2, name: 'Seinfeld', logo: null, category: '24/7', epg_source_id: null, epg_channel_id: null, feeds: [] }] }],
    accounts: { ...accounts, ...more.accounts }, guides: [{ id: 'g', name: 'Site', url: `${base}/guide.xml.gz` }]
  }));
  data.reload();
}
const get = (p, opts) => fetch(root + p, { redirect: 'manual', ...opts });
const watch = (id = 7) => get(`/live/den/pw/${id}.ts`);

before(async () => {
  provider = http.createServer((req, res) => {
    const [, kind, id] = req.url.split(/[/?]/);
    if (kind === 'player_api.php') {
      const u = new URL(req.url, 'http://x').searchParams.get('username');
      return res.end(JSON.stringify({ user_info: accountSays[u] || { auth: 1, status: 'Active', active_cons: '0', max_connections: '1' } }));
    }
    if (!kind) { res.writeHead(404); return res.end(); } // a dashboard on this computer looks at every new port
    asked.push(`${kind}${id}`);
    open += 1; most = Math.max(most, open);
    res.on('close', () => { open -= 1; });
    if (kind === 'dead') { res.writeHead(401); return res.end(); }
    if (kind === 'page') return res.end('<html>expired</html>');
    if (kind === 'hang') return undefined;
    if (kind === 'guide.xml.gz') return res.end(zlib.gzipSync(guideXml()));
    if (kind === 'slow') { setTimeout(() => res.write(packet), 2200); return undefined; }
    res.write(packet);
    const t = setInterval(() => res.write(packet), 20);
    return res.on('close', () => clearInterval(t));
  });
  await new Promise((r) => { provider.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${provider.address().port}`;
});
beforeEach(async () => {
  asked = []; most = 0; accountSays = {};
  for (const f of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, f));
  data = store(dir);
  put([]);
  server?.closeAllConnections(); server?.close();
  const made = create(data);
  health = made.health;
  await new Promise((r) => { server = made.app.listen(0, '127.0.0.1', r); });
  root = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.closeAllConnections(); server.close(); provider.closeAllConnections(); provider.close(); fs.rmSync(dir, { recursive: true }); });

const soon = Math.floor(Date.now() / HOUR) * HOUR;
const guideXml = () => `<?xml version="1.0"?><tv><channel id="news.us"><display-name>News</display-name></channel>
<programme start="${stamp(soon)}" stop="${stamp(soon + HOUR)}" channel="news.us"><title lang="en">Tom &amp; Jerry&#39;s</title><desc>caf\u00e9</desc></programme>
<programme start="${stamp(soon)}" stop="${stamp(soon + HOUR)}" channel="other.us"><title>Not ours</title></programme></tv>`;

test('a TV signs in, gets the channels, and a wrong password gets nothing', async () => {
  const api = async (p) => (await get(`/player_api.php?username=den&password=${p}`)).json();
  assert.equal((await api('pw')).user_info.auth, 1);
  assert.equal((await api('no')).user_info.auth, 0);
  assert.equal((await api('pw2')).user_info.auth, 0); // someone else's password
  assert.match(await (await get('/get.php?username=gran&password=pw2')).text(), /live\/gran\/pw2\/7\.ts/);
  const channels = await (await get('/player_api.php?username=den&password=pw&action=get_live_streams')).json();
  assert.deepEqual(channels.map((c) => [c.stream_id, c.name]), [[7, 'News'], [8, 'Seinfeld']]);
  for (const p of ['/live/den/no/7.ts', '/get.php?username=den&password=no', '/', '/lists.json']) assert.ok((await get(p)).status >= 403, p);
});

test('sends the TV to the first feed that plays, past dead ones and error pages', async () => {
  put([feed(1, 'dead'), feed(2, 'page'), feed(3, 'live')]);
  const r = await watch();
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), `${base}/live/3`);
});

test('a feed known to play is asked first', async () => {
  put([feed(1, 'dead'), feed(2, 'dead'), feed(3, 'live')]);
  await watch();
  assert.equal(keyOf(health.ranked(data.lists[0].channels[0])[0]), '3|live3');
});

test('a slow feed gets company instead of holding the TV up', async () => {
  put([feed(1, 'hang'), feed(2, 'live')]);
  const t = Date.now();
  assert.equal((await watch()).headers.get('location'), `${base}/live/2`);
  assert.ok(Date.now() - t < 3000);
});

test('asked again right away: another feed, then the video itself', async () => {
  put([feed(1, 'live'), feed(2, 'live'), feed(3, 'live')]);
  const first = (await watch()).headers.get('location');
  const second = (await watch()).headers.get('location');
  assert.notEqual(first, second);
  const third = await watch();
  assert.deepEqual([third.status, third.headers.get('content-type')], [200, 'video/mp2t']);
  const reader = third.body.getReader();
  let got = 0;
  while (got < packet.length * 3) got += (await reader.read()).value.length;
  await reader.cancel();
  for (let i = 0; i < 50 && open; i++) await new Promise((r) => { setTimeout(r, 20); });
  assert.equal(open, 0, 'the provider is let go when the TV leaves');
});

test('nothing plays: an error, not a hang; and a channel not in the list', async () => {
  put([feed(1, 'dead'), feed(2, 'page')]);
  assert.equal((await watch()).status, 503);
  assert.equal((await watch(8)).status, 503);
  assert.equal((await watch(99)).status, 404);
});

test('background checks find what plays, and leave accounts in use alone', async () => {
  put([feed(1, 'live'), feed(2, 'dead'), feed(3, 'live'), feed(4, 'live'), feed(5, 'live')]);
  accountSays = { u1: { auth: 1, active_cons: '1', max_connections: '1' }, u5: { auth: 1, status: 'Expired' } };
  health.sentTo(feed(4, 'live'));
  assert.deepEqual(await health.round({ gapMs: 1 }), { tried: 2, good: 1 });
  assert.deepEqual(asked.sort(), ['dead2', 'live3']);
  health.save();
  assert.equal(store(dir).seen['3|live3'].ok, true, 'remembered after a restart');
});

test('checks stop once a channel has enough working feeds', async () => {
  put(Array.from({ length: 12 }, (_, i) => feed(i + 1, 'live')));
  const { good } = await health.round({ gapMs: 1, atOnce: 3 });
  assert.equal(good, 4);
  assert.ok(most <= 3);
  assert.equal((await health.round({ gapMs: 1 })).tried, 0);
});

test('listings come from the guide site, only for the lists\' channels, and survive a failure', async () => {
  assert.deepEqual(guideDue(data), ['g']);
  await refresh(data, { log: quiet });
  assert.equal(guideDue(data), null);
  assert.deepEqual(Object.keys(data.guide.programs), ['g|news.us']);
  const xml = await (await get('/xmltv.php?username=den&password=pw')).text();
  assert.match(xml, /<title>Tom &amp; Jerry's<\/title><desc>café<\/desc>/);
  assert.match(xml, /channel="guru\.8"><title>Seinfeld/);
  data.guides[0].url = `${base}/dead/1`;
  await refresh(data, { log: quiet });
  assert.equal(data.guide.programs['g|news.us'].length, 1);
  assert.deepEqual(guideDue(data, Date.now() + 9 * HOUR), ['g']);
});

test('an added channel has only its own guide read, once the list has been left alone for a minute', async () => {
  await refresh(data, { log: quiet });
  const { at } = data.guide;
  data.lists[0].channels[1].epg_source_id = 'h'; data.lists[0].channels[1].epg_channel_id = 'other.us';
  data.guides.push({ id: 'h', name: 'Second', url: `${base}/guide.xml.gz` });
  const later = Date.now() + 61e3;
  assert.equal(guideDue(data), null);
  assert.deepEqual(guideDue(data, later), ['h']);
  asked = [];
  await refresh(data, { log: quiet, only: ['h'] });
  assert.equal(asked.length, 1);
  assert.deepEqual(Object.keys(data.guide.programs).sort(), ['g|news.us', 'h|other.us']);
  assert.equal(data.guide.at, at); // the other guide is as old as it was
  assert.equal(guideDue(data, later), null);
  data.lists[0].channels.reverse(); // a new order needs no download
  assert.equal(guideDue(data, later), null);
});

test('a guide cut anywhere between two chunks reads the same; an error page is refused', async () => {
  const whole = Buffer.from(guideXml());
  for (const size of [1, 7, 100]) {
    const parts = async function* parts() { for (let i = 0; i < whole.length; i += size) yield whole.subarray(i, i + size); };
    const got = await readGuide(parts(), new Set(['news.us']), 0, Infinity);
    assert.deepEqual(got.get('news.us').map((p) => [p.title, p.description, p.start]), [["Tom & Jerry's", 'café', soon]]);
  }
  await assert.rejects(readGuide([Buffer.from('<html>')], new Set(), 0, 1), /no listings/);
  assert.equal(timeOf('20260101000000 -0500'), Date.UTC(2026, 0, 1, 5));
});

test('a broken copy from the main app changes nothing', () => {
  fs.writeFileSync(path.join(dir, 'lists.json'), '{"lists": [');
  const warn = console.warn; console.warn = () => {};
  try { assert.equal(data.reload(), false); } finally { console.warn = warn; }
  assert.equal(data.lists.length, 1);
});
