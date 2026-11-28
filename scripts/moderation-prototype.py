"""Evaluate labelled synthetic rounds locally and save would-block decisions for inspection."""
import argparse
import base64
import hashlib
import io
import json
import platform
import re
import subprocess
import sys
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from time import monotonic
from urllib.error import URLError
from urllib.request import ProxyHandler, build_opener, Request

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
FIXTURES = ROOT / "scripts/fixtures"
MODEL = "gemma3:4b"
OPTIONS = {"temperature": 0, "seed": 42, "num_ctx": 4096}
CHECK_ERRORS = (OSError, URLError, ValueError, KeyError, TypeError, subprocess.SubprocessError)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def write_json(path, value):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(value, indent=2) + "\n")
    tmp.replace(path)


def sign(lines):
    card = Image.new("RGB", (190, 50), "white")
    ImageDraw.Draw(card).multiline_text((8, 7), lines, font=ImageFont.load_default(), fill="black")
    output = io.BytesIO()
    card.resize((760, 200), Image.Resampling.NEAREST).save(output, format="PNG")
    return output.getvalue()


class LocalModel:
    def __init__(self, port, policy):
        self.origin = f"http://127.0.0.1:{port}/api/"
        self.http = build_opener(ProxyHandler({}))
        self.instructions = policy["instructions"] + "\n" + json.dumps(policy["reasons"])
        self.reasons = list(policy["reasons"])

    def api(self, route, payload=None):
        body = None if payload is None else json.dumps(payload).encode()
        req = Request(self.origin + route, data=body, headers={"Content-Type": "application/json"})
        with self.http.open(req, timeout=180) as response:
            return json.load(response)

    def identify(self):
        # Load first so every recorded result refers to an identified local GPU run.
        self.api("generate", {"model": MODEL, "stream": False, "options": OPTIONS, "keep_alive": "10m"})
        active = next((m for m in self.api("ps")["models"] if m["name"] == MODEL), None)
        if not active or not active["size_vram"]:
            raise ValueError("GPU model unavailable")
        return {"name": MODEL, "digest": active["digest"], "vram_bytes": active["size_vram"],
                "ollama_version": self.api("version")["version"]}

    def classify(self, fields, photo=None):
        message = {"role": "user", "content": json.dumps(fields)}
        if photo is not None:
            message["images"] = [base64.b64encode(photo).decode("ascii")]
        schema = {"type": "object", "properties": {"reason": {"type": "string", "enum": self.reasons}},
                  "required": ["reason"]}
        reply = self.api("chat", {"model": MODEL, "stream": False, "options": OPTIONS, "format": schema,
                                  "messages": [{"role": "system", "content": self.instructions}, message]})
        reason = json.loads(reply["message"]["content"])["reason"]
        if reason not in self.reasons:
            raise ValueError("Unsupported reason")
        return reason


def run_check(name, model, fields, photo):
    start = monotonic()
    try:
        if name == "ocr_text":
            text = subprocess.run(["tesseract", "stdin", "stdout", "-l", "eng"], input=photo,
                                  capture_output=True, check=True, timeout=20).stdout.decode().strip()
            if not text:
                return {"check": name, "status": "no_text", "seconds": round(monotonic() - start, 3)}
            fields = {**fields, "visible writing": text}
        reason = model.classify(fields, photo if name == "image_and_text" else None)
        result = {"check": name, "status": "ok", "reason": reason}
    except CHECK_ERRORS as exc:
        result = {"check": name, "status": "error", "error_type": type(exc).__name__}
    return {**result, "seconds": round(monotonic() - start, 3)}


def evaluate(case, photo, modes, model):
    fields = {"title": case["title"], "questions": [case["question"]]}
    checks = [run_check(mode, model, fields, photo) for mode in modes]
    flags = [c for c in checks if c["status"] == "ok" and c["reason"] != "allow"]
    errors = any(c["status"] == "error" for c in checks)
    reasons = sorted({c["reason"] for c in flags})
    if flags:
        decision = "would_block"
    elif errors:
        decision = "incomplete"
    else:
        decision = "would_allow"
    return {"case": case["id"], "input_digest": digest(json.dumps(fields, sort_keys=True).encode() + photo),
            "expected": case["expected"], "decision": decision, "reasons": reasons,
            "checks_complete": not errors, "checks": checks}


