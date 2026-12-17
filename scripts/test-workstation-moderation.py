"""Protect store beta enforcement and separate observation-only releases."""
import os
from pathlib import Path
import runpy
import subprocess
import sys
import unittest

from workstation_test_fixture import REVIEWER_ACCESS, render_workstation, resource, resources


verify = runpy.run_path(str(Path(__file__).with_name("workstation-check")))["verify_moderation"]


def render(*overrides):
    args = ["--set-string", "production.origin.connectorIP=10.42.0.1,production.origin.backendCIDR=10.42.0.0/24"]
    for override in overrides:
        args.extend(["--set", override])
    return render_workstation(*args)


def container(docs, name):
    return resource(docs, "Deployment", name)["spec"]["template"]["spec"]["containers"][0]


STORE = ("privateBetaModeration.prePublish=true,privateBetaModeration.observeOnly=false",
         "ppocr.enabled=true,ppocr.observeOnly=true,visualShadow.privateIP=10.42.0.1",
         "images.ppocr=registry.example.test/ppocr@sha256:" + "1" * 64)


def check_scanner_runtime():
    """Run the chart image offline with only a harmless, locally generated signature."""
    docs = resources(render(*STORE))
    config = resource(docs, "ConfigMap", "clamav")["data"]
    daemon = config["clamd.conf"]
    # This isolated container has a synthetic .ndb file and no timestamped vendor database.
    assert "FailIfCvdOlderThan 7" in daemon
    daemon = daemon.replace("FailIfCvdOlderThan 7", "TCPAddr 127.0.0.1")
    marker = "howuliking-harmless-upload-scanner-test"
    command = r"""
printf '%s\n' "$1" > /tmp/clamd.conf
printf '%s\n' "$2" > /tmp/freshclam.conf
printf 'PhotoFixture:0:*:%s\n' "$3" > /definitions/fixture.ndb
printf '%s' "$4" > /tmp/flagged
printf 'ordinary synthetic file' > /tmp/clean
freshclam --config-file=/tmp/freshclam.conf --version
clamd --config-file=/tmp/clamd.conf &
daemon=$!
trap 'kill "$daemon" 2>/dev/null || true' EXIT
scan() { clamdscan --config-file=/tmp/clamd.conf --stream --no-summary "$1"; }
attempt=0
until scan /tmp/clean >/dev/null 2>&1; do
    kill -0 "$daemon"
    attempt=$((attempt + 1))
    test "$attempt" -lt 20
    sleep 1
done
result=0
scan /tmp/flagged >/tmp/verdict || result=$?
test "$result" = 1
grep -q 'PhotoFixture.* FOUND' /tmp/verdict
"""
    subprocess.run([os.environ.get("CONTAINER_ENGINE", "docker"), "run", "--rm", "--network", "none",
                    "--user", "10001:10001", "--read-only", "--cap-drop=ALL",
                    "--tmpfs", "/tmp:mode=1777", "--tmpfs", "/definitions:mode=1777",
                    "--entrypoint", "/bin/sh", container(docs, "clamav")["image"], "-ec", command,
                    "check-scanner", daemon, config["freshclam.conf"], marker.encode().hex(), marker],
                   check=True, timeout=180)


