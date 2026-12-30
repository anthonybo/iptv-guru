-- IPTV Guru database schema for a new install (structure only, no data).
-- Existing installs move forward with backend/migrations instead.
-- Per-account partitions are created by the app as accounts are added.
--
-- The tables are in schema/, a file a subject. A new table goes in its subject's file, and in a migration.
-- Run this file, not the parts:  psql -d iptvguru -f backend/schema.sql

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

\ir schema/00-base.sql
\ir schema/10-accounts.sql
\ir schema/20-channels.sql
\ir schema/30-guide.sql
\ir schema/40-movies-series.sql
\ir schema/50-events.sql
\ir schema/60-tv.sql
\ir schema/70-upkeep.sql
\ir schema/90-links.sql
