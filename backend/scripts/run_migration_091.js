#!/usr/bin/env node
/** Runs migration 091 (which feeds could be guide channels, per account). One new table; safe to run again. */
require('dotenv').config({ quiet: true });
const fs = require('fs');
const path = require('path');
const pg = require('../services/postgresService');

(async () => {
  await pg.transaction(async (client) => {
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query(fs.readFileSync(path.join(__dirname, '../migrations/091_guide_feed_cache.sql'), 'utf8'));
  });
  console.log('091 done');
  await pg.pool.end();
})().catch((err) => { console.error(err.message); process.exit(1); });
