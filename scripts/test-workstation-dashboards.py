#!/usr/bin/env python3
"""Check dashboard layout and metric selection across workstation profiles."""
import contextlib
import io
import json
import re
import runpy
import subprocess

import yaml

from workstation_test_fixture import CHART, ROOT, helm_cli, render_workstation, resource, resources


verifier = runpy.run_path(str(ROOT / "scripts/workstation-grafana"))
query_panels = verifier["query_panels"]
expressions = verifier["expressions"]


def check_layout(board):
    occupied = set()
    ids = set()
    for panel in query_panels(board):
        label = f"{board['uid']} / {panel['title']}"
        assert panel["id"] not in ids, label
        ids.add(panel["id"])
        grid = panel["gridPos"]
        x, y, w, h = (grid[k] for k in ("x", "y", "w", "h"))
        assert 0 <= x < x + w <= 24 and 0 <= y < y + h, label
        cells = {(i, j) for i in range(x, x + w) for j in range(y, y + h)}
        assert occupied.isdisjoint(cells), f"Overlapping panel: {label}"
        occupied.update(cells)


def render(*overrides, namespace="howuliking-live"):
    docs = resources(render_workstation(
        "--set-string", "production.origin.connectorIP=10.42.0.2,production.origin.backendCIDR=10.42.0.0/24",
        *overrides, namespace=namespace))
    metrics = resource(docs, "ConfigMap", "live-metrics")["data"]
    prom = yaml.safe_load(metrics["prometheus.yaml"])
    jobs = prom["scrape_configs"]
    sources = {s["uid"]: s for s in yaml.safe_load(metrics["sources.yaml"])["datasources"]}
    assert sources["prometheus"]["jsonData"]["timeInterval"] == prom["global"]["scrape_interval"]
    assert sources["loki"]["jsonData"]["derivedFields"][0]["datasourceUid"] == "tempo"
    reverse = sources["tempo"]["jsonData"]["tracesToLogsV2"]
    assert reverse["datasourceUid"] == "loki" and reverse["customQuery"]
    assert reverse["query"] == '{job=~"spring|notifications|moderation-worker"} |= "$${__span.traceId}"'
    files = resource(docs, "ConfigMap", "live-dashboards")["data"]
    boards = {name.removesuffix(".json"): json.loads(data) for name, data in files.items()}
    for uid, board in boards.items():
        assert board["uid"] == uid
        check_layout(board)
        for panel in query_panels(board):
            if panel["type"] == "text":
                assert uid == "site-overview" and not panel["targets"]
                continue
            assert panel["description"].strip(), panel["title"]
            for target in panel["targets"]:
                assert target["datasource"]["uid"] in sources
                assert all(expressions(board, target["expr"])), panel["title"]
                if panel["type"] == "stat":
                    assert target["instant"] and not target["range"]
                elif panel["type"] == "logs":
                    assert target["maxLines"] == 200
                elif target["datasource"]["uid"] == "loki":
                    assert panel["interval"] == "30s"
                if "probe_ssl_earliest_cert_expiry" in target["expr"]:
                    assert panel["type"] == "stat" and panel["options"]["textMode"] == "value_and_name"
    destinations = []
    for panel in boards["site-overview"]["panels"]:
        if panel["type"] == "text":
            targets = re.findall(r"/d/([a-z-]+)\?from=\$\{__from\}&to=\$\{__to\}", panel["options"]["content"])
            assert targets and all(panel["title"] in boards[target]["tags"] for target in targets)
            destinations.extend(targets)
    assert sorted(destinations) == sorted(set(boards) - {"site-overview"})
    for uid, board in boards.items():
        assert board["panels"] and not any(p["type"] == "row" for p in board["panels"])
        if uid != "site-overview":
            assert board["links"][0]["url"] == "/d/site-overview"
        for link in board["links"]:
            if link["type"] == "link":
                assert link["keepTime"] and link["url"].removeprefix("/d/") in boards
    assert options(boards["site-telemetry"], "component") == {job["job_name"] for job in jobs}
    probes = next(job["static_configs"] for job in jobs if job["job_name"] == "probes")
    assert options(boards["site-overview"], "endpoint") == {p["labels"]["service"] for p in probes}
    return boards


