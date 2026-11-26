-- My IPTV Sources map view (2026-11-25): what each account carries, for sizing
-- the map by channels, HD, 4K, movies and shows. Counted per account from its
-- own rows (a whole-table count of 6.3M channels times out), in the background
-- by services/contentStats.js, and again whenever the account's channels change.
CREATE TABLE IF NOT EXISTS source_content_stats (
    source_id     integer     PRIMARY KEY REFERENCES iptv_sources(id) ON DELETE CASCADE,
    channels      integer     NOT NULL DEFAULT 0,
    hd_channels   integer     NOT NULL DEFAULT 0,   -- HD/FHD/1080 in the name
    uhd_channels  integer     NOT NULL DEFAULT 0,   -- 4K/UHD/2160p in the name or category
    movies        integer     NOT NULL DEFAULT 0,
    series        integer     NOT NULL DEFAULT 0,
    uhd_movies    integer     NOT NULL DEFAULT 0,   -- 4K in the title or category
    uhd_series    integer     NOT NULL DEFAULT 0,
    computed_at   timestamptz NOT NULL DEFAULT now()
);
