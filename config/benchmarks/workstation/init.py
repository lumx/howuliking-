"""Generate credentials once, outside Git, for the isolated benchmark project."""
import os
from pathlib import Path
import secrets
import subprocess
import tempfile

state = Path(os.environ.get("BENCH_STATE_DIR", ".data/workstation-bench"))


def identity_password(directory):
    # Link a completed file so concurrent initializers never replace an existing password.
    with tempfile.NamedTemporaryFile(dir=directory) as tmp:
        tmp.write(secrets.token_hex(32).encode())
        tmp.flush()
        try:
            os.link(tmp.name, directory / "kratos-password")
        except FileExistsError:
            pass


if state.is_dir():
    if not (state / "settings.env").is_file():
        raise SystemExit("Benchmark state is incomplete.")
    identity_password(state)
    raise SystemExit(0)

os.umask(0o077)
state.parent.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory(dir=state.parent) as tmp:
    out = Path(tmp) / "state"
    out.mkdir()
    def run(*args):
        subprocess.run(args, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    def write(name, data, mode=0o600):
        path = out / name
        path.write_text(data)
        path.chmod(mode)

    passwords = {name: secrets.token_hex(24) for name in (
        "DB_PASSWORD", "POSTGRES_PASSWORD", "REPLICATION_PASSWORD", "ADMIN_TOKEN",
        "MODEL_KEY", "S3_PASSWORD", "COOKIE_SECRET", "SCRAPE_TOKEN",
        "GRAFANA_PASSWORD", "METRICS_PASSWORD", "DIAGNOSTICS_PASSWORD", "CRASH_PASSWORD")}
    passwords["CIPHER_SECRET"] = secrets.token_hex(16)
    write("settings.env", "".join(f"BENCH_{k}={v}\n" for k, v in passwords.items()))
    write("users.toml", '[[users]]\nname="bench"\ndatabase="howuliking"\n'
          f'password="{passwords["DB_PASSWORD"]}"\n')
    write("admin.conf", f'if ($http_authorization != "Bearer {passwords["ADMIN_TOKEN"]}") {{ return 403; }}\n')
    write("scrape-token", passwords["SCRAPE_TOKEN"])
    run("node", "scripts/local-auth-keys.mjs", out / "keys")
    ca, leaf = out / "ca.crt", out / "server.crt"
    run("openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "365",
        "-subj", "/CN=Disposable benchmark CA", "-addext", "basicConstraints=critical,CA:TRUE",
        "-keyout", Path(tmp) / "ca.key", "-out", ca)
    run("openssl", "req", "-new", "-newkey", "rsa:2048", "-nodes",
        "-subj", "/CN=api.bench.test", "-keyout", out / "server.key", "-out", Path(tmp) / "server.csr")
    write("leaf.ext", "subjectAltName=DNS:*.bench.test,DNS:photos.objects.bench.test\n"
          "extendedKeyUsage=serverAuth\nbasicConstraints=critical,CA:FALSE\n")
    run("openssl", "x509", "-req", "-days", "365", "-in", Path(tmp) / "server.csr",
        "-CA", ca, "-CAkey", Path(tmp) / "ca.key", "-CAcreateserial", "-extfile", out / "leaf.ext", "-out", leaf)
    run("keytool", "-importcert", "-noprompt", "-alias", "bench", "-file", ca,
        "-storetype", "PKCS12", "-keystore", out / "trust.p12", "-storepass", "changeit")
    identity_password(out)
    out.rename(state)
