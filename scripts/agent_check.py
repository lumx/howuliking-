"""Bounded output for agent checks. No shell evaluation, raw log files or log tails."""
from collections import deque
import json
import os
from pathlib import Path
import re
import shutil
from statistics import median
import subprocess
import sys
import time
import tempfile
from contextlib import ExitStack
import signal

import affected

DEV = "./scripts/dev"
FAST = ["bash", "scripts/fast-check"]
PRESETS = {
    "runner": ["python3", "-B", "scripts/test-agent-check.py"],
    "unit": [*FAST, "backend", *affected.UNIT],
    "rewrite": [*FAST, "backend", *affected.REWRITE],
    "db": [*FAST, "backend", *affected.JDBC],
    "integration": [*FAST, "backend", *affected.JDBC, "DatabaseUpgradeTest"],
    "contract": [*FAST, "ui", "test/round-api.ui.test.ts"],
    "layout": [*FAST, "ui", "test/responsive-layout.ui.test.js", "test/demo-session.ui.test.js"],
    "desk": [DEV, "moderation:verify"],
    "docs": ["python3", "scripts/workstation-release-docs.py", "--check", "."],
    "types": ["pnpm", "typecheck"],
    "lint": ["pnpm", "--filter", "@howuliking/mobile", "lint"],
}
FOCUSED = ("node", "ui", "ios", "android", "ios-simulator", "backend")
GATES = ("check", "backend:verify", "moderation:verify", "mobile:verify", "release:check",
         "api:generate", "android:apk", "ios:release")
ANSI = re.compile(r"\x1b\[[0-9;?]*[ -/]*[@-~]")
LOCATION = re.compile(r"[\w./-]+\.(?:[cm]?[jt]sx?|java|py|kt|swift|ya?ml|md|sql)(?::\[?\d+(?:[:,]\d+)?\]?|\(\d+,\d+\))?")
ERROR = re.compile(r"\b(?:error|fatal|panic|failed|failure|fail|exception|denied|missing|invalid)\b|\b\w+(?:Error|Exception)\b|^✖", re.I)
PRIVATE = re.compile(r"@|://|bearer|password|credential|secret|\btoken\b|authorization|cookie|payload|\bbody\b|\bscore[s]?\b|\bphoto[s]?\b|\b[A-Za-z0-9_-]{48,}\b", re.I)
LIMIT = 8
ROOT = os.getcwd() + "/"
LEVEL = re.compile(r"\b(ERROR|FATAL|PANIC)\b")
REQUEST = re.compile(r"\brequestId=([a-fA-F0-9]{8}-(?:[a-fA-F0-9]{4}-){3}[a-fA-F0-9]{12})\b")


def service_errors(lines, follow):
    """Emit metadata only. Error messages may contain request data."""
    recent = deque(maxlen=LIMIT)
    for line in lines:
        prefix, sep, message = line.partition("|")
        service = prefix.strip() if sep else "compose"
        if not re.fullmatch(r"[a-z0-9_-]{1,64}", service):
            service = "compose"
        message = (message if sep else line).strip()
        if message.startswith("{"):
            try:
                event = json.loads(message)
            except ValueError:
                continue
            level = str(event.get("level", event.get("log.level", ""))).upper()
            request = REQUEST.fullmatch("requestId=" + str(event.get("requestId", "")))
        else:
            match = LEVEL.search(message[:120])
            if not match or re.search(r"\b(INFO|DEBUG|TRACE|WARN)\b", message[:match.start()]):
                continue
            level = match[1]
            request = REQUEST.search(message[:240])
        if LEVEL.fullmatch(level):
            metadata = f"{service} {level}" + (f" {request[0]}" if request else "")
            if follow:
                print(metadata, flush=True)
            else:
                recent.append(metadata)
    for metadata in recent:
        print(metadata)


