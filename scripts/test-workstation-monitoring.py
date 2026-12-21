#!/usr/bin/env python3
"""Exercise the actual monitoring release, including optional jobs and rollout boundaries."""
import re
from datetime import datetime, timezone
import runpy

import yaml

from workstation_test_fixture import ROOT, render_workstation, resource, resources


ORIGIN = ("--set-string", "production.origin.connectorIP=10.42.0.2,production.origin.backendCIDR=10.42.0.0/24")


def render(*overrides):
    return resources(render_workstation(*ORIGIN, *overrides))


def pod(docs, name):
    return resource(docs, "Deployment", name)["spec"]["template"]


def jobs(docs):
    config = resource(docs, "ConfigMap", "live-metrics")["data"]
    return {j["job_name"]: j for j in yaml.safe_load(config["prometheus.yaml"])["scrape_configs"]}


def alloy_sources(docs):
    policy = resource(docs, "NetworkPolicy", "telemetry-alloy")
    return {rule["ports"][0]["port"]: {peer["podSelector"]["matchLabels"]["app"] for peer in rule["from"]}
            for rule in policy["spec"]["ingress"]}


def check_api_logs(docs):
    config = resource(docs, "ConfigMap", "live-metrics")["data"]["config.alloy"]
    pipeline = config.split('loki.process "redacted" {')[1].split('local.file_match "notifications"')[0]
    parts = pipeline.split('expression = string.join([')[1].split('], "")')[0]
    pattern = re.compile("".join(re.findall(r"`([^`]+)`", parts)), re.ASCII)
    assert 'selector = `{job="spring", approved=""}`' in pipeline
    assert 'values = ["approved"]' in pipeline
    for message in (
        "API request completed (method=GET, route=/v1/friend-links/{token}/accept, status=404, durationMs=32)",
        "API request completed (method=PATCH, route=/v2/public/templates/{shareId}/interaction, status=400, durationMs=32)",
        "API retention failed (table=gdpr_support_cases, exception=DataAccessResourceFailureException)",
        "API request failed (status=503, code=SERVER_ERROR)",
        "API request failed (status=500, exception=IOException, location=app.howuliking.Test.run(Test.java:16))",
        "Analytics reconciliation failed type=SQLException",
        "Photo workspace cleanup will retry (exception=IOException)",
        "Data export download count unavailable (IOException)",
        "Moderation observation recorded",
    ):
        assert pattern.fullmatch(message)
        assert not pattern.fullmatch(message + " private-suffix")
    assert not pattern.fullmatch("API request completed (method=GET, route=/v1/me?q=private, status=200, durationMs=1)")
    assert not pattern.fullmatch("API retention failed (table=private, exception=SQLException)")
    assert not pattern.fullmatch("unrecognized failure")

    sender = config.split('loki.process "notifications" {')[1].split('loki.write "local"')[0]
    events = re.search(r'event!~"([^"]+)"', sender)[1]
    assert re.fullmatch(events, "Firebase project cooldown extended")
    assert re.fullmatch(events, "Push batch complete")
    assert not re.fullmatch(events, "Push provider failure private-suffix")
    assert 'blockedUntil = "blockedUntil"' in sender


def check_origin_logs(docs):
    config = resource(docs, "ConfigMap", "live-metrics")["data"]["config.alloy"]
    pattern = re.search(r"\^status=.*?\$", config)[0].replace("[[:space:]]", r"\s")
    ordinary = "status=200 duration=0.010 upstream=200"
    grafana = ordinary + " service=grafana connect=0.002 header=0.009"
    extended = ordinary + " connect=0.002 response=0.010 active=3 sent=157 received=41 limiter=PASSED"
    assert re.fullmatch(pattern, extended)
    assert re.fullmatch(pattern, extended.replace("PASSED", "-"))
    assert not re.fullmatch(pattern, extended + " path=/private")
    assert not re.fullmatch(pattern, extended.replace("PASSED", "private"))
    assert re.fullmatch(pattern, ordinary)
    assert re.fullmatch(pattern, grafana)
    assert re.fullmatch(pattern, "status=504 duration=60.001 upstream=504 service=grafana connect=0.001 header=-")
    assert not re.fullmatch(pattern, grafana + " path=/api/ds/query")
    assert not re.fullmatch(pattern, grafana.replace("0.009", "private"))


