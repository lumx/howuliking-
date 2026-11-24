"""Check the prepared Mac stack and follow one harmless API request through Grafana."""
import base64
import json
import os
from pathlib import Path
import re
import ssl
import sys
import time
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def check():
    tls = ssl.create_default_context(cafile=str(Path(os.environ["MAC_DEVICE_TLS_DIR_HOW_U_LIKING_ENV"]) / "ca.pem"))
    for port, path in [(18443, "/actuator/health/readiness"), (18444, "/health/ready"), (18445, "/howuliking-local?max-keys=0")]:
        with urlopen(f"https://localhost:{port}{path}", context=tls, timeout=8):
            pass
    password = Path(".data/mac-device/observability/grafana-password").read_text().strip()
    basic = base64.b64encode(("admin:" + password).encode()).decode()

    def grafana(path):
        request = Request("http://127.0.0.1:3000/api/" + path,
                          headers={"Authorization": "Basic " + basic, "Accept": "application/json"})
        with urlopen(request, timeout=8) as response:
            return json.load(response)

    def proxy(uid, path):
        return grafana(f"datasources/proxy/uid/{uid}/{path}")

    dashboards = {row["uid"] for row in grafana("search?type=dash-db")}
    require({"beta-reliability", "beta-photo-and-product", "push-delivery", "redis-health"} <= dashboards,
            "A provisioned rehearsal dashboard is missing")
    require(grafana("datasources/uid/mobile-diagnostics/health")["status"] == "OK", "Diagnostics datasource unavailable")
    targets = proxy("prometheus", "api/v1/targets")["data"]["activeTargets"]
    expected = {"spring", "notifications", "pgdog", "postgres", "redis", "host", "alloy"}
    require(expected <= {t["labels"]["job"] for t in targets if t["health"] == "up"}, "A Prometheus target is down")
    query = urlencode({"query": "time() - max(rating_analytics_export_last_success_seconds > 0)"})
    samples = proxy("prometheus", "api/v1/query?" + query)["data"]["result"]
    require(samples and float(samples[0]["value"][1]) < 150, "Synthetic Umami exporter has no recent success")
    for url in ["http://127.0.0.1:3302/api/heartbeat", "http://127.0.0.1:9094/-/ready", "http://127.0.0.1:8010/_health/"]:
        with urlopen(url, timeout=12):
            pass
    print("HTTPS, four dashboards, seven scrape targets, diagnostics, synthetic export, Alertmanager and GlitchTip ready.", flush=True)
    try:
        urlopen("https://localhost:18443/v1/me", context=tls, timeout=8).close()
    except HTTPError as error:
        require(error.code == 401, "Unexpected anonymous profile response")
        trace = error.headers.get("X-Trace-ID", "")
        request_id = error.headers.get("X-Request-ID", "")
    else:
        raise RuntimeError("Anonymous profile request unexpectedly succeeded")
    require(re.fullmatch("[0-9a-f]{32}", trace) and re.fullmatch("[0-9a-f-]{36}", request_id),
            "API response missing correlation headers")
    query = urlencode({"query": '{job="spring"} |= "' + request_id + '"', "limit": 5})
    for _ in range(40):
        streams = proxy("loki", "loki/api/v1/query_range?" + query)["data"]["result"]
        if any(json.loads(line).get("traceId") == trace for stream in streams for _, line in stream["values"]):
            try:
                if proxy("tempo", "api/traces/" + trace).get("batches"):
                    print("The same API request appeared in Loki and opened by trace ID in Tempo.")
                    return
            except HTTPError as error:
                if error.code != 404:
                    raise
        time.sleep(2)
    raise RuntimeError("Timed out correlating the API response with Loki and Tempo")


try:
    check()
except (OSError, KeyError, ValueError, RuntimeError) as failure:
    sys.exit(f"Mac rehearsal check failed: {failure}")
