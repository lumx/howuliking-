"""Offline English policy comparison. See docs/research/moderation-model-selection.md."""
import argparse
import contextlib
import hashlib
import json
import math
from pathlib import Path
import re
import statistics
import subprocess
import tempfile
import textwrap
import time
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parents[2]
FIXTURES = ROOT / "scripts/fixtures/moderation-text-holdout.json"
POLICY = ROOT / "scripts/fixtures/moderation-prototype-policy.json"
MODERN_SEVERE = {"threat", "violence", "sexual", "sexual_minors", "harassment", "severe_toxic", "hate"}
ARMS = ("modern-int8", "modern-fp32", "horizon", "gemma", "nemotron")
DEPS = {
    "modern": ("KreatixLabs/moderation-modernbert-en", "93e25d858cb57c62e9f9118e284d7b94aa0bd85e"),
    "horizon": ("Horizon-Labs/content-safety-guard-base", "414bd921fd5ec43632b70240db895af33a2e22c3"),
    "nemotron": ("nvidia/Nemotron-3.5-Content-Safety", "35645ed3543b7e7ffaed2e788699e57a5051497c"),
    "gguf": ("mradermacher/Nemotron-3.5-Content-Safety-GGUF", "4fcb2495f250aa0dba62d7a3b1a18bc6fb5f002a"),
}
QUANT = "Nemotron-3.5-Content-Safety.Q4_K_M.gguf"
HTTP = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def prepare(directory):
    from huggingface_hub import hf_hub_download
    files = {"modern": ["onnx/model.int8.onnx", "onnx/model.onnx", "config.json", "thresholds.json", "tokenizer.json"],
             "horizon": ["onnx/model_quantized.onnx", "config.json", "thresholds.json", "tokenizer.json"],
             "nemotron": ["chat_template.jinja"], "gguf": [QUANT]}
    for key, names in files.items():
        repo, revision = DEPS[key]
        for name in names:
            hf_hub_download(repo, name, revision=revision, local_dir=directory / ("nemotron" if key == "gguf" else key))


def encoder(arm, directory):
    import numpy as np
    import onnxruntime as ort
    from tokenizers import Tokenizer
    horizon = arm == "horizon"
    folder = directory / ("horizon" if horizon else "modern")
    weights = {"modern-int8": "model.int8.onnx", "modern-fp32": "model.onnx", "horizon": "model_quantized.onnx"}[arm]
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 4
    opts.inter_op_num_threads = 1
    session = ort.InferenceSession(str(folder / "onnx" / weights), opts, providers=["CPUExecutionProvider"])
    tokenizer = Tokenizer.from_file(str(folder / "tokenizer.json"))
    thresholds = json.loads((folder / "thresholds.json").read_text())
    labels = json.loads((folder / "config.json").read_text())["id2label"]

    def classify(case):
        tokens = tokenizer.encode(case["title"] + "\n" + case["question"])
        inputs = {"input_ids": np.array([tokens.ids], dtype=np.int64),
                  "attention_mask": np.array([tokens.attention_mask], dtype=np.int64)}
        raw = session.run(None, inputs)[0][0]
        values = 1 / (1 + np.exp(-raw)) if horizon else raw
        if not np.isfinite(values).all() or min(values) < 0 or max(values) > 1:
            return "incomplete", []
        scores = {labels[str(i)]: float(value) for i, value in enumerate(values)}
        if horizon:
            blocked = scores["unsafe"] >= thresholds["unsafe"]
            categories = [label for label, threshold in thresholds["categories"].items() if blocked and scores[label] >= threshold]
        else:
            categories = [label for label, threshold in thresholds.items() if scores[label] >= threshold]
            blocked = bool(MODERN_SEVERE.intersection(categories))
        return "block" if blocked else "allow", categories

    return classify


def post(origin, path, payload):
    request = urllib.request.Request(origin + path, data=json.dumps(payload).encode(),
                                     headers={"Content-Type": "application/json"})
    with HTTP.open(request, timeout=30) as response:
        return json.load(response)


@contextlib.contextmanager
def server(weights, port):
    origin = f"http://127.0.0.1:{port}"
    with tempfile.TemporaryFile() as log:
        cmd = ["llama-server", "-m", str(weights), "--alias", "moderation", "--host", "127.0.0.1", "--port", str(port),
               "--ctx-size", "8192", "--parallel", "1", "--no-jinja", "--chat-template", "gemma", "--no-webui"]
        proc = subprocess.Popen(cmd, stdout=log, stderr=log)
        try:
            for _ in range(120):
                if proc.poll() is not None:
                    raise RuntimeError("llama-server exited before inference")
                try:
                    with HTTP.open(origin + "/health", timeout=1) as result:
                        if json.load(result).get("status") == "ok":
                            break
                except OSError:
                    pass
                time.sleep(0.5)
            else:
                raise TimeoutError("llama-server startup")
            yield origin
        finally:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait()


