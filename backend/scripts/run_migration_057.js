#!/usr/bin/env node
/**
 * Runner for migration 057 (epg_airing_now + tvg_id index on the search shadow).
 *
 * CREATE INDEX CONCURRENTLY cannot run inside a transaction block, so each
 * statement runs on a dedicated connection with the timeout disabled. Safe to
 * run while the app is up. Idempotent. Ends with a first rebuild so the table
 * is populated before the app relies on it.
 *
 *   node scripts/run_migration_057.js
 */
require('dotenv').config();
const pg = require('../services/postgresService');
const airingNow = require('../services/epgAiringNowService');

const step = async (label, fn) => {
  const t0 = Date.now();
  console.log(`${label}…`);
  const out = await fn();
  console.log(`  done in ${((Date.now() - t0) / 1000).toFixed(1)}s${out !== undefined ? ` ${JSON.stringify(out)}` : ''}`);
  return out;
};

(async () => {
  const client = await pg.pool.connect();
  try {
    await client.query('SET statement_timeout = 0');
    await step('Creating epg_airing_now + meta', async () => {
      await client.query(`CREATE TABLE IF NOT EXISTS epg_airing_now (
        channel_id TEXT NOT NULL, source_id TEXT, title TEXT,
        start_time TIMESTAMP NOT NULL, stop_time TIMESTAMP NOT NULL)`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_epg_airing_now_channel
        ON epg_airing_now (channel_id, start_time DESC)`);
      await client.query(`CREATE TABLE IF NOT EXISTS epg_airing_now_meta (
        id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
        refreshed_at TIMESTAMPTZ, row_count INTEGER, duration_ms INTEGER)`);
    });
    await step('Building idx_iptv_channels_search_user_tvg CONCURRENTLY', () => client.query(
      `CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_iptv_channels_search_user_tvg
         ON iptv_channels_search (user_id, tvg_id)
         WHERE tvg_id IS NOT NULL`
    ).then(() => undefined));
  } finally {
    client.release();
  }
  await step('First rebuild of epg_airing_now', () => airingNow.refreshAiringNow());
  await step('ANALYZE', async () => {
    await pg.query('ANALYZE epg_airing_now');
    await pg.query('ANALYZE iptv_channels_search');
  });
  process.exit(0);
})().catch((e) => { console.error('Migration 057 failed:', e.message); process.exit(1); });
