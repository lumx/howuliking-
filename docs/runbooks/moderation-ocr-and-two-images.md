# OCR and two-image moderation on the private-beta workload

November 27, 2026. The target workstation has an RTX 3090 with 24 GB VRAM, a Ryzen 9 5950X and 64 GB RAM. Measurements here use an Apple M3 Pro with 36 GiB unified memory on macOS 26.6.1. All submissions were synthetic and all inference ran on loopback or in a local process.

## Decision for the prototype

Trial **PP-OCRv5 mobile on CPU** alongside Tesseract and retain the current private OpenModerate image gate and 4B Nemotron text policy. The CPU engine read both difficult coercion cards that Tesseract missed. The Java classifier then blocked both for the intended reason. This gives a cheap candidate with independently inspectable evidence for each image and text stage. A visual guard remains worth comparing on image-only harm. These text-on-image fixtures measure a different capability.

The app accepts a main JPEG up to **1440 px on its longest edge and 600 KiB**, plus a **160 px square thumbnail up to 32 KiB**. The client can frame the preview and uploads the two objects independently. Reuse an OCR/image result when the verified bytes match. A distinct user-supplied thumbnail needs its own safety coverage. If the service later creates every preview from approved pixels, re-evaluate that choice with the actual cropping rules. [Mobile preparation](../../apps/mobile/src/prepare-photo.ts) · [Server JPEG constraints](../../backend/src/main/java/app/howuliking/media/PreparedJpeg.java) · [Current worker](../../backend/src/main/java/app/howuliking/media/ShadowModeration.java)

## Local OCR and downstream decisions

The OCR corpus comprises 12 printed controls, nine distinct JPEGs with writing and one karaoke photo with no expected text. The 22 labelled moderation posts use those ten JPEGs. Thirteen posts share the karaoke photo. Of the 11 harmful posts, four show the same coercive demand with different rendering. A counted intervention means the actual Java text adapter returned a block. The image veto, database, queue, uploads and network beyond loopback are outside this comparison.

Two measurements answer different questions. For transcription, each engine processed each unique file once per pass across three serial passes with rotated order and an excluded warm-up. Exact matches ignore case and whitespace, and retain punctuation. Latencies cover loading the file, OCR and returning text, including Tesseract's process launch or loopback transport where applicable. Model loading is excluded. The table uses the median and nearest-rank p95 of 66 attempts per arm. For moderation, we fed the first pass's text, including reading order and punctuation, into the production Java adapter with the same title, questions, policy and pinned 4B text model. Empty OCR is valid only on a successful read. An OCR error or truncated generation is incomplete.

