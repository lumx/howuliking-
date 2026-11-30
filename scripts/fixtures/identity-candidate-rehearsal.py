"""Runtime checks for scripts/identity-candidates on the labeled Linux fixture cluster."""
from contextlib import contextmanager, ExitStack
import json
import os
from pathlib import Path
import re
import select
import subprocess as sp
import sys
import time
from uuid import uuid4

import requests

ROOT = Path(__file__).resolve().parents[2]
STATE = ROOT / ".data/workstation-bench"
K = [STATE / "tools/kubectl", "--kubeconfig", STATE / "kubeconfig", "--context", "k3d-howuliking-workstation",
     "--namespace", "howuliking-bench", "--request-timeout=120s"]
NODE = "k3d-howuliking-workstation-server-0"


def kube(*args, data=None):
    result = sp.run([*K, *args], input=data, text=True, stdout=sp.PIPE, stderr=sp.PIPE)
    if result.returncode:
        raise RuntimeError(f"kubectl {args[0]} {args[1]} failed in the disposable namespace")
    return result.stdout


def import_images(images):
    if kube("get", "namespace", "howuliking-bench", "-o", "jsonpath={.metadata.labels.purpose}") != "howuliking-synthetic":
        raise RuntimeError("disposable namespace label mismatch")
    if json.loads(kube("get", "nodes", "-o", "json"))["items"][0]["metadata"]["name"] != NODE:
        raise RuntimeError("unexpected disposable node")
    dockerfile = (ROOT / "config/images/openbao/Dockerfile").read_text()
    base = re.findall(r"^FROM (quay.io/openbao/openbao:[^ ]+@sha256:[a-f0-9]{64})$", dockerfile, re.M)
    if len(base) != 1:
        raise RuntimeError("cannot identify the pinned vendor snapshot source")
    source = "localhost/howuliking-restore-source:" + base[0].split("@sha256:")[1][:16]
    sp.run(["docker", "pull", "--platform", "linux/amd64", base[0]], stdout=sp.DEVNULL, check=True)
    sp.run(["docker", "tag", base[0], source], check=True)
    with sp.Popen(["docker", "save", source, *images], stdout=sp.PIPE) as save:
        sp.run(["docker", "exec", "-i", NODE, "ctr", "-n", "k8s.io", "images", "import", "-"],
               stdin=save.stdout, stdout=sp.DEVNULL, check=True)
        save.stdout.close()
        if save.wait():
            raise RuntimeError("candidate image export failed")
    runtime = json.loads(sp.check_output(["docker", "exec", NODE, "crictl", "images", "-o", "json"]))
    # Classic Docker reports the config digest. Its containerd image store reports the OCI index digest.
    tags = {tag: {img["id"]} for img in runtime["images"] for tag in img.get("repoTags", [])}
    rows = sp.check_output(["docker", "exec", NODE, "ctr", "-n", "k8s.io", "images", "ls"], text=True)
    for row in rows.splitlines()[1:]:
        tag, _, digest = row.split(maxsplit=3)[:3]
        if tag in tags:
            tags[tag].add(digest)
    if any(image_id not in tags.get(tag, set()) for tag, image_id in images.items()):
        raise RuntimeError("disposable image differs from the scanned image")
    return source


@contextmanager
def resource(kind, name, **values):
    doc = dict(apiVersion="v1", kind=kind, metadata={"name": name}, **values)
    kube("create", "-f", "-", data=json.dumps(doc))
    try:
        yield name
    finally:
        kube("delete", kind, name, "--wait=true", "--timeout=90s")


@contextmanager
def forward(target, port):
    with sp.Popen([*K, "port-forward", "--address=127.0.0.1", target, f":{port}"],
                  stdout=sp.PIPE, stderr=sp.DEVNULL, text=True) as proc:
        try:
            if not select.select([proc.stdout], [], [], 20)[0]:
                raise RuntimeError(f"port forward timed out for {target}")
            match = re.search(r"127\.0\.0\.1:(\d+)", proc.stdout.readline())
            if not match:
                raise RuntimeError(f"port forward failed for {target}")
            yield f"http://127.0.0.1:{match[1]}"
        finally:
            proc.terminate()


def http(step, method, url, expected=(200,), **kwargs):
    try:
        reply = requests.request(method, url, allow_redirects=False, timeout=40, **kwargs)
    except requests.RequestException:
        raise RuntimeError(f"{step}: local fixture connection failed") from None
    if reply.status_code not in expected:
        raise RuntimeError(f"{step}: HTTP {reply.status_code}")
    return reply


def require(ok, message):
    if not ok:
        raise RuntimeError(message)


