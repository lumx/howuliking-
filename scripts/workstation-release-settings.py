#!/usr/bin/env python3
"""Read and record public workstation Android release settings."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import runpy
import subprocess
import tempfile
import sys
from urllib.parse import urlsplit

FINGERPRINT = re.compile(r"(?:[0-9A-F]{2}:){31}[0-9A-F]{2}\Z")
EXCLUDED_SUFFIXES = {".apk", ".jks", ".keystore", ".p12", ".pem", ".p8", ".key"}
MOBILE_ROOT_FILES = (
    "package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "packages/api-client/package.json",
)
PRUNED_MOBILE_DIRS = {".cxx", ".expo", "build", "node_modules"}


def checked_fingerprint(value):
    if not isinstance(value, str) or not FINGERPRINT.fullmatch(value):
        raise ValueError("The rehearsal signing fingerprint must be uppercase, colon-separated SHA-256")
    return value


def verify_apk_signer(signer, apk, fingerprint):
    result = subprocess.run([signer, "verify", "--print-certs", apk], capture_output=True, text=True)
    if result.returncode:
        raise ValueError("APK signature verification failed")
    certificates = re.findall(r"^(?!.*[Ss]ource [Ss]tamp).*?certificate SHA-256 digest:\s*([0-9a-fA-F]{64})$",
                              result.stdout, re.MULTILINE)
    trusted = checked_fingerprint(fingerprint).replace(":", "")
    if {value.upper() for value in certificates} != {trusted}:
        raise ValueError("Signed APK certificate does not match the trusted site rehearsal fingerprint")


def chart_fingerprint(root):
    values = (root / "config/benchmarks/workstation/chart/values.yaml").read_text()
    production = re.search(r"(?ms)^production:\s*\n((?:^[ \t]+.*\n?)*)", values)
    if not production:
        raise ValueError("Chart values do not define production settings")
    matches = re.findall(r"(?m)^  rehearsalSigningSha256:\s*[\"']?([^\s\"'#]+)", production.group(1))
    if len(matches) != 1:
        raise ValueError("Chart values must define one production rehearsal signer")
    return checked_fingerprint(matches[0])


def read_fingerprint(root):
    release_values = root / "release-values.yaml"
    if release_values.is_file():
        value = json.loads(release_values.read_text()).get("production", {}).get("rehearsalSigningSha256")
        return checked_fingerprint(value)
    return chart_fingerprint(root)


def write_package_settings(root, stage, certificate):
    certificate = checked_fingerprint(certificate)
    (stage / "release-values.yaml").write_text(
        json.dumps({"production": {"rehearsalSigningSha256": certificate}}, indent=2) + "\n"
    )


def mobile_source_paths(root):
    files = []
    # Walk only these allowlisted build inputs. Native output trees, package caches and local configs are pruned.
    for source_root, generated_ts_only in ((root / "apps/mobile", False),
                                           (root / "packages/api-client/generated", True)):
        if not source_root.is_dir():
            continue
        for current, dirs, names in os.walk(source_root):
            current_path = Path(current)
            relative_dir = current_path.relative_to(root).as_posix()
            dirs[:] = sorted(
                name for name in dirs
                if name not in PRUNED_MOBILE_DIRS
                and not (relative_dir == "apps/mobile" and name in {"android", "ios"})
            )
            for name in names:
                path = current_path / name
                relative = path.relative_to(root).as_posix()
                if (path.is_symlink() or name.startswith(".env") or path.suffix.lower() in EXCLUDED_SUFFIXES
                        or "google-services" in name.lower() or "service-account" in name.lower()
                        or (generated_ts_only and path.suffix != ".ts")):
                    continue
                files.append((relative, path))
    for relative in MOBILE_ROOT_FILES:
        path = root / relative
        if path.is_file() and not path.is_symlink():
            files.append((relative, path))
    if not files:
        raise ValueError("No mobile build inputs were found for the release source hash")
    return sorted(files)


def mobile_source_hash(root):
    digest = hashlib.sha256()
    files = mobile_source_paths(root)
    for relative, path in files:
        digest.update(relative.encode("utf-8"))
        digest.update(b"\0")
        file_hash = hashlib.sha256(path.read_bytes()).digest()
        digest.update(file_hash)
        digest.update(b"\n")
    return digest.hexdigest()


def verify_workstation_runtime(extra, origins, source_hash):
    if (extra.get("firebasePush") != {"android": True, "ios": False}
            or extra.get("profile") != "dev" or extra.get("pushFixture") is not False):
        raise ValueError("Expected the internal Android push configuration")
    if extra.get("mobileSourceSha256") != source_hash:
        raise ValueError("APK mobile source hash does not match the source being packaged")
    if (extra.get("apiBaseUrl") != origins["EXPO_PUBLIC_API_URL"]
            or extra.get("authBaseUrl") != origins["EXPO_PUBLIC_AUTH_URL"]):
        raise ValueError("APK runtime API or sign-in address does not match the workstation profile")
    if extra.get("registrationOpen") is not False or extra.get("serverAdmission") is not False:
        raise ValueError("Expected an invite-only APK")
    crash_dsn = origins.get("EXPO_PUBLIC_CRASH_DSN")
    if not crash_dsn:
        raise ValueError("Set the workstation crash-ingestion DSN in the workstation EAS profile")
    crash = urlsplit(crash_dsn)
    api = urlsplit(origins["EXPO_PUBLIC_API_URL"])
    if ((crash.scheme, crash.hostname, crash.port or 443) != (api.scheme, api.hostname, api.port or 443)
            or not crash.username or crash.password or crash.query or crash.fragment
            or not re.fullmatch(r"/[1-9][0-9]*/?", crash.path)):
        raise ValueError("Expected a project DSN on the workstation API origin")
    if extra.get("crashReporting") != {"smoke": False, "dsn": crash_dsn}:
        raise ValueError("The APK must use the workstation crash project with smoke controls disabled")


def verify_workstation_native_crash(manifest, crash_dsn):
    metadata = dict(re.findall(
        r'E: meta-data[^\n]*\n[ \t]+A: android:name\([^)]*\)="([^"]+)"[^\n]*\n'
        r'[ \t]+A: android:value\([^)]*\)="([^"]*)"', manifest,
    ))
    if (metadata.get("app.howuliking.crash_dsn") != crash_dsn
            or metadata.get("app.howuliking.crash_environment") != "dev"):
        raise ValueError("The compiled Android manifest must configure native crash reporting for the workstation project")


def source_identity(root):
    revision = os.environ.get("SOURCE_GIT_REVISION")
    dirty_value = os.environ.get("SOURCE_GIT_DIRTY")
    try:
        detected = subprocess.check_output(
            ["git", "-C", str(root), "rev-parse", "--verify", "HEAD"], text=True,
            stderr=subprocess.DEVNULL, timeout=10,
        ).strip()
        if revision and revision != detected:
            raise ValueError("SOURCE_GIT_REVISION does not match the checkout")
        revision = detected
        status = subprocess.check_output(
            ["git", "-C", str(root), "status", "--porcelain=v1", "--untracked-files=all"],
            text=True, stderr=subprocess.DEVNULL, timeout=30,
        )
        dirty = bool(status)
        if dirty_value is not None and dirty_value.lower() != str(dirty).lower():
            raise ValueError("SOURCE_GIT_DIRTY does not match the checkout")
    except (OSError, subprocess.SubprocessError):
        if not revision or dirty_value is None:
            raise ValueError("A checkout without .git requires SOURCE_GIT_REVISION and SOURCE_GIT_DIRTY")
        if dirty_value.lower() not in {"true", "false"}:
            raise ValueError("SOURCE_GIT_DIRTY must be true or false")
        dirty = dirty_value.lower() == "true"
    if not re.fullmatch(r"[0-9a-f]{40}", revision or ""):
        raise ValueError("Source revision must be a full lowercase Git commit hash")
    mobile_hash = mobile_source_hash(root)
    return {
        "gitRevision": revision,
        "gitDirty": dirty,
        "dirtyIdentityScope": "mobile Android build inputs",
        "dirtyIdentitySha256": mobile_hash if dirty else None,
        "mobileInputsSha256": mobile_hash,
    }


def read_scalar(path, key):
    text = path.read_text()
    matches = re.findall(r"(?m)^  " + re.escape(key) + r":\s*[\"']?([^\s\"'#]+)", text)
    if len(matches) != 1:
        raise ValueError(f"Expected one {key} setting in {path}")
    return matches[0]


def validate_site_values(root, site_values):
    # Use the same YAML merging rules as the deployment. The local template emits
    # only the public signing certificate, even when site values contain private data.
    trusted = read_fingerprint(root)
    with tempfile.TemporaryDirectory() as directory:
        chart = Path(directory)
        (chart / "templates").mkdir()
        (chart / "Chart.yaml").write_text("apiVersion: v2\nname: signing-check\nversion: 0.1.0\n")
        (chart / "values.yaml").write_text(json.dumps({"production": {"rehearsalSigningSha256": trusted}}))
        (chart / "templates/cert.yaml").write_text(
            'apiVersion: v1\nkind: ConfigMap\nmetadata: {name: signing-check}\n'
            'data: {{ dict "cert" .Values.production.rehearsalSigningSha256 | toJson }}\n')
        render = subprocess.run(["helm", "template", "check", str(chart), "-f", str(site_values)],
                                capture_output=True, text=True, timeout=30)
        if render.returncode:
            raise ValueError("Helm could not resolve the signing certificate in the site values")
        result = next((line[6:] for line in render.stdout.splitlines() if line.startswith("data: ")), "")
        if not result or json.loads(result).get("cert") != trusted:
            raise ValueError("Site rehearsal certificate differs from this bundle's trusted release setting")


def create_evidence(root, stage):
    evidence_path = stage / "apk-evidence.json"
    apk = json.loads(evidence_path.read_text()) if evidence_path.exists() else None
    app = json.loads((root / "apps/mobile/app.json").read_text())["expo"]
    eas = json.loads((root / "apps/mobile/eas.json").read_text())["build"]
    firebase_project = runpy.run_path(str(root / "scripts/workstation-fcm"))["PROJECT"]
    workstation = eas["workstation"]
    env = workstation.get("env", {})
    chart_text = (root / "config/benchmarks/workstation/chart/Chart.yaml").read_text()
    chart_version = re.search(r"(?m)^version:\s*([^\s]+)", chart_text)
    if not chart_version:
        raise ValueError("Chart version is missing")
    mobile = {
        "profile": "dev",
        "package": app["android"]["package"] + ".dev",
        "version": app["version"],
        "androidVersionCode": app["android"]["versionCode"],
        "firebasePushRequired": eas["dev"].get("env", {}).get("MOBILE_PUSH_REQUIRED") == "true",
        "registrationOpen": env.get("SELF_REGISTRATION_OPEN") == "true",
        "crashCapture": apk["crashCapture"] if apk else bool(env.get("EXPO_PUBLIC_CRASH_DSN")),
        "mobileSourceSha256": mobile_source_hash(root),
        "apiOrigin": env["EXPO_PUBLIC_API_URL"],
        "authOrigin": env["EXPO_PUBLIC_AUTH_URL"],
    }
    chart = {
        "name": "howuliking-workstation",
        "version": chart_version.group(1),
        "environment": "production",
        "defaultSenderMode": read_scalar(root / "config/workstation/values-invited.yaml", "senderMode"),
        "firebasePushRenderChecked": True,
    }
    if apk:
        if (apk.get("package") != mobile["package"] or apk.get("version") != mobile["version"]
                or apk.get("androidVersionCode") != mobile["androidVersionCode"]
                or apk.get("mobileSourceSha256") != mobile["mobileSourceSha256"]):
            raise ValueError("The APK evidence does not match the source app version")
    evidence = {
        "schemaVersion": 1,
        "source": source_identity(root),
        "site": {
            "mode": "private-workstation",
            "rehearsalSigningSha256": read_fingerprint(stage),
            "chart": chart,
            "mobile": mobile,
            "firebaseProject": firebase_project,
        },
        "apk": apk,
    }
    (stage / "release-evidence.json").write_text(json.dumps(evidence, indent=2, sort_keys=True) + "\n")
    evidence_path.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    subparsers = parser.add_subparsers(dest="action", required=True)
    read_parser = subparsers.add_parser("read-cert")
    read_parser.add_argument("root", type=Path)
    hash_parser = subparsers.add_parser("hash-mobile")
    hash_parser.add_argument("root", type=Path)
    write_parser = subparsers.add_parser("write-package")
    write_parser.add_argument("root", type=Path)
    write_parser.add_argument("stage", type=Path)
    write_parser.add_argument("certificate")
    evidence_parser = subparsers.add_parser("write-evidence")
    evidence_parser.add_argument("root", type=Path)
    evidence_parser.add_argument("stage", type=Path)
    site_parser = subparsers.add_parser("validate-site")
    site_parser.add_argument("root", type=Path)
    site_parser.add_argument("site_values", type=Path)
    args = parser.parse_args()
    if args.action == "read-cert":
        print(read_fingerprint(args.root.resolve()))
    elif args.action == "hash-mobile":
        print(mobile_source_hash(args.root.resolve()))
    elif args.action == "validate-site":
        validate_site_values(args.root.resolve(), args.site_values)
    elif args.action == "write-package":
        write_package_settings(args.root, args.stage, args.certificate)
    else:
        create_evidence(args.root.resolve(), args.stage)


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, TypeError, json.JSONDecodeError) as error:
        sys.exit("FAIL release evidence: " + str(error))
