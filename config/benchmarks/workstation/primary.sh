#!/bin/sh
set -eu
printf '\nhost replication replicator all scram-sha-256\n' >> "$PGDATA/pg_hba.conf"
psql -X -v ON_ERROR_STOP=1 -U postgres -d howuliking <<'SQL'
\getenv app_password BENCH_DB_PASSWORD
\getenv replication_password BENCH_REPLICATION_PASSWORD
create role bench login password :'app_password';
create role replicator login replication password :'replication_password';
\getenv identity_password KRATOS_DB_PASSWORD
create role kratos login password :'identity_password';
create database kratos owner kratos;
revoke connect on database kratos from public;
create schema howuliking authorization bench;
create extension pgcrypto with schema howuliking;
create extension pg_trgm with schema howuliking;
create extension pg_stat_statements;
SQL
