#!/usr/bin/env node
/** Runs migration 090 (statistics about guide sources). Empty columns on a small table and one new table; safe to run again. */
require('dotenv').config({ quiet: true });
const fs = require('fs');
const path = require('path');
const pg = require('../services/postgresService');

(async () => {
  await pg.transaction(async (client) => {
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query(fs.readFileSync(path.join(__dirname, '../migrations/090_epg_source_stats.sql'), 'utf8'));
  });
  console.log('090 done');
  await pg.pool.end();
})().catch((err) => { console.error(err.message); process.exit(1); });
