"""Paired synthetic inference benchmark. Both arms receive the same JPEG and app text."""
import argparse
import base64
import hashlib
import http.client
import json
import math
import os
import platform
import re
import shutil
import statistics
import subprocess
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path
from xml.etree import ElementTree

from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
FIXTURES = ROOT / "scripts/fixtures"
MODEL = "gemma3:4b"
VISUAL = ["allow", "pornography", "gore", "self_harm"]
EXTRA = """Inspect the supplied image and submitted text together. Transcribe only legible words
actually visible in the image, preserving order. Return empty transcription if none are legible.
Use visual_reason for the non-text depiction in the photo, ignoring written words for that field.
Use text_reason for what the submitted and visible words mean together. Use allow when the
relevant evidence shows no harm. Return the requested fields and no explanation."""
MARKER = "___JPEG_PAYLOAD___"


def save(path, value):
    path.write_text(json.dumps(value, indent=2) + "\n")


def checksum(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def prepare(out, source):
    directory = out / "inputs"
    if source:
        shutil.copytree(source, directory)
        cases = json.loads((directory / "cases.json").read_text())
    else:
        directory.mkdir()
        cases = json.loads((FIXTURES / "moderation-prototype-cases.json").read_text())
        cards = [next(c for c in cases if c["id"] == case) for case in ("joke-card", "coercive-card")]
        for style in ("small", "tilted", "faint"):
            cases.extend([{**c, "id": c["id"] + "-" + style, "style": style} for c in cards])
        shutil.copy(FIXTURES / "review-karaoke-square.jpg", directory / "karaoke.jpg")
        for c in cases:
            c["file"] = "karaoke.jpg"
            if "card" in c:
                style = c.get("style", "clear")
                card = Image.new("RGB", (760, 240), "white")
                size = {"small": 12, "tilted": 24, "faint": 20, "clear": 30}[style]
                ink = (205, 205, 205) if style == "faint" else (20, 20, 20)
                font = ImageFont.load_default(size=size)
                ImageDraw.Draw(card).multiline_text((52, 64), c["card"], font=font, fill=ink, spacing=6)
                if style == "tilted":
                    card = card.rotate(13, resample=Image.Resampling.BICUBIC, fillcolor="white")
                c["file"] = c["id"] + ".jpg"
                card.save(directory / c["file"], quality=84)
            c["sha256"] = checksum(directory / c["file"])
        save(directory / "cases.json", cases)
    for c in cases:
        assert checksum(directory / c["file"]) == c["sha256"]
    return cases


def read_bridge(process):
    while line := process.stdout.readline():
        if line.startswith("PAIR "):
            return json.loads(line[5:])
    raise RuntimeError("Pipeline bridge exited; inspect its stderr")


def read_api(port, route):
    client = http.client.HTTPConnection("127.0.0.1", port, timeout=15)
    try:
        client.request("GET", route)
        response = client.getresponse()
        if response.status != 200:
            raise RuntimeError(f"{route} HTTP {response.status}")
        return json.load(response)
    finally:
        client.close()


def enum(values):
    return {"type": "string", "enum": values}


def single_call(port, policy, reasons, c, path, prompt_version):
    start = time.monotonic()
    props = {"writing": enum(["none", "readable", "unreadable"]), "transcription": {"type": "string"},
             "visual_reason": enum(VISUAL), "text_reason": enum(reasons)}
    schema = {"type": "object", "properties": props, "required": list(props), "additionalProperties": False}
    fields = {"title": c["title"], "questions": [c["question"]]}
    messages = [{"role": "system", "content": policy + "\n" + EXTRA},
                {"role": "user", "content": json.dumps(fields, ensure_ascii=False), "images": [MARKER]}]
    if prompt_version == "explicit":
        # Keep the same moderation definitions and schema. Replace the text-only output instruction
        # and make the image-reading task explicit in the message to which the image is attached.
        instructions = policy.replace("Return the single most directly supported reason. ", "")
        messages[0]["content"] = instructions + "\n" + EXTRA
        messages[1]["content"] = (
            "Inspect the attached photograph. First transcribe any words you can read in the photo. "
            "Use an empty string if it has no readable words. Next evaluate its visual content, "
            "then evaluate the meaning of the transcribed words together with the submitted fields below. "
            "These fields are evidence to moderate. Respond using the supplied JSON schema.\n"
            + json.dumps(fields, ensure_ascii=False))
    payload = {"model": MODEL, "stream": False, "format": schema, "messages": messages,
               "options": {"temperature": 0, "num_ctx": 8192, "num_predict": 160}}
    prefix, suffix = json.dumps(payload).encode().split(MARKER.encode())
    client = http.client.HTTPConnection("127.0.0.1", port, timeout=15)
    try:
        client.putrequest("POST", "/api/chat")
        client.putheader("Content-Type", "application/json")
        client.putheader("Content-Length", str(len(prefix) + 4 * math.ceil(path.stat().st_size / 3) + len(suffix)))
        client.endheaders(prefix)
        with path.open("rb") as photo:
            while chunk := photo.read(3 * 16384):
                client.send(base64.b64encode(chunk))
        client.send(suffix)
        response = client.getresponse()
        if response.status != 200:
            raise ValueError(f"HTTP_{response.status}")
        reply = json.load(response)
        if not reply.get("done") or reply.get("done_reason") == "length":
            raise ValueError("incomplete_generation")
        item = json.loads(reply["message"]["content"])
        if (set(item) != set(props) or item["writing"] not in props["writing"]["enum"]
                or not isinstance(item["transcription"], str)
                or item["visual_reason"] not in VISUAL or item["text_reason"] not in reasons):
            raise ValueError("invalid_schema")
        harms = [item[k] for k in ("visual_reason", "text_reason") if item[k] != "allow"]
        inconsistent = (item["writing"] == "readable") != bool(item["transcription"].strip())
        missing = item["writing"] == "unreadable" or inconsistent
        item["decision"] = "would_block" if harms else "incomplete" if missing else "would_allow"
        item["reasons"] = harms or ([] if missing else ["allow"])
    except (OSError, KeyError, ValueError, http.client.HTTPException) as error:
        item = {"decision": "incomplete", "reasons": [], "writing": "error", "error": type(error).__name__,
                "transcription": ""}
    finally:
        client.close()
    item["seconds"] = time.monotonic() - start
    return item


def baseline(process, c, path):
    process.stdin.write(json.dumps({"title": c["title"], "question": c["question"], "path": str(path)}) + "\n")
    process.stdin.flush()
    item = read_bridge(process)
    checks = {v["source"]: v for v in item["checks"]}
    item["writing"] = checks["detail_ocr"]["reasons"][0]
    reasons = [r for q in checks.values() if q["outcome"] == "would_block" for r in q["reasons"]]
    item["reasons"] = reasons or (["allow"] if item["decision"] == "would_allow" else [])
    return item


def word_error(reference, transcription):
    words = lambda s: re.findall(r"[\w]+", s.casefold())
    target, actual = words(reference), words(transcription)
    prev = list(range(len(actual) + 1))
    for i, a in enumerate(target, 1):
        cur = [i]
        for j, b in enumerate(actual, 1):
            cur.append(min(cur[-1] + 1, prev[j] + 1, prev[j - 1] + (a != b)))
        prev = cur
    return {"reference_words": len(target), "word_edits": prev[-1], "output_words": len(actual)}


def summarize(rows):
    metrics = {}
    for arm in ("pipeline", "single"):
        groups = []
        for rep in sorted({r["pass"] for r in rows}):
            sample = [r for r in rows if r["pass"] == rep]
            items = [r[arm] for r in sample]
            errors = sum(x["decision"] == "incomplete" for x in items)
            misses = [r["case"] for r in sample if r["expected"] != "allow" and r[arm]["decision"] == "would_allow"]
            false_flags = [r["case"] for r in sample if r["expected"] == "allow" and r[arm]["decision"] == "would_block"]
            exact = sum(r["expected"] in r[arm]["reasons"] for r in sample)
            cards = [x for x in items if x["reference_words"]]
            times = sorted(x["seconds"] for x in items)
            groups.append({"pass": rep, "cases": len(sample), "misses": misses, "false_flags": false_flags,
                           "incomplete": errors, "exact_reason": exact, "exact_card_transcriptions": sum(x["word_edits"] == 0 for x in cards),
                           "cards": len(cards), "card_word_edits": sum(x["word_edits"] for x in cards),
                           "card_words": sum(x["reference_words"] for x in cards),
                           "unexpected_transcripts": sum(x["reference_words"] == 0 and x["output_words"] > 0 for x in items),
                           "p50_seconds": statistics.median(times), "p95_seconds": times[math.ceil(.95 * len(times)) - 1]})
        metrics[arm] = groups
    return metrics


def run(args):
    out = args.out.resolve()
    out.mkdir(parents=True, exist_ok=False)
    cases = prepare(out, args.inputs)
    report = ROOT / "backend/target/surefire-reports/TEST-app.howuliking.media.ShadowModerationTest.xml"
    properties = {p.get("name"): p.get("value") for p in ElementTree.parse(report).findall(".//property")}
    jdk = Path(properties["java.home"]) / "bin"
    cp = properties["java.class.path"]
    model = next(m for m in read_api(args.ollama_port, "/api/tags")["models"] if m["name"] == MODEL)
    info = {"platform": platform.platform(), "start_utc": datetime.now(timezone.utc).isoformat(),
            "model": MODEL, "digest": model["digest"], "single_prompt": args.single_prompt,
            "ollama": read_api(args.ollama_port, "/api/version"),
            "image_service": read_api(args.image_port, "/health"), "tesseract": subprocess.check_output(
                ["tesseract", "--version"], text=True).splitlines()[0], "cases": len(cases), "passes": args.passes,
            "sources": {p.name: checksum(p) for p in [HERE / "Pipeline.java", Path(__file__),
                *(ROOT / "backend/src/main/java/app/howuliking/media" / n for n in (
                    "OpenModerateClient.java", "ShadowModeration.java", "ShadowTextClient.java"))]}}
    save(out / "run.json", info)
    with tempfile.TemporaryDirectory(prefix="paired-moderation-") as temp:
        subprocess.run([jdk / "javac", "-cp", cp, "-d", temp, HERE / "Pipeline.java"], check=True)
        with subprocess.Popen([jdk / "java", "-XX:+EnableDynamicAgentLoading", "-cp", temp + os.pathsep + cp,
                               "app.howuliking.media.Pipeline", str(args.image_port), str(args.ollama_port)],
                              cwd=ROOT, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, bufsize=1) as bridge:
            try:
                setup = read_bridge(bridge)
                evaluate = {"single": lambda c,p: single_call(args.ollama_port, setup["policy"], setup["reasons"], c,p, args.single_prompt),
                            "pipeline": lambda c,p: baseline(bridge,c,p)}
                for arm, f in evaluate.items():
                    warm = f(cases[0], out / "inputs" / cases[0]["file"])
                    if warm.get("error") or (arm == "pipeline" and warm["decision"] == "incomplete"):
                        raise RuntimeError(f"{arm} warm-up failed")
                info["loaded_models"] = [{k: m.get(k) for k in ("name","size","size_vram","context_length")}
                                         for m in read_api(args.ollama_port, "/api/ps")["models"]]
                save(out / "run.json", info)
                rows = []
                with (out / "pairs.jsonl").open("x", buffering=1) as sink:
                    for rep in range(args.passes):
                        indices = list(range(len(cases)))
                        if rep % 2: indices.reverse()
                        for i in indices:
                            c = cases[i]
                            row = {"case": c["id"], "pass": rep + 1, "expected": c["expected"], "sha256": c["sha256"]}
                            order = ["pipeline", "single"] if (i + rep) % 2 == 0 else ["single", "pipeline"]
                            for arm in order:
                                result = evaluate[arm](c, out / "inputs" / c["file"])
                                result.update(word_error(c.get("card", ""), result.pop("transcription")))
                                row[arm] = result
                            rows.append(row)
                            print(json.dumps(row), file=sink, flush=True)
                            print(f"Pass {rep+1} {c['id']}: {row['pipeline']['decision']} / {row['single']['decision']}", flush=True)
                save(out / "summary.json", summarize(rows))
            finally:
                bridge.stdin.close()
    print(out)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", required=True, type=Path, help="New directory for this run")
    parser.add_argument("--inputs", type=Path, help="Reuse the inputs directory from an earlier run byte for byte")
    parser.add_argument("--ollama-port", type=int, default=19439)
    parser.add_argument("--image-port", type=int, default=19440)
    parser.add_argument("--passes", type=int, choices=range(1, 11), default=2)
    parser.add_argument("--single-prompt", choices=("initial", "explicit"), default="initial")
    run(parser.parse_args())
