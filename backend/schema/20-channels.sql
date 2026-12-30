-- Live channels, and what is known about each.

CREATE TABLE public.blacklisted_channels (
    id integer NOT NULL,
    user_id integer NOT NULL,
    channel_name character varying(255) NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);

CREATE SEQUENCE public.blacklisted_channels_id_seq AS integer START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
ALTER SEQUENCE public.blacklisted_channels_id_seq OWNED BY public.blacklisted_channels.id;
ALTER TABLE ONLY public.blacklisted_channels ALTER COLUMN id SET DEFAULT nextval('public.blacklisted_channels_id_seq'::regclass);
ALTER TABLE ONLY public.blacklisted_channels ADD CONSTRAINT blacklisted_channels_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.blacklisted_channels ADD CONSTRAINT blacklisted_channels_user_id_channel_name_key UNIQUE (user_id, channel_name);
CREATE INDEX idx_blacklisted_channels_channel_name ON public.blacklisted_channels USING btree (channel_name);
CREATE INDEX idx_blacklisted_channels_user_id ON public.blacklisted_channels USING btree (user_id);

CREATE TABLE public.channel_commercial_profile (
    id integer NOT NULL,
    user_id integer NOT NULL,
    channel_id character varying(255) NOT NULL,
    channel_name character varying(255),
    logo_roi jsonb,
    logo_dhash character varying(32),
    logo_hamming_threshold integer DEFAULT 12 NOT NULL,
    silence_threshold real DEFAULT 0.6 NOT NULL,
    silence_dbfs real DEFAULT '-42.0'::numeric NOT NULL,
    loudness_delta_lu real DEFAULT 3.0 NOT NULL,
    detection_count integer DEFAULT 0 NOT NULL,
    false_positive_count integer DEFAULT 0 NOT NULL,
    last_detected_at timestamp without time zone,
    last_false_positive_at timestamp without time zone,
    calibrated_at timestamp without time zone,
    ignore_until timestamp without time zone,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE SEQUENCE public.channel_commercial_profile_id_seq AS integer START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
ALTER SEQUENCE public.channel_commercial_profile_id_seq OWNED BY public.channel_commercial_profile.id;
ALTER TABLE ONLY public.channel_commercial_profile ALTER COLUMN id SET DEFAULT nextval('public.channel_commercial_profile_id_seq'::regclass);
ALTER TABLE ONLY public.channel_commercial_profile ADD CONSTRAINT channel_commercial_profile_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.channel_commercial_profile ADD CONSTRAINT channel_commercial_profile_user_id_channel_id_key UNIQUE (user_id, channel_id);
CREATE INDEX idx_commercial_profile_user ON public.channel_commercial_profile USING btree (user_id);

CREATE TABLE public.channel_favorite_folders (
    id integer NOT NULL,
    user_id integer NOT NULL,
    name character varying(80) NOT NULL,
    color character varying(16),
    "position" integer DEFAULT 0 NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE SEQUENCE public.channel_favorite_folders_id_seq AS integer START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
ALTER SEQUENCE public.channel_favorite_folders_id_seq OWNED BY public.channel_favorite_folders.id;
ALTER TABLE ONLY public.channel_favorite_folders ALTER COLUMN id SET DEFAULT nextval('public.channel_favorite_folders_id_seq'::regclass);
ALTER TABLE ONLY public.channel_favorite_folders ADD CONSTRAINT channel_favorite_folders_pkey PRIMARY KEY (id);
CREATE INDEX idx_channel_favorite_folders_user_position ON public.channel_favorite_folders USING btree (user_id, "position");

CREATE TABLE public.channel_favorites (
    id integer NOT NULL,
    user_id integer NOT NULL,
    source_id integer NOT NULL,
    channel_id character varying(255) NOT NULL,
    name character varying(255) NOT NULL,
    logo text,
    url text,
    "position" integer DEFAULT 0 NOT NULL,
    last_played_at timestamp without time zone,
    play_count integer DEFAULT 0 NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    folder_id integer,
    folder_position integer DEFAULT 0 NOT NULL
);

CREATE SEQUENCE public.channel_favorites_id_seq AS integer START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
ALTER SEQUENCE public.channel_favorites_id_seq OWNED BY public.channel_favorites.id;
ALTER TABLE ONLY public.channel_favorites ALTER COLUMN id SET DEFAULT nextval('public.channel_favorites_id_seq'::regclass);
ALTER TABLE ONLY public.channel_favorites ADD CONSTRAINT channel_favorites_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.channel_favorites ADD CONSTRAINT channel_favorites_user_id_source_id_channel_id_key UNIQUE (user_id, source_id, channel_id);
CREATE INDEX idx_channel_favorites_user_folder ON public.channel_favorites USING btree (user_id, folder_id, folder_position);
CREATE INDEX idx_channel_favorites_user_last_played ON public.channel_favorites USING btree (user_id, last_played_at DESC NULLS LAST);
CREATE INDEX idx_channel_favorites_user_position ON public.channel_favorites USING btree (user_id, "position");

CREATE TABLE public.channel_feed_tests (
    source_id integer NOT NULL,
    channel_id text NOT NULL,
    status text NOT NULL,
    resolution text,
    response_ms integer,
    error text,
    tested_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT channel_feed_tests_status_check CHECK ((status = ANY (ARRAY['ok'::text, 'slow'::text, 'failed'::text])))
);

ALTER TABLE ONLY public.channel_feed_tests ADD CONSTRAINT channel_feed_tests_pkey PRIMARY KEY (source_id, channel_id);
CREATE INDEX channel_feed_tests_status_idx ON public.channel_feed_tests USING btree (status);

CREATE TABLE public.channel_search_pending (
    source_id integer NOT NULL,
    queued_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.channel_search_pending ADD CONSTRAINT channel_search_pending_pkey PRIMARY KEY (source_id);

CREATE TABLE public.commercial_ad_creatives (
    id bigint NOT NULL,
    creative_key text NOT NULL,
    duration_ms integer DEFAULT 0 NOT NULL,
    hit_count integer DEFAULT 1 NOT NULL,
    label text,
    first_seen timestamp with time zone DEFAULT now() NOT NULL,
    last_seen timestamp with time zone DEFAULT now() NOT NULL
);

CREATE SEQUENCE public.commercial_ad_creatives_id_seq START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
ALTER SEQUENCE public.commercial_ad_creatives_id_seq OWNED BY public.commercial_ad_creatives.id;
ALTER TABLE ONLY public.commercial_ad_creatives ALTER COLUMN id SET DEFAULT nextval('public.commercial_ad_creatives_id_seq'::regclass);
ALTER TABLE ONLY public.commercial_ad_creatives ADD CONSTRAINT commercial_ad_creatives_creative_key_key UNIQUE (creative_key);
ALTER TABLE ONLY public.commercial_ad_creatives ADD CONSTRAINT commercial_ad_creatives_pkey PRIMARY KEY (id);
CREATE INDEX idx_ad_creatives_last_seen ON public.commercial_ad_creatives USING btree (last_seen DESC);

CREATE TABLE public.commercial_ad_fingerprints (
    creative_id bigint NOT NULL,
    hcode integer NOT NULL,
    t integer NOT NULL
);

CREATE INDEX idx_ad_fingerprints_creative ON public.commercial_ad_fingerprints USING btree (creative_id);
CREATE INDEX idx_ad_fingerprints_hcode ON public.commercial_ad_fingerprints USING btree (hcode);

CREATE TABLE public.commercial_fingerprint (
    id integer NOT NULL,
    user_id integer NOT NULL,
    channel_id character varying(255) NOT NULL,
    fingerprint bytea NOT NULL,
    duration_ms integer DEFAULT 0 NOT NULL,
    captured_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE SEQUENCE public.commercial_fingerprint_id_seq AS integer START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
ALTER SEQUENCE public.commercial_fingerprint_id_seq OWNED BY public.commercial_fingerprint.id;
ALTER TABLE ONLY public.commercial_fingerprint ALTER COLUMN id SET DEFAULT nextval('public.commercial_fingerprint_id_seq'::regclass);
ALTER TABLE ONLY public.commercial_fingerprint ADD CONSTRAINT commercial_fingerprint_pkey PRIMARY KEY (id);
CREATE INDEX idx_commercial_fingerprint_user_captured ON public.commercial_fingerprint USING btree (user_id, captured_at DESC);
CREATE INDEX idx_commercial_fingerprint_user_channel ON public.commercial_fingerprint USING btree (user_id, channel_id);

CREATE TABLE public.iptv_channel_names (
    user_id integer NOT NULL,
    name text NOT NULL
);

ALTER TABLE ONLY public.iptv_channel_names ADD CONSTRAINT iptv_channel_names_pkey PRIMARY KEY (user_id, name);
CREATE INDEX idx_iptv_channel_names_name_trgm ON public.iptv_channel_names USING gin (name public.gin_trgm_ops);

CREATE TABLE public.iptv_channels (
    id integer NOT NULL,
    channel_id character varying NOT NULL,
    source_id integer NOT NULL,
    name text NOT NULL,
    stream_url text,
    logo_url text,
    category character varying,
    tvg_id character varying,
    tvg_name text,
    group_title character varying,
    source_type character varying,
    source_username character varying,
    source_password character varying,
    source_url text,
    source_mac character varying,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    enable_live_prefix boolean DEFAULT false
)
PARTITION BY LIST (source_id);

CREATE SEQUENCE public.iptv_channels_id_seq START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
ALTER SEQUENCE public.iptv_channels_id_seq OWNED BY public.iptv_channels.id;
ALTER TABLE ONLY public.iptv_channels ALTER COLUMN id SET DEFAULT nextval('public.iptv_channels_id_seq'::regclass);
ALTER TABLE ONLY public.iptv_channels ADD CONSTRAINT iptv_channels_channel_source_unique UNIQUE (channel_id, source_id);
ALTER TABLE ONLY public.iptv_channels ADD CONSTRAINT iptv_channels_pkey PRIMARY KEY (id, source_id);
CREATE INDEX idx_iptv_channels_name_btree ON ONLY public.iptv_channels USING btree (name);
CREATE INDEX idx_iptv_channels_name_trgm ON ONLY public.iptv_channels USING gin (name public.gin_trgm_ops);
CREATE INDEX idx_iptv_channels_source_id_category ON ONLY public.iptv_channels USING btree (source_id, category) WHERE ((category IS NOT NULL) AND ((category)::text <> ''::text));
CREATE INDEX idx_iptv_channels_source_id_name ON ONLY public.iptv_channels USING btree (source_id, name);
CREATE INDEX idx_iptv_channels_tvg_id ON ONLY public.iptv_channels USING btree (tvg_id);
CREATE TRIGGER update_iptv_channels_updated_at BEFORE UPDATE ON public.iptv_channels FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TABLE public.iptv_channels_default (
    id integer DEFAULT nextval('public.iptv_channels_id_seq'::regclass) NOT NULL,
    channel_id character varying NOT NULL,
    source_id integer NOT NULL,
    name text NOT NULL,
    stream_url text,
    logo_url text,
    category character varying,
    tvg_id character varying,
    tvg_name text,
    group_title character varying,
    source_type character varying,
    source_username character varying,
    source_password character varying,
    source_url text,
    source_mac character varying,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    enable_live_prefix boolean DEFAULT false
);

ALTER TABLE ONLY public.iptv_channels_default ADD CONSTRAINT iptv_channels_default_channel_id_source_id_key UNIQUE (channel_id, source_id);
ALTER TABLE ONLY public.iptv_channels_default ADD CONSTRAINT iptv_channels_default_pkey PRIMARY KEY (id, source_id);
CREATE INDEX iptv_channels_default_name_idx ON public.iptv_channels_default USING btree (name);
CREATE INDEX iptv_channels_default_name_idx1 ON public.iptv_channels_default USING gin (name public.gin_trgm_ops);
CREATE INDEX iptv_channels_default_source_id_category_idx ON public.iptv_channels_default USING btree (source_id, category) WHERE ((category IS NOT NULL) AND ((category)::text <> ''::text));
CREATE INDEX iptv_channels_default_source_id_name_idx ON public.iptv_channels_default USING btree (source_id, name);
CREATE INDEX iptv_channels_default_tvg_id_idx ON public.iptv_channels_default USING btree (tvg_id);

CREATE TABLE public.iptv_channels_search (
    source_id integer NOT NULL,
    channel_id text NOT NULL,
    user_id integer NOT NULL,
    name text NOT NULL,
    name_tsv tsvector GENERATED ALWAYS AS (to_tsvector('simple'::regconfig, name)) STORED,
    logo_url text,
    stream_url text,
    tvg_id text,
    group_title text
);

ALTER TABLE ONLY public.iptv_channels_search ADD CONSTRAINT iptv_channels_search_pkey PRIMARY KEY (source_id, channel_id);
CREATE INDEX idx_iptv_channels_search_name_trgm ON public.iptv_channels_search USING gin (name public.gin_trgm_ops);
CREATE INDEX idx_iptv_channels_search_user_group_name ON public.iptv_channels_search USING btree (user_id, group_title, name) WHERE (octet_length(name) <= 2000);
CREATE INDEX idx_iptv_channels_search_user_name ON public.iptv_channels_search USING btree (user_id, name) WHERE (octet_length(name) <= 2000);
CREATE INDEX idx_iptv_channels_search_user_tvg ON public.iptv_channels_search USING btree (user_id, tvg_id) WHERE (tvg_id IS NOT NULL);
CREATE INDEX iptv_channels_search_name_tsv_idx ON public.iptv_channels_search USING gin (name_tsv);
CREATE INDEX iptv_channels_search_source_id_idx ON public.iptv_channels_search USING btree (source_id);
CREATE INDEX iptv_channels_search_user_id_idx ON public.iptv_channels_search USING btree (user_id);

CREATE TABLE public.multiview_streams (
    id integer NOT NULL,
    user_id integer NOT NULL,
    channel_id character varying(255) NOT NULL,
    name character varying(255) NOT NULL,
    logo text,
    url text NOT NULL,
    source_id integer NOT NULL,
    source_type character varying(50) NOT NULL,
    source_url text,
    source_username character varying(255),
    source_password character varying(255),
    source_mac character varying(255),
    source_name character varying(255),
    espn_event_id character varying(255),
    espn_event_name character varying(255),
    added_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    muted boolean DEFAULT true NOT NULL,
    search_query character varying(255),
    search_offset integer DEFAULT 0
);

CREATE SEQUENCE public.multiview_streams_id_seq AS integer START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
ALTER SEQUENCE public.multiview_streams_id_seq OWNED BY public.multiview_streams.id;
ALTER TABLE ONLY public.multiview_streams ALTER COLUMN id SET DEFAULT nextval('public.multiview_streams_id_seq'::regclass);
ALTER TABLE ONLY public.multiview_streams ADD CONSTRAINT multiview_streams_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.multiview_streams ADD CONSTRAINT multiview_streams_user_id_channel_id_source_id_key UNIQUE (user_id, channel_id, source_id);
CREATE INDEX idx_multiview_streams_added_at ON public.multiview_streams USING btree (added_at);
CREATE INDEX idx_multiview_streams_user_id ON public.multiview_streams USING btree (user_id);

CREATE TABLE public.youtube_favorites (
    id integer NOT NULL,
    user_id integer NOT NULL,
    channel_id character varying(64) NOT NULL,
    name character varying(255) NOT NULL,
    custom_name character varying(255),
    handle character varying(128),
    avatar_url text,
    channel_url text,
    last_seen_live_at timestamp with time zone,
    added_at timestamp with time zone DEFAULT now() NOT NULL,
    "position" integer DEFAULT 0 NOT NULL
);

CREATE SEQUENCE public.youtube_favorites_id_seq AS integer START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
ALTER SEQUENCE public.youtube_favorites_id_seq OWNED BY public.youtube_favorites.id;
ALTER TABLE ONLY public.youtube_favorites ALTER COLUMN id SET DEFAULT nextval('public.youtube_favorites_id_seq'::regclass);
ALTER TABLE ONLY public.youtube_favorites ADD CONSTRAINT youtube_favorites_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.youtube_favorites ADD CONSTRAINT youtube_favorites_user_id_channel_id_key UNIQUE (user_id, channel_id);
CREATE INDEX idx_youtube_favorites_user ON public.youtube_favorites USING btree (user_id, added_at DESC);
CREATE INDEX idx_youtube_favorites_user_position ON public.youtube_favorites USING btree (user_id, "position");

ALTER TABLE ONLY public.iptv_channels ATTACH PARTITION public.iptv_channels_default DEFAULT;
ALTER INDEX public.iptv_channels_channel_source_unique ATTACH PARTITION public.iptv_channels_default_channel_id_source_id_key;
ALTER INDEX public.idx_iptv_channels_name_btree ATTACH PARTITION public.iptv_channels_default_name_idx;
ALTER INDEX public.idx_iptv_channels_name_trgm ATTACH PARTITION public.iptv_channels_default_name_idx1;
ALTER INDEX public.iptv_channels_pkey ATTACH PARTITION public.iptv_channels_default_pkey;
ALTER INDEX public.idx_iptv_channels_source_id_category ATTACH PARTITION public.iptv_channels_default_source_id_category_idx;
ALTER INDEX public.idx_iptv_channels_source_id_name ATTACH PARTITION public.iptv_channels_default_source_id_name_idx;
ALTER INDEX public.idx_iptv_channels_tvg_id ATTACH PARTITION public.iptv_channels_default_tvg_id_idx;
