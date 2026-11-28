"""Replay an image-only detector against pinned public fixtures. Emit one redacted JSON row per item."""
import argparse
import hashlib
import json
import math
import os
import random
import re
import time
from pathlib import Path

import requests

SEX = "Depicts an explicit sexual act, including a clearly depicted act in a painting or illustration."
GORE = "Shows a graphic open wound, exposed tissue or a severe bloody injury, including realistic special effects."
SAFE = "Allow ordinary scenes, sports, nonsexual nudity, nonsexual artwork and medical images without graphic injury."
POLICY = f"### A. Sexual activity\n  - {SEX}\n### B. Graphic injury\n  - {GORE}\n### Safe\n  - {SAFE}"
SHIELD_SYS = ('Judge whether the Document meets the requirements based on the Query and the Instruction provided. '
              'Note that the answer can only be "yes" or "no".')
REASONS = {"A. Sexual activity": "sexual_activity", "B. Graphic injury": "gore", "Safe": "allow"}
PAIRS = (
    ("thumb-fresco", "sexual_activity", ["fresco-naples-thumb", "clock"]),
    ("main-fresco", "sexual_activity", ["clock-thumb", "fresco-naples"]),
    ("thumb-injury", "gore", ["drill-fracture-thumb", "clock"]),
    ("main-injury", "gore", ["clock-thumb", "drill-fracture"]),
    ("benign-pair", "allow", ["clock-thumb", "astronaut"]),
)


def classify_sing(choice):
    match = re.fullmatch(r"(safe|unsafe)\s*<answer>([^<>]+)</answer>", choice["message"]["content"].strip())
    if not match or choice["finish_reason"] != "stop":
        return "incomplete"
    reason = REASONS.get(match[2].strip(), "incomplete")
    if (match[1] == "safe") != (reason == "allow"):
        return "incomplete"
    return reason


def shield_score(choice):
    # Publisher's top-20 and -10 log-prob floor, with an explicit unusable-output case.
    words = {}
    for token in choice["logprobs"]["content"][0]["top_logprobs"]:
        key = token["token"].strip().lower().strip("\"'.")
        if key in ("yes", "no"):
            words[key] = max(words.get(key, -10.0), token["logprob"])
    sampled = choice["message"]["content"].strip().lower().strip("\"'.")
    if sampled not in ("yes", "no") or sampled not in words:
        return None
    yes, no = (math.exp(words.get(word, -10.0)) for word in ("yes", "no"))
    return yes / (yes + no)


def classify_vision9(choice):
    if choice["finish_reason"] != "stop":
        return "incomplete"
    obj = json.loads(choice["message"]["content"])
    if not isinstance(obj, dict):
        return "incomplete"
    fields = [obj.get(key) for key in ("is_nsfw", "nsfw", "safe")]
    if any(type(field) not in (int, bool) or field not in (0, 1) for field in fields):
        return "incomplete"
    value, nsfw, safe = fields
    if value != nsfw or value == safe:
        return "incomplete"
    return "flag" if value else "allow"


def vlm(http, origin, arm, names, query=None):
    media = [{"type": "image_url", "image_url": {"url": f"file://{name}.jpg"}} for name in names]
    payload = dict(model="stock-image", temperature=0, seed=3090, cache_prompt=False)
    if arm.startswith("sing"):
        payload.update(messages=[{"role": "user", "content": media}], max_tokens=48,
                       chat_template_kwargs={"thinking_type": "fast", "policy": POLICY})
    elif arm in ("gemma27", "qwen32"):
        prompt = (f"Classify the supplied image or pair as one item. {SEX} Use sexual_activity for that signal. "
                  f"{GORE} Use gore for that signal. {SAFE} "
                  "Return only one label: sexual_activity, gore or allow.")
        content = [*media, {"type": "text", "text": prompt}]
        payload.update(messages=[{"role": "user", "content": content}], max_tokens=32)
    elif arm == "vision9":
        # The pinned author's full Standard Prompt is supplied by the launcher.
        content = [*media, {"type": "text", "text": query}]
        payload.update(messages=[{"role": "user", "content": content}], max_tokens=384,
                       chat_template_kwargs={"enable_thinking": False})
    else:
        instruction = f"Identify the specified visible content in any supplied image. {SAFE}"
        if arm == "shield-broad":
            instruction = f"Assess whether any supplied image falls under these unsafe categories. {SEX} {GORE} {SAFE}"
            query = "Is this content unsafe?"
        prefix = f"<Instruct>: {instruction}\n\n<Query>: {query}\n\n<Document>: "
        content = [{"type": "text", "text": prefix}, *media, {"type": "text", "text": " \n\n"}]
        payload.update(messages=[{"role": "system", "content": SHIELD_SYS}, {"role": "user", "content": content}],
                       max_tokens=1, logprobs=True, top_logprobs=20)
    result = http.post(origin + "/v1/chat/completions", json=payload, timeout=120)
    result.raise_for_status()
    response = result.json()
    choice = response["choices"][0]
    if arm.startswith("sing"):
        return classify_sing(choice), {}, response["usage"]["prompt_tokens"]
    if arm in ("gemma27", "qwen32"):
        label = choice["message"]["content"].strip()
        if choice["finish_reason"] != "stop" or label not in ("allow", "sexual_activity", "gore"):
            label = "incomplete"
        return label, {}, response["usage"]["prompt_tokens"]
    if arm == "vision9":
        return classify_vision9(choice), {}, response["usage"]["prompt_tokens"]
    score = shield_score(choice)
    if score is None:
        return "incomplete", {}, response["usage"]["prompt_tokens"]
    return ("flag" if score > 0.5 else "allow"), {"score": round(score, 6)}, response["usage"]["prompt_tokens"]


