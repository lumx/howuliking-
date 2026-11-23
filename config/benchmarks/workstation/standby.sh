#!/bin/sh
set -eu
if [ "$(id -u)" = 0 ]; then
    install -d -m 0700 -o postgres -g postgres "$PGDATA"
    exec gosu postgres sh "$0"
fi
umask 077
printf 'postgres:5432:replication:replicator:%s\n' "$BENCH_REPLICATION_PASSWORD" > /tmp/replication.pgpass
# A completed base backup survives all subsequent container restarts.
if [ ! -f "$PGDATA/replica/.basebackup-complete" ]; then
    rm -rf "$PGDATA/replica"
    pg_basebackup -d 'host=postgres user=replicator passfile=/tmp/replication.pgpass application_name=bench_standby' -D "$PGDATA/replica" -R -X stream
    touch "$PGDATA/replica/.basebackup-complete"
fi
exec postgres -D "$PGDATA/replica" -c hot_standby=on -c max_locks_per_transaction=512
