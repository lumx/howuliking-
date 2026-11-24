{{- define "bench.secret" -}}
- name: {{ index . 0 }}
  valueFrom:
    secretKeyRef: {name: bench-credentials, key: {{ index . 1 }}}
{{- end -}}

{{- define "bench.migration" -}}
- name: migrate
  image: {{ .Values.images.migrate }}
  imagePullPolicy: IfNotPresent
  env:
    - {name: RATING_MIGRATION_JDBC_URL, value: "jdbc:postgresql://postgres:5432/howuliking"}
    - {name: RATING_MIGRATION_USER, value: bench}
    {{- include "bench.secret" (list "RATING_MIGRATION_PASSWORD" "BENCH_DB_PASSWORD") | nindent 4 }}
{{- end -}}

{{- define "bench.storageTLS" -}}
- name: tls
  secret:
    secretName: bench-ingress
    items: [{key: server.crt, path: server.crt}, {key: server.key, path: server.key}]
{{- end -}}

{{- define "bench.identityDSN" -}}
- name: KRATOS_DB_PASSWORD
  valueFrom: {secretKeyRef: {name: bench-identity-db, key: password}}
- {name: DSN, value: "postgres://kratos:$(KRATOS_DB_PASSWORD)@postgres:5432/kratos?sslmode=disable"}
{{- end -}}
