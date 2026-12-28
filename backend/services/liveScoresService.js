/**
 * Live Scores Service
 * Fetches and updates live scores from ESPN scoreboard API
 * Runs as a background job to keep scores updated every 30 seconds
 */

const axios = require('axios');
const logger = require('../config/logger');
const postgresService = require('./postgresService');
const { SPORTS_TO_FETCH } = require('./liveEventsService');

// ESPN API configuration
const ESPN_BASE_URL = 'http://site.api.espn.com/apis/site/v2/sports';

// Source of truth lives in liveEventsService — these two used to be two
// hand-maintained copies and drifted, causing leagues like NCAA Lacrosse,
// AFL, EFL Championship, IndyCar etc. to be inserted into live_events
// (by the events service) but never have their is_live flag flipped
// (because this service didn't know about them). Reuse the same list.
const SPORTS_CONFIG = SPORTS_TO_FETCH;

// Background update interval reference
let updateInterval = null;
let isUpdating = false;

// Polling by need. ESPN blocks the whole home connection (403, for the TV
// too) when hammered, and polling all 129 leagues every 30 s was ~258
// requests a minute. Each 30 s cycle now asks only the HOT leagues: a game
// in progress, starting within 20 min, or inside its window without a final
// (so a game is seen going live, and its final score is caught). Every other
// league is still asked every 10 min, a slice of 7 per cycle in turn rather
// than one burst, which also notices a game whose stored start was wrong. A 403/429 stops the cycle and pauses all ESPN calls,
// doubling 2 min up to 30. The state lives in a temp file, so a nodemon
// restart does not set off a fresh 129-league burst.
const fs = require('fs');
const os = require('os');
const path = require('path');
const SWEEP_MS = 10 * 60 * 1000;
const CYCLE_MS = 30 * 1000;
const POLL_STATE_FILE = path.join(os.tmpdir(), 'iptvguru-espn-poll.json');
// Hot leagues are asked for the dates of their games on now: an undated
// league scoreboard can jump to the next matchday while tonight's games are
// still being played, and their finals never arrive (Liga MX stayed
// "Halftime, live" for an hour that way). One date per request: ESPN returns
// no events at all for a range (dates=A-B). Tournaments (golf, tennis,
// racing) keep the undated feed, which is the current event.
const UNDATED_SPORTS = new Set(['golf', 'tennis', 'racing']);

function readPollState() {
  try { return JSON.parse(fs.readFileSync(POLL_STATE_FILE, 'utf8')); } catch { return { sweepIndex: 0, blockedUntil: 0, blockMs: 0 }; }
}
function writePollState(state) {
  try { fs.writeFileSync(POLL_STATE_FILE, JSON.stringify(state)); } catch (e) { logger.debug(`[Scores] poll state not saved: ${e.message}`); }
}

/** League name (SPORTS_TO_FETCH .name) -> ESPN dates (US Eastern, YYYYMMDD) of its games on now, or about to be. */
async function hotLeagueDates() {
  const { rows } = await postgresService.query(`
    SELECT league_name, array_agg(DISTINCT to_char(event_start AT TIME ZONE 'America/New_York', 'YYYYMMDD')) AS dates
    FROM live_events
    WHERE event_id LIKE 'espn\\_%'
      AND event_start <= NOW() + INTERVAL '20 minutes'
      AND (is_live = TRUE OR event_end >= NOW() - INTERVAL '30 minutes')
      AND COALESCE(status_type, '') !~ 'FINAL|FULL_TIME|PLAY_COMPLETE|POSTPONED|CANCEL'
    GROUP BY league_name
  `);
  return new Map(rows.map((r) => [r.league_name, r.dates]));
}

/**
 * Parse ESPN status to user-friendly format
 * @param {object} status - ESPN status object
 * @param {object} competition - ESPN competition object
 * @returns {object} Parsed status info
 */
