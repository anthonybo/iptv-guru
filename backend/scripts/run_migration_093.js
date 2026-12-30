#!/usr/bin/env node
/** Runs migration 093 (the Storage page). Two small tables; safe to run again. */
require('dotenv').config({ quiet: true });
const fs = require('fs');
const path = require('path');
const pg = require('../services/postgresService');

(async () => {
  await pg.transaction(async (client) => {
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query(fs.readFileSync(path.join(__dirname, '../migrations/093_storage_cleanup.sql'), 'utf8'));
  });
  console.log('093 done');
  await pg.pool.end();
})().catch((err) => { console.error(err.message); process.exit(1); });
