#!/bin/sh
set -eu

install -d -o postgres -g postgres -m 700 /run/umami-export
for name in server.crt server.key pg_hba.conf; do
    install -o postgres -g postgres -m 600 "/run/umami-export-inputs/$name" "/run/umami-export/$name"
done

exec docker-entrypoint.sh postgres \
    -c ssl=on \
    -c ssl_cert_file=/run/umami-export/server.crt \
    -c ssl_key_file=/run/umami-export/server.key \
    -c hba_file=/run/umami-export/pg_hba.conf
