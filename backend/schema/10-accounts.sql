-- Logins of this app, and the provider accounts they own.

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

CREATE SEQUENCE public.credentials_id_seq AS integer START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
ALTER SEQUENCE public.credentials_id_seq OWNED BY public.credentials.id;
ALTER TABLE ONLY public.credentials ALTER COLUMN id SET DEFAULT nextval('public.credentials_id_seq'::regclass);
ALTER TABLE ONLY public.credentials ADD CONSTRAINT credentials_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.credentials ADD CONSTRAINT credentials_username_key UNIQUE (username);
CREATE INDEX idx_credentials_session_id ON public.credentials USING btree (session_id);
CREATE INDEX idx_credentials_status ON public.credentials USING btree (status);
CREATE INDEX idx_credentials_user_id ON public.credentials USING btree (user_id);
CREATE INDEX idx_credentials_username ON public.credentials USING btree (username);
CREATE TRIGGER update_credentials_updated_at BEFORE UPDATE ON public.credentials FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
COMMENT ON TABLE public.credentials IS 'Generated XTREAM API credentials';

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

CREATE SEQUENCE public.generated_credentials_id_seq AS integer START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
ALTER SEQUENCE public.generated_credentials_id_seq OWNED BY public.generated_credentials.id;
ALTER TABLE ONLY public.generated_credentials ALTER COLUMN id SET DEFAULT nextval('public.generated_credentials_id_seq'::regclass);
ALTER TABLE ONLY public.generated_credentials ADD CONSTRAINT generated_credentials_credential_id_key UNIQUE (credential_id);
ALTER TABLE ONLY public.generated_credentials ADD CONSTRAINT generated_credentials_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.generated_credentials ADD CONSTRAINT generated_credentials_username_password_key UNIQUE (username, password);
CREATE INDEX idx_generated_creds_user ON public.generated_credentials USING btree (user_id);
CREATE INDEX idx_generated_creds_username ON public.generated_credentials USING btree (username);

CREATE TABLE public.iptv_source_categories (
    source_id integer NOT NULL,
    category text NOT NULL,
    channel_count integer NOT NULL
);

ALTER TABLE ONLY public.iptv_source_categories ADD CONSTRAINT iptv_source_categories_pkey PRIMARY KEY (source_id, category);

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
    CONSTRAINT iptv_sources_bundled_epg_status_check CHECK (((bundled_epg_status IS NULL) OR ((bundled_epg_status)::text = ANY (ARRAY[('pending'::character varying)::text, ('ok'::character varying)::text, ('failed'::character varying)::text, ('no_url'::character varying)::text])))),
    CONSTRAINT iptv_sources_type_check CHECK (((type)::text = ANY (ARRAY[('m3u'::character varying)::text, ('xtream'::character varying)::text, ('stalker'::character varying)::text])))
);

