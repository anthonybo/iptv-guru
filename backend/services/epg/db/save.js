/** Writing guide sources, channels and programmes. */
const logger = require('../../../config/logger');
const { pool } = require('../../postgresService');
const copyFrom = require('pg-copy-streams').from;
const { Readable } = require('stream');
const { ensureProgramsPartition, isProgramsPartitioned } = require('./partitions');

// The pool sets statement_timeout to 30s for OLTP work (see postgresService) —
// a deliberate cap, because a long query holding a pooled connection used to
// saturate the DB. Bulk EPG ingestion is a batch job, not OLTP, and it was
// being killed by that cap: the nightly refresh lost five sources in one run
// to "canceling statement due to statement timeout", including
// "Open EPG - Sports" — 35 channels, which cannot take 30s on its own. The
// cause is contention (live-scores UPDATEs, the VOD enrichment scan over a
// 2.9GB movie_streams, prewarm) against a 128MB shared_buffers, not query cost.
//
// So raise the ceiling for bulk statements only. Deliberately finite rather
// than 0 — a runaway batch should still die eventually instead of pinning a
// connection forever, which is the failure the 30s cap exists to prevent.
// Applied with SET LOCAL inside the existing transactions, so it reverts on
// COMMIT/ROLLBACK and can never leak to the next user of that pooled client.
const BULK_STATEMENT_TIMEOUT_MS =
  parseInt(process.env.EPG_BULK_STATEMENT_TIMEOUT_MS, 10) || 600000; // 10 minutes

