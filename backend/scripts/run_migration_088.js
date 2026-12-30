#!/usr/bin/env node
/** Runs migration 088 (several TV logins for one list): moves each list's login to a table of its own. Safe to run again. */
require('dotenv').config({ quiet: true });
const fs = require('fs');
const path = require('path');
const pg = require('../services/postgresService');

(async () => {
  await pg.transaction(async (client) => {
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query(fs.readFileSync(path.join(__dirname, '../migrations/088_tv_list_logins.sql'), 'utf8'));
  });
  console.log('088 done');
  await pg.pool.end();
})().catch((err) => { console.error(err.message); process.exit(1); });