def check_beta_signals():
    signal = runpy.run_path(str(ROOT / "scripts/umami-beta-signals"))["signal"]
    assert signal("db", "checkpoint starting: time") is None
    assert signal("web", "ERROR private text") == "error"
    assert signal("retention", "COMMIT") == "completed"
    assert signal("db", "COMMIT") is None
    assert signal("retention", "DELETE 100") is None
    args = (*ORIGIN, "--set", "monitoring.umamiBetaSignals=true")
    assert render_workstation(*args).returncode
    assert render_workstation(*args, "--set-string", "monitoring.umamiJournalEnvironment=beta",
                              namespace="howuliking-beta").returncode
    docs = resources(render_workstation(*args, namespace="howuliking-beta"))
    spec = pod(docs, "alloy")["spec"]
    mount, = [v for v in spec["containers"][0]["volumeMounts"] if v["name"] == "umami-signals"]
    assert mount["readOnly"] and mount["mountPath"] == "/umami-signals"
    config = resource(docs, "ConfigMap", "live-metrics")["data"]["config.alloy"]
    assert "loki.source.journal" not in config
    for component in ("web", "db", "retention"):
        assert f"/umami-signals/{component}.log" in config


def check_infrastructure():
    collector = runpy.run_path(str(ROOT / "scripts/beta-infrastructure"))
    quantity = collector["quantity"]
    item = {"metadata": {"name": "postgres-0"}, "timestamp": datetime.now(timezone.utc).isoformat(),
            "containers": [{"name": "postgres", "usage": {"cpu": "250m", "memory": "32Mi"}}]}
    collector["emit_usage"]("postgres", [item])
    assert collector["metrics"] == [
        'beta_postgres_cpu{pod="postgres-0",container="postgres"} 0.25\n',
        'beta_postgres_memory{pod="postgres-0",container="postgres"} 33554432.0\n']
    item["timestamp"] = "2000-01-01T00:00:00+00:00"
    try:
        collector["emit_usage"]("postgres", [item])
    except ValueError as error:
        assert "Stale" in str(error)
    else:
        raise AssertionError("Accepted stale database usage")
    assert quantity("250m") == .25 and quantity("32Mi") == 32 * 2**20
    args = (*ORIGIN, "--set", "monitoring.betaInfrastructure=true")
    assert render_workstation(*args).returncode
    docs = resources(render_workstation(*args, namespace="howuliking-beta"))
    metrics = resource(docs, "ConfigMap", "live-metrics")["data"]
    assert "listen 127.0.0.1:19091;" in metrics["snapshot.conf"]
    assert "beta-infrastructure" in jobs(docs)
    spec = pod(docs, "prometheus")["spec"]
    snapshot, = [c for c in spec["containers"] if c["name"] == "snapshot"]
    assert snapshot["securityContext"]["readOnlyRootFilesystem"]
    assert all(v.get("readOnly") for v in snapshot["volumeMounts"] if v["name"] != "snapshot-tmp")
    assert {v["name"] for v in snapshot["volumeMounts"]} == {"snapshot", "snapshot-config", "snapshot-tmp"}


