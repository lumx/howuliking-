"""Generate credentials once, outside Git, for the isolated benchmark project."""
import os
from pathlib import Path
import secrets
import subprocess
import tempfile

state = Path(".data/workstation-bench")
if state.is_dir():
    if not (state / "settings.env").is_file():
        raise SystemExit("Benchmark state is incomplete.")
    raise SystemExit(0)

os.umask(0o077)
state.parent.mkdir(exist_ok=True)
with tempfile.TemporaryDirectory(dir=state.parent) as tmp:
    out = Path(tmp) / "state"
    out.mkdir()
    def run(*args):
        subprocess.run(args, check=True, stdout=subprocess.DEVNULL)

    def write(name, data, mode=0o600):
        path = out / name
        path.write_text(data)
        path.chmod(mode)

    passwords = {name: secrets.token_hex(24) for name in (
        "DB_PASSWORD", "POSTGRES_PASSWORD", "REPLICATION_PASSWORD", "ADMIN_TOKEN",
        "MODEL_KEY", "S3_PASSWORD", "COOKIE_SECRET", "SCRAPE_TOKEN",
        "DIAGNOSTICS_PASSWORD", "METRICS_PASSWORD", "CRASH_PASSWORD", "CRASH_KEY")}
    passwords["CIPHER_SECRET"] = secrets.token_hex(16)
    write("settings.env", "".join(f"BENCH_{k}={v}\n" for k, v in passwords.items()))
    write("users.toml", '[[users]]\nname="bench"\ndatabase="howuliking"\n'
          f'password="{passwords["DB_PASSWORD"]}"\n', 0o444)
    write("admin.conf", f'if ($http_authorization != "Bearer {passwords["ADMIN_TOKEN"]}") {{ return 403; }}\n')
    write("scrape-token", passwords["SCRAPE_TOKEN"], 0o444)
    write("grafana-password", secrets.token_hex(24), 0o444)
    (out / "logs").mkdir(mode=0o700)
    (out / "logs").chmod(0o1777)  # Both non-root Spring and the host need access.
    (out / "textfile").mkdir()
    (out / "textfile").chmod(0o755)
    template = Path("config/observability/alertmanager-local.yaml").read_text()
    write("alertmanager.yaml", template.replace("host.containers.internal:1025", "mailpit:1025"), 0o444)
    run("node", "scripts/local-auth-keys.mjs", out / "keys")
    for path in (out / "keys").iterdir():
        # Mount each file individually below a host-private parent directory.
        path.chmod(0o444)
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
    for path in (ca, leaf, out / "trust.p12"):
        path.chmod(0o444)
    out.rename(state)
