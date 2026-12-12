#!/usr/bin/env python3
"""Exercise the offline guide helper with checkout and source-export fixtures."""
import importlib.util
import hashlib
from pathlib import Path
import json
import subprocess
import tempfile

helper_path = Path(__file__).with_name("workstation-release-docs.py")
spec = importlib.util.spec_from_file_location("workstation_release_docs", helper_path)
if spec is None or spec.loader is None:
    raise SystemExit("Release documentation helper is missing")
helper = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helper)


def command(*args):
    subprocess.run(args, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def evidence(stage):
    (stage / "release-evidence.json").write_text(json.dumps({"source": {"gitRevision": "a" * 40}}))


def test_source_links(base, with_git):
    root, stage = base / "checkout", base / "bundle"
    root.mkdir(parents=True)
    stage.mkdir()
    evidence(stage)
    (root / ".gitignore").write_text(".data/\n")
    (root / ".data").mkdir()
    (root / ".data/private.json").write_text("private")
    (root / "design").mkdir()
    (root / "design/screen one.md").write_text("# First view\n")
    guide = root / "guide.md"
    example = "`[example](missing.md)`\n```sh\n[example](missing.md)\n```\n"
    links = "[Source](<design/screen one.md#first-view>) [Folder](design)\n[ref]: design/screen%20one.md\n"
    guide.write_text(links + example)
    (stage / "guide.md").write_text(guide.read_text())
    if with_git:
        command("git", "init", "-q", str(root))
        command("git", "-C", str(root), "add", "guide.md")
    helper.package_references(root, stage)
    output = (stage / "guide.md").read_text()
    assert f"/blob/{'a' * 40}/design/screen%20one.md#first-view" in output
    assert f"/tree/{'a' * 40}/design" in output
    assert output.count("/blob/") == 2 and output.endswith(example)
    assert guide.read_text() == links + example
    assert not (stage / "design").exists()
    assert_checksums(stage)
    guide.write_text("[private](.data/private.json)\n")
    try:
        helper.package_references(root, stage)
    except ValueError as error:
        assert "missing link target" in str(error)
    else:
        raise AssertionError("Accepted a reference into ignored data")


def assert_checksums(stage):
    helper.write_checksums(stage)
    records = {}
    for line in (stage / "SHA256SUMS").read_text().splitlines():
        digest, rel = line.split("  ", 1)
        records[rel] = digest
    files = {path.relative_to(stage).as_posix() for path in stage.rglob("*")
             if path.is_file() and path.name != "SHA256SUMS"}
    if set(records) != files:
        raise AssertionError("SHA256SUMS does not cover every packaged file")
    for rel, expected in records.items():
        if hashlib.sha256((stage / rel).read_bytes()).hexdigest() != expected:
            raise AssertionError("SHA256SUMS digest mismatch: " + rel)


def assert_flow_checks(base):
    root = base / "flow-checkout"
    books = root / "docs/runbooks"
    books.mkdir(parents=True)
    (root / "scripts").mkdir()
    check = root / "scripts/workstation-check"
    check.write_text("#!/bin/sh\nexit 0\n")
    check.chmod(0o755)
    index, guide = books / "README.md", books / "existing site.md"
    index.write_text("[Existing site](<existing site.md#check--restore-1>)\n")
    guide.write_text(
        "# Check · restore\n## Check · restore\n"
        "[Same page](#check--restore)\n[Script](../../scripts/workstation-check#L2)\n"
        "```sh\n./workstation-check cluster \\\n  --context fixture\n# Not a heading\n```\n"
    )
    files = helper.eligible_paths(root)
    assert helper.check_runbooks(root, files) == 2

    def rejects(reason, action):
        try:
            action()
        except ValueError as error:
            assert reason in str(error), error
        else:
            raise AssertionError(f"Expected diagnostic containing {reason!r}")

    for bad_link, diagnostic in (("[Moved](<existing site.md#retired>)", "missing heading"),
                                 ("[Example](<existing site.md#not-a-heading>)", "missing heading"),
                                 ("[Gone](missing.md)", "missing link target"),
                                 ("Run `python3 scripts/nested/retired.py`.", "missing command or script path"),
                                 ("[Source](../../scripts/workstation-check#L3)", "missing source lines"),
                                 ("Run `./scripts/workstation-retired`.", "missing command")):
        original = index.read_text()
        index.write_text(original + bad_link + "\n")
        rejects(diagnostic, lambda: helper.check_runbooks(root, files))
        index.write_text(original)

    original = guide.read_text()
    guide.write_text(original + "\n```sh\nscripts/workstation-admission open # use --context later\n```\n")
    rejects("requires an explicit --context", lambda: helper.check_runbooks(root, files))
    guide.write_text(original)

    stage = base / "flow-bundle"
    (stage / "docs/runbooks").mkdir(parents=True)
    (stage / "docs/runbooks/README.md").write_text(index.read_text())
    evidence(stage)
    (stage / "docs/runbooks/existing site.md").write_text(guide.read_text())
    helper.package_references(root, stage)
    assert (stage / "docs/runbooks/README.md").read_text() == index.read_text()
    packaged = (stage / "docs/runbooks/existing site.md").read_text()
    assert "[Same page](#check--restore)" in packaged
    assert f"/blob/{'a' * 40}/scripts/workstation-check#L2" in packaged
    assert not (stage / "scripts/workstation-check").exists()
    bundle_files = {p.relative_to(stage) for p in stage.rglob("*") if p.is_file()}
    rejects("missing command or script path workstation-check", lambda: helper.check_runbooks(stage, bundle_files, bundle=True))
    (stage / "workstation-check").write_bytes(check.read_bytes())
    (stage / "workstation-check").chmod(0o755)
    assert helper.check_runbooks(stage, bundle_files | {Path("workstation-check")}, bundle=True) == 2

    orphan = books / "undiscoverable.md"
    orphan.write_text("# Newly added procedure\n")
    rejects("no documentation path", lambda: helper.check_runbooks(root, helper.eligible_paths(root)))
    index.write_text(index.read_text() + "[New](undiscoverable.md)\n")
    rejects("missing from the package", lambda: helper.package_references(root, stage))


def main():
    with tempfile.TemporaryDirectory(prefix="workstation-docs-test-") as temp:
        base = Path(temp)
        assert_flow_checks(base)
        test_source_links(base / "git", True)
        test_source_links(base / "export", False)
    print("PASS offline guides, source links, operator commands, guide discovery and checksums")


if __name__ == "__main__":
    main()
