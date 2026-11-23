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
