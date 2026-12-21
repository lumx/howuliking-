{{- define "app.redisTlsSecret" -}}
{{- default "app-redis" .Values.production.redisTlsSecret -}}
{{- end -}}

{{- define "app.redisTls" -}}
- {name: REDIS_CLIENT_PASSWORD, valueFrom: {secretKeyRef: {name: {{ .secret }}, key: {{ .role }}-password}}}
- {name: RATING_REDIS_URL, value: "rediss://{{ .role }}:$(REDIS_CLIENT_PASSWORD)@redis:6379"}
- {name: SPRING_DATA_REDIS_SSL_ENABLED, value: "true"}
- {name: SPRING_DATA_REDIS_SSL_BUNDLE, value: redis}
- {name: SPRING_SSL_BUNDLE_PEM_REDIS_TRUSTSTORE_CERTIFICATE, value: "file:/run/db-tls/redis-ca.crt"}
{{- end }}

{{- define "bench.secret" -}}
- name: {{ index . 0 }}
  valueFrom:
    secretKeyRef: {name: bench-credentials, key: {{ index . 1 }}}
{{- end -}}

{{- define "bench.migration" -}}
- name: migrate
  image: {{ .Values.images.migrate }}
  resources: {{- toYaml .Values.resources.migrate | nindent 4 }}
  imagePullPolicy: IfNotPresent
  securityContext:
    runAsNonRoot: true
    runAsUser: 10001
    runAsGroup: 10001
    allowPrivilegeEscalation: false
    capabilities: {drop: [ALL]}
  env:
    - {name: RATING_MIGRATION_JDBC_URL, value: "jdbc:postgresql://postgres:5432/howuliking"}
    - {name: RATING_MIGRATION_USER, value: bench}
    {{- include "bench.secret" (list "RATING_MIGRATION_PASSWORD" "BENCH_DB_PASSWORD") | nindent 4 }}
{{- end -}}

{{- define "bench.rootEntrypoint" -}}
runAsUser: 0
runAsGroup: 0
allowPrivilegeEscalation: false
capabilities:
  drop: [ALL]
  add: [CHOWN, SETUID, SETGID{{ if eq . "nginx" }}, KILL{{ end }}]
{{- end -}}

{{- define "bench.storageEntrypoint" -}}
runAsUser: 0
runAsGroup: 0
allowPrivilegeEscalation: false
capabilities:
  drop: [ALL]
  add: [CHOWN, DAC_OVERRIDE, SETUID, SETGID]
{{- end -}}

{{- define "bench.storageTLS" -}}
- name: certificate
  secret:
    secretName: {{ ternary "device-tls" "bench-ingress" (ne .Values.device.domain "") }}
    items: [{key: {{ ternary "tls.crt" "server.crt" (ne .Values.device.domain "") }}, path: server.crt}, {key: {{ ternary "tls.key" "server.key" (ne .Values.device.domain "") }}, path: server.key}]
{{- end -}}

{{- define "app.mediaUploadLimits" -}}
- -s3.concurrentFileUploadLimit=16
- -s3.concurrentUploadLimitMB=48
- -s3.inflightUploadDataTimeout=5s
{{- end -}}

{{- define "bench.identityDSN" -}}
- name: KRATOS_DB_PASSWORD
  valueFrom: {secretKeyRef: {name: bench-identity-db, key: password}}
- {name: DSN, value: "postgres://kratos:$(KRATOS_DB_PASSWORD)@postgres:5432/kratos?sslmode=disable&max_conns=8&max_idle_conns=8"}
{{- end -}}

{{- define "app.courierTemplateData" -}}
{{- range $path, $_ := .Files.Glob "files/courier/*/*/*.gotmpl" }}
{{ trimPrefix "files/" $path | replace "/" "-" }}: |
{{ $.Files.Get $path | trimSuffix "\n" | indent 2 }}
{{- end }}
{{- end -}}

