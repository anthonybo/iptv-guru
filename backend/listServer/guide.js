/**
 * The listings, straight from the guide sites: each file is read as it downloads and only the lists'
 * own channels are kept, so a 1 GB guide needs neither the disk nor much memory.
 */
const zlib = require('zlib');
const { Readable } = require('stream');
const { placeholder, HOUR } = require('../services/tvLists/placeholder');

const END = '</programme>';
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const plain = (s) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) => {
    if (name) return ENTITIES[name] ?? all;
    const n = hex ? parseInt(hex, 16) : Number(dec);
    return n <= 0x10ffff ? String.fromCodePoint(n) : '';
  }).replace(/\s+/g, ' ').trim();
const inside = (xml, tag) => { const m = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`).exec(xml); return m ? plain(m[1]) : ''; };

/** "20231115140000 -0500" -> ms, or NaN */
function timeOf(s) {
  const m = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)\s*(?:([+-])(\d\d)(\d\d))?$/.exec(s || '');
  if (!m) return NaN;
  const shift = m[7] ? (Number(m[8]) * 60 + Number(m[9])) * 60e3 * (m[7] === '+' ? 1 : -1) : 0;
  return Date.UTC(m[1], m[2] - 1, m[3], m[4], m[5], m[6]) - shift;
}

/** Reads XMLTV from a stream of bytes; `keep` holds the wanted channel ids. Map of id to its programs. */
async function readGuide(bytes, keep, from, to) {
  const found = new Map();
  const text = new TextDecoder();
  let rest = '';
  let programs = 0;
  const take = (xml) => {
    const open = /<programme\s([^>]*)>/.exec(xml);
    if (!open) return;
    programs += 1;
    const id = plain((/channel="([^"]*)"/.exec(open[1]) || [])[1] || '');
    if (!keep.has(id)) return;
    const start = timeOf((/start="([^"]*)"/.exec(open[1]) || [])[1]);
    const stop = timeOf((/stop="([^"]*)"/.exec(open[1]) || [])[1]);
    const title = inside(xml, 'title');
    if (!title || !(stop > from && start < to)) return;
    if (!found.has(id)) found.set(id, new Map());
    found.get(id).set(start, { start, stop, title, sub_title: inside(xml, 'sub-title') || undefined, description: inside(xml, 'desc') });
  };
  for await (const chunk of bytes) {
    rest += text.decode(chunk, { stream: true });
    let at = 0;
    for (let end = rest.indexOf(END); end >= 0; end = rest.indexOf(END, at)) { take(rest.slice(at, end)); at = end + END.length; }
    rest = rest.slice(at);
    if (rest.length > 50e6) throw new Error('that is not a guide');
  }
  if (!programs) throw new Error('no listings in it');
  return new Map([...found].map(([id, byStart]) => [id, [...byStart.values()].sort((a, b) => a.start - b.start)]));
}

async function download(url, signal) {
  const res = await fetch(url, { signal, headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!res.ok) throw new Error(`the site answered ${res.status}`);
  const body = Readable.fromWeb(res.body);
  if (!/\.gz(\?|$)/.test(url) || res.headers.get('content-encoding') === 'gzip') return body;
  const unzip = zlib.createGunzip();
  body.on('error', (err) => unzip.destroy(err));
  return body.pipe(unzip);
}

/** Guide site -> the channel ids the lists want from it. */
function wantedOf(data) {
  const wanted = new Map();
  for (const c of data.channels()) {
    if (!c.epg_source_id || !c.epg_channel_id) continue;
    if (!wanted.has(c.epg_source_id)) wanted.set(c.epg_source_id, new Set());
    wanted.get(c.epg_source_id).add(c.epg_channel_id);
  }
  return wanted;
}
const sites = (data) => [...wantedOf(data).keys()];
/** Sites with a channel that was not in the lists when they were last read. */
const unread = (data) => [...wantedOf(data)].filter(([source, ids]) => [...ids].some((id) => !data.guide.read?.includes(`${source}|${id}`))).map(([source]) => source);

/** Downloads what the lists need, or `only` these sites. One that fails, or isn't asked, keeps its last listings. */
async function refresh(data, { log, now = Date.now(), only = sites(data) }) {
  const wanted = wantedOf(data);
  const whole = only.length >= wanted.size;
  const before = new Set(data.guide.read);
  const programs = {};
  const read = [];
  let failed = 0;
  for (const [source, ids] of wanted) {
    const t = Date.now();
    const site = data.guides.find((g) => g.id === source);
    let fresh = new Map();
    if (only.includes(source)) try {
      if (!site?.url) throw new Error('it has no address');
      fresh = await readGuide(await download(site.url, AbortSignal.timeout(20 * 60e3)), ids, now - 6 * HOUR, now + 7 * 24 * HOUR);
      log.info(`guide ${site.name}: ${fresh.size} of ${ids.size} channels in ${Math.round((Date.now() - t) / 1000)} s`);
    } catch (err) {
      failed += 1;
      log.warn(`guide ${site?.name || source}: ${err.message}; keeping the last listings`);
    }
    for (const id of ids) {
      if (only.includes(source) || before.has(`${source}|${id}`)) read.push(`${source}|${id}`);
      const list = fresh.get(id) || data.guide.programs[`${source}|${id}`];
      if (list) programs[`${source}|${id}`] = list;
    }
  }
  data.guide = { at: whole && !failed ? now : data.guide.at, triedAt: whole || failed ? now : data.guide.triedAt, programs, read };
  data.save('guide');
}

/** The same answer as services/tvLists/programs.js gives from the database. */
const programsFor = (data) => async (channels, from, to) => new Map(channels.map((c) => {
  const list = (data.guide.programs[`${c.epg_source_id}|${c.epg_channel_id}`] || []).filter((p) => p.stop > from && p.start < to);
  return [c.id, list.length ? list.map((p) => ({ ...p, start: new Date(p.start), stop: new Date(p.stop) })) : placeholder(c, from, to)];
}));

module.exports = { refresh, sites, unread, readGuide, programsFor, timeOf };
