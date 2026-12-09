"""Exercise the release verifier with real signatures made solely for this test."""
import hashlib
import os
from pathlib import Path
import runpy
import subprocess
import tempfile
import unittest

root = Path(__file__).resolve().parents[1]
settings = runpy.run_path(str(root / "scripts/workstation-release-settings.py"))


class ApkTest(unittest.TestCase):
    def test_mobile_inputs_include_generated_client_and_exclude_native_output(self):
        with tempfile.TemporaryDirectory() as directory:
            inputs = Path(directory)
            client = inputs / "packages/api-client/generated/api.ts"
            client.parent.mkdir(parents=True)
            client.write_text("export const version = 1")
            original = settings["mobile_source_hash"](inputs)
            native = inputs / "apps/mobile/android/build/generated.ts"
            native.parent.mkdir(parents=True)
            native.write_text("temporary native output")
            self.assertEqual(original, settings["mobile_source_hash"](inputs))
            client.write_text("export const version = 2")
            self.assertNotEqual(original, settings["mobile_source_hash"](inputs))

    def test_workstation_runtime_requires_exact_origins_and_private_settings(self):
        dsn = "https://publickey@api.example.test/42"
        origins = {"EXPO_PUBLIC_API_URL": "https://api.example.test",
                   "EXPO_PUBLIC_AUTH_URL": "https://auth.example.test",
                   "EXPO_PUBLIC_CRASH_DSN": dsn}
        source_hash = "1" * 64
        extra = {"profile": "dev", "firebasePush": {"android": True, "ios": False}, "pushFixture": False,
                 "mobileSourceSha256": source_hash, "apiBaseUrl": origins["EXPO_PUBLIC_API_URL"],
                 "authBaseUrl": origins["EXPO_PUBLIC_AUTH_URL"], "serverAdmission": False,
                 "registrationOpen": False, "crashReporting": {"smoke": False, "dsn": dsn}}
        verify = settings["verify_workstation_runtime"]
        verify(extra, origins, source_hash)
        with self.assertRaisesRegex(ValueError, "crash-ingestion DSN"):
            verify(extra, {**origins, "EXPO_PUBLIC_CRASH_DSN": ""}, source_hash)
        with self.assertRaisesRegex(ValueError, "workstation API origin"):
            verify(extra, {**origins, "EXPO_PUBLIC_CRASH_DSN": "https://publickey@wrong.example.test/42"}, source_hash)
        for field, value in (("apiBaseUrl", "https://unintended.example.test"),
                             ("authBaseUrl", origins["EXPO_PUBLIC_AUTH_URL"] + "/wrong-path"),
                             ("serverAdmission", True), ("registrationOpen", True),
                             ("crashReporting", {"smoke": False}),
                             ("crashReporting", {"smoke": True, "dsn": dsn}),
                             ("crashReporting", {"smoke": False, "dsn": "https://publickey@api.example.test/43"}),
                             ("pushFixture", True), ("mobileSourceSha256", "2" * 64)):
            with self.subTest(field=field), self.assertRaises(ValueError):
                verify({**extra, field: value}, origins, source_hash)

    def test_apk_must_have_one_trusted_valid_signer(self):
        sdk = Path(os.environ.get("ANDROID_HOME", ""))
        tools = sorted((sdk / "build-tools").glob("*/apksigner"))
        platforms = sorted((sdk / "platforms").glob("*/android.jar"))
        if not tools or not platforms:
            if os.environ.get("WORKSTATION_REQUIRE_ANDROID_TOOLS") == "1":
                self.fail("Set ANDROID_HOME to an SDK with a platform and build-tools")
            self.skipTest("Android SDK unavailable")
        signer = tools[-1]
        with tempfile.TemporaryDirectory() as directory:
            cwd = Path(directory)

            def run(*cmd):
                return subprocess.run(cmd, check=True, cwd=cwd, capture_output=True).stdout

            (cwd / "AndroidManifest.xml").write_text(
                '<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="test.fixture">'
                '<uses-sdk android:minSdkVersion="24" android:targetSdkVersion="34"/>'
                '<application android:hasCode="false">'
                '<meta-data android:name="app.howuliking.crash_dsn" android:value="https://publickey@api.example.test/42"/>'
                '<meta-data android:name="app.howuliking.crash_environment" android:value="dev"/>'
                '</application></manifest>')
            run(signer.with_name("aapt2"), "link", "-I", platforms[-1],
                "--manifest", "AndroidManifest.xml", "-o", "unsigned.apk")
            manifest = run(signer.with_name("aapt"), "dump", "xmltree", "unsigned.apk", "AndroidManifest.xml").decode()
            verify_crash = settings["verify_workstation_native_crash"]
            verify_crash(manifest, "https://publickey@api.example.test/42")
            with self.assertRaisesRegex(ValueError, "compiled Android manifest"):
                verify_crash(manifest.replace("app.howuliking.crash_dsn", "unused"), "https://publickey@api.example.test/42")
            certificates = []
            for alias in ("current", "untrusted"):
                run("keytool", "-genkeypair", "-alias", alias, "-dname", "CN=Disposable fixture",
                    "-keyalg", "EC", "-validity", "1", "-keystore", "fixture.p12",
                    "-storepass", "ephemeral", "-storetype", "PKCS12")
                cert = run("keytool", "-exportcert", "-alias", alias,
                           "-keystore", "fixture.p12", "-storepass", "ephemeral")
                certificates.append(hashlib.sha256(cert).digest().hex(":").upper())
            def key(alias):
                return ["--ks", "fixture.p12", "--ks-key-alias", alias, "--ks-pass", "pass:ephemeral"]

            run(signer, "sign", *key("current"), "--out", "valid.apk", "unsigned.apk")
            verify = settings["verify_apk_signer"]
            verify(signer, cwd / "valid.apk", certificates[0])
            with self.assertRaisesRegex(ValueError, "trusted"):
                verify(signer, cwd / "valid.apk", certificates[1])
            run(signer, "sign", "--v3-signing-enabled", "false", *key("current"),
                "--next-signer", *key("untrusted"), "--out", "two.apk", "unsigned.apk")
            with self.assertRaisesRegex(ValueError, "trusted"):
                verify(signer, cwd / "two.apk", certificates[0])
            with self.assertRaisesRegex(ValueError, "verification failed"):
                verify(signer, cwd / "unsigned.apk", certificates[0])


if __name__ == "__main__":
    unittest.main()
