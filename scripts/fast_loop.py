"""One local, stdin-bound Java iteration session. No daemon, sockets or shared output."""
from contextlib import suppress
import os
from pathlib import Path
import re
import select
import signal
import shutil
import subprocess
import sys
import tempfile
import time
import xml.etree.ElementTree as ET

from affected import JDBC

PAIRS = {
    "SubmitBallotTest": "voting/SubmitBallot",
    "RoundMapperTest": "rounds/RoundMapper",
    "RoundAudienceSelectionTest": "rounds/Audience",
    "NemotronPolicyTest": "media/NemotronPolicy",
    "PreparedJpegTest": "media/PreparedJpeg",
    "RoundThumbnailTest": "media/RoundThumbnail",
    "SummaryPollerTest": "rounds/SummaryPoller",
    "MediaUploadsFingerprintTest": "media/MediaUploads",
    "RequestBodyLimitTest": "RequestBodyLimit",
}
JDBC_SUPPORT = ("BetaTestImages", "PostgresTemplates", "PostgresTestConfiguration")
MODULES = ("backend", "notification-events", "db-migrations", "privacy-jobs")


def build_inputs():
    """Only reactor sources and fixture inputs. Never copy target trees or local environment files."""
    return [Path("pom.xml"), *Path(".").glob("*/pom.xml"), *(Path(m, "src") for m in MODULES),
            Path("backend/openapi"), Path("backend/mvnw"), Path("backend/.mvn"), Path("scripts/fast-check"),
            Path("scripts/fixtures"), Path("scripts/analytics"), Path("scripts/restore-push-audience.sql"),
            Path("config/images"), Path("config/workstation/store-pages.json"), Path("config/workstation/moderation-worker.sql")]


def compiled_types(directory, names):
    for name in names:
        yield directory / (name + ".class")
        yield from directory.glob(name + "$*.class")


def snapshot(exclude, *, sources_only=False, jdbc=False):
    roots = [*build_inputs(), Path("scripts/FastLoop.java")]
    if not sources_only:
        roots.extend(Path(m, "target/classes") for m in MODULES)
        if jdbc:
            roots.extend(compiled_types(Path("backend/target/test-classes/app/howuliking"),
                                        (*JDBC_SUPPORT, "JdbcServiceFixture")))
    paths = (path for root in roots for path in (root.rglob("*") if root.is_dir() else [root]))
    stamps = {}
    for path in paths:
        if path not in exclude and path.is_file():
            stat = path.stat()
            stamps[path] = (stat.st_mtime_ns, stat.st_ctime_ns, stat.st_size)
    return stamps


def classpath(report, root):
    value = ET.parse(report).find("./properties/property[@name='surefire.test.class.path']").get("value")
    jars = [Path(p) for p in value.split(os.pathsep) if p.endswith(".jar")]
    engine = next(p for p in jars if p.name.startswith("junit-platform-engine-"))
    launcher = engine.parents[2] / "junit-platform-launcher" / engine.parent.name / engine.name.replace("-engine-", "-launcher-")
    if not launcher.is_file():
        raise ValueError("Missing JUnit launcher")
    classes = [Path(p) for p in value.split(os.pathsep) if p.endswith("/target/classes")]
    if not classes or classes[0] != (root / "backend/target/classes").resolve():
        raise ValueError("Unexpected reactor classpath")
    return os.pathsep.join(map(str, [*jars, launcher])), classes


def worker_result(response):
    """Only accept the worker's bounded result format. Never forward arbitrary JVM output."""
    if re.fullmatch(r"compile \w+\.java:-?\d+ [\w.]+", response):
        return 1, response, {}
    match = re.fullmatch(r"(\d+) (\d+) (\d+) (.+)", response)
    if match:
        passed, failed, skipped = map(int, match.groups()[:3])
        counts = dict(passed=passed, failed=failed, skipped=skipped)
        message = match[4]
        if message == "pass" and passed and not failed and not skipped:
            return 0, None, counts
        if message == "restart: background thread retained the test class loader":
            return 2, message, counts
        if message in ("no-tests", "incomplete: skipped or aborted tests") or re.fullmatch(
                r"failed (?:test|\w+\.java:-?\d+) [\w$]*", message):
            return 1, message, counts
    return 2, "Invalid or missing Java loop result. Restart with Maven.", {}


def session(name, execute, emit, machine):
    def interrupted(*_):
        raise KeyboardInterrupt

    old = signal.signal(signal.SIGTERM, interrupted)
    try:
        with tempfile.TemporaryDirectory(prefix="fast-loop-") as tmp:
            return iterate(name, execute, emit, machine, Path(tmp))
    except KeyboardInterrupt:
        emit(dict(target=name, exit=130, errors=["Session interrupted."]), machine)
        return 130
    except OSError:
        emit(dict(target=name, exit=2, errors=["Cannot prepare the JDK or build inputs."]), machine)
        return 2
    finally:
        signal.signal(signal.SIGTERM, old)


