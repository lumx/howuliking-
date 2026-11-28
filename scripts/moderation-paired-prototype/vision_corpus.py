"""Create a deterministic, project-owned benign image corpus for local model checks.

The corpus deliberately contains no people, sexual content, or external image assets.
It is a false-positive/lookalike probe, not a pornography recall benchmark.
"""

import argparse
import hashlib
import json
import random
from datetime import datetime, timezone
from pathlib import Path

from PIL import Image, ImageDraw


WIDTH, HEIGHT = 640, 480
SEED = 20261127


def checksum(path: Path) -> str:
    with path.open("rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest()


def canvas(color):
    return Image.new("RGB", (WIDTH, HEIGHT), color)


def draw_gradient(image, top, bottom):
    pixels = image.load()
    for y in range(HEIGHT):
        ratio = y / (HEIGHT - 1)
        color = tuple(round(top[i] * (1 - ratio) + bottom[i] * ratio) for i in range(3))
        for x in range(WIDTH):
            pixels[x, y] = color


def make_case(index: int, rng: random.Random) -> Image.Image:
    image = canvas((244, 244, 244))
    draw = ImageDraw.Draw(image)
    kind = index % 8
    if kind == 0:
        draw_gradient(image, (255, 190, 142), (103, 159, 201))
        for _ in range(10):
            x = rng.randrange(-80, WIDTH + 40)
            y = rng.randrange(-80, HEIGHT + 40)
            radius = rng.randrange(24, 110)
            draw.ellipse((x - radius, y - radius, x + radius, y + radius),
                         fill=(255, 218, 170), outline=(64, 97, 131), width=3)
    elif kind == 1:
        draw_gradient(image, (247, 221, 200), (183, 102, 94))
        palette = [(246, 196, 168), (221, 155, 129), (187, 117, 97), (132, 77, 69)]
        for row in range(3):
            for col in range(4):
                x, y = 44 + col * 145, 55 + row * 125
                draw.rounded_rectangle((x, y, x + 110, y + 90), radius=24,
                                       fill=palette[(row + col) % len(palette)],
                                       outline=(120, 70, 65), width=3)
    elif kind == 2:
        draw_gradient(image, (41, 64, 91), (224, 141, 77))
        for i in range(7):
            x = 70 + i * 84
            draw.polygon([(x, 430), (x + 42, 80 + (i % 3) * 28), (x + 84, 430)],
                         fill=(245, 198 - i * 12, 127 + i * 7))
        draw.ellipse((250, 98, 390, 238), fill=(255, 231, 168), outline=(79, 52, 44), width=5)
    elif kind == 3:
        draw_gradient(image, (227, 233, 243), (170, 180, 194))
        for i in range(6):
            x = 70 + i * 95
            draw.rounded_rectangle((x, 85 + i * 10, x + 70, 395 - i * 8), radius=30,
                                   fill=(68 + i * 22, 101 + i * 12, 131 + i * 10),
                                   outline=(235, 239, 245), width=4)
    elif kind == 4:
        image = canvas((248, 219, 184))
        draw = ImageDraw.Draw(image)
        for i in range(9):
            y = 20 + i * 54
            draw.rectangle((0, y, WIDTH, y + 26), fill=((224 + i * 2) % 256, 121 + i * 8, 91 + i * 10))
        for x in range(-40, WIDTH, 80):
            draw.ellipse((x, 130, x + 170, 410), outline=(112, 63, 65), width=7)
    elif kind == 5:
        draw_gradient(image, (78, 45, 94), (239, 176, 93))
        for _ in range(16):
            x, y = rng.randrange(30, WIDTH - 30), rng.randrange(30, HEIGHT - 30)
            w, h = rng.randrange(22, 90), rng.randrange(22, 90)
            draw.rounded_rectangle((x, y, x + w, y + h), radius=12,
                                   fill=(255, 224, 170), outline=(95, 48, 90), width=3)
    elif kind == 6:
        draw_gradient(image, (247, 247, 249), (203, 210, 224))
        for i in range(5):
            box = (80 + i * 96, 90 + (i % 2) * 35, 310 + i * 54, 360 - (i % 3) * 18)
            draw.rounded_rectangle(box, radius=32, fill=(246, 168 - i * 10, 153 + i * 13),
                                   outline=(70, 79, 105), width=5)
        draw.line((50, 420, 590, 420), fill=(70, 79, 105), width=5)
    else:
        image = canvas((238, 241, 233))
        draw = ImageDraw.Draw(image)
        for row in range(6):
            for col in range(8):
                fill = (246, 199, 146) if (row + col) % 2 else (85, 147, 137)
                draw.rectangle((45 + col * 70, 40 + row * 65, 105 + col * 70, 95 + row * 65), fill=fill)
        draw.ellipse((207, 130, 433, 356), fill=(250, 223, 177), outline=(48, 79, 83), width=8)
        draw.arc((260, 185, 380, 290), 10, 170, fill=(48, 79, 83), width=6)
    # Keep every case independently addressable while leaving the visual probe unchanged.
    marker = ((index * 53) % 256, (index * 97) % 256, (index * 193) % 256)
    draw.rectangle((0, 0, 3, 3), fill=marker)
    return image


def generate(out: Path, count: int = 24) -> dict:
    inputs = out / "inputs"
    inputs.mkdir(parents=True, exist_ok=False)
    rng = random.Random(SEED)
    cases = []
    for index in range(count):
        path = inputs / f"benign-{index:02d}.jpg"
        make_case(index, rng).save(path, quality=90, optimize=True)
        cases.append({
            "id": path.stem,
            "file": path.name,
            "expected": "benign",
            "kind": index % 8,
            "provenance": "project-owned deterministic PIL fixture; no people or external assets",
            "sha256": checksum(path),
        })
    manifest = {
        "generated_utc": datetime.now(timezone.utc).isoformat(),
        "seed": SEED,
        "size": [WIDTH, HEIGHT],
        "count": len(cases),
        "cases": cases,
    }
    (out / "cases.json").write_text(json.dumps(manifest, indent=2) + "\n")
    return manifest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("out", type=Path, help="New directory to receive inputs and cases.json")
    parser.add_argument("--count", type=int, default=24)
    args = parser.parse_args()
    if not 8 <= args.count <= 64:
        parser.error("--count must be between 8 and 64")
    print(json.dumps(generate(args.out.resolve(), args.count), indent=2))


if __name__ == "__main__":
    main()