def diagnostic(line):
    """Select error headings and source locations. Never echo test diffs or request data."""
    line = ANSI.sub("", line[:2048]).strip().replace(ROOT, "")
    if line.startswith(("[INFO]", "[DEBUG]", "[WARNING]", "PASS ", "✔", "✓")):
        return None
    if not line or PRIVATE.search(line) or "Tests run:" in line or "BUILD FAILURE" in line:
        return None
    if re.fullmatch(r"(?:Missing backend test class:|No active test matched|Specify each class once:|Missing UI test file:|Could not find) ['\w./#-]+", line):
        return line[:200]
    for reason in ("Set JAVA_HOME to a full JDK 25", "Another RAM-backed build is already running",
                   "Simulator relaunch requires macOS and Xcode", "No tests found", "CoreSimulator unavailable"):
        if line.startswith(reason):
            return reason
    if line.startswith(("[ERROR] ->", "[ERROR] Please refer", "[ERROR] Re-run", "[ERROR] For more",
                        "[ERROR] To see", "[ERROR] After correcting", "[ERROR] See ", "[ERROR] Failed to execute goal")):
        return None
    if line.startswith("Usage: ./scripts/dev fast"):
        return "Invalid arguments. Run ./scripts/dev fast --help"
    if re.match(r"^\S+\.md[: ]", line):
        return line.split()[0][:140]
    location = LOCATION.search(line)
    if location and (ERROR.search(line) or line.startswith(("at ", "File ", "location:"))):
        detail = re.search(r"error TS\d+|cannot find symbol|incompatible types|does not exist|syntax error|cannot be applied|cannot find module", line, re.I)
        return location[0][-150:] + (" " + detail[0] if detail else "")
    if match := re.search(r"\b[\w.$]+Test[.#][\w$]+(?::\d+)?|\b[\w.$]+(?:Exception|Error)\b", line):
        return match[0][:160]
    if match := re.match(r"(?:FAIL|ERROR): (test_\w+)", line):
        return match[1][:160]
    if match := re.search(r"\b(?:command not found|permission denied|no such file or directory|out of memory|connection refused|address already in use|release version \d+ not supported)\b", line, re.I):
        return match[0]
    return None


def record_summary(details, line):
    # Count per-class Surefire records once. Reactor totals repeat the same tests.
    match = re.match(r"^\[(?:INFO|ERROR|WARNING)\] Tests run: (\d+), Failures: (\d+), Errors: (\d+), Skipped: (\d+).* -- in ", line)
    if match:
        total, failures, errors, skipped = map(int, match.groups())
        failed = failures + errors
        for key, value in (("passed", total - failed - skipped), ("failed", failed), ("skipped", skipped)):
            details[key] = details.get(key, 0) + value


def private_build(root, stack, slot=Path("scripts/fast-check")):
    """Allow one bounded, offline Maven build alongside a busy workstation build."""
    import fcntl
    from fast_loop import build_inputs, snapshot

    lock = stack.enter_context(slot.open())
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        return None
    available = re.search(r"^MemAvailable:\s+(\d+) kB", Path("/proc/meminfo").read_text(), re.M)
    if not available or int(available[1]) < 12 * 1024 * 1024:
        return None
    inputs = snapshot([], sources_only=True)
    for path in build_inputs():
        dest = root / path
        dest.parent.mkdir(parents=True, exist_ok=True)
        if path.is_dir():
            shutil.copytree(path, dest)
        else:
            shutil.copy2(path, dest)
    return inputs


def execute(label, command, *, workspace=None):
    start = time.monotonic()
    evidence = {}
    details = {}
    env = dict(os.environ, NO_COLOR="1", PYTHONDONTWRITEBYTECODE="1")
    backend = command[:3] == [*FAST, "backend"]
    if backend:
        env["FAST_DB_TEMPLATES"] = "1" if affected.use_templates(command[3:]) else "0"
    java_gate = label in ("api:generate", "check", "backend:verify", "mobile:verify", "release:check")
    if java_gate and not env.get("JAVA_HOME") and not shutil.which("javac"):
        jdks = list((Path.home() / ".local/opt").glob("jdk-25*/bin/javac"))
        if len(jdks) == 1 and os.access(jdks[0], os.X_OK):
            env["JAVA_HOME"] = str(jdks[0].parents[1])

    def invoke(cwd=None):
        if cwd:
            details["private_build"] = True
        evidence.clear()
        failures = {}
        with subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, cwd=cwd,
                              text=True, errors="replace", env=env, start_new_session=True) as child:
            try:
                for line in child.stdout:
                    if backend and "Tests run:" in line:
                        record_summary(details, line)
                    # Expected exceptions in passing tests can fill the diagnostic budget
                    # before Surefire reports the actual failure. Keep its locations first.
                    if line.startswith("[ERROR]") and len(failures) < LIMIT:
                        match = re.match(r"^\[ERROR\]\s+(?:[\w$]+\.)*([\w$]+Test)\.[\w$]+:(\d+)\b", line)
                        if match:
                            failures[f"{match[1]}.java:{match[2]}"] = None
                    if len(evidence) < LIMIT and (item := diagnostic(line)):
                        evidence[item] = None
                if failures:
                    locations = list(failures | evidence)[:LIMIT]
                    evidence.clear()
                    evidence.update(dict.fromkeys(locations))
                return child.wait()
            except BaseException:
                if child.poll() is None:
                    try:
                        os.killpg(child.pid, signal.SIGTERM)
                        child.wait(timeout=8)
                    except subprocess.TimeoutExpired:
                        os.killpg(child.pid, signal.SIGKILL)
                    except ProcessLookupError:
                        pass
                raise

    try:
        env.pop("FAST_PRIVATE_BUILD", None)
        status = invoke()
        if (status == 75 and backend and sys.platform == "linux"
                and "Another RAM-backed build is already running" in evidence):
            from fast_loop import snapshot
            with ExitStack() as stack:
                root = workspace or Path(stack.enter_context(tempfile.TemporaryDirectory(prefix="fast-build-"))) / "build"
                inputs = private_build(root, stack)
                if inputs is not None:
                    env["FAST_PRIVATE_BUILD"] = str(root.resolve())
                    status = invoke(root)
                    if status == 0 and inputs != snapshot([], sources_only=True):
                        status, evidence = 2, {"Sources changed during private build. Rerun the check.": None}
    except OSError:
        status = 127
        evidence["Missing or inaccessible executable or build input"] = None
    code = status if status >= 0 else 128 - status
    return code, round((time.monotonic() - start) * 1000), list(evidence), details