def main():
    check_infrastructure()
    check_beta_signals()
    base = render()
    check_origin_logs(base)
    data = resource(base, "ConfigMap", "live-metrics")["data"]
    bao = yaml.safe_load(data["blackbox.yaml"])["modules"]["bao"]["http"]
    assert bao["tls_config"] == {"ca_file": "/run/bao/ca.crt", "server_name": "openbao.howuliking-live.svc"}
    assert bao["fail_if_not_ssl"] and not bao["follow_redirects"]
    targets = {v["labels"]["service"]: v for v in jobs(base)["probes"]["static_configs"]}
    assert targets["openbao"]["labels"]["namespace"] == "howuliking-live"
    assert targets["openbao-member"]["targets"] == [
        "https://openbao-internal.howuliking-live.svc:8200/v1/sys/health?standbyok=true"]
    check_api_logs(base)
    data = resource(base, "ConfigMap", "live-metrics")["data"]
    assert "spring|notifications|moderation-worker" in data["sources.yaml"]
    for field, safe in (("review_event", "Moderation review incomplete"), ("review_id", "a" * 32)):
        pattern, = [line.split("`")[1] for line in data["config.alloy"].splitlines() if f"(?P<{field}>" in line]
        assert re.fullmatch(pattern, safe) and not re.fullmatch(pattern, safe + " private")
    assert r'dict \"message\" .review_event \"traceId\" .review_id' in data["config.alloy"]
    monitoring = ("prometheus", "grafana", "alertmanager", "alloy", "loki", "tempo",
                  "redis-exporter", "postgres-exporter", "blackbox")
    for option in ("production.apiReplicas=2", "monitoring.postgresDatabases={howuliking,kratos}"):
        changed = render("--set", option)
        restarted = {name for name in monitoring if pod(base, name) != pod(changed, name)}
        assert restarted == {"prometheus"}, restarted
    assert "moderation-worker" not in jobs(base)
    assert "workstation-disk" not in jobs(base)
    for service in ("redis", "pgdog", "ingress", "openmoderate"):
        container, = pod(base, service)["spec"]["containers"]
        assert all(probe in container for probe in ("startupProbe", "readinessProbe", "livenessProbe"))
    enabled = render("--set", "asyncModeration.enabled=true,tracing.senderSampleRate=0,tracing.moderationSampleRate=0",
                     "--set-json", "tracing.privacySampleRate=0.25",
                     "--set-string", "asyncModeration.secret=app-custom-review,monitoring.hostTargets[0]=10.42.0.3:9100",
                     "--set-string", f"production.privacyWorkerImage=registry.example.test/privacy@sha256:{'4' * 64}")
    assert "moderation-worker" not in alloy_sources(base)[4318]
    assert alloy_sources(enabled)[4318] == {"api", "notification-service", "moderation-worker",
                                           "privacy-worker", "privacy-archive-worker"}
    assert alloy_sources(enabled)[12345] == {"prometheus"}
    disabled = render("--set", "asyncModeration.enabled=true,production.observability=false")
    assert {"name": "RATING_TRACING_EXPORT", "value": "false"} in (
        pod(disabled, "moderation-worker")["spec"]["containers"][0]["env"])
    default_worker = render("--set", "asyncModeration.enabled=true")
    for docs, rate in ((default_worker, "0.1"), (enabled, "0")):
        env = pod(docs, "moderation-worker")["spec"]["containers"][0]["env"]
        assert {"name": "RATING_TRACING_EXPORT", "value": "true"} in env
        assert {"name": "RATING_TRACING_SAMPLE_RATE", "value": rate} in env
        assert {"name": "RATING_OTLP_TRACES_URL", "value": "http://alloy:4318/v1/traces"} in env
    assert render_workstation(*ORIGIN, "--set", "tracing.moderationSampleRate=2").returncode
    scrapes = jobs(enabled)
    assert scrapes["moderation-worker"]["authorization"]["credentials_file"] == "/run/bench/moderation"
    token = next(v for v in pod(enabled, "prometheus")["spec"]["volumes"] if v["name"] == "token")
    assert {"secret": {"name": "app-custom-review", "items": [
        {"key": "RATING_SCRAPE_TOKEN", "path": "moderation"}]}} in token["projected"]["sources"]
    host, = scrapes["workstation-disk"]["metric_relabel_configs"]
    assert host["source_labels"] == ["__name__", "mountpoint"]
    for sample in ("node_memory_MemTotal_bytes;", "node_memory_MemAvailable_bytes;",
                   "node_filesystem_avail_bytes;/srv/howuliking-hdd", "node_filesystem_readonly;/srv/howuliking-ssd"):
        assert re.fullmatch(host["regex"], sample), sample
    assert not re.fullmatch(host["regex"], "node_filesystem_size_bytes;/")
    for job, metrics in {
        "postgres": ("pg_wal_size_bytes", "pg_stat_checkpointer_num_requested_total",
                     "pg_stat_checkpointer_num_timed_total", "pg_stat_progress_vacuum_phase", "pg_stat_database_temp_bytes"),
        "redis": ("redis_mem_clients_normal", "redis_evicted_clients_total", "redis_rejected_connections_total")
    }.items():
        pattern = scrapes[job]["metric_relabel_configs"][0]["regex"]
        assert all(re.fullmatch(pattern, metric) for metric in metrics)
    args = pod(enabled, "postgres-exporter")["spec"]["containers"][0]["args"]
    statement_filter = scrapes["postgres"]["metric_relabel_configs"][0]["regex"]
    for suffix in ("calls_total", "seconds_total"):
        assert re.fullmatch(statement_filter, "pg_stat_statements_" + suffix)
    assert not re.fullmatch(statement_filter, "pg_stat_statements_query_id")
    assert "--collector.stat_statements" in args and "--collector.stat_statements.limit=100" in args
    assert not any("include_query" in arg for arg in args)
    assert {"--collector.stat_checkpointer", "--collector.stat_database", "--collector.wal"}.issubset(args)
    assert not {"--no-collector.wal", "--no-collector.stat_progress_vacuum"}.intersection(args)
    for name, rate in (("notification-service", "0"), ("privacy-worker", "0.25"),
                       ("privacy-archive-worker", "0.25"), ("api", "0.1")):
        env = pod(enabled, name)["spec"]["containers"][0]["env"]
        assert {"name": "RATING_TRACING_SAMPLE_RATE", "value": rate} in env, name
    assert render_workstation(*ORIGIN, "--set", "tracing.senderSampleRate=2").returncode
    for docs, secret in ((base, "app-api"), (enabled, "app-custom-review")):
        env = pod(docs, "openmoderate")["spec"]["containers"][0]["env"]
        key = next(v for v in env if v["name"] == "OPENMODERATE_API_KEY")
        assert key["valueFrom"]["secretKeyRef"] == {"name": secret, "key": "RATING_MODERATION_API_KEY"}
    image, trial = (ROOT / "Dockerfile").read_text().split("FROM api-base AS api-local")
    assert "FROM api-base AS api\n" in image and "tesseract-ocr" not in image
    assert "tesseract-ocr" in trial and "FROM api-local AS api-ocr" in trial
    print("Monitoring rollouts, credentials, scrape filters, probes and worker settings: OK")


if __name__ == "__main__":
    main()
