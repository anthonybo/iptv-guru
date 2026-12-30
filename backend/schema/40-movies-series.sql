-- Movies and series.

CREATE TABLE public.episode_streams (
    id bigint NOT NULL,
    source_id integer NOT NULL,
    series_source_id bigint NOT NULL,
    episode_id bigint,
    provider_episode_id text NOT NULL,
    provider_season integer NOT NULL,
    provider_episode_num integer NOT NULL,
    provider_title text,
    container_extension text,
    stream_url text,
    added_at timestamp with time zone,
    raw_meta jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE SEQUENCE public.episode_streams_id_seq START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
ALTER SEQUENCE public.episode_streams_id_seq OWNED BY public.episode_streams.id;
ALTER TABLE ONLY public.episode_streams ALTER COLUMN id SET DEFAULT nextval('public.episode_streams_id_seq'::regclass);
ALTER TABLE ONLY public.episode_streams ADD CONSTRAINT episode_streams_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.episode_streams ADD CONSTRAINT episode_streams_source_id_provider_episode_id_key UNIQUE (source_id, provider_episode_id);
CREATE INDEX idx_episode_streams_episode_id ON public.episode_streams USING btree (episode_id) WHERE (episode_id IS NOT NULL);
CREATE INDEX idx_episode_streams_series_source ON public.episode_streams USING btree (series_source_id, provider_season, provider_episode_num);

CREATE TABLE public.episodes (
    id bigint NOT NULL,
    season_id bigint NOT NULL,
    episode_number integer NOT NULL,
    title text,
    overview text,
    runtime_secs integer,
    still_url text,
    air_date date,
    rating_tmdb numeric(3,1),
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE SEQUENCE public.episodes_id_seq START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
ALTER SEQUENCE public.episodes_id_seq OWNED BY public.episodes.id;
ALTER TABLE ONLY public.episodes ALTER COLUMN id SET DEFAULT nextval('public.episodes_id_seq'::regclass);
ALTER TABLE ONLY public.episodes ADD CONSTRAINT episodes_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.episodes ADD CONSTRAINT episodes_season_id_episode_number_key UNIQUE (season_id, episode_number);
CREATE INDEX idx_episodes_season_id ON public.episodes USING btree (season_id, episode_number);

CREATE TABLE public.movie_streams (
    id bigint NOT NULL,
    source_id integer NOT NULL,
    movie_id bigint,
    provider_stream_id text NOT NULL,
    provider_name text NOT NULL,
    provider_category_id text,
    container_extension text,
    stream_url text,
    added_at timestamp with time zone,
    rating numeric(3,1),
    raw_meta jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    poster_fallback text GENERATED ALWAYS AS (COALESCE(NULLIF((raw_meta ->> 'stream_icon'::text), ''::text), NULLIF((raw_meta ->> 'screenshot_uri'::text), ''::text), NULLIF((raw_meta ->> 'cover_big'::text), ''::text), NULLIF((raw_meta ->> 'cover'::text), ''::text), NULLIF((raw_meta ->> 'pic'::text), ''::text), NULLIF((raw_meta ->> 'movie_image'::text), ''::text))) STORED,
    rating_fallback numeric(3,1) GENERATED ALWAYS AS (
CASE
    WHEN ((raw_meta ->> 'rating_imdb'::text) ~ '^[0-9]+(\.[0-9]+)?$'::text) THEN ((raw_meta ->> 'rating_imdb'::text))::numeric
    WHEN ((raw_meta ->> 'rating_kinopoisk'::text) ~ '^[0-9]+(\.[0-9]+)?$'::text) THEN ((raw_meta ->> 'rating_kinopoisk'::text))::numeric
    ELSE NULL::numeric
END) STORED,
    enrich_failed_at timestamp with time zone
);

CREATE SEQUENCE public.movie_streams_id_seq START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
ALTER SEQUENCE public.movie_streams_id_seq OWNED BY public.movie_streams.id;
ALTER TABLE ONLY public.movie_streams ALTER COLUMN id SET DEFAULT nextval('public.movie_streams_id_seq'::regclass);
ALTER TABLE ONLY public.movie_streams ADD CONSTRAINT movie_streams_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.movie_streams ADD CONSTRAINT movie_streams_source_id_provider_stream_id_key UNIQUE (source_id, provider_stream_id);
CREATE INDEX idx_movie_streams_added_at ON public.movie_streams USING btree (added_at DESC NULLS LAST);
CREATE INDEX idx_movie_streams_added_id ON public.movie_streams USING btree (added_at DESC NULLS LAST, id DESC);
CREATE INDEX idx_movie_streams_movie_id ON public.movie_streams USING btree (movie_id) WHERE (movie_id IS NOT NULL);
CREATE INDEX idx_movie_streams_name_key ON public.movie_streams USING btree (md5(lower(TRIM(BOTH FROM provider_name)))) WHERE (movie_id IS NULL);
CREATE INDEX idx_movie_streams_provider_name_norm ON public.movie_streams USING btree (lower(regexp_replace(provider_name, '[^a-zA-Z0-9]+'::text, ''::text, 'g'::text)) text_pattern_ops) WHERE (movie_id IS NULL);
CREATE INDEX idx_movie_streams_provider_name_trgm ON public.movie_streams USING gin (provider_name public.gin_trgm_ops);
CREATE INDEX idx_movie_streams_source_added ON public.movie_streams USING btree (source_id, added_at DESC NULLS LAST, id DESC);
CREATE INDEX idx_movie_streams_source_category ON public.movie_streams USING btree (source_id, provider_category_id);
CREATE INDEX idx_movie_streams_source_id ON public.movie_streams USING btree (source_id);
CREATE INDEX idx_movie_streams_source_movieid ON public.movie_streams USING btree (source_id, movie_id) WHERE (movie_id IS NOT NULL);
CREATE INDEX idx_movie_streams_to_enrich ON public.movie_streams USING btree (id DESC) WHERE ((movie_id IS NULL) AND (enrich_failed_at IS NULL));
CREATE INDEX idx_movie_streams_unenriched ON public.movie_streams USING btree (source_id) WHERE (movie_id IS NULL);
CREATE INDEX idx_movie_streams_unenriched_updated ON public.movie_streams USING btree (updated_at DESC NULLS LAST) WHERE (movie_id IS NULL);
CREATE STATISTICS public.movie_streams_name_key_stats ON md5(lower(TRIM(BOTH FROM provider_name))) FROM public.movie_streams;

CREATE TABLE public.movies (
    id bigint NOT NULL,
    tmdb_id integer,
    imdb_id text,
    title text NOT NULL,
    year integer,
    title_norm text GENERATED ALWAYS AS (lower(regexp_replace(title, '[^a-zA-Z0-9]+'::text, ''::text, 'g'::text))) STORED,
    overview text,
    poster_url text,
    backdrop_url text,
    runtime_secs integer,
    genres text[],
    director text,
    cast_json jsonb,
    rating_tmdb numeric(3,1),
    rating_imdb numeric(3,1),
    released_on date,
    enriched_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    trailer_youtube_id text
);

CREATE SEQUENCE public.movies_id_seq START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
ALTER SEQUENCE public.movies_id_seq OWNED BY public.movies.id;
ALTER TABLE ONLY public.movies ALTER COLUMN id SET DEFAULT nextval('public.movies_id_seq'::regclass);
ALTER TABLE ONLY public.movies ADD CONSTRAINT movies_imdb_id_key UNIQUE (imdb_id);
ALTER TABLE ONLY public.movies ADD CONSTRAINT movies_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.movies ADD CONSTRAINT movies_title_norm_year_key UNIQUE (title_norm, year);
ALTER TABLE ONLY public.movies ADD CONSTRAINT movies_tmdb_id_key UNIQUE (tmdb_id);
CREATE INDEX idx_movies_enriched_at ON public.movies USING btree (enriched_at NULLS FIRST);
CREATE INDEX idx_movies_genres_gin ON public.movies USING gin (genres);
CREATE INDEX idx_movies_title_trgm ON public.movies USING gin (title public.gin_trgm_ops);

CREATE TABLE public.seasons (
    id bigint NOT NULL,
    series_id bigint NOT NULL,
    season_number integer NOT NULL,
    name text,
    overview text,
    poster_url text,
    air_date date,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE SEQUENCE public.seasons_id_seq START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
ALTER SEQUENCE public.seasons_id_seq OWNED BY public.seasons.id;
ALTER TABLE ONLY public.seasons ALTER COLUMN id SET DEFAULT nextval('public.seasons_id_seq'::regclass);
ALTER TABLE ONLY public.seasons ADD CONSTRAINT seasons_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.seasons ADD CONSTRAINT seasons_series_id_season_number_key UNIQUE (series_id, season_number);
CREATE INDEX idx_seasons_series_id ON public.seasons USING btree (series_id, season_number);

CREATE TABLE public.series (
    id bigint NOT NULL,
    tmdb_id integer,
    imdb_id text,
    title text NOT NULL,
    year integer,
    title_norm text GENERATED ALWAYS AS (lower(regexp_replace(title, '[^a-zA-Z0-9]+'::text, ''::text, 'g'::text))) STORED,
    overview text,
    poster_url text,
    backdrop_url text,
    genres text[],
    cast_json jsonb,
    rating_tmdb numeric(3,1),
    enriched_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    trailer_youtube_id text
);

CREATE SEQUENCE public.series_id_seq START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
ALTER SEQUENCE public.series_id_seq OWNED BY public.series.id;
ALTER TABLE ONLY public.series ALTER COLUMN id SET DEFAULT nextval('public.series_id_seq'::regclass);
ALTER TABLE ONLY public.series ADD CONSTRAINT series_imdb_id_key UNIQUE (imdb_id);
ALTER TABLE ONLY public.series ADD CONSTRAINT series_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.series ADD CONSTRAINT series_title_norm_year_key UNIQUE (title_norm, year);
ALTER TABLE ONLY public.series ADD CONSTRAINT series_tmdb_id_key UNIQUE (tmdb_id);
CREATE INDEX idx_series_enriched_at ON public.series USING btree (enriched_at NULLS FIRST);
CREATE INDEX idx_series_genres_gin ON public.series USING gin (genres);
CREATE INDEX idx_series_title_trgm ON public.series USING gin (title public.gin_trgm_ops);

CREATE TABLE public.series_sources (
    id bigint NOT NULL,
    source_id integer NOT NULL,
    series_id bigint,
    provider_series_id text NOT NULL,
    provider_name text NOT NULL,
    provider_category_id text,
    last_episode_fetch timestamp with time zone,
    raw_meta jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    poster_fallback text GENERATED ALWAYS AS (COALESCE(NULLIF((raw_meta ->> 'cover'::text), ''::text), NULLIF((raw_meta ->> 'cover_big'::text), ''::text), NULLIF((raw_meta ->> 'screenshot_uri'::text), ''::text), NULLIF((raw_meta ->> 'pic'::text), ''::text), NULLIF((raw_meta ->> 'stream_icon'::text), ''::text))) STORED,
    enrich_failed_at timestamp with time zone
);

CREATE SEQUENCE public.series_sources_id_seq START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
ALTER SEQUENCE public.series_sources_id_seq OWNED BY public.series_sources.id;
ALTER TABLE ONLY public.series_sources ALTER COLUMN id SET DEFAULT nextval('public.series_sources_id_seq'::regclass);
ALTER TABLE ONLY public.series_sources ADD CONSTRAINT series_sources_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.series_sources ADD CONSTRAINT series_sources_source_id_provider_series_id_key UNIQUE (source_id, provider_series_id);
CREATE INDEX idx_series_sources_name_key ON public.series_sources USING btree (md5(lower(TRIM(BOTH FROM provider_name)))) WHERE (series_id IS NULL);
CREATE INDEX idx_series_sources_provider_name_norm ON public.series_sources USING btree (lower(regexp_replace(provider_name, '[^a-zA-Z0-9]+'::text, ''::text, 'g'::text)) text_pattern_ops) WHERE (series_id IS NULL);
CREATE INDEX idx_series_sources_provider_name_trgm ON public.series_sources USING gin (provider_name public.gin_trgm_ops);
CREATE INDEX idx_series_sources_series_id ON public.series_sources USING btree (series_id) WHERE (series_id IS NOT NULL);
CREATE INDEX idx_series_sources_source_category ON public.series_sources USING btree (source_id, provider_category_id);
CREATE INDEX idx_series_sources_source_id ON public.series_sources USING btree (source_id);
CREATE INDEX idx_series_sources_source_recency ON public.series_sources USING btree (source_id, updated_at DESC NULLS LAST, id DESC);
CREATE INDEX idx_series_sources_to_enrich ON public.series_sources USING btree (id DESC) WHERE ((series_id IS NULL) AND (enrich_failed_at IS NULL));
CREATE INDEX idx_series_sources_unenriched ON public.series_sources USING btree (source_id) WHERE (series_id IS NULL);
CREATE INDEX idx_series_sources_updated_id ON public.series_sources USING btree (updated_at DESC NULLS LAST, id DESC);
CREATE STATISTICS public.series_sources_name_key_stats ON md5(lower(TRIM(BOTH FROM provider_name))) FROM public.series_sources;

CREATE TABLE public.vod_catalog_meta (
    user_id integer NOT NULL,
    kind text NOT NULL,
    refreshed_at timestamp with time zone,
    row_count integer DEFAULT 0 NOT NULL,
    status text DEFAULT 'ok'::text NOT NULL,
    genres_json jsonb,
    last_attempt_at timestamp with time zone,
    last_error text,
    last_heartbeat timestamp with time zone,
    incremental_ready boolean DEFAULT false NOT NULL,
    building_mode text,
    builder_pid integer,
    last_mode text,
    last_duration_ms integer,
    last_full_ms integer,
    last_incremental_ms integer,
    full_refreshed_at timestamp with time zone
);

ALTER TABLE ONLY public.vod_catalog_meta ADD CONSTRAINT vod_catalog_meta_pkey PRIMARY KEY (user_id, kind);

CREATE TABLE public.vod_catalog_movies (
    user_id integer NOT NULL,
    dedup_key text NOT NULL,
    movie_id bigint,
    rep_stream_id bigint NOT NULL,
    title text NOT NULL,
    year integer,
    poster_url text,
    rating numeric,
    enriched boolean DEFAULT false NOT NULL,
    genres text[] DEFAULT '{}'::text[] NOT NULL,
    source_count integer DEFAULT 1 NOT NULL,
    max_added_at timestamp with time zone,
    source_ids integer[]
);

ALTER TABLE ONLY public.vod_catalog_movies ADD CONSTRAINT vod_catalog_movies_pkey PRIMARY KEY (user_id, dedup_key);
CREATE INDEX idx_vod_catalog_movies_genres ON public.vod_catalog_movies USING gin (genres);
CREATE INDEX idx_vod_catalog_movies_popular ON public.vod_catalog_movies USING btree (user_id, source_count DESC, dedup_key DESC);
CREATE INDEX idx_vod_catalog_movies_rating ON public.vod_catalog_movies USING btree (user_id, rating DESC NULLS LAST, dedup_key DESC);
CREATE INDEX idx_vod_catalog_movies_recent ON public.vod_catalog_movies USING btree (user_id, max_added_at DESC NULLS LAST, dedup_key DESC);
CREATE INDEX idx_vod_catalog_movies_source_ids ON public.vod_catalog_movies USING gin (source_ids);
CREATE INDEX idx_vod_catalog_movies_title ON public.vod_catalog_movies USING btree (user_id, lower(title), dedup_key);
CREATE INDEX idx_vod_catalog_movies_title_trgm ON public.vod_catalog_movies USING gin (title public.gin_trgm_ops);

CREATE TABLE public.vod_catalog_series (
    user_id integer NOT NULL,
    dedup_key text NOT NULL,
    series_id bigint,
    rep_stream_id bigint NOT NULL,
    title text NOT NULL,
    year integer,
    poster_url text,
    rating numeric,
    enriched boolean DEFAULT false NOT NULL,
    genres text[] DEFAULT '{}'::text[] NOT NULL,
    source_count integer DEFAULT 1 NOT NULL,
    max_added_at timestamp with time zone,
    source_ids integer[]
);

ALTER TABLE ONLY public.vod_catalog_series ADD CONSTRAINT vod_catalog_series_pkey PRIMARY KEY (user_id, dedup_key);
CREATE INDEX idx_vod_catalog_series_genres ON public.vod_catalog_series USING gin (genres);
CREATE INDEX idx_vod_catalog_series_popular ON public.vod_catalog_series USING btree (user_id, source_count DESC, dedup_key DESC);
CREATE INDEX idx_vod_catalog_series_rating ON public.vod_catalog_series USING btree (user_id, rating DESC NULLS LAST, dedup_key DESC);
CREATE INDEX idx_vod_catalog_series_recent ON public.vod_catalog_series USING btree (user_id, max_added_at DESC NULLS LAST, dedup_key DESC);
CREATE INDEX idx_vod_catalog_series_source_ids ON public.vod_catalog_series USING gin (source_ids);
CREATE INDEX idx_vod_catalog_series_title ON public.vod_catalog_series USING btree (user_id, lower(title), dedup_key);
CREATE INDEX idx_vod_catalog_series_title_trgm ON public.vod_catalog_series USING gin (title public.gin_trgm_ops);

CREATE TABLE public.vod_categories (
    id bigint NOT NULL,
    source_id integer NOT NULL,
    kind text NOT NULL,
    provider_category_id text NOT NULL,
    name text NOT NULL,
    parent_id text,
    CONSTRAINT vod_categories_kind_check CHECK ((kind = ANY (ARRAY['movie'::text, 'series'::text])))
);

CREATE SEQUENCE public.vod_categories_id_seq START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
ALTER SEQUENCE public.vod_categories_id_seq OWNED BY public.vod_categories.id;
ALTER TABLE ONLY public.vod_categories ALTER COLUMN id SET DEFAULT nextval('public.vod_categories_id_seq'::regclass);
ALTER TABLE ONLY public.vod_categories ADD CONSTRAINT vod_categories_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.vod_categories ADD CONSTRAINT vod_categories_source_id_kind_provider_category_id_key UNIQUE (source_id, kind, provider_category_id);
CREATE INDEX idx_vod_categories_source_kind ON public.vod_categories USING btree (source_id, kind);

CREATE TABLE public.vod_home_cache (
    user_id integer NOT NULL,
    kind text NOT NULL,
    version integer NOT NULL,
    rows jsonb NOT NULL,
    built_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT vod_home_cache_kind_check CHECK ((kind = ANY (ARRAY['movie'::text, 'series'::text, 'all'::text])))
);

ALTER TABLE ONLY public.vod_home_cache ADD CONSTRAINT vod_home_cache_pkey PRIMARY KEY (user_id, kind);

CREATE TABLE public.vod_list (
    user_id integer NOT NULL,
    item_id text NOT NULL,
    kind text NOT NULL,
    added_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT vod_list_kind_check CHECK ((kind = ANY (ARRAY['movie'::text, 'series'::text])))
);

ALTER TABLE ONLY public.vod_list ADD CONSTRAINT vod_list_pkey PRIMARY KEY (user_id, item_id);

CREATE TABLE public.vod_probe_cache (
    url_hash text NOT NULL,
    container text,
    vcodec text,
    acodec text,
    width integer,
    height integer,
    duration_s numeric,
    vbitrate integer,
    abitrate integer,
    probed_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.vod_probe_cache ADD CONSTRAINT vod_probe_cache_pkey PRIMARY KEY (url_hash);

CREATE TABLE public.vod_progress (
    user_id integer NOT NULL,
    item_id text NOT NULL,
    kind text NOT NULL,
    episode_id text,
    season integer,
    episode integer,
    position_s integer NOT NULL,
    duration_s integer,
    title text,
    still_url text,
    finished boolean DEFAULT false NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT vod_progress_kind_check CHECK ((kind = ANY (ARRAY['movie'::text, 'series'::text]))),
    CONSTRAINT vod_progress_position_s_check CHECK ((position_s >= 0))
);

ALTER TABLE ONLY public.vod_progress ADD CONSTRAINT vod_progress_pkey PRIMARY KEY (user_id, item_id);
CREATE INDEX idx_vod_progress_recent ON public.vod_progress USING btree (user_id, updated_at DESC) WHERE (NOT finished);

CREATE TABLE public.vod_service_meta (
    user_id integer NOT NULL,
    kind text NOT NULL,
    computed_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.vod_service_meta ADD CONSTRAINT vod_service_meta_pkey PRIMARY KEY (user_id, kind);

CREATE TABLE public.vod_service_titles (
    user_id integer NOT NULL,
    kind text NOT NULL,
    service text NOT NULL,
    dedup_key text NOT NULL,
    added_at timestamp with time zone,
    CONSTRAINT vod_service_titles_kind_check CHECK ((kind = ANY (ARRAY['movie'::text, 'series'::text])))
);

ALTER TABLE ONLY public.vod_service_titles ADD CONSTRAINT vod_service_titles_pkey PRIMARY KEY (user_id, kind, service, dedup_key);
