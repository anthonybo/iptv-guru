-- Movies & TV home (2026-11-26): the last build of each user's rows, so the
-- page opens at once after a server restart instead of re-running ~30 row
-- queries (27 s for movies, 96 s for shows when the disk was cold). Rebuilt in
-- the background when stale (routes/vod/home.js).
CREATE TABLE IF NOT EXISTS vod_home_cache (
    user_id   integer     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind      text        NOT NULL CHECK (kind IN ('movie', 'series', 'all')),
    version   integer     NOT NULL,
    rows      jsonb       NOT NULL,
    built_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, kind)
);
