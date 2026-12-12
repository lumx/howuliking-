"""Protect observation-only beta releases, including an optional asynchronous worker."""
from pathlib import Path
import runpy
import unittest

from workstation_test_fixture import render_workstation, resource, resources


verify = runpy.run_path(str(Path(__file__).with_name("workstation-check")))["verify_moderation"]


def render(*overrides):
    args = ["--set-string", "production.origin.connectorIP=10.42.0.1,production.origin.backendCIDR=10.42.0.0/24"]
    for override in overrides:
        args.extend(["--set", override])
    return render_workstation(*args)


def container(docs, name):
    return resource(docs, "Deployment", name)["spec"]["template"]["spec"]["containers"][0]


class ModerationPolicyTest(unittest.TestCase):
    def test_invited_release_only_flags_with_or_without_worker(self):
        for enabled in (False, True):
            with self.subTest(worker=enabled):
                docs = resources(render("asyncModeration.enabled=" + str(enabled).lower()))
                values = {"privateBetaModeration": {"observeOnly": True, "singleOwner": True},
                          "asyncModeration": {"enabled": enabled, "autoRemove": False},
                          "production": {"publicAdmission": False}}
                api = container(docs, "api")
                verify(values, "api", api)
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

    def test_invited_overlay_cannot_enable_removals(self):
        result = render("asyncModeration.enabled=true,asyncModeration.autoRemove=true")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Observation-only moderation cannot enable automatic removal", result.stderr)
        self.assertNotEqual(render("asyncModeration.autoRemove=invalid").returncode, 0)

    def test_explicit_enforcement_profile_keeps_automatic_removal_and_holds(self):
        docs = resources(render("privateBetaModeration.observeOnly=false,privateBetaModeration.singleOwner=false",
                                "asyncModeration.enabled=true,asyncModeration.autoRemove=true",
                                "production.publicAdmission=true,production.redisTls=true,production.alertmanagerRoute=staffed"))
        values = {"privateBetaModeration": {"observeOnly": False, "singleOwner": False},
                  "asyncModeration": {"enabled": True, "autoRemove": True},
                  "production": {"publicAdmission": True}}
        for name in ("api", "moderation-worker"):
            verify(values, name, container(docs, name))


if __name__ == "__main__":
    unittest.main()