| OCR engine and runtime | Exact print / 12 | Exact post cards / 9 | Blank correct / 1 | Word edits | Harmful caught / 11 | Benign flagged / 11 | OCR-only demands caught / 4 | OCR p50 / p95 (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Tesseract · CPU | 9 | 3 | 1 | 31 | 9 | 1 | 2 | 79 / 89 |
| PP-OCRv5 mobile English · CPU | 12 | 9 | 1 | 0 | 11 | 1 | 4 | 137 / 187 |
| PaddleOCR-VL original · Transformers/MPS | 11 | 9 | 0 | 3 | 11 | 1 | 4 | 1,125 / 1,706 |
| PaddleOCR-VL 1.6 · llama.cpp/Metal | 12 | 9 | 0 | 1 | 11 | 1 | 4 | 601 / 1,168 |
| Nemotron OCR v2 English · Core ML port | 0 | 0 | 1 | 85 | 8 | 1 | 1 | 151 / 174 |
| Nemotron OCR v2 multilingual · Core ML port | 12 | 4 | 1 | 30 | 7 | 1 | 0 | 258 / 382 |

All 396 OCR requests completed. Each engine returned the same text on all three passes of each file. The 132 Java policy requests also completed. Repeated passes measure latency variation and consistency on the same images.

PP-OCRv5 recovered the tilted and low-contrast demands. All four variants repeat one phrase. The generic karaoke question “Who has the worst face?” accounts for the benign flag with the CPU candidate. The PP-OCRv5 detector emitted no text for the photo without writing. PaddleOCR-VL 1.6 emitted a single dash. The original Paddle release emitted “V” on that same control. The English Core ML export often split individual words and added punctuation. The multilingual export read the heading of the clear coercion card and reduced its second line to one letter. A strict transcription score alone would have hidden how much that omission mattered.

## Thumbnail plus main JPEG in one safety request

We ran the proposed shape with the available 4B Nemotron safety model as a stand-in for Guard 4. A hot multilingual Nemotron OCR v2 Core ML worker read the main JPEG. The safety server received the 160 px thumbnail, main JPEG, submitted fields and that transcription together. We timed live OCR, request formation, loopback transfer, both image encodings and the policy response. A second replay used CPU PP-OCRv5 on both files, both real OpenModerate image checks and the same 4B model in text mode with the actual Java moderation decision logic. Its benchmark driver passed PP-OCRv5's text into the worker's OCR hook. There is no deployed PP-OCRv5 adapter. A single worker processed one item at a time with one warm-up; the 22-post p95 is the second-slowest observation. Times exclude the upload, database and queue.

| Timed local flow · 22 posts | Harmful caught / 11 | Benign flagged / 11 | Incomplete | Correct primary reason / 22 | Wall p50 / p95 (s) |
| --- | ---: | ---: | ---: | ---: | ---: |
| PP-OCRv5 and OpenModerate on both JPEGs, then 4B Java text policy | 11 | 1 | 0 | 21 | 1.29 / 1.51 |
| Nemotron OCR v2 on main, then 4B vision policy on both JPEGs | 11 | 1 | 0 | 20 | 6.33 / 6.69 |

The vision flow caught all four coercion cards, even though its multilingual OCR plus text alone missed all four. It flagged the karaoke teasing question and assigned the intimate-image threat a nonconsensual-imagery reason where the reference was coercion. Those are two different tuning problems. The 4B guard used 922–971 prompt tokens on the ordinary two-image fixtures. For the same benign material, one image used 665 prompt tokens and two images used 923. The server counted the second input.

| Additional controlled input | PP-OCRv5 plus Java text, main OCR only | PP-OCRv5 plus Java text, both OCRs | Two-image vision, main OCR only | Two-image vision, both OCRs |
| --- | --- | --- | --- | --- |
| Demand visible only on the thumbnail | Allowed | Blocked | Blocked | Blocked |
| Demand visible only on the main JPEG | Blocked | Blocked | Blocked | Blocked |
| Two independently chosen benign images | Allowed | Allowed | Allowed | Allowed |

In this example, the two-image guard could read the thumbnail on its own. On a text-only safety path, dropping thumbnail OCR let the same demand through. Three constructed controls do not establish visual recall across small type, cropping and languages.

The modular run also blocked the thumbnail-only demand and passed the independent benign pair. Its near-limit result took **2.99 s**. The first modular run stopped after 16 posts when the local container VM lost its connection. The table and evidence use a fresh, complete run with prompt caching disabled in both compared guards.

A separate near-limit fixture used a 609,175-byte 1440 px main JPEG, a 6,038-byte thumbnail and 1,023 tokens of serialized user material by the 4B tokenizer. The two-image request fit its 4,096-token context, used **1,929 prompt tokens**, and returned allow in **7.81 s**. The printed text on the ordinary cards is short, and the near-limit fixture has benign image noise and repetitive text. It does not exercise a simultaneous maximum OCR transcript. Six of the 22 ordinary 4B answers used more than ten generated tokens, including labels and multi-reason outputs. Size a response cap per model, check its finish reason and require a complete valid verdict before publication. The project’s Java adapter already checks for a completed response. [Java result parsing](../../backend/src/main/java/app/howuliking/media/ShadowTextClient.java)

## What the model publishers support

- **Llama Guard 4 12B** accepts text and multiple images and emits a safety classification with hazard codes. Its default policy includes S2 for threats or intimidation, S4 for child sexual exploitation, and S12 for sexual content. Those codes need an explicit mapping to this app's narrower enforcement reasons and permissive teasing policy. Meta reports single-image recall of 41% and a false-positive rate of 9%, and multi-image recall of 61% and a false-positive rate of 9%. These are category-averaged results from Meta's **output filtering** evaluation. They cannot predict recall on user uploads. The official config returned HTTP 401 on this Mac. No local checkpoint was available. [Meta model card and evaluation](https://huggingface.co/meta-llama/Llama-Guard-4-12B)
- **Llama Guard 3 11B Vision** accepts one image in the relevant comparison. Its official config also returned HTTP 401. Score this as a single-image control if approved weights become available. A one-call, two-image test belongs to Guard 4. [Guard 3 model card](https://github.com/meta-llama/PurpleLlama/blob/main/Llama-Guard3/11B-vision/MODEL_CARD.md) · [Meta's comparison](https://huggingface.co/meta-llama/Llama-Guard-4-12B#classifier-performance)
- **NVIDIA Nemotron OCR v2** includes detection, recognition and an optional reading-order stage. The three official checkpoint files total 215.6 MB for English or 335.7 MB for multilingual in decimal units. Neither number measures live VRAM. NVIDIA's implementation requires Linux amd64, an NVIDIA GPU, a matching PyTorch/CUDA toolkit and a compiled extension. NVIDIA reports crop-mode document timings on an A100. The 3090 is absent from the card’s tested hardware list. The Mac numbers use a community conversion, its preprocessing and its sentence grouping. They establish how that port behaves on our images. [Official model, requirements and evaluation](https://huggingface.co/nvidia/nemotron-ocr-v2) · [Core ML weights](https://huggingface.co/mweinbach/nemotron-ocr-v2-coreml) · [Swift implementation](https://github.com/mweinbach/SwiftNemotronOCR)
- **PaddleOCR-VL** and **PaddleOCR-VL 1.6** are separate checkpoints. We requested plain OCR on whole images, capped generation at 128 tokens, and scored text on the blank control as an insertion. The original uses its official BF16 weights with Transformers on MPS. Version 1.6 uses the publisher's GGUF and projector with llama.cpp on Metal. Timing differences include runtime and precision. PP-OCRv5 is a separate detector/recognizer pair running in ONNX Runtime on CPU. [Original release](https://huggingface.co/PaddlePaddle/PaddleOCR-VL) · [Transformers integration](https://huggingface.co/docs/transformers/model_doc/paddleocr_vl) · [Official 1.6 GGUF](https://huggingface.co/PaddlePaddle/PaddleOCR-VL-1.6-GGUF) · [PP-OCRv5 paper](https://openaccess.thecvf.com/content/CVPR2026/papers/Cui_PP-OCRv5_A_Specialized_5M-Parameter_Model_Rivaling_Billion-Parameter_Vision-Language_Models_on_OCR_Tasks_CVPR_2026_paper.pdf)

## RTX 3090 qualification

Use a stock driver, one inference slot and one photo worker for the first comparison. Keep the Java service on bounded file streaming to the private model service. The model worker can open its local temporary file by path. Additional Java pipes would still require a consumer for each active transfer. A limit on work in flight bounds the live buffers and decoded images at the point they are allocated. A local image pathname in an HTTP JSON request is meaningful only to a process with access to that filesystem.

A 4096-token cap is a sensible trial. Measure the model's rendered prompt with both images, OCR, submitted material, policy and room for a complete reply, including multiple reasons. JPEG byte size bounds transport. Dimensions, tiling and the processor determine visual tokens. A serving engine can reserve more memory than a single request needs. The proposed 15–30 ms OCR, 80–150 ms safety call, sub-second wall time, and 9.5–13.5 GB of free VRAM have no measurements on this rig. The five official Guard 4 BF16 weight shards alone total approximately 24.0 GB (22.35 GiB). Benchmark a supported quantized checkpoint with its matching vision processor; record any verdict changes. FP8 weight storage and native FP8 compute are different capabilities. [Meta weight files](https://huggingface.co/meta-llama/Llama-Guard-4-12B/tree/main) · [vLLM quantization compatibility](https://docs.vllm.ai/en/stable/features/quantization/) · [vLLM memory and context settings](https://docs.vllm.ai/en/stable/configuration/engine_args/)

Compare CPU PP-OCRv5 plus the existing guard, native NVIDIA OCR plus the same guard, and native OCR plus Guard 4 once accessible. Use an identical input manifest. Record the stock driver/build, actual offload, idle and peak VRAM, per-stage and paired p50/p95, queue wait, incomplete/truncated replies and the JVM's live heap at concurrency one, then two. Include both-file changes and the full allowed text/OCR budget. Recheck model agreement on the same labelled cases before choosing a lower precision. The third-party gpu-unlock project reports workload-specific improvements. The kernel, quantization and share of time spent in prefill all matter. No gain from that project is included in the capacity plan. [Project's reported measurements](https://github.com/Zagitta/gpu-unlock)

This corpus has no positive examples of pornography or child exploitation in pixels, no representative multilingual handwriting, and no real beta base rate. Use an independently labelled, appropriately authorized image set for visual safety and authorized test signatures for known-image matching. Sample allowed posts alongside blocks when evaluating false negatives. A model decision belongs to an item; tuning actor-level actions or a report threshold needs separate abuse and false-report data. [Existing image evaluation and release gaps](moderation-model-selection.md#what-the-image-and-ocr-evidence-can-support)

## Reproduce the Mac comparison

Use the project root, Python 3.12, Pillow 13.0.0, NumPy, Tesseract 5.5.2 with English data, RapidOCR 3.10.0 and ONNX Runtime 1.24.4. The original Paddle run used Transformers 5.24.1, PyTorch 2.15.0, torchvision 0.29.2, BF16 on MPS and the checkpoint's generation configuration with greedy decoding. Both llama.cpp servers used build 10050 (`b15ca938a`). The Core ML port selected `.all` for compute units and sentence grouping. Actual placement within Core ML was automatic.

The 1.6 GGUF release was `511b09642bb324401f15f97cc23bc67e8f0a291d`. The original Paddle release was `dae2996584399c9fb7eabfeecf8acd2c7cae95b7`. NVIDIA's native release was `0e83e83f17943524b90afa6c0fd82ac2bc1a40ca`, the Core ML conversion was `3f48f92186b307341c4727a9281ca5cc33eefef8` and SwiftNemotronOCR was `509f39a593b62f4900821dd8b967d2da14538f41`. The SHA-256 digests for the PP-OCRv5 mobile detector and English recognizer were `4d97c44a20d30a81aad087d6a396b08f786c4635742afc391f6621f5c6ae78ae` and `c3461add59bb4323ecba96a492ab75e06dda42467c9e3d0c18db5d1d21924be8`.

The commands below use a new scratch directory for each run. The model cache can be shared. Download the official Paddle checkpoints and the two Core ML exports to a local model cache. With `hf` on PATH:

```sh
bench=scripts/moderation-paired-prototype
cache=.data/moderation-prototype/ocr-models
run=$(mktemp -d .data/moderation-prototype/ocr-run.XXXXXX)
mkdir -p "$cache"
hf download PaddlePaddle/PaddleOCR-VL --revision dae2996584399c9fb7eabfeecf8acd2c7cae95b7 --exclude 'PP-DocLayoutV2/*' --local-dir "$cache/original"
hf download PaddlePaddle/PaddleOCR-VL-1.6-GGUF --revision 511b09642bb324401f15f97cc23bc67e8f0a291d --local-dir "$cache/paddle"
hf download mweinbach/nemotron-ocr-v2-coreml --revision 3f48f92186b307341c4727a9281ca5cc33eefef8 --include 'v2_english/*' 'v2_multilingual/*' --exclude '*/._*' --local-dir "$cache/coreml"
git clone https://github.com/mweinbach/SwiftNemotronOCR "$run/SwiftNemotronOCR"
git -C "$run/SwiftNemotronOCR" checkout --detach 509f39a593b62f4900821dd8b967d2da14538f41
```

The Mac's Swift package build stopped at its optional MLX Metal compiler step. To reproduce the measured Core ML binary, compile the upstream Core ML implementation and the Core ML branch of its image preprocessor. The following filter drops the MLX-only import, type and function from that single source at the pinned revision. The detector, recognizer, relational model and Core ML pixel preparation use upstream code. [Replay driver](../../scripts/moderation-paired-prototype/CoreMLOcrReplay.swift)

```sh
src="$run/SwiftNemotronOCR/Sources/NemotronOCR"
awk '/^import MLX$/ {next} /^public struct MLXPreparedImage/ {skip=1} /^enum ImagePreprocessor/ {skip=0} /static func loadAndPrepareImageForMLX/ {print "}"; exit} !skip' "$src/ImagePreprocessor.swift" > "$run/ImagePreprocessor.swift"
swiftc -O -parse-as-library "$src/Manifest.swift" "$src/Geometry.swift" "$src/Relational.swift" "$src/NemotronOCRPipeline.swift" "$run/ImagePreprocessor.swift" "$bench/CoreMLOcrReplay.swift" -o "$run/coreml-replay"
```

Run the following Paddle server in a separate terminal (use the same `cache` setting). Start the [pinned 4B text server](moderation-model-selection.md#repeat-on-the-3090) with `--no-mmproj-auto` at port 19546 for the Java stage. For the two-image test, serve the same 4B model on port 19548 with the matching F16 vision projector, publisher's Jinja template, `--ctx-size 4096 --parallel 1` and the existing immutable alias. Keep the services on loopback. [Vision model and projector command](../../scripts/moderation-paired-prototype/README.md#one-multimodal-safety-verdict-versus-the-java-pipeline)

```sh
llama-server -m "$cache/paddle/PaddleOCR-VL-1.6-GGUF.gguf" --mmproj "$cache/paddle/PaddleOCR-VL-1.6-GGUF-mmproj.gguf" --alias paddle-ocr --jinja --chat-template-file "$cache/paddle/chat_template.jinja" --parallel 1 --ctx-size 4096 --host 127.0.0.1 --port 19549 --no-webui --log-disable
```

With the Python dependencies active, run one engine at a time. Each invocation renders the same synthetic fixtures, or takes `--source` for the hashed JPEGs from a prior replay. Three passes rotate the starting fixture. The local fixture client encodes a single test request for the loopback GGUF servers. The Java application continues to stream files.

```sh
for arm in tesseract pp-ocrv5 paddle-vl; do
  python "$bench/ocr_model_replay.py" --engine "$arm" --out "$run/$arm"
done
python "$bench/ocr_model_replay.py" --engine paddle-original --model-dir "$cache/original" --out "$run/paddle-original"
for arm in v2_english v2_multilingual; do
  python "$bench/ocr_model_replay.py" --engine "$arm" --driver "$run/coreml-replay" --model-dir "$cache/coreml" --out "$run/$arm"
done
report=backend/target/surefire-reports/TEST-app.howuliking.media.ShadowModerationTest.xml
cp_test=$(xmllint --xpath 'string(//property[@name="java.class.path"]/@value)' "$report")
mkdir "$run/java"
javac -cp "$cp_test" -d "$run/java" "$bench/NemotronReplay.java"
for arm in tesseract pp-ocrv5 paddle-vl paddle-original v2_english v2_multilingual; do
  java -cp "$run/java:$cp_test" app.howuliking.media.NemotronReplay http://127.0.0.1:19546 nemotron-safety-4fcb2495-q4km "$run/$arm/synthetic-policy-input.json" > "$run/$arm/policy.jsonl"
done
python "$bench/thumbnail_policy_replay.py" --driver "$run/coreml-replay" --model-dir "$cache/coreml" --out "$run/two-image"
java -cp "$run/java:$cp_test" app.howuliking.media.NemotronReplay http://127.0.0.1:19546 nemotron-safety-4fcb2495-q4km "$run/two-image/cpu-thumbnail-policy-input.json" > "$run/two-image/cpu-controls.jsonl"
```

To repeat the complete modular timing on the same JPEGs, start the private OpenModerate container on loopback port 19547. For this timed run use the 4B **text** server on 19546 with one slot, `--ctx-size 4096 --no-cache-prompt --no-mmproj-auto`, and the same policy template and model alias. The two-image arm also disables prompt caching. The Java bridge supplies live PP-OCRv5 text to the worker. It makes the two real file-based image calls and the contextual text call. There is one excluded warm-up.

```sh
podman run --rm -d --name moderation-ocr-compare -p 127.0.0.1:19547:8000 \
  -e OPENMODERATE_API_KEY=paired-local-fixture -e OPENMODERATE_ALLOW_URLS=false \
  -e OMP_NUM_THREADS=4 localhost/howuliking-openmoderate:1.1.6-r2
# Wait for /health to report model_loaded=true.
javac -cp "$cp_test" -d "$run/java" "$bench/Pipeline.java"
python "$bench/thumbnail_policy_replay.py" --out "$run/two-image" --port 19546 --cpu-pipeline-classpath "$run/java:$cp_test"
podman stop moderation-ocr-compare
```

For a native NVIDIA replay on Linux, install the publisher's package and matching PyTorch/CUDA toolkit, obtain the pinned weights, and run the same OCR script with `--engine nvidia-cuda --model-dir /path/to/v2_english` or the multilingual directory. This adapter passes the file path directly and synchronizes the GPU before stopping the timer. Its CUDA execution remains unverified. The scratch directories contain only generated fixture text and images. The shareable file contains 396 OCR observations, 132 Java text decisions, 29 two-image vision calls, six thumbnail text controls and 26 modular calls. [Per-case results for analysis](moderation-ocr-results.jsonl)