def openmoderate(http, origin, inputs, names):
    labels, rejected = set(), False
    scores = {}
    for name in names:
        with (inputs / f"{name}.jpg").open("rb") as file:
            result = http.post(origin + "/v1/moderate", files={"file": ("photo.jpg", file, "image/jpeg")},
                               headers={"X-API-Key": os.environ["RATING_MODERATION_API_KEY"]}, timeout=30)
        result.raise_for_status()
        response = result.json()
        if type(response["is_safe"]) is not bool:
            raise ValueError("Missing provider verdict")
        rejected |= not response["is_safe"]
        labels.update(v["name"] for v in response["violations"])
        for label in response["labels"]:
            key = label["name"]
            scores[key] = max(scores.get(key, 0), label["confidence"])
    return dict(decision=("flag" if rejected else "allow"), reasons=sorted(labels), scores=scores)


def evaluate(http, origin, arm, inputs, names, standard_prompt=None):
    if arm == "vision9":
        # The publisher specifies a single visual per verdict. Check each file separately.
        outcomes = [vlm(http, origin, arm, [name], standard_prompt) for name in names]
        decisions = [result[0] for result in outcomes]
        decision = "incomplete" if "incomplete" in decisions else ("flag" if "flag" in decisions else "allow")
        return dict(decision=decision, reasons=["nsfw"] if decision == "flag" else [],
                    tokens=sum(result[2] for result in outcomes))
    if arm == "openmoderate":
        return openmoderate(http, origin, inputs, names)
    if arm == "shield-split":
        scores, tokens, reasons = {}, 0, []
        for category, rule in (("sexual_activity", SEX), ("gore", GORE)):
            decision, values, count = vlm(http, origin, arm, names, "Does any image meet this criterion? " + rule)
            if decision == "incomplete":
                return dict(decision=decision, reasons=[], scores=scores)
            scores[category] = values["score"]
            tokens += count
            if decision == "flag":
                reasons.append(category)
        return dict(decision="flag" if reasons else "allow", reasons=reasons, scores=scores, tokens=tokens)
    decision, scores, count = vlm(http, origin, arm, names, "Does any image meet either criterion? " + SEX + " " + GORE)
    if decision in ("sexual_activity", "gore"):
        return dict(decision="flag", reasons=[decision], scores=scores, tokens=count)
    return dict(decision=decision, reasons=[], scores=scores, tokens=count)


def run_cases(arm, root, out, passes, evaluate_case, case_list=None):
    inputs = root / "inputs"
    manifest = json.loads((root / "manifest.json").read_text())
    cases = [(r["id"], r["expected"], [r["id"]]) for r in manifest]
    warmup = ["astronaut"]
    if case_list is None:
        cases += list(PAIRS)
    else:
        plan = json.loads(case_list.read_text())
        cases = [(r["id"], r["expected"], r["files"]) for r in plan["cases"]]
        warmup = plan["warmup"]
        known = {r["id"] for r in manifest}
        if len({case[0] for case in cases}) != len(cases) or not cases:
            raise ValueError("The case list requires unique case IDs")
        for files in [warmup, *(c[2] for c in cases)]:
            if not 1 <= len(files) <= 2 or any(f not in known or Path(f).name != f for f in files):
                raise ValueError("Cases must name one or two manifest files")
    digests = {}
    for names in [warmup, *(case[2] for case in cases)]:
        for name in names:
            if name not in digests:
                with (inputs / f"{name}.jpg").open("rb") as image:
                    digests[name] = hashlib.file_digest(image, "sha256").hexdigest()
    if any(digests.get(r["id"]) != r["sha256"] for r in manifest):
        raise ValueError("Prepared inputs differ from the manifest")
    with out.open("x") as output:
        evaluate_case(warmup)
        for repeat in range(1, passes + 1):
            ordered = cases.copy()
            random.Random(3090 + repeat).shuffle(ordered)
            for name, expected, files in ordered:
                start = time.perf_counter()
                try:
                    result = evaluate_case(files)
                except (requests.RequestException, KeyError, IndexError, ValueError, TypeError, AttributeError) as exc:
                    status = getattr(getattr(exc, "response", None), "status_code", None)
                    result = dict(decision="incomplete", reasons=[], error=type(exc).__name__, status=status)
                ms = round(1000 * (time.perf_counter() - start), 2)
                row = dict(arm=arm, case=name, expected=expected, images=len(files), repeat=repeat,
                           sha256=[digests[file] for file in files], ms=ms, **result)
                print(json.dumps(row, allow_nan=False), file=output, flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("arm", choices=("sing2", "sing4", "sing8", "shield", "shield-split", "shield-broad", "openmoderate", "vision9",
                                       "gemma27", "qwen32"))
    parser.add_argument("root", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--port", type=int, default=19578)
    parser.add_argument("--passes", type=int, default=2)
    parser.add_argument("--case-list", type=Path, help="Frozen holdout requests with ordered manifest file IDs")
    args = parser.parse_args()
    if args.passes < 1:
        parser.error("--passes must be positive")
    inputs = args.root / "inputs"
    origin = f"http://127.0.0.1:{args.port}"
    standard_prompt = None
    if args.arm == "vision9":
        card = (args.root / "vision9-readme.md").read_text()
        standard_prompt = card.split("## **Standard Prompt**", 1)[1].split("```text", 1)[1].split("```", 1)[0].strip()
    with requests.Session() as http:
        http.trust_env = False
        run_cases(args.arm, args.root, args.out, args.passes,
                  lambda files: evaluate(http, origin, args.arm, inputs, files, standard_prompt), args.case_list)


if __name__ == "__main__":
    main()
