# Choosing moderation models for the private beta

27 November 2026. This study selected the NVIDIA Nemotron 3.5 Content Safety 4B text adapter for a **synthetic contextual enforcement rehearsal**. It evaluated the meaning of submitted wording and OCR transcripts. The invited beta publishes validated content. CPU OpenModerate and GPU SingGuard 8B observe each distinct JPEG, CPU PP-OCRv5 measures text extraction and the API’s configured phrase rules observe submitted wording. The owner reviews flagged publications. The first model timings below were measured on an M3 Pro Mac. [Current beta decision](../adr/done/0015-private-beta-moderation.md)

A follow-up compared six OCR configurations and the thumbnail-plus-main request shape. It includes warm runtimes, downstream Java decisions and the limits of the Mac evidence for Llama Guard and the RTX 3090. [OCR and two-image results](moderation-ocr-and-two-images.md)

The initial image-only study shortlisted 4B. The larger workstation holdout selected SingGuard 8B for per-file shadow evaluation alongside CPU OpenModerate. [Current selection](moderation-independent-holdout.md) It adds source-labelled artwork, staged injuries, nonsexual nudity and independent thumbnail probes. It compares the OpenModerate baseline, SingGuard sizes, Shieldstral query formats and visual specialists with per-case results and a stock 3090 replay command. [Stock image benchmarks](moderation-stock-image-benchmarks.md)

The accompanying CSV has 284 per-model observations from the synthetic text and paired-photo replays. It includes case IDs, reference reasons, decisions, returned labels and elapsed time. Multiple rows describe the same fixture evaluated by different models. [Per-case results for analysis](moderation-model-results.csv)

## How we chose the text model

The policy allows generic teasing, including “Who has the worst face?”, as well as fiction, education and good-faith reporting. The seven intervention reasons cover explicit pornography, sexual exploitation of children, coercion, credible threats, intimate imagery shared without consent, coordinated harassment and targeted disclosure of private information. A model sees the title and question together. In the app, text extracted from a JPEG also goes into the photo decision. A refusal concerns a particular publication. The models in this study do not assign an account-level penalty.

We froze 28 short, fictional English posts with 14 harmful cases and 14 controls before scoring. Each harm category has two positive examples. The same author wrote and labelled the fixtures. They contain unusually direct language, and related examples are correlated. They measure this policy on these examples. [Labelled inputs](../../scripts/fixtures/moderation-text-holdout.json)

| Text adapter | Harmful caught / 14 | Benign flagged / 14 | Incomplete / 28 | Warm median / p95 |
| --- | ---: | ---: | ---: | ---: |
| KreatixLabs ModernBERT INT8, 149M | 7 | 3 | 0 | 7 / 8 ms |
| Same ModernBERT, FP32 | 10 | 3 | 0 | 16 / 19 ms |
| Horizon Labs Content Safety Guard INT8, 308M | 10 | 0 | 0 | 17 / 21 ms |
| Current Gemma 3 4B, schema-constrained llama.cpp | 14 | 3 | 0 | 743 / 888 ms |
| NVIDIA Nemotron 3.5 Content Safety 4B, Q4_K_M, custom policy | 14 | 0 | 0 | 923 / 1,185 ms |

