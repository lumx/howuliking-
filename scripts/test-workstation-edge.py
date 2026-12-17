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

from workstation_test_fixture import IMAGES, ROOT, render_workstation, resource, resources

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

    rendered = render_workstation(
        "--set", "production.observability=true",
        "--set-string", "production.observabilityAccess.grafanaHost=grafana.edge.test",
        "--set-string", "production.observabilityAccess.team=test-team",
        "--set-string", "production.observabilityAccess.audience=" + "a" * 64,
        "--set", "production.publicAdmission=true,production.redisTls=true,production.alertmanagerRoute=staffed",
        "--set", "privateBetaModeration.singleOwner=false,privateBetaModeration.observeOnly=false",
        "--set", "asyncModeration.enabled=true,asyncModeration.autoRemove=true",
        "--set", "production.secretsOnly=false",
        "--set", "production.crashReporting.enabled=true",
        "--set", "production.crashReporting.projectIDs={42,77}",
        "--set-string", "production.origin.apiHost=api.edge.test",
        "--set-string", "production.origin.authHost=auth.edge.test",
        "--set-string", "production.origin.adminHost=admin.edge.test",
        "--set-string", "production.origin.moderationHost=review.edge.test",
        "--set", "production.moderationWeb.enabled=true",
        "--set-string", "production.moderationWeb.team=test-team",
        "--set-string", "production.moderationWeb.audience=" + "a" * 64,
        "--set-string", "production.origin.connectorIP=10.42.0.2",
        "--set-string", "production.origin.connectorReplicaIP=10.42.0.3",
        "--set-string", "production.origin.backendCIDR=10.42.0.0/24",
        "--set-string", "production.playSigningSha256=" + ":".join(["AA"] * 32),
        release="edge-review",
        images=(*IMAGES, "glitchtip"),
    )
    manifests = resources(rendered)
    origin = resource(manifests, "ConfigMap", "origin-template")["data"]
    policy = resource(manifests, "NetworkPolicy", "origin")["spec"]["ingress"]
    require(policy[0] == {"from": [{"ipBlock": {"cidr": "10.42.0.2/32"}},
                                   {"ipBlock": {"cidr": "10.42.0.3/32"}}],
                          "ports": [{"port": 8443}]}, "Expected two exact tunnel peers on port 8443")
    require(all("ipBlock" not in peer for rule in policy[1:] for peer in rule["from"]),
            "The tunnel peers must stay off the private listener")
    template = origin["default.conf.template"]
    require(template.count("set_real_ip_from 10.42.0.3;") == 2,
            "Both public app origins must trust forwarding from the replica")
    require("allow 10.42.0.3;" in template,
            "The configured Grafana origin must allow the replica socket peer")
    check_log_privacy(origin["nginx.conf"], template)
    return engine, image, origin["nginx.conf"], template


def log_directives(config):
    return [(kind, " ".join(value.split())) for kind, value in
            re.findall(r"\b(access_log|error_log|log_format)\s+([^;]+);", config)]


def check_log_privacy(nginx_conf, template):
    # Check the emitted records before Alloy filtering. Container logs also persist locally.
    nginx_conf, template = (re.sub(r"(?m)(?:^|[ \t])#.*$", "", text) for text in (nginx_conf, template))
    require(log_directives(nginx_conf) == [("access_log", "off")] and
            re.search(r"\bhttp\s*\{[^{}]*\baccess_log\s+off\s*;", nginx_conf),
            "The origin must default to no access logging")
    # Match the envelope location including its nested method guard.
    envelope = re.search(r"location\s+[^{};]*/envelope/[^{};]*\{((?:[^{}]|\{[^{}]*\})*)\}", template)
    require(envelope and log_directives(envelope[1]) == [("access_log", "off"), ("error_log", "/dev/null")],
            "Crash intake must suppress access and error logs")
    directives = log_directives(template)
    allowed = {
        "access_log": {"off", "/dev/stdout beta_status", "/dev/stdout grafana_status"},
        "error_log": {"/dev/null", "/dev/stderr emerg"},
        "log_format": {
            "beta_status 'status=$status duration=$request_time upstream=$upstream_status connect=$upstream_connect_time response=$upstream_response_time active=$connections_active sent=$bytes_sent received=$request_length limiter=$limit_req_status'",
            "grafana_status 'status=$status duration=$request_time upstream=$upstream_status ' "
            "'service=grafana connect=$upstream_connect_time header=$upstream_header_time'",
        },
    }
    for kind, expected in allowed.items():
        actual = {value for name, value in directives if name == kind}
        require(actual == expected, f"Unexpected origin {kind} configuration")