function parseGameStatus(status, competition) {
  const statusType = status?.type?.name || 'STATUS_SCHEDULED';
  const statusState = status?.type?.state || 'pre';
  const statusDescription = status?.type?.description || 'Scheduled';
  const clock = status?.displayClock || '';
  const period = status?.period || 0;

  let gameStatus = statusDescription;
  let gameClock = '';
  let isLive = false;

  // Determine if game is live based on state
  if (statusState === 'in') {
    isLive = true;

    // Build game clock based on sport type
    if (clock && period) {
      // Format varies by sport
      gameClock = `${clock} - P${period}`;
    } else if (clock) {
      gameClock = clock;
    } else if (period) {
      gameClock = `Period ${period}`;
    }
  } else if (statusState === 'post') {
    gameStatus = 'Final';
    isLive = false;
  } else if (statusState === 'pre') {
    gameStatus = 'Scheduled';
    isLive = false;
  }

  return {
    statusType,
    gameStatus,
    gameClock,
    isLive
  };
}

/**
 * Fetch scores from ESPN for a specific sport/league
 * @param {string} sport - Sport type
 * @param {string} league - League code
 * @returns {Promise<Array>} Array of score updates
 */
async function fetchScoresFromESPN(sport, league, date = null) {
  try {
    // Match liveEventsService — boxing/wrestling have no league segment.
    const base = league
      ? `${ESPN_BASE_URL}/${sport}/${league}/scoreboard`
      : `${ESPN_BASE_URL}/${sport}/scoreboard`;
    const url = date && !UNDATED_SPORTS.has(sport) ? `${base}?limit=300&dates=${date}` : base;

    const response = await axios.get(url, { timeout: 8000 });

    if (!response.data || !response.data.events) {
      return [];
    }

    const scoreUpdates = [];

    for (const event of response.data.events) {
      // Tennis: the event is a whole tournament, its matches nested in groupings.
      // It is live while a match is on, not for the whole week of its dates.
      if (!event.competitions && Array.isArray(event.groupings)) {
        const matches = event.groupings.flatMap((g) => g.competitions || []);
        const on = matches.filter((c) => c.status?.type?.state === 'in').length;
        const over = matches.length > 0 && matches.every((c) => c.status?.type?.state === 'post');
        scoreUpdates.push({
          eventId: `espn_${event.id}`,
          homeScore: null,
          awayScore: null,
          gameStatus: on ? 'In Progress' : over ? 'Final' : 'Between matches',
          gameClock: on ? `${on} match${on === 1 ? '' : 'es'} on` : '',
          statusType: on ? 'STATUS_IN_PROGRESS' : over ? 'STATUS_FINAL' : 'STATUS_SCHEDULED',
          isLive: on > 0
        });
        continue;
      }
      const competition = event.competitions?.[0];
      if (!competition) continue;

      const competitors = competition.competitors || [];
      const homeTeam = competitors.find(c => c.homeAway === 'home');
      const awayTeam = competitors.find(c => c.homeAway === 'away');

      const homeScore = homeTeam?.score ? parseInt(homeTeam.score, 10) : null;
      const awayScore = awayTeam?.score ? parseInt(awayTeam.score, 10) : null;

      const statusInfo = parseGameStatus(competition.status, competition);

      scoreUpdates.push({
        eventId: `espn_${event.id}`,
        homeScore,
        awayScore,
        gameStatus: statusInfo.gameStatus,
        gameClock: statusInfo.gameClock,
        statusType: statusInfo.statusType,
        isLive: statusInfo.isLive
      });
    }

    return scoreUpdates;
  } catch (error) {
    // Blocked: the caller stops asking anything.
    if (error.response?.status === 403 || error.response?.status === 429) return null;
    // Only log errors for non-404s (some leagues may not have active games)
    if (error.response?.status !== 404) {
      logger.debug(`Error fetching scores for ${sport}/${league}:`, error.message);
    }
    return [];
  }
}

/**
 * Update scores in database for all sports
 * @returns {Promise<object>} Update statistics
 */
