#!/usr/bin/env node
/** Runs migration 094 (choices kept with a login). One small table; safe to run again. */
require('dotenv').config({ quiet: true });
const fs = require('fs');
const path = require('path');
const pg = require('../services/postgresService');

(async () => {
  await pg.transaction(async (client) => {
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query(fs.readFileSync(path.join(__dirname, '../migrations/094_ui_prefs.sql'), 'utf8'));
  });
  console.log('094 done');
  await pg.pool.end();
})().catch((err) => { console.error(err.message); process.exit(1); });
