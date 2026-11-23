#!/bin/sh
set -eu
resolver=$(awk '/^nameserver / {print $2; exit}' /etc/resolv.conf)
printf 'resolver %s valid=3s ipv6=off;\n' "$resolver" > /tmp/resolver.conf
case "$BENCH_STORAGE_UPSTREAM" in storage:8333|moderation-fixture:8334) ;; *) exit 2 ;; esac
printf 'set $storage %s;\n' "$BENCH_STORAGE_UPSTREAM" > /tmp/storage.conf
exec nginx -c /bench/nginx.conf -g 'daemon off;'
