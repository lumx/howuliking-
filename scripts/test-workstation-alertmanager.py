#!/usr/bin/env python3
"""Exercise the dashboard default and optional staffed Alertmanager chart routes."""
from pathlib import Path
import subprocess
import sys


root = Path(__file__).resolve().parents[1]
chart = root / "config/benchmarks/workstation/chart"
resolver = root / "scripts/workstation-workloads"
images = ("api", "migrate", "sender", "nginx", "kratos", "pgdog", "redis", "model", "storage",
          "prometheus", "grafana", "loki", "tempo", "alloy", "alertmanager", "blackbox",
          "postgres-exporter", "redis-exporter")
base = ["helm", "template", "app", str(chart), "-n", "howuliking-live", "-f", str(chart / "values-production.yaml"),
        "--set-string", "production.origin.apiHost=api.example.test,production.origin.authHost=auth.example.test,"
        "production.origin.adminHost=private.example.test,production.origin.connectorIP=10.1.0.10,"
        "production.origin.backendCIDR=10.42.0.0/16"]
for image in images:
    base.extend(("--set-string", f"images.{image}=registry.example.test/{image}@sha256:{'1' * 64}"))
base.extend(("--set", "production.observability=true,production.workstationMedia=true,ppocr.enabled=true,"
             "ppocr.observeOnly=true,ppocr.device=cpu"))
base.extend(("--set-string", f"ppocr.image=registry.example.test/ppocr@sha256:{'2' * 64}"))


def render(*overrides, success=True):
    result = subprocess.run([*base, *overrides], capture_output=True, text=True, check=False)
    if success and result.returncode:
        sys.exit("Helm render failed: " + result.stderr)
    if not success and result.returncode == 0:
        sys.exit("Helm accepted an invalid Alertmanager route selection")
    return result.stdout


dashboard = render("--set", "production.alertmanagerRoute=dashboard")
assert "items: [{key: alertmanager.yaml, path: alertmanager.yaml}]" in dashboard
dashboard_workloads = subprocess.run([resolver], input=dashboard, capture_output=True, text=True, check=True).stdout.splitlines()
assert {"ppocr", "storage", "prometheus", "alertmanager", "postgres-exporter"} <= set(dashboard_workloads)

staffed = render("--set", "production.alertmanagerRoute=staffed")
assert "items: [{key: alertmanager-staffed.yaml, path: alertmanager.yaml}]" in staffed
render("--set", "production.alertmanagerRoute=unrecognized", success=False)
render("--set", "production.alertmanagerRoute=staffed", "--set", "production.observability=false", success=False)
