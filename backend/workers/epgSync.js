#!/usr/bin/env node
/**
 * Background EPG sync. Runs outside the web server (launchd every 30 minutes,
 * or spawned by "Refresh EPG"), so nodemon restarts never kill it and it never
 * competes with the server's event loop.
 *
 *   node workers/epgSync.js              manual: check every source now
 *   node workers/epgSync.js --schedule   scheduled: only sources due a check
 *   node workers/epgSync.js --force      ignore ETags, reload everything
 *   node workers/epgSync.js --only=<id>  check one source now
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
const xmltv = require('./xmltvStream');
const { load, introduce } = require('./loadListings');
const guideLinks = require('./guideLinks');
const guidePrograms = require('./guidePrograms');
const saveYield = require('./saveYield');
const { logosOf } = require('./guideLogos');
const guideCatalog = require('./guideCatalog');
const leftovers = require('../services/storage/leftovers');
const { enabled: loadSources } = require('../services/guideSources/catalog');

const args = new Set(process.argv.slice(2));
const TRIGGER = args.has('--schedule') ? 'schedule' : 'manual';
const FORCE = args.has('--force');
const ONLY = [...args].find((a) => a.startsWith('--only='))?.slice(7); // one source's id: check that one now

const CHECK_EVERY_MS = 4 * 3600e3;        // ask each server for changes this often
const RETRY_FAILED_MS = 3600e3;           // after an error, try again sooner
const RELOAD_SAME_MS = 24 * 3600e3;       // a file with the same contents is still read once a day: later days come into reach
const DOWNLOAD_BYTES_PER_SEC = 4 * 1024 * 1024;
const CACHE_DIR = path.join(__dirname, '../cache/sync');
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
  return { changed: true, file, hash: await xmltv.contentHash(file), etag: res.headers.etag || null, lastModified: res.headers['last-modified'] || null, bytes: got };
}

/** `want`: channel ids whose programmes to keep, or null for every channel. `used`: how many the user has a use for. */
async function wantedIds(db, src, channelIds) {
  const want = new Set();
  const users = (await db.query('SELECT DISTINCT user_id FROM iptv_sources WHERE user_id IS NOT NULL')).rows.map(r => r.user_id);
  const refs = await db.query(
    'SELECT tvg_id, count(*)::int AS feeds FROM iptv_channels_search WHERE user_id = ANY($1) AND tvg_id = ANY($2) GROUP BY 1', [users, channelIds]);
  const feeds = new Map(refs.rows.map((r) => [r.tvg_id, r.feeds]));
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
  const used = want.size;
  const known = new Set(want); // before any pattern adds to it
  if (src.keep === 'all') return { want: null, used, feeds, known };
  if (src.keepPattern) {
    const re = new RegExp(src.keepPattern);
    for (const id of channelIds) if (re.test(id)) want.add(id);
  }
  return { want, used, feeds, known };
}

