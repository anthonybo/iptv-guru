-- TV guide: its sources, listings, and which channel has which.

CREATE TABLE public.epg_airing_now (
    channel_id text NOT NULL,
    source_id text,
    title text,
    start_time timestamp without time zone NOT NULL,
    stop_time timestamp without time zone NOT NULL
);

CREATE INDEX idx_epg_airing_now_channel ON public.epg_airing_now USING btree (channel_id, start_time DESC);

CREATE TABLE public.epg_airing_now_meta (
    id integer DEFAULT 1 NOT NULL,
    refreshed_at timestamp with time zone,
    row_count integer,
    duration_ms integer,
    CONSTRAINT epg_airing_now_meta_id_check CHECK ((id = 1))
);

ALTER TABLE ONLY public.epg_airing_now_meta ADD CONSTRAINT epg_airing_now_meta_pkey PRIMARY KEY (id);

CREATE TABLE public.epg_channels (
    id text NOT NULL,
    source_id character varying(255) NOT NULL,
    name text NOT NULL,
    icon text,
    language_code character varying(10),
    categories_csv text,
    last_updated timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
)
WITH (autovacuum_enabled='true');

ALTER TABLE ONLY public.epg_channels ADD CONSTRAINT epg_channels_pkey PRIMARY KEY (id, source_id);
CREATE INDEX idx_epg_channels_name ON public.epg_channels USING btree (name);
CREATE INDEX idx_epg_channels_name_lower ON public.epg_channels USING btree (lower(name));
CREATE INDEX idx_epg_channels_name_trgm ON public.epg_channels USING gin (name public.gin_trgm_ops);
CREATE INDEX idx_epg_channels_source_id ON public.epg_channels USING btree (source_id);
COMMENT ON TABLE public.epg_channels IS 'EPG channel listings (migrated from MongoDB)';
COMMENT ON COLUMN public.epg_channels.id IS 'Channel ID from EPG source (e.g., I123.456.schedulesdirect.org)';
COMMENT ON COLUMN public.epg_channels.categories_csv IS 'Comma-separated list of categories';

CREATE TABLE public.epg_guide_account_feeds (
    user_id integer NOT NULL,
    iptv_source_id integer NOT NULL,
    feeds jsonb NOT NULL
);

ALTER TABLE ONLY public.epg_guide_account_feeds ADD CONSTRAINT epg_guide_account_feeds_pkey PRIMARY KEY (user_id, iptv_source_id);

CREATE TABLE public.epg_guide_channels (
    user_id integer NOT NULL,
    epg_source_id text NOT NULL,
    epg_channel_id text NOT NULL,
    name text NOT NULL,
    category text NOT NULL,
    state text,
    logo text,
    station_id text,
    feed_count integer NOT NULL,
    feeds jsonb NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    places text
);

ALTER TABLE ONLY public.epg_guide_channels ADD CONSTRAINT epg_guide_channels_pkey PRIMARY KEY (user_id, epg_source_id, epg_channel_id);

CREATE TABLE public.epg_guide_copy_state (
    source_id text NOT NULL,
    copied_to timestamp with time zone NOT NULL,
    channels_hash text NOT NULL
);

ALTER TABLE ONLY public.epg_guide_copy_state ADD CONSTRAINT epg_guide_copy_state_pkey PRIMARY KEY (source_id);

CREATE TABLE public.epg_guide_feed_cache (
    user_id integer NOT NULL,
    iptv_source_id integer NOT NULL,
    key text NOT NULL,
    read_at timestamp with time zone NOT NULL,
    feeds bytea NOT NULL
);
ALTER TABLE ONLY public.epg_guide_feed_cache ALTER COLUMN feeds SET STORAGE EXTERNAL;

ALTER TABLE ONLY public.epg_guide_feed_cache ADD CONSTRAINT epg_guide_feed_cache_pkey PRIMARY KEY (user_id, iptv_source_id);

