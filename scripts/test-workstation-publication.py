"""Exercise release orchestration without live devices, credentials, or uploads."""
import argparse
import contextlib
import hashlib
import io
import json
from pathlib import Path
import runpy
import tempfile
import unittest
from unittest.mock import Mock

SCRIPTS = Path(__file__).resolve().parent


class PublicationTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        self.release = runpy.run_path(str(SCRIPTS / "workstation-android-release"))["release"]
        self.env = self.release.__globals__
        self.env.update(ROOT=root, MOBILE=root / ".dev/mobile")
        app = root / "apps/mobile/app.json"
        app.parent.mkdir(parents=True)
        app.write_text('{"expo":{"version":"1.0.2","android":{"versionCode":12}}}')
        self.old = self.env["archive"]("1.0.1", 11)
        self.apk = self.env["archive"]("1.0.2", 12)
        for file in (self.old, self.apk):
            file.parent.mkdir(parents=True)
            file.write_bytes(b"signed")
        self.digest = hashlib.sha256(b"signed").hexdigest()
        self.old.with_name("SHA256SUMS").write_text(f"{self.digest}  {self.old.name}\n")
        self.commit = "a" * 40
        self.apk.with_name("source.txt").write_text(self.commit)
        self.args = argparse.Namespace(serial="emulator-5554", refresh=None, plan=False)
        self.commands = []

        def output(*cmd):
            self.commands.append(cmd)
            if cmd[0] == "scripts/workstation-apk-check":
                return json.dumps({"sha256": self.digest})
            self.assertEqual(cmd[0], "scripts/workstation-apk-share")
            return json.dumps({"commit": self.commit, "sha256": self.digest, "expires": "UTC",
                               "downloads": {"APK": "https://example.invalid/?private=1&x=2"}})
        self.verify = self.env["verify_upgrade"]
        self.env.update(output=output, pinned_main=Mock(return_value=self.commit),
                        verify_upgrade=Mock(), subprocess=Mock())

    def test_retry_reuses_archive_then_refreshes_without_upload(self):
        with contextlib.redirect_stdout(io.StringIO()) as log:
            self.release(self.args)
            self.assertNotIn("--links-only", self.commands[-1])
            self.release(self.args)
            self.assertIn("--links-only", self.commands[-1])
        self.assertNotIn("private=1", log.getvalue())
        page = self.apk.with_name("downloads.html")
        self.assertEqual(page.stat().st_mode & 0o077, 0)
        self.assertIn("private=1&amp;x=2", page.read_text())
        self.env["verify_upgrade"].assert_called_once()

    def test_upgrade_failure_prevents_storage_access(self):
        self.env["verify_upgrade"].side_effect = ValueError("device changed")
        with self.assertRaisesRegex(ValueError, "device changed"):
            self.release(self.args)
        self.assertEqual([cmd[0] for cmd in self.commands], ["scripts/workstation-apk-check"])
        self.assertFalse(self.apk.with_name("published.json").exists())

    def test_predecessor_integrity(self):
        self.old.write_bytes(b"changed")
        with self.assertRaisesRegex(ValueError, "checksum"):
            self.release(self.args)

    def test_code_collision(self):
        collision = self.env["archive"]("1.0.3", 12)
        collision.parent.mkdir()
        collision.touch()
        with self.assertRaisesRegex(ValueError, "different archive"):
            self.release(self.args)

    def test_moving_main_stops_publication(self):
        self.env["pinned_main"].side_effect = [self.commit, "b" * 40]
        with self.assertRaisesRegex(ValueError, "changed"):
            self.release(self.args)
        self.assertFalse(self.apk.with_name("published.json").exists())

    def test_upgrade_checks_installed_bytes_before_launch(self):
        verify = self.verify
        self.env["output"] = Mock(side_effect=['{}', '{}', 'package:/base.apk', 'bad  /base.apk'])
        self.env["subprocess"].run.return_value.returncode = 0
        with self.assertRaisesRegex(ValueError, "differs"):
            verify(self.apk, self.args.serial, self.apk.parent, {"package": "example", "sha256": self.digest})

    def test_site_pin_must_match(self):
        plan = runpy.run_path(str(SCRIPTS / "workstation-beta-plan"))
        key = ("Deployment", plan["NAMESPACE"], "redis")
        annotations = {plan["PIN"]: "a" * 64}
        installed = {key: {"spec": {"template": {"metadata": {"annotations": annotations}}}}}
        values = {"production": {"redisTls": True, "publicAdmission": False}}
        plan["site_values"](values, installed)
        self.assertEqual(values["production"]["redisServerCertificateSha256"], "a" * 64)
        annotations[plan["PIN"]] = "b" * 64
        with self.assertRaisesRegex(ValueError, "inconsistent"):
            plan["site_values"](values, installed)


if __name__ == "__main__":
    unittest.main()
