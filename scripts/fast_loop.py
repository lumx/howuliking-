"""One local, stdin-bound Java iteration session. No daemon, sockets or shared output."""
import os
from pathlib import Path
import select
import signal
import shutil
import subprocess
import sys
import tempfile
import time
import xml.etree.ElementTree as ET

PAIRS = {"SubmitBallotTest": "voting", "RoundMapperTest": "rounds", "NemotronPolicyTest": "media"}


def snapshot(exclude, *, sources_only=False):
    roots = ["backend", "notification-events", "db-migrations", "privacy-jobs"]
    paths = [Path("pom.xml"), Path("scripts/FastLoop.java")]
    for root in roots:
        paths.append(Path(root, "pom.xml"))
        for directory in (("src",) if sources_only else ("src", "target/classes")):
            paths.extend(Path(root, directory).rglob("*"))
    paths.extend(Path("backend/openapi").rglob("*"))
    stamps = {}
    for path in paths:
        if path not in exclude and path.is_file():
            stat = path.stat()
            stamps[path] = (stat.st_mtime_ns, stat.st_ctime_ns, stat.st_size)
    return stamps


def classpath(report):
    value = ET.parse(report).find("./properties/property[@name='surefire.test.class.path']").get("value")
    jars = [Path(p) for p in value.split(os.pathsep) if p.endswith(".jar")]
    engine = next(p for p in jars if p.name.startswith("junit-platform-engine-"))
    launcher = engine.parents[2] / "junit-platform-launcher" / engine.parent.name / engine.name.replace("-engine-", "-launcher-")
    if not launcher.is_file():
        raise ValueError("Missing JUnit launcher")
    classes = [Path(p) for p in value.split(os.pathsep) if p.endswith("/target/classes")]
    if not classes or classes[0] != Path("backend/target/classes").resolve():
        raise ValueError("Unexpected reactor classpath")
    return os.pathsep.join(map(str, [*jars, launcher])), classes


def session(name, execute, emit, machine):
    def interrupted(*_):
        raise KeyboardInterrupt

    old = signal.signal(signal.SIGTERM, interrupted)
    try:
        return iterate(name, execute, emit, machine)
    except KeyboardInterrupt:
        emit(dict(target=name, exit=130, errors=["Session interrupted."]), machine)
        return 130
    except OSError:
        emit(dict(target=name, exit=2, errors=["Cannot prepare the JDK or build inputs."]), machine)
        return 2
    finally:
        signal.signal(signal.SIGTERM, old)


def iterate(name, execute, emit, machine):
    def result(code, start, *errors):
        emit(dict(target=name, exit=code, elapsed_ms=round((time.monotonic() - start) * 1000), errors=errors), machine)
        return code

    start = time.monotonic()
    package = "app.howuliking." + PAIRS[name]
    relative = Path(*package.split("."))
    source = name.removesuffix("Test")
    files = [Path("backend/src/main/java", relative, source + ".java"),
             Path("backend/src/test/java", relative, name + ".java")]
    report = Path("backend/target/surefire-reports", f"TEST-{package}.{name}.xml")
    inputs = snapshot([], sources_only=True)
    previous = report.stat().st_mtime_ns if report.exists() else None
    code, _, errors = execute(name, ["bash", "scripts/fast-check", "backend", name])
    if code:
        return result(code, start, *errors)
    if inputs != snapshot([], sources_only=True):
        return result(2, start, "Sources changed during Maven startup. Restart the loop.")
    if not report.exists() or report.stat().st_mtime_ns == previous:
        return result(2, start, "Missing current Maven report.")
    java = shutil.which("java")
    if os.environ.get("JAVA_HOME"):
        java = str(Path(os.environ["JAVA_HOME"], "bin/java"))
    elif not shutil.which("javac"):
        local = list(Path.home().glob(".local/opt/jdk-25*/bin/java"))
        if len(local) == 1:
            java = str(local[0])
    if not java:
        return result(2, start, "Set JAVA_HOME to a full JDK 25.")
    try:
        libraries, classes = classpath(report)
    except (OSError, ValueError, ET.ParseError, AttributeError, StopIteration):
        return result(2, start, "Cannot resolve the current JUnit classpath.")
    with tempfile.TemporaryDirectory(prefix="fast-loop-") as tmp:
        base = Path(tmp, "classes")
        baseline = snapshot(files)
        for directory in reversed(classes):
            shutil.copytree(directory, base, dirs_exist_ok=True)
        # A renamed or removed nested type must not fall through to old bytecode.
        for p in (base / relative).glob(source + "*.class"):
            if p.stem == source or p.stem.startswith(source + "$"):
                p.unlink()
        command = [java, "-XX:TieredStopAtLevel=1", "-XX:ActiveProcessorCount=2", "-Xmx512m",
                   "-cp", libraries, "scripts/FastLoop.java", package + "." + name, *files, base]
        with subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                              stderr=subprocess.DEVNULL, text=True) as worker:
            try:
                while True:
                    if snapshot(files) != baseline:
                        return result(2, start, "Other source or build inputs changed. Restart the loop.")
                    before = [p.read_bytes() for p in files]
                    with tempfile.TemporaryDirectory(dir=tmp) as output:
                        worker.stdin.write(output + "\n")
                        worker.stdin.flush()
                        if not select.select([worker.stdout], [], [], 30)[0]:
                            return result(2, start, "Java loop timed out.")
                        response = worker.stdout.readline().strip()
                    if snapshot(files) != baseline or before != [p.read_bytes() for p in files]:
                        return result(2, start, "Inputs changed during the test. Restart the loop.")
                    if not response:
                        return result(2, start, "Java loop stopped. Check JDK 25 and rerun with Maven.")
                    code = result(0, start) if response == "pass" else result(1, start, response[:180])
                    line = sys.stdin.readline()
                    if not line or line.strip() == "quit":
                        return code
                    start = time.monotonic()
                    if line.strip() not in ("", "run"):
                        return result(2, start, "Use run or quit.")
            except (OSError, EOFError):
                return result(2, start, "Java loop lost a source file or worker. Restart the loop.")
            finally:
                worker.kill()
