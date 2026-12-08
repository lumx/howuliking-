#!/usr/bin/env python3
"""Exercise the Helm-rendered production Nginx origin with an offline fixture."""
from pathlib import Path
import json
import os
import re
import shutil
import subprocess
import tempfile
import time

import yaml

ROOT = Path(__file__).resolve().parents[1]
CHART = ROOT / "config/benchmarks/workstation/chart"
IMAGE_BASE = ROOT / "config/images/auth-ingress/Dockerfile"


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def run(args, **kwargs):
    result = subprocess.run(args, text=True, capture_output=True, **kwargs)
    if result.returncode:
        message = result.stderr.strip() or result.stdout.strip()
        raise SystemExit(f"Command failed: {args[0]} ({result.returncode}): {message}")
    return result


def helm_cli():
    for candidate in (
        os.environ.get("HELM"),
        str(ROOT / ".data/workstation-bench/tools/helm"),
        shutil.which("helm"),
    ):
        if candidate and Path(candidate).is_file() and os.access(candidate, os.X_OK):
            return candidate
    raise SystemExit("Helm is required (set HELM or install helm on PATH)")


def render_origin():
    image = os.environ.get("EDGE_NGINX_IMAGE")
    if image is None:
        match = re.search(
            r"(?m)^FROM (docker\.io/library/nginx:[^\s]+@sha256:[0-9a-f]{64})",
            IMAGE_BASE.read_text(),
        )
        require(match is not None, "Could not read the pinned public Nginx base image")
        image = match.group(1)
    engine = os.environ.get("CONTAINER_ENGINE", "docker")
    require(shutil.which(engine) is not None, "Docker or Podman is required for this fixture")

    args = [
        helm_cli(), "template", "edge-review", str(CHART), "-n", "howuliking-live",
        "-f", str(CHART / "values-production.yaml"),
        "-f", str(ROOT / "config/workstation/values-invited.yaml"),
        "--set", "production.observability=false",
        "--set", "production.deferModeration=true",
        "--set", "production.secretsOnly=false",
        "--set-string", "production.origin.apiHost=api.edge.test",
        "--set-string", "production.origin.authHost=auth.edge.test",
        "--set-string", "production.origin.adminHost=admin.edge.test",
        "--set-string", "production.origin.moderationHost=review.edge.test",
        "--set", "production.moderationWeb.enabled=true",
        "--set-string", "production.moderationWeb.team=test-team",
        "--set-string", "production.moderationWeb.audience=" + "a" * 64,
        "--set-string", "production.origin.connectorIP=10.42.0.2",
        "--set-string", "production.origin.backendCIDR=10.42.0.0/24",
        "--set-string", "production.playSigningSha256=" + ":".join(["AA"] * 32),
    ]
    digest = "1" * 64
    for name in ("api", "migrate", "sender", "nginx", "kratos", "redis", "pgdog", "storage"):
        args += ["--set-string", f"images.{name}=registry.example.invalid/{name}@sha256:{digest}"]
    documents = yaml.safe_load_all(run(args).stdout)
    origin = next(
        (doc for doc in documents
         if doc and doc.get("kind") == "ConfigMap"
         and doc.get("metadata", {}).get("name") == "origin-template"),
        None,
    )
    require(origin is not None, "Helm did not render the production origin ConfigMap")
    return engine, image, origin["data"]["nginx.conf"], origin["data"]["default.conf.template"]


def fetch(engine, name, host, path, expected_status=None, method="GET", body=None):
    command = [
        engine, "exec", name, "curl", "--silent", "--show-error", "--include",
        "--cacert", "/run/beta-tls/fullchain.pem",
        "--resolve", f"{host}:8443:127.0.0.1",
    ]
    if method != "GET":
        command += ["--request", method]
    if body is not None:
        command += ["--data-binary", body]
    command += [f"https://{host}:8443{path}"]
    result = run(command)
    header_text, separator, response_body = result.stdout.partition("\n\n")
    require(separator, f"curl returned no HTTP headers for {host}{path}")
    lines = header_text.splitlines()
    status = int(lines[0].split()[1])
    headers = {}
    for line in lines[1:]:
        if ":" in line:
            key, value = line.split(":", 1)
            headers.setdefault(key.lower(), []).append(value.strip())
    if expected_status is not None:
        require(status == expected_status,
                f"{host}{path} returned HTTP {status}, expected {expected_status}")
    return status, headers, response_body


def expect_cache(headers, expected):
    actual = headers.get("cache-control", [])
    require(actual == expected, f"Cache-Control was {actual!r}, expected {expected!r}")


