#!/usr/bin/env python3
"""Regression checks for the workstation chart's rendered pod restrictions."""
import subprocess

import yaml

from workstation_test_fixture import CHART, IMAGES, helm_cli, render_workstation, resources


WORKLOAD_KINDS = {"Deployment", "StatefulSet", "Job", "CronJob", "DaemonSet"}
TOKEN_EXCEPTION = "alloy"  # Alloy reads Kubernetes pod logs in the live profile.
ROOT_ENTRYPOINT_EXCEPTION = {
    ("postgres", "postgres"): "official PostgreSQL entrypoint owns the data directory",
    ("standby", "postgres"): "official PostgreSQL entrypoint owns the data directory",
}
ROOT_CAPABILITY_EXCEPTIONS = {
    ("ingress", "ingress"): ("nginx entrypoint drops to its worker user", {"CHOWN", "SETUID", "SETGID", "KILL"}),
    ("ingress", "nginx"): ("nginx entrypoint drops to its worker user", {"CHOWN", "SETUID", "SETGID", "KILL"}),
    ("redis", "redis"): ("Redis Alpine entrypoint fixes ownership and drops user", {"CHOWN", "SETUID", "SETGID"}),
}
VOLUME_ACCESS_EXCEPTION = {
    ("storage", "storage"): ("SeaweedFS fixes volume ownership and switches to seaweed",
                             {"CHOWN", "DAC_OVERRIDE", "SETUID", "SETGID"}),
}
KNOWN_IMAGE_USERS = {
    ("api-a", "private-dns"): 10001, ("api-b", "private-dns"): 10001, ("moderation-worker", "private-dns"): 10001,
    ("api", "api"): 10001, ("api-a", "api"): 10001, ("api-b", "api"): 10001,
    ("app-migrate", "migrate"): 10001, ("native-migrate-1", "migrate"): 10001,
    ("api-a", "migrate"): 10001, ("api-b", "migrate"): 10001,
    ("kratos", "migrate-identities"): 10000, ("kratos", "kratos"): 10000,
    ("notification-service", "migrate"): 10001, ("notification-service", "notification-service"): 10001,
    ("moderation-worker", "origin-ca"): 10001, ("moderation-worker", "moderation-worker"): 10001,
    ("privacy-worker", "origin-ca"): 10001, ("privacy-worker", "privacy-worker"): 10001,
    ("privacy-archive-worker", "origin-ca"): 10001,
    ("privacy-archive-worker", "privacy-archive-worker"): 10001,
    ("clamav", "clamav"): 10001, ("freshclam", "freshclam"): 10001,
    ("openmoderate", "openmoderate"): 1000, ("ppocr", "ppocr"): 10001,
    ("glitchtip", "glitchtip"): 5000, ("moderation-fixture", "moderation-fixture"): 65534,
    ("blackbox", "blackbox"): 65534, ("prometheus", "prometheus"): 65534,
    ("alertmanager", "alertmanager"): 65534, ("loki", "loki"): 10001,
    ("tempo", "tempo"): 10001, ("grafana", "grafana"): 472,
    ("postgres-exporter", "metrics-roles"): 999,
}
NON_ROOT_NOT_ASSERTED = {
    ("alloy", "alloy"): "live log reader uses the image's host-reader identity",
    ("redis-exporter", "redis-exporter"): "external image user is not pinned in this chart",
    ("postgres-exporter", "postgres-exporter"): "external image user is not pinned in this chart",
    ("pgdog", "pgdog"): "external image user is not pinned in this chart",
    ("mailpit", "mailpit"): "external image user is not pinned in this chart",
}


def workload_documents(documents):
    """Keep chart-owned workloads; OpenBao's packaged subchart owns its own objects."""
    return [document for document in documents
            if document.get("kind") in WORKLOAD_KINDS
            and document.get("metadata", {}).get("labels", {}).get("app.kubernetes.io/name") != "openbao"]


def containers(document):
    pod = document["spec"]["template"]["spec"]
    return pod, [*pod.get("initContainers", []), *pod.get("containers", [])]


