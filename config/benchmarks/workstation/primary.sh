#!/bin/sh
set -eu
printf '\nhost replication replicator all scram-sha-256\n' >> "$PGDATA/pg_hba.conf"
psql -X -v ON_ERROR_STOP=1 -U postgres -d howuliking <<'SQL'
\getenv app_password BENCH_DB_PASSWORD
\getenv replication_password BENCH_REPLICATION_PASSWORD
create role bench login password :'app_password';
create role replicator login replication password :'replication_password';
create schema howuliking authorization bench;
create extension pgcrypto with schema howuliking;
create extension pg_stat_statements;
SQL