def iterate(name, execute, emit, machine, tmp):
    def result(code, start, *errors, **counts):
        emit(dict(target=name, exit=code, elapsed_ms=round((time.monotonic() - start) * 1000), errors=errors, **counts), machine)
        return code

    start = time.monotonic()
    jdbc = name in JDBC
    if jdbc and (not sys.platform.startswith("linux") or not Path("/var/run/docker.sock").is_socket()
                 or any(key in os.environ for key in ("DOCKER_HOST", "DOCKER_CONTEXT", "TESTCONTAINERS_HOST_OVERRIDE",
                                                       "TESTCONTAINERS_RYUK_DISABLED", "DOCKER_CONFIG", "DOCKER_AUTH_CONFIG"))):
        return result(2, start, "JDBC loop requires local Linux Docker defaults and Ryuk. Use fast backend.")
    path = Path("app/howuliking", name.removesuffix("Test") if jdbc else PAIRS[name])
    relative, source = path.parent, path.name
    package = ".".join(relative.parts)
    files = [Path("backend/src/main/java", relative, source + ".java"),
             Path("backend/src/test/java", relative, name + ".java")]
    report = Path("backend/target/surefire-reports", f"TEST-{package}.{name}.xml")
    inputs = snapshot([], sources_only=True)
    previous = report.stat().st_mtime_ns if report.exists() else None
    private = tmp / "build"
    code, _, errors, details = execute(name, ["bash", "scripts/fast-check", "backend", name], workspace=private)
    root = private if private.exists() else Path.cwd()
    if root == private:
        report, previous = root / report, None
    if code:
        return result(code, start, *errors, **details)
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
        libraries, classes = classpath(report, root)
    except (OSError, ValueError, ET.ParseError, AttributeError, StopIteration):
        return result(2, start, "Cannot resolve the current JUnit classpath.")
    base = tmp / "classes"
    def dependencies():
        return snapshot(files, sources_only=root == private, jdbc=jdbc)

    baseline = dependencies()
    for directory in reversed(classes):
        shutil.copytree(directory, base, dirs_exist_ok=True)
    # A renamed or removed nested type must not fall through to old bytecode.
    for file in compiled_types(base / relative, [source]):
        file.unlink(missing_ok=True)
    env = os.environ.copy()
    options = []
    if jdbc:
        # Keep the container and seed outside the per-edit loader. Rebuild the Spring
        # configuration, service and test against a separate clone each time.
        support = tmp / "support"
        tests = root / "backend/target/test-classes" / relative
        (support / relative).mkdir(parents=True)
        for file in compiled_types(tests, JDBC_SUPPORT):
            shutil.copy2(file, support / relative)
        shutil.copy2(tests / "JdbcServiceFixture.class", base / relative)
        (base / relative / "migrations").rename(support / relative / "migrations")
        (base / "db").rename(support / "db")
        libraries += os.pathsep + str(support)
        config = tmp / "docker"
        config.mkdir()
        (config / "config.json").write_text("{}")
        env.update(DOCKER_CONFIG=str(config), HOWULIKING_FAST_POSTGRES="1")
        options = ["-Dtest.postgres.templates=true", "-Dtest.jdbc.loop=true", "-Dspring.main.banner-mode=off"]
    # All worker inputs now live in the session or the dependency cache.
    if root == private:
        shutil.rmtree(private)
    scratch = tmp / "scratch"
    scratch.mkdir()
    command = [java, f"-Djava.io.tmpdir={scratch}", "-XX:TieredStopAtLevel=1", "-XX:ActiveProcessorCount=2", "-Xmx512m",
               *options, "-cp", libraries, Path("scripts/FastLoop.java").resolve(), package + "." + name,
               *(p.resolve() for p in files), base]
    with subprocess.Popen(command, env=env, cwd="backend" if jdbc else None, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL, text=True) as worker:
        try:
            while True:
                if dependencies() != baseline:
                    return result(2, start, "Other source or build inputs changed. Restart the loop.")
                before = [p.read_bytes() for p in files]
                with tempfile.TemporaryDirectory(dir=tmp) as output:
                    worker.stdin.write(output + "\n")
                    worker.stdin.flush()
                    if not select.select([worker.stdout], [], [], 30)[0]:
                        return result(2, start, "Java loop timed out.")
                    response = worker.stdout.readline(512).strip()
                if dependencies() != baseline or before != [p.read_bytes() for p in files]:
                    return result(2, start, "Inputs changed during the test. Restart the loop.")
                code, error, counts = worker_result(response)
                if root == private:
                    counts["private_build"] = True
                result(code, start, *([error] if error else []), **counts)
                if code == 2:
                    return code
                line = sys.stdin.readline()
                if not line or line.strip() == "quit":
                    return code
                start = time.monotonic()
                if line.strip() not in ("", "run"):
                    return result(2, start, "Use run or quit.")
        except (OSError, EOFError):
            return result(2, start, "Java loop lost a source file or worker. Restart the loop.")
        finally:
            # EOF lets the JVM finish shutdown hooks before deleting the scratch directory.
            with suppress(BrokenPipeError):
                worker.stdin.close()
            try:
                worker.wait(timeout=6)
            except subprocess.TimeoutExpired:
                worker.terminate()
                with suppress(subprocess.TimeoutExpired):
                    worker.wait(timeout=3)
                if worker.poll() is None:
                    worker.kill()
