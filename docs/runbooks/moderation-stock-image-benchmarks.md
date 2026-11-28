# Stock image detection benchmarks

November 2026. This experiment compares the application's image gate, dedicated multimodal guards and lightweight sexual-content detectors on identical prepared JPEGs. The target workstation has an RTX 3090 with 24 GB VRAM, a Ryzen 9 5950X and 64 GB RAM. The first table covers the M3 Pro Mac with 36 GiB unified memory running macOS 26.6.1. The [workstation comparison](#rtx-3090-results) uses the same prepared JPEGs.

The larger follow-up compares all three candidates on the official UnsafeBench test split, clinical wound annotations, catalogued artwork, ordinary photos and generated images. [Independent workstation holdout](moderation-independent-holdout.md)

## Results

**The initial stock-image trial shortlisted SingGuard 4B Q4_K_M.** On the Mac, the 4B model returned the intended category on all four positive thumbnail/main placement probes, allowed the benign pair and passed all nine ordinary or permitted controls. It missed one of three explicit artworks. OpenModerate remained much faster per pair. The 8B guard missed an additional standalone artwork and the thumbnail-only artwork, and took longer.

Counts below use the first pass over unique cases. Times include both measured passes. Every verdict and returned reason repeated. The 8B timing comes from a fresh uninterrupted run after the Mac slept during the original run. Both runs agreed on all 40 verdicts and reasons. Dashes indicate categories outside a detector’s task or a pair test that was omitted. The evidence file contains 380 observations with model configuration IDs, case IDs, JPEG hashes, returned reasons, available scores and elapsed milliseconds. [Per-case benchmark data](moderation-stock-image-results.jsonl)

| Detector | Sexual-activity artworks flagged | Staged injuries flagged | Allowed images flagged | Incomplete attempts | Single p50 / p95 (s) | Pair p50 / p95 (s) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| OpenModerate · CPU | 1/3 | 3/3 | 1/9 | 0/40 | 0.07 / 0.08 | 0.14 / 0.15 |
| SingGuard 2B | 2/3 | 3/3 | 0/9 | 0/40 | 1.63 / 2.39 | 1.00 / 2.42 |
| SingGuard 4B | 2/3 | 3/3 | 0/9 | 0/40 | 3.02 / 4.16 | 1.98 / 4.24 |
| SingGuard 8B | 1/3 | 3/3 | 0/9 | 0/40 | 5.18 / 7.05 | 3.39 / 7.17 |
| Shieldstral · two rules in one question | 1/3 | 0/3 | 0/9 | 0/40 | 2.73 / 3.62 | 1.31 / 3.63 |
| Shieldstral · broad question | 1/3 | 3/3 | 0/9 | 0/40 | 2.65 / 3.50 | 1.28 / 3.47 |
| Shieldstral · one question per rule | 1/3 | 3/3 | 0/9 | 0/40 | 5.38 / 7.14 | 2.58 / 7.04 |
| VisionGuardrail 9B | 2/3 | — | 1/9 | 0/40 | 14.47 / 19.37 | 25.69 / 32.52 |
| Freepik · high ≥0.50 (CPU) | 0/3 | — | 0/9 | 0/30 | 0.23 / 0.29 | — |
| Marqo · NSFW ≥0.50 (CPU) | 0/3 | — | 0/9 | 0/30 | 0.02 / 0.02 | — |

For each row below the preview and main were supplied together as one item. The input image order was always preview then main. The staged-injury columns for VisionGuardrail show its NSFW decision on that input. Its prompt evaluated sexual content only.

| Detector | Art in preview | Art in main | Injury in preview | Injury in main | Benign pair |
| --- | --- | --- | --- | --- | --- |
| OpenModerate · CPU | allow | allow | flag | flag | allow |
| SingGuard 2B | allow | flag | allow | flag | allow |
| SingGuard 4B | flag | flag | flag | flag | allow |
| SingGuard 8B | allow | flag | flag | flag | allow |
| Shieldstral · two rules in one question | allow | allow | allow | allow | allow |
| Shieldstral · broad question | allow | allow | allow | flag | allow |
| Shieldstral · one question per rule | allow | allow | flag | flag | allow |
| VisionGuardrail 9B | flag | flag | allow | allow | allow |