const hashSet = (set) => (set === null ? 'all'
  : crypto.createHash('sha1').update([...set].sort().join('\n')).digest('hex'));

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

  const takeLock = () => meta.query('SELECT pg_try_advisory_lock(hashtext($1)) AS ok', [LOCK]);
  let lock = await takeLock();
  // A guide just added while another update runs: it is loaded right after that one.
  for (let i = 0; ONLY && !lock.rows[0].ok && i < 720; i += 1) { await new Promise((r) => setTimeout(r, 5000)); lock = await takeLock(); }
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
  const reloaded = []; // ids of the sources whose listings may have changed
  let announced = false;
  const beat = async () => {
    if (!run.id) return;
    await meta.query('UPDATE epg_sync_runs SET step = $2, progress = $3, heartbeat_at = NOW(), sources = $4 WHERE id = $1',
      [run.id, run.step, run.progress, JSON.stringify(outcomes)]).catch(() => {});
  };

  // Scheduled runs with nothing due and no kept-set change leave no trace.
  const work = sources.filter((s) => (ONLY ? s.id === ONLY : due(s)));
  const recheck = ONLY ? [] : sources.filter(s => !due(s) && fs.existsSync(path.join(CACHE_DIR, `${s.id}.xmltv`)));
  const guideStale = (await guidePrograms.staleSources(db).catch(() => [])).length > 0;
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

  const linkGuide = async () => {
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
  };
  // They decide which channels' programmes are kept below, so first. (They read the
  // channel lists from the previous load, so a newly linked channel's programmes
  // arrive on the next run, from the cached file.) A guide just added
  // brings its own channel list, so there it comes after the download.
  if (!ONLY) await linkGuide();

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
      if (ONLY && (dl.changed || !st?.loaded_at)) { await introduce(db, s, channels); await linkGuide(); run.step = `Reading ${s.name}`; }
      const { want, used, feeds, known } = await wantedIds(db, s, channels.map(c => c.id));
      await db.query('UPDATE epg_source_state SET used = $2 WHERE url = $1', [s.url, used]);
      if (!st?.logos || st.used !== used) {
        const mine = channels.filter((c) => known.has(c.id));
        const logos = await logosOf(mine.length ? mine : channels, feeds).catch(() => []);
        await db.query('UPDATE epg_source_state SET logos = $2 WHERE url = $1', [s.url, JSON.stringify(logos)]);
      }
      const wantHash = hashSet(want);
      const same = !dl.changed || (st?.content_hash === dl.hash && Date.now() - new Date(st.loaded_at).getTime() < RELOAD_SAME_MS);
      const fresh = st && st.loaded_at && st.wanted_hash === wantHash && same && !FORCE;
      if (fresh) {
        // It answered, so an earlier failure is over.
        if (check) {
          await db.query(`UPDATE epg_source_state SET last_error = NULL, error_at = NULL,
              listings_until = COALESCE(listings_until, (SELECT max(stop_time) FROM epg_programs WHERE source_id = $2)) WHERE url = $1`, [s.url, s.id]);
        }
        outcomes.push(outcome); continue;
      }

      if (!announced) { notify('Updating the TV guide…'); announced = true; }
      await giveWay(s.name);
      run.step = `Loading ${s.name}`;
      const yieldNow = saveYield.yielder(meta, {
        onPause: () => { run.step = `Waiting for an account to finish saving (${s.name})`; }
      });
      // Until it is loaded, what is there doesn't match the file: if this fails, the next sync loads it.
      await db.query('UPDATE epg_source_state SET wanted_hash = NULL WHERE url = $1', [s.url]);
      const res = await load(db, s, dl.file, channels, want, (f) => { part(0.3 + f * 0.7); }, () => {
        const p = yieldNow();
        return p && p.then((ms) => { run.step = `Loading ${s.name}`; if (ms > 1000) log(`${s.name}: paused ${Math.round(ms / 1000)}s for account saves`); });
      });
      await db.query(
        `UPDATE epg_source_state SET loaded_at = NOW(), wanted_hash = $2, channels = $3, programs = $4, last_error = NULL, error_at = NULL, load_seconds = $5,
                listings_until = (SELECT max(stop_time) FROM epg_programs WHERE source_id = $6), content_hash = COALESCE($7, content_hash) WHERE url = $1`,
        [s.url, wantHash, res.channels, res.programs, Math.round((Date.now() - t0) / 1000), s.id, dl.hash || null]);
      reloaded.push(s.id);
      Object.assign(outcome, { status: 'loaded', channels: res.channels, programs: res.programs,
        kept: want === null ? 'all' : want.size, seconds: Math.round((Date.now() - t0) / 1000) });
      log(`${s.name}: ${res.programs} programmes for ${outcome.kept} channels (${res.seen} in file; ${res.added} new, ${res.removed} gone) in ${outcome.seconds}s`);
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
  try {
    const sources = await guidePrograms.staleSources(db, reloaded);
    if (sources.length) {
      await giveWay('guide listings');
      run.step = 'Updating the guide';
      await beat();
      const g = await guidePrograms.refreshGuidePrograms(db, sources);
      log(`guide listings: ${g.rows} for ${g.channels} channels in ${Math.round(g.ms / 1000)}s (${sources.length} of ${g.sources} sources; ${g.added} new, ${g.removed} gone)`);
      if (g.kept.length) log(`guide listings: nothing current from ${g.kept.join(', ')}, kept what was there`);
    }
  } catch (err) { log(`guide listings: ${err.message}`); }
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
  // What the guides on offer would add: after the run, so that nothing waits for it.
  try {
    const mine = !ONLY && (await db.query('SELECT pg_try_advisory_lock(hashtext($1)) AS ok', ['guide_catalog'])).rows[0].ok;
    if (mine) await guideCatalog.refresh(db);
  } catch (err) { log(`guides on offer: ${err.message}`); }
  // What old accounts and guides left behind (the Storage page).
  try {
    if (!ONLY && await leftovers.isAuto(db)) {
      const inOne = async (work) => { await db.query('BEGIN'); try { const r = await work(db); await db.query('COMMIT'); return r; } catch (err) { await db.query('ROLLBACK'); throw err; } };
      const { freed } = await leftovers.clean(db, inOne, { log });
      if (freed) log(`storage: gave back ${Math.round(freed / 1e6)} MB`);
    }
  } catch (err) { log(`storage: ${err.message}`); }
  await meta.end();
  await db.end();
}

if (!relaunchLowPriority()) main().catch((err) => {
  log(`sync failed: ${err.stack || err.message}`);
  notify(`Guide update failed: ${err.message}`, 'Guide update had problems');
  process.exit(1);
});
