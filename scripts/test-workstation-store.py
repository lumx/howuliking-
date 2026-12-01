"""Store promotion must agree with the signed mobile push profile."""
from email.message import Message
from pathlib import Path
import runpy
import unittest


check = runpy.run_path(str(Path(__file__).with_name("workstation-check")))


class StoreSiteTest(unittest.TestCase):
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
        check["verify_store_site"](values, cert)
        site["senderMode"] = "subscriptions-only"
        with self.assertRaisesRegex(ValueError, "Firebase delivery"):
            check["verify_store_site"](values, cert)


if __name__ == "__main__":
    unittest.main()
