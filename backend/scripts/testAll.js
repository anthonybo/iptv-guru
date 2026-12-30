#!/usr/bin/env node
/**
 * Runs every backend test file, several at once. Files that use the database take turns on one of
 * three databases (iptvguru_test and two copies made here and kept); the rest have lanes
 * of their own. Each file still runs alone in its own process. Prints failures in full.
 */
require('dotenv').config({ quiet: true });
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { Client } = require('pg');

const ROOT = path.join(__dirname, '..');
const MAIN = 'iptvguru_test';
const COPIES = ['iptvguru_test_2', 'iptvguru_test_3'];
const OTHER_LANES = 3; // mostly waiting on timers, so cheap
const FILE_LIMIT_MS = 120000;
// Known long ones go first, so no lane is left with one at the end.
const LONG = ['accountCheck', 'channelSave', 'liveOverlap', 'hlsSessions', 'vodUpstreamRelay', 'heavyWork', 'processEvents', 'vodCatalog'];

const env = process.env;
const client = () => new Client({ host: env.POSTGRES_HOST, port: env.POSTGRES_PORT, user: env.POSTGRES_USER, password: env.POSTGRES_PASSWORD, database: 'postgres' });

async function withServer(fn) {
  const c = client();
  await c.connect();
  try { return await fn(c); } finally { await c.end(); }
}
const dropCopies = () => withServer(async (c) => { for (const n of COPIES) await c.query(`DROP DATABASE IF EXISTS ${n} WITH (FORCE)`); });

/** What the main one's tables look like: a copy made from other tables is no use. */
async function shape() {
  const c = new Client({ host: env.POSTGRES_HOST, port: env.POSTGRES_PORT, user: env.POSTGRES_USER, password: env.POSTGRES_PASSWORD, database: MAIN });
  await c.connect();
  try {
    // Not the per-account partitions: tests come and go with those.
    const { rows: [r] } = await c.query(`
      WITH t AS (SELECT oid, relname FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p', 'v', 'm') AND NOT relispartition)
      SELECT md5(concat(
        (SELECT string_agg(concat_ws(' ', t.relname, a.attname, format_type(a.atttypid, a.atttypmod), a.attnotnull, pg_get_expr(d.adbin, d.adrelid)), ';' ORDER BY t.relname, a.attname)
           FROM t JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum > 0 AND NOT a.attisdropped LEFT JOIN pg_attrdef d ON d.adrelid = t.oid AND d.adnum = a.attnum),
        (SELECT string_agg(pg_get_indexdef(i.indexrelid), ';' ORDER BY pg_get_indexdef(i.indexrelid)) FROM t JOIN pg_index i ON i.indrelid = t.oid),
        (SELECT string_agg(t.relname || pg_get_constraintdef(k.oid), ';' ORDER BY t.relname, k.conname) FROM t JOIN pg_constraint k ON k.conrelid = t.oid),
        (SELECT string_agg(pg_get_triggerdef(g.oid), ';' ORDER BY t.relname, g.tgname) FROM t JOIN pg_trigger g ON g.tgrelid = t.oid WHERE NOT g.tgisinternal),
        (SELECT string_agg(pg_get_functiondef(p.oid), ';' ORDER BY p.oid::regprocedure::text) FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
          WHERE p.pronamespace = 'public'::regnamespace AND p.prokind IN ('f', 'p') AND l.lanname IN ('sql', 'plpgsql')))) AS md5`);
    return r.md5;
  } finally { await c.end(); }
}

/**
 * The databases to use. The copies stay for the next run: making and dropping them (3,300 files each)
 * took longer than the tests. No copies possible (no server, no right to create): just the main one.
 */
async function databases() {
  try {
    const now = await shape();
    await withServer(async (c) => {
      const { rows } = await c.query("SELECT datname, shobj_description(oid, 'pg_database') AS made_from FROM pg_database WHERE datname = ANY($1)", [COPIES]);
      for (const n of COPIES) {
        if (rows.some((r) => r.datname === n && r.made_from === now)) continue;
        await c.query(`DROP DATABASE IF EXISTS ${n} WITH (FORCE)`);
        await c.query(`CREATE DATABASE ${n} TEMPLATE ${MAIN}`);
        await c.query(`COMMENT ON DATABASE ${n} IS '${now}'`);
      }
    });
    return [MAIN, ...COPIES];
  } catch (e) {
    console.log(`One database only, so this takes longer (${e.message})`);
    await dropCopies().catch(() => {});
    return [MAIN];
  }
}

const running = new Set();
function run(file, db) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(process.execPath, ['--test', '--test-reporter=spec', '--test-force-exit', '--test-timeout=60000', file], { cwd: ROOT, env: { ...env, TEST_DB: db } });
    running.add(child);
    let out = '';
    // A file once passed its tests and never exited (2026-12-29); force-exit covers that, this the rest.
    const limit = setTimeout(() => { out += `\nSTOPPED: still running after ${FILE_LIMIT_MS / 1000}s\n`; child.kill('SIGKILL'); }, FILE_LIMIT_MS);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('close', (code) => {
      clearTimeout(limit);
      running.delete(child);
      const count = (k) => Number(out.match(new RegExp(`^ℹ ${k} (\\d+)`, 'm'))?.[1] || 0);
      resolve({ file, code, out, ms: Date.now() - started, tests: count('tests'), pass: count('pass'), skipped: count('skipped') });
    });
  });
}

async function main() {
  const started = Date.now();
  const rank = (f) => { const i = LONG.findIndex((n) => f.includes(n)); return i < 0 ? LONG.length : i; };
  const files = fs.readdirSync(path.join(ROOT, 'test')).filter((f) => f.endsWith('.test.js')).map((f) => `test/${f}`).sort((a, b) => rank(a) - rank(b));
  const usesDb = (f) => /helpers\/testDb|postgresService'\)/.test(fs.readFileSync(path.join(ROOT, f), 'utf8'));
  const withDb = files.filter(usesDb);
  const others = files.filter((f) => !withDb.includes(f));
  const dbs = await databases();
  const results = [];
  const lane = async (queue, db) => {
    while (queue.length) {
      const r = await run(queue.shift(), db);
      results.push(r);
      const ok = r.code === 0 && r.tests > 0;
      console.log(`${ok ? '✔' : '✖'} ${r.file}  ${r.pass}/${r.tests}  ${(r.ms / 1000).toFixed(1)}s`);
      if (!ok) console.log(r.out);
    }
  };
  await Promise.all([...dbs.map((db) => lane(withDb, db)), ...Array.from({ length: OTHER_LANES }, () => lane(others, MAIN))]);
  const sum = (k) => results.reduce((n, r) => n + r[k], 0);
  const bad = results.filter((r) => r.code !== 0 || !r.tests);
  console.log(`\n${results.length} files, ${sum('tests')} tests: ${sum('pass')} passed, ${sum('skipped')} skipped, ${bad.length} files failed, ${Math.round((Date.now() - started) / 1000)}s`);
  bad.forEach((r) => console.log(`FAILED ${r.file}`));
  process.exitCode = bad.length ? 1 : 0;
}

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => { running.forEach((c) => c.kill()); process.exit(130); });
}
main().catch((e) => { console.error(e); process.exit(1); });
