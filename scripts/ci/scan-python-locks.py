"""Audit each image variant and reject incomplete Trivy inventories."""
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile


def scan(trivy, lock):
    packages = {}
    for line in lock.read_text().splitlines():
        if not line or line.startswith("#"):
            continue
        pin = re.fullmatch(r"([a-z0-9.-]+)==([^ ]+)(?: --hash=sha256:[0-9a-f]{64})+", line)
        if not pin or pin[1] in packages:
            sys.exit(f"Invalid or duplicate hashed requirement in {lock}")
        # PyPI advisories apply to the release across accelerator-specific builds.
        packages[pin[1]] = pin[2].split("+")[0]
    with tempfile.TemporaryDirectory() as work:
        source = Path(work) / "requirements.txt"
        source.write_text("".join(f"{key}=={value}\n" for key, value in packages.items()))
        report = json.loads(subprocess.check_output([
            trivy, "fs", "--scanners", "vuln", "--list-all-pkgs", "--format", "json",
            "--severity", "HIGH,CRITICAL", "--no-progress", "--ignorefile", "/dev/null", work]))
    rows = [r for r in report.get("Results", []) if r.get("Type") == "pip"]
    actual = {p["Name"]: p["Version"] for row in rows for p in row.get("Packages", [])}
    if not packages or actual != packages:
        sys.exit(f"Incomplete package coverage for {lock}: {sorted(set(packages.items()) - set(actual.items()))}")
    findings = [v for row in rows for v in row.get("Vulnerabilities", [])]
    print(f"{lock} · {len(actual)} packages, {len(findings)} high or critical findings")
    for item in findings:
        print(item["Severity"], item["VulnerabilityID"], item["PkgName"], item["InstalledVersion"])
    return len(findings)


if __name__ == "__main__":
    locks = [Path("config") / directory / f"requirements-{variant}.txt"
             for directory, variants in (("openmoderate", ("cpu", "cu132")), ("images/ppocr", ("cpu", "cuda")))
             for variant in variants]
    sys.exit(1 if sum(scan(sys.argv[1], lock) for lock in locks) else 0)