def emit(result, machine):
    if machine:
        print(json.dumps(result, separators=(",", ":")), flush=True)
        return
    if "steps" in result:
        for step in result["steps"]:
            if step[0] == "syntax":
                print("Parse operator scripts:", len(step) - 1)
            else:
                print("fast", *step)
        if not result["steps"]:
            print("No focused checks selected.")
    if result.get("gates"):
        print("Still required:", ", ".join(result["gates"]))
    if result.get("unmapped"):
        print("Unmapped paths:", result["unmapped"], *result.get("review", []))
    if "elapsed_ms" in result:
        state = "FAIL" if result["exit"] else "PASS"
        summary = f"{state} {result['target']} {result['elapsed_ms'] / 1000:.2f}s"
        if "passed" in result:
            summary += f" passed={result['passed']} failed={result['failed']} skipped={result['skipped']}"
        if result.get("private_build"):
            summary += " private build"
        if "samples_ms" in result:
            summary += f" median of {len(result['samples_ms'])}"
        if result["exit"]:
            summary += f" exit={result['exit']}"
        print(summary, file=sys.stderr if result["exit"] else sys.stdout, flush=True)
    for item in result.get("errors", []):
        print(item, file=sys.stderr)


def suite_profile(start_ns):
    """Fingerprint current test identities without printing case names, parameters or logs."""
    import hashlib
    import xml.etree.ElementTree as ET

    cases, timings = [], []
    skipped = failed = 0
    for report in Path(".").glob("*/target/surefire-reports/TEST-*.xml"):
        if report.stat().st_mtime_ns < start_ns:
            continue
        suite = ET.parse(report).getroot()
        name = suite.attrib["name"].split(".")[-1]
        if not re.fullmatch(r"[\w$]+", name):
            name = "suite"
        timings.append((round(float(suite.attrib["time"]) * 1000), name))
        skipped += int(suite.attrib["skipped"])
        failed += int(suite.attrib["failures"]) + int(suite.attrib["errors"])
        for test in suite.findall("testcase"):
            cases.append((report.parts[0], test.attrib["classname"], test.attrib["name"]))
    if not cases:
        raise ValueError("No current test cases")
    digest = hashlib.sha256(json.dumps(sorted(cases)).encode()).hexdigest()
    return dict(suites=len(timings), passed=len(cases) - skipped - failed, failed=failed, skipped=skipped,
                inventory_sha256=digest, slowest=[dict(suite=name, elapsed_ms=ms)
                                                  for ms, name in sorted(timings, reverse=True)[:LIMIT]])


def run(label, command, *, ci=False, machine=False, repeat=1, budget=None):
    started = time.time_ns()
    samples = []
    for _ in range(repeat):
        code, elapsed, errors, details = execute(label, command)
        if code:
            break
        samples.append(elapsed)
    if ci and not code:
        # Log retrieval and the workflow conclusion are independent.
        if machine:
            emit(dict(target=label, exit=0, diagnostics=errors), True)
        else:
            print("\n".join(errors) or "No matching error locations. Check the job conclusion.")
        return 0
    if machine and not code and command == [DEV, "backend:verify"]:
        import xml.etree.ElementTree as ET
        try:
            details.update(suite_profile(started))
        except (ET.ParseError, OSError, KeyError, ValueError):
            code, errors = 2, ["Missing or unreadable current Surefire reports."]
    result = dict(target=label, exit=code, elapsed_ms=elapsed, **details)
    if code:
        result["errors"] = errors or ["No safe diagnostic matched. Inspect the failing check locally."]
    else:
        if repeat > 1:
            result.update(samples_ms=samples, elapsed_ms=median(samples))
        if budget is not None:
            result["budget_ms"] = budget
            if result["elapsed_ms"] > budget:
                result.update(exit=3, errors=[f"Timing regression above {budget} ms"])
    emit(result, machine)
    return result["exit"]


