"""Validate guides and pin checkout-only links to the release revision."""
import argparse
import hashlib
import json
from html import unescape
import os
from pathlib import Path
import re
import shlex
import subprocess
import tempfile
import unicodedata
from urllib.parse import quote, unquote, urlsplit


def markdown_lines(path, *, include_fences=False):
    """Keep shell examples separate from prose, including examples inside lists."""
    fence = ""
    for line in path.read_text().splitlines(keepends=include_fences):
        match = re.match(r"^\s*(`{3,}|~{3,})(.*)$", line)
        if match and not fence:
            fence = match[1]
        elif match and match[1].startswith(fence) and not match[2].strip():
            fence = ""
        else:
            yield line, bool(fence)
            continue
        if include_fences:
            yield line, True


DESTINATION = r'(?:<([^>\n]+)>|((?:[^\s()]+|\([^\s()]*\))+))'
INLINE_LINK = re.compile(r'\]\(\s*' + DESTINATION + r'''(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)''')
LINK_DEFINITION = re.compile(r'^\s{0,3}\[[^]]+\]:\s*' + DESTINATION)


def link_spans(line):
    """Report only link destinations, preserving inline code and surrounding Markdown."""
    masked = re.sub(r"(`+)(.+?)\1", lambda m: " " * len(m[0]), line)
    for pattern in (LINK_DEFINITION, INLINE_LINK):
        for match in pattern.finditer(masked):
            yield match.span(1 if match[1] else 2)


def references(path):
    for line, in_example in markdown_lines(path):
        if not in_example:
            for start, end in link_spans(line):
                yield line[start:end]


def markdown_anchors(path):
    anchors = set()
    headings = set()
    for line, in_example in markdown_lines(path):
        if in_example:
            continue
        anchors.update(re.findall(r'''<a\s+(?:name|id)=["']([^"']+)["']''', line))
        heading = re.match(r"^ {0,3}#{1,6}\s+(.+?)\s*$", line)
        if not heading:
            continue
        title = re.sub(r"\s+#+$", "", heading[1])
        title = re.sub(r"\[([^]]+)\]\([^)]+\)|<[^>]+>", lambda m: m[1] or "", title)
        # GitHub keeps hyphens, underscores and each space when forming heading IDs.
        slug = "".join(c for c in unescape(title).lower()
                       if c in " -_" or unicodedata.category(c)[0] in "LMN").replace(" ", "-")
        name, suffix = slug, 0
        while name in headings:
            suffix += 1
            name = f"{slug}-{suffix}"
        headings.add(name)
    return anchors | headings


def local_target(document, raw):
    link = urlsplit(raw)
    if link.scheme or link.netloc:
        return None
    decoded = unquote(link.path)
    if decoded.startswith("/"):
        target = Path(os.path.normpath(decoded.lstrip("/")))
    else:
        target = Path(os.path.normpath(document.parent / decoded)) if decoded else document
    if target.parts[:1] == ("..",):
        raise ValueError(f"{document} references a path outside the package: {raw}")
    return target, unquote(link.fragment)


CHECKOUT_SCRIPT = re.compile(
    r"""(?<![\w./-])(?:\./)?(scripts/(?:[\w.-]+/)*[\w-]+(?:\.[\w-]+)*)(?=$|[\s'"`,;|)])"""
)
BUNDLE_COMMAND = re.compile(r"(?<![\w./-])\./(workstation-[\w-]+)(?![\w./-])")


def documented_scripts(document, bundle):
    for line, in_example in markdown_lines(document):
        examples = [line] if in_example else re.findall(r"`([^`]+)`", line)
        for example in examples:
            if not bundle:
                # Checkout-only commands can also appear in guides shipped inside the bundle.
                yield from map(Path, CHECKOUT_SCRIPT.findall(example))
            for name in BUNDLE_COMMAND.findall(example):
                yield Path(name) if bundle else Path("scripts") / name


def check_cluster_examples(path):
    """Runnable fenced checks and admission changes must name their target cluster."""
    lines = (line if fenced else "" for line, fenced in markdown_lines(path))
    commands = "\n".join(lines).replace("\\\n", " ")
    parser = argparse.ArgumentParser(add_help=False, allow_abbrev=False, exit_on_error=False)
    parser.add_argument("--context")
    for line in commands.splitlines():
        if not re.match(r"^\s*(?:\./)?(?:scripts/)?workstation-(?:check\s+(?:cluster|store|all|origin-tls|api-admission)|admission\s+(?:open|closed))\b", line):
            continue
        words = shlex.split(line, comments=True)
        if "--help" in words or "-h" in words:
            continue
        try:
            options, _ = parser.parse_known_args(words[2:])
        except argparse.ArgumentError as error:
            yield str(error)
            continue
        if not options.context:
            yield f"{words[0]} {words[1]} requires an explicit --context"


