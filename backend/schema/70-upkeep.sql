-- What the app measures, and clearing up.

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

CREATE SEQUENCE public.metrics_bandwidth_id_seq START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
ALTER SEQUENCE public.metrics_bandwidth_id_seq OWNED BY public.metrics_bandwidth.id;
ALTER TABLE ONLY public.metrics_bandwidth ALTER COLUMN id SET DEFAULT nextval('public.metrics_bandwidth_id_seq'::regclass);
ALTER TABLE ONLY public.metrics_bandwidth ADD CONSTRAINT metrics_bandwidth_pkey PRIMARY KEY (id);
CREATE INDEX idx_metrics_bandwidth_timestamp ON public.metrics_bandwidth USING btree ("timestamp");

CREATE TABLE public.metrics_page_views (
    id bigint NOT NULL,
    session_id text NOT NULL,
    user_id integer,
    page text NOT NULL,
    "timestamp" bigint NOT NULL,
    duration_seconds integer,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);

CREATE SEQUENCE public.metrics_page_views_id_seq START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
ALTER SEQUENCE public.metrics_page_views_id_seq OWNED BY public.metrics_page_views.id;
ALTER TABLE ONLY public.metrics_page_views ALTER COLUMN id SET DEFAULT nextval('public.metrics_page_views_id_seq'::regclass);
ALTER TABLE ONLY public.metrics_page_views ADD CONSTRAINT metrics_page_views_pkey PRIMARY KEY (id);
CREATE INDEX idx_metrics_page_views_page ON public.metrics_page_views USING btree (page);
CREATE INDEX idx_metrics_page_views_session_id ON public.metrics_page_views USING btree (session_id);
CREATE INDEX idx_metrics_page_views_timestamp ON public.metrics_page_views USING btree ("timestamp");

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

CREATE SEQUENCE public.metrics_requests_id_seq START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
ALTER SEQUENCE public.metrics_requests_id_seq OWNED BY public.metrics_requests.id;
ALTER TABLE ONLY public.metrics_requests ALTER COLUMN id SET DEFAULT nextval('public.metrics_requests_id_seq'::regclass);
ALTER TABLE ONLY public.metrics_requests ADD CONSTRAINT metrics_requests_pkey PRIMARY KEY (id);
CREATE INDEX idx_metrics_requests_timestamp ON public.metrics_requests USING btree ("timestamp");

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

CREATE SEQUENCE public.metrics_sessions_id_seq START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
ALTER SEQUENCE public.metrics_sessions_id_seq OWNED BY public.metrics_sessions.id;
ALTER TABLE ONLY public.metrics_sessions ALTER COLUMN id SET DEFAULT nextval('public.metrics_sessions_id_seq'::regclass);
ALTER TABLE ONLY public.metrics_sessions ADD CONSTRAINT metrics_sessions_pkey PRIMARY KEY (id);
CREATE INDEX idx_metrics_sessions_is_active ON public.metrics_sessions USING btree (is_active);
CREATE INDEX idx_metrics_sessions_last_seen ON public.metrics_sessions USING btree (last_seen);
CREATE INDEX idx_metrics_sessions_session_id ON public.metrics_sessions USING btree (session_id);
CREATE INDEX idx_metrics_sessions_user_id ON public.metrics_sessions USING btree (user_id);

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

CREATE SEQUENCE public.metrics_streams_id_seq START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
ALTER SEQUENCE public.metrics_streams_id_seq OWNED BY public.metrics_streams.id;
ALTER TABLE ONLY public.metrics_streams ALTER COLUMN id SET DEFAULT nextval('public.metrics_streams_id_seq'::regclass);
ALTER TABLE ONLY public.metrics_streams ADD CONSTRAINT metrics_streams_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.metrics_streams ADD CONSTRAINT metrics_streams_stream_key_key UNIQUE (stream_key);
CREATE INDEX idx_metrics_streams_end_time ON public.metrics_streams USING btree (end_time);
CREATE INDEX idx_metrics_streams_start_time ON public.metrics_streams USING btree (start_time);
CREATE INDEX idx_metrics_streams_stream_type ON public.metrics_streams USING btree (stream_type);
CREATE INDEX idx_metrics_streams_user_id ON public.metrics_streams USING btree (user_id);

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

CREATE SEQUENCE public.metrics_system_id_seq START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
ALTER SEQUENCE public.metrics_system_id_seq OWNED BY public.metrics_system.id;
ALTER TABLE ONLY public.metrics_system ALTER COLUMN id SET DEFAULT nextval('public.metrics_system_id_seq'::regclass);
ALTER TABLE ONLY public.metrics_system ADD CONSTRAINT metrics_system_pkey PRIMARY KEY (id);
CREATE INDEX idx_metrics_system_timestamp ON public.metrics_system USING btree ("timestamp");

CREATE TABLE public.storage_cleanups (
    id integer NOT NULL,
    cleaned_at timestamp with time zone DEFAULT now() NOT NULL,
    by_hand boolean NOT NULL,
    freed bigint NOT NULL,
    removed jsonb NOT NULL
);

CREATE SEQUENCE public.storage_cleanups_id_seq AS integer START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
ALTER SEQUENCE public.storage_cleanups_id_seq OWNED BY public.storage_cleanups.id;
ALTER TABLE ONLY public.storage_cleanups ALTER COLUMN id SET DEFAULT nextval('public.storage_cleanups_id_seq'::regclass);
ALTER TABLE ONLY public.storage_cleanups ADD CONSTRAINT storage_cleanups_pkey PRIMARY KEY (id);

CREATE TABLE public.storage_settings (
    id integer DEFAULT 1 NOT NULL,
    auto_clean boolean DEFAULT true NOT NULL,
    CONSTRAINT storage_settings_id_check CHECK ((id = 1))
);

ALTER TABLE ONLY public.storage_settings ADD CONSTRAINT storage_settings_pkey PRIMARY KEY (id);
