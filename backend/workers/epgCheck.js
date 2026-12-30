#!/usr/bin/env node
/**
 * Looks inside a guide before it is added: node workers/epgCheck.js <address> <user id>
 * Prints one line of JSON and saves nothing. Its own process, as reading a guide keeps a CPU busy for seconds.
 */
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env'), quiet: true });
const fs = require('fs');
const os = require('os');
const { Readable, Transform } = require('stream');
const { pipeline } = require('stream/promises');
const { Client } = require('pg');
const xmltv = require('./xmltvStream');
const { enabled } = require('../services/guideSources/catalog');
const { logosOf } = require('./guideLogos');

const MOST = 80e6; // bytes; US Locals, the largest in use, is 56 MB
const file = path.join(os.tmpdir(), `guide-check-${process.pid}`);
const plain = (err) => (/ENOTFOUND|EAI_AGAIN/.test(err.cause?.code) ? 'There is no website at that address'
  : /TimeoutError|ECONNREFUSED|ETIMEDOUT|UND_ERR/.test(`${err.name} ${err.cause?.code}`) ? "That website doesn't answer" : err.message);

async function main() {
  const [url, userId] = process.argv.slice(2);
  try { os.setPriority(10); } catch { /* not allowed: fine */ }
  const res = await fetch(url, { headers: { 'User-Agent': 'IPTV-Guru-EPG/1.0' }, signal: AbortSignal.timeout(80e3) });
  if (!res.ok) throw new Error(res.status === 404 ? 'There is no file at that address (404)' : `The website refused it (${res.status})`);
  let bytes = 0;
  await pipeline(Readable.fromWeb(res.body), new Transform({
    transform(chunk, _e, done) { bytes += chunk.length; done(bytes > MOST ? new Error('That guide is over 80 MB, too large to check here') : null, chunk); }
  }), fs.createWriteStream(file));
  const channels = await xmltv.readChannels(file).catch(() => []);
  if (!channels.length) throw new Error("That file isn't a TV guide (XMLTV)");
  const live = new Set();
  let programs = 0; let until = 0;
  await xmltv.readProgrammes(file, {
    keep: () => true, from: new Date(), to: new Date(Date.now() + 14 * 864e5),
    onBytes() {}, onBatch(rows) { for (const p of rows) { live.add(p.channel); programs += 1; until = Math.max(until, p.stop.getTime()); } return null; }
  });
  const db = new Client({ host: process.env.POSTGRES_HOST || 'localhost', port: process.env.POSTGRES_PORT || 5432, database: process.env.POSTGRES_DB || 'iptvguru', user: process.env.POSTGRES_USER, password: process.env.POSTGRES_PASSWORD });
  await db.connect();
  try {
    await db.query("SET statement_timeout = '25s'");
    const ids = [...live];
    const { rows: used } = await db.query('SELECT tvg_id AS id, count(*)::int AS feeds FROM iptv_channels_search WHERE user_id = $1 AND tvg_id = ANY($2) GROUP BY 1 ORDER BY 2 DESC', [Number(userId) || 0, ids]);
    const { rows: have } = await db.query('SELECT DISTINCT id FROM epg_channels WHERE id = ANY($1) AND source_id = ANY($2)', [used.map((u) => u.id), (await enabled(db)).filter((s) => s.url !== url).map((s) => s.id)]);
    const known = new Set(have.map((h) => h.id));
    const name = new Map(channels.map((c) => [c.id, c.name]));
    const mine = new Map(used.map((u) => [u.id, u.feeds]));
    const logos = await logosOf(channels.filter((c) => (mine.size ? mine : live).has(c.id)), mine).catch(() => []);
    return {
      logos: logos.slice(0, 8), bytes, channels: channels.length, withListings: live.size, programs, until: until ? new Date(until).toISOString() : null,
      used: used.length, added: used.filter((u) => !known.has(u.id)).length, feeds: used.reduce((n, u) => n + u.feeds, 0),
      sample: (used.length ? used.map((u) => u.id) : ids).slice(0, 12).map((id) => name.get(id) || id)
    };
  } finally { await db.end(); }
}

main().catch((err) => ({ error: plain(err) })).then((said) => { fs.rmSync(file, { force: true }); console.log(JSON.stringify(said)); process.exit(0); });