async function updateAllScores() {
  // Prevent concurrent updates
  if (isUpdating) {
    logger.debug('Score update already in progress, skipping...');
    return { skipped: true };
  }

  isUpdating = true;
  const startTime = Date.now();

  try {
    // Hot leagues plus the next slice of the rest; nothing while blocked.
    const allUpdates = [];
    const state = readPollState();
    const now = Date.now();
    let toAsk = [];
    const sliceSize = Math.ceil(SPORTS_CONFIG.length / (SWEEP_MS / CYCLE_MS));
    const sliceStart = (state.sweepIndex || 0) % SPORTS_CONFIG.length;
    if (now < state.blockedUntil) {
      logger.debug(`[Scores] ESPN blocked us; asking nothing for ${Math.round((state.blockedUntil - now) / 1000)}s more`);
    } else {
      // Hot: one request per date of its live games. Slice: the undated feed,
      // which is how upcoming games and wrong start times are noticed.
      const hot = await hotLeagueDates();
      const slice = new Set(SPORTS_CONFIG.slice(sliceStart, sliceStart + sliceSize));
      for (const s of SPORTS_CONFIG) {
        const dates = hot.get(s.name);
        if (dates && !UNDATED_SPORTS.has(s.sport)) for (const date of dates) toAsk.push({ ...s, date });
        if (slice.has(s) && !(dates && UNDATED_SPORTS.has(s.sport))) toAsk.push(s);
        else if (dates && UNDATED_SPORTS.has(s.sport)) toAsk.push(s);
      }
    }
    let asked = 0;
    let blocked = false;
    const batchSize = 5;
    for (let i = 0; i < toAsk.length && !blocked; i += batchSize) {
      const batch = toAsk.slice(i, i + batchSize);
      const results = await Promise.all(
        batch.map(({ sport, league, date }) => fetchScoresFromESPN(sport, league, date))
      );
      asked += batch.length;
      for (const scoreUpdates of results) {
        if (scoreUpdates === null) blocked = true;
        else allUpdates.push(...scoreUpdates);
      }
    }
    if (blocked) {
      const blockMs = Math.min(Math.max((state.blockMs || 0) * 2, 2 * 60 * 1000), 30 * 60 * 1000);
      writePollState({ ...state, blockedUntil: Date.now() + blockMs, blockMs });
      logger.warn(`[Scores] ESPN returned 403/429 after ${asked} leagues; pausing all ESPN calls for ${blockMs / 60000} min`);
    } else if (toAsk.length > 0) {
      writePollState({ sweepIndex: (sliceStart + sliceSize) % SPORTS_CONFIG.length, blockedUntil: 0, blockMs: 0 });
    }

    // Single batched UPDATE instead of one query per event. Previously
    // 436 events × ~50ms per round-trip = 22-32s, which overlapped the
    // 30s polling interval and starved every other DB consumer (search,
    // ticker, etc.). With unnest() arrays this collapses to one query
    // that runs in well under a second.
    let totalUpdated = 0;
    let liveGames = 0;
    if (allUpdates.length > 0) {
      const eventIds   = allUpdates.map((u) => u.eventId);
      const homeScores = allUpdates.map((u) => u.homeScore);
      const awayScores = allUpdates.map((u) => u.awayScore);
      const statuses   = allUpdates.map((u) => u.gameStatus);
      const clocks     = allUpdates.map((u) => u.gameClock);
      const stypes     = allUpdates.map((u) => u.statusType);
      const isLives    = allUpdates.map((u) => Boolean(u.isLive));

      // Only rows whose score, clock or status changed are written (every
      // matched row was rewritten each 30 s: 19M updates on ~1k rows by
      // 2026-11-26), so scores_updated_at now means "last changed". The live
      // count still covers every matched event, changed or not.
      const result = await postgresService.query(`
        WITH data AS (
          SELECT * FROM unnest(
            $1::text[], $2::int[], $3::int[], $4::text[],
            $5::text[], $6::text[], $7::boolean[]
          ) AS u(event_id, home_score, away_score, game_status, game_clock, status_type, is_live)
        ), upd AS (
        UPDATE live_events AS le
        SET
          home_score        = data.home_score,
          away_score        = data.away_score,
          game_status       = data.game_status,
          game_clock        = data.game_clock,
          status_type       = data.status_type,
          is_live           = data.is_live,
          scores_updated_at = CURRENT_TIMESTAMP
        FROM data
        WHERE le.event_id = data.event_id
          AND (le.home_score, le.away_score, le.game_status, le.game_clock, le.status_type, le.is_live)
              IS DISTINCT FROM
              (data.home_score, data.away_score, data.game_status, data.game_clock, data.status_type, data.is_live)
        RETURNING 1
        )
        SELECT (SELECT count(*) FROM upd)::int AS changed,
               count(DISTINCT data.event_id) FILTER (WHERE data.is_live)::int AS live
          FROM data JOIN live_events le ON le.event_id = data.event_id
      `, [eventIds, homeScores, awayScores, statuses, clocks, stypes, isLives]);

      totalUpdated = result.rows[0]?.changed || 0;
      liveGames = result.rows[0]?.live || 0;
    }

    // ── Time-window is_live reconciliation ──────────────────────────
    // The ESPN scoreboard poll above only flips is_live for events
    // whose event_id matches an ESPN scoreboard entry. Events sourced
    // from MLB Stats, TheSportsDB, the NHL API, etc. (event_id like
    // 'mlbstats_…', 'tsdb_…') never match an 'espn_…' id, so their
    // is_live flag stayed false forever — a real in-progress game
    // showed as "Scheduled" and the slate's LIVE count read 0 even
    // mid-game (observed: "Los Angeles Angels at Detroit Tigers",
    // source mlbstats, in its window but never live).
    //
    // Fix: for every event the ESPN poll did NOT authoritatively touch
    // this cycle, derive is_live from the wall clock — true when NOW()
    // is inside [event_start, event_end] and the status isn't terminal.
    // ESPN-matched events are excluded so we never override ESPN's
    // authority (e.g. extra innings running past the nominal end time,
    // or a final that ended early). Bounded to a ±1 day window so the
    // UPDATE only scans events that could plausibly be live now.
    const matchedIds = (allUpdates || []).map((u) => u.eventId);
    let windowLive = 0;
    try {
      // Computed for every event in the window, written only where it differs.
      const reconResult = await postgresService.query(`
        WITH calc AS (
        SELECT le.event_id, (
              -- A tennis tournament is live only while ESPN shows a match on
              -- (set above); its dates span a week of mostly no play.
              le.sport_type <> 'Tennis'
              AND NOW() >= le.event_start
              AND NOW() <= le.event_end
              AND COALESCE(le.status_type, '') NOT IN
                  ('STATUS_FINAL','STATUS_FULL_TIME','STATUS_PLAY_COMPLETE','STATUS_POSTPONED','STATUS_CANCELED','STATUS_SUSPENDED')
              AND COALESCE(le.game_status, '') NOT IN
                  ('Final','Full Time','Postponed','Canceled','Cancelled','Suspended','Completed')
              -- Don't window-mark a row live if a canonical sibling
              -- (the same game ingested from another source, e.g. an
              -- ESPN row next to a stale MLB-Stats row) already knows
              -- the game is over. Without this, a game ESPN has moved
              -- to FINAL still shows "live" via its sibling whose
              -- status was never updated past "Scheduled".
              AND NOT EXISTS (
                SELECT 1 FROM live_events sib
                WHERE le.canonical_id IS NOT NULL
                  AND sib.canonical_id = le.canonical_id
                  AND sib.event_id <> le.event_id
                  AND (
                    COALESCE(sib.status_type, '') IN
                      ('STATUS_FINAL','STATUS_FULL_TIME','STATUS_PLAY_COMPLETE','STATUS_POSTPONED','STATUS_CANCELED','STATUS_SUSPENDED')
                    OR COALESCE(sib.game_status, '') IN
                      ('Final','Full Time','Postponed','Canceled','Cancelled','Suspended','Completed')
                  )
              )
            ) AS live
          FROM live_events le
        WHERE le.event_start <= NOW() + INTERVAL '1 day'
          AND le.event_end   >= NOW() - INTERVAL '1 day'
          AND NOT (le.event_id = ANY($1::text[]))
        ), upd AS (
          UPDATE live_events t SET is_live = calc.live
            FROM calc
           WHERE t.event_id = calc.event_id AND t.is_live IS DISTINCT FROM calc.live
          RETURNING 1
        )
        SELECT count(*) FILTER (WHERE live)::int AS live FROM calc
      `, [matchedIds]);
      windowLive = reconResult.rows[0]?.live || 0;
      liveGames += windowLive;
    } catch (reconErr) {
      // Reconciliation is best-effort; a failure here must not abort
      // the score cycle. Log and continue with the ESPN-only counts.
      logger.warn(`[Scores] window is_live reconciliation failed: ${reconErr.message}`);
    }

    const duration = Date.now() - startTime;
    logger.info(`Scores updated: ${totalUpdated} events, ${liveGames} live games (${windowLive} via time-window); asked ESPN ${asked} time(s) (${duration}ms)`);

    return {
      success: true,
      totalUpdated,
      liveGames,
      duration
    };
  } catch (error) {
    logger.error('Error updating scores:', error);
    return {
      success: false,
      error: error.message
    };
  } finally {
    isUpdating = false;
  }
}

