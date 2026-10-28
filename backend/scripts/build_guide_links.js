#!/usr/bin/env node
/**
 * Rebuild guide links and guide rows now (normally done by every EPG sync).
 *   node scripts/build_guide_links.js [userId]
 */
require('dotenv').config({ quiet: true });
const { Client } = require('pg');
const { buildLinks } = require('../workers/guideLinks');
const { refreshGuidePrograms } = require('../workers/guidePrograms');

(async () => {
  const db = new Client({
    host: process.env.POSTGRES_HOST || 'localhost', port: parseInt(process.env.POSTGRES_PORT, 10) || 5432,
    database: process.env.POSTGRES_DB || 'iptvguru', user: process.env.POSTGRES_USER || 'iptvguru',
    password: process.env.POSTGRES_PASSWORD, application_name: 'guide-links'
  });
  await db.connect();
  await db.query('SET statement_timeout = 0');
  const users = process.argv[2] ? [{ user_id: +process.argv[2] }]
    : (await db.query('SELECT DISTINCT user_id FROM iptv_sources WHERE user_id IS NOT NULL')).rows;
  for (const { user_id: u } of users) {
    const t = Date.now();
    console.log(`user ${u}:`, JSON.stringify(await buildLinks(db, u)), `${Math.round((Date.now() - t) / 1000)}s`);
  }
  console.log('guide programs:', JSON.stringify(await refreshGuidePrograms(db)));
  await db.end();
})().catch((err) => { console.error(err.message); process.exit(1); });
