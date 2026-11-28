"""Replay the labelled OCR cards with the PP-OCRv5 mobile text detector and English recognizer."""
import argparse
import json
from pathlib import Path
import statistics
import time

from rapidocr import LangRec, ModelType, OCRVersion, RapidOCR
from vision_ocr_compare import CASES, word_edits


def mobile_english_engine(threads=4, cuda=False):
    return RapidOCR(params={"Det.ocr_version": OCRVersion.PPOCRV5, "Det.model_type": ModelType.MOBILE,
                              "Rec.ocr_version": OCRVersion.PPOCRV5, "Rec.model_type": ModelType.MOBILE,
                              "Rec.lang_type": LangRec.EN, "Global.use_cls": False, "Global.log_level": "warning",
                              "EngineConfig.onnxruntime.intra_op_num_threads": threads,
                              "EngineConfig.onnxruntime.use_cuda": cuda,
                              "EngineConfig.onnxruntime.inter_op_num_threads": 1})


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--cards", type=Path, required=True, help="inputs directory produced by vision_ocr_compare.py")
    args = cli.parse_args()
    engine = mobile_english_engine()
    engine(str(args.cards / f"{CASES[0][0]}.png"))
    rows = []
    for case_id, reference, *_ in CASES:
        start = time.monotonic()
        result = engine(str(args.cards / f"{case_id}.png"))
        duration = round(1000 * (time.monotonic() - start), 1)
        edits, _ = word_edits(reference, " ".join(result.txts or ()))
        rows.append({"id": case_id, "word_edits": edits, "ms": duration})
    print(json.dumps({"exact": sum(r["word_edits"] == 0 for r in rows), "word_edits": sum(r["word_edits"] for r in rows),
                      "p50_ms": statistics.median(r["ms"] for r in rows), "rows": rows}))


if __name__ == "__main__":
    main()
