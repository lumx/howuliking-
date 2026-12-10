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

    def test_optional_worker_is_built_and_imported_at_the_same_digest(self):
        digest = "sha256:" + "1" * 64
        def metadata(path):
            return f"localhost/{path.stem}:candidate", digest, digest

        with tempfile.TemporaryDirectory() as directory:
            bundle = Path(directory) / "images"
            functions = image_tools["build"].__globals__
            with mock.patch.dict(functions, run=mock.Mock(), metadata=metadata):
                image_tools["build"](bundle, with_privacy_worker=True)
                functions["run"].assert_any_call("podman", "build", "--platform", "linux/amd64",
                    "-t", "localhost/howuliking-live-privacy-worker:candidate", "--target", "privacy-worker", ".")
            worker = f"howuliking.invalid/privacy-worker@{digest}"
            values = json.loads((bundle / "images.json").read_text())
            self.assertEqual(values["production"], {"privacyWorkerImage": worker})
            with mock.patch.dict(functions, metadata=metadata), mock.patch.object(subprocess, "run") as run:
                image_tools["install"](bundle)
                run.assert_any_call(["k3s", "crictl", "inspecti", worker], stdout=subprocess.DEVNULL, check=True)
                values["production"]["privacyWorkerImage"] = worker.replace("1", "2")
                (bundle / "images.json").write_text(json.dumps(values))
                run.reset_mock()
                with self.assertRaisesRegex(ValueError, "digest mismatch for privacy-worker"):
                    image_tools["install"](bundle)
                self.assertEqual(run.call_count, 1)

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