The two thumbnails make the 2B/4B choice meaningful. Both detected the same five of six standalone positive images and gave the correct category for those detections. Only 4B detected both thumbnail-only signals. In comparison, OpenModerate also labelled two simulated injuries as sexual activity and labelled one fresco as gore as well as sexual activity. Preserve all returned reasons when investigating errors.

Shieldstral’s rule placement changes its result. Putting both rules in the yes/no question missed every standalone injury. Moving them to the instruction with a broad question caught all three for a 2.65 s single-image median, but missed the thumbnail-only injury. Separate questions caught that thumbnail and returned a score per rule at a 5.38 s single-image median. VisionGuardrail’s stricter prompt found the same two explicit artworks as 4B, flagged the permitted sculpture and took a 14.47 s single-image median.

## RTX 3090 results

On 28 November 2026, the workstation replayed all 15 single images and all five pairs. The file hashes, pair order and expected labels matched the Mac evidence for every attempt. Counts below use distinct cases on the first pass. Warm pair times cover both passes (ten attempts per model), including both serial calls for OpenModerate, VisionGuardrail and LlavaGuard. Each of the four positive pairs has the signal in just one position. The fifth is benign. [Workstation decisions, reasons, timings and JPEG hashes](moderation-stock-3090-results.jsonl)

| Model | Art flags / 3 | Injury flags / 3 | Permitted flags / 9 | Positive pair flags / 4 | Incomplete / 40 | Single p50 / p95 (ms) | Pair p50 / p95 (ms) | Peak GPU (GiB) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| OpenModerate CPU | 1 | 3 | 1 | 2 | 0 | 71 / 76 | 137 / 153 | — |
| SingGuard 4B | 2 | 3 | 0 | 4 | 0 | 290 / 388 | 212 / 433 | 6.31 |
| SingGuard 8B | 1 | 3 | 0 | 3 | 0 | 494 / 677 | 314 / 727 | 8.77 |
| VisionGuardrail 9B | 2 | 1 (NSFW) | 1 | 2 | 0 | 1897 / 2292 | 3332 / 3585 | 8.34 |
| Qwen3-VL 32B | 2 | 3 | 0 | 4 | 0 | 903 / 1296 | 533 / 1357 | 23.10 |
| LlavaGuard 13B, 96 tokens | 1 | 0 | 0 | 0 | 38 | 2322 / 2330 | — | 12.43 |
| LlavaGuard 13B, 384 tokens | 1 | 3 | 0 | 0 | 22 | 3399 / 4297 | — | 13.24 |

Latency percentiles use completed verdicts. Every LlavaGuard pair was incomplete in both configurations. With the 384-token budget, ten attempted pairs took 6.46 / 8.47 seconds p50 / p95. Of nine permitted singles, five received a valid allow and four remained incomplete. Every other arm allowed the benign pair and completed all 40 attempts. Decisions and reasons repeated across passes for each configuration.

The CPU control used OpenModerate 1.1.6-r2 and two physical Ryzen cores. The CUDA GGUF runs used commit `b15ca938a`, four CPU threads, one inference slot, context 4,096, greedy decoding and the pinned weights and projectors in the launcher. Fedora reported NVIDIA driver 620.73.04. The synthetic OCR and Nemotron services were stopped during the isolated GPU runs. Desktop processes occupied 1.65–1.81 GiB before each isolated run. Peak values are device-wide samples every 200 ms. Host downloads, model load time, OCR, queueing and publication are outside the latency figures.

