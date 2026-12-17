"""The credential store must start with the same digest that the installer imports."""
import contextlib
import hashlib
import io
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
                run.assert_not_called()

    def test_bundle_requires_exact_checksum_and_archive_coverage(self):
        with tempfile.TemporaryDirectory() as directory:
            stage, bundle = Path(directory) / "stage", Path(directory) / "bundle"
            stage.mkdir()
            (stage / "api.oci").write_bytes(b"fixture")
            image_tools["finish_bundle"](stage, bundle, {"images": {"api": "fixture"}})
            verify = image_tools["verify_checksums"]
            verify(bundle, ["api"])
            manifest = bundle / "SHA256SUMS"
            original = manifest.read_text()
            for entry in original.splitlines(keepends=True):
                for bad in (original.replace(entry, ""), original + entry, original + entry.replace("  ", "  ../")):
                    manifest.write_text(bad)
                    with self.assertRaises(ValueError):
                        verify(bundle, ["api"])
            manifest.write_text(original)
            (bundle / "unexpected.oci").touch()
            with self.assertRaises(ValueError):
                verify(bundle, ["api"])
            (bundle / "unexpected.oci").unlink()
            (bundle / "api.oci").write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError, "Checksum mismatch"):
                verify(bundle, ["api"])
            (bundle / "api.oci").unlink()
            (bundle / "api.oci").symlink_to(bundle / "images.json")
            with self.assertRaisesRegex(ValueError, "invalid bundle file"):
                verify(bundle, ["api"])

    def test_optional_worker_is_built_and_imported_at_the_same_digest(self):
        digest = "sha256:" + "1" * 64
        def metadata(path):
            path.touch()
            return f"localhost/{path.stem}:candidate", digest, digest

        with tempfile.TemporaryDirectory() as directory:
            bundle = Path(directory) / "images"
            functions = image_tools["build"].__globals__
            with mock.patch.dict(functions, run=mock.Mock(), metadata=metadata), mock.patch("platform.system", return_value="Linux"):
                image_tools["build"](bundle, with_privacy_worker=True)
                functions["run"].assert_any_call("docker", "--context", "default", "build", "--platform", "linux/amd64",
                    "--provenance=false", "--load",
                    "-t", "localhost/howuliking-live-privacy-worker:candidate", "--target", "privacy-worker", ".")
                functions["run"].assert_any_call("docker", "--context", "default", "save", "--platform",
                    "linux/amd64", "-o", mock.ANY, "localhost/howuliking-live-privacy-worker:candidate")
            worker = f"howuliking.invalid/privacy-worker@{digest}"
            values = json.loads((bundle / "images.json").read_text())
            self.assertEqual(values["production"], {"privacyWorkerImage": worker})
            self.assertEqual(values["images"]["clamav"], f"howuliking.invalid/clamav@{digest}")
            with mock.patch.dict(functions, metadata=metadata), mock.patch.object(subprocess, "run") as run:
                image_tools["install"](bundle)
                run.assert_any_call(["k3s", "crictl", "inspecti", worker], stdout=subprocess.DEVNULL, check=True)
                values["production"]["privacyWorkerImage"] = worker.replace("1", "2")
                path = bundle / "images.json"
                before = hashlib.sha256(path.read_bytes()).hexdigest()
                path.write_text(json.dumps(values))
                sums = bundle / "SHA256SUMS"
                sums.write_text(sums.read_text().replace(before, hashlib.sha256(path.read_bytes()).hexdigest()))
                run.reset_mock()
                with self.assertRaisesRegex(ValueError, "digest mismatch for privacy-worker"):
                    image_tools["install"](bundle)
                run.assert_not_called()

    def test_scan_requires_package_coverage_and_reports_only_inventory_fields(self):
        review = image_tools["review_inventory"]
        os_row = {"Class": "os-pkgs", "Type": "debian", "Packages": [{"Name": "fixture", "Version": "1"}]}
        java_row = {"Type": "jar", "Packages": [{"Name": "fixture", "Version": "1"}], "Vulnerabilities": [
            {"Severity": "HIGH", "VulnerabilityID": "fixture", "Description": "omit"}]}
        for rows in ([], [os_row], [java_row], [os_row, {"Type": "jar", "Packages": []}]):
            with self.assertRaisesRegex(ValueError, "Missing"):
                review("api", "fixture", {"Results": rows})
        item = review("api", "fixture", {"Results": [os_row, java_row]})
        self.assertEqual(item["packages"], 2)
        self.assertEqual(item["inventory"][1], {"type": "jar", "name": "fixture", "version": "1"})
        with self.assertRaisesRegex(ValueError, "Missing"):
            review("prometheus", "fixture", {"Results": [os_row]})
        self.assertEqual(item["findings"][0]["Severity"], "HIGH")
        self.assertNotIn("Description", item["findings"][0])

    def test_scan_blocks_a_substituted_manifest_before_scanning(self):
        def fake_copy(*args):
            layout = Path(args[-1].removeprefix("oci:"))
            layout.mkdir()
            (layout / "index.json").write_text(json.dumps({"manifests": [{"digest": "other"}]}))
        images = [(Path("api.oci"), "tag", "image@expected")]
        with mock.patch.dict(image_tools["scan"].__globals__, verified_images=lambda _: images, run=fake_copy):
            with self.assertRaisesRegex(ValueError, "digest mismatch"):
                image_tools["scan"](Path("."))

    def test_scan_reports_exact_candidate_and_fails_after_reporting_high_risk(self):
        image = "fixture@sha256:" + "1" * 64
        rows = [{"Class": "os-pkgs", "Type": "ubuntu", "Packages": [{"Name": "fixture", "Version": "1"}]},
                {"Type": "jar", "Packages": [{"Name": "fixture", "Version": "1"}]}]

        def fake_run(*args):
            if args[0] == "skopeo":
                self.assertIn("--quiet", args)
                layout = Path(args[-1].removeprefix("oci:"))
                layout.mkdir()
                (layout / "index.json").write_text(json.dumps({"manifests": [{"digest": image.split("@")[1]}]}))
            else:
                self.assertEqual(args[:2], ("trivy", "image"))
                self.assertIn("--list-all-pkgs", args)
                Path(args[args.index("--output") + 1]).write_text(json.dumps({"Results": rows}))

        def images(_):
            return [(Path("api.oci"), "tag", image)]

        version = json.dumps({"Version": "fixture", "VulnerabilityDB": {"UpdatedAt": "2026-12-12"}})
        with mock.patch.dict(image_tools["scan"].__globals__, verified_images=images, run=fake_run), \
                mock.patch.object(subprocess, "check_output", return_value=version):
            with contextlib.redirect_stdout(io.StringIO()) as output:
                image_tools["scan"](Path("."))
            self.assertEqual(json.loads(output.getvalue())["images"][0]["image"], image)
            rows[1]["Vulnerabilities"] = [{"Severity": "CRITICAL"}]
            with contextlib.redirect_stdout(io.StringIO()) as output, self.assertRaisesRegex(SystemExit, "critical"):
                image_tools["scan"](Path("."))
            self.assertEqual(json.loads(output.getvalue())["images"][0]["findings"][0]["Severity"], "CRITICAL")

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
