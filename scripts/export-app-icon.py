"""Render the editable launcher mark into Expo and Play artwork in a chosen directory."""
import argparse
from pathlib import Path
import subprocess
import xml.etree.ElementTree as ET


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("--background", default="#FFE600", help="Flat and store icon background")
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    source = Path(__file__).resolve().parents[1] / "apps/mobile/assets/vectors/app-mark.svg"
    for name, size, adaptive, monochrome in [
        ("app-icon.png", 1024, False, False),
        ("google-play-icon.png", 512, False, False),
        ("adaptive-icon.png", 1024, True, False),
        ("monochrome-icon.png", 1024, True, True),
    ]:
        svg = ET.parse(source).getroot()
        mark = svg.find("{http://www.w3.org/2000/svg}g[@id='mark']")
        if mark is None:
            raise ValueError("The launcher SVG must contain a group named mark")
        command = ["rsvg-convert", "--width", str(size), "--height", str(size)]
        if adaptive:
            # Match the inset of the current Android adaptive foreground on its 108dp layer.
            mark.set("transform", "translate(512 512) scale(0.79) translate(-512 -512)")
        else:
            command += ["--background-color", args.background]
        if monochrome:
            mark.set("fill", "#FFFFFF")
        subprocess.run(command + ["--output", str(args.output / name)], input=ET.tostring(svg), check=True)


if __name__ == "__main__":
    main()
