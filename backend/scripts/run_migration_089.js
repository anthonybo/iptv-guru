#!/usr/bin/env node
/** Runs migration 089 (where the TV list server runs). One new table; safe to run again. */
require('dotenv').config({ quiet: true });
const fs = require('fs');
const path = require('path');
const pg = require('../services/postgresService');

(async () => {
  await pg.transaction(async (client) => {
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query(fs.readFileSync(path.join(__dirname, '../migrations/089_tv_server.sql'), 'utf8'));
  });
  console.log('089 done');
  await pg.pool.end();
})().catch((err) => { console.error(err.message); process.exit(1); });