def changed(args, machine):
    preview = args[:1] == ["--plan"]
    paths = args[1:] if preview else args
    try:
        paths = paths or affected.changes()
        steps, gates, unmapped = affected.select(paths)
    except (ValueError, OSError, subprocess.CalledProcessError):
        emit(dict(exit=2, errors=["Cannot select changes. Check Git and repository-relative paths."]), machine)
        return 2
    result = dict(target="changed", files=len(set(paths)), gates=gates, unmapped=len(unmapped), exit=0)
    if preview:
        result["steps"] = steps
        result["review"] = [p for p in unmapped if re.fullmatch(r"[\w./-]+\.(?:sql|mjs|py|java|ts|sh)", p)
                            and not PRIVATE.search(p)][:LIMIT]
    elif not steps:
        result.update(exit=2, errors=["No focused checks selected."])
    else:
        start = time.monotonic()
        result["checks"] = []
        for label, *targets in steps:
            if label == "syntax":
                command = ["python3", "-B", "scripts/affected.py", *targets]
            else:
                command = PRESETS.get(label, [*FAST, label, *targets])
            code, elapsed, errors, details = execute(label, command)
            result["checks"].append(dict(target=label, elapsed_ms=elapsed, exit=code, **details))
            if code:
                result.update(exit=code, errors=[f"Failed check: {label}", *errors])
                break
        result["elapsed_ms"] = round((time.monotonic() - start) * 1000)
        if unmapped and not result["exit"]:
            result.update(exit=2, errors=["Some paths lack a focused check."])
    emit(result, machine)
    return result["exit"]


def main(args):
    if not args:
        return 2
    mode, *args = args
    if mode in ("errors", "logs"):
        service_errors(sys.stdin, mode == "logs")
        return 0
    machine = "--json" in args
    if machine:
        args.remove("--json")
    repeat, budget = 1, None
    try:
        while args and args[0] in ("--repeat", "--budget-ms"):
            flag = args.pop(0)
            value = int(args.pop(0))
            if flag == "--repeat":
                repeat = value
            else:
                budget = value
        if not 1 <= repeat <= 10 or (budget is not None and budget < 1):
            raise ValueError
    except (ValueError, IndexError):
        emit(dict(exit=2, errors=["Use 1–10 runs and a positive millisecond budget."]), machine)
        return 2
    target = args.pop(0) if args else ""
    benchmark = repeat != 1 or budget is not None
    if mode == "fast":
        if target == "loop" and not benchmark and len(args) == 1:
            from fast_loop import PAIRS, session
            if args[0] in PAIRS or args[0] in affected.JDBC:
                return session(args[0], execute, emit, machine)
        if target == "changed" and not benchmark:
            return changed(args, machine)
        if target in PRESETS and not args:
            return run(target, PRESETS[target], machine=machine, repeat=repeat, budget=budget)
        if target in FOCUSED and not (benchmark and target == "ios-simulator"):
            return run(target, [*FAST, target, *args], machine=machine, repeat=repeat, budget=budget)
        if target == "ci" and not benchmark and len(args) == 2 and all(x.isdecimal() for x in args):
            return run("ci", ["gh", "run", "view", args[0], "--attempt", args[1], "--log-failed"], ci=True, machine=machine)
        usage = "fast [--json] [--repeat N] [--budget-ms MS] " + "|".join([*PRESETS, *FOCUSED, "ci RUN ATTEMPT", "loop TestClass", "changed [--plan] [paths...]"])
    elif mode == "quiet":
        if target in GATES and not benchmark:
            return run(target, [DEV, target, *args], machine=machine)
        usage = "quiet [--json] " + "|".join(GATES)
    else:
        return 2
    status = 0 if target in ("-h", "--help") else 2
    emit(dict(exit=status, errors=[f"Usage: {DEV} {usage}"]), machine)
    return status


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))
    sys.exit(main(sys.argv[1:]))