{{- define "app.nginxMain" -}}
worker_processes 2;
worker_rlimit_nofile 8192;
events { worker_connections 4096; }
http {
    include /etc/nginx/mime.types;
    access_log off;
    include /etc/nginx/conf.d/*.conf;
}
{{- end -}}

{{- define "app.originConfig" -}}
{{- $base := .Files.Get "origin.conf.template" -}}
{{- $replica := .Values.production.origin.connectorReplicaIP -}}
{{- with $replica -}}
{{- $primary := "set_real_ip_from ${BETA_TUNNEL_ADDRESS};" -}}
{{- $base = $base | replace $primary (printf "%s\n    set_real_ip_from %s;" $primary .) -}}
{{- end -}}
{{- if .Values.production.workstationMedia -}}
{{- $upstream := printf "storage.%s.svc.%s:8333" .Release.Namespace .Values.clusterDomain -}}
{{- $public := .Files.Get "files/media-public.conf" | replace "STORAGE_SERVICE" $upstream -}}
{{- $private := .Files.Get "files/media-private.conf" | replace "STORAGE_SERVICE" $upstream -}}
{{- $base = $base | replace "# WORKSTATION_PUBLIC_MEDIA" $public | replace "# WORKSTATION_PRIVATE_MEDIA" $private -}}
{{- end -}}
{{- if .Values.production.runtimeAdmission -}}
{{- $base = $base | replace "# RUNTIME_ADMISSION" (.Files.Get "files/admission.conf") -}}
{{- end -}}
{{- if .Values.production.crashReporting.enabled -}}
{{- $upstream := printf "glitchtip.%s.svc.%s:8000" .Release.Namespace .Values.clusterDomain -}}
{{- $projects := .Values.production.crashReporting.projectIDs -}}
{{- if not $projects -}}{{- fail "Set production.crashReporting.projectIDs to the deployed mobile project IDs" -}}{{- end -}}
{{- $base = $base | replace "# CRASH_RATE_LIMIT" "limit_req_zone $binary_remote_addr zone=crash_ingest:1m rate=12r/m;\nlimit_req_zone $server_name zone=crash_ingest_total:1m rate=120r/m;\nlimit_req_zone $crash_project zone=crash_ingest_project:1m rate=60r/m;" -}}
{{- $base = $base | replace "# CRASH_INGEST" (.Files.Get "files/crash-ingest.conf" | replace "GLITCHTIP_SERVICE" $upstream | replace "GLITCHTIP_PROJECTS" (join "|" $projects)) -}}
{{- end -}}
{{- if .Values.production.moderationWeb.enabled -}}
{{- $console := .Files.Get "files/moderation-web.conf" -}}
{{- if .Values.production.publicAdmission -}}
{{- $console = $console | replace "# REVIEWER_API" "location ^~ /v1/moderation/ { proxy_pass http://beta_api; }" -}}
{{- end -}}
{{- $base = $base | replace "# MODERATION_WEB" $console -}}
{{- end -}}
{{- $access := .Values.production.observabilityAccess -}}
{{- if .Values.production.observability -}}
{{- $dashboards := dict "grafana" 3000 "alertmanager" 9093 -}}
{{- if .Values.production.crashReporting.enabled -}}{{- $_ := set $dashboards "glitchtip" 8000 -}}{{- end -}}
{{- range $host, $port := $dashboards -}}
{{- with index $access (printf "%sHost" $host) -}}
{{- $upstream := printf "%s.%s.svc.%s:%d" $host $.Release.Namespace $.Values.clusterDomain $port -}}
{{- $login := ternary ($.Files.Get "files/glitchtip-access.conf") "location = /login { return 403; }" (eq $host "glitchtip") -}}
{{- $server := $.Files.Get "files/observability-access.conf" | replace "OPERATOR_HOST" . | replace "# OPERATOR_LOGIN" $login -}}
{{- with $replica -}}
{{- $primary := "allow ${BETA_TUNNEL_ADDRESS};" -}}
{{- $server = $server | replace $primary (printf "%s\n    allow %s;" $primary .) -}}
{{- end -}}
{{- $proxy := printf "location / {\n    set $operator_upstream %s;\n    proxy_pass http://$operator_upstream;\n}" $upstream -}}
{{- $log := "beta_status" -}}
{{- $cache := "\"private, no-store\"" -}}
{{- if eq $host "grafana" -}}
{{- $base = printf "%s\n%s" $base ($.Files.Get "files/grafana-cache.conf") -}}
{{- $base = printf "%s\n%s" $base ($.Files.Get "files/grafana-upstream.conf" | replace "OPERATOR_SERVICE" $upstream) -}}
{{- $proxy = $.Files.Get "files/grafana-proxy.conf" -}}
{{- $log = "grafana_status" -}}
{{- $cache = "$grafana_cache_control" -}}
{{- end -}}
{{- $server = $server | replace "# OPERATOR_PROXY" (trim $proxy | indent 4) | replace "OPERATOR_LOG" $log | replace "OPERATOR_CACHE" $cache -}}
{{- $base = printf "%s\n%s" $base $server -}}
{{- end -}}
{{- end -}}
{{- end -}}
{{- if .Values.production.playSigningSha256 -}}
{{- $links := .Files.Get "files/store-links.conf" | replace "REHEARSAL_SIGNING_FINGERPRINT" .Values.production.rehearsalSigningSha256 | replace "PLAY_SIGNING_FINGERPRINT" .Values.production.playSigningSha256 -}}
{{- $base = $base | replace "# STORE_APP_LINKS" $links -}}
{{- end -}}
{{ $base }}
{{- end -}}

{{/* Provision, mount and link the same set of dashboards for each release. */}}
{{- define "workstation.dashboards" -}}
{{- $available := dict "delivery" (and (gt (int .Values.production.senderReplicas) 0) (eq .Values.production.senderMode "firebase")) "betaInfrastructure" .Values.monitoring.betaInfrastructure "privacy" .Values.production.privacyWorkerImage "analyticsExport" .Values.production.productAnalytics.export -}}
{{- $boards := dict -}}
{{- range $uid, $board := .Files.Get "live-observability/dashboards.yaml" | fromYaml -}}
{{- if and $board.requires (not (hasKey $available $board.requires)) }}{{ fail (printf "Unknown dashboard requirement: %s" $board.requires) }}{{ end -}}
{{- if or (not $board.requires) (get $available $board.requires) -}}
{{- $_ := set $boards $uid $board -}}
{{- end -}}
{{- end -}}
{{- $boards | toJson -}}
{{- end -}}
