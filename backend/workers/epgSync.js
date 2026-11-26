#!/usr/bin/env node
/**
 * Background EPG sync. Runs outside the web server (launchd every 30 minutes,
 * or spawned by "Refresh EPG"), so nodemon restarts never kill it and it never
 * competes with the server's event loop.
 *
 *   node workers/epgSync.js              manual: check every source now
 *   node workers/epgSync.js --schedule   scheduled: only sources due a check
 *   node workers/epgSync.js --force      ignore ETags, reload everything
 *
 * Per source:
 *   1. Conditional GET (If-None-Match / If-Modified-Since). 304 → nothing to
 *      download. Downloads are capped at 4 MB/s so streaming isn't starved.
 *   2. Read the channel list (first part of the file, ~1s).
 *   3. Decide which channels' programmes to keep: those an IPTV tvg-id, an EPG
 *      match or a guide link refers to, plus the source's keepPattern / "all".
 *      The 2 GB EPG Share file has 28k channels; ~1k are referred to.
 *   4. If the file and the kept set are unchanged, stop. Otherwise stream the
 *      programmes into a temp table, then swap them in with one short
 *      transaction: readers see the old rows until COMMIT, never an empty guide.
 *
 * Not lagging the laptop: the worker re-runs itself under `taskpolicy -c utility
 * -d throttle` at nice 15 (low CPU priority, disk I/O throttled behind everything
 * else), and its two Postgres backends get nice 15 and low throughput/latency
 * tiers. Downloads are capped at 4 MB/s. Scheduled runs skip on battery.
 * (Full background mode, taskpolicy -b, also throttles network: on a busy
 * laptop the first download stalled for minutes at 2.7 MB. Measured 2026-10-27.)
 *
 * Visible: every run is a row in epg_sync_runs with a live step/progress
 * heartbeat (the app shows it), and macOS notifications when a run starts
 * doing real work and when it finishes.
 */
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env'), quiet: true });
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { execFile, execFileSync, spawnSync } = require('child_process');
const { Transform, pipeline } = require('stream');
const axios = require('axios');
const { Client } = require('pg');
const copyFrom = require('pg-copy-streams').from;
const xmltv = require('./xmltvStream');
const guideLinks = require('./guideLinks');
const guidePrograms = require('./guidePrograms');
const saveYield = require('./saveYield');

const args = new Set(process.argv.slice(2));
const TRIGGER = args.has('--schedule') ? 'schedule' : 'manual';
const FORCE = args.has('--force');

const CHECK_EVERY_MS = 4 * 3600e3;        // ask each server for changes this often
const RETRY_FAILED_MS = 3600e3;           // after an error, try again sooner
const KEEP_FROM_MS = 6 * 3600e3;          // keep programmes that ended up to 6h ago
const KEEP_DAYS = 7;
const DOWNLOAD_BYTES_PER_SEC = 4 * 1024 * 1024;
const CACHE_DIR = path.join(__dirname, '../cache/sync');
const CONFIG = path.join(__dirname, '../config/epg_sources.json');
const LOCK = 'epg_sync_worker';

const log = (...a) => console.log(new Date().toISOString(), ...a);

function dbConfig() {
  return {
    host: process.env.POSTGRES_HOST || 'localhost',
    port: parseInt(process.env.POSTGRES_PORT, 10) || 5432,
    database: process.env.POSTGRES_DB || 'iptvguru',
    user: process.env.POSTGRES_USER || 'iptvguru',
    password: process.env.POSTGRES_PASSWORD,
    application_name: 'epg-sync'
  };
}

/** Low priority for another process (our Postgres backends): nice 15, low I/O tiers. */
function lowPriority(pid) {
  if (process.platform !== 'darwin') return;
  try {
    execFileSync('/usr/bin/renice', ['15', '-p', String(pid)]);
    execFileSync('/usr/sbin/taskpolicy', ['-t', '4', '-l', '4', '-p', String(pid)]);
  } catch (err) { log(`priority ${pid}: ${err.message}`); }
}

/**
 * Re-run this script under a utility QoS clamp with throttled disk I/O (only
 * possible at launch). Returns true when this process is the launcher.
 */
