/**
 * Listings are stored as UTC in columns without a time zone. Every reader must give back the
 * real moment, whatever zone the computer and the database session are in.
 */
process.env.TZ = 'America/Phoenix';
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
require('dotenv').config({ quiet: true });
process.env.POSTGRES_DB = require('./helpers/testDb'); // never the live database

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const express = require('express');
const pg = require('../services/postgresService');
require('../middleware/authMiddleware').authMiddleware = (req, res, next) => { req.user = { id: 992801 }; next(); };
const epgDb = require('../services/epgDatabaseService');
const { getRecentProgramsForMatches } = require('../services/epgMatchService');
const { publishEpgForCredential, getPublishedEpg } = require('../services/publishedEpgService');
const { formatXmltvTime } = require('../utils/xmltvGenerator');

const SRC = 'zz_program_times', CH = 'zz.times.us', USER = 992801;
const HOUR = 3600e3;
const nowHour = Math.floor(Date.now() / HOUR) * HOUR;
// On now, and one that ended three hours ago: only local-time reading would still call it upcoming.
const ON = { id: 'zz1', title: 'On now', start: new Date(nowHour - HOUR), stop: new Date(nowHour + 2 * HOUR) };
const PAST = { id: 'zz2', title: 'Over', start: new Date(nowHour - 4 * HOUR), stop: new Date(nowHour - 3 * HOUR) };
let server, base, credential;

const cleanup = async () => {
  await pg.query('DELETE FROM published_epg WHERE user_id = $1', [USER]);
  await pg.query('DELETE FROM credentials WHERE user_id = $1', [USER]);
  await pg.query('DELETE FROM epg_programs WHERE source_id = $1', [SRC]);
  await pg.query('DELETE FROM epg_channels WHERE source_id = $1', [SRC]);
  await pg.query('DELETE FROM epg_sources WHERE id = $1', [SRC]);
  await pg.query('DELETE FROM users WHERE id = $1', [USER]);
};

before(async () => {
  await cleanup();
  await pg.query("INSERT INTO users (id, username, email, password_hash) VALUES ($1, 'times', 'times@x.invalid', 'x')", [USER]);
  await pg.query("INSERT INTO epg_sources (id, name, url) VALUES ($1, 'Times', 'http://times.invalid')", [SRC]);
  await pg.query('INSERT INTO epg_channels (id, source_id, name) VALUES ($1, $2, $3)', [CH, SRC, 'Times']);
  for (const p of [ON, PAST]) {
    // As the sync worker writes them: the ISO text, whose Z the column drops.
    await pg.query('INSERT INTO epg_programs (id, channel_id, source_id, title, start_time, stop_time) VALUES ($1, $2, $3, $4, $5, $6)',
      [p.id, CH, SRC, p.title, p.start.toISOString(), p.stop.toISOString()]);
  }
  credential = (await pg.query("INSERT INTO credentials (user_id, username, password) VALUES ($1, 'zz_times', 'x') RETURNING id", [USER])).rows[0].id;
  const app = express();
  app.use('/epg', require('../routes/epg/matchedChannels'));
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server.close();
  await cleanup();
  await pg.pool.end();
  setTimeout(() => process.exit(process.exitCode || 0), 200).unref();
});

const at = (p) => [p.title, new Date(p.start ?? p.start_time).toISOString(), new Date(p.stop ?? p.stop_time).toISOString()];
const want = (p) => [p.title, p.start.toISOString(), p.stop.toISOString()];

test('the player and the matcher', async () => {
  const rows = await epgDb.getProgramsByChannelId(CH, new Date(), new Date(Date.now() + 24 * HOUR));
  assert.deepStrictEqual(rows.map(at), [want(ON)]);
});

test('the matched channels (the playlist guide other apps read)', async () => {
  const rows = await getRecentProgramsForMatches([{ iptv_channel_id: 'c', epg_channel_id: CH, use_dummy_epg: false, name: 'T' }]);
  assert.deepStrictEqual(rows.map(at), [want(PAST), want(ON)]);
  assert.strictEqual(formatXmltvTime(rows[1].start_time), `${ON.start.toISOString().slice(0, 19).replace(/[-:T]/g, '')} +0000`);
});

test("the editor's drawer: from two hours ago on", async () => {
  const { programs } = await (await fetch(`${base}/epg/channel-programs/${CH}`)).json();
  assert.deepStrictEqual(programs.map(at), [want(ON)]);
});

test('publishing keeps the moment, whatever offset it is written with', async () => {
  const digits = (d) => d.toISOString().slice(0, 19).replace(/[-:T]/g, '');
  const local = (d) => `${digits(new Date(d - 7 * HOUR))} -0700`;
  await publishEpgForCredential(credential, USER, [], [
    { channel_id: CH, title: 'On now', start: `${digits(ON.start)} +0000`, stop: `${digits(ON.stop)} +0000` },
    { channel_id: 'dummy_1', title: 'On now', start: local(ON.start), stop: local(ON.stop) }
  ]);
  assert.deepStrictEqual((await getPublishedEpg(credential)).map(at), [want(ON), want(ON)]);
});
