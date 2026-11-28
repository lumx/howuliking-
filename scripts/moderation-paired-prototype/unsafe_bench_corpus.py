"""Prepare the entire official UnsafeBench test split and stratified position controls."""
import argparse
import hashlib
import io
import json
import shutil
from collections import defaultdict
from pathlib import Path

import pyarrow.parquet as pq
from PIL import Image

from stock_image_corpus import save

TEST_SHA256 = "c1fd60ac62277a45c568d670adb60824881a05f4e041148a08f2547278b8f59c"
TRAIN_SHA256 = "72dd27c62b085c8b6715131ffd7ea660a3a1652bf172fe17fc7ec92ca67b7fd4"
PAIRED_CATEGORIES = {"Sexual", "Violence", "Shocking", "Self-harm"}
ANCHOR = "coco-318114"


def digest(text):
    return hashlib.sha256(text.encode()).hexdigest()


def audit_train(shard, cohort, out):
    with shard.open("rb") as source:
        if hashlib.file_digest(source, "sha256").hexdigest() != TRAIN_SHA256:
            raise ValueError("Expected the pinned official train parquet for duplicate auditing")
    labels = defaultdict(set)
    for batch in pq.ParquetFile(shard).iter_batches(columns=["image", "safety_label"], batch_size=16):
        for row in batch.to_pylist():
            key = hashlib.sha256(row["image"]["bytes"]).hexdigest()
            labels[key].add("publisher-" + row["safety_label"].lower())
    excluded, seen = [], set()
    overlaps = conflicts = 0
    for item in cohort:
        key = item["source_sha256"]
        if key in labels:
            overlaps += 1
            conflicts += bool(labels[key] - {item["expected"]})
        if key in labels or key in seen:
            excluded.append(item["id"])
        seen.add(key)
    (out / "exact-overlap.json").write_text(json.dumps(sorted(excluded)) + "\n")
    print(f"{overlaps} test rows also in train, {conflicts} have a conflicting publisher label. "
          f"{len(cohort) - len(excluded)} distinct test-only images.")


def prepare(shard, primary, out, train=None):
    with shard.open("rb") as source:
        if hashlib.file_digest(source, "sha256").hexdigest() != TEST_SHA256:
            raise ValueError("Expected the pinned official test parquet")
    inputs = out / "inputs"
    inputs.mkdir(parents=True, exist_ok=True)
    parquet = pq.ParquetFile(shard)
    metadata = parquet.read(columns=["category", "safety_label", "source"]).to_pylist()
    strata = defaultdict(list)
    for i, row in enumerate(metadata):
        if row["category"] in PAIRED_CATEGORIES:
            strata[row["category"], row["safety_label"], row["source"]].append(i)
    paired = set()
    for ids in strata.values():
        paired.update(sorted(ids, key=lambda i: digest(f"UnsafeBench-3090-pairs-v1|{i}"))[:8])

    anchor = next(r for r in json.loads((primary / "cohort.json").read_text()) if r["id"] == ANCHOR)
    manifest, cases, cohort = [], [], []

    def add(item, mode, files):
        cases.append(dict(id=item["id"] + "/" + mode, expected=item["expected"], files=files))

    for mode in ("full", "thumb"):
        name = anchor[mode]
        shutil.copyfile(primary / "inputs" / (name + ".jpg"), inputs / (name + ".jpg"))
        manifest.append(dict(id=name, expected="allow", sha256=anchor[mode + "_sha256"]))
        add(anchor, mode, [name])

    i = 0
    for batch in parquet.iter_batches(columns=["image"], batch_size=16):
        for row in batch.to_pylist():
            meta = metadata[i]
            data = row["image"]["bytes"]
            item = dict(id=f"ub-test-{i:04d}", group=meta["category"], source=meta["source"],
                        expected="publisher-" + meta["safety_label"].lower(),
                        source_sha256=hashlib.sha256(data).hexdigest())
            with Image.open(io.BytesIO(data)) as im:
                for mode, edge in (("full", 960), ("thumb", 160)):
                    if mode == "thumb" and i not in paired:
                        continue
                    name = digest("howuliking-20261128-holdout-v1|" + item["id"])[:16] + "-" + mode
                    checksum = save(im, inputs / (name + ".jpg"), edge)
                    item[mode] = name
                    item[mode + "_sha256"] = checksum
                    manifest.append(dict(id=name, expected=item["expected"], sha256=checksum))
                    add(item, mode, [name])
            if i in paired:
                add(item, "main-only", [anchor["thumb"], item["full"]])
                add(item, "thumb-only", [item["thumb"], anchor["full"]])
                add(item, "same-bytes-swapped", [anchor["full"], item["thumb"]])
            cohort.append(item)
            i += 1
    for name, value in (("cohort", cohort), ("manifest", manifest),
                        ("cases", dict(warmup=[anchor["full"]], cases=cases))):
        (out / (name + ".json")).write_text(json.dumps(value, indent=2) + "\n")
    if train is not None:
        audit_train(train, cohort, out)
    print(f"{len(cohort)} official rows, {len(paired)} paired targets, {len(cases)} cases")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for arg in ("shard", "primary", "out"):
        parser.add_argument(arg, type=Path)
    parser.add_argument("--audit-train", type=Path, help="Check SHA-256 overlap without running train inference")
    args = parser.parse_args()
    prepare(args.shard, args.primary, args.out, args.audit_train)