CREATE SEQUENCE public.iptv_sources_id_seq AS integer START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
ALTER SEQUENCE public.iptv_sources_id_seq OWNED BY public.iptv_sources.id;
ALTER TABLE ONLY public.iptv_sources ALTER COLUMN id SET DEFAULT nextval('public.iptv_sources_id_seq'::regclass);
ALTER TABLE ONLY public.iptv_sources ADD CONSTRAINT iptv_sources_pkey PRIMARY KEY (id);
CREATE INDEX idx_iptv_sources_failure_count ON public.iptv_sources USING btree (failure_count);
CREATE INDEX idx_iptv_sources_refresh_status ON public.iptv_sources USING btree (last_refresh_status);
CREATE INDEX idx_iptv_sources_session_id ON public.iptv_sources USING btree (session_id);
CREATE INDEX idx_iptv_sources_session_user ON public.iptv_sources USING btree (session_id, user_id);
CREATE INDEX idx_iptv_sources_type ON public.iptv_sources USING btree (type);
CREATE UNIQUE INDEX idx_iptv_sources_unique_m3u ON public.iptv_sources USING btree (user_id, url) WHERE ((type)::text = 'm3u'::text);
CREATE UNIQUE INDEX idx_iptv_sources_unique_stalker ON public.iptv_sources USING btree (user_id, url, mac_address) WHERE (((type)::text = 'stalker'::text) AND (mac_address IS NOT NULL));
CREATE UNIQUE INDEX idx_iptv_sources_unique_xtream ON public.iptv_sources USING btree (user_id, url, username) WHERE (((type)::text = 'xtream'::text) AND (username IS NOT NULL) AND ((username)::text <> ''::text));
CREATE INDEX idx_iptv_sources_user_id ON public.iptv_sources USING btree (user_id);
CREATE TRIGGER update_iptv_sources_updated_at BEFORE UPDATE ON public.iptv_sources FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
COMMENT ON TABLE public.iptv_sources IS 'IPTV source configurations (M3U, XTREAM, Stalker)';
COMMENT ON COLUMN public.iptv_sources.last_refresh_status IS 'Status of last refresh attempt: success, error, or null';
COMMENT ON COLUMN public.iptv_sources.last_refresh_error IS 'Error message from last failed refresh attempt';
COMMENT ON COLUMN public.iptv_sources.last_refresh_attempt IS 'Timestamp of last refresh attempt (success or failure)';
COMMENT ON COLUMN public.iptv_sources.failure_count IS 'Cumulative count of refresh failures for this source';
COMMENT ON COLUMN public.iptv_sources.last_failure_time IS 'Timestamp of the most recent refresh failure';
COMMENT ON COLUMN public.iptv_sources.last_successful_refresh IS 'Timestamp of last successful refresh';
COMMENT ON COLUMN public.iptv_sources.last_refresh_duration_ms IS 'Duration of last refresh in milliseconds';
COMMENT ON COLUMN public.iptv_sources.server_country IS 'Country where the IPTV server is located';
COMMENT ON COLUMN public.iptv_sources.server_city IS 'City where the IPTV server is located';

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

ALTER TABLE ONLY public.source_content_stats ADD CONSTRAINT source_content_stats_pkey PRIMARY KEY (source_id);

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

CREATE SEQUENCE public.source_refresh_runs_id_seq AS integer START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
ALTER SEQUENCE public.source_refresh_runs_id_seq OWNED BY public.source_refresh_runs.id;
ALTER TABLE ONLY public.source_refresh_runs ALTER COLUMN id SET DEFAULT nextval('public.source_refresh_runs_id_seq'::regclass);
ALTER TABLE ONLY public.source_refresh_runs ADD CONSTRAINT source_refresh_runs_pkey PRIMARY KEY (id);
CREATE INDEX idx_source_refresh_runs_user ON public.source_refresh_runs USING btree (user_id, started_at DESC);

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

ALTER TABLE ONLY public.source_stream_tests ADD CONSTRAINT source_stream_tests_pkey PRIMARY KEY (source_id);

CREATE TABLE public.source_sweep_tries (
    source_id integer NOT NULL,
    tried_at timestamp with time zone DEFAULT now() NOT NULL,
    outcome text
);

ALTER TABLE ONLY public.source_sweep_tries ADD CONSTRAINT source_sweep_tries_pkey PRIMARY KEY (source_id);

