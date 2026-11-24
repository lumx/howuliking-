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
  env:
    - {name: RATING_MIGRATION_JDBC_URL, value: "jdbc:postgresql://postgres:5432/howuliking"}
    - {name: RATING_MIGRATION_USER, value: bench}
    {{- include "bench.secret" (list "RATING_MIGRATION_PASSWORD" "BENCH_DB_PASSWORD") | nindent 4 }}
{{- end -}}

{{- define "bench.storageTLS" -}}
- name: certificate
  secret:
    secretName: {{ ternary "device-tls" "bench-ingress" (ne .Values.device.domain "") }}
    items: [{key: {{ ternary "tls.crt" "server.crt" (ne .Values.device.domain "") }}, path: server.crt}, {key: {{ ternary "tls.key" "server.key" (ne .Values.device.domain "") }}, path: server.key}]
{{- end -}}

{{- define "bench.identityDSN" -}}
- name: KRATOS_DB_PASSWORD
  valueFrom: {secretKeyRef: {name: bench-identity-db, key: password}}
- {name: DSN, value: "postgres://kratos:$(KRATOS_DB_PASSWORD)@postgres:5432/kratos?sslmode=disable"}
{{- end -}}

{{- define "app.nginxMain" -}}
worker_processes 2;
events { worker_connections 4096; }
http {
    include /etc/nginx/mime.types;
    access_log off;
    include /etc/nginx/conf.d/*.conf;
}
{{- end -}}
