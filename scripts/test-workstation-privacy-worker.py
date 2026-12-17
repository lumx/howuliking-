#!/usr/bin/env python3
"""Verify that rolling the API leaves the private privacy worker on its own image."""

from workstation_test_fixture import render_workstation, resource, resources


WORKER = f"registry.example.test/privacy-worker@sha256:{'2' * 64}"


def main():
    origin = ("--set-string", "production.origin.connectorIP=10.42.0.2",
              "--set-string", "production.origin.backendCIDR=10.42.0.0/24")
    legacy = resources(render_workstation(*origin))
    assert not any(doc["metadata"]["name"] in ("privacy-worker", "privacy-archive-worker") for doc in legacy)
    legacy_env = resource(legacy, "Deployment", "api")["spec"]["template"]["spec"]["containers"][0]["env"]
    assert {"name": "RATING_PRIVACY_JOBS_ENABLED", "value": "true"} in legacy_env
    option = ("--set-string", f"production.privacyWorkerImage={WORKER}",
              "--set-string", "production.privacyWorkerCaConfigMap=app-origin-ca")
    original = resources(render_workstation(*origin, *option))
    changed = resources(render_workstation(
        *origin, *option, "--set-string", f"images.api=registry.example.test/api@sha256:{'3' * 64}"))

    assert resource(original, "Deployment", "api") != resource(changed, "Deployment", "api")
    api_env = resource(changed, "Deployment", "api")["spec"]["template"]["spec"]["containers"][0]["env"]
    assert {"name": "RATING_PRIVACY_JOBS_ENABLED", "value": "false"} in api_env
    names = ("privacy-worker", "privacy-archive-worker")
    for name in names:
        worker = resource(original, "Deployment", name)
        assert worker == resource(changed, "Deployment", name)
        pod = worker["spec"]["template"]["spec"]
        container, = pod["containers"]
        assert container["image"] == WORKER and "args" not in container
        archive = name == "privacy-archive-worker"
        env = {e["name"]: e for e in container["env"]}
        assert env["RATING_PRIVACY_ARCHIVE_ENABLED"]["value"] == str(archive).lower()
        assert env["RATING_PRIVACY_MAINTENANCE_ENABLED"]["value"] == str(not archive).lower()
        assert ("SPRING_MAIL_PASSWORD" not in env) == archive
        assert pod["terminationGracePeriodSeconds"] >= 240
        assert pod["initContainers"][0]["image"] == WORKER
        assert "+ " not in pod["initContainers"][0]["args"][0]
        assert any(v.get("configMap", {}).get("name") == "app-origin-ca" for v in pod["volumes"])
        assert resource(changed, "Service", name + "-pods")["spec"]["clusterIP"] == "None"
        policy = resource(changed, "NetworkPolicy", "telemetry-" + name)
        assert policy["spec"]["ingress"][0]["from"] == [{"podSelector": {"matchLabels": {"app": "prometheus"}}}]
    for name in ("origin", "pgdog"):
        policy = resource(changed, "NetworkPolicy", name)
        peers = [peer["podSelector"] for rule in policy["spec"]["ingress"]
                 for peer in rule.get("from", []) if "podSelector" in peer]
        allowed = {p.get("matchLabels", {}).get("app") for p in peers}
        allowed.update(app for p in peers for expr in p.get("matchExpressions", [])
                       if expr["key"] == "app" and expr["operator"] == "In" for app in expr["values"])
        assert set(names) <= allowed
    config = resource(changed, "ConfigMap", "live-metrics")["data"]
    assert all(f"job_name: {name}" in config["prometheus.yaml"] for name in names)
    assert "PrivacyWorkerUnavailable" in config["site-alerts.yaml"]
    assert "rating_privacy_queue_pending" in resource(changed, "ConfigMap", "live-dashboards")["data"]["push-delivery.json"]
    invalid = render_workstation(
        *origin, "--set-string", "production.privacyWorkerImage=registry.example.test/privacy-worker:latest")
    assert invalid.returncode != 0
    print("Privacy worker image pin, API rollout isolation, private network and health settings: OK")


if __name__ == "__main__":
    main()
