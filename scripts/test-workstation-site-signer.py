"""Private site YAML must agree with the signer used to qualify the APK."""
from pathlib import Path
import runpy
import tempfile
import unittest


root = Path(__file__).resolve().parents[1]
settings = runpy.run_path(str(root / "scripts/workstation-release-settings.py"))


class SiteSignerTest(unittest.TestCase):
    def test_helm_merges_inline_and_aliased_site_values_before_comparing(self):
        trusted = settings["read_fingerprint"](root)
        other = ":".join(["AB"] * 32)
        with tempfile.TemporaryDirectory() as directory:
            site = Path(directory) / "site.yaml"
            for document in ("production: {senderMode: firebase}", f"production: {{rehearsalSigningSha256: '{trusted}'}}"):
                site.write_text(document)
                settings["validate_site_values"](root, site)
            for document in (f"production: {{rehearsalSigningSha256: '{other}'}}",
                             f"overrides: &cert {{rehearsalSigningSha256: '{other}'}}\nproduction:\n    <<: *cert"):
                site.write_text(document)
                with self.assertRaisesRegex(ValueError, "certificate differs"):
                    settings["validate_site_values"](root, site)


if __name__ == "__main__":
    unittest.main()
