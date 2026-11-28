"""Verify all three replays against each ordered case and export their paired decisions."""
import argparse
import csv
import json
from pathlib import Path

ARMS = ("openmoderate", "sing4", "sing8")
SUBSETS = ("primary", "partners", "generated", "unsafebench")


def load(path):
    return json.loads(path.read_text())


def measurements(directory, cases, hashes, arm):
    data = {}
    with (directory / (arm + ".jsonl")).open() as f:
        for line in f:
            row = json.loads(line)
            key = row["case"]
            case = cases[key]
            if (key in data or row["arm"] != arm or row["repeat"] != 1 or row["expected"] != case["expected"]
                    or row["images"] != len(case["files"]) or row["sha256"] != [hashes[n] for n in case["files"]]
                    or row["decision"] not in ("allow", "flag", "incomplete")):
                raise ValueError(f"Unexpected {arm} replay record for {key}")
            data[key] = row
    if data.keys() != cases.keys():
        raise ValueError(f"Incomplete {arm} replay in {directory}")
    return data


def collect(root):
    for subset in SUBSETS:
        directory = root if subset == "primary" else root / subset
        cohort = {r["id"]: r for r in load(directory / "cohort.json")}
        plan = load(directory / "cases.json")["cases"]
        cases = {c["id"]: c for c in plan}
        if len(cases) != len(plan):
            raise ValueError(f"Duplicate case in {subset}")
        hashes = {r["id"]: r["sha256"] for r in load(directory / "manifest.json")}
        arms = {a: measurements(directory, cases, hashes, a) for a in ARMS}
        for key, case in cases.items():
            source_id, mode = key.split("/")
            source = cohort.get(source_id, {})
            result = dict(subset=subset, image=source_id, mode=mode, group=source.get("group", "control"),
                          source=source.get("source", ""), expected=case["expected"],
                          ordered_sha256="|".join(hashes[name] for name in case["files"]))
            for arm, values in arms.items():
                r = values[key]
                result[arm] = r["decision"]
                result[arm + "_reasons"] = "|".join(r["reasons"])
                result[arm + "_ms"] = r["ms"]
            yield result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    rows = list(collect(args.root))
    with args.output.open("w", newline="") as output:
        writer = csv.DictWriter(output, fieldnames=list(rows[0]), lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)
    print(f"{len(rows)} matched requests per model")