def assert_restricted(documents, profile):
    workloads = workload_documents(documents)
    assert len(workloads) >= (19 if profile == "invited" else 16), (profile, len(workloads))
    entries = 0
    exceptions = []
    for workload in workloads:
        name = workload["metadata"]["name"]
        pod, workload_containers = containers(workload)
        pod_security = pod.get("securityContext", {})
        assert pod_security.get("seccompProfile", {}).get("type") == "RuntimeDefault", (profile, name)
        if name != TOKEN_EXCEPTION or profile != "invited":
            assert pod.get("automountServiceAccountToken") is False, (profile, name)
        for container in workload_containers:
            entries += 1
            container_name = container["name"]
            key = (name, container_name)
            budget = container["resources"]
            assert {"cpu", "memory"} <= budget["requests"].keys(), (profile, key)
            assert "memory" in budget["limits"], (profile, key)
            if container_name == "postgres":
                assert profile == "workstation"
                settings = set(container["args"])
                assert {"shared_buffers=1GB", "effective_cache_size=3GB", "autovacuum_work_mem=32MB",
                        "track_io_timing=on", "track_wal_io_timing=on", "wal_compression=lz4",
                        "pg_stat_statements.track_utility=off"} <= settings, key
            security = container.get("securityContext", {})
            if key in ROOT_ENTRYPOINT_EXCEPTION:
                exceptions.append(f"{name}/{container_name}: {ROOT_ENTRYPOINT_EXCEPTION[key]}")
                assert security.get("allowPrivilegeEscalation") is False, (profile, name, container_name)
                assert not security.get("privileged"), (profile, name, container_name)
                continue
            if key in ROOT_CAPABILITY_EXCEPTIONS or key in VOLUME_ACCESS_EXCEPTION:
                reason, capabilities = (ROOT_CAPABILITY_EXCEPTIONS | VOLUME_ACCESS_EXCEPTION)[key]
                assert security.get("runAsUser") == 0, (profile, name, container_name)
                assert security.get("runAsGroup") == 0, (profile, name, container_name)
                assert security.get("allowPrivilegeEscalation") is False, (profile, name, container_name)
                assert security.get("capabilities", {}).get("drop") == ["ALL"], (profile, name, container_name)
                assert set(security["capabilities"].get("add", [])) == capabilities, (profile, name, container_name)
                exceptions.append(f"{name}/{container_name}: {reason}")
                continue
            assert security.get("allowPrivilegeEscalation") is False, (profile, name, container_name)
            assert security.get("capabilities", {}).get("drop") == ["ALL"], (profile, name, container_name)
            assert not security["capabilities"].get("add"), (profile, name, container_name)
            if container_name == "private-dns":
                assert pod_security.get("fsGroup") == 10001, (profile, name)
            if key in KNOWN_IMAGE_USERS:
                expected_user = KNOWN_IMAGE_USERS[key]
                effective = {**pod_security, **security}
                assert effective.get("runAsNonRoot") is True, (profile, name, container_name)
                assert effective.get("runAsUser") == expected_user, (profile, name, container_name)
            else:
                assert key in NON_ROOT_NOT_ASSERTED, (profile, name, container_name)
                exceptions.append(f"{name}/{container_name}: {NON_ROOT_NOT_ASSERTED[key]}")
    assert entries >= (22 if profile == "invited" else 20), (profile, entries)
    return len(workloads), entries, exceptions


def render_workstation_profile():
    command = [helm_cli(), "template", "app", str(CHART), "-n", "howuliking-bench",
               "-f", str(CHART / "values-workstation.yaml"),
               "--set", "moderation=fixture",
               "--set-string", "nativeHost=10.42.0.4"]
    return subprocess.run(command, capture_output=True, text=True, timeout=60)


def main():
    invited = render_workstation(
        "--set-string", "production.origin.connectorIP=10.42.0.2",
        "--set-string", "production.origin.backendCIDR=10.42.0.0/24",
        "--set", "asyncModeration.enabled=true,production.crashReporting.enabled=true",
        "--set-string", "asyncModeration.originCaConfigMap=app-origin-ca",
        "--set-string", "production.privacyWorkerImage=registry.example.test/privacy@sha256:" + "2" * 64,
        "--set-string", "production.privacyWorkerCaConfigMap=app-privacy-ca",
        "--set", "production.crashReporting.projectIDs[0]=1",
        "--set", "ppocr.enabled=true,ppocr.observeOnly=true",
        "--set-string", "visualShadow.privateIP=10.42.0.1",
        images=IMAGES + ("glitchtip", "ppocr"),
    )
    invited_documents = resources(invited)
    invited_count, invited_entries, invited_exceptions = assert_restricted(invited_documents, "invited")

    store = render_workstation(
        "-f", str(CHART.parents[2] / "workstation/values-store-beta.yaml"),
        "--set-string", "production.origin.connectorIP=10.42.0.2,production.origin.backendCIDR=10.42.0.0/24",
        "--set-string", "visualShadow.privateIP=10.42.0.1",
        images=IMAGES + ("ppocr",),
    )
    assert_restricted(resources(store), "invited")

    workstation = render_workstation_profile()
    assert workstation.returncode == 0, workstation.stderr
    workstation_documents = [document for document in yaml.safe_load_all(workstation.stdout)
                             if isinstance(document, dict)]
    workstation_count, workstation_entries, workstation_exceptions = assert_restricted(workstation_documents, "workstation")

    print("Pod hardening: %d invited workloads/%d containers, %d workstation workloads/%d containers; exceptions: %s" %
          (invited_count, invited_entries, workstation_count, workstation_entries,
           ", ".join(sorted(set(invited_exceptions + workstation_exceptions)))))


if __name__ == "__main__":
    main()
