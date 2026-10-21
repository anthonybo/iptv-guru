#!/usr/bin/env node
/**
 * Runner for migration 056 (iptv_channel_names + expansion index).
 *
 * CREATE INDEX CONCURRENTLY cannot run inside a transaction block, and the
 * builds can exceed the pool's default statement_timeout, so each statement
 * runs on a dedicated connection with the timeout disabled. Safe to run while
 * the app is up — CONCURRENTLY does not block reads or writes. Idempotent.
 *
 *   node scripts/run_migration_056.js
 */
require('dotenv').config();
const pg = require('../services/postgresService');
const cleanup = require('../services/expiredSourceCleanup');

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
    await client.query('CREATE EXTENSION IF NOT EXISTS pg_trgm');
    await step('Creating iptv_channel_names', () => client.query(
      `CREATE TABLE IF NOT EXISTS iptv_channel_names (
         user_id INTEGER NOT NULL,
         name    TEXT    NOT NULL,
         PRIMARY KEY (user_id, name)
       )`
    ).then(() => undefined));

    // Before anything is built from the search table, drop the rows whose
    // account no longer has channels — otherwise they get indexed too.
    await step('Purging orphaned search rows', () => cleanup.purgeOrphanedSearchRows());

    await step('Building idx_iptv_channels_search_user_name CONCURRENTLY', () => client.query(
      `CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_iptv_channels_search_user_name
         ON iptv_channels_search (user_id, name)
         WHERE octet_length(name) <= 2000`
    ).then(() => undefined));

    // Backfill before the trigram index exists: one bulk insert into an
    // unindexed-but-PK table is much cheaper than maintaining GIN per row.
    await step('Backfilling iptv_channel_names', () => cleanup.reconcileChannelNames());

    await step('Building idx_iptv_channel_names_name_trgm CONCURRENTLY', () => client.query(
      `CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_iptv_channel_names_name_trgm
         ON iptv_channel_names USING gin (name gin_trgm_ops)`
    ).then(() => undefined));

    await step('ANALYZE', async () => {
      await client.query('ANALYZE iptv_channel_names');
      await client.query('ANALYZE iptv_channels_search');
    });

    const { rows } = await client.query(
      `SELECT (SELECT count(*) FROM iptv_channel_names)::int AS names,
              (SELECT reltuples::bigint FROM pg_class WHERE relname = 'iptv_channels_search') AS search_rows_est,
              pg_size_pretty(pg_total_relation_size('iptv_channel_names')) AS names_size,
              pg_size_pretty(pg_relation_size('idx_iptv_channels_search_user_name')) AS expansion_idx_size`
    );
    console.log('Post-migration:', rows[0]);
  } finally {
    client.release();
  }
  process.exit(0);
})().catch((e) => { console.error('Migration 056 failed:', e.message); process.exit(1); });
