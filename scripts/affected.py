"""Conservative first-pass selectors. Never start devices, deployments or maintenance."""
import ast
import os
from pathlib import Path
import re
import subprocess
import sys

BACKEND_TESTS = Path("backend/src/test/java")
JDBC = ("AccountActionBudgetTest", "GdprSupportCasesTest")
UNIT = ("SubmitBallotTest", "BackendBoundariesTest", "RoundMapperTest", "RoundAudienceSelectionTest")
REWRITE = ("RewriteDatabaseTest", "RewriteLifecycleTest", "RewriteApiTest", "CurrentRoutesTest")
# Only reviewed Spring contexts can share a PostgreSQL server. Migration tests
# manage their own containers and have no effect on the context count.
DB_CONTEXTS = (
    JDBC,
    ("RewriteApiTest", "CurrentRoutesTest", "ActivityAndPushApiTest", "ModeratorActionsApiTest",
     "PeopleDirectoryApiTest", "PublicTemplateDirectoryApiTest"),
    ("PublicReviewerAccessTest",), ("RewriteLifecycleTest",), ("OwnerModerationTest",), ("StoreReviewApiTest",),
)


def use_templates(selectors):
    names = {selector.partition("#")[0] for selector in selectors}
    names.difference_update(UNIT, ("DatabaseUpgradeTest", "RewriteDatabaseTest", "PostgresTemplatesTest",
                                   "SummaryPollerTest", "TemplateCompactionTest"))
    contexts = 0
    for group in DB_CONTEXTS:
        if not names.isdisjoint(group):
            contexts += 1
            names.difference_update(group)
    return not names and contexts > 1


# Production types whose coverage spans multiple classes or has a different name.
RELATED = {
    "rounds/RoundMapper": ("RoundAudienceSelectionTest",),
    "rounds/Audience": ("RoundAudienceSelectionTest", "RoundMapperTest"),
    "rounds/PublishRound": ("RoundMapperTest",),
    "IdlePoll": ("SummaryPollerTest", "TemplateCompactionTest"),
    "templates/InteractionPatch": ("RewriteApiTest",),
    "templates/TemplateController": ("CurrentRoutesTest", "RewriteApiTest", "PublicTemplateDirectoryApiTest"),
    "people/PeopleController": ("CurrentRoutesTest", "RewriteApiTest", "PeopleDirectoryApiTest"),
    "people/GroupEditReader": ("RewriteApiTest",),
    "activity/ActivityController": ("CurrentRoutesTest", "ActivityAndPushApiTest"),
    "SecurityConfiguration": ("PublicReviewerAccessTest", "RewriteLifecycleTest"),
    "ModerationWebAccess": ("PublicReviewerAccessTest",),
    "ModerationAccess": ("PublicReviewerAccessTest", "ModeratorActionsApiTest"),
}
MOBILE = Path("apps/mobile")
RUNNER = {"scripts/dev", "scripts/agent_check.py", "scripts/affected.py", "scripts/test-agent-check.py",
          "scripts/fast-check", "scripts/fast_loop.py", "scripts/FastLoop.java"}


def changes():
    paths = set()
    for args in (["diff", "--name-only", "--no-renames", "-z", "HEAD", "--"],
                 ["ls-files", "--others", "--exclude-standard", "-z"]):
        raw = subprocess.check_output(["git", *args], stderr=subprocess.DEVNULL)
        paths.update(os.fsdecode(path) for path in raw.split(b"\0") if path)
    return sorted(paths)


