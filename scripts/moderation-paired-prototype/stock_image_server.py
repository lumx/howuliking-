"""Fetch a pinned GGUF and replay one stock visual detector using local file references."""
import argparse
import socket
import subprocess
import sys
import time
from pathlib import Path

import requests
from huggingface_hub import hf_hub_download

HERE = Path(__file__).resolve().parent
SING_REVISIONS = {
    "sing2": "4098bfc0be387b546a77df963b619be798e3e383",
    "sing4": "4b31add0eff7a9d03876078935d4c6ad74f10533",
    "sing8": "297536324d7d3a58bc851730ab9388d5b8eaadc0",
}
SHIELD_REPO = "noctrex/Shieldstral-1.0-3B-GGUF"
VISION_REPO = "prithivMLmods/VisionGuardrail-9B-GGUF"
GENERALISTS = {
    "gemma27": ("google/gemma-3-27b-it-qat-q4_0-gguf", "17cf0f6ad611f1a57a1640daa57eb427d6e67ed6",
                "gemma-3-27b-it-q4_0.gguf", "mmproj-model-f16-27B.gguf"),
    "qwen32": ("Qwen/Qwen3-VL-32B-Instruct-GGUF", "e3e1fe0c76de7ee58ea65db420c643adfe2e457c",
               "Qwen3VL-32B-Instruct-Q4_K_M.gguf", "mmproj-Qwen3VL-32B-Instruct-F16.gguf"),
}


def download_files(arm, directory):
    template_args = []
    if arm in SING_REVISIONS:
        size = arm[-1] + "b"
        repo, revision = f"inclusionAI/SingGuard-{size}-GGUF", SING_REVISIONS[arm]
        model, projector = f"Sing-Guard-{size}-Q4_K_M.gguf", f"mmproj-Sing-Guard-{size}-F16.gguf"
        template = hf_hub_download("inclusionAI/SingGuard-2b", "chat_template.jinja",
                                   revision="401cda3fb88177750cb1ff995d45d787de234aa6")
        template_args = ["--chat-template-file", template]
    elif arm in GENERALISTS:
        repo, revision, model, projector = GENERALISTS[arm]
    elif arm == "vision9":
        repo, revision = VISION_REPO, "fd283f207b46745a42432b02291aaa5304370f41"
        model, projector = "VisionGuardrail-9B.Q4_K_M.gguf", "VisionGuardrail-9B.mmproj-bf16.gguf"
        card = Path(hf_hub_download(repo, "README.md", revision=revision))
        (directory / "vision9-readme.md").write_bytes(card.read_bytes())
    else:
        repo, revision = SHIELD_REPO, "c6baba9c3299630d7d6e3fdd40371683b5cb0e5c"
        model, projector = "Shieldstral-1.0-3B-Q4_K_M.gguf", "mmproj-F16.gguf"
    return [hf_hub_download(repo, filename, revision=revision) for filename in (model, projector)], template_args


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("arm", choices=[*SING_REVISIONS, *GENERALISTS, "shield", "shield-split", "shield-broad", "vision9"])
    cli.add_argument("root", type=Path, help="Directory from stock_image_corpus.py")
    cli.add_argument("out", type=Path, help="New JSONL file")
    cli.add_argument("--device", required=True, help="Accelerator from llama-server --list-devices, e.g. CUDA0 or MTL0")
    cli.add_argument("--port", type=int, default=19578)
    cli.add_argument("--passes", type=int, default=2)
    cli.add_argument("--case-list", type=Path, help="Frozen holdout requests for the replay")
    args = cli.parse_args()
    if args.out.exists() or not (args.root / "manifest.json").is_file() or args.passes < 1:
        cli.error("Provide a prepared corpus, new output file and at least one pass")
    url = f"http://127.0.0.1:{args.port}"
    # Refuse an occupied port before contacting another server or collecting mixed timings.
    with socket.socket() as check:
        check.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        check.bind(("127.0.0.1", args.port))
        check.listen(1)
    (model, projector), template = download_files(args.arm, args.root)
    command = ["llama-server", "-m", model, "--mmproj", projector, *template, "--alias", "stock-image",
               "-c", "4096", "-np", "1", "-ngl", "all", "-t", "4", "--device", args.device,
               "--no-cache-prompt", "--cache-ram", "0", "--media-path", str((args.root / "inputs").resolve()),
               "--host", "127.0.0.1", "--port", str(args.port)]
    with args.out.with_suffix(".server.log").open("x") as log:
        server = subprocess.Popen(command, stdout=log, stderr=log)
        try:
            with requests.Session() as http:
                http.trust_env = False
                for _ in range(120):
                    if server.poll() is not None:
                        raise RuntimeError("Model server exited. Check the server log.")
                    try:
                        if http.get(url + "/health", timeout=1).ok:
                            break
                    except (requests.ConnectionError, requests.Timeout):
                        pass
                    time.sleep(1)
                else:
                    raise TimeoutError("Model server did not become ready")
            replay = [sys.executable, str(HERE / "stock_image_replay.py"), args.arm, str(args.root),
                      str(args.out), "--port", str(args.port), "--passes", str(args.passes)]
            if args.case_list is not None:
                replay.extend(["--case-list", str(args.case_list)])
            subprocess.run(replay, check=True)
        finally:
            server.terminate()
            try:
                server.wait(timeout=20)
            except subprocess.TimeoutExpired:
                server.kill()
                server.wait()


if __name__ == "__main__":
    main()
