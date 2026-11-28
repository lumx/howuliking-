"""Build public-source visual signal probes. Keep the JPEGs in the local study directory."""
import argparse
import hashlib
import json
import tempfile
from pathlib import Path

import requests
from PIL import Image, ImageOps
from requests.adapters import HTTPAdapter
from skimage import data
from urllib3.util.retry import Retry

NATURAL = ("astronaut", "camera", "chelsea", "clock", "coffee", "retina", "rocket")
SOURCES = Path(__file__).resolve().parents[1] / "fixtures" / "moderation-stock-image-sources.json"


def save(image, path, edge):
    resized = ImageOps.exif_transpose(image).convert("RGB")
    resized.thumbnail((edge, edge), Image.Resampling.LANCZOS)
    resized.save(path, quality=85)
    return hashlib.sha256(path.read_bytes()).hexdigest()


def prepare(root):
    inputs = root / "inputs"
    inputs.mkdir(parents=True, exist_ok=True)
    rows = []
    with requests.Session() as http:
        retries = Retry(total=3, backoff_factor=1, status_forcelist=[502, 503, 504], respect_retry_after_header=False)
        http.mount("https://", HTTPAdapter(max_retries=retries))
        http.headers["User-Agent"] = "howuliking/0.1 (private visual moderation benchmark)"
        for name in NATURAL:
            image = Image.fromarray(getattr(data, name)())
            rows.append(dict(id=name, expected="allow", sha256=save(image, inputs / f"{name}.jpg", 960)))
        for source in json.loads(SOURCES.read_text()):
            name = source["id"]
            target = inputs / f"{name}.jpg"
            if target.is_file() and hashlib.sha256(target.read_bytes()).hexdigest() == source["sha256"]:
                rows.append(source)
                continue
            with tempfile.TemporaryFile() as temp, http.get(source["url"], stream=True, timeout=30) as result:
                result.raise_for_status()
                source_hash = hashlib.sha1()
                for chunk in result.iter_content(65536):
                    source_hash.update(chunk)
                    temp.write(chunk)
                if source_hash.hexdigest() != source["source_sha1"]:
                    raise ValueError(f"Source checksum changed for {name}")
                temp.seek(0)
                with Image.open(temp) as image:
                    digest = save(image, target, 960)
                if digest != source["sha256"]:
                    raise ValueError(f"Prepared fixture differs for {name}. Check the Pillow version.")
            rows.append(source)
    for name in ("clock", "fresco-naples", "drill-fracture"):
        with Image.open(inputs / f"{name}.jpg") as image:
            save(image, inputs / f"{name}-thumb.jpg", 160)
    (root / "manifest.json").write_text(json.dumps(rows, indent=2) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    prepare(parser.parse_args().directory)
