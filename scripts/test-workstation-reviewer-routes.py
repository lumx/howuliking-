"""Anonymous probes must stop at Access and never follow a sign-in redirect."""
from contextlib import nullcontext
from pathlib import Path
import runpy
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

routes = runpy.run_path(str(Path(__file__).with_name("workstation-check")))["reviewer_routes"]
SITE = {"moderationWeb": {"enabled": True, "team": "fixture"}, "origin": {"moderationHost": "review.example.test"}}
LOGIN = "https://fixture.cloudflareaccess.com/cdn-cgi/access/login/review.example.test"


class ReviewerRouteTest(unittest.TestCase):
    def probe(self, *, location=LOGIN, admin=302, public=404, user=401):
        def read(url, timeout):
            if url.startswith("https://review.example.test/"):
                code = admin
            elif url.endswith("/v1/me"):
                code = user
            elif url.endswith("/admission"):
                code = 200
            else:
                code = public
            return nullcontext(SimpleNamespace(status=code, headers={"Location": location}))

        client = Mock()
        client.open.side_effect = read
        with patch.dict(routes.__globals__, public_client=lambda: client):
            routes(SITE)
        self.assertEqual(client.open.call_count, 12)

    def test_isolation(self):
        self.probe()

    def test_fail_closed(self):
        for error in ({"location": LOGIN.replace("fixture.", "other.")}, {"location": LOGIN.replace("https:", "http:")},
                      {"location": LOGIN.replace("/login/", "/other/")}, {"admin": 200}, {"admin": 401},
                      {"public": 302}, {"public": 200}, {"user": 302}):
            with self.subTest(error=error), self.assertRaises(ValueError):
                self.probe(**error)


if __name__ == "__main__":
    unittest.main()