def options(board, name):
    variable = next(v for v in board["templating"]["list"] if v["name"] == name)
    return set(variable["query"].split(","))


def queries(board):
    return " ".join(t["expr"] for p in query_panels(board) for t in p["targets"])


def check_verifier():
    has_samples = verifier["has_samples"]
    def reply(kind, result):
        return {"status": "success", "data": {"resultType": kind, "result": result}}

    assert has_samples(reply("vector", [{"value": [0, "0"]}]))
    assert not has_samples(reply("vector", [{"value": [0, "NaN"]}]))
    assert has_samples(reply("matrix", [{"values": [[0, "NaN"], [1, "0"]]}]))
    assert has_samples(reply("streams", [{"values": [["0", "test"]]}]))
    assert not has_samples(reply("streams", []))
    board = {"templating": {"list": []}, "panels": [
        {"id": 7, "datasource": {"uid": "prometheus"}, "targets": [{"expr": "up"}]}]}

    def get(path, **params):
        if path == "/api/search":
            return [{"uid": "board", "folderTitle": "test"}]
        if path == "/api/datasources":
            return [{"uid": name, "type": name} for name in ("prometheus", "loki", "tempo")]
        if path == "/api/dashboards/uid/board":
            return {"dashboard": board}
        return reply("vector", [])

    output = io.StringIO()
    with contextlib.redirect_stdout(output):
        verifier["check_dashboards"](get, {"board": "test"}, {"board": board})
    assert "board/7" in output.getvalue()
    latency = {"templating": {"list": []}, "panels": [
        {"id": 8, "type": "timeseries", "datasource": {"uid": "prometheus"},
         "targets": [{"expr": "api_route:request_seconds:p95"}]}]}
    ranges = []

    def range_get(path, **params):
        if path == "/api/dashboards/uid/board":
            return {"dashboard": latency}
        if path.endswith("/query_range"):
            ranges.append(params)
            return reply("matrix", [{"values": [[0, "0.5"]]}])
        return get(path, **params)

    with contextlib.redirect_stdout(io.StringIO()):
        verifier["check_dashboards"](range_get, {"board": "test"}, {"board": latency})
    window, = ranges
    assert window["end"] - window["start"] == 86400 and window["step"] == 240
    try:
        verifier["check_dashboards"](get, {"board": "test"}, {"board": {"panels": []}})
    except ValueError as error:
        assert "differ" in str(error)
    else:
        raise AssertionError("A stale dashboard passed verification")
    checks = verifier["signal_checks"](["spring", "moderation-worker", "notifications", "privacy-worker",
                                        "postgres", "redis"], True, ["kratos", "howuliking"])
    assert 'lane="maintenance"' in checks["privacy-worker rating_privacy_snapshot_timestamp_seconds"]
    for key in ("postgres pg_wal_size_bytes", "postgres pg_stat_checkpointer_num_timed_total",
                "postgres pg_stat_checkpointer_num_requested_total", "redis redis_evicted_clients_total",
                "redis redis_mem_clients_normal", "moderation-worker rating_moderation_oldest_exhausted_seconds",
                "moderation-worker rating_moderation_oldest_appeal_seconds", "notifications push_acceptance_latency_seconds_bucket"):
        assert "timestamp(" in checks[key] and "on(job, instance)" in checks[key]
    for database in ("kratos", "howuliking"):
        assert 'postgres pg_stat_database_temp_bytes{datname="' + database + '"}' in checks
    assert ">= 4" in checks["moderation-worker rating_moderation_reviews_total"]
    assert ">= 3" in checks["moderation-worker rating_photo_image_checks_total"]
    assert "notifications push_batches_active" in checks
    assert "notifications push_batches_active" not in verifier["signal_checks"](["notifications"], False)


