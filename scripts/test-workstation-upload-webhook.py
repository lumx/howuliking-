#!/usr/bin/env python3
"""Check the callback boundary without using workstation credentials."""
import json
from pathlib import Path
import subprocess
import tempfile
import tomllib
import unittest

from workstation_test_fixture import ROOT, render_workstation, resource, resources


def render(*overrides):
    return resources(render_workstation(
        "--set-string", "production.origin.connectorIP=10.42.0.2,production.origin.backendCIDR=10.42.0.0/24",
        *overrides))


class UploadWebhookTest(unittest.TestCase):
    def test_is_opt_in_and_absent_during_bootstrap(self):
        for docs in (render(), render("--set", "production.uploadWebhook=true,production.secretsOnly=true")):
            self.assertNotIn("upload-webhook", json.dumps(docs))

    def test_only_storage_can_call_the_private_listener(self):
        docs = render("--set", "production.uploadWebhook=true")
        service = resource(docs, "Service", "upload-webhook")["spec"]
        self.assertEqual(service, {"type": "ClusterIP", "selector": {"app": "api"},
                                   "ports": [{"name": "callback", "port": 8082}]})
        self.assertEqual([p["port"] for p in resource(docs, "Service", "api")["spec"]["ports"]], [8080])
        policy = resource(docs, "NetworkPolicy", "upload-webhook")["spec"]
        self.assertEqual(policy["podSelector"], {"matchLabels": {"app": "api"}})
        self.assertEqual(policy["ingress"], [{"from": [{"podSelector": {"matchLabels": {"app": "storage"}}}],
                                               "ports": [{"protocol": "TCP", "port": 8082}]}])
        for app, field in (("api", "RATING_PHOTO_WEBHOOK_TOKEN"), ("storage", "WEED_NOTIFICATION_WEBHOOK_BEARER_TOKEN")):
            spec = resource(docs, "Deployment", app)["spec"]["template"]["spec"]
            container = next(c for c in spec["containers"] if c["name"] == app)
            env = {e["name"]: e for e in container["env"]}
            self.assertEqual(env[field]["valueFrom"]["secretKeyRef"], {"name": "app-storage", "key": "upload-webhook-token"})
            if app == "api":
                self.assertEqual(env["RATING_PHOTO_WEBHOOK_ENABLED"]["value"], "true")
                self.assertEqual(env["RATING_PHOTO_WEBHOOK_BIND"]["value"], "0.0.0.0")
                self.assertEqual(env["RATING_PHOTO_WEBHOOK_PORT"]["value"], "8082")
            else:
                self.assertIn("/etc/seaweedfs/notification.toml", [m["mountPath"] for m in container["volumeMounts"]])
        config = resource(docs, "ConfigMap", "upload-webhook")["data"]["notification.toml"]
        hook = tomllib.loads(config)["notification"]["webhook"]
        self.assertTrue(hook["enabled"])
        self.assertEqual(hook["endpoint"], "http://upload-webhook:8082/internal/storage/upload")
        self.assertEqual(hook["event_types"], ["create", "update"])
        self.assertEqual(hook["path_prefixes"], ["/buckets/photos/staging/"])
        self.assertNotIn("bearer_token", hook)
        self.assertIn("StorageWebhookDeliveryFailed", resource(docs, "ConfigMap", "live-metrics")["data"]["site-alerts.yaml"])
        self.assertIn("rating_photo_webhook_total", json.dumps(resource(docs, "ConfigMap", "live-dashboards")))

    def test_fresh_bundle_contains_separate_token(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "media"
            subprocess.run([ROOT / "scripts/workstation-media", out], check=True, stdout=subprocess.DEVNULL)
            fields = json.loads((out / "app-storage.json").read_text())
            self.assertTrue(len(fields["upload-webhook-token"]) == 64)
            self.assertNotIn(fields["upload-webhook-token"], fields["identities.json"])


if __name__ == "__main__":
    unittest.main()
