"""Offline checks for concise diagnostics, exit codes and preset routing."""
from contextlib import redirect_stderr, redirect_stdout
from io import StringIO
import json
import os
from pathlib import Path
import subprocess
import tempfile
import sys
import unittest
from unittest.mock import patch

import agent_check as checks
import affected


class AgentChecks(unittest.TestCase):
    def result(self, program):
        out, err = StringIO(), StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            status = checks.run("fixture", [sys.executable, "-c", program])
        return status, out.getvalue(), err.getvalue()

    def test_success_is_one_line_even_with_expected_errors(self):
        status, out, err = self.result("print('ERROR expected failure in Secret.java:8'); print('progress' * 20000)")
        self.assertEqual((status, err), (0, ""))
        self.assertRegex(out, r"^PASS fixture [0-9.]+s\n$")

    def test_deduplicate_bound_and_preserve_exit(self):
        status, out, err = self.result("""
import sys
print('INFO setup')
print('ERROR token=private at Bad.java:1')
print('ERROR somebody@example.org at Bad.java:2')
print('FAIL test/session.ui.test.js', file=sys.stderr, flush=True)
for i in range(20):
    print(f'[ERROR] src/Class{i}.java:[4,9] cannot find symbol')
    print(f'[ERROR] src/Class{i}.java:[4,9] cannot find symbol')
sys.exit(75)
""")
        self.assertEqual((status, out), (75, ""))
        self.assertEqual(len(err.splitlines()), checks.LIMIT + 1)
        self.assertIn("session.ui.test.js", err)
        self.assertEqual(err.count("Class0.java"), 1)
        self.assertNotRegex(err, "INFO|Bad.java|private|example.org")

    def test_error_without_safe_detail_still_fails(self):
        status, _, err = self.result("print('arbitrary unstructured value'); exit(9)")
        self.assertEqual(status, 9)
        self.assertIn("exit=9", err)
        self.assertNotIn("arbitrary", err)

    def test_diagnostics(self):
        for message, detail in [
            ("src/App.tsx(3,8): error TS1234: invalid value", "src/App.tsx(3,8) error TS1234"),
            ("[ERROR] app.howuliking.ExampleTest.broken:3 expected something", "app.howuliking.ExampleTest.broken:3"),
            ("No active test matched ExampleTest#missing", "No active test matched ExampleTest#missing"),
            ("FAIL: test_login (test_review.Client)", "test_login"),
        ]:
            self.assertEqual(checks.diagnostic(message), detail)

    def test_compose_metadata_only(self):
        request = "11111111-2222-3333-4444-555555555555"
        lines = ["api-1 | INFO saw ERROR in a message", "api-1 | WARN FATAL",
                 "api-1 | " + json.dumps(dict(level="ERROR", requestId=request, message="private")),
                 "postgres-1 | FATAL: private", "api-1 | ERROR [requestId=invalid] private"]
        out = StringIO()
        with redirect_stdout(out):
            checks.service_errors(lines, False)
        self.assertEqual(out.getvalue().splitlines(), [
            "api-1 ERROR requestId=" + request, "postgres-1 FATAL", "api-1 ERROR"])

    def test_snapshot_retains_latest_errors(self):
        lines = [f"api-{i} | ERROR details" for i in range(20)]
        out = StringIO()
        with redirect_stdout(out):
            checks.service_errors(lines, False)
        self.assertEqual(len(out.getvalue().splitlines()), checks.LIMIT)
        self.assertTrue(out.getvalue().endswith("api-19 ERROR\n"))

    def test_ci_log_retrieval_is_not_a_passing_test(self):
        out = StringIO()
        with redirect_stdout(out):
            code = checks.run("ci", [sys.executable, "-c",
                "print('job step FAIL test/example.ui.test.js'); print('private')"], ci=True)
        self.assertEqual(code, 0)
        self.assertEqual(out.getvalue(), "test/example.ui.test.js\n")

    def test_no_arbitrary_quiet_commands_or_extra_preset_args(self):
        with patch.object(checks, "run") as run, redirect_stderr(StringIO()):
            for args in (["quiet", "up"], ["fast", "unit", "ignored"], ["fast", "ci", "-h", "1"]):
                self.assertEqual(checks.main(args), 2)
            run.assert_not_called()


