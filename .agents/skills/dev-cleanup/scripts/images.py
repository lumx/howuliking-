"""Read-only local development image retention report."""
import argparse
from collections import defaultdict
from datetime import datetime
import json
import re
import subprocess


def query(engine, *args):
    prefix = (["docker", "--host=unix:///var/run/docker.sock"] if engine == "docker"
              else ["podman", "--remote=false"])
    return subprocess.check_output(prefix + list(args), text=True).splitlines()


def records(engine, kind, ids, fields):
    template = "\t".join("{{json ." + field + "}}" for field in fields)
    for i in range(0, len(ids), 40):
        chunk = ids[i:i+40]
        lines = query(engine, kind, "inspect", "--format", template, *chunk)
        if len(lines) != len(chunk):
            raise ValueError("Incomplete inspect results. Retry when the engine is idle.")
        for line in lines:
            yield tuple(map(json.loads, line.split("\t")))


def inventory(engine):
    ids = sorted(set(query(engine, "image", "ls", "--no-trunc", "--quiet")))
    images = {}
    for key, created, tags in records(engine, "image", ids, ["ID" if engine == "podman" else "Id", "Created", "RepoTags"]):
        images[key.removeprefix("sha256:")] = (
            datetime.fromisoformat(created.replace("Z", "+00:00")), tags or [])
    containers = query(engine, "ps", "-aq", "--no-trunc")
    used = {value.removeprefix("sha256:") for value, in
            records(engine, "container", containers, ["Image"])}
    return images, used


def report(images, used, keep, pins):
    groups = defaultdict(set)
    for key, (_, tags) in images.items():
        for tag in tags:
            repo = tag.rpartition(":")[0]
            if re.fullmatch(r"(localhost/howuliking-|workstation\.local/howuliking/)[a-z0-9._-]+", repo):
                groups[repo].add(key)
    for repo, keys in sorted(groups.items()):
        if len(keys) <= keep:
            continue
        ordered = sorted(keys, key=lambda k: images[k][0], reverse=True)
        cutoff = images[ordered[keep-1]][0]
        print(f"{repo}  {len(keys)} builds, keeping at least {keep}")
        for key in ordered[keep:]:
            created, tags = images[key]
            if created >= cutoff or key in used or len(tags) != 1 or tags[0] in pins:
                continue
            if re.search(r"(^|[/:._-])(latest|stable|beta|live|prod|release|rollback|candidate|rc|qualified|keep|pinned)([._-]|$)", tags[0]):
                continue
            print("  REVIEW", created.date(), tags[0], key)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("engine", choices=["docker", "podman"])
    parser.add_argument("--keep", type=int, default=5)
    parser.add_argument("--pin", action="append", default=[], help="exact repository:tag")
    args = parser.parse_args()
    if args.keep < 1:
        parser.error("--keep must be positive")
    report(*inventory(args.engine), args.keep, args.pin)
