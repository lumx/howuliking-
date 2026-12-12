#!/usr/bin/env python3
"""Exercise the actual monitoring release, including optional jobs and rollout boundaries."""
import re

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


def check_origin_logs(docs):
    config = resource(docs, "ConfigMap", "live-metrics")["data"]["config.alloy"]
    pattern = re.search(r"\^status=.*?\$", config)[0].replace("[[:space:]]", r"\s")
    ordinary = "status=200 duration=0.010 upstream=200"
    grafana = ordinary + " service=grafana connect=0.002 header=0.009"
    assert re.fullmatch(pattern, ordinary)
    assert re.fullmatch(pattern, grafana)
    assert re.fullmatch(pattern, "status=504 duration=60.001 upstream=504 service=grafana connect=0.001 header=-")
    assert not re.fullmatch(pattern, grafana + " path=/api/ds/query")
    assert not re.fullmatch(pattern, grafana.replace("0.009", "private"))


def main():
    base = render()
    check_origin_logs(base)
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