function relaunchLowPriority() {
  if (process.platform !== 'darwin' || process.env.EPG_SYNC_LOWPRI) return false;
  const r = spawnSync('/usr/sbin/taskpolicy',
    ['-c', 'utility', '-d', 'throttle', process.execPath, __filename, ...process.argv.slice(2)],
    { stdio: 'inherit', env: { ...process.env, EPG_SYNC_LOWPRI: '1' } });
  process.exitCode = r.status === null ? 1 : r.status;
  return true;
}

function notify(message, subtitle = 'Guide update') {
  if (process.platform !== 'darwin' || process.env.EPG_SYNC_NOTIFY === 'false') return;
  const q = (s) => JSON.stringify(String(s));
  execFile('/usr/bin/osascript', ['-e', `display notification ${q(message)} with title "IPTV Guru" subtitle ${q(subtitle)}`], () => {});
}

function onBattery() {
  if (process.platform !== 'darwin') return false;
  try { return !/AC Power/.test(execFileSync('/usr/bin/pmset', ['-g', 'batt']).toString()); } catch (_) { return false; }
}

const sourceIdFor = (url) => crypto.createHash('md5').update(url).digest('hex');

/** Enabled sources: config file (with keep rules) + users' own sources. */
async function loadSources(db) {
  const cfg = JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
  const out = cfg.sources.filter(s => s.enabled).map(s => ({
    name: s.name, url: s.url, keep: s.keep || 'referenced', keepPattern: s.keepPattern || null
  }));
  try {
    const { rows } = await db.query('SELECT DISTINCT name, url FROM user_epg_sources WHERE enabled = true');
    for (const r of rows) if (!out.some(s => s.url === r.url)) out.push({ name: r.name, url: r.url, keep: 'referenced', keepPattern: null });
  } catch (err) {
    log(`user_epg_sources: ${err.message}`);
  }
  return out.map(s => ({ ...s, id: sourceIdFor(s.url) }));
}

/** Throttle a stream to `rate` bytes per second. */
function throttle(rate) {
  const started = Date.now();
  let sent = 0;
  return new Transform({
    transform(chunk, _enc, done) {
      sent += chunk.length;
      const wait = (sent / rate) * 1000 - (Date.now() - started);
      setTimeout(() => done(null, chunk), Math.max(0, wait));
    }
  });
}

/**
 * Conditional download into the sync cache.
 * @returns {Promise<{changed:boolean, file:string, etag?:string, lastModified?:string, bytes?:number}>}
 */
async function download(src, state, onProgress) {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const file = path.join(CACHE_DIR, `${src.id}.xmltv`);
  const headers = { 'User-Agent': 'IPTV-Guru-EPG/1.0', 'Accept-Encoding': 'gzip' };
  const haveFile = fs.existsSync(file);
  if (haveFile && !FORCE && state) {
    if (state.etag) headers['If-None-Match'] = state.etag;
    if (state.last_modified) headers['If-Modified-Since'] = state.last_modified;
  }
  const res = await axios.get(src.url, {
    responseType: 'stream', decompress: false, headers, timeout: 60000, maxRedirects: 5,
    validateStatus: (s) => s === 200 || s === 304
  });
  if (res.status === 304) { res.data.destroy(); return { changed: false, file }; }

  const total = parseInt(res.headers['content-length'], 10) || 0;
  let got = 0;
  res.data.on('data', (c) => { got += c.length; if (total) onProgress(got / total); });
  const tmp = `${file}.part`;
  await new Promise((resolve, reject) =>
    pipeline(res.data, throttle(DOWNLOAD_BYTES_PER_SEC), fs.createWriteStream(tmp), (err) => (err ? reject(err) : resolve())));
  // Refuse a body that isn't XMLTV (an HTML error page would wipe the source).
  const channels = await xmltv.readChannels(tmp).catch(() => []);
  if (channels.length === 0) {
    fs.rmSync(tmp, { force: true });
    throw new Error('download is not XMLTV (no <channel> elements); kept the previous data');
  }
  fs.renameSync(tmp, file);
  return { changed: true, file, etag: res.headers.etag || null, lastModified: res.headers['last-modified'] || null, bytes: got };
}

