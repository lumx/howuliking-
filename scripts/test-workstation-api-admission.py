"""Offline regression checks for API admission metrics on the running replicas."""
import json
from pathlib import Path
import runpy
import unittest
from unittest.mock import Mock, patch
from urllib.parse import parse_qs, urlsplit


api_admission = runpy.run_path(str(Path(__file__).with_name("workstation-check")))["api_admission"]
LANES = ("total", "read", "ballot", "write")


def pod(name, ip, ready=True, terminating=False):
    return {"metadata": {"name": name, "deletionTimestamp": "2026-12-10T00:00:00Z" if terminating else None},
            "status": {"podIP": ip, "conditions": [{"type": "Ready", "status": str(ready)}]}}


def metrics(target, lanes=LANES):
    return [{"metric": {"instance": target, "traffic": lane}, "value": [1, "0"]} for lane in lanes]


class ApiAdmissionTest(unittest.TestCase):
    def check(self, pods, series):
        command = Mock(side_effect=[json.dumps({"items": pods}), json.dumps({"data": {"result": series}})])
        with patch.dict(api_admission.__globals__, command=command):
            api_admission(["kubectl"], "test-beta")
        path = urlsplit(command.call_args.args[1][-1])
        self.assertIn("/namespaces/test-beta/", path.path)
        self.assertIn('and on (job, instance) (up{job="spring"} == 1)', parse_qs(path.query)["query"][0])

    def test_one_or_multiple_live_replicas(self):
        ipv4 = pod("api-a", "10.0.0.1")
        ipv6 = pod("api-b", "fd00::2")
        ignored = [pod("old", "10.0.0.3", terminating=True), pod("starting", "10.0.0.4", ready=False)]
        series = metrics("10.0.0.1:8080")
        self.check([ipv4], series)
        self.check([ipv4, ipv6, *ignored], series + metrics("[fd00::2]:8080"))

    def test_other_replicas_cannot_supply_a_missing_or_unscraped_lane(self):
        pods = [pod("api-a", "10.0.0.1"), pod("api-b", "10.0.0.2")]
        complete = metrics("10.0.0.1:8080") + metrics("10.0.0.9:8080")
        for partial in ([], metrics("10.0.0.2:8080", ["total", "read", "write"])):
            with self.subTest(partial=bool(partial)), self.assertRaisesRegex(ValueError, "on api-b"):
                self.check(pods, complete + partial)

    def test_no_ready_replicas(self):
        with self.assertRaisesRegex(ValueError, "No ready API pods"):
            self.check([pod("old", "10.0.0.1", terminating=True), pod("starting", None, ready=False)], [])

    def test_ready_replica_without_an_ip(self):
        with self.assertRaisesRegex(ValueError, "api-b has no pod IP"):
            self.check([pod("api-b", None)], [])


if __name__ == "__main__":
    unittest.main()
