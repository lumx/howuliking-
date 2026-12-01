"""Exercise the extracted native deploy entry point's side-effect-free guards."""
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "scripts/workstation-deploy"
SIDE_EFFECT_COMMANDS = ("kubectl", "sudo", "helm", "systemctl", "install")


class WorkstationDeployGuardTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.bundle = Path(self.temp.name) / "bundle"
        self.bundle.mkdir()
        shutil.copy2(SOURCE, self.bundle / "workstation-deploy")
        self.site_values = self.bundle / "site.yaml"
        self.site_values.write_text("production: {}\n")
        self.log = self.bundle / "commands.log"
        self.bin = self.bundle / "bin"
        self.bin.mkdir()
        for command in SIDE_EFFECT_COMMANDS:
            stub = self.bin / command
            stub.write_text(f"#!/bin/sh\nprintf '%s\\n' '{command}' >> '{self.log}'\nexit 97\n")
            stub.chmod(0o755)

    def env(self, **overrides):
        result = os.environ.copy()
        result.pop("APP_NAMESPACE", None)
        result.update({
            "APP_CONTEXT": "fixture-context",
            "SITE_VALUES": str(self.site_values),
            "PATH": str(self.bin) + os.pathsep + result["PATH"],
        })
        result.update(overrides)
        return result

    def invoke(self, action, **env):
        return subprocess.run(
            ["bash", str(self.bundle / "workstation-deploy"), action],
            cwd=self.bundle, env=self.env(**env), capture_output=True, text=True,
        )

    def chart(self, name="howuliking-workstation-0.1.0.tgz", contents=b"chart"):
        path = self.bundle / name
        path.write_bytes(contents)
        return path

    def checksums(self, *paths):
        lines = [f"{hashlib.sha256(path.read_bytes()).hexdigest()}  {path.name}" for path in paths]
        (self.bundle / "SHA256SUMS").write_text("\n".join(lines) + "\n")

    def assert_side_effect_free(self):
        self.assertFalse(self.log.exists(), self.log.read_text() if self.log.exists() else "")

    def test_valid_single_chart_reaches_site_preflight_without_live_commands(self):
        chart = self.chart()
        self.checksums(chart)
        support = self.bundle / "scripts"
        support.mkdir()
        marker = self.bundle / "site-preflight-called"
        (support / "workstation-release-settings.py").write_text(
            "from pathlib import Path\n"
            "import sys\n"
            f"Path({str(marker)!r}).write_text('\\n'.join(sys.argv[1:]))\n"
            "sys.exit(42)\n"
        )

        # APP_NAMESPACE is unset so the native howuliking-live default is used.
        result = self.invoke("backend")
        self.assertEqual(result.returncode, 42, result.stderr)
        self.assertEqual(marker.read_text().splitlines(), [
            "validate-site", str(self.bundle), str(self.site_values),
        ])
        self.assert_side_effect_free()

    def test_unsupported_action_is_rejected_before_tools(self):
        result = self.invoke("destroy")
        self.assertEqual(result.returncode, 2, result.stderr)
        self.assertIn("Expected bootstrap, backend or connect", result.stderr)
        self.assert_side_effect_free()

    def test_conflicting_namespace_is_rejected_before_tools(self):
        result = self.invoke("backend", APP_NAMESPACE="howuliking-beta")
        self.assertEqual(result.returncode, 2, result.stderr)
        self.assertIn("APP_NAMESPACE must be howuliking-live", result.stderr)
        self.assert_side_effect_free()

    def test_ambiguous_chart_archives_are_rejected_before_tools(self):
        charts = [self.chart("howuliking-workstation-0.1.0.tgz"),
                  self.chart("howuliking-workstation-0.0.9.tgz")]
        # The manifest covers only the current chart; the stale archive is extra.
        self.checksums(charts[0])
        result = self.invoke("backend")
        self.assertEqual(result.returncode, 2, result.stderr)
        self.assertIn("exactly one howuliking-workstation-*.tgz", result.stderr)
        self.assert_side_effect_free()

    def test_unlisted_chart_archive_is_rejected_before_tools(self):
        self.chart()
        other = self.bundle / "values-production.yaml"
        other.write_text("production: {}\n")
        self.checksums(other)
        result = self.invoke("backend")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("SHA256SUMS must list exactly the selected app chart archive", result.stderr)
        self.assert_side_effect_free()

    def test_tampered_chart_archive_is_rejected_before_tools(self):
        chart = self.chart()
        self.checksums(chart)
        chart.write_bytes(b"tampered chart")
        result = self.invoke("backend")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("computed checksum did NOT match", result.stderr)
        self.assert_side_effect_free()


if __name__ == "__main__":
    unittest.main()
