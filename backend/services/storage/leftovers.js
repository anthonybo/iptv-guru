/**
 * Space nothing uses any more, and giving it back. Run from the Storage page and after each guide sync
 * (workers/epgSync.js), unless switched off on that page. Three kinds, nothing else is ever touched:
 *   removed  the channel table of an account that no longer exists
 *   empty    the channel table of an account with no channels left in it, still as big as when it was full
 *   guide    listings of a guide not in use, not loaded for a week, and all of them over
 * Each is checked again under a lock right before it goes; what is busy is left for next time.
 * `db` is anything with query().
 */
const { enabled } = require('../guideSources/catalog');

const WORTH_IT = 1024 * 1024; // an empty table is never quite 0 bytes
const UNUSED_DAYS = 7;
const TABLE = /^(iptv_channels_p_\d+|epg_programs_p_[A-Za-z0-9_-]{1,40})$/;
const quoted = (table) => { if (!TABLE.test(table)) throw new Error(`not a table to clean up: ${table}`); return `"${table}"`; };
const hasRows = async (db, table, where = '') => (await db.query(`SELECT EXISTS (SELECT 1 FROM ${quoted(table)} ${where}) AS yes`)).rows[0].yes;

/** Every account's channel table. `channels` is PostgreSQL's estimate, -1 when it has none. */
const accountTables = async (db) => (await db.query(`
  SELECT c.relname AS "table", substring(c.relname from '_p_(\\d+)$')::int AS id, pg_total_relation_size(c.oid)::float8 AS bytes,
         c.reltuples::float8 AS channels, s.id IS NOT NULL AS exists, s.url
    FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
    LEFT JOIN iptv_sources s ON s.id = substring(c.relname from '_p_(\\d+)$')::int
   WHERE i.inhparent = 'iptv_channels'::regclass AND c.relname ~ '^iptv_channels_p_\\d+$'`)).rows;

/** Every guide's listings. */
const guideTables = async (db) => (await db.query(`
  SELECT c.relname AS "table", substring(c.relname from 16) AS id, pg_total_relation_size(c.oid)::float8 AS bytes, s.name,
         COALESCE(s.last_updated < now() - $1 * interval '1 day', true) AS old
    FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
    LEFT JOIN epg_sources s ON s.id = substring(c.relname from 16)
   WHERE i.inhparent = 'epg_programs'::regclass AND c.relname LIKE 'epg\\_programs\\_p\\_%'`, [UNUSED_DAYS])).rows;

/** [{ kind, table, id, bytes }] */
async function find(db, { accounts, guides } = {}) {
  const out = [];
  for (const t of accounts || await accountTables(db)) {
    if (!t.exists) out.push({ kind: 'removed', table: t.table, id: t.id, bytes: t.bytes });
    else if (t.channels <= 0 && t.bytes > WORTH_IT && !await hasRows(db, t.table)) out.push({ kind: 'empty', table: t.table, id: t.id, bytes: t.bytes });
  }
  const used = new Set((await enabled(db)).map((s) => s.id));
  for (const t of guides || await guideTables(db)) {
    if (!used.has(t.id) && t.old && !await hasRows(db, t.table, 'WHERE stop_time > now()')) out.push({ kind: 'guide', table: t.table, id: t.id, bytes: t.bytes });
  }
  return out;
}

const size = async (db, table) => Number((await db.query('SELECT pg_total_relation_size($1::regclass) AS n', [quoted(table)])).rows[0].n);

/** One leftover, inside a transaction. Resolves with the bytes given back; 0 when it turned out to be in use. */
async function drop(db, { kind, table, id }) {
  // Reads of the table's parent wait behind this: only for a moment.
  await db.query("SET LOCAL lock_timeout = '1500ms'");
  await db.query("SET LOCAL statement_timeout = '2min'");
  const name = quoted(table);
  if (kind === 'empty') {
    await db.query(`LOCK TABLE ONLY ${name} IN ACCESS EXCLUSIVE MODE`); // an import that is running holds it
    if (await hasRows(db, table)) return 0;
    const before = await size(db, table);
    await db.query(`TRUNCATE ONLY ${name}`);
    return before - await size(db, table);
  }
  if (kind === 'removed') {
    if ((await db.query('SELECT 1 FROM iptv_sources WHERE id = $1', [id])).rows.length) return 0;
    const before = await size(db, table);
    await db.query(`DROP TABLE ${name}`);
    await db.query('DELETE FROM iptv_channels_search WHERE source_id = $1', [id]);
    return before;
  }
  if ((await enabled(db)).some((s) => s.id === id)) return 0;
  await db.query(`ALTER TABLE epg_programs DETACH PARTITION ${name}`);
  if (await hasRows(db, table, 'WHERE stop_time > now()')) throw new Error('it has listings again');
  const before = await size(db, table);
  await db.query(`DROP TABLE ${name}`);
  await db.query('UPDATE epg_sources SET program_count = 0 WHERE id = $1', [id]);
  return before;
}

/**
 * Cleans up. `transaction(work)` runs work(client) in one; `onProgress(done, total)`.
 * Resolves with { freed, removed: { kind: count }, busy }.
 */
async function clean(db, transaction, { byHand = false, onProgress = () => {}, log = () => {} } = {}) {
  const found = await find(db);
  const out = { freed: 0, removed: {}, busy: 0 };
  for (const [i, item] of found.entries()) {
    onProgress(i, found.length);
    try {
      const freed = await transaction((client) => drop(client, item));
      if (freed) { out.freed += freed; out.removed[item.kind] = (out.removed[item.kind] || 0) + 1; }
    } catch (err) { out.busy += 1; log(`${item.table} left for next time: ${err.message}`); }
  }
  if (out.freed) await db.query('INSERT INTO storage_cleanups (by_hand, freed, removed) VALUES ($1, $2, $3)', [byHand, out.freed, JSON.stringify(out.removed)]);
  return out;
}

const isAuto = async (db) => (await db.query('SELECT auto_clean FROM storage_settings')).rows[0]?.auto_clean ?? true;

module.exports = { find, clean, isAuto, accountTables, guideTables };
