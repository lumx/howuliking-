"""Check both Redis modes and optionally exercise the TLS listener in isolation."""
import os
from pathlib import Path
import re
import runpy
import secrets
import subprocess
import sys
import tempfile
import time

from workstation_test_fixture import REVIEWER_ACCESS, ROOT, render_workstation, resource, resources


def render(*overrides):
    options = ["--set-string", "production.origin.connectorIP=10.42.0.1,production.origin.backendCIDR=10.42.0.0/24"]
    for override in overrides:
        options.extend(["--set", override])
    return render_workstation(*options)


def pod(docs, name):
    return resource(docs, "Deployment", name)["spec"]["template"]["spec"]


def env(container):
    return {entry["name"]: entry for entry in container["env"]}


def password(entry, role):
    assert entry["valueFrom"]["secretKeyRef"] == {"name": "app-redis", "key": role + "-password"}


def verify_staged_credentials(verify, worker_values):
    separate = "production.redisTlsSecret=app-redis-tls"
    staged = resources(render(separate, worker_values))
    for name in ("app-redis", "app-redis-tls"):
        external = resource(staged, "ExternalSecret", name)["spec"]
        assert external["target"]["name"] == name
        assert external["dataFrom"] == [{"extract": {"key": f"howuliking-live/{name}"}}]
    server = pod(staged, "redis")
    assert env(server["containers"][0])["REDISCLI_AUTH"]["valueFrom"]["secretKeyRef"] == {
        "name": "app-redis", "key": "password",
    }
    assert next(v for v in server["volumes"] if v["name"] == "redis-config")["secret"]["secretName"] == "app-redis"
    exporter = pod(staged, "redis-exporter")["containers"][0]
    assert env(exporter)["REDIS_PASSWORD"]["valueFrom"]["secretKeyRef"] == {"name": "app-redis", "key": "password"}

    assert resource(staged, "ExternalSecret", "app-redis-tls")["metadata"]["annotations"]["helm.sh/resource-policy"] == "keep"
    assert "annotations" not in resource(staged, "Deployment", "redis")["spec"]["template"]["metadata"]
    pin = "production.redisServerCertificateSha256="
    assert render(separate, worker_values, pin + "a" * 64).returncode
    assert render(separate, worker_values, "production.redisTls=true", pin + "bad").returncode
    active = resources(render(separate, worker_values, "production.redisTls=true", pin + "a" * 64))
    annotations = resource(active, "Deployment", "redis")["spec"]["template"]["metadata"]["annotations"]
    assert annotations["howuliking.com/redis-server-certificate-sha256"] == "a" * 64
    resource(active, "ExternalSecret", "app-redis")
    server = pod(active, "redis")
    config = next(v for v in server["volumes"] if v["name"] == "redis-config")
    assert config["secret"]["secretName"] == "app-redis-tls"
    for name in ("redis", "redis-exporter", "api", "moderation-worker", "notification-service"):
        verify(name, pod(active, name)["containers"][0], "app-redis-tls")


def exercise_tls(server):
    engine = os.environ.get("CONTAINER_ENGINE", "docker")
    dockerfile = (ROOT / "config/images/redis/Dockerfile").read_text()
    image = re.search(r"^FROM (docker\.io/library/redis:\S+@sha256:[a-f0-9]{64})$", dockerfile, re.M)[1]
    with tempfile.TemporaryDirectory(dir=os.environ.get("RAM_BUILD_HOST_TMPDIR")) as work:
        root = Path(work)
        config, ca = root / "config", root / "ca"
        config.mkdir()
        ca.mkdir()
        for key, cert in ((config / "tls.key", config / "tls.crt"), (root / "unused.key", ca / "other.crt")):
            subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
                            "-subj", "/CN=redis", "-addext", "subjectAltName=DNS:redis",
                            "-keyout", key, "-out", cert], check=True, capture_output=True)
        (ca / "redis-ca.crt").write_bytes((config / "tls.crt").read_bytes())
        (config / "redis.conf").touch()
        probe, metrics = secrets.token_hex(24), secrets.token_hex(24)
        (config / "users.acl").write_text(
            f"user default off\nuser probe on >{probe} +ping\nuser metrics on >{metrics} +ping +info\n")
        # Match the read-only projected files. Their parent on the host remains private.
        for directory in (config, ca):
            directory.chmod(0o755)
            for path in directory.iterdir():
                path.chmod(0o444)
        name = "redis-tls-test-" + secrets.token_hex(8)
        security = server["securityContext"]
        caps = [flag for cap in security["capabilities"]["add"] for flag in ("--cap-add", cap)]
        try:
            subprocess.run([engine, "run", "-d", "--name", name, "--network", "none",
                            "--security-opt", "no-new-privileges", "--cap-drop", "ALL", *caps,
                            "-v", f"{config}:/run/redis:ro", "-v", f"{ca}:/run/redis-ca:ro",
                            "-e", "REDISCLI_AUTH", image, *server["args"]], check=True,
                           env=dict(os.environ, REDISCLI_AUTH=probe), stdout=subprocess.DEVNULL)

            def execute(*args, auth=probe):
                return subprocess.run([engine, "exec", "-e", "REDISCLI_AUTH", name, *args],
                                      env=dict(os.environ, REDISCLI_AUTH=auth), timeout=10,
                                      capture_output=True, text=True)

            def expect_error(code, *args, **kwargs):
                result = execute(*args, **kwargs)
                assert code in result.stdout + result.stderr and "PONG" not in result.stdout, code

            for _ in range(40):
                if execute(*server["readinessProbe"]["exec"]["command"]).returncode == 0:
                    break
                time.sleep(0.25)
            else:
                raise AssertionError("Rendered Redis TLS readiness probe failed")
            cli = ["redis-cli", "--raw", "--tls", "--sni", "redis", "--cacert"]
            trusted = [*cli, "/run/redis-ca/redis-ca.crt"]
            expect_error("NOAUTH", "env", "-u", "REDISCLI_AUTH", *trusted, "ping")
            assert execute("redis-cli", "--raw", "ping").returncode != 0
            untrusted = execute(*cli, "/run/redis-ca/other.crt", "--user", "probe", "ping")
            assert untrusted.returncode != 0 and "certificate" in untrusted.stderr.lower()
            for user, credential in (("probe", probe), ("metrics", metrics)):
                args = [*trusted, "--user", user]
                assert execute(*args, "ping", auth=credential).stdout.strip() == "PONG"
                expect_error("NOPERM", *args, "set", "fixture", "value", auth=credential)
            expect_error("WRONGPASS", *trusted, "--user", "metrics", "ping", auth=probe)
            print("Verified isolated Redis TLS, authentication and read-only probe and metrics users")
        finally:
            subprocess.run([engine, "rm", "-f", name], capture_output=True, check=False)