def fetch(engine, name, host, path, expected_status=None, method="GET", body=None, port=8443, request_headers=()):
    command = [
        engine, "exec", "-i", name, "curl", "--silent", "--show-error", "--include",
        "--cacert", "/run/beta-tls/fullchain.pem",
        "--resolve", f"{host}:{port}:127.0.0.1",
    ]
    if method != "GET":
        command += ["--request", method]
    if body is not None:
        command += ["--data-binary", "@-"]
    for header in request_headers:
        command += ["--header", header]
    command += [f"https://{host}:{port}{path}"]
    result = run(command, input=body)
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
    origin_template, replaced = re.subn(r"glitchtip\.[a-z0-9-]+\.svc\.[a-z0-9.-]+:8000",
                                       "127.0.0.1:18083", origin_template)
    require(replaced == 1, "Could not redirect the rendered crash upstream to loopback")
    origin_template, replaced = re.subn(r"grafana\.[a-z0-9-]+\.svc\.[a-z0-9.-]+:3000 resolve",
                                       "127.0.0.1:18084", origin_template)
    require(replaced == 1, "Could not redirect the rendered Grafana upstream to loopback")

    fixture = """server {
    listen 127.0.0.1:18080;
    location = /v1/me {
        default_type application/json;
        add_header Cache-Control "public, max-age=600" always;
        return 401 '{"fixture":"cacheable"}';
    }
    location ~ ^/(moderation-console|v1/moderation)(/|$) {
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
server {
    listen 127.0.0.1:18083;
    location = /api/42/envelope/ {
        if ($http_cookie != "") { return 400; }
        if ($arg_sentry_key != "fixture") { return 403; }
        default_type application/json;
        return 200 '{"id":"fixture"}';
    }
    location = /api/77/envelope/ {
        if ($http_x_sentry_auth != "Sentry sentry_key=fixture-native") { return 403; }
        return 200 '{"id":"fixture-native"}';
    }
    location / { return 418; }
}
server {
    listen 127.0.0.1:18084;
    location = /api/live/ws {
        if ($http_upgrade != websocket) { return 400; }
        if ($http_connection != upgrade) { return 400; }
        if ($http_host != grafana.edge.test) { return 400; }
        if ($http_forwarded != "") { return 400; }
        if ($http_x_forwarded_proto != https) { return 400; }
        if ($http_cf_connecting_ip != "") { return 400; }
        return 200 "fixture";
    }
    types { application/javascript js; text/css css; }
    add_header Cache-Control "public, max-age=600" always;
    location /public/build/error. { return 403; }
    location /public/build/session. { add_header Set-Cookie "fixture=1"; return 200 "fixture"; }
    location /public/build/login. { types { } default_type text/html; return 200 "fixture"; }
    location / { return 200 "fixture"; }
}
"""
    name = f"edge-check-{os.getpid()}-{time.time_ns()}"
    # Docker resolves bind paths from the host, outside the build mount namespace.
    with tempfile.TemporaryDirectory(
        prefix="workstation-edge-", dir=os.environ.get("RAM_BUILD_HOST_TMPDIR")
    ) as temp_name:
        temp = Path(temp_name)
        tls, keys = temp / "tls", temp / "keys"
        templates = temp / "templates"
        for directory in (tls, keys, templates):
            directory.mkdir()
            directory.chmod(0o755)
        (temp / "nginx.conf").write_text(nginx_conf)
        (templates / "default.conf.template").write_text(origin_template)
        (templates / "edge-fixture.conf.template").write_text(fixture)
        # The container worker serves this public fixture under a different UID.
        public_keys = keys / "public.jwks.json"
        public_keys.write_text('{"keys":[]}\n')
        public_keys.chmod(0o644)
        (temp / "admin-authorization.conf").write_text(
            'if ($http_authorization != "Bearer edge-fixture") { return 403; }\n'
        )
        run([
            "openssl", "req", "-x509", "-nodes", "-newkey", "rsa:2048",
            "-keyout", str(tls / "private.key"), "-out", str(tls / "fullchain.pem"),
            "-days", "1", "-subj", "/CN=api.edge.test",
            "-addext", "subjectAltName=DNS:api.edge.test,DNS:auth.edge.test,DNS:admin.edge.test,"
                       "DNS:review.edge.test,DNS:grafana.edge.test",
        ])
        for path in (tls / "private.key", tls / "fullchain.pem", temp / "nginx.conf",
                     temp / "admin-authorization.conf", *templates.iterdir()):
            path.chmod(0o644)

        command = [
            engine, "run", "--detach", "--name", name, "--pull=missing",
            "--network", "none", "--read-only", "--security-opt", "no-new-privileges",
            "--cap-drop", "ALL", "--cap-add", "CHOWN", "--cap-add", "SETUID", "--cap-add", "SETGID", "--cap-add", "KILL",
            "--tmpfs", "/run:rw,noexec,nosuid,size=1m",
            "--tmpfs", "/var/cache/nginx:rw,noexec,nosuid,size=8m",
            "--mount", f"type=bind,src={temp / 'nginx.conf'},dst=/etc/nginx/nginx.conf,readonly",
            # envsubst writes as container root without DAC_OVERRIDE. Keep the output
            # container-owned even when the host fixture belongs to the CI runner.
            "--tmpfs", "/etc/nginx/conf.d:rw,noexec,nosuid,size=1m,mode=0755",
            "--mount", f"type=bind,src={templates},dst=/etc/nginx/templates,readonly",
            "--mount", f"type=bind,src={tls},dst=/run/beta-tls,readonly",
            "--mount", f"type=bind,src={keys},dst=/run/beta-keys,readonly",
            "--mount", f"type=bind,src={temp / 'admin-authorization.conf'},dst=/run/beta-secrets/admin-authorization.conf,readonly",
            "--env", "NGINX_LOCAL_RESOLVERS=127.0.0.1",
            "--env", "BETA_API_HOST=api.edge.test",
            "--env", "BETA_AUTH_HOST=auth.edge.test",
            "--env", "BETA_ADMIN_HOST=admin.edge.test",
            "--env", "BETA_MODERATION_HOST=review.edge.test",
            "--env", "BETA_TUNNEL_ADDRESS=127.0.0.1",
            "--env", "BETA_BACKEND_CIDR=127.0.0.1/32",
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

            api, auth, review = "api.edge.test", "auth.edge.test", "review.edge.test"
            private = ["private, no-store"]
            public = ["public, max-age=600"]
            bundle = "/public/build/app.0123456789abcdef0123.js"
            browser = ["private, max-age=86400, immutable"]
            access = ("Cf-Access-Jwt-Assertion: fixture",)
            upgrade = ("Connection: upgrade", "Upgrade: websocket", "Forwarded: for=fixture",
                       "X-Forwarded-Proto: http", "CF-Connecting-IP: 192.0.2.1")
            for path, headers, code, cache in (
                ("/api/live/ws", upgrade, 403, private),
                ("/api/live/ws", access, 400, private),
                ("/api/live/ws", access + upgrade, 200, private),
                (bundle, (), 403, private),
                (bundle, access, 200, browser),
                (bundle.replace(".js", ".css"), access, 200, browser),
                (bundle.replace("app.", "error."), access, 403, private),
                (bundle.replace("app.", "session."), access, 200, private),
                (bundle.replace("app.", "login."), access, 200, private),
                ("/public/build/app.js", access, 200, private),
                ("/api/ds/query", access, 200, private),
                ("/d/site-overview", access, 200, private),
            ):
                _, response, _ = fetch(engine, name, "grafana.edge.test", path, code, request_headers=headers)
                expect_cache(response, cache)
            reviewer_api = ("/v1/moderation/", "/v1/moderation/reports/page", "/v1/moderation/appeals",
                            "/v1/moderation/data-exports", "/v1/moderation/accounts/fixture")
            public_api = ("/v1/reports", "/v1/me/moderation-decisions", "/v1/me/data-export")
            for path in (*reviewer_api, "/moderation-console", "/moderation-console/gdpr", "/moderation-console/csrf"):
                fetch(engine, name, api, path, 404, request_headers=access)
                fetch(engine, name, review, path, 401)
                _, headers, _ = fetch(engine, name, review, path, 200, request_headers=access)
                expect_cache(headers, private)
            edit_id = "123e4567-e89b-12d3-a456-426614174000"
            for path in (f"/v2/groups/{edit_id}", f"/v2/templates/{edit_id}/visibility",
                         f"/v2/public/templates/{edit_id}/interaction"):
                _, headers, _ = fetch(engine, name, api, path, 200)
                expect_cache(headers, private)
                fetch(engine, name, review, path, 404, request_headers=access)
            for path in ("/v2/moderation/reports", "/v2/groups/invalid", f"/v2/groups/{edit_id}/private"):
                fetch(engine, name, api, path, 404)
            for path in public_api:
                fetch(engine, name, api, path, 200)
                fetch(engine, name, review, path, 404, request_headers=access)
            links = ("/r/123e4567-e89b-12d3-a456-426614174000", "/f/abcdefgh", "/t/abcdefgh")
            legal = ("/", "/support", "/terms", "/privacy", "/.well-known/apple-app-site-association")
            photo = "/photos/staging/12345678-1234-abcd-0000-123456789abc.jpg"
            release = "/photos/releases/android/" + "b" * 40 + "/37/"
            signature = "?X-Amz-Signature=" + "a" * 64
            for filename in ("how-u-liking-beta-0.1.34-build-37.apk", "SHA256SUMS"):
                path = release + filename
                fetch(engine, name, api, path, 403)
                fetch(engine, name, api, path + signature, 405, method="PUT")
                fetch(engine, name, api, path + signature, 405, method="DELETE")
                _, headers, body = fetch(engine, name, api, path + signature, 200)
                require("cacheable storage fixture" in body, "Signed release missed the storage upstream")
                expect_cache(headers, private)
            for path in (release, release + "secret.apk", release + "metadata.json",
                         "/photos/approved/private.jpg", "/photos/", "/privacy-exports/private.zip"):
                fetch(engine, name, api, path + signature, 404)
            signed_photo = photo + "?X-Amz-Signature=" + "a" * 64
            for host, path, status, cache in (
                (api, "/v1/me", 401, private), (api, "/actuator/health", 404, private),
                (api, "/v1/moderation", 404, private), (review, "/v1/moderation", 404, private),
                *((host, "/moderation-console", 404, None) for host in (api, auth)),
                *((api, path, 200, private) for path in links),
                *((api, path, 200, public) for path in legal),
                (api, signed_photo, 405, private),
                (auth, "/self-service/login/browser", 200, private),
                (auth, "/.well-known/jwks.json", 200, private),
                (auth, "/self-service/registration/api", 404, private),
            ):
                _, headers, _ = fetch(engine, name, host, path, status)
                if cache is not None:
                    expect_cache(headers, cache)
            fetch(engine, name, api, "/data-download", 200)
            fetch(engine, name, api, "/data-download-link.js", 200)
            identity = "/admin/identities/123e4567-e89b-12d3-a456-426614174000"
            admin = "admin.edge.test"
            admin_headers = ("Authorization: Bearer edge-fixture",)
            fetch(engine, name, auth, identity, 404, request_headers=admin_headers)
            fetch(engine, name, api, identity, 404, request_headers=admin_headers)
            fetch(engine, name, admin, identity, 403, port=9443)
            _, headers, _ = fetch(engine, name, admin, identity, 200, port=9443, request_headers=admin_headers)
            expect_cache(headers, private)
            fetch(engine, name, admin, identity, 200, port=9443, method="DELETE", request_headers=admin_headers)
            fetch(engine, name, admin, identity, 403, port=9443, method="PATCH", request_headers=admin_headers)
            fetch(engine, name, admin, "/admin/identities", 404, port=9443, request_headers=admin_headers)
            fetch(engine, name, admin, identity + "?include_credential=password", 404, port=9443, request_headers=admin_headers)
            session = identity.replace("identities", "sessions")
            lookup = session + "?expand=identity"
            for host in (api, auth):
                fetch(engine, name, host, lookup, 404, request_headers=admin_headers)
            fetch(engine, name, admin, lookup, 403, port=9443)
            _, headers, _ = fetch(engine, name, admin, lookup, 200, port=9443, request_headers=admin_headers)
            expect_cache(headers, private)
            fetch(engine, name, admin, session, 200, port=9443, method="DELETE", request_headers=admin_headers)
            for path in ("/admin/sessions", session, session + "?expand=devices", lookup + "&extra=1"):
                fetch(engine, name, admin, path, 404, port=9443, request_headers=admin_headers)
            fetch(engine, name, admin, lookup, 404, port=9443, method="DELETE", request_headers=admin_headers)
            archive = "/privacy-exports/12345678-1234-abcd-0000-123456789abc.zip"
            fetch(engine, name, api, archive, 404)
            fetch(engine, name, auth, archive, 404)
            fetch(engine, name, admin, archive, 200, port=9443, method="PUT", body="fixture")
            fetch(engine, name, admin, archive, 403, port=9443, method="POST")
            fetch(engine, name, admin, "/privacy-exports/", 404, port=9443)

            for path, status in ((signed_photo, 200), (photo + "?unsigned=1", 403)):
                _, headers, _ = fetch(engine, name, api, path, status, method="PUT", body="fixture")
                expect_cache(headers, private)

            fetch(engine, name, api, "/v1/reports", 200, method="POST", body="report fixture")
            envelope = "/api/42/envelope/?sentry_version=7&sentry_key=fixture"
            _, headers, _ = fetch(engine, name, api, envelope, 200, method="POST", body="fixture")
            expect_cache(headers, private)
            fetch(engine, name, api, envelope, 405)
            fetch(engine, name, api, envelope, 413, method="POST", body="x" * (1024 * 1024 + 1))
            fetch(engine, name, auth, envelope, 404, method="POST", body="fixture")
            fetch(engine, name, api, "/api/0/envelope/", 404, method="POST", body="fixture")
            fetch(engine, name, api, "/api/43/envelope/", 404, method="POST", body="fixture")
            fetch(engine, name, api, "/api/0/projects/", 404)
            fetch(engine, name, api, "/_health/", 404)
            _, redirect, _ = fetch(engine, name, review, "/", 302)
            require(redirect.get("location") == ["/moderation-console"], "Unexpected console redirect")
            _, headers, body = fetch(engine, name, api, "/.well-known/assetlinks.json", 200)
            require('"com.howuliking.app"' in body, "Android association response did not render")
            expect_cache(headers, [])

            transfers = [f'''url = "https://{api}:8443{envelope}"
cacert = "/run/beta-tls/fullchain.pem"
resolve = "{api}:8443:127.0.0.1"
header = "CF-Connecting-IP: 192.0.2.{client}"
data = "fixture"
output = "/dev/null"
write-out = "%{{http_code}}\\n"
''' for client in range(1, 49)]
            statuses = run([
                engine, "exec", "-i", name, "curl", "--silent", "--show-error", "--parallel",
                "--parallel-max", str(len(transfers)), "--config", "-",
            ], input="next\n".join(transfers)).stdout.splitlines()
            require(len(statuses) == len(transfers) and set(statuses) == {"200", "429"}
                    and statuses.count("200") > 13,
                    f"Expected the project crash intake limit across separate IPs, got {statuses}")
            fetch(engine, name, api, "/api/77/envelope/", 200, method="POST", body="fixture",
                  request_headers=("X-Sentry-Auth: Sentry sentry_key=fixture-native",))
            logs = run([engine, "logs", name])
            require("sentry_key=fixture" not in logs.stdout + logs.stderr,
                    "Origin logs exposed the synthetic crash intake key")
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