/**
 * Get all live games with scores
 * @returns {Promise<Array>} Array of live games with scores
 */
async function getLiveScores() {
  try {
    // Strict: only games actually in-play right now. is_live=TRUE is
    // the source of truth — the score updater flips it based on
    // ESPN's state field. Anti-stale guard: event_end >= NOW − 30 min
    // so a forgotten is_live=TRUE from a game that ended hours ago
    // can't linger. STATUS_FINAL gate trims the half-hour stale
    // window for events ESPN has already moved to FINAL.
    //
    // Why not the wider "advertised-window OR is_live" predicate the
    // top-bar route used to use? Because that pulled multi-day
    // tournaments (PGA, LPGA, WTA, F1 weekends) into the ticker even
    // between rounds — Round 2 finishes Friday night, Round 3 starts
    // Saturday morning, but the 4-day window has the tournament
    // showing as "live" the whole time. Top-bar predicate was
    // tightened in the same change to match this strict version.
    // Dedup by canonical_id: the same game often exists as both an
    // ESPN row (real scores + status) and an MLB-Stats/TheSportsDB row
    // (no scores, stale status). Both can carry is_live=TRUE, which
    // showed the game twice in the ticker — once with a score and once
    // with "- - -". DISTINCT ON keeps the single best row per canonical
    // game: real (non-Scheduled) status first, then most scores
    // present, then freshest update. Rows with NULL canonical_id fall
    // back to event_id so they're never merged.
    const result = await postgresService.query(`
      SELECT
        event_id, event_name, sport_type, league_name,
        home_team, away_team, home_score, away_score,
        game_status, game_clock, is_live, event_start, scores_updated_at
      FROM (
        SELECT DISTINCT ON (COALESCE(canonical_id, event_id))
          event_id, event_name, sport_type, league_name,
          home_team, away_team, home_score, away_score,
          game_status, game_clock, is_live, event_start,
          scores_updated_at, status_type
        FROM live_events
        WHERE is_live = TRUE
          AND event_end >= NOW() - INTERVAL '30 minutes'
          AND (status_type IS NULL OR status_type NOT LIKE '%FINAL%')
        ORDER BY
          COALESCE(canonical_id, event_id),
          (game_status IS NOT NULL AND game_status NOT IN ('Scheduled', '')) DESC,
          (home_score IS NOT NULL OR away_score IS NOT NULL) DESC,
          scores_updated_at DESC NULLS LAST
      ) deduped
      ORDER BY sport_type, league_name, event_start
    `);

    return result.rows || [];
  } catch (error) {
    logger.error('Error fetching live scores:', error);
    return [];
  }
}

