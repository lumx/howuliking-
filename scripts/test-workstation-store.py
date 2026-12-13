"""Offline checks for public store pages and signed mobile release settings."""
from contextlib import redirect_stderr, redirect_stdout
from email.message import Message
from io import BytesIO, StringIO
import json
from pathlib import Path
import runpy
import unittest
from unittest.mock import Mock, patch
from urllib.error import HTTPError


check = runpy.run_path(str(Path(__file__).with_name("workstation-check")))


class StorePagesTest(unittest.TestCase):
    def setUp(self):
        self.settings = {"RATING_OPERATOR_NAME": "Fixture", "RATING_SUPPORT_EMAIL": "operator@fixture.test",
                         "RATING_PRIVACY_DETAILS": "First paragraph.\n\nSecond & last."}
        self.contact = '<a class="action" href="mailto:operator@fixture.test">Help</a>'
        self.pages = {
            "/": '<main><h1>Rate things with friends</h1><p>Operated by Fixture</p><a href="/support">Help</a></main>',
            "/support": '<main><h1>Support</h1>' + self.contact + '</main>',
            "/privacy": '<main data-privacy-ready="true"><h1>Privacy</h1><p>Data controller · Fixture</p>'
                        '<section id="operator"><p>First paragraph.</p><p>Second &amp; last.</p></section>'
                        '<p>We check photos in private storage before sharing them.</p>' + self.contact + '</main>',
            "/delete-account": '<main><h1>Delete your how u liking? account</h1>'
                               + self.contact.replace('.test"', '.test?subject=Delete%20account"') + '</main>',
            "/terms": '<main><h1>Terms of use</h1><p>Version 2.</p><a href="/support">Help</a></main>',
            "/child-safety": '<main><h1>Child safety standards</h1><a href="/support">Help</a></main>',
        }
        self.output = StringIO()

    def respond(self, url, timeout):
        path = url.removeprefix(check["API"])
        if path not in self.pages:
            raise HTTPError(url, 302, "redirect", Message(), None)
        reply = BytesIO(self.pages[path].encode())
        reply.status = 200
        reply.headers = Message()
        reply.headers["Content-Type"] = "text/html;charset=UTF-8"
        return reply

    def run_check(self):
        with patch("urllib.request.build_opener") as build, redirect_stdout(self.output), \
                patch.object(Path, "read_text", return_value=json.dumps(self.settings)):
            build.return_value.open.side_effect = self.respond
            check["store_pages"]()
            self.assertEqual(build.return_value.open.call_count, len(self.pages))

    def test_signed_out_pages_with_matching_mail_actions(self):
        self.run_check()
        self.assertNotIn("operator@", self.output.getvalue())

    def test_mismatched_controller_and_generic_deletion_contact_are_rejected(self):
        self.pages["/privacy"] = self.pages["/privacy"].replace("· Fixture", "· Other")
        self.pages["/delete-account"] = self.pages["/delete-account"].replace("?subject=Delete%20account", "")
        with self.assertRaises(ValueError) as failure:
            self.run_check()
        self.assertIn("privacy controller", str(failure.exception))
        self.assertIn("deletion email subject", str(failure.exception))
        self.assertNotIn("Other", str(failure.exception))

    def test_old_terms_block_the_store_beta(self):
        self.pages["/terms"] = self.pages["/terms"].replace("Version 2.", "Version 1.")
        with self.assertRaisesRegex(ValueError, "expected terms version 2"):
            self.run_check()

    def test_internally_consistent_but_stale_public_copy_is_rejected(self):
        self.pages = {key: page.replace("Fixture", "Old").replace("operator@", "wrong@")
                      for key, page in self.pages.items()}
        with self.assertRaises(ValueError) as failure:
            self.run_check()
        self.assertIn("operator differs", str(failure.exception))
        self.assertIn("support mailbox differs", str(failure.exception))
        self.assertNotIn("wrong@", str(failure.exception))

    def test_privacy_requires_release_text_and_current_photo_policy(self):
        original = self.pages["/privacy"]
        for before, after, error in (("First paragraph.", "stale", "privacy details"),
                                     ("private storage before sharing", "visible before checks finish",
                                      "pre-publication photo checks")):
            with self.subTest(error=error), self.assertRaisesRegex(ValueError, error):
                self.pages["/privacy"] = original.replace(before, after)
                self.run_check()

    def test_incomplete_pages_are_reported_together_without_contact_or_content(self):
        self.pages["/privacy"] = self.pages["/privacy"].replace(' data-privacy-ready="true"', '')
        self.pages["/support"] += "TODO private fixture"
        self.pages["/delete-account"] = self.pages["/delete-account"].replace("mailto:", "https:")
        with self.assertRaises(ValueError) as failure:
            self.run_check()
        for path in ("/privacy", "/support", "/delete-account"):
            self.assertIn(path, str(failure.exception))
        for private in ("operator@", "private fixture"):
            self.assertNotIn(private, str(failure.exception) + self.output.getvalue())

    def test_redirect_wrong_page_and_different_mailbox_fail(self):
        del self.pages["/child-safety"]
        self.pages["/terms"] = self.pages["/"]
        self.pages["/delete-account"] = self.pages["/delete-account"].replace("operator@", "different@")
        with self.assertRaises(ValueError) as failure:
            self.run_check()
        for path in ("/child-safety", "/terms", "/delete-account"):
            self.assertIn(path, str(failure.exception))
        self.assertNotIn("different@", str(failure.exception))