def check_signin(image):
    name = "candidate-kratos-" + uuid4().hex[:10]
    address = name + "@howuliking.test"
    messages = set()
    spec = json.loads(kube("get", "deploy/kratos", "-o", "json"))["spec"]["template"]["spec"]
    for container in spec["initContainers"] + spec["containers"]:
        require(any(entry["name"] == "DSN" and "@postgres:5432/kratos?" in entry.get("value", "")
                    for entry in container["env"]), "expected disposable PostgreSQL identity database")
        container.update(image=image, imagePullPolicy="Never")
    with ExitStack() as stack:
        stack.enter_context(resource("Pod", name, spec=spec))
        kube("wait", "--for=condition=Ready", "pod/" + name, "--timeout=110s")
        baseline = stack.enter_context(forward("deploy/kratos", 4433))
        candidate = stack.enter_context(forward("pod/" + name, 4433))
        admin = stack.enter_context(forward("pod/" + name, 4434))
        api = stack.enter_context(forward("deploy/api-a", 8080)) + "/v1/me"
        mail = stack.enter_context(forward("svc/mailpit", 8025))
        headers = {"Accept": "application/json"}

        def flow(base, action, fields):
            start = base + "/self-service/" + action
            flow_id = http(action, "GET", start + "/api", headers=headers).json()["id"]
            url = start + "?flow=" + flow_id
            body = {"method": "code", **fields}
            state = http(action, "POST", url, (200, 400), headers=headers, json=body).json()
            require(state.get("state") == "sent_email", action + ": challenge missing")
            for _ in range(60):
                rows = http("fixture inbox", "GET", mail + "/api/v1/search", params={"query": "to:" + address}).json()
                for msg in rows.get("messages") or []:
                    if msg["ID"] in messages or [a["Address"] for a in msg["To"]] != [address]:
                        continue
                    messages.add(msg["ID"])
                    text = http("fixture email", "GET", mail + "/api/v1/message/" + msg["ID"]).json()["Text"]
                    code = re.search(r"\b\d{6}\b", text)
                    require(code, "fixture email lacked a code")
                    return http(action, "POST", url, headers=headers, json={**body, "code": code[0]}).json()
                time.sleep(0.5)
            raise RuntimeError(action + ": fixture email timed out")

        def clean_mail():
            if messages:
                http("fixture mail cleanup", "DELETE", mail + "/api/v1/messages", (200, 204), json={"IDs": list(messages)})

        stack.callback(clean_mail)
        identity = flow(baseline, "registration", {"traits": {"email": address}})["session"]["identity"]["id"]
        stack.callback(http, "identity cleanup", "DELETE", admin + "/admin/identities/" + identity, (204, 404))
        session = flow(candidate, "login", {"identifier": address})
        require(session["session"]["identity"]["id"] == identity, "candidate login returned another identity")
        opaque = session["session_token"]
        jwt = http("JWT issuance", "GET", candidate + "/sessions/whoami?tokenize_as=api",
                   headers={"X-Session-Token": opaque}).json()["tokenized"]
        auth = {"Authorization": "Bearer " + jwt}
        http("opaque session denial", "GET", api, (401,), headers={"Authorization": "Bearer " + opaque})
        http("fixture terms", "PUT", api + "/terms", (204,), headers=auth, json={"version": 1})
        # Register cleanup before writing the profile so a later assertion cannot strand it.
        with ExitStack() as profile:
            profile.callback(http, "fixture account deletion", "DELETE", api, (204,), headers=auth)
            http("fixture profile setup", "PATCH", api, headers=auth,
                 json={"username": "q" + uuid4().hex[:12], "displayName": "Fixture"})
            http("signed profile", "GET", api, headers=auth)
        http("deleted account denial", "GET", api, (403,), headers=auth)


def raft_server(stack, image):
    name = "candidate-bao-" + uuid4().hex[:10]
    config = {"storage": {"raft": {"path": "/data", "node_id": "single"}}, "ui": True,
              "listener": {"tcp": {"address": "127.0.0.1:8200", "tls_disable": True}},
              "api_addr": "http://127.0.0.1:8200", "cluster_addr": "https://127.0.0.1:8201"}
    stack.enter_context(resource("ConfigMap", name, data={"bao.json": json.dumps(config)}))
    container = {"name": "bao", "image": image, "imagePullPolicy": "Never",
                 "command": ["bao", "server", "-config=/config/bao.json"],
                 "readinessProbe": {"exec": {"command": ["wget", "-qO", "/dev/null", "http://127.0.0.1:8200/v1/sys/init"]},
                                    "periodSeconds": 2},
                 "securityContext": {"allowPrivilegeEscalation": False, "capabilities": {"drop": ["ALL"]}},
                 "volumeMounts": [{"name": "data", "mountPath": "/data"}, {"name": "config", "mountPath": "/config", "readOnly": True}]}
    spec = {"restartPolicy": "Never", "automountServiceAccountToken": False, "enableServiceLinks": False,
            "securityContext": {"fsGroup": 1000}, "containers": [container],
            "volumes": [{"name": "data", "emptyDir": {}}, {"name": "config", "configMap": {"name": name}}]}
    stack.enter_context(resource("Pod", name, spec=spec))
    kube("wait", "--for=condition=Ready", "pod/" + name, "--timeout=90s")
    base = stack.enter_context(forward("pod/" + name, 8200)) + "/v1"
    init = http("Raft init", "PUT", base + "/sys/init", json={"secret_shares": 1, "secret_threshold": 1}).json()
    key = init["keys_base64"][0]
    require(not http("Raft unseal", "PUT", base + "/sys/unseal", json={"key": key}).json()["sealed"], "unseal failed")
    return base, key, {"X-Vault-Token": init["root_token"]}