/**
 * Get scores for a specific event
 * @param {string} eventId - Event ID
 * @returns {Promise<object|null>} Score data or null
 */
async function getScoreByEventId(eventId) {
  try {
    const result = await postgresService.query(`
      SELECT
        event_id,
        event_name,
        sport_type,
        league_name,
        home_team,
        away_team,
        home_score,
        away_score,
        game_status,
        game_clock,
        status_type,
        is_live,
        event_start,
        event_end,
        scores_updated_at
      FROM live_events
      WHERE event_id = $1
    `, [eventId]);

    return result.rows[0] || null;
  } catch (error) {
    logger.error(`Error fetching score for ${eventId}:`, error);
    return null;
  }
}

/**
 * Get all events with their current scores (live and recent)
 * @returns {Promise<Array>} Array of events with scores
 */
async function getAllScores() {
  try {
    const result = await postgresService.query(`
      SELECT
        event_id,
        event_name,
        sport_type,
        league_name,
        home_team,
        away_team,
        home_score,
        away_score,
        game_status,
        game_clock,
        status_type,
        is_live,
        event_start,
        event_end,
        scores_updated_at
      FROM live_events
      WHERE event_start >= NOW() - INTERVAL '12 hours'
        AND event_start <= NOW() + INTERVAL '24 hours'
      ORDER BY
        is_live DESC,
        event_start ASC
    `);

    return result.rows || [];
  } catch (error) {
    logger.error('Error fetching all scores:', error);
    return [];
  }
}

