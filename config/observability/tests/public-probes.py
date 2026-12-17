"""Exercise the chart's public blackbox modules with a loopback TLS origin."""
import json
import os
from pathlib import Path
import socket
import ssl
import subprocess
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlencode
from urllib.request import ProxyHandler, build_opener

config = Path(__file__).resolve().parents[2] / "benchmarks/workstation/chart/live-observability/blackbox.yaml"
association = {"relation": ["delegate_permission/common.handle_all_urls"], "target": {
    "namespace": "android_app", "package_name": "com.howuliking.app.dev",
    "sha256_cert_fingerprints": [":".join(["AB"] * 32)]}}
public_key = {"kty": "RSA", "kid": "fixture", "e": "AQAB", "n": "AQID"}
cases = [
    ("bao", {"sealed": False}, True),
    ("bao", {"sealed": True}, False),
    ("bao", {"initialized": False}, False),
    ("https_assetlinks", [association], True),
    ("https_assetlinks", [{**association, "target": {**association["target"], "package_name": "other.app"}}], False),
    ("https_assetlinks", "<html>maintenance</html>", False),
    ("https_jwks", {"keys": [public_key]}, True),
    ("https_jwks", {"keys": []}, False),
    ("https_jwks", {"keys": [public_key, {"kty": "oct", "k": "fixture"}]}, False),
    ("https_jwks", "<html>maintenance</html>", False),
]


def status_code(body):
    if isinstance(body, dict):
        if body.get("sealed"):
            return 503
        if body.get("initialized") is False:
            return 501
    return 200


class Origin(BaseHTTPRequestHandler):
    def do_GET(self):
        _, body, _ = cases[int(self.path[1:])]
        raw = (body if isinstance(body, str) else json.dumps(body)).encode()
        self.send_response(status_code(body))
        self.send_header("Content-Type", "text/html" if isinstance(body, str) else "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def log_message(self, *_):
        pass


def verify(binary, directory):
    cert, key = directory / "cert.pem", directory / "key.pem"
    subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
                    "-subj", "/CN=localhost", "-addext", "subjectAltName=IP:127.0.0.1,DNS:openbao.fixture.svc",
                    "-keyout", key, "-out", cert], stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, check=True)
    rendered = directory / "blackbox.yaml"
    rendered.write_text(config.read_text().replace("{{ .Release.Namespace }}", "fixture")
                        .replace("/run/bao/ca.crt", str(cert)))
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    tls.load_cert_chain(cert, key)
    with ThreadingHTTPServer(("127.0.0.1", 0), Origin) as server:
        server.socket = tls.wrap_socket(server.socket, server_side=True)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            exporter = f"127.0.0.1:{sock.getsockname()[1]}"
        client = build_opener(ProxyHandler({}))
        with subprocess.Popen([binary, "--config.file", rendered, "--web.listen-address", exporter],
                              env={**os.environ, "SSL_CERT_FILE": str(cert), "NO_PROXY": "127.0.0.1"},
                              stdout=subprocess.DEVNULL) as process:
            try:
                for _ in range(100):
                    if process.poll() is not None:
                        raise RuntimeError("Exporter exited before readiness")
                    try:
                        with client.open(f"http://{exporter}/-/healthy", timeout=1):
                            break
                    except OSError:
                        time.sleep(0.05)
                else:
                    raise RuntimeError("Exporter did not become ready")
                for i, (module, body, expected) in enumerate(cases):
                    query = urlencode({"module": module, "target": f"https://127.0.0.1:{server.server_port}/{i}"})
                    with client.open(f"http://{exporter}/probe?{query}", timeout=10) as response:
                        lines = response.read().decode().splitlines()
                    assert f"probe_success {int(expected)}" in lines, f"Unexpected result for {module} case {i}"
                    assert f"probe_http_status_code {status_code(body)}" in lines, f"Fixture response missing for {module} case {i}"
            finally:
                process.terminate()
                server.shutdown()
    print(f"PASS {len(cases)} Cloudflare and OpenBao probe fixtures")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as work:
        verify(sys.argv[1], Path(work))
