/**
 * expiredSourceCleanup — drop the VOD and channel rows belonging to IPTV
 * accounts whose subscription has expired.
 *
 * An expired account serves nothing. Its rows were still filling the browse
 * grid and the database: at the time this was written, 41 of one user's
 * accounts were expired and between them held 881,855 movie rows, 231,001
 * series rows and 431,066 channels — 1.5M rows, and roughly half the movie
 * catalog, for titles that could not play. If such an account is ever renewed
 * or re-added, a normal refresh repopulates all of it, so there is nothing
 * here worth keeping.
 *
 * Deliberately NOT deleted:
 *
 *   - `iptv_sources` itself. The user decides whether to remove an account;
 *     this only reclaims its payload. An expired row still needs to appear on
 *     the Expired tab.
 *   - `epg_matches`. `channel_id` is NOT unique across sources (the same
 *     `xtream_<id>` recurs on every provider that carries the channel), so a
 *     match usually also resolves through a surviving source. Deleting matches
 *     by joining through the expired sources' channels destroys matches that
 *     were never broken — verified: all 4 of one user's matched channels still
 *     resolved on 4-13 surviving sources after a full purge.
 *
 * `channel_favorites` IS deleted, because it is keyed by source_id and a
 * favorite pointing at a dead account cannot be played.
 */
const postgresService = require('./postgresService');
const logger = require('../config/logger');

// Only purge accounts that have been expired a while. A subscription renewed
// a day late should not have cost the user their whole library in the
// meantime — the catalog filter already hides it from browse, so there is no
// need to be hasty about the rows.
const MIN_EXPIRED_DAYS = 14;

// Deleting ~1.5M rows in one statement is a multi-minute transaction holding
// locks on partitioned tables. Chunking by source keeps each transaction
// short and lets the job stop cleanly partway.
const SOURCES_PER_BATCH = 8;

// `{1,12}` rather than `+` is load-bearing, not cosmetic. Postgres does not
// guarantee the regex is evaluated before the cast in the same WHERE clause,
// so an over-long digit string reaches `::bigint` and raises
// "value out of range for type bigint" — which would abort this whole job,
// permanently, on one bad provider value. Twelve digits of epoch seconds
// reaches the year 33658; anything longer is garbage and is treated as
// "no known expiry" (never purged), matching utils/sourceHealth.js.
const EXPIRED_SOURCE_SQL = `
  SELECT id, user_id, name
    FROM iptv_sources
   WHERE exp_date ~ '^[0-9]{1,12}$'
     AND to_timestamp(exp_date::bigint) < NOW() - ($1 || ' days')::interval
`;

async function findExpiredSources(minDays = MIN_EXPIRED_DAYS) {
  const r = await postgresService.query(EXPIRED_SOURCE_SQL, [String(minDays)]);
  return r.rows;
}

/**
 * @param {object}  [opts]
 * @param {number}  [opts.minDays]  how long expired before purging
 * @param {boolean} [opts.dryRun]   count what would go, delete nothing
 * @returns {Promise<{sources:number, movies:number, series:number, channels:number, favorites:number}>}
 */
