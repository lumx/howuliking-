"""Fail if the platform lock was not analyzed or has high/critical advisories."""
import json
from pathlib import Path
import sys

analyzer, report = sys.argv[1:]
rows = [r for r in json.loads(Path(report).read_text()).get("Results", []) if r.get("Type") == analyzer]
count = sum(len(r.get("Packages", [])) for r in rows)
if not count:
    sys.exit(f"Trivy did not inventory {analyzer} packages")
findings = [v for r in rows for v in r.get("Vulnerabilities", []) if v["Severity"] in ("HIGH", "CRITICAL")]
print(f"{analyzer} · {count} packages, {len(findings)} high or critical findings")
for item in findings:
    print(item["Severity"], item["VulnerabilityID"], item["PkgName"], item["InstalledVersion"])
sys.exit(1 if findings else 0)