def check_restore(source, candidate):
    with ExitStack() as stack:
        old, key, original = raft_server(stack, source)
        new, _, destination = raft_server(stack, candidate)
        http("fixture KV mount", "POST", old + "/sys/mounts/check", (204,), headers=original, json={"type": "kv", "options": {"version": "2"}})
        marker = uuid4().hex
        path = "/check/data/marker"
        http("fixture marker", "POST", old + path, headers=original, json={"data": {"marker": marker}})
        http("fixture ACL", "PUT", old + "/sys/policies/acl/reader", (204,), headers=original,
             json={"policy": 'path "check/data/marker" { capabilities = ["read"] }'})
        token = http("fixture token", "POST", old + "/auth/token/create", headers=original, json={"policies": ["reader"], "ttl": "15m"}).json()
        reader = {"X-Vault-Token": token["auth"]["client_token"]}
        snapshot = http("snapshot save", "GET", old + "/sys/storage/raft/snapshot", headers=original).content
        http("snapshot restore", "POST", new + "/sys/storage/raft/snapshot-force", (200, 204), headers=destination, data=snapshot)
        for _ in range(90):
            if http("seal status", "GET", new + "/sys/seal-status").json()["sealed"]:
                break
            time.sleep(.5)
        else:
            raise RuntimeError("restored node did not seal")
        require(not http("source-key unseal", "PUT", new + "/sys/unseal", json={"key": key}).json()["sealed"], "source-key unseal failed")
        for _ in range(60):
            if http("restore readiness", "GET", new + "/sys/health", (200, 429, 503)).status_code == 200:
                break
            time.sleep(.5)
        require(http("restored read", "GET", new + path, headers=reader).json()["data"]["data"]["marker"] == marker, "restored marker mismatch")
        http("restored ACL denial", "POST", new + path, (403,), headers=reader, json={"data": {"marker": "denied"}})
        http("replaced token denial", "GET", new + "/sys/mounts", (403,), headers=destination)
        check_jwt(new, original, path, marker)
        require("text/html" in http("web UI", "GET", new[:-3] + "/ui/").headers["Content-Type"], "web UI missing")


def check_jwt(base, root_auth, path, marker):
    import base64
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import padding, rsa

    def encode(value):
        return base64.urlsafe_b64encode(json.dumps(value).encode()).rstrip(b"=").decode()

    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    pub = key.public_key().public_bytes(serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo).decode()
    http("JWT mount", "POST", base + "/sys/auth/check-jwt", (204,), headers=root_auth, json={"type": "jwt"})
    http("JWT config", "POST", base + "/auth/check-jwt/config", (200, 204), headers=root_auth,
         json={"jwt_validation_pubkeys": [pub], "jwt_supported_algs": ["RS256"], "bound_issuer": "fixture"})
    http("JWT role", "POST", base + "/auth/check-jwt/role/reader", (200, 204), headers=root_auth,
         json={"role_type": "jwt", "user_claim": "sub", "bound_audiences": ["reader"], "token_policies": ["reader"]})
    for audience in ("reader", "other"):
        body = encode({"alg": "RS256"}) + "." + encode({"sub": "fixture", "iss": "fixture", "aud": audience, "exp": int(time.time()) + 120})
        signature = key.sign(body.encode(), padding.PKCS1v15(), hashes.SHA256())
        jwt = body + "." + base64.urlsafe_b64encode(signature).rstrip(b"=").decode()
        reply = http("JWT audience check", "POST", base + "/auth/check-jwt/login", (200,) if audience == "reader" else (400, 403),
                     json={"role": "reader", "jwt": jwt})
        if audience == "reader":
            auth = {"X-Vault-Token": reply.json()["auth"]["client_token"]}
            require(http("JWT scoped read", "GET", base + path, headers=auth).json()["data"]["data"]["marker"] == marker,
                    "JWT reader returned wrong marker")


if __name__ == "__main__":
    try:
        kratos, kratos_id, bao, bao_id = sys.argv[1:]
        source = import_images({kratos: kratos_id, bao: bao_id})
        check_signin(kratos)
        check_restore(source, bao)
    except (OSError, RuntimeError, ValueError, KeyError, sp.SubprocessError) as exc:
        sys.exit(f"ERROR {exc}")
