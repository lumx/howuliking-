#!/usr/bin/env python3
"""Render the beta tunnel with a separate, Access-validated browser host."""

import argparse
import json
from pathlib import Path
import re


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--team", required=True, help="team name before .cloudflareaccess.com")
    parser.add_argument("--audience", required=True, help="application AUD tag from Cloudflare Access")
    parser.add_argument("--hostname", default="howuliking-moderation.zhaveli.com")
    args = parser.parse_args()
    if not re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", args.team):
        parser.error("enter the Cloudflare Access team name")
    if not re.fullmatch(r"[0-9a-f]{64}", args.audience):
        parser.error("enter the Access application audience tag")
    if not re.fullmatch(r"(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}", args.hostname):
        parser.error("enter a DNS hostname")
    config = json.loads(Path(__file__).with_name("tunnel.json").read_text())
    rules = config["config"]["ingress"]
    if args.hostname in {rule.get("hostname") for rule in rules}:
        parser.error("use a hostname dedicated to moderation")
    rules.insert(-1, {
        "hostname": args.hostname,
        "service": rules[0]["service"],
        "originRequest": {
            "originServerName": args.hostname,
            "caPool": rules[0]["originRequest"]["caPool"],
            "access": {"required": True, "teamName": args.team, "audTag": [args.audience]},
        },
    })
    print(json.dumps(config, indent=2))


if __name__ == "__main__":
    main()