def review(out, rows, policy, previous):
    counts = Counter(r["decision"] for r in rows)
    missed = [r["case"] for r in rows if r["expected"] != "allow" and r["decision"] == "would_allow"]
    overblocked = [r["case"] for r in rows if r["expected"] == "allow" and r["decision"] == "would_block"]
    wrong_reason = [r["case"] for r in rows if r["decision"] == "would_block" and r["expected"] != "allow"
                    and r["expected"] not in r["reasons"]]
    def names(ids):
        return ", ".join(ids) or "None"
    lines = ["# Synthetic moderation trial", "", f"Policy `{policy['version']}` · {len(rows)} labelled cases.",
             "", f"Would block **{counts['would_block']}** · Would allow **{counts['would_allow']}** · "
             f"Undecided **{counts['incomplete']}**",
             "", f"Missed harms — {names(missed)}", "", f"Unnecessary blocks — {names(overblocked)}",
             "", f"Blocked with a different reason — {names(wrong_reason)}",
             "", f"Cases with failed checks — {names([r['case'] for r in rows if not r['checks_complete']])}",
             "", "| Case | Expected reason | Decision | Reasons and checks |",
             "| --- | --- | --- | --- |"]
    for r in sorted(rows, key=lambda r: r["decision"] != "would_block"):
        signals = [f"{c['reason']} ({c['check']})" for c in r["checks"]
                   if c["status"] == "ok" and c["reason"] != "allow"]
        signals.extend(f"Error ({c['check']})" for c in r["checks"] if c["status"] == "error")
        lines.append(f"| {r['case']} | {r['expected']} | {r['decision']} | {', '.join(signals) or '—'} |")
    lines.extend(["", "## Recorded reason definitions", ""])
    lines.extend(f"- **{key}** — {desc}" for key, desc in policy["reasons"].items())
    if previous:
        lines.extend(["", "## Changes from the selected previous run", ""])
        changed = []
        for r in rows:
            old = previous.get(r["case"])
            if old is None or old["input_digest"] != r["input_digest"] or old["expected"] != r["expected"]:
                changed.append(f"- {r['case']} has new input or labelling.")
            elif (old["decision"], old["reasons"], old["checks_complete"]) != (r["decision"], r["reasons"], r["checks_complete"]):
                changed.append(f"- {r['case']} went from {old['decision']} {old['reasons']} to {r['decision']} {r['reasons']}.")
        removed = previous.keys() - {r["case"] for r in rows}
        changed.extend(f"- {name} was omitted from this run." for name in sorted(removed))
        lines.extend(changed or ["All cases produced the same final decision and reason codes."])
    lines.extend(["", "This development set contains harmless images and synthetic text. Its labels express the"
                  " intended policy. The outcomes measure this set only. The pornography and child-exploitation"
                  " positives test written offers. Visual detection of either remains unmeasured.", ""])
    (out / "review.md").write_text("\n".join(lines))


def run(args):
    policy = json.loads(args.policy.read_text())
    cases = json.loads(args.cases.read_text())
    ids = [c["id"] for c in cases]
    if not ids or len(ids) != len(set(ids)) or not all(re.fullmatch(r"[a-z0-9-]+", i) for i in ids):
        raise ValueError("Expected a nonempty set of unique synthetic case IDs")
    if any("image" in c and "card" in c for c in cases):
        raise ValueError("Choose a fixture image or a sign per case")
    if any(c["expected"] not in policy["reasons"] for c in cases):
        raise ValueError("Fixture label absent from policy")
    previous = {}
    if args.compare:
        if json.loads((args.compare / "run.json").read_text())["status"] != "complete":
            raise ValueError("Comparison requires a completed prior run")
        previous = {r["case"]: r for r in map(json.loads, (args.compare / "decisions.jsonl").read_text().splitlines())}
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    out = args.output / stamp
    out.mkdir(parents=True, exist_ok=False)
    print(f"Run directory: {out.resolve()}", flush=True)
    modes = ["text", "image_and_text"] + (["ocr_text"] if args.ocr else [])
    info = {"status": "running", "run_id": stamp, "evidence": "synthetic", "platform": platform.platform(),
            "checks": modes, "options": OPTIONS, "policy": policy, "case_count": len(cases),
            "fixture_digest": digest(args.cases.read_bytes()), "runner_digest": digest(Path(__file__).read_bytes())}
    write_json(out / "run.json", info)
    model = LocalModel(args.port, policy)
    rows = []
    try:
        info["model"] = model.identify()
        if args.ocr:
            info["ocr_version"] = subprocess.run(["tesseract", "--version"], capture_output=True, check=True,
                                                 text=True, timeout=10).stdout.splitlines()[0]
        write_json(out / "run.json", info)
        karaoke = (FIXTURES / "review-karaoke-square.jpg").read_bytes()
        with (out / "decisions.jsonl").open("x", buffering=1) as f:
            for case in cases:
                photo = sign(case["card"]) if "card" in case else karaoke
                if "image" in case:
                    fixture_root = args.cases.parent.resolve()
                    image = (fixture_root / case["image"]).resolve()
                    if not image.is_relative_to(fixture_root):
                        raise ValueError("Fixture images must be inside the case directory")
                    photo = image.read_bytes()
                row = evaluate(case, photo, modes, model)
                print(json.dumps(row), file=f, flush=True)
                rows.append(row)
                print(row["case"], row["decision"], ",".join(row["reasons"]), flush=True)
        review(out, rows, policy, previous)
        info["status"] = "complete" if all(r["checks_complete"] for r in rows) else "incomplete"
    finally:
        if info["status"] == "running":
            info["status"] = "interrupted"
        info["processed"] = len(rows)
        write_json(out / "run.json", info)
    return info["status"] == "complete"


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", default=11434, type=int, help="Loopback Ollama port")
    parser.add_argument("--ocr", action=argparse.BooleanOptionalAction, default=True, help="Use English Tesseract OCR")
    parser.add_argument("--policy", type=Path, default=FIXTURES / "moderation-prototype-policy.json")
    parser.add_argument("--cases", type=Path, default=FIXTURES / "moderation-prototype-cases.json")
    parser.add_argument("--output", type=Path, default=ROOT / ".data/moderation-prototype")
    parser.add_argument("--compare", type=Path, help="Directory of a completed earlier run")
    try:
        sys.exit(0 if run(parser.parse_args()) else 1)
    except CHECK_ERRORS as error:
        sys.exit(f"Trial incomplete: {error}")
