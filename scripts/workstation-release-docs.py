"""Install checkout references used by the extracted workstation guides."""
import argparse
import hashlib
from collections import deque
from html import unescape
from html.parser import HTMLParser
import os
from pathlib import Path
import re
import shlex
import shutil
import subprocess
import tempfile
import unicodedata
from urllib.parse import unquote, urlsplit


class HTMLReferences(HTMLParser):
    def __init__(self):
        super().__init__()
        self.references = []

    def handle_starttag(self, tag, attrs):
        self.references.extend(value for key, value in attrs if key in {"href", "src"} and value)


def markdown_lines(path):
    """Keep shell examples separate from prose, including examples inside lists."""
    fence = ""
    for line in path.read_text().splitlines():
        match = re.match(r"^\s*(`{3,}|~{3,})(.*)$", line)
        if match and not fence:
            fence = match[1]
        elif match and match[1].startswith(fence) and not match[2].strip():
            fence = ""
        else:
            yield line, bool(fence)


DESTINATION = r'(?:<([^>\n]+)>|((?:[^\s()]+|\([^\s()]*\))+))'
INLINE_LINK = re.compile(r'\]\(\s*' + DESTINATION + r'''(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)''')
LINK_DEFINITION = re.compile(r'^\s{0,3}\[[^]]+\]:\s*' + DESTINATION)


def references(path):
    if path.suffix == ".html":
        page = HTMLReferences()
        page.feed(path.read_text())
        yield from page.references
    elif path.suffix == ".css":
        yield from re.findall(r"""url\(\s*['"]?([^'")]+)""", path.read_text())
    elif path.suffix == ".md":
        for line, in_example in markdown_lines(path):
            if not in_example:
                # Inline code can show Markdown syntax literally.
                line = re.sub(r"(`+)(.+?)\1", "", line)
                for match in INLINE_LINK.finditer(line):
                    yield match[1] or match[2]
                definition = LINK_DEFINITION.match(line)
                if definition:
                    yield definition[1] or definition[2]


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
    git = ["git", "-C", root]
    with tempfile.TemporaryDirectory() as temp:
        probe = subprocess.run([*git, "rev-parse", "--show-toplevel"], capture_output=True, text=True)
        if probe.returncode or Path(probe.stdout.strip()).resolve() != root:
            subprocess.run(["git", "init", "-q", "--bare", "--template=", temp], check=True)
            git = ["git", f"--git-dir={temp}", f"--work-tree={root}", "-C", root]
        output = subprocess.check_output([*git, "ls-files", "-co", "--exclude-standard", "-z"])
    return {Path(os.fsdecode(f)) for f in output.split(b"\0") if f}


def package_references(root, stage):
    allowed = eligible_paths(root)
    directories = {parent for f in allowed for parent in f.parents}
    pending = deque(p.relative_to(stage) for p in stage.rglob("*") if p.suffix in {".md", ".html", ".css"})
    visited = set()
    while pending:
        rel = pending.popleft()
        if rel in visited:
            continue
        visited.add(rel)
        source = stage / rel
        targets = list(references(source))
        if rel == Path("docs/design/screen-gallery.html"):
            # Gallery JavaScript loads these local images at runtime.
            targets.extend(f.relative_to(rel.parent).as_posix() for f in sorted(allowed)
                           if f.is_relative_to(rel.parent / "assets"))
        for raw in targets:
            target = local_target(rel, raw)
            if target is None:
                continue
            path, _ = target
            if path in directories and path / "README.md" in allowed:
                path /= "README.md"
            if path == Path("."):
                continue
            dest = stage / path
            if not dest.exists():
                src = root / path
                if path in directories and src.is_dir():
                    dest.mkdir(parents=True, exist_ok=True)
                    continue
                if path not in allowed or not src.is_file() or not src.resolve().is_relative_to(root):
                    raise ValueError(f"{rel} references an unavailable checkout path: {path}")
                if any(c in {".git", ".dev", ".data", ".aws"} for c in path.parts) or (
                    path.name.startswith(".env") and path.name != ".env.example"
                ) or path.suffix.lower() in {".keystore", ".p12", ".pem", ".key", ".jks", ".p8", ".parquet"} or (
                    path.name.lower() in {"google-services.json", "googleservice-info.plist", "credentials"}
                    or "service-account" in path.name.lower()
                ):
                    raise ValueError(f"{rel} references a restricted path: {path}")
                dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy(src, dest)
            if dest.is_file() and dest.suffix in {".md", ".html", ".css"}:
                pending.append(path)
    for path in sorted(allowed):
        if (path.is_relative_to("docs/runbooks") and path.suffix == ".md"
                and (root / path).is_file() and not (stage / path).is_file()):
            raise ValueError(f"{path} is missing from the package; link it from the operator guides")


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
