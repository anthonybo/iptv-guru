-- TVs, and the channel lists they log in to.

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

CREATE SEQUENCE public.tv_list_channels_id_seq AS integer START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
ALTER SEQUENCE public.tv_list_channels_id_seq OWNED BY public.tv_list_channels.id;
ALTER TABLE ONLY public.tv_list_channels ALTER COLUMN id SET DEFAULT nextval('public.tv_list_channels_id_seq'::regclass);
ALTER TABLE ONLY public.tv_list_channels ADD CONSTRAINT tv_list_channels_list_id_number_key UNIQUE (list_id, number) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE ONLY public.tv_list_channels ADD CONSTRAINT tv_list_channels_pkey PRIMARY KEY (id);

CREATE TABLE public.tv_list_logins (
    id integer NOT NULL,
    list_id integer NOT NULL,
    name text DEFAULT ''::text NOT NULL,
    username text NOT NULL,
    password text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_used timestamp with time zone
);

CREATE SEQUENCE public.tv_list_logins_id_seq AS integer START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
ALTER SEQUENCE public.tv_list_logins_id_seq OWNED BY public.tv_list_logins.id;
ALTER TABLE ONLY public.tv_list_logins ALTER COLUMN id SET DEFAULT nextval('public.tv_list_logins_id_seq'::regclass);
ALTER TABLE ONLY public.tv_list_logins ADD CONSTRAINT tv_list_logins_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.tv_list_logins ADD CONSTRAINT tv_list_logins_username_key UNIQUE (username);
CREATE INDEX idx_tv_list_logins_list ON public.tv_list_logins USING btree (list_id);

CREATE TABLE public.tv_lists (
    id integer NOT NULL,
    user_id integer NOT NULL,
    name text NOT NULL,
    source_ids integer[],
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE SEQUENCE public.tv_lists_id_seq AS integer START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
ALTER SEQUENCE public.tv_lists_id_seq OWNED BY public.tv_lists.id;
ALTER TABLE ONLY public.tv_lists ALTER COLUMN id SET DEFAULT nextval('public.tv_lists_id_seq'::regclass);
ALTER TABLE ONLY public.tv_lists ADD CONSTRAINT tv_lists_pkey PRIMARY KEY (id);
CREATE INDEX idx_tv_lists_user ON public.tv_lists USING btree (user_id);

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

CREATE SEQUENCE public.tv_pairings_id_seq AS integer START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
ALTER SEQUENCE public.tv_pairings_id_seq OWNED BY public.tv_pairings.id;
ALTER TABLE ONLY public.tv_pairings ALTER COLUMN id SET DEFAULT nextval('public.tv_pairings_id_seq'::regclass);
ALTER TABLE ONLY public.tv_pairings ADD CONSTRAINT tv_pairings_pair_id_key UNIQUE (pair_id);
ALTER TABLE ONLY public.tv_pairings ADD CONSTRAINT tv_pairings_pkey PRIMARY KEY (id);
CREATE INDEX idx_tv_pairings_code ON public.tv_pairings USING btree (code) WHERE ((status)::text = 'pending'::text);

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

ALTER TABLE ONLY public.tv_server ADD CONSTRAINT tv_server_pkey PRIMARY KEY (id);