module.exports = {
  /**
   * Save EPG source data
   */
  async saveSource(source) {
    try {
      // owner_iptv_source_id (post-035): null for global public EPGs
      // (epg.pw, EPG Talk Guide, …), set for bundled EPGs that came
      // from a specific iptv_source's provider. We COALESCE on
      // UPSERT so a later save that doesn't pass an owner doesn't
      // accidentally null it out — once a row is marked as owned by
      // an iptv_source it stays that way until the owner is deleted
      // (CASCADE handles the cleanup).
      const query = `
        INSERT INTO epg_sources (id, name, url, file_path, channel_count, program_count, owner_iptv_source_id, last_updated)
        VALUES ($1, $2, $3, $4, COALESCE($5, 0), COALESCE($6, 0), $7, CURRENT_TIMESTAMP)
        ON CONFLICT (id) DO UPDATE SET
          name = EXCLUDED.name,
          url = EXCLUDED.url,
          file_path = EXCLUDED.file_path,
          -- Counts are COALESCEd, not overwritten, for the same reason as the
          -- owner above: parseEpgSource calls saveSource to register a source
          -- BEFORE it downloads anything, and passing 0 there used to reset a
          -- healthy source to "0 channels, 0 programs" while its rows were
          -- still in place. A refresh that then failed (bad download, timeout)
          -- left the guide correct but the source reading 0/0. Callers that
          -- genuinely know the counts pass them; updateSourceStats sets the
          -- real values when a parse completes.
          -- NB: $5/$6, not EXCLUDED.*. EXCLUDED holds the row that would have
          -- been inserted, i.e. the COALESCE($5, 0) above — already 0, never
          -- null — so COALESCEing EXCLUDED against the existing value can
          -- never preserve anything. The raw parameter is what carries the
          -- "caller said nothing" signal.
          channel_count = COALESCE($5, epg_sources.channel_count),
          program_count = COALESCE($6, epg_sources.program_count),
          owner_iptv_source_id = COALESCE(EXCLUDED.owner_iptv_source_id, epg_sources.owner_iptv_source_id),
          last_updated = CURRENT_TIMESTAMP
        RETURNING *
      `;

      const values = [
        source.id,
        source.name,
        source.url || null,
        source.filePath || null,
        // null (not 0) when unspecified, so the COALESCEs above can tell
        // "caller didn't say" apart from "caller means zero".
        source.channelCount ?? null,
        source.programCount ?? null,
        source.ownerIptvSourceId || null
      ];

      const result = await pool.query(query, values);
      const saved = result.rows[0];
      // Provision the epg_programs partition for this source so the
      // first parse run can TRUNCATE+COPY into it directly rather
      // than landing rows in the DEFAULT partition. Safe no-op on
      // pre-034 databases (regular table) and on rerun for sources
      // whose partition already exists.
      try {
        await ensureProgramsPartition(saved.id);
      } catch (e) {
        logger.warn(`[saveSource] failed to provision partition for ${saved.id}: ${e.message}`);
      }
      return saved;
    } catch (error) {
      logger.error(`Error saving EPG source: ${error.message}`);
      throw error;
    }
  },

  /**
   * Save EPG channel data
   */
  async saveChannel(channel) {
    try {
      // ON CONFLICT (id, source_id) — composite PK per mig 036.
      // See bulk saveChannels (line ~313) for the rationale.
      const query = `
        INSERT INTO epg_channels (id, source_id, name, icon, language_code, categories_csv, last_updated)
        VALUES ($1, $2, $3, $4, $5, $6, CURRENT_TIMESTAMP)
        ON CONFLICT (id, source_id) DO UPDATE SET
          name = EXCLUDED.name,
          icon = EXCLUDED.icon,
          language_code = EXCLUDED.language_code,
          categories_csv = EXCLUDED.categories_csv,
          last_updated = CURRENT_TIMESTAMP
        RETURNING *
      `;

      const values = [
        channel.id,
        channel.sourceId,
        channel.name,
        channel.icon || null,
        channel.languageCode || null,
        channel.categoriesCSV || null
      ];

      const result = await pool.query(query, values);
      return result.rows[0];
    } catch (error) {
      logger.error(`Error saving EPG channel: ${error.message}`);
      throw error;
    }
  },

  /**
   * Save EPG program data
   */
  async saveProgram(program) {
    try {
      const query = `
        INSERT INTO epg_programs (id, channel_id, source_id, title, description, start_time, stop_time, categories, last_updated)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, CURRENT_TIMESTAMP)
        ON CONFLICT (id) DO UPDATE SET
          channel_id = EXCLUDED.channel_id,
          source_id = EXCLUDED.source_id,
          title = EXCLUDED.title,
          description = EXCLUDED.description,
          start_time = EXCLUDED.start_time,
          stop_time = EXCLUDED.stop_time,
          categories = EXCLUDED.categories,
          last_updated = CURRENT_TIMESTAMP
        RETURNING *
      `;

      const values = [
        program.id,
        program.channelId,
        program.sourceId,
        program.title,
        program.description || null,
        program.start,
        program.stop,
        program.categories || []
      ];

      const result = await pool.query(query, values);
      return result.rows[0];
    } catch (error) {
      logger.error(`Error saving EPG program: ${error.message}`);
      throw error;
    }
  },

  /**
   * Save multiple channels in bulk (ultra-fast COPY method)
   */
  async saveChannels(channels) {
    if (!channels || channels.length === 0) {
      return { acknowledged: true, modifiedCount: 0 };
    }

    const client = await pool.connect();

    try {
      // Use COPY for 10-100x faster bulk insert
      // First create temp table, COPY into it, then upsert to main table
      await client.query('BEGIN');
      // Batch job — exempt from the pool's 30s OLTP cap. Reverts on COMMIT.
      await client.query(`SET LOCAL statement_timeout = ${BULK_STATEMENT_TIMEOUT_MS}`);

      // Create temporary table
      await client.query(`
        CREATE TEMP TABLE temp_epg_channels (LIKE epg_channels INCLUDING DEFAULTS)
        ON COMMIT DROP
      `);

      // Prepare CSV data for COPY
      const csvLines = channels.map(channel => {
        const values = [
          channel.id || '',
          channel.sourceId || '',
          channel.name || '',
          channel.icon || '',
          channel.languageCode || '',
          channel.categoriesCSV || ''
        ];
        // Escape values and create tab-separated line
        return values.map(v => String(v).replace(/\\/g, '\\\\').replace(/\t/g, '\\t').replace(/\n/g, '\\n')).join('\t');
      });

      // Create readable stream from CSV data
      const stream = Readable.from(csvLines.join('\n'));

      // Use COPY to load data into temp table (super fast!)
      const copyStream = client.query(copyFrom(`
        COPY temp_epg_channels (id, source_id, name, icon, language_code, categories_csv)
        FROM STDIN
      `));

      // Pipe data to PostgreSQL with proper error handling
      await new Promise((resolve, reject) => {
        let finished = false;

        const cleanup = () => {
          try {
            stream.destroy();
          } catch (e) {
            // Ignore cleanup errors
          }
        };

        const onFinish = () => {
          if (!finished) {
            finished = true;
            resolve();
          }
        };

        const onError = (err) => {
          if (!finished) {
            finished = true;
            cleanup();
            reject(err);
          }
        };

        // Handle errors from both streams
        stream.on('error', onError);
        copyStream.on('error', onError);
        copyStream.on('finish', onFinish);

        // Pipe the data
        stream.pipe(copyStream);
      });

      // First, deduplicate the temp table itself (keep first occurrence based on ctid)
      // Using PostgreSQL-documented approach with CTE and window function
      await client.query(`
        WITH duplicates AS (
          SELECT ctid,
                 ROW_NUMBER() OVER (PARTITION BY id ORDER BY ctid) AS rn
          FROM temp_epg_channels
        )
        DELETE FROM temp_epg_channels
        WHERE ctid IN (
          SELECT ctid FROM duplicates WHERE rn > 1
        )
      `);

      // Insert from deduplicated temp table to main table. Conflict
      // target is (id, source_id) — the composite PK introduced by
      // migration 036. Before 036 it was just (id), and that bug
      // caused every source's saveChannels call to STEAL ownership
      // of channel ids it shared with other sources (e.g. "a&e.us"
      // appears in EPG.pw, EPG Talk Guide, AND every Xtream
      // provider's bundled EPG — the last writer owned it
      // exclusively, leaving the others with 0 channels and orphan
      // programs). With (id, source_id) each source owns its own
      // row independently and refresh of one source never touches
      // another source's rows.
      const result = await client.query(`
        INSERT INTO epg_channels (id, source_id, name, icon, language_code, categories_csv, last_updated)
        SELECT id, source_id, name, icon, language_code, categories_csv, CURRENT_TIMESTAMP
        FROM temp_epg_channels
        ON CONFLICT (id, source_id) DO UPDATE SET
          name = EXCLUDED.name,
          icon = EXCLUDED.icon,
          language_code = EXCLUDED.language_code,
          categories_csv = EXCLUDED.categories_csv,
          last_updated = CURRENT_TIMESTAMP
      `);

      await client.query('COMMIT');

      logger.info(`Bulk saved ${channels.length} EPG channels using COPY (ultra-fast)`);

      return {
        acknowledged: true,
        modifiedCount: result.rowCount,
        upsertedCount: result.rowCount
      };
    } catch (error) {
      await client.query('ROLLBACK');
      logger.error(`Error bulk saving EPG channels: ${error.message}`);
      throw error;
    } finally {
      client.release();
    }
  },

  /**
   * Save multiple programs in bulk (ultra-fast COPY method)
   */
  /**
   * Bulk-save EPG programs via COPY.
   *
   * Post-migration 034 (epg_programs partitioned by source_id), the
   * upstream parser flow is:
   *   1. epgParserService.parseEpgSource TRUNCATEs the source's
   *      partition (epg_programs_p_<source_id>) once at the start
   *   2. xmltvParser streams programs in 10k-row batches and calls
   *      savePrograms(batch) for each
   *
   * Because step 1 emptied the partition, step 2 has nothing to
   * conflict with — we can COPY straight into epg_programs (the
   * partition router places each row by its source_id) and skip the
   * temp-table + INSERT...ON CONFLICT round-trip entirely. That UPSERT
   * was the bottleneck: ~15-20s per 10k programs because every row
   * paid for a PK lookup + 7 index updates on the global table.
   *
   * For safety we keep the old path as a fallback on pre-034
   * databases where epg_programs is still a regular (non-partitioned)
   * table — the UPSERT is needed there because we can't TRUNCATE
   * per-source without DELETE-ing first.
   *
   * The streaming COPY format and category/description escaping are
   * lifted verbatim from the pre-034 implementation. Don't change the
   * Readable.from(...) → copyFrom pipeline without verifying it
   * survives the same edge cases (long descriptions, HTML in
   * categories, NULL channel_id, etc.).
   */
  async savePrograms(programs) {
    if (!programs || programs.length === 0) {
      return { acknowledged: true, modifiedCount: 0 };
    }

    const partitioned = await isProgramsPartitioned();
    const client = await pool.connect();

    try {
      await client.query('BEGIN');
      // Batch job — exempt from the pool's 30s OLTP cap. Reverts on COMMIT.
      await client.query(`SET LOCAL statement_timeout = ${BULK_STATEMENT_TIMEOUT_MS}`);

      // Always use a temp table — both pre-034 (target=global) and
      // post-034 (target=partition). The temp table absorbs intra-
      // source duplicate IDs (XMLTV feeds occasionally repeat a
      // programme tag across batches) and lets us INSERT...ON
      // CONFLICT DO NOTHING into the destination. Without it the
      // partition-direct COPY would abort the whole refresh on the
      // first cross-batch dupe — exactly what failed on Starlite
      // EPG (see backend logs 2026-05-22 16:29:51).
      //
      // CREATE TEMP TABLE on each call is ~5-10ms — negligible
      // compared to the 1-2s COPY itself. The temp drops on commit
      // so there's no accumulation.
      await client.query(`
        CREATE TEMP TABLE temp_epg_programs (LIKE epg_programs INCLUDING DEFAULTS)
        ON COMMIT DROP
      `);
      const copyTarget = 'temp_epg_programs';

      // Prepare CSV data for COPY - stream line-by-line to avoid
      // string length limits. Format columns must match the COPY
      // statement below.
      function* generateCSVLines() {
        for (const program of programs) {
          // Build PostgreSQL array - strip HTML and problematic
          // characters from categories.
          let categoriesValue = '{}';
          if (program.categories && program.categories.length > 0) {
            const cleanedCategories = program.categories.map(c => {
              return String(c)
                .replace(/<[^>]*>/g, '')  // Remove HTML tags
                .replace(/&[^;]+;/g, '')  // Remove HTML entities
                .trim();
            }).filter(c => c.length > 0);

            if (cleanedCategories.length > 0) {
              const escapedCats = cleanedCategories.map(c =>
                `"${c.replace(/\\/g, '\\\\\\\\').replace(/"/g, '\\\\"')}"`
              );
              categoriesValue = `{${escapedCats.join(',')}}`;
            }
          }

          const values = [
            program.id || '',
            program.channelId || '',
            program.sourceId || '',
            program.title || '',
            (program.description || '').substring(0, 10000),
            program.start ? new Date(program.start).toISOString() : '',
            program.stop ? new Date(program.stop).toISOString() : '',
            categoriesValue
          ];

          // Escape values for COPY format (but NOT categories — already escaped above).
          const escapedValues = values.map((v, idx) => {
            if (idx === 7) return v;
            return String(v).replace(/\\/g, '\\\\').replace(/\t/g, '\\t').replace(/\n/g, '\\n').replace(/\r/g, '\\r');
          });

          yield escapedValues.join('\t') + '\n';
        }
      }

      const stream = Readable.from(generateCSVLines());
      const copyStream = client.query(copyFrom(`
        COPY ${copyTarget} (id, channel_id, source_id, title, description, start_time, stop_time, categories)
        FROM STDIN
      `));

      await new Promise((resolve, reject) => {
        let finished = false;
        const cleanup = () => { try { stream.destroy(); } catch (e) {} };
        const onFinish = () => { if (!finished) { finished = true; resolve(); } };
        const onError = (err) => { if (!finished) { finished = true; cleanup(); reject(err); } };
        stream.on('error', onError);
        copyStream.on('error', onError);
        copyStream.on('finish', onFinish);
        stream.pipe(copyStream);
      });

      let modifiedCount;
      if (partitioned) {
        // Post-034: INSERT from temp into the partitioned parent.
        // Partition routing auto-places each row by source_id. The
        // ON CONFLICT target is the COMPOSITE PK (id, source_id) —
        // matches the partition's local PK created in migration 034.
        // DO NOTHING (vs DO UPDATE in the pre-034 fallback) — the
        // partition was TRUNCATEd at the start of the refresh, so
        // any conflict here is an intra-source duplicate that we
        // want to silently discard (NOT overwrite, which would be
        // wasted work). DISTINCT ON within the SELECT swallows
        // intra-batch dupes; ON CONFLICT handles the cross-batch
        // case.
        const result = await client.query(`
          INSERT INTO epg_programs (id, channel_id, source_id, title, description, start_time, stop_time, categories, last_updated)
          SELECT DISTINCT ON (id, source_id) id, channel_id, source_id, title, description, start_time, stop_time, categories, CURRENT_TIMESTAMP
          FROM temp_epg_programs
          ON CONFLICT (id, source_id) DO NOTHING
        `);
        modifiedCount = result.rowCount;
      } else {
        // Pre-034 fallback path — UPSERT from temp into the global
        // table, with DISTINCT ON to swallow intra-batch dupes.
        const result = await client.query(`
          INSERT INTO epg_programs (id, channel_id, source_id, title, description, start_time, stop_time, categories, last_updated)
          SELECT DISTINCT ON (id) id, channel_id, source_id, title, description, start_time, stop_time, categories, CURRENT_TIMESTAMP
          FROM temp_epg_programs
          ON CONFLICT (id) DO UPDATE SET
            channel_id = EXCLUDED.channel_id,
            source_id = EXCLUDED.source_id,
            title = EXCLUDED.title,
            description = EXCLUDED.description,
            start_time = EXCLUDED.start_time,
            stop_time = EXCLUDED.stop_time,
            categories = EXCLUDED.categories,
            last_updated = CURRENT_TIMESTAMP
        `);
        modifiedCount = result.rowCount;
      }

      await client.query('COMMIT');

      logger.info(
        `Bulk saved ${programs.length} EPG programs using COPY (${partitioned ? 'direct partition' : 'temp+upsert fallback'})`
      );

      return {
        acknowledged: true,
        modifiedCount,
        upsertedCount: modifiedCount
      };
    } catch (error) {
      await client.query('ROLLBACK');
      logger.error(`Error bulk saving EPG programs: ${error.message}`);
      throw error;
    } finally {
      client.release();
    }
  }
};
