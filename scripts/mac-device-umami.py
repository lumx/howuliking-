"""Prepare the private, disposable Mac rehearsal's Umami destination."""
import json
import os
from pathlib import Path
import secrets
import subprocess
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import UUID

state = Path(".data/umami/mac-device")
compose = ["podman", "compose", "-p", "howuliking-umami-mac-device", "--env-file",
           str(state / "instance.env"), "-f", "compose.umami.yaml"]
os.umask(0o077)
if not (state / "instance.env").exists():
    subprocess.run(["scripts/umami-init", "mac-device"], check=True)
subprocess.run([*compose, "up", "-d", "--wait"], check=True)


def secret(name):
    path = state / name
    try:
        with path.open("x") as file:
            file.write(secrets.token_hex(32) + "\n")
    except FileExistsError:
        pass
    return path.read_text().strip()


def api(path, body=None, token=None):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    request = Request("http://127.0.0.1:3302/api/" + path, headers=headers,
                      data=json.dumps(body).encode() if body is not None else None)
    with urlopen(request, timeout=10) as response:
        return json.loads(response.read() or "null")


password = secret("admin-password")
try:
    token = api("auth/login", {"username": "admin", "password": password})["token"]
except HTTPError as error:
    if error.code not in (400, 401, 403):
        raise
    initial = api("auth/login", {"username": "admin", "password": "umami"})["token"]
    api("me/password", {"currentPassword": "umami", "newPassword": password}, initial)
    token = api("auth/login", {"username": "admin", "password": password})["token"]

name = "howuliking-product-synthetic"
sites = [s for s in api("websites", token=token)["data"] if s["name"] == name]
if len(sites) > 1:
    raise SystemExit("Ambiguous rehearsal website in Umami.")
site = sites[0] if sites else api("websites", {"name": name, "domain": "mac-device.test"}, token)
website = UUID(site["id"])
export_password = secret("export-password")
with open("config/umami/exporter-role.sql", "rb") as sql:
    subprocess.run([*compose, "exec", "-T", "-e", "RATING_PRODUCT_EXPORT_PASSWORD",
                    "db", "psql", "-Xq", "-U", "umami", "-d", "umami"], stdin=sql, check=True,
                   env={**os.environ, "RATING_PRODUCT_EXPORT_PASSWORD": export_password})
settings = state / "export.env"
temporary = state / ("export-" + secrets.token_hex(8))
temporary.write_text(f"RATING_PRODUCT_EXPORT_WEBSITE={website}\n"
                     f"RATING_PRODUCT_EXPORT_PASSWORD={export_password}\n"
                     "RATING_PRODUCT_EXPORT_NETWORK=howuliking-umami-mac-device_default\n"
                     "RATING_PRODUCT_ANALYTICS_ENABLED=true\nRATING_TRACING_EXPORT=true\n")
temporary.replace(settings)
