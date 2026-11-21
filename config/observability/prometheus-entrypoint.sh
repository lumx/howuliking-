#!/bin/sh
set -eu
targets=${APP_METRICS_TARGETS:-${APP_METRICS_TARGET:-host.containers.internal:8080}}
case "$targets" in
    ''|,*|*,|*,,*|*[!a-zA-Z0-9.:,-]*) echo 'Invalid APP_METRICS_TARGETS' >&2; exit 1 ;;
esac
sed "s/APP_METRICS_TARGETS/$targets/g" /etc/prometheus/template.yaml > /tmp/prometheus.yaml
exec /bin/prometheus --config.file=/tmp/prometheus.yaml --storage.tsdb.path=/prometheus \
    --storage.tsdb.retention.time=14d --storage.tsdb.retention.size=1GB