def check_benchmark_panels():
    def panels(*options):
        render = subprocess.run(
            [helm_cli(), "template", "bench", str(CHART), "-n", "howuliking-bench",
             "--set", "monitoring.enabled=true", *options],
            cwd=ROOT, capture_output=True, text=True, timeout=60,
        )
        files = resource(resources(render), "ConfigMap", "bench-metrics")["data"]
        return {name: {p["id"] for p in json.loads(files[name])["panels"]}
                for name in ("beta-reliability.json", "beta-photo-and-product.json", "push-delivery.json")}

    defaults = panels()
    assert defaults["beta-reliability.json"].isdisjoint({8, 9, 10, 11})
    assert defaults["beta-photo-and-product.json"].isdisjoint({8, 9, 11, 12, 13, 14})
    assert 14 not in defaults["push-delivery.json"]
    assert 1 in defaults["beta-reliability.json"] and 10 in defaults["beta-photo-and-product.json"]

    model_host = "moderationShadow.privateIP=192.168.50.30,moderationShadow.textURL=http://192.168.50.30"
    shadow = panels("-f", str(CHART / "values-moderation-trial.yaml"), "--set-string", model_host + ":11434")
    assert shadow["beta-photo-and-product.json"] - defaults["beta-photo-and-product.json"] == {11, 12, 13}
    enabled = panels("-f", str(CHART / "values-moderation-enforcement.yaml"), "--set-string", model_host + ":19441",
                     "--set", "moderation=model,sender.enqueue=true,analytics.enabled=true,analytics.export=true",
                     "--set-string", "monitoring.hostTargets[0]=10.42.0.3:9100")
    assert enabled["beta-reliability.json"] - defaults["beta-reliability.json"] == {8, 9, 10, 11}
    assert enabled["beta-photo-and-product.json"] - defaults["beta-photo-and-product.json"] == {8, 9, 11, 12, 13, 14}
    assert enabled["push-delivery.json"] - defaults["push-delivery.json"] == {14}


