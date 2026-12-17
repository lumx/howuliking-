"""Offline checks for selecting the release that controls public sign-up."""
from contextlib import ExitStack
from datetime import datetime, timedelta, timezone
from io import StringIO
import itertools
import json
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch


HELPER = Path(__file__).with_name("workstation-admission")
admission = runpy.run_path(str(HELPER))
CONTEXT = "test-context"
NAMESPACE = "howuliking-beta"
CERT = ":".join(["AB"] * 32)


class AdmissionTest(unittest.TestCase):
    def setUp(self):
        stack = ExitStack()
        self.addCleanup(stack.close)
        self.values = {"environment": "production", "production": {
            "origin": {"authHost": "howuliking-auth.zhaveli.com"},
            "runtimeAdmission": True, "rehearsalSigningSha256": CERT}}
        self.values["production"].update(publicAdmission=True, redisTls=True, observability=True, alertmanagerRoute="staffed",
                                         deferModeration=False, moderationWeb={"enabled": True})
        self.values["production"]["origin"]["apiHost"] = "howuliking-api.zhaveli.com"
        self.values["privateBetaModeration"] = {"observeOnly": False, "singleOwner": False, "prePublish": False}
        self.values["asyncModeration"] = {"enabled": True, "autoRemove": True}
        self.values["images"] = {"api": "fixture.invalid/api@sha256:" + "1" * 64}
        self.path = Path(stack.enter_context(tempfile.TemporaryDirectory())) / "records.json"
        self.records = {"context": CONTEXT, "apiImage": self.values["images"]["api"],
                        "offHostRestoreRecord": "restore-1", "alertAckRecord": "ack-1",
                        "imageReviewRecord": "review-1", "moderationRecord": "moderation-1",
                        "analyticsRecord": "analytics-1",
                        "recovery": {"downtimeSeconds": 90, "maxDowntimeSeconds": 100, "dataLossSeconds": 0,
                                     "maxDataLossSeconds": 0, "offHost": True, "deliveryDisabled": True,
                                     "accessChecked": True, "revocationsReplayed": True, "withdrawalsReplayed": True,
                                     "erasuresReplayed": True},
                        "moderation": {"accessRequired": True, "unlistedDenied": True, "revokedDenied": True,
                                       "mfaDeniedWithoutStepUp": True, "reviewerAccess": True, "outageHold": True,
                                       "retry": True, "appeal": True, "restoration": True, "visibilityApproved": True}}
        streams = [{"operation": name, "offered": count, "passed": True, "failures": 0,
                    "invalidResponses": 0, "dropped": 0, "p95": 300}
                   for name, count in (("vote", 144000), ("activity", 288000), ("closed", 240000))]
        self.records["faultReport"] = {
            "apiImage": self.values["images"]["api"],
            "lag": {"staleStandbyConfirmed": True, "conditionalDenials": 2, "activityDenials": 2},
            "primary": {"bothUnready": True, "bothLive": True, "apiRecoveryMs": [90, 60000], "reconciledVotes": 2},
            "uploads": {"storageStalled": 8, "moderationStalled": 8, "publishedOnce": 8},
            "sustained": {"passed": True, "elapsedMs": 1800000, "samples": 90, "unpublishedPerSample": 8,
                          "streamingSamples": 90, "maxActive": 8, "minActive": 0,
                          "load": {"uploadsPerMinute": 0, "seconds": 1800, "viewers": 2000, "verifiedBallots": 144000,
                                   "votesPerSecond": 80, "activityReadsPerSecond": 160, "streams": streams}}}
        self.workloads = Mock()
        stack.enter_context(patch.dict(admission["main"].__globals__, require_workloads=self.workloads))
        self.helm = stack.enter_context(patch("subprocess.check_output"))
        self.installed = {"manifest": b"api and sidecars", "hooks": b"migration image"}
        self.helm.side_effect = lambda command: (json.dumps(self.values) if command[2] == "values"
                                                 else self.installed[command[2]])
        self.records["expiresAt"] = (datetime.now(timezone.utc) + timedelta(days=1)).isoformat()
        with patch("sys.stdout", new_callable=StringIO) as output:
            self.invoke("fingerprint")
            self.records["releaseSha256"] = output.getvalue().strip()
        self.assertRegex(self.records["releaseSha256"], r"^[0-9a-f]{64}$")
        self.helm.reset_mock()
        self.kube = stack.enter_context(patch("subprocess.run"))
        self.http = stack.enter_context(patch("urllib.request.urlopen"))
        self.privacy = unittest.mock.MagicMock()
        self.privacy.status = 200
        self.privacy.geturl.return_value = admission["PRIVACY"]
        self.privacy.read.return_value = b'<main data-privacy-ready="true">Content may be visible before checks finish.'
        self.http.side_effect = lambda url, **kwargs: (self.privacy_context() if url == admission["PRIVACY"]
                                                    else self.http.return_value)
        self.clock = stack.enter_context(patch("time.monotonic", side_effect=itertools.count(step=3)))
        stack.enter_context(patch("time.sleep"))

    def privacy_context(self):
        from contextlib import nullcontext
        return nullcontext(self.privacy)

    def test_invited_or_incomplete_policies_never_write_an_open_marker(self):
        for section, key, value in (("privateBetaModeration", "singleOwner", True),
                                    ("privateBetaModeration", "prePublish", True),
                                    ("privateBetaModeration", "observeOnly", True),
                                    ("asyncModeration", "autoRemove", False),
                                    ("production", "alertmanagerRoute", "dashboard"),
                                    ("production", "redisTls", False),
                                    ("production", "moderationWeb", {"enabled": False}),
                                    ("production", "publicAdmission", False)):
            with patch.dict(self.values[section], {key: value}), self.assertRaisesRegex(SystemExit, "MFA"):
                self.invoke("open")
        self.http.assert_not_called()
        self.kube.assert_not_called()

    def test_missing_contact_blocks_open_but_never_close(self):
        self.privacy.read.return_value = b"TODO"
        with self.assertRaisesRegex(SystemExit, "mailbox"):
            self.invoke("open")
        self.kube.assert_not_called()
        self.values["production"]["publicAdmission"] = False
        self.origin_policy(False)
        self.invoke("closed")
        self.assertIn("delete", self.kube.call_args_list[0].args[0])

    def test_stale_privacy_page_blocks_both_verification_and_open(self):
        for text in (b"", b"private storage before sharing", b"private storage before sharing visible before checks finish"):
            self.privacy.read.return_value = b'<main data-privacy-ready="true">' + text
            for policy in ("verify", "open"):
                with self.assertRaisesRegex(SystemExit, "asynchronous moderation"):
                    self.invoke(policy)
        self.kube.assert_not_called()

    def test_unready_workloads_block_open_and_verify_but_never_close(self):
        self.workloads.side_effect = ValueError("unready")
        for policy in ("open", "verify"):
            with self.assertRaisesRegex(ValueError, "unready"):
                self.invoke(policy, NAMESPACE)
        self.workloads.assert_called_with(["kubectl", "--context", CONTEXT, "-n", NAMESPACE,
                                           "--request-timeout=20s"], NAMESPACE, self.values)
        self.kube.assert_not_called()
        self.origin_policy(False)
        self.invoke("closed")
        self.assertIn("delete", self.kube.call_args_list[0].args[0])

    def test_open_needs_release_specific_evidence(self):
        with self.assertRaisesRegex(SystemExit, "--evidence"):
            self.invoke("open", evidence=False)
        for key, value in (("namespace", "different"), ("context", "different"), ("apiImage", "old"),
                           ("offHostRestoreRecord", True), ("alertAckRecord", None), ("imageReviewRecord", " ")):
            with self.subTest(key=key), patch.dict(self.records, {key: value}), self.assertRaisesRegex(SystemExit, "evidence"):
                self.invoke("open")
        self.kube.assert_not_called()

    def test_verify_checks_without_changing_registration(self):
        with patch("sys.stdout", new_callable=StringIO):
            self.invoke("verify")
        self.kube.assert_not_called()
        self.http.assert_called_once_with(admission["PRIVACY"], timeout=5)

    def test_rehearsals_fail_closed_even_with_passing_summary(self):
        report = self.records["faultReport"]
        run = report["sustained"]
        vote, activity, closed = run["load"]["streams"]
        for section, key, value in (
                (self.records, "analyticsRecord", ""), (self.records, "moderationRecord", None),
                (self.records["recovery"], "dataLossSeconds", 1), (self.records["recovery"], "downtimeSeconds", True),
                (self.records["recovery"], "erasuresReplayed", False), (self.records["moderation"], "retry", 1),
                (self.records["moderation"], "unlistedDenied", False), (self.records["moderation"], "revokedDenied", None),
                (self.records["moderation"], "accessRequired", False), (report, "apiImage", "unqualified"), (report["lag"], "conditionalDenials", 1),
                (report["primary"], "apiRecoveryMs", [1, 60001]), (report["uploads"], "publishedOnce", 7),
                (run, "elapsedMs", 1799999), (run, "samples", 0), (run, "samples", 1),
                (run, "streamingSamples", 89), (run, "streamingSamples", None),
                (run, "maxActive", 0), (run, "maxActive", True), (run["load"], "viewers", 1999),
                (vote, "failures", 144), (vote, "p95", 501), (activity, "p95", 301),
                (closed, "dropped", 1), (closed, "invalidResponses", 1), (closed, "dropped", False),
                (run["load"], "uploadsPerMinute", 1)):
            with self.subTest(key=key), patch.dict(section, {key: value}), self.assertRaisesRegex(SystemExit, "evidence"):
                self.invoke("open")
        self.kube.assert_not_called()

    def test_expired_or_incomplete_approval_never_opens(self):
        for value in (None, "invalid", "2020-01-01T00:00:00Z", "2099-01-01T00:00:00"):
            with patch.dict(self.records, expiresAt=value), self.assertRaisesRegex(SystemExit, "evidence"):
                self.invoke("open")
        for section in self.installed:
            for value in (b"", b"different image or configuration"):
                with patch.dict(self.installed, {section: value}), self.assertRaisesRegex(SystemExit, "evidence"):
                    self.invoke("open")
        self.kube.assert_not_called()

    def invoke(self, policy, namespace=None, evidence=True):
        args = [str(HELPER), policy, "--context", CONTEXT]
        if evidence and policy in ("open", "verify"):
            self.path.write_text(json.dumps({"namespace": namespace or admission["NAMESPACE"], **self.records}))
            args.extend(["--evidence", str(self.path)])
        if namespace is not None:
            args.extend(["--namespace", namespace])
        with patch.object(sys, "argv", args):
            admission["main"]()

    def origin_policy(self, opened):
        response = self.http.return_value.__enter__.return_value
        response.status = 200
        response.geturl.return_value = admission["STATUS"]
        response.read.return_value = json.dumps({"registrationOpen": opened})

    def verify_target(self, namespace, policy):
        expected = ["values", "manifest", "hooks"] if policy == "open" else ["values"]
        self.assertEqual([call.args[0] for call in self.helm.call_args_list], [
            ["helm", "get", part, "app", "--kube-context", CONTEXT, "-n", namespace]
            + (["--all", "-o", "json"] if part == "values" else []) for part in expected])
        mutation, verify = self.kube.call_args_list
        command, = mutation.args
        self.assertEqual(command[:6], ["kubectl", "--context", CONTEXT, "-n", namespace, "--request-timeout=20s"])
        self.assertTrue(mutation.kwargs["check"])
        self.assertEqual(verify.args[0][:4], [HELPER.with_name("workstation-check"), "public", "--admission", policy])
        self.assertTrue(verify.kwargs["check"])
        return command[6:], mutation.kwargs

    def test_open_selected_namespace(self):
        self.origin_policy(True)
        self.invoke("open", NAMESPACE)
        command, kwargs = self.verify_target(NAMESPACE, "open")
        self.assertEqual(command, ["apply", "--server-side", "--field-manager=workstation-admission", "-f", "-"])
        marker = json.loads(kwargs["input"])
        self.assertEqual(marker["metadata"], {"name": admission["CONFIG"], "namespace": NAMESPACE})
        self.assertEqual(marker["data"], {"qualified": "true"})
        self.assertEqual(self.kube.call_args.args[0][4:], ["--rehearsal-cert", CERT])

    def test_close_selected_namespace(self):
        play_cert = ":".join(["CD"] * 32)
        self.values["production"]["playSigningSha256"] = play_cert
        self.origin_policy(False)
        self.invoke("closed", NAMESPACE)
        command, _ = self.verify_target(NAMESPACE, "closed")
        self.assertEqual(command, ["delete", "configmap", admission["CONFIG"], "--ignore-not-found"])
        self.assertEqual(self.kube.call_args.args[0][4:], ["--rehearsal-cert", CERT, "--play-cert", play_cert])

    def test_default_preserves_packaged_site(self):
        del self.values["production"]["rehearsalSigningSha256"]
        self.origin_policy(False)
        self.invoke("closed")
        self.verify_target("howuliking-live", "closed")
        self.assertEqual(self.kube.call_args.args[0][4:], [])

    def test_unconfigured_release_stops_before_write(self):
        self.values["production"]["runtimeAdmission"] = False
        with self.assertRaisesRegex(SystemExit, "not configured"):
            self.invoke("open", NAMESPACE)
        self.kube.assert_not_called()
        self.http.assert_not_called()

    def test_write_failure_stops_before_public_check(self):
        self.kube.side_effect = subprocess.CalledProcessError(1, "kubectl")
        with self.assertRaises(subprocess.CalledProcessError):
            self.invoke("open", NAMESPACE)
        self.http.assert_called_once_with(admission["PRIVACY"], timeout=5)

    def test_unconfirmed_projection_fails_after_write(self):
        self.origin_policy(False)
        self.clock.side_effect = [0, 1, 181]
        with self.assertRaisesRegex(SystemExit, "Public policy unconfirmed"):
            self.invoke("open", NAMESPACE)
        self.assertEqual(self.kube.call_count, 1)
        self.assertEqual(self.http.call_count, 2)


if __name__ == "__main__":
    unittest.main()
