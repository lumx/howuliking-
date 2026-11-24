#!/bin/sh
set -eu
resolver=$(awk '/^nameserver / {print $2; exit}' /etc/resolv.conf)
printf 'resolver %s valid=3s ipv6=off;\n' "$resolver" > /tmp/resolver.conf
exec nginx -c /bench/nginx.conf -g 'daemon off;'