CREATE TABLE public.ui_prefs (
    user_id integer NOT NULL,
    key text NOT NULL,
    value jsonb NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.ui_prefs ADD CONSTRAINT ui_prefs_pkey PRIMARY KEY (user_id, key);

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

CREATE SEQUENCE public.user_iptv_preferences_id_seq AS integer START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
ALTER SEQUENCE public.user_iptv_preferences_id_seq OWNED BY public.user_iptv_preferences.id;
ALTER TABLE ONLY public.user_iptv_preferences ALTER COLUMN id SET DEFAULT nextval('public.user_iptv_preferences_id_seq'::regclass);
ALTER TABLE ONLY public.user_iptv_preferences ADD CONSTRAINT user_iptv_preferences_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.user_iptv_preferences ADD CONSTRAINT user_iptv_preferences_user_id_source_id_key UNIQUE (user_id, source_id);
CREATE INDEX idx_user_iptv_prefs_priority ON public.user_iptv_preferences USING btree (user_id, priority);
CREATE INDEX idx_user_iptv_prefs_user ON public.user_iptv_preferences USING btree (user_id);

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

CREATE SEQUENCE public.user_locations_id_seq AS integer START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
ALTER SEQUENCE public.user_locations_id_seq OWNED BY public.user_locations.id;
ALTER TABLE ONLY public.user_locations ALTER COLUMN id SET DEFAULT nextval('public.user_locations_id_seq'::regclass);
ALTER TABLE ONLY public.user_locations ADD CONSTRAINT user_locations_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.user_locations ADD CONSTRAINT user_locations_user_id_city_state_key UNIQUE (user_id, city, state);
CREATE INDEX idx_user_locations_is_current ON public.user_locations USING btree (is_current);
CREATE INDEX idx_user_locations_user_id ON public.user_locations USING btree (user_id);
CREATE TRIGGER update_user_locations_updated_at BEFORE UPDATE ON public.user_locations FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
COMMENT ON TABLE public.user_locations IS 'User saved locations for local news search';
COMMENT ON COLUMN public.user_locations.is_auto_detected IS 'True if location was detected via IP geolocation';
COMMENT ON COLUMN public.user_locations.is_current IS 'True if this is the currently selected location';

CREATE TABLE public.user_sessions (
    id integer NOT NULL,
    user_id integer NOT NULL,
    session_id character varying(255) NOT NULL,
    token text NOT NULL,
    expires_at timestamp without time zone NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);

CREATE SEQUENCE public.user_sessions_id_seq AS integer START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
ALTER SEQUENCE public.user_sessions_id_seq OWNED BY public.user_sessions.id;
ALTER TABLE ONLY public.user_sessions ALTER COLUMN id SET DEFAULT nextval('public.user_sessions_id_seq'::regclass);
ALTER TABLE ONLY public.user_sessions ADD CONSTRAINT user_sessions_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.user_sessions ADD CONSTRAINT user_sessions_session_id_key UNIQUE (session_id);
ALTER TABLE ONLY public.user_sessions ADD CONSTRAINT user_sessions_token_key UNIQUE (token);
CREATE INDEX idx_user_sessions_expires_at ON public.user_sessions USING btree (expires_at);
CREATE INDEX idx_user_sessions_session_id ON public.user_sessions USING btree (session_id);
CREATE INDEX idx_user_sessions_token ON public.user_sessions USING btree (token);
CREATE INDEX idx_user_sessions_user_id ON public.user_sessions USING btree (user_id);

CREATE TABLE public.users (
    id integer NOT NULL,
    username character varying(255) NOT NULL,
    email character varying(255) NOT NULL,
    password_hash character varying(255) NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    last_login timestamp without time zone
);

CREATE SEQUENCE public.users_id_seq AS integer START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
ALTER SEQUENCE public.users_id_seq OWNED BY public.users.id;
ALTER TABLE ONLY public.users ALTER COLUMN id SET DEFAULT nextval('public.users_id_seq'::regclass);
ALTER TABLE ONLY public.users ADD CONSTRAINT users_email_key UNIQUE (email);
ALTER TABLE ONLY public.users ADD CONSTRAINT users_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.users ADD CONSTRAINT users_username_key UNIQUE (username);
CREATE INDEX idx_users_email ON public.users USING btree (email);
CREATE INDEX idx_users_username ON public.users USING btree (username);
CREATE TRIGGER update_users_updated_at BEFORE UPDATE ON public.users FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
COMMENT ON TABLE public.users IS 'Application users (authenticated accounts)';
