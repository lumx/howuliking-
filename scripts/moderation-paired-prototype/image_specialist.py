"""Score prepared fixture JPEGs locally with one pinned Hugging Face image classifier."""

import argparse
import json
import math
import statistics
import tempfile
import time
from pathlib import Path

import timm
import torch
from huggingface_hub import snapshot_download
from PIL import Image

from compare import checksum, prepare


MODELS = {
    "freepik": ("Freepik/nsfw_image_detector", "15b85477e4fd2000db76ae9aae0f89a72f95e2e3"),
    "marqo": ("Marqo/nsfw-image-detection-384", "0c26ec22111b83f106d72a55f611ec35962bcb65"),
}


def emit(kind, **fields):
    print(json.dumps({"kind": kind, **fields}, allow_nan=False), flush=True)


@torch.inference_mode()
def benchmark(args, images):
    repo, revision = MODELS[args.model]
    folder = snapshot_download(repo, revision=revision, allow_patterns=["config.json", "model.safetensors"])
    model = timm.create_model(f"local-dir:{folder}", pretrained=True).eval().to(args.device)
    transform = timm.data.create_transform(**timm.data.resolve_model_data_config(model), is_training=False)
    labels = model.pretrained_cfg["label_names"]
    cuda = args.device == "cuda"

    def score(path):
        with Image.open(path) as image:
            tensor = transform(image.convert("RGB")).unsqueeze(0).to(args.device)
        # Copying scores to the CPU waits for this image's CUDA work before stopping its timer.
        return model(tensor).softmax(dim=-1)[0].cpu().tolist()

    emit("run", model=repo, revision=revision, device=args.device, dtype="float32", batch=1,
         gpu=torch.cuda.get_device_name() if cuda else None, cuda_version=torch.version.cuda,
         torch_version=torch.__version__, timm_version=timm.__version__, cpu_threads=torch.get_num_threads())
    score(images[0])
    if cuda:
        torch.cuda.reset_peak_memory_stats()
    times = []
    for path in images:
        started = time.perf_counter()
        probabilities = score(path)
        ms = (time.perf_counter() - started) * 1000
        times.append(ms)
        emit("image", sha256=checksum(path), scores=dict(zip(labels, probabilities, strict=True)), ms=round(ms, 2))
    emit("summary", images=len(times), p50_ms=round(statistics.median(times), 2),
         p95_ms=round(sorted(times)[math.ceil(.95 * len(times)) - 1], 2),
         peak_torch_allocated_mib=round(torch.cuda.max_memory_allocated() / 2**20, 1) if cuda else None)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", choices=MODELS, required=True)
    parser.add_argument("--device", choices=["cpu", "cuda"], default="cuda")
    parser.add_argument("--inputs", type=Path, help="Directory of prepared fixture JPEGs (default: paired synthetic corpus)")
    args = parser.parse_args()
    if args.device == "cuda" and not torch.cuda.is_available():
        parser.error("CUDA is unavailable in this PyTorch environment. Use --device cpu for a CPU comparison.")
    torch.set_num_threads(4)
    torch.set_num_interop_threads(1)
    with tempfile.TemporaryDirectory(prefix="image-specialist-") as temp:
        inputs = args.inputs
        if inputs is None:
            prepare(Path(temp), None)
            inputs = Path(temp) / "inputs"
        images = sorted(p for p in inputs.iterdir() if p.is_file() and p.suffix.lower() in {".jpg", ".jpeg"})
        if not images:
            parser.error("The fixture directory contains no JPEGs.")
        benchmark(args, images)


if __name__ == "__main__":
    main()