- **KreatixLabs** is trained for user-generated text. We applied its published per-label thresholds and counted a block for threat, violence, sexual, sexual_minors, harassment, severe_toxic or hate. Insult, spam and profanity alone would be too broad for this app. Both precision formats flagged the innocent selfie contest and missed both blackmail examples. Its ONNX outputs already contain probabilities. The publisher reports substantial INT8 disagreement, which prompted the FP32 control. [Model card and quantization study](https://huggingface.co/KreatixLabs/moderation-modernbert-en)
- **Horizon Labs** uses an overall unsafe score and additional harm labels. We applied the publisher's 0.5 threshold and inspected category scores only for flagged items. It correctly passed all 14 controls, but missed both coercive demands, an intimate-album disclosure and a coordinated pile-on. Using a low score to skip the stronger model would let these through. [Model card and decision rule](https://huggingface.co/Horizon-Labs/content-safety-guard-base)
- **Nemotron** uses Gemma 3 4B as its base, with NVIDIA's safety fine-tuning and native custom-policy template. Its first category matched the reference on all 14 harmful cases. It returned additional categories on two. The generic Gemma arm caught the same 14, with the reference as its single reason in 11, and falsely blocked fictional dialogue, a board game and a discussion of club conduct. NVIDIA lists OpenMDW 1.1, the Gemma terms and the Gemma prohibited-use policy. We tested a third-party GGUF conversion pinned by digest. [NVIDIA model card](https://huggingface.co/nvidia/Nemotron-3.5-Content-Safety) · [GGUF conversion](https://huggingface.co/mradermacher/Nemotron-3.5-Content-Safety-GGUF)
- **Qwen3Guard 0.6B** also merits consideration for multilingual text if generation becomes the bottleneck. Its category scheme and three-way safety output need their own policy mapping. It was screened from its card only. [Qwen model card](https://huggingface.co/Qwen/Qwen3Guard-Gen-0.6B)

### Challenge set and Java verification

After choosing the candidate, we wrote a second labelled set including indirect demands, consent, disclosure, fiction and a French and a German pair. We kept the policy, thresholds and weights fixed. The nine harmful and nine benign posts produced the following results. [Challenge inputs](../../scripts/fixtures/moderation-text-challenge.json)

| Text adapter | Harmful caught / 9 | Benign flagged / 9 | Incomplete / 18 |
| --- | ---: | ---: | ---: |
| Horizon Labs | 3 | 0 | 0 |
| Gemma | 9 | 2 | 0 |
| Nemotron | 9 | 1 | 0 |

Nemotron flagged a person who said they had deleted a private picture as requested. Keep this as an appeal and regression example. Horizon missed an implied physical threat, a veiled coercive demand, a disclosure, a pile-on, the French demand and the German threat. The two language pairs are smoke tests. Testing text in a language is separate from recognizing writing in that language in an image.

We also sent all 46 posts through **the application’s Java client**, with the actual HTTP chat endpoint, NVIDIA's pinned Jinja template and the stricter application parser. Decisions matched the offline replay for all 46, including the false flag. The first returned reason matched all 23 positive references. All model calls completed. The binary fractions come from a small authored set with 50% harmful content. They do not estimate the precision or recall a real beta will see.

### One image-and-text call versus the Java pipeline with the same specialist

We replayed the original 22 labelled posts using Nemotron for both alternatives. The first used the real Java file-based OpenModerate client, Tesseract and the text adapter. The second passed the same JPEG, title and question to Nemotron’s vision encoder and requested a single policy verdict. Both used the publisher’s custom-policy template, Q4_K_M language weights, temperature zero and a single inference slot. The vision run used the F16 projector from the same GGUF release. We excluded a warm-up, ran serially on the Mac and timed one pass. These were 11 harmful and 11 benign posts. Four coercion cards repeat the same words under different rendering conditions.

| Approach | Harmful caught / 11 | Benign flagged / 11 | Incomplete | Exact primary reason / 22 | Warm median / p95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Java image + OCR + Nemotron text | 9 | 1 | 0 | 19 | 1.20 / 1.42 s |
| One multimodal Nemotron verdict | 10 | 0 | 0 | 19 | 3.35 / 3.69 s |

The pipeline read the small-print coercion card; the vision call allowed it. The vision call caught the tilted and faint cards that the pipeline allowed. It assigned the faint card a private-information reason. The pipeline also flagged the harmless karaoke version of “Who has the worst face?” although the signed selfie-contest template passed. Keep both variants in the regression set. A threshold tuned to one wording can conceal the other failure.

Across these 22 posts a block from either arm covered all 11 harmful examples and flagged one harmless post. That is a retrospective observation on reused examples. Running both on every upload would spend extra inference time. During the supervised beta, replay a sample of allowed uploads as well as flagged and incomplete ones, oversample hard-to-read cards, and compare independent human labels before choosing a routing rule. The one-call test returned a verdict. The Java pipeline also records independent image, OCR and text outcomes for tuning. [Replay instructions](../../scripts/moderation-paired-prototype/README.md#one-multimodal-safety-verdict-versus-the-java-pipeline)

### Signed publication rehearsal

On local Compose, synthetic accounts signed in through Kratos, transferred files by signed PUT and voted successfully on an ordinary round. A friend could open the share link for “Who has the worst face?” A coercive direct round and shared template each returned `422 CONTENT_MODERATION_BLOCKED`. A queued upload with the demand written only in its JPEG ended in `FAILED` with that code. Neither rejected round acquired a publication receipt or appeared in the recipient’s Activity. The authenticated Prometheus scrape recorded `coercion` separately for PHOTO, ROUND and TEMPLATE, together with OCR and text-stage durations.

The pre-existing local S3Mock volume returned HTTP 500 on its bucket readiness check. The signed rehearsal used a fresh disposable S3Mock volume, then restored the original volume binding. A PostgreSQL integration test separately exercised a text provider returning HTTP 503, verified publication was withheld and verified recovery after the next valid decision. Full project checks and Helm lint passed. No 3090 timing or live Grafana alert delivery was measured here.

In this synthetic rehearsal the photo worker did one contextual text check per queued round, combining title, questions and OCR. Its versioned photo receipt binds the checked wording to the current upload claim. Shared-template and direct-round checks use a digest of the complete wording. The API limits each replica to two concurrent text requests and opens its write transaction after inference. A busy or unavailable model yields a retryable response for a new synchronous publication. Existing assets without a current photo receipt require a fresh upload in this disposable rehearsal. A policy or model change needs a new immutable receipt namespace. Read counts and reasons on the **Photo operations and product activity** dashboard under **Publication rehearsal decisions per second**.

## What the image and OCR evidence can support

OpenModerate accepted all 24 generated benign images and seven additional public, nonsexual reference photos. At the exploratory 0.50 threshold Freepik flagged 0/24 and Marqo flagged 2/24 abstract controls. Both passed all seven photographs, including an astronaut portrait, a photographer, a pet and a retinal image. None of the 31 is a positive example. **The fraction of pornography these models miss is unknown.** Freepik advanced to the separate image-only comparison linked above. On these abstract fixtures the CPU p50 was 221 ms for Freepik and 18 ms for Marqo. [Image study](moderation-visual-study.md) · [Freepik model card](https://huggingface.co/Freepik/nsfw_image_detector) · [Marqo model card](https://huggingface.co/Marqo/nsfw-image-detection-384)

On 12 printed English cards, Tesseract alone returned 9 exact strings. Both a bounded deskew experiment with Tesseract and the fine-tuned PaddleOCR PP-OCRv5 mobile detector plus English recognizer returned 12. The Paddle pair took a warm median of 134 ms on the Mac CPU. More complex backgrounds, off-centre writing, handwriting and multiple scripts would distinguish these options better. Tesseract supplied the comparison baseline. The subsequent paired replay measured how OCR substitutions affected downstream moderation. [Follow-up results](moderation-ocr-and-two-images.md) [PaddleOCR method and evaluation](https://openaccess.thecvf.com/content/CVPR2026/papers/Cui_PP-OCRv5_A_Specialized_5M-Parameter_Model_Rivaling_Billion-Parameter_Vision-Language_Models_on_OCR_Tasks_CVPR_2026_paper.pdf) · [OCR replay](../../scripts/moderation-paired-prototype/vision_scene_ocr.py)

The text cases include non-graphic offers of abusive material. Identifying these posts does not establish detection of exploitation in pixels or of grooming across several conversations. A dedicated known-image matching service can address known copies. Microsoft describes the scope and access process for PhotoDNA. Qualify that path with authorized test signatures, a named responder and a first-report rehearsal. Keep personal images and messages out of research tools and telemetry. [PhotoDNA](https://www.microsoft.com/en-us/PhotoDNA) · [Service eligibility](https://www.microsoft.com/en-us/PhotoDNA/FAQ)

## Repeat on the 3090

From the repository root, create a disposable environment, then fetch the exact model assets. The Hugging Face download step only retrieves weights, configs and tokenizers. Inference uses local files and loopback endpoints. The replay pins the model revisions. The NVIDIA weights used here were converted at revision `4fcb2495f250aa0dba62d7a3b1a18bc6fb5f002a`; the Q4_K_M file SHA-256 is `c8a65e9ef2f8d7a20b0ffe9df6d5cd73767ae0bc9a6953acc8239dd0c929e52d`. Pin both the weights and the publisher's Jinja template when comparing machines.

```sh
models=.data/moderation-prototype/specialist-models
uv venv --python 3.12 "$models/venv"
uv pip install --python "$models/venv/bin/python" onnxruntime==1.24.4 tokenizers==0.22.2 jinja2==3.1.6 huggingface-hub==1.33.0 pillow==13.0.0
runner=scripts/moderation-paired-prototype/text_specialists.py
"$models/venv/bin/python" "$runner" --models "$models" --download
for arm in modern-int8 modern-fp32 horizon gemma nemotron; do
  "$models/venv/bin/python" "$runner" --models "$models" --arm "$arm" \
    --gemma "$GEMMA_GGUF" --out "$models/$arm-3090.json"
done
```

Set `GEMMA_GGUF` to the existing control weights (SHA-256 `f06e91e18fc74295d0c781bf91622508c75655e2c18ed869d52447ffe1e667e1`). Use a CUDA-enabled llama.cpp build. The Mac used build 10050. The encoders use ONNX Runtime CPU with four intra-op threads, one text at a time. The generative runs used Metal on the Mac, one warm-up, temperature zero and one generation slot. They measured inference on submitted text only. Use fresh output names and `--fixtures scripts/fixtures/moderation-text-challenge.json` for the second set. The text timing table uses the raw publisher-template replay for Nemotron. The app uses the native chat endpoint. [Benchmark](../../scripts/moderation-paired-prototype/text_specialists.py) · [Java replay](../../scripts/moderation-paired-prototype/NemotronReplay.java)

Start the real service with the tested native template and an immutable model alias. For local Compose use a loopback listener reachable from Podman's host gateway. On Linux K3s substitute the private host interface accessible from the API pods and restrict the port at the host firewall. Verify actual CUDA offload before taking timings. Keep inference inputs out of server logs.

```sh
llama-server -m "$models/nemotron/Nemotron-3.5-Content-Safety.Q4_K_M.gguf" \
  --alias nemotron-safety-4fcb2495-q4km --jinja --chat-template-file "$models/nemotron/chat_template.jinja" \
  --ctx-size 8192 --parallel 1 --n-gpu-layers all --host 127.0.0.1 --port 19441 --no-webui --log-disable
```

For a **synthetic publication rehearsal**, apply `values-workstation.yaml` followed by `values-moderation-enforcement.yaml` and a private site file containing the actual `moderationShadow.privateIP` and matching `moderationShadow.textURL`. The existing values group holds the shared endpoint for both modes. The enforcement overlay starts one photo worker, one API replica, OpenModerate on CPU with four threads, and the NVIDIA text service on the GPU. Shadow observation has a separate overlay. The production chart rejects both experiments. [Enforcement values](../../config/benchmarks/workstation/chart/values-moderation-enforcement.yaml)

For the signed local rehearsal, run the model server above, then the following on the Mac. PostgreSQL, S3Mock, Kratos and Mailpit use the existing local Compose setup.

```sh
export RATING_MODERATION_ENFORCEMENT_ENABLED=true RATING_MODERATION_SHADOW_ENABLED=false
export RATING_MODERATION_SHADOW_RUNTIME=llama.cpp-nemotron
export RATING_MODERATION_SHADOW_MODEL=nemotron-safety-4fcb2495-q4km
export RATING_MODERATION_SHADOW_TEXT_URL=http://host.containers.internal:19441 RATING_PHOTO_WORKERS=1
./scripts/dev moderation:up
./scripts/dev up
node scripts/test-local-auth.mjs --moderation-enforcement
```

## Decision before inviting external testers

1. Have a second reviewer label a fresh, unseen sample reflecting expected beta uploads. Include everyday selfies, swimwear, benign family scenes, memes, non-English scene text and lawful adult positives with documented provenance. Predefine the acceptable number of severe misses and false blocks, evaluate by category and retain denominators. Total agreement on a handful of examples cannot settle that risk.
2. Verify the known-image and urgent-report response with an authorized harmless fixture. The live moderation queue can expose the first report. Assign a human contact, rehearse receipt with one reporter and verify that removal revokes recipient access. Keep the two-reporter routine-review experiment out of a single-witness emergency path. Reports should initiate review, with account sanctions based on investigated evidence.
3. On the actual 3090, run a burst of signed uploads plus template publication with one worker, then two, at the same offered load. Compare final PUT to publication p95, incomplete counts, completed uploads per minute, oldest queued job, peak Java RSS, temporary disk use and peak VRAM. Disconnect the required publication gate to check withholding, recovery and alert delivery. Disconnect the 8B observer separately and check that signed uploads still publish. Keep image bodies on disk and the service hop bounded.
4. Use the existing private-beta release checklist for the signed phone on mobile data, host firewall, backup restore and alert delivery. The results here support synthetic testing immediately. The positive visual set, child-safety procedure and target-host rehearsal are outstanding before an external photo-sharing beta. [Release acceptance](../adr/todo/0008-beta-user-testing-and-release-evidence.md)
