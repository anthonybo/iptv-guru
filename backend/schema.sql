-- IPTV Guru database schema for a new install (structure only, no data).
-- Existing installs move forward with backend/migrations instead.
-- Per-account partitions are created by the app as accounts are added.

--
-- PostgreSQL database dump
--

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: pg_trgm; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;

--
-- Name: EXTENSION pg_trgm; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION pg_trgm IS 'text similarity measurement and index searching based on trigrams';

--
-- Name: uuid-ossp; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA public;

--
-- Name: EXTENSION "uuid-ossp"; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION "uuid-ossp" IS 'generate universally unique identifiers (UUIDs)';

--
-- Name: normalize_genres(text[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.normalize_genres(g text[]) RETURNS text[]
    LANGUAGE sql IMMUTABLE
    AS $$
  SELECT COALESCE(array_agg(DISTINCT canon ORDER BY canon), '{}'::text[])
  FROM (
    SELECT CASE lower(trim(x))
             WHEN 'sci-fi'           THEN 'Science Fiction'
             WHEN 'scifi'            THEN 'Science Fiction'
             WHEN 'sci fi'           THEN 'Science Fiction'
             WHEN 'science-fiction'  THEN 'Science Fiction'
             ELSE trim(x)
           END AS canon
    FROM unnest(g) AS x
    WHERE x IS NOT NULL AND trim(x) <> ''
  ) t;
$$;

--
-- Name: update_updated_at_column(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_updated_at_column() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    NEW.updated_at = CURRENT_TIMESTAMP;
    RETURN NEW;
END;
$$;

SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: ai_llm_cache; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ai_llm_cache (
    cache_key text NOT NULL,
    namespace text NOT NULL,
    value jsonb NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    expires_at timestamp without time zone NOT NULL,
    hits integer DEFAULT 0 NOT NULL
);

--
-- Name: ai_match_stats; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ai_match_stats (
    id bigint NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    feature text NOT NULL,
    event_id text,
    sport_type character varying(100),
    league_name character varying(255),
    query text,
    candidates integer DEFAULT 0 NOT NULL,
    latency_ms integer,
    outcome text NOT NULL,
    changed_outcome boolean,
    agreed boolean,
    top_choice text,
    confidence real
);

--
-- Name: ai_match_stats_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.ai_match_stats_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: ai_match_stats_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.ai_match_stats_id_seq OWNED BY public.ai_match_stats.id;

--
-- Name: app_runtime; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.app_runtime (
    k text NOT NULL,
    v text
);

--
-- Name: blacklisted_channels; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.blacklisted_channels (
    id integer NOT NULL,
    user_id integer NOT NULL,
    channel_name character varying(255) NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);

--
-- Name: blacklisted_channels_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.blacklisted_channels_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: blacklisted_channels_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.blacklisted_channels_id_seq OWNED BY public.blacklisted_channels.id;

--
-- Name: breaking_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.breaking_events (
    event_key text NOT NULL,
    title text NOT NULL,
    type text,
    location text,
    summary text,
    channel_hints jsonb DEFAULT '[]'::jsonb NOT NULL,
    confidence text,
    grounded boolean DEFAULT false NOT NULL,
    sources jsonb DEFAULT '[]'::jsonb NOT NULL,
    first_seen timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    last_seen timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    expires_at timestamp without time zone NOT NULL
);

--
-- Name: broadcaster_match_stats; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.broadcaster_match_stats (
    broadcaster_code text NOT NULL,
    sport_type character varying(100) NOT NULL,
    league_name character varying(255) NOT NULL,
    alias_count integer DEFAULT 0 NOT NULL,
    search_count integer DEFAULT 0 NOT NULL,
    match_via_this_count integer DEFAULT 0 NOT NULL,
    match_via_other_count integer DEFAULT 0 NOT NULL,
    fail_count integer DEFAULT 0 NOT NULL,
    first_seen timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    last_seen timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

--
-- Name: channel_commercial_profile; Type: TABLE; Schema: public; Owner: -
--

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

--
-- Name: channel_commercial_profile_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.channel_commercial_profile_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: channel_commercial_profile_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.channel_commercial_profile_id_seq OWNED BY public.channel_commercial_profile.id;

--
-- Name: channel_favorite_folders; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.channel_favorite_folders (
    id integer NOT NULL,
    user_id integer NOT NULL,
    name character varying(80) NOT NULL,
    color character varying(16),
    "position" integer DEFAULT 0 NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

--
-- Name: channel_favorite_folders_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.channel_favorite_folders_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: channel_favorite_folders_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.channel_favorite_folders_id_seq OWNED BY public.channel_favorite_folders.id;

--
-- Name: channel_favorites; Type: TABLE; Schema: public; Owner: -
--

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

--
-- Name: channel_favorites_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.channel_favorites_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: channel_favorites_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.channel_favorites_id_seq OWNED BY public.channel_favorites.id;

--
-- Name: channel_feed_tests; Type: TABLE; Schema: public; Owner: -
--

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

--
-- Name: channel_search_pending; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.channel_search_pending (
    source_id integer NOT NULL,
    queued_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: commercial_ad_creatives; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.commercial_ad_creatives (
    id bigint NOT NULL,
    creative_key text NOT NULL,
    duration_ms integer DEFAULT 0 NOT NULL,
    hit_count integer DEFAULT 1 NOT NULL,
    label text,
    first_seen timestamp with time zone DEFAULT now() NOT NULL,
    last_seen timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: commercial_ad_creatives_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.commercial_ad_creatives_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: commercial_ad_creatives_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.commercial_ad_creatives_id_seq OWNED BY public.commercial_ad_creatives.id;

--
-- Name: commercial_ad_fingerprints; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.commercial_ad_fingerprints (
    creative_id bigint NOT NULL,
    hcode integer NOT NULL,
    t integer NOT NULL
);

--
-- Name: commercial_fingerprint; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.commercial_fingerprint (
    id integer NOT NULL,
    user_id integer NOT NULL,
    channel_id character varying(255) NOT NULL,
    fingerprint bytea NOT NULL,
    duration_ms integer DEFAULT 0 NOT NULL,
    captured_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

--
-- Name: commercial_fingerprint_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.commercial_fingerprint_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: commercial_fingerprint_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.commercial_fingerprint_id_seq OWNED BY public.commercial_fingerprint.id;

--
-- Name: credentials; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.credentials (
    id integer NOT NULL,
    user_id integer,
    session_id character varying(255),
    username character varying(255) NOT NULL,
    password character varying(255) NOT NULL,
    status character varying(50) DEFAULT 'active'::character varying,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    expires_at timestamp without time zone,
    last_used timestamp without time zone,
    m3u_file text,
    epg_file text
);

--
-- Name: TABLE credentials; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.credentials IS 'Generated XTREAM API credentials';

--
-- Name: credentials_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.credentials_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: credentials_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.credentials_id_seq OWNED BY public.credentials.id;

--
-- Name: epg_airing_now; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.epg_airing_now (
    channel_id text NOT NULL,
    source_id text,
    title text,
    start_time timestamp without time zone NOT NULL,
    stop_time timestamp without time zone NOT NULL
);

--
-- Name: epg_airing_now_meta; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.epg_airing_now_meta (
    id integer DEFAULT 1 NOT NULL,
    refreshed_at timestamp with time zone,
    row_count integer,
    duration_ms integer,
    CONSTRAINT epg_airing_now_meta_id_check CHECK ((id = 1))
);

--
-- Name: epg_channels; Type: TABLE; Schema: public; Owner: -
--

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

--
-- Name: TABLE epg_channels; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.epg_channels IS 'EPG channel listings (migrated from MongoDB)';

--
-- Name: COLUMN epg_channels.id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.epg_channels.id IS 'Channel ID from EPG source (e.g., I123.456.schedulesdirect.org)';

--
-- Name: COLUMN epg_channels.categories_csv; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.epg_channels.categories_csv IS 'Comma-separated list of categories';

--
-- Name: epg_guide_account_feeds; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.epg_guide_account_feeds (
    user_id integer NOT NULL,
    iptv_source_id integer NOT NULL,
    feeds jsonb NOT NULL
);

--
-- Name: epg_guide_channels; Type: TABLE; Schema: public; Owner: -
--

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

--
-- Name: epg_guide_copy_state; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.epg_guide_copy_state (
    source_id text NOT NULL,
    copied_to timestamp with time zone NOT NULL,
    channels_hash text NOT NULL
);


--
-- Name: epg_guide_feed_cache; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.epg_guide_feed_cache (
    user_id integer NOT NULL,
    iptv_source_id integer NOT NULL,
    key text NOT NULL,
    read_at timestamp with time zone NOT NULL,
    feeds bytea NOT NULL
);
ALTER TABLE ONLY public.epg_guide_feed_cache ALTER COLUMN feeds SET STORAGE EXTERNAL;


--
-- Name: epg_guide_link_state; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.epg_guide_link_state (
    user_id integer NOT NULL,
    inputs text NOT NULL,
    built_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: epg_guide_links; Type: TABLE; Schema: public; Owner: -
--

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

--
-- Name: epg_guide_programs; Type: TABLE; Schema: public; Owner: -
--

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

--
-- Name: epg_guide_programs_meta; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.epg_guide_programs_meta (
    id integer DEFAULT 1 NOT NULL,
    refreshed_at timestamp with time zone,
    row_count integer,
    CONSTRAINT epg_guide_programs_meta_id_check CHECK ((id = 1))
);

--
-- Name: epg_matches; Type: TABLE; Schema: public; Owner: -
--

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

--
-- Name: TABLE epg_matches; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.epg_matches IS 'Matches between IPTV channels and EPG channels';

--
-- Name: epg_matches_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.epg_matches_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: epg_matches_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.epg_matches_id_seq OWNED BY public.epg_matches.id;

--
-- Name: epg_programs; Type: TABLE; Schema: public; Owner: -
--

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

--
-- Name: epg_programs_default; Type: TABLE; Schema: public; Owner: -
--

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

--
-- Name: epg_source_state; Type: TABLE; Schema: public; Owner: -
--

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

--
-- Name: epg_sources; Type: TABLE; Schema: public; Owner: -
--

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

--
-- Name: TABLE epg_sources; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.epg_sources IS 'EPG source metadata (migrated from MongoDB)';

--
-- Name: COLUMN epg_sources.id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.epg_sources.id IS 'Unique identifier for EPG source';

--
-- Name: COLUMN epg_sources.url; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.epg_sources.url IS 'URL to fetch EPG data from';

--
-- Name: COLUMN epg_sources.file_path; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.epg_sources.file_path IS 'Local file path if EPG is from file';

--
-- Name: epg_sync_runs; Type: TABLE; Schema: public; Owner: -
--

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

--
-- Name: epg_sync_runs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.epg_sync_runs_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: epg_sync_runs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.epg_sync_runs_id_seq OWNED BY public.epg_sync_runs.id;

--
-- Name: episode_streams; Type: TABLE; Schema: public; Owner: -
--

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

--
-- Name: episode_streams_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.episode_streams_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: episode_streams_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.episode_streams_id_seq OWNED BY public.episode_streams.id;

--
-- Name: episodes; Type: TABLE; Schema: public; Owner: -
--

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

--
-- Name: episodes_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.episodes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: episodes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.episodes_id_seq OWNED BY public.episodes.id;

--
-- Name: event_listings_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_listings_settings (
    user_id integer NOT NULL,
    target_providers integer DEFAULT 4 NOT NULL,
    accounts_per_provider integer DEFAULT 4 NOT NULL,
    extra_categories text[] DEFAULT '{}'::text[] NOT NULL,
    paused boolean DEFAULT false NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: generated_credentials; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.generated_credentials (
    id integer NOT NULL,
    user_id integer NOT NULL,
    username text NOT NULL,
    password text NOT NULL,
    credential_id text NOT NULL,
    m3u_file text,
    epg_file text,
    channel_count integer DEFAULT 0,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    last_accessed timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone
);

--
-- Name: generated_credentials_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.generated_credentials_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: generated_credentials_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.generated_credentials_id_seq OWNED BY public.generated_credentials.id;

--
-- Name: iptv_channel_names; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.iptv_channel_names (
    user_id integer NOT NULL,
    name text NOT NULL
);

--
-- Name: iptv_channels; Type: TABLE; Schema: public; Owner: -
--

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

--
-- Name: iptv_channels_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.iptv_channels_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: iptv_channels_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.iptv_channels_id_seq OWNED BY public.iptv_channels.id;

--
-- Name: iptv_channels_default; Type: TABLE; Schema: public; Owner: -
--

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

--
-- Name: iptv_channels_search; Type: TABLE; Schema: public; Owner: -
--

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

--
-- Name: iptv_source_categories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.iptv_source_categories (
    source_id integer NOT NULL,
    category text NOT NULL,
    channel_count integer NOT NULL
);

--
-- Name: iptv_sources; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.iptv_sources (
    id integer NOT NULL,
    user_id integer,
    session_id character varying(255),
    name character varying(255) NOT NULL,
    type character varying(50) NOT NULL,
    url text NOT NULL,
    username character varying(255),
    password character varying(255),
    mac_address character varying(17),
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    last_refreshed timestamp without time zone,
    mac character varying(255),
    is_active boolean DEFAULT true,
    priority integer DEFAULT 0,
    nickname character varying(255),
    auto_detect_live boolean DEFAULT false,
    exp_date text,
    max_connections integer,
    active_connections integer,
    account_status text,
    is_trial boolean DEFAULT false,
    account_created_at text,
    channel_count integer DEFAULT 0,
    last_refresh_status character varying(20),
    last_refresh_error text,
    last_refresh_attempt timestamp without time zone,
    failure_count integer DEFAULT 0,
    last_failure_time timestamp without time zone,
    last_successful_refresh timestamp without time zone,
    last_refresh_duration_ms integer,
    server_country character varying(100),
    server_city character varying(100),
    bundled_epg_url text,
    bundled_epg_status character varying(20),
    bundled_epg_error text,
    bundled_epg_last_refreshed timestamp without time zone,
    bundled_epg_channel_count integer DEFAULT 0 NOT NULL,
    bundled_epg_program_count integer DEFAULT 0 NOT NULL,
    event_refresh_at timestamp with time zone,
    event_refresh_status character varying(32),
    event_refresh_error text,
    event_channel_count integer,
    event_refresh_ms integer,
    event_categories jsonb,
    CONSTRAINT iptv_sources_bundled_epg_status_check CHECK (((bundled_epg_status IS NULL) OR ((bundled_epg_status)::text = ANY ((ARRAY['pending'::character varying, 'ok'::character varying, 'failed'::character varying, 'no_url'::character varying])::text[])))),
    CONSTRAINT iptv_sources_type_check CHECK (((type)::text = ANY ((ARRAY['m3u'::character varying, 'xtream'::character varying, 'stalker'::character varying])::text[])))
);

--
-- Name: TABLE iptv_sources; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.iptv_sources IS 'IPTV source configurations (M3U, XTREAM, Stalker)';

--
-- Name: COLUMN iptv_sources.last_refresh_status; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.iptv_sources.last_refresh_status IS 'Status of last refresh attempt: success, error, or null';

--
-- Name: COLUMN iptv_sources.last_refresh_error; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.iptv_sources.last_refresh_error IS 'Error message from last failed refresh attempt';

--
-- Name: COLUMN iptv_sources.last_refresh_attempt; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.iptv_sources.last_refresh_attempt IS 'Timestamp of last refresh attempt (success or failure)';

--
-- Name: COLUMN iptv_sources.failure_count; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.iptv_sources.failure_count IS 'Cumulative count of refresh failures for this source';

--
-- Name: COLUMN iptv_sources.last_failure_time; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.iptv_sources.last_failure_time IS 'Timestamp of the most recent refresh failure';

--
-- Name: COLUMN iptv_sources.last_successful_refresh; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.iptv_sources.last_successful_refresh IS 'Timestamp of last successful refresh';

--
-- Name: COLUMN iptv_sources.last_refresh_duration_ms; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.iptv_sources.last_refresh_duration_ms IS 'Duration of last refresh in milliseconds';

--
-- Name: COLUMN iptv_sources.server_country; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.iptv_sources.server_country IS 'Country where the IPTV server is located';

--
-- Name: COLUMN iptv_sources.server_city; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.iptv_sources.server_city IS 'City where the IPTV server is located';

--
-- Name: iptv_sources_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.iptv_sources_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: iptv_sources_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.iptv_sources_id_seq OWNED BY public.iptv_sources.id;

--
-- Name: live_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.live_events (
    id integer NOT NULL,
    event_id character varying(255) NOT NULL,
    event_name text NOT NULL,
    sport_type character varying(100),
    league_name character varying(255),
    home_team character varying(255),
    away_team character varying(255),
    event_start timestamp with time zone NOT NULL,
    event_end timestamp with time zone,
    source character varying(100) NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    home_score integer,
    away_score integer,
    game_status character varying(100),
    game_clock character varying(50),
    status_type character varying(50),
    is_live boolean DEFAULT false,
    scores_updated_at timestamp without time zone,
    broadcasts text[],
    canonical_id character varying(64),
    sources text[],
    team_art jsonb
);

--
-- Name: live_events_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.live_events_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: live_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.live_events_id_seq OWNED BY public.live_events.id;

--
-- Name: local_news_stations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.local_news_stations (
    id integer NOT NULL,
    call_sign character varying(10) NOT NULL,
    network character varying(20) NOT NULL,
    city character varying(100) NOT NULL,
    state character varying(100) NOT NULL,
    state_abbrev character varying(2) NOT NULL,
    channel_number character varying(10),
    dma_rank integer,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);

--
-- Name: TABLE local_news_stations; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.local_news_stations IS 'Lookup table of known local TV station call signs and locations';

--
-- Name: local_news_stations_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.local_news_stations_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: local_news_stations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.local_news_stations_id_seq OWNED BY public.local_news_stations.id;

--
-- Name: matched_channels_summary; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.matched_channels_summary AS
 SELECT m.session_id,
    m.user_id,
    count(*) AS total_matches,
    count(*) FILTER (WHERE (m.use_dummy_epg = true)) AS dummy_matches,
    count(*) FILTER (WHERE (m.use_dummy_epg = false)) AS real_matches
   FROM public.epg_matches m
  GROUP BY m.session_id, m.user_id;

--
-- Name: metrics_bandwidth; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.metrics_bandwidth (
    id bigint NOT NULL,
    "timestamp" bigint NOT NULL,
    upload_bps bigint DEFAULT 0,
    download_bps bigint DEFAULT 0,
    upload_mbps double precision DEFAULT 0,
    download_mbps double precision DEFAULT 0,
    total_sent_bytes bigint DEFAULT 0,
    total_received_bytes bigint DEFAULT 0,
    active_streams integer DEFAULT 0,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);

--
-- Name: metrics_bandwidth_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.metrics_bandwidth_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: metrics_bandwidth_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.metrics_bandwidth_id_seq OWNED BY public.metrics_bandwidth.id;

--
-- Name: metrics_page_views; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.metrics_page_views (
    id bigint NOT NULL,
    session_id text NOT NULL,
    user_id integer,
    page text NOT NULL,
    "timestamp" bigint NOT NULL,
    duration_seconds integer,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);

--
-- Name: metrics_page_views_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.metrics_page_views_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: metrics_page_views_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.metrics_page_views_id_seq OWNED BY public.metrics_page_views.id;

--
-- Name: metrics_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.metrics_requests (
    id bigint NOT NULL,
    "timestamp" bigint NOT NULL,
    total_requests integer DEFAULT 0,
    successful_requests integer DEFAULT 0,
    failed_requests integer DEFAULT 0,
    requests_per_minute integer DEFAULT 0,
    error_rate double precision DEFAULT 0,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);

--
-- Name: metrics_requests_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.metrics_requests_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: metrics_requests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.metrics_requests_id_seq OWNED BY public.metrics_requests.id;

--
-- Name: metrics_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.metrics_sessions (
    id bigint NOT NULL,
    session_id text NOT NULL,
    user_id integer,
    user_name text,
    current_page text,
    client_ip text,
    user_agent text,
    first_seen bigint NOT NULL,
    last_seen bigint NOT NULL,
    is_active boolean DEFAULT true,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);

--
-- Name: metrics_sessions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.metrics_sessions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: metrics_sessions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.metrics_sessions_id_seq OWNED BY public.metrics_sessions.id;

--
-- Name: metrics_streams; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.metrics_streams (
    id bigint NOT NULL,
    stream_key text NOT NULL,
    channel_name text,
    channel_id text,
    source_name text,
    source_id integer,
    stream_type text,
    user_name text,
    user_id integer,
    client_ip text,
    start_time bigint NOT NULL,
    end_time bigint,
    duration_seconds integer,
    bytes_transferred bigint DEFAULT 0,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);

--
-- Name: metrics_streams_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.metrics_streams_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: metrics_streams_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.metrics_streams_id_seq OWNED BY public.metrics_streams.id;

--
-- Name: metrics_system; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.metrics_system (
    id bigint NOT NULL,
    "timestamp" bigint NOT NULL,
    memory_used_mb integer,
    memory_total_mb integer,
    memory_percent double precision,
    heap_used_mb integer,
    heap_total_mb integer,
    uptime_seconds integer,
    nodejs_version text,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);

--
-- Name: metrics_system_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.metrics_system_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: metrics_system_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.metrics_system_id_seq OWNED BY public.metrics_system.id;

--
-- Name: movie_streams; Type: TABLE; Schema: public; Owner: -
--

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

--
-- Name: movie_streams_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.movie_streams_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: movie_streams_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.movie_streams_id_seq OWNED BY public.movie_streams.id;

--
-- Name: movies; Type: TABLE; Schema: public; Owner: -
--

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

--
-- Name: movies_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.movies_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: movies_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.movies_id_seq OWNED BY public.movies.id;

--
-- Name: multiview_streams; Type: TABLE; Schema: public; Owner: -
--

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

--
-- Name: multiview_streams_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.multiview_streams_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: multiview_streams_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.multiview_streams_id_seq OWNED BY public.multiview_streams.id;

--
-- Name: published_epg; Type: TABLE; Schema: public; Owner: -
--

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

--
-- Name: TABLE published_epg; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.published_epg IS 'Stores published EPG data for each user credential. Replaces static XMLTV files with database-backed storage for better performance and maintainability.';

--
-- Name: published_epg_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.published_epg_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: published_epg_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.published_epg_id_seq OWNED BY public.published_epg.id;

--
-- Name: schema_migrations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.schema_migrations (
    id integer NOT NULL,
    version character varying(50) NOT NULL,
    description text,
    applied_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);

--
-- Name: schema_migrations_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.schema_migrations_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: schema_migrations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.schema_migrations_id_seq OWNED BY public.schema_migrations.id;

--
-- Name: seasons; Type: TABLE; Schema: public; Owner: -
--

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

--
-- Name: seasons_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.seasons_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: seasons_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.seasons_id_seq OWNED BY public.seasons.id;

--
-- Name: series; Type: TABLE; Schema: public; Owner: -
--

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

--
-- Name: series_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.series_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: series_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.series_id_seq OWNED BY public.series.id;

--
-- Name: series_sources; Type: TABLE; Schema: public; Owner: -
--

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

--
-- Name: series_sources_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.series_sources_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: series_sources_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.series_sources_id_seq OWNED BY public.series_sources.id;

--
-- Name: social_feed_posts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.social_feed_posts (
    post_id text NOT NULL,
    platform text DEFAULT 'x'::text NOT NULL,
    tag text NOT NULL,
    author_handle text,
    author_name text,
    text text,
    media jsonb DEFAULT '[]'::jsonb NOT NULL,
    url text,
    likes integer DEFAULT 0 NOT NULL,
    retweets integer DEFAULT 0 NOT NULL,
    replies integer DEFAULT 0 NOT NULL,
    posted_at timestamp with time zone,
    ingested_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: storage_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.storage_settings (
    id integer DEFAULT 1 NOT NULL,
    auto_clean boolean DEFAULT true NOT NULL,
    CONSTRAINT storage_settings_pkey PRIMARY KEY (id),
    CONSTRAINT storage_settings_id_check CHECK ((id = 1))
);


--
-- Name: storage_cleanups; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.storage_cleanups (
    id serial PRIMARY KEY,
    cleaned_at timestamp with time zone DEFAULT now() NOT NULL,
    by_hand boolean NOT NULL,
    freed bigint NOT NULL,
    removed jsonb NOT NULL
);


--
-- Name: source_content_stats; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.source_content_stats (
    source_id integer NOT NULL,
    channels integer DEFAULT 0 NOT NULL,
    hd_channels integer DEFAULT 0 NOT NULL,
    uhd_channels integer DEFAULT 0 NOT NULL,
    movies integer DEFAULT 0 NOT NULL,
    series integer DEFAULT 0 NOT NULL,
    uhd_movies integer DEFAULT 0 NOT NULL,
    uhd_series integer DEFAULT 0 NOT NULL,
    computed_at timestamp with time zone DEFAULT now() NOT NULL,
    vod_counted_at timestamp with time zone,
    vod_count_error text
);

--
-- Name: source_refresh_runs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.source_refresh_runs (
    id integer NOT NULL,
    user_id integer NOT NULL,
    mode text NOT NULL,
    scope text,
    source_ids integer[] NOT NULL,
    status text DEFAULT 'running'::text NOT NULL,
    step text,
    total integer DEFAULT 0 NOT NULL,
    done integer DEFAULT 0 NOT NULL,
    ok integer DEFAULT 0 NOT NULL,
    failed integer DEFAULT 0 NOT NULL,
    rate_limited integer DEFAULT 0 NOT NULL,
    skipped integer DEFAULT 0 NOT NULL,
    current jsonb,
    results jsonb DEFAULT '{}'::jsonb NOT NULL,
    cancel_requested boolean DEFAULT false NOT NULL,
    resumed_from integer,
    summary text,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    heartbeat_at timestamp with time zone DEFAULT now() NOT NULL,
    finished_at timestamp with time zone,
    step_started_at timestamp with time zone,
    timings jsonb DEFAULT '{}'::jsonb NOT NULL
);

--
-- Name: source_refresh_runs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.source_refresh_runs_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: source_refresh_runs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.source_refresh_runs_id_seq OWNED BY public.source_refresh_runs.id;

--
-- Name: source_stream_tests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.source_stream_tests (
    source_id integer NOT NULL,
    passed integer NOT NULL,
    tested integer NOT NULL,
    best_height integer,
    median_ms integer,
    results jsonb DEFAULT '[]'::jsonb NOT NULL,
    origin text DEFAULT 'test'::text NOT NULL,
    tested_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT source_stream_tests_origin_check CHECK ((origin = ANY (ARRAY['test'::text, 'check'::text, 'browser'::text]))),
    CONSTRAINT source_stream_tests_passed_check CHECK ((passed >= 0)),
    CONSTRAINT source_stream_tests_tested_check CHECK ((tested >= 0))
);

--
-- Name: source_sweep_tries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.source_sweep_tries (
    source_id integer NOT NULL,
    tried_at timestamp with time zone DEFAULT now() NOT NULL,
    outcome text
);

--
-- Name: team_aliases; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.team_aliases (
    id integer NOT NULL,
    league character varying(64) NOT NULL,
    sport character varying(64) NOT NULL,
    espn_team_id character varying(64),
    canonical_name character varying(255) NOT NULL,
    display_name character varying(255),
    short_display_name character varying(128),
    abbreviation character varying(32),
    nickname character varying(128),
    location character varying(128),
    slug character varying(128),
    logo_url text,
    manual_aliases jsonb DEFAULT '[]'::jsonb,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);

--
-- Name: team_aliases_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.team_aliases_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: team_aliases_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.team_aliases_id_seq OWNED BY public.team_aliases.id;

--
-- Name: tv_pairings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tv_pairings (
    id integer NOT NULL,
    pair_id character varying(64) NOT NULL,
    code character varying(6) NOT NULL,
    device_name text,
    status character varying(16) DEFAULT 'pending'::character varying NOT NULL,
    user_id integer,
    token text,
    session_id character varying(128),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    approved_at timestamp with time zone,
    last_seen_at timestamp with time zone
);

--
-- Name: tv_pairings_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tv_pairings_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: tv_pairings_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tv_pairings_id_seq OWNED BY public.tv_pairings.id;

--
-- Name: user_epg_sources; Type: TABLE; Schema: public; Owner: -
--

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

--
-- Name: TABLE user_epg_sources; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.user_epg_sources IS 'User-added EPG sources';

--
-- Name: user_epg_sources_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.user_epg_sources_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: user_epg_sources_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.user_epg_sources_id_seq OWNED BY public.user_epg_sources.id;

--
-- Name: user_iptv_preferences; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_iptv_preferences (
    id integer NOT NULL,
    user_id integer NOT NULL,
    source_id integer NOT NULL,
    priority integer DEFAULT 999,
    is_active boolean DEFAULT true,
    nickname text,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);

--
-- Name: user_iptv_preferences_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.user_iptv_preferences_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: user_iptv_preferences_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.user_iptv_preferences_id_seq OWNED BY public.user_iptv_preferences.id;

--
-- Name: user_locations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_locations (
    id integer NOT NULL,
    user_id integer,
    city character varying(100) NOT NULL,
    state character varying(100) NOT NULL,
    state_abbrev character varying(10),
    is_auto_detected boolean DEFAULT false,
    is_current boolean DEFAULT false,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);

--
-- Name: TABLE user_locations; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.user_locations IS 'User saved locations for local news search';

--
-- Name: COLUMN user_locations.is_auto_detected; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_locations.is_auto_detected IS 'True if location was detected via IP geolocation';

--
-- Name: COLUMN user_locations.is_current; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_locations.is_current IS 'True if this is the currently selected location';

--
-- Name: user_locations_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.user_locations_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: user_locations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.user_locations_id_seq OWNED BY public.user_locations.id;

--
-- Name: user_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_sessions (
    id integer NOT NULL,
    user_id integer NOT NULL,
    session_id character varying(255) NOT NULL,
    token text NOT NULL,
    expires_at timestamp without time zone NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);

--
-- Name: user_sessions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.user_sessions_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: user_sessions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.user_sessions_id_seq OWNED BY public.user_sessions.id;

--
-- Name: users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.users (
    id integer NOT NULL,
    username character varying(255) NOT NULL,
    email character varying(255) NOT NULL,
    password_hash character varying(255) NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    last_login timestamp without time zone
);

--
-- Name: TABLE users; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.users IS 'Application users (authenticated accounts)';

--
-- Name: users_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.users_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: users_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.users_id_seq OWNED BY public.users.id;

--
-- Name: vod_catalog_meta; Type: TABLE; Schema: public; Owner: -
--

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

--
-- Name: vod_catalog_movies; Type: TABLE; Schema: public; Owner: -
--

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

--
-- Name: vod_catalog_series; Type: TABLE; Schema: public; Owner: -
--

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

--
-- Name: vod_categories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.vod_categories (
    id bigint NOT NULL,
    source_id integer NOT NULL,
    kind text NOT NULL,
    provider_category_id text NOT NULL,
    name text NOT NULL,
    parent_id text,
    CONSTRAINT vod_categories_kind_check CHECK ((kind = ANY (ARRAY['movie'::text, 'series'::text])))
);

--
-- Name: vod_categories_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.vod_categories_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: vod_categories_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.vod_categories_id_seq OWNED BY public.vod_categories.id;

--
-- Name: vod_home_cache; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.vod_home_cache (
    user_id integer NOT NULL,
    kind text NOT NULL,
    version integer NOT NULL,
    rows jsonb NOT NULL,
    built_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT vod_home_cache_kind_check CHECK ((kind = ANY (ARRAY['movie'::text, 'series'::text, 'all'::text])))
);

--
-- Name: vod_list; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.vod_list (
    user_id integer NOT NULL,
    item_id text NOT NULL,
    kind text NOT NULL,
    added_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT vod_list_kind_check CHECK ((kind = ANY (ARRAY['movie'::text, 'series'::text])))
);

--
-- Name: vod_probe_cache; Type: TABLE; Schema: public; Owner: -
--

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

--
-- Name: vod_progress; Type: TABLE; Schema: public; Owner: -
--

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

--
-- Name: vod_service_meta; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.vod_service_meta (
    user_id integer NOT NULL,
    kind text NOT NULL,
    computed_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: vod_service_titles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.vod_service_titles (
    user_id integer NOT NULL,
    kind text NOT NULL,
    service text NOT NULL,
    dedup_key text NOT NULL,
    added_at timestamp with time zone,
    CONSTRAINT vod_service_titles_kind_check CHECK ((kind = ANY (ARRAY['movie'::text, 'series'::text])))
);

--
-- Name: youtube_favorites; Type: TABLE; Schema: public; Owner: -
--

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

--
-- Name: youtube_favorites_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.youtube_favorites_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: youtube_favorites_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.youtube_favorites_id_seq OWNED BY public.youtube_favorites.id;

--
-- Name: epg_programs_default; Type: TABLE ATTACH; Schema: public; Owner: -
--

ALTER TABLE ONLY public.epg_programs ATTACH PARTITION public.epg_programs_default DEFAULT;

--
-- Name: iptv_channels_default; Type: TABLE ATTACH; Schema: public; Owner: -
--

ALTER TABLE ONLY public.iptv_channels ATTACH PARTITION public.iptv_channels_default DEFAULT;

--
-- Name: ai_match_stats id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_match_stats ALTER COLUMN id SET DEFAULT nextval('public.ai_match_stats_id_seq'::regclass);

--
-- Name: blacklisted_channels id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.blacklisted_channels ALTER COLUMN id SET DEFAULT nextval('public.blacklisted_channels_id_seq'::regclass);

--
-- Name: channel_commercial_profile id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.channel_commercial_profile ALTER COLUMN id SET DEFAULT nextval('public.channel_commercial_profile_id_seq'::regclass);

--
-- Name: channel_favorite_folders id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.channel_favorite_folders ALTER COLUMN id SET DEFAULT nextval('public.channel_favorite_folders_id_seq'::regclass);

--
-- Name: channel_favorites id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.channel_favorites ALTER COLUMN id SET DEFAULT nextval('public.channel_favorites_id_seq'::regclass);

--
-- Name: commercial_ad_creatives id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commercial_ad_creatives ALTER COLUMN id SET DEFAULT nextval('public.commercial_ad_creatives_id_seq'::regclass);

--
-- Name: commercial_fingerprint id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commercial_fingerprint ALTER COLUMN id SET DEFAULT nextval('public.commercial_fingerprint_id_seq'::regclass);

--
-- Name: credentials id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.credentials ALTER COLUMN id SET DEFAULT nextval('public.credentials_id_seq'::regclass);

--
-- Name: epg_matches id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.epg_matches ALTER COLUMN id SET DEFAULT nextval('public.epg_matches_id_seq'::regclass);

--
-- Name: epg_sync_runs id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.epg_sync_runs ALTER COLUMN id SET DEFAULT nextval('public.epg_sync_runs_id_seq'::regclass);

--
-- Name: episode_streams id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.episode_streams ALTER COLUMN id SET DEFAULT nextval('public.episode_streams_id_seq'::regclass);

--
-- Name: episodes id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.episodes ALTER COLUMN id SET DEFAULT nextval('public.episodes_id_seq'::regclass);

--
-- Name: generated_credentials id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.generated_credentials ALTER COLUMN id SET DEFAULT nextval('public.generated_credentials_id_seq'::regclass);

--
-- Name: iptv_channels id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.iptv_channels ALTER COLUMN id SET DEFAULT nextval('public.iptv_channels_id_seq'::regclass);

--
-- Name: iptv_sources id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.iptv_sources ALTER COLUMN id SET DEFAULT nextval('public.iptv_sources_id_seq'::regclass);

--
-- Name: live_events id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.live_events ALTER COLUMN id SET DEFAULT nextval('public.live_events_id_seq'::regclass);

--
-- Name: local_news_stations id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.local_news_stations ALTER COLUMN id SET DEFAULT nextval('public.local_news_stations_id_seq'::regclass);

--
-- Name: metrics_bandwidth id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metrics_bandwidth ALTER COLUMN id SET DEFAULT nextval('public.metrics_bandwidth_id_seq'::regclass);

--
-- Name: metrics_page_views id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metrics_page_views ALTER COLUMN id SET DEFAULT nextval('public.metrics_page_views_id_seq'::regclass);

--
-- Name: metrics_requests id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metrics_requests ALTER COLUMN id SET DEFAULT nextval('public.metrics_requests_id_seq'::regclass);

--
-- Name: metrics_sessions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metrics_sessions ALTER COLUMN id SET DEFAULT nextval('public.metrics_sessions_id_seq'::regclass);

--
-- Name: metrics_streams id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metrics_streams ALTER COLUMN id SET DEFAULT nextval('public.metrics_streams_id_seq'::regclass);

--
-- Name: metrics_system id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metrics_system ALTER COLUMN id SET DEFAULT nextval('public.metrics_system_id_seq'::regclass);

--
-- Name: movie_streams id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.movie_streams ALTER COLUMN id SET DEFAULT nextval('public.movie_streams_id_seq'::regclass);

--
-- Name: movies id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.movies ALTER COLUMN id SET DEFAULT nextval('public.movies_id_seq'::regclass);

--
-- Name: multiview_streams id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.multiview_streams ALTER COLUMN id SET DEFAULT nextval('public.multiview_streams_id_seq'::regclass);

--
-- Name: published_epg id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.published_epg ALTER COLUMN id SET DEFAULT nextval('public.published_epg_id_seq'::regclass);

--
-- Name: schema_migrations id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.schema_migrations ALTER COLUMN id SET DEFAULT nextval('public.schema_migrations_id_seq'::regclass);

--
-- Name: seasons id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.seasons ALTER COLUMN id SET DEFAULT nextval('public.seasons_id_seq'::regclass);

--
-- Name: series id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.series ALTER COLUMN id SET DEFAULT nextval('public.series_id_seq'::regclass);

--
-- Name: series_sources id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.series_sources ALTER COLUMN id SET DEFAULT nextval('public.series_sources_id_seq'::regclass);

--
-- Name: source_refresh_runs id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.source_refresh_runs ALTER COLUMN id SET DEFAULT nextval('public.source_refresh_runs_id_seq'::regclass);

--
-- Name: team_aliases id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_aliases ALTER COLUMN id SET DEFAULT nextval('public.team_aliases_id_seq'::regclass);

--
-- Name: tv_pairings id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tv_pairings ALTER COLUMN id SET DEFAULT nextval('public.tv_pairings_id_seq'::regclass);

--
-- Name: user_epg_sources id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_epg_sources ALTER COLUMN id SET DEFAULT nextval('public.user_epg_sources_id_seq'::regclass);

--
-- Name: user_iptv_preferences id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_iptv_preferences ALTER COLUMN id SET DEFAULT nextval('public.user_iptv_preferences_id_seq'::regclass);

--
-- Name: user_locations id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_locations ALTER COLUMN id SET DEFAULT nextval('public.user_locations_id_seq'::regclass);

--
-- Name: user_sessions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_sessions ALTER COLUMN id SET DEFAULT nextval('public.user_sessions_id_seq'::regclass);

--
-- Name: users id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users ALTER COLUMN id SET DEFAULT nextval('public.users_id_seq'::regclass);

--
-- Name: vod_categories id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vod_categories ALTER COLUMN id SET DEFAULT nextval('public.vod_categories_id_seq'::regclass);

--
-- Name: youtube_favorites id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.youtube_favorites ALTER COLUMN id SET DEFAULT nextval('public.youtube_favorites_id_seq'::regclass);

--
-- Name: ai_llm_cache ai_llm_cache_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_llm_cache
    ADD CONSTRAINT ai_llm_cache_pkey PRIMARY KEY (cache_key);

--
-- Name: ai_match_stats ai_match_stats_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_match_stats
    ADD CONSTRAINT ai_match_stats_pkey PRIMARY KEY (id);

--
-- Name: app_runtime app_runtime_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.app_runtime
    ADD CONSTRAINT app_runtime_pkey PRIMARY KEY (k);

--
-- Name: blacklisted_channels blacklisted_channels_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.blacklisted_channels
    ADD CONSTRAINT blacklisted_channels_pkey PRIMARY KEY (id);

--
-- Name: blacklisted_channels blacklisted_channels_user_id_channel_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.blacklisted_channels
    ADD CONSTRAINT blacklisted_channels_user_id_channel_name_key UNIQUE (user_id, channel_name);

--
-- Name: breaking_events breaking_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.breaking_events
    ADD CONSTRAINT breaking_events_pkey PRIMARY KEY (event_key);

--
-- Name: broadcaster_match_stats broadcaster_match_stats_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.broadcaster_match_stats
    ADD CONSTRAINT broadcaster_match_stats_pkey PRIMARY KEY (broadcaster_code, sport_type, league_name);

--
-- Name: channel_commercial_profile channel_commercial_profile_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.channel_commercial_profile
    ADD CONSTRAINT channel_commercial_profile_pkey PRIMARY KEY (id);

--
-- Name: channel_commercial_profile channel_commercial_profile_user_id_channel_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.channel_commercial_profile
    ADD CONSTRAINT channel_commercial_profile_user_id_channel_id_key UNIQUE (user_id, channel_id);

--
-- Name: channel_favorite_folders channel_favorite_folders_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.channel_favorite_folders
    ADD CONSTRAINT channel_favorite_folders_pkey PRIMARY KEY (id);

--
-- Name: channel_favorites channel_favorites_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.channel_favorites
    ADD CONSTRAINT channel_favorites_pkey PRIMARY KEY (id);

--
-- Name: channel_favorites channel_favorites_user_id_source_id_channel_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.channel_favorites
    ADD CONSTRAINT channel_favorites_user_id_source_id_channel_id_key UNIQUE (user_id, source_id, channel_id);

--
-- Name: channel_feed_tests channel_feed_tests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.channel_feed_tests
    ADD CONSTRAINT channel_feed_tests_pkey PRIMARY KEY (source_id, channel_id);

--
-- Name: channel_search_pending channel_search_pending_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.channel_search_pending
    ADD CONSTRAINT channel_search_pending_pkey PRIMARY KEY (source_id);

--
-- Name: commercial_ad_creatives commercial_ad_creatives_creative_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commercial_ad_creatives
    ADD CONSTRAINT commercial_ad_creatives_creative_key_key UNIQUE (creative_key);

--
-- Name: commercial_ad_creatives commercial_ad_creatives_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commercial_ad_creatives
    ADD CONSTRAINT commercial_ad_creatives_pkey PRIMARY KEY (id);

--
-- Name: commercial_fingerprint commercial_fingerprint_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commercial_fingerprint
    ADD CONSTRAINT commercial_fingerprint_pkey PRIMARY KEY (id);

--
-- Name: credentials credentials_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.credentials
    ADD CONSTRAINT credentials_pkey PRIMARY KEY (id);

--
-- Name: credentials credentials_username_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.credentials
    ADD CONSTRAINT credentials_username_key UNIQUE (username);

--
-- Name: epg_airing_now_meta epg_airing_now_meta_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.epg_airing_now_meta
    ADD CONSTRAINT epg_airing_now_meta_pkey PRIMARY KEY (id);

--
-- Name: epg_channels epg_channels_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.epg_channels
    ADD CONSTRAINT epg_channels_pkey PRIMARY KEY (id, source_id);

--
-- Name: epg_guide_account_feeds epg_guide_account_feeds_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.epg_guide_account_feeds
    ADD CONSTRAINT epg_guide_account_feeds_pkey PRIMARY KEY (user_id, iptv_source_id);

--
-- Name: epg_guide_channels epg_guide_channels_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.epg_guide_channels
    ADD CONSTRAINT epg_guide_channels_pkey PRIMARY KEY (user_id, epg_source_id, epg_channel_id);

--
-- Name: epg_guide_copy_state epg_guide_copy_state_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.epg_guide_copy_state
    ADD CONSTRAINT epg_guide_copy_state_pkey PRIMARY KEY (source_id);

--
-- Name: epg_guide_feed_cache epg_guide_feed_cache_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.epg_guide_feed_cache
    ADD CONSTRAINT epg_guide_feed_cache_pkey PRIMARY KEY (user_id, iptv_source_id);

--
-- Name: epg_guide_link_state epg_guide_link_state_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.epg_guide_link_state
    ADD CONSTRAINT epg_guide_link_state_pkey PRIMARY KEY (user_id);

--
-- Name: epg_guide_links epg_guide_links_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.epg_guide_links
    ADD CONSTRAINT epg_guide_links_pkey PRIMARY KEY (user_id, epg_source_id, epg_channel_id, iptv_source_id, iptv_channel_id);

--
-- Name: epg_guide_programs_meta epg_guide_programs_meta_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.epg_guide_programs_meta
    ADD CONSTRAINT epg_guide_programs_meta_pkey PRIMARY KEY (id);

--
-- Name: epg_guide_programs epg_guide_programs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.epg_guide_programs
    ADD CONSTRAINT epg_guide_programs_pkey PRIMARY KEY (source_id, channel_id, start_time);

--
-- Name: epg_matches epg_matches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.epg_matches
    ADD CONSTRAINT epg_matches_pkey PRIMARY KEY (id);

--
-- Name: epg_matches epg_matches_session_id_iptv_channel_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.epg_matches
    ADD CONSTRAINT epg_matches_session_id_iptv_channel_id_key UNIQUE (session_id, iptv_channel_id);

--
-- Name: epg_programs epg_programs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.epg_programs
    ADD CONSTRAINT epg_programs_pkey PRIMARY KEY (id, source_id);

--
-- Name: epg_programs_default epg_programs_default_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.epg_programs_default
    ADD CONSTRAINT epg_programs_default_pkey PRIMARY KEY (id, source_id);

--
-- Name: epg_source_state epg_source_state_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.epg_source_state
    ADD CONSTRAINT epg_source_state_pkey PRIMARY KEY (url);

--
-- Name: epg_sources epg_sources_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.epg_sources
    ADD CONSTRAINT epg_sources_pkey PRIMARY KEY (id);

--
-- Name: epg_sync_runs epg_sync_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.epg_sync_runs
    ADD CONSTRAINT epg_sync_runs_pkey PRIMARY KEY (id);

--
-- Name: episode_streams episode_streams_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.episode_streams
    ADD CONSTRAINT episode_streams_pkey PRIMARY KEY (id);

--
-- Name: episode_streams episode_streams_source_id_provider_episode_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.episode_streams
    ADD CONSTRAINT episode_streams_source_id_provider_episode_id_key UNIQUE (source_id, provider_episode_id);

--
-- Name: episodes episodes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.episodes
    ADD CONSTRAINT episodes_pkey PRIMARY KEY (id);

--
-- Name: episodes episodes_season_id_episode_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.episodes
    ADD CONSTRAINT episodes_season_id_episode_number_key UNIQUE (season_id, episode_number);

--
-- Name: event_listings_settings event_listings_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_listings_settings
    ADD CONSTRAINT event_listings_settings_pkey PRIMARY KEY (user_id);

--
-- Name: generated_credentials generated_credentials_credential_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.generated_credentials
    ADD CONSTRAINT generated_credentials_credential_id_key UNIQUE (credential_id);

--
-- Name: generated_credentials generated_credentials_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.generated_credentials
    ADD CONSTRAINT generated_credentials_pkey PRIMARY KEY (id);

--
-- Name: generated_credentials generated_credentials_username_password_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.generated_credentials
    ADD CONSTRAINT generated_credentials_username_password_key UNIQUE (username, password);

--
-- Name: iptv_channel_names iptv_channel_names_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.iptv_channel_names
    ADD CONSTRAINT iptv_channel_names_pkey PRIMARY KEY (user_id, name);

--
-- Name: iptv_channels iptv_channels_channel_source_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.iptv_channels
    ADD CONSTRAINT iptv_channels_channel_source_unique UNIQUE (channel_id, source_id);

--
-- Name: iptv_channels_default iptv_channels_default_channel_id_source_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.iptv_channels_default
    ADD CONSTRAINT iptv_channels_default_channel_id_source_id_key UNIQUE (channel_id, source_id);

--
-- Name: iptv_channels iptv_channels_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.iptv_channels
    ADD CONSTRAINT iptv_channels_pkey PRIMARY KEY (id, source_id);

--
-- Name: iptv_channels_default iptv_channels_default_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.iptv_channels_default
    ADD CONSTRAINT iptv_channels_default_pkey PRIMARY KEY (id, source_id);

--
-- Name: iptv_channels_search iptv_channels_search_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.iptv_channels_search
    ADD CONSTRAINT iptv_channels_search_pkey PRIMARY KEY (source_id, channel_id);

--
-- Name: iptv_source_categories iptv_source_categories_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.iptv_source_categories
    ADD CONSTRAINT iptv_source_categories_pkey PRIMARY KEY (source_id, category);

--
-- Name: iptv_sources iptv_sources_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.iptv_sources
    ADD CONSTRAINT iptv_sources_pkey PRIMARY KEY (id);

--
-- Name: live_events live_events_event_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.live_events
    ADD CONSTRAINT live_events_event_id_key UNIQUE (event_id);

--
-- Name: live_events live_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.live_events
    ADD CONSTRAINT live_events_pkey PRIMARY KEY (id);

--
-- Name: local_news_stations local_news_stations_call_sign_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.local_news_stations
    ADD CONSTRAINT local_news_stations_call_sign_key UNIQUE (call_sign);

--
-- Name: local_news_stations local_news_stations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.local_news_stations
    ADD CONSTRAINT local_news_stations_pkey PRIMARY KEY (id);

--
-- Name: metrics_bandwidth metrics_bandwidth_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metrics_bandwidth
    ADD CONSTRAINT metrics_bandwidth_pkey PRIMARY KEY (id);

--
-- Name: metrics_page_views metrics_page_views_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metrics_page_views
    ADD CONSTRAINT metrics_page_views_pkey PRIMARY KEY (id);

--
-- Name: metrics_requests metrics_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metrics_requests
    ADD CONSTRAINT metrics_requests_pkey PRIMARY KEY (id);

--
-- Name: metrics_sessions metrics_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metrics_sessions
    ADD CONSTRAINT metrics_sessions_pkey PRIMARY KEY (id);

--
-- Name: metrics_streams metrics_streams_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metrics_streams
    ADD CONSTRAINT metrics_streams_pkey PRIMARY KEY (id);

--
-- Name: metrics_streams metrics_streams_stream_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metrics_streams
    ADD CONSTRAINT metrics_streams_stream_key_key UNIQUE (stream_key);

--
-- Name: metrics_system metrics_system_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metrics_system
    ADD CONSTRAINT metrics_system_pkey PRIMARY KEY (id);

--
-- Name: movie_streams movie_streams_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.movie_streams
    ADD CONSTRAINT movie_streams_pkey PRIMARY KEY (id);

--
-- Name: movie_streams movie_streams_source_id_provider_stream_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.movie_streams
    ADD CONSTRAINT movie_streams_source_id_provider_stream_id_key UNIQUE (source_id, provider_stream_id);

--
-- Name: movies movies_imdb_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.movies
    ADD CONSTRAINT movies_imdb_id_key UNIQUE (imdb_id);

--
-- Name: movies movies_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.movies
    ADD CONSTRAINT movies_pkey PRIMARY KEY (id);

--
-- Name: movies movies_title_norm_year_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.movies
    ADD CONSTRAINT movies_title_norm_year_key UNIQUE (title_norm, year);

--
-- Name: movies movies_tmdb_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.movies
    ADD CONSTRAINT movies_tmdb_id_key UNIQUE (tmdb_id);

--
-- Name: multiview_streams multiview_streams_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.multiview_streams
    ADD CONSTRAINT multiview_streams_pkey PRIMARY KEY (id);

--
-- Name: multiview_streams multiview_streams_user_id_channel_id_source_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.multiview_streams
    ADD CONSTRAINT multiview_streams_user_id_channel_id_source_id_key UNIQUE (user_id, channel_id, source_id);

--
-- Name: published_epg published_epg_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.published_epg
    ADD CONSTRAINT published_epg_pkey PRIMARY KEY (id);

--
-- Name: schema_migrations schema_migrations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.schema_migrations
    ADD CONSTRAINT schema_migrations_pkey PRIMARY KEY (id);

--
-- Name: schema_migrations schema_migrations_version_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.schema_migrations
    ADD CONSTRAINT schema_migrations_version_key UNIQUE (version);

--
-- Name: seasons seasons_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.seasons
    ADD CONSTRAINT seasons_pkey PRIMARY KEY (id);

--
-- Name: seasons seasons_series_id_season_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.seasons
    ADD CONSTRAINT seasons_series_id_season_number_key UNIQUE (series_id, season_number);

--
-- Name: series series_imdb_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.series
    ADD CONSTRAINT series_imdb_id_key UNIQUE (imdb_id);

--
-- Name: series series_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.series
    ADD CONSTRAINT series_pkey PRIMARY KEY (id);

--
-- Name: series_sources series_sources_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.series_sources
    ADD CONSTRAINT series_sources_pkey PRIMARY KEY (id);

--
-- Name: series_sources series_sources_source_id_provider_series_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.series_sources
    ADD CONSTRAINT series_sources_source_id_provider_series_id_key UNIQUE (source_id, provider_series_id);

--
-- Name: series series_title_norm_year_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.series
    ADD CONSTRAINT series_title_norm_year_key UNIQUE (title_norm, year);

--
-- Name: series series_tmdb_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.series
    ADD CONSTRAINT series_tmdb_id_key UNIQUE (tmdb_id);

--
-- Name: social_feed_posts social_feed_posts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_feed_posts
    ADD CONSTRAINT social_feed_posts_pkey PRIMARY KEY (post_id);

--
-- Name: source_content_stats source_content_stats_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.source_content_stats
    ADD CONSTRAINT source_content_stats_pkey PRIMARY KEY (source_id);

--
-- Name: source_refresh_runs source_refresh_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.source_refresh_runs
    ADD CONSTRAINT source_refresh_runs_pkey PRIMARY KEY (id);

--
-- Name: source_stream_tests source_stream_tests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.source_stream_tests
    ADD CONSTRAINT source_stream_tests_pkey PRIMARY KEY (source_id);

--
-- Name: source_sweep_tries source_sweep_tries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.source_sweep_tries
    ADD CONSTRAINT source_sweep_tries_pkey PRIMARY KEY (source_id);

--
-- Name: team_aliases team_aliases_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_aliases
    ADD CONSTRAINT team_aliases_pkey PRIMARY KEY (id);

--
-- Name: tv_pairings tv_pairings_pair_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tv_pairings
    ADD CONSTRAINT tv_pairings_pair_id_key UNIQUE (pair_id);

--
-- Name: tv_pairings tv_pairings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tv_pairings
    ADD CONSTRAINT tv_pairings_pkey PRIMARY KEY (id);

--
-- Name: user_epg_sources user_epg_sources_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_epg_sources
    ADD CONSTRAINT user_epg_sources_pkey PRIMARY KEY (id);

--
-- Name: user_epg_sources user_epg_sources_user_url_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_epg_sources
    ADD CONSTRAINT user_epg_sources_user_url_unique UNIQUE (user_id, url);

--
-- Name: user_iptv_preferences user_iptv_preferences_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_iptv_preferences
    ADD CONSTRAINT user_iptv_preferences_pkey PRIMARY KEY (id);

--
-- Name: user_iptv_preferences user_iptv_preferences_user_id_source_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_iptv_preferences
    ADD CONSTRAINT user_iptv_preferences_user_id_source_id_key UNIQUE (user_id, source_id);

--
-- Name: user_locations user_locations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_locations
    ADD CONSTRAINT user_locations_pkey PRIMARY KEY (id);

--
-- Name: user_locations user_locations_user_id_city_state_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_locations
    ADD CONSTRAINT user_locations_user_id_city_state_key UNIQUE (user_id, city, state);

--
-- Name: user_sessions user_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_sessions
    ADD CONSTRAINT user_sessions_pkey PRIMARY KEY (id);

--
-- Name: user_sessions user_sessions_session_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_sessions
    ADD CONSTRAINT user_sessions_session_id_key UNIQUE (session_id);

--
-- Name: user_sessions user_sessions_token_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_sessions
    ADD CONSTRAINT user_sessions_token_key UNIQUE (token);

--
-- Name: users users_email_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_email_key UNIQUE (email);

--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);

--
-- Name: users users_username_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_username_key UNIQUE (username);

--
-- Name: vod_catalog_meta vod_catalog_meta_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vod_catalog_meta
    ADD CONSTRAINT vod_catalog_meta_pkey PRIMARY KEY (user_id, kind);

--
-- Name: vod_catalog_movies vod_catalog_movies_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vod_catalog_movies
    ADD CONSTRAINT vod_catalog_movies_pkey PRIMARY KEY (user_id, dedup_key);

--
-- Name: vod_catalog_series vod_catalog_series_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vod_catalog_series
    ADD CONSTRAINT vod_catalog_series_pkey PRIMARY KEY (user_id, dedup_key);

--
-- Name: vod_categories vod_categories_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vod_categories
    ADD CONSTRAINT vod_categories_pkey PRIMARY KEY (id);

--
-- Name: vod_categories vod_categories_source_id_kind_provider_category_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vod_categories
    ADD CONSTRAINT vod_categories_source_id_kind_provider_category_id_key UNIQUE (source_id, kind, provider_category_id);

--
-- Name: vod_home_cache vod_home_cache_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vod_home_cache
    ADD CONSTRAINT vod_home_cache_pkey PRIMARY KEY (user_id, kind);

--
-- Name: vod_list vod_list_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vod_list
    ADD CONSTRAINT vod_list_pkey PRIMARY KEY (user_id, item_id);

--
-- Name: vod_probe_cache vod_probe_cache_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vod_probe_cache
    ADD CONSTRAINT vod_probe_cache_pkey PRIMARY KEY (url_hash);

--
-- Name: vod_progress vod_progress_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vod_progress
    ADD CONSTRAINT vod_progress_pkey PRIMARY KEY (user_id, item_id);

--
-- Name: vod_service_meta vod_service_meta_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vod_service_meta
    ADD CONSTRAINT vod_service_meta_pkey PRIMARY KEY (user_id, kind);

--
-- Name: vod_service_titles vod_service_titles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vod_service_titles
    ADD CONSTRAINT vod_service_titles_pkey PRIMARY KEY (user_id, kind, service, dedup_key);

--
-- Name: youtube_favorites youtube_favorites_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.youtube_favorites
    ADD CONSTRAINT youtube_favorites_pkey PRIMARY KEY (id);

--
-- Name: youtube_favorites youtube_favorites_user_id_channel_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.youtube_favorites
    ADD CONSTRAINT youtube_favorites_user_id_channel_id_key UNIQUE (user_id, channel_id);

--
-- Name: channel_feed_tests_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX channel_feed_tests_status_idx ON public.channel_feed_tests USING btree (status);

--
-- Name: idx_epg_programs_channel_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_epg_programs_channel_id ON ONLY public.epg_programs USING btree (channel_id);

--
-- Name: epg_programs_default_channel_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX epg_programs_default_channel_id_idx ON public.epg_programs_default USING btree (channel_id);

--
-- Name: idx_epg_programs_time_range; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_epg_programs_time_range ON ONLY public.epg_programs USING btree (channel_id, start_time, stop_time);

--
-- Name: epg_programs_default_channel_id_start_time_stop_time_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX epg_programs_default_channel_id_start_time_stop_time_idx ON public.epg_programs_default USING btree (channel_id, start_time, stop_time);

--
-- Name: idx_epg_programs_channel_time; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_epg_programs_channel_time ON ONLY public.epg_programs USING btree (channel_id, start_time DESC, stop_time DESC);

--
-- Name: epg_programs_default_channel_id_start_time_stop_time_idx1; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX epg_programs_default_channel_id_start_time_stop_time_idx1 ON public.epg_programs_default USING btree (channel_id, start_time DESC, stop_time DESC);

--
-- Name: idx_epg_programs_source_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_epg_programs_source_id ON ONLY public.epg_programs USING btree (source_id);

--
-- Name: epg_programs_default_source_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX epg_programs_default_source_id_idx ON public.epg_programs_default USING btree (source_id);

--
-- Name: idx_epg_programs_start_time; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_epg_programs_start_time ON ONLY public.epg_programs USING btree (start_time);

--
-- Name: epg_programs_default_start_time_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX epg_programs_default_start_time_idx ON public.epg_programs_default USING btree (start_time);

--
-- Name: idx_epg_programs_stop_time; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_epg_programs_stop_time ON ONLY public.epg_programs USING btree (stop_time);

--
-- Name: epg_programs_default_stop_time_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX epg_programs_default_stop_time_idx ON public.epg_programs_default USING btree (stop_time);

--
-- Name: idx_ad_creatives_last_seen; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ad_creatives_last_seen ON public.commercial_ad_creatives USING btree (last_seen DESC);

--
-- Name: idx_ad_fingerprints_creative; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ad_fingerprints_creative ON public.commercial_ad_fingerprints USING btree (creative_id);

--
-- Name: idx_ad_fingerprints_hcode; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ad_fingerprints_hcode ON public.commercial_ad_fingerprints USING btree (hcode);

--
-- Name: idx_ai_llm_cache_ns_exp; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ai_llm_cache_ns_exp ON public.ai_llm_cache USING btree (namespace, expires_at);

--
-- Name: idx_ai_match_stats_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ai_match_stats_created ON public.ai_match_stats USING btree (created_at DESC);

--
-- Name: idx_ai_match_stats_feature; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ai_match_stats_feature ON public.ai_match_stats USING btree (feature, created_at DESC);

--
-- Name: idx_blacklisted_channels_channel_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_blacklisted_channels_channel_name ON public.blacklisted_channels USING btree (channel_name);

--
-- Name: idx_blacklisted_channels_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_blacklisted_channels_user_id ON public.blacklisted_channels USING btree (user_id);

--
-- Name: idx_breaking_events_active; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_breaking_events_active ON public.breaking_events USING btree (expires_at DESC, last_seen DESC);

--
-- Name: idx_broadcaster_stats_fail; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_broadcaster_stats_fail ON public.broadcaster_match_stats USING btree (fail_count DESC) WHERE (fail_count > 0);

--
-- Name: idx_broadcaster_stats_last_seen; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_broadcaster_stats_last_seen ON public.broadcaster_match_stats USING btree (last_seen DESC);

--
-- Name: idx_channel_favorite_folders_user_position; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_channel_favorite_folders_user_position ON public.channel_favorite_folders USING btree (user_id, "position");

--
-- Name: idx_channel_favorites_user_folder; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_channel_favorites_user_folder ON public.channel_favorites USING btree (user_id, folder_id, folder_position);

--
-- Name: idx_channel_favorites_user_last_played; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_channel_favorites_user_last_played ON public.channel_favorites USING btree (user_id, last_played_at DESC NULLS LAST);

--
-- Name: idx_channel_favorites_user_position; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_channel_favorites_user_position ON public.channel_favorites USING btree (user_id, "position");

--
-- Name: idx_commercial_fingerprint_user_captured; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_commercial_fingerprint_user_captured ON public.commercial_fingerprint USING btree (user_id, captured_at DESC);

--
-- Name: idx_commercial_fingerprint_user_channel; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_commercial_fingerprint_user_channel ON public.commercial_fingerprint USING btree (user_id, channel_id);

--
-- Name: idx_commercial_profile_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_commercial_profile_user ON public.channel_commercial_profile USING btree (user_id);

--
-- Name: idx_credentials_session_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_credentials_session_id ON public.credentials USING btree (session_id);

--
-- Name: idx_credentials_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_credentials_status ON public.credentials USING btree (status);

--
-- Name: idx_credentials_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_credentials_user_id ON public.credentials USING btree (user_id);

--
-- Name: idx_credentials_username; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_credentials_username ON public.credentials USING btree (username);

--
-- Name: idx_epg_airing_now_channel; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_epg_airing_now_channel ON public.epg_airing_now USING btree (channel_id, start_time DESC);

--
-- Name: idx_epg_channels_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_epg_channels_name ON public.epg_channels USING btree (name);

--
-- Name: idx_epg_channels_name_lower; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_epg_channels_name_lower ON public.epg_channels USING btree (lower(name));

--
-- Name: idx_epg_channels_name_trgm; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_epg_channels_name_trgm ON public.epg_channels USING gin (name public.gin_trgm_ops);

--
-- Name: idx_epg_channels_source_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_epg_channels_source_id ON public.epg_channels USING btree (source_id);

--
-- Name: idx_epg_guide_links_channel; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_epg_guide_links_channel ON public.epg_guide_links USING btree (epg_source_id, epg_channel_id);

--
-- Name: idx_epg_guide_programs_time; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_epg_guide_programs_time ON public.epg_guide_programs USING btree (start_time);

--
-- Name: idx_epg_matches_epg_channel_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_epg_matches_epg_channel_id ON public.epg_matches USING btree (epg_channel_id);

--
-- Name: idx_epg_matches_iptv_channel_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_epg_matches_iptv_channel_id ON public.epg_matches USING btree (iptv_channel_id);

--
-- Name: idx_epg_matches_session_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_epg_matches_session_id ON public.epg_matches USING btree (session_id);

--
-- Name: idx_epg_matches_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_epg_matches_user_id ON public.epg_matches USING btree (user_id);

--
-- Name: idx_epg_sources_owner_iptv_source_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_epg_sources_owner_iptv_source_id ON public.epg_sources USING btree (owner_iptv_source_id) WHERE (owner_iptv_source_id IS NOT NULL);

--
-- Name: idx_epg_sync_runs_started; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_epg_sync_runs_started ON public.epg_sync_runs USING btree (started_at DESC);

--
-- Name: idx_episode_streams_episode_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_episode_streams_episode_id ON public.episode_streams USING btree (episode_id) WHERE (episode_id IS NOT NULL);

--
-- Name: idx_episode_streams_series_source; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_episode_streams_series_source ON public.episode_streams USING btree (series_source_id, provider_season, provider_episode_num);

--
-- Name: idx_episodes_season_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_episodes_season_id ON public.episodes USING btree (season_id, episode_number);

--
-- Name: idx_generated_creds_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_generated_creds_user ON public.generated_credentials USING btree (user_id);

--
-- Name: idx_generated_creds_username; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_generated_creds_username ON public.generated_credentials USING btree (username);

--
-- Name: idx_iptv_channel_names_name_trgm; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_iptv_channel_names_name_trgm ON public.iptv_channel_names USING gin (name public.gin_trgm_ops);

--
-- Name: idx_iptv_channels_name_btree; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_iptv_channels_name_btree ON ONLY public.iptv_channels USING btree (name);

--
-- Name: idx_iptv_channels_name_trgm; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_iptv_channels_name_trgm ON ONLY public.iptv_channels USING gin (name public.gin_trgm_ops);

--
-- Name: idx_iptv_channels_search_name_trgm; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_iptv_channels_search_name_trgm ON public.iptv_channels_search USING gin (name public.gin_trgm_ops);

--
-- Name: idx_iptv_channels_search_user_group_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_iptv_channels_search_user_group_name ON public.iptv_channels_search USING btree (user_id, group_title, name) WHERE (octet_length(name) <= 2000);

--
-- Name: idx_iptv_channels_search_user_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_iptv_channels_search_user_name ON public.iptv_channels_search USING btree (user_id, name) WHERE (octet_length(name) <= 2000);

--
-- Name: idx_iptv_channels_search_user_tvg; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_iptv_channels_search_user_tvg ON public.iptv_channels_search USING btree (user_id, tvg_id) WHERE (tvg_id IS NOT NULL);

--
-- Name: idx_iptv_channels_source_id_category; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_iptv_channels_source_id_category ON ONLY public.iptv_channels USING btree (source_id, category) WHERE ((category IS NOT NULL) AND ((category)::text <> ''::text));

--
-- Name: idx_iptv_channels_source_id_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_iptv_channels_source_id_name ON ONLY public.iptv_channels USING btree (source_id, name);

--
-- Name: idx_iptv_channels_tvg_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_iptv_channels_tvg_id ON ONLY public.iptv_channels USING btree (tvg_id);

--
-- Name: idx_iptv_sources_failure_count; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_iptv_sources_failure_count ON public.iptv_sources USING btree (failure_count);

--
-- Name: idx_iptv_sources_refresh_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_iptv_sources_refresh_status ON public.iptv_sources USING btree (last_refresh_status);

--
-- Name: idx_iptv_sources_session_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_iptv_sources_session_id ON public.iptv_sources USING btree (session_id);

--
-- Name: idx_iptv_sources_session_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_iptv_sources_session_user ON public.iptv_sources USING btree (session_id, user_id);

--
-- Name: idx_iptv_sources_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_iptv_sources_type ON public.iptv_sources USING btree (type);

--
-- Name: idx_iptv_sources_unique_m3u; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_iptv_sources_unique_m3u ON public.iptv_sources USING btree (user_id, url) WHERE ((type)::text = 'm3u'::text);

--
-- Name: idx_iptv_sources_unique_stalker; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_iptv_sources_unique_stalker ON public.iptv_sources USING btree (user_id, url, mac_address) WHERE (((type)::text = 'stalker'::text) AND (mac_address IS NOT NULL));

--
-- Name: idx_iptv_sources_unique_xtream; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_iptv_sources_unique_xtream ON public.iptv_sources USING btree (user_id, url, username) WHERE (((type)::text = 'xtream'::text) AND (username IS NOT NULL) AND ((username)::text <> ''::text));

--
-- Name: idx_iptv_sources_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_iptv_sources_user_id ON public.iptv_sources USING btree (user_id);

--
-- Name: idx_live_events_canonical_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_live_events_canonical_id ON public.live_events USING btree (canonical_id) WHERE (canonical_id IS NOT NULL);

--
-- Name: idx_live_events_end; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_live_events_end ON public.live_events USING btree (event_end);

--
-- Name: idx_live_events_is_live; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_live_events_is_live ON public.live_events USING btree (is_live) WHERE (is_live = true);

--
-- Name: idx_live_events_sport_live; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_live_events_sport_live ON public.live_events USING btree (sport_type, is_live) WHERE (is_live = true);

--
-- Name: idx_live_events_sport_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_live_events_sport_type ON public.live_events USING btree (sport_type);

--
-- Name: idx_live_events_start; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_live_events_start ON public.live_events USING btree (event_start);

--
-- Name: idx_live_events_times; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_live_events_times ON public.live_events USING btree (event_start, event_end);

--
-- Name: idx_local_news_stations_city; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_local_news_stations_city ON public.local_news_stations USING btree (lower((city)::text));

--
-- Name: idx_local_news_stations_state; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_local_news_stations_state ON public.local_news_stations USING btree (state_abbrev);

--
-- Name: idx_metrics_bandwidth_timestamp; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_metrics_bandwidth_timestamp ON public.metrics_bandwidth USING btree ("timestamp");

--
-- Name: idx_metrics_page_views_page; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_metrics_page_views_page ON public.metrics_page_views USING btree (page);

--
-- Name: idx_metrics_page_views_session_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_metrics_page_views_session_id ON public.metrics_page_views USING btree (session_id);

--
-- Name: idx_metrics_page_views_timestamp; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_metrics_page_views_timestamp ON public.metrics_page_views USING btree ("timestamp");

--
-- Name: idx_metrics_requests_timestamp; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_metrics_requests_timestamp ON public.metrics_requests USING btree ("timestamp");

--
-- Name: idx_metrics_sessions_is_active; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_metrics_sessions_is_active ON public.metrics_sessions USING btree (is_active);

--
-- Name: idx_metrics_sessions_last_seen; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_metrics_sessions_last_seen ON public.metrics_sessions USING btree (last_seen);

--
-- Name: idx_metrics_sessions_session_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_metrics_sessions_session_id ON public.metrics_sessions USING btree (session_id);

--
-- Name: idx_metrics_sessions_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_metrics_sessions_user_id ON public.metrics_sessions USING btree (user_id);

--
-- Name: idx_metrics_streams_end_time; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_metrics_streams_end_time ON public.metrics_streams USING btree (end_time);

--
-- Name: idx_metrics_streams_start_time; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_metrics_streams_start_time ON public.metrics_streams USING btree (start_time);

--
-- Name: idx_metrics_streams_stream_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_metrics_streams_stream_type ON public.metrics_streams USING btree (stream_type);

--
-- Name: idx_metrics_streams_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_metrics_streams_user_id ON public.metrics_streams USING btree (user_id);

--
-- Name: idx_metrics_system_timestamp; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_metrics_system_timestamp ON public.metrics_system USING btree ("timestamp");

--
-- Name: idx_movie_streams_added_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_movie_streams_added_at ON public.movie_streams USING btree (added_at DESC NULLS LAST);

--
-- Name: idx_movie_streams_added_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_movie_streams_added_id ON public.movie_streams USING btree (added_at DESC NULLS LAST, id DESC);

--
-- Name: idx_movie_streams_movie_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_movie_streams_movie_id ON public.movie_streams USING btree (movie_id) WHERE (movie_id IS NOT NULL);

--
-- Name: idx_movie_streams_name_key; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_movie_streams_name_key ON public.movie_streams USING btree (md5(lower(TRIM(BOTH FROM provider_name)))) WHERE (movie_id IS NULL);

--
-- Name: idx_movie_streams_provider_name_norm; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_movie_streams_provider_name_norm ON public.movie_streams USING btree (lower(regexp_replace(provider_name, '[^a-zA-Z0-9]+'::text, ''::text, 'g'::text)) text_pattern_ops) WHERE (movie_id IS NULL);

--
-- Name: idx_movie_streams_provider_name_trgm; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_movie_streams_provider_name_trgm ON public.movie_streams USING gin (provider_name public.gin_trgm_ops);

--
-- Name: idx_movie_streams_source_added; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_movie_streams_source_added ON public.movie_streams USING btree (source_id, added_at DESC NULLS LAST, id DESC);

--
-- Name: idx_movie_streams_source_category; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_movie_streams_source_category ON public.movie_streams USING btree (source_id, provider_category_id);

--
-- Name: idx_movie_streams_source_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_movie_streams_source_id ON public.movie_streams USING btree (source_id);

--
-- Name: idx_movie_streams_source_movieid; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_movie_streams_source_movieid ON public.movie_streams USING btree (source_id, movie_id) WHERE (movie_id IS NOT NULL);

--
-- Name: idx_movie_streams_to_enrich; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_movie_streams_to_enrich ON public.movie_streams USING btree (id DESC) WHERE ((movie_id IS NULL) AND (enrich_failed_at IS NULL));

--
-- Name: idx_movie_streams_unenriched; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_movie_streams_unenriched ON public.movie_streams USING btree (source_id) WHERE (movie_id IS NULL);

--
-- Name: idx_movie_streams_unenriched_updated; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_movie_streams_unenriched_updated ON public.movie_streams USING btree (updated_at DESC NULLS LAST) WHERE (movie_id IS NULL);

--
-- Name: idx_movies_enriched_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_movies_enriched_at ON public.movies USING btree (enriched_at NULLS FIRST);

--
-- Name: idx_movies_genres_gin; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_movies_genres_gin ON public.movies USING gin (genres);

--
-- Name: idx_movies_title_trgm; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_movies_title_trgm ON public.movies USING gin (title public.gin_trgm_ops);

--
-- Name: idx_multiview_streams_added_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_multiview_streams_added_at ON public.multiview_streams USING btree (added_at);

--
-- Name: idx_multiview_streams_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_multiview_streams_user_id ON public.multiview_streams USING btree (user_id);

--
-- Name: idx_published_epg_channel; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_published_epg_channel ON public.published_epg USING btree (credential_id, iptv_channel_id, start_time);

--
-- Name: idx_published_epg_credential; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_published_epg_credential ON public.published_epg USING btree (credential_id, start_time);

--
-- Name: idx_published_epg_time_range; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_published_epg_time_range ON public.published_epg USING btree (start_time, stop_time);

--
-- Name: idx_published_epg_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_published_epg_user ON public.published_epg USING btree (user_id);

--
-- Name: idx_seasons_series_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_seasons_series_id ON public.seasons USING btree (series_id, season_number);

--
-- Name: idx_series_enriched_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_series_enriched_at ON public.series USING btree (enriched_at NULLS FIRST);

--
-- Name: idx_series_genres_gin; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_series_genres_gin ON public.series USING gin (genres);

--
-- Name: idx_series_sources_name_key; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_series_sources_name_key ON public.series_sources USING btree (md5(lower(TRIM(BOTH FROM provider_name)))) WHERE (series_id IS NULL);

--
-- Name: idx_series_sources_provider_name_norm; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_series_sources_provider_name_norm ON public.series_sources USING btree (lower(regexp_replace(provider_name, '[^a-zA-Z0-9]+'::text, ''::text, 'g'::text)) text_pattern_ops) WHERE (series_id IS NULL);

--
-- Name: idx_series_sources_provider_name_trgm; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_series_sources_provider_name_trgm ON public.series_sources USING gin (provider_name public.gin_trgm_ops);

--
-- Name: idx_series_sources_series_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_series_sources_series_id ON public.series_sources USING btree (series_id) WHERE (series_id IS NOT NULL);

--
-- Name: idx_series_sources_source_category; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_series_sources_source_category ON public.series_sources USING btree (source_id, provider_category_id);

--
-- Name: idx_series_sources_source_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_series_sources_source_id ON public.series_sources USING btree (source_id);

--
-- Name: idx_series_sources_source_recency; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_series_sources_source_recency ON public.series_sources USING btree (source_id, updated_at DESC NULLS LAST, id DESC);

--
-- Name: idx_series_sources_to_enrich; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_series_sources_to_enrich ON public.series_sources USING btree (id DESC) WHERE ((series_id IS NULL) AND (enrich_failed_at IS NULL));

--
-- Name: idx_series_sources_unenriched; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_series_sources_unenriched ON public.series_sources USING btree (source_id) WHERE (series_id IS NULL);

--
-- Name: idx_series_sources_updated_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_series_sources_updated_id ON public.series_sources USING btree (updated_at DESC NULLS LAST, id DESC);

--
-- Name: idx_series_title_trgm; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_series_title_trgm ON public.series USING gin (title public.gin_trgm_ops);

--
-- Name: idx_social_feed_ingested; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_social_feed_ingested ON public.social_feed_posts USING btree (ingested_at);

--
-- Name: idx_social_feed_tag_posted; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_social_feed_tag_posted ON public.social_feed_posts USING btree (tag, posted_at DESC NULLS LAST);

--
-- Name: idx_source_refresh_runs_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_source_refresh_runs_user ON public.source_refresh_runs USING btree (user_id, started_at DESC);

--
-- Name: idx_team_aliases_league_canonical; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_team_aliases_league_canonical ON public.team_aliases USING btree (league, lower((canonical_name)::text));

--
-- Name: idx_team_aliases_league_display; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_team_aliases_league_display ON public.team_aliases USING btree (league, lower((display_name)::text));

--
-- Name: idx_team_aliases_league_espn; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_team_aliases_league_espn ON public.team_aliases USING btree (league, espn_team_id);

--
-- Name: idx_tv_pairings_code; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_tv_pairings_code ON public.tv_pairings USING btree (code) WHERE ((status)::text = 'pending'::text);

--
-- Name: idx_user_epg_sources_enabled; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_epg_sources_enabled ON public.user_epg_sources USING btree (enabled);

--
-- Name: idx_user_epg_sources_session_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_epg_sources_session_id ON public.user_epg_sources USING btree (session_id);

--
-- Name: idx_user_epg_sources_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_epg_sources_user_id ON public.user_epg_sources USING btree (user_id);

--
-- Name: idx_user_iptv_prefs_priority; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_iptv_prefs_priority ON public.user_iptv_preferences USING btree (user_id, priority);

--
-- Name: idx_user_iptv_prefs_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_iptv_prefs_user ON public.user_iptv_preferences USING btree (user_id);

--
-- Name: idx_user_locations_is_current; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_locations_is_current ON public.user_locations USING btree (is_current);

--
-- Name: idx_user_locations_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_locations_user_id ON public.user_locations USING btree (user_id);

--
-- Name: idx_user_sessions_expires_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_sessions_expires_at ON public.user_sessions USING btree (expires_at);

--
-- Name: idx_user_sessions_session_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_sessions_session_id ON public.user_sessions USING btree (session_id);

--
-- Name: idx_user_sessions_token; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_sessions_token ON public.user_sessions USING btree (token);

--
-- Name: idx_user_sessions_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_sessions_user_id ON public.user_sessions USING btree (user_id);

--
-- Name: idx_users_email; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_users_email ON public.users USING btree (email);

--
-- Name: idx_users_username; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_users_username ON public.users USING btree (username);

--
-- Name: idx_vod_catalog_movies_genres; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_vod_catalog_movies_genres ON public.vod_catalog_movies USING gin (genres);

--
-- Name: idx_vod_catalog_movies_popular; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_vod_catalog_movies_popular ON public.vod_catalog_movies USING btree (user_id, source_count DESC, dedup_key DESC);

--
-- Name: idx_vod_catalog_movies_rating; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_vod_catalog_movies_rating ON public.vod_catalog_movies USING btree (user_id, rating DESC NULLS LAST, dedup_key DESC);

--
-- Name: idx_vod_catalog_movies_recent; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_vod_catalog_movies_recent ON public.vod_catalog_movies USING btree (user_id, max_added_at DESC NULLS LAST, dedup_key DESC);

--
-- Name: idx_vod_catalog_movies_source_ids; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_vod_catalog_movies_source_ids ON public.vod_catalog_movies USING gin (source_ids);

--
-- Name: idx_vod_catalog_movies_title; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_vod_catalog_movies_title ON public.vod_catalog_movies USING btree (user_id, lower(title), dedup_key);

--
-- Name: idx_vod_catalog_movies_title_trgm; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_vod_catalog_movies_title_trgm ON public.vod_catalog_movies USING gin (title public.gin_trgm_ops);

--
-- Name: idx_vod_catalog_series_genres; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_vod_catalog_series_genres ON public.vod_catalog_series USING gin (genres);

--
-- Name: idx_vod_catalog_series_popular; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_vod_catalog_series_popular ON public.vod_catalog_series USING btree (user_id, source_count DESC, dedup_key DESC);

--
-- Name: idx_vod_catalog_series_rating; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_vod_catalog_series_rating ON public.vod_catalog_series USING btree (user_id, rating DESC NULLS LAST, dedup_key DESC);

--
-- Name: idx_vod_catalog_series_recent; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_vod_catalog_series_recent ON public.vod_catalog_series USING btree (user_id, max_added_at DESC NULLS LAST, dedup_key DESC);

--
-- Name: idx_vod_catalog_series_source_ids; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_vod_catalog_series_source_ids ON public.vod_catalog_series USING gin (source_ids);

--
-- Name: idx_vod_catalog_series_title; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_vod_catalog_series_title ON public.vod_catalog_series USING btree (user_id, lower(title), dedup_key);

--
-- Name: idx_vod_catalog_series_title_trgm; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_vod_catalog_series_title_trgm ON public.vod_catalog_series USING gin (title public.gin_trgm_ops);

--
-- Name: idx_vod_categories_source_kind; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_vod_categories_source_kind ON public.vod_categories USING btree (source_id, kind);

--
-- Name: idx_vod_progress_recent; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_vod_progress_recent ON public.vod_progress USING btree (user_id, updated_at DESC) WHERE (NOT finished);

--
-- Name: idx_youtube_favorites_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_youtube_favorites_user ON public.youtube_favorites USING btree (user_id, added_at DESC);

--
-- Name: idx_youtube_favorites_user_position; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_youtube_favorites_user_position ON public.youtube_favorites USING btree (user_id, "position");

--
-- Name: iptv_channels_default_name_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX iptv_channels_default_name_idx ON public.iptv_channels_default USING btree (name);

--
-- Name: iptv_channels_default_name_idx1; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX iptv_channels_default_name_idx1 ON public.iptv_channels_default USING gin (name public.gin_trgm_ops);

--
-- Name: iptv_channels_default_source_id_category_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX iptv_channels_default_source_id_category_idx ON public.iptv_channels_default USING btree (source_id, category) WHERE ((category IS NOT NULL) AND ((category)::text <> ''::text));

--
-- Name: iptv_channels_default_source_id_name_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX iptv_channels_default_source_id_name_idx ON public.iptv_channels_default USING btree (source_id, name);

--
-- Name: iptv_channels_default_tvg_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX iptv_channels_default_tvg_id_idx ON public.iptv_channels_default USING btree (tvg_id);

--
-- Name: iptv_channels_search_name_tsv_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX iptv_channels_search_name_tsv_idx ON public.iptv_channels_search USING gin (name_tsv);

--
-- Name: iptv_channels_search_source_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX iptv_channels_search_source_id_idx ON public.iptv_channels_search USING btree (source_id);

--
-- Name: iptv_channels_search_user_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX iptv_channels_search_user_id_idx ON public.iptv_channels_search USING btree (user_id);

--
-- Name: epg_programs_default_channel_id_idx; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.idx_epg_programs_channel_id ATTACH PARTITION public.epg_programs_default_channel_id_idx;

--
-- Name: epg_programs_default_channel_id_start_time_stop_time_idx; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.idx_epg_programs_time_range ATTACH PARTITION public.epg_programs_default_channel_id_start_time_stop_time_idx;

--
-- Name: epg_programs_default_channel_id_start_time_stop_time_idx1; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.idx_epg_programs_channel_time ATTACH PARTITION public.epg_programs_default_channel_id_start_time_stop_time_idx1;

--
-- Name: epg_programs_default_pkey; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.epg_programs_pkey ATTACH PARTITION public.epg_programs_default_pkey;

--
-- Name: epg_programs_default_source_id_idx; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.idx_epg_programs_source_id ATTACH PARTITION public.epg_programs_default_source_id_idx;

--
-- Name: epg_programs_default_start_time_idx; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.idx_epg_programs_start_time ATTACH PARTITION public.epg_programs_default_start_time_idx;

--
-- Name: epg_programs_default_stop_time_idx; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.idx_epg_programs_stop_time ATTACH PARTITION public.epg_programs_default_stop_time_idx;

--
-- Name: iptv_channels_default_channel_id_source_id_key; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.iptv_channels_channel_source_unique ATTACH PARTITION public.iptv_channels_default_channel_id_source_id_key;

--
-- Name: iptv_channels_default_name_idx; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.idx_iptv_channels_name_btree ATTACH PARTITION public.iptv_channels_default_name_idx;

--
-- Name: iptv_channels_default_name_idx1; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.idx_iptv_channels_name_trgm ATTACH PARTITION public.iptv_channels_default_name_idx1;

--
-- Name: iptv_channels_default_pkey; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.iptv_channels_pkey ATTACH PARTITION public.iptv_channels_default_pkey;

--
-- Name: iptv_channels_default_source_id_category_idx; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.idx_iptv_channels_source_id_category ATTACH PARTITION public.iptv_channels_default_source_id_category_idx;

--
-- Name: iptv_channels_default_source_id_name_idx; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.idx_iptv_channels_source_id_name ATTACH PARTITION public.iptv_channels_default_source_id_name_idx;

--
-- Name: iptv_channels_default_tvg_id_idx; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.idx_iptv_channels_tvg_id ATTACH PARTITION public.iptv_channels_default_tvg_id_idx;

--
-- Name: movie_streams_name_key_stats; Type: STATISTICS; Schema: public; Owner: -
--

CREATE STATISTICS public.movie_streams_name_key_stats ON md5(lower(TRIM(BOTH FROM provider_name))) FROM public.movie_streams;

--
-- Name: series_sources_name_key_stats; Type: STATISTICS; Schema: public; Owner: -
--

CREATE STATISTICS public.series_sources_name_key_stats ON md5(lower(TRIM(BOTH FROM provider_name))) FROM public.series_sources;

--
-- Name: credentials update_credentials_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER update_credentials_updated_at BEFORE UPDATE ON public.credentials FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

--
-- Name: epg_matches update_epg_matches_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER update_epg_matches_updated_at BEFORE UPDATE ON public.epg_matches FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

--
-- Name: iptv_channels update_iptv_channels_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER update_iptv_channels_updated_at BEFORE UPDATE ON public.iptv_channels FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

--
-- Name: iptv_sources update_iptv_sources_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER update_iptv_sources_updated_at BEFORE UPDATE ON public.iptv_sources FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

--
-- Name: live_events update_live_events_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER update_live_events_updated_at BEFORE UPDATE ON public.live_events FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

--
-- Name: user_epg_sources update_user_epg_sources_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER update_user_epg_sources_updated_at BEFORE UPDATE ON public.user_epg_sources FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

--
-- Name: user_locations update_user_locations_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER update_user_locations_updated_at BEFORE UPDATE ON public.user_locations FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

--
-- Name: users update_users_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER update_users_updated_at BEFORE UPDATE ON public.users FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

--
-- Name: blacklisted_channels blacklisted_channels_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.blacklisted_channels
    ADD CONSTRAINT blacklisted_channels_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: channel_commercial_profile channel_commercial_profile_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.channel_commercial_profile
    ADD CONSTRAINT channel_commercial_profile_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: channel_favorite_folders channel_favorite_folders_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.channel_favorite_folders
    ADD CONSTRAINT channel_favorite_folders_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: channel_favorites channel_favorites_folder_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.channel_favorites
    ADD CONSTRAINT channel_favorites_folder_id_fkey FOREIGN KEY (folder_id) REFERENCES public.channel_favorite_folders(id) ON DELETE SET NULL;

--
-- Name: channel_favorites channel_favorites_source_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.channel_favorites
    ADD CONSTRAINT channel_favorites_source_id_fkey FOREIGN KEY (source_id) REFERENCES public.iptv_sources(id) ON DELETE CASCADE;

--
-- Name: channel_favorites channel_favorites_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.channel_favorites
    ADD CONSTRAINT channel_favorites_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: channel_feed_tests channel_feed_tests_source_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.channel_feed_tests
    ADD CONSTRAINT channel_feed_tests_source_id_fkey FOREIGN KEY (source_id) REFERENCES public.iptv_sources(id) ON DELETE CASCADE;

--
-- Name: channel_search_pending channel_search_pending_source_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.channel_search_pending
    ADD CONSTRAINT channel_search_pending_source_id_fkey FOREIGN KEY (source_id) REFERENCES public.iptv_sources(id) ON DELETE CASCADE;

--
-- Name: commercial_ad_fingerprints commercial_ad_fingerprints_creative_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commercial_ad_fingerprints
    ADD CONSTRAINT commercial_ad_fingerprints_creative_id_fkey FOREIGN KEY (creative_id) REFERENCES public.commercial_ad_creatives(id) ON DELETE CASCADE;

--
-- Name: commercial_fingerprint commercial_fingerprint_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commercial_fingerprint
    ADD CONSTRAINT commercial_fingerprint_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: credentials credentials_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.credentials
    ADD CONSTRAINT credentials_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: epg_channels epg_channels_source_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.epg_channels
    ADD CONSTRAINT epg_channels_source_id_fkey FOREIGN KEY (source_id) REFERENCES public.epg_sources(id) ON DELETE CASCADE;

--
-- Name: epg_matches epg_matches_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.epg_matches
    ADD CONSTRAINT epg_matches_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: epg_programs epg_programs_channel_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE public.epg_programs
    ADD CONSTRAINT epg_programs_channel_id_fkey FOREIGN KEY (channel_id, source_id) REFERENCES public.epg_channels(id, source_id) ON DELETE CASCADE;

--
-- Name: epg_programs epg_programs_source_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE public.epg_programs
    ADD CONSTRAINT epg_programs_source_id_fkey FOREIGN KEY (source_id) REFERENCES public.epg_sources(id) ON DELETE CASCADE;

--
-- Name: epg_sources epg_sources_owner_iptv_source_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.epg_sources
    ADD CONSTRAINT epg_sources_owner_iptv_source_id_fkey FOREIGN KEY (owner_iptv_source_id) REFERENCES public.iptv_sources(id) ON DELETE CASCADE;

--
-- Name: episode_streams episode_streams_episode_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.episode_streams
    ADD CONSTRAINT episode_streams_episode_id_fkey FOREIGN KEY (episode_id) REFERENCES public.episodes(id) ON DELETE SET NULL;

--
-- Name: episode_streams episode_streams_series_source_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.episode_streams
    ADD CONSTRAINT episode_streams_series_source_id_fkey FOREIGN KEY (series_source_id) REFERENCES public.series_sources(id) ON DELETE CASCADE;

--
-- Name: episode_streams episode_streams_source_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.episode_streams
    ADD CONSTRAINT episode_streams_source_id_fkey FOREIGN KEY (source_id) REFERENCES public.iptv_sources(id) ON DELETE CASCADE;

--
-- Name: episodes episodes_season_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.episodes
    ADD CONSTRAINT episodes_season_id_fkey FOREIGN KEY (season_id) REFERENCES public.seasons(id) ON DELETE CASCADE;

--
-- Name: event_listings_settings event_listings_settings_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_listings_settings
    ADD CONSTRAINT event_listings_settings_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: generated_credentials generated_credentials_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.generated_credentials
    ADD CONSTRAINT generated_credentials_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: iptv_channels iptv_channels_source_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE public.iptv_channels
    ADD CONSTRAINT iptv_channels_source_id_fkey FOREIGN KEY (source_id) REFERENCES public.iptv_sources(id) ON DELETE CASCADE;

--
-- Name: iptv_source_categories iptv_source_categories_source_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.iptv_source_categories
    ADD CONSTRAINT iptv_source_categories_source_id_fkey FOREIGN KEY (source_id) REFERENCES public.iptv_sources(id) ON DELETE CASCADE;

--
-- Name: iptv_sources iptv_sources_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.iptv_sources
    ADD CONSTRAINT iptv_sources_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: movie_streams movie_streams_movie_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.movie_streams
    ADD CONSTRAINT movie_streams_movie_id_fkey FOREIGN KEY (movie_id) REFERENCES public.movies(id) ON DELETE SET NULL;

--
-- Name: movie_streams movie_streams_source_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.movie_streams
    ADD CONSTRAINT movie_streams_source_id_fkey FOREIGN KEY (source_id) REFERENCES public.iptv_sources(id) ON DELETE CASCADE;

--
-- Name: multiview_streams multiview_streams_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.multiview_streams
    ADD CONSTRAINT multiview_streams_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: published_epg published_epg_credential_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.published_epg
    ADD CONSTRAINT published_epg_credential_id_fkey FOREIGN KEY (credential_id) REFERENCES public.credentials(id) ON DELETE CASCADE;

--
-- Name: published_epg published_epg_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.published_epg
    ADD CONSTRAINT published_epg_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: seasons seasons_series_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.seasons
    ADD CONSTRAINT seasons_series_id_fkey FOREIGN KEY (series_id) REFERENCES public.series(id) ON DELETE CASCADE;

--
-- Name: series_sources series_sources_series_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.series_sources
    ADD CONSTRAINT series_sources_series_id_fkey FOREIGN KEY (series_id) REFERENCES public.series(id) ON DELETE SET NULL;

--
-- Name: series_sources series_sources_source_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.series_sources
    ADD CONSTRAINT series_sources_source_id_fkey FOREIGN KEY (source_id) REFERENCES public.iptv_sources(id) ON DELETE CASCADE;

--
-- Name: source_content_stats source_content_stats_source_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.source_content_stats
    ADD CONSTRAINT source_content_stats_source_id_fkey FOREIGN KEY (source_id) REFERENCES public.iptv_sources(id) ON DELETE CASCADE;

--
-- Name: source_stream_tests source_stream_tests_source_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.source_stream_tests
    ADD CONSTRAINT source_stream_tests_source_id_fkey FOREIGN KEY (source_id) REFERENCES public.iptv_sources(id) ON DELETE CASCADE;

--
-- Name: source_sweep_tries source_sweep_tries_source_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.source_sweep_tries
    ADD CONSTRAINT source_sweep_tries_source_id_fkey FOREIGN KEY (source_id) REFERENCES public.iptv_sources(id) ON DELETE CASCADE;

--
-- Name: tv_pairings tv_pairings_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tv_pairings
    ADD CONSTRAINT tv_pairings_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: user_epg_sources user_epg_sources_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_epg_sources
    ADD CONSTRAINT user_epg_sources_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: user_iptv_preferences user_iptv_preferences_source_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_iptv_preferences
    ADD CONSTRAINT user_iptv_preferences_source_id_fkey FOREIGN KEY (source_id) REFERENCES public.iptv_sources(id) ON DELETE CASCADE;

--
-- Name: user_iptv_preferences user_iptv_preferences_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_iptv_preferences
    ADD CONSTRAINT user_iptv_preferences_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: user_locations user_locations_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_locations
    ADD CONSTRAINT user_locations_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: user_sessions user_sessions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_sessions
    ADD CONSTRAINT user_sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: vod_categories vod_categories_source_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vod_categories
    ADD CONSTRAINT vod_categories_source_id_fkey FOREIGN KEY (source_id) REFERENCES public.iptv_sources(id) ON DELETE CASCADE;

--
-- Name: vod_home_cache vod_home_cache_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vod_home_cache
    ADD CONSTRAINT vod_home_cache_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: vod_list vod_list_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vod_list
    ADD CONSTRAINT vod_list_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: vod_progress vod_progress_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vod_progress
    ADD CONSTRAINT vod_progress_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: vod_service_meta vod_service_meta_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vod_service_meta
    ADD CONSTRAINT vod_service_meta_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: vod_service_titles vod_service_titles_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vod_service_titles
    ADD CONSTRAINT vod_service_titles_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: youtube_favorites youtube_favorites_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.youtube_favorites
    ADD CONSTRAINT youtube_favorites_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: tv_list_channels; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tv_list_channels (
    id integer NOT NULL,
    list_id integer NOT NULL,
    number integer NOT NULL,
    name text NOT NULL,
    logo text,
    category text DEFAULT 'Other'::text NOT NULL,
    epg_source_id text,
    epg_channel_id text,
    feeds jsonb DEFAULT '[]'::jsonb NOT NULL,
    only_chosen boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: tv_list_channels_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tv_list_channels_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tv_list_channels_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tv_list_channels_id_seq OWNED BY public.tv_list_channels.id;


--
-- Name: tv_lists; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tv_lists (
    id integer NOT NULL,
    user_id integer NOT NULL,
    name text NOT NULL,
    source_ids integer[],
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: tv_lists_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tv_lists_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tv_lists_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tv_lists_id_seq OWNED BY public.tv_lists.id;


--
-- Name: tv_list_channels id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tv_list_channels ALTER COLUMN id SET DEFAULT nextval('public.tv_list_channels_id_seq'::regclass);


--
-- Name: tv_lists id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tv_lists ALTER COLUMN id SET DEFAULT nextval('public.tv_lists_id_seq'::regclass);


--
-- Name: tv_list_channels tv_list_channels_list_id_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tv_list_channels
    ADD CONSTRAINT tv_list_channels_list_id_number_key UNIQUE (list_id, number) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: tv_list_channels tv_list_channels_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tv_list_channels
    ADD CONSTRAINT tv_list_channels_pkey PRIMARY KEY (id);


--
-- Name: tv_lists tv_lists_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tv_lists
    ADD CONSTRAINT tv_lists_pkey PRIMARY KEY (id);


--
-- Name: idx_tv_lists_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_tv_lists_user ON public.tv_lists USING btree (user_id);


--
-- Name: tv_list_channels tv_list_channels_list_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tv_list_channels
    ADD CONSTRAINT tv_list_channels_list_id_fkey FOREIGN KEY (list_id) REFERENCES public.tv_lists(id) ON DELETE CASCADE;


--
-- Name: tv_lists tv_lists_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tv_lists
    ADD CONSTRAINT tv_lists_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: tv_list_logins; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tv_list_logins (
    id integer NOT NULL,
    list_id integer NOT NULL,
    name text DEFAULT ''::text NOT NULL,
    username text NOT NULL,
    password text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_used timestamp with time zone
);


--
-- Name: tv_list_logins_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tv_list_logins_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tv_list_logins_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tv_list_logins_id_seq OWNED BY public.tv_list_logins.id;


--
-- Name: tv_list_logins id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tv_list_logins ALTER COLUMN id SET DEFAULT nextval('public.tv_list_logins_id_seq'::regclass);


--
-- Name: tv_list_logins tv_list_logins_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tv_list_logins
    ADD CONSTRAINT tv_list_logins_pkey PRIMARY KEY (id);


--
-- Name: tv_list_logins tv_list_logins_username_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tv_list_logins
    ADD CONSTRAINT tv_list_logins_username_key UNIQUE (username);


--
-- Name: idx_tv_list_logins_list; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_tv_list_logins_list ON public.tv_list_logins USING btree (list_id);


--
-- Name: tv_list_logins tv_list_logins_list_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tv_list_logins
    ADD CONSTRAINT tv_list_logins_list_id_fkey FOREIGN KEY (list_id) REFERENCES public.tv_lists(id) ON DELETE CASCADE;


--
-- Name: epg_source_choices; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.epg_source_choices (
    url text NOT NULL,
    enabled boolean,
    removed boolean DEFAULT false NOT NULL,
    changed_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: tv_server; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tv_server (
    id integer DEFAULT 1 NOT NULL,
    user_id integer NOT NULL,
    host text,
    port integer DEFAULT 8090 NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    addresses text[] DEFAULT '{}'::text[] NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT tv_server_id_check CHECK ((id = 1))
);


--
-- Name: epg_source_choices epg_source_choices_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.epg_source_choices
    ADD CONSTRAINT epg_source_choices_pkey PRIMARY KEY (url);


--
-- Name: tv_server tv_server_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tv_server
    ADD CONSTRAINT tv_server_pkey PRIMARY KEY (id);


--
-- Name: tv_server tv_server_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tv_server
    ADD CONSTRAINT tv_server_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: guide_catalog_state; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.guide_catalog_state (
    url text NOT NULL,
    channels integer,
    adds integer,
    bytes bigint,
    error text,
    checked_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: guide_catalog_state guide_catalog_state_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.guide_catalog_state
    ADD CONSTRAINT guide_catalog_state_pkey PRIMARY KEY (url);


--
-- PostgreSQL database dump complete
--


--
-- Name: ui_prefs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ui_prefs (
    user_id integer NOT NULL,
    key text NOT NULL,
    value jsonb NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ui_prefs_pkey PRIMARY KEY (user_id, key),
    CONSTRAINT ui_prefs_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE
);
