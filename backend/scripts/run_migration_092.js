#!/usr/bin/env node
/** Runs migration 092 (what a sync need not do again). One empty column and one small table; safe to run again. */
require('dotenv').config({ quiet: true });
const fs = require('fs');
const path = require('path');
const pg = require('../services/postgresService');

(async () => {
  await pg.transaction(async (client) => {
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query(fs.readFileSync(path.join(__dirname, '../migrations/092_guide_copy_state.sql'), 'utf8'));
  });
  console.log('092 done');
  await pg.pool.end();
})().catch((err) => { console.error(err.message); process.exit(1); });
