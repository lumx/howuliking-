"""Offline checks for selecting the release that controls public sign-up."""
from contextlib import ExitStack
import json
from pathlib import Path
import runpy
import subprocess
import sys
import unittest
from unittest.mock import patch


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
        self.values["production"].update(publicAdmission=True, observability=True, alertmanagerRoute="staffed",
                                         deferModeration=False, moderationWeb={"enabled": False})
        self.values["production"]["origin"]["apiHost"] = "howuliking-api.zhaveli.com"
        self.values["privateBetaModeration"] = {"observeOnly": False, "singleOwner": False}
        self.values["asyncModeration"] = {"enabled": True, "autoRemove": True}
        self.helm = stack.enter_context(patch("subprocess.check_output"))
        self.kube = stack.enter_context(patch("subprocess.run"))
        self.http = stack.enter_context(patch("urllib.request.urlopen"))
        self.privacy = unittest.mock.MagicMock()
        self.privacy.status = 200
        self.privacy.geturl.return_value = admission["PRIVACY"]
        self.privacy.read.return_value = b'<main data-privacy-ready="true">'
        self.http.side_effect = lambda url, **kwargs: (self.privacy_context() if url == admission["PRIVACY"]
                                                    else self.http.return_value)
        self.clock = stack.enter_context(patch("time.monotonic", return_value=0))
        stack.enter_context(patch("time.sleep"))

    def privacy_context(self):
        from contextlib import nullcontext
        return nullcontext(self.privacy)

    def test_invited_or_incomplete_policies_never_write_an_open_marker(self):
        for section, key, value in (("privateBetaModeration", "singleOwner", True),
                                    ("privateBetaModeration", "observeOnly", True),
                                    ("asyncModeration", "autoRemove", False),
                                    ("production", "alertmanagerRoute", "dashboard"),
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

    def invoke(self, policy, namespace=None):
        args = [str(HELPER), policy, "--context", CONTEXT]
        if namespace is not None:
            args.extend(["--namespace", namespace])
        self.helm.return_value = json.dumps(self.values)
        with patch.object(sys, "argv", args):
            admission["main"]()

    def origin_policy(self, opened):
        response = self.http.return_value.__enter__.return_value
        response.status = 200
        response.geturl.return_value = admission["STATUS"]
        response.read.return_value = json.dumps({"registrationOpen": opened})

    def verify_target(self, namespace, policy):
        self.helm.assert_called_once_with(["helm", "get", "values", "app", "--kube-context", CONTEXT,
                                           "-n", namespace, "--all", "-o", "json"])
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
