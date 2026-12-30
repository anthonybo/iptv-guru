#!/usr/bin/env node
/** Runs migration 087 (what each account carries, for lists limited to some accounts). A new table only; safe to run again. */
require('dotenv').config({ quiet: true });
const fs = require('fs');
const path = require('path');
const pg = require('../services/postgresService');

(async () => {
  await pg.transaction(async (client) => {
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query(fs.readFileSync(path.join(__dirname, '../migrations/087_epg_guide_account_feeds.sql'), 'utf8'));
  });
  console.log('087 done');
  await pg.pool.end();
})().catch((err) => { console.error(err.message); process.exit(1); });
