#!/usr/bin/env python3
"""Render sender modes and verify their production egress policies."""
import ipaddress
import unittest

from workstation_test_fixture import render_workstation, resource, resources


def render(mode, monitoring):
    return resources(render_workstation(
        "--set-string", "production.origin.connectorIP=10.42.0.1,production.origin.backendCIDR=10.42.0.0/24",
        "--set", f"production.senderMode={mode},production.observability={str(monitoring).lower()}",
    ))


def allows(policy, address):
    ip = ipaddress.ip_address(address)
    for rule in policy["spec"].get("egress", []):
        if {("TCP", 443)}.isdisjoint({(p.get("protocol", "TCP"), p.get("port")) for p in rule.get("ports", [])}):
            continue
        for peer in rule.get("to", []):
            block = peer.get("ipBlock")
            if not block:
                continue
            network = ipaddress.ip_network(block["cidr"], strict=False)
            excluded = [ipaddress.ip_network(value, strict=False) for value in block.get("except", [])]
            if ip.version == network.version and ip in network and not any(ip in item for item in excluded):
                return True
    return False


class SenderNetworkPolicyTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.renders = {(mode, monitoring): render(mode, monitoring)
                       for monitoring in (True, False) for mode in ("subscriptions-only", "firebase")}

    def test_batch_limit_defaults_to_serial_and_rejects_unbounded_values(self):
        def limit(docs):
            deployment = resource(docs, "Deployment", "notification-service")
            env = deployment["spec"]["template"]["spec"]["containers"][0]["env"]
            return next(entry["value"] for entry in env if entry["name"] == "NOTIFICATION_CONCURRENT_BATCHES")

        self.assertEqual(limit(self.renders[("firebase", True)]), "1")
        args = ["--set-string", "production.origin.connectorIP=10.42.0.1,production.origin.backendCIDR=10.42.0.0/24"]
        self.assertEqual(limit(resources(render_workstation(*args, "--set", "sender.concurrentBatches=4"))), "4")
        for value in (0, 5):
            invalid = render_workstation(*args, "--set", f"sender.concurrentBatches={value}")
            self.assertNotEqual(invalid.returncode, 0)
            self.assertIn("concurrentBatches", invalid.stderr)

    def test_modes_keep_shared_routes_and_optional_alloy(self):
        for monitoring in (True, False):
            for mode in ("subscriptions-only", "firebase"):
                with self.subTest(mode=mode, monitoring=monitoring):
                    docs = self.renders[(mode, monitoring)]
                    name = "notification-firebase-egress" if mode == "firebase" else "notification-subscriptions-egress"
                    policy = resource(docs, "NetworkPolicy", name)
                    sender = resource(docs, "Deployment", "notification-service")
                    self.assertEqual(sender["spec"]["template"]["metadata"]["labels"]["sender-mode"], mode)
                    self.assertEqual(policy["spec"]["podSelector"]["matchLabels"]["sender-mode"], mode)
                    rules = policy["spec"]["egress"]
                    apps = {peer.get("podSelector", {}).get("matchLabels", {}).get("app")
                            for rule in rules for peer in rule.get("to", [])}
                    self.assertIn("pgdog", apps)
                    self.assertEqual("redis" in apps, mode == "firebase")
                    for target in ("redis", "pgdog"):
                        ingress = resource(docs, "NetworkPolicy", target)["spec"]["ingress"]
                        callers = {peer["podSelector"]["matchLabels"]["app"] for rule in ingress for peer in rule["from"]}
                        self.assertEqual("notification-service" in callers, target == "pgdog" or mode == "firebase")
                    self.assertEqual("alloy" in apps, monitoring)
                    self.assertTrue(any(any(peer.get("namespaceSelector", {}).get("matchLabels", {}).get(
                        "kubernetes.io/metadata.name") == "kube-system" for peer in rule.get("to", []))
                        and {("UDP", 53), ("TCP", 53)}.issubset({(p.get("protocol"), p.get("port"))
                            for p in rule.get("ports", [])}) for rule in rules))
                    ip_rules = [r for r in rules if any("ipBlock" in p for p in r.get("to", []))]
                    self.assertEqual(len(ip_rules), 2 if mode == "firebase" else 0)

    def test_firebase_https_allows_public_and_denies_private_special_space(self):
        policy = resource(self.renders[("firebase", True)], "NetworkPolicy", "notification-firebase-egress")
        ip_rules = [rule for rule in policy["spec"]["egress"]
                    if any("ipBlock" in peer for peer in rule.get("to", []))]
        self.assertEqual(len(ip_rules), 2)
        for rule in ip_rules:
            self.assertEqual(rule["ports"], [{"protocol": "TCP", "port": 443}])
            for peer in rule["to"]:
                block = peer.get("ipBlock")
                if not block:
                    continue
                parent = ipaddress.ip_network(block["cidr"], strict=False)
                self.assertTrue(all((excluded := ipaddress.ip_network(value, strict=False)).subnet_of(parent)
                                    and excluded != parent for value in block.get("except", [])))
        for ip in ("142.250.72.202", "8.8.8.8", "2001:4860:4860::8888", "2607:f8b0:4005:805::200e"):
            self.assertTrue(allows(policy, ip), ip)
        for ip in ("10.42.0.1", "172.16.0.1", "192.168.1.1", "100.100.100.200", "127.0.0.1",
                   "169.254.169.254", "192.0.2.1", "fc00::1", "fe80::a9fe:a9fe", "fec0::1",
                   "2001:db8::1", "4000::1", "ff02::1", "fd00:ec2::254"):
            self.assertFalse(allows(policy, ip), ip)


if __name__ == "__main__":
    unittest.main()