def select(paths):
    """Return argument vectors, outstanding gates and unmapped paths."""
    presets, node, ui, backend, gates = set(), set(), set(), set(), set()
    unknown = []
    syntax = []
    java = {file.stem for file in BACKEND_TESTS.rglob("*Test.java")}
    mobile = [file for file in (MOBILE / "test").glob("*.test.*") if file.is_file() and not file.is_symlink()]
    for raw in sorted(set(paths)):
        path = Path(raw)
        name = path.as_posix()
        if path.is_absolute() or ".." in path.parts or not path.parts:
            raise ValueError("Expected repository-relative files")
        if name in RUNNER:
            presets.add("runner")
        elif name.startswith(("docs/", ".agents/skills/")) or name.endswith(".md"):
            presets.add("docs")
        elif name.startswith(("backend/openapi/", "packages/api-client/", "scripts/fixtures/round-api")):
            presets.add("contract")
            gates.add("check")
        elif name.startswith("apps/mobile/"):
            relative = path.relative_to(MOBILE).as_posix()
            stem = path.stem.split(".")[0]
            tests = [path] if relative.startswith("test/") else mobile
            matched = False
            for file in tests:
                if not file.is_file() or file.is_symlink() or not re.fullmatch(r"[\w.-]+\.test\.(?:mjs|[jt]sx?)", file.name):
                    continue
                if file != path and file.name.split(".")[0] != stem:
                    continue
                (node if file.suffix == ".mjs" else ui).add(file.relative_to(MOBILE).as_posix())
                matched = True
            if not matched:
                presets.update(("node", "types"))
                gates.add("mobile:verify")
        elif name.startswith("apps/moderation/"):
            presets.add("desk")
        elif name == "backend/src/test/java/app/howuliking/JdbcServiceFixture.java":
            backend.update(JDBC)
            gates.add("backend:verify")
        elif name in {"backend/src/test/java/app/howuliking/" + cls + ".java"
                      for cls in ("PostgresTemplates", "PostgresTestConfiguration", "BetaTestImages")}:
            backend.update(("PostgresTemplatesTest", *JDBC, "RewriteLifecycleTest"))
            gates.add("backend:verify")
        elif name.startswith("backend/src/") and path.suffix == ".java":
            target = path.stem if path.is_relative_to(BACKEND_TESTS) else path.stem + "Test"
            if target in java and re.fullmatch(r"\w+Test", target):
                backend.add(target)
            related = RELATED.get(name.removeprefix("backend/src/main/java/app/howuliking/").removesuffix(".java"), ())
            backend.update(related)
            if target not in java:
                if not related:
                    presets.add("unit")
                gates.add("backend:verify")
        elif name.startswith("db-migrations/"):
            # The rewrite consumes shared migrations plus its own history and grants.
            backend.add("RewriteDatabaseTest")
            if not (name.startswith("db-migrations/src/main/resources/db/rewrite/") or
                    name.endswith(("/grants/rewrite.sql", "/migrations/RewriteDatabase.java"))):
                backend.add("DatabaseUpgradeTest")
            gates.add("check")
        elif name == "backend/src/main/resources/application-rewrite.yaml":
            backend.add("RewriteLifecycleTest")
            gates.add("check")
        elif name.startswith(("backend/", "notification-service/", "notification-events/", "privacy-jobs/", "privacy-worker/")) or name == "pom.xml":
            presets.add("unit")
            gates.add("check")
        elif name.startswith(("config/", ".github/")) or name == "Dockerfile":
            gates.add("release:check")
        elif (name.startswith("scripts/") and re.fullmatch(r"[a-zA-Z0-9_./-]+", name)
              and path.is_file() and not path.is_symlink()):
            with path.open("rb") as stream:
                header = stream.readline(120).strip()
            if path.suffix in (".mjs", ".cjs", ".js", ".py", ".sh") or header in (b"#!/usr/bin/env bash", b"#!/usr/bin/env python3"):
                syntax.append(name)
            else:
                unknown.append(name)
            if name.startswith(("scripts/workstation", "scripts/test-workstation", "scripts/beta-", "scripts/umami-")):
                gates.add("release:check")
        elif name in ("package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml"):
            presets.update(("node", "types"))
            gates.add("mobile:verify")
        else:
            unknown.append(name)
    if "unit" in presets and backend:
        backend.update(UNIT)
        presets.remove("unit")
    steps = [[p] for p in ("runner", "docs", "node") if p in presets]
    if syntax:
        steps.insert(0, ["syntax", *syntax])
    if node and "node" not in presets:
        steps.append(["node", *sorted(node)])
    if "contract" in presets:
        ui.add("test/round-api.ui.test.ts")
    if ui:
        steps.append(["ui", *sorted(ui)])
    steps.extend([p] for p in ("desk", "types", "unit") if p in presets)
    if backend:
        steps.append(["backend", *sorted(backend)])
    return steps, sorted(gates), unknown

def syntax_check(paths):
    """Parse changed scripts without running deployment or maintenance code."""
    for name in paths:
        path = Path(name)
        try:
            if path.is_symlink() or not path.is_file():
                raise ValueError
            source = path.read_bytes()
            if path.suffix == ".py" or source.startswith(b"#!/usr/bin/env python3"):
                ast.parse(source, filename=name)
            else:
                command = ["node", "--check"] if path.suffix in (".mjs", ".cjs", ".js") else ["bash", "-n"]
                subprocess.run([*command, "--", name], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        except (OSError, ValueError, SyntaxError, subprocess.CalledProcessError) as error:
            print(f"Syntax error in {path.name}:{getattr(error, 'lineno', 0)}", file=sys.stderr)
            return 1
    return 0


if __name__ == "__main__":
    sys.exit(syntax_check(sys.argv[1:]))
