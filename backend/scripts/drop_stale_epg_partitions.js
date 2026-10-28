#!/usr/bin/env node
/**
 * Drop epg_programs partitions no enabled source owns, and those sources'
 * channel rows. Every guide read plans across all partitions, and deleting a
 * channel checks every partition through the programmes FK, so dead partitions
 * cost on every query.
 *
 * Kept: config/epg_sources.json sources with enabled: true, and every enabled
 * user_epg_sources URL. Everything else goes: provider ("bundled") EPG that
 * expired in September, disabled public sources, empty orphans. A dropped
 * source comes back on its next refresh (the partition is created on load).
 *
 * Measured 2026-10-27 before running: 208 partitions; 116 bundled (69 expired,
 * 4.2 GB; 47 empty), 70 orphans with no epg_sources row, 1 expired public
 * (Starlite), 17 public with data, of which 6 enabled + 2 user sources.
 *
 *   node scripts/drop_stale_epg_partitions.js            # dry run: list only
 *   node scripts/drop_stale_epg_partitions.js --apply
 */
require('dotenv').config({ quiet: true });
const crypto = require('crypto');
const { Client } = require('pg');
const config = require('../config/epg_sources.json');

const APPLY = process.argv.includes('--apply');
const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');

(async () => {
  const db = new Client({
    host: process.env.POSTGRES_HOST || 'localhost', port: parseInt(process.env.POSTGRES_PORT, 10) || 5432,
    database: process.env.POSTGRES_DB || 'iptvguru', user: process.env.POSTGRES_USER || 'iptvguru',
    password: process.env.POSTGRES_PASSWORD, application_name: 'epg-cleanup'
  });
  await db.connect();
  await db.query('SET statement_timeout = 0');
  await db.query("SET lock_timeout = '10s'");

  const keep = new Set(config.sources.filter(s => s.enabled).map(s => md5(s.url)));
  const user = await db.query('SELECT url FROM user_epg_sources WHERE enabled = true');
  user.rows.forEach(r => keep.add(md5(r.url)));

  const parts = (await db.query(`
    SELECT c.relname, replace(c.relname, 'epg_programs_p_', '') AS sid, pg_total_relation_size(c.oid) AS bytes,
           s.name, s.owner_iptv_source_id IS NOT NULL AS bundled
      FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
      LEFT JOIN epg_sources s ON s.id = replace(c.relname, 'epg_programs_p_', '')
     WHERE i.inhparent = 'epg_programs'::regclass AND c.relname LIKE 'epg_programs_p_%'
     ORDER BY 3 DESC`)).rows;
  const drop = parts.filter(p => !keep.has(p.sid));
  const mb = (b) => `${Math.round(b / 1048576)} MB`;
  console.log(`${parts.length} partitions; keeping ${parts.length - drop.length}, dropping ${drop.length} ` +
    `(${mb(drop.reduce((n, p) => n + Number(p.bytes), 0))})`);
  for (const p of parts.filter(p => keep.has(p.sid))) console.log(`  keep  ${p.name || p.sid}  ${mb(p.bytes)}`);
  for (const p of drop.slice(0, 12)) console.log(`  drop  ${p.bundled ? '[bundled] ' : ''}${p.name || '(no source row) ' + p.sid}  ${mb(p.bytes)}`);
  if (drop.length > 12) console.log(`  … and ${drop.length - 12} more`);
  if (!APPLY) { console.log('dry run — pass --apply to drop'); await db.end(); return; }

  let done = 0;
  for (const p of drop) {
    // Not CONCURRENTLY: Postgres refuses that while epg_programs has a default
    // partition ("cannot detach partitions concurrently when a default
    // partition exists"), which it does. A plain DETACH takes a brief exclusive
    // lock on the parent instead; lock_timeout keeps it from queueing behind a
    // long guide read (and every new read behind it) for more than a moment.
    for (let attempt = 1; ; attempt++) {
      try {
        await db.query("SET lock_timeout = '5s'");
        await db.query(`ALTER TABLE epg_programs DETACH PARTITION "${p.relname}"`);
        break;
      } catch (err) {
        if (attempt >= 5) throw err;
        console.log(`  retry ${p.relname}: ${err.message}`);
        await new Promise(r => setTimeout(r, 5000));
      }
    }
    await db.query(`DROP TABLE "${p.relname}"`);
    // With the partition gone, the FK check on these deletes only visits the
    // partitions that are left.
    await db.query('DELETE FROM epg_channels WHERE source_id = $1', [p.sid]);
    await db.query('UPDATE epg_sources SET channel_count = 0, program_count = 0 WHERE id = $1', [p.sid]);
    if (++done % 20 === 0) console.log(`  dropped ${done}/${drop.length}`);
  }
  console.log(`dropped ${done} partitions`);
  await db.end();
})().catch((err) => { console.error(err.message); process.exit(1); });
