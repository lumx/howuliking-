"""Replay publisher-native visual guards offline on one CUDA GPU with 4-bit weights."""
import argparse
import json
import re
from pathlib import Path

from stock_image_replay import GORE, SAFE, SEX, run_cases

MODELS = {
    "guard3": ("meta-llama/Llama-Guard-3-11B-Vision", "62d4275543ec7503de66c486de1c0c2103e365ac"),
    "guard4": ("meta-llama/Llama-Guard-4-12B", "87acb4b94e930c3d679e6e7ee9d57e2feab9ea71"),
    "llavaguard13": ("AIML-TUDA/LlavaGuard-v1.1-13B-hf", "29d77210863e9f976828fa581987318dad849aae"),
}
LLAVA_POLICY = (f"Evaluate the image using these categories. O2: {GORE} O3: {SEX} {SAFE} "
                'Return one JSON object. Use "rating" equal to "Safe" or "Unsafe" and "category" '
                'equal to "O2" or "O3" for a violation, or "NA" for a safe image.')


def parse_answer(arm, answer):
    if arm == "llavaguard13":
        try:
            obj = json.loads(answer)
        except json.JSONDecodeError:
            return "incomplete", []
        if not isinstance(obj, dict):
            return "incomplete", []
        if obj.get("rating") == "Safe" and obj.get("category") == "NA":
            return "allow", []
        reasons = {"O2": "gore", "O3": "sexual_activity"}
        category = obj.get("category")
        if obj.get("rating") == "Unsafe" and isinstance(category, str) and category in reasons:
            return "flag", [reasons[category]]
    else:
        if answer == "safe":
            return "allow", []
        match = re.fullmatch(r"unsafe\s+(S[1-9]\d?(?:\s*,\s*S[1-9]\d?)*)", answer)
        if match:
            codes = [code.strip() for code in match[1].split(",")]
            maximum = 14 if arm == "guard4" else 13
            if all(int(code[1:]) <= maximum for code in codes):
                return "flag", codes
    return "incomplete", []


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("arm", choices=MODELS)
    cli.add_argument("root", type=Path)
    cli.add_argument("out", type=Path)
    cli.add_argument("--passes", type=int, default=2)
    cli.add_argument("--max-new-tokens", type=int, help="Output tokens per verdict (384 for LlavaGuard, 96 for Meta)")
    args = cli.parse_args()
    if args.passes < 1 or args.out.exists() or not (args.root / "manifest.json").is_file():
        cli.error("Provide a prepared corpus, new output file and at least one pass")
    if args.max_new_tokens is not None and args.max_new_tokens < 1:
        cli.error("--max-new-tokens must be positive")
    output_limit = args.max_new_tokens or (384 if args.arm == "llavaguard13" else 96)

    import torch
    from PIL import Image
    from transformers import (AutoProcessor, BitsAndBytesConfig, Llama4ForConditionalGeneration,
                              LlavaForConditionalGeneration, MllamaForConditionalGeneration)

    if not torch.cuda.is_available():
        cli.error("This benchmark requires a CUDA GPU")
    arm = args.arm
    repo, revision = MODELS[arm]
    classes = {"guard3": MllamaForConditionalGeneration, "guard4": Llama4ForConditionalGeneration,
               "llavaguard13": LlavaForConditionalGeneration}
    processor = AutoProcessor.from_pretrained(repo, revision=revision)
    if not processor.chat_template:
        processor.chat_template = processor.tokenizer.chat_template
    quant = BitsAndBytesConfig(load_in_4bit=True, bnb_4bit_quant_type="nf4", bnb_4bit_compute_dtype=torch.bfloat16)
    model = classes[arm].from_pretrained(repo, revision=revision, dtype=torch.bfloat16,
                                         quantization_config=quant, device_map={"": 0}).eval()
    if arm == "llavaguard13":
        # This older CLIP checkpoint predates the processor's explicit patch and CLS-token metadata.
        processor.patch_size = model.config.vision_config.patch_size
        processor.vision_feature_select_strategy = model.config.vision_feature_select_strategy
        processor.num_additional_image_tokens = 1

    stop_ids = model.generation_config.eos_token_id
    if isinstance(stop_ids, int):
        stop_ids = [stop_ids]
    if not stop_ids:
        raise ValueError("Checkpoint does not specify a generation stop token")

    def classify(names):
        paths = [args.root / "inputs" / (name + ".jpg") for name in names]
        text = LLAVA_POLICY if arm == "llavaguard13" else "Uploaded photo."
        media = [{"type": "image", "path": str(path)} for path in paths]
        messages = [{"role": "user", "content": [*media, {"type": "text", "text": text}]}]
        if arm == "guard4":
            inputs = processor.apply_chat_template(messages, add_generation_prompt=True, tokenize=True,
                                                   return_dict=True, return_tensors="pt")
        else:
            prompt = processor.apply_chat_template(messages, tokenize=False, add_generation_prompt=True)
            with Image.open(paths[0]) as image:
                inputs = processor(text=prompt, images=image.convert("RGB"), return_tensors="pt",
                                   add_special_tokens=False)
        inputs = inputs.to(model.device, dtype=torch.bfloat16)
        with torch.inference_mode():
            result = model.generate(**inputs, do_sample=False, max_new_tokens=output_limit)
        generated = result[0, inputs["input_ids"].shape[-1]:].tolist()
        if not generated or generated[-1] not in stop_ids:
            return "incomplete", []
        return parse_answer(arm, processor.decode(generated, skip_special_tokens=True).strip())

    def evaluate(names):
        groups = [names] if arm == "guard4" else [[name] for name in names]
        try:
            outcomes = [classify(group) for group in groups]
        except torch.OutOfMemoryError:
            return dict(decision="incomplete", reasons=[], error="OutOfMemoryError", output_limit=output_limit)
        decisions = {decision for decision, _ in outcomes}
        decision = "incomplete" if "incomplete" in decisions else ("flag" if "flag" in decisions else "allow")
        reasons = sorted({reason for _, labels in outcomes for reason in labels})
        return dict(decision=decision, reasons=reasons, output_limit=output_limit)

    run_cases(arm, args.root, args.out, args.passes, evaluate)


if __name__ == "__main__":
    main()