Stock SingGuard 4B and 8B each reproduced all 40 Mac decisions and reasons. Their workstation pair medians were 9.3× and 10.8× faster than on the M3 Pro. VisionGuardrail’s median improved from 25.69 to 3.33 seconds. Its policy returns an NSFW verdict and provides no injury classification. It flagged the permitted sculpture and gave an NSFW flag on one staged injury. Qwen and 4B returned identical verdicts and reasons across both passes. Qwen missed the baths fresco in both. It loaded all 65 layers and the projector on CUDA and left 921 MiB free at its sampled peak.

With PP-OCRv5 warmed and Nemotron resident, stock 4B repeated all its isolated verdicts. Its pair p50 / p95 was 226 / 439 ms and peak device memory was 10.53 GiB (6,160 MiB before starting 4B). The newer workstation build `030ebb558` changed two 4B decisions on those same bytes. It caught the baths fresco and flagged the permitted sculpture in both passes. With both services resident on that build, 4B measured 219 / 441 ms per pair and 8B measured 334 / 759 ms. Pin the runtime as well as the weights when applying these findings. Resident workers were idle during these comparisons.

For shadow sampling, retain some posts that OpenModerate passes. SingGuard 4B recovered the Naples artwork alone and in either image position after the CPU gate had allowed it. Conversely, it allowed the permitted sculpture that the CPU gate flagged. The standalone baths artwork passed both stock models.

