"""Verify restart diagnosis without reading any credentials."""
from datetime import datetime, timezone
from pathlib import Path
import runpy
import subprocess
import unittest
from unittest.mock import patch


checks = runpy.run_path(str(Path(__file__).with_name("workstation-check")))
check = checks["check_openbao"]


class OpenBaoCheck(unittest.TestCase):
    def test_refresh_freshness_and_completeness(self):
        verify = checks["check_refresh_times"]
        now = datetime(2026, 12, 17, 1, 0, tzinfo=timezone.utc)
        verify(["2026-12-17T00:45:00Z", "2026-12-17T00:58:00Z"], 2, now)
        for values in ([], ["invalid"], ["2026-12-17T00:44:59Z"], ["2026-12-17T01:03:00Z"]):
            with self.assertRaises(ValueError):
                verify(values, 1, now)

    @patch("subprocess.run")
    def test_ready_member_needs_no_exec(self, run):
        run.return_value.returncode = 0
        check(["kubectl"])
        run.assert_called_once()

    @patch("subprocess.run")
    def test_sealed_member_reports_root_cause(self, run):
        run.side_effect = [subprocess.CompletedProcess([], 1),
                           subprocess.CompletedProcess([], 2, b'{"initialized":true,"sealed":true}')]
        with self.assertRaisesRegex(ValueError, "initialized but sealed"):
            check(["kubectl"])
        self.assertEqual(run.call_args.args[0][-3:], ["bao", "status", "-format=json"])

    def test_other_failures_do_not_recommend_unseal(self):
        for result in (b"", b'{"initialized":false,"sealed":true}', b'{"initialized":true,"sealed":false}'):
            with patch("subprocess.run", side_effect=[subprocess.CompletedProcess([], 1),
                                                     subprocess.CompletedProcess([], 1, result)]):
                with self.assertRaisesRegex(ValueError, "pod is unready"):
                    check(["kubectl"])


if __name__ == "__main__":
    unittest.main()