/** Channel ids whose programmes to keep, or null for every channel. */
async function wantedIds(db, src, channelIds) {
  if (src.keep === 'all') return null;
  const want = new Set();
  if (src.keepPattern) {
    const re = new RegExp(src.keepPattern);
    for (const id of channelIds) if (re.test(id)) want.add(id);
  }
  const users = (await db.query('SELECT DISTINCT user_id FROM iptv_sources WHERE user_id IS NOT NULL')).rows.map(r => r.user_id);
  const refs = await db.query(
    'SELECT DISTINCT tvg_id FROM iptv_channels_search WHERE user_id = ANY($1) AND tvg_id = ANY($2)', [users, channelIds]);
  for (const r of refs.rows) want.add(r.tvg_id);
  const matched = await db.query('SELECT DISTINCT epg_channel_id FROM epg_matches WHERE epg_channel_id = ANY($1)', [channelIds]);
  for (const r of matched.rows) want.add(r.epg_channel_id);
  try {
    // By channel id, not by this source's id: one file's channels can come from
    // another (EPG Share's US files carry the same ids as its all-sources file),
    // and a newly added source has no links of its own until after its first load.
    const linked = await db.query('SELECT DISTINCT epg_channel_id FROM epg_guide_links WHERE epg_channel_id = ANY($1)', [channelIds]);
    for (const r of linked.rows) want.add(r.epg_channel_id);
  } catch (_) { /* guide links table not created yet */ }
  return want;
}

const hashSet = (set) => (set === null ? 'all'
  : crypto.createHash('sha1').update([...set].sort().join('\n')).digest('hex'));

// COPY text format: backslash, tab and newlines escaped; \N is NULL.
const esc = (v) => (v === null || v === undefined ? '\\N'
  : String(v).replace(/\\/g, '\\\\').replace(/\t/g, '\\t').replace(/\n/g, '\\n').replace(/\r/g, '\\r'));
const pgArray = (list) => `{${list.map(c => `"${c.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`).join(',')}}`;

/**
 * Stream the kept programmes into a temp table, then replace the source's rows
 * in one short transaction.
 */
async function load(db, src, file, channels, want, onProgress, yieldToSaves = () => null) {
  await db.query(
    `INSERT INTO epg_sources (id, name, url) VALUES ($1, $2, $3)
     ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, url = EXCLUDED.url`, [src.id, src.name, src.url]);
  await db.query(`CREATE TABLE IF NOT EXISTS "epg_programs_p_${src.id}" PARTITION OF epg_programs FOR VALUES IN ('${src.id}')`);

  await db.query('DROP TABLE IF EXISTS sync_programs');
  await db.query('CREATE TEMP TABLE sync_programs (LIKE epg_programs INCLUDING DEFAULTS)');
  const cols = 'id, channel_id, source_id, title, description, categories, start_time, stop_time, sub_title, episode, icon, is_new, is_live, is_premiere';
  const copy = db.query(copyFrom(`COPY sync_programs (${cols}) FROM STDIN`));
  const copyDone = new Promise((resolve, reject) => { copy.on('finish', resolve); copy.on('error', reject); });

  const known = new Set(channels.map(c => c.id));
  const keep = (id) => known.has(id) && (want === null || want.has(id));
  const size = fs.statSync(file).size;
  const now = Date.now();
  const result = await xmltv.readProgrammes(file, {
    keep, from: new Date(now - KEEP_FROM_MS), to: new Date(now + KEEP_DAYS * 86400e3),
    onBytes: (b) => onProgress(Math.min(1, b / size)),
    onBatch: (rows) => {
      let ok = true;
      for (const p of rows) {
        const line = [
          `${p.channel}_${p.start.getTime()}_${p.stop.getTime()}`, p.channel, src.id, p.title,
          p.desc ? p.desc.slice(0, 10000) : null, pgArray(p.categories.slice(0, 12)),
          p.start.toISOString(), p.stop.toISOString(), p.subTitle, p.episode, p.icon,
          p.isNew, p.isLive, p.isPremiere
        ].map(esc).join('\t');
        ok = copy.write(`${line}\n`);
      }
      // Pause the parse while an account is being saved (see saveYield).
      const paused = yieldToSaves();
      if (ok && !paused) return null;
      return Promise.all([ok ? null : new Promise(r => copy.once('drain', r)), paused]);
    }
  });
  copy.end();
  await copyDone;

  // The swap. DELETE (not TRUNCATE) so readers are never blocked; they keep
  // seeing the old rows until COMMIT.
  await db.query('BEGIN');
  try {
    await db.query('SET LOCAL synchronous_commit = off');
    const removed = await db.query('DELETE FROM epg_programs WHERE source_id = $1', [src.id]);
    // Channels are updated in place and only vanished ones deleted. Deleting
    // all of them fires the programmes FK cascade once per channel across every
    // epg_programs partition: 28k channels × 207 partitions ran 33+ minutes.
    await db.query(
      `INSERT INTO epg_channels (id, source_id, name, icon, last_updated)
       SELECT id, $2, name, icon, NOW() FROM unnest($1::text[], $3::text[], $4::text[]) AS t(id, name, icon)
       ON CONFLICT (id, source_id) DO UPDATE SET name = EXCLUDED.name, icon = EXCLUDED.icon, last_updated = NOW()`,
      [channels.map(c => c.id), src.id, channels.map(c => c.name), channels.map(c => c.icon)]);
    await db.query('DELETE FROM epg_channels WHERE source_id = $1 AND NOT (id = ANY($2))', [src.id, channels.map(c => c.id)]);
    const ins = await db.query(
      `INSERT INTO epg_programs SELECT DISTINCT ON (id) * FROM sync_programs ORDER BY id ON CONFLICT DO NOTHING`);
    await db.query(
      'UPDATE epg_sources SET channel_count = $2, program_count = $3, last_updated = NOW() WHERE id = $1',
      [src.id, channels.length, ins.rowCount]);
    await db.query('COMMIT');
    await db.query('DROP TABLE IF EXISTS sync_programs');
    // Until vacuumed, the partition's indexes still point at every deleted row:
    // after the first swap (3M rows out) a 13k-row guide read took 30s.
    if (removed.rowCount > 20000) {
      onProgress(1);
      await db.query(`VACUUM (ANALYZE) "epg_programs_p_${src.id}"`);
    }
    return { channels: channels.length, programs: ins.rowCount, seen: result.seen, removed: removed.rowCount };
  } catch (err) {
    await db.query('ROLLBACK').catch(() => {});
    throw err;
  }
}

