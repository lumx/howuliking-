#!/bin/sh
set -eu
targets=${APP_METRICS_TARGETS:-${APP_METRICS_TARGET:-host.containers.internal:8080}}
case "$targets" in
    ''|,*|*,|*,,*|*[!a-zA-Z0-9.:,-]*) echo 'Invalid APP_METRICS_TARGETS' >&2; exit 1 ;;
esac
senders=${NOTIFICATION_METRICS_TARGETS:-}
case "$senders" in
    ,*|*,|*,,*|*[!a-zA-Z0-9.:,-]*) echo 'Invalid NOTIFICATION_METRICS_TARGETS' >&2; exit 1 ;;
esac
case "${OBS_REDIS_METRICS:-false}" in
    true) redis_target=redis-exporter:9121 ;;
    false) redis_target='' ;;
    *) echo 'OBS_REDIS_METRICS must be true or false' >&2; exit 1 ;;
esac
sed -e "s/REDIS_METRICS_TARGET/$redis_target/g" -e "s/APP_METRICS_TARGETS/$targets/g" -e "s/NOTIFICATION_METRICS_TARGETS/$senders/g" /etc/prometheus/template.yaml > /tmp/prometheus.yaml
exec /bin/prometheus --config.file=/tmp/prometheus.yaml --storage.tsdb.path=/prometheus \
    --storage.tsdb.retention.time=14d --storage.tsdb.retention.size=1GB
