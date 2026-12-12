import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile


def container_output(*arguments):
    return subprocess.check_output([*sys.argv[2:], *arguments], text=True)


def samples(names):
    if not names:
        return
    if sys.argv[2] == "docker":
        lines = container_output("stats", "--no-stream", "--format", "{{json .}}", *names)
        for line in lines.splitlines():
            row = json.loads(line)
            yield row["Name"], row["MemUsage"], row["CPUPerc"]
    else:
        for row in json.loads(container_output("stats", "--no-stream", "--format=json", *names)):
            yield row["name"], row["mem_usage"], row["cpu_percent"]


def bytes_from_display(value):
    match = re.fullmatch(r"([\d.]+)\s*(B|kB|MB|GB|TB|KiB|MiB|GiB|TiB)", value)
    base = 1024 if "i" in match[2] else 1000
    order = {"B": 0, "K": 1, "M": 2, "G": 3, "T": 4}[match[2][0].upper()]
    return float(match[1]) * base ** order


destination = Path(sys.argv[1])
project = os.environ.get("COMPOSE_PROJECT_NAME", "howuliking")
containers = container_output(
    "ps", "--filter", f"label=com.docker.compose.project={project}", "--format", "{{.Names}}"
).splitlines()
with tempfile.NamedTemporaryFile(mode="w", dir=destination, delete=False) as output:
    for name, memory, cpu in samples(containers):
        labels = f'container="{name}"'
        usage, limit = memory.split(" / ")
        print(f'rating_container_memory_bytes{{{labels}}} {bytes_from_display(usage):.0f}', file=output)
        print(f'rating_container_memory_limit_bytes{{{labels}}} {bytes_from_display(limit):.0f}', file=output)
        print(f'rating_container_cpu_cores{{{labels}}} {float(cpu.rstrip("%")) / 100}', file=output)
    os.chmod(output.name, 0o644)
os.replace(output.name, destination / "containers.prom")