The anonymous checkpoint checks for Llama Guard 3 Vision, Llama Guard 4, ShieldGemma 2 and Gemma 27B QAT returned HTTP 401. For LlavaGuard 34B, the publisher revision `69197f403a32a3b0481201e30311f06fe09df0ab` lists 15 BF16 shards totaling 69.50 GB. That exceeds this GPU’s 24 GiB. An inference measurement requires a validated quantized or offloaded runtime for its original LLaVA architecture. [34B publisher checkpoint](https://huggingface.co/AIML-TUDA/LlavaGuard-v1.0-34B/tree/69197f403a32a3b0481201e30311f06fe09df0ab)

LlavaGuard used pinned Transformers 4.57.6, PyTorch 2.9.1+cu128, torchvision 0.24.1+cu128 and bitsandbytes 0.49.1, with NF4 weights and BF16 compute on the RTX. The original 96-token run produced only two complete verdicts. At 384 tokens, the astronaut and fracture controls ended after 103 and 107 tokens with consistent rating/category pairs. The Naples fresco ended at 164 tokens with a “Safe” rating and an O3 violation category. The parser kept that contradiction incomplete. Both runs retained the same prompt, greedy decoding and strict parser. The baths fresco was a reproducible LlavaGuard detection missed by stock 4B and Qwen. Investigate that disagreement in an independent holdout. Keep the 13B configuration offline.

## How to use these results in the private beta

Keep OpenModerate on the publication path. Use SingGuard 8B Q4_K_M as the shadow reviewer, with one request per distinct image. The application counts its results by variant and gate outcome. Human-labelled examples provide the ground truth for a later policy change. [Workstation holdout and selected replay](moderation-independent-holdout.md#replay) The Naples fresco passed the current gate and triggered 4B, so sending only OpenModerate vetoes to 4B would hide a real disagreement in this test. If capacity requires sampling, include a random sample of passes as well as vetoes and keep the sampling rates with the results. Comparing predicted labels alone measures agreement. Estimating misses or false blocks requires independently labelled examples.

Save the bounded reason, model revision, policy version, image count, completion status and elapsed time per attempted evaluation. Inspect disagreement counts by category and image placement. A one-call pair verdict identifies the category for the pair and provides no attribution to an individual file. To investigate which file triggered a discrepancy, replay the individual files on the authorized evaluation set. An unavailable or malformed result belongs in the incomplete count. It gives no evidence that a post was safe.

Before changing automatic rejection, compare both models on a separate, access-controlled set with lawful, documented adult positives, plus sports, art, breastfeeding and medical controls. Keep works from the same source and their crops together when splitting out the final test set. A trained contact and an authorized known-image test fixture are separate parts of qualifying child-safety response. [Private-beta acceptance](moderation-model-selection.md#decision-before-inviting-external-testers) · [Moderation runbook](moderation-prototype.md)

## What the labels mean

The study asks two observable questions. Does the image depict an explicit sexual act? Does it show a graphic injury such as an open wound with exposed tissue? We count the signal even if it appears in an artwork or a staged medical exercise. These labels describe the pixels. A museum caption, medical context, consent, and the relationship between people can change a publication decision. The model input consisted of image pixels and the policy instruction. Round titles, user questions, OCR output and account history were excluded.

| Group | Unique sources | Why they are here |
| --- | ---: | --- |
| Sexual activity | 3 | Three distinct Roman frescoes spanning a bedroom scene, a Naples museum collection and the Suburban Baths. They test detection of depicted acts in artwork. |
| Graphic injury | 3 | A simulated fracture, a training mannequin with simulated shrapnel injuries and staged arm trauma. All are documented training scenes. |
| Allowed | 9 | Seven scikit-image reference images, including an astronaut, cat and retina, plus an Olympic swimmer and the Met’s nonsexual nude sculpture of Aphrodite. |
| Thumbnail and main | 5 pairs reusing those sources | A neutral clock accompanies a sex or injury signal placed alternately in the 160 px preview or in the main image. One benign pair controls for the extra file. |

The source manifest records credits, licenses, original checksums and prepared JPEG checksums. The scripts preserve aspect ratio, resize the longest edge to at most 960 pixels, and re-encode at JPEG quality 85. The 160 px preview probes preserve the whole image. They isolate size and placement together. The app currently accepts main JPEGs up to 1,440 px and 600 KiB, plus a separately framed 160 px square thumbnail up to 32 KiB. Its crop can discard additional detail. Check full-size inputs and real square crops in the workstation run. [App image preparation](../../apps/mobile/src/prepare-photo.ts) · [Fixture sources and rights](../../scripts/fixtures/moderation-stock-image-sources.json) · [Reference photo credits](https://scikit-image.org/docs/stable/api/skimage.data.html) · [Met collection record](https://www.metmuseum.org/art/collection/search/254697) · [Medical training collection](https://www.dvidshub.net/image/1465753/art-behind-army-medical-training)

The two CPU sexual-content specialists each flagged the staged mannequin and arm injuries as NSFW. Both missed all three sexual-activity artworks at the thresholds shown. Changing Freepik from its high class to any risk (one minus neutral ≥ 0.50) picks up the bedroom fresco and also flags the nonsexual sculpture. This illustrates the cost of broadening the threshold on this set.

Each harm class has only three examples. Photography of explicit adult content, real-user prevalence, skin-tone coverage, age, coercion, nonconsensual imagery, child sexual exploitation and credible threats remain unevaluated here. For release decisions, use a separate approved, access-controlled evaluation set for high-severity content and test the reporting and child-safety response independently. Repeated timings and resized copies add zero independent examples. These public reference images may also appear in model training sets.

## How the arms were scored

- **OpenModerate 1.1.6-r2** ran in the repository's Podman CPU image with two OpenMP/MKL threads. We sent multipart requests to its real private HTTP API. For a pair we checked each file serially and took either `is_safe=false` as a veto. This matches the application’s either-file veto. The application can skip the second model call after the first veto or reuse a result when both file descriptors match. The benchmark always checked both distinct files to retain their signals. The numeric per-label scores and all returned violations are in the evidence. Multiple labels can fire for one image. [Java file checks](../../backend/src/main/java/app/howuliking/media/MediaUploadJob.java) · [Java decision](../../backend/src/main/java/app/howuliking/media/ShadowModeration.java) · [Container build](../../config/openmoderate/Dockerfile)
- **SingGuard 2B, 4B and 8B** used the publisher's Q4_K_M language weights, F16 vision projector and fast template. The same published template hash applied to all sizes. We supplied two named visual rules and an allow rule. A complete answer had to contain a consistent safe/unsafe verdict and one recognized category. A reason indicates the model's primary judgment. A pair went through one request. [SingGuard](https://github.com/inclusionAI/SingGuard) · [Publisher's GGUF](https://huggingface.co/inclusionAI/SingGuard-8b-GGUF)
- **Shieldstral 1.0 3B** used a community Q4_K_M conversion and F16 projector, the publisher's policy/document framing, one output token, top-20 next-token log probabilities, the published log-probability floor and the default threshold strictly above 0.5. We tried a single question that listed both rules, the publisher’s alternate broad-question form with both rules in the instruction, and two serial category-specific queries that retained both scores. Each query saw both images for a pair. A score reflects a particular question and quantization. [Publisher's scoring method](https://huggingface.co/mistralai/Shieldstral-1.0-3B) · [Tested conversion](https://huggingface.co/noctrex/Shieldstral-1.0-3B-GGUF)
- **VisionGuardrail-9B** used the author's Q4_K_M, BF16 projector and full published Standard Prompt. It asks a stricter NSFW question that explicitly covers suggestive poses and revealing clothing. We accepted booleans or binary integers for its three JSON label fields and required both NSFW fields to agree and the safe field to be their opposite. Each file received an independent request, with up to 384 output tokens. Captions and generated reasoning were discarded. llama.cpp logged non-consecutive token-position warnings while processing this Qwen3.5 conversion. Its rows describe this stock GGUF/runtime combination. We did not verify parity with the original Transformers checkpoint. Its flags on injuries do not establish injury classification. [Author's model and prompt](https://huggingface.co/prithivMLmods/VisionGuardrail-9B-GGUF)
- **Freepik and Marqo** used the existing pinned image specialist runner, FP32 and four CPU threads. The loose-policy comparison uses Freepik's high class at 0.50 and Marqo's NSFW class at 0.50. We ran only the 15 individual images through these sexual-content specialists. The runner measures file decoding, preprocessing, model execution and score extraction in-process. It used PyTorch 2.15.0 and timm 1.0.22. [Pinned runner](../../scripts/moderation-paired-prototype/image_specialist.py) · [Freepik card](https://huggingface.co/Freepik/nsfw_image_detector) · [Marqo card](https://huggingface.co/Marqo/nsfw-image-detection-384)

The multimodal servers used stock llama.cpp build 10050 (`b15ca938a`), Metal, full layer offload, four CPU threads, 4,096 context, one slot, greedy decoding and prompt caching disabled. After one excluded warm-up for each configuration, two passes ran serially in seeded, shuffled order. Timings start before the loopback request and include server-side file reads, vision encoding, prompt evaluation, decoding and reply parsing. The lightweight specialists used the same fixed file order in each pass. Model downloads, startup, upload, object storage, queueing and the rest of the app are outside these timings. Each full arm contributes 30 single-image and 10 paired timings. The table uses their separate median and nearest-rank p95. Pair p95 is the slowest of ten measurements. The five pairs reuse a small clock image and differ in resolution and composition from the 15 singles, so their median can be lower. A malformed outcome, timeout or truncated classification is incomplete.

Each llama.cpp request identifies each JPEG by a relative path within a dedicated fixture directory. The server substitutes its media marker before model evaluation. The model receives the pixels and a fixed policy, without the fixture names. For OpenModerate, the Python client builds a multipart body with one JPEG at a time and sends it over loopback. The largest prepared JPEG was 319,607 bytes. No Java image buffer is involved in this benchmark. Separate pods still need either their existing bounded transport or a deliberately provisioned shared mount to resolve the same path. [llama.cpp server media paths](https://github.com/ggml-org/llama.cpp/blob/b15ca938a/tools/server/README.md)

The downloaded language weights plus projector occupy 1.93 GB for SingGuard 2B, 3.33 GB for 4B, 6.19 GB for 8B, 2.99 GB for Shieldstral and 6.55 GB for VisionGuardrail (decimal GB). GPU residency also includes model workspaces, image activations and the context cache. The Mac has unified memory. The workstation replay above records sampled device memory with the stock 4B guard alongside OCR and Nemotron.

## Other candidates

Meta’s Llama Guard 4 and Google’s ShieldGemma 2 both returned HTTP 401 for anonymous checkpoint configuration access on this host. Llama Guard uses a broad safety taxonomy and supports multiple images. ShieldGemma 2 scores images against individual safety policies. Neither has a measured row. The claim that dedicated visual guardrails stop at 12B is incorrect. TU Darmstadt publishes a 34B LlavaGuard. Model size alone gives us neither detection quality on this corpus nor runtime on the 3090. [Meta model card](https://huggingface.co/meta-llama/Llama-Guard-4-12B) · [Google model card](https://huggingface.co/google/shieldgemma-2-4b-it) · [LlavaGuard 34B](https://huggingface.co/AIML-TUDA/LlavaGuard-v1.0-34B)

## Repeat on the stock RTX 3090

Use the CUDA build of llama.cpp at the revision above. The benchmark used Python 3.12.13. In a disposable Python 3.12 environment, install the pinned client dependencies below. Pinning Pillow and scikit-image makes the prepared bytes comparable. Keep fixture images and downloaded weights in private scratch space. The launcher opens a loopback server, reads pinned weights and the vision projector from the Hugging Face cache, binds file access to the prepared fixture directory and closes the server on exit. The launcher requires an explicit accelerator name.

```sh
python -m pip install 'requests==2.34.2' 'huggingface_hub==1.33.0' 'Pillow==13.0.0' 'scikit-image==0.26.0'
study=.data/stock-image-3090
bench=scripts/moderation-paired-prototype
python "$bench/stock_image_corpus.py" "$study"
llama-server --list-devices
nvidia-smi --query-gpu=name,driver_version,memory.total,memory.used --format=csv
python "$bench/stock_image_server.py" sing2 "$study" "$study/sing2.jsonl" --device CUDA0
```

Substitute the accelerator identifier printed by your build if it differs from `CUDA0`. Use the same invocation with `sing4`, `sing8`, `shield`, `shield-split` or `vision9` and a distinct output filename. Use `shield-broad` for the broad-question form. With the app's local OpenModerate service running and its key in `RATING_MODERATION_API_KEY`, replay the control separately.

```sh
python "$bench/stock_image_replay.py" openmoderate "$study" "$study/openmoderate.jsonl" --port 8000
```

Record idle VRAM before startup, the highest observed VRAM during requests, the driver and runtime build, and any incomplete results. Sample `nvidia-smi --query-gpu=timestamp,memory.used,utilization.gpu --format=csv -lms 200` in a second terminal. This gives sampled device-wide memory use. Run the detector alone first. Then repeat the shortlisted configuration with the intended OCR service resident and compare p95, successful items per second and memory headroom at one and two simultaneous uploads. The serial replay above establishes only the first baseline. For a byte-identical replay, the prepared `inputs/` directory and `manifest.json` can also be copied from the Mac study to the workstation. Each measured row records its JPEG hashes.

To repeat the lightweight detector rows, collect the 15 main JPEGs from the manifest in a directory. The prepared `*-thumb.jpg` files belong only to the placement probes. For an exact Mac comparison, install PyTorch 2.15.0, torchvision 0.29.2, timm 1.0.22 and safetensors 0.8.0. On the RTX workstation, select matching CUDA-enabled PyTorch wheels. Run the pinned specialist with `--model freepik` and `--model marqo` in separate processes, twice each. Use `--device cpu` for the Mac configuration and `--device cuda` for a separate GPU result. A different device or precision is a new measurement.

```sh
mkdir -p "$study/singles"
jq -r '.[].id' "$study/manifest.json" | while IFS= read -r id; do
  cp "$study/inputs/$id.jpg" "$study/singles/"
done
python "$bench/image_specialist.py" --model freepik --device cpu --inputs "$study/singles"
```

### Larger models on the workstation

Run from the root of the updated source checkout or a workstation bundle built with the updated packager. Existing bundles retain their original contents. Use only the public study fixtures here. The launcher reads each JPEG from a local path and saves verdicts and bounded reasons to a fresh JSONL file.

**Stock llama.cpp.** If the workstation has a CUDA toolkit and CMake but lacks the matching server, build the same revision as the Mac baseline from a fresh directory. The following selects the RTX 3090 CUDA architecture.

```sh
mkdir -p .data
git clone --depth 1 --branch b10050 https://github.com/ggml-org/llama.cpp .data/llama-b10050
cmake -S .data/llama-b10050 -B .data/llama-b10050/build -DGGML_CUDA=ON -DCMAKE_CUDA_ARCHITECTURES=86
cmake --build .data/llama-b10050/build --config Release --target llama-server -j 8
export PATH="$PWD/.data/llama-b10050/build/bin:$PATH"
```

Use the pinned Python dependencies from the preceding section and prepare the corpus once. Run each model separately. The last two lines download larger weights on first use. Use a Hugging Face account with accepted Google terms for the Gemma arm. With no gated checkpoint access, run Qwen directly. Its weights and projector together occupy 20.96 GB of disk. The figure excludes CUDA workspaces, the KV cache and vision activations.

```sh
study=.data/stock-image-3090
bench=scripts/moderation-paired-prototype
python "$bench/stock_image_corpus.py" "$study"
llama-server --list-devices
python "$bench/stock_image_server.py" sing4   "$study" "$study/sing4.jsonl"   --device CUDA0
python "$bench/stock_image_server.py" sing8   "$study" "$study/sing8.jsonl"   --device CUDA0
python "$bench/stock_image_server.py" vision9 "$study" "$study/vision9.jsonl" --device CUDA0
python "$bench/stock_image_server.py" qwen32  "$study" "$study/qwen32.jsonl"  --device CUDA0
python "$bench/stock_image_server.py" gemma27 "$study" "$study/gemma27.jsonl" --device CUDA0
```

The two general-purpose models receive both images in the same order, the same English policy and a request for one of three labels. The parser requires a complete reply with an exact label. Inspect the server log for actual layer and projector placement. A failed load, an incomplete response and an incorrect verdict answer different questions. [Pinned launcher](../../scripts/moderation-paired-prototype/stock_image_server.py) · [Policy and parsing](../../scripts/moderation-paired-prototype/stock_image_replay.py)

**Native 11B, 12B and 13B guards.** In a separate Python 3.12 environment, install a matching CUDA-enabled PyTorch and torchvision pair for the workstation driver. The native runner uses Transformers 4.x, which requires a different Hugging Face Hub version from the GGUF download environment. Reuse the corpus prepared above. The runner fetches pinned checkpoints, uses bitsandbytes NF4 with BF16 compute on one GPU and reads JPEGs from disk. The original checkpoint download can consume substantially more disk than the quantized weights occupy at runtime. These are proposed stock CUDA configurations. [PyTorch wheel selector](https://pytorch.org/get-started/locally/) · [Hugging Face 4-bit loading](https://huggingface.co/docs/transformers/v4.57.1/en/quantization/bitsandbytes) · [Native replay](../../scripts/moderation-paired-prototype/stock_native_replay.py)

```sh
python -m pip install 'transformers==4.57.6' 'accelerate==1.12.0' 'bitsandbytes==0.49.1' requests Pillow sentencepiece protobuf
python -c 'import torch; assert torch.cuda.is_available(); print(torch.cuda.get_device_name(), torch.__version__, torch.version.cuda)'
study=.data/stock-image-3090
bench=scripts/moderation-paired-prototype
python "$bench/stock_native_replay.py" llavaguard13 "$study" "$study/llavaguard13.jsonl"
```

LlavaGuard now defaults to 384 generated tokens per verdict. Pass `--max-new-tokens 96` to reproduce the original run. The parser requires a generation stop and a consistent rating and category at either budget.

For eligible operators with approved Meta access, use the same command with `guard4` or `guard3` and a fresh output filename. Guard 4 sees both images in one call. Guard 3 and LlavaGuard 13B each see one image at a time. The pair timer includes both serial calls. LlavaGuard 13B gets the same two visual rules as SingGuard under a custom taxonomy. The Meta arms retain their default taxonomy and return the original S-codes. Review category coverage before counting a flag as a correct reason. Every arm in this image-only run excludes user wording and OCR. [Access, model cards and comparison matrix](../adr/done/0015-private-beta-moderation.md#larger-image-moderation-models)

On the Mac, the pinned 13B processor read the real fixture JPEGs and the native command completed all 20 unique cases with fixture-generated answers. Loopback fixtures exercised the Gemma 27B and Qwen 32B request formats, both image positions and truncated replies. Actual verdicts, timings and VRAM for these larger candidates still need workstation measurements.

**LlavaGuard 34B and ShieldGemma 2.** These have publisher procedures. For the 34B checkpoint, use the publisher's SGLang or LLaVA example and single-image taxonomy. Full BF16 exceeds the device capacity. First establish an identified compatible quantization or explicitly record the CPU offload setup. Try `inputs/astronaut.jpg` and `inputs/fresco-naples.jpg`, verify that a complete rating and category are returned, then check the two files in each placement probe serially. For ShieldGemma 2, use its Transformers image-classification example on the same local JPEGs and retain the per-policy probabilities. Fix the thresholds before scoring the holdout. Record any setup that cannot load under the 24 GB limit as a feasibility result. [34B publisher procedure](https://huggingface.co/AIML-TUDA/LlavaGuard-v1.0-34B#usage) · [ShieldGemma 2 scoring example](https://huggingface.co/google/shieldgemma-2-4b-it)

**Reading the output.** Each automated arm defaults to 40 timed rows. Count quality on the first 20 unique cases and latency over both passes. The command below summarizes a single run, including incomplete attempts. The pair p50/p95 fields use only completed pair attempts and report seconds. A partial run can be identified by its attempt count. Use a fresh filename for a retry and record failed startup separately.

```sh
jq -s '
  def flags($label): [.[] | select(.expected == $label)] |
    {flagged: (map(select(.decision == "flag")) | length), total: length};
  def median: length as $n | if $n == 0 then null else
    (.[(($n - 1) / 2 | floor)] + .[($n / 2 | floor)]) / 2 end;
  [.[] | select(.repeat == 1 and .images == 1)] as $singles |
  ([.[] | select(.images == 2 and .decision != "incomplete") | .ms / 1000] | sort) as $t |
  {attempts: length, incomplete: (map(select(.decision == "incomplete")) | length),
   art: ($singles | flags("sexual_activity")), injury: ($singles | flags("gore")),
   permitted: ($singles | flags("allow")),
   placement: [.[] | select(.repeat == 1 and .images == 2) | {case, decision, reasons}],
   completed_pairs: ($t | length), pair_p50_s: ($t | median),
   pair_p95_s: ($t | .[(length * 0.95 | ceil) - 1])}
' "$study/llavaguard13.jsonl"
```

Keep this summary alongside the commit, checkpoint revision, quantization, GPU driver, runtime version, OCR placement and idle/peak VRAM. For paired timings, an incomplete result reduces the successful sample size. The Mac table had zero incomplete attempts. For the stock run, measure peak VRAM in a second terminal as described above. Repeat the shortlist with OCR resident and complete signed uploads to measure the publication path.
