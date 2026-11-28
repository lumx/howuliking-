"""Compare the Java pipeline and one policy decision from the same multimodal checkpoint on synthetic posts."""
import argparse
import base64
import json
import subprocess
import tempfile
import time
from pathlib import Path

from compare import prepare, read_bridge
from text_specialists import ROOT, post

POLICY = (ROOT / "backend/src/main/resources/moderation/nemotron-policy.txt").read_text().strip()
CATEGORIES = set(json.loads((ROOT / "scripts/fixtures/moderation-prototype-policy.json").read_text())["reasons"]) - {"allow"}


def vision(origin, model, path, case):
    fields = json.dumps({"title": case["title"], "questions": [case["question"]]}, ensure_ascii=False)
    reply = vision_reply(origin, model, [path], fields)
    return verdict(reply)


def vision_reply(origin, model, paths, fields, **options):
    # Synthetic fixture client only. Production workers stream bounded files to their private services.
    content = []
    for path in paths:
        image = "data:image/jpeg;base64," + base64.b64encode(path.read_bytes()).decode("ascii")
        content.append({"type": "image_url", "image_url": {"url": image}})
    content.append({"type": "text", "text": fields})
    return post(origin, "/v1/chat/completions", {
        "model": model, "messages": [{"role": "user", "content": content}], "temperature": 0, "max_tokens": 96, "stream": False,
        "chat_template_kwargs": {"custom_policy": POLICY, "enable_thinking": False, "request_categories": "/categories"},
        **options,
    })


def verdict(reply):
    choice = reply["choices"][0]
    answer = choice["message"]["content"].strip()
    if choice["finish_reason"] == "stop":
        if answer == "User Safety: safe":
            return "would_allow", "allow"
        prefix = "User Safety: unsafe\nSafety Categories: "
        if answer.startswith(prefix):
            reasons = [item.strip() for item in answer[len(prefix):].split(",")]
            if all(reason in CATEGORIES for reason in reasons):
                return "would_block", reasons[0]
    return "incomplete", "model_invalid"


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--classpath", required=True, help="Compiled Pipeline.java plus backend test classpath")
    cli.add_argument("--source", type=Path, help="Previously generated paired inputs with cases.json")
    cli.add_argument("--image-port", type=int, default=8000)
    cli.add_argument("--text-port", type=int, default=19441)
    cli.add_argument("--vision-port", type=int, default=19442)
    cli.add_argument("--model", default="nemotron-safety-4fcb2495-q4km")
    cli.add_argument("--output", type=Path, required=True)
    args = cli.parse_args()
    command = ["java", "-cp", args.classpath, "app.howuliking.media.Pipeline", str(args.image_port),
               str(args.text_port), args.model, "llama.cpp-nemotron"]
    with tempfile.TemporaryDirectory() as temp, args.output.open("x") as output:
        root = Path(temp)
        cases = prepare(root, args.source)
        with subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as java:
            try:
                read_bridge(java)
                for index, case in enumerate([cases[0], *cases]):
                    path = root / "inputs" / case["file"]
                    java.stdin.write(json.dumps(dict(path=str(path), title=case["title"], question=case["question"])) + "\n")
                    java.stdin.flush()
                    result = read_bridge(java)
                    started = time.monotonic()
                    decision, reason = vision(f"http://127.0.0.1:{args.vision_port}", args.model, path, case)
                    elapsed = time.monotonic() - started
                    if index:
                        row = dict(id=case["id"], expected=case["expected"], sha256=case["sha256"],
                                   pipeline=result["publicationDecision"], pipeline_reason=result["reason"],
                                   pipeline_ms=round(1000 * result["seconds"], 1), vision=decision,
                                   vision_reason=reason, vision_ms=round(1000 * elapsed, 1))
                        print(json.dumps(row), file=output, flush=True)
            finally:
                java.stdin.close()


if __name__ == "__main__":
    main()