CREATE TABLE public.epg_guide_link_state (
    user_id integer NOT NULL,
    inputs text NOT NULL,
    built_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.epg_guide_link_state ADD CONSTRAINT epg_guide_link_state_pkey PRIMARY KEY (user_id);

CREATE TABLE public.epg_guide_links (
    user_id integer NOT NULL,
    epg_source_id text NOT NULL,
    epg_channel_id text NOT NULL,
    iptv_source_id integer NOT NULL,
    iptv_channel_id text NOT NULL,
    method text NOT NULL,
    score real DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.epg_guide_links ADD CONSTRAINT epg_guide_links_pkey PRIMARY KEY (user_id, epg_source_id, epg_channel_id, iptv_source_id, iptv_channel_id);
CREATE INDEX idx_epg_guide_links_channel ON public.epg_guide_links USING btree (epg_source_id, epg_channel_id);

CREATE TABLE public.epg_guide_programs (
    source_id text NOT NULL,
    channel_id text NOT NULL,
    start_time timestamp with time zone NOT NULL,
    stop_time timestamp with time zone NOT NULL,
    title text NOT NULL,
    sub_title text,
    episode text,
    description text,
    categories text[],
    icon text,
    is_new boolean,
    is_live boolean,
    is_premiere boolean
);

ALTER TABLE ONLY public.epg_guide_programs ADD CONSTRAINT epg_guide_programs_pkey PRIMARY KEY (source_id, channel_id, start_time);
CREATE INDEX idx_epg_guide_programs_time ON public.epg_guide_programs USING btree (start_time);

CREATE TABLE public.epg_guide_programs_meta (
    id integer DEFAULT 1 NOT NULL,
    refreshed_at timestamp with time zone,
    row_count integer,
    CONSTRAINT epg_guide_programs_meta_id_check CHECK ((id = 1))
);

ALTER TABLE ONLY public.epg_guide_programs_meta ADD CONSTRAINT epg_guide_programs_meta_pkey PRIMARY KEY (id);

CREATE TABLE public.epg_matches (
    id integer NOT NULL,
    session_id character varying(255) NOT NULL,
    user_id integer,
    iptv_channel_id character varying(255) NOT NULL,
    epg_channel_id character varying(255) NOT NULL,
    use_dummy_epg boolean DEFAULT false,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    iptv_source_id integer
);

CREATE SEQUENCE public.epg_matches_id_seq AS integer START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
ALTER SEQUENCE public.epg_matches_id_seq OWNED BY public.epg_matches.id;
ALTER TABLE ONLY public.epg_matches ALTER COLUMN id SET DEFAULT nextval('public.epg_matches_id_seq'::regclass);
ALTER TABLE ONLY public.epg_matches ADD CONSTRAINT epg_matches_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.epg_matches ADD CONSTRAINT epg_matches_session_id_iptv_channel_id_key UNIQUE (session_id, iptv_channel_id);
CREATE INDEX idx_epg_matches_epg_channel_id ON public.epg_matches USING btree (epg_channel_id);
CREATE INDEX idx_epg_matches_iptv_channel_id ON public.epg_matches USING btree (iptv_channel_id);
CREATE INDEX idx_epg_matches_session_id ON public.epg_matches USING btree (session_id);
CREATE INDEX idx_epg_matches_user_id ON public.epg_matches USING btree (user_id);
CREATE TRIGGER update_epg_matches_updated_at BEFORE UPDATE ON public.epg_matches FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
COMMENT ON TABLE public.epg_matches IS 'Matches between IPTV channels and EPG channels';

CREATE TABLE public.epg_programs (
    id text NOT NULL,
    channel_id character varying(255) NOT NULL,
    source_id character varying(255) NOT NULL,
    title text NOT NULL,
    description text,
    categories text[],
    last_updated timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    start_time timestamp without time zone,
    stop_time timestamp without time zone,
    sub_title text,
    episode text,
    icon text,
    is_new boolean,
    is_live boolean,
    is_premiere boolean
)
PARTITION BY LIST (source_id);

ALTER TABLE ONLY public.epg_programs ADD CONSTRAINT epg_programs_pkey PRIMARY KEY (id, source_id);
CREATE INDEX idx_epg_programs_channel_id ON ONLY public.epg_programs USING btree (channel_id);
CREATE INDEX idx_epg_programs_time_range ON ONLY public.epg_programs USING btree (channel_id, start_time, stop_time);
CREATE INDEX idx_epg_programs_channel_time ON ONLY public.epg_programs USING btree (channel_id, start_time DESC, stop_time DESC);
CREATE INDEX idx_epg_programs_source_id ON ONLY public.epg_programs USING btree (source_id);
CREATE INDEX idx_epg_programs_start_time ON ONLY public.epg_programs USING btree (start_time);
CREATE INDEX idx_epg_programs_stop_time ON ONLY public.epg_programs USING btree (stop_time);

CREATE TABLE public.epg_programs_default (
    id text NOT NULL,
    channel_id character varying(255) NOT NULL,
    source_id character varying(255) NOT NULL,
    title text NOT NULL,
    description text,
    categories text[],
    last_updated timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    start_time timestamp without time zone,
    stop_time timestamp without time zone,
    sub_title text,
    episode text,
    icon text,
    is_new boolean,
    is_live boolean,
    is_premiere boolean
);

ALTER TABLE ONLY public.epg_programs_default ADD CONSTRAINT epg_programs_default_pkey PRIMARY KEY (id, source_id);
CREATE INDEX epg_programs_default_channel_id_idx ON public.epg_programs_default USING btree (channel_id);
CREATE INDEX epg_programs_default_channel_id_start_time_stop_time_idx ON public.epg_programs_default USING btree (channel_id, start_time, stop_time);
CREATE INDEX epg_programs_default_channel_id_start_time_stop_time_idx1 ON public.epg_programs_default USING btree (channel_id, start_time DESC, stop_time DESC);
CREATE INDEX epg_programs_default_source_id_idx ON public.epg_programs_default USING btree (source_id);
CREATE INDEX epg_programs_default_start_time_idx ON public.epg_programs_default USING btree (start_time);
CREATE INDEX epg_programs_default_stop_time_idx ON public.epg_programs_default USING btree (stop_time);

CREATE TABLE public.epg_source_choices (
    url text NOT NULL,
    enabled boolean,
    removed boolean DEFAULT false NOT NULL,
    changed_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.epg_source_choices ADD CONSTRAINT epg_source_choices_pkey PRIMARY KEY (url);

CREATE TABLE public.epg_source_state (
    url text NOT NULL,
    source_id text,
    etag text,
    last_modified text,
    file_path text,
    bytes bigint,
    checked_at timestamp with time zone,
    changed_at timestamp with time zone,
    loaded_at timestamp with time zone,
    wanted_hash text,
    channels integer,
    programs integer,
    last_error text,
    error_at timestamp with time zone,
    used integer,
    listings_until timestamp with time zone,
    load_seconds integer,
    logos jsonb,
    content_hash text
);

ALTER TABLE ONLY public.epg_source_state ADD CONSTRAINT epg_source_state_pkey PRIMARY KEY (url);

CREATE TABLE public.epg_sources (
    id character varying(255) NOT NULL,
    name character varying(255) NOT NULL,
    url text,
    file_path text,
    channel_count integer DEFAULT 0,
    program_count integer DEFAULT 0,
    last_updated timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    owner_iptv_source_id integer
);

ALTER TABLE ONLY public.epg_sources ADD CONSTRAINT epg_sources_pkey PRIMARY KEY (id);
CREATE INDEX idx_epg_sources_owner_iptv_source_id ON public.epg_sources USING btree (owner_iptv_source_id) WHERE (owner_iptv_source_id IS NOT NULL);
COMMENT ON TABLE public.epg_sources IS 'EPG source metadata (migrated from MongoDB)';
COMMENT ON COLUMN public.epg_sources.id IS 'Unique identifier for EPG source';
COMMENT ON COLUMN public.epg_sources.url IS 'URL to fetch EPG data from';
COMMENT ON COLUMN public.epg_sources.file_path IS 'Local file path if EPG is from file';

CREATE TABLE public.epg_sync_runs (
    id integer NOT NULL,
    trigger text NOT NULL,
    host text,
    pid integer,
    status text DEFAULT 'running'::text NOT NULL,
    step text,
    progress real,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    heartbeat_at timestamp with time zone DEFAULT now() NOT NULL,
    finished_at timestamp with time zone,
    summary text,
    sources jsonb
);

CREATE SEQUENCE public.epg_sync_runs_id_seq AS integer START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
ALTER SEQUENCE public.epg_sync_runs_id_seq OWNED BY public.epg_sync_runs.id;
ALTER TABLE ONLY public.epg_sync_runs ALTER COLUMN id SET DEFAULT nextval('public.epg_sync_runs_id_seq'::regclass);
ALTER TABLE ONLY public.epg_sync_runs ADD CONSTRAINT epg_sync_runs_pkey PRIMARY KEY (id);
CREATE INDEX idx_epg_sync_runs_started ON public.epg_sync_runs USING btree (started_at DESC);

CREATE TABLE public.guide_catalog_state (
    url text NOT NULL,
    channels integer,
    adds integer,
    bytes bigint,
    error text,
    checked_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.guide_catalog_state ADD CONSTRAINT guide_catalog_state_pkey PRIMARY KEY (url);

CREATE TABLE public.published_epg (
    id integer NOT NULL,
    credential_id integer NOT NULL,
    user_id integer NOT NULL,
    iptv_channel_id character varying(255) NOT NULL,
    epg_channel_id character varying(255),
    channel_name character varying(255),
    logo_url text,
    title text,
    description text,
    start_time timestamp without time zone NOT NULL,
    stop_time timestamp without time zone NOT NULL,
    categories text,
    published_at timestamp without time zone DEFAULT now(),
    created_at timestamp without time zone DEFAULT now()
);

CREATE SEQUENCE public.published_epg_id_seq AS integer START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
ALTER SEQUENCE public.published_epg_id_seq OWNED BY public.published_epg.id;
ALTER TABLE ONLY public.published_epg ALTER COLUMN id SET DEFAULT nextval('public.published_epg_id_seq'::regclass);
ALTER TABLE ONLY public.published_epg ADD CONSTRAINT published_epg_pkey PRIMARY KEY (id);
CREATE INDEX idx_published_epg_channel ON public.published_epg USING btree (credential_id, iptv_channel_id, start_time);
CREATE INDEX idx_published_epg_credential ON public.published_epg USING btree (credential_id, start_time);
CREATE INDEX idx_published_epg_time_range ON public.published_epg USING btree (start_time, stop_time);
CREATE INDEX idx_published_epg_user ON public.published_epg USING btree (user_id);
COMMENT ON TABLE public.published_epg IS 'Stores published EPG data for each user credential. Replaces static XMLTV files with database-backed storage for better performance and maintainability.';

CREATE TABLE public.user_epg_sources (
    id integer NOT NULL,
    user_id integer,
    session_id character varying(255),
    name character varying(255) NOT NULL,
    url text NOT NULL,
    enabled boolean DEFAULT true,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    last_refreshed timestamp without time zone
);

CREATE SEQUENCE public.user_epg_sources_id_seq AS integer START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
ALTER SEQUENCE public.user_epg_sources_id_seq OWNED BY public.user_epg_sources.id;
ALTER TABLE ONLY public.user_epg_sources ALTER COLUMN id SET DEFAULT nextval('public.user_epg_sources_id_seq'::regclass);
ALTER TABLE ONLY public.user_epg_sources ADD CONSTRAINT user_epg_sources_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.user_epg_sources ADD CONSTRAINT user_epg_sources_user_url_unique UNIQUE (user_id, url);
CREATE INDEX idx_user_epg_sources_enabled ON public.user_epg_sources USING btree (enabled);
CREATE INDEX idx_user_epg_sources_session_id ON public.user_epg_sources USING btree (session_id);
CREATE INDEX idx_user_epg_sources_user_id ON public.user_epg_sources USING btree (user_id);
CREATE TRIGGER update_user_epg_sources_updated_at BEFORE UPDATE ON public.user_epg_sources FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
COMMENT ON TABLE public.user_epg_sources IS 'User-added EPG sources';

ALTER TABLE ONLY public.epg_programs ATTACH PARTITION public.epg_programs_default DEFAULT;
ALTER INDEX public.idx_epg_programs_channel_id ATTACH PARTITION public.epg_programs_default_channel_id_idx;
ALTER INDEX public.idx_epg_programs_time_range ATTACH PARTITION public.epg_programs_default_channel_id_start_time_stop_time_idx;
ALTER INDEX public.idx_epg_programs_channel_time ATTACH PARTITION public.epg_programs_default_channel_id_start_time_stop_time_idx1;
ALTER INDEX public.epg_programs_pkey ATTACH PARTITION public.epg_programs_default_pkey;
ALTER INDEX public.idx_epg_programs_source_id ATTACH PARTITION public.epg_programs_default_source_id_idx;
ALTER INDEX public.idx_epg_programs_start_time ATTACH PARTITION public.epg_programs_default_start_time_idx;
ALTER INDEX public.idx_epg_programs_stop_time ATTACH PARTITION public.epg_programs_default_stop_time_idx;

CREATE VIEW public.matched_channels_summary AS
 SELECT m.session_id,
    m.user_id,
    count(*) AS total_matches,
    count(*) FILTER (WHERE (m.use_dummy_epg = true)) AS dummy_matches,
    count(*) FILTER (WHERE (m.use_dummy_epg = false)) AS real_matches
   FROM public.epg_matches m
  GROUP BY m.session_id, m.user_id;
