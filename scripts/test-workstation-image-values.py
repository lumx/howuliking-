"""The credential store must start with the same digest that the installer imports."""
import json
from pathlib import Path
import runpy
import subprocess
import tempfile
from unittest import mock
import unittest


ROOT = Path(__file__).resolve().parents[1]
CHART = ROOT / "config/benchmarks/workstation/chart"
image_tools = runpy.run_path(str(ROOT / "scripts/workstation-images"))
image_values = image_tools["identity_values"]


class BootstrapImageTest(unittest.TestCase):
    def test_unrelated_values_stop_import_before_contacting_the_cluster(self):
        with tempfile.TemporaryDirectory() as directory:
            bundle = Path(directory)
            overrides = {"images": dict.fromkeys(image_tools["MONITORING"], "fixture"),
                         "production": {"senderMode": "subscriptions-only"}}
            (bundle / "images.json").write_text(json.dumps(overrides))
            with mock.patch.object(subprocess, "run") as run:
                with self.assertRaisesRegex(ValueError, "unexpected Helm settings"):
                    image_tools["install"](bundle)
                run.assert_called_once_with(["sha256sum", "-c", "SHA256SUMS"], cwd=bundle, check=True)

    def test_subchart_registry_and_repository_resolve_to_the_imported_digest(self):
        digest = "sha256:" + "1" * 64
        image = f"howuliking.invalid/openbao@{digest}"
        manifest = subprocess.run(
            ["helm", "template", "app", str(CHART), "--namespace", "howuliking-live", "-f", str(CHART / "values-production.yaml"),
             "-f", "-", "--set", "production.secretsOnly=true",
             "--show-only", "charts/openbao/templates/server-statefulset.yaml"],
            input=json.dumps(image_values({"openbao": image})), capture_output=True, text=True, check=True,
        ).stdout
        self.assertIn(f'image: "howuliking.invalid/openbao:qualified@{digest}"', manifest)


if __name__ == "__main__":
    unittest.main()
