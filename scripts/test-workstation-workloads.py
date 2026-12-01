#!/usr/bin/env python3
"""Positive and negative fixtures for extracting actual Helm Deployments."""
from pathlib import Path
import subprocess


resolver = Path(__file__).with_name("workstation-workloads")


def run(manifest):
    return subprocess.run([resolver], input=manifest, text=True, capture_output=True, check=False)


base = run("""apiVersion: apps/v1
kind: Deployment
metadata: {name: api}
---
apiVersion: apps/v1
kind: StatefulSet
metadata: {name: postgres}
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: openmoderate
""")
assert base.returncode == 0, base.stderr
assert base.stdout.splitlines() == ["api", "openmoderate"]

full = run("""apiVersion: apps/v1
kind: Deployment
metadata: {name: api}
---
apiVersion: apps/v1
kind: Deployment
metadata: {name: ppocr}
---
apiVersion: apps/v1
kind: Deployment
metadata: {name: storage}
---
apiVersion: apps/v1
kind: Deployment
metadata: {name: prometheus}
---
apiVersion: apps/v1
kind: Deployment
metadata: {name: grafana}
---
apiVersion: apps/v1
kind: Deployment
metadata: {name: alertmanager}
---
apiVersion: apps/v1
kind: Deployment
metadata: {name: postgres-exporter}
""")
assert full.returncode == 0, full.stderr
assert full.stdout.splitlines() == ["api", "ppocr", "storage", "prometheus", "grafana", "alertmanager", "postgres-exporter"]

malformed = run("apiVersion: v1\nkind: ConfigMap\nmetadata: {name: no-deployment}\n")
assert malformed.returncode != 0
assert "Could not resolve enabled workstation Deployments" in malformed.stderr