def check_runbooks(root, files, *, bundle=False):
    """Check local destinations and documented workstation commands without running them."""
    directories = {parent for path in files for parent in path.parents}
    anchors = {}
    line_counts = {}
    links = {}
    errors = set()
    documents = sorted(path for path in files if path.suffix == ".md" and (root / path).is_file())
    for document in documents:
        links[document] = set()
        for error in check_cluster_examples(root / document):
            errors.add(f"{document}: {error}")
        for raw in references(root / document):
            target = local_target(document, raw)
            if target is None:
                continue
            path, fragment = target
            if path in directories and path / "README.md" in files:
                path /= "README.md"
            if (path not in files and path not in directories) or not (root / path).exists():
                errors.add(f"{document}: missing link target {raw}")
                continue
            lines = re.fullmatch(r"L(\d+)(?:-L(\d+))?", fragment)
            if lines and path in files:
                if path not in line_counts:
                    with (root / path).open("rb") as stream:
                        line_counts[path] = sum(1 for _ in stream)
                if not 1 <= int(lines[1]) <= int(lines[2] or lines[1]) <= line_counts[path]:
                    errors.add(f"{document}: missing source lines {raw}")
            if path.suffix == ".md":
                links[document].add(path)
                if fragment and not lines:
                    if path not in anchors:
                        anchors[path] = markdown_anchors(root / path)
                    if fragment not in anchors[path]:
                        errors.add(f"{document}: missing heading {raw}")
        for script in documented_scripts(root / document, bundle):
            if (script not in files and script not in directories) or not (root / script).exists():
                errors.add(f"{document}: missing command or script path {script}")
            elif script.name.startswith("workstation-") and not script.suffix and not os.access(root / script, os.X_OK):
                errors.add(f"{document}: non-executable workstation command {script}")
    index = Path("docs/runbooks/README.md")
    runbooks = {path for path in documents if path.is_relative_to(index.parent)}
    if runbooks:
        if index not in links:
            errors.add(f"Missing operator entry point {index}")
        else:
            pending, reached = [index], set()
            while pending:
                page = pending.pop()
                if page not in reached:
                    reached.add(page)
                    pending.extend(links[page] - reached)
            for path in runbooks - reached:
                errors.add(f"{path}: no documentation path from {index}")
    if errors:
        raise ValueError("\n".join(sorted(errors)))
    return len(documents)


def eligible_paths(root):
    root = root.resolve()
    git = ["git", "-C", root]
    with tempfile.TemporaryDirectory() as temp:
        probe = subprocess.run([*git, "rev-parse", "--show-toplevel"], capture_output=True, text=True)
        if probe.returncode or Path(probe.stdout.strip()).resolve() != root:
            subprocess.run(["git", "init", "-q", "--bare", "--template=", temp], check=True)
            git = ["git", f"--git-dir={temp}", f"--work-tree={root}", "-C", root]
        output = subprocess.check_output([*git, "ls-files", "-co", "--exclude-standard", "-z"])
    return {Path(os.fsdecode(f)) for f in output.split(b"\0") if f}


def package_references(root, stage):
    """Keep operator files offline. Link other references to the recorded source revision."""
    root = root.resolve()
    allowed = eligible_paths(root)
    check_runbooks(root, allowed)
    revision = json.loads((stage / "release-evidence.json").read_text())["source"]["gitRevision"]
    if not re.fullmatch(r"[a-f0-9]{40}", revision):
        raise ValueError("Invalid source revision")
    for rel in allowed:
        if rel.is_relative_to("docs/runbooks") and rel.suffix == ".md" and not (stage / rel).is_file():
            raise ValueError(f"{rel} is missing from the package")

    for guide in stage.rglob("*.md"):
        rel = guide.relative_to(stage)
        if rel not in allowed or (root / rel).is_symlink():
            raise ValueError(f"Unexpected guide in package: {rel}")
        output = []
        for line, example in markdown_lines(guide, include_fences=True):
            if not example:
                for start, end in sorted(link_spans(line), reverse=True):
                    raw = line[start:end]
                    target = local_target(rel, raw)
                    if target is None:
                        continue
                    path, _ = target
                    if (stage / path).exists():
                        continue
                    source = root / path
                    if not source.resolve().is_relative_to(root) or not source.exists():
                        raise ValueError(f"{rel} references an unavailable checkout path: {path}")
                    kind = "tree" if source.is_dir() else "blob"
                    suffix = raw[len(urlsplit(raw).path):]
                    url = f"https://github.com/lumx/howuliking-/{kind}/{revision}/{quote(path.as_posix())}"
                    line = line[:start] + url + suffix + line[end:]
            output.append(line)
        guide.write_text("".join(output))


def write_checksums(stage):
    with (stage / "SHA256SUMS").open("w") as checksums:
        for path in sorted(stage.rglob("*")):
            if path.is_file() and path != stage / "SHA256SUMS":
                with path.open("rb") as stream:
                    digest = hashlib.file_digest(stream, "sha256").hexdigest()
                checksums.write(f"{digest}  {path.relative_to(stage).as_posix()}\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="audit the checkout's documentation without packaging it")
    parser.add_argument("checkout", type=Path)
    parser.add_argument("stage", nargs="?", type=Path)
    args = parser.parse_args()
    if args.check == (args.stage is not None):
        parser.error("use --check CHECKOUT or supply CHECKOUT STAGE")
    root = args.checkout.resolve()
    try:
        if args.check:
            count = check_runbooks(root, eligible_paths(root))
        else:
            stage = args.stage.resolve()
            package_references(root, stage)
            count = check_runbooks(stage, {p.relative_to(stage) for p in stage.rglob("*") if p.is_file()}, bundle=True)
            write_checksums(stage)
        print(f"Checked local links, Markdown headings and workstation commands in {count} guides.")
    except ValueError as error:
        parser.exit(1, f"{error}\n")