async function main() {
  if (TRIGGER === 'schedule' && onBattery()) { log('on battery — scheduled sync skipped'); return; }

  try { os.setPriority(15); } catch (_) {}
  const meta = new Client(dbConfig());   // run row, heartbeat, lock
  const db = new Client(dbConfig());     // the work
  await meta.connect();
  await db.connect();
  for (const c of [meta, db]) {
    const { rows } = await c.query('SELECT pg_backend_pid() AS pid');
    lowPriority(rows[0].pid);
    await c.query('SET statement_timeout = 0');
  }

  const lock = await meta.query('SELECT pg_try_advisory_lock(hashtext($1)) AS ok', [LOCK]);
  if (!lock.rows[0].ok) { log('another sync is running'); await meta.end(); await db.end(); return; }

  // A run whose worker died never finished; close it so the app stops showing it.
  await meta.query(`UPDATE epg_sync_runs SET status = 'failed', finished_at = heartbeat_at,
      summary = COALESCE(summary, 'Stopped without finishing')
    WHERE status = 'running' AND heartbeat_at < NOW() - interval '2 minutes'`);

  const sources = await loadSources(db);
  const states = new Map((await db.query('SELECT * FROM epg_source_state')).rows.map(r => [r.url, r]));
  const due = (s) => {
    if (FORCE || TRIGGER === 'manual') return true;
    const st = states.get(s.url);
    if (!st || !st.checked_at) return true;
    const age = Date.now() - new Date(st.checked_at).getTime();
    return age > (st.error_at && (!st.loaded_at || st.error_at > st.loaded_at) ? RETRY_FAILED_MS : CHECK_EVERY_MS);
  };

  const run = { id: null, step: 'Starting', progress: 0 };
  const outcomes = [];
  let announced = false;
  const beat = async () => {
    if (!run.id) return;
    await meta.query('UPDATE epg_sync_runs SET step = $2, progress = $3, heartbeat_at = NOW(), sources = $4 WHERE id = $1',
      [run.id, run.step, run.progress, JSON.stringify(outcomes)]).catch(() => {});
  };

  // Scheduled runs with nothing due and no kept-set change leave no trace.
  const work = sources.filter(due);
  const recheck = sources.filter(s => !due(s) && fs.existsSync(path.join(CACHE_DIR, `${s.id}.xmltv`)));
  const guideStale = await guidePrograms.guideProgramsStale(db).catch(() => false);
  if (work.length === 0 && recheck.length === 0 && !guideStale) { log('nothing due'); await meta.end(); await db.end(); return; }

  run.id = (await meta.query(
    'INSERT INTO epg_sync_runs (trigger, host, pid) VALUES ($1, $2, $3) RETURNING id',
    [TRIGGER, os.hostname(), process.pid])).rows[0].id;
  const timer = setInterval(beat, 3000);
  if (TRIGGER === 'manual') { notify('Updating the TV guide…'); announced = true; }

  // A user adding or refreshing accounts goes first: each heavy step waits
  // while a channel save is running in the web server, and a programme load
  // pauses between batches (workers/saveYield.js).
  const yieldOpts = (step) => ({
    onPause: () => { run.step = `Waiting for an account to finish saving (${step})`; }
  });
  const giveWay = async (step) => {
    const before = run.step;
    const ms = await saveYield.waitWhileSaving(meta, yieldOpts(step));
    if (ms > 1000) { log(`${step}: waited ${Math.round(ms / 1000)}s for account saves`); run.step = before; }
  };

  // Guide links first: they decide which channels' programmes are kept below.
  // (They read the channel lists from the previous load, so a newly linked
  // channel's programmes arrive on the next run, from the cached file.)
  const linking = 'Linking guide channels to your feeds';
  run.step = linking;
  try {
    const users = (await db.query('SELECT DISTINCT user_id FROM iptv_sources WHERE user_id IS NOT NULL')).rows;
    for (const { user_id: u } of users) {
      await giveWay('guide links');
      const t = Date.now();
      // The rebuild reads every feed the user has, a part at a time, and
      // stops between parts while an account is saved or queued for the
      // channel search (saveYield.channelGate).
      const gate = saveYield.channelGate(meta, u, {
        onPause: (why) => {
          run.step = why === 'queue' ? 'Waiting for new accounts to reach channel search (guide links)'
            : 'Waiting for an account to finish saving (guide links)';
        },
        onResume: () => { run.step = linking; },
        onGiveUp: (why, ms) => log(`guide links for user ${u}: stopped waiting for ${why === 'queue' ? 'the channel search queue' : 'account saves'} after ${Math.round(ms / 1000)}s, reading anyway`)
      });
      const r = await guideLinks.buildLinksIfChanged(db, u, { force: FORCE, gate });
      if (r.skipped) { log(`guide links for user ${u}: unchanged, not rebuilt`); continue; }
      const secs = (ms) => Math.round(ms / 1000);
      const { saves, queue, redo } = r.paused;
      if (secs(saves + queue) > 0) {
        log(`guide links for user ${u}: paused ${secs(saves + queue)}s for account saves` +
          `${secs(queue) ? ` (${secs(queue)}s of it for the channel search queue)` : ''}${redo ? '; rebuilding again next sync' : ''}`);
      }
      log(`guide links for user ${u}: ${r.channels} channels (${r.tvg} by tvg-id, ${r.callsign} by call letters, ${r.name} by name) from ${r.candidates} feeds in ${Math.round((Date.now() - t) / 1000)}s`);
    }
  } catch (err) {
    log(`guide links: ${err.message}`);
  }

  const all = [...work.map(s => ({ s, check: true })), ...recheck.map(s => ({ s, check: false }))];
  for (let i = 0; i < all.length; i++) {
    const { s, check } = all[i];
    const st = states.get(s.url) || null;
    const part = (f) => { run.progress = (i + f) / all.length; };
    const outcome = { name: s.name, status: 'unchanged' };
    const t0 = Date.now();
    try {
      let dl = { changed: false, file: path.join(CACHE_DIR, `${s.id}.xmltv`) };
      if (check) {
        run.step = `Checking ${s.name}`; part(0);
        dl = await download(s, st, (f) => { run.step = `Downloading ${s.name}`; part(f * 0.3); });
        await db.query(
          `INSERT INTO epg_source_state (url, source_id, checked_at) VALUES ($1, $2, NOW())
           ON CONFLICT (url) DO UPDATE SET source_id = $2, checked_at = NOW()`, [s.url, s.id]);
        if (dl.changed) {
          await db.query(
            `UPDATE epg_source_state SET etag = $2, last_modified = $3, file_path = $4, bytes = $5, changed_at = NOW() WHERE url = $1`,
            [s.url, dl.etag, dl.lastModified, dl.file, dl.bytes]);
        }
      }
      if (!fs.existsSync(dl.file)) throw new Error('no downloaded file');

      run.step = `Reading ${s.name}`;
      const channels = await xmltv.readChannels(dl.file);
      const want = await wantedIds(db, s, channels.map(c => c.id));
      const wantHash = hashSet(want);
      const fresh = st && st.loaded_at && st.wanted_hash === wantHash && (!dl.changed) && !FORCE;
      if (fresh) { outcomes.push(outcome); continue; }

      if (!announced) { notify('Updating the TV guide…'); announced = true; }
      await giveWay(s.name);
      run.step = `Loading ${s.name}`;
      const yieldNow = saveYield.yielder(meta, {
        onPause: () => { run.step = `Waiting for an account to finish saving (${s.name})`; }
      });
      const res = await load(db, s, dl.file, channels, want, (f) => { part(0.3 + f * 0.7); }, () => {
        const p = yieldNow();
        return p && p.then((ms) => { run.step = `Loading ${s.name}`; if (ms > 1000) log(`${s.name}: paused ${Math.round(ms / 1000)}s for account saves`); });
      });
      await db.query(
        `UPDATE epg_source_state SET loaded_at = NOW(), wanted_hash = $2, channels = $3, programs = $4, last_error = NULL, error_at = NULL WHERE url = $1`,
        [s.url, wantHash, res.channels, res.programs]);
      Object.assign(outcome, { status: 'loaded', channels: res.channels, programs: res.programs,
        kept: want === null ? 'all' : want.size, seconds: Math.round((Date.now() - t0) / 1000) });
      log(`${s.name}: ${res.programs} programmes for ${outcome.kept} channels (${res.seen} in file) in ${outcome.seconds}s`);
    } catch (err) {
      Object.assign(outcome, { status: 'failed', error: err.message });
      log(`${s.name}: ${err.message}`);
      await db.query(
        `INSERT INTO epg_source_state (url, source_id, checked_at, last_error, error_at) VALUES ($1, $2, NOW(), $3, NOW())
         ON CONFLICT (url) DO UPDATE SET last_error = $3, error_at = NOW()`, [s.url, s.id, err.message]).catch(() => {});
    }
    outcomes.push(outcome);
  }

  const loaded = outcomes.filter(o => o.status === 'loaded');
  const failed = outcomes.filter(o => o.status === 'failed');
  // The guide's own small copy of listings (epg_guide_programs).
  if (loaded.length || guideStale) {
    await giveWay('guide listings');
    run.step = 'Updating the guide';
    await beat();
    try {
      const g = await guidePrograms.refreshGuidePrograms(db);
      log(`guide listings: ${g.rows} for ${g.channels} channels in ${Math.round(g.ms / 1000)}s`);
    } catch (err) {
      log(`guide listings: ${err.message}`);
    }
  }
  const status = failed.length && !loaded.length ? 'failed' : failed.length ? 'partial' : loaded.length ? 'ok' : 'nochange';
  const programs = loaded.reduce((n, o) => n + o.programs, 0);
  const summary = [
    loaded.length ? `Updated ${loaded.length} source${loaded.length === 1 ? '' : 's'} (${programs.toLocaleString()} programmes)` : 'No changes',
    failed.length ? `${failed.length} failed: ${failed.map(f => f.name).join(', ')}` : null
  ].filter(Boolean).join(' · ');
  clearInterval(timer);
  if (status === 'nochange' && TRIGGER === 'schedule') {
    // A routine check that found nothing new isn't worth a history row.
    await meta.query('DELETE FROM epg_sync_runs WHERE id = $1', [run.id]);
  } else await meta.query(
    `UPDATE epg_sync_runs SET status = $2, step = NULL, progress = 1, finished_at = NOW(), heartbeat_at = NOW(), summary = $3, sources = $4 WHERE id = $1`,
    [run.id, status, summary, JSON.stringify(outcomes)]);
  if (announced || failed.length) notify(summary, failed.length ? 'Guide update had problems' : 'Guide updated');
  log(summary);
  await meta.query('SELECT pg_advisory_unlock(hashtext($1))', [LOCK]).catch(() => {});
  await meta.end();
  await db.end();
}

if (!relaunchLowPriority()) main().catch((err) => {
  log(`sync failed: ${err.stack || err.message}`);
  notify(`Guide update failed: ${err.message}`, 'Guide update had problems');
  process.exit(1);
});
