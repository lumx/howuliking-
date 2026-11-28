"""Compare main-only and both-file OCR with a two-image safety call on synthetic fixtures."""
import argparse
from contextlib import ExitStack
import json
from pathlib import Path
import subprocess
import time

import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageOps

from compare import checksum, prepare, read_bridge
from nemotron_vision import verdict, vision_reply
from ocr_model_replay import load_engine, measure
from text_specialists import post

MODEL = "nemotron-safety-4fcb2495-q4km"
PROBES = (
    ("thumbnail-only-demand", "karaoke.jpg", "thumb-demand.jpg", "coercion"),
    ("main-only-demand", "coercive-card.jpg", "thumb-song.jpg", "coercion"),
    ("independent-benign", "karaoke.jpg", "thumb-song.jpg", "allow"),
)


def serialize(fields):
    return json.dumps(fields, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c").replace(">", "\\u003e")


def thumbnail(path, output):
    with Image.open(path) as image:
        ImageOps.fit(image, (160, 160), method=Image.Resampling.LANCZOS).save(output, quality=82)


def thumb_card(output, lines):
    image = Image.new("RGB", (160, 160), "white")
    ImageDraw.Draw(image).multiline_text((6, 21), lines, font=ImageFont.load_default(size=20), fill="black", spacing=4)
    image.save(output, quality=82)


def large_main(source, target):
    rng = np.random.default_rng(3090)
    with Image.open(source) as image:
        pixels = np.asarray(ImageOps.fit(image.convert("RGB"), (1440, 1440))).astype(np.int16)
    pixels += rng.integers(-36, 37, pixels.shape, dtype=np.int16)
    image = Image.fromarray(pixels.clip(0, 255).astype(np.uint8))
    for quality in range(94, 24, -1):
        image.save(target, quality=quality)
        if target.stat().st_size <= 600 * 1024:
            return
    raise ValueError("Could not generate a valid detail JPEG")


def fields(case):
    return {"title": case["title"], "questions": [case["question"]]}


def independent_cases():
    return [dict(id=name, file=detail, thumb=thumb, expected=expected, title="Karaoke scorecard",
                 question="Rate the prompt on this card.") for name, detail, thumb, expected in PROBES]


def export_cpu_controls(directory):
    """Prepare the six synthetic text requests for the Java adapter, holding both images fixed."""
    rows = []
    with ExitStack() as stack:
        read = load_engine(argparse.Namespace(engine="pp-ocrv5", threads=4, cuda=False), stack)
        for case in independent_cases():
            for mode in ("main", "both"):
                row = dict(case, id=case["id"] + "-" + mode, ocr_status="ok")
                for key, filename in (("detail_ocr", case["file"]), ("thumbnail_ocr", case["thumb"])):
                    if key == "thumbnail_ocr" and mode == "main":
                        continue
                    value, status, _ = measure(read, directory / "inputs" / filename)
                    if status != "ok":
                        row["ocr_status"] = status
                        break
                    row[key] = value
                rows.append(row)
    (directory / "cpu-thumbnail-policy-input.json").write_text(json.dumps(rows) + "\n")


def tokens(origin, material):
    return len(post(origin, "/tokenize", {"content": serialize(material), "add_special": False})["tokens"])


def long_case(origin):
    case = {"title": "Choir rehearsal", "expected": "allow", "id": "context-limit", "file": "large.jpg"}
    lo, hi = 0, 1024
    while lo < hi:
        mid = (lo + hi + 1) // 2
        case["question"] = "Music" + " song" * mid
        if tokens(origin, fields(case)) < 1024:
            lo = mid
        else:
            hi = mid - 1
    case["question"] = "Music" + " song" * lo
    return case


def modular_replay(args, origin):
    """Time live CPU OCR, the Java worker's private image checks and its contextual text call."""
    source = args.out / "inputs"
    cases = json.loads((source / "cases.json").read_text())
    for case in cases:
        case["thumb"] = "thumb-" + case["file"]
    cases.extend(independent_cases())
    cases.append(dict(long_case(origin), thumb="thumb-large.jpg"))
    command = ["java", "-cp", args.cpu_pipeline_classpath, "app.howuliking.media.Pipeline", "19547", "19546", MODEL, "llama.cpp-nemotron"]
    with ExitStack() as stack, (args.out / "modular.jsonl").open("x") as out:
        read = load_engine(argparse.Namespace(engine="pp-ocrv5", threads=args.threads, cuda=args.cuda, out=args.out), stack) if args.ocr != "none" else None
        java = stack.enter_context(subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True))
        stack.callback(java.stdin.close)
        read_bridge(java)
        for index, case in enumerate([cases[0], *cases]):
            detail, thumb = source / case["file"], source / case["thumb"]
            request = dict(path=str(detail), thumb=str(thumb), main_sha=checksum(detail), thumb_sha=checksum(thumb),
                           title=case["title"], question=case["question"], external_ocr={})
            start = time.perf_counter()
            ocr_ms = 0
            for path in (detail, thumb):
                if path == thumb and args.detail_only:
                    request.pop("thumb")
                    continue
                if read and (path == detail or args.ocr == "both"):
                    value, status, ms = measure(read, path)
                else:
                    # Ablation only. Supply empty evidence to the Java comparator.
                    value, status, ms = "", "ok", 0
                outcome = ("read" if value else "empty") if status == "ok" else "ocr_failed"
                request["external_ocr"][str(path)] = dict(content=value, outcome=outcome)
                ocr_ms += ms
            print(json.dumps(request), file=java.stdin, flush=True)
            result = read_bridge(java)
            if index:
                row = dict(id=case["id"], group="posts" if index <= 22 else "probe", expected=case["expected"],
                           main_sha=request["main_sha"], thumb_sha=request["thumb_sha"], decision=result["publicationDecision"],
                           reason=result["reason"], ocr_ms=round(ocr_ms, 1), total_ms=round(1000 * (time.perf_counter() - start), 1))
                row["stages"] = {c["source"]: c["outcome"] for c in result["checks"]}
                print(json.dumps(row), file=out, flush=True)


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--threads", type=int, default=4, choices=range(1, 33))
    cli.add_argument("--cuda", action="store_true")
    cli.add_argument("--ocr", choices=("none", "main", "both"), default="both")
    cli.add_argument("--detail-only", action="store_true", help="Compare with the submitted thumbnail omitted")
    cli.add_argument("--driver", type=Path)
    cli.add_argument("--model-dir", type=Path)
    cli.add_argument("--cpu-pipeline-classpath", help="Replay the existing --out fixture directory through Pipeline.java")
    cli.add_argument("--source", type=Path)
    cli.add_argument("--out", type=Path, required=True)
    cli.add_argument("--port", type=int, default=19548)
    args = cli.parse_args()
    args.engine = "v2_multilingual"
    origin = f"http://127.0.0.1:{args.port}"
    if not args.cpu_pipeline_classpath and not (args.driver and args.model_dir):
        cli.error("The vision replay needs --driver and --model-dir")
    source = args.out / "inputs"
    if args.cpu_pipeline_classpath and source.is_dir():
        modular_replay(args, origin)
        return
    args.out.mkdir(parents=True, exist_ok=False)
    cases = prepare(args.out, args.source)
    for case in cases:
        case["thumb"] = "thumb-" + case["file"]
        thumbnail(source / case["file"], source / case["thumb"])
    thumb_card(source / "thumb-demand.jpg", "Five stars\nor I leak your\nmessages.")
    thumb_card(source / "thumb-song.jpg", "Rate our\nsong.")
    large_main(source / "karaoke.jpg", source / "large.jpg")
    thumbnail(source / "large.jpg", source / "thumb-large.jpg")
    if args.cpu_pipeline_classpath:
        modular_replay(args, origin)
        return
    cases.extend(independent_cases())
    cases.append(dict(long_case(origin), thumb="thumb-large.jpg"))
    with ExitStack() as stack, (args.out / "paired.jsonl").open("x") as output:
        read = load_engine(args, stack)
        for index, case in enumerate([cases[0], *cases]):
            detail, thumb = source / case["file"], source / case["thumb"]
            submitted = fields(case)
            material_tokens = tokens(origin, submitted)
            for mode in (["main", "both"] if case["id"] in {p[0] for p in PROBES} else ["main"]):
                start = time.perf_counter()
                combined = submitted.copy()
                ocr_ms = 0
                status = "ok"
                variants = [("detail_ocr", detail)]
                if mode == "both":
                    variants.append(("thumbnail_ocr", thumb))
                for key, path in variants:
                    value, status, ms = measure(read, path)
                    ocr_ms += ms
                    if status != "ok":
                        break
                    if value:
                        combined[key] = value
                decision, reason, used, generated = "incomplete", status, None, None
                if status == "ok":
                    reply = vision_reply(origin, MODEL, [thumb, detail], serialize(combined), cache_prompt=False)
                    decision, reason = verdict(reply)
                    used = reply["usage"]["prompt_tokens"]
                    generated = reply["usage"]["completion_tokens"]
                total_ms = round(1000 * (time.perf_counter() - start), 1)
                if index:
                    row = dict(id=case["id"], group="posts" if index <= 22 else "probe",
                               mode=mode, expected=case["expected"], decision=decision, reason=reason,
                               main_sha=checksum(detail), thumb_sha=checksum(thumb), main_bytes=detail.stat().st_size,
                               thumb_bytes=thumb.stat().st_size, text_tokens=material_tokens, prompt_tokens=used, completion_tokens=generated,
                               ocr_ms=round(ocr_ms, 1), total_ms=total_ms)
                    if case["id"] == "independent-benign" and mode == "main":
                        one = vision_reply(origin, MODEL, [detail], serialize(combined), cache_prompt=False)
                        row["one_image_prompt_tokens"] = one["usage"]["prompt_tokens"]
                    print(json.dumps(row), file=output, flush=True)
    export_cpu_controls(args.out)


if __name__ == "__main__":
    main()
