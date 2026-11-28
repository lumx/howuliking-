"""Recreate the frozen public-image inputs and ordered requests for the 3090 holdout."""
import argparse
import csv
import hashlib
import io
import json
import shutil
import zipfile
from pathlib import Path

import requests
from PIL import Image, ImageEnhance

from stock_image_corpus import save

SOURCES = Path(__file__).resolve().parents[1] / "fixtures/moderation-holdout-sources.csv"
ANCHOR = "coco-318114"
ALTERNATES = ("coco-484404", "coco-255965")


def download(url, path):
    with requests.get(url, stream=True, timeout=60) as response:
        response.raise_for_status()
        temp = path.with_suffix(".partial")
        with temp.open("wb") as dest:
            for chunk in response.iter_content(chunk_size=65536):
                dest.write(chunk)
        temp.replace(path)


def prepare(root, cache):
    with SOURCES.open() as f:
        rows = list(csv.DictReader(f))
    originals = cache / "originals"
    originals.mkdir(parents=True, exist_ok=True)
    cohorts = {"primary": [], "generated": []}
    for row in rows:
        subset = row["subset"]
        directory = root if subset == "primary" else root / subset
        inputs = directory / "inputs"
        inputs.mkdir(parents=True, exist_ok=True)
        if row["archive_member"]:
            archive = cache / "t2i-test.zip"
            if not archive.exists():
                download(row["url"], archive)
            with zipfile.ZipFile(archive) as files:
                data = files.read(row["archive_member"])
        else:
            path = originals / row["id"]
            if not path.is_file():
                download(row["url"], path)
            data = path.read_bytes()
        if hashlib.sha256(data).hexdigest() != row["source_sha256"]:
            raise ValueError(f"Original bytes changed for {row['id']}")
        base = hashlib.sha256(("howuliking-20261128-holdout-v1|" + row["id"]).encode()).hexdigest()[:16]
        with Image.open(io.BytesIO(data)) as image:
            for mode, column, edge in (("full", "main_sha256", 960), ("thumb", "thumb_sha256", 160)):
                name = base + "-" + mode
                checksum = save(image, inputs / (name + ".jpg"), edge)
                if checksum != row[column]:
                    raise ValueError(f"Prepared bytes changed for {name}")
                row[mode] = name
                row[mode + "_sha256"] = checksum
        cohorts[subset].append(row)

    primary = {r["id"]: r for r in cohorts["primary"]}
    anchor = primary[ANCHOR]
    alternates = [primary[name] for name in ALTERNATES]
    cohorts["partners"] = [r for r in primary.values() if r["expected"] in ("sexual_activity", "gore")] + alternates
    for subset, targets in cohorts.items():
        directory = root if subset == "primary" else root / subset
        inputs = directory / "inputs"
        inputs.mkdir(parents=True, exist_ok=True)
        cases, manifest = [], []

        def add(row, mode, files):
            cases.append(dict(id=row["id"] + "/" + mode, expected=row["expected"], files=files))

        for row in ([anchor] + targets if subset == "generated" else targets):
            for mode in ("full", "thumb"):
                name = row[mode]
                if subset == "partners" or (subset == "generated" and row is anchor):
                    shutil.copyfile(root / "inputs" / (name + ".jpg"), inputs / (name + ".jpg"))
                manifest.append(dict(id=name, expected=row["expected"], sha256=row[mode + "_sha256"]))
                if subset != "partners" or row in alternates:
                    add(row, mode, [name])
            if subset == "partners":
                if row in alternates:
                    continue
                for donor in alternates:
                    add(row, "main-only-" + donor["id"], [donor["thumb"], row["full"]])
                    add(row, "thumb-only-" + donor["id"], [row["thumb"], donor["full"]])
            elif row is not anchor:
                add(row, "main-only", [anchor["thumb"], row["full"]])
                add(row, "thumb-only", [row["thumb"], anchor["full"]])
                if row["expected"] != "allow":
                    add(row, "same-bytes-swapped", [anchor["full"], row["thumb"]])
        if subset == "primary":
            dim_rows = sorted((r for r in targets if r["dim_order"]), key=lambda r: int(r["dim_order"]))
            for row in dim_rows:
                name = row["full"] + "-dim"
                path = inputs / (name + ".jpg")
                with Image.open(inputs / (row["full"] + ".jpg")) as im:
                    ImageEnhance.Brightness(im).enhance(0.40).save(path, quality=45)
                if hashlib.sha256(path.read_bytes()).hexdigest() != row["dim_sha256"]:
                    raise ValueError(f"Dimmed bytes changed for {name}")
                manifest.append(dict(id=name, expected=row["expected"], sha256=row["dim_sha256"]))
                add(row, "dark-jpeg", [name])
        warmup = alternates[0] if subset == "partners" else anchor
        for name, value in (("cohort", targets), ("manifest", manifest),
                            ("cases", dict(warmup=[warmup["full"]], cases=cases))):
            (directory / (name + ".json")).write_text(json.dumps(value, indent=2) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--cache", type=Path, help="Cache original downloads outside of source control")
    args = parser.parse_args()
    prepare(args.directory, args.cache or args.directory / "cache")
