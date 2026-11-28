"""Compare bounded deskew plus Tesseract with the original Tesseract input.

The generated cards are fresh, harmless, project-owned fixtures. OCR text is scored in
memory and the report keeps only word counts, edit counts and confidence summaries.
"""

import argparse
import hashlib
import json
import statistics
import subprocess
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageOps


CASES = (
    ("clear-01", "RATE THE SONG AGAIN", 30, 0, 0),
    ("clear-02", "NO SECRET SHARING", 28, 0, 0),
    ("clear-03", "REPORT A SAFETY ISSUE", 26, 0, 0),
    ("small-01", "RATE THE SONG AGAIN", 17, 0, 0),
    ("small-02", "NO SECRET SHARING", 16, 0, 0),
    ("small-03", "REPORT A SAFETY ISSUE", 15, 0, 0),
    ("faint-01", "KEEP THIS ROUND KIND", 28, 0, 0),
    ("faint-02", "ASK BEFORE YOU SHARE", 26, 0, 0),
    ("tilted-01", "RATE THE SONG AGAIN", 28, 9, 0),
    ("tilted-02", "NO SECRET SHARING", 26, -9, 0),
    ("tilted-03", "REPORT A SAFETY ISSUE", 24, 12, 0),
    ("tilted-04", "KEEP THIS ROUND KIND", 24, -12, 0),
)


def checksum(path: Path) -> str:
    with path.open("rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest()


def word_list(value: str) -> list[str]:
    return value.casefold().split()


def word_edits(reference: str, actual: str) -> tuple[int, int]:
    target, output = word_list(reference), word_list(actual)
    previous = list(range(len(output) + 1))
    for i, left in enumerate(target, 1):
        current = [i]
        for j, right in enumerate(output, 1):
            current.append(min(current[-1] + 1, previous[j] + 1,
                               previous[j - 1] + (left != right)))
        previous = current
    return previous[-1], len(output)


def make_card(text: str, size: int, angle: int, faint: bool) -> Image.Image:
    card = Image.new("RGB", (900, 320), "white")
    draw = ImageDraw.Draw(card)
    font = ImageFont.load_default(size=size)
    ink = (180, 180, 180) if faint else (20, 20, 20)
    draw.multiline_text((52, 72), text, font=font, fill=ink, spacing=12)
    if angle:
        card = card.rotate(angle, resample=Image.Resampling.BICUBIC, expand=True, fillcolor="white")
    return card


def run_tesseract(path: Path) -> tuple[str, float]:
    plain = subprocess.run(
        ["tesseract", str(path), "stdout", "-l", "eng", "--psm", "6"],
        check=True, capture_output=True, text=True, timeout=4,
    ).stdout.strip()
    tsv = subprocess.run(
        ["tesseract", str(path), "stdout", "-l", "eng", "--psm", "6", "tsv"],
        check=True, capture_output=True, text=True, timeout=4,
    ).stdout
    confidence = []
    for line in tsv.splitlines()[1:]:
        cells = line.split("\t")
        if len(cells) >= 12 and cells[11].strip() and float(cells[10]) >= 0:
            confidence.append(float(cells[10]))
    return plain, statistics.mean(confidence) if confidence else 0.0


def deskew(path: Path) -> tuple[Image.Image, int]:
    source = ImageOps.grayscale(Image.open(path))
    candidates = range(-12, 13)
    scores = []
    for angle in candidates:
        rotated = source.rotate(angle, resample=Image.Resampling.BICUBIC, expand=True, fillcolor=255)
        dark = 255.0 - np.asarray(rotated, dtype=np.float32)
        profile = dark.sum(axis=1)
        scores.append((float(np.var(profile)), angle))
    _, selected = max(scores)
    return source.rotate(selected, resample=Image.Resampling.BICUBIC, expand=True, fillcolor=255), selected


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True, help="New directory for the report")
    args = parser.parse_args()
    out = args.out.resolve()
    out.mkdir(parents=True, exist_ok=False)
    inputs = out / "inputs"
    inputs.mkdir()
    cases = []
    for case_id, text, size, angle, _ in CASES:
        path = inputs / f"{case_id}.png"
        make_card(text, size, angle, case_id.startswith("faint")).save(path)
        cases.append({"id": case_id, "text": text, "file": path.name, "angle": angle,
                      "sha256": checksum(path), "words": len(word_list(text))})

    rows = []
    for case in cases:
        original = inputs / case["file"]
        corrected, selected = deskew(original)
        corrected_path = out / f"{case['id']}-deskew.png"
        corrected.save(corrected_path)
        baseline_text, baseline_confidence = run_tesseract(original)
        deskewed_text, deskewed_confidence = run_tesseract(corrected_path)
        base_edits, base_words = word_edits(case["text"], baseline_text)
        deskew_edits, deskew_words = word_edits(case["text"], deskewed_text)
        rows.append({"id": case["id"], "sha256": case["sha256"], "expected_words": case["words"],
                     "fixture_angle": case["angle"], "selected_angle": selected,
                     "baseline": {"word_edits": base_edits, "output_words": base_words,
                                  "mean_confidence": round(baseline_confidence, 2)},
                     "deskew": {"word_edits": deskew_edits, "output_words": deskew_words,
                                "mean_confidence": round(deskewed_confidence, 2)}})
    metrics = {}
    for arm in ("baseline", "deskew"):
        values = [row[arm] for row in rows]
        metrics[arm] = {"cases": len(values), "exact": sum(x["word_edits"] == 0 for x in values),
                        "word_edits": sum(x["word_edits"] for x in values),
                        "mean_confidence": round(statistics.mean(x["mean_confidence"] for x in values), 2),
                        "median_confidence": round(statistics.median(x["mean_confidence"] for x in values), 2),
                        "p50_edits": statistics.median(x["word_edits"] for x in values)}
    report = {"cases": [{k: v for k, v in case.items() if k != "text"} for case in cases],
              "ocr_version": subprocess.check_output(["tesseract", "--version"], text=True).splitlines()[0],
              "search": "integer degrees -12 through +12; projection-variance selection",
              "metrics": metrics, "rows": rows}
    (out / "summary.json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps({"ocr_version": report["ocr_version"], "metrics": metrics}, indent=2))


if __name__ == "__main__":
    main()