class ModerationPolicyTest(unittest.TestCase):
    def test_invited_release_only_flags_with_or_without_worker(self):
        for enabled in (False, True):
            with self.subTest(worker=enabled):
                docs = resources(render("asyncModeration.enabled=" + str(enabled).lower()))
                values = {"privateBetaModeration": {"observeOnly": True, "singleOwner": True},
                          "asyncModeration": {"enabled": enabled, "autoRemove": False},
                          "production": {"publicAdmission": False}}
                self.assertFalse(any(d["metadata"]["name"] in ("clamav", "freshclam") for d in docs))
                api = container(docs, "api")
                verify(values, "api", api)
                legacy = [entry for entry in api["env"] if entry["name"] != "RATING_MODERATION_PRE_PUBLISH"]
                verify(values, "api", {"env": legacy})
                with self.assertRaisesRegex(ValueError, "PRE_PUBLISH"):
                    verify(values, "api", {"env": legacy + [{"name": "RATING_MODERATION_PRE_PUBLISH", "value": "true"}]})
                self.assertEqual(enabled, any(d["kind"] == "Deployment" and d["metadata"]["name"] == "moderation-worker"
                                              for d in docs))
                if enabled:
                    worker = container(docs, "moderation-worker")
                    verify(values, "moderation-worker", worker)
                    for key in ("AUTO_REMOVE", "HOLD_EXHAUSTED"):
                        setting = next(e for e in worker["env"] if e["name"] == "RATING_MODERATION_" + key)
                        setting["value"] = "true"
                        with self.assertRaisesRegex(ValueError, key):
                            verify(values, "moderation-worker", worker)
                        setting["value"] = "false"
                for key in ("OBSERVE_ONLY", "SINGLE_OWNER"):
                    setting = next(e for e in api["env"] if e["name"] == "RATING_MODERATION_" + key)
                    setting["value"] = "false"
                    with self.assertRaisesRegex(ValueError, key):
                        verify(values, "api", api)
                    setting["value"] = "true"

    def test_store_beta_requires_all_providers_and_no_post_publication_worker(self):
        docs = resources(render(*STORE))
        values = {"privateBetaModeration": {"prePublish": True, "observeOnly": False, "singleOwner": True},
                  "asyncModeration": {"enabled": False, "autoRemove": False},
                  "visualShadow": {"privateIP": "10.42.0.1"}, "production": {"publicAdmission": False}}
        api = container(docs, "api")
        verify(values, "api", api)
        scanner = container(docs, "clamav")
        updater = container(docs, "freshclam")
        self.assertRegex(scanner["image"], r"@sha256:[0-9a-f]{64}$")
        self.assertEqual(scanner["image"], updater["image"])
        for pod, readonly in ((scanner, True), (updater, False)):
            mounts = {v["name"]: v for v in pod["volumeMounts"]}
            self.assertEqual(set(mounts), {"definitions", "config", "temp"})
            self.assertEqual(mounts["definitions"]["readOnly"], readonly)
            self.assertTrue(pod["securityContext"]["readOnlyRootFilesystem"])
        self.assertEqual(resource(docs, "Service", "clamav")["spec"]["type"], "ClusterIP")
        policy = resource(docs, "NetworkPolicy", "clamav-private")["spec"]
        self.assertEqual(policy["egress"], [])
        self.assertEqual(policy["ingress"], [{"from": [{"podSelector": {"matchLabels": {"component": "api"}}}],
                                             "ports": [{"protocol": "TCP", "port": 3310}]}])
        self.assertEqual(resource(docs, "NetworkPolicy", "freshclam-updates")["spec"]["ingress"], [])
        setting = next(e for e in api["env"] if e["name"] == "RATING_MODERATION_PRE_PUBLISH")
        setting["value"] = "false"
        with self.assertRaisesRegex(ValueError, "PRE_PUBLISH"):
            verify(values, "api", api)
        for override in ("privateBetaModeration.observeOnly=true", "privateBetaModeration.singleOwner=false",
                         "asyncModeration.enabled=true", "production.deferModeration=true",
                         "ppocr.enabled=false,ppocr.observeOnly=false", "visualShadow.privateIP=",
                         "images.clamav=", "images.clamav=clamav/clamav:latest"):
            with self.subTest(override=override):
                self.assertNotEqual(render(*STORE, override).returncode, 0)

    def test_invited_overlay_cannot_enable_removals(self):
        result = render("asyncModeration.enabled=true,asyncModeration.autoRemove=true")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Observation-only moderation cannot enable automatic removal", result.stderr)
        self.assertNotEqual(render("asyncModeration.autoRemove=invalid").returncode, 0)

    def test_explicit_enforcement_profile_keeps_automatic_removal_and_holds(self):
        docs = resources(render(REVIEWER_ACCESS, "privateBetaModeration.observeOnly=false,privateBetaModeration.singleOwner=false",
                                "asyncModeration.enabled=true,asyncModeration.autoRemove=true",
                                "production.publicAdmission=true,production.redisTls=true,production.alertmanagerRoute=staffed"))
        values = {"privateBetaModeration": {"observeOnly": False, "singleOwner": False},
                  "asyncModeration": {"enabled": True, "autoRemove": True},
                  "production": {"publicAdmission": True}}
        for name in ("api", "moderation-worker"):
            verify(values, name, container(docs, name))


if __name__ == "__main__":
    if "--runtime" in sys.argv:
        sys.argv.remove("--runtime")
        check_scanner_runtime()
    unittest.main()