class StoreSiteTest(unittest.TestCase):
    def test_preflight_checks_closed_beta_without_weakening_signed_release(self):
        main = check["main"]
        probes = {name: Mock() for name in ("store_pages", "cluster", "origin_tls", "public")}
        with patch.dict(main.__globals__, probes), redirect_stdout(StringIO()), redirect_stderr(StringIO()):
            for arguments in (["store"], ["store-preflight", "--admission", "open"],
                              ["store-preflight", "--play-cert", check["CERT"]]):
                with self.subTest(arguments=arguments), self.assertRaises(SystemExit) as failure:
                    main([*arguments, "--context", "fixture"])
                self.assertEqual(failure.exception.code, 2)
            for probe in probes.values():
                probe.assert_not_called()
            main(["store-preflight", "--context", "fixture"])
            for probe in probes.values():
                probe.assert_called_once()
            self.assertTrue(probes["cluster"].call_args.kwargs["store_preflight"])
            probes["public"].assert_called_once_with("closed", None, check["CERT"])
            main(["store", "--context", "fixture", "--play-cert", check["CERT"]])
            self.assertFalse(probes["cluster"].call_args.kwargs["store_preflight"])
            self.assertEqual(probes["cluster"].call_args.args[1], check["CERT"])

    def test_api_and_identity_switches_must_follow_reviewer_opt_in_and_revocation(self):
        verify = check["verify_review_switch"]
        for name, flag in (("api", "RATING_STORE_REVIEW_ENABLED"), ("kratos", "HOWULIKING_STORE_REVIEW_ENABLED")):
            with self.subTest(name=name):
                verify({}, name, {"env": []})
                for enabled in (False, True):
                    container = {"env": [{"name": flag, "value": str(enabled).lower()}]}
                    verify({"storeReview": enabled}, name, container)
                    with self.assertRaisesRegex(ValueError, "reviewer sign-in"):
                        verify({"storeReview": not enabled}, name, container)
                with self.assertRaisesRegex(ValueError, "reviewer sign-in"):
                    verify({"storeReview": True}, name, {"env": []})

    def test_private_responses_require_no_store_and_must_not_come_from_edge_cache(self):
        headers = Message()
        headers["Cache-Control"] = "private"
        with self.assertRaisesRegex(ValueError, "must send no-store"):
            check["require_no_store"]("Profile", headers)
        headers["Cache-Control"] = "no-store"
        headers["CF-Cache-Status"] = "DYNAMIC"
        check["require_no_store"]("Profile", headers)
        for status in ("hit", "REVALIDATED", "STALE", "UPDATING"):
            with self.subTest(status=status), self.assertRaisesRegex(ValueError, "shared edge cache"):
                headers.replace_header("CF-Cache-Status", status)
                check["require_no_store"]("Profile", headers)

    def test_only_the_delivery_profile_can_qualify_the_signed_store_release(self):
        cert = ":".join(["AB"] * 32)
        site = {"runtimeAdmission": True, "workstationMedia": True, "observability": True,
                "playSigningSha256": cert, "senderMode": "firebase", "origin": {
                    "apiHost": "howuliking-api.zhaveli.com", "authHost": "howuliking-auth.zhaveli.com"}}
        values = {"environment": "production", "production": site}
        with self.assertRaisesRegex(ValueError, "pre-publication"):
            check["verify_store_site"](values, cert)
        values["privateBetaModeration"] = {"prePublish": True}
        site["publicAdmission"] = True
        with self.assertRaisesRegex(ValueError, "invite-only"):
            check["verify_store_site"](values, cert)
        site["publicAdmission"] = False
        with self.assertRaisesRegex(ValueError, "sign-in is disabled"):
            check["verify_store_site"](values, cert)
        site["storeReview"] = True
        check["verify_store_site"](values, cert)
        site["senderMode"] = "subscriptions-only"
        del site["playSigningSha256"]
        check["verify_store_site"](values)
        with self.assertRaisesRegex(ValueError, "Firebase delivery"):
            check["verify_store_site"](values, cert)
        site["senderMode"] = "firebase"
        with self.assertRaisesRegex(ValueError, "fingerprints differ"):
            check["verify_store_site"](values, cert)
        site["storeReview"] = False
        with self.assertRaisesRegex(ValueError, "sign-in is disabled"):
            check["verify_store_site"](values)


if __name__ == "__main__":
    unittest.main()