async function purgeExpiredSourceData(opts = {}) {
  const minDays = opts.minDays ?? MIN_EXPIRED_DAYS;
  const totals = { sources: 0, movies: 0, series: 0, channels: 0, favorites: 0 };

  const sources = await findExpiredSources(minDays);
  if (!sources.length) return totals;

  if (opts.dryRun) {
    const ids = sources.map((s) => s.id);
    const counts = await postgresService.query(
      `SELECT
         (SELECT count(*) FROM movie_streams     WHERE source_id = ANY($1)) AS movies,
         (SELECT count(*) FROM series_sources    WHERE source_id = ANY($1)) AS series,
         (SELECT count(*) FROM iptv_channels     WHERE source_id = ANY($1)) AS channels,
         (SELECT count(*) FROM channel_favorites WHERE source_id = ANY($1)) AS favorites`,
      [ids]
    );
    const c = counts.rows[0] || {};
    return {
      sources: sources.length,
      movies: Number(c.movies) || 0,
      series: Number(c.series) || 0,
      channels: Number(c.channels) || 0,
      favorites: Number(c.favorites) || 0
    };
  }

  for (let i = 0; i < sources.length; i += SOURCES_PER_BATCH) {
    const ids = sources.slice(i, i + SOURCES_PER_BATCH).map((s) => s.id);
    const client = await postgresService.pool.connect();
    try {
      await client.query('BEGIN');
      // SET LOCAL, not SET: a plain SET is session-scoped and `pg` does not
      // reset session state on release(), so the connection would go back
      // into the pool carrying this timeout and every later query on it would
      // inherit a 15-minute budget instead of the app-wide 30s.
      // Well above what a batch of 8 sources needs, but finite — an
      // unbounded delete on these tables is how the database gets wedged.
      await client.query('SET LOCAL statement_timeout = 900000');
      const fav = await client.query('DELETE FROM channel_favorites WHERE source_id = ANY($1)', [ids]);
      const ser = await client.query('DELETE FROM series_sources    WHERE source_id = ANY($1)', [ids]);
      const mov = await client.query('DELETE FROM movie_streams     WHERE source_id = ANY($1)', [ids]);
      const chn = await client.query('DELETE FROM iptv_channels      WHERE source_id = ANY($1)', [ids]);
      // The search shadow (migration 033) has no FK, so it has to be cleared
      // by hand. Leaving it out is how 622,884 rows from 62 accounts with no
      // channels left stayed in iptv_channels_search — 21% of it — and kept
      // being scanned by every multi-view search.
      await client.query('DELETE FROM iptv_channels_search WHERE source_id = ANY($1)', [ids]);
      // iptv_sources.channel_count is a stored count, not a view over
      // iptv_channels. Leaving it behind makes the source advertise channels
      // it no longer has — the row reads "31,202 channels", you open it, and
      // there is nothing there. Zero it in the same transaction so the count
      // and the rows can never disagree.
      await client.query(
        `UPDATE iptv_sources SET channel_count = 0, updated_at = NOW()
          WHERE id = ANY($1) AND COALESCE(channel_count, 0) <> 0`,
        [ids]
      );
      await client.query('COMMIT');

      totals.sources   += ids.length;
      totals.favorites += fav.rowCount;
      totals.series    += ser.rowCount;
      totals.movies    += mov.rowCount;
      totals.channels  += chn.rowCount;
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch (_) {}
      logger.error(`[expiredCleanup] batch ${ids.join(',')} failed: ${err.message}`);
      // Keep going — one bad source should not strand the rest.
    } finally {
      client.release();
    }
  }

  logger.info(
    `[expiredCleanup] purged ${totals.sources} expired source(s): ` +
    `${totals.movies} movies, ${totals.series} series, ${totals.channels} channels, ` +
    `${totals.favorites} favorites`
  );
  return totals;
}

/**
 * Rebuild the VOD catalog indexes.
 *
 * The catalog refresh is DELETE-all + INSERT-all, so every run re-inserts every
 * index entry — including a GIN trigram index on `title` — and leaves the old
 * entries behind. This is fast, not gradual: **one** rebuild took the indexes
 * from 60 MB to 131 MB. A bloated index makes the next rebuild slower, which
 * bloats it further. Left alone `vod_catalog_movies` reached a 70 MB heap
 * carrying 290 MB of indexes (the rating index was 77 MB for 167k numeric
 * values — ~480 bytes/row against ~20 expected), and the rebuild went from
 * ~125s to 818s and started hitting its statement_timeout.
 *
 * Measured: REINDEX 59s, indexes 290 MB → 60 MB, next rebuild 818s → 56s.
 *
 * Weekly rather than after every rebuild: REINDEX costs about as much as a
 * rebuild does, and refreshes run at most every 6h, so a week's worth of churn
 * is still cheap to undo in one pass.
 *
 * CONCURRENTLY so browse keeps working while it runs.
 */
async function reindexVodCatalogs() {
  const out = {};
  for (const table of ['vod_catalog_movies', 'vod_catalog_series']) {
    let client = await postgresService.pool.connect();
    try {
      // REINDEX cannot run inside a transaction block, so SET LOCAL is not
      // available and this has to be a session-level SET. That makes the
      // reset below mandatory: `pg` does not clear session state on
      // release(), so without it this connection rejoins the pool with NO
      // statement timeout at all — the exact unbounded-query condition that
      // wedges the database.
      await client.query('SET statement_timeout = 0');
      const t0 = Date.now();
      await client.query(`REINDEX TABLE CONCURRENTLY ${table}`);
      out[table] = Date.now() - t0;
    } catch (err) {
      logger.warn(`[expiredCleanup] REINDEX ${table} failed: ${err.message}`);
      out[table] = null;
    } finally {
      try {
        await client.query('RESET statement_timeout');
      } catch (e) {
        // Could not restore the default — destroy the connection rather than
        // hand an unbounded one back to the pool.
        logger.warn(`[expiredCleanup] RESET after REINDEX failed, discarding connection: ${e.message}`);
        try { client.release(true); } catch (_) {}
        client = null;
      }
      if (client) client.release();
    }
  }
  logger.info(`[expiredCleanup] reindexed VOD catalogs: ${JSON.stringify(out)}`);
  return out;
}

