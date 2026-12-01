#!/usr/bin/env python3
"""Exercise the local-link snapshot helper with checkout and source-export fixtures."""
import importlib.util
import hashlib
import os
from pathlib import Path
import posixpath
import subprocess
import tempfile
from urllib.parse import unquote, urlsplit

helper_path = Path(__file__).with_name("workstation-release-docs.py")
spec = importlib.util.spec_from_file_location("workstation_release_docs", helper_path)
if spec is None or spec.loader is None:
    raise SystemExit("Release documentation helper is missing")
helper = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helper)


def command(*args):
    subprocess.run(args, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def fixture(root, with_git):
    root.mkdir(parents=True)
    (root / ".gitignore").write_text(".data/\n")
    (root / "docs/gallery/nested").mkdir(parents=True)
    (root / "assets").mkdir()
    (root / ".data").mkdir()
    (root / "docs/guide.md").write_text(
        "![logo](../assets/logo.svg)\n\n[gallery](gallery/index.html)\n"
    )
    (root / "docs/gallery/index.html").write_text(
        '<a href="nested/step.html"><img src="../../assets/gallery.svg"></a>\n'
    )
    (root / "docs/gallery/nested/step.html").write_text(
        '<link href="../theme.css"><img src="../../../assets/nested.svg">\n'
    )
    (root / "docs/gallery/theme.css").write_text(
        '.sample { background: url("../../assets/backdrop.svg"); }\n'
    )
    for name in ("logo", "gallery", "nested", "backdrop"):
        (root / "assets" / f"{name}.svg").write_text("<svg/>\n")
    (root / ".data/private.json").write_text("fixture-only\n")
    if with_git:
        command("git", "init", "-q", str(root))
        command("git", "-C", str(root), "add", "docs/guide.md", "assets/logo.svg")


def assert_local_references(stage):
    for doc in sorted(path for path in stage.rglob("*") if path.suffix in {".md", ".html", ".css"}):
        doc_rel = doc.relative_to(stage)
        for raw in helper.references(doc):
            link = urlsplit(raw)
            if link.scheme or link.netloc or not link.path or link.path.startswith("/"):
                continue
            target = Path(posixpath.normpath((doc_rel.parent / unquote(link.path)).as_posix()))
            if target == Path("."):
                continue
            if target.parts[0] == ".." or not (stage / target).exists():
                raise AssertionError(f"Broken fixture reference: {doc_rel} -> {raw}")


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


def assert_gallery_snapshot(root, base, label):
    stage = base / f"{label}-stage"
    stage.mkdir()
    (stage / "docs").mkdir()
    (stage / "docs/guide.md").write_text((root / "docs/guide.md").read_text())
    helper.package_references(root.resolve(), stage.resolve())
    helper.package_references(root.resolve(), stage.resolve())
    assert_local_references(stage)
    assert_checksums(stage)
    expected = (
        "assets/logo.svg",
        "assets/gallery.svg",
        "assets/nested.svg",
        "assets/backdrop.svg",
        "docs/gallery/index.html",
        "docs/gallery/nested/step.html",
        "docs/gallery/theme.css",
    )
    missing = [path for path in expected if not (stage / path).is_file()]
    if missing:
        raise AssertionError("Nested gallery references were not copied: " + ", ".join(missing))
    if (stage / ".data/private.json").exists():
        raise AssertionError("Ignored fixture content entered the release stage")


def assert_private_reference_rejected(root, base, label):
    stage = base / f"{label}-rejected-stage"
    stage.mkdir()
    (stage / "docs").mkdir()
    bad = root / "docs/guide.md"
    bad.write_text(bad.read_text() + "\n[private](../.data/private.json)\n")
    (stage / "docs/guide.md").write_text(bad.read_text())
    try:
        helper.package_references(root.resolve(), stage.resolve())
    except ValueError:
        return
    raise AssertionError("Ignored/private local reference was not rejected")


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
    helper.package_references(root, stage)
    assert os.access(stage / "scripts/workstation-check", os.X_OK)
    bundle_files = {p.relative_to(stage) for p in stage.rglob("*") if p.is_file()}
    rejects("missing command or script path workstation-check", lambda: helper.check_runbooks(stage, bundle_files, bundle=True))
    (stage / "workstation-check").write_bytes(check.read_bytes())
    (stage / "workstation-check").chmod(0o755)
    assert helper.check_runbooks(stage, bundle_files | {Path("workstation-check")}, bundle=True) == 2

    orphan = books / "undiscoverable.md"
    orphan.write_text("# Newly added procedure\n")
    rejects("no documentation path", lambda: helper.check_runbooks(root, helper.eligible_paths(root)))
    rejects("missing from the package", lambda: helper.package_references(root, stage))


def main():
    with tempfile.TemporaryDirectory(prefix="workstation-docs-test-") as temp:
        base = Path(temp)
        assert_flow_checks(base)
        checkout = base / "checkout"
        fixture(checkout, with_git=True)
        assert_gallery_snapshot(checkout, base, "checkout")
        assert_private_reference_rejected(checkout, base, "checkout")

        export = base / "source-export"
        fixture(export, with_git=False)
        assert_gallery_snapshot(export, base, "export")
        assert_private_reference_rejected(export, base, "export")

    print("PASS checkout and bundle links, headings, operator commands, guide discovery, assets and checksums")


if __name__ == "__main__":
    main()
