#!/bin/sh
# Creates (or recreates) the iptvguru_test database: the live schema, no data.
# The VOD catalog tests run their SQL against it. Re-run after adding a migration.
set -e
cd "$(dirname "$0")/.."
set -a; . ./.env; set +a
export PGPASSWORD="$POSTGRES_PASSWORD"
BIN=$(dirname "$(command -v psql || echo /usr/local/opt/postgresql@15/bin/psql)")
[ -x "$BIN/psql" ] || BIN=/usr/local/opt/postgresql@15/bin
H="-h ${POSTGRES_HOST:-localhost} -p ${POSTGRES_PORT:-5432} -U $POSTGRES_USER"
"$BIN/dropdb" $H --if-exists iptvguru_test
"$BIN/createdb" $H iptvguru_test
"$BIN/pg_dump" $H --schema-only --no-owner --no-privileges "${POSTGRES_DB:-iptvguru}" | "$BIN/psql" $H -q -d iptvguru_test -v ON_ERROR_STOP=0 >/dev/null 2>&1
echo "iptvguru_test: $("$BIN/psql" $H -d iptvguru_test -Atc "select count(*) from information_schema.tables where table_schema='public'") tables"