def main():
    public = ("production.publicAdmission=true,production.alertmanagerRoute=staffed,"
              "privateBetaModeration.singleOwner=false,privateBetaModeration.observeOnly=false,"
              "asyncModeration.enabled=true,asyncModeration.autoRemove=true")
    denied = render(public)
    assert denied.returncode and "Public admission requires verified Redis TLS" in denied.stderr
    invited = resources(render())
    assert "--tls-port" not in pod(invited, "redis")["containers"][0]["args"]
    assert "REDIS_CLIENT_PASSWORD" not in env(pod(invited, "api")["containers"][0])

    enabled = "production.redisTls=true"
    secured = resources(render(enabled))
    assert "REDIS_CLIENT_PASSWORD" not in env(pod(secured, "notification-service")["containers"][0])
    docs = resources(render(enabled, public, REVIEWER_ACCESS, "production.senderMode=firebase"))
    verify = runpy.run_path(str(Path(__file__).with_name("workstation-check")))["verify_redis_tls"]
    verify_staged_credentials(verify, "production.senderMode=firebase,asyncModeration.enabled=true")
    for name in ("redis", "redis-exporter", "api", "moderation-worker", "notification-service"):
        current = pod(docs, name)["containers"][0]
        verify(name, current)
        ref = next(entry["valueFrom"]["secretKeyRef"] for entry in current["env"]
                   if entry["name"] in ("REDIS_CLIENT_PASSWORD", "REDIS_PASSWORD", "REDISCLI_AUTH"))
        original, ref["key"] = ref["key"], "password"
        try:
            verify(name, current)
        except ValueError as error:
            assert "dedicated Redis credential" in str(error)
        else:
            raise AssertionError(f"{name} accepted a shared Redis credential")
        ref["key"] = original
    server = pod(docs, "redis")["containers"][0]
    for key, value in (("--port", "0"), ("--tls-port", "6379"), ("--aclfile", "/run/redis/users.acl"),
                       ("--tls-key-file", "/run/redis/tls.key"), ("--tls-cert-file", "/run/redis/tls.crt")):
        assert server["args"][server["args"].index(key) + 1] == value
    password(env(server)["REDISCLI_AUTH"], "probe")
    probe = server["readinessProbe"]["exec"]["command"][-1]
    assert "--tls" in probe and "--cacert" in probe and "--user probe" in probe

    exporter = pod(docs, "redis-exporter")
    metrics = env(exporter["containers"][0])
    assert metrics["REDIS_ADDR"]["value"] == "rediss://redis:6379"
    assert metrics["REDIS_USER"]["value"] == "metrics"
    password(metrics["REDIS_PASSWORD"], "metrics")
    assert metrics["REDIS_EXPORTER_TLS_CA_CERT_FILE"]["value"] == "/run/redis-ca/redis-ca.crt"
    assert all("secret" not in volume for volume in exporter["volumes"])
    for name, user in (("api", "api"), ("notification-service", "sender"), ("moderation-worker", "moderation")):
        client = env(pod(docs, name)["containers"][0])
        password(client["REDIS_CLIENT_PASSWORD"], user)
        assert client["RATING_REDIS_URL"]["value"] == f"rediss://{user}:$(REDIS_CLIENT_PASSWORD)@redis:6379"
        assert client["SPRING_DATA_REDIS_SSL_ENABLED"]["value"] == "true"
        assert client["SPRING_DATA_REDIS_SSL_BUNDLE"]["value"] == "redis"
        assert client["SPRING_SSL_BUNDLE_PEM_REDIS_TRUSTSTORE_CERTIFICATE"]["value"] == "file:/run/db-tls/redis-ca.crt"
    print("Verified invited compatibility, public TLS gate and isolated Redis credentials")
    if "--runtime" in sys.argv:
        exercise_tls(server)


if __name__ == "__main__":
    main()