class SelectionTests(unittest.TestCase):
    def invoke(self, *args):
        out = StringIO()
        with redirect_stdout(out):
            status = checks.main(["fast", "--json", *args])
        value = json.loads(out.getvalue())
        self.assertEqual(value["exit"], status)
        return value

    def test_git_includes_staged_untracked_modified_and_deleted(self):
        with tempfile.TemporaryDirectory() as work:
            prior = Path.cwd()
            try:
                os.chdir(work)
                def git(*args):
                    subprocess.run(["git", *args], check=True, capture_output=True)
                git("init", "-q")
                for name in ("gone", "modified", "same"):
                    Path(name).write_text("first")
                git("add", ".")
                git("-c", "user.name=Test", "-c", "user.email=test@example.invalid",
                    "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", "commit", "-qm", "base")
                Path("gone").unlink()
                Path("modified").write_text("second")
                Path("staged").touch()
                git("add", "staged")
                Path("new file").touch()
                self.assertEqual(affected.changes(), ["gone", "modified", "new file", "staged"])
            finally:
                os.chdir(prior)

    def test_plan_batches_deduplicates_and_does_not_run(self):
        with patch.object(checks, "execute") as execute:
            result = self.invoke("changed", "--plan", "scripts/dev", "docs/development.md",
                "apps/mobile/src/features/rounds/round-access.ts", "apps/mobile/test/round-access.test.mjs",
                "backend/src/main/java/app/howuliking/voting/SubmitBallot.java",
                "backend/src/test/java/app/howuliking/voting/SubmitBallotTest.java",
                "backend/src/test/java/app/howuliking/AccountActionBudgetTest.java")
        execute.assert_not_called()
        self.assertEqual(result["steps"], [["runner"], ["docs"], ["node", "test/round-access.test.mjs"],
                                           ["backend", "AccountActionBudgetTest", "SubmitBallotTest"]])

    def test_separate_migration_histories(self):
        root = "db-migrations/src/main/resources/"
        rewrite = self.invoke("changed", "--plan", root + "db/rewrite/beforeMigrate.sql",
                              root + "grants/rewrite.sql")
        self.assertEqual(rewrite["steps"], [["backend", "RewriteDatabaseTest"]])
        self.assertEqual(rewrite["gates"], ["check"])
        shared = self.invoke("changed", "--plan", root + "db/migration/V91__primary_backend.sql",
                             "backend/src/main/resources/application-rewrite.yaml")
        self.assertEqual(shared["steps"], [["backend", "DatabaseUpgradeTest", "RewriteDatabaseTest",
                                             "RewriteLifecycleTest"]])

    def test_backend_related_checks_keep_gates_and_share_one_batch(self):
        root = "backend/src/main/java/app/howuliking/"
        plan = self.invoke("changed", "--plan", root + "rounds/RoundMapper.java",
                           root + "SecurityConfiguration.java", root + "templates/InteractionPatch.java")
        self.assertEqual(plan["steps"], [["backend", "PublicReviewerAccessTest", "RewriteApiTest",
                                           "RewriteLifecycleTest", "RoundAudienceSelectionTest", "RoundMapperTest"]])
        self.assertEqual(plan["gates"], ["backend:verify"])
        mixed = self.invoke("changed", "--plan", root + "Unknown.java", root + "rounds/RoundMapper.java")
        self.assertEqual(mixed["steps"], [["backend", *sorted(affected.UNIT)]])

    def test_no_silent_fallback_or_path_escape(self):
        for name in ("unknown", "../outside", "/absolute"):
            self.assertEqual(self.invoke("changed", name)["exit"], 2)
        plan = self.invoke("changed", "--plan", "backend/openapi/openapi.yaml", "config/example")
        self.assertEqual(plan["gates"], ["check", "release:check"])

    def test_changed_stops_at_first_failure(self):
        with patch.object(checks, "execute", return_value=(75, 4, ["busy"])) as execute:
            result = self.invoke("changed", "scripts/dev", "README.md")
        self.assertEqual(result["exit"], 75)
        self.assertEqual(execute.call_count, 1)

    def test_median_budget_and_no_retries_after_failure(self):
        with patch.object(checks, "execute", side_effect=[(0, n, []) for n in (30, 500, 35)]):
            result = self.invoke("--repeat", "3", "--budget-ms", "34", "unit")
        self.assertEqual((result["exit"], result["elapsed_ms"]), (3, 35))
        with patch.object(checks, "execute", return_value=(1, 3, ["failed"])) as execute:
            self.assertEqual(self.invoke("--repeat", "3", "unit")["exit"], 1)
        self.assertEqual(execute.call_count, 1)
        self.assertEqual(self.invoke("--repeat", "0", "db")["exit"], 2)

    def test_loop_excludes_integration_suites(self):
        self.assertEqual(self.invoke("loop", "AccountActionBudgetTest")["exit"], 2)

    def test_operator_script_is_parsed_not_executed(self):
        with tempfile.TemporaryDirectory() as work:
            source = Path(work) / "fixture.py"
            source.write_text("raise RuntimeError('must never be run')")
            self.assertEqual(affected.syntax_check([str(source)]), 0)
            source.write_text("def broken(")
            with redirect_stderr(StringIO()):
                self.assertEqual(affected.syntax_check([str(source)]), 1)


if __name__ == "__main__":
    unittest.main()
