-- Movies & TV home (2026-11-25): Continue Watching, My List, and rows per
-- streaming service. Ids are the browse ids ('m:12', 'ms:34', 's:5', 'ss:6').

-- Where the user stopped in a movie or an episode. One row per title; for a
-- show, the episode last played.
CREATE TABLE IF NOT EXISTS vod_progress (
    user_id      integer     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    item_id      text        NOT NULL,             -- 'm:12' / 's:5' / 'ms:34' / 'ss:6'
    kind         text        NOT NULL CHECK (kind IN ('movie', 'series')),
    episode_id   text,                             -- the episode played, for a show
    season       integer,
    episode      integer,
    position_s   integer     NOT NULL CHECK (position_s >= 0),
    duration_s   integer,
    title        text,                             -- what to show without a join
    still_url    text,                             -- 16:9 image for the card (backdrop or episode still)
    finished     boolean     NOT NULL DEFAULT false,
    updated_at   timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, item_id)
);
CREATE INDEX IF NOT EXISTS idx_vod_progress_recent ON vod_progress (user_id, updated_at DESC) WHERE NOT finished;

CREATE TABLE IF NOT EXISTS vod_list (
    user_id   integer     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    item_id   text        NOT NULL,
    kind      text        NOT NULL CHECK (kind IN ('movie', 'series')),
    added_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, item_id)
);

-- Titles in a provider category named after a streaming service ("NETFLIX
-- MOVIES", "EN - DISNEY+"), on the user's working accounts. Rebuilt in the
-- background by services/vodServiceRows.js; the live query took 108 s.
CREATE TABLE IF NOT EXISTS vod_service_titles (
    user_id    integer     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind       text        NOT NULL CHECK (kind IN ('movie', 'series')),
    service    text        NOT NULL,
    dedup_key  text        NOT NULL,                -- vod_catalog_* key
    added_at   timestamptz,
    PRIMARY KEY (user_id, kind, service, dedup_key)
);
CREATE TABLE IF NOT EXISTS vod_service_meta (
    user_id      integer     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind         text        NOT NULL,
    computed_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, kind)
);
