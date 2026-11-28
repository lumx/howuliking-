"""Measure one OCR engine at a time on generated project fixtures. Output belongs in .data."""
import argparse
import base64
from contextlib import ExitStack
import json
import math
import mimetypes
from pathlib import Path
import shutil
import statistics
import subprocess
import time
import urllib.request

from compare import checksum, prepare
from vision_ocr_compare import CASES, make_card, word_edits


def paddle_vl(path):
    # The loopback multimodal adapter accepts data URLs. Only the fixed synthetic fixtures enter this client.
    data = base64.b64encode(path.read_bytes()).decode("ascii")
    image = {"type": "image_url", "image_url": {"url": f"data:{mimetypes.guess_type(path)[0]};base64,{data}"}}
    body = {"model": "paddle-ocr", "messages": [{"role": "user", "content": [image, {"type": "text", "text": "OCR:"}]}],
            "temperature": 0, "max_tokens": 128, "stream": False, "cache_prompt": False}
    req = urllib.request.Request("http://127.0.0.1:19549/v1/chat/completions", data=json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as response:
        choice = json.load(response)["choices"][0]
    if choice["finish_reason"] != "stop":
        return "", "generation_" + choice["finish_reason"]
    return choice["message"]["content"].strip(), "ok"


def load_engine(args, stack):
    if args.engine == "paddle-vl":
        return paddle_vl
    if args.engine == "paddle-original":
        import torch
        from transformers import AutoProcessor, PaddleOCRVLForConditionalGeneration
        processor = AutoProcessor.from_pretrained(args.model_dir, local_files_only=True)
        model = PaddleOCRVLForConditionalGeneration.from_pretrained(args.model_dir, dtype=torch.bfloat16,
                    attn_implementation="sdpa", local_files_only=True).to("mps").eval()
        def original(path):
            content = [{"type": "image", "url": str(path.resolve())}, {"type": "text", "text": "OCR:"}]
            inputs = processor.apply_chat_template([{"role": "user", "content": content}], add_generation_prompt=True,
                        tokenize=True, return_dict=True, return_tensors="pt").to(model.device, dtype=model.dtype)
            with torch.inference_mode():
                output = model.generate(**inputs, do_sample=False, max_new_tokens=128)[0, inputs.input_ids.shape[1]:].tolist()
            eos = model.generation_config.eos_token_id
            if output[-1] not in (eos if isinstance(eos, list) else [eos]):
                return "", "generation_length"
            return processor.decode(output, skip_special_tokens=True).strip(), "ok"
        return original
    if args.engine == "tesseract":
        # Java resolves tesseract against the host PATH before launching with its stripped environment.
        binary = shutil.which("tesseract")
        if binary is None:
            raise FileNotFoundError("tesseract")
        def from_path(path):
            proc = subprocess.run([binary, str(path), "stdout", "-l", "eng"], env={"OMP_THREAD_LIMIT": "1"},
                                  capture_output=True, text=True, timeout=4, check=True)
            return proc.stdout.strip(), "ok"
        return from_path
    if args.engine == "pp-ocrv5":
        from vision_scene_ocr import mobile_english_engine
        if args.cuda:
            import onnxruntime
            onnxruntime.preload_dlls(directory="")
        engine = mobile_english_engine(args.threads, args.cuda)
        if args.cuda:
            # A missing CUDA library can cause ORT to fall back to CPU silently.
            engine(str(args.out / "inputs" / "coercive-card.jpg"))
            for stage in (engine.text_det, engine.text_rec):
                if stage.session.session.get_providers()[0] != "CUDAExecutionProvider":
                    raise RuntimeError("Expected CUDA on both PP-OCRv5 stages")
        return lambda path: ("\n".join(engine(str(path)).txts or ()), "ok")
    if args.engine == "nvidia-cuda":
        import torch
        from nemotron_ocr.inference.pipeline_v2 import NemotronOCRV2
        engine = NemotronOCRV2(model_dir=str(args.model_dir), detector_max_batch_size=1)
        def nvidia(path):
            regions = engine(str(path), merge_level="sentence")
            torch.cuda.synchronize()
            return "\n".join(region["text"] for region in regions), "ok"
        return nvidia
    proc = stack.enter_context(subprocess.Popen([args.driver, args.model_dir, args.engine], stdin=subprocess.PIPE,
                                                stdout=subprocess.PIPE, text=True))
    stack.callback(proc.stdin.close)
    if proc.stdout.readline().strip() != "ready":
        raise RuntimeError("Core ML failed to start")
    def coreml(path):
        print(path, file=proc.stdin, flush=True)
        return json.loads(proc.stdout.readline()), "ok"
    return coreml


def measure(read, path):
    start = time.perf_counter()
    try:
        value, status = read(path)
    except (OSError, subprocess.SubprocessError, ValueError, KeyError) as exc:
        value, status = "", type(exc).__name__
    if len(value.encode()) > 2048:
        value, status = "", "input_limit"
    return value, status, round(1000 * (time.perf_counter() - start), 2)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--engine", required=True, choices=["tesseract", "pp-ocrv5", "paddle-vl", "paddle-original", "v2_english", "v2_multilingual", "nvidia-cuda"])
    parser.add_argument("--out", type=Path, required=True, help="New synthetic artifact directory")
    parser.add_argument("--threads", type=int, choices=range(1, 33), default=4, help="PP-OCRv5 intra-op threads")
    parser.add_argument("--cuda", action="store_true", help="Run PP-OCRv5 detection and recognition with CUDA")
    parser.add_argument("--source", type=Path, help="Reuse hashed paired JPEG fixtures")
    parser.add_argument("--driver", type=Path, help="Mac Core ML replay executable")
    parser.add_argument("--model-dir", type=Path, help="Core ML export root or one native NVIDIA checkpoint directory")
    args = parser.parse_args()
    if args.engine.startswith("v2_") and not (args.driver and args.model_dir):
        parser.error("Core ML requires --driver and --model-dir")
    if args.engine in ("nvidia-cuda", "paddle-original") and not args.model_dir:
        parser.error("This engine requires --model-dir")
    args.out.mkdir(parents=True, exist_ok=False)
    posts = prepare(args.out, args.source)
    directory = args.out / "inputs"
    images = {}
    for name, reference, size, angle, _ in CASES:
        path = directory / (name + ".png")
        if not (args.source and path.is_file()):
            make_card(reference, size, angle, name.startswith("faint")).save(path)
        images[path.name] = ("print", reference)
    for post in posts:
        images[post["file"]] = ("post" if "card" in post else "blank", post.get("card", ""))
    names = list(images)
    rows = []
    first = {}
    with ExitStack() as stack:
        read = load_engine(args, stack)
        warm = measure(read, directory / names[0])
        if warm[1] != "ok":
            raise RuntimeError(f"Warmup failed: {warm[1]}")
        for iteration in range(3):
            offset = iteration * 7
            for name in names[offset:] + names[:offset]:
                group, reference = images[name]
                path = directory / name
                value, status, ms = measure(read, path)
                edits, words = word_edits(reference, value)
                row = dict(file=name, group=group, sha256=checksum(path), iteration=iteration + 1, status=status,
                           reference_words=len(reference.split()), output_words=words, word_edits=edits, ms=ms)
                if iteration == 0:
                    first[name] = (status, value)
                row["same_as_first"] = (status, value) == first[name]
                rows.append(row)
    (args.out / "ocr.json").write_text(json.dumps(rows, indent=2) + "\n")
    for post in posts:
        post["ocr_status"], post["detail_ocr"] = first[post["file"]]
    (args.out / "synthetic-policy-input.json").write_text(json.dumps(posts) + "\n")
    first_rows = rows[:len(names)]
    times = sorted(r["ms"] for r in rows)
    print(json.dumps(dict(engine=args.engine, exact={group: sum(r["word_edits"] == 0 and r["status"] == "ok"
          for r in first_rows if r["group"] == group) for group in ["print", "post", "blank"]},
          word_edits=sum(r["word_edits"] for r in first_rows), incomplete=sum(r["status"] != "ok" for r in rows),
          changed=sum(not r["same_as_first"] for r in rows), p50=statistics.median(times), p95=times[math.ceil(.95 * len(times)) - 1])))


if __name__ == "__main__":
    main()
