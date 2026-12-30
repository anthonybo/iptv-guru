-- What everything else stands on: extensions, functions, the list of migrations.

CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;

COMMENT ON EXTENSION pg_trgm IS 'text similarity measurement and index searching based on trigrams';

CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA public;

COMMENT ON EXTENSION "uuid-ossp" IS 'generate universally unique identifiers (UUIDs)';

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

CREATE FUNCTION public.update_updated_at_column() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    NEW.updated_at = CURRENT_TIMESTAMP;
    RETURN NEW;
END;
$$;

CREATE TABLE public.app_runtime (
    k text NOT NULL,
    v text
);

ALTER TABLE ONLY public.app_runtime ADD CONSTRAINT app_runtime_pkey PRIMARY KEY (k);

CREATE TABLE public.schema_migrations (
    id integer NOT NULL,
    version character varying(50) NOT NULL,
    description text,
    applied_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);

CREATE SEQUENCE public.schema_migrations_id_seq AS integer START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;
ALTER SEQUENCE public.schema_migrations_id_seq OWNED BY public.schema_migrations.id;
ALTER TABLE ONLY public.schema_migrations ALTER COLUMN id SET DEFAULT nextval('public.schema_migrations_id_seq'::regclass);
ALTER TABLE ONLY public.schema_migrations ADD CONSTRAINT schema_migrations_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.schema_migrations ADD CONSTRAINT schema_migrations_version_key UNIQUE (version);
