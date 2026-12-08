#!/usr/bin/env python3
"""Exercise the dashboard default and optional staffed Alertmanager chart routes."""
import subprocess
import unittest

from workstation_test_fixture import ROOT, render_workstation, resource, resources


def render(route, *overrides):
    return render_workstation(
        "--set-string", "production.origin.apiHost=api.example.test,production.origin.authHost=auth.example.test,"
        "production.origin.adminHost=private.example.test,production.origin.connectorIP=10.1.0.10,"
        "production.origin.backendCIDR=10.42.0.0/16",
        "--set", "production.observability=true,production.workstationMedia=true,ppocr.enabled=true,"
        "ppocr.observeOnly=true,ppocr.device=cpu",
        "--set-string", f"ppocr.image=registry.example.test/ppocr@sha256:{'2' * 64}",
        "--set", f"production.alertmanagerRoute={route}", *overrides, invited=False,
    )


class AlertmanagerChartTest(unittest.TestCase):
    def test_selects_the_expected_mount(self):
        for route, key in [("dashboard", "alertmanager.yaml"), ("staffed", "alertmanager-staffed.yaml")]:
            with self.subTest(route=route):
                result = render(route)
                deployment = resource(resources(result), "Deployment", "alertmanager")
                volumes = deployment["spec"]["template"]["spec"]["volumes"]
                secret = next(volume["secret"] for volume in volumes if volume["name"] == "config")
                self.assertEqual(secret["items"], [{"key": key, "path": "alertmanager.yaml"}])
                if route == "dashboard":
                    workloads = subprocess.run([ROOT / "scripts/workstation-workloads"], input=result.stdout,
                                               capture_output=True, text=True, check=True, timeout=15).stdout.splitlines()
                    self.assertLessEqual({"ppocr", "storage", "prometheus", "alertmanager", "postgres-exporter"},
                                         set(workloads))

    def test_rejects_invalid_routes(self):
        for route, overrides in [("unrecognized", ()), ("staffed", ("--set", "production.observability=false"))]:
            with self.subTest(route=route):
                self.assertNotEqual(render(route, *overrides).returncode, 0)


if __name__ == "__main__":
    unittest.main()