/**
 * Start the background score update job
 * @param {number} intervalMs - Update interval in milliseconds (default 30000 = 30s)
 */
function startBackgroundUpdates(intervalMs = 30000) {
  if (updateInterval) {
    logger.warn('Background score updates already running');
    return;
  }

  logger.info(`Starting background score updates (every ${intervalMs / 1000}s)`);

  // Run immediately on start
  updateAllScores();
  cleanupStaleLiveFlags();

  // Then run on interval
  updateInterval = setInterval(() => {
    updateAllScores();
    cleanupStaleLiveFlags();
  }, intervalMs);
}

/**
 * Clean up rows where `is_live = TRUE` but the game actually ended
 * a while ago. ESPN can drop a game off its scoreboard (once final)
 * before our poller runs against it, which leaves the `is_live` flag
 * stuck on for hours or days. Without this sweep, the ticker and
 * summary queries would still surface finished games. Runs on the
 * same interval as the score updater.
 */
async function cleanupStaleLiveFlags() {
  try {
    const { rowCount } = await postgresService.query(`
      UPDATE live_events
         SET is_live = FALSE,
             updated_at = CURRENT_TIMESTAMP
       WHERE is_live = TRUE
         AND event_end < NOW() - INTERVAL '30 minutes'
    `);
    if (rowCount > 0) {
      logger.info(`[LiveScores] Cleaned ${rowCount} stale is_live flags (event_end >30min ago)`);
    }
  } catch (err) {
    logger.warn(`[LiveScores] Stale-flag cleanup failed: ${err.message}`);
  }
}

/**
 * Stop the background score update job
 */
function stopBackgroundUpdates() {
  if (updateInterval) {
    clearInterval(updateInterval);
    updateInterval = null;
    logger.info('Background score updates stopped');
  }
}

/**
 * Check if background updates are running
 * @returns {boolean}
 */
function isBackgroundUpdatesRunning() {
  return updateInterval !== null;
}

module.exports = {
  updateAllScores,
  getLiveScores,
  getScoreByEventId,
  getAllScores,
  startBackgroundUpdates,
  stopBackgroundUpdates,
  isBackgroundUpdatesRunning
};
