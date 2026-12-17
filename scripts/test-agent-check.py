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

    def test_surefire_failure_location_survives_expected_exceptions(self):
        status, _, err = self.result("""
for i in range(12):
    print(f"Expected{i}Exception")
print("[ERROR]   app.example.ExampleTest.broken:613 private body")
exit(1)
""")
        self.assertEqual(status, 1)
        self.assertEqual(err.splitlines()[1], "ExampleTest.java:613")
        self.assertNotIn("private", err)
        self.assertLessEqual(len(err.splitlines()), checks.LIMIT + 1)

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

    def test_full_suite_profile_ignores_stale_reports_and_fingerprints_cases(self):
        with tempfile.TemporaryDirectory() as work:
            prior = Path.cwd()
            try:
                os.chdir(work)
                reports = Path("backend/target/surefire-reports")
                reports.mkdir(parents=True)
                stale = reports / "TEST-stale.xml"
                stale.write_text("invalid")
                os.utime(stale, (1, 1))
                with self.assertRaises(ValueError):
                    checks.suite_profile(2_000_000_000)
                report = reports / "TEST-LiveTest.xml"
                def profile(names):
                    cases = "".join(f'<testcase classname="a.LiveTest" name="{n}"/>' for n in names)
                    report.write_text(f'<testsuite name="a.LiveTest" skipped="1" failures="0" errors="0" '
                                      f'time="1.25">{cases}<system-out>private output</system-out></testsuite>')
                    return checks.suite_profile(2_000_000_000)
                first = profile(["private_case", "second"])
                self.assertEqual((first["passed"], first["skipped"], first["suites"]), (1, 1, 1))
                self.assertEqual(first["slowest"], [dict(suite="LiveTest", elapsed_ms=1250)])
                self.assertNotIn("private", json.dumps(first))
                self.assertEqual(first, profile(["second", "private_case"]))
                self.assertNotEqual(first["inventory_sha256"], profile(["other", "second"])["inventory_sha256"])
            finally:
                os.chdir(prior)

    def test_class_counts_exclude_reactor_totals(self):
        details = {}
        for line in ("[INFO] Tests run: 3, Failures: 0, Errors: 0, Skipped: 0 -- in a.OneTest",
                     "[ERROR] Tests run: 4, Failures: 1, Errors: 1, Skipped: 1 -- in a.TwoTest",
                     "[ERROR] Tests run: 7, Failures: 1, Errors: 1, Skipped: 1"):
            checks.record_summary(details, line)
        self.assertEqual(details, {"passed": 4, "failed": 2, "skipped": 1})

    def test_worker_rejects_false_passes_and_unexpected_output(self):
        from fast_loop import worker_result
        self.assertEqual(worker_result("2 0 0 pass"), (0, None, dict(passed=2, failed=0, skipped=0)))
        self.assertEqual(worker_result("1 1 0 failed ExampleTest.java:4 AssertionFailedError")[0], 1)
        self.assertEqual(worker_result("1 0 1 incomplete: skipped or aborted tests")[0], 1)
        self.assertEqual(worker_result("compile Example.java:7 compiler.err.expected")[0], 1)
        for response in ("", "0 0 0 pass", "1 0 1 pass", "1 1 0 pass", "1 0 0 pass private data"):
            status, error, _ = worker_result(response)
            self.assertEqual(status, 2)
            self.assertNotIn("private", error)

    def test_templates_require_distinct_reviewed_contexts(self):
        self.assertFalse(affected.use_templates(affected.JDBC))
        self.assertFalse(affected.use_templates(["CurrentRoutesTest", "RewriteApiTest#example"]))
        self.assertFalse(affected.use_templates([*affected.REWRITE, "WorkstationRecoveryTest"]))
        self.assertTrue(affected.use_templates(affected.REWRITE))
        self.assertTrue(affected.use_templates(["CurrentRoutesTest", "StoreReviewApiTest"]))
        self.assertTrue(affected.use_templates([*affected.JDBC, "PublicReviewerAccessTest", "DatabaseUpgradeTest"]))

    def test_fixture_bytecode_invalidates_only_jdbc_sessions(self):
        from fast_loop import snapshot
        with tempfile.TemporaryDirectory() as work:
            prior = Path.cwd()
            try:
                os.chdir(work)
                file = Path("backend/target/test-classes/app/howuliking/BetaTestImages$Postgres.class")
                file.parent.mkdir(parents=True)
                file.touch()
                self.assertIn(file, snapshot([], jdbc=True))
                self.assertNotIn(file, snapshot([]))
                self.assertNotIn(file, snapshot([], jdbc=True, sources_only=True))
            finally:
                os.chdir(prior)

    def test_loop_pairs_are_real_and_exclude_spring_contexts(self):
        from fast_loop import PAIRS
        for test, source in PAIRS.items():
            path = Path("app/howuliking", source)
            self.assertTrue((Path("backend/src/main/java") / path.with_suffix(".java")).is_file())
            fixture = (affected.BACKEND_TESTS / path.parent / (test + ".java")).read_text()
            self.assertNotRegex(fixture, r"@SpringBootTest|@Container|@Testcontainers|extends .*Fixture")

    @unittest.skipUnless(sys.platform == "linux", "Linux workstation only")
    def test_private_build_uses_separate_outputs_and_releases_slot(self):
        from contextlib import ExitStack
        with tempfile.TemporaryDirectory() as work, patch.object(Path, "read_text", return_value="MemAvailable: 16000000 kB"):
            root = Path(work) / "snapshot"
            slot = Path(work) / "slot"
            slot.touch()
            with ExitStack() as stack:
                self.assertIsNotNone(checks.private_build(root, stack, slot))
                self.assertFalse((root / "backend/target").exists())
                self.assertFalse((root / ".env").exists())
                self.assertFalse((root / "backend/src").is_symlink())
                self.assertIsNone(checks.private_build(Path(work) / "extra", stack, slot))
            with ExitStack() as stack, patch.object(Path, "read_text", return_value="MemAvailable: 1000 kB"):
                self.assertIsNone(checks.private_build(Path(work) / "low", stack, slot))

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
        with patch.object(checks, "execute", return_value=(75, 4, ["busy"], {})) as execute:
            result = self.invoke("changed", "scripts/dev", "README.md")
        self.assertEqual(result["exit"], 75)
        self.assertEqual(execute.call_count, 1)

    def test_median_budget_and_no_retries_after_failure(self):
        with patch.object(checks, "execute", side_effect=[(0, n, [], {}) for n in (30, 500, 35)]):
            result = self.invoke("--repeat", "3", "--budget-ms", "34", "unit")
        self.assertEqual((result["exit"], result["elapsed_ms"]), (3, 35))
        with patch.object(checks, "execute", return_value=(1, 3, ["failed"], {})) as execute:
            self.assertEqual(self.invoke("--repeat", "3", "unit")["exit"], 1)
        self.assertEqual(execute.call_count, 1)
        self.assertEqual(self.invoke("--repeat", "0", "db")["exit"], 2)

    def test_loop_excludes_full_contexts_and_migrations(self):
        for name in ("RewriteLifecycleTest", "OwnerModerationTest", "DatabaseUpgradeTest"):
            self.assertEqual(self.invoke("loop", name)["exit"], 2)

    def test_shared_jdbc_slice_and_loop(self):
        plan = self.invoke("changed", "--plan", "backend/src/test/java/app/howuliking/JdbcServiceFixture.java")
        self.assertEqual(plan["steps"], [["backend", *affected.JDBC]])
        self.assertEqual(plan["gates"], ["backend:verify"])
        self.assertEqual(checks.PRESETS["db"], [*checks.FAST, "backend", *affected.JDBC])
        for name in affected.JDBC:
            path = affected.BACKEND_TESTS / "app/howuliking" / (name + ".java")
            self.assertIn("extends JdbcServiceFixture", path.read_text())
            self.assertTrue(Path("backend/src/main/java/app/howuliking", name.removesuffix("Test") + ".java").is_file())
            with patch.dict(os.environ, {"DOCKER_HOST": "remote"}), patch.object(checks, "execute") as execute:
                self.assertEqual(self.invoke("loop", name)["exit"], 2)
                execute.assert_not_called()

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
