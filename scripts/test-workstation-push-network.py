#!/usr/bin/env python3
"""Render sender modes and verify their production egress policies."""
import ipaddress
import shutil
import subprocess
import unittest
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[1]
CHART = ROOT / "config/benchmarks/workstation/chart"
IMAGES = "api migrate sender nginx kratos redis pgdog model storage prometheus grafana loki tempo alloy alertmanager blackbox postgres-exporter redis-exporter".split()


def render(mode, monitoring):
    cmd = ["helm", "template", "app", str(CHART), "-n", "howuliking-live",
           "-f", str(CHART / "values-production.yaml"), "-f", str(ROOT / "config/workstation/values-invited.yaml"),
           "--set-string", "production.origin.connectorIP=10.42.0.1,production.origin.backendCIDR=10.42.0.0/24",
           "--set", f"production.senderMode={mode},production.observability={str(monitoring).lower()}"]
    for image in IMAGES:
        cmd += ["--set-string", f"images.{image}=registry.example.test/{image}@sha256:{'a' * 64}"]
    output = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, check=True, timeout=60).stdout
    return [doc for doc in yaml.safe_load_all(output) if isinstance(doc, dict)]


def get(docs, kind, name):
    return next(doc for doc in docs if doc.get("kind") == kind and doc.get("metadata", {}).get("name") == name)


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


@unittest.skipUnless(shutil.which("helm"), "Helm is required for rendered chart checks")
class SenderNetworkPolicyTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.renders = {(mode, monitoring): render(mode, monitoring)
                       for monitoring in (True, False) for mode in ("subscriptions-only", "firebase")}

    def test_modes_keep_shared_routes_and_optional_alloy(self):
        for monitoring in (True, False):
            for mode in ("subscriptions-only", "firebase"):
                with self.subTest(mode=mode, monitoring=monitoring):
                    docs = self.renders[(mode, monitoring)]
                    name = "notification-firebase-egress" if mode == "firebase" else "notification-subscriptions-egress"
                    policy = get(docs, "NetworkPolicy", name)
                    sender = get(docs, "Deployment", "notification-service")
                    self.assertEqual(sender["spec"]["template"]["metadata"]["labels"]["sender-mode"], mode)
                    self.assertEqual(policy["spec"]["podSelector"]["matchLabels"]["sender-mode"], mode)
                    rules = policy["spec"]["egress"]
                    apps = {peer.get("podSelector", {}).get("matchLabels", {}).get("app")
                            for rule in rules for peer in rule.get("to", [])}
                    self.assertTrue({"pgdog", "redis"}.issubset(apps))
                    self.assertEqual("alloy" in apps, monitoring)
                    self.assertTrue(any(any(peer.get("namespaceSelector", {}).get("matchLabels", {}).get(
                        "kubernetes.io/metadata.name") == "kube-system" for peer in rule.get("to", []))
                        and {("UDP", 53), ("TCP", 53)}.issubset({(p.get("protocol"), p.get("port"))
                            for p in rule.get("ports", [])}) for rule in rules))
                    ip_rules = [r for r in rules if any("ipBlock" in p for p in r.get("to", []))]
                    self.assertEqual(len(ip_rules), 2 if mode == "firebase" else 0)

    def test_firebase_https_allows_public_and_denies_private_special_space(self):
        policy = get(self.renders[("firebase", True)], "NetworkPolicy", "notification-firebase-egress")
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
