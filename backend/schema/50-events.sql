-- Live events, and matching them to channels.

CREATE TABLE public.ai_llm_cache (
    cache_key text NOT NULL,
    namespace text NOT NULL,
    value jsonb NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    expires_at timestamp without time zone NOT NULL,
    hits integer DEFAULT 0 NOT NULL
);

ALTER TABLE ONLY public.ai_llm_cache ADD CONSTRAINT ai_llm_cache_pkey PRIMARY KEY (cache_key);
CREATE INDEX idx_ai_llm_cache_ns_exp ON public.ai_llm_cache USING btree (namespace, expires_at);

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

CREATE SEQUENCE public.ai_match_stats_id_seq START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
ALTER SEQUENCE public.ai_match_stats_id_seq OWNED BY public.ai_match_stats.id;
ALTER TABLE ONLY public.ai_match_stats ALTER COLUMN id SET DEFAULT nextval('public.ai_match_stats_id_seq'::regclass);
ALTER TABLE ONLY public.ai_match_stats ADD CONSTRAINT ai_match_stats_pkey PRIMARY KEY (id);
CREATE INDEX idx_ai_match_stats_created ON public.ai_match_stats USING btree (created_at DESC);
CREATE INDEX idx_ai_match_stats_feature ON public.ai_match_stats USING btree (feature, created_at DESC);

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

ALTER TABLE ONLY public.breaking_events ADD CONSTRAINT breaking_events_pkey PRIMARY KEY (event_key);
CREATE INDEX idx_breaking_events_active ON public.breaking_events USING btree (expires_at DESC, last_seen DESC);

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

ALTER TABLE ONLY public.broadcaster_match_stats ADD CONSTRAINT broadcaster_match_stats_pkey PRIMARY KEY (broadcaster_code, sport_type, league_name);
CREATE INDEX idx_broadcaster_stats_fail ON public.broadcaster_match_stats USING btree (fail_count DESC) WHERE (fail_count > 0);
CREATE INDEX idx_broadcaster_stats_last_seen ON public.broadcaster_match_stats USING btree (last_seen DESC);

CREATE TABLE public.event_listings_settings (
    user_id integer NOT NULL,
    target_providers integer DEFAULT 4 NOT NULL,
    accounts_per_provider integer DEFAULT 4 NOT NULL,
    extra_categories text[] DEFAULT '{}'::text[] NOT NULL,
    paused boolean DEFAULT false NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.event_listings_settings ADD CONSTRAINT event_listings_settings_pkey PRIMARY KEY (user_id);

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

CREATE SEQUENCE public.live_events_id_seq AS integer START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
ALTER SEQUENCE public.live_events_id_seq OWNED BY public.live_events.id;
ALTER TABLE ONLY public.live_events ALTER COLUMN id SET DEFAULT nextval('public.live_events_id_seq'::regclass);
ALTER TABLE ONLY public.live_events ADD CONSTRAINT live_events_event_id_key UNIQUE (event_id);
ALTER TABLE ONLY public.live_events ADD CONSTRAINT live_events_pkey PRIMARY KEY (id);
CREATE INDEX idx_live_events_canonical_id ON public.live_events USING btree (canonical_id) WHERE (canonical_id IS NOT NULL);
CREATE INDEX idx_live_events_end ON public.live_events USING btree (event_end);
CREATE INDEX idx_live_events_is_live ON public.live_events USING btree (is_live) WHERE (is_live = true);
CREATE INDEX idx_live_events_sport_live ON public.live_events USING btree (sport_type, is_live) WHERE (is_live = true);
CREATE INDEX idx_live_events_sport_type ON public.live_events USING btree (sport_type);
CREATE INDEX idx_live_events_start ON public.live_events USING btree (event_start);
CREATE INDEX idx_live_events_times ON public.live_events USING btree (event_start, event_end);
CREATE TRIGGER update_live_events_updated_at BEFORE UPDATE ON public.live_events FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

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

CREATE SEQUENCE public.local_news_stations_id_seq AS integer START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
ALTER SEQUENCE public.local_news_stations_id_seq OWNED BY public.local_news_stations.id;
ALTER TABLE ONLY public.local_news_stations ALTER COLUMN id SET DEFAULT nextval('public.local_news_stations_id_seq'::regclass);
ALTER TABLE ONLY public.local_news_stations ADD CONSTRAINT local_news_stations_call_sign_key UNIQUE (call_sign);
ALTER TABLE ONLY public.local_news_stations ADD CONSTRAINT local_news_stations_pkey PRIMARY KEY (id);
CREATE INDEX idx_local_news_stations_city ON public.local_news_stations USING btree (lower((city)::text));
CREATE INDEX idx_local_news_stations_state ON public.local_news_stations USING btree (state_abbrev);
COMMENT ON TABLE public.local_news_stations IS 'Lookup table of known local TV station call signs and locations';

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

ALTER TABLE ONLY public.social_feed_posts ADD CONSTRAINT social_feed_posts_pkey PRIMARY KEY (post_id);
CREATE INDEX idx_social_feed_ingested ON public.social_feed_posts USING btree (ingested_at);
CREATE INDEX idx_social_feed_tag_posted ON public.social_feed_posts USING btree (tag, posted_at DESC NULLS LAST);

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

CREATE SEQUENCE public.team_aliases_id_seq AS integer START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
ALTER SEQUENCE public.team_aliases_id_seq OWNED BY public.team_aliases.id;
ALTER TABLE ONLY public.team_aliases ALTER COLUMN id SET DEFAULT nextval('public.team_aliases_id_seq'::regclass);
ALTER TABLE ONLY public.team_aliases ADD CONSTRAINT team_aliases_pkey PRIMARY KEY (id);
CREATE INDEX idx_team_aliases_league_canonical ON public.team_aliases USING btree (league, lower((canonical_name)::text));
CREATE INDEX idx_team_aliases_league_display ON public.team_aliases USING btree (league, lower((display_name)::text));
CREATE UNIQUE INDEX idx_team_aliases_league_espn ON public.team_aliases USING btree (league, espn_team_id);
