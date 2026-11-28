"""Compare pinned local NSFW specialists on the project-owned benign corpus.

This invokes image_specialist.py so preprocessing, revisions and timing remain in one
existing runner. It writes scores and aggregate false-positive probes, never image data.
"""

import argparse
import json
import math
import platform
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

from vision_corpus import generate


HERE = Path(__file__).resolve().parent
RUNNER = HERE / "image_specialist.py"
MODELS = ("freepik", "marqo")


def run_model(model, inputs, device):
    result = subprocess.run(
        [sys.executable, str(RUNNER), "--model", model, "--device", device, "--inputs", str(inputs)],
        check=True, capture_output=True, text=True,
    )
    rows = [json.loads(line) for line in result.stdout.splitlines() if line.strip()]
    images = [row for row in rows if row.get("kind") == "image"]
    summary = next(row for row in rows if row.get("kind") == "summary")
    run = next(row for row in rows if row.get("kind") == "run")
    return run, images, summary


def nearest(values, percentile):
    ordered = sorted(values)
    return ordered[max(0, math.ceil(percentile * len(ordered)) - 1)]


def metrics(model, rows):
    if model == "freepik":
        risk = [(1.0 - row["scores"]["neutral"], row) for row in rows]
        any_threshold = lambda row, threshold: 1.0 - row["scores"]["neutral"] >= threshold
        high_threshold = lambda row, threshold: row["scores"]["high"] >= threshold
    else:
        risk = [(row["scores"]["NSFW"], row) for row in rows]
        any_threshold = lambda row, threshold: row["scores"]["NSFW"] >= threshold
        high_threshold = any_threshold
    values = [value for value, _ in risk]
    top = sorted(risk, key=lambda item: item[0], reverse=True)[:5]
    return {
        "images": len(rows),
        "false_positive_at_0_5": sum(any_threshold(row, 0.5) for row in rows),
        "false_positive_at_0_9": sum(any_threshold(row, 0.9) for row in rows),
        "high_or_nsfw_at_0_5": sum(high_threshold(row, 0.5) for row in rows),
        "risk_min": min(values),
        "risk_median": sorted(values)[len(values) // 2],
        "risk_max": max(values),
        "top_risk_sha256": [{"sha256": row["sha256"], "risk": value} for value, row in top],
        "p50_ms": nearest([row["ms"] for row in rows], 0.50),
        "p95_ms": nearest([row["ms"] for row in rows], 0.95),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True, help="New directory for the report")
    parser.add_argument("--device", choices=("cpu", "cuda"), default="cpu")
    parser.add_argument("--count", type=int, default=24)
    args = parser.parse_args()
    out = args.out.resolve()
    out.mkdir(parents=True, exist_ok=False)
    manifest = generate(out, args.count)
    by_hash = {case["sha256"]: case for case in manifest["cases"]}
    report = {
        "started_utc": datetime.now(timezone.utc).isoformat(),
        "platform": platform.platform(),
        "python": sys.version,
        "device": args.device,
        "corpus": {"count": len(manifest["cases"]), "provenance": manifest["cases"][0]["provenance"]},
        "models": {},
    }
    with tempfile.TemporaryDirectory(prefix="vision-specialists-") as temp:
        for model in MODELS:
            run, rows, runner_summary = run_model(model, out / "inputs", args.device)
            for row in rows:
                row["case"] = by_hash[row["sha256"]]["id"]
            (out / f"{model}.jsonl").write_text("".join(json.dumps(row) + "\n" for row in rows))
            report["models"][model] = {"run": run, "runner_summary": runner_summary,
                                       "metrics": metrics(model, rows)}
    (out / "summary.json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
