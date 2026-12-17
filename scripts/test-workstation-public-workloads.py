"""Exercise the admission checks with the actual public Helm templates."""
import json
from pathlib import Path
import runpy
import unittest
from unittest.mock import patch

from workstation_test_fixture import REVIEWER_ACCESS, IMAGES, render_workstation, resources


verify = runpy.run_path(str(Path(__file__).with_name("workstation-check")))["verify_public_workloads"]
KUBE = ["kubectl", "--context", "fixture", "-n", "fixture"]


def fixture(dedicated):
    images = {name: f"registry.example.test/{name}@sha256:{'1' * 64}" for name in IMAGES}
    privacy = images["api"].replace("/api@", "/privacy@") if dedicated else ""
    mode = "firebase" if dedicated else "subscriptions-only"
    docs = resources(render_workstation(
        "--set-string", "production.origin.connectorIP=10.42.0.1,production.origin.backendCIDR=10.42.0.0/24",
        "-f", str(Path(__file__).resolve().parents[1] / "config/workstation/values-public-beta.yaml"),
        "--set", REVIEWER_ACCESS,
        "--set", f"production.apiReplicas=2,production.senderMode={mode},production.privacyWorkerImage={privacy}"))
    values = {"images": images, "asyncModeration": {"enabled": True, "autoRemove": True},
              "privateBetaModeration": {"singleOwner": False, "observeOnly": False, "prePublish": False},
              "production": {"moderationWeb": {"enabled": True, "team": "review-fixture", "audience": "a" * 64},
                             "publicAdmission": True, "apiReplicas": 2, "senderMode": mode, "redisTls": True,
                             "privacyWorkerImage": privacy, "alertmanagerRoute": "staffed", "observability": True}}
    deployments = {d["metadata"]["name"]: d for d in docs if d["kind"] == "Deployment"}
    for d in deployments.values():
        d["metadata"]["generation"] = 2
        d["status"] = dict.fromkeys(("replicas", "availableReplicas", "updatedReplicas", "readyReplicas"),
                                    d["spec"]["replicas"])
        d["status"]["observedGeneration"] = 2
    return values, deployments


class WorkloadTest(unittest.TestCase):
    def check(self, values, deployments):
        def read(command):
            self.assertEqual(command[:len(KUBE) + 2], KUBE + ["get", "deployment"])
            self.assertEqual(command[-2:], ["-o", "json"])
            names = command[len(KUBE) + 2:-2]
            return json.dumps({"items": [deployments[n] for n in names if n in deployments]})

        with patch("subprocess.check_output", side_effect=read):
            verify(KUBE, values)

    def test_api_owned_privacy_jobs_and_subscriptions(self):
        self.check(*fixture(False))

    def test_release_drift_blocks_admission(self):
        values, deployments = fixture(True)
        self.check(values, deployments)
        for name in ("api", "moderation-worker", "notification-service", "privacy-worker",
                     "privacy-archive-worker", "alertmanager"):
            d = deployments[name]
            spec = d["spec"]["template"]["spec"]
            main = next(c for c in spec["containers"] if c["name"] == name)
            with self.subTest(name=name), patch.dict(main, image="stale"), self.assertRaisesRegex(ValueError, "image"):
                self.check(values, deployments)
            for key in ("observedGeneration", "readyReplicas", "updatedReplicas", "availableReplicas"):
                with self.subTest(name=name, key=key), patch.dict(d["status"], {key: 0}), self.assertRaises(ValueError):
                    self.check(values, deployments)
        for name, flag in (("api", "RATING_MODERATION_WEB_AUDIENCE"), ("api", "RATING_REPEATED_REPORTS_ONLY"), ("api", "RATING_PRIVACY_JOBS_ENABLED"),
                           ("moderation-worker", "RATING_MODERATION_HOLD_EXHAUSTED"),
                           ("privacy-archive-worker", "RATING_PRIVACY_ARCHIVE_ENABLED"),
                           ("privacy-worker", "RATING_PRIVACY_MAINTENANCE_ENABLED"),
                           ("notification-service", "RATING_PUSH_WORKER_ENABLED")):
            containers = deployments[name]["spec"]["template"]["spec"]["containers"]
            env = next(c for c in containers if c["name"] == name)["env"]
            entry = next(item for item in env if item["name"] == flag)
            with self.subTest(flag=flag), patch.dict(entry, value="wrong"), self.assertRaises(ValueError):
                self.check(values, deployments)
        volumes = deployments["alertmanager"]["spec"]["template"]["spec"]["volumes"]
        config = next(v for v in volumes if v["name"] == "config")
        with patch.dict(config["secret"]["items"][0], key="alertmanager.yaml"), self.assertRaisesRegex(ValueError, "route"):
            self.check(values, deployments)
        del deployments["moderation-worker"]
        with self.assertRaisesRegex(ValueError, "Missing deployment"):
            self.check(values, deployments)


if __name__ == "__main__":
    unittest.main()
