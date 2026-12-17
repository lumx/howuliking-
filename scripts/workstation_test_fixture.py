"""Shared fixture inputs for local Helm render checks."""
import os
from pathlib import Path
import shutil
import subprocess

import yaml


ROOT = Path(__file__).resolve().parents[1]
CHART = ROOT / "config/benchmarks/workstation/chart"
INVITED_VALUES = ROOT / "config/workstation/values-invited.yaml"
IMAGES = ("api", "migrate", "sender", "nginx", "kratos", "redis", "pgdog", "model", "storage",
          "prometheus", "grafana", "loki", "tempo", "alloy", "alertmanager", "blackbox",
          "postgres-exporter", "redis-exporter")


REVIEWER_ACCESS = ("production.moderationWeb.enabled=true,production.moderationWeb.team=review-fixture,"
                   "production.moderationWeb.audience=" + "a" * 64)


def helm_cli():
    for candidate in (os.environ.get("HELM"), ROOT / ".data/workstation-bench/tools/helm", shutil.which("helm")):
        if candidate and Path(candidate).is_file() and os.access(candidate, os.X_OK):
            return str(candidate)
    raise SystemExit("Helm is required (set HELM or install helm on PATH)")


def render_workstation(*options, release="app", invited=True, images=IMAGES, namespace="howuliking-live"):
    command = [helm_cli(), "template", release, str(CHART), "-n", namespace,
               "-f", str(CHART / "values-production.yaml")]
    if invited:
        command.extend(("-f", str(INVITED_VALUES)))
    for image in images:
        command.extend(("--set-string", f"images.{image}=registry.example.test/{image}@sha256:{'1' * 64}"))
    return subprocess.run([*command, *options], cwd=ROOT, capture_output=True, text=True, timeout=60)


def resources(render):
    if render.returncode:
        raise AssertionError(f"Helm exited with status {render.returncode}: {render.stderr.strip()}")
    return [document for document in yaml.safe_load_all(render.stdout) if isinstance(document, dict)]


def resource(documents, kind, name):
    matches = [document for document in documents
               if document.get("kind") == kind and document.get("metadata", {}).get("name") == name]
    if len(matches) != 1:
        raise AssertionError(f"Expected one {kind}/{name}, found {len(matches)}")
    return matches[0]
