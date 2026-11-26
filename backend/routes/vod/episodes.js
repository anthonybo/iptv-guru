// VOD series episodes: lazy upstream fetch + persist (mounted by routes/vod.js).
const express = require('express');
const router = express.Router();
const logger = require('../../config/logger');
const postgresService = require('../../services/postgresService');
const { requireAuth } = require('../../middleware/authMiddleware');
const xtreamVod = require('../../services/xtreamVodService');
const enrichmentService = require('../../services/tmdbEnrichmentService');

/**
 * GET /api/vod/series/:id/episodes
 * Lazy: when last_episode_fetch is NULL or > 24h old, hit
 * get_series_info upstream and persist. Then returns the cached
 * tree.
 *
 * Query: source_id (required when the series exists on multiple
 * sources — picks which provider to fetch from)
 */
router.get('/series/:id/episodes', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const [prefix, rawId] = String(req.params.id).split(':');
    const idNum = parseInt(rawId, 10);
    if (!['s', 'ss'].includes(prefix) || !Number.isFinite(idNum)) {
      return res.status(400).json({ success: false, error: 'Invalid id' });
    }
    const sourceIdReq = req.query.source_id ? parseInt(req.query.source_id, 10) : null;

    // Resolve series_sources row to fetch from. Prefer the user-
    // specified source_id; otherwise pick the most-recently-updated
    // one carrying this series.
    let seriesSourceRow;
    if (prefix === 'ss') {
      const r = await postgresService.query(
        `SELECT ss.*, s.url AS source_url, s.username, s.password, s.type AS source_type
         FROM series_sources ss JOIN iptv_sources s ON s.id = ss.source_id
         WHERE ss.id = $1 AND s.user_id = $2`,
        [idNum, userId]
      );
      seriesSourceRow = r.rows[0];
    } else {
      const params = [idNum, userId];
      let extra = '';
      if (sourceIdReq) {
        params.push(sourceIdReq);
        extra = ` AND ss.source_id = $${params.length}`;
      }
      const r = await postgresService.query(
        `SELECT ss.*, s.url AS source_url, s.username, s.password, s.type AS source_type
         FROM series_sources ss JOIN iptv_sources s ON s.id = ss.source_id
         WHERE ss.series_id = $1 AND s.user_id = $2${extra}
         ORDER BY ss.last_episode_fetch DESC NULLS LAST, ss.updated_at DESC
         LIMIT 1`,
        params
      );
      seriesSourceRow = r.rows[0];
    }
    if (!seriesSourceRow) return res.status(404).json({ success: false, error: 'Not found' });

    // Auto-enrich the series if it hasn't been yet. Without this,
    // persistEpisodeTree below takes the "no canonical" branch and
    // writes only to episode_streams — meaning no still_url, no
    // overview, and no Cinemeta backfill is possible. Enriching now
    // sets series_sources.series_id so the canonical path kicks in.
    //
    // If we just promoted series_id from null, force the lazy-fetch
    // to re-run by stomping `last_episode_fetch` in memory. Otherwise
    // a previous no-canonical lazy-fetch (which wrote rows to
    // episode_streams only) marks the series "fresh" for 24h and the
    // canonical episodes table stays empty — so the Cinemeta backfill
    // below has nothing to UPDATE.
    let justEnriched = false;
    if (!seriesSourceRow.series_id) {
      try {
        const enrichResult = await enrichmentService.enrichSeriesSourceId(seriesSourceRow.id);
        const refetch = await postgresService.query(
          `SELECT ss.*, s.url AS source_url, s.username, s.password, s.type AS source_type
           FROM series_sources ss JOIN iptv_sources s ON s.id = ss.source_id
           WHERE ss.id = $1`,
          [seriesSourceRow.id]
        );
        if (refetch.rows[0]) {
          if (refetch.rows[0].series_id && !seriesSourceRow.series_id) {
            justEnriched = true;
          }
          seriesSourceRow = refetch.rows[0];
          if (justEnriched) {
            // Force re-persist so canonical seasons/episodes get
            // populated from the upstream tree this time.
            seriesSourceRow.last_episode_fetch = null;
          }
        }
        logger.info(`[VOD episodes] auto-enrich for series_source ${seriesSourceRow.id}: ${JSON.stringify(enrichResult)} justEnriched=${justEnriched}`);
      } catch (enrichErr) {
        logger.warn(`[VOD episodes] auto-enrich failed: ${enrichErr.message}`);
      }
    }

    // If we have series_id but no canonical seasons yet (e.g. the
    // very first lazy-fetch ran while series was still unenriched and
    // wrote to episode_streams instead), force re-persist so the
    // canonical tables catch up.
    if (seriesSourceRow.series_id && !justEnriched) {
      const seasonCount = await postgresService.query(
        `SELECT COUNT(*)::int AS c FROM seasons WHERE series_id = $1`,
        [seriesSourceRow.series_id]
      );
      if ((seasonCount.rows[0]?.c || 0) === 0) {
        seriesSourceRow.last_episode_fetch = null;
      }
    }

    // Cache age check.
    const STALE_AFTER_MS = 24 * 60 * 60 * 1000;
    const lastFetch = seriesSourceRow.last_episode_fetch;
    const isFresh = lastFetch && (Date.now() - new Date(lastFetch).getTime()) < STALE_AFTER_MS;

    if (!isFresh && seriesSourceRow.source_type === 'xtream') {
      try {
        const tree = await xtreamVod.getSeriesInfo(
          {
            url: seriesSourceRow.source_url,
            username: seriesSourceRow.username,
            password: seriesSourceRow.password
          },
          seriesSourceRow.provider_series_id
        );
        await persistEpisodeTree(seriesSourceRow, tree);
      } catch (fetchErr) {
        // If the upstream fetch fails AND we have stale data,
        // return the stale data with a warning. If we have nothing,
        // surface the error.
        if (lastFetch) {
          logger.warn(`[VOD episodes] Refresh failed; serving stale: ${fetchErr.message}`);
        } else {
          throw fetchErr;
        }
      }
    }

    // Cinemeta episode backfill — Xtream often returns episodes with
    // no `info.movie_image` (the still) and a blank plot. Cinemeta's
    // `videos[]` carries metahub.space thumbnails + overviews keyed
    // by (season, episode_number). Overlay them onto canonical
    // episodes that are missing those fields. Cheap & idempotent.
    if (seriesSourceRow.series_id) {
      try {
        const seriesRow = await postgresService.query(
          `SELECT imdb_id FROM series WHERE id = $1`,
          [seriesSourceRow.series_id]
        );
        const imdbId = seriesRow.rows[0]?.imdb_id;
        if (imdbId) {
          const videos = await enrichmentService.fetchCinemetaSeriesEpisodes(imdbId);
          for (const v of videos) {
            if (!v.thumbnail && !v.overview && !v.title) continue;
            await postgresService.query(
              `UPDATE episodes e
               SET still_url = COALESCE(e.still_url, $1),
                   overview = COALESCE(e.overview, $2),
                   title = COALESCE(e.title, $3)
               FROM seasons se
               WHERE e.season_id = se.id
                 AND se.series_id = $4
                 AND se.season_number = $5
                 AND e.episode_number = $6`,
              [v.thumbnail, v.overview, v.title, seriesSourceRow.series_id, v.season, v.episode]
            );
          }
        }
      } catch (cmErr) {
        logger.warn(`[VOD episodes] Cinemeta backfill failed: ${cmErr.message}`);
      }
    }

    // Read back from the cache. If the series_sources row is linked
    // to a canonical series, read canonical seasons/episodes; if
    // not, fall back to reading directly from episode_streams via
    // a join through the series_source row.
    let canonicalRows = [];
    if (seriesSourceRow.series_id) {
      const r = await postgresService.query(
        `SELECT
           se.id AS season_id, se.season_number, se.name AS season_name,
           se.overview AS season_overview, se.poster_url AS season_poster,
           e.id AS episode_id, e.episode_number, e.title AS episode_title,
           e.overview AS episode_overview, e.runtime_secs, e.still_url,
           es.id AS episode_stream_id, es.source_id, es.provider_episode_id,
           es.container_extension, es.provider_title
         FROM seasons se
         LEFT JOIN episodes e ON e.season_id = se.id
         LEFT JOIN episode_streams es ON es.episode_id = e.id AND es.source_id = $2
         WHERE se.series_id = $1
         ORDER BY se.season_number, e.episode_number`,
        [seriesSourceRow.series_id, seriesSourceRow.source_id]
      );
      canonicalRows = r.rows;
    }

    // When canonical isn't populated yet, return episode_streams
    // grouped by provider season number.
    if (!canonicalRows.length) {
      const r = await postgresService.query(
        `SELECT es.id AS episode_stream_id, es.source_id, es.provider_episode_id,
                es.provider_season AS season_number, es.provider_episode_num AS episode_number,
                es.provider_title AS episode_title, es.container_extension
         FROM episode_streams es
         WHERE es.series_source_id = $1
         ORDER BY es.provider_season, es.provider_episode_num`,
        [seriesSourceRow.id]
      );
      // Group into the same shape the canonical path returns.
      const seasonsMap = new Map();
      for (const row of r.rows) {
        if (!seasonsMap.has(row.season_number)) {
          seasonsMap.set(row.season_number, {
            season_number: row.season_number,
            name: null,
            overview: null,
            poster_url: null,
            episodes: []
          });
        }
        seasonsMap.get(row.season_number).episodes.push({
          episode_stream_id: row.episode_stream_id,
          episode_number: row.episode_number,
          title: row.episode_title,
          container_extension: row.container_extension,
          provider_episode_id: row.provider_episode_id
        });
      }
      return res.json({
        success: true,
        from_source_id: seriesSourceRow.source_id,
        seasons: Array.from(seasonsMap.values())
      });
    }

    // Group canonical rows by season.
    const seasonsMap = new Map();
    for (const row of canonicalRows) {
      if (!seasonsMap.has(row.season_number)) {
        seasonsMap.set(row.season_number, {
          season_number: row.season_number,
          name: row.season_name,
          overview: row.season_overview,
          poster_url: row.season_poster,
          episodes: []
        });
      }
      if (row.episode_id) {
        seasonsMap.get(row.season_number).episodes.push({
          episode_id: row.episode_id,
          episode_stream_id: row.episode_stream_id,
          episode_number: row.episode_number,
          title: row.episode_title,
          overview: row.episode_overview,
          runtime_secs: row.runtime_secs,
          still_url: row.still_url,
          container_extension: row.container_extension,
          provider_episode_id: row.provider_episode_id
        });
      }
    }

    res.json({
      success: true,
      from_source_id: seriesSourceRow.source_id,
      seasons: Array.from(seasonsMap.values())
    });
  } catch (error) {
    logger.error(`[VOD episodes] failed: ${error.message}`);
    res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * Persist a freshly-fetched series tree into the canonical
 * seasons/episodes tables and the per-source episode_streams table.
 *
 * When the series_sources row has no series_id link (un-enriched),
 * we ONLY populate episode_streams — seasons/episodes wait for the
 * enrichment worker to mint a canonical series row.
 */
async function persistEpisodeTree(seriesSourceRow, tree) {
  await postgresService.transaction(async (client) => {
    if (seriesSourceRow.series_id) {
      // Canonical path: upsert seasons + episodes.
      for (const season of tree.seasons) {
        const seasonRes = await client.query(
          `INSERT INTO seasons (series_id, season_number, name, overview, poster_url, air_date)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (series_id, season_number) DO UPDATE SET
             name = EXCLUDED.name, overview = EXCLUDED.overview,
             poster_url = EXCLUDED.poster_url, air_date = EXCLUDED.air_date
           RETURNING id`,
          [
            seriesSourceRow.series_id,
            season.seasonNumber,
            season.name,
            season.overview,
            season.posterUrl,
            season.airDate || null
          ]
        );
        const seasonId = seasonRes.rows[0].id;

        for (const ep of season.episodes) {
          const epRes = await client.query(
            `INSERT INTO episodes (season_id, episode_number, title, overview, runtime_secs, still_url, air_date)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             ON CONFLICT (season_id, episode_number) DO UPDATE SET
               title = EXCLUDED.title, overview = EXCLUDED.overview,
               runtime_secs = EXCLUDED.runtime_secs, still_url = EXCLUDED.still_url
             RETURNING id`,
            [
              seasonId,
              ep.episodeNumber || 0,
              ep.title,
              ep.info?.plot || null,
              ep.info?.duration_secs ? parseInt(ep.info.duration_secs, 10) : null,
              ep.info?.movie_image || null,
              null
            ]
          );
          const episodeId = epRes.rows[0].id;

          await client.query(
            `INSERT INTO episode_streams
               (source_id, series_source_id, episode_id, provider_episode_id,
                provider_season, provider_episode_num, provider_title,
                container_extension, added_at, raw_meta)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
             ON CONFLICT (source_id, provider_episode_id) DO UPDATE SET
               episode_id = EXCLUDED.episode_id,
               provider_season = EXCLUDED.provider_season,
               provider_episode_num = EXCLUDED.provider_episode_num,
               provider_title = EXCLUDED.provider_title,
               container_extension = EXCLUDED.container_extension,
               raw_meta = EXCLUDED.raw_meta,
               updated_at = NOW()`,
            [
              seriesSourceRow.source_id,
              seriesSourceRow.id,
              episodeId,
              ep.providerEpisodeId,
              season.seasonNumber,
              ep.episodeNumber || 0,
              ep.title,
              ep.containerExtension,
              ep.addedAt,
              JSON.stringify(ep.raw || null)
            ]
          );
        }
      }
    } else {
      // Un-enriched path: write episode_streams without canonical FK.
      for (const season of tree.seasons) {
        for (const ep of season.episodes) {
          await client.query(
            `INSERT INTO episode_streams
               (source_id, series_source_id, episode_id, provider_episode_id,
                provider_season, provider_episode_num, provider_title,
                container_extension, added_at, raw_meta)
             VALUES ($1, $2, NULL, $3, $4, $5, $6, $7, $8, $9)
             ON CONFLICT (source_id, provider_episode_id) DO UPDATE SET
               provider_season = EXCLUDED.provider_season,
               provider_episode_num = EXCLUDED.provider_episode_num,
               provider_title = EXCLUDED.provider_title,
               container_extension = EXCLUDED.container_extension,
               raw_meta = EXCLUDED.raw_meta,
               updated_at = NOW()`,
            [
              seriesSourceRow.source_id,
              seriesSourceRow.id,
              ep.providerEpisodeId,
              season.seasonNumber,
              ep.episodeNumber || 0,
              ep.title,
              ep.containerExtension,
              ep.addedAt,
              JSON.stringify(ep.raw || null)
            ]
          );
        }
      }
    }

    await client.query(
      `UPDATE series_sources SET last_episode_fetch = NOW(), updated_at = NOW() WHERE id = $1`,
      [seriesSourceRow.id]
    );
  });
}


module.exports = router;