def main():
    engine, image, nginx_conf, origin_template = render_origin()
    require(re.search(r"storage\.[a-z0-9-]+\.svc\.", origin_template) is not None,
            "Rendered chart omitted the private storage upstream")
    origin_template, replaced = re.subn(
        r"storage\.[a-z0-9-]+\.svc\.[a-z0-9.-]+:8333",
        "127.0.0.1:18082",
        origin_template,
    )
    require(replaced >= 2, "Could not redirect rendered media upstreams to loopback")

    fixture = """server {
    listen 127.0.0.1:18080;
    location = /v1/me {
        default_type application/json;
        add_header Cache-Control "public, max-age=600" always;
        return 401 '{"fixture":"cacheable"}';
    }
    location = /moderation-console {
        if ($http_cf_access_jwt_assertion = "") { return 401; }
        default_type text/html;
        return 200 "review fixture";
    }
    location / {
        default_type text/plain;
        add_header Cache-Control "public, max-age=600" always;
        return 200 "cacheable fixture response";
    }
}
server {
    listen 127.0.0.1:18081;
    location / {
        default_type text/plain;
        add_header Cache-Control "public, max-age=600" always;
        return 200 "cacheable identity fixture";
    }
}
server {
    listen 127.0.0.1:18082;
    location / {
        default_type text/plain;
        add_header Cache-Control "public, max-age=600" always;
        return 200 "cacheable storage fixture";
    }
}
"""
    name = f"edge-check-{os.getpid()}-{time.time_ns()}"
    with tempfile.TemporaryDirectory(prefix="workstation-edge-") as temp_name:
        temp = Path(temp_name)
        tls, keys = temp / "tls", temp / "keys"
        confd, templates = temp / "conf.d", temp / "templates"
        for directory in (tls, keys, confd, templates):
            directory.mkdir(mode=0o755)
        (temp / "nginx.conf").write_text(nginx_conf)
        (templates / "default.conf.template").write_text(origin_template)
        (confd / "edge-fixture.conf").write_text(fixture)
        (keys / "public.jwks.json").write_text('{"keys":[]}\n')
        (temp / "admin-authorization.conf").write_text(
            "if ($request_method = DELETE) { return 403; }\n"
        )
        run([
            "openssl", "req", "-x509", "-nodes", "-newkey", "rsa:2048",
            "-keyout", str(tls / "private.key"), "-out", str(tls / "fullchain.pem"),
            "-days", "1", "-subj", "/CN=api.edge.test",
            "-addext", "subjectAltName=DNS:api.edge.test,DNS:auth.edge.test,DNS:admin.edge.test,DNS:review.edge.test",
        ])
        for path in (tls / "private.key", tls / "fullchain.pem"):
            path.chmod(0o644)

        command = [
            engine, "run", "--detach", "--name", name, "--pull=missing",
            "--network", "none", "--read-only",
            "--tmpfs", "/run:rw,noexec,nosuid,size=1m",
            "--tmpfs", "/var/cache/nginx:rw,noexec,nosuid,size=8m",
            "--mount", f"type=bind,src={temp / 'nginx.conf'},dst=/etc/nginx/nginx.conf,readonly",
            "--mount", f"type=bind,src={confd},dst=/etc/nginx/conf.d",
            "--mount", f"type=bind,src={templates},dst=/etc/nginx/templates,readonly",
            "--mount", f"type=bind,src={tls},dst=/run/beta-tls,readonly",
            "--mount", f"type=bind,src={keys},dst=/run/beta-keys,readonly",
            "--mount", f"type=bind,src={temp / 'admin-authorization.conf'},dst=/run/beta-secrets/admin-authorization.conf,readonly",
            "--env", "NGINX_LOCAL_RESOLVERS=127.0.0.1",
            "--env", "BETA_API_HOST=api.edge.test",
            "--env", "BETA_AUTH_HOST=auth.edge.test",
            "--env", "BETA_ADMIN_HOST=admin.edge.test",
            "--env", "BETA_MODERATION_HOST=review.edge.test",
            "--env", "BETA_TUNNEL_ADDRESS=10.42.0.2",
            "--env", "BETA_BACKEND_CIDR=10.42.0.0/24",
            "--env", "BETA_API_UPSTREAM=127.0.0.1:18080",
            "--env", "BETA_KRATOS_PUBLIC=127.0.0.1:18081",
            "--env", "BETA_KRATOS_ADMIN=127.0.0.1:18081",
            image,
        ]
        run(command)
        try:
            ready = False
            for _ in range(60):
                probe = subprocess.run(
                    [engine, "exec", name, "curl", "--silent", "--output", "/dev/null",
                     "--cacert", "/run/beta-tls/fullchain.pem", "--resolve",
                     "api.edge.test:8443:127.0.0.1", "https://api.edge.test:8443/v1/me"],
                    text=True, capture_output=True,
                )
                if probe.returncode == 0:
                    ready = True
                    break
                time.sleep(0.1)
            if not ready:
                logs = subprocess.run([engine, "logs", name], text=True, capture_output=True)
                raise SystemExit("Nginx fixture did not start: " + logs.stderr + logs.stdout)

            status, headers, _ = fetch(engine, name, "api.edge.test", "/v1/me", 401)
            expect_cache(headers, ["private, no-store"])
            fetch(engine, name, "api.edge.test", "/v1/reports", 200, method="POST", body="report fixture")
            for path in ("/v1/moderation", "/v1/moderation/", "/v1/moderation/reports/page"):
                _, denied, _ = fetch(engine, name, "api.edge.test", path, 404)
                expect_cache(denied, ["private, no-store"])
                fetch(engine, name, "review.edge.test", path, 404)
            fetch(engine, name, "api.edge.test", "/moderation-console", 404)
            fetch(engine, name, "auth.edge.test", "/moderation-console", 404)
            fetch(engine, name, "review.edge.test", "/v1/reports", 404)
            _, denied, _ = fetch(engine, name, "review.edge.test", "/moderation-console", 401)
            expect_cache(denied, ["private, no-store"])
            _, redirect, _ = fetch(engine, name, "review.edge.test", "/", 302)
            require(redirect.get("location") == ["/moderation-console"], "Unexpected console redirect")
            status, headers, _ = fetch(engine, name, "api.edge.test", "/actuator/health", 404)
            expect_cache(headers, ["private, no-store"])
            for path in ("/r/123e4567-e89b-12d3-a456-426614174000", "/f/abcdefgh", "/t/abcdefgh"):
                status, headers, _ = fetch(engine, name, "api.edge.test", path, 200)
                expect_cache(headers, ["private, no-store"])

            photo = "/photos/staging/12345678-1234-abcd-0000-123456789abc.jpg"
            signature = "a" * 64
            status, headers, _ = fetch(
                engine, name, "api.edge.test",
                photo + "?X-Amz-Signature=" + signature, 200, method="PUT", body="fixture",
            )
            expect_cache(headers, ["private, no-store"])
            status, headers, _ = fetch(
                engine, name, "api.edge.test", photo + "?unsigned=1", 403,
                method="PUT", body="fixture",
            )
            expect_cache(headers, ["private, no-store"])
            status, headers, _ = fetch(
                engine, name, "api.edge.test", photo + "?X-Amz-Signature=" + signature, 405,
            )
            expect_cache(headers, ["private, no-store"])

            for path in ("/", "/support", "/terms", "/privacy",
                         "/.well-known/apple-app-site-association"):
                status, headers, _ = fetch(engine, name, "api.edge.test", path, 200)
                expect_cache(headers, ["public, max-age=600"])
            status, headers, body = fetch(
                engine, name, "api.edge.test", "/.well-known/assetlinks.json", 200
            )
            require('"com.howuliking.app"' in body, "Android association response did not render")
            expect_cache(headers, [])

            status, headers, _ = fetch(
                engine, name, "auth.edge.test", "/self-service/login/browser", 200
            )
            expect_cache(headers, ["private, no-store"])
            status, headers, _ = fetch(
                engine, name, "auth.edge.test", "/.well-known/jwks.json", 200
            )
            expect_cache(headers, ["private, no-store"])
            status, headers, _ = fetch(
                engine, name, "auth.edge.test", "/self-service/registration/api", 404
            )
            expect_cache(headers, ["private, no-store"])
        finally:
            subprocess.run([engine, "rm", "--force", name], capture_output=True, text=True)

    rules = json.loads((ROOT / "config/workstation/tunnel.json").read_text())["config"]["ingress"]
    require(len(rules) == 3 and rules[-1] == {"service": "http_status:404"},
            "Tunnel must retain exactly two public rules and a 404 fallback")
    for rule in rules[:-1]:
        require(
            rule.get("hostname") and
            rule.get("service") == "https://howuliking-origin.internal:8443" and
            rule.get("originRequest", {}).get("originServerName") == rule.get("hostname") and
            rule.get("originRequest", {}).get("caPool") == "/etc/howuliking/origin-ca.pem",
            "Tunnel public hosts must use their own verified HTTPS origin",
        )

    access_tunnel = json.loads(run([
        "python3", str(ROOT / "config/workstation/render-moderation-tunnel.py"),
        "--team", "test-team", "--audience", "a" * 64, "--hostname", "review.edge.test",
    ]).stdout)["config"]["ingress"]
    require(access_tunnel[:2] == rules[:2] and access_tunnel[-1] == rules[-1],
            "The moderation route must preserve the public routes and catch-all")
    require(access_tunnel[2] == {
        "hostname": "review.edge.test", "service": rules[0]["service"],
        "originRequest": {"originServerName": "review.edge.test", "caPool": rules[0]["originRequest"]["caPool"],
                          "access": {"required": True, "teamName": "test-team", "audTag": ["a" * 64]}},
    }, "The moderation host must require the specific Access app and verify its TLS origin")
    print("Helm-rendered Nginx route isolation, cache policy, and tunnel checks: OK")


if __name__ == "__main__":
    main()
