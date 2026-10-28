#!/usr/bin/env node
/**
 * Runner for migration 062 (background EPG sync tables + programme fields).
 *
 * Every statement is metadata-only, but ALTER TABLE on epg_programs needs a
 * brief exclusive lock on all its partitions. A 5s lock_timeout makes it fail
 * fast (and retry) instead of queueing behind a long EPG query, which would
 * block every reader behind it. Idempotent.
 *
 *   node scripts/run_migration_062.js
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const pg = require('../services/postgresService');

const sql = fs.readFileSync(path.join(__dirname, '../migrations/062_epg_sync.sql'), 'utf8');
const statements = sql
  .split('\n').filter(l => !l.trim().startsWith('--')).join('\n')
  .split(';').map(s => s.trim()).filter(Boolean);

(async () => {
  const client = await pg.pool.connect();
  try {
    await client.query('SET statement_timeout = 0');
    await client.query("SET lock_timeout = '5s'");
    for (const s of statements) {
      const label = s.replace(/\s+/g, ' ').slice(0, 80);
      for (let attempt = 1; ; attempt++) {
        try {
          await client.query(s);
          console.log(`ok   ${label}`);
          break;
        } catch (err) {
          if (err.code === '55P03' && attempt < 6) {
            console.log(`wait ${label} (locked, attempt ${attempt})`);
            await new Promise(r => setTimeout(r, 3000));
            continue;
          }
          throw err;
        }
      }
    }
  } finally {
    client.release();
    await pg.pool.end();
  }
})().catch(err => { console.error(err.message); process.exit(1); });
