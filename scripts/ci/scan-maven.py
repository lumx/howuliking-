"""Check the Maven reactor's packaged artifacts, including every Spring Boot dependency."""
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
import zipfile


def scan(trivy, directory):
    artifacts, nested = set(), set()
    for module in ET.parse("pom.xml").findall("./{*}modules/{*}module"):
        jars = list((Path(module.text) / "target").glob("*.jar"))
        if not jars:
            sys.exit(f"No packaged JARs for {module.text}")
        for jar in jars:
            target = directory / jar
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(jar, target)
            artifacts.add(str(jar))
            with zipfile.ZipFile(target) as source:
                nested.update(f"{jar}/{name}" for name in source.namelist()
                              if name.startswith("BOOT-INF/lib/") and name.endswith(".jar"))
    if not artifacts or not nested:
        sys.exit("Missing Maven artifacts or nested runtime dependencies")
    report = json.loads(subprocess.check_output([
        trivy, "rootfs", "--scanners", "vuln", "--list-all-pkgs", "--format", "json",
        "--severity", "HIGH,CRITICAL", "--no-progress", "--ignorefile", "/dev/null", directory]))
    rows = [r for r in report.get("Results", []) if r.get("Type") == "jar"]
    paths = {p.get("FilePath") for row in rows for p in row.get("Packages", [])}
    missing = (artifacts | nested) - paths
    if missing:
        sys.exit("Missing Java package coverage for " + ", ".join(sorted(missing)))
    findings = [v for row in rows for v in row.get("Vulnerabilities", [])]
    print(f"Trivy inventoried {len(artifacts)} Maven artifacts and {len(nested)} nested JARs")
    for item in findings:
        print(item["Severity"], item["VulnerabilityID"], item["PkgName"], item["InstalledVersion"])
    if findings:
        sys.exit(f"Found {len(findings)} high or critical Java advisories")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as work:
        scan(sys.argv[1], Path(work))
