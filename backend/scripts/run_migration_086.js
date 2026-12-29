#!/usr/bin/env node
/** Runs migration 086 (the user's own channel lists). New tables only; safe to run again. */
require('dotenv').config({ quiet: true });
const fs = require('fs');
const path = require('path');
const pg = require('../services/postgresService');

(async () => {
  await pg.transaction(async (client) => {
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query(fs.readFileSync(path.join(__dirname, '../migrations/086_tv_lists.sql'), 'utf8'));
  });
  console.log('086 done');
  await pg.pool.end();
})().catch((err) => { console.error(err.message); process.exit(1); });