def main():
    check_verifier()
    for path in (ROOT / "config/observability/dashboards").glob("*.json"):
        check_layout(json.loads(path.read_text()))
    check_benchmark_panels()

    invited = render()
    assert set(invited) == {"site-overview", "site-api", "site-postgres", "push-delivery", "site-logs",
                            "site-jvm", "site-services", "site-spring", "site-database", "site-endpoints", "site-redis",
                            "site-nginx", "site-telemetry", "site-photos", "site-moderation"}
    live = render("--set", "monitoring.betaInfrastructure=true", namespace="howuliking-beta")
    assert set(live) == set(invited) | {"site-infrastructure", "site-kubernetes", "site-host", "site-docker"}
    board = live["site-infrastructure"]
    assert "beta_helm_release_seconds" in board["annotations"]["list"][0]["expr"]
    assert "beta_helm_failed" in queries(board)
    assert "beta_gpu_utilization_ratio" in queries(live["site-host"])
    assert "beta_host_cpu_seconds_total" in queries(live["site-host"])
    assert "beta_docker_cpu_seconds_total" in queries(live["site-docker"])
    assert "beta_pod_last_oom" in queries(live["site-kubernetes"])
    assert "beta_postgres_cpu" in queries(live["site-database"])
    assert "beta_postgres_cpu" not in queries(invited["site-database"])
    assert "pg_stat_statements_seconds_total" in queries(invited["site-database"])
    assert "beta_pod_cpu" in queries(live["site-kubernetes"])
    spring = live["site-spring"]
    assert "application_ready_time_seconds" in queries(spring) and "hikaricp_connections_pending" in queries(spring)
    for uid in ("site-services", "site-jvm", "site-spring"):
        runtime = live[uid]
        assert [v["name"] for v in runtime["templating"]["list"]] == ["job", "replica"]
        assert all('instance=~`${replica:regex}`' in t["expr"] for p in query_panels(runtime) for t in p["targets"])
        assert sum(bool(link.get("includeVars")) for link in runtime["links"]) == 2
    jvm = live["site-jvm"]
    job, replica = jvm["templating"]["list"]
    assert job["type"] == replica["type"] == "query" and "${job:regex}" in replica["query"]
    for panel in query_panels(jvm):
        target, = panel["targets"]
        assert '{{instance}}' in target["legendFormat"] and 'instance=~`${replica:regex}`' in target["expr"]
    cpu = next(p for p in query_panels(jvm) if p["title"] == "Process CPU utilization")
    one, fleet = expressions(jvm, cpu["targets"][0]["expr"], {"job": "spring", "replica": "10.0.0.2:8080"})
    assert "10[.]0[.]0[.]2:8080" in one and "10[.]" not in fleet
    assert all(p["type"] != "row" for p in live["site-endpoints"]["panels"])
    assert "api_route:request_seconds:p95" in queries(live["site-endpoints"])
    api = queries(live["site-endpoints"])
    assert "http_server_requests_seconds_bucket" not in api
    assert all(f"api_route:request_seconds:p{q}" in api for q in (50, 95, 99))
    for panel in query_panels(live["site-endpoints"]):
        if ":request_seconds:p" in panel["targets"][0]["expr"]:
            assert panel["maxDataPoints"] <= 360
            assert panel["links"][0]["url"].startswith("/explore?")
    assert "rating_privacy_" not in queries(invited["push-delivery"])
    service, signal = invited["site-logs"]["templating"]["list"]
    assert service["current"]["value"] == ["$__all"]
    assert "completed" not in signal["current"]["value"]
    assert set(signal["current"]["value"]) <= options(invited["site-logs"], "signal")
    assert "umami-web" not in options(invited["site-logs"], "service")
    assert "service=grafana" not in queries(invited["site-telemetry"])
    assert 'rating_photo_image_checks_total{job="spring"}' in queries(invited["site-moderation"])
    assert 'job="spring",operation="photo.moderate"' in queries(invited["site-moderation"])
    assert "rating_visual_" not in queries(invited["site-moderation"])
    assert "site-analytics" not in invited
    assert "push_provider_wait" not in queries(invited["push-delivery"])
    assert 'up{job="notifications"}' in queries(invited["push-delivery"])

    for metric in ("rating_photo_upload_dispatch_delay_seconds_bucket", "rating_photo_upload_completion_seconds_bucket"):
        assert metric in queries(invited["site-photos"])
    store = render("--set", "privateBetaModeration.prePublish=true,privateBetaModeration.observeOnly=false,"
                   "ppocr.enabled=true,ppocr.observeOnly=true,visualShadow.privateIP=10.42.0.4",
                   "--set-string", f"images.ppocr=registry.example.test/ocr@sha256:{'2' * 64}")
    for metric in ("rating_photo_prepublish_checks_total", "rating_photo_malware_total", 'operation="photo.pre_publish"'):
        assert metric in queries(store["site-photos"])
        assert metric not in queries(invited["site-photos"])

    enabled = render(
        "--set-string", "production.observabilityAccess.grafanaHost=grafana.edge.test,"
                        "production.observabilityAccess.team=test-team,production.observabilityAccess.audience=" + "a" * 64,
        "--set", "asyncModeration.enabled=true,production.senderMode=firebase,ppocr.enabled=true,ppocr.observeOnly=true",
        "--set", "production.productAnalytics.enabled=true,production.productAnalytics.export=true",
        "--set-string", "monitoring.umamiJournalEnvironment=synthetic",
        "--set-string", "monitoring.hostTargets[0]=10.42.0.3:9100,visualShadow.privateIP=10.42.0.4",
        "--set-string", f"ppocr.image=registry.example.test/ocr@sha256:{'2' * 64}",
        "--set-string", f"production.privacyWorkerImage=registry.example.test/privacy@sha256:{'3' * 64}")
    assert {"umami-web", "umami-db", "umami-retention"} <= options(enabled["site-logs"], "service")
    assert "site-privacy" in enabled and "site-analytics" in enabled
    api = queries(enabled["site-moderation"])
    analytics = queries(enabled["site-analytics"])
    assert "time() - (max(rating_analytics_export_last_success_seconds" in analytics
    assert queries(enabled["site-nginx"]).count('!= " service=grafana "') == 2
    assert queries(enabled["site-telemetry"]).count('|= " service=grafana "') == 2
    assert 'job="moderation-worker",operation="photo.moderate"' in api
    assert 'rating_photo_image_checks_total{job="moderation-worker"}' in api
    admission = queries(enabled["site-api"])
    assert "rating_api_admission_queued" in admission and "rating_api_admission_wait_seconds_count" in admission
    assert "rating_moderation_reviews_total" in api and "rating_moderation_oldest_pending_seconds" in api
    assert "No recorded reviews" not in api
    assert "No recorded outcomes" in queries(enabled["site-privacy"])
    for metric in ("otelcol_exporter_sent_spans_total", "tempo_distributor_spans_received_total",
                   "tempo_discarded_spans_total", "loki_write_dropped_entries_total"):
        assert metric in queries(enabled["site-telemetry"])
    assert "rating_visual_shadow_decisions_total" in api and "rating_visual_ocr_checks_total" in api
    for model in ("shadow", "ocr"):
        for suffix in ("count", "sum"):
            assert f'rating_visual_{model}_duration_seconds_{suffix}{{job="moderation-worker"}}' in api
    assert "rating_visual_shadow_skipped_total" not in api and "rating_analytics_export_failures_total" in analytics
    for metric in ("rating_analytics_export_acquire_seconds_max", "rating_analytics_export_primary_seconds_max"):
        assert metric in analytics and "site-analytics" not in invited
    assert "site-firebase" not in invited
    for metric in ("push_provider_wait", "push_acceptance_latency_seconds_bucket", "push_retry_attempts_total",
                   "push_devices_total"):
        assert metric in queries(enabled["site-firebase"])
        assert metric not in queries(enabled["push-delivery"])
    for metric in ("push_batches_active", "push_expired_total", "push_worker_wakeups_total",
                   "push_intents_expanded_total", "push_deliveries_claimed_total"):
        assert metric in queries(enabled["push-delivery"])
        assert metric not in queries(invited["push-delivery"])
        assert metric not in queries(enabled["site-firebase"])
    for uid, span in (("site-moderation", "moderation.review"), ("push-delivery", "push.dispatch"),
                      ("site-firebase", "push.provider.send")):
        assert any(span in link["url"] for p in query_panels(enabled[uid]) for link in p.get("links", []))
        assert any(p["type"] == "logs" for p in query_panels(enabled[uid]))
    assert "rating_moderation_incomplete_total" in api and "rating_moderation_dispatch_delay" in api
    assert "node_filesystem_avail_bytes" in queries(enabled["site-telemetry"])
    assert 'lane="maintenance"' in queries(enabled["site-privacy"])
    assert 'lane="archive"' in queries(enabled["site-privacy"])

    minimal = render("--set", "production.deferModeration=true,production.workstationMedia=false,"
                     "privateBetaModeration.singleOwner=false,privateBetaModeration.observeOnly=false")
    assert not options(minimal["site-logs"], "service").intersection({"storage", "openmoderate"})
    assert "photo.moderate" not in queries(minimal["site-moderation"])
    print("Grafana layouts, sources, filters and optional panels: OK")


if __name__ == "__main__":
    main()