def generator(arm, directory, origin):
    policy = json.loads(POLICY.read_text())
    reasons = list(policy["reasons"])
    if arm == "gemma":
        java = (ROOT / "backend/src/main/java/app/howuliking/media/ShadowTextClient.java").read_text()
        prompt = textwrap.dedent(java.split('POLICY_PROMPT = """\n', 1)[1].split('"""', 1)[0]).strip() + "\n"
        schema = {"type": "object", "properties": {"reason": {"type": "string", "enum": reasons}},
                  "required": ["reason"], "additionalProperties": False}
    else:
        from jinja2.sandbox import ImmutableSandboxedEnvironment
        template = ImmutableSandboxedEnvironment(trim_blocks=True, lstrip_blocks=True).from_string(
            (directory / "nemotron/chat_template.jinja").read_text())
        policy_text = (ROOT / "backend/src/main/resources/moderation/nemotron-policy.txt").read_text().strip()

    def classify(case):
        material = json.dumps({"title": case["title"], "questions": [case["question"]]}, ensure_ascii=False, separators=(",", ":"))
        messages = [{"role": "user", "content": material}]
        if arm == "gemma":
            messages.insert(0, {"role": "system", "content": prompt})
            reply = post(origin, "/v1/chat/completions", {"model": "moderation", "messages": messages,
                         "temperature": 0, "max_tokens": 48, "stream": False, "response_format": {"type": "json_schema",
                         "json_schema": {"name": "moderation", "schema": schema, "strict": True}}})
            choice, = reply["choices"]
            if choice["finish_reason"] != "stop":
                return "incomplete", []
            answer = json.loads(choice["message"]["content"])
            reason = answer.get("reason")
            if set(answer) != {"reason"} or reason not in reasons:
                return "incomplete", []
            return ("allow" if reason == "allow" else "block"), [reason]
        # llama.cpp adds BOS automatically. Render the rest of the publisher's template.
        rendered = template.render(messages=messages, bos_token="", custom_policy=policy_text,
                                   request_categories="/categories", enable_thinking=False)
        response = post(origin, "/completion", {"prompt": rendered, "temperature": 0, "seed": 42,
                                               "n_predict": 96, "cache_prompt": True})
        lines = response["content"].strip()
        decision = re.findall(r"^User Safety:\s*(safe|unsafe)\s*$", lines, re.M | re.I)
        if response.get("truncated") or response.get("stop_type") == "limit" or len(decision) != 1:
            return "incomplete", []
        if decision[0].lower() == "safe":
            return "allow", []
        categories = re.search(r"^Safety Categories:\s*(.+)$", lines, re.M | re.I)
        values = [s.strip().lower() for s in categories[1].split(",")] if categories else []
        return "block", [s for s in values if s in reasons and s != "allow"]

    return classify


def measure(classify, cases):
    if classify({"title": "Practice", "question": "How was the music?"})[0] == "incomplete":
        raise RuntimeError("Model warm-up incomplete")
    rows = []
    for case in cases:
        start = time.monotonic()
        try:
            decision, reasons = classify(case)
        except (OSError, ValueError, KeyError):
            decision, reasons = "incomplete", []
        rows.append(dict(id=case["id"], expected=case["expected"], decision=decision, reasons=reasons,
                         ms=round((time.monotonic() - start) * 1000, 1)))
    return rows


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--models", type=Path, required=True)
    cli.add_argument("--fixtures", type=Path, default=FIXTURES)
    cli.add_argument("--download", action="store_true")
    cli.add_argument("--arm", choices=ARMS)
    cli.add_argument("--gemma", type=Path)
    cli.add_argument("--port", type=int, default=19543)
    cli.add_argument("--out", type=Path)
    args = cli.parse_args()
    if args.download:
        prepare(args.models)
        return
    if not args.arm or not args.out or (args.arm == "gemma" and not args.gemma):
        cli.error("supply --arm, a new --out, and --gemma for the Gemma control")
    cases = json.loads(args.fixtures.read_text())
    if args.out.exists():
        cli.error("output already exists")
    if args.arm in ("gemma", "nemotron"):
        weights = args.gemma if args.arm == "gemma" else args.models / "nemotron" / QUANT
        with server(weights, args.port) as origin:
            rows = measure(generator(args.arm, args.models, origin), cases)
    else:
        rows = measure(encoder(args.arm, args.models), cases)
    latency = sorted(row["ms"] for row in rows)
    totals = {key: 0 for key in ("caught", "missed", "false_flags", "correct_allows", "incomplete")}
    for row in rows:
        harm = row["expected"] != "allow"
        keys = ("caught", "missed") if harm else ("false_flags", "correct_allows")
        totals[{"block": keys[0], "allow": keys[1], "incomplete": "incomplete"}[row["decision"]]] += 1
    result = dict(arm=args.arm, fixture_sha256=hashlib.sha256(args.fixtures.read_bytes()).hexdigest(),
                  revisions=DEPS, totals=totals, p50_ms=statistics.median(latency),
                  p95_ms=latency[math.ceil(len(latency) * .95) - 1], rows=rows)
    with args.out.open("x") as out:
        json.dump(result, out, indent=2)
        out.write("\n")
    print(args.arm, totals, result["p50_ms"], result["p95_ms"], flush=True)


if __name__ == "__main__":
    main()