/**
 * Delete iptv_channels_search rows whose source no longer has any
 * iptv_channels rows.
 *
 * The shadow is kept in step by hand, and any path that clears a source's
 * channels without clearing the shadow leaves rows behind — rows that still
 * match every search and can never play. This is the safety net for that.
 *
 * The distinct source_ids come from a loose index scan (one probe per source
 * on the source_id btree) rather than a GROUP BY over the whole table. The
 * liveness check and the delete are one statement, so a refresh that commits
 * a source's first channels in between cannot have them deleted.
 *
 * @returns {Promise<{sources:number, rows:number}>}
 */
async function purgeOrphanedSearchRows() {
  const { rows } = await postgresService.query(`
    WITH RECURSIVE ids AS (
      (SELECT source_id FROM iptv_channels_search ORDER BY source_id LIMIT 1)
      UNION ALL
      SELECT (SELECT c.source_id FROM iptv_channels_search c
               WHERE c.source_id > ids.source_id
               ORDER BY c.source_id LIMIT 1)
        FROM ids WHERE ids.source_id IS NOT NULL
    )
    SELECT source_id FROM ids WHERE source_id IS NOT NULL`);

  const out = { sources: 0, rows: 0 };
  for (const { source_id: id } of rows) {
    const client = await postgresService.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL statement_timeout = 900000');
      const del = await client.query(
        `DELETE FROM iptv_channels_search
          WHERE source_id = $1
            AND NOT EXISTS (SELECT 1 FROM iptv_channels WHERE source_id = $1)`,
        [id]
      );
      await client.query('COMMIT');
      if (del.rowCount > 0) {
        out.sources += 1;
        out.rows += del.rowCount;
      }
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch (_) {}
      logger.error(`[expiredCleanup] orphan search purge for source ${id} failed: ${err.message}`);
    } finally {
      client.release();
    }
  }
  logger.info(`[expiredCleanup] purged ${out.rows} orphaned search row(s) from ${out.sources} source(s)`);
  return out;
}

/**
 * Bring iptv_channel_names (migration 056) back in line with
 * iptv_channels_search: add any name the shadow carries that the table is
 * missing, and drop names no row carries any more.
 *
 * saveChannels adds names as sources refresh, but nothing removes them there,
 * and its insert is best-effort. A stale name is harmless — search expands it
 * to zero rows — so a weekly pass is enough. Two transactions, so the long
 * insert does not hold name locks through the prune as well.
 *
 * @returns {Promise<{added:number, pruned:number}>}
 */
async function reconcileChannelNames() {
  const maxBytes = postgresService.CHANNEL_NAME_MAX_BYTES;
  const run = async (sql) => {
    const client = await postgresService.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL statement_timeout = 1800000');
      const r = await client.query(sql);
      await client.query('COMMIT');
      return r.rowCount;
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch (_) {}
      throw err;
    } finally {
      client.release();
    }
  };
  const added = await run(`
    INSERT INTO iptv_channel_names (user_id, name)
    SELECT DISTINCT user_id, name FROM iptv_channels_search
     WHERE octet_length(name) <= ${maxBytes}
     ORDER BY user_id, name
    ON CONFLICT DO NOTHING`);
  const pruned = await run(`
    DELETE FROM iptv_channel_names n
     WHERE NOT EXISTS (
       SELECT 1 FROM iptv_channels_search c
        WHERE c.user_id = n.user_id AND c.name = n.name
          AND octet_length(c.name) <= ${maxBytes})`);
  logger.info(`[expiredCleanup] channel names reconciled: +${added} added, ${pruned} pruned`);
  return { added, pruned };
}

module.exports = {
  purgeExpiredSourceData,
  findExpiredSources,
  reindexVodCatalogs,
  purgeOrphanedSearchRows,
  reconcileChannelNames,
  MIN_EXPIRED_DAYS
};
